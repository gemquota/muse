// Universal long-press reorganise: page modules and collections.
//
// Every major UI component module on a surface (Home's Work / Counts /
// Pinned / …, a section's toolbar / filters / list, Settings cards,
// drawer groups, Files panes, …) is wrapped in ReorderableModules, and
// every list/grid collection without its own order column (work items,
// count tiles, filter chips, file entries, …) in ReorderableList.
// Long-press any of them and drag to reorganise; order persists
// server-side in the meta table (`layout_order:<group>`, see
// setLayoutOrder) so it survives reloads and syncs. Collections with a
// real order (node/feed tiles, folders, threads, drawer entries) keep
// their existing engines and actions — this layer covers the rest.
//
// Nested gestures: the innermost reorderable wins a press (rows inside
// a module drag the row; the module's heading/frame drags the module),
// inputs never start a drag, and a quick tap still activates whatever
// was tapped. An explicit Reorganise toggle + ↑/↓ buttons cover
// keyboards and anyone who can't long-press.

import type { ReactNode } from "react";
import { ArrowUpDown, GripVertical } from "lucide-react";
import { api } from "./api";
import {
  ReorderBar,
  ReorderMoveButtons,
  useLongPressReorder,
  type ReorderId,
} from "./reorder";
import { useHub, type Hub } from "./shared";

/** Apply a stored layout order to a base-ordered list. Unknown stored
 *  ids drop out; items with no stored position keep base order, after
 *  the manual block (or before it with newFirst, for work where a new
 *  item must surface immediately). */
export function orderByLayout<T>(
  hub: Hub,
  group: string,
  items: T[],
  getId: (item: T) => string,
  opts?: { newFirst?: boolean },
): T[] {
  const stored = hub.state.layoutOrders[group];
  if (!stored || stored.length === 0) return items;
  const rank = new Map(stored.map((id, i) => [id, i]));
  const manual = items
    .filter((item) => rank.has(getId(item)))
    .sort((a, b) => (rank.get(getId(a)) ?? 0) - (rank.get(getId(b)) ?? 0));
  const fresh = items.filter((item) => !rank.has(getId(item)));
  return opts?.newFirst ? [...fresh, ...manual] : [...manual, ...fresh];
}

function useLayoutCommit(group: string, allIds: () => string[]) {
  const hub = useHub();
  return async (_group: string, ids: ReorderId[]) => {
    const visible = ids.map(String);
    const full = allIds();
    // Splice a reordered visible subset back into the full order so a
    // filtered/sliced list never rewrites hidden items' positions.
    const subset = new Set(visible);
    let i = 0;
    const next = full.map((id) => (subset.has(id) ? (visible[i++] ?? id) : id));
    for (const id of visible) if (!next.includes(id)) next.push(id);
    try {
      await api.setLayoutOrder({ group, ids: next });
      hub.refresh();
    } catch (e) {
      hub.notice(e instanceof Error ? e.message : "Reorder failed.");
      throw e;
    }
  };
}

function ArrangeToggle({
  label,
  arranging,
  onToggle,
}: {
  label: string;
  arranging: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="flex justify-end">
      <button
        type="button"
        aria-label={`Reorganise ${label}`}
        aria-pressed={arranging}
        title={`Reorganise ${label} (or long-press a component)`}
        className={`flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-medium ${
          arranging
            ? "bg-[var(--accent)] text-[var(--on-accent)]"
            : "text-[var(--dim)]"
        }`}
        onClick={onToggle}
      >
        <ArrowUpDown size={12} /> Reorganise
      </button>
    </div>
  );
}

export interface LayoutModule {
  id: string;
  label: string;
  node: ReactNode;
}

/** A surface's component modules, long-press-drag to reorganise. */
export function ReorderableModules({
  group,
  label,
  modules,
  className = "flex flex-col gap-5",
  toggle = true,
  moduleClassName,
  rootClassName = "flex flex-col gap-2",
}: {
  group: string;
  label: string;
  modules: Array<LayoutModule | null | false | undefined | "">;
  className?: string;
  toggle?: boolean;
  moduleClassName?: string | ((id: string) => string);
  rootClassName?: string;
}) {
  const hub = useHub();
  const present = modules.filter((m): m is LayoutModule => Boolean(m));
  const ordered = orderByLayout(hub, group, present, (m) => m.id);
  const commit = useLayoutCommit(group, () => ordered.map((m) => m.id));
  const reorder = useLongPressReorder({ onCommit: commit });
  const ids = reorder.orderFor(
    group,
    ordered.map((m) => m.id),
  );
  const byId = new Map(ordered.map((m) => [m.id, m]));
  const display = ids
    .map((id) => byId.get(String(id)))
    .filter((m): m is LayoutModule => Boolean(m));

  return (
    <div className={rootClassName}>
      {toggle && display.length > 1 && (
        <ArrangeToggle
          label={label}
          arranging={reorder.arranging}
          onToggle={() => reorder.setArranging(!reorder.arranging)}
        />
      )}
      {reorder.arranging && (
        <ReorderBar
          label={label}
          hint="drag modules to reorganise this page"
          onDone={() => reorder.setArranging(false)}
        />
      )}
      <div className={className} data-layout-group={group}>
        {display.map((mod, index) => {
          const isDragged =
            reorder.draggingGroup === group &&
            String(reorder.draggingId) === mod.id;
          return (
            <div
              key={mod.id}
              {...reorder.rowProps({
                id: mod.id,
                group,
                ids,
                preview: (
                  <div className="flex items-center gap-2 px-3 py-2.5">
                    <GripVertical size={15} className="shrink-0 text-[var(--dim)]" />
                    <span className="truncate text-sm font-semibold text-[var(--text)]">
                      {mod.label}
                    </span>
                  </div>
                ),
              })}
              className={`tile-press min-w-0 ${
                typeof moduleClassName === "function"
                  ? moduleClassName(mod.id)
                  : (moduleClassName ?? "")
              } ${
                reorder.arranging
                  ? "rounded-[var(--radius)] outline-dashed outline-1 outline-offset-4 outline-[var(--accent)]"
                  : ""
              } ${isDragged ? "opacity-35 saturate-50" : ""}`}
            >
              {reorder.arranging && (
                <div className="mb-1.5 flex items-center gap-1.5 px-0.5">
                  <GripVertical size={14} className="shrink-0 text-[var(--dim)]" aria-hidden />
                  <span className="min-w-0 flex-1 truncate text-xs font-semibold text-[var(--dim)]">
                    {mod.label}
                  </span>
                  <ReorderMoveButtons
                    label={`${mod.label} module`}
                    canMoveUp={index > 0}
                    canMoveDown={index < display.length - 1}
                    onMoveUp={() => reorder.move(group, ids, mod.id, -1)}
                    onMoveDown={() => reorder.move(group, ids, mod.id, 1)}
                  />
                </div>
              )}
              {mod.node}
            </div>
          );
        })}
      </div>
      {reorder.dragClone}
    </div>
  );
}

/** A list/grid collection, long-press-drag to reorganise. `allItems`
 *  is the unfiltered/un-sliced collection when `items` is a subset, so
 *  hidden items keep their positions. */
export function ReorderableList<T>({
  group,
  label,
  items,
  allItems,
  getId,
  getLabel,
  renderItem,
  className = "flex flex-col gap-2",
  itemClassName = "",
  newFirst = false,
  toggle = false,
  moveButtons = true,
  onCommitOrder,
  rootClassName = "flex flex-col gap-2",
}: {
  group: string;
  label: string;
  items: T[];
  allItems?: T[];
  getId: (item: T) => string;
  getLabel: (item: T) => string;
  renderItem: (item: T, arranging: boolean) => ReactNode;
  className?: string;
  itemClassName?: string | ((item: T) => string);
  rootClassName?: string;
  newFirst?: boolean;
  toggle?: boolean;
  moveButtons?: boolean;
  /** Custom persistence (e.g. folder sibling sort) instead of the
   *  stored layout order; caller passes items already ordered. */
  onCommitOrder?: (ids: string[]) => Promise<void> | void;
}) {
  const hub = useHub();
  const ordered = onCommitOrder
    ? items
    : orderByLayout(hub, group, items, getId, { newFirst });
  const fullOrdered = onCommitOrder
    ? (allItems ?? items)
    : orderByLayout(hub, group, allItems ?? items, getId, { newFirst });
  const storedCommit = useLayoutCommit(group, () => fullOrdered.map(getId));
  const commit = onCommitOrder
    ? async (_group: string, ids: ReorderId[]) => {
        await onCommitOrder(ids.map(String));
      }
    : storedCommit;
  const reorder = useLongPressReorder({ onCommit: commit });
  const ids = reorder.orderFor(
    group,
    ordered.map(getId),
  );
  const byId = new Map(ordered.map((item) => [getId(item), item]));
  const display = ids
    .map((id) => byId.get(String(id)))
    .filter((item): item is T => item !== undefined);

  return (
    <div className={rootClassName}>
      {toggle && display.length > 1 && (
        <ArrangeToggle
          label={label}
          arranging={reorder.arranging}
          onToggle={() => reorder.setArranging(!reorder.arranging)}
        />
      )}
      {reorder.arranging && (
        <ReorderBar
          label={label}
          hint="drag items to reorganise"
          onDone={() => reorder.setArranging(false)}
        />
      )}
      <div className={className} role="list" aria-label={label} data-layout-group={group}>
        {display.map((item, index) => {
          const id = getId(item);
          const isDragged =
            reorder.draggingGroup === group &&
            String(reorder.draggingId) === id;
          return (
            <div
              key={id}
              role="listitem"
              {...reorder.rowProps({
                id,
                group,
                ids,
                preview: (
                  <div className="flex items-center gap-2 px-3 py-2.5">
                    <GripVertical size={15} className="shrink-0 text-[var(--dim)]" />
                    <span className="truncate text-sm font-medium text-[var(--text)]">
                      {getLabel(item)}
                    </span>
                  </div>
                ),
              })}
              className={`tile-press relative min-w-0 ${
                typeof itemClassName === "function"
                  ? itemClassName(item)
                  : itemClassName
              } ${
                isDragged ? "opacity-35 saturate-50" : ""
              }`}
            >
              {renderItem(item, reorder.arranging)}
              {reorder.arranging && moveButtons && (
                <span className="absolute right-1 top-1 z-20 rounded-full bg-[var(--surface)]/95 shadow-sm">
                  <ReorderMoveButtons
                    label={getLabel(item)}
                    canMoveUp={index > 0}
                    canMoveDown={index < display.length - 1}
                    onMoveUp={() => reorder.move(group, ids, id, -1)}
                    onMoveDown={() => reorder.move(group, ids, id, 1)}
                  />
                </span>
              )}
            </div>
          );
        })}
      </div>
      {reorder.dragClone}
    </div>
  );
}
