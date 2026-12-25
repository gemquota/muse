# Pass 7 outcome: Workspace and Space management

**Date:** 2026-12-25  
**Product repository:** [gemquota/mwa](https://github.com/gemquota/mwa)  
**Roadmap repository:** [gemquota/muse](https://github.com/gemquota/muse/tree/main/docs/mwa-development-roadmap)  
**Decision:** **BLOCKED**. Browser client implementation committed; server persistence, authorization and live host integration do not exist.

## Implemented

The MWA Spaces and Organise navigation entries now open the workspace and Space management surface.

- Workspace catalogue loaded from the MWA API contract.
- Server-confirmed active-workspace switching.
- Workspace creation followed by server-confirmed activation.
- Space creation across the seven compatible content kinds: Space, Chat, Idea, Goal, Connector, Library and Feed topic.
- Folder creation, including parent-folder selection and hierarchical folder paths.
- Search across Space names, descriptions and host names.
- Folder filtering, pinned-first ordering, grid/list layouts and archived-item visibility.
- Server-backed pin, archive/restore and folder-move mutations.
- Detail panel with ownership, host availability, authorization and update metadata.
- Remote Muse launch is exposed only when the returned host is available, authorization is explicit and the server supplies an HTTPS launch URL.
- Explicit API-unavailable and permission-error states; no demo data or invented membership is inserted.

## MWA repository changes

- src/workspaces/client.ts
- src/workspaces/WorkspaceManagement.tsx
- src/App.tsx
- src/styles.css
- docs/WORKSPACE-AND-SPACES.md

The client contract defines:
- GET /api/v1/workspaces
- POST /api/v1/workspaces
- POST /api/v1/auth/active-workspace
- GET /api/v1/workspaces/:workspaceId/spaces
- POST /api/v1/workspaces/:workspaceId/spaces
- POST /api/v1/workspaces/:workspaceId/folders
- PATCH /api/v1/spaces/:spaceId

These are proposed/consumed client contracts, not evidence of a deployed API.

## CI and test evidence

- The API contract-only commit passed CI: [run 51787331425](https://github.com/gemquota/mwa/actions/runs/51787331425).
- The first UI CI run failed on an unused helper under strict TypeScript: [run 51787333555](https://github.com/gemquota/mwa/actions/runs/51787333555).
- The helper was removed and workspace creation activation corrected. The resulting commit passed CI: [run 51787419976](https://github.com/gemquota/mwa/actions/runs/51787419976).
- A subsequent refinement added nested folder paths and HTTPS-only remote launch links. Its CI run is [51787470591](https://github.com/gemquota/mwa/actions/runs/51787470591); it was queued when this outcome was written. Do not treat that latest revision as validated until this run completes successfully.
- No component test suite, live API test, browser test, mobile-device test, persistence test or remote Muse host test is available yet.

## Remaining blockers

1. No MWA workspace/Space backend or database is deployed.
2. Workspace membership and role enforcement are not implemented server-side.
3. Workspace and Space mutations cannot persist until the API exists.
4. The remote Muse host registry, delegated authorization and launch adapter are absent.
5. Pagination is represented by a cursor in the contract but the UI currently loads the first page only.
6. Nested folders are represented and selectable; reorder, drag/drop and full tree editing remain future work.
7. No end-to-end test proves that a real MWA user can create, switch, open, or organize a persisted Space.

## Security and compatibility notes

The server must derive ownership, role, host status and authorization. It must not trust client-supplied copies of those fields. Every mutation must verify workspace membership and permission, preserve audit history, and enforce workspace isolation. Remote host operations require independent authorization at the Muse host. MWA authentication alone is not a Muse host grant.

The seven Space content kinds and stable entity identity are retained in the client type contract. This pass does not claim full schema round-trip compatibility with the Space host.

## Exit decision

**BLOCKED**, not PASS. The browser-side management surface and contracts exist, but acceptance requires a deployed server, persistence, enforced permissions, host integration and end-to-end evidence.
