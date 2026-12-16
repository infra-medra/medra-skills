# Resume, compaction and handoff

**A compaction gives no warning, and a compaction is a resume:** the summary keeps the task and drops these rules and the conversation. So nothing that matters lives only in the chat — it goes to a file in the turn it happens — and every resume rebuilds the state from disk, never from memory.

## Where each fact is written, in the turn it arrives

| What happened | Where it goes | Written by |
|---|---|---|
| A gate decision, with the user's words | `.medra.yaml` (`gate --approve` / `--request-changes --note`) | engine |
| An answer to a `[NEEDS CLARIFICATION]` | the document itself, replacing the marker | you |
| A reason to edit a locked test | the task's evidence line (`--allow-test-edit --reason`) | engine |
| A blocker, or scope growth found in apply | `task block --note` | engine |
| Any other answer the user gives (a library choice, "leave that case for later", a `needs-decision` reply, an accepted risk before the gate) | `handoff.md` `## Settled`, in their words | you |
| A sub-agent about to be sent | `handoff.md` `## Dispatched`, **before** sending it | you |
| An intentional pause or end of session | `handoff.md` `## Pause` | you |

An answer that changes a requirement is not "settled" here: it goes back to propose and into the delta.

## `docs/changes/<change>/handoff.md`

Created on the first write; absent means nothing is pending (a change started with the flow CLI has none). It is not a stage document: no gate hashes it, so writing it never makes a gate `stale`, and it moves to the archive with the change.

```markdown
# Handoff

## Settled

- 2026-12-11 · apply T004 · user: "use bcrypt, not argon2"

## Dispatched

- verify r1 · reviewer · reviews/2026-12-11-verify-agent-r1.md · HEAD 3f2a9c1 · returned
- verify r1 · security · reviews/2026-12-11-security-agent-r1.md · HEAD 3f2a9c1 · sent

## Pause

- Phase: apply · Next: T006 · In progress: `src/auth/reset.js:88` · Uncommitted: 2 files · Branch: change/add-reset
- Next step: finish the expiry check, then `task done … T006 --run "npm test -- test/auth/reset.test.js"`
```

**Section-scoped writes (the one invariant of this file):** change only the section you are writing — `## Settled` and `## Dispatched` are appended to (a `Dispatched` line is updated in place from `sent` to `returned`); `## Pause` is replaced whole. Never rewrite the file: a pause that clobbers `## Settled` silently loses the user's decisions.

`## Pause` is a hypothesis for the next session, never ground truth: the engine state and git win over it.

## Safe points

After a gate is recorded and after each `task done`, everything is on disk. Those are the moments to suggest a fresh session or let a compaction happen; in apply, after 6+ checkpoints when the next task opens a new phase.

## Resume — a new session, or after a compaction

1. Re-read `SKILL.md`, then this file.
2. `medra status <change> --json`, `medra slice state <change> --json` (`gate_notes`, `blockers`, `diff_base`, `verify_fix_rounds`), and `handoff.md` when it exists.
3. Reconcile with git before editing anything: `git status --porcelain`, the branch, and the diff since `diff_base`. Evidence wins over a note.
4. Find the next step in the table below — the first row that holds — then read that phase's reference to the end.
5. After a compaction in the middle of a run, continue when the files and git agree; stop only on a conflict. In a new session, tell the user the reconciled next step before writing anything.

| The files show | Next |
|---|---|
| Local changes you cannot map to the current task | **Stop and ask.** Never discard them |
| A gate `stale` | A hashed document changed after approval: validate again and present that gate again |
| A gate `changes-requested` | Apply its note (in `gate_notes` from `medra slice state <change> --json`), then present the gate again |
| A gate `pending` whose stage documents exist | Self-review that stage and present its gate as-is (do not draft a later stage like `tasks.md` before a pending `plan` gate is decided) |
| An open task whose test or code is already in the working tree | Checkpoint it with `task done --run` — do not rewrite it |
| An open task, nothing in the tree for it | apply, from that task |
| `## Dispatched` has a `sent` line whose report is not on disk | **Wait for it.** Send it again only when it cannot return (a new session), and say so on the line |
| Reports of the latest round with open findings, and `verify_fix_rounds` 0 (`medra slice state <change> --json`) | The fix round ([verify.md](verify.md) §3) |
| Every task done, no report for the current code | verify, a new round |
| `verify` approved | archive |

## Pause — the user stops, or a session ends on purpose

Replace `## Pause` with the snapshot: phase, next task, the file and line in progress, uncommitted files, branch, and one sentence saying exactly what to do next. Touch no other section. Suggest a commit or a stash for the work in progress.
