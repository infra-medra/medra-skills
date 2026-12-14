// CLI for `medra-skills mcp`. Loaded lazily by bin/medra-skills.js. Design: docs/mcp/DESIGN.md.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { selectAgents } from '../tech/adapters/index.js';
import { findApproval, recordApproval } from '../tech/security/audit.js';
import { loadPolicy } from '../tech/security/policy.js';
import { CliError, EXIT, globalHome, table } from '../tech/util.js';
import { clean, configFile, homeOf, MCP_ADAPTERS, MCP_AGENT_IDS, parseEntry, refsOf, storedPath, valuesOf } from './adapters.js';
import { decideMcp, findingsOf, findSecrets, launcherSpec, validateDef } from './checks.js';
import { definitionHash, entryHash, executeSync, isWrite, planChanges, planSync, readConfig, readDefinition, readMcpLock, scanFiles } from './engine.js';
import { latestVersion, probeSse } from './network.js';

export const HELP = `medra-skills mcp <command>   (experimental) manage MCP servers across agents

  add <name> --agent <a>[,<a>] | --all-agents [--global] [--env NAME[=value]]… -- <command> [args…]
                                       Add a local (stdio) server
  add <name> --agent … --url <url> [--header 'Name: value']… [--transport http|sse] [--no-probe]
                                       Add a remote server (Streamable HTTP by default)
  update <name> [--version <v> | --to latest] [--url <url>] [--env-add NAME[=value]]… [--env-remove NAME]…
                [--header 'Name: value']… [--header-remove Name]… [--agent-add a,b] [--agent-remove a,b]
                [--upgrade-transport] [-- <command> [args…]]
  remove <name> [--agent a,b]          Remove a server (from every agent, or from some)
  list [--global | --project]          Servers × agents, with the state of each entry
  sync [--global] [--force]            Rewrite agent files from the definition (after git pull or a hand edit)
  import <name> --from <agent> [--agent a,b] [--global] [--force]
                                       Manage an entry that already exists in one agent's file
  doctor [--global] [--no-probe]       Files, drift, literal secrets, commands, env vars, SSE upgrades
  outdated [--global]                  Newer versions of pinned npm / PyPI packages (registry lookup)
  approve <name> --hash <sha256:…> --reason "<text>"
                                       Approve a server whose policy result is "needs approval"

  Agents: ${MCP_AGENT_IDS.join(', ')}. Definition: .medra-skills/mcp.json (project, commit it) or
  ~/.medra-skills/mcp.json (--global). Values use \${NAME} or \${NAME:-default}; literal secrets are refused.
  Quote them in the shell: --env 'TOKEN=\${GITHUB_TOKEN}', --header 'Authorization: Bearer \${TOKEN}'.
  Writes need --yes (the plan is shown first). Entries medra-skills did not write are never changed.

Common: --dir <project>  --json  --security standard|strict|custom  --strict-agents  --force`;

const BOOL = new Set(['json', 'global', 'project', 'yes', 'force', 'all-agents', 'help', 'no-probe', 'strict-agents', 'upgrade-transport']);
const VALUE = new Set(['dir', 'agent', 'url', 'transport', 'version', 'to', 'from', 'reason', 'security', 'agent-add', 'agent-remove', 'hash']);
const MULTI = new Set(['env', 'header', 'env-add', 'env-remove', 'header-remove']);

export function parse(argv) {
  const a = { _: [], f: {}, cmd: null };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x === '--') { a.cmd = argv.slice(i + 1); break; }
    if (x === '-h') { a.f.help = true; continue; }
    if (x === '-y') { a.f.yes = true; continue; }
    if (!x.startsWith('--')) {
      if (x.startsWith('-') && x.length > 1) throw new CliError(EXIT.USAGE, `unknown option: ${x} (put the server command after --)`);
      a._.push(x);
      continue;
    }
    const eq = x.indexOf('=');
    const k = eq >= 0 ? x.slice(2, eq) : x.slice(2);
    if (BOOL.has(k)) {
      if (eq >= 0) throw new CliError(EXIT.USAGE, `--${k} does not take a value`);
      a.f[k] = true;
    } else if (VALUE.has(k) || MULTI.has(k)) {
      let v;
      if (eq >= 0) v = x.slice(eq + 1);
      else if (i + 1 < argv.length) v = argv[++i];
      else throw new CliError(EXIT.USAGE, `--${k} needs a value`);
      if (MULTI.has(k)) (a.f[k] ??= []).push(v);
      else a.f[k] = v;
    } else throw new CliError(EXIT.USAGE, `unknown option: --${k}`);
  }
  return a;
}

const ctxOf = (f) => ({ projectRoot: path.resolve(f.dir ?? process.cwd()), env: process.env });
const scopeOf = (f) => {
  if (f.global && f.project) throw new CliError(EXIT.USAGE, 'use --global or --project, not both');
  return f.global ? 'global' : 'project';
};
const emit = (io, f, data, text) => io.out.write(f.json ? `${JSON.stringify(data)}\n` : `${text}\n`);
const nameArg = (args, what = 'a server name') => {
  const n = args._[2];
  if (!n) throw new CliError(EXIT.USAGE, `missing ${what}`);
  return n;
};
const list = (v) => (v ? String(v).split(',').map((s) => s.trim()).filter(Boolean) : []);
const checkAgents = (ids) => {
  for (const id of ids) if (!MCP_ADAPTERS[id]) throw new CliError(EXIT.USAGE, `unknown agent: ${id} (supported: ${MCP_AGENT_IDS.join(', ')})`);
  return ids;
};

function parseEnv(items = []) {
  const env = {};
  for (const it of items) {
    const eq = it.indexOf('=');
    const k = eq < 0 ? it : it.slice(0, eq);
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) throw new CliError(EXIT.USAGE, `invalid env name: ${k}`);
    env[k] = eq < 0 ? `\${${k}}` : it.slice(eq + 1);
  }
  return env;
}

function parseHeaders(items = []) {
  const h = {};
  for (const it of items) {
    const c = it.indexOf(':');
    if (c <= 0) throw new CliError(EXIT.USAGE, `--header needs "Name: value", got ${JSON.stringify(it)}`);
    h[it.slice(0, c).trim()] = it.slice(c + 1).trim();
  }
  return h;
}

// ---------------------------------------------------------------------------------------------------------------
// Security gate shared by every writing command.

function gate(name, def, { scope, ctx, policy }) {
  validateDef(name, def);
  const secrets = findSecrets(def);
  if (secrets.length) {
    throw new CliError(EXIT.REFUSED, `${name}: literal secret refused (${secrets.map((s) => `${s.where}: ${s.kind}`).join('; ')}).\n  Reference an environment variable instead, e.g. --env 'API_TOKEN=\${API_TOKEN}' or --header 'Authorization: Bearer \${API_TOKEN}'; values are never written by medra-skills`);
  }
  const findings = findingsOf(name, def, { scope });
  const approval = findApproval(globalHome(ctx.env), `mcp:${name}`, definitionHash(def));
  return { findings, decision: decideMcp(policy, findings, approval) };
}

function formatPlan(plan, extra) {
  const lines = [`plan (${plan.scope}):`];
  for (const f of plan.files) {
    const shown = f.ops.filter((o) => o.action !== 'forget' || o.reason);
    if (!shown.length) continue;
    lines.push(`  ${f.stored}  (${f.readers.map((r) => MCP_ADAPTERS[r].label).join(', ')})`);
    for (const o of shown) {
      const body = o.action === 'set' ? `  ${JSON.stringify(o.entry)}` : '';
      lines.push(`      ${o.action.padEnd(9)} ${o.name}${o.reason ? ` — ${o.reason}` : ''}${body}`);
    }
  }
  for (const [name, g] of Object.entries(extra.gates ?? {})) {
    const shown = g.findings.filter((x) => x.severity !== 'info');
    lines.push(`  security (${extra.policy}): ${name} → ${g.decision.outcome === 'allow' ? `allowed${g.decision.basis === 'approval' ? ' (approved)' : ''}` : g.decision.outcome === 'approve' ? 'NEEDS APPROVAL' : 'BLOCKED'}`);
    for (const x of shown) lines.push(`      ${x.severity.padEnd(8)} ${x.message}`);
  }
  for (const n of extra.notes ?? []) lines.push(`  note: ${n}`);
  for (const w of plan.warnings) lines.push(`  warning: ${w}`);
  for (const e of plan.errors) lines.push(`  ERROR: ${e}`);
  return lines.join('\n');
}

const planJson = (plan) => ({
  scope: plan.scope, warnings: plan.warnings, errors: plan.errors, skips: plan.skips,
  files: plan.files.map((f) => ({ file: f.stored, agents: f.readers, ops: f.ops.map(({ name, action, entry, reason }) => ({ name, action, entry, reason })) })),
});

function agentNotes(defs, scope) {
  const ids = [...new Set(defs.flatMap((d) => d.agents))];
  const out = [];
  for (const id of ids) {
    const n = MCP_ADAPTERS[id].notes;
    if (n.any) out.push(n.any);
    if (n[scope]) out.push(n[scope]);
  }
  return [...new Set(out)];
}

/**
 * Common path for add / update / remove / sync / import: gate → plan → (confirm) → write.
 * change: { definition, names: Set|null, check: [name…], event, notes?: [], adopt?: Set, changed: bool }
 */
function apply(change, args, io, { scope, ctx }) {
  const f = args.f;
  const { policy } = loadPolicy({ requested: f.security, projectRoot: ctx.projectRoot, env: ctx.env });
  const gates = {};
  for (const name of change.check) gates[name] = gate(name, change.definition.servers[name], { scope, ctx, policy });
  const plan = planSync({ scope, ctx, definition: change.definition, names: change.names, force: f.force, strictAgents: f['strict-agents'], adopt: change.adopt });
  const notes = [...(change.notes ?? []), ...agentNotes(change.check.map((n) => change.definition.servers[n]), scope)];
  const text = formatPlan(plan, { gates, policy: policy.name, notes });
  const blocked = Object.entries(gates).filter(([, g]) => g.decision.outcome === 'block').map(([n]) => n);
  const needsApproval = Object.entries(gates).filter(([, g]) => g.decision.outcome === 'approve').map(([n]) => n);
  const data = { ok: false, plan: planJson(plan), security: Object.fromEntries(Object.entries(gates).map(([n, g]) => [n, { outcome: g.decision.outcome, basis: g.decision.basis, findings: g.findings }])) };
  if (plan.errors.length) { emit(io, f, { ...data, errors: plan.errors }, `${text}\n\nnothing changed: fix the errors above`); return EXIT.REFUSED; }
  if (blocked.length) { emit(io, f, { ...data, blocked }, `${text}\n\nnothing changed: ${blocked.join(', ')} blocked by policy ${policy.name}`); return EXIT.REFUSED; }
  if (needsApproval.length) {
    const cmds = needsApproval.map((n) => `  medra-skills mcp approve ${n} --hash ${definitionHash(change.definition.servers[n])} --reason "<why this is acceptable>"`);
    emit(io, f, { ...data, needs_approval: needsApproval.map((n) => ({ name: n, hash: definitionHash(change.definition.servers[n]) })) }, `${text}\n\nnothing changed: ${needsApproval.join(', ')} needs approval under policy ${policy.name} (or pin the package version). Approve exactly this definition, then re-run:\n${cmds.join('\n')}`);
    return EXIT.NEEDS_APPROVAL;
  }
  if (!planChanges(plan) && !change.changed) { emit(io, f, { ...data, ok: true, changed: false }, `${text}\n\nalready up to date`); return EXIT.OK; }
  if (!f.yes) { emit(io, f, { ...data, needs_confirmation: true }, `${text}\n\nreview the plan, then re-run with --yes to write it`); return EXIT.NEEDS_APPROVAL; }
  const r = executeSync(plan, { ctx, definition: change.definition, auditEvent: change.event });
  const hints = [];
  for (const name of change.check) {
    if (change.definition.servers[name]?.agents.includes('cursor') && plan.files.some((x) => x.readers.includes('cursor') && x.ops.some((o) => o.name === name && isWrite(o)))) hints.push(`Cursor: approve it with \`cursor-agent mcp enable ${name}\` or in Settings > MCP`);
  }
  emit(io, f, { ...data, ok: true, changed: true, written: r.written }, `${text}\n\n${r.written.length ? `written: ${r.written.join(', ')}` : 'definition updated (no agent file changed)'}${hints.length ? `\nhint: ${hints.join('\nhint: ')}` : ''}`);
  return EXIT.OK;
}

// ---------------------------------------------------------------------------------------------------------------
// SSE upgrade.

async function maybeUpgrade(def, f, { always = false } = {}) {
  if (def.transport !== 'sse' || (f['no-probe'] && !always)) return { def, note: null };
  const p = await probeSse(def.url);
  const accept = p.verdict === 'found' || (p.verdict === 'found-auth' && f['upgrade-transport']);
  if (accept) return { def: { ...def, transport: 'http', url: p.url, upgraded_from: def.url }, note: `SSE is deprecated: ${p.url} answers as Streamable HTTP${p.verdict === 'found-auth' ? ' (behind authentication)' : ''}, so the server is written as http (--no-probe to keep sse)` };
  if (p.verdict === 'found-auth') return { def, note: `${p.url} looks like a Streamable HTTP endpoint behind authentication; re-run with --upgrade-transport to use it instead of SSE` };
  if (p.verdict === 'inconclusive') return { def, note: `could not tell whether ${p.url} is a Streamable HTTP endpoint (${p.note}); keeping SSE, try --upgrade-transport` };
  return { def, note: `no Streamable HTTP endpoint found for ${def.url}${p.note ? ` (${p.note})` : ''}; written as SSE (deprecated; skipped for Antigravity)` };
}

// ---------------------------------------------------------------------------------------------------------------
// Commands.

async function cmdAdd(args, io) {
  const f = args.f;
  const ctx = ctxOf(f);
  const scope = scopeOf(f);
  const name = nameArg(args);
  const agents = selectAgents({ agent: f.agent, allAgents: f['all-agents'] }, { env: ctx.env });
  const definition = readDefinition(scope, ctx);
  if (definition.servers[name]) throw new CliError(EXIT.REFUSED, `${name} is already defined in the ${scope} scope; use \`medra-skills mcp update ${name}\``);
  let def;
  if (args.cmd?.length) {
    if (f.url) throw new CliError(EXIT.USAGE, 'give either a command (after --) or --url, not both');
    if (f.transport && f.transport !== 'stdio') throw new CliError(EXIT.USAGE, 'a command means a stdio server');
    if (f.header) throw new CliError(EXIT.USAGE, '--header is for remote servers');
    def = { transport: 'stdio', command: args.cmd[0], args: args.cmd.slice(1), env: parseEnv(f.env) };
  } else if (f.url) {
    if (f.env) throw new CliError(EXIT.USAGE, '--env is for local (stdio) servers; remote servers take --header');
    def = { transport: f.transport ?? 'http', url: f.url, headers: parseHeaders(f.header) };
  } else throw new CliError(EXIT.USAGE, 'add needs a command after -- (local server) or --url (remote server)');
  def = clean({ ...def, agents });
  const notes = [];
  const up = await maybeUpgrade(def, f);
  def = up.def;
  if (up.note) notes.push(up.note);
  definition.servers[name] = def;
  return apply({
    definition, names: new Set([name]), check: [name], changed: true, notes,
    event: { action: 'mcp-add', server: name, transport: def.transport, agents, env_names: Object.keys(def.env ?? {}), header_names: Object.keys(def.headers ?? {}) },
  }, args, io, { scope, ctx });
}

function withVersion(def, version) {
  const l = launcherSpec(def);
  if (!l || l.index < 0 || !l.name) throw new CliError(EXIT.USAGE, 'no npm or PyPI package found in the command (npx, bunx, pnpm dlx, npm exec, uvx, pipx run)');
  const old = def.args[l.index];
  const prefix = old.match(/^--(package|from|spec)=/)?.[0] ?? '';
  const sep = l.tool === 'npm' ? '@' : (l.raw.includes('==') ? '==' : (def.command && path.basename(def.command).startsWith('pipx') ? '==' : '@'));
  const args = [...def.args];
  args[l.index] = `${prefix}${l.name}${sep}${version}`;
  return { ...def, args };
}

async function cmdUpdate(args, io) {
  const f = args.f;
  const ctx = ctxOf(f);
  const scope = scopeOf(f);
  const name = nameArg(args);
  const definition = readDefinition(scope, ctx);
  const cur = definition.servers[name];
  if (!cur) throw new CliError(EXIT.REFUSED, `${name} is not defined in the ${scope} scope (see \`medra-skills mcp list\`)`);
  let def = structuredClone(cur);
  const changes = [];
  const notes = [];
  if (args.cmd?.length) {
    if (def.transport !== 'stdio') throw new CliError(EXIT.USAGE, `${name} is a remote server; use --url`);
    def.command = args.cmd[0];
    def.args = args.cmd.slice(1);
    changes.push('command');
  }
  if (f.version && f.to) throw new CliError(EXIT.USAGE, 'use --version or --to, not both');
  if (f.to && f.to !== 'latest') throw new CliError(EXIT.USAGE, '--to only accepts "latest"');
  if (f.version || f.to) {
    const l = launcherSpec(def);
    if (!l?.name) throw new CliError(EXIT.USAGE, 'no npm or PyPI package found in the command');
    const v = f.version ?? await latestVersion(l.tool, l.name, { env: ctx.env });
    def = withVersion(def, v.replace(/^v(?=\d)/, l.tool === 'npm' ? '' : 'v'));
    changes.push(`version ${l.version ?? '(none)'} → ${v}`);
  }
  if (f.url) {
    if (def.transport === 'stdio') throw new CliError(EXIT.USAGE, `${name} is a local server; give a new command after --`);
    def.url = f.url;
    delete def.upgraded_from;
    changes.push('url');
  }
  if (f['env-add'] || f['env-remove']) {
    if (def.transport !== 'stdio') throw new CliError(EXIT.USAGE, '--env-add/--env-remove are for local (stdio) servers');
    def.env = { ...(def.env ?? {}), ...parseEnv(f['env-add']) };
    for (const k of f['env-remove'] ?? []) delete def.env[k];
    changes.push('env');
  }
  if (f.header || f['header-remove']) {
    if (def.transport === 'stdio') throw new CliError(EXIT.USAGE, '--header is for remote servers');
    def.headers = { ...(def.headers ?? {}), ...parseHeaders(f.header) };
    for (const k of f['header-remove'] ?? []) for (const h of Object.keys(def.headers)) if (h.toLowerCase() === k.toLowerCase()) delete def.headers[h];
    changes.push('headers');
  }
  if (f['agent-add'] || f['agent-remove']) {
    const add = checkAgents(list(f['agent-add']));
    const rm = checkAgents(list(f['agent-remove']));
    def.agents = [...new Set([...def.agents, ...add])].filter((a) => !rm.includes(a));
    if (!def.agents.length) throw new CliError(EXIT.USAGE, `that leaves ${name} with no agent; use \`medra-skills mcp remove ${name}\``);
    changes.push('agents');
  }
  if (f['upgrade-transport']) {
    if (def.transport !== 'sse') throw new CliError(EXIT.USAGE, `${name} does not use SSE`);
    const up = await maybeUpgrade(def, f, { always: true });
    if (up.def.transport === 'sse') throw new CliError(EXIT.REFUSED, up.note);
    def = up.def;
    notes.push(up.note);
    changes.push('transport sse → http');
  }
  if (!changes.length) throw new CliError(EXIT.USAGE, 'nothing to update: give at least one change (see `medra-skills mcp help`)');
  definition.servers[name] = clean(def);
  return apply({
    definition, names: new Set([name]), check: [name], notes, changed: JSON.stringify(cur) !== JSON.stringify(definition.servers[name]),
    event: { action: 'mcp-update', server: name, changes, agents: def.agents },
  }, args, io, { scope, ctx });
}

function cmdRemove(args, io) {
  const f = args.f;
  const ctx = ctxOf(f);
  const scope = scopeOf(f);
  const name = nameArg(args);
  const definition = readDefinition(scope, ctx);
  const cur = definition.servers[name];
  if (!cur) throw new CliError(EXIT.REFUSED, `${name} is not defined in the ${scope} scope; medra-skills only removes servers it manages`);
  let check = [];
  if (f.agent) {
    const rm = checkAgents(list(f.agent));
    const left = cur.agents.filter((a) => !rm.includes(a));
    if (left.length) { definition.servers[name] = { ...cur, agents: left }; check = [name]; } else delete definition.servers[name];
  } else delete definition.servers[name];
  return apply({ definition, names: new Set([name]), check, changed: true, event: { action: 'mcp-remove', server: name, agents: f.agent ? list(f.agent) : cur.agents } }, args, io, { scope, ctx });
}

function cmdSync(args, io) {
  const f = args.f;
  const ctx = ctxOf(f);
  const scope = scopeOf(f);
  const definition = readDefinition(scope, ctx);
  for (const d of Object.values(definition.servers)) checkAgents(d.agents ?? []);
  return apply({ definition, names: null, check: Object.keys(definition.servers), changed: false, event: { action: 'mcp-sync', servers: Object.keys(definition.servers) } }, args, io, { scope, ctx });
}

function cmdImport(args, io) {
  const f = args.f;
  const ctx = ctxOf(f);
  const scope = scopeOf(f);
  const name = nameArg(args);
  if (!f.from) throw new CliError(EXIT.USAGE, 'import needs --from <agent>');
  const from = checkAgents([f.from])[0];
  const file = configFile(from, scope, ctx);
  const config = readConfig(file);
  if (config.error) throw new CliError(EXIT.REFUSED, `${storedPath(file, scope, ctx)}: ${config.error}`);
  const entry = config.json?.mcpServers?.[name];
  if (!entry) throw new CliError(EXIT.REFUSED, `no "${name}" in ${storedPath(file, scope, ctx)}`);
  const { def, unsupported } = parseEntry(from, entry);
  if (unsupported.length && !f.force) throw new CliError(EXIT.REFUSED, `${name} uses settings medra-skills does not manage (${unsupported.join(', ')}); they would be dropped. Re-run with --force to import without them`);
  const definition = readDefinition(scope, ctx);
  const agents = [...new Set([...(definition.servers[name]?.agents ?? []), from, ...checkAgents(list(f.agent))])];
  definition.servers[name] = clean({ ...def, agents });
  const notes = unsupported.length ? [`dropped settings: ${unsupported.join(', ')}`] : [];
  if (from === 'antigravity' && Object.keys(def.env ?? {}).length) notes.push('Antigravity entries hold literal env values; any secret among them is refused, so move it to an environment variable first');
  return apply({
    definition, names: new Set([name]), check: [name], changed: true, notes, adopt: new Set([`${storedPath(file, scope, ctx)}\0${name}`]),
    event: { action: 'mcp-import', server: name, from, agents },
  }, args, io, { scope, ctx });
}

// ---------------------------------------------------------------------------------------------------------------
// list

function cellsFor(scope, ctx) {
  const definition = readDefinition(scope, ctx);
  const lock = readMcpLock(scope, ctx);
  const { entries, problems } = scanFiles(scope, ctx);
  const names = [...new Set([...Object.keys(definition.servers), ...entries.map((e) => e.name)])].sort();
  const rows = [];
  for (const name of names) {
    const def = definition.servers[name];
    const cells = {};
    for (const id of MCP_AGENT_IDS) {
      const file = configFile(id, scope, ctx);
      const stored = storedPath(file, scope, ctx);
      const e = entries.find((x) => x.file === file && x.name === name);
      const wanted = def?.agents.includes(id);
      if (problems.some((p) => p.file === stored)) cells[id] = 'unreadable';
      else if (e && e.state !== 'missing') {
        const st = { managed: 'ok', modified: 'modified', unmanaged: 'manual' }[e.state];
        const r = def && wanted ? MCP_ADAPTERS[id].render(def) : null;
        cells[id] = st === 'ok' && r?.entry && entryHash(r.entry) !== lock.files[stored]?.[name]?.hash ? 'pending' : (st === 'ok' && !wanted ? 'ok (shared)' : st);
      } else if (e?.state === 'missing') cells[id] = 'missing';
      else if (wanted) cells[id] = MCP_ADAPTERS[id].render(def).skip ? 'skipped' : 'pending';
      else cells[id] = '-';
    }
    rows.push({ name, scope, transport: def?.transport ?? null, managed: !!def, cells });
  }
  return { rows, problems };
}

function legacyVsCode(ctx) {
  const file = path.join(ctx.projectRoot, '.vscode', 'mcp.json');
  const c = readConfig(file);
  if (!c.exists) return [];
  if (c.error) return [{ file: '.vscode/mcp.json', error: c.error }];
  return Object.keys(c.json?.servers ?? {}).map((n) => ({ file: '.vscode/mcp.json', name: n }));
}

function cmdList(args, io) {
  const f = args.f;
  const ctx = ctxOf(f);
  const scopes = f.global ? ['global'] : f.project ? ['project'] : ['project', 'global'];
  const all = scopes.map((s) => ({ scope: s, ...cellsFor(s, ctx) }));
  const rows = all.flatMap((x) => x.rows);
  const notes = [];
  if (scopes.length === 2) {
    for (const p of all[0].rows) {
      const g = all[1].rows.find((r) => r.name === p.name);
      if (!g) continue;
      for (const id of MCP_AGENT_IDS) {
        if (p.cells[id] === '-' || g.cells[id] === '-' || p.cells[id] === 'skipped' || g.cells[id] === 'skipped') continue;
        notes.push(`${p.name}: defined in project and global; ${MCP_ADAPTERS[id].label} uses the ${MCP_ADAPTERS[id].precedence === 'global' ? 'GLOBAL' : 'project'} one`);
      }
    }
  }
  const legacy = scopes.includes('project') ? legacyVsCode(ctx) : [];
  for (const l of legacy) notes.push(l.error ? `.vscode/mcp.json: ${l.error}` : `${l.name}: in .vscode/mcp.json (legacy VS Code format; listed only, never edited)`);
  for (const x of all) for (const p of x.problems) notes.push(`${p.file}: ${p.error}`);
  if (f.json) { emit(io, f, { ok: true, servers: rows, notes }, ''); return EXIT.OK; }
  if (!rows.length) { io.out.write(`no MCP servers${notes.length ? `\n${notes.map((n) => `note: ${n}`).join('\n')}` : ''}\n`); return EXIT.OK; }
  const t = table(rows.map((r) => [r.name, r.scope, r.transport ?? '(manual)', ...MCP_AGENT_IDS.map((id) => r.cells[id])]), ['server', 'scope', 'transport', ...MCP_AGENT_IDS]);
  io.out.write(`${t}\n${notes.length ? `\n${notes.map((n) => `note: ${n}`).join('\n')}\n` : ''}\nstates: ok, pending (sync needed), modified (hand edit), missing, manual (not managed), skipped (agent cannot represent it), - (not configured)\n`);
  return EXIT.OK;
}

// ---------------------------------------------------------------------------------------------------------------
// doctor

const onPath = (bin) => {
  if (path.isAbsolute(bin)) return fs.existsSync(bin);
  try {
    execFileSync(process.platform === 'win32' ? 'where' : 'which', [bin], { stdio: 'ignore' });
    return true;
  } catch { return false; }
};

async function cmdDoctor(args, io) {
  const f = args.f;
  const ctx = ctxOf(f);
  const scope = scopeOf(f);
  const checks = [];
  const add = (level, check, detail) => checks.push({ level, check, detail });
  const definition = readDefinition(scope, ctx);
  const { entries, problems } = scanFiles(scope, ctx);
  for (const p of problems) add('FAIL', `file ${p.file}`, p.error);
  for (const e of entries.filter((x) => x.entry)) {
    let def;
    try { ({ def } = parseEntry(e.readers[0], e.entry)); } catch { continue; }
    for (const s of findSecrets(def)) add('FAIL', `secret in ${e.stored}`, `${e.name} ${s.where}: ${s.kind} (value not shown); move it to an environment variable`);
  }
  for (const [name, def] of Object.entries(definition.servers)) {
    try { validateDef(name, def); } catch (err) { add('FAIL', `definition ${name}`, err.message); continue; }
    if (def.transport === 'stdio' && !onPath(def.command)) add('warn', `command ${name}`, `${def.command} not found on PATH`);
    const names = [...new Set(valuesOf(def).flatMap((v) => refsOf(v.value)).filter((r) => r.def === undefined).map((r) => r.name))];
    const unset = names.filter((n) => ctx.env[n] === undefined);
    if (unset.length) add('warn', `env ${name}`, `not set in this shell: ${unset.join(', ')} (agents started from it will get empty or literal values)`);
    if (names.length && def.agents.includes('kiro')) add('info', `kiro ${name}`, `Kiro may need ${names.join(', ')} in "Mcp Approved Env Vars"`);
    if (def.transport === 'sse' && !f['no-probe']) {
      const p = await probeSse(def.url);
      if (p.verdict === 'found' || p.verdict === 'found-auth') add('warn', `sse ${name}`, `Streamable HTTP available at ${p.url}: \`medra-skills mcp update ${name}${scope === 'global' ? ' --global' : ''} --upgrade-transport\``);
      else add('info', `sse ${name}`, `no Streamable HTTP endpoint found (${p.verdict})`);
    }
  }
  const plan = planSync({ scope, ctx, definition });
  for (const file of plan.files) {
    for (const o of file.ops) {
      if (o.action === 'set') add('warn', `drift ${file.stored}`, `${o.name} ${o.reason ?? 'differs from the definition'}: \`medra-skills mcp sync${scope === 'global' ? ' --global' : ''}\``);
      if (o.action === 'refuse') add('warn', `drift ${file.stored}`, `${o.name}: ${o.reason}`);
    }
  }
  if (scope === 'project' && Object.values(definition.servers).some((d) => d.agents.includes('copilot'))) {
    const cfg = path.join(ctx.env.COPILOT_HOME || path.join(homeOf(ctx.env), '.copilot'), 'config.json');
    const text = fs.existsSync(cfg) ? fs.readFileSync(cfg, 'utf8') : '';
    if (!text.includes(JSON.stringify(ctx.projectRoot).slice(1, -1))) add('warn', 'copilot trust', `${ctx.projectRoot} is not in trustedFolders of ${cfg}: Copilot CLI skips .mcp.json here`);
  }
  if (Object.values(definition.servers).some((d) => d.agents.includes('cursor'))) add('info', 'cursor approval', 'Cursor runs a server only after approval, and again after any change (`cursor-agent mcp enable <name>`)');
  if (!checks.length) add('ok', 'mcp', `${Object.keys(definition.servers).length} server(s), no problems`);
  const failed = checks.some((c) => c.level === 'FAIL');
  emit(io, f, { ok: !failed, checks }, checks.map((c) => `${c.level.padEnd(4)}  ${c.check.padEnd(28)} ${c.detail}`).join('\n'));
  return failed ? EXIT.REFUSED : EXIT.OK;
}

// ---------------------------------------------------------------------------------------------------------------
// outdated, approve

async function cmdOutdated(args, io) {
  const f = args.f;
  const ctx = ctxOf(f);
  const scope = scopeOf(f);
  const definition = readDefinition(scope, ctx);
  const rows = [];
  for (const [name, def] of Object.entries(definition.servers)) {
    const l = launcherSpec(def);
    if (!l?.name) continue;
    let latest = null;
    let error = null;
    try { latest = await latestVersion(l.tool, l.name, { env: ctx.env }); } catch (e) { error = e.message; }
    const status = error ? 'error' : !l.version ? 'unpinned' : l.version.replace(/^v/, '') === latest.replace(/^v/, '') ? 'current' : 'outdated';
    rows.push({ name, package: l.name, registry: l.tool, current: l.version, latest, status, error });
  }
  if (f.json) { emit(io, f, { ok: true, servers: rows }, ''); return EXIT.OK; }
  if (!rows.length) { io.out.write('no npm or PyPI packages in the definition\n'); return EXIT.OK; }
  io.out.write(`${table(rows.map((r) => [r.name, r.package, r.registry, r.current ?? '-', r.latest ?? '-', r.error ? `error: ${r.error}` : r.status]), ['server', 'package', 'registry', 'current', 'latest', 'status'])}\n`);
  if (rows.some((r) => r.status === 'outdated')) io.out.write(`\nupdate with: medra-skills mcp update <server>${scope === 'global' ? ' --global' : ''} --to latest\n`);
  return EXIT.OK;
}

function cmdApprove(args, io) {
  const f = args.f;
  const ctx = ctxOf(f);
  const scope = scopeOf(f);
  const name = nameArg(args);
  if (!f.reason) throw new CliError(EXIT.USAGE, 'approve needs --reason "<why this is acceptable>"');
  const { policy } = loadPolicy({ requested: f.security, projectRoot: ctx.projectRoot, env: ctx.env });
  if (f.hash) {
    // From the "needs approval" message of add / update / import: the plan (and its findings) was shown there.
    if (!/^sha256:[0-9a-f]{64}$/.test(f.hash)) throw new CliError(EXIT.USAGE, '--hash must be the sha256:… value printed by the command that needs approval');
    const a = recordApproval(globalHome(ctx.env), { skill: `mcp:${name}`, contentHash: f.hash, reason: f.reason, policy });
    emit(io, f, { ok: true, approved: true, approval: a }, `approved ${name} (${f.hash.slice(0, 19)}…) by ${a.by}; re-run the command that asked for it. Any change to the server needs a new approval`);
    return EXIT.OK;
  }
  const def = readDefinition(scope, ctx).servers[name];
  if (!def) throw new CliError(EXIT.REFUSED, `${name} is not defined in the ${scope} scope; use the --hash printed by the command that asked for approval`);
  const { findings, decision } = gate(name, def, { scope, ctx, policy });
  if (decision.outcome === 'block') throw new CliError(EXIT.REFUSED, `${name} is blocked by policy ${policy.name} (${decision.reasons.map((r) => r.why).join('; ')}); blocking findings cannot be approved locally`);
  if (decision.outcome === 'allow') { emit(io, f, { ok: true, approved: false, reason: 'nothing to approve' }, `${name}: allowed by policy ${policy.name}${decision.basis === 'approval' ? ' (already approved)' : ''}; nothing to approve`); return EXIT.OK; }
  const summary = {};
  for (const x of findings) summary[x.severity] = (summary[x.severity] ?? 0) + 1;
  const a = recordApproval(globalHome(ctx.env), { skill: `mcp:${name}`, contentHash: definitionHash(def), reason: f.reason, policy, findingsSummary: summary });
  emit(io, f, { ok: true, approved: true, approval: a }, `approved ${name} (${definitionHash(def).slice(0, 19)}…) by ${a.by}; any change to the server needs a new approval`);
  return EXIT.OK;
}

const COMMANDS = { add: cmdAdd, update: cmdUpdate, remove: cmdRemove, list: cmdList, sync: cmdSync, import: cmdImport, doctor: cmdDoctor, outdated: cmdOutdated, approve: cmdApprove };

export async function run(argv, io = { out: process.stdout, err: process.stderr }) {
  try {
    const args = parse(argv);
    const cmd = args._[1];
    if (!cmd || cmd === 'help' || args.f.help) { io.out.write(`${HELP}\n`); return cmd || args.f.help ? EXIT.OK : EXIT.USAGE; }
    const fn = COMMANDS[cmd];
    if (!fn) throw new CliError(EXIT.USAGE, `unknown mcp command: ${cmd}`);
    return await fn(args, io);
  } catch (err) {
    if (!(err instanceof CliError)) throw err;
    io.err.write(`medra-skills: ${err.message}\n`);
    return err.code;
  }
}
