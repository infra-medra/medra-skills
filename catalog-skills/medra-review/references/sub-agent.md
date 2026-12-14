# Reviewer sub-agent dispatch

Fresh context keeps the reviewer from rationalizing design choices made while writing the code.

## Dispatch

Start a sub-agent (`Agent` on Claude Code, `invoke_subagent` on Antigravity) with only pointers — never paste the diff or your conclusions into the prompt:

```text
Read <skill-dir>/references/inspection.md to the end and follow it, formatting findings per <skill-dir>/templates/report.md.
Payload:
root: <repo_root>
mode: <working-tree | branch | staged | base | last-commit>
base: <git_ref>
changed_files:
  - <file1>
  - <file2>
```

Use a mid-to-high reasoning tier when the runtime allows model selection; otherwise inherit.

## Without sub-agents

Run [inspection.md](inspection.md) yourself under a clearly separated heading `# Reviewer | Intake`, inspecting only from `base` and `changed_files`, without justifying prior edits. Note in your delivery that the review ran in the same session.
