#!/usr/bin/env node
// A/B eval of lean-sdd on Claude Code. Spends real usage: see README.md.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { gradeRun, parseTranscript } from './grade.mjs';
import { TASKS } from './tasks.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const SKILL = 'catalog-skills/lean-sdd';
const SHELL = 'python3 python node ls cat mkdir grep rg find sed head tail wc echo pwd test cd printf diff touch rm cp mv true'.split(' ');
const ALLOWED = ['Read', 'Edit', 'Write', 'Glob', 'Grep', 'Skill', ...SHELL.map((c) => `Bash(${c}:*)`), ...['status', 'diff', 'log', 'show'].map((c) => `Bash(git ${c}:*)`)];

const { values: opt } = parseArgs({
  options: {
    arms: { type: 'string' },
    tasks: { type: 'string', default: TASKS.map((t) => t.id).join(',') },
    reps: { type: 'string', default: '3' },
    model: { type: 'string', default: 'claude-sonnet-5-5' },
    concurrency: { type: 'string', default: '4' },
    out: { type: 'string', default: path.join(os.tmpdir(), 'lean-sdd-eval') },
    'max-usd': { type: 'string', default: '2' },
    'dry-run': { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
});
if (opt.help) {
  console.log('usage: run-eval.mjs [--arms baseline,<git ref>,local] [--tasks 01,06] [--reps 3] [--model <id>] [--concurrency 4] [--out <dir>] [--max-usd 2] [--dry-run]');
  process.exit(0);
}

const die = (msg) => { console.error(`ERROR: ${msg}`); process.exit(2); };
const count = (name) => (/^[1-9]\d*$/.test(opt[name]) ? Number(opt[name]) : die(`--${name} must be a positive integer`));
function sh(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  if (r.status !== 0) die(`${cmd} ${args.join(' ')}: ${r.stderr || r.error?.message}`);
  return r.stdout;
}

function hashDir(dir) {
  const h = createHash('sha256');
  for (const e of fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((x) => x.isFile()).map((x) => path.relative(dir, path.join(x.parentPath ?? x.path, x.name))).sort()) {
    h.update(`${e}\0`).update(fs.readFileSync(path.join(dir, e)));
  }
  return h.digest('hex').slice(0, 8);
}

// Snapshot of the skill for an arm. Its content hash is in the folder name, so an edited skill never reuses old runs.
function prepareArm(name) {
  if (name === 'baseline') return { name, key: name, skill: null };
  const tmp = fs.mkdtempSync(path.join(OUT, 'skill-'));
  if (name === 'local') fs.cpSync(path.join(ROOT, SKILL), tmp, { recursive: true });
  else {
    const tar = path.join(tmp, '.skill.tar');
    sh('git', ['archive', '-o', tar, `${sh('git', ['rev-parse', '--verify', '--end-of-options', `${name}^{commit}`], { cwd: ROOT }).trim()}:${SKILL}`], { cwd: ROOT });
    sh('tar', ['-xf', tar, '-C', tmp]);
    fs.rmSync(tar);
  }
  const key = `${name.replace(/[^\w.-]/g, '_')}-${hashDir(tmp)}`;
  const skill = path.join(OUT, 'skills', key);
  fs.rmSync(skill, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(skill), { recursive: true });
  fs.renameSync(tmp, skill);
  return { name, key, skill };
}

function runAgent(task, arm, dir, log) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.cpSync(path.join(HERE, 'fixtures', task.id), dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '.gitignore'), '__pycache__/\n');
  if (arm.skill) fs.cpSync(arm.skill, path.join(dir, '.claude', 'skills', 'lean-sdd'), { recursive: true });
  const git = (...a) => sh('git', ['-c', 'user.name=Eval', '-c', 'user.email=eval@localhost', '-c', 'commit.gpgsign=false', ...a], { cwd: dir });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'init');
  const prompt = (arm.skill ? 'Use the lean-sdd skill. ' : '') + task.prompt;
  // `--setting-sources project` keeps the user's own skills, hooks and CLAUDE.md out: an installed lean-sdd would reach the baseline.
  const args = ['-p', prompt, '--model', opt.model, '--setting-sources', 'project', '--strict-mcp-config', '--no-session-persistence',
    '--output-format', 'stream-json', '--verbose', '--max-budget-usd', opt['max-usd'], '--permission-mode', 'acceptEdits', '--allowedTools', ALLOWED.join(' ')];
  return new Promise((resolve) => {
    const out = fs.openSync(log, 'w');
    const err = fs.openSync(`${log}.err`, 'w');
    const child = spawn('claude', args, { cwd: dir, stdio: ['ignore', out, err], timeout: 900_000 });
    const done = () => { for (const fd of [out, err]) fs.closeSync(fd); resolve(); };
    child.once('error', done);
    child.once('close', done);
  });
}

const median = (xs) => { const s = xs.toSorted((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

function report(rows) {
  const lines = ['| Task | Arm | Pass | Stopped to ask | Test first | Spec valid | First check failed | Review run | Cost (median, range) | Input tok | Output tok | Turns |', '|---|---|---|---|---|---|---|---|---|---|---|---|'];
  for (const task of new Set(rows.map((r) => r.task))) {
    for (const arm of new Set(rows.map((r) => r.arm))) {
      const x = rows.filter((r) => r.task === task && r.arm === arm);
      const n = (f) => `${x.filter(f).length}/${x.length}`;
      const cost = x.map((r) => r.cost_usd ?? 0);
      const med = (k) => Math.round(median(x.map((r) => r[k])));
      lines.push(`| ${task} | ${arm} | ${n((r) => r.pass)} | ${n((r) => r.stopped)} | ${n((r) => r.test_first)} | ${n((r) => r.spec?.ok)} | ${n((r) => r.scripts.first_check_failed)} | ${n((r) => r.scripts.review_diff)} | $${median(cost).toFixed(3)} (${Math.min(...cost).toFixed(3)}–${Math.max(...cost).toFixed(3)}) | ${med('input_tokens')} | ${med('output_tokens')} | ${med('turns')} |`);
    }
  }
  return `${lines.join('\n')}\n`;
}

const OUT = path.resolve(opt.out);
if (!path.relative(ROOT, OUT).startsWith('..')) die('--out must be outside this repository: agents would pick up its instruction files');
const reps = count('reps');
const concurrency = count('concurrency');
const tasks = opt.tasks.split(',').map((t) => TASKS.find((x) => x.id === t || x.id.startsWith(`${t}-`)) ?? die(`unknown task '${t}'`));
const armNames = (opt.arms ?? `baseline,${sh('git', ['describe', '--tags', '--abbrev=0'], { cwd: ROOT }).trim()},local`).split(',');
const total = tasks.length * armNames.length * reps;
console.log(`${total} runs: ${tasks.length} task(s) x ${armNames.join(', ')} x ${reps} rep(s) on ${opt.model}. Limit per run: $${opt['max-usd']}. Output: ${OUT}`);
if (opt['dry-run']) process.exit(0);
for (const bin of ['claude', 'python3']) if (spawnSync(bin, ['--version']).status !== 0) die(`${bin} is required`);

fs.mkdirSync(OUT, { recursive: true });
const arms = armNames.map(prepareArm);
const jobs = [];
for (let rep = 1; rep <= reps; rep += 1) for (const task of tasks) for (const arm of arms) jobs.push({ task, arm, rep });

const rows = [];
const failures = [];
async function worker() {
  for (let job = jobs.shift(); job; job = jobs.shift()) {
    const { task, arm, rep } = job;
    const dir = path.join(OUT, 'runs', opt.model, arm.key, `${task.id}.${rep}`);
    const log = `${dir}.jsonl`;
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    const label = `${task.id} ${arm.key} #${rep}`;
    const finished = () => fs.existsSync(log) && parseTranscript(fs.readFileSync(log, 'utf8')).result?.subtype === 'success';
    const cached = finished();
    if (!cached) await runAgent(task, arm, dir, log);
    // A crash, a timeout or a usage limit says nothing about the skill: leave it out and say so.
    if (!finished()) {
      failures.push(`${label}: see ${log} and ${log}.err`);
      console.log(`NOT GRADED ${label}`);
      continue;
    }
    const row = { task: task.id, arm: arm.name, key: arm.key, rep, expected_spec: task.spec, ...gradeRun(task.id, dir, fs.readFileSync(log, 'utf8')) };
    rows.push(row);
    const missed = Object.entries(row.hidden).filter(([, ok]) => !ok).map(([k]) => k);
    console.log(`${row.stopped ? 'STOPPED' : row.pass ? 'PASS' : 'FAIL'} ${label}${cached ? ' (cached)' : ''} $${(row.cost_usd ?? 0).toFixed(3)}${missed.length && !row.stopped ? ` missed: ${missed.join(', ')}` : ''}`);
  }
}
await Promise.all(Array.from({ length: concurrency }, worker));

const order = (r) => [tasks.findIndex((t) => t.id === r.task), armNames.indexOf(r.arm), r.rep];
rows.sort((a, b) => { const x = order(a); const y = order(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; });
fs.writeFileSync(path.join(OUT, 'results.json'), `${JSON.stringify({ model: opt.model, arms: arms.map((a) => a.key), rows, failures }, null, 2)}\n`);
const md = report(rows);
fs.writeFileSync(path.join(OUT, 'report.md'), md);
console.log(`\n${md}\nTotal cost of these runs: $${rows.reduce((n, r) => n + (r.cost_usd ?? 0), 0).toFixed(2)}`);
if (failures.length) {
  console.error(`\n${failures.length} run(s) not graded:\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
