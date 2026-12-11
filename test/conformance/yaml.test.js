// medra-flow's zero-dependency YAML against the `yaml` package flow uses (the oracle, found next to
// MEDRA_FLOW_BIN): what flow writes must be read back identically, what medra-flow writes must be
// byte-identical to flow's, and hand-written configs must parse the same.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import * as ours from '../../catalog-skills/medra-flow/scripts/lib/yaml.js';
import { FLOW_BIN, skipReason } from './fixtures.js';

const oraclePath = FLOW_BIN ? path.resolve(FLOW_BIN, '..', '..', 'node_modules', 'yaml', 'dist', 'index.js') : null;
const skip = skipReason || (fs.existsSync(oraclePath) ? false : `yaml package not found at ${oraclePath}`);
const oracle = skip ? null : (await import(pathToFileURL(oraclePath).href)).default;

const STRINGS = ['plain', 'has: colon', 'true', 'false', 'null', '~', '1.0', '42', '-1', '0x1F', '1e3', '.5', 'yes', 'no', '', ' lead', 'trail ',
  '- dash', '-dash', '#hash', 'x #y', 'a#b', 'quote"in', "it's", '@at', '`tick`', '?q', '? q', ':colon', '>gt', '|pipe', '[x]', '{x}', 'a, b', '*star',
  '!bang', '%pct', '&amp', 'a\tb', 'über', 'x: ', '2026-12-11', '2026-12-11T10:00:00Z', 'src/**/*.test.*', '**/*.js', 'node --test',
  'npm test -- --grep "a b"', 'multi\nline', 'multi\nline\n', 'multi\nline\n\n', 'a\n\nb', 'line one\n  indented two', '---', '...', 'C:\\path',
  'tab\tthen: colon', 'ends with colon:', 'emoji 🚀', '3f2a9c1', '1234567', 'H4sIAAAAAAAAA+3OvYrCQBSG4X6u4us0', 'a "quoted" word'];

const STATES = [
  { change: 'add-x', created: '2026-12-11', track: 'full', phase: 'implementing', diff_base: '3f2a9c1', gates: { proposal: { status: 'approved', by: 'Tiago Cavalli', at: '2026-12-11T10:00:00Z', hash: 'ab'.repeat(32), note: null }, plan: { status: 'pending' } },
    gate_notes: [{ gate: 'plan', by: 'Ana', at: '2026-12-11T10:00:00Z', note: 'split it: in two' }, { gate: 'tasks', by: 'x', at: 't', note: 'multi\nline note' }],
    reviews: [], track_history: [], blockers: [{ task: 'T005', at: 't', note: 'SMTP sandbox unavailable', resolved: false }], verify_fix_rounds: 0, last_fix_round_at: null,
    test_hashes: { T001: { 'test/a.test.js': 'cd'.repeat(32) } }, test_snapshots: { ['cd'.repeat(32)]: 'H4sIAAAA+/=' },
    suite: { at: 't', exit: 0, commands: ['npm test --', 'npm run lint'], fingerprint: 'ef'.repeat(32) },
    handoff_snapshots: { check: { 1: { 'src/a.js': '01'.repeat(32) }, 2: {} } } },
  { nested: { deep: { deeper: [{ a: 1 }, { b: null }, [], {}, [1, [2, 3]], 'x'] } }, nums: [0, -3, 1.5, 1e21, 0.1], bools: [true, false], empty: [], obj: {} },
  Object.fromEntries(STRINGS.map((s, i) => [`k${i}`, s])),
  Object.fromEntries(STRINGS.filter(Boolean).map((s) => [s, 1])),
  { list: STRINGS },
];

test('stringify is byte-identical to the yaml package (lineWidth 0)', { skip }, () => {
  for (const v of STATES) assert.equal(ours.stringify(v), oracle.stringify(v, { lineWidth: 0 }));
});

test('parse reads what the yaml package writes', { skip }, () => {
  for (const v of STATES) {
    for (const opts of [{ lineWidth: 0 }, {}]) {
      const text = oracle.stringify(v, opts);
      assert.deepEqual(ours.parse(text), oracle.parse(text), text);
    }
  }
});

test('parse reads long values the yaml package folds at its default width (flow init writes config that way)', { skip }, () => {
  const v = { testing: { command: `npm test -- ${'--reporter spec '.repeat(12)}`, checks: [`eslint ${'src/ '.repeat(30)}`] }, note: `a "quoted" ${'long words '.repeat(15)}: and more` };
  const text = oracle.stringify(v);
  assert.ok(text.split('\n').some((l) => l.length > 0 && l.startsWith('    ') && !l.trim().startsWith('-')), 'the oracle folded something');
  assert.deepEqual(ours.parse(text), oracle.parse(text));
});

test('parse reads hand-written configs like the yaml package', { skip }, () => {
  const configs = [
    `version: 1\nlanguage: pt-BR                 # BCP-47 tag\nintegrations: [claude, antigravity]\ntesting:\n  mode: tdd                     # tdd | test-after | none\n  command: "npm test --"\n  checks: ["npm run lint"]\n  allow-additive-test-edits: false\n  paths: ["test/**", "**/*.test.*"]\napply:\n  granularity: batch\n  batch_max_tasks: 4\nmodels:\n  default: inherit\n  claude:\n    apply: haiku\n    verify: opus\n`,
    `# comment first\n---\nversion: 1\ntesting:\n  mode: 'test-after'\n  command: npm test -- --grep 'it''s'\n  paths:\n  - test/**\n  - tests/**\nlearning: { max_active: 40, promote_after: 3 }\nverify:\n  diff_exclude: []\n`,
    `gates:\n  proposal: { status: approved, by: Tiago, at: 2026-10-29T14:02:11Z, hash: abc, note: null }\ngate_notes:\n  - { gate: proposal, by: Tiago, at: 2026-10-29T14:02:11Z, note: "split the email template into its own task" }\n`,
    `note: |\n  first\n\n  third\nfold: >-\n  one\n  two\n\n  four\nkeep: |+\n  x\n\nafter: 1\n`,
  ];
  for (const text of configs) assert.deepEqual(ours.parse(text), oracle.parse(text), text);
});

test('round trip: what medra-flow writes, the yaml package reads back as the same value', { skip }, () => {
  for (const v of STATES) assert.deepEqual(oracle.parse(ours.stringify(v)), JSON.parse(JSON.stringify(v)));
});
