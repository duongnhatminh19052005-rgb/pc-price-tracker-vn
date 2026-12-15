import { formatVND } from "./format";
import type { BuilderCategory, ShopOffer, TrackedComponent } from "./types";

export const BUILDER_CATEGORIES: BuilderCategory[] = [
  "CPU",
  "Mainboard",
  "RAM",
  "VGA",
  "SSD",
  "PSU",
  "Cooler",
  "Case",
];

export type BuildSelection = Record<BuilderCategory, string>;

export interface PresetBuild {
  id: string;
  name: string;
  shortLabel: string;
  budgetBadge: string;
  tagline: string;
  highlightUseCase: string;
  parts: BuildSelection;
}

export interface CompatibilityIssue {
  level: "error" | "warning" | "ok";
  title: string;
  detail: string;
}

export interface GameFpsEstimate {
  title: string;
  category: string;
  setting: string;
  estimatedFps: string;
}

export interface LocalLlmEstimate {
  model: string;
  quant: string;
  vramNeededGb: number;
  status: "Mượt 100% GPU" | "Chạy tốt" | "Offload GPU+RAM" | "Hạn chế";
  tokPerSec: string;
  note: string;
}

export interface CreativeAiEstimate {
  name: string;
  status: "Rất mượt" | "Chạy ổn" | "Hạn chế VRAM";
  note: string;
}

export interface BuildAnalysis {
  totalPrice: number;
  missingCount: number;
  estimatedWatts: number;
  recommendedPsuWatts: number;
  selectedPsuWatts: number;
  compatibility: CompatibilityIssue[];
  bottleneckSummary: {
    status: "balanced" | "cpu-bound" | "gpu-bound" | "ram-bound" | "imbalanced";
    title: string;
    detail: string;
  };
  gaming: {
    score: number;
    tier: string;
    recommendedResolution: string;
    upscaler: string;
    verdict: string;
    games: GameFpsEstimate[];
  };
  blender3d: {
    score: number;
    renderEngine: string;
    openDataScore: number;
    viewportRating: string;
    cyclesVerdict: string;
    ue5Verdict: string;
  };
  localAi: {
    score: number;
    vramGb: number;
    bandwidthGbps: number;
    ecosystem: string;
    llmModels: LocalLlmEstimate[];
    creativeTools: CreativeAiEstimate[];
  };
  devWorkstation: {
    score: number;
    summarySpec: string;
    dockerVerdict: string;
    compileVerdict: string;
    mlExperimentVerdict: string;
  };
}

export type SocketType = "AM4" | "AM5" | "LGA1700" | "LGA1851";

export interface CpuProfile {
  socket: SocketType;
  cores: number;
  threads: number;
  tdpW: number;
  gamingIndex: number; // 0-100
  multiCoreIndex: number; // 0-100
  supportsDdr4: boolean;
  supportsDdr5: boolean;
  vrmTierRequired: "entry" | "mid" | "high";
  requiresDualChannel32Gb: boolean;
  requiresGold750Psu: boolean;
  requiresDualTowerOrAio: boolean;
}

export interface GpuProfile {
  vendor: "NVIDIA" | "AMD";
  vramGb: number;
  bandwidthGbps: number;
  tdpW: number;
  lengthMm: number;
  gamingScore: number; // 0-100
  blenderOptixScore: number; // OpenData-style relative score
  hasRtCores?: boolean;
  minPsuWatts: 550 | 650 | 750 | 850 | 1000;
  upscaler: string;
  aiEcosystem: string;
}

export interface MbProfile {
  socket: SocketType;
  ramSupport: "DDR4" | "DDR5" | "DDR4_OR_DDR5";
  formFactor: "mATX" | "ATX";
  tier: "Entry" | "Mainstream" | "High-End";
}

export interface RamProfile {
  type: "DDR4" | "DDR5";
  capacityGb: number;
  speedMhz: number;
  isDualChannel: boolean;
}

export interface SsdProfile {
  capacityTb: number;
  gen4HighSpeed: boolean;
}

export interface PsuProfile {
  watts: number;
  efficiency: "Gold" | "Bronze";
}

export interface CoolerProfile {
  type: "air-single" | "air-dual" | "aio-240" | "aio-360";
  maxTdpW: number;
  radiatorMm: 0 | 240 | 360;
  heightMm: number;
  coolingScore: number;
}

export interface CaseProfile {
  maxFormFactor: "mATX" | "ATX";
  maxRadiatorMm: 240 | 360;
  maxGpuLengthMm: number;
  maxCoolerHeightMm: number;
  airflowScore: number;
  includedFans: number;
}

const CPU_PROFILES: Record<string, CpuProfile> = {
  // Intel LGA1700 (Gen 12/13/14)
  "cpu-core-i3-12100f": {
    socket: "LGA1700",
    cores: 4,
    threads: 8,
    tdpW: 58,
    gamingIndex: 56,
    multiCoreIndex: 36,
    supportsDdr4: true,
    supportsDdr5: true,
    vrmTierRequired: "entry",
    requiresDualChannel32Gb: false,
    requiresGold750Psu: false,
    requiresDualTowerOrAio: false,
  },
  "cpu-core-i5-12400f": {
    socket: "LGA1700",
    cores: 6,
    threads: 12,
    tdpW: 65,
    gamingIndex: 66,
    multiCoreIndex: 55,
    supportsDdr4: true,
    supportsDdr5: true,
    vrmTierRequired: "entry",
    requiresDualChannel32Gb: false,
    requiresGold750Psu: false,
    requiresDualTowerOrAio: false,
  },
  "cpu-core-i5-13400f": {
    socket: "LGA1700",
    cores: 10,
    threads: 16,
    tdpW: 65,
    gamingIndex: 72,
    multiCoreIndex: 67,
    supportsDdr4: true,
    supportsDdr5: true,
    vrmTierRequired: "entry",
    requiresDualChannel32Gb: false,
    requiresGold750Psu: false,
    requiresDualTowerOrAio: false,
  },
  "cpu-core-i5-14400f": {
    socket: "LGA1700",
    cores: 10,
    threads: 16,
    tdpW: 65,
    gamingIndex: 75,
    multiCoreIndex: 70,
    supportsDdr4: true,
    supportsDdr5: true,
    vrmTierRequired: "entry",
    requiresDualChannel32Gb: false,
    requiresGold750Psu: false,
    requiresDualTowerOrAio: false,
  },
  "cpu-core-i5-14600kf": {
    socket: "LGA1700",
    cores: 14,
    threads: 20,
    tdpW: 125,
    gamingIndex: 86,
    multiCoreIndex: 84,
    supportsDdr4: true,
    supportsDdr5: true,
    vrmTierRequired: "mid",
    requiresDualChannel32Gb: true,
    requiresGold750Psu: true,
    requiresDualTowerOrAio: true,
  },
  "cpu-core-i7-13700k": {
    socket: "LGA1700",
    cores: 16,
    threads: 24,
    tdpW: 125,
    gamingIndex: 88,
    multiCoreIndex: 90,
    supportsDdr4: true,
    supportsDdr5: true,
    vrmTierRequired: "high",
    requiresDualChannel32Gb: true,
    requiresGold750Psu: true,
    requiresDualTowerOrAio: true,
  },
  "cpu-core-i7-14700k": {
    socket: "LGA1700",
    cores: 20,
    threads: 28,
    tdpW: 125,
    gamingIndex: 91,
    multiCoreIndex: 95,
    supportsDdr4: true,
    supportsDdr5: true,
    vrmTierRequired: "high",
    requiresDualChannel32Gb: true,
    requiresGold750Psu: true,
    requiresDualTowerOrAio: true,
  },

  // Intel LGA1851 (Core Ultra Series 2)
  "cpu-core-ultra-5-245kf": {
    socket: "LGA1851",
    cores: 14,
    threads: 14,
    tdpW: 125,
    gamingIndex: 84,
    multiCoreIndex: 86,
    supportsDdr4: false,
    supportsDdr5: true,
    vrmTierRequired: "mid",
    requiresDualChannel32Gb: true,
    requiresGold750Psu: true,
    requiresDualTowerOrAio: true,
  },
  "cpu-core-ultra-5-245k": {
    socket: "LGA1851",
    cores: 14,
    threads: 14,
    tdpW: 125,
    gamingIndex: 84,
    multiCoreIndex: 86,
    supportsDdr4: false,
    supportsDdr5: true,
    vrmTierRequired: "mid",
    requiresDualChannel32Gb: true,
    requiresGold750Psu: true,
    requiresDualTowerOrAio: true,
  },
  "cpu-core-ultra-7-265kf": {
    socket: "LGA1851",
    cores: 20,
    threads: 20,
    tdpW: 125,
    gamingIndex: 89,
    multiCoreIndex: 94,
    supportsDdr4: false,
    supportsDdr5: true,
    vrmTierRequired: "mid",
    requiresDualChannel32Gb: true,
    requiresGold750Psu: true,
    requiresDualTowerOrAio: true,
  },
  "cpu-core-ultra-7-265k": {
    socket: "LGA1851",
    cores: 20,
    threads: 20,
    tdpW: 125,
    gamingIndex: 89,
    multiCoreIndex: 94,
    supportsDdr4: false,
    supportsDdr5: true,
    vrmTierRequired: "mid",
    requiresDualChannel32Gb: true,
    requiresGold750Psu: true,
    requiresDualTowerOrAio: true,
  },
  "cpu-core-ultra-7-270k-plus": {
    socket: "LGA1851",
    cores: 24,
    threads: 24,
    tdpW: 125,
    gamingIndex: 92,
    multiCoreIndex: 97,
    supportsDdr4: false,
    supportsDdr5: true,
    vrmTierRequired: "mid",
    requiresDualChannel32Gb: true,
    requiresGold750Psu: true,
    requiresDualTowerOrAio: true,
  },
  "cpu-core-ultra-5-250k-plus": {
    socket: "LGA1851",
    cores: 18,
    threads: 18,
    tdpW: 125,
    gamingIndex: 88,
    multiCoreIndex: 86,
    supportsDdr4: false,
    supportsDdr5: true,
    vrmTierRequired: "mid",
    requiresDualChannel32Gb: true,
    requiresGold750Psu: true,
    requiresDualTowerOrAio: true,
  },
  "cpu-ryzen-9-9950x3d": {
    socket: "AM5",
    cores: 16,
    threads: 32,
    tdpW: 170,
    gamingIndex: 100,
    multiCoreIndex: 100,
    supportsDdr4: false,
    supportsDdr5: true,
    vrmTierRequired: "high",
    requiresDualChannel32Gb: true,
    requiresGold750Psu: true,
    requiresDualTowerOrAio: true,
  },
  "cpu-ryzen-9-9900x3d": {
    socket: "AM5",
    cores: 12,
    threads: 24,
    tdpW: 120,
    gamingIndex: 98,
    multiCoreIndex: 92,
    supportsDdr4: false,
    supportsDdr5: true,
    vrmTierRequired: "high",
    requiresDualChannel32Gb: true,
    requiresGold750Psu: true,
    requiresDualTowerOrAio: true,
  },
  "cpu-core-ultra-9-285k": {
    socket: "LGA1851",
    cores: 24,
    threads: 24,
    tdpW: 125,
    gamingIndex: 92,
    multiCoreIndex: 99,
    supportsDdr4: false,
    supportsDdr5: true,
    vrmTierRequired: "high",
    requiresDualChannel32Gb: true,
    requiresGold750Psu: true,
    requiresDualTowerOrAio: true,
  },

  // AMD AM4
  "cpu-ryzen-5-5500": {
    socket: "AM4",
    cores: 6,
    threads: 12,
    tdpW: 65,
    gamingIndex: 54,
    multiCoreIndex: 46,
    supportsDdr4: true,
    supportsDdr5: false,
    vrmTierRequired: "entry",
    requiresDualChannel32Gb: false,
    requiresGold750Psu: false,
    requiresDualTowerOrAio: false,
  },
  "cpu-ryzen-5-5600": {
    socket: "AM4",
    cores: 6,
    threads: 12,
    tdpW: 65,
    gamingIndex: 63,
    multiCoreIndex: 52,
    supportsDdr4: true,
    supportsDdr5: false,
    vrmTierRequired: "entry",
    requiresDualChannel32Gb: false,
    requiresGold750Psu: false,
    requiresDualTowerOrAio: false,
  },
  "cpu-ryzen-7-5700x": {
    socket: "AM4",
    cores: 8,
    threads: 16,
    tdpW: 65,
    gamingIndex: 66,
    multiCoreIndex: 62,
    supportsDdr4: true,
    supportsDdr5: false,
    vrmTierRequired: "mid",
    requiresDualChannel32Gb: true,
    requiresGold750Psu: false,
    requiresDualTowerOrAio: false,
  },
  "cpu-ryzen-7-5700x3d": {
    socket: "AM4",
    cores: 8,
    threads: 16,
    tdpW: 105,
    gamingIndex: 82,
    multiCoreIndex: 62,
    supportsDdr4: true,
    supportsDdr5: false,
    vrmTierRequired: "mid",
    requiresDualChannel32Gb: true,
    requiresGold750Psu: true,
    requiresDualTowerOrAio: true,
  },

  // AMD AM5 (Ryzen 7000 / 9000)
  "cpu-ryzen-5-7500f": {
    socket: "AM5",
    cores: 6,
    threads: 12,
    tdpW: 65,
    gamingIndex: 80,
    multiCoreIndex: 66,
    supportsDdr4: false,
    supportsDdr5: true,
    vrmTierRequired: "entry",
    requiresDualChannel32Gb: false,
    requiresGold750Psu: false,
    requiresDualTowerOrAio: false,
  },
  "cpu-ryzen-5-7600": {
    socket: "AM5",
    cores: 6,
    threads: 12,
    tdpW: 65,
    gamingIndex: 81,
    multiCoreIndex: 67,
    supportsDdr4: false,
    supportsDdr5: true,
    vrmTierRequired: "entry",
    requiresDualChannel32Gb: false,
    requiresGold750Psu: false,
    requiresDualTowerOrAio: false,
  },
  "cpu-ryzen-7-7700": {
    socket: "AM5",
    cores: 8,
    threads: 16,
    tdpW: 65,
    gamingIndex: 84,
    multiCoreIndex: 78,
    supportsDdr4: false,
    supportsDdr5: true,
    vrmTierRequired: "mid",
    requiresDualChannel32Gb: true,
    requiresGold750Psu: false,
    requiresDualTowerOrAio: false,
  },
  "cpu-ryzen-7-7800x3d": {
    socket: "AM5",
    cores: 8,
    threads: 16,
    tdpW: 120,
    gamingIndex: 96,
    multiCoreIndex: 78,
    supportsDdr4: false,
    supportsDdr5: true,
    vrmTierRequired: "mid",
    requiresDualChannel32Gb: true,
    requiresGold750Psu: true,
    requiresDualTowerOrAio: true,
  },
  "cpu-ryzen-7-9700x": {
    socket: "AM5",
    cores: 8,
    threads: 16,
    tdpW: 65,
    gamingIndex: 88,
    multiCoreIndex: 84,
    supportsDdr4: false,
    supportsDdr5: true,
    vrmTierRequired: "mid",
    requiresDualChannel32Gb: true,
    requiresGold750Psu: false,
    requiresDualTowerOrAio: false,
  },
  "cpu-ryzen-7-9800x3d": {
    socket: "AM5",
    cores: 8,
    threads: 16,
    tdpW: 120,
    gamingIndex: 99,
    multiCoreIndex: 85,
    supportsDdr4: false,
    supportsDdr5: true,
    vrmTierRequired: "mid",
    requiresDualChannel32Gb: true,
    requiresGold750Psu: true,
    requiresDualTowerOrAio: true,
  },
  "cpu-ryzen-9-7950x": {
    socket: "AM5",
    cores: 16,
    threads: 32,
    tdpW: 170,
    gamingIndex: 90,
    multiCoreIndex: 96,
    supportsDdr4: false,
    supportsDdr5: true,
    vrmTierRequired: "high",
    requiresDualChannel32Gb: true,
    requiresGold750Psu: true,
    requiresDualTowerOrAio: true,
  },
  "cpu-ryzen-9-9950x": {
    socket: "AM5",
    cores: 16,
    threads: 32,
    tdpW: 170,
    gamingIndex: 94,
    multiCoreIndex: 99,
    supportsDdr4: false,
    supportsDdr5: true,
    vrmTierRequired: "high",
    requiresDualChannel32Gb: true,
    requiresGold750Psu: true,
    requiresDualTowerOrAio: true,
  },
};

const GPU_PROFILES: Record<string, GpuProfile> = {
  // NVIDIA Legacy & Budget
  "vga-gtx-1650-4gb": {
    vendor: "NVIDIA",
    vramGb: 4,
    bandwidthGbps: 192,
    tdpW: 75,
    lengthMm: 210,
    gamingScore: 24,
    blenderOptixScore: 450,
    hasRtCores: false,
    minPsuWatts: 550,
    upscaler: "FSR 2 / NIS (Không có DLSS)",
    aiEcosystem: "CUDA 4GB VRAM (Chỉ chạy model rất nhỏ)",
  },
  "vga-rtx-2060-6gb": {
    vendor: "NVIDIA",
    vramGb: 6,
    bandwidthGbps: 336,
    tdpW: 160,
    lengthMm: 240,
    gamingScore: 35,
    blenderOptixScore: 1250,
    hasRtCores: true,
    minPsuWatts: 550,
    upscaler: "DLSS 2/3.5 Super Resolution",
    aiEcosystem: "CUDA 6GB VRAM (Native)",
  },
  "vga-rtx-2060-super-8gb": {
    vendor: "NVIDIA",
    vramGb: 8,
    bandwidthGbps: 448,
    tdpW: 175,
    lengthMm: 245,
    gamingScore: 42,
    blenderOptixScore: 1600,
    hasRtCores: true,
    minPsuWatts: 550,
    upscaler: "DLSS 2/3.5 Super Resolution",
    aiEcosystem: "CUDA 8GB VRAM (448 GB/s)",
  },
  "vga-rtx-3050-6gb": {
    vendor: "NVIDIA",
    vramGb: 6,
    bandwidthGbps: 168,
    tdpW: 70,
    lengthMm: 200,
    gamingScore: 29,
    blenderOptixScore: 1100,
    hasRtCores: true,
    minPsuWatts: 550,
    upscaler: "DLSS 2/3.5 Super Resolution",
    aiEcosystem: "CUDA 6GB VRAM (Tiết kiệm điện 70W)",
  },
  "vga-rtx-3050-8gb": {
    vendor: "NVIDIA",
    vramGb: 8,
    bandwidthGbps: 224,
    tdpW: 130,
    lengthMm: 235,
    gamingScore: 36,
    blenderOptixScore: 1500,
    hasRtCores: true,
    minPsuWatts: 550,
    upscaler: "DLSS 2/3.5 Super Resolution",
    aiEcosystem: "CUDA 8GB VRAM (Native)",
  },
  "vga-rtx-3060-12gb": {
    vendor: "NVIDIA",
    vramGb: 12,
    bandwidthGbps: 360,
    tdpW: 170,
    lengthMm: 245,
    gamingScore: 48,
    blenderOptixScore: 2450,
    hasRtCores: true,
    minPsuWatts: 550,
    upscaler: "DLSS 2/3.5 Super Resolution",
    aiEcosystem: "CUDA 12GB VRAM (Quốc dân AI giá rẻ)",
  },
  "vga-rtx-3060-ti-8gb": {
    vendor: "NVIDIA",
    vramGb: 8,
    bandwidthGbps: 448,
    tdpW: 200,
    lengthMm: 260,
    gamingScore: 56,
    blenderOptixScore: 3150,
    hasRtCores: true,
    minPsuWatts: 650,
    upscaler: "DLSS 2/3.5 Super Resolution",
    aiEcosystem: "CUDA 8GB VRAM (448 GB/s)",
  },
  "vga-rtx-3070-8gb": {
    vendor: "NVIDIA",
    vramGb: 8,
    bandwidthGbps: 448,
    tdpW: 220,
    lengthMm: 275,
    gamingScore: 62,
    blenderOptixScore: 3600,
    hasRtCores: true,
    minPsuWatts: 650,
    upscaler: "DLSS 2/3.5 Super Resolution",
    aiEcosystem: "CUDA 8GB VRAM (448 GB/s)",
  },

  // NVIDIA RTX 40 Series
  "vga-rtx-4060-8gb": {
    vendor: "NVIDIA",
    vramGb: 8,
    bandwidthGbps: 272,
    tdpW: 115,
    lengthMm: 250,
    gamingScore: 54,
    blenderOptixScore: 3100,
    hasRtCores: true,
    minPsuWatts: 550,
    upscaler: "DLSS 3 Frame Gen",
    aiEcosystem: "CUDA + TensorRT (Native)",
  },
  "vga-rtx-4060-ti-8gb": {
    vendor: "NVIDIA",
    vramGb: 8,
    bandwidthGbps: 288,
    tdpW: 160,
    lengthMm: 270,
    gamingScore: 62,
    blenderOptixScore: 3850,
    hasRtCores: true,
    minPsuWatts: 650,
    upscaler: "DLSS 3 Frame Gen",
    aiEcosystem: "CUDA 8GB VRAM (Native)",
  },
  "vga-rtx-4060-ti-16gb": {
    vendor: "NVIDIA",
    vramGb: 16,
    bandwidthGbps: 288,
    tdpW: 165,
    lengthMm: 295,
    gamingScore: 63,
    blenderOptixScore: 3900,
    hasRtCores: true,
    minPsuWatts: 650,
    upscaler: "DLSS 3 Frame Gen",
    aiEcosystem: "CUDA 16GB VRAM (Native)",
  },
  "vga-rtx-4070-12gb": {
    vendor: "NVIDIA",
    vramGb: 12,
    bandwidthGbps: 504,
    tdpW: 200,
    lengthMm: 280,
    gamingScore: 72,
    blenderOptixScore: 5400,
    hasRtCores: true,
    minPsuWatts: 750,
    upscaler: "DLSS 3 Frame Gen",
    aiEcosystem: "CUDA 12GB VRAM (Native)",
  },
  "vga-rtx-4070-super-12gb": {
    vendor: "NVIDIA",
    vramGb: 12,
    bandwidthGbps: 504,
    tdpW: 220,
    lengthMm: 295,
    gamingScore: 78,
    blenderOptixScore: 6300,
    hasRtCores: true,
    minPsuWatts: 750,
    upscaler: "DLSS 3.5 Ray Reconstruction",
    aiEcosystem: "CUDA 12GB VRAM (Native)",
  },
  "vga-rtx-4070-ti-super": {
    vendor: "NVIDIA",
    vramGb: 16,
    bandwidthGbps: 672,
    tdpW: 285,
    lengthMm: 325,
    gamingScore: 86,
    blenderOptixScore: 7500,
    hasRtCores: true,
    minPsuWatts: 850,
    upscaler: "DLSS 3.5 Ray Reconstruction",
    aiEcosystem: "CUDA 16GB VRAM (256-bit)",
  },
  "vga-rtx-4080-super-16gb": {
    vendor: "NVIDIA",
    vramGb: 16,
    bandwidthGbps: 736,
    tdpW: 320,
    lengthMm: 335,
    gamingScore: 93,
    blenderOptixScore: 9200,
    hasRtCores: true,
    minPsuWatts: 850,
    upscaler: "DLSS 3.5 Ray Reconstruction",
    aiEcosystem: "CUDA 16GB VRAM (736 GB/s)",
  },

  // NVIDIA RTX 50 Series
  "vga-rtx-5060-8gb": {
    vendor: "NVIDIA",
    vramGb: 8,
    bandwidthGbps: 448,
    tdpW: 150,
    lengthMm: 250,
    gamingScore: 67,
    blenderOptixScore: 4400,
    hasRtCores: true,
    minPsuWatts: 650,
    upscaler: "DLSS 4 Multi Frame Gen",
    aiEcosystem: "CUDA Blackwell FP4 (8GB)",
  },
  "vga-rtx-5060-ti-8gb": {
    vendor: "NVIDIA",
    vramGb: 8,
    bandwidthGbps: 448,
    tdpW: 180,
    lengthMm: 275,
    gamingScore: 74,
    blenderOptixScore: 5450,
    hasRtCores: true,
    minPsuWatts: 650,
    upscaler: "DLSS 4 Multi Frame Gen",
    aiEcosystem: "CUDA Blackwell FP4 (8GB)",
  },
  "vga-rtx-5060-ti-16gb": {
    vendor: "NVIDIA",
    vramGb: 16,
    bandwidthGbps: 448,
    tdpW: 180,
    lengthMm: 295,
    gamingScore: 76,
    blenderOptixScore: 5600,
    hasRtCores: true,
    minPsuWatts: 650,
    upscaler: "DLSS 4 Multi Frame Gen",
    aiEcosystem: "CUDA Blackwell FP4 (16GB)",
  },
  "vga-rtx-5070-12gb": {
    vendor: "NVIDIA",
    vramGb: 12,
    bandwidthGbps: 672,
    tdpW: 250,
    lengthMm: 295,
    gamingScore: 84,
    blenderOptixScore: 7600,
    hasRtCores: true,
    minPsuWatts: 750,
    upscaler: "DLSS 4 Multi Frame Gen",
    aiEcosystem: "CUDA Blackwell FP4 (12GB)",
  },
  "vga-rtx-5070-ti-16gb": {
    vendor: "NVIDIA",
    vramGb: 16,
    bandwidthGbps: 896,
    tdpW: 300,
    lengthMm: 325,
    gamingScore: 91,
    blenderOptixScore: 9300,
    hasRtCores: true,
    minPsuWatts: 850,
    upscaler: "DLSS 4 Multi Frame Gen",
    aiEcosystem: "CUDA Blackwell FP4 (16GB · 896 GB/s)",
  },
  "vga-rtx-5080-16gb": {
    vendor: "NVIDIA",
    vramGb: 16,
    bandwidthGbps: 960,
    tdpW: 360,
    lengthMm: 345,
    gamingScore: 96,
    blenderOptixScore: 11800,
    hasRtCores: true,
    minPsuWatts: 850,
    upscaler: "DLSS 4 Multi Frame Gen",
    aiEcosystem: "CUDA Blackwell FP4 (16GB · 960 GB/s)",
  },
  "vga-rtx-5090-32gb": {
    vendor: "NVIDIA",
    vramGb: 32,
    bandwidthGbps: 1792,
    tdpW: 575,
    lengthMm: 355,
    gamingScore: 100,
    blenderOptixScore: 17500,
    hasRtCores: true,
    minPsuWatts: 1000,
    upscaler: "DLSS 4 Multi Frame Gen",
    aiEcosystem: "CUDA Blackwell FP4 (32GB · 1.79 TB/s)",
  },

  // AMD Radeon
  "vga-rx-6600-8gb": {
    vendor: "AMD",
    vramGb: 8,
    bandwidthGbps: 224,
    tdpW: 132,
    lengthMm: 240,
    gamingScore: 46,
    blenderOptixScore: 1150,
    hasRtCores: true,
    minPsuWatts: 550,
    upscaler: "FSR 2/3 Upscaling",
    aiEcosystem: "Vulkan / ROCm (8GB VRAM)",
  },
  "vga-rx-6750-xt-12gb": {
    vendor: "AMD",
    vramGb: 12,
    bandwidthGbps: 432,
    tdpW: 250,
    lengthMm: 290,
    gamingScore: 62,
    blenderOptixScore: 1750,
    hasRtCores: true,
    minPsuWatts: 650,
    upscaler: "FSR 3 Upscaling",
    aiEcosystem: "ROCm / Vulkan llama.cpp (12GB)",
  },
  "vga-rx-7600-8gb": {
    vendor: "AMD",
    vramGb: 8,
    bandwidthGbps: 288,
    tdpW: 165,
    lengthMm: 250,
    gamingScore: 53,
    blenderOptixScore: 1500,
    hasRtCores: true,
    minPsuWatts: 550,
    upscaler: "FSR 3 Upscaling",
    aiEcosystem: "ROCm / Vulkan llama.cpp (8GB)",
  },
  "vga-rx-7700-xt-12gb": {
    vendor: "AMD",
    vramGb: 12,
    bandwidthGbps: 432,
    tdpW: 245,
    lengthMm: 295,
    gamingScore: 71,
    blenderOptixScore: 2150,
    hasRtCores: true,
    minPsuWatts: 650,
    upscaler: "FSR 3 Upscaling",
    aiEcosystem: "ROCm / Vulkan llama.cpp (12GB)",
  },
  "vga-rx-7800-xt-16gb": {
    vendor: "AMD",
    vramGb: 16,
    bandwidthGbps: 624,
    tdpW: 263,
    lengthMm: 310,
    gamingScore: 78,
    blenderOptixScore: 2650,
    hasRtCores: true,
    minPsuWatts: 750,
    upscaler: "FSR 3 Upscaling",
    aiEcosystem: "ROCm / Vulkan llama.cpp (16GB)",
  },
  "vga-rx-9070-16gb": {
    vendor: "AMD",
    vramGb: 16,
    bandwidthGbps: 640,
    tdpW: 220,
    lengthMm: 305,
    gamingScore: 82,
    blenderOptixScore: 3000,
    hasRtCores: true,
    minPsuWatts: 750,
    upscaler: "FSR 4 Upscaling",
    aiEcosystem: "ROCm / Vulkan llama.cpp (16GB)",
  },
  "vga-rtx-5050-8gb": {
    vendor: "NVIDIA",
    vramGb: 8,
    bandwidthGbps: 320,
    tdpW: 130,
    lengthMm: 230,
    gamingScore: 52,
    blenderOptixScore: 3300,
    hasRtCores: true,
    minPsuWatts: 550,
    upscaler: "DLSS 4 Multi Frame Gen",
    aiEcosystem: "CUDA Blackwell (8GB)",
  },
  "vga-rx-9060-xt-8gb": {
    vendor: "AMD",
    vramGb: 8,
    bandwidthGbps: 288,
    tdpW: 150,
    lengthMm: 250,
    gamingScore: 66,
    blenderOptixScore: 1700,
    hasRtCores: true,
    minPsuWatts: 550,
    upscaler: "FSR 4 Upscaling",
    aiEcosystem: "ROCm / Vulkan llama.cpp (8GB)",
  },
  "vga-rx-9060-xt-16gb": {
    vendor: "AMD",
    vramGb: 16,
    bandwidthGbps: 320,
    tdpW: 160,
    lengthMm: 260,
    gamingScore: 70,
    blenderOptixScore: 1800,
    hasRtCores: true,
    minPsuWatts: 650,
    upscaler: "FSR 4 Upscaling",
    aiEcosystem: "ROCm / Vulkan llama.cpp (16GB)",
  },
  "vga-rx-9070-xt-16gb": {
    vendor: "AMD",
    vramGb: 16,
    bandwidthGbps: 640,
    tdpW: 304,
    lengthMm: 325,
    gamingScore: 88,
    blenderOptixScore: 3400,
    hasRtCores: true,
    minPsuWatts: 850,
    upscaler: "FSR 4 Upscaling",
    aiEcosystem: "ROCm / Vulkan llama.cpp (16GB)",
  },
};

const MB_PROFILES: Record<string, MbProfile> = {
  "mb-a520m": {
    socket: "AM4",
    ramSupport: "DDR4",
    formFactor: "mATX",
    tier: "Entry",
  },
  "mb-b550m": {
    socket: "AM4",
    ramSupport: "DDR4",
    formFactor: "mATX",
    tier: "Mainstream",
  },
  "mb-h610m": {
    socket: "LGA1700",
    ramSupport: "DDR4",
    formFactor: "mATX",
    tier: "Entry",
  },
  "mb-b760m-ddr4": {
    socket: "LGA1700",
    ramSupport: "DDR4",
    formFactor: "mATX",
    tier: "Mainstream",
  },
  "mb-b760m-ddr5": {
    socket: "LGA1700",
    ramSupport: "DDR5",
    formFactor: "mATX",
    tier: "Mainstream",
  },
  // Legacy snapshot compatibility ID
  "mb-b760m": {
    socket: "LGA1700",
    ramSupport: "DDR4_OR_DDR5",
    formFactor: "mATX",
    tier: "Mainstream",
  },
  "mb-z790": {
    socket: "LGA1700",
    ramSupport: "DDR5",
    formFactor: "ATX",
    tier: "High-End",
  },
  "mb-a620m": {
    socket: "AM5",
    ramSupport: "DDR5",
    formFactor: "mATX",
    tier: "Entry",
  },
  "mb-b650m": {
    socket: "AM5",
    ramSupport: "DDR5",
    formFactor: "mATX",
    tier: "Mainstream",
  },
  "mb-b850": {
    socket: "AM5",
    ramSupport: "DDR5",
    formFactor: "ATX",
    tier: "Mainstream",
  },
  "mb-x870": {
    socket: "AM5",
    ramSupport: "DDR5",
    formFactor: "ATX",
    tier: "High-End",
  },
  "mb-b860m": {
    socket: "LGA1851",
    ramSupport: "DDR5",
    formFactor: "mATX",
    tier: "Mainstream",
  },
  "mb-z890": {
    socket: "LGA1851",
    ramSupport: "DDR5",
    formFactor: "ATX",
    tier: "High-End",
  },
};

const RAM_PROFILES: Record<string, RamProfile> = {
  "ram-ddr4-16gb-3200": {
    type: "DDR4",
    capacityGb: 16,
    speedMhz: 3200,
    isDualChannel: true,
  },
  "ram-ddr4-32gb-3200": {
    type: "DDR4",
    capacityGb: 32,
    speedMhz: 3200,
    isDualChannel: true,
  },
  "ram-ddr5-16gb-5600": {
    type: "DDR5",
    capacityGb: 16,
    speedMhz: 5600,
    isDualChannel: false,
  },
  "ram-ddr5-32gb-6000": {
    type: "DDR5",
    capacityGb: 32,
    speedMhz: 6000,
    isDualChannel: true,
  },
  "ram-ddr5-64gb-6000": {
    type: "DDR5",
    capacityGb: 64,
    speedMhz: 6000,
    isDualChannel: true,
  },
};

const SSD_PROFILES: Record<string, SsdProfile> = {
  "ssd-nvme-500gb": { capacityTb: 0.5, gen4HighSpeed: false },
  "ssd-nvme-gen4-1tb": { capacityTb: 1, gen4HighSpeed: false },
  "ssd-samsung-990-pro-1tb": { capacityTb: 1, gen4HighSpeed: true },
  "ssd-nvme-gen4-2tb": { capacityTb: 2, gen4HighSpeed: true },
};

const PSU_PROFILES: Record<string, PsuProfile> = {
  "psu-550w-bronze": { watts: 550, efficiency: "Bronze" },
  "psu-650w-bronze": { watts: 650, efficiency: "Bronze" },
  "psu-750w-gold": { watts: 750, efficiency: "Gold" },
  "psu-850w-gold": { watts: 850, efficiency: "Gold" },
  "psu-1000w-gold": { watts: 1000, efficiency: "Gold" },
};

const COOLER_PROFILES: Record<string, CoolerProfile> = {
  "cooler-idcooling-se-214-xt": {
    type: "air-single",
    maxTdpW: 180,
    radiatorMm: 0,
    heightMm: 150,
    coolingScore: 50,
  },
  "cooler-deepcool-ag400": {
    type: "air-single",
    maxTdpW: 220,
    radiatorMm: 0,
    heightMm: 150,
    coolingScore: 53,
  },
  "cooler-deepcool-ak400": {
    type: "air-single",
    maxTdpW: 220,
    radiatorMm: 0,
    heightMm: 155,
    coolingScore: 55,
  },
  "cooler-thermalright-pa120-se": {
    type: "air-dual",
    maxTdpW: 265,
    radiatorMm: 0,
    heightMm: 155,
    coolingScore: 76,
  },
  "cooler-idcooling-frozn-a620": {
    type: "air-dual",
    maxTdpW: 270,
    radiatorMm: 0,
    heightMm: 154,
    coolingScore: 78,
  },
  "cooler-deepcool-ak620": {
    type: "air-dual",
    maxTdpW: 260,
    radiatorMm: 0,
    heightMm: 160,
    coolingScore: 79,
  },
  "cooler-thermalright-frozen-notte-240": {
    type: "aio-240",
    maxTdpW: 280,
    radiatorMm: 240,
    heightMm: 53,
    coolingScore: 84,
  },
  "cooler-deepcool-ls520": {
    type: "aio-240",
    maxTdpW: 280,
    radiatorMm: 240,
    heightMm: 52,
    coolingScore: 85,
  },
  "cooler-corsair-nautilus-240": {
    type: "aio-240",
    maxTdpW: 280,
    radiatorMm: 240,
    heightMm: 55,
    coolingScore: 86,
  },
  "cooler-thermalright-frozen-notte-360": {
    type: "aio-360",
    maxTdpW: 320,
    radiatorMm: 360,
    heightMm: 53,
    coolingScore: 95,
  },
  "cooler-deepcool-lt720": {
    type: "aio-360",
    maxTdpW: 320,
    radiatorMm: 360,
    heightMm: 52,
    coolingScore: 96,
  },
  "cooler-corsair-nautilus-360": {
    type: "aio-360",
    maxTdpW: 340,
    radiatorMm: 360,
    heightMm: 55,
    coolingScore: 98,
  },
};

const CASE_PROFILES: Record<string, CaseProfile> = {
  "case-centaur-matx": {
    maxFormFactor: "mATX",
    maxRadiatorMm: 240,
    maxGpuLengthMm: 310,
    maxCoolerHeightMm: 160,
    airflowScore: 66,
    includedFans: 3,
  },
  "case-xigmatek-aqua-m": {
    maxFormFactor: "mATX",
    maxRadiatorMm: 240,
    maxGpuLengthMm: 320,
    maxCoolerHeightMm: 160,
    airflowScore: 68,
    includedFans: 3,
  },
  "case-xigmatek-gaming-x": {
    maxFormFactor: "ATX",
    maxRadiatorMm: 240,
    maxGpuLengthMm: 320,
    maxCoolerHeightMm: 160,
    airflowScore: 70,
    includedFans: 3,
  },
  "case-deepcool-ch370": {
    maxFormFactor: "mATX",
    maxRadiatorMm: 360,
    maxGpuLengthMm: 320,
    maxCoolerHeightMm: 165,
    airflowScore: 76,
    includedFans: 1,
  },
  "case-montech-air-100": {
    maxFormFactor: "mATX",
    maxRadiatorMm: 240,
    maxGpuLengthMm: 330,
    maxCoolerHeightMm: 161,
    airflowScore: 82,
    includedFans: 4,
  },
  "case-montech-air-903-max": {
    maxFormFactor: "ATX",
    maxRadiatorMm: 360,
    maxGpuLengthMm: 400,
    maxCoolerHeightMm: 180,
    airflowScore: 94,
    includedFans: 4,
  },
  "case-deepcool-ch560": {
    maxFormFactor: "ATX",
    maxRadiatorMm: 360,
    maxGpuLengthMm: 380,
    maxCoolerHeightMm: 175,
    airflowScore: 92,
    includedFans: 4,
  },
  "case-nzxt-h5-flow": {
    maxFormFactor: "ATX",
    maxRadiatorMm: 240,
    maxGpuLengthMm: 365,
    maxCoolerHeightMm: 165,
    airflowScore: 86,
    includedFans: 2,
  },
  "case-nzxt-h6-flow": {
    maxFormFactor: "ATX",
    maxRadiatorMm: 360,
    maxGpuLengthMm: 365,
    maxCoolerHeightMm: 163,
    airflowScore: 93,
    includedFans: 3,
  },
  "case-lianli-lancool-216": {
    maxFormFactor: "ATX",
    maxRadiatorMm: 360,
    maxGpuLengthMm: 392,
    maxCoolerHeightMm: 180,
    airflowScore: 98,
    includedFans: 3,
  },
};

export const PRESET_BUILDS: PresetBuild[] = [
  {
    id: "starter-8-12m",
    name: "14–16 Triệu Phổ Thông (1080p)",
    shortLabel: "Tiết kiệm 1080p",
    budgetBadge: "14 – 16 Tr",
    tagline: "Ryzen 5 5500 + RX 6600 8GB + DDR4 16GB chiến mượt eSports & 1080p tiết kiệm",
    highlightUseCase: "Valorant / LoL · AAA 1080p · Văn phòng",
    parts: {
      CPU: "cpu-ryzen-5-5500",
      Mainboard: "mb-a520m",
      RAM: "ram-ddr4-16gb-3200",
      VGA: "vga-rx-6600-8gb",
      SSD: "ssd-nvme-500gb",
      PSU: "psu-550w-bronze",
      Cooler: "cooler-idcooling-se-214-xt",
      Case: "case-xigmatek-aqua-m",
    },
  },
  {
    id: "budget-1080p",
    name: "20–22 Triệu Quốc Dân 1080p",
    shortLabel: "Quốc dân 1080p",
    budgetBadge: "20 – 22 Tr",
    tagline: "Core i5-12400F + RTX 4060 8GB + B760M DDR4 chơi mượt AAA 1080p & lập trình",
    highlightUseCase: "eSports 240Hz · AAA 1080p DLSS · Dev cơ bản",
    parts: {
      CPU: "cpu-core-i5-12400f",
      Mainboard: "mb-b760m-ddr4",
      RAM: "ram-ddr4-16gb-3200",
      VGA: "vga-rtx-4060-8gb",
      SSD: "ssd-nvme-500gb",
      PSU: "psu-650w-bronze",
      Cooler: "cooler-deepcool-ag400",
      Case: "case-xigmatek-gaming-x",
    },
  },
  {
    id: "gaming-2k-ai",
    name: "45–48 Triệu Gaming 2K & AI 16GB",
    shortLabel: "2K + AI 16GB",
    budgetBadge: "45 – 48 Tr",
    tagline: "Ryzen 5 7500F + RTX 5060 Ti 16GB GDDR7 + 32GB DDR5 cân 2K & Ollama 14B",
    highlightUseCase: "Gaming 2K · Ollama 14B · ComfyUI SDXL",
    parts: {
      CPU: "cpu-ryzen-5-7500f",
      Mainboard: "mb-b650m",
      RAM: "ram-ddr5-32gb-6000",
      VGA: "vga-rtx-5060-ti-16gb",
      SSD: "ssd-nvme-gen4-1tb",
      PSU: "psu-750w-gold",
      Cooler: "cooler-idcooling-frozn-a620",
      Case: "case-montech-air-100",
    },
  },
  {
    id: "gaming-2k-amd",
    name: "60–65 Triệu Gaming X3D 2K Ultra",
    shortLabel: "Gaming 9800X3D",
    budgetBadge: "60 – 65 Tr",
    tagline: "Ryzen 7 9800X3D + RX 9070 XT 16GB + B850 + 32GB DDR5 tối đa FPS 2K",
    highlightUseCase: "Valorant 600+ FPS · AAA 2K Ultra · Stream",
    parts: {
      CPU: "cpu-ryzen-7-9800x3d",
      Mainboard: "mb-b850",
      RAM: "ram-ddr5-32gb-6000",
      VGA: "vga-rx-9070-xt-16gb",
      SSD: "ssd-nvme-gen4-1tb",
      PSU: "psu-850w-gold",
      Cooler: "cooler-thermalright-frozen-notte-240",
      Case: "case-montech-air-903-max",
    },
  },
  {
    id: "flagship-ai-4k",
    name: "105+ Triệu Workstation AI & 4K",
    shortLabel: "Ultra AI & 4K",
    budgetBadge: "105+ Tr",
    tagline: "Core Ultra 7 265K + RTX 5080 16GB + Z890 + 64GB DDR5 & SSD 2TB",
    highlightUseCase: "4K Ray Tracing · Blender OptiX · Ollama 32B",
    parts: {
      CPU: "cpu-core-ultra-7-265k",
      Mainboard: "mb-z890",
      RAM: "ram-ddr5-64gb-6000",
      VGA: "vga-rtx-5080-16gb",
      SSD: "ssd-nvme-gen4-2tb",
      PSU: "psu-1000w-gold",
      Cooler: "cooler-corsair-nautilus-360",
      Case: "case-nzxt-h6-flow",
    },
  },
];

export const BUDGET_TIER_PSU_650 = 16_000_000;
export const BUDGET_TIER_RAM_32GB = 22_000_000;
export const BUDGET_TIER_HIGH_ALL = 25_000_000;

export function getRecommendedMbExamples(socket: SocketType): string {
  switch (socket) {
    case "LGA1851":
      return "B860M / Z890";
    case "AM5":
      return "B650M / B850 / X870";
    case "AM4":
      return "B550M";
    case "LGA1700":
    default:
      return "B760M DDR5 / Z790";
  }
}

export function inferCpuProfile(comp?: TrackedComponent): CpuProfile {
  if (comp && CPU_PROFILES[comp.id]) return CPU_PROFILES[comp.id];
  const name = (comp?.name ?? "").toLowerCase();
  const isLga1851 =
    name.includes("ultra") ||
    name.includes("245k") ||
    name.includes("265k") ||
    name.includes("285k") ||
    name.includes("270k") ||
    name.includes("250k");
  const isAm4 =
    name.includes("5500") ||
    name.includes("5600") ||
    name.includes("5700") ||
    name.includes("am4");
  const isAm5 =
    !isAm4 &&
    (name.includes("ryzen") ||
      name.includes("7500") ||
      name.includes("7600") ||
      name.includes("7700") ||
      name.includes("7800") ||
      name.includes("9700") ||
      name.includes("9800") ||
      name.includes("9900") ||
      name.includes("9600") ||
      name.includes("7950") ||
      name.includes("9950") ||
      name.includes("am5"));
  const socket: SocketType = isLga1851
    ? "LGA1851"
    : isAm4
      ? "AM4"
      : isAm5
        ? "AM5"
        : "LGA1700";

  const isHighVrm =
    name.includes("13700k") ||
    name.includes("14700k") ||
    name.includes("285k") ||
    name.includes("7950") ||
    name.includes("9950") ||
    name.includes("9900x");
  const isMidVrm =
    isHighVrm ||
    name.includes("14600") ||
    name.includes("245k") ||
    name.includes("265k") ||
    name.includes("270k") ||
    name.includes("250k") ||
    name.includes("5700") ||
    name.includes("7700") ||
    name.includes("7800") ||
    name.includes("9700") ||
    name.includes("9800");
  const tdpW =
    name.includes("9950") || name.includes("7950")
      ? 170
      : isLga1851 ||
          name.includes("14600k") ||
          name.includes("13700k") ||
          name.includes("14700k") ||
          name.includes("7800x3d") ||
          name.includes("9800x3d")
        ? 125
        : name.includes("5700x3d")
          ? 105
          : 65;
  const requiresGold750Psu =
    isHighVrm ||
    name.includes("14600k") ||
    name.includes("ultra") ||
    name.includes("x3d");

  const profile: CpuProfile = {
    socket,
    cores: name.includes("9950") || name.includes("7950")
      ? 16
      : name.includes("285k")
        ? 24
        : name.includes("265k") || name.includes("14700")
          ? 20
          : name.includes("14600") || name.includes("245k")
            ? 14
            : name.includes("12100")
              ? 4
              : 8,
    threads: name.includes("9950") || name.includes("7950")
      ? 32
      : name.includes("14700")
        ? 28
        : name.includes("285k")
          ? 24
          : name.includes("14600") || name.includes("265k")
            ? 20
            : name.includes("12100")
              ? 8
              : 16,
    tdpW,
    gamingIndex: isAm4 ? 62 : name.includes("x3d") ? 96 : name.includes("ultra") ? 85 : 75,
    multiCoreIndex: isAm4 ? 54 : 70,
    supportsDdr4: socket === "AM4" || socket === "LGA1700",
    supportsDdr5: socket !== "AM4",
    vrmTierRequired: isHighVrm ? "high" : isMidVrm ? "mid" : "entry",
    requiresDualChannel32Gb: isMidVrm || name.includes("ultra"),
    requiresGold750Psu,
    requiresDualTowerOrAio: requiresGold750Psu || tdpW >= 105,
  };
  // Auto-Discovery: suy luận số nhân/luồng từ spec_note ("24 nhân / 24 luồng")
  const note = (comp?.spec_note ?? "").toLowerCase();
  const coreMatch = note.match(/(\d+)\s*nhân/);
  const threadMatch = note.match(/(\d+)\s*luồng/);
  if (coreMatch) profile.cores = Number(coreMatch[1]);
  if (threadMatch) profile.threads = Number(threadMatch[1]);
  else if (coreMatch && socket !== "LGA1851") profile.threads = profile.cores * 2;
  else if (coreMatch) profile.threads = profile.cores;
  return profile;
}

export function inferGpuProfile(comp?: TrackedComponent): GpuProfile {
  if (comp && GPU_PROFILES[comp.id]) return GPU_PROFILES[comp.id];
  const name = `${comp?.name ?? ""} ${comp?.spec_note ?? ""}`.toLowerCase();
  const isAmd = name.includes("rx ") || name.includes("radeon");
  const isGtx = name.includes("gtx");
  const vramGb = name.includes("5090")
    ? 32
    : name.includes("5080") || name.includes("9070")
      ? 16
      : name.includes("32gb")
    ? 32
    : name.includes("16gb")
      ? 16
      : name.includes("12gb")
        ? 12
        : name.includes("6gb")
          ? 6
          : name.includes("4gb")
            ? 4
            : 8;
  const minPsuWatts: GpuProfile["minPsuWatts"] =
    vramGb >= 32
      ? 1000
      : name.includes("4070 ti") ||
          name.includes("5070 ti") ||
          name.includes("4080") ||
          name.includes("5080") ||
          name.includes("9070 xt")
        ? 850
        : (vramGb >= 12 && !name.includes("3060"))
          ? 750
          : name.includes("ti") || name.includes("5060") || name.includes("3070")
            ? 650
            : 550;

  return {
    vendor: isAmd ? "AMD" : "NVIDIA",
    vramGb,
    bandwidthGbps:
      vramGb >= 32 ? 1792 : vramGb >= 16 ? 500 : vramGb >= 12 ? 432 : vramGb <= 6 ? 192 : 288,
    tdpW: vramGb >= 32 ? 575 : vramGb >= 16 ? 260 : vramGb <= 6 ? 115 : 180,
    lengthMm: vramGb >= 16 ? 320 : vramGb <= 6 ? 225 : 260,
    gamingScore: vramGb >= 32 ? 99 : vramGb >= 16 ? 78 : vramGb <= 6 ? 30 : 58,
    blenderOptixScore: isAmd
      ? vramGb * 200
      : isGtx
        ? 450
        : vramGb >= 32
          ? 17500
          : vramGb * 400,
    hasRtCores: !isGtx,
    minPsuWatts,
    upscaler: isAmd ? "FSR" : isGtx ? "FSR 2 / NIS (Không có DLSS)" : "DLSS",
    aiEcosystem: isAmd ? "ROCm / Vulkan" : `CUDA ${vramGb}GB VRAM`,
  };
}

export function inferMbProfile(comp?: TrackedComponent): MbProfile {
  if (comp && MB_PROFILES[comp.id]) return MB_PROFILES[comp.id];
  const name = (comp?.name ?? "").toLowerCase();
  const isLga1851 =
    name.includes("b860") || name.includes("z890") || name.includes("1851");
  const isAm4 =
    name.includes("a520") || name.includes("b550") || name.includes("am4");
  const isAm5 =
    name.includes("a620") ||
    name.includes("b650") ||
    name.includes("b850") ||
    name.includes("x870") ||
    name.includes("am5");
  const socket: SocketType = isLga1851
    ? "LGA1851"
    : isAm4
      ? "AM4"
      : isAm5
        ? "AM5"
        : "LGA1700";

  let ramSupport: MbProfile["ramSupport"] = "DDR5";
  if (isAm4 || name.includes("h610")) {
    ramSupport = "DDR4";
  } else if (name.includes("b760")) {
    if (name.includes("ddr4") || name.includes("d4")) {
      ramSupport = "DDR4";
    } else if (name.includes("ddr5") || name.includes("d5")) {
      ramSupport = "DDR5";
    } else {
      ramSupport = "DDR4_OR_DDR5";
    }
  }

  const isAtx =
    name.includes("z790") ||
    name.includes("z890") ||
    name.includes("x870") ||
    (name.includes("b850") && !name.includes("b850m"));
  const tier: MbProfile["tier"] =
    name.includes("a520") || name.includes("h610") || name.includes("a620")
      ? "Entry"
      : name.includes("z790") || name.includes("z890") || name.includes("x870")
        ? "High-End"
        : "Mainstream";

  return {
    socket,
    ramSupport,
    formFactor: isAtx ? "ATX" : "mATX",
    tier,
  };
}

export function inferRamProfile(comp?: TrackedComponent): RamProfile {
  if (comp && RAM_PROFILES[comp.id]) return RAM_PROFILES[comp.id];
  const name = (comp?.name ?? "").toLowerCase();
  const isDdr4 = name.includes("ddr4");
  const capacityGb = name.includes("64gb")
    ? 64
    : name.includes("32gb")
      ? 32
      : 16;
  const isDualChannel = !(
    name.includes("1x16") ||
    name.includes("1x8") ||
    name.includes("1x32") ||
    (!isDdr4 && capacityGb === 16 && !name.includes("2x8"))
  );
  return {
    type: isDdr4 ? "DDR4" : "DDR5",
    capacityGb,
    speedMhz: isDdr4 ? 3200 : capacityGb === 16 ? 5600 : 6000,
    isDualChannel,
  };
}

export function inferSsdProfile(comp?: TrackedComponent): SsdProfile {
  if (comp && SSD_PROFILES[comp.id]) return SSD_PROFILES[comp.id];
  const name = (comp?.name ?? "").toLowerCase();
  const is500Gb = name.includes("500gb") || name.includes("512gb");
  return {
    capacityTb: is500Gb ? 0.5 : name.includes("2tb") ? 2 : 1,
    gen4HighSpeed: name.includes("990") || name.includes("2tb"),
  };
}

export function inferPsuProfile(comp?: TrackedComponent): PsuProfile {
  if (comp && PSU_PROFILES[comp.id]) return PSU_PROFILES[comp.id];
  const name = (comp?.name ?? "").toLowerCase();
  const match = name.match(/(\d{3,4})\s*w/);
  const watts = match ? Number(match[1]) : 750;
  return {
    watts,
    efficiency: name.includes("bronze") ? "Bronze" : "Gold",
  };
}

export function inferCoolerProfile(comp?: TrackedComponent): CoolerProfile {
  if (comp && COOLER_PROFILES[comp.id]) return COOLER_PROFILES[comp.id];
  const name = `${comp?.name ?? ""} ${comp?.spec_note ?? ""}`.toLowerCase();
  if (name.includes("360") || name.includes("lt720")) {
    return {
      type: "aio-360",
      maxTdpW: 320,
      radiatorMm: 360,
      heightMm: 54,
      coolingScore: 95,
    };
  }
  if (
    name.includes("240") ||
    name.includes("ls520") ||
    name.includes("aio") ||
    name.includes("tản nhiệt nước")
  ) {
    return {
      type: "aio-240",
      maxTdpW: 280,
      radiatorMm: 240,
      heightMm: 54,
      coolingScore: 84,
    };
  }
  if (
    name.includes("tháp đôi") ||
    name.includes("pa120") ||
    name.includes("ak620") ||
    name.includes("a620") ||
    name.includes("assassin")
  ) {
    return {
      type: "air-dual",
      maxTdpW: 265,
      radiatorMm: 0,
      heightMm: 158,
      coolingScore: 76,
    };
  }
  return {
    type: "air-single",
    maxTdpW: 220,
    radiatorMm: 0,
    heightMm: 155,
    coolingScore: 55,
  };
}

export function inferCaseProfile(comp?: TrackedComponent): CaseProfile {
  if (comp && CASE_PROFILES[comp.id]) return CASE_PROFILES[comp.id];
  const name = `${comp?.name ?? ""} ${comp?.spec_note ?? ""}`.toLowerCase();
  const hasAtx = /\batx\b/.test(name);
  const isMatxOnly =
    name.includes("ch370") ||
    name.includes("aqua m") ||
    name.includes("centaur") ||
    name.includes("air 100") ||
    (name.includes("micro-atx") && !name.includes("/ atx")) ||
    ((/\bmatx\b/.test(name) || name.includes("(matx)")) && !hasAtx);
  const supports360 = name.includes("360");
  return {
    maxFormFactor: isMatxOnly ? "mATX" : "ATX",
    maxRadiatorMm: supports360 ? 360 : 240,
    maxGpuLengthMm: isMatxOnly ? 320 : 370,
    maxCoolerHeightMm: 162,
    airflowScore: 75,
    includedFans: 3,
  };
}

export type MonitorResolution = "1080p" | "1440p" | "4K";
export type MonitorPanelType = "IPS" | "OLED" | "VA";
export type MonitorSegment =
  | "esports-1080p"
  | "gaming-2k"
  | "esports-pro"
  | "creator-work";

export interface MonitorProfile {
  sizeInch: number;
  resolution: MonitorResolution;
  refreshHz: number;
  panel: MonitorPanelType;
  colorAccuracy: number; // 0-100
  colorGamutLabel: string;
  ergonomicPivot: boolean;
  usbCPowerDelivery: boolean;
  segment: MonitorSegment;
}

const MONITOR_PROFILES: Record<string, MonitorProfile> = {
  "mon-aoc-24g42e": {
    sizeInch: 24,
    resolution: "1080p",
    refreshHz: 180,
    panel: "IPS",
    colorAccuracy: 78,
    colorGamutLabel: "99% sRGB",
    ergonomicPivot: false,
    usbCPowerDelivery: false,
    segment: "esports-1080p",
  },
  "mon-asus-vg249q3a": {
    sizeInch: 24,
    resolution: "1080p",
    refreshHz: 180,
    panel: "IPS",
    colorAccuracy: 79,
    colorGamutLabel: "99% sRGB",
    ergonomicPivot: false,
    usbCPowerDelivery: false,
    segment: "esports-1080p",
  },
  "mon-msi-mag-255f": {
    sizeInch: 25,
    resolution: "1080p",
    refreshHz: 240,
    panel: "IPS",
    colorAccuracy: 77,
    colorGamutLabel: "99% sRGB",
    ergonomicPivot: false,
    usbCPowerDelivery: false,
    segment: "esports-1080p",
  },
  "mon-gigabyte-gs27qa": {
    sizeInch: 27,
    resolution: "1440p",
    refreshHz: 180,
    panel: "IPS",
    colorAccuracy: 82,
    colorGamutLabel: "100% sRGB",
    ergonomicPivot: false,
    usbCPowerDelivery: false,
    segment: "gaming-2k",
  },
  "mon-msi-mag-275qf": {
    sizeInch: 27,
    resolution: "1440p",
    refreshHz: 210,
    panel: "IPS",
    colorAccuracy: 86,
    colorGamutLabel: "95% DCI-P3",
    ergonomicPivot: false,
    usbCPowerDelivery: false,
    segment: "gaming-2k",
  },
  "mon-asus-xg27acs": {
    sizeInch: 27,
    resolution: "1440p",
    refreshHz: 180,
    panel: "IPS",
    colorAccuracy: 90,
    colorGamutLabel: "97% DCI-P3",
    ergonomicPivot: true,
    usbCPowerDelivery: true,
    segment: "gaming-2k",
  },
  "mon-lg-27gs75q": {
    sizeInch: 27,
    resolution: "1440p",
    refreshHz: 180,
    panel: "IPS",
    colorAccuracy: 85,
    colorGamutLabel: "99% sRGB",
    ergonomicPivot: true,
    usbCPowerDelivery: false,
    segment: "gaming-2k",
  },
  "mon-asus-vg27aqm5a": {
    sizeInch: 27,
    resolution: "1440p",
    refreshHz: 300,
    panel: "IPS",
    colorAccuracy: 88,
    colorGamutLabel: "95% DCI-P3",
    ergonomicPivot: true,
    usbCPowerDelivery: false,
    segment: "esports-pro",
  },
  "mon-gigabyte-m27up": {
    sizeInch: 27,
    resolution: "4K",
    refreshHz: 160,
    panel: "IPS",
    colorAccuracy: 91,
    colorGamutLabel: "95% DCI-P3",
    ergonomicPivot: true,
    usbCPowerDelivery: true,
    segment: "esports-pro",
  },
  "mon-aoc-q27g4zd": {
    sizeInch: 27,
    resolution: "1440p",
    refreshHz: 280,
    panel: "OLED",
    colorAccuracy: 96,
    colorGamutLabel: "99% DCI-P3",
    ergonomicPivot: true,
    usbCPowerDelivery: false,
    segment: "esports-pro",
  },
  "mon-asus-xg27ucs": {
    sizeInch: 27,
    resolution: "4K",
    refreshHz: 160,
    panel: "IPS",
    colorAccuracy: 92,
    colorGamutLabel: "95% DCI-P3",
    ergonomicPivot: true,
    usbCPowerDelivery: true,
    segment: "esports-pro",
  },
  "mon-dell-u2424h": {
    sizeInch: 24,
    resolution: "1080p",
    refreshHz: 120,
    panel: "IPS",
    colorAccuracy: 93,
    colorGamutLabel: "100% sRGB",
    ergonomicPivot: true,
    usbCPowerDelivery: false,
    segment: "creator-work",
  },
  "mon-asus-pa278qv": {
    sizeInch: 27,
    resolution: "1440p",
    refreshHz: 75,
    panel: "IPS",
    colorAccuracy: 95,
    colorGamutLabel: "100% sRGB Calman",
    ergonomicPivot: true,
    usbCPowerDelivery: false,
    segment: "creator-work",
  },
  "mon-lg-27up850": {
    sizeInch: 27,
    resolution: "4K",
    refreshHz: 60,
    panel: "IPS",
    colorAccuracy: 94,
    colorGamutLabel: "95% DCI-P3",
    ergonomicPivot: true,
    usbCPowerDelivery: true,
    segment: "creator-work",
  },
  "mon-dell-u2724d": {
    sizeInch: 27,
    resolution: "1440p",
    refreshHz: 120,
    panel: "IPS",
    colorAccuracy: 97,
    colorGamutLabel: "98% DCI-P3 / IPS Black",
    ergonomicPivot: true,
    usbCPowerDelivery: false,
    segment: "creator-work",
  },
};

export function inferMonitorProfile(comp?: TrackedComponent): MonitorProfile {
  if (comp && MONITOR_PROFILES[comp.id]) return MONITOR_PROFILES[comp.id];
  const raw = `${comp?.name ?? ""} ${comp?.spec_note ?? ""}`.toLowerCase();

  const sizeMatch = raw.match(/(2[3457]|3[24])(?:\.\d)?\s*(?:"|inch)/i);
  const sizeInch = sizeMatch ? Number(sizeMatch[1]) : 27;

  const resolution: MonitorResolution =
    /(?<![a-z0-9])(?:4k|uhd|2160p|3840)(?![a-z0-9])/i.test(raw)
      ? "4K"
      : /(?<![a-z0-9])(?:2k|qhd|wqhd|1440p|2560)(?![a-z0-9])/i.test(raw)
        ? "1440p"
        : "1080p";

  const hzMatch = raw.match(/(\d{2,3})\s*hz/i);
  const refreshHz = hzMatch ? Number(hzMatch[1]) : 165;

  const panel: MonitorPanelType = /oled/i.test(raw)
    ? "OLED"
    : /\bva\b/i.test(raw)
      ? "VA"
      : "IPS";

  const isCreatorBrand =
    /ultrasharp|proart|creator|đồ họa|chuẩn màu|ips black|calman/i.test(raw);
  const colorAccuracy =
    panel === "OLED" ? 96 : isCreatorBrand ? 94 : /dci-p3/i.test(raw) ? 88 : 80;
  const colorGamutMatch = raw.match(/(\d{2,3}%\s*(?:dci-p3|srgb))/i);
  const colorGamutLabel = colorGamutMatch
    ? colorGamutMatch[1].toUpperCase()
    : panel === "OLED"
      ? "99% DCI-P3"
      : "99% sRGB";

  const ergonomicPivot = /xoay dọc|pivot|công thái|ultrasharp|proart|strix|ultragear/i.test(
    raw
  );
  const usbCPowerDelivery = /usb-c|type-c|pd\s*\d+w/i.test(raw);

  const segment: MonitorSegment = isCreatorBrand
    ? "creator-work"
    : (resolution === "1440p" && refreshHz >= 240) ||
        (resolution === "4K" && refreshHz >= 144) ||
        panel === "OLED"
      ? "esports-pro"
      : resolution === "1440p"
        ? "gaming-2k"
        : "esports-1080p";

  return {
    sizeInch,
    resolution,
    refreshHz,
    panel,
    colorAccuracy,
    colorGamutLabel,
    ergonomicPivot,
    usbCPowerDelivery,
    segment,
  };
}

export function checkMainboardAdequateFast(
  cpu: CpuProfile,
  mb: MbProfile,
  allowDdr4ForMidLga1700: boolean,
  effectiveBudget: number
): boolean {
  if (cpu.vrmTierRequired !== "entry" && mb.tier === "Entry") {
    return false;
  }
  if (
    cpu.vrmTierRequired === "high" &&
    mb.tier !== "High-End" &&
    mb.formFactor !== "ATX"
  ) {
    return false;
  }
  if (
    !allowDdr4ForMidLga1700 &&
    cpu.socket === "LGA1700" &&
    cpu.vrmTierRequired !== "entry" &&
    mb.ramSupport === "DDR4"
  ) {
    return false;
  }
  if (effectiveBudget >= BUDGET_TIER_HIGH_ALL && mb.tier === "Entry") {
    return false;
  }
  return true;
}

export function checkPsuAdequateFast(
  cpu: CpuProfile,
  gpu: GpuProfile,
  psu: PsuProfile,
  effectiveBudget: number
): boolean {
  let minWatts: number = gpu.minPsuWatts;
  let requireGold = gpu.minPsuWatts >= 750;
  if (cpu.requiresGold750Psu) {
    if (minWatts < 750) minWatts = 750;
    requireGold = true;
  }
  if (effectiveBudget >= BUDGET_TIER_HIGH_ALL) {
    if (minWatts < 750) minWatts = 750;
    requireGold = true;
  } else if (effectiveBudget >= BUDGET_TIER_PSU_650 || cpu.tdpW > 65) {
    if (minWatts < 650) minWatts = 650;
  }
  return psu.watts >= minWatts && (!requireGold || psu.efficiency === "Gold");
}

export function checkRamAdequateFast(
  cpu: CpuProfile,
  ram: RamProfile,
  effectiveBudget: number
): boolean {
  const needs32Gb =
    effectiveBudget >= BUDGET_TIER_RAM_32GB || cpu.requiresDualChannel32Gb;
  if (
    !ram.isDualChannel &&
    (needs32Gb || effectiveBudget >= BUDGET_TIER_PSU_650)
  ) {
    return false;
  }
  if (needs32Gb && ram.capacityGb < 32) {
    return false;
  }
  return true;
}

export function checkCaseCompatibleFast(
  pcCase: CaseProfile,
  mb: MbProfile,
  gpu: GpuProfile,
  cooler: CoolerProfile
): boolean {
  if (mb.formFactor === "ATX" && pcCase.maxFormFactor !== "ATX") return false;
  if (cooler.radiatorMm > 0 && pcCase.maxRadiatorMm < cooler.radiatorMm) {
    return false;
  }
  if (cooler.radiatorMm === 0 && pcCase.maxCoolerHeightMm < cooler.heightMm) {
    return false;
  }
  if (pcCase.maxGpuLengthMm < gpu.lengthMm) return false;
  return true;
}

export function isMainboardAdequateForCpu(
  cpu: CpuProfile,
  mb: MbProfile,
  opts?: { allowDdr4ForMidLga1700?: boolean; effectiveBudget?: number }
): { ok: boolean; severity: "error" | "warning" | "ok"; reason?: string } {
  const recommended = getRecommendedMbExamples(cpu.socket);

  if (cpu.vrmTierRequired !== "entry" && mb.tier === "Entry") {
    return {
      ok: false,
      severity: "error",
      reason: `Bo mạch chủ dòng phổ thông cắt giảm (${mb.socket}) có VRM mỏng, không đáp ứng ổn định dòng điện cho CPU hiệu năng cao. Khuyến nghị dùng ${recommended}.`,
    };
  }

  if (
    cpu.vrmTierRequired === "high" &&
    mb.tier !== "High-End" &&
    mb.formFactor !== "ATX"
  ) {
    return {
      ok: false,
      severity: "warning",
      reason: `CPU đầu bảng TDP cao nên ghép với bo mạch chủ chuẩn ATX / High-End VRM khỏe (${recommended}) để giữ xung boost ổn định dài hạn.`,
    };
  }

  if (
    !opts?.allowDdr4ForMidLga1700 &&
    cpu.socket === "LGA1700" &&
    cpu.vrmTierRequired !== "entry" &&
    mb.ramSupport === "DDR4"
  ) {
    return {
      ok: false,
      severity: "warning",
      reason: `CPU dòng K ${cpu.socket} nên ghép với bo mạch chủ tầm trung–cao ${recommended} để tối ưu xung nhịp VRM và băng thông RAM.`,
    };
  }

  if ((opts?.effectiveBudget ?? 0) >= BUDGET_TIER_HIGH_ALL && mb.tier === "Entry") {
    return {
      ok: false,
      severity: "warning",
      reason: `Dàn máy từ ${formatVND(BUDGET_TIER_HIGH_ALL)} trở lên nên dùng bo mạch chủ tầm trung–cao (${recommended}) thay vì bản Entry cắt giảm pha nguồn.`,
    };
  }

  return { ok: true, severity: "ok" };
}

export function isCoolerAdequateForCpu(
  cpu: CpuProfile,
  cooler: CoolerProfile
): boolean {
  if (cpu.requiresDualTowerOrAio || cpu.tdpW >= 105) {
    return cooler.type !== "air-single" && cooler.maxTdpW >= 240;
  }
  return cooler.maxTdpW >= cpu.tdpW;
}

export function getRequiredPsuTier(
  cpu: CpuProfile,
  gpu: GpuProfile,
  effectiveBudget: number
): { minWatts: number; requireGold: boolean; reason: string } {
  let minWatts: number = gpu.minPsuWatts;
  let requireGold = gpu.minPsuWatts >= 750;
  const triggers: string[] = [];

  if (gpu.minPsuWatts >= 850) {
    triggers.push(`VGA công suất lớn cần tối thiểu ${gpu.minPsuWatts}W Gold`);
  } else if (gpu.minPsuWatts >= 650) {
    triggers.push(`VGA tầm trung/cận cao cần tối thiểu ${gpu.minPsuWatts}W`);
  }

  if (cpu.requiresGold750Psu) {
    minWatts = Math.max(minWatts, 750);
    requireGold = true;
    triggers.push("CPU dòng K / X3D / Core Ultra / Ryzen 9");
  }

  if (effectiveBudget >= BUDGET_TIER_HIGH_ALL) {
    minWatts = Math.max(minWatts, 750);
    requireGold = true;
    triggers.push(`cấu hình từ ${formatVND(BUDGET_TIER_HIGH_ALL)}`);
  } else if (effectiveBudget >= BUDGET_TIER_PSU_650 || cpu.tdpW > 65) {
    minWatts = Math.max(minWatts, 650);
    if (effectiveBudget >= BUDGET_TIER_PSU_650) {
      triggers.push(`cấu hình từ ${formatVND(BUDGET_TIER_PSU_650)}`);
    }
  }

  const tierLabel = requireGold
    ? `${minWatts}W 80 Plus Gold`
    : `${minWatts}W+`;
  const reason =
    triggers.length > 0
      ? `Khuyến nghị tối thiểu nguồn ${tierLabel} (${triggers.join(", ")}).`
      : `Cấu hình phổ thông tiết kiệm dùng nguồn ${minWatts}W hoạt động ổn định.`;

  return { minWatts, requireGold, reason };
}

export function isRamAdequateForBuild(
  cpu: CpuProfile,
  ram: RamProfile,
  effectiveBudget: number
): { ok: boolean; reason?: string } {
  const needs32Gb =
    effectiveBudget >= BUDGET_TIER_RAM_32GB || cpu.requiresDualChannel32Gb;

  if (!ram.isDualChannel && (needs32Gb || effectiveBudget >= BUDGET_TIER_PSU_650)) {
    return {
      ok: false,
      reason: `Kit RAM 1 thanh đơn (Single-Channel) gây nghẽn băng thông đáng kể; ${needs32Gb ? "nên nâng lên Dual-Channel 32GB (2x16GB)" : "nên dùng kit Dual-Channel 2 thanh"}.`,
    };
  }

  if (needs32Gb && ram.capacityGb < 32) {
    return {
      ok: false,
      reason: cpu.requiresDualChannel32Gb
        ? `CPU hiệu năng cao nên đi cùng RAM 32GB (2x16GB) Dual-Channel để tránh thắt cổ chai băng thông.`
        : `Cấu hình từ ${formatVND(BUDGET_TIER_RAM_32GB)} trở lên nên trang bị RAM 32GB (2x16GB) Dual-Channel.`,
    };
  }

  return { ok: true };
}

export function isSsdAdequateForBuild(
  ssd: SsdProfile,
  effectiveBudget: number
): boolean {
  return effectiveBudget < BUDGET_TIER_HIGH_ALL || ssd.capacityTb >= 1;
}

export function isAirflowCaseForHighTier(pcCase: CaseProfile): boolean {
  return pcCase.airflowScore >= 80 && pcCase.includedFans >= 2;
}

export function isCaseCompatibleWithParts(
  pcCase: CaseProfile,
  mb: MbProfile,
  gpu: GpuProfile,
  cooler: CoolerProfile
): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];

  if (mb.formFactor === "ATX" && pcCase.maxFormFactor !== "ATX") {
    reasons.push(
      `Mainboard chuẩn ATX lớn hơn kích thước tối đa (${pcCase.maxFormFactor}) của vỏ Case.`
    );
  }
  if (cooler.radiatorMm > 0 && pcCase.maxRadiatorMm < cooler.radiatorMm) {
    reasons.push(
      `Tản nhiệt AIO ${cooler.radiatorMm}mm không vừa khung radiator tối đa ${pcCase.maxRadiatorMm}mm của vỏ Case.`
    );
  }
  if (cooler.radiatorMm === 0 && pcCase.maxCoolerHeightMm < cooler.heightMm) {
    reasons.push(
      `Tản khí cao ${cooler.heightMm}mm vượt trần ${pcCase.maxCoolerHeightMm}mm của vỏ Case.`
    );
  }
  if (pcCase.maxGpuLengthMm < gpu.lengthMm) {
    reasons.push(
      `VGA dài ~${gpu.lengthMm}mm vượt giới hạn ${pcCase.maxGpuLengthMm}mm của vỏ Case.`
    );
  }

  return { ok: reasons.length === 0, reasons };
}

export function resolveSelection(
  selection: BuildSelection,
  components: TrackedComponent[]
): Record<BuilderCategory, TrackedComponent | undefined> {
  const byId = new Map(components.map((c) => [c.id, c]));
  const result = {} as Record<BuilderCategory, TrackedComponent | undefined>;

  for (const cat of BUILDER_CATEGORIES) {
    const picked = byId.get(selection[cat]);
    if (picked && picked.category === cat) {
      result[cat] = picked;
    } else {
      result[cat] = components.find((c) => c.category === cat);
    }
  }
  return result;
}

export function calculatePresetTotal(
  preset: PresetBuild,
  components: TrackedComponent[]
): { totalPrice: number; missingCount: number } {
  const resolved = resolveSelection(preset.parts, components);
  let totalPrice = 0;
  let missingCount = 0;

  for (const cat of BUILDER_CATEGORIES) {
    const part = resolved[cat];
    if (part?.cheapest_price) {
      totalPrice += part.cheapest_price;
    } else {
      missingCount += 1;
    }
  }
  return { totalPrice, missingCount };
}

export function analyzeBuild(
  selection: BuildSelection,
  components: TrackedComponent[]
): BuildAnalysis {
  const resolved = resolveSelection(selection, components);

  let totalPrice = 0;
  let missingCount = 0;
  for (const cat of BUILDER_CATEGORIES) {
    const part = resolved[cat];
    if (part?.cheapest_price) {
      totalPrice += part.cheapest_price;
    } else {
      missingCount += 1;
    }
  }

  const cpu = inferCpuProfile(resolved.CPU);
  const gpu = inferGpuProfile(resolved.VGA);
  const mb = inferMbProfile(resolved.Mainboard);
  const ram = inferRamProfile(resolved.RAM);
  const ssd = inferSsdProfile(resolved.SSD);
  const psu = inferPsuProfile(resolved.PSU);
  const cooler = inferCoolerProfile(resolved.Cooler);
  const pcCase = inferCaseProfile(resolved.Case);

  // 1. Power & Compatibility checks
  const platformOverheadW = cooler.radiatorMm > 0 ? 115 : 100;
  const estimatedWatts = cpu.tdpW + gpu.tdpW + platformOverheadW;
  const rawRec = Math.ceil((estimatedWatts * 1.35) / 50) * 50;
  const psuReq = getRequiredPsuTier(cpu, gpu, totalPrice);
  const recommendedPsuWatts = Math.max(550, Math.max(rawRec, psuReq.minWatts));

  const compatibility: CompatibilityIssue[] = [];

  if (cpu.socket !== mb.socket) {
    compatibility.push({
      level: "error",
      title: `Lệch Socket (${cpu.socket} ≠ ${mb.socket})`,
      detail: `CPU dùng socket ${cpu.socket} không thể lắp vừa bo mạch chủ ${mb.socket}. Hãy đổi Mainboard hoặc CPU tương ứng.`,
    });
  } else {
    const mbCheck = isMainboardAdequateForCpu(cpu, mb, {
      allowDdr4ForMidLga1700: cpu.vrmTierRequired === "mid",
      effectiveBudget: totalPrice,
    });
    if (!mbCheck.ok) {
      compatibility.push({
        level:
          mbCheck.severity === "error" && cpu.vrmTierRequired === "high"
            ? "error"
            : "warning",
        title: `Mainboard ${mb.tier} yếu so với ${resolved.CPU?.name ?? "CPU"}`,
        detail:
          mbCheck.reason ??
          `Hãy nâng cấp lên bo mạch chủ ${getRecommendedMbExamples(cpu.socket)} để đảm bảo cấp điện VRM ổn định.`,
      });
    } else {
      compatibility.push({
        level: "ok",
        title: `Khớp Socket ${cpu.socket} (VRM ${mb.tier})`,
        detail: `${resolved.CPU?.name ?? "CPU"} tương thích và cân đối cấp điện với ${resolved.Mainboard?.name ?? "Mainboard"}.`,
      });
    }
  }

  const ramTierCheck = isRamAdequateForBuild(cpu, ram, totalPrice);
  if (mb.ramSupport === "DDR5" && ram.type === "DDR4") {
    compatibility.push({
      level: "error",
      title: "Không tương thích RAM (DDR4 trên Mainboard DDR5)",
      detail: `Mainboard ${mb.socket} chỉ hỗ trợ RAM DDR5. Vui lòng chọn bộ RAM DDR5 16GB, 32GB hoặc 64GB.`,
    });
  } else if (mb.ramSupport === "DDR4" && ram.type === "DDR5") {
    compatibility.push({
      level: "error",
      title: "Không tương thích RAM (DDR5 trên Mainboard DDR4)",
      detail: `${resolved.Mainboard?.name ?? `Mainboard ${mb.socket}`} chỉ hỗ trợ RAM DDR4. Vui lòng chọn bộ RAM DDR4 16GB hoặc 32GB.`,
    });
  } else if (
    (!cpu.supportsDdr4 && ram.type === "DDR4") ||
    (!cpu.supportsDdr5 && ram.type === "DDR5")
  ) {
    compatibility.push({
      level: "error",
      title: `CPU ${cpu.socket} không hỗ trợ RAM ${ram.type}`,
      detail: `${resolved.CPU?.name ?? "CPU"} không hỗ trợ chuẩn RAM ${ram.type}. Hãy đổi kit RAM hoặc nền tảng tương ứng.`,
    });
  } else if (mb.ramSupport === "DDR4_OR_DDR5") {
    compatibility.push({
      level: "warning",
      title: `Lưu ý phiên bản Mainboard B760M (${ram.type})`,
      detail: `Chipset B760M có cả bản D4 (DDR4) và D5 (DDR5). Khi đặt mua hãy kiểm tra đúng mã bo mạch hỗ trợ ${ram.type}.`,
    });
  } else if (!ramTierCheck.ok) {
    compatibility.push({
      level: "warning",
      title: !ram.isDualChannel
        ? `RAM đơn kênh 1x${ram.capacityGb}GB dễ nghẽn băng thông`
        : `Nên nâng lên RAM 32GB Dual-Channel`,
      detail:
        ramTierCheck.reason ??
        "Khuyến nghị sử dụng kit 32GB (2x16GB) Dual-Channel để đạt băng thông tối ưu.",
    });
  } else {
    compatibility.push({
      level: "ok",
      title: `Chuẩn RAM ${ram.type} ${ram.capacityGb}GB${ram.isDualChannel ? " Dual-Channel" : ""} cân đối`,
      detail: `Khớp chuẩn khe cắm ${ram.type} tốc độ ${ram.speedMhz}MHz.`,
    });
  }

  if (psu.watts < estimatedWatts * 1.15) {
    compatibility.push({
      level: "error",
      title: `Nguồn ${psu.watts}W có nguy cơ thiếu tải`,
      detail: `Hệ thống ước tính ăn ~${estimatedWatts}W (đỉnh tải transient GPU có thể cao hơn). ${psuReq.reason}`,
    });
  } else if (psu.watts < recommendedPsuWatts) {
    compatibility.push({
      level: "warning",
      title: `Nguồn ${psu.watts}W thấp hơn chuẩn khuyến nghị ${recommendedPsuWatts}W`,
      detail: `Công suất đỉnh ước tính ~${estimatedWatts}W. ${psuReq.reason}`,
    });
  } else if (psuReq.requireGold && psu.efficiency !== "Gold") {
    compatibility.push({
      level: "warning",
      title: `Nguồn ${psu.watts}W (${psu.efficiency}) nên nâng lên chuẩn 80 Plus Gold`,
      detail: psuReq.reason,
    });
  } else {
    compatibility.push({
      level: "ok",
      title: `Nguồn ${psu.watts}W (${psu.efficiency}) đạt chuẩn an toàn`,
      detail: `Ước tính tiêu thụ ~${estimatedWatts}W, còn dư ${psu.watts - estimatedWatts}W headroom.`,
    });
  }

  if (!isCoolerAdequateForCpu(cpu, cooler)) {
    compatibility.push({
      level: cooler.maxTdpW < cpu.tdpW ? "error" : "warning",
      title: `Tản nhiệt quá mỏng cho ${resolved.CPU?.name ?? "CPU"} (${cpu.tdpW}W TDP)`,
      detail: `${resolved.Cooler?.name ?? "Tản nhiệt"} thuộc loại tháp đơn; CPU dòng K / X3D / TDP cao bắt buộc nên dùng tản khí tháp đôi (Peerless Assassin 120 SE / ID-Cooling FROZN A620) hoặc AIO 240/360mm để tránh bóp xung.`,
    });
  } else {
    compatibility.push({
      level: "ok",
      title: `Tản nhiệt đủ giải nhiệt TDP ${cpu.tdpW}W+`,
      detail: `${resolved.Cooler?.name ?? "Tản nhiệt"} (công suất tản tối đa ~${cooler.maxTdpW}W) giữ nhiệt độ ổn định khi full-load.`,
    });
  }

  const ssdLabelInline =
    ssd.capacityTb < 1
      ? `${Math.round(ssd.capacityTb * 1000)}GB`
      : `${ssd.capacityTb}TB`;
  if (!isSsdAdequateForBuild(ssd, totalPrice)) {
    compatibility.push({
      level: "warning",
      title: `SSD ${ssdLabelInline} hơi ít cho dàn từ ${formatVND(BUDGET_TIER_HIGH_ALL)}`,
      detail:
        "Với cấu hình tầm trung–cao trở lên, nên chọn SSD NVMe 1TB hoặc 2TB Gen4 để đủ không gian cho game AAA nặng, project 3D và model Local AI.",
    });
  } else {
    compatibility.push({
      level: "ok",
      title: `SSD NVMe ${ssdLabelInline} cân đối cấu hình`,
      detail: `Đáp ứng tốt nhu cầu lưu trữ hệ điều hành, phần mềm và dữ liệu làm việc.`,
    });
  }

  const caseCompat = isCaseCompatibleWithParts(pcCase, mb, gpu, cooler);
  if (!caseCompat.ok) {
    compatibility.push({
      level: "error",
      title: `Không vừa vỏ Case ${resolved.Case?.name ?? ""}`,
      detail: caseCompat.reasons.join(" "),
    });
  } else if (totalPrice >= BUDGET_TIER_HIGH_ALL && !isAirflowCaseForHighTier(pcCase)) {
    compatibility.push({
      level: "warning",
      title: `Vỏ Case thoáng khí kém so với cấu hình từ ${formatVND(BUDGET_TIER_HIGH_ALL)}`,
      detail: `${resolved.Case?.name ?? "Vỏ Case"} chỉ có ${pcCase.includedFans} fan / điểm thoáng khí ${pcCase.airflowScore}/100. Nên chọn vỏ airflow nhiều quạt sẵn (Montech Air 100, Air 903 Max, NZXT H5/H6 Flow).`,
    });
  } else {
    compatibility.push({
      level: "ok",
      title: `Khớp kích thước vỏ Case (${pcCase.maxFormFactor} · Rad ${pcCase.maxRadiatorMm}mm)`,
      detail: `Vỏ Case hỗ trợ Mainboard ${mb.formFactor}, VGA ~${gpu.lengthMm}mm/${pcCase.maxGpuLengthMm}mm, ${
        cooler.radiatorMm > 0
          ? `AIO ${cooler.radiatorMm}mm`
          : `tản khí ${cooler.heightMm}mm`
      } (${pcCase.includedFans} fan sẵn).`,
    });
  }

  // 2. Bottleneck Detection
  const cpuGpuDiff = gpu.gamingScore - cpu.gamingIndex;
  const imbalanceIssues = compatibility.filter((item) => item.level !== "ok");
  let bottleneckSummary: BuildAnalysis["bottleneckSummary"];
  if (!ramTierCheck.ok) {
    bottleneckSummary = {
      status: "ram-bound",
      title: !ram.isDualChannel
        ? "Nghẽn băng thông RAM đơn kênh (1x16GB)"
        : "Điểm nghẽn RAM 16GB cho cấu hình hiệu năng cao",
      detail:
        ramTierCheck.reason ??
        "CPU/VGA mạnh nhưng RAM chưa đạt chuẩn 32GB Dual-Channel sẽ làm giảm FPS tối thiểu (1% Low) và giới hạn tác vụ nặng.",
    };
  } else if (ram.capacityGb <= 16 && (gpu.gamingScore >= 75 || cpu.multiCoreIndex >= 80)) {
    bottleneckSummary = {
      status: "ram-bound",
      title: "Điểm nghẽn RAM 16GB cho tác vụ nặng",
      detail:
        "CPU/VGA rất mạnh nhưng 16GB RAM sẽ nhanh đầy khi mở Blender scene lớn, nhiều container Docker hoặc game AAA 2K mới.",
    };
  } else if (cpuGpuDiff >= 20) {
    bottleneckSummary = {
      status: "cpu-bound",
      title: "Hơi nghẽn CPU ở game eSports / 1080p",
      detail:
        "VGA rất mạnh so với CPU; chơi game 2K/4K hoặc render GPU vẫn rất tốt nhưng game eSports FPS cao sẽ bị giới hạn nhẹ bởi CPU.",
    };
  } else if (cpuGpuDiff <= -20) {
    bottleneckSummary = {
      status: "gpu-bound",
      title: "Thiên về CPU (GPU nhẹ hơn)",
      detail:
        "Rất hợp lập trình, biên dịch, đa nhiệm nặng; nếu ưu tiên game AAA 2K hoặc render 3D GPU thì nâng VGA sẽ tăng hiệu năng rõ rệt.",
    };
  } else if (imbalanceIssues.length > 0) {
    const highlighted = imbalanceIssues
      .slice(0, 3)
      .map((item) => item.title)
      .join(" · ");
    bottleneckSummary = {
      status: "imbalanced",
      title: `Mất cân đối linh kiện phụ trợ (${imbalanceIssues.length} lưu ý)`,
      detail: `CPU và VGA khớp tốt nhưng có lệch phân cấp linh kiện đi kèm: ${highlighted}.`,
    };
  } else {
    bottleneckSummary = {
      status: "balanced",
      title: "Cân bằng rất tốt (Minimal Bottleneck)",
      detail:
        "Toàn bộ 8 linh kiện (Mainboard VRM, RAM Dual-Channel, Nguồn, Tản nhiệt, SSD và Vỏ Case) đều đồng bộ và tương xứng hiệu năng.",
    };
  }

  // 3. Gaming FPS Predictions (Rule-based lookup + scaling)
  const gamingComposite = Math.round(gpu.gamingScore * 0.72 + cpu.gamingIndex * 0.28);
  const recommendedResolution =
    gpu.gamingScore >= 90
      ? "4K (2160p) High–Ultra"
      : gpu.gamingScore >= 72
        ? "2K (1440p) High–Ultra"
        : gpu.gamingScore >= 40
          ? "Full HD (1080p) High–Ultra"
          : "Full HD (1080p) Low–Medium";
  const gamingTier =
    gamingComposite >= 88
      ? "Flagship 4K / 2K 240Hz"
      : gamingComposite >= 75
        ? "2K Gaming Mượt Mà"
        : gamingComposite >= 55
          ? "1080p Quốc Dân"
          : "Phổ thông / eSports 1080p";

  const esportsBase = 175 + cpu.gamingIndex * 3.1 + gpu.gamingScore * 1.1;
  const esportsLow = Math.round((esportsBase * 0.9) / 10) * 10;
  const esportsHigh = Math.round((esportsBase * 1.12) / 10) * 10;

  const aaaTargetRes = gpu.gamingScore >= 88 ? "4K" : gpu.gamingScore >= 72 ? "2K" : "1080p";
  const resDivisor = aaaTargetRes === "4K" ? 1.55 : aaaTargetRes === "2K" ? 1.2 : 1.0;
  const aaaRaw = (gpu.gamingScore * 1.18 + cpu.gamingIndex * 0.16) / resDivisor;
  const aaaLow = Math.max(25, Math.round(aaaRaw * 0.85));
  const aaaHigh = Math.max(35, Math.round(aaaRaw * 1.12));

  const actionRaw = (gpu.gamingScore * 1.35 + cpu.gamingIndex * 0.35) / resDivisor;
  const actionLow = Math.max(35, Math.round((actionRaw * 0.9) / 5) * 5);
  const actionHigh = Math.min(180, Math.max(45, Math.round((actionRaw * 1.1) / 5) * 5));

  const games: GameFpsEstimate[] = [
    {
      title: "Valorant / CS2",
      category: "eSports Competitive",
      setting: `${aaaTargetRes === "4K" ? "1440p" : aaaTargetRes} Competitive High`,
      estimatedFps: `${esportsLow} – ${esportsHigh} FPS`,
    },
    {
      title: "Cyberpunk 2077 / Black Myth: Wukong",
      category: gpu.hasRtCores === false ? "AAA Gaming (Raster)" : "AAA Ray Tracing",
      setting:
        gpu.hasRtCores === false
          ? "1080p Low–Medium (Raster · FSR Performance)"
          : `${aaaTargetRes} High + RT (${gpu.vendor === "NVIDIA" ? "DLSS Quality" : "FSR Quality"})`,
      estimatedFps: `${aaaLow} – ${aaaHigh} FPS`,
    },
    {
      title: "GTA V Enhanced / Elden Ring",
      category: "Open World / Action",
      setting: `${gpu.gamingScore < 40 ? "1080p Medium" : `${aaaTargetRes} Ultra`}`,
      estimatedFps: `${actionLow} – ${actionHigh} FPS`,
    },
  ];

  // 4. Blender 3D & Unreal Engine 5
  const blenderScore = Math.min(
    99,
    Math.round(
      Math.min(76, (gpu.blenderOptixScore / 11800) * 76) +
        (gpu.vramGb >= 16 ? 12 : gpu.vramGb >= 12 ? 7 : gpu.vramGb >= 8 ? 3 : 1) +
        (cpu.multiCoreIndex / 100) * 12
    )
  );
  const renderEngine =
    gpu.vendor === "NVIDIA"
      ? gpu.hasRtCores === false
        ? `NVIDIA CUDA (${gpu.vramGb}GB VRAM · Không có nhân RT/OptiX)`
        : `NVIDIA OptiX (RT + CUDA · ${gpu.vramGb}GB VRAM)`
      : `AMD HIP (${gpu.vramGb}GB VRAM · Tối ưu raster hơn Cycles)`;

  const viewportRating =
    gpu.vramGb >= 16 && ram.capacityGb >= 32
      ? "Chịu tải tốt scene nhiều triệu polygon, texture 4K/8K và mô phỏng mượt"
      : gpu.vramGb >= 12
        ? "Mượt với scene kiến trúc/nhân vật trung bình đến khá nặng"
        : gpu.vramGb >= 8
          ? "Phù hợp model vừa, asset game; scene >8GB VRAM dễ tràn sang RAM hệ thống"
          : `Với ${gpu.vramGb}GB VRAM, chỉ phù hợp model đơn giản/low-poly; mở scene lớn sẽ tràn VRAM rất nhanh`;

  const cyclesVerdict =
    gpu.vendor === "NVIDIA"
      ? gpu.hasRtCores === false
        ? `Ước tính ~${gpu.blenderOptixScore.toLocaleString("vi-VN")} điểm CUDA cơ bản (không có nhân RT/OptiX) — phù hợp học dựng hình căn bản hơn render Cycles nặng.`
        : `Ước tính ~${gpu.blenderOptixScore.toLocaleString("vi-VN")} điểm Blender OpenData (OptiX) — tốc độ render nhanh gấp ~2.5–3x so với GPU không có OptiX cùng tầm.`
      : `Ước tính ~${gpu.blenderOptixScore.toLocaleString("vi-VN")} điểm Cycles HIP — đủ dùng render tĩnh, nhưng nếu làm 3D Cycles chuyên sâu, NVIDIA RTX cùng tầm giá sẽ nhanh hơn đáng kể.`;

  const ue5Verdict =
    gpu.vramGb >= 16
      ? "Chạy tốt Unreal Engine 5 (Lumen + Nanite) với viewport ổn định và đủ VRAM cho lightmass/texture."
      : gpu.vramGb >= 12
        ? "Làm việc ổn trên UE5 mức High ở 1080p/2K; cần quản lý pool texture vừa phải."
        : gpu.vramGb >= 8
          ? "Chạy được UE5 cơ bản nhưng dễ cảnh báo 'Video Memory Exhausted' nếu bật Lumen nặng."
          : `Với ${gpu.vramGb}GB VRAM, chỉ chạy thử cảnh nhẹ ở mức Low–Medium; bật Lumen dễ thiếu bộ nhớ đồ họa.`;

  // 5. Local AI & VRAM Analysis
  const tokMultiplier = gpu.bandwidthGbps / 100;
  const fit14bOnGpu = gpu.vramGb >= 12;
  const fit32bOnGpu = gpu.vramGb >= 24;
  const canOffload32b = gpu.vramGb >= 16 && ram.capacityGb >= 32;

  const llmModels: LocalLlmEstimate[] = [
    {
      model: "Llama 3.1 8B / Qwen 2.5 7B",
      quant: "Q4_K_M (~5.2 GB)",
      vramNeededGb: 5.2,
      status:
        gpu.vramGb >= 8
          ? "Mượt 100% GPU"
          : gpu.vramGb >= 6
            ? "Chạy tốt"
            : "Offload GPU+RAM",
      tokPerSec:
        gpu.vramGb >= 6
          ? `${Math.round(tokMultiplier * 14)} – ${Math.round(tokMultiplier * 18)} tok/s`
          : `${Math.round(tokMultiplier * 4)} – ${Math.round(tokMultiplier * 6.5)} tok/s`,
      note:
        gpu.vramGb >= 8
          ? "Chạy hoàn toàn trong VRAM, phản hồi tức thì cho chat & code autocomplete."
          : gpu.vramGb >= 6
            ? `${gpu.vramGb}GB VRAM nạp vừa model Q4 với context 2K–4K, chat & code ổn.`
            : `${gpu.vramGb}GB VRAM không chứa hết trọng số 5.2GB nên phải offload một phần sang CPU/RAM.`,
    },
    {
      model: "Qwen 2.5 Coder 7B",
      quant: "Q8_0 (~8.2 GB)",
      vramNeededGb: 8.2,
      status:
        gpu.vramGb >= 12
          ? "Mượt 100% GPU"
          : gpu.vramGb >= 8
            ? "Offload GPU+RAM"
            : "Hạn chế",
      tokPerSec:
        gpu.vramGb >= 12
          ? `${Math.round(tokMultiplier * 9)} – ${Math.round(tokMultiplier * 12)} tok/s`
          : gpu.vramGb >= 8
            ? `${Math.round(tokMultiplier * 3.5)} – ${Math.round(tokMultiplier * 5.5)} tok/s`
            : `${Math.max(3, Math.round(tokMultiplier * 1.8))} – ${Math.max(6, Math.round(tokMultiplier * 3))} tok/s`,
      note:
        gpu.vramGb >= 12
          ? "Độ chính xác gần bản gốc FP16, chạy trọn vẹn trên GPU."
          : gpu.vramGb >= 8
            ? "8GB VRAM hơi thiếu khi kèm context dài, tự tràn một phần sang RAM."
            : `${gpu.vramGb}GB VRAM không đủ cho bản Q8; nên dùng bản lượng tử hóa Q4_K_M.`,
    },
    {
      model: "Qwen 2.5 Coder 14B / DeepSeek-R1 14B",
      quant: "Q4_K_M (~9.5 GB)",
      vramNeededGb: 9.5,
      status: fit14bOnGpu
        ? "Mượt 100% GPU"
        : gpu.vramGb >= 8
          ? "Offload GPU+RAM"
          : "Hạn chế",
      tokPerSec: fit14bOnGpu
        ? `${Math.round(tokMultiplier * 7.5)} – ${Math.round(tokMultiplier * 10)} tok/s`
        : gpu.vramGb >= 8
          ? `${Math.round(tokMultiplier * 2.2)} – ${Math.round(tokMultiplier * 3.5)} tok/s`
          : `2 – 4 tok/s (Tràn RAM)`,
      note: fit14bOnGpu
        ? `Đủ ${gpu.vramGb}GB VRAM giữ toàn bộ layer + context 8K–16K trên GPU.`
        : gpu.vramGb >= 8
          ? "Card 8GB phải offload ~30% layer sang CPU/RAM nên tốc độ giảm rõ rệt."
          : `Card ${gpu.vramGb}GB VRAM quá ít cho model 14B, khuyến nghị chạy 3B–7B.`,
    },
    {
      model: "Qwen 2.5 Coder 32B / DeepSeek-R1 32B",
      quant: "Q4_K_M (~20 GB)",
      vramNeededGb: 20,
      status: fit32bOnGpu
        ? "Mượt 100% GPU"
        : canOffload32b
          ? "Offload GPU+RAM"
          : "Hạn chế",
      tokPerSec: fit32bOnGpu
        ? `${Math.round(tokMultiplier * 3.5)} – ${Math.round(tokMultiplier * 5)} tok/s`
        : canOffload32b
          ? "6 – 11 tok/s (Hybrid)"
          : "2 – 4 tok/s (Chậm)",
      note: fit32bOnGpu
        ? `${gpu.vramGb}GB VRAM ôm trọn model 32B Q4 + context rộng trực tiếp trên GPU cực nhanh.`
        : canOffload32b
          ? `Nạp ~75% layer vào ${gpu.vramGb}GB VRAM và phần còn lại lên ${ram.capacityGb}GB RAM, đọc tốt.`
          : "Model 32B cần tối thiểu 16GB VRAM + 32GB RAM để chạy hybrid khả dụng.",
    },
  ];

  const isNvidia = gpu.vendor === "NVIDIA";
  const creativeTools: CreativeAiEstimate[] = [
    {
      name: "Stable Diffusion XL / Flux.1 Dev (ComfyUI)",
      status:
        isNvidia && gpu.vramGb >= 16
          ? "Rất mượt"
          : isNvidia && gpu.vramGb >= 12
            ? "Chạy ổn"
            : "Hạn chế VRAM",
      note:
        isNvidia && gpu.vramGb >= 24
          ? `${gpu.vramGb}GB VRAM chạy mượt Flux.1 Dev FP16/BF16, batch lớn và nhiều LoRA không cần offload RAM.`
          : isNvidia && gpu.vramGb >= 16
            ? "16GB VRAM chạy Flux.1 Dev FP8/NF4 và SDXL batch mượt, ít phải bật low-vram."
            : isNvidia && gpu.vramGb >= 8
              ? "SDXL mượt ở mức cơ bản, Flux.1 cần dùng bản Q4/NF4 và offload RAM để tránh OOM."
              : isNvidia
                ? `Với ${gpu.vramGb}GB VRAM, chỉ phù hợp SD 1.5 hoặc SDXL chế độ --lowvram tốc độ chậm.`
                : "Chạy được qua ComfyUI ROCm/DirectML nhưng cần cấu hình phức tạp hơn CUDA.",
    },
    {
      name: "Whisper Large-v3 (Speech-to-Text)",
      status:
        isNvidia && gpu.vramGb >= 6
          ? "Rất mượt"
          : gpu.vramGb >= 4
            ? "Chạy ổn"
            : "Hạn chế VRAM",
      note:
        gpu.vramGb >= 6
          ? "Chiếm ~3–4GB VRAM, phiên âm tiếng Việt/Anh nhanh gấp nhiều lần thời gian thực."
          : "Có thể dùng Whisper Medium/Small (int8) để tránh tràn bộ nhớ trên card 4GB.",
    },
    {
      name: "TripoSR / Hunyuan3D (Tạo Mesh 3D cục bộ)",
      status:
        isNvidia && gpu.vramGb >= 16
          ? "Rất mượt"
          : isNvidia && gpu.vramGb >= 12
            ? "Chạy ổn"
            : "Hạn chế VRAM",
      note:
        gpu.vramGb >= 16
          ? `Đủ ${gpu.vramGb}GB VRAM để chạy pipeline image-to-3D (mesh + texture) trực tiếp tại máy.`
          : "TripoSR nhẹ chạy ổn; các model tạo 3D nặng (Hunyuan3D) cần 12–16GB VRAM.",
    },
  ];

  const vramAiPoints =
    gpu.vramGb >= 32
      ? 54
      : gpu.vramGb >= 16
        ? 46
        : gpu.vramGb >= 12
          ? 34
          : gpu.vramGb >= 8
            ? 20
            : gpu.vramGb >= 6
              ? 12
              : 6;

  const aiScore = Math.min(
    99,
    Math.round(
      vramAiPoints +
        Math.min(28, (gpu.bandwidthGbps / 960) * 28) +
        (isNvidia ? 16 : 6) +
        (ram.capacityGb >= 64 ? 8 : ram.capacityGb >= 32 ? 5 : 2)
    )
  );

  // 6. Dev, Docker & Workstation
  const ssdLabel =
    ssd.capacityTb < 1
      ? `${Math.round(ssd.capacityTb * 1000)}GB`
      : `${ssd.capacityTb}TB`;

  const devScore = Math.min(
    99,
    Math.round(
      cpu.multiCoreIndex * 0.52 +
        (ram.capacityGb >= 64 ? 30 : ram.capacityGb >= 32 ? 22 : 12) +
        (ssd.capacityTb >= 2 ? 12 : ssd.capacityTb >= 1 ? 8 : 5) +
        (ssd.gen4HighSpeed ? 6 : 3)
    )
  );

  const dockerVerdict =
    ram.capacityGb >= 64
      ? `${ram.capacityGb}GB RAM + ${cpu.threads} luồng gánh thoải mái 10–15 microservice Docker, Kubernetes local (k3d/kind) và IDE nặng cùng lúc.`
      : ram.capacityGb >= 32
        ? `32GB RAM chạy mượt Docker Compose, WSL2, Next.js/Spring Boot và DB cục bộ cùng lúc.`
        : `16GB RAM đủ học tập và chạy dự án web vừa; bật thêm Docker Desktop + Android Studio/IDE nặng sẽ dễ đầy RAM.`;

  const compileVerdict =
    cpu.multiCoreIndex >= 82
      ? `${cpu.cores} nhân / ${cpu.threads} luồng build dự án C++/Rust/Unreal/Monorepo cực nhanh.`
      : `${cpu.cores} nhân / ${cpu.threads} luồng đáp ứng tốt biên dịch TypeScript, Go, Python và dự án quy mô vừa.`;

  const mlExperimentVerdict =
    isNvidia && gpu.vramGb >= 16
      ? `Huấn luyện & fine-tune LoRA (QLoRA 7B–32B) cục bộ bằng PyTorch/Unsloth rất thuận tiện nhờ ${gpu.vramGb}GB VRAM và ${ssdLabel} NVMe.`
      : `Chạy inference, RAG cục bộ và fine-tune model nhỏ ổn; train từ đầu hoặc LoRA lớn cần ≥16GB VRAM.`;

  return {
    totalPrice,
    missingCount,
    estimatedWatts,
    recommendedPsuWatts,
    selectedPsuWatts: psu.watts,
    compatibility,
    bottleneckSummary,
    gaming: {
      score: gamingComposite,
      tier: gamingTier,
      recommendedResolution,
      upscaler: gpu.upscaler,
      verdict: `Đạt ${gamingComposite}/100 điểm hiệu năng gaming. Trải nghiệm tối ưu ở độ phân giải ${recommendedResolution}.`,
      games,
    },
    blender3d: {
      score: blenderScore,
      renderEngine,
      openDataScore: gpu.blenderOptixScore,
      viewportRating,
      cyclesVerdict,
      ue5Verdict,
    },
    localAi: {
      score: aiScore,
      vramGb: gpu.vramGb,
      bandwidthGbps: gpu.bandwidthGbps,
      ecosystem: gpu.aiEcosystem,
      llmModels,
      creativeTools,
    },
    devWorkstation: {
      score: devScore,
      summarySpec: `${cpu.cores} nhân / ${cpu.threads} luồng · ${ram.capacityGb}GB ${ram.type} · SSD ${ssdLabel}`,
      dockerVerdict,
      compileVerdict,
      mlExperimentVerdict,
    },
  };
}

export interface SingleShopPartQuote {
  category: BuilderCategory;
  componentId: string;
  componentName: string;
  offer: ShopOffer | null;
  cheapestOverallPrice: number | null;
  diffFromCheapest: number | null;
}

export interface SingleShopBuildSummary {
  shopName: string;
  availableCount: number;
  totalRequired: number;
  isComplete: boolean;
  totalPrice: number;
  matchedCheapestBaseline: number;
  diffVsMultiShop: number;
  fullDiffVsMultiShop: number | null;
  missingParts: Array<{ category: BuilderCategory; name: string }>;
  parts: Record<BuilderCategory, SingleShopPartQuote | null>;
  isCheapestComplete: boolean;
}

export interface SingleShopComparison {
  multiShopTotalPrice: number;
  multiShopUniqueShopsCount: number;
  shops: SingleShopBuildSummary[];
  bestCompleteShop: SingleShopBuildSummary | null;
}

export function findLowestShopOffer(
  component: TrackedComponent | undefined,
  shopName: string
): ShopOffer | null {
  if (!component) return null;
  let bestOffer: ShopOffer | null = null;
  for (const offer of component.offers) {
    if (offer.shop !== shopName) continue;
    if (!Number.isFinite(offer.price) || offer.price <= 0) continue;
    if (!bestOffer || offer.price < bestOffer.price) {
      bestOffer = offer;
    }
  }
  return bestOffer;
}

export function compareSingleShopBuilds(
  selection: BuildSelection,
  components: TrackedComponent[],
  shopNames?: string[]
): SingleShopComparison {
  const resolved = resolveSelection(selection, components);

  let multiShopTotalPrice = 0;
  const multiShopSet = new Set<string>();
  for (const cat of BUILDER_CATEGORIES) {
    const part = resolved[cat];
    if (!part) continue;
    if (part.cheapest_price !== null && part.cheapest_price > 0) {
      multiShopTotalPrice += part.cheapest_price;
    }
    if (part.cheapest_shop) {
      multiShopSet.add(part.cheapest_shop);
    }
  }

  const allShopNamesSet = new Set<string>();
  for (const name of shopNames ?? []) {
    if (name.trim()) allShopNamesSet.add(name);
  }
  for (const comp of components) {
    for (const offer of comp.offers) {
      if (offer.shop.trim() && offer.price > 0) {
        allShopNamesSet.add(offer.shop);
      }
    }
  }

  const summaries: SingleShopBuildSummary[] = [];

  for (const shopName of allShopNamesSet) {
    const partsRecord: Record<BuilderCategory, SingleShopPartQuote | null> = {
      CPU: null,
      Mainboard: null,
      RAM: null,
      VGA: null,
      SSD: null,
      PSU: null,
      Cooler: null,
      Case: null,
    };

    let availableCount = 0;
    let totalPrice = 0;
    let matchedCheapestBaseline = 0;
    const missingParts: Array<{ category: BuilderCategory; name: string }> = [];

    for (const cat of BUILDER_CATEGORIES) {
      const part = resolved[cat];
      if (!part) continue;

      const shopOffer = findLowestShopOffer(part, shopName);
      const cheapestPrice =
        part.cheapest_price !== null && part.cheapest_price > 0
          ? part.cheapest_price
          : null;

      if (shopOffer) {
        availableCount += 1;
        totalPrice += shopOffer.price;
        if (cheapestPrice !== null) {
          matchedCheapestBaseline += cheapestPrice;
        }
      } else {
        missingParts.push({ category: cat, name: part.name });
      }

      partsRecord[cat] = {
        category: cat,
        componentId: part.id,
        componentName: part.name,
        offer: shopOffer,
        cheapestOverallPrice: cheapestPrice,
        diffFromCheapest:
          shopOffer && cheapestPrice !== null
            ? shopOffer.price - cheapestPrice
            : null,
      };
    }

    const totalRequired = BUILDER_CATEGORIES.length;
    const isComplete = availableCount === totalRequired;
    const diffVsMultiShop = isComplete
      ? totalPrice - multiShopTotalPrice
      : totalPrice - matchedCheapestBaseline;

    summaries.push({
      shopName,
      availableCount,
      totalRequired,
      isComplete,
      totalPrice,
      matchedCheapestBaseline,
      diffVsMultiShop,
      fullDiffVsMultiShop: isComplete ? totalPrice - multiShopTotalPrice : null,
      missingParts,
      parts: partsRecord,
      isCheapestComplete: false,
    });
  }

  summaries.sort((a, b) => {
    if (a.isComplete !== b.isComplete) {
      return a.isComplete ? -1 : 1;
    }
    if (a.isComplete && b.isComplete) {
      return a.totalPrice - b.totalPrice || a.shopName.localeCompare(b.shopName, "vi");
    }
    if (a.availableCount !== b.availableCount) {
      return b.availableCount - a.availableCount;
    }
    if (a.diffVsMultiShop !== b.diffVsMultiShop) {
      return a.diffVsMultiShop - b.diffVsMultiShop;
    }
    return a.totalPrice - b.totalPrice || a.shopName.localeCompare(b.shopName, "vi");
  });

  let bestCompleteShop: SingleShopBuildSummary | null = null;
  if (summaries[0]?.isComplete) {
    summaries[0].isCheapestComplete = true;
    bestCompleteShop = summaries[0];
  }

  return {
    multiShopTotalPrice,
    multiShopUniqueShopsCount: multiShopSet.size,
    shops: summaries,
    bestCompleteShop,
  };
}

export function generateQuoteText(
  selection: BuildSelection,
  components: TrackedComponent[],
  analysis: BuildAnalysis,
  snapshotDate: string,
  singleShop?: SingleShopBuildSummary | null,
  includedMonitor?: TrackedComponent | null
): string {
  const resolved = resolveSelection(selection, components);
  const vnd = new Intl.NumberFormat("vi-VN");
  const monitorCheapestPrice = includedMonitor?.cheapest_price ?? 0;

  if (singleShop) {
    const shopMonitorOffer = includedMonitor
      ? findLowestShopOffer(includedMonitor, singleShop.shopName)
      : null;
    const monitorPriceForShop =
      shopMonitorOffer?.price ?? monitorCheapestPrice;
    const combinedShopTotal =
      singleShop.totalPrice + (includedMonitor ? monitorPriceForShop : 0);

    const lines: string[] = [
      `=== BÁO GIÁ BUILD TRỌN BỘ TẠI ${singleShop.shopName.toUpperCase()} (${snapshotDate}) - PCGiá.vn ===`,
      `Chào shop ${singleShop.shopName}, mình muốn chốt báo giá & lắp ráp cấu hình PC đầy đủ 8 món${includedMonitor ? " (kèm màn hình)" : ""} sau:`,
      "",
    ];

    for (const cat of BUILDER_CATEGORIES) {
      const part = resolved[cat];
      if (!part) continue;
      const shopQuote = singleShop.parts[cat];
      lines.push(`[${cat}] ${part.name}`);
      if (shopQuote?.offer) {
        lines.push(`  - Mã tại shop: ${shopQuote.offer.product_name}`);
        lines.push(
          `  - Giá tại ${singleShop.shopName}: ${vnd.format(shopQuote.offer.price)} ₫`
        );
        lines.push(`  - Link sản phẩm: ${shopQuote.offer.url}`);
      } else {
        lines.push(
          `  - Trạng thái tại ${singleShop.shopName}: Tạm hết hàng / cần shop tư vấn mã tương đương`
        );
      }
    }

    if (includedMonitor) {
      lines.push(`[Monitor] ${includedMonitor.name}`);
      if (shopMonitorOffer) {
        lines.push(`  - Mã tại shop: ${shopMonitorOffer.product_name}`);
        lines.push(
          `  - Giá tại ${singleShop.shopName}: ${vnd.format(shopMonitorOffer.price)} ₫`
        );
        lines.push(`  - Link sản phẩm: ${shopMonitorOffer.url}`);
      } else if (includedMonitor.cheapest_price) {
        lines.push(
          `  - Hết tại ${singleShop.shopName}; giá rẻ nhất thị trường: ${vnd.format(includedMonitor.cheapest_price)} ₫ (${includedMonitor.cheapest_shop ?? "shop"})`
        );
        if (includedMonitor.cheapest_url) {
          lines.push(`  - Link tham khảo: ${includedMonitor.cheapest_url}`);
        }
      }
    }

    lines.push("");
    if (singleShop.isComplete) {
      lines.push(
        `TỔNG CỘNG THÙNG PC TẠI ${singleShop.shopName.toUpperCase()} (${singleShop.availableCount}/${singleShop.totalRequired} món): ${vnd.format(singleShop.totalPrice)} ₫`
      );
      if (includedMonitor) {
        lines.push(
          `TỔNG DỰ TOÁN KÈM MÀN HÌNH: ${vnd.format(combinedShopTotal)} ₫`
        );
      }
      if (singleShop.diffVsMultiShop > 0) {
        lines.push(
          `Chênh lệch so với mua ghép lẻ nhiều shop: +${vnd.format(singleShop.diffVsMultiShop)} ₫`
        );
      } else if (singleShop.diffVsMultiShop === 0) {
        lines.push(`Chênh lệch so với mua ghép lẻ: Bằng giá ghép lẻ rẻ nhất`);
      } else {
        lines.push(
          `Chênh lệch so với mua ghép lẻ: -${vnd.format(Math.abs(singleShop.diffVsMultiShop))} ₫`
        );
      }
    } else {
      lines.push(
        `TẠM TÍNH THÙNG PC TẠI ${singleShop.shopName.toUpperCase()} (${singleShop.availableCount}/${singleShop.totalRequired} món sẵn hàng): ${vnd.format(singleShop.totalPrice)} ₫`
      );
      if (includedMonitor) {
        lines.push(
          `TẠM TÍNH KÈM MÀN HÌNH: ${vnd.format(combinedShopTotal)} ₫`
        );
      }
      lines.push(
        `Lưu ý thiếu ${singleShop.missingParts.length} món: ${singleShop.missingParts.map((m) => `[${m.category}] ${m.name}`).join(", ")}`
      );
    }

    lines.push(
      `Công suất ước tính: ~${analysis.estimatedWatts}W | Nguồn đang chọn: ${analysis.selectedPsuWatts}W`
    );
    lines.push(
      `Gaming: ${analysis.gaming.tier} (${analysis.gaming.recommendedResolution})`
    );
    lines.push(
      `Blender 3D: ${analysis.blender3d.renderEngine} (~${vnd.format(analysis.blender3d.openDataScore)} OpenData)`
    );
    lines.push(
      `Local AI: ${analysis.localAi.vramGb}GB VRAM · ${analysis.localAi.bandwidthGbps} GB/s (${analysis.localAi.ecosystem})`
    );
    lines.push(
      includedMonitor
        ? `Lưu ý: Đã bao gồm Tản nhiệt CPU, Vỏ Case & Màn hình đề xuất (chưa gồm chuột, bàn phím).`
        : `Lưu ý: Đã bao gồm Tản nhiệt CPU & Vỏ Case (chưa gồm màn hình, chuột, bàn phím).`
    );

    return lines.join("\n");
  }

  const lines: string[] = [
    `=== BÁO GIÁ CẤU HÌNH PC (${snapshotDate}) - PCGiá.vn ===`,
    "",
  ];

  for (const cat of BUILDER_CATEGORIES) {
    const part = resolved[cat];
    if (!part) continue;
    const priceTxt = part.cheapest_price
      ? `${vnd.format(part.cheapest_price)} ₫`
      : "Chưa có giá";
    const shopTxt = part.cheapest_shop ? `Tại ${part.cheapest_shop}` : "Hết hàng";
    lines.push(`[${cat}] ${part.name}`);
    if (part.cheapest_product_name) {
      lines.push(`  - Mã thực tế: ${part.cheapest_product_name}`);
    }
    lines.push(`  - Giá tốt nhất: ${priceTxt} (${shopTxt})`);
    if (part.cheapest_url) {
      lines.push(`  - Link mua: ${part.cheapest_url}`);
    }
  }

  if (includedMonitor) {
    const monPriceTxt = includedMonitor.cheapest_price
      ? `${vnd.format(includedMonitor.cheapest_price)} ₫`
      : "Chưa có giá";
    const monShopTxt = includedMonitor.cheapest_shop
      ? `Tại ${includedMonitor.cheapest_shop}`
      : "Hết hàng";
    lines.push(`[Monitor] ${includedMonitor.name}`);
    if (includedMonitor.cheapest_product_name) {
      lines.push(`  - Mã thực tế: ${includedMonitor.cheapest_product_name}`);
    }
    lines.push(`  - Giá tốt nhất: ${monPriceTxt} (${monShopTxt})`);
    if (includedMonitor.cheapest_url) {
      lines.push(`  - Link mua: ${includedMonitor.cheapest_url}`);
    }
  }

  lines.push("");
  if (includedMonitor) {
    lines.push(
      `TỔNG THÙNG PC (8 linh kiện): ${vnd.format(analysis.totalPrice)} ₫`
    );
    lines.push(
      `TỔNG CỘNG (Thùng PC + Màn hình): ${vnd.format(analysis.totalPrice + monitorCheapestPrice)} ₫`
    );
  } else {
    lines.push(
      `TỔNG CỘNG (8 linh kiện trọn bộ): ${vnd.format(analysis.totalPrice)} ₫`
    );
  }
  lines.push(
    `Công suất ước tính: ~${analysis.estimatedWatts}W | Nguồn đang chọn: ${analysis.selectedPsuWatts}W`
  );
  lines.push(
    `Gaming: ${analysis.gaming.tier} (${analysis.gaming.recommendedResolution})`
  );
  lines.push(
    `Blender 3D: ${analysis.blender3d.renderEngine} (~${vnd.format(analysis.blender3d.openDataScore)} OpenData)`
  );
  lines.push(
    `Local AI: ${analysis.localAi.vramGb}GB VRAM · ${analysis.localAi.bandwidthGbps} GB/s (${analysis.localAi.ecosystem})`
  );
  lines.push(
    includedMonitor
      ? `Lưu ý: Đã bao gồm Tản nhiệt CPU, Vỏ Case & Màn hình đề xuất (chưa gồm chuột, bàn phím).`
      : `Lưu ý: Đã bao gồm Tản nhiệt CPU & Vỏ Case (chưa gồm màn hình, chuột, bàn phím).`
  );

  return lines.join("\n");
}
