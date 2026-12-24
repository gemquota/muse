export type ConnectorExecutionOutcome = "succeeded" | "failed" | "unknown" | "retry";
export type ConnectorExecutionStatus = "verification_pending" | "failed" | "approved" | "outcome_unknown";

export function assertConnectorApprovalBinding(args: {
  storedPayloadHash: string;
  actualPayloadHash: string;
  storedApprovalDigest: string;
  actualApprovalDigest: string;
  submittedApprovalDigest: string;
  status: string;
  approvedDigest: string | null;
}): void {
  if (
    args.storedPayloadHash !== args.actualPayloadHash ||
    args.storedApprovalDigest !== args.actualApprovalDigest ||
    args.submittedApprovalDigest !== args.actualApprovalDigest ||
    (args.status === "approved" && args.approvedDigest !== args.actualApprovalDigest)
  ) {
    throw new Error("Payload changed or approval digest does not match; refusing approval.");
  }
}

export function assertConnectorLease(args: {
  status: string;
  storedLeaseToken: string | null;
  storedLeaseExpiresAtMs: number | null;
  submittedLeaseToken: string;
  nowMs: number;
}): void {
  if (
    args.status !== "processing" ||
    args.storedLeaseToken !== args.submittedLeaseToken ||
    args.storedLeaseExpiresAtMs === null ||
    args.storedLeaseExpiresAtMs <= args.nowMs
  ) {
    throw new Error("Operation lease is missing, expired or superseded.");
  }
}

export function resolveConnectorExecutionOutcome(
  outcome: ConnectorExecutionOutcome,
  attempts: number,
  maxAttempts: number,
  nowMs: number,
): { status: ConnectorExecutionStatus; nextAttemptAtMs: number | null; retryExhausted: boolean } {
  const retryExhausted = outcome === "retry" && attempts >= maxAttempts;
  const status: ConnectorExecutionStatus =
    outcome === "succeeded" ? "verification_pending" :
    outcome === "failed" || retryExhausted ? "failed" :
    outcome === "retry" ? "approved" : "outcome_unknown";
  const retryDelayMs = Math.min(60 * 60 * 1000, 1000 * 2 ** Math.min(attempts, 12));
  return {
    status,
    nextAttemptAtMs: outcome === "retry" && !retryExhausted ? nowMs + retryDelayMs : null,
    retryExhausted,
  };
}

export function assertIndependentConnectorVerification(args: {
  executorIdentity: string | null;
  dispatchedAtMs: number | null;
  observedAtMs: number;
  nowMs: number;
}): void {
  if (args.executorIdentity === "owner") {
    throw new Error("The owner cannot independently verify an operation executed under the owner identity.");
  }
  if (
    args.dispatchedAtMs === null ||
    args.observedAtMs < args.dispatchedAtMs ||
    args.observedAtMs > args.nowMs
  ) {
    throw new Error("Verification observation must be after dispatch and not in the future.");
  }
}
