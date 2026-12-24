# Pass 4 outcome: Shared architecture foundation

**Status: PASS — ownership, compatibility and security architecture documented. Runtime contracts remain unverified.**  
**Date:** 2026-12-25

## Decisions established

- `gemquota/mwa` is the primary web product and owns browser UX, cross-system orchestration, integrations, administration and unified observability.
- `gemquota/muse` remains the direct Muse Space implementation copy and shared baseline. MWA-specific features do not flow back into this repository by default.
- Muse native Android remains authoritative for Android state, native agent and device-only execution.
- WW remains authoritative for its local terminal, Gemini Web session, local tool approvals and RAB actions.
- Central remains authoritative for its coordination/governance records.
- Each source system remains authoritative for its own records; MWA stores stable references, projections and orchestration state with provenance rather than uncontrolled duplicates.

## Required trust model

Every inbound operation must bind an authenticated principal to a source system and delegated scope. Authorization is per operation and evaluated by the owning host. Tokens must be scoped, expiring, revocable and never treated as proof merely because an identifier was supplied. Cross-system requests carry correlation, idempotency and delegation identifiers. Audit/evidence is append-only. Revocation and permission changes must take effect at the adapter boundary.

## Required execution model

`PROPOSED → AUTHORIZED → DISPATCHED → ACKNOWLEDGED → RUNNING → OBSERVED → VERIFIED → COMPLETED`

Failure, cancellation, expiry and unknown/timeout states are distinct. A timeout triggers reconciliation, not an automatic failure. An observation cannot certify the action that generated it. Executor-reported success remains pending until independent verification.

## Interface and data contracts

- Versioned capability manifest with stable capability IDs and JSON schemas.
- Authenticated request/response APIs; MCP-compatible adapters where they fit.
- Event envelopes with source, actor, delegated-by, operation, correlation, idempotency, schema version, timestamp and provenance.
- Transactional outbox, durable inbox, at-least-once delivery, idempotent consumers, replay and dead-letter handling.
- Explicit source-of-truth ownership, conflict policy, echo prevention and permission-filtered retrieval.
- Typed adapter boundary for Muse Space, Muse native, WW, Central and third-party MCP/provider services.
- Browser-native feature implementation where possible; host-delegated operations otherwise.

## Deployment topology

MWA browser client → MWA API/control plane → adapter registry → Muse Space / Muse native / WW / Central / MCP providers. Each adapter authenticates to the target system and cannot exceed host-granted privileges. Static frontend hosting does not expose private device APIs; WW remains on-device behind a private authenticated route/tunnel.

## Evidence

Architecture and ownership map are recorded in [ARCHITECTURE.md](../ARCHITECTURE.md); compatibility constraints in [PORTING-AND-COMPATIBILITY.md](../PORTING-AND-COMPATIBILITY.md). The architecture is a design foundation, not a deployed bridge. No end-to-end credentials, transport, identity binding or live reciprocal access were tested in this pass.
