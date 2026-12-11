# Plan (full track)

**Goal:** HOW the approved deltas will be built — `plan.md` with the Constitution Check, the Test Strategy mapping every scenario, the `D-NN` Decisions, `contracts/` when interfaces change and, on a security-relevant change, the threat model's mitigations decided.

**Ends at:** the `plan` gate (plan.md, `contracts/**`, threat-model.md).

**Role:** author. Stay inside the approved deltas: a behavior gap goes back to propose, it is not designed around here.

## 1. Ground

- Read `proposal.md`, every delta and `docs/constitution.md` whole — the plan answers to all of them. Of the rest, only slices: the `testing` section of the config (`sed -n '/^testing:/,/^[a-z]/p' docs/config-flow.yaml`) and the active learnings scoped to each touched capability (`sed -n '/^## Active/,/^## [^A]/p' docs/learnings.md | awk -v RS='\n### ' -v cap=<capability> -v stage=plan 'match($0, /\*\*Scope:\*\* [^\n]*/) { s = substr($0, RSTART + 11, RLENGTH - 11); if (s ~ /stages:/ && s !~ ("stages:.*" stage)) next; if (s == "all" || s ~ ("capabilities:[^·]*" cap) || s ~ /paths:/) print "### " $0 }'`). Entries scoped by `paths:` are printed too: keep those whose globs cover a file the change touches. With more than `learning.context_max` [10], keep the ones with the most `Occurrences`.
- For each MODIFIED or REMOVED requirement whose living spec names a `last_changed_by`, read only that archived change's `## Decisions` (or `## Why` of its proposal when it has no plan).
- Open every code path the design touches. Ask technical questions you cannot settle from the code before drafting.

## 2. Draft

- Read [plan guide](../templates/plan/guide.md) and [template](../templates/plan/template.md); write `docs/changes/<change>/plan.md` with every anchor in order. Interface definitions go in `contracts/`.
- **Constitution Check:** one row per live article with evidence; every `fail` gets a Complexity Tracking row.
- **Test Strategy:** every scenario ID of the ADDED and MODIFIED requirements, with where its test lives (unless `testing.mode` is `none`, with the reason).
- **Decisions:** each consequential choice as `D-NN` with the alternatives, the rationale, and any prior decision it reverses.

## 3. Threat model (proposal says `**Security:** relevant`)

- Dispatch the security sub-agent with [security-threat-model.md](security-threat-model.md), per [sub-agents.md](sub-agents.md), once the draft exists — noted first in `## Dispatched` of `handoff.md`, so a compacted session waits for `threat-model.md` instead of sending a second one. Payload: `change`, `change_path`, `plan_path`, `threat_model_path` (`<change_path>/threat-model.md`), `focus` (one or two sentences naming the risky design choices), `revision: true` when the file already exists.
- When it returns, check that `threat-model.md` exists, its Threats per severity equal `counts`, and every mitigation is `pending`.
- Decide each mitigation without editing the agent's threats or mitigations: `accepted (D-NN)` — update the affected plan sections and add the decision; or `declined (D-NN)` — name the threats left open and the residual-risk rationale.
- Never decline a `critical` or `high` mitigation yourself: ask the user, and their answer becomes the decision's rationale — written into the `D-NN` in the turn it arrives, in their words. A mitigation that changes observable behavior goes back to propose.

## 4. Self-review (up to 2 rounds)

Run `medra validate <change> --stage plan --json` and fix every error; then check `plan.md` (and `threat-model.md`) against the guides' Quality Checklists, the scope and the paths.

## 5. Gate

Present per [gate.md](gate.md): Constitution Check counts (`pass`/`fail`/`n/a`), Complexity Tracking rows, decision count, `contracts/` files, threats by severity and unreachable sources. Suggest `medra(<change>): plan — <summary>`. Next: tasks.
