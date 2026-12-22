import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { useMutation } from "@tanstack/react-query";
import {
  Archive,
  ArrowLeft,
  ArrowRight,
  Check,
  Info,
  LayoutGrid,
  List,
  Maximize2,
  Move,
  Pin,
  Play,
  Settings,
} from "lucide-react";
import { api } from "./api";
import {
  KIND_META,
  NodeGlyph,
  folderPath,
  metaNum,
  metaStr,
  nodeArt,
  playLabel,
  playNode,
  tileShows,
  tileSize,
  timeAgo,
  useHub,
  type Node,
} from "./shared";

// ------------------------------------------------------------ view toggle

export type ViewMode = "grid" | "list";

export function useViewMode(key: string, fallback: ViewMode): [ViewMode, (v: ViewMode) => void] {
  const [view, setView] = useState<ViewMode>(() => {
    try {
      const v = localStorage.getItem(`muse-view-${key}`);
      return v === "grid" || v === "list" ? v : fallback;
    } catch {
      return fallback;
    }
  });
  const set = useCallback(
    (v: ViewMode) => {
      setView(v);
      try {
        localStorage.setItem(`muse-view-${key}`, v);
      } catch {
        // storage unavailable; view just won't persist
      }
    },
    [key],
  );
  return [view, set];
}

export function ViewToggle({
  view,
  onChange,
  label,
}: {
  view: ViewMode;
  onChange: (v: ViewMode) => void;
  label: string;
}) {
  return (
    <div
      className="flex shrink-0 overflow-hidden rounded-full border border-[var(--border)]"
      role="group"
      aria-label={`${label} view`}
    >
      <button
        type="button"
        aria-label={`${label}: grid view`}
        aria-pressed={view === "grid"}
        className={`px-2.5 py-1.5 ${view === "grid" ? "bg-[var(--accent)] text-[var(--on-accent)]" : "text-[var(--dim)]"}`}
        onClick={() => onChange("grid")}
      >
        <LayoutGrid size={15} />
      </button>
      <button
        type="button"
        aria-label={`${label}: list view`}
        aria-pressed={view === "list"}
        className={`px-2.5 py-1.5 ${view === "list" ? "bg-[var(--accent)] text-[var(--on-accent)]" : "text-[var(--dim)]"}`}
        onClick={() => onChange("list")}
      >
        <List size={15} />
      </button>
    </div>
  );
}

// --------------------------------------------------------------- tile grid
//
// Long-press anywhere on a tile (including its buttons — a quick tap still
// clicks them) to enter arrange mode and drag it to a new position.
// Resizing is the handle at the tile's bottom-right corner: it appears
// in arrange mode as a real grabbable button (touch-action:none, drag
// to resize, arrow keys when focused). Long-pressing the corner itself
// also enters resize directly. There are no +/- size buttons. An
// explicit Arrange button + move buttons cover anyone who can't
// long-press. Order and size persist server-side; local order/size are
// held until the server state catches up so tiles never snap back.
//
// Gesture engine notes (why the first version failed on the moto):
// - The old handler ignored presses starting on buttons, which is most of
//   a tile's surface, so long-press usually never started.
// - Drag used transform on the in-flow tile while live-reordering moved
//   its grid slot, so the tile jumped away from the finger. Now the
//   dragged tile is a fixed clone following the pointer and its slot is
//   a placeholder that moves through the order.
// - Move/up are tracked on window, not the tile, and scrolling is blocked
//   with a non-passive touchmove preventDefault once a gesture activates
//   (touch-action:none on tiles would make the page unscrollable).

export interface TileItem {
  id: number;
  w: number;
  h: number;
}

interface PressState {
  id: number;
  pointerId: number;
  startX: number;
  startY: number;
  mode: "drag" | "resize";
  /** Grabbed the visible handle in arrange mode: movement resizes at
   *  once. A corner press outside arrange mode must long-press first,
   *  so a scroll starting in the corner still scrolls. */
  immediateResize: boolean;
  startW: number;
  startH: number;
  rect: { left: number; top: number; width: number; height: number };
  grabDX: number;
  grabDY: number;
  timer: number | null;
  activated: boolean;
  cellW: number;
  cellH: number;
}

interface DragView {
  id: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

const COL_SPAN: Record<number, string> = {
  1: "col-span-1",
  2: "col-span-2",
  3: "col-span-2 sm:col-span-3",
  4: "col-span-2 sm:col-span-3 lg:col-span-4",
};
const ROW_SPAN: Record<number, string> = {
  1: "row-span-1",
  2: "row-span-2",
  3: "row-span-3",
};
const LONG_PRESS_MS = 360;
const RESIZE_PRESS_MS = 300;
/** Bottom-right corner zone that long-presses into resize; matches the
 *  visible handle's hit area in arrange mode. */
const HANDLE_ZONE = 44;

export function TileGrid<T extends TileItem>({
  items,
  view,
  arrange = true,
  onReorder,
  onResize,
  renderTile,
  label,
}: {
  items: T[];
  view: ViewMode;
  arrange?: boolean;
  onReorder: (ids: number[]) => void;
  onResize: (item: T, w: number, h: number) => void;
  renderTile: (item: T, ctx: { w: number; h: number; arranging: boolean }) => ReactNode;
  label: string;
}) {
  const [arranging, setArranging] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [order, setOrderState] = useState<number[] | null>(null);
  const [dragView, setDragView] = useState<DragView | null>(null);
  const [resizeView, setResizeView] = useState<{ id: number; w: number; h: number } | null>(null);
  const [pendingSizes, setPendingSizes] = useState<Record<number, { w: number; h: number }>>({});

  const containerRef = useRef<HTMLDivElement>(null);
  const pressRef = useRef<PressState | null>(null);
  const orderRef = useRef<number[] | null>(null);
  const initialOrderRef = useRef<number[]>([]);
  const arrangingRef = useRef(false);
  const itemsRef = useRef(items);
  const viewRef = useRef(view);
  const suppressClickUntilRef = useRef(0);
  const orderTimeoutRef = useRef<number | null>(null);
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);
  const callbacksRef = useRef({ onReorder, onResize });
  itemsRef.current = items;
  viewRef.current = view;
  callbacksRef.current = { onReorder, onResize };

  const setOrder = useCallback((ids: number[] | null) => {
    orderRef.current = ids;
    setOrderState(ids);
  }, []);

  const setArrangingBoth = useCallback((v: boolean) => {
    arrangingRef.current = v;
    setArranging(v);
  }, []);

  const byId = new Map(items.map((i) => [i.id, i]));
  const ordered: T[] = order
    ? [
        ...order.map((id) => byId.get(id)).filter((i): i is T => Boolean(i)),
        ...items.filter((i) => !order.includes(i.id)),
      ]
    : items;

  // Server order caught up with our optimistic order: drop the override.
  useEffect(() => {
    if (order && items.map((i) => i.id).join(",") === order.join(",")) {
      setOrder(null);
    }
  }, [items, order, setOrder]);

  // Server size caught up: drop optimistic size overrides.
  useEffect(() => {
    setPendingSizes((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const item of items) {
        const pending = next[item.id];
        if (pending && pending.w === item.w && pending.h === item.h) {
          delete next[item.id];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [items]);

  const sizeOf = useCallback(
    (item: T): { w: number; h: number } => {
      if (resizeView && resizeView.id === item.id) return { w: resizeView.w, h: resizeView.h };
      return pendingSizes[item.id] ?? { w: item.w, h: item.h };
    },
    [resizeView, pendingSizes],
  );

  const commitOrder = useCallback(
    (ids: number[]) => {
      setOrder(ids);
      callbacksRef.current.onReorder(ids);
      if (orderTimeoutRef.current !== null) window.clearTimeout(orderTimeoutRef.current);
      // Safety net: if the server order never matches (filtered subset),
      // release the override after a while instead of pinning stale order.
      orderTimeoutRef.current = window.setTimeout(() => setOrder(null), 10000);
    },
    [setOrder],
  );

  const commitResize = useCallback((item: T, w: number, h: number) => {
    setPendingSizes((prev) => ({ ...prev, [item.id]: { w, h } }));
    callbacksRef.current.onResize(item, w, h);
    window.setTimeout(() => {
      setPendingSizes((prev) => {
        if (!prev[item.id]) return prev;
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
    }, 10000);
  }, []);

  const currentIds = useCallback((): number[] => {
    const ids = orderRef.current ?? itemsRef.current.map((i) => i.id);
    const present = new Set(itemsRef.current.map((i) => i.id));
    return [
      ...ids.filter((id) => present.has(id)),
      ...itemsRef.current.map((i) => i.id).filter((id) => !ids.includes(id)),
    ];
  }, []);

  const moveBy = (id: number, delta: number) => {
    const ids = currentIds();
    const from = ids.indexOf(id);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= ids.length) return;
    ids.splice(from, 1);
    ids.splice(to, 0, id);
    commitOrder(ids);
  };

  // ---------------------------------------------------------- gestures

  const blockScroll = useCallback((e: TouchEvent) => {
    e.preventDefault();
  }, []);

  const activate = useCallback(
    (press: PressState) => {
      if (press.activated) return;
      press.activated = true;
      if (press.timer !== null) {
        window.clearTimeout(press.timer);
        press.timer = null;
      }
      setArrangingBoth(true);
      setSelectedId(press.id);
      suppressClickUntilRef.current = Date.now() + 600;
      document.addEventListener("touchmove", blockScroll, { passive: false });
      if (navigator.vibrate) navigator.vibrate(15);
      const container = containerRef.current;
      if (press.mode === "drag") {
        initialOrderRef.current = currentIds();
        setOrder(initialOrderRef.current);
        if (container) {
          const cRect = container.getBoundingClientRect();
          setDragView({
            id: press.id,
            x: press.rect.left - cRect.left,
            y: press.rect.top - cRect.top,
            width: press.rect.width,
            height: press.rect.height,
          });
        }
      } else {
        setResizeView({ id: press.id, w: press.startW, h: press.startH });
      }
    },
    [blockScroll, currentIds, setArrangingBoth, setOrder],
  );

  const endPress = useCallback(
    (commit: boolean) => {
      const press = pressRef.current;
      pressRef.current = null;
      document.removeEventListener("touchmove", blockScroll);
      if (!press) return;
      if (press.timer !== null) window.clearTimeout(press.timer);
      if (!press.activated) return;
      suppressClickUntilRef.current = Date.now() + 400;
      if (press.mode === "drag") {
        setDragView(null);
        const ids = orderRef.current;
        if (commit && ids && ids.join(",") !== initialOrderRef.current.join(",")) {
          commitOrder(ids);
        }
      } else {
        setResizeView((current) => {
          if (commit && current && (current.w !== press.startW || current.h !== press.startH)) {
            const item = itemsRef.current.find((i) => i.id === press.id);
            if (item) commitResize(item, current.w, current.h);
          }
          return null;
        });
      }
    },
    [blockScroll, commitOrder, commitResize],
  );

  // Window-level tracking: the pointer can leave the tile mid-gesture.
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const press = pressRef.current;
      if (!press || e.pointerId !== press.pointerId) return;
      lastPointerRef.current = { x: e.clientX, y: e.clientY };
      const dx = e.clientX - press.startX;
      const dy = e.clientY - press.startY;
      if (!press.activated) {
        const dist = Math.hypot(dx, dy);
        if (press.immediateResize && dist > 4) {
          activate(press);
        } else if (press.mode === "drag" && arrangingRef.current && dist > 6) {
          activate(press);
        } else if (dist > 12) {
          // Scroll intent before the long-press fired: stand down.
          if (press.timer !== null) window.clearTimeout(press.timer);
          pressRef.current = null;
          return;
        } else {
          return;
        }
      }
      e.preventDefault();
      if (press.mode === "drag") {
        const container = containerRef.current;
        if (container) {
          const cRect = container.getBoundingClientRect();
          setDragView({
            id: press.id,
            x: e.clientX - cRect.left - press.grabDX,
            y: e.clientY - cRect.top - press.grabDY,
            width: press.rect.width,
            height: press.rect.height,
          });
        }
        // Edge auto-scroll so long lists can be reordered in one drag.
        if (e.clientY < 90) window.scrollBy(0, -14);
        else if (e.clientY > window.innerHeight - 110) window.scrollBy(0, 14);
        const under = document
          .elementFromPoint(e.clientX, e.clientY)
          ?.closest<HTMLElement>("[data-tile-id]");
        const overId = under ? Number(under.dataset.tileId) : NaN;
        if (Number.isFinite(overId) && overId !== press.id && under && container?.contains(under)) {
          const ids = currentIds();
          const from = ids.indexOf(press.id);
          const to = ids.indexOf(overId);
          if (from >= 0 && to >= 0 && from !== to) {
            ids.splice(from, 1);
            ids.splice(to, 0, press.id);
            setOrder(ids);
          }
        }
      } else {
        // Handle drag: the first span change lands after ~35% of a cell
        // (half a phone-width cell felt like the handle did nothing),
        // then one span per cell after that.
        const steps = (delta: number, cell: number) =>
          delta >= 0
            ? Math.floor((delta + cell * 0.65) / cell)
            : -Math.floor((-delta + cell * 0.65) / cell);
        const w = Math.min(4, Math.max(1, press.startW + steps(dx, press.cellW + 8)));
        const h = Math.min(3, Math.max(1, press.startH + steps(dy, press.cellH + 8)));
        setResizeView((current) =>
          current && current.id === press.id && current.w === w && current.h === h
            ? current
            : { id: press.id, w, h },
        );
      }
    };
    const onUp = (e: PointerEvent) => {
      const press = pressRef.current;
      if (!press || e.pointerId !== press.pointerId) return;
      endPress(true);
    };
    const onCancel = (e: PointerEvent) => {
      const press = pressRef.current;
      if (!press || e.pointerId !== press.pointerId) return;
      // Commit what the user had already dragged to; reverting on a
      // browser scroll-takeover felt like the gesture "didn't work".
      endPress(true);
    };
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };
  }, [activate, currentIds, endPress, setOrder]);

  const onTilePointerDown = (
    e: ReactPointerEvent,
    item: T,
    opts?: { forceResize?: boolean; tileEl?: HTMLElement },
  ) => {
    if (!arrange) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (pressRef.current) return;
    // A tile press is the tile's gesture; don't let an enclosing
    // long-press module wrapper arm its own drag from the same press.
    e.stopPropagation();
    const el = opts?.tileEl ?? (e.currentTarget as HTMLElement);
    const rect = el.getBoundingClientRect();
    const size = sizeOf(item);
    // Resize starts from the bottom-right handle only: grabbing the
    // visible handle in arrange mode, or long-pressing that corner
    // (which is where the handle appears). The corner check overrides
    // whatever button sits under it — that override is the fix: the
    // old grip was pointer-events-none over tile buttons, and presses
    // on buttons were classified as drags, so resize never started.
    const onHandle = Boolean(
      opts?.forceResize ||
        (e.target as HTMLElement).closest("[data-resize-handle]"),
    );
    const inCorner =
      e.clientX >= rect.right - HANDLE_ZONE &&
      e.clientY >= rect.bottom - HANDLE_ZONE;
    const mode: PressState["mode"] = onHandle || inCorner ? "resize" : "drag";

    const container = containerRef.current;
    let cellW = rect.width / Math.max(1, size.w);
    let cellH = view === "grid" ? 132 : 56;
    if (container && view === "grid") {
      const cols = getComputedStyle(container).gridTemplateColumns.split(" ").length;
      cellW = (container.clientWidth - (cols - 1) * 8) / Math.max(1, cols);
    } else if (container) {
      cellW = container.clientWidth / 2;
    }
    if (view === "grid") cellH = rect.height / Math.max(1, size.h);

    const press: PressState = {
      id: item.id,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      mode,
      immediateResize: mode === "resize" && arrangingRef.current && onHandle,
      startW: size.w,
      startH: size.h,
      rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      grabDX: e.clientX - rect.left,
      grabDY: e.clientY - rect.top,
      timer: null,
      activated: false,
      cellW,
      cellH,
    };
    pressRef.current = press;
    lastPointerRef.current = { x: e.clientX, y: e.clientY };
    if (arranging) {
      // Tap selects; movement drags/resizes (handled in onMove).
      setSelectedId(item.id);
    } else {
      press.timer = window.setTimeout(
        () => activate(press),
        mode === "resize" ? RESIZE_PRESS_MS : LONG_PRESS_MS,
      );
    }
  };

  const selected = ordered.find((i) => i.id === selectedId) ?? null;
  const selectedSize = selected ? sizeOf(selected) : null;
  const dragItem = dragView ? (byId.get(dragView.id) ?? null) : null;

  return (
    <div className="relative">
      {arrange && !arranging && (
        <div className="mb-1 flex justify-end">
          <button
            type="button"
            aria-label={`Arrange ${label}: drag to reorder, drag the bottom-right handle to resize`}
            className="flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-medium text-[var(--dim)]"
            onClick={() => {
              setArrangingBoth(true);
              setSelectedId((prev) => prev ?? ordered[0]?.id ?? null);
            }}
          >
            <Move size={12} /> Arrange
          </button>
        </div>
      )}
      {arranging && (
        <div
          className="mb-2 flex flex-wrap items-center gap-1.5 rounded-[var(--radius)] border border-[var(--accent)] bg-[var(--surface)] px-3 py-2"
          role="group"
          aria-label={`Arrange ${label}`}
        >
          <span className="text-xs font-semibold text-[var(--text)]">
            Arranging — drag tiles to reorder; grab the handle at a tile's
            bottom-right corner and drag to resize
          </span>
          {selected && selectedSize && (
            <>
              <button
                type="button"
                aria-label="Move selected earlier"
                className="rounded-full border border-[var(--border)] p-1.5 text-[var(--text)]"
                onClick={() => moveBy(selected.id, -1)}
              >
                <ArrowLeft size={14} />
              </button>
              <button
                type="button"
                aria-label="Move selected later"
                className="rounded-full border border-[var(--border)] p-1.5 text-[var(--text)]"
                onClick={() => moveBy(selected.id, 1)}
              >
                <ArrowRight size={14} />
              </button>
              <span className="font-mono2 text-[11px] text-[var(--dim)]">
                {selectedSize.w}×{selectedSize.h}
              </span>
            </>
          )}
          <button
            type="button"
            aria-label="Done arranging"
            className="ml-auto flex items-center gap-1 rounded-full bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--on-accent)]"
            onClick={() => {
              setArrangingBoth(false);
              setSelectedId(null);
            }}
          >
            <Check size={13} /> Done
          </button>
        </div>
      )}

      <div
        ref={containerRef}
        className={
          view === "grid"
            ? "relative grid grid-flow-row-dense grid-cols-2 gap-2 [grid-auto-rows:8.25rem] sm:grid-cols-3 lg:grid-cols-4"
            : "relative flex flex-col gap-2"
        }
        role="list"
        aria-label={label}
      >
        {ordered.map((item) => {
          const { w, h } = sizeOf(item);
          const isDragged = dragView?.id === item.id;
          const isResizing = resizeView?.id === item.id;
          return (
            <div
              key={item.id}
              role="listitem"
              data-tile-id={item.id}
              className={`tile-press relative select-none ${
                view === "grid" ? `${COL_SPAN[w] ?? "col-span-1"} ${ROW_SPAN[h] ?? "row-span-1"}` : ""
              } ${
                arranging && selectedId === item.id ? "tile-selected" : ""
              } ${isDragged ? "opacity-35 saturate-50" : ""}`}
              style={view === "list" ? { minHeight: 76 + (h - 1) * 56 } : undefined}
              onPointerDown={(e) => onTilePointerDown(e, item)}
              onDragStart={(e) => e.preventDefault()}
              onContextMenu={(e) => {
                if (arrange) e.preventDefault();
              }}
              onClickCapture={(e) => {
                if (Date.now() < suppressClickUntilRef.current) {
                  e.preventDefault();
                  e.stopPropagation();
                }
              }}
            >
              {renderTile(item, { w, h, arranging })}
              {arrange && arranging && !isDragged && (
                <button
                  type="button"
                  data-resize-handle
                  aria-label={`Resize tile, currently ${w} by ${h}. Drag to resize, or focus and use arrow keys.`}
                  title="Drag to resize"
                  className={`absolute bottom-0 right-0 z-20 flex h-11 w-11 cursor-nwse-resize touch-none items-end justify-end rounded-tl-2xl p-2 shadow ${
                    isResizing
                      ? "bg-[var(--text)] text-[var(--bg)]"
                      : "bg-[var(--accent)] text-[var(--on-accent)]"
                  }`}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    const tileEl =
                      (e.currentTarget as HTMLElement).closest<HTMLElement>(
                        "[data-tile-id]",
                      ) ?? undefined;
                    onTilePointerDown(e, item, { forceResize: true, tileEl });
                  }}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                  }}
                  onKeyDown={(e) => {
                    const next =
                      e.key === "ArrowRight"
                        ? { w: Math.min(4, w + 1), h }
                        : e.key === "ArrowLeft"
                          ? { w: Math.max(1, w - 1), h }
                          : e.key === "ArrowDown"
                            ? { w, h: Math.min(3, h + 1) }
                            : e.key === "ArrowUp"
                              ? { w, h: Math.max(1, h - 1) }
                              : null;
                    if (!next) return;
                    e.preventDefault();
                    setSelectedId(item.id);
                    if (next.w !== w || next.h !== h) {
                      commitResize(item, next.w, next.h);
                    }
                  }}
                >
                  <Maximize2 size={16} aria-hidden />
                </button>
              )}
              {isResizing && (
                <span
                  aria-hidden
                  className="font-mono2 pointer-events-none absolute left-1/2 top-2 z-20 -translate-x-1/2 rounded-full bg-[var(--text)] px-2.5 py-1 text-xs font-bold text-[var(--bg)] shadow"
                >
                  {w}×{h}
                </span>
              )}
            </div>
          );
        })}

        {dragView && dragItem && (
          <div
            aria-hidden
            className="pointer-events-none absolute z-30 rotate-1 opacity-95 shadow-2xl"
            style={{
              left: dragView.x,
              top: dragView.y,
              width: dragView.width,
              height: dragView.height,
            }}
          >
            {renderTile(dragItem, { ...sizeOf(dragItem), arranging: true })}
          </div>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------- node tile

export function statusLabel(node: Node): string {
  if (node.kind === "connector") {
    return node.status === "connected"
      ? "connected"
      : node.status === "not-connected"
        ? "not connected"
        : "not checked";
  }
  return node.status;
}

export function launchState(node: Node): "pending" | "surfaced" | "failed" | "" {
  if (node.kind !== "space") return "";
  const state = metaStr(node, "launchState");
  const at = metaStr(node, "launchAt");
  // A pending launch older than 10 minutes is stale, not live.
  if (state === "pending" && at && Date.now() - new Date(at).getTime() > 10 * 60 * 1000) {
    return "";
  }
  return state === "pending" || state === "surfaced" || state === "failed" ? state : "";
}

export function TileButtons({ node, compact = false }: { node: Node; compact?: boolean }) {
  const hub = useHub();
  const [playing, setPlaying] = useState(false);
  const launch = launchState(node);
  const btn = `flex items-center justify-center rounded-full ${
    compact ? "h-8 w-8" : "h-9 w-9"
  } bg-[var(--raised)]/90 text-[var(--text)] shadow-sm backdrop-blur`;
  return (
    <span className="flex shrink-0 items-center gap-1">
      <button
        type="button"
        aria-label={playLabel(node)}
        className={`${btn} !bg-[var(--accent)] text-[var(--on-accent)]`}
        disabled={playing || launch === "pending"}
        onClick={(e) => {
          e.stopPropagation();
          setPlaying(true);
          void playNode(hub, node).finally(() => setPlaying(false));
        }}
      >
        {launch === "pending" ? (
          <span className="pending-dot text-[13px] font-bold" aria-hidden>
            ●
          </span>
        ) : launch === "failed" ? (
          <span className="text-[13px] font-bold" aria-hidden>
            !
          </span>
        ) : (
          <Play size={compact ? 14 : 16} fill="currentColor" />
        )}
      </button>
      <button
        type="button"
        aria-label={`Details for ${node.title}`}
        className={btn}
        onClick={(e) => {
          e.stopPropagation();
          hub.openNode(node);
        }}
      >
        <Info size={compact ? 14 : 16} />
      </button>
      <button
        type="button"
        aria-label={`Edit ${node.title}`}
        className={btn}
        onClick={(e) => {
          e.stopPropagation();
          hub.editNode(node);
        }}
      >
        <Settings size={compact ? 14 : 16} />
      </button>
    </span>
  );
}

function IconBadge({ node, size }: { node: Node; size: number }) {
  const { iconImg } = nodeArt(node);
  if (iconImg) {
    return (
      <img
        src={iconImg}
        alt=""
        loading="lazy"
        className="shrink-0 rounded-lg object-cover shadow"
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <span
      className="flex shrink-0 items-center justify-center rounded-lg bg-[var(--raised)] shadow"
      style={{ width: size, height: size }}
      aria-hidden
    >
      <NodeGlyph node={node} size={Math.round(size * 0.55)} />
    </span>
  );
}

export function NodeTile({
  node,
  w,
  h,
  view,
  showFolder = true,
}: {
  node: Node;
  w: number;
  h: number;
  view: ViewMode;
  showFolder?: boolean;
}) {
  const hub = useHub();
  const { thumb } = nodeArt(node);
  // List rows are wide enough for thumbnail + icon badge even at 1x1.
  const shows = view === "list" ? tileShows(node, Math.max(w, 2), h) : tileShows(node, w, h);
  const big = w >= 2 && h >= 2;
  const progress = node.kind === "goal" ? metaNum(node, "progress") : 0;
  const milestones = hub.state.milestones.filter((m) => m.nodeId === node.id);
  const branches =
    node.kind === "chat"
      ? hub.state.nodes.filter(
          (n) => n.kind === "chat" && metaNum(n, "branchOf") === node.id,
        ).length
      : 0;
  const status = statusLabel(node);

  const metaLine = (
    <span className="font-mono2 flex flex-wrap gap-x-2.5 gap-y-0.5 text-[11px] text-[var(--dim)]">
      <span>{KIND_META[node.kind].label}</span>
      {node.kind === "space" && (metaStr(node, "slug") || node.externalKey) && (
        <span>
          {metaStr(node, "slug") || node.externalKey}
          {metaStr(node, "host") ? ` · ${metaStr(node, "host")}` : ""}
        </span>
      )}
      {node.kind === "space" && launchState(node) && (
        <span
          style={{
            color:
              launchState(node) === "failed"
                ? "var(--danger)"
                : launchState(node) === "surfaced"
                  ? "var(--teal)"
                  : "var(--accent)",
          }}
        >
          open {launchState(node)}
        </span>
      )}
      {node.kind === "chat" && metaStr(node, "peer") && (
        <span style={{ color: "var(--teal)" }}>peer · {metaStr(node, "peerLabel") || metaStr(node, "peer")}</span>
      )}
      {node.kind === "chat" && !metaStr(node, "peer") && node.externalKey?.startsWith("muse-chat:") && (
        <span style={{ color: "var(--teal)" }}>
          linked{metaStr(node, "linkedTitle") && metaStr(node, "linkedTitle") !== node.title ? ` · ${metaStr(node, "linkedTitle")}` : " · two-way"}
        </span>
      )}
      {node.kind === "chat" && !metaStr(node, "peer") && !node.externalKey?.startsWith("muse-chat:") && (
        <span
          style={
            metaStr(node, "linkState") === "pending"
              ? { color: "var(--accent)" }
              : metaStr(node, "linkState") === "failed"
                ? { color: "var(--danger)" }
                : undefined
          }
        >
          {metaStr(node, "linkState") === "pending"
            ? "linking…"
            : metaStr(node, "linkState") === "failed"
              ? "link failed · local-only"
              : "local-only"}
        </span>
      )}
      {node.kind === "chat" && metaNum(node, "queuedCount") > 0 && (
        <span style={{ color: "var(--accent)" }}>
          {metaNum(node, "queuedCount")} queued to send
        </span>
      )}
      {status && <span>{status}</span>}
      {branches > 0 && <span>{branches} branch{branches === 1 ? "" : "es"}</span>}
      {node.kind === "goal" && milestones.length > 0 && (
        <span>
          {milestones.filter((m) => m.done).length}/{milestones.length} milestones
        </span>
      )}
      {showFolder && node.folderId !== null && (
        <span className="truncate">{folderPath(hub.state.folders, node.folderId)}</span>
      )}
      <span>{timeAgo(node.updatedAt)}</span>
    </span>
  );

  const progressBar = node.kind === "goal" && (
    <span className="block h-1.5 overflow-hidden rounded-full bg-[var(--border)]">
      <span
        className="block h-full rounded-full"
        style={{
          width: `${Math.min(100, Math.max(0, progress))}%`,
          background: "#4ade80",
        }}
      />
    </span>
  );

  const open = () => (node.kind === "chat" ? hub.openChat(node.id) : hub.openNode(node));

  if (view === "list") {
    return (
      <article
        className={`flex h-full items-stretch gap-3 overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-2.5 ${
          node.archived ? "opacity-60 saturate-50" : ""
        }`}
      >
        <button
          type="button"
          aria-label={node.kind === "chat" ? `Open chat ${node.title}` : `Expand details for ${node.title}`}
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
          onClick={open}
        >
          {shows.thumb && thumb ? (
            <span className="relative shrink-0">
              <img
                src={thumb}
                alt=""
                loading="lazy"
                className="h-14 w-20 rounded-lg object-cover"
              />
              {shows.icon && (
                <span className="absolute -bottom-1.5 -right-1.5">
                  <IconBadge node={node} size={24} />
                </span>
              )}
            </span>
          ) : (
            <IconBadge node={node} size={48} />
          )}
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5">
              {node.pinned && <Pin size={12} className="shrink-0 text-[var(--accent)]" fill="currentColor" />}
              <span className="font-display truncate text-[15px] font-semibold text-[var(--text)]">
                {node.title}
              </span>
              {node.archived && (
                <span className="font-mono2 flex shrink-0 items-center gap-0.5 rounded-full border border-[var(--border)] px-1.5 py-px text-[9px] uppercase text-[var(--dim)]">
                  <Archive size={9} /> archived
                </span>
              )}
            </span>
            {node.body && h >= 1 && (
              <span className={`mt-0.5 block text-sm text-[var(--dim)] ${h >= 2 ? "line-clamp-3" : "line-clamp-1"}`}>
                {node.body}
              </span>
            )}
            <span className="mt-0.5 block">{metaLine}</span>
            {progressBar && <span className="mt-1.5 block">{progressBar}</span>}
          </span>
        </button>
        <span className="flex items-center pr-1">
          <TileButtons node={node} compact />
        </span>
      </article>
    );
  }

  // Grid tile. Small = icon-led; larger = thumbnail-led with icon badge.
  return (
    <article
      className={`relative flex h-full flex-col overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] ${
        node.archived ? "opacity-60 saturate-50" : ""
      }`}
    >
      {shows.thumb && thumb ? (
        <button
          type="button"
          aria-label={node.kind === "chat" ? `Open chat ${node.title}` : `Expand details for ${node.title}`}
          className="relative block min-h-0 flex-1 text-left"
          onClick={open}
        >
          <img
            src={thumb}
            alt=""
            loading="lazy"
            className="absolute inset-0 h-full w-full object-cover object-top"
          />
          <span className="absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-black/45 to-transparent" aria-hidden />
          {shows.icon && (
            <span className="absolute bottom-1.5 left-1.5">
              <IconBadge node={node} size={big ? 36 : 28} />
            </span>
          )}
        </button>
      ) : (
        <button
          type="button"
          aria-label={node.kind === "chat" ? `Open chat ${node.title}` : `Expand details for ${node.title}`}
          className="flex min-h-0 flex-1 items-center justify-start pl-5"
          onClick={open}
          style={{
            background: `linear-gradient(150deg, ${KIND_META[node.kind].color}26, transparent 65%)`,
          }}
        >
          <IconBadge node={node} size={big ? 72 : w >= 2 || h >= 2 ? 56 : 48} />
        </button>
      )}
      <span className="absolute right-1.5 top-1.5 z-10">
        <TileButtons node={node} compact />
      </span>
      <div className="shrink-0 px-2.5 pb-2 pt-1.5">
        <div>
          <button
            type="button"
            aria-label={node.kind === "chat" ? `Open chat ${node.title}` : `Expand details for ${node.title}`}
            className="block w-full min-w-0 text-left"
            onClick={open}
          >
            <span className="flex items-center gap-1">
              {node.pinned && <Pin size={11} className="shrink-0 text-[var(--accent)]" fill="currentColor" />}
              <span className={`font-display font-semibold leading-tight text-[var(--text)] ${big ? "text-base" : "truncate text-[13px]"}`}>
                {node.title}
              </span>
            </span>
            {node.archived && (
              <span className="font-mono2 mt-0.5 inline-flex items-center gap-0.5 rounded-full border border-[var(--border)] px-1.5 py-px text-[9px] uppercase text-[var(--dim)]">
                <Archive size={9} /> archived
              </span>
            )}
          </button>
        </div>
        {(big || h >= 2) && node.body && (
          <p className={`mt-1 text-xs text-[var(--dim)] ${big ? "line-clamp-3" : "line-clamp-2"}`}>
            {node.body}
          </p>
        )}
        {(w >= 2 || h >= 2) && <div className="mt-1">{metaLine}</div>}
        {progressBar && <div className="mt-1.5">{progressBar}</div>}
        {node.kind === "connector" && (
          <span
            className="font-mono2 mt-1 inline-flex items-center gap-1 text-[10px]"
            style={{
              color:
                node.status === "connected"
                  ? "var(--teal)"
                  : node.status === "not-connected"
                    ? "var(--danger)"
                    : "var(--dim)",
            }}
          >
            <span
              className="inline-block h-1.5 w-1.5 rounded-full"
              style={{ background: "currentColor" }}
              aria-hidden
            />
            {status}
            {metaStr(node, "statusAsOf") ? ` · ${metaStr(node, "statusAsOf")}` : ""}
          </span>
        )}
      </div>
    </article>
  );
}

// ------------------------------------------------- node collection helpers

export type SortMode = "manual" | "recent" | "az" | "status";

export function sortNodes(nodes: Node[], mode: SortMode): Node[] {
  const arr = [...nodes];
  if (mode === "az") return arr.sort((a, b) => a.title.localeCompare(b.title));
  if (mode === "recent")
    return arr.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  if (mode === "status")
    return arr.sort(
      (a, b) =>
        a.status.localeCompare(b.status) || a.title.localeCompare(b.title),
    );
  // manual: once anything has a sort position, positions rule; before
  // that, pinned-then-recent (the server order) stands.
  if (arr.some((n) => n.sort > 0)) {
    return arr.sort(
      (a, b) =>
        (a.sort || Number.MAX_SAFE_INTEGER) - (b.sort || Number.MAX_SAFE_INTEGER) ||
        b.updatedAt.localeCompare(a.updatedAt),
    );
  }
  return arr;
}

export function useNodeTileActions() {
  const hub = useHub();
  const reorder = useMutation({
    mutationFn: (ids: number[]) => api.reorderNodes({ ids }),
    onSuccess: hub.refresh,
    onError: (e) => hub.notice(e instanceof Error ? e.message : "Reorder failed."),
  });
  const resize = useMutation({
    mutationFn: (args: { node: Node; w: number; h: number }) =>
      api.setNodeTile({ id: args.node.id, tileW: args.w, tileH: args.h }),
    onSuccess: hub.refresh,
    onError: (e) => hub.notice(e instanceof Error ? e.message : "Resize failed."),
  });
  return {
    onReorder: (ids: number[]) => reorder.mutate(ids),
    onResizeNode: (node: Node, w: number, h: number) => resize.mutate({ node, w, h }),
  };
}

export function nodeTileItems(nodes: Node[]): Array<{ id: number; w: number; h: number; node: Node }> {
  return nodes.map((node) => ({ id: node.id, ...tileSize(node), node }));
}
