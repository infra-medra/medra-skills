# Optional Helper Scripts (`Node >= 20`)

All scripts are zero-dependency ES modules located in `<skill>/scripts/`. Replace `<skill>` with this skill's directory. If Node is unavailable, apply the equivalent step manually and note it in the final summary.

## Constitution Init (`init_constitution.mjs`)

If `.sdd/constitution.md` is missing, write one from repository manifests: stack, detected (not run) commands, folders, and links to the project's instruction files ([format](./constitution-template.md)). It never invents rules:

```bash
node <skill>/scripts/init_constitution.mjs
node <skill>/scripts/init_constitution.mjs --dry-run --json
```

Does not overwrite an existing constitution unless `--force` is passed. If `CLAUDE.md`/`AGENTS.md` names another command, use that one and correct the line.

## Spec Validation & Archiving (`check_spec.mjs`)

Checks required sections, `AC-*` checkboxes, `status: done` consistency, unfilled template placeholders, `ats:`/`readiness:` consistency, Given/When/Then in every `AC-*` of full specs, `security: relevant` coverage (requires `medium`+), and operational doc-limit **warnings** (`small<=600T`, `medium<=900T`, `large<=1500T`):

```bash
node <skill>/scripts/check_spec.mjs .sdd/specs/<spec>.md
node <skill>/scripts/check_spec.mjs .sdd/specs/ --archive --dry-run
```

## Review & Security Scan (`review_diff.mjs`)

Zero-LLM static scan of the whole repository's working-tree changes (from any subfolder), of everything since `--base`, or of explicit files. Defaults to `--fail-on all` (blocks `high`, `medium`, and unapproved `SENSITIVE-PATH` warnings). Exit `0` clean, `1` findings, `2` error or `[EMPTY]` (nothing scanned):

```bash
node <skill>/scripts/review_diff.mjs
node <skill>/scripts/review_diff.mjs --base main   # commits since main + working tree
node <skill>/scripts/review_diff.mjs --files path/to/file.js
```

Approved exceptions (always audited, never disabled globally):
- Allowlist `.sdd/review-ignore.json`: `[{ "rule": "SEC-SHELL-TRUE", "file": "scripts/build.js", "reason": "static cmd" }]`
- Inline (same or previous line): `// lean-sdd-ignore: SEC-SHELL-TRUE static cmd`

## Learning Memory (`learn.mjs`)

Manages `.sdd/learnings.md` (`L-NNN [lesson|preference]`) with scoped recall and auto-compaction (`<= 15` active / `<= 1,000` est. tokens). Retired entries move to `.sdd/learnings-archive.md`, which no step reads:

```bash
node <skill>/scripts/learn.mjs select --stage implement --paths "src/api/users.js,src/api/auth.js" --max 5
node <skill>/scripts/learn.mjs add --type lesson --title "<t>" --statement "<s>" --evidence <spec> --paths "<globs>" --stages verify
node <skill>/scripts/learn.mjs bump L-001 --evidence <spec>
node <skill>/scripts/learn.mjs compact --dry-run
node <skill>/scripts/learn.mjs candidates
```

- `select --paths` takes files, folders (`src/api/`), or globs; it returns lessons whose scope can touch any of them.
- Record only reusable signal: recurring bugs, surprising constraints, user corrections. Skip one-off details and rules already in the constitution or project instructions.
- Scope each lesson with `--paths`/`--stages`, so unrelated tasks never load it.
- At `>= 3` occurrences (`candidates`), propose moving it into the constitution; run `promote` only after the user approves.

## Session Handoff (`handoff.mjs`)

Creates, prints, or clears a short `.sdd/handoff.md` snapshot before `/compact` or switching tools:

```bash
node <skill>/scripts/handoff.mjs write --spec .sdd/specs/<spec>.md --next "<step>" --verify-cmd "<cmd>" --blockers "<blocker>"
node <skill>/scripts/handoff.mjs show
node <skill>/scripts/handoff.mjs clear
```

## `.sdd/` Git Policy

- **Commit:** `.sdd/constitution.md`, `.sdd/learnings.md`, `.sdd/learnings-archive.md`, `.sdd/specs/`, `.sdd/archive/`, `.sdd/review-ignore.json`.
- **Ignore (`.gitignore`):** `.sdd/handoff.md` (ephemeral session snapshot).
