# Pass 46 — WW/Central/MCP integration failure containment

## Objective

Harden MWA's existing WW, Central and MCP integration contracts against malformed host data, unsafe endpoints, stale credentials, replay, retry storms, ambiguous outcomes and self-certified verification.

## Scope

1. Strengthen host descriptor, delegation request and receipt validation.
2. Add sequenced host-event validation with explicit evidence and verifier identity for verification events.
3. Make verification separate from executor-reported success.
4. Validate retry policy and attempt inputs; keep auth/permission/validation failures non-retryable.
5. Ensure a circuit breaker permits only one half-open probe at a time.
6. Restrict MCP HTTP/SSE endpoints to HTTPS or loopback HTTP; reject URL credentials and fragments.
7. Require explicit write scope and separate privileged approval for higher-risk MCP tools.
8. Force MCP rediscovery after credential rotation.

## Implementation

- MWA: integration protocol validators, resilience primitives, MCP endpoint and invocation policy validation, regression tests and failure-containment contract.
- Muse roadmap: pass specification, outcome, ledger and parity-matrix updates.

## Acceptance criteria

- Malformed host, event, receipt and delegation records are rejected.
- A host operation cannot self-certify VERIFIED through an ordinary state event.
- Transient/rate-limit failures retry within validated bounds; auth/permission/validation failures do not.
- Only one half-open circuit probe is admitted.
- Remote insecure MCP endpoints and credential-bearing URLs are rejected.
- Write/privileged MCP calls require explicit grants; privileged calls also require explicit approval.
- CI tests, typecheck and production build pass.

## Dependencies and exclusions

This is client-side containment, not a deployed adapter. Live WW/Termux, Central receiver and MCP server acceptance, server-side authorization, secret vaulting, signed host events, credential revocation and end-to-end reconciliation remain external dependencies. It does not add an HTTP privileged WW approval bypass or expose RAB.
