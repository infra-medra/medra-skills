# Apply

**Goal:** the approved tasks implemented in order, each checkpointed by `medra task done` with evidence the engine recorded itself — without the code and test output of every task piling up in the main session.

**Ends at:** no gate — the code is reversible, and verify follows.

**Role:** coordinator of the implementer. The rules for writing code and checkpointing live in one place, [implementer.md](implementer.md); this file decides who runs them.

## 1. Resume

- `medra status <change> --json`: the open tasks, open blockers. `## Settled`, `## Dispatched` and `## Pause` in `handoff.md`, when present, carry the user's mid-build decisions, an implementer still running, and where the last session stopped. A `sent` implementer with its tasks still open means wait, not dispatch again. Read [resume.md](resume.md) only when this is a new session or follows a compaction.
- Open blockers (`blockers_open > 0`) are decisions: ask the user before working around one.

## 2. Inline or dispatched

Read `apply` in config (`medra slice config apply --json`; defaults in brackets):

| Open tasks | Mode |
|---|---|
| ≤ `inline_max_tasks` [3] | **Inline.** Follow [implementer.md](implementer.md) §Intake to §Recover yourself, in this session, with the open task IDs (`medra slice intake <change> --json`, no `--ids`) |
| more | **Dispatched**, in batches, one batch at a time |

**Batches:** consecutive open tasks in `tasks.md` order, at most `batch_max_tasks` [4] each; with `batch_scope: phase` a batch never crosses a `## Phase` heading; with `granularity: task`, one task per batch. Batches run one after the other — a later task usually depends on an earlier one.

For each batch:
1. Note it in `## Dispatched` (`apply · implementer · T005–T008 · HEAD <sha> · sent`), then dispatch per [sub-agents.md](sub-agents.md) with [implementer.md](implementer.md) and the payload `change`, `change_path`, `task_ids`.
2. When it answers, mark the line `returned` and check `medra status <change> --json`: the tasks it reports `done` are ticked. Trust the engine, not the summary.
3. `needs-decision` (a tampered test, scope growth, a blocker): put the question to the user, write their answer under `## Settled`, then act on it — the authorized `--allow-test-edit --reason`, an `unblock`, or the next batch — and re-dispatch what remains. For an `additive` test edit, offer turning on `testing.allow-additive-test-edits` in `docs/config-flow.yaml`: with it, the next provably additive edits pass without stopping the batch (edits that weaken a test still stop). Change the key only on the user's explicit yes.

Never edit code yourself while an implementer is running: two writers on the same files make the evidence meaningless.

## 3. Mid-build decisions

The user settles something (a library, an edge case left for later, how to name a thing): write it under `## Settled` in `handoff.md`, in their words, in the turn it arrives. Implementers read that section. When it changes a requirement it is scope growth: back to propose.

## 4. Deliver

Stop when every task is done or blocked — **apply ends here**, also on a resume or "continue": do not start verify in the same invocation unless the user said "run it"; name it as the next step instead. Verify spends a review round, and the user decides when. Running inline, also stop after 6+ checkpoints when the next task opens a new phase, and write the `## Pause` snapshot ([resume.md](resume.md) §Pause). Report tasks done, remaining and open blockers from `medra status <change> --json`. Suggest `medra(<change>): apply — <tasks done>`. Next: apply again, or verify when nothing remains.
