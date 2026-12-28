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
| CONTENT-IDEAS | Ideas and promotion | `KindSection`, promotion actions | Browser-native | Browser-local create/search/pin/archive/folder management implemented; not synced |
| CONTENT-GOALS | Goals and milestones | `KindSection`, milestone actions | Browser-native | Browser-local goals, target dates, archive and folder management; milestones/agent progress remain delegated |
| CONTENT-FEED | Feed topics/items, save, dismiss, refresh | `FeedSection`, feed actions | Browser-native + research provider | Browser-local topics and saved references; live refresh provider and dismiss/save-to-Library workflow pending |
| CONTENT-LIBRARY | Library catalogue and inventory sync | `KindSection`, sync actions | Browser-native + source sync | Browser-local reference records and source URLs; live inventory sync/export pending |
| CONNECTOR-CATALOG | Connector catalogue and status | `catalog.ts`, sync actions | Browser-native + adapters | Still pending; tools/extensions catalogue is a separate MWA surface and does not imply connector parity |
| CONNECTOR-OPS | Propose/approve/reject/claim/execute/verify | `connector-operations.ts`, actions | Shared contract + host/provider adapter | Framework only; provider adapters absent |
| FILES-SNAPSHOT | Agent-pushed file tree snapshot | `files.tsx`, file actions | Browser-native snapshot viewer | Separate API-backed file catalogue/upload/preview UI implemented; storage and host snapshot bridge absent |
| FILES-PREVIEW | Explicit text preview callback | file actions/callback | Host-delegated | Requires source-side preview provider |
| ORGANISATION | Nested folders, breadcrumbs, bulk filing, global search | `tree.tsx`, folder actions | Browser-native | Browser-local nested folder creation, filtering and content filing; full shared tree/bulk operations pending |
| LAYOUT-TILES | Grid/list, reorder, resize, pin, archive, tile appearance | `tiles.tsx`, layout actions | Browser-native | Port planned |
| LAYOUT-DRAWER | Reorder/hide/custom drawer entries | `drawer.tsx`, layout actions | Browser-native | Port planned |
| WORK-TRACKING | Hierarchical work items and lifecycle | `work.tsx`, schema/actions | Browser-native + execution adapters | Port planned |
| WORK-DISPATCH | Queue/dispatch to Gang or another executor | work actions and receiver contract | Host-delegated | Requires authenticated executor transport |
| WORK-VERIFY | Independent evidence-based completion | work schema/actions | Shared contract | Must preserve; no self-certifying executor |
| INTEGRATION-EVENTS | Durable inbox/outbox, lease, retry, dedupe | `INTEGRATION-RUNTIME.md`, schema/actions | Shared contract + transport | Framework only until transport deployed |
| INVENTORY-SYNC | Sync spaces/chats/goals/connectors/Library | sync actions | Host-delegated | Requires authenticated Muse agent callback |
| SETTINGS-SYNC | Data controls, inventory/file/feed refresh | SettingsSection/actions | Browser-native + delegated refresh | Pass 8 device settings implemented; Pass 17 Help/onboarding/notification inbox added; native parity and delivery backend unavailable |

## Unified Space data model

The observed Space has seven content kinds: Space, Chat, Idea, Goal, Connector, Library and Feed topic. All share a unified node/folder model with kind-specific metadata. MWA should preserve stable IDs, parent/folder relationships, ordering, pin/archive state, timestamps and provenance. Schema divergence requires a versioned migration and compatibility tests.

## MWA product extensions

| ID | Capability | MWA target | Status |
|---|---|---|---|
| MWA-AGENTS | Cross-system agent registry and capability manifests | Browser-native registry backed by authenticated adapters | Typed registry, host manifest refresh request and expiry validation UI implemented; authenticated registration/lease service absent |
| MWA-ORCHESTRATION | Delegate and coordinate work across Muse, WW, Central and MCP | MWA control plane; owning host executes | Messaging/delegation/workflow UI plus DAG planning and parallel waves; real dispatch, barriers, conflict resolution and synthesis absent |
| MWA-ACTIVITY | Unified event timeline and execution evidence | Append-only evidence projections | Browser-side WW request traces and sequenced event validation implemented; signed host event ingestion, durable audit and independent verifier absent |
| MWA-ADMIN | Users, roles, policies, scopes, audit and revocation | MWA API/admin service | Planned |
| MWA-MCP | MCP server/connector discovery and management | Adapter registry with explicit authorization | Tools/extensions discovery and operation-confirmation UI implemented; MCP registry/adapters absent |
| MWA-AUTOMATION | Scheduled and conditional workflows | Scheduler + durable execution records | Planned |
| MWA-KNOWLEDGE | Cross-source search and knowledge graph/index | Permission-filtered retrieval with source provenance | Knowledge search/memory policy client UI and provenance display implemented; index/provider absent |

## Integration and auxiliary surfaces

| ID | Capability | MWA target | Current status |
|---|---|---|---|
| MWA-NOTIFICATIONS | Server inbox, read state and delivery | Authenticated notification API | Inbox and mark-read client implemented; delivery/backend absent |
| MWA-HELP | Help and onboarding | Documentation links and local checklist | Implemented; checklist is device-local and not an attestation |
| MWA-HOST-PROTOCOL | Versioned host discovery/delegation | `mwa-host/1` descriptors, scopes, receipts and evidence states | Client types/validators/tests and shared Space schema committed; transport/host adapter absent |
| MUSE-TO-MWA | Secure launch and context handoff | PKCE + one-time nonce + explicit context consent | Contract only; native Muse and MWA identity service unavailable |
| MWA-TO-MUSE | Discover/invoke Muse capabilities | Authenticated host registry and operation transport | Registry UI and API contract; Muse adapter absent |
| WW-INTEGRATION | WW health/runtime/Gemini and authorized tools | Authenticated `X-API-Key` local API | Health/runtime, Gemini Web review, metering and read-only `read_file`/`list_dir` client; privileged/RAB relay remains device-local and absent |

## Native Muse audit still required

Capture native onboarding/account/profile, settings/security, agent/tool catalogue, memory/knowledge, conversations, Spaces, connectors/permissions, notifications, background execution, voice, camera/media, Android intents, share sheet, file access, offline behaviour, accessibility and lifecycle handling.

For each native capability record a stable ID, entry point, behaviour, input/output, persistence, permission scope, background/offline semantics, browser equivalent/delegation path, source evidence and reproducible test.

## Current target implementation

MWA includes workspace/Space management, preferences, shared-data cache foundations, chat and agent invocation surfaces, knowledge/files/tools workspaces, Help/Notifications, host registry, agent messaging/delegation/workflow UI, multi-agent DAG planning, execution trace observations, WW read-only tool discovery and Gemini Web-session review. These are browser clients and contracts, not proof of deployed services. See Pass 11–34 outcomes and the [parity acceptance plan](https://github.com/gemquota/mwa/blob/main/docs/PARITY-ACCEPTANCE-PLAN.md).

## Pass 23–28 implementation update

The MWA shell now exposes Central bridge and orchestration workspaces. Agent manifests, message records, delegation records and workflow state transitions have typed client validators and tests. These are client-side surfaces and contracts only. Central's repository ledger is not treated as an authenticated transport, and no reciprocal runtime acceptance is claimed. See [Pass 23–28 outcomes](outcomes/pass-23.md), [24](outcomes/pass-24.md), [25](outcomes/pass-25.md), [26](outcomes/pass-26.md), [27](outcomes/pass-27.md), [28](outcomes/pass-28.md).


## Pass 29–34 implementation update

MWA now validates execution trace events with deduplication, sequence-gap recovery and separate verification events; plans multi-agent dependency waves; discovers WW's actual remote capability allowlist; routes Gemini through WW's authenticated browser session; documents Central's canonical message/thread/work/review/event mapping; and validates event-sync envelopes, receipts, origin loops and contiguous cursors. These remain client/protocol implementations. No authenticated Central receiver, durable cross-host event service, privileged WW HTTP approval relay or physical-device E2E has been verified. See the six outcome reports under `outcomes/pass-29.md` through `pass-34.md`.


## Pass 35–38 implementation update

MWA now includes source-level resilience policies (retry/backoff, circuit-breaker state, dead-letter validation, replay guards and credential-version checks); a normalized MCP registry and tool/resource/prompt catalogue contract; event/schedule automation definitions with conditions, idempotency, retry and pause semantics; and project/task/milestone/deliverable models with dependency validation and evidence-derived progress. Connectors, Work and Projects navigation expose local draft workspaces. These additions do not imply MCP transport, credential vaulting, durable scheduling, shared project persistence or agent dispatch. See [Pass 35](outcomes/pass-35.md), [36](outcomes/pass-36.md), [37](outcomes/pass-37.md) and [38](outcomes/pass-38.md).


## Final MWA extensions (passes 39–42)

| Capability | MWA source | Implemented contract | Current status |
|---|---|---|---|
| Federated knowledge | `src/knowledge/federatedSearch.ts` | Source normalization, workspace/actor filtering, freshness and citation identity | Framework only; live adapters and source ACL service absent |
| Capability governance | `src/admin/capabilityPolicy.ts` | Host-scoped grants, expiry/revocation and privileged approval checks | Framework only; authenticated admin API and durable audit absent |
| Release readiness | `src/release/readiness.ts` | Required gates fail closed until evidence-backed PASS | Implemented; all production gates remain open |
| Production operations | `docs/VALIDATION-AND-RELEASE.md` | Deployment, backup/restore, smoke tests, monitoring and rollback runbook | Documented; no infrastructure deployed |


## Contingency passes 43–44 implementation update

MWA's Ideas, Goals, Feed, Library and Organise routes now use browser-local IndexedDB-backed content workspaces with explicit local-only provenance, create/search/filter/pin/archive/folder assignment and nested folder creation. Muse Space live agent, feed provider, connector actions, peer sync and platform launch remain host-delegated. See [Pass 43 outcome](outcomes/pass-43.md).

Canonical data schema v3 corrects host-local ID collisions using workspace/owner/host/kind/entity identity, adds provenance/origin/tombstone and mutation delivery metadata, migrates legacy record/outbox stores non-destructively, scopes outbox idempotency by destination, and preserves pending edits/conflicts. See [Pass 44 outcome](outcomes/pass-44.md).


Pass 43 added browser-local parity workspaces for Ideas, Goals, Feed, Library and Organise. The local-only scope is explicit; it does not close native Android or live provider parity. Pass 44 added MWA IndexedDB schema v3 with host-qualified record identity and conservative merge semantics. See [Pass 43](outcomes/pass-43.md) and [Pass 44](outcomes/pass-44.md).


## Contingency passes 45–46

| Capability | MWA source | Current status |
|---|---|---|
| Browser runtime compatibility | src/compatibility/runtime.ts | Capability-based report with required/optional distinction; physical Android Chrome, desktop Chromium, Firefox and Safari acceptance pending |
| Host event integrity | src/integrations/protocol.ts | Sequenced event validation and evidence-attributed verification contract; signed host event transport absent |
| Integration resilience | src/integrations/resilience.ts | Validated retry policies and single-flight half-open circuit probe; durable worker/transport absent |
| MCP endpoint and invocation policy | src/integrations/mcpRegistry.ts | HTTPS/loopback endpoint checks, explicit write scope and privileged approval; MCP transport and credential vault absent |

Pass 45 and 46 improve source-level compatibility and failure containment. Neither creates native Muse parity, a live WW/Central bridge, an MCP executor, or production authorization services. See [Pass 45](outcomes/pass-45.md) and [Pass 46](outcomes/pass-46.md).


## Contingency passes 47–48

| Capability | MWA source | Current status |
|---|---|---|
| Resilience bounds | `src/integrations/resilience.ts` | Retry attempts and jitter bounded; circuit snapshots and cooldown arithmetic validated; dead-letter/replay metadata bounded. Production load, failure-injection and recovery tests remain pending. |
| Release evidence | `src/release/readiness.ts` | Required PASS gates need HTTPS evidence, capture timestamp, operator, environment and commit SHA; malformed/duplicate gates fail closed. No evidence store or deployment service exists. |
| Production acceptance inventory | `src/release/readiness.ts` | CI, identity, persistence/restore, host round trips, security/privacy, performance, reliability, device/browser, accessibility and monitoring/rollback gates defined. All external gates remain unaccepted. |

Passes 47–48 complete the source/documentation contingency sequence, not production acceptance. See [Pass 47](outcomes/pass-47.md) and [Pass 48](outcomes/pass-48.md).
