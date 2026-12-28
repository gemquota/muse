# Pass 44: Architecture and data-model corrections

**Objective:** Correct data identity, ownership, provenance, migration and conflict semantics where the multi-host architecture exposes v1 assumptions.

## Findings
The original IndexedDB record key `[workspaceId,id]` can collide when two hosts expose the same local entity ID. Archive and deletion were not distinct. The mutation envelope lacked destination ownership and complete delivery lifecycle metadata. Snapshot replacement risked overwriting local pending work.

## Scope
1. Define deterministic record identity across workspace, owner, host, entity kind and source ID.
2. Add explicit record key, tombstone timestamp and origin metadata.
3. Expand entity kinds to cover orchestration, evidence, knowledge, notifications and feed records.
4. Extend mutation delivery lifecycle and destination metadata.
5. Migrate IndexedDB v1 stores non-destructively into v2 record/outbox stores, then version the outbox idempotency index by destination.
6. Preserve pending/local edits and mark divergent opaque revisions as conflicts. Never use lexical ordering or silent last-write-wins.
7. Validate envelopes and reject key/ownership mismatch.
8. Document server/host authority and migration acceptance requirements.

## Acceptance
- Legacy record and mutation migration helpers have deterministic tests.
- Same entity IDs from different hosts cannot overwrite each other.
- Pending/local-only edits survive a matching snapshot and become conflicts on divergent revisions.
- Reused idempotency keys with different payloads are rejected; destination scope distinguishes hosts.
- Unit tests, typecheck and production build pass.
- Real browser v1-to-v3 upgrade, backend migration, transactional outbox and host conflict resolution remain release gates.
