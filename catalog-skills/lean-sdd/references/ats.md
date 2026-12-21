# Agent Task Sizing (ATS) Reference

Load this file only when classifying a non-trivial task, checking readiness, or re-sizing mid-execution.

Lean SDD answers three separate questions:
1. **Task Sizing (ATS):** What is the intrinsic complexity of this task?
2. **Task Readiness:** Do we have enough information to execute it?
3. **Execution Budget:** What operational limits apply to this run?

Spec `lines` and `estimated_tokens` are **operational documentation metrics** (warnings only), never sizing criteria.

## 1. ATS Dimensions (`0 | 1 | 2`)

Record inline in frontmatter with a short evidence note:

```yaml
ats: S1 C1 X1 A0 V1 R0 | single export helper, existing csv stdlib, empty-state edge case
readiness: ready # ready | needs-clarification | needs-split
```

| Code | Dimension | `0` (Low) | `1` (Moderate) | `2` (High) |
| :--- | :--- | :--- | :--- | :--- |
| `S` | **Scope** | Single isolated behavior | One goal spanning internal behaviors/contracts | Multiple independent outcomes or contexts (split candidate) |
| `C` | **Coupling** | Local; no external dependents affected | Internal dependencies in same module/contract | Cross-module, public API, DB/persistence, queue, or external integration |
| `X` | **Complexity** | Direct logic matching existing pattern | Intermediate state, quoting/escaping, empty-state edge cases, careful refactor | Non-trivial algorithm, concurrency, migration, or new architecture |
| `A` | **Ambiguity** | Complete requirements; zero open choices | 1-2 low-risk choices with safe default | Missing requirements or blocking architectural/business decisions |
| `V` | **Verification** | Direct unit test covers behavior | Multiple scenarios/edge cases or mocks | Integration/E2E, external env, migration, or non-trivial proof |
| `R` | **Risk** | Local and easily reversible | May break existing internal behavior (`security: none`) | Data loss, public breaking change, output/formula injection, or any `security: relevant` trigger |

## 2. Classification Rules (Intrinsic Complexity)

File count is **not** a hard limit. Evaluate relationships and real complexity:

| `size` | Rule | Workflow |
| :--- | :--- | :--- |
| `micro` (fast-path) | All dimensions would be `0` (no spec) | Edit, verify, report. |
| `small` | Sum `0-3` AND no dimension `= 2` (except resolved `A`) | Mini-spec (`Goal`, `AC-*`, `Non-Goals`), direct execution. |
| `medium` | Sum `4-7` OR any dimension `= 2` (unless `S=2`, or `R=2` breaking/cross-context) | Full spec (+ `Edge Cases & Constraints`, `Decisions`, `Verification`), BDD + TDD + review. |
| `large` | Sum `8-12` OR `S=2` OR `R=2` breaking/architectural change | **Decompose** into sequential `small`/`medium` specs before coding. |

Model capability never changes `size`. `select_model.mjs` combines `(size, phase, escalate)` with runtime models separately.

## 3. Task Readiness (Independent of Size)

A task can be `small` and `not-ready`. Check all 6 items:
1. **Goal:** single observable outcome defined.
2. **Scope / Non-Goals:** explicit boundaries (what does *not* change).
3. **Acceptance Criteria:** verifiable outcomes (1-line `Given/When/Then` for `medium`/`large`/`security: relevant`).
4. **Dependencies:** affected modules/contracts identified.
5. **Decisions:** blocking choices resolved (or safest default recorded in non-interactive runs).
6. **Verification:** test/check command defined before coding.

States: `ready` (`6/6`) · `needs-clarification` (open `A >= 1` or `< 6/6`) · `needs-split` (`large` not yet split).

## 4. Dynamic Re-Sizing Triggers

Stop editing and re-score affected dimension(s) if during execution you discover:
1. **Unmapped dependency** (`C` rises).
2. **Emergent scope** outside current `AC-*` (`S` rises).
3. **Emergent risk/security** (auth, input parsing, SQL, secrets, data loss, breaking change -> `R=2`).
4. **Unplanned architectural choice** (`A=2`).
5. **Persistent failure** after 2 repair cycles on the same blocker.

Action: update `size`/`ats`/`readiness` in the spec. If promoted to `medium`, complete full-spec sections + BDD + review. If promoted to `large`, set `status: partial`, record `--resizing-reason` in `.sdd/handoff.md`, and propose a split.

## 5. Execution Budget (Separate from Sizing)

| Resource | `small` | `medium` | `large` (pre-split) |
| :--- | :--- | :--- | :--- |
| Repair iterations | `2` | `2` per slice | — (decompose first) |
| Context strategy | Targeted line ranges | Ranges + scoped recall (`<= 5` lessons) | Parent spec + 1 active slice |
| Tools / checks | Standard task tools | + `review_diff.mjs` | + optional CI/CodeQL gate |
| Stop condition | Re-sizing trigger or `2` failures | Same + `status: partial` + `handoff.md` | Mandatory before coding |
