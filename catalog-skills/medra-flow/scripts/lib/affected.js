// Affected tests: which test commands a change needs, computed from what it touched.
//
// `testing.affected` lists workspaces (a backend, a frontend), each with a strategy that knows how
// to read that stack's dependency graph:
//   dotnet   csproj <ProjectReference> graph → the test projects that reach a changed project
//   angular  angular.json projects + tsconfig `paths` imports → the projects that reach a changed one
// A change that cannot be placed (an unknown file, a build-wide file, no usable diff base) falls
// back to the full suite: selection may only ever narrow what runs when it can prove the narrowing.
// Nothing here runs a command; the caller decides what to do with the plan.
import fs from 'node:fs';
import path from 'node:path';
import picomatch from './glob.js';
import { snapshot } from './change.js';
import { loadMap, selectFromMap, filterArgs } from './testmap.js';

const SKIP_DIRS = new Set(['node_modules', 'bin', 'obj', '.git', 'dist', '.angular', 'TestResults', '.local', '.vs']);
// Never code under test: documentation, and the directories agents and this tool keep their own files in.
export const DEFAULT_IGNORE = ['**/*.md', 'docs/**', 'LICENSE', 'NOTICE', '.gitignore', '.claude/**', '.agents/**', '.medra-skills/**', '.kiro/**', '.cursor/**', '.codex/**', '.gemini/**', '.copilot/**'];
const DEFAULT_FULL_ON = {
  dotnet: ['**/Directory.*.props', '**/Directory.*.targets', 'global.json', '**/nuget.config', '**/NuGet.Config', '**/.editorconfig', '**/.globalconfig', '**/*.ruleset'],
  angular: ['package.json', 'package-lock.json', 'angular.json', 'tsconfig*.json', 'eslint.config.*', '.eslintrc*'],
};
const ANGULAR_RUN = ['test', 'lint', 'build'];

const posix = (p) => p.split(path.sep).join('/');
const join = (...parts) => path.posix.join(...parts.filter((p) => p && p !== '.'));
const under = (dir, file) => dir === '' || file === dir || file.startsWith(`${dir}/`);

/** Quotes one shell argument for sh and cmd alike; null when it holds a character neither quotes safely. */
function quote(s) {
  if (/^[\w@%+=:,./-]+$/.test(s)) return s;
  return /["`$%^&|<>\r\n]/.test(s) ? null : `"${s}"`;
}

function listFiles(abs, ext) {
  const out = [];
  const walk = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(path.join(dir, e.name)); } else if (ext.test(e.name)) out.push(path.join(dir, e.name));
    }
  };
  walk(abs);
  return out;
}

/** Everything reachable from `starts` along reverse edges (`dependents`): { node → the start that reached it }. */
function reach(starts, dependents) {
  const origin = new Map();
  for (const s of starts) {
    const queue = [s];
    while (queue.length) {
      const n = queue.shift();
      if (origin.has(n)) continue;
      origin.set(n, s);
      queue.push(...(dependents.get(n) ?? []));
    }
  }
  return origin;
}

function reverse(deps) {
  const dependents = new Map();
  for (const [from, tos] of deps) for (const to of tos) dependents.set(to, [...(dependents.get(to) ?? []), from]);
  return dependents;
}

const fullWs = (reason) => ({ scope: 'full', reason, projects: [], commands: [] });

// ---------------------------------------------------------------- dotnet

const TEST_PACKAGES = /<PackageReference\s+(?:[^>]*\s)?Include="(?:xunit[^"]*|Microsoft\.NET\.Test\.Sdk|MSTest[^"]*|NUnit[^"]*|TUnit[^"]*|Microsoft\.Testing\.Platform[^"]*)"/i;

function dotnetPlan(root, ws, files, def, pinned, extra, ctx) {
  const projects = new Map(); // rel csproj → { dir, refs, test }
  for (const abs of listFiles(path.join(root, ws), /\.(cs|fs|vb)proj$/i)) {
    const rel = posix(path.relative(root, abs));
    const text = fs.readFileSync(abs, 'utf8');
    const dir = path.posix.dirname(rel);
    const refs = [...text.matchAll(/<ProjectReference\s+(?:[^>]*\s)?Include="([^"]+)"/gi)]
      .map((m) => path.posix.normalize(join(dir, m[1].replace(/\\/g, '/'))));
    const test = TEST_PACKAGES.test(text) || /<IsTestProject>\s*true/i.test(text) || /\.(Tests?|IntegrationTests?|UnitTests?)\.[cfv][sb]proj$/i.test(rel);
    projects.set(rel, { dir, refs, test });
  }
  const dependents = reverse(new Map([...projects].map(([k, v]) => [k, v.refs.filter((r) => projects.has(r))])));
  const owners = new Set();
  const ownersOf = new Map();
  const name = (k) => path.posix.basename(k).replace(/\.[cfv][sb]proj$/i, '');
  for (const f of files) {
    const mine = pinned.has(f) ? [...projects.keys()].filter((k) => name(k) === pinned.get(f)) : [...projects].filter(([, p]) => under(p.dir, f)).map(([k]) => k);
    if (!mine.length) return fullWs(pinned.has(f) ? `${f} is pinned to ${pinned.get(f)}, which is not a project under ${ws}` : `${f} belongs to no project under ${ws}`);
    mine.forEach((k) => owners.add(k));
    ownersOf.set(f, mine);
  }
  const origin = reach([...owners].sort(), dependents);
  for (const [k, p] of projects) if (p.test && extra.has(name(k)) && !origin.has(k)) origin.set(k, k);
  let hit = [...origin].filter(([k]) => projects.get(k).test).sort(([a], [b]) => a.localeCompare(b));
  const skipped = [...projects].filter(([k, p]) => p.test && !origin.has(k)).map(([k]) => name(k)).sort();
  // The test map narrows a mapped project from "all of it" to the groups that run the changed lines.
  const mapped = new Set(def.testmap?.projects ?? []);
  const loaded = mapped.size ? loadMap(root, ws, def.testmap) : null;
  const notes = loaded?.reason ? [loaded.reason] : [];
  const reachFrom = new Map([...owners].map((o) => [o, reach([o], dependents)]));
  const partial = new Map();
  if (loaded?.map) {
    hit = hit.filter(([k]) => {
      const n = name(k);
      if (!mapped.has(n) || extra.has(n)) return true;
      const reaching = files.filter((f) => (ownersOf.get(f) ?? []).some((o) => reachFrom.get(o).has(k)));
      const sel = selectFromMap(root, loaded.map, n, reaching, ctx.diffBase, (f) => under(projects.get(k).dir, f));
      if (sel.whole) { notes.push(`${n}: whole project (${sel.whole})`); return true; }
      const ids = [...new Set([...sel.groups, ...sel.extra])].sort();
      partial.set(k, { kind: sel.kind, selected: ids, skipped: sel.skipped });
      return ids.length > 0;
    });
  }
  const template = def.command ?? 'dotnet test --project {project}';
  const commands = [];
  for (const [k] of hit) {
    const p = quote(path.posix.relative(ws, projects.get(k).dir) || '.');
    if (p === null) return fullWs(`a project path needs shell quoting: ${k}`);
    const part = partial.get(k);
    const ids = part?.selected.map((id) => quote(id));
    if (ids?.includes(null)) return fullWs(`a test group name needs shell quoting in ${name(k)}`);
    commands.push(`cd ${quote(ws) ?? `"${ws}"`} && ${template.replace('{project}', p)}${part ? ` ${filterArgs(part.kind, ids)}` : ''}`);
  }
  for (const [k, part] of partial) {
    if (!hit.some(([h]) => h === k)) skipped.push(name(k));
    else skipped.push(...part.skipped.map((id) => `${name(k)} (${part.kind} ${id})`));
  }
  skipped.sort();
  const untested = [...owners].filter((k) => ![...reach([k], dependents).keys()].some((n) => projects.get(n).test)).map(name).sort();
  return {
    scope: hit.length ? 'affected' : 'none',
    projects: hit.map(([k, from]) => ({ name: name(k), via: name(from) === name(k) ? 'changed' : `changed ${name(from)}`, ...(partial.has(k) ? { partial: partial.get(k) } : {}) })),
    commands,
    skipped,
    ...((untested.length || notes.length) ? { notes: [...(untested.length ? [`no test project reaches: ${untested.join(', ')}`] : []), ...notes] } : {}),
  };
}

/** The test projects of a dotnet workspace by name, as { name, path } with `path` relative to the workspace. */
export function dotnetTestProjects(root, ws, names) {
  const found = new Map();
  for (const abs of listFiles(path.join(root, ws), /\.(cs|fs|vb)proj$/i)) {
    const n = path.basename(abs).replace(/\.[cfv][sb]proj$/i, '');
    if (names.includes(n)) found.set(n, { name: n, path: posix(path.relative(path.join(root, ws), path.dirname(abs))) || '.' });
  }
  return names.map((n) => found.get(n) ?? null);
}

// ---------------------------------------------------------------- angular

function angularPlan(root, ws, files, def, pinned, extra, ctx) {
  const read = (f) => { try { return JSON.parse(fs.readFileSync(path.join(root, ws, f), 'utf8')); } catch { return null; } };
  const angular = read('angular.json');
  if (!angular?.projects) return fullWs(`${join(ws, 'angular.json')} is missing or unreadable`);
  const projects = new Map(Object.entries(angular.projects).map(([n, p]) => [n, {
    dir: join(ws, p.root ?? ''),
    test: !!p.architect?.test,
    build: p.projectType === 'application' && !!p.architect?.build,
  }]));
  const ownerOf = (f) => [...projects].filter(([, p]) => under(p.dir, f)).sort(([, a], [, b]) => b.dir.length - a.dir.length)[0]?.[0];
  const tsconfig = read('tsconfig.json');
  const aliases = new Map(); // import specifier → project that owns the target
  for (const [alias, targets] of Object.entries(tsconfig?.compilerOptions?.paths ?? {})) {
    const target = join(ws, String(targets?.[0] ?? '').replace(/^\.\//, '').replace(/\/\*$/, ''));
    const p = ownerOf(target);
    if (p) aliases.set(alias.replace(/\/\*$/, ''), p);
  }
  const deps = new Map();
  for (const [name, p] of projects) {
    const used = new Set();
    for (const abs of listFiles(path.join(root, p.dir), /\.ts$/)) {
      for (const [, spec] of fs.readFileSync(abs, 'utf8').matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)) {
        for (const [alias, owner] of aliases) if (owner !== name && (spec === alias || spec.startsWith(`${alias}/`))) used.add(owner);
      }
    }
    deps.set(name, [...used]);
  }
  const owners = new Set();
  for (const f of files) {
    const p = pinned.has(f) ? (projects.has(pinned.get(f)) ? pinned.get(f) : undefined) : ownerOf(f);
    if (!p) return fullWs(`${f} belongs to no project in ${join(ws, 'angular.json')}`);
    owners.add(p);
  }
  const origin = reach([...owners].sort(), reverse(deps));
  for (const n of extra) if (projects.has(n) && !origin.has(n)) origin.set(n, n);
  const hit = [...origin].sort(([a], [b]) => a.localeCompare(b));
  const skipped = [...projects].filter(([n, p]) => p.test && !origin.has(n)).map(([n]) => n).sort();
  const run = def.run ?? ANGULAR_RUN;
  const cd = `cd ${quote(ws) ?? `"${ws}"`}`;
  const ng = 'npx --no-install ng';
  const commands = [];
  if (run.includes('test')) for (const [n] of hit) if (projects.get(n).test) commands.push(`${cd} && ${ng} test ${n} --watch=false`);
  if (run.includes('lint')) {
    const lintable = files.filter((f) => /\.(ts|html)$/.test(f) && fs.existsSync(path.join(root, f))).map((f) => path.posix.relative(ws, f));
    const args = lintable.map(quote);
    if (args.includes(null)) return fullWs('a changed file name needs shell quoting');
    if (args.length) commands.push(`${cd} && npx --no-install eslint ${args.join(' ')}`);
  }
  if (run.includes('build')) for (const [n] of hit) if (projects.get(n).build) commands.push(`${cd} && ${ng} build ${n}`);
  return {
    scope: hit.length ? 'affected' : 'none',
    projects: hit.map(([n, from]) => ({ name: n, via: from === n ? 'changed' : `imports ${from}` })),
    commands,
    skipped,
  };
}

const STRATEGIES = { dotnet: dotnetPlan, angular: angularPlan };

// ---------------------------------------------------------------- plan

/** The suite as it runs today: the test command and every check. */
export function fullCommands(testing) {
  const checks = Array.isArray(testing.checks) ? testing.checks : [testing.checks];
  return [testing.mode !== 'none' ? testing.command : null, ...checks].filter(Boolean);
}

/**
 * The test plan for what changed since `diffBase`: null when `testing.affected` is not configured
 * (the suite stays as it is), else { scope: 'affected' | 'none' | 'full', confidence, reasons, changed,
 * ignored, workspaces, commands, skipped }. `commands` is what to run: for `full`, the whole suite.
 * `confidence` says how far the plan can be trusted: `high` nothing needs tests, `medium` the
 * dependency graph chose them, `low` the plan fell back to everything because it could not choose.
 * `testing.risk` rules ({ paths, include: [project names] }) add projects whatever the graph says.
 */
export function affectedPlan(root, diffBase, testing) {
  const defs = testing.affected;
  if (!Array.isArray(defs) || !defs.length) return null;
  const full = (reason, extra = {}) => ({ scope: 'full', confidence: 'low', reasons: [reason], changed: 0, ignored: 0, workspaces: [], commands: fullCommands(testing), skipped: [], ...extra });
  const bad = defs.find((d) => !d || typeof d.root !== 'string' || !STRATEGIES[d.strategy]);
  if (bad !== undefined) return full(`testing.affected needs "root" and a "strategy" of ${Object.keys(STRATEGIES).join(' | ')} on every entry`);
  const snap = snapshot(root, diffBase);
  if (snap === null) return full('no usable diff base: the change cannot be listed');
  const isIgnored = picomatch([...DEFAULT_IGNORE, ...(Array.isArray(testing.ignore) ? testing.ignore : [])], { dot: true });
  const globalFull = picomatch(testing.full_on ?? [], { dot: true });
  const all = Object.keys(snap);
  const files = all.filter((f) => !isIgnored(f));
  const base = { changed: files.length, ignored: all.length - files.length };
  const forced = files.find((f) => globalFull(f));
  if (forced) return full(`${forced} is listed in testing.full_on`, base);
  const roots = defs.map((d) => posix(path.posix.normalize(d.root)).replace(/^\.$/, '').replace(/\/$/, ''));
  // `also`: files outside the workspace root that belong to one of its projects (a CI workflow a delivery test reads).
  const pins = defs.map((d) => (Array.isArray(d.also) ? d.also : []).map((a) => ({ match: picomatch(a.paths ?? [], { dot: true }), owner: a.owner })));
  const pinnedTo = (f) => pins.flatMap((list, i) => list.filter((a) => a.owner && a.match(f)).map((a) => ({ i, owner: a.owner })))[0];
  const strays = files.filter((f) => !roots.some((r) => under(r, f)) && !pinnedTo(f));
  if (strays.length) return full(`${strays[0]} is outside every workspace (${strays.length} file${strays.length > 1 ? 's' : ''})`, base);
  // `risk`: a rule that matches a changed file adds its `include` projects to the plan.
  const riskNames = new Set();
  const riskWhy = [];
  for (const rule of Array.isArray(testing.risk) ? testing.risk : []) {
    const match = picomatch(rule?.paths ?? [], { dot: true });
    const hit = files.find((f) => match(f));
    if (hit) { (rule.include ?? []).forEach((n) => riskNames.add(String(n))); riskWhy.push(`${hit} matches a testing.risk rule: ${(rule.include ?? []).join(', ') || 'no projects'}`); }
  }

  const workspaces = [];
  for (const [i, def] of defs.entries()) {
    const ws = roots[i];
    const pinned = new Map(files.filter((f) => pinnedTo(f)?.i === i).map((f) => [f, pinnedTo(f).owner]));
    const mine = files.filter((f) => under(ws, f) || pinned.has(f));
    const rel = (f) => path.posix.relative(ws, f);
    const forcedWs = picomatch([...(def.full_on ?? []), ...DEFAULT_FULL_ON[def.strategy]], { dot: true });
    const trigger = mine.find((f) => !pinned.has(f) && forcedWs(rel(f)));
    const plan = !mine.length && !riskNames.size ? { scope: 'none', projects: [], commands: [], skipped: [] }
      : trigger ? fullWs(`${trigger} is a build-wide file for ${def.strategy}`)
        : STRATEGIES[def.strategy](root, ws, mine, def, pinned, riskNames, { diffBase });
    workspaces.push({ root: ws, strategy: def.strategy, changed: mine.length, ...plan, ...(plan.scope === 'full' ? { commands: def.full ? [def.full] : [] } : {}), ...(plan.scope === 'full' && !def.full ? { missing_full: true } : {}) });
  }
  const blocked = workspaces.find((w) => w.scope === 'full' && w.missing_full);
  if (blocked) return full(`${blocked.reason} (and ${blocked.root} has no "full" command to fall back to)`, { ...base, workspaces });
  const placed = new Set(workspaces.flatMap((w) => [...w.projects.map((p) => p.name), ...(w.skipped ?? [])]));
  const lost = [...riskNames].filter((n) => !placed.has(n) && !workspaces.some((w) => w.scope === 'full'));
  if (lost.length) return full(`testing.risk includes ${lost.join(', ')}, which no workspace has`, { ...base, workspaces });
  const checks = (Array.isArray(testing.checks) ? testing.checks : [testing.checks]).filter(Boolean);
  const commands = [...workspaces.flatMap((w) => w.commands), ...checks];
  const widened = workspaces.filter((w) => w.scope === 'full');
  const scope = workspaces.every((w) => w.scope === 'none') ? 'none' : 'affected';
  return {
    scope,
    confidence: scope === 'none' ? 'high' : 'medium',
    reasons: [...riskWhy, ...widened.map((w) => `${w.root}: ${w.reason}; its full suite runs`)],
    ...base,
    workspaces,
    commands,
    skipped: workspaces.flatMap((w) => (w.skipped ?? []).map((n) => `${w.root}: ${n}`)),
  };
}
