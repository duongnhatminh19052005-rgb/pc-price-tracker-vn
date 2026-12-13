import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Archive, ArrowLeft, Clock } from "lucide-react";
import { Footer } from "@/components/Footer";
import { HardwareNewsFeed } from "@/components/HardwareNewsFeed";
import { MarketSummaryBar } from "@/components/MarketSummaryBar";
import { Navbar } from "@/components/Navbar";
import { PriceTrackerBoard } from "@/components/PriceTrackerBoard";
import { getArchiveData, getArchiveDates } from "@/lib/data";
import { formatUpdatedAtVN, formatVietnameseDate } from "@/lib/format";

interface ArchivePageProps {
  params: Promise<{ date: string }>;
}

export function generateStaticParams() {
  return getArchiveDates().map((date) => ({ date }));
}

export async function generateMetadata({
  params,
}: ArchivePageProps): Promise<Metadata> {
  const { date } = await params;
  const formatted = formatVietnameseDate(date);
  return {
    title: `Lưu trữ ngày ${formatted}`,
    description: `Bảng giá linh kiện PC tại Việt Nam và tin tức phần cứng ngày ${formatted}.`,
  };
}

export default async function ArchiveDatePage({ params }: ArchivePageProps) {
  const { date } = await params;
  const data = getArchiveData(date);

  if (!data) {
    notFound();
  }

  const archiveDates = getArchiveDates();
  const displayDate = formatVietnameseDate(data.date);

  return (
    <div className="flex min-h-screen flex-col bg-[#0A0C10]">
      <Navbar
        archiveDates={archiveDates}
        currentDate={data.date}
        isArchive={true}
      />

      <main className="mx-auto w-full max-w-7xl flex-1 space-y-8 px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
        <div className="flex flex-col gap-3 rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5 text-sm text-amber-200">
            <Archive className="h-4 w-4 shrink-0 text-amber-400" />
            <span>
              Đang xem bản lưu trữ lịch sử ngày{" "}
              <strong className="font-mono font-semibold">{displayDate}</strong>
            </span>
          </div>

          <Link
            href="/"
            className="inline-flex items-center gap-1.5 self-start rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-200 transition-colors hover:bg-amber-500/20 sm:self-auto"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Quay về giá hôm nay
          </Link>
        </div>

        <section className="flex flex-col gap-3 border-b border-white/[0.08] pb-6 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-1.5">
            <h1 className="text-2xl font-bold tracking-tight text-[#F3F5F8] sm:text-3xl">
              Dữ liệu ngày {displayDate}
            </h1>
            <p className="max-w-2xl text-sm text-[#9BA3B0]">
              Ảnh chụp nhanh giá linh kiện PC Việt Nam và tin tức phần cứng được
              ghi nhận vào ngày {displayDate}.
            </p>
          </div>

          <div className="inline-flex items-center gap-1.5 self-start rounded-lg border border-white/[0.08] bg-[#11141B] px-3 py-1.5 font-mono text-xs text-[#9BA3B0] sm:self-auto">
            <Clock className="h-3.5 w-3.5 text-amber-400" />
            Chốt lúc {formatUpdatedAtVN(data.updated_at)}
          </div>
        </section>

        <MarketSummaryBar data={data} />

        <PriceTrackerBoard components={data.components} />

        <HardwareNewsFeed news={data.news} />
      </main>

      <Footer />
    </div>
  );
}
