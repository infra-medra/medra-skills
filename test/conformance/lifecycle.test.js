// Full change lifecycle through medra-flow's engine (small and large docs): init, ratify, gates,
// red/green TDD checkpoints, test-tamper guard, block/unblock, coverage, suite, verify-fix limit,
// review rounds, learnings, archive and usage errors.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fixtureDocs } from '../../bench/fixture.mjs';
import { SKILL_BIN } from './fixtures.js';

const CHANGE = 'add-payload-validation';
const C = `docs/changes/${CHANGE}`;

const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const write = (root, rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };

function run(cwd, args, env = {}) {
  const e = { ...process.env, ...env };
  if (!env.MEDRA_SUBAGENT) delete e.MEDRA_SUBAGENT;
  const r = spawnSync(process.execPath, [SKILL_BIN, ...args, '--json'], { cwd, encoding: 'utf8', env: e });
  let json = null;
  try { json = JSON.parse(r.stdout.trim().split('\n').pop()); } catch { /* not JSON */ }
  return { code: r.status, json, stdout: r.stdout, stderr: r.stderr };
}

for (const large of [false, true]) test(`lifecycle (${large ? 'large' : 'small'} docs): full change from init to archive`, { timeout: 180_000 }, (t) => {
  const d = fixtureDocs({ large });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'medra-lifecycle-'));
  git(root, 'init', '-q');
  git(root, 'config', 'user.name', 'conformance');
  git(root, 'config', 'user.email', 'c@example.com');
  write(root, 'package.json', '{ "name": "ledger", "type": "module" }\n');
  write(root, 'src/processor.js', d.code('processor', 4));
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'base');

  const log = [];
  const step = (label, args, { files = {}, env = {}, expectCode = 0 } = {}) => {
    for (const [rel, text] of Object.entries(files)) write(root, rel, text);
    const res = run(root, args, env);
    log.push(`${label}: ${res.code}`);
    assert.equal(res.code, expectCode, `${label}: exit ${res.code}, expected ${expectCode}\n${res.stdout}${res.stderr}`);
    return res;
  };

  step('init', ['init', '--testing-mode', 'tdd', '--language', 'en', '--testing-command', 'node --test']);
  step('new before ratify', ['new', CHANGE, '--track', 'full'], { expectCode: 1 });
  step('ratify', ['constitution', 'ratify', '--note', 'Initial', '--by', 'conformance'], { files: { 'docs/constitution.md': d.constitution } });
  step('validate specs', ['validate', '--project', 'specs'], { files: { 'docs/specs/core/spec.md': d.living, 'docs/specs/partners/spec.md': d.living2 } });
  step('new', ['new', CHANGE, '--track', 'full']);
  step('validate proposal, missing', ['validate', CHANGE, '--stage', 'proposal'], { expectCode: 1 });
  step('validate proposal', ['validate', CHANGE, '--stage', 'proposal'], { files: { [`${C}/proposal.md`]: d.proposal, [`${C}/specs/core/spec.md`]: d.delta } });
  step('gate proposal', ['gate', CHANGE, 'proposal', '--approve', '--by', 'conformance', '--note', 'go']);
  step('gate refused to a sub-agent', ['gate', CHANGE, 'plan', '--approve', '--by', 'x'], { env: { MEDRA_SUBAGENT: '1' }, expectCode: 1 });
  step('validate plan', ['validate', CHANGE, '--stage', 'plan'], { files: { [`${C}/plan.md`]: d.plan, [`${C}/contracts/payload.schema.json`]: d.contract, [`${C}/threat-model.md`]: d.threat } });
  step('gate plan, request changes', ['gate', CHANGE, 'plan', '--request-changes', '--note', 'name the size limit', '--by', 'conformance']);
  step('gate plan', ['gate', CHANGE, 'plan', '--approve', '--by', 'conformance']);
  step('validate tasks', ['validate', CHANGE, '--stage', 'tasks'], { files: { [`${C}/tasks.md`]: d.tasks } });
  step('gate tasks', ['gate', CHANGE, 'tasks', '--approve', '--by', 'conformance']);
  const st = step('status', ['status', CHANGE]);
  assert.deepEqual(
    Object.fromEntries(Object.entries(st.json.gates).map(([k, v]) => [k, v.status])),
    { proposal: 'approved', plan: 'approved', tasks: 'approved', verify: 'pending' },
  );
  step('track switch refused without reason', ['track', CHANGE, 'fast'], { expectCode: 2 });

  // Apply, red then green, with the real test-file lock.
  const red = 'node -e "process.exit(1)"';
  const green = 'node -e 0';
  step('green before red refused', ['task', 'done', CHANGE, 'T002', '--run', green], { expectCode: 1 });
  step('T001 red', ['task', 'done', CHANGE, 'T001', '--run', red, '--kind', 'red'], { files: { 'test/schema.test.js': '// CORE-003.S1 CORE-003.S2\nimport test from "node:test";\ntest("CORE-003.S1 rejects", () => {});\n' } });
  step('T002 green', ['task', 'done', CHANGE, 'T002', '--run', green], { files: { 'src/schema.js': d.code('schema', 3) } });
  const tampered = step('T003 tampered test refused', ['task', 'done', CHANGE, 'T003', '--run', green], { files: { 'test/schema.test.js': '// CORE-003.S1 CORE-003.S2\nimport test from "node:test";\n' }, expectCode: 1 });
  assert.equal(tampered.json.findings.find((x) => x.rule === 'task.test-tampered')?.classification, 'weakening');
  step('T003 with authorized edit', ['task', 'done', CHANGE, 'T003', '--run', green, '--allow-test-edit', '--reason', 'user: drop the placeholder test']);
  step('T004 block', ['task', 'block', CHANGE, 'T004', '--note', 'sandbox down']);
  step('T004 unblock', ['task', 'unblock', CHANGE, 'T004']);
  step('T004 red', ['task', 'done', CHANGE, 'T004', '--run', red, '--kind', 'red'], { files: { 'test/processor.test.js': '// CORE-001.S1 CORE-001.S2 CORE-001.S3\nimport test from "node:test";\ntest("CORE-001.S1 ok", () => {});\n' } });
  for (const task of ['T005', 'T006', 'T007', 'T008']) step(`${task} green`, ['task', 'done', CHANGE, task, '--run', green], { files: { 'src/processor.js': d.code('processor', 4 + Number(task.slice(-1))) } });
  step('evidence refused for a requirement task', ['task', 'done', CHANGE, 'T008', '--evidence', 'looked fine'], { expectCode: 1 });

  // Verify.
  step('coverage', ['coverage', CHANGE]);
  step('validate verify, no report', ['validate', CHANGE, '--stage', 'verify'], { expectCode: 1 });
  step('suite', ['suite', CHANGE]);
  const today = new Date();
  const ymd = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const report = (verdict, counts, findings) => `# Review: ${CHANGE} — verify\n\n**Stage:** verify\n**Verdict:** ${verdict}\n**Counts:** ${counts}\n**Reviewer:** reviewer agent\n**Date:** ${ymd}\n\n## Summary\n\nOk.\n\n## Findings\n\n${findings}\n\n## Coverage\n\n| Requirement | Evidence | Status |\n|---|---|---|\n| CORE-001 | test/processor.test.js | met |\n| CORE-003 | test/schema.test.js | met |\n`;
  const sec = (round) => `# Security Report: ${CHANGE} — round ${round}\n\n**Stage:** security\n**Verdict:** pass\n**Counts:** critical 0 · high 0 · medium 0 · low 0 · info 0\n**Reviewer:** security agent\n**Date:** ${ymd}\n\n## Summary\n\nOk.\n`;
  const r1 = `${C}/reviews/${ymd}-verify-agent-r1.md`;
  const r2 = `${C}/reviews/${ymd}-verify-agent-r2.md`;
  step('review r1 (fail)', ['review', CHANGE, '--report', r1, '--by', 'reviewer agent'], { files: { [r1]: report('fail', 'critical 0 · major 1 · minor 0', '### F-01 [major] Size limit not enforced\n\nFix: check the size first.'), [`${C}/reviews/${ymd}-security-agent-r1.md`]: sec(1) } });
  step('verify-fix', ['verify-fix', CHANGE]);
  step('verify-fix again refused', ['verify-fix', CHANGE], { expectCode: 1 });
  step('suite after fix', ['suite', CHANGE], { files: { 'src/schema.js': d.code('schema', 5) } });
  step('review r2 (pass)', ['review', CHANGE, '--report', r2, '--by', 'reviewer agent'], { files: { [r2]: report('pass', 'critical 0 · major 0 · minor 0', 'None.'), [`${C}/reviews/${ymd}-security-agent-r2.md`]: sec(2) } });
  step('validate verify', ['validate', CHANGE, '--stage', 'verify']);
  step('gate verify', ['gate', CHANGE, 'verify', '--approve', '--by', 'conformance']);

  // Learnings and archive.
  step('learn add', ['learn', 'add', '--type', 'lesson', '--title', 'Size before parse', '--statement', 'Check the body size before JSON.parse.', '--change', CHANGE, '--capabilities', 'core', '--stages', 'plan,apply']);
  step('learn bump', ['learn', 'bump', 'L-001', '--change', CHANGE]);
  step('learn status', ['learn', 'status']);
  step('learn candidates', ['learn', 'candidates']);
  step('archive dry run', ['archive', CHANGE, '--dry-run']);
  step('archive', ['archive', CHANGE]);
  step('status after archive', ['status']);
  step('validate specs after archive', ['validate', '--project', 'specs']);
  step('unknown command', ['frobnicate'], { expectCode: 2 });
  step('unknown option', ['status', '--frob'], { expectCode: 2 });

  t.diagnostic(log.join(' · '));
  fs.rmSync(root, { recursive: true, force: true });
  assert.ok(log.length > 40, log.join('\n'));
});
