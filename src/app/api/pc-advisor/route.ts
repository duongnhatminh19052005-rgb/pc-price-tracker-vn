import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { autoBuildPc, type AutoBuildPriority } from "@/lib/auto-builder";
import { formatVND } from "@/lib/format";
import { getLatestData } from "@/lib/data";
import {
  analyzeBuild,
  BUILDER_CATEGORIES,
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

function extractLatestBudget(messages: AdvisorMessage[]): number | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== "user") continue;
    const budget = extractBudget(m.content);
    if (budget !== null) return budget;
  }
  return null;
}

function detectPriority(text: string): AutoBuildPriority {
  const t = text.toLowerCase();
  if (/(ưu tiên\s*cpu|uu tien\s*cpu|cpu mạnh|cpu manh)/.test(t)) return "cpu";
  if (
    /(?:\bai\b|\bllm\b|blender|render|đồ họa|do hoa|stable diffusion|game|gaming|chơi|vga|card đồ họa|card do hoa)/.test(
      t
    )
  ) {
    return "gpu";
  }
  if (/(dev|lập trình|lap trinh|code|docker|compile|nhiều ram|nhieu ram|ưu tiên ram)/.test(t)) {
    return "ram-ssd";
  }
  return "balanced";
}

function describeNeed(text: string, priority: AutoBuildPriority): string {
  const t = text.toLowerCase();
  if (/(?:\bai\b|\bllm\b|stable diffusion)/.test(t)) return "chạy Local AI / LLM";
  if (/blender|render|đồ họa|do hoa/.test(t)) return "render 3D / đồ họa";
  if (/(dev|lập trình|lap trinh|code|docker)/.test(t)) return "lập trình và chạy Docker";
  if (/(game|gaming|chơi)/.test(t) || priority === "gpu") return "chơi game";
  return "sử dụng đa dụng";
}

function formatAuthoritativeSummary(
  actualTotal: number,
  budgetVnd: number | null,
  commentary: string
): string {
  const cleanedCommentary = commentary
    .trim()
    .replace(/^(?:tổng\s+(?:chi phí|giá|tiền|cấu hình)[^.!?\n]*[.!?]?\s*)+/i, "")
    .trim();

  let prefix: string;
  if (budgetVnd !== null) {
    const diff = budgetVnd - actualTotal;
    if (diff > 0) {
      prefix = `Tổng chi phí thực tế: ${formatVndPlain(actualTotal)} (nằm gọn trong ngân sách ${formatVndPlain(budgetVnd)}, còn dư ${formatVndPlain(diff)}).`;
    } else if (diff === 0) {
      prefix = `Tổng chi phí thực tế: ${formatVndPlain(actualTotal)} (khớp chính xác ngân sách ${formatVndPlain(budgetVnd)}).`;
    } else {
      prefix = `Tổng chi phí thực tế: ${formatVndPlain(actualTotal)} (vượt ngân sách ${formatVndPlain(budgetVnd)} là ${formatVndPlain(-diff)}).`;
    }
  } else {
    prefix = `Tổng chi phí thực tế: ${formatVndPlain(actualTotal)}.`;
  }

  return cleanedCommentary ? `${prefix} ${cleanedCommentary}` : prefix;
}

function localReason(cat: ComponentCategory, c: TrackedComponent, need: string): string {
  const price = `${formatVND(c.cheapest_price ?? 0)} tại ${c.cheapest_shop ?? "shop rẻ nhất"}`;
  const note = c.spec_note.replace(/\s*·\s*/g, ", ");
  const lead: Record<ComponentCategory, string> = {
    CPU: `Mình chọn ${c.name} làm bộ xử lý vì đủ sức cho nhu cầu ${need}`,
    Mainboard: `${c.name} là bo mạch phù hợp để ghép với CPU đã chọn, đủ cấp điện ổn định cho nhu cầu ${need}`,
    RAM: `${c.name} cho dung lượng và băng thông vừa đủ để đa nhiệm mượt khi ${need}`,
    VGA: `${c.name} là card đồ họa được dồn ngân sách vì ảnh hưởng nhiều nhất tới trải nghiệm ${need}`,
    SSD: `${c.name} giúp tải game, dự án và dữ liệu nhanh, phù hợp khi ${need}`,
    PSU: `${c.name} cấp nguồn đủ công suất và có dư địa an toàn cho CPU + card đồ họa`,
    Cooler: `${c.name} giữ nhiệt độ CPU ổn định khi chạy tải nặng lâu`,
    Case: `${c.name} có luồng gió tốt và đủ chỗ cho card đồ họa cùng tản nhiệt đã chọn`,
  };
  return `${lead[cat]}. Thông số: ${note}. Giá hiện tại ${price}.`;
}

function buildLocal(
  messages: AdvisorMessage[],
  components: TrackedComponent[],
  notice?: string
): AdvisorResponse | null {
  const userTexts = messages.filter((m) => m.role === "user").map((m) => m.content);
  const budget = extractLatestBudget(messages) ?? 25_000_000;
  const priority = detectPriority(userTexts.join(" "));
  const res = autoBuildPc({ budgetVnd: budget, priority }, components);
  if (!res.ok) return null;
  const byId = new Map(components.map((c) => [c.id, c]));
  const need = describeNeed(userTexts.join(" "), priority);
  const explanations: AdvisorExplanation[] = BUILDER_CATEGORIES.map((cat) => {
    const c = byId.get(res.selection[cat])!;
    return {
      category: cat,
      part_id: c.id,
      text: localReason(cat, c, need),
    };
  });
  return {
    ok: true,
    source: "local",
    model: "auto-builder",
    selected_part_ids: BUILDER_CATEGORIES.map((c) => res.selection[c]),
    selection: res.selection,
    summary: formatAuthoritativeSummary(res.totalPrice, budget, res.rationale),
    explanations,
    total_price: res.totalPrice,
    notice,
  };
}

function buildPrompt(components: TrackedComponent[], budgetVnd: number | null): string {
  const sections = BUILDER_CATEGORIES.map((cat) => {
    const items = components
      .filter((c) => c.category === cat && c.cheapest_price !== null && c.cheapest_price > 0)
      .sort((a, b) => (a.cheapest_price ?? 0) - (b.cheapest_price ?? 0))
      .map(
        (c) =>
          `- [${c.id}] ${c.name} — ${formatVndPlain(c.cheapest_price!)} | Shop rẻ nhất: ${c.cheapest_shop ?? "N/A"} | ${c.spec_note}`
      )
      .join("\n");
    return `### ${cat}\n${items}`;
  }).join("\n\n");

  const budgetConstraint =
    budgetVnd !== null
      ? `- Ngân sách tối đa người dùng đặt ra là ${formatVndPlain(budgetVnd)} (${budgetVnd}đ) — TỔNG 8 MÓN BẮT BUỘC <= ${formatVndPlain(budgetVnd)}.`
      : `- Bám sát ngân sách nếu người dùng đề cập (hoặc chọn cấu hình cân đối hợp lý nếu không nêu số tiền cụ thể).`;

  return `Bạn là chuyên gia tư vấn build PC tại Việt Nam. Chỉ được chọn linh kiện từ danh sách giá thực tế hôm nay bên dưới.
Chọn ĐÚNG 8 linh kiện, mỗi loại 1 món: CPU, Mainboard, RAM, VGA, SSD, PSU, Cooler, Case.
Yêu cầu tương thích & kỹ thuật:
- Tương thích socket/chuẩn RAM, nguồn đủ công suất, cân bằng tier.
- CPU Intel Core Ultra (LGA1851) cần main Z890/B860 + RAM DDR5; CPU X3D hoặc Core Ultra Plus cần tản tốt và nguồn >= 750W Gold.
- Ngân sách từ 30.000.000đ trở lên: ưu tiên nền tảng đời mới AM5 (Ryzen 7000/9000) hoặc LGA1851 (Intel Core Ultra Series 2 / Plus) + RAM DDR5; tránh AM4/DDR4 trừ khi ngân sách dưới 20 triệu hoặc người dùng yêu cầu riêng.
- Nếu người dùng nhắc AI / Local AI / LLM / Stable Diffusion: ưu tiên card từ 16GB VRAM trở lên (RTX 5060 Ti 16GB, RTX 4060 Ti 16GB, RTX 5070 Ti 16GB, RTX 5080 16GB) nhưng vẫn phải nằm trong ngân sách.

Quy tắc toán học & ngân sách (BẮT BUỘC):
${budgetConstraint}
- Phân bổ ngân sách tham chiếu: VGA thường chiếm ~40–50% ngân sách (khi ưu tiên Gaming / Blender / Local AI), CPU ~15–22%, 6 món còn lại (Mainboard + RAM + SSD + PSU + Cooler + Case) chiếm ~30–40%.
- Trước khi xuất JSON, BẮT BUỘC cộng nhẩm giá thực tế của đúng 8 món đã chọn và đảm bảo Tổng 8 món <= Ngân sách. Không được vượt ngân sách dù chỉ 1 đồng.

Định dạng JSON trả về (chỉ trả JSON thuần):
{"selected_part_ids": [8 id], "summary": "1-2 câu đánh giá hiệu năng và sự cân đối của cấu hình cho đúng nhu cầu người dùng (không cần bịa tổng chi phí vì hệ thống sẽ tự tính)", "explanations": [{"category":"CPU","part_id":"id","text":"1-3 câu giải thích tự nhiên vì sao chọn món này cho đúng nhu cầu người dùng, kèm giá thực tế và shop rẻ nhất"} x8]}
Viết tiếng Việt. Tuyệt đối không bịa id ngoài danh sách.

DANH SÁCH LINH KIỆN & GIÁ THỰC TẾ HÔM NAY:
${sections}`;
}

type CandidateInspection =
  | { kind: "malformed" }
  | {
      kind: "parsed";
      selection: BuildSelection;
      actualTotal: number;
      compatErrors: string[];
      overBudgetBy: number;
      summaryRaw: string;
      explanations: AdvisorExplanation[];
      rawJsonText: string;
    };

function inspectGeminiCandidate(
  raw: string,
  components: TrackedComponent[],
  budgetVnd: number | null,
  need: string
): CandidateInspection {
  try {
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    if (start < 0 || end <= start) return { kind: "malformed" };
    const rawJsonText = raw.slice(start, end + 1);
    const data = JSON.parse(rawJsonText);
    const ids: unknown = data.selected_part_ids;
    if (!Array.isArray(ids) || ids.length !== 8) return { kind: "malformed" };

    const byId = new Map(components.map((c) => [c.id, c]));
    const selection = {} as BuildSelection;
    for (const id of ids) {
      const c = byId.get(String(id));
      if (!c || !c.cheapest_price || c.cheapest_price <= 0 || selection[c.category]) {
        return { kind: "malformed" };
      }
      selection[c.category] = c.id;
    }
    if (BUILDER_CATEGORIES.some((cat) => !selection[cat])) {
      return { kind: "malformed" };
    }

    let actualTotal = 0;
    for (const cat of BUILDER_CATEGORIES) {
      actualTotal += byId.get(selection[cat])!.cheapest_price ?? 0;
    }

    const analysis = analyzeBuild(selection, components);
    const compatErrors = analysis.compatibility
      .filter((i) => i.level === "error")
      .map((i) => `${i.title}: ${i.detail}`);
    const overBudgetBy =
      budgetVnd !== null && actualTotal > budgetVnd ? actualTotal - budgetVnd : 0;

    const explanations: AdvisorExplanation[] = BUILDER_CATEGORIES.map((cat) => {
      const found = Array.isArray(data.explanations)
        ? data.explanations.find(
            (e: { part_id?: string; category?: string }) =>
              e.part_id === selection[cat] || e.category === cat
          )
        : null;
      const c = byId.get(selection[cat])!;
      return {
        category: cat as ComponentCategory,
        part_id: c.id,
        text:
          typeof found?.text === "string" && found.text.trim()
            ? found.text.trim()
            : localReason(cat, c, need),
      };
    });

    return {
      kind: "parsed",
      selection,
      actualTotal,
      compatErrors,
      overBudgetBy,
      summaryRaw: String(data.summary ?? ""),
      explanations,
      rawJsonText,
    };
  } catch {
    return { kind: "malformed" };
  }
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

async function explainFixedBuildWithGemini(
  apiKey: string,
  model: string,
  selection: BuildSelection,
  actualTotal: number,
  budgetVnd: number | null,
  userRequestSummary: string,
  components: TrackedComponent[],
  need: string
): Promise<{ summary: string; explanations: AdvisorExplanation[] } | null> {
  const byId = new Map(components.map((c) => [c.id, c]));
  const partsText = formatSelectedPartsList(selection, byId);
  const budgetLine =
    budgetVnd !== null
      ? `Ngân sách người dùng: ${formatVndPlain(budgetVnd)}. Tổng thực tế 8 món: ${formatVndPlain(actualTotal)}.`
      : `Tổng thực tế 8 món: ${formatVndPlain(actualTotal)}.`;

  const prompt = `Bạn là chuyên gia tư vấn build PC tại Việt Nam.
Yêu cầu của người dùng: "${userRequestSummary.slice(0, 600)}"
${budgetLine}

Dưới đây là ĐÚNG 8 linh kiện đã được chọn sẵn và chốt giá thực tế (tuyệt đối không thay đổi linh kiện hay giá):
${partsText}

Hãy viết giải thích tiếng Việt tự nhiên cho đúng 8 linh kiện trên. Trả về JSON thuần:
{"summary": "1-2 câu nhận xét hiệu năng & sự phù hợp của cấu hình này với nhu cầu người dùng", "explanations": [{"category": "CPU", "part_id": "id", "text": "1-3 câu giải thích tự nhiên vì sao món này hợp nhu cầu người dùng, kèm đúng giá thực tế và shop rẻ nhất"} x8]}`;

  const r = await geminiRequestWithRetry(apiKey, model, {
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    json: true,
    timeoutMs: 20_000,
  });
  if (!r.ok || !r.text) return null;

  try {
    const start = r.text.indexOf("{");
    const end = r.text.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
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
            : localReason(cat, c, need),
      };
    });

    return {
      summary: typeof data.summary === "string" ? data.summary : "",
      explanations,
    };
  } catch {
    return null;
  }
}

async function callGeminiWithDiscovery(
  apiKey: string,
  messages: AdvisorMessage[],
  components: TrackedComponent[]
): Promise<AdvisorResponse | null> {
  const discovery = await discoverAvailableModels(apiKey);
  let baseContents = messages.slice(-12).map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content.slice(0, 2000) }],
  }));
  while (baseContents.length > 0 && baseContents[0].role !== "user") {
    baseContents = baseContents.slice(1);
  }
  if (baseContents.length === 0) return null;

  const userTexts = messages.filter((m) => m.role === "user").map((m) => m.content);
  const userTextCombined = userTexts.join(" ");
  const budgetVnd = extractLatestBudget(messages);
  const priority = detectPriority(userTextCombined);
  const need = describeNeed(userTextCombined, priority);
  const byId = new Map(components.map((c) => [c.id, c]));
  const system = buildPrompt(components, budgetVnd);

  for (const model of discovery.queue) {
    const r1 = await geminiRequestWithRetry(apiKey, model, {
      system,
      contents: baseContents,
      json: true,
      timeoutMs: 25_000,
    });
    if (!r1.ok) {
      if (isInvalidApiKeyFailure(r1)) break;
      continue;
    }

    const check1 = inspectGeminiCandidate(
      r1.text ?? "",
      components,
      budgetVnd,
      need
    );
    if (check1.kind === "malformed") {
      continue;
    }

    if (check1.overBudgetBy === 0 && check1.compatErrors.length === 0) {
      return {
        ok: true,
        source: "gemini",
        model,
        selected_part_ids: BUILDER_CATEGORIES.map((c) => check1.selection[c]),
        selection: check1.selection,
        summary: formatAuthoritativeSummary(
          check1.actualTotal,
          budgetVnd,
          check1.summaryRaw
        ),
        explanations: check1.explanations,
        total_price: check1.actualTotal,
      };
    }

    // Lần sửa 1: phản hồi tổng thực tế + lỗi tương thích cho Gemini tự hạ cấp
    const issueParts: string[] = [];
    if (check1.overBudgetBy > 0 && budgetVnd !== null) {
      issueParts.push(
        `đang vượt quá ngân sách ${formatVndPlain(budgetVnd)} tới ${formatVndPlain(check1.overBudgetBy)}`
      );
    }
    if (check1.compatErrors.length > 0) {
      issueParts.push(`mắc lỗi tương thích: ${check1.compatErrors.join("; ")}`);
    }
    const targetCap =
      budgetVnd !== null
        ? formatVndPlain(budgetVnd)
        : formatVndPlain(check1.actualTotal);
    const pickedList = formatSelectedPartsList(check1.selection, byId);
    const feedback = `Cấu hình bạn vừa chọn có tổng thực tế là ${formatVndPlain(check1.actualTotal)}, ${issueParts.join(" và ")}.
8 món bạn vừa chọn gồm:
${pickedList}

Hãy hạ cấp VGA/SSD/CPU/Cooler xuống các mã rẻ hơn có trong danh sách${check1.compatErrors.length > 0 ? " và sửa triệt để lỗi tương thích" : ""} để tổng 8 món BẮT BUỘC nhỏ hơn hoặc bằng ${targetCap} và viết lại summary + explanations tương ứng. Chỉ trả về JSON thuần đúng cấu trúc.`;

    const r2 = await geminiRequestWithRetry(apiKey, model, {
      system,
      contents: [
        ...baseContents,
        { role: "model", parts: [{ text: check1.rawJsonText }] },
        { role: "user", parts: [{ text: feedback }] },
      ],
      json: true,
      timeoutMs: 25_000,
    });
    if (r2.ok && r2.text) {
      const check2 = inspectGeminiCandidate(r2.text, components, budgetVnd, need);
      if (
        check2.kind === "parsed" &&
        check2.overBudgetBy === 0 &&
        check2.compatErrors.length === 0
      ) {
        return {
          ok: true,
          source: "gemini",
          model,
          selected_part_ids: BUILDER_CATEGORIES.map((c) => check2.selection[c]),
          selection: check2.selection,
          summary: formatAuthoritativeSummary(
            check2.actualTotal,
            budgetVnd,
            check2.summaryRaw
          ),
          explanations: check2.explanations,
          total_price: check2.actualTotal,
        };
      }
    }

    // Chốt chặn an toàn tuyệt đối: dùng autoBuildPc chốt 8 món chuẩn trong ngân sách
    const targetBudget = budgetVnd ?? check1.actualTotal;
    const autoRes = autoBuildPc({ budgetVnd: targetBudget, priority }, components);
    if (!autoRes.ok) {
      return null;
    }

    const rewritten = await explainFixedBuildWithGemini(
      apiKey,
      model,
      autoRes.selection,
      autoRes.totalPrice,
      budgetVnd,
      userTextCombined,
      components,
      need
    );

    if (rewritten) {
      return {
        ok: true,
        source: "gemini",
        model,
        selected_part_ids: BUILDER_CATEGORIES.map((c) => autoRes.selection[c]),
        selection: autoRes.selection,
        summary: formatAuthoritativeSummary(
          autoRes.totalPrice,
          budgetVnd,
          rewritten.summary
        ),
        explanations: rewritten.explanations,
        total_price: autoRes.totalPrice,
        notice:
          "Hệ thống đã tự động cân đối lại 8 linh kiện để đảm bảo tương thích và nằm gọn trong ngân sách của bạn.",
      };
    }

    const localExplanations: AdvisorExplanation[] = BUILDER_CATEGORIES.map((cat) => {
      const c = byId.get(autoRes.selection[cat])!;
      return {
        category: cat,
        part_id: c.id,
        text: localReason(cat, c, need),
      };
    });
    return {
      ok: true,
      source: "local",
      model: "auto-builder",
      selected_part_ids: BUILDER_CATEGORIES.map((c) => autoRes.selection[c]),
      selection: autoRes.selection,
      summary: formatAuthoritativeSummary(
        autoRes.totalPrice,
        budgetVnd,
        autoRes.rationale
      ),
      explanations: localExplanations,
      total_price: autoRes.totalPrice,
      notice:
        "AI chọn cấu hình vượt ngân sách hoặc không tương thích — hệ thống đã tự động cân đối lại 8 linh kiện chuẩn trong ngân sách.",
    };
  }
  return null;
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

  const apiKey = userApiKey || process.env.GEMINI_API_KEY?.trim() || "";
  let notice: string | undefined;
  if (apiKey) {
    const parsed = await callGeminiWithDiscovery(apiKey, messages, components);
    if (parsed) return NextResponse.json(parsed);
    notice = "Gemini tạm thời không phản hồi hợp lệ — đang dùng bộ tư vấn nội bộ.";
  } else {
    notice = "Chưa cấu hình GEMINI_API_KEY — đang dùng bộ tư vấn nội bộ.";
  }

  const local = buildLocal(messages, components, notice);
  if (!local) {
    return NextResponse.json(
      { ok: false, error: "Ngân sách quá thấp để build đủ 8 linh kiện." },
      { status: 422 }
    );
  }
  return NextResponse.json(local);
}
