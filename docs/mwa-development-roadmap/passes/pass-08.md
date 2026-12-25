# Pass 8: Settings and preferences

- **Phase:** 2. MWA core application
- **Status:** Implemented in browser client; account-service acceptance blocked
- **Estimate:** One focused development cycle
- **Dependency:** Pass 6 identity contract and Pass 7 workspace scope model.

## Objective
Reproduce Muse settings and add MWA preferences for layout, accessibility, notifications and agents.

## Implemented scope
- First-class Settings navigation and responsive settings surface.
- Device-scoped theme (dark/light/system), density and reduced-motion preferences.
- Device preferences persist in browser storage and apply immediately; they do not claim cross-device synchronization.
- Account-scoped email/in-app notification preferences.
- Account-scoped default agent approval requirement.
- Credentialed account preference API contract.
- Account save is disabled until the current values are successfully loaded, preventing a failed read from overwriting server state with defaults.
- Explicit API error and save feedback states.

## Required execution
1. Inspect current implementation, tests and repository history before editing. **Complete.**
2. Reuse working code and contracts; record evidence before proposing rewrites. **Complete.**
3. Implement in the correct owning component/repository and update interface docs. **Client implementation committed.**
4. Add automated tests and reproducible acceptance steps. **CI typecheck and production build passed; component/E2E tests unavailable.**
5. Record migrations, security implications, host limitations and unresolved dependencies. **Documented.**

## API contract
See [MWA settings and preferences contract](https://github.com/gemquota/mwa/blob/main/docs/SETTINGS-AND-PREFERENCES.md):
- `GET /api/v1/users/me/preferences`
- `PATCH /api/v1/users/me/preferences`

## Security and scope constraints
- Device appearance/accessibility settings are browser-local and are not represented as account settings.
- Account preference identity is derived from the authenticated session.
- Server validates fields, prevents cross-user access, applies CSRF protections and audits agent safeguard changes.
- The agent approval preference is a workflow default, not an authorization grant or substitute for target-system policy.
- No notification delivery or agent enforcement is claimed without backend evidence.

## Exit status
Use **PASS** only when account persistence, cross-device behavior, notification delivery and agent safeguard enforcement have evidence. Current status is **BLOCKED** by missing backend/API and runtime acceptance.
