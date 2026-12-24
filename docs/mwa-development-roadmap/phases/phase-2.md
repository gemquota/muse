# Phase 2: MWA core application

**Passes:** 5–10

## Purpose
Implement responsive shell, route model, navigation, global affordances and consistent loading/error/empty states. Implement sign-in, sessions, renewal, logout, identity profiles and role/permission integration. Implement workspace/Space discovery, creation, opening, configuration, ownership and lifecycle. Reproduce Muse settings and add MWA preferences for layout, accessibility, notifications and agents. Define canonical entities, migrations, consistency rules, backup/restore and recovery for core product data. Complete Chrome-first mobile/desktop behaviour, touch, adaptive layouts, browser capability detection and accessibility.

## Pass sequence
- [ ] Pass 5: **Application shell and navigation**. Stable navigable app on mobile and desktop with keyboard/touch support and route/state persistence.
- [ ] Pass 6: **Authentication and user management**. Secure browser sessions with server-side authorization, revocation and end-to-end identity propagation.
- [ ] Pass 7: **Workspace and Space management**. Users can create/open/configure authorized Spaces with persisted state and enforced boundaries.
- [ ] Pass 8: **Settings and preferences**. Validated settings persist at correct scope and apply consistently after reload and across clients.
- [ ] Pass 9: **Shared data and persistence**. Repeatable migrations, defined concurrency semantics, tested recovery and documented data ownership.
- [ ] Pass 10: **Responsive browser experience**. Critical workflows pass on supported Chrome mobile/desktop; browser limitations are explicit.

## Exit gate
Every pass has an evidence-backed PASS or a documented approved exception. Deliverables and interfaces required by the next phase are versioned and documented. No unresolved critical defect blocks dependent work.
