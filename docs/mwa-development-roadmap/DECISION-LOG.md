# MWA Architecture Decision Log

## ADR-001: MWA is the primary product
MWA is the complete web counterpart to Muse App plus substantial extensions, not merely a dashboard. Muse feature parity is the baseline acceptance requirement.

## ADR-002: MWA Space is an integration gateway
MWA Space exposes Muse capabilities to MWA, WW and Central and gives Muse users access to MWA. It is not a competing product or a duplicate MWA application.

## ADR-003: Muse remains native host and agent environment
Muse owns native Android functionality. MWA provides browser equivalents where possible and delegates native-only operations through authenticated interfaces.

## ADR-004: Reciprocal broad capability access
Connected systems should discover and use all capabilities exposed by the others that runtime/user permissions allow. Preserve identity, authority, audit, revocation, idempotency and host permission boundaries.

## ADR-005: Verification is evidence-driven
Dispatch, acknowledgement, execution, observation and verification are separate. Agent claims and timeouts do not independently prove outcomes.

## Open decisions
- MWA deployment topology and identity provider: Pass 4.
- Canonical data ownership and migration: Passes 2 and 4.
- Browser support matrix/performance budgets: Pass 10.
- MCP transport and event transport: Passes 19 and 31–35.


| ID | Decision | Status |
|---|---|---|
| ADR-006 | Host-qualified record identity across workspace, owner, host, kind and entity ID | Implemented in MWA IndexedDB schema v3; backend adoption pending |
| ADR-007 | Conservative snapshot merge; pending edits preserved and divergent opaque revisions become conflicts | Implemented in MWA client cache helper; distributed conflict service pending |
