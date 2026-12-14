"use client";

import {
  Award,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Globe,
  RotateCcw,
  Store,
} from "lucide-react";
import {
  CLOUDFLARE_PROTECTED_SHOPS,
  CLOUDFLARE_SEARCH_NOTE,
} from "@/lib/external-shops";
import { formatVND } from "@/lib/format";
import { BUILDER_CATEGORIES, type SingleShopComparison } from "@/lib/pc-builder";
import type { ComponentCategory, ShopOffer } from "@/lib/types";

interface SingleShopComparisonCardProps {
  comparison: SingleShopComparison;
  selectedShop: string | null;
  onSelectShop: (shopName: string | null) => void;
  onCopyShopQuote: (shopName: string) => void;
  copiedShop: string | null;
  selectedParts?: Array<{
    category: ComponentCategory;
    name: string;
    offers?: ShopOffer[];
  }>;
}

function formatDiffLabel(diff: number): {
  text: string;
  colorClass: string;
} {
  if (diff === 0) {
    return {
      text: "Bằng giá ghép lẻ",
      colorClass: "text-emerald-400",
    };
  }
  if (diff > 0) {
    return {
      text: `+${formatVND(diff)} so với ghép lẻ`,
      colorClass: "text-amber-300",
    };
  }
  return {
    text: `-${formatVND(Math.abs(diff))} so với ghép lẻ`,
    colorClass: "text-emerald-400",
  };
}

export function SingleShopComparisonCard({
  comparison,
  selectedShop,
  onSelectShop,
  onCopyShopQuote,
  copiedShop,
  selectedParts,
}: SingleShopComparisonCardProps) {
  const isSingleShopMode = selectedShop !== null;
  const activeShop = selectedShop
    ? (comparison.shops.find((s) => s.shopName === selectedShop) ?? null)
    : null;
  const highlightedSingleShop =
    activeShop ?? comparison.bestCompleteShop ?? comparison.shops[0] ?? null;

  function handleToggleSingleShopMode() {
    if (isSingleShopMode) {
      onSelectShop(null);
      return;
    }
    const target =
      comparison.bestCompleteShop?.shopName ??
      comparison.shops[0]?.shopName ??
      null;
    onSelectShop(target);
  }

  return (
    <section
      id="single-shop-comparison"
      aria-label="So sánh build trọn bộ tại 1 cửa hàng"
      className="rounded-xl border border-white/[0.08] bg-[#11141B] p-4 sm:p-5"
    >
      {/* Header & Single-Shop Mode Switch */}
      <div className="flex flex-col gap-3 border-b border-white/[0.06] pb-3.5 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-sky-500/30 bg-sky-500/10 text-sky-400">
            <Store className="h-3.5 w-3.5" />
          </span>
          <div>
            <h2 className="text-base font-semibold text-[#F3F5F8]">
              Build Trọn Bộ Tại 1 Cửa Hàng
            </h2>
            <p className="mt-0.5 text-xs text-[#9BA3B0]">
              Đối chiếu mua ghép lẻ rẻ nhất vs gom cả{" "}
              {BUILDER_CATEGORIES.length} món tại 1 shop (tiện lắp ráp &amp;
              bảo hành 1 nơi).
            </p>
          </div>
        </div>

        <button
          id="single-shop-mode-toggle"
          type="button"
          role="switch"
          aria-checked={isSingleShopMode}
          onClick={handleToggleSingleShopMode}
          className={`inline-flex shrink-0 items-center gap-2 self-start rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
            isSingleShopMode
              ? "border-sky-500/40 bg-sky-500/15 text-sky-200"
              : "border-white/[0.1] bg-[#0D1016] text-[#9BA3B0] hover:border-white/[0.2] hover:text-white"
          }`}
        >
          <span
            className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors ${
              isSingleShopMode ? "bg-sky-500" : "bg-white/[0.15]"
            }`}
          >
            <span
              className={`inline-block h-3 w-3 rounded-full bg-white transition-transform ${
                isSingleShopMode ? "translate-x-3.5" : "translate-x-0.5"
              }`}
            />
          </span>
          <span>Chỉ build tại 1 cửa hàng</span>
        </button>
      </div>

      {/* 2-Option Side-by-Side Comparison */}
      <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <button
          id="compare-option-multishop"
          type="button"
          onClick={() => onSelectShop(null)}
          className={`flex flex-col justify-between rounded-xl border p-3 text-left transition-colors ${
            !isSingleShopMode
              ? "border-emerald-500/45 bg-emerald-500/[0.08]"
              : "border-white/[0.08] bg-[#0D1016] hover:border-white/[0.18]"
          }`}
        >
          <div>
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] font-semibold text-emerald-300">
                1. Ghép Lẻ Tối Ưu
              </span>
              {!isSingleShopMode && (
                <span className="rounded border border-emerald-500/35 bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-200">
                  Đang xem
                </span>
              )}
            </div>
            <p className="mt-1.5 font-mono text-base font-bold text-[#F3F5F8] tabular-nums">
              {formatVND(comparison.multiShopTotalPrice)}
            </p>
          </div>
          <p className="mt-1.5 text-[11px] text-[#9BA3B0]">
            Gom giá thấp nhất từ {comparison.multiShopUniqueShopsCount} shop
          </p>
        </button>

        <button
          id="compare-option-singleshop"
          type="button"
          onClick={() => {
            if (highlightedSingleShop) {
              onSelectShop(highlightedSingleShop.shopName);
            }
          }}
          className={`flex flex-col justify-between rounded-xl border p-3 text-left transition-colors ${
            isSingleShopMode
              ? "border-sky-500/45 bg-sky-500/[0.08]"
              : "border-white/[0.08] bg-[#0D1016] hover:border-white/[0.18]"
          }`}
        >
          <div>
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] font-semibold text-sky-300">
                2. Trọn Bộ 1 Cửa Hàng
              </span>
              {isSingleShopMode && (
                <span className="rounded border border-sky-500/35 bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-sky-200">
                  Đang xem
                </span>
              )}
            </div>

            {highlightedSingleShop ? (
              <>
                <p className="mt-1.5 font-mono text-base font-bold text-[#F3F5F8] tabular-nums">
                  {formatVND(highlightedSingleShop.totalPrice)}
                </p>
                <p className="mt-1 text-[11px] font-medium text-slate-200">
                  {highlightedSingleShop.shopName} ·{" "}
                  <span
                    className={
                      highlightedSingleShop.isComplete
                        ? "text-emerald-300"
                        : "text-amber-300"
                    }
                  >
                    {highlightedSingleShop.availableCount}/
                    {highlightedSingleShop.totalRequired} món
                  </span>
                </p>
              </>
            ) : (
              <p className="mt-1.5 text-xs text-slate-400">
                Chưa có dữ liệu shop
              </p>
            )}
          </div>

          {highlightedSingleShop && (
            <p
              className={`mt-1 text-[11px] font-medium ${
                highlightedSingleShop.isComplete
                  ? formatDiffLabel(highlightedSingleShop.diffVsMultiShop)
                      .colorClass
                  : "text-amber-300"
              }`}
            >
              {highlightedSingleShop.isComplete
                ? formatDiffLabel(highlightedSingleShop.diffVsMultiShop).text
                : `Thiếu ${highlightedSingleShop.missingParts.length} món (tạm tính)`}
            </p>
          )}
        </button>
      </div>

      {/* 7-Shop Ranking Table */}
      <div className="mt-4 space-y-2">
        <div className="flex items-center justify-between text-[11px] text-[#9BA3B0]">
          <span className="font-semibold tracking-wide text-slate-300 uppercase">
            Xếp hạng {comparison.shops.length} cửa hàng
          </span>
          <span>
            Ưu tiên đủ {BUILDER_CATEGORIES.length}/{BUILDER_CATEGORIES.length}{" "}
            món &amp; rẻ nhất
          </span>
        </div>

        <div className="space-y-2">
          {comparison.shops.map((shop, idx) => {
            const isActive = selectedShop === shop.shopName;
            const isCopied = copiedShop === shop.shopName;
            const diffInfo = formatDiffLabel(shop.diffVsMultiShop);

            return (
              <div
                key={shop.shopName}
                data-shop-row={shop.shopName}
                className={`rounded-xl border p-3 transition-colors ${
                  isActive
                    ? "border-sky-500/45 bg-sky-500/[0.08]"
                    : shop.isCheapestComplete
                      ? "border-emerald-500/30 bg-[#0D1016]"
                      : "border-white/[0.08] bg-[#0D1016]"
                }`}
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-[11px] font-semibold text-slate-400">
                        #{idx + 1}
                      </span>
                      <span className="text-xs font-semibold text-[#F3F5F8]">
                        {shop.shopName}
                      </span>

                      {shop.isCheapestComplete && (
                        <span className="inline-flex items-center gap-1 rounded border border-emerald-500/35 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                          <Award className="h-2.5 w-2.5" />
                          Rẻ nhất trọn bộ
                        </span>
                      )}

                      {isActive && (
                        <span className="inline-flex items-center gap-1 rounded border border-sky-500/35 bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-sky-200">
                          <CheckCircle2 className="h-2.5 w-2.5" />
                          Đang áp dụng
                        </span>
                      )}

                      <span
                        className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                          shop.isComplete
                            ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-300"
                            : "border-amber-500/25 bg-amber-500/10 text-amber-300"
                        }`}
                      >
                        {shop.isComplete
                          ? `${shop.availableCount}/${shop.totalRequired} món sẵn hàng`
                          : `Có sẵn ${shop.availableCount}/${shop.totalRequired} món`}
                      </span>
                    </div>

                    {!shop.isComplete && shop.missingParts.length > 0 && (
                      <p className="text-[11px] leading-snug text-amber-200/80">
                        Thiếu:{" "}
                        {shop.missingParts
                          .map((m) => `[${m.category}] ${m.name}`)
                          .join(", ")}
                      </p>
                    )}
                  </div>

                  <div className="shrink-0 sm:text-right">
                    <p className="font-mono text-sm font-bold text-[#F3F5F8] tabular-nums">
                      {shop.availableCount > 0
                        ? formatVND(shop.totalPrice)
                        : "Hết hàng"}
                    </p>
                    {shop.isComplete ? (
                      <p className={`text-[11px] font-medium ${diffInfo.colorClass}`}>
                        {diffInfo.text}
                      </p>
                    ) : shop.availableCount > 0 ? (
                      <p className="text-[11px] text-slate-400">
                        Tạm tính {shop.availableCount}/{shop.totalRequired} món (
                        {shop.diffVsMultiShop >= 0 ? "+" : "-"}
                        {formatVND(Math.abs(shop.diffVsMultiShop))})
                      </p>
                    ) : null}
                  </div>
                </div>

                {/* Row Actions */}
                <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-2">
                  {!isActive ? (
                    <button
                      type="button"
                      onClick={() => onSelectShop(shop.shopName)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/35 bg-sky-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-sky-200 transition-colors hover:bg-sky-500/20"
                    >
                      <Store className="h-3 w-3" />
                      Áp dụng toàn bộ giá của shop này
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => onCopyShopQuote(shop.shopName)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/25"
                      >
                        {isCopied ? (
                          <>
                            <Check className="h-3 w-3" />
                            Đã sao chép báo giá gửi {shop.shopName}
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            Copy danh sách báo giá gửi {shop.shopName}
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => onSelectShop(null)}
                        className="inline-flex items-center gap-1 rounded-lg border border-white/[0.12] bg-[#11141B] px-2.5 py-1.5 text-[11px] font-medium text-[#9BA3B0] transition-colors hover:border-white/[0.25] hover:text-white"
                      >
                        <RotateCcw className="h-3 w-3" />
                        Quay lại ghép lẻ
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Direct Browser Search / Synced Local Status for Cloudflare-Protected Shops */}
      <div
        id="cloudflare-shops-quick-search"
        className="mt-4 rounded-xl border border-white/[0.08] bg-[#0D1016] p-3.5"
      >
        <div className="flex flex-col gap-1 border-b border-white/[0.06] pb-2.5">
          <div className="flex items-center gap-1.5">
            <Globe className="h-3.5 w-3.5 text-sky-400" />
            <h3 className="text-xs font-semibold text-[#F3F5F8]">
              Tra cứu &amp; Đồng bộ: Nguyễn Công PC &amp; HACOM
            </h3>
          </div>
          <p className="text-[11px] text-[#9BA3B0]">
            Hiển thị giá thật nếu đã đồng bộ từ <code className="text-slate-300">data/latest.json</code>, hoặc bấm từng linh kiện để mở thẳng trang tìm kiếm trên shop:
          </p>
        </div>

        <div className="mt-3 space-y-3">
          {CLOUDFLARE_PROTECTED_SHOPS.map((shop) => {
            const totalSelected = selectedParts?.length ?? 0;
            const syncedCount =
              selectedParts?.filter((part) =>
                part.offers?.some((offer) => offer.shop === shop.name),
              ).length ?? 0;

            return (
              <div key={shop.id} className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-200">
                    {shop.name}
                  </span>
                  {syncedCount > 0 && syncedCount === totalSelected ? (
                    <span className="rounded border border-emerald-500/25 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                      Đã đồng bộ giá thực tế ({syncedCount}/{totalSelected} món)
                    </span>
                  ) : syncedCount > 0 ? (
                    <span className="rounded border border-sky-500/25 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-medium text-sky-200">
                      Đã đồng bộ {syncedCount}/{totalSelected} · còn lại tra cứu
                    </span>
                  ) : (
                    <span className="rounded border border-white/[0.08] bg-white/[0.03] px-1.5 py-0.5 text-[10px] text-[#9BA3B0]">
                      {CLOUDFLARE_SEARCH_NOTE}
                    </span>
                  )}
                </div>

                {selectedParts && selectedParts.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {selectedParts.map((part) => {
                      const matchedOffer = part.offers?.find(
                        (offer) => offer.shop === shop.name,
                      );
                      if (matchedOffer) {
                        return (
                          <a
                            key={`${shop.id}-${part.category}`}
                            href={matchedOffer.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={matchedOffer.product_name}
                            className="inline-flex max-w-full items-center gap-1 rounded-md border border-emerald-500/25 bg-emerald-500/10 px-2 py-1 text-[11px] text-emerald-300 transition-colors hover:border-emerald-500/45"
                          >
                            <span className="font-mono text-[10px] font-semibold">
                              [{part.category}]
                            </span>
                            <span className="font-mono font-semibold tabular-nums">
                              {formatVND(matchedOffer.price)}
                            </span>
                            <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                          </a>
                        );
                      }

                      return (
                        <a
                          key={`${shop.id}-${part.category}`}
                          href={shop.buildSearchUrl(part.name)}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={`${shop.buttonLabel}: ${part.name} — ${CLOUDFLARE_SEARCH_NOTE}`}
                          className="inline-flex max-w-full items-center gap-1 rounded-md border border-white/[0.08] bg-[#11141B] px-2 py-1 text-[11px] text-[#9BA3B0] transition-colors hover:border-sky-500/35 hover:text-sky-200"
                        >
                          <span className="font-mono text-[10px] font-semibold text-slate-400">
                            [{part.category}]
                          </span>
                          <span className="max-w-[165px] truncate">
                            {part.name}
                          </span>
                          <ExternalLink className="h-2.5 w-2.5 shrink-0 text-sky-400" />
                        </a>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
