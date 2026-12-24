# Phase 3: Muse functionality parity

**Passes:** 11–18

## Purpose
Reproduce Space loading, lifecycle, configuration, interaction, state and extension workflows in MWA. Implement browser invocation, context, streaming/status, tool visibility and result handling; delegate native-only tools. Implement conversation creation, listing, search, history, continuation, archival and deletion as supported. Reproduce supported knowledge/memory views and controls with source provenance and correct retention semantics. Implement upload/download, browsing, previews, metadata, linking, access checks and lifecycle operations. Reproduce tool/extension discovery, connection/configuration, schemas, invocation and result/error handling. Port remaining audited settings, notifications, onboarding, help and auxiliary native workflows. Run capability-by-capability acceptance tests against Muse and MWA user journeys and outcomes.

## Pass sequence
- [ ] Pass 11: **Muse Space functionality**. Audited Space workflows work equivalently in MWA with persisted state and delegated paths where needed.
- [ ] Pass 12: **Native agent functionality**. Users can invoke Muse agent from MWA, inspect progress and retrieve results with preserved identity/context.
- [ ] Pass 13: **Conversation management**. Complete persisted conversation lifecycle with permission scoping and reconnect-safe history.
- [ ] Pass 14: **Knowledge and memory interfaces**. Supported knowledge functions are accessible and provenance-preserving; no fabricated internal controls.
- [ ] Pass 15: **Files and resources**. File/resource workflows pass in browser with validation, access control and audit evidence.
- [ ] Pass 16: **Tools and extensions**. Tools are discoverable and invokable with authenticated, auditable calls and explicit availability.
- [ ] Pass 17: **Native settings and auxiliary features**. Every parity item has implementation or explicitly accepted platform-specific disposition.
- [ ] Pass 18: **Feature parity verification**. Critical parity matrix entries verified; remaining gaps fixed or explicitly accepted with rationale.

## Exit gate
Every pass has an evidence-backed PASS or a documented approved exception. Deliverables and interfaces required by the next phase are versioned and documented. No unresolved critical defect blocks dependent work.
