// Checks on an MCP server definition. Static: nothing is resolved, downloaded or started (docs/mcp/DESIGN.md §6, §7).
import path from 'node:path';
import { CliError, EXIT } from '../tech/util.js';
import { literalPart, refsOf, valuesOf } from './adapters.js';

export const NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const TRANSPORTS = ['stdio', 'http', 'sse'];

// Same detectors as the skill checks (lib/tech/security/static-checks.js), applied to single values.
const SECRET_PATTERNS = [
  ['aws-access-key', /\b(AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['github-token', /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{60,}\b/],
  ['private-key', /-----BEGIN (RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/],
  ['slack-token', /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/],
  ['openai-key', /\bsk-(proj-)?[A-Za-z0-9_-]{32,}\b/],
  ['anthropic-key', /\bsk-ant-[A-Za-z0-9_-]{32,}\b/],
  ['google-api-key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['jwt', /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/],
  ['stripe-key', /\b[sr]k_(live|test)_[A-Za-z0-9]{16,}\b/],
];
const SECRET_KEY = /(token|secret|password|passwd|pwd|api[_-]?key|access[_-]?key|private[_-]?key|credential|auth)/i;
const SECRET_QUERY = /^(token|access_token|api[_-]?key|key|secret|password|auth|sig|signature)$/i;
const TOKENISH = /[A-Za-z0-9_\-+/=.]{12,}/;

/**
 * Literal secrets in a definition (or in an entry read from any agent file). Never returns the value.
 * → [{ where, kind }]
 */
export function findSecrets(def) {
  const out = [];
  for (const v of valuesOf(def)) {
    const s = String(v.value);
    let refs = [];
    try { refs = refsOf(s); } catch { /* foreign syntax, e.g. ${env:X} in a Cursor file: scan as text */ }
    const literal = literalPart(s).replace(/\$\{env:[A-Za-z_][A-Za-z0-9_]*\}/g, '');
    for (const [kind, re] of SECRET_PATTERNS) if (re.test(literal)) out.push({ where: v.where, kind });
    for (const r of refs) if (r.def && (SECRET_PATTERNS.some(([, re]) => re.test(r.def)) || (v.key && SECRET_KEY.test(v.key) && r.def.length >= 8))) out.push({ where: v.where, kind: 'secret-looking default' });
    if (v.key && (SECRET_KEY.test(v.key) || /^(authorization|proxy-authorization|x-api-key|api-key|cookie)$/i.test(v.key))) {
      const rest = literal.replace(/^\s*(bearer|basic|token)\s+/i, '').trim();
      if (rest && TOKENISH.test(rest) && !out.some((o) => o.where === v.where)) out.push({ where: v.where, kind: `literal value in ${v.key}` });
    }
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
      try {
        const u = new URL(s.replace(/\$\{[^}]*\}/g, 'REF'));
        const user = decodeURIComponent(u.username);
        const pass = decodeURIComponent(u.password);
        if ((pass && pass !== 'REF') || (!pass && user && user !== 'REF' && TOKENISH.test(user))) out.push({ where: v.where, kind: 'credentials in URL' });
        for (const [k, val] of u.searchParams) if (SECRET_QUERY.test(k) && val && val !== 'REF') out.push({ where: v.where, kind: `credential in query parameter ${k}` });
      } catch { /* not a URL */ }
    }
  }
  return out.filter((o, i) => out.findIndex((p) => p.where === o.where && p.kind === o.kind) === i);
}

/** Shape validation; throws on a malformed definition. */
export function validateDef(name, def) {
  if (!NAME_RE.test(name)) throw new CliError(EXIT.USAGE, `invalid server name ${JSON.stringify(name)}: 1-64 of A-Z a-z 0-9 _ -`);
  if (!TRANSPORTS.includes(def.transport)) throw new CliError(EXIT.USAGE, `${name}: transport must be ${TRANSPORTS.join(', ')}`);
  if (def.transport === 'stdio') {
    if (!def.command) throw new CliError(EXIT.USAGE, `${name}: a stdio server needs a command (after --)`);
    if (def.url || def.headers) throw new CliError(EXIT.USAGE, `${name}: a stdio server takes no url or headers`);
  } else {
    if (!def.url) throw new CliError(EXIT.USAGE, `${name}: a ${def.transport} server needs --url`);
    if (def.command || def.args) throw new CliError(EXIT.USAGE, `${name}: a remote server takes no command`);
    let u;
    try { u = new URL(def.url.replace(/\$\{[^}]+\}/g, 'x')); } catch { throw new CliError(EXIT.USAGE, `${name}: invalid url ${def.url}`); }
    if (!['http:', 'https:'].includes(u.protocol)) throw new CliError(EXIT.USAGE, `${name}: url must be http(s)`);
  }
  for (const v of valuesOf(def)) refsOf(v.value);
  if (!Array.isArray(def.agents) || !def.agents.length) throw new CliError(EXIT.USAGE, `${name}: no agents`);
}

// ---------------------------------------------------------------------------------------------------------------
// Security findings → policy outcome.

const f = (rule, severity, message) => ({ source: 'mcp-static', rule, severity, message });
const base = (cmd) => path.basename(String(cmd)).toLowerCase().replace(/\.(exe|cmd|bat)$/, '');
const INLINE = {
  sh: ['-c'], bash: ['-c'], zsh: ['-c'], dash: ['-c'], ksh: ['-c'], fish: ['-c'],
  cmd: ['/c', '/k'], powershell: ['-command', '-c', '-encodedcommand', '-e'], pwsh: ['-command', '-c', '-encodedcommand', '-e'],
  node: ['-e', '--eval', '-p', '--print'], deno: ['eval'], bun: ['-e', '--eval'],
  python: ['-c'], python3: ['-c'], ruby: ['-e'], perl: ['-e', '-E'], php: ['-r'],
};
const REMOTE_EXEC = [
  /\b(curl|wget)\b[^|]*\|\s*(sudo\s+)?(ba|z|da)?sh\b/i,
  /\b(iwr|invoke-webrequest|irm|invoke-restmethod)\b[^|]*\|\s*(iex|invoke-expression)\b/i,
  /\bbash\s+<\(\s*(curl|wget)\b/i,
];
const EXACT = /^v?\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;

/** Package launcher in a stdio definition: { tool, index (arg index of the spec), name, version, pinned }. */
export function launcherSpec(def) {
  if (def.transport !== 'stdio') return null;
  const cmd = base(def.command);
  const args = def.args ?? [];
  let tool = null;
  let from = 0;
  if (['npx', 'bunx'].includes(cmd)) tool = 'npm';
  else if (['pnpm', 'yarn'].includes(cmd) && args[0] === 'dlx') { tool = 'npm'; from = 1; }
  else if (cmd === 'npm' && ['exec', 'x'].includes(args[0])) { tool = 'npm'; from = 1; }
  else if (cmd === 'uvx') tool = 'pypi';
  else if (cmd === 'pipx' && args[0] === 'run') { tool = 'pypi'; from = 1; }
  else if (cmd === 'uv' && args[0] === 'tool' && args[1] === 'run') { tool = 'pypi'; from = 2; }
  if (!tool) return null;
  let index = -1;
  for (let i = from; i < args.length; i++) {
    const a = args[i];
    if (a === '--') { index = i + 1 < args.length ? i + 1 : -1; break; }
    if (/^(-p|--package|--from|--spec)$/.test(a)) { index = i + 1; break; }
    if (/^(--package|--from|--spec)=/.test(a)) { index = i; break; }
    if (a.startsWith('-')) continue;
    index = i;
    break;
  }
  if (index < 0 || index >= args.length) return { tool, index: -1, name: null, version: null, pinned: false };
  const raw = args[index].replace(/^--(package|from|spec)=/, '');
  let name = raw;
  let version = null;
  if (tool === 'npm') {
    const at = raw.lastIndexOf('@');
    if (at > 0) { name = raw.slice(0, at); version = raw.slice(at + 1); }
  } else {
    const m = raw.match(/^([A-Za-z0-9._-]+(?:\[[^\]]*\])?)\s*(?:==|@)\s*([^\s,;]+)$/);
    if (m) { name = m[1]; version = m[2]; }
  }
  return { tool, index, name, version, pinned: !!version && EXACT.test(version), raw };
}

function dockerImage(def) {
  if (def.transport !== 'stdio' || !['docker', 'podman'].includes(base(def.command))) return null;
  const args = def.args ?? [];
  const r = args.indexOf('run');
  if (r < 0) return null;
  const takesValue = new Set(['-e', '--env', '-v', '--volume', '-p', '--publish', '--name', '--network', '--mount', '-w', '--workdir', '--entrypoint', '--env-file', '-u', '--user', '--platform', '-l', '--label', '--add-host', '--cpus', '-m', '--memory', '--pull', '--restart', '--hostname', '-h']);
  for (let i = r + 1; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('-')) { if (takesValue.has(a)) i++; continue; }
    return a;
  }
  return null;
}

/** Findings for a definition, in the shape the policy expects: [{ rule, severity, message }]. */
export function findingsOf(name, def, { scope }) {
  const out = [];
  if (def.transport === 'stdio') {
    const cmd = base(def.command);
    const args = (def.args ?? []).map((a) => String(a).toLowerCase());
    if (INLINE[cmd] && args.some((a) => INLINE[cmd].includes(a))) out.push(f('inline-code', 'high', `${cmd} runs inline code (${def.args.find((a) => INLINE[cmd].includes(String(a).toLowerCase()))} …)`));
    const line = [def.command, ...(def.args ?? [])].join(' ');
    if (REMOTE_EXEC.some((re) => re.test(line))) out.push(f('remote-exec', 'critical', 'downloads and runs remote code'));
    const l = launcherSpec(def);
    if (l && !l.pinned) out.push(f('unpinned-package', 'medium', l.name ? `${l.name} is not pinned to an exact version${l.version ? ` (${l.version})` : ''}: each start may run different code` : `${cmd}: package not found in the arguments`));
    const img = dockerImage(def);
    if (img) {
      if (img.includes('@sha256:')) out.push(f('container-image', 'low', `image pinned by digest: ${img}`));
      else out.push(f('container-image', 'medium', `image ${img} is not pinned by digest (@sha256:…)`));
    }
    if (scope === 'global' && /^\.\.?[\\/]/.test(String(def.command))) out.push(f('relative-command', 'medium', `relative command ${def.command} in a global server depends on the directory the agent starts in`));
  } else {
    const u = new URL(def.url.replace(/\$\{[^}]+\}/g, 'x'));
    const loopback = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(u.hostname);
    if (u.protocol === 'http:' && !loopback) out.push(f('plain-http', 'high', `http:// to ${u.hostname}: traffic and credentials are not encrypted`));
    out.push(f('remote-server', 'info', 'remote server: what it does can change at any time without a new version'));
    if (def.transport === 'sse') out.push(f('sse-deprecated', 'low', 'SSE transport is deprecated in favor of Streamable HTTP'));
  }
  return out;
}

const RANK = { allow: 0, approve: 1, block: 2 };

/** Outcome of the findings under a policy (lib/tech/security/policy.js shapes). */
export function decideMcp(policy, findings, approval) {
  let outcome = 'allow';
  const reasons = [];
  for (const x of findings) {
    const o = policy.on[x.severity] ?? 'approve';
    if (o !== 'allow') reasons.push({ outcome: o, why: `${x.severity}: ${x.message}` });
    if (RANK[o] > RANK[outcome]) outcome = o;
  }
  if (outcome === 'approve' && approval) return { outcome: 'allow', basis: 'approval', reasons };
  return { outcome, basis: 'policy', reasons };
}
