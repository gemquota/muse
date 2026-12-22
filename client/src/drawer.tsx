// Main side drawer — replaces the old bottom tab bar.
//
// A ☰ button opens a left overlay panel with a backdrop on phone; on
// desktop the same panel is the persistent left rail. (The threads
// drawer lives on the right.)
//
// The whole drawer is ONE long-press-reorganisable list: the Muse app
// entries (Main Chat, Feed, Ideas, Goals, Muse Network, Spaces,
// Channels, Side Chats, Settings), this Space's entries (Home, Work,
// All Chats, Connectors, Library, Files, Folders), the group headings,
// the folder tree, the sync footer, and any custom items Dayne adds —
// text labels, line dividers, empty spacer dividers. Anything drags
// anywhere, across the old group boundary; order persists server-side
// (layout group `items:drawer`). Folders can be created right here
// (header button, or in the tree) and still reorganise among siblings
// inside the tree. Tap a custom item to edit or delete it.

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import {
  FolderPlus,
  GripVertical,
  Minus,
  Plus,
  RefreshCw,
  Space,
  Type,
  X,
} from "lucide-react";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api } from "./api";

const FIELDS = actionFields<typeof Actions>();
import { isChannelChat, isMainChat, peerOf } from "./chat";
import { ReorderableList } from "./layout";
import { FolderTree } from "./tree";
import {
  SECTION_META,
  ghostBtn,
  metaStr,
  primaryBtn,
  timeAgo,
  useHub,
  type Section,
  type State,
} from "./shared";

const MUSE_GROUP: Section[] = [
  "main-chat",
  "feed",
  "ideas",
  "goals",
  "network",
  "spaces",
  "channels",
  "side-chats",
  "settings",
];

const SPACE_GROUP: Section[] = [
  "home",
  "work",
  "chat",
  "connectors",
  "library",
  "files",
  "organise",
];

const CHANNEL_CONNECTOR_KEYS = new Set([
  "whatsapp",
  "messenger",
  "facebook",
  "instagram",
  "threads",
]);

type DrawerItem = State["drawerItems"][number];
type DrawerItemKind = DrawerItem["kind"];

type DrawerEntry =
  | { type: "section"; id: string; section: Section }
  | { type: "heading"; id: string; label: string }
  | { type: "folders"; id: string }
  | { type: "custom"; id: string; item: DrawerItem }
  | { type: "footer"; id: string };

function entryLabel(entry: DrawerEntry): string {
  switch (entry.type) {
    case "section":
      return SECTION_META.find((s) => s.id === entry.section)?.label ?? entry.section;
    case "heading":
      return entry.label;
    case "folders":
      return "Folder tree";
    case "custom":
      return entry.item.kind === "text"
        ? entry.item.text
        : entry.item.kind === "line"
          ? "Line divider"
          : "Empty divider";
    case "footer":
      return "Sync status";
  }
}

export function MainDrawer({
  activeSection,
  onClose,
}: {
  /** Section to highlight — the open thread's category when in a thread. */
  activeSection: Section;
  onClose: () => void;
}) {
  const hub = useHub();
  const { state } = hub;
  const active = state.nodes.filter((n) => !n.archived);
  const chats = active.filter((n) => n.kind === "chat");
  const channelChats = chats.filter((n) => isChannelChat(n));
  const channelConnectors = active.filter(
    (n) =>
      n.kind === "connector" &&
      CHANNEL_CONNECTOR_KEYS.has((n.externalKey ?? "").toLowerCase()),
  );

  // Add / edit custom drawer items (text label, line, empty spacer).
  const [addOpen, setAddOpen] = useState(false);
  const [addKind, setAddKind] = useState<DrawerItemKind>("text");
  const [addText, setAddText] = useState("");
  const [addError, setAddError] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editKind, setEditKind] = useState<DrawerItemKind>("text");
  const [editText, setEditText] = useState("");
  const [editError, setEditError] = useState("");

  const createItem = useMutation({
    mutationFn: () =>
      api.createDrawerItem({
        kind: addKind,
        text: addKind === "text" ? addText.trim() : "",
      }),
    onSuccess: () => {
      setAddOpen(false);
      setAddText("");
      setAddError("");
      hub.notice(
        addKind === "text"
          ? "Text label added to the drawer — long-press it to move it."
          : addKind === "line"
            ? "Line divider added — long-press it to move it."
            : "Empty divider added — long-press it to move it.",
      );
      hub.refresh();
    },
    onError: (e) =>
      setAddError(e instanceof Error ? e.message : "Couldn't add drawer item."),
  });
  const updateItem = useMutation({
    mutationFn: () =>
      api.updateDrawerItem({
        id: editingId as number,
        kind: editKind,
        text: editKind === "text" ? editText.trim() : "",
      }),
    onSuccess: () => {
      setEditingId(null);
      setEditError("");
      hub.notice("Drawer item updated.");
      hub.refresh();
    },
    onError: (e) =>
      setEditError(e instanceof Error ? e.message : "Couldn't update drawer item."),
  });
  const deleteItem = useMutation({
    mutationFn: (id: number) => api.deleteDrawerItem({ id }),
    onSuccess: () => {
      setEditingId(null);
      hub.notice("Drawer item removed.");
      hub.refresh();
    },
    onError: (e) =>
      hub.notice(e instanceof Error ? e.message : "Couldn't remove drawer item."),
  });

  const orderedGroup = (group: "muse" | "space", defaults: Section[]): Section[] => {
    const stored = state.drawerOrder[group].filter((s): s is Section =>
      defaults.includes(s as Section),
    );
    return [...stored, ...defaults.filter((s) => !stored.includes(s))];
  };

  const entries: DrawerEntry[] = [
    ...orderedGroup("muse", MUSE_GROUP).map(
      (section): DrawerEntry => ({ type: "section", id: `section:${section}`, section }),
    ),
    { type: "heading", id: "heading:in-this-space", label: "In this Space" },
    ...orderedGroup("space", SPACE_GROUP).map(
      (section): DrawerEntry => ({ type: "section", id: `section:${section}`, section }),
    ),
    ...state.drawerItems.map(
      (item): DrawerEntry => ({ type: "custom", id: `custom:${item.id}`, item }),
    ),
    { type: "heading", id: "heading:folders", label: "Folders" },
    { type: "folders", id: "folders" },
    { type: "footer", id: "footer" },
  ];

  const countFor = (id: Section): number | null => {
    switch (id) {
      case "main-chat":
        return state.workItems.filter(
          (w) =>
            (w.source === "handoff" || w.tags.includes("main-chat")) &&
            (w.status === "working" || w.status === "blocked" || w.status === "queued"),
        ).length;
      case "feed":
        return state.feedItems.filter((f) => f.state === "new").length;
      case "ideas":
        return active.filter((n) => n.kind === "idea").length;
      case "goals":
        return active.filter((n) => n.kind === "goal" && n.status !== "done").length;
      case "network":
        return chats.filter((n) => peerOf(n)).length;
      case "spaces":
        return active.filter((n) => n.kind === "space").length;
      case "channels":
        return channelChats.length + channelConnectors.length;
      case "side-chats":
        return chats.filter(
          (n) => !peerOf(n) && !isChannelChat(n) && !isMainChat(n),
        ).length;
      case "settings":
      case "home":
        return null;
      case "work":
        return state.workItems.filter((w) =>
          ["queued", "working", "blocked", "proposed", "accepted"].includes(w.status),
        ).length;
      case "chat":
        return chats.length;
      case "connectors":
        return active.filter((n) => n.kind === "connector" && n.status === "connected")
          .length;
      case "library":
        return active.filter((n) => n.kind === "library").length;
      case "files":
        return state.sync.filesEntries;
      case "organise":
        return state.folders.length;
    }
  };

  const sharedSpaces = active.filter(
    (n) => n.kind === "space" && metaStr(n, "host") && metaStr(n, "host") !== "Dayne",
  ).length;

  const kindButtons = (
    kind: DrawerItemKind,
    setKind: (k: DrawerItemKind) => void,
    prefix: string,
  ) => (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label={`${prefix} drawer item kind`}>
      {(
        [
          ["text", "Text", Type],
          ["line", "Line divider", Minus],
          ["space", "Empty divider", Space],
        ] as const
      ).map(([value, label, Icon]) => (
        <button
          key={value}
          type="button"
          aria-label={`${prefix} ${label.toLowerCase()}`}
          aria-pressed={kind === value}
          className={`flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-medium ${
            kind === value
              ? "bg-[var(--accent)] text-[var(--on-accent)]"
              : "border border-[var(--border)] text-[var(--dim)]"
          }`}
          onClick={() => setKind(value)}
        >
          <Icon size={13} /> {label}
        </button>
      ))}
    </div>
  );

  const renderEntry = (entry: DrawerEntry, arranging: boolean) => {
    switch (entry.type) {
      case "section": {
        const meta = SECTION_META.find((s) => s.id === entry.section);
        if (!meta) return null;
        const Icon = meta.icon;
        const isActive = activeSection === entry.section;
        const count = countFor(entry.section);
        const queued =
          state.sync.pendingOutbound > 0 &&
          (entry.section === "network" ||
            entry.section === "side-chats" ||
            entry.section === "chat");
        return (
          <div
            className={`flex w-full items-center gap-1 rounded-lg pr-1 ${
              isActive ? "bg-[var(--raised)]" : ""
            }`}
          >
            {arranging && (
              <GripVertical size={15} className="ml-1 shrink-0 text-[var(--dim)]" aria-hidden />
            )}
            <button
              type="button"
              aria-label={`Open ${meta.label}`}
              aria-current={isActive ? "page" : undefined}
              className={`flex min-w-0 flex-1 items-center gap-2.5 px-2 py-2 text-left text-sm font-medium ${
                isActive ? "text-[var(--text)]" : "text-[var(--dim)]"
              }`}
              onClick={() => hub.go(entry.section)}
            >
              <Icon
                size={17}
                className="shrink-0"
                style={{ color: isActive ? "var(--accent)" : undefined }}
                aria-hidden
              />
              <span className="min-w-0 flex-1 truncate">{meta.label}</span>
              {queued && (
                <span
                  className="pending-dot h-2 w-2 shrink-0 rounded-full"
                  style={{ background: "var(--accent)" }}
                  title={`${state.sync.pendingOutbound} queued to send`}
                  aria-hidden
                />
              )}
              {count !== null && count > 0 && (
                <span className="font-mono2 shrink-0 text-[11px] text-[var(--dim)]">
                  {count}
                </span>
              )}
            </button>
          </div>
        );
      }
      case "heading":
        return (
          <h3 className="font-mono2 mb-1 mt-4 flex items-center gap-1 px-3 text-[11px] uppercase tracking-widest text-[var(--dim)]">
            {arranging && <GripVertical size={13} aria-hidden />}
            {entry.label}
          </h3>
        );
      case "folders":
        return (
          <div className="px-1">
            <FolderTree />
          </div>
        );
      case "custom": {
        const item = entry.item;
        const openEditor = () => {
          setEditingId(item.id);
          setEditKind(item.kind);
          setEditText(item.text);
          setEditError("");
          setAddOpen(false);
        };
        if (item.kind === "line") {
          return (
            <button
              type="button"
              aria-label="Edit line divider"
              title="Tap to edit · long-press to move"
              className="flex w-full items-center gap-2 px-3 py-2"
              onClick={openEditor}
            >
              {arranging && (
                <GripVertical size={13} className="shrink-0 text-[var(--dim)]" aria-hidden />
              )}
              <span className="h-px flex-1 bg-[var(--border)]" aria-hidden />
            </button>
          );
        }
        if (item.kind === "space") {
          return (
            <button
              type="button"
              aria-label="Edit empty divider"
              title="Tap to edit · long-press to move"
              className={`flex h-7 w-full items-center gap-2 px-3 ${
                arranging
                  ? "rounded-lg border border-dashed border-[var(--border)] text-[10px] text-[var(--dim)]"
                  : ""
              }`}
              onClick={openEditor}
            >
              {arranging && (
                <>
                  <GripVertical size={13} aria-hidden /> empty divider
                </>
              )}
            </button>
          );
        }
        return (
          <button
            type="button"
            aria-label={`Edit drawer text ${item.text}`}
            title="Tap to edit · long-press to move"
            className="flex w-full items-center gap-1 px-3 py-1.5 text-left"
            onClick={openEditor}
          >
            {arranging && (
              <GripVertical size={13} className="shrink-0 text-[var(--dim)]" aria-hidden />
            )}
            <span className="min-w-0 truncate text-sm font-semibold text-[var(--text)]">
              {item.text}
            </span>
          </button>
        );
      }
      case "footer":
        return (
          <button
            type="button"
            aria-label="Open Settings: sync status and hub controls"
            className="flex w-full items-start gap-2 border-t border-[var(--border)] px-3 py-2.5 text-left"
            onClick={() => hub.go("settings")}
          >
            <RefreshCw
              size={14}
              className={`mt-0.5 shrink-0 text-[var(--dim)] ${
                state.sync.syncPendingAt || state.sync.chatSyncPendingAt
                  ? "pending-dot"
                  : ""
              }`}
              aria-hidden
            />
            <span className="min-w-0 flex-1 text-xs text-[var(--dim)]">
              {state.sync.syncPendingAt
                ? "Sync requested — waiting on your agent"
                : state.sync.lastSyncAt
                  ? `Synced ${timeAgo(state.sync.lastSyncAt)} · catalog ${state.sync.catalogAsOf}`
                  : `Catalog as of ${state.sync.catalogAsOf} · not agent-synced yet`}
              <span className="block">
                {state.sync.linkedChats} linked · {state.sync.peerChats} peer
                {sharedSpaces > 0 ? ` · ${sharedSpaces} shared space${sharedSpaces === 1 ? "" : "s"}` : ""}
                {state.sync.pendingOutbound > 0
                  ? ` · ${state.sync.pendingOutbound} queued`
                  : ""}
              </span>
            </span>
          </button>
        );
    }
  };

  return (
    <aside
      id="muse-main-drawer"
      aria-label="Main menu"
      className="drawer-in flex h-full max-h-dvh min-h-0 w-full flex-col overflow-hidden border-r border-[var(--border)] bg-[var(--surface)]"
    >
      <div className="px-3 pb-2 pt-safe lg:pt-3">
        <ReorderableList
          group="items:drawer-header"
          label="Drawer header controls"
          items={["title", "folder", "add", "new", "close"]}
          getId={(id) => id}
          getLabel={(id) => id}
          className="flex items-center gap-1.5"
          itemClassName={(id) => (id === "title" ? "min-w-0 flex-1" : "shrink-0")}
          moveButtons={false}
          renderItem={(id) =>
            id === "title" ? (
        <h2 className="font-display text-base font-bold text-[var(--text)]">
          Menu
        </h2>
            ) : id === "folder" ? (
        <button
          type="button"
          aria-label="Create a folder in the drawer"
          title="New folder"
          className="rounded-full p-2 text-[var(--dim)]"
          onClick={() => hub.createFolderIn(null)}
        >
          <FolderPlus size={16} />
        </button>
            ) : id === "add" ? (
        <button
          type="button"
          aria-label="Add a custom drawer item: text, line divider or empty divider"
          aria-expanded={addOpen}
          title="Add text / divider"
          className={`rounded-full p-2 ${
            addOpen ? "bg-[var(--accent)] text-[var(--on-accent)]" : "text-[var(--dim)]"
          }`}
          onClick={() => {
            setAddOpen((v) => !v);
            setEditingId(null);
            setAddError("");
          }}
        >
          <Plus size={16} />
        </button>
            ) : id === "new" ? (
        <button
          type="button"
          aria-label="New chat"
          className="flex items-center gap-1 rounded-full bg-[var(--accent)] px-3 py-1.5 text-sm font-semibold text-[var(--on-accent)]"
          onClick={() => hub.createIn("chat")}
        >
          <Plus size={15} /> New
        </button>
            ) : (
        <button
          type="button"
          aria-label="Close main menu"
          className="rounded-full p-1.5 text-[var(--dim)] lg:hidden"
          onClick={onClose}
        >
          <X size={16} />
        </button>
            )
          }
        />
      </div>

      {addOpen && (
        <form
          className="mx-2 mb-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--raised)] p-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (addKind === "text" && !addText.trim()) {
              setAddError("Write the label text first.");
              return;
            }
            createItem.mutate();
          }}
        >
          <p className="mb-2 text-sm font-semibold text-[var(--text)]">
            Add to drawer
          </p>
          {kindButtons(addKind, setAddKind, "Add")}
          {addKind === "text" && (
            <input
              {...FIELDS.createDrawerItem.text}
              aria-label="Drawer label text"
              placeholder="Label text…"
              value={addText}
              onChange={(e) => setAddText(e.target.value)}
              className="mt-2 w-full rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--text)] outline-none focus:border-[var(--accent)]"
            />
          )}
          {addError && (
            <p role="alert" className="mt-1 text-sm" style={{ color: "var(--danger)" }}>
              {addError}
            </p>
          )}
          <div className="mt-2 flex gap-2">
            <button
              type="submit"
              aria-label="Add this item to the drawer"
              className={primaryBtn}
              disabled={createItem.isPending}
            >
              {createItem.isPending ? "Adding…" : "Add"}
            </button>
            <button
              type="button"
              aria-label="Cancel adding a drawer item"
              className={ghostBtn}
              onClick={() => setAddOpen(false)}
            >
              Cancel
            </button>
          </div>
          <p className="mt-2 text-[11px] text-[var(--dim)]">
            It lands above Folders — long-press it and drag it anywhere,
            including up among the Muse entries.
          </p>
        </form>
      )}

      {editingId !== null && (
        <form
          className="mx-2 mb-2 rounded-[var(--radius)] border border-[var(--accent)] bg-[var(--raised)] p-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (editKind === "text" && !editText.trim()) {
              setEditError("Write the label text first.");
              return;
            }
            updateItem.mutate();
          }}
        >
          <p className="mb-2 text-sm font-semibold text-[var(--text)]">
            Edit drawer item
          </p>
          {kindButtons(editKind, setEditKind, "Make it")}
          {editKind === "text" && (
            <input
              {...FIELDS.updateDrawerItem.text}
              aria-label="Drawer label text"
              placeholder="Label text…"
              value={editText}
              onChange={(e) => setEditText(e.target.value)}
              className="mt-2 w-full rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--text)] outline-none focus:border-[var(--accent)]"
            />
          )}
          {editError && (
            <p role="alert" className="mt-1 text-sm" style={{ color: "var(--danger)" }}>
              {editError}
            </p>
          )}
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="submit"
              aria-label="Save drawer item"
              className={primaryBtn}
              disabled={updateItem.isPending}
            >
              {updateItem.isPending ? "Saving…" : "Save"}
            </button>
            <button
              type="button"
              aria-label="Delete this drawer item"
              className={ghostBtn}
              disabled={deleteItem.isPending}
              onClick={() => deleteItem.mutate(editingId)}
            >
              Delete
            </button>
            <button
              type="button"
              aria-label="Cancel editing drawer item"
              className={ghostBtn}
              onClick={() => setEditingId(null)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      <nav
        aria-label="Sections"
        data-reorder-scroll
        className="flex min-h-0 flex-1 flex-col"
      >
        <ReorderableList
          group="items:drawer"
          label="Left drawer items"
          items={entries}
          getId={(entry) => entry.id}
          getLabel={entryLabel}
          toggle
          rootClassName="flex min-h-0 flex-1 flex-col gap-1 px-2"
          className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto pb-3"
          itemClassName={(entry) => (entry.type === "footer" ? "mt-auto" : "")}
          renderItem={renderEntry}
        />
        <p className="px-3 pb-2 pt-1 text-[11px] text-[var(--dim)]">
          Long-press any entry, heading, divider or the folder tree to
          reorganise — Muse and Space entries mix freely. Tap a custom
          item to edit it.
        </p>
      </nav>
    </aside>
  );
}

/** Which drawer entry lights up for the current view. */
export function drawerActiveSection(
  section: Section,
  openChat: { peer: boolean; channel: boolean; main: boolean } | null,
): Section {
  if (section === "chat" && openChat) {
    if (openChat.main) return "main-chat";
    if (openChat.peer) return "network";
    if (openChat.channel) return "channels";
    return "side-chats";
  }
  return section;
}
