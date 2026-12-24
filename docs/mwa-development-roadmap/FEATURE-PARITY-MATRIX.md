# Muse App to MWA Feature-Parity Matrix

**Audit status:** Partial. The current `gemquota/muse` repository is the MWA Space implementation, not the native Muse Android application or a separately identified MWA primary web app. Native behaviour remains unverified. See [Pass 1 outcome](outcomes/pass-01.md).

## Observed MWA Space surface

| Capability ID | Area | Evidence in current Space source | MWA primary equivalent | Native Muse behaviour | Status |
|---|---|---|---|---|---|
| SPACE-HOME | Home/workspace overview | `client/src/sections.tsx` HomeSection | Not audited | Unverified | Space observed |
| CHAT-THREADS | Chats, messages and branching | `client/src/chat.tsx`; `server/src/actions.ts` | Not audited | Unverified | Space observed |
| CHAT-PEER | Peer Muses and two-way chat sync | `client/src/chat.tsx`; sync/link actions | Not audited | Unverified | Space observed |
| CHAT-CHANNELS | Channel chat surfaces | `client/src/sections.tsx`; chat classification | Not audited | Unverified | Space observed |
| CHAT-MAIN-HANDOFF | Handoff to native main chat | `handoffToMainChat`, `reportMainChatHandoff` | Not audited | Unverified | Agent-mediated |
| SPACE-CATALOG | Space inventory and launch | `client/src/sections.tsx`; launch/report actions | Not audited | Unverified | Agent-mediated |
| CONTENT-IDEAS | Ideas and promotion | `KindSection`; `promoteIdea` | Not audited | Unverified | Space observed |
| CONTENT-GOALS | Goals and milestones | `KindSection`; milestone actions | Not audited | Unverified | Space observed |
| CONTENT-FEED | Feed topics/items, save/dismiss/refresh | `FeedSection`; feed actions | Not audited | Unverified | Agent-mediated refresh |
| CONTENT-LIBRARY | Library catalogue and sync | `KindSection`; inventory sync | Not audited | Unverified | Space observed |
| CONNECTOR-CATALOG | Connector inventory/status catalogue | `server/src/catalog.ts`; connector sync | Not audited | Unverified | Historical until synced |
| CONNECTOR-OPS | Proposed/approved/claimed/executed/verified operation lifecycle | `server/src/connector-operations.ts`; actions | Not audited | Unverified | Framework only; no provider adapters |
| FILES-SNAPSHOT | Agent-pushed file snapshot and text preview | `client/src/files.tsx`; file actions | Not audited | Unverified | Read-only snapshot |
| ORGANISATION | Nested folders, search, bulk filing | `client/src/tree.tsx`; folder actions | Not audited | Unverified | Space observed |
| LAYOUT-CUSTOM | Tile/drawer reorder, resize, hide, custom shortcuts | `client/src/tiles.tsx`, `drawer.tsx`, `layout.tsx` | Not audited | Unverified | Space observed |
| WORK-TRACKING | Task queue, hierarchy, dispatch, execution, verification | `client/src/work.tsx`; work actions/schema | Not audited | Unverified | Space observed |
| INTEGRATION-EVENTS | Durable inbox/outbox, leases, retries and dedupe | `INTEGRATION-RUNTIME.md`; schema/actions | Not audited | Unverified | Transport adapter required |
| GEMINI-WW | Model-only Gemini review via WW | `gemini-review.ts`; setup docs/OpenAPI | Not audited | Unverified | Configuration/deployment not proven |
| SETTINGS-SYNC | Inventory, file/feed refresh and data controls | `client/src/drawer.tsx`; SettingsSection | Not audited | Unverified | Space observed |

## Native Muse App inventory still required

Capture every native app screen and capability, including (where present): onboarding, account/profile, settings/security, native agent and tool catalogue, memory/knowledge, conversations, Spaces, connectors and permissions, notifications, background execution, voice, camera/media, share sheet, Android intents, file access, offline behaviour, accessibility and device-specific UI.

For each native capability record:
- Stable capability ID and user story.
- Native screen/entry point and exact behaviour.
- Inputs, outputs, state transitions and persistence.
- Permissions, account scopes and platform dependencies.
- Offline/background/lifecycle behaviour.
- MWA browser equivalent or delegated native operation.
- Source evidence and reproducible test ID.
- Status: Unverified, Audited, Planned, In progress, Implemented, Verified, Delegated or Accepted limitation.

## Product repository status

No separate `mwa` repository was identified by the connected GitHub search scoped to `gemquota`. The MWA primary web-app implementation remains unaudited. Do not conflate it with this Space repository.
