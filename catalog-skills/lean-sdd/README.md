# `lean-sdd`

Ultra-lean **Spec-Driven Development (SDD)** skill for **Claude Code**, **GitHub Copilot**, **Codex**, **Kiro**, and **Antigravity** — **Node ≥ 20**, **zero runtime dependencies**, and a **4.8 KB `SKILL.md`** designed for progressive disclosure.

## Why use `lean-sdd`?

- **Specs when needed (proportional ceremony):**
  - `micro` (1-line obvious fix) → skips specs entirely.
  - `small` (1–3 files, clear contract) → concise mini-spec (`## Goal`, `## Acceptance Criteria`, `## Non-Goals`, `<= 600T`).
  - `medium` (API/contract change or any `security: relevant` change) → full spec (`<= 900T`) with `Edge Cases & Constraints`, `Decisions`, and `Verification`, plus static triage.
  - `large` (cross-module scope) → splits into sequential `small`/`medium` specs before coding.
- **Lower token waste:** scoped recall (`constitution > handoff > learnings`, capped at 5 active lessons), auto-compacting memory (`learn.mjs`), and compaction-safe session snapshots (`handoff.mjs`).
- **Fail-closed checks (zero LLM tokens):** `check_spec.mjs` enforces required sections, unique `AC-*` IDs, token budgets, and `security: relevant` constraints; `review_diff.mjs` defaults to `--fail-on all` with secret redaction and audited ignores.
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

## Benchmark Results Across Tools

Measured on the 3 core tasks (`01-bugfix-micro`, `02-feature-medium`, `03-refactor-scoped`), validated with `python3 -m unittest`, `check_spec.mjs`, and `review_diff.mjs`:

| Tool | Model / Config | Strict Pass | Total Time (3 tasks) | Spec Sizes (`02` / `03`) | Tokens (`in+out` / `out`) | Skill Review Score |
| :--- | :--- | :---: | ---: | :---: | :---: | :---: |
| **Claude Code** | `claude-sonnet-5-5` | **3/3** | **56.0s** | `464T` / `277T` | `5,355` (+354k cached) / `5,329` out | **8.0 / 10** |
| **GitHub Copilot** | `gpt-6.2-sol` | **3/3** | 105.8s | `438T` / `214T` | **77,157** (99.1% cache) / `4,740` out | **8.0 / 10** |
| **Kiro CLI** | `auto` | **3/3** | 120.5s | `645T` / `371T` | *(CLI reports credits only)* | **9.0 / 10** |
| **Codex CLI** | `gpt-6-luna`, `effort=high` | **3/3** | 124.2s | **`241T` / `200T`** | `365,538` / **`4,591` out** | **8.0 / 10** |
| **Antigravity** | `agy` (`--effort` dynamic) | **3/3** | 173.8s | `881T` / `363T` | `108,738` (+313k cached) / `12,521` out | **9.0 / 10** |

- **15 / 15** unit tests passing · **15 / 15** `check_spec.mjs` `[OK]` · **15 / 15** `review_diff.mjs` `0H / 0M`.
- **5 / 5** tools skipped spec creation on `01-bugfix-micro` (`NO_SPEC`, 1-line diff).
- **Average review score:** **8.4 / 10** (all tools `>= 8.0`).
- **Overall fastest:** Claude Code (`56.0s`). **Lowest total tokens:** GitHub Copilot (`77,157T`, `99.1%` cache). **Smallest specs & output:** Codex (`241T`/`200T`, `4,591T` out).

## Tool-Specific Tips

- **Codex (`gpt-6-luna`):** set `model_reasoning_effort = "high"` in `~/.codex/config.toml` for consistent `3/3` strict completion (default `none` can skip closing the spec).
- **Antigravity (`agy`):** pass `--effort low` for `micro`/`small`, `--effort medium` for `medium`, and `--effort high` for `large`/`--escalate` to reduce latency and output tokens without hurting accuracy.
