#!/usr/bin/env node
/**
 * Zero-LLM static review and security quick-scan for changed files or git diff.
 * Defaults to `--fail-on all` (blocks high, medium, and sensitive-path warnings).
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SECURITY_RULES = [
  ["SEC-SECRET", "high", /(api[_-]?key|secret|token|password|passwd|private[_-]?key)\s*[:=]\s*['"][A-Za-z0-9_\-./+=]{12,}['"]/i, "Possible hardcoded secret or credential literal."],
  ["SEC-AWS-KEY", "high", /\bAKIA[0-9A-Z]{16}\b/, "Possible AWS access key ID literal."],
  ["SEC-PIPE-SH", "high", /(curl|wget)\b[^|\n]+\|\s*(sh|bash|zsh)\b/i, "Remote script piped directly into a shell."],
  ["SEC-EXEC", "high", /(?<!\.)\b(eval|exec)\s*\(|\bos\.system\s*\(/, "Dynamic code or shell command execution."],
  ["SEC-SHELL-TRUE", "medium", /shell\s*=\s*True/, "Subprocess called with shell=True; verify inputs are not attacker-controlled."],
  ["SEC-UNSAFE-DESERIALIZE", "high", /\bpickle\.loads?\s*\(/, "Unsafe pickle deserialization."],
  ["SEC-YAML-LOAD", "medium", /\byaml\.load\s*\((?![^)]*SafeLoader)/, "yaml.load without explicit SafeLoader."],
  ["SEC-SQL-CONCAT", "medium", /\.(execute|query)\s*\(\s*(f['"]|['"][^'"]*['"]\s*\+|`[^`]*\$\{)/i, "Possible SQL string interpolation or concatenation; use parameterized queries."],
  ["SEC-JS-EXEC", "high", /\bchild_process\.(exec|execSync)\s*\(|\bexecSync\s*\(/, "Shell command execution via child_process; prefer execFile/spawn with arg array."],
  ["SEC-DOM-XSS", "medium", /\.innerHTML\s*=|dangerouslySetInnerHTML/, "Potential DOM XSS sink; sanitize or escape untrusted HTML."],
];

const SENSITIVE_PATH_PATTERNS = [
  /(^|\/)\.env(\.|$)/,
  /(^|\/)\.github\/workflows\//,
  /(^|\/)migrations?\//,
  /(^|\/)Dockerfile(\.|$)/,
];

const SEVERITY_RANK = { none: 99, all: 0, medium: 1, high: 2 };
const INLINE_IGNORE_RE = /lean-sdd-ignore:\s*([A-Z0-9-]+)\s+(.+)/i;

function loadAllowlist(ignorePath) {
  if (!ignorePath || !fs.existsSync(ignorePath)) return [];
  const raw = JSON.parse(fs.readFileSync(ignorePath, "utf8"));
  if (!Array.isArray(raw)) {
    throw new Error(`Invalid allowlist format in ${ignorePath}: expected JSON array.`);
  }
  // Require non-empty reason (fail-closed: no silent blanket ignores).
  return raw.filter((e) => e && typeof e === "object" && typeof e.rule === "string" && typeof e.file === "string" && String(e.reason ?? "").trim().length > 0);
}

function matchAllowlist(allowlist, rule, fileLabel) {
  const norm = fileLabel.replace(/\\/g, "/");
  return allowlist.find((e) => {
    const target = e.file.replace(/\\/g, "/");
    return (e.rule === "*" || e.rule.toUpperCase() === rule.toUpperCase()) && (norm === target || norm.endsWith(`/${target}`));
  });
}

function inlineIgnoreReason(linesByNum, lineno, rule) {
  for (const checkLine of [linesByNum.get(lineno), linesByNum.get(lineno - 1)]) {
    if (!checkLine) continue;
    const m = checkLine.match(INLINE_IGNORE_RE);
    if (m && (m[1].toUpperCase() === rule.toUpperCase() || m[1] === "*") && m[2].trim().length > 0) {
      return m[2].trim();
    }
  }
  return null;
}

function scanLines(fileLabel, lines) {
  const findings = [];
  const ignored = [];
  const byNum = new Map(lines);
  for (const [lineno, text] of lines) {
    for (const [rule, severity, pattern, message] of SECURITY_RULES) {
      if (pattern.test(text)) {
        let snippet = text.trim().slice(0, 100);
        if (rule === "SEC-SECRET") {
          snippet = snippet.replace(/(['"])[A-Za-z0-9_\-./+=]{12,}\1/, "$1[REDACTED]$1");
        } else if (rule === "SEC-AWS-KEY") {
          snippet = snippet.replace(/\bAKIA[0-9A-Z]{16}\b/g, "AKIA[REDACTED]");
        }
        const entry = { rule, severity, file: fileLabel, line: lineno, message, snippet };
        const reason = inlineIgnoreReason(byNum, lineno, rule);
        if (reason) ignored.push({ ...entry, ignored_by: "inline", reason });
        else findings.push(entry);
      }
    }
  }
  return { findings, ignored };
}

function scanFiles(paths) {
  const scanned = [];
  const missing = [];
  const findings = [];
  const ignored = [];
  let totalLines = 0;
  for (const p of paths) {
    if (!fs.existsSync(p) || !fs.statSync(p).isFile()) {
      missing.push(p);
      continue;
    }
    const content = fs.readFileSync(p, "utf8");
    const split = content.split(/\r?\n/);
    const numbered = split.map((line, i) => [i + 1, line]);
    scanned.push(p);
    totalLines += split.length;
    const res = scanLines(p, numbered);
    findings.push(...res.findings);
    ignored.push(...res.ignored);
  }
  if (missing.length > 0) {
    throw new Error(`File(s) not found: ${missing.join(", ")}`);
  }
  return { files: scanned, findings, ignored, lineCount: totalLines };
}

function scanGitDiff(root) {
  let proc = spawnSync("git", ["diff", "HEAD", "--unified=1"], { cwd: root, encoding: "utf8" });
  if (proc.status !== 0) {
    proc = spawnSync("git", ["diff", "--unified=1"], { cwd: root, encoding: "utf8" });
  }
  if (proc.status !== 0) {
    throw new Error((proc.stderr || "git diff failed").trim());
  }
  const files = [];
  const findings = [];
  const ignored = [];
  let addedLines = 0;
  let currentFile = "";
  let currentLine = 0;
  const fileLines = new Map();
  const fileAdded = new Map();
  for (const raw of (proc.stdout || "").split(/\r?\n/)) {
    if (raw.startsWith("rename from ") || raw.startsWith("rename to ")) {
      const rf = raw.replace(/^rename (from|to) /, "").trim();
      if (rf && !files.includes(rf)) files.push(rf);
    } else if (raw.startsWith("--- a/")) {
      const oldF = raw.slice(6).trim();
      if (oldF && !files.includes(oldF)) files.push(oldF);
    } else if (raw.startsWith("+++ b/")) {
      currentFile = raw.slice(6).trim();
      if (!files.includes(currentFile)) files.push(currentFile);
      if (!fileLines.has(currentFile)) fileLines.set(currentFile, []);
      if (!fileAdded.has(currentFile)) fileAdded.set(currentFile, new Set());
    } else if (raw.startsWith("@@ ")) {
      const m = raw.match(/\+(\d+)/);
      currentLine = m ? Number.parseInt(m[1], 10) : 0;
    } else if (raw.startsWith(" ") && currentFile) {
      // Track context line so previous-line inline ignore comments still apply, without scanning it as added.
      fileLines.get(currentFile).push([currentLine, raw.slice(1)]);
      currentLine += 1;
    } else if (raw.startsWith("+") && !raw.startsWith("+++")) {
      addedLines += 1;
      const target = currentFile || "<diff>";
      if (!fileLines.has(target)) fileLines.set(target, []);
      if (!fileAdded.has(target)) fileAdded.set(target, new Set());
      fileLines.get(target).push([currentLine, raw.slice(1)]);
      fileAdded.get(target).add(currentLine);
      currentLine += 1;
    }
  }
  for (const [f, lines] of fileLines.entries()) {
    const addedNums = fileAdded.get(f) ?? new Set();
    const res = scanLines(f, lines);
    findings.push(...res.findings.filter((x) => addedNums.has(x.line)));
    ignored.push(...res.ignored.filter((x) => addedNums.has(x.line)));
  }
  // Include untracked text files (excluding .sdd/ and common build/dep dirs).
  const untracked = spawnSync("git", ["ls-files", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8" });
  if (untracked.status !== 0) {
    throw new Error((untracked.stderr || "git ls-files failed").trim());
  }
  if (untracked.stdout) {
    for (const rel of untracked.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)) {
      if (rel.startsWith(".sdd/") || /(^|\/)(node_modules|dist|bin|obj|__pycache__)\//.test(rel)) continue;
      if (/\.(png|jpg|jpeg|gif|pdf|zip|gz|wasm|db|bin|ico|woff2?)$/i.test(rel)) continue;
      const full = path.join(root, rel);
      if (!fs.existsSync(full) || !fs.statSync(full).isFile()) continue;
      const content = fs.readFileSync(full, "utf8");
      const split = content.split(/\r?\n/);
      const numbered = split.map((line, i) => [i + 1, line]);
      if (!files.includes(rel)) files.push(rel);
      addedLines += split.length;
      const res = scanLines(rel, numbered);
      findings.push(...res.findings);
      ignored.push(...res.ignored);
    }
  }
  return { files, findings, ignored, lineCount: addedLines };
}

function parseArgs(argv) {
  const args = { root: process.cwd(), files: null, failOn: "all", ignoreFile: null, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--root") args.root = argv[++i];
    else if (a === "--fail-on") args.failOn = argv[++i];
    else if (a === "--ignore-file") args.ignoreFile = argv[++i];
    else if (a === "--json") args.json = true;
    else if (a === "--files") {
      args.files = [];
      while (i + 1 < argv.length && !argv[i + 1].startsWith("--")) args.files.push(argv[++i]);
    } else if (a === "-h" || a === "--help") {
      console.log("Usage: review_diff.mjs [--root <dir>] [--files <f...>] [--ignore-file <json>] [--fail-on all|high|medium|none] [--json]");
      process.exit(0);
    }
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const ignorePath = args.ignoreFile ?? path.join(args.root, ".sdd", "review-ignore.json");
  let allowlist;
  let res;
  let source;
  try {
    allowlist = loadAllowlist(ignorePath);
    if (args.files) {
      res = scanFiles(args.files);
      source = "files";
    } else {
      res = scanGitDiff(args.root);
      source = "git-diff";
    }
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exit(2);
  }

  // Apply auditable allowlist (requires non-empty reason).
  const activeFindings = [];
  const ignored = [...res.ignored];
  for (const f of res.findings) {
    const match = matchAllowlist(allowlist, f.rule, f.file);
    if (match) ignored.push({ ...f, ignored_by: "allowlist", reason: match.reason });
    else activeFindings.push(f);
  }

  const allSensitive = res.files.filter((f) => SENSITIVE_PATH_PATTERNS.some((p) => p.test(f)));
  const sensitiveFiles = [];
  for (const sf of allSensitive) {
    const match = matchAllowlist(allowlist, "SENSITIVE-PATH", sf);
    if (match) ignored.push({ rule: "SENSITIVE-PATH", severity: "warn", file: sf, line: 0, ignored_by: "allowlist", reason: match.reason });
    else sensitiveFiles.push(sf);
  }

  const highCount = activeFindings.filter((f) => f.severity === "high").length;
  const medCount = activeFindings.filter((f) => f.severity === "medium").length;
  const threshold = SEVERITY_RANK[args.failOn] ?? 0;
  let shouldFail = activeFindings.some((f) => SEVERITY_RANK[f.severity] >= threshold);
  if (args.failOn === "all" && sensitiveFiles.length > 0) shouldFail = true;

  const report = {
    source,
    files_scanned: res.files.length,
    lines_scanned: res.lineCount,
    sensitive_files: sensitiveFiles,
    findings: activeFindings,
    ignored,
    summary: { high: highCount, medium: medCount, ignored: ignored.length },
    ok: !shouldFail,
  };

  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(
      `[${report.ok ? "OK" : "FAIL"}] source=${source} | files=${res.files.length} | ` +
        `lines=${res.lineCount} | high=${highCount} | medium=${medCount} | ignored=${ignored.length}`
    );
    for (const ig of ignored) console.log(`  IGNORED [${ig.rule}] ${ig.file}${ig.line ? `:${ig.line}` : ""} (${ig.ignored_by}: ${ig.reason})`);
    for (const sf of sensitiveFiles) console.log(`  WARN [SENSITIVE-PATH]: ${sf}`);
    for (const f of activeFindings) {
      console.log(`  ${f.severity.toUpperCase()} [${f.rule}] ${f.file}:${f.line} — ${f.message}`);
    }
  }
  process.exit(report.ok ? 0 : 1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
