// Skill sources: built-in (catalog/sources.json), global (~/.medra-skills/sources.json) and project
// (.medra-skills/sources.json). The registry lists and reads skills; it never installs anything.
import fs from 'node:fs';
import path from 'node:path';
import { parseFrontmatter } from '../../../bin/medra-skills.js';
import {
  CATALOG_DIR, CliError, EXIT, globToRegExp, globalHome, isValidSkillName, projectHome, readJson, walkFiles, writeJson,
} from '../util.js';
import { assertSafeUrl, fetchCommit, isCommit, listTree, readBlob, resolveRef } from './git.js';

export const TRUST_LEVELS = ['vendor', 'vendor-sample', 'community', 'private', 'index-only'];
const USER_TRUST = new Set(['community', 'private']); // sources added by users can never claim vendor trust
const DEFAULT_GLOBS = ['**/SKILL.md'];

function sourcesFile(scope, { projectRoot, env }) {
  return scope === 'global' ? path.join(globalHome(env), 'sources.json') : path.join(projectHome(projectRoot), 'sources.json');
}

function normalize(def, scope) {
  const s = { ...def, scope };
  if (!s.id || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(s.id)) throw new CliError(EXIT.USAGE, `invalid source id: ${s.id}`);
  if (!['git', 'local', 'index'].includes(s.type)) throw new CliError(EXIT.USAGE, `source ${s.id}: type must be git, local or index`);
  if (s.type === 'git') assertSafeUrl(s.url);
  if (s.type === 'local' && !s.path) throw new CliError(EXIT.USAGE, `source ${s.id}: local sources need a path`);
  s.skill_globs = Array.isArray(s.skill_globs) && s.skill_globs.length ? s.skill_globs : DEFAULT_GLOBS;
  if (scope !== 'builtin') s.trust = USER_TRUST.has(s.trust) ? s.trust : (s.type === 'local' ? 'private' : 'community');
  else if (!TRUST_LEVELS.includes(s.trust)) throw new CliError(EXIT.ENV, `built-in source ${s.id}: unknown trust ${s.trust}`);
  return s;
}

/** All sources, keyed by id. Later scopes may add ids but never redefine an existing one (reported in `conflicts`). */
export function loadSources({ projectRoot = process.cwd(), env = process.env } = {}) {
  const map = new Map();
  const conflicts = [];
  const layers = [
    ['builtin', readJson(path.join(CATALOG_DIR, 'sources.json'), { sources: [] }).sources],
    ['global', readJson(sourcesFile('global', { env }), { sources: [] }).sources],
    ['project', readJson(sourcesFile('project', { projectRoot }), { sources: [] }).sources],
  ];
  for (const [scope, defs] of layers) {
    for (const def of defs ?? []) {
      const s = normalize(def, scope);
      if (s.type === 'local' && scope === 'project') s.path = path.resolve(projectRoot, s.path);
      if (map.has(s.id)) { conflicts.push({ id: s.id, scope, kept: map.get(s.id).scope }); continue; }
      map.set(s.id, s);
    }
  }
  return { sources: map, conflicts };
}

export function getSource(id, ctx) {
  const s = loadSources(ctx).sources.get(id);
  if (!s) throw new CliError(EXIT.USAGE, `unknown source: ${id} (see \`medra-skills tech sources list\`)`);
  return s;
}

export function addSource(def, { scope = 'project', projectRoot = process.cwd(), env = process.env } = {}) {
  const s = normalize(def, scope);
  const existing = loadSources({ projectRoot, env }).sources.get(s.id);
  if (existing) throw new CliError(EXIT.REFUSED, `source ${s.id} already defined (${existing.scope})`);
  const file = sourcesFile(scope, { projectRoot, env });
  const data = readJson(file, { sources: [] });
  const { scope: _drop, ...stored } = s;
  data.sources.push(stored);
  writeJson(file, data);
  return s;
}

export function removeSource(id, { scope = 'project', projectRoot = process.cwd(), env = process.env } = {}) {
  const file = sourcesFile(scope, { projectRoot, env });
  const data = readJson(file, { sources: [] });
  const before = data.sources.length;
  data.sources = data.sources.filter((s) => s.id !== id);
  if (data.sources.length === before) throw new CliError(EXIT.REFUSED, `source ${id} is not defined in the ${scope} sources (built-in sources cannot be removed)`);
  writeJson(file, data);
}

/** Resolve the revision to read: git → commit SHA; local → "local". */
export function resolveRevision(source, ref) {
  if (source.type === 'local') return 'local';
  if (source.type !== 'git') throw new CliError(EXIT.REFUSED, `source ${source.id} is an index and distributes no skills`);
  return resolveRef(source.url, ref || source.default_ref || 'HEAD');
}

function describe(rel, text, extra = {}) {
  const dir = path.posix.dirname(rel);
  const fm = parseFrontmatter(text);
  const folder = dir === '.' ? null : path.posix.basename(dir);
  const name = fm.name ?? folder;
  const problems = [];
  const warnings = [];
  if (!isValidSkillName(name)) problems.push(`name "${name}" is not a valid skill name`);
  // Installed under a folder named after `name`, so the agents that require name == folder accept it.
  if (folder && fm.name && fm.name !== folder) warnings.push(`name "${fm.name}" differs from source folder "${folder}"; installed as ${fm.name}/`);
  const description = typeof fm.description === 'string' ? fm.description : '';
  if (!description) problems.push('description is missing');
  else if (description.length > 1024) problems.push('description is longer than 1024 characters');
  const meta = fm.metadata && typeof fm.metadata === 'object' ? fm.metadata : {};
  return {
    name, path: dir === '.' ? '' : dir, description, license: typeof fm.license === 'string' ? fm.license : null,
    declared_version: fm.version ?? meta.version ?? null, valid: problems.length === 0, problems, warnings, ...extra,
  };
}

/** List the skills a source offers at a revision. Returns { revision, skills: [...] }. */
export function listSourceSkills(source, { env = process.env, ref } = {}) {
  const revision = resolveRevision(source, ref);
  const globs = source.skill_globs.map(globToRegExp);
  const match = (p) => p.endsWith('SKILL.md') && globs.some((g) => g.test(p));
  if (source.type === 'local') {
    if (!fs.existsSync(source.path)) throw new CliError(EXIT.ENV, `source ${source.id}: ${source.path} does not exist`);
    const skills = walkFiles(source.path).filter(match)
      .map((rel) => describe(rel, fs.readFileSync(path.join(source.path, rel), 'utf8')));
    return { revision, skills };
  }
  const repo = fetchCommit(globalHome(env), source.url, revision, isCommit(ref) ? undefined : (ref || source.default_ref));
  const skills = listTree(repo, revision).filter((e) => e.type === 'blob' && e.mode !== '120000' && match(e.path))
    .map((e) => describe(e.path, readBlob(repo, e.oid).toString('utf8')));
  return { revision, skills };
}

/**
 * Files of one skill folder at a revision: [{ rel, mode, kind, content|target }].
 * kind: file | executable | symlink | submodule | special. Nothing is written to disk.
 */
export function readSkillFiles(source, revision, skillPath, { env = process.env } = {}) {
  if (source.type === 'local') {
    const root = path.join(source.path, skillPath);
    return walkFiles(root).map((rel) => {
      const full = path.join(root, rel);
      const st = fs.lstatSync(full);
      if (st.isSymbolicLink()) return { rel, mode: '120000', kind: 'symlink', target: fs.readlinkSync(full) };
      if (!st.isFile()) return { rel, mode: 'special', kind: 'special' };
      const exec = (st.mode & 0o111) !== 0;
      return { rel, mode: exec ? '100755' : '100644', kind: exec ? 'executable' : 'file', content: fs.readFileSync(full) };
    });
  }
  const repo = fetchCommit(globalHome(env), source.url, revision);
  const prefix = skillPath ? `${skillPath}/` : '';
  return listTree(repo, revision, skillPath || undefined)
    .filter((e) => e.path.startsWith(prefix))
    .map((e) => {
      const rel = e.path.slice(prefix.length);
      if (e.type === 'commit') return { rel, mode: e.mode, kind: 'submodule' };
      const content = readBlob(repo, e.oid);
      if (e.mode === '120000') return { rel, mode: e.mode, kind: 'symlink', target: content.toString('utf8') };
      return { rel, mode: e.mode, kind: e.mode === '100755' ? 'executable' : 'file', content };
    });
}
