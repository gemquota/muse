# MWA Target Architecture

## Product and repository ownership

| Component | Responsibility and authority |
|---|---|
| **MWA — `gemquota/mwa`** | Primary product. Browser counterpart to Muse Space, extended with integrations, orchestration, administration and cross-system observability. Owns the web UX and orchestration records. |
| **Muse Space — `gemquota/muse`** | Direct copy of the local Muse Space implementation and shared capability baseline. Remains independent; MWA-specific product extensions do not flow back into it by default. |
| **Muse native Android** | Authoritative for native app state, native agent runtime, Android permissions, notifications, intents, background work and device-only operations. |
| **WW — `gemquota/ww`** | Authoritative for local terminal/workspace, Gemini Web authenticated session, local tool approvals, Android RAB and its connected MCP tools. |
| **Central — `gemquota/central`** | Authoritative for Central's coordination/governance records, agent workspaces, decisions and knowledge. Current source describes file-backed coordination, not a deployed authenticated runtime API. |
| **External MCP/provider services** | Authoritative for their own accounts, records and provider-side operations. |

## Logical topology

```mermaid
flowchart TB
  USER[User]
  MWA[MWA browser product]
  API[MWA API and control plane]
  ADAPTERS[Authenticated adapter registry]
  SPACE[Muse Space shared implementation]
  MUSE[Muse native Android and agent]
  WW[WW local runtime and RAB]
  CENTRAL[Central coordination]
  MCP[External MCP and provider services]
  USER --> MWA
  MWA <--> API
  API <--> ADAPTERS
  ADAPTERS <--> SPACE
  ADAPTERS <--> MUSE
  ADAPTERS <--> WW
  ADAPTERS <--> CENTRAL
  ADAPTERS <--> MCP
```

## Browser/native boundary

Implement browser-native equivalents in MWA wherever possible: navigation, chat UI, folders, content catalogues, work management, evidence views, connector configuration and administration. Delegate native/device operations to the owning Muse or WW runtime. Browser code cannot grant itself Android, provider, local filesystem or cloud-host privileges.

## Identity and authorization

- Authenticate the human user at MWA; do not infer identity from a username, sender field or repository commit.
- Bind every remote request to an authenticated source principal and delegated actor.
- Authorize every operation at the owning system, not only at MWA's UI.
- Use least-privilege, short-lived, audience-bound scopes with revocation and rotation.
- Keep secrets in server/host credential stores, never browser storage or source control.
- Record actor, delegated-by, target, capability, scope, decision, correlation ID and idempotency key.
- A connected adapter is not blanket authorization for every operation.

## Capability and transport contract

Each adapter publishes a versioned capability manifest with stable capability IDs, input/output schemas, required scopes, supported lifecycle and evidence format. Requests use typed APIs or MCP where appropriate. Events use a versioned envelope containing source, actor, delegated-by, event ID, operation ID, correlation ID, idempotency key, schema version, timestamp and provenance.

Transport requirements: transactional outbox, durable inbox, at-least-once delivery, idempotent consumers, bounded retries, dead-letter handling, replay, reconciliation, echo prevention and permission-filtered retrieval. Source declarations and persisted events do not prove live transport.

## Data ownership and synchronization

Each system remains authoritative for its own records. MWA stores stable cross-system references, authorized projections, task orchestration state and evidence. Every projection records source, source ID, version/updated time and retrieval scope. Conflict resolution is explicit per data type; never overwrite authoritative source records silently. Preserve the seven Space content kinds and stable node/folder identity unless a versioned migration is approved.

## Execution and verification lifecycle

`PROPOSED → AUTHORIZED → DISPATCHED → ACKNOWLEDGED → RUNNING → OBSERVED → VERIFIED → COMPLETED`

Failure, blocked, expired, cancelled and unknown/timeout are distinct states. Timeout triggers reconciliation. Dispatch acknowledgement is not execution. Executor success is not completion. Observation cannot self-certify the action it observes. Independent verification must cite evidence from an observer/source separate from the executor's success assertion.

## Deployment boundaries

- Browser frontend may be statically hosted, but all secrets and privileged adapter calls remain server-side.
- MWA API/control plane owns sessions, policy evaluation, orchestration and event delivery.
- Muse Space runs within the Muse host environment; its private SDK is not a dependency of the ordinary MWA browser build.
- WW stays on-device/private; expose it through an authenticated private route/tunnel, not a public unauthenticated port.
- Central requires a separately deployed authenticated bridge before it can be treated as a runtime API.
- Provider adapters must use provider-authorized credentials and report provider-side outcomes.

## Architecture status

This is the documented target architecture. It is not evidence of deployed identity federation, transport, bridge services or reciprocal access. See [Pass 4 outcome](outcomes/pass-04.md) and [Pass 2 outcome](outcomes/pass-02.md).

## ADR-006: Host-qualified record identity

Entity IDs are scoped to their owning host and kind. Browser cache keys must include workspace, ownership domain, host identity and entity kind. A source-local ID is never assumed globally unique. Schema v3 implements this for the IndexedDB cache; server persistence must adopt the same identity model before cross-host projections are enabled.

## ADR-007: Conservative snapshot merge

Opaque provider revisions cannot be lexically ordered. Pending/local-only edits are preserved; divergent revisions become explicit conflicts; identity mismatch is rejected. No silent last-write-wins is permitted. Resolution belongs to the authoritative host or an explicit user/policy decision.
