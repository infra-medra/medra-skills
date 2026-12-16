# Propose

**Goal:** WHAT changes and why — `proposal.md` and the delta specs (ADDED / MODIFIED / REMOVED requirements with scenarios), the track, the security relevance and, on the fast track, the task list. No implementation detail.

**Ends at:** the `proposal` gate (fast track: proposal + deltas + tasks).

**Role:** author. Write documents only — never application code or tests.

## 1. Intake

- Restate the actors, the outcome, the touched capabilities and what is explicitly out of scope. On a revision, start from the pending `gate_notes` (`medra slice state <change> --json`) and the latest review findings.
- Discover capabilities, `retired` IDs, `next_id` and active changes without reading whole specs: `medra index --json`.
- Load only the active learnings scoped to the touched capabilities or paths — not the whole store: `medra index --learnings <cap1,cap2> [--paths <file1,file2>] --stage propose --json` (returns active entries matching capabilities, `paths:` globs or `all` for this stage, sorted by `Occurrences`, capped at `learning.context_max`).
- Ask the user when the scope boundary is ambiguous. Facts you can read in the repo you look up; decisions you ask.

## 2. Classify

**Track: `full` when any row fires, otherwise `fast`.**

| Criterion | Fires when |
|---|---|
| New capability | A delta creates a capability with no living spec |
| Breadth | More than 2 capabilities are touched |
| Data | A persistent data shape changes: migration, schema, stored format |
| Interface | A public API, event, CLI or externally consumed file format changes |
| Dependency | A new external service or runtime dependency |
| Security | Authentication, authorization, secrets or personal data handling changes |
| Constitution | An article's gate cannot be answered without a design decision |
| Size | More than 8 tasks expected |
| Learnings | An active lesson scoped to the touched capabilities asks for a plan |

**Security: `relevant` when any applies** — authentication, sessions, tokens or credentials · authorization, roles or tenant isolation · parsing untrusted input, building paths/commands/SQL, rendering HTML or templates · secrets, encryption, hashing, keys, personal or sensitive data stored or logged · network exposure, CORS, headers, uploads, external dependencies or supply chain · gate enforcement, privilege boundaries, audit trails.

Run `medra new <change> --track <fast|full> --json` (a kebab-case name starting with a verb). On a revision skip `new`, and run `medra track <change> <fast|full> --reason "<why>"` only when a criterion changed.

## 3. Draft

- Read [proposal guide](../templates/proposal/guide.md) and [template](../templates/proposal/template.md); write `docs/changes/<change>/proposal.md` with the scope fence, the track rationale and the `**Security:**` line with its rationale.
- For each MODIFIED or REMOVED requirement, read its block in the living spec first — the block, not the spec: `medra slice req <ID> --json`. Read [delta guide](../templates/delta/guide.md) and [template](../templates/delta/template.md); write `docs/changes/<change>/specs/<capability>/spec.md` with verified IDs (`next_id` skips `retired` IDs), `SHALL` statements and Given/When/Then scenarios.
- **Sweep for implicit requirements.** Walk the behavior the deltas touch through each of: input validation · partial failure · retries and idempotency · authorization · concurrency · data lifecycle (creation, retention, deletion) · observability · failure of an external dependency · state transitions. Each one becomes a requirement or a scenario, or is dismissed with a one-line reason ("N/A — read-only endpoint"). A gap found here costs a question; the same gap found at verify costs a fix round. Keep the dismissals for the gate render.
- **`## Must never`** (mandatory when the change touches money/balances, auth/permissions, personal/sensitive data, security boundaries or irreversible/destructive actions; otherwise omit and state `Must never: N/A — <reason>` at the gate). Place it between `## Scope` and `## Track`, as a table `| Must never happen | Guarded by |`: each harmful outcome, and the scenario ID whose `Then` directly fails if that harm occurs (never a neighboring happy-path scenario). An item no scenario directly guards gets one in the delta.
- **`## External behavior`** (mandatory when the change relies on a third-party API, external service or library contract). Place it between `## Impact` and `## Open Questions`, as a table `| Behavior relied on | Source |`, with each source being `sandbox <date>`, `docs <url>`, `test <path>` or `assumed`. Never call live external or production APIs during propose without the user's explicit go (Rule 8). Explicitly list unconfirmed operational behaviors (rate limits, timeouts, error shapes, quotas) as `assumed [NEEDS CLARIFICATION: how is this confirmed?]` so that validation blocks the gate until confirmed, or until the user accepts the risk (`assumed — accepted by user: "<their words>"`).
- Both optional sections are tables, without `**Label:**` lines: the engine reads `**Track:**`, `**Rationale:**` and `**Security…:**` wherever they appear in the file.
- Mark every unknown `[NEEDS CLARIFICATION: <question>]` and list it under `## Open Questions`.

## 4. Clarify

Ask each open marker, ordered by its impact on scope and behavior, with concrete options and your recommended default; never guess. Replace each marker with the answer, update the scenarios, and set `## Open Questions` to `None.`.

## 5. Fast-track tasks (fast track only)

Read [tasks guide](../templates/tasks/guide.md), [template](../templates/tasks/template.md) and the `testing` section of the config (`medra slice config testing --json`); write `docs/changes/<change>/tasks.md` from the deltas. Link implementation tasks to their `[TEST]` task with bare `after T<NNN>` (never `(after T<NNN>)` — the `(after …)?` in `tasks/guide.md` is optional notation, not literal syntax). A defect fix starts with a regression `[TEST]` task. A task asks for nothing its scenarios do not state: when writing one shows a behavior the delta lacks (an edge case, an error, a format detail), add the scenario to the delta now, not only to the task — the implementer builds only what a scenario states, and blocks the rest.

## 6. Self-review (up to 2 rounds)

Run `medra validate <change> --stage proposal --json` (fast track: also `--stage tasks`) and fix every error. Then check the files on disk against each guide's Quality Checklist and, on the fast track, each task's description and `verify:` clause against the scenarios it cites: every behavior it names is in a `Then`.

## 7. Gate

Present the gate per [gate.md](gate.md): track and its reason, security relevance, ADDED/MODIFIED/REMOVED counts (and task count on the fast track), the implicit sweep (`covered n · N/A n`, each dismissal with its reason under 🧭 Decide so the user can overrule it), and the `Must never` and `External behavior` rows when present. Suggest the commit `medra(<change>): propose — <summary>`. Next: plan (full) or apply (fast).
