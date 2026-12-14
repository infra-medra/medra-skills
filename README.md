# medra-skills

A catalog of self-contained [Agent Skills](https://agentskills.io): each skill is a folder with a `SKILL.md`, its references and templates, and its own zero-dependency scripts. No global CLI or runtime dependencies required: copying a skill folder into your agent's skills directory is the whole installation.

| Skill | What it does | Status |
|---|---|---|
| [`medra-flow`](catalog-skills/medra-flow/SKILL.md) | Spec-driven workflow (`init → propose → plan* → tasks* → apply → verify → archive`) as a self-contained skill. Reads and writes the same `docs/` format as the [`@medra.dev/flow`](https://github.com/infra-medra/flow) CLI | Standalone engine; conformance with flow 2.2.0 |
| [`medra-review`](catalog-skills/medra-review/SKILL.md) | Adversarial, proof-backed code and PR review (`diff-pack.mjs` + clean-context reviewer checklist + throwaway probe discipline) | Standalone skill |
| [`medra-security`](catalog-skills/medra-security/SKILL.md) | Standalone Sentinel security workflow (`surface.mjs` + STRIDE threat modeling + proof-backed security audit without echoing secrets) | Standalone skill |
| [`medra-spec-sync`](catalog-skills/medra-spec-sync/SKILL.md) | Living-spec reverse drift detection, scenario coverage audit (`drift.mjs`), spec reconciliation and bootstrap in format 1 | Standalone skill |

## Why `medra-flow`?

`medra-flow` brings structured **Spec-Driven Development (SDD)** directly into frontier coding agents (Claude Code, Antigravity, Codex, Cursor, GitHub Copilot, Kiro, and any `agentskills.io`-compatible runtime) with **Node ≥ 20** and zero external runtime dependencies:

- **Spec-first with living docs:** every change starts from `proposal.md` + delta specs (`ADDED` / `MODIFIED` / `REMOVED` with Given/When/Then scenarios) and merges into `docs/specs/` on `archive`, building project memory in `docs/learnings.md` and `docs/constitution.md`.
- **Adaptive track (`fast` vs `full`):** small fixes use the `fast` track (**2 human gates**: `proposal` + `verify`); architectural, schema, API, or security-relevant changes use `full` (**3 human gates**: `proposal` → combined `plan + tasks` → `verify`).
- **Honest TDD & test-tamper protection:** `medra task done --run` executes the test command itself and SHA-256-locks tests at red. Weakening or deleting a locked test is refused unless the user explicitly authorizes it.
- **Independent verification:** a clean-context reviewer sub-agent (plus a security auditor when `**Security:** relevant`) checks the diff against deltas, plan, and constitution before the `verify` gate.
- **Compaction-safe & guardrail-enforced:** approvals are recorded verbatim in `.medra.yaml`, mid-build state lives in `handoff.md`, and the agent never commits, pushes, or publishes without your explicit go.

## Install

### Global install (recommended)

Install once into your user profile so every skill (or a single skill) is available across all projects:

```bash
npx @medra.dev/skills list
npx @medra.dev/skills install --target claude --global                   # ~/.claude/skills/ (all skills)
npx @medra.dev/skills install --target antigravity --global              # ~/.gemini/config/skills/
npx @medra.dev/skills install --target copilot --global                  # ~/.copilot/skills/
npx @medra.dev/skills install --target kiro --global                     # ~/.kiro/skills/
npx @medra.dev/skills install --target cursor --global                   # ~/.cursor/skills/
npx @medra.dev/skills install --target codex --global                    # ~/.codex/skills/
npx @medra.dev/skills install --target agents --global                   # ~/.agents/skills/

# Install a single skill globally
npx @medra.dev/skills install medra-flow --target claude --global
```

Manage global installs:

```bash
npx @medra.dev/skills status --global                                   # check installed versions & local edits
npx @medra.dev/skills doctor --global                                   # verify Node ≥ 20 and file integrity
npx @medra.dev/skills uninstall medra-flow --target copilot --global    # remove cleanly (protects edited files)
```

### Project-local & custom installs

Omit `--global` to install into the current repository (`--dir <project>` optional), or pass `--dest <dir>` for a custom path:

```bash
npx @medra.dev/skills install medra-flow --target claude                 # .claude/skills/
npx @medra.dev/skills install medra-flow --target copilot                # .github/skills/
npx @medra.dev/skills install medra-review --dest ./my-skills            # custom directory
npx @medra.dev/skills status                                             # inspect project-local installs
```

### Supported targets

| Target | Global (`--global`, recommended) | Project-local |
|---|---|---|
| `claude` | `~/.claude/skills/` | `.claude/skills/` |
| `antigravity` | `~/.gemini/config/skills/` | `.agents/skills/` |
| `copilot` | `~/.copilot/skills/` | `.github/skills/` |
| `kiro` | `~/.kiro/skills/` | `.kiro/skills/` |
| `cursor` | `~/.cursor/skills/` | `.cursor/skills/` |
| `codex` | `~/.codex/skills/` | `.agents/skills/` |
| `agents` | `~/.agents/skills/` | `.agents/skills/` |

The installer records what it wrote in `<skill>/.medra-skills.json`. Reinstall and uninstall replace or remove only tracked files, and refuse to overwrite or delete files you edited unless you pass `--force`.

## Technology skills (experimental)

Besides its own skills, `medra-skills` can find, validate and install **technology skills** from external sources — .NET, Azure, React, Spring Boot, PostgreSQL, Docker and more, from vendor and community repositories — into Claude Code, Kiro, Antigravity, GitHub Copilot and Cursor. None of this is needed to use the medra skills above.

- **Vetted and pinned:** every skill comes from a registered source at a pinned commit, is checked by own rules and by [Snyk Agent Scan](https://github.com/snyk/agent-scan), and is gated by a policy (`standard` / `strict` / `custom`) that blocks when the scanner is missing or fails.
- **No contradicting rules:** a skill is refused when its instructions contradict your project's `AGENTS.md`, the target agents' own instruction files (`CLAUDE.md`, `.claude/rules/`, `.cursor/rules/*.mdc`, `.kiro/steering/`, `GEMINI.md`, `.agents/rules/`, `.github/copilot-instructions.md`, …) or a skill they already load — e.g. a skill that commits "with no confirmation needed" next to `medra-flow`'s "never commit". The refusal quotes both sentences; `--resolve-agents-md` / `--resolve-rule-files` remove the conflicting project sentence (with backup), personal files are never edited.
- **Safe installs:** a plan you confirm with `--yes`, all-or-nothing with rollback, a lockfile (`.medra-skills/skills.lock.json`) that reproduces installs exactly, and folders you did not install through it are never touched.
- **Stack-aware:** `stack detect` finds the project's technologies with evidence, `stack recommend` lists vetted skills (and says when there is none), `profile` reuses compositions such as `enterprise-dotnet`.

```bash
npx @medra.dev/skills stack detect                            # what this project uses (read-only)
npx @medra.dev/skills stack recommend                         # vetted skills for it
npx @medra.dev/skills tech add aspnetcore --agent claude      # show the plan (security, rule conflicts, targets)
npx @medra.dev/skills tech add aspnetcore --agent claude --yes
npx @medra.dev/skills tech rules --project-rules              # rules the conflict check sees in your instruction files
```

Requires `git` for remote sources and, for the default policy, Snyk Agent Scan with `SNYK_TOKEN` (see the guide).

Guide: [docs/technology-skills/USER-GUIDE.md](docs/technology-skills/USER-GUIDE.md). Design, security and agent compatibility: [docs/technology-skills/](docs/technology-skills/ARCHITECTURE.md).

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
bin/medra-skills.js     installer (list, install, uninstall, status, doctor; tech/stack/profile → lib/tech)
lib/tech/               technology skills manager (registry, security, install engine, adapters, stack)
catalog/                its data: sources, technologies, stack rules, profiles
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

- `name` in the frontmatter equals the folder name; `description` is 20–1024 characters; `version` matches `package.json`.
- `SKILL.md` stays under 5 KB.
- Scripts import only `node:*` and files inside their own skill folder.
- `medra-flow/templates/` stays byte-identical to the flow version pinned in `docs/templates.lock.json`.
