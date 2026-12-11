# Plan (full track)

**Goal:** HOW the approved deltas will be built — `plan.md` with the Constitution Check, the Test Strategy mapping every scenario, the `D-NN` Decisions, `contracts/` when interfaces change and, on a security-relevant change, the threat model's mitigations decided.

**Ends at:** the combined `plan + tasks` gate (plan.md, `contracts/**`, threat-model.md and tasks.md; or the `plan` gate alone when revising `plan` or when the user asked for `plan` only).

**Role:** author. Stay inside the approved deltas: a behavior gap goes back to propose, it is not designed around here.

## 1. Ground

- Read `proposal.md` and every delta whole — the plan answers to all of them. Of the rest, only slices: the live articles of the constitution (`awk '/^## Articles/{f=1} /^## Amendments/{f=0} f' docs/constitution.md`), the `testing` section of the config (`sed -n '/^testing:/,/^[a-z]/p' docs/config-flow.yaml`) and the active learnings scoped to each touched capability (`sed -n '/^## Active/,/^## [^A]/p' docs/learnings.md | awk -v RS='\n### ' -v cap=<capability> -v stage=plan 'match($0, /\*\*Scope:\*\* [^\n]*/) { s = substr($0, RSTART + 11, RLENGTH - 11); if (s ~ /stages:/ && s !~ ("stages:.*" stage)) next; if (s == "all" || s ~ ("capabilities:[^·]*" cap) || s ~ /paths:/) print "### " $0 }'`). Entries scoped by `paths:` are printed too: keep those whose globs cover a file the change touches. With more than `learning.context_max` [10], keep the ones with the most `Occurrences`.
- For each MODIFIED or REMOVED requirement whose living spec names a `last_changed_by`, read only that archived change's `## Decisions` (or `## Why` of its proposal when it has no plan).
- Open every code path the design touches and check existing helpers, utilities and patterns to reuse before proposing new ones. Ask technical questions you cannot settle from the code before drafting.

## 2. Draft

- Read [plan guide](../templates/plan/guide.md) and [template](../templates/plan/template.md); write `docs/changes/<change>/plan.md` with every anchor in order. Interface definitions go in `contracts/`.
- **Constitution Check:** one row per live article with evidence; every `fail` gets a Complexity Tracking row.
- **Test Strategy:** every scenario ID of the ADDED and MODIFIED requirements, with where its test lives (unless `testing.mode` is `none`, with the reason). Keep user-visible rules (state transitions, filtering, sorting, validation) in testable layers, not buried inside UI or CLI handlers.
- **Decisions:** each consequential choice as `D-NN` with the alternatives, the rationale, and any prior decision it reverses.
- **Must never** (when the proposal has `## Must never`): a free-form `## Must never` between Test Strategy and Decisions — for each item, the mechanism that prevents it (a `D-NN` or a code path) and the test that proves it. An item with no mechanism is a design gap: close it here.
- **External behavior** (when the proposal has `## External behavior`): every design choice that depends on a row names it; a row accepted as `assumed` gets a fallback, or a decision that says why none is needed.

## 3. Threat model (proposal says `**Security:** relevant`)

- Dispatch the security sub-agent with [security-threat-model.md](security-threat-model.md), per [sub-agents.md](sub-agents.md), once the draft exists — noted first in `## Dispatched` of `handoff.md`, so a compacted session waits for `threat-model.md` instead of sending a second one. Payload: `change`, `change_path`, `plan_path`, `threat_model_path` (`<change_path>/threat-model.md`), `focus` (one or two sentences naming the risky design choices), `revision: true` when the file already exists.
- When it returns, check that `threat-model.md` exists, its Threats per severity equal `counts`, and every mitigation is `pending`.
- Decide each mitigation without editing the agent's threats or mitigations: `accepted (D-NN)` — update the affected plan sections and add the decision; or `declined (D-NN)` — name the threats left open and the residual-risk rationale.
- Never decline a `critical` or `high` mitigation yourself: ask the user, and their answer becomes the decision's rationale — written into the `D-NN` in the turn it arrives, in their words. A mitigation that changes observable behavior goes back to propose.

## 4. Self-review (up to 2 rounds)

Run `medra validate <change> --stage plan --json` and fix every error; then check `plan.md` (and `threat-model.md`) against the guides' Quality Checklists, the scope and the paths.

## 5. Cold read

A reader who never saw the conversation catches what the author rationalized: a plan that contradicts the code, a choice nobody made. Run it unless the plan is small — skip only when it has at most 2 decisions, no `contracts/`, and the proposal says `**Security:** not-relevant` — and say at the gate whether it ran.

- Dispatch a sub-agent with [plan-check.md](plan-check.md), per [sub-agents.md](sub-agents.md), noted first in `## Dispatched`. Payload: `change`, `change_path`, `report_path` (`<change_path>/reviews/<YYYY-MM-DD>-plan-agent-r<round>.md`), `round` (1, or one more than the last plan report).
- For each finding: a contradiction with the code → fix the plan; an undecided choice → decide it as `D-NN`, or ask the user when it is theirs; a behavior gap → back to propose. Then validate again. One round; a second only when the fixes changed a decision.
- The report is not recorded with `medra review` and is not hashed by any gate: it informs the author, not the user's verdict.

## 6. Next / Gate

- **Default (full track):** once `medra validate <change> --stage plan --json` exits `0` and no `plan` `request-changes` note is pending, read [tasks.md](tasks.md) and continue directly into task breakdown so the user reviews `plan` and `tasks` in **one combined `plan + tasks` gate** ([gate.md](gate.md)).
- **Standalone `plan` gate** (only when the user asked for `plan` alone, or when resolving a `plan` `request-changes` before regenerating `tasks.md`): present per [gate.md](gate.md) with Constitution Check counts (`pass`/`fail`/`n/a`), Complexity Tracking rows, decision count, `contracts/` files, threats by severity and unreachable sources, and the cold read (findings fixed · decided · asked, or `skipped`). Suggest `medra(<change>): plan — <summary>`. Next: tasks.
