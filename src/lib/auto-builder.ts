import { formatVND } from "./format";
import {
  BUDGET_TIER_HIGH_ALL,
  BUILDER_CATEGORIES,
  checkCaseCompatibleFast,
  checkMainboardAdequateFast,
  checkPsuAdequateFast,
  checkRamAdequateFast,
  getRecommendedMbExamples,
  inferCaseProfile,
  inferCoolerProfile,
  inferCpuProfile,
  inferGpuProfile,
  inferMbProfile,
  inferMonitorProfile,
  inferPsuProfile,
  inferRamProfile,
  inferSsdProfile,
  isAirflowCaseForHighTier,
  isCoolerAdequateForCpu,
  isSsdAdequateForBuild,
  type BuildSelection,
  type CaseProfile,
  type CoolerProfile,
  type CpuProfile,
  type GpuProfile,
  type MbProfile,
  type MonitorProfile,
  type MonitorResolution,
  type PsuProfile,
  type RamProfile,
  type SsdProfile,
} from "./pc-builder";
import type { BuilderCategory, TrackedComponent } from "./types";

export type AutoBuildPriority = "gpu" | "cpu" | "ram-ssd" | "balanced" | "lock";

export interface PriorityOption {
  id: AutoBuildPriority;
  label: string;
  shortLabel: string;
  description: string;
}

export const QUICK_BUDGETS = [
  15_000_000,
  20_000_000,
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
  targetBudgetVnd?: number;
  minBudgetVnd?: number;
  needsHighVram?: boolean;
  preferredCpuVendor?: "Intel" | "AMD";
  minGpuVramGb?: number;
  minCpuCores?: number;
  minCpuComposite?: number;
  minCpuGamingIndex?: number;
  minCoolerScore?: number;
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

interface PriceEntry<T> {
  comp: TrackedComponent;
  price: number;
  prof: T;
}

interface CoolerCasePair {
  cooler: PriceEntry<CoolerProfile>;
  pcCase: PriceEntry<CaseProfile>;
  pairPrice: number;
}

interface CpuMbPair extends CoolerCasePair {
  coolingBonus: number;
}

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
    if (coolerP.type === "aio-360") return 5.5;
    if (coolerP.type === "aio-240") return 3.5;
    return 1.5;
  }
  if (cpuP.requiresDualTowerOrAio || cpuP.tdpW >= 105) {
    if (coolerP.type === "air-dual" || coolerP.type === "aio-240") return 4.5;
    if (coolerP.type === "aio-360") return 3.5;
    return 0;
  }
  if (coolerP.type === "air-single") return 2.5;
  if (coolerP.type === "air-dual") return 1.5;
  return 0.5;
}

function computePairCoolingBonus(
  cpuP: CpuProfile,
  coolerP: CoolerProfile,
  caseP: CaseProfile
): number {
  return (
    getCoolerTdpBonus(cpuP, coolerP) +
    coolerP.coolingScore * 0.025 +
    caseP.airflowScore * 0.02 +
    (isAirflowCaseForHighTier(caseP) ? 1.5 : 0)
  );
}

function scoreCoreBase(
  cpuP: CpuProfile,
  gpuP: GpuProfile,
  mbP: MbProfile,
  ramP: RamProfile,
  ssdP: SsdProfile,
  psuP: PsuProfile,
  priority: AutoBuildPriority,
  budgetVnd: number,
  needsHighVram = false
): number {
  const gpuScore =
    gpuP.gamingScore * 0.5 +
    Math.min(32, (gpuP.vramGb / 16) * 25) +
    Math.min(28, (gpuP.blenderOptixScore / 11800) * 25);

  const cpuScore = cpuP.gamingIndex * 0.5 + cpuP.multiCoreIndex * 0.5;
  const mbVrmSynergy =
    cpuP.vrmTierRequired === "high" && mbP.tier === "High-End"
      ? 10
      : cpuP.vrmTierRequired === "mid" && mbP.tier !== "Entry"
        ? 4
        : 0;
  const mbScore =
    (mbP.tier === "High-End"
      ? 95
      : mbP.tier === "Mainstream"
        ? mbP.socket === "AM5" || mbP.socket === "LGA1851"
          ? 80
          : 72
        : 60) + mbVrmSynergy;

  const isModernDdr5 =
    (mbP.socket === "AM5" || mbP.socket === "LGA1851") && ramP.type === "DDR5";
  const isLegacyDdr4 = mbP.socket === "AM4" || ramP.type === "DDR4";
  const platformBonus =
    budgetVnd >= 30_000_000
      ? isModernDdr5
        ? 9
        : isLegacyDdr4
          ? -6
          : 0
      : budgetVnd >= 28_000_000 && isModernDdr5
        ? 4
        : 0;

  let vramNeedBonus = 0;
  if (needsHighVram) {
    if (gpuP.vramGb >= 16) {
      vramNeedBonus = 8 + (gpuP.vendor === "NVIDIA" ? 3 : 0);
    } else if (gpuP.vramGb >= 12) {
      vramNeedBonus = 2;
    } else if (budgetVnd >= 28_000_000) {
      vramNeedBonus = -5;
    }
  }

  const ramScore =
    (ramP.capacityGb >= 64 ? 100 : ramP.capacityGb >= 32 ? 80 : 42) -
    (ramP.isDualChannel ? 0 : 14);

  const ssdScore =
    (ssdP.capacityTb >= 2
      ? 100
      : ssdP.gen4HighSpeed
        ? 84
        : ssdP.capacityTb >= 1
          ? 68
          : 46) + (budgetVnd >= 45_000_000 && ssdP.capacityTb >= 2 ? 6 : 0);

  const psuScore =
    (psuP.efficiency === "Gold" ? 90 : 65) +
    (gpuP.minPsuWatts >= 850 && psuP.watts >= gpuP.minPsuWatts ? 6 : 0);

  const gpuCpuGap = Math.abs(gpuP.gamingScore - cpuP.gamingIndex);
  const ramBottleneck =
    (!ramP.isDualChannel ? 10 : 0) +
    (ramP.capacityGb <= 16 && (gpuP.gamingScore >= 75 || cpuP.multiCoreIndex >= 80)
      ? 8
      : 0);
  const entryCpuFlagshipGpuPenalty =
    cpuP.gamingIndex <= 58 && gpuP.gamingScore >= 82 ? 18 : 0;
  const bottleneckPenalty =
    Math.max(0, gpuCpuGap - 18) * 0.85 +
    ramBottleneck +
    entryCpuFlagshipGpuPenalty;

  let baseScore: number;
  switch (priority) {
    case "gpu":
      baseScore =
        gpuScore * 0.56 +
        cpuP.gamingIndex * 0.16 +
        ramScore * 0.1 +
        ssdScore * 0.06 +
        mbScore * 0.06 +
        psuScore * 0.06 -
        bottleneckPenalty * 0.5;
      break;
    case "cpu":
      baseScore =
        cpuP.multiCoreIndex * 0.34 +
        cpuP.gamingIndex * 0.24 +
        mbScore * 0.14 +
        ramScore * 0.12 +
        gpuScore * 0.1 +
        ssdScore * 0.04 +
        psuScore * 0.02 -
        bottleneckPenalty * 0.4;
      break;
    case "ram-ssd":
      baseScore =
        ramScore * 0.38 +
        ssdScore * 0.28 +
        cpuP.multiCoreIndex * 0.14 +
        gpuScore * 0.12 +
        mbScore * 0.04 +
        psuScore * 0.04 -
        bottleneckPenalty * 0.4;
      break;
    case "lock":
      baseScore =
        gpuScore * 0.28 +
        cpuScore * 0.28 +
        ramScore * 0.18 +
        ssdScore * 0.1 +
        mbScore * 0.08 +
        psuScore * 0.08 -
        bottleneckPenalty * 0.9;
      break;
    case "balanced":
    default:
      baseScore =
        gpuScore * 0.3 +
        cpuScore * 0.28 +
        ramScore * 0.16 +
        ssdScore * 0.1 +
        mbScore * 0.08 +
        psuScore * 0.08 -
        bottleneckPenalty * 1.1;
      break;
  }

  return baseScore + platformBonus + vramNeedBonus;
}

function findLowestCostCompatibleTuple(
  cpus: PriceEntry<CpuProfile>[],
  mbs: PriceEntry<MbProfile>[],
  rams: PriceEntry<RamProfile>[],
  vgas: PriceEntry<GpuProfile>[],
  psus: PriceEntry<PsuProfile>[],
  ssds: PriceEntry<SsdProfile>[],
  pairs: CoolerCasePair[],
  minTierBudget: number,
  allowMidLga1700Ddr4: boolean,
  skipMbTier: boolean,
  skipRamTier: boolean,
  skipPsuTier: boolean,
  skipSsdTier: boolean,
  skipCaseTier: boolean
): TupleCandidate | null {
  if (
    cpus.length === 0 ||
    mbs.length === 0 ||
    rams.length === 0 ||
    vgas.length === 0 ||
    psus.length === 0 ||
    ssds.length === 0 ||
    pairs.length === 0
  ) {
    return null;
  }

  const minMb = mbs[0].price;
  const minRam = rams[0].price;
  const minVga = vgas[0].price;
  const minPsu = psus[0].price;
  const minSsd = ssds[0].price;
  const minPair = pairs[0].pairPrice;

  let bestMin: TupleCandidate | null = null;
  let bestMinPrice = Infinity;

  for (const cpu of cpus) {
    if (
      cpu.price + minMb + minRam + minVga + minPsu + minSsd + minPair >=
      bestMinPrice
    ) {
      break;
    }

    for (const mb of mbs) {
      if (
        cpu.price + mb.price + minRam + minVga + minPsu + minSsd + minPair >=
        bestMinPrice
      ) {
        break;
      }
      if (cpu.prof.socket !== mb.prof.socket) continue;
      if (cpu.prof.vrmTierRequired !== "entry" && mb.prof.tier === "Entry") {
        continue;
      }

      for (const ram of rams) {
        if (
          cpu.price + mb.price + ram.price + minVga + minPsu + minSsd + minPair >=
          bestMinPrice
        ) {
          break;
        }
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

        for (const vga of vgas) {
          if (
            cpu.price +
              mb.price +
              ram.price +
              vga.price +
              minPsu +
              minSsd +
              minPair >=
            bestMinPrice
          ) {
            break;
          }
          const minBaseWatts = cpu.prof.tdpW + vga.prof.tdpW + 150;

          for (const psu of psus) {
            if (
              cpu.price +
                mb.price +
                ram.price +
                vga.price +
                psu.price +
                minSsd +
                minPair >=
              bestMinPrice
            ) {
              break;
            }
            if (psu.prof.watts < minBaseWatts) continue;

            for (const ssd of ssds) {
              const corePrice =
                cpu.price +
                mb.price +
                ram.price +
                vga.price +
                psu.price +
                ssd.price;
              if (corePrice + minPair >= bestMinPrice) {
                break;
              }

              for (const pair of pairs) {
                const totalPrice = corePrice + pair.pairPrice;
                if (totalPrice >= bestMinPrice) break;

                if (
                  pair.cooler.prof.radiatorMm > 0 &&
                  psu.prof.watts < minBaseWatts + 15
                ) {
                  continue;
                }
                if (!isCoolerAdequateForCpu(cpu.prof, pair.cooler.prof)) {
                  continue;
                }
                if (
                  !checkCaseCompatibleFast(
                    pair.pcCase.prof,
                    mb.prof,
                    vga.prof,
                    pair.cooler.prof
                  )
                ) {
                  continue;
                }

                const tierBudget =
                  totalPrice > minTierBudget ? totalPrice : minTierBudget;

                if (
                  !skipMbTier &&
                  !checkMainboardAdequateFast(
                    cpu.prof,
                    mb.prof,
                    allowMidLga1700Ddr4,
                    tierBudget
                  )
                ) {
                  continue;
                }
                if (
                  !skipRamTier &&
                  !checkRamAdequateFast(cpu.prof, ram.prof, tierBudget)
                ) {
                  continue;
                }
                if (
                  !skipPsuTier &&
                  !checkPsuAdequateFast(
                    cpu.prof,
                    vga.prof,
                    psu.prof,
                    tierBudget
                  )
                ) {
                  continue;
                }
                if (
                  !skipSsdTier &&
                  !isSsdAdequateForBuild(ssd.prof, tierBudget)
                ) {
                  continue;
                }
                if (
                  !skipCaseTier &&
                  tierBudget >= BUDGET_TIER_HIGH_ALL &&
                  !isAirflowCaseForHighTier(pair.pcCase.prof)
                ) {
                  continue;
                }

                bestMinPrice = totalPrice;
                bestMin = {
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
          }
        }
      }
    }
  }

  return bestMin;
}

export function computeCpuPowerScore(cpu: CpuProfile): number {
  return cpu.gamingIndex * 0.55 + cpu.multiCoreIndex * 0.45;
}

function isHighEndVga(vga: PriceEntry<GpuProfile>): boolean {
  if (vga.prof.gamingScore >= 88) return true;
  return /4080|5070-ti|5080|5090|9070-xt/.test(vga.comp.id.toLowerCase());
}

function isCpuAdequateForHighEndVga(cpu: PriceEntry<CpuProfile>): boolean {
  if (cpu.prof.cores < 8) return false;
  const id = cpu.comp.id.toLowerCase();
  if (id.includes("x3d") || /ultra-[79]|265k|270k|285k/.test(id)) return true;
  return cpu.prof.gamingIndex >= 85 || cpu.prof.multiCoreIndex >= 80;
}

export function autoBuildPc(
  request: AutoBuildRequest,
  components: TrackedComponent[]
): AutoBuildResult {
  const budgetVnd = Math.max(0, Math.round(request.budgetVnd));
  const targetBudgetVnd =
    request.targetBudgetVnd && request.targetBudgetVnd > 0
      ? Math.round(request.targetBudgetVnd)
      : budgetVnd;
  const minBudgetVnd =
    request.minBudgetVnd && request.minBudgetVnd > 0
      ? Math.min(budgetVnd, Math.round(request.minBudgetVnd))
      : 0;
  const needsHighVram = Boolean(request.needsHighVram);
  const preferredCpuVendor = request.preferredCpuVendor;
  const minGpuVramGb = request.minGpuVramGb ?? 0;
  const minCpuCores = request.minCpuCores ?? 0;
  const minCpuComposite = request.minCpuComposite ?? 0;
  const minCpuGamingIndex = request.minCpuGamingIndex ?? 0;
  const minCoolerScore = request.minCoolerScore ?? 0;
  const byCategory: Record<BuilderCategory, TrackedComponent[]> = {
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
    if (
      c.category !== "Monitor" &&
      c.cheapest_price !== null &&
      c.cheapest_price > 0
    ) {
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

  const cpuEntries: PriceEntry<CpuProfile>[] = byCategory.CPU.map((c) => ({
    comp: c,
    price: c.cheapest_price ?? 0,
    prof: inferCpuProfile(c),
  })).sort((a, b) => a.price - b.price);

  const mbEntries: PriceEntry<MbProfile>[] = byCategory.Mainboard.map((c) => ({
    comp: c,
    price: c.cheapest_price ?? 0,
    prof: inferMbProfile(c),
  })).sort((a, b) => a.price - b.price);

  const ramEntries: PriceEntry<RamProfile>[] = byCategory.RAM.map((c) => ({
    comp: c,
    price: c.cheapest_price ?? 0,
    prof: inferRamProfile(c),
  })).sort((a, b) => a.price - b.price);

  const vgaEntries: PriceEntry<GpuProfile>[] = byCategory.VGA.map((c) => ({
    comp: c,
    price: c.cheapest_price ?? 0,
    prof: inferGpuProfile(c),
  })).sort((a, b) => a.price - b.price);

  const ssdEntries: PriceEntry<SsdProfile>[] = byCategory.SSD.map((c) => ({
    comp: c,
    price: c.cheapest_price ?? 0,
    prof: inferSsdProfile(c),
  })).sort((a, b) => a.price - b.price);

  const psuEntries: PriceEntry<PsuProfile>[] = byCategory.PSU.map((c) => ({
    comp: c,
    price: c.cheapest_price ?? 0,
    prof: inferPsuProfile(c),
  })).sort((a, b) => a.price - b.price);

  const coolerEntries: PriceEntry<CoolerProfile>[] = byCategory.Cooler.map(
    (c) => ({
      comp: c,
      price: c.cheapest_price ?? 0,
      prof: inferCoolerProfile(c),
    })
  ).sort((a, b) => a.price - b.price);

  const caseEntries: PriceEntry<CaseProfile>[] = byCategory.Case.map((c) => ({
    comp: c,
    price: c.cheapest_price ?? 0,
    prof: inferCaseProfile(c),
  })).sort((a, b) => a.price - b.price);

  const coolerCasePairs: CoolerCasePair[] = [];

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

  const lockedByCategory: Partial<Record<BuilderCategory, TrackedComponent>> =
    {};

  for (const id of requestedLockIds) {
    const found = components.find(
      (c) =>
        c.id === id &&
        c.category !== "Monitor" &&
        c.cheapest_price !== null &&
        c.cheapest_price > 0
    );
    if (found && found.category !== "Monitor") {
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

  const lockCpuId = lockedByCategory.CPU?.id;
  const lockMbId = lockedByCategory.Mainboard?.id;
  const lockRamId = lockedByCategory.RAM?.id;
  const lockVgaId = lockedByCategory.VGA?.id;
  const lockSsdId = lockedByCategory.SSD?.id;
  const lockPsuId = lockedByCategory.PSU?.id;
  const lockCoolerId = lockedByCategory.Cooler?.id;
  const lockCaseId = lockedByCategory.Case?.id;

  const lockedRamIsDdr4 = lockedByCategory.RAM
    ? inferRamProfile(lockedByCategory.RAM).type === "DDR4"
    : false;
  const allowMidLga1700Ddr4 =
    lockedRamIsDdr4 ||
    Boolean(
      lockMbId &&
        lockedByCategory.Mainboard &&
        inferMbProfile(lockedByCategory.Mainboard).ramSupport === "DDR4"
    );

  const searchCpus = lockCpuId
    ? cpuEntries.filter((c) => c.comp.id === lockCpuId)
    : cpuEntries.filter((c) => {
        if (preferredCpuVendor === "Intel") {
          if (c.prof.socket !== "LGA1700" && c.prof.socket !== "LGA1851") {
            return false;
          }
        } else if (preferredCpuVendor === "AMD") {
          if (c.prof.socket !== "AM4" && c.prof.socket !== "AM5") {
            return false;
          }
        }
        if (
          minCpuCores > 0 ||
          minCpuComposite > 0 ||
          minCpuGamingIndex > 0
        ) {
          const power = computeCpuPowerScore(c.prof);
          if (
            c.prof.cores < minCpuCores ||
            power < minCpuComposite ||
            c.prof.gamingIndex < minCpuGamingIndex
          ) {
            return false;
          }
        }
        return true;
      });
  const searchMbs = lockMbId
    ? mbEntries.filter((m) => m.comp.id === lockMbId)
    : mbEntries;
  const searchRams = lockRamId
    ? ramEntries.filter((r) => r.comp.id === lockRamId)
    : ramEntries;
  const searchVgas = lockVgaId
    ? vgaEntries.filter((v) => v.comp.id === lockVgaId)
    : minGpuVramGb > 0
      ? vgaEntries.filter((v) => v.prof.vramGb >= minGpuVramGb)
      : vgaEntries;
  const searchPsus = lockPsuId
    ? psuEntries.filter((p) => p.comp.id === lockPsuId)
    : psuEntries;
  const searchSsds = lockSsdId
    ? ssdEntries.filter((s) => s.comp.id === lockSsdId)
    : ssdEntries;

  const filteredCoolerCasePairs = hasLocks
    ? coolerCasePairs.filter(
        (pair) =>
          (!lockCoolerId || pair.cooler.comp.id === lockCoolerId) &&
          (!lockCaseId || pair.pcCase.comp.id === lockCaseId)
      )
    : coolerCasePairs;

  const affordSsds = lockSsdId
    ? searchSsds
    : searchSsds.filter((s) => isSsdAdequateForBuild(s.prof, targetBudgetVnd));
  const basePairs =
    lockCaseId || targetBudgetVnd < BUDGET_TIER_HIGH_ALL
      ? filteredCoolerCasePairs
      : filteredCoolerCasePairs.filter((p) =>
          isAirflowCaseForHighTier(p.pcCase.prof)
        );
  const affordPairs =
    !lockCoolerId && minCoolerScore > 0
      ? basePairs.filter((p) => p.cooler.prof.coolingScore >= minCoolerScore)
      : basePairs;

  let best: TupleCandidate | null = null;
  let bestScore = -Infinity;

  // Pass 1: exact branch-and-bound search over affordable 8-part builds
  if (
    budgetVnd > 0 &&
    searchCpus.length > 0 &&
    searchMbs.length > 0 &&
    searchRams.length > 0 &&
    searchVgas.length > 0 &&
    searchPsus.length > 0 &&
    affordSsds.length > 0 &&
    affordPairs.length > 0
  ) {
    const minMbPrice = searchMbs[0].price;
    const minRamPrice = searchRams[0].price;
    const minVgaPrice = searchVgas[0].price;
    const minPsuPrice = searchPsus[0].price;
    const minSsdPrice = affordSsds[0].price;
    const minPairPrice = affordPairs[0].pairPrice;

    for (const cpu of searchCpus) {
      if (
        cpu.price +
          minMbPrice +
          minRamPrice +
          minVgaPrice +
          minPsuPrice +
          minSsdPrice +
          minPairPrice >
        budgetVnd
      ) {
        break;
      }

      const cpuPairs: CpuMbPair[] = [];
      for (const p of affordPairs) {
        if (isCoolerAdequateForCpu(cpu.prof, p.cooler.prof)) {
          cpuPairs.push({
            cooler: p.cooler,
            pcCase: p.pcCase,
            pairPrice: p.pairPrice,
            coolingBonus: computePairCoolingBonus(
              cpu.prof,
              p.cooler.prof,
              p.pcCase.prof
            ),
          });
        }
      }
      if (cpuPairs.length === 0) continue;

      for (const mb of searchMbs) {
        if (
          cpu.price +
            mb.price +
            minRamPrice +
            minVgaPrice +
            minPsuPrice +
            minSsdPrice +
            minPairPrice >
          budgetVnd
        ) {
          break;
        }
        if (cpu.prof.socket !== mb.prof.socket) continue;
        if (cpu.prof.vrmTierRequired !== "entry" && mb.prof.tier === "Entry") {
          continue;
        }
        if (
          !lockMbId &&
          !checkMainboardAdequateFast(
            cpu.prof,
            mb.prof,
            allowMidLga1700Ddr4,
            targetBudgetVnd
          )
        ) {
          continue;
        }

        const mbPairs: CpuMbPair[] = [];
        let mbMaxGpuLen = 0;
        let mbMaxCooling = -Infinity;
        for (const p of cpuPairs) {
          if (
            mb.prof.formFactor !== "ATX" ||
            p.pcCase.prof.maxFormFactor === "ATX"
          ) {
            mbPairs.push(p);
            if (p.pcCase.prof.maxGpuLengthMm > mbMaxGpuLen) {
              mbMaxGpuLen = p.pcCase.prof.maxGpuLengthMm;
            }
            if (p.coolingBonus > mbMaxCooling) {
              mbMaxCooling = p.coolingBonus;
            }
          }
        }
        if (mbPairs.length === 0) continue;

        const mbMinPairPrice = mbPairs[0].pairPrice;
        if (
          cpu.price +
            mb.price +
            minRamPrice +
            minVgaPrice +
            minPsuPrice +
            minSsdPrice +
            mbMinPairPrice >
          budgetVnd
        ) {
          continue;
        }

        const maxBudgetFitBonus = minBudgetVnd > 0 ? 68 : 4;
        const pairUpperBound =
          mbMaxCooling + maxBudgetFitBonus + (request.priority === "gpu" ? 6 : 0);

        for (const ram of searchRams) {
          if (
            cpu.price +
              mb.price +
              ram.price +
              minVgaPrice +
              minPsuPrice +
              minSsdPrice +
              mbMinPairPrice >
            budgetVnd
          ) {
            break;
          }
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
          if (
            !lockRamId &&
            !checkRamAdequateFast(cpu.prof, ram.prof, targetBudgetVnd)
          ) {
            continue;
          }

          for (const vga of searchVgas) {
            if (
              cpu.price +
                mb.price +
                ram.price +
                vga.price +
                minPsuPrice +
                minSsdPrice +
                mbMinPairPrice >
              budgetVnd
            ) {
              break;
            }
            const highEndVga = isHighEndVga(vga);
            if (!lockCpuId && highEndVga && !isCpuAdequateForHighEndVga(cpu)) {
              continue;
            }
            if (vga.prof.lengthMm > mbMaxGpuLen) continue;
            const minBaseWatts = cpu.prof.tdpW + vga.prof.tdpW + 150;

            for (const psu of searchPsus) {
              if (
                cpu.price +
                  mb.price +
                  ram.price +
                  vga.price +
                  psu.price +
                  minSsdPrice +
                  mbMinPairPrice >
                budgetVnd
              ) {
                break;
              }
              if (psu.prof.watts < minBaseWatts) continue;
              if (
                !lockPsuId &&
                !checkPsuAdequateFast(
                  cpu.prof,
                  vga.prof,
                  psu.prof,
                  targetBudgetVnd
                )
              ) {
                continue;
              }
              const psuAllowsAio = psu.prof.watts >= minBaseWatts + 15;

              for (const ssd of affordSsds) {
                const corePrice =
                  cpu.price +
                  mb.price +
                  ram.price +
                  vga.price +
                  psu.price +
                  ssd.price;
                if (corePrice + mbMinPairPrice > budgetVnd) {
                  break;
                }

                const coreBaseScore = scoreCoreBase(
                  cpu.prof,
                  vga.prof,
                  mb.prof,
                  ram.prof,
                  ssd.prof,
                  psu.prof,
                  request.priority,
                  targetBudgetVnd,
                  needsHighVram
                );
                if (coreBaseScore + pairUpperBound <= bestScore - 1e-9) {
                  continue;
                }

                for (const pair of mbPairs) {
                  const totalPrice = corePrice + pair.pairPrice;
                  if (totalPrice > budgetVnd) {
                    break;
                  }
                  if (
                    !lockCoolerId &&
                    highEndVga &&
                    pair.cooler.prof.type === "air-single"
                  ) {
                    continue;
                  }
                  if (pair.cooler.prof.radiatorMm > 0 && !psuAllowsAio) {
                    continue;
                  }
                  if (pair.pcCase.prof.maxGpuLengthMm < vga.prof.lengthMm) {
                    continue;
                  }

                  let budgetFitBonus: number;
                  if (minBudgetVnd > 0) {
                    const inBand =
                      totalPrice >= minBudgetVnd && totalPrice <= budgetVnd;
                    const relError =
                      Math.abs(totalPrice - targetBudgetVnd) /
                      Math.max(1, targetBudgetVnd);
                    const proximityBonus = Math.max(0, 1 - relError / 0.08) * 8;
                    const farDeviationPenalty =
                      relError > 0.05 ? (relError - 0.05) * 80 : 0;
                    const overshootPenalty =
                      totalPrice > targetBudgetVnd
                        ? ((totalPrice - targetBudgetVnd) /
                            Math.max(1, targetBudgetVnd)) *
                          40
                        : 0;
                    budgetFitBonus =
                      (inBand ? 60 : 0) +
                      proximityBonus -
                      farDeviationPenalty -
                      overshootPenalty;
                  } else {
                    budgetFitBonus = Math.min(1, totalPrice / budgetVnd) * 4;
                  }

                  let vgaShareBonus = 0;
                  if (request.priority === "gpu") {
                    const vgaShare = vga.price / Math.max(1, totalPrice);
                    vgaShareBonus =
                      vgaShare >= 0.4 && vgaShare <= 0.6
                        ? 6
                        : vgaShare >= 0.33
                          ? 2
                          : 0;
                  }

                  const score =
                    coreBaseScore +
                    pair.coolingBonus +
                    budgetFitBonus +
                    vgaShareBonus;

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

  // Pass 2: only runs when no affordable build matched (conflict / insufficient_budget)
  if (!best) {
    const globalMin = findLowestCostCompatibleTuple(
      cpuEntries,
      mbEntries,
      ramEntries,
      vgaEntries,
      psuEntries,
      ssdEntries,
      coolerCasePairs,
      0,
      false,
      false,
      false,
      false,
      false,
      false
    );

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

    const constraintMin = hasLocks
      ? findLowestCostCompatibleTuple(
          searchCpus,
          searchMbs,
          searchRams,
          searchVgas,
          searchPsus,
          searchSsds,
          filteredCoolerCasePairs,
          budgetVnd,
          allowMidLga1700Ddr4,
          Boolean(lockMbId),
          Boolean(lockRamId),
          Boolean(lockPsuId),
          Boolean(lockSsdId),
          Boolean(lockCaseId)
        )
      : budgetVnd <= globalMin.totalPrice
        ? globalMin
        : (findLowestCostCompatibleTuple(
            cpuEntries,
            mbEntries,
            ramEntries,
            vgaEntries,
            psuEntries,
            ssdEntries,
            coolerCasePairs,
            budgetVnd,
            allowMidLga1700Ddr4,
            false,
            false,
            false,
            false,
            false
          ) ?? globalMin);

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
    } else if (
      lockedCpu &&
      lockedMb &&
      cpuP &&
      mbP &&
      cpuP.vrmTierRequired !== "entry" &&
      mbP.tier === "Entry"
    ) {
      conflicts.push(
        `${lockedMb.name} thuộc phân khúc phổ thông (VRM yếu), không đủ cấp điện ổn định cho ${lockedCpu.name}. Hãy chọn từ ${getRecommendedMbExamples(cpuP.socket)} trở lên.`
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

  const ramChannelNote = `${best.ramP.capacityGb}GB ${best.ramP.type}${best.ramP.isDualChannel ? " Dual-Channel" : ""}`;
  const psuLabel = `${best.psuP.watts}W ${best.psuP.efficiency}`;

  const rationaleMap: Record<AutoBuildPriority, string> = {
    gpu: `${lockPrefix}Dồn ${vgaPct}% ngân sách cho ${best.vga.name} (${best.gpuP.vramGb}GB VRAM) đi kèm ${best.cpu.name}, Main ${best.mb.name} (VRM ${best.mbP.tier}), RAM ${ramChannelNote}, tản ${best.cooler.name}, nguồn ${psuLabel} và vỏ ${best.pcCase.name}.`,
    cpu: `${lockPrefix}Ưu tiên ${best.cpu.name} (${best.cpuP.cores} nhân / ${best.cpuP.threads} luồng) + Main ${best.mb.name} (VRM ${best.mbP.tier}) + RAM ${ramChannelNote}, tản ${best.cooler.name} và nguồn ${psuLabel} trong vỏ ${best.pcCase.name}.`,
    "ram-ssd": `${lockPrefix}Đảm bảo ${ramChannelNote} và ${best.ssd.name} tốc độ cao trước khi cân đối sang ${best.cpu.name}, ${best.vga.name}, tản ${best.cooler.name} và nguồn ${psuLabel}.`,
    balanced: `${lockPrefix}Đồng bộ chuẩn 8 món: ${best.cpu.name} + Main VRM ${best.mbP.tier} (${best.mb.name}), ${ramChannelNote}, ${best.vga.name}, ${best.ssd.name}, nguồn ${psuLabel}, tản ${best.cooler.name} và vỏ ${best.pcCase.name}.`,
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

export type MonitorWorkloadFocus =
  | "fps"
  | "mixed-fps-ai"
  | "ai-creator"
  | "dev-work"
  | "balanced";

export interface RecommendMonitorRequest {
  vgaComp?: TrackedComponent;
  pcBuildPrice: number;
  workload: MonitorWorkloadFocus;
  targetMonitorBudgetVnd?: number;
  maxMonitorBudgetVnd?: number;
  preferredResolution?: MonitorResolution | null;
  minRefreshHz?: number | null;
  limit?: number;
}

export interface MonitorRecommendation {
  monitor: TrackedComponent;
  profile: MonitorProfile;
  roleLabel: string;
  reason: string;
  score: number;
}

export function canVgaDrive4KGaming(vgaComp?: TrackedComponent): boolean {
  if (!vgaComp) return false;
  const id = vgaComp.id.toLowerCase();
  if (/4070|4080|4090|5070|5080|5090|9070|7900/.test(id)) {
    return true;
  }
  if (
    /1650|2060|3050|3060|3070|4060|5050|5060|6600|6750|7600|7700|9060/.test(
      id
    )
  ) {
    return false;
  }
  return inferGpuProfile(vgaComp).gamingScore >= 78;
}

function buildMonitorReason(
  mon: TrackedComponent,
  prof: MonitorProfile,
  workload: MonitorWorkloadFocus,
  vgaName: string
): string {
  const resText =
    prof.resolution === "4K"
      ? "độ phân giải 4K sắc nét"
      : prof.resolution === "1440p"
        ? "độ phân giải 2K QHD"
        : "độ phân giải Full HD dễ kéo FPS";
  const panelText = `${prof.panel} ${prof.refreshHz}Hz (${prof.colorGamutLabel})`;

  if (workload === "fps") {
    return `${mon.name} dùng tấm nền ${panelText} với ${resText}, giúp khai thác tối đa tốc độ khung hình của ${vgaName} trong game FPS và AAA.`;
  }
  if (workload === "mixed-fps-ai") {
    return `${mon.name} sở hữu ${resText}, ${panelText}${prof.ergonomicPivot ? " cùng chân đế xoay dọc tiện code" : ""} — cân bằng mượt mà cả chiến FPS lẫn làm AI / đồ họa.`;
  }
  if (workload === "ai-creator") {
    return `${mon.name} cho ${resText}, tấm nền ${panelText}${prof.usbCPowerDelivery ? " và cổng USB-C cấp nguồn" : ""}, hiển thị chuẩn màu cho Blender 3D, chỉnh sửa ảnh/video và Local AI.`;
  }
  if (workload === "dev-work") {
    return `${mon.name} (${prof.sizeInch}" ${resText}, ${panelText}${prof.ergonomicPivot ? ", chân đế xoay dọc công thái học" : ""}) giúp hiển thị nhiều dòng code, tài liệu rõ nét và đỡ mỏi mắt.`;
  }
  return `${mon.name} kết hợp ${resText} và ${panelText}, tương xứng với sức mạnh ${vgaName} cho nhu cầu làm việc lẫn giải trí hằng ngày.`;
}

function isMonitorCompliantForBuild(
  prof: MonitorProfile,
  vgaCan4K: boolean,
  vgaScore: number,
  pcBuildPrice: number,
  workload: MonitorWorkloadFocus
): boolean {
  const isGamingFocus =
    workload === "fps" ||
    workload === "mixed-fps-ai" ||
    workload === "balanced";

  // Không gợi ý màn 4K gaming cho VGA yếu dưới RTX 4070 / RX 9070
  if (!vgaCan4K && prof.resolution === "4K") {
    if (prof.refreshHz >= 120 || isGamingFocus) return false;
  }

  // Không gợi ý màn 1080p <= 120Hz (60/75/100/120Hz) cho dàn gaming từ 30 triệu trở lên
  if (
    pcBuildPrice >= 30_000_000 &&
    isGamingFocus &&
    prof.resolution === "1080p" &&
    prof.refreshHz <= 120
  ) {
    return false;
  }

  // Không gợi ý màn 1080p nói chung nếu VGA đã từ phân khúc 2K (>= 67) và PC >= 30 triệu cho gaming/mixed
  if (
    pcBuildPrice >= 30_000_000 &&
    (workload === "fps" || workload === "mixed-fps-ai") &&
    vgaScore >= 66 &&
    prof.resolution === "1080p"
  ) {
    return false;
  }

  return true;
}

export function scoreMonitorForBuild(
  mon: TrackedComponent,
  prof: MonitorProfile,
  req: {
    vgaComp?: TrackedComponent;
    pcBuildPrice: number;
    workload: MonitorWorkloadFocus;
    targetMonitorBudgetVnd?: number;
    preferredResolution?: MonitorResolution | null;
    minRefreshHz?: number | null;
  }
): number {
  const price = mon.cheapest_price ?? 0;
  const gpuP = req.vgaComp ? inferGpuProfile(req.vgaComp) : null;
  const vgaScore = gpuP?.gamingScore ?? (req.pcBuildPrice >= 45_000_000 ? 84 : req.pcBuildPrice >= 30_000_000 ? 74 : 56);
  const vgaCan4K = req.vgaComp
    ? canVgaDrive4KGaming(req.vgaComp)
    : req.pcBuildPrice >= 42_000_000;

  let score = 0;

  if (req.workload === "fps") {
    if (vgaScore < 65) {
      score += prof.resolution === "1080p" ? 42 : prof.resolution === "1440p" ? 24 : -50;
      score += Math.min(35, (prof.refreshHz / 240) * 35);
    } else if (vgaScore < 86) {
      score += prof.resolution === "1440p" ? 50 : prof.resolution === "4K" && vgaCan4K ? 32 : 8;
      score += prof.refreshHz >= 180 ? 32 : prof.refreshHz >= 144 ? 22 : -30;
    } else {
      score += prof.resolution === "1440p" ? 48 : prof.resolution === "4K" ? 46 : -20;
      score += prof.refreshHz >= 240 ? 38 : prof.refreshHz >= 160 ? 28 : -35;
      if (prof.panel === "OLED") score += 14;
    }
    if (prof.segment === "creator-work") score -= 28;
  } else if (req.workload === "mixed-fps-ai") {
    if (vgaScore < 65) {
      score += prof.resolution === "1440p" ? 34 : prof.resolution === "1080p" ? 28 : -30;
    } else {
      score += prof.resolution === "1440p" ? 50 : prof.resolution === "4K" && vgaCan4K ? 40 : 0;
    }
    score += prof.refreshHz >= 180 ? 30 : prof.refreshHz >= 120 ? 18 : -25;
    score += (prof.colorAccuracy - 75) * 0.6;
    if (prof.ergonomicPivot) score += 6;
    if (prof.panel === "OLED") score += 10;
  } else if (req.workload === "ai-creator") {
    score += prof.resolution === "4K" ? 44 : prof.resolution === "1440p" ? 38 : 6;
    score += (prof.colorAccuracy - 70) * 1.4;
    if (prof.segment === "creator-work" || prof.panel === "OLED") score += 16;
    if (prof.usbCPowerDelivery) score += 8;
    if (prof.ergonomicPivot) score += 8;
    if (prof.refreshHz >= 120) score += 10;
  } else if (req.workload === "dev-work") {
    score += prof.resolution === "1440p" ? 44 : prof.resolution === "4K" ? 36 : 16;
    score += prof.ergonomicPivot ? 22 : 0;
    score += (prof.colorAccuracy - 70) * 0.9;
    score += prof.refreshHz >= 120 ? 14 : 6;
    if (prof.segment === "creator-work") score += 16;
    if (prof.usbCPowerDelivery) score += 6;
  } else {
    // balanced
    if (vgaScore < 64) {
      score += prof.resolution === "1080p" ? 34 : prof.resolution === "1440p" ? 30 : -20;
    } else {
      score += prof.resolution === "1440p" ? 44 : prof.resolution === "4K" && vgaCan4K ? 34 : 10;
    }
    score += prof.refreshHz >= 165 ? 24 : prof.refreshHz >= 120 ? 16 : 6;
    score += (prof.colorAccuracy - 75) * 0.5;
  }

  if (req.preferredResolution && prof.resolution === req.preferredResolution) {
    score += 36;
  } else if (req.preferredResolution && prof.resolution !== req.preferredResolution) {
    score -= 24;
  }

  if (req.minRefreshHz && prof.refreshHz >= req.minRefreshHz) {
    score += 22;
  } else if (req.minRefreshHz && prof.refreshHz < req.minRefreshHz) {
    score -= 28;
  }

  // Phù hợp tầm giá so với ngân sách màn hình mục tiêu (hoặc ~15-22% thùng PC)
  const targetMon =
    req.targetMonitorBudgetVnd ??
    Math.min(14_000_000, Math.max(2_700_000, Math.round(req.pcBuildPrice * 0.18)));
  const relDiff = Math.abs(price - targetMon) / Math.max(1, targetMon);
  score += Math.max(-24, 18 - relDiff * 30);

  return score;
}

export function recommendMonitorsForBuild(
  req: RecommendMonitorRequest,
  components: TrackedComponent[]
): MonitorRecommendation[] {
  const limit = Math.max(1, req.limit ?? 2);
  const pricedMonitors = components
    .filter((c) => c.category === "Monitor" && c.cheapest_price && c.cheapest_price > 0)
    .map((monitor) => ({
      monitor,
      profile: inferMonitorProfile(monitor),
      price: monitor.cheapest_price ?? 0,
    }));

  if (pricedMonitors.length === 0) return [];

  const gpuP = req.vgaComp ? inferGpuProfile(req.vgaComp) : null;
  const vgaScore =
    gpuP?.gamingScore ??
    (req.pcBuildPrice >= 45_000_000 ? 84 : req.pcBuildPrice >= 30_000_000 ? 74 : 56);
  const vgaCan4K = req.vgaComp
    ? canVgaDrive4KGaming(req.vgaComp)
    : req.pcBuildPrice >= 42_000_000;

  // 1. Lọc chống lệch chuẩn VGA <-> Màn hình
  let pool = pricedMonitors.filter((item) =>
    isMonitorCompliantForBuild(
      item.profile,
      vgaCan4K,
      vgaScore,
      req.pcBuildPrice,
      req.workload
    )
  );
  if (pool.length === 0) {
    pool = pricedMonitors.filter(
      (item) => vgaCan4K || item.profile.resolution !== "4K"
    );
  }
  if (pool.length === 0) pool = pricedMonitors;

  // 2. Lọc theo ngân sách tối đa nếu có
  if (req.maxMonitorBudgetVnd && req.maxMonitorBudgetVnd > 0) {
    const withinBudget = pool.filter(
      (item) => item.price <= req.maxMonitorBudgetVnd!
    );
    if (withinBudget.length > 0) pool = withinBudget;
  }

  // 3. Với gaming FPS / mixed >= 30tr, ưu tiên >= 144Hz và 2K/4K
  const isFpsOrMixed =
    req.workload === "fps" || req.workload === "mixed-fps-ai";
  if (isFpsOrMixed) {
    const highHz = pool.filter((item) => item.profile.refreshHz >= 144);
    if (highHz.length > 0) pool = highHz;
  }

  // 4. Nếu user yêu cầu rõ độ phân giải / tần số quét
  if (req.preferredResolution) {
    const resMatched = pool.filter(
      (item) => item.profile.resolution === req.preferredResolution
    );
    if (resMatched.length > 0) pool = resMatched;
  }
  if (req.minRefreshHz && req.minRefreshHz > 0) {
    const hzMatched = pool.filter(
      (item) => item.profile.refreshHz >= req.minRefreshHz!
    );
    if (hzMatched.length > 0) pool = hzMatched;
  }

  const ranked = pool
    .map((item) => ({
      ...item,
      score: scoreMonitorForBuild(item.monitor, item.profile, {
        vgaComp: req.vgaComp,
        pcBuildPrice: req.pcBuildPrice,
        workload: req.workload,
        targetMonitorBudgetVnd: req.targetMonitorBudgetVnd,
        preferredResolution: req.preferredResolution,
        minRefreshHz: req.minRefreshHz,
      }),
    }))
    .sort((a, b) => b.score - a.score || a.price - b.price);

  const vgaName = req.vgaComp?.name ?? "GPU trong cấu hình";
  const picked: MonitorRecommendation[] = [];

  if (ranked[0]) {
    picked.push({
      monitor: ranked[0].monitor,
      profile: ranked[0].profile,
      roleLabel: "Phù hợp nhất",
      reason: buildMonitorReason(
        ranked[0].monitor,
        ranked[0].profile,
        req.workload,
        vgaName
      ),
      score: ranked[0].score,
    });
  }

  while (picked.length < limit && ranked.length > picked.length) {
    const primary = picked[0];
    const usedIds = new Set(picked.map((p) => p.monitor.id));
    const candidates = ranked.filter((r) => !usedIds.has(r.monitor.id));
    // Tìm phương án thứ 2 mang tính bổ sung (khác độ phân giải / OLED / creator / Hz cao hơn / tiết kiệm hơn)
    const diverse = candidates.sort((a, b) => {
      const aDiff =
        (a.profile.resolution !== primary.profile.resolution ? 12 : 0) +
        (a.profile.panel !== primary.profile.panel ? 10 : 0) +
        (a.profile.segment !== primary.profile.segment ? 8 : 0) +
        (Math.abs(a.profile.refreshHz - primary.profile.refreshHz) >= 60 ? 6 : 0);
      const bDiff =
        (b.profile.resolution !== primary.profile.resolution ? 12 : 0) +
        (b.profile.panel !== primary.profile.panel ? 10 : 0) +
        (b.profile.segment !== primary.profile.segment ? 8 : 0) +
        (Math.abs(b.profile.refreshHz - primary.profile.refreshHz) >= 60 ? 6 : 0);
      return b.score + bDiff - (a.score + aDiff);
    })[0];

    if (!diverse) break;

    let roleLabel = "Lựa chọn thay thế";
    if (diverse.profile.panel === "OLED") {
      roleLabel = "Nâng cấp QD-OLED";
    } else if (diverse.profile.resolution === "4K" && primary.profile.resolution !== "4K") {
      roleLabel = "Lên 4K sắc nét";
    } else if (diverse.profile.segment === "creator-work" && primary.profile.segment !== "creator-work") {
      roleLabel = "Ưu tiên chuẩn màu / Code";
    } else if (diverse.profile.refreshHz > primary.profile.refreshHz) {
      roleLabel = `Tần số quét ${diverse.profile.refreshHz}Hz`;
    } else if ((diverse.monitor.cheapest_price ?? 0) < (primary.monitor.cheapest_price ?? 0)) {
      roleLabel = "Tiết kiệm chi phí";
    }

    picked.push({
      monitor: diverse.monitor,
      profile: diverse.profile,
      roleLabel,
      reason: buildMonitorReason(
        diverse.monitor,
        diverse.profile,
        req.workload,
        vgaName
      ),
      score: diverse.score,
    });
  }

  return picked;
}
