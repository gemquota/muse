# Pass 47 — Performance, security and reliability

## Objective

Reduce avoidable retry amplification and malformed resilience state, tighten bounded metadata and prepare explicit production acceptance budgets.

## Scope

1. Cap exponential retry delay including jitter and bound configured attempts.
2. Validate circuit-breaker snapshots, counters, timestamps and cooldown arithmetic.
3. Bound dead-letter identifiers, replay keys, attempts and reason text.
4. Validate credential versions and replay key sizes.
5. Define mobile performance, load/soak, security review, failure-injection and storage-pressure acceptance evidence.

## Acceptance

- Unit tests cover retry caps, invalid state, overflow and metadata limits.
- Typecheck and production build pass.
- Real-device profiling, service load/soak, security review, queue/host failure injection and storage recovery are recorded separately.

## Exclusions

Source-level bounds do not establish measured latency, memory usage, production throughput, penetration resistance or operational recovery.
