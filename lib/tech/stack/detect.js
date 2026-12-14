// Stack detection: technologies + evidence + confidence from files and declared dependencies.
// Read-only and offline. Never installs anything (recommendations need an explicit, confirmed plan).
import fs from 'node:fs';
import path from 'node:path';
import { candidatesFor } from '../registry/catalog.js';
import { CATALOG_DIR, globToRegExp, readJson } from '../util.js';

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'out', 'bin', 'obj', 'target', '.venv', 'venv', '__pycache__',
  'vendor', '.next', '.nuxt', '.svelte-kit', '.angular', '.cache', '.turbo', '.yarn', '.pnpm-store', '.gradle', '.terraform', 'coverage', '.medra-skills', '.claude', '.cursor', '.kiro', '.agents', '.gemini', '.idea', '.vs']);
const LIMITS = { maxFiles: 20000, maxDepth: 8, maxReadBytes: 512 * 1024 };
const RANK = { low: 1, medium: 2, high: 3 };

function listProject(root) {
  const out = [];
  const walk = (dir, depth) => {
    if (depth > LIMITS.maxDepth || out.length >= LIMITS.maxFiles) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (out.length >= LIMITS.maxFiles) return;
      if (e.isSymbolicLink()) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(full, depth + 1); } else if (e.isFile()) out.push(path.relative(root, full).split(path.sep).join('/'));
    }
  };
  walk(root, 0);
  return out;
}

function read(root, rel) {
  try {
    const full = path.join(root, rel);
    if (fs.statSync(full).size > LIMITS.maxReadBytes) return '';
    return fs.readFileSync(full, 'utf8');
  } catch {
    return '';
  }
}

/** Declared dependencies per manifest type → Map(name → [file, …]). */
function collectDeps(root, files) {
  const deps = { npm: new Map(), nuget: new Map(), python: new Map(), composer: new Map(), gem: new Map() };
  const add = (kind, name, file) => { if (name) { const k = name.toLowerCase(); (deps[kind].get(k) ?? deps[kind].set(k, []).get(k)).push(file); } };
  for (const rel of files) {
    const base = path.posix.basename(rel);
    if (base === 'package.json') {
      try {
        const j = JSON.parse(read(root, rel));
        for (const key of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) for (const n of Object.keys(j[key] ?? {})) add('npm', n, rel);
      } catch { /* invalid JSON: ignore */ }
    } else if (/\.(cs|fs|vb)proj$|^Directory\.Packages\.props$|^Directory\.Build\.props$/.test(base)) {
      const t = read(root, rel);
      for (const m of t.matchAll(/<Package(?:Reference|Version)\s+[^>]*Include="([^"]+)"/g)) add('nuget', m[1], rel);
      const sdk = t.match(/<Project\s+[^>]*Sdk="([^"]+)"/);
      if (sdk) add('nuget', `sdk:${sdk[1]}`, rel);
    } else if (/^requirements.*\.txt$/.test(base)) {
      for (const line of read(root, rel).split('\n')) add('python', (line.trim().match(/^([A-Za-z0-9_.-]+)/) ?? [])[1], rel);
    } else if (base === 'pyproject.toml' || base === 'Pipfile' || base === 'setup.py') {
      const t = read(root, rel);
      for (const m of t.matchAll(/["']([A-Za-z0-9_.-]+)\s*(?:\[[^\]]*\])?\s*(?:[<>=!~;].*?)?["']/g)) add('python', m[1], rel);
      for (const m of t.matchAll(/^([A-Za-z0-9_.-]+)\s*=\s*(?:["'{]|\d)/gm)) add('python', m[1], rel);
    } else if (base === 'composer.json') {
      try { for (const n of Object.keys(JSON.parse(read(root, rel)).require ?? {})) add('composer', n, rel); } catch { /* ignore */ }
    } else if (base === 'Gemfile') {
      for (const m of read(root, rel).matchAll(/^\s*gem\s+["']([^"']+)["']/gm)) add('gem', m[1], rel);
    }
  }
  return deps;
}

function matchDep(map, pattern) {
  const p = pattern.toLowerCase();
  if (p.endsWith('*')) {
    const prefix = p.slice(0, -1);
    return [...map.entries()].filter(([k]) => k.startsWith(prefix));
  }
  return map.has(p) ? [[p, map.get(p)]] : [];
}

/**
 * Detect technologies in a project.
 * → [{ tech, name, category, confidence, evidence: [...] }] sorted by category, confidence.
 */
export function detectStack(projectRoot, techs, { rules = readJson(path.join(CATALOG_DIR, 'stack-rules.json')).rules } = {}) {
  const root = path.resolve(projectRoot);
  const files = listProject(root);
  const deps = collectDeps(root, files);
  const found = new Map();
  const hit = (tech, confidence, ev) => {
    const cur = found.get(tech) ?? { tech, confidence: 'low', evidence: [] };
    if (RANK[confidence] > RANK[cur.confidence]) cur.confidence = confidence;
    if (cur.evidence.length < 6 && !cur.evidence.includes(ev)) cur.evidence.push(ev);
    found.set(tech, cur);
  };
  const regexCache = new Map();
  const re = (g) => regexCache.get(g) ?? regexCache.set(g, globToRegExp(g)).get(g);
  for (const rule of rules) {
    const w = rule.when;
    if (w.file) {
      const m = files.filter((f) => re(w.file).test(f) || (!w.file.includes('/') && re(w.file).test(path.posix.basename(f))));
      if (m.length) hit(rule.tech, rule.confidence, `${m[0]}${m.length > 1 ? ` (+${m.length - 1})` : ''}`);
    }
    if (w.dep) {
      const kind = w.manifest ?? 'npm';
      for (const pattern of [].concat(w.dep)) {
        for (const [name, where] of matchDep(deps[kind], pattern)) hit(rule.tech, rule.confidence, `${kind} dependency ${name} in ${where[0]}`);
      }
    }
    if (w.contains) {
      const rx = new RegExp(w.contains, 'm');
      const target = files.filter((f) => re(w.in).test(f)).slice(0, 200);
      const m = target.find((f) => rx.test(read(root, f)));
      if (m) hit(rule.tech, rule.confidence, `${m} matches /${w.contains}/`);
    }
  }
  const order = ['backend', 'frontend', 'database', 'cloud', 'devops', 'architecture', 'testing', 'security', 'observability', 'messaging', 'ai'];
  return [...found.values()]
    .filter((d) => techs.has(d.tech))
    .map((d) => ({ ...d, name: techs.get(d.tech).name, category: techs.get(d.tech).category }))
    .sort((a, b) => order.indexOf(a.category) - order.indexOf(b.category) || RANK[b.confidence] - RANK[a.confidence] || a.tech.localeCompare(b.tech));
}

/**
 * Recommendations from a detection: skills per technology (vetted only), related technologies suggested
 * as dependencies, uncovered technologies (gaps) and name conflicts.
 */
export function recommend(detected, techs, sources, { minConfidence = 'medium', installed = {} } = {}) {
  const chosen = detected.filter((d) => RANK[d.confidence] >= RANK[minConfidence]);
  const ids = new Set(chosen.map((d) => d.tech));
  const skills = [];
  const gaps = [];
  for (const d of chosen) {
    const c = candidatesFor(d.tech, techs, sources).filter((x) => x.source_known);
    if (!c.length) gaps.push(d.tech);
    for (const x of c) skills.push({ ...x, confidence: d.confidence, installed: !!installed[x.name] });
  }
  const suggested = [...new Set(chosen.flatMap((d) => techs.get(d.tech).related ?? []))].filter((id) => !ids.has(id) && techs.get(id)?.skills.length);
  const seen = new Map();
  const conflicts = [];
  const unique = [];
  for (const s of skills) {
    const prev = seen.get(s.name);
    if (!prev) { seen.set(s.name, s); unique.push(s); } else if (prev.source !== s.source || prev.path !== s.path) conflicts.push({ name: s.name, a: `${prev.source}:${prev.path}`, b: `${s.source}:${s.path}` });
  }
  return { technologies: chosen.map((d) => d.tech), skills: unique, suggested, gaps, conflicts };
}
