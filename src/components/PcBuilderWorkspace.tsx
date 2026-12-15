"use client";

import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  Box,
  BrainCircuit,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Gamepad2,
  Gauge,
  Monitor,
  RotateCcw,
  Search,
  Store,
  Terminal,
  XCircle,
  Zap,
} from "lucide-react";
import { SingleShopComparisonCard } from "./SingleShopComparisonCard";
import { PcAdvisorChat } from "./PcAdvisorChat";
import { SmartAutoBuildPanel } from "./SmartAutoBuildPanel";
import {
  CLOUDFLARE_PROTECTED_SHOPS,
  CLOUDFLARE_SEARCH_NOTE,
} from "@/lib/external-shops";
import { recommendMonitorsForBuild } from "@/lib/auto-builder";
import { formatVND } from "@/lib/format";
import {
  BUILDER_CATEGORIES,
  PRESET_BUILDS,
  analyzeBuild,
  calculatePresetTotal,
  compareSingleShopBuilds,
  findLowestShopOffer,
  generateQuoteText,
  resolveSelection,
  type BuildSelection,
} from "@/lib/pc-builder";
import type { BuilderCategory, TrackedComponent } from "@/lib/types";

interface PcBuilderWorkspaceProps {
  components: TrackedComponent[];
  snapshotDate: string;
  shopNames?: string[];
}

const CATEGORY_LABELS: Record<BuilderCategory, string> = {
  CPU: "Vi xử lý (CPU)",
  Mainboard: "Bo mạch chủ (Mainboard)",
  RAM: "Bộ nhớ (RAM)",
  VGA: "Card đồ họa (VGA)",
  SSD: "Ổ cứng SSD NVMe",
  PSU: "Nguồn máy tính (PSU)",
  Cooler: "Tản nhiệt CPU (Khí / AIO)",
  Case: "Vỏ máy tính (Case)",
};

function ScoreBar({
  score,
  barColor,
}: {
  score: number;
  barColor: string;
}) {
  const clamped = Math.max(5, Math.min(100, score));
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-white/[0.07]">
      <div
        className={`h-full rounded-full transition-all duration-300 ${barColor}`}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}

async function copyTextToClipboard(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand("copy");
    document.body.removeChild(textarea);
  }
}

export function PcBuilderWorkspace({
  components,
  snapshotDate,
  shopNames,
}: PcBuilderWorkspaceProps) {
  const searchParams = useSearchParams();
  const initialPresetId = searchParams.get("preset");

  const initialPreset = useMemo(() => {
    return (
      PRESET_BUILDS.find((p) => p.id === initialPresetId) ?? PRESET_BUILDS[1]
    );
  }, [initialPresetId]);

  const [activePresetId, setActivePresetId] = useState<string | "custom">(
    initialPreset.id
  );
  const [selection, setSelection] = useState<BuildSelection>(
    initialPreset.parts
  );
  const [selectedShop, setSelectedShop] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copiedShop, setCopiedShop] = useState<string | null>(null);
  const [includeMonitor, setIncludeMonitor] = useState(false);
  const [selectedMonitorId, setSelectedMonitorId] = useState("");

  const componentsByCategory = useMemo(() => {
    const grouped: Record<BuilderCategory, TrackedComponent[]> = {
      CPU: [],
      Mainboard: [],
      RAM: [],
      VGA: [],
      SSD: [],
      PSU: [],
      Cooler: [],
      Case: [],
    };
    for (const c of components) {
      if (c.category !== "Monitor") {
        grouped[c.category]?.push(c);
      }
    }
    return grouped;
  }, [components]);

  const monitors = useMemo(
    () =>
      components.filter(
        (c) =>
          c.category === "Monitor" &&
          c.cheapest_price !== null &&
          c.cheapest_price > 0
      ),
    [components]
  );

  const resolvedParts = useMemo(
    () => resolveSelection(selection, components),
    [selection, components]
  );

  const analysis = useMemo(
    () => analyzeBuild(selection, components),
    [selection, components]
  );

  const defaultRecommendedMonitor = useMemo(() => {
    const rec = recommendMonitorsForBuild(
      {
        vgaComp: resolvedParts.VGA,
        pcBuildPrice: analysis.totalPrice,
        workload: "balanced",
        limit: 1,
      },
      components
    );
    return rec[0]?.monitor ?? monitors[0] ?? null;
  }, [resolvedParts.VGA, analysis.totalPrice, components, monitors]);

  const activeMonitor = useMemo(() => {
    if (selectedMonitorId) {
      const found = monitors.find((m) => m.id === selectedMonitorId);
      if (found) return found;
    }
    return defaultRecommendedMonitor;
  }, [selectedMonitorId, monitors, defaultRecommendedMonitor]);

  const singleShopComparison = useMemo(
    () => compareSingleShopBuilds(selection, components, shopNames),
    [selection, components, shopNames]
  );

  const activeShopSummary = useMemo(() => {
    if (!selectedShop) return null;
    return (
      singleShopComparison.shops.find((s) => s.shopName === selectedShop) ??
      null
    );
  }, [selectedShop, singleShopComparison]);

  function selectPreset(presetId: string) {
    const found = PRESET_BUILDS.find((p) => p.id === presetId);
    if (!found) return;
    setActivePresetId(found.id);
    setSelection({ ...found.parts });
  }

  function handlePartChange(category: BuilderCategory, partId: string) {
    setActivePresetId("custom");
    setSelection((prev) => ({ ...prev, [category]: partId }));
  }

  function handleApplyAutoBuild(
    nextSelection: BuildSelection,
    monitorOption?: { monitorId?: string; includeMonitor?: boolean }
  ) {
    setActivePresetId("custom");
    setSelection({ ...nextSelection });
    if (monitorOption?.monitorId) {
      setSelectedMonitorId(monitorOption.monitorId);
    }
    if (typeof monitorOption?.includeMonitor === "boolean") {
      setIncludeMonitor(monitorOption.includeMonitor);
    }
  }

  async function handleCopyQuote() {
    const text = generateQuoteText(
      selection,
      components,
      analysis,
      snapshotDate,
      activeShopSummary,
      includeMonitor ? activeMonitor : null
    );
    await copyTextToClipboard(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2200);
  }

  async function handleCopyShopQuote(shopName: string) {
    const targetShop =
      singleShopComparison.shops.find((s) => s.shopName === shopName) ?? null;
    const text = generateQuoteText(
      selection,
      components,
      analysis,
      snapshotDate,
      targetShop,
      includeMonitor ? activeMonitor : null
    );
    await copyTextToClipboard(text);
    setCopiedShop(shopName);
    setTimeout(() => {
      setCopiedShop((current) => (current === shopName ? null : current));
    }, 2200);
  }

  function handleDownloadQuote() {
    const text = generateQuoteText(
      selection,
      components,
      analysis,
      snapshotDate,
      activeShopSummary,
      includeMonitor ? activeMonitor : null
    );
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const shopSlug = activeShopSummary
      ? `-${activeShopSummary.shopName
          .toLowerCase()
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/(^-|-$)/g, "")}`
      : "";
    a.download = `pc-build${shopSlug}-${snapshotDate}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-8">
      <PcAdvisorChat
        onApplyBuild={handleApplyAutoBuild}
        includeMonitor={includeMonitor}
        selectedMonitorId={activeMonitor?.id ?? null}
        onToggleIncludeMonitor={(monitorId, include) => {
          setSelectedMonitorId(monitorId);
          setIncludeMonitor(include);
        }}
      />

      {/* 0. Smart Budget & Priority Auto-Build */}
      <SmartAutoBuildPanel
        components={components}
        onApplyBuild={handleApplyAutoBuild}
        shopCount={shopNames?.length}
      />

      {/* 1. Preset Builds Strip */}
      <section aria-label="Cấu hình gợi ý theo ngân sách" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold tracking-wide text-[#9BA3B0] uppercase">
            Cấu hình gợi ý theo phân khúc (giá rẻ nhất hôm nay)
          </h2>
          {activePresetId === "custom" && (
            <button
              type="button"
              onClick={() => selectPreset(PRESET_BUILDS[1].id)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#11141B] px-2.5 py-1 text-xs font-medium text-[#9BA3B0] transition-colors hover:border-white/[0.2] hover:text-white"
            >
              <RotateCcw className="h-3 w-3" />
              Đặt lại cấu hình mẫu
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          {PRESET_BUILDS.map((preset) => {
            const isSelected = activePresetId === preset.id;
            const { totalPrice } = calculatePresetTotal(preset, components);

            return (
              <button
                key={preset.id}
                id={`preset-${preset.id}`}
                type="button"
                onClick={() => selectPreset(preset.id)}
                className={`flex flex-col justify-between rounded-xl border p-3.5 text-left transition-colors ${
                  isSelected
                    ? "border-emerald-500/45 bg-emerald-500/[0.08]"
                    : "border-white/[0.08] bg-[#11141B] hover:border-white/[0.18] hover:bg-[#151922]"
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                        isSelected
                          ? "border-emerald-500/35 bg-emerald-500/20 text-emerald-200"
                          : "border-white/[0.1] bg-white/[0.04] text-slate-300"
                      }`}
                    >
                      {preset.budgetBadge}
                    </span>
                    {isSelected && (
                      <span className="text-[10px] font-semibold text-emerald-300">
                        Đang chọn
                      </span>
                    )}
                  </div>
                  <p className="mt-2 text-sm font-semibold text-[#F3F5F8]">
                    {preset.name}
                  </p>
                  <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-[#9BA3B0]">
                    {preset.tagline}
                  </p>
                </div>

                <div className="mt-3 border-t border-white/[0.06] pt-2">
                  <p className="font-mono text-sm font-semibold text-emerald-400 tabular-nums">
                    {formatVND(totalPrice)}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* 2. Main 2-Column Builder & Analyzer */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Column: Component Pickers, Quote Summary & Single-Shop Comparison */}
        <section
          aria-label="Tùy chỉnh linh kiện"
          className="space-y-4 lg:col-span-5"
        >
          <div className="rounded-xl border border-white/[0.08] bg-[#11141B] p-4 sm:p-5">
            <div className="mb-4 border-b border-white/[0.06] pb-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-[#F3F5F8]">
                    Tùy chỉnh từng linh kiện
                  </h2>
                  <p className="mt-0.5 text-xs text-[#9BA3B0]">
                    {activeShopSummary ? (
                      <>
                        Đang xem bảng giá &amp; link mua tại{" "}
                        <span className="font-semibold text-sky-300">
                          {activeShopSummary.shopName}
                        </span>
                      </>
                    ) : (
                      <>
                        Tự động chọn mức giá thấp nhất từ{" "}
                        {shopNames?.length ?? 7} shop VN trong{" "}
                        <code className="font-mono text-[11px] text-slate-300">
                          data/latest.json
                        </code>
                      </>
                    )}
                  </p>
                </div>

                {activeShopSummary && (
                  <button
                    type="button"
                    onClick={() => setSelectedShop(null)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-sky-500/35 bg-sky-500/10 px-2 py-1 text-[11px] font-medium text-sky-200 transition-colors hover:bg-sky-500/20"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Về ghép lẻ
                  </button>
                )}
              </div>

              {activeShopSummary && (
                <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-sky-500/25 bg-sky-500/[0.08] px-3 py-2 text-[11px] text-sky-100">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <Store className="h-3.5 w-3.5 text-sky-400" />
                    Chế độ 1 cửa hàng: {activeShopSummary.shopName}
                  </span>
                  <span
                    className={`font-mono font-semibold ${
                      activeShopSummary.isComplete
                        ? "text-emerald-300"
                        : "text-amber-300"
                    }`}
                  >
                    {activeShopSummary.availableCount}/
                    {activeShopSummary.totalRequired} món sẵn hàng
                  </span>
                </div>
              )}
            </div>

            <div className="space-y-4">
              {BUILDER_CATEGORIES.map((category) => {
                const options = componentsByCategory[category];
                const picked = resolvedParts[category];
                const shopQuote = activeShopSummary
                  ? activeShopSummary.parts[category]
                  : null;
                const selectId = `builder-select-${category.toLowerCase()}`;

                return (
                  <div
                    key={category}
                    className="rounded-lg border border-white/[0.06] bg-[#0D1016] p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor={selectId}
                        className="text-xs font-semibold tracking-wide text-slate-300 uppercase"
                      >
                        {CATEGORY_LABELS[category]}
                      </label>
                      {activeShopSummary ? (
                        <span
                          className={`font-mono text-xs font-semibold tabular-nums ${
                            shopQuote?.offer
                              ? "text-sky-300"
                              : "text-rose-300"
                          }`}
                        >
                          {shopQuote?.offer
                            ? formatVND(shopQuote.offer.price)
                            : "Hết tại shop"}
                        </span>
                      ) : (
                        <span className="font-mono text-xs font-semibold text-emerald-400 tabular-nums">
                          {picked ? formatVND(picked.cheapest_price) : "—"}
                        </span>
                      )}
                    </div>

                    <select
                      id={selectId}
                      value={picked?.id ?? ""}
                      onChange={(e) =>
                        handlePartChange(category, e.target.value)
                      }
                      className={`mt-2 h-9 w-full rounded-lg border border-white/[0.1] bg-[#11141B] px-2.5 text-xs font-medium text-[#F3F5F8] outline-none transition-colors hover:border-white/[0.2] sm:text-sm ${
                        activeShopSummary
                          ? "focus:border-sky-500/60"
                          : "focus:border-emerald-500/60"
                      }`}
                    >
                      {options.map((opt) => {
                        const optPrice = activeShopSummary
                          ? findLowestShopOffer(opt, activeShopSummary.shopName)
                              ?.price ?? null
                          : opt.cheapest_price;
                        return (
                          <option key={opt.id} value={opt.id}>
                            {opt.name} —{" "}
                            {optPrice
                              ? formatVND(optPrice)
                              : activeShopSummary
                                ? "Hết tại shop"
                                : "Hết hàng"}
                          </option>
                        );
                      })}
                    </select>

                    {picked && activeShopSummary && (
                      <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
                        {shopQuote?.offer ? (
                          <>
                            <div className="min-w-0 flex-1">
                              <p
                                className="truncate text-slate-300"
                                title={shopQuote.offer.product_name}
                              >
                                {shopQuote.offer.product_name}
                              </p>
                              <p className="mt-0.5 text-slate-500">
                                Giá tại{" "}
                                <span className="font-medium text-sky-300">
                                  {activeShopSummary.shopName}
                                </span>
                                {shopQuote.diffFromCheapest !== null &&
                                  (shopQuote.diffFromCheapest === 0 ? (
                                    <span className="text-emerald-400">
                                      {" "}
                                      · Rẻ nhất thị trường
                                    </span>
                                  ) : shopQuote.diffFromCheapest > 0 ? (
                                    <span className="text-amber-300">
                                      {" "}
                                      (+{formatVND(shopQuote.diffFromCheapest)}{" "}
                                      vs rẻ nhất)
                                    </span>
                                  ) : null)}
                              </p>
                            </div>

                            <a
                              href={shopQuote.offer.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex shrink-0 items-center gap-1 rounded border border-sky-500/30 bg-sky-500/10 px-2 py-1 text-[11px] font-medium text-sky-200 transition-colors hover:bg-sky-500/20"
                            >
                              Mở {activeShopSummary.shopName}
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          </>
                        ) : (
                          <>
                            <div className="min-w-0 flex-1">
                              <p className="font-medium text-rose-300">
                                Hết hàng tại {activeShopSummary.shopName}
                              </p>
                              {picked.cheapest_shop && (
                                <p className="mt-0.5 truncate text-slate-500">
                                  Nơi khác rẻ nhất:{" "}
                                  {formatVND(picked.cheapest_price)} (
                                  {picked.cheapest_shop})
                                </p>
                              )}
                            </div>

                            {picked.cheapest_url && (
                              <a
                                href={picked.cheapest_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex shrink-0 items-center gap-1 rounded border border-white/[0.1] bg-white/[0.04] px-2 py-1 text-[11px] font-medium text-slate-300 transition-colors hover:border-white/[0.2] hover:text-white"
                              >
                                Xem nơi rẻ nhất
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            )}
                          </>
                        )}
                      </div>
                    )}

                    {picked && !activeShopSummary && (
                      <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
                        <div className="min-w-0 flex-1">
                          <p
                            className="truncate text-slate-400"
                            title={
                              picked.cheapest_product_name ?? picked.spec_note
                            }
                          >
                            {picked.cheapest_product_name ?? picked.spec_note}
                          </p>
                          {picked.cheapest_shop && (
                            <p className="mt-0.5 text-slate-500">
                              Rẻ nhất tại{" "}
                              <span className="font-medium text-slate-300">
                                {picked.cheapest_shop}
                              </span>{" "}
                              ({picked.offers.length} shop)
                            </p>
                          )}
                        </div>

                        {picked.cheapest_url && (
                          <a
                            href={picked.cheapest_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex shrink-0 items-center gap-1 rounded border border-white/[0.1] bg-white/[0.04] px-2 py-1 text-[11px] font-medium text-emerald-300 transition-colors hover:border-emerald-500/35 hover:bg-emerald-500/10"
                          >
                            Mở shop
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>
                    )}

                    {picked && (() => {
                      const syncedCfOffers = CLOUDFLARE_PROTECTED_SHOPS.map((shop) => {
                        const match = picked.offers.find(
                          (offer) => offer.shop === shop.name,
                        );
                        return match ? { shop, offer: match } : null;
                      }).filter(
                        (
                          entry,
                        ): entry is {
                          shop: (typeof CLOUDFLARE_PROTECTED_SHOPS)[number];
                          offer: (typeof picked.offers)[number];
                        } => entry !== null,
                      );
                      const pendingCfShops = CLOUDFLARE_PROTECTED_SHOPS.filter(
                        (shop) =>
                          !picked.offers.some((offer) => offer.shop === shop.name),
                      );
                      return (
                        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-1.5 border-t border-white/[0.06] pt-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {syncedCfOffers.map(({ shop, offer }) => (
                              <a
                                key={`${category}-${shop.id}-synced`}
                                href={offer.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                title={offer.product_name}
                                className="inline-flex items-center gap-1 rounded border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300 transition-colors hover:border-emerald-500/45"
                              >
                                <span>{shop.name}:</span>
                                <span className="font-mono font-semibold tabular-nums">
                                  {formatVND(offer.price)}
                                </span>
                                <ExternalLink className="h-2.5 w-2.5" />
                              </a>
                            ))}
                            {pendingCfShops.map((shop) => (
                              <a
                                key={`${category}-${shop.id}`}
                                href={shop.buildSearchUrl(picked.name)}
                                target="_blank"
                                rel="noopener noreferrer"
                                title={`${shop.buttonLabel}: ${picked.name} — ${CLOUDFLARE_SEARCH_NOTE}`}
                                className="inline-flex items-center gap-1 rounded border border-white/[0.08] bg-[#11141B] px-2 py-0.5 text-[10px] font-medium text-[#9BA3B0] transition-colors hover:border-sky-500/35 hover:text-sky-200"
                              >
                                <Search className="h-2.5 w-2.5 text-sky-400" />
                                {shop.buttonLabel}
                                <ExternalLink className="h-2.5 w-2.5" />
                              </a>
                            ))}
                          </div>
                          <span className="text-[10px] text-slate-500">
                            {pendingCfShops.length > 0
                              ? CLOUDFLARE_SEARCH_NOTE
                              : "Đã đồng bộ giá local"}
                          </span>
                        </div>
                      );
                    })()}
                  </div>
                );
              })}
            </div>

            {/* Optional Monitor Pairing Box */}
            {monitors.length > 0 && (
              <div className="mt-4 rounded-xl border border-sky-500/25 bg-sky-500/[0.05] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="builder-include-monitor"
                    className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-sky-200"
                  >
                    <input
                      id="builder-include-monitor"
                      type="checkbox"
                      checked={includeMonitor}
                      onChange={(ev) => {
                        const checked = ev.target.checked;
                        if (checked && !selectedMonitorId && activeMonitor) {
                          setSelectedMonitorId(activeMonitor.id);
                        }
                        setIncludeMonitor(checked);
                      }}
                      className="h-4 w-4 rounded border-white/20 bg-[#11141B] accent-sky-400"
                    />
                    <Monitor className="h-3.5 w-3.5 text-sky-400" />
                    Kèm màn hình đề xuất
                  </label>
                  {activeMonitor?.cheapest_price && (
                    <span className="font-mono text-xs font-semibold text-sky-300">
                      {formatVND(activeMonitor.cheapest_price)}
                      {activeMonitor.cheapest_shop
                        ? ` · ${activeMonitor.cheapest_shop}`
                        : ""}
                    </span>
                  )}
                </div>

                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Chọn màn hình đề xuất"
                    value={activeMonitor?.id ?? ""}
                    onChange={(ev) => setSelectedMonitorId(ev.target.value)}
                    className="min-w-0 flex-1 rounded-lg border border-white/[0.1] bg-[#0A0C10] px-2.5 py-1.5 text-xs text-[#F3F5F8] outline-none focus:border-sky-400/50"
                  >
                    {monitors.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} — {formatVND(m.cheapest_price ?? 0)}
                      </option>
                    ))}
                  </select>
                  {activeMonitor &&
                    (activeMonitor.cheapest_url ??
                      activeMonitor.offers[0]?.url) && (
                      <a
                        href={
                          activeMonitor.cheapest_url ??
                          activeMonitor.offers[0]?.url ??
                          "#"
                        }
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-sky-400/35 bg-sky-500/10 px-2.5 py-1.5 text-xs font-medium text-sky-300 hover:bg-sky-500/20"
                      >
                        Mở shop rẻ nhất
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                </div>

                {activeMonitor && (
                  <p className="mt-1.5 text-[11px] text-[#9BA3B0]">
                    {activeMonitor.spec_note}
                  </p>
                )}
              </div>
            )}

            {/* Total Quote Summary */}
            {(() => {
              const monitorAddon =
                includeMonitor && activeMonitor?.cheapest_price
                  ? activeMonitor.cheapest_price
                  : 0;
              const baseTotal = activeShopSummary
                ? activeShopSummary.totalPrice
                : analysis.totalPrice;
              const displayTotal = baseTotal + monitorAddon;

              return (
                <div
                  className={`mt-5 rounded-xl border p-4 transition-colors ${
                    activeShopSummary
                      ? "border-sky-500/30 bg-sky-500/[0.07]"
                      : "border-emerald-500/25 bg-emerald-500/[0.06]"
                  }`}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span
                      className={`text-xs font-medium ${
                        activeShopSummary ? "text-sky-200" : "text-emerald-200/90"
                      }`}
                    >
                      {activeShopSummary
                        ? activeShopSummary.isComplete
                          ? `Tổng trọn bộ tại ${activeShopSummary.shopName} (${activeShopSummary.availableCount}/${activeShopSummary.totalRequired} món${monitorAddon > 0 ? " + Màn" : ""})`
                          : `Tạm tính tại ${activeShopSummary.shopName} (${activeShopSummary.availableCount}/${activeShopSummary.totalRequired} món${monitorAddon > 0 ? " + Màn" : ""})`
                        : monitorAddon > 0
                          ? `Tổng ${BUILDER_CATEGORIES.length} linh kiện + Màn hình`
                          : `Tổng ${BUILDER_CATEGORIES.length} linh kiện trọn bộ (Ghép lẻ rẻ nhất)`}
                    </span>
                    <span
                      id="builder-total-price"
                      className={`font-mono text-xl font-bold tabular-nums sm:text-2xl ${
                        activeShopSummary ? "text-sky-300" : "text-emerald-300"
                      }`}
                    >
                      {formatVND(displayTotal)}
                    </span>
                  </div>

                  {monitorAddon > 0 && activeMonitor && (
                    <p className="mt-1 text-[11px] text-sky-200/90">
                      Gồm thùng PC {formatVND(baseTotal)} + Màn hình{" "}
                      {activeMonitor.name} ({formatVND(monitorAddon)} tại{" "}
                      {activeMonitor.cheapest_shop ?? "shop rẻ nhất"})
                    </p>
                  )}

                  {activeShopSummary && (
                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span
                        className={
                          activeShopSummary.isComplete
                            ? activeShopSummary.diffVsMultiShop > 0
                              ? "text-amber-300"
                              : "text-emerald-300"
                            : "text-amber-300"
                        }
                      >
                        {activeShopSummary.isComplete
                          ? activeShopSummary.diffVsMultiShop > 0
                            ? `Cao hơn ghép lẻ +${formatVND(activeShopSummary.diffVsMultiShop)}`
                            : activeShopSummary.diffVsMultiShop === 0
                              ? "Bằng giá mua ghép lẻ rẻ nhất"
                              : `Rẻ hơn ghép lẻ ${formatVND(Math.abs(activeShopSummary.diffVsMultiShop))}`
                          : `Thiếu ${activeShopSummary.missingParts.length} món chưa có giá tại shop`}
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedShop(null)}
                        className="font-medium text-emerald-300 underline-offset-2 hover:underline"
                      >
                        So sánh ghép lẻ ({formatVND(analysis.totalPrice + monitorAddon)})
                      </button>
                    </div>
                  )}

                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                    <span className="inline-flex items-center gap-1">
                      <Zap className="h-3.5 w-3.5 text-amber-400" />
                      Ước tính ~{analysis.estimatedWatts}W · PSU{" "}
                      {analysis.selectedPsuWatts}W (Khuyên dùng ≥
                      {analysis.recommendedPsuWatts}W)
                    </span>
                  </div>

                  <p className="mt-2 text-[11px] text-slate-400">
                    {monitorAddon > 0 && activeMonitor
                      ? `* Đã bao gồm Tản nhiệt CPU, Vỏ Case & Màn hình ${activeMonitor.name} (chưa gồm chuột, bàn phím).`
                      : "* Đã bao gồm Tản nhiệt CPU & Vỏ Case (chưa gồm màn hình, chuột, bàn phím)."}
                  </p>

                  <div className="mt-3.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <button
                      id="builder-copy-quote"
                      type="button"
                      onClick={handleCopyQuote}
                      className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                        activeShopSummary
                          ? "border-sky-500/40 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25"
                          : "border-emerald-500/35 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25"
                      }`}
                    >
                      {copied ? (
                        <>
                          <Check className="h-3.5 w-3.5" />
                          Đã sao chép
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span className="truncate">
                            {activeShopSummary
                              ? `Copy báo giá gửi ${activeShopSummary.shopName}`
                              : "Copy báo giá"}
                          </span>
                        </>
                      )}
                    </button>

                    <button
                      id="builder-download-quote"
                      type="button"
                      onClick={handleDownloadQuote}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#11141B] px-3 py-2 text-xs font-semibold text-[#F3F5F8] transition-colors hover:border-white/[0.25] hover:bg-white/[0.06]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Xuất file .txt
                    </button>
                  </div>
                </div>
              );
            })()}
          </div>

          {/* Single-Shop Full Build Pricing Comparison Card */}
          <SingleShopComparisonCard
            comparison={singleShopComparison}
            selectedShop={selectedShop}
            onSelectShop={setSelectedShop}
            onCopyShopQuote={handleCopyShopQuote}
            copiedShop={copiedShop}
            selectedParts={BUILDER_CATEGORIES.map((category) => ({
              category,
              name: resolvedParts[category]?.name ?? category,
              offers: resolvedParts[category]?.offers ?? [],
            }))}
          />
        </section>

        {/* Right Column: Compatibility & Performance Workload Analyzer */}
        <section
          aria-label="Phân tích tương thích và hiệu năng thực tế"
          className="space-y-4 lg:col-span-7"
        >
          {/* Compatibility & Bottleneck Panel */}
          <div className="rounded-xl border border-white/[0.08] bg-[#11141B] p-4 sm:p-5">
            <div className="flex flex-col gap-2 border-b border-white/[0.06] pb-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2">
                <Gauge className="h-4 w-4 text-emerald-400" />
                <h2 className="text-base font-semibold text-[#F3F5F8]">
                  Kiểm tra tương thích &amp; Điểm nghẽn (Bottleneck)
                </h2>
              </div>
              <span
                className={`inline-flex items-center self-start rounded-md border px-2 py-0.5 text-[11px] font-medium sm:self-auto ${
                  analysis.bottleneckSummary.status === "balanced"
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                    : "border-amber-500/30 bg-amber-500/10 text-amber-300"
                }`}
              >
                {analysis.bottleneckSummary.title}
              </span>
            </div>

            <p className="mt-3 text-xs leading-relaxed text-[#9BA3B0]">
              {analysis.bottleneckSummary.detail}
            </p>

            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {analysis.compatibility.map((issue, idx) => (
                <div
                  key={`${issue.title}-${idx}`}
                  className={`rounded-lg border p-2.5 text-xs ${
                    issue.level === "error"
                      ? "border-rose-500/30 bg-rose-500/[0.07] text-rose-200"
                      : issue.level === "warning"
                        ? "border-amber-500/30 bg-amber-500/[0.07] text-amber-200"
                        : "border-white/[0.07] bg-[#0D1016] text-slate-200"
                  }`}
                >
                  <div className="flex items-start gap-1.5 font-semibold">
                    {issue.level === "error" ? (
                      <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                    ) : issue.level === "warning" ? (
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                    ) : (
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                    )}
                    <span>{issue.title}</span>
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-[#9BA3B0]">
                    {issue.detail}
                  </p>
                </div>
              ))}
            </div>
          </div>

          {/* 4 Workload Cards */}
          {/* Card 1: Gaming FPS */}
          <article className="rounded-xl border border-white/[0.08] bg-[#11141B] p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-500/25 bg-emerald-500/10 text-emerald-400">
                  <Gamepad2 className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-sm font-semibold text-[#F3F5F8] sm:text-base">
                    1. Chơi Game (Gaming FPS ước tính)
                  </h3>
                  <p className="text-xs text-[#9BA3B0]">
                    {analysis.gaming.tier} · {analysis.gaming.recommendedResolution}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span className="rounded border border-white/[0.1] bg-white/[0.04] px-2 py-0.5 text-[11px] text-slate-300">
                  {analysis.gaming.upscaler}
                </span>
                <span className="font-mono text-sm font-bold text-emerald-400 tabular-nums">
                  {analysis.gaming.score}/100
                </span>
              </div>
            </div>

            <div className="mt-3">
              <ScoreBar
                score={analysis.gaming.score}
                barColor="bg-emerald-500"
              />
              <p className="mt-2 text-xs text-[#9BA3B0]">
                {analysis.gaming.verdict}
              </p>
            </div>

            <div className="mt-3 divide-y divide-white/[0.06] rounded-lg border border-white/[0.06] bg-[#0D1016]">
              {analysis.gaming.games.map((g) => (
                <div
                  key={g.title}
                  className="flex flex-col justify-between gap-1 px-3 py-2.5 sm:flex-row sm:items-center"
                >
                  <div>
                    <p className="text-xs font-semibold text-[#F3F5F8]">
                      {g.title}
                    </p>
                    <p className="text-[11px] text-slate-400">{g.setting}</p>
                  </div>
                  <span className="self-start rounded border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 font-mono text-xs font-semibold text-emerald-300 tabular-nums sm:self-auto">
                    {g.estimatedFps}
                  </span>
                </div>
              ))}
            </div>
          </article>

          {/* Card 2: Blender 3D & Render */}
          <article className="rounded-xl border border-white/[0.08] bg-[#11141B] p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-amber-500/25 bg-amber-500/10 text-amber-400">
                  <Box className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-sm font-semibold text-[#F3F5F8] sm:text-base">
                    2. Đồ họa 3D &amp; Render (Blender / Unreal Engine 5)
                  </h3>
                  <p className="text-xs text-[#9BA3B0]">
                    {analysis.blender3d.renderEngine}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span className="rounded border border-amber-500/25 bg-amber-500/10 px-2 py-0.5 font-mono text-[11px] font-medium text-amber-300 tabular-nums">
                  ~{analysis.blender3d.openDataScore.toLocaleString("vi-VN")} OpenData
                </span>
                <span className="font-mono text-sm font-bold text-amber-400 tabular-nums">
                  {analysis.blender3d.score}/100
                </span>
              </div>
            </div>

            <div className="mt-3">
              <ScoreBar
                score={analysis.blender3d.score}
                barColor="bg-amber-500"
              />
            </div>

            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div className="rounded-lg border border-white/[0.06] bg-[#0D1016] p-3">
                <p className="text-[11px] font-semibold text-slate-300 uppercase">
                  Viewport / Modeling
                </p>
                <p className="mt-1 text-xs leading-relaxed text-[#9BA3B0]">
                  {analysis.blender3d.viewportRating}
                </p>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-[#0D1016] p-3">
                <p className="text-[11px] font-semibold text-slate-300 uppercase">
                  Cycles Render
                </p>
                <p className="mt-1 text-xs leading-relaxed text-[#9BA3B0]">
                  {analysis.blender3d.cyclesVerdict}
                </p>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-[#0D1016] p-3">
                <p className="text-[11px] font-semibold text-slate-300 uppercase">
                  Unreal Engine 5
                </p>
                <p className="mt-1 text-xs leading-relaxed text-[#9BA3B0]">
                  {analysis.blender3d.ue5Verdict}
                </p>
              </div>
            </div>
          </article>

          {/* Card 3: Local AI & VRAM */}
          <article className="rounded-xl border border-white/[0.08] bg-[#11141B] p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-sky-500/25 bg-sky-500/10 text-sky-400">
                  <BrainCircuit className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-sm font-semibold text-[#F3F5F8] sm:text-base">
                    3. Chạy Local AI (Ollama / LM Studio / ComfyUI / 3D Gen)
                  </h3>
                  <p className="text-xs text-[#9BA3B0]">
                    {analysis.localAi.vramGb}GB VRAM · Băng thông{" "}
                    {analysis.localAi.bandwidthGbps} GB/s ·{" "}
                    {analysis.localAi.ecosystem}
                  </p>
                </div>
              </div>

              <span className="font-mono text-sm font-bold text-sky-400 tabular-nums">
                {analysis.localAi.score}/100
              </span>
            </div>

            <div className="mt-3">
              <ScoreBar score={analysis.localAi.score} barColor="bg-sky-500" />
            </div>

            {/* LLM Table */}
            <div className="mt-3 divide-y divide-white/[0.06] rounded-lg border border-white/[0.06] bg-[#0D1016]">
              {analysis.localAi.llmModels.map((m) => {
                const statusBadge =
                  m.status === "Mượt 100% GPU"
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                    : m.status === "Offload GPU+RAM"
                      ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
                      : "border-rose-500/30 bg-rose-500/10 text-rose-300";
                return (
                  <div
                    key={m.model}
                    className="flex flex-col justify-between gap-2 px-3 py-2.5 sm:flex-row sm:items-center"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-[#F3F5F8]">
                          {m.model}
                        </span>
                        <span className="font-mono text-[10px] text-slate-400">
                          {m.quant}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-400">
                        {m.note}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <span className="font-mono text-[11px] font-medium text-sky-300 tabular-nums">
                        {m.tokPerSec}
                      </span>
                      <span
                        className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${statusBadge}`}
                      >
                        {m.status}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Image / Speech / 3D Mesh Generation */}
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
              {analysis.localAi.creativeTools.map((tool) => {
                const badge =
                  tool.status === "Rất mượt"
                    ? "text-emerald-300"
                    : tool.status === "Chạy ổn"
                      ? "text-sky-300"
                      : "text-amber-300";
                return (
                  <div
                    key={tool.name}
                    className="rounded-lg border border-white/[0.06] bg-[#0D1016] p-3"
                  >
                    <p className="text-xs font-semibold text-[#F3F5F8]">
                      {tool.name}
                    </p>
                    <p className={`mt-1 text-[11px] font-semibold ${badge}`}>
                      {tool.status}
                    </p>
                    <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                      {tool.note}
                    </p>
                  </div>
                );
              })}
            </div>
          </article>

          {/* Card 4: Dev, Docker & Workstation */}
          <article className="rounded-xl border border-white/[0.08] bg-[#11141B] p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-teal-500/25 bg-teal-500/10 text-teal-400">
                  <Terminal className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-sm font-semibold text-[#F3F5F8] sm:text-base">
                    4. Lập trình, Docker &amp; Workstation
                  </h3>
                  <p className="font-mono text-xs text-[#9BA3B0]">
                    {analysis.devWorkstation.summarySpec}
                  </p>
                </div>
              </div>

              <span className="font-mono text-sm font-bold text-teal-400 tabular-nums">
                {analysis.devWorkstation.score}/100
              </span>
            </div>

            <div className="mt-3">
              <ScoreBar
                score={analysis.devWorkstation.score}
                barColor="bg-teal-500"
              />
            </div>

            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div className="rounded-lg border border-white/[0.06] bg-[#0D1016] p-3">
                <p className="text-[11px] font-semibold text-slate-300 uppercase">
                  Docker &amp; Máy ảo
                </p>
                <p className="mt-1 text-xs leading-relaxed text-[#9BA3B0]">
                  {analysis.devWorkstation.dockerVerdict}
                </p>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-[#0D1016] p-3">
                <p className="text-[11px] font-semibold text-slate-300 uppercase">
                  Biên dịch &amp; Build
                </p>
                <p className="mt-1 text-xs leading-relaxed text-[#9BA3B0]">
                  {analysis.devWorkstation.compileVerdict}
                </p>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-[#0D1016] p-3">
                <p className="text-[11px] font-semibold text-slate-300 uppercase">
                  ML / Fine-tune (LoRA)
                </p>
                <p className="mt-1 text-xs leading-relaxed text-[#9BA3B0]">
                  {analysis.devWorkstation.mlExperimentVerdict}
                </p>
              </div>
            </div>
          </article>
        </section>
      </div>
    </div>
  );
}
