import { formatVND } from "./format";
import {
  BUILDER_CATEGORIES,
  inferCaseProfile,
  inferCoolerProfile,
  inferCpuProfile,
  inferGpuProfile,
  inferMbProfile,
  inferPsuProfile,
  inferRamProfile,
  inferSsdProfile,
  isCaseCompatibleWithParts,
  isCoolerAdequateForCpu,
  type BuildSelection,
  type CaseProfile,
  type CoolerProfile,
  type CpuProfile,
  type GpuProfile,
  type MbProfile,
  type PsuProfile,
  type RamProfile,
  type SsdProfile,
} from "./pc-builder";
import type { ComponentCategory, TrackedComponent } from "./types";

export type AutoBuildPriority = "gpu" | "cpu" | "ram-ssd" | "balanced" | "lock";

export interface PriorityOption {
  id: AutoBuildPriority;
  label: string;
  shortLabel: string;
  description: string;
}

export const QUICK_BUDGETS = [
  10_000_000,
  15_000_000,
  25_000_000,
  35_000_000,
  50_000_000,
  75_000_000,
] as const;

export const PRIORITY_OPTIONS: PriorityOption[] = [
  {
    id: "gpu",
    label: "Ưu tiên VGA",
    shortLabel: "VGA mạnh nhất",
    description:
      "Dồn ~45–55% ngân sách vào Card đồ họa để tối đa FPS 2K/4K, Blender OptiX & VRAM chạy Local AI.",
  },
  {
    id: "cpu",
    label: "Ưu tiên CPU",
    shortLabel: "CPU đa nhân",
    description:
      "Tối đa số nhân/luồng & Mainboard khỏe cho Lập trình, Compile, Docker, Máy ảo & eSports FPS cao.",
  },
  {
    id: "ram-ssd",
    label: "Ưu tiên RAM & SSD",
    shortLabel: "RAM 32/64GB & SSD 2TB",
    description:
      "Ưu tiên nâng RAM 32GB/64GB và SSD NVMe tốc độ cao trước, sau đó chia đều cho CPU & VGA.",
  },
  {
    id: "balanced",
    label: "Cân Bằng (All-Rounder)",
    shortLabel: "Cân bằng toàn diện",
    description:
      "Phân bổ hợp lý cả 8 món linh kiện (gồm Tản nhiệt & Vỏ Case) — hạn chế tối đa nghẽn cổ chai.",
  },
  {
    id: "lock",
    label: "Khóa cứng linh kiện (1 hoặc nhiều món)",
    shortLabel: "Khóa 1 hoặc nhiều món",
    description:
      "Tập trung giữ các linh kiện bạn đã khóa ở ô tìm kiếm bên dưới và tự ghép phần còn lại (ô khóa hoạt động ở mọi chế độ).",
  },
];

export interface AutoBuildRequest {
  budgetVnd: number;
  priority: AutoBuildPriority;
  lockedParts?: string[];
  lockedPartId?: string;
}

export interface AutoBuildSuccess {
  ok: true;
  selection: BuildSelection;
  totalPrice: number;
  remainingBudget: number;
  priority: AutoBuildPriority;
  lockedPartNames: string[];
  lockedTotalPrice: number;
  autoFilledCount: number;
  lockedPartName?: string;
  allocationSummary: string;
  rationale: string;
}

export interface AutoBuildInsufficient {
  ok: false;
  reason: "insufficient_budget" | "conflict" | "missing_catalog";
  budgetVnd: number;
  minRequiredPrice: number;
  shortfall: number;
  minBuildSelection: BuildSelection;
  minBuildSummary: string;
  globalMinPrice: number;
  globalMinSelection: BuildSelection;
  canUnlockToFit: boolean;
  lockedPartNames: string[];
  lockedTotalPrice: number;
  lockedPartName?: string;
  conflicts: string[];
  conflictingPartIds: string[];
  suggestions: string[];
}

export type AutoBuildResult = AutoBuildSuccess | AutoBuildInsufficient;

interface TupleCandidate {
  cpu: TrackedComponent;
  mb: TrackedComponent;
  ram: TrackedComponent;
  vga: TrackedComponent;
  ssd: TrackedComponent;
  psu: TrackedComponent;
  cooler: TrackedComponent;
  pcCase: TrackedComponent;
  cpuP: CpuProfile;
  gpuP: GpuProfile;
  mbP: MbProfile;
  ramP: RamProfile;
  ssdP: SsdProfile;
  psuP: PsuProfile;
  coolerP: CoolerProfile;
  caseP: CaseProfile;
  totalPrice: number;
}

export function parseBudgetInput(raw: string): number {
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, "");
  if (!cleaned) return 0;

  const trMatch = cleaned.match(/^(\d+(?:[.,]\d+)?)(?:tr|trieu|triệu|m)$/);
  if (trMatch) {
    const num = Number(trMatch[1].replace(",", "."));
    return Number.isFinite(num) ? Math.round(num * 1_000_000) : 0;
  }

  const digits = cleaned.replace(/[^\d]/g, "");
  if (!digits) return 0;
  const val = Number(digits);
  return Number.isFinite(val) ? val : 0;
}

export function formatBudgetInput(budgetVnd: number): string {
  if (!Number.isFinite(budgetVnd) || budgetVnd <= 0) return "";
  return new Intl.NumberFormat("vi-VN").format(Math.round(budgetVnd));
}

function toSelection(t: TupleCandidate): BuildSelection {
  return {
    CPU: t.cpu.id,
    Mainboard: t.mb.id,
    RAM: t.ram.id,
    VGA: t.vga.id,
    SSD: t.ssd.id,
    PSU: t.psu.id,
    Cooler: t.cooler.id,
    Case: t.pcCase.id,
  };
}

function summarizeTuple(t: TupleCandidate): string {
  return `${t.cpu.name} + ${t.vga.name} + ${t.mb.name} + ${t.ram.name} + ${t.ssd.name} + ${t.psu.name} + ${t.cooler.name} + ${t.pcCase.name}`;
}

function getCoolerTdpBonus(cpuP: CpuProfile, coolerP: CoolerProfile): number {
  if (cpuP.tdpW >= 150) {
    if (coolerP.type === "aio-360") return 5;
    if (coolerP.type === "aio-240") return 3.5;
    return 1.5;
  }
  if (cpuP.tdpW >= 115) {
    if (coolerP.type === "air-dual" || coolerP.type === "aio-240") return 4;
    if (coolerP.type === "aio-360") return 3;
    return 0;
  }
  if (coolerP.type === "air-single") return 2.5;
  if (coolerP.type === "air-dual") return 1.5;
  return 0.5;
}

function scoreTupleRaw(
  cpuP: CpuProfile,
  gpuP: GpuProfile,
  mbP: MbProfile,
  ramP: RamProfile,
  ssdP: SsdProfile,
  psuP: PsuProfile,
  coolerP: CoolerProfile,
  caseP: CaseProfile,
  vgaPrice: number,
  totalPrice: number,
  priority: AutoBuildPriority,
  budgetVnd: number
): number {
  const gpuScore =
    gpuP.gamingScore * 0.5 +
    Math.min(32, (gpuP.vramGb / 16) * 25) +
    Math.min(28, (gpuP.blenderOptixScore / 11800) * 25);

  const cpuScore = cpuP.gamingIndex * 0.5 + cpuP.multiCoreIndex * 0.5;
  const mbScore =
    mbP.tier === "High-End"
      ? 95
      : mbP.tier === "Mainstream"
        ? mbP.socket === "AM5" || mbP.socket === "LGA1851"
          ? 80
          : 72
        : 60;
  const ramScore =
    ramP.capacityGb >= 64 ? 100 : ramP.capacityGb >= 32 ? 78 : 42;
  const ssdScore =
    ssdP.capacityTb >= 2
      ? 100
      : ssdP.gen4HighSpeed
        ? 84
        : ssdP.capacityTb >= 1
          ? 65
          : 46;
  const psuScore = psuP.efficiency === "Gold" ? 90 : 65;

  const coolingBonus =
    getCoolerTdpBonus(cpuP, coolerP) +
    coolerP.coolingScore * 0.025 +
    caseP.airflowScore * 0.02;

  const gpuCpuGap = Math.abs(gpuP.gamingScore - cpuP.gamingIndex);
  const ramBottleneck =
    ramP.capacityGb <= 16 && gpuP.gamingScore >= 80 ? 6 : 0;
  const bottleneckPenalty =
    Math.max(0, gpuCpuGap - 18) * 0.6 + ramBottleneck;

  const utilizationBonus =
    budgetVnd > 0 ? Math.min(1, totalPrice / budgetVnd) * 4 : 0;

  const vgaShare = vgaPrice / Math.max(1, totalPrice);
  const vgaShareBonus =
    vgaShare >= 0.4 && vgaShare <= 0.6
      ? 6
      : vgaShare >= 0.33
        ? 2
        : 0;

  switch (priority) {
    case "gpu":
      return (
        gpuScore * 0.56 +
        cpuP.gamingIndex * 0.16 +
        ramScore * 0.1 +
        ssdScore * 0.06 +
        mbScore * 0.06 +
        psuScore * 0.06 +
        vgaShareBonus +
        coolingBonus -
        bottleneckPenalty * 0.5 +
        utilizationBonus
      );
    case "cpu":
      return (
        cpuP.multiCoreIndex * 0.34 +
        cpuP.gamingIndex * 0.24 +
        mbScore * 0.14 +
        ramScore * 0.12 +
        gpuScore * 0.1 +
        ssdScore * 0.04 +
        psuScore * 0.02 +
        coolingBonus -
        bottleneckPenalty * 0.4 +
        utilizationBonus
      );
    case "ram-ssd":
      return (
        ramScore * 0.38 +
        ssdScore * 0.28 +
        cpuP.multiCoreIndex * 0.14 +
        gpuScore * 0.12 +
        mbScore * 0.04 +
        psuScore * 0.04 +
        coolingBonus -
        bottleneckPenalty * 0.4 +
        utilizationBonus
      );
    case "lock":
      return (
        gpuScore * 0.28 +
        cpuScore * 0.28 +
        ramScore * 0.18 +
        ssdScore * 0.1 +
        mbScore * 0.08 +
        psuScore * 0.08 +
        coolingBonus -
        bottleneckPenalty * 0.9 +
        utilizationBonus
      );
    case "balanced":
    default:
      return (
        gpuScore * 0.3 +
        cpuScore * 0.28 +
        ramScore * 0.16 +
        ssdScore * 0.1 +
        mbScore * 0.08 +
        psuScore * 0.08 +
        coolingBonus -
        bottleneckPenalty * 1.1 +
        utilizationBonus
      );
  }
}

export function autoBuildPc(
  request: AutoBuildRequest,
  components: TrackedComponent[]
): AutoBuildResult {
  const budgetVnd = Math.max(0, Math.round(request.budgetVnd));
  const byCategory: Record<ComponentCategory, TrackedComponent[]> = {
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
    if (c.cheapest_price !== null && c.cheapest_price > 0) {
      byCategory[c.category]?.push(c);
    }
  }

  const emptyCat = BUILDER_CATEGORIES.find(
    (cat) => byCategory[cat].length === 0
  );
  if (emptyCat) {
    const fallbackSel: BuildSelection = {
      CPU: byCategory.CPU[0]?.id ?? "",
      Mainboard: byCategory.Mainboard[0]?.id ?? "",
      RAM: byCategory.RAM[0]?.id ?? "",
      VGA: byCategory.VGA[0]?.id ?? "",
      SSD: byCategory.SSD[0]?.id ?? "",
      PSU: byCategory.PSU[0]?.id ?? "",
      Cooler: byCategory.Cooler[0]?.id ?? "",
      Case: byCategory.Case[0]?.id ?? "",
    };
    return {
      ok: false,
      reason: "missing_catalog",
      budgetVnd,
      minRequiredPrice: 0,
      shortfall: 0,
      minBuildSelection: fallbackSel,
      minBuildSummary: `Thiếu linh kiện còn hàng trong nhóm ${emptyCat}.`,
      globalMinPrice: 0,
      globalMinSelection: fallbackSel,
      canUnlockToFit: false,
      lockedPartNames: [],
      lockedTotalPrice: 0,
      conflicts: [],
      conflictingPartIds: [],
      suggestions: [
        `Hiện chưa có linh kiện nào có giá trong nhóm ${emptyCat} tại data/latest.json.`,
      ],
    };
  }

  const cpuEntries = byCategory.CPU.map((c) => ({
    comp: c,
    price: c.cheapest_price ?? 0,
    prof: inferCpuProfile(c),
  })).sort((a, b) => a.price - b.price);

  const mbEntries = byCategory.Mainboard.map((c) => ({
    comp: c,
    price: c.cheapest_price ?? 0,
    prof: inferMbProfile(c),
  })).sort((a, b) => a.price - b.price);

  const ramEntries = byCategory.RAM.map((c) => ({
    comp: c,
    price: c.cheapest_price ?? 0,
    prof: inferRamProfile(c),
  })).sort((a, b) => a.price - b.price);

  const vgaEntries = byCategory.VGA.map((c) => ({
    comp: c,
    price: c.cheapest_price ?? 0,
    prof: inferGpuProfile(c),
  })).sort((a, b) => a.price - b.price);

  const ssdEntries = byCategory.SSD.map((c) => ({
    comp: c,
    price: c.cheapest_price ?? 0,
    prof: inferSsdProfile(c),
  })).sort((a, b) => a.price - b.price);

  const psuEntries = byCategory.PSU.map((c) => ({
    comp: c,
    price: c.cheapest_price ?? 0,
    prof: inferPsuProfile(c),
  })).sort((a, b) => a.price - b.price);

  const coolerEntries = byCategory.Cooler.map((c) => ({
    comp: c,
    price: c.cheapest_price ?? 0,
    prof: inferCoolerProfile(c),
  })).sort((a, b) => a.price - b.price);

  const caseEntries = byCategory.Case.map((c) => ({
    comp: c,
    price: c.cheapest_price ?? 0,
    prof: inferCaseProfile(c),
  })).sort((a, b) => a.price - b.price);

  const coolerCasePairs: Array<{
    cooler: (typeof coolerEntries)[number];
    pcCase: (typeof caseEntries)[number];
    pairPrice: number;
  }> = [];

  for (const cooler of coolerEntries) {
    for (const pcCase of caseEntries) {
      if (cooler.prof.radiatorMm > pcCase.prof.maxRadiatorMm) continue;
      if (
        cooler.prof.radiatorMm === 0 &&
        cooler.prof.heightMm > pcCase.prof.maxCoolerHeightMm
      ) {
        continue;
      }
      coolerCasePairs.push({
        cooler,
        pcCase,
        pairPrice: cooler.price + pcCase.price,
      });
    }
  }
  coolerCasePairs.sort((a, b) => a.pairPrice - b.pairPrice);

  // Always honor lockedParts regardless of active priority mode
  const requestedLockIds =
    request.lockedParts ??
    (request.lockedPartId ? [request.lockedPartId] : []);

  const lockedByCategory: Partial<Record<ComponentCategory, TrackedComponent>> =
    {};

  for (const id of requestedLockIds) {
    const found = components.find(
      (c) => c.id === id && c.cheapest_price !== null && c.cheapest_price > 0
    );
    if (found) {
      lockedByCategory[found.category] = found;
    }
  }

  const lockedResolved: TrackedComponent[] = [];
  for (const cat of BUILDER_CATEGORIES) {
    const part = lockedByCategory[cat];
    if (part) {
      lockedResolved.push(part);
    }
  }

  const lockedPartNames = lockedResolved.map((p) => p.name);
  const lockedTotalPrice = lockedResolved.reduce(
    (sum, p) => sum + (p.cheapest_price ?? 0),
    0
  );
  const lockedSummaryLabel =
    lockedPartNames.length > 0 ? lockedPartNames.join(" + ") : undefined;
  const hasLocks = lockedResolved.length > 0;

  // Track globalMin (entire catalog), constraintMin (honoring locks), and best affordable
  let globalMin: TupleCandidate | null = null;
  let globalMinPrice = Infinity;
  let constraintMin: TupleCandidate | null = null;
  let constraintMinPrice = Infinity;
  let best: TupleCandidate | null = null;
  let bestScore = -Infinity;

  const lockCpuId = lockedByCategory.CPU?.id;
  const lockMbId = lockedByCategory.Mainboard?.id;
  const lockRamId = lockedByCategory.RAM?.id;
  const lockVgaId = lockedByCategory.VGA?.id;
  const lockSsdId = lockedByCategory.SSD?.id;
  const lockPsuId = lockedByCategory.PSU?.id;
  const lockCoolerId = lockedByCategory.Cooler?.id;
  const lockCaseId = lockedByCategory.Case?.id;

  const filteredCoolerCasePairs = hasLocks
    ? coolerCasePairs.filter(
        (pair) =>
          (!lockCoolerId || pair.cooler.comp.id === lockCoolerId) &&
          (!lockCaseId || pair.pcCase.comp.id === lockCaseId)
      )
    : coolerCasePairs;

  const minGlobalPairPrice = coolerCasePairs[0]?.pairPrice ?? 0;
  const minFilteredPairPrice = filteredCoolerCasePairs[0]?.pairPrice ?? 0;

  for (const cpu of cpuEntries) {
    const cpuMatchesLock = !lockCpuId || cpu.comp.id === lockCpuId;

    for (const mb of mbEntries) {
      if (cpu.prof.socket !== mb.prof.socket) continue;
      const mbMatchesLock = cpuMatchesLock && (!lockMbId || mb.comp.id === lockMbId);

      for (const ram of ramEntries) {
        if (mb.prof.ramSupport === "DDR5" && ram.prof.type === "DDR4") {
          continue;
        }
        if (mb.prof.ramSupport === "DDR4" && ram.prof.type === "DDR5") {
          continue;
        }
        if (!cpu.prof.supportsDdr4 && ram.prof.type === "DDR4") {
          continue;
        }
        if (!cpu.prof.supportsDdr5 && ram.prof.type === "DDR5") {
          continue;
        }
        const ramMatchesLock =
          mbMatchesLock && (!lockRamId || ram.comp.id === lockRamId);

        for (const vga of vgaEntries) {
          const vgaMatchesLock =
            ramMatchesLock && (!lockVgaId || vga.comp.id === lockVgaId);
          const minBaseWatts = cpu.prof.tdpW + vga.prof.tdpW + 150;

          for (const psu of psuEntries) {
            if (psu.prof.watts < minBaseWatts) continue;
            const psuMatchesLock =
              vgaMatchesLock && (!lockPsuId || psu.comp.id === lockPsuId);

            for (const ssd of ssdEntries) {
              const corePrice =
                cpu.price +
                mb.price +
                ram.price +
                vga.price +
                psu.price +
                ssd.price;
              const coreMatchesLock =
                psuMatchesLock && (!lockSsdId || ssd.comp.id === lockSsdId);

              // Find globalMin fastest: first compatible cooler+case pair in price-sorted list
              if (corePrice + minGlobalPairPrice < globalMinPrice) {
                for (const pair of coolerCasePairs) {
                  const totalPrice = corePrice + pair.pairPrice;
                  if (totalPrice >= globalMinPrice) break;
                  if (
                    pair.cooler.prof.radiatorMm > 0 &&
                    psu.prof.watts < minBaseWatts + 15
                  ) {
                    continue;
                  }
                  if (!isCoolerAdequateForCpu(cpu.prof, pair.cooler.prof)) {
                    continue;
                  }
                  const caseCompat = isCaseCompatibleWithParts(
                    pair.pcCase.prof,
                    mb.prof,
                    vga.prof,
                    pair.cooler.prof
                  );
                  if (!caseCompat.ok) continue;

                  globalMinPrice = totalPrice;
                  globalMin = {
                    cpu: cpu.comp,
                    mb: mb.comp,
                    ram: ram.comp,
                    vga: vga.comp,
                    ssd: ssd.comp,
                    psu: psu.comp,
                    cooler: pair.cooler.comp,
                    pcCase: pair.pcCase.comp,
                    cpuP: cpu.prof,
                    mbP: mb.prof,
                    ramP: ram.prof,
                    gpuP: vga.prof,
                    ssdP: ssd.prof,
                    psuP: psu.prof,
                    coolerP: pair.cooler.prof,
                    caseP: pair.pcCase.prof,
                    totalPrice,
                  };
                  break;
                }
              }

              if (!coreMatchesLock) continue;
              if (
                constraintMin !== null &&
                corePrice + minFilteredPairPrice > budgetVnd
              ) {
                continue;
              }

              for (const pair of filteredCoolerCasePairs) {
                const totalPrice = corePrice + pair.pairPrice;
                if (totalPrice > budgetVnd && totalPrice >= constraintMinPrice) {
                  break;
                }
                if (
                  pair.cooler.prof.radiatorMm > 0 &&
                  psu.prof.watts < minBaseWatts + 15
                ) {
                  continue;
                }
                if (!isCoolerAdequateForCpu(cpu.prof, pair.cooler.prof)) {
                  continue;
                }
                const caseCompat = isCaseCompatibleWithParts(
                  pair.pcCase.prof,
                  mb.prof,
                  vga.prof,
                  pair.cooler.prof
                );
                if (!caseCompat.ok) continue;

                if (totalPrice < constraintMinPrice) {
                  constraintMinPrice = totalPrice;
                  constraintMin = {
                    cpu: cpu.comp,
                    mb: mb.comp,
                    ram: ram.comp,
                    vga: vga.comp,
                    ssd: ssd.comp,
                    psu: psu.comp,
                    cooler: pair.cooler.comp,
                    pcCase: pair.pcCase.comp,
                    cpuP: cpu.prof,
                    mbP: mb.prof,
                    ramP: ram.prof,
                    gpuP: vga.prof,
                    ssdP: ssd.prof,
                    psuP: psu.prof,
                    coolerP: pair.cooler.prof,
                    caseP: pair.pcCase.prof,
                    totalPrice,
                  };
                }

                if (totalPrice <= budgetVnd) {
                  const score = scoreTupleRaw(
                    cpu.prof,
                    vga.prof,
                    mb.prof,
                    ram.prof,
                    ssd.prof,
                    psu.prof,
                    pair.cooler.prof,
                    pair.pcCase.prof,
                    vga.price,
                    totalPrice,
                    request.priority,
                    budgetVnd
                  );
                  if (score > bestScore) {
                    bestScore = score;
                    best = {
                      cpu: cpu.comp,
                      mb: mb.comp,
                      ram: ram.comp,
                      vga: vga.comp,
                      ssd: ssd.comp,
                      psu: psu.comp,
                      cooler: pair.cooler.comp,
                      pcCase: pair.pcCase.comp,
                      cpuP: cpu.prof,
                      mbP: mb.prof,
                      ramP: ram.prof,
                      gpuP: vga.prof,
                      ssdP: ssd.prof,
                      psuP: psu.prof,
                      coolerP: pair.cooler.prof,
                      caseP: pair.pcCase.prof,
                      totalPrice,
                    };
                  }
                }
              }
            }
          }
        }
      }
    }
  }

  if (!globalMin) {
    const emptySel: BuildSelection = {
      CPU: "",
      Mainboard: "",
      RAM: "",
      VGA: "",
      SSD: "",
      PSU: "",
      Cooler: "",
      Case: "",
    };
    return {
      ok: false,
      reason: "missing_catalog",
      budgetVnd,
      minRequiredPrice: 0,
      shortfall: 0,
      minBuildSelection: emptySel,
      minBuildSummary:
        "Không tìm thấy cấu hình 8 món tương thích trong dữ liệu hiện tại.",
      globalMinPrice: 0,
      globalMinSelection: emptySel,
      canUnlockToFit: false,
      lockedPartNames: [],
      lockedTotalPrice: 0,
      conflicts: [],
      conflictingPartIds: [],
      suggestions: [
        "Hiện chưa đủ tổ hợp 8 món linh kiện tương thích trong data/latest.json.",
      ],
    };
  }

  // Conflict detection when locked parts have zero compatible full builds
  if (hasLocks && !constraintMin) {
    const conflicts: string[] = [];
    const conflictingIds = new Set<string>();

    const lockedCpu = lockedByCategory.CPU;
    const lockedVga = lockedByCategory.VGA;
    const lockedMb = lockedByCategory.Mainboard;
    const lockedRam = lockedByCategory.RAM;
    const lockedPsu = lockedByCategory.PSU;
    const lockedCooler = lockedByCategory.Cooler;
    const lockedCase = lockedByCategory.Case;

    const cpuP = lockedCpu ? inferCpuProfile(lockedCpu) : null;
    const gpuP = lockedVga ? inferGpuProfile(lockedVga) : null;
    const mbP = lockedMb ? inferMbProfile(lockedMb) : null;
    const ramP = lockedRam ? inferRamProfile(lockedRam) : null;
    const psuP = lockedPsu ? inferPsuProfile(lockedPsu) : null;
    const coolerP = lockedCooler ? inferCoolerProfile(lockedCooler) : null;
    const caseP = lockedCase ? inferCaseProfile(lockedCase) : null;

    if (lockedCpu && lockedMb && cpuP && mbP && cpuP.socket !== mbP.socket) {
      conflicts.push(
        `${lockedCpu.name} (${cpuP.socket}) xung đột Socket với ${lockedMb.name} (${mbP.socket}) — không thể lắp chung.`
      );
      conflictingIds.add(lockedCpu.id);
      conflictingIds.add(lockedMb.id);
    }

    if (
      lockedMb &&
      lockedRam &&
      mbP &&
      ramP &&
      mbP.ramSupport === "DDR5" &&
      ramP.type === "DDR4"
    ) {
      conflicts.push(
        `${lockedMb.name} chỉ hỗ trợ chuẩn RAM DDR5, không khớp với ${lockedRam.name} (${ramP.type}).`
      );
      conflictingIds.add(lockedMb.id);
      conflictingIds.add(lockedRam.id);
    }

    if (
      lockedMb &&
      lockedRam &&
      mbP &&
      ramP &&
      mbP.ramSupport === "DDR4" &&
      ramP.type === "DDR5"
    ) {
      conflicts.push(
        `${lockedMb.name} chỉ hỗ trợ chuẩn RAM DDR4, không khớp với ${lockedRam.name} (${ramP.type}).`
      );
      conflictingIds.add(lockedMb.id);
      conflictingIds.add(lockedRam.id);
    }

    if (
      lockedCpu &&
      lockedRam &&
      cpuP &&
      ramP &&
      ((!cpuP.supportsDdr4 && ramP.type === "DDR4") ||
        (!cpuP.supportsDdr5 && ramP.type === "DDR5"))
    ) {
      conflicts.push(
        `${lockedCpu.name} (${cpuP.socket}) không hỗ trợ chuẩn RAM ${ramP.type} (${lockedRam.name}).`
      );
      conflictingIds.add(lockedCpu.id);
      conflictingIds.add(lockedRam.id);
    }

    const coolerOverhead = coolerP && coolerP.radiatorMm > 0 ? 165 : 150;
    if (lockedPsu && psuP) {
      if (lockedCpu && lockedVga && cpuP && gpuP) {
        const needed = cpuP.tdpW + gpuP.tdpW + coolerOverhead;
        if (psuP.watts < needed) {
          conflicts.push(
            `${lockedCpu.name} (${cpuP.tdpW}W) + ${lockedVga.name} (${gpuP.tdpW}W) + hệ thống cần nguồn tối thiểu ${needed}W, nhưng bạn đang khóa ${lockedPsu.name} (${psuP.watts}W).`
          );
          conflictingIds.add(lockedPsu.id);
          conflictingIds.add(lockedVga.id);
          conflictingIds.add(lockedCpu.id);
        }
      } else if (lockedVga && gpuP) {
        const minCpuTdp = Math.min(...cpuEntries.map((c) => c.prof.tdpW));
        const needed = minCpuTdp + gpuP.tdpW + coolerOverhead;
        if (psuP.watts < needed) {
          conflicts.push(
            `${lockedVga.name} (${gpuP.tdpW}W) cần nguồn tối thiểu từ ${needed}W trở lên, nhưng bạn đang khóa ${lockedPsu.name} (${psuP.watts}W).`
          );
          conflictingIds.add(lockedPsu.id);
          conflictingIds.add(lockedVga.id);
        }
      } else if (lockedCpu && cpuP) {
        const minGpuTdp = Math.min(...vgaEntries.map((g) => g.prof.tdpW));
        const needed = cpuP.tdpW + minGpuTdp + coolerOverhead;
        if (psuP.watts < needed) {
          conflicts.push(
            `${lockedCpu.name} (${cpuP.tdpW}W) kèm VGA rời cần nguồn tối thiểu từ ${needed}W trở lên, nhưng bạn đang khóa ${lockedPsu.name} (${psuP.watts}W).`
          );
          conflictingIds.add(lockedPsu.id);
          conflictingIds.add(lockedCpu.id);
        }
      }
    }

    if (
      lockedCpu &&
      lockedCooler &&
      cpuP &&
      coolerP &&
      !isCoolerAdequateForCpu(cpuP, coolerP)
    ) {
      conflicts.push(
        `${lockedCooler.name} (tản khí tháp đơn) không đủ giải nhiệt ổn định cho ${lockedCpu.name} (${cpuP.tdpW}W TDP base); hãy đổi sang tản tháp đôi hoặc AIO 240/360mm.`
      );
      conflictingIds.add(lockedCpu.id);
      conflictingIds.add(lockedCooler.id);
    }

    if (
      lockedMb &&
      lockedCase &&
      mbP &&
      caseP &&
      mbP.formFactor === "ATX" &&
      caseP.maxFormFactor !== "ATX"
    ) {
      conflicts.push(
        `${lockedMb.name} chuẩn ATX không lắp vừa ${lockedCase.name} (chỉ hỗ trợ tối đa ${caseP.maxFormFactor}).`
      );
      conflictingIds.add(lockedMb.id);
      conflictingIds.add(lockedCase.id);
    }

    if (lockedCooler && lockedCase && coolerP && caseP) {
      if (
        coolerP.radiatorMm > 0 &&
        caseP.maxRadiatorMm < coolerP.radiatorMm
      ) {
        conflicts.push(
          `Tản nhiệt AIO ${coolerP.radiatorMm}mm (${lockedCooler.name}) không vừa khung radiator tối đa ${caseP.maxRadiatorMm}mm của ${lockedCase.name}.`
        );
        conflictingIds.add(lockedCooler.id);
        conflictingIds.add(lockedCase.id);
      } else if (
        coolerP.radiatorMm === 0 &&
        caseP.maxCoolerHeightMm < coolerP.heightMm
      ) {
        conflicts.push(
          `Tản khí ${lockedCooler.name} (cao ${coolerP.heightMm}mm) vượt trần hỗ trợ ${caseP.maxCoolerHeightMm}mm của ${lockedCase.name}.`
        );
        conflictingIds.add(lockedCooler.id);
        conflictingIds.add(lockedCase.id);
      }
    }

    if (
      lockedVga &&
      lockedCase &&
      gpuP &&
      caseP &&
      caseP.maxGpuLengthMm < gpuP.lengthMm
    ) {
      conflicts.push(
        `${lockedVga.name} (dài ~${gpuP.lengthMm}mm) vượt quá không gian VGA tối đa ${caseP.maxGpuLengthMm}mm của ${lockedCase.name}.`
      );
      conflictingIds.add(lockedVga.id);
      conflictingIds.add(lockedCase.id);
    }

    if (conflicts.length === 0) {
      conflicts.push(
        `Tổ hợp linh kiện đang khóa (${lockedPartNames.join(", ")}) không có phương án ghép tương thích đủ 8 nhóm trong danh mục hiện có.`
      );
      for (const part of lockedResolved) {
        conflictingIds.add(part.id);
      }
    }

    return {
      ok: false,
      reason: "conflict",
      budgetVnd,
      minRequiredPrice: 0,
      shortfall: 0,
      minBuildSelection: toSelection(globalMin),
      minBuildSummary: summarizeTuple(globalMin),
      globalMinPrice: globalMin.totalPrice,
      globalMinSelection: toSelection(globalMin),
      canUnlockToFit: budgetVnd >= globalMin.totalPrice,
      lockedPartNames,
      lockedTotalPrice,
      lockedPartName: lockedSummaryLabel,
      conflicts,
      conflictingPartIds: Array.from(conflictingIds),
      suggestions: [
        "Gỡ bớt 1 trong các linh kiện bị xung đột bên dưới để hệ thống tự chọn phương án tương thích thay thế.",
        `Hoặc xóa tất cả linh kiện đang khóa để tự động build cấu hình cân bằng (tối thiểu từ ${formatVND(globalMin.totalPrice)}).`,
      ],
    };
  }

  const resolvedConstraintMin = constraintMin ?? globalMin;

  if (!best) {
    const minRequiredPrice = resolvedConstraintMin.totalPrice;
    const shortfall = Math.max(0, minRequiredPrice - budgetVnd);
    const canUnlockToFit = hasLocks && budgetVnd >= globalMin.totalPrice;
    const totalSlots = BUILDER_CATEGORIES.length;

    const suggestions: string[] = [];

    if (hasLocks && lockedTotalPrice > budgetVnd) {
      suggestions.push(
        `Chỉ riêng ${lockedResolved.length} linh kiện bạn đang khóa đã có tổng giá ${formatVND(lockedTotalPrice)}; khi ghép thêm ${totalSlots - lockedResolved.length} nhóm còn lại cần tối thiểu ${formatVND(minRequiredPrice)} (đang thiếu ${formatVND(shortfall)}).`
      );
    } else {
      suggestions.push(
        `Nâng ngân sách thêm ${formatVND(shortfall)} (lên tối thiểu ${formatVND(minRequiredPrice)}) để đủ cấu hình 8 món tương thích ${lockedSummaryLabel ? `kèm ${lockedSummaryLabel}` : "rẻ nhất hiện tại"}.`
      );
    }

    if (canUnlockToFit && lockedSummaryLabel) {
      suggestions.push(
        `Gỡ bớt linh kiện đắt tiền trong danh sách khóa (${lockedSummaryLabel}) hoặc gỡ toàn bộ khóa (bộ 8 món tối thiểu toàn hệ thống chỉ từ ${formatVND(globalMin.totalPrice)}).`
      );
    } else if (request.priority === "gpu" || request.priority === "cpu") {
      suggestions.push(
        `Chuyển mục tiêu sang "Cân Bằng" hoặc dùng dòng VGA/CPU phổ thông (${globalMin.cpu.name} + ${globalMin.vga.name}) khi kinh phí đạt ${formatVND(globalMin.totalPrice)}.`
      );
    } else {
      suggestions.push(
        `Cân nhắc chọn tản nhiệt khí & vỏ Case tiết kiệm hoặc SSD 1TB / RAM 16GB để giảm chi phí ban đầu.`
      );
    }

    return {
      ok: false,
      reason: "insufficient_budget",
      budgetVnd,
      minRequiredPrice,
      shortfall,
      minBuildSelection: toSelection(resolvedConstraintMin),
      minBuildSummary: summarizeTuple(resolvedConstraintMin),
      globalMinPrice: globalMin.totalPrice,
      globalMinSelection: toSelection(globalMin),
      canUnlockToFit,
      lockedPartNames,
      lockedTotalPrice,
      lockedPartName: lockedSummaryLabel,
      conflicts: [],
      conflictingPartIds: [],
      suggestions,
    };
  }

  const vgaPct = Math.round(
    ((best.vga.cheapest_price ?? 0) / best.totalPrice) * 100
  );
  const cpuPct = Math.round(
    ((best.cpu.cheapest_price ?? 0) / best.totalPrice) * 100
  );
  const memPct = Math.round(
    (((best.ram.cheapest_price ?? 0) + (best.ssd.cheapest_price ?? 0)) /
      best.totalPrice) *
      100
  );

  const allocationSummary = `VGA ${vgaPct}% · CPU ${cpuPct}% · RAM & SSD ${memPct}%`;
  const totalSlots = BUILDER_CATEGORIES.length;
  const autoFilledCount = totalSlots - lockedResolved.length;

  let lockRationale: string;
  if (!hasLocks) {
    lockRationale = `Chưa khóa linh kiện nào — hệ thống tự động ghép cân bằng 8/8 món tối ưu trong ngân sách ${formatVND(budgetVnd)}.`;
  } else if (lockedResolved.length === totalSlots) {
    lockRationale = `Đã giữ cố định đủ ${totalSlots}/${totalSlots} linh kiện bạn chọn (${best.cpuP.socket} + ${best.cooler.name} + ${best.pcCase.name}).`;
  } else {
    lockRationale = `Đã giữ cố định ${lockedResolved.length} món (${lockedPartNames.join(", ")}) và tự ghép ${autoFilledCount} nhóm còn lại gồm ${best.cooler.name} + ${best.pcCase.name}.`;
  }

  const lockPrefix =
    hasLocks && request.priority !== "lock"
      ? `[Giữ ${lockedResolved.length} món khóa: ${lockedPartNames.join(", ")}] `
      : "";

  const rationaleMap: Record<AutoBuildPriority, string> = {
    gpu: `${lockPrefix}Dồn ${vgaPct}% ngân sách cho ${best.vga.name} (${best.gpuP.vramGb}GB VRAM), kèm ${best.cpu.name}, ${best.cooler.name}, ${best.pcCase.name} và nguồn ${best.psuP.watts}W.`,
    cpu: `${lockPrefix}Ưu tiên ${best.cpu.name} (${best.cpuP.cores} nhân / ${best.cpuP.threads} luồng) + ${best.cooler.name} + ${best.mb.name} trong vỏ ${best.pcCase.name}.`,
    "ram-ssd": `${lockPrefix}Đảm bảo ${best.ram.name} và ${best.ssd.name} tốc độ cao trước khi cân đối sang ${best.cpu.name} + ${best.vga.name} + ${best.cooler.name}.`,
    balanced: `${lockPrefix}Cân bằng tối ưu 8 món giữa ${best.cpu.name}, ${best.vga.name}, ${best.ramP.capacityGb}GB RAM, ${best.cooler.name} và ${best.pcCase.name}.`,
    lock: lockRationale,
  };

  return {
    ok: true,
    selection: toSelection(best),
    totalPrice: best.totalPrice,
    remainingBudget: Math.max(0, budgetVnd - best.totalPrice),
    priority: request.priority,
    lockedPartNames,
    lockedTotalPrice,
    autoFilledCount,
    lockedPartName: lockedSummaryLabel,
    allocationSummary,
    rationale: rationaleMap[request.priority],
  };
}
