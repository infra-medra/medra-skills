# medra-skills

A catalog of self-contained [Agent Skills](https://agentskills.io): each skill is a folder with a `SKILL.md`, its references and templates, and its own zero-dependency scripts. No global CLI or runtime dependencies required: copying a skill folder into your agent's skills directory is the whole installation.

| Skill | What it does | Status |
|---|---|---|
| [`lean-sdd`](catalog-skills/lean-sdd/SKILL.md) | Ultra-lean Spec-Driven Development (`SKILL.md` under 5 KB, skips specs on micro edits, asks for your OK on `medium`/`large` specs, `.sdd/` artifacts, scoped memory, static triage `review_diff.mjs`) | Standalone skill |
| [`medra-flow`](catalog-skills/medra-flow/SKILL.md) | Spec-driven workflow (`init → propose → plan* → tasks* → apply → verify → archive`) as a self-contained skill. Reads and writes the same `docs/` format as the [`@medra.dev/flow`](https://github.com/infra-medra/flow) CLI | Standalone engine; conformance with flow 2.2.0 |
| [`medra-review`](catalog-skills/medra-review/SKILL.md) | Adversarial, proof-backed code and PR review (`diff-pack.mjs` + clean-context reviewer checklist + throwaway probe discipline) | Standalone skill |
| [`medra-security`](catalog-skills/medra-security/SKILL.md) | Standalone Sentinel security workflow (`surface.mjs` + STRIDE threat modeling + proof-backed security audit without echoing secrets) | Standalone skill |
| [`medra-spec-sync`](catalog-skills/medra-spec-sync/SKILL.md) | Living-spec reverse drift detection, scenario coverage audit (`drift.mjs`), spec reconciliation and bootstrap in format 1 | Standalone skill |

> **`lean-sdd` vs. `medra-flow`:** Use `lean-sdd` for minimal-ceremony `.sdd/` specs and fast single-session flow; use `medra-flow` for governed `docs/` living specs with delta merges, human gates, and SHA-256 test locks.

## Why `medra-flow`?

`medra-flow` brings structured **Spec-Driven Development (SDD)** directly into frontier coding agents (Claude Code, Antigravity, Codex, Cursor, GitHub Copilot, Kiro, and any `agentskills.io`-compatible runtime) with **Node ≥ 20** and zero external runtime dependencies:

- **Spec-first with living docs:** every change starts from `proposal.md` + delta specs (`ADDED` / `MODIFIED` / `REMOVED` with Given/When/Then scenarios) and merges into `docs/specs/` on `archive`, building project memory in `docs/learnings.md` and `docs/constitution.md`.
- **Adaptive track (`fast` vs `full`):** small fixes use the `fast` track (**2 human gates**: `proposal` + `verify`); architectural, schema, API, or security-relevant changes use `full` (**3 human gates**: `proposal` → combined `plan + tasks` → `verify`).
- **Honest TDD & test-tamper protection:** `medra task done --run` executes the test command itself and SHA-256-locks tests at red. Weakening or deleting a locked test is refused unless the user explicitly authorizes it.
- **Independent verification:** a clean-context reviewer sub-agent (plus a security auditor when `**Security:** relevant`) checks the diff against deltas, plan, and constitution before the `verify` gate.
- **Compaction-safe & guardrail-enforced:** approvals are recorded verbatim in `.medra.yaml`, mid-build state lives in `handoff.md`, and the agent never commits, pushes, or publishes without your explicit go.

## Why `lean-sdd`? (`medra-flow` vs. `lean-sdd`)

Both `medra-flow` and `lean-sdd` are independent, zero-dependency SDD skills in this catalog. Pick the ceremony level that fits your task:

| Need | Use | Artifacts & Flow |
|---|---|---|
| Fast single-session SDD, minimal tokens, **specs only when needed** (`micro` skips; `small` mini-spec; `medium`/`large` full spec) | [`lean-sdd`](catalog-skills/lean-sdd/SKILL.md) ([README](catalog-skills/lean-sdd/README.md)) | `.sdd/` (`specs/`, `learnings.md`, `constitution.md`, `handoff.md`), `SKILL.md` under 5 KB, static triage `review_diff.mjs` |
| Governed multi-gate SDD, living docs, delta merges, SHA-256 test locks | [`medra-flow`](catalog-skills/medra-flow/SKILL.md) | `docs/` (`proposal.md`, delta specs, `plan.md`, `tasks.md`), human gates, clean-context reviewer & security auditor |

```bash
# Install either (or both) globally
npx @medra.dev/skills install medra-flow --target claude --global
npx @medra.dev/skills install lean-sdd --target claude --global
```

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

- **Scanned before install, locally:** every skill comes from a registered source at a pinned commit and is scanned by the open-source [Cisco AI Defense skill-scanner](https://github.com/cisco-ai-defense/skill-scanner) on your machine plus own checks, then gated by a policy that blocks when the scan finds high risks — or cannot run. See [Security](#security-open-source-scanning-on-your-machine).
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

### Security: open-source scanning on your machine

A skill is text an agent will follow and often scripts it may run, so third-party skills are treated as untrusted input. Before any external skill reaches an agent folder, `medra-skills` scans it with **[Cisco AI Defense skill-scanner](https://github.com/cisco-ai-defense/skill-scanner)** — free and open source (Apache-2.0), **running locally**: no account, no token, and the skill's content never leaves your machine.

| The scanner detects | Examples |
|---|---|
| Prompt injection in skill instructions | "ignore all previous instructions", concealment from the user |
| Data exfiltration | instructions that send files or secrets to an external destination |
| Command injection and remote code execution in scripts | network content flowing into execution, `curl … \| sh` in `scripts/` (dataflow analysis) |
| Tool-chaining abuse | instructions that chain tools to reach a harmful action |

How it is used:

- **Fail closed.** With the default `standard` policy, critical and high findings block the install, medium ones need an explicit `tech approve --reason`, and **no scan means no install**: a missing scanner, a crash, a timeout or output it does not recognise blocks external skills instead of letting them through.
- **Offline by construction.** Only the scanner's offline analyzers run (signatures, bytecode, shell pipeline, correlation, behavioral dataflow). Its optional LLM, VirusTotal, AI Defense and OSV lookups are never enabled, and their API keys are not passed to it.
- **Scans only the skill, safely.** The skill is copied to an isolated staging folder and only that folder is scanned — never your project, never your agent or MCP configuration (the scanner runs with an empty `HOME` and a minimal environment). Nothing from the skill is executed.
- **Defense in depth.** Scanner findings are combined with medra-skills' own checks (path traversal, symlinks leaving the skill, binaries, `curl | sh`, **hard-coded secrets** — which the scanner did not flag in our tests —, instruction overrides, hidden text, privileged `allowed-tools`, MCP configs), with rule-conflict checks and with license and source-trust rules.
- **Transparent.** One scanner rule (`COMMAND_INJECTION_JS_CHILD_PROCESS`, critical for *any* Node `child_process` use) is re-rated to medium so such scripts get a human review instead of an automatic block; every report shows the original severity, and `"severity_overrides": []` restores it.
- **Auditable.** Results are bound to the skill's content hash: unchanged content is not re-scanned, any change triggers a new scan, approvals expire with the content, and every decision is in the audit log and the lockfile.

Setup (once):

```bash
pipx install cisco-ai-skill-scanner          # or: uv tool install cisco-ai-skill-scanner (Python 3.11–3.14)
npx @medra.dev/skills tech doctor            # checks git, the scanner and the policy
npx @medra.dev/skills tech scan dotnet-skills/csharp-expert
```

Scanners are one layer, not a guarantee: independent testing has shown that open-source skill scanners can be evaded with obfuscation. That is why medra-skills adds its own checks, blocks on any scanner failure and asks a human for medium findings. Details: [docs/technology-skills/SECURITY.md](docs/technology-skills/SECURITY.md).

Also required: `git` for remote sources.

Guide: [docs/technology-skills/USER-GUIDE.md](docs/technology-skills/USER-GUIDE.md). Design, security and agent compatibility: [docs/technology-skills/](docs/technology-skills/ARCHITECTURE.md).

## MCP servers (experimental)

Each agent keeps its MCP servers in a different file and format: `.mcp.json`, `.cursor/mcp.json`, `.kiro/settings/mcp.json`, `.agents/mcp_config.json`, `~/.claude.json` and others. `medra-skills mcp` lets you declare a server once and writes it in each agent's own format.

- **One definition, five agents:** Claude Code, GitHub Copilot, Cursor, Kiro and Antigravity, in the project or globally. Variables are converted per agent (`${NAME}`, `${env:NAME}`). Where an agent cannot represent a server, for example Antigravity, which has no variable expansion, the server is skipped for that agent with the reason.
- **Secrets stay out of files:** literal tokens, keys and credentials in URLs are refused; values are referenced as environment variables, and `mcp doctor` flags literal secrets in any agent's MCP file.
- **Never touches what it did not write:** it edits per entry, preserving other servers and keys. Hand-written entries are adopted only through `mcp import`, files with comments are never rewritten, and every run is all-or-nothing with rollback.
- **Checked without running anything:** unpinned packages need approval; `sh -c`, `curl | sh` and plain `http://` are blocked. Legacy SSE servers are moved to Streamable HTTP when the server offers it.

```bash
npx @medra.dev/skills mcp add postgres --agent claude,cursor --env DATABASE_URL -- npx -y @scope/pg-mcp@1.2.3
npx @medra.dev/skills mcp add postgres --agent claude,cursor --env DATABASE_URL --yes -- npx -y @scope/pg-mcp@1.2.3
npx @medra.dev/skills mcp list                 # servers × agents and the state of each entry
npx @medra.dev/skills mcp outdated             # newer versions of pinned npm / PyPI packages
npx @medra.dev/skills mcp doctor
```

Guide: [docs/mcp/USER-GUIDE.md](docs/mcp/USER-GUIDE.md). Design and verified agent behaviour: [docs/mcp/DESIGN.md](docs/mcp/DESIGN.md).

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

### Per-agent notes

| Agent | Recommended setup |
|---|---|
| Claude Code | Optional: allow the engine and read-only git once (`init` offers the rules for `.claude/settings.local.json`) so each phase does not ask before every engine call. The skill reads and writes files through Claude Code's own file tools, so with `acceptEdits` the remaining prompts are few. |
| GitHub Copilot | Installing for `copilot` also writes `.github/instructions/medra-flow.instructions.md` (global: `~/.copilot/instructions/`), a file of its own that Copilot loads in every session: it makes `/medra-flow` load the skill even when Copilot does not expand the command (for example with `copilot -p`), and forbids hand-editing the workflow's state. `uninstall` removes it. Also pick the strongest model your plan offers (`--model` or `/model`). |
| Kiro (v2 and v3) | `init` writes `.kiro/agents/medra-subagent.json`, the agent sub-agents run as: it pre-approves only the engine, your test command and read-only git, so a sub-agent no longer waits on an approval you cannot see. Start Kiro with `--trust-tools=subagent` (or allow it at the first dispatch). |
| Antigravity | No setup needed. |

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
bin/medra-skills.js     installer (list, install, uninstall, status, doctor; tech/stack/profile → lib/tech;
                        mcp → lib/mcp)
lib/tech/               technology skills manager (registry, security, install engine, adapters, stack)
catalog/                its data: sources, technologies, stack rules, profiles
lib/mcp/                MCP server manager (per-agent adapters, checks, engine, SSE probe)
scripts/mcp-spike/      harness used to verify agent MCP behaviour (not shipped)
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
