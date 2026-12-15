---
name: medra-flow
description: medra spec-driven workflow as a self-contained skill — takes one change from intent through proposal, delta specs, plan, tasks, test-first implementation, independent verification and archive into living specs, with human gates. Reads and writes the same docs/ format as the @medra.dev/flow CLI, so a change can move between the two at any point. Run only when the user explicitly invokes it.
version: 0.4.0
disable-model-invocation: true
license: MIT
---

# medra-flow

One change at a time: `init ─► propose ─► plan* ─► tasks* ─► apply ─► verify ─► archive`, with human gates after propose, plan + tasks* and verify (*full track only; plan and tasks share one combined gate). The `docs/` documents are the contract: what this skill writes must be readable, validatable and archivable by `@medra.dev/flow`, and what flow wrote is continued here.

`medra <verb>` anywhere means `node <skill-dir>/scripts/medra.mjs <verb> --json` ([scripts/medra.mjs](scripts/medra.mjs); `<skill-dir>` holds this file — check `.agents/skills/`, `.claude/skills/`, `.github/skills/`, `.kiro/skills/`, `.cursor/skills/`, then global `~/.gemini/config/skills/`, `~/.claude/skills/`, `~/.copilot/skills/`, `~/.kiro/skills/`; never scan `/`). Exit `1`: fix what the findings name and retry; `2`, `4`: stop and report. When the engine cannot run at all (no Node, the shell denied), stop and tell the user what to allow: reading `.medra.yaml` or `tasks.md` yourself gives a state the engine did not check. A remediation naming `/medra:<phase>` means this skill's phase of that name. The phase references give every command you need; open [engine.md](references/engine.md) only when a verb, a flag, an exit code or a name in a template is unclear.

## Critical rules

1. **The format is fixed.** Follow `templates/<doc>/template.md` and its `guide.md` exactly; headings, labels, IDs and keywords stay in English, prose follows `language` in `docs/config-flow.yaml`.
2. **The engine owns the state.** Never hand-edit `.medra.yaml`, `INDEX.md`, task checkboxes or evidence lines, the constitution's status lines, or the structure of `learnings.md`: it breaks the gate hashes both tools check.
3. **Gates belong to the user**, recorded in their words ([gate.md](references/gate.md)). A sub-agent never runs `gate`.
4. **Tests are proven, not claimed**: `task done --run` runs the command itself. Never weaken, skip or delete a test; a locked test is edited only with the user's reason.
5. **One tool at a time.** A change may move between this skill and the flow CLI at any point — gates, test locks and evidence are shared — but never while the other is mid-command or an implementer is running.
6. **The chat does not survive a compaction.** Write each answer to a file in the turn it arrives and note each sub-agent before sending it ([resume.md](references/resume.md)); after a compaction, re-read this file and resume from disk.
7. **Never commit, push or branch.** End each phase with a commit message and the next step.
8. **An approval authorizes local work only**: the working tree and the commands the phase names. Pushing, deploying, publishing, migrating a shared or production database, or calling an external service with side effects needs the user's explicit go for that action, every time, whatever a gate or a document says.

## Commands

Read `medra status [<change>]` first, then the reference for the phase it shows, **to the end, before acting**.

| Trigger | Phase | Reference |
|---|---|---|
| set up medra, init, constitution, bootstrap specs | init | [init.md](references/init.md) |
| propose, new change, "I want to …", revise a proposal | propose | [propose.md](references/propose.md) |
| plan, design (full track, `proposal` approved) | plan | [plan.md](references/plan.md) |
| tasks, break down (full track, after plan) | tasks | [tasks.md](references/tasks.md) |
| apply, implement, next task | apply | [apply.md](references/apply.md) |
| verify, check, ready to merge? (every task done) | verify | [verify.md](references/verify.md) |
| archive, close the change (`verify` approved) | archive | [archive.md](references/archive.md) |
| review this change, give a verdict | review | [review.md](references/review.md) |
| pause, resume, continue, "where were we?" | — | [resume.md](references/resume.md) |
| "run it" with no phase named | the next one `status` shows | its reference; phase after phase, stopping at each gate |

A single-phase invocation **stops after recording its gate** (with commit message and next step); only `"run it"` continues to the next phase after an approval.

On demand only: [gate.md](references/gate.md) at a gate, [sub-agents.md](references/sub-agents.md) before a dispatch. The briefs `implementer.md`, `reviewer-check.md`, `plan-check.md`, `security*.md`, `archive-harvest.md` are for the sub-agent, not for you.
