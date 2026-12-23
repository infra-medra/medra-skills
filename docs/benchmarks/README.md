# Benchmarks

Live evals: [medra-flow on Claude Code](eval-claude.md), [medra-flow on Antigravity](eval-agy.md), [lean-sdd against no skill](eval-lean-sdd.md).

## Context — flow 2.2.0 vs medra-flow 0.1.0

Raw results: [context.md](context.md) (small project, ~8 KB of code), [context-40kb.md](context-40kb.md) (~40 KB of code, flow's own stress size) and [context-large.md](context-large.md) (large docs: 30-requirement living specs, 7-article constitution, 12-decision plan, 8-threat model, 10 active lessons). Re-run with:

```bash
MEDRA_FLOW_BIN=../harness/cli/bin/medra.js [TLC_SKILL_DIR=…/tlc-spec-driven] npm run bench:context
node bench/context.mjs --code-kb 40 --out docs/benchmarks/context-40kb.md
node bench/context.mjs --large --out docs/benchmarks/context-large.md
```

### Method

One fixture project, driven through the real flow CLI stage by stage: a full-track, security-relevant change with 2 capabilities, 1 delta (1 ADDED and 1 MODIFIED requirement, 5 scenarios), a contract, a threat model and 8 tasks checkpointed red/green for real. At each stage the script adds up the bytes that enter **each agent's** context — main session and every sub-agent — in five kinds:

| Kind | What |
|---|---|
| `always` | descriptions the runtime lists at session start |
| `instructions` | command skill / `SKILL.md`, pipelines and references, agent files, handoffs, templates |
| `project` | docs and code the instructions say to read |
| `tool` | CLI / engine / git output — flow's `step --json` and compiled `--md` packs included, measured from the real CLI |
| `handoff` | a sub-agent's answer back to the main session (estimated at 400 B) |

flow is measured from what its CLI actually emits plus the files its skills and pipelines say to load. medra-flow is measured from what `SKILL.md` and its references say to read — where a reference gives a slicing recipe (`awk`/`sed`/`grep`), the benchmark runs that exact recipe on the fixture and measures its output; its engine keeps flow's verbs and JSON, so a shared verb's output is measured on flow. Documents an agent writes are the same in both and are left out. Tokens ≈ bytes / 4.

**Limits.** It is a static model: "read X" counts X whole, once. A real agent reads more or less, re-reads, and pays for its own reasoning, tool-call framing and the system prompt — none of it here. The fixture project is small; in a large repo, project reads grow for both. Confirm the decisions below with a live A/B (same change, both tools, compare `/context` or API usage).

### Results

Five medra-flow versions: **v0** = first port; **v1** = changes 1 and 2 below (implementer sub-agent, 3.8 KB router); **v2** = v1 + changes 3 and 5 (slices; the implementer reads the apply learnings, as in flow); **v3** = v2 + the seven ideas taken from tlc-spec-driven (see [below](#v3--ideas-from-tlc-spec-driven)), which buy assertiveness with context; **v4** = v3 + cross-platform engine slices (`medra index` / `medra slice`), `archive-harvest` sub-agent (change 4), and stricter `propose`/gate rules.

**Whole change, every context**

| Project | flow 2.2.0 | v0 | v1 | v2 | v3 | **v4** | v4 vs flow |
|---|---:|---:|---:|---:|---:|---:|---:|
| small, 8 KB code | 250 KB · 64k tok | 211 KB | 197 KB | 195 KB | 217 KB | **234 KB · 60k tok** | **−6%** |
| small, 40 KB code | 327 KB · 84k tok | 286 KB | 272 KB | 269 KB | 291 KB | **309 KB · 79k tok** | **−6%** |
| large docs, 8 KB code | 310 KB · 79k tok | — | 248 KB | 233 KB | 265 KB | **282 KB · 72k tok** | **−9%** |

**Main session, continuous run** (the session that compacts)

| Project | flow | v0 | v1 | v2 | v3 | **v4** | v4 vs flow |
|---|---:|---:|---:|---:|---:|---:|---:|
| small, 8 KB code | 74 KB | 97 KB | 76 KB | 73 KB | 78 KB | **76 KB** | **+3%** |
| small, 40 KB code | 74 KB | 119 KB | 77 KB | 73 KB | 78 KB | **76 KB** | **+3%** |
| large docs | 99 KB | — | 108 KB | 89 KB | 94 KB | **89 KB** | **−10%** |

**Project reads** (docs and code an agent reads itself; flow also receives slices inside its `step` packs, counted as tool output)

| Project | flow | v1 | v2 | v3 | **v4** |
|---|---:|---:|---:|---:|---:|
| small | 21 KB | 36 KB (+72%) | 30 KB (+44%) | 36 KB (+74%) | **27 KB (+30%)** |
| large docs | 54 KB | 85 KB (+56%) | 66 KB (+22%) | 84 KB (+53%) | **55 KB (+1%)** |

**Other**

| | flow | medra-flow v4 |
|---|---:|---:|
| Tool output, large docs | 80 KB | 58 KB (−28%) |
| Instructions | 171 KB | 167 KB (−3%) |
| Largest single context, large docs (propose / plan / apply / verify) | 48.7 / 46.3 / 22.7 / 40.3 KB | 30.3 / 32.6 / 18.2 / 33.1 KB |
| Security sub-agent, plan / verify (small) | 36.5 / 35.3 KB | 17.1 / 22.7 KB |
| `SKILL.md` router | — | 4.6 KB (tlc: 18.6 KB) |
| Instructions vs tlc-spec-driven 5.1 (measured at v2) | — | 49 KB (tlc: 111 KB) |

### What it says

1. **medra-flow spends 6–9% less context than flow over a whole change** (v2: 18–25%; v3: 11–14%; v4 trades +17 KB total across sub-agents for cross-platform `medra slice`/`index` JSON envelopes and the `archive-harvest` sub-agent), and the gap widens as the project's documents grow. It comes from not having the `step` compiler (tool output −28% on large docs), one description at session start instead of eleven, a 4.6 KB router, leaner sub-agents (flow's security agent loads 7.3 KB of persona and a 5.7 KB handoff contract before the change), and reading slices.
2. **The main session is smaller than flow's on large docs (−10%)** (v4: +3% on small, −10% on large docs; v3 was +5% to −5%), where v0 was +32% to +62%: apply runs in implementer sub-agents (v1), phases use `medra slice` / `medra index` (v2/v4), and archive harvest now runs in a sub-agent (`archive-harvest.md`, v4). It no longer grows with the size of the code.
3. **Slices matter with real documents, not toy ones**: on the small project they save 5 KB; on the large one, 19 KB in total and 18 KB in the main session. The biggest single gain is propose (49 → 30 KB): a 13 KB living spec becomes its 0.4 KB requirement block.
4. **Project reads now match flow on large docs (+1%)**: replacing POSIX `awk`/`sed`/`grep` recipes with `medra slice` and `medra index` moves slice payloads into structured JSON tool output (`tool`) while bringing raw `project` reads down from 84 KB (v3) to 55 KB (v4, vs flow's 54 KB).
5. **Learnings now follow flow's rule** (active only; `stages:` honored; `all` everywhere; capability or path match; at most `learning.context_max`). Since v4, `medra index --learnings` executes this rule in Node using the bundled `picomatch` matcher instead of an `awk` pipeline, matching `paths:` globs and `context_max` deterministically across platforms.

### Changes, by measured gain

| # | Change | Status |
|---|---|---|
| 1 | **apply through an implementer sub-agent per batch** (`references/implementer.md`), inline up to `apply.inline_max_tasks`, batches of `apply.batch_max_tasks` — flow's own config keys | **done (v1)**: main session at apply 29.8 → 11.3 KB |
| 2 | **Slim `SKILL.md` to a ~4 KB router**, engine tables in `references/engine.md` on demand | **done (v1)**: 8.4 → 3.8 KB (4.6 KB in v4) per phase load |
| 3 | **Read slices, not files**: requirement blocks, plan from `## Test Strategy`, threat-model `## Mitigations`, config `testing`, scoped learnings, safe fields of `.medra.yaml`, proposal sections | **done (v2/v4)**: large docs −18 KB main session at v2, cross-platform `medra slice` in v4; every recipe executed by `test/slices.test.js` |
| 4 | **archive harvest in a sub-agent** (`references/archive-harvest.md`) | **done (v4)**: main session continuous run on large docs 93.5 → 88.6 KB (−10% vs flow); archive stage total +5.6 KB (sub-agent instructions in a thrown-away context) |
| 5 | **Scoped learnings for the implementer**, as flow does, with flow's selection rule | **done (v2/v4)**: fidelity; +1.5 KB per batch; deterministic `medra index --learnings` in v4 |

### v4 — cross-platform engine slices & archive harvest sub-agent

- **Engine helpers (`medra index`, `medra slice`, `medra drift`):** eliminate `awk`/`sed`/`grep` portability issues on Windows, resolve `retired` IDs via `next_id`, filter `paths:`-scoped learnings via `picomatch`, and strip `test_snapshots`/`test_hashes` when reading `.medra.yaml`. Static continuous main-session footprint drops `77.5 → 75.5 KB` (small) and `93.5 → 88.6 KB` (large docs, **−10% vs flow**).
- **`archive-harvest.md` sub-agent:** moves post-archive review inspection and learnings compaction out of the main window (+9.2 KB small / +12.2 KB large in a thrown-away context, saving main-session accumulation at the end of a long run).
- **Live Antigravity validation:** see [eval-agy.md](eval-agy.md) (`v2` vs `baseline`/`v1`: 7/7 pass, common-case main-session context peak −20.8%, input tokens −34.9%).

### v3 — ideas from tlc-spec-driven

Seven ideas from tlc-spec-driven 5.1, kept inside flow's format (each optional section is proven accepted by flow's own `validate` in `test/conformance/optional-sections.test.js`):

| # | Idea | Where | Measured cost |
|---|---|---|---|
| 1 | Implicit-requirements sweep (validation, partial failure, idempotency, authz, concurrency, data lifecycle, observability, dependency failure, state transitions) | `propose.md` | +2.4 KB at propose, with 2 and 5–6 below |
| 2 | Verifier reports a critical or major finding only with proof (diff, engine output, or a throwaway probe outside the repo) | `reviewer-check.md` | +0.6 KB per verify round |
| 3 | Approvals recorded with the user's words: `gate --approve --note 'user: "…"'` | `gate.md` | ~0 |
| 4 | An approval authorizes local work only; push, deploy, publish, shared databases need an explicit go | `SKILL.md` rule 8 | +0.3 KB per phase load |
| 5 | Optional `## Must never` in the proposal (each item guarded by a scenario) and in the plan (the mechanism) | `propose.md`, `plan.md` | see 1 |
| 6 | Optional `## External behavior` in the proposal; an `assumed` source is an open `[NEEDS CLARIFICATION]`, so `validate` blocks the gate | `propose.md`, `plan.md` | see 1 |
| 7 | Cold read of the plan by a sub-agent that never saw the conversation: false claims about the code, undecided choices, unreached scenarios | `plan-check.md` | **+14 KB (small) / +25 KB (large docs)** in a sub-agent; the main session at plan grows 2.6 KB with 5–6; skipped on small plans |

Item 7 is nearly all of the cost, and it is spent in a thrown-away context. The conformance test for item 3 also caught a real byte difference — the YAML writer double-quoted a note that holds `"`, where flow's `yaml` single-quotes it — now fixed and in the YAML oracle test.

Re-run the benchmark after each change; the numbers above are the baseline.
