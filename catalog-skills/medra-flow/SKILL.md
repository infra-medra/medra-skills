---
name: medra-flow
description: medra spec-driven workflow as a self-contained skill — takes one change from intent through proposal, delta specs, plan, tasks, test-first implementation, independent verification and archive into living specs, with human gates. Reads and writes the same docs/ format as the @medra.dev/flow CLI, so a change can move between the two at any point. Run only when the user explicitly invokes it: a message starting with /medra-flow is that invocation — load this skill before anything else; never do the work without it.
version: 0.6.1
disable-model-invocation: true
license: MIT
---

# medra-flow

One change at a time: `init ─► propose ─► plan* ─► tasks* ─► apply ─► verify ─► archive`, with human gates after propose, plan + tasks* and verify (*full track only; plan and tasks share one gate).

`medra <verb>` anywhere means `node <skill-dir>/scripts/medra.mjs <verb> --json` (`<skill-dir>` holds this file — check `skills/` under `.agents/`, `.claude/`, `.github/`, `.kiro/`, `.cursor/`, then under global `~/.gemini/config/`, `~/.claude/`, `~/.copilot/`, `~/.kiro/`; never scan `/`). Exit `1`: fix what the findings name and retry; `2`, `4`: stop and report. If the engine cannot run (no Node, shell denied), stop and tell the user what to allow ([engine.md](references/engine.md) §Permission prompts): reading `.medra.yaml` or `tasks.md` yourself gives a state no engine checked. A remediation naming `/medra:<phase>` means this skill's phase of that name. The phase references give every command you need; open [engine.md](references/engine.md) only when a verb, flag, exit code or template name is unclear.

**Files go through file tools.** Read and write references, templates, code and `docs/` with your runtime's file tools, never `cat`, `sed`, heredocs, redirects or inline scripts: the user sees each diff, and their permission rules apply. The shell runs `medra` and tests, one command per call.

## Critical rules

1. **Format & language.** Follow `templates/<doc>/template.md` and `guide.md`: doc headings, labels, IDs, keywords stay in English; doc prose, all chat replies and gates use `language` (`status`).
2. **The engine owns the state.** Never hand-edit `.medra.yaml`, `INDEX.md`, task checkboxes or evidence lines, the constitution's status lines, or the structure of `learnings.md`: it breaks the gate hashes both tools check.
3. **Gates belong to the user**, recorded in their words ([gate.md](references/gate.md)). A sub-agent never runs `gate`.
4. **Tests are proven, not claimed**: `task done --run` runs the command itself. Never weaken, skip or delete a test; a locked test is edited only with the user's reason.
5. **One tool at a time.** A change may move between this skill and the flow CLI (they share gates, test locks and evidence), never while the other is mid-command or an implementer runs.
6. **The chat does not survive a compaction.** Write each answer to a file in the turn it arrives and note each sub-agent before sending it ([resume.md](references/resume.md)); after a compaction, re-read this file and resume from disk.
7. **Never commit, push or branch.** End each phase with a commit message and the next step.
8. **An approval authorizes local work only**: the working tree and the commands the phase names. Pushing, deploying, publishing, migrating a shared or production database, or calling an external service with side effects needs the user's explicit go for that action, each time, whatever a gate or document says.

## Commands

Read `medra status [<change>]` first, then the reference for the phase it shows, **to the end, before acting**.

| Trigger | Phase | Reference |
|---|---|---|
| set up medra, init, constitution, bootstrap specs | init | [init.md](references/init.md) |
| propose, new change, "I want to …", revise a proposal | propose | [propose.md](references/propose.md) |
| plan, design (full, `proposal` approved) | plan + tasks | [plan.md](references/plan.md) |
| tasks, break down (full, `plan` approved) | tasks | [tasks.md](references/tasks.md) |
| apply, implement, next task | apply | [apply.md](references/apply.md) |
| verify, check, ready to merge? (every task done) | verify | [verify.md](references/verify.md) |
| archive, close the change (`verify` approved) | archive | [archive.md](references/archive.md) |
| review this change, give a verdict | review | [review.md](references/review.md) |
| pause, resume, continue, "where were we?" | — | [resume.md](references/resume.md) |
| "run it" with no phase named | the next one `status` shows | its reference, phase after phase |

A single-phase invocation **stops after recording its gate**; only `"run it"` moves on after an approval.

On demand only: [gate.md](references/gate.md) at a gate, [sub-agents.md](references/sub-agents.md) before a dispatch. `implementer.md`, `reviewer-check.md`, `plan-check.md`, `security*.md`, `archive-harvest.md` are sub-agent briefs, not for you.
