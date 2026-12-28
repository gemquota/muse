# Pass 44: Architecture and data-model corrections

**Status: BLOCKED — IndexedDB schema v3 and migration policy implemented; real browser/backend migration acceptance unavailable.**

## Findings
The v1 IndexedDB record key `[workspaceId,id]` could collide when two hosts reused a source-local entity ID. Archive and deletion were not distinct. The outbox lacked destination-qualified idempotency and sufficient retry/delivery metadata. Snapshot replacement could overwrite local pending edits.

## Implementation
- Expanded `DataEntityKind` for feed items, channels, agents, delegations, workflows, automations, tasks, evidence, knowledge documents, notifications and events.
- Added host-qualified deterministic `recordKey` using ownership, host, kind and source ID.
- Added origin and deletion tombstone separately from archive.
- Extended ownership/provenance to provider-host records and source URI/actor metadata.
- Expanded mutation lifecycle metadata with destination ownership/host, actor, attempts, retry timestamps, sent/resolved timestamps, payload hash and distinct delivery states.
- Added non-destructive IndexedDB migration: v1 `records`/`outbox` retained; v2 `records_v2`/`outbox_v2` created; v3 rebuilds outbox idempotency index with workspace/ownership/host/key scope.
- Added conservative snapshot merge: preserve pending/sending/local-only records; mark divergent opaque revisions as conflict; reject invalid or mismatched identities.
- Added duplicate idempotency suppression and rejection when an existing key is reused for a different entity or payload.
- Documented current v3 contract in `docs/CANONICAL-DATA-SCHEMA-V3.md`; marked v2 specification as superseded.

## Evidence
- MWA source revision: `e8c6e801770b466513f50dd5b984e559d2d2f533`.
- MWA CI [run 52199447679](https://github.com/gemquota/mwa/actions/runs/52199447679) passed 71 tests across 14 files, 115 assertions, TypeScript typecheck and Vite production build.
- Tests cover legacy record migration, host ID collision separation, host ownership validation, revision classification, pending edit preservation, conflict handling, invalid identity rejection and destination-scoped mutation keys.

## Remaining blockers
- Real browser v1/v2 IndexedDB fixture upgrade and rollback test.
- Backend database/schema adoption and migration.
- Server-side transactional outbox and durable delivery receipts.
- Cross-host conflict resolution and authenticated source ACL enforcement.
- Backup/restore and device acceptance.

**Decision:** Blocked. Client cache identity and migration logic are corrected; distributed/backend migration is not claimed.
