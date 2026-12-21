import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const skill = path.join(root, 'catalog-skills', 'medra-flow');
const engine = path.join(skill, 'scripts', 'medra.mjs');
const run = (args, opts = {}) => spawnSync(process.execPath, [engine, ...args], { encoding: 'utf8', ...opts });

const walk = (d) => fs.readdirSync(d, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)])).sort();

// Templates define the docs format shared with @medra.dev/flow: any drift is a format change.
test('templates are byte-identical to the flow version pinned in docs/templates.lock.json', () => {
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'docs', 'templates.lock.json'), 'utf8'));
  const dir = path.join(skill, 'templates');
  const actual = Object.fromEntries(walk(dir).map((f) => [path.relative(dir, f), crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')]));
  assert.deepEqual(actual, lock.files);
});

test('the skill is self-contained: no imports outside its directory, no dependencies', () => {
  for (const file of walk(path.join(skill, 'scripts')).filter((f) => /\.m?js$/.test(f))) {
    const text = fs.readFileSync(file, 'utf8');
    for (const [, spec] of text.matchAll(/(?:import\s[^'"]*|import\(|require\()['"]([^'"]+)['"]/g)) {
      const ok = spec.startsWith('node:') || (spec.startsWith('.') && path.resolve(path.dirname(file), spec).startsWith(skill));
      assert.ok(ok, `${path.relative(root, file)} imports ${spec}`);
    }
  }
});

const markdownLinks = (file) => [...fs.readFileSync(file, 'utf8').matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)]
  .map((m) => m[1]).filter((href) => !/^[a-z]+:/.test(href));

test('every relative link in SKILL.md and references resolves inside the skill', () => {
  const files = [path.join(skill, 'SKILL.md'), ...walk(path.join(skill, 'references'))];
  for (const file of files) {
    for (const href of markdownLinks(file)) {
      const target = path.resolve(path.dirname(file), href);
      assert.ok(target.startsWith(skill + path.sep), `${path.relative(root, file)} links outside the skill: ${href}`);
      assert.ok(fs.existsSync(target), `${path.relative(root, file)} links to missing ${href}`);
    }
  }
});

test('every reference is reachable from SKILL.md (directly or through another reference)', () => {
  const refs = path.join(skill, 'references');
  const seen = new Set();
  const queue = [path.join(skill, 'SKILL.md')];
  while (queue.length) {
    const file = queue.shift();
    for (const href of markdownLinks(file)) {
      const target = path.resolve(path.dirname(file), href);
      if (target.startsWith(refs + path.sep) && !seen.has(target)) { seen.add(target); queue.push(target); }
    }
  }
  const orphans = walk(refs).filter((f) => !seen.has(f)).map((f) => path.relative(skill, f));
  assert.deepEqual(orphans, []);
});

test('SKILL.md and references call only verbs the engine declares (no flow-only verbs)', () => {
  const declared = JSON.parse(run(['--version', '--json']).stdout).verbs;
  for (const file of [path.join(skill, 'SKILL.md'), ...walk(path.join(skill, 'references'))]) {
    // A line that names flow-only helpers to explain them is documentation, not a call.
    const text = fs.readFileSync(file, 'utf8').split('\n').filter((l) => !l.includes('flow-only')).join('\n');
    for (const [, verb] of text.matchAll(/`(?:MEDRA_SUBAGENT=1 )?medra ([a-z][a-z-]*)/g)) {
      assert.ok(declared.includes(verb), `${path.relative(root, file)} uses \`medra ${verb}\`, which the engine does not declare`);
    }
  }
});

test('SKILL.md stays a lean router (< 5 KB: it is reloaded at every phase)', () => {
  const size = fs.statSync(path.join(skill, 'SKILL.md')).size;
  assert.ok(size < 5000, `SKILL.md is ${size} B; move detail into a reference (engine.md or the phase reference)`);
});

test('engine reports version, docs format and its verbs', () => {
  const r = run(['--version', '--json']);
  assert.equal(r.status, 0);
  const out = JSON.parse(r.stdout);
  assert.equal(out.format.docs, 1);
  assert.equal(out.format.flow_reference, '2.2.0');
  for (const v of ['init', 'new', 'status', 'index', 'slice', 'drift', 'validate', 'gate', 'task', 'archive', 'learn']) {
    assert.ok(out.verbs.includes(v), v);
  }
});

test('engine: exit 4 outside a project, exit 2 on usage errors, with flow\'s JSON shape', () => {
  const outside = spawnSync(process.execPath, [engine, 'status', '--json'], { encoding: 'utf8', cwd: fs.mkdtempSync(path.join(os.tmpdir(), 'medra-none-')) });
  assert.equal(outside.status, 4);
  assert.equal(JSON.parse(outside.stdout).ok, false);
  for (const args of [['frobnicate', '--json'], ['status', '--frob', '--json'], ['gate', '--json'], ['task', 'nope', '--json'], ['slice', 'nope', '--json']]) {
    const r = run(args);
    assert.equal(r.status, 2, args.join(' '));
    assert.equal(JSON.parse(r.stdout).findings[0].rule, 'usage');
  }
});

test('engine: a scaffold, a refused change and a ratified constitution, without the flow CLI', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'medra-engine-'));
  const sh = (args) => spawnSync(process.execPath, [engine, ...args, '--json'], { encoding: 'utf8', cwd: dir });
  assert.equal(sh(['init', '--testing-mode', 'none']).status, 0);
  assert.ok(fs.existsSync(path.join(dir, 'docs', 'config-flow.yaml')));
  assert.equal(JSON.parse(sh(['new', 'add-thing']).stdout).findings[0].rule, 'new.constitution');
  fs.writeFileSync(path.join(dir, 'docs', 'constitution.md'), '# Constitution\n\n**Status:** draft\n\n## Articles\n\n### Article I: Tests\n\nEvery change MUST have tests.\n\n**Gate:** Does every requirement have a test?\n**Rationale:** Untested code breaks.\n\n## Amendments\n\n| Version | Date | Change | Source |\n|---|---|---|---|\n');
  assert.equal(sh(['constitution', 'ratify', '--note', 'Initial']).status, 0);
  assert.equal(sh(['new', 'add-thing', '--track', 'fast']).status, 0);
  assert.equal(JSON.parse(sh(['status', 'add-thing']).stdout).gates.proposal.status, 'pending');
});

test('engine: status returns the configured language for both project and change', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'medra-lang-'));
  try {
    const sh = (args) => spawnSync(process.execPath, [engine, ...args, '--json'], { encoding: 'utf8', cwd: dir });
    assert.equal(sh(['init', '--testing-mode', 'none', '--language', 'pt-BR']).status, 0);
    assert.equal(JSON.parse(sh(['status']).stdout).project.language, 'pt-BR');
    fs.writeFileSync(path.join(dir, 'docs', 'constitution.md'), '# Constitution\n\n**Status:** draft\n\n## Articles\n\n### Article I: Tests\n\nEvery change MUST have tests.\n\n**Gate:** Tested?\n**Rationale:** Safety.\n\n## Amendments\n\n| Version | Date | Change | Source |\n|---|---|---|---|\n');
    assert.equal(sh(['constitution', 'ratify', '--note', 'Init']).status, 0);
    assert.equal(sh(['new', 'add-thing', '--track', 'fast']).status, 0);
    assert.equal(JSON.parse(sh(['status', 'add-thing']).stdout).language, 'pt-BR');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('engine: medra index, slice, and drift work cleanly and safely', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'medra-helpers-'));
  const write = (rel, content) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), content); };
  const sh = (args, env = {}) => spawnSync(process.execPath, [engine, ...args, '--json'], { encoding: 'utf8', cwd: dir, env: { ...process.env, ...env } });
  const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

  git('init', '-q');
  git('config', 'user.name', 'tester');
  git('config', 'user.email', 't@example.com');
  assert.equal(sh(['init', '--testing-mode', 'tdd', '--language', 'en']).status, 0);
  write('docs/constitution.md', [
    '# Constitution', '', '**Status:** draft', '', '## Articles', '',
    '### Article I: Tests', '', 'Every change MUST have tests.', '',
    '**Gate:** Tested?', '**Rationale:** Safety.', '', '## Amendments', '', '| Version | Date | Change | Source |', '|---|---|---|---|', '',
  ].join('\n'));
  assert.equal(sh(['constitution', 'ratify', '--note', 'Init']).status, 0);

  write('docs/specs/core/spec.md', [
    '# Core', '', '**Capability:** `core`', '**ID prefix:** `CORE`', '**Paths:** `src/core/**`', '',
    '## Purpose', '', 'Handles core ledger.', '', '## Requirements', '',
    '<!-- retired: CORE-002 -->', '',
    '### REQ CORE-001: One', '', 'The system SHALL one.', '',
    '#### Scenario CORE-001.S1: Ok', '', '- **Given** a', '- **When** b', '- **Then** c', '',
  ].join('\n'));
  write('src/core/calc.js', 'export const one = () => 1;\n');

  write('docs/learnings.md', [
    '# Learnings', '', '## Active', '',
    '### L-001 [lesson] Core rule low', '', '**Statement:** low.', '**Scope:** capabilities: core', '**Evidence:** c1', '**Occurrences:** 1', '**Last seen:** 1', '',
    '### L-002 [lesson] Core rule high', '', '**Statement:** high.', '**Scope:** capabilities: core · stages: propose, plan', '**Evidence:** c1', '**Occurrences:** 5', '**Last seen:** 2', '',
    '### L-003 [lesson] Path scoped', '', '**Statement:** path.', '**Scope:** paths: src/core/**', '**Evidence:** c1', '**Occurrences:** 3', '**Last seen:** 2', '',
    '### L-004 [lesson] Other stage only', '', '**Statement:** tasks only.', '**Scope:** capabilities: core · stages: tasks', '**Evidence:** c1', '**Occurrences:** 9', '**Last seen:** 2', '',
    '### L-005 [preference] Global pref', '', '**Statement:** all.', '**Scope:** all', '**Evidence:** c1', '**Occurrences:** 2', '**Last seen:** 2', '',
    '## Promoted', '',
    '### L-006 [lesson] Promoted rule', '', '**Statement:** p.', '**Scope:** capabilities: core', '**Evidence:** c1', '**Occurrences:** 4', '**Last seen:** 2', '**Promoted:** Article I (v1.0)', '',
    '## Retired', '',
    '### L-007 [lesson] Retired rule', '', '**Statement:** r.', '**Scope:** capabilities: core', '**Evidence:** c1', '**Occurrences:** 4', '**Last seen:** 2', '**Retired:** stale', '',
  ].join('\n'));

  git('add', '-A');
  git('commit', '-q', '-m', 'base');

  assert.equal(sh(['new', 'add-feature', '--track', 'full']).status, 0);
  write('docs/changes/add-feature/specs/core/spec.md', [
    '# Delta: Core', '', '**Capability:** `core`', '', '## ADDED Requirements', '',
    '### REQ CORE-003: New', '', 'The system SHALL three.', '',
    '#### Scenario CORE-003.S1: Ok', '', '- **Given** g', '- **When** w', '- **Then** t', '',
  ].join('\n'));
  write('docs/changes/add-feature/plan.md', [
    '# Plan: add-feature', '', '## Summary', '', 'S.', '', '## Constitution Check', '', 'C.', '',
    '## Complexity Tracking', '', 'None.', '', '## Test Strategy', '', 'Maps S1.', '',
    '## Testing Notes', '', 'Extra notes not part of Test Strategy.', '', '## Decisions', '', '### D-01: Choice', '', '**Choice:** A', '**Alternatives:** B', '**Rationale:** R', '',
  ].join('\n'));
  write('docs/changes/add-feature/tasks.md', [
    '# Tasks: add-feature', '', '## Phase 1: Core', '',
    '- [x] T001 [TEST] [CORE-003] Test in `test/core.test.js` — verify: red',
    '  - evidence red 2026-12-11: `node --test` exit 1',
    '- [ ] T002 [CORE-003] after T001 Impl in `src/core/calc.js` — verify: green',
    '- [ ] T003 [CORE-003] after T002 Docs — verify: manual', '',
  ].join('\n'));
  // Seed machine state keys into .medra.yaml to ensure `slice state` strips them
  const yamlPath = path.join(dir, 'docs/changes/add-feature/.medra.yaml');
  fs.appendFileSync(yamlPath, 'test_hashes:\n  T001:\n    test/core.test.js: deadbeef\ntest_snapshots:\n  deadbeef: H4sIAAAA\nhandoff_snapshots:\n  x: 1\n');

  // Also seed an archived change to test archived `slice state`
  write('docs/changes/archive/2026-12-10-old-fix/.medra.yaml', [
    'change: old-fix', 'created: 2026-12-10', 'track: fast', 'phase: archived', 'diff_base: abc1234',
    'gates:', '  proposal: { status: approved }', 'gate_notes:', '  - { gate: proposal, note: "kept note" }',
    'reviews: []', 'track_history: []', 'blockers: []', 'verify_fix_rounds: 0', 'last_fix_round_at: null',
    'test_snapshots:', '  secret: H4sIAAAA', '',
  ].join('\n'));

  // 1. medra index (capabilities + next_id skipping retired CORE-002)
  const idx = JSON.parse(sh(['index']).stdout);
  assert.equal(idx.capabilities[0].capability, 'core');
  assert.deepEqual(idx.capabilities[0].retired, ['CORE-002']);
  assert.equal(idx.capabilities[0].next_id, 'CORE-003');
  assert.deepEqual(idx.active_changes, [{ change: 'add-feature', track: 'full', phase: 'proposed' }]);

  // 2. medra index --learnings (active only, stage filter, all, paths glob, occurrences order)
  const lrn = JSON.parse(sh(['index', '--learnings', 'core', '--paths', 'src/core/calc.js', '--stage', 'plan'], { MEDRA_SUBAGENT: '1' }).stdout);
  assert.deepEqual(lrn.learnings.map((l) => l.id), ['L-002', 'L-003', 'L-005', 'L-001']);
  // Respects context_max cap
  write('docs/config-flow.yaml', 'version: 1\nlanguage: en\ntesting:\n  mode: tdd\nlearning:\n  context_max: 2\n');
  const lrnCap = JSON.parse(sh(['index', '--learnings', 'core', '--paths', 'src/core/calc.js', '--stage', 'plan']).stdout);
  assert.deepEqual(lrnCap.learnings.map((l) => l.id), ['L-002', 'L-003']);

  // 3. medra slice state (active & archived, no test_snapshots/test_hashes/handoff_snapshots)
  const stAct = JSON.parse(sh(['slice', 'state', 'add-feature'], { MEDRA_SUBAGENT: '1' }).stdout);
  assert.equal(stAct.change, 'add-feature');
  assert.ok(stAct.diff_base);
  assert.equal(stAct.verify_fix_rounds, 0);
  assert.equal('test_snapshots' in stAct, false);
  assert.equal('test_hashes' in stAct, false);
  assert.equal('handoff_snapshots' in stAct, false);

  const stArch = JSON.parse(sh(['slice', 'state', 'docs/changes/archive/2026-12-10-old-fix']).stdout);
  assert.equal(stArch.change, 'old-fix');
  assert.equal(stArch.gate_notes[0].note, 'kept note');
  assert.equal('test_snapshots' in stArch, false);

  // 4. medra slice req (living vs delta with --change)
  const reqLiving = JSON.parse(sh(['slice', 'req', 'CORE-001']).stdout);
  assert.equal(reqLiving.source, 'living');
  assert.match(reqLiving.content, /Scenario CORE-001\.S1/);
  const reqDelta = JSON.parse(sh(['slice', 'req', 'CORE-003', '--change', 'add-feature']).stdout);
  assert.equal(reqDelta.source, 'delta');
  assert.match(reqDelta.content, /The system SHALL three/);

  // 5. medra slice section (exact stop before ## Testing Notes, --to-end, traversal blocked)
  const secOnly = JSON.parse(sh(['slice', 'section', 'docs/changes/add-feature/plan.md', 'Test Strategy']).stdout);
  assert.match(secOnly.content, /Maps S1/);
  assert.doesNotMatch(secOnly.content, /Testing Notes/);
  const secEnd = JSON.parse(sh(['slice', 'section', 'docs/changes/add-feature/plan.md', 'Test Strategy', '--to-end']).stdout);
  assert.match(secEnd.content, /Testing Notes/);
  assert.match(secEnd.content, /### D-01: Choice/);
  assert.equal(sh(['slice', 'section', '../outside.txt', 'Foo']).status, 2);

  // 6. medra slice config & tasks
  const cfg = JSON.parse(sh(['slice', 'config', 'testing']).stdout);
  assert.equal(cfg.value.mode, 'tdd');
  assert.equal(sh(['slice', 'config', 'nope']).status, 2);
  const tRange = JSON.parse(sh(['slice', 'tasks', 'add-feature', '--ids', 'T001-T002']).stdout);
  assert.deepEqual(tRange.tasks.map((t) => t.id), ['T001', 'T002']);
  const tOpen = JSON.parse(sh(['slice', 'tasks', 'add-feature', '--open']).stdout);
  assert.deepEqual(tOpen.tasks.map((t) => t.id), ['T002', 'T003']);

  // 7. medra drift --json (after editing src/core/calc.js without active change touching core? Wait: add-feature touches core, so drift ignores active change; test unmapped/new spec drift!)
  write('docs/specs/billing/spec.md', '# Billing\n\n**Capability:** `billing`\n**ID prefix:** `BILL`\n**Paths:** `src/billing/**`\n\n## Purpose\n\nBill.\n\n## Requirements\n\n### REQ BILL-001: Pay\n\nThe system SHALL pay.\n\n#### Scenario BILL-001.S1: Ok\n\n- **Given** a\n- **When** b\n- **Then** c\n');
  write('src/billing/pay.js', 'export const pay = () => 1;\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'add billing');
  write('src/billing/pay.js', 'export const pay = () => 2;\n');
  const driftRes = JSON.parse(sh(['drift']).stdout);
  assert.ok(driftRes.drifted.some((d) => d.capability === 'billing'), JSON.stringify(driftRes));
});

test('engine: medra suite reuses a green run on the same code and never runs twice at once', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'medra-suite-'));
  const counter = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'medra-suite-count-')), 'runs');
  const write = (rel, content) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), content); };
  const sh = (args) => spawnSync(process.execPath, [engine, ...args, '--json'], { encoding: 'utf8', cwd: dir });
  const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const runs = () => (fs.existsSync(counter) ? fs.readFileSync(counter, 'utf8').length : 0);
  const out = (r) => JSON.parse(r.stdout.trim().split('\n').pop());

  git('init', '-q'); git('config', 'user.name', 'tester'); git('config', 'user.email', 't@example.com');
  // The "suite" counts its runs outside the project (so it does not change the fingerprint) and takes a while.
  write('suite.js', `require('fs').appendFileSync(${JSON.stringify(counter)}, 'x'); setTimeout(() => {}, 1500);\n`);
  assert.equal(sh(['init', '--testing-mode', 'tdd', '--testing-command', 'node suite.js']).status, 0);
  write('docs/constitution.md', '# Constitution\n\n**Status:** draft\n\n## Articles\n\n### Article I: Tests\n\nEvery change MUST have tests.\n\n**Gate:** Tested?\n**Rationale:** Safety.\n\n## Amendments\n\n| Version | Date | Change | Source |\n|---|---|---|---|\n');
  assert.equal(sh(['constitution', 'ratify', '--note', 'Init']).status, 0);
  write('src/a.js', 'export const a = 1;\n');
  git('add', '-A'); git('commit', '-qm', 'base');
  assert.equal(sh(['new', 'add-thing', '--track', 'fast']).status, 0);

  write('src/a.js', 'export const a = 2;\n');
  const first = sh(['suite', 'add-thing']);
  assert.equal(first.status, 0, first.stdout + first.stderr);
  assert.equal(runs(), 1);
  const again = sh(['suite', 'add-thing']);
  assert.equal(again.status, 0);
  assert.equal(out(again).reused, true, 'a second call on the same code reuses the green run');
  assert.equal(runs(), 1);

  write('src/a.js', 'export const a = 3;\n');
  const both = await Promise.all([0, 1].map(() => execFileAsync(process.execPath, [engine, 'suite', 'add-thing', '--json'], dir)));
  assert.deepEqual(both.map((r) => r.code), [0, 0]);
  assert.equal(runs(), 2, 'two calls at once run the suite once: the second waits and reuses it');
  assert.equal(JSON.parse(sh(['validate', 'add-thing', '--stage', 'tasks']).stdout).findings.filter((f) => f.rule === 'verify.suite').length, 0);
});

function execFileAsync(bin, args, cwd) {
  return new Promise((resolve) => {
    const p = spawn(bin, args, { cwd });
    let stdout = '';
    p.stdout.on('data', (d) => { stdout += d; });
    p.on('close', (code) => resolve({ code, stdout }));
  });
}

test('engine: medra slice intake gives an implementer its whole intake in one call', async () => {
  const { buildBase, commit, STATES } = await import('../eval/medra-flow/fixture.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'medra-intake-'));
  buildBase(dir);
  const change = STATES['statement-approved'](dir);
  commit(dir, 'state');
  const r = spawnSync(process.execPath, [engine, 'slice', 'intake', change, '--ids', 'T001-T002', '--json'], { encoding: 'utf8', cwd: dir, env: { ...process.env, MEDRA_SUBAGENT: '1' } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const out = JSON.parse(r.stdout);
  assert.deepEqual(out.tasks.map((t) => t.id), ['T001', 'T002']);
  assert.ok(out.requirements.length >= 1 && out.requirements.every((q) => q.source === 'delta' && /### REQ /.test(q.content)), JSON.stringify(out.requirements));
  assert.equal(out.track, 'fast');
  assert.match(out.test_strategy, /^## Why/);
  assert.equal(out.testing.mode, 'tdd');
  assert.ok(out.files.some((f) => f.startsWith('test/')), JSON.stringify(out.files));
  assert.ok(Array.isArray(out.learnings));
  assert.equal(out.settled, null);
  const open = JSON.parse(spawnSync(process.execPath, [engine, 'slice', 'intake', change, '--json'], { encoding: 'utf8', cwd: dir }).stdout);
  assert.equal(open.tasks.length, open.tasks.filter((t) => !t.done).length);
});

test('engine: medra preflight runs verify\'s checks in one call, without the verify gate', async () => {
  const { buildBase, commit, STATES } = await import('../eval/medra-flow/fixture.mjs');
  // The fixture runs `node --test` in the project: it must not think it is nested in this test run.
  delete process.env.NODE_TEST_CONTEXT;
  const sh = (dir, args) => spawnSync(process.execPath, [engine, ...args, '--json'], { encoding: 'utf8', cwd: dir });
  const ready = fs.mkdtempSync(path.join(os.tmpdir(), 'medra-preflight-'));
  buildBase(ready);
  const change = STATES['memo-applied'](ready);
  commit(ready, 'state');
  const ok = sh(ready, ['preflight', change]);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  const out = JSON.parse(ok.stdout);
  assert.equal(out.ready, true);
  assert.equal(out.round, 1);
  assert.equal(out.verify_fix_rounds, 0);
  assert.ok(out.diff_base && out.diff_base !== 'none');
  assert.equal(out.suite.exit, 0);
  assert.deepEqual(out.uncovered, []);
  assert.match(out.report_paths.reviewer, new RegExp(`^docs/changes/${change}/reviews/\\d{4}-\\d{2}-\\d{2}-verify-agent-r1\\.md$`));
  assert.equal(out.report_paths.security, undefined, 'no security report path when security is not relevant');
  assert.match(out.head, /^[0-9a-f]{7,}$/);
  assert.match(out.today, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(typeof out.language, 'string');
  assert.deepEqual(out.pending_dispatch, []);
  assert.match(out.next, /dispatch the reviewer/);
  // A dispatch noted `sent` whose report is not on disk is reported as pending.
  fs.writeFileSync(path.join(ready, `docs/changes/${change}/handoff.md`), `# Handoff\n\n## Settled\n\n## Dispatched\n\n- verify r1 · reviewer · reviews/2026-01-01-verify-agent-r1.md · HEAD abc · sent\n`);
  assert.equal(JSON.parse(sh(ready, ['preflight', change]).stdout).pending_dispatch.length, 1);
  // An apply implementer left `sent` is not a verify receiver: it must not hold the round back.
  fs.writeFileSync(path.join(ready, `docs/changes/${change}/handoff.md`), `# Handoff\n\n## Settled\n\n## Dispatched\n\n- apply · implementer · T001–T002 · HEAD abc · sent\n`);
  assert.deepEqual(JSON.parse(sh(ready, ['preflight', change]).stdout).pending_dispatch, []);
  fs.writeFileSync(path.join(ready, `docs/changes/${change}/handoff.md`), `# Handoff\n\n## Settled\n\n## Dispatched\n\n- verify r1 · reviewer · reviews/2026-01-01-verify-agent-r1.md · HEAD abc · sent\n`);
  // `medra review` returns what the coordinator checks a response against, without reading the report.
  const rp = `docs/changes/${change}/reviews/2026-01-01-verify-agent-r1.md`;
  fs.mkdirSync(path.join(ready, path.dirname(rp)), { recursive: true });
  fs.writeFileSync(path.join(ready, rp), '# Review: x — verify\n\n**Stage:** verify\n**Verdict:** fail\n**Counts:** critical 1 · major 0 · minor 1\n**Reviewer:** reviewer agent\n**Date:** 2026-01-01\n\n## Summary\n\nS.\n\n## Findings\n\n### F-01 [critical] Limit off by ten\n\n**Where:** `src/a.js:1`\n**Problem:** p\n**Fix:** f\n\n### F-02 [minor] Name\n\n**Where:** `src/a.js:2`\n**Problem:** p\n**Fix:** f\n\n## Coverage\n\n| Requirement | Evidence | Status |\n|---|---|---|\n| `LEDG-005` | none | unverified |\n');
  const rv = JSON.parse(sh(ready, ['review', change, '--report', rp, '--by', 'reviewer agent']).stdout);
  assert.deepEqual(rv.counts, { critical: 1, major: 0, minor: 1 });
  assert.deepEqual(rv.findings.map((f) => `${f.id} ${f.severity}`), ['F-01 critical', 'F-02 minor']);
  assert.equal(rv.unverified, 1);
  assert.equal(JSON.parse(sh(ready, ['preflight', change]).stdout).suite.reused, true, 'a second preflight on the same code reuses the green suite');

  const early = fs.mkdtempSync(path.join(os.tmpdir(), 'medra-preflight-open-'));
  buildBase(early);
  const c2 = STATES['statement-approved'](early);
  commit(early, 'state');
  const no = sh(early, ['preflight', c2]);
  assert.equal(no.status, 1);
  assert.ok(JSON.parse(no.stdout).findings.some((f) => f.rule === 'preflight.tasks'));
});

test('engine: medra agents kiro writes one agent both Kiro engines load, and never replaces a foreign file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'medra-kiro-'));
  const sh = (args) => spawnSync(process.execPath, [engine, ...args, '--json'], { encoding: 'utf8', cwd: dir });
  assert.equal(sh(['init', '--testing-mode', 'tdd', '--testing-command', 'npm test -- --ci']).status, 0);
  const first = JSON.parse(sh(['agents', 'kiro']).stdout);
  assert.equal(first.changed, true);
  const file = path.join(dir, '.kiro', 'agents', 'medra-subagent.json');
  const agent = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(agent.name, 'medra-subagent');
  const regexes = agent.toolsSettings.shell.allowedCommands.map((r) => new RegExp(`^(?:${r})$`));
  const v2 = (cmd) => regexes.some((r) => r.test(cmd));
  assert.ok(v2('npm test -- --ci'), 'the test command');
  assert.ok(v2('npm test -- --ci test/a.test.js'), 'a targeted run of the test command');
  assert.ok(v2('MEDRA_SUBAGENT=1 node /abs/.kiro/skills/medra-flow/scripts/medra.mjs status x --json'), 'the engine, absolute');
  assert.ok(v2('node .kiro/skills/medra-flow/scripts/medra.mjs status --json'), 'the engine, relative');
  assert.ok(v2('git diff abc123 -- src'));
  assert.ok(!v2('rm -rf src') && !v2('git push origin main') && !v2('npm install evil'), 'nothing else');
  const globs = agent.permissions.rules.find((r) => r.capability === 'shell').match;
  assert.ok(globs.includes('npm test -- --ci') && globs.includes('npm test -- --ci *') && globs.includes('git diff *'));
  assert.equal(JSON.parse(sh(['agents', 'kiro']).stdout).changed, false, 'idempotent');
  fs.writeFileSync(file, '{"name":"medra-subagent","description":"mine"}\n');
  const foreign = sh(['agents', 'kiro']);
  assert.equal(foreign.status, 1);
  assert.equal(JSON.parse(foreign.stdout).findings[0].rule, 'agents.foreign');
  assert.equal(sh(['agents', 'kiro', '--force']).status, 0);
});
