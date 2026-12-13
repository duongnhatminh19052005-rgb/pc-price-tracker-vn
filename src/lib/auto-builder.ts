import { formatVND } from "./format";
import {
  BUILDER_CATEGORIES,
  inferCpuProfile,
  inferGpuProfile,
  inferMbProfile,
  inferPsuProfile,
  inferRamProfile,
  inferSsdProfile,
  type BuildSelection,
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
  12_000_000,
  18_000_000,
  25_000_000,
  35_000_000,
  50_000_000,
  70_000_000,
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
      "Phân bổ hợp lý giữa CPU, VGA, Mainboard, RAM, SSD, PSU — hạn chế tối đa nghẽn cổ chai.",
  },
  {
    id: "lock",
    label: "Khóa cứng linh kiện (1 hoặc nhiều món)",
    shortLabel: "Khóa 1 hoặc nhiều món",
    description:
      "Chọn trước 1 hoặc nhiều linh kiện bắt buộc (tối đa 1 món mỗi nhóm); hệ thống kiểm tra tương thích và tự ghép các nhóm còn lại.",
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
  vga: TrackedComponent;
  mb: TrackedComponent;
  ram: TrackedComponent;
  ssd: TrackedComponent;
  psu: TrackedComponent;
  cpuP: CpuProfile;
  gpuP: GpuProfile;
  mbP: MbProfile;
  ramP: RamProfile;
  ssdP: SsdProfile;
  psuP: PsuProfile;
  totalPrice: number;
}

export function parseBudgetInput(raw: string): number {
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, "");
  if (!cleaned) return 0;

  // Support shorthand like "25tr", "18.5tr", "25trieu"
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
    VGA: t.vga.id,
    Mainboard: t.mb.id,
    RAM: t.ram.id,
    SSD: t.ssd.id,
    PSU: t.psu.id,
  };
}

function summarizeTuple(t: TupleCandidate): string {
  return `${t.cpu.name} + ${t.vga.name} + ${t.mb.name} + ${t.ram.name} + ${t.ssd.name} + ${t.psu.name}`;
}

function scoreTuple(
  t: TupleCandidate,
  priority: AutoBuildPriority,
  budgetVnd: number
): number {
  const gpuScore =
    t.gpuP.gamingScore * 0.5 +
    (t.gpuP.vramGb / 16) * 25 +
    Math.min(25, (t.gpuP.blenderOptixScore / 11800) * 25);

  const cpuScore = t.cpuP.gamingIndex * 0.5 + t.cpuP.multiCoreIndex * 0.5;

  const mbScore =
    t.mbP.tier === "High-End" ? 95 : t.mbP.socket === "AM5" ? 78 : 70;

  const ramScore =
    t.ramP.capacityGb >= 64 ? 100 : t.ramP.capacityGb >= 32 ? 78 : 42;

  const ssdScore =
    t.ssdP.capacityTb >= 2 ? 100 : t.ssdP.gen4HighSpeed ? 84 : 62;

  const psuScore = t.psuP.efficiency === "Gold" ? 90 : 65;

  const gpuCpuGap = Math.abs(t.gpuP.gamingScore - t.cpuP.gamingIndex);
  const ramBottleneck =
    t.ramP.capacityGb <= 16 && t.gpuP.gamingScore >= 80 ? 6 : 0;
  const bottleneckPenalty =
    Math.max(0, gpuCpuGap - 18) * 0.6 + ramBottleneck;

  const utilizationBonus =
    budgetVnd > 0 ? Math.min(1, t.totalPrice / budgetVnd) * 4 : 0;

  const vgaShare = (t.vga.cheapest_price ?? 0) / Math.max(1, t.totalPrice);
  const vgaShareBonus =
    vgaShare >= 0.42 && vgaShare <= 0.62
      ? 6
      : vgaShare >= 0.35
        ? 2
        : 0;

  switch (priority) {
    case "gpu":
      return (
        gpuScore * 0.56 +
        t.cpuP.gamingIndex * 0.16 +
        ramScore * 0.1 +
        ssdScore * 0.06 +
        mbScore * 0.06 +
        psuScore * 0.06 +
        vgaShareBonus -
        bottleneckPenalty * 0.5 +
        utilizationBonus
      );
    case "cpu":
      return (
        t.cpuP.multiCoreIndex * 0.34 +
        t.cpuP.gamingIndex * 0.24 +
        mbScore * 0.14 +
        ramScore * 0.12 +
        gpuScore * 0.1 +
        ssdScore * 0.04 +
        psuScore * 0.02 -
        bottleneckPenalty * 0.4 +
        utilizationBonus
      );
    case "ram-ssd":
      return (
        ramScore * 0.38 +
        ssdScore * 0.28 +
        t.cpuP.multiCoreIndex * 0.14 +
        gpuScore * 0.12 +
        mbScore * 0.04 +
        psuScore * 0.04 -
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
        psuScore * 0.08 -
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
        psuScore * 0.08 -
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
    VGA: [],
    Mainboard: [],
    RAM: [],
    SSD: [],
    PSU: [],
  };

  for (const c of components) {
    if (c.cheapest_price !== null && c.cheapest_price > 0) {
      byCategory[c.category].push(c);
    }
  }

  // Ensure every category has at least 1 priced part
  const emptyCat = (Object.keys(byCategory) as ComponentCategory[]).find(
    (cat) => byCategory[cat].length === 0
  );
  if (emptyCat) {
    const fallbackSel: BuildSelection = {
      CPU: byCategory.CPU[0]?.id ?? "",
      VGA: byCategory.VGA[0]?.id ?? "",
      Mainboard: byCategory.Mainboard[0]?.id ?? "",
      RAM: byCategory.RAM[0]?.id ?? "",
      SSD: byCategory.SSD[0]?.id ?? "",
      PSU: byCategory.PSU[0]?.id ?? "",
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
    prof: inferCpuProfile(c),
  }));
  const vgaEntries = byCategory.VGA.map((c) => ({
    comp: c,
    prof: inferGpuProfile(c),
  }));
  const mbEntries = byCategory.Mainboard.map((c) => ({
    comp: c,
    prof: inferMbProfile(c),
  }));
  const ramEntries = byCategory.RAM.map((c) => ({
    comp: c,
    prof: inferRamProfile(c),
  }));
  const ssdEntries = byCategory.SSD.map((c) => ({
    comp: c,
    prof: inferSsdProfile(c),
  }));
  const psuEntries = byCategory.PSU.map((c) => ({
    comp: c,
    prof: inferPsuProfile(c),
  }));

  const allCompatible: TupleCandidate[] = [];

  for (const cpu of cpuEntries) {
    for (const mb of mbEntries) {
      if (cpu.prof.socket !== mb.prof.socket) continue;

      for (const ram of ramEntries) {
        if (mb.prof.ramSupport === "DDR5" && ram.prof.type === "DDR4") {
          continue;
        }
        if (!cpu.prof.supportsDdr4 && ram.prof.type === "DDR4") {
          continue;
        }
        if (!cpu.prof.supportsDdr5 && ram.prof.type === "DDR5") {
          continue;
        }

        for (const vga of vgaEntries) {
          const minPsuNeeded = cpu.prof.tdpW + vga.prof.tdpW + 150;

          for (const psu of psuEntries) {
            if (psu.prof.watts < minPsuNeeded) continue;

            for (const ssd of ssdEntries) {
              const totalPrice =
                (cpu.comp.cheapest_price ?? 0) +
                (vga.comp.cheapest_price ?? 0) +
                (mb.comp.cheapest_price ?? 0) +
                (ram.comp.cheapest_price ?? 0) +
                (ssd.comp.cheapest_price ?? 0) +
                (psu.comp.cheapest_price ?? 0);

              allCompatible.push({
                cpu: cpu.comp,
                vga: vga.comp,
                mb: mb.comp,
                ram: ram.comp,
                ssd: ssd.comp,
                psu: psu.comp,
                cpuP: cpu.prof,
                gpuP: vga.prof,
                mbP: mb.prof,
                ramP: ram.prof,
                ssdP: ssd.prof,
                psuP: psu.prof,
                totalPrice,
              });
            }
          }
        }
      }
    }
  }

  allCompatible.sort((a, b) => a.totalPrice - b.totalPrice);
  const globalMin = allCompatible[0];

  if (!globalMin) {
    const emptySel: BuildSelection = {
      CPU: "",
      VGA: "",
      Mainboard: "",
      RAM: "",
      SSD: "",
      PSU: "",
    };
    return {
      ok: false,
      reason: "missing_catalog",
      budgetVnd,
      minRequiredPrice: 0,
      shortfall: 0,
      minBuildSelection: emptySel,
      minBuildSummary: "Không tìm thấy cấu hình tương thích trong dữ liệu hiện tại.",
      globalMinPrice: 0,
      globalMinSelection: emptySel,
      canUnlockToFit: false,
      lockedPartNames: [],
      lockedTotalPrice: 0,
      conflicts: [],
      conflictingPartIds: [],
      suggestions: [
        "Hiện chưa đủ tổ hợp linh kiện tương thích trong data/latest.json.",
      ],
    };
  }

  const requestedLockIds =
    request.priority === "lock"
      ? (request.lockedParts ??
          (request.lockedPartId ? [request.lockedPartId] : []))
      : [];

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

  const constrainedPool =
    request.priority === "lock" && lockedResolved.length > 0
      ? allCompatible.filter((t) => {
          if (lockedByCategory.CPU && t.cpu.id !== lockedByCategory.CPU.id) {
            return false;
          }
          if (lockedByCategory.VGA && t.vga.id !== lockedByCategory.VGA.id) {
            return false;
          }
          if (
            lockedByCategory.Mainboard &&
            t.mb.id !== lockedByCategory.Mainboard.id
          ) {
            return false;
          }
          if (lockedByCategory.RAM && t.ram.id !== lockedByCategory.RAM.id) {
            return false;
          }
          if (lockedByCategory.SSD && t.ssd.id !== lockedByCategory.SSD.id) {
            return false;
          }
          if (lockedByCategory.PSU && t.psu.id !== lockedByCategory.PSU.id) {
            return false;
          }
          return true;
        })
      : allCompatible;

  if (
    request.priority === "lock" &&
    lockedResolved.length > 0 &&
    constrainedPool.length === 0
  ) {
    const conflicts: string[] = [];
    const conflictingIds = new Set<string>();

    const lockedCpu = lockedByCategory.CPU;
    const lockedVga = lockedByCategory.VGA;
    const lockedMb = lockedByCategory.Mainboard;
    const lockedRam = lockedByCategory.RAM;
    const lockedPsu = lockedByCategory.PSU;

    const cpuP = lockedCpu ? inferCpuProfile(lockedCpu) : null;
    const gpuP = lockedVga ? inferGpuProfile(lockedVga) : null;
    const mbP = lockedMb ? inferMbProfile(lockedMb) : null;
    const ramP = lockedRam ? inferRamProfile(lockedRam) : null;
    const psuP = lockedPsu ? inferPsuProfile(lockedPsu) : null;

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

    if (lockedPsu && psuP) {
      if (lockedCpu && lockedVga && cpuP && gpuP) {
        const needed = cpuP.tdpW + gpuP.tdpW + 150;
        if (psuP.watts < needed) {
          conflicts.push(
            `${lockedCpu.name} (${cpuP.tdpW}W) + ${lockedVga.name} (${gpuP.tdpW}W) + 150W dự phòng cần nguồn tối thiểu ${needed}W, nhưng bạn đang khóa ${lockedPsu.name} (${psuP.watts}W).`
          );
          conflictingIds.add(lockedPsu.id);
          conflictingIds.add(lockedVga.id);
          conflictingIds.add(lockedCpu.id);
        }
      } else if (lockedVga && gpuP) {
        const minCpuTdp = Math.min(...cpuEntries.map((c) => c.prof.tdpW));
        const needed = minCpuTdp + gpuP.tdpW + 150;
        if (psuP.watts < needed) {
          conflicts.push(
            `${lockedVga.name} (${gpuP.tdpW}W) cần nguồn tối thiểu từ ${needed}W trở lên, nhưng bạn đang khóa ${lockedPsu.name} (${psuP.watts}W).`
          );
          conflictingIds.add(lockedPsu.id);
          conflictingIds.add(lockedVga.id);
        }
      } else if (lockedCpu && cpuP) {
        const minGpuTdp = Math.min(...vgaEntries.map((g) => g.prof.tdpW));
        const needed = cpuP.tdpW + minGpuTdp + 150;
        if (psuP.watts < needed) {
          conflicts.push(
            `${lockedCpu.name} (${cpuP.tdpW}W) kèm VGA rời cần nguồn tối thiểu từ ${needed}W trở lên, nhưng bạn đang khóa ${lockedPsu.name} (${psuP.watts}W).`
          );
          conflictingIds.add(lockedPsu.id);
          conflictingIds.add(lockedCpu.id);
        }
      }
    }

    if (conflicts.length === 0) {
      conflicts.push(
        `Tổ hợp linh kiện đang khóa (${lockedPartNames.join(", ")}) không có phương án ghép tương thích trong danh mục hiện có.`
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

  const constraintMin = constrainedPool[0] ?? globalMin;
  const affordable = constrainedPool.filter((t) => t.totalPrice <= budgetVnd);

  if (affordable.length === 0) {
    const minRequiredPrice = constraintMin.totalPrice;
    const shortfall = Math.max(0, minRequiredPrice - budgetVnd);
    const canUnlockToFit =
      request.priority === "lock" &&
      lockedResolved.length > 0 &&
      budgetVnd >= globalMin.totalPrice;

    const suggestions: string[] = [];

    if (lockedResolved.length > 0 && lockedTotalPrice > budgetVnd) {
      suggestions.push(
        `Chỉ riêng ${lockedResolved.length} linh kiện bạn đang khóa đã có tổng giá ${formatVND(lockedTotalPrice)}; khi ghép thêm ${6 - lockedResolved.length} nhóm còn lại cần tối thiểu ${formatVND(minRequiredPrice)} (đang thiếu ${formatVND(shortfall)}).`
      );
    } else {
      suggestions.push(
        `Nâng ngân sách thêm ${formatVND(shortfall)} (lên tối thiểu ${formatVND(minRequiredPrice)}) để đủ cấu hình tương thích ${lockedSummaryLabel ? `kèm ${lockedSummaryLabel}` : "rẻ nhất hiện tại"}.`
      );
    }

    if (canUnlockToFit && lockedSummaryLabel) {
      suggestions.push(
        `Gỡ bớt linh kiện đắt tiền trong danh sách khóa (${lockedSummaryLabel}) hoặc chuyển sang chế độ Cân bằng (bộ tối thiểu toàn hệ thống chỉ từ ${formatVND(globalMin.totalPrice)}).`
      );
    } else if (request.priority === "gpu" || request.priority === "cpu") {
      suggestions.push(
        `Chuyển mục tiêu sang "Cân Bằng" hoặc dùng dòng VGA/CPU phổ thông (${globalMin.cpu.name} + ${globalMin.vga.name}) khi kinh phí đạt ${formatVND(globalMin.totalPrice)}.`
      );
    } else {
      suggestions.push(
        `Cân nhắc dùng SSD 1TB / RAM 16GB hoặc chọn CPU thế hệ phổ thông để giảm chi phí ban đầu.`
      );
    }

    return {
      ok: false,
      reason: "insufficient_budget",
      budgetVnd,
      minRequiredPrice,
      shortfall,
      minBuildSelection: toSelection(constraintMin),
      minBuildSummary: summarizeTuple(constraintMin),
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

  let best = affordable[0];
  let bestScore = -Infinity;

  for (const candidate of affordable) {
    const score = scoreTuple(candidate, request.priority, budgetVnd);
    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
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
  const autoFilledCount =
    request.priority === "lock" ? 6 - lockedResolved.length : 6;

  let lockRationale: string;
  if (lockedResolved.length === 0) {
    lockRationale = `Chưa khóa linh kiện nào — hệ thống tự động ghép cân bằng tối ưu trong ngân sách ${formatVND(budgetVnd)}.`;
  } else if (lockedResolved.length === 6) {
    lockRationale = `Đã giữ cố định đủ 6/6 linh kiện bạn chọn (${best.cpuP.socket} + nguồn ${best.psuP.watts}W an toàn).`;
  } else {
    lockRationale = `Đã giữ cố định ${lockedResolved.length} món (${lockedPartNames.join(", ")}) và tự ghép ${autoFilledCount} nhóm còn trống tương thích ${best.cpuP.socket} + nguồn ${best.psuP.watts}W.`;
  }

  const rationaleMap: Record<AutoBuildPriority, string> = {
    gpu: `Dồn ${vgaPct}% ngân sách cho ${best.vga.name} (${best.gpuP.vramGb}GB VRAM) kết hợp ${best.cpu.name} và nguồn ${best.psuP.watts}W an toàn.`,
    cpu: `Ưu tiên ${best.cpu.name} (${best.cpuP.cores} nhân / ${best.cpuP.threads} luồng) + ${best.mb.name} cho đa nhiệm, compile và eSports.`,
    "ram-ssd": `Đảm bảo ${best.ram.name} và ${best.ssd.name} tốc độ cao trước khi cân đối sang ${best.cpu.name} + ${best.vga.name}.`,
    balanced: `Cân bằng tối ưu giữa ${best.cpu.name}, ${best.vga.name} và ${best.ramP.capacityGb}GB RAM trong ngân sách ${formatVND(budgetVnd)}.`,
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
