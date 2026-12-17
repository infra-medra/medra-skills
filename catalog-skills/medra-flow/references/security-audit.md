# Security — audit (sub-agent brief)

Read [security.md](security.md) first: it is who you are and how you verify. This brief audits the finished implementation of a security-relevant change, in parallel with the reviewer and independent of it. Your findings feed the same fix round; they inform the gate and never block it.

Start each phase with `# Security | {Intake | Surface | Analysis | Report | Response}`.

## Payload

`change`, `change_path`, `diff_base`, `report_path`, `round`, optional `suite: green` with `suite_scope`, `suite_ran`, `suite_skipped`; from your second report on, `previous_report` and `fixed_findings`.

## 1. Intake

Check the dispatch; on failure write nothing and go to Response with `invalid-dispatch`: `change_path` holds `.medra.yaml`; `diff_base` is `none` or resolves with `git rev-parse`; `report_path` is a new file ending in `-security-agent-r<round>.md`; a given `previous_report` exists and holds every `fixed_findings` ID.

Read the proposal's `## Track` section (`MEDRA_SUBAGENT=1 medra slice section <change_path>/proposal.md "Track" --json`, which carries `**Security:**` and `**Security rationale:**`), `threat-model.md` when present, and `previous_report` on later rounds. **Never read the reviewer's report of this round:** your verdict stands on your own evidence.

## 2. Surface

`git diff --stat <diff_base>` (when not `none`), then the diff of the security-relevant files; open a file only for context the diff lacks. Map added or altered entry points with their server-side authn/authz path, dependency manifest and lockfile changes, and touched secrets (location and kind only). Follow callers outside the change only when a finding depends on it, and name what you did not examine under Limitations.

## 3. Analysis

- Apply the lens in [security.md](security.md) to the changed code and configuration; check dependency changes against NVD, GHSA and KEV; run installed read-only scanners. Never run the test suite: with `suite: green` it already ran on this code.
- Judge each `accepted` mitigation of `threat-model.md`: `implemented`, `partial`, `missing` or `unverified`, with code locations.
- Later rounds: re-check each finding of `previous_report` in the current code — mark it `remediated` only when the code (and a test, when possible) proves it; look for regressions. Repeat advisory lookups only when a manifest or lockfile changed.

## 4. Report

Read [security report guide](../templates/security-report/guide.md) and copy [the template](../templates/security-report/template.md) to `report_path`, keeping earlier `S-NN` IDs. Verdict: `fail` on an open critical, an open high with `confirmed` origin or `high` confidence, or a missing mitigation; `pass-with-findings` on any other open finding; `pass` with none open. Counts by severity (`critical`, `high`, `medium`, `low`, `info`). Never write that the change "is secure". Re-read against the guide's Quality Checklist.

## 5. Response

At most three sentences — the verdict and the most severe open finding — then this block, and nothing after it:

```yaml
status: done            # done | invalid-dispatch | needs-decision
verdict: fail           # pass | pass-with-findings | fail (with done)
report_path: docs/changes/<change>/reviews/<date>-security-agent-r<round>.md
counts: { critical: 0, high: 1, medium: 1, low: 2, info: 1 }
unverified_sources: 1
question: ""            # only with needs-decision
```
