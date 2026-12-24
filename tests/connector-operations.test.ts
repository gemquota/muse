import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";

const migration = await Bun.file("drizzle/0013_connector_operations.sql").text();

describe("connector operation intent migration", () => {
  test("creates an immutable approval and execution ledger", () => {
    const db = new Database(":memory:");
    db.exec(migration.replaceAll("--> statement-breakpoint", ""));
    const columns = db.query("PRAGMA table_info(connector_operations)").all() as Array<{ name: string }>;
    const names = new Set(columns.map((column) => column.name));
    for (const name of ["operation_key", "connector_key", "operation", "account_ref", "destination", "permission_scope", "payload_json", "payload_sha256", "approval_digest", "approved_digest", "approved_at", "next_attempt_at", "lease_token", "lease_expires_at", "receipt_json", "outcome_evidence", "verifier_identity", "verified_at", "expires_at"]) expect(names.has(name)).toBe(true);
    const insert = db.query("INSERT INTO connector_operations (operation_key, connector_key, operation, risk, permission_scope, payload_json, payload_sha256, approval_digest, expires_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
    const values = ["op-1", "gmail", "send_email", "high", "gmail.send", "{}", "abc", "digest", Date.now() + 1000, Date.now(), Date.now()];
    insert.run(...values);
    expect(() => insert.run(...values)).toThrow();
    db.close();
  });
});

import { assertGeminiReviewCallbackReplay, assertGeminiReviewCallbackToken } from "../server/src/gemini-review";
import {
  assertConnectorApprovalBinding,
  assertConnectorLease,
  assertIndependentConnectorVerification,
  resolveConnectorExecutionOutcome,
} from "../server/src/connector-operations";

describe("connector operation lifecycle guards", () => {
  test("approval requires exact payload and full envelope digest", () => {
    const valid = {
      storedPayloadHash: "payload-hash",
      actualPayloadHash: "payload-hash",
      storedApprovalDigest: "approval-digest",
      actualApprovalDigest: "approval-digest",
      submittedApprovalDigest: "approval-digest",
      status: "prepared",
      approvedDigest: null,
    };
    expect(() => assertConnectorApprovalBinding(valid)).not.toThrow();
    expect(() => assertConnectorApprovalBinding({ ...valid, submittedApprovalDigest: "wrong" })).toThrow(/digest/);
    expect(() => assertConnectorApprovalBinding({ ...valid, actualPayloadHash: "tampered" })).toThrow(/digest/);
    expect(() => assertConnectorApprovalBinding({
      ...valid, status: "approved", approvedDigest: "old-digest",
    })).toThrow(/digest/);
  });

  test("execution lease requires processing state, exact token and unexpired lease", () => {
    const valid = {
      status: "processing",
      storedLeaseToken: "lease-1",
      storedLeaseExpiresAtMs: 20_000,
      submittedLeaseToken: "lease-1",
      nowMs: 10_000,
    };
    expect(() => assertConnectorLease(valid)).not.toThrow();
    expect(() => assertConnectorLease({ ...valid, submittedLeaseToken: "stale" })).toThrow(/lease/);
    expect(() => assertConnectorLease({ ...valid, storedLeaseExpiresAtMs: 10_000 })).toThrow(/lease/);
    expect(() => assertConnectorLease({ ...valid, status: "approved" })).toThrow(/lease/);
  });

  test("provider success remains pending independent verification", () => {
    expect(resolveConnectorExecutionOutcome("succeeded", 1, 8, 10_000)).toEqual({
      status: "verification_pending", nextAttemptAtMs: null, retryExhausted: false,
    });
    expect(resolveConnectorExecutionOutcome("unknown", 1, 8, 10_000).status).toBe("outcome_unknown");
    expect(resolveConnectorExecutionOutcome("failed", 1, 8, 10_000).status).toBe("failed");
  });

  test("retries are bounded and use backoff", () => {
    expect(resolveConnectorExecutionOutcome("retry", 1, 8, 10_000)).toEqual({
      status: "approved", nextAttemptAtMs: 12_000, retryExhausted: false,
    });
    expect(resolveConnectorExecutionOutcome("retry", 8, 8, 10_000)).toEqual({
      status: "failed", nextAttemptAtMs: null, retryExhausted: true,
    });
  });

  test("owner-executed work cannot be independently verified", () => {
    const valid = {
      executorIdentity: "muse:agent-1",
      dispatchedAtMs: 10_000,
      observedAtMs: 11_000,
      nowMs: 12_000,
    };
    expect(() => assertIndependentConnectorVerification(valid)).not.toThrow();
    expect(() => assertIndependentConnectorVerification({ ...valid, executorIdentity: "owner" })).toThrow(/independently/);
    expect(() => assertIndependentConnectorVerification({ ...valid, observedAtMs: 9_000 })).toThrow(/after dispatch/);
    expect(() => assertIndependentConnectorVerification({ ...valid, observedAtMs: 13_000 })).toThrow(/future/);
  });
});

describe("WW Gemini review callback authentication", () => {
  test("accepts only the hash of the review-specific callback token", () => {
    expect(() => assertGeminiReviewCallbackToken("sha256-token", "sha256-token")).not.toThrow();
    expect(() => assertGeminiReviewCallbackToken("sha256-token", "other-token")).toThrow(/invalid/);
    expect(() => assertGeminiReviewCallbackToken("", "sha256-token")).toThrow(/invalid/);
  });
});


describe("WW Gemini review callback replay handling", () => {
  const completed = {
    status: "completed" as const,
    responseSha256: "response-hash",
    providerEvidence: "WW session gemini-chat-1",
    conversationId: "gemini-chat-1",
  };

  test("accepts an identical callback replay", () => {
    expect(() => assertGeminiReviewCallbackReplay(completed, { ...completed })).not.toThrow();
    expect(() => assertGeminiReviewCallbackReplay(completed, {
      ...completed, conversationId: null,
    })).not.toThrow();
  });

  test("rejects a conflicting outcome, response, evidence or conversation", () => {
    expect(() => assertGeminiReviewCallbackReplay(completed, {
      ...completed, status: "failed",
    })).toThrow(/different outcome/);
    expect(() => assertGeminiReviewCallbackReplay(completed, {
      ...completed, responseSha256: "other-response",
    })).toThrow(/different outcome/);
    expect(() => assertGeminiReviewCallbackReplay(completed, {
      ...completed, providerEvidence: "other session",
    })).toThrow(/different outcome/);
    expect(() => assertGeminiReviewCallbackReplay(completed, {
      ...completed, conversationId: "other-chat",
    })).toThrow(/different outcome/);
  });
});
