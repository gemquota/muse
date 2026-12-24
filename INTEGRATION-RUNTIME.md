# Muse integration runtime

This document describes the executable event boundary currently present in
this branch. It deliberately separates persistence, worker orchestration and
provider transport. A database row is not a webhook, and a lease is not a
delivery receipt.

## Reproducible host Space SDK validation

The repo intentionally keeps Muse's host-provisioned packages out of Git:
`@hatch/space-sdk` resolves from
`/opt/hatch/skills/spaces/ts-runtime/dist/space-sdk.tgz`, the icon bundle
resolves from the host's `/home/hatch/workspace/space-deps/muse/` archive,
and the TypeScript path alias for `@space/privileged` resolves to
`server/.generated/privileged.contract.ts`. These are provisioned/generated
inside the Muse build environment; ordinary GitHub runners do not have them.
The SDK source and build contract are documented in
[obra/muse-skills TypeScript runtime](https://github.com/obra/muse-skills/tree/main/spaces/ts-runtime).

Run `bash scripts/verify-space-sdk.sh` from the Muse Space repository in its
host build environment. The script checks that all three host artifacts exist,
installs from the frozen lockfile, runs the repository's actual client/server
TypeScript checks, and performs the normal client/server build. It exits
nonzero at the first missing host artifact or failed command. This is the
required final platform compatibility gate; the GitHub bundle-parse workflow
is deliberately not represented as a substitute.

## WW Gemini Web review through the Space SDK

Follow [the WW Gemini review setup and acceptance runbook](docs/WW-GEMINI-REVIEW-SETUP.md) for connector import, private-route requirements and the live acceptance sequence.

The Space-facing entry point is the native `requestGeminiReview` action. It
uses the supported `ctx.agent.spawnTask` API rather than attempting arbitrary
network egress from an action handler. The spawned Muse agent calls the
configured WW Custom Connector operation (`geminiWebReview`) and returns the
provider result through the `reportGeminiReview` callback. The callback stores
the review as a Library item with provider/session evidence and an explicit
completed, blocked or failed state.

Setup requirements:

1. Merge/deploy the WW provider endpoint change from
   [WW PR #55](https://github.com/gemquota/ww/pull/55), then configure WW's
   authenticated API on the device.
2. Give Muse a private HTTPS route to the device-hosted WW API through a
   private tunnel/VPN. WW binds to loopback by default; a remote Space cannot
   call `127.0.0.1` on the user's phone. Do not publish the API directly.
3. Add a Muse Custom Connector from
   `integrations/ww-gemini-review.openapi.yaml`. Replace the placeholder
   server URL with the private HTTPS host and enter the WW API key in the
   connector's secret/auth configuration. Never commit the key or place it in
   Space rows, prompts, callback payloads or Library metadata.
4. Verify that the owning Muse agent can see the `geminiWebReview` operation,
   then invoke `requestGeminiReview`.

The Space action itself does not contain a network client or secret reader:
the public SDK contract exposes `ctx.agent`, `ctx.inference`, managed
`ctx.tool` verticals, `ctx.blobs` and declared `ctx.executePrivileged`
contracts. Arbitrary `fetch` and a generic secret store are not part of the
portable `Ctx` surface. The agent-mediated connector path therefore uses
documented SDK capabilities without pretending the Space action has direct
network access.

A successful action response means only that the review task was accepted.
The Library item is updated only when the callback receives the actual
provider response. Gemini's text is untrusted analysis: it cannot approve a
connector operation, mark work verified, authorize a merge or attest that
tests passed. A missing connector or unreachable WW endpoint is recorded as
blocked/failed rather than simulated success.

This is a two-way integration path at the application level (Space action →
Muse agent → WW/Gemini → Space callback), but it is not yet live until the
connector and private network route are configured and a real review round is
observed.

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
- Provider-specific outbound adapters and live connector operations.
- Independent provider-side verification after delivery.
- Automatic inbox-to-domain projection rules.

These require verified Muse host capabilities and explicit connector
permissions. No arbitrary listener or guessed platform endpoint is added.
