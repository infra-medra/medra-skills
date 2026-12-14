// Every `medra index` / `medra slice` (and any remaining awk/sed/grep) command in medra-flow's
// references is executed here on a fixture docs/ tree so broken flags, stale headings, or bad
// selectors are caught automatically.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const refs = path.join(root, 'catalog-skills', 'medra-flow', 'references');
const engine = path.join(root, 'catalog-skills', 'medra-flow', 'scripts', 'medra.mjs');
const CHANGE = 'add-x';
const CHANGE_DIR = `docs/changes/${CHANGE}`;
const ARCHIVED_DIR = 'docs/changes/archive/2026-12-10-old-x';

const scen = (id) => `#### Scenario ${id}: t\n\n- **Given** g\n- **When** w\n- **Then** t\n`;
const FILES = {
  'docs/specs/core/spec.md': `# Core\n\n**Capability:** \`core\`\n**ID prefix:** \`CORE\`\n**Paths:** \`src/core/**\`\n\n## Purpose\n\nP.\n\n## Requirements\n\n<!-- retired: CORE-004 -->\n\n### REQ CORE-001: One\n\nThe system SHALL one.\n\n${scen('CORE-001.S1')}\n${scen('CORE-001.S2')}\n### REQ CORE-002: Two\n\nThe system SHALL two.\n\n${scen('CORE-002.S1')}`,
  [`${CHANGE_DIR}/specs/core/spec.md`]: `# Delta: Core\n\n**Capability:** \`core\`\n\n## ADDED Requirements\n\n### REQ CORE-003: Three\n\nThe system SHALL three.\n\n${scen('CORE-003.S1')}\n## MODIFIED Requirements\n\n### REQ CORE-001: One\n\nThe system SHALL one v2.\n\n${scen('CORE-001.S1')}`,
  [`${CHANGE_DIR}/proposal.md`]: '# Proposal: add-x\n\n## Why\n\nW.\n\n## Scope\n\nS.\n\n## Track\n\n**Track:** full\n**Rationale:** R.\n**Security:** relevant\n**Security rationale:** Untrusted input.\n\n## Impact\n\nI.\n',
  [`${CHANGE_DIR}/plan.md`]: '# Plan: add-x\n\n## Summary\n\nS.\n\n## Constitution Check\n\nC.\n\n## Complexity Tracking\n\nNone.\n\n## Test Strategy\n\n| Scenario | Level | Test location |\n\n## Testing Notes\n\nNotes that must not leak into Test Strategy.\n\n## Decisions\n\n### D-01: d\n',
  [`${CHANGE_DIR}/threat-model.md`]: '# Threat Model\n\n## Threats\n\nT.\n\n## Mitigations\n\n| ID | Mitigation | Threats | Decision |\n| M-01 | m | TM-01 | accepted (D-01) |\n\n## Residual Risks\n\nNone.\n',
  [`${CHANGE_DIR}/tasks.md`]: '# Tasks\n\n## Phase 1: A\n\n- [ ] T001 [TEST] [CORE-003] Write tests in `t.js` — verify: red\n- [ ] T002 [CORE-003] after T001 Do in `s.js` — verify: green\n',
  [`${CHANGE_DIR}/.medra.yaml`]: 'change: add-x\ntrack: full\nphase: planned\ndiff_base: abc1234\ngates:\n  proposal: { status: approved }\ngate_notes:\n  - { gate: plan, note: "split it" }\nreviews: []\ntrack_history: []\nblockers: []\nverify_fix_rounds: 0\nlast_fix_round_at: null\ntest_snapshots:\n  abc: H4sIAAAA\n',
  [`${ARCHIVED_DIR}/.medra.yaml`]: 'change: old-x\ntrack: fast\nphase: archived\ndiff_base: def5678\ngates:\n  proposal: { status: approved }\ngate_notes:\n  - { gate: verify, note: "archived note" }\nreviews: []\ntrack_history: []\nblockers: []\ntest_snapshots:\n  xyz: H4sIAAAA\n',
  'docs/learnings.md': [
    '# Learnings', '', '## Active', '',
    '### L-001 [lesson] About core', '', '**Statement:** s.', '**Scope:** capabilities: core', '**Occurrences:** 2', '',
    '### L-002 [lesson] About partners', '', '**Statement:** s.', '**Scope:** capabilities: partners', '**Occurrences:** 1', '',
    '### L-003 [preference] Applies everywhere', '', '**Statement:** s.', '**Scope:** all', '**Occurrences:** 1', '',
    '### L-004 [lesson] Core but only at tasks', '', '**Statement:** s.', '**Scope:** capabilities: core · stages: tasks', '**Occurrences:** 1', '',
    '### L-006 [lesson] Scoped by path', '', '**Statement:** s.', '**Scope:** paths: src/core/**', '**Occurrences:** 3', '',
    '## Promoted', '', '## Retired', '',
    '### L-005 [lesson] Retired core rule', '', '**Statement:** s.', '**Scope:** capabilities: core', '**Retired:** stale', '',
  ].join('\n'),
  'docs/config-flow.yaml': 'version: 1\nlanguage: en\ntesting:\n  mode: tdd\n  command: node --test\napply:\n  inline_max_tasks: 3\nlearning:\n  max_active: 40\n  context_max: 10\n',
  'docs/constitution.md': '# Constitution\n\n**Status:** ratified\n\n## Articles\n\n### Article I: Test-first\n\nEvery change MUST have tests.\n\n## Amendments\n\n| Version | Date | Change | Source |\n|---|---|---|---|\n| 1.0 | 2026-12-11 | Init | init |\n',
};

function expandOptional(cmd) {
  return cmd
    .replace(/\[--paths <[^>]+>\]/g, '--paths src/core/calc.js')
    .replace(/\[--change <[^>]+>\]/g, `--change ${CHANGE}`)
    .replace(/\[--learnings <[^>]+>\]/g, '--learnings core')
    .replace(/\[--stage <[^>]+>\]/g, '--stage plan')
    .replace(/\[--to-end\]/g, '')
    .replace(/\[--ids [^\]]+\]/g, '--ids T001-T002')
    .replace(/\[--open\]/g, '')
    .replace(/<change_path>/g, CHANGE_DIR)
    .replace(/<archived_path>/g, ARCHIVED_DIR)
    .replace(/<change>/g, CHANGE)
    .replace(/<ID>/g, cmd.includes('--change') ? 'CORE-003' : 'CORE-001')
    .replace(/<cap1,cap2>/g, 'core')
    .replace(/<stage>/g, 'plan')
    .replace(/<task_ids>/g, 'T001-T002')
    .replace(/<key>/g, 'testing')
    .replace(/<file>/g, `${CHANGE_DIR}/plan.md`)
    .replace(/<Heading>/g, 'Test Strategy')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitArgv(cmd) {
  const parts = cmd.match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
  return parts.map((p) => p.replace(/^["']|["']$/g, ''));
}

function engineRecipes() {
  const found = [];
  for (const file of fs.readdirSync(refs).sort()) {
    const text = fs.readFileSync(path.join(refs, file), 'utf8');
    for (const [, cmd] of text.matchAll(/`((?:MEDRA_SUBAGENT=1 )?medra (?:index|slice) [^`]+)`/g)) {
      found.push({ file, cmd });
    }
  }
  return found;
}

test('every medra index and slice recipe in the references runs and returns the expected slice', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'medra-slices-'));
  for (const [rel, content] of Object.entries(FILES)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content);
  }

  const list = engineRecipes();
  assert.ok(list.length >= 15, `expected references to carry medra index/slice recipes, found ${list.length}`);

  for (const { file, cmd: raw } of list) {
    const subagent = raw.startsWith('MEDRA_SUBAGENT=1 ');
    const expanded = expandOptional(raw.replace(/^MEDRA_SUBAGENT=1 /, '').replace(/^medra /, ''));
    const argv = splitArgv(expanded);
    if (argv[0] === 'slice' && argv.length <= 2) continue;
    const env = { ...process.env };
    if (subagent) env.MEDRA_SUBAGENT = '1'; else delete env.MEDRA_SUBAGENT;

    const r = spawnSync(process.execPath, [engine, ...argv], { cwd: dir, encoding: 'utf8', env });
    const where = `${file}: \`${raw}\` -> [${argv.join(' ')}]`;
    assert.equal(r.status, 0, `${where} failed: ${r.stderr} ${r.stdout}`);
    const out = JSON.parse(r.stdout);
    assert.equal(out.ok, true, where);

    if (argv[0] === 'index' && !argv.includes('--learnings')) {
      assert.equal(out.capabilities[0].next_id, 'CORE-005', `${where}: next_id must skip retired CORE-004`);
    }
    if (argv.includes('--learnings')) {
      const ids = out.learnings.map((l) => l.id);
      assert.ok(ids.includes('L-001') && ids.includes('L-003') && ids.includes('L-006'), `${where}: missing active/all/paths (${ids})`);
      assert.ok(!ids.includes('L-002') && !ids.includes('L-004') && !ids.includes('L-005'), `${where}: leaked wrong cap/stage/retired (${ids})`);
    }
    if (argv[0] === 'slice' && argv[1] === 'state') {
      assert.equal('test_snapshots' in out, false, `${where}: leaked test_snapshots`);
      assert.ok(Array.isArray(out.gate_notes) && out.gate_notes.length > 0, where);
    }
    if (argv[0] === 'slice' && argv[1] === 'req') {
      assert.match(out.content, /#### Scenario/, where);
      assert.doesNotMatch(out.content, /REQ CORE-002/, where);
    }
    if (argv[0] === 'slice' && argv[1] === 'section' && argv.includes('Articles')) {
      assert.match(out.content, /Article I/, where);
      assert.doesNotMatch(out.content, /## Amendments/, where);
    }
    if (argv[0] === 'slice' && argv[1] === 'section' && argv.includes('Test Strategy') && !argv.includes('--to-end')) {
      assert.doesNotMatch(out.content, /## Testing Notes/, where);
    }
    if (argv[0] === 'slice' && argv[1] === 'section' && argv.includes('Mitigations')) {
      assert.match(out.content, /M-01/, where);
      assert.doesNotMatch(out.content, /Residual Risks/, where);
    }
    if (argv[0] === 'slice' && argv[1] === 'config' && argv[2] === 'testing') {
      assert.equal(out.value.mode, 'tdd', where);
    }
    if (argv[0] === 'slice' && argv[1] === 'tasks') {
      assert.ok(out.tasks.length >= 2, where);
    }
  }
});
