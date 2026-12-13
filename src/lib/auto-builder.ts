import { formatVND } from "./format";
import {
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
    label: "Khóa cứng 1 linh kiện",
    shortLabel: "Khóa 1 món bắt buộc",
    description:
      "Chọn trước 1 món bắt buộc phải có; hệ thống tự ghép 5 món còn lại tương thích & vừa túi tiền.",
  },
];

export interface AutoBuildRequest {
  budgetVnd: number;
  priority: AutoBuildPriority;
  lockedPartId?: string;
}

export interface AutoBuildSuccess {
  ok: true;
  selection: BuildSelection;
  totalPrice: number;
  remainingBudget: number;
  priority: AutoBuildPriority;
  lockedPartName?: string;
  allocationSummary: string;
  rationale: string;
}

export interface AutoBuildInsufficient {
  ok: false;
  budgetVnd: number;
  minRequiredPrice: number;
  shortfall: number;
  minBuildSelection: BuildSelection;
  minBuildSummary: string;
  globalMinPrice: number;
  globalMinSelection: BuildSelection;
  canUnlockToFit: boolean;
  lockedPartName?: string;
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
      budgetVnd,
      minRequiredPrice: 0,
      shortfall: 0,
      minBuildSelection: fallbackSel,
      minBuildSummary: `Thiếu linh kiện còn hàng trong nhóm ${emptyCat}.`,
      globalMinPrice: 0,
      globalMinSelection: fallbackSel,
      canUnlockToFit: false,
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

  const lockedPart =
    request.priority === "lock" && request.lockedPartId
      ? components.find((c) => c.id === request.lockedPartId)
      : undefined;

  const constrainedPool =
    request.priority === "lock" && lockedPart
      ? allCompatible.filter(
          (t) =>
            t.cpu.id === lockedPart.id ||
            t.vga.id === lockedPart.id ||
            t.mb.id === lockedPart.id ||
            t.ram.id === lockedPart.id ||
            t.ssd.id === lockedPart.id ||
            t.psu.id === lockedPart.id
        )
      : allCompatible;

  const constraintMin = constrainedPool[0] ?? globalMin;
  const affordable = constrainedPool.filter((t) => t.totalPrice <= budgetVnd);

  if (affordable.length === 0) {
    const minRequiredPrice = constraintMin.totalPrice;
    const shortfall = Math.max(0, minRequiredPrice - budgetVnd);
    const canUnlockToFit =
      request.priority === "lock" &&
      Boolean(lockedPart) &&
      budgetVnd >= globalMin.totalPrice;

    const suggestions: string[] = [
      `Nâng ngân sách thêm ${formatVND(shortfall)} (lên tối thiểu ${formatVND(minRequiredPrice)}) để đủ cấu hình tương thích ${lockedPart ? `kèm ${lockedPart.name}` : "rẻ nhất hiện tại"}.`,
    ];

    if (canUnlockToFit && lockedPart) {
      suggestions.push(
        `Gỡ khóa linh kiện "${lockedPart.name}" và chuyển sang chế độ Cân bằng hoặc Ưu tiên VGA (vì bộ tối thiểu toàn hệ thống chỉ từ ${formatVND(globalMin.totalPrice)}).`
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
      budgetVnd,
      minRequiredPrice,
      shortfall,
      minBuildSelection: toSelection(constraintMin),
      minBuildSummary: summarizeTuple(constraintMin),
      globalMinPrice: globalMin.totalPrice,
      globalMinSelection: toSelection(globalMin),
      canUnlockToFit,
      lockedPartName: lockedPart?.name,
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

  const rationaleMap: Record<AutoBuildPriority, string> = {
    gpu: `Dồn ${vgaPct}% ngân sách cho ${best.vga.name} (${best.gpuP.vramGb}GB VRAM) kết hợp ${best.cpu.name} và nguồn ${best.psuP.watts}W an toàn.`,
    cpu: `Ưu tiên ${best.cpu.name} (${best.cpuP.cores} nhân / ${best.cpuP.threads} luồng) + ${best.mb.name} cho đa nhiệm, compile và eSports.`,
    "ram-ssd": `Đảm bảo ${best.ram.name} và ${best.ssd.name} tốc độ cao trước khi cân đối sang ${best.cpu.name} + ${best.vga.name}.`,
    balanced: `Cân bằng tối ưu giữa ${best.cpu.name}, ${best.vga.name} và ${best.ramP.capacityGb}GB RAM trong ngân sách ${formatVND(budgetVnd)}.`,
    lock: `Đã giữ cố định ${lockedPart?.name ?? "linh kiện đã chọn"} và ghép 5 linh kiện còn lại tương thích ${best.cpuP.socket} + nguồn ${best.psuP.watts}W.`,
  };

  return {
    ok: true,
    selection: toSelection(best),
    totalPrice: best.totalPrice,
    remainingBudget: Math.max(0, budgetVnd - best.totalPrice),
    priority: request.priority,
    lockedPartName: lockedPart?.name,
    allocationSummary,
    rationale: rationaleMap[request.priority],
  };
}
