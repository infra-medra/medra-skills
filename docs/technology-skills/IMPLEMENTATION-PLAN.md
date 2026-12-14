# Technology Skills Manager — Implementation Plan

Status (2026-12-14): phases 1–7 implemented; phase 8 partly (docs done; Windows CI job pending). Scanner: Snyk Agent Scan replaced by the open-source Cisco skill-scanner (ADR-017), spike done. Spikes pending: Cursor and Copilot. Each phase ends with `npm test` green (existing + new tests), `npm pack --dry-run` checked, and the SDLC regression gate below.

## SDLC regression gate (every phase)

- Existing tests unchanged and passing: `test/install.test.js`, `test/medra-flow.test.js`, `test/slices.test.js`, `test/new-skills.test.js`, `test/conformance/*`.
- New test `test/tech-compat.test.js`: `list`, `install`, `uninstall`, `status`, `doctor`, `-h`, `-v` produce byte-identical stdout/JSON and exit codes vs. a golden capture from v0.2.0, and create no `.medra-skills/` directory, make no network call, spawn no `git`/scanner process.
- `git diff --stat catalog-skills/` is empty for every PR of this project.
- Optional before release: `eval/medra-flow` smoke (`P1,G1,S1`) on one driver to confirm the SDLC skills behave as before.

## Phases

| # | Phase | Deliverables | Depends on | Acceptance criteria |
|---|---|---|---|---|
| 1 | Discovery & architecture | This folder: ARCHITECTURE, ADR, IMPLEMENTATION-PLAN, AGENT-COMPATIBILITY, SOURCE-CATALOG, SECURITY | — | Approved by maintainer; open questions answered |
| 1b | **Spikes** (throwaway, outside the repo) | (a) Scanner: run the pinned scanner on fixture skills (clean, injected prompt, remote exec, secret) and on the bundled skills; capture JSON + exit codes; confirm it runs offline (b) Cursor: confirm Cursor IDE vs Grok Build skill dirs on a real install (c) Copilot: confirm duplicate-name behaviour `.claude/skills` + `.github/skills` | 1 | Findings appended to SECURITY.md / AGENT-COMPATIBILITY.md; contract fixtures recorded |
| 2 | Registry & catalog | `lib/tech/model.js`, `registry/{sources,catalog,git-source,local-source}.js`, `catalog/{sources,technologies,agents}.json`; commands `tech sources list|add|remove|verify`, `tech search`, `tech info`, `tech list` | 1b | Lists skills of `dotnet-skills` at a pinned commit from a local git fixture; search by tech/alias/category; info shows source, license, commit, agents; no install code yet |
| 3 | Security validation | `security/{cisco-skill-scanner,static-checks,policy,validate,audit}.js`, staging; `tech scan`, `tech approve`, `doctor --security` | 2 | All tests in SECURITY.md §10 pass with mocked scanner; real-scanner job (opt-in) green against pinned version |
| 4 | Installation engine | `install/{engine,staging,lockfile,deps}.js`; `tech add|update|remove|install|installed` | 3 | Idempotent add; rollback leaves targets unchanged on injected failure at each step; lockfile reproduces identical hashes on a clean dir; dependency cycle/conflict detection; refuses unmanaged/`gh`-managed/bundled skill folders |
| 5 | Agent adapters | `adapters/{index,claude,kiro,antigravity,copilot,cursor}.js` | 4 | Per-adapter tests: dirs per scope, detect with fake HOME, validate rules, limitations text; duplicate-visibility warnings per AGENT-COMPATIBILITY §4 |
| 6 | CLI | dispatch in `bin/medra-skills.js`, `lib/tech/cli.js`, USAGE, `--json` everywhere, exit codes | 5 | `tech-compat` golden test green; help text; USER-GUIDE.md |
| 7 | Stack detection & profiles | `stack/{detect,profiles}.js`, `catalog/stack-rules.json`, `catalog/profiles/*.json`; `stack detect|recommend|install-recommended`, `profile …` | 6 | Fixture repos (.NET+Angular, Next.js, FastAPI, plain Node, monorepo) produce expected technologies with evidence; `package.json` alone ≠ React; no install without confirmation |
| 8 | Stabilization | Windows CI job, docs, CHANGELOG, README section | 7 | Full suite on ubuntu/windows × Node 20/22; docs reviewed; minor release |

Phases 2–7 are each one PR (or a few small ones). Phase 2 can start in parallel with spike 1b(b)/(c); Phase 3 needs spike 1b(a).

## Risks and compatibility matrix

| # | Risk | Likelihood | Impact | Mitigation | Owner phase |
|---|---|---|---|---|---|
| R1 | Change to `bin/medra-skills.js` alters existing command behaviour | Low | High | Lazy dynamic import; golden compat test; no edits to existing functions | 6 |
| R2 | Scanner JSON/exit codes change between versions | Medium | High | Tested version recorded; schema check fails closed; mock mirrors the observed format | 3 |
| R3 | Scanner starts MCP servers or reads user configs | Low | High | Explicit path only, never `--ci`/dangerous flags, redirected HOME, MCP files refused in staging; spike verifies with network capture | 1b, 3 |
| R4 | Scanner (Python) not installed on the user's machine | High | Medium | Fail closed with the install command (`pipx install cisco-ai-skill-scanner`); cache by hash; admin override documented | 3 |
| R5 | Open-source scanners can be evaded (independent test bypassed all eight tried) | High | High | Own static checks + rule-conflict checks + policy + human approval for medium; never presented as a guarantee | 3 |
| R6 | Cursor ↔ Grok Build rename changes paths | Medium | Medium | Spike 1b(b); adapter paths in `catalog/agents.json` (data, not code) with `verified_at` | 1b, 5 |
| R7 | Duplicate skill visibility (Copilot/Cursor read `.claude/skills`) | High | Low–Medium | Read-set computation, warnings, `--strict-duplicates` | 5 |
| R8 | Sources have no releases; branch drift | High | Medium | Commit pinning; hash re-check; re-scan on change | 2, 4 |
| R9 | Catalog gaps for priority techs (Angular, Node, Python…) | High | Medium | Honest "no vetted skill" output; evaluate awesome-copilot per skill; decide on authored skills after | 2, 7 |
| R10 | License ambiguity (anthropics/skills, vercel LICENSE 404) | Medium | Medium | License resolution order + `unknown` → approval/block | 3 |
| R11 | `git` not installed | Low | Low | Exit 4 with message; local sources still work | 2 |
| R12 | Approver identity cannot be authenticated locally | Certain | Low–Medium | Documented; admin `approvers` list; audit trail; org enforcement belongs to CI policy | 3 |
| R13 | Windows paths / atomic rename | Medium | Medium | `path.win32` checks in static checks; rename-within-same-volume staging; Windows CI | 4, 8 |
| R14 | Package size growth | Low | Low | Code only, small JSON catalog; `npm pack --dry-run` size check | 6 |
| R15 | Other tools (`gh skill`, `npx skills`, Kiro import) manage the same dirs | Medium | Medium | Detect foreign provenance; never overwrite; report as `managed-by:<tool>` | 4 |

## Estimated size

~2,500–3,500 lines of code + ~1,500 lines of tests across phases 2–7. Each phase is independently releasable behind the `tech` namespace (marked experimental in USAGE until Phase 8).

## Definition of done

The acceptance criteria in the project brief (§20), verified by: the compat golden test (SDLC preservation), per-phase tests (manager features), adapter tests ×5, SECURITY.md §10 tests, and a Windows + Linux CI matrix.
