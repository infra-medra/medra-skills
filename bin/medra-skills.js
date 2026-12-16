#!/usr/bin/env node
// medra-skills: lists, installs, uninstalls, and checks status/health of skills in this catalog.
// Zero dependencies. Exit codes: 0 ok, 1 refused/unhealthy, 2 usage, 4 environment.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.join(here, '..');
// The catalog lives in catalog-skills/, not skills/, so agents working on this repo do not load the published skills as their own.
const skillsRoot = path.join(pkgRoot, 'catalog-skills');
const MANIFEST = '.medra-skills.json';

// Where each runtime reads skills. `.agents/skills` is shared by multiple Agent Skills runtimes.
export const TARGETS = {
  claude: { project: '.claude/skills', global: path.join(os.homedir(), '.claude', 'skills') },
  antigravity: { project: '.agents/skills', global: path.join(os.homedir(), '.gemini', 'config', 'skills') },
  agents: { project: '.agents/skills', global: path.join(os.homedir(), '.agents', 'skills') },
  codex: { project: '.agents/skills', global: path.join(os.homedir(), '.codex', 'skills') },
  cursor: { project: '.cursor/skills', global: path.join(os.homedir(), '.cursor', 'skills') },
  copilot: {
    project: '.github/skills', global: path.join(os.homedir(), '.copilot', 'skills'),
    // Instructions Copilot loads in every session. A skill's `integrations/copilot.instructions.md`
    // goes there as `<skill>.instructions.md`, a file of its own, never an edit to the user's.
    instructions: { project: '.github/instructions', global: path.join(os.homedir(), '.copilot', 'instructions') },
  },
  kiro: { project: '.kiro/skills', global: path.join(os.homedir(), '.kiro', 'skills') },
};

export class CliError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const version = () => JSON.parse(fs.readFileSync(path.join(pkgRoot, 'package.json'), 'utf8')).version;
const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]))
    .sort();
}

/** Parse YAML frontmatter scalars including folded (`>`, `>-`, `>+`) and literal (`|`, `|-`, `|+`) blocks. */
export function frontmatter(file) {
  return parseFrontmatter(fs.readFileSync(file, 'utf8'));
}

/** Same as frontmatter(), on text already in memory (e.g. a git blob). */
export function parseFrontmatter(text) {
  const raw = String(text).replace(/\r\n/g, '\n');
  const m = raw.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  if (!m) return {};
  const lines = m[1].split('\n');
  const out = {};
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const kv = line.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1];
    const rest = kv[2].trim();
    const blk = rest.match(/^([>|])([+-]?)$/);
    if (blk) {
      const style = blk[1];
      const blockLines = [];
      let baseIndent = null;
      while (i + 1 < lines.length) {
        const next = lines[i + 1];
        if (!next.trim()) {
          blockLines.push('');
          i++;
          continue;
        }
        const ind = next.match(/^(\s+)/);
        if (!ind) break;
        if (baseIndent === null) baseIndent = ind[1].length;
        if (ind[1].length < baseIndent) break;
        blockLines.push(next.slice(baseIndent));
        i++;
      }
      while (blockLines.length && blockLines[blockLines.length - 1] === '') blockLines.pop();
      if (style === '|') {
        out[key] = blockLines.join('\n');
      } else {
        const paras = [];
        let buf = [];
        for (const bl of blockLines) {
          if (bl === '') {
            if (buf.length) { paras.push(buf.join(' ')); buf = []; }
            else paras.push('');
          } else {
            buf.push(bl);
          }
        }
        if (buf.length) paras.push(buf.join(' '));
        out[key] = paras.join('\n').trim();
      }
    } else if (/^"(.*)"$/.test(rest)) {
      out[key] = rest.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    } else if (/^'(.*)'$/.test(rest)) {
      out[key] = rest.slice(1, -1).replace(/''/g, "'");
    } else {
      // Indented lines after the key: a one-level map (`metadata:` + `  author: x`) or the
      // continuation of a plain multi-line scalar (`description:` + indented text).
      const cont = [];
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) cont.push(lines[++i].trim());
      if (!cont.length) out[key] = rest;
      else if (!rest && cont.every((l) => /^[a-zA-Z0-9_-]+:(\s|$)/.test(l))) {
        out[key] = Object.fromEntries(cont.map((l) => {
          const [, k, v] = l.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
          return [k, v.replace(/^"(.*)"$|^'(.*)'$/, '$1$2')];
        }));
      } else out[key] = [rest, ...cont].filter(Boolean).join(' ');
    }
  }
  return out;
}

export function listSkills() {
  if (!fs.existsSync(skillsRoot)) return [];
  return fs.readdirSync(skillsRoot, { withFileTypes: true })
    .filter((e) => e.isDirectory() && fs.existsSync(path.join(skillsRoot, e.name, 'SKILL.md')))
    .map((e) => {
      const fm = frontmatter(path.join(skillsRoot, e.name, 'SKILL.md'));
      return { name: e.name, description: fm.description ?? '', version: fm.version ?? null };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Resolve `relative` under `base`, refusing anything that escapes it (a tampered manifest must not delete outside). */
function safeJoin(base, relative) {
  const full = path.resolve(base, relative);
  return full.startsWith(path.resolve(base) + path.sep) ? full : null;
}

function pruneEmpty(dir, stop, includeStop = false) {
  const resolvedStop = path.resolve(stop);
  let cur = path.resolve(dir);
  while ((cur.startsWith(resolvedStop + path.sep) || (includeStop && cur === resolvedStop))
    && fs.existsSync(cur) && fs.readdirSync(cur).length === 0) {
    fs.rmdirSync(cur);
    if (cur === resolvedStop) break;
    cur = path.dirname(cur);
  }
}

/** The integration files a skill ships for a target: [destination path, content]. */
function integrationFiles(name, src, entry) {
  const out = [];
  for (const t of entry?.targets ?? []) {
    const dir = entry.instructionsDirs?.[t];
    const file = path.join(src, 'integrations', `${t}.instructions.md`);
    if (dir && fs.existsSync(file)) out.push([path.join(dir, `${name}.instructions.md`), fs.readFileSync(file)]);
  }
  return out;
}

export function installSkill(name, base, { force = false, entry = null } = {}) {
  const src = path.join(skillsRoot, name);
  if (!fs.existsSync(path.join(src, 'SKILL.md'))) throw new CliError(2, `unknown skill: ${name} (see \`medra-skills list\`)`);
  const dest = safeJoin(base, name);
  if (!dest) throw new CliError(2, `invalid skill name: ${name}`);
  const manifestFile = path.join(dest, MANIFEST);
  const previous = fs.existsSync(manifestFile) ? JSON.parse(fs.readFileSync(manifestFile, 'utf8')).files ?? {} : {};

  // integrations/ holds files for the agent's own config (installed beside the skill, below), not skill content.
  const files = walk(src).map((f) => [path.relative(src, f).split(path.sep).join('/'), fs.readFileSync(f)]).filter(([rel]) => !rel.startsWith('integrations/'));
  // The manifest keeps integration paths relative to the skill folder, so a moved checkout still matches.
  const prevIntegrations = Object.fromEntries(Object.entries(fs.existsSync(manifestFile) ? JSON.parse(fs.readFileSync(manifestFile, 'utf8')).integrations ?? {} : {}).map(([rel, h]) => [path.resolve(dest, rel), h]));
  const integrations = integrationFiles(name, src, entry);
  if (!force) {
    const foreign = integrations.map(([file]) => file).filter((file) => fs.existsSync(file) && prevIntegrations[file] !== sha256(fs.readFileSync(file)));
    if (foreign.length) throw new CliError(1, `${foreign[0]}: exists and medra-skills did not write it, or it was edited; use --force to replace`);
  }
  const newSet = new Set(files.map(([rel]) => rel));
  if (!force) {
    // A file is ours to replace or remove only when the previous install wrote it and nobody edited it since.
    const foreign = files
      .map(([rel]) => rel)
      .filter((rel) => {
        const target = path.join(dest, rel);
        return fs.existsSync(target) && previous[rel] !== sha256(fs.readFileSync(target));
      });
    const editedStale = Object.keys(previous)
      .filter((rel) => !newSet.has(rel))
      .filter((rel) => {
        const target = safeJoin(dest, rel);
        return target && fs.existsSync(target) && previous[rel] !== sha256(fs.readFileSync(target));
      });
    const conflicts = [...foreign, ...editedStale];
    if (conflicts.length) {
      throw new CliError(1, `${dest}: ${conflicts.length} file(s) exist that medra-skills did not write or that were edited (${conflicts.slice(0, 5).join(', ')}); use --force to replace`);
    }
  }
  for (const [rel, content] of files) {
    const target = path.join(dest, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
    if (rel.startsWith('scripts/') && /\.(m?js|sh)$/.test(rel)) fs.chmodSync(target, 0o755);
  }
  for (const [file, content] of integrations) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  const manifest = { skill: name, package_version: version(), files: Object.fromEntries(files.map(([rel, c]) => [rel, sha256(c)])) };
  if (integrations.length) manifest.integrations = Object.fromEntries(integrations.map(([file, c]) => [path.relative(dest, file).split(path.sep).join('/'), sha256(c)]));
  for (const rel of Object.keys(previous)) {
    if (manifest.files[rel]) continue;
    const stale = safeJoin(dest, rel);
    if (!stale) continue;
    fs.rmSync(stale, { force: true });
    pruneEmpty(path.dirname(stale), dest);
  }
  fs.writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
  return { skill: name, path: dest, files: files.length, ...(integrations.length ? { integrations: integrations.map(([file]) => file) } : {}) };
}

export function uninstallSkill(name, base, { force = false } = {}) {
  const dest = safeJoin(base, name);
  if (!dest) throw new CliError(2, `invalid skill name: ${name}`);
  if (!fs.existsSync(dest)) throw new CliError(1, `${dest}: skill "${name}" is not installed`);
  const manifestFile = path.join(dest, MANIFEST);
  if (!fs.existsSync(manifestFile)) {
    if (!force) throw new CliError(1, `${dest}: no ${MANIFEST} manifest; use --force to remove`);
    if (!fs.existsSync(path.join(dest, 'SKILL.md'))) {
      throw new CliError(1, `${dest}: refuses to remove directory without SKILL.md`);
    }
    fs.rmSync(dest, { recursive: true, force: true });
    return { skill: name, path: dest, files: null };
  }
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  const previous = manifest.files ?? {};
  const tracked = Object.keys(previous);
  const integrations = Object.fromEntries(Object.entries(manifest.integrations ?? {}).map(([rel, h]) => [path.resolve(dest, rel), h]));
  if (!force) {
    const editedIntegrations = Object.entries(integrations).filter(([file, hash]) => fs.existsSync(file) && sha256(fs.readFileSync(file)) !== hash).map(([file]) => file);
    if (editedIntegrations.length) throw new CliError(1, `${editedIntegrations[0]}: edited since install; use --force to remove`);
  }
  if (!force) {
    const modified = tracked.filter((rel) => {
      const target = safeJoin(dest, rel);
      return target && fs.existsSync(target) && previous[rel] !== sha256(fs.readFileSync(target));
    });
    const untracked = walk(dest)
      .map((f) => path.relative(dest, f).split(path.sep).join('/'))
      .filter((rel) => rel !== MANIFEST && !Object.hasOwn(previous, rel));
    const problems = [...modified, ...untracked];
    if (problems.length) {
      throw new CliError(1, `${dest}: ${problems.length} modified or untracked file(s) (${problems.slice(0, 5).join(', ')}); use --force to remove`);
    }
  }
  for (const rel of tracked) {
    const target = safeJoin(dest, rel);
    if (!target) continue;
    fs.rmSync(target, { force: true });
    pruneEmpty(path.dirname(target), dest);
  }
  for (const file of Object.keys(integrations)) {
    fs.rmSync(file, { force: true });
    pruneEmpty(path.dirname(file), path.dirname(path.dirname(file)));
  }
  fs.rmSync(manifestFile, { force: true });
  if (force) fs.rmSync(dest, { recursive: true, force: true });
  else pruneEmpty(dest, dest, true);
  return { skill: name, path: dest, files: tracked.length };
}

export function statusSkills(bases) {
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  const nodeOk = nodeMajor >= 20;
  const pkgVersion = version();
  const catalog = new Map(listSkills().map((s) => [s.name, s]));
  const skills = [];

  for (const entry of bases) {
    const base = path.resolve(entry.base);
    if (!fs.existsSync(base)) continue;
    const dirs = fs.readdirSync(base, { withFileTypes: true }).filter((e) => e.isDirectory()).sort((a, b) => a.name.localeCompare(b.name));
    for (const d of dirs) {
      const dest = path.join(base, d.name);
      const manifestFile = path.join(dest, MANIFEST);
      const hasManifest = fs.existsSync(manifestFile);
      const isCatalog = catalog.has(d.name);
      if (!hasManifest && !isCatalog) continue;
      if (!hasManifest) {
        if (!fs.existsSync(path.join(dest, 'SKILL.md'))) continue;
        skills.push({
          skill: d.name,
          target: entry.target,
          path: dest,
          status: 'unmanaged',
          installed_version: null,
          catalog_version: catalog.get(d.name)?.version ?? null,
          modified: [],
          missing: [],
        });
        continue;
      }
      const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
      const files = manifest.files ?? {};
      const modified = [];
      const missing = [];
      for (const [rel, expected] of Object.entries(files)) {
        const full = safeJoin(dest, rel);
        if (!full || !fs.existsSync(full)) missing.push(rel);
        else if (sha256(fs.readFileSync(full)) !== expected) modified.push(rel);
      }
      for (const [rel, expected] of Object.entries(manifest.integrations ?? {})) {
        const file = path.resolve(dest, rel);
        if (!fs.existsSync(file)) missing.push(rel);
        else if (sha256(fs.readFileSync(file)) !== expected) modified.push(rel);
      }
      const installedVersion = manifest.package_version ?? null;
      const status = (modified.length || missing.length) ? 'modified'
        : manifest.origin === 'external' ? 'external'
        : !isCatalog ? 'orphan'
        : installedVersion !== pkgVersion ? 'outdated'
        : 'up-to-date';
      skills.push({
        skill: d.name,
        target: entry.target,
        path: dest,
        status,
        installed_version: installedVersion,
        catalog_version: catalog.get(d.name)?.version ?? null,
        modified,
        missing,
      });
    }
  }

  const healthy = nodeOk && skills.every((s) => s.status !== 'modified' && s.status !== 'unmanaged' && s.missing.length === 0);
  return {
    ok: healthy,
    node: { version: process.version, major: nodeMajor, ok: nodeOk },
    version: pkgVersion,
    skills,
  };
}

const BOOL_FLAGS = new Set(['global', 'force', 'json', 'version', 'help']);
const VAL_FLAGS = new Set(['target', 'dir', 'dest']);

function parseArgs(argv) {
  const args = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { args._.push(...argv.slice(i + 1)); break; }
    if (a === '-h') { args.flags.help = true; continue; }
    if (a === '-v' || a === '-V') { args.flags.version = true; continue; }
    if (!a.startsWith('-')) { args._.push(a); continue; }
    if (!a.startsWith('--')) throw new CliError(2, `unknown option: ${a}`);
    const eq = a.indexOf('=');
    const key = eq >= 0 ? a.slice(2, eq) : a.slice(2);
    const inline = eq >= 0 ? a.slice(eq + 1) : undefined;
    if (BOOL_FLAGS.has(key)) {
      if (inline !== undefined) throw new CliError(2, `--${key} does not take a value`);
      args.flags[key] = true;
    } else if (VAL_FLAGS.has(key)) {
      if (inline !== undefined) args.flags[key] = inline;
      else if (i + 1 < argv.length) args.flags[key] = argv[++i];
      else throw new CliError(2, `--${key} needs a value`);
    } else {
      throw new CliError(2, `unknown option: --${key}`);
    }
  }
  return args;
}

function resolveBases(flags, { required = false, command = 'install' } = {}) {
  const project = path.resolve(flags.dir ?? process.cwd());
  const raw = [];
  if (flags.target) {
    const targets = String(flags.target).split(',').map((t) => t.trim()).filter(Boolean);
    for (const t of targets) {
      if (!Object.hasOwn(TARGETS, t)) throw new CliError(2, `unknown target: ${t}`);
      raw.push({ target: t, base: flags.global ? TARGETS[t].global : path.join(project, TARGETS[t].project) });
    }
  }
  const instructionsDir = (t) => (TARGETS[t]?.instructions ? (flags.global ? TARGETS[t].instructions.global : path.join(project, TARGETS[t].instructions.project)) : null);
  if (flags.dest) {
    raw.push({ target: 'custom', base: path.resolve(project, flags.dest) });
  }
  if (!raw.length) {
    if (required) throw new CliError(2, `${command} needs --target (${Object.keys(TARGETS).join(', ')}) or --dest <dir>`);
    for (const [t, dirs] of Object.entries(TARGETS)) {
      raw.push({ target: t, base: flags.global ? dirs.global : path.join(project, dirs.project) });
    }
  }
  const byBase = new Map();
  for (const item of raw) {
    const resolved = path.resolve(item.base);
    if (byBase.has(resolved)) {
      const prev = byBase.get(resolved);
      if (!prev.targets.includes(item.target)) prev.targets.push(item.target);
      prev.target = prev.targets.join(',');
      if (instructionsDir(item.target)) prev.instructionsDirs[item.target] = instructionsDir(item.target);
    } else {
      const dirs = instructionsDir(item.target) ? { [item.target]: instructionsDir(item.target) } : {};
      byBase.set(resolved, { target: item.target, targets: [item.target], base: resolved, instructionsDirs: dirs });
    }
  }
  return [...byBase.values()];
}

const USAGE = `medra-skills <command>

  list                                   List the skills in this package
  install [skill…] [--target <t>[,<t>] | --dest <dir>] [--global] [--force] [--dir <project>]
  uninstall [skill…] [--target <t>[,<t>] | --dest <dir>] [--global] [--force] [--dir <project>]
  status [--target <t>[,<t>] | --dest <dir>] [--global] [--dir <project>]
  doctor [--target <t>[,<t>] | --dest <dir>] [--global] [--dir <project>]
                                         targets: ${Object.keys(TARGETS).join(', ')}
  -v, --version                          Print the package version

  tech | stack | profile …               Technology skills from external sources (experimental);
                                         see \`medra-skills tech help\`
  mcp …                                  MCP servers across agents (experimental); see \`medra-skills mcp help\``;

// Technology skills (external sources) live in lib/tech and load only when one of these commands is used,
// so the bundled-catalog commands below keep their behaviour, startup cost and output.
export const TECH_NAMESPACES = new Set(['tech', 'stack', 'profile']);

export function main(argv, out = process.stdout) {
  if (TECH_NAMESPACES.has(argv[0])) {
    return import('../lib/tech/cli.js').then((m) => m.run(argv, { out, err: process.stderr }));
  }
  if (argv[0] === 'mcp') {
    return import('../lib/mcp/cli.js').then((m) => m.run(argv, { out, err: process.stderr }));
  }
  const args = parseArgs(argv);
  const json = !!args.flags.json;
  if (args.flags.version) { out.write(`${version()}\n`); return 0; }
  const [cmd, ...rest] = args._;
  if (args.flags.help) { out.write(`${USAGE}\n`); return 0; }
  if (!cmd) { out.write(`${USAGE}\n`); return 2; }

  if (cmd === 'list') {
    const skills = listSkills();
    out.write(json ? `${JSON.stringify({ ok: true, skills })}\n` : skills.map((s) => `${s.name}  ${s.description}`).join('\n') + '\n');
    return 0;
  }
  if (cmd === 'install') {
    const bases = resolveBases(args.flags, { required: true, command: 'install' });
    const names = rest.length ? rest : listSkills().map((s) => s.name);
    const installed = [];
    for (const b of bases) {
      for (const name of names) installed.push({ target: b.target, ...installSkill(name, b.base, { force: !!args.flags.force, entry: b }) });
    }
    out.write(json ? `${JSON.stringify({ ok: true, version: version(), installed })}\n`
      : installed.map((i) => `installed ${i.skill} (${i.files} files) → ${i.path}${i.integrations ? `\n  + ${i.integrations.join('\n  + ')}` : ''}`).join('\n') + '\n');
    return 0;
  }
  if (cmd === 'uninstall') {
    const bases = resolveBases(args.flags, { required: true, command: 'uninstall' });
    const catalogNames = listSkills().map((s) => s.name);
    const uninstalled = [];
    for (const b of bases) {
      const names = rest.length ? rest : catalogNames.filter((n) => fs.existsSync(path.join(b.base, n)));
      for (const name of names) uninstalled.push({ target: b.target, ...uninstallSkill(name, b.base, { force: !!args.flags.force }) });
    }
    out.write(json ? `${JSON.stringify({ ok: true, uninstalled })}\n`
      : (uninstalled.length ? uninstalled.map((u) => `uninstalled ${u.skill} → ${u.path}`).join('\n') : '(nothing installed)') + '\n');
    return 0;
  }
  if (cmd === 'status' || cmd === 'doctor') {
    const bases = resolveBases(args.flags, { required: false, command: cmd });
    const report = statusSkills(bases);
    if (json) {
      out.write(`${JSON.stringify(report)}\n`);
    } else {
      const lines = [];
      if (cmd === 'doctor') lines.push(`node ${report.node.version} (${report.node.ok ? 'ok' : 'requires >= 20'})`);
      if (!report.skills.length) lines.push('(no installed medra skills found)');
      for (const s of report.skills) {
        const ver = s.installed_version ? `${s.installed_version} -> ${s.catalog_version}` : `unmanaged (catalog ${s.catalog_version})`;
        const extra = [
          s.modified.length ? `modified: ${s.modified.join(', ')}` : '',
          s.missing.length ? `missing: ${s.missing.join(', ')}` : '',
        ].filter(Boolean).join('; ');
        lines.push(`${s.skill} [${s.target}] ${s.status} (${ver}) — ${s.path}${extra ? ` (${extra})` : ''}`);
      }
      out.write(`${lines.join('\n')}\n`);
    }
    return cmd === 'doctor' && !report.ok ? 1 : 0;
  }
  throw new CliError(2, `unknown command: ${cmd}`);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const fail = (err) => {
    if (!(err instanceof CliError)) throw err;
    process.stderr.write(`medra-skills: ${err.message}\n`);
    process.exitCode = err.code;
  };
  try {
    const result = main(process.argv.slice(2));
    if (result instanceof Promise) result.then((code) => { process.exitCode = code; }, fail);
    else process.exitCode = result;
  } catch (err) {
    fail(err);
  }
}
