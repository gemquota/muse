import { useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import {
  Archive,
  Bookmark,
  Check,
  ExternalLink,
  Folder,
  FolderPlus,
  HardDriveDownload,
  Info,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Settings,
  Sparkles,
  X,
} from "lucide-react";
import { api } from "./api";
import {
  Chip,
  EmptyState,
  KIND_META,
  SECTION_META,
  Sheet,
  folderPath,
  ghostBtn, primaryBtn,
  timeAgo,
  useHub,
  type FeedItem,
  type Kind,
  type Node
} from "./shared";
import { FolderPicker, FolderTree, NodeRow } from "./tree";
import { WorkStatusChip } from "./chat";
import {
  NodeTile,
  TileGrid,
  ViewToggle,
  nodeTileItems,
  sortNodes,
  useNodeTileActions,
  useViewMode,
  type SortMode,
} from "./tiles";

/** Splice a reordered visible subset back into the full manual order. */
function spliceOrder(fullIds: number[], subsetNew: number[]): number[] {
  const subset = new Set(subsetNew);
  let i = 0;
  return fullIds.map((id) => (subset.has(id) ? (subsetNew[i++] ?? id) : id));
}

// ---------------------------------------------------------------- Home

export function HomeSection() {
  const hub = useHub();
  const { state } = hub;
  const active = state.nodes.filter((n) => !n.archived);
  const pinned = active.filter((n) => n.pinned);
  const recentChats = active.filter((n) => n.kind === "chat").slice(0, 4);
  const goals = active.filter((n) => n.kind === "goal" && n.status !== "done").slice(0, 4);
  const feed = state.feedItems.filter((f) => f.state === "new").slice(0, 5);

  const sync = useMutation({
    mutationFn: () => api.requestSync({}),
    onSuccess: (r) => {
      hub.notice(
        r.ok
          ? "Sync requested — your agent is inventorying Muse and will push spaces, chats, goals, connectors and library in."
          : `Sync couldn't start: ${r.error ?? "unknown error"}`,
      );
      hub.refresh();
    },
    onError: (e) => hub.notice(e instanceof Error ? e.message : "Sync failed."),
  });
  const scan = useMutation({
    mutationFn: () => api.refreshInventory({}),
    onSuccess: (r) => {
      hub.notice(r.note);
      hub.refresh();
    },
    onError: (e) => hub.notice(e instanceof Error ? e.message : "Scan failed."),
  });

  return (
    <div className="flex flex-col gap-6">
      <section aria-label="Sync status" className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Sparkles size={18} style={{ color: "var(--accent)" }} />
          <h2 className="font-display text-base font-bold text-[var(--text)]">
            Your Muse, organised your way
          </h2>
        </div>
        <p className="mt-1 text-sm text-[var(--dim)]">
          Catalog as of {state.sync.catalogAsOf}
          {state.sync.lastSyncAt
            ? ` · last synced ${timeAgo(state.sync.lastSyncAt)} (${state.sync.lastSyncSource})`
            : " · seeded from your spaces on disk, not yet agent-synced"}
          {state.sync.syncPendingAt
            ? ` · sync requested ${timeAgo(state.sync.syncPendingAt)}, waiting on your agent`
            : ""}
          . Folders, pins and archives survive every sync.
          <br />
          Chats: {state.sync.linkedChats} linked, {state.sync.peerChats} peer
          {state.sync.pendingOutbound > 0
            ? `, ${state.sync.pendingOutbound} queued to send`
            : ""}
          {state.sync.lastChatSyncAt
            ? ` · two-way synced ${timeAgo(state.sync.lastChatSyncAt)}`
            : " · two-way sync not run yet"}
          {state.sync.chatSyncPendingAt ? " · sync in progress…" : ""}.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            aria-label="Sync from Muse: agent inventories spaces, chats, goals, connectors and library"
            className={primaryBtn}
            disabled={sync.isPending}
            onClick={() => sync.mutate()}
          >
            <span className="flex items-center gap-1.5">
              <RefreshCw size={15} /> {sync.isPending ? "Requesting…" : "Sync from Muse"}
            </span>
          </button>
          <button
            type="button"
            aria-label="Try live disk scan of sibling spaces"
            className={ghostBtn}
            disabled={scan.isPending}
            onClick={() => scan.mutate()}
          >
            <span className="flex items-center gap-1.5">
              <HardDriveDownload size={15} /> Disk scan
            </span>
          </button>
          <button
            type="button"
            aria-label="New chat"
            className={ghostBtn}
            onClick={() => hub.createIn("chat")}
          >
            New chat
          </button>
          <button
            type="button"
            aria-label="Capture an idea"
            className={ghostBtn}
            onClick={() => hub.createIn("idea")}
          >
            Capture idea
          </button>
        </div>
      </section>

      {state.workItems.length > 0 && (
        <section aria-label="Tracked work">
          <SectionTitle title="Work" actionLabel="Open chat" onAction={() => hub.go("chat")} />
          <ul className="flex flex-col gap-2">
            {state.workItems.slice(0, 6).map((w) => {
              const thread = w.nodeId
                ? state.nodes.find((n) => n.id === w.nodeId)
                : undefined;
              return (
                <li key={w.id}>
                  <button
                    type="button"
                    aria-label={`Work ${w.title}, ${w.status}${thread ? `, in chat ${thread.title}` : ""}`}
                    className="flex w-full items-start gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-left"
                    onClick={() => (w.nodeId ? hub.openChat(w.nodeId) : hub.go("chat"))}
                  >
                    <WorkStatusChip status={w.status} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-[var(--text)]">
                        {w.title}
                      </span>
                      {w.detail && (
                        <span className="block truncate text-xs text-[var(--dim)]">
                          {w.detail}
                        </span>
                      )}
                      {thread && (
                        <span className="font-mono2 block text-[10px] text-[var(--dim)]">
                          in {thread.title} · {timeAgo(w.updatedAt)}
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section aria-label="Counts">
        <div className="grid grid-cols-4 gap-2">
          {SECTION_META.filter((s) => s.id !== "home").map((s) => {
            const count =
              s.id === "organise"
                ? state.folders.length
                : s.id === "files"
                  ? state.sync.filesEntries
                  : s.id === "feed"
                  ? state.feedItems.filter((f) => f.state === "new").length
                  : active.filter(
                      (n) =>
                        n.kind ===
                        ({ chat: "chat", spaces: "space", ideas: "idea", goals: "goal", connectors: "connector", library: "library" } as Record<string, Kind>)[s.id],
                    ).length;
            const Icon = s.icon;
            return (
              <button
                key={s.id}
                type="button"
                aria-label={`Open ${s.label}, ${count} items`}
                className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-2 py-3 text-left"
                onClick={() => hub.go(s.id)}
              >
                <Icon size={18} style={{ color: "var(--accent)" }} />
                <span className="font-display mt-1 block text-xl font-bold text-[var(--text)]">
                  {count}
                </span>
                <span className="text-xs text-[var(--dim)]">{s.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      <section aria-label="Folders" className="lg:hidden">
        <button
          type="button"
          aria-label="Open folders and organise"
          className="flex w-full items-center gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-left"
          onClick={() => hub.go("organise")}
        >
          <Folder size={20} style={{ color: "var(--accent)" }} />
          <span className="flex-1">
            <span className="font-display block text-[15px] font-semibold text-[var(--text)]">
              Folders
            </span>
            <span className="text-sm text-[var(--dim)]">
              {state.folders.length === 0
                ? "None yet — nest spaces, chats, goals, anything."
                : `${state.folders.length} folder${state.folders.length === 1 ? "" : "s"}, nested your way.`}
            </span>
          </span>
          <span className="text-sm font-medium text-[var(--accent)]">Organise</span>
        </button>
      </section>

      {pinned.length > 0 && (
        <section aria-label="Pinned">
          <SectionTitle title="Pinned" />
          <TileGrid
            items={nodeTileItems(pinned)}
            view="grid"
            arrange={false}
            label="Pinned"
            onReorder={() => {}}
            onResize={() => {}}
            renderTile={(t) => <NodeTile node={t.node} w={t.w} h={t.h} view="grid" />}
          />
        </section>
      )}

      {recentChats.length > 0 && (
        <section aria-label="Recent chats">
          <SectionTitle title="Recent chats" actionLabel="All chats" onAction={() => hub.go("chat")} />
          <div className="flex flex-col gap-2">
            {recentChats.map((n) => (
              <NodeRow key={n.id} node={n} />
            ))}
          </div>
        </section>
      )}

      {goals.length > 0 && (
        <section aria-label="Active goals">
          <SectionTitle title="Goals" actionLabel="All goals" onAction={() => hub.go("goals")} />
          <div className="flex flex-col gap-2">
            {goals.map((n) => (
              <NodeRow key={n.id} node={n} />
            ))}
          </div>
        </section>
      )}

      {feed.length > 0 && (
        <section aria-label="Latest feed">
          <SectionTitle title="Latest feed" actionLabel="Open feed" onAction={() => hub.go("feed")} />
          <div className="flex flex-col gap-2">
            {feed.map((f) => (
              <FeedRow key={f.id} itemId={f.id} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function SectionTitle({
  title,
  actionLabel,
  onAction,
}: {
  title: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="mb-2 flex items-center justify-between">
      <h2 className="font-display text-base font-bold text-[var(--text)]">{title}</h2>
      {actionLabel && onAction && (
        <button
          type="button"
          aria-label={actionLabel}
          className="text-sm font-medium text-[var(--accent)]"
          onClick={onAction}
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

// ------------------------------------------------------- generic kind list

const STATUS_FILTERS: Partial<Record<Kind, string[]>> = {
  idea: ["spark", "developing", "parked", "promoted", "done"],
  goal: ["active", "paused", "done"],
  connector: ["connected", "not-connected", "unknown"],
  space: ["active", "parked", "retired", "missing"],
  library: ["saved", "synced", "reading", "done"],
};

export function KindSection({ kind }: { kind: Kind }) {
  const hub = useHub();
  const [filter, setFilter] = useState("");
  const [status, setStatus] = useState("");
  const [archiveFilter, setArchiveFilter] = useState<"active" | "archived" | "all">("active");
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [moveTarget, setMoveTarget] = useState<number | null>(null);
  const [view, setView] = useViewMode(kind, kind === "goal" ? "list" : "grid");
  const [sort, setSort] = useState<SortMode>("manual");
  const tileActions = useNodeTileActions();

  const all = hub.state.nodes.filter((n) => n.kind === kind);
  const visible = sortNodes(
    all.filter(
      (n) =>
        (archiveFilter === "all" ||
          (archiveFilter === "archived" ? n.archived : !n.archived)) &&
        (status === "" || n.status === status) &&
        (n.title + " " + n.body + " " + (n.externalKey ?? ""))
          .toLowerCase()
          .includes(filter.trim().toLowerCase()),
    ),
    sort,
  );
  const archivedCount = all.filter((n) => n.archived).length;

  const bulk = useMutation({
    mutationFn: () => api.bulkFile({ ids: [...selected], folderId: moveTarget }),
    onSuccess: (r) => {
      hub.notice(`Filed ${r.moved} item${r.moved === 1 ? "" : "s"} into ${folderPath(hub.state.folders, moveTarget)}.`);
      setSelected(new Set());
      setSelecting(false);
      hub.refresh();
    },
    onError: (e) => hub.notice(e instanceof Error ? e.message : "Move failed."),
  });

  const fetchThumbs = useMutation({
    mutationFn: () => api.refreshInventory({}),
    onSuccess: (r) => {
      hub.notice(
        r.ok
          ? `Fetched from disk: ${r.scanned} spaces reconciled. Thumbnails/icons refresh with the next hub update.`
          : `Thumbnails and icons were fetched from each space on 23 Dec and are bundled in. ${r.note}`,
      );
      hub.refresh();
    },
    onError: (e) => hub.notice(e instanceof Error ? e.message : "Fetch failed."),
  });

  const emptyCopy: Partial<Record<Kind, { title: string; body: string; cta: string }>> = {
    idea: {
      title: "No ideas captured",
      body: "Capture sparks here, develop them, promote them to goals, or hand one to your agent to build.",
      cta: "Capture an idea",
    },
    goal: {
      title: "No goals yet",
      body: "Add a goal with milestones and progress, or sync from Muse to pull your tracked goals in.",
      cta: "Add a goal",
    },
    library: {
      title: "Library is empty",
      body: "Save links and notes here, file feed items into it, or sync your Muse library in.",
      cta: "Add to library",
    },
    space: {
      title: "No spaces",
      body: "Sync from Muse to inventory your spaces.",
      cta: "Add a space entry",
    },
    connector: {
      title: "No connectors",
      body: "Sync from Muse to check connector status.",
      cta: "Add a connector",
    },
  };
  const empty = emptyCopy[kind];

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input
          aria-label={`Search ${KIND_META[kind].plural}`}
          placeholder={`Search ${KIND_META[kind].plural.toLowerCase()}…`}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          className="min-w-[9rem] flex-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-base text-[var(--text)] outline-none focus:border-[var(--accent)]"
        />
        <ViewToggle view={view} onChange={setView} label={KIND_META[kind].plural} />
        <button
          type="button"
          aria-label={selecting ? "Cancel selecting" : `Select ${KIND_META[kind].plural} to file`}
          className={ghostBtn}
          onClick={() => {
            setSelecting((v) => !v);
            setSelected(new Set());
          }}
        >
          {selecting ? "Cancel" : "Select"}
        </button>
        <button
          type="button"
          aria-label={`Add ${KIND_META[kind].label}`}
          className="flex items-center gap-1 rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--on-accent)]"
          onClick={() => hub.createIn(kind)}
        >
          <Plus size={16} /> Add
        </button>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        {(STATUS_FILTERS[kind] ?? []).length > 0 && (
          <span className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by status">
            {["", ...(STATUS_FILTERS[kind] ?? [])].map((s) => (
              <button
                key={s || "all"}
                type="button"
                aria-label={s ? `Show ${s} only` : "Show all statuses"}
                aria-pressed={status === s}
                className={`rounded-full px-3 py-1 text-xs font-medium ${
                  status === s
                    ? "bg-[var(--accent)] text-[var(--on-accent)]"
                    : "border border-[var(--border)] text-[var(--dim)]"
                }`}
                onClick={() => setStatus(s)}
              >
                {s === "" ? "All" : s === "unknown" ? "not checked" : s}
                {s !== "" && ` (${all.filter((n) => n.status === s && !n.archived).length})`}
              </button>
            ))}
          </span>
        )}
        <span className="flex gap-1.5" role="group" aria-label="Filter by archived">
          {(
            [
              ["active", "Active"],
              ["archived", `Archived (${archivedCount})`],
              ["all", "All incl. archived"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-label={`Show ${label.toLowerCase()} ${KIND_META[kind].plural.toLowerCase()}`}
              aria-pressed={archiveFilter === value}
              className={`flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium ${
                archiveFilter === value
                  ? "bg-[var(--text)] text-[var(--bg)]"
                  : "border border-[var(--border)] text-[var(--dim)]"
              }`}
              onClick={() => setArchiveFilter(value)}
            >
              {value === "archived" && <Archive size={11} />}
              {label}
            </button>
          ))}
        </span>
        <label className="ml-auto flex items-center gap-1.5 text-xs text-[var(--dim)]">
          Sort
          <select
            aria-label={`Sort ${KIND_META[kind].plural}`}
            value={sort}
            onChange={(e) => setSort(e.target.value as SortMode)}
            className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs text-[var(--text)]"
          >
            <option value="manual">Manual (long-press)</option>
            <option value="recent">Recent</option>
            <option value="az">A–Z</option>
            <option value="status">Status</option>
          </select>
        </label>
      </div>

      {kind === "space" && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-[var(--dim)]">
          <span>
            Tap a tile to expand its details, then Open — or ▶ opens straight away (Muse surfaces the space in your main chat; tile shows pending → surfaced). Long-press a tile to drag it, long-press an edge or corner to resize. ⓘ details, ⚙ edits.
          </span>
          <button
            type="button"
            aria-label="Fetch thumbnails and icons from each space"
            className={ghostBtn}
            disabled={fetchThumbs.isPending}
            onClick={() => fetchThumbs.mutate()}
          >
            <span className="flex items-center gap-1.5">
              <RefreshCw size={13} /> {fetchThumbs.isPending ? "Fetching…" : "Fetch thumbnails"}
            </span>
          </button>
        </div>
      )}

      {selecting && (
        <div className="mb-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3">
          <p className="mb-2 text-sm text-[var(--dim)]">
            {selected.size} selected — file them into:
          </p>
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <FolderPicker label="Folder for selected items" value={moveTarget} onChange={setMoveTarget} />
            </div>
            <button
              type="button"
              aria-label="File selected items into chosen folder"
              className={primaryBtn}
              disabled={selected.size === 0 || bulk.isPending}
              onClick={() => bulk.mutate()}
            >
              File {selected.size || ""}
            </button>
          </div>
        </div>
      )}

      {visible.length === 0 && empty ? (
        <EmptyState
          title={
            archiveFilter === "archived"
              ? `No archived ${KIND_META[kind].plural.toLowerCase()}`
              : filter || status
                ? "Nothing matches"
                : empty.title
          }
          body={
            archiveFilter === "archived"
              ? "Archived items land here — dimmed, badged, never deleted. Unarchive from the ⚙ edit sheet."
              : filter || status
                ? "Try a different search or status."
                : empty.body
          }
          actionLabel={filter || status || archiveFilter === "archived" ? undefined : empty.cta}
          onAction={filter || status || archiveFilter === "archived" ? undefined : () => hub.createIn(kind)}
        />
      ) : selecting ? (
        <div className="flex flex-col gap-2">
          {visible.map((node) => (
            <label
              key={node.id}
              className="flex cursor-pointer items-center gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-3"
            >
              <input
                type="checkbox"
                aria-label={`Select ${node.title}`}
                checked={selected.has(node.id)}
                onChange={(e) =>
                  setSelected((prev) => {
                    const next = new Set(prev);
                    if (e.target.checked) next.add(node.id);
                    else next.delete(node.id);
                    return next;
                  })
                }
                className="h-5 w-5 shrink-0"
              />
              <span className="min-w-0">
                <span className="font-display block truncate text-[15px] font-semibold text-[var(--text)]">
                  {node.title}
                </span>
                <span className="font-mono2 text-[11px] text-[var(--dim)]">
                  {folderPath(hub.state.folders, node.folderId)}
                </span>
              </span>
            </label>
          ))}
        </div>
      ) : (
        <TileGrid
          items={nodeTileItems(visible)}
          view={view}
          label={KIND_META[kind].plural}
          onReorder={(ids) => {
            setSort("manual");
            tileActions.onReorder(
              spliceOrder(sortNodes(all, "manual").map((n) => n.id), ids),
            );
          }}
          onResize={(t, w, h) => tileActions.onResizeNode(t.node, w, h)}
          renderTile={(t) => <NodeTile node={t.node} w={t.w} h={t.h} view={view} />}
        />
      )}

      {kind === "connector" && (
        <p className="mt-4 text-xs text-[var(--dim)]">
          Status as of {hub.state.sync.catalogAsOf} unless synced since — ▶ asks your
          agent to verify a connector live, ⚙ corrects it by hand.
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Feed

const TOPIC_SUGGESTIONS = [
  "Artificial life simulation research",
  "Particle life simulations",
  "Brisbane news",
  "ALife conference 2027",
];

export function FeedSection() {
  const hub = useHub();
  const topics = hub.state.nodes.filter((n) => n.kind === "feed_topic" && !n.archived);
  const [topicFilter, setTopicFilter] = useState<number | null>(null);
  const [showDismissed, setShowDismissed] = useState(false);
  const [topicView, setTopicView] = useViewMode("feed-topics", "grid");
  const [itemView, setItemView] = useViewMode("feed-items", "list");
  const [itemSort, setItemSort] = useState<"manual" | "recent" | "source" | "az">("recent");
  const [sheet, setSheet] = useState<{ id: number; mode: "info" | "edit" } | null>(null);
  const tileActions = useNodeTileActions();

  const refreshAll = useMutation({
    mutationFn: () => api.refreshFeed({}),
    onSuccess: (r) => {
      hub.notice(
        r.topics === 0
          ? "Add a topic first, then refresh."
          : `Feed refreshed: ${r.added} new item${r.added === 1 ? "" : "s"} across ${r.topics} topic${r.topics === 1 ? "" : "s"}.${r.errors.length ? ` Errors: ${r.errors.join("; ")}` : ""}`,
      );
      hub.refresh();
    },
    onError: (e) => hub.notice(e instanceof Error ? e.message : "Feed refresh failed."),
  });
  const addSuggestion = useMutation({
    mutationFn: (title: string) =>
      api.createNode({ kind: "feed_topic", title, body: title, status: "", url: "", folderId: null, metaJson: "{}" }),
    onSuccess: (_r, title) => {
      hub.notice(`Topic added: ${title}. Hit ▶ on it to pull items.`);
      hub.refresh();
    },
    onError: (e) => hub.notice(e instanceof Error ? e.message : "Couldn't add topic."),
  });
  const reorderFeed = useMutation({
    mutationFn: (ids: number[]) => api.reorderFeed({ ids }),
    onSuccess: hub.refresh,
    onError: (e) => hub.notice(e instanceof Error ? e.message : "Reorder failed."),
  });
  const resizeFeed = useMutation({
    mutationFn: (args: { id: number; tileW: number; tileH: number }) =>
      api.setFeedItemTile(args),
    onSuccess: hub.refresh,
    onError: (e) => hub.notice(e instanceof Error ? e.message : "Resize failed."),
  });

  const items = hub.state.feedItems
    .filter(
      (f) =>
        (topicFilter === null || f.topicId === topicFilter) &&
        (showDismissed ? f.state === "dismissed" : f.state !== "dismissed"),
    )
    .sort((a, b) => {
      if (itemSort === "az") return a.title.localeCompare(b.title);
      if (itemSort === "source")
        return a.source.localeCompare(b.source) || b.fetchedAt.localeCompare(a.fetchedAt);
      if (itemSort === "manual" && (a.sort > 0 || b.sort > 0))
        return (a.sort || 1e9) - (b.sort || 1e9);
      return b.fetchedAt.localeCompare(a.fetchedAt);
    });

  return (
    <div className="flex flex-col gap-5">
      <section aria-label="Feed topics">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className="font-display text-base font-bold text-[var(--text)]">Topics</h2>
          <div className="flex items-center gap-2">
            <ViewToggle view={topicView} onChange={setTopicView} label="Feed topics" />
            <button
              type="button"
              aria-label="Refresh all feed topics"
              className={ghostBtn}
              disabled={refreshAll.isPending || topics.length === 0}
              onClick={() => refreshAll.mutate()}
            >
              <span className="flex items-center gap-1.5">
                <RefreshCw size={14} /> {refreshAll.isPending ? "Refreshing…" : "Refresh all"}
              </span>
            </button>
            <button
              type="button"
              aria-label="Add feed topic"
              className="flex items-center gap-1 rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--on-accent)]"
              onClick={() => hub.createIn("feed_topic")}
            >
              <Plus size={16} /> Topic
            </button>
          </div>
        </div>
        {topics.length === 0 ? (
          <div>
            <EmptyState
              title="No feed topics"
              body="Topics pull live web results into your feed. Add your own, or start from a suggestion:"
            />
            <div className="mt-3 flex flex-wrap gap-2">
              {TOPIC_SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-label={`Add suggested topic ${s}`}
                  className={ghostBtn}
                  disabled={addSuggestion.isPending}
                  onClick={() => addSuggestion.mutate(s)}
                >
                  + {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter feed by topic">
              <button
                type="button"
                aria-label="Show all topics"
                aria-pressed={topicFilter === null}
                className={`rounded-full px-3 py-1 text-xs font-medium ${topicFilter === null ? "bg-[var(--accent)] text-[var(--on-accent)]" : "border border-[var(--border)] text-[var(--dim)]"}`}
                onClick={() => setTopicFilter(null)}
              >
                All topics
              </button>
              {topics.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  aria-label={`Show only ${t.title}`}
                  aria-pressed={topicFilter === t.id}
                  className={`rounded-full px-3 py-1 text-xs font-medium ${topicFilter === t.id ? "bg-[var(--accent)] text-[var(--on-accent)]" : "border border-[var(--border)] text-[var(--dim)]"}`}
                  onClick={() => setTopicFilter(t.id)}
                >
                  {t.title} ({hub.state.feedItems.filter((f) => f.topicId === t.id && f.state === "new").length} new)
                </button>
              ))}
            </div>
            <TileGrid
              items={nodeTileItems(sortNodes(topics, "manual"))}
              view={topicView}
              label="Feed topics"
              onReorder={(ids) =>
                tileActions.onReorder(
                  spliceOrder(
                    sortNodes(hub.state.nodes.filter((n) => n.kind === "feed_topic"), "manual").map((n) => n.id),
                    ids,
                  ),
                )
              }
              onResize={(t, w, h) => tileActions.onResizeNode(t.node, w, h)}
              renderTile={(t) => <NodeTile node={t.node} w={t.w} h={t.h} view={topicView} />}
            />
            <p className="text-xs text-[var(--dim)]">
              ▶ refreshes a topic, ⓘ shows its query and last refresh, ⚙ edits it.
              Long-press to drag or resize.
            </p>
          </div>
        )}
      </section>

      <section aria-label="Feed items">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h2 className="font-display text-base font-bold text-[var(--text)]">
            {showDismissed ? "Dismissed" : "Latest"} ({items.length})
          </h2>
          <span className="ml-auto flex items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs text-[var(--dim)]">
              Sort
              <select
                aria-label="Sort feed items"
                value={itemSort}
                onChange={(e) => setItemSort(e.target.value as typeof itemSort)}
                className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs text-[var(--text)]"
              >
                <option value="recent">Recent</option>
                <option value="manual">Manual (long-press)</option>
                <option value="source">Source</option>
                <option value="az">A–Z</option>
              </select>
            </label>
            <ViewToggle view={itemView} onChange={setItemView} label="Feed items" />
          </span>
        </div>
        {items.length === 0 ? (
          <EmptyState
            title={showDismissed ? "Nothing dismissed" : "No feed items yet"}
            body={
              topics.length === 0
                ? "Add a topic above, then refresh."
                : "Hit Refresh all to pull live results for your topics."
            }
          />
        ) : (
          <TileGrid
            items={items.map((item) => ({ id: item.id, w: item.tileW, h: item.tileH, item }))}
            view={itemView}
            label="Feed items"
            onReorder={(ids) => {
              setItemSort("manual");
              reorderFeed.mutate(ids);
            }}
            onResize={(t, w, h) => resizeFeed.mutate({ id: t.id, tileW: w, tileH: h })}
            renderTile={(t) => (
              <FeedTile
                item={t.item}
                w={t.w}
                h={t.h}
                view={itemView}
                onInfo={() => setSheet({ id: t.id, mode: "info" })}
                onEdit={() => setSheet({ id: t.id, mode: "edit" })}
              />
            )}
          />
        )}
        <button
          type="button"
          className={`${ghostBtn} mt-3`}
          aria-label={showDismissed ? "Show latest feed" : "Show dismissed feed items"}
          onClick={() => setShowDismissed((v) => !v)}
        >
          {showDismissed ? "Back to latest" : "Show dismissed"}
        </button>
      </section>

      {sheet && (
        <FeedItemSheet
          itemId={sheet.id}
          mode={sheet.mode}
          onClose={() => setSheet(null)}
        />
      )}
    </div>
  );
}

function FeedTile({
  item,
  w,
  h,
  view,
  onInfo,
  onEdit,
}: {
  item: FeedItem;
  w: number;
  h: number;
  view: "grid" | "list";
  onInfo: () => void;
  onEdit: () => void;
}) {
  const hub = useHub();
  const topic = hub.state.nodes.find((n) => n.id === item.topicId);
  const btn =
    "flex h-8 w-8 items-center justify-center rounded-full bg-[var(--raised)]/90 text-[var(--text)] shadow-sm";
  const buttons = (
    <span className="flex shrink-0 items-center gap-1">
      <button
        type="button"
        aria-label={`Open article ${item.title}`}
        className={`${btn} !bg-[var(--accent)] text-[var(--on-accent)]`}
        disabled={!item.url}
        onClick={() => item.url && window.open(item.url, "_blank", "noopener")}
      >
        <Play size={14} fill="currentColor" />
      </button>
      <button type="button" aria-label={`Details for ${item.title}`} className={btn} onClick={onInfo}>
        <Info size={14} />
      </button>
      <button type="button" aria-label={`Manage ${item.title}`} className={btn} onClick={onEdit}>
        <Settings size={14} />
      </button>
    </span>
  );
  const meta = (
    <span className="font-mono2 flex flex-wrap gap-x-2.5 text-[11px] text-[var(--dim)]">
      {item.source && <span>{item.source}</span>}
      {topic && <span>{topic.title}</span>}
      <span>{item.publishedAt ?? timeAgo(item.fetchedAt)}</span>
      {item.state === "saved" && <span style={{ color: "var(--teal)" }}>in library</span>}
      {item.state === "dismissed" && <span>dismissed</span>}
    </span>
  );
  if (view === "list") {
    return (
      <article className="flex h-full items-start gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-3">
        <div className="min-w-0 flex-1">
          <button
            type="button"
            aria-label={`Details for ${item.title}`}
            className="text-left"
            onClick={onInfo}
          >
            <span className="font-display text-[15px] font-semibold leading-snug text-[var(--text)]">
              {item.title}
            </span>
          </button>
          {item.snippet && (
            <p className={`mt-1 text-sm text-[var(--dim)] ${h >= 2 ? "line-clamp-5" : "line-clamp-2"}`}>
              {item.snippet}
            </p>
          )}
          <p className="mt-1.5">{meta}</p>
        </div>
        {buttons}
      </article>
    );
  }
  return (
    <article className="flex h-full flex-col overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-2.5">
      <button
        type="button"
        aria-label={`Details for ${item.title}`}
        className="min-h-0 flex-1 overflow-hidden text-left"
        onClick={onInfo}
      >
        <span className={`font-display line-clamp-3 font-semibold leading-tight text-[var(--text)] ${w >= 2 ? "text-[15px]" : "text-[13px]"}`}>
          {item.title}
        </span>
        {item.snippet && (w >= 2 || h >= 2) && (
          <span className={`mt-1 block text-xs text-[var(--dim)] ${h >= 2 ? "line-clamp-6" : "line-clamp-3"}`}>
            {item.snippet}
          </span>
        )}
      </button>
      <div className="mt-1.5 flex shrink-0 items-end justify-between gap-1.5">
        <span className="min-w-0 truncate">{meta}</span>
        {buttons}
      </div>
    </article>
  );
}

function FeedItemSheet({
  itemId,
  mode,
  onClose,
}: {
  itemId: number;
  mode: "info" | "edit";
  onClose: () => void;
}) {
  const hub = useHub();
  const item = hub.state.feedItems.find((f) => f.id === itemId);
  const setState = useMutation({
    mutationFn: (state: "new" | "saved" | "dismissed") =>
      api.setFeedItemState({ id: itemId, state }),
    onSuccess: hub.refresh,
    onError: (e) => hub.notice(e instanceof Error ? e.message : "Couldn't update item."),
  });
  const save = useMutation({
    mutationFn: () => api.saveFeedToLibrary({ id: itemId, folderId: null }),
    onSuccess: () => {
      hub.notice("Saved to Library.");
      hub.refresh();
    },
    onError: (e) => hub.notice(e instanceof Error ? e.message : "Couldn't save item."),
  });
  if (!item) return null;
  const topic = hub.state.nodes.find((n) => n.id === item.topicId);
  return (
    <Sheet title={mode === "info" ? "Feed item" : "Manage feed item"} onClose={onClose}>
      <div className="flex flex-col gap-3">
        <h3 className="font-display text-lg font-bold leading-snug text-[var(--text)]">
          {item.title}
        </h3>
        <div className="flex flex-wrap gap-1.5">
          {item.source && <Chip>{item.source}</Chip>}
          {topic && <Chip>{topic.title}</Chip>}
          <Chip>{item.publishedAt ?? `fetched ${timeAgo(item.fetchedAt)}`}</Chip>
          <Chip>{item.state}</Chip>
        </div>
        {item.snippet && <p className="text-sm leading-relaxed text-[var(--dim)]">{item.snippet}</p>}
        {item.url && (
          <a
            href={item.url}
            target="_blank"
            rel="noreferrer"
            aria-label={`Open article ${item.title}`}
            className="break-all text-sm font-medium text-[var(--accent)]"
          >
            {item.url}
          </a>
        )}
        <div className="flex flex-wrap gap-2">
          {item.url && (
            <button
              type="button"
              aria-label={`Play: open ${item.title}`}
              className={primaryBtn}
              onClick={() => window.open(item.url, "_blank", "noopener")}
            >
              <span className="flex items-center gap-1.5">
                <Play size={14} fill="currentColor" /> Open article
                <ExternalLink size={13} />
              </span>
            </button>
          )}
          <button
            type="button"
            aria-label={`Save "${item.title}" to Library`}
            className={ghostBtn}
            disabled={save.isPending || item.state === "saved"}
            onClick={() => save.mutate()}
          >
            <span className="flex items-center gap-1.5">
              <Bookmark size={14} /> {item.state === "saved" ? "In library" : "Save to Library"}
            </span>
          </button>
          {item.state === "dismissed" ? (
            <button
              type="button"
              aria-label={`Restore "${item.title}"`}
              className={ghostBtn}
              onClick={() => setState.mutate("new")}
            >
              <span className="flex items-center gap-1.5">
                <Check size={14} /> Restore
              </span>
            </button>
          ) : (
            <button
              type="button"
              aria-label={`Dismiss "${item.title}"`}
              className={ghostBtn}
              onClick={() => {
                setState.mutate("dismissed");
                onClose();
              }}
            >
              <span className="flex items-center gap-1.5">
                <X size={14} /> Dismiss
              </span>
            </button>
          )}
        </div>
        <p className="text-xs text-[var(--dim)]">
          Tile size {item.tileW}×{item.tileH} — long-press its edge or corner in the
          feed to resize, long-press the tile to drag it.
        </p>
      </div>
    </Sheet>
  );
}

export function FeedRow({ itemId }: { itemId: number }) {
  const hub = useHub();
  const item = hub.state.feedItems.find((f) => f.id === itemId);
  const [sheet, setSheet] = useState<"info" | "edit" | null>(null);
  if (!item) return null;
  return (
    <>
      <FeedTile
        item={item}
        w={1}
        h={1}
        view="list"
        onInfo={() => setSheet("info")}
        onEdit={() => setSheet("edit")}
      />
      {sheet && (
        <FeedItemSheet itemId={itemId} mode={sheet} onClose={() => setSheet(null)} />
      )}
    </>
  );
}

// ------------------------------------------------------------- Organise

export function OrganiseSection() {
  const hub = useHub();
  const [view, setView] = useViewMode("organise", "grid");
  const tileActions = useNodeTileActions();
  const folderId = hub.openFolderId;
  const folder = hub.state.folders.find((f) => f.id === folderId) ?? null;
  const subfolders = hub.state.folders
    .filter((f) => f.parentId === folderId)
    .sort((a, b) => a.name.localeCompare(b.name));
  const items = hub.state.nodes.filter((n) => !n.archived && n.folderId === folderId);
  const archivedHere = hub.state.nodes.filter((n) => n.archived && n.folderId === folderId);

  const crumbs = useMemo(() => {
    const byId = new Map(hub.state.folders.map((f) => [f.id, f]));
    const chain: Array<{ id: number | null; name: string }> = [{ id: null, name: "Unfiled" }];
    const parts: Array<{ id: number; name: string }> = [];
    let cur = folder;
    let guard = 0;
    while (cur && guard < 50) {
      parts.unshift({ id: cur.id, name: cur.name });
      cur = cur.parentId !== null ? (byId.get(cur.parentId) ?? null) : null;
      guard += 1;
    }
    return [...chain, ...parts];
  }, [hub.state.folders, folder]);

  const byKind = useMemo(() => {
    const groups = new Map<Kind, Node[]>();
    for (const n of items) {
      const list = groups.get(n.kind) ?? [];
      list.push(n);
      groups.set(n.kind, list);
    }
    return [...groups.entries()];
  }, [items]);

  return (
    <div className="flex flex-col gap-5">
      <div>
        <nav aria-label="Folder breadcrumb" className="flex flex-wrap items-center gap-1 text-sm">
          {crumbs.map((c, i) => (
            <span key={String(c.id)} className="flex items-center gap-1">
              {i > 0 && <span className="text-[var(--dim)]">/</span>}
              <button
                type="button"
                aria-label={`Go to folder ${c.name}`}
                className={`rounded px-1 py-0.5 font-medium ${
                  i === crumbs.length - 1 ? "text-[var(--text)]" : "text-[var(--accent)]"
                }`}
                onClick={() => hub.go("organise", c.id)}
              >
                {c.name}
              </button>
            </span>
          ))}
        </nav>
        <div className="mt-2 flex flex-wrap gap-2">
          <button
            type="button"
            aria-label={folder ? `New subfolder in ${folder.name}` : "New top-level folder"}
            className={primaryBtn}
            onClick={() => hub.createFolderIn(folderId)}
          >
            <span className="flex items-center gap-1.5">
              <FolderPlus size={15} /> New folder
            </span>
          </button>
          {folder && (
            <button
              type="button"
              aria-label={`Edit folder ${folder.name}`}
              className={ghostBtn}
              onClick={() => hub.editFolder(folder)}
            >
              <span className="flex items-center gap-1.5">
                <Pencil size={14} /> Rename / move / delete
              </span>
            </button>
          )}
          <button
            type="button"
            aria-label="Add item here"
            className={ghostBtn}
            onClick={() => hub.createIn("idea", folderId)}
          >
            + Idea here
          </button>
          <button
            type="button"
            aria-label="New chat here"
            className={ghostBtn}
            onClick={() => hub.createIn("chat", folderId)}
          >
            + Chat here
          </button>
          <span className="ml-auto">
            <ViewToggle view={view} onChange={setView} label="Folder contents" />
          </span>
        </div>
      </div>

      <section aria-label="Folder tree" className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-2 lg:hidden">
        <FolderTree compact />
      </section>

      {subfolders.length > 0 && (
        <section aria-label="Subfolders">
          <SectionTitle title="Subfolders" />
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {subfolders.map((f) => (
              <button
                key={f.id}
                type="button"
                aria-label={`Open subfolder ${f.name}`}
                className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-3 text-left"
                onClick={() => hub.go("organise", f.id)}
              >
                <Folder size={20} style={{ color: f.color || "var(--accent)" }} />
                <span className="font-display mt-1 block truncate text-sm font-semibold text-[var(--text)]">
                  {f.name}
                </span>
                <span className="font-mono2 text-[11px] text-[var(--dim)]">
                  {hub.state.folders.filter((x) => x.parentId === f.id).length} subfolders ·{" "}
                  {hub.state.nodes.filter((n) => !n.archived && n.folderId === f.id).length} items
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {items.length === 0 ? (
        <EmptyState
          title={folder ? `Nothing filed in ${folder.name} yet` : "Nothing unfiled"}
          body="File anything here — spaces, chats, ideas, goals, connectors, library entries, feed topics. Open an item and pick this folder, or use Select in any list to file in bulk."
        />
      ) : (
        byKind.map(([kind, nodes]) => (
          <section key={kind} aria-label={KIND_META[kind].plural}>
            <SectionTitle title={`${KIND_META[kind].plural} (${nodes.length})`} />
            <TileGrid
              items={nodeTileItems(sortNodes(nodes, "manual"))}
              view={view}
              label={KIND_META[kind].plural}
              onReorder={(ids) =>
                tileActions.onReorder(
                  spliceOrder(
                    sortNodes(hub.state.nodes.filter((n) => n.kind === kind), "manual").map((n) => n.id),
                    ids,
                  ),
                )
              }
              onResize={(t, w, h) => tileActions.onResizeNode(t.node, w, h)}
              renderTile={(t) => (
                <NodeTile node={t.node} w={t.w} h={t.h} view={view} showFolder={false} />
              )}
            />
          </section>
        ))
      )}

      {archivedHere.length > 0 && (
        <p className="text-xs text-[var(--dim)]">
          {archivedHere.length} archived item{archivedHere.length === 1 ? "" : "s"} also filed
          here — show archived in their section to reach them.{" "}
          <Chip>{folderPath(hub.state.folders, folderId)}</Chip>
        </p>
      )}
    </div>
  );
}
