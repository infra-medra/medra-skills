# Architecture Decision Records — Technology Skills Manager

Status of all records: **Proposed** (2026-12-14), pending approval. Context in [ARCHITECTURE.md](ARCHITECTURE.md).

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

**Decision.** Files are copied into each target directory (deduplicated when agents share one, as `resolveBases()` already does). The engine computes each agent's read set and warns (or, with `--strict-duplicates`, refuses) when an agent would see the same skill twice.

**Why.** Symlinks break on Windows without developer mode, defeat per-directory integrity checks, and some agents (Antigravity requires one-level folders; Claude watches dirs) have undocumented symlink behaviour. Duplicate behaviour is undocumented for Copilot/Cursor/Kiro.

## ADR-008 — Reuse the per-skill manifest; add a project lockfile and global registry

**Decision.** Each installed skill keeps `.medra-skills.json` with additive fields `origin: "external"`, `source`, `content_hash`. Project lockfile: `.medra-skills/skills.lock.json` (committed). Global registry: `~/.medra-skills/global.lock.json`. Audit log and reports beside them.

**Why.** Existing `status`/`doctor`/`uninstall` keep working on external skills because they read the same manifest; the lockfile adds what the manifest lacks (source, commit, agents, security, deps) for reproduction.

## ADR-009 — Vendor-neutral security contract; Snyk Agent Scan first

**Decision.** `SkillSecurityScanner` contract; `SnykAgentScanAdapter` is the only module that knows Snyk's CLI, exit codes and JSON. Own static checks always run. The decision belongs to `SkillSecurityPolicy`.

**Why.** Requirement §10.4. Snyk declares its output experimental; isolating it limits the blast radius of format changes.

## ADR-010 — Snyk invocation: explicit path, `--json --show-analysis-results`, never `--ci`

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
