import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import {
  autoBuildPc,
  computeCpuPowerScore,
  type AutoBuildPriority,
} from "@/lib/auto-builder";
import { formatVND } from "@/lib/format";
import { getLatestData } from "@/lib/data";
import {
  BUILDER_CATEGORIES,
  analyzeBuild,
  inferCaseProfile,
  inferCoolerProfile,
  inferCpuProfile,
  inferGpuProfile,
  inferMbProfile,
  inferPsuProfile,
  inferRamProfile,
  inferSsdProfile,
  type BuildSelection,
} from "@/lib/pc-builder";
import type {
  AdvisorBuildResponse,
  AdvisorExplanation,
  AdvisorIntentType,
  AdvisorMessage,
  AdvisorQuestionResponse,
} from "@/lib/pc-advisor";
import type { ComponentCategory, TrackedComponent } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STATIC_FALLBACK_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-flash-lite-latest",
  "gemini-flash-latest",
  "gemini-3-flash-preview",
];
const MODEL_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const MAX_CACHE_ENTRIES = 50;
const MAX_MODELS_TO_TRY = 6;
const RETRY_503_DELAY_MS = 600;

const EXCLUDED_MODEL_PATTERNS = [
  "embedding",
  "embed",
  "imagen",
  "veo",
  "lyria",
  "tts",
  "audio",
  "robotics",
  "computer-use",
  "deep-research",
  "aqa",
  "image",
  "thinking",
  "vision",
];

type ModelTier = "flash-lite" | "flash" | "pro" | "gemma";

interface RankedModel {
  id: string;
  tier: ModelTier;
  score: number;
}

interface ModelDiscoveryResult {
  queue: string[];
  discoveredFromApi: boolean;
  totalDiscovered: number;
  listError?: string;
}

interface ModelCacheEntry {
  expiresAt: number;
  ranked: RankedModel[];
  totalDiscovered: number;
}

interface GeminiCall {
  ok: boolean;
  status: number;
  text?: string;
  message: string;
}

const modelDiscoveryCache = new Map<string, ModelCacheEntry>();

function hashApiKey(apiKey: string): string {
  return createHash("sha256").update(apiKey).digest("hex");
}

function normalizeModelId(rawName: string): string {
  return rawName.trim().toLowerCase().replace(/^models\//, "");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sanitizeMessage(msg: string, apiKey: string): string {
  if (!apiKey) return msg;
  return msg.split(apiKey).join("[REDACTED]");
}

function isExcludedModel(id: string): boolean {
  if (!id.includes("gemini") && !id.includes("gemma")) return true;
  if (EXCLUDED_MODEL_PATTERNS.some((pattern) => id.includes(pattern))) {
    return true;
  }
  if (/(?:^|-)live(?:-|$)/.test(id)) return true;
  return false;
}

function classifyTier(id: string): ModelTier | null {
  if (id.includes("flash-lite") || (id.includes("flash") && id.includes("lite"))) {
    return "flash-lite";
  }
  if (id.includes("flash")) return "flash";
  if (id.includes("pro")) return "pro";
  if (id.includes("gemma")) return "gemma";
  return null;
}

function extractVersion(id: string): number {
  const m = id.match(/(?:gemini|gemma)-(\d+(?:\.\d+)?)(?:-|$)/);
  return m ? parseFloat(m[1]) : 0;
}

function rankDiscoveredModels(
  rawModels: { name?: string; supportedGenerationMethods?: string[] }[]
): RankedModel[] {
  const seen = new Set<string>();
  const candidates: { id: string; tier: ModelTier }[] = [];

  for (const m of rawModels) {
    if (
      !Array.isArray(m.supportedGenerationMethods) ||
      !m.supportedGenerationMethods.includes("generateContent")
    ) {
      continue;
    }
    const id = normalizeModelId(m.name ?? "");
    if (!id || seen.has(id) || isExcludedModel(id)) continue;
    const tier = classifyTier(id);
    if (!tier) continue;
    seen.add(id);
    candidates.push({ id, tier });
  }

  const maxVersionByTier: Record<"flash-lite" | "flash" | "pro", number> = {
    "flash-lite": 0,
    flash: 0,
    pro: 0,
  };
  for (const c of candidates) {
    if (c.tier === "gemma" || c.id.endsWith("-latest")) continue;
    const ver = extractVersion(c.id);
    if (ver > maxVersionByTier[c.tier]) {
      maxVersionByTier[c.tier] = ver;
    }
  }
  for (const tier of ["flash-lite", "flash", "pro"] as const) {
    if (maxVersionByTier[tier] === 0) maxVersionByTier[tier] = 2.5;
  }

  const tierOffsets: Record<ModelTier, number> = {
    "flash-lite": 30_000,
    flash: 20_000,
    pro: 10_000,
    gemma: 5_000,
  };

  const ranked: RankedModel[] = candidates.map(({ id, tier }) => {
    const tierBase = tierOffsets[tier];
    if (tier === "gemma") {
      const ver = extractVersion(id);
      const paramMatch = id.match(/(\d+)b(?:-|$)/);
      const paramB = paramMatch ? parseInt(paramMatch[1], 10) : 0;
      const isIt = /(?:^|-)it(?:-|$)/.test(id);
      return {
        id,
        tier,
        score: tierBase + ver * 100 + Math.min(paramB, 99) + (isIt ? 20 : 0),
      };
    }

    if (id.endsWith("-latest")) {
      return {
        id,
        tier,
        score: tierBase + maxVersionByTier[tier] * 100 + 15,
      };
    }

    const ver = extractVersion(id);
    const isDatedOrExp = /(?:-\d{2}-\d{2,4}|-exp\b|-\d{3}$)/.test(id);
    const isPreview = id.includes("-preview");
    const stabilityBonus = isDatedOrExp ? 0 : isPreview ? 10 : 20;
    return {
      id,
      tier,
      score: tierBase + ver * 100 + stabilityBonus,
    };
  });

  ranked.sort((a, b) => b.score - a.score || b.id.localeCompare(a.id));
  return ranked;
}

function buildCandidateQueue(ranked: RankedModel[]): string[] {
  const picked: string[] = [];
  const pickedSet = new Set<string>();

  const takeFromTier = (tier: ModelTier, limit: number) => {
    let count = 0;
    for (const item of ranked) {
      if (item.tier !== tier || pickedSet.has(item.id)) continue;
      picked.push(item.id);
      pickedSet.add(item.id);
      count++;
      if (count >= limit) break;
    }
  };

  takeFromTier("flash-lite", 2);
  takeFromTier("flash", 2);
  takeFromTier("pro", 1);
  takeFromTier("gemma", 1);

  for (const item of ranked) {
    if (picked.length >= MAX_MODELS_TO_TRY) break;
    if (pickedSet.has(item.id)) continue;
    picked.push(item.id);
    pickedSet.add(item.id);
  }

  for (const fallback of STATIC_FALLBACK_MODELS) {
    if (picked.length >= MAX_MODELS_TO_TRY) break;
    const norm = normalizeModelId(fallback);
    if (!norm || pickedSet.has(norm)) continue;
    picked.push(norm);
    pickedSet.add(norm);
  }

  return picked.slice(0, MAX_MODELS_TO_TRY);
}

async function discoverAvailableModels(
  apiKey: string,
  opts?: { bypassCache?: boolean }
): Promise<ModelDiscoveryResult> {
  const cacheKey = hashApiKey(apiKey);
  const now = Date.now();
  if (!opts?.bypassCache) {
    const cached = modelDiscoveryCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return {
        queue: buildCandidateQueue(cached.ranked),
        discoveredFromApi: true,
        totalDiscovered: cached.totalDiscovered,
      };
    }
  }

  const allModels: { name?: string; supportedGenerationMethods?: string[] }[] = [];
  let pageToken = "";

  try {
    for (let page = 0; page < 3; page++) {
      let url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}&pageSize=100`;
      if (pageToken) {
        url += `&pageToken=${encodeURIComponent(pageToken)}`;
      }
      const r = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      const j = await r.json().catch(() => null);
      if (!r.ok) {
        if (page === 0) {
          const rawMsg = String(j?.error?.message ?? `HTTP ${r.status}`);
          return {
            queue: [...STATIC_FALLBACK_MODELS],
            discoveredFromApi: false,
            totalDiscovered: 0,
            listError: sanitizeMessage(rawMsg, apiKey),
          };
        }
        break;
      }
      if (Array.isArray(j?.models)) {
        allModels.push(...j.models);
      }
      pageToken = typeof j?.nextPageToken === "string" ? j.nextPageToken : "";
      if (!pageToken) break;
    }
  } catch {
    return {
      queue: [...STATIC_FALLBACK_MODELS],
      discoveredFromApi: false,
      totalDiscovered: 0,
      listError: "Không tải được danh sách model (lỗi mạng hoặc timeout)",
    };
  }

  const ranked = rankDiscoveredModels(allModels);
  if (ranked.length > 0) {
    for (const [k, v] of modelDiscoveryCache.entries()) {
      if (v.expiresAt <= now) modelDiscoveryCache.delete(k);
    }
    if (modelDiscoveryCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = modelDiscoveryCache.keys().next().value;
      if (oldestKey) modelDiscoveryCache.delete(oldestKey);
    }
    modelDiscoveryCache.set(cacheKey, {
      expiresAt: now + MODEL_CACHE_TTL_MS,
      ranked,
      totalDiscovered: ranked.length,
    });
  }

  return {
    queue: buildCandidateQueue(ranked),
    discoveredFromApi: ranked.length > 0,
    totalDiscovered: ranked.length,
  };
}

function isInvalidApiKeyFailure(call: GeminiCall): boolean {
  return (
    (call.status === 400 || call.status === 403) &&
    /api[_ ]key|api_key_invalid/i.test(call.message)
  );
}

/** Gọi 1 model Gemini/Gemma, trả về cả lý do lỗi chi tiết từ Google. */
async function geminiRequest(
  key: string,
  model: string,
  opts: {
    system?: string;
    contents: { role: string; parts: { text: string }[] }[];
    json?: boolean;
    maxOutputTokens?: number;
    timeoutMs: number;
  }
): Promise<GeminiCall> {
  const modelId = normalizeModelId(model);
  const isGemma = modelId.startsWith("gemma");

  let contents = opts.contents;
  while (contents.length > 0 && contents[0].role !== "user") {
    contents = contents.slice(1);
  }
  if (contents.length === 0) {
    return { ok: false, status: 400, message: "Thiếu tin nhắn người dùng hợp lệ." };
  }

  const generationConfig: Record<string, unknown> = { temperature: 0.4 };
  if (opts.maxOutputTokens) generationConfig.maxOutputTokens = opts.maxOutputTokens;
  const body: Record<string, unknown> = { contents, generationConfig };
  if (opts.system) {
    if (isGemma) {
      // Gemma không hỗ trợ systemInstruction: gộp vào đầu tin nhắn user đầu tiên
      contents = contents.map((c, i) =>
        i === 0
          ? {
              ...c,
              parts: [
                {
                  text: `${opts.system}\n\n---\nYÊU CẦU NGƯỜI DÙNG:\n${c.parts[0].text}`,
                },
              ],
            }
          : c
      );
      body.contents = contents;
    } else {
      body.systemInstruction = { parts: [{ text: opts.system }] };
    }
  }
  if (opts.json && !isGemma) generationConfig.responseMimeType = "application/json";
  try {
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(opts.timeoutMs),
      }
    );
    const j = await r.json().catch(() => null);
    if (!r.ok) {
      return {
        ok: false,
        status: r.status,
        message: sanitizeMessage(String(j?.error?.message ?? `HTTP ${r.status}`), key),
      };
    }
    const parts = j?.candidates?.[0]?.content?.parts;
    const text = Array.isArray(parts)
      ? parts.map((p: { text?: string }) => p.text ?? "").join("")
      : "";
    return { ok: true, status: r.status, text, message: "OK" };
  } catch (e) {
    return {
      ok: false,
      status: 0,
      message: sanitizeMessage(e instanceof Error ? e.message : "Lỗi mạng", key),
    };
  }
}

async function geminiRequestWithRetry(
  key: string,
  model: string,
  opts: {
    system?: string;
    contents: { role: string; parts: { text: string }[] }[];
    json?: boolean;
    maxOutputTokens?: number;
    timeoutMs: number;
  }
): Promise<GeminiCall> {
  const first = await geminiRequest(key, model, opts);
  if (!first.ok && first.status === 503) {
    await sleep(RETRY_503_DELAY_MS);
    return geminiRequest(key, model, opts);
  }
  return first;
}

function diagnose(
  failures: { model: string; call: GeminiCall }[],
  listError?: string
): string {
  const msgs = failures.map((f) => f.call.message.toLowerCase());
  const detail = failures
    .map((f) => `${f.model}: [${f.call.status}] ${f.call.message}`.slice(0, 220))
    .join(" | ");
  const listSuffix = listError ? ` (ListModels: ${listError.slice(0, 180)})` : "";
  if (
    failures.some((f) => isInvalidApiKeyFailure(f.call)) ||
    msgs.some((m) => m.includes("api key") || m.includes("api_key_invalid")) ||
    (listError && /api[_ ]key|api_key_invalid/i.test(listError))
  ) {
    return `Key không hợp lệ (Google từ chối key). Hãy copy lại key từ AI Studio, không thừa ký tự. Chi tiết: ${detail}${listSuffix}`;
  }
  if (failures.some((f) => f.call.status === 429 && /limit:\s*0|quota/i.test(f.call.message))) {
    return `Key đúng nhưng Google đang đặt Free Tier quota = 0 hoặc đã hết quota cho project này — cần bật Billing hoặc đổi tài khoản Gmail / tạo project mới. Chi tiết: ${detail}${listSuffix}`;
  }
  if (failures.length > 0 && failures.every((f) => f.call.status === 503)) {
    return `Máy chủ Google Gemini đang quá tải tạm thời (503) ở tất cả các model vừa thử. Vui lòng thử lại sau ít phút. Chi tiết: ${detail}${listSuffix}`;
  }
  if (failures.every((f) => f.call.status === 404)) {
    return `Các model đều không khả dụng cho key này. Chi tiết: ${detail}${listSuffix}`;
  }
  if (failures.some((f) => f.call.status === 403)) {
    return `Key bị từ chối quyền truy cập (403) — kiểm tra Generative Language API đã bật và key không bị giới hạn. Chi tiết: ${detail}${listSuffix}`;
  }
  return `Không kết nối được tới Gemini. Chi tiết: ${detail}${listSuffix}`;
}

const vndNumberFormatter = new Intl.NumberFormat("vi-VN");

function formatVndPlain(price: number): string {
  return `${vndNumberFormatter.format(Math.round(price))}đ`;
}

function extractBudget(text: string): number | null {
  const shorthand = text.match(
    /(?<![a-z0-9])(\d{1,3})\s*(?:triệu|trieu|tr|củ|cu)\s*(\d)(?![a-z0-9])/i
  );
  if (shorthand) {
    const base = parseInt(shorthand[1], 10);
    const frac = parseInt(shorthand[2], 10);
    const total = Math.round((base + frac / 10) * 1_000_000);
    if (total >= 1_000_000 && total <= 1_000_000_000) return total;
  }

  const trMatch = text.match(
    /(?<![a-z0-9])(\d+(?:[.,]\d+)?)\s*(?:triệu|trieu|tr|củ|cu)(?![a-z0-9])/i
  );
  if (trMatch) {
    const val = parseFloat(trMatch[1].replace(",", "."));
    if (Number.isFinite(val) && val >= 1 && val <= 1000) {
      return Math.round(val * 1_000_000);
    }
  }

  const mMatch = text.match(/(?<![a-z0-9])(\d+(?:[.,]\d+)?)\s*m(?![a-z0-9])/i);
  if (mMatch) {
    const val = parseFloat(mMatch[1].replace(",", "."));
    if (Number.isFinite(val) && val >= 5 && val <= 500) {
      return Math.round(val * 1_000_000);
    }
  }

  const bigMatch = text.match(
    /(?<![a-z0-9])(\d{1,3}(?:[.,]\d{3}){2,})(?:\s*(?:đ|d|vnđ|vnd))?(?![a-z0-9])/i
  );
  if (bigMatch) {
    const val = parseInt(bigMatch[1].replace(/[.,]/g, ""), 10);
    if (Number.isFinite(val) && val >= 1_000_000 && val <= 1_000_000_000) {
      return val;
    }
  }

  const plainMatch = text.match(
    /(?<![a-z0-9])(\d{7,9})(?:\s*(?:đ|d|vnđ|vnd))?(?![a-z0-9])/i
  );
  if (plainMatch) {
    const val = parseInt(plainMatch[1], 10);
    if (Number.isFinite(val) && val >= 1_000_000 && val <= 1_000_000_000) {
      return val;
    }
  }

  return null;
}

function parseAmountVnd(raw: string): number | null {
  const shorthand = raw.match(
    /(?<![a-z0-9])(\d{1,3})\s*(?:triệu|trieu|tr|củ|cu)\s*(\d)(?![a-z0-9])/i
  );
  if (shorthand) {
    const base = parseInt(shorthand[1], 10);
    const frac = parseInt(shorthand[2], 10);
    const total = Math.round((base + frac / 10) * 1_000_000);
    if (total >= 500_000 && total <= 1_000_000_000) return total;
  }

  const trMatch = raw.match(
    /(?<![a-z0-9])(\d+(?:[.,]\d+)?)\s*(?:triệu|trieu|tr|củ|cu)(?![a-z0-9])/i
  );
  if (trMatch) {
    const val = parseFloat(trMatch[1].replace(",", "."));
    if (Number.isFinite(val) && val >= 0.5 && val <= 1000) {
      return Math.round(val * 1_000_000);
    }
  }

  const mMatch = raw.match(/(?<![a-z0-9])(\d+(?:[.,]\d+)?)\s*m(?![a-z0-9])/i);
  if (mMatch) {
    const val = parseFloat(mMatch[1].replace(",", "."));
    if (Number.isFinite(val) && val >= 0.5 && val <= 500) {
      return Math.round(val * 1_000_000);
    }
  }

  const kMatch = raw.match(
    /(?<![a-z0-9])(\d+(?:[.,]\d+)?)\s*(?:k|nghìn|nghin)(?![a-z0-9])/i
  );
  if (kMatch) {
    const val = parseFloat(kMatch[1].replace(",", "."));
    if (Number.isFinite(val) && val >= 100 && val <= 500_000) {
      return Math.round(val * 1_000);
    }
  }

  const bigMatch = raw.match(
    /(?<![a-z0-9])(\d{1,3}(?:[.,]\d{3}){2,})(?:\s*(?:đ|d|vnđ|vnd))?(?![a-z0-9])/i
  );
  if (bigMatch) {
    const val = parseInt(bigMatch[1].replace(/[.,]/g, ""), 10);
    if (Number.isFinite(val) && val >= 500_000 && val <= 1_000_000_000) {
      return val;
    }
  }

  const plainMatch = raw.match(
    /(?<![a-z0-9])(\d{6,9})(?:\s*(?:đ|d|vnđ|vnd))?(?![a-z0-9])/i
  );
  if (plainMatch) {
    const val = parseInt(plainMatch[1], 10);
    if (Number.isFinite(val) && val >= 500_000 && val <= 1_000_000_000) {
      return val;
    }
  }

  return null;
}

type BudgetUpdate =
  | { kind: "absolute"; budgetVnd: number }
  | {
      kind: "absolute_adjust";
      budgetVnd: number;
      direction: "increase" | "decrease";
    }
  | {
      kind: "delta";
      deltaVnd: number;
      direction: "increase" | "decrease";
    };

const AMOUNT_CAPTURE =
  "(\\d+(?:[.,]\\d+)?(?:\\s*(?:triệu|trieu|tr|củ|cu|m|k|nghìn|nghin)(?:\\s*\\d)?)?|\\d{1,3}(?:[.,]\\d{3})+|\\d{6,9})(?:\\s*(?:đ|d|vnđ|vnd))?";

function parseBudgetUpdate(text: string): BudgetUpdate | null {
  const incAbsRe = new RegExp(
    `(?:nâng(?:\\s+ngân\\s+sách)?\\s+lên|tăng(?:\\s+ngân\\s+sách)?\\s+lên|đẩy(?:\\s+ngân\\s+sách)?\\s+lên|lên(?:\\s+tới|\\s+mức)?)\\s*${AMOUNT_CAPTURE}`,
    "i"
  );
  const incAbsMatch = text.match(incAbsRe);
  if (incAbsMatch) {
    const amt = parseAmountVnd(incAbsMatch[1]);
    if (amt !== null && amt >= 1_000_000) {
      return { kind: "absolute_adjust", budgetVnd: amt, direction: "increase" };
    }
  }

  const decAbsRe = new RegExp(
    `(?:giảm(?:\\s+ngân\\s+sách)?\\s+xuống|hạ(?:\\s+ngân\\s+sách)?\\s+xuống|xuống(?:\\s+mức)?)\\s*${AMOUNT_CAPTURE}`,
    "i"
  );
  const decAbsMatch = text.match(decAbsRe);
  if (decAbsMatch) {
    const amt = parseAmountVnd(decAbsMatch[1]);
    if (amt !== null && amt >= 1_000_000) {
      return { kind: "absolute_adjust", budgetVnd: amt, direction: "decrease" };
    }
  }

  const incDeltaRe = new RegExp(
    `(?:tăng(?:\\s+ngân\\s+sách)?(?:\\s+thêm)?|cộng\\s+thêm|bù\\s+thêm|nhích\\s+thêm|thêm|\\+)\\s*${AMOUNT_CAPTURE}`,
    "i"
  );
  const incDeltaMatch = text.match(incDeltaRe);
  if (incDeltaMatch) {
    const amt = parseAmountVnd(incDeltaMatch[1]);
    if (amt !== null) {
      return { kind: "delta", deltaVnd: amt, direction: "increase" };
    }
  }

  const decDeltaRe = new RegExp(
    `(?:giảm\\s+bớt|bớt|giảm(?:\\s+ngân\\s+sách)?|hạ|trừ|-)\\s*${AMOUNT_CAPTURE}`,
    "i"
  );
  const decDeltaMatch = text.match(decDeltaRe);
  if (decDeltaMatch) {
    const amt = parseAmountVnd(decDeltaMatch[1]);
    if (amt !== null) {
      return { kind: "delta", deltaVnd: -amt, direction: "decrease" };
    }
  }

  const abs = extractBudget(text);
  if (abs !== null) {
    return { kind: "absolute", budgetVnd: abs };
  }
  return null;
}

interface PreviousBuildContext {
  selection: Partial<BuildSelection>;
  actualTotal: number;
  previousTargetBudget: number | null;
}

function detectLocalIntentType(latestUserText: string): AdvisorIntentType {
  const t = latestUserText.trim().toLowerCase();
  if (!t) return "build_or_modify";

  // Kiểm tra vật lý phi thực tế: lắp chung / kết hợp cả tản khí lẫn tản nước cho 1 CPU -> luôn là hỏi đáp kỹ thuật
  if (
    /(?:kết\s*hợp|lắp\s*(?:cả|chung|song\s*song|cùng\s*lúc)|dùng\s*(?:cả|chung|song\s*song)|gắn\s*(?:cả|chung))[^.!?\n]{0,45}(?:tản(?:\s*nhiệt)?\s*khí|khí)[^.!?\n]{0,45}(?:tản(?:\s*nhiệt)?\s*nước|aio|nước)|(?:tản(?:\s*nhiệt)?\s*khí)\s*(?:và|với|lẫn|\+)\s*(?:tản(?:\s*nhiệt)?\s*nước|aio)|(?:tản(?:\s*nhiệt)?\s*nước|aio)\s*(?:và|với|lẫn|\+)\s*(?:tản(?:\s*nhiệt)?\s*khí)/i.test(
      t
    )
  ) {
    return "question_only";
  }

  const isExplicitBuildWithBudget =
    /(?:build\s*pc|lên\s*cấu\s*hình|tư\s*vấn\s*cấu\s*hình|dựng\s*cấu\s*hình)/i.test(
      t
    ) && extractBudget(t) !== null;
  if (isExplicitBuildWithBudget) {
    return "build_or_modify";
  }

  // Hỏi giá / hỏi mức chênh lệch nâng cấp mà chưa chốt đổi
  if (
    /(?:thêm|tốn\s*thêm|bù\s*thêm|chênh(?:\s*lệch)?|đắt\s*hơn|rẻ\s*hơn|mất\s*thêm|hết|giá(?:\s*hiện\s*tại|\s*bán)?)\s*(?:khoảng\s*|tầm\s*)?(?:bao\s*nhiêu|mấy\s*(?:trăm|triệu|củ|chục|k|ngàn|nghìn)?|bnhiêu|bn)\b|(?:bao\s*nhiêu(?:\s*tiền)?|mấy\s*trăm(?:\s*(?:k|nghìn|ngàn))?|chênh\s*bao\s*nhiêu|giá\s*bao\s*nhiêu)/i.test(
      t
    )
  ) {
    return "question_only";
  }

  // Hỏi khả năng gánh tải nguồn / tương thích kích thước / nghẽn cổ chai / so sánh kỹ thuật
  if (
    /(?:có\s*(?:gánh|chịu|cân|chạy|đủ|vừa|lắp\s*vừa|lắp\s*được|lắp\s*chung|tương\s*thích|nghẽn|bị\s*nghẽn|cần|nên|hỗ\s*trợ|ổn|mát|nóng|dư|thiếu)[^.!?\n]{0,70}?(?:không|ko|\bk\b|chưa|nhỉ|hông|\?))|(?:lắp\s*vừa\s*(?:case|vỏ|main)|vừa\s*(?:case|vỏ)\s*(?:không|ko|\?)|gánh\s*nổi\s*(?:không|ko|\?)|đủ\s*(?:công\s*suất|nguồn|vram|ram)\s*(?:không|ko|\?)|nghẽn\s*cổ\s*chai\s*(?:không|ko|\?)|được\s*(?:không|ko)\s*\??$)|(?:khác\s*gì\s*nhau|khác\s*nhau\s*(?:như\s*thế\s*nào|gì|chỗ\s*nào)|nên\s*chọn\s+[^.!?\n]{2,45}\s+hay\s+|so\s*sánh\s+[^.!?\n]{2,50}|tại\s*sao|vì\s*sao|là\s*gì\s*\??$)/i.test(
      t
    )
  ) {
    return "question_only";
  }

  return "build_or_modify";
}

function getBuildUserTexts(messages: AdvisorMessage[]): string[] {
  const userTexts = messages.filter((m) => m.role === "user").map((m) => m.content);
  if (userTexts.length <= 1) return userTexts;
  return userTexts.filter((text, idx) => {
    if (idx === userTexts.length - 1) return true;
    return detectLocalIntentType(text) !== "question_only";
  });
}

function extractPreviousBuild(
  messages: AdvisorMessage[],
  components: TrackedComponent[]
): PreviousBuildContext | null {
  const byId = new Map(components.map((c) => [c.id, c]));
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== "assistant") continue;
    const partsMatch = m.content.match(/^Parts:\s*([^\n]+)/im);
    if (!partsMatch) continue;
    const ids = partsMatch[1]
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const selection: Partial<BuildSelection> = {};
    let actualTotal = 0;
    let count = 0;
    for (const id of ids) {
      const comp = byId.get(id);
      if (comp && comp.cheapest_price && comp.cheapest_price > 0) {
        selection[comp.category] = comp.id;
        actualTotal += comp.cheapest_price;
        count++;
      }
    }
    if (count === 0) continue;
    let previousTargetBudget: number | null = null;
    const budgetMatch = m.content.match(
      /ngân sách\s+(\d{1,3}(?:[.,]\d{3})+)\s*đ?/i
    );
    if (budgetMatch) {
      const parsed = parseInt(budgetMatch[1].replace(/[.,]/g, ""), 10);
      if (Number.isFinite(parsed) && parsed >= 1_000_000) {
        previousTargetBudget = parsed;
      }
    }
    return { selection, actualTotal, previousTargetBudget };
  }
  return null;
}

interface BudgetTimeline {
  budgetVnd: number;
  hasExplicitBudget: boolean;
  isRelativeAdjustment: boolean;
  isBudgetIncrease: boolean;
  latestDeltaAmount: number | null;
}

function resolveBudgetTimeline(
  messages: AdvisorMessage[],
  previousBuild: PreviousBuildContext | null
): BudgetTimeline {
  const userTexts = getBuildUserTexts(messages);
  let runningBudget: number | null = null;
  let latestUpdate: BudgetUpdate | null = null;

  for (let i = 0; i < userTexts.length; i++) {
    const upd = parseBudgetUpdate(userTexts[i]);
    if (i === userTexts.length - 1) latestUpdate = upd;
    if (!upd) continue;
    if (upd.kind === "absolute" || upd.kind === "absolute_adjust") {
      runningBudget = upd.budgetVnd;
    } else {
      const base =
        runningBudget ??
        previousBuild?.previousTargetBudget ??
        previousBuild?.actualTotal ??
        25_000_000;
      runningBudget = Math.max(1_000_000, base + upd.deltaVnd);
    }
  }

  const budgetVnd =
    runningBudget ??
    previousBuild?.previousTargetBudget ??
    previousBuild?.actualTotal ??
    25_000_000;
  const hasExplicitBudget =
    runningBudget !== null || (previousBuild?.previousTargetBudget ?? null) !== null;

  const hasPriorContext = userTexts.length > 1 || previousBuild !== null;
  const isRelativeAdjustment =
    hasPriorContext &&
    latestUpdate !== null &&
    (latestUpdate.kind === "delta" || latestUpdate.kind === "absolute_adjust");

  const prevRef =
    previousBuild?.previousTargetBudget ?? previousBuild?.actualTotal ?? null;
  const isBudgetIncrease =
    previousBuild !== null &&
    latestUpdate !== null &&
    ((latestUpdate.kind !== "absolute" &&
      latestUpdate.direction === "increase") ||
      (prevRef !== null && budgetVnd > prevRef + 500_000));

  const latestDeltaAmount =
    latestUpdate?.kind === "delta" ? Math.abs(latestUpdate.deltaVnd) : null;

  return {
    budgetVnd,
    hasExplicitBudget,
    isRelativeAdjustment,
    isBudgetIncrease,
    latestDeltaAmount,
  };
}

function detectCpuVendorPreference(
  messages: AdvisorMessage[]
): "Intel" | "AMD" | null {
  const userTexts = getBuildUserTexts(messages);
  for (let i = userTexts.length - 1; i >= 0; i--) {
    const t = userTexts[i];
    const intelMatch = t.match(
      /(?:đổi\s*(?:sang|qua)|chuyển\s*(?:sang|qua)|chọn|ưu\s*tiên|dùng|xài|lấy|muốn|build)\s*(?:cpu\s*)?(?:của\s*)?(?:intel|core\s*ultra|core\s*i\d)|\b(core\s*ultra\s*[579]|core\s*i[3579]|intel)\b/i
    );
    const amdMatch = t.match(
      /(?:đổi\s*(?:sang|qua)|chuyển\s*(?:sang|qua)|chọn|ưu\s*tiên|dùng|xài|lấy|muốn|build)\s*(?:cpu\s*)?(?:của\s*)?(?:amd|ryzen)|\b(ryzen\s*[3579]|amd)\b/i
    );
    if (intelMatch && !amdMatch) return "Intel";
    if (amdMatch && !intelMatch) return "AMD";
    if (intelMatch && amdMatch) {
      return (intelMatch.index ?? 0) > (amdMatch.index ?? 0) ? "Intel" : "AMD";
    }
  }
  return null;
}

function detectExplicitMinVram(messages: AdvisorMessage[]): number | null {
  const userTexts = getBuildUserTexts(messages);
  for (let i = userTexts.length - 1; i >= 0; i--) {
    const t = userTexts[i];
    const m = t.match(
      /(?:vram\s*(?:>=|từ)?\s*(\d{1,2})\s*gb|(\d{1,2})\s*gb\s*vram|(?:vga|card|gpu)[^.\n]{0,25}?(12|16|24|32)\s*gb)/i
    );
    if (m) {
      const gb = parseInt(m[1] || m[2] || m[3], 10);
      if (Number.isFinite(gb) && gb >= 8 && gb <= 32) return gb;
    }
  }
  return null;
}

function hasStrictBudgetKeyword(messages: AdvisorMessage[]): boolean {
  const userTexts = getBuildUserTexts(messages);
  if (userTexts.length === 0) return false;
  let targetText = userTexts[userTexts.length - 1];
  for (let i = userTexts.length - 1; i >= 0; i--) {
    if (parseBudgetUpdate(userTexts[i]) !== null) {
      targetText = userTexts[i];
      break;
    }
  }
  return /(tối đa|toi da|không vượt quá|khong vuot qua|ko vượt quá|không quá|khong qua|ngân sách cứng|ngan sach cung|chốt cứng|chot cung|\bcứng\b)/i.test(
    targetText
  );
}

function detectLocalExplicitPartLocks(
  latestUserText: string,
  components: TrackedComponent[],
  previousBuild: PreviousBuildContext | null,
  byId: Map<string, TrackedComponent>
): string[] {
  if (detectLocalIntentType(latestUserText) !== "build_or_modify") return [];
  if (
    !/(?:đổi\s*(?:sang|qua)|chuyển\s*(?:sang|qua)|thay\s*(?:bằng|sang)|nâng(?:\s*cấp)?\s*(?:lên|sang)?|lên\s*(?:tản|ssd|ram|nguồn|case|main)|dùng\s*(?:tản|aio|ssd|ram|nguồn))/i.test(
      latestUserText
    )
  ) {
    return [];
  }

  const t = latestUserText.toLowerCase();
  const priced = components
    .filter((c) => c.cheapest_price !== null && c.cheapest_price > 0)
    .sort((a, b) => (a.cheapest_price ?? 0) - (b.cheapest_price ?? 0));
  const locks: string[] = [];

  if (/aio\s*360|tản(?:\s*nhiệt)?\s*(?:nước)?\s*360|\b360\s*mm\b/i.test(t)) {
    const aio360 = priced.find(
      (c) => c.category === "Cooler" && inferCoolerProfile(c).type === "aio-360"
    );
    if (aio360) locks.push(aio360.id);
  } else if (/aio\s*240|tản(?:\s*nhiệt)?\s*(?:nước)?\s*240|\b240\s*mm\b/i.test(t)) {
    const aio240 = priced.find(
      (c) => c.category === "Cooler" && inferCoolerProfile(c).type === "aio-240"
    );
    if (aio240) locks.push(aio240.id);
  } else if (
    /(?:đổi|chuyển|thay|nâng|lên|dùng)\s*(?:sang|qua|bằng)?\s*(?:tản\s*(?:nhiệt\s*)?nước|aio)\b/i.test(
      t
    )
  ) {
    const anyAio = priced.find(
      (c) => c.category === "Cooler" && inferCoolerProfile(c).radiatorMm >= 240
    );
    if (anyAio) locks.push(anyAio.id);
  }

  if (/\b2\s*tb\b/i.test(t)) {
    const ssd2tb = priced.find(
      (c) => c.category === "SSD" && inferSsdProfile(c).capacityTb >= 2
    );
    if (ssd2tb) locks.push(ssd2tb.id);
  } else if (/990\s*pro/i.test(t)) {
    const ssd990 = priced.find(
      (c) => c.category === "SSD" && /990\s*pro/i.test(c.name)
    );
    if (ssd990) locks.push(ssd990.id);
  }

  if (/\b64\s*gb\b(?!\s*vram)/i.test(t)) {
    const prevMb = previousBuild?.selection.Mainboard
      ? byId.get(previousBuild.selection.Mainboard)
      : undefined;
    const preferDdr4 = prevMb ? inferMbProfile(prevMb).ramSupport === "DDR4" : false;
    const ram64 =
      priced.find(
        (c) =>
          c.category === "RAM" &&
          inferRamProfile(c).capacityGb >= 64 &&
          inferRamProfile(c).type === (preferDdr4 ? "DDR4" : "DDR5")
      ) ??
      priced.find(
        (c) => c.category === "RAM" && inferRamProfile(c).capacityGb >= 64
      );
    if (ram64) locks.push(ram64.id);
  }

  const psuMatch = t.match(/(?:nguồn|psu|lên)\s*(\d{3,4})\s*w\b/i);
  if (psuMatch) {
    const watts = parseInt(psuMatch[1], 10);
    if (watts >= 550 && watts <= 1200) {
      const psu = priced.find(
        (c) => c.category === "PSU" && inferPsuProfile(c).watts >= watts
      );
      if (psu) locks.push(psu.id);
    }
  }

  return locks;
}

function detectPriority(text: string): AutoBuildPriority {
  const t = text.toLowerCase();
  if (/(ưu tiên\s*cpu|uu tien\s*cpu|cpu mạnh|cpu manh)/.test(t)) return "cpu";
  if (
    /(?:\bai\b|\bllm\b|ollama|stable\s*diffusion|comfyui|blender|render|đồ họa|do hoa|dựng phim|dung phim|\b3d\b|\b4k\b|game|gaming|chơi|\bfps\b|esport|valorant|cs2|1440p|2k|vga|card đồ họa|card do hoa)/.test(
      t
    )
  ) {
    return "gpu";
  }
  if (
    /(dev|lập trình|lap trinh|\bcode\b|docker|compile|nhiều ram|nhieu ram|ưu tiên ram)/.test(
      t
    )
  ) {
    return "ram-ssd";
  }
  return "balanced";
}

function detectNeedsHighVram(text: string): boolean {
  return /(?:\bai\b|\bllm\b|ollama|stable\s*diffusion|comfyui|blender|dựng phim|dung phim|\b3d\b|\b4k\b|render|đồ họa|do hoa|machine learning|deep learning|pytorch|cuda|vram)/i.test(
    text
  );
}

function describeNeed(text: string, priority: AutoBuildPriority): string {
  const t = text.toLowerCase();
  if (/(?:\bai\b|\bllm\b|ollama|stable\s*diffusion|comfyui)/.test(t)) {
    return "chạy Local AI / LLM";
  }
  if (/blender|render|đồ họa|do hoa|dựng phim|dung phim/.test(t)) {
    return "render 3D / đồ họa";
  }
  if (/(dev|lập trình|lap trinh|\bcode\b|docker)/.test(t)) {
    return "lập trình và chạy Docker";
  }
  if (/(game|gaming|chơi|\bfps\b)/.test(t) || priority === "gpu") {
    return "chơi game";
  }
  return "sử dụng đa dụng";
}

function buildLocalGoalSummary(text: string, priority: AutoBuildPriority): string {
  const t = text.toLowerCase();
  const parts: string[] = [];
  if (/(game|gaming|chơi|\bfps\b|esport|valorant|cs2)/.test(t)) {
    parts.push("gaming FPS");
  }
  if (/(?:\bai\b|\bllm\b|ollama|stable\s*diffusion|comfyui)/.test(t)) {
    parts.push("AI / LLM");
  }
  if (/blender|render|đồ họa|do hoa|dựng phim|dung phim|\b3d\b|\b4k\b/.test(t)) {
    parts.push("đồ họa / render 3D");
  }
  if (/(dev|lập trình|lap trinh|\bcode\b|docker|compile)/.test(t)) {
    parts.push("lập trình / code");
  }
  if (parts.length > 1) {
    return `${parts.slice(0, -1).join(", ")} và ${parts[parts.length - 1]}`;
  }
  if (parts.length === 1) return parts[0];
  return describeNeed(text, priority);
}

function formatAuthoritativeSummary(
  actualTotal: number,
  targetBudgetVnd: number,
  strictBudget: boolean,
  toleranceLabel: string,
  upgradeReason: string,
  commentary: string
): string {
  const cleanedCommentary = commentary
    .trim()
    .replace(/^(?:tổng\s+(?:chi phí|giá|tiền|cấu hình)[^.!?\n]*[.!?]?\s*)+/i, "")
    .trim();

  const diff = actualTotal - targetBudgetVnd;
  let prefix: string;
  if (diff === 0) {
    prefix = `Tổng chi phí thực tế: ${formatVndPlain(actualTotal)} (khớp chính xác ngân sách ${formatVndPlain(targetBudgetVnd)}).`;
  } else if (diff < 0) {
    prefix = `Tổng chi phí thực tế: ${formatVndPlain(actualTotal)} (nằm gọn trong ngân sách ${formatVndPlain(targetBudgetVnd)}, còn dư ${formatVndPlain(-diff)}).`;
  } else {
    const cleanReason = upgradeReason.trim().replace(/^[,\s]+/, "");
    const reasonSuffix = cleanReason ? ` ${cleanReason}` : "";
    const scope = strictBudget
      ? "so với ngân sách"
      : `nằm trong biên độ ${toleranceLabel} của ngân sách`;
    prefix = `Tổng chi phí thực tế: ${formatVndPlain(actualTotal)} (${scope} ${formatVndPlain(targetBudgetVnd)}, nhỉnh hơn ${formatVndPlain(diff)}${reasonSuffix}).`;
  }

  return cleanedCommentary ? `${prefix} ${cleanedCommentary}` : prefix;
}

function localReason(cat: ComponentCategory, c: TrackedComponent, need: string): string {
  const price = `${formatVND(c.cheapest_price ?? 0)} tại ${c.cheapest_shop ?? "shop rẻ nhất"}`;
  const note = c.spec_note.replace(/\s*·\s*/g, ", ");
  const lead: Record<ComponentCategory, string> = {
    CPU: `Mình chọn ${c.name} làm bộ xử lý vì đủ sức đáp ứng nhu cầu ${need}`,
    Mainboard: `${c.name} là bo mạch phù hợp để ghép với CPU đã chọn, đủ cấp điện ổn định cho nhu cầu ${need}`,
    RAM: `${c.name} cho dung lượng và băng thông vừa đủ để đa nhiệm mượt với nhu cầu ${need}`,
    VGA: `${c.name} là card đồ họa được dồn ngân sách vì ảnh hưởng nhiều nhất tới trải nghiệm ${need}`,
    SSD: `${c.name} giúp tải game, dự án và dữ liệu nhanh, phù hợp với nhu cầu ${need}`,
    PSU: `${c.name} cấp nguồn đủ công suất và có dư địa an toàn cho CPU + card đồ họa`,
    Cooler: `${c.name} giữ nhiệt độ CPU ổn định khi chạy tải nặng lâu`,
    Case: `${c.name} có luồng gió tốt và đủ chỗ cho card đồ họa cùng tản nhiệt đã chọn`,
  };
  return `${lead[cat]}. Thông số: ${note}. Giá hiện tại ${price}.`;
}

function formatSelectedPartsList(
  selection: BuildSelection,
  byId: Map<string, TrackedComponent>
): string {
  return BUILDER_CATEGORIES.map((cat) => {
    const c = byId.get(selection[cat])!;
    return `- ${cat}: [${c.id}] ${c.name} — ${formatVndPlain(c.cheapest_price ?? 0)} tại ${c.cheapest_shop ?? "shop rẻ nhất"} (${c.spec_note})`;
  }).join("\n");
}

let cachedPriceAnchors: { key: string; text: string } | null = null;

function getDynamicPriceAnchors(
  components: TrackedComponent[],
  snapshotDate: string
): string {
  const cacheKey = `${snapshotDate}:${components.length}`;
  if (cachedPriceAnchors && cachedPriceAnchors.key === cacheKey) {
    return cachedPriceAnchors.text;
  }

  const byId = new Map(components.map((c) => [c.id, c]));
  const specs = [
    {
      label: "Mốc 25 triệu (Cân bằng)",
      target: 25_000_000,
      priority: "balanced" as AutoBuildPriority,
      needsHighVram: false,
      minGpuVramGb: 0,
    },
    {
      label: "Mốc 45 triệu (Gaming + AI 16GB VRAM)",
      target: 45_000_000,
      priority: "gpu" as AutoBuildPriority,
      needsHighVram: true,
      minGpuVramGb: 16,
    },
    {
      label: "Mốc 65 triệu (High-End + AI 16GB VRAM)",
      target: 65_000_000,
      priority: "gpu" as AutoBuildPriority,
      needsHighVram: true,
      minGpuVramGb: 16,
    },
  ];

  const lines: string[] = [];
  for (const s of specs) {
    const res = autoBuildPc(
      {
        budgetVnd: Math.round(s.target * 1.05),
        targetBudgetVnd: s.target,
        minBudgetVnd: Math.round(s.target * 0.93),
        priority: s.priority,
        needsHighVram: s.needsHighVram,
        minGpuVramGb: s.minGpuVramGb,
      },
      components
    );
    if (!res.ok) continue;
    const cpu = byId.get(res.selection.CPU)?.name ?? res.selection.CPU;
    const vga = byId.get(res.selection.VGA)?.name ?? res.selection.VGA;
    const mb = byId.get(res.selection.Mainboard)?.name ?? res.selection.Mainboard;
    const ram = byId.get(res.selection.RAM)?.name ?? res.selection.RAM;
    const ssd = byId.get(res.selection.SSD)?.name ?? res.selection.SSD;
    lines.push(
      `- ${s.label}: Tổng ${formatVndPlain(res.totalPrice)} (${res.allocationSummary}) — CPU ${cpu}, VGA ${vga}, Main ${mb}, RAM ${ram}, SSD ${ssd}`
    );
  }

  const text = lines.join("\n");
  cachedPriceAnchors = { key: cacheKey, text };
  return text;
}

interface AdvisorIntent {
  intentType: AdvisorIntentType;
  budgetVnd: number;
  hasExplicitBudget: boolean;
  strictBudget: boolean;
  isRelativeAdjustment: boolean;
  isBudgetIncrease: boolean;
  preferredCpuVendor: "Intel" | "AMD" | null;
  minGpuVramGb: number | null;
  priority: AutoBuildPriority;
  needsHighVram: boolean;
  lockedPartIds: string[];
  userGoalSummary: string;
  parsedBy: "gemini" | "local";
  workingModel?: string;
}

function buildIntentExtractionPrompt(
  components: TrackedComponent[],
  anchorsText: string
): string {
  const catalog = components
    .filter((c) => c.cheapest_price !== null && c.cheapest_price > 0)
    .map((c) => `${c.id} | ${c.category} | ${c.name}`)
    .join("\n");

  const anchorsSection = anchorsText
    ? `\nMỐC GIÁ THỰC TẾ HÔM NAY ĐỂ THAM CHIẾU PHÂN BỔ:\n${anchorsText}\n`
    : "";

  return `Bạn là bộ phân tích ý định xây dựng cấu hình PC từ hội thoại tiếng Việt.
Hãy đọc toàn bộ lịch sử chat và tin nhắn mới nhất để trích xuất yêu cầu hiện tại của người dùng thành JSON thuần:
{
  "intentType": "build_or_modify" | "question_only",
  "budgetVnd": 50000000,
  "strictBudget": false,
  "isRelativeAdjustment": false,
  "budgetDirection": "new" | "increase" | "decrease" | "same",
  "preferredCpuVendor": null,
  "minGpuVramGb": null,
  "priority": "gpu" | "cpu" | "ram-ssd" | "balanced",
  "needsHighVram": true,
  "lockedPartIds": [],
  "userGoalSummary": "tóm tắt ngắn gọn tỷ lệ & nhu cầu bằng tiếng Việt"
}

Quy tắc:
- intentType:
  * Chọn "question_only" khi người dùng chỉ đang hỏi thắc mắc kỹ thuật, kiểm tra tính khả thi vật lý (VD: kết hợp/lắp chung cả tản khí lẫn tản nước), hỏi tương thích (VD: "nguồn 750W có gánh nổi không?", "main B650M lắp vừa case không?", "RAM DDR4 lắp main AM5 được không?", "có nghẽn cổ chai không?"), hoặc hỏi chi phí/giá ("đổi sang tản AIO 360mm tốn thêm mấy trăm", "nâng SSD 2TB thêm bao nhiêu tiền?", "RTX 5070 Ti giá bao nhiêu?") mà CHƯA chốt build mới hay chốt đổi cấu hình.
  * Chọn "build_or_modify" khi người dùng yêu cầu build PC mới hoặc chốt lệnh sửa cấu hình / tăng giảm ngân sách (VD: "Build PC 50 triệu...", "thêm 5 triệu đi", "bớt 5 triệu", "đổi sang tản nước AIO 360mm đi", "đổi sang CPU Intel", "nâng lên VGA 16GB VRAM").
- budgetVnd: Tổng ngân sách mục tiêu MỚI bằng VNĐ. Nếu người dùng điều chỉnh tương đối từ cấu hình trước (VD trước đó 50 triệu rồi nói "thêm 5 triệu", "tăng 3tr", "bớt 5 triệu", "nâng lên 55 triệu"), PHẢI tính tổng mới (50000000 + 5000000 = 55000000) chứ KHÔNG trả về số chênh lệch 5000000. Nếu không nêu rõ thì trả về 25000000.
- Nếu trong lịch sử trước đó có câu hỏi chỉ để hỏi giá / hỏi kỹ thuật (VD hỏi giá CPU hãng khác), KHÔNG tự đổi hãng CPU hoặc đổi ngân sách theo câu hỏi tham khảo đó trừ khi người dùng chốt đổi.
- isRelativeAdjustment: true nếu tin nhắn mới nhất là lệnh điều chỉnh ngân sách tương đối/nối tiếp từ cấu hình trước ("thêm X triệu", "tăng X triệu", "bớt X triệu", "nâng lên X triệu", "giảm xuống X triệu"). Mặc định false.
- budgetDirection: "increase" nếu tăng ngân sách so với lượt trước, "decrease" nếu giảm, "same" nếu giữ nguyên, "new" nếu là yêu cầu mới đầu tiên.
- preferredCpuVendor: "Intel" nếu người dùng yêu cầu CPU Intel/Core Ultra/Core i; "AMD" nếu yêu cầu CPU AMD/Ryzen; còn lại null.
- minGpuVramGb: số nguyên (VD 16) nếu người dùng yêu cầu rõ mức VRAM VGA (VD "nâng lên VGA 16GB VRAM"); còn lại null.
- strictBudget: true CHỈ KHI người dùng ghi rõ "tối đa", "không vượt quá", "cứng", "không quá". Mặc định là false (cho phép linh hoạt ±5%, hoặc ±3% khi điều chỉnh tương đối).
- priority: chọn "gpu" nếu ưu tiên Gaming / FPS / AI / LLM / Blender / Đồ họa / 3D; "cpu" nếu ưu tiên CPU; "ram-ssd" nếu chỉ thiên về Dev / Docker / nhiều RAM không game/AI; còn lại "balanced".
- needsHighVram: true nếu nhắc AI, LLM, Stable Diffusion, ComfyUI, Blender, dựng phim 3D/4K, render, đồ họa.
- lockedPartIds: CHỈ điền ID hợp lệ từ DANH MỤC dưới đây nếu người dùng chỉ đích danh linh kiện cụ thể hoặc chốt đổi từ cấu hình trước (tối đa 1 ID mỗi loại). Nếu không yêu cầu cụ thể thì để [].
- userGoalSummary: ví dụ "70% gaming FPS, 30% làm việc AI, đồ họa và lập trình".
${anchorsSection}
DANH MỤC HỢP LỆ (id | loại | tên):
${catalog}`;
}

function filterLocksAgainstVendor(
  lockedIds: string[],
  vendor: "Intel" | "AMD" | null,
  byId: Map<string, TrackedComponent>
): string[] {
  if (!vendor) return lockedIds;
  return lockedIds.filter((id) => {
    const comp = byId.get(id);
    if (!comp) return false;
    if (comp.category === "CPU") {
      const sock = inferCpuProfile(comp).socket;
      const isIntel = sock === "LGA1700" || sock === "LGA1851";
      return vendor === "Intel" ? isIntel : !isIntel;
    }
    if (comp.category === "Mainboard") {
      const sock = inferMbProfile(comp).socket;
      const isIntel = sock === "LGA1700" || sock === "LGA1851";
      return vendor === "Intel" ? isIntel : !isIntel;
    }
    return true;
  });
}

function mergeLockedPartIds(
  primaryLocks: string[],
  secondaryLocks: string[],
  vendor: "Intel" | "AMD" | null,
  byId: Map<string, TrackedComponent>
): string[] {
  const byCategory = new Map<ComponentCategory, string>();
  for (const id of [...primaryLocks, ...secondaryLocks]) {
    const comp = byId.get(id);
    if (comp && !byCategory.has(comp.category)) {
      byCategory.set(comp.category, comp.id);
    }
  }
  return filterLocksAgainstVendor(Array.from(byCategory.values()), vendor, byId);
}

async function extractAdvisorIntent(
  apiKey: string,
  messages: AdvisorMessage[],
  components: TrackedComponent[],
  discoveryQueue: string[],
  previousBuild: PreviousBuildContext | null,
  anchorsText: string
): Promise<{ intent: AdvisorIntent; keyInvalid: boolean }> {
  const allUserTexts = messages
    .filter((m) => m.role === "user")
    .map((m) => m.content);
  const buildUserTexts = getBuildUserTexts(messages);
  const latestUserText = allUserTexts[allUserTexts.length - 1] ?? "";
  const localIntentType = detectLocalIntentType(latestUserText);
  const timeline = resolveBudgetTimeline(messages, previousBuild);
  const combinedUserText = buildUserTexts.join(" ");
  const latestHasWorkload =
    detectPriority(latestUserText) !== "balanced" ||
    detectNeedsHighVram(latestUserText);
  const analysisText = latestHasWorkload ? latestUserText : combinedUserText;

  const byId = new Map(
    components
      .filter((c) => c.cheapest_price !== null && c.cheapest_price > 0)
      .map((c) => [c.id, c])
  );

  const localPriority = detectPriority(analysisText);
  const localNeedsHighVram = detectNeedsHighVram(analysisText);
  const localVendor = detectCpuVendorPreference(messages);
  const localMinVram = detectExplicitMinVram(messages);
  const localExplicitLocks = filterLocksAgainstVendor(
    detectLocalExplicitPartLocks(latestUserText, components, previousBuild, byId),
    localVendor,
    byId
  );

  const localIntent: AdvisorIntent = {
    intentType: localIntentType,
    budgetVnd: timeline.budgetVnd,
    hasExplicitBudget: timeline.hasExplicitBudget,
    strictBudget: hasStrictBudgetKeyword(messages),
    isRelativeAdjustment: timeline.isRelativeAdjustment,
    isBudgetIncrease: timeline.isBudgetIncrease,
    preferredCpuVendor: localVendor,
    minGpuVramGb: localMinVram,
    priority: localPriority,
    needsHighVram:
      localNeedsHighVram || (localMinVram !== null && localMinVram >= 16),
    lockedPartIds: localExplicitLocks,
    userGoalSummary: buildLocalGoalSummary(analysisText, localPriority),
    parsedBy: "local",
  };

  if (!apiKey || discoveryQueue.length === 0) {
    return { intent: localIntent, keyInvalid: false };
  }

  let contents = messages.slice(-12).map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content.slice(0, 2000) }],
  }));
  while (contents.length > 0 && contents[0].role !== "user") {
    contents = contents.slice(1);
  }
  if (contents.length === 0) {
    return { intent: localIntent, keyInvalid: false };
  }

  const system = buildIntentExtractionPrompt(components, anchorsText);
  const hasExplicitModifyOrBuild =
    parseBudgetUpdate(latestUserText) !== null ||
    /(?:build\s*pc|lên\s*cấu\s*hình|tư\s*vấn\s*cấu\s*hình|(?:đổi|chuyển|nâng|thay)\s+(?:sang|qua|lên|bằng)[^?]+(?:đi|nhé|nha|giúp|cho\s*mình)|đổi\s*sang\s*cpu\s*(?:intel|amd)|nâng\s*lên\s*vga\s*\d+\s*gb)/i.test(
      latestUserText
    );

  for (const model of discoveryQueue) {
    const r = await geminiRequestWithRetry(apiKey, model, {
      system,
      contents,
      json: true,
      timeoutMs: 18_000,
    });
    if (!r.ok) {
      if (isInvalidApiKeyFailure(r)) {
        return { intent: localIntent, keyInvalid: true };
      }
      continue;
    }
    if (!r.text) continue;

    try {
      const start = r.text.indexOf("{");
      const end = r.text.lastIndexOf("}");
      if (start < 0 || end <= start) continue;
      const data = JSON.parse(r.text.slice(start, end + 1));

      const intentType: AdvisorIntentType =
        localIntentType === "question_only"
          ? "question_only"
          : data.intentType === "question_only" && !hasExplicitModifyOrBuild
            ? "question_only"
            : "build_or_modify";

      let parsedBudget: number | null = null;
      if (typeof data.budgetVnd === "number" && Number.isFinite(data.budgetVnd)) {
        const rawNum =
          data.budgetVnd >= 1 && data.budgetVnd <= 1000
            ? Math.round(data.budgetVnd * 1_000_000)
            : Math.round(data.budgetVnd);
        if (rawNum >= 1_000_000 && rawNum <= 500_000_000) {
          parsedBudget = rawNum;
        }
      }
      if (
        timeline.latestDeltaAmount !== null &&
        parsedBudget === timeline.latestDeltaAmount &&
        localIntent.budgetVnd > parsedBudget
      ) {
        parsedBudget = localIntent.budgetVnd;
      }

      const finalBudget = parsedBudget ?? localIntent.budgetVnd;
      const isRelativeAdjustment =
        Boolean(data.isRelativeAdjustment) || localIntent.isRelativeAdjustment;
      const prevRef =
        previousBuild?.previousTargetBudget ?? previousBuild?.actualTotal ?? null;
      const isBudgetIncrease =
        previousBuild !== null &&
        ((data.budgetDirection === "increase" && !localVendor) ||
          localIntent.isBudgetIncrease ||
          (prevRef !== null && finalBudget > prevRef + 500_000));

      const preferredCpuVendor =
        localVendor ??
        (data.preferredCpuVendor === "Intel" || data.preferredCpuVendor === "AMD"
          ? data.preferredCpuVendor
          : null);

      const geminiMinVram =
        typeof data.minGpuVramGb === "number" &&
        Number.isFinite(data.minGpuVramGb) &&
        data.minGpuVramGb >= 8 &&
        data.minGpuVramGb <= 32
          ? Math.round(data.minGpuVramGb)
          : null;
      const minGpuVramGb = localMinVram ?? geminiMinVram;

      const validPriority =
        data.priority === "gpu" ||
        data.priority === "cpu" ||
        data.priority === "ram-ssd" ||
        data.priority === "balanced"
          ? (data.priority as AutoBuildPriority)
          : localIntent.priority;

      const geminiLockIds: string[] = [];
      if (Array.isArray(data.lockedPartIds)) {
        for (const rawId of data.lockedPartIds) {
          const comp = byId.get(String(rawId));
          if (comp) geminiLockIds.push(comp.id);
        }
      }
      const lockedPartIds = mergeLockedPartIds(
        localExplicitLocks,
        geminiLockIds,
        preferredCpuVendor,
        byId
      );

      const goalSummary =
        typeof data.userGoalSummary === "string" && data.userGoalSummary.trim()
          ? data.userGoalSummary.trim()
          : localIntent.userGoalSummary;

      return {
        intent: {
          intentType,
          budgetVnd: finalBudget,
          hasExplicitBudget:
            parsedBudget !== null || localIntent.hasExplicitBudget,
          strictBudget: Boolean(data.strictBudget) || localIntent.strictBudget,
          isRelativeAdjustment,
          isBudgetIncrease,
          preferredCpuVendor,
          minGpuVramGb,
          priority: validPriority,
          needsHighVram:
            (typeof data.needsHighVram === "boolean"
              ? data.needsHighVram
              : localIntent.needsHighVram) ||
            (minGpuVramGb !== null && minGpuVramGb >= 16),
          lockedPartIds,
          userGoalSummary: goalSummary,
          parsedBy: "gemini",
          workingModel: model,
        },
        keyInvalid: false,
      };
    } catch {
      continue;
    }
  }

  return { intent: localIntent, keyInvalid: false };
}

function normalizeTokenText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[()·/,+]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildModelAliases(comp: TrackedComponent): string[] {
  const base = normalizeTokenText(comp.name)
    .replace(
      /^(?:bộ vi xử lý|card đồ họa|vga|bo mạch chủ|mainboard|ổ cứng ssd|ổ cứng|tản nhiệt nước aio|tản nhiệt khí|tản nhiệt|vỏ case|nguồn máy tính|nguồn|ram)\s+/,
      ""
    )
    .trim();
  const aliases = new Set<string>();
  const addAlias = (a: string) => {
    const trimmed = a.trim();
    if (!trimmed) return;
    if (
      trimmed.length >= 4 &&
      !/^(ddr[45]|nvme|pcie|gen4|atx|matx|gold|bronze|black|white)$/.test(trimmed)
    ) {
      aliases.add(trimmed);
    }
  };

  addAlias(base);
  const stripped = base
    .replace(/^(?:nvidia geforce|amd radeon|intel|amd)\s+/, "")
    .replace(/\s+giá rẻ nhất$/, "")
    .trim();
  addAlias(stripped);

  // Chipset / short code from Mainboard or CPU
  if (comp.category === "Mainboard") {
    const m = stripped.match(/\b([abxhz]\d{3}m?)\b/);
    if (m) addAlias(m[1]);
  } else if (comp.category === "VGA") {
    const noVram = stripped.replace(/\s+\d{1,2}gb$/, "").trim();
    addAlias(noVram);
  } else if (comp.category === "CPU") {
    const noVendor = stripped.replace(/^(?:core\s+ultra\s+[579]|core\s+i[3579]|ryzen\s+[3579])\s+/, "").trim();
    if (noVendor.length >= 4 && /\d{3,4}/.test(noVendor)) {
      addAlias(noVendor);
    }
  }

  return Array.from(aliases);
}

function matchTargetComponentsFromQuestion(
  question: string,
  components: TrackedComponent[],
  previousBuild: PreviousBuildContext | null,
  byId: Map<string, TrackedComponent>
): TrackedComponent[] {
  const priced = components
    .filter((c) => c.cheapest_price !== null && c.cheapest_price > 0)
    .sort((a, b) => (a.cheapest_price ?? 0) - (b.cheapest_price ?? 0));
  const t = question.toLowerCase();
  const normQ = ` ${normalizeTokenText(question)} `;
  const results: TrackedComponent[] = [];
  const seenIds = new Set<string>();

  const pushUnique = (comp: TrackedComponent | undefined) => {
    if (comp && !seenIds.has(comp.id)) {
      seenIds.add(comp.id);
      results.push(comp);
    }
  };

  // 1. Khớp theo tên model cụ thể (ưu tiên chuỗi dài/cụ thể trước để tránh "5070" ăn nhầm "5070 Ti")
  const aliasEntries: { alias: string; comp: TrackedComponent }[] = [];
  for (const comp of priced) {
    if (comp.id.includes("discovered")) continue;
    for (const alias of buildModelAliases(comp)) {
      aliasEntries.push({ alias, comp });
    }
  }
  aliasEntries.sort((a, b) => b.alias.length - a.alias.length);

  const suffixGuard = /^(?:ti|super|xt|xtx|x3d|plus|kf|ks|pro)\b/i;
  const matchedCatsByName = new Set<ComponentCategory>();
  for (const { alias, comp } of aliasEntries) {
    const re = new RegExp(`(?<![a-z0-9])${escapeRegExp(alias)}(?![a-z0-9])`, "i");
    const m = re.exec(normQ);
    if (!m) continue;
    const afterText = normQ.slice(m.index + m[0].length).trimStart();
    if (
      suffixGuard.test(afterText) &&
      !alias.endsWith(afterText.split(/\s+/)[0] ?? "")
    ) {
      continue;
    }
    if (!matchedCatsByName.has(comp.category) || results.length < 3) {
      pushUnique(comp);
      matchedCatsByName.add(comp.category);
    }
  }

  // 2. Khớp theo thông số kỹ thuật (AIO 360mm, AIO 240mm, SSD 2TB, RAM 64GB, PSU 850W...)
  if (/aio\s*360|tản(?:\s*nhiệt)?\s*(?:nước)?\s*360|\b360\s*mm\b/i.test(t)) {
    priced
      .filter((c) => c.category === "Cooler" && inferCoolerProfile(c).type === "aio-360")
      .forEach(pushUnique);
  } else if (/aio\s*240|tản(?:\s*nhiệt)?\s*(?:nước)?\s*240|\b240\s*mm\b/i.test(t)) {
    priced
      .filter((c) => c.category === "Cooler" && inferCoolerProfile(c).type === "aio-240")
      .forEach(pushUnique);
  } else if (/(?:tản(?:\s*nhiệt)?\s*nước|\baio\b)/i.test(t)) {
    priced
      .filter((c) => c.category === "Cooler" && inferCoolerProfile(c).radiatorMm >= 240)
      .forEach(pushUnique);
  } else if (/tháp\s*đôi/i.test(t)) {
    priced
      .filter((c) => c.category === "Cooler" && inferCoolerProfile(c).type === "air-dual")
      .forEach(pushUnique);
  }

  if (/990\s*pro/i.test(t)) {
    priced
      .filter((c) => c.category === "SSD" && /990\s*pro/i.test(c.name))
      .forEach(pushUnique);
  } else if (/\b2\s*tb\b/i.test(t)) {
    priced
      .filter((c) => c.category === "SSD" && inferSsdProfile(c).capacityTb >= 2)
      .forEach(pushUnique);
  } else if (/\b1\s*tb\b/i.test(t) && /(?:ssd|ổ\s*cứng|nvme)/i.test(t)) {
    priced
      .filter((c) => c.category === "SSD" && inferSsdProfile(c).capacityTb === 1)
      .forEach(pushUnique);
  }

  const tNoVram = t.replace(/\d+\s*gb\s*vram|vram\s*(?:>=|từ)?\s*\d+\s*gb/gi, "");
  const prevMb = previousBuild?.selection.Mainboard
    ? byId.get(previousBuild.selection.Mainboard)
    : undefined;
  const preferDdr4 =
    /\bddr4\b/i.test(tNoVram) ||
    (!/\bddr5\b/i.test(tNoVram) &&
      prevMb !== undefined &&
      inferMbProfile(prevMb).ramSupport === "DDR4");
  if (/\b64\s*gb\b/i.test(tNoVram)) {
    priced
      .filter(
        (c) =>
          c.category === "RAM" &&
          inferRamProfile(c).capacityGb >= 64 &&
          inferRamProfile(c).type === (preferDdr4 ? "DDR4" : "DDR5")
      )
      .forEach(pushUnique);
    priced
      .filter((c) => c.category === "RAM" && inferRamProfile(c).capacityGb >= 64)
      .forEach(pushUnique);
  } else if (/\b32\s*gb\b/i.test(tNoVram) && /\bram\b/i.test(tNoVram)) {
    priced
      .filter(
        (c) =>
          c.category === "RAM" &&
          inferRamProfile(c).capacityGb === 32 &&
          inferRamProfile(c).type === (preferDdr4 ? "DDR4" : "DDR5")
      )
      .forEach(pushUnique);
  } else if (/\b16\s*gb\b/i.test(tNoVram) && /\bram\b/i.test(tNoVram)) {
    priced
      .filter(
        (c) =>
          c.category === "RAM" &&
          inferRamProfile(c).capacityGb === 16 &&
          inferRamProfile(c).type === (preferDdr4 ? "DDR4" : "DDR5")
      )
      .forEach(pushUnique);
  }

  const psuWattMatch = t.match(/(?:nguồn|psu|lên|đổi|thêm)[^.\n]{0,20}\b(1000|850|750|650|550)\s*w\b|\b(1000|850|750|650|550)\s*w\b/i);
  if (psuWattMatch && /(?:nguồn|psu|công\s*suất|gánh|nâng|lên)/i.test(t)) {
    const w = parseInt(psuWattMatch[1] || psuWattMatch[2], 10);
    const exactPsu = priced.filter(
      (c) => c.category === "PSU" && inferPsuProfile(c).watts === w
    );
    if (exactPsu.length > 0) exactPsu.forEach(pushUnique);
    else {
      priced
        .filter((c) => c.category === "PSU" && inferPsuProfile(c).watts >= w)
        .forEach(pushUnique);
    }
  }

  return results;
}

function formatDeltaPhrase(delta: number): string {
  if (delta > 0) return `tăng thêm ${formatVndPlain(delta)}`;
  if (delta < 0) return `tiết kiệm ${formatVndPlain(-delta)}`;
  return "không chênh lệch thêm (0đ)";
}

function findCheapestCompatibleCaseForRadiator(
  radMm: number,
  components: TrackedComponent[],
  previousBuild: PreviousBuildContext | null,
  byId: Map<string, TrackedComponent>
): TrackedComponent | undefined {
  const prevMb = previousBuild?.selection.Mainboard
    ? byId.get(previousBuild.selection.Mainboard)
    : undefined;
  const prevGpu = previousBuild?.selection.VGA
    ? byId.get(previousBuild.selection.VGA)
    : undefined;
  const needAtx = prevMb ? inferMbProfile(prevMb).formFactor === "ATX" : false;
  const minGpuLen = prevGpu ? inferGpuProfile(prevGpu).lengthMm : 310;

  return components
    .filter((c) => {
      if (c.category !== "Case" || !c.cheapest_price || c.cheapest_price <= 0) {
        return false;
      }
      const cp = inferCaseProfile(c);
      if (cp.maxRadiatorMm < radMm) return false;
      if (needAtx && cp.maxFormFactor !== "ATX") return false;
      if (cp.maxGpuLengthMm < minGpuLen) return false;
      return true;
    })
    .sort((a, b) => (a.cheapest_price ?? 0) - (b.cheapest_price ?? 0))[0];
}

function getFullSelection(
  previousBuild: PreviousBuildContext | null
): BuildSelection | null {
  if (!previousBuild) return null;
  for (const cat of BUILDER_CATEGORIES) {
    if (!previousBuild.selection[cat]) return null;
  }
  return previousBuild.selection as BuildSelection;
}

function answerQuestionLocally(
  latestUserText: string,
  previousBuild: PreviousBuildContext | null,
  components: TrackedComponent[],
  byId: Map<string, TrackedComponent>
): string {
  const t = latestUserText.trim().toLowerCase();
  const priced = components
    .filter((c) => c.cheapest_price !== null && c.cheapest_price > 0)
    .sort((a, b) => (a.cheapest_price ?? 0) - (b.cheapest_price ?? 0));

  // 1. Vật lý phi thực tế: kết hợp / lắp chung cả tản khí lẫn tản nước AIO trên cùng 1 CPU
  if (
    /(?:kết\s*hợp|lắp\s*(?:cả|chung|song\s*song|cùng\s*lúc)|dùng\s*(?:cả|chung|song\s*song)|gắn\s*(?:cả|chung))[^.!?\n]{0,45}(?:tản(?:\s*nhiệt)?\s*khí|khí)[^.!?\n]{0,45}(?:tản(?:\s*nhiệt)?\s*nước|aio|nước)|(?:tản(?:\s*nhiệt)?\s*khí)\s*(?:và|với|lẫn|\+)\s*(?:tản(?:\s*nhiệt)?\s*nước|aio)|(?:tản(?:\s*nhiệt)?\s*nước|aio)\s*(?:và|với|lẫn|\+)\s*(?:tản(?:\s*nhiệt)?\s*khí)/i.test(
      t
    )
  ) {
    const aio240 = priced.find(
      (c) => c.category === "Cooler" && inferCoolerProfile(c).type === "aio-240"
    );
    const aio360 = priced.find(
      (c) => c.category === "Cooler" && inferCoolerProfile(c).type === "aio-360"
    );

    const lines: string[] = [
      "Về mặt kỹ thuật & vật lý, bạn **không thể lắp đồng thời cả tản nhiệt khí lẫn tản nhiệt nước AIO lên cùng 1 CPU**, vì mỗi socket CPU trên mainboard chỉ gắn được duy nhất **1 bộ tản nhiệt** (hoặc tháp tản khí, hoặc block bơm của tản nước AIO).",
      "Phương án đúng thực tế nếu muốn tản nhiệt nước đẹp & mát hơn là chọn **1 bộ tản nhiệt nước AIO (240mm hoặc 360mm) cho CPU kết hợp hệ thống quạt gió thổi/hút trong vỏ Case**.",
    ];

    const currCooler = previousBuild?.selection.Cooler
      ? byId.get(previousBuild.selection.Cooler)
      : undefined;
    if (currCooler && currCooler.cheapest_price) {
      const currPrice = currCooler.cheapest_price;
      lines.push(
        `- Tản nhiệt hiện tại trong cấu hình: **${currCooler.name}** (${formatVndPlain(currPrice)} tại ${currCooler.cheapest_shop}).`
      );
      if (aio240?.cheapest_price) {
        const d240 = aio240.cheapest_price - currPrice;
        lines.push(
          `- Nếu đổi sang **${aio240.name}** (${formatVndPlain(aio240.cheapest_price)} tại ${aio240.cheapest_shop}): ${formatDeltaPhrase(d240)}.`
        );
      }
      if (aio360?.cheapest_price) {
        const d360 = aio360.cheapest_price - currPrice;
        lines.push(
          `- Nếu đổi sang **${aio360.name}** (${formatVndPlain(aio360.cheapest_price)} tại ${aio360.cheapest_shop}): ${formatDeltaPhrase(d360)}.`
        );
      }
      const currCase = previousBuild?.selection.Case
        ? byId.get(previousBuild.selection.Case)
        : undefined;
      if (currCase && currCase.cheapest_price && inferCaseProfile(currCase).maxRadiatorMm < 360) {
        const compatCase = findCheapestCompatibleCaseForRadiator(
          360,
          components,
          previousBuild,
          byId
        );
        if (compatCase?.cheapest_price) {
          lines.push(
            `- *Lưu ý vỏ Case:* ${currCase.name} (${formatVndPlain(currCase.cheapest_price)}) chỉ hỗ trợ radiator tối đa ${inferCaseProfile(currCase).maxRadiatorMm}mm; nếu lên AIO 360mm cần đổi thêm Case 360mm (rẻ nhất: ${compatCase.name} giá ${formatVndPlain(compatCase.cheapest_price)}, chênh thêm ${formatVndPlain(compatCase.cheapest_price - currCase.cheapest_price)}).`
          );
        }
      }
    } else {
      if (aio240?.cheapest_price) {
        lines.push(
          `- Giá tham khảo AIO 240mm rẻ nhất: **${aio240.name}** — ${formatVndPlain(aio240.cheapest_price)} (${aio240.cheapest_shop}).`
        );
      }
      if (aio360?.cheapest_price) {
        lines.push(
          `- Giá tham khảo AIO 360mm rẻ nhất: **${aio360.name}** — ${formatVndPlain(aio360.cheapest_price)} (${aio360.cheapest_shop}).`
        );
      }
    }

    lines.push(
      'Nếu bạn muốn chốt đổi cấu hình hiện tại sang tản nước AIO 360mm, chỉ cần nhắn: "đổi sang tản nước AIO 360mm đi".'
    );
    return lines.join("\n");
  }

  // 2. Hỏi tương thích RAM DDR4 vs DDR5 / Socket
  if (
    /ddr4/i.test(t) &&
    /(?:am5|ddr5|lga\s*1851|b650|b850|x870|b860|z890|ryzen\s*[79]000|core\s*ultra|lắp\s*được|tương\s*thích)/i.test(
      t
    )
  ) {
    const ddr5_32 = priced.find(
      (c) =>
        c.category === "RAM" &&
        inferRamProfile(c).type === "DDR5" &&
        inferRamProfile(c).capacityGb === 32
    );
    const ddr5_16 = priced.find(
      (c) =>
        c.category === "RAM" &&
        inferRamProfile(c).type === "DDR5" &&
        inferRamProfile(c).capacityGb === 16
    );
    const lines = [
      "**Không thể lắp RAM DDR4 vào bo mạch chủ dùng chuẩn DDR5** (như B650M / B850 / X870 socket AM5 hoặc B860M / Z890 socket LGA1851) vì vị trí ngàm khóa khe cắm, số pin tín hiệu và điện áp hoàn toàn khác nhau — bắt buộc phải dùng **RAM DDR5**.",
    ];
    if (ddr5_16?.cheapest_price) {
      lines.push(
        `- DDR5 16GB tham khảo: **${ddr5_16.name}** — ${formatVndPlain(ddr5_16.cheapest_price)} (${ddr5_16.cheapest_shop}).`
      );
    }
    if (ddr5_32?.cheapest_price) {
      lines.push(
        `- DDR5 32GB (2x16GB Dual-Channel) khuyến nghị: **${ddr5_32.name}** — ${formatVndPlain(ddr5_32.cheapest_price)} (${ddr5_32.cheapest_shop}).`
      );
    }
    return lines.join("\n");
  }

  // Matched components from question
  const matched = matchTargetComponentsFromQuestion(
    latestUserText,
    components,
    previousBuild,
    byId
  );

  // 3. Hỏi nguồn có gánh nổi không
  const isPsuQuery =
    /(?:nguồn|psu)[^.!?\n]{0,35}(?:gánh|chịu|cân|đủ|nổi|ổn|thiếu|dư|kéo)|(?:có\s*(?:gánh|chịu|cân|đủ|kéo)\s*nổi)[^.!?\n]{0,35}(?:không|ko|\?)/i.test(
      t
    );
  if (isPsuQuery) {
    const wattMatch = t.match(/(\d{3,4})\s*w\b/i);
    const askedWatts = wattMatch ? parseInt(wattMatch[1], 10) : null;
    const namedGpu = matched.find((c) => c.category === "VGA");
    const namedCpu = matched.find((c) => c.category === "CPU");
    const fullSel = getFullSelection(previousBuild);

    let estimatedWatts = 450;
    let recWatts = 650;
    let gpuName = namedGpu?.name ?? "";
    let cpuName = namedCpu?.name ?? "";
    const currentPsu = previousBuild?.selection.PSU
      ? byId.get(previousBuild.selection.PSU)
      : undefined;

    if (fullSel && !namedGpu && !namedCpu) {
      const analysis = analyzeBuild(fullSel, components);
      estimatedWatts = analysis.estimatedWatts;
      recWatts = analysis.recommendedPsuWatts;
      cpuName = byId.get(fullSel.CPU)?.name ?? "CPU";
      gpuName = byId.get(fullSel.VGA)?.name ?? "VGA";
    } else {
      const refGpu =
        namedGpu ??
        (previousBuild?.selection.VGA
          ? byId.get(previousBuild.selection.VGA)
          : undefined);
      const refCpu =
        namedCpu ??
        (previousBuild?.selection.CPU
          ? byId.get(previousBuild.selection.CPU)
          : undefined);
      const gpuP = inferGpuProfile(refGpu);
      const cpuTdp = refCpu ? inferCpuProfile(refCpu).tdpW : gpuP.minPsuWatts >= 850 ? 125 : 65;
      estimatedWatts = cpuTdp + gpuP.tdpW + 105;
      const calcRec = Math.ceil((estimatedWatts * 1.35) / 50) * 50;
      recWatts = Math.max(550, Math.max(calcRec, gpuP.minPsuWatts));
      gpuName = refGpu?.name ?? "VGA";
      cpuName = refCpu?.name ?? "CPU";
    }

    const checkWatts =
      askedWatts ??
      (currentPsu ? inferPsuProfile(currentPsu).watts : recWatts);
    const recPsuComp = priced.find(
      (c) =>
        c.category === "PSU" &&
        inferPsuProfile(c).watts >= recWatts &&
        (recWatts < 750 || inferPsuProfile(c).efficiency === "Gold")
    );
    const lines: string[] = [];

    if (checkWatts < estimatedWatts * 1.15 || checkWatts < recWatts - 50) {
      lines.push(
        `**Không đủ / Không nên dùng nguồn ${checkWatts}W** cho ${gpuName ? `${gpuName}${cpuName ? ` + ${cpuName}` : ""}` : "cấu hình này"}: công suất tải ước tính đạt **~${estimatedWatts}W**, mức nguồn khuyến nghị tối thiểu là **${recWatts}W** (chuẩn Gold cho VGA/CPU hiệu năng cao để chịu xung đỉnh transient an toàn).`
      );
    } else if (checkWatts < recWatts) {
      lines.push(
        `Nguồn **${checkWatts}W** có thể chạy sát ngưỡng tải với cấu hình này (tải ước tính **~${estimatedWatts}W**, mức khuyến nghị an toàn dài hạn là **${recWatts}W**).`
      );
    } else {
      lines.push(
        `**Có, nguồn ${checkWatts}W gánh tốt** cấu hình này${cpuName && gpuName ? ` (${cpuName} + ${gpuName})` : ""}. Tổng điện năng ước tính ở mức tải nặng **~${estimatedWatts}W**, ngưỡng nguồn khuyến nghị tối thiểu là **${recWatts}W**, nên ${checkWatts}W vẫn còn dư khoảng ${checkWatts - estimatedWatts}W headroom an toàn.`
      );
    }

    if (recPsuComp?.cheapest_price) {
      if (currentPsu?.cheapest_price && currentPsu.id !== recPsuComp.id) {
        const delta = recPsuComp.cheapest_price - currentPsu.cheapest_price;
        lines.push(
          `- Nguồn đang chọn: **${currentPsu.name}** (${formatVndPlain(currentPsu.cheapest_price)}). Nguồn khuyến nghị **${recPsuComp.name}**: ${formatVndPlain(recPsuComp.cheapest_price)} tại ${recPsuComp.cheapest_shop} (${formatDeltaPhrase(delta)}).`
        );
      } else {
        lines.push(
          `- Nguồn khuyến nghị trong bảng giá: **${recPsuComp.name}** — ${formatVndPlain(recPsuComp.cheapest_price)} (${recPsuComp.cheapest_shop}).`
        );
      }
    }
    return lines.join("\n");
  }

  // 4. Hỏi tương thích kích thước Case / Mainboard / Radiator / VGA
  const isFitQuery =
    /(?:lắp\s*vừa|có\s*vừa|vừa\s*(?:case|vỏ)|hỗ\s*trợ\s*(?:radiator|360|240))/i.test(
      t
    );
  if (isFitQuery) {
    const namedCase = matched.find((c) => c.category === "Case");
    const currCase =
      namedCase ??
      (previousBuild?.selection.Case
        ? byId.get(previousBuild.selection.Case)
        : undefined);
    const namedMb = matched.find((c) => c.category === "Mainboard");
    const currMb =
      namedMb ??
      (previousBuild?.selection.Mainboard
        ? byId.get(previousBuild.selection.Mainboard)
        : undefined);

    // 4a. Radiator 360mm / 240mm vừa Case không
    if (/(?:aio|tản|360|240|radiator)/i.test(t)) {
      const reqRad = /360/i.test(t) ? 360 : 240;
      if (currCase) {
        const cp = inferCaseProfile(currCase);
        if (cp.maxRadiatorMm >= reqRad) {
          return `**Có, lắp vừa hoàn toàn.** Vỏ Case **${currCase.name}** hỗ trợ radiator tối đa **${cp.maxRadiatorMm}mm**, lắp gọn tản nước AIO ${reqRad}mm.`;
        }
        const compatCase = findCheapestCompatibleCaseForRadiator(
          reqRad,
          components,
          previousBuild,
          byId
        );
        const lines = [
          `**Không vừa:** Vỏ Case **${currCase.name}** (${formatVndPlain(currCase.cheapest_price ?? 0)}) chỉ hỗ trợ radiator tối đa **${cp.maxRadiatorMm}mm**, không lắp vừa tản nước AIO ${reqRad}mm.`,
        ];
        if (compatCase?.cheapest_price && currCase.cheapest_price) {
          lines.push(
            `- Để lắp được AIO ${reqRad}mm, bạn có thể đổi sang Case hỗ trợ ${reqRad}mm rẻ nhất là **${compatCase.name}** (${formatVndPlain(compatCase.cheapest_price)} tại ${compatCase.cheapest_shop}, ${formatDeltaPhrase(compatCase.cheapest_price - currCase.cheapest_price)}).`
          );
        }
        return lines.join("\n");
      }
      const radCases = priced.filter(
        (c) => c.category === "Case" && inferCaseProfile(c).maxRadiatorMm >= reqRad
      );
      if (radCases.length > 0 && radCases[0].cheapest_price) {
        return `Tản nước AIO ${reqRad}mm cần vỏ Case hỗ trợ radiator tối thiểu ${reqRad}mm. Mẫu Case hỗ trợ ${reqRad}mm rẻ nhất hiện có là **${radCases[0].name}** giá ${formatVndPlain(radCases[0].cheapest_price)} tại ${radCases[0].cheapest_shop}.`;
      }
    }

    // 4b. Mainboard vừa Case không
    if (currMb || /(?:main|bo\s*mạch|atx|matx)/i.test(t)) {
      const mbTarget = currMb ?? priced.find((c) => /b650m/i.test(c.id));
      const mbP = inferMbProfile(mbTarget);
      if (currCase) {
        const cp = inferCaseProfile(currCase);
        const fits = mbP.formFactor === "mATX" || cp.maxFormFactor === "ATX";
        if (fits) {
          return `**Có, lắp vừa hoàn toàn.** ${mbTarget?.name ?? "Mainboard"} chuẩn **${mbP.formFactor}**, tương thích với vỏ Case **${currCase.name}** (hỗ trợ tối đa chuẩn **${cp.maxFormFactor}**).`;
        }
        const atxCase = priced.find(
          (c) => c.category === "Case" && inferCaseProfile(c).maxFormFactor === "ATX"
        );
        return `**Không vừa:** ${mbTarget?.name ?? "Mainboard"} chuẩn ATX lớn hơn mức tối đa ${cp.maxFormFactor} của vỏ Case **${currCase.name}**.${atxCase?.cheapest_price && currCase.cheapest_price ? ` Cần đổi sang Case ATX (rẻ nhất: ${atxCase.name} giá ${formatVndPlain(atxCase.cheapest_price)}, ${formatDeltaPhrase(atxCase.cheapest_price - currCase.cheapest_price)}).` : ""}`;
      }
      return `${mbTarget?.name ?? "Mainboard"} dùng chuẩn **${mbP.formFactor}**, lắp vừa tất cả các vỏ Case **mATX** và **Mid-Tower ATX** trong danh mục.`;
    }
  }

  // 5. Hỏi giá linh kiện cụ thể hoặc chi phí chênh lệch khi đổi/nâng cấp 1 món
  if (matched.length > 0) {
    const target = matched[0];
    const targetPrice = target.cheapest_price ?? 0;
    const alt = matched.find(
      (c) => c.category === target.category && c.id !== target.id
    );
    const currPart = previousBuild?.selection[target.category]
      ? byId.get(previousBuild.selection[target.category]!)
      : undefined;

    const lines: string[] = [];
    if (currPart && currPart.cheapest_price) {
      const currPrice = currPart.cheapest_price;
      const delta = targetPrice - currPrice;
      const newTotal = previousBuild!.actualTotal + delta;
      lines.push(
        `Đổi ${target.category} từ **${currPart.name}** (${formatVndPlain(currPrice)}) sang **${target.name}** (${formatVndPlain(targetPrice)} tại ${target.cheapest_shop ?? "shop rẻ nhất"}): **${formatDeltaPhrase(delta)}**, nâng tổng cấu hình ước tính lên **${formatVndPlain(newTotal)}**.`
      );
      if (alt?.cheapest_price) {
        const altDelta = alt.cheapest_price - currPrice;
        lines.push(
          `- Phương án thay thế khác: **${alt.name}** — ${formatVndPlain(alt.cheapest_price)} (${alt.cheapest_shop ?? "shop rẻ nhất"}, ${formatDeltaPhrase(altDelta)}).`
        );
      }

      // Kiểm tra hiệu ứng phụ tương thích khi đổi 1 món
      if (target.category === "Cooler") {
        const tp = inferCoolerProfile(target);
        const currCase = previousBuild?.selection.Case
          ? byId.get(previousBuild.selection.Case)
          : undefined;
        if (
          tp.radiatorMm > 0 &&
          currCase?.cheapest_price &&
          inferCaseProfile(currCase).maxRadiatorMm < tp.radiatorMm
        ) {
          const compatCase = findCheapestCompatibleCaseForRadiator(
            tp.radiatorMm,
            components,
            previousBuild,
            byId
          );
          if (compatCase?.cheapest_price) {
            lines.push(
              `- *Lưu ý tương thích Case:* Vỏ Case ${currCase.name} (${formatVndPlain(currCase.cheapest_price)}) chỉ gắn tối đa radiator ${inferCaseProfile(currCase).maxRadiatorMm}mm, nên nếu lên AIO ${tp.radiatorMm}mm cần đổi thêm sang Case như **${compatCase.name}** (${formatVndPlain(compatCase.cheapest_price)}, thêm ${formatVndPlain(compatCase.cheapest_price - currCase.cheapest_price)}).`
            );
          }
        }
      } else if (target.category === "VGA") {
        const gp = inferGpuProfile(target);
        const currPsu = previousBuild?.selection.PSU
          ? byId.get(previousBuild.selection.PSU)
          : undefined;
        if (currPsu?.cheapest_price && inferPsuProfile(currPsu).watts < gp.minPsuWatts) {
          const recPsu = priced.find(
            (c) => c.category === "PSU" && inferPsuProfile(c).watts >= gp.minPsuWatts
          );
          if (recPsu?.cheapest_price) {
            lines.push(
              `- *Lưu ý nguồn:* ${target.name} yêu cầu tối thiểu ${gp.minPsuWatts}W (nguồn hiện tại ${inferPsuProfile(currPsu).watts}W); nên lên **${recPsu.name}** (${formatVndPlain(recPsu.cheapest_price)}, thêm ${formatVndPlain(recPsu.cheapest_price - currPsu.cheapest_price)}).`
            );
          }
        }
      } else if (target.category === "RAM") {
        const rp = inferRamProfile(target);
        const currMb = previousBuild?.selection.Mainboard
          ? byId.get(previousBuild.selection.Mainboard)
          : undefined;
        if (currMb) {
          const mp = inferMbProfile(currMb);
          if (
            (mp.ramSupport === "DDR4" && rp.type === "DDR5") ||
            (mp.ramSupport === "DDR5" && rp.type === "DDR4")
          ) {
            lines.push(
              `- *Lưu ý tương thích:* Mainboard ${currMb.name} chỉ hỗ trợ ${mp.ramSupport}, không lắp được RAM ${rp.type}.`
            );
          }
        }
      }
    } else {
      lines.push(
        `Theo bảng giá thực tế hôm nay, **${target.name}** hiện có giá thấp nhất **${formatVndPlain(targetPrice)}** tại **${target.cheapest_shop ?? "shop rẻ nhất"}** (${target.spec_note}).`
      );
      if (alt?.cheapest_price) {
        lines.push(
          `- Lựa chọn cùng nhóm khác: **${alt.name}** — ${formatVndPlain(alt.cheapest_price)} tại ${alt.cheapest_shop ?? "shop rẻ nhất"}.`
        );
      }
    }

    return lines.join("\n");
  }

  // 6. Kiểm tra nghẽn cổ chai / phân tích tổng thể cấu hình hiện tại
  const fullSel = getFullSelection(previousBuild);
  if (fullSel) {
    const analysis = analyzeBuild(fullSel, components);
    return [
      `**Đánh giá cấu hình hiện tại (${formatVndPlain(analysis.totalPrice)}):** ${analysis.bottleneckSummary.title}.`,
      `- ${analysis.bottleneckSummary.detail}`,
      `- Gaming: ${analysis.gaming.verdict} (${analysis.gaming.recommendedResolution}) · AI/VRAM: ${analysis.localAi.vramGb}GB VRAM · Điện năng: ~${analysis.estimatedWatts}W (khuyến nghị nguồn ${analysis.recommendedPsuWatts}W, đang chọn ${analysis.selectedPsuWatts}W).`,
    ].join("\n");
  }

  return "Bạn có thể hỏi chi tiết hơn về tên linh kiện cụ thể (CPU, VGA, Mainboard, Tản nhiệt, Nguồn, Case, RAM, SSD) hoặc chọn mức ngân sách để mình kiểm tra giá thực tế và tư vấn tương thích chính xác nhé.";
}

async function answerQuestionOnly(
  apiKey: string,
  keyInvalid: boolean,
  modelOrder: string[],
  messages: AdvisorMessage[],
  latestUserText: string,
  previousBuild: PreviousBuildContext | null,
  components: TrackedComponent[],
  byId: Map<string, TrackedComponent>
): Promise<AdvisorQuestionResponse> {
  if (apiKey && !keyInvalid && modelOrder.length > 0) {
    const pricedCatalog = components
      .filter((c) => c.cheapest_price !== null && c.cheapest_price > 0)
      .map(
        (c) =>
          `${c.category} | ${c.name} | ${formatVndPlain(c.cheapest_price ?? 0)} | ${c.cheapest_shop ?? "shop"} | ${c.spec_note}`
      )
      .join("\n");

    let currentBuildBlock = "Chưa có cấu hình nào được build trước đó trong cuộc trò chuyện.";
    if (previousBuild) {
      const partLines = BUILDER_CATEGORIES.map((cat) => {
        const id = previousBuild.selection[cat];
        const comp = id ? byId.get(id) : undefined;
        return comp
          ? `- ${cat}: ${comp.name} — ${formatVndPlain(comp.cheapest_price ?? 0)} (${comp.cheapest_shop ?? ""}) [${comp.spec_note}]`
          : null;
      }).filter(Boolean);
      const fullSel = getFullSelection(previousBuild);
      const analysis = fullSel ? analyzeBuild(fullSel, components) : null;
      currentBuildBlock = [
        `Cấu hình hiện tại đang chọn (tổng ${formatVndPlain(previousBuild.actualTotal)}):`,
        ...partLines,
        analysis
          ? `Thông số phân tích: tiêu thụ ~${analysis.estimatedWatts}W, nguồn khuyến nghị >=${analysis.recommendedPsuWatts}W, nghẽn cổ chai: ${analysis.bottleneckSummary.title}.`
          : "",
      ]
        .filter(Boolean)
        .join("\n");
    }

    const systemPrompt = `Bạn là chuyên gia kỹ thuật phần cứng PC tại Việt Nam. Người dùng đang ĐẶT CÂU HỎI TƯ VẤN / KIỂM TRA KỸ THUẬT / HỎI GIÁ NÂNG CẤP chứ chưa yêu cầu sinh lại bảng cấu hình 8 món.
Quy tắc BẮT BUỘC:
1. Trả lời thẳng, chính xác về mặt vật lý & kỹ thuật phần cứng:
   - Không thể lắp đồng thời cả tản nhiệt khí lẫn tản nhiệt nước AIO lên cùng 1 CPU (1 socket CPU chỉ lắp 1 bộ tản); nếu người dùng hỏi kết hợp tản khí và tản nước, hãy giải thích rõ điều này và gợi ý dùng 1 tản nước AIO + quạt case airflow.
   - Kiểm tra chính xác tương thích Socket (AM4/AM5/LGA1700/LGA1851), RAM (DDR4 không lắp được vào DDR5/AM5/LGA1851), Case hỗ trợ radiator (240mm vs 360mm) & form factor (mATX vs ATX), và công suất nguồn PSU.
2. Chỉ sử dụng giá thực tế từ DANH MỤC HÔM NAY bên dưới (không tự bịa giá) và tính đúng chênh lệch = (giá món mới - giá món hiện tại) nếu đang có cấu hình. Nếu đổi sang món có điều kiện phụ (VD lên AIO 360mm khi Case hiện tại chỉ hỗ trợ 240mm), hãy nhắc rõ chi phí đổi Case kèm theo.
3. Không chèn dòng "Parts: ..." vào câu trả lời. Viết tiếng Việt rõ ràng, súc tích.

${currentBuildBlock}

DANH MỤC GIÁ THỰC TẾ HÔM NAY:
${pricedCatalog}`;

    let contents = messages.slice(-10).map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content.slice(0, 2000) }],
    }));
    while (contents.length > 0 && contents[0].role !== "user") {
      contents = contents.slice(1);
    }

    for (const model of modelOrder) {
      const r = await geminiRequestWithRetry(apiKey, model, {
        system: systemPrompt,
        contents,
        json: false,
        timeoutMs: 25_000,
      });
      if (!r.ok) {
        if (isInvalidApiKeyFailure(r)) break;
        continue;
      }
      if (r.text && r.text.trim()) {
        return {
          ok: true,
          intent_type: "question_only",
          source: "gemini",
          model,
          summary: r.text.trim().replace(/\nParts:[^\n]*/gi, ""),
        };
      }
    }
  }

  const localAnswer = answerQuestionLocally(
    latestUserText,
    previousBuild,
    components,
    byId
  );
  const fallbackNotice = !apiKey
    ? "Chưa cấu hình GEMINI_API_KEY — đang dùng bộ tư vấn kỹ thuật nội bộ."
    : "Gemini tạm thời không phản hồi hợp lệ — đang dùng bộ tư vấn kỹ thuật nội bộ.";

  return {
    ok: true,
    intent_type: "question_only",
    source: "local",
    model: "tech-advisor",
    summary: localAnswer,
    notice: fallbackNotice,
  };
}

async function explainSolvedBuildWithGemini(
  apiKey: string,
  modelOrder: string[],
  selection: BuildSelection,
  actualTotal: number,
  targetBudgetVnd: number,
  strictBudget: boolean,
  toleranceLabel: string,
  userGoalSummary: string,
  latestUserMessage: string,
  components: TrackedComponent[],
  anchorsText: string
): Promise<{
  model: string;
  upgradeReason: string;
  summary: string;
  explanations: AdvisorExplanation[];
} | null> {
  const byId = new Map(components.map((c) => [c.id, c]));
  const partsText = formatSelectedPartsList(selection, byId);
  const diff = actualTotal - targetBudgetVnd;

  let budgetContext: string;
  if (diff === 0) {
    budgetContext = `Ngân sách mục tiêu: ${formatVndPlain(targetBudgetVnd)}. Tổng thực tế 8 món: ${formatVndPlain(actualTotal)} (khớp chính xác).`;
  } else if (diff < 0) {
    budgetContext = `Ngân sách mục tiêu: ${formatVndPlain(targetBudgetVnd)}. Tổng thực tế 8 món: ${formatVndPlain(actualTotal)} (còn dư ${formatVndPlain(-diff)}).`;
  } else {
    budgetContext = `Ngân sách mục tiêu: ${formatVndPlain(targetBudgetVnd)}. Tổng thực tế 8 món: ${formatVndPlain(actualTotal)} (${strictBudget ? "vượt" : `nằm trong biên độ ${toleranceLabel}, nhỉnh hơn`} ${formatVndPlain(diff)}).`;
  }

  const anchorsBlock = anchorsText
    ? `\nMỐC GIÁ THAM CHIẾU HÔM NAY:\n${anchorsText}\n`
    : "";

  const prompt = `Bạn là chuyên gia tư vấn build PC tại Việt Nam.
Tin nhắn người dùng: "${latestUserMessage.slice(0, 600)}"
Nhu cầu tổng hợp: ${userGoalSummary}
${budgetContext}
${anchorsBlock}
Dưới đây là ĐÚNG 8 linh kiện đã được hệ thống tối ưu chọn sẵn và chốt giá thực tế (tuyệt đối không thay đổi linh kiện hay con số giá):
${partsText}

Hãy viết bài tư vấn và giải thích chi tiết từng món theo đúng nhu cầu người dùng. Trả về JSON thuần:
{
  "upgradeReason": "${diff > 0 ? "cụm ngắn bắt đầu bằng 'để ...' giải thích lợi ích đáng giá của phần chênh lệch (VD: 'để lên thẳng VGA 16GB VRAM và nền tảng DDR5')" : ""}",
  "summary": "1-2 câu đánh giá hiệu năng tổng thể & sự phù hợp của cấu hình này với nhu cầu người dùng (KHÔNG viết lại tổng chi phí vì hệ thống sẽ tự chèn ở đầu)",
  "explanations": [
    {"category": "CPU", "part_id": "id", "text": "1-3 câu giải thích tự nhiên vì sao chọn món này cho đúng nhu cầu người dùng, kèm đúng giá thực tế và shop rẻ nhất"}
  ]
}
Lưu ý: explanations phải có đủ 8 phần tử cho CPU, Mainboard, RAM, VGA, SSD, PSU, Cooler, Case.`;

  for (const model of modelOrder) {
    const r = await geminiRequestWithRetry(apiKey, model, {
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      json: true,
      timeoutMs: 25_000,
    });
    if (!r.ok) {
      if (isInvalidApiKeyFailure(r)) break;
      continue;
    }
    if (!r.text) continue;

    try {
      const start = r.text.indexOf("{");
      const end = r.text.lastIndexOf("}");
      if (start < 0 || end <= start) continue;
      const data = JSON.parse(r.text.slice(start, end + 1));

      const explanations: AdvisorExplanation[] = BUILDER_CATEGORIES.map((cat) => {
        const c = byId.get(selection[cat])!;
        const found = Array.isArray(data.explanations)
          ? data.explanations.find(
              (e: { part_id?: string; category?: string }) =>
                e.part_id === c.id || e.category === cat
            )
          : null;
        return {
          category: cat,
          part_id: c.id,
          text:
            typeof found?.text === "string" && found.text.trim()
              ? found.text.trim()
              : localReason(cat, c, userGoalSummary),
        };
      });

      return {
        model,
        upgradeReason:
          typeof data.upgradeReason === "string" ? data.upgradeReason.trim() : "",
        summary: typeof data.summary === "string" ? data.summary : "",
        explanations,
      };
    } catch {
      continue;
    }
  }
  return null;
}

function buildLocalUpgradeReason(
  diff: number,
  selection: BuildSelection,
  byId: Map<string, TrackedComponent>
): string {
  if (diff <= 0) return "";
  const gpuComp = byId.get(selection.VGA);
  const gpuProf = inferGpuProfile(gpuComp);
  if (gpuProf.vramGb >= 16) {
    return `để lên thẳng VGA ${gpuProf.vramGb}GB VRAM và tối ưu hiệu năng`;
  }
  return "để tối ưu hiệu năng tổng thể trong biên độ cho phép";
}

export async function POST(req: Request) {
  let messages: AdvisorMessage[] = [];
  let userApiKey = "";
  try {
    const body = await req.json();
    if (typeof body.userApiKey === "string") {
      userApiKey = body.userApiKey.trim().slice(0, 200);
    }
    if (body.testKey === true) {
      const key = userApiKey || process.env.GEMINI_API_KEY?.trim() || "";
      if (!key) {
        return NextResponse.json({ ok: false, error: "Chưa có API key nào." });
      }
      const discovery = await discoverAvailableModels(key, { bypassCache: true });
      const failures: { model: string; call: GeminiCall }[] = [];
      for (const model of discovery.queue) {
        const call = await geminiRequestWithRetry(key, model, {
          contents: [{ role: "user", parts: [{ text: "ping" }] }],
          maxOutputTokens: 16,
          timeoutMs: 15_000,
        });
        if (call.ok) {
          const fullModel = `models/${model}`;
          const skipped = failures.length
            ? failures.map((f) => f.model).join(", ")
            : "";
          const message = discovery.discoveredFromApi
            ? `Đã tự động phát hiện và kết nối thành công qua ${fullModel}${skipped ? ` (đã tự bỏ qua ${skipped})` : ""}`
            : `Kết nối thành công qua ${fullModel} (danh sách dự phòng)${skipped ? ` — đã tự bỏ qua ${skipped}` : ""}`;
          return NextResponse.json({
            ok: true,
            model: fullModel,
            discovered: discovery.discoveredFromApi,
            discoveredCount: discovery.totalDiscovered,
            message,
          });
        }
        failures.push({ model, call });
        if (isInvalidApiKeyFailure(call)) break;
      }
      return NextResponse.json({
        ok: false,
        error: diagnose(failures, discovery.listError),
      });
    }
    messages = (Array.isArray(body.messages) ? body.messages : [])
      .filter(
        (m: AdvisorMessage) =>
          m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string"
      )
      .slice(-20);
  } catch {
    return NextResponse.json({ ok: false, error: "Dữ liệu không hợp lệ." }, { status: 400 });
  }
  if (!messages.some((m) => m.role === "user" && m.content.trim())) {
    return NextResponse.json({ ok: false, error: "Hãy nhập yêu cầu của bạn." }, { status: 400 });
  }

  const data = getLatestData();
  if (!data) {
    return NextResponse.json({ ok: false, error: "Chưa có dữ liệu giá." }, { status: 503 });
  }
  const components = data.components;
  const byId = new Map(components.map((c) => [c.id, c]));
  const previousBuild = extractPreviousBuild(messages, components);

  const apiKey = userApiKey || process.env.GEMINI_API_KEY?.trim() || "";
  const discoveryQueue = apiKey
    ? (await discoverAvailableModels(apiKey)).queue
    : [];
  const anchorsText =
    apiKey && discoveryQueue.length > 0
      ? getDynamicPriceAnchors(components, data.date)
      : "";

  // Bước 1: Bóc tách ý định (Gemini kèm mốc giá thực tế hôm nay hoặc fallback nội bộ)
  const { intent, keyInvalid } = await extractAdvisorIntent(
    apiKey,
    messages,
    components,
    discoveryQueue,
    previousBuild,
    anchorsText
  );

  const userTexts = messages.filter((m) => m.role === "user").map((m) => m.content);
  const latestUserText = userTexts[userTexts.length - 1] ?? "";

  if (intent.intentType === "question_only") {
    const modelOrder = [
      ...(intent.workingModel ? [intent.workingModel] : []),
      ...discoveryQueue.filter((m) => m !== intent.workingModel),
    ];
    const qaResponse = await answerQuestionOnly(
      apiKey,
      keyInvalid,
      modelOrder,
      messages,
      latestUserText,
      previousBuild,
      components,
      byId
    );
    return NextResponse.json(qaResponse);
  }

  // Bước 2: Giải thuật tối ưu cấu hình trong biên độ ±5% (hoặc ±3% khi điều chỉnh tương đối)
  const targetBudgetVnd = intent.budgetVnd;
  const minRatio = intent.isRelativeAdjustment ? 0.96 : 0.93;
  const maxRatio = intent.isRelativeAdjustment ? 1.03 : 1.05;
  const toleranceLabel = intent.isRelativeAdjustment ? "±3%" : "±5%";
  const minBudgetVnd = Math.round(targetBudgetVnd * minRatio);
  const maxBudgetVnd = intent.strictBudget
    ? targetBudgetVnd
    : Math.round(targetBudgetVnd * maxRatio);

  // Chống tụt cấp CPU / Tản nhiệt khi người dùng tăng ngân sách từ cấu hình cũ
  let minCpuCores = 0;
  let minCpuComposite = 0;
  let minCpuGamingIndex = 0;
  let minCoolerScore = 0;
  if (intent.isBudgetIncrease && previousBuild) {
    const prevCpuComp = previousBuild.selection.CPU
      ? byId.get(previousBuild.selection.CPU)
      : undefined;
    if (prevCpuComp) {
      const prevCpuP = inferCpuProfile(prevCpuComp);
      const prevPower = computeCpuPowerScore(prevCpuP);
      minCpuComposite = prevPower;
      minCpuCores =
        prevCpuP.cores >= 8 && prevPower >= 78
          ? 8
          : prevCpuP.cores <= 6
            ? prevCpuP.cores
            : 0;
      minCpuGamingIndex = Math.max(0, prevCpuP.gamingIndex - 8);
    }
    const prevCoolerComp = previousBuild.selection.Cooler
      ? byId.get(previousBuild.selection.Cooler)
      : undefined;
    if (prevCoolerComp) {
      minCoolerScore = inferCoolerProfile(prevCoolerComp).coolingScore;
    }
  }

  const requiredVramGb = Math.max(
    intent.minGpuVramGb ?? 0,
    intent.needsHighVram && targetBudgetVnd >= 35_000_000 ? 16 : 0
  );

  let autoRes = autoBuildPc(
    {
      budgetVnd: maxBudgetVnd,
      targetBudgetVnd,
      minBudgetVnd,
      priority: intent.priority,
      needsHighVram: intent.needsHighVram,
      preferredCpuVendor: intent.preferredCpuVendor ?? undefined,
      minGpuVramGb: requiredVramGb,
      lockedParts: intent.lockedPartIds,
      minCpuCores,
      minCpuComposite,
      minCpuGamingIndex,
      minCoolerScore,
    },
    components
  );

  if ((!autoRes.ok || autoRes.totalPrice < minBudgetVnd) && minCoolerScore > 76) {
    const relaxedCooler = autoBuildPc(
      {
        budgetVnd: maxBudgetVnd,
        targetBudgetVnd,
        minBudgetVnd,
        priority: intent.priority,
        needsHighVram: intent.needsHighVram,
        preferredCpuVendor: intent.preferredCpuVendor ?? undefined,
        minGpuVramGb: requiredVramGb,
        lockedParts: intent.lockedPartIds,
        minCpuCores,
        minCpuComposite,
        minCpuGamingIndex,
        minCoolerScore: 76,
      },
      components
    );
    if (relaxedCooler.ok && (!autoRes.ok || relaxedCooler.totalPrice >= minBudgetVnd)) {
      autoRes = relaxedCooler;
    }
  }

  let lockNotice: string | undefined;
  if ((!autoRes.ok || autoRes.totalPrice < minBudgetVnd) && intent.lockedPartIds.length > 0) {
    const unlocked = autoBuildPc(
      {
        budgetVnd: maxBudgetVnd,
        targetBudgetVnd,
        minBudgetVnd,
        priority: intent.priority,
        needsHighVram: intent.needsHighVram,
        preferredCpuVendor: intent.preferredCpuVendor ?? undefined,
        minGpuVramGb: requiredVramGb,
        lockedParts: [],
        minCpuCores,
        minCpuComposite,
        minCpuGamingIndex,
        minCoolerScore: Math.min(minCoolerScore, 76),
      },
      components
    );
    if (unlocked.ok && (!autoRes.ok || unlocked.totalPrice >= minBudgetVnd)) {
      autoRes = unlocked;
      lockNotice =
        "Linh kiện yêu cầu riêng không khớp ngân sách hoặc xung đột tương thích — hệ thống đã tự tối ưu lại cấu hình 8 món phù hợp.";
    }
  }

  if (!autoRes.ok && requiredVramGb > 0) {
    const relaxedVram = autoBuildPc(
      {
        budgetVnd: maxBudgetVnd,
        targetBudgetVnd,
        minBudgetVnd,
        priority: intent.priority,
        needsHighVram: intent.needsHighVram,
        preferredCpuVendor: intent.preferredCpuVendor ?? undefined,
        minGpuVramGb: 0,
        lockedParts: [],
        minCpuCores,
        minCpuComposite,
        minCpuGamingIndex,
        minCoolerScore: Math.min(minCoolerScore, 76),
      },
      components
    );
    if (relaxedVram.ok) {
      autoRes = relaxedVram;
      lockNotice = `Ngân sách ${formatVndPlain(targetBudgetVnd)} chưa đủ để ghép VGA ${requiredVramGb}GB VRAM — hệ thống đã tự chọn VGA tối ưu nhất trong tầm giá.`;
    }
  }

  if (!autoRes.ok) {
    return NextResponse.json(
      { ok: false, error: "Ngân sách quá thấp để build đủ 8 linh kiện." },
      { status: 422 }
    );
  }

  // Bước 3: Dùng Gemini viết bài tư vấn & giải thích chi tiết từng món (fallback nội bộ nếu cần)
  const diff = autoRes.totalPrice - targetBudgetVnd;

  if (apiKey && !keyInvalid && discoveryQueue.length > 0) {
    const modelOrder = [
      ...(intent.workingModel ? [intent.workingModel] : []),
      ...discoveryQueue.filter((m) => m !== intent.workingModel),
    ];
    const explained = await explainSolvedBuildWithGemini(
      apiKey,
      modelOrder,
      autoRes.selection,
      autoRes.totalPrice,
      targetBudgetVnd,
      intent.strictBudget,
      toleranceLabel,
      intent.userGoalSummary,
      latestUserText,
      components,
      anchorsText
    );

    if (explained) {
      const response: AdvisorBuildResponse = {
        ok: true,
        intent_type: "build_or_modify",
        source: "gemini",
        model: explained.model,
        selected_part_ids: BUILDER_CATEGORIES.map((c) => autoRes.selection[c]),
        selection: autoRes.selection,
        summary: formatAuthoritativeSummary(
          autoRes.totalPrice,
          targetBudgetVnd,
          intent.strictBudget,
          toleranceLabel,
          explained.upgradeReason,
          explained.summary
        ),
        explanations: explained.explanations,
        total_price: autoRes.totalPrice,
        notice: lockNotice,
      };
      return NextResponse.json(response);
    }
  }

  const localUpgradeReason = buildLocalUpgradeReason(
    diff,
    autoRes.selection,
    byId
  );
  const localExplanations: AdvisorExplanation[] = BUILDER_CATEGORIES.map((cat) => {
    const c = byId.get(autoRes.selection[cat])!;
    return {
      category: cat,
      part_id: c.id,
      text: localReason(cat, c, intent.userGoalSummary),
    };
  });
  const fallbackNotice = !apiKey
    ? "Chưa cấu hình GEMINI_API_KEY — đang dùng bộ tư vấn nội bộ."
    : "Gemini tạm thời không phản hồi hợp lệ — đang dùng bộ tư vấn nội bộ.";

  const response: AdvisorBuildResponse = {
    ok: true,
    intent_type: "build_or_modify",
    source: "local",
    model: "auto-builder",
    selected_part_ids: BUILDER_CATEGORIES.map((c) => autoRes.selection[c]),
    selection: autoRes.selection,
    summary: formatAuthoritativeSummary(
      autoRes.totalPrice,
      targetBudgetVnd,
      intent.strictBudget,
      toleranceLabel,
      localUpgradeReason,
      autoRes.rationale
    ),
    explanations: localExplanations,
    total_price: autoRes.totalPrice,
    notice: lockNotice ? `${lockNotice} ${fallbackNotice}` : fallbackNotice,
  };
  return NextResponse.json(response);
}
