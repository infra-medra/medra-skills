# Technology Skills Manager — Architecture

Status: **implemented (experimental)**; this document was the Phase 1 proposal and is kept in sync with the code.
Date: 2026-12-14. Related: [ADR.md](ADR.md), [IMPLEMENTATION-PLAN.md](IMPLEMENTATION-PLAN.md), [AGENT-COMPATIBILITY.md](AGENT-COMPATIBILITY.md), [SOURCE-CATALOG.md](SOURCE-CATALOG.md), [SECURITY.md](SECURITY.md).

## 1. Diagnosis of the existing product

### 1.1 What the npm package is

`@medra.dev/skills` (v0.2.0, MIT, Node ≥ 20, **zero runtime dependencies**) ships two things:

| Part | Path | Role |
|---|---|---|
| Skill catalog | `catalog-skills/<name>/` | Four self-contained Agent Skills: `medra-flow`, `medra-review`, `medra-security`, `medra-spec-sync` |
| Installer CLI | `bin/medra-skills.js` (single file, ~425 lines) | `list`, `install`, `uninstall`, `status`, `doctor` for the **bundled** catalog only |

Everything else in the repo is development-only and not published (`files` in `package.json` = `bin/`, `catalog-skills/`, `README.md`, `CHANGELOG.md`, `LICENSE`): `test/`, `bench/`, `eval/`, `scripts/`, `docs/`.

### 1.2 Where the SDLC lives

The SDLC is **not** in the CLI. It is the `medra-flow` skill, executed by the agent:

| Component | Path | Responsibility |
|---|---|---|
| Router | `catalog-skills/medra-flow/SKILL.md` (< 5 KB, test-enforced) | Phase routing `init → propose → plan* → tasks* → apply → verify → archive`, critical rules |
| Phase references | `catalog-skills/medra-flow/references/*.md` | One per phase plus sub-agent briefs (`implementer`, `plan-check`, `reviewer-check`, `security-*`, `archive-harvest`), `gate`, `resume`, `engine` |
| Templates | `catalog-skills/medra-flow/templates/` | Byte-identical to `@medra.dev/flow` 2.2.0 (`docs/templates.lock.json`, test-enforced) |
| Engine | `catalog-skills/medra-flow/scripts/medra.mjs` + `scripts/lib/*.js` | `init`, `new`, `status`, `validate`, `gate`, `task`, `index`, `slice`, `drift`, `archive`, … — same verbs, exit codes and `docs/` format 1 as the flow CLI |
| Companion skills | `medra-review`, `medra-security`, `medra-spec-sync` | Standalone review, security and spec-drift workflows with their own zero-dep scripts |

The SDLC's public contracts are: the `docs/` format 1 (see [docs/compatibility.md](../compatibility.md)), the engine's verbs/JSON/exit codes, the `/medra-flow <phase>` invocation, the skill folder names, and the installed layout (`<agent-dir>/<skill>/` + `.medra-skills.json`).

### 1.3 Installer internals that matter here

- `TARGETS` maps agent → project/global skills dir (`claude`, `antigravity`, `agents`, `codex`, `cursor`, `copilot`, `kiro`).
- `resolveBases()` resolves `--target a,b` / `--dest` / `--global` / `--dir` and **deduplicates targets that share a directory** (e.g. `.agents/skills`).
- `installSkill()` writes a per-skill manifest `<skill>/.medra-skills.json` (`skill`, `package_version`, `files: {relPath: sha256}`) and refuses to overwrite files it did not write or that were edited (`--force` to override). `safeJoin()` blocks path escape from a tampered manifest.
- `uninstallSkill()` removes only tracked, unmodified files.
- `statusSkills()` classifies each installed folder as `up-to-date`, `outdated`, `modified`, `orphan`, `unmanaged`.
- Exit codes: `0` ok, `1` refused/unhealthy, `2` usage, `4` environment.
- Tests: `test/install.test.js` (10 tests) cover targets, reinstall protection, stale-file removal, uninstall protection, status/doctor, usage errors, frontmatter parsing.
- Distribution: `npm version` → `scripts/sync-version.mjs` → tag `v*.*.*` → `.github/workflows/release.yml` publishes with provenance.

### 1.4 Extension points

| Point | How it can be extended without touching the SDLC |
|---|---|
| CLI command dispatch (`main()` in `bin/medra-skills.js`) | Add a new command namespace; existing verbs stay byte-for-byte compatible |
| `TARGETS` | Read-only reuse by the new adapters (no change in values) |
| Per-skill manifest `.medra-skills.json` | Additive fields (`source`, `content_hash`, `security`) — old readers ignore unknown keys |
| `package.json#files` | Add the new module's folder so it ships |
| `test/*.test.js` | New test files are picked up by the existing glob |

There is no plugin system, DI container or config file today. The installer is intentionally a single zero-dependency file.

### 1.5 Findings worth recording (not changed by this project)

- `codex` global target is `~/.codex/skills`; VS Code docs and `vercel-labs/skills` use `~/.agents/skills` for Codex. Codex is outside the five required agents; left as is.
- Cursor docs (`cursor.com/docs/...`) now redirect to `docs.grok.com/build/...` with "Cursor is now Grok Build". See [AGENT-COMPATIBILITY.md](AGENT-COMPATIBILITY.md#cursor).
- Several agents read more than one skills directory (Cursor reads `.claude/skills` too; Copilot reads `.claude/skills` and `.agents/skills`). Installing one skill into several agents' own dirs can make one agent load **two copies**. The current installer does not warn about this; the new module must (see §4.4).

## 2. Compatibility premise

The SDLC is the core and stays untouched. Concretely:

1. No file under `catalog-skills/` changes for this project.
2. `list`, `install`, `uninstall`, `status`, `doctor` keep their syntax, output, JSON shape and exit codes. Their tests keep passing unmodified.
3. The new module is reached only through a **new command namespace**. A user who never types it sees no difference, no new prompt, no network call, no new file.
4. No new runtime dependency in `package.json`. The Cisco skill-scanner and `git` are optional external tools, needed only by the new commands that use them.
5. The new module never writes into a folder that holds a `.medra-skills.json` it did not create for an external skill, so bundled medra skills cannot be overwritten through it.

## 3. Proposed architecture

The simplest design that meets the requirements: **one new folder of plain ES modules, reached from one new branch in `main()`**, reusing the installer's proven primitives. No framework, no DI container, no plugin loader. Interfaces are plain objects with documented functions; adapters and scanners are modules exporting the same function set.

```text
bin/medra-skills.js            existing; + 1 dispatch branch → lib/tech/cli.js
lib/tech/                      new, shipped (package.json#files += "lib/")
  cli.js                       argument parsing and output for the new commands
  model.js                     SkillRef, Source, InstallPlan, LockEntry, Assessment shapes + validation
  registry/
    sources.js                 source list: built-in + project + global; trust levels
    catalog.js                 technology index (catalog/technologies.json) + search
    git-source.js              fetch via system git at a pinned commit, list SKILL.md folders
    local-source.js            local directory source
  install/
    engine.js                  plan → stage → validate → scan → policy → commit → record; rollback
    staging.js                 isolated temp dir, path checks, hashing
    lockfile.js                project lock + global registry
    deps.js                    dependency graph, cycles, conflicts
  security/
    scanner.js                 scanner contract + registry of providers
    cisco-skill-scanner.js     CiscoSkillScannerAdapter (open source, local)
    static-checks.js           own checks (path traversal, executables, injection markers…)
    policy.js                  strict / standard / custom; decision = allow | approve | block
    audit.js                   append-only audit log, approvals bound to content hash
  adapters/
    index.js                   adapter contract + registry
    claude.js kiro.js antigravity.js copilot.js cursor.js
  stack/
    detect.js                  evidence-based detector (rules in catalog/stack-rules.json)
    profiles.js                built-in + user profiles
catalog/                       new, shipped data (no code)
  technologies.json            tech id → category, aliases, candidate skills (source + path)
  sources.json                 built-in verified sources
  stack-rules.json             detection rules
  profiles/*.json              enterprise-dotnet, modern-web, ai-backend
```

### 3.1 Components and responsibilities

| Component | Responsibility | Depends on |
|---|---|---|
| **Manager** (`cli.js` + `install/engine.js`) | Orchestrates discovery, search, add, update, remove, scan, detect, profiles | all below |
| **Skill Registry** (`registry/`) | Sources (id, type, location, access, trust), listing skills in a source at a commit, technology index, search. **Does not install.** | `git` binary for git sources |
| **Installation Engine** (`install/`) | Dependency resolution, staging, structural/integrity/license checks, security gate, transactional copy into adapter targets, rollback, lock + audit records | Registry, Security, Adapters |
| **Agent Adapters** (`adapters/`) | Per-agent paths, detection, install/remove/list of managed skills, format validation, declared limitations | existing `TARGETS` values |
| **Security Validation** (`security/`) | Scanner-independent contract, Cisco skill-scanner adapter, own static checks, policy, approvals, audit | `skill-scanner` (Python, optional) |
| **Stack Detector** (`stack/detect.js`) | Technologies + evidence + confidence + recommendations. **Never installs.** | filesystem only |
| **Stack Profiles** (`stack/profiles.js`) | Named, versioned compositions of skill refs with constraints; import/export | Registry |

### 3.2 Skill lifecycle states

`discovered → fetched → validated → approved → installed → (updated) | blocked`

Each transition is recorded. Only `approved` content can reach an agent directory, and only through the engine's commit step. `blocked` is terminal for that content hash.

### 3.3 Install flow

```text
add <tech|source:skill> [--agent a,b | --all-agents] [--global|--project] [--security strict|standard|custom]
  1. resolve      registry: tech id → candidate SkillRef(s) {source, path, commit}
  2. plan         deps.js: recursive deps, cycles, version conflicts, already-installed → InstallPlan
  3. confirm      print plan (skills, deps, agents, scope, versions, data sent to scanner); stop unless --yes
  4. stage        git fetch at pinned commit → copy skill folder to isolated temp dir (no scripts run)
  5. validate     structure (SKILL.md, name/description per spec), paths, size, license, content hash
  6. scan         static-checks + scanner provider(s) on the staged path only
  7. decide       policy → allow | needs-approval | block (approval must match content hash)
  8. commit       per target dir: write to <dir>/.<name>.tmp-<id>, verify hash, rename; on any failure undo all targets
  9. record       lockfile entry + per-skill manifest + audit log line
```

### 3.4 Data model (summary; full shapes in `model.js`)

```jsonc
// SkillRef — identity of a skill in a source at an immutable revision
{ "id": "dotnet/csharp-expert", "name": "csharp-expert",
  "source": { "id": "dotnet-skills", "type": "git", "url": "https://github.com/dotnet/skills", "path": "plugins/dotnet/skills/csharp-expert" },
  "revision": { "commit": "<40-hex>", "tag": null, "declared_version": null },
  "technologies": ["dotnet", "csharp"], "license": "MIT", "dependencies": [] }

// Lock entry (.medra-skills/skills.lock.json → skills[])
{ "name": "csharp-expert", "ref": { /* SkillRef */ },
  "content_hash": "sha256:<hex>", "agents": ["claude", "cursor"], "scope": "project",
  "security": { "status": "allowed", "scanner": "cisco-skill-scanner", "scanner_version": "2.3.3",
                "scanned_at": "…", "findings_summary": { "high": 0, "medium": 1 },
                "approval": { "status": "approved", "reason": "…", "by": "…", "at": "…", "content_hash": "sha256:…" } },
  "installed_at": "…", "updated_at": "…" }
```

Versions: a source rarely has semver. The **commit SHA is the identity**; tags and `metadata.version` from frontmatter are recorded as labels only. Branch names are never stored as the pin.

### 3.5 Content hash

`sha256` over the sorted list of `<posix-relative-path>\n<bytes>` parts of every file in the skill folder (excluding the manager's own `.medra-skills.json`). Same per-file `sha256` the installer already uses, plus one aggregate. The hash is computed on the staged copy and re-checked after commit.

## 4. Agent integration strategy (summary)

Details and sources: [AGENT-COMPATIBILITY.md](AGENT-COMPATIBILITY.md).

### 4.1 Adapter contract

```js
// adapters/<agent>.js
export default {
  id: 'cursor',
  detect(env) {},              // → { installed: bool, evidence: [...] }   (config dir / binary present)
  dirs(scope, projectRoot) {}, // → { write: '<dir>', alsoReads: ['<dir>', ...] }
  validate(skillMeta) {},      // → { ok, problems: [...] }  agent-specific frontmatter rules
  limitations: [ ... ],        // documented, shown in `info` and `doctor`
}
```

Install/update/remove/list are generic (the engine does file work on `dirs().write`); adapters only describe the agent. This keeps five adapters small and testable.

### 4.2 Install unit

The skill folder is installed **as is** (Agent Skills format). All five agents read `SKILL.md` folders natively, so no conversion to rules, steering, commands or instructions is done. Agent-specific frontmatter (e.g. Claude's `allowed-tools`, `context: fork`) is reported, not rewritten.

### 4.3 Target directories (defaults)

Reuse the installer's `TARGETS` values for the five agents, so bundled and external skills live side by side and `status`/`doctor` see both.

### 4.4 Duplicate-load guard

Before committing, the engine computes, for every selected agent, the set of directories it **reads** (`alsoReads`), and warns when the same skill name would be visible twice to one agent (selected or not). Example: `--agent claude,cursor` writes `.claude/skills/x` and `.cursor/skills/x`; Cursor reads both. Suggested fix printed: install once to a shared directory.

## 5. Command surface (proposed — naming needs approval)

All new commands live under one namespace. Proposed name: **`medra-skills tech`** (alternative: `medra-skills skills`, rejected as redundant with the binary name; see ADR-013).

```bash
medra-skills tech sources [list|add|remove|verify]
medra-skills tech search <query>          medra-skills tech info <skill>
medra-skills tech list                    medra-skills tech installed [--global]
medra-skills tech add <tech|skill>… [--agent a,b | --all-agents] [--global|--project] [--security strict|standard] [--yes]
medra-skills tech update [<skill>…]       medra-skills tech remove <skill>…
medra-skills tech install                 # reproduce from lockfile (frozen)
medra-skills tech scan [<skill>|--installed|--staged|--all]
medra-skills tech approve <skill> --reason "<text>"
medra-skills tech doctor [--security]
medra-skills tech rules <spec> | --agents-md | --project-rules [--agent a,b]
# add/update/install also take: --resolve-agents-md | --resolve-rule-files | --ignore-rule-conflicts (ADR-016)
medra-skills stack detect [--json]        medra-skills stack recommend
medra-skills stack install-recommended    medra-skills profile [list|show|create|export|import|install]
```

Exit codes follow the installer: `0` ok, `1` refused/blocked/unhealthy, `2` usage, `4` environment (git/scanner missing), plus `3` = needs approval.

## 6. Files

### 6.1 Existing files that need changes

| File | Change | Why | Risk |
|---|---|---|---|
| `bin/medra-skills.js` | Add `tech`, `stack`, `profile` branches in `main()` that `import()` `lib/tech/cli.js` lazily; extend `USAGE` | Only entry point of the package | Low: lazy import keeps existing verbs' startup and behaviour identical; covered by existing tests |
| `package.json` | `files += ["lib/", "catalog/"]`; keywords | Ship the module | Low; `npm pack --dry-run` in CI catches mistakes |
| `README.md` | New section "Technology skills" (additive) | Docs | None |
| `CHANGELOG.md` | Entry under the release | Docs | None |
| `.github/workflows/ci.yml` | Optional: add Windows runner for path/rename tests | Atomic rename and path checks differ on Windows | Low |

### 6.2 Files that must **not** change

`catalog-skills/**`, `scripts/sync-version.mjs`, `docs/compatibility.md`, `docs/templates.lock.json`, `eval/**`, `bench/**`, the existing exports and functions of `bin/medra-skills.js` (`TARGETS`, `installSkill`, `uninstallSkill`, `statusSkills`, `frontmatter`, `listSkills`).

### 6.3 New files

`lib/tech/**`, `catalog/**`, `test/tech-*.test.js`, `test/fixtures/tech/**`, `docs/technology-skills/**` (this folder; `USER-GUIDE.md` added in Phase 6).

## 7. Decisions (accepted as proposed on 2026-12-14; revisit before 1.0)

1. Command namespace `tech` (+ `stack`, `profile`).
2. `git` on PATH is required for git sources; local directory sources work without it.
3. Default security policy `standard`; external installs are **blocked** when no scanner succeeds.
4. Lockfile `.medra-skills/skills.lock.json` (project); global state under `~/.medra-skills/` (override with `MEDRA_SKILLS_HOME`).
5. Approver identity = OS user + `git config user.email`, optionally gated by an admin `approvers` list.

Spike status: Cisco skill-scanner 2.3.3 run on fixtures and on the bundled skills, offline ([SECURITY.md §3.5](SECURITY.md#35-spike-results--skill-scanner-233-2026-12-14)); Snyk Agent Scan removed ([ADR-017](ADR.md)); Cursor and Copilot spikes pending (no Cursor install; `gh` 2.45 lacks `gh skill`).
