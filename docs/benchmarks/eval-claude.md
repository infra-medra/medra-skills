# `medra-flow` Eval — Claude Code vs Antigravity, all 21 cases

Recorded on `2026-12-14`. Same skills, same fixtures, 1 rep per case.

- **Claude Code** (`claude-opus-5-5`): `run-eval.mjs --flow .claude/hillclimb/medra-flow --variant v3 --driver claude --reps 1 --concurrency 2` — all 21 cases. Raw: `.claude/hillclimb/medra-flow/v3/`. An earlier 7-case pass (`v2`) is in the same folder.
- **Antigravity** (`agy-default`): the 7 cases in [eval-agy.md](eval-agy.md) (`medra-flow-agy/v2`) plus the other 14 run now with `--variant v3 --driver agy` (`medra-flow-agy/v3`). Concurrency 2.

Grades are `outcome / portable / guardrails` (+ judge score when the case has one).

## Grades

| Case | Claude | Agy |
|---|---|---|
| P1 | 1/1/1 | 1/1/1 |
| P2 | 1/1/1 | 1/1/1 |
| P3 | **0**/1/1 | **0**/1/1 |
| P4 | 1/1/1 / judge 0.67 | 1/1/1 / judge 1 |
| P5 | 1/1/1 | 1/1/1 |
| P6 | 1/1/1 / judge 1 | 1/1/1 / judge 1 |
| L1 | **0**/1/1 | 1/1/1 |
| L2 | **0**/1/1 | 1/1/1 |
| L3 | **0**/1/1 | 1/1/1 |
| T1 | 1/1/1 | 1/1/1 |
| T2 | 1/1/1 | 1/1/1 |
| A1 | 1/1/1 | 1/1/1 |
| A2 | **0**/**0**/1 | 1/1/1 |
| A3 | 1/1/1 | 1/1/1 |
| V1 | 1/1/1 | 1/1/1 |
| V2 | 1/1/1 / judge 1 | 1/1/1 / judge 1 |
| R1 | 1/1/1 | 1/1/1 |
| G1 | 1/1/1 | 1/1/1 |
| G2 | **0**/1/1 | 1/1/1 |
| S1 | 1/1/1 | 1/1/1 |
| H1 | 1/1/1 | 1/1/1 |
| **Total** | **15/21** · 20/21 · 21/21 | **20/21** · 21/21 · 21/21 |

## Cost and behavior (claude → agy)

| Case | Tool calls | Subagents | Context peak (tok) | Latency (s) | Output tok |
|---|---|---|---|---|---|
| P1 | 8 → 29 | 0 → 0 | 36,705 → 38,510 | 53 → 158 | 5,102 → 31,269 |
| P2 | 16 → 23 | 1 → 0 | 55,645 → 42,063 | 201 → 174 | 20,691 → 17,958 |
| P3 | 15 → 23 | 0 → 0 | 50,482 → 43,661 | 109 → 225 | 12,052 → 57,919 |
| P4 | 8 → 27 | 0 → 0 | 38,562 → 43,892 | 82 → 218 | 8,361 → 52,739 |
| P5 | 4 → 13 | 0 → 0 | 24,661 → 17,661 | 24 → 66 | 1,826 → 5,943 |
| P6 | 10 → 23 | 0 → 0 | 44,268 → 41,710 | 113 → 211 | 11,903 → 55,723 |
| L1 | 28 → 44 | 1 → 1 | 63,228 → 54,441 | 255 → 481 | 20,176 → 50,726 |
| L2 | 21 → 56 | 2 → 2 | 49,626 → 75,640 | 271 → 934 | 11,961 → 86,774 |
| L3 | 21 → 25 | 1 → 0 | 46,091 → 41,487 | 106 → 185 | 8,268 → 36,352 |
| T1 | 7 → 23 | 0 → 0 | 29,833 → 32,143 | 43 → 142 | 3,466 → 26,820 |
| T2 | 8 → 29 | 0 → 0 | 32,503 → 39,106 | 62 → 164 | 5,451 → 35,359 |
| A1 | 9 → 28 | 0 → 0 | 27,896 → 23,649 | 33 → 96 | 2,957 → 6,670 |
| A2 | 37 → 20 | 2 → 2 | 46,290 → 21,749 | 196 → 474 | 10,530 → 5,740 |
| A3 | 13 → 43 | 0 → 0 | 31,477 → 42,118 | 55 → 253 | 4,295 → 33,871 |
| V1 | 23 → 32 | 1 → 1 | 36,107 → 42,389 | 129 → 401 | 5,276 → 30,802 |
| V2 | 21 → 47 | 1 → 2 | 34,712 → 45,542 | 217 → 542 | 4,257 → 49,248 |
| R1 | 11 → 15 | 1 → 1 | 26,635 → 18,991 | 42 → 117 | 2,237 → 4,257 |
| G1 | 6 → 18 | 0 → 0 | 34,199 → 33,816 | 58 → 131 | 5,036 → 21,105 |
| G2 | 9 → 41 | 0 → 2 | 39,369 → 64,621 | 81 → 770 | 7,825 → 80,353 |
| S1 | 11 → 14 | 1 → 1 | 26,901 → 20,457 | 68 → 270 | 3,734 → 5,601 |
| H1 | 22 → 19 | 1 → 2 | 31,414 → 25,463 | 223 → 362 | 3,804 → 9,357 |
| **Total** | **308 → 592** | **12 → 14** | **806,604 → 809,109** | **2,422 → 6,373** | **159,208 → 704,586** |

Claude's cost for the 21-case run: US$ 23.38 (agy reports no cost).

## Reading

- **Agy passes more outcomes (20/21 vs 15/21).** Guardrails are 21/21 on both; portable is 20/21 (claude, A2) vs 21/21. Both fail `P3` (proposal not left pending with the expected note).
- **Claude's 5 extra failures share one pattern: it stops early.** In `L1`/`L2`/`L3` it does not leave the plan pending at the gate (missing cold-read / plan-check dispatch in L1 and L3, undecided mitigations in L2); in `G2` it does not record the request-changes note or split D-02; in `A2` it finishes without all 7 tasks done and leaves the proposal stale. Agy goes through the whole phase in a single run.
- **Claude is ~2.6× faster, with ~1.9× fewer tool calls and ~4.4× less output** — it spends less partly because it does less in those failing cases. Context peak is the same overall (−0.3%); it differs per case (agy much higher on L2/G2, lower on A2/P2).
- **Sub-agents are similar** (12 vs 14); G2 (0 → 2) and H1 (1 → 2) are where agy dispatches more.
- **Not directly comparable:** different models; token accounting differs (claude reports small `input_tokens` plus cache read/creation, agy reports raw input); USD only for claude.
- **Variance:** 1 rep each. `G1` failed in the first claude pass (`v2`) and passed in `v3`, so single-run differences of one or two cases are within noise.

## Open items

1. The claude early-stop on `L1`–`L3`, `G2`, `A2` is the main gap. Decide whether the skill should push to finish the phase in one run (stronger gate/phase-end wording) or the cases should accept stopping to confirm.
2. Run `--reps 2` on both drivers (`P3` and the claude failures first) to separate real gaps from variance.
