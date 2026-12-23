# Connector operation lifecycle

This branch adds a persistent approval/execution state machine. It is an
operation-intent framework, not a provider adapter. No connector API is called
by these actions.

## Lifecycle

\`\`\`text
prepareConnectorOperation
  -> prepared (immutable canonical payload + SHA-256)
  -> owner reviews connector, account, destination, risk, exact payload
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

- Every operation is proposed first. No direct execution action exists.
- Approval is owner-only and bound to the canonical SHA-256 digest of the
  exact payload. Reusing an operation key with a different payload,
  destination, account or risk is rejected.
- Payloads are bounded to 32 KB and obvious credential/payment fields are
  rejected. Provider receipts are bounded separately.
- Approval expires after 24 hours. Execution claims have bounded leases and
  attempts with exponential retry backoff; an expired execution lease after the retry limit becomes
  \`outcome_unknown\`, not a fabricated failure.
- Transient adapter failures can return the operation to the approved queue with\n  bounded backoff. The executor must re-read the operation through the claim action. The
  \`connector.operation.approved\` outbox event is a wake hint, not authority
  to execute; a rejected/cancelled operation must never be run from a stale
  notification.
- Provider success becomes \`verification_pending\`, never \`verified\`.
  The owner must submit concrete outcome evidence. The verifier identity
  cannot be the same as the recorded executor identity.
- Credentials, tokens, OTPs and payment data are not accepted in payloads
  or receipts.

## Current limitations

- No UI approval card is wired yet. The owner review/approval actions exist
  server-side; a later client slice must render the full immutable preview,
  digest, destination and risk before calling approval.
- No provider-specific adapter is included. \`claimConnectorOperations\` is
  the stable worker contract; a future adapter must enforce connector scopes,
  provider-side idempotency, destination validation and native receipts.
- The owner-provided verification evidence is auditable but not cryptographic
  proof of external state.
- No automatic scheduler, public webhook or network transport is introduced.
