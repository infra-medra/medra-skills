// SnykAgentScanAdapter — the only module that knows Snyk Agent Scan's CLI, exit codes and JSON.
// Behaviour follows what agent-scan 0.7.4 actually does (docs/technology-skills/SECURITY.md §3.5.1), not only its docs:
// exit 0 can carry an error object, `--version` does not exist, no-token runs exit 1 with empty JSON stdout.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { nowIso } from '../util.js';

export const ID = 'snyk-agent-scan';
export const DEFAULT_VERSION = '0.7.4';

// Only these variables reach the scanner process. HOME is replaced by an empty directory so the scanner
// cannot discover the user's agent or MCP configuration.
const PASS_ENV = ['PATH', 'SNYK_TOKEN', 'SNYK_API', 'SNYK_TENANT_ID', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy',
  'SSL_CERT_FILE', 'SSL_CERT_DIR', 'REQUESTS_CA_BUNDLE', 'SYSTEMROOT', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'UV_CACHE_DIR'];

/** Thresholds documented by Snyk for risk scores (0-1000). */
export function severityOf(score) {
  if (typeof score !== 'number' || Number.isNaN(score)) return 'unknown';
  if (score >= 1000) return 'critical';
  if (score >= 600) return 'high';
  if (score >= 300) return 'medium';
  if (score >= 100) return 'low';
  return 'info';
}

/**
 * Command vector: config.command can be an array (tests: [node, mock.js]), "uvx" (→ uvx snyk-agent-scan@<version>),
 * or a binary path/name (default "snyk-agent-scan").
 */
export function commandOf(cfg = {}) {
  const version = cfg.version || DEFAULT_VERSION;
  if (Array.isArray(cfg.command)) return cfg.command;
  if (cfg.command === 'uvx') return ['uvx', `snyk-agent-scan@${version}`];
  return [cfg.command || 'snyk-agent-scan'];
}

function scannerEnv(env, sandboxHome) {
  const out = {};
  for (const k of PASS_ENV) if (env[k] !== undefined) out[k] = env[k];
  out.HOME = sandboxHome;
  out.USERPROFILE = sandboxHome;
  out.XDG_CONFIG_HOME = path.join(sandboxHome, '.config');
  return out;
}

function redact(text, env) {
  let s = String(text ?? '');
  for (const k of ['SNYK_TOKEN']) if (env[k]) s = s.split(env[k]).join('[REDACTED]');
  return s;
}

function exec(cmd, args, { env, timeoutMs }) {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'medra-scan-'));
  try {
    const r = spawnSync(cmd[0], [...cmd.slice(1), ...args], {
      cwd: sandbox, env: scannerEnv(env, sandbox), input: '', encoding: 'utf8', timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: 64 << 20, windowsHide: true,
    });
    return {
      status: r.status, signal: r.signal, error: r.error,
      stdout: redact(r.stdout, env), stderr: redact(r.stderr, env), timedOut: r.error?.code === 'ETIMEDOUT',
    };
  } finally {
    fs.rmSync(sandbox, { recursive: true, force: true });
  }
}

export function createSnykAgentScan(cfg = {}, env = process.env) {
  const cmd = commandOf(cfg);
  const timeoutMs = cfg.timeout_ms ?? 120_000;

  function version() {
    const r = exec(cmd, ['version'], { env, timeoutMs: 30_000 });
    if (r.error && r.error.code === 'ENOENT') return null;
    // `version` exits 1 when no token is configured but still prints the version.
    return (r.stdout.match(/v?(\d+\.\d+\.\d+)/) ?? [])[1] ?? null;
  }

  function healthy() {
    const v = version();
    if (!v) return { ok: false, reason: `${cmd.join(' ')} not found (install the binary from https://github.com/snyk/agent-scan/releases or uv for uvx)` };
    if (!env.SNYK_TOKEN) return { ok: false, version: v, reason: 'SNYK_TOKEN is not set' };
    return { ok: true, version: v };
  }

  /** Scan one staged skill directory (absolute path). Never passes --ci or any flag that starts MCP servers. */
  function scan(stagedDir, { contentHash } = {}) {
    const base = { scanner: ID, scanner_version: null, scanned_at: nowIso(), content_hash: contentHash ?? null, findings: [], raw: null };
    if (!path.isAbsolute(stagedDir)) return { ...base, status: 'scanner_error', reason: 'staged path must be absolute' };
    base.scanner_version = version();
    if (!base.scanner_version) return { ...base, status: 'scanner_unavailable', reason: `${cmd.join(' ')} not found or not runnable` };
    const r = exec(cmd, ['scan', stagedDir, '--json', '--show-analysis-results'], { env, timeoutMs });
    base.raw = { exit: r.status, signal: r.signal, stdout: r.stdout.slice(0, 1 << 20), stderr: r.stderr.slice(0, 8192) };
    if (r.timedOut) return { ...base, status: 'scanner_timeout', reason: `no result within ${timeoutMs} ms` };
    if (r.error) return { ...base, status: 'scanner_unavailable', reason: r.error.message };
    let doc;
    try {
      doc = JSON.parse(r.stdout);
    } catch {
      if (!env.SNYK_TOKEN) return { ...base, status: 'scanner_auth', reason: 'SNYK_TOKEN is not set' };
      const code = r.status ?? -1;
      if (code === 100 || code === 101) return { ...base, status: 'scanner_auth', reason: `exit ${code}: credentials` };
      if (code >= 10 && code <= 49 && code % 10 === 6) return { ...base, status: 'scanner_rate_limited', reason: `exit ${code}: rate limited` };
      if (code >= 10 && code <= 49 && [2, 3].includes(code % 10)) return { ...base, status: 'scanner_auth', reason: `exit ${code}: authorization` };
      return { ...base, status: 'scanner_error', reason: `exit ${code}, output is not JSON` };
    }
    const responses = doc?.scan_path_responses;
    if (!Array.isArray(responses) || !responses.length) return { ...base, status: 'scanner_invalid_output', reason: 'missing scan_path_responses' };
    const findings = [];
    for (const resp of responses) {
      const err = resp?.error;
      if (err && err.is_failure !== false) {
        const text = `${err.message ?? ''} ${err.exception ?? ''}`;
        const status = /\b(401|403)\b|unauthori[sz]ed|forbidden/i.test(text) ? 'scanner_auth'
          : /\b429\b|rate limit|usage limit/i.test(text) ? 'scanner_rate_limited'
            : 'scanner_error';
        return { ...base, status, reason: String(err.message ?? err.category ?? 'scanner reported a failure').slice(0, 300) };
      }
      for (const key of ['skill_risks', 'server_risks']) {
        const list = resp[key] ?? [];
        if (!Array.isArray(list)) return { ...base, status: 'scanner_invalid_output', reason: `${key} is not an array` };
        for (const item of list) {
          const idx = item?.risk_indexes ?? {};
          if (typeof idx !== 'object' || Array.isArray(idx)) return { ...base, status: 'scanner_invalid_output', reason: 'risk_indexes is not an object' };
          for (const [rule, risk] of Object.entries(idx)) {
            findings.push({
              source: ID, rule: key === 'server_risks' ? `server:${rule}` : rule, severity: severityOf(risk?.score), score: risk?.score ?? null,
              message: String(risk?.evidence ?? rule).slice(0, 500), file: Array.isArray(risk?.locations) ? String(risk.locations[0] ?? '') || undefined : undefined,
              evidence: [...(risk?.malicious_urls ?? []), ...(risk?.unverifiable_urls ?? [])].join(' ') || undefined,
            });
          }
        }
      }
    }
    return { ...base, status: 'ok', findings };
  }

  return { id: ID, command: cmd, version, healthy, scan, transmits: 'skill content is sent to Snyk (api.snyk.io) for analysis' };
}
