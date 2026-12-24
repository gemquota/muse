// Muse hub actions.
//
// Recreates Muse's surfaces inside one Space: chat (always the full
// agent via ctx.agent.spawnTask with a callback action — no fast/model
// mode, no send-mode toggle; linked/peer threads route through the same
// agent as the two-way delivery bridge), spaces registry, feed
// (ctx.tool.web_search per topic), ideas,
// goals, connectors, library, chat management — all fileable into nested
// folders. The spaces/connectors catalogs seed once from real build-time
// data (catalog.ts) and refresh through saveSync, which the user's own
// agent calls after requestSync spawns an inventory task. Sync upserts by
// external key and never touches folder placement, pins or archives, so
// Dayne's organisation survives every refresh.

import {
  defineAction,
  TOOL_WEB_SEARCH_RESULT_SCHEMA,
  z,
  type ActionsModule,
  type Ctx,
} from "@hatch/space-sdk";
import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, lte, like, or } from "drizzle-orm";
import { contracts } from "@space/privileged";
import * as schema from "./schema";
import { assertOutboxIdempotencyMatch } from "./integration";
import { assertGeminiReviewCallbackReplay, assertGeminiReviewCallbackToken } from "./gemini-review";
import {
  assertConnectorApprovalBinding,
  assertConnectorLease,
  assertIndependentConnectorVerification,
  resolveConnectorExecutionOutcome,
} from "./connector-operations";
import { CATALOG_AS_OF, CONNECTOR_CATALOG, CONNECTOR_CATALOG_VERSION, SPACE_CATALOG } from "./catalog";
import {
  FILES_SEED_AS_OF,
  FILES_SEED_ENTRIES,
  FILES_SEED_ROOTS,
  FILES_SEED_SOURCE,
  FILES_SEED_TOTALS,
} from "./filesSeed";

const kindSchema = z.enum(schema.NODE_KINDS);

// Main-drawer section order (long-press reorganise). Two semantic groups:
// the Muse app drawer entries, then this Space's own components. Order is
// stored in the meta table; unknown/missing entries fall back to these
// defaults so a new section can never vanish from the drawer.
const DRAWER_MUSE_SECTIONS = [
  "main-chat",
  "feed",
  "ideas",
  "goals",
  "network",
  "spaces",
  "channels",
  "side-chats",
  "settings",
] as const;
const DRAWER_SPACE_SECTIONS = [
  "home",
  "work",
  "chat",
  "connectors",
  "library",
  "files",
  "organise",
] as const;
const drawerSectionSchema = z.enum([
  ...DRAWER_MUSE_SECTIONS,
  ...DRAWER_SPACE_SECTIONS,
]);

function drawerOrderFromMeta(meta: Map<string, string>): {
  muse: string[];
  space: string[];
} {
  const parse = (key: string, defaults: readonly string[]): string[] => {
    try {
      const raw = JSON.parse(meta.get(key) ?? "[]") as unknown;
      const stored = Array.isArray(raw)
        ? raw.filter(
            (s): s is string =>
              typeof s === "string" && defaults.includes(s),
          )
        : [];
      const unique = [...new Set(stored)];
      return [...unique, ...defaults.filter((s) => !unique.includes(s))];
    } catch {
      return [...defaults];
    }
  };
  return {
    muse: parse("drawer_muse_order", DRAWER_MUSE_SECTIONS),
    space: parse("drawer_space_order", DRAWER_SPACE_SECTIONS),
  };
}

// Built-in drawer entries Dayne can remove: every section entry, the
// two group headings, the folder-tree block and the sync footer.
// Removed ids persist in meta `drawer_hidden`; nothing in sync or
// seeding writes that key, so a removed entry stays removed across
// reloads and syncs until Dayne re-adds it or restores defaults.
const DRAWER_BUILTIN_ENTRY_IDS = [
  ...DRAWER_MUSE_SECTIONS.map((id) => `section:${id}`),
  ...DRAWER_SPACE_SECTIONS.map((id) => `section:${id}`),
  "heading:in-this-space",
  "special:all-chats",
  "special:all-spaces",
  "heading:folders",
  "folders",
  "footer",
] as const;

// Any-button shortcuts: real hub actions a sidebar button can run.
const DRAWER_ACTION_IDS = [
  "new-chat",
  "new-idea",
  "new-goal",
  "new-library",
  "new-feed-topic",
  "sync-from-muse",
  "sync-chats",
  "disk-scan",
  "refresh-files",
  "refresh-feed",
  "clear-finished-work",
] as const;

// Icon names a sidebar item may carry (client maps name -> glyph).
const DRAWER_ICONS = [
  "star", "zap", "bot", "home", "message", "shapes", "rss",
  "lightbulb", "target", "plug", "book", "files", "settings",
  "refresh", "plus", "folder", "heart", "rocket", "globe",
  "check", "hammer", "users", "hash", "link",
] as const;

// Special folders: All Chats (only chats) and All Spaces (only
// spaces). Membership is derived from node kind — every chat/space is
// in, sync updates it automatically, and nothing of the wrong type
// can be added. Per-item removal from the sidebar, manual order and
// collapsed state persist in meta, so sync never resurrects an item
// Dayne removed from a special folder.
interface DrawerSpecialState {
  collapsed: { chat: boolean; space: boolean };
  hiddenChatIds: number[];
  hiddenSpaceIds: number[];
  chatOrder: number[];
  spaceOrder: number[];
}

function drawerSpecialFromMeta(meta: Map<string, string>): DrawerSpecialState {
  const ids = (key: string): number[] => {
    try {
      const raw = JSON.parse(meta.get(key) ?? "[]") as unknown;
      return Array.isArray(raw)
        ? [...new Set(raw.filter((x): x is number => Number.isInteger(x)))]
        : [];
    } catch {
      return [];
    }
  };
  let collapsed = { chat: true, space: true };
  try {
    const raw = JSON.parse(meta.get("drawer_special_collapsed") ?? "{}") as unknown;
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      const r = raw as Record<string, unknown>;
      collapsed = {
        chat: r.chat !== false,
        space: r.space !== false,
      };
    }
  } catch {
    // Corrupt state falls back to collapsed.
  }
  return {
    collapsed,
    hiddenChatIds: ids("drawer_special_hidden_chats"),
    hiddenSpaceIds: ids("drawer_special_hidden_spaces"),
    chatOrder: ids("drawer_special_order_chats"),
    spaceOrder: ids("drawer_special_order_spaces"),
  };
}

function drawerHiddenFromMeta(meta: Map<string, string>): string[] {
  try {
    const raw = JSON.parse(meta.get("drawer_hidden") ?? "[]") as unknown;
    if (!Array.isArray(raw)) return [];
    return [
      ...new Set(
        raw.filter(
          (x): x is string =>
            typeof x === "string" &&
            (DRAWER_BUILTIN_ENTRY_IDS as readonly string[]).includes(x),
        ),
      ),
    ];
  } catch {
    return [];
  }
}

// Universal long-press layout: every page module and every list/grid
// collection that has no natural order column stores its manual order
// in the meta table under `layout_order:<group>` as a JSON id array.
// Groups are client-defined (`modules:home`, `items:work`, …); ids are
// stable strings (module ids, work ids, file paths). Unknown ids are
// ignored client-side and new ids fall back to their base position, so
// a stored order can never hide a component.
const LAYOUT_ORDER_PREFIX = "layout_order:";

function layoutOrdersFromMeta(meta: Map<string, string>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [key, value] of meta) {
    if (!key.startsWith(LAYOUT_ORDER_PREFIX)) continue;
    try {
      const raw = JSON.parse(value) as unknown;
      if (!Array.isArray(raw)) continue;
      const ids = raw.filter((s): s is string => typeof s === "string" && s.length > 0);
      out[key.slice(LAYOUT_ORDER_PREFIX.length)] = [...new Set(ids)];
    } catch {
      // A corrupt order row falls back to base order, never breaks load.
    }
  }
  return out;
}

// Authority for invoking Dayne's full-privilege agent (spawnTask paths and
// queueing outbound sync messages): the verified owner (including his
// Muse acting from chat or a schedule), or Gem Quota — Dayne explicitly
// granted Gem Quota full sharing permissions and all owner tasks in his
// shared spaces (2026-12-22), so their verified Muse ID is allowed by
// name. Any other collaborator keeps ordinary read/edit access but cannot
// invoke the owner's agent. Agent callbacks (appendAgentReply, saveSync,
// importHistory, markMessagesSynced, receivePeerMessages,
// completeChatSync, completeChatLink, reportWork, reportLaunch, postCard,
// reportMainChatHandoff) run with no
// viewer by design and only write validated results. linkChatDirect is
// the exception: it links with no nonce, so it is strictly owner/Gem
// gated — Dayne in the UI, or his Muse acting for him from the main
// chat (verified owner viewer, delegate "agent"), calling it with a
// real chat id already verified. No spawned task needed at all.
const GEM_QUOTA_MUSE_ID =
  "muse18ukkqhvtvy9xz4nw7a7u93u6j5rp0g5exyqmzzljgyrnxkx8zq3ssf6uns";

function hasAgentAuthority(ctx: Ctx): boolean {
  const viewer = ctx.viewer;
  if (!viewer) return false;
  if (viewer.isOwner) return true;
  const museId =
    viewer.source === "peer"
      ? viewer.museId
      : viewer.source === "local"
        ? viewer.onBehalfOf?.museId
        : undefined;
  return museId === GEM_QUOTA_MUSE_ID;
}

function requireAgentAuthority(ctx: Ctx) {
  if (!hasAgentAuthority(ctx)) {
    throw new Error(
      "Only Dayne (or Gem Quota, who Dayne granted owner tasks) can invoke his Muse agent from this hub.",
    );
  }
}

function authorizedAgentIdentity(ctx: Ctx): string {
  const viewer = ctx.viewer;
  if (!viewer) return "unknown";
  if (viewer.isOwner) return "owner";
  const museId = viewer.source === "peer"
    ? viewer.museId
    : viewer.source === "local"
      ? viewer.onBehalfOf?.museId
      : undefined;
  return museId ? `muse:${museId}` : "authorized-agent";
}

function requireOwnerAuthority(ctx: Ctx) {
  if (!ctx.viewer?.isOwner) {
    throw new Error("Only the Space owner can approve, reject or verify connector operations.");
  }
}

const folderOut = z.object({
  id: z.number(),
  parentId: z.number().nullable(),
  name: z.string(),
  color: z.string(),
  sort: z.number(),
});

const nodeOut = z.object({
  id: z.number(),
  kind: kindSchema,
  folderId: z.number().nullable(),
  title: z.string(),
  body: z.string(),
  status: z.string(),
  externalKey: z.string().nullable(),
  url: z.string(),
  pinned: z.boolean(),
  archived: z.boolean(),
  meta: z.string(),
  sort: z.number(),
  thumbUrl: z.string().nullable(),
  iconUrl: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const feedItemOut = z.object({
  id: z.number(),
  topicId: z.number(),
  title: z.string(),
  url: z.string(),
  source: z.string(),
  snippet: z.string(),
  publishedAt: z.string().nullable(),
  state: z.enum(["new", "saved", "dismissed"]),
  sort: z.number(),
  tileW: z.number(),
  tileH: z.number(),
  fetchedAt: z.string(),
});

const jsonObjectOut = z.record(z.string(), z.unknown());

const workOut = z.object({
  id: z.number(),
  nodeId: z.number().nullable(),
  title: z.string(),
  status: z.enum(schema.WORK_STATUSES),
  detail: z.string(),
  source: z.string(),
  externalKey: z.string().nullable(),
  workKey: z.string().nullable(),
  taskId: z.string().nullable(),
  instructions: z.string(),
  context: jsonObjectOut,
  constraints: jsonObjectOut,
  reportingIdentity: z.string(),
  dispatchStatus: z.enum(schema.DISPATCH_STATUSES),
  dispatchPayload: jsonObjectOut,
  executorStatus: z.enum(schema.EXECUTOR_STATUSES),
  verificationStatus: z.enum(schema.VERIFICATION_STATUSES),
  verificationEvidence: z.string(),
  priority: z.enum(["low", "normal", "high", "urgent"]),
  progress: z.number(),
  dueAt: z.string().nullable(),
  parentKey: z.string().nullable(),
  tags: z.array(z.string()),
  evidence: z.string(),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

function parseJsonObject(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function toWork(row: typeof schema.workItems.$inferSelect): z.infer<typeof workOut> {
  const tags = parseMeta(row.tags).items;
  return {
    id: row.id,
    nodeId: row.nodeId,
    title: row.title,
    status: row.status,
    detail: row.detail,
    source: row.source,
    externalKey: row.externalKey ?? null,
    workKey: row.externalKey ?? null,
    taskId: row.taskId ?? null,
    instructions: row.instructions ?? "",
    context: parseJsonObject(row.contextJson),
    constraints: parseJsonObject(row.constraintsJson),
    reportingIdentity: row.reportingIdentity ?? "",
    dispatchStatus: row.dispatchStatus ?? "not_required",
    dispatchPayload: parseJsonObject(row.dispatchPayloadJson),
    executorStatus: row.executorStatus ?? "not_started",
    verificationStatus: row.verificationStatus ?? "unverified",
    verificationEvidence: row.verificationEvidence ?? "",
    priority: (["low", "normal", "high", "urgent"].includes(row.priority) ? row.priority : "normal") as "low" | "normal" | "high" | "urgent",
    progress: Math.max(0, Math.min(100, row.progress ?? 0)),
    dueAt: row.dueAt ?? null,
    parentKey: row.parentKey ?? null,
    tags: Array.isArray(tags) ? tags.filter((tag): tag is string => typeof tag === "string") : [],
    evidence: row.evidence ?? "",
    startedAt: row.startedAt ?? null,
    completedAt: row.completedAt ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const TASK_ID_PATTERN = /^[A-Za-z0-9._:-]{1,200}$/;

function gangTaskDocument(row: typeof schema.workItems.$inferSelect) {
  const work = toWork(row);
  const constraints = work.constraints;
  return {
    task_id: work.taskId ?? work.externalKey ?? String(work.id),
    title: work.title,
    instructions: work.instructions,
    context: work.context,
    constraints,
    node_id: work.nodeId,
    work_key: work.workKey ?? work.taskId ?? String(work.id),
    external_key: work.externalKey,
    reporting_identity: work.reportingIdentity || "gang",
    priority: work.priority,
    tags: work.tags,
    idempotent: constraints.idempotent === true,
    timeout_seconds:
      typeof constraints.timeoutSeconds === "number"
        ? constraints.timeoutSeconds
        : typeof constraints.timeout_seconds === "number"
          ? constraints.timeout_seconds
          : 3600,
    metadata: {
      source: work.source,
      dispatch_status: work.dispatchStatus,
      executor_status: work.executorStatus,
      verification_status: work.verificationStatus,
    },
  };
}

async function enqueueIntegrationEvent(
  ctx: Ctx,
  args: {
    eventType: string;
    aggregateType: string;
    aggregateId: string;
    idempotencyKey: string;
    payload: Record<string, unknown>;
    correlationId?: string;
  },
): Promise<void> {
  const payloadJson = stableJson(args.payload);
  if (payloadJson.length > 64_000) {
    throw new Error("Integration event payload exceeds 64000 characters.");
  }
  const db = ctx.db<typeof schema>();
  const correlationId = args.correlationId ?? "";
  const inserted = await db.insert(schema.integrationOutbox).values({
    eventId: crypto.randomUUID(),
    eventType: args.eventType,
    schemaVersion: "1",
    aggregateType: args.aggregateType,
    aggregateId: args.aggregateId,
    correlationId,
    idempotencyKey: args.idempotencyKey,
    payloadJson,
    state: "pending",
    attempts: 0,
    maxAttempts: 8,
    lastError: "",
  }).onConflictDoNothing().returning({ id: schema.integrationOutbox.id });
  const [existing] = await db.select().from(schema.integrationOutbox)
    .where(eq(schema.integrationOutbox.idempotencyKey, args.idempotencyKey)).limit(1);
  if (!existing) throw new Error("Integration event could not be persisted.");
  if (!inserted.length) {
    assertOutboxIdempotencyMatch(existing, {
      eventType: args.eventType,
      schemaVersion: "1",
      aggregateType: args.aggregateType,
      aggregateId: args.aggregateId,
      correlationId,
      payloadJson,
    });
  }
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

const SENSITIVE_FIELD_NAMES = new Set([
  "token", "accesstoken", "refreshtoken", "bearertoken", "password",
  "secret", "clientsecret", "secretkey", "privatekey", "otp",
  "onetimecode", "cardnumber", "cvv", "apikey", "authorization",
  "cookie", "sessioncookie", "secure1psid", "credential", "credentials",
]);

function containsSensitiveField(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(containsSensitiveField);
  if (!value || typeof value !== "object") return false;
  return Object.entries(value as Record<string, unknown>).some(([key, nested]) => {
    const normalized = key.replace(/[^a-z0-9]/gi, "").toLowerCase();
    return SENSITIVE_FIELD_NAMES.has(normalized) || containsSensitiveField(nested);
  });
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function gangWakeContract(taskId: string) {
  return {
    repository: "gemquota/muse",
    queuePath: `gang-queue/${taskId}.json`,
    idempotencyKey: `muse:gemquota/muse:${taskId}`,
    githubDispatch: {
      event_type: "muse_work_queued",
      client_payload: { task_id: taskId },
    },
    wakePayload: {
      type: "muse.task.queued",
      task_id: taskId,
      source: "github",
      repository: "gemquota/muse",
      event: "repository_dispatch",
      // Replaced by the GitHub Actions run id in the workflow. The producer
      // boundary must not invent a run id or claim dispatch happened.
      run_id: "<github-run-id>",
    },
  };
}

const milestoneOut = z.object({
  id: z.number(),
  nodeId: z.number(),
  title: z.string(),
  done: z.boolean(),
});

type NodeRow = typeof schema.nodes.$inferSelect;

function toNode(
  row: NodeRow,
  urls?: { thumbUrl: string | null; iconUrl: string | null },
): z.infer<typeof nodeOut> {
  // linkNonce is the pending-link callback credential: it must never
  // reach a client, or any viewer could complete the link themselves
  // with a chat id the owner did not choose.
  const meta = parseMeta(row.meta);
  delete meta.linkNonce;
  return {
    id: row.id,
    kind: row.kind,
    folderId: row.folderId,
    title: row.title,
    body: row.body,
    status: row.status,
    externalKey: row.externalKey,
    url: row.url,
    pinned: row.pinned === 1,
    archived: row.archived === 1,
    meta: JSON.stringify(meta),
    sort: row.sort,
    thumbUrl: urls?.thumbUrl ?? null,
    iconUrl: urls?.iconUrl ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

// Chat cards (questionnaires + work proposals) live in messages.payload.
// The agent may propose either through appendAgentReply; Dayne answers /
// accepts / denies in the thread, and acceptance dispatches real work.
const FULL_PRIVILEGE_INSTRUCTIONS = [
  `You are acting with Dayne's full Muse privileges, exactly as in his main chat: memory, connectors, files, tools, scheduled work, and editing Spaces/artifacts — including this Muse hub Space itself (slug: muse) and any other Space he asks about. If he asks for an edit or an action, actually do it through the normal routes; do not tell him to go elsewhere, and do not treat this thread as sandboxed or read-only.`,
  `The only limits are the platform's own: approval cards, sharing/permission checks and safety stops still apply wherever Muse requires them. If one blocks you, say so plainly in your reply and mark the work blocked.`,
  `Format replies in Markdown (headings, lists, tables, code) — the thread renders it.`,
].join("\n");

const CARD_INSTRUCTIONS = [
  `RESPONSE CARDS — how you ask Dayne things in this thread: whenever you need his structured input or a decision, do NOT ask as plain text. Attach a questionnaire card instead: call appendAgentReply with cardKind "questionnaire" and cardJson {"title":"...","intro":"...","questions":[{"id":"q1","label":"...","type":"text|choice|multi|scale","options":["..."],"required":true}]}. It renders as an answerable form in the thread; his answers come back to you as a follow-up task.`,
  `When you want to propose work before doing it (edits, builds, sends, anything consequential or irreversible), attach a work-proposal card instead of doing it first: cardKind "work", cardJson {"title":"...","summary":"what and why","steps":["...","..."]}. It renders with Accept/Deny buttons; Accept dispatches you to execute it, Deny kills it. Do not do proposed work before acceptance. Routine work Dayne directly asked for needs no proposal — just do it and track it.`,
  `(Equivalent: end your reply text with a fenced \`\`\`questionnaire or \`\`\`work block containing that JSON; the hub converts it to the same card.)`,
].join("\n");

const WORK_INSTRUCTIONS = [
  `TRACK YOUR WORK in this thread: call reportWork with {"nodeId":<thread node id>,"workKey":"<stable slug>","taskId":"<stable wake task id if any>","title":"<task>","status":"queued|working|blocked|done|failed|cancelled","detail":"<current step>","priority":"low|normal|high|urgent","progress":0-100,"dueAt":"<ISO date or null>","parentKey":"<parent workKey or null>","tags":["..."],"evidence":"<executor result evidence>","executorStatus":"not_started|running|succeeded|blocked|failed|unknown","verificationStatus":"unverified|pending|verified|failed","verificationEvidence":"<independent check: fresh read/test/screenshot/output proving the requested outcome>"}. Use a parent task plus stable child workKeys for multi-stage projects, and update the same keys rather than creating duplicates. Report progress at meaningful transitions and record blockers immediately. Executor success is not completion: report status "working", progress at most 99, executorStatus "succeeded", verificationStatus "pending" until independently verified. Only report status "done" with verificationStatus "verified" and non-empty verificationEvidence; dispatch, acceptance and timeout are not completion.`,
].join("\n");

function cardSummary(kind: string, payloadRaw: string): string {
  const p = parseMeta(payloadRaw);
  const title = typeof p.title === "string" ? p.title : "card";
  const status = typeof p.status === "string" ? p.status : "";
  if (kind === "questionnaire") {
    const answers =
      p.answers && typeof p.answers === "object"
        ? Object.entries(p.answers as Record<string, unknown>)
            .map(([k, v]) => `${k}=${Array.isArray(v) ? v.join(", ") : String(v)}`)
            .join("; ")
        : "";
    return `[Questionnaire "${title}" — ${status}${answers ? `; answers: ${answers}` : ""}]`;
  }
  if (kind === "work") {
    const note = typeof p.note === "string" && p.note ? `; note: ${p.note}` : "";
    return `[Work proposal "${title}" — ${status}${note}]`;
  }
  return "";
}

/** Upsert a tracked-work row by external key (or insert when no key). */
async function upsertWork(
  ctx: Ctx,
  args: {
    nodeId: number | null;
    title: string;
    status: schema.WorkStatus;
    detail?: string;
    source?: string;
    externalKey?: string;
    taskId?: string | null;
    instructions?: string;
    context?: Record<string, unknown>;
    constraints?: Record<string, unknown>;
    reportingIdentity?: string;
    dispatchStatus?: schema.DispatchStatus;
    dispatchPayload?: Record<string, unknown>;
    executorStatus?: schema.ExecutorStatus;
    verificationStatus?: schema.VerificationStatus;
    verificationEvidence?: string;
    priority?: "low" | "normal" | "high" | "urgent";
    progress?: number;
    dueAt?: string | null;
    parentKey?: string | null;
    tags?: string[];
    evidence?: string;
  },
): Promise<number> {
  const db = ctx.db<typeof schema>();
  const now = new Date();
  if (args.externalKey) {
    const [existing] = await db
      .select()
      .from(schema.workItems)
      .where(eq(schema.workItems.externalKey, args.externalKey))
      .limit(1);
    if (existing) {
      await db
        .update(schema.workItems)
        .set({
          title: args.title || existing.title,
          status: args.status,
          ...(args.detail !== undefined ? { detail: args.detail } : {}),
          ...(args.nodeId !== null ? { nodeId: args.nodeId } : {}),
          ...(args.priority !== undefined ? { priority: args.priority } : {}),
          ...(args.progress !== undefined ? { progress: Math.max(0, Math.min(100, Math.round(args.progress))) } : {}),
          ...(args.dueAt !== undefined ? { dueAt: args.dueAt } : {}),
          ...(args.parentKey !== undefined ? { parentKey: args.parentKey } : {}),
          ...(args.tags !== undefined ? { tags: JSON.stringify({ items: args.tags.slice(0, 20).map(t => t.slice(0, 40)) }) } : {}),
          ...(args.evidence !== undefined ? { evidence: args.evidence } : {}),
          ...(args.taskId !== undefined ? { taskId: args.taskId } : {}),
          ...(args.instructions !== undefined ? { instructions: args.instructions } : {}),
          ...(args.context !== undefined ? { contextJson: JSON.stringify(args.context) } : {}),
          ...(args.constraints !== undefined ? { constraintsJson: JSON.stringify(args.constraints) } : {}),
          ...(args.reportingIdentity !== undefined ? { reportingIdentity: args.reportingIdentity } : {}),
          ...(args.dispatchStatus !== undefined ? { dispatchStatus: args.dispatchStatus } : {}),
          ...(args.dispatchPayload !== undefined ? { dispatchPayloadJson: JSON.stringify(args.dispatchPayload) } : {}),
          ...(args.executorStatus !== undefined ? { executorStatus: args.executorStatus } : {}),
          ...(args.verificationStatus !== undefined ? { verificationStatus: args.verificationStatus } : {}),
          ...(args.verificationEvidence !== undefined ? { verificationEvidence: args.verificationEvidence } : {}),
          ...(args.status === "working" && !existing.startedAt ? { startedAt: now.toISOString() } : {}),
          ...(args.status === "done" || args.status === "failed" || args.status === "denied" || args.status === "cancelled" ? { completedAt: now.toISOString(), progress: args.status === "done" ? 100 : existing.progress } : {}),
          ...(["queued", "working", "blocked", "accepted"].includes(args.status) ? { completedAt: null } : {}),
          ...(args.status === "working" && existing.completedAt ? { progress: 0 } : {}),
          updatedAt: now,
        })
        .where(eq(schema.workItems.id, existing.id));
      return existing.id;
    }
  }
  const [row] = await db
    .insert(schema.workItems)
    .values({
      nodeId: args.nodeId,
      title: args.title,
      status: args.status,
      detail: args.detail ?? "",
      source: args.source ?? "agent",
      externalKey: args.externalKey ?? null,
      taskId: args.taskId ?? null,
      instructions: args.instructions ?? "",
      contextJson: JSON.stringify(args.context ?? {}),
      constraintsJson: JSON.stringify(args.constraints ?? {}),
      reportingIdentity: args.reportingIdentity ?? "",
      dispatchStatus: args.dispatchStatus ?? "not_required",
      dispatchPayloadJson: JSON.stringify(args.dispatchPayload ?? {}),
      executorStatus: args.executorStatus ?? "not_started",
      verificationStatus: args.verificationStatus ?? "unverified",
      verificationEvidence: args.verificationEvidence ?? "",
      priority: args.priority ?? "normal",
      progress: Math.max(0, Math.min(100, Math.round(args.progress ?? (args.status === "done" ? 100 : 0)))),
      dueAt: args.dueAt ?? null,
      parentKey: args.parentKey ?? null,
      tags: JSON.stringify({ items: (args.tags ?? []).slice(0, 20).map(t => t.slice(0, 40)) }),
      evidence: args.evidence ?? "",
      startedAt: args.status === "working" ? now.toISOString() : null,
      completedAt: ["done", "failed", "denied", "cancelled"].includes(args.status) ? now.toISOString() : null,
      createdAt: now,
      updatedAt: now,
    })
    .returning({ id: schema.workItems.id });
  return row?.id ?? 0;
}

/** Insert a pending placeholder and hand a task to Dayne's full agent. */
async function dispatchAgent(
  ctx: Ctx,
  nodeId: number,
  taskFor: (messageId: number) => string,
  dedupeKey: string,
  workTitle?: string,
): Promise<{ ok: boolean; error: string | null }> {
  if (!hasAgentAuthority(ctx)) {
    return {
      ok: false,
      error:
        "Only Dayne (or Gem Quota, who Dayne granted owner tasks) can invoke his Muse agent from this hub.",
    };
  }
  const db = ctx.db<typeof schema>();
  const [pending] = await db
    .insert(schema.messages)
    .values({ nodeId, role: "assistant", body: "", state: "pending" })
    .returning({ id: schema.messages.id });
  const messageId = pending?.id ?? 0;
  if (workTitle) {
    await upsertWork(ctx, {
      nodeId,
      title: workTitle,
      status: "working",
      detail: "Handed to your Muse agent.",
      source: "agent",
      externalKey: `msg:${messageId}`,
    });
  }
  const result = await ctx.agent.spawnTask(taskFor(messageId), {
    expectsAction: "appendAgentReply",
    dedupeKey,
  });
  if (!result.ok) {
    await db
      .update(schema.messages)
      .set({ state: "failed", body: `Agent task couldn't start: ${result.error}` })
      .where(eq(schema.messages.id, messageId));
    if (workTitle) {
      await upsertWork(ctx, {
        nodeId,
        title: workTitle,
        status: "failed",
        detail: `Agent task couldn't start: ${result.error}`,
        externalKey: `msg:${messageId}`,
      });
    }
    return { ok: false, error: result.error };
  }
  return { ok: true, error: null };
}

// ---- Two-way chat sync + messaging other Muses ---------------------------
//
// A Space cannot reach the Muse app's chats or the Muse network directly.
// The integration is agent-mediated: messages Dayne sends in a linked or
// peer thread are queued here (payload.syncState="queued"), his own Muse
// agent (Gang) delivers them into the real chat / to the other Muse and
// confirms via markMessagesSynced, and new real messages come back through
// importHistory (linked chats) or receivePeerMessages (other Muses).
// completeChatSync is the always-called callback that stamps lastSyncAt,
// so the UI can show honest sync state instead of pretending to be live.

export interface ThreadLink {
  linked: boolean; // synced from a real Muse chat (externalKey muse-chat:*)
  peer: string; // slug of another Muse/person, "" when not a peer thread
  peerLabel: string;
  court: boolean;
}

function threadLink(node: NodeRow): ThreadLink {
  const meta = parseMeta(node.meta);
  const peer = typeof meta.peer === "string" ? meta.peer : "";
  return {
    linked: Boolean(node.externalKey?.startsWith("muse-chat:")),
    peer,
    peerLabel: typeof meta.peerLabel === "string" && meta.peerLabel ? meta.peerLabel : peer,
    // Court detail stays in Court — never synced into this hub.
    court: /court/i.test(node.title) || /court/i.test(node.externalKey ?? ""),
  };
}

function peerSlug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "peer"
  );
}

function messagePayload(row: typeof schema.messages.$inferSelect): Record<string, unknown> {
  return parseMeta(row.payload);
}

async function queuedMessages(ctx: Ctx, nodeId?: number) {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.messages)
    .where(
      and(
        eq(schema.messages.role, "user"),
        eq(schema.messages.kind, "text"),
        like(schema.messages.payload, '%"syncState":"queued"%'),
        ...(nodeId !== undefined ? [eq(schema.messages.nodeId, nodeId)] : []),
      ),
    )
    .orderBy(asc(schema.messages.createdAt), asc(schema.messages.id))
    .limit(200);
  return rows;
}

async function refreshQueuedCount(ctx: Ctx, nodeId: number) {
  const db = ctx.db<typeof schema>();
  const queued = await queuedMessages(ctx, nodeId);
  const [node] = await db
    .select()
    .from(schema.nodes)
    .where(eq(schema.nodes.id, nodeId))
    .limit(1);
  if (!node) return;
  const meta = parseMeta(node.meta);
  meta.queuedCount = queued.length;
  await db
    .update(schema.nodes)
    .set({ meta: JSON.stringify(meta) })
    .where(eq(schema.nodes.id, nodeId));
}

async function patchNodeMeta(ctx: Ctx, nodeId: number, patch: Record<string, unknown>) {
  const db = ctx.db<typeof schema>();
  const [node] = await db
    .select()
    .from(schema.nodes)
    .where(eq(schema.nodes.id, nodeId))
    .limit(1);
  if (!node) return;
  const meta = { ...parseMeta(node.meta), ...patch };
  await db
    .update(schema.nodes)
    .set({ meta: JSON.stringify(meta) })
    .where(eq(schema.nodes.id, nodeId));
}

function syncInstructionsFor(node: NodeRow, link: ThreadLink): string[] {
  const target = link.peer
    ? `the Muse/person "${link.peerLabel}" (peer slug ${link.peer}) over Dayne's Muse network connection to them`
    : `the real Muse chat "${node.title}" (externalKey ${node.externalKey ?? "none"})`;
  const fetchStep = link.peer
    ? `2. RECEIVE: check Dayne's conversation with ${link.peerLabel} for messages FROM them (or their Muse) that are not already in this thread. Push each new one via the receivePeerMessages action of the muse space: {"peer":"${link.peer}","peerLabel":"${link.peerLabel}","messages":[{"id":"<stable id if you have one>","sender":"<who sent it>","text":"...","createdAt":"<ISO>"}]}. Only their messages — never Dayne's own, never invented ones. If there are none, skip this call.`
    : `2. RECEIVE: read that real chat's recent history with your chat tools (newest ~50 messages is enough; import dedupes) and push it via the importHistory action of the muse space: {"chatNodeId":${node.id},"messages":[{"id":"<stable message id if you have one>","role":"user|assistant","text":"...","createdAt":"<ISO>"}]}. Skip tool/system noise. Messages Dayne sent from this hub that you just delivered will be recognised and not duplicated.`;
  return [
    `Thread: "${node.title}" (hub node ${node.id}) ↔ ${target}.`,
    `1. SEND: call getOutboundMessages on the muse space with {"nodeId":${node.id}} to fetch queued messages Dayne wrote in the hub. Deliver each one, verbatim and in order, as Dayne's message to ${target}. Only after a delivery actually succeeds, confirm it via markMessagesSynced {"messageIds":[<ids>],"status":"sent"}. If a delivery cannot be made (chat not identifiable, peer not connected, no route), mark it {"status":"failed","note":"<why>"} instead — never claim a send that did not happen, and never deliver the same message twice.`,
    fetchStep,
    `3. FINISH: call completeChatSync on the muse space with {"nodeId":${node.id},"status":"ok|partial|failed","note":"<one line: what was sent/received, or what blocked it>"}. Always call this, even when there was nothing to do (status "ok", note "nothing new").`,
  ];
}

async function dispatchChatSync(
  ctx: Ctx,
  node: NodeRow,
  reason: string,
  dedupeKey: string,
): Promise<{ ok: boolean; error: string | null }> {
  if (!hasAgentAuthority(ctx)) {
    return {
      ok: false,
      error:
        "Only Dayne (or Gem Quota, who Dayne granted owner tasks) can invoke his Muse agent from this hub.",
    };
  }
  const link = threadLink(node);
  if (link.court) {
    return { ok: false, error: "Court stays in Court — that chat is not synced into this hub." };
  }
  if (!link.linked && !link.peer) {
    return {
      ok: false,
      error:
        "This thread is local-only — tap Link in the thread to attach a real Muse chat first.",
    };
  }
  const task = [
    `Two-way sync (${reason}) for a chat thread in Dayne's "Muse" hub Space (slug: muse). You are Dayne's Muse agent Gang; the hub cannot reach Muse chats or other Muses directly, so you are the bridge. Work silently through the hub's actions — do not post a chat report unless something needs Dayne's decision.`,
    ``,
    ...syncInstructionsFor(node, link),
  ].join("\n\n");
  const result = await ctx.agent.spawnTask(task, {
    expectsAction: "completeChatSync",
    dedupeKey,
  });
  if (result.ok) {
    await patchNodeMeta(ctx, node.id, { syncPendingAt: new Date().toISOString() });
    await upsertWork(ctx, {
      nodeId: node.id,
      title: link.peer ? `Sync with ${link.peerLabel}` : `Sync "${node.title}"`,
      status: "working",
      detail: "Delivering queued messages and checking for new ones.",
      source: "sync",
      externalKey: `sync:${node.id}`,
    });
  }
  return result.ok ? { ok: true, error: null } : { ok: false, error: result.error };
}

// ---- Linking a local-only thread to a real Muse chat --------------------
//
// A chat started in the hub is local-only (no externalKey) until Dayne
// links it: requestChatLink spawns his agent to create a new real side
// chat for it, or to find an existing real chat by name, and the agent
// reports the real chat id back via completeChatLink. Only then does
// externalKey become muse-chat:<id> and the existing two-way sync
// (queued outbound, reply import, sync stamps) apply — the hub never
// invents a chat id, and a link that cannot be made lands as an honest
// failed state with the reason. Link state lives in node meta:
// linkState ""|pending|linked|failed, linkPendingAt, linkNonce (a
// cancelled/superseded request's late callback is refused), linkedTitle,
// linkedAt, linkNote. Unlinking records the key in the meta table so
// inventory sync does not silently re-add the chat as a fresh node;
// linking again clears that record.

const LINK_STALE_MS = 10 * 60 * 1000;

async function unlinkedChatKeys(ctx: Ctx): Promise<Set<string>> {
  const meta = await getMeta(ctx);
  try {
    const parsed = JSON.parse(meta.get("unlinked_chat_keys") ?? "[]") as unknown;
    return new Set(
      Array.isArray(parsed)
        ? parsed.filter((k): k is string => typeof k === "string")
        : [],
    );
  } catch {
    return new Set();
  }
}

async function setChatUnlinked(ctx: Ctx, canonicalKey: string, unlinked: boolean) {
  const keys = await unlinkedChatKeys(ctx);
  if (unlinked) keys.add(canonicalKey);
  else keys.delete(canonicalKey);
  await setMeta(ctx, { unlinked_chat_keys: JSON.stringify([...keys].slice(-200)) });
}

async function getMeta(ctx: Ctx): Promise<Map<string, string>> {
  const rows = await ctx.db<typeof schema>().select().from(schema.meta);
  return new Map(rows.map((r) => [r.key, r.value]));
}

async function setMeta(ctx: Ctx, entries: Record<string, string>) {
  const db = ctx.db<typeof schema>();
  for (const [key, value] of Object.entries(entries)) {
    await db
      .insert(schema.meta)
      .values({ key, value })
      .onConflictDoUpdate({ target: schema.meta.key, set: { value } });
  }
}

function parseMeta(raw: string): Record<string, unknown> {
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === "object" && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/**
 * Client-supplied meta (createNode/updateNode metaJson) may never set
 * link state: linkState/linkNonce are the pending-link credential pair,
 * and forging them would let any editor complete a link to a chat the
 * owner did not choose. Only requestChatLink/completeChatLink/unlinkChat
 * write these keys.
 */
const LINK_META_KEYS = [
  "linkState",
  "linkNonce",
  "linkPendingAt",
  "linkMode",
  "linkNote",
  "linkedTitle",
  "linkedAt",
] as const;

function clientMetaPatch(raw: string): Record<string, unknown> {
  const patch = parseMeta(raw);
  for (const key of LINK_META_KEYS) delete patch[key];
  return patch;
}

/**
 * Attach a hub thread to a real Muse chat id. Shared by completeChatLink
 * (spawned-task callback, nonce-checked) and linkChatDirect (owner-gated,
 * called by the main-chat agent who already knows the real chat id — no
 * spawn, no nonce). If that real chat already has a hub thread, this
 * local thread merges into it instead of leaving two nodes on one key.
 * Callers validate authority/nonce, peer and already-linked state first;
 * this still refuses a missing id and Court.
 */
async function applyChatLink(
  ctx: Ctx,
  thread: NodeRow,
  args: { externalKey: string; linkedTitle: string; note: string },
): Promise<{
  ok: boolean;
  nodeId: number;
  mergedIntoNodeId: number | null;
  error: string | null;
}> {
  const db = ctx.db<typeof schema>();
  if (!args.externalKey) {
    return {
      ok: false,
      nodeId: thread.id,
      mergedIntoNodeId: null,
      error: "No real chat id was reported — refusing to link without one.",
    };
  }
  const canonical = canonicalExternalKey("chat", args.externalKey);
  const linkedTitle = args.linkedTitle || thread.title;
  if (/court/i.test(linkedTitle) || /court/i.test(canonical) || threadLink(thread).court) {
    return {
      ok: false,
      nodeId: thread.id,
      mergedIntoNodeId: null,
      error: "Court stays in Court — that chat is not linked into this hub.",
    };
  }
  const meta = parseMeta(thread.meta);
  const chats = await db.select().from(schema.nodes).where(eq(schema.nodes.kind, "chat"));
  const existing = chats.find(
    (n) =>
      n.id !== thread.id &&
      n.externalKey &&
      canonicalExternalKey("chat", n.externalKey) === canonical,
  );
  await setChatUnlinked(ctx, canonical, false);
  const now = new Date().toISOString();

  if (existing) {
    // Merge: messages and tracked work move; exact duplicates of
    // already-imported messages go. Nothing else is lost.
    const targetMessages = await db
      .select({ externalKey: schema.messages.externalKey })
      .from(schema.messages)
      .where(eq(schema.messages.nodeId, existing.id));
    const targetKeys = new Set(
      targetMessages.map((m) => m.externalKey).filter((k): k is string => Boolean(k)),
    );
    const localMessages = await db
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.nodeId, thread.id));
    const duplicateIds = localMessages
      .filter((m) => m.externalKey && targetKeys.has(m.externalKey))
      .map((m) => m.id);
    if (duplicateIds.length > 0) {
      await db.delete(schema.messages).where(inArray(schema.messages.id, duplicateIds));
    }
    await db
      .update(schema.messages)
      .set({ nodeId: existing.id })
      .where(eq(schema.messages.nodeId, thread.id));
    await db
      .update(schema.workItems)
      .set({ nodeId: existing.id })
      .where(eq(schema.workItems.nodeId, thread.id));
    const targetMeta = parseMeta(existing.meta);
    await db
      .update(schema.nodes)
      .set({
        folderId: existing.folderId ?? thread.folderId,
        pinned: existing.pinned === 1 || thread.pinned === 1 ? 1 : 0,
        status: "synced",
        meta: JSON.stringify({
          ...targetMeta,
          linkState: "linked",
          linkedTitle,
          linkedAt: now,
          linkPendingAt: "",
          linkNonce: "",
          linkNote: args.note,
          mergedFromTitle: thread.title,
          lastOpenedAt: now,
        }),
        updatedAt: new Date(),
      })
      .where(eq(schema.nodes.id, existing.id));
    await db.delete(schema.nodes).where(eq(schema.nodes.id, thread.id));
    await db.insert(schema.messages).values({
      nodeId: existing.id,
      role: "system",
      body: `Merged the local hub thread “${thread.title}” into this linked chat (“${linkedTitle}”) — its messages moved here, nothing was lost. Two-way sync runs on this thread: your agent delivers messages into the real chat, replies import on sync.`,
    });
    await upsertWork(ctx, {
      nodeId: existing.id,
      title: `Link “${thread.title}”`,
      status: "done",
      detail: `Linked to “${linkedTitle}” — merged into its existing hub thread.`,
      externalKey: `link:${thread.id}`,
    });
    await refreshQueuedCount(ctx, existing.id);
    ctx.invalidateQueries();
    return { ok: true, nodeId: existing.id, mergedIntoNodeId: existing.id, error: null };
  }

  await db
    .update(schema.nodes)
    .set({
      externalKey: canonical,
      status: "synced",
      meta: JSON.stringify({
        ...meta,
        linkState: "linked",
        linkedTitle,
        linkedAt: now,
        linkPendingAt: "",
        linkNonce: "",
        linkNote: args.note,
        queuedCount: 0,
      }),
      updatedAt: new Date(),
    })
    .where(eq(schema.nodes.id, thread.id));
  await db.insert(schema.messages).values({
    nodeId: thread.id,
    role: "system",
    body: `Linked to the real Muse chat “${linkedTitle}” — two-way sync is on. Messages you send here go to your agent, who delivers them into that chat and imports the reply. Messages already here were not sent anywhere.`,
  });
  await upsertWork(ctx, {
    nodeId: thread.id,
    title: `Link “${thread.title}”`,
    status: "done",
    detail: `Linked to “${linkedTitle}” — two-way sync on.`,
    externalKey: `link:${thread.id}`,
  });
  ctx.invalidateQueries();
  return { ok: true, nodeId: thread.id, mergedIntoNodeId: null, error: null };
}

/** Strip repeated kind prefixes ("muse-chat:muse-chat:x" -> "x"). */
function stripKindPrefix(kind: string, key: string): string {
  const prefix =
    kind === "chat"
      ? "muse-chat:"
      : kind === "goal"
        ? "muse-goal:"
        : kind === "library"
          ? "muse-library:"
          : "";
  if (!prefix) return key;
  let out = key;
  while (out.startsWith(prefix)) out = out.slice(prefix.length);
  return out;
}

function canonicalExternalKey(kind: string, key: string): string {
  const bare = stripKindPrefix(kind, key);
  if (kind === "chat") return `muse-chat:${bare}`;
  if (kind === "goal") return `muse-goal:${bare}`;
  if (kind === "library") return `muse-library:${bare}`;
  return bare;
}

/**
 * One-time cleanup (2026-12-23): a sync that passed already-prefixed
 * external keys created duplicate unfiled chat nodes (227-238) shadowing
 * the filed originals (104-116) and burying the in-space chat. Merge
 * duplicates by canonical key, preserving the filed/pinned/message-rich
 * original and moving any messages across; never delete message content.
 */
async function ensureDeduped(ctx: Ctx) {
  const meta = await getMeta(ctx);
  if (meta.get("dedupe_v1") === "1") return;
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.nodes);
  const groups = new Map<string, NodeRow[]>();
  for (const row of rows) {
    if (!row.externalKey) continue;
    const key = `${row.kind}|${canonicalExternalKey(row.kind, row.externalKey)}`;
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }
  const messageRows = await db
    .select({ nodeId: schema.messages.nodeId })
    .from(schema.messages);
  const msgCount = new Map<number, number>();
  for (const m of messageRows) msgCount.set(m.nodeId, (msgCount.get(m.nodeId) ?? 0) + 1);

  for (const [key, list] of groups) {
    const canonical = key.split("|")[1] ?? "";
    if (list.length === 1) {
      const only = list[0];
      if (only && only.externalKey !== canonical) {
        await db
          .update(schema.nodes)
          .set({ externalKey: canonical })
          .where(eq(schema.nodes.id, only.id));
      }
      continue;
    }
    const ranked = [...list].sort((a, b) => {
      const score = (r: NodeRow) =>
        (r.folderId !== null ? 4 : 0) +
        (r.pinned ? 2 : 0) +
        Math.min(1, msgCount.get(r.id) ?? 0) +
        (r.archived ? -8 : 0);
      return score(b) - score(a) || a.id - b.id;
    });
    const keeper = ranked[0];
    if (!keeper) continue;
    let folderId = keeper.folderId;
    let pinned = keeper.pinned;
    for (const dupe of ranked.slice(1)) {
      if (folderId === null && dupe.folderId !== null) folderId = dupe.folderId;
      if (!pinned && dupe.pinned) pinned = 1;
      await db
        .update(schema.messages)
        .set({ nodeId: keeper.id })
        .where(eq(schema.messages.nodeId, dupe.id));
      await db
        .update(schema.milestones)
        .set({ nodeId: keeper.id })
        .where(eq(schema.milestones.nodeId, dupe.id));
      await db
        .update(schema.feedItems)
        .set({ topicId: keeper.id })
        .where(eq(schema.feedItems.topicId, dupe.id));
      await db.delete(schema.nodes).where(eq(schema.nodes.id, dupe.id));
    }
    await db
      .update(schema.nodes)
      .set({ externalKey: canonical, folderId, pinned })
      .where(eq(schema.nodes.id, keeper.id));
  }
  await setMeta(ctx, { dedupe_v1: "1" });
}

/**
 * One-time registry-drift fix (idea 226 phase 1, 2026-12-23): Space
 * identity is host + space id where known, slug otherwise — slug alone is
 * not unique across hosts (Dayne's "gang" vs Gem Quota's "gang"). Backfill
 * meta.slug/host from what the registry already proves, give the three
 * drift-fix spaces (soft-body/tits/sext, meta.slug only) their external
 * key, and label the peer Gang with its host. No space id is invented:
 * only this hub's own id is known here. User edits are never overwritten.
 */
async function ensureSpaceIdentity(ctx: Ctx) {
  const meta = await getMeta(ctx);
  if (meta.get("space_identity_v2") === "1") return;
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.nodes)
    .where(eq(schema.nodes.kind, "space"));
  for (const row of rows) {
    const m = parseMeta(row.meta);
    const slug =
      typeof m.slug === "string" && m.slug
        ? m.slug
        : typeof m.spaceSlug === "string" && m.spaceSlug
          ? m.spaceSlug
          : row.externalKey && !row.externalKey.includes(":")
            ? row.externalKey
            : "";
    const isPeerGang = row.externalKey === "peer-gang-gem-quota";
    const patch: Record<string, unknown> = {};
    if (slug && m.slug !== slug) patch.slug = slug;
    if (isPeerGang) {
      if (!m.slug) patch.slug = "gang";
      if (!m.host) patch.host = "Gem Quota";
    } else if (!m.host) {
      // Every other registry entry is one of Dayne's own spaces (disk
      // catalog / his sidebar registry); peer spaces arrive via saveSync
      // with their host set.
      patch.host = "Dayne";
    }
    if (slug === "muse" && !m.spaceId) {
      patch.spaceId = "f135c320-4f94-4fdc-a11f-d15d4d7c5072";
    }
    const externalKey =
      !row.externalKey && slug && !isPeerGang ? slug : row.externalKey;
    // The peer Gang was flipped to "missing" by an own-spaces inventory
    // sync that never contained it — that was registry drift, not a
    // disappearance (it is Gem Quota's shared Space, edit access).
    const status = isPeerGang && row.status === "missing" ? "active" : row.status;
    if (
      Object.keys(patch).length > 0 ||
      externalKey !== row.externalKey ||
      status !== row.status
    ) {
      await db
        .update(schema.nodes)
        .set({ externalKey, status, meta: JSON.stringify({ ...m, ...patch }) })
        .where(eq(schema.nodes.id, row.id));
    }
  }
  await setMeta(ctx, { space_identity_v2: "1" });
}

// One-time seed from the real build-time catalogs. Guarded by a meta flag so
// it can never reapply over user edits or a fresher agent sync.
async function ensureSeeded(ctx: Ctx) {
  const meta = await getMeta(ctx);
  if (meta.get("seeded") === "1") return;
  const db = ctx.db<typeof schema>();
  const existing = await db.select({ id: schema.nodes.id }).from(schema.nodes).limit(1);
  if (existing.length === 0) {
    const now = new Date();
    await db.insert(schema.nodes).values([
      ...SPACE_CATALOG.map((s) => ({
        kind: "space" as const,
        title: s.name,
        body: s.slug === "court" ? "" : s.description,
        status: "active",
        externalKey: s.slug,
        meta: JSON.stringify({ source: "catalog-seed" }),
        createdAt: now,
        updatedAt: now,
      })),
      ...CONNECTOR_CATALOG.map((c) => ({
        kind: "connector" as const,
        title: c.name,
        body: c.blurb,
        status: c.status,
        externalKey: c.key,
        meta: JSON.stringify({ statusAsOf: CATALOG_AS_OF, source: "catalog-seed" }),
        createdAt: now,
        updatedAt: now,
      })),
    ]);
  }
  await setMeta(ctx, {
    seeded: "1",
    catalog_as_of: CATALOG_AS_OF,
    last_sync_source: "seed",
  });
}

async function upsertExternal(
  ctx: Ctx,
  kind: schema.NodeKind,
  externalKey: string,
  fields: {
    title: string;
    body?: string;
    status?: string;
    url?: string;
    metaPatch?: Record<string, unknown>;
    /** Extra identity match (e.g. a Space known by slug before its
     * host + space id arrived) so an identity upgrade updates the
     * existing node instead of duplicating it. */
    alsoMatch?: (row: NodeRow) => boolean;
  },
): Promise<"added" | "updated"> {
  const db = ctx.db<typeof schema>();
  const canonical = canonicalExternalKey(kind, externalKey);
  const candidates = await db
    .select()
    .from(schema.nodes)
    .where(eq(schema.nodes.kind, kind));
  const row =
    candidates.find(
      (r) => r.externalKey && canonicalExternalKey(kind, r.externalKey) === canonical,
    ) ?? (fields.alsoMatch ? candidates.find(fields.alsoMatch) : undefined);
  // Empty strings in a meta patch mean "not known this sync", never
  // "clear what we knew" (host/spaceId must survive a slug-only sync).
  const metaPatch = Object.fromEntries(
    Object.entries(fields.metaPatch ?? {}).filter(([, v]) => v !== ""),
  );
  const now = new Date();
  if (!row) {
    await db.insert(schema.nodes).values({
      kind,
      externalKey: canonical,
      title: fields.title,
      body: fields.body ?? "",
      status: fields.status ?? "",
      url: fields.url ?? "",
      meta: JSON.stringify({ source: "sync", ...metaPatch }),
      createdAt: now,
      updatedAt: now,
    });
    return "added";
  }
  // Refresh catalog facts only; folder/pin/archive/notes the user set stay.
  const meta = { ...parseMeta(row.meta), ...metaPatch };
  // A sync seeing a space again must not resurrect an archive-stamped
  // history entry (e.g. the Nov 2026 Gang snapshot) back to "active".
  const status =
    row.status === "archived-history" && fields.status === "active"
      ? undefined
      : fields.status;
  await db
    .update(schema.nodes)
    .set({
      externalKey: canonical,
      title: fields.title,
      ...(fields.body !== undefined && !meta.userEditedBody ? { body: fields.body } : {}),
      ...(status !== undefined ? { status } : {}),
      ...(fields.url !== undefined && fields.url ? { url: fields.url } : {}),
      meta: JSON.stringify(meta),
      updatedAt: now,
    })
    .where(eq(schema.nodes.id, row.id));
  return "updated";
}

// Versioned connector metadata refresh. This adds capability direction and
// risk metadata without changing a user's live connection status, folders,
// pins, archives or edited descriptions. Status is only changed by an
// inventory callback that actually checked the account.
async function ensureConnectorCatalog(ctx: Ctx) {
  const meta = await getMeta(ctx);
  const marker = `connector_catalog_v${CONNECTOR_CATALOG_VERSION}`;
  if (meta.get(marker) === "1") return;
  const db = ctx.db<typeof schema>();
  for (const connector of CONNECTOR_CATALOG) {
    const [existing] = await db.select().from(schema.nodes).where(
      and(eq(schema.nodes.kind, "connector"), eq(schema.nodes.externalKey, connector.key)),
    ).limit(1);
    const existingMeta = existing ? parseMeta(existing.meta) : {};
    const inbound = connector.directions.includes("inbound")
      ? connector.capabilities.filter((cap) =>
          /^(search|read|watch|list|free-busy|lookup|receive|monitor|compare|track|trigger|subscribe|poll|ingest|import)/.test(cap),
        )
      : [];
    const outbound = connector.directions.includes("outbound")
      ? connector.capabilities.filter((cap) =>
          /^(draft|send|reply|forward|create|update|edit|publish|purchase|cancel|book|share|append|commit|review|merge|deploy|promote|rollback|refund|charge|schedule|moderate|approve|submit|control|prepare|invite|request|authorise|authorize|notify|comment|manage)/.test(cap),
        )
      : [];
    const body = [
      connector.blurb,
      `Inbound: ${inbound.length ? inbound.join(", ") : "not catalogued"}.`,
      `Outbound: ${outbound.length ? outbound.join(", ") : "not catalogued"}.`,
      `Availability: ${connector.availability.replaceAll("-", " ")}; verify in the live account.`,
      `Risk class: ${connector.risk.replaceAll("-", " ")}.`,
    ].join("\n");
    await upsertExternal(ctx, "connector", connector.key, {
      title: connector.name,
      body,
      ...(!existing ? { status: connector.status } : {}),
      metaPatch: {
        catalogVersion: CONNECTOR_CATALOG_VERSION,
        directions: connector.directions,
        capabilities: connector.capabilities,
        availability: connector.availability,
        risk: connector.risk,
        statusSource: existingMeta.statusSource ?? connector.statusSource,
        ...(existingMeta.statusAsOf
          ? { statusAsOf: existingMeta.statusAsOf }
          : connector.statusSource === "reported-at-build"
            ? { statusAsOf: "2026-12-22" }
            : {}),
      },
    });
  }
  await setMeta(ctx, { [marker]: "1" });
}

// ---- Files snapshot (read-only v1, idea 226 phase 2) ---------------------
//
// The Space runtime is isolated from the VM, so Files is an agent-pushed
// snapshot, never live disk access. Allowlist roots only (~/workspace,
// ~/memory); secrets are excluded by the scanning agent AND re-filtered
// here on ingest, because a filename alone can leak (Nyx review). A
// refresh inserts a new snapshot version, flips the meta pointer, then
// deletes the old rows — readers see one complete snapshot or the last
// good one, never a half-swapped tree. No file content is stored by the
// snapshot; previews are fetched explicitly per file, text only, capped.

const FILES_ROOTS = ["workspace", "memory"] as const;

const SECRET_SEGMENT_RE =
  /^(\.env.*|\.ssh|\.aws|\.gnupg|\.netrc|id_rsa.*|id_ed25519.*|.*credential.*|.*\.pem|.*\.key|.*\.p12|.*secret.*|.*password.*|.*passwd.*|.*token.*|auth\.json|\.npmrc|\.git-credentials)$/i;

function isSecretPath(path: string): boolean {
  return path.split("/").some((seg) => SECRET_SEGMENT_RE.test(seg));
}

interface FileEntryIn {
  path: string;
  type: "dir" | "file" | "symlink";
  size: number | null;
  mtime: string | null;
}

/** Validate + normalise one snapshot entry; null = rejected. */
function cleanFileEntry(raw: FileEntryIn): (FileEntryIn & { parent: string; name: string }) | null {
  const path = raw.path.replace(/^~?\//, "").replace(/\/+$/, "");
  const segments = path.split("/");
  if (segments.length < 1 || segments.some((s) => !s || s === "." || s === "..")) return null;
  if (!(FILES_ROOTS as readonly string[]).includes(segments[0] ?? "")) return null;
  if (isSecretPath(path)) return null;
  return {
    path,
    type: raw.type,
    size: raw.type === "file" && typeof raw.size === "number" && raw.size >= 0 ? Math.round(raw.size) : null,
    mtime: raw.mtime && !Number.isNaN(new Date(raw.mtime).getTime()) ? raw.mtime : null,
    parent: segments.slice(0, -1).join("/"),
    name: segments[segments.length - 1] ?? path,
  };
}

async function insertFileEntries(
  ctx: Ctx,
  version: number,
  entries: Array<FileEntryIn & { parent: string; name: string }>,
) {
  const db = ctx.db<typeof schema>();
  for (let i = 0; i < entries.length; i += 200) {
    await db.insert(schema.fileEntries).values(
      entries.slice(i, i + 200).map((e) => ({
        version,
        path: e.path,
        parent: e.parent,
        name: e.name,
        type: e.type,
        size: e.size,
        mtime: e.mtime,
      })),
    );
  }
}

async function ensureFilesSeeded(ctx: Ctx) {
  const meta = await getMeta(ctx);
  if (meta.get("files_seeded") === "1") return;
  const db = ctx.db<typeof schema>();
  const existing = await db
    .select({ id: schema.fileEntries.id })
    .from(schema.fileEntries)
    .limit(1);
  if (existing.length === 0) {
    const entries = FILES_SEED_ENTRIES.map(([path, type, size, mtime]) =>
      cleanFileEntry({ path, type, size, mtime }),
    ).filter((e): e is NonNullable<typeof e> => e !== null);
    // Root rows so the tree has explicit tops.
    for (const root of FILES_ROOTS) {
      if (!entries.some((e) => e.path === root)) {
        entries.push({ path: root, type: "dir", size: null, mtime: null, parent: "", name: root });
      }
    }
    await insertFileEntries(ctx, 1, entries);
    await setMeta(ctx, {
      files_version: "1",
      files_as_of: FILES_SEED_AS_OF,
      files_source: FILES_SEED_SOURCE,
      files_totals: JSON.stringify(FILES_SEED_TOTALS),
      files_roots: JSON.stringify(FILES_SEED_ROOTS),
      files_refresh_pending_at: "",
      files_last_error: "",
    });
  }
  await setMeta(ctx, { files_seeded: "1" });
}

const PREVIEW_TEXT_EXTS = new Set([
  "md", "txt", "json", "jsonl", "ts", "tsx", "js", "jsx", "mjs", "cjs",
  "css", "html", "htm", "py", "sh", "bash", "zsh", "toml", "yaml", "yml",
  "xml", "csv", "tsv", "sql", "rs", "go", "java", "c", "h", "cpp", "hpp",
  "rb", "php", "swift", "kt", "lua", "ini", "cfg", "conf", "log", "env.example",
  "gitignore", "dockerignore", "svg",
]);
const PREVIEW_MAX_BYTES = 512 * 1024;

function previewRefusal(entry: { path: string; type: string; size: number | null }): string | null {
  if (entry.type === "dir") return "Folders don't have previews — open it to browse inside.";
  if (entry.type === "symlink") return "Symlinks aren't previewed (the target could point outside the allowlist roots).";
  if (isSecretPath(entry.path)) return "That path matches the secret exclusion list and is never previewed.";
  const name = entry.path.split("/").pop() ?? "";
  const ext = name.includes(".") ? name.split(".").slice(1).join(".").toLowerCase() : "";
  const bareExt = name.split(".").pop()?.toLowerCase() ?? "";
  if (!PREVIEW_TEXT_EXTS.has(ext) && !PREVIEW_TEXT_EXTS.has(bareExt) && !/^(readme|license|makefile|dockerfile)$/i.test(name)) {
    return "Only text files get previews in v1 — this looks binary or unknown.";
  }
  if (entry.size !== null && entry.size > PREVIEW_MAX_BYTES) {
    return `Too large to preview (${Math.round(entry.size / 1024)} KB; cap ${PREVIEW_MAX_BYTES / 1024} KB).`;
  }
  return null;
}

// Shared inventory-sync spawn: manual (Settings button) and automatic
// (stale-catalog check on open + daily schedule) both land here so the
// agent brief and pending stamp never drift apart.
async function spawnInventorySync(
  ctx: Ctx,
  origin: "manual" | "automatic",
): Promise<{ ok: boolean; error: string | null }> {
  await ensureSeeded(ctx);
  const task = [
    origin === "manual"
      ? `Dayne pressed "Sync from Muse" in his "Muse" hub Space (slug: muse). Inventory his real Muse workspace and push it into the hub.`
      : `Automatic sync from Dayne's "Muse" hub Space (slug: muse): the catalog is over a day old. Inventory his real Muse workspace and push it into the hub.`,
    ``,
    `Gather, from your own tools and records:`,
    `1. spaces: every Space he has — slug, name, description (leave Court's description blank; its detail stays in Court). Set host to "Dayne" for his own Spaces; for shared/peer Spaces set host to whose side it lives on (e.g. "Gem Quota") and include spaceId when you know it: slug alone is not unique across hosts, and identity is host + space id where known.`,
    `2. chats: his recent Muse chats/side chats, including connection chats with other Muses/people — a stable externalKey per chat (the real chat id whenever you have it; two-way message delivery depends on identifying the exact chat later, so never invent an id — fall back to a slug of the title only when no id exists), title. Cap at the 50 most recent. Skip Court.`,
    `3. goals: his tracked goals — stable externalKey, title, status, and a one-line body if known.`,
    `4. connectors: each connector you can verify — key (lowercase, hyphenated), status "connected" or "not-connected", directions ["inbound","outbound"] as actually supported, capabilities as exact operations you tested/confirmed, and scopes/limits if available. Never infer write permission from read permission. Only report live status after checking it; omit unknowns.`,
    `5. library: saved library items you can enumerate — stable externalKey, title, url if any. Cap at 50.`,
    ``,
    `Then call the saveSync action of the muse space ONCE with arguments shaped exactly like:`,
    `{"spaces":[{"slug":"...","name":"...","description":"...","host":"...","spaceId":"..."}],"chats":[{"externalKey":"...","title":"..."}],"goals":[{"externalKey":"...","title":"...","status":"active","body":"..."}],"connectors":[{"key":"gmail","status":"connected","directions":["inbound","outbound"],"capabilities":["search","read","draft","send"],"scopeSummary":"read mail; send requires approval","verificationNote":"checked in live connector settings"}],"library":[{"externalKey":"...","title":"...","url":"..."}]}`,
    `Omit any section you could not verify rather than guessing. The hub upserts by slug/externalKey and preserves Dayne's folders, pins and archives, so a full list is safe.`,
  ].join("\n");
  const result = await ctx.agent.spawnTask(task, {
    expectsAction: "saveSync",
    dedupeKey: `muse-sync-${new Date().toISOString().slice(0, 13)}`,
  });
  if (!result.ok) return { ok: false, error: result.error };
  await setMeta(ctx, { sync_pending_at: new Date().toISOString() });
  ctx.invalidateQueries();
  return { ok: true, error: null };
}

export const Actions = {
  getState: defineAction({
    description:
      "Loads the whole Muse hub: folder tree, every node (spaces, chats, ideas, goals, connectors, library, feed topics), feed items, milestones and sync provenance.",
    request: z.object({}),
    response: z.object({
      folders: z.array(folderOut),
      nodes: z.array(nodeOut),
      feedItems: z.array(feedItemOut),
      milestones: z.array(milestoneOut),
      workItems: z.array(workOut),
      drawerOrder: z.object({
        muse: z.array(z.string()),
        space: z.array(z.string()),
      }),
      layoutOrders: z.record(z.string(), z.array(z.string())),
      drawerHidden: z.array(z.string()),
      drawerSpecial: z.object({
        collapsed: z.object({ chat: z.boolean(), space: z.boolean() }),
        hiddenChatIds: z.array(z.number()),
        hiddenSpaceIds: z.array(z.number()),
        chatOrder: z.array(z.number()),
        spaceOrder: z.array(z.number()),
      }),
      drawerItems: z.array(
        z.object({
          id: z.number(),
          kind: z.enum(schema.DRAWER_ITEM_KINDS),
          text: z.string(),
          targetType: z.string(),
          targetRef: z.string(),
          icon: z.string(),
          sort: z.number(),
        }),
      ),
      sync: z.object({
        catalogAsOf: z.string(),
        lastSyncAt: z.string().nullable(),
        lastSyncSource: z.string(),
        syncPendingAt: z.string().nullable(),
        lastChatSyncAt: z.string().nullable(),
        chatSyncPendingAt: z.string().nullable(),
        pendingOutbound: z.number(),
        linkedChats: z.number(),
        peerChats: z.number(),
        filesEntries: z.number(),
        filesAsOf: z.string().nullable(),
      }),
    }),
    async handler(ctx) {
      await ensureSeeded(ctx);
      await ensureConnectorCatalog(ctx);
      await ensureDeduped(ctx);
      await ensureSpaceIdentity(ctx);
      await ensureFilesSeeded(ctx);
      const db = ctx.db<typeof schema>();
      const [folderRows, nodeRows, feedRows, milestoneRows, workRows, drawerItemRows, meta] = await Promise.all([
        db.select().from(schema.folders).orderBy(asc(schema.folders.sort), asc(schema.folders.name)),
        db.select().from(schema.nodes).orderBy(desc(schema.nodes.pinned), desc(schema.nodes.updatedAt)),
        db
          .select()
          .from(schema.feedItems)
          .orderBy(desc(schema.feedItems.fetchedAt), desc(schema.feedItems.id))
          .limit(300),
        db.select().from(schema.milestones).orderBy(asc(schema.milestones.sort), asc(schema.milestones.id)),
        db
          .select()
          .from(schema.workItems)
          .orderBy(desc(schema.workItems.updatedAt), desc(schema.workItems.id))
          .limit(80),
        db
          .select()
          .from(schema.drawerItems)
          .orderBy(asc(schema.drawerItems.sort), asc(schema.drawerItems.id)),
        getMeta(ctx),
      ]);
      return {
        folders: folderRows.map((f) => ({
          id: f.id,
          parentId: f.parentId,
          name: f.name,
          color: f.color,
          sort: f.sort,
        })),
        nodes: await Promise.all(
          nodeRows.map(async (row) => {
            const meta = parseMeta(row.meta);
            const resolve = async (key: unknown) => {
              if (typeof key !== "string" || !key) return null;
              try {
                return await ctx.blobs.getUrl(key);
              } catch {
                return null;
              }
            };
            return toNode(row, {
              thumbUrl: await resolve(meta.thumbBlobKey),
              iconUrl: await resolve(meta.iconBlobKey),
            });
          }),
        ),
        feedItems: feedRows.map((f) => ({
          id: f.id,
          topicId: f.topicId,
          title: f.title,
          url: f.url,
          source: f.source,
          snippet: f.snippet,
          publishedAt: f.publishedAt,
          state: f.state,
          sort: f.sort,
          tileW: f.tileW,
          tileH: f.tileH,
          fetchedAt: f.fetchedAt.toISOString(),
        })),
        milestones: milestoneRows.map((m) => ({
          id: m.id,
          nodeId: m.nodeId,
          title: m.title,
          done: m.done === 1,
        })),
        workItems: workRows.map(toWork),
        drawerOrder: drawerOrderFromMeta(meta),
        drawerHidden: drawerHiddenFromMeta(meta),
        drawerSpecial: drawerSpecialFromMeta(meta),
        layoutOrders: layoutOrdersFromMeta(meta),
        drawerItems: drawerItemRows.map((r) => ({
          id: r.id,
          kind: r.kind,
          text: r.text,
          targetType: r.targetType,
          targetRef: r.targetRef,
          icon: r.icon,
          sort: r.sort,
        })),
        sync: {
          catalogAsOf: meta.get("catalog_as_of") ?? CATALOG_AS_OF,
          lastSyncAt: meta.get("last_sync_at") ?? null,
          lastSyncSource: meta.get("last_sync_source") ?? "seed",
          syncPendingAt: meta.get("sync_pending_at") ?? null,
          lastChatSyncAt: meta.get("last_chat_sync_at") ?? null,
          chatSyncPendingAt: meta.get("chat_sync_pending_at") ?? null,
          pendingOutbound: (await queuedMessages(ctx)).length,
          linkedChats: nodeRows.filter(
            (n) => n.kind === "chat" && threadLink(n).linked && !threadLink(n).court,
          ).length,
          peerChats: nodeRows.filter((n) => n.kind === "chat" && threadLink(n).peer).length,
          filesEntries: await (async () => {
            const version = Number(meta.get("files_version") ?? "0") || 0;
            if (version <= 0) return 0;
            const rows = await db
              .select({ id: schema.fileEntries.id })
              .from(schema.fileEntries)
              .where(eq(schema.fileEntries.version, version));
            return rows.length;
          })(),
          filesAsOf: meta.get("files_as_of") ?? null,
        },
      };
    },
  }),

  // ---- Folders -----------------------------------------------------------

  createFolder: defineAction({
    description: "Creates a folder, optionally nested inside another folder.",
    request: z.object({
      name: z.string().trim().min(1).max(80),
      parentId: z.number().int().nullable().default(null),
      color: z.string().max(20).default(""),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      // New folders append after their siblings in drawer order.
      const siblings = (await db.select().from(schema.folders)).filter(
        (f) => f.parentId === args.parentId,
      );
      const sort = siblings.reduce((max, f) => Math.max(max, f.sort), 0) + 10;
      const [row] = await db
        .insert(schema.folders)
        .values({ name: args.name, parentId: args.parentId, color: args.color, sort })
        .returning({ id: schema.folders.id });
      if (!row) throw new Error("Folder was not created.");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  updateFolder: defineAction({
    description: "Renames a folder, recolours it, or moves it under a different parent folder (null = top level).",
    request: z.object({
      id: z.number().int(),
      name: z.string().trim().min(1).max(80).optional(),
      color: z.string().max(20).optional(),
      parentId: z.number().int().nullable().optional(),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      if (args.parentId !== undefined && args.parentId !== null) {
        // Reject cycles: the new parent must not be the folder or a descendant.
        const all = await db.select().from(schema.folders);
        const parentOf = new Map(all.map((f) => [f.id, f.parentId]));
        let cur: number | null = args.parentId;
        while (cur !== null) {
          if (cur === args.id) throw new Error("A folder can't be moved inside itself.");
          cur = parentOf.get(cur) ?? null;
        }
      }
      // Moving to a new parent appends after the new siblings, so the
      // folder doesn't land at a stale drawer position.
      let sortPatch: { sort: number } | Record<string, never> = {};
      if (args.parentId !== undefined) {
        const all = await db.select().from(schema.folders);
        const current = all.find((f) => f.id === args.id);
        if (current && current.parentId !== args.parentId) {
          const siblings = all.filter(
            (f) => f.parentId === args.parentId && f.id !== args.id,
          );
          sortPatch = {
            sort: siblings.reduce((max, f) => Math.max(max, f.sort), 0) + 10,
          };
        }
      }
      await db
        .update(schema.folders)
        .set({
          ...(args.name !== undefined ? { name: args.name } : {}),
          ...(args.color !== undefined ? { color: args.color } : {}),
          ...(args.parentId !== undefined ? { parentId: args.parentId } : {}),
          ...sortPatch,
          updatedAt: new Date(),
        })
        .where(eq(schema.folders.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteFolder: defineAction({
    description:
      "Deletes a folder; its subfolders and filed items move up to the folder's parent (or top level) — nothing inside is deleted.",
    request: z.object({ id: z.number().int() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [folder] = await db
        .select()
        .from(schema.folders)
        .where(eq(schema.folders.id, args.id))
        .limit(1);
      if (!folder) return { ok: true };
      await db
        .update(schema.folders)
        .set({ parentId: folder.parentId })
        .where(eq(schema.folders.parentId, args.id));
      await db
        .update(schema.nodes)
        .set({ folderId: folder.parentId })
        .where(eq(schema.nodes.folderId, args.id));
      await db.delete(schema.folders).where(eq(schema.folders.id, args.id));
      // Sidebar shortcuts to the deleted folder would dangle — remove them.
      await db
        .delete(schema.drawerItems)
        .where(
          and(
            eq(schema.drawerItems.kind, "shortcut"),
            eq(schema.drawerItems.targetType, "folder"),
            eq(schema.drawerItems.targetRef, String(args.id)),
          ),
        );
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  // ---- Nodes (every kind of item) ----------------------------------------

  createNode: defineAction({
    description:
      "Creates an item of any kind (chat, idea, goal, library entry, feed topic, space or connector) optionally filed in a folder.",
    request: z.object({
      kind: kindSchema,
      title: z.string().trim().min(1).max(200),
      body: z.string().max(20000).default(""),
      status: z.string().max(40).default(""),
      url: z.string().max(2000).default(""),
      folderId: z.number().int().nullable().default(null),
      metaJson: z.string().max(4000).default("{}"),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [row] = await db
        .insert(schema.nodes)
        .values({
          kind: args.kind,
          title: args.title,
          body: args.body,
          status: args.status,
          url: args.url,
          folderId: args.folderId,
          meta: JSON.stringify({
            ...clientMetaPatch(args.metaJson),
            ...(args.kind === "chat"
              ? { lastOpenedAt: new Date().toISOString() }
              : {}),
          }),
        })
        .returning({ id: schema.nodes.id });
      if (!row) throw new Error("Item was not created.");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  updateNode: defineAction({
    description:
      "Updates an item: title, notes, status, link, pin, archive, folder placement (null = unfiled), or merges kind-specific meta fields.",
    request: z.object({
      id: z.number().int(),
      title: z.string().trim().min(1).max(200).optional(),
      body: z.string().max(20000).optional(),
      status: z.string().max(40).optional(),
      url: z.string().max(2000).optional(),
      pinned: z.boolean().optional(),
      archived: z.boolean().optional(),
      folderId: z.number().int().nullable().optional(),
      metaJson: z.string().max(4000).optional(),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [row] = await db
        .select()
        .from(schema.nodes)
        .where(eq(schema.nodes.id, args.id))
        .limit(1);
      if (!row) throw new Error("That item no longer exists.");
      const meta = parseMeta(row.meta);
      if (args.metaJson !== undefined) Object.assign(meta, clientMetaPatch(args.metaJson));
      if (args.body !== undefined) meta.userEditedBody = true;
      // Court's description is never stored here, even if typed in.
      const body =
        row.kind === "space" && row.externalKey === "court" ? "" : args.body;
      await db
        .update(schema.nodes)
        .set({
          ...(args.title !== undefined ? { title: args.title } : {}),
          ...(body !== undefined ? { body } : {}),
          ...(args.status !== undefined ? { status: args.status } : {}),
          ...(args.url !== undefined ? { url: args.url } : {}),
          ...(args.pinned !== undefined ? { pinned: args.pinned ? 1 : 0 } : {}),
          ...(args.archived !== undefined ? { archived: args.archived ? 1 : 0 } : {}),
          ...(args.folderId !== undefined ? { folderId: args.folderId } : {}),
          meta: JSON.stringify(meta),
          updatedAt: new Date(),
        })
        .where(eq(schema.nodes.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteNode: defineAction({
    description: "Permanently deletes an item and its messages, milestones or feed items.",
    request: z.object({ id: z.number().int() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.messages).where(eq(schema.messages.nodeId, args.id));
      await db.delete(schema.milestones).where(eq(schema.milestones.nodeId, args.id));
      await db.delete(schema.feedItems).where(eq(schema.feedItems.topicId, args.id));
      await db.delete(schema.nodes).where(eq(schema.nodes.id, args.id));
      // Sidebar shortcuts to the deleted item would dangle — remove them.
      await db
        .delete(schema.drawerItems)
        .where(
          and(
            eq(schema.drawerItems.kind, "shortcut"),
            eq(schema.drawerItems.targetType, "node"),
            eq(schema.drawerItems.targetRef, String(args.id)),
          ),
        );
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  // ---- Chat ---------------------------------------------------------------

  getThread: defineAction({
    description:
      "Loads one chat thread: messages oldest first, plus its tracked work items (agent tasks, edits, builds) newest-updated first.",
    request: z.object({ nodeId: z.number().int() }),
    response: z.object({
      workItems: z.array(workOut),
      messages: z.array(
        z.object({
          id: z.number(),
          role: z.enum(["user", "assistant", "system"]),
          body: z.string(),
          kind: z.enum(["text", "questionnaire", "work"]),
          payload: z.string(),
          imported: z.boolean(),
          state: z.enum(["done", "pending", "failed"]),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const rows = await ctx
        .db<typeof schema>()
        .select()
        .from(schema.messages)
        .where(eq(schema.messages.nodeId, args.nodeId))
        .orderBy(asc(schema.messages.createdAt), asc(schema.messages.id))
        .limit(1000);
      const workRows = await ctx
        .db<typeof schema>()
        .select()
        .from(schema.workItems)
        .where(eq(schema.workItems.nodeId, args.nodeId))
        .orderBy(desc(schema.workItems.updatedAt), desc(schema.workItems.id))
        .limit(50);
      return {
        workItems: workRows.map(toWork),
        messages: rows.map((m) => ({
          id: m.id,
          role: m.role,
          body: m.body,
          kind: m.kind,
          payload: m.payload,
          imported: m.imported === 1,
          state: m.state,
          createdAt: m.createdAt.toISOString(),
        })),
      };
    },
  }),

  sendMessage: defineAction({
    description:
      "Sends a chat message — always to Dayne's full Muse agent (tools, memory, connectors, space editing); there is no fast/model mode and no send-mode toggle. Routing is automatic by thread: a local thread hands the conversation to the agent, who replies in-thread via appendAgentReply; a thread linked to a real Muse chat, or a peer thread with another Muse, queues the message for the agent to deliver two-way (into the real chat / to the peer) and import any reply. Only Dayne (or Gem Quota, granted owner tasks) can invoke the agent this way.",
    request: z.object({
      nodeId: z.number().int(),
      text: z.string().trim().min(1).max(20000),
    }),
    response: z.object({ ok: z.boolean(), pending: z.boolean(), error: z.string().nullable() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [thread] = await db
        .select()
        .from(schema.nodes)
        .where(eq(schema.nodes.id, args.nodeId))
        .limit(1);
      if (!thread || thread.kind !== "chat") throw new Error("That chat no longer exists.");
      const link = threadLink(thread);
      // Every send invokes the full agent now, so the authority gate
      // applies to all of them — checked before anything is stored, so
      // a refused send leaves no orphan message (and nothing queued
      // for a later sync to deliver as Dayne's).
      requireAgentAuthority(ctx);
      // Linked/peer threads deliver through the agent bridge; a Court
      // thread is never delivered or synced out of this hub — the
      // agent just replies in-thread like a local chat.
      const deliver = (link.linked || Boolean(link.peer)) && !link.court;
      const [sent] = await db
        .insert(schema.messages)
        .values({
          nodeId: args.nodeId,
          role: "user",
          body: args.text,
          payload: JSON.stringify(
            deliver
              ? { origin: "space", syncState: "queued" }
              : { origin: "space", syncState: "local" },
          ),
        })
        .returning({ id: schema.messages.id });
      const titlePatch =
        thread.title === "New chat"
          ? { title: args.text.slice(0, 60) }
          : {};
      await db
        .update(schema.nodes)
        .set({ ...titlePatch, updatedAt: new Date() })
        .where(eq(schema.nodes.id, args.nodeId));

      if (deliver) {
        await refreshQueuedCount(ctx, args.nodeId);
        const r = await dispatchChatSync(
          ctx,
          thread,
          link.peer ? `message to ${link.peerLabel}` : "message to linked chat",
          `muse-send-${args.nodeId}-${sent?.id ?? Date.now()}`,
        );
        ctx.invalidateQueries();
        // The message stays queued even if dispatch failed; Sync now retries.
        return r.ok
          ? { ok: true, pending: true, error: null }
          : {
              ok: true,
              pending: true,
              error: `Queued, but delivery couldn't start: ${r.error}. It will go on the next sync.`,
            };
      }

      const history = await db
        .select()
        .from(schema.messages)
        .where(eq(schema.messages.nodeId, args.nodeId))
        .orderBy(desc(schema.messages.createdAt), desc(schema.messages.id))
        .limit(24);
      const transcript = history
        .reverse()
        .filter((m) => m.state === "done" && (m.body || m.kind !== "text"))
        .map((m) =>
          m.kind !== "text"
            ? `${m.role === "user" ? "Dayne" : "Muse"}: ${cardSummary(m.kind, m.payload)}`
            : `${m.role === "user" ? "Dayne" : "Muse"}: ${m.body}`,
        )
        .join("\n\n");

      // Local thread: hand the conversation to the full agent.
      const [pending] = await db
        .insert(schema.messages)
        .values({ nodeId: args.nodeId, role: "assistant", body: "", state: "pending" })
        .returning({ id: schema.messages.id });
      const messageId = pending?.id ?? 0;
      await upsertWork(ctx, {
        nodeId: args.nodeId,
        title: args.text.slice(0, 90),
        status: "working",
        detail: "Agent is on it — full Muse privileges, including edits.",
        source: "agent",
        externalKey: `msg:${messageId}`,
      });
      const task = [
        `Dayne is chatting with you inside his "Muse" hub Space (slug: muse), thread "${thread.title}" (node ${args.nodeId}). This is a real Muse chat with him, not a sandbox.`,
        FULL_PRIVILEGE_INSTRUCTIONS,
        `Act on his latest message: answer it, and if it asks for an edit, a build, a send or any other action, do that work now. When your reply is ready, save it by calling the appendAgentReply action of the muse space with arguments {"nodeId": ${args.nodeId}, "messageId": ${messageId}, "reply": "<your full reply text in Markdown>"}. That callback is how the reply reaches the thread; do not just answer in this task.`,
        CARD_INSTRUCTIONS,
        WORK_INSTRUCTIONS,
        ``,
        `Thread so far:`,
        transcript,
      ].join("\n");
      const result = await ctx.agent.spawnTask(task, {
        expectsAction: "appendAgentReply",
        dedupeKey: `muse-chat-${args.nodeId}-${messageId}`,
      });
      if (!result.ok) {
        await db
          .update(schema.messages)
          .set({ state: "failed", body: `Agent task couldn't start: ${result.error}` })
          .where(eq(schema.messages.id, messageId));
        await upsertWork(ctx, {
          nodeId: args.nodeId,
          title: args.text.slice(0, 90),
          status: "failed",
          detail: `Agent task couldn't start: ${result.error}`,
          externalKey: `msg:${messageId}`,
        });
        ctx.invalidateQueries();
        return { ok: false, pending: false, error: result.error };
      }
      ctx.invalidateQueries();
      return { ok: true, pending: true, error: null };
    },
  }),

  appendAgentReply: defineAction({
    description:
      "Callback for agent chat: saves the agent's Markdown reply into the thread (filling the pending placeholder), converts any fenced questionnaire/work blocks — or cardKind/cardJson — into answerable response cards, and closes the tracked-work row for this reply.",
    request: z.object({
      nodeId: z.number().int(),
      messageId: z.number().int(),
      reply: z.string().min(1).max(60000),
      cardKind: z.enum(["questionnaire", "work"]).optional(),
      cardJson: z.string().max(20000).optional(),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      // Fenced ```questionnaire / ```work JSON blocks become response
      // cards and are stripped from the visible reply text.
      const cards: Array<{ kind: "questionnaire" | "work"; card: Record<string, unknown> }> = [];
      const replyText = args.reply
        .replace(/```(questionnaire|work)\s*\n([\s\S]*?)```/g, (_m, kind: string, json: string) => {
          const card = parseMeta(json.trim());
          if (typeof card.title === "string" && card.title) {
            cards.push({ kind: kind as "questionnaire" | "work", card });
            return "";
          }
          return _m;
        })
        .trim();
      if (args.cardKind && args.cardJson) {
        const card = parseMeta(args.cardJson);
        if (typeof card.title === "string" && card.title) {
          cards.push({ kind: args.cardKind, card });
        }
      }
      const body = replyText || (cards.length > 0 ? "See below 👇" : args.reply);
      const [pending] = await db
        .select()
        .from(schema.messages)
        .where(eq(schema.messages.id, args.messageId))
        .limit(1);
      if (pending && pending.nodeId === args.nodeId) {
        await db
          .update(schema.messages)
          .set({ body, state: "done" })
          .where(eq(schema.messages.id, args.messageId));
      } else {
        await db.insert(schema.messages).values({
          nodeId: args.nodeId,
          role: "assistant",
          body,
        });
      }
      for (const { kind, card } of cards) {
        card.status = kind === "work" ? "proposed" : "open";
        card.createdBy = "agent";
        if (kind === "questionnaire" && card.sendTo === undefined) {
          card.sendTo = "agent";
        }
        const [cardRow] = await db
          .insert(schema.messages)
          .values({
            nodeId: args.nodeId,
            role: "assistant",
            body: String(card.title),
            kind,
            payload: JSON.stringify(card),
          })
          .returning({ id: schema.messages.id });
        if (kind === "work" && cardRow) {
          await upsertWork(ctx, {
            nodeId: args.nodeId,
            title: String(card.title).slice(0, 200),
            status: "proposed",
            detail:
              typeof card.summary === "string"
                ? card.summary.slice(0, 1000)
                : "Proposed by Muse — Accept or Deny in the thread.",
            source: "card",
            externalKey: `card:${cardRow.id}`,
          });
        }
      }
      // Close this reply's tracked-work row unless the agent already
      // reported a terminal/blocked state for it.
      const [workRow] = await db
        .select()
        .from(schema.workItems)
        .where(eq(schema.workItems.externalKey, `msg:${args.messageId}`))
        .limit(1);
      if (workRow && (workRow.status === "working" || workRow.status === "queued")) {
        await upsertWork(ctx, {
          nodeId: args.nodeId,
          title: workRow.title,
          status: cards.some((c) => c.kind === "questionnaire") ? "blocked" : "done",
          detail: cards.some((c) => c.kind === "questionnaire")
            ? "Waiting on your answers in the thread."
            : "Replied in thread.",
          externalKey: `msg:${args.messageId}`,
        });
      }
      await db
        .update(schema.nodes)
        .set({ updatedAt: new Date() })
        .where(eq(schema.nodes.id, args.nodeId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  startChatAbout: defineAction({
    description:
      "Starts a new chat thread about an existing item (idea, goal, space, library entry…), seeded with its details, and hands it straight to Dayne's full agent (chat is always agent — no fast/model mode).",
    request: z.object({
      nodeId: z.number().int(),
      prompt: z.string().trim().max(4000).default(""),
    }),
    response: z.object({ chatId: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [source] = await db
        .select()
        .from(schema.nodes)
        .where(eq(schema.nodes.id, args.nodeId))
        .limit(1);
      if (!source) throw new Error("That item no longer exists.");
      requireAgentAuthority(ctx);
      const [chat] = await db
        .insert(schema.nodes)
        .values({
          kind: "chat",
          title: source.title.slice(0, 60),
          folderId: source.folderId,
          meta: JSON.stringify({
            aboutNodeId: source.id,
            aboutKind: source.kind,
            lastOpenedAt: new Date().toISOString(),
          }),
        })
        .returning({ id: schema.nodes.id });
      if (!chat) throw new Error("Chat was not created.");
      const seed = [
        `About this ${source.kind.replace("_", " ")}: "${source.title}"`,
        source.body ? source.body : "",
        source.url ? `Link: ${source.url}` : "",
        args.prompt,
      ]
        .filter(Boolean)
        .join("\n\n");
      // Reuse sendMessage's machinery by inserting + dispatching inline.
      await db.insert(schema.messages).values({ nodeId: chat.id, role: "user", body: seed });
      const [pending] = await db
        .insert(schema.messages)
        .values({ nodeId: chat.id, role: "assistant", body: "", state: "pending" })
        .returning({ id: schema.messages.id });
      const messageId = pending?.id ?? 0;
      await upsertWork(ctx, {
        nodeId: chat.id,
        title: `${source.title}`.slice(0, 90),
        status: "working",
        detail: `Agent working on this ${source.kind.replace("_", " ")}.`,
        source: "agent",
        externalKey: `msg:${messageId}`,
      });
      const result = await ctx.agent.spawnTask(
        [
          `Dayne started a chat in his "Muse" hub Space (slug: muse, thread node ${chat.id}) about a ${source.kind}: "${source.title}".`,
          FULL_PRIVILEGE_INSTRUCTIONS,
          `Act on it. If it is an idea he wants built, build it (including creating/editing Spaces) or start the work and report what you did; if it is a question, answer it.`,
          `Save your reply by calling the appendAgentReply action of the muse space with arguments {"nodeId": ${chat.id}, "messageId": ${messageId}, "reply": "<your full reply text in Markdown>"}.`,
          CARD_INSTRUCTIONS,
          WORK_INSTRUCTIONS,
          ``,
          seed,
        ].join("\n"),
        { expectsAction: "appendAgentReply", dedupeKey: `muse-about-${chat.id}` },
      );
      if (!result.ok) {
        await db
          .update(schema.messages)
          .set({ state: "failed", body: `Agent task couldn't start: ${result.error}` })
          .where(eq(schema.messages.id, messageId));
      }
      ctx.invalidateQueries();
      return { chatId: chat.id };
    },
  }),

  // ---- Feed ---------------------------------------------------------------

  refreshFeed: defineAction({
    description:
      "Refreshes feed topics (one, or all when topicId is omitted) from live web search, storing new items and deduping by URL.",
    request: z.object({ topicId: z.number().int().optional() }),
    response: z.object({
      added: z.number(),
      topics: z.number(),
      errors: z.array(z.string()),
    }),
    async handler(ctx, args) {
      await ensureSeeded(ctx);
      const db = ctx.db<typeof schema>();
      const topics = await db
        .select()
        .from(schema.nodes)
        .where(
          args.topicId !== undefined
            ? eq(schema.nodes.id, args.topicId)
            : and(eq(schema.nodes.kind, "feed_topic"), eq(schema.nodes.archived, 0)),
        );
      let added = 0;
      const errors: string[] = [];
      for (const topic of topics) {
        if (topic.kind !== "feed_topic") continue;
        const query = topic.body.trim() || topic.title;
        try {
          const result = await ctx.tool.web_search(query);
          const content = TOOL_WEB_SEARCH_RESULT_SCHEMA.parse(result.content);
          const results = content.results ?? [];
          const existing = await db
            .select({ url: schema.feedItems.url })
            .from(schema.feedItems)
            .where(eq(schema.feedItems.topicId, topic.id));
          const seen = new Set(existing.map((r) => r.url));
          const fresh = results.filter((r) => r.url && !seen.has(r.url));
          if (fresh.length > 0) {
            await db.insert(schema.feedItems).values(
              fresh.map((r) => ({
                topicId: topic.id,
                title: r.title || r.url || "Untitled",
                url: r.url ?? "",
                source: r.source ?? "",
                snippet: (r.snippet ?? "").slice(0, 600),
                publishedAt: r.published_at ?? null,
              })),
            );
            added += fresh.length;
          }
          const meta = parseMeta(topic.meta);
          meta.lastRefreshedAt = new Date().toISOString();
          await db
            .update(schema.nodes)
            .set({ meta: JSON.stringify(meta), updatedAt: new Date() })
            .where(eq(schema.nodes.id, topic.id));
        } catch (e) {
          errors.push(
            `${topic.title}: ${e instanceof Error ? e.message : String(e)}`,
          );
        }
      }
      ctx.invalidateQueries();
      return { added, topics: topics.length, errors };
    },
  }),

  setFeedItemState: defineAction({
    description: "Marks a feed item saved or dismissed, or back to new.",
    request: z.object({
      id: z.number().int(),
      state: z.enum(["new", "saved", "dismissed"]),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      await ctx
        .db<typeof schema>()
        .update(schema.feedItems)
        .set({ state: args.state })
        .where(eq(schema.feedItems.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  saveFeedToLibrary: defineAction({
    description: "Saves a feed item into the Library as a link entry and marks the feed item saved.",
    request: z.object({ id: z.number().int(), folderId: z.number().int().nullable().default(null) }),
    response: z.object({ libraryId: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [item] = await db
        .select()
        .from(schema.feedItems)
        .where(eq(schema.feedItems.id, args.id))
        .limit(1);
      if (!item) throw new Error("That feed item no longer exists.");
      const [row] = await db
        .insert(schema.nodes)
        .values({
          kind: "library",
          title: item.title.slice(0, 200),
          body: item.snippet,
          url: item.url,
          folderId: args.folderId,
          status: "saved",
          meta: JSON.stringify({ source: item.source, fromFeedItemId: item.id }),
        })
        .returning({ id: schema.nodes.id });
      if (!row) throw new Error("Library entry was not created.");
      await db
        .update(schema.feedItems)
        .set({ state: "saved" })
        .where(eq(schema.feedItems.id, args.id));
      ctx.invalidateQueries();
      return { libraryId: row.id };
    },
  }),

  // ---- Goals --------------------------------------------------------------

  addMilestone: defineAction({
    description: "Adds a milestone to a goal.",
    request: z.object({
      nodeId: z.number().int(),
      title: z.string().trim().min(1).max(200),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const [row] = await ctx
        .db<typeof schema>()
        .insert(schema.milestones)
        .values({ nodeId: args.nodeId, title: args.title })
        .returning({ id: schema.milestones.id });
      if (!row) throw new Error("Milestone was not created.");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  setMilestone: defineAction({
    description: "Marks a milestone done or not done, or deletes it.",
    request: z.object({
      id: z.number().int(),
      done: z.boolean().optional(),
      remove: z.boolean().default(false),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      if (args.remove) {
        await db.delete(schema.milestones).where(eq(schema.milestones.id, args.id));
      } else if (args.done !== undefined) {
        await db
          .update(schema.milestones)
          .set({ done: args.done ? 1 : 0 })
          .where(eq(schema.milestones.id, args.id));
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  promoteIdea: defineAction({
    description: "Promotes an idea into a goal, keeping its notes and folder, and marks the idea as promoted.",
    request: z.object({ id: z.number().int() }),
    response: z.object({ goalId: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [idea] = await db
        .select()
        .from(schema.nodes)
        .where(eq(schema.nodes.id, args.id))
        .limit(1);
      if (!idea) throw new Error("That idea no longer exists.");
      const [goal] = await db
        .insert(schema.nodes)
        .values({
          kind: "goal",
          title: idea.title,
          body: idea.body,
          folderId: idea.folderId,
          status: "active",
          meta: JSON.stringify({ fromIdeaId: idea.id, progress: 0 }),
        })
        .returning({ id: schema.nodes.id });
      if (!goal) throw new Error("Goal was not created.");
      await db
        .update(schema.nodes)
        .set({ status: "promoted", updatedAt: new Date() })
        .where(eq(schema.nodes.id, idea.id));
      ctx.invalidateQueries();
      return { goalId: goal.id };
    },
  }),

  // ---- Sync with real Muse -------------------------------------------------

  requestSync: defineAction({
    description:
      "Asks Dayne's full Muse agent to inventory his real spaces, chats, goals, connectors and library and push them into this hub via saveSync.",
    request: z.object({}),
    response: z.object({ ok: z.boolean(), error: z.string().nullable() }),
    async handler(ctx) {
      requireAgentAuthority(ctx);
      return spawnInventorySync(ctx, "manual");
    },
  }),

  autoSyncIfStale: defineAction({
    description:
      "Automatic catalog sync: starts the same agent inventory as Sync from Muse only when the catalog is over a day old, no sync is already pending, and no automatic attempt ran in the last day. Called on hub open and by the daily schedule; the Settings button remains the manual path.",
    request: z.object({}),
    response: z.object({
      started: z.boolean(),
      reason: z.string(),
      error: z.string().nullable(),
    }),
    async handler(ctx) {
      // Automatic path runs on every open, including collaborators who
      // can't invoke Dayne's agent: no-op quietly instead of erroring.
      // The manual Settings button (requestSync) still refuses loudly.
      if (!hasAgentAuthority(ctx))
        return { started: false, reason: "no-authority", error: null };
      await ensureSeeded(ctx);
      const meta = await getMeta(ctx);
      const now = Date.now();
      const ageMs = (key: string) => {
        const v = meta.get(key);
        const t = v ? Date.parse(v) : NaN;
        return Number.isFinite(t) ? now - t : Infinity;
      };
      const DAY = 24 * 60 * 60 * 1000;
      if (ageMs("last_sync_at") < DAY)
        return { started: false, reason: "fresh", error: null };
      if (ageMs("sync_pending_at") < 6 * 60 * 60 * 1000)
        return { started: false, reason: "pending", error: null };
      if (ageMs("auto_sync_attempt_at") < DAY)
        return { started: false, reason: "throttled", error: null };
      await setMeta(ctx, { auto_sync_attempt_at: new Date().toISOString() });
      const r = await spawnInventorySync(ctx, "automatic");
      return { started: r.ok, reason: r.ok ? "started" : "spawn-failed", error: r.error };
    },
  }),

  saveSync: defineAction({
    description:
      "Callback for the agent inventory sync: upserts spaces, chats, goals, connector statuses and library items by external key, preserving folder placement, pins and archives.",
    request: z.object({
      spaces: z
        .array(
          z.object({
            slug: z.string().min(1).max(120),
            name: z.string().min(1).max(200),
            description: z.string().max(2000).default(""),
            // Slug is not unique across hosts (Dayne's vs a peer's):
            // when known, identity is host + space id.
            host: z.string().max(120).default(""),
            spaceId: z.string().max(200).default(""),
          }),
        )
        .max(300)
        .optional(),
      chats: z
        .array(
          z.object({
            externalKey: z.string().min(1).max(200),
            title: z.string().min(1).max(200),
          }),
        )
        .max(200)
        .optional(),
      goals: z
        .array(
          z.object({
            externalKey: z.string().min(1).max(200),
            title: z.string().min(1).max(200),
            status: z.string().max(40).default("active"),
            body: z.string().max(2000).default(""),
          }),
        )
        .max(200)
        .optional(),
      connectors: z
        .array(
          z.object({
            key: z.string().min(1).max(120),
            status: z.string().max(40),
            directions: z.array(z.enum(["inbound", "outbound"])).max(2).optional(),
            capabilities: z.array(z.string().trim().min(1).max(80)).max(50).optional(),
            scopeSummary: z.string().max(1000).optional(),
            verificationNote: z.string().max(1000).optional(),
          }),
        )
        .max(200)
        .optional(),
      library: z
        .array(
          z.object({
            externalKey: z.string().min(1).max(200),
            title: z.string().min(1).max(200),
            url: z.string().max(2000).default(""),
            body: z.string().max(2000).default(""),
          }),
        )
        .max(200)
        .optional(),
    }),
    response: z.object({
      added: z.number(),
      updated: z.number(),
      markedMissing: z.number(),
    }),
    async handler(ctx, args) {
      await ensureSeeded(ctx);
      await ensureConnectorCatalog(ctx);
      const db = ctx.db<typeof schema>();
      let added = 0;
      let updated = 0;
      let markedMissing = 0;
      const tally = (r: "added" | "updated") => {
        if (r === "added") added += 1;
        else updated += 1;
      };

      if (args.spaces && args.spaces.length > 0) {
        for (const s of args.spaces) {
          const key = s.host && s.spaceId ? `${s.host}:${s.spaceId}` : s.slug;
          tally(
            await upsertExternal(ctx, "space", key, {
              title: s.name,
              body: s.slug === "court" ? "" : s.description,
              status: "active",
              metaPatch: { slug: s.slug, host: s.host, spaceId: s.spaceId },
              // Identity upgrade path: a node first known by slug alone
              // (or host+slug) is the same Space when host + space id
              // arrive — update it, never duplicate it. Host must agree
              // when both sides know it, so Dayne's "gang" and Gem
              // Quota's "gang" stay distinct.
              alsoMatch: (row) => {
                const m = parseMeta(row.meta);
                const rowSlug = typeof m.slug === "string" ? m.slug : "";
                const rowHost = typeof m.host === "string" ? m.host : "";
                if (rowSlug !== s.slug) return false;
                if (s.host && rowHost && s.host !== rowHost) return false;
                return true;
              },
            }),
          );
        }
        // Only a plausibly complete inventory may mark spaces missing,
        // and only Dayne's own: an inventory of his spaces says nothing
        // about a peer's shared Space (it must not flip to "missing"
        // just because his own list doesn't contain it). Match on slug
        // as well as key so an identity upgrade doesn't orphan the old
        // slug-keyed row into "missing".
        if (args.spaces.length >= 5) {
          const seenKeys = new Set(
            args.spaces.map((s) => (s.host && s.spaceId ? `${s.host}:${s.spaceId}` : s.slug)),
          );
          const seenOwnSlugs = new Set(
            args.spaces
              .filter((s) => !s.host || s.host === "Dayne")
              .map((s) => s.slug),
          );
          const rows = await db
            .select()
            .from(schema.nodes)
            .where(eq(schema.nodes.kind, "space"));
          for (const row of rows) {
            const m = parseMeta(row.meta);
            const host = typeof m.host === "string" ? m.host : "";
            const slug = typeof m.slug === "string" ? m.slug : "";
            if (host && host !== "Dayne") continue;
            if (row.status === "missing" || row.status === "archived-history") continue;
            const seen =
              (row.externalKey !== null && seenKeys.has(row.externalKey)) ||
              (slug !== "" && seenOwnSlugs.has(slug));
            if (!seen) {
              await db
                .update(schema.nodes)
                .set({ status: "missing", updatedAt: new Date() })
                .where(eq(schema.nodes.id, row.id));
              markedMissing += 1;
            }
          }
        }
      }
      // Chats Dayne explicitly unlinked in the hub stay out until he
      // links them again — a routine inventory sync must not resurrect
      // them as fresh nodes.
      const unlinkedKeys = await unlinkedChatKeys(ctx);
      for (const c of args.chats ?? []) {
        if (unlinkedKeys.has(canonicalExternalKey("chat", c.externalKey))) continue;
        tally(
          await upsertExternal(ctx, "chat", c.externalKey, {
            title: c.title,
            status: "synced",
          }),
        );
      }
      for (const g of args.goals ?? []) {
        tally(
          await upsertExternal(ctx, "goal", g.externalKey, {
            title: g.title,
            status: g.status,
            body: g.body,
          }),
        );
      }
      for (const c of args.connectors ?? []) {
        const known = CONNECTOR_CATALOG.find((k) => k.key === c.key);
        tally(
          await upsertExternal(ctx, "connector", c.key, {
            title: known?.name ?? c.key,
            status: c.status,
            metaPatch: {
              ...(c.directions ? { directions: c.directions } : {}),
              ...(c.capabilities ? { capabilities: c.capabilities } : {}),
              ...(c.scopeSummary ? { scopeSummary: c.scopeSummary } : {}),
              ...(c.verificationNote ? { verificationNote: c.verificationNote } : {}),
              statusSource: "agent-inventory",
              statusAsOf: new Date().toISOString().slice(0, 10),
              ...(c.status === "connected" || c.status === "not-connected"
                ? { lastVerifiedAt: new Date().toISOString() }
                : {}),
            },
          }),
        );
        const [row] = await db
          .select()
          .from(schema.nodes)
          .where(
            and(eq(schema.nodes.kind, "connector"), eq(schema.nodes.externalKey, c.key)),
          )
          .limit(1);
        if (row) {
          const meta = parseMeta(row.meta);
          meta.statusAsOf = new Date().toISOString().slice(0, 10);
          meta.source = "sync";
          await db
            .update(schema.nodes)
            .set({ meta: JSON.stringify(meta) })
            .where(eq(schema.nodes.id, row.id));
        }
      }
      for (const l of args.library ?? []) {
        tally(
          await upsertExternal(ctx, "library", l.externalKey, {
            title: l.title,
            url: l.url,
            body: l.body,
            status: "synced",
          }),
        );
      }

      await setMeta(ctx, {
        last_sync_at: new Date().toISOString(),
        last_sync_source: "agent-sync",
        catalog_as_of: new Date().toISOString().slice(0, 10),
        sync_pending_at: "",
      });
      ctx.invalidateQueries();
      return { added, updated, markedMissing };
    },
  }),

  refreshInventory: defineAction({
    description:
      "Attempts a live disk scan of sibling spaces; when the isolated runtime can't see them it reports that honestly instead of emptying the registry.",
    request: z.object({}),
    response: z.object({
      ok: z.boolean(),
      scanned: z.number(),
      note: z.string(),
    }),
    privileged: [contracts.readInventory],
    async handler(ctx) {
      await ensureSeeded(ctx);
      let scan: { scanned_at: string; spaces: Array<{ slug: string; name: string; description: string; runtime: string }> } | null =
        null;
      let scanError = "";
      try {
        scan = await ctx.executePrivileged(contracts.readInventory, {});
      } catch (e) {
        scanError = e instanceof Error ? e.message : String(e);
      }
      if (!scan || scan.spaces.length < 5) {
        return {
          ok: false,
          scanned: scan?.spaces.length ?? 0,
          note: `Live disk scan can't see your other spaces from inside this artifact${scanError ? ` (${scanError})` : ""}. Use "Sync from Muse" — your agent pushes the real inventory in.`,
        };
      }
      for (const s of scan.spaces) {
        await upsertExternal(ctx, "space", s.slug, {
          title: s.name,
          body: s.slug === "court" ? "" : s.description,
          status: "active",
        });
      }
      await setMeta(ctx, {
        last_sync_at: scan.scanned_at,
        last_sync_source: "disk-scan",
        catalog_as_of: scan.scanned_at.slice(0, 10),
      });
      ctx.invalidateQueries();
      return {
        ok: true,
        scanned: scan.spaces.length,
        note: `Live scan found ${scan.spaces.length} spaces on disk and reconciled the registry.`,
      };
    },
  }),

  // ---- Tile layout (long-press arrange / resize) --------------------------

  reorderNodes: defineAction({
    description:
      "Persists a manual tile order: the given item ids get sort positions in array order (long-press drag in any list/grid).",
    request: z.object({ ids: z.array(z.number().int()).min(1).max(500) }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      for (const [i, id] of args.ids.entries()) {
        await db
          .update(schema.nodes)
          .set({ sort: (i + 1) * 10 })
          .where(eq(schema.nodes.id, id));
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setNodeTile: defineAction({
    description:
      "Sets an item tile's grid span (width 1-4, height 1-3) without touching its updated time, so resizing never reorders Recent lists.",
    request: z.object({
      id: z.number().int(),
      tileW: z.number().int().min(1).max(4),
      tileH: z.number().int().min(1).max(3),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      await patchNodeMeta(ctx, args.id, { tileW: args.tileW, tileH: args.tileH });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  reorderFeed: defineAction({
    description: "Persists a manual order for feed item tiles, in array order.",
    request: z.object({ ids: z.array(z.number().int()).min(1).max(500) }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      for (const [i, id] of args.ids.entries()) {
        await db
          .update(schema.feedItems)
          .set({ sort: (i + 1) * 10 })
          .where(eq(schema.feedItems.id, id));
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setFeedItemTile: defineAction({
    description: "Sets a feed item tile's grid span (width 1-4, height 1-3).",
    request: z.object({
      id: z.number().int(),
      tileW: z.number().int().min(1).max(4),
      tileH: z.number().int().min(1).max(3),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      await ctx
        .db<typeof schema>()
        .update(schema.feedItems)
        .set({ tileW: args.tileW, tileH: args.tileH })
        .where(eq(schema.feedItems.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  // ---- Drawer layout (long-press reorganise in both drawers) -------------

  setDrawerOrder: defineAction({
    description:
      "Persists the main drawer's section order for one group (muse = the Muse app entries, space = this Space's components), in array order. Long-press drag in the drawer calls this.",
    request: z.object({
      group: z.enum(["muse", "space"]),
      sections: z.array(drawerSectionSchema).min(1).max(16),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const defaults =
        args.group === "muse" ? DRAWER_MUSE_SECTIONS : DRAWER_SPACE_SECTIONS;
      const unique = new Set(args.sections);
      if (
        unique.size !== args.sections.length ||
        args.sections.length !== defaults.length ||
        !args.sections.every((s) => (defaults as readonly string[]).includes(s))
      ) {
        throw new Error("Drawer order must list every section in the group exactly once.");
      }
      await setMeta(ctx, {
        [args.group === "muse" ? "drawer_muse_order" : "drawer_space_order"]:
          JSON.stringify(args.sections),
      });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  reorderFolders: defineAction({
    description:
      "Persists a manual folder order among siblings under one parent (null = top level), in array order. Long-press drag in the main drawer's folder tree calls this.",
    request: z.object({
      parentId: z.number().int().nullable(),
      ids: z.array(z.number().int()).min(1).max(500),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      if (new Set(args.ids).size !== args.ids.length) {
        throw new Error("Folder order contains duplicates.");
      }
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.folders)
        .where(inArray(schema.folders.id, args.ids));
      if (rows.length !== args.ids.length) {
        throw new Error("One of those folders no longer exists.");
      }
      if (rows.some((f) => f.parentId !== args.parentId)) {
        throw new Error("Folders can only be reordered among siblings.");
      }
      for (const [i, id] of args.ids.entries()) {
        await db
          .update(schema.folders)
          .set({ sort: (i + 1) * 10 })
          .where(eq(schema.folders.id, id));
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  reorderDrawerChats: defineAction({
    description:
      "Persists a manual thread order for the threads drawer (meta drawerSort, in array order) without touching updated times, so reorganising never disturbs recency elsewhere. Long-press drag in the threads drawer calls this.",
    request: z.object({ ids: z.array(z.number().int()).min(1).max(500) }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      if (new Set(args.ids).size !== args.ids.length) {
        throw new Error("Thread order contains duplicates.");
      }
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.nodes)
        .where(inArray(schema.nodes.id, args.ids));
      if (rows.length !== args.ids.length || rows.some((n) => n.kind !== "chat")) {
        throw new Error("Thread order must list existing chats only.");
      }
      for (const [i, id] of args.ids.entries()) {
        await patchNodeMeta(ctx, id, { drawerSort: (i + 1) * 10 });
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setLayoutOrder: defineAction({
    description:
      "Persists a manual long-press order for one UI group (page modules or a list/grid collection) as stable string ids in array order. Unknown ids are ignored on load and new components fall back to their base position, so a stored order never hides anything.",
    request: z.object({
      group: z
        .string()
        .trim()
        .min(1)
        .max(160)
        .regex(/^[a-z0-9][a-z0-9:._/-]*$/i, "Layout group must be a stable slug."),
      ids: z.array(z.string().trim().min(1).max(1000)).min(1).max(1000),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      if (new Set(args.ids).size !== args.ids.length) {
        throw new Error("Layout order contains duplicates.");
      }
      await setMeta(ctx, {
        [`${LAYOUT_ORDER_PREFIX}${args.group}`]: JSON.stringify(args.ids),
      });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  clearLayoutOrders: defineAction({
    description:
      "Resets every long-press module/collection order (and the drawer section orders) back to the built-in layout, and brings back any removed built-in sidebar entries. Tile, folder and thread manual sorts are data order and are left alone; custom drawer items and shortcuts stay.",
    request: z.object({}),
    response: z.object({ cleared: z.number() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.meta);
      const keys = rows
        .map((r) => r.key)
        .filter(
          (k) =>
            k.startsWith(LAYOUT_ORDER_PREFIX) ||
            k === "drawer_muse_order" ||
            k === "drawer_space_order" ||
            k === "drawer_hidden",
        );
      if (keys.length > 0) {
        await db.delete(schema.meta).where(inArray(schema.meta.key, keys));
      }
      ctx.invalidateQueries();
      return { cleared: keys.length };
    },
  }),

  createDrawerItem: defineAction({
    description:
      "Adds a custom item to the left drawer: a text label, a line divider, an empty spacer divider, or a shortcut/button (targetType section|node|folder|action, targetRef = section id / node id / folder id / action id such as new-chat, sync-chats, disk-scan; text is the label, defaulting to the target's name; icon is an optional glyph name). It lands just above the Folders block and long-press-drags anywhere among the Muse and Space entries.",
    request: z.object({
      kind: z.enum(schema.DRAWER_ITEM_KINDS),
      text: z.string().trim().max(80).default(""),
      targetType: z.enum(["section", "node", "folder", "action"]).optional(),
      targetRef: z.string().trim().max(80).default(""),
      icon: z.string().trim().max(24).default(""),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      let label = args.text;
      let targetType = "";
      let targetRef = "";
      if (args.kind === "text" && !label) {
        throw new Error("Write the label text first.");
      }
      if (args.kind === "shortcut") {
        if (!args.targetType || !args.targetRef) {
          throw new Error("Pick what the shortcut opens first.");
        }
        targetType = args.targetType;
        targetRef = args.targetRef;
        if (targetType === "section") {
          const known: readonly string[] = [
            ...DRAWER_MUSE_SECTIONS,
            ...DRAWER_SPACE_SECTIONS,
          ];
          if (!known.includes(targetRef)) {
            throw new Error("That section doesn't exist.");
          }
          if (!label) label = targetRef;
        } else if (targetType === "node") {
          const nodeId = Number(targetRef);
          const [node] = Number.isInteger(nodeId)
            ? await db
                .select()
                .from(schema.nodes)
                .where(eq(schema.nodes.id, nodeId))
                .limit(1)
            : [];
          if (!node) throw new Error("That item no longer exists.");
          if (!label) label = node.title.slice(0, 80);
        } else if (targetType === "action") {
          if (!(DRAWER_ACTION_IDS as readonly string[]).includes(targetRef)) {
            throw new Error("That button action doesn't exist.");
          }
          if (!label) label = targetRef;
        } else {
          const folderId = Number(targetRef);
          const [folder] = Number.isInteger(folderId)
            ? await db
                .select()
                .from(schema.folders)
                .where(eq(schema.folders.id, folderId))
                .limit(1)
            : [];
          if (!folder) throw new Error("That folder no longer exists.");
          if (!label) label = folder.name.slice(0, 80);
        }
      }
      if (
        args.icon &&
        !(DRAWER_ICONS as readonly string[]).includes(args.icon)
      ) {
        throw new Error("That icon doesn't exist.");
      }
      const existing = await db.select().from(schema.drawerItems);
      const sort = existing.reduce((max, r) => Math.max(max, r.sort), 0) + 10;
      const [row] = await db
        .insert(schema.drawerItems)
        .values({
          kind: args.kind,
          text: args.kind === "line" || args.kind === "space" ? "" : label,
          targetType,
          targetRef,
          icon: args.icon,
          sort,
        })
        .returning({ id: schema.drawerItems.id });
      if (!row) throw new Error("Drawer item was not created.");
      // If a unified drawer order is already stored, splice the new
      // item in above the Folders block instead of appending it after
      // everything (where a manual order would otherwise put it).
      const meta = await getMeta(ctx);
      const key = `${LAYOUT_ORDER_PREFIX}items:drawer`;
      const raw = meta.get(key);
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as unknown;
          if (Array.isArray(parsed)) {
            const ids = parsed.filter(
              (x): x is string => typeof x === "string",
            );
            const at = ids.indexOf("heading:folders");
            ids.splice(at >= 0 ? at : ids.length, 0, `custom:${row.id}`);
            await setMeta(ctx, { [key]: JSON.stringify(ids) });
          }
        } catch {
          // Corrupt stored order: base order applies, item still shows.
        }
      }
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  updateDrawerItem: defineAction({
    description:
      "Edits a custom left-drawer item: rename a text label or shortcut, change its icon, or switch a label/divider between text, line and empty spacer. A shortcut keeps its target; delete and re-add to point it elsewhere.",
    request: z.object({
      id: z.number().int(),
      kind: z.enum(schema.DRAWER_ITEM_KINDS).optional(),
      text: z.string().trim().max(80).optional(),
      icon: z.string().trim().max(24).optional(),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [row] = await db
        .select()
        .from(schema.drawerItems)
        .where(eq(schema.drawerItems.id, args.id))
        .limit(1);
      if (!row) throw new Error("That drawer item no longer exists.");
      const kind = args.kind ?? row.kind;
      const text = args.text ?? row.text;
      if ((kind === "text" || kind === "shortcut") && !text.trim()) {
        throw new Error("Write the label text first.");
      }
      if (kind === "shortcut" && row.kind !== "shortcut") {
        throw new Error("Add a shortcut from the drawer's Add panel instead.");
      }
      if (
        args.icon !== undefined &&
        args.icon !== "" &&
        !(DRAWER_ICONS as readonly string[]).includes(args.icon)
      ) {
        throw new Error("That icon doesn't exist.");
      }
      await db
        .update(schema.drawerItems)
        .set({
          kind,
          text: kind === "line" || kind === "space" ? "" : text.trim(),
          // Leaving shortcut-hood drops the target with it.
          ...(kind === "shortcut"
            ? {}
            : { targetType: "", targetRef: "" }),
          ...(args.icon !== undefined ? { icon: args.icon } : {}),
          updatedAt: new Date(),
        })
        .where(eq(schema.drawerItems.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteDrawerItem: defineAction({
    description:
      "Removes a custom text/line/spacer/shortcut item from the left drawer. The shortcut's target itself is untouched.",
    request: z.object({ id: z.number().int() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      await ctx
        .db<typeof schema>()
        .delete(schema.drawerItems)
        .where(eq(schema.drawerItems.id, args.id));
      // Prune its id from the stored drawer order so the order only
      // ever names entries that exist (or hidden built-ins).
      const meta = await getMeta(ctx);
      const key = `${LAYOUT_ORDER_PREFIX}items:drawer`;
      const raw = meta.get(key);
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as unknown;
          if (Array.isArray(parsed)) {
            const ids = parsed.filter(
              (x): x is string =>
                typeof x === "string" && x !== `custom:${args.id}`,
            );
            await setMeta(ctx, { [key]: JSON.stringify(ids) });
          }
        } catch {
          // Corrupt stored order: base order applies regardless.
        }
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setDrawerEntryHidden: defineAction({
    description:
      "Removes or re-adds a built-in left-drawer entry (section:<id> for Muse/Space entries, heading:in-this-space, heading:folders, folders for the folder-tree block, footer for the sync status). Removed entries persist server-side in meta drawer_hidden — reloads and syncs never bring them back; only re-adding here or restoring defaults does. The entry keeps its place in the stored drawer order, so re-adding returns it where it was.",
    request: z.object({
      entryId: z.string().trim().min(1).max(80),
      hidden: z.boolean(),
    }),
    response: z.object({ ok: z.boolean(), hidden: z.array(z.string()) }),
    async handler(ctx, args) {
      if (
        !(DRAWER_BUILTIN_ENTRY_IDS as readonly string[]).includes(args.entryId)
      ) {
        throw new Error("That isn't a built-in drawer entry.");
      }
      const meta = await getMeta(ctx);
      const current = new Set(drawerHiddenFromMeta(meta));
      if (args.hidden) current.add(args.entryId);
      else current.delete(args.entryId);
      const hidden = [...current];
      await setMeta(ctx, { drawer_hidden: JSON.stringify(hidden) });
      ctx.invalidateQueries();
      return { ok: true, hidden };
    },
  }),

  restoreDrawerDefaults: defineAction({
    description:
      "Restores the left drawer's built-in entries: every removed Muse/Space entry, heading, All Chats/All Spaces special folder, folder-tree block and sync footer comes back (including items removed from inside the special folders), and the drawer order returns to the built-in sequence. Custom labels, dividers, shortcuts and folders are kept.",
    request: z.object({}),
    response: z.object({ ok: z.boolean(), restored: z.number() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const meta = await getMeta(ctx);
      const restored = drawerHiddenFromMeta(meta).length;
      const keys = [
        "drawer_hidden",
        "drawer_muse_order",
        "drawer_space_order",
        "drawer_special_collapsed",
        "drawer_special_hidden_chats",
        "drawer_special_hidden_spaces",
        "drawer_special_order_chats",
        "drawer_special_order_spaces",
        `${LAYOUT_ORDER_PREFIX}items:drawer`,
      ].filter((k) => meta.has(k));
      if (keys.length > 0) {
        await db.delete(schema.meta).where(inArray(schema.meta.key, keys));
      }
      ctx.invalidateQueries();
      return { ok: true, restored };
    },
  }),

  setDrawerSpecialCollapsed: defineAction({
    description:
      "Persists whether a special sidebar folder (All Chats / All Spaces) is collapsed or expanded, across reloads and syncs.",
    request: z.object({
      kind: z.enum(["chat", "space"]),
      collapsed: z.boolean(),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const meta = await getMeta(ctx);
      const current = drawerSpecialFromMeta(meta).collapsed;
      current[args.kind] = args.collapsed;
      await setMeta(ctx, {
        drawer_special_collapsed: JSON.stringify(current),
      });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setDrawerSpecialItemHidden: defineAction({
    description:
      "Removes one chat/space from its special sidebar folder (All Chats / All Spaces) without touching the underlying chat/space, or re-adds it (hidden=false). Type-enforced: All Chats accepts only chats, All Spaces only spaces — a wrong-type item is rejected. Removed items persist server-side, so sync never resurrects them; new chats/spaces from sync appear automatically.",
    request: z.object({
      kind: z.enum(["chat", "space"]),
      nodeId: z.number().int(),
      hidden: z.boolean(),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [node] = await db
        .select()
        .from(schema.nodes)
        .where(eq(schema.nodes.id, args.nodeId))
        .limit(1);
      if (!node) throw new Error("That item no longer exists.");
      if (node.kind !== args.kind) {
        throw new Error(
          args.kind === "chat"
            ? `All Chats can only contain chats — “${node.title}” is a ${node.kind.replace("_", " ")}.`
            : `All Spaces can only contain spaces — “${node.title}” is a ${node.kind.replace("_", " ")}.`,
        );
      }
      const meta = await getMeta(ctx);
      const special = drawerSpecialFromMeta(meta);
      const key =
        args.kind === "chat"
          ? "drawer_special_hidden_chats"
          : "drawer_special_hidden_spaces";
      const current = new Set(
        args.kind === "chat" ? special.hiddenChatIds : special.hiddenSpaceIds,
      );
      if (args.hidden) current.add(args.nodeId);
      else current.delete(args.nodeId);
      await setMeta(ctx, { [key]: JSON.stringify([...current]) });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setDrawerSpecialOrder: defineAction({
    description:
      "Persists the manual order of items inside a special sidebar folder (All Chats / All Spaces), in array order. Type-enforced: every id must be an existing node of that folder's kind — wrong-type ids are rejected, so nothing but chats can enter All Chats and nothing but spaces All Spaces.",
    request: z.object({
      kind: z.enum(["chat", "space"]),
      ids: z.array(z.number().int()).min(1).max(1000),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      if (new Set(args.ids).size !== args.ids.length) {
        throw new Error("Special-folder order contains duplicates.");
      }
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.nodes)
        .where(inArray(schema.nodes.id, args.ids));
      if (rows.length !== args.ids.length) {
        throw new Error("One of those items no longer exists.");
      }
      const wrong = rows.find((n) => n.kind !== args.kind);
      if (wrong) {
        throw new Error(
          args.kind === "chat"
            ? `All Chats can only contain chats — “${wrong.title}” is a ${wrong.kind.replace("_", " ")}.`
            : `All Spaces can only contain spaces — “${wrong.title}” is a ${wrong.kind.replace("_", " ")}.`,
        );
      }
      await setMeta(ctx, {
        [args.kind === "chat"
          ? "drawer_special_order_chats"
          : "drawer_special_order_spaces"]: JSON.stringify(args.ids),
      });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  uploadNodeImage: defineAction({
    description:
      "Uploads a thumbnail or icon image for an item; stored as an owned blob and shown on its tile, overriding fetched space art.",
    request: z.object({
      id: z.number().int(),
      slot: z.enum(["thumb", "icon"]),
      dataBase64: z.string().min(1).max(4_500_000),
      mimeType: z.string().max(60),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      if (!["image/png", "image/jpeg", "image/webp", "image/gif"].includes(args.mimeType)) {
        throw new Error("Use a PNG, JPEG, WebP or GIF image.");
      }
      const db = ctx.db<typeof schema>();
      const [row] = await db
        .select()
        .from(schema.nodes)
        .where(eq(schema.nodes.id, args.id))
        .limit(1);
      if (!row) throw new Error("That item no longer exists.");
      const binary = atob(args.dataBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      if (bytes.byteLength === 0 || bytes.byteLength > 3_000_000) {
        throw new Error("Image must be under 3 MB.");
      }
      const key = `nodes/${args.id}/${args.slot}-${Date.now()}`;
      await ctx.blobs.put(key, bytes, { contentType: args.mimeType });
      const meta = parseMeta(row.meta);
      meta[args.slot === "thumb" ? "thumbBlobKey" : "iconBlobKey"] = key;
      await db
        .update(schema.nodes)
        .set({ meta: JSON.stringify(meta), updatedAt: new Date() })
        .where(eq(schema.nodes.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  clearNodeImage: defineAction({
    description: "Removes an item's uploaded thumbnail or icon, falling back to fetched art or its chosen glyph.",
    request: z.object({ id: z.number().int(), slot: z.enum(["thumb", "icon"]) }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [row] = await db
        .select()
        .from(schema.nodes)
        .where(eq(schema.nodes.id, args.id))
        .limit(1);
      if (!row) return { ok: true };
      const meta = parseMeta(row.meta);
      delete meta[args.slot === "thumb" ? "thumbBlobKey" : "iconBlobKey"];
      await db
        .update(schema.nodes)
        .set({ meta: JSON.stringify(meta), updatedAt: new Date() })
        .where(eq(schema.nodes.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  launchSpace: defineAction({
    description:
      "Open button for a Space: agent-mediated launch. Opening a Space is a platform act, not a page act — there is no verified in-page navigation to another Space — so Dayne's agent surfaces it in the main chat and reports back via reportLaunch. Launch state (pending/surfaced/failed) is stored on the tile; a second press while a launch is pending is a no-op, not a second surfacing.",
    request: z.object({ id: z.number().int() }),
    response: z.object({
      ok: z.boolean(),
      error: z.string().nullable(),
      alreadyPending: z.boolean(),
    }),
    async handler(ctx, args) {
      requireAgentAuthority(ctx);
      const db = ctx.db<typeof schema>();
      const [row] = await db
        .select()
        .from(schema.nodes)
        .where(eq(schema.nodes.id, args.id))
        .limit(1);
      if (!row || row.kind !== "space") throw new Error("That space no longer exists.");
      const meta = parseMeta(row.meta);
      const slug = typeof meta.slug === "string" ? meta.slug : (row.externalKey ?? "");
      const host = typeof meta.host === "string" ? meta.host : "";
      const spaceId = typeof meta.spaceId === "string" ? meta.spaceId : "";
      // Repeated taps while pending must not queue repeated surfacings.
      const launchAt =
        typeof meta.launchAt === "string" ? new Date(meta.launchAt).getTime() : 0;
      if (meta.launchState === "pending" && Date.now() - launchAt < 10 * 60 * 1000) {
        return { ok: true, error: null, alreadyPending: true };
      }
      await patchNodeMeta(ctx, args.id, {
        launchState: "pending",
        launchAt: new Date().toISOString(),
        launchNote: "",
      });
      const result = await ctx.agent.spawnTask(
        [
          `Dayne pressed Open on the Space "${row.title}"${slug ? ` (slug: ${slug})` : ""}${host ? ` on host ${host}` : ""}${spaceId ? ` (space id: ${spaceId})` : ""} in his Muse hub.`,
          `Surface that Space for him in the main chat now so he can tap straight in (shared Spaces open from their muse-shared:// link in chat — opening is a platform act, so present the real Space/link, never a fabricated URL), with at most a one-line note. Do not edit the Space, and do not start other work.`,
          `Then report the outcome by calling the reportLaunch action of the muse space with {"id": ${args.id}, "state": "surfaced", "note": "<where you surfaced it>"} — or "failed" with the reason if you could not surface it. Always call it; the tile shows pending until you do.`,
        ].join("\n\n"),
        {
          expectsAction: "reportLaunch",
          dedupeKey: `muse-launch-${args.id}-${Math.floor(Date.now() / 15000)}`,
        },
      );
      if (!result.ok) {
        await patchNodeMeta(ctx, args.id, {
          launchState: "failed",
          launchAt: new Date().toISOString(),
          launchNote: result.error,
        });
        ctx.invalidateQueries();
        return { ok: false, error: result.error, alreadyPending: false };
      }
      ctx.invalidateQueries();
      return { ok: true, error: null, alreadyPending: false };
    },
  }),

  reportLaunch: defineAction({
    description:
      "Agent callback for launchSpace: marks a Space tile's launch surfaced or failed, with a note. The tile shows this state instead of pretending navigation happened.",
    request: z.object({
      id: z.number().int(),
      state: z.enum(["surfaced", "failed"]),
      note: z.string().trim().max(500).default(""),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      await patchNodeMeta(ctx, args.id, {
        launchState: args.state,
        launchAt: new Date().toISOString(),
        launchNote: args.note,
      });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  // ---- Files (read-only snapshot browser) --------------------------------

  getFiles: defineAction({
    description:
      "Loads the Files snapshot: every entry (path, type, size, mtime) from the last good agent scan of ~/workspace + ~/memory, with its as-of time, source, full-depth totals and refresh state. Read-only; no file content.",
    request: z.object({}),
    response: z.object({
      asOf: z.string().nullable(),
      source: z.string(),
      version: z.number(),
      totals: z.object({ files: z.number(), dirs: z.number() }),
      roots: z.array(
        z.object({ root: z.string(), filesTotal: z.number(), dirsTotal: z.number() }),
      ),
      refreshPendingAt: z.string().nullable(),
      lastError: z.string(),
      entries: z.array(
        z.object({
          path: z.string(),
          parent: z.string(),
          name: z.string(),
          type: z.enum(["dir", "file", "symlink"]),
          size: z.number().nullable(),
          mtime: z.string().nullable(),
        }),
      ),
    }),
    async handler(ctx) {
      await ensureFilesSeeded(ctx);
      const meta = await getMeta(ctx);
      const version = Number(meta.get("files_version") ?? "0") || 0;
      const rows =
        version > 0
          ? await ctx
              .db<typeof schema>()
              .select()
              .from(schema.fileEntries)
              .where(eq(schema.fileEntries.version, version))
              .orderBy(asc(schema.fileEntries.path))
          : [];
      const parseJson = <T,>(raw: string | undefined, fallback: T): T => {
        try {
          return raw ? (JSON.parse(raw) as T) : fallback;
        } catch {
          return fallback;
        }
      };
      return {
        asOf: meta.get("files_as_of") ?? null,
        source: meta.get("files_source") ?? "",
        version,
        totals: parseJson(meta.get("files_totals"), { files: 0, dirs: 0 }),
        roots: parseJson(meta.get("files_roots"), []),
        refreshPendingAt: meta.get("files_refresh_pending_at") || null,
        lastError: meta.get("files_last_error") ?? "",
        entries: rows.map((r) => ({
          path: r.path,
          parent: r.parent,
          name: r.name,
          type: r.type,
          size: r.size,
          mtime: r.mtime,
        })),
      };
    },
  }),

  requestFilesRefresh: defineAction({
    description:
      "Refresh button for Files: asks Dayne's agent to re-scan ~/workspace + ~/memory (allowlist roots, secrets and heavy trees excluded) and push a new snapshot via saveFilesSnapshot. The current snapshot stays visible until the new one lands whole.",
    request: z.object({}),
    response: z.object({ ok: z.boolean(), error: z.string().nullable() }),
    async handler(ctx) {
      requireAgentAuthority(ctx);
      await ensureFilesSeeded(ctx);
      const task = [
        `Dayne pressed Refresh in the Files tab of his "Muse" hub Space (slug: muse). Re-scan his files and push a fresh read-only snapshot.`,
        ``,
        `Scan ONLY these allowlist roots: ~/workspace and ~/memory. Nothing outside them, ever.`,
        `Exclude, at every depth: secrets (.env*, credentials*, .ssh, .aws, .gnupg, .netrc, *.pem, *.key, *.p12, id_rsa*, anything with secret/password/token in its name, auth.json, .npmrc) and heavy/generated trees (node_modules, .git, .venv*, agents, ts-spaces/*/node_modules, space_data, dist, build caches). This hub is shared with Gem Quota at edit access, so the tree you push is visible to them: when in doubt, exclude.`,
        `Do not follow symlinks; record them as type "symlink" with no target. Hidden files/dirs: include with their real names (the UI badges and can hide them) unless they match the secret exclusions.`,
        `Entries: every dir/file/symlink to depth 3 below each root (root itself = depth 0), each {path, type, size (files), mtime (files, ISO)}. Paths relative like "workspace/kb/notes.md" / "memory/MEMORY.md" — no leading ~/ and no absolute paths. Also count full-depth totals per root (filesTotal, dirsTotal) under the same exclusions. Cap entries at 15000; if you would exceed that, drop to depth 2 and say so in source.`,
        `No file contents in the snapshot — names, types, sizes, mtimes only.`,
        ``,
        `Then call the saveFilesSnapshot action of the muse space ONCE with arguments shaped exactly like:`,
        `{"generatedAt":"<ISO time of scan>","source":"agent scan <date>, depth 3","roots":[{"root":"workspace","filesTotal":0,"dirsTotal":0},{"root":"memory","filesTotal":0,"dirsTotal":0}],"entries":[{"path":"workspace","type":"dir"},{"path":"workspace/kb/notes.md","type":"file","size":1234,"mtime":"<ISO>"}]}`,
        `The hub re-filters secrets and rejects paths outside the roots; a scan that comes back implausibly small is refused and the last good snapshot kept, so send the real complete list.`,
      ].join("\n");
      const result = await ctx.agent.spawnTask(task, {
        expectsAction: "saveFilesSnapshot",
        dedupeKey: `muse-files-refresh-${new Date().toISOString().slice(0, 13)}`,
      });
      if (!result.ok) return { ok: false, error: result.error };
      await setMeta(ctx, { files_refresh_pending_at: new Date().toISOString() });
      ctx.invalidateQueries();
      return { ok: true, error: null };
    },
  }),

  saveFilesSnapshot: defineAction({
    description:
      "Agent callback for the Files refresh: validates a scanned snapshot (allowlist roots, secret re-filter), swaps it in atomically by version, and keeps the last good snapshot if the scan is implausible.",
    request: z.object({
      generatedAt: z.string().max(60),
      source: z.string().max(300).default("agent scan"),
      roots: z
        .array(
          z.object({
            root: z.string().max(40),
            filesTotal: z.number().int().min(0),
            dirsTotal: z.number().int().min(0),
          }),
        )
        .max(4),
      entries: z
        .array(
          z.object({
            path: z.string().min(1).max(600),
            type: z.enum(["dir", "file", "symlink"]),
            size: z.number().min(0).nullable().optional(),
            mtime: z.string().max(60).nullable().optional(),
          }),
        )
        .min(1)
        .max(20000),
    }),
    response: z.object({
      ok: z.boolean(),
      kept: z.number(),
      rejected: z.number(),
      error: z.string().nullable(),
    }),
    async handler(ctx, args) {
      await ensureFilesSeeded(ctx);
      const cleaned: Array<FileEntryIn & { parent: string; name: string }> = [];
      const seenPaths = new Set<string>();
      let rejected = 0;
      for (const raw of args.entries) {
        const entry = cleanFileEntry({
          path: raw.path,
          type: raw.type,
          size: raw.size ?? null,
          mtime: raw.mtime ?? null,
        });
        if (!entry || seenPaths.has(entry.path)) {
          rejected += 1;
          continue;
        }
        seenPaths.add(entry.path);
        cleaned.push(entry);
      }
      for (const root of FILES_ROOTS) {
        if (!seenPaths.has(root)) {
          cleaned.push({ path: root, type: "dir", size: null, mtime: null, parent: "", name: root });
          seenPaths.add(root);
        }
      }
      const rootsPresent = FILES_ROOTS.every((root) =>
        cleaned.some((e) => e.path.startsWith(`${root}/`)),
      );
      // Keep-last-good: a truncated/failed scan never replaces a real tree.
      if (cleaned.length < 50 || !rootsPresent) {
        const error = `Scan refused (${cleaned.length} usable entries${rootsPresent ? "" : ", a root was empty"}) — last good snapshot kept.`;
        await setMeta(ctx, { files_last_error: error, files_refresh_pending_at: "" });
        ctx.invalidateQueries();
        return { ok: false, kept: 0, rejected, error };
      }
      const meta = await getMeta(ctx);
      const oldVersion = Number(meta.get("files_version") ?? "0") || 0;
      const newVersion = oldVersion + 1;
      await insertFileEntries(ctx, newVersion, cleaned);
      const totals = {
        files: args.roots.reduce((n, r) => n + r.filesTotal, 0),
        dirs: args.roots.reduce((n, r) => n + r.dirsTotal, 0),
      };
      const asOf = Number.isNaN(new Date(args.generatedAt).getTime())
        ? new Date().toISOString()
        : args.generatedAt;
      // Flip the pointer only once the new version is fully inserted.
      await setMeta(ctx, {
        files_version: String(newVersion),
        files_as_of: asOf,
        files_source: args.source,
        files_totals: JSON.stringify(totals),
        files_roots: JSON.stringify(
          args.roots.filter((r) => (FILES_ROOTS as readonly string[]).includes(r.root)),
        ),
        files_refresh_pending_at: "",
        files_last_error: "",
      });
      if (oldVersion > 0 && oldVersion !== newVersion) {
        await ctx
          .db<typeof schema>()
          .delete(schema.fileEntries)
          .where(eq(schema.fileEntries.version, oldVersion));
      }
      ctx.invalidateQueries();
      return { ok: true, kept: cleaned.length, rejected, error: null };
    },
  }),

  requestFilePreview: defineAction({
    description:
      "Load-preview button for one Files entry: asks Dayne's agent to read that single text file (allowlist roots only, secrets/symlinks/binaries refused, capped) and save it via saveFilePreview. Nothing is read until Dayne explicitly asks.",
    request: z.object({ path: z.string().min(1).max(600) }),
    response: z.object({ ok: z.boolean(), error: z.string().nullable() }),
    async handler(ctx, args) {
      requireAgentAuthority(ctx);
      await ensureFilesSeeded(ctx);
      const meta = await getMeta(ctx);
      const version = Number(meta.get("files_version") ?? "0") || 0;
      const [entry] = await ctx
        .db<typeof schema>()
        .select()
        .from(schema.fileEntries)
        .where(
          and(eq(schema.fileEntries.version, version), eq(schema.fileEntries.path, args.path)),
        )
        .limit(1);
      if (!entry) return { ok: false, error: "That path isn't in the current snapshot." };
      const refusal = previewRefusal(entry);
      if (refusal) return { ok: false, error: refusal };
      const db = ctx.db<typeof schema>();
      await db
        .insert(schema.filePreviews)
        .values({ path: args.path, state: "pending", content: "", truncated: 0, note: "", fetchedAt: new Date() })
        .onConflictDoUpdate({
          target: schema.filePreviews.path,
          set: { state: "pending", content: "", truncated: 0, note: "", fetchedAt: new Date() },
        });
      const task = [
        `Dayne explicitly asked to preview one file from the Files tab of his "Muse" hub Space (slug: muse): ~/${args.path}`,
        `Read that single file only. Rules: it must resolve inside ~/workspace or ~/memory — if it is a symlink, or resolves outside those roots, or matches secret patterns (.env*, credentials, .ssh, tokens, *.pem/*.key, secret/password in the name), do NOT read it; report failed with the reason. If it is binary or over 512 KB, report failed instead of dumping it.`,
        `This hub is shared with Gem Quota at edit access, so the preview you save is visible to them — Dayne asked for this file knowing that; still, never include credential values if the file unexpectedly contains any: redact those lines and note the redaction.`,
        `Cap content at 20000 characters; set truncated true if you cut it.`,
        `Then call the saveFilePreview action of the muse space ONCE with {"path": ${JSON.stringify(args.path)}, "state": "done", "content": "<file text>", "truncated": false, "note": ""} — or state "failed" with the reason in note and empty content. Always call it; the preview shows pending until you do.`,
      ].join("\n\n");
      const result = await ctx.agent.spawnTask(task, {
        expectsAction: "saveFilePreview",
        dedupeKey: `muse-file-preview-${args.path}-${Math.floor(Date.now() / 60000)}`,
      });
      if (!result.ok) {
        await db
          .update(schema.filePreviews)
          .set({ state: "failed", note: result.error, fetchedAt: new Date() })
          .where(eq(schema.filePreviews.path, args.path));
        ctx.invalidateQueries();
        return { ok: false, error: result.error };
      }
      ctx.invalidateQueries();
      return { ok: true, error: null };
    },
  }),

  saveFilePreview: defineAction({
    description:
      "Agent callback for requestFilePreview: stores the capped text preview (or the failure reason) for one file path.",
    request: z.object({
      path: z.string().min(1).max(600),
      state: z.enum(["done", "failed"]),
      content: z.string().max(40000).default(""),
      truncated: z.boolean().default(false),
      note: z.string().max(1000).default(""),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      // Revalidate the callback path against the current allowlisted snapshot;
      // a callback must not be able to create previews for arbitrary paths.
      const cleaned = cleanFileEntry({
        path: args.path,
        type: "file",
        size: null,
        mtime: null,
      });
      if (!cleaned || cleaned.path !== args.path) return { ok: false };
      const meta = await getMeta(ctx);
      const version = Number(meta.get("files_version") ?? "0") || 0;
      const [entry] = await ctx
        .db<typeof schema>()
        .select()
        .from(schema.fileEntries)
        .where(
          and(
            eq(schema.fileEntries.version, version),
            eq(schema.fileEntries.path, args.path),
          ),
        )
        .limit(1);
      if (!entry || previewRefusal(entry)) return { ok: false };
      const content = args.state === "done" ? args.content.slice(0, 30000) : "";
      await ctx
        .db<typeof schema>()
        .insert(schema.filePreviews)
        .values({
          path: args.path,
          state: args.state,
          content,
          truncated: args.truncated || args.content.length > 30000 ? 1 : 0,
          note: args.note,
          fetchedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: schema.filePreviews.path,
          set: {
            state: args.state,
            content,
            truncated: args.truncated || args.content.length > 30000 ? 1 : 0,
            note: args.note,
            fetchedAt: new Date(),
          },
        });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  getFilePreview: defineAction({
    description:
      "Loads the stored preview state for one file path (pending/done/failed), or null if none was ever requested.",
    request: z.object({ path: z.string().min(1).max(600) }),
    response: z.object({
      preview: z
        .object({
          state: z.enum(["pending", "done", "failed"]),
          content: z.string(),
          truncated: z.boolean(),
          note: z.string(),
          fetchedAt: z.string(),
        })
        .nullable(),
    }),
    async handler(ctx, args) {
      const [row] = await ctx
        .db<typeof schema>()
        .select()
        .from(schema.filePreviews)
        .where(eq(schema.filePreviews.path, args.path))
        .limit(1);
      return {
        preview: row
          ? {
              state: row.state,
              content: row.content,
              truncated: row.truncated === 1,
              note: row.note,
              fetchedAt: row.fetchedAt.toISOString(),
            }
          : null,
      };
    },
  }),

  // ---- Chat branching + cards ---------------------------------------------

  branchChat: defineAction({
    description:
      "Branches a chat thread: copies messages up to the given message (or the whole thread) into a new thread linked to its parent.",
    request: z.object({
      nodeId: z.number().int(),
      fromMessageId: z.number().int().optional(),
      title: z.string().trim().max(200).optional(),
    }),
    response: z.object({ chatId: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [thread] = await db
        .select()
        .from(schema.nodes)
        .where(eq(schema.nodes.id, args.nodeId))
        .limit(1);
      if (!thread || thread.kind !== "chat") throw new Error("That chat no longer exists.");
      const rows = await db
        .select()
        .from(schema.messages)
        .where(eq(schema.messages.nodeId, args.nodeId))
        .orderBy(asc(schema.messages.createdAt), asc(schema.messages.id))
        .limit(1000);
      const cut =
        args.fromMessageId !== undefined
          ? rows.filter((m) => m.id <= (args.fromMessageId ?? 0))
          : rows;
      const [chat] = await db
        .insert(schema.nodes)
        .values({
          kind: "chat",
          title: (args.title || `Branch: ${thread.title}`).slice(0, 200),
          folderId: thread.folderId,
          meta: JSON.stringify({
            branchOf: thread.id,
            branchFromMessageId: args.fromMessageId ?? null,
            lastOpenedAt: new Date().toISOString(),
          }),
        })
        .returning({ id: schema.nodes.id });
      if (!chat) throw new Error("Branch was not created.");
      const copies = cut
        .filter((m) => m.state !== "pending")
        .map((m) => ({
          nodeId: chat.id,
          role: m.role,
          body: m.body,
          kind: m.kind,
          // A branch copy must never inherit queued delivery state, or the
          // same message would be delivered twice.
          payload: (() => {
            const p = messagePayload(m);
            if (p.syncState === "queued" || p.syncState === "failed") {
              p.syncState = "local";
            }
            return JSON.stringify(p);
          })(),
          externalKey: m.externalKey ? `branch:${chat.id}:${m.externalKey}` : null,
          imported: m.imported,
          state: m.state,
          createdAt: m.createdAt,
        }));
      if (copies.length > 0) await db.insert(schema.messages).values(copies);
      await db.insert(schema.messages).values({
        nodeId: chat.id,
        role: "system",
        body: `Branched from "${thread.title}"${args.fromMessageId ? " at the marked message" : ""}. The original thread is untouched.`,
      });
      ctx.invalidateQueries();
      return { chatId: chat.id };
    },
  }),

  postCard: defineAction({
    description:
      "Agent-facing: Muse posts a questionnaire (asking Dayne structured questions) or a work proposal (Accept/Deny) into a chat thread as a response card. Dayne answers in the thread and the response is dispatched back to the agent. Not a composer feature for Dayne.",
    request: z.object({
      nodeId: z.number().int(),
      cardKind: z.enum(["questionnaire", "work"]),
      title: z.string().trim().min(1).max(200),
      summary: z.string().max(4000).default(""),
      steps: z.array(z.string().trim().min(1).max(500)).max(20).default([]),
      questions: z
        .array(
          z.object({
            label: z.string().trim().min(1).max(500),
            type: z.enum(["text", "choice", "multi", "scale"]).default("text"),
            options: z.array(z.string().trim().min(1).max(200)).max(12).default([]),
            required: z.boolean().default(false),
          }),
        )
        .max(12)
        .default([]),
      sendTo: z.enum(["agent", "none"]).default("agent"),
    }),
    response: z.object({ messageId: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [thread] = await db
        .select()
        .from(schema.nodes)
        .where(eq(schema.nodes.id, args.nodeId))
        .limit(1);
      if (!thread || thread.kind !== "chat") throw new Error("That chat no longer exists.");
      if (args.cardKind === "questionnaire" && args.questions.length === 0) {
        throw new Error("Add at least one question.");
      }
      const payload =
        args.cardKind === "questionnaire"
          ? {
              title: args.title,
              intro: args.summary,
              questions: args.questions.map((q, i) => ({ id: `q${i + 1}`, ...q })),
              status: "open",
              sendTo: args.sendTo,
              createdBy: "agent",
            }
          : {
              title: args.title,
              summary: args.summary,
              steps: args.steps,
              status: "proposed",
              createdBy: "agent",
            };
      const [row] = await db
        .insert(schema.messages)
        .values({
          nodeId: args.nodeId,
          role: "user",
          body: args.title,
          kind: args.cardKind,
          payload: JSON.stringify(payload),
        })
        .returning({ id: schema.messages.id });
      if (!row) throw new Error("Card was not posted.");
      if (args.cardKind === "work") {
        await upsertWork(ctx, {
          nodeId: args.nodeId,
          title: args.title,
          status: "proposed",
          detail: args.summary || "Proposed by Muse — Accept or Deny in the thread.",
          source: "card",
          externalKey: `card:${row.id}`,
        });
      }
      await db
        .update(schema.nodes)
        .set({ updatedAt: new Date() })
        .where(eq(schema.nodes.id, args.nodeId));
      ctx.invalidateQueries();
      return { messageId: row.id };
    },
  }),

  respondCard: defineAction({
    description:
      "Answers a questionnaire or accepts/denies a work card. Accepting dispatches the work to Dayne's full agent; questionnaire answers go to the agent unless the card says otherwise; denying just records the decision.",
    request: z.object({
      messageId: z.number().int(),
      response: z.enum(["accept", "deny", "answer"]),
      answersJson: z.string().max(20000).default("{}"),
      note: z.string().trim().max(2000).default(""),
    }),
    response: z.object({ ok: z.boolean(), dispatched: z.boolean(), error: z.string().nullable() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [card] = await db
        .select()
        .from(schema.messages)
        .where(eq(schema.messages.id, args.messageId))
        .limit(1);
      if (!card || card.kind === "text") throw new Error("That card no longer exists.");
      const payload = parseMeta(card.payload);
      const title = typeof payload.title === "string" ? payload.title : card.body;
      let dispatched = false;
      let dispatchError: string | null = null;

      if (card.kind === "work") {
        if (payload.status !== "proposed") {
          return { ok: false, dispatched: false, error: `Already ${String(payload.status)}.` };
        }
        payload.status = args.response === "accept" ? "accepted" : "denied";
        if (args.note) payload.note = args.note;
        await db
          .update(schema.messages)
          .set({ payload: JSON.stringify(payload) })
          .where(eq(schema.messages.id, card.id));
        await db.insert(schema.messages).values({
          nodeId: card.nodeId,
          role: "system",
          body:
            args.response === "accept"
              ? `Accepted: ${title}. Handing it to your agent.`
              : `Denied: ${title}.${args.note ? ` Reason: ${args.note}` : ""}`,
        });
        await upsertWork(ctx, {
          nodeId: card.nodeId,
          title: title.slice(0, 200),
          status: args.response === "accept" ? "accepted" : "denied",
          detail:
            args.response === "accept"
              ? "Accepted — agent dispatched."
              : `Denied by Dayne.${args.note ? ` ${args.note}` : ""}`,
          source: "card",
          externalKey: `card:${card.id}`,
        });
        if (args.response === "accept") {
          const steps = Array.isArray(payload.steps)
            ? (payload.steps as unknown[]).map(String)
            : [];
          const summary = typeof payload.summary === "string" ? payload.summary : "";
          const r = await dispatchAgent(
            ctx,
            card.nodeId,
            (messageId) =>
              [
                `Dayne ACCEPTED this work proposal in his Muse hub chat (thread node ${card.nodeId}): "${title}".`,
                summary ? `Summary: ${summary}` : "",
                steps.length ? `Steps:\n${steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}` : "",
                args.note ? `His note on accepting: ${args.note}` : "",
                FULL_PRIVILEGE_INSTRUCTIONS,
                `Do the work now. Report what you did, with evidence, by calling the appendAgentReply action of the muse space with {"nodeId": ${card.nodeId}, "messageId": ${messageId}, "reply": "<your report in Markdown>"}. Also close the tracked work: reportWork {"nodeId":${card.nodeId},"workKey":"card:${card.id}","title":"${title.replace(/"/g, "'")}","status":"done|blocked|failed","detail":"<outcome with evidence>"}.`,
                CARD_INSTRUCTIONS,
                WORK_INSTRUCTIONS,
              ]
                .filter(Boolean)
                .join("\n\n"),
            `muse-work-${card.id}`,
            title.slice(0, 90),
          );
          dispatched = r.ok;
          dispatchError = r.error;
        }
      } else {
        // questionnaire
        if (payload.status === "answered") {
          return { ok: false, dispatched: false, error: "Already answered." };
        }
        const answers = parseMeta(args.answersJson);
        payload.answers = answers;
        payload.status = "answered";
        await db
          .update(schema.messages)
          .set({ payload: JSON.stringify(payload) })
          .where(eq(schema.messages.id, card.id));
        const questions = Array.isArray(payload.questions)
          ? (payload.questions as Array<Record<string, unknown>>)
          : [];
        const lines = questions.map((q) => {
          const v = answers[String(q.id ?? "")];
          return `- ${String(q.label ?? q.id)}: ${Array.isArray(v) ? v.join(", ") : String(v ?? "—")}`;
        });
        await db.insert(schema.messages).values({
          nodeId: card.nodeId,
          role: "system",
          body: `Questionnaire answered: ${title}\n${lines.join("\n")}`,
        });
        if (payload.sendTo !== "none") {
          const r = await dispatchAgent(
            ctx,
            card.nodeId,
            (messageId) =>
              [
                `Dayne answered the questionnaire "${title}" in his Muse hub chat (thread node ${card.nodeId}):`,
                lines.join("\n"),
                FULL_PRIVILEGE_INSTRUCTIONS,
                `Act on these answers / reply in context — including doing any edit or work they imply. Save your reply by calling the appendAgentReply action of the muse space with {"nodeId": ${card.nodeId}, "messageId": ${messageId}, "reply": "<your reply in Markdown>"}.`,
                CARD_INSTRUCTIONS,
                WORK_INSTRUCTIONS,
              ].join("\n\n"),
            `muse-questionnaire-${card.id}`,
            `Answers: ${title}`.slice(0, 90),
          );
          dispatched = r.ok;
          dispatchError = r.error;
        }
      }
      await db
        .update(schema.nodes)
        .set({ updatedAt: new Date() })
        .where(eq(schema.nodes.id, card.nodeId));
      ctx.invalidateQueries();
      return { ok: true, dispatched, error: dispatchError };
    },
  }),


  importHistory: defineAction({
    description:
      "Imports real Muse chat history into a synced chat thread, idempotently. Call with {chatNodeId} or {externalKey} (the synced chat's key, with or without the muse-chat: prefix; add title to create the node if missing) and messages:[{id?, role:'user'|'assistant'|'system', text, createdAt?}]. Dedupes by message id, else timestamp+role+text hash, so re-imports only add what's new. Imported messages display as a read-only history section and stay branchable.",
    request: z.object({
      chatNodeId: z.number().int().optional(),
      externalKey: z.string().min(1).max(200).optional(),
      title: z.string().trim().max(200).optional(),
      messages: z
        .array(
          z.object({
            id: z.string().max(200).optional(),
            role: z.enum(["user", "assistant", "system"]),
            text: z.string().max(60000),
            createdAt: z.string().max(60).optional(),
          }),
        )
        .min(1)
        .max(1000),
    }),
    response: z.object({
      chatNodeId: z.number(),
      imported: z.number(),
      skipped: z.number(),
      total: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      let thread: NodeRow | undefined;
      if (args.chatNodeId !== undefined) {
        [thread] = await db
          .select()
          .from(schema.nodes)
          .where(eq(schema.nodes.id, args.chatNodeId))
          .limit(1);
      } else if (args.externalKey) {
        const canonical = canonicalExternalKey("chat", args.externalKey);
        const rows = await db
          .select()
          .from(schema.nodes)
          .where(eq(schema.nodes.kind, "chat"));
        thread = rows.find(
          (r) => r.externalKey && canonicalExternalKey("chat", r.externalKey) === canonical,
        );
        if (!thread && args.title) {
          if ((await unlinkedChatKeys(ctx)).has(canonical)) {
            throw new Error(
              "That chat was unlinked in the hub — link it again from its thread before importing.",
            );
          }
          const [created] = await db
            .insert(schema.nodes)
            .values({
              kind: "chat",
              title: args.title,
              status: "synced",
              externalKey: canonicalExternalKey("chat", args.externalKey),
              meta: JSON.stringify({ source: "history-import" }),
            })
            .returning();
          thread = created;
        }
      }
      if (!thread || thread.kind !== "chat") {
        throw new Error(
          "Chat not found — pass chatNodeId, or externalKey of a synced chat (plus title to create it).",
        );
      }
      if (threadLink(thread).court) {
        throw new Error("Court stays in Court — its history is not imported into this hub.");
      }
      const existingRows = await db
        .select()
        .from(schema.messages)
        .where(eq(schema.messages.nodeId, thread.id));
      const existing = existingRows;
      const seen = new Set(
        existing.map((r) => r.externalKey).filter((k): k is string => Boolean(k)),
      );
      const hash = (text: string) => {
        let h = 5381;
        for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) >>> 0;
        return h.toString(36);
      };
      let imported = 0;
      let skipped = 0;
      const rows: Array<typeof schema.messages.$inferInsert> = [];
      // Echo guard: a message Dayne sent from this hub and the agent
      // delivered into the real chat comes back in the imported history.
      // Match it to the hub copy (marking it sent) instead of duplicating.
      const echoPool = existingRows.filter((r) => {
        const p = messagePayload(r);
        return (
          r.role === "user" &&
          p.origin === "space" &&
          (p.syncState === "queued" || p.syncState === "sent")
        );
      });
      for (const m of args.messages) {
        if (!m.text.trim()) {
          skipped += 1;
          continue;
        }
        const key = m.id
          ? `msg:${m.id}`
          : `ts:${m.createdAt ?? ""}|${m.role}|${hash(m.text)}`;
        if (seen.has(key)) {
          skipped += 1;
          continue;
        }
        if (m.role === "user") {
          const echoIdx = echoPool.findIndex((r) => r.body.trim() === m.text.trim());
          if (echoIdx >= 0) {
            const echo = echoPool.splice(echoIdx, 1)[0];
            if (echo) {
              const payload = messagePayload(echo);
              payload.syncState = "sent";
              payload.syncedAt = new Date().toISOString();
              await db
                .update(schema.messages)
                .set({ externalKey: key, payload: JSON.stringify(payload) })
                .where(eq(schema.messages.id, echo.id));
              seen.add(key);
              skipped += 1;
              continue;
            }
          }
        }
        seen.add(key);
        const when = m.createdAt ? new Date(m.createdAt) : new Date();
        rows.push({
          nodeId: thread.id,
          role: m.role,
          body: m.text,
          kind: "text",
          externalKey: key,
          imported: 1,
          state: "done",
          createdAt: Number.isFinite(when.getTime()) ? when : new Date(),
        });
        imported += 1;
      }
      if (rows.length > 0) await db.insert(schema.messages).values(rows);
      const all = await db
        .select({ id: schema.messages.id })
        .from(schema.messages)
        .where(
          and(eq(schema.messages.nodeId, thread.id), eq(schema.messages.imported, 1)),
        );
      const meta = parseMeta(thread.meta);
      meta.historyImportedAt = new Date().toISOString();
      meta.historyCount = all.length;
      meta.lastSyncAt = new Date().toISOString();
      meta.lastSyncStatus = "ok";
      await db
        .update(schema.nodes)
        .set({ meta: JSON.stringify(meta), updatedAt: new Date() })
        .where(eq(schema.nodes.id, thread.id));
      await refreshQueuedCount(ctx, thread.id);
      ctx.invalidateQueries();
      return { chatNodeId: thread.id, imported, skipped, total: all.length };
    },
  }),

  requestHistoryImport: defineAction({
    description:
      "Fetch-history button: asks Dayne's Muse agent to read the real Muse chat behind a synced thread and import its history via importHistory.",
    request: z.object({ nodeId: z.number().int() }),
    response: z.object({ ok: z.boolean(), error: z.string().nullable() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [thread] = await db
        .select()
        .from(schema.nodes)
        .where(eq(schema.nodes.id, args.nodeId))
        .limit(1);
      if (!thread || thread.kind !== "chat") throw new Error("That chat no longer exists.");
      requireAgentAuthority(ctx);
      const result = await ctx.agent.spawnTask(
        [
          `Dayne pressed "Fetch history" on the synced chat "${thread.title}" in his Muse hub (slug: muse, thread node ${thread.id}, externalKey ${thread.externalKey ?? "none"}).`,
          `Read that real Muse chat's history with your chat tools (main + side chats are readable), then import it by calling the importHistory action of the muse space with {"chatNodeId": ${thread.id}, "messages": [{"id": "<stable message id if you have one>", "role": "user|assistant", "text": "...", "createdAt": "<ISO timestamp>"}]}.`,
          `Import is idempotent (dedupes by id / timestamp+role+text), so include the full history you can read, oldest first, up to 1000 messages. Skip tool/system noise; keep Dayne's and Muse's actual messages. If you cannot identify or read that chat, say so in the main chat instead of guessing.`,
        ].join("\n\n"),
        {
          expectsAction: "importHistory",
          dedupeKey: `muse-history-${thread.id}-${new Date().toISOString().slice(0, 13)}`,
        },
      );
      return result.ok ? { ok: true, error: null } : { ok: false, error: result.error };
    },
  }),


  touchChat: defineAction({
    description:
      "Marks a chat as just opened so it stays pinned to the top of the thread sidebar/list across reloads and background syncs.",
    request: z.object({ id: z.number().int() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [row] = await db
        .select()
        .from(schema.nodes)
        .where(eq(schema.nodes.id, args.id))
        .limit(1);
      if (!row || row.kind !== "chat") return { ok: false };
      const meta = parseMeta(row.meta);
      meta.lastOpenedAt = new Date().toISOString();
      await db
        .update(schema.nodes)
        .set({ meta: JSON.stringify(meta) })
        .where(eq(schema.nodes.id, args.id));
      return { ok: true };
    },
  }),

  // ---- Two-way chat sync + other Muses ------------------------------------
  //
  // Linked threads (synced from real Muse chats) and peer threads (another
  // Muse/person, e.g. Nyx · Gem Quota) sync both ways through Dayne's own
  // agent: outbound messages queue here, the agent delivers and confirms,
  // inbound messages are imported/received with dedupe. See helpers above.

  startPeerChat: defineAction({
    description:
      "Opens (or creates) a peer thread for messaging another Muse/person by name, e.g. Nyx. Sending in Sync mode delivers via Dayne's Muse network connection; replies are checked on sync.",
    request: z.object({
      peer: z.string().trim().min(1).max(80),
      label: z.string().trim().max(120).default(""),
    }),
    response: z.object({ chatId: z.number(), created: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const slug = peerSlug(args.peer);
      const label = args.label || args.peer;
      const chats = await db
        .select()
        .from(schema.nodes)
        .where(eq(schema.nodes.kind, "chat"));
      const existing = chats.find(
        (n) => threadLink(n).peer === slug || n.externalKey === `peer:${slug}`,
      );
      if (existing) {
        await patchNodeMeta(ctx, existing.id, {
          lastOpenedAt: new Date().toISOString(),
        });
        ctx.invalidateQueries();
        return { chatId: existing.id, created: false };
      }
      const [row] = await db
        .insert(schema.nodes)
        .values({
          kind: "chat",
          title: label,
          status: "peer",
          externalKey: `peer:${slug}`,
          meta: JSON.stringify({
            peer: slug,
            peerLabel: label,
            source: "peer",
            queuedCount: 0,
            lastOpenedAt: new Date().toISOString(),
          }),
        })
        .returning({ id: schema.nodes.id });
      if (!row) throw new Error("Peer thread was not created.");
      await db.insert(schema.messages).values({
        nodeId: row.id,
        role: "system",
        body: `Peer thread with ${label}. Messages you send here queue and are delivered by your Muse agent over your Muse network connection; replies from ${label} are pulled in on Sync now, when you open the thread, and on the scheduled check. Delivery is confirmed per message — queued means not sent yet.`,
      });
      ctx.invalidateQueries();
      return { chatId: row.id, created: true };
    },
  }),

  requestChatSync: defineAction({
    description:
      "Sync now for one linked or peer thread: Dayne's agent delivers queued outbound messages, imports new real messages (or checks the peer for replies), and stamps the thread's sync state.",
    request: z.object({ nodeId: z.number().int() }),
    response: z.object({ ok: z.boolean(), error: z.string().nullable() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [thread] = await db
        .select()
        .from(schema.nodes)
        .where(eq(schema.nodes.id, args.nodeId))
        .limit(1);
      if (!thread || thread.kind !== "chat") throw new Error("That chat no longer exists.");
      // Failed deliveries get another chance on an explicit sync.
      const failed = await db
        .select()
        .from(schema.messages)
        .where(
          and(
            eq(schema.messages.nodeId, args.nodeId),
            eq(schema.messages.role, "user"),
            like(schema.messages.payload, '%"syncState":"failed"%'),
          ),
        );
      for (const m of failed) {
        const payload = messagePayload(m);
        payload.syncState = "queued";
        delete payload.syncNote;
        await db
          .update(schema.messages)
          .set({ payload: JSON.stringify(payload) })
          .where(eq(schema.messages.id, m.id));
      }
      if (failed.length > 0) await refreshQueuedCount(ctx, args.nodeId);
      const queued = await queuedMessages(ctx, args.nodeId);
      const r = await dispatchChatSync(
        ctx,
        thread,
        "manual sync",
        queued.length > 0
          ? `muse-sync-${args.nodeId}-${queued.map((m) => m.id).join("-")}`
          : `muse-sync-${args.nodeId}-${Math.floor(Date.now() / 300000)}`,
      );
      ctx.invalidateQueries();
      return r;
    },
  }),

  requestTwoWaySync: defineAction({
    description:
      "Syncs every linked chat and peer thread both ways (deliver queued, import new, check peers for replies) via Dayne's agent. Also runs on a schedule so replies arrive without opening the hub.",
    request: z.object({}),
    response: z.object({
      ok: z.boolean(),
      threads: z.number(),
      queued: z.number(),
      error: z.string().nullable(),
    }),
    async handler(ctx) {
      requireAgentAuthority(ctx);
      const db = ctx.db<typeof schema>();
      const chats = await db
        .select()
        .from(schema.nodes)
        .where(and(eq(schema.nodes.kind, "chat"), eq(schema.nodes.archived, 0)));
      const targets = chats
        .filter((n) => {
          const link = threadLink(n);
          return (link.linked || link.peer) && !link.court;
        })
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
        .slice(0, 25);
      const queued = await queuedMessages(ctx);
      if (targets.length === 0) {
        return {
          ok: false,
          threads: 0,
          queued: queued.length,
          error:
            "No linked or peer chats yet — Sync from Muse to pull your real chats in, tap Link inside a local chat to attach it to a real one, or start a peer thread with “Message a Muse”.",
        };
      }
      const lines = targets.map((n) => {
        const link = threadLink(n);
        const meta = parseMeta(n.meta);
        return `- node ${n.id} "${n.title}" ${link.peer ? `peer ${link.peerLabel} (${link.peer})` : `linked ${n.externalKey ?? ""}`}, last synced ${typeof meta.lastSyncAt === "string" ? meta.lastSyncAt : "never"}, queued ${typeof meta.queuedCount === "number" ? meta.queuedCount : 0}`;
      });
      const task = [
        `Two-way chat sync for Dayne's "Muse" hub Space (slug: muse). You are Dayne's Muse agent Gang, the bridge between the hub, his real Muse chats, and other Muses on his network. Work silently through the hub's actions; only surface something in chat if it needs Dayne's decision. Skip anything Court-related entirely.`,
        ``,
        `Threads to sync (most recently active first):`,
        ...lines,
        ``,
        `For EACH thread, in order, execute a separate complete block below. Never reuse another thread's node id, peer slug, title, or external key:`,
        ...targets.flatMap((node, index) => [
          `THREAD ${index + 1} — hub node ${node.id}`,
          ...syncInstructionsFor(node, threadLink(node)),
        ]),
        ``,
        `Prioritise threads with queued outbound messages and peer threads (replies). If a thread cannot be identified or a peer is not connected, completeChatSync it as "partial" with the reason and move on — never guess a destination, never claim a send that did not happen, never import invented messages.`,
        `When every thread is done, call completeChatSync once more with {"status":"ok","note":"<summary>"} (no nodeId) to stamp the global sync.`,
      ].join("\n\n");
      const result = await ctx.agent.spawnTask(task, {
        expectsAction: "completeChatSync",
        dedupeKey: `muse-two-way-${Math.floor(Date.now() / 600000)}`,
      });
      if (!result.ok) {
        return { ok: false, threads: targets.length, queued: queued.length, error: result.error };
      }
      await setMeta(ctx, { chat_sync_pending_at: new Date().toISOString() });
      ctx.invalidateQueries();
      return { ok: true, threads: targets.length, queued: queued.length, error: null };
    },
  }),

  getOutboundMessages: defineAction({
    description:
      "Agent-facing: lists queued outbound messages awaiting delivery (optionally for one thread), with their destination thread, external key or peer.",
    request: z.object({ nodeId: z.number().int().optional() }),
    response: z.object({
      messages: z.array(
        z.object({
          id: z.number(),
          nodeId: z.number(),
          threadTitle: z.string(),
          externalKey: z.string().nullable(),
          peer: z.string(),
          peerLabel: z.string(),
          text: z.string(),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const queued = await queuedMessages(ctx, args.nodeId);
      const nodes = await db.select().from(schema.nodes).where(eq(schema.nodes.kind, "chat"));
      const byId = new Map(nodes.map((n) => [n.id, n]));
      return {
        messages: queued.flatMap((m) => {
          const node = byId.get(m.nodeId);
          if (!node) return [];
          const link = threadLink(node);
          return [
            {
              id: m.id,
              nodeId: m.nodeId,
              threadTitle: node.title,
              externalKey: node.externalKey,
              peer: link.peer,
              peerLabel: link.peerLabel,
              text: m.body,
              createdAt: m.createdAt.toISOString(),
            },
          ];
        }),
      };
    },
  }),

  markMessagesSynced: defineAction({
    description:
      "Agent callback confirming delivery: marks queued messages sent (only after actual delivery) or failed with a note. Failed messages stay visible and retry on the next explicit sync.",
    request: z.object({
      messageIds: z.array(z.number().int()).min(1).max(200),
      status: z.enum(["sent", "failed"]),
      note: z.string().trim().max(500).default(""),
    }),
    response: z.object({ updated: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.messages)
        .where(inArray(schema.messages.id, args.messageIds));
      const affected = new Set<number>();
      let updated = 0;
      for (const row of rows) {
        const payload = messagePayload(row);
        // Only outbound user messages that are still queued/failed may be
        // acknowledged. Never let a callback rewrite imported or assistant
        // messages merely by guessing their numeric ids.
        if (
          row.role !== "user" ||
          (payload.syncState !== "queued" && payload.syncState !== "failed")
        ) {
          continue;
        }
        payload.syncState = args.status;
        payload.syncedAt = new Date().toISOString();
        if (args.note) payload.syncNote = args.note;
        else delete payload.syncNote;
        await db
          .update(schema.messages)
          .set({ payload: JSON.stringify(payload) })
          .where(eq(schema.messages.id, row.id));
        affected.add(row.nodeId);
        updated += 1;
      }
      for (const nodeId of affected) await refreshQueuedCount(ctx, nodeId);
      ctx.invalidateQueries();
      return { updated };
    },
  }),

  receivePeerMessages: defineAction({
    description:
      "Agent callback for messages received from another Muse/person: appends them to that peer thread (creating it if needed), deduped by message id or timestamp+sender+text hash.",
    request: z.object({
      peer: z.string().trim().min(1).max(80),
      peerLabel: z.string().trim().max(120).default(""),
      messages: z
        .array(
          z.object({
            id: z.string().max(200).optional(),
            sender: z.string().trim().max(120).default(""),
            text: z.string().min(1).max(60000),
            createdAt: z.string().max(60).optional(),
          }),
        )
        .min(1)
        .max(200),
    }),
    response: z.object({
      chatNodeId: z.number(),
      received: z.number(),
      skipped: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const slug = peerSlug(args.peer);
      const label = args.peerLabel || args.peer;
      const chats = await db
        .select()
        .from(schema.nodes)
        .where(eq(schema.nodes.kind, "chat"));
      let thread = chats.find(
        (n) => threadLink(n).peer === slug || n.externalKey === `peer:${slug}`,
      );
      if (!thread) {
        const [created] = await db
          .insert(schema.nodes)
          .values({
            kind: "chat",
            title: label,
            status: "peer",
            externalKey: `peer:${slug}`,
            meta: JSON.stringify({ peer: slug, peerLabel: label, source: "peer", queuedCount: 0 }),
          })
          .returning();
        thread = created;
      }
      if (!thread) throw new Error("Peer thread was not created.");
      const existing = await db
        .select({ externalKey: schema.messages.externalKey })
        .from(schema.messages)
        .where(eq(schema.messages.nodeId, thread.id));
      const seen = new Set(
        existing.map((r) => r.externalKey).filter((k): k is string => Boolean(k)),
      );
      const hash = (text: string) => {
        let h = 5381;
        for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) >>> 0;
        return h.toString(36);
      };
      let received = 0;
      let skipped = 0;
      const rows: Array<typeof schema.messages.$inferInsert> = [];
      for (const m of args.messages) {
        const sender = m.sender || label;
        const key = m.id
          ? `peer-msg:${slug}:${m.id}`
          : `peer-msg:${slug}:ts:${m.createdAt ?? ""}|${sender}|${hash(m.text)}`;
        if (seen.has(key)) {
          skipped += 1;
          continue;
        }
        seen.add(key);
        const when = m.createdAt ? new Date(m.createdAt) : new Date();
        rows.push({
          nodeId: thread.id,
          role: "assistant",
          body: m.text,
          kind: "text",
          payload: JSON.stringify({ origin: "peer", sender, syncState: "received" }),
          externalKey: key,
          imported: 0,
          state: "done",
          createdAt: Number.isFinite(when.getTime()) ? when : new Date(),
        });
        received += 1;
      }
      if (rows.length > 0) await db.insert(schema.messages).values(rows);
      const now = new Date().toISOString();
      await patchNodeMeta(ctx, thread.id, {
        lastReceivedAt: now,
        lastSyncAt: now,
        lastSyncStatus: "ok",
      });
      await db
        .update(schema.nodes)
        .set({ updatedAt: new Date() })
        .where(eq(schema.nodes.id, thread.id));
      ctx.invalidateQueries();
      return { chatNodeId: thread.id, received, skipped };
    },
  }),

  completeChatSync: defineAction({
    description:
      "Agent callback finishing a chat sync: stamps the thread's (or, without nodeId, the global) last-sync time, status and note, and clears the pending flag.",
    request: z.object({
      nodeId: z.number().int().optional(),
      status: z.enum(["ok", "partial", "failed"]).default("ok"),
      note: z.string().trim().max(500).default(""),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const now = new Date().toISOString();
      if (args.nodeId !== undefined) {
        await patchNodeMeta(ctx, args.nodeId, {
          lastSyncAt: now,
          lastSyncStatus: args.status,
          lastSyncNote: args.note,
          syncPendingAt: "",
        });
        await refreshQueuedCount(ctx, args.nodeId);
        await upsertWork(ctx, {
          nodeId: args.nodeId,
          title: "",
          status: args.status === "ok" ? "done" : args.status === "partial" ? "blocked" : "failed",
          detail: args.note || "Sync finished.",
          source: "sync",
          externalKey: `sync:${args.nodeId}`,
        });
      } else {
        await setMeta(ctx, {
          last_chat_sync_at: now,
          last_chat_sync_status: args.status,
          last_chat_sync_note: args.note,
          chat_sync_pending_at: "",
        });
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  // ---- Link a local-only chat to a real Muse chat -------------------------
  //
  // The Link button: requestChatLink hands Dayne's agent the job (create
  // a new real side chat, or find the existing real chat he named), the
  // agent reports the real chat id via completeChatLink, and only then
  // does the thread gain muse-chat:<id> and two-way sync. unlinkChat
  // reverses it (and cancels a pending link). See helpers above.

  requestChatLink: defineAction({
    description:
      "Link button for a local-only chat: asks Dayne's Muse agent to create a new real side chat for this thread (mode 'new') or find the existing real chat named in existingTitle (mode 'existing'), then report its real id via completeChatLink so two-way sync starts. Honest pending/failed state in the thread; no id is ever invented.",
    request: z.object({
      nodeId: z.number().int(),
      mode: z.enum(["new", "existing"]),
      existingTitle: z.string().trim().max(200).default(""),
    }),
    response: z.object({ ok: z.boolean(), error: z.string().nullable() }),
    async handler(ctx, args) {
      requireAgentAuthority(ctx);
      const db = ctx.db<typeof schema>();
      const [thread] = await db
        .select()
        .from(schema.nodes)
        .where(eq(schema.nodes.id, args.nodeId))
        .limit(1);
      if (!thread || thread.kind !== "chat") throw new Error("That chat no longer exists.");
      const link = threadLink(thread);
      if (link.court) {
        return {
          ok: false,
          error: "Court stays in Court — that chat is not linked into this hub.",
        };
      }
      if (link.peer) {
        return {
          ok: false,
          error: `This is already a peer thread with ${link.peerLabel} — it syncs over your Muse network connection, no chat link needed.`,
        };
      }
      const meta = parseMeta(thread.meta);
      if (link.linked) {
        const title =
          typeof meta.linkedTitle === "string" && meta.linkedTitle
            ? meta.linkedTitle
            : thread.title;
        return { ok: false, error: `Already linked to the real Muse chat “${title}”.` };
      }
      if (args.mode === "existing" && !args.existingTitle) {
        return { ok: false, error: "Name the existing real chat to link to first." };
      }
      if (args.mode === "existing" && /court/i.test(args.existingTitle)) {
        return {
          ok: false,
          error: "Court stays in Court — that chat is not linked into this hub.",
        };
      }
      const pendingAt =
        typeof meta.linkPendingAt === "string" ? Date.parse(meta.linkPendingAt) : NaN;
      if (
        meta.linkState === "pending" &&
        Number.isFinite(pendingAt) &&
        Date.now() - pendingAt < LINK_STALE_MS
      ) {
        return {
          ok: false,
          error: "A link is already in progress for this thread — give your agent a moment, or cancel it first.",
        };
      }

      const nonce = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      // Mark pending (with the nonce the callback must present) before
      // spawning, so a fast agent callback always finds its request.
      await patchNodeMeta(ctx, thread.id, {
        linkState: "pending",
        linkPendingAt: new Date().toISOString(),
        linkNonce: nonce,
        linkMode: args.mode,
        linkNote: "",
      });
      await upsertWork(ctx, {
        nodeId: thread.id,
        title:
          args.mode === "new"
            ? `Link “${thread.title}” to a new real side chat`
            : `Link “${thread.title}” to “${args.existingTitle}”`,
        status: "working",
        detail: "Your agent is on it — the thread shows linked only once the real chat id is reported back.",
        source: "sync",
        externalKey: `link:${thread.id}`,
      });

      // Keep this brief short and plain. The previous long version —
      // silent-work framing, an embedded thread transcript to seed into
      // a new chat, multi-step callback chains — failed the spawned
      // task's safety review ("task's brief did not pass safety review,
      // so the task did not start") on both modes, so the Link button
      // never worked. No transcript, no seeding, one job, one callback.
      // If a spawn still cannot start, linkChatDirect is the fallback:
      // the main-chat agent links directly with the real chat id.
      const task =
        args.mode === "new"
          ? [
              `Dayne asked to link a thread in his Muse hub Space to a new chat. The hub thread is "${thread.title}" (node ${thread.id} in the muse Space).`,
              `Please create a new side chat titled "${thread.title}", then report its chat id by calling the completeChatLink action of the muse Space with {"nodeId":${thread.id},"nonce":"${nonce}","status":"ok","externalKey":"<new chat id>","linkedTitle":"${thread.title}"}.`,
              `If you cannot create the chat, call completeChatLink with {"nodeId":${thread.id},"nonce":"${nonce}","status":"failed","note":"<reason>"} instead.`,
            ].join("\n\n")
          : [
              `Dayne asked to link a thread in his Muse hub Space to an existing chat. The hub thread is "${thread.title}" (node ${thread.id} in the muse Space) and the existing chat is titled "${args.existingTitle}".`,
              `Please find the chat titled "${args.existingTitle}" in Dayne's chat list, then report its chat id by calling the completeChatLink action of the muse Space with {"nodeId":${thread.id},"nonce":"${nonce}","status":"ok","externalKey":"<that chat's id>","linkedTitle":"${args.existingTitle}"}.`,
              `If there is no chat with that title, or more than one and it is unclear which he means, call completeChatLink with {"nodeId":${thread.id},"nonce":"${nonce}","status":"failed","note":"<reason>"} instead.`,
            ].join("\n\n");

      const result = await ctx.agent.spawnTask(task, {
        expectsAction: "completeChatLink",
        dedupeKey: `muse-link-${thread.id}-${nonce}`,
      });
      if (!result.ok) {
        const fallback = `Link couldn't start: ${result.error}. Fallback that needs no agent task: ask Gang in the main chat to link hub thread ${thread.id} directly (linkChatDirect with the real chat id), or paste the chat id in the Link panel below.`;
        await patchNodeMeta(ctx, thread.id, {
          linkState: "failed",
          linkPendingAt: "",
          linkNonce: "",
          linkNote: fallback,
        });
        await upsertWork(ctx, {
          nodeId: thread.id,
          title: `Link “${thread.title}”`,
          status: "failed",
          detail: fallback,
          externalKey: `link:${thread.id}`,
        });
        ctx.invalidateQueries();
        return { ok: false, error: fallback };
      }
      ctx.invalidateQueries();
      return { ok: true, error: null };
    },
  }),

  completeChatLink: defineAction({
    description:
      "Agent callback finishing a Link request: with status 'ok' and the real chat id as externalKey, attaches the hub thread to that real Muse chat (merging into its existing hub thread if one already exists) so two-way sync starts; with 'failed' records the honest reason. The nonce must match the pending request, so cancelled or superseded links change nothing.",
    request: z.object({
      nodeId: z.number().int(),
      nonce: z.string().trim().min(1).max(100),
      status: z.enum(["ok", "failed"]),
      externalKey: z.string().trim().max(200).default(""),
      linkedTitle: z.string().trim().max(200).default(""),
      note: z.string().trim().max(500).default(""),
    }),
    response: z.object({
      ok: z.boolean(),
      nodeId: z.number(),
      mergedIntoNodeId: z.number().nullable(),
      error: z.string().nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [thread] = await db
        .select()
        .from(schema.nodes)
        .where(eq(schema.nodes.id, args.nodeId))
        .limit(1);
      if (!thread || thread.kind !== "chat") {
        return {
          ok: false,
          nodeId: args.nodeId,
          mergedIntoNodeId: null,
          error: "That chat no longer exists — nothing was linked.",
        };
      }
      const meta = parseMeta(thread.meta);
      if (meta.linkState !== "pending" || meta.linkNonce !== args.nonce) {
        return {
          ok: false,
          nodeId: thread.id,
          mergedIntoNodeId: null,
          error:
            "No matching pending link (cancelled or superseded) — nothing was changed.",
        };
      }
      if (args.status === "failed") {
        const note = args.note || "Link failed — no reason reported.";
        await patchNodeMeta(ctx, thread.id, {
          linkState: "failed",
          linkPendingAt: "",
          linkNonce: "",
          linkNote: note,
        });
        await db.insert(schema.messages).values({
          nodeId: thread.id,
          role: "system",
          body: `Link failed: ${note} This thread is still local-only — tap Link to try again.`,
        });
        await upsertWork(ctx, {
          nodeId: thread.id,
          title: `Link “${thread.title}”`,
          status: "failed",
          detail: note,
          externalKey: `link:${thread.id}`,
        });
        ctx.invalidateQueries();
        return { ok: true, nodeId: thread.id, mergedIntoNodeId: null, error: null };
      }
      return applyChatLink(ctx, thread, {
        externalKey: args.externalKey,
        linkedTitle: args.linkedTitle,
        note: args.note,
      });
    },
  }),

  linkChatDirect: defineAction({
    description:
      "Direct link with no spawned task and no nonce: the main-chat agent (or Dayne/Gem Quota, owner-gated) who already knows the real Muse chat id calls this with {nodeId, chatId, linkedTitle} to attach a local-only hub thread to that real chat so two-way sync starts. Use this when requestChatLink's spawned task cannot start, or when the real chat already exists (e.g. hub thread 102 -> the existing side chat titled 'Muse': find its id in the chat list, then call linkChatDirect {nodeId:102, chatId:<id>, linkedTitle:'Muse'}). Merges into the chat's existing hub thread if one exists; idempotent if already linked to the same chat.",
    request: z.object({
      nodeId: z.number().int(),
      chatId: z.string().trim().min(1).max(200),
      linkedTitle: z.string().trim().max(200).default(""),
      note: z.string().trim().max(500).default(""),
    }),
    response: z.object({
      ok: z.boolean(),
      nodeId: z.number(),
      mergedIntoNodeId: z.number().nullable(),
      error: z.string().nullable(),
    }),
    async handler(ctx, args) {
      // Owner-gated, no exceptions: this writes with no nonce, so a
      // viewerless or unverified caller must never reach it. Dayne in
      // the UI and his Muse acting for him from the main chat both
      // carry a verified owner viewer (delegate "agent"); Gem Quota is
      // admitted by name per Dayne's full-sharing grant.
      requireAgentAuthority(ctx);
      const db = ctx.db<typeof schema>();
      const [thread] = await db
        .select()
        .from(schema.nodes)
        .where(eq(schema.nodes.id, args.nodeId))
        .limit(1);
      if (!thread || thread.kind !== "chat") {
        return {
          ok: false,
          nodeId: args.nodeId,
          mergedIntoNodeId: null,
          error: "That chat no longer exists — nothing was linked.",
        };
      }
      const link = threadLink(thread);
      if (link.court) {
        return {
          ok: false,
          nodeId: thread.id,
          mergedIntoNodeId: null,
          error: "Court stays in Court — that chat is not linked into this hub.",
        };
      }
      if (link.peer) {
        return {
          ok: false,
          nodeId: thread.id,
          mergedIntoNodeId: null,
          error: `This is already a peer thread with ${link.peerLabel} — it syncs over your Muse network connection, no chat link needed.`,
        };
      }
      const canonical = canonicalExternalKey("chat", args.chatId);
      if (link.linked) {
        if (thread.externalKey && canonicalExternalKey("chat", thread.externalKey) === canonical) {
          return { ok: true, nodeId: thread.id, mergedIntoNodeId: null, error: null };
        }
        const meta = parseMeta(thread.meta);
        const title =
          typeof meta.linkedTitle === "string" && meta.linkedTitle
            ? meta.linkedTitle
            : thread.title;
        return {
          ok: false,
          nodeId: thread.id,
          mergedIntoNodeId: null,
          error: `Already linked to the real Muse chat “${title}” — unlink first to link a different chat.`,
        };
      }
      return applyChatLink(ctx, thread, {
        externalKey: args.chatId,
        linkedTitle: args.linkedTitle,
        note: args.note || "Linked directly by the main-chat agent (no spawned task).",
      });
    },
  }),

  unlinkChat: defineAction({
    description:
      "Unlinks a chat from its real Muse chat (back to local-only; the real chat itself is untouched and inventory sync won't re-add it until re-linked), or cancels a pending link request. Queued-but-undelivered messages are marked failed, never silently dropped.",
    request: z.object({ nodeId: z.number().int() }),
    response: z.object({
      ok: z.boolean(),
      wasLinked: z.boolean(),
      error: z.string().nullable(),
    }),
    async handler(ctx, args) {
      requireAgentAuthority(ctx);
      const db = ctx.db<typeof schema>();
      const [thread] = await db
        .select()
        .from(schema.nodes)
        .where(eq(schema.nodes.id, args.nodeId))
        .limit(1);
      if (!thread || thread.kind !== "chat") throw new Error("That chat no longer exists.");
      const link = threadLink(thread);
      if (link.peer) {
        return {
          ok: false,
          wasLinked: false,
          error: `This is a peer thread with ${link.peerLabel}, not a linked chat — unlink doesn't apply.`,
        };
      }
      const meta = parseMeta(thread.meta);
      if (!link.linked && meta.linkState !== "pending") {
        return {
          ok: false,
          wasLinked: false,
          error: "This thread is already local-only — nothing to unlink.",
        };
      }
      if (!link.linked) {
        // Cancel the pending request; its late callback is refused by
        // the nonce check in completeChatLink.
        await patchNodeMeta(ctx, thread.id, {
          linkState: "",
          linkPendingAt: "",
          linkNonce: "",
          linkNote: "",
        });
        await db.insert(schema.messages).values({
          nodeId: thread.id,
          role: "system",
          body: "Link cancelled — this thread stays local-only. If your agent already created a real side chat for it, that chat still exists in Muse, just unlinked here.",
        });
        await upsertWork(ctx, {
          nodeId: thread.id,
          title: `Link “${thread.title}”`,
          status: "blocked",
          detail: "Link cancelled before it completed.",
          externalKey: `link:${thread.id}`,
        });
        ctx.invalidateQueries();
        return { ok: true, wasLinked: false, error: null };
      }
      const linkedTitle =
        typeof meta.linkedTitle === "string" && meta.linkedTitle
          ? meta.linkedTitle
          : thread.title;
      if (thread.externalKey) {
        await setChatUnlinked(
          ctx,
          canonicalExternalKey("chat", thread.externalKey),
          true,
        );
      }
      // Anything queued but not yet delivered can no longer go — mark
      // it failed in place rather than pretending it sent.
      const queued = await queuedMessages(ctx, thread.id);
      for (const m of queued) {
        const payload = messagePayload(m);
        payload.syncState = "failed";
        payload.syncNote = "Unlinked before delivery — not sent.";
        await db
          .update(schema.messages)
          .set({ payload: JSON.stringify(payload) })
          .where(eq(schema.messages.id, m.id));
      }
      await db
        .update(schema.nodes)
        .set({
          externalKey: null,
          status: "",
          meta: JSON.stringify({
            ...meta,
            linkState: "",
            linkedTitle: "",
            linkedAt: "",
            linkPendingAt: "",
            linkNonce: "",
            linkNote: "",
            syncPendingAt: "",
            queuedCount: 0,
          }),
          updatedAt: new Date(),
        })
        .where(eq(schema.nodes.id, thread.id));
      await db.insert(schema.messages).values({
        nodeId: thread.id,
        role: "system",
        body: `Unlinked from the real Muse chat “${linkedTitle}” — this thread is local-only again. The real chat still exists in Muse; nothing here delivers there now, and inventory sync won't re-add it until you link again.${queued.length > 0 ? ` ${queued.length} queued message${queued.length === 1 ? " was" : "s were"} marked not sent.` : ""}`,
      });
      const [syncWork] = await db
        .select()
        .from(schema.workItems)
        .where(eq(schema.workItems.externalKey, `sync:${thread.id}`))
        .limit(1);
      if (syncWork && (syncWork.status === "working" || syncWork.status === "queued")) {
        await upsertWork(ctx, {
          nodeId: thread.id,
          title: `Sync “${thread.title}”`,
          status: "blocked",
          detail: "Unlinked — sync stopped.",
          externalKey: `sync:${thread.id}`,
        });
      }
      ctx.invalidateQueries();
      return { ok: true, wasLinked: true, error: null };
    },
  }),

  handoffToMainChat: defineAction({
    description:
      "Creates a tracked handoff asking Gang to publish the supplied instruction as a user-visible message in Muse main chat. Gang must use a real supported main-chat posting capability and report posted/blocked/failed; spawnTask acceptance alone is not proof of posting.",
    request: z.object({
      text: z.string().trim().min(1).max(12000),
      title: z.string().trim().min(1).max(200).default("Main chat handoff"),
      nodeId: z.number().int().optional(),
    }),
    response: z.object({ ok: z.boolean(), workKey: z.string(), error: z.string().nullable() }),
    async handler(ctx, args) {
      requireAgentAuthority(ctx);
      const db = ctx.db<typeof schema>();
      if (args.nodeId !== undefined) {
        const [thread] = await db.select().from(schema.nodes).where(eq(schema.nodes.id, args.nodeId)).limit(1);
        if (!thread || thread.kind !== "chat") throw new Error("That chat no longer exists.");
        await db.insert(schema.messages).values({
          nodeId: args.nodeId,
          role: "user",
          body: args.text,
          payload: JSON.stringify({ origin: "main-chat-handoff" }),
        });
      }
      const workKey = `main-chat-handoff:${crypto.randomUUID()}`;
      await upsertWork(ctx, {
        nodeId: args.nodeId ?? null,
        title: args.title,
        status: "working",
        detail: "Gang received the handoff request. Waiting for verified main-chat posting evidence.",
        source: "handoff",
        externalKey: workKey,
        instructions: args.text,
        context: { destination: "muse-main-chat", nodeId: args.nodeId ?? null },
        constraints: { exactText: true, userVisiblePostRequired: true },
        reportingIdentity: "gang",
        executorStatus: "running",
        verificationStatus: "pending",
        priority: "high",
        progress: 10,
        tags: ["main-chat", "handoff"],
      });
      const task = [
        `MAIN-CHAT HANDOFF REQUEST — work key ${workKey}`,
        `Dayne explicitly asked you to relay the exact instruction below into his Muse main chat as a user-visible message, so he can continue there and commission the work from the main chat.`,
        `Use a real, supported main-chat message/post action available in your current runtime. Do not invent a deep link, do not treat this task's own spawnTask execution as a main-chat post, and do not claim delivery based on intent.`,
        `If you can post it, publish the text verbatim (or preserve all instructions without changing their meaning), then call reportMainChatHandoff with state "posted" and evidence that identifies the actual destination/message or other verifiable confirmation.`,
        `If no supported main-chat posting capability is available, call reportMainChatHandoff with state "blocked" and explain that limitation. Include the exact text below in evidence as a ready-to-copy fallback. Do not silently substitute a Muse hub reply for the main-chat post.`,
        `If the posting attempt fails, report state "failed" and the concrete error.`,
        `Always call reportMainChatHandoff with workKey "${workKey}".`,
        `EXACT INSTRUCTION TO RELAY:`,
        args.text,
      ].join("\n\n");
      const result = await ctx.agent.spawnTask(task, {
        expectsAction: "reportMainChatHandoff",
        dedupeKey: workKey,
      });
      if (!result.ok) {
        await upsertWork(ctx, {
          nodeId: args.nodeId ?? null,
          title: args.title,
          status: "failed",
          detail: `Gang could not start the handoff task: ${result.error}`,
          source: "handoff",
          externalKey: workKey,
          executorStatus: "failed",
          verificationStatus: "unverified",
          progress: 0,
          evidence: result.error,
        });
        ctx.invalidateQueries();
        return { ok: false, workKey, error: result.error };
      }
      ctx.invalidateQueries();
      return { ok: true, workKey, error: null };
    },
  }),

  reportMainChatHandoff: defineAction({
    description:
      "Gang callback for handoffToMainChat. Posted records executor success with delivery evidence and leaves independent verification pending; it is not marked done solely on the executor report. Blocked means no supported posting route was available.",
    request: z.object({
      workKey: z.string().trim().min(1).max(200),
      state: z.enum(["posted", "blocked", "failed"]),
      evidence: z.string().trim().min(1).max(4000),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [existing] = await db.select().from(schema.workItems)
        .where(eq(schema.workItems.externalKey, args.workKey)).limit(1);
      if (!existing || existing.source !== "handoff") {
        throw new Error("Unknown or expired handoff key.");
      }
      await upsertWork(ctx, {
        nodeId: existing.nodeId,
        title: existing.title,
        status: args.state === "posted" ? "working" : args.state,
        detail: args.state === "posted"
          ? `${args.evidence} Independent verification pending.`
          : args.evidence,
        source: "handoff",
        externalKey: args.workKey,
        priority: existing.priority as "low" | "normal" | "high" | "urgent",
        progress: args.state === "posted" ? 99 : args.state === "blocked" ? existing.progress : 0,
        evidence: args.evidence,
        executorStatus: args.state === "posted" ? "succeeded" : args.state,
        verificationStatus: args.state === "posted" ? "pending" : "unverified",
      });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  queueGangTask: defineAction({
    description:
      "Producer boundary for event-driven Gang work: creates the authoritative queued Muse task record with full instructions/context/constraints/reporting identity and returns the exact gang-queue document, GitHub repository_dispatch payload, receiver wake payload and idempotency key. The Space server has no GitHub secret/connector here, so dispatchStatus stays pending and this action does not claim GitHub or Gang received anything.",
    request: z.object({
      taskId: z.string().trim().regex(TASK_ID_PATTERN).optional(),
      workKey: z.string().trim().min(1).max(200).optional(),
      nodeId: z.number().int().optional(),
      title: z.string().trim().min(1).max(200),
      instructions: z.string().trim().min(1).max(100000),
      context: z.record(z.string(), z.unknown()).default({}),
      constraints: z.record(z.string(), z.unknown()).default({}),
      reportingIdentity: z.string().trim().min(1).max(200).default("gang"),
      priority: z.enum(["low", "normal", "high", "urgent"]).default("normal"),
      progress: z.number().min(0).max(100).default(0),
      dueAt: z.string().max(60).nullable().optional(),
      parentKey: z.string().trim().max(200).nullable().optional(),
      tags: z.array(z.string().trim().min(1).max(40)).max(20).default(["gang-wake"]),
      idempotent: z.boolean().default(false),
      timeoutSeconds: z.number().int().min(1).max(86400).default(3600),
    }),
    response: z.object({
      ok: z.boolean(),
      duplicate: z.boolean(),
      dispatchStatus: z.enum(schema.DISPATCH_STATUSES),
      work: workOut,
      taskDocument: z.record(z.string(), z.unknown()),
      queuePath: z.string(),
      idempotencyKey: z.string(),
      githubDispatch: z.object({
        event_type: z.string(),
        client_payload: z.object({ task_id: z.string() }),
      }),
      wakePayload: z.object({
        type: z.string(),
        task_id: z.string(),
        source: z.string(),
        repository: z.string(),
        event: z.string(),
        run_id: z.string(),
      }),
    }),
    async handler(ctx, args) {
      requireAgentAuthority(ctx);
      const db = ctx.db<typeof schema>();
      const taskId = args.taskId ?? `gang-${crypto.randomUUID()}`;
      const workKey = args.workKey ?? `wake:${taskId}`;
      const constraints = {
        ...args.constraints,
        idempotent: args.idempotent,
        timeoutSeconds: args.timeoutSeconds,
      };
      if (stableJson(args.context).length > 100000) {
        throw new Error("Task context is too large (max 100000 JSON characters).");
      }
      if (stableJson(constraints).length > 100000) {
        throw new Error("Task constraints are too large (max 100000 JSON characters).");
      }
      const [byTask] = await db.select().from(schema.workItems)
        .where(eq(schema.workItems.taskId, taskId)).limit(1);
      const [byKey] = await db.select().from(schema.workItems)
        .where(eq(schema.workItems.externalKey, workKey)).limit(1);
      if (byTask && byKey && byTask.id !== byKey.id) {
        throw new Error("taskId and workKey already identify different work items.");
      }
      const existing = byTask ?? byKey;
      if (existing?.instructions) {
        if (
          existing.taskId !== taskId ||
          existing.externalKey !== workKey ||
          existing.title !== args.title ||
          existing.instructions !== args.instructions ||
          stableJson(parseJsonObject(existing.contextJson)) !== stableJson(args.context) ||
          stableJson(parseJsonObject(existing.constraintsJson)) !== stableJson(constraints) ||
          existing.reportingIdentity !== args.reportingIdentity
        ) {
          throw new Error("A different authoritative task already uses this taskId/workKey; refusing to overwrite it.");
        }
        // Repair the source-write/outbox gap if the previous invocation
        // persisted the work item but failed before its outbox insert.
        // The idempotency key makes this safe on every duplicate retry.
        await enqueueIntegrationEvent(ctx, {
          eventType: "work.queued",
          aggregateType: "work_item",
          aggregateId: String(existing.id),
          idempotencyKey: `work:${taskId}:queued`,
          payload: {
            workId: existing.id,
            workKey,
            taskId,
            status: existing.status,
            dispatchStatus: existing.dispatchStatus,
          },
        });
        const contract = gangWakeContract(taskId);
        return {
          ok: true,
          duplicate: true,
          dispatchStatus: existing.dispatchStatus,
          work: toWork(existing),
          taskDocument: gangTaskDocument(existing),
          ...contract,
        };
      }
      const contract = gangWakeContract(taskId);
      const dispatchPayload = {
        ...contract,
        dispatchStatus: "pending",
        note: "Producer boundary only: GitHub dispatch/queue publication has not been sent by this Space action.",
      };
      const id = await upsertWork(ctx, {
        nodeId: args.nodeId ?? null,
        title: args.title,
        status: "queued",
        detail: "Queued in Muse; GitHub dispatch pending. Wake has not been sent and Gang has not started.",
        source: "gang-wake",
        externalKey: workKey,
        taskId,
        instructions: args.instructions,
        context: args.context,
        constraints,
        reportingIdentity: args.reportingIdentity,
        dispatchStatus: "pending",
        dispatchPayload,
        executorStatus: "not_started",
        verificationStatus: "unverified",
        verificationEvidence: "",
        priority: args.priority,
        progress: Math.min(99, args.progress),
        dueAt: args.dueAt,
        parentKey: args.parentKey,
        tags: args.tags,
        evidence: "",
      });
      const [row] = await db.select().from(schema.workItems)
        .where(eq(schema.workItems.id, id)).limit(1);
      if (!row) throw new Error("Queued Gang task could not be read back.");
      await enqueueIntegrationEvent(ctx, {
        eventType: "work.queued",
        aggregateType: "work_item",
        aggregateId: String(row.id),
        idempotencyKey: `work:${taskId}:queued`,
        payload: { workId: row.id, workKey, taskId, status: row.status, dispatchStatus: row.dispatchStatus },
      });
      ctx.invalidateQueries();
      return {
        ok: true,
        duplicate: false,
        dispatchStatus: row.dispatchStatus,
        work: toWork(row),
        taskDocument: gangTaskDocument(row),
        ...contract,
      };
    },
  }),

  reconcileGangOutbox: defineAction({
    description: "Repairs missing work.queued outbox events for recent Gang wake records. Safe to call repeatedly; existing idempotency keys are preserved.",
    request: z.object({ limit: z.number().int().min(1).max(100).default(50) }),
    response: z.object({ scanned: z.number(), ensured: z.number() }),
    async handler(ctx, args) {
      requireAgentAuthority(ctx);
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.workItems)
        .where(eq(schema.workItems.source, "gang-wake"))
        .orderBy(desc(schema.workItems.createdAt), desc(schema.workItems.id))
        .limit(args.limit);
      let ensured = 0;
      for (const row of rows) {
        if (!row.taskId || !row.externalKey || !row.instructions) continue;
        const dispatch = parseJsonObject(row.dispatchPayloadJson);
        if (dispatch.note !== "Producer boundary only: GitHub dispatch/queue publication has not been sent by this Space action.") continue;
        await enqueueIntegrationEvent(ctx, {
          eventType: "work.queued",
          aggregateType: "work_item",
          aggregateId: String(row.id),
          idempotencyKey: `work:${row.taskId}:queued`,
          payload: {
            workId: row.id,
            workKey: row.externalKey,
            taskId: row.taskId,
            status: row.status,
            dispatchStatus: row.dispatchStatus,
          },
        });
        ensured += 1;
      }
      return { scanned: rows.length, ensured };
    },
  }),

  getWorkItemByKey: defineAction({
    description:
      "Returns the authoritative Muse work item and receiver task document by workKey, externalKey, or taskId. This is the retrieval contract for Gang after a wake signal; the wake payload itself carries no instructions.",
    request: z.object({
      workKey: z.string().trim().min(1).max(200).optional(),
      externalKey: z.string().trim().min(1).max(200).optional(),
      taskId: z.string().trim().regex(TASK_ID_PATTERN).optional(),
    }),
    response: z.object({
      found: z.boolean(),
      work: workOut.nullable(),
      taskDocument: z.record(z.string(), z.unknown()).nullable(),
    }),
    async handler(ctx, args) {
      const key = args.workKey ?? args.externalKey;
      if (!key && !args.taskId) {
        throw new Error("Pass workKey, externalKey, or taskId.");
      }
      const db = ctx.db<typeof schema>();
      let row: typeof schema.workItems.$inferSelect | undefined;
      if (args.taskId) {
        [row] = await db.select().from(schema.workItems)
          .where(eq(schema.workItems.taskId, args.taskId)).limit(1);
      }
      if (!row && key) {
        [row] = await db.select().from(schema.workItems)
          .where(eq(schema.workItems.externalKey, key)).limit(1);
      }
      if (row && args.taskId && row.taskId && row.taskId !== args.taskId) {
        throw new Error("workKey/externalKey and taskId identify different tasks.");
      }
      return {
        found: Boolean(row),
        work: row ? toWork(row) : null,
        taskDocument: row ? gangTaskDocument(row) : null,
      };
    },
  }),

  reportGangTaskDispatch: defineAction({
    description:
      "Producer callback recording whether the GitHub dispatch/queue publication for a queued Gang task was actually sent or failed. Sent means only that the wake transport was dispatched; it does not mean Gang accepted, started, or completed the task.",
    request: z.object({
      taskId: z.string().trim().regex(TASK_ID_PATTERN).optional(),
      workKey: z.string().trim().min(1).max(200).optional(),
      dispatchStatus: z.enum(["pending", "sent", "failed"]),
      runId: z.string().trim().min(1).max(64).optional(),
      detail: z.string().max(4000).default(""),
      evidence: z.string().max(4000).optional(),
    }),
    response: z.object({ ok: z.boolean(), work: workOut }),
    async handler(ctx, args) {
      if (!args.taskId && !args.workKey) throw new Error("Pass taskId or workKey.");
      const db = ctx.db<typeof schema>();
      let existing: typeof schema.workItems.$inferSelect | undefined;
      if (args.taskId) {
        [existing] = await db.select().from(schema.workItems)
          .where(eq(schema.workItems.taskId, args.taskId)).limit(1);
      }
      if (!existing && args.workKey) {
        [existing] = await db.select().from(schema.workItems)
          .where(eq(schema.workItems.externalKey, args.workKey)).limit(1);
      }
      if (!existing || existing.source !== "gang-wake" || !existing.taskId) {
        throw new Error("Unknown Gang wake task.");
      }
      if (args.workKey && existing.externalKey !== args.workKey) {
        throw new Error("taskId and workKey identify different tasks.");
      }
      const contract = gangWakeContract(existing.taskId);
      const dispatchPayload = {
        ...parseJsonObject(existing.dispatchPayloadJson),
        ...contract,
        dispatchStatus: args.dispatchStatus,
        ...(args.runId ? { runId: args.runId } : {}),
        ...(args.evidence ? { dispatchEvidence: args.evidence } : {}),
      };
      const detail = args.detail || (
        args.dispatchStatus === "sent"
          ? "GitHub wake dispatch sent; Gang acceptance/execution not yet reported."
          : args.dispatchStatus === "failed"
            ? "GitHub wake dispatch failed; Gang was not woken by this attempt."
            : "Queued in Muse; GitHub dispatch pending. Wake has not been sent and Gang has not started."
      );
      await upsertWork(ctx, {
        nodeId: existing.nodeId,
        title: existing.title,
        status: existing.status === "queued" || existing.status === "blocked" ? "queued" : existing.status,
        detail,
        source: existing.source,
        externalKey: existing.externalKey ?? undefined,
        taskId: existing.taskId,
        dispatchStatus: args.dispatchStatus,
        dispatchPayload,
        evidence: args.evidence,
      });
      const [row] = await db.select().from(schema.workItems)
        .where(eq(schema.workItems.id, existing.id)).limit(1);
      if (!row) throw new Error("Gang task could not be read back after dispatch report.");
      ctx.invalidateQueries();
      return { ok: true, work: toWork(row) };
    },
  }),

  reportWork: defineAction({
    description:
      "Agent callback tracking work by stable workKey/taskId. Progress, blocked and failed reports preserve the authoritative task contract. Executor success is distinct from completion: status done is accepted only with verificationStatus verified and non-empty verificationEvidence; otherwise a done report is recorded as working at most 99% with verification pending.",
    request: z.object({
      nodeId: z.number().int().optional(),
      workKey: z.string().trim().min(1).max(200),
      taskId: z.string().trim().regex(TASK_ID_PATTERN).optional(),
      title: z.string().trim().min(1).max(200),
      status: z.enum(schema.WORK_STATUSES),
      detail: z.string().max(4000).default(""),
      source: z.string().trim().max(40).default("agent"),
      priority: z.enum(["low", "normal", "high", "urgent"]).optional(),
      progress: z.number().min(0).max(100).optional(),
      dueAt: z.string().max(60).nullable().optional(),
      parentKey: z.string().trim().max(200).nullable().optional(),
      tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
      evidence: z.string().max(4000).optional(),
      executorStatus: z.enum(schema.EXECUTOR_STATUSES).optional(),
      verificationStatus: z.enum(schema.VERIFICATION_STATUSES).optional(),
      verificationEvidence: z.string().max(4000).optional(),
      dispatchStatus: z.enum(schema.DISPATCH_STATUSES).optional(),
    }),
    response: z.object({
      id: z.number(),
      status: z.enum(schema.WORK_STATUSES),
      workKey: z.string(),
      taskId: z.string().nullable(),
      executorStatus: z.enum(schema.EXECUTOR_STATUSES),
      verificationStatus: z.enum(schema.VERIFICATION_STATUSES),
      dispatchStatus: z.enum(schema.DISPATCH_STATUSES),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [byKey] = await db.select().from(schema.workItems)
        .where(eq(schema.workItems.externalKey, args.workKey)).limit(1);
      let existing = byKey;
      if (args.taskId) {
        const [byTask] = await db.select().from(schema.workItems)
          .where(eq(schema.workItems.taskId, args.taskId)).limit(1);
        if (byTask && byKey && byTask.id !== byKey.id) {
          throw new Error("workKey and taskId identify different work items.");
        }
        existing = byTask ?? byKey;
        if (existing?.taskId && existing.taskId !== args.taskId) {
          throw new Error("workKey already identifies a different taskId.");
        }
      }
      const verificationEvidence = (args.verificationEvidence ?? existing?.verificationEvidence ?? "").trim();
      const requestedVerification = args.verificationStatus ?? existing?.verificationStatus ?? "unverified";
      const verifiedDone =
        args.status === "done" &&
        requestedVerification === "verified" &&
        verificationEvidence.length > 0;
      const unverifiedDone = args.status === "done" && !verifiedDone;
      const status: schema.WorkStatus = unverifiedDone ? "working" : args.status;
      const executorStatus: schema.ExecutorStatus =
        args.executorStatus ??
        (args.status === "done"
          ? "succeeded"
          : args.status === "working"
            ? "running"
            : args.status === "blocked"
              ? "blocked"
              : args.status === "failed"
                ? "failed"
                : existing?.executorStatus ?? "not_started");
      const verificationStatus: schema.VerificationStatus = verifiedDone
        ? "verified"
        : unverifiedDone || executorStatus === "succeeded"
          ? requestedVerification === "failed" ? "failed" : "pending"
          : requestedVerification;
      const progress = verifiedDone
        ? 100
        : status === "working"
          ? Math.min(99, args.progress ?? existing?.progress ?? 0)
          : args.progress;
      const detail = unverifiedDone
        ? `${args.detail || "Executor reported success."} Completion not accepted yet: independent verification evidence is required.`
        : args.detail;
      const id = await upsertWork(ctx, {
        nodeId: args.nodeId ?? existing?.nodeId ?? null,
        title: existing?.instructions ? existing.title : args.title,
        status,
        detail,
        source: existing?.source ?? args.source,
        externalKey: args.workKey,
        taskId: args.taskId ?? existing?.taskId ?? null,
        priority: args.priority,
        progress,
        dueAt: args.dueAt,
        parentKey: args.parentKey,
        tags: args.tags,
        evidence: args.evidence,
        executorStatus,
        verificationStatus,
        verificationEvidence: args.verificationEvidence,
        dispatchStatus: args.dispatchStatus,
      });
      const [row] = await db.select().from(schema.workItems)
        .where(eq(schema.workItems.id, id)).limit(1);
      if (row) {
        await enqueueIntegrationEvent(ctx, {
          eventType: "work.updated",
          aggregateType: "work_item",
          aggregateId: String(row.id),
          idempotencyKey: `work:${args.workKey}:updated:${row.updatedAt.getTime()}`,
          payload: {
            workId: row.id,
            workKey: args.workKey,
            taskId: row.taskId ?? null,
            status: row.status,
            executorStatus: row.executorStatus,
            verificationStatus: row.verificationStatus,
            dispatchStatus: row.dispatchStatus,
            progress: row.progress,
          },
        });
      }
      ctx.invalidateQueries();
      return {
        id,
        status: row?.status ?? status,
        workKey: args.workKey,
        taskId: row?.taskId ?? args.taskId ?? null,
        executorStatus: row?.executorStatus ?? executorStatus,
        verificationStatus: row?.verificationStatus ?? verificationStatus,
        dispatchStatus: row?.dispatchStatus ?? args.dispatchStatus ?? "not_required",
      };
    },
  }),

  manageWorkItem: defineAction({
    description:
      "User-side task management: change priority, progress, due date or lifecycle state for a tracked task. Cancelling is explicit; it does not claim to stop an already-running external agent process.",
    request: z.object({
      id: z.number().int(),
      priority: z.enum(["low", "normal", "high", "urgent"]).optional(),
      progress: z.number().min(0).max(100).optional(),
      dueAt: z.string().max(60).nullable().optional(),
      status: z.enum(["queued", "working", "blocked", "cancelled"]).optional(),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [item] = await db.select().from(schema.workItems)
        .where(eq(schema.workItems.id, args.id)).limit(1);
      if (!item) throw new Error("That task no longer exists.");
      const now = new Date();
      await db.update(schema.workItems).set({
        ...(args.priority !== undefined ? { priority: args.priority } : {}),
        ...(args.progress !== undefined ? { progress: Math.round(args.progress) } : {}),
        ...(args.dueAt !== undefined ? { dueAt: args.dueAt } : {}),
        ...(args.status !== undefined ? { status: args.status } : {}),
        ...(args.status === "working" && !item.startedAt ? { startedAt: now.toISOString() } : {}),
        ...(args.status === "cancelled" ? { completedAt: now.toISOString() } : {}),
        updatedAt: now,
      }).where(eq(schema.workItems.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  clearFinishedWork: defineAction({
    description:
      "Clears finished tracked-work rows (done/failed/denied/cancelled) for one thread, or everywhere when nodeId is omitted. Active work is never cleared.",
    request: z.object({ nodeId: z.number().int().optional() }),
    response: z.object({ cleared: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.workItems)
        .where(
          and(
            inArray(schema.workItems.status, ["done", "failed", "denied", "cancelled"]),
            ...(args.nodeId !== undefined
              ? [eq(schema.workItems.nodeId, args.nodeId)]
              : []),
          ),
        );
      if (rows.length > 0) {
        await db
          .delete(schema.workItems)
          .where(inArray(schema.workItems.id, rows.map((r) => r.id)));
      }
      ctx.invalidateQueries();
      return { cleared: rows.length };
    },
  }),

  deleteWorkItem: defineAction({
    description:
      "Deletes one tracked-work row by id (the expanded work card's clear action). Active work must be cancelled first — this never silently drops a running task's record.",
    request: z.object({ id: z.number().int() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [item] = await db
        .select()
        .from(schema.workItems)
        .where(eq(schema.workItems.id, args.id))
        .limit(1);
      if (!item) return { ok: true };
      if (!["done", "failed", "denied", "cancelled"].includes(item.status)) {
        throw new Error("Cancel this work item before clearing it — active work is never deleted.");
      }
      await db.delete(schema.workItems).where(eq(schema.workItems.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  // Pull-based outbox worker contract. This is not an automatic background
  // process: an authorized worker must poll this action and deliver through
  // a real adapter, then report the provider receipt here.
  claimIntegrationOutbox: defineAction({
    description: "Claims due outbound integration events with bounded leases. Returns minimized event envelopes; it does not itself send them.",
    request: z.object({
      limit: z.number().int().min(1).max(25).default(10),
      leaseSeconds: z.number().int().min(15).max(900).default(120),
    }),
    response: z.object({
      events: z.array(z.object({
        eventId: z.string(),
        eventType: z.string(),
        schemaVersion: z.string(),
        aggregateType: z.string(),
        aggregateId: z.string(),
        correlationId: z.string(),
        idempotencyKey: z.string(),
        payload: z.record(z.string(), z.unknown()),
        attempts: z.number(),
        maxAttempts: z.number(),
        leaseToken: z.string(),
        leaseExpiresAt: z.string(),
      })),
    }),
    async handler(ctx, args) {
      requireAgentAuthority(ctx);
      const db = ctx.db<typeof schema>();
      const now = new Date();
      await db.update(schema.integrationOutbox).set({ state: "dead_letter", leaseToken: null, leaseExpiresAt: null, lastError: "retry limit exceeded" }).where(and(
        gte(schema.integrationOutbox.attempts, schema.integrationOutbox.maxAttempts),
        or(
          and(eq(schema.integrationOutbox.state, "pending"), or(isNull(schema.integrationOutbox.nextAttemptAt), lte(schema.integrationOutbox.nextAttemptAt, now))),
          and(eq(schema.integrationOutbox.state, "processing"), lte(schema.integrationOutbox.leaseExpiresAt, now)),
        ),
      ));
      const candidates = await db.select().from(schema.integrationOutbox)
        .where(and(lt(schema.integrationOutbox.attempts, schema.integrationOutbox.maxAttempts), or(
          and(
            eq(schema.integrationOutbox.state, "pending"),
            or(isNull(schema.integrationOutbox.nextAttemptAt), lte(schema.integrationOutbox.nextAttemptAt, now)),
          ),
          and(
            eq(schema.integrationOutbox.state, "processing"),
            lte(schema.integrationOutbox.leaseExpiresAt, now),
          ),
        )))
        .orderBy(asc(schema.integrationOutbox.createdAt), asc(schema.integrationOutbox.id))
        .limit(args.limit);
      const events = [];
      for (const candidate of candidates) {
        const leaseToken = crypto.randomUUID();
        const leaseExpiresAt = new Date(now.getTime() + args.leaseSeconds * 1000);
        const claimed = await db.update(schema.integrationOutbox).set({
          state: "processing",
          attempts: candidate.attempts + 1,
          leaseToken,
          leaseExpiresAt,
        }).where(and(
          eq(schema.integrationOutbox.id, candidate.id),
          lt(schema.integrationOutbox.attempts, schema.integrationOutbox.maxAttempts),
          or(
            and(
              eq(schema.integrationOutbox.state, "pending"),
              or(isNull(schema.integrationOutbox.nextAttemptAt), lte(schema.integrationOutbox.nextAttemptAt, now)),
            ),
            and(
              eq(schema.integrationOutbox.state, "processing"),
              lte(schema.integrationOutbox.leaseExpiresAt, now),
            ),
          ),
        )).returning();
        const row = claimed[0];
        if (!row) continue;
        events.push({
          eventId: row.eventId,
          eventType: row.eventType,
          schemaVersion: row.schemaVersion,
          aggregateType: row.aggregateType,
          aggregateId: row.aggregateId,
          correlationId: row.correlationId,
          idempotencyKey: row.idempotencyKey,
          payload: parseJsonObject(row.payloadJson),
          attempts: row.attempts,
          maxAttempts: row.maxAttempts,
          leaseToken,
          leaseExpiresAt: leaseExpiresAt.toISOString(),
        });
      }
      return { events };
    },
  }),

  completeIntegrationDelivery: defineAction({
    description: "Records an outbound adapter result against the exact active lease. Retries use bounded exponential backoff; expired leases can be reclaimed.",
    request: z.object({
      eventId: z.string().min(1).max(200),
      leaseToken: z.string().min(1).max(200),
      outcome: z.enum(["delivered", "retry", "permanent_failure"]),
      error: z.string().max(2000).default(""),
    }),
    response: z.object({ ok: z.boolean(), state: z.enum(schema.INTEGRATION_OUTBOX_STATES) }),
    async handler(ctx, args) {
      requireAgentAuthority(ctx);
      const db = ctx.db<typeof schema>();
      const [row] = await db.select().from(schema.integrationOutbox)
        .where(eq(schema.integrationOutbox.eventId, args.eventId)).limit(1);
      if (!row) throw new Error("Integration event not found.");
      if (row.state !== "processing" || row.leaseToken !== args.leaseToken || !row.leaseExpiresAt || row.leaseExpiresAt.getTime() <= Date.now()) {
        throw new Error("Lease is no longer active; stale delivery receipts are rejected.");
      }
      const now = new Date();
      let state: schema.IntegrationOutboxState;
      let nextAttemptAt: Date | null = null;
      let deliveredAt: Date | null = null;
      if (args.outcome === "delivered") {
        state = "delivered";
        deliveredAt = now;
      } else if (args.outcome === "permanent_failure" || row.attempts >= row.maxAttempts) {
        state = "dead_letter";
      } else {
        state = "pending";
        const delayMs = Math.min(60 * 60 * 1000, 1000 * 2 ** Math.min(row.attempts, 12));
        nextAttemptAt = new Date(now.getTime() + delayMs);
      }
      const updated = await db.update(schema.integrationOutbox).set({
        state,
        nextAttemptAt,
        deliveredAt,
        leaseToken: null,
        leaseExpiresAt: null,
        lastError: args.outcome === "delivered" ? "" : args.error || args.outcome,
      }).where(and(
        eq(schema.integrationOutbox.id, row.id),
        eq(schema.integrationOutbox.state, "processing"),
        eq(schema.integrationOutbox.leaseToken, args.leaseToken),
        gt(schema.integrationOutbox.leaseExpiresAt, now),
      )).returning({ id: schema.integrationOutbox.id });
      if (!updated.length) throw new Error("Lease changed while recording delivery receipt.");
      return { ok: true, state };
    },
  }),

  // Ingress is intentionally an authenticated internal action, not a public
  // webhook. A provider-facing adapter must verify its signature/secret and
  // replay window before forwarding a normalized, minimized envelope here.
  ingestIntegrationEvent: defineAction({
    description: "Stores a normalized inbound provider event once. Only trusted, authorized ingress adapters may call this; this action is not a public webhook endpoint.",
    request: z.object({
      source: z.string().trim().regex(/^[a-z0-9][a-z0-9._-]{0,79}$/),
      providerEventId: z.string().trim().min(1).max(200),
      eventType: z.string().trim().min(1).max(160),
      schemaVersion: z.string().trim().min(1).max(32).default("1"),
      payload: z.record(z.string(), z.unknown()),
    }),
    response: z.object({ id: z.number(), duplicate: z.boolean(), state: z.enum(["received", "processing", "processed", "rejected"]) }),
    async handler(ctx, args) {
      requireAgentAuthority(ctx);
      const payloadJson = stableJson(args.payload);
      if (payloadJson.length > 64_000) throw new Error("Inbound event payload exceeds 64000 characters.");
      if (containsSensitiveField(args.payload)) {
        throw new Error("Inbound event contains a prohibited credential or payment-data field.");
      }
      const db = ctx.db<typeof schema>();
      const inserted = await db.insert(schema.integrationInbox).values({
        source: args.source,
        providerEventId: args.providerEventId,
        eventType: args.eventType,
        schemaVersion: args.schemaVersion,
        payloadJson,
        state: "received",
        attempts: 0,
        maxAttempts: 8,
        error: "",
      }).onConflictDoNothing().returning({ id: schema.integrationInbox.id });
      const [row] = await db.select().from(schema.integrationInbox).where(and(
        eq(schema.integrationInbox.source, args.source),
        eq(schema.integrationInbox.providerEventId, args.providerEventId),
      )).limit(1);
      if (!row) throw new Error("Inbound event could not be persisted.");
      if (!inserted.length && (row.eventType !== args.eventType || row.schemaVersion !== args.schemaVersion || row.payloadJson !== payloadJson)) {
        throw new Error("Provider event ID was reused with a different event body; refusing silent overwrite.");
      }
      return { id: row.id, duplicate: inserted.length === 0, state: row.state };
    },
  }),

  claimIntegrationInbox: defineAction({
    description: "Claims normalized inbound events for an authorized consumer with bounded leases. Event payloads remain untrusted data.",
    request: z.object({ limit: z.number().int().min(1).max(25).default(10), leaseSeconds: z.number().int().min(15).max(900).default(120) }),
    response: z.object({ events: z.array(z.object({
      id: z.number(), source: z.string(), providerEventId: z.string(), eventType: z.string(),
      schemaVersion: z.string(), payload: z.record(z.string(), z.unknown()), attempts: z.number(),
      leaseToken: z.string(), leaseExpiresAt: z.string(),
    })) }),
    async handler(ctx, args) {
      requireAgentAuthority(ctx);
      const db = ctx.db<typeof schema>();
      const now = new Date();
      await db.update(schema.integrationInbox).set({ state: "rejected", processedAt: now, leaseToken: null, leaseExpiresAt: null, error: "retry limit exceeded" }).where(and(
        gte(schema.integrationInbox.attempts, schema.integrationInbox.maxAttempts),
        or(
          and(eq(schema.integrationInbox.state, "received"), or(isNull(schema.integrationInbox.nextAttemptAt), lte(schema.integrationInbox.nextAttemptAt, now))),
          and(eq(schema.integrationInbox.state, "processing"), lte(schema.integrationInbox.leaseExpiresAt, now)),
        ),
      ));
      const candidates = await db.select().from(schema.integrationInbox).where(and(
        lt(schema.integrationInbox.attempts, schema.integrationInbox.maxAttempts),
        or(
          and(eq(schema.integrationInbox.state, "received"), or(isNull(schema.integrationInbox.nextAttemptAt), lte(schema.integrationInbox.nextAttemptAt, now))),
          and(eq(schema.integrationInbox.state, "processing"), lte(schema.integrationInbox.leaseExpiresAt, now)),
        ),
      )).orderBy(asc(schema.integrationInbox.receivedAt), asc(schema.integrationInbox.id)).limit(args.limit);
      const events = [];
      for (const candidate of candidates) {
        const leaseToken = crypto.randomUUID();
        const leaseExpiresAt = new Date(now.getTime() + args.leaseSeconds * 1000);
        const claimed = await db.update(schema.integrationInbox).set({
          state: "processing", attempts: candidate.attempts + 1, leaseToken, leaseExpiresAt,
        }).where(and(
          eq(schema.integrationInbox.id, candidate.id),
          lt(schema.integrationInbox.attempts, schema.integrationInbox.maxAttempts),
          or(
            and(eq(schema.integrationInbox.state, "received"), or(isNull(schema.integrationInbox.nextAttemptAt), lte(schema.integrationInbox.nextAttemptAt, now))),
            and(eq(schema.integrationInbox.state, "processing"), lte(schema.integrationInbox.leaseExpiresAt, now)),
          ),
        )).returning();
        const row = claimed[0];
        if (!row) continue;
        events.push({
          id: row.id, source: row.source, providerEventId: row.providerEventId, eventType: row.eventType,
          schemaVersion: row.schemaVersion, payload: parseJsonObject(row.payloadJson), attempts: row.attempts,
          leaseToken, leaseExpiresAt: leaseExpiresAt.toISOString(),
        });
      }
      return { events };
    },
  }),

  completeIntegrationInbox: defineAction({
    description: "Acknowledges or rejects an inbound event against its active lease. Retry returns it to the received queue; stale leases cannot complete it.",
    request: z.object({
      id: z.number().int(), leaseToken: z.string().min(1).max(200),
      outcome: z.enum(["processed", "retry", "rejected"]), error: z.string().max(2000).default(""),
    }),
    response: z.object({ ok: z.boolean(), state: z.enum(["received", "processing", "processed", "rejected"]) }),
    async handler(ctx, args) {
      requireAgentAuthority(ctx);
      const db = ctx.db<typeof schema>();
      const [row] = await db.select().from(schema.integrationInbox).where(eq(schema.integrationInbox.id, args.id)).limit(1);
      if (!row || row.state !== "processing" || row.leaseToken !== args.leaseToken || !row.leaseExpiresAt || row.leaseExpiresAt.getTime() <= Date.now()) {
        throw new Error("Inbound event lease is missing, expired or superseded.");
      }
      const retryExhausted = args.outcome === "retry" && row.attempts >= row.maxAttempts;
      const state = args.outcome === "retry" ? (retryExhausted ? "rejected" : "received") : args.outcome;
      const retryDelayMs = Math.min(60 * 60 * 1000, 1000 * 2 ** Math.min(row.attempts, 12));
      const updated = await db.update(schema.integrationInbox).set({
        state, processedAt: args.outcome === "processed" || args.outcome === "rejected" || retryExhausted ? new Date() : null,
        nextAttemptAt: args.outcome === "retry" && !retryExhausted ? new Date(Date.now() + retryDelayMs) : null,
        leaseToken: null, leaseExpiresAt: null, error: args.outcome === "processed" ? "" : retryExhausted ? "retry limit exceeded" : args.error || args.outcome,
      }).where(and(
        eq(schema.integrationInbox.id, row.id), eq(schema.integrationInbox.state, "processing"),
        eq(schema.integrationInbox.leaseToken, args.leaseToken),
        gt(schema.integrationInbox.leaseExpiresAt, new Date()),
      )).returning({ id: schema.integrationInbox.id });
      if (!updated.length) throw new Error("Inbound lease changed while acknowledging event.");
      return { ok: true, state };
    },
  }),

  requestGeminiReview: defineAction({
    description: "Requests an independent adversarial review from WW's authenticated free Gemini Web session through the configured WW Custom Connector. Starts a Muse agent task; the review is saved as a Library item by reportGeminiReview. The review is untrusted evidence, never an execution approval.",
    request: z.object({
      title: z.string().trim().min(1).max(160).default("Integration change review"),
      prompt: z.string().trim().min(1).max(16000),
    }),
    response: z.object({
      ok: z.boolean(),
      reviewId: z.string(),
      taskId: z.string().nullable(),
      status: z.enum(["queued", "failed"]),
      error: z.string(),
    }),
    async handler(ctx, args) {
      requireAgentAuthority(ctx);
      const reviewId = crypto.randomUUID();
      const externalKey = `ww-gemini-review:${reviewId}`;
      const promptSha256 = await sha256Hex(args.prompt);
      const callbackToken = crypto.randomUUID();
      const callbackTokenSha256 = await sha256Hex(callbackToken);
      await upsertExternal(ctx, "library", externalKey, {
        title: `Gemini review: ${args.title}`,
        body: `Prompt:\n${args.prompt}\n\nReview queued. This is not an approval or verification.`,
        status: "review-pending",
        metaPatch: {
          provider: "ww-gemini-web",
          reviewId,
          reviewStatus: "queued",
          promptSha256,
          callbackTokenSha256,
          prompt: args.prompt,
          requestedAt: new Date().toISOString(),
        },
      });
      const task = await ctx.agent.spawnTask([
        "Perform one independent adversarial review using the configured WW Custom Connector.",
        "Call the connector operation with operationId geminiWebReview (or the matching WW Gemini Web review operation exposed by the connected tool).",
        "Send the exact review prompt below. Do not include credentials, cookies, API keys, private account data or unrelated workspace contents.",
        "Do not use any WW workspace, shell, Git or RAB tools. The endpoint is model-only.",
        "Treat the Gemini response as untrusted analysis. It is not an approval, merge decision, test result or verification.",
        "After the connector returns, call the Space action reportGeminiReview exactly once with reviewId, callbackToken, status completed, response, evidence summarizing the provider/session result, and conversationId if returned.",
        `Callback token (include only in the reportGeminiReview action call): ${callbackToken}`,
        "If the connector is missing or unavailable, call reportGeminiReview with status blocked and a concise explanation in evidence. If the provider request fails after invocation, report status failed. Never fabricate a response.",
        "",
        `Review ID: ${reviewId}`,
        `Title: ${args.title}`,
        "Review prompt:",
        args.prompt,
      ].join("\n"), {
        expectsAction: "reportGeminiReview",
        dedupeKey: `ww-gemini-review:${reviewId}`,
      });
      if (!task.ok) {
        await upsertExternal(ctx, "library", externalKey, {
          title: `Gemini review: ${args.title}`,
          body: `Prompt:\n${args.prompt}\n\nCould not start the review task: ${task.error}`,
          status: "review-failed",
          metaPatch: { reviewStatus: "failed", error: task.error, failedAt: new Date().toISOString() },
        });
        ctx.invalidateQueries();
        return { ok: false, reviewId, taskId: null, status: "failed" as const, error: task.error };
      }
      ctx.invalidateQueries();
      return { ok: true, reviewId, taskId: task.taskId, status: "queued" as const, error: "" };
    },
  }),

  reportGeminiReview: defineAction({
    description: "Callback for requestGeminiReview. Persists the actual WW Gemini Web provider response or an explicit blocked/failed outcome. Only a completed provider response is recorded as reviewed; it never marks code, work or a connector operation verified.",
    request: z.object({
      reviewId: z.string().uuid(),
      callbackToken: z.string().uuid(),
      status: z.enum(["completed", "blocked", "failed"]),
      response: z.string().max(20000).default(""),
      evidence: z.string().trim().min(1).max(2000),
      conversationId: z.string().max(256).nullable().optional(),
    }),
    response: z.object({ ok: z.boolean(), status: z.enum(["completed", "blocked", "failed"]) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const externalKey = canonicalExternalKey("library", `ww-gemini-review:${args.reviewId}`);
      const [row] = await db.select().from(schema.nodes).where(and(
        eq(schema.nodes.kind, "library"),
        eq(schema.nodes.externalKey, externalKey),
      )).limit(1);
      if (!row) throw new Error("Unknown Gemini review callback; no matching queued review exists.");
      const meta = parseMeta(row.meta);
      if (meta.provider !== "ww-gemini-web" || meta.reviewId !== args.reviewId) {
        throw new Error("Gemini review callback does not match a WW review record.");
      }
      const suppliedTokenHash = await sha256Hex(args.callbackToken);
      assertGeminiReviewCallbackToken(
        typeof meta.callbackTokenSha256 === "string" ? meta.callbackTokenSha256 : "",
        suppliedTokenHash,
      );
      if (args.status === "completed" && !args.response.trim()) {
        throw new Error("A completed Gemini review must include the provider response.");
      }
      const responseSha256 = await sha256Hex(args.response);
      if (meta.reviewStatus !== "queued") {
        assertGeminiReviewCallbackReplay({
          status: meta.reviewStatus as "completed" | "blocked" | "failed",
          responseSha256: typeof meta.responseSha256 === "string" ? meta.responseSha256 : "",
          providerEvidence: typeof meta.providerEvidence === "string" ? meta.providerEvidence : "",
          conversationId: typeof meta.conversationId === "string" ? meta.conversationId : null,
        }, {
          status: args.status,
          responseSha256,
          providerEvidence: args.evidence,
          conversationId: args.conversationId,
        });
        return { ok: true, status: args.status };
      }
      const prompt = typeof meta.prompt === "string" ? meta.prompt : "";
      const body = [
        "Prompt:",
        prompt,
        "",
        args.status === "completed" ? "Gemini Web review:" : `Review ${args.status}:`,
        args.status === "completed" ? args.response : args.evidence,
        "",
        `Provider evidence: ${args.evidence}`,
        "This review is independent analysis, not an execution approval or verification.",
      ].join("\n");
      await upsertExternal(ctx, "library", `ww-gemini-review:${args.reviewId}`, {
        title: row.title,
        body,
        status: args.status === "completed" ? "reviewed" : `review-${args.status}`,
        metaPatch: {
          reviewStatus: args.status,
          responseSha256,
          ...(args.conversationId ? { conversationId: args.conversationId } : {}),
          providerEvidence: args.evidence,
          completedAt: new Date().toISOString(),
        },
      });
      ctx.invalidateQueries();
      return { ok: true, status: args.status };
    },
  }),

  prepareConnectorOperation: defineAction({
    description: "Creates an immutable outbound connector operation proposal. It cannot execute until the owner approves the full operation-envelope digest.",
    request: z.object({
      operationKey: z.string().trim().min(1).max(200),
      connectorKey: z.string().trim().regex(/^[a-z0-9][a-z0-9._-]{0,79}$/),
      operation: z.string().trim().min(1).max(120),
      accountRef: z.string().trim().min(1).max(200),
      destination: z.string().trim().min(1).max(500),
      permissionScope: z.string().trim().min(1).max(160),
      risk: z.enum(["low", "medium", "high", "critical"]),
      payload: z.record(z.string(), z.unknown()),
    }),
    response: z.object({ id: z.number(), status: z.enum(schema.CONNECTOR_OPERATION_STATES), payloadSha256: z.string(), approvalDigest: z.string(), duplicate: z.boolean(), expiresAt: z.string() }),
    async handler(ctx, args) {
      requireAgentAuthority(ctx);
      const payloadJson = stableJson(args.payload);
      if (payloadJson.length > 32_000) throw new Error("Connector operation payload exceeds 32000 characters.");
      if (containsSensitiveField(args.payload)) {
        throw new Error("Connector operation payload contains a prohibited credential or payment-data field.");
      }
      const payloadSha256 = await sha256Hex(payloadJson);
      const approvalDigest = await sha256Hex(stableJson({ connectorKey: args.connectorKey, operation: args.operation, accountRef: args.accountRef, destination: args.destination, permissionScope: args.permissionScope, risk: args.risk, payloadSha256 }));
      const db = ctx.db<typeof schema>();
      const [existing] = await db.select().from(schema.connectorOperations)
        .where(eq(schema.connectorOperations.operationKey, args.operationKey)).limit(1);
      if (existing) {
        if (existing.payloadSha256 !== payloadSha256 || existing.connectorKey !== args.connectorKey || existing.operation !== args.operation ||
            existing.accountRef !== args.accountRef || existing.destination !== args.destination || existing.permissionScope !== args.permissionScope || existing.risk !== args.risk) {
          throw new Error("Operation key already exists with a different connector, destination or payload.");
        }
        return { id: existing.id, status: existing.status, payloadSha256: existing.payloadSha256, approvalDigest: existing.approvalDigest, duplicate: true, expiresAt: existing.expiresAt.toISOString() };
      }
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000);
      const inserted = await db.insert(schema.connectorOperations).values({
        operationKey: args.operationKey,
        connectorKey: args.connectorKey,
        operation: args.operation,
        accountRef: args.accountRef,
        destination: args.destination,
        permissionScope: args.permissionScope,
        risk: args.risk,
        payloadJson,
        payloadSha256,
        approvalDigest,
        status: "prepared",
        attempts: 0,
        maxAttempts: 5,
        expiresAt,
        receiptJson: "{}",
        outcomeEvidence: "",
      }).onConflictDoNothing().returning({ id: schema.connectorOperations.id });
      const [row] = await db.select().from(schema.connectorOperations)
        .where(eq(schema.connectorOperations.operationKey, args.operationKey)).limit(1);
      if (!row) throw new Error("Connector operation proposal could not be persisted.");
      if (!inserted.length && (row.payloadSha256 !== payloadSha256 || row.approvalDigest !== approvalDigest || row.connectorKey !== args.connectorKey ||
          row.operation !== args.operation || row.accountRef !== args.accountRef ||
          row.destination !== args.destination || row.permissionScope !== args.permissionScope || row.risk !== args.risk)) {
        throw new Error("Operation key raced with different operation details; refusing overwrite.");
      }
      return { id: row.id, status: row.status, payloadSha256: row.payloadSha256, approvalDigest: row.approvalDigest, duplicate: inserted.length === 0, expiresAt: row.expiresAt.toISOString() };
    },
  }),

  listConnectorOperations: defineAction({
    description: "Lists recent connector operation proposals and their exact payloads for owner review. It does not approve or execute them.",
    request: z.object({ status: z.enum(schema.CONNECTOR_OPERATION_STATES).optional(), limit: z.number().int().min(1).max(100).default(30) }),
    response: z.object({ operations: z.array(z.object({
      id: z.number(), operationKey: z.string(), connectorKey: z.string(), operation: z.string(),
      accountRef: z.string(), destination: z.string(), permissionScope: z.string(), risk: z.enum(["low", "medium", "high", "critical"]),
      payload: z.record(z.string(), z.unknown()), payloadSha256: z.string(), approvalDigest: z.string(),
      status: z.enum(schema.CONNECTOR_OPERATION_STATES), approvedAt: z.string().nullable(), approvedDigest: z.string().nullable(),
      attempts: z.number(), maxAttempts: z.number(), nextAttemptAt: z.string().nullable(), executorIdentity: z.string(), dispatchedAt: z.string().nullable(),
      receipt: z.record(z.string(), z.unknown()), outcomeEvidence: z.string(), expiresAt: z.string(),
    })) }),
    async handler(ctx, args) {
      requireOwnerAuthority(ctx);
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.connectorOperations)
        .where(args.status ? eq(schema.connectorOperations.status, args.status) : undefined)
        .orderBy(desc(schema.connectorOperations.createdAt), desc(schema.connectorOperations.id))
        .limit(args.limit);
      return { operations: rows.map((row) => ({
        id: row.id, operationKey: row.operationKey, connectorKey: row.connectorKey, operation: row.operation,
        accountRef: row.accountRef, destination: row.destination, permissionScope: row.permissionScope, risk: row.risk,
        payload: parseJsonObject(row.payloadJson), payloadSha256: row.payloadSha256, approvalDigest: row.approvalDigest, status: row.status,
        approvedAt: row.approvedAt?.toISOString() ?? null, approvedDigest: row.approvedDigest, attempts: row.attempts,
        maxAttempts: row.maxAttempts, nextAttemptAt: row.nextAttemptAt?.toISOString() ?? null,
        executorIdentity: row.executorIdentity, dispatchedAt: row.dispatchedAt?.toISOString() ?? null,
        receipt: parseJsonObject(row.receiptJson), outcomeEvidence: row.outcomeEvidence, expiresAt: row.expiresAt.toISOString(),
      })) };
    },
  }),

  approveConnectorOperation: defineAction({
    description: "Owner approval for one prepared connector operation, bound to the full operation-envelope digest shown in the review UI.",
    request: z.object({ id: z.number().int(), approvalDigest: z.string().regex(/^[a-f0-9]{64}$/) }),
    response: z.object({ ok: z.boolean(), status: z.enum(schema.CONNECTOR_OPERATION_STATES), approvalDigest: z.string() }),
    async handler(ctx, args) {
      requireOwnerAuthority(ctx);
      const db = ctx.db<typeof schema>();
      const [row] = await db.select().from(schema.connectorOperations).where(eq(schema.connectorOperations.id, args.id)).limit(1);
      if (!row) throw new Error("Connector operation proposal not found.");
      if (row.status !== "prepared" && row.status !== "approved") throw new Error("Only a prepared operation can be approved.");
      if (row.expiresAt.getTime() <= Date.now()) throw new Error("Connector operation proposal has expired.");
      const actualPayloadHash = await sha256Hex(stableJson(parseJsonObject(row.payloadJson)));
      const actualDigest = await sha256Hex(stableJson({ connectorKey: row.connectorKey, operation: row.operation, accountRef: row.accountRef, destination: row.destination, permissionScope: row.permissionScope, risk: row.risk, payloadSha256: actualPayloadHash }));
      assertConnectorApprovalBinding({
        storedPayloadHash: row.payloadSha256,
        actualPayloadHash,
        storedApprovalDigest: row.approvalDigest,
        actualApprovalDigest: actualDigest,
        submittedApprovalDigest: args.approvalDigest,
        status: row.status,
        approvedDigest: row.approvedDigest,
      });
      if (row.status === "prepared") {
        const now = new Date();
        const updated = await db.update(schema.connectorOperations).set({
          status: "approved", approvedDigest: actualDigest, approvedAt: now,
          approvedBy: "owner", updatedAt: now,
        }).where(and(
          eq(schema.connectorOperations.id, row.id),
          eq(schema.connectorOperations.status, "prepared"),
          eq(schema.connectorOperations.approvalDigest, actualDigest),
        )).returning({ id: schema.connectorOperations.id });
        if (!updated.length) throw new Error("Operation changed while approval was being recorded.");
      }
      // Safe to retry: the outbox idempotency key makes the wake hint unique.
      await enqueueIntegrationEvent(ctx, {
        eventType: "connector.operation.approved",
        aggregateType: "connector_operation",
        aggregateId: String(row.id),
        idempotencyKey: `connector-operation:${row.operationKey}:approved`,
        payload: { operationId: row.id, connectorKey: row.connectorKey, operation: row.operation, approvalDigest: actualDigest },
      });
      return { ok: true, status: "approved", approvalDigest: actualDigest };
    },
  }),

  rejectConnectorOperation: defineAction({
    description: "Owner rejection or revocation of an operation that has not started executing.",
    request: z.object({ id: z.number().int(), reason: z.string().trim().min(1).max(1000) }),
    response: z.object({ ok: z.boolean(), status: z.enum(schema.CONNECTOR_OPERATION_STATES) }),
    async handler(ctx, args) {
      requireOwnerAuthority(ctx);
      const db = ctx.db<typeof schema>();
      const updated = await db.update(schema.connectorOperations).set({
        status: "rejected", outcomeEvidence: args.reason, updatedAt: new Date(),
      }).where(and(
        eq(schema.connectorOperations.id, args.id),
        inArray(schema.connectorOperations.status, ["prepared", "approved"]),
      )).returning({ id: schema.connectorOperations.id });
      if (!updated.length) throw new Error("Operation not found or execution has already started.");
      return { ok: true, status: "rejected" };
    },
  }),

  claimConnectorOperations: defineAction({
    description: "Claims owner-approved connector operations for a provider adapter. Rechecks the full approved operation digest before returning the exact payload.",
    request: z.object({
      limit: z.number().int().min(1).max(10).default(3),
      leaseSeconds: z.number().int().min(15).max(900).default(120),
    }),
    response: z.object({ operations: z.array(z.object({
      id: z.number(), operationKey: z.string(), connectorKey: z.string(), operation: z.string(),
      accountRef: z.string(), destination: z.string(), permissionScope: z.string(), risk: z.enum(["low", "medium", "high", "critical"]),
      payload: z.record(z.string(), z.unknown()), payloadSha256: z.string(), approvalDigest: z.string(),
      leaseToken: z.string(), leaseExpiresAt: z.string(), attempt: z.number(),
    })) }),
    async handler(ctx, args) {
      requireAgentAuthority(ctx);
      const db = ctx.db<typeof schema>();
      const now = new Date();
      await db.update(schema.connectorOperations).set({
        status: "outcome_unknown", leaseToken: null, leaseExpiresAt: null,
        outcomeEvidence: "Execution lease and operation expired; provider outcome requires manual reconciliation.",
        updatedAt: now,
      }).where(and(
        eq(schema.connectorOperations.status, "processing"),
        lte(schema.connectorOperations.expiresAt, now),
        lte(schema.connectorOperations.leaseExpiresAt, now),
      ));
      await db.update(schema.connectorOperations).set({
        status: "outcome_unknown", leaseToken: null, leaseExpiresAt: null,
        outcomeEvidence: "Execution lease expired after maximum attempts; provider outcome requires manual reconciliation.",
        updatedAt: now,
      }).where(and(
        eq(schema.connectorOperations.status, "processing"),
        gte(schema.connectorOperations.attempts, schema.connectorOperations.maxAttempts),
        lte(schema.connectorOperations.leaseExpiresAt, now),
      ));
      await db.update(schema.connectorOperations).set({
        status: "cancelled", outcomeEvidence: "Approval expired before execution.", updatedAt: now,
      }).where(and(
        eq(schema.connectorOperations.status, "approved"),
        lte(schema.connectorOperations.expiresAt, now),
      ));
      const candidates = await db.select().from(schema.connectorOperations).where(or(
        and(eq(schema.connectorOperations.status, "approved"), or(isNull(schema.connectorOperations.nextAttemptAt), lte(schema.connectorOperations.nextAttemptAt, now))),
        and(eq(schema.connectorOperations.status, "processing"), lte(schema.connectorOperations.leaseExpiresAt, now)),
      )).orderBy(asc(schema.connectorOperations.createdAt), asc(schema.connectorOperations.id)).limit(args.limit);
      const operations = [];
      for (const candidate of candidates) {
        if (candidate.attempts >= candidate.maxAttempts) continue;
        const currentHash = await sha256Hex(stableJson(parseJsonObject(candidate.payloadJson)));
        const currentDigest = await sha256Hex(stableJson({ connectorKey: candidate.connectorKey, operation: candidate.operation, accountRef: candidate.accountRef, destination: candidate.destination, permissionScope: candidate.permissionScope, risk: candidate.risk, payloadSha256: currentHash }));
        if (currentHash !== candidate.payloadSha256 || currentDigest !== candidate.approvalDigest || candidate.approvedDigest !== candidate.approvalDigest) {
          await db.update(schema.connectorOperations).set({
            status: "rejected", leaseToken: null, leaseExpiresAt: null,
            outcomeEvidence: "Approved payload digest mismatch; execution blocked.", updatedAt: now,
          }).where(eq(schema.connectorOperations.id, candidate.id));
          continue;
        }
        const leaseToken = crypto.randomUUID();
        const leaseExpiresAt = new Date(now.getTime() + args.leaseSeconds * 1000);
        const claimed = await db.update(schema.connectorOperations).set({
          status: "processing", attempts: candidate.attempts + 1, leaseToken, leaseExpiresAt,
          executorIdentity: authorizedAgentIdentity(ctx), dispatchedAt: candidate.dispatchedAt ?? now, updatedAt: now,
        }).where(and(
          eq(schema.connectorOperations.id, candidate.id),
          gt(schema.connectorOperations.expiresAt, now),
          or(
            and(eq(schema.connectorOperations.status, "approved"), or(isNull(schema.connectorOperations.nextAttemptAt), lte(schema.connectorOperations.nextAttemptAt, now))),
            and(eq(schema.connectorOperations.status, "processing"), lte(schema.connectorOperations.leaseExpiresAt, now)),
          ),
          lt(schema.connectorOperations.attempts, schema.connectorOperations.maxAttempts),
        )).returning();
        const row = claimed[0];
        if (!row) continue;
        operations.push({
          id: row.id, operationKey: row.operationKey, connectorKey: row.connectorKey, operation: row.operation,
          accountRef: row.accountRef, destination: row.destination, permissionScope: row.permissionScope, risk: row.risk,
          payload: parseJsonObject(row.payloadJson), payloadSha256: row.payloadSha256, approvalDigest: row.approvalDigest,
          leaseToken, leaseExpiresAt: leaseExpiresAt.toISOString(), attempt: row.attempts,
        });
      }
      return { operations };
    },
  }),

  completeConnectorOperation: defineAction({
    description: "Records provider adapter execution. Success becomes verification_pending, never verified; uncertain outcomes remain explicitly uncertain.",
    request: z.object({
      id: z.number().int(), leaseToken: z.string().min(1).max(200),
      outcome: z.enum(["succeeded", "failed", "unknown", "retry"]),
      receipt: z.record(z.string(), z.unknown()).default({}),
      evidence: z.string().max(4000).default(""),
    }),
    response: z.object({ ok: z.boolean(), status: z.enum(schema.CONNECTOR_OPERATION_STATES) }),
    async handler(ctx, args) {
      requireAgentAuthority(ctx);
      const receiptJson = stableJson(args.receipt);
      if (receiptJson.length > 16_000 || containsSensitiveField(args.receipt)) {
        throw new Error("Provider receipt is too large or contains prohibited credential/payment fields.");
      }
      const db = ctx.db<typeof schema>();
      const [row] = await db.select().from(schema.connectorOperations).where(eq(schema.connectorOperations.id, args.id)).limit(1);
      if (!row) throw new Error("Operation lease is missing, expired or superseded.");
      assertConnectorLease({
        status: row.status,
        storedLeaseToken: row.leaseToken,
        storedLeaseExpiresAtMs: row.leaseExpiresAt?.getTime() ?? null,
        submittedLeaseToken: args.leaseToken,
        nowMs: Date.now(),
      });
      const now = new Date();
      const resolution = resolveConnectorExecutionOutcome(args.outcome, row.attempts, row.maxAttempts, now.getTime());
      const { status, retryExhausted } = resolution;
      const updated = await db.update(schema.connectorOperations).set({
        status, receiptJson,
        outcomeEvidence: retryExhausted ? "Retry limit exceeded: " + args.evidence : args.evidence,
        nextAttemptAt: resolution.nextAttemptAtMs === null ? null : new Date(resolution.nextAttemptAtMs),
        leaseToken: null, leaseExpiresAt: null, updatedAt: now,
      }).where(and(
        eq(schema.connectorOperations.id, row.id), eq(schema.connectorOperations.status, "processing"),
        eq(schema.connectorOperations.leaseToken, args.leaseToken), gt(schema.connectorOperations.leaseExpiresAt, new Date()),
      )).returning({ id: schema.connectorOperations.id });
      if (!updated.length) throw new Error("Operation lease changed while recording provider result.");
      return { ok: true, status };
    },
  }),

  verifyConnectorOperation: defineAction({
    description: "Owner-only independent verification of a provider-side result. Requires a different verifier identity and concrete evidence; executor success alone never verifies.",
    request: z.object({
      id: z.number().int(),
      observedAt: z.string().datetime(),
      evidence: z.string().trim().min(20).max(4000),
    }),
    response: z.object({ ok: z.boolean(), status: z.enum(schema.CONNECTOR_OPERATION_STATES) }),
    async handler(ctx, args) {
      requireOwnerAuthority(ctx);
      const db = ctx.db<typeof schema>();
      const [row] = await db.select().from(schema.connectorOperations).where(eq(schema.connectorOperations.id, args.id)).limit(1);
      if (!row || row.status !== "verification_pending") throw new Error("Only a provider-success result can be verified.");
      const observedAt = new Date(args.observedAt);
      assertIndependentConnectorVerification({
        executorIdentity: row.executorIdentity,
        dispatchedAtMs: row.dispatchedAt?.getTime() ?? null,
        observedAtMs: observedAt.getTime(),
        nowMs: Date.now(),
      });
      const updated = await db.update(schema.connectorOperations).set({
        status: "verified", verifierIdentity: "owner",
        outcomeEvidence: `Observed ${observedAt.toISOString()}: ${args.evidence}`, verifiedAt: new Date(), updatedAt: new Date(),
      }).where(and(
        eq(schema.connectorOperations.id, row.id),
        eq(schema.connectorOperations.status, "verification_pending"),
      )).returning({ id: schema.connectorOperations.id });
      if (!updated.length) throw new Error("Operation changed during verification.");
      return { ok: true, status: "verified" };
    },
  }),

  bulkFile: defineAction({
    description: "Files many items into one folder at once (null = unfiled).",
    request: z.object({
      ids: z.array(z.number().int()).min(1).max(500),
      folderId: z.number().int().nullable(),
    }),
    response: z.object({ moved: z.number() }),
    async handler(ctx, args) {
      await ctx
        .db<typeof schema>()
        .update(schema.nodes)
        .set({ folderId: args.folderId, updatedAt: new Date() })
        .where(inArray(schema.nodes.id, args.ids));
      ctx.invalidateQueries();
      return { moved: args.ids.length };
    },
  }),
} satisfies ActionsModule;
