import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { assertOutboxIdempotencyMatch } from "../server/src/integration";

const migration = await Bun.file(
  "drizzle/0011_central_integration_outbox.sql",
).text();
const inboxMigration = await Bun.file("drizzle/0012_integration_inbox.sql").text();

function migratedDb() {
  const db = new Database(":memory:");
  db.exec(migration.replaceAll("--> statement-breakpoint", ""));
  db.exec(inboxMigration.replaceAll("--> statement-breakpoint", ""));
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


  test("creates a deduplicated inbound inbox with processing leases", () => {
    const db = migratedDb();
    const columns = db.query("PRAGMA table_info(integration_inbox)").all() as Array<{ name: string }>;
    const names = new Set(columns.map((column) => column.name));
    expect(names.has("source")).toBe(true);
    expect(names.has("provider_event_id")).toBe(true);
    expect(names.has("lease_token")).toBe(true);
    expect(names.has("lease_expires_at")).toBe(true);
    expect(names.has("attempts")).toBe(true);
    expect(names.has("max_attempts")).toBe(true);
    expect(names.has("next_attempt_at")).toBe(true);
    const indexes = db.query("SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'integration_inbox_%'").all() as Array<{ name: string }>;
    const indexNames = new Set(indexes.map((row) => row.name));
    expect(indexNames.has("integration_inbox_source_event_idx")).toBe(true);
    expect(indexNames.has("integration_inbox_state_received_idx")).toBe(true);
    const insert = db.query("INSERT INTO integration_inbox (source, provider_event_id, event_type, payload_json, received_at) VALUES (?, ?, ?, ?, ?)");
    insert.run("github", "evt-1", "issue.opened", "{}", Date.now());
    expect(() => insert.run("github", "evt-1", "issue.opened", "{}", Date.now())).toThrow();
    db.close();
  });

  test("rolls back both source and outbox writes in a SQLite transaction", () => {
    const db = migratedDb();
    db.exec("CREATE TABLE source_work (id TEXT PRIMARY KEY, status TEXT NOT NULL)");
    const writeThenFail = db.transaction(() => {
      db.query("INSERT INTO source_work (id, status) VALUES (?, ?)").run("task-rollback", "queued");
      db.query(
        `INSERT INTO integration_outbox
          (event_id, event_type, aggregate_type, aggregate_id, idempotency_key, payload_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        "evt-rollback", "muse.work.created", "work_item",
        "task-rollback", "muse:task-rollback:created", "{}", Date.now(),
      );
      throw new Error("simulate failure after both writes");
    });

    expect(() => writeThenFail()).toThrow("simulate failure after both writes");
    const source = db.query("SELECT id FROM source_work WHERE id = ?").get("task-rollback");
    const event = db.query("SELECT event_id FROM integration_outbox WHERE event_id = ?").get("evt-rollback");
    expect(source ?? null).toBeNull();
    expect(event ?? null).toBeNull();
    db.close();
  });
});


describe("outbox idempotency invariant", () => {
  const event = {
    eventType: "work.queued",
    schemaVersion: "1",
    aggregateType: "work_item",
    aggregateId: "42",
    correlationId: "trace-1",
    payloadJson: '{"status":"queued","workId":42}',
  };

  test("accepts an exact replay of the same event", () => {
    expect(() => assertOutboxIdempotencyMatch({ ...event }, { ...event })).not.toThrow();
  });

  test("rejects reuse of an idempotency key for a different payload or envelope", () => {
    expect(() => assertOutboxIdempotencyMatch(
      { ...event },
      { ...event, payloadJson: '{"status":"done","workId":42}' },
    )).toThrow(/different event contents/);
    expect(() => assertOutboxIdempotencyMatch(
      { ...event },
      { ...event, correlationId: "different" },
    )).toThrow(/different event contents/);
    expect(() => assertOutboxIdempotencyMatch(
      { ...event },
      { ...event, aggregateId: "43" },
    )).toThrow(/different event contents/);
  });
});
