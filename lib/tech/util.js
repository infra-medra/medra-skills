// Shared helpers for the technology-skills module. Zero dependencies: node:* only.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CliError } from '../../bin/medra-skills.js';

export { CliError };

export const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const CATALOG_DIR = path.join(PKG_ROOT, 'catalog');

/** Exit codes, shared with the bundled-catalog installer, plus 3 = needs approval. */
export const EXIT = { OK: 0, REFUSED: 1, USAGE: 2, NEEDS_APPROVAL: 3, ENV: 4 };

export const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/**
 * Aggregate content hash of a skill: sha256 over the files sorted by POSIX path, each part `<path>\n<bytes>`,
 * parts joined by `\n\0\n`. `files` = [{ rel, content: Buffer }].
 */
export function contentHash(files) {
  const h = crypto.createHash('sha256');
  const sorted = [...files].sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  sorted.forEach((f, i) => {
    if (i) h.update('\n\0\n');
    h.update(`${f.rel}\n`);
    h.update(f.content);
  });
  return `sha256:${h.digest('hex')}`;
}

/** Global state dir (~/.medra-skills), overridable for tests and CI with MEDRA_SKILLS_HOME. */
export function globalHome(env = process.env) {
  return path.resolve(env.MEDRA_SKILLS_HOME || path.join(os.homedir(), '.medra-skills'));
}

/** Project state dir (<project>/.medra-skills). */
export function projectHome(projectRoot) {
  return path.join(path.resolve(projectRoot), '.medra-skills');
}

export function readJson(file, fallback = null) {
  if (!fs.existsSync(file)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    throw new CliError(EXIT.ENV, `${file}: invalid JSON (${e.message})`);
  }
}

/** Write JSON atomically (temp file + rename in the same directory). */
export function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`);
  fs.renameSync(tmp, file);
}

export function appendJsonLine(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify(data)}\n`);
}

/** Recursive file list (regular files and symlinks, not following links), sorted, POSIX-relative. */
export function walkFiles(dir, base = dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walkFiles(full, base));
    else out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out.sort();
}

/** Minimal glob → RegExp: `**` any depth, `*` one segment part, `?` one char. Matches POSIX paths. */
export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      const slash = glob[i + 2] === '/';
      re += slash ? '(?:.*/)?' : '.*';
      i += slash ? 2 : 1;
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else if (c === '{' && glob.indexOf('}', i) > i) {
      const end = glob.indexOf('}', i);
      re += `(?:${glob.slice(i + 1, end).split(',').map((alt) => globToRegExp(alt).source.slice(1, -1)).join('|')})`;
      i = end;
    }
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

/** Valid skill name per the Agent Skills spec (also Kiro / VS Code / Cursor): 1-64, [a-z0-9-], no edge or double hyphen. */
export function isValidSkillName(name) {
  return typeof name === 'string' && /^[a-z0-9](?:[a-z0-9]|-(?!-)){0,62}[a-z0-9]$|^[a-z0-9]$/.test(name);
}

export const nowIso = () => new Date().toISOString();

/** Simple aligned text table for CLI output. */
export function table(rows, headers) {
  const all = [headers, ...rows].map((r) => r.map((c) => String(c ?? '')));
  const widths = headers.map((_, i) => Math.max(...all.map((r) => r[i].length)));
  return all.map((r) => r.map((c, i) => c.padEnd(widths[i])).join('  ').trimEnd()).join('\n');
}
