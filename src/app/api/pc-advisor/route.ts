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
  inferCoolerProfile,
  inferCpuProfile,
  inferGpuProfile,
  inferMbProfile,
  type BuildSelection,
} from "@/lib/pc-builder";
import type {
  AdvisorExplanation,
  AdvisorMessage,
  AdvisorResponse,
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

function extractPreviousBuild(
  messages: AdvisorMessage[],
  components: TrackedComponent[]
): PreviousBuildContext | null {
  const byId = new Map(components.map((c) => [c.id, c]));
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== "assistant") continue;
    const partsMatch = m.content.match(/Parts:\s*([^\n]+)/i);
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
  const userTexts = messages.filter((m) => m.role === "user").map((m) => m.content);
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
  const userTexts = messages.filter((m) => m.role === "user").map((m) => m.content);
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
  const userTexts = messages.filter((m) => m.role === "user").map((m) => m.content);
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
  const userTexts = messages.filter((m) => m.role === "user").map((m) => m.content);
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
- budgetVnd: Tổng ngân sách mục tiêu MỚI bằng VNĐ. Nếu người dùng điều chỉnh tương đối từ cấu hình trước (VD trước đó 50 triệu rồi nói "thêm 5 triệu", "tăng 3tr", "bớt 5 triệu", "nâng lên 55 triệu"), PHẢI tính tổng mới (50000000 + 5000000 = 55000000) chứ KHÔNG trả về số chênh lệch 5000000. Nếu không nêu rõ thì trả về 25000000.
- isRelativeAdjustment: true nếu tin nhắn mới nhất là lệnh điều chỉnh ngân sách tương đối/nối tiếp từ cấu hình trước ("thêm X triệu", "tăng X triệu", "bớt X triệu", "nâng lên X triệu", "giảm xuống X triệu"). Mặc định false.
- budgetDirection: "increase" nếu tăng ngân sách so với lượt trước, "decrease" nếu giảm, "same" nếu giữ nguyên, "new" nếu là yêu cầu mới đầu tiên.
- preferredCpuVendor: "Intel" nếu người dùng yêu cầu CPU Intel/Core Ultra/Core i; "AMD" nếu yêu cầu CPU AMD/Ryzen; còn lại null.
- minGpuVramGb: số nguyên (VD 16) nếu người dùng yêu cầu rõ mức VRAM VGA (VD "nâng lên VGA 16GB VRAM"); còn lại null.
- strictBudget: true CHỈ KHI người dùng ghi rõ "tối đa", "không vượt quá", "cứng", "không quá". Mặc định là false (cho phép linh hoạt ±5%, hoặc ±3% khi điều chỉnh tương đối).
- priority: chọn "gpu" nếu ưu tiên Gaming / FPS / AI / LLM / Blender / Đồ họa / 3D; "cpu" nếu ưu tiên CPU; "ram-ssd" nếu chỉ thiên về Dev / Docker / nhiều RAM không game/AI; còn lại "balanced".
- needsHighVram: true nếu nhắc AI, LLM, Stable Diffusion, ComfyUI, Blender, dựng phim 3D/4K, render, đồ họa.
- lockedPartIds: CHỈ điền ID hợp lệ từ DANH MỤC dưới đây nếu người dùng chỉ đích danh linh kiện cụ thể hoặc yêu cầu giữ/đổi từ cấu hình trước (tối đa 1 ID mỗi loại). Nếu không yêu cầu cụ thể thì để [].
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

async function extractAdvisorIntent(
  apiKey: string,
  messages: AdvisorMessage[],
  components: TrackedComponent[],
  discoveryQueue: string[],
  previousBuild: PreviousBuildContext | null,
  anchorsText: string
): Promise<{ intent: AdvisorIntent; keyInvalid: boolean }> {
  const userTexts = messages.filter((m) => m.role === "user").map((m) => m.content);
  const latestUserText = userTexts[userTexts.length - 1] ?? "";
  const timeline = resolveBudgetTimeline(messages, previousBuild);
  const combinedUserText = userTexts.join(" ");
  const latestHasWorkload =
    detectPriority(latestUserText) !== "balanced" ||
    detectNeedsHighVram(latestUserText);
  const analysisText = latestHasWorkload ? latestUserText : combinedUserText;

  const localPriority = detectPriority(analysisText);
  const localNeedsHighVram = detectNeedsHighVram(analysisText);
  const localVendor = detectCpuVendorPreference(messages);
  const localMinVram = detectExplicitMinVram(messages);

  const localIntent: AdvisorIntent = {
    budgetVnd: timeline.budgetVnd,
    hasExplicitBudget: timeline.hasExplicitBudget,
    strictBudget: hasStrictBudgetKeyword(messages),
    isRelativeAdjustment: timeline.isRelativeAdjustment,
    isBudgetIncrease: timeline.isBudgetIncrease,
    preferredCpuVendor: localVendor,
    minGpuVramGb: localMinVram,
    priority: localPriority,
    needsHighVram: localNeedsHighVram || (localMinVram !== null && localMinVram >= 16),
    lockedPartIds: [],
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

  const byId = new Map(
    components
      .filter((c) => c.cheapest_price !== null && c.cheapest_price > 0)
      .map((c) => [c.id, c])
  );
  const system = buildIntentExtractionPrompt(components, anchorsText);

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

      const validLocksByCat = new Map<ComponentCategory, string>();
      if (Array.isArray(data.lockedPartIds)) {
        for (const rawId of data.lockedPartIds) {
          const comp = byId.get(String(rawId));
          if (comp && !validLocksByCat.has(comp.category)) {
            validLocksByCat.set(comp.category, comp.id);
          }
        }
      }
      const lockedPartIds = filterLocksAgainstVendor(
        Array.from(validLocksByCat.values()),
        preferredCpuVendor,
        byId
      );

      const goalSummary =
        typeof data.userGoalSummary === "string" && data.userGoalSummary.trim()
          ? data.userGoalSummary.trim()
          : localIntent.userGoalSummary;

      return {
        intent: {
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
  const userTexts = messages.filter((m) => m.role === "user").map((m) => m.content);
  const latestUserText = userTexts[userTexts.length - 1] ?? "";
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
      const response: AdvisorResponse = {
        ok: true,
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

  const response: AdvisorResponse = {
    ok: true,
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
