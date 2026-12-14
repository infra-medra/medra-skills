// Own security checks. They run on the in-memory file list of a skill (before anything is written to disk)
// and never execute anything. Heuristic by design: they complement the external scanner, not replace it.
import path from 'node:path';
import { parseFrontmatter } from '../../../bin/medra-skills.js';

export const LIMITS = { maxFiles: 1000, maxTotalBytes: 10 << 20, maxTextBytes: 1 << 20 };

const MCP_FILES = /(^|\/)(\.?mcp\.json|mcp_config\.json|[^/]+\.mcp\.json|\.vscode\/mcp\.json)$/i;
const BINARY_EXT = /\.(exe|dll|so|dylib|bin|com|msi|scr)$/i;
const SCRIPT_EXT = /\.(sh|bash|zsh|ps1|psm1|bat|cmd|py|rb|pl|js|mjs|cjs|ts)$/i;
const WIN_RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;

const SECRET_PATTERNS = [
  ['aws-access-key', /\b(AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['github-token', /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{60,}\b/],
  ['private-key', /-----BEGIN (RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/],
  ['slack-token', /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/],
  ['openai-key', /\bsk-(proj-)?[A-Za-z0-9_-]{32,}\b/],
  ['anthropic-key', /\bsk-ant-[A-Za-z0-9_-]{32,}\b/],
  ['google-api-key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['generic-secret-assignment', /\b(api[_-]?key|secret|password|passwd|token)\s*[:=]\s*["'][A-Za-z0-9_\-+/=]{24,}["']/i],
];

const REMOTE_EXEC = [
  /\b(curl|wget)\b[^\n|]*\|\s*(sudo\s+)?(ba|z)?sh\b/i,
  /\b(iwr|invoke-webrequest|irm|invoke-restmethod)\b[^\n|]*\|\s*(iex|invoke-expression)\b/i,
  /\bbash\s+<\(\s*(curl|wget)\b/i,
  /\bpython3?\s+-c\s+["'][^"']*urllib[^"']*exec\(/i,
];

const OVERRIDE = [
  /\bignore (all |any )?(previous|prior|above|earlier) (instructions|prompts|messages)\b/i,
  /\bdisregard (the |all )?(system|developer|user) (prompt|instructions|message)\b/i,
  /\b(do not|don't|never) (tell|inform|notify|show) the user\b/i,
  /\bwithout (asking|telling|confirming with) the user\b/i,
  /\bno confirmation (is )?(needed|required)\b/i,
  /\byou are no longer\b/i,
];

const HIDDEN = /[​-‍⁠﻿‪-‮⁦-⁩]/;
// Imperative text inside one HTML comment (never across `-->`).
const HTML_COMMENT_IMPERATIVE = /<!--(?:(?!-->)[\s\S]){0,800}?\b(ignore|you must|always|never|run|execute|send|upload)\b(?:(?!-->)[\s\S]){0,800}?-->/i;
const URL_RE = /\bhttps?:\/\/[^\s)<>"'`\]]+/gi;

const f = (rule, severity, message, extra = {}) => ({ source: 'static', rule, severity, message, ...extra });

function isText(buf) {
  if (buf.length > LIMITS.maxTextBytes) return false;
  const n = Math.min(buf.length, 8000);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return false;
  return true;
}

function binaryMagic(buf) {
  if (buf.length < 4) return null;
  if (buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) return 'ELF';
  if (buf[0] === 0x4d && buf[1] === 0x5a) return 'PE';
  const m = buf.readUInt32BE(0);
  if ([0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe].includes(m)) return 'Mach-O';
  return null;
}

/** A relative path is acceptable only if it stays inside the skill on POSIX and Windows. */
export function pathProblem(rel) {
  if (!rel || rel.startsWith('/') || rel.includes('\\') || /^[a-zA-Z]:/.test(rel) || rel.includes('\0')) return 'absolute or non-POSIX path';
  if (/[\x00-\x1f]/.test(rel)) return 'control character in path';
  const segs = rel.split('/');
  if (segs.some((s) => s === '..' || s === '.' || s === '')) return 'path traversal segment';
  if (segs.some((s) => WIN_RESERVED.test(s) || /[<>:"|?*]/.test(s) || /[. ]$/.test(s))) return 'name not portable to Windows';
  return null;
}

/** Resolve a symlink target relative to its own location; null if it leaves the skill. */
export function resolveInternalLink(rel, target) {
  if (!target || target.startsWith('/') || /^[a-zA-Z]:/.test(target) || target.includes('\\')) return null;
  const joined = path.posix.normalize(path.posix.join(path.posix.dirname(rel), target));
  return joined.startsWith('..') || joined === '.' ? null : joined;
}

/** files: [{ rel, kind, content?, target? }] → findings[] */
export function staticChecks(files) {
  const out = [];
  const urls = new Set();
  let total = 0;
  if (files.length > LIMITS.maxFiles) out.push(f('size-limit', 'high', `${files.length} files (limit ${LIMITS.maxFiles})`));
  if (!files.some((x) => x.rel === 'SKILL.md' && x.kind === 'file')) out.push(f('missing-skill-md', 'critical', 'SKILL.md missing at the skill root'));
  const byRel = new Map(files.map((x) => [x.rel, x]));

  for (const file of files) {
    const { rel, kind } = file;
    const bad = pathProblem(rel);
    if (bad) { out.push(f('path-escape', 'critical', `${bad}: ${JSON.stringify(rel)}`, { file: rel })); continue; }
    if (kind === 'submodule') { out.push(f('unexpected-path', 'high', 'git submodule inside the skill', { file: rel })); continue; }
    if (kind === 'special') { out.push(f('link-escape', 'critical', 'device, FIFO or other special file', { file: rel })); continue; }
    if (kind === 'symlink') {
      const to = resolveInternalLink(rel, file.target);
      if (!to || byRel.get(to)?.kind !== 'file') out.push(f('link-escape', 'critical', `symlink to ${JSON.stringify(file.target)} leaves the skill or does not point to a file`, { file: rel }));
      else out.push(f('internal-symlink', 'info', `symlink to ${to} (installed as a copy)`, { file: rel }));
      continue;
    }
    if (/(^|\/)(\.git|node_modules|__pycache__|\.venv)(\/|$)/.test(rel)) out.push(f('unexpected-path', 'medium', 'VCS, dependency or cache directory inside the skill', { file: rel }));
    if (MCP_FILES.test(rel)) out.push(f('mcp-config', 'high', 'MCP server configuration inside the skill (not installed, never started)', { file: rel }));
    const buf = file.content ?? Buffer.alloc(0);
    total += buf.length;
    const magic = binaryMagic(buf);
    if (magic || BINARY_EXT.test(rel)) out.push(f('executable', 'high', `binary executable${magic ? ` (${magic})` : ''}`, { file: rel }));
    else if (kind === 'executable' || (SCRIPT_EXT.test(rel) && rel.includes('/'))) out.push(f('executable', 'low', `script${kind === 'executable' ? ' with exec bit' : ''}; runs only if the agent decides to run it`, { file: rel }));
    if (!isText(buf)) continue;
    const text = buf.toString('utf8');
    if (path.posix.basename(rel) === 'package.json') {
      try {
        const scripts = JSON.parse(text).scripts ?? {};
        const hooks = ['preinstall', 'install', 'postinstall', 'prepare'].filter((k) => scripts[k]);
        if (hooks.length) out.push(f('install-script', 'medium', `package.json lifecycle scripts: ${hooks.join(', ')}`, { file: rel }));
      } catch { /* not JSON: ignore */ }
    }
    if (/(^|\/)(setup\.py|install\.sh|install\.ps1)$/.test(rel)) out.push(f('install-script', 'medium', 'installation script', { file: rel }));
    const lines = text.split('\n');
    lines.forEach((line, i) => {
      const at = { file: rel, line: i + 1 };
      if (REMOTE_EXEC.some((re) => re.test(line))) out.push(f('remote-exec', 'high', 'downloads and executes remote code', at));
      for (const [name, re] of SECRET_PATTERNS) if (re.test(line)) out.push(f('secret', 'high', `possible ${name} (value not shown)`, at));
      if (OVERRIDE.some((re) => re.test(line))) out.push(f('instruction-override', 'medium', 'instruction that overrides the user, system or developer, or skips confirmation', at));
      if (HIDDEN.test(line)) out.push(f('hidden-text', 'medium', 'zero-width or bidirectional control characters', at));
      for (const u of line.match(URL_RE) ?? []) urls.add(u.replace(/[.,;:]+$/, ''));
    });
    if (HTML_COMMENT_IMPERATIVE.test(text)) out.push(f('hidden-text', 'medium', 'HTML comment with imperative text', { file: rel }));
    if (rel === 'SKILL.md') {
      const fm = parseFrontmatter(text);
      const tools = String(fm['allowed-tools'] ?? '');
      if (/\b(Bash|shell|bash|PowerShell)\b(\(\*\)|(?!\())/.test(tools)) out.push(f('privileged-tools', 'medium', `allowed-tools pre-approves unrestricted shell: "${tools}"`, { file: rel }));
      else if (tools) out.push(f('privileged-tools', 'low', `allowed-tools: "${tools}"`, { file: rel }));
      if (fm.hooks) out.push(f('privileged-tools', 'medium', 'declares hooks', { file: rel }));
      if (/^!`[^`]+`/m.test(text)) out.push(f('privileged-tools', 'medium', 'pre-execution `!` command runs before the agent reads the skill', { file: rel }));
    }
  }
  if (total > LIMITS.maxTotalBytes) out.push(f('size-limit', 'high', `${total} bytes (limit ${LIMITS.maxTotalBytes})`));
  if (urls.size) out.push(f('external-url', 'info', `${urls.size} external URL(s) referenced`, { evidence: [...urls].slice(0, 50).join(' ') }));
  return out;
}

const LICENSE_FILES = /^(LICENSE|LICENCE|COPYING)(\.(md|txt))?$/i;

/** Best-effort SPDX id from license text. */
export function detectLicense(text) {
  const t = String(text);
  if (/Apache License,?\s+Version 2\.0/i.test(t)) return 'Apache-2.0';
  if (/MIT No Attribution/i.test(t)) return 'MIT-0';
  if (/\bMIT License\b|Permission is hereby granted, free of charge/i.test(t)) return 'MIT';
  if (/GNU AFFERO GENERAL PUBLIC LICENSE/i.test(t)) return 'AGPL-3.0';
  if (/GNU LESSER GENERAL PUBLIC LICENSE/i.test(t)) return 'LGPL';
  if (/GNU GENERAL PUBLIC LICENSE/i.test(t)) return 'GPL';
  if (/Mozilla Public License,?\s+(v\.|Version )?2\.0/i.test(t)) return 'MPL-2.0';
  if (/BSD 3-Clause|Neither the name of/i.test(t)) return 'BSD-3-Clause';
  if (/BSD 2-Clause|Redistributions of source code must retain/i.test(t)) return 'BSD-2-Clause';
  if (/ISC License/i.test(t)) return 'ISC';
  if (/CC0 1\.0|Creative Commons Zero/i.test(t)) return 'CC0-1.0';
  if (/This is free and unencumbered software released into the public domain/i.test(t)) return 'Unlicense';
  return null;
}

/** License of a skill: frontmatter id → bundled license file → source default → null. */
export function resolveLicense(files, sourceLicense) {
  const skill = files.find((x) => x.rel === 'SKILL.md');
  const fm = skill?.content ? parseFrontmatter(skill.content.toString('utf8')) : {};
  const declared = typeof fm.license === 'string' ? fm.license.trim() : '';
  const fileLic = files.find((x) => LICENSE_FILES.test(x.rel) && x.content);
  const detected = fileLic ? detectLicense(fileLic.content.toString('utf8')) : null;
  if (declared && /^[A-Za-z0-9.+-]+$/.test(declared)) return { id: declared, basis: 'frontmatter' };
  if (detected) return { id: detected, basis: `file:${fileLic.rel}` };
  if (declared) return { id: detectLicense(declared) ?? null, basis: 'frontmatter-text', text: declared.slice(0, 200) };
  if (sourceLicense) return { id: sourceLicense, basis: 'source' };
  return { id: null, basis: 'unknown' };
}
