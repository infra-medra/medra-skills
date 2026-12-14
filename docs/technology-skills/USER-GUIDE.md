# Technology Skills — User Guide

`medra-skills` installs two kinds of skills:

- **Bundled medra skills** (`medra-flow`, `medra-review`, `medra-security`, `medra-spec-sync`): `list`, `install`, `uninstall`, `status`, `doctor`. Unchanged; nothing below is needed to use them.
- **Technology skills** from external sources (vendors and communities): the `tech`, `stack` and `profile` commands, described here. **Experimental.**

Every external skill is validated before it reaches an agent: own checks, an open-source scanner that runs on your machine ([Cisco AI Defense skill-scanner](https://github.com/cisco-ai-defense/skill-scanner)) and a policy. Nothing is installed without a plan you confirm with `--yes`.

## 1. Setup (once)

```bash
medra-skills tech doctor            # git, scanner and policy
```

| Need | Why | How |
|---|---|---|
| `git` | Fetch skills from git sources at a pinned commit | Any recent git on `PATH` |
| Cisco skill-scanner | Required by the default policy: without a successful scan, external skills are **blocked**. Free, open source (Apache-2.0), runs locally: no account, nothing leaves your machine | `pipx install cisco-ai-skill-scanner` (or `uv tool install …`, `pip install …`); needs Python 3.11–3.14; puts `skill-scanner` on `PATH` |

Scanner configuration (`~/.medra-skills/config.json`):

```json
{ "security": { "scanners": { "cisco-skill-scanner": { "command": "skill-scanner", "timeout_ms": 180000, "behavioral": true } } } }
```

`command` may be a binary name or path, or an argument array. `severity_overrides` re-rates scanner rules (`[]` keeps the scanner's own severities; the default re-rates `COMMAND_INJECTION_JS_CHILD_PROCESS` to medium — see [SECURITY.md §3.4](SECURITY.md#34-normalization-and-re-rating)). Only offline analyzers are used; the scanner's LLM, VirusTotal, AI Defense and OSV options are never enabled.

## 2. Discover

```bash
medra-skills tech list                       # 111 technologies, and which have a vetted skill
medra-skills tech search spring              # by name, alias or category
medra-skills tech info aspnetcore            # candidate skills, source, trust
medra-skills tech info dotnet-skills/csharp-expert   # fetches: commit, license, format check
medra-skills tech sources list
medra-skills tech sources show vercel-agent-skills   # every skill a source offers at its current commit
```

A **spec** names what to install: a technology (`dotnet`), `<source>/<skill>` (`dotnet-skills/csharp-expert`) or `<source>:<path>` (`dotnet-skills:plugins/dotnet/skills/msbuild`).

Technologies with no vetted skill (for example Angular, Node.js, Redis today) say so; nothing is invented.

## 3. Install

```bash
medra-skills tech add aspnetcore --agent claude                 # prints the plan, installs nothing (exit 3)
medra-skills tech add aspnetcore --agent claude --yes           # validates and installs
medra-skills tech add csharp efcore --agent claude,cursor --yes
medra-skills tech add aspnetcore --agent copilot --with-deps --yes   # + related technologies (.NET, C#)
medra-skills tech add react --all-agents --global --yes         # every agent detected on this machine, user scope
```

- `--agent claude|kiro|antigravity|copilot|cursor` (comma list) or `--all-agents` (detected ones). Always explicit.
- Scope: project (default, under the current directory or `--dir`) or `--global`.
- The plan shows each skill, its source and commit, the trust level, the target folders, warnings (for example Cursor and Copilot also read `.claude/skills` and would see a skill twice) and the security policy and scanner that will run.
- A skill whose `name` differs from its source folder is installed under its `name`, so every agent accepts it.
- One run is all-or-nothing: if any skill is blocked or needs approval, nothing is written. If a write fails, every target is restored.
- Never overwritten: bundled medra skills, folders you wrote by hand, skills installed by other tools, and installed skills you edited (unless `--force`).

| Exit | Meaning |
|---|---|
| 0 | done (or already up to date) |
| 1 | refused or blocked |
| 2 | usage error |
| 3 | needs confirmation (`--yes`) or approval (`tech approve`) |
| 4 | environment (git, scanner, files) |

## 4. Security

```bash
medra-skills tech scan dotnet-skills/msbuild          # validate without installing
medra-skills tech scan --installed                    # re-validate what is installed
medra-skills tech approve awesome/x --reason "reviewed the external links in references/"
medra-skills tech add x --agent claude --security strict --yes
```

Default policy `standard`:

| Result | Outcome |
|---|---|
| critical or high finding | blocked |
| medium or unclassified finding, unknown or non-permissive license | needs approval |
| low / info | allowed, recorded |
| scanner missing, failed, timed out, or output not recognised | **blocked** |

`strict` also blocks medium findings and asks approval for low findings and community sources. An approval is bound to the exact content hash: any change to the skill needs a new scan and a new approval. Approvals, scan reports and the scan cache live in `~/.medra-skills/` only — a cloned project cannot pre-approve its own skills. Admins can set a policy with `MEDRA_SKILLS_POLICY=/path/policy.json` (wins over everything; a project `.medra-skills/policy.json` can only tighten). Details: [SECURITY.md](SECURITY.md).

## 4b. Rule conflicts

A skill is refused when its instructions contradict the project's `AGENTS.md`, the instruction files of the agents you install for (`CLAUDE.md`, `.claude/rules/`, `.cursor/rules/*.mdc`, `.kiro/steering/`, `GEMINI.md`, `.agents/rules/`, `.github/copilot-instructions.md`, `.github/instructions/`, and their personal equivalents — [full list](AGENT-COMPATIBILITY.md#6-instruction-files-checked-for-rule-conflicts)), or a skill the same agents already load (project or personal folders, including the bundled medra skills):

```text
ERROR: rule conflict with skill medra-flow — Committing changes: skill conventional-commit (SKILL.md:20) does it
       without asking ("…Copilot will automatically run the following command … (no confirmation needed):"),
       while skill medra-flow (SKILL.md:23) forbids it or requires explicit approval ("**Never commit, push or branch."). …
       install only one of them (to remove the other: medra-skills uninstall medra-flow)
```

```bash
medra-skills tech rules dotnet-skills/msbuild       # rules the checker sees in a skill
medra-skills tech rules --agents-md                 # rules it sees in AGENTS.md
medra-skills tech rules --project-rules --agent claude,cursor   # … in every instruction file of those agents
medra-skills tech add <spec> --agent claude --yes --resolve-agents-md   # remove the conflicting AGENTS.md sentences
medra-skills tech add <spec> --agent claude --yes --resolve-rule-files    # … in any project instruction file (CLAUDE.md, rules…)
medra-skills tech add <spec> --agent claude --yes --ignore-rule-conflicts  # install anyway (audited)
```

Topics: committing, pushing, force-pushing, deploying/publishing, adding dependencies, skipping tests (one side acts without asking, the other forbids it or needs approval); and, against `AGENTS.md` only, package manager, test framework, indentation, module system and response language. `--resolve-agents-md` (AGENTS.md) and `--resolve-rule-files` (any project instruction file) remove only the conflicting sentence, keep a backup in `.medra-skills/backups/`, and restore the file if the install fails. Personal files (`~/.claude/CLAUDE.md`, `~/.kiro/steering/`, `~/.gemini/…`) are never edited: they apply to every project, so the conflict message asks you to change them. The checker is heuristic: it quotes both sentences so you can judge; see [ADR-016](ADR.md#adr-016--rule-conflicts-block-installs-agentsmd-can-be-resolved-explicitly).

## 5. Keep up to date and reproduce

```bash
medra-skills tech installed                 # skills, pinned commits, on-disk state per agent folder
medra-skills tech update --yes              # move to the latest commit of each source (re-validated)
medra-skills tech update csharp-expert --yes
medra-skills tech remove csharp-expert      # only what this tool installed; edited files need --force
medra-skills tech install --yes             # reproduce .medra-skills/skills.lock.json exactly (CI, new clone)
```

Commit `.medra-skills/skills.lock.json` (and `sources.json`, `policy.json`, `profiles/` if you use them). The lockfile pins the commit and content hash of every skill; `tech install` refuses content whose hash differs.

## 6. Stack detection and recommendations

```bash
medra-skills stack detect                   # technologies, confidence and evidence (reads files only)
medra-skills stack recommend                # vetted skills for them, related technologies, gaps
medra-skills stack install-recommended --agent claude,cursor --yes
```

Detection never installs. Use `--min-confidence low|medium|high` (default `medium`) to control what is recommended.

## 7. Profiles

```bash
medra-skills profile list                   # enterprise-dotnet, modern-web, ai-backend + yours
medra-skills profile show enterprise-dotnet
medra-skills profile create team-web --tech react,typescript,postgresql,docker
medra-skills profile create team-web --tech react,postgresql --force     # edit; bumps 1.0.0 → 1.0.1
medra-skills profile export team-web > team-web.json
medra-skills profile import team-web.json --global
medra-skills profile install team-web --agent claude --yes
```

## 8. Sources

```bash
medra-skills tech sources add internal --git git@github.example.com:org/skills.git --glob 'skills/*/SKILL.md' --license MIT
medra-skills tech sources add local --local ./my-skills --global
medra-skills tech sources remove internal
```

Sources you add are `community` (git) or `private` (local); they can never claim vendor trust. Private repositories use your own git credentials. Built-in sources and their evaluation: [SOURCE-CATALOG.md](SOURCE-CATALOG.md).

## 9. Files

| Path | What | Commit it? |
|---|---|---|
| `.medra-skills/skills.lock.json` | pinned skills of the project | yes |
| `.medra-skills/sources.json`, `policy.json`, `technologies.json`, `profiles/` | project additions | yes |
| `.medra-skills/audit.log.jsonl` | local audit trail | no (gitignored) |
| `<agent dir>/<skill>/.medra-skills.json` | per-skill manifest (files + hashes) | with the skill |
| `~/.medra-skills/config.json`, `approvals.json`, `reports/`, `global.lock.json`, `cache/` | user state | — |
