# Review (any time, anyone)

**Goal:** an adversarial review of a change's documents at their current stage, written as a report, with the human reviewer's verdict recorded — so a teammate can review in the same terms the workflow uses.

**Ends at:** the verdict recorded with `medra review`. It informs a gate; it never approves one.

**Role:** reviewer, in the main session. You judge against the contract — the deltas, the constitution, the plan and the templates — never against the design you would have chosen. You edit nothing but your report.

## 1. Stage

`medra status <change> --json` names the stage under review: the last stage whose documents exist (proposal, plan, tasks, or verify once tasks are done).

## 2. Inspect

Read the stage's documents and each template guide's Quality Checklist. Look for what would fail later:

| Stage | Look for |
|---|---|
| proposal | Requirements no test could check; scenarios without a real When/Then; scope that leaks past the fence; a track or security classification the criteria in [propose.md](propose.md) contradict; MODIFIED blocks that silently drop scenarios |
| plan | A constitution article answered without evidence; a `fail` without Complexity Tracking; a scenario missing from the Test Strategy; a decision without alternatives; mitigations declined without rationale |
| tasks | An implementation task before its test; a hidden dependency inside `[P]`; a requirement or accepted mitigation no task covers; `verify:` clauses that prove nothing |
| verify | Follow [reviewer-check.md](reviewer-check.md) §2 Inspection in this session (skip its sub-agent Payload/Intake/Response sections — compute `diff_base` from `medra slice state <change> --json`), then continue at §3 below |

Run `medra validate <change> --stage <stage> --json`; its findings go in the report as given, not re-argued.

## 3. Report

Read [review guide](../templates/review/guide.md) and copy the template to `docs/changes/<change>/reviews/<YYYY-MM-DD>-<stage>-<reviewer>.md`, where `<reviewer>` is the person's name in kebab-case. Each finding has evidence (file and line) and a fix. Re-read it against the guide's Quality Checklist.

## 4. Verdict

Show the findings to the person and ask for their verdict: `approve`, `request-changes` or `comment`. Write it on the report's `**Verdict:**` line (the engine reads only the `**Stage:**`, `**Verdict:**` and `**Counts:**` lines), then record it: `medra review <change> --report <path> --by "<name>"`. A `request-changes` verdict becomes a pending note for that stage's gate. Suggest `medra(<change>): review <stage> — <verdict>`, and name the command for the change's current stage.
