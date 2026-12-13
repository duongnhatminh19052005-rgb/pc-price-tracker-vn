"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Cpu,
  HardDrive,
  Lock,
  Scale,
  Sparkles,
  Unlock,
  Wand2,
} from "lucide-react";
import {
  PRIORITY_OPTIONS,
  QUICK_BUDGETS,
  autoBuildPc,
  formatBudgetInput,
  parseBudgetInput,
  type AutoBuildPriority,
  type AutoBuildResult,
} from "@/lib/auto-builder";
import { formatVND } from "@/lib/format";
import { BUILDER_CATEGORIES, type BuildSelection } from "@/lib/pc-builder";
import type { ComponentCategory, TrackedComponent } from "@/lib/types";

interface SmartAutoBuildPanelProps {
  components: TrackedComponent[];
  onApplyBuild: (selection: BuildSelection) => void;
}

const PRIORITY_ICONS: Record<AutoBuildPriority, typeof Cpu> = {
  gpu: Sparkles,
  cpu: Cpu,
  "ram-ssd": HardDrive,
  balanced: Scale,
  lock: Lock,
};

export function SmartAutoBuildPanel({
  components,
  onApplyBuild,
}: SmartAutoBuildPanelProps) {
  const defaultLockId = useMemo(() => {
    return (
      components.find(
        (c) => c.id === "vga-rtx-5070-12gb" && c.cheapest_price
      )?.id ??
      components.find((c) => c.category === "VGA" && c.cheapest_price)?.id ??
      components.find((c) => c.cheapest_price)?.id ??
      ""
    );
  }, [components]);

  const [budgetText, setBudgetText] = useState("25.000.000");
  const [priority, setPriority] = useState<AutoBuildPriority>("balanced");
  const [lockedPartId, setLockedPartId] = useState(defaultLockId);
  const [result, setResult] = useState<AutoBuildResult | null>(null);

  const parsedBudget = useMemo(
    () => parseBudgetInput(budgetText),
    [budgetText]
  );

  const groupedInStock = useMemo(() => {
    const groups: Record<ComponentCategory, TrackedComponent[]> = {
      CPU: [],
      VGA: [],
      Mainboard: [],
      RAM: [],
      SSD: [],
      PSU: [],
    };
    for (const c of components) {
      if (c.cheapest_price && c.cheapest_price > 0) {
        groups[c.category].push(c);
      }
    }
    return groups;
  }, [components]);

  function runAutoBuild(
    nextBudgetVnd: number,
    nextPriority: AutoBuildPriority,
    nextLockedId: string
  ) {
    const res = autoBuildPc(
      {
        budgetVnd: nextBudgetVnd,
        priority: nextPriority,
        lockedPartId: nextPriority === "lock" ? nextLockedId : undefined,
      },
      components
    );
    setResult(res);
    if (res.ok) {
      onApplyBuild(res.selection);
    }
  }

  function handleQuickBudget(amount: number) {
    setBudgetText(formatBudgetInput(amount));
    runAutoBuild(amount, priority, lockedPartId);
  }

  function handlePrioritySelect(nextPriority: AutoBuildPriority) {
    setPriority(nextPriority);
    if (parsedBudget > 0) {
      runAutoBuild(parsedBudget, nextPriority, lockedPartId);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const numeric = parseBudgetInput(budgetText);
    if (numeric > 0) {
      setBudgetText(formatBudgetInput(numeric));
    }
    runAutoBuild(numeric, priority, lockedPartId);
  }

  function handleRaiseToMinimum(minPrice: number) {
    setBudgetText(formatBudgetInput(minPrice));
    runAutoBuild(minPrice, priority, lockedPartId);
  }

  function handleUnlockAndBuild() {
    setPriority("balanced");
    runAutoBuild(parsedBudget, "balanced", "");
  }

  return (
    <section
      aria-label="Tự động build PC theo ngân sách và ưu tiên"
      className="rounded-xl border border-white/[0.08] bg-[#11141B] p-4 sm:p-5"
    >
      <div className="flex flex-col gap-1 border-b border-white/[0.06] pb-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
            <Wand2 className="h-3.5 w-3.5" />
          </span>
          <div>
            <h2 className="text-base font-semibold text-[#F3F5F8]">
              Tự động Build PC theo Ngân Sách &amp; Ưu Tiên (0 LLM)
            </h2>
          </div>
        </div>
        <span className="text-xs text-[#9BA3B0]">
          Thuật toán tối ưu trực tiếp từ giá 7 shop trong{" "}
          <code className="font-mono text-[11px] text-slate-300">
            data/latest.json
          </code>
        </span>
      </div>

      <form onSubmit={handleSubmit} className="mt-4 space-y-4">
        {/* Budget Input & Quick Pills */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <label
              htmlFor="auto-budget-input"
              className="block text-xs font-semibold tracking-wide text-slate-300 uppercase"
            >
              Mức kinh phí dự kiến (VNĐ)
            </label>
            <div className="mt-1.5 flex items-center gap-2">
              <div className="relative flex-1">
                <input
                  id="auto-budget-input"
                  type="text"
                  inputMode="numeric"
                  value={budgetText}
                  onChange={(e) => setBudgetText(e.target.value)}
                  onBlur={() => {
                    if (parsedBudget > 0) {
                      setBudgetText(formatBudgetInput(parsedBudget));
                    }
                  }}
                  placeholder="Ví dụ: 25.000.000 hoặc 25tr"
                  className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#0D1016] pr-12 pl-3 font-mono text-sm font-semibold text-[#F3F5F8] placeholder:font-sans placeholder:font-normal placeholder:text-slate-500 outline-none transition-colors focus:border-emerald-500/60"
                />
                <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 font-mono text-xs text-slate-400">
                  VNĐ
                </span>
              </div>

              <button
                id="auto-build-submit"
                type="submit"
                className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/20 px-4 text-xs font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/30 sm:text-sm"
              >
                <Wand2 className="h-3.5 w-3.5" />
                Tối ưu cấu hình
              </button>
            </div>

            {/* Quick Budget Pills */}
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-slate-500">Chọn nhanh:</span>
              {QUICK_BUDGETS.map((amt) => {
                const isSame = parsedBudget === amt;
                const label = `${amt / 1_000_000}tr`;
                return (
                  <button
                    key={amt}
                    id={`quick-budget-${label}`}
                    type="button"
                    onClick={() => handleQuickBudget(amt)}
                    className={`rounded-md border px-2.5 py-1 font-mono text-xs font-medium transition-colors ${
                      isSame
                        ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                        : "border-white/[0.08] bg-[#0D1016] text-[#9BA3B0] hover:border-white/[0.2] hover:text-white"
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Priority Mode Selector */}
          <div className="lg:col-span-7">
            <span className="block text-xs font-semibold tracking-wide text-slate-300 uppercase">
              Mục tiêu / Linh kiện ưu tiên hàng đầu
            </span>
            <div className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
              {PRIORITY_OPTIONS.map((opt) => {
                const Icon = PRIORITY_ICONS[opt.id];
                const active = priority === opt.id;
                return (
                  <button
                    key={opt.id}
                    id={`priority-${opt.id}`}
                    type="button"
                    onClick={() => handlePrioritySelect(opt.id)}
                    title={opt.description}
                    className={`flex flex-col justify-between rounded-lg border p-2.5 text-left transition-colors ${
                      active
                        ? "border-sky-500/45 bg-sky-500/[0.12] text-[#F3F5F8]"
                        : "border-white/[0.08] bg-[#0D1016] text-[#9BA3B0] hover:border-white/[0.18] hover:text-[#F3F5F8]"
                    }`}
                  >
                    <div className="flex items-center gap-1.5">
                      <Icon
                        className={`h-3.5 w-3.5 shrink-0 ${
                          active ? "text-sky-400" : "text-slate-500"
                        }`}
                      />
                      <span className="text-xs font-semibold">{opt.label}</span>
                    </div>
                    <p className="mt-1 text-[10px] leading-snug text-slate-400">
                      {opt.shortLabel}
                    </p>
                  </button>
                );
              })}
            </div>

            {priority === "lock" && (
              <div className="mt-2.5 flex flex-col gap-1.5 rounded-lg border border-sky-500/25 bg-sky-500/[0.06] p-3 sm:flex-row sm:items-center sm:justify-between">
                <label
                  htmlFor="auto-lock-part-select"
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-200"
                >
                  <Lock className="h-3.5 w-3.5 text-sky-400" />
                  Chọn 1 linh kiện bắt buộc:
                </label>
                <select
                  id="auto-lock-part-select"
                  value={lockedPartId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setLockedPartId(nextId);
                    if (parsedBudget > 0) {
                      runAutoBuild(parsedBudget, "lock", nextId);
                    }
                  }}
                  className="h-9 flex-1 rounded-lg border border-white/[0.12] bg-[#0D1016] px-2.5 text-xs font-medium text-[#F3F5F8] outline-none focus:border-sky-500/60 sm:max-w-md"
                >
                  {BUILDER_CATEGORIES.map((cat) => (
                    <optgroup key={cat} label={cat}>
                      {groupedInStock[cat].map((item) => (
                        <option key={item.id} value={item.id}>
                          [{cat}] {item.name} — {formatVND(item.cheapest_price)}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </div>
            )}
          </div>
        </div>
      </form>

      {/* Result Feedback Banner */}
      {result && result.ok && (
        <div
          id="auto-build-success"
          className="mt-4 flex flex-col gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/[0.07] p-3.5 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            <div className="text-xs leading-relaxed">
              <p className="font-semibold text-emerald-200">
                Đã tự động ghép cấu hình {formatVND(result.totalPrice)} (Còn dư{" "}
                {formatVND(result.remainingBudget)})
              </p>
              <p className="mt-0.5 text-[#9BA3B0]">{result.rationale}</p>
            </div>
          </div>

          <span className="inline-flex shrink-0 self-start rounded-md border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 font-mono text-[11px] font-medium text-emerald-300 sm:self-auto">
            {result.allocationSummary}
          </span>
        </div>
      )}

      {result && !result.ok && (
        <div
          id="auto-build-insufficient"
          role="alert"
          className="mt-4 rounded-xl border border-rose-500/35 bg-rose-500/[0.08] p-4"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
            <div className="min-w-0 flex-1 space-y-2">
              <div>
                <h3 className="text-sm font-semibold text-rose-200">
                  Không đủ kinh phí để build cấu hình này
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-rose-100/90">
                  Ngân sách của bạn là{" "}
                  <strong className="font-mono">
                    {formatVND(result.budgetVnd)}
                  </strong>
                  , nhưng bộ linh kiện tương thích tối thiểu hiện tại{" "}
                  {result.lockedPartName
                    ? `(bắt buộc có ${result.lockedPartName}) `
                    : ""}
                  cần ít nhất{" "}
                  <strong className="font-mono text-amber-300">
                    {formatVND(result.minRequiredPrice)}
                  </strong>{" "}
                  — đang thiếu{" "}
                  <strong className="font-mono text-rose-300">
                    {formatVND(result.shortfall)}
                  </strong>
                  .
                </p>
              </div>

              <div className="rounded-lg border border-white/[0.08] bg-[#0D1016]/80 p-3 text-xs text-[#9BA3B0]">
                <p className="font-semibold text-slate-200">
                  Gợi ý xử lý nhanh:
                </p>
                <ul className="mt-1.5 list-disc space-y-1 pl-4">
                  {result.suggestions.map((s, idx) => (
                    <li key={idx}>{s}</li>
                  ))}
                </ul>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                {result.minRequiredPrice > 0 && (
                  <button
                    id="auto-raise-minimum-btn"
                    type="button"
                    onClick={() =>
                      handleRaiseToMinimum(result.minRequiredPrice)
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3.5 py-2 text-xs font-semibold text-amber-200 transition-colors hover:bg-amber-500/25"
                  >
                    <ArrowUpRight className="h-3.5 w-3.5" />
                    Nâng ngân sách lên mức tối thiểu{" "}
                    {formatVND(result.minRequiredPrice)}
                  </button>
                )}

                {result.canUnlockToFit && result.lockedPartName && (
                  <button
                    id="auto-unlock-btn"
                    type="button"
                    onClick={handleUnlockAndBuild}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/35 bg-sky-500/15 px-3.5 py-2 text-xs font-semibold text-sky-200 transition-colors hover:bg-sky-500/25"
                  >
                    <Unlock className="h-3.5 w-3.5" />
                    Gỡ khóa &amp; Build Cân bằng với{" "}
                    {formatVND(result.budgetVnd)}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
