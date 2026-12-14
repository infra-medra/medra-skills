# Technology Skills Manager — Security

Status: **proposal, awaiting approval**. Snyk Agent Scan facts verified on 2026-12-14 from https://github.com/snyk/agent-scan (README, `docs/cli-reference.md`, `docs/json-output.md`, `docs/exit-codes.md`, `docs/risks.md`, `docs/scanning.md`, `CHANGELOG.md`, `pyproject.toml`, releases page).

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

## 3. Snyk Agent Scan integration

### 3.1 Facts the design relies on

| Fact | Source |
|---|---|
| Apache-2.0, maintained by Snyk, external PRs not accepted; latest 0.7.4 (2026-12-10), ~weekly releases | `pyproject.toml`, releases |
| Former name `mcp-scan` (Invariant Labs); npm support removed in 0.2.1; README: "We don't publish an npm package" | `CHANGELOG.md`, README |
| Install: `uvx snyk-agent-scan@<version>` (needs `uv`) **or** standalone binaries `agent-scan-<version>-<os>-<arch>` with `checksums.txt` + GPG-signed `sha256sums.txt.asc`; also `snyk agent-scan --experimental` via Snyk CLI | README |
| Scan an explicit path: `snyk-agent-scan <path/to/SKILL.md \| dir>`; skills are scanned by default; with no args it **discovers well-known locations** (must be avoided) | `cli-reference.md` |
| `--json`: stdout contains only the JSON document | `cli-reference.md` |
| `--ci` "must be paired with `--dangerously-run-mcp-servers` in non-interactive use" | `cli-reference.md` |
| Async results: clean results may be empty after async submission; `--show-analysis-results` (or `--ci`) gives synchronous results | `json-output.md` |
| Auth: `SNYK_TOKEN` (or push key / machine identity); exit `100` = no credentials | README, `exit-codes.md` |
| Sent to Snyk: "agent application details, MCP server configurations and signatures, tool names and descriptions, and **skill content**. Secrets … are redacted before transmission." Default endpoint `https://api.snyk.io/hidden/mcp-scan/analysis-machine?version=2026-07-10` | README, `scanning.md` |
| Free tier daily limit; "large scale scanning is considered abuse" | README |
| Output schema "experimental and may change without notice" | README, docs |

### 3.2 Invocation (the only form the adapter uses)

```bash
<scanner> <ABSOLUTE_STAGED_SKILL_DIR> --json --show-analysis-results
# scanner = pinned binary path, or: uvx snyk-agent-scan@<pinned-version>
# env: SNYK_TOKEN passed through from the user's environment only; HOME/XDG pointed at an empty temp dir
# stdin closed; cwd = empty temp dir; timeout enforced by the adapter (default 120 s, kill on expiry)
```

Rules:

- **Never** `--ci`, `--dangerously-run-mcp-servers`, `inspect`, `guard`, `evo`, `--scan-all-users`, `--mcp-oauth-tokens-path`, `--skip-ssl-verify`. `--ci` is excluded because it requires the dangerous flag non-interactively; the adapter implements CI semantics itself from the JSON.
- **Never** run without a path argument (would trigger discovery of the user's agent configs and MCP servers).
- The staged dir contains only the skill folder. Staging refuses MCP config files (`mcp.json`, `.mcp.json`, `mcp_config.json`, `*.mcp.json`) inside a skill, so the scanner has nothing to start.
- `HOME` is redirected so the scanner cannot read the user's real agent configs even if a future version changes discovery defaults.
- The scanner version is **pinned** in config (`security.snyk.version`, default = version validated by our contract tests). `doctor --security` reports installed vs pinned.

### 3.3 Detection and health

`detect()`: configured binary path → `snyk-agent-scan` on PATH → `uvx` available. `version()`: `<scanner> --version` (prints bare version, exit 0). `healthy()`: version parses, `SNYK_TOKEN` (or configured push key) present — the token value is never read into logs, only its presence.

### 3.4 Exit code handling

| Exit | Meaning (docs) | Adapter result |
|---|---|---|
| `0` | success (risks do not change exit outside `--ci`) | parse JSON |
| `1` | unexpected error | `scanner_error` |
| `2` | usage error | `scanner_error` (bug in adapter) |
| `100` / `101` | no credentials / token command failed | `scanner_auth` |
| `1x` / `2x` / `3x` / `4x` with ones digit `0` conn, `1` timeout, `2` 401, `3` 403, `4` firewall, `5` 413, `6` 429, `7` other 4xx, `8` 5xx, `9` invalid response | step + failure | `scanner_unavailable` / `scanner_auth` (2, 3) / `scanner_rate_limited` (6) / `scanner_error` |
| adapter timeout | — | `scanner_timeout` |
| JSON does not parse or fails schema check | — | `scanner_invalid_output` |

Any non-success result = **assessment unknown** → policy treats as "scanner failure" (§5).

### 3.5 Normalization

From v0.6+ JSON: `scan_path_responses[].skill_risks[].risk_indexes` → one finding per `(risk_name, score)`; `evidence`, `locations`, `malicious_urls`, `unverifiable_urls` copied as evidence; `error` / failure codes `X001`–`X009` → scanner error (except `X003`, `X004`, documented as non-failures).

Severity mapping uses **only** the thresholds Snyk documents (score 0–1000):

| Score | Internal severity |
|---|---|
| ≥ 1000 | `critical` |
| ≥ 600 | `high` |
| ≥ 300 | `medium` |
| ≥ 100 | `low` |
| < 100 | `info` |

Risk names Snyk lists for skills (`prompt_injection_skill_instructions`, `suspicious_download_url`, `malicious_code`, `insecure_credential_handling`, `secret_detection`, `direct_money_access`, `third_party_content_exposure`, `unverifiable_dependencies`, `modifying_system_services`, `missing_skill_md`) are kept verbatim as `finding.rule`. Unknown risk names are kept and treated by score; an unknown name with no score → `unknown` severity → conservative (needs approval under `standard`, block under `strict`).

Because the schema is declared experimental, the adapter validates the shape it expects and fails closed (`scanner_invalid_output`) on anything else. Contract fixtures for 0.7.x live in `test/fixtures/tech/snyk/`; a scheduled CI job (opt-in, uses a dedicated token) re-runs them against the pinned version.

### 3.5.1 Spike results — binary `agent-scan-0.7.4-linux-x86_64`, 2026-12-14

Binary downloaded from the v0.7.4 release; SHA-256 `48928ead…07e6e7` matched `checksums.txt`. Run with `env -i PATH=/usr/bin:/bin HOME=<empty dir>`, empty cwd, stdin closed, on a one-file fixture skill.

| Case | Documented | Observed |
|---|---|---|
| `--version` | prints version, exit 0 | **unrecognized argument, exit 2** |
| `version` (no token) | — | prints `Snyk Agent Scan v0.7.4` + token help, **exit 1** |
| `scan <dir> --json --show-analysis-results`, no `SNYK_TOKEN` | exit 100 | **exit 1, stdout empty, stderr empty** |
| `scan <dir>` (text), no token | — | token help on stdout, exit 1 |
| Same with an invalid token (HTTP 401) | exit 12 / 22 / 32 | **exit 0**; JSON `scan_path_responses[0]` with `skill_risks: []` and `error: { message, exception, traceback, is_failure: true, category: "analysis_error" }`; stderr `Scan failed: Unauthorized…` |
| Files written under `HOME` / cwd | — | none |
| Endpoint called | `…/hidden/mcp-scan/analysis-machine` | `https://api.snyk.io/hidden/mcp-scan/cli/analysis-machine?version=2026-07-10` |
| `client` / `path` fields for a skill dir argument | — | `client` = the skill dir, `path` = its parent |

Consequences for the adapter (binding):

1. **Exit code is not a success signal.** `ok` requires: exit 0 **and** stdout parses as the expected JSON **and** no `scan_path_responses[].error` with `is_failure !== false`. Exit 0 + `error` → `scanner_auth` when the message/exception says 401/403/Unauthorized, else `scanner_error`.
2. Exit 1 with empty stdout → `scanner_auth` if `SNYK_TOKEN` is absent, else `scanner_error`.
3. Version detection uses the `version` subcommand and parses `v(\d+\.\d+\.\d+)` from stdout **regardless of exit code**; `--version` is never used.
4. The exit-code table in §3.4 stays as a secondary hint only; the JSON `error` object is authoritative.
5. Still unobserved (needs a valid token): the shape of a non-empty `risk_indexes` for skills, and the async/pending case. Until observed, an `ok` response with empty `skill_risks` for a skill is accepted only with `--show-analysis-results` set, and the contract test fixture for findings is built from `docs/json-output.md`.
6. MCP contact: the skill-only run produced no subprocess or file activity besides the HTTPS call; a full network capture with a valid token is still pending.

### 3.6 Abstraction (vendor-neutral)

```js
// security/scanner.js — contract every provider implements
/** @typedef {{ id: string, version(): Promise<string|null>, healthy(): Promise<{ok:boolean, reason?:string}>,
 *              scan(stagedDir: string, opts: {timeoutMs:number}): Promise<SkillSecurityAssessment> }} SkillSecurityScanner */

/** @typedef {{ scanner: string, scanner_version: string|null, status: 'ok'|'scanner_error'|'scanner_auth'
 *   |'scanner_unavailable'|'scanner_rate_limited'|'scanner_timeout'|'scanner_invalid_output',
 *   findings: SkillSecurityFinding[], raw_report_ref: string|null, scanned_at: string, content_hash: string }} SkillSecurityAssessment */

/** @typedef {{ source: 'snyk-agent-scan'|'static', rule: string, severity: 'critical'|'high'|'medium'|'low'|'info'|'unknown',
 *   message: string, file?: string, evidence?: string }} SkillSecurityFinding */
```

Modules: `scanner.js` (contract + provider registry), `snyk-agent-scan.js` (`SnykAgentScanAdapter`), `static-checks.js` (always-on provider), `policy.js` (`SkillSecurityPolicy`), `validate.js` (`SkillSecurityValidationService`: runs providers, merges assessments, applies policy). Nothing outside `snyk-agent-scan.js` reads Snyk JSON or exit codes.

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

- `tech add` prints, before scanning: *"The skill's files will be sent to Snyk (api.snyk.io) for analysis. Project files are not sent."* First use requires confirmation; remembered in `~/.medra-skills/config.json` (`security.snyk.consent: true`, with date).
- Only the staged skill folder is passed. The scanner runs with redirected `HOME`, empty cwd, no MCP configs, so it cannot discover or transmit the user's agent/MCP configuration.
- `SNYK_TOKEN` is read from the environment only; never written to lockfiles, audit logs, reports or error messages; child-process stderr is filtered for the token value before logging.
- Raw scanner reports and the scan cache are stored **only** under `~/.medra-skills/reports/` (never in the project: a cloned repository could ship a forged "clean" report). The lockfile references them by content hash.
- Free-tier abuse clause: `scan --all` is limited to installed + staged skills; results are cached by `content_hash`, so an unchanged skill is never re-sent.

## 8. Audit

Append-only JSON Lines at `.medra-skills/audit.log.jsonl` (project) and `~/.medra-skills/audit.log.jsonl` (global): one line per state transition with `skill`, `ref`, `content_hash`, `action`, `decision`, `decision_basis`, `scanner`, `scanner_version`, `findings_summary`, `approval`, `at`. Lockfile carries the latest `securityStatus`, `securityScanner`, `scannerVersion`, `scannedAt`, `contentHash`, `findingsSummary`, `approvalStatus`, `approvalReason`, `reportReference` per skill.

## 9. What a passing assessment does **not** mean

An `allowed` skill is still untrusted text. Installing it does not make its instructions privileged, and the SDLC skills (`medra-flow` & co.) keep their own guardrails (no commit/push without explicit approval) regardless of what a technology skill says.

## 10. Security tests (Phase 3)

Fixtures with a mocked scanner process (a small Node script standing in for the binary, selected by config) cover: no findings; critical; high; medium; low; scanner missing; exit 100 (auth); exit 26 (429); timeout; invalid JSON; unexpected schema; hash change after approval; approval invalidated by update; install attempt bypassing validation (engine API refuses unassessed content); overwrite of unmanaged files; path traversal; symlink escape; MCP config in skill; token never appears in logs. No unit test calls Snyk; one opt-in integration job does, with a dedicated token and a benign fixture skill.
