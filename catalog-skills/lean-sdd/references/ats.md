# ATS: Borderline Cases

Sizes and their rules are in `SKILL.md` §1. Load this file only when a score, readiness, or a mid-task re-size is unclear.

## Scoring Anchors

| Code | `0` | `1` | `2` |
| :--- | :--- | :--- | :--- |
| `S` Scope | Single isolated behavior | One goal spanning internal behaviors/contracts | Multiple independent outcomes or contexts |
| `C` Coupling | No external dependents affected | Dependencies in the same module/contract | Cross-module, public API, DB, queue, or external integration |
| `X` Complexity | Matches an existing pattern | Intermediate state, quoting/escaping, careful refactor | Non-trivial algorithm, concurrency, migration, new architecture |
| `A` Ambiguity | Zero open choices | 1-2 low-risk choices with a safe default | Missing requirements or a blocking decision |
| `V` Verification | Direct unit test | Several scenarios/edge cases or mocks | Integration/E2E, external env, migration |
| `R` Risk | Local, easily reversible | May break internal behavior (`security: none`) | Data loss, public breaking change, output/formula injection, any security trigger |

- A resolved `A=2` (answer in `Decisions`, `readiness: ready`) no longer forces `medium`, but still counts in the sum.
- `R=2` from security alone is `medium`; `R=2` from a breaking or architectural change is `large`.
- Model capability never changes `size`. Spec lines/tokens are doc warnings, never sizing criteria.

## Readiness (independent of size)

`ready` needs all six; an open one is `needs-clarification`, an unsplit `large` is `needs-split`:
one observable goal · explicit non-goals · verifiable `AC-*` · affected modules/contracts known · blocking decisions resolved (or safest default recorded when non-interactive) · verification command defined.

## Re-Sizing Mid-Task

Stop editing and re-score on: an unmapped dependency (`C`), scope outside current `AC-*` (`S`), new security/data-loss/breaking risk (`R=2`), an unplanned architectural choice (`A=2`), or 2 failed repairs of the same blocker.

Update `size`/`ats`/`readiness` in the spec. Now `medium`: complete the full-spec sections. Now `large`: set `status: partial`, run `handoff.mjs write --resizing-reason "<why>"`, and propose a split.
