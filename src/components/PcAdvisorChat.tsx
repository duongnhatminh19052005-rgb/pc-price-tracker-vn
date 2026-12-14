"use client";

import { useRef, useState, useEffect } from "react";
import { Bot, Send, Sparkles, Loader2 } from "lucide-react";
import type { BuildSelection } from "@/lib/pc-builder";
import type {
  AdvisorMessage,
  AdvisorResponse,
} from "@/lib/pc-advisor";
import { formatVND } from "@/lib/format";

interface ChatEntry {
  role: "user" | "assistant";
  content: string;
  result?: AdvisorResponse;
  error?: boolean;
}

const QUICK_PROMPTS = [
  "Build PC gaming 25 triệu chơi 1440p",
  "Build PC 40 triệu để render Blender",
  "Build PC 50 triệu chạy Local AI / LLM",
  "Build PC 20 triệu cho lập trình Dev, Docker",
];

interface Props {
  onApplyBuild: (selection: BuildSelection) => void;
}

export function PcAdvisorChat({ onApplyBuild }: Props) {
  const [entries, setEntries] = useState<ChatEntry[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [entries, loading]);

  async function send(text: string) {
    const content = text.trim();
    if (!content || loading) return;
    const next: ChatEntry[] = [...entries, { role: "user", content }];
    setEntries(next);
    setInput("");
    setLoading(true);
    try {
      const payload: AdvisorMessage[] = next.map((e) => ({
        role: e.role,
        content:
          e.role === "assistant" && e.result
            ? `${e.result.summary}\nParts: ${e.result.selected_part_ids.join(", ")}`
            : e.content,
      }));
      const res = await fetch("/api/pc-advisor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: payload }),
      });
      const json = await res.json();
      if (!json.ok) {
        setEntries([
          ...next,
          { role: "assistant", content: json.error ?? "Có lỗi xảy ra.", error: true },
        ]);
      } else {
        const result = json as AdvisorResponse;
        setEntries([...next, { role: "assistant", content: result.summary, result }]);
        onApplyBuild(result.selection);
      }
    } catch {
      setEntries([
        ...next,
        { role: "assistant", content: "Lỗi kết nối, vui lòng thử lại.", error: true },
      ]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section
      aria-label="Trợ Lý AI Build PC"
      className="space-y-3 rounded-xl border border-white/[0.08] bg-[#11141B] p-4"
    >
      <h2 className="flex items-center gap-2 text-sm font-semibold text-[#F3F5F8]">
        <Bot className="h-4 w-4 text-emerald-400" />
        Trợ Lý AI Build PC (Giá Thực Tế Hôm Nay)
      </h2>

      <div className="flex flex-wrap gap-2">
        {QUICK_PROMPTS.map((p) => (
          <button
            key={p}
            type="button"
            disabled={loading}
            onClick={() => send(p)}
            className="inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-[#0A0C10] px-2.5 py-1 text-xs text-[#9BA3B0] transition-colors hover:border-emerald-400/40 hover:text-white disabled:opacity-50"
          >
            <Sparkles className="h-3 w-3 text-emerald-400" />
            {p}
          </button>
        ))}
      </div>

      {entries.length > 0 && (
        <div className="max-h-96 space-y-3 overflow-y-auto rounded-lg bg-[#0A0C10] p-3">
          {entries.map((e, i) => (
            <div
              key={i}
              className={e.role === "user" ? "flex justify-end" : "flex justify-start"}
            >
              <div
                className={`max-w-[92%] space-y-2 rounded-lg px-3 py-2 text-sm ${
                  e.role === "user"
                    ? "bg-emerald-500/15 text-[#F3F5F8]"
                    : e.error
                      ? "bg-red-500/10 text-red-300"
                      : "bg-white/[0.05] text-[#D6DAE1]"
                }`}
              >
                <p className="whitespace-pre-wrap">{e.content}</p>
                {e.result && (
                  <>
                    {e.result.notice && (
                      <p className="text-xs text-amber-300">{e.result.notice}</p>
                    )}
                    <ul className="space-y-1.5 text-xs">
                      {e.result.explanations.map((x) => (
                        <li key={x.part_id}>
                          <span className="font-semibold text-emerald-300">
                            {x.category}:
                          </span>{" "}
                          {x.text}
                        </li>
                      ))}
                    </ul>
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className="font-mono text-xs text-[#9BA3B0]">
                        Tổng {formatVND(e.result.total_price)} ·{" "}
                        {e.result.source === "gemini" ? e.result.model : "bộ nội bộ"}
                      </span>
                      <button
                        type="button"
                        onClick={() => onApplyBuild(e.result!.selection)}
                        className="rounded-md border border-emerald-400/40 px-2 py-1 text-xs font-medium text-emerald-300 hover:bg-emerald-400/10"
                      >
                        Áp dụng cấu hình này
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          ))}
          {loading && (
            <div className="flex items-center gap-2 text-xs text-[#9BA3B0]">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Đang tư vấn...
            </div>
          )}
          <div ref={endRef} />
        </div>
      )}

      <form
        onSubmit={(ev) => {
          ev.preventDefault();
          send(input);
        }}
        className="flex gap-2"
      >
        <input
          value={input}
          onChange={(ev) => setInput(ev.target.value)}
          placeholder="VD: Ngân sách 30 triệu, chơi game 2K, ưu tiên card đồ họa..."
          className="flex-1 rounded-lg border border-white/[0.1] bg-[#0A0C10] px-3 py-2 text-sm text-[#F3F5F8] outline-none placeholder:text-[#6B7380] focus:border-emerald-400/50"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-2 text-sm font-medium text-black disabled:opacity-50"
        >
          <Send className="h-4 w-4" />
          Gửi
        </button>
      </form>
    </section>
  );
}
