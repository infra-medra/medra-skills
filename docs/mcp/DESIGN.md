# MCP Server Manager: Design

Status: **implemented (experimental)** in `lib/mcp/` (`medra-skills mcp`); this document is kept in sync with the code. User guide: [USER-GUIDE.md](USER-GUIDE.md).
Date: 2026-12-14. Related: [Technology Skills Manager architecture](../technology-skills/ARCHITECTURE.md), [SECURITY.md](../technology-skills/SECURITY.md).

## 1. Goal and scope

Let a user declare an MCP server **once** and have `medra-skills` write it into the
MCP configuration of each agent they choose, then update, remove, inspect and
repair those entries.

In scope for v1:

- Project and global scope.
- 5 agents: Claude Code, GitHub Copilot (VS Code and Copilot CLI), Kiro, Antigravity, Cursor.
- Transports: `stdio`, Streamable HTTP (`http`), and legacy `sse`. Before writing an `sse` server, the manager looks for its Streamable HTTP replacement (section 7a).
- Commands: `add`, `update`, `remove`, `list`, `sync`, `import`, `doctor`, `outdated`, `approve`.

Out of scope:

- **No catalog**: the user brings the server. There is no discovery and no recommendations.
- **No execution**:
  - the manager never starts a local server and never installs its package;
  - it never lists or calls a server's tools.

  The one network contact with a server is the SSE upgrade probe (section 7a): a single unauthenticated `initialize` request.
- Claude Code's personal `local` scope (`~/.claude.json` → `projects.<path>`).
- Copilot's legacy `.vscode/mcp.json` format: read for `list`, never written.

The SDLC (`medra-flow` and the bundled skills) is untouched. The manager is a new
namespace `mcp` in the same CLI, loaded lazily like `tech`/`stack`/`profile`.

## 2. Verified agent matrix

Each row was checked against the official docs on 2026-12-14. Cursor's docs
(`cursor.com/docs/…`) now redirect to `docs.grok.com/build/agents-window/mcp`,
and that page was used. It still documents the `.cursor/` paths.

| Agent | Project file | Global file | Root key | Variable syntax | Docs |
|---|---|---|---|---|---|
| Claude Code | `.mcp.json` | `~/.claude.json` (user scope, top-level `mcpServers`) | `mcpServers` | `${VAR}`, `${VAR:-default}` in `command`, `args`, `env`, `url`, `headers` | code.claude.com/docs/en/mcp |
| Copilot (VS Code + CLI) | `.mcp.json` | `$COPILOT_HOME/mcp-config.json`, default `~/.copilot/mcp-config.json` | `mcpServers` | `${VAR}`, `${VAR:-default}` | code.visualstudio.com/docs/copilot/customization/mcp-servers; docs.github.com Copilot CLI |
| Kiro | `.kiro/settings/mcp.json` | `~/.kiro/settings/mcp.json` | `mcpServers` | `${VAR}`; expanded only for variables the user approved in Kiro settings | kiro.dev/docs/mcp/configuration |
| Antigravity | `.agents/mcp_config.json` | `~/.gemini/config/mcp_config.json` | `mcpServers` | **none documented** | antigravity.google/docs/mcp |
| Cursor | `.cursor/mcp.json` | `~/.cursor/mcp.json` | `mcpServers` | `${env:NAME}`, `${userHome}`, `${workspaceFolder}` in `command`, `args`, `env`, `url`, `headers` | docs.grok.com/build/agents-window/mcp |

Entry shape per agent:

| Agent | stdio | http |
|---|---|---|
| Claude Code, Copilot | `type: "stdio"`, `command`, `args`, `env` | `type: "http"`, `url`, `headers` |
| Cursor | `type: "stdio"`, `command`, `args`, `env` | `url`, `headers` |
| Kiro | `command`, `args`, `env` | `url`, `headers` |
| Antigravity | `command`, `args`, `env` | `serverUrl`, `headers` |

Precedence when the same name is in the project and global files:

- Claude: project wins over user, and the whole entry is used.
- Kiro: workspace wins.
- Antigravity: **global wins**. This is the opposite of Claude and Kiro. It is not documented and was observed in the spike (section 9): with the same name in both files, only the global server was started.
- Copilot CLI: project wins (spike).
- Cursor: project wins (spike, Cursor CLI).

**Claude and Copilot share the project `.mcp.json`.** Writing a server "for
Claude" makes Copilot see it too, and the reverse.

## 3. The definition file

The definition file is the single source the manager renders from. Agents never read it.

- Project: `.medra-skills/mcp.json`. It is committed, so the team shares it.
- Global: `~/.medra-skills/mcp.json`.

```json
{
  "version": 1,
  "servers": {
    "postgres": {
      "transport": "stdio",
      "command": "npx",
      "args": ["-y", "@scope/pg-mcp@1.2.3", "--read-only"],
      "env": { "DATABASE_URL": "${DATABASE_URL}" },
      "agents": ["claude", "copilot", "cursor"]
    },
    "sentry": {
      "transport": "http",
      "url": "https://mcp.sentry.dev/mcp",
      "headers": { "Authorization": "Bearer ${SENTRY_TOKEN}" },
      "agents": ["claude", "kiro"]
    }
  }
}
```

- **Neutral variable syntax:** `${NAME}`. The renderer converts it per agent:
  - Claude, Copilot and Kiro: `${NAME}`;
  - Cursor: `${env:NAME}`;
  - Antigravity: see section 6.

  `${NAME:-default}` is written only for agents that support it (Claude, Copilot).
  The server is skipped for the others, with a warning, or refused with `--strict-agents`.
  Any other `${…}` is a usage error.
- **The `agents` list is stored per server.** `sync` and `update` never spread a
  server to agents outside its list.
- **Server names** match `^[a-zA-Z0-9_-]{1,64}$`, which is safe as a JSON key in every target.

## 4. Commands

| Command | What it does |
|---|---|
| `mcp add <name> (--agent a,b \| --all-agents) [--global] -- <command> [args…]` | Adds a stdio server. `--env NAME` adds `NAME: ${NAME}`. `--env NAME=value` is allowed only for non-secret values (section 6). |
| `mcp add <name> … --url <https-url> [--header 'K: V'] [--transport http\|sse] [--no-probe]` | Adds a remote server. `http` (Streamable HTTP) is the default; `sse` goes through the upgrade check in section 7a |
| `mcp update <name> [--version X] [--to latest] [--url …] [--env-add/--env-remove NAME] [--header …] [--agent-add/--agent-remove a] [-- <new command…>]` | Edits the definition, then re-renders |
| `mcp remove <name> [--agent a]` | Removes the server from all its agents, or from one |
| `mcp list [--global] [--json]` | Matrix of servers × agents with a state per cell (section 5), shared-file notes, shadowing notes, and unmanaged entries found in agent files |
| `mcp sync [--global]` | Re-renders every agent file from the definition file, for example after a `git pull` or a hand edit of `.medra-skills/mcp.json` |
| `mcp import <name> --from <agent> [--agent …]` | Adopts an existing entry from one agent's file into the definition, then optionally replicates it |
| `mcp doctor [--global]` | Checks commands on PATH, that referenced env vars are set (names only, never values), Kiro env-var approval, literal secrets in any agent's MCP file, drift, and files that are not valid JSON |
| `mcp outdated [--global]` | Read-only lookup of the newest version for pinned npm (`npx`) and PyPI (`uvx`) packages |
| `mcp approve <name> --hash <sha256:…> --reason "<text>"` | Approves a definition whose policy result is "needs approval" (section 7). The command that needs approval prints the hash, because the definition is saved only after approval |

Common rules:

- **Target agents are always explicit:** `--agent a,b` or `--all-agents` (all detected agents), exactly as `tech install` works. Without either, the command fails with a usage error.
- **Diffs first:** every write prints the per-file diff and asks for confirmation. `--yes` skips the prompt; in a non-TTY session, `--yes` is required.
- **`--to latest` resolves to an exact version before writing.** `@latest` is never written.
- **A selected agent that cannot represent the server is skipped with a warning** (for example, Antigravity with a secret header). `--strict-agents` turns a skip into a refusal of the whole command.

## 5. Ownership, state and drift

The manager edits files that other tools and people also edit, so it works per **entry**, never per file.

- A lock file records the entries the manager wrote:
  - project: `.medra-skills/mcp.lock.json` (committed);
  - global: `~/.medra-skills/mcp.lock.json`.
- Each record holds `{ file, name, agents, sha256 }`, where the hash covers the canonical JSON of the rendered entry.
- **State of a cell (server × agent):**

  | State | Meaning |
  |---|---|
  | `current` | Entry present, and its hash matches the lock |
  | `modified` | Entry present, but edited by hand |
  | `missing` | The lock says it was written, but it is gone |
  | `pending` | In the definition, but not yet rendered (run `sync`) |
  | `unmanaged` | An entry with this name exists, but the manager did not write it |

- **Write rules:**
  - Other entries in the file, other top-level keys, and key order are preserved. The file's indentation is detected and kept.
  - **`unmanaged`** entries are never overwritten, not even with `--force`. Use `mcp import` to adopt one.
  - **`modified`**: `update` and `sync` stop and show the diff. `--force` makes the definition win; `import --from <agent>` makes the hand edit win.
  - A file that is not strict JSON (comments, trailing commas) is never rewritten. The manager reports it and stops.
  - **`~/.claude.json` is also rewritten by Claude Code while it runs.** The manager re-reads the file right before the atomic rename and aborts if its mtime or size changed, then asks the user to retry. Only top-level `mcpServers` is touched; `projects.*` never is.
- **Transactions:** the operation is all-or-nothing across files. All rendered files are written to temp files next to their targets, then renamed in order; on failure, the files already renamed are restored from backups in `.medra-skills/backups/` (global: `~/.medra-skills/backups/`). This is the same engine used for rule-file edits.
- **Audit:** `mcp-add`, `mcp-update`, `mcp-remove`, `mcp-import`, `mcp-sync` are recorded in the existing audit log. Records list the names of env vars, never their values.

## 6. Secrets

**Rule: a secret value is never written by the manager**, not in the definition file, the lock file, an agent file, a backup or the audit log.

- **Values that count as secret literals:**
  - any `env` value, header value or argument that matches the existing secret detectors in `static-checks.js` (AWS keys, GitHub/Slack/Stripe tokens, private keys, JWTs);
  - any literal in an `env` key or header named like `*TOKEN*`, `*SECRET*`, `*KEY*`, `*PASSWORD*`, `*AUTH*`, or `Authorization`;
  - any URL with credentials in it (`https://user:pass@…`, or `?token=` and similar query params).
- These are **refused**, with a message showing the `${VAR}` form to use instead.
- **Antigravity has no documented interpolation:**
  - **stdio:** an `env` entry that is exactly `NAME: ${NAME}` is **omitted** for Antigravity, so the server inherits the variable from the agent's environment.
    - Spike result (`agy` 1.5.30 CLI): the stdio server inherited the variable. `${NAME}` and `${env:NAME}` written in `env` reached the server as literal text, so Antigravity has no interpolation.
    - Caveat shown to the user: a GUI app (Antigravity App or IDE) started from the desktop may not have the shell's environment. The variable must be set where the app is launched from.
  - **Any other variable use** (inside a header, a URL, an argument, or under a different name) cannot be represented, so the server is **skipped for Antigravity** with an explanation.
- **Kiro expands only approved variables**, according to its docs. `add` and `doctor` list the names the user must approve in Kiro's "Mcp Approved Env Vars" setting. In the spike, Kiro CLI 3.10.2 (`--no-interactive --trust-all-tools`) expanded `${VAR}` without any approval, so the gate may apply only to the IDE or to interactive sessions.
- **`doctor` scans every agent MCP file** (managed or not) for literal secrets and reports them with file and key. It never prints the value.

## 7. Security checks (static; nothing runs)

The checks reuse the policy engine (`standard` / `strict` / custom, admin policy file, fail-closed) and the approvals bound to a hash. Here the hash covers the canonical server definition.

| Check | Severity |
|---|---|
| Shell interpreter with inline code: `sh -c`, `bash -c`, `cmd /c`, `powershell -Command`, `node -e`, `python -c` | high |
| Download-and-run in the command or args (`curl … \| sh`, `iwr … \| iex`) | critical |
| Package launcher (`npx`, `bunx`, `pnpm dlx`, `uvx`, `pipx run`) without an exact version, or with `@latest` | medium |
| `docker run` image without a `@sha256:` digest | medium (tag only), low (digest present) |
| `http://` URL to a non-loopback host | high |
| Secret literal (section 6) | refused regardless of policy |
| `command` is a relative path (`./x`, `../x`) in the global scope | medium |
| Remote server: the content can change without notice | info, shown once on `add` |

- Outcomes follow the existing policies:
  - `standard`: `high` and `critical` block; `medium` needs approval; `low` and `info` pass.
  - `strict`: `medium` also blocks, and `low` needs approval.
- Approval works as for skills:
  - the command that needs approval prints the definition hash, and `mcp approve <name> --hash <hash> --reason "…"` approves it;
  - the approval is bound to the definition hash (command, args, env, url, headers and transport; not the agent list) and recorded in the global home;
  - any change to the definition requires a new approval.
- **Not done:** the manager does not resolve or download packages, start the server, or check its tool descriptions. `outdated` only queries registry metadata (npm and PyPI JSON APIs) and sends nothing about the project.

## 7a. SSE servers and the upgrade to Streamable HTTP

SSE is the first HTTP transport of MCP and has been replaced by Streamable HTTP.

| Agent | SSE support (docs, 2026-12-14) | Written as |
|---|---|---|
| Claude Code | supported, marked **deprecated** | `type: "sse"`, `url`, `headers` |
| Copilot | supported. Spike: works with `type: "sse"`; without `type` the entry is treated as http and fails | `type: "sse"`, `url`, `headers` |
| Cursor | supported. Spike: works with and without `type: "sse"` (auto-detected) | `type: "sse"`, `url`, `headers` |
| Kiro | not documented. Spike: works with and without `type: "sse"` (auto-detected) | `url`, `headers` (no `type`, as in its docs) |
| Antigravity | **not supported** | always skipped, with the reason |

**Upgrade rule.** `add --transport sse` (and `import` of an SSE entry) first looks for the server's Streamable HTTP endpoint:

1. **Candidates, in this order:**
   - the URL with a trailing `/sse` replaced by `/mcp`, the common convention;
   - the given URL itself, for servers that serve both transports on one path.

   Only the same scheme, host and port are tried. The manager never goes to another host.
2. **Probe:** a single `POST` of an MCP `initialize` request to each candidate. The probe:
   - uses `Accept: application/json, text/event-stream`;
   - sends **no headers from the definition** and no credentials;
   - has a 5 s timeout;
   - follows no redirects.
3. **The result is read as:**
   - **Found:** `200` whose body is a JSON-RPC `initialize` result (JSON or one SSE event).
  - Every request is a single HTTP request without keep-alive (`node:http`/`node:https`, not `fetch`, whose idle socket kept the CLI alive for 5 s).
   - **Found, needs auth:** `401`/`403` with `WWW-Authenticate`, on the `/mcp` candidate only, **and** a calibration `POST` to a nonexistent path on the same host (`/<prefix>/medra-probe-<random>`) does *not* also return `401`/`403`. SSE endpoints and path-agnostic auth gateways answer `401` too, so without calibration a `401` proves nothing.
   - **Inconclusive:** `401`/`403` that fails either condition above.
   - **Not found:** `404`/`405`/`410`, a timeout, or anything else.
   - **Hint:** some providers that retired SSE answer a `GET` on the old URL with `410` and a JSON body that names the new endpoint. DeepWiki returns `"endpoint": "/mcp"`; Cloudflare returns a `detail` that names the URL. When such a URL is on the same host, it becomes an extra candidate and goes through the same `initialize` probe.
4. **What happens next:**
   - **Found:** the manager shows the new URL and proposes `http` instead of `sse`. With `--yes`, or when the user confirms, the server is written as `http`. The definition keeps `"upgraded_from": "<old sse url>"` for the record.
   - **Found, needs auth:** the same proposal, but `--yes` does not accept it; the user must confirm interactively or pass `--upgrade-transport`.
   - **Inconclusive:** written as `sse`, with a note that the server may also support Streamable HTTP at the `/mcp` URL and that the user can try `--upgrade-transport`.
5. **Not found:** the server is written as `sse` to the agents that support it, with a deprecation warning, and skipped for Antigravity.
6. **Opt-out and offline:**
   - `--no-probe` skips the lookup;
   - an offline machine or an unreachable host is treated as "not found", with a note.
7. **Later checks:**
   - `doctor` and `outdated` run the same probe for every `sse` server and report when a Streamable HTTP endpoint has appeared;
   - `mcp update <name> --upgrade-transport` applies the change.

The probe is recorded in the audit log as `mcp-probe`, with the URL and the result, and never with headers.

## 8. Agent-specific notes shown to the user

- **Claude Code:**
  - Project servers from `.mcp.json` need approval the first time the user opens Claude interactively. Until then, `claude mcp list` shows them as pending.
  - Non-interactive runs (`claude -p`, SDK) load them without asking.
  - `add` prints this note for project scope.
- **Claude + Copilot shared `.mcp.json`:** selecting one makes the other see the server. `add`, `list` and `remove` say so, as `duplicateVisibility` does for skills.
- **Copilot:**
  - In VS Code, the native `.mcp.json` workspace file depends on the experimental setting `chat.mcp.workspaceRootConfig.enabled`. `doctor` mentions it.
  - Legacy `.vscode/mcp.json` entries appear in `list` as `legacy` and are never edited.
  - **Copilot CLI loads project `.mcp.json` only in trusted folders** (`trustedFolders` in `~/.copilot/config.json`, which is JSONC). Otherwise it prints "Skipped workspace MCP servers … not trusted". `add` and `doctor` say so; the manager does not edit `trustedFolders`.
  - Spike observation: a running Copilot process outside the test (most likely the VS Code integration) started the server from `~/.copilot/mcp-config.json` within a second of the file being written. Global writes take effect immediately, so the manager writes the global file last in a transaction. In the end-to-end check of the implementation, that process started the server with `MEDRA_PROBE` set to the literal `${MEDRA_PROBE}`, because the variable was not set in its environment. Copilot passes an unset variable through as text. `doctor` warns about variables unset in the current shell, and the user guide says to set them before starting the editor.
- **Cursor / Grok Build:**
  - The Grok Build TUI keeps its own `[mcp_servers]` in `config.toml`, but also reads `.cursor/mcp.json`. Only `.cursor/mcp.json` is written.
  - **stdio servers get a minimal environment** (7 to 9 variables in the spike) and do **not** inherit the user's. Values must go through interpolation: `${env:NAME}` (documented) and `${NAME}` both worked.
  - **Approvals:** every server must be approved, through the UI or `cursor-agent mcp enable <name>`. Approvals are stored per project in `~/.cursor/projects/<slug>/mcp-approvals.json` as `<name>-<hash>`. The hash covers the entry **after** variable resolution. Two consequences:
    - every `update` by the manager needs a new approval;
    - changing the value of a referenced env var (for example, rotating a token) also does.

    `add` and `update` print the `cursor-agent mcp enable <name>` command. The manager never writes approvals itself.

## 9. Before implementation: spikes

| Spike | Why |
|---|---|
| ✅ Antigravity: does a stdio server inherit the agent's environment? | **Yes** (CLI). `${…}` is passed literally. The project file `.agents/mcp_config.json` is loaded; `agy mcp list` shows only the global file. |
| ✅ Antigravity: precedence of project vs global | **Global wins** |
| ✅ Precedence of project vs global for Copilot, Cursor | Project wins in both (Copilot CLI 1.0.126, Cursor CLI 2026.12.14) |
| ✅ Cursor: is `type` accepted/required on http entries? | Both forms work, with and without `type`. The manager writes `type` |
| ✅ Copilot CLI: does it read project `.mcp.json`? | Yes, in trusted folders only. `${VAR}` is expanded; an unset variable is passed literally |
| ✅ Cursor: env inheritance and interpolation | No inheritance (minimal env). `${env:VAR}` and `${VAR}` both expand. Approval is bound to the resolved entry |
| ✅ (partial) Claude: does writing `~/.claude.json` while Claude runs lose the write? | Claude Code 2.x. Entries were added atomically to top-level `mcpServers`, once while an interactive session was open and once during a `claude -p` run. Both survived, and `claude mcp get` reports them as "User config". The `claude -p` run rewrote the file at startup, about 2 s before our second write, and kept the first entry. A rewrite racing ours, from state read before our write, was not observed. The mtime/size check before rename stays. |
| ✅ Cursor and Copilot: SSE | Tested against a local legacy-SSE server (`@modelcontextprotocol/sdk` `SSEServerTransport`). Copilot needs `type: "sse"`; Cursor works either way |
| ✅ Kiro: SSE, http, inheritance, interpolation, precedence | Kiro CLI 3.10.2, logged in (`kiro-cli mcp list` requires login). Workspace wins over global. stdio inherits the environment. `${VAR}` is expanded. http and SSE both work with and without `type` |
| ✅ End-to-end with the implementation (Copilot CLI 1.0.126) | Files written by `mcp add`. Untrusted folder: only the global server loads, as `mcp doctor` warned. Trusted folder: project stdio, project http (DeepWiki) and global stdio all load, and `${MEDRA_PROBE}` is expanded in both stdio servers. `mcp remove --global` removes only its entry |
| ✅ End-to-end, project scope (Claude, Cursor, Kiro, Antigravity) | Files written by `mcp add`: a stdio server with `--env` and an http server (DeepWiki). Cursor, Kiro and Antigravity load both, and the variable reaches the stdio server (Cursor through `${env:…}`, Antigravity by inheritance). Claude lists both as project servers pending its interactive approval |
| ✅ End-to-end, global only (Claude, Cursor, Kiro, Antigravity) | `mcp add --global` from a project with no MCP files. All four load both servers and call the stdio tool with the variable set. `~/.claude.json` keeps its other keys and mode 600. `mcp remove --global` removes only its entries |
| ✅ SSE upgrade probe against real servers | 8 servers. DeepWiki and Cloudflare docs: `/sse` → 405/410, `/mcp` → `200` initialize = found. Sentry: `/sse` 404, `/mcp` 401 + calibration 404 = found (auth). Atlassian: `/sse` also answers 401, so the SSE URL itself proves nothing. phone-mcp: 401 on any path, so inconclusive. The original rule gave false positives; section 7a now has the `/mcp`-only and calibration conditions. |

## 10. Decisions

Approved 2026-12-14:

1. `.medra-skills/mcp.json` and `mcp.lock.json` are committed in project scope.
2. Agents are always explicit (`--agent` / `--all-agents`), and the list is stored per server.
3. Claude `local` scope and Copilot legacy `.vscode/mcp.json` are not written in v1.
4. Secret literals are refused everywhere. Antigravity gets env inheritance or is skipped, never a literal.
5. SSE is supported. Before writing an SSE server, the manager looks for its Streamable HTTP endpoint and proposes the switch (section 7a).
6. Unmanaged entries are adopted only through `import`, never overwritten with `--force`.
7. `outdated` is in v1 for npm and PyPI. OCI images come later.

## 11. Implementation outline (after approval)

1. `lib/mcp/adapters.js`: the matrix in section 2 as data, with render and parse functions per agent.
2. `lib/mcp/definition.js`, `lock.js`: load, validate, canonical hash.
3. `lib/mcp/checks.js`: section 6 and 7 checks, reusing `static-checks.js` detectors and `policy.js`.
4. `lib/mcp/engine.js`: plan → check → render → diff → transactional write, using the existing commit and rollback code.
5. `lib/mcp/cli.js` and the `mcp` namespace in `bin/medra-skills.js`.
6. Tests: a fixture per agent file, shared `.mcp.json`, drift, unmanaged, non-JSON file, secret refusal, Antigravity skip, SSE probe against a local mock server (found, not found, 401 with `WWW-Authenticate`, timeout, cross-host redirect), rollback, and `~/.claude.json` concurrent-change abort.
7. README, USER-GUIDE and CHANGELOG.
