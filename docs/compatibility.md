# Compatibility with `@medra.dev/flow`

`medra-flow` does not reuse the flow engine. It reimplements the workflow as a self-contained skill. What the two share is the **document format**: a project written by one can be read, validated, gated and archived by the other.

## The contract

The source of truth is `cli/SPEC.md` of `@medra.dev/flow` **2.2.0** (docs format `1`):

| SPEC section | What must be identical |
|---|---|
| §3 Project layout | `docs/config-flow.yaml`, `docs/constitution.md`, `docs/learnings.md`, `docs/specs/<capability>/spec.md`, `docs/changes/<change>/…`, `docs/changes/archive/<YYYY-MM-DD>-<change>/`, `INDEX.md` |
| §4 File formats | Grammar of every document (headings, bold labels, IDs, task lines, evidence lines, review/security report header lines) and the `.medra.yaml` schema |
| §5 Stage documents and gates | Which documents each gate hashes, prerequisites, the phase each gate sets |
| §6 Validation rules | Rule IDs and checks, so a document one engine accepts the other accepts |
| §7 Hashing | SHA-256 over change-relative paths, sorted, `\n` line endings, tasks.md without checkboxes and evidence lines. **Not in the SPEC:** each part is `<path>\n<content>` and the parts are joined with `\n\0\n` (`stageHash` in `cli/src/change.js`) |
| §8 (writers only) | `gate`, `task done`/`block`/`unblock`, `review`, `suite` (fingerprint), `archive` (merge order, byte-for-byte splice, INDEX row), `learn`, `constitution ratify` |

**The flow code is the reference where the SPEC is silent.** Example: flow 2.2.0 writes `verify_fix_rounds` and `last_fix_round_at` to `.medra.yaml` (`verify-fix`, reset by a `verify` request-changes), and §4.10 does not list them. Port from `cli/src/` and add such fields to the conformance fixtures. The hash separator (§7 row above) is another one: without it the skill's hashes would differ and every gate would read `stale` in the other tool.

`catalog-skills/medra-flow/templates/` is a verbatim copy of `plugins/medra/templates/` at flow 2.2.0. It is not edited here: a change to a template is a format change.

## Levels

| Level | Meaning | Supported |
|---|---|---|
| A. Read | medra-flow reads specs, changes and archives that flow wrote | Yes |
| B. Hand-over at a gate | A change moves between the two right after any gate, in either direction, with every gate still `approved` (not `stale`) | Yes |
| C. Hand-over mid-apply | A change moves between the two while tasks are half done | **Yes**, since the engine port: `test_hashes` and `test_snapshots` have one format, so a test locked at red by one engine is guarded by the other, with the same classification, and an authorized edit re-locks for both (`lifecycle.test.js`, "hand-over in the middle of apply") |

## The engine

`catalog-skills/medra-flow/scripts/` is a zero-dependency port of flow 2.2.0's CLI: `lib/core, markdown, documents, specs, change, validate, testdiff, learnings, archive, commands` are flow's modules with their imports rewired, `lib/context.js` keeps the two functions the commands need, and three modules replace flow's runtime npm dependencies (the parsers are pre-bundled via `scripts/build-parsers.mjs` so the skill ships zero dependencies):

| flow dependency | Replaced by | Checked by |
|---|---|---|
| `yaml` | `lib/yaml.js` — bundled from `yaml` (`scripts/build-parsers.mjs`), `stringify` matching `lineWidth: 0` | `test/conformance/yaml.test.js`, against the `yaml` package |
| `picomatch`, `fast-glob`, `ignore` | `lib/glob.js` — bundled from `picomatch` (`scripts/build-parsers.mjs`), with `git ls-files` (or walk) | `test/conformance/glob.test.js`, against `picomatch` |
| `commander` | `scripts/medra.mjs` — lazy-loaded command table with the same verbs, flags, defaults, required options and usage errors | the lifecycle suite's usage cases |

Verbs: `init`, `new`, `track`, `status`, `validate`, `gate`, `task done|block|unblock`, `coverage`, `suite`, `verify-fix`, `review`, `archive`, `learn add|bump|merge|retire|promote|status|candidates`, `constitution ratify`, plus read-only skill helpers `index`, `slice state|req|section|config|tasks|intake`, and `drift`, `preflight` — verify's readiness checks then `suite`, writing nothing `suite` does not — and `agents kiro`, which writes `.kiro/agents/medra-subagent.json` outside `docs/` (keeping flow's `status --json` shape and `docs/` format untouched). Differences by design: `suite` waits for a run of the same change already in flight and, when the last run was green on the same code fingerprint and commands, returns it (`reused: true`, `at`) instead of running again — the recorded `suite` state is the same either way; `init` does not install the Antigravity plugin, and a 1.0 `medra/` project is refused (exit `4`) instead of migrated — run flow once to migrate it.

## What the skill leaves out

flow's orchestration and context-packing helpers do not touch the format, so the skill does without them: `step` (the `SKILL.md` router decides), `context`, `task context`, `handoff` and its `handoff_snapshots` (the coordinator builds the payload; later rounds re-inspect everything), `verify-carry`, `fix`, model routing, batches, the Claude Code guard hook and the Antigravity installer. Instead of `medra context`, the references use cross-platform `medra index` and `medra slice` commands.

## Files only the skill writes

`docs/changes/<change>/handoff.md` is medra-flow's compaction memory: the user's mid-build answers (`## Settled`), sub-agents in flight (`## Dispatched`) and the pause snapshot (`## Pause`). It is not a stage document — flow's `stageDocuments` lists the hashed files explicitly — so writing it never makes a gate `stale`; flow's validation ignores it; `archive` moves it with the change. A change started with flow has none, which the skill reads as "nothing pending". `test/conformance/handoff.test.js` proves this against the flow CLI.

## Optional content the skill adds

- **`## Must never`** in `proposal.md` (between `## Scope` and `## Track`) and in `plan.md` (a free-form section between `## Test Strategy` and `## Decisions`), and **`## External behavior`** in `proposal.md` (between `## Impact` and `## Open Questions`). flow checks the proposal's required headings as an ordered subsequence and allows free-form plan sections in that slot, so both engines validate them; they are tables, with no `**Label:**` lines, because the engine reads `**Track:**`, `**Rationale:**` and `**Security…:**` anywhere in the proposal. An `assumed` external behavior is written with a `[NEEDS CLARIFICATION: …]` marker — flow's existing rule, not a new one — so either engine blocks the gate on it.
- **Plan cold-read reports**, `reviews/<date>-plan-agent-r<N>.md` with `**Stage:** plan`: not recorded with `medra review`, not hashed by any gate, and never picked as the latest verify report.
- **Gate notes on approvals**: `gate --approve --note 'user: "…"'` fills the `note` field flow already writes (`null` without `--note`).

`test/conformance/optional-sections.test.js` proves each one against both engines.

## Rules for the port

- **Preserve what you do not know.** `.medra.yaml` keys medra-flow does not write (`handoff_snapshots`, `test_snapshots`, future keys) are kept exactly when the file is rewritten.
- **Same verbs, flags, exit codes and `--json` shapes** as flow, for the subset implemented. This lets one conformance runner drive both engines with the same arguments.
- **No new required content.** Ideas from other workflows enter as optional sections that flow ignores, and validation rules for them are warnings, never errors.
- **Format versioning.** When flow changes anything in the table above, the docs format version goes up, and medra-flow refuses (exit `4`) a project newer than the format it knows.

## Conformance suite

`npm run test:conformance` runs standalone against `medra-flow`'s bundled engine and devDependencies (`yaml`, `picomatch`) — no `MEDRA_FLOW_BIN` is required. (Benchmarking context footprints with `bench/context.mjs` still uses `MEDRA_FLOW_BIN` when comparing side-by-side against `@medra.dev/flow`.) The conformance suite covers:

- **`lifecycle.test.js`** — a whole change, 49 steps from `init` to `archive` (ratification, four gates with a request-changes, a sub-agent refused at a gate, red/green checkpoints, a tampered test refused then authorized, block/unblock, coverage, suite, a fix round and its limit, two review rounds, learnings, archive, usage errors), on small and large documents.
- **`yaml.test.js`, `glob.test.js`** — the bundled dependency replacements against the `yaml` and `picomatch` packages.
- **`handoff.test.js`** — `handoff.md` never stales a gate.
- **`optional-sections.test.js`** — the optional sections (`## Must never`, `## External behavior`) validate, an `assumed` behavior blocks the gate, and an approval note is kept verbatim.

Every check verifies exit codes, finding `rule` IDs, `docs/` files, and gate hashes (`stale` detection). flow never ships in the package.
