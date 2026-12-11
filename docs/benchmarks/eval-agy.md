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
