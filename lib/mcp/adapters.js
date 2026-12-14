// MCP adapters: where each agent keeps its MCP servers and how an entry is written there.
// Verified against the official docs and by spikes on 2026-12-14: docs/mcp/DESIGN.md §2, §7a, §8 and §9.
import os from 'node:os';
import path from 'node:path';
import { CliError, EXIT } from '../tech/util.js';

export const homeOf = (env) => env.HOME || env.USERPROFILE || os.homedir();

// ---------------------------------------------------------------------------------------------------------------
// Variables. The definition file uses one neutral syntax: ${NAME} or ${NAME:-default}. Any other "${" is an error.

const REF = /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g;

/** Validate a string's variable references; returns [{ name, def }]. */
export function refsOf(value) {
  const s = String(value);
  const refs = [...s.matchAll(REF)].map((m) => ({ name: m[1], def: m[2] }));
  const stripped = s.replace(REF, '');
  if (stripped.includes('${')) throw new CliError(EXIT.USAGE, `invalid variable reference in ${JSON.stringify(s)}: use \${NAME} or \${NAME:-default}`);
  return refs;
}

/** The text of a value with every variable reference removed. */
export const literalPart = (value) => String(value).replace(REF, '');

/** Every string of a definition that may hold references, with a label for messages. */
export function valuesOf(def) {
  const out = [];
  if (def.command) out.push({ where: 'command', value: def.command });
  (def.args ?? []).forEach((v, i) => out.push({ where: `args[${i}]`, value: v }));
  for (const [k, v] of Object.entries(def.env ?? {})) out.push({ where: `env.${k}`, key: k, value: v });
  if (def.url) out.push({ where: 'url', value: def.url });
  for (const [k, v] of Object.entries(def.headers ?? {})) out.push({ where: `headers.${k}`, key: k, value: v });
  return out;
}

const mapStrings = (def, fn) => ({
  ...def,
  ...(def.command !== undefined && { command: fn(def.command) }),
  ...(def.args && { args: def.args.map(fn) }),
  ...(def.env && { env: Object.fromEntries(Object.entries(def.env).map(([k, v]) => [k, fn(v)])) }),
  ...(def.url !== undefined && { url: fn(def.url) }),
  ...(def.headers && { headers: Object.fromEntries(Object.entries(def.headers).map(([k, v]) => [k, fn(v)])) }),
});

const usesDefault = (def) => valuesOf(def).some((x) => refsOf(x.value).some((r) => r.def !== undefined));
const usesRefs = (def) => valuesOf(def).some((x) => refsOf(x.value).length > 0);

// ---------------------------------------------------------------------------------------------------------------
// Entry renderers. Each returns { entry } or { skip: reason }.

const dropEmpty = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && !(typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length)));

function typedEntry(def) {
  if (def.transport === 'stdio') return dropEmpty({ type: 'stdio', command: def.command, args: def.args?.length ? def.args : undefined, env: def.env });
  return dropEmpty({ type: def.transport, url: def.url, headers: def.headers });
}

const claudeLike = (def) => ({ entry: typedEntry(def) });

function cursor(def) {
  if (usesDefault(def)) return { skip: 'Cursor has no ${NAME:-default} syntax' };
  const d = mapStrings(def, (s) => String(s).replace(REF, (_, n) => `\${env:${n}}`));
  return { entry: typedEntry(d) };
}

function kiro(def) {
  if (usesDefault(def)) return { skip: 'Kiro has no ${NAME:-default} syntax' };
  if (def.transport === 'stdio') return { entry: dropEmpty({ command: def.command, args: def.args?.length ? def.args : undefined, env: def.env }) };
  return { entry: dropEmpty({ url: def.url, headers: def.headers }) };
}

function antigravity(def) {
  if (def.transport === 'sse') return { skip: 'Antigravity does not support SSE servers' };
  // No interpolation: an env entry that is exactly NAME: ${NAME} is omitted (the server inherits it); any other
  // reference cannot be written without putting a value in the file, so the server is skipped.
  const env = Object.fromEntries(Object.entries(def.env ?? {}).filter(([k, v]) => v !== `\${${k}}`));
  const rest = { ...def, env };
  if (usesRefs(rest)) {
    const where = valuesOf(rest).filter((x) => refsOf(x.value).length).map((x) => x.where);
    return { skip: `Antigravity does not expand variables (used in ${where.join(', ')}); a value would have to be written in the file` };
  }
  if (def.transport === 'stdio') return { entry: dropEmpty({ command: def.command, args: def.args?.length ? def.args : undefined, env }) };
  return { entry: dropEmpty({ serverUrl: def.url, headers: def.headers }) };
}

// ---------------------------------------------------------------------------------------------------------------

export const MCP_ADAPTERS = {
  claude: {
    id: 'claude', label: 'Claude Code', render: claudeLike, precedence: 'project',
    file: { project: '.mcp.json', global: (h) => path.join(h, '.claude.json') },
    notes: {
      project: 'Claude Code asks to approve servers from .mcp.json the first time you open the project interactively.',
    },
  },
  copilot: {
    id: 'copilot', label: 'GitHub Copilot', render: claudeLike, precedence: 'project',
    file: { project: '.mcp.json', global: (h, env) => path.join(env.COPILOT_HOME || path.join(h, '.copilot'), 'mcp-config.json') },
    notes: {
      project: 'Copilot CLI loads .mcp.json only in trusted folders; in VS Code it needs chat.mcp.workspaceRootConfig.enabled.',
    },
  },
  cursor: {
    id: 'cursor', label: 'Cursor', render: cursor, precedence: 'project',
    file: { project: '.cursor/mcp.json', global: (h) => path.join(h, '.cursor', 'mcp.json') },
    notes: {
      any: 'Cursor runs a server only after approval (UI or `cursor-agent mcp enable <name>`), again after every change of the entry or of a referenced variable\'s value.',
    },
  },
  kiro: {
    id: 'kiro', label: 'Kiro', render: kiro, precedence: 'project',
    file: { project: '.kiro/settings/mcp.json', global: (h) => path.join(h, '.kiro', 'settings', 'mcp.json') },
    notes: {
      any: 'Kiro may expand only variables approved in its "Mcp Approved Env Vars" setting.',
    },
  },
  antigravity: {
    id: 'antigravity', label: 'Antigravity', render: antigravity, precedence: 'global',
    file: { project: '.agents/mcp_config.json', global: (h) => path.join(h, '.gemini', 'config', 'mcp_config.json') },
    notes: {
      any: 'Antigravity passes no variables: omitted env entries are inherited from the environment the app was started in.',
    },
  },
};

export const MCP_AGENT_IDS = Object.keys(MCP_ADAPTERS);

/** Absolute MCP config file of an agent for a scope. */
export function configFile(agentId, scope, { projectRoot, env }) {
  const a = MCP_ADAPTERS[agentId];
  return scope === 'global' ? a.file.global(homeOf(env), env) : path.join(projectRoot, a.file.project);
}

/** Path as stored in the lock file: project-relative POSIX, or ~/… for global files under home. */
export function storedPath(file, scope, { projectRoot, env }) {
  if (scope === 'project') return path.relative(projectRoot, file).split(path.sep).join('/');
  const home = homeOf(env);
  const rel = path.relative(home, file);
  return rel.startsWith('..') || path.isAbsolute(rel) ? file : `~/${rel.split(path.sep).join('/')}`;
}

export function loadStored(stored, scope, { projectRoot, env }) {
  if (scope === 'project') return path.join(projectRoot, ...stored.split('/'));
  return stored.startsWith('~/') ? path.join(homeOf(env), ...stored.slice(2).split('/')) : stored;
}

/** Agents grouped by the file they read, for a scope: Map(file → [agentId…]). */
export function filesFor(agentIds, scope, ctx) {
  const m = new Map();
  for (const id of agentIds) {
    const f = configFile(id, scope, ctx);
    m.set(f, [...(m.get(f) ?? []), id]);
  }
  return m;
}

/** Agents (beyond `agentIds`) that read the same files: Claude and Copilot share the project .mcp.json. */
export function sharedReaders(agentIds, scope, ctx) {
  const out = [];
  const all = filesFor(MCP_AGENT_IDS, scope, ctx);
  for (const [file, readers] of all) {
    const chosen = readers.filter((r) => agentIds.includes(r));
    const extra = readers.filter((r) => !agentIds.includes(r));
    if (chosen.length && extra.length) out.push({ file, chosen, extra });
  }
  return out;
}

/** Convert an entry read from an agent file back to a neutral definition (for `import`). */
export function parseEntry(agentId, entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new CliError(EXIT.REFUSED, 'entry is not an object');
  const back = (s) => (agentId === 'cursor' ? String(s).replace(/\$\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g, '${$1}') : String(s));
  const url = entry.url ?? entry.serverUrl;
  let def;
  if (entry.command) {
    def = { transport: 'stdio', command: back(entry.command), args: (entry.args ?? []).map(back), env: Object.fromEntries(Object.entries(entry.env ?? {}).map(([k, v]) => [k, back(v)])) };
  } else if (url) {
    const type = entry.type === 'streamable-http' ? 'http' : entry.type;
    def = { transport: type === 'sse' ? 'sse' : 'http', url: back(url), headers: Object.fromEntries(Object.entries(entry.headers ?? {}).map(([k, v]) => [k, back(v)])) };
    if (!type && /\/sse\/?$/.test(new URL(url).pathname)) def.transport = 'sse';
  } else {
    throw new CliError(EXIT.REFUSED, 'entry has neither command nor url');
  }
  const unsupported = Object.keys(entry).filter((k) => !['type', 'command', 'args', 'env', 'url', 'serverUrl', 'headers'].includes(k));
  return { def: clean(def), unsupported };
}

/** Normal form of a definition: no empty env/headers/args. */
export function clean(def) {
  const d = { ...def };
  for (const k of ['env', 'headers']) if (d[k] && !Object.keys(d[k]).length) delete d[k];
  if (d.args && !d.args.length) delete d.args;
  return d;
}
