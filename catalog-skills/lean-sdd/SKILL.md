---
name: lean-sdd
description: >-
  Lean Spec-Driven Development (Lean SDD): minimal tokens, risk-proportional
  specs, and reusable memory. Use for non-trivial
  features, bugfixes, API changes, or refactors (e.g., "use lean-sdd",
  "write a spec", "plan before coding"). Skip specs for micro edits.
version: 0.9.0
license: MIT
---

# Lean SDD

Keep intent explicit, diffs minimal, and ceremony proportional to risk. Helper scripts need Node >= 20 (`<skill>` = this file's folder; flags in [scripts.md](./references/scripts.md)); without Node, do the step by hand and say so.

## 1. Size & Readiness

Score 6 dimensions `0|1|2` by intrinsic complexity, never file count: `0` local and obvious, `1` in between, `2` when:
`S`cope: independent outcomes · `C`oupling: public API, DB, queue, external system · comple`X`ity: concurrency, migration, new algorithm · `A`mbiguity: open blocking decision · `V`erification: needs integration/E2E · `R`isk: data loss, breaking change, security.

- **Micro:** all `0`. Skip specs; edit, verify, report.
- **Small:** sum `1-3`, no `2` (except resolved `A`), never `security: relevant`. Mini-spec.
- **Medium:** sum `4-7`, any other `2`, or `security: relevant`. Full spec, TDD, review.
- **Large:** sum `8-12`, `S=2`, or breaking `R=2`. Split into `small`/`medium` specs before coding.

Borderline score or readiness: [ats.md](./references/ats.md). On unmapped deps, emergent scope/risk, or 2 failed loops, stop and re-size.

## 2. Recall

Precedence: user and project instructions (`CLAUDE.md`, `AGENTS.md`) > constitution > handoff > learnings. Load only what exists:
- `.sdd/constitution.md`: if missing (non-`micro`), run `init_constitution.mjs`; it records detected facts only. Add a rule only after the user approves it.
- `.sdd/handoff.md`: only when resuming or after `/compact`.
- `.sdd/learnings.md`: never read it whole; run `learn.mjs select --stage <stage> --paths "<files you will touch>"`.

## 3. Specify & Clarify

Write `.sdd/specs/<NNN>-<slug>.md` (<= 200 lines) with this frontmatter:
```yaml
---
id: 001-short-slug
title: Concise title
status: draft # draft | clarified | implementing | done | partial
size: small   # small | medium | large (from ATS; security: relevant = medium or large)
ats: S1 C0 X0 A0 V0 R0 | short rationale
readiness: ready # ready | needs-clarification | needs-split
security: none # none | relevant
---
```
- **Mini-spec (`small`):** `## Goal`, `## Acceptance Criteria` (`- [ ] **AC-1:** ...`, 1 line each), `## Non-Goals` (`## Decisions` if clarified).
- **Full spec (`medium`/`large`, [template](./references/spec-template.md)):** add `## Edge Cases & Constraints`, `## Decisions`, `## Verification` (1 line each). Every `AC-*` is a 1-line **Given/When/Then**.
- Mark `security: relevant` for auth, input parsing, SQL, secrets, shell commands, external calls, or exporting data another program interprets (CSV, HTML) (pure refactors preserving validation/errors stay `security: none`); include a security `AC-*` or constraint outside `Non-Goals`.
- Ask only **blocking** ambiguities (with default); record in `Decisions`. Non-interactive (`codex exec`, `-p`, CI): apply safest default, record in `Decisions`, proceed.
- Run `node <skill>/scripts/check_spec.mjs <spec>` and fix any `[FAIL]` **before coding and again after closing**.
- **STOP (interactive `medium`/`large`):** after `[OK]`, show goal, `AC-*`, and decisions in 3 lines and end your turn. No tests or code until the user's OK.

## 4. Implement

- **TDD (`medium`/`large` or `security: relevant`):** run the failing test before editing production code.
- Deliver small slices mapped to `AC-*`.
- Read targeted line ranges instead of dumping whole files.
- Keep diffs within scope; no unrelated refactors.
- Before `/compact` or pausing on `medium`/`large`, save `.sdd/handoff.md`.

## 5. Verify, Review & Close

- **Verify:** run targeted tests or checks for every `AC-*`. On failure, fix and re-run (max 2 repair loops per blocker; if still blocked, set `status: partial`, record blocker + next step in `.sdd/handoff.md`, and report).
- **Review (`medium`/`large` or `security: relevant`):** follow [review-security.md](./references/review-security.md) and run `node <skill>/scripts/review_diff.mjs` (add `--base <branch>` if the change has commits). It is static triage: `[OK]` is not a security sign-off and `[EMPTY]` means nothing was checked. Exceptions need a recorded reason (`.sdd/review-ignore.json` or inline `lean-sdd-ignore: <RULE> <reason>`).
- **Close:** update spec if scope shifted, check `[x]` verified `AC-*`, set `status: done` (clear `.sdd/handoff.md`) or `status: partial` (keep blockers in `.sdd/handoff.md`).
- **Learn (only when reusable signal emerged):** record or reinforce the narrowest-scoped lesson in `.sdd/learnings.md` and compact if over budget. At 3+ occurrences, propose promoting it into `.sdd/constitution.md`.

## Guardrails

Never commit, push, deploy, or alter shared databases without approval.
