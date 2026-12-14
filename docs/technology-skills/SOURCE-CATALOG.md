# Source Catalog

Sources evaluated on **2026-12-14** from their GitHub pages, READMEs, LICENSE files and skill folders. "Official" means **owned by the organization that owns the technology**; it does not mean the content is reviewed, supported or safe. Every source is untrusted input to the security pipeline ([SECURITY.md](SECURITY.md)) regardless of trust level.

## 1. Trust levels

| Level | Meaning | Default policy effect |
|---|---|---|
| `vendor` | Repo owned by the technology vendor's GitHub org (verified org, matches the technology) | Scanned; normal policy |
| `vendor-sample` | Vendor org, explicitly "sample" / "not a supported product" | Scanned; normal policy; shown as sample |
| `community` | Third party or mixed contributions | Scanned; `standard` asks approval for medium findings, `strict` requires approval for every skill |
| `private` | Added by the user/admin (internal git, local dir) | Scanned unless admin policy exempts the source by id |
| `index-only` | Lists links; distributes no skills | Never installed from; may seed discovery of new sources after manual review |

## 2. Evaluated sources

| Source id | Repository | Owner | Type | Distributes skills? | Layout | Approx. skills | License | Trust | Versioning | Compatible agents (claimed) |
|---|---|---|---|---|---|---|---|---|---|---|
| `dotnet-skills` | https://github.com/dotnet/skills | .NET team (.NET Foundation) | git | **Yes** | `plugins/<plugin>/skills/<name>/SKILL.md`, 17 plugins | not tallied (17 plugins) | MIT | `vendor` | Per-plugin `plugin.json` / `version.json`; no releases | Copilot CLI, Claude Code, VS Code, Cursor, Codex |
| `microsoft-skills` | https://github.com/microsoft/skills | Microsoft | git | **Yes** (+ agents, prompts, MCP configs) | `.github/skills/<name>/` (symlinked from `.github/plugins/*/skills/`) | ~174 (README) / 175 (explorer) | MIT | `vendor` (marked "Work in Progress") | No releases, no per-skill version | Copilot CLI, VS Code, Claude Code, OpenCode |
| `anthropic-skills` | https://github.com/anthropics/skills | Anthropic | git | **Yes** | `skills/<name>/SKILL.md` | 19 | **Mixed / unclear**: no root LICENSE; README says "many" are Apache-2.0, docx/pdf/pptx/xlsx named; others unstated; `THIRD_PARTY_NOTICES.md` present | `vendor` for Claude-related skills; README: "demonstration and educational purposes" | No releases/tags | Claude.ai, Claude Code, Claude API |
| `github-awesome-copilot` | https://github.com/github/awesome-copilot | GitHub org, third-party contributions | git | **Yes** (+ agents, instructions, plugins, hooks) | `skills/<name>/` | ≥ 100 | MIT | `community` (README: "sourced from third-party developers") | None | Copilot (+ any skills runtime) |
| `vercel-agent-skills` | https://github.com/vercel-labs/agent-skills | Vercel | git | **Yes** | `skills/<name>/SKILL.md` (+ 4 `.zip`) | 9 | MIT per README; **LICENSE file 404 at HEAD** | `vendor` for Vercel/Next/React-at-Vercel topics | Per-skill `metadata.version` (e.g. `4.0.0`); README claims releases, none shown | Via `npx skills` (multi-agent) |
| `google-gemini-skills` | https://github.com/google-gemini/gemini-skills | Google (`google-gemini` org) | git | **Yes** | `skills/<name>/` | 5 | Apache-2.0 | `vendor-sample` ("not an officially supported Google product") | Root `plugin.json`; no releases | Claude, Cursor, Codex, Antigravity, `npx skills` |
| `aws-sample-agent-skills` | https://github.com/aws-samples/sample-agent-skills | AWS (`aws-samples`) | git | **Yes** | root `<name>/` | 4 (office/pdf) | MIT-0 (note: `pdf-to-markdown` depends on AGPL-3.0 PyMuPDF) | `vendor-sample` (not supported product) | None (6 commits) | Kiro, Claude Code |
| `voltagent-awesome` | https://github.com/VoltAgent/awesome-agent-skills | VoltAgent (community) | index | **No — curated link list** (~1,500 links) | README | — | MIT | `index-only` | None | — |
| — | `awslabs/agent-skills` | — | — | **Not found** (404) | — | — | — | — | — | — |
| — | `GoogleCloudPlatform/agent-skills` | — | — | **Not found** (404) | — | — | — | — | — | — |
| — | `google-gemini/gemini-cli-extensions` | — | — | **Not found** (404) | — | — | — | — | — | — |

Not yet evaluated (seen, pending): `google/skills` (referenced by gemini-skills), `awslabs/aidlc-workflows` (MIT-0, "steering rules" — format unverified), `aws-samples/sample-collaborative-ai-dlc`.

### Notable risks found during evaluation

- `dotnet/skills` — the `dotnet` plugin declares a C# LSP server launched through the .NET CLI. The manager installs **skill folders only**, never plugin manifests or LSP/MCP declarations.
- `microsoft/skills` — `.vscode/mcp.json` references third-party MCP servers; skills are symlinks into plugin folders (staging must resolve symlinks **inside the repo only** and refuse links that leave it); the `azure` plugin is copied from another repo.
- `github/awesome-copilot` — `conventional-commit` tells the agent to run `git commit` with "no confirmation needed": an example of an instruction that conflicts with user-confirmation norms (and with `medra-flow`'s "never commit without explicit go" rule). Static checks flag such patterns.
- `vercel-labs/agent-skills` — `deploy-to-vercel` runs `vercel deploy` / `git push` and sends code to Vercel. README/directory disagree on skill names.
- `anthropics/skills` — license per skill must be read from the skill (frontmatter `license` or bundled file); unknown license → policy `license: unknown` decision.
- `aws-samples/sample-agent-skills` — Python scripts via `uv`; AGPL transitive dependency.
- None of the sources tag releases → **commit pinning is mandatory**.

## 3. Technology coverage (verified only)

What the catalog can honestly map today. "Gap" = no evaluated source distributes a skill for it; the manager shows it as uncovered rather than inventing a mapping.

| Category | Technologies with a verified candidate source | Gap (no verified skill source yet) |
|---|---|---|
| Backend | .NET, C#, ASP.NET Core, EF/data (`dotnet-skills`); Azure SDK per language — Python, .NET, TypeScript, Java (`microsoft-skills`) | Node.js, NestJS, Express, FastAPI, Django, Spring Boot, Kotlin, Go, PHP, Laravel, Ruby/Rails, Rust, Scala, Elixir |
| Frontend | React, React Native, Next.js/Vercel (`vercel-agent-skills`); Blazor (`dotnet-skills`) | Angular, Vue, Nuxt, Svelte, SvelteKit, Astro, SolidJS |
| Databases | Cosmos DB (`microsoft-skills`) | SQL Server, PostgreSQL, MySQL, MongoDB, Redis, Oracle, Elasticsearch, OpenSearch, DynamoDB |
| Cloud | Azure (`microsoft-skills`, some in `github-awesome-copilot`); Gemini API (`google-gemini-skills`) | AWS (only office/pdf samples), GCP |
| DevOps | — (some Azure deploy skills in `github-awesome-copilot`, unreviewed) | Docker, Kubernetes, Helm, Terraform, Pulumi, GitHub Actions, Azure DevOps, GitLab CI, Argo CD, Nginx |
| Architecture | — | All (Clean, Hexagonal, DDD, CQRS, EDA, …) |
| Testing & quality | `webapp-testing` (`anthropic-skills`), .NET testing (`dotnet-skills`) | BDD, contract, performance, mutation |
| Security | `codeql` (`github-awesome-copilot`) | OWASP, OAuth/OIDC, JWT, IAM, RBAC/ABAC |
| Observability | — | OpenTelemetry, Prometheus, Grafana, Datadog, App Insights |
| Messaging | — | RabbitMQ, Kafka, Service Bus, SQS, Event Hubs, gRPC, GraphQL |
| AI | `mcp-builder`, `skill-creator`, `claude-api` (`anthropic-skills`); Gemini API (`google-gemini-skills`); Azure AI (`microsoft-skills`) | RAG, vector DBs, evaluation (generic) |

The gap list is large. The plan ([IMPLEMENTATION-PLAN.md](IMPLEMENTATION-PLAN.md), Phase 2) is to (1) evaluate `github-awesome-copilot` skill by skill for the gaps it may cover, (2) evaluate the remaining candidates above, and (3) only then decide which gaps justify medra-authored skills. The catalog format allows a technology entry with **no** skill, so `stack recommend` can say "no vetted skill for Angular yet" instead of recommending something unvetted.

## 4. Catalog entry format (`catalog/sources.json`)

```jsonc
{
  "id": "dotnet-skills",
  "type": "git",                                   // git | local | index
  "url": "https://github.com/dotnet/skills",
  "skill_globs": ["plugins/*/skills/*/SKILL.md"],  // where SKILL.md folders live
  "owner": ".NET team (.NET Foundation)",
  "trust": "vendor",
  "license": "MIT",
  "default_ref": "main",                           // resolved to a commit at add/update time; never stored as a pin
  "notes": ["plugin manifests and LSP declarations are not installed"],
  "verified_at": "2026-12-14"
}
```

User and admin sources use the same shape in `.medra-skills/sources.json` (project) or `~/.medra-skills/sources.json` (global). A project source file cannot lower the trust of, or exempt, a source — only the admin policy can (see [SECURITY.md](SECURITY.md) §5).

## 5. Re-verification

Each source carries `verified_at`. `tech sources verify` re-checks: repo reachable, LICENSE present, skill globs still match, owner unchanged. Sources older than 180 days are flagged by `doctor`.
