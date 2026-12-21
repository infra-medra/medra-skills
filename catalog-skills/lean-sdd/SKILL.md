---
name: lean-sdd
description: >-
  Lean Spec-Driven Development (Lean SDD): minimal tokens, risk-proportional
  specs, dynamic model routing, and reusable memory. Use for non-trivial
  features, bugfixes, API changes, or refactors (e.g., "use lean-sdd",
  "write a spec", "plan before coding"). Skip specs for micro edits.
version: 0.6.1
license: MIT
---

# Lean SDD

Keep intent explicit, diffs minimal, and ceremony proportional to risk. Works without external tools; [scripts.md](./references/scripts.md) automates checks with Node >= 20.

## 1. Size the Task

- **Micro** (typo, config tweak, obvious 1-line fix; no refactor or contract constraints): skip specs. Edit, verify, report.
- **Small** (1-3 files, clear contract, no public API/schema/security change): use a **mini-spec** (`Goal`, `AC-*`, `Non-Goals`, <= 600 tokens). Skip handoff, security audit, and learning unless a real lesson surfaces.
- **Medium** (API/contract change, multi-file edge cases, or **any** `security: relevant` change even in 1 file): full spec (<= 900 tokens), clarify pass, and review/security check.
- **Large** (cross-module scope): split into sequential `small`/`medium` specs before coding.

*Optional routing:* when the runtime supports choosing models or effort, pick the cheapest **capable** model for the size/phase (escalate one tier after 2 failed attempts).

## 2. Recall (precedence: constitution > handoff > learnings)

Load only what exists and applies to the task:
- `.sdd/constitution.md` — durable repo rules.
- `.sdd/handoff.md` — resume snapshot (only when resuming or after `/compact`).
- `.sdd/learnings.md` — only active lessons matching the current files/stage (capped at 5).

## 3. Specify & Clarify

Write `.sdd/specs/<NNN>-<slug>.md` (<= 200 lines) with this frontmatter:
```yaml
---
id: 001-short-slug
title: Concise title
status: draft # draft | clarified | implementing | done | partial
size: small   # small | medium | large
security: none # none | relevant
---
```
- **Mini-spec (`small`):** exact headings `## Goal`, `## Acceptance Criteria` (`- [ ] **AC-1:** ...`, 1 line each), and `## Non-Goals` (add `## Decisions` only if clarified).
- **Full spec (`medium`/`large`):** add exact headings `## Edge Cases & Constraints`, `## Decisions`, and `## Verification` (concise; no duplicate `AC-*` items or boilerplate).
- Mark `security: relevant` for auth, input parsing, SQL, secrets, shell commands, or external calls (pure refactors preserving validation/errors stay `security: none`); include a security `AC-*` or constraint outside `Non-Goals`.
- Before coding, ask only **blocking** ambiguities (with a recommended default) and record resolved choices in `Decisions`. When running without user reply (e.g., `codex exec`, `-p`, or CI), choose the safest recommended default, record it in `Decisions`, and proceed.
- If Node is available, run `node <skill>/scripts/check_spec.mjs <spec>` and fix any `[FAIL]` **before coding and again after closing**.

## 4. Implement

- Deliver small vertical slices mapped directly to `AC-*`.
- Read targeted line ranges instead of dumping whole files.
- Keep diffs strictly within scope; no unrelated refactors.
- Before `/compact` or pausing mid-task on `medium`/`large` work, save a short snapshot in `.sdd/handoff.md`.

## 5. Verify, Review & Close

- **Verify:** run targeted tests or checks for every `AC-*` (chain tests + `check_spec.mjs` + `review_diff.mjs` in one shell call when possible). On failure, fix and re-run (max 2 repair loops per blocker; if still blocked, set `status: partial`, record blocker + next step in `.sdd/handoff.md`, and report).
- **Review (`medium`/`large` or `security: relevant`):** ensure zero unapproved findings or warnings (see [review-security.md](./references/review-security.md)); if Node is available, run `node <skill>/scripts/review_diff.mjs` (static triage, not a full security sign-off). Approved false positives or intentional sensitive-file edits require a recorded reason (`.sdd/review-ignore.json` or inline `lean-sdd-ignore: <RULE> <reason>`).
- **Close:** before replying, update the spec if scope shifted, check `[x]` on verified `AC-*`, set `status: done` (clear `.sdd/handoff.md` and optionally archive to `.sdd/archive/`) or `status: partial` (keep `.sdd/handoff.md` with blockers and next step).
- **Learn (only when reusable signal emerged):** record or reinforce the narrowest-scoped lesson in `.sdd/learnings.md` and compact if over budget. At 3+ occurrences, propose promoting it into `.sdd/constitution.md`.

## Guardrails

- Never commit, push, deploy, or alter shared databases without explicit user approval.
- References on demand: [scripts.md](./references/scripts.md) · [workflow.md](./references/workflow.md) · [spec-template.md](./references/spec-template.md) · [constitution-template.md](./references/constitution-template.md).
