#!/usr/bin/env node
// medra-flow engine: the deterministic half of the skill. Same verbs, flags, exit codes and --json
// shapes as the @medra.dev/flow CLI (cli/SPEC.md), so the docs/ it writes stay interchangeable.
// Zero dependencies: the skill directory is all that gets installed. The commands under lib/ are
// ported from flow 2.2.0's cli/src; test/conformance/ runs both engines side by side.
import { MedraError, EXIT, findRoot, envError, configRel } from './lib/core.js';
import * as cmd from './lib/commands.js';
import { archive } from './lib/archive.js';

const VERSION = '0.1.0';
const FORMAT = { docs: 1, flow_reference: '2.2.0' };

// ---------------------------------------------------------------- command table (flow's bin/medra.js)
// name: positional args ('<x>' required, '[x]' optional); options: '--flag' boolean, '--opt <v>' value.
const COMMANDS = {
  init: { args: [], opts: ['--language <tag>', '--integrations <list>', '--testing-mode <mode>', '--testing-command <cmd>'], noRoot: true,
    run: (a, o) => cmd.init(process.cwd(), o) },
  new: { args: ['<change>'], opts: ['--track <track>'], defaults: { track: 'fast' }, run: ([c], o) => cmd.newChange(root(), c, o) },
  status: { args: ['[change]'], run: ([c]) => cmd.status(root(), c) },
  track: { args: ['<change>', '<track>'], opts: ['--reason <text>'], run: ([c, t], o) => cmd.track(root(), c, t, o) },
  validate: { args: ['[change]'], opts: ['--stage <stage>', '--project <scope>'],
    run: ([c], o) => {
      if (!o.project && !c) throw new MedraError(EXIT.USAGE, 'Pass a change with --stage, or --project <scope>');
      return cmd.validate(root(), c, o);
    } },
  gate: { args: ['<change>', '<gate>'], opts: ['--approve', '--request-changes', '--note <text>', '--by <name>'], run: ([c, g], o) => cmd.gate(root(), c, g, o) },
  review: { args: ['<change>'], opts: ['--report <path>', '--by <name>'], required: ['report'], run: ([c], o) => cmd.review(root(), c, o) },
  suite: { args: ['<change>'], run: ([c]) => cmd.suite(root(), c) },
  'verify-fix': { args: ['<change>'], run: ([c]) => cmd.verifyFix(root(), c) },
  coverage: { args: ['[change]'], opts: ['--all'], run: ([c], o) => cmd.coverageCmd(root(), c, o) },
  archive: { args: ['<change>'], opts: ['--dry-run'], run: ([c], o) => archive(root(), c, { dryRun: !!o.dryRun }) },
  task: {
    sub: {
      done: { args: ['<change>', '<task>'], opts: ['--run <command>', '--evidence <text>', '--kind <kind>', '--allow-test-edit', '--reason <text>', '--md'], run: ([c, t], o) => cmd.taskDone(root(), c, t, o) },
      block: { args: ['<change>', '<task>'], opts: ['--note <text>', '--md'], required: ['note'], run: ([c, t], o) => cmd.taskBlock(root(), c, t, o) },
      unblock: { args: ['<change>', '<task>'], opts: ['--md'], run: ([c, t]) => cmd.taskBlock(root(), c, t, {}, true) },
    },
  },
  constitution: {
    sub: {
      ratify: { args: [], opts: ['--bump <level>', '--note <text>', '--source <source>', '--by <name>'], defaults: { source: 'init' }, run: (a, o) => cmd.ratify(root(), o) },
    },
  },
  learn: {
    sub: Object.fromEntries([
      ['add', [], ['--type <type>', '--title <title>', '--statement <text>', '--change <change>', '--capabilities <list>', '--paths <globs>', '--stages <list>']],
      ['bump', ['<id>'], ['--change <change>']],
      ['merge', ['<id>'], ['--into <id>']],
      ['retire', ['<id>'], ['--reason <text>']],
      ['promote', ['<id>'], ['--article <roman>']],
      ['status', [], []],
      ['candidates', [], []],
    ].map(([name, args, opts]) => [name, { args, opts, run: (a, o) => cmd.learn(root(), name, a, o) }])),
  },
};

// ---------------------------------------------------------------- plumbing

const camel = (flag) => flag.replace(/^--/, '').replace(/-([a-z])/g, (_, c) => c.toUpperCase());

function root() {
  const found = findRoot();
  if (!found) throw envError(`Not a medra project: no ${configRel} found in this directory or its parents. Run \`medra init\`.`);
  if (found.legacy) throw envError('This project still has the medra 1.0 layout (medra/). Run any command of the @medra.dev/flow CLI once to migrate it to docs/, then commit the move.');
  return found.root;
}

/** commander-compatible parsing of one command's argv: positional args, `--opt value`, `--opt=value`, flags. */
function parseArgs(spec, argv, usage) {
  const opts = { ...(spec.defaults ?? {}) };
  const valued = new Map();
  const flags = new Set(['json']);
  for (const o of spec.opts ?? []) {
    const [flag, val] = o.split(' ');
    if (val) valued.set(flag.slice(2), camel(flag)); else flags.add(flag.slice(2));
  }
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { pos.push(...argv.slice(i + 1)); break; }
    if (!a.startsWith('--') || a === '-') { pos.push(a); continue; }
    const [name, inline] = a.slice(2).split(/=(.*)/s, 2);
    if (flags.has(name)) {
      if (inline !== undefined) throw usage(`option '--${name}' does not take a value`);
      opts[camel(`--${name}`)] = true;
    } else if (valued.has(name)) {
      const v = inline !== undefined ? inline : argv[++i];
      if (v === undefined) throw usage(`option '--${name} <value>' argument missing`);
      opts[valued.get(name)] = v;
    } else throw usage(`unknown option '--${name}'`);
  }
  const required = (spec.args ?? []).filter((x) => x.startsWith('<'));
  if (pos.length < required.length) throw usage(`missing required argument '${required[pos.length].slice(1, -1)}'`);
  for (const r of spec.required ?? []) if (opts[r] === undefined) throw usage(`required option '--${r.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}' not specified`);
  return { pos: pos.slice(0, (spec.args ?? []).length), opts };
}

function human(value, indent = '') {
  if (value === null || value === undefined) return `${indent}—`;
  if (Array.isArray(value)) return value.length ? value.map((v) => (typeof v === 'object' ? `${indent}- ${JSON.stringify(v)}` : `${indent}- ${v}`)).join('\n') : `${indent}(none)`;
  if (typeof value === 'object') {
    return Object.entries(value).map(([k, v]) => (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length <= 6
      ? `${indent}${k}: ${Object.entries(v).map(([a, b]) => `${a}=${typeof b === 'object' ? JSON.stringify(b) : b}`).join(' · ')}`
      : Array.isArray(v) ? `${indent}${k}:\n${human(v, `${indent}  `)}` : `${indent}${k}: ${v}`)).join('\n');
  }
  return `${indent}${value}`;
}

// ---------------------------------------------------------------- main

const argv = process.argv.slice(2);
const jsonMode = argv.includes('--json');
class UsageError extends Error {}
// commander (flow's argument parser) prefixes its usage messages with "error: ".
const usage = (m) => new UsageError(`error: ${m}`);

function fail(err) {
  if (err instanceof UsageError) {
    if (jsonMode) process.stdout.write(`${JSON.stringify({ ok: false, code: EXIT.USAGE, findings: [{ rule: 'usage', severity: 'error', message: err.message }] })}\n`);
    else process.stderr.write(`${err.message}\n`);
    process.exit(EXIT.USAGE);
  }
  const e = err instanceof MedraError ? err : new MedraError(EXIT.ENV, err.message);
  if (jsonMode) {
    process.stdout.write(`${JSON.stringify({ ok: false, code: e.code, findings: e.findings, ...(e.extra.conflicts ? { conflicts: e.extra.conflicts } : {}), ...(e.message && e.code === EXIT.REFUSED ? { message: e.message } : {}) })}\n`);
  } else {
    process.stderr.write(`medra: ${e.message}\n`);
    for (const f of e.findings) {
      process.stderr.write(`  [${f.severity}] ${f.rule}: ${f.message}${f.file ? ` (${f.file}${f.line ? `:${f.line}` : ''})` : ''}\n`);
      if (f.remediation) process.stderr.write(`    ↳ fix: ${f.remediation}\n`);
    }
    for (const c of e.extra.conflicts ?? []) process.stderr.write(`  [conflict] ${c.problem} ${c.capability ?? ''} ${c.id ?? ''} ${c.operation ?? ''}\n`);
  }
  if (!(err instanceof MedraError)) process.stderr.write(`${err.stack}\n`);
  process.exit(e.code);
}

try {
  const words = argv.filter((a) => !a.startsWith('--'));
  if ((argv.includes('--version') || argv.includes('-V')) && !words.length) {
    process.stdout.write(jsonMode ? `${JSON.stringify({ ok: true, version: VERSION, format: FORMAT, verbs: Object.keys(COMMANDS) })}\n` : `${VERSION}\n`);
    process.exit(0);
  }
  const name = argv[0];
  if (!name || name.startsWith('-')) throw usage('usage: medra.mjs <command> [args] [--json]');
  let spec = COMMANDS[name];
  if (!spec) throw usage(`unknown command '${name}'`);
  let rest = argv.slice(1);
  if (spec.sub) {
    const subName = rest[0];
    if (!subName || !spec.sub[subName]) throw usage(`unknown command '${name} ${subName ?? ''}'`.trim());
    spec = spec.sub[subName];
    rest = rest.slice(1);
  }
  const { pos, opts } = parseArgs(spec, rest, usage);
  delete opts.json;
  const payload = await spec.run(pos, opts);
  process.stdout.write(jsonMode ? `${JSON.stringify({ ok: true, ...payload })}\n` : `${human(payload)}\n`);
} catch (err) {
  fail(err);
}
