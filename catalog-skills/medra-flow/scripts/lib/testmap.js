// Test map: which tests exercise which lines, so a change selects tests, not whole test projects.
//
// A map is built once (CI, nightly, or `medra testmap build`) by running each group of a test
// project — a namespace or a class — under a coverage tool and keeping the source lines that group
// executed. A plan then looks the changed lines up in it. The map is only trusted where it can be:
// a file that is new, not C#, edited since the map was built, or covered by no group sends the whole
// project back to the plan, and an old, partial or unreadable map is ignored with its reason.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { git, childEnv, nowIso } from './core.js';

export const MAP_VERSION = 1;
export const DEFAULT_MAX_AGE_DAYS = 14;

export const mapPath = (root, ws) => path.join(root, '.medra-skills', 'testmap', `${(ws || 'root').replace(/[\\/]+/g, '_')}.json`);

const posix = (p) => p.split(path.sep).join('/');

// ---------------------------------------------------------------- coverage report → lines

/** Line numbers → [[start, end], …]. */
export function toRanges(lines) {
  const sorted = [...new Set(lines)].sort((a, b) => a - b);
  const out = [];
  for (const n of sorted) {
    const last = out[out.length - 1];
    if (last && n === last[1] + 1) last[1] = n; else out.push([n, n]);
  }
  return out;
}

export const inRanges = (ranges, from, to) => ranges.some(([a, b]) => a <= to && b >= from);

/**
 * The lines a Cobertura report shows executed, per file inside `root`: { 'src/a.cs': [[1, 4], …] }.
 * Files outside the repository (packages, SDK) and generated files under obj/ and bin/ are left out.
 */
export function parseCobertura(xml, root) {
  const base = `${posix(path.resolve(root))}/`;
  const lines = new Map();
  for (const m of xml.matchAll(/<class\s[^>]*?filename="([^"]*)"[^>]*>([\s\S]*?)<\/class>/g)) {
    const file = m[1].replace(/\\/g, '/');
    if (!file.startsWith(base)) continue;
    const rel = file.slice(base.length);
    if (/(^|\/)(obj|bin)\//.test(rel)) continue;
    for (const l of m[2].matchAll(/<line\s+number="(\d+)"\s+hits="(\d+)"/g)) {
      if (Number(l[2]) > 0) { if (!lines.has(rel)) lines.set(rel, []); lines.get(rel).push(Number(l[1])); }
    }
  }
  return Object.fromEntries([...lines].map(([f, ls]) => [f, toRanges(ls)]));
}

// ---------------------------------------------------------------- discovery of groups

/** Fully qualified test names from `--list-tests` output → { class → count }. */
export function classesFromList(output) {
  const counts = {};
  for (const line of output.split(/\r?\n/)) {
    const m = /^ {2}(\S.*)$/.exec(line);
    if (!m || /^Discover/.test(m[1])) continue;
    const name = m[1].replace(/\(.*$/, '');
    const dot = name.lastIndexOf('.');
    const cls = dot > 0 ? name.slice(0, dot) : null;
    if (cls && cls.includes('.')) counts[cls] = (counts[cls] ?? 0) + 1;
  }
  return counts;
}

/** Groups of `kind` (`namespace` or `class`) with their test counts. */
export function groupsOf(classCounts, kind) {
  if (kind === 'class') return Object.entries(classCounts).map(([id, tests]) => ({ id, kind, tests }));
  const ns = {};
  for (const [cls, n] of Object.entries(classCounts)) { const k = cls.slice(0, cls.lastIndexOf('.')); ns[k] = (ns[k] ?? 0) + n; }
  return Object.entries(ns).map(([id, tests]) => ({ id, kind, tests }));
}

// ---------------------------------------------------------------- building

/**
 * Builds the map of one workspace. `projects` are { name, path } (path relative to the workspace);
 * `run(command, cwd)` runs a shell command and returns { status, stdout } — injected for tests.
 * Returns the map; the caller writes it.
 */
export function buildMap(root, ws, def, projects, { run = shell, log = () => {} } = {}) {
  const cfg = def.testmap ?? {};
  const kind = cfg.group === 'class' ? 'class' : 'namespace';
  const tool = cfg.tool ?? 'dotnet-coverage';
  const cwd = path.join(root, ws);
  const dirty = (git(root, ['status', '--porcelain', '--untracked-files=no']) ?? '').split('\n').map((l) => l.slice(3).trim()).filter(Boolean);
  const map = { version: MAP_VERSION, built_at: nowIso(), commit: git(root, ['rev-parse', 'HEAD']), tool, group: kind, dirty, complete: true, projects: {} };
  for (const p of projects) {
    const list = run(`dotnet test --project ${p.path} --no-build --list-tests`, cwd);
    if (list.status !== 0) throw new Error(`cannot list the tests of ${p.name}: exit ${list.status}`);
    const total = Number(/Discovered (\d+) tests\./.exec(list.stdout)?.[1] ?? NaN);
    const groups = groupsOf(classesFromList(list.stdout), kind);
    if (sum(groups) !== total) { map.complete = false; throw new Error(`${p.name}: the groups hold ${sum(groups)} tests and discovery found ${total}; not a partition, so no map`); }
    const entry = { total, groups: [] };
    for (const g of groups) {
      const out = path.join(os.tmpdir(), `medra-cov-${process.pid}-${Date.now()}.xml`);
      const t0 = Date.now();
      log(`${p.name}: ${g.kind} ${g.id} (${g.tests} tests)`);
      const r = run(`${tool} collect -f cobertura -o "${out}" "dotnet test --project ${p.path} --no-build --filter-${g.kind} ${g.id}"`, cwd);
      if (r.status !== 0) throw new Error(`${p.name} ${g.id}: tests or coverage failed (exit ${r.status}); a failing group cannot be mapped`);
      const files = parseCobertura(fs.readFileSync(out, 'utf8'), root);
      fs.rmSync(out, { force: true });
      entry.groups.push({ id: g.id, kind: g.kind, tests: g.tests, seconds: Math.round((Date.now() - t0) / 1000), files });
    }
    map.projects[p.name] = entry;
  }
  return map;
}

const sum = (groups) => groups.reduce((n, g) => n + g.tests, 0);

function shell(command, cwd) {
  const r = spawnSync(command, { cwd, shell: true, env: childEnv(), encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  return { status: r.status ?? 1, stdout: r.stdout ?? '' };
}

export function writeMap(root, ws, map) {
  const file = mapPath(root, ws);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(map)}\n`);
  return file;
}

// ---------------------------------------------------------------- using

/** { map } when the map of `ws` can be used now, else { reason }. */
export function loadMap(root, ws, cfg = {}) {
  const file = mapPath(root, ws);
  if (!fs.existsSync(file)) return { reason: `no test map for ${ws || '.'} (run: medra testmap build)` };
  let map;
  try { map = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return { reason: `the test map of ${ws} is unreadable` }; }
  if (map.version !== MAP_VERSION || !map.complete || !map.projects) return { reason: `the test map of ${ws} is not a complete map this engine reads` };
  if (git(root, ['cat-file', '-e', `${map.commit}^{commit}`]) === null) return { reason: `the test map of ${ws} was built at ${String(map.commit).slice(0, 8)}, which this repository does not have` };
  const maxDays = Number(cfg.max_age_days ?? DEFAULT_MAX_AGE_DAYS);
  const age = (Date.now() - Date.parse(map.built_at)) / 86400000;
  if (!(age <= maxDays)) return { reason: `the test map of ${ws} is ${Math.floor(age)} days old (max_age_days: ${maxDays})` };
  return { map };
}

/** Old-side line ranges changed in `file` since `diffBase`: [[from, to], …], or null when git cannot say. */
export function changedLines(root, diffBase, file) {
  const out = git(root, ['-c', 'core.quotepath=off', 'diff', '-U0', diffBase, '--', file]);
  if (out === null) return null;
  const ranges = [];
  for (const m of out.matchAll(/^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/gm)) {
    const start = Number(m[1]);
    const count = m[2] === undefined ? 1 : Number(m[2]);
    ranges.push(count === 0 ? [start, start + 1] : [start, start + count - 1]); // a pure insertion touches its two neighbours
  }
  return ranges;
}

/** `namespace` and the classes a C# file declares, to find tests no map knows yet. */
export function declarations(text) {
  const ns = /^\s*namespace\s+([\w.]+)\s*[;{]/m.exec(text)?.[1] ?? null;
  const classes = [...text.matchAll(/^\s*(?:public\s+|internal\s+|sealed\s+|abstract\s+|static\s+|partial\s+)*class\s+(\w+)/gm)].map((m) => m[1]);
  return { namespace: ns, classes };
}

/**
 * What of test project `name` the changed files need. `files` are the changed files whose owners
 * reach the project; `isOwn(file)` says a file belongs to the test project itself. Returns
 * { whole: reason } when the map cannot narrow the project, else { groups, extra, skipped } (group ids).
 */
export function selectFromMap(root, map, name, files, diffBase, isOwn = () => false) {
  const entry = map.projects[name];
  if (!entry) return { whole: `${name} is not in the test map` };
  const kind = entry.groups[0]?.kind ?? map.group;
  const known = new Set(entry.groups.map((g) => g.id));
  const dirty = new Set(map.dirty ?? []);
  const picked = new Set();
  const extra = new Set();
  for (const f of files) {
    if (!/\.cs$/.test(f)) return { whole: `${f} is not C#, which coverage does not track` };
    if (dirty.has(f)) return { whole: `${f} had uncommitted edits when the map was built` };
    if (isOwn(f)) {
      // Tests the file declares run whatever the map says: a new test no map knows is the point of the change.
      const abs = path.join(root, f);
      const d = fs.existsSync(abs) ? declarations(fs.readFileSync(abs, 'utf8')) : { namespace: null, classes: [] };
      const ids = kind === 'class' ? d.classes.map((c) => `${d.namespace}.${c}`) : [d.namespace];
      if (d.namespace && ids.length) ids.forEach((id) => (known.has(id) ? picked : extra).add(id));
    }
    const existed = git(root, ['cat-file', '-e', `${map.commit}:${f}`]) !== null;
    if (!existed) {
      if (isOwn(f)) continue;
      return { whole: `${f} is new since the test map` };
    }
    const sameSinceMap = git(root, ['diff', '--name-only', map.commit, diffBase, '--', f]) === '';
    const lines = sameSinceMap ? changedLines(root, diffBase, f) : null;
    const covering = (all) => entry.groups.filter((g) => g.files[f] && (all || !lines?.length || lines.some(([a, b]) => inRanges(g.files[f], a, b))));
    let hit = covering(false);
    if (!hit.length) hit = covering(true); // no group ran those lines: any group that ran the file
    hit.forEach((g) => picked.add(g.id));
  }
  return { groups: [...picked].sort(), extra: [...extra].sort(), skipped: entry.groups.map((g) => g.id).filter((id) => !picked.has(id)).sort(), kind };
}

/** The `dotnet test` filter arguments for a selection, or null when it selects nothing. */
export function filterArgs(kind, ids) {
  return ids.length ? ids.map((id) => `--filter-${kind} ${id}`).join(' ') : null;
}
