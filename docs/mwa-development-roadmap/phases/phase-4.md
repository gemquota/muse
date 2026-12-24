# Phase 4: MWA Space and reciprocal access

**Passes:** 19–24

## Purpose
Define shared SDK/runtime, capability descriptors, transport adapters, versioning, lifecycle hooks and event subscriptions. Expose MWA capabilities inside Muse through secure session establishment, context handoff and operation invocation. Expose Muse agent/app capabilities through discoverable authenticated APIs and MCP-compatible operations/events. Connect WW as an operator with discovery/invocation of all exposed Muse capabilities and delegated RAB/device paths. Connect Central to the Muse capability surface for multi-agent delegation, context and lifecycle events. Exercise real operations both directions across Muse, MWA, WW and Central; test auth, revocation and idempotency.

## Pass sequence
- [ ] Pass 19: **MWA Space integration architecture**. Versioned Space contract/reference adapter with compatibility rules and clear host responsibilities.
- [ ] Pass 20: **Muse-to-MWA access**. Muse users/native agent can access authorized MWA functionality without embedding a second MWA.
- [ ] Pass 21: **MWA-to-Muse access**. MWA can discover, invoke and track supported Muse operations with IDs, provenance and evidence.
- [ ] Pass 22: **WW-to-Muse integration**. WW completes real Muse read/write/native-agent tasks with identity, delegated authority and verifiable outcomes.
- [ ] Pass 23: **Central-to-Muse integration**. Central discovers/invokes Muse capabilities and correlates execution with coordination records.
- [ ] Pass 24: **Reciprocal access verification**. End-to-end tests prove reciprocal operations; mocks and documentation-only connectivity do not pass.

## Exit gate
Every pass has an evidence-backed PASS or a documented approved exception. Deliverables and interfaces required by the next phase are versioned and documented. No unresolved critical defect blocks dependent work.
