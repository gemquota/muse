# Pass 34 outcome: Bidirectional events and synchronization

**Decision: BLOCKED.** MWA now defines event envelopes, stable consumer-scoped delivery keys, receipt semantics, retry/dead-letter rules, origin-loop prevention and contiguous cursor advancement. No durable production subscription/worker exists.

## Delivered
- Event envelope validates stable source/event IDs, sequence, schema version, timestamp, correlation, payload and origin chain.
- Consumer-scoped delivery key provides stable deduplication identity.
- Cursor advances only through contiguous accepted/duplicate receipts.
- Unknown receipts remain retryable; retry exhaustion is explicitly dead-lettered.
- Origin-chain checks prevent synchronization loops.
- Documented outage recovery, retries, ordering, receipts and reconciliation requirements.

## MWA commits
- Sync protocol: `91fbbcf5d729db8c694105c690df7a67a7411091`
- Sync tests: `1104c0a1c5de8ae8824b99f6cabd179cd546e842`
- Full integration contract: `2897c633b081242e956d1a61d50acd83c4f930bc`

## Limits
No server-backed event store, subscription service, durable sender/receiver, retry worker, dead-letter queue, event signature verification or cross-host reconciliation endpoint exists. Browser IndexedDB remains a disposable local cache/outbox, not authoritative shared persistence.

## Exit
BLOCKED pending durable server event delivery, subscription management, outage replay, receipt persistence and cross-system convergence tests.
