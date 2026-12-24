# Pass 2 outcome: MWA repository and architecture audit

**Status: BLOCKED — repository audit completed for available components; primary MWA and live cross-system acceptance remain unavailable.**  
**Audit date:** 2026-12-25  
**Audited heads:** muse/Space `4c572ea2e4d4f8b7f26dd2c25e487b295b52e8ca`; WW `bcee62c1b2eba0f6e66a9be4ddd711650dc112d7`; Central `850ca69fa0c8e8c481f926dfd292f55c9a687840`.

## Executive finding

The available repositories contain substantial, reusable implementation, but they are not one integrated product:

- `gemquota/muse` is the MWA Space implementation. It is a host-SDK Space with a large workspace UI, typed action surface, persistence and integration lifecycle framework.
- `gemquota/ww` is a device-local Gemini/terminal/browser workspace with a shared ConversationRuntime, authenticated local API, approval-gated tools and RAB Android execution.
- `gemquota/central` is a file-backed coordination and knowledge repository with a static dashboard, agent workspace tooling and validation. Its own security and Muse integration documents explicitly say it is not an authenticated runtime API or deployed bridge.
- The primary MWA repository is `gemquota/mwa`, created 2026-12-24 and described as “Muse Web App”. A fresh metadata/tree check on 2026-12-25 confirmed it had size 0 and no Git tree before Pass 5 initialized it.
- The native Muse Android application source was not available in the inspected repositories, so native parity cannot be established.

The key architecture correction is to treat MWA as the primary product and MWA Space as its shared capability gateway, not to mistake the existing Space application for the primary MWA web application.

## 1. Repository inventory

| System | Repository / audited head | Observed role | Audit confidence |
|---|---|---|---|
| MWA Space | `gemquota/muse` @ `4c572ea` | Space-hosted workspace hub, integration contracts and action lifecycle | High for source inventory; no host runtime proof |
| WW | `gemquota/ww` @ `bcee62c` | Local terminal/browser Gemini runtime, tools, approval, RAB | High for source; deployment needs fresh device evidence |
| Central | `gemquota/central` @ `850ca69` | File-backed agent coordination, knowledge, dashboard and validators | High for source; no live bridge |
| Primary MWA | `gemquota/mwa` (empty repository at audit time) | Muse Space web port plus extended integrations/capabilities | Identified; implementation absent |
| Native Muse Android | Not identified in inspected repository set | Native app and native agent | Blocked |

The initial repository search preceded the user's clarification. The direct metadata and empty-tree check established that `gemquota/mwa` exists but had no commits or source files when rechecked for Passes 3–5. Pass 5 subsequently created the initial MWA shell. `gemquota/central` was found and its main tree was readable.

## 2. Reusable implementation

### MWA Space (`gemquota/muse`)

Pass 1 already inventoried the Space's 16 top-level sections, seven unified content kinds, typed action families and integration lifecycle. Reusable assets include:

- Space-hosted React/TypeScript client and typed server action registry.
- Unified content/folder/tile model, chat threads and branching, peer-Muse sync, ideas/goals/feed/Library.
- Work tracker with dispatch, executor state, evidence and independent verification.
- Integration inbox/outbox and connector-operation proposal/approval/lease/complete/verification state machine.
- Inventory sync and agent-pushed file snapshots.
- Host agent handoff through the Space runtime.

Important boundary: connector-operation lifecycle is a framework, not a provider adapter. File snapshots are not live filesystem access. Event persistence does not prove an external worker or transport is running. Host SDK build/runtime checks require the Muse-host environment.

### WW (`gemquota/ww`)

The README and current source establish a shared `ConversationRuntime` used by terminal and browser clients, backed by `WWClient`. The local FastAPI API exposes authenticated health/runtime, chat/streaming, sessions, stats, tool execution, UI decision/controller routes and a Gemini review route.

The Gemini review route is explicitly model-only:
- `POST /api/v1/providers/gemini/review`
- API-key protected.
- Uses a dedicated browser-session store and direct `client.ask_output`.
- Does not enter the local tool runtime.
- Does not expose workspace tools, shell, RAB or local approval controls.

The route's tests verify dedicated session handling, key enforcement, session constraints, capacity errors, bounded prompts and exception redaction. This is a useful existing provider integration, but it is not reciprocal WW capability access.

WW's supported local API and tool execution are stronger reusable integration targets than its model-only review endpoint. The repository also contains RAB runtime modules and tests, including persistent state/evidence components. Current source and historical device reports are not a substitute for a fresh live phone round-trip.

README states the browser frontend is static on GitHub Pages and the API/workspace remain on-device. Remote browser access requires a private HTTPS tunnel/VPN. It also notes browser limitations versus terminal media/Canvas and multimodal attachment handling.

### Central (`gemquota/central`)

Central provides:
- File-backed agent workspaces, goals, inboxes, decisions, history and collections.
- Shared communication ledger and idempotent message routing into inboxes.
- Semantic/workspace/security/docs validation via `scripts/central.py`.
- Static dashboard and client-side Muse Space/Trio UI integration work.
- Git-backed provenance and history.

The workspace router copies targeted ledger messages into agent inboxes and labels sender identity as an unverified ledger claim. This is deliberate and consistent with Central's security model.

Central's `SECURITY.md` explicitly says it does not implement credential issuance, token validation, signed-message verification, key distribution, revocation or runtime identity binding. A dashboard session or sender field is not authentication.

Central's `system/muse-integration.md` is titled **Draft v1** and explicitly says it is a design contract, not a deployed integration. It calls for a separately deployed authenticated bridge, stable cross-system mappings, append-only event envelopes, transactional outbox, at-least-once delivery with idempotent consumers, replay, dead-letter handling, source ownership, echo prevention and permission-filtered retrieval.

The Central dashboard's Muse Space regression test also asserts honest capability states: no identity token means no authenticated identity; there is no direct ChatGPT connection; and missing task-list endpoints must be disclosed rather than simulated.

## 3. Integration status matrix

| Boundary | Existing source | Proven live? | Current assessment |
|---|---|---:|---|
| MWA ↔ MWA Space | Space implementation and target architecture docs | No | Product boundary defined; primary MWA app unidentified |
| MWA Space ↔ Muse native app | Host Space actions and integration framework | No | Native source/runtime unavailable |
| MWA Space ↔ WW | Gemini model-only review contract and callback wiring | No end-to-end proof | Narrow model review, not full WW tools/RAB |
| MWA Space ↔ Central | Event/integration contracts and Central draft contract | No | Design-level; bridge not deployed |
| WW terminal ↔ WW browser | Shared ConversationRuntime in source | Source-backed; live browser/device evidence not re-run | Reusable shared runtime |
| WW ↔ Android/RAB | RAB runtime, tools, API and tests | Historical phone evidence only in this audit | Device capability exists; fresh integration acceptance needed |
| Central dashboard ↔ Central files | Static dashboard and repository-backed records | Pages workflow exists; deployment not verified here | Browser UI is not an authenticated write API |
| Central ↔ external systems | Draft integration contract | No | Requires authenticated bridge service |

## 4. Architecture and ownership conclusions

1. **MWA owns the unified control plane.** It should aggregate and orchestrate capabilities without becoming the accidental source of truth for every connected system.
2. **MWA Space is the shared gateway/implementation.** Keep it reusable by native Muse, MWA browser and authorized WW/Central integrations.
3. **Muse remains authoritative for native app state and Android-only execution.**
4. **WW remains authoritative for its local workspace, Gemini Web session, local tool approval and RAB execution.** MWA should request actions through explicit authenticated delegation and consume their evidence, not bypass WW policy.
5. **Central remains authoritative for its coordination/governance records.** Its file-backed repository is not itself a privileged runtime API.
6. **Every boundary needs authenticated principal mapping, per-operation authorization, delegated scope, correlation and idempotency IDs, append-only evidence, revocation, and independent verification.**
7. **Host permissions remain host-controlled.** Neither MWA nor MWA Space can grant browser, Android, provider or cloud-host privileges that the actual runtime has not granted.
8. **Execution states must remain distinct:** request, acknowledgement, dispatch, execution, observation, verification and completion. Timeout means unknown/reconcile, not failure. Executor success is not verification.

## 5. Concrete blockers

### Critical

- The primary MWA repository is identified but empty. There is no implementation baseline to audit or extend until the Muse Space web port is seeded into it.
- Native Muse Android source or a structured live feature audit is unavailable. Native parity cannot be measured.
- No authenticated, deployed bridge has been demonstrated between MWA Space and Central.
- Existing WW-to-Space Gemini review is model-only. Full WW access requires a broader authenticated capability interface that preserves WW local approval and RAB policy.
- No end-to-end reciprocal access test with identity, delegation, revocation and independent evidence was available.

### High

- Muse-host SDK build/typecheck/runtime validation cannot be replaced by generic CI.
- Central's draft contract needs an implemented bridge and acceptance suite.
- WW's remote access path requires a private HTTPS tunnel/VPN and protected credentials; do not expose its local API publicly.
- Current device runtime and Pages deployment state need fresh evidence before being described as live.

## 6. Recommended implementation order

1. Seed `gemquota/mwa` with the Muse Space web port as its baseline, preserving `gemquota/muse` as the direct Muse Space local-repository copy; then establish MWA-specific build/deployment baselines.
2. Obtain native Muse source or complete a structured live native feature audit.
3. Freeze the canonical capability manifest and ownership model across MWA, MWA Space, Muse, WW and Central.
4. Implement the authenticated bridge primitives: principal mapping, delegated scopes, operation authorization, stable resource links, event outbox/inbox, idempotency, replay, revocation and audit.
5. Expand WW integration from model-only review to authorized capability discovery and dispatch, retaining WW's approval boundary and RAB evidence lifecycle.
6. Implement Central's contract as a bridge consumer/producer, not by treating Git files or dashboard JavaScript as privileged APIs.
7. Validate every direction with negative authorization, replay, timeout/reconciliation, duplicate delivery, revocation and independent verification tests.

## 7. Evidence and limitations

Inspected source paths included:

- Muse Space: `client/src/App.tsx`, `client/src/api.ts`, `client/src/chat.tsx`, `client/src/sections.tsx`, `client/src/work.tsx`, `server/src/actions.ts`, `server/src/integration.ts`, `server/src/connector-operations.ts`, `IN-OUT-CAPABILITIES.md`, `INTEGRATION-RUNTIME.md`, `CONNECTOR-OPERATIONS.md`.
- WW: `README.md`, `src/dashboard/app.py`, `src/dashboard/routes_auth.py`, `tests/test_gemini_review_endpoint.py`, `tests/test_dashboard_security.py`, `docs/branch-integration-review.md`, `docs/ww-rab-integration.md`, `integrations/rab/runtime/rab/` and associated tests.
- Central: `README.md`, `SECURITY.md`, `system/muse-integration.md`, `system/communication.md`, `system/agent-workspaces.md`, `scripts/central.py`, `scripts/agent_workspace.py`, `dashboard/muse-space-tests.js`, and GitHub Actions workflow definitions.

This was a source/repository audit. It did not execute tests in the WW phone environment, Muse host runtime, or Central deployment. It did not inspect native Muse Android source. No deployment or end-to-end runtime claim is made.

## Exit decision

**BLOCKED.** The available architecture and source audit is complete enough to inform Pass 3, but Pass 2's full acceptance criteria are not met because the primary MWA repository, native Muse source/runtime evidence and live reciprocal integration evidence are missing. Do not mark Pass 2 PASS.


## Amendment — repository identity and Pass 5 initialization (2026-12-25)

The user's repository clarification is authoritative: `gemquota/mwa` is the primary Muse Web App; `gemquota/muse` is the direct Muse Space implementation copy and shared baseline. The MWA repository was rechecked immediately before implementation and was still empty (metadata size 0; Git tree endpoint returned 409, “Git Repository is empty”). Pass 5 then initialized MWA with a React/TypeScript/Vite shell. The original audit finding that the primary product was not identified is superseded. Native Muse source/runtime and authenticated live reciprocal bridges remain unavailable and are still blockers.
