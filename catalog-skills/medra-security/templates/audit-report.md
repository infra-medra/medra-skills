# Security Audit Report

**Verdict:** {fail | pass-with-findings | pass}
**Counts:** critical {n} · high {n} · medium {n} · low {n} · info {n}
**Unverified sources:** {n}

## Summary

{Concise scope and risk summary. Never claim the codebase "is secure".}

## Scanners & Checks Run

- {Command, tool version, exit code — or "None run (reason)".}

## Findings

### S-01 [{critical | high | medium | low | info}] {Short title}
- **Class:** {Access control | Auth & sessions | Injection & input | Data protection | Configuration | Secrets | Dependencies | Abuse & availability}
- **Origin:** {confirmed | hypothesis} · **Confidence:** {high | medium | low}
- **Location:** `{file}:{line}` (values masked with `[REDACTED]`)
- **Evidence:** {Code trace, diff hunk, scanner output, and verified advisory/standard ref or `unreachable`.}
- **Remediation:** {Concrete control that strengthens security.}

## Limitations

- {Files/paths not examined, missing runtime context, or unreachable external advisories.}
