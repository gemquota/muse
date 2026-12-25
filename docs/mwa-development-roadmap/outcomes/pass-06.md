# Pass 6 outcome: Authentication and user management

**Status: BLOCKED — client contract and administration surface implemented; server identity, persistence and end-to-end security remain unimplemented.**  
**Date:** 2026-12-25  
**Target:** `gemquota/mwa`

## Implemented in MWA

- Typed user, role, workspace membership, session and admin-user models.
- Credentialed API client using HttpOnly-cookie-compatible `credentials: include` requests.
- Live session-status component that distinguishes loading, unavailable, unconfigured, unauthenticated and authenticated states.
- Workspace member administration view with server-backed member loading.
- Invitation form that calls the API and remains disabled until membership data is successfully loaded.
- Explicit error/unauthorized states; no hardcoded users, fake roles or client-side authorization.
- Authentication and identity contract covering session lifecycle, role/permission model, invitation semantics, CSRF, CORS, cookies, audit and remote-system delegation.
- `.env.example` documenting the optional API origin without exposing secrets.

## MWA commits

- `f0545b750bccf57e52404babcc993fd3a938dab3` — identity/session/user type contracts.
- `1647413d1df5c9e3a90d5221fb9a8b6eb1d0241f` — credentialed auth/admin API client.
- `1e299282d6f56163a66f6a44a6c147401d67b5d0` — session status and auth states.
- `df7495601fca8da5a3a1e52419bf7e8d8842c5f9` — user management and invitation UI.
- `8276e8614543f930a1740073d2982d0c770b01f3` — wire auth status and user administration into shell.
- `f7a45f0e0a8bee085c65c39a78d41231c9a530ef` — identity/admin styling.
- `444b84c12210b76001edc4d84cb489b85dbc134f` — authentication and identity contract.
- `b48fc5670e433e8c69d4673ec0bc90379631cca7` — safe environment example.

## Deliberately not implemented

The repository still has no API server, database, identity provider, session issuer, mail delivery provider or deployed secret configuration. Therefore:
- No real sign-in, sign-out, session renewal or revocation is available.
- No user, workspace, membership or invitation records are persisted.
- No admin API enforces roles or permissions yet.
- No remote Muse/WW/Central authorization is granted by MWA login.
- The UI must show API unavailable/unconfigured rather than inventing a local identity.

Better Auth with PostgreSQL is documented as the leading self-hosted option, but provider and database selection are deferred until the actual API deployment target is confirmed. The browser must not contain auth secrets or make authorization decisions.

## Validation

No package dependencies changed in this pass. GitHub Actions did run dependency installation and TypeScript validation. The first auth-client check failed because the Vite `ImportMeta.env` type declaration was missing (`src/auth/client.ts(3,30)`). Added `src/vite-env.d.ts` at MWA commit `dac2f4cf2c43235f6c96deaf8108e76a61772201`. The rerun then passed both TypeScript validation and the production build. A subsequent text-only UI correction was committed as `9ad5a31fafae20e520ca1e36ee8c9dcf298d2814`; its own CI run was queued at report time. No browser, API integration or security test is claimed. GitHub Actions still has no observed successful CI run for the shell. Source commits are not runtime acceptance evidence.

## Required to unblock

1. Select and provision the MWA API deployment and PostgreSQL database.
2. Confirm identity provider choice and callback domains.
3. Implement server-side auth/session endpoints and reviewed schema migrations.
4. Implement workspace, membership, invitation and audit APIs with permission checks.
5. Add CSRF, CORS, rate limits, cookie/session rotation, revocation and admin MFA/passkeys.
6. Run sign-up/login/logout, expiry/revocation, tenant-isolation and forbidden-operation tests.
7. Verify remote-system delegation independently from MWA authentication.

**Decision:** Pass 6 remains Blocked. The client surface and security contract are ready for backend implementation, but no authenticated user can currently access MWA.


## CI follow-up

- Failed run: [51786225510](https://github.com/gemquota/mwa/actions/runs/51786225510). Dependency installation succeeded; TypeScript failed only at the missing Vite client environment type.
- Fix: `src/vite-env.d.ts`, commit `dac2f4cf2c43235f6c96deaf8108e76a61772201`.
- Verification run: [51786325120](https://github.com/gemquota/mwa/actions/runs/51786325120) completed successfully. Dependency installation, typecheck and production build all passed.
- Follow-up UI wording correction: `9ad5a31fafae20e520ca1e36ee8c9dcf298d2814`; CI run [51786401438](https://github.com/gemquota/mwa/actions/runs/51786401438) was queued at report time.
