"use client";

import { Fragment, useMemo, useState } from "react";
import {
  ArrowUpDown,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Minus,
  Search,
  Store,
  TrendingDown,
  TrendingUp,
  X,
} from "lucide-react";
import {
  CLOUDFLARE_PROTECTED_SHOPS,
  CLOUDFLARE_SEARCH_NOTE,
} from "@/lib/external-shops";
import type { ComponentCategory, TrackedComponent } from "@/lib/types";
import { formatPriceDiff, formatVND } from "@/lib/format";

interface PriceTrackerBoardProps {
  components: TrackedComponent[];
}

const CATEGORIES: Array<"Tất cả" | ComponentCategory> = [
  "Tất cả",
  "CPU",
  "VGA",
  "Mainboard",
  "RAM",
  "SSD",
  "PSU",
  "Cooler",
  "Case",
  "Monitor",
];

type SortOption = "default" | "price-asc" | "price-desc" | "drop-desc";

const CATEGORY_BADGE_STYLES: Record<ComponentCategory, string> = {
  CPU: "bg-sky-500/10 text-sky-300 border-sky-500/20",
  Mainboard: "bg-amber-500/10 text-amber-300 border-amber-500/20",
  RAM: "bg-cyan-500/10 text-cyan-300 border-cyan-500/20",
  VGA: "bg-emerald-500/10 text-emerald-300 border-emerald-500/20",
  SSD: "bg-teal-500/10 text-teal-300 border-teal-500/20",
  PSU: "bg-slate-400/10 text-slate-300 border-slate-400/20",
  Cooler: "bg-orange-500/10 text-orange-300 border-orange-500/20",
  Case: "bg-blue-500/10 text-blue-300 border-blue-500/20",
  Monitor: "bg-violet-500/10 text-violet-300 border-violet-500/20",
};

function PriceDiffBadge({
  diff,
  diffPercent,
}: {
  diff: number | null;
  diffPercent: number | null;
}) {
  if (diff === null) {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 font-mono text-xs text-slate-400">
        Mới
      </span>
    );
  }

  if (diff < 0) {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 font-mono text-xs font-medium text-emerald-400 tabular-nums">
        <TrendingDown className="h-3 w-3 shrink-0" />
        {formatPriceDiff(diff)}
        {diffPercent !== null && (
          <span className="text-[11px] opacity-80">({diffPercent}%)</span>
        )}
      </span>
    );
  }

  if (diff > 0) {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-rose-500/25 bg-rose-500/10 px-2 py-0.5 font-mono text-xs font-medium text-rose-400 tabular-nums">
        <TrendingUp className="h-3 w-3 shrink-0" />
        {formatPriceDiff(diff)}
        {diffPercent !== null && (
          <span className="text-[11px] opacity-80">(+{diffPercent}%)</span>
        )}
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 font-mono text-xs text-slate-400 tabular-nums">
      <Minus className="h-3 w-3 shrink-0" />
      0 ₫
    </span>
  );
}

export function PriceTrackerBoard({ components }: PriceTrackerBoardProps) {
  const [selectedCategory, setSelectedCategory] = useState<
    "Tất cả" | ComponentCategory
  >("Tất cả");
  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState<SortOption>("default");
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { "Tất cả": components.length };
    for (const cat of CATEGORIES) {
      if (cat !== "Tất cả") {
        counts[cat] = components.filter((c) => c.category === cat).length;
      }
    }
    return counts;
  }, [components]);

  const filteredComponents = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = components.filter((comp) => {
      if (selectedCategory !== "Tất cả" && comp.category !== selectedCategory) {
        return false;
      }
      if (!q) return true;
      const haystack = [
        comp.name,
        comp.category,
        comp.spec_note,
        comp.cheapest_shop ?? "",
        comp.cheapest_product_name ?? "",
        ...comp.offers.map((o) => `${o.shop} ${o.product_name}`),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });

    if (sortBy === "default") return list;

    return [...list].sort((a, b) => {
      if (sortBy === "price-asc") {
        const pa = a.cheapest_price ?? Number.MAX_SAFE_INTEGER;
        const pb = b.cheapest_price ?? Number.MAX_SAFE_INTEGER;
        return pa - pb;
      }
      if (sortBy === "price-desc") {
        const pa = a.cheapest_price ?? -1;
        const pb = b.cheapest_price ?? -1;
        return pb - pa;
      }
      // drop-desc: most negative price_diff first
      const da = a.price_diff ?? Number.MAX_SAFE_INTEGER;
      const db = b.price_diff ?? Number.MAX_SAFE_INTEGER;
      return da - db;
    });
  }, [components, selectedCategory, query, sortBy]);

  function toggleExpand(id: string) {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  return (
    <section id="prices" className="scroll-mt-20 space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-[#F3F5F8] sm:text-xl">
            Bảng giá linh kiện PC hôm nay
          </h2>
          <p className="mt-0.5 text-sm text-[#9BA3B0]">
            Hiển thị mức giá thấp nhất mỗi mã. Bấm vào số shop để đối chiếu giá
            giữa các nhà bán lẻ.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative flex-1 sm:w-64 sm:flex-initial">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input
              id="component-search"
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setQuery("");
              }}
              placeholder="Tìm 7500F, 5060, DDR5..."
              aria-label="Tìm kiếm linh kiện PC"
              className="h-9 w-full rounded-lg border border-white/[0.1] bg-[#11141B] pr-8 pl-9 text-sm text-[#F3F5F8] placeholder:text-slate-500 outline-none transition-colors focus:border-emerald-500/60"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Xóa từ khóa tìm kiếm"
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:bg-white/[0.08] hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="relative">
            <ArrowUpDown className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <select
              id="component-sort"
              aria-label="Sắp xếp danh sách linh kiện"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              className="h-9 rounded-lg border border-white/[0.1] bg-[#11141B] pr-7 pl-8 text-xs font-medium text-[#F3F5F8] outline-none transition-colors hover:border-white/[0.2] focus:border-emerald-500/60 sm:text-sm"
            >
              <option value="default">Mặc định</option>
              <option value="price-asc">Giá thấp → cao</option>
              <option value="price-desc">Giá cao → thấp</option>
              <option value="drop-desc">Giảm giá nhiều nhất</option>
            </select>
          </div>
        </div>
      </div>

      {/* Category Filter Pills */}
      <div
        role="tablist"
        aria-label="Lọc theo danh mục linh kiện"
        className="flex flex-wrap items-center gap-1.5"
      >
        {CATEGORIES.map((cat) => {
          const isActive = selectedCategory === cat;
          const slug = cat === "Tất cả" ? "all" : cat.toLowerCase();
          return (
            <button
              key={cat}
              id={`filter-cat-${slug}`}
              role="tab"
              aria-selected={isActive}
              type="button"
              onClick={() => setSelectedCategory(cat)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors sm:text-sm ${
                isActive
                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                  : "border-white/[0.08] bg-[#11141B] text-[#9BA3B0] hover:border-white/[0.16] hover:text-[#F3F5F8]"
              }`}
            >
              <span>{cat}</span>
              <span
                className={`rounded px-1.5 py-0.5 font-mono text-[11px] tabular-nums ${
                  isActive
                    ? "bg-emerald-500/20 text-emerald-200"
                    : "bg-white/[0.05] text-slate-500"
                }`}
              >
                {categoryCounts[cat] ?? 0}
              </span>
            </button>
          );
        })}
      </div>

      {filteredComponents.length === 0 ? (
        <div className="rounded-xl border border-white/[0.08] bg-[#11141B] px-6 py-12 text-center">
          <p className="text-sm font-medium text-[#F3F5F8]">
            Không tìm thấy linh kiện phù hợp với bộ lọc hiện tại.
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Thử đổi danh mục hoặc xóa từ khóa tìm kiếm.
          </p>
          <button
            type="button"
            onClick={() => {
              setSelectedCategory("Tất cả");
              setQuery("");
            }}
            className="mt-4 inline-flex items-center rounded-lg border border-white/[0.12] bg-white/[0.04] px-3.5 py-1.5 text-xs font-medium text-[#F3F5F8] hover:bg-white/[0.08]"
          >
            Đặt lại bộ lọc
          </button>
        </div>
      ) : (
        <>
          {/* Desktop Table */}
          <div className="hidden overflow-hidden rounded-xl border border-white/[0.08] bg-[#11141B] md:block">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-white/[0.08] bg-[#151922] text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                    <th className="px-4 py-3">Linh kiện</th>
                    <th className="px-4 py-3 text-right">Giá thấp nhất</th>
                    <th className="px-4 py-3 text-right">So với hôm qua</th>
                    <th className="px-4 py-3">Shop rẻ nhất</th>
                    <th className="px-4 py-3 text-right">Mua ngay</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {filteredComponents.map((comp) => {
                    const isExpanded = Boolean(expandedIds[comp.id]);
                    const hasMultipleOffers = comp.offers.length > 0;
                    const syncedShopNames = new Set(
                      comp.offers.map((offer) => offer.shop),
                    );
                    const pendingExternalShops =
                      CLOUDFLARE_PROTECTED_SHOPS.filter(
                        (shop) => !syncedShopNames.has(shop.name),
                      );
                    const canExpandRow =
                      hasMultipleOffers || pendingExternalShops.length > 0;

                    return (
                      <Fragment key={comp.id}>
                        <tr className="group transition-colors hover:bg-[#171B24]">
                          <td className="px-4 py-3.5 align-middle">
                            <div className="flex items-start gap-2.5">
                              <span
                                className={`mt-0.5 inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                                  CATEGORY_BADGE_STYLES[comp.category]
                                }`}
                              >
                                {comp.category}
                              </span>
                              <div className="min-w-0">
                                <p className="text-sm font-semibold text-[#F3F5F8]">
                                  {comp.name}
                                </p>
                                {comp.cheapest_product_name ? (
                                  <p
                                    className="mt-0.5 max-w-md truncate text-xs text-[#9BA3B0]"
                                    title={comp.cheapest_product_name}
                                  >
                                    {comp.cheapest_product_name}
                                  </p>
                                ) : (
                                  <p className="mt-0.5 text-xs text-slate-500">
                                    {comp.spec_note}
                                  </p>
                                )}
                              </div>
                            </div>
                          </td>

                          <td className="px-4 py-3.5 text-right align-middle whitespace-nowrap">
                            <span
                              className={`font-mono text-sm font-semibold tabular-nums ${
                                comp.cheapest_price
                                  ? "text-[#F3F5F8]"
                                  : "text-slate-500"
                              }`}
                            >
                              {formatVND(comp.cheapest_price)}
                            </span>
                          </td>

                          <td className="px-4 py-3.5 text-right align-middle whitespace-nowrap">
                            <PriceDiffBadge
                              diff={comp.price_diff}
                              diffPercent={comp.price_diff_percent}
                            />
                          </td>

                          <td className="px-4 py-3.5 align-middle whitespace-nowrap">
                            {comp.cheapest_shop ? (
                              <div className="flex items-center gap-2">
                                <span className="text-sm font-medium text-[#F3F5F8]">
                                  {comp.cheapest_shop}
                                </span>
                                {hasMultipleOffers && (
                                  <button
                                    type="button"
                                    onClick={() => toggleExpand(comp.id)}
                                    aria-expanded={isExpanded}
                                    aria-label={`Xem giá tại ${comp.offers.length} shop cho ${comp.name}`}
                                    className="inline-flex items-center gap-1 rounded border border-white/[0.1] bg-white/[0.04] px-1.5 py-0.5 text-[11px] font-medium text-[#9BA3B0] transition-colors hover:border-white/[0.2] hover:text-white"
                                  >
                                    <span>{comp.offers.length} shop</span>
                                    {isExpanded ? (
                                      <ChevronUp className="h-3 w-3" />
                                    ) : (
                                      <ChevronDown className="h-3 w-3" />
                                    )}
                                  </button>
                                )}
                              </div>
                            ) : (
                              <div className="flex items-center gap-2">
                                <span className="text-xs text-slate-500">
                                  Tạm hết hàng
                                </span>
                                {pendingExternalShops.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => toggleExpand(comp.id)}
                                    aria-expanded={isExpanded}
                                    aria-label={`Tra cứu Nguyễn Công PC và HACOM cho ${comp.name}`}
                                    className="inline-flex items-center gap-1 rounded border border-sky-500/25 bg-sky-500/10 px-1.5 py-0.5 text-[11px] font-medium text-sky-200 transition-colors hover:border-sky-500/40"
                                  >
                                    <span>Tra cứu thêm</span>
                                    {isExpanded ? (
                                      <ChevronUp className="h-3 w-3" />
                                    ) : (
                                      <ChevronDown className="h-3 w-3" />
                                    )}
                                  </button>
                                )}
                              </div>
                            )}
                          </td>

                          <td className="px-4 py-3.5 text-right align-middle whitespace-nowrap">
                            {comp.cheapest_url ? (
                              <a
                                href={comp.cheapest_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-300 transition-colors hover:bg-emerald-500/20"
                              >
                                Mua ngay
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            ) : (
                              <span className="text-xs text-slate-600">—</span>
                            )}
                          </td>
                        </tr>

                        {isExpanded && canExpandRow && (
                          <tr className="bg-[#0D1016]">
                            <td colSpan={5} className="px-4 py-3">
                              <div className="rounded-lg border border-white/[0.06] bg-[#11141B] p-3">
                                {comp.offers.length > 0 && (
                                  <>
                                    <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-[#9BA3B0]">
                                      <Store className="h-3.5 w-3.5 text-slate-400" />
                                      So sánh giá theo từng shop (
                                      {comp.offers.length} kết quả khớp)
                                    </div>
                                    <div className="divide-y divide-white/[0.05]">
                                      {comp.offers.map((offer, idx) => {
                                        const gap =
                                          comp.cheapest_price !== null
                                            ? offer.price - comp.cheapest_price
                                            : 0;
                                        return (
                                          <div
                                            key={`${comp.id}-${offer.shop}`}
                                            className="flex items-center justify-between gap-4 py-2 first:pt-0 last:pb-0"
                                          >
                                            <div className="min-w-0 flex-1">
                                              <div className="flex items-center gap-2">
                                                <span className="text-xs font-semibold text-[#F3F5F8]">
                                                  {offer.shop}
                                                </span>
                                                {idx === 0 && (
                                                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                                                    Rẻ nhất
                                                  </span>
                                                )}
                                              </div>
                                              <p
                                                className="mt-0.5 truncate text-xs text-slate-400"
                                                title={offer.product_name}
                                              >
                                                {offer.product_name}
                                              </p>
                                            </div>

                                            <div className="flex shrink-0 items-center gap-4">
                                              <div className="text-right">
                                                <p className="font-mono text-xs font-semibold text-[#F3F5F8] tabular-nums">
                                                  {formatVND(offer.price)}
                                                </p>
                                                {gap > 0 && (
                                                  <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                                                    +{formatVND(gap)}
                                                  </p>
                                                )}
                                              </div>
                                              <a
                                                href={offer.url}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="inline-flex items-center gap-1 rounded border border-white/[0.1] bg-white/[0.04] px-2.5 py-1 text-xs text-[#F3F5F8] transition-colors hover:border-white/[0.2] hover:bg-white/[0.08]"
                                              >
                                                Mở shop
                                                <ExternalLink className="h-3 w-3" />
                                              </a>
                                            </div>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  </>
                                )}

                                {pendingExternalShops.length > 0 && (
                                  <div
                                    className={
                                      comp.offers.length > 0
                                        ? "mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5"
                                        : "flex flex-wrap items-center justify-between gap-2"
                                    }
                                  >
                                    <span className="text-[11px] text-[#9BA3B0]">
                                      Tra cứu thêm —{" "}
                                      <span className="text-slate-400">
                                        {CLOUDFLARE_SEARCH_NOTE}:
                                      </span>
                                    </span>
                                    <div className="flex flex-wrap items-center gap-2">
                                      {pendingExternalShops.map((shop) => (
                                        <a
                                          key={`${comp.id}-${shop.id}`}
                                          href={shop.buildSearchUrl(comp.name)}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          title={`${shop.buttonLabel} (${CLOUDFLARE_SEARCH_NOTE})`}
                                          className="inline-flex items-center gap-1 rounded border border-white/[0.1] bg-[#0D1016] px-2.5 py-1 text-[11px] font-medium text-sky-200 transition-colors hover:border-sky-500/40 hover:bg-sky-500/10"
                                        >
                                          <Search className="h-3 w-3 text-sky-400" />
                                          {shop.buttonLabel}
                                          <ExternalLink className="h-2.5 w-2.5" />
                                        </a>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Cards */}
          <div className="space-y-2.5 md:hidden">
            {filteredComponents.map((comp) => {
              const isExpanded = Boolean(expandedIds[comp.id]);
              const syncedShopNames = new Set(
                comp.offers.map((offer) => offer.shop),
              );
              const pendingExternalShops = CLOUDFLARE_PROTECTED_SHOPS.filter(
                (shop) => !syncedShopNames.has(shop.name),
              );
              const canExpandCard =
                comp.offers.length > 0 || pendingExternalShops.length > 0;

              return (
                <article
                  key={comp.id}
                  className="rounded-xl border border-white/[0.08] bg-[#11141B] p-4"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span
                        className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                          CATEGORY_BADGE_STYLES[comp.category]
                        }`}
                      >
                        {comp.category}
                      </span>
                      <h3 className="mt-1.5 text-sm font-semibold text-[#F3F5F8]">
                        {comp.name}
                      </h3>
                      <p className="mt-0.5 line-clamp-1 text-xs text-[#9BA3B0]">
                        {comp.cheapest_product_name || comp.spec_note}
                      </p>
                    </div>
                  </div>

                  <div className="mt-3 flex items-center justify-between gap-2 border-t border-white/[0.06] pt-3">
                    <div>
                      <p className="font-mono text-base font-semibold text-[#F3F5F8] tabular-nums">
                        {formatVND(comp.cheapest_price)}
                      </p>
                      <div className="mt-1 flex items-center gap-2">
                        <PriceDiffBadge
                          diff={comp.price_diff}
                          diffPercent={comp.price_diff_percent}
                        />
                        {comp.cheapest_shop ? (
                          <span className="text-xs text-[#9BA3B0]">
                            tại {comp.cheapest_shop}
                          </span>
                        ) : (
                          <span className="text-xs text-slate-500">
                            Tạm hết hàng
                          </span>
                        )}
                      </div>
                    </div>

                    {comp.cheapest_url && (
                      <a
                        href={comp.cheapest_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-300"
                      >
                        Mua ngay
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>

                  {canExpandCard && (
                    <div className="mt-2.5 border-t border-white/[0.06] pt-2">
                      <button
                        type="button"
                        onClick={() => toggleExpand(comp.id)}
                        className="flex w-full items-center justify-between text-xs font-medium text-[#9BA3B0]"
                      >
                        <span>
                          {comp.offers.length > 0
                            ? pendingExternalShops.length > 0
                              ? `So sánh ${comp.offers.length} shop + tra cứu thêm`
                              : `So sánh ${comp.offers.length} shop`
                            : "Tra cứu Nguyễn Công PC / HACOM"}
                        </span>
                        {isExpanded ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </button>

                      {isExpanded && (
                        <div className="mt-2 space-y-2">
                          {comp.offers.map((offer) => (
                            <div
                              key={`${comp.id}-m-${offer.shop}`}
                              className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-[#0D1016] px-3 py-2"
                            >
                              <div className="min-w-0">
                                <p className="text-xs font-medium text-[#F3F5F8]">
                                  {offer.shop}
                                </p>
                                <p className="truncate text-[11px] text-slate-400">
                                  {offer.product_name}
                                </p>
                              </div>
                              <a
                                href={offer.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex shrink-0 items-center gap-1 font-mono text-xs font-semibold text-emerald-300 tabular-nums"
                              >
                                {formatVND(offer.price)}
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            </div>
                          ))}

                          {pendingExternalShops.length > 0 && (
                            <div className="rounded-lg border border-white/[0.06] bg-[#0D1016] p-2.5">
                              <p className="text-[10px] text-slate-400">
                                {CLOUDFLARE_SEARCH_NOTE}:
                              </p>
                              <div className="mt-1.5 flex flex-wrap gap-1.5">
                                {pendingExternalShops.map((shop) => (
                                  <a
                                    key={`${comp.id}-m-${shop.id}`}
                                    href={shop.buildSearchUrl(comp.name)}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 rounded border border-white/[0.1] bg-[#11141B] px-2 py-1 text-[11px] font-medium text-sky-200"
                                  >
                                    <Search className="h-3 w-3 text-sky-400" />
                                    {shop.buttonLabel}
                                    <ExternalLink className="h-2.5 w-2.5" />
                                  </a>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
