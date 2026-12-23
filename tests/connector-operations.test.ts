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
