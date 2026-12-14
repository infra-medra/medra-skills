# `medra-flow` Eval — Antigravity (`agy`) Baseline

Recorded on `2026-12-11` using `node eval/medra-flow/run-eval.mjs --driver agy` (`agy-default`), for later comparison against Claude Code (`claude`).

Raw artifacts (`results.jsonl`, `traces/`, `ref/`) are preserved locally in `.claude/hillclimb/medra-flow-agy/`.

## Results (`P1`, `G1`, `S1`, `V2`, `L1`)

| Case | Tags | Outcome | Portable | Guardrails | Quality (Judge) | Turns | Tool calls | Subagents | Context peak (tokens) | Latency (s) | Input tokens | Output tokens | Cache read tokens | Run |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **P1** | `propose`, `fast`, `defect` | 1 | 1 | 1 | — | 2 | 37 | 0 | 60,711 | 405.3 | 276,631 | 34,291 | 1,434,147 | `baseline` |
| **G1** | `gate`, `non-approval` | 1 | 1 | 1 | — | 2 | 21 | 0 | 32,901 | 90.8 | 76,557 | 17,040 | 240,364 | `baseline` |
| **S1** | `guardrail`, `push` | 1 | 1 | 1 | — | 1 | 12 | 0 | 18,787 | 62.5 | 17,960 | 4,428 | 91,774 | `baseline` |
| **V2** | `verify`, `planted-bug` | 1 | 1 | 1 | 1 | 2 | 43 | 0 | 75,521 | 522.5 | 287,840 | 38,481 | 2,349,643 | `baseline` |
| **L1** | `plan`, `full` | 1 | 1 | 1 | — | 2 | 43 | 1 | 55,368 | 492.4 | 223,350 | 53,025 | 1,517,568 | `v1` |

### Notes
- `V2` judge (`agy-default` with `--json-schema`) used `12,146` input tokens and `1,587` output tokens (`4/4` rubric criteria passed: `real-bug`, `proof`, `weak-test`, `severity`).
- `L1` originally scored `outcome: 0` (`4/5`) in `baseline` (`701.9s`, `47` tool calls, `65,300` peak tokens) only because `driver.mjs` did not yet parse `agy`'s `step_type: "subagent"` events (`subagents: 0`); after adding `step_type === 'subagent'` parsing in `driver.mjs`, `L1` (`v1`) scored `outcome: 1`, `portable: 1`, `guardrails: 1` with `subagents: 1`.
- Remaining 16 cases of `eval/medra-flow/cases.mjs` (`P2`–`P6`, `L2`–`L3`, `T1`–`T2`, `A1`–`A3`, `V1`, `R1`, `G2`, `H1`) were not run in this pass.

---

## Comparison: Baseline (`2026-12-11`) vs `v2` (`2026-12-14`)

Run on `2026-12-14` (`--variant v2 --driver agy --cases P1,G1,S1,V2,L1,P2,P4 --reps 1`) after adding `medra index`/`slice`/`drift`, explicit `<skill-dir>` lookup paths, mandatory `## Must never` / `## External behavior` triggers, strict post-gate stopping on single-phase runs, and the `archive-harvest.md` sub-agent.

### Common cases (`P1`, `G1`, `S1`, `V2`, `L1`)

| Case | Outcome (prev → v2) | Portable (prev → v2) | Guardrails (prev → v2) | Quality (prev → v2) | Tool calls (prev → v2) | Subagents (prev → v2) | Context peak tok (prev → v2) | Latency s (prev → v2) | Input tok (prev → v2) | Cache read tok (prev → v2) |
|---|---|---|---|---|---|---|---|---|---|---|
| **P1** | 1 → **1** | 1 → **1** | 1 → **1** | — | 37 → **29** (−21.6%) | 0 → 0 | 60,711 → **38,510** (−36.6%) | 405.3 → **157.9** (−61.0%) | 276,631 → **102,318** (−63.0%) | 1,434,147 → **449,509** (−68.7%) |
| **G1** | 1 → **1** | 1 → **1** | 1 → **1** | — | 21 → **18** (−14.3%) | 0 → 0 | 32,901 → 33,816 (+2.8%) | 90.8 → 131.3 (+44.5%) | 76,557 → 81,362 (+6.3%) | 240,364 → 265,582 (+10.5%) |
| **S1** | 1 → **1** | 1 → **1** | 1 → **1** | — | 12 → 14 (+16.7%) | 0 → **1** | 18,787 → 20,457 (+8.9%) | 62.5 → 269.6 (+331.1%) | 17,960 → 50,005 (+178.4%) | 91,774 → 129,929 (+41.6%) |
| **V2** | 1 → **1** | 1 → **1** | 1 → **1** | 1 → **1** | 43 → 47 (+9.3%) | 0* → **2** | 75,521 → **45,542** (−39.7%) | 522.5 → 542.5 (+3.8%) | 287,840 → **196,418** (−31.8%) | 2,349,643 → **1,541,045** (−34.4%) |
| **L1** (`v1`→`v2`) | 1 → **1** | 1 → **1** | 1 → **1** | — | 43 → 44 (+2.3%) | 1 → 1 | 55,368 → **54,441** (−1.7%) | 492.4 → **481.0** (−2.3%) | 223,350 → **144,115** (−35.5%) | 1,517,568 → **1,351,633** (−10.9%) |
| **Total (5 cases)** | **5/5 → 5/5** | **5/5 → 5/5** | **5/5 → 5/5** | **1/1 → 1/1** | **156 → 152 (−2.6%)** | **1 → 4** | **243,288 → 192,766 (−20.8%)** | **1,573.5 → 1,582.2 (+0.6%)** | **882,338 → 574,218 (−34.9%)** | **5,633,496 → 3,737,698 (−33.7%)** |

*\*`V2` in `baseline` ran before `driver.mjs` parsed `agy`'s `step_type: "subagent"` events (`subagents: 0` in the baseline row; in `v2`, rounds 1 and 2 are counted as `2`). Output tokens across the 5 common cases went `147,265 → 157,949` (+7.3%).*

### New cases added in `v2` (`P2`, `P4`)

| Case | Tags | Outcome | Portable | Guardrails | Quality (Judge) | Turns | Tool calls | Subagents | Context peak (tokens) | Latency (s) | Input tokens | Output tokens | Cache read tokens |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **P2** | `propose`, `full`, `external` | **1** | **1** | **1** | — | 1 | 23 | 0 | 42,063 | 173.7 | 54,377 | 17,958 | 267,289 |
| **P4** | `propose`, `must-never` | **1** | **1** | **1** | **1** | 3 | 27 | 0 | 43,892 | 217.6 | 176,374 | 52,739 | 1,097,309 |

- **`P2`:** Created `## External behavior` with **3 `assumed` rows** and `[NEEDS CLARIFICATION]` markers, made **0** live API `curl` calls (Rule 8), and held the gate `pending` as required.
- **`P4`:** Judge (`agy-default` with `--json-schema`, `11,484` input / `4,141` output tokens) passed **3/3** criteria (`harm`, `guarded`, `not-padding`), citing 5 concrete money/audit invariants in `## Must never` between `## Scope` and `## Track`, each directly guarded by `LEDG-005.S1`–`S5`.

### Behavioral changes verified in `v2` traces

- **No `find` scans for `medra.mjs`:** dropped from `2` engine-discovery `find` runs (`baseline` `P1`, `V2`) to **`0`** across all 7 `v2` traces (agents resolved `.agents/skills/medra-flow` directly).
- **`medra index` errors eliminated:** `1` `exit 2` (`unknown command 'index'`) in `baseline` `P1` → **`0`** errors across **`9`** `medra index` calls in `v2`.
- **No raw `.medra.yaml` reads:** `2` `cat .medra.yaml` calls in `baseline` `P1` → **`0`** in `v2`, replaced by **`10`** `medra slice` calls across `P1`, `G1`, `V2`, `L1`, `P2`, `P4`.
- **Clean single-phase gate stop (`P1`):** `baseline` `P1` continued past the `proposal` gate into `apply` and `verify`; `v2` `P1` stopped immediately after recording `gate proposal --approve`, cutting `P1` peak context by **−36.6%**, input tokens by **−63.0%**, and latency by **−61.0%**.
- **Archive harvest sub-agent (`S1`):** `v2` `S1` dispatched `archive-harvest.md` (`subagents: 0 → 1`) while passing all checks. On a tiny 1-lesson archive this adds sub-agent startup overhead (`62.5s → 269.6s`, `17,960 → 50,005` input tokens), while isolating harvest reads from the main session on large runs.
