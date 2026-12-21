---
name: lean-sdd
description: >-
  Lean Spec-Driven Development (Lean SDD): minimal tokens, risk-proportional
  specs, dynamic model routing, and reusable memory. Use for non-trivial
  features, bugfixes, API changes, or refactors (e.g., "use lean-sdd",
  "write a spec", "plan before coding"). Skip specs for micro edits.
version: 0.8.1
license: MIT
---

# Lean SDD

Keep intent explicit, diffs minimal, and ceremony proportional to risk. Works without external tools; [scripts.md](./references/scripts.md) automates checks with Node >= 20.

## 1. Size & Readiness (ATS — [ats.md](./references/ats.md))

Score intrinsic complexity, not file count or tokens (`S`cope, `C`oupling, `X`Complexity, `A`mbiguity, `V`erification, `R`isk; `0|1|2`):
- **Micro:** all `0`. Skip specs; edit, verify, report.
- **Small:** sum `0-3`, no `2` (except resolved `A`). Mini-spec (`Goal`, `AC-*`, `Non-Goals`).
- **Medium:** sum `4-7` or any `2` (incl. `security: relevant`). Full spec, BDD + TDD + review.
- **Large:** sum `8-12`, `S=2`, or breaking `R=2`. Split before coding.

Track **Readiness** separately (`ready` | `needs-clarification` | `needs-split`); `small` can be `not-ready`. On unmapped deps, emergent scope/risk, or 2 failed loops, stop and re-size.

*Routing:* pick cheapest **capable** model for `(size, phase)` separately from `size`.

## 2. Recall (precedence: constitution > handoff > learnings)

Load only what exists and applies to the task:
- `.sdd/constitution.md` — repo rules; if missing (non-`micro`), run `init_constitution.mjs` ([template](./references/constitution-template.md)).
- `.sdd/handoff.md` — resume snapshot (only when resuming or after `/compact`).
- `.sdd/learnings.md` — only active lessons matching the current files/stage (capped at 5).

## 3. Specify & Clarify

Write `.sdd/specs/<NNN>-<slug>.md` (<= 200 lines) with this frontmatter:
```yaml
---
id: 001-short-slug
title: Concise title
status: draft # draft | clarified | implementing | done | partial
size: small   # small | medium | large (from ATS)
ats: S1 C0 X0 A0 V0 R0 | short rationale
readiness: ready # ready | needs-clarification | needs-split
security: none # none | relevant
---
```
- **Mini-spec (`small`):** `## Goal`, `## Acceptance Criteria` (`- [ ] **AC-1:** ...`, 1 line each), `## Non-Goals` (`## Decisions` if clarified).
- **Full spec (`medium`/`large`):** add `## Edge Cases & Constraints`, `## Decisions`, `## Verification` (1 line each; no duplicate `AC-*`). Use 1-line **Given/When/Then** `AC-*` (enforced by `check_spec.mjs`).
- Mark `security: relevant` for auth, input parsing, SQL, secrets, shell commands, or external calls (pure refactors preserving validation/errors stay `security: none`); include a security `AC-*` or constraint outside `Non-Goals`.
- Ask only **blocking** ambiguities (with default); record in `Decisions`. Non-interactive (`codex exec`, `-p`, CI): apply safest default, record in `Decisions`, proceed.
- If Node is available, run `node <skill>/scripts/check_spec.mjs <spec>` and fix any `[FAIL]` **before coding and again after closing**.

## 4. Implement

- **TDD (`medium`/`large` or `security: relevant`):** run the failing test before editing production code.
- Deliver small vertical slices mapped to `AC-*`.
- Read targeted line ranges instead of dumping whole files.
- Keep diffs strictly within scope; no unrelated refactors.
- Before `/compact` or pausing on `medium`/`large`, save `.sdd/handoff.md`.

## 5. Verify, Review & Close

- **Verify:** run targeted tests or checks for every `AC-*` (chain tests + `check_spec.mjs` + `review_diff.mjs` in one shell call when possible). On failure, fix and re-run (max 2 repair loops per blocker; if still blocked, set `status: partial`, record blocker + next step in `.sdd/handoff.md`, and report).
- **Review (`medium`/`large` or `security: relevant`):** ensure zero unapproved findings or warnings (see [review-security.md](./references/review-security.md)); if Node is available, run `node <skill>/scripts/review_diff.mjs` (static triage, not a full security sign-off). Approved false positives or intentional sensitive-file edits require a recorded reason (`.sdd/review-ignore.json` or inline `lean-sdd-ignore: <RULE> <reason>`).
- **Close:** update spec if scope shifted, check `[x]` verified `AC-*`, set `status: done` (clear `.sdd/handoff.md`) or `status: partial` (keep blockers in `.sdd/handoff.md`). **Must run `check_spec.mjs` (exit 0)** before closing `medium`/`large` if Node exists.
- **Learn (only when reusable signal emerged):** record or reinforce the narrowest-scoped lesson in `.sdd/learnings.md` and compact if over budget. At 3+ occurrences, propose promoting it into `.sdd/constitution.md`.

## Guardrails

- Never commit, push, deploy, or alter shared databases without approval.
- References: [ats.md](./references/ats.md) · [scripts.md](./references/scripts.md) · [workflow.md](./references/workflow.md) · [spec-template.md](./references/spec-template.md).
