// Muse hub schema.
//
// One unified `nodes` table holds every kind of thing Muse manages —
// spaces, chats, ideas, goals, connectors, library items and feed topics —
// so any of them can be filed into the same nested `folders` tree, pinned,
// archived and searched uniformly. Kind-specific fields live in `meta`
// (JSON): goal progress/target date, connector status date, space slug
// placement, etc.

import { integer, sqliteTable, text, uniqueIndex, index } from "drizzle-orm/sqlite-core";

export const folders = sqliteTable("folders", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  parentId: integer("parent_id"),
  name: text("name").notNull(),
  color: text("color").notNull().default(""),
  sort: integer("sort").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const NODE_KINDS = [
  "space",
  "chat",
  "idea",
  "goal",
  "connector",
  "library",
  "feed_topic",
] as const;
export type NodeKind = (typeof NODE_KINDS)[number];

export const nodes = sqliteTable("nodes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  kind: text("kind", { enum: NODE_KINDS }).notNull(),
  folderId: integer("folder_id"),
  title: text("title").notNull(),
  body: text("body").notNull().default(""),
  status: text("status").notNull().default(""),
  externalKey: text("external_key"),
  url: text("url").notNull().default(""),
  pinned: integer("pinned").notNull().default(0),
  archived: integer("archived").notNull().default(0),
  meta: text("meta").notNull().default("{}"),
  sort: integer("sort").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const messages = sqliteTable("messages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  nodeId: integer("node_id").notNull(),
  role: text("role", { enum: ["user", "assistant", "system"] }).notNull(),
  body: text("body").notNull().default(""),
  // text | questionnaire | work — cards carry their form/proposal in payload.
  kind: text("kind", { enum: ["text", "questionnaire", "work"] })
    .notNull()
    .default("text"),
  payload: text("payload").notNull().default("{}"),
  // Imported real Muse history: dedupe key + read-only imported flag.
  externalKey: text("external_key"),
  imported: integer("imported").notNull().default(0),
  state: text("state", { enum: ["done", "pending", "failed"] })
    .notNull()
    .default("done"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const feedItems = sqliteTable("feed_items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  topicId: integer("topic_id").notNull(),
  title: text("title").notNull(),
  url: text("url").notNull().default(""),
  source: text("source").notNull().default(""),
  snippet: text("snippet").notNull().default(""),
  publishedAt: text("published_at"),
  state: text("state", { enum: ["new", "saved", "dismissed"] })
    .notNull()
    .default("new"),
  sort: integer("sort").notNull().default(0),
  tileW: integer("tile_w").notNull().default(1),
  tileH: integer("tile_h").notNull().default(1),
  fetchedAt: integer("fetched_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const milestones = sqliteTable("milestones", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  nodeId: integer("node_id").notNull(),
  title: text("title").notNull(),
  done: integer("done").notNull().default(0),
  sort: integer("sort").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const WORK_STATUSES = [
  "queued",
  "working",
  "blocked",
  "done",
  "failed",
  "proposed",
  "accepted",
  "denied",
  "cancelled",
] as const;
export type WorkStatus = (typeof WORK_STATUSES)[number];

export const VERIFICATION_STATUSES = [
  "unverified",
  "pending",
  "verified",
  "failed",
] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

export const DISPATCH_STATUSES = [
  "not_required",
  "pending",
  "sent",
  "failed",
] as const;
export type DispatchStatus = (typeof DISPATCH_STATUSES)[number];

export const EXECUTOR_STATUSES = [
  "not_started",
  "running",
  "succeeded",
  "blocked",
  "failed",
  "unknown",
] as const;
export type ExecutorStatus = (typeof EXECUTOR_STATUSES)[number];

// Tracked work is a small task graph: stable keys, parent/child grouping,
// priority, progress, due dates, tags and completion evidence. Agent reports
// are append/update events on the same stable task identity.
//
// Gang wake tasks additionally carry the authoritative execution contract:
// full instructions, structured context/constraints, stable task/work/reporting
// identities, dispatch state, executor state, and verification state.
// `done` is reserved for independently verified completion; an executor
// returning successfully only sets executorStatus="succeeded" and leaves
// verification pending.
export const workItems = sqliteTable("work_items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  nodeId: integer("node_id"),
  title: text("title").notNull(),
  status: text("status", { enum: WORK_STATUSES }).notNull().default("queued"),
  detail: text("detail").notNull().default(""),
  // agent | card | sync | edit | system | gang-wake | handoff
  source: text("source").notNull().default("agent"),
  // Stable key for upserts/reporting (the workKey, e.g. "wake:<task_id>").
  externalKey: text("external_key"),
  // Stable wake task identity. Distinct from externalKey/workKey so the
  // receiver idempotency key and Muse reporting identity cannot drift apart
  // unnoticed.
  taskId: text("task_id"),
  instructions: text("instructions").notNull().default(""),
  // JSON objects, stored as text for SQLite/Drizzle portability.
  contextJson: text("context_json").notNull().default("{}"),
  constraintsJson: text("constraints_json").notNull().default("{}"),
  reportingIdentity: text("reporting_identity").notNull().default(""),
  dispatchStatus: text("dispatch_status", { enum: DISPATCH_STATUSES })
    .notNull()
    .default("not_required"),
  dispatchPayloadJson: text("dispatch_payload_json").notNull().default("{}"),
  executorStatus: text("executor_status", { enum: EXECUTOR_STATUSES })
    .notNull()
    .default("not_started"),
  verificationStatus: text("verification_status", {
    enum: VERIFICATION_STATUSES,
  })
    .notNull()
    .default("unverified"),
  verificationEvidence: text("verification_evidence").notNull().default(""),
  // Hierarchical task management. parentKey references another work item's externalKey.
  priority: text("priority").notNull().default("normal"),
  progress: integer("progress").notNull().default(0),
  dueAt: text("due_at"),
  parentKey: text("parent_key"),
  // JSON {"items":[...]} — matches migration 0006's default and the parser.
  tags: text("tags").notNull().default('{"items":[]}'),
  evidence: text("evidence").notNull().default(""),
  startedAt: text("started_at"),
  completedAt: text("completed_at"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Files tab (read-only v1): agent-pushed snapshot of ~/workspace + ~/memory.
// Rows carry a snapshot version; a refresh inserts the new version, flips
// the version pointer in `meta`, then deletes the old rows — readers only
// ever see one complete snapshot, and a bad scan keeps the last good one.
// Secrets are excluded at scan time and re-filtered on ingest; file
// content is never stored by the snapshot, only by an explicit preview.
export const fileEntries = sqliteTable("file_entries", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  version: integer("version").notNull(),
  path: text("path").notNull(),
  parent: text("parent").notNull().default(""),
  name: text("name").notNull(),
  type: text("type", { enum: ["dir", "file", "symlink"] }).notNull(),
  size: integer("size"),
  mtime: text("mtime"),
});

export const filePreviews = sqliteTable("file_previews", {
  path: text("path").primaryKey(),
  state: text("state", { enum: ["pending", "done", "failed"] })
    .notNull()
    .default("pending"),
  content: text("content").notNull().default(""),
  truncated: integer("truncated").notNull().default(0),
  note: text("note").notNull().default(""),
  fetchedAt: integer("fetched_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Custom left-drawer items Dayne adds himself: a text label, a line
// divider, an empty spacer divider, or a shortcut to a section, node
// (space/chat/idea/goal/library/connector/feed topic) or folder —
// target_type/target_ref name the destination, text is the label.
// They sit in the same unified long-press order as the Muse entries,
// this Space's entries and the folder tree (layout group
// `items:drawer`, ids `custom:<id>`). Built-in entries Dayne removes
// are recorded in meta `drawer_hidden` (entry ids), so sync/reload
// never resurrects them; re-adding or restoring clears the record.
export const DRAWER_ITEM_KINDS = ["text", "line", "space", "shortcut"] as const;
export type DrawerItemKind = (typeof DRAWER_ITEM_KINDS)[number];

export const drawerItems = sqliteTable("drawer_items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  kind: text("kind", { enum: DRAWER_ITEM_KINDS }).notNull(),
  text: text("text").notNull().default(""),
  targetType: text("target_type").notNull().default(""),
  targetRef: text("target_ref").notNull().default(""),
  icon: text("icon").notNull().default(""),
  sort: integer("sort").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});



// Cross-system references are mappings, not copies of the source records.
// Credentials and authorization claims must never be stored in these rows.
export const integrationLinks = sqliteTable(
  "integration_links",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    localSystem: text("local_system").notNull().default("muse"),
    localType: text("local_type").notNull(),
    localId: text("local_id").notNull(),
    externalSystem: text("external_system").notNull(),
    externalType: text("external_type").notNull(),
    externalId: text("external_id").notNull(),
    relationship: text("relationship").notNull().default("references"),
    syncPolicy: text("sync_policy", {
      enum: ["reference_only", "inbound_projection", "bidirectional_controlled"],
    }).notNull().default("reference_only"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [
    uniqueIndex("integration_links_unique_pair_idx").on(
      table.localSystem,
      table.localType,
      table.localId,
      table.externalSystem,
      table.externalType,
      table.externalId,
      table.relationship,
    ),
    index("integration_links_external_lookup_idx").on(
      table.externalSystem,
      table.externalType,
      table.externalId,
    ),
  ],
);

export const INTEGRATION_OUTBOX_STATES = [
  "pending",
  "processing",
  "delivered",
  "dead_letter",
] as const;
export type IntegrationOutboxState =
  (typeof INTEGRATION_OUTBOX_STATES)[number];

// Transactional outbox. Producers append an event in the same database
// transaction as the source-state mutation. Payloads must be minimized and
// must not contain credentials or full privileged task instructions.
export const integrationOutbox = sqliteTable(
  "integration_outbox",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    eventId: text("event_id").notNull(),
    eventType: text("event_type").notNull(),
    schemaVersion: text("schema_version").notNull().default("1"),
    aggregateType: text("aggregate_type").notNull(),
    aggregateId: text("aggregate_id").notNull(),
    aggregateSequence: integer("aggregate_sequence"),
    correlationId: text("correlation_id").notNull().default(""),
    idempotencyKey: text("idempotency_key").notNull(),
    payloadJson: text("payload_json").notNull().default("{}"),
    state: text("state", { enum: INTEGRATION_OUTBOX_STATES })
      .notNull()
      .default("pending"),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(8),
    leaseToken: text("lease_token"),
    leaseExpiresAt: integer("lease_expires_at", { mode: "timestamp_ms" }),
    nextAttemptAt: integer("next_attempt_at", { mode: "timestamp_ms" }),
    lastError: text("last_error").notNull().default(""),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
    deliveredAt: integer("delivered_at", { mode: "timestamp_ms" }),
  },
  (table) => [
    uniqueIndex("integration_outbox_event_id_idx").on(table.eventId),
    uniqueIndex("integration_outbox_idempotency_idx").on(table.idempotencyKey),
    index("integration_outbox_pending_idx").on(
      table.state,
      table.nextAttemptAt,
      table.id,
    ),
    index("integration_outbox_aggregate_idx").on(
      table.aggregateType,
      table.aggregateId,
      table.aggregateSequence,
    ),
  ],
);

export const meta = sqliteTable("meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});


// Normalized inbound event ledger. Provider signatures must be verified by
// the ingress adapter before this action is called; this table is not a
// public webhook authentication mechanism. Raw payloads are bounded and
// must not contain credentials, tokens, OTPs or payment data.
export const integrationInbox = sqliteTable(
  "integration_inbox",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    source: text("source").notNull(),
    providerEventId: text("provider_event_id").notNull(),
    eventType: text("event_type").notNull(),
    schemaVersion: text("schema_version").notNull().default("1"),
    payloadJson: text("payload_json").notNull().default("{}"),
    receivedAt: integer("received_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
    processedAt: integer("processed_at", { mode: "timestamp_ms" }),
    nextAttemptAt: integer("next_attempt_at", { mode: "timestamp_ms" }),
    maxAttempts: integer("max_attempts").notNull().default(8),
    attempts: integer("attempts").notNull().default(0),
    leaseToken: text("lease_token"),
    leaseExpiresAt: integer("lease_expires_at", { mode: "timestamp_ms" }),
    state: text("state", { enum: ["received", "processing", "processed", "rejected"] })
      .notNull()
      .default("received"),
    error: text("error").notNull().default(""),
  },
  (table) => [
    uniqueIndex("integration_inbox_source_event_idx").on(
      table.source,
      table.providerEventId,
    ),
    index("integration_inbox_state_received_idx").on(
      table.state,
      table.receivedAt,
      table.id,
    ),
  ],
);


// Prepared outbound connector operations. Approval is bound to the exact
// canonical payload hash; executor success remains verification-pending.
export const CONNECTOR_OPERATION_STATES = [
  "prepared",
  "approved",
  "processing",
  "verification_pending",
  "verified",
  "failed",
  "outcome_unknown",
  "rejected",
  "cancelled",
] as const;
export type ConnectorOperationState = (typeof CONNECTOR_OPERATION_STATES)[number];

export const connectorOperations = sqliteTable(
  "connector_operations",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    operationKey: text("operation_key").notNull(),
    connectorKey: text("connector_key").notNull(),
    operation: text("operation").notNull(),
    accountRef: text("account_ref").notNull().default(""),
    destination: text("destination").notNull().default(""),
    permissionScope: text("permission_scope").notNull(),
    risk: text("risk", { enum: ["low", "medium", "high", "critical"] }).notNull(),
    payloadJson: text("payload_json").notNull(),
    payloadSha256: text("payload_sha256").notNull(),
    approvalDigest: text("approval_digest").notNull(),
    status: text("status", { enum: CONNECTOR_OPERATION_STATES }).notNull().default("prepared"),
    approvedDigest: text("approved_digest"),
    approvedAt: integer("approved_at", { mode: "timestamp_ms" }),
    approvedBy: text("approved_by").notNull().default(""),
    nextAttemptAt: integer("next_attempt_at", { mode: "timestamp_ms" }),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(5),
    leaseToken: text("lease_token"),
    leaseExpiresAt: integer("lease_expires_at", { mode: "timestamp_ms" }),
    executorIdentity: text("executor_identity").notNull().default(""),
    dispatchedAt: integer("dispatched_at", { mode: "timestamp_ms" }),
    receiptJson: text("receipt_json").notNull().default("{}"),
    outcomeEvidence: text("outcome_evidence").notNull().default(""),
    verifierIdentity: text("verifier_identity").notNull().default(""),
    verifiedAt: integer("verified_at", { mode: "timestamp_ms" }),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  },
  (table) => [
    uniqueIndex("connector_operations_key_idx").on(table.operationKey),
    index("connector_operations_status_expiry_idx").on(table.status, table.expiresAt, table.id),
  ],
);
