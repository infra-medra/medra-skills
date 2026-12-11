# medra-skills

A catalog of self-contained [Agent Skills](https://agentskills.io): each skill is a folder with a `SKILL.md`, its references and templates, and its own zero-dependency scripts. Nothing to install globally: copying the folder into an agent's skills directory is the whole installation.

| Skill | What it does | Status |
|---|---|---|
| [`medra-flow`](catalog-skills/medra-flow/SKILL.md) | The medra spec-driven workflow (propose → plan → tasks → apply → verify → archive) as a skill. Reads and writes the same `docs/` format as the [`@medra.dev/flow`](https://github.com/infra-medra/flow) CLI | 0.1.0 — engine and references ported; conformance with flow 2.2.0 |

## Install

```bash
npx @medra.dev/skills list
npx @medra.dev/skills install medra-flow --target claude              # .claude/skills/
npx @medra.dev/skills install medra-flow --target antigravity         # .agents/skills/
npx @medra.dev/skills install --target claude --global                # every skill, ~/.claude/skills/
```

The installer records what it wrote in `<skill>/.medra-skills.json`. A reinstall replaces those files, removes the ones a newer version no longer ships, and refuses to overwrite a file you edited unless you pass `--force`.

## medra-flow and @medra.dev/flow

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

```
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
MEDRA_FLOW_BIN=../harness/cli/bin/medra.js npm run test:conformance   # against the flow CLI
MEDRA_FLOW_BIN=../harness/cli/bin/medra.js npm run bench:context      # context benchmark → docs/benchmarks/
```

Rules every skill follows, enforced by the tests:

- `name` in the frontmatter equals the folder name; `description` is 20–1024 characters.
- Scripts import only `node:*` and files inside their own skill folder.
- `medra-flow/templates/` stays byte-identical to the flow version pinned in `docs/templates.lock.json`.
