import { Clock, RefreshCw } from "lucide-react";
import { BuilderPreviewSection } from "@/components/BuilderPreviewSection";
import { Footer } from "@/components/Footer";
import { HardwareNewsFeed } from "@/components/HardwareNewsFeed";
import { MarketSummaryBar } from "@/components/MarketSummaryBar";
import { Navbar } from "@/components/Navbar";
import { PriceTrackerBoard } from "@/components/PriceTrackerBoard";
import { getArchiveDates, getLatestData } from "@/lib/data";
import { formatUpdatedAtVN, formatVietnameseDate } from "@/lib/format";

export default function HomePage() {
  const data = getLatestData();
  const archiveDates = getArchiveDates();

  return (
    <div className="flex min-h-screen flex-col bg-[#0A0C10]">
      <Navbar archiveDates={archiveDates} />

      <main className="mx-auto w-full max-w-7xl flex-1 space-y-8 px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
        {!data ? (
          <div className="rounded-xl border border-white/[0.08] bg-[#11141B] p-8 text-center">
            <h1 className="text-xl font-semibold text-[#F3F5F8]">
              Chưa có dữ liệu thị trường
            </h1>
            <p className="mt-2 text-sm text-[#9BA3B0]">
              Hãy chạy lệnh{" "}
              <code className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-xs text-emerald-300">
                python3 scripts/update_pc_data.py
              </code>{" "}
              để tạo dữ liệu{" "}
              <code className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-xs text-slate-200">
                data/latest.json
              </code>
              .
            </p>
          </div>
        ) : (
          <>
            <section className="flex flex-col gap-3 border-b border-white/[0.08] pb-6 sm:flex-row sm:items-end sm:justify-between">
              <div className="space-y-1.5">
                <h1 className="text-2xl font-bold tracking-tight text-[#F3F5F8] sm:text-3xl">
                  Giá Linh Kiện PC &amp; Tin Phần Cứng Việt Nam
                </h1>
                <p className="max-w-2xl text-sm text-[#9BA3B0]">
                  So sánh giá bán lẻ từ{" "}
                  {data.shops_status.map((s) => s.name).join(", ")} (kèm link
                  tra cứu Nguyễn Công PC &amp; HACOM) cùng 15 tin phần cứng mới
                  nhất trong 24h.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs text-[#9BA3B0]">
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#11141B] px-3 py-1.5 font-mono">
                  <Clock className="h-3.5 w-3.5 text-emerald-400" />
                  Ngày {formatVietnameseDate(data.date)}
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#11141B] px-3 py-1.5 font-mono">
                  <RefreshCw className="h-3.5 w-3.5 text-slate-400" />
                  {formatUpdatedAtVN(data.updated_at)}
                </span>
              </div>
            </section>

            <MarketSummaryBar data={data} />

            <BuilderPreviewSection
              components={data.components}
              shopCount={data.shops_status.length}
            />

            <PriceTrackerBoard components={data.components} />

            <HardwareNewsFeed news={data.news} />
          </>
        )}
      </main>

      <Footer />
    </div>
  );
}
