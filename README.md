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
  owner answers in-thread. Work tracking shows in-progress/done/blocked.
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
  importHistory, sendMessage, launchSpace, peer sync, folders/nodes CRUD…)
- `server/src/schema.ts` + `drizzle/` — SQLite schema and migrations
- `server/src/catalog.ts` — built-in seed catalog (space/connector names
  and descriptions as of 2026-12-22; replaced by agent sync)
- `space.json` — Space manifest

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
