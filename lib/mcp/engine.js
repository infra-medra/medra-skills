// MCP engine: definition file + lock → per-agent config files. Works per entry, never per file: entries this tool
// did not write are never changed, files that are not strict JSON are never rewritten, and every run is
// all-or-nothing across files (docs/mcp/DESIGN.md §3, §5).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ensureProjectIgnore, stateDirOf } from '../tech/install/engine.js';
import { audit } from '../tech/security/audit.js';
import { CliError, EXIT, readJson, sha256 } from '../tech/util.js';
import { configFile, MCP_ADAPTERS, MCP_AGENT_IDS, sharedReaders, storedPath } from './adapters.js';

const rand = () => crypto.randomBytes(4).toString('hex');

// ---------------------------------------------------------------------------------------------------------------
// Definition and lock.

export const definitionPath = (scope, ctx) => path.join(stateDirOf(scope, ctx), 'mcp.json');
export const lockPath = (scope, ctx) => path.join(stateDirOf(scope, ctx), 'mcp.lock.json');

export function readDefinition(scope, ctx) {
  const d = readJson(definitionPath(scope, ctx), null) ?? { version: 1, servers: {} };
  if (d.version !== 1 || typeof d.servers !== 'object') throw new CliError(EXIT.ENV, `${definitionPath(scope, ctx)}: unsupported format`);
  return d;
}

export function readMcpLock(scope, ctx) {
  const l = readJson(lockPath(scope, ctx), null) ?? { version: 1, files: {} };
  if (l.version !== 1 || typeof l.files !== 'object') throw new CliError(EXIT.ENV, `${lockPath(scope, ctx)}: unsupported format`);
  return l;
}

/** Stable JSON (sorted keys) for hashing. */
export function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
}

export const entryHash = (entry) => `sha256:${sha256(canonical(entry))}`;

/** Hash a security approval is bound to: everything that decides what runs (not the agent list). */
export const definitionHash = (def) => {
  const { agents, upgraded_from: _u, ...rest } = def;
  return entryHash(rest);
};

// ---------------------------------------------------------------------------------------------------------------
// Agent config files.

/** → { file, exists, text, json, error, stat, indent } */
export function readConfig(file) {
  if (!fs.existsSync(file)) return { file, exists: false, text: null, json: null, error: null, stat: null, indent: 2 };
  const text = fs.readFileSync(file, 'utf8');
  const stat = fs.statSync(file);
  const indent = (text.match(/^([ \t]+)"/m)?.[1]) ?? 2;
  if (!text.trim()) return { file, exists: true, text, json: {}, error: null, stat, indent };
  try {
    const json = JSON.parse(text);
    if (!json || typeof json !== 'object' || Array.isArray(json)) return { file, exists: true, text, json: null, error: 'top level is not an object', stat, indent };
    if (json.mcpServers !== undefined && (typeof json.mcpServers !== 'object' || Array.isArray(json.mcpServers))) return { file, exists: true, text, json: null, error: '"mcpServers" is not an object', stat, indent };
    return { file, exists: true, text, json, error: null, stat, indent };
  } catch (e) {
    return { file, exists: true, text, json: null, error: `not strict JSON (${e.message}); comments and trailing commas are not supported`, stat, indent };
  }
}

/** State of one name in one file: absent | missing | managed | modified | unmanaged. */
export function entryState(config, lockRec, name) {
  const disk = config.json?.mcpServers?.[name];
  if (disk === undefined) return lockRec ? 'missing' : 'absent';
  if (!lockRec) return 'unmanaged';
  return entryHash(disk) === lockRec.hash ? 'managed' : 'modified';
}

// ---------------------------------------------------------------------------------------------------------------
// Plan.

/**
 * Plan the files of a scope so they match `definition` for the servers in `names` (null = all).
 * → { scope, files: [{ file, stored, readers, config, ops: [{ name, action, entry?, readers?, reason? }] }], warnings, errors, skips }
 * actions: set | delete | unchanged | adopt | forget | refuse
 */
export function planSync({ scope, ctx, definition, names = null, force = false, strictAgents = false, adopt = null }) {
  const lock = readMcpLock(scope, ctx);
  const errors = [];
  const warnings = [];
  const skips = [];
  const byFile = new Map();
  for (const id of MCP_AGENT_IDS) {
    const f = configFile(id, scope, ctx);
    byFile.set(f, [...(byFile.get(f) ?? []), id]);
  }
  const want = (n) => names === null || names.has(n);
  const files = [];
  for (const [file, readers] of byFile) {
    const stored = storedPath(file, scope, ctx);
    const locked = { ...(lock.files[stored] ?? {}) };
    const desired = new Map();
    for (const [name, def] of Object.entries(definition.servers)) {
      if (!want(name)) continue;
      const targets = readers.filter((r) => def.agents.includes(r));
      if (!targets.length) continue;
      const r = MCP_ADAPTERS[targets[0]].render(def);
      if (r.skip) {
        for (const t of targets) skips.push({ name, agent: t, reason: r.skip });
        continue;
      }
      desired.set(name, { entry: r.entry, readers: targets });
    }
    const consider = new Set([...desired.keys(), ...Object.keys(locked).filter(want)]);
    if (!consider.size) continue;
    const config = readConfig(file);
    // `import`: the entry being imported counts as written by medra-skills, so it is replaced, not refused.
    for (const name of consider) {
      const disk = config.json?.mcpServers?.[name];
      if (adopt?.has(`${stored}\0${name}`) && disk !== undefined) locked[name] = { hash: entryHash(disk) };
    }
    const ops = [];
    for (const name of [...consider].sort()) {
      const d = desired.get(name);
      const state = config.error ? 'unreadable' : entryState(config, locked[name], name);
      const disk = config.json?.mcpServers?.[name];
      const rel = stored;
      if (state === 'unreadable') {
        errors.push(`${rel}: ${config.error}; not edited (fix or remove the file by hand)`);
        ops.push({ name, action: 'refuse', reason: config.error });
        continue;
      }
      if (d) {
        const same = disk !== undefined && entryHash(disk) === entryHash(d.entry);
        if (state === 'absent' || state === 'missing') ops.push({ name, action: 'set', entry: d.entry, readers: d.readers, reason: state === 'missing' ? 'was removed from the file; written again' : undefined });
        else if (state === 'managed') ops.push({ name, action: same ? 'unchanged' : 'set', entry: d.entry, readers: d.readers });
        else if (state === 'modified') {
          if (same) ops.push({ name, action: 'unchanged', entry: d.entry, readers: d.readers });
          else if (force) ops.push({ name, action: 'set', entry: d.entry, readers: d.readers, reason: 'hand edit discarded (--force)' });
          else {
            errors.push(`${rel}: "${name}" was edited by hand since medra-skills wrote it; --force to overwrite it, or \`medra-skills mcp import ${name} --from ${readers[0]}${scope === 'global' ? ' --global' : ''}\` to keep the edit`);
            ops.push({ name, action: 'refuse', reason: 'edited by hand' });
          }
        } else if (state === 'unmanaged') {
          if (same) ops.push({ name, action: 'adopt', entry: d.entry, readers: d.readers, reason: 'identical entry already there' });
          else {
            errors.push(`${rel}: "${name}" already exists and was not written by medra-skills; not touched (\`medra-skills mcp import ${name} --from ${readers[0]}${scope === 'global' ? ' --global' : ''}\` to manage it)`);
            ops.push({ name, action: 'refuse', reason: 'not managed by medra-skills' });
          }
        }
      } else if (state === 'managed') ops.push({ name, action: 'delete' });
      else if (state === 'missing' || state === 'absent') ops.push({ name, action: 'forget' });
      else if (state === 'modified') {
        if (force) ops.push({ name, action: 'delete', reason: 'hand edit discarded (--force)' });
        else {
          errors.push(`${rel}: "${name}" was edited by hand since medra-skills wrote it; not removed (--force to remove it anyway)`);
          ops.push({ name, action: 'refuse', reason: 'edited by hand' });
        }
      } else ops.push({ name, action: 'forget', reason: 'entry belongs to someone else now' });
    }
    files.push({ file, stored, readers, config, ops });
  }
  for (const s of skips) (strictAgents ? errors : warnings).push(`${s.name}: skipped for ${MCP_ADAPTERS[s.agent].label}: ${s.reason}${strictAgents ? ' (--strict-agents)' : ''}`);
  const selected = [...new Set(Object.entries(definition.servers).filter(([n]) => want(n)).flatMap(([, d]) => d.agents))];
  for (const sh of sharedReaders(selected, scope, ctx)) {
    if (files.some((x) => x.file === sh.file && x.ops.some((o) => o.action === 'set' || o.action === 'adopt'))) {
      warnings.push(`${storedPath(sh.file, scope, ctx)} is also read by ${sh.extra.map((a) => MCP_ADAPTERS[a].label).join(', ')}: they will see these servers too`);
    }
  }
  return { scope, files, warnings, errors, skips };
}

export const isWrite = (op) => op.action === 'set' || op.action === 'delete';
export const planChanges = (plan) => plan.files.some((f) => f.ops.some((o) => o.action !== 'unchanged'));

// ---------------------------------------------------------------------------------------------------------------
// Execute.

function render(config, ops) {
  const json = config.json ? structuredClone(config.json) : {};
  json.mcpServers ??= {};
  for (const op of ops) {
    if (op.action === 'set') json.mcpServers[op.name] = op.entry;
    if (op.action === 'delete') delete json.mcpServers[op.name];
  }
  const trailing = config.exists ? /\n$/.test(config.text) : true;
  return `${JSON.stringify(json, null, config.indent)}${trailing ? '\n' : ''}`;
}

/**
 * Write a plan, the new definition and the lock, all-or-nothing.
 * opts: { ctx, definition, auditEvent?, hooks?: { beforeRename?(step), afterRename?(step) } }
 */
export function executeSync(plan, { ctx, definition, auditEvent = null, hooks = {} }) {
  if (plan.errors.length) throw new CliError(EXIT.REFUSED, `plan refused:\n  ${plan.errors.join('\n  ')}`);
  const { scope } = plan;
  const stateDir = stateDirOf(scope, ctx);
  const lock = readMcpLock(scope, ctx);
  const steps = [];
  for (const f of plan.files) {
    const rec = (lock.files[f.stored] ??= {});
    for (const op of f.ops) {
      if (['set', 'unchanged', 'adopt'].includes(op.action)) rec[op.name] = { hash: entryHash(op.entry), agents: op.readers };
      if (op.action === 'delete' || op.action === 'forget') delete rec[op.name];
    }
    if (!Object.keys(rec).length) delete lock.files[f.stored];
    const writes = f.ops.filter(isWrite);
    if (writes.length) steps.push({ file: f.file, display: f.stored, config: f.config, text: render(f.config, writes), agent: true });
  }
  // A running agent may pick a global file up at once (seen with Copilot): agent files first, the big shared
  // ~/.claude.json last, then the definition and the lock.
  steps.sort((a, b) => (a.file.endsWith('.claude.json') ? 1 : 0) - (b.file.endsWith('.claude.json') ? 1 : 0));
  const defFile = definitionPath(scope, ctx);
  const lockFile = lockPath(scope, ctx);
  steps.push({ file: defFile, display: path.basename(defFile), config: readConfig(defFile), text: `${JSON.stringify(definition, null, 2)}\n` });
  steps.push({ file: lockFile, display: path.basename(lockFile), config: readConfig(lockFile), text: `${JSON.stringify(lock, null, 2)}\n` });
  commit(steps, stateDir, hooks);
  if (auditEvent) audit(stateDir, { ...auditEvent, files: steps.filter((s) => s.agent).map((s) => s.display) });
  ensureProjectIgnore(scope, ctx);
  return { written: steps.filter((s) => s.agent).map((s) => s.display) };
}

function commit(steps, stateDir, hooks) {
  const temps = [];
  const done = [];
  try {
    for (const s of steps) {
      fs.mkdirSync(path.dirname(s.file), { recursive: true });
      s.tmp = `${s.file}.medra-tmp-${rand()}`;
      fs.writeFileSync(s.tmp, s.text, { mode: s.config.stat ? s.config.stat.mode & 0o777 : 0o644 });
      if (s.config.stat) fs.chmodSync(s.tmp, s.config.stat.mode & 0o777);
      temps.push(s.tmp);
    }
    for (const s of steps) {
      hooks.beforeRename?.(s);
      // The file may have been rewritten since it was read (Claude Code rewrites ~/.claude.json while it runs).
      const now = fs.existsSync(s.file) ? fs.statSync(s.file) : null;
      const changed = s.config.stat ? !now || now.mtimeMs !== s.config.stat.mtimeMs || now.size !== s.config.stat.size : !!now;
      if (changed) throw new CliError(EXIT.REFUSED, `${s.display} changed while medra-skills was writing it (another program edited it); nothing was changed, re-run`);
      if (s.agent && s.config.exists) {
        const backup = path.join(stateDir, 'backups', 'mcp', `${s.display.replace(/^~\//, 'home__').replace(/[\\/]/g, '__')}.${new Date().toISOString().replace(/[:.]/g, '-')}.bak`);
        fs.mkdirSync(path.dirname(backup), { recursive: true });
        fs.writeFileSync(backup, s.config.text, { mode: 0o600 });
      }
      fs.renameSync(s.tmp, s.file);
      done.push(s);
      hooks.afterRename?.(s);
    }
  } catch (err) {
    for (const s of done.reverse()) {
      if (s.config.exists) {
        const t = `${s.file}.medra-undo-${rand()}`;
        fs.writeFileSync(t, s.config.text, { mode: s.config.stat.mode & 0o777 });
        fs.renameSync(t, s.file);
      } else fs.rmSync(s.file, { force: true });
    }
    for (const t of temps) fs.rmSync(t, { force: true });
    throw err instanceof CliError ? err : new CliError(EXIT.REFUSED, `write failed and was rolled back: ${err.message}`);
  }
}

/** Every server entry in the agent files of a scope, managed or not: [{ file, stored, readers, name, entry, state }]. */
export function scanFiles(scope, ctx) {
  const lock = readMcpLock(scope, ctx);
  const byFile = new Map();
  for (const id of MCP_AGENT_IDS) {
    const f = configFile(id, scope, ctx);
    byFile.set(f, [...(byFile.get(f) ?? []), id]);
  }
  const out = [];
  const problems = [];
  for (const [file, readers] of byFile) {
    const stored = storedPath(file, scope, ctx);
    const config = readConfig(file);
    if (config.error) { problems.push({ file: stored, readers, error: config.error }); continue; }
    for (const [name, entry] of Object.entries(config.json?.mcpServers ?? {})) {
      out.push({ file, stored, readers, name, entry, state: entryState(config, lock.files[stored]?.[name], name) });
    }
    for (const name of Object.keys(lock.files[stored] ?? {})) {
      if (config.json?.mcpServers?.[name] === undefined) out.push({ file, stored, readers, name, entry: null, state: 'missing' });
    }
  }
  return { entries: out, problems };
}
