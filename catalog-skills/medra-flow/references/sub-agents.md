# Sub-agents

Six steps run in a fresh context that never saw the work it judges or to keep the main session clean: the reviewer's check and the security audit at verify, the security threat model and the cold read at plan, implementer batches at apply, and learning harvest at archive. Independence and context hygiene are the point — an agent grading its own reasoning misses what it already rationalized, and raw build/harvest noise stays out of the main window.

## Dispatch

A sub-agent starts with nothing: not this skill, not the `medra` alias, not the project root. The prompt gives it all three, so it never searches for them. Resolve once, as absolute paths: `<skill-dir>` (the directory holding `SKILL.md`) and `<root>` (the project root, holding `docs/config-flow.yaml`). Then start a general-purpose sub-agent with only this prompt:

```
Read <skill-dir>/references/<brief>.md to the end and follow it.
Project root: <root>. Run every command from it; every path in the payload is relative to it.
Engine: where the brief says `medra <verb>`, run `MEDRA_SUBAGENT=1 node <skill-dir>/scripts/medra.mjs <verb> --json`. There is no `medra` on PATH: do not search for one.
Do not load the medra-flow skill: the brief is complete.
Payload:
<the YAML payload the phase reference names>
```

- **Note it before you send it.** Append a line to `## Dispatched` in `docs/changes/<change>/handoff.md` — phase and round, receiver, the path it will write, `git rev-parse --short HEAD`, `sent` — and change `sent` to `returned` when it answers ([resume.md](resume.md)). A session that resumes after a compaction and finds `sent` with no file on disk waits for it instead of sending a second one, which would write a duplicate report for the same round.
- **Pointers, never content.** The payload names paths; the code, deltas and reports are read from disk by the receiver. Pasting them in leaks the sender's framing into an independent check.
- **Payload paths.** `change_path` is the change directory, `docs/changes/<change>` — never a file inside it. `archived_path` likewise. Every path is relative to `<root>`.
- **One receiver per role and round.** Never send a second agent (another skill's reviewer or auditor) to do the same check: two reports for one round contradict each other and double the cost.
- **Parallel when two run in one round** (reviewer and security at verify): one message, two dispatches.
- **Model tier**, when the runtime lets you choose: a high-reasoning tier for the security threat model and audit, mid-to-high for the reviewer, and standard/`inherit` for implementer batches and archive harvest. Otherwise inherit the session's.
- `MEDRA_SUBAGENT=1` makes the engine refuse `gate` and `verify-fix`: those are the user's and the coordinator's.

## By runtime

| Runtime | Dispatch with | Know this |
|---|---|---|
| Claude Code | `Agent` (general-purpose) | Two dispatches in one message run in parallel |
| Antigravity | `invoke_subagent` | — |
| GitHub Copilot | `task` (general-purpose agent) | The agent is synchronous: once it returns it takes no follow-up message. Answer a `needs-decision` by dispatching again with what remains. The shell tool returns before a long command ends: keep reading the same shell until it exits, never start the command again |
| Kiro | `subagent` (`use_subagent`) | Every shell call a sub-agent makes asks the user for approval, one by one, through the main session — while the sub-agent shows as running, so an unseen prompt looks like a hang (idle timeout: 1 h). Dispatch only when the session trusts the shell (`--trust-all-tools`, `shell` in `--trust-tools`, or the user chose to always allow these commands for the session or workspace); otherwise run the brief inline (§Without sub-agents), where each prompt appears in the main chat, and say why |
| Any other, or none | — | §Without sub-agents |

## Response

Each brief ends its final message with a YAML block (`status`, the verdict or counts, the path it wrote, `question` on `needs-decision`). The phase reference says how to check it. `status: invalid-dispatch` means your payload was wrong: fix the named field and dispatch again. `needs-decision` carries a question only the user can answer: ask it, then act on the answer.

## Without sub-agents

Run the brief yourself in a separate section headed with the receiver's name (`# Reviewer | Intake`), using only the payload and what the brief tells you to read. Apply its constraints for the duration, then return to your own role with only its response fields. Two receivers in one round run one after the other. Say in your summary that the check ran in the same session.

## Long commands

The full suite and some test commands take minutes, and a second run while the first is still going only doubles the wait (and can make both fail). So a long command runs **once**, and you wait for that run:

- When the runtime has its own background mode (Claude Code `run_in_background`, Copilot's shell that keeps running after it returns), use it and read that same process until it exits.
- Otherwise — and always on Kiro, which kills a foreground command after about two minutes — start it detached, with its output in a file, in one call:
  `nohup sh -c 'node <skill-dir>/scripts/medra.mjs suite <change> --json; echo "exit=$?"' > <tmp>/medra-suite.out 2>&1 &`
  On Windows PowerShell: `Start-Process node -ArgumentList '<skill-dir>/scripts/medra.mjs','suite','<change>','--json' -RedirectStandardOutput <tmp>\medra-suite.out -NoNewWindow`.
  Then poll that file every 30 s or more until it holds the engine's JSON result (and, on Unix, the `exit=` line). A `;` or a redirect alone is not detached: without `nohup … &` the runtime still waits for it, and kills it.
- Never start the command again, or a narrower one "to see the output" (`node --test`, `dotnet test`), while a run is in flight: check first whether it is still running.

`medra suite` itself guards against a lost run: a second call waits for the one in flight, and on unchanged code it returns the last green run (`reused: true`) without running anything.

Tell the user what is running and roughly how long it took last time.
