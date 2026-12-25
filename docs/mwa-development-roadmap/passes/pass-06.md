# Pass 6: Authentication and user management

- **Phase:** 2. MWA core application
- **Status:** BLOCKED — client integration surface and identity contract committed; server auth/database not provisioned.
- **Date:** 2026-12-25

## Objective
Implement sign-in/session integration, identity profiles, workspace membership, roles and permission-aware administration without trusting browser state.

## Delivered
- Typed session, user, membership, role and admin-user contracts.
- Credentialed session/admin API client.
- Live auth status UI with unavailable, unconfigured and authenticated states.
- Workspace member list and invitation form backed by API contracts.
- Security contract for identity linking, session/cookie lifecycle, CSRF, CORS, tenant isolation, role/permission enforcement, audit and remote delegation.
- No fake users or client-side role grants.

## Evidence
- [Pass 6 outcome](../outcomes/pass-06.md)
- [Authentication and identity contract](https://github.com/gemquota/mwa/blob/main/docs/AUTH-AND-IDENTITY.md)
- MWA commits listed in the outcome report.

## Blockers
- No API server, database, identity provider, mail provider or deployed secrets.
- No actual session/login/logout/revocation or administrative API implementation.
- No typecheck, build, browser or security tests run.

## Exit criteria
Do not mark PASS until server authentication, workspace membership and administrative authorization are implemented and end-to-end security tests pass.