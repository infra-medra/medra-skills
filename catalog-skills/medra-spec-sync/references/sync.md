# Sync — reconcile living specs

Reconcile `docs/specs/<capability>/spec.md` with observed code behavior in `@medra.dev/flow` format 1.

## 1. Preconditions

- Confirm the capability has **no active change** in `active_changes` from `drift.mjs`. If an active change exists, stop and update that change's delta in `medra-flow` instead.
- Read the existing `docs/specs/<capability>/spec.md` and the drifted source files on disk.

## 2. Format 1 Rules

- Keep the header (`# <Title>`, `**Capability:** \`<cap>\``, `**ID prefix:** \`<PREFIX>\``, `**Paths:** \`<glob>\`, ...`, `## Purpose`, `## Requirements`).
- **Retired IDs:** read `<!-- retired: ... -->` (and `retired` / `next_id` from `drift.mjs`). Never reuse a retired requirement or scenario ID. When removing a requirement or scenario from the living spec, append its ID to `<!-- retired: ... -->`.
- **New requirements:** start numbering from `next_id` upward. Each uses `### REQ <PREFIX>-<NNN>: <Title>`, a `SHALL` statement describing **current implemented behavior**, and `#### Scenario <REQ>.S<n>: <Title>` with `- **Given**` / `- **When**` / `- **Then**`.
- **Modified requirements:** update the statement and scenarios to match the actual implementation, adding any dropped scenario IDs to `<!-- retired: ... -->`.

## 3. Validate & Gate

- If `medra-flow` is available (`medra validate --project specs --json`), run it and fix every `error`. Also re-run `node <skill-dir>/scripts/drift.mjs --check-coverage --json` to confirm no orphaned citations remain.
- Show the exact proposed diff of `docs/specs/<capability>/spec.md` to the user and write/finalize only with their explicit approval. Never touch `.medra.yaml` or `INDEX.md`, and never commit or push.
