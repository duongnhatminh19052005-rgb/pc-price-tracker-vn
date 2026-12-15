"use client";

import { useRef, useState, useEffect } from "react";
import {
  Bot,
  Send,
  Sparkles,
  Loader2,
  Settings,
  ExternalLink,
  Monitor,
} from "lucide-react";
import type { BuildSelection } from "@/lib/pc-builder";
import type {
  AdvisorMessage,
  AdvisorRecommendedMonitor,
  AdvisorResponse,
} from "@/lib/pc-advisor";
import { formatVND } from "@/lib/format";

interface ChatEntry {
  role: "user" | "assistant";
  content: string;
  result?: AdvisorResponse;
  error?: boolean;
}

const KEY_STORAGE = "gemini_api_key";

const QUICK_PROMPTS = [
  "Build PC gaming 25 triệu chơi 1440p",
  "Cả bộ PC và màn hình 35 triệu chơi game 2K FPS",
  "Build PC 50 triệu chạy Local AI / LLM",
  "Build PC 20 triệu cho lập trình Dev, Docker",
];

interface Props {
  onApplyBuild: (
    selection: BuildSelection,
    monitorOption?: { monitorId?: string; includeMonitor?: boolean }
  ) => void;
  includeMonitor?: boolean;
  selectedMonitorId?: string | null;
  onToggleIncludeMonitor?: (monitorId: string, include: boolean) => void;
}

export function PcAdvisorChat({
  onApplyBuild,
  includeMonitor = false,
  selectedMonitorId = null,
  onToggleIncludeMonitor,
}: Props) {
  const [entries, setEntries] = useState<ChatEntry[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const [showKey, setShowKey] = useState(false);
  const [apiKey, setApiKey] = useState(() => {
    if (typeof window === "undefined") return "";
    try {
      return localStorage.getItem(KEY_STORAGE) ?? "";
    } catch {
      return "";
    }
  });
  const [keyStatus, setKeyStatus] = useState<{
    text: string;
    ok?: boolean;
  } | null>(null);

  function saveKey(v: string) {
    setApiKey(v);
    setKeyStatus(null);
    try {
      if (v.trim()) localStorage.setItem(KEY_STORAGE, v.trim());
      else localStorage.removeItem(KEY_STORAGE);
    } catch {
      /* ignore */
    }
  }

  async function testKey() {
    setKeyStatus({ text: "Đang kiểm tra..." });
    try {
      const res = await fetch("/api/pc-advisor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ testKey: true, userApiKey: apiKey.trim() }),
      });
      const j = await res.json();
      if (j.ok) {
        setKeyStatus({
          text:
            j.message ??
            `Đã tự động phát hiện và kết nối thành công qua ${j.model}`,
          ok: true,
        });
      } else {
        setKeyStatus({
          text: j.error ?? "Không kết nối được.",
          ok: false,
        });
      }
    } catch {
      setKeyStatus({ text: "Lỗi mạng.", ok: false });
    }
  }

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
          e.role === "assistant" &&
          e.result &&
          e.result.intent_type === "build_or_modify"
            ? `${e.result.summary}\nParts: ${e.result.selected_part_ids.join(", ")}`
            : e.content,
      }));
      const res = await fetch("/api/pc-advisor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: payload,
          userApiKey: apiKey.trim() || undefined,
        }),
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
        if (result.intent_type === "build_or_modify") {
          onApplyBuild(result.selection, {
            monitorId: result.recommended_monitors[0]?.id,
            includeMonitor: result.includes_monitor,
          });
        }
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
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-[#F3F5F8]">
          <Bot className="h-4 w-4 text-emerald-400" />
          Trợ Lý AI Build PC (Giá Thực Tế Hôm Nay)
        </h2>
        <button
          type="button"
          onClick={() => setShowKey((v) => !v)}
          className="inline-flex items-center gap-1 rounded-lg border border-white/[0.1] px-2 py-1 text-xs text-[#9BA3B0] hover:text-white"
        >
          <Settings className="h-3.5 w-3.5" />
          Nhập API Key (Free)
          {apiKey && <span className="text-emerald-400">●</span>}
        </button>
      </div>

      {showKey && (
        <div className="space-y-2 rounded-lg bg-[#0A0C10] p-3 text-xs text-[#9BA3B0]">
          <p>
            Lấy Gemini API Key miễn phí trong 10 giây tại{" "}
            <a
              href="https://aistudio.google.com/app/apikey"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-emerald-300 underline"
            >
              aistudio.google.com/app/apikey <ExternalLink className="h-3 w-3" />
            </a>
            . Key chỉ lưu trong trình duyệt của bạn (localStorage).
          </p>
          <div className="flex flex-wrap gap-2">
            <input
              type="password"
              value={apiKey}
              onChange={(ev) => saveKey(ev.target.value)}
              placeholder="GEMINI_API_KEY (AIza...)"
              className="min-w-0 flex-1 rounded-lg border border-white/[0.1] bg-[#11141B] px-3 py-1.5 text-[#F3F5F8] outline-none focus:border-emerald-400/50"
            />
            <button
              type="button"
              onClick={testKey}
              className="rounded-lg border border-emerald-400/40 px-2.5 py-1.5 text-emerald-300 hover:bg-emerald-400/10"
            >
              Kiểm tra kết nối
            </button>
            <button
              type="button"
              onClick={() => saveKey("")}
              className="rounded-lg border border-white/[0.1] px-2.5 py-1.5 hover:text-white"
            >
              Xóa key
            </button>
          </div>
          {keyStatus && (
            <p
              className={
                keyStatus.ok === true
                  ? "text-emerald-300"
                  : keyStatus.ok === false
                    ? "text-amber-300"
                    : "text-[#9BA3B0]"
              }
            >
              {keyStatus.text}
            </p>
          )}
        </div>
      )}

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
                    {e.result.intent_type === "build_or_modify" ? (
                      <>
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
                        {e.result.recommended_monitors.length > 0 && (
                          <div className="mt-2 space-y-2 rounded-lg border border-sky-500/25 bg-sky-500/[0.06] p-2.5 text-xs">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-1.5 font-semibold text-sky-300">
                                <Monitor className="h-3.5 w-3.5" />
                                Màn hình đề xuất tương xứng
                              </span>
                              <span className="rounded bg-sky-500/15 px-1.5 py-0.5 font-mono text-[11px] text-sky-200">
                                {e.result.includes_monitor
                                  ? `Đã tính vào ngân sách · Tổng PC + Màn: ${formatVND(e.result.combined_total_price)}`
                                  : `Tổng dự toán kèm màn: ${formatVND(e.result.combined_total_price)}`}
                              </span>
                            </div>
                            <div className="space-y-2">
                              {e.result.recommended_monitors.map(
                                (mon: AdvisorRecommendedMonitor) => {
                                  const isMonIncluded = Boolean(
                                    includeMonitor && selectedMonitorId === mon.id
                                  );
                                  return (
                                    <div
                                      key={mon.id}
                                      className="space-y-1 rounded-md border border-white/[0.08] bg-[#0A0C10]/80 p-2"
                                    >
                                      <div className="flex flex-wrap items-start justify-between gap-2">
                                        <div>
                                          <div className="font-medium text-[#F3F5F8]">
                                            {mon.name}
                                          </div>
                                          <div className="text-[11px] text-[#9BA3B0]">
                                            {mon.size_inch}&quot; · {mon.resolution} ·{" "}
                                            {mon.refresh_hz}Hz · {mon.panel}
                                          </div>
                                        </div>
                                        <div className="text-right">
                                          <div className="font-mono font-semibold text-sky-300">
                                            {formatVND(mon.price)}
                                          </div>
                                          <div className="text-[11px] text-[#9BA3B0]">
                                            {mon.shop}
                                          </div>
                                        </div>
                                      </div>
                                      <p className="text-[11px] text-[#C4CAD4]">
                                        <span className="mr-1.5 rounded bg-white/[0.08] px-1.5 py-0.5 text-[10px] font-medium text-sky-200">
                                          {mon.role_label}
                                        </span>
                                        {mon.reason}
                                      </p>
                                      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                                        <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[#D6DAE1]">
                                          <input
                                            type="checkbox"
                                            checked={isMonIncluded}
                                            onChange={(ev) =>
                                              onToggleIncludeMonitor?.(
                                                mon.id,
                                                ev.target.checked
                                              )
                                            }
                                            className="h-3.5 w-3.5 rounded border-white/20 bg-[#11141B] accent-sky-400"
                                          />
                                          Kèm màn hình đề xuất
                                        </label>
                                        {mon.url && (
                                          <a
                                            href={mon.url}
                                            target="_blank"
                                            rel="noreferrer"
                                            className="inline-flex items-center gap-1 text-[11px] text-sky-300 hover:underline"
                                          >
                                            Mở shop <ExternalLink className="h-3 w-3" />
                                          </a>
                                        )}
                                      </div>
                                    </div>
                                  );
                                }
                              )}
                            </div>
                          </div>
                        )}
                        <div className="flex items-center justify-between gap-2 pt-1">
                          <span className="font-mono text-xs text-[#9BA3B0]">
                            Thùng PC {formatVND(e.result.total_price)}
                            {e.result.includes_monitor &&
                            e.result.recommended_monitors[0]
                              ? ` · Kèm màn ${formatVND(e.result.combined_total_price)}`
                              : ""}{" "}
                            ·{" "}
                            {e.result.source === "gemini"
                              ? e.result.model
                              : "bộ nội bộ"}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              if (e.result?.intent_type === "build_or_modify") {
                                onApplyBuild(e.result.selection, {
                                  monitorId: e.result.recommended_monitors[0]?.id,
                                  includeMonitor: e.result.includes_monitor,
                                });
                              }
                            }}
                            className="rounded-md border border-emerald-400/40 px-2 py-1 text-xs font-medium text-emerald-300 hover:bg-emerald-400/10"
                          >
                            Áp dụng cấu hình này
                          </button>
                        </div>
                      </>
                    ) : (
                      <>
                        {e.result.recommended_monitors &&
                          e.result.recommended_monitors.length > 0 && (
                            <div className="mt-2 space-y-2 rounded-lg border border-sky-500/25 bg-sky-500/[0.06] p-2.5 text-xs">
                              <span className="inline-flex items-center gap-1.5 font-semibold text-sky-300">
                                <Monitor className="h-3.5 w-3.5" />
                                Màn hình đề xuất tương xứng
                              </span>
                              <div className="space-y-2">
                                {e.result.recommended_monitors.map(
                                  (mon: AdvisorRecommendedMonitor) => {
                                    const isMonIncluded = Boolean(
                                      includeMonitor && selectedMonitorId === mon.id
                                    );
                                    return (
                                      <div
                                        key={mon.id}
                                        className="space-y-1 rounded-md border border-white/[0.08] bg-[#0A0C10]/80 p-2"
                                      >
                                        <div className="flex flex-wrap items-start justify-between gap-2">
                                          <div>
                                            <div className="font-medium text-[#F3F5F8]">
                                              {mon.name}
                                            </div>
                                            <div className="text-[11px] text-[#9BA3B0]">
                                              {mon.size_inch}&quot; · {mon.resolution} ·{" "}
                                              {mon.refresh_hz}Hz · {mon.panel}
                                            </div>
                                          </div>
                                          <div className="text-right">
                                            <div className="font-mono font-semibold text-sky-300">
                                              {formatVND(mon.price)}
                                            </div>
                                            <div className="text-[11px] text-[#9BA3B0]">
                                              {mon.shop}
                                            </div>
                                          </div>
                                        </div>
                                        <p className="text-[11px] text-[#C4CAD4]">
                                          {mon.reason}
                                        </p>
                                        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                                          <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[#D6DAE1]">
                                            <input
                                              type="checkbox"
                                              checked={isMonIncluded}
                                              onChange={(ev) =>
                                                onToggleIncludeMonitor?.(
                                                  mon.id,
                                                  ev.target.checked
                                                )
                                              }
                                              className="h-3.5 w-3.5 rounded border-white/20 bg-[#11141B] accent-sky-400"
                                            />
                                            Kèm màn hình đề xuất
                                          </label>
                                          {mon.url && (
                                            <a
                                              href={mon.url}
                                              target="_blank"
                                              rel="noreferrer"
                                              className="inline-flex items-center gap-1 text-[11px] text-sky-300 hover:underline"
                                            >
                                              Mở shop <ExternalLink className="h-3 w-3" />
                                            </a>
                                          )}
                                        </div>
                                      </div>
                                    );
                                  }
                                )}
                              </div>
                            </div>
                          )}
                        <div className="pt-1 font-mono text-xs text-[#9BA3B0]">
                          Tư vấn kỹ thuật ·{" "}
                          {e.result.source === "gemini" ? e.result.model : "bộ nội bộ"}
                        </div>
                      </>
                    )}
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
