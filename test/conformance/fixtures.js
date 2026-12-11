// Fixture projects for the conformance suite: real docs/ trees driven through the flow CLI (the oracle).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Path to @medra.dev/flow's bin/medra.js. Unset: the conformance tests are skipped. */
export const FLOW_BIN = process.env.MEDRA_FLOW_BIN || null;
export const skipReason = FLOW_BIN ? false : 'set MEDRA_FLOW_BIN to the flow CLI (…/cli/bin/medra.js) to run the conformance suite';

export function engine(bin) {
  return (cwd, ...args) => {
    const env = { ...process.env };
    delete env.MEDRA_SUBAGENT;
    const r = spawnSync(process.execPath, [bin, ...args, '--json'], { cwd, encoding: 'utf8', env });
    let json = null;
    try { json = JSON.parse(r.stdout.trim().split('\n').pop()); } catch { /* not JSON */ }
    return { code: r.status, json, stderr: r.stderr };
  };
}

export function write(root, rel, content) {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), content);
}

const CONSTITUTION = `# Constitution

**Status:** draft

## Articles

### Article I: Test-first

Every behavior change MUST be covered by a test seen failing first.

**Gate:** Does every scenario map to a test task ordered before its implementation?
**Rationale:** Tests written after assert what the code does.

## Amendments

| Version | Date | Change | Source |
|---|---|---|---|
`;

const scenario = (id, title) => `#### Scenario ${id}: ${title}\n\n- **Given** a state\n- **When** an action\n- **Then** an outcome\n`;

/** A git project with a ratified constitution and an `auth` living spec (AUTH-001). */
export function project(medra) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'medra-conformance-'));
  spawnSync('git', ['init', '-q'], { cwd: root });
  spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init'], { cwd: root });
  for (const args of [['init', '--testing-mode', 'none', '--language', 'en']]) {
    const r = medra(root, ...args);
    if (r.code !== 0) throw new Error(`${args.join(' ')}: ${r.stderr}`);
  }
  write(root, 'docs/constitution.md', CONSTITUTION);
  if (medra(root, 'constitution', 'ratify', '--note', 'Initial').code !== 0) throw new Error('ratify failed');
  write(root, 'docs/specs/auth/spec.md', `# auth title\n\n**Capability:** \`auth\`\n**ID prefix:** \`AUTH\`\n\n## Purpose\n\nDoes auth.\n\n## Requirements\n\n### REQ AUTH-001: Login\n\nThe system SHALL login.\n\n${scenario('AUTH-001.S1', 'Ok')}`);
  return root;
}

/** A fast-track change adding AUTH-002, with a valid proposal, delta and tasks. */
export function fastChange(medra, root, change = 'add-reset') {
  if (medra(root, 'new', change).code !== 0) throw new Error('new failed');
  const dir = `docs/changes/${change}`;
  write(root, `${dir}/proposal.md`, `# Proposal: ${change}

## Why

Users need this. It costs support time.

## What Changes

- A change.

## Scope

### In scope

- It.

### Out of scope

- Other — later.

## Track

**Track:** fast
**Rationale:** Criteria checked.

## Capabilities

| Capability | Operation | Requirements |
|---|---|---|
| \`auth\` | modified | AUTH-002 |

## Impact

- **Code:** src
- **Interfaces:** None.
- **Data:** None.
- **Dependencies:** None.

## Open Questions

None.
`);
  write(root, `${dir}/specs/auth/spec.md`, `# Delta: auth title\n\n**Capability:** \`auth\`\n\n## ADDED Requirements\n\n### REQ AUTH-002: Reset\n\nThe system SHALL reset.\n\n${scenario('AUTH-002.S1', 'Link')}`);
  write(root, `${dir}/tasks.md`, `# Tasks: ${change}\n\n## Phase 1: Work\n\n- [ ] T001 [AUTH-002] Implement in \`src/a.js\` — verify: manual check\n`);
  return { change, dir };
}
