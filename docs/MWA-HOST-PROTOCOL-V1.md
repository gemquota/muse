# MWA host protocol v1 (shared Space contract)

The shared MWA Space implementation is a host, not the MWA control plane. This document defines the minimum protocol it may expose when an authenticated MWA host adapter is implemented.

Protocol ID: `mwa-host/1`.

## Host discovery

`GET /.well-known/mwa-host` returns host identity, kind, version, observation time and a list of capability descriptors. A capability descriptor contains stable ID/version, description, risk class (`read`, `write`, `privileged`) and required scopes.

Discovery is descriptive only. It does not grant access. MWA must authenticate the host and validate its identity, protocol version and freshness. Host URLs and redirects must be checked server-side against SSRF and DNS rebinding.

## Delegated operation envelope

Every request contains protocol, request ID, correlation ID, idempotency key, mapped actor/workspace, target host/capability/version, explicit scopes, bounded input and expiry. The Space host must independently authenticate MWA, map the actor, apply its own permissions and revocation, and validate input.

## Evidence lifecycle

States are `accepted`, `running`, `succeeded`, `failed`, `unknown` and `verified`. Unknown is not failure. Succeeded is not verified. A verifier must use independent fresh evidence before verified. Events use stable event IDs and monotonically increasing per-operation sequence numbers.

## Space-specific rules

- Existing `requireAgentAuthority` and owner-only connector approval checks remain authoritative for their current actions.
- Do not infer host permission from a valid MWA session.
- Callback-only actions are not automatically external APIs.
- Never expose the Space's local agent credentials or owner identity secrets to the browser.
- Peer sync, integration inbox/outbox and agent callbacks must preserve provenance and deduplication.
- Cancellation requests are best-effort and do not certify that a remote operation stopped.

## Status

This is a versioned integration contract only. The current shared Space source uses `@hatch/space-sdk` and server action callbacks; no production MWA host adapter or authenticated transport is claimed by this document. Native Android source/runtime remains a separate unavailable dependency.
