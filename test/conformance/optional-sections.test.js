// medra-flow adds optional sections that flow's templates do not have — `## Must never` and
// `## External behavior` in the proposal, `## Must never` in the plan — and records approvals with
// the user's words in `--note`. Each must be accepted by both engines, so the docs stay portable.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { SKILL_BIN, engine, fastChange, project, write } from './fixtures.js';

const engines = [['skill', engine(SKILL_BIN)]];

const MUST_NEVER = `## Must never

| Must never happen | Guarded by |
|---|---|
| A reset link works twice | \`AUTH-002.S1\` |

`;
const external = (source) => `## External behavior

| Behavior relied on | Source |
|---|---|
| The mail provider accepts 100 sends per minute | ${source} |

`;

function withSections(root, dir, source) {
  const file = path.join(root, dir, 'proposal.md');
  const text = fs.readFileSync(file, 'utf8')
    .replace('## Track', `${MUST_NEVER}## Track`)
    .replace('## Open Questions', `${external(source)}## Open Questions`);
  fs.writeFileSync(file, text);
  return text;
}

for (const [name, medra] of engines) {
  test(`${name}: optional proposal sections validate, and an approval note is kept`, () => {
    const root = project(medra);
    const { change, dir } = fastChange(medra, root);
    withSections(root, dir, 'docs https://example.com/limits');
    const v = medra(root, 'validate', change, '--stage', 'proposal');
    assert.equal(v.code, 0, JSON.stringify(v.json));
    assert.equal(medra(root, 'gate', change, 'proposal', '--approve', '--note', 'user: "pode seguir"', '--by', 'u').code, 0);
    const state = fs.readFileSync(path.join(root, dir, '.medra.yaml'), 'utf8');
    assert.match(state, /note: 'user: "pode seguir"'/);
    assert.equal(medra(root, 'status', change).json.gates.proposal.status, 'approved');
  });

  test(`${name}: an unconfirmed "assumed" external behavior blocks the proposal gate`, () => {
    const root = project(medra);
    const { change, dir } = fastChange(medra, root);
    withSections(root, dir, 'assumed [NEEDS CLARIFICATION: how is this confirmed?]');
    const v = medra(root, 'validate', change, '--stage', 'proposal');
    assert.equal(v.code, 1);
    assert.ok(v.json.findings.some((f) => f.rule === 'proposal.markers'));
    assert.notEqual(medra(root, 'gate', change, 'proposal', '--approve', '--by', 'u').code, 0);
  });

  test(`${name}: a free-form ## Must never section in the plan validates`, () => {
    const root = project(medra);
    const { change, dir } = fastChange(medra, root);
    // Turn the fixture into a full-track change without tasks.
    fs.rmSync(path.join(root, dir, 'tasks.md'));
    assert.equal(medra(root, 'track', change, 'full', '--reason', 'conformance').code, 0);
    const proposal = path.join(root, dir, 'proposal.md');
    fs.writeFileSync(proposal, fs.readFileSync(proposal, 'utf8').replace('**Track:** fast', '**Track:** full'));
    withSections(root, dir, 'test tests/mail.test.js');
    assert.equal(medra(root, 'gate', change, 'proposal', '--approve', '--by', 'u').code, 0);
    write(root, `${dir}/plan.md`, `# Plan: ${change}

## Summary

Single-use reset tokens stored hashed.

## Constitution Check

| Article | Gate | Result | Note |
|---|---|---|---|
| I | Test first? | n/a | Testing mode is none. |

## Complexity Tracking

None.

## Test Strategy

No automated tests. The fixture runs with testing mode none.

## Must never

| Must never happen | Prevented by | Proven by |
|---|---|---|
| A reset link works twice | D-01 | \`AUTH-002.S1\` |

## Decisions

### D-01: Burn the token on use

**Choice:** Delete the token row in the same transaction.
**Alternatives:** A used flag.
**Rationale:** Nothing to forget to check.
`);
    const v = medra(root, 'validate', change, '--stage', 'plan');
    assert.equal(v.code, 0, JSON.stringify(v.json));
  });
}
