# Sentinel — Standalone Threat Model

Read [lens.md](lens.md) first. Model a proposed design, architecture or feature before implementation so mitigations land as concrete design decisions and tasks.

Start each phase with `# Security | {Intake | Surface | Modeling | Report | Response}`.

## 1. Intake & Surface

- Read the user's design description, proposal or architecture docs, plus the JSON output from `surface.mjs` (`manifests`, `sensitive_paths`).
- Extract exact stack versions from manifests/lockfiles. Never guess versions.
- Map protected assets, entry points added or changed, and server-side trust boundaries (assign boundary IDs `TB-01`, `TB-02`, ...).

## 2. STRIDE Modeling

Walk STRIDE (`Spoofing`, `Tampering`, `Repudiation`, `Information Disclosure`, `Denial of Service`, `Elevation of Privilege`; `ref.mjs stride <S|T|R|I|D|E>` gives each category's question and starting points) across each trust boundary and entry point for credible attack paths only:
- Rate `Severity` (`critical | high | medium | low | info`) and `Likelihood` (`high | medium | low`).
- Assign threat IDs `TM-01`, `TM-02`, ... and propose minimal, security-strengthening controls (`M-01`, `M-02`, ...).
- Name the ASVS requirement ids and the cheat sheet behind each control with `ref.mjs find <topic>`, and an ATT&CK technique id (`ref.mjs attack <topic>`) when a threat is attacker behavior worth naming ([lens.md](lens.md)).
- Verify controls against authoritative references (OWASP/ASVS/vendor docs; NVD/GHSA/KEV for added dependencies). Mark failed lookups `unreachable`.
- Record open user decisions explicitly as assumptions rather than guessing policy (e.g. whether an endpoint is intentionally public).

## 3. Report

Write using [templates/threat-model.md](../templates/threat-model.md). List threats without a mitigation or with partial coverage under `## Residual Risks`. Deliver a concise summary of the top threats and mitigations; write to disk only where the user wants it.
