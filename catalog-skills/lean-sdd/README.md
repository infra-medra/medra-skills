# `lean-sdd`

Ultra-lean **Spec-Driven Development (SDD)** skill for **Claude Code**, **GitHub Copilot**, **Codex**, **Kiro**, and **Antigravity** — **Node ≥ 20**, **zero runtime dependencies**, and a **`SKILL.md` under 5 KB** designed for progressive disclosure.

## Why use `lean-sdd`?

- **Specs when needed (proportional ceremony):**
  - `micro` (1-line obvious fix) → skips specs entirely.
  - `small` (clear contract, low risk) → concise mini-spec (`## Goal`, `## Acceptance Criteria`, `## Non-Goals`, `<= 600T`).
  - `medium` (API/contract change or any `security: relevant` change) → full spec (`<= 900T`) with `Edge Cases & Constraints`, `Decisions`, and `Verification`, plus static triage.
  - `large` (cross-module scope) → splits into sequential `small`/`medium` specs before coding.
- **You approve before code:** in an interactive session, a `medium`/`large` task stops once the spec is valid, shows the goal, criteria, and decisions, and waits for your OK. To change something without a second round, say so: "use `;` and go ahead". Unattended runs (`-p`, `codex exec`, CI) apply safe defaults, record them in the spec, and finish.
- **Security by default:** auth, input parsing, SQL, secrets, shell, external calls, and exporting data another program interprets (CSV, HTML) are `security: relevant`: full spec, failing test first, and review.
- **Facts, not invented rules:** the generated constitution records the detected stack, commands, and links to `CLAUDE.md`/`AGENTS.md`, which take precedence. Rules enter only with your approval.
- **Lower token waste:** scoped recall (at most 5 matching lessons), auto-compacting memory (`learn.mjs`, retired lessons go to an archive no step reads), and compaction-safe session snapshots (`handoff.mjs`).
- **Fail-closed checks (zero LLM tokens):** `check_spec.mjs` enforces required sections, unique `AC-*` IDs, Given/When/Then in full specs, and `security: relevant` constraints; `review_diff.mjs` defaults to `--fail-on all`, scans the whole repository (or everything since `--base <ref>`), and reports `[EMPTY]` instead of `[OK]` when there was nothing to scan.
- **Runs on your session's model:** it does not pick or switch models; use your tool's own automatic mode if you want one.
- **Independent & portable:** works in any runtime without external tools; bundled `.mjs` scripts automate checks whenever Node ≥ 20 is available.
- **Project-isolated state:** even when installed globally, all `.sdd/` artifacts (`specs/`, `archive/`, `constitution.md`, `learnings.md`, `learnings-archive.md`, `handoff.md`, `review-ignore.json`) are always created inside the active repository.

> Need governed human gates, living delta specs in `docs/`, and SHA-256 test locks? Use [`medra-flow`](../medra-flow/SKILL.md) instead.

## What to expect

From the [live eval](https://github.com/infra-medra/medra-skills/blob/main/docs/benchmarks/eval-lean-sdd.md) (Claude Code, small Python projects, 5 runs per cell):

- **Process:** test before code in 8 of 10 `medium` runs, against 0 of 10 without the skill; every final spec valid.
- **Result:** better in one of four tasks (CSV export: 5/5 against 3/5). In the other three, agents were already right without it.
- **Cost:** about twice as much on `medium` tasks, 20–35% more on small ones.

## Upgrading to 0.9.0: specs that now fail `check_spec.mjs`

0.9.0 made `check_spec.mjs` stricter. A spec that printed `[OK]` before may print `ERROR` now, with no change to the spec. Run `node scripts/check_spec.mjs .sdd/specs` once after upgrading and fix each message as follows:

| Error | Fix |
|---|---|
| `security: relevant requires size 'medium' or 'large'` | Change `size` to `medium`, or set `security: none` if the task has no security impact. |
| `Missing frontmatter 'size'` | Add `size: small`, `medium` or `large` to the frontmatter. |
| `Unfilled template placeholder(s)` | Replace the listed `<...>` text from `references/spec-template.md` with real content, or delete the line. |
| `Status is 'done' while readiness is '...'` | Resolve the readiness (`ready`) or lower the status; `done` requires a closed readiness. |
| `Full/security specs require every AC to be a 1-line BDD criterion` | Rewrite each listed AC as `- [ ] **AC-n:** Given …, when …, then …`. Before 0.9.0 one such AC was enough; now all of them must be (applies to `medium`, `large` and `security: relevant`). |

A resolved ATS value such as `A=2` no longer warns. `small` specs with `security: none` are unaffected by the AC rule.

## Installation Options

### Global install (recommended)

Share the skill instructions across all repositories while keeping each project's `.sdd/` isolated:

```bash
npx @medra.dev/skills install lean-sdd --target claude --global        # ~/.claude/skills/lean-sdd
npx @medra.dev/skills install lean-sdd --target antigravity --global   # ~/.gemini/config/skills/lean-sdd
npx @medra.dev/skills install lean-sdd --target copilot --global       # ~/.copilot/skills/lean-sdd
npx @medra.dev/skills install lean-sdd --target kiro --global          # ~/.kiro/skills/lean-sdd
npx @medra.dev/skills install lean-sdd --target codex --global         # ~/.codex/skills/lean-sdd
npx @medra.dev/skills install lean-sdd --target agents --global        # ~/.agents/skills/lean-sdd
```

### Project-local or custom path

```bash
npx @medra.dev/skills install lean-sdd --target claude                 # .claude/skills/lean-sdd
npx @medra.dev/skills install lean-sdd --target copilot                # .github/skills/lean-sdd
npx @medra.dev/skills install lean-sdd --dest ./my-skills              # custom directory
```

## Benchmark Results Across Tools (`ats-eval-v2`)

Measured on the 3 core tasks (`01-bugfix-micro`, `02-feature-medium`, `03-refactor-scoped`), validated with `python3 -m unittest`, `check_spec.mjs`, and `review_diff.mjs`. Measured on 0.8.0, before the stricter checks that followed; it compares tools, not the skill's own effect (for that, see the [no-skill comparison](https://github.com/infra-medra/medra-skills/blob/main/docs/benchmarks/eval-lean-sdd.md)):

| Tool | Model / Config | `unittest` / `review` | Total Time (3 tasks) | `02` BDD / TDD / `sec` | Tokens (`in+out` / `out`) |
| :--- | :--- | :---: | ---: | :---: | :---: |
| **Claude Code** | `claude-sonnet-5-5` | **3/3 OK** / `0H/0M` | **50.3s** | `5/5` / `true` / `relevant` | `1,081`* (+395k cached) / `5,656`* out |
| **GitHub Copilot** | `gpt-6.2-sol` | **3/3 OK** / `0H/0M` | 125.1s | `5/5` / `true` / `relevant` | **84,242** (98.6% cache) / `5,322` out |
| **Kiro CLI** | `auto` | **3/3 OK** / `0H/0M` | 148.9s | `6/6` / `false` / `none` | *(CLI reports credits only)* |
| **Codex CLI** | `gpt-6-luna`, `effort=high` | **3/3 OK** / `0H/0M` | 177.8s | `3/3` / `true` / `none` | `402,074` (95.0% cache) / **`5,205` out** |
| **Antigravity** | `agy` (`--effort medium`) | **3/3 OK** / `0H/0M` | 230.4s | `5/5` / `false` / `relevant` | `120,283` (+405k cached) / `17,443` out |

- **15 / 15** unit tests passing · **15 / 15** `review_diff.mjs` `0H / 0M` · **8 / 8** specs `[OK]` with valid inline `ats:` and `readiness:`.
- **5 / 5** tools skipped spec creation on `01-bugfix-micro` (`NO_SPEC`, 1-line diff) and hit **100% BDD** on `02-feature-medium`.
- **3 / 5** tools spontaneously flagged `security: relevant` (formula injection) on `02-feature-medium`.
- *\*Claude Code stream phase sum reports `1,055` out; the CLI final `result` event reports `5,656` out.*
- **Overall fastest:** Claude Code (`50.3s`). **Lowest total tokens:** GitHub Copilot (`84,242`, `98.6%` cache). **Lowest output:** Codex (`5,205` out).

## Tool-Specific Tips

- **Codex (`gpt-6-luna`):** set `model_reasoning_effort = "high"` in `~/.codex/config.toml` for consistent strict completion (default `none` can skip closing the spec).
- **Antigravity (`agy`):** pass `--effort low` for `micro`/`small`, `--effort medium` for `medium`, and `--effort high` for `large` to reduce latency and output tokens without hurting accuracy.
- **Kiro / multi-tool `AGENTS.md` (optional, 2 lines):** to enforce TDD red→green and `check_spec.mjs` consistently across Kiro, Codex, and `agy` without modifying `SKILL.md`, add:
  ```markdown
  For `medium`, `large`, or `security: relevant` tasks, run a failing test before editing production code (TDD red -> green).
  Before closing, run `check_spec.mjs` when Node >= 20 is available.
  ```
