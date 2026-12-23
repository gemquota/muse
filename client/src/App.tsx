import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  ArchiveRestore,
  Bot,
  Copy,
  ExternalLink,
  Folder,
  GitBranch,
  History,
  Link2,
  Menu,
  MessageCircle,
  Pin,
  Plus,
  Play,
  Search,
  Settings,
  Target,
  Trash2,
  Unlink,
  Upload,
  X,
} from "lucide-react";
import { SafeAreaTopScrim, fileToBase64 } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api } from "./api";
import { ChatSection, isChannelChat, isMainChat, peerOf } from "./chat";
import { MainDrawer, drawerActiveSection } from "./drawer";
import { FilesSection } from "./files";
import {
  ChannelsSection,
  FeedRow,
  FeedSection,
  HomeSection,
  KindSection,
  MainChatSection,
  NetworkSection,
  NodeRows,
  OrganiseSection,
  SettingsSection,
  SideChatsSection,
  WorkSection,
} from "./sections";
import { FolderPicker } from "./tree";
import { ReorderableList, ReorderableModules } from "./layout";
import { launchState } from "./tiles";
import {
  Chip,
  HubContext,
  ICON_CHOICES,
  KIND_META,
  NodeGlyph,
  SECTION_META,
  Sheet,
  displayMode,
  folderPath,
  ghostBtn,
  inputCls,
  labelCls,
  metaNum,
  metaStr,
  nodeArt,
  playLabel,
  playNode,
  primaryBtn,
  tileSize,
  timeAgo,
  useHub,
  type FolderT,
  type Hub,
  type Kind,
  type Node,
  type Section,
  type State,
} from "./shared";

const FIELDS = actionFields<typeof Actions>();

// ------------------------------------------------- place-keeping + updates
//
// The shell reloads this space whenever it is updated, which used to drop
// the user back at the launch state (Home, no folder/chat/scroll). The
// current place is persisted locally and restored on launch instead, and
// data changes that arrive from outside (sync/populate/agent) surface as
// a swipeable top-right notification rather than a reset.

const NAV_KEY = "muse-hub-nav-v1";
const SEEN_KEY = "muse-hub-seen-v1";
const SECTION_IDS: Section[] = [
  "home",
  "main-chat",
  "chat",
  "side-chats",
  "network",
  "channels",
  "spaces",
  "feed",
  "ideas",
  "goals",
  "connectors",
  "library",
  "files",
  "organise",
  "work",
  "settings",
];

interface PersistedNav {
  section: Section;
  openFolderId: number | null;
  chatId: number | null;
  detailNodeId: number | null;
  query: string;
  scrollY: number;
}

function storageGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage unavailable (sandboxed frame): place-keeping just won't persist.
  }
}

function loadNav(): PersistedNav | null {
  const raw = storageGet(NAV_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedNav>;
    if (!parsed.section || !SECTION_IDS.includes(parsed.section)) return null;
    const numOrNull = (v: unknown) =>
      typeof v === "number" && Number.isFinite(v) ? v : null;
    return {
      section: parsed.section,
      openFolderId: numOrNull(parsed.openFolderId),
      chatId: numOrNull(parsed.chatId),
      detailNodeId: numOrNull(parsed.detailNodeId),
      query: typeof parsed.query === "string" ? parsed.query.slice(0, 200) : "",
      scrollY:
        typeof parsed.scrollY === "number" && parsed.scrollY > 0 ? parsed.scrollY : 0,
    };
  } catch {
    return null;
  }
}

/** Cheap fingerprint of everything getState returns, to spot outside updates. */
function fingerprint(state: State): string {
  let maxUpdated = "";
  for (const n of state.nodes) {
    if (n.updatedAt > maxUpdated) maxUpdated = n.updatedAt;
  }
  const folders = state.folders
    .map((f) => `${f.id}:${f.parentId ?? ""}:${f.name}`)
    .join(",");
  const feedStates = state.feedItems.map((f) => f.state).join(",");
  return [
    state.nodes.length,
    maxUpdated,
    folders,
    state.feedItems.length,
    feedStates,
    state.milestones.length,
    state.milestones.filter((m) => m.done).length,
    state.sync.lastSyncAt ?? "",
    state.sync.catalogAsOf,
  ].join("|");
}

const FOLDER_COLORS = ["", "#e8a33d", "#2dd4bf", "#7dd3fc", "#c084fc", "#f472b6", "#4ade80", "#facc15"];

const DEFAULT_STATUS: Partial<Record<Kind, string>> = {
  idea: "spark",
  goal: "active",
  library: "saved",
  space: "active",
  connector: "unknown",
  feed_topic: "",
  chat: "",
};

const STATUS_OPTIONS: Partial<Record<Kind, string[]>> = {
  idea: ["spark", "developing", "parked", "promoted", "done"],
  goal: ["active", "paused", "done"],
  space: ["active", "parked", "retired", "missing"],
  connector: ["connected", "not-connected", "unknown"],
  library: ["saved", "reading", "done", "synced"],
};

export function App() {
  const queryClient = useQueryClient();
  const stateQuery = useQuery({
    queryKey: ["state"],
    queryFn: () => api.getState({}),
    refetchInterval: 30000,
  });
  const [restored] = useState<PersistedNav | null>(loadNav);
  const [section, setSection] = useState<Section>(restored?.section ?? "home");
  const [openFolderId, setOpenFolderId] = useState<number | null>(
    restored?.openFolderId ?? null,
  );
  const [chatId, setChatId] = useState<number | null>(restored?.chatId ?? null);
  const [detailNodeId, setDetailNodeId] = useState<number | null>(
    restored?.detailNodeId ?? null,
  );
  const [detailMode, setDetailMode] = useState<"info" | "edit">("info");
  const [creating, setCreating] = useState<{ kind: Kind; folderId: number | null } | null>(null);
  const [folderSheet, setFolderSheet] = useState<
    | { mode: "create"; parentId: number | null }
    | { mode: "edit"; folder: FolderT }
    | null
  >(null);
  const [query, setQuery] = useState(restored?.query ?? "");
  const [toast, setToast] = useState<{ id: number; msg: string } | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const navRef = useRef<PersistedNav>(
    restored ?? {
      section: "home",
      openFolderId: null,
      chatId: null,
      detailNodeId: null,
      query: "",
      scrollY: 0,
    },
  );
  const suppressUpdateToastUntilRef = useRef(0);
  const lastUpdateToastRef = useRef(0);
  const sawStateRef = useRef(false);
  const validatedRef = useRef(false);
  const errorToastedRef = useRef(false);
  const autoSyncCheckedRef = useRef(false);
  const [initialSeen] = useState<string | null>(() => storageGet(SEEN_KEY));
  const seenRef = useRef<string | null>(initialSeen);

  const showNotice = useCallback((msg: string) => {
    setToast({ id: Date.now() + Math.random(), msg });
  }, []);

  const refresh = useCallback(() => {
    // Our own writes already announce themselves; don't also toast
    // "updated in the background" for the refetch they trigger.
    suppressUpdateToastUntilRef.current = Date.now() + 20000;
    void queryClient.invalidateQueries({ queryKey: ["state"] });
  }, [queryClient]);

  const state = stateQuery.data;

  // Persist the current place so an update/reload restores it verbatim.
  useEffect(() => {
    navRef.current = {
      ...navRef.current,
      section,
      openFolderId,
      chatId,
      detailNodeId,
      query,
    };
    storageSet(NAV_KEY, JSON.stringify(navRef.current));
  }, [section, openFolderId, chatId, detailNodeId, query]);

  useEffect(() => {
    let ticking = false;
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        navRef.current = { ...navRef.current, scrollY: window.scrollY };
        storageSet(NAV_KEY, JSON.stringify(navRef.current));
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Escape closes the phone drawer overlay (desktop rail stays put).
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen]);

  // First data after launch: drop restored ids that no longer exist and
  // put the scroll back where it was (chat threads scroll to their end).
  useEffect(() => {
    if (!state || validatedRef.current) return;
    validatedRef.current = true;
    if (
      openFolderId !== null &&
      !state.folders.some((f) => f.id === openFolderId)
    ) {
      setOpenFolderId(null);
    }
    if (
      chatId !== null &&
      !state.nodes.some((n) => n.id === chatId && n.kind === "chat")
    ) {
      setChatId(null);
    }
    if (
      detailNodeId !== null &&
      !state.nodes.some((n) => n.id === detailNodeId)
    ) {
      setDetailNodeId(null);
    }
    const y = restored?.scrollY ?? 0;
    if (y > 0 && !(section === "chat" && chatId !== null)) {
      requestAnimationFrame(() =>
        requestAnimationFrame(() => window.scrollTo(0, y)),
      );
    }
    // Runs once, against the restored place.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  // Outside updates (sync, populate, agent replies) notify in place;
  // the view itself never resets.
  useEffect(() => {
    if (!state) return;
    const first = !sawStateRef.current;
    sawStateRef.current = true;
    const fp = fingerprint(state);
    if (seenRef.current === null) {
      seenRef.current = fp;
      storageSet(SEEN_KEY, fp);
      return;
    }
    if (fp === seenRef.current) return;
    seenRef.current = fp;
    storageSet(SEEN_KEY, fp);
    if (Date.now() < suppressUpdateToastUntilRef.current) return;
    // Coalesce a long populate into at most one toast per 90s.
    if (!first && Date.now() - lastUpdateToastRef.current < 90000) return;
    lastUpdateToastRef.current = Date.now();
    showNotice(
      first
        ? "Updated — back where you left off."
        : "Muse updated in the background.",
    );
  }, [state, showNotice]);

  // A transient refresh failure keeps the last loaded data on screen.
  useEffect(() => {
    if (stateQuery.error && state) {
      if (!errorToastedRef.current) {
        errorToastedRef.current = true;
        showNotice("Couldn't refresh — showing what last loaded.");
      }
    } else if (!stateQuery.error) {
      errorToastedRef.current = false;
    }
  }, [stateQuery.error, state, showNotice]);

  // Automatic catalog sync: once per open, ask the server to start the
  // agent inventory if the catalog is over a day old (it throttles and
  // no-ops when fresh/pending). Manual path stays in Settings; a daily
  // schedule covers days the hub never opens. Silent unless it starts.
  useEffect(() => {
    if (!state || autoSyncCheckedRef.current) return;
    autoSyncCheckedRef.current = true;
    void api
      .autoSyncIfStale({})
      .then((r) => {
        if (r.started) {
          showNotice("Catalog was over a day old — syncing from Muse in the background.");
          refresh();
        }
      })
      .catch(() => {
        // No agent authority (other collaborator) or transient failure:
        // automatic sync simply doesn't run from this device.
      });
  }, [state, showNotice, refresh]);

  const hub: Hub | null = state
    ? {
        state,
        section,
        openFolderId,
        go: (next, folderId) => {
          navRef.current = { ...navRef.current, scrollY: 0 };
          setSection(next);
          if (folderId !== undefined) setOpenFolderId(folderId);
          if (next !== "chat") setChatId(null);
          setQuery("");
          setDrawerOpen(false);
          window.scrollTo(0, 0);
        },
        openDrawer: () => setDrawerOpen(true),
        openChat: (id) => {
          navRef.current = { ...navRef.current, scrollY: 0 };
          setSection("chat");
          setChatId(id);
          setQuery("");
          setDrawerOpen(false);
          window.scrollTo(0, 0);
          // Keep just-opened chats at the top of the sidebar across
          // reloads and background syncs.
          void api
            .touchChat({ id })
            .then(() => refresh())
            .catch(() => {});
        },
        openNode: (node) => {
          setDrawerOpen(false);
          setDetailMode("info");
          setDetailNodeId(node.id);
        },
        editNode: (node) => {
          setDrawerOpen(false);
          setDetailMode("edit");
          setDetailNodeId(node.id);
        },
        createIn: (kind, folderId) => {
          setDrawerOpen(false);
          setCreating({ kind, folderId: folderId ?? null });
        },
        createFolderIn: (parentId) => {
          setDrawerOpen(false);
          setFolderSheet({ mode: "create", parentId });
        },
        editFolder: (folder) => {
          setDrawerOpen(false);
          setFolderSheet({ mode: "edit", folder });
        },
        notice: showNotice,
        refresh,
      }
    : null;

  const detailNode = state?.nodes.find((n) => n.id === detailNodeId) ?? null;

  const searchResults = useMemo(() => {
    if (!state || query.trim().length < 2) return null;
    const q = query.trim().toLowerCase();
    return {
      nodes: state.nodes
        .filter(
          (n) =>
            (n.title + " " + n.body + " " + (n.externalKey ?? "") + " " + n.status)
              .toLowerCase()
              .includes(q),
        )
        .slice(0, 40),
      folders: state.folders.filter((f) => f.name.toLowerCase().includes(q)),
      feed: state.feedItems
        .filter((f) => (f.title + " " + f.snippet).toLowerCase().includes(q))
        .slice(0, 10),
    };
  }, [state, query]);

  if (stateQuery.isPending) {
    return (
      <div className="min-h-screen bg-[var(--bg)] px-4 py-16 text-center">
        <SafeAreaTopScrim backgroundColor="var(--bg)" />
        <p className="font-display text-lg font-bold text-[var(--text)]">
          {SECTION_META.find((s) => s.id === section)?.label ?? "Muse"}
        </p>
        <p className="mt-1 text-sm text-[var(--dim)]">
          {restored ? "Picking up where you left off…" : "Loading your workspace…"}
        </p>
      </div>
    );
  }
  if (!state || !hub) {
    return (
      <div className="min-h-screen bg-[var(--bg)] px-4 py-16 text-center">
        <SafeAreaTopScrim backgroundColor="var(--bg)" />
        <p className="text-base text-[var(--text)]">Couldn't load the hub.</p>
        <p className="mt-1 text-sm text-[var(--dim)]">
          {stateQuery.error instanceof Error ? stateQuery.error.message : "Unknown error"}
        </p>
        <button type="button" className={`${primaryBtn} mt-4`} onClick={refresh}>
          Retry
        </button>
      </div>
    );
  }

  const sectionTitle =
    section === "organise"
      ? folderPath(state.folders, openFolderId)
      : (SECTION_META.find((s) => s.id === section)?.label ?? "Muse");

  // An open chat thread is a fixed-height column: pinned thread top bar,
  // scrolling message list, pinned reply UI. The page itself doesn't
  // scroll, and the section header yields to the thread's own top bar.
  const threadOpen = section === "chat" && chatId !== null && !searchResults;
  const openChatNode =
    chatId !== null ? state.nodes.find((n) => n.id === chatId) : undefined;
  const drawerActive = drawerActiveSection(
    section,
    threadOpen && openChatNode
      ? {
          peer: Boolean(peerOf(openChatNode)),
          channel: isChannelChat(openChatNode),
          main: isMainChat(openChatNode),
        }
      : null,
  );

  return (
    <HubContext.Provider value={hub}>
      <div
        className={`${
          threadOpen ? "h-dvh overflow-hidden" : "min-h-dvh"
        } bg-[var(--bg)] text-[var(--text)]`}
      >
        <SafeAreaTopScrim backgroundColor="var(--bg)" />
        <div
          className={`mx-auto flex ${section === "files" ? "max-w-none" : "max-w-6xl"} ${
            threadOpen ? "h-full" : ""
          }`}
        >
          {/* Main drawer: overlay on phone (like the Threads drawer),
              persistent rail on desktop. Replaces the bottom tab bar. */}
          <div
            className={`${
              drawerOpen
                ? "fixed inset-y-0 left-0 z-40 flex w-[85vw] max-w-xs shadow-2xl"
                : "hidden"
            } lg:sticky lg:top-0 lg:z-auto lg:flex lg:h-dvh lg:w-64 lg:shrink-0 lg:shadow-none`}
          >
            <MainDrawer
              activeSection={drawerActive}
              onClose={() => setDrawerOpen(false)}
            />
          </div>
          {drawerOpen && (
            <button
              type="button"
              aria-label="Dismiss main menu"
              className="fixed inset-0 z-30 bg-black/50 lg:hidden"
              onClick={() => setDrawerOpen(false)}
            />
          )}

          <main
            className={
              threadOpen
                ? // No bottom tab bar any more: safe-area padding only,
                  // so the pinned reply UI sits at the real bottom.
                  "flex min-h-0 min-w-0 flex-1 flex-col px-4 pb-safe pt-safe lg:pb-4"
                : "min-w-0 flex-1 px-4 pb-safe-offset-6 pt-safe lg:pb-10"
            }
          >
            {!threadOpen && (
            <header className="py-3">
              <ReorderableList
                group="items:app-header"
                label="Header components"
                items={["menu", "title", "search"]}
                getId={(id) => id}
                getLabel={(id) => id}
                className="flex items-center gap-2"
                itemClassName={(id) =>
                  id === "search" ? "ml-auto min-w-0 flex-1 sm:max-w-xs" : "shrink-0"
                }
                moveButtons={false}
                renderItem={(id) =>
                  id === "menu" ? (
              <button
                type="button"
                aria-label="Open main menu"
                aria-expanded={drawerOpen}
                aria-controls="muse-main-drawer"
                className="shrink-0 rounded-full border border-[var(--border)] p-2 text-[var(--text)] lg:hidden"
                onClick={() => setDrawerOpen(true)}
              >
                <Menu size={18} />
              </button>
                  ) : id === "title" ? (
              <h1 className="font-display max-w-[38vw] truncate text-xl font-extrabold">
                {searchResults ? "Search" : sectionTitle}
              </h1>
                  ) : (
              <div className="relative w-full min-w-0">
                <Search
                  size={16}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--dim)]"
                />
                <input
                  aria-label="Search everything: spaces, chats, ideas, goals, connectors, library, folders"
                  placeholder="Search everything…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className="w-full rounded-full border border-[var(--border)] bg-[var(--surface)] py-2 pl-9 pr-8 text-base outline-none focus:border-[var(--accent)]"
                />
                {query && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    className="absolute right-1 top-1/2 -translate-y-1/2 rounded-full p-1.5 text-[var(--dim)]"
                    onClick={() => setQuery("")}
                  >
                    <X size={15} />
                  </button>
                )}
              </div>
                  )
                }
              />
            </header>
            )}

            {searchResults ? (
              <ReorderableModules
                group="modules:search"
                label="Search results"
                className="flex flex-col gap-5"
                modules={[
                  searchResults.folders.length > 0 && {
                    id: "folders",
                    label: "Matching folders",
                    node: (
                  <section aria-label="Matching folders">
                    <h2 className="font-display mb-2 text-base font-bold">Folders</h2>
                    <ReorderableList
                      group="items:search-folders"
                      label="Matching folders"
                      items={searchResults.folders}
                      getId={(f) => String(f.id)}
                      getLabel={(f) => folderPath(state.folders, f.id)}
                      className="flex flex-col gap-2"
                      renderItem={(f) => (
                        <button
                          type="button"
                          aria-label={`Open folder ${folderPath(state.folders, f.id)}`}
                          className="flex items-center gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-3 text-left"
                          onClick={() => hub.go("organise", f.id)}
                        >
                          <Folder size={17} style={{ color: f.color || "var(--accent)" }} />
                          <span className="text-sm font-medium">
                            {folderPath(state.folders, f.id)}
                          </span>
                        </button>
                      )}
                    />
                  </section>
                    ),
                  },
                  {
                    id: "items",
                    label: "Matching items",
                    node: (
                <section aria-label="Matching items">
                  <h2 className="font-display mb-2 text-base font-bold">
                    Items ({searchResults.nodes.length})
                  </h2>
                  {searchResults.nodes.length === 0 ? (
                    <p className="text-sm text-[var(--dim)]">Nothing matches “{query}”.</p>
                  ) : (
                    <NodeRows
                      nodes={searchResults.nodes}
                      group="items:search-nodes"
                      label="Matching items"
                    />
                  )}
                </section>
                    ),
                  },
                  searchResults.feed.length > 0 && {
                    id: "feed",
                    label: "Matching feed items",
                    node: (
                  <section aria-label="Matching feed items">
                    <h2 className="font-display mb-2 text-base font-bold">Feed</h2>
                    <ReorderableList
                      group="items:search-feed"
                      label="Matching feed items"
                      items={searchResults.feed}
                      getId={(f) => String(f.id)}
                      getLabel={(f) => f.title}
                      className="flex flex-col gap-2"
                      renderItem={(f) => <FeedRow itemId={f.id} />}
                    />
                  </section>
                    ),
                  },
                ]}
              />
            ) : section === "home" ? (
              <HomeSection />
            ) : section === "main-chat" ? (
              <MainChatSection />
            ) : section === "chat" ? (
              <ChatSection chatId={chatId} />
            ) : section === "side-chats" ? (
              <SideChatsSection />
            ) : section === "network" ? (
              <NetworkSection />
            ) : section === "channels" ? (
              <ChannelsSection />
            ) : section === "spaces" ? (
              <KindSection kind="space" />
            ) : section === "feed" ? (
              <FeedSection />
            ) : section === "ideas" ? (
              <KindSection kind="idea" />
            ) : section === "goals" ? (
              <KindSection kind="goal" />
            ) : section === "connectors" ? (
              <KindSection kind="connector" />
            ) : section === "library" ? (
              <KindSection kind="library" />
            ) : section === "files" ? (
              <FilesSection />
            ) : section === "work" ? (
              <WorkSection />
            ) : section === "settings" ? (
              <SettingsSection />
            ) : (
              <OrganiseSection />
            )}
          </main>
        </div>

        {/* New chat: a + in a speech bubble, floating bottom-right.
            Hidden inside an open thread, where the composer owns the
            bottom of the screen. */}
        {!threadOpen && (
          <FloatingNewChat onTap={() => hub.createIn("chat")} />
        )}

        {toast && (
          <Toast
            key={toast.id}
            msg={toast.msg}
            onGone={() => setToast((cur) => (cur?.id === toast.id ? null : cur))}
          />
        )}

        {detailNode && (
          <NodeSheet
            key={`${detailNode.id}-${detailMode}`}
            node={detailNode}
            mode={detailMode}
            onSwitchMode={setDetailMode}
            onClose={() => setDetailNodeId(null)}
          />
        )}
        {creating && (
          <CreateSheet
            kind={creating.kind}
            folderId={creating.folderId}
            onClose={() => setCreating(null)}
          />
        )}
        {folderSheet && (
          <FolderSheet sheet={folderSheet} onClose={() => setFolderSheet(null)} />
        )}
      </div>
    </HubContext.Provider>
  );
}

// ------------------------------------------------- floating new chat
//
// Tap creates a chat. Long-press and drag repositions it anywhere on
// screen; the spot persists per device. A plain tap never moves it, and
// a drag never creates a chat.

const FAB_POS_KEY = "muse-hub-fab-pos-v1";

function FloatingNewChat({ onTap }: { onTap: () => void }) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(() => {
    try {
      const raw = localStorage.getItem(FAB_POS_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { x?: unknown; y?: unknown };
      return typeof parsed.x === "number" && typeof parsed.y === "number"
        ? { x: parsed.x, y: parsed.y }
        : null;
    } catch {
      return null;
    }
  });
  const [dragging, setDragging] = useState(false);
  const pressRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    timer: number;
    active: boolean;
    moved: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);

  const clamp = (x: number, y: number) => ({
    x: Math.min(Math.max(8, x), window.innerWidth - 64),
    y: Math.min(Math.max(8, y), window.innerHeight - 64),
  });

  return (
    <button
      type="button"
      aria-label="New chat (long-press and drag to move this button)"
      title="New chat — long-press and drag to move"
      className={`fixed z-20 flex h-14 w-14 touch-none items-center justify-center rounded-full bg-[var(--accent)] text-[var(--on-accent)] shadow-lg ${
        pos ? "" : "bottom-safe-offset-6 right-4 lg:right-6"
      } ${dragging ? "scale-110 ring-4 ring-[var(--accent)]/40" : ""}`}
      style={pos ? { left: pos.x, top: pos.y } : undefined}
      onClick={() => {
        if (suppressClickRef.current) {
          suppressClickRef.current = false;
          return;
        }
        onTap();
      }}
      onPointerDown={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const timer = window.setTimeout(() => {
          if (pressRef.current) {
            pressRef.current.active = true;
            setDragging(true);
            setPos(clamp(rect.left, rect.top));
          }
        }, 380);
        pressRef.current = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          originX: rect.left,
          originY: rect.top,
          timer,
          active: false,
          moved: false,
        };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const press = pressRef.current;
        if (!press || press.pointerId !== e.pointerId) return;
        const dx = e.clientX - press.startX;
        const dy = e.clientY - press.startY;
        if (!press.active) {
          if (Math.hypot(dx, dy) > 12) {
            window.clearTimeout(press.timer);
            pressRef.current = null;
          }
          return;
        }
        press.moved = true;
        setPos(clamp(press.originX + dx, press.originY + dy));
      }}
      onPointerUp={(e) => {
        const press = pressRef.current;
        if (!press || press.pointerId !== e.pointerId) return;
        window.clearTimeout(press.timer);
        if (press.active) {
          suppressClickRef.current = true;
          setDragging(false);
          setPos((current) => {
            if (current) {
              try {
                localStorage.setItem(FAB_POS_KEY, JSON.stringify(current));
              } catch {
                // Per-device nicety only; ignore storage failures.
              }
            }
            return current;
          });
        }
        pressRef.current = null;
      }}
      onPointerCancel={() => {
        if (pressRef.current) window.clearTimeout(pressRef.current.timer);
        pressRef.current = null;
        setDragging(false);
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <span className="relative flex items-center justify-center">
        <MessageCircle size={30} strokeWidth={2} />
        <Plus size={15} strokeWidth={3} className="absolute -translate-y-[2px]" />
      </span>
    </button>
  );
}

// ------------------------------------------------------------- toast
//
// Top-right, slides in, swipes away (either direction), and slides out
// on its own after a few seconds.

function Toast({ msg, onGone }: { msg: string; onGone: () => void }) {
  const [dx, setDx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [exitDir, setExitDir] = useState(0); // 0 = present, ±1 = leaving
  const startXRef = useRef<number | null>(null);
  const goneRef = useRef(false);
  const onGoneRef = useRef(onGone);
  onGoneRef.current = onGone;

  const dismiss = useCallback((dir: number) => {
    if (goneRef.current) return;
    goneRef.current = true;
    setDragging(false);
    setExitDir(dir === 0 ? 1 : dir);
    window.setTimeout(() => onGoneRef.current(), 320);
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => dismiss(1), 4500);
    return () => window.clearTimeout(t);
  }, [dismiss]);

  return (
    <div
      role="status"
      aria-live="polite"
      className="toast-in fixed right-3 z-50 flex w-[min(22rem,calc(100vw-1.5rem))] items-start gap-2 rounded-2xl border border-[var(--border)] bg-[var(--raised)] px-4 py-3 text-sm text-[var(--text)] shadow-lg"
      style={{
        top: "calc(env(safe-area-inset-top, 0px) + 0.75rem)",
        transform:
          exitDir !== 0
            ? `translateX(${exitDir > 0 ? "calc(100% + 1rem)" : "calc(-100% - 1rem)"})`
            : `translateX(${dx}px)`,
        opacity: exitDir !== 0 ? 0 : 1 - Math.min(Math.abs(dx) / 180, 0.6),
        transition: dragging
          ? "none"
          : "transform 0.32s ease, opacity 0.32s ease",
      }}
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest("button")) return;
        startXRef.current = e.clientX;
        setDragging(true);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Capture is best-effort; move/up still fire on the element.
        }
      }}
      onPointerMove={(e) => {
        if (startXRef.current === null) return;
        setDx(e.clientX - startXRef.current);
      }}
      onPointerUp={() => {
        if (startXRef.current === null) return;
        startXRef.current = null;
        setDragging(false);
        if (Math.abs(dx) > 64) dismiss(Math.sign(dx));
        else setDx(0);
      }}
      onPointerCancel={() => {
        startXRef.current = null;
        setDragging(false);
        setDx(0);
      }}
    >
      <p className="min-w-0 flex-1">{msg}</p>
      <button
        type="button"
        aria-label="Dismiss notification"
        className="-mr-1 shrink-0 rounded-full p-1 text-[var(--dim)]"
        onClick={() => dismiss(1)}
      >
        <X size={15} />
      </button>
    </div>
  );
}

// ------------------------------------------------- node ⓘ info / ⚙ edit

function NodeSheet({
  node,
  mode,
  onSwitchMode,
  onClose,
}: {
  node: Node;
  mode: "info" | "edit";
  onSwitchMode: (mode: "info" | "edit") => void;
  onClose: () => void;
}) {
  const hub = useHub();
  const [title, setTitle] = useState(node.title);
  const [body, setBody] = useState(node.body);
  const [status, setStatus] = useState(node.status);
  const [url, setUrl] = useState(node.url);
  const [folderId, setFolderId] = useState<number | null>(node.folderId);
  const [progress, setProgress] = useState(metaNum(node, "progress"));
  const [targetDate, setTargetDate] = useState(metaStr(node, "targetDate"));
  const [icon, setIcon] = useState(metaStr(node, "icon"));
  const [display, setDisplay] = useState(displayMode(node));
  const [size] = useState(tileSize(node));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const [error, setError] = useState("");
  const [milestoneTitle, setMilestoneTitle] = useState("");
  const [playing, setPlaying] = useState(false);
  const [slugCopied, setSlugCopied] = useState(false);
  const spaceSlug = metaStr(node, "slug") || metaStr(node, "spaceSlug");
  const spaceHost = metaStr(node, "host");
  const spaceId = metaStr(node, "spaceId");
  const launch = launchState(node);
  const launchStale =
    node.kind === "space" && metaStr(node, "launchState") === "pending" && launch === "";

  const milestones = hub.state.milestones.filter((m) => m.nodeId === node.id);
  const doneCount = milestones.filter((m) => m.done).length;
  const art = nodeArt(node);
  const branches =
    node.kind === "chat"
      ? hub.state.nodes.filter((n) => n.kind === "chat" && metaNum(n, "branchOf") === node.id)
      : [];
  const parentChat =
    node.kind === "chat" && metaNum(node, "branchOf")
      ? hub.state.nodes.find((n) => n.id === metaNum(node, "branchOf"))
      : undefined;

  const save = useMutation({
    mutationFn: () =>
      api.updateNode({
        id: node.id,
        title: title.trim() || node.title,
        body,
        status,
        url,
        folderId,
        metaJson: JSON.stringify({
          icon,
          display,
          tileW: size.w,
          tileH: size.h,
          ...(node.kind === "goal" ? { progress, targetDate } : {}),
        }),
      }),
    onSuccess: () => {
      hub.notice("Saved.");
      hub.refresh();
      onClose();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Save failed."),
  });
  const toggle = useMutation({
    mutationFn: (patch: { pinned?: boolean; archived?: boolean }) =>
      api.updateNode({ id: node.id, ...patch }),
    onSuccess: (_r, patch) => {
      if (patch.archived !== undefined) {
        hub.notice(
          patch.archived
            ? `Archived ${node.title} — find it under the Archived filter, unarchive any time.`
            : `Unarchived ${node.title}.`,
        );
      }
      hub.refresh();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Update failed."),
  });
  const remove = useMutation({
    mutationFn: () => api.deleteNode({ id: node.id }),
    onSuccess: () => {
      hub.notice(`Deleted ${node.title}.`);
      hub.refresh();
      onClose();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Delete failed."),
  });
  const chatAbout = useMutation({
    mutationFn: (prompt: string) =>
      api.startChatAbout({ nodeId: node.id, prompt }),
    onSuccess: (r) => {
      onClose();
      hub.openChat(r.chatId);
      hub.refresh();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Couldn't start chat."),
  });
  const promote = useMutation({
    mutationFn: () => api.promoteIdea({ id: node.id }),
    onSuccess: () => {
      hub.notice("Promoted to a goal.");
      hub.refresh();
      onClose();
      hub.go("goals");
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Promote failed."),
  });
  const addMilestone = useMutation({
    mutationFn: () => api.addMilestone({ nodeId: node.id, title: milestoneTitle.trim() }),
    onSuccess: () => {
      setMilestoneTitle("");
      hub.refresh();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Couldn't add milestone."),
  });
  const setMilestone = useMutation({
    mutationFn: (args: { id: number; done?: boolean; remove?: boolean }) =>
      api.setMilestone(args),
    onSuccess: hub.refresh,
    onError: (e) => setError(e instanceof Error ? e.message : "Milestone update failed."),
  });
  const branch = useMutation({
    mutationFn: () => api.branchChat({ nodeId: node.id }),
    onSuccess: (r) => {
      hub.notice(`Branched ${node.title}.`);
      hub.refresh();
      onClose();
      hub.openChat(r.chatId);
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Branch failed."),
  });
  const fetchHistory = useMutation({
    mutationFn: () => api.requestHistoryImport({ nodeId: node.id }),
    onSuccess: (r) =>
      hub.notice(
        r.ok
          ? "Fetching chat history — your agent is reading the real thread and importing it here."
          : `Couldn't start history fetch: ${r.error ?? "unknown error"}`,
      ),
    onError: (e) => setError(e instanceof Error ? e.message : "History fetch failed."),
  });
  const unlink = useMutation({
    mutationFn: () => api.unlinkChat({ nodeId: node.id }),
    onSuccess: (r) => {
      setConfirmUnlink(false);
      hub.notice(
        r.ok
          ? r.wasLinked
            ? `Unlinked ${node.title} — local-only again. The real chat still exists in Muse.`
            : `Link cancelled for ${node.title} — it stays local-only.`
          : `Unlink failed: ${r.error ?? "unknown error"}`,
      );
      hub.refresh();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Unlink failed."),
  });
  const upload = useMutation({
    mutationFn: async (args: { slot: "thumb" | "icon"; file: File }) => {
      const { dataBase64, mimeType } = await fileToBase64(args.file);
      return api.uploadNodeImage({ id: node.id, slot: args.slot, dataBase64, mimeType });
    },
    onSuccess: () => {
      hub.notice("Image saved — it overrides the fetched art on this tile.");
      hub.refresh();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Upload failed."),
  });
  const clearImage = useMutation({
    mutationFn: (slot: "thumb" | "icon") => api.clearNodeImage({ id: node.id, slot }),
    onSuccess: hub.refresh,
    onError: (e) => setError(e instanceof Error ? e.message : "Couldn't clear image."),
  });

  const statusOptions = STATUS_OPTIONS[node.kind];
  const archiveButton = (
    <button
      type="button"
      aria-label={node.archived ? `Unarchive ${node.title}` : `Archive ${node.title}`}
      className={`flex w-full items-center justify-center gap-2 rounded-full border px-4 py-2.5 text-sm font-semibold ${
        node.archived
          ? "border-[var(--teal)] text-[var(--teal)]"
          : "border-[var(--border)] text-[var(--text)]"
      }`}
      disabled={toggle.isPending}
      onClick={() => toggle.mutate({ archived: !node.archived })}
    >
      {node.archived ? <ArchiveRestore size={16} /> : <Archive size={16} />}
      {node.archived
        ? `Unarchive ${KIND_META[node.kind].label.toLowerCase()}`
        : `Archive ${KIND_META[node.kind].label.toLowerCase()}`}
    </button>
  );

  const actionButtons = (
    <ReorderableList
      group="items:node-actions"
      label="Item actions"
      items={[
        "play",
        ...(mode === "info" ? ["edit"] : []),
        ...(node.kind !== "chat" ? ["ask"] : []),
        ...(node.kind === "chat" ? ["chat-actions"] : []),
        ...(node.kind === "idea" ? ["promote"] : []),
        "pin",
      ]}
      allItems={["play", "edit", "ask", "chat-actions", "promote", "pin"]}
      getId={(id) => id}
      getLabel={(id) => id}
      className="flex flex-wrap gap-2"
      moveButtons={false}
      renderItem={(id) =>
        id === "play" ? (
      <button
        type="button"
        aria-label={playLabel(node)}
        className={primaryBtn}
        disabled={playing || launch === "pending"}
        onClick={() => {
          setPlaying(true);
          void playNode(hub, node).finally(() => {
            setPlaying(false);
            if (node.kind === "chat" || node.kind === "idea" || node.kind === "goal" || node.kind === "connector") {
              onClose();
            }
          });
        }}
      >
        <span className="flex items-center gap-1.5">
          <Play size={15} fill="currentColor" />
          {node.kind === "space"
            ? launch === "pending"
              ? "Opening…"
              : "Open"
            : node.kind === "chat"
              ? "Open chat"
              : node.kind === "idea"
                ? "Build it"
                : node.kind === "feed_topic"
                  ? "Refresh"
                  : "Play"}
        </span>
      </button>
        ) : id === "edit" ? (
        <button
          type="button"
          aria-label={`Edit ${node.title}`}
          className={ghostBtn}
          onClick={() => onSwitchMode("edit")}
        >
          <span className="flex items-center gap-1.5">
            <Settings size={15} /> Edit
          </span>
        </button>
        ) : id === "ask" ? (
        <button
          type="button"
          aria-label={`Chat with agent about ${node.title}`}
          className={ghostBtn}
          disabled={chatAbout.isPending}
          onClick={() =>
            chatAbout.mutate(
              node.kind === "idea"
                ? "Develop this idea with me — sharpen it, name the next concrete step, and start anything you can start."
                : "",
            )
          }
        >
          <span className="flex items-center gap-1.5">
            <Bot size={15} /> {chatAbout.isPending ? "Starting…" : "Ask agent"}
          </span>
        </button>
        ) : id === "chat-actions" ? (
        <span className="flex flex-wrap gap-2">
          <button
            type="button"
            aria-label={`Branch chat ${node.title}`}
            className={ghostBtn}
            disabled={branch.isPending}
            onClick={() => branch.mutate()}
          >
            <span className="flex items-center gap-1.5">
              <GitBranch size={15} /> Branch
            </span>
          </button>
          <button
            type="button"
            aria-label={`Fetch real chat history for ${node.title}`}
            className={ghostBtn}
            disabled={fetchHistory.isPending}
            onClick={() => fetchHistory.mutate()}
          >
            <span className="flex items-center gap-1.5">
              <History size={15} /> Fetch history
            </span>
          </button>
          {!metaStr(node, "peer") &&
            (node.externalKey?.startsWith("muse-chat:") ? (
              confirmUnlink ? (
                <>
                  <button
                    type="button"
                    aria-label={`Confirm unlink ${node.title} from its real Muse chat`}
                    className="rounded-full px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                    style={{ background: "var(--danger)" }}
                    disabled={unlink.isPending}
                    onClick={() => unlink.mutate()}
                  >
                    {unlink.isPending ? "Unlinking…" : "Confirm unlink"}
                  </button>
                  <button
                    type="button"
                    aria-label="Keep linked"
                    className={ghostBtn}
                    onClick={() => setConfirmUnlink(false)}
                  >
                    Keep linked
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  aria-label={`Unlink ${node.title} from its real Muse chat`}
                  className={ghostBtn}
                  onClick={() => setConfirmUnlink(true)}
                >
                  <span className="flex items-center gap-1.5">
                    <Unlink size={15} /> Unlink
                  </span>
                </button>
              )
            ) : metaStr(node, "linkState") === "pending" ? (
              <button
                type="button"
                aria-label={`Cancel pending link for ${node.title}`}
                className={ghostBtn}
                disabled={unlink.isPending}
                onClick={() => unlink.mutate()}
              >
                <span className="flex items-center gap-1.5">
                  <Unlink size={15} /> {unlink.isPending ? "Cancelling…" : "Cancel link"}
                </span>
              </button>
            ) : (
              <button
                type="button"
                aria-label={`Link ${node.title} to a real Muse chat for two-way sync`}
                className="flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold text-white"
                style={{ background: "var(--teal)" }}
                onClick={() => {
                  try {
                    sessionStorage.setItem(`muse-link-open-${node.id}`, "1");
                  } catch {
                    // Panel still reachable via the Link button in-thread.
                  }
                  onClose();
                  hub.openChat(node.id);
                }}
              >
                <Link2 size={15} /> Link chat
              </button>
            ))}
        </span>
        ) : id === "promote" ? (
        <button
          type="button"
          aria-label={`Promote idea ${node.title} to a goal`}
          className={ghostBtn}
          disabled={promote.isPending}
          onClick={() => promote.mutate()}
        >
          <span className="flex items-center gap-1.5">
            <Target size={15} /> Promote to goal
          </span>
        </button>
        ) : (
      <button
        type="button"
        aria-label={node.pinned ? `Unpin ${node.title}` : `Pin ${node.title}`}
        className={ghostBtn}
        onClick={() => toggle.mutate({ pinned: !node.pinned })}
      >
        <span className="flex items-center gap-1.5">
          <Pin size={15} /> {node.pinned ? "Unpin" : "Pin"}
        </span>
      </button>
        )
      }
    />
  );

  if (mode === "info") {
    return (
      <Sheet title={`${KIND_META[node.kind].label}: ${node.title}`} onClose={onClose}>
        <ReorderableModules
          group="modules:node-info"
          label="Item details"
          className="flex flex-col gap-4"
          modules={[
            {
              id: "art",
              label: "Artwork",
              node: art.thumb ? (
            <div className="relative overflow-hidden rounded-2xl border border-[var(--border)]">
              <img src={art.thumb} alt={`Thumbnail of ${node.title}`} className="aspect-[8/5] w-full object-cover object-top" />
              {art.iconImg && (
                <img
                  src={art.iconImg}
                  alt=""
                  className="absolute bottom-2 left-2 h-12 w-12 rounded-xl object-cover shadow"
                />
              )}
            </div>
          ) : (
            <div className="flex items-center gap-3">
              {art.iconImg ? (
                <img src={art.iconImg} alt="" className="h-16 w-16 rounded-2xl object-cover" />
              ) : (
                <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[var(--raised)]">
                  <NodeGlyph node={node} size={34} />
                </span>
              )}
              <p className="text-sm text-[var(--dim)]">
                {node.kind === "space"
                  ? "No thumbnail for this space — icon only."
                  : "No thumbnail yet — add one in ⚙ Edit."}
              </p>
            </div>
              ),
            },
            {
              id: "chips",
              label: "Item facts",
              node: (
          <div className="flex flex-wrap gap-1.5">
            <Chip color={KIND_META[node.kind].color}>{KIND_META[node.kind].label}</Chip>
            {node.kind === "space" && spaceSlug ? (
              <Chip>slug: {spaceSlug}</Chip>
            ) : (
              node.externalKey && <Chip>{node.externalKey}</Chip>
            )}
            {node.kind === "space" && spaceHost && <Chip>host: {spaceHost}</Chip>}
            {node.kind === "space" && spaceId && (
              <Chip>space id: {spaceId.slice(0, 8)}…</Chip>
            )}
            {node.kind === "space" && metaStr(node, "launchState") && (
              <Chip>
                launch {metaStr(node, "launchState")}
                {metaStr(node, "launchAt")
                  ? ` · ${timeAgo(metaStr(node, "launchAt"))}`
                  : ""}
                {metaStr(node, "launchNote") ? ` · ${metaStr(node, "launchNote")}` : ""}
              </Chip>
            )}
            {node.kind === "chat" && metaStr(node, "peer") && (
              <Chip color="var(--teal)">
                peer · {metaStr(node, "peerLabel") || metaStr(node, "peer")}
              </Chip>
            )}
            {node.kind === "chat" &&
              !metaStr(node, "peer") &&
              node.externalKey?.startsWith("muse-chat:") && (
                <Chip color="var(--teal)">
                  linked · {metaStr(node, "linkedTitle") || node.title} · two-way sync
                </Chip>
              )}
            {node.kind === "chat" &&
              !metaStr(node, "peer") &&
              !node.externalKey?.startsWith("muse-chat:") && (
                <Chip
                  color={
                    metaStr(node, "linkState") === "pending"
                      ? "var(--accent)"
                      : metaStr(node, "linkState") === "failed"
                        ? "var(--danger)"
                        : undefined
                  }
                >
                  {metaStr(node, "linkState") === "pending"
                    ? "linking…"
                    : metaStr(node, "linkState") === "failed"
                      ? "link failed · local-only"
                      : "local-only"}
                </Chip>
              )}
            {node.kind === "chat" && metaNum(node, "queuedCount") > 0 && (
              <Chip>{metaNum(node, "queuedCount")} queued to send</Chip>
            )}
            {node.kind === "chat" && metaStr(node, "lastSyncAt") && (
              <Chip>
                synced {timeAgo(metaStr(node, "lastSyncAt"))}
                {metaStr(node, "lastSyncStatus") &&
                metaStr(node, "lastSyncStatus") !== "ok"
                  ? ` (${metaStr(node, "lastSyncStatus")})`
                  : ""}
              </Chip>
            )}
            {node.status && <Chip>{node.status === "unknown" ? "not checked" : node.status}</Chip>}
            <Chip>{folderPath(hub.state.folders, node.folderId)}</Chip>
            <Chip>tile {size.w}×{size.h} · {display}</Chip>
            {node.archived && <Chip>archived</Chip>}
            {node.pinned && <Chip>pinned</Chip>}
            {node.kind === "connector" && metaStr(node, "statusAsOf") && (
              <Chip>status as of {metaStr(node, "statusAsOf")}</Chip>
            )}
            <Chip>updated {timeAgo(node.updatedAt)}</Chip>
          </div>
              ),
            },
            node.kind === "space" && {
              id: "launch",
              label: "Opening this space",
              node: (
            <div className="flex flex-col gap-2">
              <p className="text-sm leading-relaxed text-[var(--dim)]">
                {launch === "pending"
                  ? `Opening — Muse is surfacing ${node.title} in your main chat. Tap it there when it appears; this tile flips to “surfaced”.`
                  : launch === "surfaced"
                    ? `Surfaced in your main chat${metaStr(node, "launchNote") ? ` — ${metaStr(node, "launchNote")}` : ""}. Open again any time.`
                    : launch === "failed"
                      ? `Last open failed${metaStr(node, "launchNote") ? `: ${metaStr(node, "launchNote")}` : ""}. Open retries.`
                      : launchStale
                        ? "A previous open never reported back (stale pending). Open retries."
                        : /^https?:\/\//i.test(node.url)
                          ? "Open follows this space's real link."
                          : "There's no verified in-page link from one Space to another, so Open asks Muse to surface this space in your main chat — pending → surfaced shows here and on the tile. No guessed URLs."}
              </p>
              {spaceSlug && (
                <div>
                  <button
                    type="button"
                    aria-label={`Copy slug ${spaceSlug}`}
                    className={ghostBtn}
                    onClick={() => {
                      void navigator.clipboard
                        ?.writeText(spaceSlug)
                        .then(() => {
                          setSlugCopied(true);
                          setTimeout(() => setSlugCopied(false), 2000);
                        })
                        .catch(() => hub.notice(`Slug: ${spaceSlug}`));
                    }}
                  >
                    <span className="flex items-center gap-1.5">
                      <Copy size={13} /> {slugCopied ? "Copied" : `Copy slug (${spaceSlug})`}
                    </span>
                  </button>
                </div>
              )}
            </div>
              ),
            },
            node.body && {
              id: "body",
              label: "Notes",
              node: (
            <p className="whitespace-pre-wrap text-sm leading-relaxed text-[var(--text)]">
              {node.body}
            </p>
              ),
            },
            node.url && {
              id: "url",
              label: "Link",
              node: (
            <a
              href={node.url}
              target="_blank"
              rel="noreferrer"
              aria-label={`Open link for ${node.title}`}
              className="inline-flex items-center gap-1 break-all text-sm font-medium text-[var(--accent)]"
            >
              {node.url} <ExternalLink size={13} />
            </a>
              ),
            },
            node.kind === "goal" && {
              id: "goal",
              label: "Goal progress",
              node: (
            <div>
              <p className={labelCls}>
                Progress — {progress}%
                {targetDate ? ` · target ${targetDate}` : ""}
                {milestones.length > 0 ? ` · ${doneCount}/${milestones.length} milestones` : ""}
              </p>
              <div className="h-2 overflow-hidden rounded-full bg-[var(--border)]">
                <div
                  className="h-full rounded-full"
                  style={{ width: `${Math.min(100, Math.max(0, progress))}%`, background: "#4ade80" }}
                />
              </div>
              {milestones.length > 0 && (
                <div className="mt-2">
                  <ReorderableList
                    group={`items:milestones-${node.id}`}
                    label="Milestones"
                    items={milestones}
                    getId={(m) => String(m.id)}
                    getLabel={(m) => m.title}
                    className="flex flex-col gap-1"
                    moveButtons={false}
                    renderItem={(m) => (
                      <p className={`text-sm ${m.done ? "text-[var(--dim)] line-through" : "text-[var(--text)]"}`}>
                        {m.done ? "✓" : "○"} {m.title}
                      </p>
                    )}
                  />
                </div>
              )}
            </div>
              ),
            },
            node.kind === "chat" && {
              id: "chat",
              label: "Chat link state",
              node: (
            <div className="flex flex-col gap-1 text-sm text-[var(--dim)]">
              {parentChat && (
                <p>
                  Branched from{" "}
                  <button
                    type="button"
                    aria-label={`Open parent chat ${parentChat.title}`}
                    className="font-medium text-[var(--accent)]"
                    onClick={() => {
                      onClose();
                      hub.openChat(parentChat.id);
                    }}
                  >
                    {parentChat.title}
                  </button>
                </p>
              )}
              {branches.length > 0 && (
                <div>
                  <p>
                    {branches.length} branch{branches.length === 1 ? "" : "es"}:
                  </p>
                  <ReorderableList
                    group={`items:branches-${node.id}`}
                    label="Branches"
                    items={branches}
                    getId={(b) => String(b.id)}
                    getLabel={(b) => b.title}
                    className="flex flex-wrap gap-1.5"
                    moveButtons={false}
                    renderItem={(b) => (
                      <button
                        type="button"
                        aria-label={`Open branch ${b.title}`}
                        className="rounded-full border border-[var(--border)] px-2.5 py-1 font-medium text-[var(--accent)]"
                        onClick={() => {
                          onClose();
                          hub.openChat(b.id);
                        }}
                      >
                        {b.title}
                      </button>
                    )}
                  />
                </div>
              )}
              {metaStr(node, "historyImportedAt") ? (
                <p>
                  Real history imported {timeAgo(metaStr(node, "historyImportedAt"))}
                  {metaNum(node, "historyCount")
                    ? ` · ${metaNum(node, "historyCount")} messages`
                    : ""}
                  .
                </p>
              ) : metaStr(node, "peer") ? (
                <p>
                  Peer thread — Sync now in the thread delivers queued messages
                  and checks for replies.
                </p>
              ) : node.externalKey?.startsWith("muse-chat:") ? (
                <p>
                  Linked to the real Muse chat “
                  {metaStr(node, "linkedTitle") || node.title}” — Sync now in
                  the thread imports new messages and delivers anything queued;
                  Unlink returns it to local-only.
                </p>
              ) : metaStr(node, "linkState") === "pending" ? (
                <p>
                  Linking… your agent is creating/finding the real chat; this
                  stays local-only until it reports back.
                </p>
              ) : (
                <p>
                  Local-only — no real Muse chat behind this thread yet, so
                  there's no two-way sync. Link it (new real side chat, or an
                  existing one) so your agent delivers messages there two-way.
                  {metaStr(node, "linkState") === "failed" &&
                  metaStr(node, "linkNote")
                    ? ` Last link failed: ${metaStr(node, "linkNote")}`
                    : ""}
                </p>
              )}
            </div>
              ),
            },
            error && {
              id: "error",
              label: "Error",
              node: (
            <p role="alert" className="text-sm" style={{ color: "var(--danger)" }}>
              {error}
            </p>
              ),
            },
            { id: "actions", label: "Actions", node: actionButtons },
            { id: "archive", label: "Archive", node: archiveButton },
          ]}
        />
      </Sheet>
    );
  }

  // ⚙ edit mode
  return (
    <Sheet title={`Edit ${KIND_META[node.kind].label.toLowerCase()}: ${node.title}`} onClose={onClose}>
      <ReorderableModules
        group="modules:node-edit"
        label="Edit item"
        className="flex flex-col gap-4"
        modules={[
          {
            id: "save",
            label: "Save",
            node: (
        <div className="flex gap-2">
          <button
            type="button"
            aria-label={`Save ${node.title}`}
            className={`${primaryBtn} flex-1`}
            disabled={save.isPending}
            onClick={() => save.mutate()}
          >
            {save.isPending ? "Saving…" : "Save changes"}
          </button>
          <span className="flex-1">{archiveButton}</span>
        </div>
            ),
          },
          {
            id: "title",
            label: "Title",
            node: (
        <div>
          <label htmlFor="node-title" className={labelCls}>Title</label>
          <input
            {...FIELDS.updateNode.title}
            id="node-title"
            aria-label="Title"
            className={inputCls}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>
            ),
          },
          {
            id: "body",
            label: "Notes",
            node: (
        <div>
          <label htmlFor="node-body" className={labelCls}>
            {node.kind === "feed_topic" ? "Search query" : "Notes"}
          </label>
          <textarea
            {...FIELDS.updateNode.body}
            id="node-body"
            aria-label={node.kind === "feed_topic" ? "Search query" : "Notes"}
            className={inputCls}
            rows={4}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder={
              node.kind === "space" && node.externalKey === "court"
                ? "Court detail stays in Court."
                : ""
            }
          />
        </div>
            ),
          },
          (node.kind === "library" || node.kind === "space") && {
            id: "url",
            label: "Link",
            node: (
          <div>
            <label htmlFor="node-url" className={labelCls}>Link</label>
            <input
              {...FIELDS.updateNode.url}
              id="node-url"
              aria-label="Link URL"
              className={inputCls}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://…"
              inputMode="url"
            />
          </div>
            ),
          },
          statusOptions && {
            id: "status",
            label: "Status",
            node: (
          <div>
            <label htmlFor="node-status" className={labelCls}>Status</label>
            <select
              id="node-status"
              aria-label="Status"
              className={inputCls}
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              {statusOptions.map((s) => (
                <option key={s} value={s}>
                  {s === "unknown" ? "not checked" : s}
                </option>
              ))}
            </select>
          </div>
            ),
          },
          node.kind === "goal" && {
            id: "goal-progress",
            label: "Goal progress",
            node: (
            <div>
              <label htmlFor="goal-progress" className={labelCls}>
                Progress — {progress}%
                {milestones.length > 0 && ` · ${doneCount}/${milestones.length} milestones`}
              </label>
              <input
                id="goal-progress"
                aria-label="Goal progress percent"
                type="range"
                min={0}
                max={100}
                step={5}
                value={progress}
                onChange={(e) => setProgress(Number(e.target.value))}
                className="w-full"
              />
            </div>
            ),
          },
          node.kind === "goal" && {
            id: "goal-target",
            label: "Target date",
            node: (
            <div>
              <label htmlFor="goal-target" className={labelCls}>Target date</label>
              <input
                id="goal-target"
                aria-label="Target date"
                type="date"
                className={inputCls}
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)}
              />
            </div>
            ),
          },
          node.kind === "goal" && {
            id: "milestones",
            label: "Milestones",
            node: (
            <div>
              <p className={labelCls}>Milestones</p>
              <ReorderableList
                group={`items:milestones-${node.id}`}
                label="Milestones"
                items={milestones}
                getId={(m) => String(m.id)}
                getLabel={(m) => m.title}
                className="flex flex-col gap-1.5"
                moveButtons={false}
                renderItem={(m) => (
                  <div className="flex items-center gap-2">
                    <label className="flex flex-1 cursor-pointer items-center gap-2 rounded-lg border border-[var(--border)] px-3 py-2">
                      <input
                        type="checkbox"
                        aria-label={`Milestone ${m.title}`}
                        checked={m.done}
                        onChange={(e) => setMilestone.mutate({ id: m.id, done: e.target.checked })}
                        className="h-5 w-5"
                      />
                      <span className={`text-sm ${m.done ? "text-[var(--dim)] line-through" : ""}`}>
                        {m.title}
                      </span>
                    </label>
                    <button
                      type="button"
                      aria-label={`Delete milestone ${m.title}`}
                      className="rounded-full p-2 text-[var(--dim)]"
                      onClick={() => setMilestone.mutate({ id: m.id, remove: true })}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                )}
              />
              <form
                className="mt-2 flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!milestoneTitle.trim()) {
                    setError("Write the milestone first.");
                    return;
                  }
                  addMilestone.mutate();
                }}
              >
                <input
                  {...FIELDS.addMilestone.title}
                  aria-label="New milestone"
                  placeholder="New milestone…"
                  value={milestoneTitle}
                  onChange={(e) => setMilestoneTitle(e.target.value)}
                  className={`${inputCls} flex-1`}
                />
                <button type="submit" aria-label="Add milestone" className={ghostBtn}>
                  Add
                </button>
              </form>
            </div>
            ),
          },
          {
            id: "icon",
            label: "Icon",
            node: (
        <div>
          <p className={labelCls}>Icon</p>
          <div role="group" aria-label="Choose an icon">
            <ReorderableList
              group="items:icon-choices"
              label="Icon choices"
              items={["default", ...Object.keys(ICON_CHOICES)]}
              getId={(name) => name}
              getLabel={(name) => name}
              className="flex flex-wrap gap-1.5"
              moveButtons={false}
              renderItem={(name) =>
                name === "default" ? (
            <button
              type="button"
              aria-label="Default icon (space icon or kind glyph)"
              aria-pressed={icon === ""}
              className={`flex h-10 w-10 items-center justify-center overflow-hidden rounded-xl border-2 ${
                icon === "" ? "border-[var(--accent)]" : "border-[var(--border)]"
              }`}
              onClick={() => setIcon("")}
            >
              {art.iconImg ? (
                <img src={art.iconImg} alt="" className="h-full w-full object-cover" />
              ) : (
                <NodeGlyph node={{ ...node, meta: "{}" }} size={20} />
              )}
            </button>
                ) : (
                  (() => {
                    const Icon = ICON_CHOICES[name as keyof typeof ICON_CHOICES];
                    return (
              <button
                type="button"
                aria-label={`Icon ${name}`}
                aria-pressed={icon === name}
                className={`flex h-10 w-10 items-center justify-center rounded-xl border-2 ${
                  icon === name ? "border-[var(--accent)]" : "border-[var(--border)]"
                }`}
                onClick={() => setIcon(name)}
              >
                {Icon && (
                  <Icon size={20} style={{ color: KIND_META[node.kind].color }} />
                )}
              </button>
                    );
                  })()
                )
              }
            />
          </div>
          <p className="mt-1 text-xs text-[var(--dim)]">
            First tile is the fetched/default icon. Picking a glyph replaces it;
            uploading an icon image below overrides both.
          </p>
        </div>
            ),
          },
          {
            id: "display",
            label: "Tile shows",
            node: (
        <div>
          <p className={labelCls}>Tile shows</p>
          <div role="group" aria-label="Tile display mode">
            <ReorderableList
              group="items:display-modes"
              label="Tile display modes"
              items={
                [
                  ["auto", "Auto by size"],
                  ["icon", "Icon only"],
                  ["thumb", "Thumbnail only"],
                  ["both", "Both"],
                ] as const
              }
              getId={([value]) => value}
              getLabel={([, label]) => label}
              className="flex flex-wrap gap-1.5"
              moveButtons={false}
              renderItem={([value, label]) => (
              <button
                type="button"
                aria-label={`Display ${label}`}
                aria-pressed={display === value}
                className={`rounded-full px-3 py-1.5 text-xs font-medium ${
                  display === value
                    ? "bg-[var(--accent)] text-[var(--on-accent)]"
                    : "border border-[var(--border)] text-[var(--dim)]"
                }`}
                onClick={() => setDisplay(value)}
              >
                {label}
              </button>
              )}
            />
          </div>
          <p className="mt-1 text-xs text-[var(--dim)]">
            Auto: 1×1 tiles show the icon; bigger tiles show the thumbnail with
            the icon as a badge.
          </p>
        </div>
            ),
          },
          {
            id: "size",
            label: "Tile size",
            node: (
        <div>
          <p className={labelCls}>Tile size — {size.w} wide × {size.h} tall</p>
          <p className="mt-1 text-xs text-[var(--dim)]">
            To resize, long-press the tile in its grid, then grab the resize
            handle at its bottom-right corner and drag.
          </p>
        </div>
            ),
          },
          {
            id: "images",
            label: "Thumbnail and icon images",
            node: (
        <div>
          <p className={labelCls}>Thumbnail & icon images</p>
          <div className="flex flex-wrap items-center gap-2">
            {art.thumb && (
              <img src={art.thumb} alt="" className="h-12 w-[4.8rem] rounded-lg object-cover" />
            )}
            {art.iconImg && (
              <img src={art.iconImg} alt="" className="h-12 w-12 rounded-lg object-cover" />
            )}
            <label className={`${ghostBtn} flex cursor-pointer items-center gap-1.5`}>
              <Upload size={14} /> Thumbnail
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                aria-label="Upload thumbnail image"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) upload.mutate({ slot: "thumb", file });
                  e.target.value = "";
                }}
              />
            </label>
            <label className={`${ghostBtn} flex cursor-pointer items-center gap-1.5`}>
              <Upload size={14} /> Icon
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                aria-label="Upload icon image"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) upload.mutate({ slot: "icon", file });
                  e.target.value = "";
                }}
              />
            </label>
            {node.thumbUrl && (
              <button type="button" aria-label="Remove uploaded thumbnail" className={ghostBtn} onClick={() => clearImage.mutate("thumb")}>
                Remove thumbnail
              </button>
            )}
            {node.iconUrl && (
              <button type="button" aria-label="Remove uploaded icon" className={ghostBtn} onClick={() => clearImage.mutate("icon")}>
                Remove icon
              </button>
            )}
          </div>
        </div>
            ),
          },
          {
            id: "folder",
            label: "Folder",
            node: (
        <div>
          <p className={labelCls}>Folder</p>
          <FolderPicker label={`Folder for ${node.title}`} value={folderId} onChange={setFolderId} />
        </div>
            ),
          },
          error && {
            id: "error",
            label: "Error",
            node: (
          <p role="alert" className="text-sm" style={{ color: "var(--danger)" }}>
            {error}
          </p>
            ),
          },
          { id: "actions", label: "Actions", node: actionButtons },
          {
            id: "details-delete",
            label: "Details and delete",
            node: (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            aria-label={`View details for ${node.title}`}
            className={ghostBtn}
            onClick={() => onSwitchMode("info")}
          >
            ⓘ Details
          </button>
          {confirmDelete ? (
            <button
              type="button"
              aria-label={`Confirm delete ${node.title}`}
              className="rounded-full px-4 py-2 text-sm font-semibold text-white"
              style={{ background: "var(--danger)" }}
              disabled={remove.isPending}
              onClick={() => remove.mutate()}
            >
              Confirm delete
            </button>
          ) : (
            <button
              type="button"
              aria-label={`Delete ${node.title}`}
              className={ghostBtn}
              onClick={() => setConfirmDelete(true)}
            >
              <span className="flex items-center gap-1.5">
                <Trash2 size={15} /> Delete
              </span>
            </button>
          )}
        </div>
            ),
          },
        ]}
      />
    </Sheet>
  );
}

// --------------------------------------------------------------- create

function CreateSheet({
  kind,
  folderId: initialFolderId,
  onClose,
}: {
  kind: Kind;
  folderId: number | null;
  onClose: () => void;
}) {
  const hub = useHub();
  const [title, setTitle] = useState(kind === "chat" ? "New chat" : "");
  const [body, setBody] = useState("");
  const [url, setUrl] = useState("");
  const [folderId, setFolderId] = useState<number | null>(initialFolderId);
  const [error, setError] = useState("");

  const create = useMutation({
    mutationFn: () =>
      api.createNode({
        kind,
        title: title.trim(),
        body,
        status: DEFAULT_STATUS[kind] ?? "",
        url,
        folderId,
        metaJson: JSON.stringify(kind === "goal" ? { progress: 0 } : {}),
      }),
    onSuccess: (r) => {
      hub.refresh();
      onClose();
      if (kind === "chat") hub.openChat(r.id);
      else hub.notice(`${KIND_META[kind].label} added: ${title.trim()}`);
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Create failed."),
  });

  return (
    <Sheet title={`New ${KIND_META[kind].label.toLowerCase()}`} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim()) {
            setError("Give it a title first.");
            return;
          }
          create.mutate();
        }}
      >
        <ReorderableModules
          group="modules:create-sheet"
          label="Create item"
          className="flex flex-col gap-4"
          modules={[
            {
              id: "title",
              label: "Title",
              node: (
        <div>
          <label htmlFor="create-title" className={labelCls}>Title</label>
          <input
            {...FIELDS.createNode.title}
            id="create-title"
            aria-label="Title"
            className={inputCls}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={
              kind === "feed_topic"
                ? "e.g. Artificial life research"
                : kind === "idea"
                  ? "The spark, in a line"
                  : kind === "goal"
                    ? "What done looks like"
                    : "Title"
            }
            autoFocus
          />
        </div>
              ),
            },
            {
              id: "body",
              label: "Notes",
              node: (
        <div>
          <label htmlFor="create-body" className={labelCls}>
            {kind === "feed_topic" ? "Search query (defaults to title)" : "Notes"}
          </label>
          <textarea
            {...FIELDS.createNode.body}
            id="create-body"
            aria-label={kind === "feed_topic" ? "Search query" : "Notes"}
            className={inputCls}
            rows={3}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
        </div>
              ),
            },
            kind === "library" && {
              id: "url",
              label: "Link",
              node: (
          <div>
            <label htmlFor="create-url" className={labelCls}>Link</label>
            <input
              {...FIELDS.createNode.url}
              id="create-url"
              aria-label="Link URL"
              className={inputCls}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://…"
              inputMode="url"
            />
          </div>
              ),
            },
            {
              id: "folder",
              label: "Folder",
              node: (
        <div>
          <p className={labelCls}>Folder</p>
          <FolderPicker label="Folder for new item" value={folderId} onChange={setFolderId} />
        </div>
              ),
            },
            error && {
              id: "error",
              label: "Error",
              node: (
          <p role="alert" className="text-sm" style={{ color: "var(--danger)" }}>
            {error}
          </p>
              ),
            },
            {
              id: "submit",
              label: "Create",
              node: (
        <button
          type="submit"
          aria-label={`Create ${KIND_META[kind].label}`}
          className={primaryBtn}
          disabled={create.isPending}
        >
          {create.isPending ? "Creating…" : kind === "chat" ? "Start chat" : "Create"}
        </button>
              ),
            },
          ]}
        />
      </form>
    </Sheet>
  );
}

// --------------------------------------------------------------- folders

function FolderSheet({
  sheet,
  onClose,
}: {
  sheet:
    | { mode: "create"; parentId: number | null }
    | { mode: "edit"; folder: FolderT };
  onClose: () => void;
}) {
  const hub = useHub();
  const editing = sheet.mode === "edit" ? sheet.folder : null;
  const [name, setName] = useState(editing?.name ?? "");
  const [parentId, setParentId] = useState<number | null>(
    editing ? editing.parentId : sheet.mode === "create" ? sheet.parentId : null,
  );
  const [color, setColor] = useState(editing?.color ?? "");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState("");

  const save = useMutation({
    mutationFn: async () =>
      editing
        ? await api.updateFolder({ id: editing.id, name: name.trim(), color, parentId })
        : await api.createFolder({ name: name.trim(), parentId, color }),
    onSuccess: () => {
      hub.notice(editing ? "Folder saved." : `Folder created: ${name.trim()}`);
      hub.refresh();
      onClose();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Folder save failed."),
  });
  const remove = useMutation({
    mutationFn: () => api.deleteFolder({ id: editing?.id ?? 0 }),
    onSuccess: () => {
      hub.notice("Folder deleted — its contents moved up a level, nothing was deleted.");
      hub.refresh();
      onClose();
      hub.go("organise", parentId);
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Delete failed."),
  });

  return (
    <Sheet title={editing ? `Folder: ${editing.name}` : "New folder"} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) {
            setError("Name the folder first.");
            return;
          }
          save.mutate();
        }}
      >
        <ReorderableModules
          group="modules:folder-sheet"
          label="Folder"
          className="flex flex-col gap-4"
          modules={[
            {
              id: "name",
              label: "Name",
              node: (
        <div>
          <label htmlFor="folder-name" className={labelCls}>Name</label>
          <input
            {...FIELDS.createFolder.name}
            id="folder-name"
            aria-label="Folder name"
            className={inputCls}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Simulations"
            autoFocus
          />
        </div>
              ),
            },
            {
              id: "parent",
              label: "Inside",
              node: (
        <div>
          <p className={labelCls}>Inside</p>
          <FolderPicker
            label="Parent folder"
            value={parentId}
            onChange={setParentId}
            excludeId={editing?.id}
          />
        </div>
              ),
            },
            {
              id: "colour",
              label: "Colour",
              node: (
        <div>
          <p className={labelCls}>Colour</p>
          <div role="group" aria-label="Folder colour">
            <ReorderableList
              group="items:folder-colours"
              label="Folder colours"
              items={FOLDER_COLORS}
              getId={(c) => c || "default"}
              getLabel={(c) => c || "default colour"}
              className="flex gap-2"
              moveButtons={false}
              renderItem={(c) => (
              <button
                type="button"
                aria-label={c ? `Colour ${c}` : "Default colour"}
                aria-pressed={color === c}
                className="h-9 w-9 rounded-full border-2"
                style={{
                  background: c || "var(--accent)",
                  borderColor: color === c ? "var(--text)" : "transparent",
                }}
                onClick={() => setColor(c)}
              />
              )}
            />
          </div>
        </div>
              ),
            },
            error && {
              id: "error",
              label: "Error",
              node: (
          <p role="alert" className="text-sm" style={{ color: "var(--danger)" }}>
            {error}
          </p>
              ),
            },
            {
              id: "actions",
              label: "Folder actions",
              node: (
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            aria-label={editing ? "Save folder" : "Create folder"}
            className={primaryBtn}
            disabled={save.isPending}
          >
            {save.isPending ? "Saving…" : editing ? "Save folder" : "Create folder"}
          </button>
          {editing &&
            (confirmDelete ? (
              <button
                type="button"
                aria-label={`Confirm delete folder ${editing.name}`}
                className="rounded-full px-4 py-2 text-sm font-semibold text-white"
                style={{ background: "var(--danger)" }}
                disabled={remove.isPending}
                onClick={() => remove.mutate()}
              >
                Confirm — contents move up
              </button>
            ) : (
              <button
                type="button"
                aria-label={`Delete folder ${editing.name}`}
                className={ghostBtn}
                onClick={() => setConfirmDelete(true)}
              >
                Delete folder
              </button>
            ))}
        </div>
              ),
            },
          ]}
        />
      </form>
    </Sheet>
  );
}
