# Connector operation lifecycle

This branch adds a persistent approval/execution state machine. It is an
operation-intent framework, not a provider adapter. No connector API is called
by these actions.

## Lifecycle

\`\`\`text
prepareConnectorOperation
  -> prepared (immutable canonical payload + payload SHA-256 + full-operation approval digest)
  -> owner reviews connector, account, destination, permission scope, risk, exact payload
  -> approveConnectorOperation (must supply the displayed digest)
  -> approved (approval digest is persisted)
  -> claimConnectorOperations (authorized adapter worker, leased)
  -> completeConnectorOperation
       succeeded -> verification_pending
       failed -> failed
       unknown -> outcome_unknown
  -> verifyConnectorOperation (owner supplies evidence)
       -> verified
\`\`\`

## Safety and invariants

- Every operation is proposed first. No unapproved direct execution path exists.
- Approval is owner-only and bound to a SHA-256 digest over the complete
  operation envelope: connector, operation, account, destination, permission
  scope, risk and payload hash. Reusing an operation key with any different
  field is rejected.
- Payloads are bounded to 32 KB and obvious credential/payment fields are
  rejected. Provider receipts are bounded separately.
- Approval expires after 24 hours. Execution claims have bounded leases and
  attempts with exponential retry backoff; an expired execution lease after the retry limit becomes
  \`outcome_unknown\`, not a fabricated failure.
- Transient adapter failures can return the operation to the approved queue with
  bounded backoff. The executor must re-read the operation through the claim action. The
  \`connector.operation.approved\` outbox event is a wake hint, not authority
  to execute; a rejected/cancelled operation must never be run from a stale
  notification.
- Provider success becomes \`verification_pending\`, never \`verified\`.
  The owner must submit concrete outcome evidence. The verifier identity
  cannot be the same as the recorded executor identity.
- Credentials, tokens, OTPs and payment data are not accepted in payloads
  or receipts.

## Current limitations

- The Connectors section now renders a review panel with connector, account,
  destination, permission scope, risk, exact payload, payload hash and full
  operation digest. The owner can approve
  or reject prepared proposals and submit timestamped outcome evidence for
  verification. It is not a provider adapter or live execution surface.
- No provider-specific adapter is included. \`claimConnectorOperations\` is
  the stable worker contract; a future adapter must enforce connector scopes,
  provider-side idempotency, destination validation and native receipts.
- The owner-provided verification evidence is auditable but not cryptographic
  proof of external state.
- No automatic scheduler, public webhook or network transport is introduced.

## WW Gemini Web review adapter

WW's maintained runtime uses an authenticated Google Gemini Web session
(`__Secure-1PSID` cookie) through its existing `WWClient`; it does not need
a paid Gemini API key. The WW-side draft endpoint is:

`POST /api/v1/providers/gemini/review`

Request headers: `X-API-Key`, `Content-Type: application/json`.

Request body:

```json
{
  "prompt": "Adversarially review this implementation for correctness and security.",
  "session_name": "muse-pr-review",
  "conversation_id": null
}
```

The endpoint calls Gemini Web directly and bypasses WW's local tool loop. It
does not expose WW workspace, shell, Git or RAB tools. Response fields include
`provider`, `response`, `session_name` and `conversation_id`.

### Muse connection path

The importable OpenAPI 3.0 definition is [integrations/ww-gemini-review.openapi.yaml](integrations/ww-gemini-review.openapi.yaml). Replace its placeholder server URL with the private HTTPS tunnel host before creating the Custom Connector; add the WW API key through Muse's Secure Credentials Store, not by editing the spec.

1. Merge/deploy the WW endpoint change and verify it on the device.
2. Keep WW bound to loopback. Put it behind a private HTTPS tunnel with access
   controls and rate limits; never expose the device API directly.
3. In Muse, create a Custom Connector for the tunneled HTTPS endpoint and
   store the WW API key in Muse's Secure Credentials Store, not in a prompt,
   Space row or repository.
4. Give the connector only the review operation. Treat sending repository
   context to Gemini as an external data-sharing action and use the operation
   approval record to bind approval to the exact prompt payload.
5. Record the Gemini response as an untrusted reviewer report. Compare it
   against the code and tests; do not let it directly approve or execute code.

Meta documents Custom Connectors and the Secure Credentials Store, but also
states that Meta does not review custom connectors. Review the connector's
permissions and provider privacy terms before connecting it:
https://www.meta.com/en-gb/help/superintelligence/1687253048996149/

The WW route is currently in [draft PR #55](https://github.com/gemquota/ww/pull/55). Its CI and code-quality workflows pass, but it is not merged or deployed. Muse's custom connector
must be configured by the user in the Muse app. This repository does not
create it, inject the key or establish a tunnel.
