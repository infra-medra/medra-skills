# Init

**Goal:** a project medra can work in — `docs/` scaffold, confirmed config, a ratified constitution, and, for an existing codebase that wants them, living specs of what the code does today.

**Ends at:** the constitution gate; the bootstrap-specs gate when specs were written.

## 1. Setup

- When `docs/config-flow.yaml` exists, read it and change only keys the user confirmed. Never overwrite `docs/` history.
- Otherwise ask, in one batch, for each setting you cannot read from the repo: `language` (BCP-47 tag for document prose and chat replies), `testing.mode` (`tdd` · `test-after` · `none`), `testing.command`, and — with `tdd` — whether provably additive edits to a test locked at red may pass without stopping (`testing.allow-additive-test-edits`; recommend yes: edits that weaken a test still stop). Take the test command from the repo's manifests and CI; never invent one.
- Do not ask about agents. This skill works the same in every agent that loads it; `integrations` in the config is read only by the `@medra.dev/flow` CLI, to decide which of its plugins to install. Leave the default unless the user says they also use that CLI.
- Run `medra init --language <tag> --testing-mode <mode> [--testing-command "<cmd>"] --json`, then set `allow-additive-test-edits` under `testing:` in `docs/config-flow.yaml` to the user's answer.
- When the runtime asks before each shell command, offer the rules that allow the engine and read-only git, with what they allow ([engine.md](engine.md) §Permission prompts); write them only on the user's yes.
- When the runtime picks the model automatically (GitHub Copilot's Auto), recommend once the strongest model the user's plan offers ([engine.md](engine.md) §Model).
- On Kiro, run `medra agents kiro --json` after setting `testing.command`, and again whenever it or `testing.checks` change: sub-agents run as that agent. Tell the user which commands it lets sub-agents run without a prompt (`allowed_commands`).

## 2. Constitution (skip when `status` reports it ratified)

- Read [constitution guide](../templates/constitution/guide.md) and [template](../templates/constitution/template.md), then the repo's `README.md`, `CLAUDE.md`/`AGENTS.md`, build and test config.
- Ask the principles you cannot ground in the code, at most 4 questions per batch.
- Write 3–9 articles grounded in this codebase: each a `MUST`/`MUST NOT` rule, a yes/no `**Gate:**` question and a Rationale.
- Run `medra validate --project constitution --json`, present it at the gate ([gate.md](gate.md)), and on approval run `medra constitution ratify --note "Initial ratification" --json`.

## 3. Bootstrap specs (only when the user asks, for existing code)

- Map the user-facing capabilities from the entry points (routes, commands, jobs, public modules). Confirm the map with the user first: capability names, unique 2–10 character ID prefixes, one-line purposes.
- For each capability write `docs/specs/<capability>/spec.md` from [spec guide](../templates/spec/guide.md) and [template](../templates/spec/template.md), describing the behavior the code has now — not the behavior it should have. Mark what the code does not settle `[NEEDS CLARIFICATION: …]`.
- Run `medra validate --project specs --json`, resolve the markers with the user, then gate.

## 4. Deliver

Report the config, the constitution version and article count, and the capabilities and requirements bootstrapped (from `medra status --json`). Suggest the commit `medra(init): scaffold, constitution v<version>` and name the next step: propose.
