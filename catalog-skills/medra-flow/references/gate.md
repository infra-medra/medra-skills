# Gate protocol

A gate is a human decision about documents the user can inspect. Run every gate the same way.

1. **Validate first.** Run `medra validate <change> --stage <stage> --json` and fix every `error` finding. Present the gate only after it exits `0`: `gate --approve` refuses an invalid stage.
2. **Present the gate** with the render below: every document path, and each decision the user is arbitrating with your recommendation.
3. **Ask for the decision** with three options: **Approve**, **Request changes**, **Reject**. Use the runtime's structured question tool (`AskUserQuestion` on Claude Code, `ask_question` on Antigravity); without one, a numbered list, then wait for an explicit reply.
4. **Record it in the user's words:**
   - Approve → `medra gate <change> <gate> --approve`
   - Request changes → `medra gate <change> <gate> --request-changes --note "<the user's words>"`, apply the changes, return to step 1.
   - Reject → `--request-changes --note "rejected: <reason>"`, and end the phase.

Silence, "ok, continue", or an answer to another question is not an approval: ask again with the same options. Only the main session records a gate; a sub-agent never runs `gate`.

Record the decision in the turn it arrives: an approval left in the chat is lost to a compaction. A recorded gate is the safest point of the whole workflow — every decision so far is on disk — and the right moment to suggest a fresh session before the next phase.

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
