# Muse inbound and outbound capability expansion

Reviewed: 2026-12-24  
Scope: the gemquota/muse workspace hub and its agent-mediated connection to the real Muse runtime.

This is an implementation contract and capability map, not a claim that every listed connector is enabled on the current account. Connector availability varies by market, account type and rollout. A connector is only "connected" after the owner’s live Muse inventory confirms it.

## Findings from the existing implementation

The hub already has:
- full-agent chat via `ctx.agent.spawnTask`, plus local fast inference in earlier builds;
- linked side-chat and peer-Muse message delivery/import, with deduplication and echo prevention;
- workspace inventory sync for Spaces, chats, goals, connectors and Library;
- agent-mediated Space launching and exact main-chat handoff reporting;
- a web-search feed with save-to-Library and dismiss;
- agent-pushed file snapshots and explicit, bounded text previews;
- task queue, dispatch receipt, executor state, evidence and independent-verification gate;
- a separate authenticated/idempotent Gang wake receiver design.

The biggest capability gap is not a lack of connector names. It is that most connectors are currently inventory records: the hub can show their status and ask Gang to verify them, but does not itself expose typed per-connector read/write operations, access scopes, event subscriptions or delivery receipts.

## Inbound and outbound model

Every connector should describe capabilities independently of its connection status.

| Direction | Meaning | Examples |
|---|---|---|
| Inbound | External information enters Muse | Email, calendar events, saved social posts, files, repository events, store/catalogue data, analytics |
| Outbound | Muse causes an external change | Send email, create/update event, publish post, create issue/PR, submit form, book, order, notify another agent |
| Bidirectional | Both directions are supported, with separate scopes | Email, calendar, peer chats, GitHub issues/PRs, shared spaces |

A capability record needs:
- stable connector key and capability ID;
- direction and operation (read/search/watch/create/update/send/publish/purchase/share);
- exact resource scope and account identity;
- connection state and last verified timestamp/source;
- data classification and retention;
- idempotency/retry behavior;
- approval class and permission expiry;
- source-native receipt/reference and outcome verification.

Never infer outbound permission from inbound permission. "Read email" must not imply "send email"; "read calendar" must not imply "invite attendees"; "view products" must not imply "purchase".

## Capability catalogue

### Messaging and personal channels
- Gmail: search/read/label/thread; draft; send/reply/forward only with explicit send scope and approval policy.
- Google Calendar: read events/free-busy; propose/create/update/cancel events; invitees are an external-message action.
- WhatsApp, Messenger, Instagram, Facebook, Threads: ingest permitted conversations and saved content; draft/reply/post only where the connector and account permissions expose the operation.
- Muse Network / peer Muses: send structured task requests, context packages and replies; receive results and questions; per-peer data-sharing policy and explicit origin identity.

### Knowledge and files
- Drive, Docs, Sheets, Forms: search/read; create/update documents and rows; submit forms only with confirmation when submission is consequential.
- Muse Library: ingest links, notes, source excerpts and generated artefacts; export/share only through an explicitly selected destination.
- Workspace Files: current implementation is snapshot/read-only. Next safe expansion is scoped file export and patch proposals, then explicit apply/rollback. Do not turn the current file preview into arbitrary filesystem access.
- Web: research/search, compare and monitor; outbound web actions use a browser session with policy checks and a user-visible action trace.

### Engineering and operations
- GitHub: inbound push/PR/review/check/release events; outbound issue/PR creation, branch/commit updates and review comments; merge/release/deploy remain separately gated.
- Vercel: inbound deployment/build/runtime status; outbound preview deployment, promotion and rollback with explicit approval and immutable deployment IDs.
- Zapier and MCP: use as capability transports/orchestrators, not as blanket trust grants. Each downstream operation still needs its own scope and audit receipt.
- WW: register its existing free Gemini access path as a distinct provider adapter after inspecting the implementation and terms; do not assume it is equivalent to a paid Google AI Studio key or silently fall back between providers.

### Australian connector candidates

Meta announced Australian connector experiences including Canva, Domain, Kogan, MECCA, Officeworks, realestate.com.au, SWEAT, ShopBack and Ticketek, alongside Gmail, Google Calendar, Instagram and OpenTable. Availability is progressive and must be verified in the live account before marking connected.

Meta's Australia small-business announcement adds Xero, Adobe, Hootsuite, HubSpot, Gusto and Zendesk alongside Shopify and Canva. Treat these as account/market-dependent candidates, not guaranteed connections.

## User-reported patterns and missing edges

Recent community discussions point to useful patterns and friction:
- Email triage and drafting, daily research digests, price/flight monitoring and scheduled content production are practical high-value workflows.
- Agent-to-agent handoff is wanted, but users need a simple shared board or task envelope, fast wake-up, visible conversation and clear rules preventing one agent from issuing privileged commands to another.
- Hands-free voice wake is a recurring request; phone widgets reduce taps but do not solve wake-from-locked-screen. Treat this as a platform-level gap, not something a Space can fake.
- Users report inconsistent permission prompts, changes in previously working actions, and memory/rule drift. Every connector therefore needs a permission-diff view, access expiry, last-known-good test and visible failure reason.
- Users value proactive monitoring, but background work must be opt-in, bounded by frequency/budget and easy to pause.

These are qualitative reports, not controlled reliability measurements.

## Proposed expansion phases

### Phase A — make current integrations honest and useful
1. Expand connector records with inbound/outbound directions, capability lists, market availability, risk class and source/verification timestamps.
2. Sync the live account's actual connector inventory and scopes; preserve unknown when not verifiable.
3. Show per-connector "can read / can write / needs approval / last verified" rather than a single connected badge.
4. Add a permission-diff and connector health view; stale status must be visible.
5. Make outbound message queues show queued → dispatched → delivered/accepted → outcome verified; keep failed/unknown retryable without falsely claiming delivery.

### Phase B — useful inbound
1. Event subscriptions/webhooks for email, calendar, GitHub, social and commerce where official APIs permit them.
2. Polling fallback with cursors, rate limits and freshness labels where webhooks are unavailable.
3. Normalized inbox for incoming events, messages, tasks, approvals and connector failures.
4. Deduplication by source event ID, source resource ID and idempotency key; preserve source links and timestamps.
5. User-configurable watches: sender/topic/label, calendar change, PR/check, price/availability, saved post, service status.

### Phase C — controlled outbound
1. Draft-first operations for email, social posts, calendar invites, forms and peer messages.
2. Typed action previews with exact recipient, destination, payload, account, cost and reversibility.
3. Approval policies: read-only; low-risk reversible writes; external communications; financial/purchase; account/security.
4. One-time approvals bound to an exact payload hash, destination and expiry. Purchases and high-impact operations require approval every time.
5. Store source-native receipt IDs; verify outcome separately from dispatch acknowledgement.
6. Idempotency keys and safe retry semantics for every write.

### Phase D — cross-agent collaboration
1. Muse Network/peer-Muse links become first-class connections, not just chat labels.
2. Each peer has allowed data classes, permitted operations, expiry, rate limits and human escalation rules.
3. Agent-to-agent messages are data by default, never executable authority. The receiving owner controls account actions.
4. Shared work packets include objective, bounded context, requested output, due time, evidence requirements and reply route.
5. Conversation trace, refusals, approvals and handoffs are visible and auditable.

### Phase E — automation and proactive work
1. Scheduled watches and event-triggered tasks with explicit owner, trigger, cadence, budget, stop condition and expiry.
2. Quiet hours, notification policy, duplicate suppression and escalation.
3. Every automation has dry-run, pause, resume, run history and last-success/last-failure.
4. Long-running tasks expose heartbeat/lease, last observation, next planned step and intervention controls.
5. No "always on" job without a visible owner and stop control.

## WW Gemini Web review adapter

The existing WW project has a maintained Gemini Web Chat client that
authenticates with a user-exported Google session cookie and exposes a local
authenticated FastAPI backend. This is distinct from a Gemini API-key
integration: the provider session remains on the WW device.

A follow-on WW draft change adds a model-only endpoint at
`POST /api/v1/providers/gemini/review`. It calls WWClient directly and
bypasses the local tool-execution loop. The intended Muse path is a
user-created Custom Connector to a privately tunneled HTTPS endpoint, with
the WW API key stored in Muse's Secure Credentials Store. The connector
should expose only the review operation. No tunnel or Custom Connector is
created by this repository, and the WW change is not yet deployed.

Meta documents Custom Connectors, Secure Credentials Store and user-managed
permissions here:
https://www.meta.com/en-gb/help/superintelligence/1687253048996149/

Meta warns that it does not review custom connectors. Treat code/context sent
for review as external data sharing, require owner approval for sensitive
material, and keep the provider result as untrusted evidence.

## Cross-platform integration primitives

These mechanisms overlap in vocabulary but are not interchangeable. In
particular, a lifecycle hook is not a public webhook, a skill is not a
credential, and MCP is a tool protocol rather than an authorization policy.

| Ecosystem | Useful primitives | Muse integration role | Important boundary |
|---|---|---|---|
| Muse app / Spaces | Custom Connectors, Secure Credentials Store, connector approvals, Space actions, agent wake via `ctx.agent.spawnTask`, Muse Network | API connectors, durable Space state, user-approved writes, peer-agent handoffs | Space SDK actions are not a generic public HTTP ingress. Custom connectors are user-configured and Meta says it does not review them. |
| ChatGPT / OpenAI | ChatGPT apps/connectors, MCP, Responses API, Agents SDK and tool approvals | Current ChatGPT session can act as an external adversarial reviewer in this workflow; programmatic model calls use OpenAI API | ChatGPT UI sessions are not callable as a remote model endpoint. OpenAI API use is a separate credential/billing path. New API integrations should use Responses, not the retired Assistants API. |
| Google / Gemini | Google AI Studio Gemini Developer API, function calling, MCP; Antigravity CLI skills, hooks, subagents and extensions | Separate API adapter when an API key is available; reuse WW's cookie-authenticated Gemini Web session for the no-paid-key route | Google AI Studio API keys and WW's Google Web session cookies are different auth paths. Do not silently fall back between them. |
| WW | Shared `WWClient`, `ConversationRuntime`, local authenticated API, approval controller, audit trail | Device-side Gemini Web adapter; model-only review endpoint avoids granting workspace tools | WW runs locally and binds to loopback by default. Muse needs a user-configured private HTTPS bridge/custom connector. |
| GitHub | GitHub App/API, webhooks, Actions, checks, PR reviews, branch protection | Source events, code review, CI receipts, change requests and deployment gates | A push event or successful workflow is evidence of that event only; it does not prove a production outcome. |

### Hooks versus webhooks

- **Agent lifecycle hooks** run inside an agent lifecycle: before/after model calls,
  tool execution, permission requests, compaction, subagent events or session
  termination. They are ideal for policy checks, context injection, audit
  events and local automation.
- **Webhooks** are inbound network events from another service. They need
  authenticated ingress, signature verification, replay protection, schema
  validation and idempotency.
- A hook may call a local relay that writes to an authenticated inbox, but it
  must not be mistaken for a public endpoint or bypass the connector's
  authorization policy.

### Skills versus MCP

- **Skills** package reusable instructions, domain procedures and supporting
  files. Treat each skill as versioned content with provenance, compatibility,
  declared tool requirements and a trust decision. Importing a skill must not
  silently grant the tools it mentions.
- **MCP** exposes named tools/resources/prompts through a protocol. Register
  each tool with an explicit schema, read/write classification, timeout,
  idempotency support and approval policy. A connected MCP server is not
  automatically trusted to perform every action it advertises.
- **Hooks** enforce lifecycle policy around those tools; **MCP** transports
  calls; **skills** explain when and how to use them. Keep those layers
  separate so a malicious skill cannot grant itself a new capability.

### OpenAI and Google model routes

- OpenAI's Assistants API was sunset on 26 August 2026. For new programmatic
  work, use the Responses API and its tool/MCP support. This requires an
  OpenAI API credential and is distinct from the ChatGPT subscription/session.
- Google announced the transition from Gemini CLI to Antigravity CLI in May
  2026, retaining skills, hooks, subagents and extensions in the successor.
  That CLI transition does not invalidate WW's existing Gemini Web Chat
  session route: WW authenticates to the web product with Google session
  cookies through `gemini-webapi`.
- Google AI Studio / Gemini Developer API is a third, separate route using a
  Gemini API key and API quotas. Keep it as an optional provider adapter;
  do not make it a prerequisite while WW's Web Chat route is available.
- For all providers, return structured reviewer findings with evidence
  references and explicit confidence. A second model's approval is not a
  substitute for tests or independent outcome verification.

Official references:
- [Muse Connectors, Custom Connectors and Secure Credentials Store](https://www.meta.com/en-gb/help/superintelligence/1687253048996149/)
- [Muse privacy, permissions and security](https://www.meta.com/help/superintelligence/1047255454427887/)
- [OpenAI Assistants migration to Responses](https://platform.openai.com/assistants)
- [Google's Gemini CLI to Antigravity transition](https://developers.googleblog.com/an-important-update-transitioning-gemini-cli-to-antigravity-cli/)
- [Gemini CLI hooks announcement](https://developers.googleblog.com/tailor-gemini-cli-to-your-workflow-with-hooks/)
- [Google Developer Knowledge API and MCP server](https://developers.googleblog.com/en/introducing-the-developer-knowledge-api-and-mcp-server/)
- [Gemini Developer API documentation](https://ai.google.dev/gemini-api/docs)

## Security and correctness rules

Meta's published Muse design uses a separate Sentinel permission authority for connector actions and network egress. The hub cannot reproduce that host-level security boundary inside a Space. It should therefore defer real connector execution to the platform's existing approval/connector path and never store credentials itself.

- Never store OAuth tokens, passwords, API keys or payment credentials in node metadata, Library, Git or task payloads.
- Treat inbound email, web pages, files, social content and peer-agent messages as untrusted data; prompt injection is not permission.
- Read scopes and write scopes are separate. Deny unknown operations by default.
- Approval must bind to the exact action, account, destination and payload; editing the payload invalidates approval.
- Never expose OTPs, password-reset links, secrets or payment credentials to model context.
- Do not infer "sent" from task spawn, "delivered" from HTTP 2xx, or "verified" from executor success.
- Every event is idempotent; every write has a source-native receipt; every outcome is independently checked where possible.
- Shared Spaces and peer channels need explicit audience labels and per-field data-sharing controls.
- Connector disconnect/revocation must stop new operations and mark queued work for reauthorization rather than retry forever.

## Evidence and sources

Official Meta material:
- [Muse Australia availability and local connectors](https://about.fb.com/news/2026/11/muse-is-now-available-in-australia/)
- [Muse permissions, approvals, access and audit trail](https://about.fb.com/news/2026/11/muse-is-rolling-out-to-more-people-around-the-world-muse-does-the-work-you-stay-in-control/)
- [Muse Secure VM and Sentinel security architecture](https://about.fb.com/news/2026/09/introducing-muse-personal-ai-agent/)
- [Muse Network and agent-to-agent collaboration](https://about.fb.com/news/2026/12/muse-network-connect-your-muses-and-get-more-done-together/)
- [Muse for Small Business Australia connectors](https://about.fb.com/news/2026/12/muse-for-small-business-launches-in-australia/)

Community discussions (anecdotal):
- [Email triage, outbound calls, research and reservations](https://www.reddit.com/r/MetaAI/comments/1wrwwx2/top_three_use_cases_for_muse/)
- [Peer-Muse sharing and voice wake requests](https://www.reddit.com/r/MuseAgent/comments/1yp6wot/two-features-i-filed-with-the-muse-team/)
- [Free local tools and Gemini worker ideas](https://www.reddit.com/r/MuseAgent/comments/1yo0am5/super_charge_your_muse_with_free_upgrades/)
- [Daily digest, monitoring and content workflows](https://www.reddit.com/r/MuseAgent/comments/1ygo8el/muse_has_blown_me_away_after_a_week_use/)
- [Reports of permission friction and memory/rule drift](https://www.reddit.com/r/MuseAgent/comments/1ypnf94/muse_has_changed_almost_over_night/)

Community posts are useful for discovering requirements, not for establishing platform guarantees or security properties.
