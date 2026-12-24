# Pass 1 Outcome: Muse App Capability Audit

**Programme:** MWA Development Roadmap  
**Pass:** 1 of 48  
**Audit date:** 2026-12-25  
**Repository inspected:** `gemquota/muse`, branch `main`  
**Audited revision:** `06a3795387c55291efcc05efbdcd14c5372f84da`  
**Outcome status:** **BLOCKED — partial audit completed**  
**Reason:** The repository contains the MWA Space / Muse workspace-hub implementation, not the native Muse Android application source. The native app's full capability set cannot be certified from this repository alone.

## 1. Executive finding

The audited repository is a substantial TypeScript Space application. It provides a workspace hub over Muse data and agent-mediated operations. It is not evidence that MWA already replicates the native Muse App, and it is not itself the full MWA primary product.

The source documents and implements a broad set of workspace surfaces: chat, spaces, feed, ideas, goals, connectors, library, files, folders, work tracking, peer/network messaging and integration operations. Its React client has 16 top-level sections, seven unified node kinds, a typed server-action registry with 70+ operations, and a Drizzle/SQLite persistence model.

The repository also documents important boundaries honestly: a Space cannot directly see the host filesystem; connector records are not provider adapters; event queues require an external worker; agent-mediated handoffs are not equivalent to native app navigation; and the platform SDK/build must be validated inside the Muse host environment.

**This pass has produced a verified inventory of the available MWA Space source, not a complete inventory of the native Muse App.** It therefore remains Blocked pending native-app evidence and identification of the separate MWA application repository (if one exists).

## 2. Evidence and method

Inspected the GitHub repository tree and source/documentation for:
- `README.md`, `package.json`, `space.json`
- `client/src/App.tsx`, `api.ts`, `shared.tsx`, `sections.tsx`, `chat.tsx`, `drawer.tsx`, `files.tsx`, `work.tsx`, `tiles.tsx`, `tree.tsx`, `layout.tsx`
- `server/src/actions.ts`, `catalog.ts`, `schema.ts`, `privileged.ts`, `integration.ts`, `connector-operations.ts`
- Drizzle migrations `0001` through `0013`
- `IN-OUT-CAPABILITIES.md`, `INTEGRATION-RUNTIME.md`, `CONNECTOR-OPERATIONS.md`, `DATA-PLAN.md`, `docs/WW-GEMINI-REVIEW-SETUP.md`
- `.github/workflows/integration-validation.yml` and `scripts/verify-space-sdk.sh`

The source tree at the audited revision contained the client, server, schema/migrations, integration contracts, wake receiver and supporting docs. Findings below are based on code declarations and repository documentation. A source declaration does not prove a feature is deployed or live-connected.

## 3. Observed user-facing surface

The application declares these 16 top-level sections in `client/src/shared.tsx` and routes them through `client/src/App.tsx`:

| Section ID | UI label | Observed scope |
|---|---|---|
| home | Home | Workspace overview, pinned/recent items, goals, feed and work summary |
| main-chat | Main Chat | Handoff/surfacing path to the real Muse main chat |
| chat | All Chats | Thread list, conversation view, branching and message composition |
| side-chats | Side Chats | Linked and side-thread management |
| network | Muse Network | Peer-Muse identity and linked chat relationships |
| channels | Channels | Channel chat surfaces and messaging connector grouping |
| spaces | Spaces | Space catalogue, tile management and agent-mediated launch |
| feed | Feed | Topics, fetched items, save-to-Library and dismiss |
| ideas | Ideas | Idea records and promotion workflow |
| goals | Goals | Goal records and milestone tracking |
| connectors | Connectors | Connector catalogue and operation proposal/review panel |
| library | Library | Saved knowledge/resource records |
| files | Files | Agent-pushed file snapshot and explicit text preview |
| organise | Folders | Nested folder tree, filing and bulk organisation |
| work | Work | Tracked tasks, dispatch/executor/verification status and evidence |
| settings | Settings | Sync, inventory and data controls plus user-facing settings |

## 4. Unified content model

The source defines seven `NODE_KINDS` in `server/src/schema.ts`:
- Space
- Chat
- Idea
- Goal
- Connector
- Library
- Feed topic

These share a common node/folder model with title, body, status, external key, URL, pin/archive flags, metadata, ordering and timestamps. Additional persisted entities include messages, feed items, milestones, work items, file snapshot entries, file previews, drawer items, integration links, integration outbox/inbox, connector operations and metadata.

The unified nested-folder model and reorderable/resizeable tile and drawer systems are cross-cutting workspace capabilities, not separate content types.

## 5. Observed capability inventory

### 5.1 Chat and agent interaction
- Thread list and message view.
- Thread branching, including whole-thread and single-message branching as described by the project README.
- Local/linked chat classification, peer identity and channel chat classification.
- Peer-Muse chat creation, two-way message synchronization, delivery state and history import.
- Agent-mode handoff through the Muse Space host agent runtime using `ctx.agent.spawnTask`.
- Main-chat handoff request and callback reporting with posted/blocked/failed outcomes.
- Questionnaire/work response cards and agent reply callbacks.
- Conversation search and persisted navigation/scroll position.

**Boundary:** A Space agent task dispatch is not proof that a user-visible main-chat message was posted. The README explicitly distinguishes the two.

### 5.2 Spaces and workspace organisation
- Space catalogue and agent-mediated launch/surfacing.
- Tile grid/list modes, ordering, resizing, pinning, archive filters, icons and thumbnails.
- Nested folders, breadcrumbs, bulk filing and global search.
- Reorderable drawer, drawer groups, custom text/line/spacer/shortcut entries, hidden entries and restore-default controls.
- Persisted navigation and notifications for background data updates.

### 5.3 Ideas, goals, feed and Library
- Idea and goal records.
- Goal milestones.
- Feed topics and feed items with new/saved/dismissed state.
- Feed refresh and save-to-Library path.
- Library records and sync/import from the real Muse inventory.

**Boundary:** Feed retrieval and catalog population are agent-mediated; this Space source is not a standalone general web-feed provider.

### 5.4 Connectors and external operations
- Connector catalogue with direction, capability descriptions, availability/risk metadata and historical status source.
- Connector operation proposal, exact payload/digest, owner approval/rejection, leased claim, execution result and separate verification.
- Inbound/outbound event schemas and durable inbox/outbox state machines.

**Boundary:** `CONNECTOR-OPERATIONS.md` explicitly states that this is an operation lifecycle framework, not a provider adapter. No provider API is called by those actions. A connector being listed or historically marked connected does not prove a live connection.

### 5.5 Files
- Read-only file snapshot pushed by an agent.
- Explicit text preview request and callback.
- Snapshot versioning/keep-last-good behaviour and secret/path filtering.

**Boundary:** The Space cannot directly see disk. The file browser is not a live filesystem or general-purpose editor.

### 5.6 Work and orchestration
- Hierarchical tracked work items with stable task/work/external keys.
- Instructions, context, constraints, reporting identity, dispatch payload/status, executor state, verification state/evidence, priority, progress, due date, tags and parent key.
- Queue/dispatch reporting, executor reporting, task retrieval, cancellation/management and clear/delete controls.
- Outbox/inbox claim/lease/completion actions.

**Boundary:** A successful executor report does not mark work done. The implementation requires verification status and evidence. Cancellation of a tracker row does not claim to stop a remote process.

### 5.7 Administration and sync
- Muse inventory sync for spaces/chats/goals/connectors/Library.
- Two-way chat sync and peer linking.
- File scan refresh, feed refresh and work cleanup controls.
- Settings and data controls surfaced through the drawer and Settings section.

## 6. Server action surface

The typed action registry in `server/src/actions.ts` includes operations grouped around:
- State and CRUD: get state, folders, nodes, milestones and feed state.
- Chat: get thread, send/append messages, branch, post/respond to cards, peer chat, sync, linking/unlinking and handoff reporting.
- Inventory: request/automatic sync, save sync, refresh inventory and import history.
- Files: snapshot retrieval/refresh/save and preview request/save/read.
- Layout: drawer ordering, layout ordering, tile sizing, folder/node reordering and custom drawer entries.
- Work: queue, retrieve, dispatch report, executor/verification report, manage, clear and delete.
- Integration: inbox/outbox claim/complete/ingest and connector operation prepare/list/approve/reject/claim/complete/verify.
- Gemini review: request and callback reporting.

This is a broad Space action API, but it is not the native Muse App's complete internal API catalogue. Action declarations also do not prove the host runtime has deployed or enabled every route.

## 7. Security, trust and execution findings

Positive controls visible in source/contracts:
- Agent-authority checks on privileged worker actions.
- Owner-only connector approval and verification paths.
- Approval digest binds connector, account, destination, permission scope, risk and payload.
- Bounded leases and stale-lease rejection for event/connector workers.
- Idempotency checks for event and task workflows.
- File snapshot filtering and revalidation of requested preview paths.
- Work completion gate separates executor success from verified completion.
- Credentials are explicitly excluded from integration reference rows and operation payloads.

Open verification points:
- The README says callback execution lacks a viewer identity in this runtime and that the host SDK callback authorization contract must be verified before callbacks are treated as independently authenticated.
- Provider-specific connector adapters and live network delivery are not included by the connector-operation framework.
- The Gang wake receiver and its deployment templates are in source, but the README records public ingress, secrets, process supervision, hook enablement and a harmless live round trip as outstanding.
- The WW Gemini Web path is a separate model-only review route, not full WW tool access. Its runbook explicitly says the code/runbook is not proof of deployed endpoint, configured route or live connector.
- Host-only SDK package paths mean ordinary external CI cannot replace the Space-host build/typecheck.

## 8. Repository and product-boundary finding

The inspected repository identifies itself as a Muse workspace hub Space and uses the Space SDK package `@hatch/space-sdk`. Its `space.json` manifest is a TypeScript Space named Muse. Therefore it should be treated as the current MWA Space implementation/source, not assumed to be the separate MWA primary web application.

A connected GitHub repository search for `mwa user:gemquota` returned no separate MWA repository. This does not prove that no MWA code exists elsewhere, only that a distinct repository was not identified in the accessible GitHub search.

## 9. Unverified native Muse App inventory

The following cannot be established from the current repository:
- All native Android screens, navigation and onboarding flows.
- Native account/profile/security/settings functions outside this Space.
- Native agent capabilities, tool catalogue, memory/knowledge controls and host-only UI.
- Android permissions, notifications, widgets, background execution, intents, file/media access, voice, camera, share sheet and device integration.
- Native connector management and live connection status.
- Offline behaviour, lifecycle/background restrictions and app-level data persistence.
- Native accessibility and device-specific interactions.
- Which native functions are already provided by Muse host versus delegated through Space SDK.

These must be inspected from the actual Muse App source, a complete screen/feature capture, or a live guided audit with acceptance evidence.

## 10. Blockers and required inputs

| Blocker | Required evidence | Why it matters |
|---|---|---|
| Native Muse App source/feature access missing | Native Android repository access, or structured screen-by-screen audit access | Required to identify the actual parity target |
| Separate MWA product repository not identified | Repository name/link or confirmation that it is not created yet | Needed to audit MWA implementation and avoid treating the Space as the product |
| Host SDK runtime validation not available from public source | Build/typecheck/test run in the Muse Space host | Source inspection cannot prove deployability |
| Live connector/runtime state unavailable from static catalogue | Live Muse inventory and harmless end-to-end operation evidence | Historical connector status is not proof of access |

## 11. Recommendations for Pass 2

Pass 2 is the repository/architecture audit. Proceed with:
1. Treat `gemquota/muse` as MWA Space source.
2. Identify the primary MWA web-app repository and inspect its implementation separately. If none exists, record that MWA has not yet been scaffolded as a distinct product.
3. Inspect `gemquota/ww` and `gemquota/central` against the current Space contracts and identify implementation versus documentation-only edges.
4. Record deployment/build/test evidence separately from source presence.
5. Do not mark Pass 1 complete until the native Muse feature inventory has been captured and mapped.

## 12. Pass 1 exit status

**BLOCKED — partial audit completed.**

Completed: source-backed inventory of the current Muse Space surface, data model, server action families, integration boundaries and documented limitations.

Outstanding: native Muse App capability inventory and MWA primary product repository identification.

No native-app parity claim is made by this outcome.
