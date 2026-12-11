# medra-skills

A catalog of self-contained [Agent Skills](https://agentskills.io): each skill is a folder with a `SKILL.md`, its references and templates, and its own zero-dependency scripts. Nothing to install globally: copying the folder into an agent's skills directory is the whole installation.

| Skill | What it does | Status |
|---|---|---|
| [`medra-flow`](catalog-skills/medra-flow/SKILL.md) | Spec-driven workflow (`init → propose → plan* → tasks* → apply → verify → archive`) as a self-contained skill. Reads and writes the same `docs/` format as the [`@medra.dev/flow`](https://github.com/infra-medra/flow) CLI | 0.1.0 — standalone engine; conformance with flow 2.2.0 |

## Why `medra-flow`?

`medra-flow` brings structured **Spec-Driven Development (SDD)** directly into frontier coding agents (Claude Code, Antigravity, Codex, Cursor, and any `agentskills.io`-compatible runtime) with **Node ≥ 20** and zero external runtime dependencies:

- **Spec-first with living docs:** every change starts from `proposal.md` + delta specs (`ADDED` / `MODIFIED` / `REMOVED` with Given/When/Then scenarios) and merges into `docs/specs/` on `archive`, building project memory in `docs/learnings.md` and `docs/constitution.md`.
- **Adaptive track (`fast` vs `full`):** small fixes use the `fast` track (**2 human gates**: `proposal` + `verify`); architectural, schema, API, or security-relevant changes use `full` (**3 human gates**: `proposal` → combined `plan + tasks` → `verify`).
- **Honest TDD & test-tamper protection:** `medra task done --run` executes the test command itself and SHA-256-locks tests at red. Weakening or deleting a locked test is refused unless the user explicitly authorizes it.
- **Independent verification:** a clean-context reviewer sub-agent (plus a security auditor when `**Security:** relevant`) checks the diff against deltas, plan, and constitution before the `verify` gate.
- **Compaction-safe & guardrail-enforced:** approvals are recorded verbatim in `.medra.yaml`, mid-build state lives in `handoff.md`, and the agent never commits, pushes, or publishes without your explicit go.

## Install

```bash
npx @medra.dev/skills list
npx @medra.dev/skills install medra-flow --target claude              # .claude/skills/
npx @medra.dev/skills install medra-flow --target antigravity         # .agents/skills/ (Antigravity, Codex, Cursor, etc.)
npx @medra.dev/skills install --target claude --global                # every skill, ~/.claude/skills/
```

The installer records what it wrote in `<skill>/.medra-skills.json`. A reinstall replaces those files, removes the ones a newer version no longer ships, and refuses to overwrite a file you edited unless you pass `--force`.

## Using `medra-flow`

Invoke the skill explicitly in your agent chat:

1. **Initialize a project (once):**
   ```text
   /medra-flow init
   ```
   Scaffolds `docs/`, `docs/config-flow.yaml`, `docs/constitution.md`, and optionally bootstraps living specs from existing code.

2. **Start a change from an intent:**
   ```text
   /medra-flow add rate limiting to the login endpoint
   ```
   Classifies the track (`fast` or `full`), sweeps for implicit requirements, clarifies open questions, and stops at the `proposal` gate.

3. **Run continuously or phase by phase:**
   ```text
   /medra-flow run it
   ```
   Advances phase after phase (`plan` + `tasks` → `apply` → `verify` → `archive`), stopping at every human gate for your explicit approval. You can also invoke any phase directly (`/medra-flow plan`, `/medra-flow apply`, `/medra-flow verify`, `/medra-flow archive`, `/medra-flow review`, `/medra-flow resume`).

## `medra-flow` and `@medra.dev/flow`

Both run the same workflow on the same documents; they differ in how they are packaged:

| | `@medra.dev/flow` | `medra-flow` skill |
|---|---|---|
| Engine | Global Node CLI (`medra`) | `scripts/medra.mjs` inside the skill, same verbs and exit codes |
| Commands | `/medra:propose`, `/medra:apply`, … (plugin) | `/medra-flow` with the phase |
| Orchestration | `medra step` compiler, batches, model routing | The `SKILL.md` router; the agent decides |
| Enforcement | CLI + Claude Code hooks | Engine checks only |
| Documents | `docs/` format 1 | `docs/` format 1 — the same |

A change can move between them at any point — at a gate or half way through apply — because both read and write the same state. See [docs/compatibility.md](docs/compatibility.md) for the contract and how it is tested.

## Layout

```text
catalog-skills/<name>/  one folder per skill — everything an install copies (not skills/, so agents
                        working on this repo never load the published skills as their own)
  SKILL.md              frontmatter: name (= folder), description, version
  references/           loaded on demand by SKILL.md
  templates/            documents the skill fills
  scripts/              zero-dependency Node ≥ 20; may import only node:* and files in the skill
bin/medra-skills.js     installer
docs/                   contracts for maintainers (not shipped inside a skill)
test/                   node:test suite
```

## Develop

```bash
npm test
npm run build:parsers
node scripts/sync-version.mjs --check
```

Rules every skill follows, enforced by the tests:

- `name` in the frontmatter equals the folder name; `description` is 20–1024 characters.
- Scripts import only `node:*` and files inside their own skill folder.
- `medra-flow/templates/` stays byte-identical to the flow version pinned in `docs/templates.lock.json`.
