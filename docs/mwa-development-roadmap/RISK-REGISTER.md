# MWA Programme Risk Register

| ID | Risk | Impact | Mitigation/detection | Phase | Status |
|---|---|---|---|---|---|
| R1 | Muse features undocumented or mischaracterized | Incomplete parity | Evidence-based audit and traceability | 1 | Open |
| R2 | MWA/Muse implementations diverge | Duplicate maintenance | Shared contracts and parity tests | 1–4 | Open |
| R3 | Browser lacks native Android privileges | Broken workflows/security shortcuts | Delegate to Muse/WW runtime | 3–4 | Open |
| R4 | Integrations documented but not live | False connectivity claims | Real round-trip tests | 4–6 | Open |
| R5 | Credentials leak through prompts/logs/repos | Compromise | Secure stores, scoped tokens, rotation, scanning | All | Open |
| R6 | Retry/replay duplicates destructive actions | Data/device damage | Idempotency, replay defense, audit | 4–6 | Open |
| R7 | Timeout misclassified as failure | Lost/duplicated work | Explicit ambiguous state and reconciliation | 5–6 | Open |
| R8 | Event loss/reordering | Inconsistent state | Durable queues, sequence/version and reconciliation | 5–6 | Open |
| R9 | Scope expands without re-estimation | Schedule/quality erosion | Pass gates, change log, contingency | All | Open |
| R10 | Host privileges vary by deployment | Production mismatch | Runtime capability checks and deployment tests | 2–8 | Open |
| R11 | Data ownership/migration unclear | Corruption/duplicate sources | Ownership map, migrations and backups | 1–2 | Open |
| R12 | Mobile browser performance/accessibility regressions | Poor usability | Device/browser matrix and budgets | 2–8 | Open |
