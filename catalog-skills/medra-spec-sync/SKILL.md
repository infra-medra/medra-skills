---
name: medra-spec-sync
description: Living-spec drift detector and sync workflow for docs/specs/ — compares mapped **Paths:** against git history and working tree, audits scenario coverage and orphaned test citations, and helps bootstrap or reconcile specs in format 1. Run only when the user explicitly invokes it.
version: 0.8.0
disable-model-invocation: true
license: MIT
---

# medra-spec-sync

Keeps `docs/specs/<capability>/spec.md` honest as code evolves — detects reverse drift, audits scenario coverage and orphaned test citations, reconciles drifted specs, or bootstraps living specs for existing code in format 1 (compatible with `medra-flow` and `@medra.dev/flow`).

`<skill-dir>` holds this file (check `.agents/skills/`, `.claude/skills/`, `.github/skills/`, `.kiro/skills/`, `.cursor/skills/`, then global `~/.gemini/config/skills/`, `~/.claude/skills/`, `~/.copilot/skills/`, `~/.kiro/skills/`; never scan `/`). Run [scripts/drift.mjs](scripts/drift.mjs) with `node <skill-dir>/scripts/drift.mjs --json`.

## Critical rules

1. **Living specs describe what the code does today**, never planned or aspirational behavior.
2. **Respect retired IDs.** Never reuse an ID listed in `<!-- retired: ... -->`; start new requirements from `next_id`.
3. **Never hand-edit `.medra.yaml` or `docs/changes/archive/INDEX.md`.**
4. **Defer to active `medra-flow` changes.** When a capability has an active change in `docs/changes/`, do not edit its living spec directly — update the change's delta and archive through `medra-flow`.
5. **User approval before writing living specs.** Always present the mapped capabilities/diffs and wait for explicit approval before editing `docs/specs/`.
6. **Never commit, push or branch** without the user's explicit go.

## Modes

Run `node <skill-dir>/scripts/drift.mjs [--capability <cap>] [--check-coverage] --json` first:

| Trigger | Mode | Reference |
|---|---|---|
| check drift, audit specs, coverage, orphaned citations | drift-check | [drift-check.md](references/drift-check.md) |
| sync, update living specs from code changes | sync | [sync.md](references/sync.md) |
| bootstrap specs, map unmapped code to capabilities | bootstrap | [bootstrap.md](references/bootstrap.md) |
