import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const engine = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'catalog-skills', 'medra-flow', 'scripts', 'medra.mjs');
const csproj = (refs = [], isTest = false) => `<Project Sdk="Microsoft.NET.Sdk"><ItemGroup>${isTest ? '<PackageReference Include="xunit.v3" />' : ''}${refs.map((r) => `<ProjectReference Include="${r}" />`).join('')}</ItemGroup></Project>`;

/** A project whose test commands only record that they ran, outside the repo so the fingerprint is untouched. */
function project({ change = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'medra-selection-'));
  const log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'medra-selection-log-')), 'runs');
  const write = (rel, content) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), content); };
  const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const sh = (...args) => { const r = spawnSync(process.execPath, [engine, ...args, '--json'], { encoding: 'utf8', cwd: dir }); return { status: r.status, out: JSON.parse(r.stdout.trim().split('\n').pop() || '{}') }; };
  const runs = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []);
  const config = (testing = '') => write('docs/config-flow.yaml', `version: 1
language: en
integrations:
  - claude
testing:
  mode: tdd
  command: node run.js FULL
  checks: []
${testing}  affected:
    - root: back
      strategy: dotnet
      command: node ../run.js {project}
      full: node run.js BACKFULL
`);
  git('init', '-q'); git('config', 'user.name', 'tester'); git('config', 'user.email', 't@example.com');
  write('run.js', `const fs = require('fs'); fs.appendFileSync(${JSON.stringify(log)}, process.argv.slice(2).join(' ') + '\\n'); if (fs.existsSync(${JSON.stringify(log + '.fail')})) process.exit(1);\n`);
  write('back/src/Domain/Domain.csproj', csproj());
  write('back/src/Other/Other.csproj', csproj());
  write('back/tests/App.Tests/App.Tests.csproj', csproj(['..\\..\\src\\Domain\\Domain.csproj'], true));
  write('back/tests/Other.Tests/Other.Tests.csproj', csproj(['..\\..\\src\\Other\\Other.csproj'], true));
  assert.equal(sh('init', '--testing-mode', 'tdd', '--testing-command', 'node run.js FULL').status, 0);
  config();
  write('docs/constitution.md', '# Constitution\n\n**Status:** draft\n\n## Articles\n\n### Article I: Tests\n\nEvery change MUST have tests.\n\n**Gate:** Tested?\n**Rationale:** Safety.\n\n## Amendments\n\n| Version | Date | Change | Source |\n|---|---|---|---|\n');
  assert.equal(sh('constitution', 'ratify', '--note', 'Init').status, 0);
  git('add', '-A'); git('commit', '-qm', 'base');
  assert.equal(sh('new', 'add-thing', '--track', 'fast').status, 0);
  if (change) write('back/src/Domain/Entity.cs', 'class E {}');
  return { write, sh, runs, config, log, dir };
}

test('selection: dry-run (the default) runs the whole suite and records what a focused run would have chosen', () => {
  const p = project();
  const r = p.sh('suite', 'add-thing');
  assert.equal(r.status, 0, JSON.stringify(r.out));
  assert.deepEqual(p.runs(), ['FULL']);
  assert.equal(r.out.evidence.selection, 'dry-run');
  assert.equal(r.out.evidence.scope, 'full');
  assert.deepEqual(r.out.evidence.would_have.commands, ['cd back && node ../run.js tests/App.Tests']);
  assert.deepEqual(r.out.evidence.would_have.skipped, ['back: Other.Tests']);
  assert.deepEqual(r.out.evidence.skipped, [], 'nothing was skipped: the whole suite ran');
});

test('selection: a red dry-run keeps the evidence, so the plan can be compared with the real failure', () => {
  const p = project();
  fs.writeFileSync(p.log + '.fail', '');
  const r = p.sh('suite', 'add-thing');
  assert.notEqual(r.status, 0);
  const state = fs.readFileSync(path.join(p.dir, 'docs/changes/add-thing/.medra.yaml'), 'utf8');
  assert.match(state, /would_have/);
  assert.match(state, /App\.Tests/);
  assert.match(state, /failed: node run\.js FULL/);
});

test('selection: enforce runs only the planned commands and says what it left out', () => {
  const p = project();
  p.config('  selection: enforce\n');
  const r = p.sh('suite', 'add-thing');
  assert.equal(r.status, 0, JSON.stringify(r.out));
  assert.deepEqual(p.runs(), ['tests/App.Tests']);
  assert.equal(r.out.evidence.scope, 'affected');
  assert.equal(r.out.evidence.confidence, 'medium');
  assert.deepEqual(r.out.evidence.skipped, ['back: Other.Tests']);
  assert.equal(r.out.evidence.results.length, 1);
  assert.equal(p.sh('validate', 'add-thing', '--stage', 'tasks').out.findings.filter((f) => f.rule === 'verify.suite').length, 0, 'a green focused run satisfies verify.suite');
});

test('selection: --full widens a focused run, and a green whole run satisfies any plan afterwards', () => {
  const p = project();
  p.config('  selection: enforce\n');
  const widened = p.sh('suite', 'add-thing', '--full');
  assert.equal(widened.status, 0, JSON.stringify(widened.out));
  assert.deepEqual(p.runs(), ['FULL']);
  assert.equal(widened.out.evidence.expanded, true);
  const again = p.sh('suite', 'add-thing');
  assert.equal(again.out.reused, true, 'the whole run on this code covers the plan: nothing runs again');
  assert.deepEqual(p.runs(), ['FULL']);
});

test('selection: a change that needs no tests runs nothing and still records a green suite', () => {
  const p = project({ change: false });
  p.config('  selection: enforce\n');
  p.write('README.md', '# notes\n');
  const r = p.sh('suite', 'add-thing');
  assert.equal(r.status, 0, JSON.stringify(r.out));
  assert.deepEqual(p.runs(), []);
  assert.equal(r.out.evidence.scope, 'none');
  assert.equal(p.sh('validate', 'add-thing', '--stage', 'tasks').out.findings.filter((f) => f.rule === 'verify.suite').length, 0);
});

test('selection: a testing.risk rule adds the projects it names, whatever the graph says', () => {
  const p = project();
  p.config('  selection: enforce\n  risk:\n    - paths: ["back/src/Domain/**"]\n      include: [Other.Tests]\n');
  const r = p.sh('suite', 'add-thing');
  assert.equal(r.status, 0, JSON.stringify(r.out));
  assert.deepEqual(p.runs().sort(), ['tests/App.Tests', 'tests/Other.Tests'], JSON.stringify(r.out));
  assert.match(r.out.evidence.reasons[0], /testing\.risk/);
});

test('selection: preflight hands the reviewer exactly what ran and what did not', async () => {
  const { buildBase, commit, STATES } = await import('../eval/medra-flow/fixture.mjs');
  delete process.env.NODE_TEST_CONTEXT;
  const ready = fs.mkdtempSync(path.join(os.tmpdir(), 'medra-selection-preflight-'));
  buildBase(ready);
  const change = STATES['memo-applied'](ready);
  const cfg = path.join(ready, 'docs', 'config-flow.yaml');
  // The fixture has no csproj, so the change cannot be placed in a project: the workspace falls back to its own full command.
  fs.writeFileSync(cfg, fs.readFileSync(cfg, 'utf8').replace(/^testing:\n/m, 'testing:\n  selection: enforce\n  affected:\n    - root: .\n      strategy: dotnet\n      full: node --test\n'));
  commit(ready, 'state');
  const r = spawnSync(process.execPath, [engine, 'preflight', change, '--json'], { encoding: 'utf8', cwd: ready });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const out = JSON.parse(r.stdout);
  assert.deepEqual(out.review_suite, { suite: 'green', suite_scope: 'affected', suite_ran: ['node --test'], suite_skipped: [] });
  assert.match(out.suite.evidence.reasons[0], /its full suite runs/);
  const widened = spawnSync(process.execPath, [engine, 'preflight', change, '--full', '--json'], { encoding: 'utf8', cwd: ready });
  assert.equal(JSON.parse(widened.stdout).review_suite.suite_scope, 'full');
});
