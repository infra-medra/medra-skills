#!/usr/bin/env node
// Living-spec drift detector, unmapped-code finder and scenario coverage auditor for medra-spec-sync.
// Zero external dependencies (Node >= 20). Compatible with @medra.dev/flow docs format 1.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const VERSION = '0.6.0';

class CliError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

function parseArgs(argv) {
  const opts = { capability: null, checkCoverage: false, json: false, version: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') opts.json = true;
    else if (a === '--check-coverage') opts.checkCoverage = true;
    else if (a === '--version' || a === '-v' || a === '-V') opts.version = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--capability' || a.startsWith('--capability=')) {
      const val = a.includes('=') ? a.slice(13) : argv[++i];
      if (!val) throw new CliError(2, '--capability needs a capability name');
      opts.capability = val;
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

export function compileGlob(pattern) {
  const p = String(pattern).replace(/\\/g, '/').replace(/^\.\//, '');
  let re = '^';
  for (let i = 0; i < p.length; i++) {
    const ch = p[i];
    if (ch === '*') {
      if (p[i + 1] === '*') {
        if (p[i + 2] === '/') {
          re += '(?:.+/)?';
          i += 2;
        } else {
          re += '.*';
          i += 1;
        }
      } else {
        re += '[^/]*';
      }
    } else if (ch === '?') {
      re += '[^/]';
    } else if (ch === '{') {
      const end = p.indexOf('}', i + 1);
      if (end > i) {
        const alts = p.slice(i + 1, end).split(',').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
        re += `(?:${alts.join('|')})`;
        i = end;
      } else {
        re += '\\{';
      }
    } else if ('/.+^$()|[]\\'.includes(ch)) {
      re += `\\${ch}`;
    } else {
      re += ch;
    }
  }
  re += '$';
  return new RegExp(re);
}

function matchAny(patterns, relPath) {
  const f = relPath.replace(/\\/g, '/').replace(/^\.\//, '');
  return patterns.some((pat) => compileGlob(pat).test(f));
}

function walkFiles(rootDir, dir = '') {
  const abs = dir ? path.join(rootDir, dir) : rootDir;
  let entries;
  try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch { return []; }
  const out = [];
  for (const e of entries) {
    if (e.name === '.git' || e.name === 'node_modules') continue;
    const rel = dir ? `${dir}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walkFiles(rootDir, rel));
    else if (e.isFile()) out.push(rel);
  }
  return out.sort();
}

function listRepoFiles(root) {
  const tracked = gitOk(root, ['ls-files', '--cached', '--others', '--exclude-standard']);
  if (tracked !== null) return [...new Set(tracked.split('\n').filter(Boolean))].sort();
  return walkFiles(root);
}

function parseSpecFile(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let fence = null;
  let title = null;
  let capability = null;
  let prefix = null;
  let paths = [];
  const retired = [];
  const requirements = [];
  const scenarios = [];

  for (const line of lines) {
    const f = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (f) {
      if (!fence) fence = f[1][0];
      else if (f[1][0] === fence) fence = null;
      continue;
    }
    if (fence) continue;
    if (title === null) {
      const h1 = line.match(/^#\s+(.+)$/);
      if (h1) { title = h1[1].trim(); continue; }
    }
    const capM = line.match(/^\*\*Capability:\*\*\s*(.+)$/);
    if (capM) { capability = capM[1].trim().replace(/^`|`$/g, ''); continue; }
    const preM = line.match(/^\*\*ID prefix:\*\*\s*(.+)$/);
    if (preM) { prefix = preM[1].trim().replace(/^`|`$/g, ''); continue; }
    const patM = line.match(/^\*\*Paths:\*\*\s*(.+)$/);
    if (patM) {
      paths = patM[1].split(',').map((s) => s.trim().replace(/^`|`$/g, '')).filter(Boolean);
      continue;
    }
    const retM = line.match(/^<!--\s*retired:\s*(.*?)\s*-->$/);
    if (retM) {
      for (const id of retM[1].split(',').map((s) => s.trim()).filter(Boolean)) retired.push(id);
      continue;
    }
    const reqM = line.match(/^###\s+REQ\s+([A-Z][A-Z0-9]{1,9})-(\d{3,}):\s*(.+)$/);
    if (reqM) {
      requirements.push({ id: `${reqM[1]}-${reqM[2]}`, num: Number(reqM[2]), title: reqM[3].trim() });
      continue;
    }
    const scenM = line.match(/^####\s+Scenario\s+(([A-Z][A-Z0-9]{1,9}-\d{3,})\.S(\d+)):\s*(.+)$/);
    if (scenM) {
      scenarios.push({ id: scenM[1], req: scenM[2], title: scenM[4].trim() });
    }
  }

  const reqNums = [
    ...requirements.map((r) => r.num),
    ...retired.filter((id) => !id.includes('.S')).map((id) => Number(id.split('-').pop())).filter(Number.isFinite),
  ];
  const nextNum = (reqNums.length ? Math.max(...reqNums) : 0) + 1;
  const next_id = prefix ? `${prefix}-${String(nextNum).padStart(3, '0')}` : null;

  return {
    title,
    capability,
    prefix,
    paths,
    retired: [...new Set(retired)],
    requirements,
    scenarios,
    next_id,
  };
}

function loadActiveChangesByCap(root) {
  const dir = path.join(root, 'docs', 'changes');
  const map = new Map();
  if (!fs.existsSync(dir)) return map;
  for (const name of fs.readdirSync(dir).sort()) {
    if (name === 'archive') continue;
    const cdir = path.join(dir, name);
    if (!fs.existsSync(path.join(cdir, '.medra.yaml'))) continue;
    const specsDir = path.join(cdir, 'specs');
    if (!fs.existsSync(specsDir)) continue;
    for (const cap of fs.readdirSync(specsDir)) {
      if (fs.existsSync(path.join(specsDir, cap, 'spec.md'))) {
        if (!map.has(cap)) map.set(cap, []);
        map.get(cap).push(name);
      }
    }
  }
  return map;
}

const isTestFile = (f) => /(^|\/)tests?(\/|$)|\.test\.|_test\.|\.spec\./i.test(f);
const isSourceFile = (f) => /^(src|lib|app|bin|packages)\//i.test(f) && !isTestFile(f) && !/\.md$/i.test(f);

export function analyzeDrift(cwd, opts = {}) {
  const gitRoot = gitOk(cwd, ['rev-parse', '--show-toplevel']);
  const root = gitRoot || path.resolve(cwd);
  const specsRoot = path.join(root, 'docs', 'specs');
  const repoFiles = listRepoFiles(root);
  const activeByCap = loadActiveChangesByCap(root);

  const allCaps = fs.existsSync(specsRoot)
    ? fs.readdirSync(specsRoot).filter((d) => fs.existsSync(path.join(specsRoot, d, 'spec.md'))).sort()
    : [];
  if (opts.capability && !allCaps.includes(opts.capability)) {
    throw new CliError(4, `Unknown capability "${opts.capability}" (not found under docs/specs/)`);
  }

  const dirty = gitRoot
    ? [
        ...(gitOk(root, ['diff', '--name-only']) ?? '').split('\n'),
        ...(gitOk(root, ['diff', '--cached', '--name-only']) ?? '').split('\n'),
        ...(gitOk(root, ['ls-files', '--others', '--exclude-standard']) ?? '').split('\n'),
      ].filter(Boolean)
    : [];

  const parsedAll = new Map();
  for (const cap of allCaps) {
    const specRel = `docs/specs/${cap}/spec.md`;
    const parsed = parseSpecFile(fs.readFileSync(path.join(root, specRel), 'utf8'));
    parsedAll.set(cap, { specRel, ...parsed });
  }

  const selectedCaps = opts.capability ? [opts.capability] : allCaps;
  const capabilities = [];

  for (const cap of selectedCaps) {
    const s = parsedAll.get(cap);
    const active = activeByCap.get(cap) ?? [];
    let drifted_files = [];
    let spec_commit = null;
    if (gitRoot && s.paths.length) {
      spec_commit = gitOk(root, ['log', '-1', '--format=%H', '--', s.specRel]) || null;
      const sinceCommit = spec_commit
        ? (gitOk(root, ['diff', '--name-only', `${spec_commit}..HEAD`]) ?? '').split('\n').filter(Boolean)
        : [];
      const candidates = [...new Set([...sinceCommit, ...dirty])].filter((f) => f !== s.specRel);
      drifted_files = candidates.filter((f) => matchAny(s.paths, f)).sort();
    }
    capabilities.push({
      capability: cap,
      spec_file: s.specRel,
      prefix: s.prefix,
      paths: s.paths,
      requirements_count: s.requirements.length,
      scenarios_count: s.scenarios.length,
      retired: s.retired,
      next_id: s.next_id,
      active_changes: active,
      spec_commit,
      drifted: drifted_files.length > 0,
      drifted_files,
    });
  }

  const allMappedGlobs = [...parsedAll.values()].flatMap((s) => s.paths);
  const unmapped_files = repoFiles.filter((f) => isSourceFile(f) && (!allMappedGlobs.length || !matchAny(allMappedGlobs, f)));

  let coverage = null;
  if (opts.checkCoverage) {
    const allLivingScenarios = new Set([...parsedAll.values()].flatMap((s) => s.scenarios.map((x) => x.id)));
    const allRetiredIds = new Set([...parsedAll.values()].flatMap((s) => s.retired));
    const cited = new Map();
    const orphaned_citations = [];
    for (const file of repoFiles.filter(isTestFile)) {
      const abs = path.join(root, file);
      let text = '';
      try {
        if (fs.statSync(abs).size > 5 * 1024 * 1024) continue;
        text = fs.readFileSync(abs, 'utf8');
      } catch {
        continue;
      }
      const foundInFile = new Set(text.match(/\b[A-Z][A-Z0-9]{1,9}-\d{3,}\.S\d+\b/g) ?? []);
      for (const m of text.matchAll(/\b([A-Z][A-Z0-9]{1,9}-\d{3,})\.S(\d+)\s*[–—-]\s*S?(\d+)\b/g)) {
        for (let n = Number(m[2]); n <= Number(m[3]) && n < Number(m[2]) + 50; n++) foundInFile.add(`${m[1]}.S${n}`);
      }
      for (const id of [...foundInFile].sort()) {
        if (!cited.has(id)) cited.set(id, []);
        cited.get(id).push(file);
        if (!allLivingScenarios.has(id)) {
          const reqPart = id.split('.')[0];
          const reason = allRetiredIds.has(id) || allRetiredIds.has(reqPart) ? 'retired' : 'missing';
          orphaned_citations.push({ id, file, reason });
        }
      }
    }

    const scopedScenarios = selectedCaps.flatMap((cap) => parsedAll.get(cap).scenarios.map((x) => x.id));
    const covered = scopedScenarios.filter((id) => cited.has(id)).map((id) => ({ id, files: cited.get(id) }));
    const uncovered = scopedScenarios.filter((id) => !cited.has(id));
    coverage = {
      total_scenarios: scopedScenarios.length,
      covered_count: covered.length,
      uncovered_count: uncovered.length,
      covered,
      uncovered,
      orphaned_citations: orphaned_citations.sort((a, b) => a.id.localeCompare(b.id) || a.file.localeCompare(b.file)),
    };
  }

  return {
    ok: true,
    root,
    git: !!gitRoot,
    capabilities,
    unmapped_files,
    ...(coverage ? { coverage } : {}),
  };
}

const USAGE = `drift.mjs [--capability <cap>] [--check-coverage] [--json] [--version]`;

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
    const out = analyzeDrift(process.cwd(), opts);
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(out)}\n`);
    } else {
      process.stdout.write(`capabilities: ${out.capabilities.length} · unmapped_files: ${out.unmapped_files.length}\n`);
      for (const c of out.capabilities) {
        process.stdout.write(`  ${c.capability} (${c.prefix ?? 'no-prefix'}) — drifted: ${c.drifted ? c.drifted_files.join(', ') : 'no'}${c.active_changes.length ? ` [active: ${c.active_changes.join(', ')}]` : ''}\n`);
      }
      if (out.coverage) {
        process.stdout.write(`coverage: ${out.coverage.covered_count}/${out.coverage.total_scenarios} · orphaned: ${out.coverage.orphaned_citations.length}\n`);
      }
    }
  } catch (err) {
    const code = err instanceof CliError ? err.code : 4;
    if (jsonMode) process.stdout.write(`${JSON.stringify({ ok: false, code, error: err.message })}\n`);
    else process.stderr.write(`drift: ${err.message}\n`);
    process.exit(code);
  }
}
