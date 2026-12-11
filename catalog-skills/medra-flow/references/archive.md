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

## 2. Harvest

- Read [learnings guide](../templates/learnings/guide.md). Inspect the archived change: every `reviews/` round, and from `.medra.yaml` only `gate_notes` (accepted-risk notes among them), `reviews`, `blockers` and `track_history` — never the whole file, whose test snapshots and handoff hashes are machine state (`awk '/^(gate_notes|reviews|blockers|track_history):/{p=1;print;next} /^[a-z_]+:/{p=0} p' .medra.yaml`).
- Compare with `## Active` in `docs/learnings.md` (`sed -n '/^## Active/,/^## [^A]/p'`) — the promoted and retired entries are history. Skip what the living specs or the constitution already say, and raw incident logs.
- `medra learn bump <L-NNN> --change <change>` an entry that recurred; otherwise `medra learn add --type lesson|preference --title "<t>" --statement "<s>" --change <change>` with the narrowest scope (`--capabilities`, `--paths`, `--stages`). Confirm `medra validate --project learnings --json` exits `0`.

## 3. Compact (when `medra learn status --json` reports `over_budget: true` or stale entries)

Merge entries that state the same rule into the one with more occurrences (`medra learn merge`). Retire stale ones (`medra learn retire --reason stale`) unless the entry guards a rare, costly failure — then bump it with this change. Repeat until `over_budget: false`.

## 4. Promote (when `medra learn candidates --json` lists any)

Read [constitution guide](../templates/constitution/guide.md). Draft each candidate as a proposed article: a `MUST` rule with a yes/no Gate. Present the amendment gate ([gate.md](gate.md)); only on approval, add the article to `docs/constitution.md`, run `medra constitution ratify --bump minor --note "<summary>" --source <L-NNN>`, then `medra learn promote <L-NNN> --article <Roman>`.

## 5. Deliver

Report the archived path, specs added/modified/removed, learnings added/bumped/merged/retired/promoted, and the constitution version. Suggest `medra(<change>): archive — <summary>`. Next: propose the next change.
