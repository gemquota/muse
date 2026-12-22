// Files tab (idea 226 phase 2, read-only v1).
//
// Layout per Dayne's revision: folder tree in a LEFT SIDE DRAWER with a
// hide/show toggle — never full width. The list/icon view takes the full
// remaining width, basically full screen when the drawer is hidden.
// Mobile: drawer slides over content with a backdrop. Desktop: drawer
// sits beside the main pane. List/icon toggle lives in the main pane's
// top bar. Drawer open/closed + view mode persist per device.
//
// Data is an agent-pushed snapshot (the Space runtime can't see the VM
// disk): as-of time and count provenance stay visible, Refresh re-runs
// the agent scan, and the last good snapshot stays up while it runs.
// No edits/deletes in v1; file content loads only on explicit preview.

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronRight,
  Copy,
  CornerLeftUp,
  File,
  FileCode2,
  FileImage,
  FileText,
  Folder,
  FolderOpen,
  LayoutGrid,
  Link2,
  List,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { api, type ApiResponse } from "./api";
import { Markdown } from "./markdown";
import { Chip, Sheet, ghostBtn, primaryBtn, timeAgo, useHub } from "./shared";
import { ReorderableList, ReorderableModules } from "./layout";

/** Stable short group suffix for a folder path (layout groups cap at
 *  160 chars; file paths can run longer). */
function pathGroup(prefix: string, path: string): string {
  let hash = 5381;
  for (let i = 0; i < path.length; i++) {
    hash = ((hash << 5) + hash + path.charCodeAt(i)) >>> 0;
  }
  return `${prefix}-${hash.toString(36)}`;
}

type FilesData = ApiResponse<typeof api, "getFiles">;
type Entry = FilesData["entries"][number];
type ViewMode = "list" | "icon";

const DRAWER_KEY = "muse-files-drawer-v1";
const VIEW_KEY = "muse-files-view-v1";
const HIDDEN_KEY = "muse-files-hidden-v1";
const RENDER_CAP = 400;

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
    // Per-device prefs just won't persist.
  }
}

function formatSize(size: number | null): string {
  if (size === null) return "—";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(size < 10240 ? 1 : 0)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-AU", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function isHidden(entry: Entry): boolean {
  return entry.path.split("/").some((seg) => seg.startsWith("."));
}

function entryIcon(entry: Entry, size: number) {
  if (entry.type === "dir") return <Folder size={size} style={{ color: "var(--accent)" }} aria-hidden />;
  if (entry.type === "symlink") return <Link2 size={size} className="text-[var(--dim)]" aria-hidden />;
  const ext = entry.name.split(".").pop()?.toLowerCase() ?? "";
  if (["png", "jpg", "jpeg", "gif", "webp", "svg", "ico"].includes(ext))
    return <FileImage size={size} className="text-[var(--dim)]" aria-hidden />;
  if (["ts", "tsx", "js", "jsx", "py", "sh", "css", "html", "json", "sql", "rs", "go"].includes(ext))
    return <FileCode2 size={size} className="text-[var(--dim)]" aria-hidden />;
  if (["md", "txt", "log", "csv"].includes(ext))
    return <FileText size={size} className="text-[var(--dim)]" aria-hidden />;
  return <File size={size} className="text-[var(--dim)]" aria-hidden />;
}

export function FilesSection() {
  const hub = useHub();
  const queryClient = useQueryClient();
  const [drawerOpen, setDrawerOpen] = useState<boolean>(() => {
    const saved = storageGet(DRAWER_KEY);
    if (saved !== null) return saved === "1";
    // Default: open on desktop, closed (overlay) on phone.
    return typeof window !== "undefined" && window.innerWidth >= 1024;
  });
  const [view, setView] = useState<ViewMode>(() =>
    storageGet(VIEW_KEY) === "icon" ? "icon" : "list",
  );
  const [showHidden, setShowHidden] = useState<boolean>(
    () => storageGet(HIDDEN_KEY) === "1",
  );
  const [cwd, setCwd] = useState<string>("");
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set(["workspace", "memory"]),
  );
  const [search, setSearch] = useState("");
  const [previewPath, setPreviewPath] = useState<string | null>(null);

  const filesQuery = useQuery({
    queryKey: ["files"],
    queryFn: () => api.getFiles({}),
    refetchInterval: (query) => {
      const pending = query.state.data?.refreshPendingAt;
      if (!pending) return false;
      // Poll while a scan is plausibly running; stop after 15 minutes
      // so a lost scan doesn't spin forever (as-of line shows staleness).
      return Date.now() - new Date(pending).getTime() < 15 * 60 * 1000 ? 8000 : false;
    },
  });
  const data = filesQuery.data;

  const refresh = useMutation({
    mutationFn: () => api.requestFilesRefresh({}),
    onSuccess: (r) => {
      hub.notice(
        r.ok
          ? "Re-scanning ~/workspace + ~/memory — the current snapshot stays up until the new one lands."
          : `Couldn't start the scan: ${r.error ?? "unknown error"}`,
      );
      void queryClient.invalidateQueries({ queryKey: ["files"] });
    },
    onError: (e) => hub.notice(e instanceof Error ? e.message : "Refresh failed."),
  });

  const setDrawer = (open: boolean) => {
    setDrawerOpen(open);
    storageSet(DRAWER_KEY, open ? "1" : "0");
  };
  const setViewMode = (v: ViewMode) => {
    setView(v);
    storageSet(VIEW_KEY, v);
  };

  // Escape closes the mobile overlay drawer.
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && window.innerWidth < 1024) setDrawer(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawerOpen]);

  const entries = useMemo(() => data?.entries ?? [], [data]);
  const byParent = useMemo(() => {
    const map = new Map<string, Entry[]>();
    for (const e of entries) {
      const list = map.get(e.parent) ?? [];
      list.push(e);
      map.set(e.parent, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) =>
        a.type === b.type
          ? a.name.localeCompare(b.name)
          : a.type === "dir"
            ? -1
            : b.type === "dir"
              ? 1
              : a.name.localeCompare(b.name),
      );
    }
    return map;
  }, [entries]);
  const byPath = useMemo(() => new Map(entries.map((e) => [e.path, e])), [entries]);
  const maxDepth = useMemo(
    () => entries.reduce((m, e) => Math.max(m, e.path.split("/").length - 1), 0),
    [entries],
  );
  const hiddenCount = useMemo(() => entries.filter(isHidden).length, [entries]);

  const visible = (list: Entry[]) =>
    showHidden ? list : list.filter((e) => !isHidden(e));

  const searching = search.trim().length >= 2;
  const searchResults = useMemo(() => {
    if (!searching) return [];
    const q = search.trim().toLowerCase();
    return visible(entries.filter((e) => e.path.toLowerCase().includes(q)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, search, searching, showHidden]);

  const currentList = searching ? searchResults : visible(byParent.get(cwd) ?? []);
  const shownList = currentList.slice(0, RENDER_CAP);
  const crumbs = cwd ? cwd.split("/") : [];

  const openDir = (path: string, fromDrawer = false) => {
    setCwd(path);
    setSearch("");
    setExpanded((prev) => {
      const next = new Set(prev);
      const parts = path.split("/");
      for (let i = 1; i <= parts.length; i++) next.add(parts.slice(0, i).join("/"));
      return next;
    });
    if (fromDrawer && window.innerWidth < 1024) setDrawer(false);
  };

  const toggleExpand = (path: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  const renderTree = (parent: string, depth: number): React.ReactNode => {
    const dirs = visible(byParent.get(parent) ?? []).filter(
      (e) => e.type === "dir",
    );
    if (dirs.length === 0) return null;
    return (
      <ReorderableList
        group={pathGroup("items:files-tree", parent)}
        label={`Folders in ~/${parent}`}
        items={dirs}
        getId={(dir) => dir.path}
        getLabel={(dir) => dir.name}
        className="flex flex-col"
        moveButtons={false}
        renderItem={(dir) => {
          const hasKids = (byParent.get(dir.path) ?? []).some(
            (e) => e.type === "dir",
          );
          const isOpen = expanded.has(dir.path);
          return (
            <div>
              <div
                className="flex items-center gap-0.5"
                style={{ paddingLeft: `${depth * 14}px` }}
              >
                <button
                  type="button"
                  data-reorder-ignore
                  aria-label={isOpen ? `Collapse folder ${dir.path}` : `Expand folder ${dir.path}`}
                  aria-expanded={isOpen}
                  className="flex h-8 w-6 shrink-0 items-center justify-center text-[var(--dim)]"
                  onClick={() => toggleExpand(dir.path)}
                >
                  {hasKids && (
                    <ChevronRight
                      size={14}
                      style={{ transform: isOpen ? "rotate(90deg)" : undefined }}
                      aria-hidden
                    />
                  )}
                </button>
                <button
                  type="button"
                  aria-label={`Open folder ~/${dir.path}`}
                  aria-current={cwd === dir.path ? "true" : undefined}
                  className={`flex min-w-0 flex-1 items-center gap-1.5 rounded-lg px-1.5 py-1.5 text-left text-sm ${
                    cwd === dir.path
                      ? "bg-[var(--raised)] font-semibold text-[var(--text)]"
                      : "text-[var(--dim)]"
                  }`}
                  onClick={() => openDir(dir.path, true)}
                >
                  {cwd === dir.path ? (
                    <FolderOpen size={15} style={{ color: "var(--accent)" }} aria-hidden />
                  ) : (
                    <Folder size={15} style={{ color: "var(--accent)" }} aria-hidden />
                  )}
                  <span className="truncate">{dir.name}</span>
                  {isHidden(dir) && (
                    <span className="font-mono2 shrink-0 text-[9px] uppercase text-[var(--dim)]">
                      hidden
                    </span>
                  )}
                </button>
              </div>
              {isOpen && renderTree(dir.path, depth + 1)}
            </div>
          );
        }}
      />
    );
  };

  const previewEntry = previewPath ? byPath.get(previewPath) : undefined;

  return (
    <div className="relative">
      <ReorderableModules
        group="modules:files-panes"
        label="Files panes"
        toggle={false}
        className="flex items-stretch gap-0"
        moduleClassName={(id) =>
          id === "main" ? "min-w-0 flex-1" : "shrink-0"
        }
        modules={[
          {
            id: "drawer",
            label: "Folder drawer",
            node: (
              <>
      {/* Mobile backdrop for the overlay drawer */}
      {drawerOpen && (
        <button
          type="button"
          aria-label="Close folder drawer"
          className="fixed inset-0 z-30 bg-black/50 lg:hidden"
          onClick={() => setDrawer(false)}
        />
      )}

      {/* Left folder-tree drawer: overlay on mobile, beside on desktop */}
      <aside
        aria-label="Folder tree"
        aria-hidden={!drawerOpen}
        className={
          drawerOpen
            ? "fixed inset-y-0 left-0 z-40 flex w-[85vw] max-w-xs shrink-0 flex-col border-r border-[var(--border)] bg-[var(--surface)] shadow-xl transition-transform lg:sticky lg:top-0 lg:z-auto lg:h-dvh lg:w-72 lg:max-w-none lg:bg-transparent lg:shadow-none"
            : "hidden"
        }
      >
        <ReorderableModules
          group="modules:files-drawer"
          label="Folder drawer"
          toggle={false}
          rootClassName="flex min-h-0 flex-1 flex-col"
          className="flex min-h-0 flex-1 flex-col"
          moduleClassName={(id) =>
            id === "nav" ? "flex min-h-0 flex-1 flex-col" : "shrink-0"
          }
          modules={[
            {
              id: "header",
              label: "Folders header",
              node: (
        <div className="flex items-center justify-between gap-2 px-3 pb-1 pt-safe lg:pt-3">
          <h2 className="font-display text-sm font-bold text-[var(--text)]">Folders</h2>
          <button
            type="button"
            aria-label="Hide folder drawer"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border)] text-[var(--dim)]"
            onClick={() => setDrawer(false)}
          >
            <PanelLeftClose size={16} />
          </button>
        </div>
              ),
            },
            {
              id: "nav",
              label: "File folders",
              node: (
        <nav aria-label="File folders" data-reorder-scroll className="min-h-0 flex-1 overflow-y-auto px-2 pb-24 lg:pb-6">
          <ReorderableList
            group="items:files-drawer-nav"
            label="Folder drawer items"
            items={["home", "tree", "hidden"]}
            getId={(id) => id}
            getLabel={(id) => id}
            className="flex flex-col"
            moveButtons={false}
            renderItem={(id) =>
              id === "home" ? (
          <button
            type="button"
            aria-label="Open files home (both roots)"
            aria-current={cwd === "" ? "true" : undefined}
            className={`mb-1 flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-sm ${
              cwd === ""
                ? "bg-[var(--raised)] font-semibold text-[var(--text)]"
                : "text-[var(--dim)]"
            }`}
            onClick={() => openDir("", true)}
          >
            <FolderOpen size={15} style={{ color: "var(--accent)" }} aria-hidden />
            ~ (workspace + memory)
          </button>
              ) : id === "tree" ? (
                <>{renderTree("", 0)}</>
              ) : (
          <label className="mt-4 flex cursor-pointer items-center gap-2 px-2 text-xs text-[var(--dim)]">
            <input
              type="checkbox"
              aria-label="Show hidden files and folders"
              className="h-4 w-4"
              checked={showHidden}
              onChange={(e) => {
                setShowHidden(e.target.checked);
                storageSet(HIDDEN_KEY, e.target.checked ? "1" : "0");
              }}
            />
            Show hidden ({hiddenCount} in snapshot)
          </label>
              )
            }
          />
        </nav>
              ),
            },
          ]}
        />
      </aside>

              </>
            ),
          },
          {
            id: "main",
            label: "Files",
            node: (
      <section aria-label="Files" className="min-w-0 lg:pl-4">
        <ReorderableModules
          group="modules:files-main"
          label="Files"
          className="flex flex-col gap-2"
          modules={[
            {
              id: "toolbar",
              label: "Files toolbar",
              node: (
                <ReorderableList
                  group="items:files-toolbar"
                  label="Files toolbar controls"
                  items={[
                    ...(!drawerOpen ? ["drawer"] : []),
                    "breadcrumb",
                    "view",
                    "refresh",
                  ]}
                  getId={(id) => id}
                  getLabel={(id) => id}
                  className="flex flex-wrap items-center gap-2"
                  moveButtons={false}
                  renderItem={(id) =>
                    id === "drawer" ? (
            <button
              type="button"
              aria-label="Show folder drawer"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--border)] text-[var(--dim)]"
              onClick={() => setDrawer(true)}
            >
              <PanelLeftOpen size={16} />
            </button>
                    ) : id === "breadcrumb" ? (
          <nav aria-label="Current folder path" className="flex min-w-0 flex-wrap items-center gap-0.5 text-sm">
            <button
              type="button"
              aria-label="Go to files home"
              className="rounded px-1 py-1 font-medium text-[var(--accent)]"
              onClick={() => openDir("")}
            >
              ~
            </button>
            {crumbs.map((part, i) => {
              const path = crumbs.slice(0, i + 1).join("/");
              return (
                <span key={path} className="flex items-center gap-0.5">
                  <span className="text-[var(--dim)]" aria-hidden>/</span>
                  <button
                    type="button"
                    aria-label={`Go to folder ~/${path}`}
                    aria-current={i === crumbs.length - 1 ? "true" : undefined}
                    className={`max-w-[10rem] truncate rounded px-1 py-1 ${
                      i === crumbs.length - 1
                        ? "font-semibold text-[var(--text)]"
                        : "font-medium text-[var(--accent)]"
                    }`}
                    onClick={() => openDir(path)}
                  >
                    {part}
                  </button>
                </span>
              );
            })}
            {cwd && (
              <button
                type="button"
                aria-label="Go up one folder"
                className="ml-1 flex items-center gap-1 rounded-full border border-[var(--border)] px-2 py-1 text-xs text-[var(--dim)]"
                onClick={() => openDir(crumbs.slice(0, -1).join("/"))}
              >
                <CornerLeftUp size={12} /> Up
              </button>
            )}
          </nav>
                    ) : id === "view" ? (
            <div
              className="flex shrink-0 overflow-hidden rounded-full border border-[var(--border)]"
              role="group"
              aria-label="Files view"
            >
              <button
                type="button"
                aria-label="Files: list view"
                aria-pressed={view === "list"}
                className={`px-2.5 py-1.5 ${view === "list" ? "bg-[var(--accent)] text-[var(--on-accent)]" : "text-[var(--dim)]"}`}
                onClick={() => setViewMode("list")}
              >
                <List size={15} />
              </button>
              <button
                type="button"
                aria-label="Files: icon view"
                aria-pressed={view === "icon"}
                className={`px-2.5 py-1.5 ${view === "icon" ? "bg-[var(--accent)] text-[var(--on-accent)]" : "text-[var(--dim)]"}`}
                onClick={() => setViewMode("icon")}
              >
                <LayoutGrid size={15} />
              </button>
            </div>
                    ) : (
            <button
              type="button"
              aria-label="Refresh files snapshot (re-run agent scan)"
              className={ghostBtn}
              disabled={refresh.isPending || Boolean(data?.refreshPendingAt)}
              onClick={() => refresh.mutate()}
            >
              <span className="flex items-center gap-1.5">
                <RefreshCw size={13} className={data?.refreshPendingAt ? "pending-dot" : undefined} />
                {data?.refreshPendingAt ? "Scanning…" : "Refresh"}
              </span>
            </button>
                    )
                  }
                />
              ),
            },
            {
              id: "search",
              label: "Search files",
              node: (
        <div className="relative">
          <Search
            size={16}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--dim)]"
          />
          <input
            aria-label="Search files by name or path"
            placeholder="Search files by name or path…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-full border border-[var(--border)] bg-[var(--surface)] py-2 pl-9 pr-8 text-base text-[var(--text)] outline-none focus:border-[var(--accent)]"
          />
          {search && (
            <button
              type="button"
              aria-label="Clear file search"
              className="absolute right-1 top-1/2 -translate-y-1/2 rounded-full p-1.5 text-[var(--dim)]"
              onClick={() => setSearch("")}
            >
              <X size={15} />
            </button>
          )}
        </div>
              ),
            },
            data && {
              id: "provenance",
              label: "Snapshot provenance",
              node: (
          <p className="font-mono2 text-[11px] leading-relaxed text-[var(--dim)]">
            Snapshot as of {formatDate(data.asOf)}
            {data.asOf ? ` (${timeAgo(data.asOf)})` : ""} · {entries.length.toLocaleString()}{" "}
            entries to depth {maxDepth} of {data.totals.files.toLocaleString()} files /{" "}
            {data.totals.dirs.toLocaleString()} folders total · roots ~/workspace + ~/memory ·
            secrets excluded · read-only
            {data.source ? ` · ${data.source}` : ""}
          </p>
              ),
            },
            data?.refreshPendingAt && {
              id: "scan-status",
              label: "Scan status",
              node: (
          <p className="text-xs" style={{ color: "var(--accent)" }}>
            Scan running since {formatDate(data.refreshPendingAt)} — showing the last good
            snapshot until the new one lands whole.
          </p>
              ),
            },
            data?.lastError && {
              id: "error",
              label: "Files error",
              node: (
          <p role="alert" className="text-xs" style={{ color: "var(--danger)" }}>
            {data.lastError}
          </p>
              ),
            },
            {
              id: "content",
              label: "File list",
              node: filesQuery.isPending ? (
          <p className="py-16 text-center text-sm text-[var(--dim)]">Loading file snapshot…</p>
        ) : filesQuery.isError && !data ? (
          <div className="py-16 text-center">
            <p className="text-base text-[var(--text)]">Couldn't load the file snapshot.</p>
            <p className="mt-1 text-sm text-[var(--dim)]">
              {filesQuery.error instanceof Error ? filesQuery.error.message : "Unknown error"}
            </p>
            <button
              type="button"
              className={`${primaryBtn} mt-4`}
              onClick={() => void filesQuery.refetch()}
            >
              Retry
            </button>
          </div>
        ) : entries.length === 0 ? (
          <div className="mt-4 rounded-[var(--radius)] border border-dashed border-[var(--border)] px-5 py-8 text-center">
            <p className="font-display text-base font-semibold text-[var(--text)]">
              No file snapshot yet
            </p>
            <p className="mx-auto mt-1 max-w-sm text-sm text-[var(--dim)]">
              Files is a read-only snapshot your agent pushes in — this space can't see the
              disk directly. Run a scan to populate it.
            </p>
            <button
              type="button"
              className={`${primaryBtn} mt-4`}
              disabled={refresh.isPending}
              onClick={() => refresh.mutate()}
            >
              Scan ~/workspace + ~/memory
            </button>
          </div>
        ) : currentList.length === 0 ? (
          <p className="py-12 text-center text-sm text-[var(--dim)]">
            {searching
              ? `Nothing in the snapshot matches “${search.trim()}”${showHidden ? "" : " (hidden entries are off)"}.`
              : cwd && !byPath.has(cwd)
                ? "That folder isn't in the current snapshot — it may be deeper than the scan depth, or newer than the snapshot. Refresh to re-scan."
                : "This folder is empty in the snapshot (deeper contents may sit beyond the scan depth — Refresh re-scans)."}
          </p>
        ) : (
          <>
            <p className="font-mono2 mt-3 text-[11px] text-[var(--dim)]">
              {searching
                ? `${currentList.length.toLocaleString()} matches across the snapshot`
                : `${currentList.length.toLocaleString()} items in ~/${cwd || ""}`}
              {currentList.length > RENDER_CAP
                ? ` · showing first ${RENDER_CAP}, search to narrow`
                : ""}
            </p>
            {view === "list" ? (
              <div className="mt-1 overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
                <ReorderableList
                  group={pathGroup("items:files", searching ? "search" : cwd)}
                  label="Files"
                  items={shownList}
                  allItems={currentList}
                  getId={(entry) => entry.path}
                  getLabel={(entry) => entry.name}
                  className="flex flex-col divide-y divide-[var(--border)]"
                  moveButtons={false}
                  renderItem={(entry) => (
                    <button
                      type="button"
                      aria-label={
                        entry.type === "dir"
                          ? `Open folder ~/${entry.path}`
                          : `Preview file ~/${entry.path}`
                      }
                      className="flex w-full items-center gap-3 px-3 py-2.5 text-left"
                      onClick={() =>
                        entry.type === "dir" ? openDir(entry.path) : setPreviewPath(entry.path)
                      }
                    >
                      {entryIcon(entry, 20)}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-medium text-[var(--text)]">
                          {entry.name}
                          {entry.type === "symlink" && (
                            <span className="font-mono2 ml-2 text-[10px] uppercase text-[var(--dim)]">
                              symlink
                            </span>
                          )}
                          {isHidden(entry) && (
                            <span className="font-mono2 ml-2 text-[10px] uppercase text-[var(--dim)]">
                              hidden
                            </span>
                          )}
                        </span>
                        {searching && (
                          <span className="font-mono2 block truncate text-[11px] text-[var(--dim)]">
                            ~/{entry.path}
                          </span>
                        )}
                      </span>
                      <span className="font-mono2 shrink-0 text-right text-[11px] text-[var(--dim)]">
                        {entry.type === "dir" ? (
                          <>{(byParent.get(entry.path) ?? []).length} items</>
                        ) : (
                          <>
                            {formatSize(entry.size)}
                            <span className="hidden sm:block">{formatDate(entry.mtime)}</span>
                          </>
                        )}
                      </span>
                      {entry.type === "dir" && (
                        <ChevronRight size={15} className="shrink-0 text-[var(--dim)]" aria-hidden />
                      )}
                    </button>
                  )}
                />
              </div>
            ) : (
              <div className="mt-2">
                <ReorderableList
                  group={pathGroup("items:files", searching ? "search" : cwd)}
                  label="Files"
                  items={shownList}
                  allItems={currentList}
                  getId={(entry) => entry.path}
                  getLabel={(entry) => entry.name}
                  className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6 xl:grid-cols-8"
                  moveButtons={false}
                  renderItem={(entry) => (
                    <button
                      type="button"
                      aria-label={
                        entry.type === "dir"
                          ? `Open folder ~/${entry.path}`
                          : `Preview file ~/${entry.path}`
                      }
                      className="flex h-full w-full flex-col items-center gap-1.5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-2 py-3 text-center"
                      onClick={() =>
                        entry.type === "dir" ? openDir(entry.path) : setPreviewPath(entry.path)
                      }
                    >
                      {entryIcon(entry, 34)}
                      <span className="w-full break-words text-xs font-medium leading-tight text-[var(--text)]">
                        {entry.name}
                      </span>
                      <span className="font-mono2 text-[10px] text-[var(--dim)]">
                        {entry.type === "dir"
                          ? `${(byParent.get(entry.path) ?? []).length} items`
                          : formatSize(entry.size)}
                      </span>
                      {searching && (
                        <span className="font-mono2 w-full truncate text-[9px] text-[var(--dim)]">
                          ~/{entry.parent}
                        </span>
                      )}
                    </button>
                  )}
                />
              </div>
            )}
          </>
        ),
            },
            {
              id: "footer",
              label: "Files note",
              node: (
        <p className="text-xs leading-relaxed text-[var(--dim)]">
          Read-only snapshot — no edits or deletes here. This space is shared, so collaborators
          with access can see this tree; secrets (.env, credentials, .ssh, tokens, *.pem/*.key)
          are excluded from every scan and re-filtered on ingest. File contents load only when
          you explicitly preview a file. Long-press any module, folder or
          file here and drag to reorganise it.
        </p>
              ),
            },
          ]}
        />
      </section>
            ),
          },
        ]}
      />

      {previewEntry && (
        <FilePreviewSheet entry={previewEntry} onClose={() => setPreviewPath(null)} />
      )}
    </div>
  );
}

function FilePreviewSheet({ entry, onClose }: { entry: Entry; onClose: () => void }) {
  const hub = useHub();
  const queryClient = useQueryClient();
  const [copied, setCopied] = useState(false);
  const previewQuery = useQuery({
    queryKey: ["file-preview", entry.path],
    queryFn: () => api.getFilePreview({ path: entry.path }),
    refetchInterval: (query) =>
      query.state.data?.preview?.state === "pending" ? 4000 : false,
  });
  const preview = previewQuery.data?.preview ?? null;

  const load = useMutation({
    mutationFn: () => api.requestFilePreview({ path: entry.path }),
    onSuccess: (r) => {
      if (!r.ok) hub.notice(r.error ?? "Preview refused.");
      void queryClient.invalidateQueries({ queryKey: ["file-preview", entry.path] });
    },
    onError: (e) => hub.notice(e instanceof Error ? e.message : "Preview failed."),
  });

  const copyPath = async () => {
    try {
      await navigator.clipboard.writeText(`~/${entry.path}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      hub.notice(`Path: ~/${entry.path}`);
    }
  };

  const isMarkdown = /\.md$/i.test(entry.name);

  return (
    <Sheet title={entry.name} onClose={onClose}>
      <ReorderableModules
        group="modules:file-preview"
        label="File preview"
        className="flex flex-col gap-3"
        modules={[
          {
            id: "chips",
            label: "File facts",
            node: (
              <ReorderableList
                group="items:file-preview-chips"
                label="File facts"
                items={[
                  entry.type,
                  formatSize(entry.size),
                  `modified ${formatDate(entry.mtime)}`,
                  ...(isHidden(entry) ? ["hidden"] : []),
                ]}
                getId={(chip) => chip}
                getLabel={(chip) => chip}
                className="flex flex-wrap gap-1.5"
                moveButtons={false}
                renderItem={(chip) => <Chip>{chip}</Chip>}
              />
            ),
          },
          {
            id: "path",
            label: "Path",
            node: (
        <div className="flex items-center gap-2">
          <code className="font-mono2 min-w-0 flex-1 truncate text-xs text-[var(--dim)]">
            ~/{entry.path}
          </code>
          <button
            type="button"
            aria-label={`Copy path of ${entry.name}`}
            className={ghostBtn}
            onClick={() => void copyPath()}
          >
            <span className="flex items-center gap-1.5">
              <Copy size={13} /> {copied ? "Copied" : "Copy path"}
            </span>
          </button>
        </div>
            ),
          },
          {
            id: "content",
            label: "Preview content",
            node: preview?.state === "done" ? (
          <>
            <p className="font-mono2 text-[11px] text-[var(--dim)]">
              Preview fetched {formatDate(preview.fetchedAt)}
              {preview.truncated ? " · truncated" : ""}
              {preview.note ? ` · ${preview.note}` : ""}
            </p>
            <div className="max-h-[55dvh] overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--raised)] p-3">
              {isMarkdown ? (
                <Markdown text={preview.content} />
              ) : (
                <pre className="whitespace-pre-wrap break-words font-mono2 text-xs leading-relaxed text-[var(--text)]">
                  {preview.content}
                </pre>
              )}
            </div>
            <button
              type="button"
              aria-label={`Re-fetch preview of ${entry.name}`}
              className={ghostBtn}
              disabled={load.isPending}
              onClick={() => load.mutate()}
            >
              Re-fetch preview
            </button>
          </>
        ) : preview?.state === "pending" || load.isPending ? (
          <p className="py-6 text-center text-sm text-[var(--dim)]">
            <span className="pending-dot mr-2" aria-hidden>●</span>
            Your agent is reading this file…
          </p>
        ) : (
          <>
            {preview?.state === "failed" && (
              <p role="alert" className="text-sm" style={{ color: "var(--danger)" }}>
                Preview failed{preview.note ? `: ${preview.note}` : "."}
              </p>
            )}
            <p className="text-sm text-[var(--dim)]">
              Contents aren't in the snapshot. Load a preview and your agent reads just this
              file (text only, capped; secrets, symlinks and binaries are refused).
            </p>
            <button
              type="button"
              aria-label={`Load preview of ${entry.name}`}
              className={primaryBtn}
              disabled={load.isPending}
              onClick={() => load.mutate()}
            >
              Load preview
            </button>
          </>
        ),
          },
        ]}
      />
    </Sheet>
  );
}
