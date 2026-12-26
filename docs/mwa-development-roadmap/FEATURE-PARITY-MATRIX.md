# Muse Space to MWA Feature-Parity Matrix

**Source baseline:** `gemquota/muse` (Muse Space implementation).  
**Target product:** `gemquota/mwa` (primary Muse Web App).  
**Native Muse Android audit:** Not available; all native-only behaviour remains unverified.

Status meanings: **Source observed** means present in Space source; **Port planned** means target design is mapped but not implemented; **Delegated** means a host/runtime must perform the operation; **Framework only** means lifecycle code exists without a live provider/transport; **Unverified** means evidence is missing.

## Core Space surface

| ID | Capability | Source evidence | MWA implementation class | Current status |
|---|---|---|---|---|
| SPACE-HOME | Home/workspace overview | `client/src/sections.tsx` HomeSection | Browser-native | Shell overview implemented; real data not connected |
| NAV-SECTION | Main navigation and drawer | `App.tsx`, `drawer.tsx` | Browser-native | Basic MWA shell implemented; parity details pending |
| CHAT-MAIN | Main conversation | `chat.tsx`, actions | Browser-native + agent adapter | Browser UI implemented; API backend absent |
| CHAT-THREADS | Thread list/history | `chat.tsx`, actions/schema | Browser-native | List/history, pin/archive/delete and archived filter UI implemented; API backend absent |
| CHAT-BRANCH | Whole-thread and message branching | `chat.tsx`, actions | Browser-native/shared contract | Whole-thread and message-level branch UI implemented; API backend absent |
| CHAT-PEER | Peer Muse conversations and two-way sync | `chat.tsx`, peer/sync actions | Shared contract + delegated delivery | Not implemented; host/network adapter required |
| CHAT-CHANNELS | Channel chat | `sections.tsx`, chat classification | Browser-native + sync adapter | Not implemented; channel adapter required |
| CHAT-MAIN-HANDOFF | Ask Gang to publish instruction to real Muse main chat | `handoffToMainChat`, report callback | Host-delegated | Requires Muse host agent and callback identity validation |
| SPACE-CATALOG | Space inventory, tiles and launch | `sections.tsx`, `tiles.tsx`, launch actions | Browser-native catalogue + host-delegated launch | Catalogue port planned; launch requires host |
| CONTENT-IDEAS | Ideas and promotion | `KindSection`, promotion actions | Browser-native | Port planned |
| CONTENT-GOALS | Goals and milestones | `KindSection`, milestone actions | Browser-native | Port planned |
| CONTENT-FEED | Feed topics/items, save, dismiss, refresh | `FeedSection`, feed actions | Browser-native + research provider | UI port planned; refresh provider required |
| CONTENT-LIBRARY | Library catalogue and inventory sync | `KindSection`, sync actions | Browser-native + source sync | Port planned |
| CONNECTOR-CATALOG | Connector catalogue and status | `catalog.ts`, sync actions | Browser-native + adapters | Still pending; tools/extensions catalogue is a separate MWA surface and does not imply connector parity |
| CONNECTOR-OPS | Propose/approve/reject/claim/execute/verify | `connector-operations.ts`, actions | Shared contract + host/provider adapter | Framework only; provider adapters absent |
| FILES-SNAPSHOT | Agent-pushed file tree snapshot | `files.tsx`, file actions | Browser-native snapshot viewer | Separate API-backed file catalogue/upload/preview UI implemented; storage and host snapshot bridge absent |
| FILES-PREVIEW | Explicit text preview callback | file actions/callback | Host-delegated | Requires source-side preview provider |
| ORGANISATION | Nested folders, breadcrumbs, bulk filing, global search | `tree.tsx`, folder actions | Browser-native | Port planned |
| LAYOUT-TILES | Grid/list, reorder, resize, pin, archive, tile appearance | `tiles.tsx`, layout actions | Browser-native | Port planned |
| LAYOUT-DRAWER | Reorder/hide/custom drawer entries | `drawer.tsx`, layout actions | Browser-native | Port planned |
| WORK-TRACKING | Hierarchical work items and lifecycle | `work.tsx`, schema/actions | Browser-native + execution adapters | Port planned |
| WORK-DISPATCH | Queue/dispatch to Gang or another executor | work actions and receiver contract | Host-delegated | Requires authenticated executor transport |
| WORK-VERIFY | Independent evidence-based completion | work schema/actions | Shared contract | Must preserve; no self-certifying executor |
| INTEGRATION-EVENTS | Durable inbox/outbox, lease, retry, dedupe | `INTEGRATION-RUNTIME.md`, schema/actions | Shared contract + transport | Framework only until transport deployed |
| INVENTORY-SYNC | Sync spaces/chats/goals/connectors/Library | sync actions | Host-delegated | Requires authenticated Muse agent callback |
| SETTINGS-SYNC | Data controls, inventory/file/feed refresh | SettingsSection/actions | Browser-native + delegated refresh | Port planned |

## Unified Space data model

The observed Space has seven content kinds: Space, Chat, Idea, Goal, Connector, Library and Feed topic. All share a unified node/folder model with kind-specific metadata. MWA should preserve stable IDs, parent/folder relationships, ordering, pin/archive state, timestamps and provenance. Schema divergence requires a versioned migration and compatibility tests.

## MWA product extensions

| ID | Capability | MWA target | Status |
|---|---|---|---|
| MWA-AGENTS | Cross-system agent registry and capability manifests | Browser-native registry backed by authenticated adapters | Muse full-agent invocation/observation UI implemented; host adapter and registry absent |
| MWA-ORCHESTRATION | Delegate and coordinate work across Muse, WW, Central and MCP | MWA control plane; owning host executes | Planned |
| MWA-ACTIVITY | Unified event timeline and execution evidence | Append-only evidence projections | Planned |
| MWA-ADMIN | Users, roles, policies, scopes, audit and revocation | MWA API/admin service | Planned |
| MWA-MCP | MCP server/connector discovery and management | Adapter registry with explicit authorization | Tools/extensions discovery and operation-confirmation UI implemented; MCP registry/adapters absent |
| MWA-AUTOMATION | Scheduled and conditional workflows | Scheduler + durable execution records | Planned |
| MWA-KNOWLEDGE | Cross-source search and knowledge graph/index | Permission-filtered retrieval with source provenance | Planned |

## Native Muse audit still required

Capture native onboarding/account/profile, settings/security, agent/tool catalogue, memory/knowledge, conversations, Spaces, connectors/permissions, notifications, background execution, voice, camera/media, Android intents, share sheet, file access, offline behaviour, accessibility and lifecycle handling.

For each native capability record a stable ID, entry point, behaviour, input/output, persistence, permission scope, background/offline semantics, browser equivalent/delegation path, source evidence and reproducible test.

## Current target implementation

MWA now includes workspace/Space management, preferences, shared-data cache foundations, a browser chat slice and a Muse full-agent invocation/observation UI. Chat and agent execution remain blocked on authenticated APIs and host delivery. See [Pass 11 outcome](outcomes/pass-11.md), [Pass 12 outcome](outcomes/pass-12.md), [chat API contract](https://github.com/gemquota/mwa/blob/main/docs/CHAT-FUNCTIONALITY.md), [agent invocation contract](https://github.com/gemquota/mwa/blob/main/docs/AGENT-INVOCATION.md), and [porting contract](../PORTING-AND-COMPATIBILITY.md).