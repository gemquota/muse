# Pass 43: Muse parity gaps

**Objective:** Close the highest-impact browser-native Muse Space parity gaps discovered through source audit, without fabricating native Android or remote-host capabilities.

## Baseline evidence
Audit `gemquota/muse/client/src` for the seven unified content kinds, nested folder model, feed, ideas, goals, Library, chats, work tracking, custom drawer and tile interactions. Audit the current MWA route map and distinguish implemented API-backed workspaces from placeholders.

## Scope
1. Implement useful browser-native content management for Ideas, Goals, Feed topics/saved feed references, Library references and unified Organise.
2. Preserve the shared content identity and folder organization concepts.
3. Add create, search, filter, pin, archive/restore, folder assignment and local draft deletion.
4. Provide nested folder creation with cycle/missing-parent validation.
5. Use explicit browser-local persistence until authenticated shared persistence exists.
6. Keep native/host-delegated features clearly identified: full Muse agent, live feed refresh, connector operations, peer sync, history import, platform Space launch and host file snapshots.

## Acceptance
- The routes render working controls rather than generic placeholders.
- Drafts survive reload in the same browser profile and are not represented as synced/shared.
- Folder cycles and invalid source URLs are rejected.
- Model tests cover validation, folder integrity, filtering, archive and pin ordering.
- Unit tests, typecheck and production build pass.
- Native Android parity remains Blocked until native source/runtime evidence is supplied.
