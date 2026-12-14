# Architecture Decision Records — Technology Skills Manager

Status of all records: **Accepted** (2026-12-14) and implemented. Context in [ARCHITECTURE.md](ARCHITECTURE.md).

---

## ADR-001 — Same package and CLI, new command namespace

**Decision.** Ship the manager inside `@medra.dev/skills`, reached only through new top-level commands (`tech`, `stack`, `profile`) of the existing `medra-skills` binary. Existing commands keep their exact behaviour.

**Why.** The package's purpose is already "install skills into agents"; users have one binary to learn. A separate package would duplicate `TARGETS`, the manifest and the integrity logic.

**Alternatives.** (a) Separate npm package `@medra.dev/tech-skills` — cleaner isolation, but duplicates installer primitives and splits the user experience; can still be extracted later because the module is self-contained in `lib/tech/`. (b) Overload existing `install` with external sources — rejected: changes a public contract and mixes trusted bundled skills with untrusted external ones.

**Consequences.** One dispatch branch in `bin/medra-skills.js`; module loaded with dynamic `import()` only when its commands are used.

## ADR-002 — Keep zero runtime dependencies and Node ≥ 20

**Decision.** No entries in `dependencies`. Use `node:*` only (global `fetch`, `node:crypto`, `node:child_process`, `node:fs`). External tools (`git`, scanner) are invoked as processes and are optional.

**Why.** "Zero-dependency installer" is a documented property of the package and of every bundled skill; supply-chain surface of a security-focused installer should be minimal.

**Consequence.** Own small implementations: argument parsing (existing), YAML frontmatter (existing `frontmatter()`), JSON schema checks (hand-written validators).

## ADR-003 — Do not embed `vercel-labs/skills`; interoperate with its conventions

**Context.** `skills` (MIT, very active, ~75 agents, library API, lockfile with commit + `computedHash`, skills.sh audits) solves fetching and multi-agent install well.

**Decision.** Do not depend on it at runtime. Reuse its proven conventions (commit pinning, content hash, `owner/repo` and URL source syntax, canonical `.agents/skills`), and treat folders it installed as **managed by another tool** (never overwritten). Optional later: `tech import --from skills-lock.json`.

**Why.** Requires Node ≥ 22.20 (we support 20); telemetry and skills.sh audit calls on by default (privacy requirement §10.8 would need every call wrapped); writes its own `skills-lock.json`; its security gate is skills.sh audits, not a pluggable scanner with our policy; its 75-agent path table changes upstream outside our control.

**Alternatives.** (a) Library dependency with `telemetry:false`, `lockfile:false` — still raises Node floor and adds `tar`, `yaml`, `nostics`. (b) Shell out to `npx skills` — network install at runtime, unpinned behaviour. Both revisit-able if requirements change (e.g. many more agents needed).

## ADR-004 — Fetch with system `git`, pin by commit

**Decision.** Git sources are fetched with the user's `git` (shallow fetch of the exact commit, hooks disabled, no submodules, no LFS). Local directory sources need nothing. The lockfile stores the 40-hex commit; `tag`/`metadata.version` are labels.

**Why.** All evaluated sources lack releases; commits are the only immutable id. System git reuses the user's credentials for private/internal repos (requirement: private and internal sources) without the manager handling tokens.

**Alternatives.** GitHub tarball API via `fetch` + own tar reader — no git needed, but GitHub-only and needs token handling for private repos. Can be added as a second fetcher later.

## ADR-005 — Install the skill folder as-is; no conversion to other mechanisms

**Decision.** Install unit = Agent Skills folder. No conversion into Cursor rules/commands/subagents, Kiro steering, Copilot instructions, Claude commands.

**Why.** All five agents read `SKILL.md` natively ([AGENT-COMPATIBILITY.md](AGENT-COMPATIBILITY.md)). The other mechanisms differ in when they load and who triggers them; conversion would change semantics and context cost.

## ADR-006 — Adapters are descriptive; the engine does the file work

**Decision.** An adapter = `{ id, detect, dirs(scope), validate, limitations }`. Install/update/remove/list are generic engine operations on the adapter's directory.

**Why.** The five agents differ in paths, read sets and validation rules, not in how files are written. Keeps adapters small and testable; avoids a plugin framework (requirement §15).

## ADR-007 — Copy, not symlink; dedupe by directory; warn on duplicate visibility

**Decision.** Files are copied into each target directory (deduplicated when agents share one, as `resolveBases()` already does). The engine computes each agent's read set and warns, in the plan, when an agent would see the same skill twice.

**Why.** Symlinks break on Windows without developer mode, defeat per-directory integrity checks, and some agents (Antigravity requires one-level folders; Claude watches dirs) have undocumented symlink behaviour. Duplicate behaviour is undocumented for Copilot/Cursor/Kiro.

## ADR-008 — Reuse the per-skill manifest; add a project lockfile and global registry

**Decision.** Each installed skill keeps `.medra-skills.json` with additive fields `origin: "external"`, `source`, `content_hash`. Project lockfile: `.medra-skills/skills.lock.json` (committed). Global registry: `~/.medra-skills/global.lock.json`. Audit log and reports beside them.

**Why.** Existing `status`/`doctor`/`uninstall` keep working on external skills because they read the same manifest; the lockfile adds what the manifest lacks (source, commit, agents, security, deps) for reproduction.

## ADR-009 — Vendor-neutral security contract

**Decision.** `SkillSecurityScanner` contract; one adapter per scanner is the only module that knows its CLI and JSON (today `CiscoSkillScannerAdapter`, see ADR-017). Own static checks always run. The decision belongs to `SkillSecurityPolicy`.

**Why.** Requirement §10.4. It made replacing the first provider (Snyk Agent Scan) a one-module change.

## ADR-010 — Snyk invocation (superseded by ADR-017)

**Decision.** See [SECURITY.md §3.2](SECURITY.md#32-invocation-the-only-form-the-adapter-uses). CI semantics are implemented by our policy from the JSON.

**Why.** Snyk documents that `--ci` must be paired with `--dangerously-run-mcp-servers` in non-interactive use, which is forbidden here (requirement: never run MCP servers during validation). Without `--show-analysis-results`, results can be empty while analysis is pending (false "clean").

## ADR-011 — Fail closed for external skills

**Decision.** Default policy `standard`; scanner missing/failed ⇒ block. Only an admin policy can allow installs without a successful scan, and each such install is audited as `admin-override`.

**Why.** Requirement §10.5. A missing scan must never look like a clean scan.

## ADR-012 — Curated technology index separate from sources

**Decision.** `catalog/technologies.json` maps technology ids (with aliases and category) to **candidate** skill refs from registered sources. A technology may have zero candidates (reported as a gap). Search covers the index and, on demand, live listings of registered sources.

**Why.** Sources are organized by vendor, users think in technologies; recommendations must not invent skills for uncovered technologies (see [SOURCE-CATALOG.md](SOURCE-CATALOG.md#3-technology-coverage-verified-only)). Adding a technology = data change, no code change (requirement §5).

## ADR-013 — Command namespace name

**Decision (proposed).** `medra-skills tech …`, `medra-skills stack …`, `medra-skills profile …`.

**Alternatives.** `medra-skills skills …` (redundant with the binary name; confusable with the bundled `list`/`install`); `medra-skills ext …` (less discoverable). **Needs product decision.**

## ADR-014 — Stack detection is evidence-based and never installs

**Decision.** Declarative rules (`catalog/stack-rules.json`): file globs + manifest dependency checks (e.g. `package.json` dependency `@angular/core`, not mere presence of `package.json`) → technology + evidence + confidence (`high` = framework config file or direct dependency; `medium` = transitive/indirect hint; `low` = file extension only). Output only; `install-recommended` requires the plan confirmation.

**Why.** Requirement §11; avoids "every `package.json` is React".

## ADR-015 — No automatic execution, ever

**Decision.** The manager never runs code from a skill or a source (no install scripts, no `!`-commands, no `npm install` in a skill), and runs git with hooks disabled.

**Why.** Requirements §10.2, §16.11. Skills are untrusted input until an agent, under its own permission model, decides to use them.

## ADR-016 — Rule conflicts block installs; AGENTS.md can be resolved explicitly

**Decision.** Before installing, the engine extracts rules from every Markdown file of each incoming skill and compares them with the project's `AGENTS.md`, every skill the selected agents already load (project and personal/global folders, bundled medra skills included) and the other skills of the plan. A contradiction refuses the plan and quotes both sentences with file and line. For `AGENTS.md`, `--resolve-agents-md` removes the conflicting sentence (bullet kept when other text remains) inside the install transaction, with a backup in `.medra-skills/backups/` and an audit entry; a failed install restores it. `--ignore-rule-conflicts` installs anyway and is audited.

**How.** Deterministic topics in `catalog/rule-topics.json` (data): *permission* topics (commit, push, force-push, deploy/publish, add dependencies, skip tests) conflict when one side acts without asking and the other forbids it or requires explicit approval; *choice* topics (package managers, test frameworks, indentation, module system, response language) conflict only against `AGENTS.md` — the project decides; two skills documenting different tools do not conflict.

**Why deterministic.** Zero dependencies, offline, reproducible, and every refusal is explainable by quoting text. An LLM judge would catch more nuance but needs a provider, sends content out and is not reproducible.

**Calibration.** Measured on the 797 skills of the built-in sources (2026-12-14): 1 skill conflicts with `medra-flow` (`github-awesome-copilot/conventional-commit`: "Copilot will automatically run … `git commit` (no confirmation needed)" vs "Never commit, push or branch."), and 2 skill pairs conflict with each other, all genuine on review. Rules for heuristics that removed false positives: negation must govern the action (≤ 25 chars, same clause), the action must be general (not "never commit secrets"), nouns/passives/self-descriptions ("this skill never…") and tool behaviour ("builds automatically") are not instructions, code blocks count only when they are shell commands introduced by a sentence ending in ":".

**Instruction files.** Besides `AGENTS.md`, each selected agent's own instruction files are read — `CLAUDE.md` and `.claude/rules`, `.kiro/steering`, `GEMINI.md` and `.agents/rules`, `.github/copilot-instructions.md` and `.github/instructions`, `.cursor/rules/*.mdc`, project and personal ([AGENT-COMPATIBILITY.md §6](AGENT-COMPATIBILITY.md#6-instruction-files-checked-for-rule-conflicts)). `--resolve-agents-md` edits `AGENTS.md` only; `--resolve-rule-files` edits any project instruction file. Personal files are never edited: they apply to every project, so the user changes them.

**Limits.** Paraphrases outside the topic patterns are not caught; nested instruction files in subdirectories are not read; path-scoped rules are treated as always applying.

## ADR-017 — Replace Snyk Agent Scan with Cisco AI Defense skill-scanner (open source, local)

**Context.** Snyk Agent Scan's client is Apache-2.0, but the analysis runs on Snyk's API: it needs a Snyk account and `SNYK_TOKEN`, sends skill content to `api.snyk.io`, and free use has an unpublished daily limit. The product decision (2026-12-14) is to depend on no paid or account-bound service.

**Decision.** Remove the Snyk adapter (supersedes ADR-010). Default provider: [Cisco AI Defense skill-scanner](https://github.com/cisco-ai-defense/skill-scanner) (Apache-2.0), run with its offline analyzers only — `scan <dir> --format json --compact --use-behavioral`, never `--use-llm`, `--use-virustotal`, `--use-aidefense`, `--use-osv` — in a sandboxed HOME with an allow-listed environment. A config still naming `snyk-agent-scan` fails with a migration message. ADR-011 (fail closed) is unchanged: no successful scan, no install.

**Alternatives.** NVIDIA SkillSpector (Apache-2.0; LLM stage on by default, OSV lookup online unless configured, install from git while PyPI is pending); Skill Doctor (Apache-2.0, Rust, offline, but v0.1.0 with no measured accuracy); Sentry skill-scanner (an LLM-driven skill, not a tool). Cisco was chosen for an offline core, stable JSON/SARIF, PyPI/Homebrew packages and the best precision in the independent Adversa comparison.

**Verified (2.3.3).** Offline in a network namespace; caught prompt injection, exfiltration and `curl | sh`; missed a hard-coded AWS key that the own checks catch (defense in depth is required, not optional). `COMMAND_INJECTION_JS_CHILD_PROCESS` (CRITICAL for any `child_process` use) is re-rated to medium by medra-skills, visibly and configurably (SECURITY.md §3.4).

**Consequences.** Python 3.11–3.14 is needed on the machine that installs external skills (via pipx/uv/pip/Homebrew). No consent prompt (nothing leaves the machine). Detection is signature/dataflow based; independent testing shows open-source skill scanners can be evaded, so the result is one layer, not a guarantee.
