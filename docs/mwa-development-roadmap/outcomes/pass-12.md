# Pass 12 outcome: Native Muse agent invocation

**Decision: BLOCKED — browser invocation/observation client implemented; backend and Muse host execution path absent.**

## Source audit

The shared Muse Space server action `startChatAbout` in `server/src/actions.ts` is the authoritative source contract. It checks agent authority, creates a context-seeded chat and pending assistant message, records work, invokes the full agent via the host task executor, and expects the agent to append its reply through `appendAgentReply`. It explicitly does not offer a fast/model chat mode. This is asynchronous host execution, not a browser model call.

## MWA implementation

Repository: [gemquota/mwa](https://github.com/gemquota/mwa)

- `src/agents/AgentWorkspace.tsx`: full-agent invocation composer, optional chat context, invocation identity, event stream reader, tool activity, output, terminal status and cancellation request.
- `src/agents/protocol.ts`: constrained SSE event parser.
- `src/agents/protocol.test.ts`: unit tests for JSON data events, multiline data, keepalive frames, unknown types and malformed JSON.
- `src/agents/agents.css`: responsive launch and execution trace layout.
- `src/App.tsx`: Agents navigation now mounts the invocation workspace.
- `docs/AGENT-INVOCATION.md`: endpoint, identity, authority, provenance, audit and host boundary contract.
- `package.json`, `tsconfig.json`, `.github/workflows/ci.yml`: test command, test exclusion from browser typecheck and CI unit-test step.

The client never executes tools locally. It requires a server-returned invocation ID, observes host events and treats a disconnected stream as ambiguous. Aborting observation is not equivalent to cancelling the remote task.

## API contract introduced

- `POST /api/v1/agents/muse/invocations` with `Idempotency-Key`, prompt, optional chat context and `executionMode: "full-agent"`.
- `GET /api/v1/agents/muse/invocations/:id/events` as credentialed SSE.
- `POST /api/v1/agents/muse/invocations/:id/cancel`.

The bridge must validate the MWA session and Muse host agent authority independently, preserve actor/workspace/source provenance, authorize each tool on the owning host and append durable audit evidence. The shared Space action does not currently expose a streaming tool trace, so the bridge must project actual host events rather than fabricate them.

## Verification

- MWA commits:
  - Protocol: `989397e4ea45c66cf135607160dbc9a6d927b218`
  - Agent workspace: `79d7c54b82b4e8a5cd4e1571bedf90d6d572cb7f`
  - Styles: `be87aeedc19e5f70dfb599f2cb604b7f0f6f39bb`
  - Protocol tests: `89f94075fc260b9df1fd690b109a9d91550005b4`
  - Agent API contract: `3c06cdaa7d7c5715c7df7a2e739ada8033a8e4b3`
  - Agents navigation: `a03b580b8a38f29a93d9d113c2a9fd7e48413d2c`
  - CI test wiring: `e7e909f64b03cbf6b543f56f446648dc2256affd`
  - Stream terminal handling: `1959689b7ab629d479847aeb6d3aedfe67ecd803`
- CI run [51835063187](https://github.com/gemquota/mwa/actions/runs/51835063187) passed on final code revision `1959689b7ab629d479847aeb6d3aedfe67ecd803`: Bun unit tests, TypeScript typecheck and production build all succeeded. An earlier intermediate run caught a terminal-event tracking regression; the final revision fixed it and passed.
- No backend endpoint, authenticated host invocation, real tool event, callback, remote cancellation or physical-device test is available.

## Remaining

Implement the MWA API and durable invocation projection, connect it to the shared Muse host agent executor/callback, validate per-tool host authorization and prove identity/audit continuity. Then perform authenticated end-to-end tests including stream disconnect and remote cancellation.

**Final status: BLOCKED.** The browser invocation/observation surface is committed; production agent execution is not connected.
