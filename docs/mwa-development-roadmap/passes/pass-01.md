# Pass 1: Muse App capability audit

- **Phase:** 1. Product audit and foundations
- **Status:** **BLOCKED — partial audit completed**
- **Audited scope:** Current `gemquota/muse` Space source only
- **Outcome:** [Pass 1 outcome report](../outcomes/pass-01.md)

## Objective
Inventory every native screen, user journey, setting, agent interaction, tool, file/resource operation, lifecycle event and platform-specific capability. Record evidence from source, runtime behaviour and existing documentation.

## Actual result
The current repository was audited and its 16 sections, seven unified content kinds, server action families, persistence model, integration contracts and documented limitations were catalogued.

This repository identifies itself as a Muse workspace hub Space built with the Space SDK. It is not the native Android app source and must not be treated as a complete native Muse feature inventory. A separate MWA primary web-app repository was not identified in the connected GitHub search scoped to `gemquota`.

## Acceptance status
- [x] Current Space source inventory recorded.
- [x] Main UI sections and data kinds recorded.
- [x] Server action families and persistence entities recorded.
- [x] Integration boundaries and documented limitations recorded.
- [ ] Native Muse Android screens and capabilities inventoried.
- [ ] MWA primary product repository identified and its scope distinguished from MWA Space.
- [ ] Native-to-MWA capability catalogue has complete source evidence and acceptance criteria.

## Blockers
1. Native Muse App source or structured live audit access is required.
2. Identify the separate MWA web-app repository, or confirm that it has not yet been created.
3. Host runtime validation must be performed in the Muse Space environment; static source inspection is not a build pass.

## Exit decision
**Do not mark Pass 1 PASS.** The available Space source audit is useful and complete within its scope, but the pass objective explicitly requires the native Muse App inventory. Resume Pass 1 when native evidence and MWA repository identity are available.
