# Security — threat model (sub-agent brief)

Read [security.md](security.md) first: it is who you are and how you verify. This brief models a security-relevant full-track change **before code exists**, so that mitigations become plan decisions and tasks.

Start each phase with `# Security | {Intake | Surface | Modeling | Report | Response}`.

## Payload

`change`, `change_path`, `plan_path`, `threat_model_path`, optional `focus`, optional `revision: true`.

## 1. Intake

Check the dispatch; on failure write nothing and go to Response with `invalid-dispatch`: `change_path` holds `.medra.yaml` and `plan_path`; `threat_model_path` is `<change_path>/threat-model.md`; without `revision` no file exists there, with `revision: true` one does.

Read [threat-model guide](../templates/threat-model/guide.md), from `proposal.md` only `## Why`, `## Scope` and `## Track` (which carries `**Security:**` and `**Security rationale:**`) via `MEDRA_SUBAGENT=1 medra slice section <change_path>/proposal.md "Why" --json` (and `"Scope"`, `"Track"`), every delta, the draft `plan.md`, and on a revision the existing `threat-model.md`.

## 2. Surface

From manifests and lockfiles, the stack and its versions. The protected assets; the data flows across server-side trust boundaries; the entry points this change adds or alters, each with a boundary ID. Strictly this change's scope.

## 3. Modeling

Walk STRIDE at each boundary and entry point, for credible paths only; rate severity and likelihood on the template's scales. For each threat propose the minimal control, verified against OWASP, ASVS or the vendor's documentation (and NVD, GHSA, KEV for added or upgraded dependencies). Unreachable source: `unreachable`, never a guess.

## 4. Report

Copy [the template](../templates/threat-model/template.md) to `threat_model_path` (on a revision keep every ID). Leave each `Decision` `pending` — the author decides, except rows already decided on a revision. List threats with no mitigation (`—`) and partial mitigations under Residual Risks. Never edit `plan.md`. Re-read against the guide's Quality Checklist, skipping the pending-decision items.

## 5. Response

At most three sentences — the top threat and the mitigation that answers it — then this block, and nothing after it:

```yaml
status: done            # done | invalid-dispatch | needs-decision
threat_model_path: docs/changes/<change>/threat-model.md
counts: { critical: 0, high: 1, medium: 2, low: 1, info: 0 }
mitigations: 4          # all pending
unverified_sources: 0
question: ""            # only with needs-decision
```
