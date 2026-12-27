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

## Integrated CI evidence

Final MWA revision `a80a5db98351d49b3a0bf86aa18a4b3789d04c36` passed [GitHub Actions run 52092649416](https://github.com/gemquota/mwa/actions/runs/52092649416): dependency installation, 25 unit tests across five files, TypeScript typecheck and Vite production build.

WW runtime change `d91d47b4daaab3e8ec474dfeed251dd92282be7e` and test revision `b9e25ff739d36a95a0922416fed17f03b1a3f221` passed [WW Core CI run 52092235270](https://github.com/gemquota/ww/actions/runs/52092235270), including Python unit/shared-runtime integration tests, local API/workspace/process acceptance, cookie extraction and transport contract. [WW Core Code Quality run 52092235292](https://github.com/gemquota/ww/actions/runs/52092235292) also passed lint and compile checks.

These results validate source-level/client behavior and WW's CI acceptance environment. They do not substitute for a live Moto g57/Termux MWA-to-WW session, live Gemini account round trip, authenticated Central runtime, deployed event service or cross-host verification.
