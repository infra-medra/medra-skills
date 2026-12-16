# Gate protocol

A gate is a human decision about documents the user can inspect. Run every gate the same way. Write the gate render, section labels, decision question, options and surrounding chat message in the project's `language` (from `medra status`) — keep only `# medra-flow | Gate`, stage/track names (`proposal`, `plan`, `tasks`, `verify`, `fast`/`full`), paths, IDs and `pass`/`fail` values as shown.

1. **Validate first.** Run `medra validate <change> --stage <stage> --json` and fix every `error` finding. Present the gate only after it exits `0`: `gate --approve` refuses an invalid stage.
2. **Present the gate** with the render below: every document path, and each decision the user is arbitrating with your recommendation.
3. **Ask for the decision** with three options (in the project's `language`): **Approve**, **Request changes**, **Reject**. Use the runtime's structured question tool (`AskUserQuestion` on Claude Code, `ask_question` on Antigravity); without one, a numbered list, then wait for an explicit reply. **Every gate ends with this question — also when every check passed and you recommend Approve.** A passing verdict, a green suite or a reviewer `pass` is input to the user's decision, not the decision: presenting the result and naming the next phase without the question skips the gate, and the next phase is then refused (`gate` stays `pending`).
4. **Record it in the user's words:**
   - Approve → `medra gate <change> <gate> --approve --note 'user: "<their reply, verbatim>"'` — with a choice tool, the option they picked plus any text they added. The note makes the approval auditable in `.medra.yaml`; never write words the user did not say.
   - Request changes → `medra gate <change> <gate> --request-changes --note "<the user's words>"`, apply the changes, return to step 1.
   - Reject → `--request-changes --note "rejected: <reason>"`, and end the phase.

A direct go-ahead answering the gate (e.g. "Approved", "LGTM", "Go ahead", "Pode seguir") is an approval; silence, a vague nudge to keep going ("ok, continue", "ok, continua"), or an answer to another question is not — ask again with the same options. Only the main session records a gate; a sub-agent never runs `gate`.

Record the decision in the turn it arrives: an approval left in the chat is lost to a compaction. A recorded gate is the safest point of the whole workflow — every decision so far is on disk — and the right moment to suggest a fresh session before the next phase.

After recording `--approve`, a single-phase invocation **ends the phase** with the suggested commit message and next step: do not advance to the next phase unless the user invoked `"run it"` (continuous mode) or explicitly asked to continue in their approval message.

When nobody is there to answer (an unattended run), end the turn with the gate render and the question. Never approve on the user's behalf.

```
> # medra-flow | Gate
> *{change} · {gate} · track {fast|full}*
>
> 📄 **Documents**
> - `{path}` — {one line}
>
> 🧭 **Decide**
> - {decision the user is arbitrating, with your recommendation}
>
> 📊 **Checks**
> Validate: `pass` · Open markers: `0`
> {stage-specific counts, e.g. Requirements: `3` · Tasks: `9` · Coverage: `7/7`}
>
> 💬 **Pending notes**
> — {earlier request-changes notes for this gate; omit the section when none}
```

## Gates by phase

| Gate | Hashes (any later edit makes it `stale`) | Prerequisite |
|---|---|---|
| `proposal` | proposal.md and every delta; fast track: also tasks.md | — |
| `plan` | plan.md, `contracts/**`, threat-model.md when present | `proposal` approved, track `full` |
| `tasks` | tasks.md without checkboxes and evidence lines | `plan` approved |
| `verify` | every stage document, the latest verify report and, when present, the latest security report | every task done |

A `stale` gate counts as not approved. Re-run that gate; do not edit the hashed documents after approval to "fix them quietly".

### Combined `plan + tasks` gate (full track)

When `plan` flows directly into `tasks` before approval:

1. Run `medra validate <change> --stage plan --json` and `medra validate <change> --stage tasks --json`; fix every `error` before presenting.
2. Render one gate (`{change} · plan + tasks · track full`) listing `plan.md`, `contracts/**`, `threat-model.md` (when present) and `tasks.md`, with both stages' checks.
3. On **Approve**, record both engine gates in order with the user's words: `medra gate <change> plan --approve --note 'user: "<their reply, verbatim>"'` then `medra gate <change> tasks --approve --note 'user: "<their reply, verbatim>"'`.
4. On **Request changes**, record `--request-changes` on `plan` (if the design/plan changed) or `tasks` (if only tasks changed), apply the edits, and re-validate both stages before presenting again.
