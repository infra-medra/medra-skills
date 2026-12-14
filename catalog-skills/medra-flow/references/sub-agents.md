# Sub-agents

Six steps run in a fresh context that never saw the work it judges or to keep the main session clean: the reviewer's check and the security audit at verify, the security threat model and the cold read at plan, implementer batches at apply, and learning harvest at archive. Independence and context hygiene are the point — an agent grading its own reasoning misses what it already rationalized, and raw build/harvest noise stays out of the main window.

## Dispatch

Start a general-purpose sub-agent (`Agent` on Claude Code, `invoke_subagent` on Antigravity) with only this prompt:

```
Read <skill-dir>/references/<brief>.md to the end and follow it.
Prefix every engine command with MEDRA_SUBAGENT=1.
Payload:
<the YAML payload the phase reference names>
```

- **Note it before you send it.** Append a line to `## Dispatched` in `docs/changes/<change>/handoff.md` — phase and round, receiver, the path it will write, `git rev-parse --short HEAD`, `sent` — and change `sent` to `returned` when it answers ([resume.md](resume.md)). A session that resumes after a compaction and finds `sent` with no file on disk waits for it instead of sending a second one, which would write a duplicate report for the same round.
- **Pointers, never content.** The payload names paths; the code, deltas and reports are read from disk by the receiver. Pasting them in leaks the sender's framing into an independent check.
- **Parallel when two run in one round** (reviewer and security at verify): one message, two dispatches.
- **Model tier**, when the runtime lets you choose: a high-reasoning tier for the security threat model and audit, mid-to-high for the reviewer, and standard/`inherit` for implementer batches and archive harvest. Otherwise inherit the session's.
- `MEDRA_SUBAGENT=1` makes the engine refuse `gate` and `verify-fix`: those are the user's and the coordinator's.

## Response

Each brief ends its final message with a YAML block (`status`, the verdict or counts, the path it wrote, `question` on `needs-decision`). The phase reference says how to check it. `status: invalid-dispatch` means your payload was wrong: fix the named field and dispatch again. `needs-decision` carries a question only the user can answer: ask it, then act on the answer.

## Without sub-agents

Run the brief yourself in a separate section headed with the receiver's name (`# Reviewer | Intake`), using only the payload and what the brief tells you to read. Apply its constraints for the duration, then return to your own role with only its response fields. Two receivers in one round run one after the other. Say in your summary that the check ran in the same session.
