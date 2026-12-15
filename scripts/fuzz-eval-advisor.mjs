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

function buildScenarios(rng) {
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

  return scenarios;
}

async function runScenario(scenario, baseUrl, context) {
  const {
    components,
    byId,
    globalMinBuildPrice,
    analyzeBuild,
    inferCpuProfile,
    inferGpuProfile,
    inferCoolerProfile,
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

    const minRatio = turn.isRelative ? 0.96 : 0.93;
    const maxRatio = turn.isRelative ? 1.03 : 1.05;
    const minAllowed = Math.round(turn.expectedBudgetVnd * minRatio);
    const maxAllowed = turn.strict
      ? turn.expectedBudgetVnd
      : Math.round(turn.expectedBudgetVnd * maxRatio);

    if (maxAllowed < globalMinBuildPrice) {
      if (status !== 422 || body.ok !== false) {
        return {
          id: scenario.id,
          passed: false,
          reason: `Turn ${ti + 1} ("${turn.prompt}") infeasible budget max=${formatVnd(maxAllowed)} < globalMin=${formatVnd(globalMinBuildPrice)} expected HTTP 422, got HTTP ${status}`,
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

    if (body.total_price < minAllowed || body.total_price > maxAllowed) {
      return {
        id: scenario.id,
        passed: false,
        reason: `Turn ${ti + 1} ("${turn.prompt}") total ${formatVnd(body.total_price)} outside [${formatVnd(minAllowed)}, ${formatVnd(maxAllowed)}] (target=${formatVnd(turn.expectedBudgetVnd)}, rel=${turn.isRelative}, strict=${turn.strict})`,
        turns: turnLogs,
      };
    }

    const cpuComp = byId.get(sel.CPU);
    const vgaComp = byId.get(sel.VGA);
    const coolerComp = byId.get(sel.Cooler);
    const cpuProf = inferCpuProfile(cpuComp);
    const gpuProf = inferGpuProfile(vgaComp);
    const coolerProf = inferCoolerProfile(coolerComp);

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
      total: body.total_price,
      cpu: cpuComp.id,
      vga: vgaComp.id,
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

    const probeMin = autoBuilder.autoBuildPc(
      { budgetVnd: 1, priority: "balanced" },
      components
    );
    const globalMinBuildPrice = probeMin.ok ? 0 : probeMin.globalMinPrice;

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

    const scenarios = buildScenarios(rng);
    const context = {
      components,
      byId,
      globalMinBuildPrice,
      analyzeBuild: pcBuilder.analyzeBuild,
      inferCpuProfile: pcBuilder.inferCpuProfile,
      inferGpuProfile: pcBuilder.inferGpuProfile,
      inferCoolerProfile: pcBuilder.inferCoolerProfile,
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
      `\n=== PC Advisor Fuzz Evaluation (seed=${seed}, globalMin=${formatVnd(globalMinBuildPrice)}) ===`
    );
    console.log(
      `Scenarios: ${results.length} total (${scenarios.filter((s) => s.kind.startsWith("single")).length} single-turn, ${scenarios.filter((s) => s.kind.startsWith("multi")).length} multi-turn) | Turns verified: ${totalTurns}`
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
