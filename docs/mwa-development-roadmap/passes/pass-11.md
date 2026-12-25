# Pass 11: Muse Space chat foundation

- **Phase:** 3. Muse functionality parity
- **Status:** Implemented in browser; blocked on backend/runtime acceptance
- **Scope:** Main chat, all conversations, side conversations, thread history, create/send/branch browser workflows.
- **Dependencies:** Passes 5–10 provide the shell, auth contract, workspace scope, preferences, local cache and responsive layout.

## Source audit

The shared Space source in `client/src/chat.tsx` and `client/src/sections.tsx` implements substantially more than a text composer: main-chat identification, local and linked chats, peer conversations, channel classification, thread trees, message history, whole-thread branching, link lifecycle and stale-link detection, queued outbound messages, two-way sync, import history, pin/archive and manual drawer ordering. The MWA target must not claim host delivery merely because a local conversation exists.

## Objective

Deliver the first browser-owned conversation workflow in `gemquota/mwa`, with explicit server contracts and no fabricated chat data or delivery state.

## Implemented

- Dedicated main, all-conversation and side-conversation views connected to the existing MWA navigation.
- Server-backed conversation list and message history with loading, empty, unconfigured and error states.
- Conversation search and selection.
- Main/side conversation creation.
- Message send with a client-generated unique idempotency identifier; the UI appends only after server confirmation.
- Whole-conversation branch creation.
- Credentialed requests using the configured MWA API base.
- Responsive conversation/list layout and reduced-motion handling.
- API/security expectations and known host boundaries documented in `gemquota/mwa/docs/CHAT-FUNCTIONALITY.md`.

## Explicitly not implemented

- MWA chat backend, database schema/migrations, auth enforcement or deployed API.
- Streaming assistant responses, native Muse agent invocation or tool execution.
- Peer Muse delivery, two-way host sync, channel adapters, Gang handoff, offline queue processing, imported history, chat reorder/pin/archive, or message-level branching.
- Native Android Muse parity or real-device/browser E2E.

## Acceptance checklist

- [x] Browser-owned main/all/side conversation views implemented.
- [x] Search, select, create, history, send and thread-branch UI paths implemented.
- [x] Credentialed API contract and server authorization/idempotency requirements documented.
- [x] No fabricated data or premature success state.
- [ ] TypeScript and production CI completed successfully for final revision.
- [ ] API backend and authenticated end-to-end acceptance.
- [ ] Peer/host delivery and native Muse parity verified.

## Exit status

**BLOCKED** until CI and backend/runtime acceptance are evidenced. The browser feature slice is implemented, but this is not a production chat service.
