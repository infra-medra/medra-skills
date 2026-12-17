// Shared plumbing: errors and exit codes, project root, config, atomic writes, hashing, git.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import YAML from './yaml.js';

export const EXIT = { OK: 0, REFUSED: 1, USAGE: 2, CONFLICT: 3, ENV: 4 };

export class MedraError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.code = code;
    this.findings = extra.findings ?? [{ rule: 'cli', severity: 'error', message }];
    this.extra = extra;
  }
}

export const refused = (findings, message = 'Refused') => new MedraError(EXIT.REFUSED, message, { findings });
export const envError = (message) => new MedraError(EXIT.ENV, message);
export const usageError = (message) => new MedraError(EXIT.USAGE, message);

export function finding(rule, message, { file = null, line = null, ref = null, severity = 'error', remediation = null, data = null } = {}) {
  return { rule, severity, file, line, message, ref, ...(remediation ? { remediation } : {}), ...(data ?? {}) };
}

export const errorsOf = (findings) => findings.filter((f) => f.severity === 'error');

export const DOCS_DIR = 'docs';
export const CONFIG_FILE = 'config-flow.yaml';
/** Absolute path inside the project's documents directory. */
export const docsPath = (root, ...parts) => path.join(root, DOCS_DIR, ...parts);
/** The same path as shown to users and agents, relative to the project root. */
export const docsRel = (...parts) => [DOCS_DIR, ...parts].join('/');
export const configRel = docsRel(CONFIG_FILE);

export const CHANGE_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+){1,7}$/;
export const CAPABILITY_NAME = /^[a-z][a-z0-9-]{1,40}$/;

const MODEL_KEYS = new Set([
  'default',
  'author', 'implementer', 'reviewer', 'security',
  'init', 'propose', 'plan', 'tasks', 'apply', 'verify', 'archive', 'review',
]);
const RUNTIME_KEYS = new Set(['claude', 'antigravity']);

export const DEFAULT_CONFIG = {
  version: 1,
  language: 'en',
  integrations: ['claude'],
  testing: { mode: 'tdd', command: null, checks: [], 'allow-additive-test-edits': false, paths: ['test/**', '**/*.test.*', '**/*_test.*', 'tests/**'] },
  learning: { max_active: 40, promote_after: 3, stale_after: 10, context_max: 10 },
  apply: { inline_max_tasks: 3, granularity: 'batch', batch_max_tasks: 4, batch_scope: 'cross-phase' },
  verify: { diff_exclude: [] },
  models: { default: 'inherit' },
};

/** Nearest ancestor holding docs/config-flow.yaml, or the 1.0 layout (medra/config.yaml): { root, legacy }. */
export function findRoot(start = process.cwd()) {
  let dir = path.resolve(start);
  for (;;) {
    if (fs.existsSync(docsPath(dir, CONFIG_FILE))) return { root: dir, legacy: false };
    if (fs.existsSync(path.join(dir, 'medra', 'config.yaml'))) return { root: dir, legacy: true };
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export function requireRoot() {
  const found = findRoot();
  if (!found) throw envError(`Not a medra project: no ${configRel} found in this directory or its parents. Run \`medra init\`.`);
  return found;
}

export function loadConfig(root) {
  const file = docsPath(root, CONFIG_FILE);
  const raw = YAML.parse(fs.readFileSync(file, 'utf8')) ?? {};
  const rawModels = raw.models && typeof raw.models === 'object' && !Array.isArray(raw.models) ? raw.models : {};
  const models = { ...DEFAULT_CONFIG.models };
  for (const [k, v] of Object.entries(rawModels)) {
    if (MODEL_KEYS.has(k) && typeof v === 'string' && v.trim()) models[k] = v.trim();
    else if (RUNTIME_KEYS.has(k) && v && typeof v === 'object' && !Array.isArray(v)) {
      const rt = {};
      for (const [rk, rv] of Object.entries(v)) {
        if (MODEL_KEYS.has(rk) && typeof rv === 'string' && rv.trim()) rt[rk] = rv.trim();
      }
      models[k] = rt;
    }
  }
  return {
    ...DEFAULT_CONFIG,
    ...raw,
    testing: { ...DEFAULT_CONFIG.testing, ...(raw.testing ?? {}) },
    learning: { ...DEFAULT_CONFIG.learning, ...(raw.learning ?? {}) },
    apply: { ...DEFAULT_CONFIG.apply, ...(raw.apply ?? {}) },
    verify: { ...DEFAULT_CONFIG.verify, ...(raw.verify ?? {}) },
    models,
  };
}

export function configWarnings(root) {
  const raw = YAML.parse(fs.readFileSync(docsPath(root, CONFIG_FILE), 'utf8')) ?? {};
  const known = new Set(Object.keys(DEFAULT_CONFIG));
  const warnings = Object.keys(raw)
    .filter((k) => !known.has(k))
    .map((k) => finding('config.unknown-key', `Unknown config key "${k}"`, { file: configRel, severity: 'warning' }));
  const sel = raw.testing?.selection;
  if (sel !== undefined && !['off', 'dry-run', 'enforce'].includes(sel)) {
    warnings.push(finding('config.testing', 'testing.selection must be off, dry-run or enforce; anything else is read as dry-run', { file: configRel, severity: 'warning' }));
  }
  const exclude = raw.verify?.diff_exclude;
  if (exclude !== undefined && (!Array.isArray(exclude) || exclude.some((p) => typeof p !== 'string' || !/^[^\s:!-]/.test(p.trim())))) {
    warnings.push(finding('config.verify', 'verify.diff_exclude must be a list of glob paths (no leading ":", "!" or "-"); invalid entries are ignored', { file: configRel, severity: 'warning' }));
  }
  if (raw.models !== undefined) {
    if (!raw.models || typeof raw.models !== 'object' || Array.isArray(raw.models)) {
      warnings.push(finding('config.models', 'Invalid models configuration; expected mapping of role/stage to tier', { file: configRel, severity: 'warning' }));
    } else {
      for (const [k, v] of Object.entries(raw.models)) {
        if (RUNTIME_KEYS.has(k)) {
          if (!v || typeof v !== 'object' || Array.isArray(v)) {
            warnings.push(finding('config.models', `Invalid models.${k} configuration; expected mapping of role/stage to tier`, { file: configRel, severity: 'warning' }));
          } else {
            for (const [rk, rv] of Object.entries(v)) {
              if (!MODEL_KEYS.has(rk)) {
                warnings.push(finding('config.models', `Unknown models.${k} key "${rk}"; falling back to inherit`, { file: configRel, severity: 'warning' }));
              } else if (typeof rv !== 'string' || !rv.trim()) {
                warnings.push(finding('config.models', `Invalid model tier for "${k}.${rk}"; falling back to inherit`, { file: configRel, severity: 'warning' }));
              }
            }
          }
        } else if (!MODEL_KEYS.has(k)) {
          warnings.push(finding('config.models', `Unknown models key "${k}"; falling back to inherit`, { file: configRel, severity: 'warning' }));
        } else if (typeof v !== 'string' || !v.trim()) {
          warnings.push(finding('config.models', `Invalid model tier for "${k}"; falling back to inherit`, { file: configRel, severity: 'warning' }));
        }
      }
    }
  }
  return warnings;
}

export const readText = (file) => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
export const readIf = (file) => (fs.existsSync(file) ? readText(file) : null);
export const rel = (root, file) => path.relative(root, file).split(path.sep).join('/');

/**
 * Writes every file to a temporary sibling first and renames only after all writes succeed,
 * so a failure leaves no partial state.
 */
export function writeAtomic(files) {
  const staged = [];
  try {
    for (const [file, content] of files) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.medra-tmp-${process.pid}`;
      fs.writeFileSync(tmp, content);
      staged.push([tmp, file]);
    }
  } catch (err) {
    for (const [tmp] of staged) fs.rmSync(tmp, { force: true });
    throw err;
  }
  for (const [tmp, file] of staged) fs.renameSync(tmp, file);
}

export const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');

// Calendar dates (folder names, evidence lines, ratification) use the local date, so a change
// archived in the evening west of UTC is not stamped with tomorrow. Timestamps (nowIso) stay UTC.
export const today = () => {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
export const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

export function git(root, args) {
  try {
    return execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return null;
  }
}

/** Child process environment for test/check commands, stripped of MEDRA_SUBAGENT. */
export function childEnv() {
  const env = { ...process.env };
  delete env.MEDRA_SUBAGENT;
  return env;
}

export function identity(root, by) {
  return by || git(root, ['config', 'user.name']) || process.env.USER || 'unknown';
}

export const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX', 'XX'];

export const listOpt = (value) => (value ? String(value).split(',').map((s) => s.trim()).filter(Boolean) : []);

/**
 * Resolves a project-relative path inside `root`, rejecting absolute paths, null bytes,
 * `..` traversals, and symlinks pointing outside canonical `root` (M-01).
 */
export function resolveSafePath(root, relPath) {
  if (typeof relPath !== 'string' || !relPath.length) throw usageError('Unsafe empty path');
  if (relPath.includes('\0')) throw usageError(`Unsafe path with null byte: "${relPath}"`);
  if (path.isAbsolute(relPath)) throw usageError(`Unsafe absolute path: "${relPath}"`);
  const realRoot = fs.realpathSync(root);
  const candidate = path.resolve(realRoot, relPath);
  if (candidate !== realRoot && !candidate.startsWith(`${realRoot}${path.sep}`)) {
    throw usageError(`Unsafe path traversal outside project root: "${relPath}"`);
  }
  // Canonicalize the nearest existing ancestor to catch symlink escapes even for new files.
  let probe = candidate;
  const suffix = [];
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    suffix.unshift(path.basename(probe));
    probe = parent;
  }
  const realTarget = path.join(fs.realpathSync(probe), ...suffix);
  if (realTarget !== realRoot && !realTarget.startsWith(`${realRoot}${path.sep}`)) {
    throw usageError(`Unsafe symlink outside project root: "${relPath}"`);
  }
  return realTarget;
}
