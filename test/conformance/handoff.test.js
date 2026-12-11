// handoff.md is medra-flow's compaction memory. It must be invisible to flow's gates:
// writing it at any time may never make an approved gate stale, nor fail validation.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { FLOW_BIN, engine, fastChange, project, skipReason, write } from './fixtures.js';

const flow = FLOW_BIN ? engine(FLOW_BIN) : null;

const HANDOFF = `# Handoff

## Settled

- 2026-12-11 · apply T001 · user: "use bcrypt, not argon2"

## Dispatched

- verify r1 · reviewer · reviews/2026-12-11-verify-agent-r1.md · HEAD 3f2a9c1 · sent

## Pause

- Phase: apply · Next: T001
`;

test('flow: writing handoff.md after the proposal gate keeps it approved and valid', { skip: skipReason }, () => {
  const root = project(flow);
  const { change, dir } = fastChange(flow, root);
  assert.equal(flow(root, 'validate', change, '--stage', 'proposal').code, 0);
  assert.equal(flow(root, 'gate', change, 'proposal', '--approve', '--by', 'conformance').code, 0);

  write(root, `${dir}/handoff.md`, HANDOFF);
  let status = flow(root, 'status', change);
  assert.equal(status.json.gates.proposal.status, 'approved');
  assert.equal(flow(root, 'validate', change, '--stage', 'proposal').code, 0);

  // Section-scoped rewrite (Dispatched sent → returned, Pause replaced): still approved.
  write(root, `${dir}/handoff.md`, HANDOFF.replace('· sent', '· returned').replace('Next: T001', 'Next: verify'));
  status = flow(root, 'status', change);
  assert.equal(status.json.gates.proposal.status, 'approved');
});

test('flow: control — editing a hashed document does make the gate stale', { skip: skipReason }, () => {
  const root = project(flow);
  const { change, dir } = fastChange(flow, root);
  assert.equal(flow(root, 'gate', change, 'proposal', '--approve', '--by', 'conformance').code, 0);
  fs.appendFileSync(path.join(root, dir, 'proposal.md'), '\nA late edit.\n');
  assert.equal(flow(root, 'status', change).json.gates.proposal.status, 'stale');
});
