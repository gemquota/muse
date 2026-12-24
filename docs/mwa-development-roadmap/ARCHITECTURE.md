# MWA Target Architecture

## Ownership
| Component | Responsibility |
|---|---|
| MWA | Primary product: web port of Muse Space, extended with full integrations, orchestration, administration and capabilities beyond the Space baseline. |
| Muse Space (repository: `gemquota/muse`) | Canonical/local Space implementation and source baseline. The `gemquota/muse` repository remains a direct copy of the Muse Space local repository; it is not the primary MWA product. |
| Muse | Native Android application, native agent and Android-specific execution; hosts/uses the Muse Space implementation. |
| WW | Gemini web-session integration, local terminal, Android remote UI/RAB and connected MCP tools. |
| Central | Multi-agent coordination and cross-agent work management. |

## Logical topology

```mermaid
flowchart TB
 MWA[MWA: primary product]
 SPACE[Muse Space: shared implementation]
 MUSE[Muse: native Android + agent]
 WW[WW: Gemini, terminal, Android/RAB, MCP]
 CENTRAL[Central: multi-agent coordination]
 MCP[Additional MCP servers / services]
 MWA <--> SPACE
 SPACE <--> MUSE
 SPACE <--> WW
 SPACE <--> CENTRAL
 MWA <--> WW
 MWA <--> CENTRAL
 MWA <--> MCP
```

## Interface contract
Versioned capability manifests; stable IDs and input/output schemas; authenticated APIs and MCP-compatible interfaces where useful; event subscriptions; delivery receipts, retry, deduplication and reconciliation; agent origin/delegation/correlation/idempotency/execution IDs; append-only evidence; independent verification; secure credential stores.

## Reciprocal access
Target broad access to all capabilities each system exposes and the host/user authorizes. Do not impose arbitrary narrow integration allowlists. Equally, application code cannot grant Android, browser, cloud-host or provider privileges the runtime has not granted.

## Browser/native boundary
Implement browser-native equivalents wherever possible. Delegate Android-only operations through Muse or WW. MWA displays delegated progress and evidence rather than pretending browser code has native privileges.

## Data ownership
Each system remains authoritative for its domain. MWA owns cross-system orchestration and references, not uncontrolled duplicate source records. Use stable IDs, provenance, versioning and reconciliation.

## Execution lifecycle
Dispatch → acknowledgement → execution → observation → verification → completion. Timeouts require reconciliation. Observations cannot self-certify the action they observe.
