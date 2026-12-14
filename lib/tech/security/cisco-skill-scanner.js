// CiscoSkillScannerAdapter — the only module that knows Cisco AI Defense skill-scanner's CLI and JSON.
// https://github.com/cisco-ai-defense/skill-scanner (Apache-2.0). Runs fully offline with the analyzers used here;
// behaviour verified on skill-scanner 2.3.3 (docs/technology-skills/SECURITY.md §3).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { nowIso } from '../util.js';

export const ID = 'cisco-skill-scanner';
export const TESTED_VERSION = '2.3.3';

// Only these variables reach the scanner. HOME is an empty sandbox (the scanner caches there), and LLM / VirusTotal /
// AI Defense keys are never passed, so the networked analyzers cannot be enabled by the environment.
const PASS_ENV = ['PATH', 'SYSTEMROOT', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'LANG', 'LC_ALL'];

// Never passed: --use-llm, --use-virustotal, --vt-upload-files, --use-aidefense, --use-osv (they send data out).
const SCAN_ARGS = ['--format', 'json', '--compact'];

// Re-ratings applied to the scanner's findings, visible in every report (original severity kept). Verified on 2.3.3:
// COMMAND_INJECTION_JS_CHILD_PROCESS is CRITICAL for any child_process use, including execFile with an argument array
// (the scanner's own remediation), so it blocked every skill with a Node helper script, the bundled medra skills
// included. Re-rated to MEDIUM: under the standard policy a human approves the script instead of an automatic block.
// Override with "severity_overrides" in the scanner config ([] restores the scanner's severities).
export const DEFAULT_OVERRIDES = [
  { rule_id: 'COMMAND_INJECTION_JS_CHILD_PROCESS', severity: 'medium', reason: 'matches any child_process use, including execFile with argument arrays; needs human review, not an automatic block' },
];

const SEVERITY = { CRITICAL: 'critical', HIGH: 'high', MEDIUM: 'medium', LOW: 'low', INFO: 'info' };
export const severityOf = (s) => SEVERITY[String(s ?? '').toUpperCase()] ?? 'unknown';

/** Command vector: config.command may be an argument array (tests), a path or a name (default "skill-scanner"). */
export function commandOf(cfg = {}) {
  if (Array.isArray(cfg.command)) return cfg.command;
  return [cfg.command || 'skill-scanner'];
}

function exec(cmd, args, { env, timeoutMs }) {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'medra-scan-'));
  const childEnv = {};
  for (const k of PASS_ENV) if (env[k] !== undefined) childEnv[k] = env[k];
  Object.assign(childEnv, { HOME: sandbox, USERPROFILE: sandbox, XDG_CACHE_HOME: path.join(sandbox, '.cache'), XDG_CONFIG_HOME: path.join(sandbox, '.config') });
  try {
    const r = spawnSync(cmd[0], [...cmd.slice(1), ...args], {
      cwd: sandbox, env: childEnv, input: '', encoding: 'utf8', timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: 64 << 20, windowsHide: true,
    });
    return { status: r.status, signal: r.signal, error: r.error, stdout: r.stdout ?? '', stderr: r.stderr ?? '', timedOut: r.error?.code === 'ETIMEDOUT' };
  } finally {
    fs.rmSync(sandbox, { recursive: true, force: true });
  }
}

export function createCiscoSkillScanner(cfg = {}, env = process.env) {
  const cmd = commandOf(cfg);
  const timeoutMs = cfg.timeout_ms ?? 180_000;
  const extra = cfg.behavioral === false ? [] : ['--use-behavioral'];
  const overrides = new Map((cfg.severity_overrides ?? DEFAULT_OVERRIDES).map((o) => [o.rule_id, o]));

  function version() {
    const r = exec(cmd, ['--version'], { env, timeoutMs: 60_000 });
    if (r.error) return null;
    return (`${r.stdout}${r.stderr}`.match(/(\d+\.\d+\.\d+)/) ?? [])[1] ?? null;
  }

  function healthy() {
    const v = version();
    if (!v) return { ok: false, reason: `${cmd.join(' ')} not found (install: pipx install cisco-ai-skill-scanner, or uv tool install cisco-ai-skill-scanner)` };
    return { ok: true, version: v };
  }

  /** Scan one staged skill directory (absolute path), offline analyzers only. */
  function scan(stagedDir, { contentHash } = {}) {
    const base = { scanner: ID, scanner_version: null, scanned_at: nowIso(), content_hash: contentHash ?? null, findings: [], raw: null };
    if (!path.isAbsolute(stagedDir)) return { ...base, status: 'scanner_error', reason: 'staged path must be absolute' };
    base.scanner_version = version();
    if (!base.scanner_version) return { ...base, status: 'scanner_unavailable', reason: `${cmd.join(' ')} not found or not runnable` };
    const r = exec(cmd, ['scan', stagedDir, ...SCAN_ARGS, ...extra], { env, timeoutMs });
    base.raw = { exit: r.status, signal: r.signal, stdout: r.stdout.slice(0, 1 << 20), stderr: r.stderr.slice(0, 8192) };
    if (r.timedOut) return { ...base, status: 'scanner_timeout', reason: `no result within ${timeoutMs} ms` };
    if (r.error) return { ...base, status: 'scanner_unavailable', reason: r.error.message };
    if (r.status !== 0) return { ...base, status: 'scanner_error', reason: (r.stderr.trim().split('\n').pop() || `exit ${r.status}`).slice(0, 300) };
    let doc;
    try {
      doc = JSON.parse(r.stdout);
    } catch {
      return { ...base, status: 'scanner_invalid_output', reason: 'output is not JSON' };
    }
    if (!doc || !Array.isArray(doc.findings) || typeof doc.is_safe !== 'boolean') {
      return { ...base, status: 'scanner_invalid_output', reason: 'expected { is_safe, findings: [] }' };
    }
    // A report that calls itself unsafe must carry the findings that make it so.
    if (doc.is_safe === false && doc.findings.length === 0) return { ...base, status: 'scanner_invalid_output', reason: 'is_safe=false without findings' };
    const findings = doc.findings.map((f) => {
      const rule = String(f.rule_id ?? f.category ?? 'unknown');
      const scannerSeverity = severityOf(f.severity);
      const o = overrides.get(rule);
      return {
      source: ID, rule, severity: o ? severityOf(o.severity) : scannerSeverity,
      ...(o && severityOf(o.severity) !== scannerSeverity ? { scanner_severity: scannerSeverity, rerated: o.reason } : {}),
      message: String(f.title ?? f.description ?? f.category ?? '').slice(0, 300) || 'finding',
      file: f.file_path ? String(f.file_path) : undefined, line: Number.isInteger(f.line_number) ? f.line_number : undefined,
      category: f.category ?? undefined,
      };
    });
    return { ...base, status: 'ok', findings };
  }

  return { id: ID, command: cmd, remote: false, version, healthy, scan, transmits: 'runs locally; skill content does not leave this machine' };
}
