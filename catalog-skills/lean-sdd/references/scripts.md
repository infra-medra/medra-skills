# Optional Helper Scripts (`Node >= 20`)

All scripts are zero-dependency ES modules located in `<skill>/scripts/`. Replace `<skill>` with this skill's directory. If Node is unavailable, apply the equivalent step manually and note it in the final summary.

## Constitution Init (`init_constitution.mjs`)

Detect whether `.sdd/constitution.md` exists; if missing (non-`micro` tasks), generate a concise starter (`<= 80` lines) from repository manifests with zero LLM tokens:

```bash
node <skill>/scripts/init_constitution.mjs
node <skill>/scripts/init_constitution.mjs --dry-run --json
```

Does not overwrite an existing constitution unless `--force` is passed.

## Model Selection (`select_model.mjs`)

Pick the cheapest **capable** model for the active phase and size (`auto` stays low priority except on `--tool kiro`; `--tool copilot` prioritizes `gpt-6.2-sol -> auto -> gpt-6-luna`):

```bash
node <skill>/scripts/select_model.mjs --tool <tool> --phase <phase> --size <size> --models "<comma-list>"
node <skill>/scripts/select_model.mjs --phase implement --size medium --escalate --models "<comma-list>"
node <skill>/scripts/select_model.mjs --tool kiro --phase implement --size medium --probe-cmd "kiro-cli chat --list-models --format json"
```

Supports `--models-json <file>`, `--pricing-file <json>`, `--no-auto`, and `--json`. Falls back to `mode: "inherit"` if no catalog is exposed.

## Spec Validation & Archiving (`check_spec.mjs`)

Checks required sections, `AC-*` checkboxes, `status: done` consistency, optional inline `ats:`/`readiness:` validation, `security: relevant` coverage, and operational doc-limit **warnings** (`small<=600T`, `medium<=900T`, `large<=1500T`):

```bash
node <skill>/scripts/check_spec.mjs .sdd/specs/<spec>.md
node <skill>/scripts/check_spec.mjs .sdd/specs/ --archive --dry-run
```

## Review & Security Scan (`review_diff.mjs`)

Zero-LLM static scan on `git diff` or explicit files. Defaults to `--fail-on all` (blocks `high`, `medium`, and unapproved `SENSITIVE-PATH` warnings):

```bash
node <skill>/scripts/review_diff.mjs
node <skill>/scripts/review_diff.mjs --files path/to/file.js
```

Approved exceptions (always audited, never disabled globally):
- Allowlist `.sdd/review-ignore.json`: `[{ "rule": "SEC-SHELL-TRUE", "file": "scripts/build.js", "reason": "static cmd" }]`
- Inline (same or previous line): `// lean-sdd-ignore: SEC-SHELL-TRUE static cmd`

## Learning Memory (`learn.mjs`)

Manages `.sdd/learnings.md` (`L-NNN [lesson|preference]`) with scoped recall and auto-compaction (`<= 15` active / `<= 1,000` est. tokens):

```bash
node <skill>/scripts/learn.mjs select --stage implement --paths "src/api/*" --max 5
node <skill>/scripts/learn.mjs add --type lesson --title "<t>" --statement "<s>" --evidence <spec> --paths "<globs>" --stages verify
node <skill>/scripts/learn.mjs bump L-001 --evidence <spec>
node <skill>/scripts/learn.mjs compact --dry-run
node <skill>/scripts/learn.mjs candidates
```

## Session Handoff (`handoff.mjs`)

Creates, prints, or clears a short `.sdd/handoff.md` snapshot before `/compact` or switching tools:

```bash
node <skill>/scripts/handoff.mjs write --spec .sdd/specs/<spec>.md --next "<step>" --verify-cmd "<cmd>" --blockers "<blocker>"
node <skill>/scripts/handoff.mjs show
node <skill>/scripts/handoff.mjs clear
```

## `.sdd/` Git Policy

- **Commit:** `.sdd/constitution.md`, `.sdd/learnings.md`, `.sdd/specs/`, `.sdd/archive/`, `.sdd/review-ignore.json`.
- **Ignore (`.gitignore`):** `.sdd/handoff.md` (ephemeral session snapshot).
