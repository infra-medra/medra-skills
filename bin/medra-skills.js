#!/usr/bin/env node
// medra-skills: lists the skills in this package and copies them into an agent's skills directory.
// Zero dependencies. Exit codes: 0 ok, 1 refused (files it did not write), 2 usage, 4 environment.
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

// Where each runtime reads skills. `.agents/skills` is also read by other agents that follow the Agent Skills layout.
const TARGETS = {
  claude: { project: '.claude/skills', global: path.join(os.homedir(), '.claude', 'skills') },
  antigravity: { project: '.agents/skills', global: path.join(os.homedir(), '.gemini', 'config', 'skills') },
};

class CliError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const version = () => JSON.parse(fs.readFileSync(path.join(pkgRoot, 'package.json'), 'utf8')).version;
const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]))
    .sort();
}

function frontmatter(file) {
  const m = fs.readFileSync(file, 'utf8').match(/^---\n([\s\S]*?)\n---\n/);
  if (!m) return {};
  const out = {};
  for (const line of m[1].split('\n')) {
    const kv = line.match(/^([a-z-]+):\s*(.*)$/);
    if (kv) out[kv[1]] = kv[2].replace(/^"(.*)"$/, '$1');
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

function pruneEmpty(dir, stop) {
  while (dir.startsWith(stop + path.sep) && fs.existsSync(dir) && fs.readdirSync(dir).length === 0) {
    fs.rmdirSync(dir);
    dir = path.dirname(dir);
  }
}

export function installSkill(name, base, { force = false } = {}) {
  const src = path.join(skillsRoot, name);
  if (!fs.existsSync(path.join(src, 'SKILL.md'))) throw new CliError(2, `unknown skill: ${name} (see \`medra-skills list\`)`);
  const dest = path.join(base, name);
  const manifestFile = path.join(dest, MANIFEST);
  const previous = fs.existsSync(manifestFile) ? JSON.parse(fs.readFileSync(manifestFile, 'utf8')).files ?? {} : {};

  const files = walk(src).map((f) => [path.relative(src, f), fs.readFileSync(f)]);
  if (!force) {
    // A file is ours to replace only when the previous install wrote it and nobody edited it since.
    const foreign = files
      .map(([rel]) => rel)
      .filter((rel) => {
        const target = path.join(dest, rel);
        return fs.existsSync(target) && previous[rel] !== sha256(fs.readFileSync(target));
      });
    if (foreign.length) {
      throw new CliError(1, `${dest}: ${foreign.length} file(s) exist that medra-skills did not write or that were edited (${foreign.slice(0, 5).join(', ')}); use --force to replace`);
    }
  }
  for (const [rel, content] of files) {
    const target = path.join(dest, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
    if (rel.startsWith('scripts/') && /\.(m?js|sh)$/.test(rel)) fs.chmodSync(target, 0o755);
  }
  const manifest = { skill: name, package_version: version(), files: Object.fromEntries(files.map(([rel, c]) => [rel, sha256(c)])) };
  for (const rel of Object.keys(previous)) {
    if (manifest.files[rel]) continue;
    const stale = safeJoin(dest, rel);
    if (!stale) continue;
    fs.rmSync(stale, { force: true });
    pruneEmpty(path.dirname(stale), dest);
  }
  fs.writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
  return { skill: name, path: dest, files: files.length };
}

function parseArgs(argv) {
  const args = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { args._.push(a); continue; }
    const [key, inline] = a.slice(2).split('=', 2);
    if (['global', 'force', 'json', 'version', 'help'].includes(key)) args.flags[key] = true;
    else if (inline !== undefined) args.flags[key] = inline;
    else if (i + 1 < argv.length) args.flags[key] = argv[++i];
    else throw new CliError(2, `--${key} needs a value`);
  }
  return args;
}

const USAGE = `medra-skills <command>

  list                                   List the skills in this package
  install [skill…] --target <t>[,<t>]    Copy skills (default: all) into an agent's skills directory
          [--global] [--force] [--dir <project>]
          targets: ${Object.keys(TARGETS).join(', ')}
  --version                              Print the package version`;

export function main(argv, out = process.stdout) {
  const args = parseArgs(argv);
  const json = args.flags.json;
  if (args.flags.version) { out.write(`${version()}\n`); return 0; }
  const [cmd, ...rest] = args._;
  if (!cmd || args.flags.help) { out.write(`${USAGE}\n`); return cmd ? 0 : 2; }

  if (cmd === 'list') {
    const skills = listSkills();
    out.write(json ? `${JSON.stringify({ ok: true, skills })}\n` : skills.map((s) => `${s.name}  ${s.description}`).join('\n') + '\n');
    return 0;
  }
  if (cmd === 'install') {
    if (!args.flags.target) throw new CliError(2, `install needs --target (${Object.keys(TARGETS).join(', ')})`);
    const targets = String(args.flags.target).split(',').map((t) => t.trim()).filter(Boolean);
    for (const t of targets) if (!TARGETS[t]) throw new CliError(2, `unknown target: ${t}`);
    const names = rest.length ? rest : listSkills().map((s) => s.name);
    const project = path.resolve(args.flags.dir ?? process.cwd());
    const installed = [];
    for (const t of targets) {
      const base = args.flags.global ? TARGETS[t].global : path.join(project, TARGETS[t].project);
      for (const name of names) installed.push({ target: t, ...installSkill(name, base, { force: args.flags.force }) });
    }
    out.write(json ? `${JSON.stringify({ ok: true, version: version(), installed })}\n`
      : installed.map((i) => `installed ${i.skill} (${i.files} files) → ${i.path}`).join('\n') + '\n');
    return 0;
  }
  throw new CliError(2, `unknown command: ${cmd}`);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (err) {
    if (!(err instanceof CliError)) throw err;
    process.stderr.write(`medra-skills: ${err.message}\n`);
    process.exitCode = err.code;
  }
}
