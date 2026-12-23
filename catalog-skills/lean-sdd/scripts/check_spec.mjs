#!/usr/bin/env node
/**
 * Validate Lean SDD spec files for structure, acceptance criteria, proportional
 * token budgets, `security: relevant` gating, and optional archiving of done specs.
 * Zero runtime dependencies (Node >= 20).
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REQUIRED_SECTIONS = ["goal", "acceptance criteria", "non-goals"];
const FULL_SPEC_SECTIONS = ["edge cases & constraints", "decisions", "verification"];
const VALID_STATUSES = new Set(["draft", "clarified", "implementing", "done", "partial"]);
const VALID_SIZES = new Set(["small", "medium", "large"]);
const VALID_READINESS = new Set(["ready", "needs-clarification", "needs-split"]);
const VALID_SECURITY = new Set(["none", "relevant"]);
const ATS_RE = /^S([012])\s+C([012])\s+X([012])\s+A([012])\s+V([012])\s+R([012])(?:\s*\|\s*(.*))?$/i;

export function parseAts(raw) {
  if (!raw) return null;
  const m = String(raw).trim().match(ATS_RE);
  if (!m) return null;
  const scores = {
    S: Number(m[1]),
    C: Number(m[2]),
    X: Number(m[3]),
    A: Number(m[4]),
    V: Number(m[5]),
    R: Number(m[6]),
  };
  const sum = scores.S + scores.C + scores.X + scores.A + scores.V + scores.R;
  const max = Math.max(scores.S, scores.C, scores.X, scores.A, scores.V, scores.R);
  return { scores, sum, max, rationale: (m[7] ?? "").trim() };
}
const SECURITY_TERM_RE = /\b(security|auth|authz|authn|token|secret|password|passwd|permission|rbac|sql|xss|csrf|ssrf|injection|encrypt\w*|hash\w*|hmac|rate[- ]?limit\w*|sanitiz\w*|escap\w*|traversal|unsafe|credential\w*|untrusted|tenant)\b/i;
// Literal placeholders of references/spec-template.md; anything else in <...> (generics, HTML) is legitimate.
const PLACEHOLDER_RE = /<(?:Title|context|action|observable result|expected behavior|if any|resolved question or assumption)>/g;
const BDD_RE = /\bgiven\b.*\bwhen\b.*\bthen\b/i;
const DEFAULT_BUDGET_LINES = 200;
const DEFAULT_BUDGET_TOKENS_BY_SIZE = { small: 600, medium: 900, large: 1500 };
const DEFAULT_BUDGET_TOKENS = 1500;

export function estimateTokens(text) {
  if (!text) return 0;
  const chunks = text.match(/[A-Za-z0-9_]+|[^\sA-Za-z0-9_]|\n/g) ?? [];
  let total = 0;
  for (const chunk of chunks) {
    if (chunk === "\n") total += 0.5;
    else if (chunk.length <= 4) total += 1;
    else total += Math.ceil(chunk.length / 4);
  }
  const charFloor = text.length / 4.2;
  return Math.round(Math.max(total * 0.9, charFloor));
}

export function parseFrontmatter(text) {
  const match = text.match(/^---\s*\r?\n([\s\S]*?)\r?\n---\s*\r?\n/);
  if (!match) return {};
  const meta = {};
  for (const rawLine of match[1].split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes(":")) continue;
    const idx = trimmed.indexOf(":");
    const key = trimmed.slice(0, idx).trim().toLowerCase();
    let val = trimmed.slice(idx + 1).trim();
    // Strip inline comments only outside quotes (preceded by whitespace).
    if (!(val.startsWith('"') && val.includes('"', 1)) && !(val.startsWith("'") && val.includes("'", 1))) {
      val = val.replace(/\s+#.*$/, "").trim();
    } else if (val.startsWith('"')) {
      const endQ = val.indexOf('"', 1);
      val = endQ !== -1 ? val.slice(1, endQ) : val;
    } else if (val.startsWith("'")) {
      const endQ = val.indexOf("'", 1);
      val = endQ !== -1 ? val.slice(1, endQ) : val;
    }
    meta[key] = val;
  }
  return meta;
}

export function checkSpecFile(filePath) {
  const text = fs.readFileSync(filePath, "utf8");
  const lines = text.split(/\r?\n/);
  // Match Python splitlines() behavior for trailing newline.
  const lineCount = text.endsWith("\n") ? lines.length - 1 : lines.length;
  const tokenCount = estimateTokens(text);
  const meta = parseFrontmatter(text);

  const rawBudgetLines = meta.budget_lines;
  const budgetLines = rawBudgetLines !== undefined ? Number(rawBudgetLines) : DEFAULT_BUDGET_LINES;
  const status = meta.status ?? "";
  const size = (meta.size ?? "").toLowerCase();
  const readiness = (meta.readiness ?? "").toLowerCase();
  const rawAts = meta.ats;
  const ats = rawAts !== undefined ? parseAts(rawAts) : null;
  const security = (meta.security ?? "none").toLowerCase();
  const defaultTokBudget = DEFAULT_BUDGET_TOKENS_BY_SIZE[size] ?? DEFAULT_BUDGET_TOKENS;
  const rawBudgetTokens = meta.budget_tokens;
  const budgetTokens = rawBudgetTokens !== undefined ? Number(rawBudgetTokens) : defaultTokBudget;

  const headings = new Set();
  for (const m of text.matchAll(/^#{1,3}\s+(.+)$/gm)) {
    headings.add(m[1].trim().toLowerCase());
  }
  const acSectionMatch = text.match(/^#{1,3}\s+Acceptance Criteria\b[^\n]*\r?\n([\s\S]*?)(?=^#{1,3}\s+|(?![\s\S]))/im);
  const acSection = acSectionMatch ? acSectionMatch[1] : "";
  const acMatches = [...acSection.matchAll(/^\s*[-*]\s*\[([ xX])\]\s*\*\*(AC-\d+):/gm)];
  const acDone = acMatches.filter((m) => m[1].toLowerCase() === "x").length;
  const acSeen = new Set();
  const acDupes = new Set();
  for (const m of acMatches) {
    if (acSeen.has(m[2])) acDupes.add(m[2]);
    acSeen.add(m[2]);
  }

  const errors = [];
  const warnings = [];

  if (Object.keys(meta).length === 0) {
    warnings.push("Missing YAML frontmatter.");
  } else if (status && !VALID_STATUSES.has(status)) {
    errors.push(`Invalid status '${status}'. Expected one of: ${[...VALID_STATUSES].sort().join(", ")}`);
  } else if (!status) {
    warnings.push("Missing frontmatter 'status'.");
  }

  if (size && !VALID_SIZES.has(size)) {
    errors.push(`Invalid size '${size}'. Expected one of: ${[...VALID_SIZES].sort().join(", ")}`);
  }
  if (!size) {
    errors.push("Missing frontmatter 'size' (small | medium | large).");
  } else if (size === "small" && security === "relevant") {
    errors.push("security: relevant requires size 'medium' or 'large' (full spec), not 'small'.");
  }
  if (rawAts !== undefined && !ats) {
    errors.push(`Invalid ats '${rawAts}'. Expected format: 'S0 C0 X0 A0 V0 R0 | optional rationale' (values 0-2).`);
  } else if (ats && size && VALID_SIZES.has(size)) {
    // A=2 stops counting as a blocker once the question is resolved (readiness: ready).
    const { A, ...rest } = ats.scores;
    const has2 = Math.max(...Object.values(rest)) === 2 || (A === 2 && readiness !== "ready");
    const impliedRank = ats.sum >= 8 || ats.scores.S === 2 ? 3 : ats.sum >= 4 || has2 ? 2 : 1;
    const sizeRank = size === "large" ? 3 : size === "medium" ? 2 : 1;
    if (impliedRank > sizeRank) {
      const implied = impliedRank === 3 ? "large" : "medium";
      warnings.push(`ATS (${ats.sum}/12) suggests at least '${implied}', but size is '${size}'.`);
    }
  }
  if (readiness && !VALID_READINESS.has(readiness)) {
    errors.push(`Invalid readiness '${readiness}'. Expected one of: ${[...VALID_READINESS].sort().join(", ")}`);
  } else if (readiness && readiness !== "ready" && status === "done") {
    errors.push(`Status is 'done' while readiness is '${readiness}'.`);
  } else if (readiness && readiness !== "ready" && status === "implementing") {
    warnings.push(`Status is 'implementing' while readiness is '${readiness}'.`);
  }
  for (const sec of REQUIRED_SECTIONS) {
    if (!headings.has(sec)) {
      const title = sec.replace(/\b\w/g, (c) => c.toUpperCase());
      errors.push(`Missing required section: '## ${title}'`);
    }
  }
  if (size === "medium" || size === "large") {
    for (const sec of FULL_SPEC_SECTIONS) {
      if (!headings.has(sec)) {
        const title = sec.replace(/\b\w/g, (c) => c.toUpperCase());
        errors.push(`Missing required section for ${size} spec: '## ${title}'`);
      }
    }
  }

  if (acMatches.length === 0) {
    errors.push("No numbered acceptance criteria found (expected '- [ ] **AC-1:** ...').");
  }
  if (acDupes.size > 0) {
    errors.push(`Duplicate acceptance criteria ID(s): ${[...acDupes].sort().join(", ")}.`);
  }
  if ((size === "medium" || size === "large" || security === "relevant") && acMatches.length > 0) {
    const notBdd = acSection
      .split(/\r?\n/)
      .map((line) => ({ line, id: line.match(/^\s*[-*]\s*\[[ xX]\]\s*\*\*(AC-\d+):/)?.[1] }))
      .filter(({ line, id }) => id && !BDD_RE.test(line))
      .map(({ id }) => id);
    if (notBdd.length > 0) {
      errors.push(`Full/security specs require every AC to be a 1-line BDD criterion (Given ..., when ..., then ...): ${notBdd.join(", ")}.`);
    }
  }
  const placeholders = [...new Set(text.match(PLACEHOLDER_RE) ?? [])];
  if (placeholders.length > 0) {
    errors.push(`Unfilled template placeholder(s): ${placeholders.join(", ")}.`);
  }
  if (!Number.isInteger(budgetLines) || budgetLines <= 0) {
    errors.push(`Invalid budget_lines '${rawBudgetLines}'. Expected a positive integer.`);
  } else if (lineCount > budgetLines) {
    warnings.push(`Doc line limit exceeded (operational warning): ${lineCount} > ${budgetLines}.`);
  }
  if (!Number.isInteger(budgetTokens) || budgetTokens <= 0) {
    errors.push(`Invalid budget_tokens '${rawBudgetTokens}'. Expected a positive integer.`);
  } else if (tokenCount > budgetTokens) {
    warnings.push(`Doc token limit exceeded (operational warning): ${tokenCount} > ${budgetTokens}.`);
  }
  if (status === "done" && acMatches.length > 0 && acDone < acMatches.length) {
    errors.push(`Status is 'done' but only ${acDone}/${acMatches.length} acceptance criteria are checked.`);
  }
  if (!VALID_SECURITY.has(security)) {
    errors.push(`Invalid security value '${security}'. Expected one of: none, relevant`);
  } else if (security === "relevant") {
    const body = text
      .replace(/^---\s*\r?\n[\s\S]*?\r?\n---\s*\r?\n/, "")
      .replace(/^#{1,3}\s+Non-Goals\b[\s\S]*?(?=^#{1,3}\s+|(?![\s\S]))/gim, "");
    if (!SECURITY_TERM_RE.test(body)) {
      errors.push("security: relevant requires at least one security AC or constraint outside Non-Goals.");
    }
  }

  return {
    file: filePath,
    status: status || "unknown",
    ...(size ? { size } : {}),
    ...(readiness ? { readiness } : {}),
    ...(ats ? { ats } : {}),
    security,
    lines: lineCount,
    budget_lines: budgetLines,
    estimated_tokens: tokenCount,
    budget_tokens: budgetTokens,
    acceptance_criteria: { total: acMatches.length, done: acDone },
    errors,
    warnings,
    ok: errors.length === 0,
  };
}

function collectPaths(targets) {
  const out = [];
  for (const raw of targets) {
    if (!fs.existsSync(raw)) {
      console.error(`ERROR: path not found: ${raw}`);
      process.exit(2);
    }
    const stat = fs.statSync(raw);
    if (stat.isDirectory()) {
      for (const entry of fs.readdirSync(raw).sort()) {
        if (entry.endsWith(".md")) out.push(path.join(raw, entry));
      }
    } else if (stat.isFile()) {
      out.push(raw);
    }
  }
  return out;
}

function parseArgs(argv) {
  const args = { paths: [], json: false, archive: false, archiveDir: null, dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--json") args.json = true;
    else if (a === "--archive") args.archive = true;
    else if (a === "--dry-run") args.dryRun = true;
    else if (a === "--archive-dir") args.archiveDir = argv[++i];
    else if (a === "-h" || a === "--help") {
      console.log("Usage: check_spec.mjs [paths...] [--json] [--archive] [--archive-dir <dir>] [--dry-run]");
      process.exit(0);
    } else {
      args.paths.push(a);
    }
  }
  if (args.paths.length === 0) args.paths.push(".sdd/specs");
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const files = collectPaths(args.paths);
  if (files.length === 0) {
    console.error("No spec files found.");
    process.exit(1);
  }
  const results = files.map((f) => checkSpecFile(f));
  const allOk = results.every((r) => r.ok);
  const archived = [];

  if (args.archive) {
    const today = new Date().toISOString().slice(0, 10);
    for (const r of results) {
      if (!r.ok || r.status !== "done") continue;
      const targetDir = args.archiveDir ?? path.join(path.dirname(path.dirname(r.file)), "archive");
      const dest = path.join(targetDir, `${today}-${path.basename(r.file)}`);
      if (!args.dryRun) {
        fs.mkdirSync(targetDir, { recursive: true });
        fs.renameSync(r.file, dest);
      }
      archived.push({ from: r.file, to: dest });
      r.archived_to = dest;
    }
  }

  if (args.json) {
    const payload = { ok: allOk, specs: results };
    if (args.archive) {
      payload.archived = archived;
      payload.dry_run = args.dryRun;
    }
    console.log(JSON.stringify(payload, null, 2));
  } else {
    for (const r of results) {
      const badge = r.ok ? "OK" : "FAIL";
      const ac = r.acceptance_criteria;
      console.log(
        `[${badge}] ${r.file} | status=${r.status} | lines=${r.lines}/${r.budget_lines} | ` +
          `est_tokens=${r.estimated_tokens}/${r.budget_tokens} | AC=${ac.done}/${ac.total}`
      );
      if (r.archived_to) {
        console.log(`  ${args.dryRun ? "DRY-RUN ARCHIVE" : "ARCHIVED"}: -> ${r.archived_to}`);
      }
      for (const err of r.errors) console.log(`  ERROR: ${err}`);
      for (const warn of r.warnings) console.log(`  WARN:  ${warn}`);
    }
  }
  process.exit(allOk ? 0 : 1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
