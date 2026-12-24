# Acceptance and Evidence Standard

## Definition of done
A pass is complete only when its expected outcome is implemented and acceptance criteria are supported by reproducible evidence.

## Evidence by change type
- UI: supported viewport/browser, journey, accessibility, persistence and screenshots/recordings where useful.
- API/MCP: schema, authentication/authorization, request/response trace, error paths and idempotency.
- Agent workflow: correlated dispatch/acknowledgement/execution/observation/verification timeline.
- Integration: real cross-system round trip, not mock or static contract test alone.
- Data: migration, authorization, consistency and recovery tests.
- Deployment: build/deploy logs, health checks, smoke tests and rollback evidence.

## Verification rules
1. Dispatch, acknowledgement, execution, observation and verification are separate states.
2. Timeout is ambiguous and requires reconciliation.
3. An observation cannot self-certify the action it observes.
4. Agent claims are not independent evidence.
5. Cross-system calls carry origin, delegated identity, correlation/execution IDs and idempotency information.
6. Record exact commands, environment and results.
7. Never expose secrets in prompts, logs, docs or source control.

## Release gates
Critical Muse parity is Verified or has an accepted limitation and alternative; critical MWA journeys pass on supported Chrome mobile/desktop; reciprocal Muse/MWA/WW/Central operations pass; auth/revocation/audit pass; recovery/retry/dedup/migrations pass; monitoring, runbooks, backups and rollback are usable.
