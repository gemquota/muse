# Pass 9: Shared data and persistence

- **Phase:** 2. MWA core application
- **Status:** Blocked — client cache and canonical envelopes implemented; authoritative backend absent
- **Dependency:** Pass 6 identity boundary and Pass 7 workspace scope model.

## Objective
Define canonical entities, ownership/provenance, versioned persistence, concurrency and synchronization rules, backup/restore requirements.

## Implemented
- Generic typed data envelope for all seven Muse Space content kinds plus MWA workspace/folder records.
- Explicit owner, host, workspace, schema version, server revision, updater and provenance.
- Versioned IndexedDB database with workspace-scoped records, outbox and snapshot metadata.
- Transactional snapshot caching and workspace isolation check.
- Explicit mutation queue with idempotency key and base revision; no automatic background sender or false success.
- Architecture and PostgreSQL target contract documented.

## Required execution
1. Inspect existing client API/data contracts. **Complete.**
2. Reuse existing workspace entity model; add a compatible shared envelope. **Complete.**
3. Implement in MWA repository. **Client cache implemented.**
4. Add automated tests and reproducible acceptance. **CI typecheck/build; IndexedDB browser tests not yet available.**
5. Document security, migration, backup and host boundaries. **Complete as target contract.**

## Required backend work
PostgreSQL migrations, workspace-scoped authorization/RLS, append-only revisions/audit, idempotent mutation receipts, integration event deduplication/cursors, optimistic concurrency, encrypted backups and restore drills.

## Exit status
**BLOCKED** until the backend is deployed and persistence, concurrency, cross-host ownership, synchronization, backup and restore are tested. IndexedDB is a disposable per-browser cache, never the authoritative shared database.
