import Link from "next/link";
import { ArrowRight, Cpu, Wrench } from "lucide-react";
import { formatVND } from "@/lib/format";
import {
  PRESET_BUILDS,
  calculatePresetTotal,
  resolveSelection,
} from "@/lib/pc-builder";
import type { TrackedComponent } from "@/lib/types";

interface BuilderPreviewSectionProps {
  components: TrackedComponent[];
  shopCount?: number;
}

export function BuilderPreviewSection({
  components,
  shopCount = 10,
}: BuilderPreviewSectionProps) {
  return (
    <section
      aria-label="Cấu hình PC gợi ý theo giá hôm nay"
      className="space-y-4 rounded-xl border border-white/[0.08] bg-[#11141B] p-4 sm:p-5"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Wrench className="h-4 w-4 text-emerald-400" />
            <h2 className="text-base font-semibold tracking-tight text-[#F3F5F8] sm:text-lg">
              PC Builder &amp; Dự đoán hiệu năng thực tế
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-[#9BA3B0] sm:text-sm">
            Tổng tiền tự động tính theo giá rẻ nhất hôm nay từ {shopCount} shop
            VN, kèm phân tích FPS Gaming, Blender 3D và Local AI (VRAM).
          </p>
        </div>

        <Link
          href="/builder"
          id="home-open-builder"
          className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-lg border border-emerald-500/30 bg-emerald-500/15 px-3.5 py-2 text-xs font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/25 sm:self-auto sm:text-sm"
        >
          Tùy chỉnh cấu hình &amp; Xem hiệu năng
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
        {PRESET_BUILDS.map((preset) => {
          const { totalPrice } = calculatePresetTotal(preset, components);
          const resolved = resolveSelection(preset.parts, components);

          return (
            <Link
              key={preset.id}
              href={`/builder?preset=${preset.id}`}
              className="group flex flex-col justify-between rounded-lg border border-white/[0.07] bg-[#0D1016] p-3.5 transition-colors hover:border-emerald-500/35 hover:bg-[#151922]"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="rounded border border-white/[0.1] bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-300">
                    {preset.budgetBadge}
                  </span>
                  <Cpu className="h-3.5 w-3.5 text-slate-500 transition-colors group-hover:text-emerald-400" />
                </div>

                <h3 className="mt-2 text-sm font-semibold text-[#F3F5F8] transition-colors group-hover:text-emerald-300">
                  {preset.shortLabel}
                </h3>

                <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-[#9BA3B0]">
                  {resolved.CPU?.name} + {resolved.VGA?.name}
                </p>
              </div>

              <div className="mt-3 border-t border-white/[0.06] pt-2.5">
                <p className="font-mono text-sm font-semibold text-emerald-400 tabular-nums">
                  {formatVND(totalPrice)}
                </p>
                <p className="mt-0.5 truncate text-[10px] text-slate-500">
                  {preset.highlightUseCase}
                </p>
              </div>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
