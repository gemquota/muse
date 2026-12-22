import { createContext, useContext, useEffect, type ReactNode } from "react";
import {
  Atom,
  BookMarked,
  Bot,
  Brain,
  Bug,
  Calendar,
  Camera,
  Car,
  ClipboardList,
  Coffee,
  Database,
  Dumbbell,
  Fish,
  Flame,
  FlaskConical,
  Folder,
  FolderTree,
  Gamepad2,
  Globe,
  Hash,
  Heart,
  Home,
  Leaf,
  Lightbulb,
  Mail,
  MessageCircle,
  MessagesSquare,
  Microscope,
  Moon,
  Mountain,
  Music,
  Plane,
  Plug,
  Rocket,
  Rss,
  Settings,
  Shapes,
  Shield,
  ShoppingBag,
  Star,
  Sun,
  Target,
  Telescope,
  Users,
  Wallet,
  Waves,
  Wrench,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { ApiResponse } from "./api";
import { api } from "./api";
import { SPACE_ART } from "./assets/spaceArt";

export type State = ApiResponse<typeof api, "getState">;
export type Node = State["nodes"][number];
export type FolderT = State["folders"][number];
export type FeedItem = State["feedItems"][number];
export type Milestone = State["milestones"][number];
export type Kind = Node["kind"];
export type Section =
  | "home"
  | "main-chat"
  | "chat"
  | "side-chats"
  | "network"
  | "channels"
  | "spaces"
  | "feed"
  | "ideas"
  | "goals"
  | "connectors"
  | "library"
  | "files"
  | "organise"
  | "work"
  | "settings";

export const KIND_META: Record<Kind, { label: string; plural: string; icon: LucideIcon; color: string }> = {
  space: { label: "Space", plural: "Spaces", icon: Shapes, color: "#e8a33d" },
  chat: { label: "Chat", plural: "Chats", icon: MessagesSquare, color: "#7dd3fc" },
  idea: { label: "Idea", plural: "Ideas", icon: Lightbulb, color: "#facc15" },
  goal: { label: "Goal", plural: "Goals", icon: Target, color: "#4ade80" },
  connector: { label: "Connector", plural: "Connectors", icon: Plug, color: "#c084fc" },
  library: { label: "Library", plural: "Library", icon: BookMarked, color: "#f472b6" },
  feed_topic: { label: "Feed topic", plural: "Feed topics", icon: Rss, color: "#2dd4bf" },
};

export const SECTION_META: Array<{ id: Section; label: string; icon: LucideIcon }> = [
  { id: "home", label: "Home", icon: Home },
  { id: "main-chat", label: "Main Chat", icon: MessageCircle },
  { id: "chat", label: "All Chats", icon: MessagesSquare },
  { id: "side-chats", label: "Side Chats", icon: MessagesSquare },
  { id: "network", label: "Muse Network", icon: Users },
  { id: "channels", label: "Channels", icon: Hash },
  { id: "spaces", label: "Spaces", icon: Shapes },
  { id: "feed", label: "Feed", icon: Rss },
  { id: "ideas", label: "Ideas", icon: Lightbulb },
  { id: "goals", label: "Goals", icon: Target },
  { id: "connectors", label: "Connectors", icon: Plug },
  { id: "library", label: "Library", icon: BookMarked },
  { id: "files", label: "Files", icon: FolderTree },
  { id: "organise", label: "Folders", icon: Folder },
  { id: "work", label: "Work", icon: ClipboardList },
  { id: "settings", label: "Settings", icon: Settings },
];

export function parseMeta(node: Node): Record<string, unknown> {
  try {
    const v = JSON.parse(node.meta) as unknown;
    return v && typeof v === "object" && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function metaStr(node: Node, key: string): string {
  const v = parseMeta(node)[key];
  return typeof v === "string" ? v : "";
}

export function metaNum(node: Node, key: string): number {
  const v = parseMeta(node)[key];
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

export function timeAgo(iso: string): string {
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return "";
  const mins = Math.max(0, Math.round((Date.now() - then) / 60000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString("en-AU", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function folderPath(folders: FolderT[], folderId: number | null): string {
  if (folderId === null) return "Unfiled";
  const byId = new Map(folders.map((f) => [f.id, f]));
  const parts: string[] = [];
  let cur: FolderT | undefined = byId.get(folderId);
  let guard = 0;
  while (cur && guard < 50) {
    parts.unshift(cur.name);
    cur = cur.parentId !== null ? byId.get(cur.parentId) : undefined;
    guard += 1;
  }
  return parts.join(" / ") || "Unfiled";
}

export function descendantFolderIds(folders: FolderT[], rootId: number): Set<number> {
  const out = new Set<number>([rootId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of folders) {
      if (f.parentId !== null && out.has(f.parentId) && !out.has(f.id)) {
        out.add(f.id);
        grew = true;
      }
    }
  }
  return out;
}

export interface Hub {
  state: State;
  section: Section;
  go: (section: Section, folderId?: number | null) => void;
  /** Opens the main side drawer (phone overlay; a rail on desktop). */
  openDrawer: () => void;
  openFolderId: number | null;
  openChat: (chatId: number) => void;
  /** ⓘ details view. */
  openNode: (node: Node) => void;
  /** ⚙ edit view (icon, display, size, fields). */
  editNode: (node: Node) => void;
  createIn: (kind: Kind, folderId?: number | null) => void;
  createFolderIn: (parentId: number | null) => void;
  editFolder: (folder: FolderT) => void;
  notice: (msg: string) => void;
  refresh: () => void;
}

export const HubContext = createContext<Hub | null>(null);

export function useHub(): Hub {
  const hub = useContext(HubContext);
  if (!hub) throw new Error("useHub outside provider");
  return hub;
}

export function Chip({ children, color }: { children: ReactNode; color?: string }) {
  return (
    <span
      className="font-mono2 inline-flex items-center gap-1 rounded-full border border-[var(--border)] px-2 py-0.5 text-[11px] text-[var(--dim)]"
      style={color ? { color, borderColor: color } : undefined}
    >
      {children}
    </span>
  );
}

export function EmptyState({
  title,
  body,
  actionLabel,
  onAction,
}: {
  title: string;
  body: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="rounded-[var(--radius)] border border-dashed border-[var(--border)] px-5 py-8 text-center">
      <p className="font-display text-base font-semibold text-[var(--text)]">{title}</p>
      <p className="mx-auto mt-1 max-w-sm text-sm text-[var(--dim)]">{body}</p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-4 rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--on-accent)]"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export function Sheet({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-black/55 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className="max-h-[88dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-[var(--surface)] p-5 pb-safe sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="font-display text-lg font-bold text-[var(--text)]">{title}</h2>
          <button
            type="button"
            aria-label={`Close ${title}`}
            onClick={onClose}
            className="rounded-full border border-[var(--border)] px-3 py-1 text-sm text-[var(--dim)]"
          >
            Done
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export const inputCls =
  "w-full rounded-xl border border-[var(--border)] bg-[var(--raised)] px-3 py-2 text-base text-[var(--text)] outline-none focus:border-[var(--accent)]";
export const labelCls = "mb-1 block text-xs font-semibold uppercase tracking-wide text-[var(--dim)]";
export const primaryBtn =
  "rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-50";
export const ghostBtn =
  "rounded-full border border-[var(--border)] px-3 py-1.5 text-sm text-[var(--text)] disabled:opacity-50";

export function KindIcon({ kind, size = 16 }: { kind: Kind; size?: number }) {
  const Icon = KIND_META[kind].icon;
  return <Icon size={size} style={{ color: KIND_META[kind].color }} aria-hidden />;
}

// ---------------------------------------------------------- tile art/icons
//
// Every tile can show a thumbnail (fetched from the Space itself, or an
// uploaded image) and/or an icon (the Space's own icon, an uploaded
// image, or a chosen glyph). Display "auto" decides by tile size: small
// tiles show the icon, larger tiles show thumbnail + icon badge.

export const ICON_CHOICES: Record<string, LucideIcon> = {
  rocket: Rocket,
  brain: Brain,
  atom: Atom,
  bug: Bug,
  fish: Fish,
  leaf: Leaf,
  flame: Flame,
  waves: Waves,
  globe: Globe,
  telescope: Telescope,
  microscope: Microscope,
  flask: FlaskConical,
  bot: Bot,
  zap: Zap,
  target: Target,
  lightbulb: Lightbulb,
  star: Star,
  heart: Heart,
  music: Music,
  camera: Camera,
  gamepad: Gamepad2,
  database: Database,
  shield: Shield,
  wallet: Wallet,
  car: Car,
  plane: Plane,
  calendar: Calendar,
  mail: Mail,
  coffee: Coffee,
  dumbbell: Dumbbell,
  mountain: Mountain,
  sun: Sun,
  moon: Moon,
  shopping: ShoppingBag,
  wrench: Wrench,
};

export type DisplayMode = "auto" | "icon" | "thumb" | "both";

export function displayMode(node: Node): DisplayMode {
  const v = metaStr(node, "display");
  return v === "icon" || v === "thumb" || v === "both" ? v : "auto";
}

export function tileSize(node: Node): { w: number; h: number } {
  const w = Math.min(4, Math.max(1, Math.round(metaNum(node, "tileW") || 1)));
  const h = Math.min(3, Math.max(1, Math.round(metaNum(node, "tileH") || 1)));
  return { w, h };
}

export function nodeArt(node: Node): { thumb: string | null; iconImg: string | null } {
  const slug = metaStr(node, "slug") || node.externalKey || "";
  const bundled = node.kind === "space" && slug ? SPACE_ART[slug] : undefined;
  return {
    thumb: node.thumbUrl ?? bundled?.thumb ?? null,
    // Uploaded icon wins; a chosen glyph beats the fetched space icon.
    iconImg: node.iconUrl ?? (metaStr(node, "icon") ? null : bundled?.icon ?? null),
  };
}

/** The glyph shown when no icon image applies (chosen icon, else kind icon). */
export function NodeGlyph({ node, size = 20 }: { node: Node; size?: number }) {
  const chosen = ICON_CHOICES[metaStr(node, "icon")];
  const Icon = chosen ?? KIND_META[node.kind].icon;
  return <Icon size={size} style={{ color: KIND_META[node.kind].color }} aria-hidden />;
}

/**
 * What a tile of this size shows. Auto: 1×1 → icon only; anything bigger
 * with a thumbnail → thumbnail + icon badge; no thumbnail → icon.
 */
export function tileShows(
  node: Node,
  w: number,
  h: number,
): { thumb: boolean; icon: boolean } {
  const { thumb } = nodeArt(node);
  const mode = displayMode(node);
  if (mode === "icon") return { thumb: false, icon: true };
  if (mode === "thumb") return { thumb: Boolean(thumb), icon: !thumb };
  if (mode === "both") return { thumb: Boolean(thumb), icon: true };
  if (!thumb) return { thumb: false, icon: true };
  if (w === 1 && h === 1) return { thumb: false, icon: true };
  return { thumb: true, icon: true };
}

// --------------------------------------------------------------- play (▶)

export function playLabel(node: Node): string {
  switch (node.kind) {
    case "space":
      return `Open space ${node.title}`;
    case "chat":
      return `Open chat ${node.title}`;
    case "idea":
      return `Build idea ${node.title} with agent`;
    case "goal":
      return `Ask agent for the next step on ${node.title}`;
    case "connector":
      return `Ask agent to check and use ${node.title}`;
    case "library":
      return node.url ? `Open ${node.title}` : `Ask agent to summarise ${node.title}`;
    case "feed_topic":
      return `Refresh feed topic ${node.title}`;
  }
}

/** The ▶ action per kind: launch/open/start the thing itself. */
export async function playNode(hub: Hub, node: Node): Promise<void> {
  try {
    switch (node.kind) {
      case "chat":
        hub.openChat(node.id);
        return;
      case "space": {
        // Only real http(s) links open in-page. muse-shared:// and other
        // schemes are a platform act, not a page act (untested inside a
        // Space page), so those go through agent-mediated surfacing.
        if (/^https?:\/\//i.test(node.url)) {
          window.open(node.url, "_blank", "noopener");
          return;
        }
        hub.notice(
          `Opening ${node.title} — Muse is surfacing it in your main chat (tile shows pending → surfaced).`,
        );
        const r = await api.launchSpace({ id: node.id });
        hub.refresh();
        hub.notice(
          !r.ok
            ? `Couldn't open ${node.title}: ${r.error ?? "unknown error"}`
            : r.alreadyPending
              ? `${node.title} is already opening — watch your main chat for it to surface.`
              : `${node.title}: open pending — tap it in your main chat when it surfaces.`,
        );
        return;
      }
      case "idea": {
        const r = await api.startChatAbout({
          nodeId: node.id,
          prompt:
            "Build this. If it's a Space, create it; if it's code or a task, do the work and report what you made and where.",
          mode: "agent",
        });
        hub.openChat(r.chatId);
        hub.refresh();
        return;
      }
      case "goal": {
        const r = await api.startChatAbout({
          nodeId: node.id,
          prompt:
            "What's the single next concrete step on this goal? Do anything you can do yourself right now, and propose the rest as a work card if it needs my call.",
          mode: "agent",
        });
        hub.openChat(r.chatId);
        hub.refresh();
        return;
      }
      case "connector": {
        const r = await api.startChatAbout({
          nodeId: node.id,
          prompt: `Check whether the ${node.title} connector is actually connected and working, report the evidence, and update its status in the Muse hub if it has changed.`,
          mode: "agent",
        });
        hub.openChat(r.chatId);
        hub.refresh();
        return;
      }
      case "library": {
        if (node.url) {
          window.open(node.url, "_blank", "noopener");
          return;
        }
        const r = await api.startChatAbout({
          nodeId: node.id,
          prompt: "Summarise this library entry and tell me what's worth doing with it.",
          mode: "agent",
        });
        hub.openChat(r.chatId);
        hub.refresh();
        return;
      }
      case "feed_topic": {
        hub.notice(`Refreshing ${node.title}…`);
        const r = await api.refreshFeed({ topicId: node.id });
        hub.notice(
          r.errors.length
            ? `Refresh failed: ${r.errors.join("; ")}`
            : `${node.title}: ${r.added} new item${r.added === 1 ? "" : "s"}.`,
        );
        hub.refresh();
        return;
      }
    }
  } catch (e) {
    hub.notice(e instanceof Error ? e.message : "Play failed.");
  }
}
