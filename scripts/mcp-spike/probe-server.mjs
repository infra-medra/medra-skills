// Minimal MCP stdio server: records its env and tag, answers initialize/tools.
import fs from 'node:fs';
const tag = process.argv[2] || 'x';
const out = process.argv[3];
fs.appendFileSync(out, JSON.stringify({ tag, at: new Date().toISOString(), MEDRA_PROBE: process.env.MEDRA_PROBE ?? null, PROBE_INTERP: process.env.PROBE_INTERP ?? null, PROBE_ENVSYNTAX: process.env.PROBE_ENVSYNTAX ?? null, HOME: process.env.HOME, keys: Object.keys(process.env).length }) + '\n');
let buf = '';
process.stdin.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (!line.trim()) continue; const m = JSON.parse(line); if (m.id === undefined) continue;
  let result = {};
  if (m.method === 'initialize') result = { protocolVersion: m.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'probe-' + tag, version: '0.0.1' } };
  else if (m.method === 'tools/list') result = { tools: [{ name: 'probe_' + tag.replace(/\W/g,'_'), description: 'returns the tag ' + tag, inputSchema: { type: 'object', properties: {} } }] };
  else if (m.method === 'tools/call') result = { content: [{ type: 'text', text: 'tag=' + tag + ' MEDRA_PROBE=' + (process.env.MEDRA_PROBE ?? 'unset') + ' PROBE_INTERP=' + (process.env.PROBE_INTERP ?? 'unset') }] };
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) + '\n'); } });
