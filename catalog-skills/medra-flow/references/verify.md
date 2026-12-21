# Verify

**Goal:** an independent verdict on the finished change before the user decides — a reviewer that never saw the implementation's reasoning checks the code against the deltas, plan, tasks and constitution; on a security-relevant change a security auditor runs in parallel. At most one automatic fix round, then the gate.

**Ends at:** the `verify` gate.

**Role:** implementer, coordinating. You dispatch, fix and present; you never write the verdict.

**Read only what this phase needs:** this file, [sub-agents.md](sub-agents.md) before dispatching, [gate.md](gate.md) at the gate. The engine's answers below carry every value a step needs (HEAD, date, paths, language, counts): do not read `engine.md`, the state file or a report to find them, and do not re-inspect the code a receiver judged — that is its job, and each extra step costs a full re-read of this session's context.

## 1. Ready — one call

`medra preflight <change> --json` checks, in order, that every task is done, no blocker is open, the tasks stage validates and the deltas still merge into the living specs, then runs the full suite (`medra suite`: the test command plus `testing.checks`, recorded with the code fingerprint; a green run on unchanged code is reused). It does not need the verify gate — `archive --dry-run` does, and is refused here.

| Exit | Do |
|---|---|
| `0` | Ready. Its answer has everything the round needs: `round`, `report_paths` (reviewer, and security when relevant), `diff_base`, `head`, `today`, `security`, `language`, `verify_fix_rounds`, `uncovered` (scenario IDs no test cites), `pending_dispatch` (receivers noted `sent` whose report is not on disk) and, when `testing.affected` is configured, `review_suite` (what the suite ran and left out) |
| `1` | Each finding names what is missing: `preflight.tasks` or `preflight.blockers` → back to apply; a validation error → fix it; `suite.failed` → back to apply — a receiver's round is never spent on red code |
| `3` | A delta no longer merges: resolve per [archive.md](archive.md) §Conflicts |

The suite is the slow part: run `preflight` once per round and wait for it ([sub-agents.md](sub-agents.md) §Long commands); the receivers do not run it again.

**`preflight` is the middle of the phase, not its end.** Whether it ran in the foreground, in the background or detached, and however many projects it ran, the moment its JSON answer arrives with exit `0` you go straight to §2 and dispatch — no summary of the suite, no question, no "waiting for the next step". The user's go-ahead to verify already covers the round. Ending the turn between `preflight` and the dispatch leaves the review unrun until the user asks — on a detached run (`nohup … &`) nothing wakes you when it ends, so poll inside the turn until the `exit=` line; on `run_in_background` the re-invocation is your cue. The answer's `next` line says the same; the only things that may stop you before the dispatch are the exit-`1`/`3` rows above and a non-empty `pending_dispatch`.

With `testing.affected`, the suite may run only what the change reaches (`testing.selection: enforce`) or the whole suite while recording what a focused run would have chosen (`dry-run`, the default). Either way `review_suite` says exactly what ran: `suite_scope` (`full` · `affected` · `none`), `suite_ran` and `suite_skipped`. A test that did not run is not a passing test.

## 2. Round

- `round` and `report_paths` come from `preflight`; both receivers of one round share the round.
- A non-empty `pending_dispatch` means a verify receiver of this round is still running (this session was compacted): wait for it, do not send another. When `preflight` returns `ready` with `pending_dispatch` empty, dispatch now, in this same turn: the round needs no go-ahead from the user, and ending the turn after `preflight` skips the review.
- Note each dispatch in `## Dispatched`, then dispatch per [sub-agents.md](sub-agents.md), **in parallel, in one message**:
  - reviewer with [reviewer-check.md](reviewer-check.md);
  - security with [security-audit.md](security-audit.md), only when the proposal says `**Security:** relevant`.
- Payload for each: `change`, `change_path` (the directory `docs/changes/<change>`), `diff_base` (from `preflight` — never `cat .medra.yaml`), `report_path`, `round`, `suite: green` when step 1 ran it — with `review_suite`'s `suite_scope`, `suite_ran` and `suite_skipped` copied as they are when `preflight` returned it; from a receiver's second report on, `previous_report` (its latest report) and `fixed_findings` (the IDs you claim fixed).
- Record the reviewer's report as its response arrives: `medra review <change> --report <report_path> --by "reviewer agent" --json` (only the reviewer's: the security report is not recorded, its response block is what you check and show). Exit `1` means the report's header is malformed: re-dispatch once. Its answer — `verdict`, `counts`, `findings` (ID, severity, title) and, for the reviewer, `unverified` — is what you check the response against and what you show at the gate: do not read the report itself. The response is valid when verdict and counts equal the engine's; a reviewer `pass` has no critical, no major and `unverified: 0`; a reviewer `fail` has a critical or `unverified > 0`. An invalid response is re-dispatched once with the same payload; after a second failure, say the response failed validation.
- Mark each line `returned` in `## Dispatched` as its response arrives.
- **A reviewer that cannot rely on a focused run.** When `suite_scope` is `affected` or `none` and the reviewer reports a requirement `unverified` because its tests are in `suite_skipped`, widen once: `medra preflight <change> --full` (the whole suite, never repeated on unchanged code), then re-dispatch that receiver with the new `review_suite`. A second `unverified` for the same reason goes to the gate as it is.
- A receiver's `needs-decision` question goes to the user; write their answer under `## Settled` in the turn it arrives, then fix.

## 3. Fix round (at most one)

**Only when the reviewer's verdict is `fail`** and the change has used no fix round yet — the engine opens a fix round for blocking findings only, and refuses `verify-fix` on `pass-with-findings` (`verify.no-blockers`). With `pass-with-findings`, or security findings beside a reviewer `pass`, go straight to the gate (§4): the findings are shown there, and the user decides — **Request changes** sends them to apply. Do not inspect or fix them before the gate.

On `fail`:

1. `medra verify-fix <change> --json` (refused when `verify_fix_rounds >= 1`, as `preflight` showed).
2. Fix the findings in this session: the minimum change each finding's **Fix** names, no scope growth, tests stay honest.
3. When every fix is in, run `medra preflight <change> --json` once — not the suite after each fix, and nothing again before dispatching — then a new round (§2) with `fixed_findings`. Re-dispatch only the receivers whose report had open findings.

**A fix that changes a test locked at red** (the finding says the test itself is wrong). Every task is done, so no `task done` runs here and the engine has nothing to pass `--allow-test-edit` to: the user's authorization is recorded in `handoff.md`, and the next round's reviewer checks the edit against it. In order:

1. Ask the user, with the finding, the exact edit, and the options: edit the test as proposed · leave it and take the finding to the gate. Recommend one.
2. On their yes, append under `## Settled`, in the turn it arrives: ``- <date> · verify r<round> <F-ID> · authorized edit of locked `<test file>`: <what changes> · user: "<their words>"``.
3. Edit the test only as authorized, run that test file once and confirm it fails for the finding's reason, then fix the code (step 2 above).

Do not search the engine's code for another way: this is the whole procedure.

After that round, whatever remains goes to the user at the gate: no second automatic fix round.

## 4. Gate

The reviewer's `pass` is not the gate: present it and ask, per [gate.md](gate.md) — reviewer verdict and counts, coverage (`uncovered` from the last `preflight`), what the suite ran and left out (`review_suite`), security verdict, open findings by severity, unreachable sources. Security findings inform the gate and never block it; a residual risk the user accepts goes in the gate note in their words. A **Request changes** returns to apply and resets the fix round. Suggest `medra(<change>): verify — <verdict>`. Next: archive.
