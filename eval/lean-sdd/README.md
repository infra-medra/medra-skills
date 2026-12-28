# `lean-sdd` eval

Runs real agent sessions on Claude Code and compares arms: `baseline` (no skill), any git ref of the skill, and `local` (your working tree). It is manual: not in `npm test`, CI or the npm package.

```bash
node eval/lean-sdd/run-eval.mjs --tool codex --arms baseline,local --tasks 02 --reps 3   # claude (default) | codex | copilot | agy
node eval/lean-sdd/run-eval.mjs --dry-run                 # how many runs, on what
node eval/lean-sdd/run-eval.mjs --reps 5                  # baseline, latest tag, local
node eval/lean-sdd/run-eval.mjs --arms local --tasks 02,06 --reps 5
```

Needs `claude` (logged in), `python3`, `git` and `tar`. **It spends real usage**: about $0.05–0.15 a run at list price on `claude-sonnet-5-5`, about $5 for 60 runs. `--max-usd` caps each run (default 2), not the total.

Results go to `<tmp>/lean-sdd-eval` (`--out`, outside the repository): `report.md`, `results.json`, and each run's folder and transcript. Finished runs are reused; an arm is keyed by the skill's content, so an edited skill always runs again.

## What it measures

- **Pass**: [hidden checks](hidden) on the code, never shown to the agent. The agent's own report is not used.
- **Stopped to ask**: ended without changing code. Counts as not passed, but read it apart: it is not a wrong answer.
- **Process**, from tool calls that ran: a failing test before the first production edit, `check_spec.mjs` and `review_diff.mjs` runs, whether the final spec is valid under the local `check_spec.mjs`.
- **Cost**: price, tokens, turns.

Runs that crash or hit a usage limit are left out and listed; the command then exits 1.

## Where the tokens go

```bash
node eval/lean-sdd/phases.mjs <out>/<run>.jsonl ...      # one row per phase, summed over the runs given
```

Splits each transcript by phase (skill load, constitution, learnings, `check_spec`, `review_diff`, spec writing, tests, implementation, exploration) into turns, fresh input, output and cache read. Cache read is the context re-read on every turn, so it shows how long a run is, not what one step wrote. Run it on the transcripts of a baseline arm and a skill arm to see which phases the extra cost comes from. It does not run agents and costs nothing.

## Isolation

With `--tool codex|copilot|agy` there is no such switch, so each run gets an empty `HOME` holding only that tool's login files (copied from yours, deleted when the run ends); a globally installed `lean-sdd` cannot reach the baseline. These tools report no price, so cost is `n/a`; read steps, seconds and tokens where given. The process columns (test first, script runs) read Claude Code's tool calls and stay `n/a` elsewhere. Use a different `--out` per tool: `results.json` is overwritten.

`--setting-sources project` keeps the user's installed skills out. Without it, a globally installed `lean-sdd` would reach the baseline. Agents get a fixed list of shell commands; some compound commands are denied, mostly in arms with the skill, which adds a few turns there.

## Tasks

[tasks.mjs](tasks.mjs), with the starting projects in [fixtures](fixtures). Prompts and fixtures 01–03 come from the evals of the original `leansdd-skill` repository; fixture 06 was rebuilt from a solved copy. Task 07 is ours: the risk of 02 in a format `SKILL.md` does not name. Its tasks 04 and 05 only exercise the scripts, which `test/lean-sdd.test.js` covers.

A new task needs a fixture, a hidden check file, and a right and a wrong solution in `test/lean-sdd-eval.test.js`, which proves the checks can tell them apart.

Results: [docs/benchmarks/eval-lean-sdd.md](../../docs/benchmarks/eval-lean-sdd.md).
