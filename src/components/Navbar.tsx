"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Calendar, Cpu, Newspaper, Tag, Wrench } from "lucide-react";
import { formatVietnameseDate } from "@/lib/format";

interface NavbarProps {
  archiveDates: string[];
  currentDate?: string;
  isArchive?: boolean;
}

export function Navbar({
  archiveDates,
  currentDate,
  isArchive = false,
}: NavbarProps) {
  const router = useRouter();
  const pathname = usePathname();
  const isBuilder = pathname === "/builder";
  const selectValue = isArchive && currentDate ? currentDate : "latest";

  function handleDateChange(value: string) {
    if (value === "latest") {
      router.push("/");
    } else {
      router.push(`/archive/${value}`);
    }
  }

  return (
    <header className="sticky top-0 z-40 border-b border-white/[0.08] bg-[#0A0C10]/85 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
        <div className="flex items-center gap-4 sm:gap-6">
          <Link
            href="/"
            id="nav-brand"
            className="flex items-center gap-2.5 text-[#F3F5F8] transition-opacity hover:opacity-85"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.12] bg-[#11141B] text-emerald-400">
              <Cpu className="h-4 w-4" />
            </span>
            <span className="text-base font-semibold tracking-tight">
              PCGiá<span className="text-emerald-400">.vn</span>
            </span>
          </Link>

          <nav
            aria-label="Điều hướng chính"
            className="flex items-center gap-1"
          >
            <Link
              href="/#prices"
              className={`hidden items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors sm:inline-flex ${
                pathname === "/"
                  ? "text-[#F3F5F8] hover:bg-white/[0.05]"
                  : "text-[#9BA3B0] hover:bg-white/[0.05] hover:text-[#F3F5F8]"
              }`}
            >
              <Tag className="h-3.5 w-3.5" />
              Bảng giá
            </Link>
            <Link
              href="/#news"
              className="hidden items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium text-[#9BA3B0] transition-colors hover:bg-white/[0.05] hover:text-[#F3F5F8] sm:inline-flex"
            >
              <Newspaper className="h-3.5 w-3.5" />
              Tin phần cứng
            </Link>
            <Link
              href="/builder"
              id="nav-builder"
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors sm:px-3 sm:text-sm ${
                isBuilder
                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                  : "border-white/[0.08] bg-[#11141B] text-[#F3F5F8] hover:border-emerald-500/30 hover:bg-emerald-500/10 hover:text-emerald-300"
              }`}
            >
              <Wrench className="h-3.5 w-3.5 text-emerald-400" />
              <span className="sm:hidden">PC Builder</span>
              <span className="hidden sm:inline">PC Builder &amp; Hiệu Năng</span>
            </Link>
          </nav>
        </div>

        <div className="flex items-center gap-2.5">
          <label
            htmlFor="archive-date-select"
            className="hidden items-center gap-1.5 text-xs font-medium text-[#9BA3B0] sm:inline-flex"
          >
            <Calendar className="h-3.5 w-3.5 text-slate-400" />
            Lưu trữ:
          </label>
          <div className="relative">
            <select
              id="archive-date-select"
              aria-label="Chọn ngày lưu trữ giá và tin tức"
              value={selectValue}
              onChange={(e) => handleDateChange(e.target.value)}
              className="h-9 rounded-lg border border-white/[0.1] bg-[#11141B] pr-8 pl-3 text-xs font-medium text-[#F3F5F8] outline-none transition-colors hover:border-white/[0.2] focus:border-emerald-500/60 sm:text-sm"
            >
              <option value="latest">Hôm nay (Mới nhất)</option>
              {archiveDates.map((d) => (
                <option key={d} value={d}>
                  {formatVietnameseDate(d)} ({d})
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>
    </header>
  );
}
