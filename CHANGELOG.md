# Changelog

## Unreleased

- **medra-flow: smoother runs on Copilot and Kiro**, from a real Copilot session and Kiro reproductions.
  - Sub-agent dispatch is self-contained: the prompt carries the absolute engine command, the project root and "do not load the skill"; `change_path` is always the change directory. Sub-agents no longer search the disk for `medra` or guess paths.
  - Dispatch per runtime (`sub-agents.md`): Claude Code `Agent`, Antigravity `invoke_subagent`, Copilot `task` (synchronous; answer `needs-decision` with a new dispatch), Kiro `subagent` only when the shell is trusted — every shell call of a Kiro sub-agent asks for approval and an unseen prompt looks like a hang — otherwise inline.
  - The full suite runs once per verify round and is waited for, never started again because the shell tool returned early; reviewer and security auditor run no tests when `suite: green`.
  - `medra suite` waits for a run of the same change already in flight and reuses the last green run on unchanged code (`reused: true`), so an agent that loses track of a long run no longer runs it again.
  - Test-first ordering for `[P]` tasks (red before any implementation) and additive-only edits to locked tests; on an additive `task.test-tampered`, the user can turn on `testing.allow-additive-test-edits` instead of approving each edit.
  - `init` no longer asks which agents to integrate (`integrations` is read only by the flow CLI) and asks about `testing.allow-additive-test-edits` in `tdd`.
  - When the engine cannot run (no Node, shell denied), the skill stops instead of reading `.medra.yaml` itself.
- **Copilot: `/medra-flow` always loads the skill.** `install --target copilot` also writes `.github/instructions/medra-flow.instructions.md` (`~/.copilot/instructions/` with `--global`), its own file, never an edit to the user's `copilot-instructions.md`; the manifest tracks it (relative path), `status` reports it, and `uninstall` removes it, refusing an edited one without `--force`. Copilot refuses to load a `disable-model-invocation` skill from the model's own call, and `copilot -p` does not expand `/medra-flow`, so a light model sometimes did the work without the skill — ticking tasks and approving the gate by hand. With the file, every eval run loaded the skill.
- **medra-flow: fewer tool calls and tokens per phase**, from the Claude Code eval traces.
  - `medra preflight <change>`: verify's readiness in one call (tasks done, no open blocker, tasks stage valid, deltas merge, then the suite) with the round's inputs (`round`, `diff_base`, `security`, `uncovered`). It replaces `archive --dry-run` in verify, which the still-pending verify gate always refused.
  - `medra slice intake <change> [--ids …]`: an implementer's whole intake in one call (task lines, cited requirement blocks, test strategy, `## Settled`, learnings, files, testing config) instead of four to six reads.
  - The reviewer and the plan cold read write their report from a skeleton in their brief, without opening the review template and guide each round.
  - Dispatching no longer needs `resume.md`: `sub-agents.md` carries the `## Dispatched` line and how to create `handoff.md`, and says which sections to read.
  - The verify fix round spells out how to change a test locked at red (the user's authorization goes to `## Settled`; the next round's reviewer checks the edit), so the coordinator no longer searches the engine's code for it.
  - A task that asks for more than its scenarios state is caught at the tasks self-review (and the fast-track proposal) instead of blocking apply and re-opening an approved gate.
  - **Kiro sub-agents no longer hang on approvals** (v2 and v3 engines): `medra agents kiro` writes `.kiro/agents/medra-subagent.json`, an agent that pre-approves only what the briefs run (the engine, `testing.command` and `testing.checks`, read-only git), in the format both engines load (`toolsSettings.shell` regexes for v2, `permissions.rules` globs for v3). Kiro now always dispatches to it, with commands run one at a time (Kiro v3 refuses `cd … &&` chains); the main session needs only `subagent` trusted. `init` writes it on Kiro. Verified on kiro-cli 3.10 with both engines: allowed commands run without a prompt, any other command still asks.
  - Every gate ends with the Approve / Request changes / Reject question, also when everything passed (a Copilot run presented a reviewer `pass` and moved on); apply ends at apply on a resume too, unless "run it"; a reviewer given `suite: green` runs no test command at all.
  - **Verify takes fewer steps in the main session** (it matters most on Antigravity, where each step re-sends a large context): the fix round opens only on a reviewer `fail`, as the engine already required (`pass-with-findings` used to send the coordinator investigating findings until `verify-fix` refused); `preflight` also returns `head`, `today`, `language`, the round's `report_paths` and `pending_dispatch`; `medra review` also returns `counts`, `findings` and `unverified`, so the coordinator checks the response and renders the gate without reading the report.
  - `engine.md` §Model: on automatic model routing (Copilot's Auto), the skill recommends the strongest model the plan offers — a light model was seen ticking tasks and writing evidence lines by hand.
  - `engine.md` §Permission prompts: the rule that allows the engine in Claude Code (and the Copilot and Kiro equivalents), offered at init or on repeated prompts, written only on the user's yes and with what it allows.

## 0.4.0 — 2026-12-14

- **MCP server manager (experimental)**: `medra-skills mcp add | update | remove | list | sync | import | doctor | outdated | approve`, loaded only when used.
  - One definition (`.medra-skills/mcp.json`, or `~/.medra-skills/mcp.json` with `--global`), written in each agent's own format: Claude Code, GitHub Copilot, Cursor, Kiro, Antigravity. Paths, formats, variable syntax, precedence and SSE support were verified in the official docs and by spikes on real CLIs (`docs/mcp/DESIGN.md`).
  - Per-entry edits with a lock file (`mcp.lock.json`): entries it did not write are never changed, hand edits are detected (`--force` or `import`), files that are not strict JSON are never rewritten, all-or-nothing writes with rollback and backups, and the run stops if another program changes a file during the write (`~/.claude.json`).
  - Secrets: literal tokens, secret-named values and credentials in URLs are refused; values are referenced as `${NAME}` and converted per agent (`${env:NAME}` for Cursor; inherited environment for Antigravity, or skipped when it cannot be represented). `mcp doctor` reports literal secrets in any agent's MCP file without printing them.
  - Static security checks under the existing policies: inline shell code, download-and-run, plain `http://` to remote hosts, unpinned packages and container images; approvals bound to the definition hash.
  - SSE servers: an unauthenticated `initialize` probe finds the Streamable HTTP endpoint (with a calibration request so path-agnostic auth gateways do not give false positives) and writes `http` instead.
  - `outdated` and `update --to latest` query the npm and PyPI registries; the result is pinned to an exact version.
- The project `.medra-skills/.gitignore` created on first use now also ignores `backups/`.

## 0.3.0 — 2026-12-14

- **Technology skills manager (experimental)**: `medra-skills tech | stack | profile`, loaded only when used; bundled-skill commands unchanged.
  - Registry of git and local sources (pinned commits, bare cache, no checkout/hooks/submodules) with 7 evaluated built-in sources and a 111-technology index (49 verified skill references; uncovered technologies reported as gaps).
  - Security: own static checks plus the open-source [Cisco AI Defense skill-scanner](https://github.com/cisco-ai-defense/skill-scanner), run locally with offline analyzers only (no account, nothing leaves the machine; sandboxed HOME, env allow-list), `standard`/`strict`/`custom` policies that fail closed, approvals bound to content hashes, audit log. Snyk Agent Scan, the first provider, was removed because it requires a Snyk account and sends skills to Snyk's API (ADR-017).
  - Install engine for Claude Code, Kiro, Antigravity, GitHub Copilot and Cursor: plan + `--yes`, all-or-nothing with rollback, lockfile reproduction, update, remove, duplicate-visibility warnings; never touches bundled, hand-written or edited folders.
  - Stack detection (129 rules, evidence + confidence), recommendations and profiles.
  - Rule conflicts: an install is refused when a skill's instructions contradict `AGENTS.md`, an installed skill (bundled ones included) or another skill of the plan, quoting both sentences; `--resolve-agents-md` removes the conflicting `AGENTS.md` sentence transactionally (backup + audit); `--ignore-rule-conflicts` is audited; `tech rules` shows what the checker sees. The target agents' own instruction files are checked too (`CLAUDE.md`, `.claude/rules`, `.cursor/rules/*.mdc`, `.kiro/steering`, `GEMINI.md`, `.agents/rules`, Copilot instructions; project and personal); `--resolve-rule-files` resolves in any project instruction file; personal files are never edited.
  - Docs: `docs/technology-skills/` (architecture, ADRs, plan, agent compatibility, source catalog, security, user guide).
- Frontmatter parser: plain multi-line scalars and one-level maps.

## 0.2.0 — 2026-12-14

- New skills: `medra-review` (diff pack and review), `medra-security` (attack-surface scan) and `medra-spec-sync` (spec drift: reverse drift, `next_id`, coverage gaps, orphaned citations). `scripts/sync-version.mjs` discovers every skill under `catalog-skills/`.
- `medra-flow` engine: new `index`, `slice` and `drift` verbs (cross-platform JSON slices replace the `awk`/`sed`/`grep` recipes); fix to `specDrift` porcelain parsing.
- `medra-flow` references: `archive-harvest.md` sub-agent, mandatory `## Must never` / `## External behavior` triggers, strict stop after the gate on single-phase runs, deterministic `<skill-dir>` lookup.
- Installer `medra-skills`: targets `copilot`, `kiro`, `cursor`, `codex` and `agents` besides `claude` and `antigravity`; `--dest`, `uninstall`, `status`, `doctor`; strict flag parsing; multi-line frontmatter.
- Eval: Antigravity (`agy`) driver for `eval/medra-flow`. Results for all 21 cases on Claude Code and Antigravity in `docs/benchmarks/eval-claude.md` and `eval-agy.md` (outcome 15/21 vs 20/21; Claude stops early on `L1`–`L3`, `G2`, `A2`). Context benchmarks v4: whole change −6% to −9% vs flow.

## 0.1.2 — 2026-12-11

- Release 0.1.2.

## 0.1.1 — 2026-12-11

- Release 0.1.1.

## 0.1.0 — 2026-12-11

- Catalog layout (`catalog-skills/<name>/`, kept out of `skills/` so agents working on this repo do not pick the published skills up), zero-dependency installer `medra-skills` (`list`, `install --target claude|antigravity [--global] [--force]`) with a per-skill manifest that protects edited files.
- `medra-flow` engine: `scripts/medra.mjs` runs every verb the skill uses — `init`, `new`, `track`, `status`, `validate`, `gate`, `task`, `coverage`, `suite`, `verify-fix`, `review`, `archive`, `learn`, `constitution ratify` — ported from flow 2.2.0's CLI with zero dependencies (own YAML, glob and argument parsing). Conformance: a 49-step lifecycle gives the same exit codes, `--json` output and `docs/` files as flow, on small and large documents; the engines hand a change over at every gate without a stale gate, and in the middle of apply (shared test locks — hand-over level C, unsupported before the port, now works); YAML byte-identical to the `yaml` package, globs identical to `picomatch`.
- `medra-flow` scaffold: `SKILL.md` router, templates copied verbatim from `@medra.dev/flow` 2.2.0 and pinned in `docs/templates.lock.json`, engine stub `scripts/medra.mjs` (reports version and docs format; refuses every verb with exit `4` until ported).
- `medra-flow` references, one per phase, linked from the `SKILL.md` router: `init`, `propose`, `plan`, `tasks`, `apply`, `verify`, `archive`, `review`, plus `gate` and `sub-agents` on demand, and self-contained sub-agent briefs (`reviewer-check`, `security`, `security-threat-model`, `security-audit`). Ported from flow 2.2.0's pipelines, handoffs and agents, without its `step`/`context`/`index`/`handoff` helpers.
- Compaction safety in `medra-flow`: `references/resume.md` (where each fact is written in the turn it arrives, the `docs/changes/<change>/handoff.md` format with section-scoped `## Settled`, `## Dispatched` and `## Pause`, safe points, the resume procedure and a next-step table), a critical rule in `SKILL.md`, and `## Dispatched` notes before every sub-agent so a compacted session waits instead of sending a duplicate round.
- Conformance suite: `test/conformance/` against the flow CLI (`MEDRA_FLOW_BIN`); first case proves `handoff.md` never stales a flow gate.
- `medra-flow` apply dispatches batches of tasks to an implementer sub-agent (`references/implementer.md`, the single source of the execution rules, also followed inline for small changes), using flow's `apply.inline_max_tasks`, `batch_max_tasks`, `batch_scope` and `granularity`. `SKILL.md` slimmed to a 3.7 KB router; engine verbs, exit codes, template names and slice-reading moved to `references/engine.md`. Main session in a continuous run: 97 → 76 KB (flow: 74 KB).
- `medra-flow` reads slices, not files: a requirement's block (keeping its scenarios), the plan from `## Test Strategy`, the threat model's `## Mitigations`, the config's `testing`, learnings scoped to a capability, four keys of `.medra.yaml`, proposal sections — each with its exact recipe in the reference. `test/slices.test.js` runs every recipe on a fixture (it caught a block recipe that cut the scenarios off). Large-docs benchmark: −19 KB per change, main session 108 → 90 KB (flow: 99 KB).
- `medra-flow` learnings follow flow's selection rule (active only, `stages:` honored, `all` everywhere, capability or path match, `learning.context_max`) in propose, plan and — new — the implementer, which now reads the apply learnings as flow's does. `test/slices.test.js` runs every recipe under each `awk` the machine has (gawk, mawk…).
- Context benchmark `bench/context.mjs` (`npm run bench:context`, needs `MEDRA_FLOW_BIN`): one fixture change driven through the real flow CLI, bytes per agent per stage for flow and medra-flow, main-session accumulation (per stage and continuous), peak per agent, by kind, and instructions vs tlc-spec-driven. `--large` fixture (30-requirement specs, 12-decision plan, 10 lessons). Results and analysis in `docs/benchmarks/`.
- Tests: every link in the skill resolves, every reference is reachable from `SKILL.md`, only verbs the engine declares are called, `SKILL.md` stays under 5 KB.
- `medra-flow` takes seven ideas from tlc-spec-driven, inside flow's format: an implicit-requirements sweep at propose; optional `## Must never` (proposal and plan) and `## External behavior` (proposal; an `assumed` source is an open clarification marker, so `validate` blocks the gate); a cold read of the plan by a sub-agent (`references/plan-check.md`) before the plan gate; reviewer findings rated critical or major only with proof (diff, engine output, or a throwaway probe outside the repo); approvals recorded with the user's words (`gate --approve --note 'user: "…"'`); and `SKILL.md` rule 8, an approval authorizes local work only. `test/conformance/optional-sections.test.js` proves both engines accept each addition. Benchmark: whole change −14% vs flow (was −22%), almost all of it the plan's cold read in a thrown-away context.
- Fix: the YAML writer single-quotes a string that holds `"` and no `'`, as the `yaml` package does (a gate note `user: "…"` was written double-quoted, a byte difference from flow).
- `docs/compatibility.md`: the docs-format contract with flow, supported hand-over levels, and the planned conformance suite.
