// The whole life of a change, run twice — once with the flow CLI, once with medra-flow's engine — on
// two identical copies of one project. After every step the two must agree on the exit code, the
// JSON they print, and every file under docs/. Then each engine reads the other's result: no gate
// may read `stale`, and validation must agree. Needs MEDRA_FLOW_BIN (else skipped).
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { fixtureDocs } from '../../bench/fixture.mjs';
import { FLOW_BIN, skipReason } from './fixtures.js';

const SKILL_BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'catalog-skills', 'medra-flow', 'scripts', 'medra.mjs');
const CHANGE = 'add-payload-validation';
const C = `docs/changes/${CHANGE}`;

const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const write = (root, rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };

function run(bin, cwd, args, env = {}) {
  const e = { ...process.env, ...env };
  if (!env.MEDRA_SUBAGENT) delete e.MEDRA_SUBAGENT;
  const r = spawnSync(process.execPath, [bin, ...args, '--json'], { cwd, encoding: 'utf8', env: e });
  let json = null;
  try { json = JSON.parse(r.stdout.trim().split('\n').pop()); } catch { /* not JSON */ }
  return { code: r.status, json, stdout: r.stdout, stderr: r.stderr };
}

// Timestamps and the two roots differ between the runs by construction.
const normalize = (s, roots) => roots.reduce((acc, r) => acc.split(r).join('<root>'), s)
  .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z/g, '<ts>')
  .replace(/"(duration_ms|elapsed_ms)":\d+/g, '"$1":0');

function docsTree(root) {
  const out = {};
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(rel); else out[rel] = fs.readFileSync(path.join(root, rel), 'utf8');
    }
  };
  if (fs.existsSync(path.join(root, 'docs'))) walk('docs');
  return out;
}

for (const large of [false, true]) test(`lifecycle (${large ? 'large' : 'small'} docs): flow and medra-flow agree at every step, on output and on docs/`, { skip: skipReason, timeout: 180_000 }, (t) => {
  const d = fixtureDocs({ large });
  // One project, then two byte-identical copies (same git history, so the same diff_base).
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'medra-lifecycle-'));
  const seed = path.join(base, 'seed');
  fs.mkdirSync(seed);
  git(seed, 'init', '-q');
  git(seed, 'config', 'user.name', 'conformance');
  git(seed, 'config', 'user.email', 'c@example.com');
  write(seed, 'package.json', '{ "name": "ledger", "type": "module" }\n');
  write(seed, 'src/processor.js', d.code('processor', 4));
  git(seed, 'add', '-A');
  git(seed, 'commit', '-q', '-m', 'base');
  const roots = { flow: path.join(base, 'flow'), skill: path.join(base, 'skill') };
  for (const r of Object.values(roots)) fs.cpSync(seed, r, { recursive: true });
  const all = Object.values(roots);

  const log = [];
  /** One step on both copies: optional file writes, then the same command; outputs and docs/ must match. */
  const step = (label, args, { files = {}, env = {}, expectCode } = {}) => {
    const res = {};
    for (const [who, root] of Object.entries(roots)) {
      for (const [rel, text] of Object.entries(files)) write(root, rel, text);
      res[who] = args ? run(who === 'flow' ? FLOW_BIN : SKILL_BIN, root, args, env) : null;
    }
    if (args) {
      const f = res.flow;
      const s = res.skill;
      log.push(`${label}: flow ${f.code} / skill ${s.code}`);
      assert.equal(s.code, f.code, `${label}: exit code — flow ${f.code}, skill ${s.code}\nflow: ${f.stdout}${f.stderr}\nskill: ${s.stdout}${s.stderr}`);
      if (expectCode !== undefined) assert.equal(f.code, expectCode, `${label}: flow exit ${f.code}, expected ${expectCode}\n${f.stdout}${f.stderr}`);
      assert.equal(normalize(s.stdout, all), normalize(f.stdout, all), `${label}: --json output differs`);
    }
    const tf = docsTree(roots.flow);
    const ts = docsTree(roots.skill);
    assert.deepEqual(Object.keys(ts).sort(), Object.keys(tf).sort(), `${label}: docs/ files differ`);
    for (const k of Object.keys(tf)) assert.equal(normalize(ts[k], all), normalize(tf[k], all), `${label}: ${k} differs`);
    return res.flow;
  };

  step('init', ['init', '--testing-mode', 'tdd', '--language', 'en', '--testing-command', 'node --test'], { expectCode: 0 });
  step('new before ratify', ['new', CHANGE, '--track', 'full'], { expectCode: 1 });
  step('ratify', ['constitution', 'ratify', '--note', 'Initial', '--by', 'conformance'], { files: { 'docs/constitution.md': d.constitution }, expectCode: 0 });
  step('validate specs', ['validate', '--project', 'specs'], { files: { 'docs/specs/core/spec.md': d.living, 'docs/specs/partners/spec.md': d.living2 }, expectCode: 0 });
  step('new', ['new', CHANGE, '--track', 'full'], { expectCode: 0 });
  step('validate proposal, missing', ['validate', CHANGE, '--stage', 'proposal'], { expectCode: 1 });
  step('validate proposal', ['validate', CHANGE, '--stage', 'proposal'], { files: { [`${C}/proposal.md`]: d.proposal, [`${C}/specs/core/spec.md`]: d.delta }, expectCode: 0 });
  step('gate proposal', ['gate', CHANGE, 'proposal', '--approve', '--by', 'conformance', '--note', 'go'], { expectCode: 0 });
  step('gate refused to a sub-agent', ['gate', CHANGE, 'plan', '--approve', '--by', 'x'], { env: { MEDRA_SUBAGENT: '1' }, expectCode: 1 });
  step('validate plan', ['validate', CHANGE, '--stage', 'plan'], { files: { [`${C}/plan.md`]: d.plan, [`${C}/contracts/payload.schema.json`]: d.contract, [`${C}/threat-model.md`]: d.threat } });
  step('gate plan, request changes', ['gate', CHANGE, 'plan', '--request-changes', '--note', 'name the size limit', '--by', 'conformance'], { expectCode: 0 });
  step('gate plan', ['gate', CHANGE, 'plan', '--approve', '--by', 'conformance'], { expectCode: 0 });
  step('validate tasks', ['validate', CHANGE, '--stage', 'tasks'], { files: { [`${C}/tasks.md`]: d.tasks }, expectCode: 0 });
  step('gate tasks', ['gate', CHANGE, 'tasks', '--approve', '--by', 'conformance'], { expectCode: 0 });
  step('status', ['status', CHANGE], { expectCode: 0 });
  step('track switch refused without reason', ['track', CHANGE, 'fast'], {});

  // Apply, red then green, with the real test-file lock.
  const red = 'node -e "process.exit(1)"';
  const green = 'node -e 0';
  step('green before red refused', ['task', 'done', CHANGE, 'T002', '--run', green], {});
  step('T001 red', ['task', 'done', CHANGE, 'T001', '--run', red, '--kind', 'red'], { files: { 'test/schema.test.js': '// CORE-003.S1 CORE-003.S2\nimport test from "node:test";\ntest("CORE-003.S1 rejects", () => {});\n' }, expectCode: 0 });
  step('T002 green', ['task', 'done', CHANGE, 'T002', '--run', green], { files: { 'src/schema.js': d.code('schema', 3) }, expectCode: 0 });
  step('T003 tampered test refused', ['task', 'done', CHANGE, 'T003', '--run', green], { files: { 'test/schema.test.js': '// CORE-003.S1 CORE-003.S2\nimport test from "node:test";\n' }, expectCode: 1 });
  step('T003 with authorized edit', ['task', 'done', CHANGE, 'T003', '--run', green, '--allow-test-edit', '--reason', 'user: drop the placeholder test'], {});
  step('T004 block', ['task', 'block', CHANGE, 'T004', '--note', 'sandbox down'], { expectCode: 0 });
  step('T004 unblock', ['task', 'unblock', CHANGE, 'T004'], { expectCode: 0 });
  step('T004 red', ['task', 'done', CHANGE, 'T004', '--run', red, '--kind', 'red'], { files: { 'test/processor.test.js': '// CORE-001.S1 CORE-001.S2 CORE-001.S3\nimport test from "node:test";\ntest("CORE-001.S1 ok", () => {});\n' }, expectCode: 0 });
  for (const t of ['T005', 'T006', 'T007', 'T008']) step(`${t} green`, ['task', 'done', CHANGE, t, '--run', green], { files: { 'src/processor.js': d.code('processor', 4 + Number(t.slice(-1))) } });
  step('evidence refused for a requirement task', ['task', 'done', CHANGE, 'T008', '--evidence', 'looked fine'], {});

  // Verify.
  step('coverage', ['coverage', CHANGE], { expectCode: 0 });
  step('validate verify, no report', ['validate', CHANGE, '--stage', 'verify'], {});
  step('suite', ['suite', CHANGE], { expectCode: 0 });
  const today = new Date();
  const ymd = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const report = (verdict, counts, findings) => `# Review: ${CHANGE} — verify\n\n**Stage:** verify\n**Verdict:** ${verdict}\n**Counts:** ${counts}\n**Reviewer:** reviewer agent\n**Date:** ${ymd}\n\n## Summary\n\nOk.\n\n## Findings\n\n${findings}\n\n## Coverage\n\n| Requirement | Evidence | Status |\n|---|---|---|\n| CORE-001 | test/processor.test.js | met |\n| CORE-003 | test/schema.test.js | met |\n`;
  const sec = (round) => `# Security Report: ${CHANGE} — round ${round}\n\n**Stage:** security\n**Verdict:** pass\n**Counts:** critical 0 · high 0 · medium 0 · low 0 · info 0\n**Reviewer:** security agent\n**Date:** ${ymd}\n\n## Summary\n\nOk.\n`;
  const r1 = `${C}/reviews/${ymd}-verify-agent-r1.md`;
  const r2 = `${C}/reviews/${ymd}-verify-agent-r2.md`;
  step('review r1 (fail)', ['review', CHANGE, '--report', r1, '--by', 'reviewer agent'], { files: { [r1]: report('fail', 'critical 0 · major 1 · minor 0', '### F-01 [major] Size limit not enforced\n\nFix: check the size first.'), [`${C}/reviews/${ymd}-security-agent-r1.md`]: sec(1) }, expectCode: 0 });
  step('verify-fix', ['verify-fix', CHANGE], { expectCode: 0 });
  step('verify-fix again refused', ['verify-fix', CHANGE], { expectCode: 1 });
  step('suite after fix', ['suite', CHANGE], { files: { 'src/schema.js': d.code('schema', 5) }, expectCode: 0 });
  step('review r2 (pass)', ['review', CHANGE, '--report', r2, '--by', 'reviewer agent'], { files: { [r2]: report('pass', 'critical 0 · major 0 · minor 0', 'None.'), [`${C}/reviews/${ymd}-security-agent-r2.md`]: sec(2) }, expectCode: 0 });
  step('validate verify', ['validate', CHANGE, '--stage', 'verify'], {});
  step('gate verify', ['gate', CHANGE, 'verify', '--approve', '--by', 'conformance'], {});

  // Learnings and archive.
  step('learn add', ['learn', 'add', '--type', 'lesson', '--title', 'Size before parse', '--statement', 'Check the body size before JSON.parse.', '--change', CHANGE, '--capabilities', 'core', '--stages', 'plan,apply'], { expectCode: 0 });
  step('learn bump', ['learn', 'bump', 'L-001', '--change', CHANGE], {});
  step('learn status', ['learn', 'status'], { expectCode: 0 });
  step('learn candidates', ['learn', 'candidates'], { expectCode: 0 });
  step('archive dry run', ['archive', CHANGE, '--dry-run'], {});
  step('archive', ['archive', CHANGE], {});
  step('status after archive', ['status'], { expectCode: 0 });
  step('validate specs after archive', ['validate', '--project', 'specs'], { expectCode: 0 });
  step('unknown command', ['frobnicate'], { expectCode: 2 });
  step('unknown option', ['status', '--frob'], { expectCode: 2 });

  t.diagnostic(log.join(' · '));
  fs.rmSync(base, { recursive: true, force: true });
  assert.ok(log.length > 40, log.join('\n'));
});

test('hand-over at a gate: each engine continues the other\'s change, no gate goes stale', { skip: skipReason, timeout: 120_000 }, () => {
  const d = fixtureDocs();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'medra-handover-'));
  git(root, 'init', '-q');
  git(root, 'config', 'user.name', 'conformance');
  git(root, 'config', 'user.email', 'c@example.com');
  write(root, 'src/processor.js', d.code('processor', 4));
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'base');
  const ok = (bin, args, files = {}) => {
    for (const [rel, text] of Object.entries(files)) write(root, rel, text);
    const r = run(bin, root, args);
    assert.equal(r.code, 0, `${path.basename(path.dirname(path.dirname(bin)))} ${args.join(' ')}: ${r.stdout}${r.stderr}`);
    return r.json;
  };
  const gates = (bin) => ok(bin, ['status', CHANGE]).gates;
  const approved = (g) => Object.fromEntries(Object.entries(g).map(([k, v]) => [k, v.status]));

  ok(FLOW_BIN, ['init', '--testing-mode', 'tdd', '--language', 'en']);
  ok(SKILL_BIN, ['constitution', 'ratify', '--note', 'Initial'], { 'docs/constitution.md': d.constitution, 'docs/specs/core/spec.md': d.living });
  ok(FLOW_BIN, ['new', CHANGE, '--track', 'full']);
  ok(SKILL_BIN, ['gate', CHANGE, 'proposal', '--approve', '--by', 'u'], { [`${C}/proposal.md`]: d.proposal, [`${C}/specs/core/spec.md`]: d.delta });
  assert.equal(gates(FLOW_BIN).proposal.status, 'approved', 'flow reads the skill\'s proposal gate as approved');
  ok(FLOW_BIN, ['gate', CHANGE, 'plan', '--approve', '--by', 'u'], { [`${C}/plan.md`]: d.plan, [`${C}/contracts/payload.schema.json`]: d.contract, [`${C}/threat-model.md`]: d.threat });
  ok(SKILL_BIN, ['gate', CHANGE, 'tasks', '--approve', '--by', 'u'], { [`${C}/tasks.md`]: d.tasks });
  assert.deepEqual(approved(gates(FLOW_BIN)), approved(gates(SKILL_BIN)));
  assert.deepEqual(approved(gates(FLOW_BIN)), { proposal: 'approved', plan: 'approved', tasks: 'approved', verify: 'pending' });
  for (const stage of ['proposal', 'plan', 'tasks']) {
    const f = run(FLOW_BIN, root, ['validate', CHANGE, '--stage', stage]);
    const s = run(SKILL_BIN, root, ['validate', CHANGE, '--stage', stage]);
    assert.equal(s.code, f.code, `validate ${stage}`);
  }
  fs.rmSync(root, { recursive: true, force: true });
});

test('hand-over in the middle of apply: a test locked by one engine is guarded by the other', { skip: skipReason, timeout: 120_000 }, () => {
  const d = fixtureDocs();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'medra-midapply-'));
  git(root, 'init', '-q');
  git(root, 'config', 'user.name', 'conformance');
  git(root, 'config', 'user.email', 'c@example.com');
  write(root, 'src/processor.js', d.code('processor', 4));
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'base');
  const go = (bin, args, files = {}) => { for (const [rel, text] of Object.entries(files)) write(root, rel, text); return run(bin, root, args); };
  const ok = (bin, args, files) => { const r = go(bin, args, files); assert.equal(r.code, 0, `${args.join(' ')}: ${r.stdout}${r.stderr}`); return r.json; };
  ok(FLOW_BIN, ['init', '--testing-mode', 'tdd', '--language', 'en']);
  ok(FLOW_BIN, ['constitution', 'ratify', '--note', 'Initial'], { 'docs/constitution.md': d.constitution, 'docs/specs/core/spec.md': d.living });
  ok(FLOW_BIN, ['new', CHANGE, '--track', 'full']);
  ok(FLOW_BIN, ['gate', CHANGE, 'proposal', '--approve', '--by', 'u'], { [`${C}/proposal.md`]: d.proposal, [`${C}/specs/core/spec.md`]: d.delta });
  ok(FLOW_BIN, ['gate', CHANGE, 'plan', '--approve', '--by', 'u'], { [`${C}/plan.md`]: d.plan, [`${C}/contracts/payload.schema.json`]: d.contract, [`${C}/threat-model.md`]: d.threat });
  ok(FLOW_BIN, ['gate', CHANGE, 'tasks', '--approve', '--by', 'u'], { [`${C}/tasks.md`]: d.tasks });
  const testFile = '// CORE-003.S1 CORE-003.S2\nimport test from "node:test";\ntest("CORE-003.S1 rejects", () => { if (1 !== 1) throw new Error(); });\n';
  // flow locks the test at red; medra-flow continues.
  ok(FLOW_BIN, ['task', 'done', CHANGE, 'T001', '--run', 'node -e "process.exit(1)"', '--kind', 'red'], { 'test/schema.test.js': testFile });
  ok(SKILL_BIN, ['task', 'done', CHANGE, 'T002', '--run', 'node -e 0'], { 'src/schema.js': d.code('schema', 2) });
  // A weakened test is refused by medra-flow, from flow's snapshot, with flow's classification.
  const weakened = go(SKILL_BIN, ['task', 'done', CHANGE, 'T003', '--run', 'node -e 0'], { 'test/schema.test.js': '// CORE-003.S1 CORE-003.S2\nimport test from "node:test";\n' });
  assert.equal(weakened.code, 1, weakened.stdout);
  const f = weakened.json.findings.find((x) => x.rule === 'task.test-tampered');
  assert.ok(f, weakened.stdout);
  assert.equal(f.classification, 'weakening');
  // Authorized by the user in medra-flow, then flow carries on from medra-flow's re-locked snapshot.
  ok(SKILL_BIN, ['task', 'done', CHANGE, 'T003', '--run', 'node -e 0', '--allow-test-edit', '--reason', 'user: drop the placeholder']);
  ok(FLOW_BIN, ['task', 'done', CHANGE, 'T004', '--run', 'node -e "process.exit(1)"', '--kind', 'red'], { 'test/processor.test.js': '// CORE-001.S1 CORE-001.S2 CORE-001.S3\nimport test from "node:test";\ntest("CORE-001.S1", () => {});\n' });
  const again = go(FLOW_BIN, ['task', 'done', CHANGE, 'T005', '--run', 'node -e 0'], { 'test/schema.test.js': '// CORE-003.S1\n' });
  assert.equal(again.code, 1, 'flow guards the snapshot medra-flow re-locked');
  for (const bin of [FLOW_BIN, SKILL_BIN]) assert.equal(run(bin, root, ['status', CHANGE]).json.tasks.done, 4);
  fs.rmSync(root, { recursive: true, force: true });
});
