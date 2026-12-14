# Agent Compatibility Matrix

Verified against official documentation on **2026-12-14**. Every row cites its source. "Not documented" means the official docs are silent; nothing here is inferred from Markdown support alone.

## 1. Summary

| | Claude Code | Kiro | Antigravity | GitHub Copilot | Cursor ¹ |
|---|---|---|---|---|---|
| Native Agent Skills (`SKILL.md` folders) | Yes | Yes | Yes | Yes | Yes |
| Project dir (installer's current `TARGETS`) | `.claude/skills/` | `.kiro/skills/` | `.agents/skills/` | `.github/skills/` | `.cursor/skills/` |
| Other project dirs the agent also reads | nested `<subdir>/.claude/skills/`, `--add-dir` | `.agents/skills/` (CLI ≥ 3.7.1) | `.agent/skills/` (legacy), `_agents/`, `_agent/`, parent `.agents/skills/` up to repo root (App, CLI) | `.claude/skills/`, `.agents/skills/` | `.agents/skills/`, `.claude/skills/`, `.codex/skills/`, nested `.cursor/skills/` |
| Global dir (installer's current `TARGETS`) | `~/.claude/skills/` | `~/.kiro/skills/` | `~/.gemini/config/skills/` | `~/.copilot/skills/` | `~/.cursor/skills/` |
| Other global dirs the agent also reads | enterprise managed dir; `~/.claude/skills/synced/` (do not write) | `~/.agents/skills/` (CLI ≥ 3.7.1) | `~/.agents/skills/` (App, CLI); `~/.gemini/antigravity-cli/skills/`, `~/.gemini/skills/` (CLI only); `~/.gemini/antigravity/skills/` (IDE legacy) | `~/.agents/skills/` | `~/.agents/skills/`, `~/.claude/skills/`, `~/.codex/skills/` |
| `name` rule | Defaults to dir name; need not match | Required, = folder, `[a-z0-9-]`, ≤ 64 | Optional, defaults to folder | Required; "typically matches" dir (coding agent). VS Code: must match, ≤ 64, invalid → **silently not loaded** | Required, = folder, `[a-z0-9-]` |
| `description` | Recommended (falls back to first line); listing truncates `description`+`when_to_use` at 1,536 chars | Required, ≤ 1024 | Required | Required (VS Code ≤ 1024) | Required |
| Agent-specific frontmatter | `when_to_use`, `allowed-tools`, `disallowed-tools`, `context: fork`, `agent`, `hooks`, `paths`, `model`, `effort`, `disable-model-invocation`, `user-invocable`, … | `license`, `compatibility`, `metadata` | `disable-slash-command` | `license`, `allowed-tools` (e.g. `shell`); VS Code: `argument-hint`, `user-invocable`, `disable-model-invocation`, `context` | `paths` (legacy `globs`), `disable-model-invocation`, `icon`, `color`, `metadata` |
| Scripts in skill | Run via the shell tool; `` !`cmd` `` pre-execution, permission-checked | Recommended; execution model not documented | "helper scripts … the agent can execute"; approval not documented | Run via shell; `allowed-tools: shell` pre-approves (docs warn) | Agent executes referenced scripts |
| Activation | Auto by description; `/skill-name` | Auto; `/skill-name` | Auto; `/skill-name` (App, CLI) | Auto; `/skill-name` (CLI) | Auto; `/skill-name`; `@skill` |
| Official install channel | Commit `.claude/skills`; plugins/marketplaces (`/plugin`) | IDE "Import a skill" (GitHub/GitLab URL to a subfolder, or local folder) | `agy plugin install`; copy; `.agents/skills.json` discovery manifest | `gh skill install` (gh ≥ 2.90, preview); `copilot skill add`; VS Code Marketplace | Plugins with `.cursor-plugin/marketplace.json`; copy |
| Size limits | SKILL.md < 500 lines recommended | IDE ≥ 1.4.178 loads ≥ 30,000-char skills in full "when there is room" | Per-read 800 lines / 45 KiB; preloaded body 24 KB; shared 20,000-token customization budget | Not documented | Not documented |

¹ See [Cursor](#cursor): `cursor.com/docs` redirects to `docs.grok.com` ("Cursor is now Grok Build").

### Sources

- Claude Code: https://code.claude.com/docs/en/skills
- Agent Skills spec: https://agentskills.io/specification
- Kiro: https://kiro.dev/docs/skills/ , https://kiro.dev/docs/steering/ , https://kiro.dev/changelog/
- Antigravity: https://antigravity.google/docs/skills , https://antigravity.google/docs/customization-discovery
- GitHub Copilot: https://docs.github.com/en/copilot/concepts/agents/about-agent-skills , https://docs.github.com/en/copilot/how-tos/use-copilot-agents/coding-agent/create-skills , https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-skills , https://code.visualstudio.com/docs/agents/reference/agent-skills-reference
- Cursor / Grok Build: https://docs.grok.com/build/agents-window/skills , …/rules , …/subagents , …/customize-cursor , https://cursor.com/changelog

## 2. Common denominator

The intersection the manager validates for **every** agent (agentskills.io spec, tightened by Kiro/VS Code/Cursor):

- Folder `<name>/SKILL.md`, frontmatter starting with `---`.
- `name`: 1–64 chars, `[a-z0-9-]`, no leading/trailing `-`, no `--`, **equal to the folder name**. (Claude and Antigravity are lenient; VS Code silently drops a mismatch, so the strict rule is the safe one.)
- `description`: 1–1024 chars, non-empty.
- Optional `license`, `compatibility` (≤ 500), `metadata` (string map), `allowed-tools`.
- Supporting files in `scripts/`, `references/`, `assets/` (plus any others) referenced by relative path, one level deep.

A skill that fails the common denominator is reported per agent (`validate()`), not silently installed.

## 3. Per agent

### Claude Code

- **Write dir:** project `.claude/skills/<name>/`, global `~/.claude/skills/<name>/`.
- **Precedence:** enterprise > personal > project. A project skill with the same name as a personal one is shadowed — `info`/`doctor` must report it.
- **Do not write** to `~/.claude/skills/synced/` (overwritten by claude.ai sync).
- **Detection:** `~/.claude/` exists or `claude` on PATH.
- **Limitations:** personal skills are not available in Cowork or cloud sessions; project `allowed-tools` apply even in untrusted `-p` runs (security relevance: a skill's `allowed-tools` is a privilege request and is surfaced in the install plan).
- **Not used:** plugins/marketplaces, `CLAUDE.md`, `.claude/commands/`, `.claude/agents/` — different mechanisms; the manager does not convert to them.

### Kiro

- **Write dir:** `.kiro/skills/<name>/`, `~/.kiro/skills/<name>/`.
- **Precedence:** workspace over global; within a scope `.kiro/skills/` over `.agents/skills/`.
- **Detection:** `~/.kiro/` exists or `kiro`/`kiro-cli` on PATH.
- **Limitations:** custom agents do not load skills unless their `resources` include `skill://.kiro/skills/*/SKILL.md` — reported as a limitation, not edited by the manager. Global skills unavailable on Kiro Web/Mobile. Kiro Agent refuses skills from untrusted checkouts (Kiro Crew 0.15.0).
- **Not used:** steering (`.kiro/steering/`), Powers, hooks, specs — different semantics.

### Antigravity

- **Write dir:** project `.agents/skills/<name>/`, global `~/.gemini/config/skills/<name>/` (read by App, CLI and IDE; wins over `~/.agents/skills/`).
- **Do not write:** `.agent/skills/` (legacy), CLI-only `~/.gemini/antigravity-cli/skills/` and `~/.gemini/skills/` (the App does not read them).
- **Constraint:** skills must be exactly one level inside `skills/`.
- **Detection:** `~/.gemini/config/` exists or `agy` on PATH.
- **Limitations:** CLI needs `/skills reload` after install (print the hint); a workspace `.agents/skills.json` manifest with `include_only`/`exclude` can hide an installed skill — `doctor` reads it and warns. 24 KB preloaded body / 20k-token shared budget: warn above.
- **Not used:** rules (`.agents/rules/`), workflows (deprecated), plugins.

### GitHub Copilot

- **Write dir:** project `.github/skills/<name>/`, global `~/.copilot/skills/<name>/`.
- **Also reads:** `.claude/skills/`, `.agents/skills/`, `~/.agents/skills/` → highest duplicate risk when combined with Claude or Antigravity.
- **Detection:** `~/.copilot/` exists, `copilot` on PATH, or `gh` ≥ 2.90 with `gh skill`.
- **Limitations:** personal skills reach cloud agent sessions only via the dotfiles repo; `allowed-tools: shell` pre-approval is an explicit privilege (surfaced in the plan, policy can block it); VS Code silently ignores invalid names.
- **Interop:** `gh skill install` writes provenance into `SKILL.md` frontmatter. A folder carrying that provenance and no `.medra-skills.json` is reported as **managed by gh**, never overwritten.
- **Not used:** `.github/copilot-instructions.md`, `.instructions.md`, prompt files, custom agents.

### Cursor

**Naming caveat.** On 2026-12-14 every `cursor.com/docs/...` URL redirects (308) to `docs.grok.com/build/agents-window/...` and the changelog banner reads "Cursor is now Grok Build". The facts below come from those pages. Before Phase 5 we must confirm with the product (or a real install) that the Cursor IDE and the "Grok Build Agents Window" share these paths; `vercel-labs/skills` lists `cursor` and `grok` (`.grok/skills/`) as separate agents.

- **Write dir (proposal):** project `.cursor/skills/<name>/`, global `~/.cursor/skills/<name>/` (current installer values; both documented).
- **Also reads:** `.agents/skills/`, `~/.agents/skills/`, and for compatibility `.claude/skills/`, `.codex/skills/`, `~/.claude/skills/`, `~/.codex/skills/`; nested `.cursor/skills/` in monorepos.
- **Detection:** `~/.cursor/` exists or `cursor`/`cursor-agent` on PATH.
- **Cloud:** `~/.cursor/skills/` syncs to cloud agents only when "Sync Skills for Cloud Agents" is on; `~/.agents/skills/` never syncs. Multiplayer cloud agents no longer load personal skills (changelog, 2026-12-07).

#### Skills vs Rules vs Commands vs Subagents (first-class treatment)

| Mechanism | Location / format | Loaded when | Triggered by | Installable by the manager |
|---|---|---|---|---|
| **Skills** | `.cursor/skills/<name>/SKILL.md` (+ `scripts/`, `references/`, `assets/`) | Description match, or explicitly | Agent (auto) or user `/name`, `@name` | **Yes, directly** |
| **Rules** | `.cursor/rules/*.mdc` only (plain `.md` ignored); frontmatter `description`, `globs`, `alwaysApply`; types Always / Intelligently / Specific files / Manually; also `AGENTS.md` | Every (or every matching) conversation | Activation type | **No.** A skill's body is on-demand procedure; turning it into an always-on rule changes context cost and semantics. Not converted. |
| **Commands** | `~/.cursor/commands/*.md` (project path not documented); plain Markdown | User types `/name` | User only | **No.** Cursor's own `/migrate-to-skills` turns commands into skills with `disable-model-invocation: true`; the reverse is lossy. A skill that should be user-only can already set `disable-model-invocation: true`. |
| **Subagents** | `.cursor/agents/*.md` (also `.claude/agents/`, `.grok/agents/`); fields `name`, `description`, `model`, `readonly`, `is_background` | Delegated in their own context | Agent or `/name` | **No.** Different execution model (separate context, own model). |

Conclusion: Cursor needs **no adaptation** for Agent Skills. The adapter installs the folder unchanged and validates Cursor's stricter `name` rule. Converting to Rules/Commands/Subagents is out of scope and documented as such.

## 4. Duplicate visibility matrix (project scope)

Which agents see a skill written to each directory. `●` = reads it.

| Written to | Claude | Kiro | Antigravity | Copilot | Cursor |
|---|---|---|---|---|---|
| `.claude/skills/` | ● | | | ● | ● |
| `.kiro/skills/` | | ● | | | |
| `.agents/skills/` | | ● (CLI ≥ 3.7.1) | ● | ● | ● |
| `.github/skills/` | | | | ● | |
| `.cursor/skills/` | | | | | ● |

Consequences enforced by the engine:

- `--agent claude,copilot` → Copilot sees two copies. Plan proposes writing once to `.claude/skills/`.
- `--all-agents` default plan: `.claude/skills/` (Claude, Copilot, Cursor) + `.agents/skills/` (Antigravity, Kiro CLI) + `.kiro/skills/` (Kiro IDE) — and flags the remaining duplicates for Copilot/Cursor/Kiro CLI instead of hiding them, because no single directory is read by all five.
- Whether duplicate names are deduplicated, shadowed or both loaded is **not documented** for Copilot, Cursor and Kiro. The manager reports every duplicate in the plan as a warning (it cannot know which copy an agent prefers).

## 5. Limitations of this matrix

- Cursor facts depend on the Grok Build redirect (see above).
- Gemini CLI paths are from a page last updated 2026-04-30; Antigravity CLI replaced it for some tiers on 2026-06-18.
- Kiro: IDE vs CLI differences beyond skills/steering not verified (Powers, hooks pages not read).
- The matrix must be re-verified at each release; `catalog/agents.json` will carry a `verified_at` date per agent and `doctor` will print it.

## 6. Instruction files checked for rule conflicts

Besides the project's `AGENTS.md` (always checked for project installs), the rule-conflict check reads the instruction files of the **selected** agents. Project files are checked for project installs only; personal files are checked always, because they apply to every project — and are never edited by `--resolve-rule-files`.

| Agent | Project | Personal | Source |
|---|---|---|---|
| Claude Code | `CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md`, `.claude/rules/**/*.md` | `~/.claude/CLAUDE.md`, `~/.claude/rules/**/*.md` | https://code.claude.com/docs/en/memory (also: reads `AGENTS.md` natively since v2.1.277 when no `CLAUDE.md` exists) |
| Kiro | `.kiro/steering/*.md` | `~/.kiro/steering/*.md` | https://kiro.dev/docs/steering/ |
| Antigravity | `GEMINI.md`, `.agents/rules/*.md` | `~/.gemini/AGENTS.md`, `~/.gemini/GEMINI.md`, `~/.gemini/config/rules/*.md` | https://antigravity.google/docs/customization-discovery |
| GitHub Copilot | `.github/copilot-instructions.md`, `.github/instructions/**/*.instructions.md` | — (not file-based in the docs read) | https://code.visualstudio.com/docs/copilot/customization/agent-skills |
| Cursor | `.cursor/rules/**/*.mdc` (plain `.md` there is ignored by Cursor) | — (user rules live in settings) | https://docs.grok.com/build/agents-window/rules |

Not read: nested `AGENTS.md` / `CLAUDE.md` in subdirectories (loaded on demand by the agents), the managed `/etc/claude-code/CLAUDE.md`, Cursor team rules (dashboard). Path-scoped rules (`paths`, `globs`, `applyTo`, `fileMatch`) are checked as if they always applied — a skill may touch those files.
