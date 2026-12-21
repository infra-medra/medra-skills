---
id: 000-short-slug
title: Concise feature or change title
status: draft # draft | clarified | implementing | done | partial
size: small # small | medium | large (derived from ATS, never from file count/tokens)
ats: S1 C0 X0 A0 V0 R0 | short evidence rationale
readiness: ready # ready | needs-clarification | needs-split
security: none # none | relevant
budget_lines: 200 # operational doc warning limit only
budget_tokens: 600 # operational doc warning limit (small=600, medium=900, large=1500)
created: YYYY-MM-DD
---

# <Title>

## Goal

One or two sentences explaining the user/business problem and desired outcome.

## Acceptance Criteria

- [ ] **AC-1:** Given <context>, when <action>, then <observable result>.
- [ ] **AC-2:** Given <context>, when <action>, then <observable result>.

## Edge Cases & Constraints

- Empty/missing input: <expected behavior>
- Error/failure path: <expected behavior>
- Compatibility / security / performance limit: <if any>

## Non-Goals

- Explicitly out of scope for this change.

## Decisions

- `D-1`: <resolved question or assumption>.

## Verification

- Command(s) or manual check(s) mapped to `AC-*`.

## Notes / Follow-ups

- Optional post-implementation notes or deferred items.
