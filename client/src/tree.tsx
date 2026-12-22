import { useMemo, useState } from "react";
import { ChevronRight, Folder, FolderOpen, Plus } from "lucide-react";
import {
  descendantFolderIds,
  tileSize,
  useHub,
  type FolderT,
  type Node,
} from "./shared";
import { NodeTile } from "./tiles";

export function flattenFolders(
  folders: FolderT[],
): Array<{ folder: FolderT; depth: number }> {
  const children = new Map<number | null, FolderT[]>();
  for (const f of folders) {
    const list = children.get(f.parentId) ?? [];
    list.push(f);
    children.set(f.parentId, list);
  }
  const out: Array<{ folder: FolderT; depth: number }> = [];
  const walk = (parentId: number | null, depth: number) => {
    for (const f of (children.get(parentId) ?? []).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      out.push({ folder: f, depth });
      walk(f.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

export function FolderPicker({
  value,
  onChange,
  label,
  excludeId,
}: {
  value: number | null;
  onChange: (folderId: number | null) => void;
  label: string;
  excludeId?: number;
}) {
  const { state } = useHub();
  const flat = flattenFolders(state.folders).filter(
    ({ folder }) =>
      excludeId === undefined ||
      !descendantFolderIds(state.folders, excludeId).has(folder.id),
  );
  return (
    <select
      aria-label={label}
      className="w-full rounded-xl border border-[var(--border)] bg-[var(--raised)] px-3 py-2 text-base text-[var(--text)]"
      value={value === null ? "" : String(value)}
      onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}
    >
      <option value="">Unfiled (top level)</option>
      {flat.map(({ folder, depth }) => (
        <option key={folder.id} value={folder.id}>
          {" ".repeat(depth)}
          {depth > 0 ? "└ " : ""}
          {folder.name}
        </option>
      ))}
    </select>
  );
}

export function NodeRow({ node, showFolder = true }: { node: Node; showFolder?: boolean }) {
  const { h } = tileSize(node);
  return <NodeTile node={node} w={1} h={h} view="list" showFolder={showFolder} />;
}

export function FolderTree({ compact: _compact = false }: { compact?: boolean }) {
  const hub = useHub();
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const counts = useMemo(() => {
    const map = new Map<number, number>();
    for (const f of hub.state.folders) {
      const ids = descendantFolderIds(hub.state.folders, f.id);
      map.set(
        f.id,
        hub.state.nodes.filter(
          (n) => !n.archived && n.folderId !== null && ids.has(n.folderId),
        ).length,
      );
    }
    return map;
  }, [hub.state]);
  const unfiled = hub.state.nodes.filter((n) => !n.archived && n.folderId === null).length;

  const renderLevel = (parentId: number | null, depth: number): React.ReactNode => {
    const level = hub.state.folders
      .filter((f) => f.parentId === parentId)
      .sort((a, b) => a.name.localeCompare(b.name));
    return level.map((folder) => {
      const hasChildren = hub.state.folders.some((f) => f.parentId === folder.id);
      const isOpen = expanded.has(folder.id);
      const isCurrent = hub.section === "organise" && hub.openFolderId === folder.id;
      return (
        <div key={folder.id}>
          <div
            className="group flex items-center gap-0.5 rounded-lg pr-1"
            style={{
              paddingLeft: depth * 14,
              background: isCurrent ? "var(--raised)" : undefined,
            }}
          >
            {hasChildren ? (
              <button
                type="button"
                aria-label={isOpen ? `Collapse folder ${folder.name}` : `Expand folder ${folder.name}`}
                className="p-1.5 text-[var(--dim)]"
                onClick={() =>
                  setExpanded((prev) => {
                    const next = new Set(prev);
                    if (next.has(folder.id)) next.delete(folder.id);
                    else next.add(folder.id);
                    return next;
                  })
                }
              >
                <ChevronRight
                  size={14}
                  style={{ transform: isOpen ? "rotate(90deg)" : undefined }}
                />
              </button>
            ) : (
              <span className="w-[26px] shrink-0" aria-hidden />
            )}
            <button
              type="button"
              aria-label={`Open folder ${folder.name}`}
              className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-left"
              onClick={() => hub.go("organise", folder.id)}
            >
              {isOpen ? (
                <FolderOpen size={16} style={{ color: folder.color || "var(--accent)" }} />
              ) : (
                <Folder size={16} style={{ color: folder.color || "var(--accent)" }} />
              )}
              <span className="truncate text-sm font-medium text-[var(--text)]">
                {folder.name}
              </span>
              <span className="font-mono2 text-[11px] text-[var(--dim)]">
                {counts.get(folder.id) ?? 0}
              </span>
            </button>
            <button
              type="button"
              aria-label={`New subfolder in ${folder.name}`}
              className="rounded-full p-1.5 text-[var(--dim)]"
              onClick={() => hub.createFolderIn(folder.id)}
            >
              <Plus size={14} />
            </button>
          </div>
          {isOpen && renderLevel(folder.id, depth + 1)}
        </div>
      );
    });
  };

  return (
    <div>
      <button
        type="button"
        aria-label="Open unfiled items"
        className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left"
        style={{
          background:
            hub.section === "organise" && hub.openFolderId === null
              ? "var(--raised)"
              : undefined,
        }}
        onClick={() => hub.go("organise", null)}
      >
        <Folder size={16} className="text-[var(--dim)]" />
        <span className="text-sm font-medium text-[var(--text)]">Unfiled</span>
        <span className="font-mono2 text-[11px] text-[var(--dim)]">{unfiled}</span>
      </button>
      {renderLevel(null, 0)}
      {hub.state.folders.length === 0 && (
        <p className="px-2 py-2 text-sm text-[var(--dim)]">
          No folders yet. Nest them as deep as you like — spaces, chats, goals,
          anything can live in them.
        </p>
      )}
      <button
        type="button"
        aria-label="Create top-level folder"
        className="mt-1 flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm font-medium text-[var(--accent)]"
        onClick={() => hub.createFolderIn(null)}
      >
        <Plus size={15} /> New folder
      </button>
    </div>
  );
}
