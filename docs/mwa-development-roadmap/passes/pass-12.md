# Pass 12: Native Muse agent invocation

- **Phase:** 3. Muse functionality parity
- **Status:** Browser invocation and observation UI implemented; blocked on MWA API and Muse host adapter
- **Dependency:** Pass 11 chat foundation and Pass 6 authentication/identity contract.

## Source findings

The shared Space implementation exposes `startChatAbout` in `server/src/actions.ts`. It checks `requireAgentAuthority(ctx)`, creates a chat seeded with source details, writes a pending assistant message and work record, then dispatches the full agent using `ctx.agent.spawnTask`. The agent appends its reply through `appendAgentReply`. The action explicitly states chat uses the full agent, not a fast/model mode. The browser must not impersonate this privileged host path.

## Objective

Allow MWA users to submit work to the Muse host agent, preserve invocation/context identity, observe host-reported progress and tool events, and retrieve the result without moving privileged execution into the browser.

## Implemented

- Agents navigation now mounts a Muse agent invocation workspace.
- Instruction composer with optional existing chat context ID.
- Full-agent mode is explicit; no model picker or browser-side LLM fallback.
- Credentialed invocation request with idempotency key.
- Server-returned invocation/chat identity.
- Fetch-based SSE reader for status, tool.started, tool.completed, output, completed and failed events.
- Tool activity and output display.
- Stream loss is treated as ambiguous, not as proof the host task failed.
- Stop action aborts browser observation and separately requests host cancellation; cancellation is only reported when the host endpoint confirms it.
- Protocol parser unit tests using Bun.
- API security, provenance, audit and host execution contract documented in `gemquota/mwa/docs/AGENT-INVOCATION.md`.

## Expected API contract

- `POST /api/v1/agents/muse/invocations` returns `{ invocationId, chatId, status }`.
- `GET /api/v1/agents/muse/invocations/:id/events` returns authenticated SSE events.
- `POST /api/v1/agents/muse/invocations/:id/cancel` requests host cancellation.

The bridge must derive actor/workspace identity from the session, independently validate Muse host agent authority, preserve source context and idempotency, append audit evidence, and execute tools only on the owning host. Tool names/summaries must respect disclosure policy.

## Not implemented / unresolved

- No deployed MWA API, invocation persistence, SSE endpoint or Muse host adapter.
- Shared Space `startChatAbout` is asynchronous callback-based and does not expose an SSE tool trace. A bridge must project real host task/evidence events; it must not invent tool activity.
- Streaming text depends on host adapter emitting output events. Space may instead append a final complete reply through callback.
- Native Muse Android permissions/catalogue and physical-device acceptance remain unverified.
- Host cancellation, end-to-end execution and identity propagation remain untested.

## Acceptance checklist

- [x] Correct Muse full-agent source lifecycle audited.
- [x] Browser invocation UI connected to Agents navigation.
- [x] Invocation identity, idempotency header and optional chat context sent.
- [x] SSE status/tool/output event handling implemented.
- [x] Stream loss is not treated as remote task failure.
- [x] Protocol unit tests added and CI configured to run them.
- [ ] Typecheck, unit tests and production build pass for final revision.
- [ ] Authenticated MWA-to-Muse host invocation and callback verified end-to-end.
- [ ] Tool permission enforcement, cancellation and audit trace verified.

## Exit status

**BLOCKED** until CI and the real authenticated host bridge are verified. Browser UI and protocol are implemented; no production agent execution is claimed.
