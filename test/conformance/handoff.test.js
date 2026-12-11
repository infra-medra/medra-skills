// handoff.md is medra-flow's compaction memory. Writing it at any time may never make an approved
// gate stale, nor fail validation.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { SKILL_BIN, engine, fastChange, project, write } from './fixtures.js';

const medra = engine(SKILL_BIN);

const HANDOFF = `# Handoff

## Settled

- 2026-12-11 · apply T001 · user: "use bcrypt, not argon2"

## Dispatched

- verify r1 · reviewer · reviews/2026-12-11-verify-agent-r1.md · HEAD 3f2a9c1 · sent

## Pause

- Phase: apply · Next: T001
`;

test('skill: writing handoff.md after the proposal gate keeps it approved and valid', () => {
  const root = project(medra);
  const { change, dir } = fastChange(medra, root);
  assert.equal(medra(root, 'validate', change, '--stage', 'proposal').code, 0);
  assert.equal(medra(root, 'gate', change, 'proposal', '--approve', '--by', 'conformance').code, 0);

  write(root, `${dir}/handoff.md`, HANDOFF);
  let status = medra(root, 'status', change);
  assert.equal(status.json.gates.proposal.status, 'approved');
  assert.equal(medra(root, 'validate', change, '--stage', 'proposal').code, 0);

  // Section-scoped rewrite (Dispatched sent → returned, Pause replaced): still approved.
  write(root, `${dir}/handoff.md`, HANDOFF.replace('· sent', '· returned').replace('Next: T001', 'Next: verify'));
  status = medra(root, 'status', change);
  assert.equal(status.json.gates.proposal.status, 'approved');
});

test('skill: control — editing a hashed document does make the gate stale', () => {
  const root = project(medra);
  const { change, dir } = fastChange(medra, root);
  assert.equal(medra(root, 'gate', change, 'proposal', '--approve', '--by', 'conformance').code, 0);
  fs.appendFileSync(path.join(root, dir, 'proposal.md'), '\nA late edit.\n');
  assert.equal(medra(root, 'status', change).json.gates.proposal.status, 'stale');
});
