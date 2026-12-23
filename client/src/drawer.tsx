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
// text labels, line dividers, empty spacer dividers, and shortcuts to
// sections, spaces, chats, ideas, goals, library entries, connectors,
// feed topics and folders. Anything drags anywhere, across the old
// group boundary; order persists server-side (layout group
// `items:drawer`). Folders can be created right here (header button,
// or in the tree) and still reorganise among siblings inside the tree.
// Tap a custom item to edit or delete it.
//
// Edit mode (header pencil — the non-long-press path): every built-in
// entry gets a remove button, custom items/shortcuts a delete button,
// and folders edit/delete (with confirm; contents move up, nothing
// inside is deleted). Removed built-ins persist server-side
// (`drawer_hidden`) so reload/sync never resurrects them; the edit
// panel re-adds them individually or restores the default sidebar,
// and Settings carries the same restore. Adding more: the + panel
// creates labels/dividers/shortcuts, folders from the header/tree.

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import {
  BookMarked,
  Bot,
  Check,
  ChevronRight,
  Folder as FolderIcon,
  FolderPlus,
  FolderTree as FolderTreeIcon,
  Globe,
  GripVertical,
  Hammer,
  Hash,
  Heart,
  Home,
  Lightbulb,
  Link2,
  MessageCircle,
  Minus,
  Pencil,
  Play,
  Plug,
  Plus,
  RefreshCw,
  Rocket,
  RotateCcw,
  Rss,
  Settings,
  Shapes,
  Space,
  Star,
  Target,
  Trash2,
  Type,
  Users,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api } from "./api";

const FIELDS = actionFields<typeof Actions>();
import { isChannelChat, isMainChat, peerOf } from "./chat";
import { ReorderableList } from "./layout";
import { FolderTree } from "./tree";
import {
  KIND_META,
  SECTION_META,
  folderPath,
  ghostBtn,
  metaStr,
  playNode,
  primaryBtn,
  timeAgo,
  useHub,
  type Kind,
  type Node,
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
  | { type: "special"; id: string; kind: "chat" | "space" }
  | { type: "folders"; id: string }
  | { type: "custom"; id: string; item: DrawerItem }
  | { type: "footer"; id: string };

/** Glyphs a sidebar shortcut/button may carry (server validates names). */
const DRAWER_ICONS: Record<string, LucideIcon> = {
  star: Star,
  zap: Zap,
  bot: Bot,
  home: Home,
  message: MessageCircle,
  shapes: Shapes,
  rss: Rss,
  lightbulb: Lightbulb,
  target: Target,
  plug: Plug,
  book: BookMarked,
  files: FolderTreeIcon,
  settings: Settings,
  refresh: RefreshCw,
  plus: Plus,
  folder: FolderIcon,
  heart: Heart,
  rocket: Rocket,
  globe: Globe,
  check: Check,
  hammer: Hammer,
  users: Users,
  hash: Hash,
  link: Link2,
};

/** Every real button/action in the hub that can sit in the sidebar. */
const ACTION_BUTTONS: Array<{ id: string; label: string; icon: string }> = [
  { id: "new-chat", label: "New chat", icon: "message" },
  { id: "new-idea", label: "New idea", icon: "lightbulb" },
  { id: "new-goal", label: "New goal", icon: "target" },
  { id: "new-library", label: "New library entry", icon: "book" },
  { id: "new-feed-topic", label: "New feed topic", icon: "rss" },
  { id: "sync-from-muse", label: "Sync from Muse", icon: "refresh" },
  { id: "sync-chats", label: "Sync chats both ways", icon: "refresh" },
  { id: "disk-scan", label: "Disk scan for spaces", icon: "shapes" },
  { id: "refresh-files", label: "Refresh files snapshot", icon: "files" },
  { id: "refresh-feed", label: "Refresh feed", icon: "rss" },
  { id: "clear-finished-work", label: "Clear finished work", icon: "check" },
];

function entryLabel(entry: DrawerEntry): string {
  switch (entry.type) {
    case "section":
      return SECTION_META.find((s) => s.id === entry.section)?.label ?? entry.section;
    case "heading":
      return entry.label;
    case "special":
      return entry.kind === "chat" ? "All Chats" : "All Spaces";
    case "folders":
      return "Folder tree";
    case "custom":
      return entry.item.kind === "text" || entry.item.kind === "shortcut"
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

  // Add / edit custom drawer items (text label, line, empty spacer,
  // shortcut). Edit mode removes built-ins and deletes customs/folders.
  const [addOpen, setAddOpen] = useState(false);
  const [addKind, setAddKind] = useState<DrawerItemKind>("text");
  const [addText, setAddText] = useState("");
  const [addError, setAddError] = useState("");
  const [shortcutTarget, setShortcutTarget] = useState<
    "section" | "action" | "folder" | Kind
  >("space");
  const [shortcutSearch, setShortcutSearch] = useState("");
  const [addIcon, setAddIcon] = useState("");
  const [editIcon, setEditIcon] = useState("");
  const [specialSearch, setSpecialSearch] = useState({ chat: "", space: "" });
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editKind, setEditKind] = useState<DrawerItemKind>("text");
  const [editText, setEditText] = useState("");
  const [editError, setEditError] = useState("");
  const [editMode, setEditMode] = useState(false);
  const [confirmRestore, setConfirmRestore] = useState(false);

  const createItem = useMutation({
    mutationFn: (args: {
      kind: DrawerItemKind;
      text: string;
      targetType?: "section" | "node" | "folder" | "action";
      targetRef?: string;
      icon?: string;
    }) =>
      api.createDrawerItem({
        kind: args.kind,
        text: args.text,
        targetType: args.targetType,
        targetRef: args.targetRef ?? "",
        icon: args.icon ?? "",
      }),
    onSuccess: (_r, args) => {
      setAddOpen(false);
      setAddText("");
      setAddIcon("");
      setShortcutSearch("");
      setAddError("");
      hub.notice(
        args.kind === "text"
          ? "Text label added to the sidebar — long-press it to move it."
          : args.kind === "line"
            ? "Line divider added — long-press it to move it."
            : args.kind === "space"
              ? "Empty divider added — long-press it to move it."
              : `Shortcut “${args.text}” added to the sidebar — long-press it to move it.`,
      );
      hub.refresh();
    },
    onError: (e) =>
      setAddError(e instanceof Error ? e.message : "Couldn't add sidebar item."),
  });
  const setEntryHidden = useMutation({
    mutationFn: (args: { entryId: string; hidden: boolean; label: string }) =>
      api.setDrawerEntryHidden({ entryId: args.entryId, hidden: args.hidden }),
    onSuccess: (_r, args) => {
      hub.notice(
        args.hidden
          ? `${args.label} removed from the sidebar — re-add it any time in Edit mode.`
          : `${args.label} is back in the sidebar.`,
      );
      hub.refresh();
    },
    onError: (e) =>
      hub.notice(e instanceof Error ? e.message : "Couldn't update the sidebar."),
  });
  const restoreDefaults = useMutation({
    mutationFn: () => api.restoreDrawerDefaults({}),
    onSuccess: (r) => {
      setConfirmRestore(false);
      hub.notice(
        r.restored > 0
          ? `Default sidebar restored — ${r.restored} removed ${r.restored === 1 ? "entry" : "entries"} back. Custom items and shortcuts kept.`
          : "Default sidebar restored. Custom items and shortcuts kept.",
      );
      hub.refresh();
    },
    onError: (e) =>
      hub.notice(e instanceof Error ? e.message : "Couldn't restore the sidebar."),
  });
  const updateItem = useMutation({
    mutationFn: () =>
      api.updateDrawerItem({
        id: editingId as number,
        kind: editKind,
        text:
          editKind === "text" || editKind === "shortcut"
            ? editText.trim()
            : "",
        icon: editIcon,
      }),
    onSuccess: () => {
      setEditingId(null);
      setEditError("");
      hub.notice("Sidebar item updated.");
      hub.refresh();
    },
    onError: (e) =>
      setEditError(e instanceof Error ? e.message : "Couldn't update drawer item."),
  });
  const deleteItem = useMutation({
    mutationFn: (id: number) => api.deleteDrawerItem({ id }),
    onSuccess: () => {
      setEditingId(null);
      hub.notice("Sidebar item removed.");
      hub.refresh();
    },
    onError: (e) =>
      hub.notice(e instanceof Error ? e.message : "Couldn't remove drawer item."),
  });

  const setSpecialCollapsed = useMutation({
    mutationFn: (args: { kind: "chat" | "space"; collapsed: boolean }) =>
      api.setDrawerSpecialCollapsed(args),
    onSuccess: hub.refresh,
    onError: (e) =>
      hub.notice(e instanceof Error ? e.message : "Couldn't update the folder."),
  });
  const setSpecialItemHidden = useMutation({
    mutationFn: (args: {
      kind: "chat" | "space";
      nodeId: number;
      hidden: boolean;
      title: string;
    }) =>
      api.setDrawerSpecialItemHidden({
        kind: args.kind,
        nodeId: args.nodeId,
        hidden: args.hidden,
      }),
    onSuccess: (_r, args) => {
      hub.notice(
        args.hidden
          ? `“${args.title}” removed from ${args.kind === "chat" ? "All Chats" : "All Spaces"} — the ${args.kind} itself is untouched. Re-add it in Edit mode.`
          : `“${args.title}” is back in ${args.kind === "chat" ? "All Chats" : "All Spaces"}.`,
      );
      hub.refresh();
    },
    onError: (e) =>
      hub.notice(e instanceof Error ? e.message : "Couldn't update the folder."),
  });

  /** Run an any-button sidebar shortcut: the same real actions the
   *  hub's own buttons run, with the same honest notices. */
  const runButtonAction = async (actionId: string) => {
    try {
      switch (actionId) {
        case "new-chat":
          hub.createIn("chat");
          return;
        case "new-idea":
          hub.createIn("idea");
          return;
        case "new-goal":
          hub.createIn("goal");
          return;
        case "new-library":
          hub.createIn("library");
          return;
        case "new-feed-topic":
          hub.createIn("feed_topic");
          return;
        case "sync-from-muse": {
          const r = await api.requestSync({});
          hub.notice(
            r.ok
              ? "Sync requested — your agent is inventorying Muse and will push spaces, chats, goals, connectors and library in."
              : `Sync couldn't start: ${r.error ?? "unknown error"}`,
          );
          break;
        }
        case "sync-chats": {
          const r = await api.requestTwoWaySync({});
          hub.notice(
            r.ok
              ? `Syncing ${r.threads} linked/peer thread${r.threads === 1 ? "" : "s"} both ways${r.queued ? ` — ${r.queued} queued message${r.queued === 1 ? "" : "s"} to deliver` : ""}.`
              : `Sync couldn't start: ${r.error ?? "unknown error"}`,
          );
          break;
        }
        case "disk-scan": {
          const r = await api.refreshInventory({});
          hub.notice(r.note);
          break;
        }
        case "refresh-files": {
          const r = await api.requestFilesRefresh({});
          hub.notice(
            r.ok
              ? "Files refresh requested — your agent is re-scanning and will push a fresh snapshot."
              : `Files refresh couldn't start: ${r.error ?? "unknown error"}`,
          );
          break;
        }
        case "refresh-feed": {
          hub.notice("Refreshing feed topics…");
          const r = await api.refreshFeed({});
          hub.notice(
            r.errors.length
              ? `Feed refresh: ${r.added} new, errors: ${r.errors.join("; ")}`
              : `Feed refreshed — ${r.added} new item${r.added === 1 ? "" : "s"}.`,
          );
          break;
        }
        case "clear-finished-work": {
          const r = await api.clearFinishedWork({});
          hub.notice(
            `Cleared ${r.cleared} finished work item${r.cleared === 1 ? "" : "s"}.`,
          );
          break;
        }
        default:
          hub.notice("That sidebar button's action no longer exists — delete it in Edit mode.");
          return;
      }
      hub.refresh();
    } catch (e) {
      hub.notice(e instanceof Error ? e.message : "That button failed.");
    }
  };

  const orderedGroup = (group: "muse" | "space", defaults: Section[]): Section[] => {
    const stored = state.drawerOrder[group].filter((s): s is Section =>
      defaults.includes(s as Section),
    );
    return [...stored, ...defaults.filter((s) => !stored.includes(s))];
  };

  const allEntries: DrawerEntry[] = [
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
    { type: "special", id: "special:all-chats", kind: "chat" },
    { type: "special", id: "special:all-spaces", kind: "space" },
    { type: "heading", id: "heading:folders", label: "Folders" },
    { type: "folders", id: "folders" },
    { type: "footer", id: "footer" },
  ];
  const hiddenIds = new Set(state.drawerHidden);
  const removedEntries = allEntries.filter((entry) => hiddenIds.has(entry.id));
  const orderedEntries = (() => {
    const stored = state.layoutOrders["items:drawer"] ?? [];
    if (stored.length === 0) return allEntries;
    const rank = new Map(stored.map((id, i) => [id, i]));
    const known = allEntries
      .filter((entry) => rank.has(entry.id))
      .sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
    const fresh = allEntries.filter((entry) => !rank.has(entry.id));
    const out = [...known];
    for (const entry of fresh) {
      // Splice at base position: before the next base-order neighbour
      // already placed, else append.
      const baseIndex = allEntries.indexOf(entry);
      const next = allEntries
        .slice(baseIndex + 1)
        .find((candidate) => out.some((placed) => placed.id === candidate.id));
      if (next) out.splice(out.findIndex((placed) => placed.id === next.id), 0, entry);
      else out.push(entry);
    }
    return out;
  })();
  const entries = orderedEntries.filter((entry) => !hiddenIds.has(entry.id));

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

  /** Picker targets for the any-button/shortcut add panel. */
  const shortcutTargets: Array<{
    label: string;
    targetType: "section" | "node" | "folder" | "action";
    targetRef: string;
    icon: string;
    Icon: LucideIcon;
  }> = (() => {
    const q = shortcutSearch.trim().toLowerCase();
    const match = (label: string) => !q || label.toLowerCase().includes(q);
    if (shortcutTarget === "section") {
      return SECTION_META.filter((sec) => match(sec.label)).map((sec) => ({
        label: sec.label,
        targetType: "section" as const,
        targetRef: sec.id,
        icon: "",
        Icon: sec.icon,
      }));
    }
    if (shortcutTarget === "action") {
      return ACTION_BUTTONS.filter((a) => match(a.label)).map((a) => ({
        label: a.label,
        targetType: "action" as const,
        targetRef: a.id,
        icon: a.icon,
        Icon: DRAWER_ICONS[a.icon] ?? Zap,
      }));
    }
    if (shortcutTarget === "folder") {
      return [...state.folders]
        .sort((a, b) => a.name.localeCompare(b.name))
        .filter((f) => match(f.name))
        .slice(0, 80)
        .map((f) => ({
          label: folderPath(state.folders, f.id),
          targetType: "folder" as const,
          targetRef: String(f.id),
          icon: "folder",
          Icon: FolderIcon,
        }));
    }
    return active
      .filter((n) => n.kind === shortcutTarget && match(n.title))
      .sort((a, b) => a.title.localeCompare(b.title))
      .slice(0, 80)
      .map((n) => ({
        label: n.title,
        targetType: "node" as const,
        targetRef: String(n.id),
        icon: "",
        Icon: KIND_META[n.kind].icon,
      }));
  })();

  const kindButtons = (
    kind: DrawerItemKind,
    setKind: (k: DrawerItemKind) => void,
    prefix: string,
    includeShortcut = false,
  ) => (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label={`${prefix} sidebar item kind`}>
      {(
        [
          ["text", "Text", Type],
          ["line", "Line divider", Minus],
          ["space", "Empty divider", Space],
          ...(includeShortcut
            ? [["shortcut", "Button / shortcut", Link2] as const]
            : []),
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

  const iconPicker = (
    value: string,
    setValue: (icon: string) => void,
    prefix: string,
  ) => (
    <div
      className="flex flex-wrap gap-1"
      role="group"
      aria-label={`${prefix} icon`}
    >
      <button
        type="button"
        aria-label={`${prefix} default icon`}
        aria-pressed={value === ""}
        className={`rounded-full px-2.5 py-1.5 text-[11px] font-medium ${
          value === ""
            ? "bg-[var(--accent)] text-[var(--on-accent)]"
            : "border border-[var(--border)] text-[var(--dim)]"
        }`}
        onClick={() => setValue("")}
      >
        Default
      </button>
      {Object.entries(DRAWER_ICONS).map(([name, Icon]) => (
        <button
          key={name}
          type="button"
          aria-label={`${prefix} ${name} icon`}
          aria-pressed={value === name}
          className={`rounded-full p-1.5 ${
            value === name
              ? "bg-[var(--accent)] text-[var(--on-accent)]"
              : "border border-[var(--border)] text-[var(--dim)]"
          }`}
          onClick={() => setValue(name)}
        >
          <Icon size={14} />
        </button>
      ))}
    </div>
  );

  /** Edit-mode remove button for a built-in entry. */
  const removeEntryBtn = (entry: DrawerEntry) => (
    <button
      type="button"
      data-reorder-ignore
      aria-label={`Remove ${entryLabel(entry)} from sidebar`}
      title={`Remove ${entryLabel(entry)} from sidebar`}
      className="shrink-0 rounded-full p-1.5"
      style={{ color: "var(--danger)" }}
      disabled={setEntryHidden.isPending}
      onClick={() =>
        setEntryHidden.mutate({
          entryId: entry.id,
          hidden: true,
          label: entryLabel(entry),
        })
      }
    >
      <Trash2 size={15} />
    </button>
  );

  /** Special-folder membership: every node of the kind, manual order
   *  first, then the rest in hub order; removed-from-sidebar items
   *  split out so Edit mode can re-add them. */
  const specialMembers = (kind: "chat" | "space") => {
    const special = state.drawerSpecial;
    const order = kind === "chat" ? special.chatOrder : special.spaceOrder;
    const hidden = new Set(
      kind === "chat" ? special.hiddenChatIds : special.hiddenSpaceIds,
    );
    const all = state.nodes.filter((n) => n.kind === kind);
    const rank = new Map(order.map((id, i) => [id, i]));
    const sorted = [...all].sort(
      (a, b) =>
        (rank.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
        (rank.get(b.id) ?? Number.MAX_SAFE_INTEGER),
    );
    return {
      visible: sorted.filter((n) => !hidden.has(n.id)),
      removed: sorted.filter((n) => hidden.has(n.id)),
      total: all.length,
    };
  };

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
            {editMode && removeEntryBtn(entry)}
          </div>
        );
      }
      case "heading":
        return (
          <div className="mb-1 mt-4 flex items-center gap-1 px-3">
            <h3 className="font-mono2 flex min-w-0 flex-1 items-center gap-1 text-[11px] uppercase tracking-widest text-[var(--dim)]">
              {arranging && <GripVertical size={13} aria-hidden />}
              {entry.label}
            </h3>
            {editMode && removeEntryBtn(entry)}
          </div>
        );
      case "special": {
        const kind = entry.kind;
        const label = kind === "chat" ? "All Chats" : "All Spaces";
        const collapsed = state.drawerSpecial.collapsed[kind];
        const { visible, removed, total } = specialMembers(kind);
        const query = specialSearch[kind].trim().toLowerCase();
        const shown = query
          ? visible.filter((n) => n.title.toLowerCase().includes(query))
          : visible;
        const KindIcon = KIND_META[kind].icon;
        return (
          <div className="rounded-lg">
            <div className="flex w-full items-center gap-1 pr-1">
              {arranging && (
                <GripVertical size={15} className="ml-1 shrink-0 text-[var(--dim)]" aria-hidden />
              )}
              <button
                type="button"
                data-reorder-ignore
                aria-label={`${collapsed ? "Expand" : "Collapse"} ${label} folder`}
                aria-expanded={!collapsed}
                className="flex min-w-0 flex-1 items-center gap-2 px-2 py-2 text-left text-sm font-medium text-[var(--dim)]"
                onClick={() =>
                  setSpecialCollapsed.mutate({ kind, collapsed: !collapsed })
                }
              >
                <ChevronRight
                  size={15}
                  className="shrink-0"
                  style={{ transform: collapsed ? undefined : "rotate(90deg)" }}
                  aria-hidden
                />
                <KindIcon size={16} className="shrink-0" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{label}</span>
                <span className="font-mono2 shrink-0 text-[11px]">
                  {removed.length > 0 ? `${visible.length} of ${total}` : total}
                </span>
              </button>
              {editMode && removeEntryBtn(entry)}
            </div>
            {!collapsed && (
              <div className="ml-5 border-l border-[var(--border)] pl-1">
                <p className="px-2 pb-1 pt-0.5 text-[11px] text-[var(--dim)]">
                  {kind === "chat"
                    ? "Every chat, only chats — sync adds new ones automatically."
                    : "Every space, only spaces — sync adds new ones automatically."}
                </p>
                {visible.length > 8 && (
                  <input
                    data-reorder-ignore
                    aria-label={`Filter ${label}`}
                    placeholder={`Filter ${label.toLowerCase()}…`}
                    value={specialSearch[kind]}
                    onChange={(e) =>
                      setSpecialSearch((prev) => ({
                        ...prev,
                        [kind]: e.target.value,
                      }))
                    }
                    className="mb-1 w-full rounded-full border border-[var(--border)] bg-[var(--raised)] px-3 py-1.5 text-base text-[var(--text)] outline-none focus:border-[var(--accent)]"
                  />
                )}
                {shown.length === 0 ? (
                  <p className="px-2 py-1.5 text-sm text-[var(--dim)]">
                    {query
                      ? `No ${kind}s match “${specialSearch[kind]}”.`
                      : total === 0
                        ? `No ${kind}s yet.`
                        : `All ${kind}s removed from here — re-add them in Edit mode.`}
                  </p>
                ) : (
                  <ReorderableList
                    group={`items:special-${kind}s`}
                    label={`${label} items`}
                    items={shown}
                    allItems={visible}
                    getId={(n) => String(n.id)}
                    getLabel={(n) => n.title}
                    className="flex flex-col gap-0.5"
                    moveButtons={false}
                    onCommitOrder={async (ids) => {
                      // Splice the visible (possibly filtered) order
                      // back into the full visible order; the server
                      // type-checks every id against the folder kind.
                      const visibleIds = visible.map((n) => String(n.id));
                      const subset = new Set(ids);
                      let i = 0;
                      const full = visibleIds.map((id) =>
                        subset.has(id) ? (ids[i++] ?? id) : id,
                      );
                      try {
                        await api.setDrawerSpecialOrder({
                          kind,
                          ids: full.map(Number),
                        });
                        hub.refresh();
                      } catch (e) {
                        hub.notice(
                          e instanceof Error
                            ? e.message
                            : "Couldn't reorder the folder.",
                        );
                        throw e;
                      }
                    }}
                    renderItem={(node: Node, itemArranging: boolean) => (
                      <div className="flex w-full items-center gap-1 rounded-lg pr-1">
                        {itemArranging && (
                          <GripVertical size={13} className="shrink-0 text-[var(--dim)]" aria-hidden />
                        )}
                        <button
                          type="button"
                          aria-label={
                            kind === "chat"
                              ? `Open chat ${node.title}`
                              : `Expand details for space ${node.title}`
                          }
                          className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left text-sm text-[var(--dim)]"
                          onClick={() =>
                            kind === "chat"
                              ? hub.openChat(node.id)
                              : hub.openNode(node)
                          }
                        >
                          <KindIcon
                            size={14}
                            className="shrink-0"
                            style={{ color: KIND_META[kind].color }}
                            aria-hidden
                          />
                          <span className="min-w-0 flex-1 truncate">
                            {node.title}
                          </span>
                          {node.archived && (
                            <span className="shrink-0 text-[10px] uppercase tracking-wide">
                              archived
                            </span>
                          )}
                        </button>
                        {kind === "space" && !editMode && (
                          <button
                            type="button"
                            data-reorder-ignore
                            aria-label={`Open space ${node.title}`}
                            title={`Open ${node.title}`}
                            className="shrink-0 rounded-full p-1.5 text-[var(--accent)]"
                            onClick={() => void playNode(hub, node)}
                          >
                            <Play size={14} />
                          </button>
                        )}
                        {editMode && (
                          <button
                            type="button"
                            data-reorder-ignore
                            aria-label={`Remove ${node.title} from ${label}`}
                            title={`Remove from ${label} (the ${kind} itself stays)`}
                            className="shrink-0 rounded-full p-1.5"
                            style={{ color: "var(--danger)" }}
                            disabled={setSpecialItemHidden.isPending}
                            onClick={() =>
                              setSpecialItemHidden.mutate({
                                kind,
                                nodeId: node.id,
                                hidden: true,
                                title: node.title,
                              })
                            }
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    )}
                  />
                )}
                {editMode && removed.length > 0 && (
                  <div className="px-2 py-1.5">
                    <p className="text-[11px] font-medium text-[var(--dim)]">
                      Removed from {label} — tap to re-add:
                    </p>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {removed.map((node) => (
                        <button
                          key={node.id}
                          type="button"
                          data-reorder-ignore
                          aria-label={`Re-add ${node.title} to ${label}`}
                          className="flex items-center gap-1 rounded-full border border-[var(--border)] px-2.5 py-1 text-xs text-[var(--dim)]"
                          disabled={setSpecialItemHidden.isPending}
                          onClick={() =>
                            setSpecialItemHidden.mutate({
                              kind,
                              nodeId: node.id,
                              hidden: false,
                              title: node.title,
                            })
                          }
                        >
                          <Plus size={12} /> {node.title}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      }
      case "folders":
        return (
          <div className="px-1">
            {editMode && (
              <div className="flex items-center gap-1 px-2">
                <span className="min-w-0 flex-1 text-[11px] text-[var(--dim)]">
                  Folder tree — pencil edits, trash deletes (contents move up).
                </span>
                {removeEntryBtn(entry)}
              </div>
            )}
            <FolderTree editable={editMode} />
          </div>
        );
      case "custom": {
        const item = entry.item;
        const openEditor = () => {
          setEditingId(item.id);
          setEditKind(item.kind);
          setEditText(item.text);
          setEditIcon(item.icon);
          setEditError("");
          setAddOpen(false);
        };
        const deleteBtn = editMode ? (
          <button
            type="button"
            data-reorder-ignore
            aria-label={`Delete sidebar item ${entryLabel(entry)}`}
            title="Delete this sidebar item"
            className="shrink-0 rounded-full p-1.5"
            style={{ color: "var(--danger)" }}
            disabled={deleteItem.isPending}
            onClick={() => deleteItem.mutate(item.id)}
          >
            <Trash2 size={15} />
          </button>
        ) : null;
        if (item.kind === "line") {
          return (
            <div className="flex w-full items-center gap-1 pr-1">
              <button
                type="button"
                aria-label="Edit line divider"
                title="Tap to edit · long-press to move"
                className="flex min-w-0 flex-1 items-center gap-2 px-3 py-2"
                onClick={openEditor}
              >
                {arranging && (
                  <GripVertical size={13} className="shrink-0 text-[var(--dim)]" aria-hidden />
                )}
                <span className="h-px flex-1 bg-[var(--border)]" aria-hidden />
              </button>
              {deleteBtn}
            </div>
          );
        }
        if (item.kind === "space") {
          return (
            <div className="flex w-full items-center gap-1 pr-1">
              <button
                type="button"
                aria-label="Edit empty divider"
                title="Tap to edit · long-press to move"
                className={`flex h-7 min-w-0 flex-1 items-center gap-2 px-3 ${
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
              {deleteBtn}
            </div>
          );
        }
        if (item.kind === "shortcut") {
          const targetNode =
            item.targetType === "node"
              ? state.nodes.find((n) => n.id === Number(item.targetRef))
              : undefined;
          const targetFolder =
            item.targetType === "folder"
              ? state.folders.find((f) => f.id === Number(item.targetRef))
              : undefined;
          const targetSection =
            item.targetType === "section"
              ? SECTION_META.find((sec) => sec.id === item.targetRef)
              : undefined;
          const targetAction =
            item.targetType === "action"
              ? ACTION_BUTTONS.find((a) => a.id === item.targetRef)
              : undefined;
          const missing =
            (item.targetType === "node" && !targetNode) ||
            (item.targetType === "folder" && !targetFolder) ||
            (item.targetType === "section" && !targetSection) ||
            (item.targetType === "action" && !targetAction);
          const Icon =
            (item.icon && DRAWER_ICONS[item.icon]) ||
            targetSection?.icon ||
            (targetNode ? KIND_META[targetNode.kind].icon : undefined) ||
            (targetFolder ? FolderIcon : undefined) ||
            (targetAction ? DRAWER_ICONS[targetAction.icon] : undefined) ||
            Link2;
          const activate = () => {
            if (editMode) {
              openEditor();
              return;
            }
            if (missing) {
              hub.notice(
                `“${item.text}” points at something that's gone — delete it in Edit mode.`,
              );
              return;
            }
            if (targetSection) hub.go(targetSection.id);
            else if (targetFolder) hub.go("organise", targetFolder.id);
            else if (targetNode) void playNode(hub, targetNode);
            else if (targetAction) void runButtonAction(targetAction.id);
          };
          return (
            <div className="flex w-full items-center gap-1 rounded-lg pr-1">
              {arranging && (
                <GripVertical size={15} className="ml-1 shrink-0 text-[var(--dim)]" aria-hidden />
              )}
              <button
                type="button"
                aria-label={
                  editMode
                    ? `Edit sidebar shortcut ${item.text}`
                    : item.text
                }
                title={
                  editMode
                    ? "Tap to rename / change icon · long-press to move"
                    : item.text
                }
                className={`flex min-w-0 flex-1 items-center gap-2.5 px-2 py-2 text-left text-sm font-medium ${
                  missing ? "text-[var(--dim)] line-through" : "text-[var(--dim)]"
                }`}
                onClick={activate}
              >
                <Icon size={17} className="shrink-0" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{item.text}</span>
                {missing && (
                  <span className="shrink-0 text-[10px] uppercase tracking-wide">
                    missing
                  </span>
                )}
              </button>
              {deleteBtn}
            </div>
          );
        }
        return (
          <div className="flex w-full items-center gap-1 pr-1">
            <button
              type="button"
              aria-label={`Edit sidebar text ${item.text}`}
              title="Tap to edit · long-press to move"
              className="flex min-w-0 flex-1 items-center gap-1 px-3 py-1.5 text-left"
              onClick={openEditor}
            >
              {arranging && (
                <GripVertical size={13} className="shrink-0 text-[var(--dim)]" aria-hidden />
              )}
              <span className="min-w-0 truncate text-sm font-semibold text-[var(--text)]">
                {item.text}
              </span>
            </button>
            {deleteBtn}
          </div>
        );
      }
      case "footer":
        return (
          <div className="flex w-full items-start gap-1 border-t border-[var(--border)] pr-1">
            <button
              type="button"
              aria-label="Open Settings: sync status and hub controls"
              className="flex min-w-0 flex-1 items-start gap-2 px-3 py-2.5 text-left"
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
            {editMode && removeEntryBtn(entry)}
          </div>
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
          items={["title", "folder", "add", "edit", "new", "close"]}
          getId={(id) => id}
          getLabel={(id) => id}
          className="flex items-center gap-1"
          itemClassName={(id) => (id === "title" ? "min-w-0 flex-1" : "shrink-0")}
          moveButtons={false}
          renderItem={(id) =>
            id === "title" ? (
        <h2 className="font-display whitespace-nowrap text-base font-bold text-[var(--text)]">
          Menu
        </h2>
            ) : id === "folder" ? (
        <button
          type="button"
          aria-label="Create a folder in the drawer"
          title="New folder"
          className="rounded-full p-1.5 text-[var(--dim)]"
          onClick={() => hub.createFolderIn(null)}
        >
          <FolderPlus size={16} />
        </button>
            ) : id === "add" ? (
        <button
          type="button"
          aria-label="Add a sidebar item: button, shortcut, text, line divider or empty divider"
          aria-expanded={addOpen}
          title="Add button / shortcut / text / divider"
          className={`rounded-full p-1.5 ${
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
            ) : id === "edit" ? (
        <button
          type="button"
          aria-label={editMode ? "Done editing sidebar" : "Edit sidebar: remove or re-add entries"}
          aria-pressed={editMode}
          title="Edit sidebar"
          className={`rounded-full p-1.5 ${
            editMode ? "bg-[var(--accent)] text-[var(--on-accent)]" : "text-[var(--dim)]"
          }`}
          onClick={() => {
            setEditMode((v) => !v);
            setConfirmRestore(false);
          }}
        >
          <Pencil size={16} />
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

      {editMode && (
        <div className="mx-2 mb-2 rounded-[var(--radius)] border border-[var(--accent)] bg-[var(--raised)] p-3">
          <p className="text-sm font-semibold text-[var(--text)]">
            Edit sidebar
          </p>
          <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
            Trash removes any entry — Muse and Space entries, headings,
            All Chats / All Spaces, the folder tree, the sync footer,
            custom items and shortcuts. Removed built-ins stay removed
            across reloads and syncs until you re-add them here. Items
            inside All Chats / All Spaces remove from that folder only;
            the chat/space itself is untouched. Folders delete with
            contents moving up a level.
          </p>
          {removedEntries.length > 0 ? (
            <div className="mt-2">
              <p className="text-xs font-medium text-[var(--dim)]">
                Removed — tap to re-add:
              </p>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {removedEntries.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    aria-label={`Re-add ${entryLabel(entry)} to sidebar`}
                    className="flex items-center gap-1 rounded-full border border-[var(--border)] px-2.5 py-1 text-xs text-[var(--dim)]"
                    disabled={setEntryHidden.isPending}
                    onClick={() =>
                      setEntryHidden.mutate({
                        entryId: entry.id,
                        hidden: false,
                        label: entryLabel(entry),
                      })
                    }
                  >
                    <Plus size={12} /> {entryLabel(entry)}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <p className="mt-2 text-xs text-[var(--dim)]">
              Nothing removed — every built-in entry is showing.
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              aria-label="Add a sidebar item"
              className={ghostBtn}
              onClick={() => {
                setAddOpen(true);
                setEditingId(null);
              }}
            >
              <span className="flex items-center gap-1.5">
                <Plus size={14} /> Add item
              </span>
            </button>
            {confirmRestore ? (
              <>
                <button
                  type="button"
                  aria-label="Confirm restore default sidebar"
                  className="rounded-full px-4 py-2 text-sm font-semibold text-white"
                  style={{ background: "var(--danger)" }}
                  disabled={restoreDefaults.isPending}
                  onClick={() => restoreDefaults.mutate()}
                >
                  {restoreDefaults.isPending
                    ? "Restoring…"
                    : "Restore defaults — order resets, customs kept"}
                </button>
                <button
                  type="button"
                  aria-label="Cancel restoring default sidebar"
                  className={ghostBtn}
                  onClick={() => setConfirmRestore(false)}
                >
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                aria-label="Restore default sidebar entries"
                className={ghostBtn}
                onClick={() => setConfirmRestore(true)}
              >
                <span className="flex items-center gap-1.5">
                  <RotateCcw size={14} /> Restore default sidebar
                </span>
              </button>
            )}
            <button
              type="button"
              aria-label="Finish editing sidebar"
              className={primaryBtn}
              onClick={() => setEditMode(false)}
            >
              Done
            </button>
          </div>
        </div>
      )}

      {addOpen && (
        <form
          className="mx-2 mb-2 max-h-[55dvh] overflow-y-auto overscroll-contain rounded-[var(--radius)] border border-[var(--border)] bg-[var(--raised)] p-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (addKind === "shortcut") {
              setAddError("Pick a button or shortcut target below to add it.");
              return;
            }
            if (addKind === "text" && !addText.trim()) {
              setAddError("Write the label text first.");
              return;
            }
            createItem.mutate({
              kind: addKind,
              text: addKind === "text" ? addText.trim() : "",
              icon: addIcon,
            });
          }}
        >
          <p className="mb-2 text-sm font-semibold text-[var(--text)]">
            Add to sidebar
          </p>
          {kindButtons(addKind, setAddKind, "Add", true)}
          {addKind === "text" && (
            <input
              {...FIELDS.createDrawerItem.text}
              aria-label="Sidebar label text"
              placeholder="Label text…"
              value={addText}
              onChange={(e) => setAddText(e.target.value)}
              className="mt-2 w-full rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--text)] outline-none focus:border-[var(--accent)]"
            />
          )}
          {addKind === "shortcut" && (
            <div className="mt-2">
              <div
                className="flex flex-wrap gap-1.5"
                role="group"
                aria-label="Shortcut target type"
              >
                {(
                  [
                    ["section", "Section"],
                    ["action", "Button / action"],
                    ["space", "Space"],
                    ["chat", "Chat"],
                    ["idea", "Idea"],
                    ["goal", "Goal"],
                    ["library", "Library"],
                    ["connector", "Connector"],
                    ["feed_topic", "Feed topic"],
                    ["folder", "Folder"],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-label={`Add shortcut to a ${label.toLowerCase()}`}
                    aria-pressed={shortcutTarget === value}
                    className={`rounded-full px-2.5 py-1.5 text-xs font-medium ${
                      shortcutTarget === value
                        ? "bg-[var(--accent)] text-[var(--on-accent)]"
                        : "border border-[var(--border)] text-[var(--dim)]"
                    }`}
                    onClick={() => setShortcutTarget(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <input
                aria-label="Filter shortcut targets"
                placeholder="Filter…"
                value={shortcutSearch}
                onChange={(e) => setShortcutSearch(e.target.value)}
                className="mt-2 w-full rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--text)] outline-none focus:border-[var(--accent)]"
              />
              <input
                {...FIELDS.createDrawerItem.text}
                aria-label="Shortcut label (optional)"
                placeholder="Label (optional — defaults to its name)…"
                value={addText}
                onChange={(e) => setAddText(e.target.value)}
                className="mt-2 w-full rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--text)] outline-none focus:border-[var(--accent)]"
              />
              <div className="mt-2 flex max-h-52 flex-col gap-0.5 overflow-y-auto overscroll-contain">
                {shortcutTargets.map((target) => (
                  <button
                    key={`${target.targetType}:${target.targetRef}`}
                    type="button"
                    aria-label={`Add sidebar shortcut ${target.label}`}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm text-[var(--text)]"
                    disabled={createItem.isPending}
                    onClick={() =>
                      createItem.mutate({
                        kind: "shortcut",
                        text: addText.trim() || target.label,
                        targetType: target.targetType,
                        targetRef: target.targetRef,
                        icon: addIcon || target.icon,
                      })
                    }
                  >
                    <target.Icon
                      size={15}
                      className="shrink-0 text-[var(--dim)]"
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1 truncate">
                      {target.label}
                    </span>
                    <Plus size={14} className="shrink-0 text-[var(--accent)]" />
                  </button>
                ))}
                {shortcutTargets.length === 0 && (
                  <p className="px-2 py-1.5 text-sm text-[var(--dim)]">
                    Nothing matches — clear the filter or pick another type.
                  </p>
                )}
              </div>
              <p className="mb-1 mt-2 text-xs font-medium text-[var(--dim)]">
                Icon
              </p>
              {iconPicker(addIcon, setAddIcon, "Shortcut")}
              <p className="mt-1 text-[11px] text-[var(--dim)]">
                Tap a target to add it. Space shortcuts launch the space,
                chat shortcuts open the thread, section shortcuts jump
                there, button shortcuts run that action.
              </p>
            </div>
          )}
          {addError && (
            <p role="alert" className="mt-1 text-sm" style={{ color: "var(--danger)" }}>
              {addError}
            </p>
          )}
          <div className="mt-2 flex gap-2">
            {addKind !== "shortcut" && (
              <button
                type="submit"
                aria-label="Add this item to the sidebar"
                className={primaryBtn}
                disabled={createItem.isPending}
              >
                {createItem.isPending ? "Adding…" : "Add"}
              </button>
            )}
            <button
              type="button"
              aria-label="Cancel adding a sidebar item"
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
          className="mx-2 mb-2 max-h-[55dvh] overflow-y-auto overscroll-contain rounded-[var(--radius)] border border-[var(--accent)] bg-[var(--raised)] p-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (
              (editKind === "text" || editKind === "shortcut") &&
              !editText.trim()
            ) {
              setEditError("Write the label text first.");
              return;
            }
            updateItem.mutate();
          }}
        >
          <p className="mb-2 text-sm font-semibold text-[var(--text)]">
            Edit sidebar item
          </p>
          {editKind !== "shortcut" &&
            kindButtons(editKind, setEditKind, "Make it")}
          {(editKind === "text" || editKind === "shortcut") && (
            <input
              {...FIELDS.updateDrawerItem.text}
              aria-label="Sidebar label text"
              placeholder="Label text…"
              value={editText}
              onChange={(e) => setEditText(e.target.value)}
              className="mt-2 w-full rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--text)] outline-none focus:border-[var(--accent)]"
            />
          )}
          {editKind === "shortcut" && (
            <>
              <p className="mb-1 mt-2 text-xs font-medium text-[var(--dim)]">
                Icon
              </p>
              {iconPicker(editIcon, setEditIcon, "Shortcut")}
            </>
          )}
          {editError && (
            <p role="alert" className="mt-1 text-sm" style={{ color: "var(--danger)" }}>
              {editError}
            </p>
          )}
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="submit"
              aria-label="Save sidebar item"
              className={primaryBtn}
              disabled={updateItem.isPending}
            >
              {updateItem.isPending ? "Saving…" : "Save"}
            </button>
            <button
              type="button"
              aria-label="Delete this sidebar item"
              className={ghostBtn}
              disabled={deleteItem.isPending}
              onClick={() => deleteItem.mutate(editingId)}
            >
              Delete
            </button>
            <button
              type="button"
              aria-label="Cancel editing sidebar item"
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
          allItems={orderedEntries}
          getId={(entry) => entry.id}
          getLabel={entryLabel}
          onCommitOrder={async (ids) => {
            // Splice visible order into the full order so hidden
            // entries keep their places for re-adding.
            const fullIds = orderedEntries.map((entry) => entry.id);
            const subset = new Set(ids);
            let i = 0;
            const full = fullIds.map((id) =>
              subset.has(id) ? (ids[i++] ?? id) : id,
            );
            try {
              await api.setLayoutOrder({ group: "items:drawer", ids: full });
              hub.refresh();
            } catch (e) {
              hub.notice(
                e instanceof Error ? e.message : "Reorder failed.",
              );
              throw e;
            }
          }}
          toggle
          rootClassName="flex min-h-0 flex-1 flex-col gap-1 px-2"
          className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto pb-3"
          itemClassName={(entry) => (entry.type === "footer" ? "mt-auto" : "")}
          renderItem={renderEntry}
        />
        <p className="px-3 pb-2 pt-1 text-[11px] text-[var(--dim)]">
          Long-press any entry to reorganise — Muse and Space entries mix
          freely. Pencil edits the sidebar: remove or re-add anything,
          + adds buttons, shortcuts, labels and dividers.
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
