---
applyTo: "**"
---

# medra-flow

- A message that starts with `/medra-flow` invokes the medra-flow skill. Load it before anything else: if its instructions are not already in this conversation and the skill tool refuses to load it, read the skill's `SKILL.md` with your file-reading tool — `.github/skills/medra-flow/SKILL.md` in the project, else `~/.copilot/skills/medra-flow/SKILL.md` — and follow it to the letter. Never do that work without it.
- Never edit `docs/changes/**/.medra.yaml` or `docs/changes/archive/INDEX.md`, and never tick a task or write an evidence line in `tasks.md` by hand: only the skill's engine (`scripts/medra.mjs`) writes them, and the user approves every gate.
