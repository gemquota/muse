import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";

const migration = await Bun.file(
  "drizzle/0011_central_integration_outbox.sql",
).text();

function migratedDb() {
  const db = new Database(":memory:");
  db.exec(migration.replaceAll("--> statement-breakpoint", ""));
  return db;
}

describe("Central integration persistence migration", () => {
  test("creates link and outbox tables with expected indexes", () => {
    const db = migratedDb();
    const rows = db
      .query(
        "SELECT name FROM sqlite_master WHERE type IN ('table', 'index') AND name LIKE 'integration_%' ORDER BY name",
      )
      .all() as Array<{ name: string }>;
    const names = new Set(rows.map((row) => row.name));

    expect(names.has("integration_links")).toBe(true);
    expect(names.has("integration_links_unique_pair_idx")).toBe(true);
    expect(names.has("integration_outbox")).toBe(true);
    expect(names.has("integration_outbox_event_id_idx")).toBe(true);
    expect(names.has("integration_outbox_idempotency_idx")).toBe(true);
    const columns = db.query("PRAGMA table_info(integration_outbox)").all() as Array<{ name: string }>;
    const columnNames = new Set(columns.map((column) => column.name));
    expect(columnNames.has("max_attempts")).toBe(true);
    expect(columnNames.has("lease_token")).toBe(true);
    expect(columnNames.has("lease_expires_at")).toBe(true);
    db.close();
  });

  test("makes the same external resource link idempotent via a unique constraint", () => {
    const db = migratedDb();
    const insert = db.query(
      `INSERT INTO integration_links
        (local_system, local_type, local_id, external_system, external_type, external_id, relationship, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const values = [
      "muse", "work_item", "wake:task-1", "central", "work_item",
      "CENTRAL-W-1", "executes", Date.now(), Date.now(),
    ];
    insert.run(...values);
    expect(() => insert.run(...values)).toThrow();
    db.close();
  });

  test("rejects duplicate event IDs and idempotency keys", () => {
    const db = migratedDb();
    const insert = db.query(
      `INSERT INTO integration_outbox
        (event_id, event_type, aggregate_type, aggregate_id, idempotency_key, payload_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    const values = [
      "evt-1", "muse.work.created", "work_item", "wake:task-1",
      "muse:wake:task-1:created", "{}", Date.now(),
    ];
    insert.run(...values);
    expect(() => insert.run(...values)).toThrow();

    expect(() =>
      insert.run(
        "evt-2", "muse.work.created", "work_item", "wake:task-1",
        "muse:wake:task-1:created", "{}", Date.now(),
      ),
    ).toThrow();
    db.close();
  });

  test("rolls back the outbox row when its surrounding transaction fails", () => {
    const db = migratedDb();
    const writeThenFail = db.transaction(() => {
      db.query(
        `INSERT INTO integration_outbox
          (event_id, event_type, aggregate_type, aggregate_id, idempotency_key, payload_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        "evt-rollback", "muse.work.created", "work_item",
        "wake:task-rollback", "muse:wake:task-rollback:created", "{}", Date.now(),
      );
      throw new Error("simulate source write failure");
    });

    expect(() => writeThenFail()).toThrow("simulate source write failure");
    const row = db
      .query("SELECT event_id FROM integration_outbox WHERE event_id = ?")
      .get("evt-rollback");
    expect(row ?? null).toBeNull();
    db.close();
  });
});
