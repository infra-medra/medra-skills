# MCP Server Manager: spike runbook

Pending spikes from [DESIGN.md §9](DESIGN.md#9-before-implementation-spikes)
need agents that are not installed on the development machine: Copilot CLI,
Cursor/Grok Build and Kiro. Each runs with one command and takes about five minutes.

```bash
node scripts/mcp-spike/run.mjs copilot   # or cursor, kiro
```

The script:

- creates a throwaway workspace;
- writes the agent's project MCP file;
- adds one probe entry to the agent's global MCP file, after a byte-exact backup;
- prints the prompt to paste into the agent;
- restores the global file when you press Enter (or on Ctrl-C).

Only DeepWiki's public MCP server is contacted.

## What each run answers

| Question | How it shows |
|---|---|
| Is the project file read at all? | A probe record tagged `project` |
| Project vs global precedence | Only one `medraprobe` starts. Its tag says which file won. If both tags appear, the agent started both |
| Env var interpolation | `PROBE_INTERP` in the record is `inherited-ok` (expanded) or the literal `${…}` text |
| Env inheritance | `MEDRA_PROBE` in the record is `inherited-ok` |
| `type` on http entries | Whether `remote-typed` and `remote-untyped` each connect |
| SSE support and how to declare it | Whether `remote-sse` connects |

## Results

Fill in after each run.

| Agent | Version | Project file read | Winner on same name | Interpolation | Inheritance | http typed / untyped | SSE |
|---|---|---|---|---|---|---|---|
| Antigravity (CLI) | agy 1.5.30 | yes | **global** | none (literal) | yes | not run | not supported (docs) |
| Claude Code | 2.x | documented | project (docs) | `${VAR}` (docs) | n/a | `type` required (docs) | deprecated (docs) |
| Copilot CLI | 1.0.126 | yes, trusted folders only | project | `${VAR}` (unset → literal) | yes | both work | `type: "sse"` required |
| Cursor CLI | 2026.12.14 | yes, after approval | project | `${env:VAR}` and `${VAR}` | **no** (minimal env) | both work | works with or without `type` |
| Kiro CLI | 3.10.2 | yes | workspace | `${VAR}` (no approval asked in `--no-interactive`) | yes | both work | works with or without `type` |

Kiro CLI needs a login even for `kiro-cli mcp list`. `kiro-cli mcp status` only shows the configuration; to start the servers, use `kiro-cli chat --no-interactive --trust-all-tools "<prompt>"`.

The Copilot and Cursor SSE rows were tested against a local legacy-SSE server,
because DeepWiki's `/sse` now answers `410` ("SSE transport is deprecated").
To repeat that:

1. Run a server built with `@modelcontextprotocol/sdk` `SSEServerTransport` on `127.0.0.1`.
2. Point the `remote-sse` entries at it.

The Cursor CLI needs no login for `cursor-agent mcp list` and `cursor-agent mcp list-tools <name>`. Each server must first be approved with `cursor-agent mcp enable <name>`, run in the same environment as the listing, because the approval hash covers resolved variables.
