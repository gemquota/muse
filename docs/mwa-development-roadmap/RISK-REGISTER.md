# MWA Programme Risk Register

| ID | Risk | Impact | Mitigation/detection | Phase | Status |
|---|---|---|---|---|---|
| R1 | Muse features undocumented or mischaracterized | Incomplete parity | Shared Space source audited; browser-native content parity expanded; native Android audit still unavailable | 1, 43 | Partially mitigated |
| R2 | MWA/Muse implementations diverge | Duplicate maintenance | Canonical schema v3 and host-qualified identity added; server/host contract adoption remains | 1–4, 44 | Partially mitigated |
| R3 | Browser lacks native Android privileges | Broken workflows/security shortcuts | Delegate to Muse/WW runtime | 3–4 | Open |
| R4 | Integrations documented but not live | False connectivity claims | Real round-trip tests | 4–6 | Open |
| R5 | Credentials leak through prompts/logs/repos | Compromise | Secure stores, scoped tokens, rotation, scanning | All | Open |
| R6 | Retry/replay duplicates destructive actions | Data/device damage | Idempotency, replay defense, audit | 4–6 | Open |
| R7 | Timeout misclassified as failure | Lost/duplicated work | Explicit ambiguous state and reconciliation | 5–6 | Open |
| R8 | Event loss/reordering | Inconsistent state | Durable queues, sequence/version and reconciliation | 5–6 | Open |
| R9 | Scope expands without re-estimation | Schedule/quality erosion | Pass gates, change log, contingency | All | Open |
| R10 | Host privileges vary by deployment | Production mismatch | Runtime capability checks and deployment tests | 2–8 | Open |
| R11 | Data ownership/migration unclear | Corruption/duplicate sources | Owner/host-qualified cache identity and non-destructive IndexedDB migration implemented; backend migrations and restore tests remain | 1–2, 44 | Partially mitigated |
| R12 | Mobile browser performance/accessibility regressions | Poor usability | Device/browser matrix and budgets | 2–8 | Open |
