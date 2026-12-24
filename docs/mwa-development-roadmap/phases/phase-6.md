# Phase 6: WW, Gemini and Central production integration

**Passes:** 31–35

## Purpose
Expand beyond Gemini review to WW's full available authenticated tool surface: terminal, repos, diagnostics, RAB/device and MCP. Integrate Gemini through WW's authenticated web-session path with routing, status, errors, quotas and result capture. Operationalize Central coordination contracts, agent/task refs, events, context exchange and filtered retrieval. Implement durable event delivery, subscriptions, receipts, retries, deduplication, ordering and reconciliation. Add health, backoff, dead letters, replay defense, credential rotation/revocation, recovery and alerts.

## Pass sequence
- [ ] Pass 31: **WW full-capability integration**. MWA/Muse agents discover/use all exposed authorized WW capabilities; operations preserve provenance and audit.
- [ ] Pass 32: **Gemini integration**. Gemini requests run through WW without assuming paid API credentials; successful round trips are evidenced.
- [ ] Pass 33: **Central integration**. Real task/event exchange and authorized context retrieval pass contract and runtime tests.
- [ ] Pass 34: **Bidirectional events and synchronization**. Relevant state converges across systems after normal operation and outage recovery.
- [ ] Pass 35: **Integration resilience**. Failure-injection/recovery tests pass and operators can diagnose/restore connections.

## Exit gate
Every pass has an evidence-backed PASS or a documented approved exception. Deliverables and interfaces required by the next phase are versioned and documented. No unresolved critical defect blocks dependent work.
