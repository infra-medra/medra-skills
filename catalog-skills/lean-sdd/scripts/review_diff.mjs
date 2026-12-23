#!/usr/bin/env node
/**
 * Zero-LLM static review and security quick-scan for changed files or git diff.
 * Defaults to `--fail-on all` (blocks high, medium, and sensitive-path warnings).
 * Exit: 0 clean, 1 findings, 2 error or nothing to scan (never reported as OK).
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// SQL built from strings, passed inline or assigned first. Statements must open the literal, so prose and
// tagged templates (sql`...`, which parameterize) do not match.
const SQL_START = String.raw`(?:(?:SELECT|select)\s(?:(?!\1).)*\s(?:FROM|from)|(?:INSERT|insert)\s+(?:INTO|into)|(?:UPDATE|update)\s(?:(?!\1).)*\s(?:SET|set)|(?:DELETE|delete)\s+(?:FROM|from))\s`;
const SQL_CONCAT_RE = {
  patterns: [
    /\.(execute|query)\s*\(\s*(f['"]|['"][^'"]*['"]\s*\+|`[^`]*\$\{)/i,
    new RegExp(String.raw`(["'])\s*${SQL_START}(?:(?!\1).)*\1\s*(?:\+|%\s*[\w(]|\.format\s*\()`),
    new RegExp(String.raw`(?:\b[fF]|\$@?|@\$)(["'])["']{0,2}\s*${SQL_START}(?:(?!\1).)*\{`),
    new RegExp(String.raw`(?<!\w)(${"`"})\s*${SQL_START}(?:(?!\1).)*\$\{`),
  ],
  test(text) {
    return this.patterns.some((p) => p.test(text));
  },
};
const TEST_PATH_RE = /(^|\/)(tests?|specs?|__tests__)\/.*\.\w+$|(^|\/)test_[^/]*\.py$|[._-](test|spec)\.\w+$|Tests?\.(cs|java|kt|swift|php)$/;

const SECURITY_RULES = [
  ["SEC-SECRET", "high", /(api[_-]?key|secret|token|password|passwd|private[_-]?key)\s*[:=]\s*['"][A-Za-z0-9_\-./+=]{12,}['"]/i, "Possible hardcoded secret or credential literal."],
  ["SEC-AWS-KEY", "high", /\bAKIA[0-9A-Z]{16}\b/, "Possible AWS access key ID literal."],
  ["SEC-PIPE-SH", "high", /(curl|wget)\b[^|\n]+\|\s*(sh|bash|zsh)\b/i, "Remote script piped directly into a shell."],
  ["SEC-EXEC", "high", /(?<!\.)\b(eval|exec)\s*\(|\bos\.system\s*\(/, "Dynamic code or shell command execution."],
  ["SEC-SHELL-TRUE", "medium", /shell\s*=\s*True/, "Subprocess called with shell=True; verify inputs are not attacker-controlled."],
  ["SEC-UNSAFE-DESERIALIZE", "high", /\bpickle\.loads?\s*\(/, "Unsafe pickle deserialization."],
  ["SEC-YAML-LOAD", "medium", /\byaml\.load\s*\((?![^)]*SafeLoader)/, "yaml.load without explicit SafeLoader."],
  ["SEC-SQL-CONCAT", "medium", SQL_CONCAT_RE, "Possible SQL string interpolation or concatenation; use parameterized queries."],
  ["SEC-JS-EXEC", "high", /\bchild_process\.(exec|execSync)\s*\(|\bexecSync\s*\(/, "Shell command execution via child_process; prefer execFile/spawn with arg array."],
  ["SEC-DOM-XSS", "medium", /\.innerHTML\s*=|dangerouslySetInnerHTML/, "Potential DOM XSS sink; sanitize or escape untrusted HTML."],
  ["SEC-PRIVATE-KEY", "high", /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/, "Private key committed in source."],
  ["SEC-TLS-VERIFY", "medium", /\bverify\s*=\s*False\b|\brejectUnauthorized\s*:\s*false\b|\bInsecureSkipVerify\s*:\s*true\b|DangerousAcceptAnyServerCertificateValidator/, "TLS certificate verification disabled."],
  ["SEC-PROC-CONCAT", "medium", /\bProcess\.Start\s*\(.*(?:["']\s*\+|\+\s*["']|\$@?")|\bgetRuntime\(\)\.exec\s*\(/, "Process started from a built command string; pass arguments as a list."],
];

const TEST_SKIP_RULE = ["TEST-SKIPPED", "medium", /\b(?:it|test|describe)\.(?:skip|only)\s*\(|\b(?:xit|xdescribe)\s*\(|@(?:pytest\.mark|unittest)\.skip|\bt\.Skip(?:f|Now)?\s*\(|@(?:Disabled|Ignore)\b|\[Ignore\b|\bSkip\s*=\s*"|#\[ignore\b/, "Test skipped or narrowed; it no longer proves its AC."];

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
  const rules = TEST_PATH_RE.test(fileLabel.replace(/\\/g, "/")) ? [...SECURITY_RULES, TEST_SKIP_RULE] : SECURITY_RULES;
  for (const [lineno, text] of lines) {
    for (const [rule, severity, pattern, message] of rules) {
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
  return { files: scanned, findings, ignored, skipped: [], lineCount: totalLines };
}

function git(cwd, args, opts = {}) {
  const proc = spawnSync("git", ["-c", "core.quotepath=off", ...args], { cwd, encoding: "utf8", maxBuffer: 512 * 1024 * 1024, ...opts });
  return { ok: proc.status === 0, out: proc.stdout ?? "", err: (proc.stderr || proc.error?.message || `git ${args[0]} failed`).trim() };
}

function mustGit(cwd, args, opts) {
  const res = git(cwd, args, opts);
  if (!res.ok) throw new Error(res.err);
  return res.out;
}

// Commit the working tree is compared with: the merge-base with `--base`, HEAD, or the empty tree before the first commit.
function resolveBase(top, base) {
  if (base) return mustGit(top, ["merge-base", "--end-of-options", base, "HEAD"]).trim();
  const head = git(top, ["rev-parse", "--verify", "--quiet", "HEAD"]);
  return head.ok ? head.out.trim() : mustGit(top, ["hash-object", "-t", "tree", "--stdin"], { input: "" }).trim();
}

// Added and context lines per file. Hunk sizes, not prefixes, tell content from headers.
function parseDiff(text) {
  const byFile = new Map();
  let current = null;
  let line = 0;
  let oldLeft = 0;
  let newLeft = 0;
  for (const raw of text.split("\n")) {
    if (oldLeft > 0 || newLeft > 0) {
      const body = raw.slice(1).replace(/\r$/, "");
      if (raw.startsWith("-")) oldLeft -= 1;
      else if (raw.startsWith("+")) {
        current?.lines.push([line, body]);
        current?.added.add(line);
        line += 1;
        newLeft -= 1;
      } else if (!raw.startsWith("\\")) {
        // Context keeps previous-line inline ignores working; it is not scanned as added.
        current?.lines.push([line, body]);
        line += 1;
        oldLeft -= 1;
        newLeft -= 1;
      }
      continue;
    }
    if (raw.startsWith("+++ ")) {
      const name = raw.slice(4).replace(/\t$/, "").replace(/^"(.*)"$/, "$1");
      current = null;
      if (name.startsWith("b/")) {
        current = { lines: [], added: new Set() };
        byFile.set(name.slice(2), current);
      }
    } else {
      const m = raw.match(/^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
      if (m) {
        oldLeft = Number(m[1] ?? 1);
        line = Number(m[2]);
        newLeft = Number(m[3] ?? 1);
      }
    }
  }
  return byFile;
}

function scanGitDiff(top, base) {
  const from = resolveBase(top, base);
  const files = new Set();
  const findings = [];
  const ignored = [];
  const skipped = [];
  let addedLines = 0;

  // The name list also covers binary, mode-only, renamed and deleted files, which have no added lines.
  const names = mustGit(top, ["diff", "--name-status", "-M", "-z", from, "--"]).split("\0");
  for (let i = 0; i < names.length - 1; ) {
    const status = names[i++];
    const file = names[i++];
    files.add(file);
    if (/^[RC]/.test(status)) files.add(names[i++]);
    if (status === "D" && TEST_PATH_RE.test(file)) {
      findings.push({ rule: "TEST-DELETED", severity: "medium", file, line: 0, message: "Test file deleted; confirm the behavior is still covered.", snippet: "" });
    }
  }

  // Explicit prefixes: `diff.noprefix` or `diff.mnemonicPrefix` in the user's config must not hide files.
  const diff = mustGit(top, ["diff", "--no-ext-diff", "--no-color", "--src-prefix=a/", "--dst-prefix=b/", "-M", "--unified=1", from, "--"]);
  for (const [file, { lines, added }] of parseDiff(diff)) {
    files.add(file);
    addedLines += added.size;
    const res = scanLines(file, lines);
    findings.push(...res.findings.filter((x) => added.has(x.line)));
    ignored.push(...res.ignored.filter((x) => added.has(x.line)));
  }

  for (const rel of mustGit(top, ["ls-files", "--others", "--exclude-standard", "-z"]).split("\0").filter(Boolean)) {
    if (rel.startsWith(".sdd/")) continue;
    if (/(^|\/)(node_modules|dist|bin|obj|__pycache__)\//.test(rel)) {
      skipped.push(rel);
      continue;
    }
    const full = path.join(top, rel);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) continue;
    files.add(rel);
    if (/\.(png|jpg|jpeg|gif|pdf|zip|gz|wasm|db|bin|ico|woff2?)$/i.test(rel)) continue;
    const split = fs.readFileSync(full, "utf8").split(/\r?\n/);
    addedLines += split.length;
    const res = scanLines(rel, split.map((line, i) => [i + 1, line]));
    findings.push(...res.findings);
    ignored.push(...res.ignored);
  }
  return { files: [...files], findings, ignored, skipped, lineCount: addedLines };
}

function parseArgs(argv) {
  const args = { root: process.cwd(), files: null, base: null, failOn: "all", ignoreFile: null, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (["--root", "--base", "--fail-on", "--ignore-file"].includes(a) && !argv[i + 1]) {
      throw new Error(`${a} needs a value.`);
    }
    if (a === "--root") args.root = argv[++i];
    else if (a === "--base") args.base = argv[++i];
    else if (a === "--fail-on") args.failOn = argv[++i];
    else if (a === "--ignore-file") args.ignoreFile = argv[++i];
    else if (a === "--json") args.json = true;
    else if (a === "--files") {
      args.files = [];
      while (i + 1 < argv.length && !argv[i + 1].startsWith("--")) args.files.push(argv[++i]);
    } else if (a === "-h" || a === "--help") {
      console.log("Usage: review_diff.mjs [--root <dir>] [--base <ref> | --files <f...>] [--ignore-file <json>] [--fail-on all|high|medium|none] [--json]");
      process.exit(0);
    } else {
      throw new Error(`Unknown argument '${a}'.`);
    }
  }
  if (!(args.failOn in SEVERITY_RANK)) throw new Error(`Invalid --fail-on '${args.failOn}'.`);
  if (args.base && args.files) throw new Error("Use --base or --files, not both.");
  return args;
}

function main() {
  let args;
  let allowlist;
  let res;
  let source;
  try {
    args = parseArgs(process.argv.slice(2));
    // Always scan the whole repository, whichever folder the agent stands in.
    const topRes = git(args.root, ["rev-parse", "--show-toplevel"]);
    const top = topRes.ok ? path.resolve(topRes.out.trim()) : args.root;
    const localIgnore = path.join(args.root, ".sdd", "review-ignore.json");
    const ignorePath = args.ignoreFile ?? (fs.existsSync(localIgnore) ? localIgnore : path.join(top, ".sdd", "review-ignore.json"));
    allowlist = loadAllowlist(ignorePath);
    if (args.files) {
      res = scanFiles(args.files);
      source = "files";
    } else {
      if (!topRes.ok) throw new Error(topRes.err);
      res = scanGitDiff(top, args.base);
      source = args.base ? `git-diff:${args.base}` : "git-diff";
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
  // Specs alone are not a reviewed change: an empty scan is "nothing checked", never OK.
  const empty = !res.files.some((f) => !f.startsWith(".sdd/"));
  if (empty && args.failOn !== "none") shouldFail = true;

  const report = {
    source,
    files_scanned: res.files.length,
    lines_scanned: res.lineCount,
    sensitive_files: sensitiveFiles,
    findings: activeFindings,
    ignored,
    skipped: res.skipped,
    empty,
    summary: { high: highCount, medium: medCount, ignored: ignored.length },
    ok: !shouldFail,
  };

  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(
      `[${empty ? "EMPTY" : report.ok ? "OK" : "FAIL"}] source=${source} | files=${res.files.length} | ` +
        `lines=${res.lineCount} | high=${highCount} | medium=${medCount} | ignored=${ignored.length}`
    );
    if (empty) console.log("  Nothing was scanned. If the change is already committed, pass --base <branch>.");
    if (res.skipped.length) console.log(`  NOT SCANNED: ${res.skipped.length} untracked file(s) in build/dependency folders, e.g. ${res.skipped[0]}`);
    for (const ig of ignored) console.log(`  IGNORED [${ig.rule}] ${ig.file}${ig.line ? `:${ig.line}` : ""} (${ig.ignored_by}: ${ig.reason})`);
    for (const sf of sensitiveFiles) console.log(`  WARN [SENSITIVE-PATH]: ${sf}`);
    for (const f of activeFindings) {
      console.log(`  ${f.severity.toUpperCase()} [${f.rule}] ${f.file}:${f.line} — ${f.message}`);
    }
  }
  process.exit(report.ok ? 0 : empty && activeFindings.length === 0 && sensitiveFiles.length === 0 ? 2 : 1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
