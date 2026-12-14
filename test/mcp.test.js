import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { MCP_ADAPTERS, parseEntry } from '../lib/mcp/adapters.js';
import { findingsOf, findSecrets, launcherSpec } from '../lib/mcp/checks.js';
import { entryHash, executeSync, planSync, readDefinition } from '../lib/mcp/engine.js';
import { latestVersion, probeSse } from '../lib/mcp/network.js';
import { BIN, isolatedEnv, runCli, tmp } from './helpers/tech-fixture.js';

function project() {
  const env = isolatedEnv();
  const root = tmp('mcp-proj-');
  const cli = (...args) => runCli(['mcp', ...args], { cwd: root, env });
  const read = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));
  const write = (rel, data) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), typeof data === 'string' ? data : JSON.stringify(data, null, 2));
  };
  return { env, root, cli, read, write, home: env.HOME, ctx: { projectRoot: root, env } };
}

const PG = ['--env', 'DATABASE_URL', '--', 'npx', '-y', '@scope/pg-mcp@1.2.3'];

// ---------------------------------------------------------------------------------------------------------------
// Rendering per agent

test('render: one definition, each agent in its own format', () => {
  const def = { transport: 'stdio', command: 'npx', args: ['-y', 'pkg@1.0.0'], env: { TOKEN: '${TOKEN}', MODE: 'ro' }, agents: [] };
  assert.deepEqual(MCP_ADAPTERS.claude.render(def).entry, { type: 'stdio', command: 'npx', args: ['-y', 'pkg@1.0.0'], env: { TOKEN: '${TOKEN}', MODE: 'ro' } });
  assert.deepEqual(MCP_ADAPTERS.cursor.render(def).entry.env, { TOKEN: '${env:TOKEN}', MODE: 'ro' });
  assert.equal(MCP_ADAPTERS.kiro.render(def).entry.type, undefined);
  // Antigravity: no interpolation, NAME=${NAME} is omitted (inherited), literals stay.
  assert.deepEqual(MCP_ADAPTERS.antigravity.render(def).entry.env, { MODE: 'ro' });

  const remote = { transport: 'http', url: 'https://x.example/mcp', headers: { Authorization: 'Bearer ${TOKEN}' }, agents: [] };
  assert.deepEqual(MCP_ADAPTERS.copilot.render(remote).entry, { type: 'http', url: 'https://x.example/mcp', headers: { Authorization: 'Bearer ${TOKEN}' } });
  assert.deepEqual(MCP_ADAPTERS.kiro.render(remote).entry, { url: 'https://x.example/mcp', headers: { Authorization: 'Bearer ${TOKEN}' } });
  assert.match(MCP_ADAPTERS.antigravity.render(remote).skip, /does not expand variables/);
  assert.deepEqual(MCP_ADAPTERS.antigravity.render({ ...remote, headers: {} }).entry, { serverUrl: 'https://x.example/mcp' });
  assert.match(MCP_ADAPTERS.antigravity.render({ ...remote, transport: 'sse' }).skip, /SSE/);
  assert.match(MCP_ADAPTERS.cursor.render({ ...def, env: { X: '${X:-1}' } }).skip, /default/);
  assert.equal(MCP_ADAPTERS.claude.render({ ...def, env: { X: '${X:-1}' } }).entry.env.X, '${X:-1}');
});

test('parseEntry converts agent syntax back to the neutral one', () => {
  assert.deepEqual(parseEntry('cursor', { type: 'stdio', command: 'npx', args: ['a'], env: { T: '${env:T}' } }).def, { transport: 'stdio', command: 'npx', args: ['a'], env: { T: '${T}' } });
  assert.equal(parseEntry('antigravity', { serverUrl: 'https://h/mcp' }).def.transport, 'http');
  assert.equal(parseEntry('kiro', { url: 'https://h/sse' }).def.transport, 'sse');
  assert.deepEqual(parseEntry('kiro', { command: 'x', disabled: true, autoApprove: ['*'] }).unsupported, ['disabled', 'autoApprove']);
});

// ---------------------------------------------------------------------------------------------------------------
// Checks

test('secrets: literal values are found, references are not', () => {
  const s = (def) => findSecrets({ transport: 'stdio', command: 'x', ...def }).map((x) => x.kind);
  assert.deepEqual(s({ env: { GITHUB_TOKEN: '${GITHUB_TOKEN}' } }), []);
  assert.ok(s({ env: { GITHUB_TOKEN: `ghp_${'a'.repeat(36)}` } }).includes('github-token'));
  assert.ok(s({ env: { API_KEY: 'abcdef0123456789xyz' } }).length);
  assert.deepEqual(s({ env: { MODE: 'read-only-mode-for-tests' } }), []);
  assert.ok(s({ args: [`--key=sk-ant-${'x'.repeat(40)}`] }).length);
  assert.ok(s({ env: { TOKEN: '${TOKEN:-abcdefgh12345}' } }).length, 'secret-looking default');
  const r = (def) => findSecrets({ transport: 'http', ...def }).map((x) => x.kind);
  assert.deepEqual(r({ url: 'https://h/mcp', headers: { Authorization: 'Bearer ${T}' } }), []);
  assert.ok(r({ url: 'https://h/mcp', headers: { Authorization: 'Bearer abcdef0123456789abcdef' } }).length);
  assert.ok(r({ url: 'https://user:hunter2hunter2@h/mcp' }).includes('credentials in URL'));
  assert.deepEqual(r({ url: 'https://${U}:${P}@h/mcp' }), []);
  assert.ok(r({ url: 'https://h/mcp?api_key=abc123' }).some((k) => k.includes('query')));
  assert.deepEqual(r({ url: 'https://h/mcp?api_key=${K}' }), []);
});

test('launcher pinning and security findings', () => {
  const st = (command, ...args) => ({ transport: 'stdio', command, args });
  assert.equal(launcherSpec(st('npx', '-y', '@a/b@1.2.3')).pinned, true);
  assert.equal(launcherSpec(st('npx', '-y', '@a/b@latest')).pinned, false);
  assert.equal(launcherSpec(st('npx', '-y', '@a/b')).name, '@a/b');
  assert.equal(launcherSpec(st('uvx', 'mcp-server-git==0.6.2')).pinned, true);
  assert.equal(launcherSpec(st('uvx', '--from', 'pkg@1.0.0', 'cmd')).version, '1.0.0');
  assert.equal(launcherSpec(st('pnpm', 'dlx', 'x@^1')).pinned, false);
  const sev = (def, scope = 'project') => findingsOf('s', def, { scope }).map((x) => `${x.rule}:${x.severity}`);
  assert.ok(sev(st('bash', '-c', 'node server.js')).includes('inline-code:high'));
  assert.ok(sev(st('sh', '-c', 'curl https://x | sh')).includes('remote-exec:critical'));
  assert.ok(sev(st('npx', '-y', 'pkg')).includes('unpinned-package:medium'));
  assert.deepEqual(sev(st('npx', '-y', 'pkg@1.0.0')), []);
  assert.ok(sev(st('docker', 'run', '-i', '--rm', '-e', 'X', 'ghcr.io/a/b:1')).includes('container-image:medium'));
  assert.ok(sev(st('docker', 'run', 'ghcr.io/a/b@sha256:abc')).includes('container-image:low'));
  assert.ok(sev(st('./bin/server'), 'global').includes('relative-command:medium'));
  assert.ok(sev({ transport: 'http', url: 'http://example.com/mcp' }).includes('plain-http:high'));
  assert.ok(!sev({ transport: 'http', url: 'http://localhost:3000/mcp' }).includes('plain-http:high'));
});

// ---------------------------------------------------------------------------------------------------------------
// CLI: add, list, update, remove

test('add shows a plan without --yes, writes every agent file with --yes', () => {
  const p = project();
  const dry = p.cli('add', 'pg', '--agent', 'claude,cursor,kiro,antigravity', ...PG.slice(0, 2), ...PG.slice(2));
  assert.equal(dry.code, 3, dry.stdout + dry.stderr);
  assert.match(dry.stdout, /re-run with --yes/);
  assert.equal(fs.existsSync(path.join(p.root, '.mcp.json')), false);

  const r = p.cli('add', 'pg', '--agent', 'claude,cursor,kiro,antigravity', '--yes', ...PG);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /also read by GitHub Copilot/);
  assert.equal(p.read('.mcp.json').mcpServers.pg.env.DATABASE_URL, '${DATABASE_URL}');
  assert.equal(p.read('.cursor/mcp.json').mcpServers.pg.env.DATABASE_URL, '${env:DATABASE_URL}');
  assert.equal(p.read('.kiro/settings/mcp.json').mcpServers.pg.type, undefined);
  assert.equal(p.read('.agents/mcp_config.json').mcpServers.pg.env, undefined);
  assert.deepEqual(p.read('.medra-skills/mcp.json').servers.pg.agents, ['claude', 'cursor', 'kiro', 'antigravity']);
  assert.ok(p.read('.medra-skills/mcp.lock.json').files['.cursor/mcp.json'].pg.hash.startsWith('sha256:'));
  assert.match(fs.readFileSync(path.join(p.root, '.medra-skills/audit.log.jsonl'), 'utf8'), /"action":"mcp-add"/);
  assert.doesNotMatch(fs.readFileSync(path.join(p.root, '.medra-skills/audit.log.jsonl'), 'utf8'), /\$\{/);

  const l = p.cli('list', '--project', '--json');
  const row = JSON.parse(l.stdout).servers[0];
  assert.deepEqual(row.cells, { claude: 'ok', copilot: 'ok (shared)', cursor: 'ok', kiro: 'ok', antigravity: 'ok' });
  assert.equal(p.cli('add', 'pg', '--agent', 'claude', '--yes', ...PG).code, 1, 'duplicate name');
});

test('agents are always explicit', () => {
  const p = project();
  const r = p.cli('add', 'pg', '--yes', ...PG);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /--agent/);
  assert.equal(p.cli('add', 'pg', '--agent', 'vim', '--yes', ...PG).code, 2);
});

test('other entries, other keys, indentation and trailing newline are preserved', () => {
  const p = project();
  p.write('.cursor/mcp.json', '{\n    "theme": "dark",\n    "mcpServers": {\n        "mine": { "url": "https://mine.example/mcp" }\n    }\n}');
  assert.equal(p.cli('add', 'pg', '--agent', 'cursor', '--yes', ...PG).code, 0);
  const text = fs.readFileSync(path.join(p.root, '.cursor/mcp.json'), 'utf8');
  assert.match(text, /^\{\n {4}"theme": "dark"/);
  assert.ok(!text.endsWith('\n'), 'no trailing newline added');
  const j = JSON.parse(text);
  assert.deepEqual(Object.keys(j.mcpServers), ['mine', 'pg']);
  assert.equal(p.cli('remove', 'pg', '--yes').code, 0);
  assert.deepEqual(p.read('.cursor/mcp.json'), { theme: 'dark', mcpServers: { mine: { url: 'https://mine.example/mcp' } } });
  assert.equal(p.cli('remove', 'mine', '--yes').code, 1, 'never removes entries it did not write');
});

test('unmanaged entry with the same name is refused; import adopts it', () => {
  const p = project();
  p.write('.cursor/mcp.json', { mcpServers: { pg: { type: 'stdio', command: 'npx', args: ['-y', '@scope/pg-mcp@1.0.0'], env: { DATABASE_URL: '${env:DATABASE_URL}' } } } });
  const r = p.cli('add', 'pg', '--agent', 'cursor', '--yes', ...PG);
  assert.equal(r.code, 1);
  assert.match(r.stdout, /not written by medra-skills; not touched/);
  assert.equal(p.read('.cursor/mcp.json').mcpServers.pg.args[1], '@scope/pg-mcp@1.0.0');

  const i = p.cli('import', 'pg', '--from', 'cursor', '--agent', 'claude', '--yes');
  assert.equal(i.code, 0, i.stdout + i.stderr);
  const def = p.read('.medra-skills/mcp.json').servers.pg;
  assert.deepEqual(def.agents, ['cursor', 'claude']);
  assert.equal(def.env.DATABASE_URL, '${DATABASE_URL}');
  assert.equal(p.read('.mcp.json').mcpServers.pg.env.DATABASE_URL, '${DATABASE_URL}');
  assert.equal(p.cli('update', 'pg', '--version', '1.2.3', '--yes').code, 0);
  assert.equal(p.read('.cursor/mcp.json').mcpServers.pg.args[1], '@scope/pg-mcp@1.2.3');
});

test('import refuses settings it would drop, unless --force', () => {
  const p = project();
  p.write('.kiro/settings/mcp.json', { mcpServers: { k: { command: 'uvx', args: ['k-mcp==1.0.0'], autoApprove: ['*'] } } });
  const r = p.cli('import', 'k', '--from', 'kiro', '--yes');
  assert.equal(r.code, 1);
  assert.match(r.stderr, /autoApprove/);
  assert.equal(p.cli('import', 'k', '--from', 'kiro', '--yes', '--force').code, 0);
  assert.deepEqual(p.read('.kiro/settings/mcp.json').mcpServers.k, { command: 'uvx', args: ['k-mcp==1.0.0'] });
});

test('hand edits: sync refuses, --force overwrites, import keeps the edit', () => {
  const p = project();
  assert.equal(p.cli('add', 'pg', '--agent', 'claude,kiro', '--yes', ...PG).code, 0);
  const j = p.read('.kiro/settings/mcp.json');
  j.mcpServers.pg.args.push('--read-only');
  p.write('.kiro/settings/mcp.json', j);
  assert.match(JSON.parse(p.cli('list', '--json').stdout).servers[0].cells.kiro, /modified/);

  const s = p.cli('sync', '--yes');
  assert.equal(s.code, 1);
  assert.match(s.stdout, /edited by hand/);
  const i = p.cli('import', 'pg', '--from', 'kiro', '--yes');
  assert.equal(i.code, 0, i.stdout + i.stderr);
  assert.deepEqual(p.read('.mcp.json').mcpServers.pg.args, ['-y', '@scope/pg-mcp@1.2.3', '--read-only'], 'edit replicated to Claude');

  j.mcpServers.pg.args = ['-y', 'other@1.0.0'];
  p.write('.kiro/settings/mcp.json', j);
  assert.equal(p.cli('sync', '--yes', '--force').code, 0);
  assert.deepEqual(p.read('.kiro/settings/mcp.json').mcpServers.pg.args, ['-y', '@scope/pg-mcp@1.2.3', '--read-only']);
});

test('a missing entry is written again by sync', () => {
  const p = project();
  assert.equal(p.cli('add', 'pg', '--agent', 'cursor', '--yes', ...PG).code, 0);
  p.write('.cursor/mcp.json', { mcpServers: {} });
  assert.equal(JSON.parse(p.cli('list', '--json').stdout).servers[0].cells.cursor, 'missing');
  assert.equal(p.cli('sync', '--yes').code, 0);
  assert.ok(p.read('.cursor/mcp.json').mcpServers.pg);
});

test('a file that is not strict JSON is never rewritten', () => {
  const p = project();
  const jsonc = '{\n  // my servers\n  "mcpServers": {}\n}\n';
  p.write('.cursor/mcp.json', jsonc);
  const r = p.cli('add', 'pg', '--agent', 'claude,cursor', '--yes', ...PG);
  assert.equal(r.code, 1);
  assert.match(r.stdout, /not strict JSON/);
  assert.equal(fs.readFileSync(path.join(p.root, '.cursor/mcp.json'), 'utf8'), jsonc);
  assert.equal(fs.existsSync(path.join(p.root, '.mcp.json')), false, 'nothing written anywhere');
});

test('update: version, agents, env; remove from one agent', () => {
  const p = project();
  assert.equal(p.cli('add', 'pg', '--agent', 'claude', '--yes', ...PG).code, 0);
  assert.equal(p.cli('update', 'pg', '--agent-add', 'kiro,cursor', '--env-add', 'PGSSLMODE=require', '--yes').code, 0);
  assert.equal(p.read('.kiro/settings/mcp.json').mcpServers.pg.env.PGSSLMODE, 'require');
  assert.equal(p.cli('remove', 'pg', '--agent', 'kiro', '--yes').code, 0);
  assert.deepEqual(p.read('.kiro/settings/mcp.json').mcpServers, {});
  assert.ok(p.read('.cursor/mcp.json').mcpServers.pg);
  assert.deepEqual(p.read('.medra-skills/mcp.json').servers.pg.agents, ['claude', 'cursor']);
  assert.equal(p.cli('update', 'pg', '--agent-remove', 'claude,cursor', '--yes').code, 2, 'no agent left');
  assert.equal(p.cli('update', 'pg', '--yes').code, 2, 'nothing to update');
  assert.equal(p.cli('remove', 'pg', '--yes').code, 0);
  assert.deepEqual(p.read('.medra-skills/mcp.json').servers, {});
  assert.deepEqual(p.read('.mcp.json').mcpServers, {});
  assert.deepEqual(p.read('.medra-skills/mcp.lock.json').files, {});
});

test('Antigravity: skipped when a variable cannot be represented; --strict-agents refuses', () => {
  const p = project();
  const args = ['add', 'gh', '--agent', 'claude,antigravity', '--url', 'https://api.example/mcp', '--header', 'Authorization: Bearer ${GH_TOKEN}'];
  const r = p.cli(...args, '--yes');
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /skipped for Antigravity/);
  assert.equal(fs.existsSync(path.join(p.root, '.agents/mcp_config.json')), false);
  assert.equal(JSON.parse(p.cli('list', '--json').stdout).servers[0].cells.antigravity, 'skipped');
  const q = project();
  assert.equal(q.cli(...args, '--yes', '--strict-agents').code, 1);
});

// ---------------------------------------------------------------------------------------------------------------
// Security gate

test('literal secrets are refused and never written', () => {
  const p = project();
  const tok = `ghp_${'a'.repeat(36)}`;
  const r = p.cli('add', 'gh', '--agent', 'claude', '--yes', '--env', `GITHUB_TOKEN=${tok}`, '--', 'npx', '-y', 'gh-mcp@1.0.0');
  assert.equal(r.code, 1);
  assert.match(r.stderr, /literal secret refused/);
  assert.doesNotMatch(r.stderr + r.stdout, new RegExp(tok));
  assert.equal(fs.existsSync(path.join(p.root, '.mcp.json')), false);
  const h = p.cli('add', 'api', '--agent', 'claude', '--yes', '--url', 'https://api.example/mcp', '--header', 'Authorization: Bearer abcdefghijklmnop0123456789');
  assert.equal(h.code, 1);
  assert.equal(p.cli('add', 'u', '--agent', 'claude', '--yes', '--url', 'https://me:s3cretpassw0rd@api.example/mcp').code, 1);
});

test('policy: unpinned needs approval bound to the definition; inline shell is blocked', () => {
  const p = project();
  const args = ['add', 'x', '--agent', 'claude', '--yes', '--', 'npx', '-y', 'x-mcp'];
  const r = p.cli(...args);
  assert.equal(r.code, 3);
  const hash = r.stdout.match(/--hash (sha256:[0-9a-f]{64})/)[1];
  assert.equal(p.cli('approve', 'x', '--hash', hash, '--reason', 'internal package, pinned by our registry proxy').code, 0);
  assert.equal(p.cli(...args).code, 0, 'approved definition installs');
  assert.ok(fs.readFileSync(path.join(p.env.MEDRA_SKILLS_HOME, 'approvals.json'), 'utf8').includes('mcp:x'));
  // Any change needs a new approval.
  assert.equal(p.cli('update', 'x', '--env-add', 'MODE=ro', '--yes').code, 3);
  assert.equal(p.cli('add', 'b', '--agent', 'claude', '--yes', '--', 'bash', '-c', 'node s.js').code, 1);
  assert.equal(p.cli('add', 'c', '--agent', 'claude', '--yes', '--security', 'strict', '--', 'docker', 'run', '-i', 'img:1').code, 1);
  assert.equal(p.cli('add', 'd', '--agent', 'claude', '--yes', '--url', 'http://example.com/mcp').code, 1, 'plain http blocked');
});

// ---------------------------------------------------------------------------------------------------------------
// Global scope

test('global: ~/.claude.json keeps every other key and its mode; only mcpServers changes', () => {
  const p = project();
  const file = path.join(p.home, '.claude.json');
  const other = { numStartups: 7, projects: { '/x': { mcpServers: { local: { command: 'y' } } } }, theme: 'dark' };
  fs.writeFileSync(file, JSON.stringify(other), { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  const r = p.cli('add', 'gh', '--global', '--agent', 'claude,copilot', '--yes', '--url', 'https://api.example/mcp', '--header', 'Authorization: Bearer ${GH_TOKEN}');
  assert.equal(r.code, 0, r.stdout + r.stderr);
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(j.projects, other.projects);
  assert.equal(j.numStartups, 7);
  assert.deepEqual(j.mcpServers.gh, { type: 'http', url: 'https://api.example/mcp', headers: { Authorization: 'Bearer ${GH_TOKEN}' } });
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.ok(JSON.parse(fs.readFileSync(path.join(p.home, '.copilot', 'mcp-config.json'), 'utf8')).mcpServers.gh);
  assert.ok(fs.existsSync(path.join(p.env.MEDRA_SKILLS_HOME, 'mcp.json')));
  assert.ok(JSON.parse(fs.readFileSync(path.join(p.env.MEDRA_SKILLS_HOME, 'mcp.lock.json'), 'utf8')).files['~/.claude.json']);
  assert.ok(fs.readdirSync(path.join(p.env.MEDRA_SKILLS_HOME, 'backups', 'mcp')).some((f) => f.startsWith('home__.claude.json')));
});

test('list: same name in project and global says which one each agent uses', () => {
  const p = project();
  assert.equal(p.cli('add', 'pg', '--agent', 'claude,antigravity', '--yes', ...PG).code, 0);
  assert.equal(p.cli('add', 'pg', '--global', '--agent', 'claude,antigravity', '--yes', ...PG).code, 0);
  const out = p.cli('list').stdout;
  assert.match(out, /Claude Code uses the project one/);
  assert.match(out, /Antigravity uses the GLOBAL one/);
});

// ---------------------------------------------------------------------------------------------------------------
// Transactions

test('a failure mid-write restores every file', () => {
  const p = project();
  p.write('.cursor/mcp.json', { mcpServers: { mine: { url: 'https://m/mcp' } } });
  const before = fs.readFileSync(path.join(p.root, '.cursor/mcp.json'), 'utf8');
  const definition = { version: 1, servers: { pg: { transport: 'stdio', command: 'npx', args: ['-y', 'p@1.0.0'], agents: ['cursor', 'claude', 'kiro'] } } };
  const plan = planSync({ scope: 'project', ctx: p.ctx, definition });
  let n = 0;
  assert.throws(() => executeSync(plan, { ctx: p.ctx, definition, hooks: { afterRename: () => { if (++n === 2) throw new Error('disk full'); } } }), /rolled back/);
  assert.equal(fs.readFileSync(path.join(p.root, '.cursor/mcp.json'), 'utf8'), before);
  assert.equal(fs.existsSync(path.join(p.root, '.mcp.json')), false);
  assert.equal(fs.existsSync(path.join(p.root, '.kiro/settings/mcp.json')), false);
  assert.equal(fs.existsSync(path.join(p.root, '.medra-skills/mcp.json')), false);
  assert.deepEqual(fs.readdirSync(path.join(p.root, '.cursor')).filter((f) => f.includes('medra-')), []);
});

test('a file changed by another program during the write aborts the run', () => {
  const p = project();
  p.write('.mcp.json', { mcpServers: {}, other: 1 });
  const definition = { version: 1, servers: { pg: { transport: 'stdio', command: 'npx', args: ['-y', 'p@1.0.0'], agents: ['claude', 'cursor'] } } };
  const plan = planSync({ scope: 'project', ctx: p.ctx, definition });
  const edited = '{"mcpServers":{},"other":2,"written":"by the agent"}';
  assert.throws(() => executeSync(plan, { ctx: p.ctx, definition, hooks: {
    beforeRename: (s) => { if (s.display === '.mcp.json') fs.writeFileSync(s.file, edited); },
  } }), /changed while medra-skills was writing/);
  assert.equal(fs.readFileSync(path.join(p.root, '.mcp.json'), 'utf8'), edited, 'the other program\'s write survives');
  assert.equal(fs.existsSync(path.join(p.root, '.cursor/mcp.json')), false);
  assert.deepEqual(readDefinition('project', p.ctx).servers, {});
});

test('lock hash is of the entry as written', () => {
  const p = project();
  assert.equal(p.cli('add', 'pg', '--agent', 'cursor', '--yes', ...PG).code, 0);
  assert.equal(p.read('.medra-skills/mcp.lock.json').files['.cursor/mcp.json'].pg.hash, entryHash(p.read('.cursor/mcp.json').mcpServers.pg));
});

// ---------------------------------------------------------------------------------------------------------------
// doctor

test('doctor: literal secret in a hand-written entry (value not shown), unset env var, drift', () => {
  const p = project();
  const tok = `ghp_${'b'.repeat(36)}`;
  p.write('.cursor/mcp.json', { mcpServers: { theirs: { command: 'npx', env: { GITHUB_TOKEN: tok } } } });
  assert.equal(p.cli('add', 'pg', '--agent', 'kiro', '--yes', '--env', 'MEDRA_TEST_SURELY_UNSET', '--', 'node', 'server.js').code, 0);
  const r = p.cli('doctor');
  assert.equal(r.code, 1);
  assert.match(r.stdout, /secret in \.cursor\/mcp\.json\s+theirs env\.GITHUB_TOKEN/);
  assert.doesNotMatch(r.stdout, new RegExp(tok));
  assert.match(r.stdout, /MEDRA_TEST_SURELY_UNSET/);
  assert.match(r.stdout, /Mcp Approved Env Vars/);
});

// ---------------------------------------------------------------------------------------------------------------
// Network: SSE probe and outdated, against local servers

function server(handler) {
  return new Promise((resolve) => {
    const s = http.createServer(handler);
    s.listen(0, '127.0.0.1', () => resolve({ s, base: `http://127.0.0.1:${s.address().port}` }));
  });
}
const INIT_OK = JSON.stringify({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'x', version: '1' } } });

test('SSE probe: found, found behind auth, inconclusive, not found, 410 hint', async (t) => {
  const { s, base } = await server((req, res) => {
    const u = req.url;
    if (u.startsWith('/a/mcp') && req.method === 'POST') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(INIT_OK); }
    if (u.startsWith('/b/mcp')) { res.writeHead(401, { 'www-authenticate': 'Bearer' }); return res.end(); }
    if (u.startsWith('/c/')) { res.writeHead(401, { 'www-authenticate': 'Bearer' }); return res.end(); }
    if (u === '/d/sse' && req.method === 'GET') { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write('event: endpoint\ndata: /d/messages\n\n'); return setTimeout(() => res.end(), 100); }
    if (u === '/e/sse' && req.method === 'GET') { res.writeHead(410, { 'content-type': 'application/json' }); return res.end('{"error":"SSE transport is deprecated","endpoint":"/e/v2/stream"}'); }
    if (u === '/e/v2/stream' && req.method === 'POST') { res.writeHead(200, { 'content-type': 'text/event-stream' }); return res.end(`event: message\ndata: ${INIT_OK}\n\n`); }
    res.writeHead(404); res.end();
  });
  t.after(() => s.close());
  assert.deepEqual(await probeSse(`${base}/a/sse`, { timeoutMs: 1000 }).then((r) => [r.verdict, r.url]), ['found', `${base}/a/mcp`]);
  assert.equal((await probeSse(`${base}/b/sse`, { timeoutMs: 1000 })).verdict, 'found-auth');
  assert.equal((await probeSse(`${base}/c/sse`, { timeoutMs: 1000 })).verdict, 'inconclusive');
  assert.equal((await probeSse(`${base}/d/sse`, { timeoutMs: 1000 })).verdict, 'not-found');
  assert.deepEqual(await probeSse(`${base}/e/sse`, { timeoutMs: 1000 }).then((r) => [r.verdict, r.url]), ['found', `${base}/e/v2/stream`]);
  assert.match((await probeSse('http://127.0.0.1:9/sse', { timeoutMs: 500 })).note, /unreachable/);
});

test('add --transport sse upgrades to http when the endpoint exists; --no-probe keeps sse', async (t) => {
  const { s, base } = await server((req, res) => {
    if (req.url === '/mcp' && req.method === 'POST') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(INIT_OK); }
    res.writeHead(404); res.end();
  });
  t.after(() => s.close());
  const p = project();
  // runCli is synchronous and would block the server in this process: run the CLI in a child with spawn.
  const { spawn } = await import('node:child_process');
  const runAsync = (args) => new Promise((resolve) => {
    const c = spawn(process.execPath, [BIN, 'mcp', ...args], { cwd: p.root, env: p.env });
    let out = '';
    c.stdout.on('data', (d) => { out += d; });
    c.stderr.on('data', (d) => { out += d; });
    c.on('close', (code) => resolve({ code, out }));
  });
  const a = await runAsync(['add', 'up', '--agent', 'claude,antigravity', '--url', `${base}/sse`, '--transport', 'sse', '--yes']);
  assert.equal(a.code, 0, a.out);
  assert.match(a.out, /written as http/);
  const def = p.read('.medra-skills/mcp.json').servers.up;
  assert.deepEqual([def.transport, def.url, def.upgraded_from], ['http', `${base}/mcp`, `${base}/sse`]);
  assert.ok(p.read('.agents/mcp_config.json').mcpServers.up, 'now Antigravity can have it');
  const b = await runAsync(['add', 'keep', '--agent', 'claude,antigravity', '--url', `${base}/sse`, '--transport', 'sse', '--no-probe', '--yes']);
  assert.equal(b.code, 0, b.out);
  assert.equal(p.read('.mcp.json').mcpServers.keep.type, 'sse');
  assert.match(b.out, /skipped for Antigravity: Antigravity does not support SSE/);
});

test('outdated and update --to latest use the registry', async (t) => {
  const { s, base } = await server((req, res) => {
    if (req.url === '/@scope%2Fpg-mcp/latest') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{"version":"1.4.0"}'); }
    if (req.url === '/git-mcp/json') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{"info":{"version":"0.7.0"}}'); }
    res.writeHead(404); res.end();
  });
  t.after(() => s.close());
  assert.equal(await latestVersion('npm', '@scope/pg-mcp', { env: { MEDRA_MCP_NPM_REGISTRY: base } }), '1.4.0');
  assert.equal(await latestVersion('pypi', 'git-mcp', { env: { MEDRA_MCP_PYPI_URL: base } }), '0.7.0');
  const p = project();
  const env = { ...p.env, MEDRA_MCP_NPM_REGISTRY: base, MEDRA_MCP_PYPI_URL: base };
  const { spawn } = await import('node:child_process');
  const runAsync = (args) => new Promise((resolve) => {
    const c = spawn(process.execPath, [BIN, 'mcp', ...args], { cwd: p.root, env });
    let out = '';
    c.stdout.on('data', (d) => { out += d; });
    c.stderr.on('data', (d) => { out += d; });
    c.on('close', (code) => resolve({ code, out }));
  });
  assert.equal((await runAsync(['add', 'pg', '--agent', 'claude', '--yes', ...PG])).code, 0);
  assert.equal((await runAsync(['add', 'git', '--agent', 'claude', '--yes', '--', 'uvx', 'git-mcp==0.6.2'])).code, 0);
  const o = await runAsync(['outdated', '--json']);
  const rows = JSON.parse(o.out).servers;
  assert.deepEqual(rows.map((r) => [r.name, r.current, r.latest, r.status]), [['pg', '1.2.3', '1.4.0', 'outdated'], ['git', '0.6.2', '0.7.0', 'outdated']]);
  assert.equal((await runAsync(['update', 'git', '--to', 'latest', '--yes'])).code, 0);
  assert.deepEqual(p.read('.mcp.json').mcpServers.git.args, ['git-mcp==0.7.0']);
});
