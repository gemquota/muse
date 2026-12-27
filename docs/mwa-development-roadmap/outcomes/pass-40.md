# Pass 40: Advanced administration

**Status: BLOCKED — capability governance evaluator implemented; authenticated admin control plane unavailable.**

## Work completed
- Added `src/admin/capabilityPolicy.ts` for workspace/principal/host/capability/risk-scoped grants.
- Enforces independent host authorization, expiry, revocation, valid grant timestamps and approval evidence for privileged operations.
- Added audit-envelope validation requiring actor, action, target, timestamp, correlation ID and a before/after state snapshot.
- Added tests for scope, host boundary, revocation, expiry, privileged approval and audit validation.
- Documented the control-plane boundary in `docs/ADMINISTRATION-AND-CAPABILITIES.md`.

## Evidence
- MWA commits: `e6be6a7dcc58fae5acbeb1e1d7743f604dc7b12d`, `6119f746bfa421b15410492481ac35898e7a4714`, `86373647a9f4e144b1f6250bbea380b71bdde8c2`.
- Test: `bun test src/admin/capabilityPolicy.test.ts` (included in integrated CI).
- No authenticated central admin API, immutable audit store, secret vault, host-side grant service or live revocation test exists.

## Exit decision
BLOCKED. MWA admin identity must never override independent host authorization. Durable audit and host-enforced delegation are outstanding.
