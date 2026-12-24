# Pass 5: Application shell and navigation

- **Phase:** 2. MWA core application
- **Status:** BLOCKED — shell source committed; build and browser/device acceptance remain unverified.
- **Date:** 2026-12-25

## Objective
Implement the initial responsive MWA shell, navigation groups, global header and honest loading/empty/disconnected states.

## Delivered
- React 19 + TypeScript + Vite scaffold in the previously empty `gemquota/mwa` repository.
- Desktop collapsible sidebar and mobile slide-in navigation.
- Workspace, Manage, Operate and System navigation groups.
- Original Space sections plus MWA extension sections.
- Overview dashboard and explicit disconnected/zero-state messaging.
- Responsive dark styles and placeholder pages clearly labelled as not implemented.

## Evidence
- [Outcome](../outcomes/pass-05.md)
- [MWA source repository](https://github.com/gemquota/mwa)
- [Shell implementation notes](https://github.com/gemquota/mwa/blob/main/docs/MWA-SHELL-IMPLEMENTATION.md)

## Acceptance still outstanding
- `bun install`, `bun run typecheck`, `bun run build`.
- Browser render and navigation checks.
- Keyboard and screen-reader review; implement actual search/command actions.
- Route-addressable navigation and state persistence.
- Real Android browser viewport acceptance.

Do not mark this pass PASS until these checks have been run and failures repaired.