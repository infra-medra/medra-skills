# `lean-sdd`

Ultra-lean **Spec-Driven Development (SDD)** skill for **Claude Code**, **GitHub Copilot**, **Codex**, **Kiro**, and **Antigravity** — **Node ≥ 20**, **zero runtime dependencies**, and a **4.8 KB `SKILL.md`** designed for progressive disclosure.

## Why use `lean-sdd`?

- **Specs when needed (proportional ceremony):**
  - `micro` (1-line obvious fix) → skips specs entirely.
  - `small` (clear contract, low risk) → concise mini-spec (`## Goal`, `## Acceptance Criteria`, `## Non-Goals`, `<= 600T`).
  - `medium` (API/contract change or any `security: relevant` change) → full spec (`<= 900T`) with `Edge Cases & Constraints`, `Decisions`, and `Verification`, plus static triage.
  - `large` (cross-module scope) → splits into sequential `small`/`medium` specs before coding.
- **Lower token waste:** scoped recall (`constitution > handoff > learnings`, capped at 5 active lessons), auto-compacting memory (`learn.mjs`), and compaction-safe session snapshots (`handoff.mjs`).
- **Fail-closed checks (zero LLM tokens):** `check_spec.mjs` enforces required sections, unique `AC-*` IDs, Given/When/Then in full specs, and `security: relevant` constraints; `review_diff.mjs` defaults to `--fail-on all`, scans the whole repository (or everything since `--base <ref>`), and reports `[EMPTY]` instead of `[OK]` when there was nothing to scan.
- **Independent & portable:** works in any runtime without external tools; bundled `.mjs` scripts automate checks whenever Node ≥ 20 is available.
- **Project-isolated state:** even when installed globally, all `.sdd/` artifacts (`specs/`, `archive/`, `constitution.md`, `learnings.md`, `handoff.md`, `review-ignore.json`) are always created inside the active repository.

> Need governed human gates, living delta specs in `docs/`, and SHA-256 test locks? Use [`medra-flow`](../medra-flow/SKILL.md) instead.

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
