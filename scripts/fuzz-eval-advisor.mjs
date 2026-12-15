import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const ROOT_DIR = path.resolve(import.meta.dirname, "..");
const LATEST_JSON_PATH = path.join(ROOT_DIR, "data", "latest.json");
const REQUIRED_CATEGORIES = [
  "CPU",
  "Mainboard",
  "RAM",
  "VGA",
  "SSD",
  "PSU",
  "Cooler",
  "Case",
];

function parseSeedArg() {
  const seedArg = process.argv.find((a) => a.startsWith("--seed="));
  if (seedArg) {
    const n = Number(seedArg.slice("--seed=".length));
    if (Number.isFinite(n)) return Math.floor(n) >>> 0;
  }
  return 20261215;
}

function createRng(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(rng, arr) {
  return arr[Math.floor(rng() * arr.length)];
}

function formatBudgetPhrase(amountVnd, style, rng) {
  const millions = amountVnd / 1_000_000;
  const isHalf = Math.abs(millions * 10 - Math.round(millions * 10)) < 1e-6;
  let numExpr;
  if (Number.isInteger(millions)) {
    numExpr = pick(rng, [`${millions} triệu`, `${millions}tr`, `${millions} củ`]);
  } else if (isHalf) {
    const whole = Math.floor(millions);
    const tenths = Math.round((millions - whole) * 10);
    numExpr = pick(rng, [
      `${whole}tr${tenths}`,
      `${millions} triệu`,
      `${new Intl.NumberFormat("vi-VN").format(amountVnd)}đ`,
    ]);
  } else {
    numExpr = `${new Intl.NumberFormat("vi-VN").format(amountVnd)}đ`;
  }

  switch (style) {
    case "strict":
      return pick(rng, [
        `tối đa ${numExpr}`,
        `không vượt quá ${numExpr}`,
        `ngân sách cứng ${numExpr}`,
      ]);
    case "flex":
    default:
      return pick(rng, [
        `tầm ${numExpr}`,
        `khoảng ${numExpr}`,
        `ngân sách ${numExpr}`,
        numExpr,
      ]);
  }
}

function formatVnd(n) {
  return `${new Intl.NumberFormat("vi-VN").format(Math.round(n))}đ`;
}

function runCommand(cmd, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => {
      stdout += d.toString();
    });
    child.stderr.on("data", (d) => {
      stderr += d.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${cmd} ${args.join(" ")} exited ${code}:\n${stderr || stdout}`));
    });
  });
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close((err) => {
        if (err) reject(err);
        else resolve(port);
      });
    });
  });
}

async function waitForServer(baseUrl) {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`${baseUrl}/builder`, {
        signal: AbortSignal.timeout(2000),
      });
      if (res.ok) return;
    } catch {
      /* waiting for server */
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Server at ${baseUrl} did not become ready in time.`);
}

function compileProjectLibs(tempDir) {
  const tscBin = path.join(ROOT_DIR, "node_modules", ".bin", "tsc");
  const files = [
    path.join(ROOT_DIR, "src", "lib", "types.ts"),
    path.join(ROOT_DIR, "src", "lib", "format.ts"),
    path.join(ROOT_DIR, "src", "lib", "pc-builder.ts"),
    path.join(ROOT_DIR, "src", "lib", "auto-builder.ts"),
  ];
  return runCommand(
    tscBin,
    [
      "--target",
      "es2022",
      "--module",
      "commonjs",
      "--moduleResolution",
      "node",
      "--esModuleInterop",
      "--skipLibCheck",
      "--outDir",
      tempDir,
      ...files,
    ],
    ROOT_DIR
  );
}

function isHighEndVgaComp(comp, gpuProf) {
  if (gpuProf.gamingScore >= 88) return true;
  return /4080|5070-ti|5080|5090|9070-xt/.test(comp.id.toLowerCase());
}

function buildScenarios(rng, catalogInfo) {
  const scenarios = [];

  const budgets = [
    14_000_000,
    16_500_000,
    19_000_000,
    23_500_000,
    27_000_000,
    31_500_000,
    35_000_000,
    38_500_000,
    42_000_000,
    47_800_000,
    50_000_000,
    55_000_000,
    62_500_000,
    75_000_000,
    90_000_000,
    110_000_000,
  ];

  const workloads = [
    {
      key: "fps",
      needsHighVram: false,
      phrases: [
        "chơi game FPS Valorant CS2 mượt",
        "build PC gaming FPS 1440p",
        "ưu tiên FPS cao chơi game AAA",
      ],
    },
    {
      key: "mixed",
      needsHighVram: true,
      phrases: [
        "70% fps 30% AI đồ họa và code",
        "chơi game FPS, làm AI LLM và lập trình",
        "vừa gaming 2K vừa chạy Stable Diffusion và code",
      ],
    },
    {
      key: "ai",
      needsHighVram: true,
      phrases: [
        "chạy Local AI / LLM Ollama",
        "huấn luyện và chạy Stable Diffusion ComfyUI Local AI",
        "chạy AI LLM 16GB VRAM",
      ],
    },
    {
      key: "blender",
      needsHighVram: true,
      phrases: [
        "render Blender 3D chuyên nghiệp",
        "làm đồ họa 3D và dựng phim 4K Blender",
        "dựng hình 3D Blender và render GPU",
      ],
    },
    {
      key: "dev",
      needsHighVram: false,
      phrases: [
        "lập trình Dev, Docker và chạy nhiều máy ảo",
        "code backend, Docker và compile dự án lớn",
        "chuyên lập trình fullstack và container Docker",
      ],
    },
    {
      key: "balanced",
      needsHighVram: false,
      phrases: [
        "làm việc văn phòng và giải trí cân bằng",
        "sử dụng đa dụng học tập làm việc ổn định",
        "cấu hình cân bằng tổng thể",
      ],
    },
  ];

  // 1. Single-turn combinatorial matrix: 16 budgets x 6 workloads = 96 scenarios
  for (let bi = 0; bi < budgets.length; bi++) {
    const budgetVnd = budgets[bi];
    for (let wi = 0; wi < workloads.length; wi++) {
      const wl = workloads[wi];
      const strict = (bi + wi) % 5 === 0;
      const budgetText = formatBudgetPhrase(
        budgetVnd,
        strict ? "strict" : "flex",
        rng
      );
      const wlPhrase = pick(rng, wl.phrases);
      const prompt = pick(rng, [
        `Build PC ${budgetText} ${wlPhrase}`,
        `${budgetText} để ${wlPhrase}`,
        `Tư vấn cấu hình ${budgetText}, nhu cầu ${wlPhrase}`,
      ]);
      scenarios.push({
        id: `S-${String(scenarios.length + 1).padStart(3, "0")}`,
        kind: "single",
        turns: [
          {
            prompt,
            expectedBudgetVnd: budgetVnd,
            strict,
            isRelative: false,
            isIncrease: false,
            needsHighVram: wl.needsHighVram,
            expectedVendor: null,
            explicitMinVram: null,
          },
        ],
      });
    }
  }

  // 2. Additional 14 explicit vendor & 16GB VRAM single-turn fuzz scenarios (110 single-turn total)
  const vendorCases = [
    { budget: 25_000_000, vendor: "Intel", wl: "chơi game FPS", highVram: false, vram: null },
    { budget: 32_000_000, vendor: "AMD", wl: "lập trình Docker", highVram: false, vram: null },
    { budget: 38_000_000, vendor: "Intel", wl: "chạy Local AI", highVram: true, vram: 16 },
    { budget: 44_500_000, vendor: "AMD", wl: "render Blender 3D", highVram: true, vram: 16 },
    { budget: 52_000_000, vendor: "Intel", wl: "70% fps 30% AI đồ họa", highVram: true, vram: 16 },
    { budget: 58_000_000, vendor: "AMD", wl: "gaming 2K và Local AI", highVram: true, vram: 16 },
    { budget: 64_000_000, vendor: "Intel", wl: "render Blender 4K và AI", highVram: true, vram: 16 },
    { budget: 72_000_000, vendor: "AMD", wl: "chơi game 4K và chạy LLM", highVram: true, vram: 16 },
    { budget: 85_000_000, vendor: "Intel", wl: "workstation AI và đồ họa", highVram: true, vram: 16 },
    { budget: 40_000_000, vendor: "AMD", wl: "dùng card 16GB VRAM chạy AI", highVram: true, vram: 16 },
    { budget: 46_000_000, vendor: "Intel", wl: "ưu tiên VGA 16GB VRAM làm Blender", highVram: true, vram: 16 },
    { budget: 29_500_000, vendor: "Intel", wl: "cân bằng chơi game", highVram: false, vram: null },
    { budget: 36_000_000, vendor: "AMD", wl: "chạy AI LLM 16GB VRAM", highVram: true, vram: 16 },
    { budget: 68_000_000, vendor: "AMD", wl: "gaming FPS và đồ họa", highVram: true, vram: 16 },
  ];

  for (const vc of vendorCases) {
    const strict = rng() < 0.25;
    const budgetText = formatBudgetPhrase(
      vc.budget,
      strict ? "strict" : "flex",
      rng
    );
    const vendorPhrase =
      vc.vendor === "Intel"
        ? pick(rng, ["dùng CPU Intel", "chọn Intel", "ưu tiên CPU Intel"])
        : pick(rng, ["dùng CPU AMD", "chọn Ryzen", "ưu tiên CPU AMD"]);
    scenarios.push({
      id: `S-${String(scenarios.length + 1).padStart(3, "0")}`,
      kind: "single-vendor",
      turns: [
        {
          prompt: `Build PC ${budgetText} ${vendorPhrase} để ${vc.wl}`,
          expectedBudgetVnd: vc.budget,
          strict,
          isRelative: false,
          isIncrease: false,
          needsHighVram: vc.highVram,
          expectedVendor: vc.vendor,
          explicitMinVram: vc.vram,
        },
      ],
    });
  }

  // 3. Multi-turn combinatorial chains (55 chains of 2-3 turns -> 165 scenarios total!)
  const baseConfigs = [
    { budget: 22_000_000, wl: "chơi game FPS", highVram: false },
    { budget: 26_000_000, wl: "cân bằng làm việc và chơi game", highVram: false },
    { budget: 31_000_000, wl: "lập trình Dev và Docker", highVram: false },
    { budget: 36_000_000, wl: "chạy Local AI LLM", highVram: true },
    { budget: 42_000_000, wl: "render Blender 3D", highVram: true },
    { budget: 47_800_000, wl: "70% fps 30% AI đồ họa", highVram: true },
    { budget: 50_000_000, wl: "70% fps 30% Ai đồ họa và code", highVram: true },
    { budget: 55_000_000, wl: "chạy AI Stable Diffusion và gaming 2K", highVram: true },
    { budget: 65_000_000, wl: "gaming FPS cao và đồ họa 3D", highVram: true },
    { budget: 78_000_000, wl: "workstation AI và render Blender", highVram: true },
  ];

  const followUps = [
    { prompt: "thêm 3 triệu", delta: 3_000_000, isRel: true, isInc: true, vendor: null, vram: null },
    { prompt: "thêm 5 triệu đi", delta: 5_000_000, isRel: true, isInc: true, vendor: null, vram: null },
    { prompt: "tăng thêm 8 triệu", delta: 8_000_000, isRel: true, isInc: true, vendor: null, vram: null },
    { prompt: "bớt 5 triệu", delta: -5_000_000, isRel: true, isInc: false, vendor: null, vram: null },
    { prompt: "đổi sang CPU Intel", delta: 0, isRel: false, isInc: false, vendor: "Intel", vram: null },
    { prompt: "đổi sang CPU AMD", delta: 0, isRel: false, isInc: false, vendor: "AMD", vram: null },
    { prompt: "nâng lên VGA 16GB VRAM", delta: 0, isRel: false, isInc: false, vendor: null, vram: 16 },
  ];

  // Cross baseConfigs x subset of followUps cleanly to generate 45 two-turn + 10 three-turn chains = 55 chains
  for (let bi = 0; bi < baseConfigs.length; bi++) {
    const base = baseConfigs[bi];
    for (let fi = 0; fi < followUps.length; fi++) {
      // Keep ~45 crisp 2-turn combos across all combinations
      if ((bi + fi) % 2 === 1 && fi >= 4 && bi % 2 === 0) continue;
      if (base.budget + followUps[fi].delta < 16_000_000) continue;
      const f = followUps[fi];
      const nextBudget = base.budget + f.delta;
      const turn1Prompt = `Build PC tầm ${base.budget / 1_000_000} triệu ${base.wl}`;
      const turn2 = {
        prompt: f.prompt,
        expectedBudgetVnd: nextBudget,
        strict: false,
        isRelative: f.isRel,
        isIncrease: f.isInc,
        needsHighVram: base.highVram || f.vram === 16,
        expectedVendor: f.vendor,
        explicitMinVram: f.vram,
      };
      scenarios.push({
        id: `M-${String(scenarios.length + 1).padStart(3, "0")}`,
        kind: "multi-2",
        turns: [
          {
            prompt: turn1Prompt,
            expectedBudgetVnd: base.budget,
            strict: false,
            isRelative: false,
            isIncrease: false,
            needsHighVram: base.highVram,
            expectedVendor: null,
            explicitMinVram: null,
          },
          turn2,
        ],
      });
    }
  }

  // Add 3-turn multi-step chains until we comfortably exceed 160+ scenarios
  const threeTurnChains = [
    {
      base: 50_000_000,
      wl: "70% fps 30% Ai đồ họa và code",
      highVram: true,
      t2: { prompt: "thêm 5 triệu đi", delta: 5_000_000, isRel: true, isInc: true, vendor: null, vram: null },
      t3: { prompt: "thêm 3 triệu nữa", delta: 3_000_000, isRel: true, isInc: true, vendor: null, vram: null },
    },
    {
      base: 50_000_000,
      wl: "70% fps 30% Ai đồ họa và code",
      highVram: true,
      t2: { prompt: "thêm 5 triệu đi", delta: 5_000_000, isRel: true, isInc: true, vendor: null, vram: null },
      t3: { prompt: "đổi sang CPU Intel", delta: 0, isRel: false, isInc: false, vendor: "Intel", vram: null },
    },
    {
      base: 45_000_000,
      wl: "chơi game FPS",
      highVram: false,
      t2: { prompt: "thêm 5 triệu", delta: 5_000_000, isRel: true, isInc: true, vendor: null, vram: null },
      t3: { prompt: "nâng lên VGA 16GB VRAM", delta: 0, isRel: false, isInc: false, vendor: null, vram: 16 },
    },
    {
      base: 60_000_000,
      wl: "render Blender và AI",
      highVram: true,
      t2: { prompt: "bớt 5 triệu", delta: -5_000_000, isRel: true, isInc: false, vendor: null, vram: null },
      t3: { prompt: "tăng thêm 8 triệu", delta: 8_000_000, isRel: true, isInc: true, vendor: null, vram: null },
    },
    {
      base: 40_000_000,
      wl: "chơi game và lập trình",
      highVram: false,
      t2: { prompt: "đổi sang CPU Intel", delta: 0, isRel: false, isInc: false, vendor: "Intel", vram: null },
      t3: { prompt: "thêm 5 triệu đi", delta: 5_000_000, isRel: true, isInc: true, vendor: "Intel", vram: null },
    },
    {
      base: 40_000_000,
      wl: "chạy Local AI LLM",
      highVram: true,
      t2: { prompt: "đổi sang CPU AMD", delta: 0, isRel: false, isInc: false, vendor: "AMD", vram: null },
      t3: { prompt: "tăng thêm 8 triệu", delta: 8_000_000, isRel: true, isInc: true, vendor: "AMD", vram: null },
    },
    {
      base: 35_000_000,
      wl: "chơi game FPS",
      highVram: false,
      t2: { prompt: "nâng lên VGA 16GB VRAM", delta: 0, isRel: false, isInc: false, vendor: null, vram: 16 },
      t3: { prompt: "thêm 5 triệu đi", delta: 5_000_000, isRel: true, isInc: true, vendor: null, vram: 16 },
    },
    {
      base: 55_000_000,
      wl: "chạy AI và code",
      highVram: true,
      t2: { prompt: "đổi sang CPU Intel", delta: 0, isRel: false, isInc: false, vendor: "Intel", vram: null },
      t3: { prompt: "bớt 5 triệu", delta: -5_000_000, isRel: true, isInc: false, vendor: "Intel", vram: null },
    },
    {
      base: 70_000_000,
      wl: "gaming 4K và đồ họa",
      highVram: true,
      t2: { prompt: "bớt 5 triệu", delta: -5_000_000, isRel: true, isInc: false, vendor: null, vram: null },
      t3: { prompt: "đổi sang CPU AMD", delta: 0, isRel: false, isInc: false, vendor: "AMD", vram: null },
    },
    {
      base: 30_000_000,
      wl: "lập trình Dev và Docker",
      highVram: false,
      t2: { prompt: "thêm 5 triệu đi", delta: 5_000_000, isRel: true, isInc: true, vendor: null, vram: null },
      t3: { prompt: "nâng lên VGA 16GB VRAM", delta: 0, isRel: false, isInc: false, vendor: null, vram: 16 },
    },
  ];

  for (const ch of threeTurnChains) {
    const b1 = ch.base;
    const b2 = b1 + ch.t2.delta;
    const b3 = b2 + ch.t3.delta;
    scenarios.push({
      id: `M3-${String(scenarios.length + 1).padStart(3, "0")}`,
      kind: "multi-3",
      turns: [
        {
          prompt: `Build PC ${b1 / 1_000_000} triệu ${ch.wl}`,
          expectedBudgetVnd: b1,
          strict: false,
          isRelative: false,
          isIncrease: false,
          needsHighVram: ch.highVram,
          expectedVendor: null,
          explicitMinVram: null,
        },
        {
          prompt: ch.t2.prompt,
          expectedBudgetVnd: b2,
          strict: false,
          isRelative: ch.t2.isRel,
          isIncrease: ch.t2.isInc,
          needsHighVram: ch.highVram || ch.t2.vram === 16,
          expectedVendor: ch.t2.vendor,
          explicitMinVram: ch.t2.vram,
        },
        {
          prompt: ch.t3.prompt,
          expectedBudgetVnd: b3,
          strict: false,
          isRelative: ch.t3.isRel,
          isIncrease: ch.t3.isInc,
          needsHighVram: ch.highVram || ch.t2.vram === 16 || ch.t3.vram === 16,
          expectedVendor: ch.t3.vendor,
          explicitMinVram: ch.t3.vram ?? ch.t2.vram,
        },
      ],
    });
  }

  // 4. Q&A / Hardware Physics / Upgrade-Cost / Compatibility scenarios (20 scenarios: Q-001..Q-020)
  const {
    cheapestAio360,
    cheapestAio240,
    rtx5070Ti,
    ssd2tb,
    ram64Ddr5,
    psu850,
    cpu270KPlus,
  } = catalogInfo;

  const hasText = (s, re) => re.test(s);
  const qaScenarios = [
    // 6 standalone single-turn Q&A
    {
      id: "Q-001",
      kind: "qa-single",
      turns: [
        {
          mode: "question_only",
          prompt: "kết hợp cả tản khí và tản nước thì thêm bao nhiêu",
          validateQa: (body) => {
            if (!hasText(body.summary, /không thể|không lắp đồng thời|chỉ.*1 bộ tản/i)) {
              return "Expected explanation that air + AIO cannot both mount on 1 CPU";
            }
            if (!hasText(body.summary, /aio|tản.*nước/i)) {
              return "Expected AIO alternative explanation";
            }
            if (
              cheapestAio240 &&
              !body.summary.includes(formatVnd(cheapestAio240.cheapest_price))
            ) {
              return `Expected cheapest AIO 240mm price ${formatVnd(cheapestAio240.cheapest_price)}`;
            }
            return null;
          },
        },
      ],
    },
    {
      id: "Q-002",
      kind: "qa-single",
      turns: [
        {
          mode: "question_only",
          prompt: "lắp cả tản khí và tản nước cùng lúc thì thêm bao nhiêu",
          validateQa: (body) => {
            if (!hasText(body.summary, /không thể|không lắp đồng thời|chỉ.*1 bộ tản/i)) {
              return "Expected physical impossibility explanation for simultaneous coolers";
            }
            if (
              cheapestAio360 &&
              !body.summary.includes(formatVnd(cheapestAio360.cheapest_price))
            ) {
              return `Expected cheapest AIO 360mm price ${formatVnd(cheapestAio360.cheapest_price)}`;
            }
            return null;
          },
        },
      ],
    },
    {
      id: "Q-003",
      kind: "qa-single",
      turns: [
        {
          mode: "question_only",
          prompt: "đổi sang tản nước AIO 360mm thì thêm bao nhiêu tiền?",
          validateQa: (body) => {
            if (
              !cheapestAio360 ||
              !body.summary.includes(formatVnd(cheapestAio360.cheapest_price))
            ) {
              return `Expected real AIO 360mm price ${formatVnd(cheapestAio360?.cheapest_price ?? 0)}`;
            }
            return null;
          },
        },
      ],
    },
    {
      id: "Q-004",
      kind: "qa-single",
      turns: [
        {
          mode: "question_only",
          prompt: "RAM DDR4 có lắp được vào main B650M AM5 không?",
          validateQa: (body) => {
            if (!hasText(body.summary, /không thể|bắt buộc.*ddr5/i)) {
              return "Expected DDR4 on AM5/DDR5 incompatibility explanation";
            }
            if (!hasText(body.summary, /ddr5/i)) {
              return "Expected mention of DDR5 requirement";
            }
            return null;
          },
        },
      ],
    },
    {
      id: "Q-005",
      kind: "qa-single",
      turns: [
        {
          mode: "question_only",
          prompt: "RTX 5070 Ti hiện tại giá bao nhiêu tiền?",
          validateQa: (body) => {
            if (
              !rtx5070Ti ||
              !body.summary.includes(formatVnd(rtx5070Ti.cheapest_price))
            ) {
              return `Expected RTX 5070 Ti price ${formatVnd(rtx5070Ti?.cheapest_price ?? 0)}`;
            }
            return null;
          },
        },
      ],
    },
    {
      id: "Q-006",
      kind: "qa-single",
      turns: [
        {
          mode: "question_only",
          prompt: "nguồn 650W có gánh nổi RTX 5080 không?",
          validateQa: (body) => {
            if (!hasText(body.summary, /không đủ|không nên|khuyến nghị/i)) {
              return "Expected warning that 650W is insufficient for RTX 5080";
            }
            if (!hasText(body.summary, /850\s*W|1000\s*W/i)) {
              return "Expected >=850W PSU recommendation";
            }
            return null;
          },
        },
      ],
    },

    // 10 two-turn Build -> Q&A scenarios
    {
      id: "Q-007",
      kind: "qa-multi-2",
      turns: [
        {
          prompt: "Build PC 50 triệu 70% fps 30% Ai đồ họa và code",
          expectedBudgetVnd: 50_000_000,
          strict: false,
          isRelative: false,
          isIncrease: false,
          needsHighVram: true,
          expectedVendor: null,
          explicitMinVram: null,
        },
        {
          mode: "question_only",
          prompt: "kết hợp cả tản khí và tản nước thì thêm bao nhiêu",
          validateQa: (body, prevResult, ctx) => {
            if (!hasText(body.summary, /không thể|chỉ.*1 bộ tản/i)) {
              return "Expected impossibility explanation";
            }
            if (!cheapestAio360 || !prevResult) return "Missing prevResult/aio360";
            const currCooler = ctx.byId.get(prevResult.selection.Cooler);
            const delta = cheapestAio360.cheapest_price - currCooler.cheapest_price;
            const deltaStr = formatVnd(Math.abs(delta));
            if (delta !== 0 && !body.summary.includes(deltaStr)) {
              return `Expected exact AIO 360mm delta ${deltaStr}, got: ${body.summary}`;
            }
            return null;
          },
        },
      ],
    },
    {
      id: "Q-008",
      kind: "qa-multi-2",
      turns: [
        {
          prompt: "Build PC tầm 35 triệu chơi game FPS",
          expectedBudgetVnd: 35_000_000,
          strict: false,
          isRelative: false,
          isIncrease: false,
          needsHighVram: false,
          expectedVendor: null,
          explicitMinVram: null,
        },
        {
          mode: "question_only",
          prompt: "đổi sang tản AIO 360mm tốn thêm mấy trăm",
          validateQa: (body, prevResult, ctx) => {
            if (!cheapestAio360 || !prevResult) return "Missing prevResult/aio360";
            if (!body.summary.includes(formatVnd(cheapestAio360.cheapest_price))) {
              return `Expected AIO 360mm price ${formatVnd(cheapestAio360.cheapest_price)}`;
            }
            const currCooler = ctx.byId.get(prevResult.selection.Cooler);
            const delta = cheapestAio360.cheapest_price - currCooler.cheapest_price;
            if (delta !== 0 && !body.summary.includes(formatVnd(Math.abs(delta)))) {
              return `Expected delta ${formatVnd(Math.abs(delta))}`;
            }
            return null;
          },
        },
      ],
    },
    {
      id: "Q-009",
      kind: "qa-multi-2",
      turns: [
        {
          prompt: "Build PC 50 triệu chạy Local AI / LLM",
          expectedBudgetVnd: 50_000_000,
          strict: false,
          isRelative: false,
          isIncrease: false,
          needsHighVram: true,
          expectedVendor: null,
          explicitMinVram: null,
        },
        {
          mode: "question_only",
          prompt: "đổi sang tản nước AIO 360mm thì thêm bao nhiêu tiền?",
          validateQa: (body, prevResult, ctx) => {
            if (!cheapestAio360 || !prevResult) return "Missing prevResult/aio360";
            if (!body.summary.includes(formatVnd(cheapestAio360.cheapest_price))) {
              return `Expected AIO 360mm price ${formatVnd(cheapestAio360.cheapest_price)}`;
            }
            const currCooler = ctx.byId.get(prevResult.selection.Cooler);
            const delta = cheapestAio360.cheapest_price - currCooler.cheapest_price;
            if (delta !== 0 && !body.summary.includes(formatVnd(Math.abs(delta)))) {
              return `Expected delta ${formatVnd(Math.abs(delta))}`;
            }
            return null;
          },
        },
      ],
    },
    {
      id: "Q-010",
      kind: "qa-multi-2",
      turns: [
        {
          prompt: "Build PC 45 triệu render Blender 3D",
          expectedBudgetVnd: 45_000_000,
          strict: false,
          isRelative: false,
          isIncrease: false,
          needsHighVram: true,
          expectedVendor: null,
          explicitMinVram: null,
        },
        {
          mode: "question_only",
          prompt: "nguồn 750W có gánh nổi không?",
          validateQa: (body, prevResult, ctx) => {
            const analysis = ctx.analyzeBuild(prevResult.selection, ctx.components);
            if (!body.summary.includes("750W")) return "Expected 750W mentioned";
            if (!hasText(body.summary, new RegExp(`${analysis.estimatedWatts}W`))) {
              return `Expected estimatedWatts ${analysis.estimatedWatts}W in answer`;
            }
            if (750 >= analysis.recommendedPsuWatts) {
              if (!hasText(body.summary, /có,\s*nguồn\s*750w|gánh tốt/i)) {
                return `Expected verdict confirming 750W >= rec ${analysis.recommendedPsuWatts}W`;
              }
            } else if (!hasText(body.summary, new RegExp(`${analysis.recommendedPsuWatts}W`))) {
              return `Expected recommended ${analysis.recommendedPsuWatts}W`;
            }
            return null;
          },
        },
      ],
    },
    {
      id: "Q-011",
      kind: "qa-multi-2",
      turns: [
        {
          prompt: "Build PC 32 triệu chọn AMD chơi game FPS",
          expectedBudgetVnd: 32_000_000,
          strict: false,
          isRelative: false,
          isIncrease: false,
          needsHighVram: false,
          expectedVendor: "AMD",
          explicitMinVram: null,
        },
        {
          mode: "question_only",
          prompt: "main B650M lắp vừa case không?",
          validateQa: (body) => {
            if (!hasText(body.summary, /lắp vừa|vừa hoàn toàn|tương thích/i)) {
              return "Expected B650M case-fit confirmation";
            }
            if (!hasText(body.summary, /mATX|ATX/i)) {
              return "Expected form factor mATX/ATX mention";
            }
            return null;
          },
        },
      ],
    },
    {
      id: "Q-012",
      kind: "qa-multi-2",
      turns: [
        {
          prompt: "Build PC 40 triệu cho lập trình Dev, Docker",
          expectedBudgetVnd: 40_000_000,
          strict: false,
          isRelative: false,
          isIncrease: false,
          needsHighVram: false,
          expectedVendor: null,
          explicitMinVram: null,
        },
        {
          mode: "question_only",
          prompt: "nâng SSD lên 2TB thêm bao nhiêu tiền?",
          validateQa: (body, prevResult, ctx) => {
            if (!ssd2tb || !prevResult) return "Missing ssd2tb";
            if (!body.summary.includes(formatVnd(ssd2tb.cheapest_price))) {
              return `Expected SSD 2TB price ${formatVnd(ssd2tb.cheapest_price)}`;
            }
            const currSsd = ctx.byId.get(prevResult.selection.SSD);
            const delta = ssd2tb.cheapest_price - currSsd.cheapest_price;
            if (delta !== 0 && !body.summary.includes(formatVnd(Math.abs(delta)))) {
              return `Expected SSD 2TB delta ${formatVnd(Math.abs(delta))}`;
            }
            return null;
          },
        },
      ],
    },
    {
      id: "Q-013",
      kind: "qa-multi-2",
      turns: [
        {
          prompt: "Build PC 45 triệu chạy Local AI LLM",
          expectedBudgetVnd: 45_000_000,
          strict: false,
          isRelative: false,
          isIncrease: false,
          needsHighVram: true,
          expectedVendor: null,
          explicitMinVram: null,
        },
        {
          mode: "question_only",
          prompt: "nâng RAM lên 64GB thêm bao nhiêu?",
          validateQa: (body, prevResult, ctx) => {
            if (!ram64Ddr5 || !prevResult) return "Missing ram64Ddr5";
            if (!body.summary.includes(formatVnd(ram64Ddr5.cheapest_price))) {
              return `Expected RAM 64GB price ${formatVnd(ram64Ddr5.cheapest_price)}`;
            }
            const currRam = ctx.byId.get(prevResult.selection.RAM);
            const delta = ram64Ddr5.cheapest_price - currRam.cheapest_price;
            if (delta !== 0 && !body.summary.includes(formatVnd(Math.abs(delta)))) {
              return `Expected RAM 64GB delta ${formatVnd(Math.abs(delta))}`;
            }
            return null;
          },
        },
      ],
    },
    {
      id: "Q-014",
      kind: "qa-multi-2",
      turns: [
        {
          prompt: "Build PC 30 triệu chơi game FPS",
          expectedBudgetVnd: 30_000_000,
          strict: false,
          isRelative: false,
          isIncrease: false,
          needsHighVram: false,
          expectedVendor: null,
          explicitMinVram: null,
        },
        {
          mode: "question_only",
          prompt: "lên nguồn 850W thêm mấy trăm?",
          validateQa: (body, prevResult, ctx) => {
            if (!psu850 || !prevResult) return "Missing psu850";
            if (!body.summary.includes(formatVnd(psu850.cheapest_price))) {
              return `Expected PSU 850W price ${formatVnd(psu850.cheapest_price)}`;
            }
            const currPsu = ctx.byId.get(prevResult.selection.PSU);
            const delta = psu850.cheapest_price - currPsu.cheapest_price;
            if (delta !== 0 && !body.summary.includes(formatVnd(Math.abs(delta)))) {
              return `Expected PSU 850W delta ${formatVnd(Math.abs(delta))}`;
            }
            return null;
          },
        },
      ],
    },
    {
      id: "Q-015",
      kind: "qa-multi-2",
      turns: [
        {
          prompt: "Build PC 50 triệu vừa chơi game FPS vừa làm đồ họa",
          expectedBudgetVnd: 50_000_000,
          strict: false,
          isRelative: false,
          isIncrease: false,
          needsHighVram: true,
          expectedVendor: null,
          explicitMinVram: null,
        },
        {
          mode: "question_only",
          prompt: "cấu hình này có bị nghẽn cổ chai không?",
          validateQa: (body, prevResult, ctx) => {
            const analysis = ctx.analyzeBuild(prevResult.selection, ctx.components);
            if (!body.summary.includes(analysis.bottleneckSummary.title)) {
              return `Expected bottleneck verdict "${analysis.bottleneckSummary.title}"`;
            }
            return null;
          },
        },
      ],
    },
    {
      id: "Q-016",
      kind: "qa-multi-2",
      turns: [
        {
          prompt: "Build PC 25 triệu chơi game FPS",
          expectedBudgetVnd: 25_000_000,
          strict: false,
          isRelative: false,
          isIncrease: false,
          needsHighVram: false,
          expectedVendor: null,
          explicitMinVram: null,
        },
        {
          mode: "question_only",
          prompt: "case này có lắp vừa tản nước AIO 360mm không?",
          validateQa: (body, prevResult, ctx) => {
            const currCase = ctx.byId.get(prevResult.selection.Case);
            const caseP = ctx.inferCaseProfile(currCase);
            if (caseP.maxRadiatorMm >= 360) {
              if (!hasText(body.summary, /có,\s*lắp vừa|360mm/i)) {
                return `Expected confirmation that ${currCase.name} supports 360mm`;
              }
            } else if (
              !hasText(body.summary, /không vừa/i) ||
              !body.summary.includes(`${caseP.maxRadiatorMm}mm`)
            ) {
              return `Expected clear rejection noting max ${caseP.maxRadiatorMm}mm`;
            }
            return null;
          },
        },
      ],
    },

    // 4 three-turn Build -> Q&A -> Confirmed Build/Modify scenarios
    {
      id: "Q-017",
      kind: "qa-multi-3",
      turns: [
        {
          prompt: "Build PC 50 triệu 70% fps 30% Ai đồ họa và code",
          expectedBudgetVnd: 50_000_000,
          strict: false,
          isRelative: false,
          isIncrease: false,
          needsHighVram: true,
          expectedVendor: null,
          explicitMinVram: null,
        },
        {
          mode: "question_only",
          prompt: "đổi sang tản nước AIO 360mm thì thêm bao nhiêu tiền?",
          validateQa: (body) => {
            if (
              !cheapestAio360 ||
              !body.summary.includes(formatVnd(cheapestAio360.cheapest_price))
            ) {
              return "Expected real AIO 360mm price";
            }
            return null;
          },
        },
        {
          prompt: "thêm 5 triệu đi",
          expectedBudgetVnd: 55_000_000,
          strict: false,
          isRelative: true,
          isIncrease: true,
          needsHighVram: true,
          expectedVendor: null,
          explicitMinVram: null,
        },
      ],
    },
    {
      id: "Q-018",
      kind: "qa-multi-3",
      turns: [
        {
          prompt: "Build PC 50 triệu 70% fps 30% Ai đồ họa và code",
          expectedBudgetVnd: 50_000_000,
          strict: false,
          isRelative: false,
          isIncrease: false,
          needsHighVram: true,
          expectedVendor: null,
          explicitMinVram: null,
        },
        {
          mode: "question_only",
          prompt: "kết hợp cả tản khí và tản nước thì thêm bao nhiêu",
          validateQa: (body) => {
            if (!hasText(body.summary, /không thể|chỉ.*1 bộ tản/i)) {
              return "Expected physical impossibility explanation";
            }
            return null;
          },
        },
        {
          prompt: "đổi sang tản nước AIO 360mm đi",
          expectedBudgetVnd: 50_000_000,
          strict: false,
          isRelative: false,
          isIncrease: false,
          needsHighVram: true,
          expectedVendor: null,
          explicitMinVram: null,
          expectCoolerType: "aio-360",
        },
      ],
    },
    {
      id: "Q-019",
      kind: "qa-multi-3",
      turns: [
        {
          prompt: "Build PC 42 triệu chọn AMD chạy Local AI LLM",
          expectedBudgetVnd: 42_000_000,
          strict: false,
          isRelative: false,
          isIncrease: false,
          needsHighVram: true,
          expectedVendor: "AMD",
          explicitMinVram: null,
        },
        {
          mode: "question_only",
          prompt: "CPU Intel Core Ultra 7 270K Plus giá bao nhiêu?",
          validateQa: (body) => {
            if (
              !cpu270KPlus ||
              !body.summary.includes(formatVnd(cpu270KPlus.cheapest_price))
            ) {
              return `Expected 270K Plus price ${formatVnd(cpu270KPlus?.cheapest_price ?? 0)}`;
            }
            return null;
          },
        },
        {
          prompt: "thêm 5 triệu đi",
          expectedBudgetVnd: 47_000_000,
          strict: false,
          isRelative: true,
          isIncrease: true,
          needsHighVram: true,
          expectedVendor: "AMD",
          explicitMinVram: null,
        },
      ],
    },
    {
      id: "Q-020",
      kind: "qa-multi-3",
      turns: [
        {
          prompt: "Build PC 38 triệu render Blender 3D",
          expectedBudgetVnd: 38_000_000,
          strict: false,
          isRelative: false,
          isIncrease: false,
          needsHighVram: true,
          expectedVendor: null,
          explicitMinVram: null,
        },
        {
          mode: "question_only",
          prompt: "nguồn 750W có gánh nổi không?",
          validateQa: (body) => {
            if (!body.summary.includes("750W")) return "Expected 750W evaluation";
            return null;
          },
        },
        {
          prompt: "nâng lên VGA 16GB VRAM",
          expectedBudgetVnd: 38_000_000,
          strict: false,
          isRelative: false,
          isIncrease: false,
          needsHighVram: true,
          expectedVendor: null,
          explicitMinVram: 16,
        },
      ],
    },
  ];

  scenarios.push(...qaScenarios);

  const monitorScenarios = [
    // --- Case B: Combined PC + Monitor Budgets (10 scenarios) ---
    {
      id: "MON-001",
      kind: "monitor-single",
      turns: [
        {
          prompt: "Cả bộ PC và màn hình 22 triệu chơi game eSports FPS",
          expectedBudgetVnd: 22_000_000,
          isRelative: false,
          strict: false,
          includesMonitor: true,
          isGaming: true,
        },
      ],
    },
    {
      id: "MON-002",
      kind: "monitor-single",
      turns: [
        {
          prompt: "Trọn bộ PC và màn hình 25 triệu học tập lập trình code",
          expectedBudgetVnd: 25_000_000,
          isRelative: false,
          strict: false,
          includesMonitor: true,
        },
      ],
    },
    {
      id: "MON-003",
      kind: "monitor-single",
      turns: [
        {
          prompt: "Build PC kèm màn hình 30 triệu chơi game FPS",
          expectedBudgetVnd: 30_000_000,
          isRelative: false,
          strict: false,
          includesMonitor: true,
          isGaming: true,
        },
      ],
    },
    {
      id: "MON-004",
      kind: "monitor-single",
      turns: [
        {
          prompt: "Cả bộ PC và màn hình 35 triệu chơi game 2K FPS",
          expectedBudgetVnd: 35_000_000,
          isRelative: false,
          strict: false,
          includesMonitor: true,
          isGaming: true,
          validateMonitor: (body) => {
            const m = body.recommended_monitors[0];
            if (m.resolution !== "1440p" || m.refresh_hz < 144) {
              return `expected 2K 144Hz+, got ${m.resolution} ${m.refresh_hz}Hz (${m.name})`;
            }
            return null;
          },
        },
      ],
    },
    {
      id: "MON-005",
      kind: "monitor-single",
      turns: [
        {
          prompt: "Build PC tối đa 40 triệu full bộ màn hình render Blender đồ họa",
          expectedBudgetVnd: 40_000_000,
          isRelative: false,
          strict: true,
          includesMonitor: true,
          needsHighVram: true,
        },
      ],
    },
    {
      id: "MON-006",
      kind: "monitor-single",
      turns: [
        {
          prompt: "PC kèm màn hình 45 triệu chạy Local AI LLM và code",
          expectedBudgetVnd: 45_000_000,
          isRelative: false,
          strict: false,
          includesMonitor: true,
          needsHighVram: true,
        },
      ],
    },
    {
      id: "MON-007",
      kind: "monitor-single",
      turns: [
        {
          prompt: "Cả bộ PC và màn hình 50 triệu 70% fps 30% AI đồ họa",
          expectedBudgetVnd: 50_000_000,
          isRelative: false,
          strict: false,
          includesMonitor: true,
          needsHighVram: true,
          isGaming: true,
          validateMonitor: (body) => {
            const m = body.recommended_monitors[0];
            if (m.resolution === "1080p" || m.refresh_hz < 120) {
              return `50M mixed FPS+AI monitor should be 2K/4K >=120Hz, got ${m.resolution} ${m.refresh_hz}Hz`;
            }
            return null;
          },
        },
      ],
    },
    {
      id: "MON-008",
      kind: "monitor-single",
      turns: [
        {
          prompt: "Trọn bộ PC và màn hình 60 triệu chiến game 2K 240Hz mượt",
          expectedBudgetVnd: 60_000_000,
          isRelative: false,
          strict: false,
          includesMonitor: true,
          isGaming: true,
          validateMonitor: (body) => {
            const m = body.recommended_monitors[0];
            if (m.resolution === "1080p" || m.refresh_hz < 160) {
              return `60M gaming 2K monitor should be >=160Hz non-1080p, got ${m.resolution} ${m.refresh_hz}Hz`;
            }
            return null;
          },
        },
      ],
    },
    {
      id: "MON-009",
      kind: "monitor-single",
      turns: [
        {
          prompt: "Cả bộ PC và màn hình 75 triệu chiến game 4K ultra",
          expectedBudgetVnd: 75_000_000,
          isRelative: false,
          strict: false,
          includesMonitor: true,
          isGaming: true,
        },
      ],
    },
    {
      id: "MON-010",
      kind: "monitor-single",
      turns: [
        {
          prompt: "Cả bộ PC và màn hình 14 triệu chơi game",
          expectedBudgetVnd: 14_000_000,
          isRelative: false,
          strict: false,
          includesMonitor: true,
          isGaming: true,
        },
      ],
    },

    // --- Case B Multi-turn Adjustments (3 scenarios) ---
    {
      id: "MON-011",
      kind: "monitor-multi",
      turns: [
        {
          prompt: "Cả bộ PC và màn hình 35 triệu chơi game 2K FPS",
          expectedBudgetVnd: 35_000_000,
          isRelative: false,
          strict: false,
          includesMonitor: true,
          isGaming: true,
        },
        {
          prompt: "thêm 5 triệu đi",
          expectedBudgetVnd: 40_000_000,
          isRelative: true,
          strict: false,
          isIncrease: true,
          includesMonitor: true,
          isGaming: true,
        },
      ],
    },
    {
      id: "MON-012",
      kind: "monitor-multi",
      turns: [
        {
          prompt: "Build PC kèm màn hình 45 triệu chạy AI và game",
          expectedBudgetVnd: 45_000_000,
          isRelative: false,
          strict: false,
          includesMonitor: true,
          needsHighVram: true,
          isGaming: true,
        },
        {
          prompt: "bớt 5 triệu",
          expectedBudgetVnd: 40_000_000,
          isRelative: true,
          strict: false,
          includesMonitor: true,
          needsHighVram: true,
          isGaming: true,
        },
      ],
    },
    {
      id: "MON-013",
      kind: "monitor-multi",
      turns: [
        {
          prompt: "Cả bộ PC và màn hình 32 triệu gaming FPS",
          expectedBudgetVnd: 32_000_000,
          isRelative: false,
          strict: false,
          includesMonitor: true,
          isGaming: true,
        },
        {
          prompt: "đổi sang CPU Intel",
          expectedBudgetVnd: 32_000_000,
          isRelative: false,
          strict: false,
          includesMonitor: true,
          expectedVendor: "Intel",
          isGaming: true,
        },
      ],
    },

    // --- Case A: PC-only Budget with Matched Monitor Suggestions (4 scenarios) ---
    {
      id: "MON-014",
      kind: "monitor-single",
      turns: [
        {
          prompt: "Build PC 20 triệu chơi game FPS",
          expectedBudgetVnd: 20_000_000,
          isRelative: false,
          strict: false,
          includesMonitor: false,
          isGaming: true,
          validateMonitor: (body) => {
            const m = body.recommended_monitors[0];
            if (m.resolution === "4K") {
              return `20M FPS build must not recommend 4K monitor, got ${m.name}`;
            }
            return null;
          },
        },
      ],
    },
    {
      id: "MON-015",
      kind: "monitor-single",
      turns: [
        {
          prompt: "Build PC 35 triệu chơi game 2K FPS",
          expectedBudgetVnd: 35_000_000,
          isRelative: false,
          strict: false,
          includesMonitor: false,
          isGaming: true,
          validateMonitor: (body) => {
            const m = body.recommended_monitors[0];
            if (m.resolution === "1080p" || m.refresh_hz < 144) {
              return `35M 2K FPS build should recommend >=144Hz non-1080p monitor, got ${m.resolution} ${m.refresh_hz}Hz`;
            }
            return null;
          },
        },
      ],
    },
    {
      id: "MON-016",
      kind: "monitor-single",
      turns: [
        {
          prompt: "50 triệu 70% fps 30% Ai đồ họa và code",
          expectedBudgetVnd: 50_000_000,
          isRelative: false,
          strict: false,
          includesMonitor: false,
          needsHighVram: true,
          isGaming: true,
          validateMonitor: (body) => {
            const m = body.recommended_monitors[0];
            if (m.resolution === "1080p") {
              return `50M build must not recommend 1080p monitor, got ${m.name}`;
            }
            return null;
          },
        },
      ],
    },
    {
      id: "MON-017",
      kind: "monitor-single",
      turns: [
        {
          prompt: "Build PC 35 triệu cho lập trình Dev Docker và thiết kế đồ họa",
          expectedBudgetVnd: 35_000_000,
          isRelative: false,
          strict: false,
          includesMonitor: false,
          needsHighVram: true,
          validateMonitor: (body) => {
            const m = body.recommended_monitors[0];
            if (m.panel !== "IPS" && m.panel !== "OLED") {
              return `Dev/creator monitor should be IPS or OLED, got ${m.panel}`;
            }
            return null;
          },
        },
      ],
    },

    // --- Monitor Q&A and Mixed Conversation Chains (5 scenarios) ---
    {
      id: "MON-018",
      kind: "monitor-qa",
      turns: [
        {
          mode: "question_only",
          prompt: "Tư vấn màn hình 2K chơi FPS tầm 6 triệu",
          validateQa: (body) => {
            const mons = body.recommended_monitors ?? [];
            if (mons.length === 0) return "missing recommended_monitors";
            const m = mons[0];
            if (m.resolution !== "1440p" || m.refresh_hz < 144) {
              return `expected 2K 144Hz+, got ${m.resolution} ${m.refresh_hz}Hz (${m.name})`;
            }
            if (m.price > 7_000_000) {
              return `monitor price ${formatVnd(m.price)} exceeds ~6M tolerance`;
            }
            return null;
          },
        },
      ],
    },
    {
      id: "MON-019",
      kind: "monitor-qa",
      turns: [
        {
          prompt: "50 triệu 70% fps 30% Ai đồ họa và code",
          expectedBudgetVnd: 50_000_000,
          isRelative: false,
          strict: false,
          includesMonitor: false,
          needsHighVram: true,
          isGaming: true,
        },
        {
          mode: "question_only",
          prompt: "Dàn này nên mua màn hình gì?",
          validateQa: (body, prevResult, ctx) => {
            const mons = body.recommended_monitors ?? [];
            if (mons.length === 0) return "missing recommended_monitors";
            const vgaComp = ctx.byId.get(prevResult.selection.VGA);
            const m = mons[0];
            if (!ctx.canVgaDrive4KGaming(vgaComp) && m.resolution === "4K") {
              return `recommended 4K monitor ${m.name} for non-4K VGA ${vgaComp?.name}`;
            }
            if (m.resolution === "1080p") {
              return `50M build Q&A recommended 1080p monitor ${m.name}`;
            }
            return null;
          },
        },
      ],
    },
    {
      id: "MON-020",
      kind: "monitor-qa",
      turns: [
        {
          mode: "question_only",
          prompt: "Màn hình đồ họa chuẩn màu tầm 8-10 triệu cho làm việc và code",
          validateQa: (body) => {
            const mons = body.recommended_monitors ?? [];
            if (mons.length === 0) return "missing recommended_monitors";
            const m = mons[0];
            if (m.price > 11_500_000) {
              return `price ${formatVnd(m.price)} above 10M range`;
            }
            if (m.panel !== "IPS" && m.panel !== "OLED") {
              return `expected IPS/OLED panel for color work, got ${m.panel}`;
            }
            return null;
          },
        },
      ],
    },
    {
      id: "MON-021",
      kind: "monitor-qa",
      turns: [
        {
          mode: "question_only",
          prompt: "Dell UltraSharp U2724D giá bao nhiêu?",
          validateQa: (body, _prev, ctx) => {
            const u2724d = ctx.byId.get("mon-dell-u2724d");
            if (!u2724d || !u2724d.cheapest_price) return null;
            const expectedPlain = new Intl.NumberFormat("vi-VN").format(
              u2724d.cheapest_price
            );
            if (!body.summary.includes(expectedPlain)) {
              return `missing exact price ${expectedPlain} in summary`;
            }
            const mons = body.recommended_monitors ?? [];
            if (mons.length === 0 || mons[0].id !== "mon-dell-u2724d") {
              return `expected mon-dell-u2724d in recommended_monitors`;
            }
            return null;
          },
        },
      ],
    },
    {
      id: "MON-022",
      kind: "monitor-qa",
      turns: [
        {
          prompt: "Build PC 35 triệu chơi game FPS",
          expectedBudgetVnd: 35_000_000,
          isRelative: false,
          strict: false,
          includesMonitor: false,
          isGaming: true,
        },
        {
          mode: "question_only",
          prompt: "dàn này mua màn hình gì hợp?",
          validateQa: (body) => {
            const mons = body.recommended_monitors ?? [];
            if (mons.length === 0) return "missing recommended_monitors";
            if (mons[0].resolution === "1080p" && mons[0].refresh_hz <= 120) {
              return `35M gaming Q&A recommended 1080p <=120Hz monitor`;
            }
            return null;
          },
        },
        {
          prompt: "thêm 5 triệu đi",
          expectedBudgetVnd: 40_000_000,
          isRelative: true,
          strict: false,
          isIncrease: true,
          includesMonitor: false,
          isGaming: true,
        },
      ],
    },
  ];

  scenarios.push(...monitorScenarios);
  return scenarios;
}

async function runScenario(scenario, baseUrl, context) {
  const {
    components,
    byId,
    globalMinBuildPrice,
    globalMinCombinedPrice,
    analyzeBuild,
    inferCpuProfile,
    inferGpuProfile,
    inferCoolerProfile,
    inferMonitorProfile,
    canVgaDrive4KGaming,
    computeCpuPowerScore,
  } = context;

  const messages = [];
  let prevResult = null;
  const turnLogs = [];

  for (let ti = 0; ti < scenario.turns.length; ti++) {
    const turn = scenario.turns[ti];
    messages.push({ role: "user", content: turn.prompt });

    let status;
    let body;
    try {
      const res = await fetch(`${baseUrl}/api/pc-advisor`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages }),
        signal: AbortSignal.timeout(15_000),
      });
      status = res.status;
      body = await res.json();
    } catch (err) {
      return {
        id: scenario.id,
        passed: false,
        reason: `Turn ${ti + 1} request failed: ${err instanceof Error ? err.message : String(err)}`,
        turns: turnLogs,
      };
    }

    if (turn.mode === "question_only") {
      if (status !== 200 || body.ok !== true) {
        return {
          id: scenario.id,
          passed: false,
          reason: `Turn ${ti + 1} ("${turn.prompt}") Q&A expected HTTP 200 ok:true, got HTTP ${status}: ${JSON.stringify(body)}`,
          turns: turnLogs,
        };
      }
      if (body.intent_type !== "question_only") {
        return {
          id: scenario.id,
          passed: false,
          reason: `Turn ${ti + 1} ("${turn.prompt}") expected intent_type=question_only, got ${body.intent_type}`,
          turns: turnLogs,
        };
      }
      if (
        body.selection !== undefined ||
        body.selected_part_ids !== undefined ||
        body.explanations !== undefined ||
        body.total_price !== undefined
      ) {
        return {
          id: scenario.id,
          passed: false,
          reason: `Turn ${ti + 1} ("${turn.prompt}") question_only leaked build fields (selection/selected_part_ids/explanations/total_price)`,
          turns: turnLogs,
        };
      }
      if (typeof body.summary !== "string" || body.summary.trim().length < 20) {
        return {
          id: scenario.id,
          passed: false,
          reason: `Turn ${ti + 1} Q&A missing substantive summary`,
          turns: turnLogs,
        };
      }
      if (Array.isArray(body.recommended_monitors)) {
        for (const monCard of body.recommended_monitors) {
          const monComp = byId.get(monCard.id);
          if (!monComp || monComp.category !== "Monitor" || monComp.cheapest_price !== monCard.price) {
            return {
              id: scenario.id,
              passed: false,
              reason: `Turn ${ti + 1} Q&A invalid monitor card ${monCard.id} price=${monCard.price}`,
              turns: turnLogs,
            };
          }
        }
      }
      if (turn.validateQa) {
        const qaErr = turn.validateQa(body, prevResult, context);
        if (qaErr) {
          return {
            id: scenario.id,
            passed: false,
            reason: `Turn ${ti + 1} ("${turn.prompt}") Q&A assertion failed: ${qaErr}`,
            turns: turnLogs,
          };
        }
      }
      turnLogs.push({
        turn: ti + 1,
        mode: "question_only",
        prompt: turn.prompt,
      });
      messages.push({
        role: "assistant",
        content: body.summary,
      });
      continue;
    }

    const minRatio = turn.isRelative ? 0.96 : 0.93;
    const maxRatio = turn.isRelative ? 1.03 : 1.05;
    const minAllowed = Math.round(turn.expectedBudgetVnd * minRatio);
    const maxAllowed = turn.strict
      ? turn.expectedBudgetVnd
      : Math.round(turn.expectedBudgetVnd * maxRatio);

    const minFeasibleFloor = turn.includesMonitor
      ? globalMinCombinedPrice
      : globalMinBuildPrice;

    if (maxAllowed < minFeasibleFloor) {
      if (status !== 422 || body.ok !== false) {
        return {
          id: scenario.id,
          passed: false,
          reason: `Turn ${ti + 1} ("${turn.prompt}") infeasible budget max=${formatVnd(maxAllowed)} < floor=${formatVnd(minFeasibleFloor)} expected HTTP 422, got HTTP ${status}`,
          turns: turnLogs,
        };
      }
      turnLogs.push({ turn: ti + 1, prompt: turn.prompt, status: 422 });
      continue;
    }

    if (status !== 200 || body.ok !== true) {
      return {
        id: scenario.id,
        passed: false,
        reason: `Turn ${ti + 1} ("${turn.prompt}") expected HTTP 200 ok:true, got HTTP ${status}: ${JSON.stringify(body)}`,
        turns: turnLogs,
      };
    }

    if (body.intent_type !== "build_or_modify") {
      return {
        id: scenario.id,
        passed: false,
        reason: `Turn ${ti + 1} ("${turn.prompt}") expected intent_type=build_or_modify, got ${body.intent_type}`,
        turns: turnLogs,
      };
    }

    const sel = body.selection;
    if (!sel || typeof sel !== "object") {
      return {
        id: scenario.id,
        passed: false,
        reason: `Turn ${ti + 1} missing selection object`,
        turns: turnLogs,
      };
    }

    // Invariant 1: 8 valid unique parts & 0 compatibility errors
    let computedSum = 0;
    for (const cat of REQUIRED_CATEGORIES) {
      const partId = sel[cat];
      const comp = byId.get(partId);
      if (!comp || comp.category !== cat || !comp.cheapest_price) {
        return {
          id: scenario.id,
          passed: false,
          reason: `Turn ${ti + 1} invalid part for ${cat}: ${partId}`,
          turns: turnLogs,
        };
      }
      computedSum += comp.cheapest_price;
    }

    if (computedSum !== body.total_price) {
      return {
        id: scenario.id,
        passed: false,
        reason: `Turn ${ti + 1} total_price mismatch: server=${body.total_price} vs computed=${computedSum}`,
        turns: turnLogs,
      };
    }

    const analysis = analyzeBuild(sel, components);
    const compatErrors = analysis.compatibility.filter((c) => c.level === "error");
    if (compatErrors.length > 0) {
      return {
        id: scenario.id,
        passed: false,
        reason: `Turn ${ti + 1} compatibility errors: ${compatErrors.map((e) => e.title).join("; ")}`,
        turns: turnLogs,
      };
    }

    // Monitor contract check for every build response
    const expectMonIncluded = Boolean(turn.includesMonitor);
    if (body.includes_monitor !== expectMonIncluded) {
      return {
        id: scenario.id,
        passed: false,
        reason: `Turn ${ti + 1} ("${turn.prompt}") expected includes_monitor=${expectMonIncluded}, got ${body.includes_monitor}`,
        turns: turnLogs,
      };
    }
    if (!Array.isArray(body.recommended_monitors) || body.recommended_monitors.length < 1) {
      return {
        id: scenario.id,
        passed: false,
        reason: `Turn ${ti + 1} missing recommended_monitors`,
        turns: turnLogs,
      };
    }
    for (const monCard of body.recommended_monitors) {
      const monComp = byId.get(monCard.id);
      if (!monComp || monComp.category !== "Monitor" || monComp.cheapest_price !== monCard.price) {
        return {
          id: scenario.id,
          passed: false,
          reason: `Turn ${ti + 1} invalid recommended_monitor ${monCard.id} price=${monCard.price}`,
          turns: turnLogs,
        };
      }
    }
    const primaryMonitor = body.recommended_monitors[0];
    if (body.combined_total_price !== body.total_price + primaryMonitor.price) {
      return {
        id: scenario.id,
        passed: false,
        reason: `Turn ${ti + 1} combined_total_price mismatch: ${body.combined_total_price} != ${body.total_price} + ${primaryMonitor.price}`,
        turns: turnLogs,
      };
    }

    // Invariant 2: Exact budget band + authoritative summary
    if (
      typeof body.summary !== "string" ||
      !body.summary.startsWith("Tổng chi phí thực tế:")
    ) {
      return {
        id: scenario.id,
        passed: false,
        reason: `Turn ${ti + 1} summary missing authoritative prefix: ${body.summary}`,
        turns: turnLogs,
      };
    }

    const checkedTotal = expectMonIncluded
      ? body.combined_total_price
      : body.total_price;
    if (checkedTotal < minAllowed || checkedTotal > maxAllowed) {
      return {
        id: scenario.id,
        passed: false,
        reason: `Turn ${ti + 1} ("${turn.prompt}") ${expectMonIncluded ? "combined " : ""}total ${formatVnd(checkedTotal)} outside [${formatVnd(minAllowed)}, ${formatVnd(maxAllowed)}] (target=${formatVnd(turn.expectedBudgetVnd)}, rel=${turn.isRelative}, strict=${turn.strict})`,
        turns: turnLogs,
      };
    }

    const cpuComp = byId.get(sel.CPU);
    const vgaComp = byId.get(sel.VGA);
    const coolerComp = byId.get(sel.Cooler);
    const cpuProf = inferCpuProfile(cpuComp);
    const gpuProf = inferGpuProfile(vgaComp);
    const coolerProf = inferCoolerProfile(coolerComp);
    const monProf = inferMonitorProfile(byId.get(primaryMonitor.id));

    // VGA <-> Monitor Anti-Mismatch Invariant
    const isGamingTurn =
      Boolean(turn.isGaming) ||
      /(?:game|gaming|chơi|\bfps\b|valorant|cs2|esport|1440p|\b2k\b)/i.test(
        turn.prompt
      );
    if (
      !canVgaDrive4KGaming(vgaComp) &&
      monProf.resolution === "4K" &&
      (monProf.refreshHz >= 120 || isGamingTurn)
    ) {
      return {
        id: scenario.id,
        passed: false,
        reason: `Turn ${ti + 1} recommended 4K gaming monitor ${primaryMonitor.name} for sub-4070/9070 VGA ${vgaComp.name}`,
        turns: turnLogs,
      };
    }
    if (
      isGamingTurn &&
      (body.total_price >= 30_000_000 ||
        (expectMonIncluded && body.combined_total_price >= 30_000_000)) &&
      monProf.resolution === "1080p" &&
      monProf.refreshHz <= 120
    ) {
      return {
        id: scenario.id,
        passed: false,
        reason: `Turn ${ti + 1} recommended 1080p <=120Hz monitor ${primaryMonitor.name} for 30M+ gaming build`,
        turns: turnLogs,
      };
    }
    if (turn.validateMonitor) {
      const monErr = turn.validateMonitor(body, prevResult, context);
      if (monErr) {
        return {
          id: scenario.id,
          passed: false,
          reason: `Turn ${ti + 1} ("${turn.prompt}") monitor assertion failed: ${monErr}`,
          turns: turnLogs,
        };
      }
    }

    if (turn.expectCoolerType && coolerProf.type !== turn.expectCoolerType) {
      return {
        id: scenario.id,
        passed: false,
        reason: `Turn ${ti + 1} ("${turn.prompt}") expected cooler type ${turn.expectCoolerType}, got ${coolerComp.name} (${coolerProf.type})`,
        turns: turnLogs,
      };
    }

    // Invariant 3: No CPU downgrade when budget increases from previous build
    if (turn.isIncrease && prevResult) {
      const prevCpuComp = byId.get(prevResult.selection.CPU);
      const prevCpuProf = inferCpuProfile(prevCpuComp);
      const prevPower = computeCpuPowerScore(prevCpuProf);
      const currPower = computeCpuPowerScore(cpuProf);
      if (currPower < prevPower - 1e-6) {
        return {
          id: scenario.id,
          passed: false,
          reason: `Turn ${ti + 1} ("${turn.prompt}") downgraded CPU power: ${prevCpuComp.name} (${prevPower.toFixed(1)}) -> ${cpuComp.name} (${currPower.toFixed(1)})`,
          turns: turnLogs,
        };
      }
      if (prevCpuProf.cores >= 8 && prevPower >= 78 && cpuProf.cores < 8) {
        return {
          id: scenario.id,
          passed: false,
          reason: `Turn ${ti + 1} ("${turn.prompt}") downgraded 8+ core CPU ${prevCpuComp.name} to ${cpuComp.name} (${cpuProf.cores} cores)`,
          turns: turnLogs,
        };
      }
    }

    // Invariant 4: High-end VGA must not pair with <8 core CPU or single-tower air cooler
    if (isHighEndVgaComp(vgaComp, gpuProf)) {
      if (cpuProf.cores < 8) {
        return {
          id: scenario.id,
          passed: false,
          reason: `Turn ${ti + 1} paired high-end VGA ${vgaComp.name} with ${cpuProf.cores}-core CPU ${cpuComp.name}`,
          turns: turnLogs,
        };
      }
      if (coolerProf.type === "air-single") {
        return {
          id: scenario.id,
          passed: false,
          reason: `Turn ${ti + 1} paired high-end VGA ${vgaComp.name} with single-tower air cooler ${coolerComp.name}`,
          turns: turnLogs,
        };
      }
    }

    // Invariant 5: AI/LLM or explicit 16GB request >= 35M must have >= 16GB VRAM
    if (
      (turn.needsHighVram || (turn.explicitMinVram && turn.explicitMinVram >= 16)) &&
      turn.expectedBudgetVnd >= 35_000_000
    ) {
      if (gpuProf.vramGb < 16) {
        return {
          id: scenario.id,
          passed: false,
          reason: `Turn ${ti + 1} ("${turn.prompt}") at ${formatVnd(turn.expectedBudgetVnd)} selected ${vgaComp.name} (${gpuProf.vramGb}GB VRAM < 16GB)`,
          turns: turnLogs,
        };
      }
    }

    // Invariant 6: Brand switch compliance
    if (turn.expectedVendor === "Intel") {
      if (cpuProf.socket !== "LGA1700" && cpuProf.socket !== "LGA1851") {
        return {
          id: scenario.id,
          passed: false,
          reason: `Turn ${ti + 1} ("${turn.prompt}") expected Intel CPU, got ${cpuComp.name} (${cpuProf.socket})`,
          turns: turnLogs,
        };
      }
    } else if (turn.expectedVendor === "AMD") {
      if (cpuProf.socket !== "AM4" && cpuProf.socket !== "AM5") {
        return {
          id: scenario.id,
          passed: false,
          reason: `Turn ${ti + 1} ("${turn.prompt}") expected AMD CPU, got ${cpuComp.name} (${cpuProf.socket})`,
          turns: turnLogs,
        };
      }
    }

    turnLogs.push({
      turn: ti + 1,
      prompt: turn.prompt,
      total: checkedTotal,
      cpu: cpuComp.id,
      vga: vgaComp.id,
      monitor: primaryMonitor.id,
    });

    prevResult = body;
    messages.push({
      role: "assistant",
      content: `${body.summary}\nParts: ${body.selected_part_ids.join(", ")}`,
    });
  }

  return { id: scenario.id, passed: true, turns: turnLogs };
}

async function main() {
  const seed = parseSeedArg();
  const rng = createRng(seed);
  const snapshot = JSON.parse(fs.readFileSync(LATEST_JSON_PATH, "utf-8"));
  const components = snapshot.components;
  const byId = new Map(components.map((c) => [c.id, c]));

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "pc-eval-"));
  let serverChild = null;

  try {
    await compileProjectLibs(tempDir);
    const req = createRequire(import.meta.url);
    const pcBuilder = req(path.join(tempDir, "pc-builder.js"));
    const autoBuilder = req(path.join(tempDir, "auto-builder.js"));

    const priced = components
      .filter((c) => c.cheapest_price !== null && c.cheapest_price > 0)
      .sort((a, b) => a.cheapest_price - b.cheapest_price);
    const catalogInfo = {
      cheapestAio360: priced.find(
        (c) =>
          c.category === "Cooler" &&
          pcBuilder.inferCoolerProfile(c).type === "aio-360"
      ),
      cheapestAio240: priced.find(
        (c) =>
          c.category === "Cooler" &&
          pcBuilder.inferCoolerProfile(c).type === "aio-240"
      ),
      rtx5070Ti: byId.get("vga-rtx-5070-ti-16gb"),
      ssd2tb: priced.find(
        (c) =>
          c.category === "SSD" && pcBuilder.inferSsdProfile(c).capacityTb >= 2
      ),
      ram64Ddr5: priced.find(
        (c) =>
          c.category === "RAM" &&
          pcBuilder.inferRamProfile(c).capacityGb >= 64 &&
          pcBuilder.inferRamProfile(c).type === "DDR5"
      ),
      psu850: priced.find(
        (c) =>
          c.category === "PSU" && pcBuilder.inferPsuProfile(c).watts >= 850
      ),
      cpu270KPlus: byId.get("cpu-core-ultra-7-270k-plus"),
    };

    const probeMin = autoBuilder.autoBuildPc(
      { budgetVnd: 1, priority: "balanced" },
      components
    );
    const globalMinBuildPrice = probeMin.ok ? 0 : probeMin.globalMinPrice;
    const cheapestMon = priced.find((c) => c.category === "Monitor");
    const globalMinMonitorPrice = cheapestMon?.cheapest_price ?? 0;
    const globalMinCombinedPrice = globalMinBuildPrice + globalMinMonitorPrice;

    let baseUrl = process.env.EVAL_BASE_URL;
    if (!baseUrl) {
      const port = await getFreePort();
      baseUrl = `http://127.0.0.1:${port}`;
      const nextBin = path.join(ROOT_DIR, "node_modules", ".bin", "next");
      serverChild = spawn(nextBin, ["start", "-p", String(port)], {
        cwd: ROOT_DIR,
        env: { ...process.env, GEMINI_API_KEY: "" },
        stdio: ["ignore", "pipe", "pipe"],
      });
      await waitForServer(baseUrl);
    }

    const scenarios = buildScenarios(rng, catalogInfo);
    const context = {
      components,
      byId,
      globalMinBuildPrice,
      globalMinMonitorPrice,
      globalMinCombinedPrice,
      analyzeBuild: pcBuilder.analyzeBuild,
      inferCpuProfile: pcBuilder.inferCpuProfile,
      inferGpuProfile: pcBuilder.inferGpuProfile,
      inferCoolerProfile: pcBuilder.inferCoolerProfile,
      inferCaseProfile: pcBuilder.inferCaseProfile,
      inferPsuProfile: pcBuilder.inferPsuProfile,
      inferMbProfile: pcBuilder.inferMbProfile,
      inferMonitorProfile: pcBuilder.inferMonitorProfile,
      canVgaDrive4KGaming: autoBuilder.canVgaDrive4KGaming,
      computeCpuPowerScore: autoBuilder.computeCpuPowerScore,
    };

    const results = new Array(scenarios.length);
    let cursor = 0;
    const concurrency = 4;

    async function worker() {
      while (cursor < scenarios.length) {
        const idx = cursor++;
        results[idx] = await runScenario(scenarios[idx], baseUrl, context);
      }
    }

    await Promise.all(
      Array.from({ length: concurrency }, () => worker())
    );

    const passed = results.filter((r) => r.passed);
    const failed = results.filter((r) => !r.passed);
    const totalTurns = results.reduce((sum, r) => sum + r.turns.length, 0);

    console.log(
      `\n=== PC Advisor Fuzz Evaluation (seed=${seed}, globalMinPC=${formatVnd(globalMinBuildPrice)}, globalMinCombined=${formatVnd(globalMinCombinedPrice)}) ===`
    );
    console.log(
      `Scenarios: ${results.length} total (${scenarios.filter((s) => s.kind.startsWith("single")).length} single-turn, ${scenarios.filter((s) => s.kind.startsWith("multi")).length} multi-turn, ${scenarios.filter((s) => s.kind.startsWith("qa")).length} Q&A, ${scenarios.filter((s) => s.kind.startsWith("monitor")).length} monitor) | Turns verified: ${totalTurns}`
    );
    console.log(
      `Result: ${passed.length}/${results.length} PASSED | ${failed.length} FAILED`
    );

    if (failed.length > 0) {
      console.log("\n--- Failures ---");
      for (const f of failed.slice(0, 25)) {
        console.log(`[FAIL] ${f.id}: ${f.reason}`);
      }
      if (failed.length > 25) {
        console.log(`... and ${failed.length - 25} more failures.`);
      }
      process.exitCode = 1;
    } else {
      console.log("ALL INVARIANTS PASSED 100%!");
    }
  } finally {
    if (serverChild && !serverChild.killed) {
      serverChild.kill("SIGTERM");
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
