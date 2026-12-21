#!/usr/bin/env node
/**
 * Dynamically select the cheapest CAPABLE model from what the runtime supports.
 * - Filters by capability tier FIRST (`tier >= required_tier`).
 * - Allows meta aliases (`auto`, `default`, `automatic`) at LOW priority
 *   (concrete capable models always win first). Pass `--no-auto` to opt out.
 * - Zero runtime dependencies (Node >= 20).
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const META_MODEL_ALIASES = new Set(["auto", "default", "automatic", "inherit", "none"]);

// Empirically benchmarked priority lists per tool (used only when `--tool <name>` is passed
// and the preferred model is present in the eligible candidate list).
const TOOL_PREFERENCES = {
  kiro: {
    order: ["auto"],
    note: "benchmarked 2/2 strict pass, lowest real credits & latency",
  },
  copilot: {
    order: ["gpt-6.2-sol", "auto", "gpt-6-luna"],
    note: "benchmarked top 3 with 2/2 strict pass on lean-sdd",
  },
};

const HEURISTICS = [
  [/flash[_ -]?lite|\bnano\b/i, 1, 1.0, "economy-lite"],
  [/\bhaiku\b|\bmini\b|\bhydrogen\b|\bhelium\b|\bflash\b|\bsmall\b/i, 1, 1.5, "fast-economy"],
  [/\bcarbon\b|\bopus\b|\bo1\b|\bo3\b|\bpro\b|\borchestrator\b|\bfrontier\b|\bultra\b/i, 3, 10.0, "frontier"],
  [/^(auto|default|automatic)$/i, 2, 4.5, "runtime-auto"],
  [/\bneon\b|\bsonnet\b|\bcodex\b|\bo4\b|\bgpt-?5\b|\bgpt-?4o\b|\bmedium\b/i, 2, 4.0, "balanced"],
];

function requiredTierAndEffort(phase, size, escalate) {
  let tier = 2;
  let effort = "medium";
  if (size === "micro" || phase === "learn" || phase === "constitution") {
    tier = 1; effort = "low";
  } else if (phase === "verify") {
    tier = size === "medium" || size === "large" ? 2 : 1;
    effort = tier === 2 ? "medium" : "low";
  } else if (phase === "clarify") {
    tier = size === "large" ? 3 : 2;
    effort = tier === 3 ? "high" : "medium";
  } else if (phase === "specify") {
    tier = size === "large" ? 3 : 2;
    effort = tier === 3 ? "high" : "medium";
  } else {
    tier = size === "large" ? 3 : 2;
    effort = tier === 3 ? "high" : "medium";
  }
  if (escalate) {
    tier = Math.min(3, tier + 1);
    effort = effort === "low" ? "medium" : "high";
  }
  return { reqTier: tier, effort };
}

function classifyModel(modelId, pricingOverrides, runtimeMeta) {
  const lower = modelId.toLowerCase();
  if (pricingOverrides) {
    for (const [pattern, spec] of Object.entries(pricingOverrides)) {
      if (lower === pattern.toLowerCase() || lower.includes(pattern.toLowerCase())) {
        const inRate = Number(spec.input_per_1m ?? 0);
        const outRate = Number(spec.output_per_1m ?? 0);
        const cost = spec.cost_score ?? (inRate || outRate ? inRate + 3 * outRate : 4.0);
        return { model: modelId, tier: Number(spec.tier ?? 2), cost_score: Number(cost), class: "pricing-override" };
      }
    }
  }
  let tier = 2;
  let costScore = 5.0;
  let label = "unknown-default-balanced";
  for (const [re, t, c, l] of HEURISTICS) {
    if (re.test(lower)) {
      tier = t; costScore = c; label = l;
      break;
    }
  }
  // If the runtime reports a real rate multiplier (e.g. Kiro `--list-models --format json`), use it!
  if (runtimeMeta && typeof runtimeMeta.rate_multiplier === "number") {
    costScore = runtimeMeta.rate_multiplier;
    label = `${label}:rate=${runtimeMeta.rate_multiplier}`;
  } else if (/xhigh|extra/i.test(lower)) costScore += 0.9;
  else if (/\bhigh\b/i.test(lower)) costScore += 0.4;
  else if (/\blow\b/i.test(lower)) costScore -= 0.2;
  return { model: modelId, tier, cost_score: Number(Math.max(0.01, costScore).toFixed(3)), class: label };
}

function parseModelList(raw) {
  const s = (raw ?? "").trim();
  if (!s) return { models: [], meta: {} };
  const meta = {};
  const extractEntry = (x) => {
    if (x && typeof x === "object") {
      const id = String(x.model_id ?? x.id ?? x.model_name ?? x.name ?? "").trim();
      if (id) meta[id] = x;
      return id;
    }
    return String(x).trim();
  };
  if (s.startsWith("[") || s.startsWith("{")) {
    try {
      const data = JSON.parse(s);
      if (Array.isArray(data)) {
        return { models: data.map(extractEntry).filter(Boolean), meta };
      }
      for (const k of ["models", "data", "available"]) {
        if (Array.isArray(data?.[k])) {
          return { models: data[k].map(extractEntry).filter(Boolean), meta };
        }
      }
    } catch { /* fallback to delimiter split */ }
  }
  const seen = new Set();
  const out = [];
  for (const tok of s.split(/[\n,]+/)) {
    const clean = tok.trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return { models: out, meta };
}

function discoverModels(args) {
  if (args.models) return { ...parseModelList(args.models), source: "flag:--models" };
  if (args.modelsJson) return { ...parseModelList(fs.readFileSync(args.modelsJson, "utf8")), source: `file:${args.modelsJson}` };
  if (args.probeCmd) {
    const parts = args.probeCmd.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? [];
    const cmd = parts[0];
    const cmdArgs = parts.slice(1).map((p) => p.replace(/^["']|["']$/g, ""));
    if (cmd) {
      const proc = spawnSync(cmd, cmdArgs, { shell: false, encoding: "utf8", timeout: 15000 });
      if (proc.status === 0 && (proc.stdout ?? "").trim()) {
        return { ...parseModelList(proc.stdout), source: `probe:${args.probeCmd}` };
      }
    }
  }
  const envModels = [];
  for (const k of ["LEAN_SDD_MODELS", "ANTHROPIC_MODEL", "OPENAI_MODEL", "GEMINI_MODEL", "MODEL"]) {
    const v = (process.env[k] ?? "").trim();
    if (v) for (const m of parseModelList(v).models) if (!envModels.includes(m)) envModels.push(m);
  }
  return envModels.length ? { models: envModels, meta: {}, source: "env" } : { models: [], meta: {}, source: "none" };
}

function parseArgs(argv) {
  const args = { tool: "", phase: "implement", size: "small", escalate: false, models: "", modelsJson: null, probeCmd: "", pricingFile: null, noAuto: false, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--tool") args.tool = argv[++i].toLowerCase();
    else if (a === "--phase") args.phase = argv[++i];
    else if (a === "--size") args.size = argv[++i];
    else if (a === "--escalate") args.escalate = true;
    else if (a === "--models") args.models = argv[++i];
    else if (a === "--models-json") args.modelsJson = argv[++i];
    else if (a === "--probe-cmd") args.probeCmd = argv[++i];
    else if (a === "--pricing-file") args.pricingFile = argv[++i];
    else if (a === "--no-auto") args.noAuto = true;
    else if (a === "--json") args.json = true;
    else if (a === "-h" || a === "--help") {
      console.log("Usage: select_model.mjs [--tool <name>] --phase <p> --size <s> [--models <list>] [--models-json <f>] [--probe-cmd <c>] [--pricing-file <f>] [--escalate] [--no-auto] [--json]");
      process.exit(0);
    }
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const pricing = args.pricingFile ? JSON.parse(fs.readFileSync(args.pricingFile, "utf8")) : null;
  const { models, meta, source } = discoverModels(args);
  const { reqTier, effort } = requiredTierAndEffort(args.phase, args.size, args.escalate);

  const filteredOut = [];
  const candidateModels = [];
  for (const m of models) {
    if (args.noAuto && META_MODEL_ALIASES.has(m.trim().toLowerCase())) filteredOut.push(m);
    else candidateModels.push(m);
  }

  let result;
  if (!candidateModels.length) {
    result = {
      selected: null,
      mode: "inherit",
      required_tier: reqTier,
      recommended_effort: effort,
      discovery_source: source,
      filtered_out: filteredOut,
      degraded: false,
      reason: filteredOut.length
        ? `Only meta alias(es) [${filteredOut.join(", ")}] exposed; no concrete model to select.`
        : "No runtime model catalog exposed; inherit the current session model.",
      candidates: [],
    };
  } else {
    const scored = candidateModels.map((m) => classifyModel(m, pricing, meta[m]));
    const eligible = scored.filter((c) => c.tier >= reqTier);
    let chosen;
    let degraded = false;
    let reason;
    if (eligible.length) {
      const pref = TOOL_PREFERENCES[args.tool];
      const prefRank = (modelName) => {
        if (!pref) return -1;
        const lower = modelName.trim().toLowerCase();
        if (args.noAuto && META_MODEL_ALIASES.has(lower)) return -1;
        return pref.order.indexOf(lower);
      };
      eligible.sort((a, b) => {
        const ra = prefRank(a.model);
        const rb = prefRank(b.model);
        if (ra !== -1 || rb !== -1) {
          if (ra === -1) return 1;
          if (rb === -1) return -1;
          return ra - rb;
        }
        const aAuto = META_MODEL_ALIASES.has(a.model.trim().toLowerCase()) ? 1 : 0;
        const bAuto = META_MODEL_ALIASES.has(b.model.trim().toLowerCase()) ? 1 : 0;
        return aAuto - bAuto || a.cost_score - b.cost_score || a.tier - b.tier || a.model.localeCompare(b.model);
      });
      chosen = eligible[0];
      const chosenRank = prefRank(chosen.model);
      reason = chosenRank !== -1 && pref
        ? `Preferred #${chosenRank + 1} for ${args.tool} (${pref.note}).`
        : `Cheapest model capable of tier >= ${reqTier} (filtered ${eligible.length}/${scored.length} eligible; class=${chosen.class}, cost_score=${chosen.cost_score}).`;
    } else {
      degraded = true;
      scored.sort((a, b) => b.tier - a.tier || a.cost_score - b.cost_score || a.model.localeCompare(b.model));
      chosen = scored[0];
      reason = `No model met tier >= ${reqTier}; selected highest available tier (${chosen.tier}, class=${chosen.class}).`;
    }
    result = {
      selected: chosen.model,
      mode: "selected",
      selected_tier: chosen.tier,
      required_tier: reqTier,
      recommended_effort: effort,
      discovery_source: source,
      filtered_out: filteredOut,
      degraded,
      reason,
      candidates: scored,
    };
  }

  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
  } else if (result.selected === null) {
    console.log(`[inherit] phase=${args.phase} size=${args.size} effort=${effort} | ${result.reason}`);
  } else {
    console.log(
      `[selected${result.degraded ? " (degraded)" : ""}] ${result.selected} | phase=${args.phase} size=${args.size} ` +
        `tier=${result.selected_tier}>=${reqTier} effort=${effort} | source=${source} | ${result.reason}`
    );
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
