# Pass 25 outcome: Agent registry

**Decision: BLOCKED.** A typed registry model, validation and browser registry surface are implemented; trusted host registration and lease expiry are not.

## Delivered
- Agent manifest types for stable identity, host binding, kind, capabilities, risk/scopes, observed time and expiry.
- Runtime validation rejects malformed IDs, unsupported kinds/states, malformed capabilities and non-forward expiry.
- Registry UI lists host-returned agents and requests host-side manifest refresh without treating client input as identity proof.
- Five focused protocol tests added across the orchestration contract suite.

## MWA commits
- Registry/protocol and tests: `1eecb4358baf8b85701393491a4830e0cd9da22c`, `40906a5cf12c893f02198577cf789253e8ed06ef`
- Registry UI: `12719c44dc53f250f4b1be1608b1dd71babfb1cf`
- Styles: `5b729ab2ff682c2afa7992ef6b54c6cb73e4f70d`

## Limits
No host-authenticated registration endpoint, heartbeat service, capability-signature validation, stale-agent expiry worker or registry database exists. Registry data is server-sourced and filtered by the declared contract; live behavior remains unverified.

## Exit
BLOCKED pending host-authenticated manifest ingestion, lease renewal/expiry and authorization checks on every invocation.

## Integrated CI evidence

Final MWA revision `27b829cf469899720523a7ebbb1fe9d9dbbae6de` passed [GitHub Actions run 52038066085](https://github.com/gemquota/mwa/actions/runs/52038066085): Bun dependency installation, all 15 unit tests across three files, TypeScript typecheck and Vite production build. This validates browser/client code and protocol rules only. It does not validate a deployed MWA API, Central/Muse/WW runtime, reciprocal authorization, durable delivery, dispatch or scheduling.
