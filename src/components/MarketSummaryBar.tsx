import type { SnapshotData } from "@/lib/types";

interface MarketSummaryBarProps {
  data: SnapshotData;
}

export function MarketSummaryBar({ data }: MarketSummaryBarProps) {
  const { summary, shops_status } = data;
  const healthyShops = shops_status.filter((s) => s.ok).map((s) => s.name);

  return (
    <section
      aria-label="Tổng quan thị trường"
      className="rounded-xl border border-white/[0.08] bg-[#11141B]"
    >
      <div className="grid grid-cols-2 divide-y divide-white/[0.06] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        <div className="px-4 py-3.5 sm:px-5">
          <p className="text-xs font-medium text-[#9BA3B0]">Linh kiện theo dõi</p>
          <p className="mt-1 font-mono text-xl font-semibold tracking-tight text-[#F3F5F8] tabular-nums">
            {summary.tracked_with_price}
            <span className="text-sm font-normal text-slate-500">
              /{summary.total_components}
            </span>
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            8 nhóm: CPU, VGA, Main, RAM, SSD, PSU, Cooler, Case
          </p>
        </div>

        <div className="px-4 py-3.5 sm:px-5">
          <p className="text-xs font-medium text-[#9BA3B0]">Biến động 24h</p>
          <div className="mt-1 flex items-baseline gap-2.5 font-mono text-xl font-semibold tabular-nums">
            <span className="text-emerald-400">-{summary.price_drops}</span>
            <span className="text-xs font-normal text-slate-600">/</span>
            <span className="text-rose-400">+{summary.price_increases}</span>
          </div>
          <p className="mt-0.5 text-[11px] text-slate-500">
            {summary.price_drops === 0 && summary.price_increases === 0
              ? "Đang so sánh với phiên kế trước"
              : `${summary.price_drops} mã giảm · ${summary.price_increases} mã tăng`}
          </p>
        </div>

        <div className="px-4 py-3.5 sm:px-5">
          <p className="text-xs font-medium text-[#9BA3B0]">Nguồn giá shop VN</p>
          <p className="mt-1 font-mono text-xl font-semibold tracking-tight text-[#F3F5F8] tabular-nums">
            {summary.shops_healthy}
            <span className="text-sm font-normal text-slate-500">
              /{summary.shops_checked} online
            </span>
          </p>
          <p
            className="mt-0.5 truncate text-[11px] text-slate-500"
            title={healthyShops.join(", ")}
          >
            {healthyShops.length > 0
              ? healthyShops.join(" · ")
              : "Không có shop khả dụng"}
          </p>
        </div>

        <div className="px-4 py-3.5 sm:px-5">
          <p className="text-xs font-medium text-[#9BA3B0]">Tin phần cứng 24h</p>
          <p className="mt-1 font-mono text-xl font-semibold tracking-tight text-[#F3F5F8] tabular-nums">
            {summary.total_news}
            <span className="ml-1.5 text-xs font-normal text-sky-400">
              bài mới
            </span>
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            VideoCardz &amp; TechPowerUp RSS
          </p>
        </div>
      </div>
    </section>
  );
}
