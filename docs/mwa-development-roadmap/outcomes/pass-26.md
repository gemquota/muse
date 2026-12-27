# Pass 26 outcome: Agent communication

**Decision: BLOCKED.** The browser messaging surface and strict message shape validation are implemented; authenticated delivery transport is absent.

## Delivered
- Direct-message UI with stable recipient, thread, message and correlation fields.
- Message contract includes source references and explicit queued/accepted/delivered/read/failed/unknown delivery states.
- Validation rejects malformed identifiers, missing recipients, malformed source references and invalid delivery states.
- Retry/idempotency and sender authentication requirements documented.

## MWA commits
- Protocol and tests: `1eecb4358baf8b85701393491a4830e0cd9da22c`, `40906a5cf12c893f02198577cf789253e8ed06ef`
- Messaging UI: `12719c44dc53f250f4b1be1608b1dd71babfb1cf`
- Styles: `5b729ab2ff682c2afa7992ef6b54c6cb73e4f70d`

## Limits
No server-side sender binding, durable message store, delivery queue, recipient transport, read receipt or cross-host retry reconciliation exists. Central's repository ledger remains unauthenticated and is not written directly by the browser.

## Exit
BLOCKED pending authenticated direct/group delivery, duplicate suppression and verified delivery/read receipts.

## Integrated CI evidence

Final MWA revision `27b829cf469899720523a7ebbb1fe9d9dbbae6de` passed [GitHub Actions run 52038066085](https://github.com/gemquota/mwa/actions/runs/52038066085): Bun dependency installation, all 15 unit tests across three files, TypeScript typecheck and Vite production build. This validates browser/client code and protocol rules only. It does not validate a deployed MWA API, Central/Muse/WW runtime, reciprocal authorization, durable delivery, dispatch or scheduling.
