# Sentinel — Standalone Security Audit

Read [lens.md](lens.md) first. Audit an existing codebase, branch diff or PR using deterministic surface discovery and installed read-only scanners.

Start each phase with `# Security | {Intake | Surface | Analysis | Report | Response}`.

## 1. Surface

- Run `surface.mjs [--base <ref>] --json`. When `--base` is given, inspect `git diff --stat <base>` and the diff of `changed_sensitive_paths` first, opening surrounding files only when needed to trace callers or boundary enforcement.
- Record `available_scanners`, `manifests` and `secret_files` (never read secret file values; verify `.gitignore` coverage if `.env`/key files are present).

## 2. Analysis

- Apply the 8-class lens in [lens.md](lens.md) across added/modified entry points, trust boundaries, input parsing, authn/authz paths, crypto/secrets handling and dependency changes.
- Run only already-installed read-only scanners reported in `available_scanners` (e.g. `npm audit --json`, `semgrep`, `gitleaks`, `osv-scanner`) if appropriate and record exact command, version and exit code. Never install tools or run destructive commands.
- For each finding in an ASVS area, run `ref.mjs find <topic>` and cite the ids it returns (`ASVS 5.0.0 V7.2.1`, `Top 10:2025 A07`, the cheat sheet link), as [lens.md](lens.md) says.
- Verify any dependency advisories against lockfile versions and authoritative sources (`NVD`, `GHSA`, `KEV`), counting failed lookups in `unverified_sources`.
- Note everything not inspected (unreached paths, missing dynamic context) under `## Limitations`.

## 3. Verdict & Report

Fill [templates/audit-report.md](../templates/audit-report.md) with `S-NN` finding IDs:
- **`fail`**: any open `critical` finding, or any open `high` finding with `Origin: confirmed` or `Confidence: high`.
- **`pass-with-findings`**: other open findings (`medium`, `low`, `info`, or `low`-confidence hypothesis).
- **`pass`**: zero open findings (never claim the codebase "is secure" — state only what was checked and what was found).
