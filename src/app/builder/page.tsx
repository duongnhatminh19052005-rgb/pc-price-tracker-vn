import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, Clock, Wrench } from "lucide-react";
import { Footer } from "@/components/Footer";
import { Navbar } from "@/components/Navbar";
import { PcBuilderWorkspace } from "@/components/PcBuilderWorkspace";
import { getArchiveDates, getLatestData } from "@/lib/data";
import { formatUpdatedAtVN, formatVietnameseDate } from "@/lib/format";

export const metadata: Metadata = {
  title: "PC Builder & Phân Tích Hiệu Năng",
  description:
    "Xây dựng cấu hình PC 8 món theo giá thực tế từ 10 shop Việt Nam (kèm tra cứu Nguyễn Công PC & HACOM) và dự đoán hiệu năng Gaming FPS, Blender 3D, Local AI và Lập trình.",
};

export default function BuilderPage() {
  const data = getLatestData();
  const archiveDates = getArchiveDates();

  return (
    <div className="flex min-h-screen flex-col bg-[#0A0C10]">
      <Navbar archiveDates={archiveDates} />

      <main className="mx-auto w-full max-w-7xl flex-1 space-y-6 px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
        {!data ? (
          <div className="rounded-xl border border-white/[0.08] bg-[#11141B] p-8 text-center">
            <h1 className="text-xl font-semibold text-[#F3F5F8]">
              Chưa có dữ liệu linh kiện
            </h1>
            <p className="mt-2 text-sm text-[#9BA3B0]">
              Hãy chạy{" "}
              <code className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-xs text-emerald-300">
                python3 scripts/update_pc_data.py
              </code>{" "}
              trước khi mở PC Builder.
            </p>
          </div>
        ) : (
          <>
            <section className="flex flex-col gap-3 border-b border-white/[0.08] pb-5 sm:flex-row sm:items-end sm:justify-between">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-xs text-[#9BA3B0]">
                  <Link
                    href="/"
                    className="inline-flex items-center gap-1 hover:text-[#F3F5F8]"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    Bảng giá hôm nay
                  </Link>
                  <span>/</span>
                  <span className="inline-flex items-center gap-1 text-emerald-300">
                    <Wrench className="h-3 w-3" />
                    PC Builder
                  </span>
                </div>

                <h1 className="text-2xl font-bold tracking-tight text-[#F3F5F8] sm:text-3xl">
                  PC Builder &amp; Phân Tích Hiệu Năng Thực Chiến
                </h1>
                <p className="max-w-2xl text-sm text-[#9BA3B0]">
                  Ghép cấu hình 8 món theo giá bán lẻ rẻ nhất từ{" "}
                  {data.shops_status.length} shop Việt Nam, kèm tra cứu nhanh
                  Nguyễn Công PC &amp; HACOM và dự đoán hiệu năng (Zero-LLM).
                </p>
              </div>

              <div className="inline-flex items-center gap-1.5 self-start rounded-lg border border-white/[0.08] bg-[#11141B] px-3 py-1.5 font-mono text-xs text-[#9BA3B0] sm:self-auto">
                <Clock className="h-3.5 w-3.5 text-emerald-400" />
                Giá ngày {formatVietnameseDate(data.date)} ·{" "}
                {formatUpdatedAtVN(data.updated_at)}
              </div>
            </section>

            <Suspense
              fallback={
                <div className="rounded-xl border border-white/[0.08] bg-[#11141B] p-8 text-center text-sm text-[#9BA3B0]">
                  Đang tải cấu hình PC Builder...
                </div>
              }
            >
              <PcBuilderWorkspace
                components={data.components}
                snapshotDate={data.date}
                shopNames={data.shops_status.map((s) => s.name)}
              />
            </Suspense>
          </>
        )}
      </main>

      <Footer />
    </div>
  );
}
