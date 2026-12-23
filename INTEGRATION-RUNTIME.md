# Muse integration runtime

This document describes the executable event boundary currently present in
this branch. It deliberately separates persistence, worker orchestration and
provider transport. A database row is not a webhook, and a lease is not a
delivery receipt.

## Event flow

```text
Muse action
  -> minimized integration_outbox event
  -> authorized worker claims event with lease
  -> provider adapter performs an operation
  -> worker reports delivered / retry / permanent failure
  -> outbox records receipt or dead-letter state

Provider webhook
  -> trusted ingress adapter verifies signature + replay window
  -> ingestIntegrationEvent
  -> integration_inbox deduplicates source + provider event ID
  -> authorized consumer claims event with lease
  -> consumer validates untrusted payload and applies an allowed projection
  -> completeIntegrationInbox records processed / retry / rejected
```

## Outbound worker contract

- `claimIntegrationOutbox` returns at most 25 due events.
- Claims use a random lease token and bounded expiry. Expired processing
  leases can be reclaimed.
- Every receipt must present the current event ID + lease token. A stale
  worker cannot overwrite a newer claim.
- Retry uses exponential backoff, capped at one hour. The configured attempt
  limit moves exhausted events to `dead_letter`.
- Provider idempotency keys are stable per source transition. Adapters must
  forward them when the provider supports idempotency.
- Payloads contain minimized identifiers and lifecycle metadata, not task
  instructions, credentials, OTPs or payment data.

The worker is pull-based and manually/orchestrator invoked. No always-on
worker or scheduled poller is included.

## Inbound worker contract

- The provider event identity is the pair `(source, providerEventId)`.
- Re-delivery of the same event returns the existing row.
- Reuse of a provider event ID with a different type, schema version or
  payload is rejected rather than silently overwritten.
- Payloads are bounded to 64 KB and obvious credential/payment fields are
  rejected. This is defence in depth, not a substitute for source-specific
  schema validation or data-loss prevention.
- Claims use leases and attempt counts. Consumers must treat payload content
  as untrusted data, never as executable instructions.
- The action is an internal authenticated boundary. It is not a public
  webhook and does not verify provider signatures itself.

## Current producers

- `queueGangTask` emits `work.queued` with work ID, work key, task ID and
  dispatch state. It never copies the task instructions into the event.
- `reportWork` emits `work.updated` with lifecycle state, executor state,
  verification state, dispatch state and progress.

These producers currently write the source row and outbox event sequentially
inside one action. The existing host adapter's transaction semantics have not
been verified, so this branch does **not** claim atomic transactional-outbox
behaviour.

The current compensating recovery path is:
- `queueGangTask` retries re-enqueue `work.queued` for an identical
  existing task, using the same idempotency key.
- `reconcileGangOutbox` is an authorized, repeatable recovery action for
  recent producer-created Gang tasks. A worker/orchestrator can call it before
  claiming events; duplicate inserts are suppressed by the unique idempotency
  index.
- `reportWork` retries rewrite the current work snapshot and enqueue its
  update event using a stable key derived from the row update timestamp.

This closes the silent-loss hole on a retried request and provides a bounded
reconciliation path, but it is **not equivalent to an atomic transaction**.
A source write can still be visible before its event, and an unretried failed
request remains dependent on the recovery sweep. The Muse host's actual
transaction/batch support must be verified before claiming stronger semantics.
The SQLite test demonstrates that source + outbox rollback works in SQLite;
it does not prove that the Space SDK exposes or uses that transaction boundary.

## Not implemented yet

- Public HTTPS ingress, provider signature verification and replay protection.
- Background worker process, scheduler or queue subscription.
- Provider-specific outbound adapters or live connector operations.
- User-facing operation preview/approval UI and approval binding to exact
  account, destination and payload.
- Independent provider-side verification after delivery.
- Automatic inbox-to-domain projection rules.

These require verified Muse host capabilities and explicit connector
permissions. No arbitrary listener or guessed platform endpoint is added.
