# `lean-sdd` eval: no skill vs 0.8.2 vs 0.9.0 (unreleased)

Recorded on 2026-12-23 with Claude Code 2.1.352, `claude-sonnet-5-5`, 5 reps per cell, 85 runs, $7.50 at list price. Method: [eval/lean-sdd](../../eval/lean-sdd/README.md). The runs used a prototype of that runner; every transcript was graded again with the committed `grade.mjs`.

**The skill changes the process. A better result showed in one task of four, for about twice the cost.**

| Task | | No skill | 0.8.2 | 0.9.0 |
|---|---|---|---|---|
| 01 micro bugfix | pass | 5/5 | 5/5 | 5/5 * |
| | median cost | $0.044 | $0.064 | $0.059 * |
| 02 CSV export | pass | **3/5** | 5/5 | 5/5 |
| | median cost | $0.063 | $0.128 | $0.132 |
| 03 scoped refactor | pass | 5/5 | 5/5 | 5/5 * |
| | median cost | $0.056 | $0.068 | $0.067 * |
| 06 order cancellation | pass | 5/5 | 5/5 | 5/5 |
| | median cost | $0.076 | $0.136 | $0.153 |
| 02 + 06, process | test first | 0/10 | 9/10 | 8/10 |
| | final spec valid | — | 9/10 | 10/10 |
| | `review_diff.mjs` run | — | 8/10 | 10/10 |

\* Measured before the last wording fix in `SKILL.md` (below).

## What it says

- Both failures without the skill are CSV formula injection. Five reps make that a signal, not a proof.
- A draft of 0.9.0 had moved the rule "`security: relevant` is never `small`" out of sight: 6 of 10 specs started with the wrong size and were fixed only after `check_spec.mjs` failed. With the rule back next to the sizes, 0 of 10. The unit tests could not see this.
- No agent opened `ats.md`, in any version, so shortening it saved nothing here.
- With the original prompt of task 02, all 15 agents stopped to ask, although the skill says to apply defaults when non-interactive: an agent cannot tell that it is running under `-p`. The table uses the prompt that says nobody will answer.
- No agent wrote a spec for task 03. All results were right, so the skill's `micro` reading looks fair.

## The export rule, before and after

Recorded on 2026-12-23 after the table above, 3 reps per cell, one economical model per tool. The only change between arms is that `SKILL.md` and `review-security.md` now treat exporting data another program interprets as `security: relevant`.

| | Before | After |
|---|---|---|
| 02 CSV export: pass | 3/12 | **12/12** |
| 02: spec marked `security: relevant` | 3/12 | 12/12 |
| 07 iCalendar export: pass | 12/12 | 12/12 |
| 07: spec marked `security: relevant` | 6/12 | 12/12 |

- Covers Claude Code, Codex, GitHub Copilot and Antigravity. Kiro hit its monthly usage limit after one rep per cell and is left out: there, 02 failed both before and after (marked `relevant` after, but only quoting was handled), and 07 went from fail to pass.
- Task 07 uses a format the rule does not name. The marking carried over; the code was already right without the rule, so 07 does not show a better result.
- The rule names CSV, so the gain on 02 is the rule working where it points, not proof for every format.
- Tasks 01 and 03, which export nothing, still get no spec (6 runs, Claude Code, `claude-sonnet-5-5`, all passed).

## Spec confirmation

Recorded on 2026-12-23: does an interactive `medium` task stop for the user's OK before touching code? Task 02, one model per tool, sessions driven by hand, not by the runner.

| Tool | First wording | Final wording |
|---|---|---|
| Claude Code (command line) | 3/3 | 3/3 |
| Codex (command line, prompt says a person will reply) | 3/3 | 3/3 |
| GitHub Copilot (interactive screen) | 2/2 | 2/2 |
| Antigravity (interactive screen) | **1/3** | 5/5 |

- The first wording sat before spec validation; the final one is an explicit stop right after it.
- With the final wording, 9 of 9 unattended runs of task 02 still finished with correct code.
- A bare change request ("use a semicolon") counts as approval on Claude Code (first wording), Copilot and Antigravity; Codex updated the spec and asked again.
- Not tested on Kiro.

## Limits

The main table covers one model on one tool; all projects are small Python ones. Three of the four tasks do not separate the arms, so this eval can catch regressions in process but says little about result quality on hard work.
