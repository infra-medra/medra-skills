// Every awk / sed / grep recipe a medra-flow reference gives the agent is executed here, on a small
// docs/ tree in flow's format. A recipe that returns nothing — or cuts a requirement's scenarios
// off — would make the agent decide on half a document without noticing.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const refs = path.join(root, 'catalog-skills', 'medra-flow', 'references');
const CHANGE = 'docs/changes/add-x';

const scen = (id) => `#### Scenario ${id}: t\n\n- **Given** g\n- **When** w\n- **Then** t\n`;
const FILES = {
  'docs/specs/core/spec.md': `# Core\n\n**Capability:** \`core\`\n**ID prefix:** \`CORE\`\n\n## Purpose\n\nP.\n\n## Requirements\n\n### REQ CORE-001: One\n\nThe system SHALL one.\n\n${scen('CORE-001.S1')}\n${scen('CORE-001.S2')}\n### REQ CORE-002: Two\n\nThe system SHALL two.\n\n${scen('CORE-002.S1')}`,
  [`${CHANGE}/specs/core/spec.md`]: `# Delta: Core\n\n**Capability:** \`core\`\n\n## ADDED Requirements\n\n### REQ CORE-003: Three\n\nThe system SHALL three.\n\n${scen('CORE-003.S1')}\n## MODIFIED Requirements\n\n### REQ CORE-001: One\n\nThe system SHALL one v2.\n\n${scen('CORE-001.S1')}`,
  [`${CHANGE}/proposal.md`]: '# Proposal: add-x\n\n## Why\n\nW.\n\n## Scope\n\nS.\n\n## Track\n\n**Track:** full\n**Rationale:** R.\n**Security:** relevant\n**Security rationale:** Untrusted input.\n\n## Impact\n\nI.\n',
  [`${CHANGE}/plan.md`]: '# Plan: add-x\n\n## Summary\n\nS.\n\n## Constitution Check\n\nC.\n\n## Complexity Tracking\n\nNone.\n\n## Test Strategy\n\n| Scenario | Level | Test location |\n\n## Decisions\n\n### D-01: d\n',
  [`${CHANGE}/threat-model.md`]: '# Threat Model\n\n## Threats\n\nT.\n\n## Mitigations\n\n| ID | Mitigation | Threats | Decision |\n| M-01 | m | TM-01 | accepted (D-01) |\n\n## Residual Risks\n\nNone.\n',
  [`${CHANGE}/tasks.md`]: '# Tasks\n\n## Phase 1: A\n\n- [ ] T001 [TEST] [CORE-003] Write tests in `t.js` — verify: red\n- [ ] T002 [CORE-003] after T001 Do in `s.js` — verify: green\n',
  [`${CHANGE}/.medra.yaml`]: 'change: add-x\ngates:\n  proposal: { status: approved }\ngate_notes:\n  - { gate: plan, note: "split it" }\nreviews: []\ntrack_history: []\nblockers: []\ntest_snapshots:\n  abc: H4sIAAAA\n',
  // flow's rendering (learnings.js): **Scope:** all when unscoped; sections Active, Promoted, Retired.
  'docs/learnings.md': [
    '# Learnings', '', '## Active', '',
    '### L-001 [lesson] About core', '', '**Statement:** s.', '**Scope:** capabilities: core', '**Occurrences:** 2', '',
    '### L-002 [lesson] About partners', '', '**Statement:** s.', '**Scope:** capabilities: partners', '**Occurrences:** 1', '',
    '### L-003 [preference] Applies everywhere', '', '**Statement:** s.', '**Scope:** all', '**Occurrences:** 1', '',
    '### L-004 [lesson] Core but only at tasks', '', '**Statement:** s.', '**Scope:** capabilities: core · stages: tasks', '**Occurrences:** 1', '',
    '## Promoted', '', '## Retired', '',
    '### L-005 [lesson] Retired core rule', '', '**Statement:** s.', '**Scope:** capabilities: core', '**Retired:** stale', '',
  ].join('\n'),
  'docs/config-flow.yaml': 'version: 1\nlanguage: en\ntesting:\n  mode: tdd\n  command: node --test\nlearning:\n  max_active: 40\n',
  'docs/constitution.md': '# Constitution\n\n**Status:** ratified\n\n## Articles\n\n### Article I: Test-first\n\nEvery change MUST have tests.\n\n## Amendments\n\n| Version | Date | Change | Source |\n|---|---|---|---|\n| 1.0 | 2026-12-11 | Init | init |\n',
};

const PLACEHOLDERS = [[/<ID>/g, 'CORE-001'], [/<capability>/g, 'core'], [/<stage>/g, 'plan'], [/<change_path>/g, CHANGE]];
// Recipes given with a file name relative to the change folder are run there; the rest at the project root.
const CHANGE_RELATIVE = /(^|\s)(plan\.md|proposal\.md|\.medra\.yaml|spec\.md)(\s|$)/;
// Expectations beyond "non-empty", keyed by a fragment of the recipe.
const EXPECT = [
  ['^### REQ', (out) => /#### Scenario/.test(out) && !/REQ CORE-002/.test(out)],
  // flow's selection: active only, stage filter, `all` everywhere, capability match.
  ['Scope:', (out) => /About core/.test(out) && /Applies everywhere/.test(out) && !/About partners/.test(out) && !/only at tasks/.test(out) && !/Retired core/.test(out)],
  ['gate_notes|reviews', (out) => /split it/.test(out) && !/H4sI/.test(out)],
  ['## Mitigations', (out) => /M-01/.test(out) && !/Residual/.test(out)],
  ['^testing:', (out) => /mode: tdd/.test(out) && !/max_active/.test(out)],
  ['## Articles', (out) => /Article I/.test(out) && !/## Amendments/.test(out)],
];

// Run every recipe with each awk this machine has (gawk, mawk, busybox…): agents run on all of them.
const AWKS = [{ name: 'default', dir: null }];
for (const name of ['gawk', 'mawk', 'nawk', 'original-awk']) {
  const found = spawnSync('sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).stdout.trim();
  if (!found) continue;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `awk-${name}-`));
  fs.symlinkSync(found, path.join(dir, 'awk'));
  AWKS.push({ name, dir });
}

function recipes() {
  const found = [];
  for (const file of fs.readdirSync(refs)) {
    const text = fs.readFileSync(path.join(refs, file), 'utf8');
    for (const [, cmd] of text.matchAll(/`((?:awk|sed -n|grep) [^`]+)`/g)) found.push({ file, cmd });
  }
  return found;
}

test('every slicing recipe in the references runs and returns what it promises', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'medra-slices-'));
  for (const [rel, content] of Object.entries(FILES)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content);
  }
  const list = recipes();
  assert.ok(list.length >= 8, `expected the references to carry their recipes, found ${list.length}`);
  for (const { file, cmd: raw } of list) {
    // A recipe that names no file (one shown as a pattern only) is not runnable on its own.
    if (!/\.(md|yaml)\b/.test(raw)) continue;
    let cmd = raw;
    for (const [re, v] of PLACEHOLDERS) cmd = cmd.replace(re, v);
    const cwd = CHANGE_RELATIVE.test(cmd) && !cmd.includes('docs/') ? path.join(dir, CHANGE) : dir;
    const specInChange = cmd.endsWith(' spec.md') ? path.join(dir, CHANGE, 'specs', 'core') : cwd;
    for (const awk of AWKS) {
      const env = awk.dir ? { ...process.env, PATH: `${awk.dir}${path.delimiter}${process.env.PATH}` } : process.env;
      const r = spawnSync('sh', ['-c', cmd], { cwd: specInChange, encoding: 'utf8', env });
      const where = `${file} (awk = ${awk.name}): \`${raw}\``;
      assert.equal(r.status, 0, `${where} failed: ${r.stderr}`);
      assert.ok(r.stdout.trim().length > 0, `${where} printed nothing`);
      for (const [frag, ok] of EXPECT) {
        if (raw.includes(frag)) assert.ok(ok(r.stdout), `${where} returned the wrong slice:\n${r.stdout}`);
      }
    }
  }
});
