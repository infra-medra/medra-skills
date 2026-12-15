# Verify

**Goal:** an independent verdict on the finished change before the user decides — a reviewer that never saw the implementation's reasoning checks the code against the deltas, plan, tasks and constitution; on a security-relevant change a security auditor runs in parallel. At most one automatic fix round, then the gate.

**Ends at:** the `verify` gate.

**Role:** implementer, coordinating. You dispatch, fix and present; you never write the verdict.

## 1. Ready

- `medra status <change> --json`: every task done, no open blocker. Otherwise go back to apply.
- `medra validate <change> --stage tasks --json` exits `0`.
- When a test command is configured: `medra suite <change> --json` — the full suite plus `testing.checks`, recorded with the code fingerprint. A red suite goes back to apply; a receiver's round is never spent on red code. It is the slowest step: run it once per round and wait for it ([sub-agents.md](sub-agents.md) §Long commands); the receivers do not run it again.
- `medra archive <change> --dry-run --json` exits `0` (the deltas still merge). On exit `3`, resolve per [archive.md](archive.md) §Conflicts first.

## 2. Round

- `round` is one above the highest `-verify-agent-r<N>.md` or `-security-agent-r<N>.md` in `docs/changes/<change>/reviews/` (`1` when none). Both receivers of one round share it.
- Report paths: `reviews/<YYYY-MM-DD>-verify-agent-r<round>.md` and `reviews/<YYYY-MM-DD>-security-agent-r<round>.md` (today's date).
- Before dispatching, look at `## Dispatched` in `handoff.md`: a `sent` line for this round with no report on disk means a receiver is still running (this session was compacted) — wait for it, do not send another.
- Note each dispatch in `## Dispatched`, then dispatch per [sub-agents.md](sub-agents.md), **in parallel, in one message**:
  - reviewer with [reviewer-check.md](reviewer-check.md);
  - security with [security-audit.md](security-audit.md), only when the proposal says `**Security:** relevant`.
- Payload for each: `change`, `change_path` (the directory `docs/changes/<change>`), `diff_base` (from `medra slice state <change> --json` — never `cat .medra.yaml`), `report_path`, `round`, `suite: green` when step 1 ran it; from a receiver's second report on, `previous_report` (its latest report) and `fixed_findings` (the IDs you claim fixed).
- Check each response: the report exists; its `**Verdict:**` and `**Counts:**` lines equal the response; reviewer `pass` has no critical, no major and `unverified: 0`; reviewer `fail` has a critical or `unverified > 0`. An invalid response is re-dispatched once with the same payload; after a second failure, read the report file and say the response failed validation.
- Record the reviewer's verdict: `medra review <change> --report <report_path> --by "reviewer agent"`.
- Mark each line `returned` in `## Dispatched` as its response arrives.
- A receiver's `needs-decision` question goes to the user; write their answer under `## Settled` in the turn it arrives, then fix.

## 3. Fix round (at most one)

When either report has open findings (reviewer `fail` or `pass-with-findings`; security findings at any verdict) and the change has used no fix round yet:

1. `medra verify-fix <change> --json` (refused when `verify_fix_rounds >= 1` in `medra slice state <change> --json`).
2. Fix the findings in this session following [implementer.md](implementer.md) §Execute and §Recover: tests stay honest, locked tests need the user's authorization.
3. When every fix is in, run `medra suite <change> --json` once — not after each fix, and not again before dispatching — then a new round (§2) with `fixed_findings`. Re-dispatch only the receivers whose report had open findings.

After that round, whatever remains goes to the user at the gate: no second automatic fix round.

## 4. Gate

Present per [gate.md](gate.md): reviewer verdict and counts, coverage (`medra coverage <change> --json`), security verdict, open findings by severity, unreachable sources. Security findings inform the gate and never block it; a residual risk the user accepts goes in the gate note in their words. A **Request changes** returns to apply and resets the fix round. Suggest `medra(<change>): verify — <verdict>`. Next: archive.
