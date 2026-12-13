"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { formatVND } from "@/lib/format";
import { BUILDER_CATEGORIES } from "@/lib/pc-builder";
import type { ComponentCategory, TrackedComponent } from "@/lib/types";

interface LockPartComboboxProps {
  components: TrackedComponent[];
  selectedId: string;
  onSelect: (partId: string) => void;
  onClear: () => void;
}

const CATEGORY_BADGE_CLASSES: Record<ComponentCategory, string> = {
  CPU: "border-sky-500/25 bg-sky-500/10 text-sky-300",
  VGA: "border-emerald-500/25 bg-emerald-500/10 text-emerald-300",
  Mainboard: "border-amber-500/25 bg-amber-500/10 text-amber-300",
  RAM: "border-cyan-500/25 bg-cyan-500/10 text-cyan-300",
  SSD: "border-teal-500/25 bg-teal-500/10 text-teal-300",
  PSU: "border-slate-400/25 bg-slate-400/10 text-slate-300",
};

function normalizeSearch(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .trim();
}

interface IndexedOption {
  item: TrackedComponent;
  flatIndex: number;
}

interface CategorySection {
  category: ComponentCategory;
  items: IndexedOption[];
}

export function LockPartCombobox({
  components,
  selectedId,
  onSelect,
  onClear,
}: LockPartComboboxProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [searchText, setSearchText] = useState<string | null>(null);
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const inStockOrdered = useMemo(() => {
    const priced = components.filter(
      (c) => c.cheapest_price !== null && c.cheapest_price > 0
    );
    const ordered: TrackedComponent[] = [];
    for (const cat of BUILDER_CATEGORIES) {
      const catItems = priced
        .filter((c) => c.category === cat)
        .sort((a, b) => (a.cheapest_price ?? 0) - (b.cheapest_price ?? 0));
      ordered.push(...catItems);
    }
    return ordered;
  }, [components]);

  const selectedItem = useMemo(
    () => inStockOrdered.find((c) => c.id === selectedId) ?? null,
    [inStockOrdered, selectedId]
  );

  const searchableEntries = useMemo(() => {
    return inStockOrdered.map((item) => {
      const haystack = normalizeSearch(
        [
          item.name,
          item.category,
          item.cheapest_product_name ?? "",
          item.cheapest_shop ?? "",
          item.spec_note,
          item.id,
        ].join(" ")
      );
      const compactHaystack = haystack.replace(/[\s\-_/]+/g, "");
      return { item, haystack, compactHaystack };
    });
  }, [inStockOrdered]);

  const activeQuery = normalizeSearch(searchText ?? "");

  const filteredItems = useMemo(() => {
    if (!activeQuery) {
      return inStockOrdered;
    }
    const tokens = activeQuery.split(/\s+/).filter(Boolean);
    return searchableEntries
      .filter(({ haystack, compactHaystack }) =>
        tokens.every((token) => {
          const compactToken = token.replace(/[\s\-_/]+/g, "");
          return (
            haystack.includes(token) ||
            (compactToken.length > 0 && compactHaystack.includes(compactToken))
          );
        })
      )
      .map((entry) => entry.item);
  }, [activeQuery, inStockOrdered, searchableEntries]);

  const groupedSections = useMemo<CategorySection[]>(() => {
    const sections: CategorySection[] = [];
    let flatIndex = 0;

    for (const cat of BUILDER_CATEGORIES) {
      const catMatches = filteredItems.filter((item) => item.category === cat);
      if (catMatches.length === 0) continue;
      sections.push({
        category: cat,
        items: catMatches.map((item) => ({
          item,
          flatIndex: flatIndex++,
        })),
      });
    }

    return sections;
  }, [filteredItems]);

  const activeIndex =
    filteredItems.length > 0
      ? Math.min(Math.max(0, highlightedIndex), filteredItems.length - 1)
      : -1;

  useEffect(() => {
    function handleOutsideMouseDown(event: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
        setSearchText(null);
      }
    }
    document.addEventListener("mousedown", handleOutsideMouseDown);
    return () => {
      document.removeEventListener("mousedown", handleOutsideMouseDown);
    };
  }, []);

  useEffect(() => {
    if (isOpen && activeIndex >= 0) {
      optionRefs.current[activeIndex]?.scrollIntoView({ block: "nearest" });
    }
  }, [isOpen, activeIndex]);

  function handleSelectItem(item: TrackedComponent) {
    setIsOpen(false);
    setSearchText(null);
    onSelect(item.id);
  }

  function handleClearInput() {
    setSearchText("");
    onClear();
    setIsOpen(true);
    setHighlightedIndex(0);
    inputRef.current?.focus();
  }

  function handleToggleDropdown() {
    if (isOpen) {
      setIsOpen(false);
      setSearchText(null);
      return;
    }
    const currentIdx = filteredItems.findIndex((c) => c.id === selectedId);
    setHighlightedIndex(currentIdx >= 0 ? currentIdx : 0);
    setIsOpen(true);
    inputRef.current?.focus();
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!isOpen) {
        const currentIdx = filteredItems.findIndex((c) => c.id === selectedId);
        setHighlightedIndex(currentIdx >= 0 ? currentIdx : 0);
        setIsOpen(true);
      } else if (filteredItems.length > 0) {
        setHighlightedIndex((activeIndex + 1) % filteredItems.length);
      }
      return;
    }

    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!isOpen) {
        setHighlightedIndex(Math.max(0, filteredItems.length - 1));
        setIsOpen(true);
      } else if (filteredItems.length > 0) {
        setHighlightedIndex(
          (activeIndex - 1 + filteredItems.length) % filteredItems.length
        );
      }
      return;
    }

    if (e.key === "Enter") {
      if (isOpen && activeIndex >= 0 && filteredItems[activeIndex]) {
        e.preventDefault();
        handleSelectItem(filteredItems[activeIndex]);
      }
      return;
    }

    if (e.key === "Escape") {
      if (isOpen) {
        e.preventDefault();
        setIsOpen(false);
        setSearchText(null);
      }
      return;
    }

    if (e.key === "Tab") {
      setIsOpen(false);
      setSearchText(null);
    }
  }

  const inputValue =
    searchText !== null ? searchText : (selectedItem?.name ?? "");
  const showClearButton = Boolean(selectedId) || Boolean(searchText);
  const activeDescendantId =
    isOpen && activeIndex >= 0 && filteredItems[activeIndex]
      ? `lock-part-opt-${filteredItems[activeIndex].id}`
      : undefined;

  return (
    <div ref={containerRef} className="relative flex-1 sm:max-w-lg">
      <div className="relative flex items-center">
        <Search className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-slate-400" />
        <input
          id="auto-lock-part-input"
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={isOpen}
          aria-controls="auto-lock-part-listbox"
          aria-autocomplete="list"
          aria-activedescendant={activeDescendantId}
          autoComplete="off"
          value={inputValue}
          placeholder="Gõ tên linh kiện muốn khóa cứng (VD: RTX 5070, 7800X3D, DDR5...)"
          onFocus={(e) => {
            setIsOpen(true);
            if (searchText === null) {
              const idx = filteredItems.findIndex((c) => c.id === selectedId);
              setHighlightedIndex(idx >= 0 ? idx : 0);
              e.currentTarget.select();
            }
          }}
          onChange={(e) => {
            setSearchText(e.target.value);
            setIsOpen(true);
            setHighlightedIndex(0);
          }}
          onKeyDown={handleKeyDown}
          className="h-9 w-full rounded-lg border border-white/[0.12] bg-[#0D1016] pr-14 pl-8.5 text-xs font-medium text-[#F3F5F8] placeholder:text-slate-500 outline-none transition-colors focus:border-sky-500/60"
        />

        <div className="absolute right-1.5 flex items-center gap-0.5">
          {showClearButton && (
            <button
              id="auto-lock-part-clear"
              type="button"
              aria-label="Xóa linh kiện đang chọn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleClearInput}
              className="flex h-6 w-6 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-white/[0.08] hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            tabIndex={-1}
            aria-label={isOpen ? "Đóng danh sách gợi ý" : "Mở danh sách gợi ý"}
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleToggleDropdown}
            className="flex h-6 w-6 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-white/[0.08] hover:text-white"
          >
            <ChevronDown
              className={`h-3.5 w-3.5 transition-transform duration-150 ${
                isOpen ? "rotate-180 text-sky-400" : ""
              }`}
            />
          </button>
        </div>
      </div>

      {/* Selected summary chip */}
      {selectedItem && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[#9BA3B0]">
          <span
            className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${CATEGORY_BADGE_CLASSES[selectedItem.category]}`}
          >
            {selectedItem.category}
          </span>
          <span className="truncate font-medium text-slate-200">
            {selectedItem.name}
          </span>
          <span className="text-slate-500">•</span>
          <span className="text-slate-400">
            {selectedItem.cheapest_shop ?? "Shop"}
          </span>
          <span className="font-mono font-semibold tabular-nums text-emerald-400">
            {formatVND(selectedItem.cheapest_price)}
          </span>
        </div>
      )}

      {/* Autocomplete Popup */}
      {isOpen && (
        <div
          id="auto-lock-part-listbox"
          role="listbox"
          aria-label="Danh sách linh kiện gợi ý"
          className="absolute right-0 left-0 z-50 mt-1.5 max-h-80 overflow-y-auto rounded-xl border border-white/[0.12] bg-[#11141B] shadow-2xl"
        >
          <div className="sticky top-0 z-20 flex h-8 items-center justify-between border-b border-white/[0.08] bg-[#0D1016] px-3 text-[11px] text-[#9BA3B0]">
            <span>
              {activeQuery
                ? `Tìm thấy ${filteredItems.length} linh kiện`
                : `${inStockOrdered.length} linh kiện còn hàng`}
            </span>
            <span className="hidden font-mono text-[10px] text-slate-500 sm:inline">
              ↑↓ chọn • Enter khóa • Esc đóng
            </span>
          </div>

          {filteredItems.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 px-4 py-6 text-center">
              <p className="text-xs text-[#9BA3B0]">
                Không tìm thấy linh kiện nào khớp với{" "}
                <span className="font-semibold text-white">
                  &ldquo;{searchText}&rdquo;
                </span>
              </p>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setSearchText("");
                  setHighlightedIndex(0);
                  inputRef.current?.focus();
                }}
                className="rounded-md border border-white/[0.12] bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-sky-300 transition-colors hover:bg-white/[0.08]"
              >
                Hiện lại toàn bộ linh kiện
              </button>
            </div>
          ) : (
            <div className="py-1">
              {groupedSections.map((section) => (
                <div key={section.category}>
                  <div className="sticky top-8 z-10 flex items-center justify-between border-y border-white/[0.05] bg-[#11141B]/95 px-3 py-1 backdrop-blur-sm">
                    <span className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                      {section.category}
                    </span>
                    <span className="font-mono text-[10px] text-slate-500">
                      {section.items.length}
                    </span>
                  </div>

                  {section.items.map(({ item, flatIndex }) => {
                    const isHighlighted = flatIndex === activeIndex;
                    const isSelected = item.id === selectedId;
                    return (
                      <button
                        key={item.id}
                        id={`lock-part-opt-${item.id}`}
                        ref={(el) => {
                          optionRefs.current[flatIndex] = el;
                        }}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onMouseDown={(e) => e.preventDefault()}
                        onMouseEnter={() => setHighlightedIndex(flatIndex)}
                        onClick={() => handleSelectItem(item)}
                        className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition-colors ${
                          isHighlighted
                            ? "bg-sky-500/[0.14] text-white"
                            : "text-[#F3F5F8] hover:bg-white/[0.04]"
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className={`inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${CATEGORY_BADGE_CLASSES[item.category]}`}
                          >
                            {item.category}
                          </span>
                          <div className="min-w-0">
                            <p className="truncate text-xs font-medium text-[#F3F5F8]">
                              {item.name}
                            </p>
                            <p className="truncate text-[10px] text-[#9BA3B0]">
                              Rẻ nhất tại {item.cheapest_shop ?? "đang cập nhật"}
                            </p>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <span className="font-mono text-xs font-semibold tabular-nums text-emerald-400">
                            {formatVND(item.cheapest_price)}
                          </span>
                          {isSelected && (
                            <Check className="h-3.5 w-3.5 text-sky-400" />
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
