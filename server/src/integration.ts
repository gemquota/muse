export interface OutboxEventIdentity {
  eventType: string;
  schemaVersion: string;
  aggregateType: string;
  aggregateId: string;
  correlationId: string;
  payloadJson: string;
}

export function assertOutboxIdempotencyMatch(
  existing: OutboxEventIdentity,
  expected: OutboxEventIdentity,
): void {
  if (
    existing.eventType !== expected.eventType ||
    existing.schemaVersion !== expected.schemaVersion ||
    existing.aggregateType !== expected.aggregateType ||
    existing.aggregateId !== expected.aggregateId ||
    existing.correlationId !== expected.correlationId ||
    existing.payloadJson !== expected.payloadJson
  ) {
    throw new Error(
      "Outbox idempotency key was reused with different event contents; refusing silent overwrite.",
    );
  }
}
