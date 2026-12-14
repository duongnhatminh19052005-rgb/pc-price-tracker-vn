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

const MODELS = ["gemini-2.5-flash", "gemini-2.5-flash-lite"];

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
  const explanations: AdvisorExplanation[] = BUILDER_CATEGORIES.map((cat) => {
    const c = byId.get(res.selection[cat])!;
    return {
      category: cat,
      part_id: c.id,
      text: `${c.name} — ${formatVND(c.cheapest_price ?? 0)} tại ${c.cheapest_shop ?? "shop rẻ nhất"}. ${c.spec_note}`,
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
  for (const model of MODELS) {
    try {
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: buildPrompt(components) }] },
            contents,
            generationConfig: { responseMimeType: "application/json", temperature: 0.4 },
          }),
          signal: AbortSignal.timeout(45_000),
        }
      );
      if (!r.ok) continue;
      const j = await r.json();
      const raw = j?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (typeof raw === "string") return { raw, model };
    } catch {
      continue;
    }
  }
  return null;
}

function parseGemini(
  raw: string,
  model: string,
  components: TrackedComponent[]
): AdvisorResponse | null {
  try {
    const data = JSON.parse(raw.replace(/^```json\s*|```$/g, ""));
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
  try {
    const body = await req.json();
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

  const apiKey = process.env.GEMINI_API_KEY;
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
