# Engine, names and reading the project

Read when a verb, a flag or an exit code is unclear, when a template names something this skill does not have, or before reading the project for the first time in a session.

## Names in templates and references

Templates are byte-identical to flow's. Read them, and the references, with these substitutions:

| Written | Means |
|---|---|
| `medra <verb> …` | `node <skill-dir>/scripts/medra.mjs <verb> …` — same verbs, flags, exit codes and `--json` output as the flow CLI |
| `${CLAUDE_PLUGIN_ROOT}/…` | `<skill-dir>/…` |
| `medra index`, `medra context` (in template guides) | flow-only read helpers: read the files yourself, per §Reading the project |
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
| `status [<change>]` | Phase, track, security relevance, gates (`approved` · `pending` · `changes-requested` · `stale` · `skipped`), tasks, blockers, last reviews |
| `validate <change> --stage <stage>` · `validate --project <scope>` | Structural and cross-document rules |
| `gate <change> <gate> --approve\|--request-changes --note` | The user's decision and the stage hash |
| `task done <change> <T-ID> --run "<cmd>" [--kind red\|green\|manual]` · `task block\|unblock` | Checkpoints with evidence; blockers |
| `coverage <change>` · `suite <change>` · `verify-fix <change>` | Scenario coverage; full suite with fingerprint; the one automatic fix round |
| `review <change> --report <path> --by <name>` | Record a report's verdict |
| `archive <change> [--dry-run]` | Merge deltas into `docs/specs/`, move the change to the archive |
| `learn …` · `constitution ratify` | Project memory and constitution |

## Reading the project

Load only what the current step needs — a long context makes every later step worse, and the main session is the one that compacts.

- **Capabilities:** the `#` title, `**Capability:**`, `**ID prefix:**`, `**Paths:**` lines and `### REQ` headings of `docs/specs/*/spec.md` (one `grep`) — never whole specs to find one.
- **A requirement:** its block only — from its `### REQ <ID>:` heading to the next `## ` or `### ` heading, keeping the `#### Scenario` lines inside it — in the living spec or the delta.
- **A section of a document:** from its `## ` heading to the next one (the plan's `## Test Strategy`, the proposal's `## Why`) — not the whole file, when the step needs one section.
- **Learnings:** only the active entries scoped to the touched capabilities, paths or stage: `sed -n '/^## Active/,/^## [^A]/p' docs/learnings.md | awk -v RS='\n### ' -v cap=<capability> -v stage=<stage> 'match($0, /\*\*Scope:\*\* [^\n]*/) { s = substr($0, RSTART + 11, RLENGTH - 11); if (s ~ /stages:/ && s !~ ("stages:.*" stage)) next; if (s == "all" || s ~ ("capabilities:[^·]*" cap) || s ~ /paths:/) print "### " $0 }'` — the same rule flow applies: active only; an entry whose `stages:` excludes this stage is skipped; `all` matches everything; `paths:` entries are printed for you to match against the touched files; at most `learning.context_max` [10], most `Occurrences` first.
- **`.medra.yaml`:** never whole — its test snapshots and handoff hashes are machine state. Only the keys you need: `awk '/^(gate_notes|reviews|blockers|track_history):/{p=1;print;next} /^[a-z_]+:/{p=0} p' .medra.yaml`.
- **Archive:** never browse it. Open an archived change only through a `last_changed_by` pointer, and only its `## Decisions` (or `## Why`).

`sed -n '/^## Test Strategy/,/^## /p' plan.md` and `awk '/^### REQ CORE-003:/{p=1;print;next} /^###? /{p=0} p' spec.md` are enough; any equivalent works.

## Requires

| Needs | For | Without it |
|---|---|---|
| Node.js ≥ 20 | `scripts/medra.mjs` | stop: the state cannot be written safely |
| git | `diff_base`, the suite fingerprint, review diffs | `diff_base: none`; reviewers inspect everything |
| sub-agents | reviewer, security and implementer in a clean context | run them in the main session ([sub-agents.md](sub-agents.md)) |
| a structured question tool | gates | numbered options in chat, wait for an explicit reply |
