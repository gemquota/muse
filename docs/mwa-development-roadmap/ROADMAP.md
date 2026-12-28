# MWA Development Roadmap

**Baseline estimate: 42 planned passes + 6 contingency passes = 48 total.**

## Product definition
- **MWA is the primary product:** the complete browser counterpart to Muse App, reproducing or providing equivalent access to all Muse functionality and substantially extending it.
- **MWA Space** is the shared integration gateway/Space implementation. It exposes Muse capabilities to MWA, WW and Central and gives Muse users access to MWA. It is not a competing product or a duplicate MWA application.
- **Muse** is the native Android application and native agent environment.
- **WW** provides Gemini integration, local terminal, Android remote UI/RAB and additional MCP capabilities.
- **Central** is the multi-agent coordination hub, still under development.

## Phases
| Phase | Name | Passes | Focus |
|---:|---|---:|---|
| 1 | Product audit and foundations | 1–4 | Muse App capability audit, MWA repository and architecture audit, Feature parity specification, Shared architecture foundation |
| 2 | MWA core application | 5–10 | Application shell and navigation, Authentication and user management, Workspace and Space management, Settings and preferences, Shared data and persistence, Responsive browser experience |
| 3 | Muse functionality parity | 11–18 | Muse Space functionality, Native agent functionality, Conversation management, Knowledge and memory interfaces, Files and resources, Tools and extensions, Native settings and auxiliary features, Feature parity verification |
| 4 | MWA Space and reciprocal access | 19–24 | MWA Space integration architecture, Muse-to-MWA access, MWA-to-Muse access, WW-to-Muse integration, Central-to-Muse integration, Reciprocal access verification |
| 5 | Agent orchestration and collaboration | 25–30 | Agent registry, Agent communication, Delegation engine, Task and workflow management, Execution observability, Multi-agent coordination |
| 6 | WW, Gemini and Central production integration | 31–35 | WW full-capability integration, Gemini integration, Central integration, Bidirectional events and synchronization, Integration resilience |
| 7 | Major MWA extensions | 36–40 | MCP ecosystem management, Automation and scheduling, Advanced project management, Unified knowledge environment, Advanced administration |
| 8 | Production hardening and release | 41–42 | Full-system validation, Production release |
| Reserve | Contingency | 43–48 | Parity gaps, architecture corrections, browser/native compatibility, integration failures, hardening and final acceptance. |

## Pass method
Each pass is a focused cycle: inspect existing implementation, implement, integrate, test, repair regressions, document evidence and commit. Completion requires acceptance evidence. A generated patch, mock call or unsupported agent success claim is not enough.

## Principles
1. MWA is the product; Muse App feature parity is the baseline, not the ceiling.
2. MWA Space is an integration gateway, not a second application.
3. Preserve Muse as a first-class native client and agent host.
4. Provide broad reciprocal access to capabilities exposed by each connected system, subject to actual host/user-granted permissions.
5. Delegate Android-only operations to Muse/WW; browsers cannot grant themselves native privileges.
6. Preserve agent identity, delegated authority, audit, revocation, idempotency and independent outcome verification.
7. Reuse working code and existing contracts; do not rewrite without evidence.

## Estimate caveat
Passes are work increments, not equal-duration units or a calendar commitment. The initial audit may expose additional capabilities or repository dependencies requiring re-estimation.


## Final contingency execution update (passes 43–48)

All six contingency passes now have source/documentation outcomes in the execution ledger. Passes 43–44 added selected browser-local Space content parity and schema-v3 identity/migration safeguards. Pass 45 added capability-based browser runtime checks. Pass 46 hardened host/event, retry/circuit and MCP invocation policy contracts. Pass 47 bounded retry/circuit/dead-letter state. Pass 48 made required release gates evidence-bound, including performance, reliability and accessibility.

The final integrated MWA validation for passes 47–48 is [GitHub Actions run 52235737542](https://github.com/gemquota/mwa/actions/runs/52235737542): 83 tests across 15 files, 158 assertions, TypeScript typecheck and Vite production build at revision `60d7482d7bc34f63bcbc7ecb253176b51e9b1fc9`.

**Programme status:** 48/48 passes have source/documentation outcomes. This is not a production release. Native Muse audit, live WW/Central/MCP services, backend persistence and migrations, real browser/device acceptance, security review, load/soak testing, accessibility, backup/restore and rollback rehearsal remain blocked until independently evidenced.
