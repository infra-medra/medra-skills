# Bootstrap — map and scaffold living specs

Use when a repository has no `docs/specs/` yet or has unmapped modules (`unmapped_files` from `drift.mjs`) that need living specs grounded in existing code.

## 1. Map Capabilities First

Inspect entry points (CLI binaries, routes, public module exports, jobs) and `unmapped_files`. Propose a capability map and ask the user to confirm before writing files:
- Capability folder name (`kebab-case`, 2–40 chars).
- Unique `ID prefix` (2–10 uppercase alphanumeric chars, e.g. `AUTH`, `LEDG`).
- `**Paths:**` globs covering the source files of that capability.
- One-sentence `## Purpose`.

## 2. Draft from Observed Behavior

For each confirmed capability, read its mapped implementation and tests, then write `docs/specs/<capability>/spec.md` in format 1:

```markdown
# <Capability Title>

**Capability:** `<capability>`
**ID prefix:** `<PREFIX>`
**Paths:** `<glob1>`, `<glob2>`

## Purpose

<One paragraph stating what this capability does today.>

## Requirements

### REQ <PREFIX>-001: <Short title>

The system SHALL <observed behavior today>.

#### Scenario <PREFIX>-001.S1: <Short title>

- **Given** <precondition>
- **When** <action>
- **Then** <observed outcome>
```

Describe what the code actually does today — not desired fixes. Mark genuine ambiguities `[NEEDS CLARIFICATION: <question>]`.

## 3. Validate & Gate

Resolve any `[NEEDS CLARIFICATION]` markers with the user, run `medra validate --project specs --json` if `medra-flow` is installed, run `node <skill-dir>/scripts/drift.mjs --check-coverage --json` to verify path mappings, and present the specs for explicit user approval. Never commit or push.
