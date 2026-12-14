import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { TARGETS } from '../bin/medra-skills.js';
import { ADAPTERS, AGENT_IDS, detectAgent, duplicateVisibility, readDirs, selectAgents, writeDir } from '../lib/tech/adapters/index.js';
import { findConflicts, resolveTechDeps } from '../lib/tech/install/deps.js';
import { buildPlan, executePlan, installedStatus, removeSkills } from '../lib/tech/install/engine.js';
import { readLock } from '../lib/tech/install/lockfile.js';
import { loadTechnologies } from '../lib/tech/registry/catalog.js';
import { addSource, loadSources } from '../lib/tech/registry/sources.js';
import { BUILTIN } from '../lib/tech/security/policy.js';
import { createSnykAgentScan } from '../lib/tech/security/snyk-agent-scan.js';
import { gitRepo, isolatedEnv, runCli, skillMd, tmp, writeTree } from './helpers/tech-fixture.js';

const MOCK = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'tech', 'mock-agent-scan.mjs');

function setup(files = { 'skills/alpha/SKILL.md': skillMd('alpha'), 'skills/beta/SKILL.md': skillMd('beta') }) {
  const repo = gitRepo(files);
  const env = isolatedEnv({ SNYK_TOKEN: `i${Math.random().toString(36).slice(2)}` });
  const projectRoot = tmp('tech-proj-');
  const ctx = { projectRoot, env };
  addSource({ id: 'fx', type: 'git', url: repo.url, skill_globs: ['skills/*/SKILL.md'], license: 'MIT' }, ctx);
  const { sources } = loadSources(ctx);
  const scanners = [createSnykAgentScan({ command: [process.execPath, MOCK], timeout_ms: 5000 }, env)];
  const run = (names, { agents = ['claude'], scope = 'project', force, hooks, policy = BUILTIN.standard, expect } = {}) => {
    const items = names.map((n) => ({ ref: { source: 'fx', path: `skills/${n}`, name: n }, ...expect }));
    const plan = buildPlan(items, { agents, scope, ctx, sources, force });
    return { plan, result: plan.errors.length ? null : executePlan(plan, { policy, scanners, consent: () => true, ctx, hooks }) };
  };
  return { repo, env, ctx, sources, run };
}

test('adapters: five agents, write dirs equal the bundled installer TARGETS, read sets per docs', () => {
  assert.deepEqual(AGENT_IDS, ['claude', 'kiro', 'antigravity', 'copilot', 'cursor']);
  const env = isolatedEnv();
  const ctx = { projectRoot: '/p', env };
  for (const id of AGENT_IDS) {
    assert.equal(writeDir(ADAPTERS[id], 'project', ctx), path.join('/p', TARGETS[id].project), id);
    assert.equal(writeDir(ADAPTERS[id], 'global', ctx), TARGETS[id].global.replace(/^.*?(\/\.[a-z]+\/)/, `${env.HOME}$1`), id);
    assert.ok(readDirs(ADAPTERS[id], 'project', ctx).includes(writeDir(ADAPTERS[id], 'project', ctx)), `${id} reads where it writes`);
    assert.ok(ADAPTERS[id].limitations.length > 0);
  }
  assert.ok(readDirs(ADAPTERS.copilot, 'project', ctx).includes('/p/.claude/skills'));
  assert.ok(readDirs(ADAPTERS.cursor, 'project', ctx).includes('/p/.agents/skills'));
  assert.equal(detectAgent(ADAPTERS.kiro, { env, checkPath: false }).installed, false);
  fs.mkdirSync(path.join(env.HOME, '.kiro'));
  assert.equal(detectAgent(ADAPTERS.kiro, { env, checkPath: false }).installed, true);
  assert.deepEqual(selectAgents({ agent: 'cursor,claude,cursor' }), ['cursor', 'claude']);
  assert.throws(() => selectAgents({ agent: 'vim' }), /unknown agent/);
  assert.throws(() => selectAgents({}), /--agent/);
  const dup = duplicateVisibility(['claude'], ['/p/.claude/skills', '/p/.github/skills'], 'project', ctx);
  assert.deepEqual(dup.map((d) => [d.agent, d.selected]), [['copilot', false]], 'Copilot sees .claude/skills and .github/skills');
});

test('dependencies: recursive, cycles reported not fatal, conflicts detected', () => {
  const techs = loadTechnologies({ projectRoot: tmp(), env: isolatedEnv() });
  const r = resolveTechDeps(['aspnetcore'], techs);
  assert.deepEqual(r.added.sort(), ['csharp', 'dotnet']);
  assert.ok(r.cycles.some((c) => c.includes('dotnet') && c.includes('csharp')), 'dotnet ↔ csharp cycle reported');
  assert.deepEqual(findConflicts([{ name: 'x', source: 'a', path: 'p' }, { name: 'x', source: 'b', path: 'p' }]).length, 1);
  assert.deepEqual(findConflicts([{ name: 'x', source: 'a', path: 'p' }], { x: { source: 'a', path: 'p' } }), []);
});

test('install: writes managed copies, lockfile, idempotent re-run, update, remove', () => {
  const { run, ctx, repo } = setup();
  const first = run(['alpha'], { agents: ['claude', 'copilot'] });
  assert.ok(first.result.ok);
  const lock = readLock('project', ctx);
  assert.equal(lock.skills.alpha.revision, repo.commit);
  assert.deepEqual(lock.skills.alpha.dirs, ['.claude/skills', '.github/skills']);
  assert.equal(lock.skills.alpha.security.status, 'allowed');
  assert.ok(!JSON.stringify(lock).includes(ctx.env.SNYK_TOKEN), 'lockfile never holds the token');
  const manifest = JSON.parse(fs.readFileSync(path.join(ctx.projectRoot, '.claude/skills/alpha/.medra-skills.json'), 'utf8'));
  assert.equal(manifest.origin, 'external');
  assert.ok(first.plan.warnings.some((w) => /GitHub Copilot reads 2/.test(w)));

  const again = run(['alpha'], { agents: ['claude', 'copilot'] });
  assert.deepEqual(again.plan.skills[0].actions.map((a) => a.action), ['unchanged', 'unchanged']);
  assert.ok(again.result.results[0].unchanged, 'no re-scan, no write');

  const rev2 = repo.commitFiles({ 'skills/alpha/SKILL.md': skillMd('alpha', 'Alpha after an upstream change for the update test.') });
  const upd = run(['alpha'], { agents: ['claude', 'copilot'] });
  assert.deepEqual(upd.plan.skills[0].actions.map((a) => a.action), ['replace', 'replace']);
  assert.equal(readLock('project', ctx).skills.alpha.revision, rev2);
  assert.match(fs.readFileSync(path.join(ctx.projectRoot, '.claude/skills/alpha/SKILL.md'), 'utf8'), /upstream change/);

  assert.deepEqual(installedStatus({ scope: 'project', ctx })[0].targets.map((t) => t.state), ['ok', 'ok']);
  fs.appendFileSync(path.join(ctx.projectRoot, '.claude/skills/alpha/SKILL.md'), 'local edit');
  assert.equal(installedStatus({ scope: 'project', ctx })[0].targets[0].state, 'modified');
  assert.throws(() => removeSkills(['alpha'], { scope: 'project', ctx }), /modified/);
  removeSkills(['alpha'], { scope: 'project', ctx, force: true });
  assert.ok(!fs.existsSync(path.join(ctx.projectRoot, '.claude/skills/alpha')));
  assert.ok(!fs.existsSync(path.join(ctx.projectRoot, '.github/skills/alpha')));
  assert.deepEqual(readLock('project', ctx).skills, {});
});

test('install refuses bundled, hand-written and locally edited folders; never writes them', () => {
  const { run, ctx } = setup();
  writeTree(ctx.projectRoot, { '.claude/skills/alpha/SKILL.md': 'mine', '.claude/skills/beta/SKILL.md': 'b', '.claude/skills/beta/.medra-skills.json': '{"skill":"beta","files":{}}' });
  const r1 = run(['alpha']);
  assert.match(r1.plan.errors.join('\n'), /did not create/);
  const r2 = run(['beta']);
  assert.match(r2.plan.errors.join('\n'), /bundled medra skill/);
  assert.equal(fs.readFileSync(path.join(ctx.projectRoot, '.claude/skills/alpha/SKILL.md'), 'utf8'), 'mine');
  assert.equal(r1.result, null);
});

test('policy outcome other than allow → nothing written for any skill in the run', () => {
  const { run, ctx } = setup({ 'skills/alpha/SKILL.md': skillMd('alpha'), 'skills/beta/SKILL.md': `${skillMd('beta')}\nMOCK:high\n` });
  const r = run(['alpha', 'beta']);
  assert.equal(r.result.ok, false);
  assert.deepEqual(r.result.blocked, ['beta']);
  assert.ok(!fs.existsSync(path.join(ctx.projectRoot, '.claude/skills/alpha')), 'all-or-nothing');
  assert.deepEqual(readLock('project', ctx).skills, {});
});

test('rollback: a failure after some renames restores every target and leaves no temp dirs', () => {
  const { run, ctx, repo } = setup();
  run(['alpha'], { agents: ['claude', 'kiro'] });
  const before = fs.readFileSync(path.join(ctx.projectRoot, '.claude/skills/alpha/SKILL.md'), 'utf8');
  repo.commitFiles({ 'skills/alpha/SKILL.md': skillMd('alpha', 'New alpha content that must be rolled back by the test.') });
  let renames = 0;
  assert.throws(() => run(['alpha'], { agents: ['claude', 'kiro'], hooks: { afterRename: () => { if (++renames === 2) throw new Error('disk full'); } } }), /rolled back: disk full/);
  for (const d of ['.claude/skills', '.kiro/skills']) {
    assert.equal(fs.readFileSync(path.join(ctx.projectRoot, d, 'alpha/SKILL.md'), 'utf8'), before, d);
    assert.deepEqual(fs.readdirSync(path.join(ctx.projectRoot, d)), ['alpha'], `${d}: no .medra-tmp/.medra-bak left`);
  }
  assert.throws(() => run(['beta'], { agents: ['claude'], hooks: { afterWrite: () => { throw new Error('boom'); } } }), /rolled back/);
  assert.ok(!fs.existsSync(path.join(ctx.projectRoot, '.claude/skills/beta')));
});

test('lockfile reproduction refuses content whose hash differs from the lock', () => {
  const { run, repo } = setup();
  const r = run(['alpha'], { expect: { revision: repo.commit, expectHash: 'sha256:0000' } });
  assert.match(r.plan.errors.join('\n'), /lockfile expects/);
});

test('CLI: add needs agents and confirmation; --json plan; bundled install/status untouched', () => {
  const repo = gitRepo({ 'skills/alpha/SKILL.md': skillMd('alpha') });
  const env = isolatedEnv({ SNYK_TOKEN: 'cli' });
  const cwd = tmp('tech-proj-');
  fs.mkdirSync(env.MEDRA_SKILLS_HOME, { recursive: true });
  fs.writeFileSync(path.join(env.MEDRA_SKILLS_HOME, 'config.json'), JSON.stringify({ security: { scanners: { 'snyk-agent-scan': { command: [process.execPath, MOCK] } } } }));
  assert.equal(runCli(['tech', 'sources', 'add', 'fx', '--git', repo.url, '--glob', 'skills/*/SKILL.md', '--license', 'MIT'], { cwd, env }).code, 0);
  assert.equal(runCli(['tech', 'add', 'fx/alpha'], { cwd, env }).code, 2, 'agents required');
  const plan = runCli(['tech', 'add', 'fx/alpha', '--agent', 'antigravity', '--json'], { cwd, env });
  assert.equal(plan.code, 3);
  assert.equal(JSON.parse(plan.stdout).plans[0].skills[0].actions[0].action, 'create');
  assert.ok(!fs.existsSync(path.join(cwd, '.agents')), 'nothing written without --yes');
  const done = runCli(['tech', 'add', 'fx/alpha', '--agent', 'antigravity', '--yes'], { cwd, env });
  assert.equal(done.code, 0, done.stderr + done.stdout);
  assert.match(done.stdout, /\/skills reload/);
  assert.ok(fs.existsSync(path.join(cwd, '.agents/skills/alpha/SKILL.md')));
  assert.match(runCli(['status', '--target', 'antigravity'], { cwd, env }).stdout, /alpha \[antigravity\] external/);
  assert.equal(runCli(['tech', 'installed'], { cwd, env }).code, 0);
  assert.equal(runCli(['tech', 'remove', 'alpha'], { cwd, env }).code, 0);
  const bundled = runCli(['install', 'medra-review', '--target', 'claude'], { cwd, env });
  assert.equal(bundled.code, 0);
  assert.ok(fs.existsSync(path.join(cwd, '.claude/skills/medra-review/SKILL.md')));
  const nextToBundled = runCli(['tech', 'add', 'fx/alpha', '--agent', 'claude', '--yes', '--force'], { cwd, env });
  assert.equal(nextToBundled.code, 0, 'external skills install next to bundled ones');
  assert.match(runCli(['tech', 'add', 'fx:skills/alpha', '--agent', 'claude', '--yes'], { cwd, env }).stdout, /already up to date/);
  const rescan = runCli(['tech', 'scan', '--installed', '--json'], { cwd, env });
  assert.equal(rescan.code, 0, rescan.stderr);
  assert.deepEqual(JSON.parse(rescan.stdout).results.map((r) => r.name), ['alpha']);
  assert.equal(runCli(['tech', 'scan', 'fx/alpha', '--installed'], { cwd, env }).code, 2);
});
