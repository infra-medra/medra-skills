#!/usr/bin/env node
/**
 * Self-contained learning memory manager for Lean SDD (zero dependencies, Node >= 20).
 * Uses the `L-NNN [lesson|preference] <title>` Markdown format in `.sdd/learnings.md`.
 * Retired entries move to `.sdd/learnings-archive.md`, so the live file stays small.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { estimateTokens } from "./check_spec.mjs";

const LIVE_SECTIONS = ["Active", "Promoted"];
const SECTIONS = [...LIVE_SECTIONS, "Retired"];
const VALID_TYPES = new Set(["lesson", "preference"]);
const VALID_STAGES = new Set(["constitution", "specify", "clarify", "implement", "verify", "review", "learn"]);
const DEFAULT_MAX_ACTIVE = 15;
const DEFAULT_MAX_TOKENS = 1000;
const DEFAULT_PROMOTE_THRESHOLD = 3;
const DEFAULT_SELECT_MAX = 5;
const STOP_WORDS = new Set(["the", "and", "for", "with", "that", "this", "from", "into", "when", "always", "never", "use", "only"]);

const ENTRY_HEADER_RE = /^###\s+(L-\d{3,})\s+\[(lesson|preference)\]\s+(.+?)\s*$/;
const LABEL_RE = /^\*\*([A-Za-z ]+):\*\*\s*(.*)$/;

const splitCsv = (v) => (v ? v.split(",").map((s) => s.trim()).filter(Boolean) : []);

function detectStore(root, override) {
  return override || path.join(root, ".sdd", "learnings.md");
}

function parseScope(raw) {
  const capabilities = [];
  const paths = [];
  const stages = [];
  if (!raw || raw.trim().toLowerCase() === "all") return { capabilities, paths, stages };
  for (const part of raw.split("·")) {
    const idx = part.indexOf(":");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim().toLowerCase();
    const items = splitCsv(part.slice(idx + 1));
    if (key === "capabilities") capabilities.push(...items);
    else if (key === "paths") paths.push(...items);
    else if (key === "stages") stages.push(...items);
  }
  return { capabilities, paths, stages };
}

function renderScope(e) {
  const parts = [];
  if (e.capabilities.length) parts.push(`capabilities: ${e.capabilities.join(", ")}`);
  if (e.paths.length) parts.push(`paths: ${e.paths.join(", ")}`);
  if (e.stages.length) parts.push(`stages: ${e.stages.join(", ")}`);
  return parts.length ? parts.join(" · ") : "all";
}

function parseLearnings(text) {
  const entries = [];
  let section = null;
  let current = null;
  const flush = () => {
    if (current) {
      entries.push(current);
      current = null;
    }
  };
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("## ")) {
      flush();
      const s = line.slice(3).trim();
      section = SECTIONS.includes(s) ? s : null;
      continue;
    }
    if (line.startsWith("### ") && section) {
      flush();
      const m = line.match(ENTRY_HEADER_RE);
      if (m) {
        current = {
          id: m[1],
          type: m[2],
          title: m[3],
          section,
          statement: "",
          capabilities: [],
          paths: [],
          stages: [],
          evidence: [],
          occurrences: 1,
          last_seen: 1,
          promoted: "",
          retired: "",
        };
      }
      continue;
    }
    if (current) {
      const lm = line.match(LABEL_RE);
      if (!lm) continue;
      const key = lm[1].trim().toLowerCase();
      const val = lm[2].trim();
      if (key === "statement") current.statement = val;
      else if (key === "scope") Object.assign(current, parseScope(val));
      else if (key === "evidence") current.evidence = splitCsv(val);
      else if (key === "occurrences") current.occurrences = /^\d+$/.test(val) ? Number.parseInt(val, 10) : 1;
      else if (key === "last seen") current.last_seen = /^\d+$/.test(val) ? Number.parseInt(val, 10) : 0;
      else if (key === "promoted") current.promoted = val;
      else if (key === "retired") current.retired = val;
    }
  }
  flush();
  return entries;
}

function renderLearnings(entries, title = "Learnings", sections = LIVE_SECTIONS) {
  const out = [`# ${title}`, ""];
  for (const sec of sections) {
    out.push(`## ${sec}`, "");
    const list = entries.filter((e) => e.section === sec).sort((a, b) => a.id.localeCompare(b.id));
    for (const e of list) {
      out.push(
        `### ${e.id} [${e.type}] ${e.title}`,
        "",
        `**Statement:** ${e.statement}`,
        `**Scope:** ${renderScope(e)}`,
        `**Evidence:** ${e.evidence.join(", ")}`,
        `**Occurrences:** ${e.occurrences}`,
        `**Last seen:** ${e.last_seen}`
      );
      if (e.promoted) out.push(`**Promoted:** ${e.promoted}`);
      if (e.retired) out.push(`**Retired:** ${e.retired}`);
      out.push("");
    }
  }
  return out.join("\n").replace(/\n+$/, "") + "\n";
}

const archivePath = (p) => {
  const { dir, name, ext } = path.parse(p);
  return path.join(dir, `${name}-archive${ext}`);
};
const readEntries = (p) => (fs.existsSync(p) ? parseLearnings(fs.readFileSync(p, "utf8")) : []);

/** Live and archived entries together, so ids are never reused. On a repeated id, the live file wins. */
function loadEntries(p) {
  const live = readEntries(p);
  const ids = new Set(live.map((e) => e.id));
  return [...live, ...readEntries(archivePath(p)).filter((e) => !ids.has(e.id))];
}

/** Writes the archive first: an interruption leaves a repeated entry, never a lost one. */
function saveEntries(p, entries) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const retired = entries.filter((e) => e.section === "Retired");
  if (retired.length) fs.writeFileSync(archivePath(p), renderLearnings(retired, "Learnings Archive", ["Retired"]), "utf8");
  fs.writeFileSync(p, renderLearnings(entries), "utf8");
}
const nextId = (entries) => `L-${String(entries.reduce((m, e) => Math.max(m, Number.parseInt(e.id.slice(2), 10)), 0) + 1).padStart(3, "0")}`;
const nextSeq = (entries) => entries.reduce((m, e) => Math.max(m, e.last_seen), 0) + 1;
const findEntry = (entries, id) => {
  const found = entries.find((e) => e.id === id);
  if (!found) throw new Error(`Learning not found: ${id}`);
  return found;
};

const normalizePath = (p) => p.replace(/^\.\//, "").replace(/\/$/, "/*");

/** True when some path matches both patterns (`*` = any text, `/` included; `?` = one character). */
function globsOverlap(a, b) {
  const seen = new Set();
  const walk = (i, j) => {
    if (i === a.length && j === b.length) return true;
    const key = i * (b.length + 1) + j;
    if (seen.has(key)) return false;
    seen.add(key);
    if (a[i] === "*") return walk(i + 1, j) || (j < b.length && walk(i, j + 1));
    if (b[j] === "*") return walk(i, j + 1) || (i < a.length && walk(i + 1, j));
    if (i === a.length || j === b.length) return false;
    return (a[i] === b[j] || a[i] === "?" || b[j] === "?") && walk(i + 1, j + 1);
  };
  return walk(0, 0);
}

function matchesScope(e, caps, paths, stage) {
  if (stage && e.stages.length && !e.stages.includes(stage)) return false;
  if (!e.capabilities.length && !e.paths.length) return true;
  if (caps.some((c) => e.capabilities.includes(c))) return true;
  return e.paths.some((pat) => paths.some((p) => globsOverlap(normalizePath(p), normalizePath(pat))));
}

function similarityTokens(e) {
  const words = `${e.title} ${e.statement}`.toLowerCase().match(/[a-z0-9_]{3,}/g) ?? [];
  return new Set(words.filter((w) => !STOP_WORDS.has(w)));
}

function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const w of a) if (b.has(w)) inter += 1;
  return inter / (a.size + b.size - inter);
}

function scopesCompatible(a, b) {
  if ((!a.paths.length && !b.paths.length) || a.paths.some((p) => b.paths.includes(p))) return true;
  return a.capabilities.some((c) => b.capabilities.includes(c));
}

function autoCompact(entries, maxActive, maxTokens, similarity) {
  const activeBefore = entries.filter((e) => e.section === "Active");
  const tokensBefore = activeBefore.length ? estimateTokens(renderLearnings(activeBefore)) : 0;
  const merged = [];
  const retired = [];

  const sorted = [...activeBefore].sort((a, b) => b.occurrences - a.occurrences || b.last_seen - a.last_seen || a.id.localeCompare(b.id));
  const kept = [];
  for (const cand of sorted) {
    const cTok = similarityTokens(cand);
    const target = kept.find((ex) => scopesCompatible(ex, cand) && jaccard(similarityTokens(ex), cTok) >= similarity);
    if (target) {
      target.occurrences += cand.occurrences;
      target.last_seen = Math.max(target.last_seen, cand.last_seen);
      for (const ev of cand.evidence) if (!target.evidence.includes(ev)) target.evidence.push(ev);
      for (const st of cand.stages) if (!target.stages.includes(st)) target.stages.push(st);
      for (const p of cand.paths) if (!target.paths.includes(p)) target.paths.push(p);
      for (const c of cand.capabilities) if (!target.capabilities.includes(c)) target.capabilities.push(c);
      cand.section = "Retired";
      cand.retired = `merged into ${target.id} (auto-compact)`;
      merged.push({ src: cand.id, into: target.id, occurrences: target.occurrences });
    } else {
      kept.push(cand);
    }
  }

  while (true) {
    const cur = entries.filter((e) => e.section === "Active");
    const curTok = cur.length ? estimateTokens(renderLearnings(cur)) : 0;
    if ((cur.length <= maxActive && curTok <= maxTokens) || !cur.length) break;
    cur.sort((a, b) => a.occurrences - b.occurrences || a.last_seen - b.last_seen || a.id.localeCompare(b.id));
    const victim = cur[0];
    victim.section = "Retired";
    victim.retired = "auto-compacted: over_budget";
    retired.push({ id: victim.id, occurrences: victim.occurrences });
  }

  const activeAfter = entries.filter((e) => e.section === "Active");
  const tokensAfter = activeAfter.length ? estimateTokens(renderLearnings(activeAfter)) : 0;
  return {
    active_before: activeBefore.length,
    active_after: activeAfter.length,
    tokens_before: tokensBefore,
    tokens_after: tokensAfter,
    tokens_saved: Math.max(0, tokensBefore - tokensAfter),
    merged,
    retired,
    over_budget: activeAfter.length > maxActive || tokensAfter > maxTokens,
  };
}

function parseArgs(argv) {
  const args = {
    cmd: argv[0],
    root: process.cwd(),
    file: null,
    json: false,
    type: "lesson",
    title: "",
    statement: "",
    evidence: "",
    capabilities: "",
    paths: "",
    stages: "",
    stage: null,
    max: DEFAULT_SELECT_MAX,
    maxActive: DEFAULT_MAX_ACTIVE,
    maxTokens: DEFAULT_MAX_TOKENS,
    threshold: DEFAULT_PROMOTE_THRESHOLD,
    similarity: 0.55,
    dryRun: false,
    reason: "stale",
    ref: "",
    into: "",
    positional: [],
  };
  for (let i = 1; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--root") args.root = argv[++i];
    else if (a === "--file") args.file = argv[++i];
    else if (a === "--json") args.json = true;
    else if (a === "--dry-run") args.dryRun = true;
    else if (a === "--type") args.type = argv[++i];
    else if (a === "--title") args.title = argv[++i];
    else if (a === "--statement") args.statement = argv[++i];
    else if (a === "--evidence") args.evidence = argv[++i];
    else if (a === "--capabilities") args.capabilities = argv[++i];
    else if (a === "--paths") args.paths = argv[++i];
    else if (a === "--stages") args.stages = argv[++i];
    else if (a === "--stage") args.stage = argv[++i];
    else if (a === "--max") args.max = Number.parseInt(argv[++i], 10);
    else if (a === "--max-active") args.maxActive = Number.parseInt(argv[++i], 10);
    else if (a === "--max-tokens") args.maxTokens = Number.parseInt(argv[++i], 10);
    else if (a === "--threshold") args.threshold = Number.parseInt(argv[++i], 10);
    else if (a === "--similarity") args.similarity = Number.parseFloat(argv[++i]);
    else if (a === "--reason") args.reason = argv[++i];
    else if (a === "--ref") args.ref = argv[++i];
    else if (a === "--into") args.into = argv[++i];
    else args.positional.push(a);
  }
  return args;
}

const emit = (data, asJson, text) => console.log(asJson ? JSON.stringify(data, null, 2) : text);

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.cmd || args.cmd === "-h" || args.cmd === "--help") {
    console.log("Usage: learn.mjs <select|add|bump|merge|retire|promote|candidates|status|compact> [options]");
    process.exit(0);
  }
  const storePath = detectStore(args.root, args.file);
  const entries = loadEntries(storePath);

  if (args.cmd === "select") {
    if (args.stage && !VALID_STAGES.has(args.stage)) {
      console.error(`ERROR: invalid stage '${args.stage}'.`);
      process.exit(1);
    }
    const caps = splitCsv(args.capabilities);
    const paths = splitCsv(args.paths);
    const selected = entries
      .filter((e) => e.section === "Active" && matchesScope(e, caps, paths, args.stage))
      .sort((a, b) => b.occurrences - a.occurrences || b.last_seen - a.last_seen || a.id.localeCompare(b.id))
      .slice(0, args.max);
    emit(
      { file: storePath, count: selected.length, learnings: selected },
      args.json,
      selected.length ? selected.map((e) => `- **${e.id}** [${e.type}] (x${e.occurrences}): ${e.statement}`).join("\n") : "No matching active learnings."
    );
    return;
  }

  if (args.cmd === "status") {
    const active = entries.filter((e) => e.section === "Active");
    const promoted = entries.filter((e) => e.section === "Promoted");
    const retired = entries.filter((e) => e.section === "Retired");
    const estTok = active.length ? estimateTokens(renderLearnings(active)) : 0;
    const overBudget = active.length > args.maxActive || estTok > args.maxTokens;
    emit(
      {
        file: storePath,
        active: active.length,
        promoted: promoted.length,
        retired: retired.length,
        active_estimated_tokens: estTok,
        budget: { max_active: args.maxActive, max_tokens: args.maxTokens },
        over_budget: overBudget,
      },
      args.json,
      `file=${storePath} | active=${active.length}/${args.maxActive} | promoted=${promoted.length} | retired=${retired.length} | active_est_tokens=${estTok}/${args.maxTokens} | over_budget=${overBudget}`
    );
    return;
  }

  if (args.cmd === "candidates") {
    const cands = entries
      .filter((e) => e.section === "Active" && e.occurrences >= args.threshold)
      .sort((a, b) => b.occurrences - a.occurrences || a.id.localeCompare(b.id));
    emit(
      { threshold: args.threshold, candidates: cands },
      args.json,
      cands.length ? cands.map((e) => `- ${e.id} (x${e.occurrences}): ${e.title} — ${e.statement}`).join("\n") : `No promotion candidates (>= ${args.threshold} occurrences).`
    );
    return;
  }

  try {
    if (args.cmd === "add") {
      if (!VALID_TYPES.has(args.type)) throw new Error(`Invalid type '${args.type}'.`);
      if (!args.title || !args.statement || !args.evidence) throw new Error("--title, --statement, and --evidence are required.");
      const entry = {
        id: nextId(entries),
        type: args.type,
        title: args.title.trim(),
        section: "Active",
        statement: args.statement.trim(),
        capabilities: splitCsv(args.capabilities),
        paths: splitCsv(args.paths),
        stages: splitCsv(args.stages),
        evidence: [args.evidence.trim()],
        occurrences: 1,
        last_seen: nextSeq(entries),
        promoted: "",
        retired: "",
      };
      entries.push(entry);
      saveEntries(storePath, entries);
      emit(entry, args.json, `ADDED ${entry.id}: ${entry.title}`);
      return;
    }
    if (args.cmd === "bump") {
      const e = findEntry(entries, args.positional[0]);
      if (e.section !== "Active") throw new Error(`${e.id} is in '${e.section}', not 'Active'.`);
      e.occurrences += 1;
      e.last_seen = nextSeq(entries);
      if (args.evidence && !e.evidence.includes(args.evidence.trim())) e.evidence.push(args.evidence.trim());
      saveEntries(storePath, entries);
      emit(e, args.json, `BUMPED ${e.id} (x${e.occurrences})`);
      return;
    }
    if (args.cmd === "merge") {
      const src = findEntry(entries, args.positional[0]);
      const dst = findEntry(entries, args.into);
      if (src.id === dst.id) throw new Error("Cannot merge a learning into itself.");
      dst.occurrences += src.occurrences;
      dst.last_seen = Math.max(dst.last_seen, src.last_seen);
      for (const ev of src.evidence) if (!dst.evidence.includes(ev)) dst.evidence.push(ev);
      for (const st of src.stages) if (!dst.stages.includes(st)) dst.stages.push(st);
      for (const p of src.paths) if (!dst.paths.includes(p)) dst.paths.push(p);
      for (const c of src.capabilities) if (!dst.capabilities.includes(c)) dst.capabilities.push(c);
      src.section = "Retired";
      src.retired = `merged into ${dst.id}`;
      saveEntries(storePath, entries);
      emit({ merged: src.id, into: dst.id, occurrences: dst.occurrences }, args.json, `MERGED ${src.id} -> ${dst.id} (x${dst.occurrences})`);
      return;
    }
    if (args.cmd === "retire") {
      const e = findEntry(entries, args.positional[0]);
      e.section = "Retired";
      e.retired = args.reason.trim();
      saveEntries(storePath, entries);
      emit(e, args.json, `RETIRED ${e.id}: ${e.retired}`);
      return;
    }
    if (args.cmd === "promote") {
      const e = findEntry(entries, args.positional[0]);
      e.section = "Promoted";
      e.promoted = args.ref.trim();
      saveEntries(storePath, entries);
      emit(e, args.json, `PROMOTED ${e.id} -> ${e.promoted}`);
      return;
    }
    if (args.cmd === "compact") {
      const summary = autoCompact(entries, args.maxActive, args.maxTokens, args.similarity);
      summary.dry_run = args.dryRun;
      if (!args.dryRun && entries.length) saveEntries(storePath, entries);
      emit(
        summary,
        args.json,
        `${args.dryRun ? "DRY-RUN " : ""}COMPACT: active ${summary.active_before}->${summary.active_after} | ` +
          `est_tokens ${summary.tokens_before}->${summary.tokens_after} (saved ${summary.tokens_saved}) | ` +
          `merged=${summary.merged.length} retired=${summary.retired.length}`
      );
      return;
    }
    throw new Error(`Unknown command '${args.cmd}'.`);
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
