# Phase 1: Product audit and foundations

**Passes:** 1–4

## Purpose
Inventory every native screen, journey, setting, agent interaction, tool and platform capability from source and runtime evidence. Inspect MWA and connected Muse, WW and Central repositories, deployment, data, integrations, build and tests. Map each Muse capability to MWA implementation, browser equivalent, delegated native operation or accepted limitation. Define product boundaries, service contracts, identity, auth, permissions, events, persistence and deployment boundaries.

## Pass sequence
- [ ] Pass 1: **Muse App capability audit**. A stable-ID capability catalogue with behaviour, ownership, dependencies, permissions and acceptance criteria.
- [ ] Pass 2: **MWA repository and architecture audit**. Evidence-backed map of reusable code, missing/partial/documented-only work, dependencies and blockers.
- [ ] Pass 3: **Feature parity specification**. Traceable parity matrix linking capability IDs, routes/APIs, tests and status; no silent omissions.
- [ ] Pass 4: **Shared architecture foundation**. Approved architecture, context/container diagrams, ownership map, security model and ADRs.

## Exit gate
Every pass has an evidence-backed PASS or a documented approved exception. Deliverables and interfaces required by the next phase are versioned and documented. No unresolved critical defect blocks dependent work.
