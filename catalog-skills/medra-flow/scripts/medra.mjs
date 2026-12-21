#!/usr/bin/env node
// medra-flow engine: the deterministic half of the skill. Same verbs, flags, exit codes and --json
// shapes as the @medra.dev/flow CLI (cli/SPEC.md), so the docs/ it writes stay interchangeable.
// Zero dependencies: the skill directory is all that gets installed. The commands under lib/ are
// ported from flow 2.2.0's cli/src; test/conformance/ runs both engines side by side.
const VERSION = '0.7.0';
const FORMAT = { docs: 1, flow_reference: '2.2.0' };
const EXIT_CODE = { OK: 0, REFUSED: 1, USAGE: 2, ENV: 4 };

const loadCore = () => import('./lib/core.js');
const loadCmd = () => import('./lib/commands.js');
const loadArchive = () => import('./lib/archive.js');

// ---------------------------------------------------------------- command table (flow's bin/medra.js)
// name: positional args ('<x>' required, '[x]' optional); options: '--flag' boolean, '--opt <v>' value.
const COMMANDS = {
  init: { args: [], opts: ['--language <tag>', '--integrations <list>', '--testing-mode <mode>', '--testing-command <cmd>'], noRoot: true,
    run: async (a, o) => (await loadCmd()).init(process.cwd(), o) },
  new: { args: ['<change>'], opts: ['--track <track>'], defaults: { track: 'fast' },
    run: async ([c], o) => (await loadCmd()).newChange(await root(), c, o) },
  status: { args: ['[change]'], run: async ([c]) => (await loadCmd()).status(await root(), c) },
  index: { args: [], opts: ['--learnings <capabilities>', '--paths <globs>', '--stage <stage>'],
    run: async (a, o) => (await loadCmd()).indexCmd(await root(), o) },
  drift: { args: [], run: async () => (await loadCmd()).driftCmd(await root()) },
  slice: {
    sub: {
      state: { args: ['<change>'], run: async ([c]) => (await loadCmd()).sliceCmd(await root(), 'state', [c]) },
      req: { args: ['<id>'], opts: ['--change <change>'], run: async ([id], o) => (await loadCmd()).sliceCmd(await root(), 'req', [id], o) },
      section: { args: ['<file>', '<heading>'], opts: ['--to-end'], run: async ([f, h], o) => (await loadCmd()).sliceCmd(await root(), 'section', [f, h], o) },
      config: { args: ['<key>'], run: async ([k]) => (await loadCmd()).sliceCmd(await root(), 'config', [k]) },
      tasks: { args: ['<change>'], opts: ['--ids <list>', '--open'], run: async ([c], o) => (await loadCmd()).sliceCmd(await root(), 'tasks', [c], o) },
      intake: { args: ['<change>'], opts: ['--ids <list>'], run: async ([c], o) => (await loadCmd()).sliceCmd(await root(), 'intake', [c], o) },
    },
  },
  track: { args: ['<change>', '<track>'], opts: ['--reason <text>'],
    run: async ([c, t], o) => (await loadCmd()).track(await root(), c, t, o) },
  validate: { args: ['[change]'], opts: ['--stage <stage>', '--project <scope>'],
    run: async ([c], o) => {
      if (!o.project && !c) {
        const { MedraError } = await loadCore();
        throw new MedraError(EXIT_CODE.USAGE, 'Pass a change with --stage, or --project <scope>');
      }
      return (await loadCmd()).validate(await root(), c, o);
    } },
  gate: { args: ['<change>', '<gate>'], opts: ['--approve', '--request-changes', '--note <text>', '--by <name>'],
    run: async ([c, g], o) => (await loadCmd()).gate(await root(), c, g, o) },
  review: { args: ['<change>'], opts: ['--report <path>', '--by <name>'], required: ['report'],
    run: async ([c], o) => (await loadCmd()).review(await root(), c, o) },
  suite: { args: ['<change>'], opts: ['--full'], run: async ([c], o) => (await loadCmd()).suite(await root(), c, { full: !!o.full }) },
  affected: { args: ['<change>'], run: async ([c]) => (await loadCmd()).affectedCmd(await root(), c) },
  testmap: {
    sub: {
      build: { args: [], opts: ['--workspace <root>'], run: async (a, o) => (await loadCmd()).testmapBuild(await root(), o) },
      status: { args: [], run: async () => (await loadCmd()).testmapStatus(await root()) },
    },
  },
  agents: {
    sub: {
      kiro: { args: [], opts: ['--force'], run: async (a, o) => (await import('./lib/agents.js')).writeKiroAgent(await root(), { force: !!o.force }) },
    },
  },
  preflight: { args: ['<change>'], opts: ['--full'], run: async ([c], o) => (await loadCmd()).preflight(await root(), c, { full: !!o.full }) },
  'verify-fix': { args: ['<change>'], run: async ([c]) => (await loadCmd()).verifyFix(await root(), c) },
  coverage: { args: ['[change]'], opts: ['--all'], run: async ([c], o) => (await loadCmd()).coverageCmd(await root(), c, o) },
  archive: { args: ['<change>'], opts: ['--dry-run'],
    run: async ([c], o) => (await loadArchive()).archive(await root(), c, { dryRun: !!o.dryRun }) },
  task: {
    sub: {
      done: { args: ['<change>', '<task>'], opts: ['--run <command>', '--evidence <text>', '--kind <kind>', '--allow-test-edit', '--reason <text>', '--md'],
        run: async ([c, t], o) => (await loadCmd()).taskDone(await root(), c, t, o) },
      block: { args: ['<change>', '<task>'], opts: ['--note <text>', '--md'], required: ['note'],
        run: async ([c, t], o) => (await loadCmd()).taskBlock(await root(), c, t, o) },
      unblock: { args: ['<change>', '<task>'], opts: ['--md'],
        run: async ([c, t]) => (await loadCmd()).taskBlock(await root(), c, t, {}, true) },
    },
  },
  constitution: {
    sub: {
      ratify: { args: [], opts: ['--bump <level>', '--note <text>', '--source <source>', '--by <name>'], defaults: { source: 'init' },
        run: async (a, o) => (await loadCmd()).ratify(await root(), o) },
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
    ].map(([name, args, opts]) => [name, { args, opts, run: async (a, o) => (await loadCmd()).learn(await root(), name, a, o) }])),
  },
};

// ---------------------------------------------------------------- plumbing

const camel = (flag) => flag.replace(/^--/, '').replace(/-([a-z])/g, (_, c) => c.toUpperCase());

async function root() {
  const { findRoot, envError, configRel } = await loadCore();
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

async function fail(err) {
  if (err instanceof UsageError) {
    if (jsonMode) process.stdout.write(`${JSON.stringify({ ok: false, code: EXIT_CODE.USAGE, findings: [{ rule: 'usage', severity: 'error', message: err.message }] })}\n`);
    else process.stderr.write(`${err.message}\n`);
    process.exit(EXIT_CODE.USAGE);
  }
  const { MedraError } = await loadCore();
  const e = err instanceof MedraError ? err : new MedraError(EXIT_CODE.ENV, err.message);
  if (jsonMode) {
    process.stdout.write(`${JSON.stringify({ ok: false, code: e.code, findings: e.findings, ...(e.extra.conflicts ? { conflicts: e.extra.conflicts } : {}), ...(e.message && e.code === EXIT_CODE.REFUSED ? { message: e.message } : {}) })}\n`);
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
  await fail(err);
}
