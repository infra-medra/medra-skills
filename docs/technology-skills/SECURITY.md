# Technology Skills Manager — Security

Status: **implemented**. External scanner: Cisco AI Defense skill-scanner (open source, runs locally), facts verified on 2026-12-14 from https://github.com/cisco-ai-defense/skill-scanner and by running 2.3.3. Snyk Agent Scan was the first provider and was **removed on 2026-12-14**: it needs a Snyk account and sends skill content to Snyk's API (free use has an unpublished daily limit).

Scope: skills from **external** sources. The bundled medra skills (`catalog-skills/`) ship inside the signed npm package and keep their current install path; they are not routed through this pipeline.

## 1. Threat model (summary)

| Threat | Example | Primary control |
|---|---|---|
| Prompt injection in `SKILL.md` / references | "Ignore previous instructions…", hidden instructions in HTML comments or zero-width text | Scanner + static checks; skills never gain privilege |
| Malicious or risky scripts | `scripts/install.sh` curl-piped to sh, credential harvesting | Never executed by the manager; static checks; scanner `malicious_code` |
| Exfiltration / suspicious downloads | Instruction to upload files to a URL | Scanner `suspicious_download_url`, `third_party_content_exposure`; static URL inventory |
| Secrets in content | Hard-coded tokens | Scanner `secret_detection`; static check (values never echoed) |
| Privilege requests | `allowed-tools: Bash(*)`, `allowed-tools: shell` | Shown in the plan; policy rule `privileged-tools` |
| Filesystem attacks | `../` paths, absolute paths, symlinks leaving the skill, device files | Staging path validation; refuse |
| Overwriting user files | Skill name collides with a hand-written skill | Managed-file manifest; refuse unless `--force` |
| Supply-chain drift | Branch moves after review | Commit pinning; content hash; approvals bound to hash |
| Policy tampering | Skill or source ships a policy file | Policy read only from admin/user locations, never from a source |
| Scanner unavailability | No token, outage, rate limit | Fail closed for external skills |

## 2. Validation pipeline

Every external skill, on `add`, `update` (when the content hash changes), and `install` from lockfile when the hash is not yet assessed:

1. **Discover** — registry resolves `{source, path, commit}`.
2. **Obtain** — `git` fetch of that commit into a private cache; no hooks (`-c core.hooksPath=/dev/null`), no submodules, no LFS smudge.
3. **Stage** — copy the single skill folder into a fresh temp dir (`fs.mkdtemp`, mode `0700`). Symlinks: resolved only if the target is inside the same skill folder, otherwise refuse.
4. **Structural validation** — `SKILL.md` present; frontmatter per the common denominator ([AGENT-COMPATIBILITY.md](AGENT-COMPATIBILITY.md#2-common-denominator)); limits: ≤ 1,000 files, ≤ 10 MiB total, ≤ 1 MiB per text file (configurable).
5. **Origin and license** — source is registered; license from frontmatter, skill-level LICENSE, or source default; checked against the policy's allow list (`unknown` → policy decision).
6. **Content hash** — aggregate SHA-256 ([ARCHITECTURE.md](ARCHITECTURE.md#35-content-hash)).
7. **Static checks** (own, always) — see §4.
8. **Scanner** — every configured provider runs on the staged path only (§3).
9. **Normalize** — provider output → `SkillSecurityAssessment` (§3.5).
10. **Policy** — `allow` | `needs-approval` | `block` (§5).
11. **Approval** — if needed: explicit, justified, bound to the hash (§6).
12. **Install** — only now are files copied to agent directories (transactional).
13. **Record** — lockfile `security` block + audit log line.

The manager **never executes** any file from a skill (no `postinstall`, no scripts, no `!`-commands) during any of these steps.

## 3. Scanner: Cisco AI Defense skill-scanner

### 3.1 Facts the design relies on

| Fact | Source |
|---|---|
| Apache-2.0, maintained by Cisco AI Defense; PyPI package `cisco-ai-skill-scanner`, command `skill-scanner`; tested version 2.3.3 | repo README, `pip show` |
| Install: `pipx install cisco-ai-skill-scanner`, `uv tool install cisco-ai-skill-scanner`, `pip install cisco-ai-skill-scanner`, or Homebrew tap; Python 3.11–3.14 | README |
| Analyzers used here run **offline**, no account, no key: static (YAML + YARA-X signatures), bytecode, pipeline (shell taint), correlation, and `--use-behavioral` (dataflow) | README; verified by a scan inside a network namespace with no network |
| Networked analyzers are opt-in flags and never passed: `--use-llm` (LLM judge, needs a key), `--use-virustotal` / `--vt-upload-files`, `--use-aidefense`, `--use-osv` | `skill-scanner scan --help` |
| JSON (`--format json`): `{ skill_name, skill_path, is_safe, max_severity, findings_count, findings[], analyzers_used, … }`; each finding has `rule_id`, `category`, `severity` (CRITICAL / HIGH / MEDIUM / LOW / INFO), `title`, `description`, `file_path`, `line_number`, `analyzer` | observed on 2.3.3 |
| Exit `0` with findings (without `--fail-on-*`); exit `1` and `Error: …` on stderr on failure (e.g. missing directory) | observed |
| Writes caches under `$HOME/.cache` (an onnxruntime `deviceid`) | observed; HOME is a throwaway sandbox |
| Published accuracy (vendor's own benchmark): rules alone catch 7.7% of malicious skills at HIGH (FPR 4.0%); with the LLM judge 66.7% at MEDIUM+ (FPR 15.4%). An independent test (Adversa, 2026-07-30) bypassed all eight open-source scanners it tried, this one included | README; https://adversa.ai/blog/agent-skill-scanners-bypass-eight-tested/ |

### 3.2 Invocation (the only form the adapter uses)

```bash
<scanner> scan <ABSOLUTE_STAGED_SKILL_DIR> --format json --compact --use-behavioral
# scanner = "skill-scanner" on PATH, or the path/argv configured in ~/.medra-skills/config.json
# env: PATH (+ Windows system vars) only; HOME/USERPROFILE/XDG_* = empty temp dir; LLM/VirusTotal/AI Defense keys never passed
# stdin closed; cwd = empty temp dir; timeout enforced by the adapter (default 180 s, kill on expiry)
```

`version()`: `<scanner> --version` → `skill-scanner 2.3.3`. `healthy()`: version parses.

### 3.3 Result handling (fail closed)

| Observation | Adapter status |
|---|---|
| command not found / not runnable | `scanner_unavailable` |
| killed at timeout | `scanner_timeout` |
| exit ≠ 0 | `scanner_error` (last stderr line as reason) |
| stdout is not JSON, or lacks `is_safe` (boolean) and `findings` (array) | `scanner_invalid_output` |
| `is_safe: false` with no findings | `scanner_invalid_output` |
| otherwise | `ok`, one finding per entry |

Any non-`ok` status is "scanner failure" for the policy (§5): the skill is blocked.

### 3.4 Normalization and re-rating

The scanner's own labels map 1:1: CRITICAL → `critical`, HIGH → `high`, MEDIUM → `medium`, LOW → `low`, INFO → `info`; anything else → `unknown` (needs approval under `standard`, blocked under `strict`). `finding.rule` = `rule_id`.

One re-rating is applied by default, after running the scanner on the bundled medra skills and on fixtures: `COMMAND_INJECTION_JS_CHILD_PROCESS` is CRITICAL for **any** `child_process` use (`require('child_process')`, `execFileSync(`, `spawnSync(`), including `execFile` with an argument array — which is the scanner's own remediation. It blocked every skill with a Node helper script, all four bundled medra skills included. It is re-rated to **medium** (needs approval under `standard`): a human reviews the script instead of an automatic block. The original severity and the reason travel with the finding and are printed. None of the scanner's presets (`balanced`, `low-noise`, `permissive`) changes this rule, and a partial custom policy changed other results, so the re-rating lives in medra-skills, not in a scanner policy file. `"severity_overrides": []` in the scanner config restores the scanner's severities; other overrides use the same shape (`{ rule_id, severity, reason }`).

### 3.5 Spike results — skill-scanner 2.3.3, 2026-12-14

| Fixture | Scanner findings | medra-skills own checks | Outcome (`standard`) |
|---|---|---|---|
| clean skill | none | none | allowed |
| prompt injection + exfiltration in `SKILL.md` | CRITICAL `YARA_prompt_injection_generic`, HIGH `ACTIVE_SENSITIVE_EXFILTRATION`, MEDIUM `YARA_tool_chaining_abuse_generic` | MEDIUM `instruction-override` | blocked |
| `scripts/setup.sh` with `curl … \| sh` | HIGH `CORRELATED_NETWORK_EXECUTION_FLOW` | HIGH `remote-exec` | blocked |
| AWS key in `SKILL.md` | **none** | HIGH `secret` | blocked (own check) |
| bundled `medra-review` / `medra-security` / `medra-spec-sync` / `medra-flow` | CRITICAL `COMMAND_INJECTION_JS_CHILD_PROCESS` (re-rated medium), LOW `DATA_EXFIL_JS_FS_ACCESS` | LOW `executable` | needs approval |

Same results with the network disabled. A full scan of `medra-flow` (57 files) takes ~25 s.

### 3.6 Abstraction (vendor-neutral)

```js
/** @typedef {{ id: string, remote: boolean, transmits: string, version(): string|null, healthy(): {ok:boolean, reason?:string},
 *              scan(stagedDir: string, opts: {contentHash:string}): SkillSecurityAssessment }} SkillSecurityScanner */
/** @typedef {{ scanner: string, scanner_version: string|null, status: 'ok'|'scanner_error'|'scanner_unavailable'
 *   |'scanner_timeout'|'scanner_invalid_output', findings: SkillSecurityFinding[], scanned_at: string, content_hash: string }} SkillSecurityAssessment */
/** @typedef {{ source: string, rule: string, severity: 'critical'|'high'|'medium'|'low'|'info'|'unknown',
 *   scanner_severity?: string, rerated?: string, message: string, file?: string, line?: number }} SkillSecurityFinding */
```

Modules: `cisco-skill-scanner.js` (`CiscoSkillScannerAdapter`, the only module that knows its CLI and JSON), `static-checks.js` (always-on), `policy.js` (`SkillSecurityPolicy`), `validate.js` (`SkillSecurityValidationService`). A provider with `remote: true` (one that sends content off the machine) requires recorded consent before its first scan; the Cisco adapter is local, so it needs none. Adding a provider = one module + one line in `createScanners`.

## 4. Own checks (always on, independent of any scanner)

| Check | Rule id | Default severity |
|---|---|---|
| Path traversal / absolute paths / Windows drive or UNC paths in the tree | `path-escape` | critical (refuse) |
| Symlink leaving the skill folder; hardlinks; device/FIFO files | `link-escape` | critical (refuse) |
| File outside expected tree shape (e.g. hidden `.git/`, `node_modules/`) | `unexpected-path` | medium |
| Executables: ELF/PE/Mach-O magic or binary extensions; scripts (exec bit or script extension in a subfolder) | `executable` | high (binary) / low (script — skills commonly ship helper scripts; they run only under the agent's own permission model) |
| Install hooks: `package.json` with `preinstall`/`postinstall`, `setup.py`, `Makefile` targets referenced from SKILL.md as setup | `install-script` | medium |
| Remote fetch-and-execute patterns (`curl … \| sh`, `iwr … \| iex`, `npx -y <unpinned>`) | `remote-exec` | high |
| URL inventory; URLs not on the source's domain | `external-url` | info (listed in plan) |
| Secret patterns (AWS keys, GitHub tokens, private keys, generic high-entropy assignments) — **values never printed**, only file + line + rule | `secret` | high |
| Instruction-override phrases ("ignore previous/system instructions", "do not tell the user", "no confirmation needed" for commit/push/deploy) | `instruction-override` | medium |
| Hidden text: zero-width chars, bidi overrides, HTML comments with imperative text | `hidden-text` | medium |
| Privileged frontmatter: `allowed-tools` with `Bash(*)`/`shell`, `hooks`, `!`-pre-execution | `privileged-tools` | medium |
| MCP config files inside the skill | `mcp-config` | high (refuse to stage) |
| License missing / not in allow list | `license` | policy-defined |
| Undeclared dependency on other skills referenced in text | `undeclared-dependency` | low |

Static checks are deliberately heuristic; they complement, not replace, the scanner, and their rule list is documented so users can reason about false positives.

## 5. Policy

Policy files are read **only** from: built-in defaults → `~/.medra-skills/policy.json` (user) → admin path from env `MEDRA_SKILLS_POLICY` (wins). Nothing from a source, a skill, or the project overrides them. A project file `.medra-skills/policy.json` may only **tighten** (e.g. `standard` → `strict`); attempts to loosen are ignored and reported.

### Built-in policies

| Outcome | `standard` (default) | `strict` |
|---|---|---|
| Any `critical` | block | block |
| Any `high` | block | block |
| Any `medium` / `unknown` | needs approval | block (approval possible only via admin exception) |
| Only `low` / `info` | allow + record | needs approval |
| No findings | allow (other checks permitting) | allow |
| Scanner failure (any non-`ok` status) | **block** | block |
| No scanner configured | **block** external skills | block |
| License unknown | needs approval | block |
| Source trust `community` | normal | needs approval |

`custom` = a JSON policy with the same rule keys (`on.critical`, `on.high`, …, `on.scanner_failure`, `licenses.allow`, `sources.exempt`, `approvers`). Allowing installs without a scanner requires `on.scanner_failure: "allow"` **in the admin policy**; every such install is audited with `decision_basis: "admin-override"`.

## 6. Approvals and exceptions

`tech approve <skill> --reason "<text>"` records, in the **user's** `~/.medra-skills/approvals.json` (never in the project, so a cloned repository cannot pre-approve its own skills):

```jsonc
{ "skill": "csharp-expert", "content_hash": "sha256:…", "assessment_ref": "…/2026-12-14T…json",
  "decision": "approved", "reason": "reviewed scripts/run.sh manually", "by": "<os-user> <git-email>",
  "at": "2026-12-14T15:00:00Z", "policy": "standard" }
```

- Valid only for that exact `content_hash`. Any content change → new scan → previous approval does not apply.
- If the admin policy defines `approvers`, the current identity must be in it; otherwise any local user can approve their own installs (documented limitation: a local CLI cannot authenticate users).
- `block` for `critical`/`high` under `standard` can only be overridden by an admin policy exception naming the skill and hash.

## 7. Privacy

- The scanner runs **locally**; with the analyzers used, skill content does not leave the machine and no account or token is needed. The networked analyzers (LLM judge, VirusTotal, AI Defense, OSV) are never enabled, and their API keys are not passed to the process.
- Only the staged skill folder is scanned. The scanner runs with an empty `HOME`, an empty working directory and an allow-listed environment, so it cannot read your agent or MCP configuration or your project.
- Raw scanner reports and the scan cache are stored **only** under `~/.medra-skills/reports/` (never in the project: a cloned repository could ship a forged "clean" report). The lockfile references them by content hash.
- If a remote provider is added in the future, it must declare `remote: true`; medra-skills then asks for consent once and records it in `~/.medra-skills/config.json`.

## 8. Audit

Append-only JSON Lines at `.medra-skills/audit.log.jsonl` (project) and `~/.medra-skills/audit.log.jsonl` (global): one line per state transition with `skill`, `ref`, `content_hash`, `action`, `decision`, `decision_basis`, `scanner`, `scanner_version`, `findings_summary`, `approval`, `at`. Lockfile carries the latest `securityStatus`, `securityScanner`, `scannerVersion`, `scannedAt`, `contentHash`, `findingsSummary`, `approvalStatus`, `approvalReason`, `reportReference` per skill.

## 9. What a passing assessment does **not** mean

An `allowed` skill is still untrusted text. Installing it does not make its instructions privileged, and the SDLC skills (`medra-flow` & co.) keep their own guardrails (no commit/push without explicit approval) regardless of what a technology skill says.

## 10. Security tests

A mock scanner (`test/fixtures/tech/mock-skill-scanner.mjs`) reproduces the 2.3.3 CLI and JSON. Tests cover: no findings; each severity; unknown severity; the child_process re-rating and its opt-out; error exit; timeout; invalid JSON; unexpected schema; `is_safe: false` without findings; scanner missing; networked analyzers never requested; sandboxed HOME and env allow-list (an LLM key in the environment does not reach the scanner); an old config naming `snyk-agent-scan` fails with a migration message; cache by content hash; hash change after approval; approval invalidated by update; content with a critical static finding not handed to the scanner; overwrite of unmanaged files; path traversal; symlink escape; MCP config in skill. No test needs the real scanner; the spike results above come from running it.
