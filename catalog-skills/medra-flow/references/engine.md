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
| `slice intake <change> [--ids T001-T004]` | An implementer's whole intake in one call: task lines, cited requirement blocks, test strategy, `## Settled`, learnings, files, testing config |
| `validate <change> --stage <stage>` · `validate --project <scope>` | Structural and cross-document rules |
| `gate <change> <gate> --approve\|--request-changes --note` | The user's decision and the stage hash |
| `task done <change> <T-ID> --run "<cmd>" [--kind red\|green\|manual]` · `task block\|unblock` | Checkpoints with evidence; blockers |
| `coverage <change>` · `suite <change> [--full]` · `verify-fix <change>` | Scenario coverage; the suite with fingerprint (with `testing.affected`, per `testing.selection`; `--full` forces the whole suite); the one automatic fix round |
| `affected <change>` | The focused test plan for what the change touched, from `testing.affected` (workspaces with a `dotnet` or `angular` strategy): `scope` (`affected` · `none` · `full`), `confidence`, the projects chosen and why, `skipped`, the `commands`. Runs nothing; without `testing.affected` it answers `full` |
| `testmap build [--workspace <root>]` · `testmap status` | Builds the coverage map of the `dotnet` workspaces that set `testmap.projects` (each group of a test project runs under the coverage tool; the executed lines are kept in `.medra-skills/testmap/`), or says whether each map can be used now. A plan then narrows a mapped test project to the groups that ran the changed lines |
| `agents kiro [--force]` | Write `.kiro/agents/medra-subagent.json`, the Kiro agent sub-agents run as: the engine, the test command and checks, read-only git pre-approved, in the format Kiro v2 and v3 both load |
| `preflight <change> [--full]` | Verify's readiness in one call: tasks done, no blocker, tasks valid, deltas merge, then the suite; returns `round`, `diff_base`, `security`, `uncovered` and, with `testing.affected`, `review_suite` (`suite`, `suite_scope`, `suite_ran`, `suite_skipped`) |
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

## Permission prompts

Every engine call is a shell command, so a runtime that asks before each one asks dozens of times per phase — and a prompt the user does not see looks like a hang. Offer the user rules that allow the engine and the git commands that read the repository, once, when they are asked about the same engine or git command a second time, at init, or when they complain about prompts. Write them only on their explicit yes, and say what they allow: the engine runs the test command and every `task done --run "<cmd>"`, so allowing it also allows those commands without a prompt; the git rules match by prefix, so they also let a flag such as `git diff --output=<file>` write a file, and git runs any pager or diff program the repository's own git config names — suitable for a repository they trust.

- **Claude Code:** add to `permissions.allow` in `.claude/settings.local.json` (personal, not committed; create it if missing, keep every other key), with `<skill-dir>` exactly as you call it — relative when the skill is in the project, and also absolute, the form sub-agents use:
  `"Bash(node <skill-dir>/scripts/medra.mjs:*)"`, `"Bash(MEDRA_SUBAGENT=1 node <skill-dir>/scripts/medra.mjs:*)"`.
  Read-only git, which the reviewer and the implementer run for `diff_base` and the diff: `"Bash(git status:*)"`, `"Bash(git diff:*)"`, `"Bash(git log:*)"`, `"Bash(git show:*)"`, `"Bash(git rev-parse:*)"`, `"Bash(git ls-files:*)"` — the set the Kiro agent allows.
  A rule matches the command as written: call the engine with its path, not through a shell variable (`M=…; $M status`), or the rule does not apply and the prompt comes back.
- **GitHub Copilot CLI:** `--allow-tool 'shell(node)'` when starting the session, or approve the engine for the session at the first prompt.
- **Kiro:** sub-agents run as `medra-subagent`, which already allows the engine, the test command and read-only git (`medra agents kiro`, [sub-agents.md](sub-agents.md) §By runtime). The main session needs only `subagent` trusted to dispatch without a prompt: `--trust-tools=subagent` at launch, or "always allow" at the first dispatch; its own engine calls follow the session's settings.

## Model

The workflow's rules hold only as well as the model follows them. On a light model an agent has been seen to tick tasks and write evidence lines by hand instead of calling `task done`, and to present a passing verdict without asking for the gate — the engine then refuses the next phase, but the run is wasted. When the runtime routes automatically (GitHub Copilot's Auto, for example), tell the user once, at init or when you see it happen, to pick the strongest model their plan offers for medra-flow sessions (`--model`, or `/model`).

## Requires

| Needs | For | Without it |
|---|---|---|
| Node.js ≥ 20 | `scripts/medra.mjs` | stop: the state cannot be written safely |
| git | `diff_base`, the suite fingerprint, review diffs | `diff_base: none`; reviewers inspect everything |
| sub-agents | reviewer, security and implementer in a clean context | run them in the main session ([sub-agents.md](sub-agents.md)) |
| a structured question tool | gates | numbered options in chat, wait for an explicit reply |
