# Pass 28 outcome: Task and workflow management

**Decision: BLOCKED.** The workflow control surface, typed state model and transition tests are implemented; durable scheduling and resumable execution are not.

## Delivered
- Workflow list/create UI with priority, dependency, schedule and revision fields.
- Explicit transition rules for draft, queued, running, blocked, unknown, completed, failed and cancelled.
- Tests verify allowed recovery from blocked/unknown and prohibit reopening completed work.
- API contract requires dependency-cycle checks, optimistic revisions, event history and reconcile-before-retry behavior.

## MWA commits
- Workflow model and tests: `1eecb4358baf8b85701393491a4830e0cd9da22c`, `40906a5cf12c893f02198577cf789253e8ed06ef`
- Workflow UI: `12719c44dc53f250f4b1be1608b1dd71babfb1cf`
- Styles: `5b729ab2ff682c2afa7992ef6b54c6cb73e4f70d`
- Contract: `68a5733455d0e88bcef3be6470b8d00ad54ccbae`

## Limits
No workflow database, scheduler, dependency graph service, worker, checkpoint store, durable event log or restart/reconciliation worker exists. Scheduling remains inert until a trusted scheduler is deployed.

## Exit
BLOCKED pending durable workflow persistence, dependency validation, scheduled execution, interruption/restart recovery and duplicate-dispatch tests.

## Integrated CI evidence

Final MWA revision `2ee8257840548e3ee98e2f1bc1632b20526e701f` passed [GitHub Actions run 52037969489](https://github.com/gemquota/mwa/actions/runs/52037969489): Bun dependency installation, all 15 unit tests across three files, TypeScript typecheck and Vite production build. This validates browser/client code and protocol rules only. It does not validate a deployed MWA API, Central/Muse/WW runtime, reciprocal authorization, durable delivery, dispatch or scheduling.
