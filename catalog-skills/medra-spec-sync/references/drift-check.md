# Drift Check — read-only audit

Run `node <skill-dir>/scripts/drift.mjs [--capability <cap>] --check-coverage --json` and classify every finding before recommending edits.

## 1. Inspect Capabilities & Drift

For each capability in `capabilities`:
- **Active change (`active_changes` non-empty):** report the drift alongside the active `medra-flow` change name; advise updating that change's delta rather than touching `docs/specs/` directly.
- **No `**Paths:**` configured:** note that reverse drift cannot be detected automatically until paths are mapped.
- **`drifted: true`:** inspect `git diff <spec_commit> -- <drifted_files>` (and untracked files). Classify each difference:
  - **Intentional evolution:** code changed deliberately without updating `docs/specs/` → candidate for [sync.md](sync.md).
  - **Regression / bug:** code diverged from an intended requirement → fix code rather than weakening the spec.

## 2. Inspect Unmapped Code & Coverage

- **`unmapped_files`:** highlight source modules not covered by any capability's `**Paths:**` — candidates to assign to an existing capability or bootstrap as a new one ([bootstrap.md](bootstrap.md)).
- **`coverage.uncovered`:** living scenarios with no test citing `PREFIX-NNN.Sn`.
- **`coverage.orphaned_citations`:** test citations referencing a `retired` or `missing` scenario ID — update the test citation or restore missing spec tracking.

## 3. Report

Summarize cleanly by capability: drifted files with classification, unmapped source files, coverage counts, and orphaned citations. Ask the user whether to proceed with [sync.md](sync.md) or [bootstrap.md](bootstrap.md).
