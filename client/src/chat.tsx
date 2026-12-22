import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  ArrowLeft,
  Bot,
  Check,
  ClipboardList,
  Copy,
  CornerUpRight,
  GitBranch,
  Hammer,
  Info,
  Link2,
  PanelLeft,
  Pin,
  Plus,
  RefreshCw,
  Send,
  Settings,
  Unlink,
  Users,
  X,
  Zap,
} from "lucide-react";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import { Markdown } from "./markdown";

const FIELDS = actionFields<typeof Actions>();
import {
  Chip,
  EmptyState,
  ghostBtn,
  inputCls,
  metaNum,
  metaStr,
  primaryBtn,
  timeAgo,
  useHub,
  type Node,
} from "./shared";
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

type ThreadMessage = ApiResponse<typeof api, "getThread">["messages"][number];
type WorkItem = ApiResponse<typeof api, "getThread">["workItems"][number];

/** Synced from a real Muse chat — two-way sync applies. */
export function isLinkedChat(node: Node): boolean {
  return Boolean(node.externalKey?.startsWith("muse-chat:"));
}
/** Thread with another Muse/person. */
export function peerOf(node: Node): string {
  return metaStr(node, "peer");
}
export function peerLabelOf(node: Node): string {
  return metaStr(node, "peerLabel") || metaStr(node, "peer");
}
/** Link lifecycle for a hub-started chat: "" (local-only) | pending | linked | failed. */
export function linkStateOf(node: Node): string {
  if (isLinkedChat(node)) return "linked";
  const state = metaStr(node, "linkState");
  if (state === "pending") {
    const at = Date.parse(metaStr(node, "linkPendingAt"));
    // A pending link with no report back for 10+ minutes reads as
    // failed/stale, same as a stale launch — retry is offered.
    if (!Number.isFinite(at) || Date.now() - at > 10 * 60 * 1000) return "stale";
  }
  return state;
}
export function linkedTitleOf(node: Node): string {
  return metaStr(node, "linkedTitle") || node.title;
}

/** Pinned first, then most-recently opened, then most-recently updated. */
function chatOrder(chats: Node[]): Node[] {
  return [...chats].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    const opened = metaStr(b, "lastOpenedAt").localeCompare(metaStr(a, "lastOpenedAt"));
    if (opened !== 0) return opened;
    return b.updatedAt.localeCompare(a.updatedAt);
  });
}

export function ChatSection({ chatId }: { chatId: number | null }) {
  const hub = useHub();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const thread = chatId !== null ? hub.state.nodes.find((n) => n.id === chatId) : undefined;

  return (
    <div
      className={
        thread ? "flex min-h-0 flex-1 items-stretch gap-4" : "flex items-start gap-4"
      }
    >
      {/* Sidebar: drawer on phone, rail on desktop */}
      <div
        className={`${
          sidebarOpen ? "fixed inset-y-0 left-0 z-40 flex w-[85vw] max-w-xs shadow-2xl" : "hidden"
        } lg:z-auto lg:flex lg:w-72 lg:shrink-0 lg:shadow-none ${
          thread ? "lg:h-full lg:min-h-0 lg:py-3" : "lg:sticky lg:top-4"
        }`}
      >
        <ChatSidebar
          activeId={chatId}
          onNavigate={() => setSidebarOpen(false)}
          onClose={() => setSidebarOpen(false)}
        />
      </div>
      {sidebarOpen && (
        <button
          type="button"
          aria-label="Close thread sidebar"
          className="fixed inset-0 z-30 bg-black/50 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}
      <div
        className={
          thread ? "flex min-h-0 min-w-0 flex-1 flex-col" : "min-w-0 flex-1"
        }
      >
        {thread ? (
          <Conversation
            key={thread.id}
            chatId={thread.id}
            title={thread.title}
            onOpenSidebar={() => setSidebarOpen(true)}
          />
        ) : (
          <ChatList onOpenSidebar={() => setSidebarOpen(true)} />
        )}
      </div>
    </div>
  );
}

// -------------------------------------------------------------- sidebar

function ChatSidebar({
  activeId,
  onNavigate,
  onClose,
}: {
  activeId: number | null;
  onNavigate: () => void;
  onClose: () => void;
}) {
  const hub = useHub();
  const [filter, setFilter] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const chats = hub.state.nodes.filter(
    (n) => n.kind === "chat" && (showArchived || !n.archived),
  );
  const archivedCount = hub.state.nodes.filter((n) => n.kind === "chat" && n.archived).length;

  const { roots, childrenOf } = useMemo(() => {
    const ids = new Set(chats.map((c) => c.id));
    const children = new Map<number, Node[]>();
    const rootList: Node[] = [];
    for (const chat of chats) {
      const parent = metaNum(chat, "branchOf");
      if (parent && ids.has(parent) && parent !== chat.id) {
        const list = children.get(parent) ?? [];
        list.push(chat);
        children.set(parent, list);
      } else {
        rootList.push(chat);
      }
    }
    return { roots: chatOrder(rootList), childrenOf: children };
  }, [chats]);

  const q = filter.trim().toLowerCase();
  const matches = (n: Node) => !q || n.title.toLowerCase().includes(q);

  const renderChat = (chat: Node, depth: number): React.ReactNode => {
    const kids = chatOrder(childrenOf.get(chat.id) ?? []);
    const selfMatch = matches(chat);
    const kidMatch = kids.some((k) => matches(k));
    if (!selfMatch && !kidMatch) return null;
    const isBranch = metaNum(chat, "branchOf") > 0;
    return (
      <div key={chat.id}>
        <div
          className={`group flex items-center gap-1 rounded-lg pr-1 ${
            activeId === chat.id ? "bg-[var(--raised)]" : ""
          }`}
          style={{ paddingLeft: depth * 16 }}
        >
          <button
            type="button"
            aria-label={`Open chat ${chat.title}`}
            aria-current={activeId === chat.id ? "page" : undefined}
            className="flex min-w-0 flex-1 items-center gap-1.5 py-2 pl-2 text-left"
            onClick={() => {
              hub.openChat(chat.id);
              onNavigate();
            }}
          >
            {isBranch ? (
              <GitBranch size={13} className="shrink-0 text-[var(--accent)]" />
            ) : chat.pinned ? (
              <Pin size={13} className="shrink-0 text-[var(--accent)]" fill="currentColor" />
            ) : null}
            <span className="min-w-0 flex-1">
              <span
                className={`block truncate text-sm ${
                  activeId === chat.id
                    ? "font-semibold text-[var(--text)]"
                    : "font-medium text-[var(--text)]"
                } ${chat.archived ? "opacity-60" : ""}`}
              >
                {chat.title}
              </span>
              <span className="font-mono2 block text-[10px] text-[var(--dim)]">
                {chat.archived ? "archived · " : ""}
                {peerOf(chat) ? (
                  <span style={{ color: "var(--teal)" }}>peer · </span>
                ) : isLinkedChat(chat) ? (
                  <span style={{ color: "var(--teal)" }}>linked · </span>
                ) : linkStateOf(chat) === "pending" ? (
                  <span style={{ color: "var(--accent)" }}>linking… · </span>
                ) : linkStateOf(chat) === "failed" || linkStateOf(chat) === "stale" ? (
                  <span style={{ color: "var(--danger)" }}>link failed · </span>
                ) : (
                  <span>local-only · </span>
                )}
                {metaNum(chat, "queuedCount") > 0 && (
                  <span style={{ color: "var(--accent)" }}>
                    {metaNum(chat, "queuedCount")} queued ·{" "}
                  </span>
                )}
                {metaStr(chat, "historyImportedAt")
                  ? `history ${metaNum(chat, "historyCount")} msgs · `
                  : ""}
                {timeAgo(metaStr(chat, "lastOpenedAt") || chat.updatedAt)}
              </span>
            </span>
          </button>
          <button
            type="button"
            aria-label={`Details for chat ${chat.title}`}
            className="rounded-full p-1.5 text-[var(--dim)]"
            onClick={() => hub.openNode(chat)}
          >
            <Info size={14} />
          </button>
          <button
            type="button"
            aria-label={`Edit chat ${chat.title}`}
            className="rounded-full p-1.5 text-[var(--dim)]"
            onClick={() => hub.editNode(chat)}
          >
            <Settings size={14} />
          </button>
        </div>
        {kids.map((kid) => renderChat(kid, depth + 1))}
      </div>
    );
  };

  return (
    <aside
      aria-label="Chat threads"
      className="flex h-full max-h-dvh min-h-0 w-full flex-col overflow-hidden rounded-none border-r border-[var(--border)] bg-[var(--surface)] lg:max-h-[calc(100dvh-2rem)] lg:rounded-[var(--radius)] lg:border"
    >
      <div className="flex items-center gap-2 px-3 pb-2 pt-safe lg:pt-3">
        <h2 className="font-display flex-1 text-base font-bold text-[var(--text)]">Threads</h2>
        <button
          type="button"
          aria-label="New chat"
          className="flex items-center gap-1 rounded-full bg-[var(--accent)] px-3 py-1.5 text-sm font-semibold text-[var(--on-accent)]"
          onClick={() => {
            hub.createIn("chat");
            onNavigate();
          }}
        >
          <Plus size={15} /> New
        </button>
        <button
          type="button"
          aria-label="Close thread sidebar"
          className="rounded-full p-1.5 text-[var(--dim)] lg:hidden"
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </div>
      <div className="px-3 pb-2">
        <input
          aria-label="Search threads"
          placeholder="Search threads…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          className="w-full rounded-full border border-[var(--border)] bg-[var(--raised)] px-3 py-1.5 text-base text-[var(--text)] outline-none focus:border-[var(--accent)]"
        />
      </div>
      <nav aria-label="Thread list" className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
        {roots.length === 0 ? (
          <p className="px-2 py-4 text-sm text-[var(--dim)]">
            No threads yet. Start one — it stays at the top here.
          </p>
        ) : (
          roots.map((chat) => renderChat(chat, 0))
        )}
      </nav>
      {archivedCount > 0 && (
        <button
          type="button"
          aria-label={showArchived ? "Hide archived chats in sidebar" : "Show archived chats in sidebar"}
          className="flex items-center gap-1.5 border-t border-[var(--border)] px-3 py-2 text-left text-xs text-[var(--dim)]"
          onClick={() => setShowArchived((v) => !v)}
        >
          <Archive size={13} />
          {showArchived ? "Hide" : "Show"} archived ({archivedCount})
        </button>
      )}
    </aside>
  );
}

// ------------------------------------------------------------ chat list

function ChatList({ onOpenSidebar }: { onOpenSidebar: () => void }) {
  const hub = useHub();
  const [filter, setFilter] = useState("");
  const [archiveFilter, setArchiveFilter] = useState<"active" | "archived" | "all">("active");
  const [view, setView] = useViewMode("chat", "list");
  const [sort, setSort] = useState<SortMode | "opened">("opened");
  const [peerOpen, setPeerOpen] = useState(false);
  const [peerName, setPeerName] = useState("");
  const [peerError, setPeerError] = useState("");
  const tileActions = useNodeTileActions();
  const syncAll = useMutation({
    mutationFn: () => api.requestTwoWaySync({}),
    onSuccess: (r) => {
      hub.notice(
        r.ok
          ? `Syncing ${r.threads} linked/peer thread${r.threads === 1 ? "" : "s"} both ways${r.queued ? ` — ${r.queued} queued message${r.queued === 1 ? "" : "s"} to deliver` : ""}. Your agent is the bridge; replies land in their threads.`
          : `Sync couldn't start: ${r.error ?? "unknown error"}`,
      );
      hub.refresh();
    },
    onError: (e) => hub.notice(e instanceof Error ? e.message : "Sync failed."),
  });
  const startPeer = useMutation({
    mutationFn: (peer: string) => api.startPeerChat({ peer, label: peer }),
    onSuccess: (r) => {
      setPeerOpen(false);
      setPeerName("");
      hub.refresh();
      hub.openChat(r.chatId);
    },
    onError: (e) => setPeerError(e instanceof Error ? e.message : "Couldn't open peer thread."),
  });

  const all = hub.state.nodes.filter((n) => n.kind === "chat");
  const filtered = all.filter(
    (c) =>
      (archiveFilter === "all" || (archiveFilter === "archived" ? c.archived : !c.archived)) &&
      c.title.toLowerCase().includes(filter.trim().toLowerCase()),
  );
  const visible = sort === "opened" ? chatOrder(filtered) : sortNodes(filtered, sort);

  return (
    <div>
      <div className="mb-3 flex items-center gap-2">
        <button
          type="button"
          aria-label="Open thread sidebar"
          className="rounded-full border border-[var(--border)] p-2 text-[var(--text)] lg:hidden"
          onClick={onOpenSidebar}
        >
          <PanelLeft size={16} />
        </button>
        <input
          aria-label="Search chats"
          placeholder="Search chats…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          className="min-w-[9rem] flex-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-base text-[var(--text)] outline-none focus:border-[var(--accent)]"
        />
        <ViewToggle view={view} onChange={setView} label="Chats" />
        <button
          type="button"
          aria-label="New chat"
          className="flex items-center gap-1 rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--on-accent)]"
          onClick={() => hub.createIn("chat")}
        >
          <Plus size={16} /> New chat
        </button>
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        <span className="flex gap-1.5" role="group" aria-label="Filter chats by archived">
          {(
            [
              ["active", "Active"],
              ["archived", `Archived (${all.filter((c) => c.archived).length})`],
              ["all", "All incl. archived"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-label={`Show ${label.toLowerCase()} chats`}
              aria-pressed={archiveFilter === value}
              className={`rounded-full px-3 py-1 text-xs font-medium ${
                archiveFilter === value
                  ? "bg-[var(--text)] text-[var(--bg)]"
                  : "border border-[var(--border)] text-[var(--dim)]"
              }`}
              onClick={() => setArchiveFilter(value)}
            >
              {label}
            </button>
          ))}
        </span>
        <label className="ml-auto flex items-center gap-1.5 text-xs text-[var(--dim)]">
          Sort
          <select
            aria-label="Sort chats"
            value={sort}
            onChange={(e) => setSort(e.target.value as SortMode | "opened")}
            className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs text-[var(--text)]"
          >
            <option value="opened">Recently opened</option>
            <option value="manual">Manual (long-press)</option>
            <option value="recent">Recent</option>
            <option value="az">A–Z</option>
          </select>
        </label>
      </div>
      <div className="mb-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3">
        <div className="flex items-start gap-2">
          <Link2 size={16} className="mt-0.5 shrink-0" style={{ color: "var(--teal)" }} />
          <p className="min-w-0 flex-1 text-sm text-[var(--text)]">
            <strong>Two-way sync</strong> — {hub.state.sync.linkedChats} linked chat
            {hub.state.sync.linkedChats === 1 ? "" : "s"}, {hub.state.sync.peerChats} peer
            thread{hub.state.sync.peerChats === 1 ? "" : "s"},{" "}
            {all.filter((c) => !c.archived && !isLinkedChat(c) && !peerOf(c)).length}{" "}
            local-only
            {hub.state.sync.pendingOutbound > 0
              ? `, ${hub.state.sync.pendingOutbound} queued to send`
              : ""}
            {hub.state.sync.lastChatSyncAt
              ? ` · last synced ${timeAgo(hub.state.sync.lastChatSyncAt)}`
              : " · not synced yet"}
            .
          </p>
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          <button
            type="button"
            aria-label="Sync all linked and peer chats both ways"
            className={ghostBtn}
            disabled={syncAll.isPending}
            onClick={() => syncAll.mutate()}
          >
            <span className="flex items-center gap-1.5">
              <RefreshCw size={14} /> {syncAll.isPending ? "Syncing…" : "Sync chats"}
            </span>
          </button>
          <button
            type="button"
            aria-label="Message another Muse"
            aria-expanded={peerOpen}
            className={ghostBtn}
            onClick={() => setPeerOpen((v) => !v)}
          >
            <span className="flex items-center gap-1.5">
              <Users size={14} /> Message a Muse
            </span>
          </button>
        </div>
        <p className="mt-1.5 text-xs text-[var(--dim)]">
          A Space can't reach Muse chats or other Muses directly, so your Muse
          agent bridges: messages you send in a linked/peer thread queue here,
          the agent delivers them and confirms per message, and replies import
          back. Sync runs on send, on open, on Sync chats, and on a schedule.
          A chat started here is local-only until you open it and tap{" "}
          <strong>Link</strong> — your agent creates a real side chat for it (or
          attaches an existing one), then “Send to Muse” mode appears.
        </p>
        {peerOpen && (
          <form
            className="mt-3 flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!peerName.trim()) {
                setPeerError("Name the Muse or person first — e.g. Nyx.");
                return;
              }
              startPeer.mutate(peerName.trim());
            }}
          >
            <input
              {...FIELDS.startPeerChat.peer}
              aria-label="Name of the Muse or person to message"
              placeholder="Who? e.g. Nyx (Gem Quota's Muse)"
              value={peerName}
              onChange={(e) => setPeerName(e.target.value)}
              className="min-w-[12rem] flex-1 rounded-full border border-[var(--border)] bg-[var(--raised)] px-4 py-2 text-base text-[var(--text)] outline-none focus:border-[var(--accent)]"
            />
            <button
              type="button"
              aria-label="Message Nyx, Gem Quota's Muse"
              className={ghostBtn}
              disabled={startPeer.isPending}
              onClick={() => startPeer.mutate("Nyx (Gem Quota)")}
            >
              Nyx · Gem Quota
            </button>
            <button
              type="submit"
              aria-label="Open peer thread"
              className={primaryBtn}
              disabled={startPeer.isPending}
            >
              {startPeer.isPending ? "Opening…" : "Open thread"}
            </button>
            {peerError && (
              <p role="alert" className="w-full text-sm" style={{ color: "var(--danger)" }}>
                {peerError}
              </p>
            )}
          </form>
        )}
      </div>
      <p className="mb-3 text-xs text-[var(--dim)]">
        ▶ opens a thread, ⓘ details (branches, history, sync), ⚙ edits incl.
        archive. Long-press anywhere on a tile to drag it; long-press an edge
        or corner to resize.
      </p>
      {visible.length === 0 ? (
        <EmptyState
          title={archiveFilter === "archived" ? "No archived chats" : "No chats here yet"}
          body="Start one — Fast mode answers instantly, Agent mode hands the thread to your full Muse with memory, connectors and tools. Sync from Muse also pulls your real chat list in, and Fetch history imports a thread's real messages."
          actionLabel={archiveFilter === "archived" ? undefined : "Start a chat"}
          onAction={archiveFilter === "archived" ? undefined : () => hub.createIn("chat")}
        />
      ) : (
        <TileGrid
          items={nodeTileItems(visible)}
          view={view}
          label="Chats"
          onReorder={(ids) => {
            setSort("manual");
            tileActions.onReorder(ids);
          }}
          onResize={(t, w, h) => tileActions.onResizeNode(t.node, w, h)}
          renderTile={(t) => <NodeTile node={t.node} w={t.w} h={t.h} view={view} />}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------- conversation

function parsePayload(raw: string): Record<string, unknown> {
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === "object" && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function Conversation({
  chatId,
  title,
  onOpenSidebar,
}: {
  chatId: number;
  title: string;
  onOpenSidebar: () => void;
}) {
  const hub = useHub();
  const queryClient = useQueryClient();
  const [text, setText] = useState("");
  const nodeForMode = hub.state.nodes.find((n) => n.id === chatId);
  const linked = nodeForMode ? isLinkedChat(nodeForMode) : false;
  const peer = nodeForMode ? peerOf(nodeForMode) : "";
  const peerLabel = nodeForMode ? peerLabelOf(nodeForMode) : "";
  const [mode, setMode] = useState<"fast" | "agent" | "sync">(() =>
    linked || peer
      ? "sync"
      : typeof localStorage !== "undefined" &&
          localStorage.getItem("muse-chat-mode") === "agent"
        ? "agent"
        : "fast",
  );
  const [error, setError] = useState("");
  const [workOpen, setWorkOpen] = useState(true);
  // Link panel (local-only chats): create a real side chat, or attach an
  // existing real chat by name. The detail sheet can request it open via
  // a session flag when it routes here.
  const [linkOpen, setLinkOpen] = useState(() => {
    try {
      const flag = sessionStorage.getItem(`muse-link-open-${chatId}`);
      if (flag) sessionStorage.removeItem(`muse-link-open-${chatId}`);
      return Boolean(flag);
    } catch {
      return false;
    }
  });
  const [existingTitle, setExistingTitle] = useState("");
  const [linkError, setLinkError] = useState("");
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const autoSyncRef = useRef(false);
  const listRef = useRef<HTMLDivElement>(null);
  // Follow new messages only while the reader is at (or near) the end;
  // scrolled up mid-thread, their place is kept.
  const nearBottomRef = useRef(true);

  const thread = useQuery({
    queryKey: ["thread", chatId],
    queryFn: () => api.getThread({ nodeId: chatId }),
    refetchInterval: (query) => {
      const data = query.state.data;
      if (!data) return false;
      const busy =
        data.messages.some((m) => m.state === "pending") ||
        data.messages.some((m) => m.payload.includes('"syncState":"queued"')) ||
        data.workItems.some((w) => w.status === "working" || w.status === "queued");
      return busy ? 4000 : false;
    },
  });

  const messages = thread.data?.messages ?? [];
  const hasPending = messages.some((m) => m.state === "pending");
  const node = hub.state.nodes.find((n) => n.id === chatId);
  const parentChat =
    node && metaNum(node, "branchOf")
      ? hub.state.nodes.find((n) => n.id === metaNum(node, "branchOf"))
      : undefined;
  const importedCount = messages.filter((m) => m.imported).length;
  const workItems = thread.data?.workItems ?? [];
  const queuedCount = messages.filter((m) =>
    m.payload.includes('"syncState":"queued"'),
  ).length;
  const linkState = node ? linkStateOf(node) : "";
  const linkPending = linkState === "pending";
  const linkFailed = linkState === "failed" || linkState === "stale";
  const linkedTitle = node ? linkedTitleOf(node) : title;

  useEffect(() => {
    const list = listRef.current;
    if (list && nearBottomRef.current) {
      list.scrollTop = list.scrollHeight;
    }
  }, [messages.length, hasPending]);

  const invalidateThread = () => {
    void queryClient.invalidateQueries({ queryKey: ["thread", chatId] });
    hub.refresh();
  };

  const handoff = useMutation({
    mutationFn: () => api.handoffToMainChat({
      nodeId: chatId,
      title: text.trim().slice(0, 90) || "Main chat handoff",
      text: text.trim(),
    }),
    onSuccess: (r) => {
      if (r.ok) {
        setText("");
        setError("");
        hub.notice("Gang has the main-chat handoff. It will show as posted, blocked or failed in the work tracker; dispatch is not delivery.");
      } else {
        setError(r.error ?? "Handoff could not start. Your text is kept.");
      }
      invalidateThread();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Handoff failed. Your text is kept."),
  });

  const send = useMutation({
    mutationFn: () => api.sendMessage({ nodeId: chatId, text: text.trim(), mode }),
    onSuccess: (result) => {
      if (result.ok) {
        // Own message: jump to the end of the thread.
        nearBottomRef.current = true;
        setText("");
        setError(result.error ?? "");
        if (mode === "sync" && !result.error) {
          hub.notice(
            peer
              ? `Queued for ${peerLabel} — delivery confirms in the thread.`
              : "Queued — delivering into the real chat; reply imports here.",
          );
        }
      } else {
        setError(result.error ?? "Message failed — your text is still in the composer.");
      }
      invalidateThread();
    },
    onError: (e) => {
      setError(e instanceof Error ? e.message : "Message failed — your text is kept.");
      invalidateThread();
    },
  });

  const branch = useMutation({
    mutationFn: (fromMessageId?: number) => api.branchChat({ nodeId: chatId, fromMessageId }),
    onSuccess: (r) => {
      hub.notice("Branched — original thread untouched.");
      hub.refresh();
      hub.openChat(r.chatId);
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Branch failed."),
  });

  const syncNow = useMutation({
    mutationFn: () => api.requestChatSync({ nodeId: chatId }),
    onSuccess: (r) =>
      hub.notice(
        r.ok
          ? peer
            ? `Syncing with ${peerLabel} — delivering queued messages and checking for replies.`
            : "Syncing both ways — delivering queued messages and importing new ones from the real chat."
          : `Sync couldn't start: ${r.error ?? "unknown error"}`,
      ),
    onError: (e) => setError(e instanceof Error ? e.message : "Sync failed."),
  });

  const requestLink = useMutation({
    mutationFn: (args: { mode: "new" | "existing"; existingTitle?: string }) =>
      api.requestChatLink({
        nodeId: chatId,
        mode: args.mode,
        existingTitle: args.existingTitle ?? "",
      }),
    onSuccess: (r, args) => {
      if (r.ok) {
        setLinkError("");
        hub.notice(
          args.mode === "new"
            ? "Linking — your agent is creating a real side chat for this thread. It shows linked only once the real chat is confirmed."
            : `Linking — your agent is finding the real chat “${args.existingTitle}”. Nothing links until its identity is confirmed.`,
        );
      } else {
        setLinkError(r.error ?? "Link couldn't start.");
      }
      invalidateThread();
    },
    onError: (e) => setLinkError(e instanceof Error ? e.message : "Link failed."),
  });

  const unlink = useMutation({
    mutationFn: () => api.unlinkChat({ nodeId: chatId }),
    onSuccess: (r) => {
      setConfirmUnlink(false);
      if (r.ok) {
        setMode((m) => (m === "sync" ? "agent" : m));
        hub.notice(
          r.wasLinked
            ? "Unlinked — this thread is local-only again. The real chat still exists in Muse."
            : "Link cancelled — this thread stays local-only.",
        );
      } else {
        setError(r.error ?? "Unlink failed.");
      }
      invalidateThread();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Unlink failed."),
  });

  // While a link is pending, poll hub state so the linked/failed result
  // (and the Send-to mode it unlocks) lands without a manual refresh.
  useEffect(() => {
    if (!linkPending) return;
    const timer = setInterval(() => {
      hub.refresh();
      void queryClient.invalidateQueries({ queryKey: ["thread", chatId] });
    }, 5000);
    return () => clearInterval(timer);
    // hub/queryClient identities are stable enough for a poll timer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkPending, chatId]);

  // The moment linking completes, Send-to mode appears — select it and
  // say so, unless this thread was already linked on open.
  const wasLinkedRef = useRef(linked);
  useEffect(() => {
    if (linked && !wasLinkedRef.current) {
      setMode("sync");
      setLinkOpen(false);
      setLinkError("");
      hub.notice(
        `Linked to the real Muse chat “${linkedTitle}” — “Send to Muse” mode is on.`,
      );
    }
    wasLinkedRef.current = linked;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linked, linkedTitle]);

  // Opening a linked/peer thread checks for new messages (throttled:
  // only when queued, never synced, or last sync is over 10 minutes old).
  useEffect(() => {
    if (autoSyncRef.current || (!linked && !peer) || !node) return;
    autoSyncRef.current = true;
    const last = metaStr(node, "lastSyncAt");
    const stale = !last || Date.now() - new Date(last).getTime() > 10 * 60 * 1000;
    if (stale || metaNum(node, "queuedCount") > 0) {
      void api
        .requestChatSync({ nodeId: chatId })
        .then(() => hub.refresh())
        .catch(() => {});
    }
    // Once per thread mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId]);

  let sawImported = false;
  let sawLiveAfterImported = false;

  return (
    // Fixed-height column (parent bounds it to the viewport): pinned top
    // bar, message list is the only scroller, pinned reply UI below.
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 border-b border-[var(--border)] bg-[var(--bg)] pb-2 pt-3">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-label="Open thread sidebar"
          className="rounded-full border border-[var(--border)] p-2 text-[var(--text)] lg:hidden"
          onClick={onOpenSidebar}
        >
          <PanelLeft size={16} />
        </button>
        <button
          type="button"
          aria-label="Back to chat list"
          className="rounded-full border border-[var(--border)] p-2 text-[var(--text)]"
          onClick={() => hub.go("chat")}
        >
          <ArrowLeft size={16} />
        </button>
        <h2 className="font-display min-w-0 flex-1 basis-32 truncate text-lg font-bold text-[var(--text)]">
          {title}
        </h2>
        <button
          type="button"
          aria-label={`Branch chat ${title}`}
          className={ghostBtn}
          disabled={branch.isPending}
          onClick={() => branch.mutate(undefined)}
        >
          <span className="flex items-center gap-1">
            <GitBranch size={14} />
            <span className="hidden min-[480px]:inline">Branch</span>
          </span>
        </button>
        {(linked || peer) && (
          <button
            type="button"
            aria-label={
              peer
                ? `Sync with ${peerLabel}: deliver queued and check for replies`
                : `Sync ${title} both ways with the real Muse chat`
            }
            className={ghostBtn}
            disabled={syncNow.isPending}
            onClick={() => syncNow.mutate()}
          >
            <span className="flex items-center gap-1">
              <RefreshCw size={14} />
              <span className="hidden min-[480px]:inline">
                {syncNow.isPending ? "Syncing…" : "Sync now"}
              </span>
            </span>
          </button>
        )}
        {node && !linked && !peer && (
          <button
            type="button"
            aria-label={
              linkPending
                ? `Linking ${title} to a real Muse chat`
                : `Link ${title} to a real Muse chat for two-way sync`
            }
            aria-expanded={linkOpen}
            className="flex items-center gap-1 rounded-full px-3 py-1.5 text-sm font-semibold text-white"
            style={{ background: "var(--teal)" }}
            onClick={() => setLinkOpen((v) => !v)}
          >
            <Link2 size={14} />
            <span className="hidden min-[480px]:inline">
              {linkPending ? "Linking…" : linkFailed ? "Retry link" : "Link"}
            </span>
            <span className="min-[480px]:hidden">
              {linkPending ? "Linking…" : "Link"}
            </span>
          </button>
        )}
        {node && linked && (
          <button
            type="button"
            aria-label={`Unlink ${title} from the real Muse chat ${linkedTitle}`}
            aria-expanded={confirmUnlink}
            className={ghostBtn}
            disabled={unlink.isPending}
            onClick={() => setConfirmUnlink((v) => !v)}
          >
            <span className="flex items-center gap-1">
              <Unlink size={14} />
              <span className="hidden min-[480px]:inline">Unlink</span>
            </span>
          </button>
        )}
        {node && (
          <>
            <button
              type="button"
              aria-label={`Details for chat ${title}`}
              className="rounded-full border border-[var(--border)] p-2 text-[var(--text)]"
              onClick={() => hub.openNode(node)}
            >
              <Info size={15} />
            </button>
            <button
              type="button"
              aria-label={`Edit chat ${title}`}
              className="rounded-full border border-[var(--border)] p-2 text-[var(--text)]"
              onClick={() => hub.editNode(node)}
            >
              <Settings size={15} />
            </button>
          </>
        )}
      </div>

      {parentChat && (
        <p className="mt-2 flex items-center gap-1.5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--dim)]">
          <GitBranch size={14} className="text-[var(--accent)]" />
          Branched from
          <button
            type="button"
            aria-label={`Open parent chat ${parentChat.title}`}
            className="font-medium text-[var(--accent)]"
            onClick={() => hub.openChat(parentChat.id)}
          >
            {parentChat.title}
          </button>
        </p>
      )}
      {node && (linked || peer) && (
        <p className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-[var(--dim)]">
          {peer ? <Users size={13} /> : <Link2 size={13} />}
          <span>
            {peer
              ? `Peer thread with ${peerLabel} — delivered by your agent over your Muse network connection.`
              : `Linked to the real Muse chat “${linkedTitle}” — two-way sync via your agent.`}{" "}
            {metaStr(node, "syncPendingAt") && !metaStr(node, "lastSyncAt")
              ? "Sync in progress…"
              : metaStr(node, "lastSyncAt")
                ? `Last synced ${timeAgo(metaStr(node, "lastSyncAt"))}${metaStr(node, "lastSyncStatus") && metaStr(node, "lastSyncStatus") !== "ok" ? ` (${metaStr(node, "lastSyncStatus")}${metaStr(node, "lastSyncNote") ? `: ${metaStr(node, "lastSyncNote")}` : ""})` : ""}.`
                : "Not synced yet."}
            {queuedCount > 0 ? ` ${queuedCount} queued to send.` : ""}
            {importedCount ? ` ${importedCount} imported messages.` : ""}
          </span>
        </p>
      )}
      {node && !linked && !peer && (
        <p className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-[var(--dim)]">
          <Unlink size={13} />
          <span>
            {linkPending
              ? `Linking${metaStr(node, "linkMode") === "existing" ? " to the existing real chat" : " — your agent is creating a real side chat"}… this thread is local-only until the real chat is confirmed.`
              : linkFailed
                ? `Link ${linkState === "stale" ? "never reported back" : "failed"}${metaStr(node, "linkNote") ? `: ${metaStr(node, "linkNote")}` : ""} — still local-only. Tap Retry link to try again.`
                : "Local-only — Fast/Agent stay in this hub. Tap Link to attach a real Muse chat and turn on two-way “Send to Muse”."}
            {metaStr(node, "historyImportedAt")
              ? ` Real history imported ${timeAgo(metaStr(node, "historyImportedAt"))}${importedCount ? ` · ${importedCount} imported messages (read-only, branchable)` : ""}.`
              : ""}
          </span>
        </p>
      )}
      {node && linked && confirmUnlink && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2">
          <p className="min-w-0 flex-1 text-sm text-[var(--text)]">
            Unlink from “{linkedTitle}”? The real chat stays in Muse; this
            thread goes local-only and queued messages won't send.
          </p>
          <button
            type="button"
            aria-label={`Confirm unlink from ${linkedTitle}`}
            className="rounded-full px-3 py-1.5 text-sm font-semibold text-white"
            style={{ background: "var(--danger)" }}
            disabled={unlink.isPending}
            onClick={() => unlink.mutate()}
          >
            {unlink.isPending ? "Unlinking…" : "Unlink"}
          </button>
          <button
            type="button"
            aria-label="Keep linked"
            className={ghostBtn}
            onClick={() => setConfirmUnlink(false)}
          >
            Keep linked
          </button>
        </div>
      )}
      {node && !linked && !peer && linkOpen && (
        <div className="mt-2 max-h-[45dvh] overflow-y-auto overscroll-contain rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3">
          <p className="text-sm font-semibold text-[var(--text)]">
            Link “{title}” to a real Muse chat
          </p>
          <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
            A Space can't reach Muse chats directly, so your agent does the
            linking and reports the real chat back — this thread shows linked
            only once that's confirmed, never before. After linking, “Send to
            Muse” mode appears: messages queue here, your agent delivers them
            into the real chat and confirms each one, and replies import on
            sync. Messages already in this thread stay here; they aren't sent
            anywhere by linking.
          </p>
          {linkPending ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <p className="min-w-0 flex-1 text-sm text-[var(--text)]">
                <span className="pending-dot mr-1 inline-block h-2 w-2 rounded-full" style={{ background: "var(--accent)" }} aria-hidden />
                Waiting on your agent
                {metaStr(node, "linkPendingAt")
                  ? ` (started ${timeAgo(metaStr(node, "linkPendingAt"))})`
                  : ""}
                …
              </p>
              <button
                type="button"
                aria-label="Cancel pending link"
                className={ghostBtn}
                disabled={unlink.isPending}
                onClick={() => unlink.mutate()}
              >
                {unlink.isPending ? "Cancelling…" : "Cancel link"}
              </button>
            </div>
          ) : (
            <>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  aria-label={`Create a new real side chat for ${title} and link it`}
                  className="flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                  style={{ background: "var(--teal)" }}
                  disabled={requestLink.isPending}
                  onClick={() => requestLink.mutate({ mode: "new" })}
                >
                  <Plus size={15} />
                  {requestLink.isPending ? "Starting…" : "New real side chat"}
                </button>
                <span className="self-center text-xs text-[var(--dim)]">
                  Your agent creates it titled “{title}” and seeds it with this
                  thread's context.
                </span>
              </div>
              <form
                className="mt-3 flex flex-wrap items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!existingTitle.trim()) {
                    setLinkError("Name the existing real chat first — its exact title in Muse.");
                    return;
                  }
                  requestLink.mutate({
                    mode: "existing",
                    existingTitle: existingTitle.trim(),
                  });
                }}
              >
                <input
                  {...FIELDS.requestChatLink.existingTitle}
                  aria-label="Title of the existing real Muse chat to link to"
                  placeholder="Existing real chat title…"
                  value={existingTitle}
                  onChange={(e) => setExistingTitle(e.target.value)}
                  className="min-w-[12rem] flex-1 rounded-full border border-[var(--border)] bg-[var(--raised)] px-4 py-2 text-base text-[var(--text)] outline-none focus:border-[var(--accent)]"
                />
                <button
                  type="submit"
                  aria-label="Link to the named existing real chat"
                  className={ghostBtn}
                  disabled={requestLink.isPending}
                >
                  <span className="flex items-center gap-1.5">
                    <Link2 size={14} /> Link to existing
                  </span>
                </button>
                <p className="w-full text-xs text-[var(--dim)]">
                  Your agent finds that exact chat — if it's ambiguous or
                  missing, the link fails with the reason rather than guessing.
                  If it already has a thread in this hub, this thread merges
                  into it (messages move, nothing lost) and its history imports.
                </p>
              </form>
            </>
          )}
          {linkError && (
            <p role="alert" className="mt-2 text-sm" style={{ color: "var(--danger)" }}>
              {linkError}
            </p>
          )}
        </div>
      )}
      </div>

      {/* Only this region scrolls, between the pinned bars. */}
      <div
        ref={listRef}
        aria-label="Messages"
        tabIndex={0}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-3 outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        onScroll={(e) => {
          const el = e.currentTarget;
          nearBottomRef.current =
            el.scrollHeight - el.scrollTop - el.clientHeight < 160;
        }}
      >
        {workItems.length > 0 && (
          <WorkTracker
            items={workItems}
            open={workOpen}
            onToggle={() => setWorkOpen((v) => !v)}
            chatId={chatId}
            onChanged={invalidateThread}
          />
        )}
        <div className="flex flex-col gap-3">
        {thread.isPending && <p className="text-sm text-[var(--dim)]">Loading thread…</p>}
        {messages.length === 0 && !thread.isPending && (
          <p className="rounded-[var(--radius)] border border-dashed border-[var(--border)] px-4 py-6 text-center text-sm text-[var(--dim)]">
            {peer
              ? `Say something to ${peerLabel}. It queues here and your agent delivers it over your Muse network connection; replies land in this thread on sync.`
              : linked
                ? "Linked to your real Muse chat. Sync now imports its messages; sending in “Send to Muse” mode delivers into that chat and imports the reply."
                : "Say something. Fast is instant with no tools; Agent is your full Muse — memory, connectors, and it can edit spaces including this one. This thread is local-only: tap Link to attach a real Muse chat and turn on two-way “Send to Muse”. When Muse needs your input it will ask with a questionnaire or propose work for Accept/Deny right here."}
          </p>
        )}
        {messages.map((m) => {
          const showImportedDivider = m.imported && !sawImported;
          if (m.imported) sawImported = true;
          const showLiveDivider = !m.imported && sawImported && !sawLiveAfterImported;
          if (!m.imported && sawImported) sawLiveAfterImported = true;
          return (
            <div key={m.id} className="contents">
              {showImportedDivider && (
                <p className="flex items-center gap-2 text-center text-[11px] font-semibold uppercase tracking-wide text-[var(--dim)]">
                  <span className="h-px flex-1 bg-[var(--border)]" aria-hidden />
                  Imported history — read-only
                  <span className="h-px flex-1 bg-[var(--border)]" aria-hidden />
                </p>
              )}
              {showLiveDivider && (
                <p className="flex items-center gap-2 text-center text-[11px] font-semibold uppercase tracking-wide text-[var(--dim)]">
                  <span className="h-px flex-1 bg-[var(--border)]" aria-hidden />
                  In this space
                  <span className="h-px flex-1 bg-[var(--border)]" aria-hidden />
                </p>
              )}
              <MessageBubble
                message={m}
                chatId={chatId}
                onBranch={() => branch.mutate(m.id)}
                branching={branch.isPending}
                onCardDone={invalidateThread}
              />
            </div>
          );
        })}
        </div>
      </div>

      {/* Pinned reply UI: mode controls, input and send always reachable. */}
      <div className="shrink-0 border-t border-[var(--border)] bg-[var(--bg)] pt-2">
        <div className="mb-2 flex flex-wrap items-center gap-2" role="group" aria-label="Chat mode">
          <button
            type="button"
            aria-label="Fast mode: instant model reply, no tools"
            aria-pressed={mode === "fast"}
            className={`flex items-center gap-1 rounded-full px-3 py-1.5 text-sm font-medium ${
              mode === "fast"
                ? "bg-[var(--accent)] text-[var(--on-accent)]"
                : "border border-[var(--border)] text-[var(--dim)]"
            }`}
            onClick={() => {
              setMode("fast");
              localStorage.setItem("muse-chat-mode", "fast");
            }}
          >
            <Zap size={14} /> Fast
          </button>
          <button
            type="button"
            aria-label="Agent mode: full Muse with memory, connectors, tools and space editing"
            aria-pressed={mode === "agent"}
            className={`flex items-center gap-1 rounded-full px-3 py-1.5 text-sm font-medium ${
              mode === "agent"
                ? "bg-[var(--accent)] text-[var(--on-accent)]"
                : "border border-[var(--border)] text-[var(--dim)]"
            }`}
            onClick={() => {
              setMode("agent");
              localStorage.setItem("muse-chat-mode", "agent");
            }}
          >
            <Bot size={14} /> Agent
          </button>
          {(linked || peer) && (
            <button
              type="button"
              aria-label={
                peer
                  ? `Send to ${peerLabel} via your Muse network connection`
                  : "Send into the linked real Muse chat and import the reply"
              }
              aria-pressed={mode === "sync"}
              className={`flex items-center gap-1 rounded-full px-3 py-1.5 text-sm font-medium ${
                mode === "sync"
                  ? "bg-[var(--teal)] text-white"
                  : "border border-[var(--border)] text-[var(--dim)]"
              }`}
              onClick={() => setMode("sync")}
            >
              {peer ? <Users size={14} /> : <Link2 size={14} />}
              {peer ? `Send to ${peerLabel}` : "Send to Muse"}
            </button>
          )}
          {node && !linked && !peer && (
            <button
              type="button"
              aria-label={
                linkPending
                  ? "Linking to a real Muse chat — Send to Muse appears once linked"
                  : "Link this chat to a real Muse chat to enable Send to Muse"
              }
              aria-expanded={linkOpen}
              className="flex items-center gap-1 rounded-full border px-3 py-1.5 text-sm font-medium"
              style={{ borderColor: "var(--teal)", color: "var(--teal)" }}
              onClick={() => setLinkOpen((v) => !v)}
            >
              <Link2 size={14} />
              {linkPending ? "Linking…" : "Link for Send to Muse"}
            </button>
          )}
          <span className="text-xs text-[var(--dim)]">
            {mode === "fast"
              ? "Instant reply in this hub only — no tools, memory or edits."
              : mode === "agent"
                ? "Full Muse privileges: memory, connectors, tools, and it can edit spaces including this one. Platform approval cards still apply where Muse requires them. Work is tracked above; Muse asks via questionnaire / Accept-Deny cards here."
                : peer
                  ? `Queues here, your agent delivers to ${peerLabel} and confirms; replies import on sync.`
                  : "Queues here, your agent delivers into the real chat and imports the reply. Fast/Agent stay in this hub."}
          </span>
        </div>
        {error && (
          <p role="alert" className="mb-2 text-sm" style={{ color: "var(--danger)" }}>
            {error}
          </p>
        )}
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!text.trim()) {
              setError("Write a message first.");
              return;
            }
            send.mutate();
          }}
        >
          <textarea
            {...FIELDS.sendMessage.text}
            aria-label="Message Muse"
            placeholder={mode === "agent" ? "Ask your agent — edits, builds, anything…" : mode === "sync" ? (peer ? `Message ${peerLabel}…` : "Message into the real chat…") : "Message Muse…"}
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={2}
            className="min-w-0 flex-1 resize-none rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-base text-[var(--text)] outline-none focus:border-[var(--accent)]"
          />
          <button
            type="button"
            aria-label="Hand off this instruction to Gang for the Muse main chat"
            title="Ask Gang to post this exact instruction in the main chat"
            disabled={!text.trim() || handoff.isPending}
            onClick={() => handoff.mutate()}
            className="rounded-full border border-[var(--teal)] p-3 text-[var(--teal)] disabled:opacity-40"
          >
            <CornerUpRight size={18} />
          </button>
          <button
            type="submit"
            aria-label="Send message"
            disabled={send.isPending}
            className="rounded-full bg-[var(--accent)] p-3 text-[var(--on-accent)] disabled:opacity-50"
          >
            <Send size={18} />
          </button>
        </form>
        {handoff.isPending && (
          <p className="mt-1 text-xs text-[var(--dim)]">Creating tracked main-chat handoff…</p>
        )}
        {send.isPending && (
          <p className="mt-1 text-xs text-[var(--dim)]">
            {mode === "agent"
              ? "Handing to your agent…"
              : mode === "sync"
                ? "Queueing for delivery…"
                : "Muse is replying…"}
          </p>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------ work tracker
//
// Tracked work tied to the thread: agent tasks, space edits, builds,
// accepted proposals, sync deliveries. Rows are created when work is
// dispatched and updated by the agent via reportWork, so status here is
// reported state, not a guess.

const WORK_META: Record<
  WorkItem["status"],
  { label: string; color: string; pulse?: boolean }
> = {
  queued: { label: "queued", color: "var(--dim)" },
  working: { label: "working", color: "var(--accent)", pulse: true },
  blocked: { label: "blocked", color: "var(--danger)" },
  done: { label: "done", color: "var(--teal)" },
  failed: { label: "failed", color: "var(--danger)" },
  proposed: { label: "proposed — your call", color: "var(--accent)" },
  accepted: { label: "accepted", color: "var(--teal)" },
  denied: { label: "denied", color: "var(--dim)" },
  cancelled: { label: "cancelled", color: "var(--dim)" },
};

export function WorkStatusChip({ status }: { status: WorkItem["status"] }) {
  const meta = WORK_META[status];
  return (
    <span
      className="font-mono2 inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-px text-[10px] font-semibold uppercase tracking-wide"
      style={{ color: meta.color, borderColor: meta.color }}
    >
      <span
        aria-hidden
        className={`inline-block h-1.5 w-1.5 rounded-full ${meta.pulse ? "pending-dot" : ""}`}
        style={{ background: "currentColor" }}
      />
      {meta.label}
    </span>
  );
}

function WorkTracker({
  items,
  open,
  onToggle,
  chatId,
  onChanged,
}: {
  items: WorkItem[];
  open: boolean;
  onToggle: () => void;
  chatId: number;
  onChanged: () => void;
}) {
  const hub = useHub();
  const active = items.filter(
    (w) => ["working", "queued", "blocked", "proposed", "accepted"].includes(w.status),
  );
  const finished = items.filter((w) => !active.includes(w));
  const manage = useMutation({
    mutationFn: (args: { id: number; priority?: "low" | "normal" | "high" | "urgent"; status?: "queued" | "working" | "blocked" | "cancelled" }) => api.manageWorkItem(args),
    onSuccess: onChanged,
    onError: (e) => hub.notice(e instanceof Error ? e.message : "Task update failed."),
  });
  const clear = useMutation({
    mutationFn: () => api.clearFinishedWork({ nodeId: chatId }),
    onSuccess: (r) => {
      hub.notice(`Cleared ${r.cleared} finished work item${r.cleared === 1 ? "" : "s"}.`);
      onChanged();
    },
    onError: (e) => hub.notice(e instanceof Error ? e.message : "Couldn't clear work."),
  });
  const row = (w: WorkItem) => (
    <li key={w.id} className="flex items-start gap-2 py-1.5">
      <WorkStatusChip status={w.status} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-[var(--text)]">
          {w.title}
        </span>
        {w.detail && (
          <span className="block text-xs leading-snug text-[var(--dim)]">{w.detail}</span>
        )}
        <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-[var(--dim)]">
          <span>{w.priority} priority</span>
          {w.parentKey && <span>↳ {w.parentKey}</span>}
          {w.dueAt && <span>due {w.dueAt}</span>}
          {w.tags.length > 0 && <span>{w.tags.join(" · ")}</span>}
          {w.taskId && <span>task {w.taskId}</span>}
          {w.externalKey && <span>key {w.externalKey}</span>}
          {w.dispatchStatus !== "not_required" && (
            <span>dispatch {w.dispatchStatus}</span>
          )}
          <span>executor {w.executorStatus}</span>
          <span>verification {w.verificationStatus}</span>
        </span>
        {w.dispatchStatus === "pending" && (
          <span className="mt-1 block text-[11px] text-[var(--dim)]">
            Queued in Muse — GitHub wake dispatch has not been sent yet.
          </span>
        )}
        {(w.progress > 0 || w.status === "working") && (
          <span className="mt-1 block h-1 overflow-hidden rounded-full bg-[var(--raised)]">
            <span className="block h-full rounded-full bg-[var(--accent)]" style={{ width: `${w.progress}%` }} />
          </span>
        )}
        {w.evidence && w.evidence !== w.detail && (
          <span className="mt-1 block whitespace-pre-wrap text-[11px] text-[var(--dim)]">Evidence: {w.evidence}</span>
        )}
        {w.verificationEvidence && (
          <span className="mt-1 block whitespace-pre-wrap text-[11px] text-[var(--dim)]">
            Verification: {w.verificationEvidence}
          </span>
        )}
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1">
        <span className="font-mono2 text-[10px] text-[var(--dim)]">{timeAgo(w.updatedAt)}</span>
        {active.includes(w) && (
          <span className="flex gap-1">
            <button
              type="button"
              aria-label={`Raise priority for ${w.title}`}
              className="rounded-full border border-[var(--border)] px-2 py-0.5 text-[10px] text-[var(--dim)] disabled:opacity-40"
              disabled={manage.isPending || w.priority === "urgent"}
              onClick={() => manage.mutate({ id: w.id, priority: w.priority === "low" ? "normal" : w.priority === "normal" ? "high" : "urgent" })}
            >Priority ↑</button>
            <button
              type="button"
              aria-label={`Stop tracking task ${w.title}`}
              className="rounded-full border border-[var(--border)] px-2 py-0.5 text-[10px] text-[var(--danger)] disabled:opacity-40"
              disabled={manage.isPending}
              onClick={() => manage.mutate({ id: w.id, status: "cancelled" })}
            >Stop tracking</button>
          </span>
        )}
      </span>
    </li>
  );
  return (
    <section
      aria-label="Tracked work in this thread"
      className="mb-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2"
    >
      <div className="flex items-center gap-2">
        <Hammer size={15} style={{ color: "var(--accent)" }} />
        <button
          type="button"
          aria-label={open ? "Collapse work tracker" : "Expand work tracker"}
          aria-expanded={open}
          className="flex-1 text-left text-sm font-semibold text-[var(--text)]"
          onClick={onToggle}
        >
          Work{" "}
          <span className="font-normal text-[var(--dim)]">
            {active.length > 0
              ? `· ${active.length} active`
              : finished.length > 0
                ? `· ${finished.length} finished`
                : ""}
          </span>
        </button>
        {finished.length > 0 && open && (
          <button
            type="button"
            aria-label="Clear finished work items"
            className="rounded-full px-2 py-1 text-[11px] font-medium text-[var(--dim)]"
            disabled={clear.isPending}
            onClick={() => clear.mutate()}
          >
            Clear finished
          </button>
        )}
        <button
          type="button"
          aria-label={open ? "Collapse work tracker" : "Expand work tracker"}
          className="rounded-full p-1 text-[var(--dim)]"
          onClick={onToggle}
        >
          <span aria-hidden className="block text-xs">{open ? "▾" : "▸"}</span>
        </button>
      </div>
      {open && (
        <ul className="mt-1 divide-y divide-[var(--border)]/60">
          {[...active, ...finished].slice(0, 12).map(row)}
        </ul>
      )}
    </section>
  );
}

// -------------------------------------------------------------- copy button

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <button
      type="button"
      aria-label={copied ? "Copied" : label}
      className="flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium text-[var(--dim)]"
      onClick={async () => {
        try {
          if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(text);
          } else {
            const ta = document.createElement("textarea");
            ta.value = text;
            ta.style.position = "fixed";
            ta.style.opacity = "0";
            document.body.appendChild(ta);
            ta.select();
            document.execCommand("copy");
            ta.remove();
          }
          setCopied(true);
          setFailed(false);
          window.setTimeout(() => setCopied(false), 1600);
        } catch {
          setFailed(true);
          window.setTimeout(() => setFailed(false), 2000);
        }
      }}
    >
      {copied ? <Check size={11} style={{ color: "var(--teal)" }} /> : <Copy size={11} />}
      {copied ? "Copied" : failed ? "Copy failed" : "Copy"}
    </button>
  );
}

// -------------------------------------------------------------- messages

function MessageBubble({
  message: m,
  chatId,
  onBranch,
  branching,
  onCardDone,
}: {
  message: ThreadMessage;
  chatId: number;
  onBranch: () => void;
  branching: boolean;
  onCardDone: () => void;
}) {
  if (m.kind === "questionnaire" || m.kind === "work") {
    const payload = parsePayload(m.payload);
    const title = typeof payload.title === "string" ? payload.title : m.body;
    const detail =
      m.kind === "work" && typeof payload.summary === "string"
        ? payload.summary
        : m.kind === "questionnaire" && typeof payload.intro === "string"
          ? payload.intro
          : "";
    return (
      <div className="w-full max-w-[94%] self-start sm:max-w-[80%]">
        {m.kind === "questionnaire" ? (
          <QuestionnaireCard message={m} onDone={onCardDone} />
        ) : (
          <WorkCard message={m} onDone={onCardDone} />
        )}
        <span className="flex items-center">
          <BranchButton onBranch={onBranch} branching={branching} />
          <CopyButton
            text={detail ? `${title}\n\n${detail}` : title}
            label={`Copy ${m.kind === "work" ? "work proposal" : "questionnaire"} ${title}`}
          />
        </span>
      </div>
    );
  }
  if (m.role === "system") {
    return (
      <div className="mx-auto max-w-[92%]">
        <p className="whitespace-pre-wrap rounded-xl border border-dashed border-[var(--border)] px-3 py-2 text-center text-xs text-[var(--dim)]">
          {m.body}
        </p>
        <span className="flex justify-center">
          <CopyButton text={m.body} label="Copy system message" />
        </span>
      </div>
    );
  }
  const mine = m.role === "user";
  const payload = parsePayload(m.payload);
  const sender = typeof payload.sender === "string" ? payload.sender : "";
  const syncState = typeof payload.syncState === "string" ? payload.syncState : "";
  const syncNote = typeof payload.syncNote === "string" ? payload.syncNote : "";
  const syncLabel =
    syncState === "queued"
      ? "queued to send"
      : syncState === "sent"
        ? "delivered ✓"
        : syncState === "failed"
          ? `delivery failed${syncNote ? ` — ${syncNote}` : ""} · Sync now retries`
          : syncState === "received"
            ? "received"
            : "";
  return (
    <div className={`max-w-[88%] ${mine ? "self-end" : "self-start"}`}>
      <div
        className={`rounded-2xl px-4 py-3 ${
          m.imported
            ? "border border-dashed border-[var(--border)] bg-[var(--surface)] text-[var(--text)] opacity-80"
            : mine
              ? "bg-[var(--accent)] text-[var(--on-accent)]"
              : "border border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"
        }`}
      >
        {m.state === "pending" ? (
          <p className="text-sm text-[var(--dim)]">
            <span className="pending-dot">●</span> Agent is working — reply lands here
            when it finishes. Progress shows in the work tracker above.
          </p>
        ) : (
          <Markdown text={m.body} />
        )}
        <p
          className={`font-mono2 mt-1 text-[10px] ${
            mine && !m.imported ? "opacity-70" : "text-[var(--dim)]"
          }`}
        >
          {mine ? "You" : sender || "Muse"} · {timeAgo(m.createdAt)}
          {m.imported ? " · imported" : ""}
          {syncLabel ? ` · ${syncLabel}` : ""}
          {m.state === "failed" ? " · failed" : ""}
        </p>
      </div>
      <span className={`flex items-center ${mine ? "justify-end" : ""}`}>
        <BranchButton onBranch={onBranch} branching={branching} />
        {m.state !== "pending" && m.body && (
          <CopyButton
            text={m.body}
            label={`Copy message from ${mine ? "you" : sender || "Muse"}`}
          />
        )}
      </span>
      <span className="sr-only">Thread {chatId}</span>
    </div>
  );
}

function BranchButton({
  onBranch,
  branching,
}: {
  onBranch: () => void;
  branching: boolean;
}) {
  return (
    <button
      type="button"
      aria-label="Branch chat from this message"
      className="mt-0.5 flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium text-[var(--dim)]"
      disabled={branching}
      onClick={onBranch}
    >
      <GitBranch size={11} /> Branch from here
    </button>
  );
}

// ------------------------------------------------------------------ cards

interface Question {
  id: string;
  label: string;
  type: "text" | "choice" | "multi" | "scale";
  options: string[];
  required: boolean;
}

function QuestionnaireCard({
  message,
  onDone,
}: {
  message: ThreadMessage;
  onDone: () => void;
}) {
  const hub = useHub();
  const payload = parsePayload(message.payload);
  const title = typeof payload.title === "string" ? payload.title : message.body;
  const intro = typeof payload.intro === "string" ? payload.intro : "";
  const questions = (Array.isArray(payload.questions) ? payload.questions : []) as Question[];
  const answered = payload.status === "answered";
  const savedAnswers = (payload.answers ?? {}) as Record<string, string | string[]>;
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({});
  const [error, setError] = useState("");

  const respond = useMutation({
    mutationFn: () =>
      api.respondCard({
        messageId: message.id,
        response: "answer",
        answersJson: JSON.stringify(answers),
        note: "",
      }),
    onSuccess: (r) => {
      hub.notice(
        r.dispatched
          ? "Answers sent back to Muse — it's acting on them."
          : "Answers recorded in the thread.",
      );
      onDone();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Couldn't submit answers."),
  });

  const setAnswer = (id: string, value: string | string[]) =>
    setAnswers((prev) => ({ ...prev, [id]: value }));

  return (
    <article
      aria-label={`Questionnaire ${title}`}
      className="rounded-2xl border-2 border-[var(--accent)]/60 bg-[var(--surface)] px-4 py-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <ClipboardList size={17} style={{ color: "var(--accent)" }} />
        <h3 className="font-display min-w-0 flex-1 text-[15px] font-bold text-[var(--text)]">
          {title}
        </h3>
        <Chip>{answered ? "answered" : "Muse asks"}</Chip>
      </div>
      {intro && <p className="mt-1 text-sm text-[var(--dim)]">{intro}</p>}
      <form
        className="mt-3 flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          const missing = questions.find(
            (q) =>
              q.required &&
              !(Array.isArray(answers[q.id])
                ? (answers[q.id] as string[]).length
                : String(answers[q.id] ?? "").trim()),
          );
          if (missing) {
            setError(`Answer required: ${missing.label}`);
            return;
          }
          respond.mutate();
        }}
      >
        {questions.map((q) => {
          const value = answered ? savedAnswers[q.id] : answers[q.id];
          return (
            <fieldset key={q.id} disabled={answered || respond.isPending}>
              <legend className="mb-1 text-sm font-medium text-[var(--text)]">
                {q.label}
                {q.required ? " *" : ""}
              </legend>
              {q.type === "text" && (
                <input
                  aria-label={q.label}
                  className={inputCls}
                  value={typeof value === "string" ? value : ""}
                  onChange={(e) => setAnswer(q.id, e.target.value)}
                  placeholder="Your answer…"
                />
              )}
              {q.type === "choice" && (
                <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={q.label}>
                  {(q.options ?? []).map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      role="radio"
                      aria-checked={value === opt}
                      aria-label={`${q.label}: ${opt}`}
                      className={`rounded-full px-3 py-1.5 text-sm font-medium ${
                        value === opt
                          ? "bg-[var(--accent)] text-[var(--on-accent)]"
                          : "border border-[var(--border)] text-[var(--text)]"
                      }`}
                      onClick={() => setAnswer(q.id, opt)}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              )}
              {q.type === "multi" && (
                <div className="flex flex-wrap gap-1.5" role="group" aria-label={q.label}>
                  {(q.options ?? []).map((opt) => {
                    const chosen = Array.isArray(value) && value.includes(opt);
                    return (
                      <button
                        key={opt}
                        type="button"
                        aria-pressed={chosen}
                        aria-label={`${q.label}: ${opt}`}
                        className={`rounded-full px-3 py-1.5 text-sm font-medium ${
                          chosen
                            ? "bg-[var(--accent)] text-[var(--on-accent)]"
                            : "border border-[var(--border)] text-[var(--text)]"
                        }`}
                        onClick={() => {
                          const cur = Array.isArray(answers[q.id])
                            ? (answers[q.id] as string[])
                            : [];
                          setAnswer(
                            q.id,
                            chosen ? cur.filter((c) => c !== opt) : [...cur, opt],
                          );
                        }}
                      >
                        {opt}
                      </button>
                    );
                  })}
                </div>
              )}
              {q.type === "scale" && (
                <div className="flex items-center gap-1.5" role="radiogroup" aria-label={q.label}>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      role="radio"
                      aria-checked={value === String(n)}
                      aria-label={`${q.label}: ${n} of 5`}
                      className={`h-9 w-9 rounded-full text-sm font-semibold ${
                        value === String(n)
                          ? "bg-[var(--accent)] text-[var(--on-accent)]"
                          : "border border-[var(--border)] text-[var(--text)]"
                      }`}
                      onClick={() => setAnswer(q.id, String(n))}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              )}
            </fieldset>
          );
        })}
        {error && (
          <p role="alert" className="text-sm" style={{ color: "var(--danger)" }}>
            {error}
          </p>
        )}
        {!answered && (
          <button
            type="submit"
            aria-label={`Submit answers for ${title}`}
            className={primaryBtn}
            disabled={respond.isPending}
          >
            {respond.isPending
              ? "Submitting…"
              : payload.sendTo === "none"
                ? "Record answers"
                : "Send answers to Muse"}
          </button>
        )}
      </form>
    </article>
  );
}

function WorkCard({ message, onDone }: { message: ThreadMessage; onDone: () => void }) {
  const hub = useHub();
  const payload = parsePayload(message.payload);
  const title = typeof payload.title === "string" ? payload.title : message.body;
  const summary = typeof payload.summary === "string" ? payload.summary : "";
  const steps = Array.isArray(payload.steps) ? payload.steps.map(String) : [];
  const status = typeof payload.status === "string" ? payload.status : "proposed";
  const note = typeof payload.note === "string" ? payload.note : "";
  const [reason, setReason] = useState("");
  const [denying, setDenying] = useState(false);
  const [error, setError] = useState("");

  const respond = useMutation({
    mutationFn: (response: "accept" | "deny") =>
      api.respondCard({
        messageId: message.id,
        response,
        answersJson: "{}",
        note: response === "deny" ? reason.trim() : "",
      }),
    onSuccess: (r, response) => {
      hub.notice(
        response === "accept"
          ? r.dispatched
            ? `Accepted — Muse is doing "${title}"; progress tracks above.`
            : `Accepted, but dispatch failed: ${r.error ?? "unknown error"}`
          : `Denied "${title}". Nothing will be done.`,
      );
      onDone();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Couldn't record decision."),
  });

  return (
    <article
      aria-label={`Work proposal ${title}`}
      className={`rounded-2xl border-2 bg-[var(--surface)] px-4 py-3 ${
        status === "accepted"
          ? "border-[var(--teal)]/70"
          : status === "denied"
            ? "border-[var(--border)] opacity-70"
            : "border-[var(--accent)]/60"
      }`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Hammer size={17} style={{ color: "var(--accent)" }} />
        <h3 className="font-display min-w-0 flex-1 text-[15px] font-bold text-[var(--text)]">
          {title}
        </h3>
        <Chip>{status === "proposed" ? "Muse proposes" : status}</Chip>
      </div>
      {summary && <p className="mt-1 whitespace-pre-wrap text-sm text-[var(--dim)]">{summary}</p>}
      {steps.length > 0 && (
        <ol className="mt-2 list-decimal flex-col gap-0.5 pl-5 text-sm text-[var(--text)]">
          {steps.map((step, i) => (
            <li key={i}>{step}</li>
          ))}
        </ol>
      )}
      {status !== "proposed" && (
        <p className="mt-2 flex items-center gap-1.5 text-sm font-medium" style={{ color: status === "accepted" ? "var(--teal)" : "var(--dim)" }}>
          {status === "accepted" ? <Check size={15} /> : <X size={15} />}
          {status === "accepted" ? "Accepted — agent dispatched." : "Denied."}
          {note ? ` ${note}` : ""}
        </p>
      )}
      {status === "proposed" && (
        <div className="mt-3 flex flex-col gap-2">
          {denying && (
            <input
              {...FIELDS.respondCard.note}
              aria-label="Reason for denying (optional)"
              placeholder="Reason (optional)…"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className={inputCls}
            />
          )}
          {error && (
            <p role="alert" className="text-sm" style={{ color: "var(--danger)" }}>
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              aria-label={`Accept work: ${title}`}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-full bg-[var(--teal)] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
              disabled={respond.isPending}
              onClick={() => respond.mutate("accept")}
            >
              <Check size={16} /> Accept
            </button>
            <button
              type="button"
              aria-label={`Deny work: ${title}`}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-full border border-[var(--danger)] px-4 py-2.5 text-sm font-semibold disabled:opacity-50"
              style={{ color: "var(--danger)" }}
              disabled={respond.isPending}
              onClick={() => {
                if (!denying) {
                  setDenying(true);
                  return;
                }
                respond.mutate("deny");
              }}
            >
              <X size={16} /> {denying ? "Confirm deny" : "Deny"}
            </button>
          </div>
        </div>
      )}
    </article>
  );
}
