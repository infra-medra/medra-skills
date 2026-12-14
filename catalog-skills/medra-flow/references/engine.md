# Engine, names and reading the project

Read when a verb, a flag or an exit code is unclear, when a template names something this skill does not have, or before reading the project for the first time in a session.

## Names in templates and references

Templates are byte-identical to flow's. Read them, and the references, with these substitutions:

| Written | Means |
|---|---|
| `medra <verb> …` | `node <skill-dir>/scripts/medra.mjs <verb> …` — same verbs, flags, exit codes and `--json` output as the flow CLI |
| `${CLAUDE_PLUGIN_ROOT}/…` | `<skill-dir>/…` |
| `medra context` (in template guides) | flow-only read helper: read the slices yourself, per §Reading the project |
| `medra index` (in template guides) | `medra index [--learnings <caps>] [--paths <globs>] [--stage <stage>] --json` |
| `/medra:<command>` (in a finding's remediation) | this skill's phase of that name — the engine's messages are flow's, word for word |

`<skill-dir>` is the directory holding `SKILL.md`; references and templates resolve from it, never from the project. Project paths resolve from the project root (the nearest ancestor with `docs/config-flow.yaml`). Pass `--json` to every verb and read `ok` and `findings`.

## Exit codes

| Exit | Meaning | Your move |
|---|---|---|
| `0` | ok | continue |
| `1` | refused | fix what each `error` finding names, retry |
| `2` | usage error | a defect: stop and report command, exit code, stderr |
| `3` | archive conflict | [archive.md](archive.md) §Conflicts |
| `4` | environment (not a medra project, a missing file, a test command not found, the 1.0 `medra/` layout) | stop and tell the user |

## Verbs

| Verb | Use |
|---|---|
| `init` · `new <change> [--track fast\|full]` · `track <change> fast\|full --reason` | Scaffold; create a change; change its track |
| `status [<change>]` · `index` · `drift` | Phase, gates, tasks; capability & active learnings index; reverse spec drift |
| `slice state\|req\|section\|config\|tasks` | Read-only slices of `.medra.yaml` (safe fields), REQ blocks, sections, config keys or tasks |
| `validate <change> --stage <stage>` · `validate --project <scope>` | Structural and cross-document rules |
| `gate <change> <gate> --approve\|--request-changes --note` | The user's decision and the stage hash |
| `task done <change> <T-ID> --run "<cmd>" [--kind red\|green\|manual]` · `task block\|unblock` | Checkpoints with evidence; blockers |
| `coverage <change>` · `suite <change>` · `verify-fix <change>` | Scenario coverage; full suite with fingerprint; the one automatic fix round |
| `review <change> --report <path> --by <name>` | Record a report's verdict |
| `archive <change> [--dry-run]` | Merge deltas into `docs/specs/`, move the change to the archive |
| `learn …` · `constitution ratify` | Project memory and constitution |

## Reading the project

Load only what the current step needs — a long context makes every later step worse, and the main session is the one that compacts.

- **Capabilities & active changes:** `medra index --json` — titles, `**Capability:**`, `**ID prefix:**`, `**Paths:**`, requirement headings, `retired` IDs, `next_id` and active changes, without reading whole specs.
- **A requirement block:** `medra slice req <ID> [--change <change>] --json` — from `### REQ <ID>:` to the next heading, keeping its scenarios (checks the change's deltas first with `--change`, then living specs).
- **A section of a document:** `medra slice section <file> "<Heading>" [--to-end] --json` — exact heading through its body, stopping before the next heading of same or higher level (or EOF with `--to-end`).
- **Config key / tasks:** `medra slice config <key> --json` and `medra slice tasks <change> [--ids T001-T004] [--open] --json`.
- **Learnings:** `medra index --learnings <cap1,cap2> [--paths <glob1,glob2>] --stage <stage> --json` — active entries only, honors `stages:`, keeps `all`, matches capabilities or `paths:` globs, sorted by `Occurrences`, capped at `learning.context_max` [10].
- **`.medra.yaml`:** never whole (never `cat .medra.yaml`) — its test snapshots and handoff hashes are machine state. Use `medra slice state <change> --json` for `diff_base`, `verify_fix_rounds`, `gate_notes`, `reviews`, `blockers` and `track_history`.
- **Archive:** never browse it. Open an archived change only through a `last_changed_by` pointer, and slice `## Decisions` (or `## Why`) via `medra slice section <file> "<Heading>" --json`.

Any equivalent targeted read works when needed, and `medra index` / `medra slice` work identically across Linux, macOS and Windows.

## Requires

| Needs | For | Without it |
|---|---|---|
| Node.js ≥ 20 | `scripts/medra.mjs` | stop: the state cannot be written safely |
| git | `diff_base`, the suite fingerprint, review diffs | `diff_base: none`; reviewers inspect everything |
| sub-agents | reviewer, security and implementer in a clean context | run them in the main session ([sub-agents.md](sub-agents.md)) |
| a structured question tool | gates | numbered options in chat, wait for an explicit reply |
