"use client";

import { useMemo, useState } from "react";
import { Clock, ExternalLink, Newspaper } from "lucide-react";
import type { HardwareNewsItem } from "@/lib/types";
import { formatNewsTimeVN } from "@/lib/format";

interface HardwareNewsFeedProps {
  news: HardwareNewsItem[];
}

const SOURCE_BADGE_STYLES: Record<string, string> = {
  VideoCardz: "border-sky-500/25 bg-sky-500/10 text-sky-300",
  TechPowerUp: "border-amber-500/25 bg-amber-500/10 text-amber-300",
};

export function HardwareNewsFeed({ news }: HardwareNewsFeedProps) {
  const [sourceFilter, setSourceFilter] = useState<string>("Tất cả");

  const sources = useMemo(() => {
    const uniq = Array.from(new Set(news.map((n) => n.source)));
    return ["Tất cả", ...uniq];
  }, [news]);

  const filteredNews = useMemo(() => {
    if (sourceFilter === "Tất cả") return news;
    return news.filter((item) => item.source === sourceFilter);
  }, [news, sourceFilter]);

  return (
    <section id="news" className="scroll-mt-20 space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-[#F3F5F8] sm:text-xl">
            Tin tức phần cứng PC mới nhất
          </h2>
          <p className="mt-0.5 text-sm text-[#9BA3B0]">
            Tổng hợp 15 tin nóng trong 24h từ RSS của VideoCardz và TechPowerUp.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {sources.map((src) => {
            const active = sourceFilter === src;
            return (
              <button
                key={src}
                type="button"
                onClick={() => setSourceFilter(src)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? "border-sky-500/40 bg-sky-500/15 text-sky-300"
                    : "border-white/[0.08] bg-[#11141B] text-[#9BA3B0] hover:border-white/[0.16] hover:text-[#F3F5F8]"
                }`}
              >
                {src}
              </button>
            );
          })}
        </div>
      </div>

      {filteredNews.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-white/[0.08] bg-[#11141B] px-6 py-10 text-center">
          <Newspaper className="h-6 w-6 text-slate-500" />
          <p className="mt-2 text-sm text-[#9BA3B0]">
            Chưa có tin tức nào được thu thập cho ngày này.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
          {filteredNews.map((item) => {
            const badgeStyle =
              SOURCE_BADGE_STYLES[item.source] ??
              "border-white/[0.12] bg-white/[0.05] text-slate-300";

            return (
              <article
                key={item.id}
                className="group flex flex-col justify-between rounded-xl border border-white/[0.08] bg-[#11141B] p-4 transition-colors hover:border-white/[0.16] hover:bg-[#151922]"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${badgeStyle}`}
                    >
                      {item.source}
                    </span>

                    <div className="flex items-center gap-1.5 font-mono text-[11px] text-slate-400">
                      <Clock className="h-3 w-3 text-slate-500" />
                      <span>{formatNewsTimeVN(item.published_at)}</span>
                      {item.within_24h && (
                        <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                          24h
                        </span>
                      )}
                    </div>
                  </div>

                  <h3 className="mt-3 text-[15px] leading-snug font-semibold text-[#F3F5F8] transition-colors group-hover:text-sky-300">
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="focus:outline-none"
                    >
                      {item.title}
                    </a>
                  </h3>

                  <p className="mt-2 line-clamp-3 text-xs leading-relaxed text-[#9BA3B0]">
                    {item.summary}
                  </p>
                </div>

                <div className="mt-4 flex items-center justify-between border-t border-white/[0.06] pt-3">
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-400 transition-colors hover:text-sky-300"
                  >
                    Đọc bài gốc
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
