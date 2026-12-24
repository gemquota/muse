# Muse

A Muse workspace hub Space: chat, spaces, feed, ideas, goals, connectors,
library and chat management in one surface, with nested-folder organisation
over everything.

Built 2026-12-22/23 as a TypeScript Space (React client + server actions +
Drizzle/SQLite schema) for the Muse agent platform. Published source-only:
no app data, chat history, thumbnails, secrets or personal records are in
this repo.

## What it does

- **Chat** — thread sidebar, branching (whole thread or single message),
  markdown rendering, copy buttons, Fast (instant model reply) and Agent
  mode (hands the thread to the owner's full Muse agent with memory,
  connectors, tools and Space-editing privileges). Questionnaire and
  accept/deny work-proposal cards are response UI: the agent asks, the
  owner answers in-thread. A separate main-chat handoff control asks Gang
  to publish the exact composer instruction in the real Muse main chat,
  with agent-reported posted/blocked/failed evidence rather than optimistic dispatch state.
- **Task management** — hierarchical parent/child work items with stable
  task/work/external keys, full authoritative instructions, structured
  context/constraints, reporting identity, dispatch/executor/verification
  state, lifecycle state, priority, progress, due date, tags, timestamps and
  evidence. `queueGangTask` creates the authoritative queued record and
  returns the exact queue document/GitHub dispatch/receiver wake contract;
  `getWorkItemByKey` retrieves it by workKey/externalKey/taskId. Gang reports
  through reportWork. Executor success is not completion: `done` requires
  `verificationStatus: "verified"` plus independent verification evidence.
  Users can raise priority or cancel a tracked item. Cancelling a tracker row
  does not claim to terminate an already-running external agent process.
- **Two-way chat sync** — synced threads mirror real Muse chats; peer
  threads message other Muses/people on the owner's Muse network.
- **Spaces / Goals / Connectors / Library / Ideas / Feed** — grid/list
  toggle, long-press drag to reorder, long-press edge/corner to resize,
  play / info / edit on every tile, archive with Active/Archived/All
  filters, icon picker, thumbnail/icon display by tile size.
- **Nested folders** — arbitrary depth over every item kind, breadcrumbs,
  bulk filing, global search.
- **Feed** — topics pulling live web results, save-to-library/dismiss,
  daily refresh.
- **Files** — read-only file browser over an agent-pushed snapshot
  (left hide/show folder-tree drawer, list/icon main pane, as-of
  timestamp, async refresh with keep-last-good, explicit text preview).
  The snapshot seed (`server/src/filesSeed.ts`) is emptied in this repo:
  the live one contains the owner's own file tree.
- **Space launcher** — tap expands detail, explicit Open triggers
  agent-mediated surfacing with pending/surfaced/failed state.
- **Sync from Muse** — the agent inventories real spaces/chats/goals/
  connectors/library and pushes them in via a callback that preserves
  folders, pins and archives. History import is idempotent.

## Architecture

- `client/src/` — React app (`App.tsx`, `chat.tsx`, `sections.tsx`,
  `tiles.tsx`, `tree.tsx`, `files.tsx`, `markdown.tsx`, `shared.tsx`)
- `server/src/actions.ts` — declared actions (getState, saveSync,
  importHistory, sendMessage, launchSpace, handoffToMainChat,
  reportMainChatHandoff, queueGangTask, getWorkItemByKey,
  reportGangTaskDispatch, reportWork, manageWorkItem, peer sync,
  folders/nodes CRUD…)
- `gang-wake-receiver/` — separately reviewable authenticated/idempotent
  Python wake receiver, tests, deployment templates and hook bridge. It is
  not deployed by virtue of being in this repo.
- `server/src/schema.ts` + `drizzle/` — SQLite schema and migrations
- `server/src/catalog.ts` — built-in seed catalog (space/connector names
  and descriptions as of 2026-12-22; replaced by agent sync)
- `space.json` — Space manifest

## Integration runtime

- [Capability catalogue and cross-platform integration research](IN-OUT-CAPABILITIES.md): verified distinctions between hooks, MCP, skills, Custom Connectors, provider APIs and the WW Gemini Web route.
- [Inbound/outbound event runtime](INTEGRATION-RUNTIME.md): leased inbox/outbox, retries, deduplication and the current transport boundary.
- [Connector operation lifecycle](CONNECTOR-OPERATIONS.md): immutable operation proposals, owner approval bound to the exact payload hash, leased execution and separate verification.
- [WW Gemini review setup and acceptance](docs/WW-GEMINI-REVIEW-SETUP.md): private-route configuration, Custom Connector import, callback acceptance and failure interpretation.

These are runtime contracts, not proof that a provider adapter or public webhook is connected. Provider-specific transport and live deployment remain separate implementation slices.

## Event-driven Gang wake-up

The repository includes an event-only wake relay:
- `.github/workflows/wake-gang.yml` runs on a `repository_dispatch` event
  of type `muse_work_queued`, or when a task JSON file is pushed to
  `gang-queue/*.json` on `main`.
- `.github/scripts/wake-gang.mjs` sends the stable task ID to Gang's HTTPS
  wake endpoint. It sends no task body or private instruction in the event
  payload, uses a bearer secret and idempotency key, and retries transient
  failures up to three times.
- Configure repository Actions secrets `GANG_WAKE_URL` and
  `GANG_WAKE_TOKEN`. The endpoint must be implemented by Gang's actual
  runtime and must authenticate the bearer token and deduplicate the
  idempotency key.
- To emit the event from an authorized producer, send GitHub's
  `repository_dispatch` API event with
  `event_type: "muse_work_queued"` and
  `client_payload: { "task_id": "<stable-task-id>" }`. The producer needs a
  GitHub token with permission to dispatch repository events.

The receiver component in `gang-wake-receiver/` implements the Gang-side
listener: bearer authentication, repository allowlist, exact payload and
idempotency validation, durable SQLite queued/accepted/running/blocked/
failed/completed states, task retrieval, atomic claim, leases, report outbox
and Muse `reportWork` payload generation. Its local integration test covers
producer payload → receiver accept/dedupe → retrieval → claim → progress →
executor success pending verification → verified completion. That is local
contract verification, not live end-to-end verification.

Producer boundary: `queueGangTask` is authoritative for the task record and
generates `gang-queue/<task_id>.json`, the GitHub `repository_dispatch`
payload, the receiver wake payload and
`Idempotency-Key: muse:gemquota/muse:<task_id>`. The Space server has no
GitHub secret/connector in this design, so it records
`dispatchStatus: "pending"` and does not pretend dispatch was sent. An
authorized external producer must publish the queue document or send the
dispatch, then call `reportGangTaskDispatch`. Dispatch sent, wake accepted,
executor succeeded and independently verified completion are distinct states.

Deployment blockers remain: approved public HTTPS ingress/host, real
`GANG_WAKE_URL`/`GANG_WAKE_TOKEN` secrets, receiver process supervision,
hook creation/enablement after dry-run, live Space deployment of this source,
and a harmless live round trip. A successful HTTP response means only that
the wake endpoint accepted the signal. The heartbeat polling fallback is
intentionally not included.

## Getting Gang to act (including from the main chat)

There are two supported paths; they are deliberately different:

1. **Act from the hub:** open a chat, select **Agent** (not Fast), and give
   Gang the instruction. Agent mode dispatches a full-privilege task through
   `ctx.agent.spawnTask`; Gang can use the normal Muse tools, memory,
   connectors and Space-editing routes, including editing this Space. The
   item detail **Ask agent** action uses the same route and opens a tracked
   agent chat about that item.
2. **Surface a Space in the main chat:** use **Open** on its Space tile.
   The `launchSpace` action asks Gang to surface the real Space/link in the
   main chat and records pending/surfaced/failed. This is a platform handoff,
   not browser navigation.

The hub now exposes **Hand off to Gang in main chat** beside the chat
composer. It dispatches the exact text as a tracked task and asks Gang to
use a real main-chat posting capability if the current runtime provides one.
Gang must call reportMainChatHandoff with evidence for "posted";
otherwise it reports "blocked" (with the exact text as a copyable fallback)
or "failed". The hub records Gang's evidence but cannot independently verify
that a message appeared in main chat. A successful spawnTask call is only
dispatch acknowledgement, never proof that the main-chat message appeared.

The Space SDK source available to this repository does not expose a
documented arbitrary "post this exact user prompt into the main chat" action.
Do not fake one with a made-up deep link or claim that `spawnTask` is the
same thing as a user-visible main-chat message. When a task needs to edit a
Space, Agent mode is the reliable route; when the user specifically needs the
Space surfaced, use Open and let Gang provide the real platform link. A future
SDK-supported main-chat handoff can replace this limitation without changing
the workspace model.

## Reliability and verification

- Bulk two-way sync builds a complete instruction block separately for every
  target thread. Each block carries that thread's own node ID, peer identity
  or real chat key; no instruction is borrowed from the first thread.
- Delivery acknowledgements only update outbound user messages that are
  actually queued or failed. Imported history and assistant messages cannot
  be marked delivered by supplying their IDs.
- File-preview callbacks revalidate the path against the current allowlisted
  snapshot and the preview rules before storing content. A callback cannot
  create a preview for an arbitrary path just because its filename is not
  secret-looking.
- Agent callbacks execute without a viewer identity in this runtime. Payload
  validation and task-specific expected-action routing are useful safeguards,
  but they are not a substitute for caller authentication. The host SDK's
  callback authorization contract must be verified before treating these
  callbacks as independently authenticated endpoints; the public source
  alone cannot prove that boundary.
- Task cancellation stops tracking and marks the item cancelled; it does not
  terminate a remote agent task unless the host later exposes a verified
  cancellation primitive. Parent/child links are stable work keys, not a
  transactional dependency scheduler. Due dates and priorities are metadata
  until a scheduler/agent policy consumes them.
- Verification is a contract gate, not magical independence: reportWork and
  the receiver refuse `done`/`completed` without verified status plus
  separate verification evidence, but the evidence still has to describe a
  real fresh check by the reporting worker/operator.
- Build/typecheck verification must run inside the Muse Space host because
  this repository references platform-local SDK/dependency archives. A
  successful public GitHub commit is not a successful platform build.

## Honest limits

- A Space cannot literally become the Muse app. Real chat, connectors,
  feed generation and account state live outside a Space; this hub
  recreates those surfaces and bridges to them **agent-mediated**: sync,
  history import, peer messaging and Space launching all hand off to the
  owner's full agent, which delivers/imports/surfaces and reports back.
- There is no verified in-page mechanism for one Space to navigate to
  another, and no fabricated deep links: Play asks the agent to surface
  the Space, with pending/surfaced/failed state on the tile.
- Connector status is a dated catalog until agent sync refreshes it;
  there is no live connector-status API inside a Space.
- Space thumbnail/icon image assets are not included in this repo
  (`client/src/assets/spaceArt.ts` references them); the app falls back
  to glyph icons without them.
- Dependencies include platform-internal packages
  (`@hatch/space-sdk`, a local `lucide-react` tarball path in
  `package.json`), so this does not build standalone outside the Muse
  Space runtime without substituting those.

## Excluded from publication

App database and all rows (nodes, messages, imported chat history),
thumbnail/icon images, `node_modules`, build output/caches, audit
artifacts, and any secrets or personal records.

## Combined update (2026-12-23)

This branch combines the wake-integration contract with the live Muse
Space source: drawer navigation (main drawer left, threads drawer right),
long-press-drag reorganize for UI components/modules and both drawers,
unified left-drawer ordering across Muse entries, Space entries and the
folder tree, drawer folders, custom text/line/empty dividers, bottom-right
drag-handle tile resize, clearable home status card, automatic sync/disk
scan with Settings manual controls, floating speech-bubble new-chat button,
and home/thread work items that tap-expand in place with details/actions
including task/key/dispatch/executor/verification state.

Migration numbering: `0007_authoritative_gang_tasks` is the wake contract;
the drawer-items migration is renumbered here to
`0008_drawer_custom_items`. The live Space applied the drawer migration as
its local `0007` before this combination, so live migration history and
repo numbering diverge by name/order; applying the combined source to the
live Space must reconcile that explicitly rather than assuming a clean
`0007`/`0008` replay.

Still not deployed: approved public HTTPS ingress/host for the receiver,
receiver supervision, real `GANG_WAKE_URL`/`GANG_WAKE_TOKEN` secrets, hook
creation/enablement, an authorized queue producer, and one harmless live
round trip with independently verified completion. Merging this PR does
not deploy any of that.
