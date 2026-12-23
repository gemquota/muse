import { useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { ChevronRight, Folder, FolderOpen, GripVertical, Pencil, Plus, Trash2 } from "lucide-react";
import { api } from "./api";
import {
  ReorderBar,
  ReorderMoveButtons,
  useLongPressReorder,
  type LongPressReorder,
} from "./reorder";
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
    for (const f of (children.get(parentId) ?? []).sort(
      (a, b) => a.sort - b.sort || a.name.localeCompare(b.name),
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

export function FolderTree({
  compact: _compact = false,
  reorder: externalReorder,
  editable = false,
}: {
  compact?: boolean;
  /** Main drawer passes its shared hook; standalone trees (Organise)
   *  run their own so folders long-press-drag among siblings anywhere. */
  reorder?: LongPressReorder;
  /** Sidebar edit mode: each folder gets edit + delete (confirmed;
   *  contents move up a level, nothing inside is deleted). */
  editable?: boolean;
}) {
  const hub = useHub();
  const persistOrder = useMutation({
    mutationFn: async (args: { group: string; ids: Array<string | number> }) => {
      const parent = args.group.slice("folder:".length);
      await api.reorderFolders({
        parentId: parent === "root" ? null : Number(parent),
        ids: args.ids.map(Number),
      });
    },
    onSuccess: hub.refresh,
    onError: (e) =>
      hub.notice(e instanceof Error ? e.message : "Reorder failed."),
  });
  const internalReorder = useLongPressReorder({
    onCommit: async (group, ids) => {
      await persistOrder.mutateAsync({ group, ids });
    },
  });
  const reorder = externalReorder ?? internalReorder;
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const deleteFolder = useMutation({
    mutationFn: (id: number) => api.deleteFolder({ id }),
    onSuccess: () => {
      setConfirmDeleteId(null);
      hub.notice("Folder deleted — its contents moved up a level, nothing was deleted.");
      hub.refresh();
    },
    onError: (e) =>
      hub.notice(e instanceof Error ? e.message : "Folder delete failed."),
  });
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
    const sorted = hub.state.folders
      .filter((f) => f.parentId === parentId)
      .sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
    const group = `folder:${parentId ?? "root"}`;
    const orderedIds = reorder.orderFor(group, sorted.map((f) => f.id));
    const byId = new Map(sorted.map((f) => [f.id, f]));
    const level = orderedIds
      .map((id) => byId.get(Number(id)))
      .filter((f): f is FolderT => Boolean(f));
    return level.map((folder, index) => {
      const hasChildren = hub.state.folders.some((f) => f.parentId === folder.id);
      const isOpen = expanded.has(folder.id);
      const isCurrent = hub.section === "organise" && hub.openFolderId === folder.id;
      const isDragged =
        reorder.draggingGroup === group &&
        String(reorder.draggingId) === String(folder.id);
      return (
        <div key={folder.id}>
          <div
            {...reorder.rowProps({
                  id: folder.id,
                  group,
                  ids: orderedIds,
                  preview: (
                    <div className="flex items-center gap-2 px-3 py-2">
                      <GripVertical size={15} className="shrink-0 text-[var(--dim)]" />
                      <Folder
                        size={16}
                        style={{ color: folder.color || "var(--accent)" }}
                      />
                      <span className="truncate text-sm font-medium text-[var(--text)]">
                        {folder.name}
                      </span>
                    </div>
                  ),
                })}
            className={`tile-press group flex items-center gap-0.5 rounded-lg pr-1 ${isDragged ? "opacity-35 saturate-50" : ""}`}
            style={{
              paddingLeft: depth * 14,
              background: isCurrent ? "var(--raised)" : undefined,
            }}
          >
            {reorder.arranging && (
              <GripVertical size={15} className="shrink-0 text-[var(--dim)]" aria-hidden />
            )}
            {hasChildren ? (
              <button
                type="button"
                data-reorder-ignore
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
            {reorder.arranging ? (
              <ReorderMoveButtons
                label={`folder ${folder.name}`}
                canMoveUp={index > 0}
                canMoveDown={index < level.length - 1}
                onMoveUp={() => reorder.move(group, orderedIds, folder.id, -1)}
                onMoveDown={() => reorder.move(group, orderedIds, folder.id, 1)}
              />
            ) : editable ? (
              <>
                <button
                  type="button"
                  data-reorder-ignore
                  aria-label={`Edit folder ${folder.name}`}
                  title={`Edit folder ${folder.name}`}
                  className="rounded-full p-1.5 text-[var(--dim)]"
                  onClick={() => hub.editFolder(folder)}
                >
                  <Pencil size={14} />
                </button>
                <button
                  type="button"
                  data-reorder-ignore
                  aria-label={`Delete folder ${folder.name}`}
                  title={`Delete folder ${folder.name}`}
                  className="rounded-full p-1.5"
                  style={{ color: "var(--danger)" }}
                  onClick={() => setConfirmDeleteId(folder.id)}
                >
                  <Trash2 size={14} />
                </button>
              </>
            ) : (
              <button
                type="button"
                data-reorder-ignore
                aria-label={`New subfolder in ${folder.name}`}
                className="rounded-full p-1.5 text-[var(--dim)]"
                onClick={() => hub.createFolderIn(folder.id)}
              >
                <Plus size={14} />
              </button>
            )}
          </div>
          {editable && confirmDeleteId === folder.id && (
            <div
              className="mb-1 ml-6 flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--raised)] px-2.5 py-2"
              style={{ marginLeft: depth * 14 + 26 }}
            >
              <p className="w-full text-xs text-[var(--text)]">
                Delete folder “{folder.name}”? Its subfolders and filed
                items move up a level — nothing inside is deleted.
              </p>
              <button
                type="button"
                data-reorder-ignore
                aria-label={`Confirm delete folder ${folder.name}`}
                className="rounded-full px-3 py-1.5 text-xs font-semibold text-white"
                style={{ background: "var(--danger)" }}
                disabled={deleteFolder.isPending}
                onClick={() => deleteFolder.mutate(folder.id)}
              >
                {deleteFolder.isPending ? "Deleting…" : "Delete folder"}
              </button>
              <button
                type="button"
                data-reorder-ignore
                aria-label={`Keep folder ${folder.name}`}
                className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs text-[var(--dim)]"
                onClick={() => setConfirmDeleteId(null)}
              >
                Keep folder
              </button>
            </div>
          )}
          {isOpen && renderLevel(folder.id, depth + 1)}
        </div>
      );
    });
  };

  return (
    <div>
      {!externalReorder && reorder.arranging && (
        <ReorderBar
          label="folders"
          hint="drag folders among their siblings"
          onDone={() => reorder.setArranging(false)}
        />
      )}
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
      {!externalReorder && !reorder.arranging && hub.state.folders.length > 0 && (
        <p className="px-2 pt-2 text-[11px] text-[var(--dim)]">
          Long-press a folder to reorganise.
        </p>
      )}
      {!externalReorder && reorder.dragClone}
    </div>
  );
}
