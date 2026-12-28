# Lean Review & Security Checklist (On-Demand)

Load **only** when `size: medium|large` or `security: relevant`.

## 1. Quick Review

- Every `AC-*` has direct passing test or command evidence. `review_diff.mjs` flags deleted test files and new skips; check weakened assertions yourself.
- Diff touches only files required by the spec (no unrelated refactors or dead code).
- Empty, missing, and error paths match `## Edge Cases & Constraints`.
- No accidental changes to secrets, lockfiles, CI, or config outside scope.

## 2. Security Pass (when `security: relevant`)

Run `node <skill>/scripts/review_diff.mjs` first. It matches single lines, so multi-line queries and data flow are yours to verify:

- **Input validation:** untrusted input bounded and validated at entry boundaries.
- **Auth / authz:** protected actions verify identity and resource ownership.
- **Injection safety:** parameterized queries, safe parsers, no unescaped shell/HTML interpolation; exported text cannot become a formula, markup, or an extra record.
- **Data exposure:** no secrets, tokens, or stack traces leaked in logs, errors, or responses.
- **Proof:** high/critical findings require concrete evidence (file:line, diff, or test output).

## 3. Exceptions

A `review_diff.mjs` finding may be ignored only with a recorded reason: `.sdd/review-ignore.json` or inline `lean-sdd-ignore: <RULE> <reason>`.
