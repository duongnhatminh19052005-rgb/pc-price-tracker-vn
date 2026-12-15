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

function extractBudget(text: string): number | null {
  const lower = text.toLowerCase();
  const m = lower.match(/(\d+(?:[.,]\d+)?)\s*(triệu|trieu|tr|m)\b/);
  if (m) return Math.round(parseFloat(m[1].replace(",", ".")) * 1_000_000);
  const big = lower.match(/(\d{1,3}(?:[.,]\d{3}){2,})/);
  if (big) return parseInt(big[1].replace(/[.,]/g, ""), 10);
  return null;
}

function detectPriority(text: string): AutoBuildPriority {
  const t = text.toLowerCase();
  if (/(ai|llm|blender|render|đồ họa|do hoa|stable diffusion|game|gaming|chơi)/.test(t))
    return "gpu";
  if (/(dev|lập trình|code|docker|compile|ram)/.test(t)) return "ram-ssd";
  return "balanced";
}

function describeNeed(text: string, priority: AutoBuildPriority): string {
  const t = text.toLowerCase();
  if (/(ai|llm|stable diffusion)/.test(t)) return "chạy Local AI / LLM";
  if (/blender|render|đồ họa|do hoa/.test(t)) return "render 3D / đồ họa";
  if (/(dev|lập trình|code|docker)/.test(t)) return "lập trình và chạy Docker";
  if (/(game|gaming|chơi)/.test(t) || priority === "gpu") return "chơi game";
  return "sử dụng đa dụng";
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
  let budget: number | null = null;
  for (let i = userTexts.length - 1; i >= 0 && budget === null; i--) {
    budget = extractBudget(userTexts[i]);
  }
  if (!budget) budget = 25_000_000;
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
  const diff = budget - res.totalPrice;
  return {
    ok: true,
    source: "local",
    model: "auto-builder",
    selected_part_ids: BUILDER_CATEGORIES.map((c) => res.selection[c]),
    selection: res.selection,
    summary: `Tổng chi phí ${formatVND(res.totalPrice)} so với ngân sách ${formatVND(budget)} (${diff >= 0 ? "dư" : "vượt"} ${formatVND(Math.abs(diff))}). ${res.rationale}`,
    explanations,
    total_price: res.totalPrice,
    notice,
  };
}

function buildPrompt(components: TrackedComponent[]): string {
  const lines = components
    .filter((c) => c.cheapest_price)
    .map(
      (c) =>
        `${c.id} | ${c.category} | ${c.name} | ${c.cheapest_price} | ${c.cheapest_shop} | ${c.spec_note}`
    )
    .join("\n");
  return `Bạn là chuyên gia tư vấn build PC tại Việt Nam. Chỉ được chọn linh kiện từ danh sách giá thực tế hôm nay (id | loại | tên | giá VND rẻ nhất | shop rẻ nhất | thông số).
Chọn ĐÚNG 8 linh kiện, mỗi loại 1 món: CPU, Mainboard, RAM, VGA, SSD, PSU, Cooler, Case.
Yêu cầu: tương thích socket/chuẩn RAM, nguồn đủ công suất, cân bằng tier, bám ngân sách. CPU Intel Core Ultra (LGA1851) cần main Z890/B860 + RAM DDR5; CPU X3D/Core Ultra Plus cần tản tốt và nguồn >= 750W Gold.
Trả về JSON thuần: {"selected_part_ids": [8 id], "summary": "tổng chi phí so với ngân sách", "explanations": [{"category":"CPU","part_id":"id","text":"lý do chọn, kèm giá thực tế và shop rẻ nhất"} x8]}.
Quy tắc ưu tiên:
- Ngân sách từ 30.000.000đ trở lên: ưu tiên nền tảng đời mới AM5 (Ryzen 7000/9000) hoặc LGA1851 (Intel Core Ultra Series 2 / Plus) + RAM DDR5; tránh AM4/DDR4 trừ khi ngân sách dưới 20 triệu hoặc người dùng yêu cầu riêng.
- Nếu người dùng nhắc AI / Local AI / LLM / Stable Diffusion: ưu tiên card từ 16GB VRAM trở lên (RTX 5060 Ti 16GB, RTX 4060 Ti 16GB, RTX 5070 Ti 16GB, RTX 5080 16GB).
- Phần "text" của mỗi explanation viết bằng giọng tư vấn tiếng Việt tự nhiên, 1-3 câu, giải thích rõ vì sao món này hợp với đúng nhu cầu người dùng vừa nhập, kèm giá thực tế và shop rẻ nhất.
Viết tiếng Việt. Không bịa id ngoài danh sách.

DANH SÁCH:
${lines}`;
}

function parseGemini(
  raw: string,
  model: string,
  components: TrackedComponent[]
): AdvisorResponse | null {
  try {
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    const data = JSON.parse(raw.slice(start, end + 1));
    const ids: unknown = data.selected_part_ids;
    if (!Array.isArray(ids) || ids.length !== 8) return null;
    const byId = new Map(components.map((c) => [c.id, c]));
    const selection = {} as BuildSelection;
    for (const id of ids) {
      const c = byId.get(String(id));
      if (!c || !c.cheapest_price || selection[c.category]) return null;
      selection[c.category] = c.id;
    }
    if (BUILDER_CATEGORIES.some((cat) => !selection[cat])) return null;
    const analysis = analyzeBuild(selection, components);
    if (analysis.compatibility.some((i) => i.level === "error")) return null;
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
          typeof found?.text === "string" && found.text
            ? found.text
            : `${c.name} — ${formatVND(c.cheapest_price ?? 0)} tại ${c.cheapest_shop}.`,
      };
    });
    return {
      ok: true,
      source: "gemini",
      model,
      selected_part_ids: BUILDER_CATEGORIES.map((c) => selection[c]),
      selection,
      summary: String(data.summary ?? ""),
      explanations,
      total_price: analysis.totalPrice,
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
  let contents = messages.slice(-12).map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content.slice(0, 2000) }],
  }));
  while (contents.length > 0 && contents[0].role !== "user") {
    contents = contents.slice(1);
  }
  if (contents.length === 0) return null;

  const system = buildPrompt(components);
  for (const model of discovery.queue) {
    const r = await geminiRequestWithRetry(apiKey, model, {
      system,
      contents,
      json: true,
      timeoutMs: 30_000,
    });
    if (!r.ok) {
      if (isInvalidApiKeyFailure(r)) break;
      continue;
    }
    if (r.text) {
      const parsed = parseGemini(r.text, model, components);
      if (parsed) return parsed;
    }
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
