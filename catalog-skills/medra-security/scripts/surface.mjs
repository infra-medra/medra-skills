#!/usr/bin/env node
// Deterministic, read-only security surface inventory for medra-security. Zero external dependencies (Node >= 20).
// Reports file paths and categories ONLY; never reads secret-bearing file contents.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const VERSION = '0.9.0';
const SCANNERS = ['npm', 'semgrep', 'gitleaks', 'trivy', 'osv-scanner', 'bandit', 'pip-audit', 'govulncheck', 'cargo-audit'];

class CliError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

function parseArgs(argv) {
  const opts = { base: null, json: false, version: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') opts.json = true;
    else if (a === '--version' || a === '-v' || a === '-V') opts.version = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--base' || a.startsWith('--base=')) {
      const val = a.includes('=') ? a.slice(7) : argv[++i];
      if (!val) throw new CliError(2, '--base needs a git ref');
      opts.base = val;
    } else {
      throw new CliError(2, `unknown option: ${a}`);
    }
  }
  return opts;
}

function git(cwd, args) {
  return spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 << 20 });
}

function gitOk(cwd, args) {
  const r = git(cwd, args);
  return r.status === 0 ? r.stdout.trim() : null;
}

/**
 * Not the project: skills installed for an agent (`.claude/skills`, `.agents/skills`, …) and tool caches. Both are
 * listed as manifests and changed files otherwise. The agents' other files (`settings.local.json`) still count.
 */
const CACHE_DIRS = new Set(['.angular', '.nx', '.next', '.nuxt', '.turbo', '.gradle', '.cache', '__pycache__', '.pytest_cache', '.medra-skills']);
const AGENT_SKILLS = /^\.(claude|agents|kiro|cursor|codex|gemini|copilot|github)\/skills(\/|$)/;
export function isNoise(rel) {
  return AGENT_SKILLS.test(rel) || rel.split('/').some((part) => CACHE_DIRS.has(part));
}

function walkTree(rootDir, dir = '') {
  const abs = dir ? path.join(rootDir, dir) : rootDir;
  let entries;
  try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch { return []; }
  const out = [];
  for (const e of entries) {
    if (e.name === '.git' || e.name === 'node_modules') continue;
    const rel = dir ? `${dir}/${e.name}` : e.name;
    if (isNoise(rel)) continue;
    if (e.isDirectory()) out.push(...walkTree(rootDir, rel));
    else if (e.isFile()) out.push(rel);
  }
  return out.sort();
}

function findOnPath(bin) {
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  const exts = process.platform === 'win32' ? ['', '.exe', '.cmd', '.bat'] : [''];
  for (const d of dirs) {
    for (const ext of exts) {
      const full = path.join(d, `${bin}${ext}`);
      try {
        fs.accessSync(full, fs.constants.X_OK);
        if (fs.statSync(full).isFile()) return true;
      } catch {
        // continue
      }
    }
  }
  return false;
}

function isManifest(rel) {
  const base = path.posix.basename(rel);
  if ([
    'package.json', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb',
    'pyproject.toml', 'Pipfile', 'Pipfile.lock', 'poetry.lock', 'uv.lock',
    'go.mod', 'go.sum', 'Cargo.toml', 'Cargo.lock', 'Gemfile', 'Gemfile.lock',
    'pom.xml', 'build.gradle', 'build.gradle.kts',
  ].includes(base)) return true;
  if (/^requirements.*\.txt$/i.test(base)) return true;
  if (/^Dockerfile(\..*)?$/i.test(base) || /^docker-compose.*\.ya?ml$/i.test(base)) return true;
  if (/^\.github\/workflows\/.+\.ya?ml$/i.test(rel)) return true;
  return false;
}

function secretFileKind(rel) {
  const base = path.posix.basename(rel);
  if (/^\.env(\..+)?$/i.test(base)) {
    if (/\.(example|sample|template)$/i.test(base)) return 'env-template';
    return 'env';
  }
  if (/\.(pem|key|p12|pfx|jks)$/i.test(base)) return 'private-key-or-cert';
  if (/^id_(rsa|ed25519|ecdsa|dsa)$/i.test(base)) return 'ssh-private-key';
  if (/^(credentials|secrets?|service[-_]?account).*\.json$/i.test(base)) return 'credentials-json';
  return null;
}

function isSensitivePath(rel) {
  return /(^|\/|_|-)(auth|session|token|jwt|oauth|oidc|crypto|cipher|hash|secret|password|passwd|perm|rbac|acl|middleware|route|router|controller|handler|sql|query|migration|upload|webhook|cors|csp|docker|workflow)(\/|\.|$|_|-)/i.test(rel);
}

export function scanSurface(cwd, opts = {}) {
  const gitRoot = gitOk(cwd, ['rev-parse', '--show-toplevel']);
  if (opts.base && !gitRoot) throw new CliError(4, '--base requires a git repository');
  const root = gitRoot || path.resolve(cwd);

  let changedFiles = null;
  if (opts.base) {
    if (git(root, ['rev-parse', '--verify', opts.base]).status !== 0) {
      throw new CliError(4, `Unknown git ref: ${opts.base}`);
    }
    const diffOut = gitOk(root, ['diff', '--name-only', opts.base]) ?? '';
    const untracked = gitOk(root, ['ls-files', '--others', '--exclude-standard']) ?? '';
    changedFiles = [...new Set([...diffOut.split('\n'), ...untracked.split('\n')].filter(Boolean))].filter((f) => !isNoise(f)).sort();
  }

  const allFiles = walkTree(root);
  const manifests = allFiles.filter(isManifest);
  const secret_files = [];
  for (const file of allFiles) {
    const kind = secretFileKind(file);
    if (kind) secret_files.push({ file, kind });
  }
  const sensitive_paths = allFiles.filter((f) => isSensitivePath(f) && !secretFileKind(f));
  const changed_sensitive_paths = changedFiles
    ? changedFiles.filter((f) => isSensitivePath(f) || isManifest(f))
    : null;
  const available_scanners = SCANNERS.filter(findOnPath);

  return {
    ok: true,
    root,
    git: !!gitRoot,
    base: opts.base ?? null,
    manifests,
    available_scanners,
    secret_files,
    sensitive_paths,
    ...(changedFiles ? { changed_files: changedFiles, changed_sensitive_paths } : {}),
  };
}

const USAGE = `surface.mjs [--base <ref>] [--json] [--version]`;

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(new URL(import.meta.url))) {
  const jsonMode = process.argv.includes('--json');
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.version) {
      process.stdout.write(jsonMode ? `${JSON.stringify({ ok: true, version: VERSION })}\n` : `${VERSION}\n`);
      process.exit(0);
    }
    if (opts.help) {
      process.stdout.write(`${USAGE}\n`);
      process.exit(0);
    }
    const out = scanSurface(process.cwd(), opts);
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(out)}\n`);
    } else {
      process.stdout.write(`root: ${out.root}\nmanifests: ${out.manifests.length} · scanners: ${out.available_scanners.join(', ') || 'none'}\n`);
      process.stdout.write(`sensitive_paths: ${out.sensitive_paths.length} · secret_files: ${out.secret_files.length}\n`);
    }
  } catch (err) {
    const code = err instanceof CliError ? err.code : 4;
    if (jsonMode) process.stdout.write(`${JSON.stringify({ ok: false, code, error: err.message })}\n`);
    else process.stderr.write(`surface: ${err.message}\n`);
    process.exit(code);
  }
}
