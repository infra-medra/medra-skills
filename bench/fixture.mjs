// Benchmark fixture: one full-track, security-relevant change (8 tasks, a contract, a threat model) in a
// git project, driven through the flow CLI so both tools see the same docs/ tree.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function flowCli(bin) {
  const run = (cwd, args, { env = {} } = {}) => {
    const e = { ...process.env, ...env };
    if (!env.MEDRA_SUBAGENT) delete e.MEDRA_SUBAGENT;
    const r = spawnSync(process.execPath, [bin, ...args], { cwd, encoding: 'utf8', env: e });
    return { code: r.status, out: r.stdout ?? '', err: r.stderr ?? '' };
  };
  return run;
}

export const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

export function write(root, rel, content) {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), content);
}

export const CHANGE = 'add-payload-validation';
const C = `docs/changes/${CHANGE}`;

const CONSTITUTION_BASE = `# Constitution

**Status:** draft

## Articles

### Article I: Test-first

Every behavior change MUST be covered by a test seen failing first.

**Gate:** Does every scenario map to a test task ordered before its implementation?
**Rationale:** Tests written after assert what the code does.

### Article II: Validate at the boundary

Untrusted input MUST be validated against a declared schema before it reaches domain code.

**Gate:** Does every new entry point validate its input against a schema in \`contracts/\`?
**Rationale:** Validation scattered through domain code is skipped on the next refactor.

## Amendments

| Version | Date | Change | Source |
|---|---|---|---|
`;

const EXTRA_ARTICLES = ['Library-first', 'Observability', 'Idempotent writes', 'Backward-compatible interfaces', 'Least privilege'];
const ARTICLE_ROMAN = ['III', 'IV', 'V', 'VI', 'VII'];
function constitution(large) {
  if (!large) return CONSTITUTION_BASE;
  const extra = EXTRA_ARTICLES.map((t, i) => `### Article ${ARTICLE_ROMAN[i]}: ${t}\n\nEvery change MUST respect ${t.toLowerCase()}: the rule is checked at plan and reviewed at verify, with the evidence named in the plan.\n\n**Gate:** Does the plan show how this change respects ${t.toLowerCase()}?\n**Rationale:** Without a named check, ${t.toLowerCase()} erodes one change at a time and nobody sees when.\n`).join('\n');
  return CONSTITUTION_BASE.replace('## Amendments', `${extra}\n## Amendments`);
}

const scen = (id, t, g, w, th) => `#### Scenario ${id}: ${t}\n\n- **Given** ${g}\n- **When** ${w}\n- **Then** ${th}\n`;

const LIVING_BASE = `# Payload processing

**Capability:** \`core\`
**ID prefix:** \`CORE\`
**Paths:** \`src/**\`, \`test/**\`

## Purpose

Receives payloads from partners and normalizes them for the ledger.

## Requirements

### REQ CORE-001: Process payload

The system SHALL normalize every accepted payload into the ledger format.

${scen('CORE-001.S1', 'Valid payload', 'a payload with amount and currency', 'it is processed', 'the ledger entry has the amount in cents')}
${scen('CORE-001.S2', 'Unknown currency', 'a payload with currency XYZ', 'it is processed', 'it is rejected with code UNKNOWN_CURRENCY')}
### REQ CORE-002: Audit trail

The system SHALL record every processed payload with its partner id.

${scen('CORE-002.S1', 'Audit row', 'a processed payload', 'processing ends', 'an audit row holds the partner id and the payload hash')}
`;

const filler = (prefix, from, to, skip = []) => Array.from({ length: to - from + 1 }, (_, i) => from + i)
  .filter((n) => !skip.includes(n))
  .map((n) => { const id = `${prefix}-${String(n).padStart(3, '0')}`; return `### REQ ${id}: Rule ${n}\n\nThe system SHALL apply rule ${n} to every payload that reaches this capability, and record the outcome.\n\n${scen(`${id}.S1`, 'Rule applies', `a payload that triggers rule ${n}`, 'it is processed', `rule ${n} changes the outcome as specified`)}\n${scen(`${id}.S2`, 'Rule skipped', `a payload outside rule ${n}`, 'it is processed', `the outcome is unchanged by rule ${n}`)}`; })
  .join('\n');
const living = (large) => (large ? `${LIVING_BASE}\n${filler('CORE', 4, 31)}` : LIVING_BASE);

// A second, untouched capability, so "read only what you need" has something to skip.
const LIVING2_BASE = `# Partner registry

**Capability:** \`partners\`
**ID prefix:** \`PART\`

## Purpose

Keeps the partners allowed to send payloads.

## Requirements

${Array.from({ length: 6 }, (_, i) => `### REQ PART-00${i + 1}: Partner rule ${i + 1}\n\nThe system SHALL enforce partner rule ${i + 1}.\n\n${scen(`PART-00${i + 1}.S1`, 'Rule holds', 'a partner', 'it sends a payload', `rule ${i + 1} is enforced`)}`).join('\n')}`;

const living2 = (large) => (large ? LIVING2_BASE.replace(/## Requirements[\s\S]*/, `## Requirements\n\n${filler('PART', 1, 30)}`) : LIVING2_BASE);

const PROPOSAL = `# Proposal: ${CHANGE}

## Why

Partners send malformed payloads that reach the ledger and are fixed by hand, about 30 a week.

## What Changes

- Validate every payload against a JSON schema before processing.
- Reject invalid payloads with a stable error code.

## Scope

### In scope

- Schema validation in the payload processor.

### Out of scope

- Partner onboarding — next quarter.

## Track

**Track:** full
**Rationale:** Interface criterion: a schema consumed by partners is added.
**Security:** relevant
**Security rationale:** Parses untrusted partner input.

## Capabilities

| Capability | Operation | Requirements |
|---|---|---|
| \`core\` | modified | CORE-001, CORE-003 |

## Impact

- **Code:** \`src/processor.js\`, \`src/schema.js\`
- **Interfaces:** \`contracts/payload.schema.json\`
- **Data:** None.
- **Dependencies:** None.

## Open Questions

None.
`;

const DELTA = `# Delta: Payload processing

**Capability:** \`core\`

## ADDED Requirements

### REQ CORE-003: Reject invalid payloads

The system SHALL reject a payload that does not match \`contracts/payload.schema.json\` with code INVALID_PAYLOAD and the failing field.

${scen('CORE-003.S1', 'Missing amount', 'a payload without amount', 'it is processed', 'it is rejected with INVALID_PAYLOAD and field amount')}
${scen('CORE-003.S2', 'Oversized payload', 'a payload over 64 KB', 'it is processed', 'it is rejected with INVALID_PAYLOAD before parsing')}
## MODIFIED Requirements

### REQ CORE-001: Process payload

The system SHALL normalize every payload that passed schema validation into the ledger format.

${scen('CORE-001.S1', 'Valid payload', 'a payload with amount and currency', 'it is processed', 'the ledger entry has the amount in cents')}
${scen('CORE-001.S2', 'Unknown currency', 'a payload with currency XYZ', 'it is processed', 'it is rejected with code UNKNOWN_CURRENCY')}
${scen('CORE-001.S3', 'Validated first', 'an invalid payload', 'it is processed', 'no ledger entry is written')}`;

const PLAN_BASE = `# Plan: ${CHANGE}

## Summary

Validate payloads in \`src/schema.js\` before \`src/processor.js\` normalizes them.

## Constitution Check

| Article | Gate | Result | Note |
|---|---|---|---|
| I | Does every scenario map to a test task ordered before its implementation? | pass | Test Strategy maps all 5 scenarios |
| II | Does every new entry point validate its input against a schema in \`contracts/\`? | pass | \`contracts/payload.schema.json\` |

## Complexity Tracking

None.

## Test Strategy

- **Command:** \`node --test\`
- **Framework:** node:test

| Scenario | Level | Test location |
|---|---|---|
| \`CORE-001.S1–S3\` | unit | \`test/processor.test.js\` |
| \`CORE-003.S1–S2\` | unit | \`test/schema.test.js\` |

## Decisions

### D-01: Hand-written validator

**Choice:** A small validator for the schema's subset in \`src/schema.js\`.
**Alternatives:** A JSON Schema library — a new dependency for 6 fields.
**Rationale:** No dependency; the schema is small and stable.

### D-02: Size limit before parse

**Choice:** Reject bodies over 64 KB before \`JSON.parse\`.
**Alternatives:** Parse then check.
**Rationale:** Parsing an unbounded body is the attack (M-01).
`;

function plan(large) {
  if (!large) return PLAN_BASE;
  const rows = ARTICLE_ROMAN.map((r, i) => `| ${r} | Does the plan show how this change respects ${EXTRA_ARTICLES[i].toLowerCase()}? | pass | Covered by D-${String(i + 3).padStart(2, '0')} |`).join('\n');
  const decisions = Array.from({ length: 10 }, (_, i) => {
    const n = String(i + 3).padStart(2, '0');
    return `### D-${n}: Design choice ${i + 3}\n\n**Choice:** Option A for concern ${i + 3}, applied in \`src/processor.js\` and \`src/schema.js\`, with the existing error type reused so callers need no change.\n**Alternatives:** Option B — a new module and a wider interface; Option C — defer to the partner gateway, which does not see the ledger state.\n**Rationale:** Option A keeps the change inside the two files the proposal names, keeps the public interface stable, and is covered by the scenarios already mapped in the Test Strategy. It also answers the threat-model row that names concern ${i + 3}.\n`;
  }).join('\n');
  const free = `## Structure\n\n| File | Change |\n|---|---|\n| \`src/schema.js\` | new validator, size guard |\n| \`src/processor.js\` | calls the validator first |\n| \`contracts/payload.schema.json\` | new contract |\n\n## Data flow\n\n${'The body arrives from the partner gateway, is size-checked, parsed, validated against the contract, then normalized into the ledger format. Each step returns a typed error the gateway maps to a stable code. '.repeat(6)}\n\n`;
  return PLAN_BASE
    .replace('| II | Does every new entry point', `${rows.replace(/^/, '')}\n| II | Does every new entry point`)
    .replace(/## Summary\n\n(.*)\n/, (m, l) => `## Summary\n\n${l} ${'The validator is small, hand-written and covered scenario by scenario; the processor keeps its current shape and gains one call at its entry. '.repeat(4)}\n`)
    .replace('## Decisions', `${free}## Decisions`)
    .concat(`\n${decisions}`);
}

const THREAT_BASE = `# Threat Model: ${CHANGE}

## Scope

Payload intake in \`src/processor.js\`; partners are authenticated upstream.

## Assets

- Ledger integrity.

## Trust Boundaries

- TB-01: partner HTTP body → processor.

## Entry Points

- \`processPayload(body)\` (TB-01)

## Threats

| ID | STRIDE | Threat | Boundary | Severity | Likelihood | Mitigations |
|---|---|---|---|---|---|---|
| TM-01 | D | Oversized body exhausts memory on parse | TB-01 | high | medium | M-01 |
| TM-02 | T | Malformed amount reaches the ledger | TB-01 | medium | high | M-02 |

## Mitigations

| ID | Mitigation | Threats | Decision |
|---|---|---|---|
| M-01 | Reject bodies over 64 KB before parsing | TM-01 | accepted (D-02) |
| M-02 | Validate against \`contracts/payload.schema.json\` | TM-02 | accepted (D-01) |

## Residual Risks

None.

## Sources

- OWASP Input Validation Cheat Sheet.
`;

function threat(large) {
  if (!large) return THREAT_BASE;
  const extraT = Array.from({ length: 6 }, (_, i) => `| TM-0${i + 3} | ${'STRIDE'[i]} | Threat ${i + 3} against the intake path | TB-01 | low | low | M-0${i + 3} |`).join('\n');
  const extraM = Array.from({ length: 6 }, (_, i) => `| M-0${i + 3} | Control ${i + 3} for the intake path | TM-0${i + 3} | declined (D-0${i + 3}) |`).join('\n');
  return THREAT_BASE
    .replace('| TM-02 | T | Malformed amount reaches the ledger | TB-01 | medium | high | M-02 |', `| TM-02 | T | Malformed amount reaches the ledger | TB-01 | medium | high | M-02 |\n${extraT}`)
    .replace('| M-02 | Validate against `contracts/payload.schema.json` | TM-02 | accepted (D-01) |', '| M-02 | Validate against `contracts/payload.schema.json` | TM-02 | accepted (D-01) |\n' + extraM)
    .replace('## Residual Risks\n\nNone.', `## Residual Risks\n\n${Array.from({ length: 6 }, (_, i) => `- TM-0${i + 3}: declined (D-0${i + 3}); low severity, partners are authenticated upstream.`).join('\n')}`);
}

const CONTRACT = `${JSON.stringify({ $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'object', required: ['partner', 'amount', 'currency'], properties: { partner: { type: 'string' }, amount: { type: 'number' }, currency: { type: 'string', pattern: '^[A-Z]{3}$' }, reference: { type: 'string' }, metadata: { type: 'object' } } }, null, 2)}\n`;

export function tasksDoc() {
  const done = 0;
  const t = [
    ['[TEST] [CORE-003]', 'Write tests for CORE-003.S1, CORE-003.S2 in `test/schema.test.js`', 'tests fail (red)'],
    ['[CORE-003]', 'after T001 Implement the validator in `src/schema.js`', 'T001 tests pass (green)'],
    ['[CORE-003]', 'after T002 Reject bodies over 64 KB before parse (M-01) in `src/schema.js`', 'T001 tests pass (green)'],
    ['[TEST] [CORE-001]', 'after T003 Write tests for CORE-001.S1, CORE-001.S2, CORE-001.S3 in `test/processor.test.js`', 'tests fail (red)'],
    ['[CORE-001]', 'after T004 Call the validator first (M-02) in `src/processor.js`', 'T004 tests pass (green)'],
    ['[CORE-001]', 'after T005 Normalize amounts in cents in `src/processor.js`', 'T004 tests pass (green)'],
    ['[CORE-001]', 'after T006 Keep the UNKNOWN_CURRENCY path in `src/processor.js`', 'T004 tests pass (green)'],
    ['[CORE-003]', 'after T007 Export the schema path in `src/schema.js`', 'T001 tests pass (green)'],
  ];
  const lines = t.map(([tag, d, v], i) => {
    const id = `T00${i + 1}`;
    const mark = i < done ? 'x' : ' ';
    const ev = i < done ? `\n  - evidence: \`node --test test/${i < 3 || i === 7 ? 'schema' : 'processor'}.test.js\` → exit ${tag.startsWith('[TEST]') ? 1 : 0} (${tag.startsWith('[TEST]') ? 'red' : 'green'}) · 2026-12-11T10:0${i}:00Z` : '';
    return `- [${mark}] ${id} ${tag} ${d} — verify: ${v}${ev}`;
  });
  return `# Tasks: ${CHANGE}\n\n## Phase 1: Validation\n\n${lines.slice(0, 3).join('\n')}\n\n## Phase 2: Processor\n\n${lines.slice(3).join('\n')}\n`;
}

const code = (name, n) => `// ${name}\n${Array.from({ length: n }, (_, i) => `export function rule${i}(payload) {\n  if (payload == null) throw new Error('INVALID_PAYLOAD: rule ${i}');\n  return { ...payload, checked${i}: true };\n}\n`).join('\n')}`;

/**
 * Builds the project and returns helpers that move it to each stage.
 * `codeKb` sizes the implementation diff the verify receivers read.
 */
export function buildFixture(flow, { codeKb = 8, large = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'medra-bench-'));
  git(root, 'init', '-q');
  git(root, 'config', 'user.name', 'bench');
  git(root, 'config', 'user.email', 'bench@example.com');
  write(root, 'package.json', `${JSON.stringify({ name: 'ledger-intake', type: 'module', scripts: { test: 'node --test' } }, null, 2)}\n`);
  write(root, 'src/processor.js', code('processor', 6));
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'base');
  const must = (args) => { const r = flow(root, args); if (r.code !== 0) throw new Error(`flow ${args.join(' ')}: ${r.err || r.out}`); return r; };
  must(['init', '--testing-mode', 'tdd', '--language', 'en', '--testing-command', 'node --test', '--json']);
  write(root, 'docs/constitution.md', constitution(large));
  must(['constitution', 'ratify', '--note', 'Initial', '--json']);
  write(root, 'docs/specs/core/spec.md', living(large));
  write(root, 'docs/specs/partners/spec.md', living2(large));
  write(root, 'docs/learnings.md', fs.readFileSync(path.join(root, 'docs/learnings.md'), 'utf8'));
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'medra init');
  must(['new', CHANGE, '--track', 'full', '--json']);
  if (large) {
    // Ten active lessons, half of them scoped to this change's capability.
    for (let i = 1; i <= 10; i++) {
      must(['learn', 'add', '--type', 'lesson', '--title', `Lesson ${i} about ${i % 2 ? 'core' : 'partners'}`, '--statement', `When touching ${i % 2 ? 'payload processing' : 'the partner registry'}, check concern ${i} at its boundary and cite the scenario that proves it.`, '--change', CHANGE, '--capabilities', i % 2 ? 'core' : 'partners', '--stages', 'plan,tasks,apply', '--json']);
    }
  }
  const base = git(root, 'rev-parse', 'HEAD');

  const per = Math.max(1, Math.round((codeKb * 1024) / 3 / 150));
  return {
    root,
    base,
    must,
    change: CHANGE,
    dir: C,
    toPlan() {
      write(root, `${C}/proposal.md`, PROPOSAL);
      write(root, `${C}/specs/core/spec.md`, DELTA);
      return must(['gate', CHANGE, 'proposal', '--approve', '--by', 'bench', '--json']);
    },
    draftPlan() {
      write(root, `${C}/plan.md`, plan(large));
      write(root, `${C}/contracts/payload.schema.json`, CONTRACT);
    },
    toTasks() {
      write(root, `${C}/threat-model.md`, threat(large));
      return must(['gate', CHANGE, 'plan', '--approve', '--by', 'bench', '--json']);
    },
    toApply() {
      write(root, `${C}/tasks.md`, tasksDoc(0));
      return must(['gate', CHANGE, 'tasks', '--approve', '--by', 'bench', '--json']);
    },
    /** Implements one task for real and checkpoints it with the flow CLI (red: exit 1, green: exit 0). */
    doTask(id) {
      const n = Number(id.slice(1));
      const files = {
        1: ['test/schema.test.js', () => code('schema tests', Math.ceil(per / 2))],
        2: ['src/schema.js', () => code('schema', Math.ceil(per / 3))],
        3: ['src/schema.js', () => code('schema', Math.ceil((2 * per) / 3))],
        4: ['test/processor.test.js', () => code('processor tests', Math.ceil(per / 2))],
        5: ['src/processor.js', () => code('processor', 6 + Math.ceil(per / 3))],
        6: ['src/processor.js', () => code('processor', 6 + Math.ceil((2 * per) / 3))],
        7: ['src/processor.js', () => code('processor', 6 + per)],
        8: ['src/schema.js', () => code('schema', per)],
      }[n];
      write(root, files[0], files[1]());
      const red = n === 1 || n === 4;
      return must(['task', 'done', CHANGE, id, '--run', red ? 'node -e "process.exit(1)"' : 'node -e 0', '--kind', red ? 'red' : 'green', '--json']);
    },
  };
}

/** The fixture's documents, for scenarios that drive the commands themselves (test/conformance). */
export function fixtureDocs({ large = false } = {}) {
  return {
    constitution: constitution(large),
    living: living(large),
    living2: living2(large),
    proposal: PROPOSAL,
    delta: DELTA,
    plan: plan(large),
    threat: threat(large),
    contract: CONTRACT,
    tasks: tasksDoc(),
    code,
  };
}
