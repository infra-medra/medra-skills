#!/usr/bin/env node
// Spike harness for docs/mcp/DESIGN.md §9. Not shipped (scripts/ is not in package.json "files").
//
//   node scripts/mcp-spike/run.mjs <copilot|cursor|kiro>
//
// 1. Creates a throwaway git workspace in the OS temp dir.
// 2. Writes the agent's PROJECT MCP file with:
//      medraprobe        stdio probe server tagged "project", env var by interpolation
//      remote-typed      Streamable HTTP with "type": "http"
//      remote-untyped    Streamable HTTP without "type"
//      remote-sse        legacy SSE
//    and adds "medraprobe" (tagged "global") to the agent's GLOBAL MCP file, after a byte-exact backup.
// 3. Prints the prompt to paste into the agent, opened in that workspace, and waits for Enter.
// 4. Restores the global file byte-for-byte (or deletes it if it did not exist) and prints what the probe recorded.
//
// The remote entries point at DeepWiki's public, unauthenticated MCP server. Nothing else leaves the machine.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import readline from 'node:readline/promises';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const PROBE = path.join(HERE, 'probe-server.mjs');
const home = os.homedir();

const AGENTS = {
  copilot: {
    project: '.mcp.json',
    global: path.join(process.env.COPILOT_HOME ?? path.join(home, '.copilot'), 'mcp-config.json'),
    stdio: (args, env) => ({ type: 'stdio', command: 'node', args, env }),
    envRef: (n) => `\${${n}}`,
    remotes: {
      'remote-typed': { type: 'http', url: 'https://mcp.deepwiki.com/mcp' },
      'remote-untyped': { url: 'https://mcp.deepwiki.com/mcp' },
      'remote-sse': { type: 'sse', url: 'https://mcp.deepwiki.com/sse' },
    },
  },
  cursor: {
    project: '.cursor/mcp.json',
    global: path.join(home, '.cursor', 'mcp.json'),
    stdio: (args, env) => ({ type: 'stdio', command: 'node', args, env }),
    envRef: (n) => `\${env:${n}}`,
    remotes: {
      'remote-typed': { type: 'http', url: 'https://mcp.deepwiki.com/mcp' },
      'remote-untyped': { url: 'https://mcp.deepwiki.com/mcp' },
      'remote-sse': { url: 'https://mcp.deepwiki.com/sse' },
    },
  },
  kiro: {
    project: '.kiro/settings/mcp.json',
    global: path.join(home, '.kiro', 'settings', 'mcp.json'),
    stdio: (args, env) => ({ command: 'node', args, env }),
    envRef: (n) => `\${${n}}`,
    remotes: {
      'remote-typed': { type: 'http', url: 'https://mcp.deepwiki.com/mcp' },
      'remote-untyped': { url: 'https://mcp.deepwiki.com/mcp' },
      'remote-sse': { url: 'https://mcp.deepwiki.com/sse' },
    },
  },
};

const id = process.argv[2];
const a = AGENTS[id];
if (!a) { console.error(`usage: node scripts/mcp-spike/run.mjs <${Object.keys(AGENTS).join('|')}>`); process.exit(2); }

const ws = fs.mkdtempSync(path.join(os.tmpdir(), `medra-mcp-spike-${id}-`));
const out = path.join(ws, 'probe.jsonl');
execFileSync('git', ['init', '-q'], { cwd: ws });

const projectFile = path.join(ws, a.project);
fs.mkdirSync(path.dirname(projectFile), { recursive: true });
fs.writeFileSync(projectFile, JSON.stringify({ mcpServers: {
  medraprobe: a.stdio([PROBE, 'project', out], { PROBE_INTERP: a.envRef('MEDRA_PROBE') }),
  ...a.remotes,
} }, null, 2) + '\n');

const existed = fs.existsSync(a.global);
const original = existed ? fs.readFileSync(a.global) : null;
let globalJson = { mcpServers: {} };
if (existed && original.length) {
  try { globalJson = JSON.parse(original.toString('utf8')); } catch { console.error(`${a.global} is not strict JSON; edit it by hand or empty it first. Nothing changed.`); process.exit(1); }
  if (globalJson.mcpServers?.medraprobe) { console.error(`${a.global} already has "medraprobe"; aborting.`); process.exit(1); }
}
globalJson.mcpServers = { ...(globalJson.mcpServers ?? {}), medraprobe: a.stdio([PROBE, 'global', out], {}) };
fs.mkdirSync(path.dirname(a.global), { recursive: true });
fs.writeFileSync(a.global, JSON.stringify(globalJson, null, 2) + '\n');

let restored = false;
const restore = () => {
  if (restored) return;
  restored = true;
  if (existed) fs.writeFileSync(a.global, original); else fs.rmSync(a.global, { force: true });
  console.log(`\nGlobal file restored: ${a.global}${existed ? '' : ' (removed; it did not exist before)'}`);
};
process.on('SIGINT', () => { restore(); process.exit(130); });

console.log(`Workspace: ${ws}
Project file: ${projectFile}
Global file (temporarily changed): ${a.global}

1. In a NEW terminal: export MEDRA_PROBE=inherited-ok
2. From that terminal, open ${id} in the workspace above (for an IDE, launch it from that terminal so it gets the variable).
3. Trust/approve the MCP servers if asked. For Kiro, approve MEDRA_PROBE under "Mcp Approved Env Vars" if prompted.
4. Paste this prompt:

   Call every MCP tool whose name starts with probe_ and print each exact output.
   Then list every MCP server you can see, its status (connected or error), and its tools.
   Say explicitly whether remote-typed, remote-untyped and remote-sse each connected.

5. Also copy any MCP error the UI shows (Cursor: Settings > MCP; Kiro: MCP panel; Copilot: /mcp).
`);
// Restore on every exit path: Enter, EOF on stdin, Ctrl-C, or an error.
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
try {
  await new Promise((resolve) => {
    rl.question('Press Enter here when done... ').then(resolve, resolve);
    rl.on('close', resolve);
  });
} finally {
  rl.close();
  restore();
}
console.log('\nProbe record (one line per server start):');
console.log(fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : '(none: the probe server was never started)');
console.log(`Send back: the agent's answer, any MCP errors, and the probe record above.`);
