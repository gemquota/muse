# Pass 45 — Native/browser compatibility

## Objective

Define and implement a capability-based browser runtime compatibility contract for the primary MWA product, with Android Chrome as the principal mobile target. Keep native Muse Android parity distinct: this pass cannot audit unavailable native source or claim native app equivalence.

## Scope

1. Establish explicit required browser primitives and optional capabilities.
2. Detect capabilities rather than relying on user-agent strings.
3. Fail readiness closed when secure context, IndexedDB or Web Crypto subtle is missing.
4. Report optional feature degradation with documented fallbacks.
5. Define reproducible acceptance matrices for Android Chrome, desktop Chromium, Firefox, Safari and restricted/private storage contexts.
6. State that runtime diagnostics do not grant identity, permissions or host trust.

## Implementation

- MWA: runtime assessment model, browser feature probe, deterministic unit tests and browser compatibility contract.
- Muse roadmap: pass specification, outcome, ledger and parity-matrix updates.

## Acceptance criteria

- Required primitive absence produces blocked status.
- Optional primitive absence produces degraded status, not false success.
- Touch absence does not block keyboard/mouse/accessibility use.
- No user-agent sniffing or security decisions based on browser labels.
- Unit tests, TypeScript typecheck and production build pass.
- Physical Android and cross-browser matrix is recorded separately; source-level tests do not substitute for device acceptance.

## Dependencies and exclusions

Native Muse Android source/runtime remains unavailable. Browser testing on a physical Moto g57 and real Firefox/Safari acceptance require device/browser execution not available to this source-only pass. The compatibility report is diagnostic, not an attestation.
