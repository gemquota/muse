# Pass 7: Workspace and Space management

- **Phase:** 2. MWA core application
- **Status:** In progress; browser client committed, backend acceptance blocked
- **Estimate:** One focused development cycle
- **Dependency:** Pass 6 identity contract; server implementation remains a prerequisite for end-to-end acceptance.

## Objective
Implement workspace/Space discovery, creation, opening, configuration, ownership and lifecycle.

## Implemented scope
- Workspace catalogue and active-workspace selection.
- Workspace creation and activation.
- Space catalogue with seven compatible content kinds.
- Space creation, details, pinning, archiving/restoration and folder assignment.
- Nested folder creation and hierarchical folder paths.
- Search, folder filter, archive filter, grid/list layouts and pinned-first ordering.
- Explicit MWA-owned versus remote Muse-hosted ownership.
- Remote launch gate requiring host availability, explicit authorization and an HTTPS launch URL.
- Credentialed API client and honest unavailable/error states.

## Required execution and acceptance
1. Inspect current implementation, tests and repository history before editing. **Complete.**
2. Reuse working code and contracts; record evidence before proposing rewrites. **Complete.**
3. Implement in the correct owning component/repository and update interface docs. **Client implementation committed.**
4. Add automated tests and reproducible acceptance steps. **CI typecheck/build; component and E2E tests remain absent.**
5. Record migrations, security implications, host limitations and unresolved dependencies. **Documented.**

## API contract
See [MWA workspace and Space API contract](https://github.com/gemquota/mwa/blob/main/docs/WORKSPACE-AND-SPACES.md). It defines the intended endpoints; no server implementation is claimed.

## Security constraints
- Server derives ownership, membership, role, host status and authorization.
- Every operation enforces workspace membership, granular permissions, tenant isolation and audit.
- Remote Muse host access requires independent delegated authorization.
- Remote launch links are accepted only as HTTPS and only when the server reports an available host and authorized identity.
- A successful request is not assumed until the server returns the updated record.

## Exit status
Use **PASS** only when persistence, authorization, remote-host behavior and end-to-end criteria have evidence. Current status is **BLOCKED** by missing backend, database and host adapter.
