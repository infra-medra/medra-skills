# Lean SDD Workflow Reference

Load this file only when you need detailed sizing heuristics, exit criteria, or anti-patterns.

## Sizing Matrix (ATS)

See [ats.md](./ats.md) for the full 6-dimension rubric (`S`, `C`, `X`, `A`, `V`, `R`, each `0|1|2`), Task Readiness checklist (`6/6`), dynamic re-sizing triggers, and Execution Budget.

| Size | ATS Signal | Lean SDD Action |
| :--- | :--- | :--- |
| **Micro** | All dimensions `0` (obvious, zero ambiguity) | Skip spec. Edit, test, summarize. |
| **Small** | Sum `0-3`, no dimension `= 2` | Mini-spec (`Goal`, `AC-*`, `Non-Goals`), direct slice, verify. |
| **Medium** | Sum `4-7` or any dimension `= 2` (non-cross-context) | Full spec (+ `Edge Cases`, `Decisions`, `Verification`), BDD + TDD + review. |
| **Large** | Sum `8-12`, `S=2`, or breaking/architectural `R=2` | Split into sequential `small`/`medium` specs before coding. |

*Note:* file count is not a hard limit, and spec `lines`/`tokens` are operational **warnings** only (`doc_limit`), never sizing criteria.

## Phase Exit Criteria

1. **Context Recall:** Constitution checked; only scoped active learnings loaded (`learn.mjs select`).
2. **Specify:** Goal, numbered `AC-*`, edge cases, and non-goals written; passes `check_spec.mjs`.
3. **Clarify:** Zero blocking ambiguities remain; defaults confirmed or recorded in `Decisions`.
4. **Implement:** Minimal diff covers each slice; spec updated if design reality shifted.
5. **Verify:** Every `AC-*` checked off with command/test output; status updated to `done` or `partial`.
6. **Learn & Compact:** Reusable lessons bumped/added with narrow scope; memory within budget (`<= 15` active / `<= 1,000` est. tokens); candidates surfaced for optional constitution promotion.

## Self-Learning Rules

- **Harvest only reusable signal:** recurring bugs, surprising repo constraints, or explicit user corrections/preferences.
- **Skip noise:** one-off task details, raw test logs, or rules already stated in the constitution.
- **Keep scope narrow:** prefer `paths:` and `stages:` over `all` so future tasks pay zero unnecessary token overhead.
- **Promote at threshold:** when an active entry reaches `>= 3` occurrences (`learn.mjs candidates`), propose moving it into `.sdd/constitution.md` and wait for user approval before promoting.

## Common Anti-Patterns

- **Spec bloat:** Writing essays or pasting full implementation code inside `.sdd/specs/`. Split instead.
- **Learning bloat:** Recording every minor detail until `learnings.md` wastes more context than it saves. Merge or retire aggressively.
- **Ceremony on micro tasks:** Creating a spec to rename a variable or fix a typo wastes tokens.
- **Stale specs:** Shipping code that diverges from `AC-*` without updating the spec.
- **Scope creep:** Refactoring adjacent code not required by any `AC-*`.
- **Silent assumptions:** Guessing on breaking or ambiguous behavior instead of asking once during Clarify.

## Dynamic Model Selection (Cost-First)

Never hardcode a model name inside specs or prompts — supported models vary by tool and plan. At flow start (or per sub-agent dispatch), run:

```bash
node <skill-dir>/scripts/select_model.mjs --phase <phase> --size <size> --models "<comma-list>" --json
```

| Phase / Size | Required Tier | Recommended Effort | Goal |
| :--- | :---: | :---: | :--- |
| `micro` (any phase), `learn`, `constitution`, `verify` (`small`) | 1 (economy/fast) | `low` | Cheapest model capable of routine work |
| `specify` (`small`/`medium`), `clarify` (`small`/`medium`), `implement` (`small`/`medium`), `verify` (`medium`/`large`) | 2 (balanced) | `medium` | Capable engineering first, lowest cost among tier 2+ |
| `specify` (`large`), `implement` (`large`), `clarify` (`large`), or `--escalate` | 3 (frontier) | `high` | Deep reasoning for hard/ambiguous work |

Pass `--pricing-file <json>` to rank models by real `$/1M` input/output rates, or `--probe-cmd "<cmd>"` to discover models from a CLI. If no catalog is available, `select_model.mjs` returns `mode: "inherit"` so the flow continues safely.

## Failure Recovery & Handoff Format

- **Check fails (`check_spec.mjs` / `review_diff.mjs`):** fix the exact reported line/rule (budget trim, missing `AC-*`, or real finding) and re-run once; approved exceptions need an audited reason in `.sdd/review-ignore.json` or `lean-sdd-ignore: <RULE> <reason>`.
- **Blocked after 2 repair attempts:** set `status: partial` in the spec, leave unverified `AC-*` unchecked, write `.sdd/handoff.md`, and surface the exact blocker to the user.
- **Spec drift mid-task:** update the spec before closing so `Goal`, `AC-*`, and `Decisions` match the final diff.
- **Minimal `.sdd/handoff.md` shape:** `spec`, `status`, `done`, `next`, `verify_cmd`, `blockers` (managed by `handoff.mjs`).

## Tracking Token Overhead

When running evals or measuring flow efficiency, tag token usage by phase:
`constitution`, `specify`, `clarify`, `implement`, `verify`, `learn`.
See `evals/README.md` in the skill repository for the tool-agnostic trace format and scorer.
