# Archive

**Goal:** close the change — merge its deltas into the living specs, move it to the archive, and turn what it taught into lessons, so the next change starts smarter.

**Ends at:** the amendment gate, only when a lesson reaches the promotion threshold.

**Role:** author. Learnings change only through `medra learn`, from evidence on disk; living specs change only through `medra archive`.

## 1. Merge

- `medra archive <change> --dry-run --json`. On exit `3`, resolve per §Conflicts, then stop: the user re-approves `verify`.
- On `0`, run `medra archive <change> --json` and confirm `medra validate --project specs --json` exits `0`.

### Conflicts (`archive` exit `3`)

| Problem | Resolution |
|---|---|
| `missing-target` | Another change removed or renamed the requirement. Read the current living spec block, rewrite the delta against it, stop for the verify gate |
| `added-collision` | Another change took the ID. Take the next free ID; update the delta, `tasks.md` and the test scenario citations; re-run `medra coverage`; stop for the verify gate |
| `post-merge-invalid` | Fix the named delta block so the merged living spec validates; stop for the verify gate |

## 2. Harvest (sub-agent)

- Note the dispatch in `<archived_path>/handoff.md` (`## Dispatched`: `archive · harvest · docs/learnings.md · HEAD <sha> · sent`), then dispatch a sub-agent with [archive-harvest.md](archive-harvest.md) per [sub-agents.md](sub-agents.md). Payload: `change`, `archived_path`, `capabilities` (comma-separated capabilities touched).
- Mark the line `returned` when it finishes. If sub-agents are unavailable, follow [archive-harvest.md](archive-harvest.md) inline per [sub-agents.md](sub-agents.md) §Without sub-agents.
- If the harvest response returns `needs-decision`, ask the user and act on the answer before proceeding.

## 3. Promote (when harvest returns `candidates`)

Read [constitution guide](../templates/constitution/guide.md). Draft each candidate as a proposed article: a `MUST` rule with a yes/no Gate. Present the amendment gate ([gate.md](gate.md)); only on approval, add the article to `docs/constitution.md`, run `medra constitution ratify --bump minor --note "<summary>" --source <L-NNN>`, then `medra learn promote <L-NNN> --article <Roman>`.

## 4. Deliver

Report the archived path, specs added/modified/removed, learnings added/bumped/merged/retired/promoted, and the constitution version. Suggest `medra(<change>): archive — <summary>`. Next: propose the next change.
