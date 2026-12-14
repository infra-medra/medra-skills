# MCP Server Manager: user guide

`medra-skills mcp` declares an MCP server once and writes it into the MCP
configuration of each agent you choose: Claude Code, GitHub Copilot, Cursor,
Kiro and Antigravity. It also updates, removes, lists and checks those entries.
It never starts a server and never installs its package. Design and verified
agent behaviour: [DESIGN.md](DESIGN.md).

## Add a server

```bash
# Local (stdio) server, for Claude Code and Cursor, in this project
npx @medra.dev/skills mcp add postgres --agent claude,cursor --env DATABASE_URL -- npx -y @scope/pg-mcp@1.2.3

# Remote server, for every agent detected on this machine, for all your projects
npx @medra.dev/skills mcp add sentry --all-agents --global --url https://mcp.sentry.dev/mcp \
  --header 'Authorization: Bearer ${SENTRY_TOKEN}'
```

- **Agents are always chosen explicitly:** `--agent a,b`, or `--all-agents` for every agent detected on this machine. The choice is stored per server, so later commands never spread it to other agents.
- **Without `--yes`, nothing is written.** The command prints the plan: every file, the entry in that agent's format, the security result and warnings. Run it again with `--yes` to write.
- **The server command goes after `--`.** `--env NAME` passes the variable `NAME` (written as `${NAME}`). `--env NAME=value` writes a fixed, non-secret value.
- **Secrets are never written.** A token, password or key written as a literal is refused, and the message shows the `${VAR}` form to use. Put single quotes around values that contain `${…}`, so the shell does not expand them.

Where it writes:

| Agent | Project | Global (`--global`) |
|---|---|---|
| Claude Code | `.mcp.json` | `~/.claude.json` (only its `mcpServers` key) |
| GitHub Copilot | `.mcp.json` (shared with Claude) | `~/.copilot/mcp-config.json` |
| Cursor | `.cursor/mcp.json` | `~/.cursor/mcp.json` |
| Kiro | `.kiro/settings/mcp.json` | `~/.kiro/settings/mcp.json` |
| Antigravity | `.agents/mcp_config.json` | `~/.gemini/config/mcp_config.json` |

The definition is kept in `.medra-skills/mcp.json`, and what was written is
recorded in `.medra-skills/mcp.lock.json`. Commit both, so the team gets the same
servers with `mcp sync`. In the global scope they live in `~/.medra-skills/`.

## Change, remove, sync

```bash
npx @medra.dev/skills mcp update postgres --version 1.4.0 --yes     # pin another version
npx @medra.dev/skills mcp outdated                                  # newer npm / PyPI versions
npx @medra.dev/skills mcp update postgres --to latest --yes         # resolves to an exact version
npx @medra.dev/skills mcp update postgres --agent-add kiro --yes
npx @medra.dev/skills mcp update sentry --global --header 'Authorization: Bearer ${NEW_TOKEN}' --yes
npx @medra.dev/skills mcp remove postgres --agent cursor --yes      # from Cursor only
npx @medra.dev/skills mcp remove postgres --yes                     # everywhere
npx @medra.dev/skills mcp sync --yes                                # after git pull or editing mcp.json
```

`sync` writes what the committed `.medra-skills/mcp.json` says. In a repository
you did not write, read the plan before adding `--yes`: the security checks
catch dangerous commands, but a pinned package is allowed, and its code is not
inspected.

## Entries you or another tool wrote

- **Entries it did not write are never changed or removed.** An `add` with the same name as such an entry is refused.
- **To manage an existing entry**, adopt it with `mcp import <name> --from <agent>`. Add `--agent a,b` to also copy it to other agents.
- **If you edit an entry it wrote**, `update` and `sync` stop and show the problem. You then choose:
  - `--force`: the definition wins and your edit is discarded;
  - `mcp import <name> --from <agent>`: your edit becomes the definition and is copied to the other agents.
- **A config file with comments or trailing commas is never rewritten.** It is reported, and you fix it by hand.
- **A run that fails is rolled back.** Every write is all-or-nothing across files, and a backup of each changed file is kept in `.medra-skills/backups/mcp/`. If another program changes a file during the run, the run stops and changes nothing. This matters for `~/.claude.json`, which Claude Code also rewrites.

## Security

The definition is checked without running anything:

| Check | Result with the default `standard` policy |
|---|---|
| Literal secret (token patterns, `*TOKEN*`/`*KEY*`/`Authorization` with a literal value, credentials in a URL) | refused |
| `curl … \| sh` and similar | blocked |
| `sh -c`, `node -e`, `python -c` and similar inline code | blocked |
| `http://` to a non-local host | blocked |
| `npx`/`uvx`/`pipx run`/`pnpm dlx` package without an exact version, or `@latest` | needs approval |
| `docker run` image without a `@sha256:` digest | needs approval |

A server that needs approval is approved with the command the plan prints:
`mcp approve <name> --hash <sha256:…> --reason "…"`. The approval is bound to that
exact definition, so any change needs a new one. `--security strict` turns
"needs approval" into "blocked".

## Per-agent notes

- **Claude Code:** asks to approve project servers from `.mcp.json` the first time you open the project.
- **Copilot:**
  - It reads the same `.mcp.json` as Claude, so a server written for one is seen by the other.
  - Copilot CLI loads project servers only in trusted folders (`mcp doctor` checks this).
  - A Copilot that is already running, such as the VS Code integration, starts a new global server within a second, with *its own* environment. A referenced variable that is not set there reaches the server as the literal text `${NAME}`, so set the variable before starting the editor.
- **Cursor:** a server runs only after approval, through the UI or `cursor-agent mcp enable <name>`, and again after every change, including a change of a referenced variable's value. Cursor does not pass your environment to servers; values arrive only through `${env:NAME}`, which the manager writes for you.
- **Kiro:** may expand only variables approved in its "Mcp Approved Env Vars" setting.
- **Antigravity:**
  - It does not expand variables. An `--env NAME` entry is omitted, so the server inherits `NAME` from the environment Antigravity was started in.
  - Any other use of a variable, such as a token in a header, cannot be written without the value, so the server is skipped for Antigravity with a warning.
  - When the same name exists in the project and the global scope, Antigravity uses the **global** one; the other agents use the project one. `mcp list` shows this.

## SSE servers

SSE is the old remote transport. `--transport sse` first looks for the server's
Streamable HTTP endpoint (usually `/mcp` instead of `/sse`) with one
unauthenticated `initialize` request to the same host.

- **Endpoint found:** the server is written as `http` instead. `--no-probe` keeps SSE.
- **Endpoint behind a login:** the switch is proposed, and `--upgrade-transport` accepts it.
- **Endpoint not found:** the server is written as SSE. Antigravity, which does not support SSE, skips it.

`mcp doctor` repeats the check for your SSE servers.

## Check everything

```bash
npx @medra.dev/skills mcp list            # servers × agents: ok, pending, modified, missing, manual, skipped
npx @medra.dev/skills mcp doctor          # unreadable files, literal secrets anywhere, missing commands,
                                          # unset variables, drift, Copilot trust, SSE upgrades
```
