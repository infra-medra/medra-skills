# Threat Model

**Target:** {feature or system}
**Scope:** {files, services or design reviewed}
**Unverified sources:** {count}

## Surface & Trust Boundaries

- **Stack:** {runtime/frameworks and pinned versions from manifests/lockfiles}
- **Assets:** {data, credentials, funds or state to protect}
- **Trust Boundaries:**
  - `TB-01`: {untrusted caller -> server boundary}

## Threats (STRIDE)

| ID | Category | Boundary | Attack Path | Severity | Likelihood |
|---|---|---|---|---|---|
| TM-01 | {Spoofing/...} | TB-01 | {credible scenario} | {high} | {medium} |

## Mitigations

| ID | Mitigation | Threats | Source / Verification | Status |
|---|---|---|---|---|
| M-01 | {minimal control} | TM-01 | {OWASP/ASVS/vendor ref or unreachable} | proposed |

## Residual Risks

- {Threats unmitigated, assumptions pending user decision, or limitations.}
