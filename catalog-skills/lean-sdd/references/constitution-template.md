# Project Constitution

Keep this file concise (<= 80 lines). Capture only durable project guardrails.

## Stack & Structure

- Language / runtime: <e.g., Python 3.12 / TypeScript 5 / .NET 9>
- Test / build commands: `<cmd>`
- Key directories: `<dir>` — purpose

## Architecture Guardrails

- <e.g., Keep domain logic free of framework imports.>
- <e.g., Validate external input at system boundaries.>

## Coding & Verification Standards

- Smallest diff that satisfies the active spec.
- Every behavioral change includes or updates targeted tests.
- No speculative abstractions or unrelated refactors.

## Hard Constraints

- <e.g., No new dependencies without explicit approval.>
- <e.g., Do not commit secrets or alter CI without a spec.>
