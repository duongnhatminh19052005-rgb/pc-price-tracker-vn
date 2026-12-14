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

const MODELS = [
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemini-flash-latest",
  "gemma-3-27b-it",
];

interface GeminiCall {
  ok: boolean;
  status: number;
  text?: string;
  message: string;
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
  const isGemma = model.startsWith("gemma");
  let contents = opts.contents;
  const generationConfig: Record<string, unknown> = { temperature: 0.4 };
  if (opts.maxOutputTokens) generationConfig.maxOutputTokens = opts.maxOutputTokens;
  const body: Record<string, unknown> = { contents, generationConfig };
  if (opts.system) {
    if (isGemma) {
      // Gemma không hỗ trợ systemInstruction: gộp vào đầu tin nhắn user đầu tiên
      contents = contents.map((c, i) =>
        i === 0
          ? { ...c, parts: [{ text: `${opts.system}\n\n---\nYÊU CẦU NGƯỜI DÙNG:\n${c.parts[0].text}` }] }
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
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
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
        message: String(j?.error?.message ?? `HTTP ${r.status}`),
      };
    }
    const parts = j?.candidates?.[0]?.content?.parts;
    const text = Array.isArray(parts)
      ? parts.map((p: { text?: string }) => p.text ?? "").join("")
      : "";
    return { ok: true, status: r.status, text, message: "OK" };
  } catch (e) {
    return { ok: false, status: 0, message: e instanceof Error ? e.message : "Lỗi mạng" };
  }
}

function diagnose(failures: { model: string; call: GeminiCall }[]): string {
  const msgs = failures.map((f) => f.call.message.toLowerCase());
  const detail = failures
    .map((f) => `${f.model}: [${f.call.status}] ${f.call.message}`.slice(0, 220))
    .join(" | ");
  if (failures.every((f) => f.call.status === 400 || f.call.status === 403) &&
      msgs.some((m) => m.includes("api key") || m.includes("api_key_invalid"))) {
    return `Key không hợp lệ (Google từ chối key). Hãy copy lại key từ AI Studio, không thừa ký tự. Chi tiết: ${detail}`;
  }
  if (failures.some((f) => f.call.status === 429 && /limit:\s*0|quota/i.test(f.call.message))) {
    return `Key đúng nhưng Google đang đặt Free Tier quota = 0 hoặc đã hết quota cho project này — cần bật Billing hoặc đổi tài khoản Gmail / tạo project mới. Chi tiết: ${detail}`;
  }
  if (failures.every((f) => f.call.status === 404)) {
    return `Các model đều không khả dụng cho key này. Chi tiết: ${detail}`;
  }
  if (failures.some((f) => f.call.status === 403)) {
    return `Key bị từ chối quyền truy cập (403) — kiểm tra Generative Language API đã bật và key không bị giới hạn. Chi tiết: ${detail}`;
  }
  return `Không kết nối được tới Gemini. Chi tiết: ${detail}`;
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

async function callGemini(
  apiKey: string,
  messages: AdvisorMessage[],
  components: TrackedComponent[]
): Promise<{ raw: string; model: string } | null> {
  const contents = messages.slice(-12).map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content.slice(0, 2000) }],
  }));
  const system = buildPrompt(components);
  for (const model of MODELS) {
    const r = await geminiRequest(apiKey, model, {
      system,
      contents,
      json: true,
      timeoutMs: 45_000,
    });
    if (r.ok && r.text) return { raw: r.text, model };
  }
  return null;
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

export async function POST(req: Request) {
  let messages: AdvisorMessage[] = [];
  let userApiKey = "";
  try {
    const body = await req.json();
    if (typeof body.userApiKey === "string") {
      userApiKey = body.userApiKey.trim().slice(0, 200);
    }
    if (body.testKey === true) {
      const key = userApiKey || process.env.GEMINI_API_KEY;
      if (!key) {
        return NextResponse.json({ ok: false, error: "Chưa có API key nào." });
      }
      const failures: { model: string; call: GeminiCall }[] = [];
      for (const model of MODELS) {
        const call = await geminiRequest(key, model, {
          contents: [{ role: "user", parts: [{ text: "ping" }] }],
          maxOutputTokens: 16,
          timeoutMs: 20_000,
        });
        if (call.ok) {
          const note = failures.length
            ? `Model ${failures.map((f) => f.model).join(", ")} không khả dụng, đã kết nối thành công qua model ${model}.`
            : undefined;
          return NextResponse.json({ ok: true, model, note });
        }
        failures.push({ model, call });
      }
      return NextResponse.json({ ok: false, error: diagnose(failures) });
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

  const apiKey = userApiKey || process.env.GEMINI_API_KEY;
  let notice: string | undefined;
  if (apiKey) {
    const out = await callGemini(apiKey, messages, components);
    const parsed = out ? parseGemini(out.raw, out.model, components) : null;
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
