# Pass 30: Multi-agent coordination

- **Phase:** 5. Agent orchestration and collaboration
- **Status:** Blocked — client DAG planner and parallel wave calculation implemented; real multi-agent dispatch and conflict resolution unavailable.
- **Estimate:** One focused development cycle
- **Dependency:** Previous pass and its accepted outputs, unless dependency review documents safe parallel work.

## Objective
Implement planning, decomposition, agent selection, parallel work, barriers, conflict handling and synthesis.

## Expected outcome
Multiple agents collaborate on real projects with visible ownership, dependencies and verified aggregate results.

## Required execution
1. Inspect current implementation, tests and repository history before editing.
2. Reuse working code and contracts; record evidence before proposing rewrites.
3. Implement in the correct owning component/repository and update interface docs.
4. Add automated tests and reproducible acceptance steps.
5. Record migrations, security implications, host limitations and unresolved dependencies.

## Acceptance checklist
- [ ] Objective implemented in the correct component.
- [ ] Relevant automated tests pass.
- [ ] End-to-end test passes where a runtime boundary is crossed.
- [ ] Identity, permissions, provenance and audit are preserved.
- [ ] Documentation and capability/status inventories updated.
- [ ] Commit SHA(s), test commands and outcome evidence recorded in the ledger.
- [ ] No unresolved critical regression remains.

## Evidence to record
Repositories and changed paths; commit SHA(s); exact test commands/environment/results; API traces, logs, screenshots or artifacts as applicable; known gaps and follow-up decisions.

## Exit status
Use **PASS** only when acceptance criteria are supported by evidence. Use **BLOCKED** for missing external access/dependencies and **FAIL** when attempted work does not meet criteria. A timeout is ambiguous, not automatically a failure.


Outcome: [Pass 30 report](../outcomes/pass-30.md).
