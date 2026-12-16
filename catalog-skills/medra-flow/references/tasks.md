# Tasks (full track)

**Goal:** a traceable, test-first `tasks.md` — small ordered tasks, each naming its requirement IDs, file paths and a concrete `verify:` clause, that any session can execute one at a time.

**Ends at:** the combined `plan + tasks` gate when continuing from [plan.md](plan.md), or the `tasks` gate when invoked after an already-approved `plan`.

**Role:** author. Write only `tasks.md`; stay inside the approved plan, and send missing behavior back to propose or plan.

## 1. Ground

Read the deltas whole, and slices of the rest: `plan.md` from `## Test Strategy` to the end — Test Strategy, structure, Decisions; the Summary and Constitution Check are already approved (`medra slice section <change_path>/plan.md "Test Strategy" --to-end --json`); only `## Mitigations` of `threat-model.md`, when present (`medra slice section <change_path>/threat-model.md "Mitigations" --json`); the `testing` section of the config (`medra slice config testing --json`). When a draft `tasks.md` or pending `gate_notes` (`medra slice state <change> --json`) exist, start from them; do not reopen approved plan decisions.

## 2. Draft

- Read [tasks guide](../templates/tasks/guide.md) and [template](../templates/tasks/template.md); write `docs/changes/<change>/tasks.md`: a Setup phase only for shared groundwork, then phases in plan order.
- Each task fits one session and names its requirement IDs, its file path and a `verify:` clause taken from the Test Strategy locations.
- `tdd`: each requirement's `[TEST]` task comes before its implementation tasks, linked with bare `after T<NNN>` (e.g. `- [ ] T003 [REQ-001] after T001 …` — never wrap `after` in parentheses; the `(after …)?` in `tasks/guide.md` is optional notation, not literal syntax, and parentheses make the parser ignore `after` and fail `tasks.test-before-impl`). A multi-scenario `[TEST]` task lists every case it will write before its red checkpoint, because the test file is locked at red.
- Mark `[P]` only when the task has no dependency inside its phase.
- Cite every `accepted` `M-NN` mitigation in at least one task, with a verify clause that proves the control works.
- Leave every box `[ ]` and write no evidence line: only `medra task done` ticks a task. Apply every pending gate note.

## 3. Self-review (up to 2 rounds)

Run `medra validate <change> --stage tasks --json` and fix every error. Then read it adversarially: an implementation before its test, a hidden dependency inside a `[P]` group, a path no earlier task creates, a requirement only partly covered, and **a task that asks for more than its scenarios state** — read each task's description and `verify:` clause against the scenarios of the requirements it cites: every input, output, edge case and error it names must be in a `Then`. Narrow the task to the scenarios, or, when the extra behavior is wanted, send it back to propose for a scenario now. Found here it costs one edit; found by the implementer in apply it blocks the task and re-opens an approved gate.

## 4. Gate

- **Combined `plan + tasks` gate** (when `plan` is still `pending`, continuing from [plan.md](plan.md)): validate both stages (`--stage plan` and `--stage tasks`) and present one combined gate per [gate.md](gate.md) — include `plan` counts (Constitution Check, Complexity Tracking, decisions, `contracts/`, threats, cold read) and `tasks` counts (phases, task count, `[TEST]` and `[P]` counts, mitigations cited). Suggest `medra(<change>): plan & tasks — <count> tasks`. Next: apply.
- **Standalone `tasks` gate** (when `plan` is already `approved`): present per [gate.md](gate.md) with phases, task count, `[TEST]` and `[P]` counts, mitigations cited. Suggest `medra(<change>): tasks — <count> tasks`. Next: apply.
