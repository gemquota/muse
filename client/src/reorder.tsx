// Long-press to reorganise, shared by both drawers (main menu + threads).
//
// Long-press a row (quick tap still activates it; movement before the
// press fires is scroll intent and stands down) to enter reorganise
// mode and drag the row among its siblings in the same gesture. The
// dragged row is a fixed clone following the pointer; its slot is a
// placeholder that moves through the order live. Releasing commits via
// the caller's onCommit and stays in reorganise mode (Done exits, as
// does Escape). In reorganise mode dragging starts on movement, row
// clicks are suppressed, and ↑/↓ buttons give a keyboard path.
//
// Rows are identified by (group, id): dragging only reorders within a
// group — a menu group, a folder's siblings, a thread's siblings.
// The hook holds an optimistic order per group until the caller's base
// order catches up (or the commit fails, which reverts).

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { Check, ChevronDown, ChevronUp } from "lucide-react";

export type ReorderId = string | number;

const LONG_PRESS_MS = 380;

interface PressState {
  id: ReorderId;
  group: string;
  pointerId: number;
  startX: number;
  startY: number;
  rect: { left: number; top: number; width: number; height: number };
  grabDX: number;
  grabDY: number;
  timer: number | null;
  activated: boolean;
  initialIds: ReorderId[];
  currentIds: ReorderId[];
  preview: ReactNode;
  scrollEl: HTMLElement | null;
}

interface DragView {
  id: ReorderId;
  group: string;
  x: number;
  y: number;
  width: number;
  height: number;
  preview: ReactNode;
}

export interface RowSpec {
  id: ReorderId;
  group: string;
  /** Current sibling ids in display order (base order for this group). */
  ids: ReorderId[];
  preview: ReactNode;
  disabled?: boolean;
}

export interface LongPressReorder {
  arranging: boolean;
  setArranging: (v: boolean) => void;
  draggingId: ReorderId | null;
  draggingGroup: string | null;
  /** Display order for a group: optimistic override reconciled with base. */
  orderFor: (group: string, baseIds: ReorderId[]) => ReorderId[];
  /** Spread onto the row element. */
  rowProps: (spec: RowSpec) => Record<string, unknown>;
  /** Keyboard/button move within a group; commits like a drag. */
  move: (group: string, ids: ReorderId[], id: ReorderId, delta: number) => void;
  /** Fixed clone of the dragged row; render once inside the drawer. */
  dragClone: ReactNode;
}

export function useLongPressReorder({
  enabled = true,
  onCommit,
}: {
  enabled?: boolean;
  onCommit: (group: string, ids: ReorderId[]) => Promise<void> | void;
}): LongPressReorder {
  const [arranging, setArrangingState] = useState(false);
  const [dragView, setDragView] = useState<DragView | null>(null);
  const [overrides, setOverrides] = useState<Record<string, ReorderId[]>>({});

  const arrangingRef = useRef(false);
  const pressRef = useRef<PressState | null>(null);
  const overridesRef = useRef(overrides);
  overridesRef.current = overrides;
  const baseOrdersRef = useRef<Record<string, ReorderId[]>>({});
  const suppressClickUntilRef = useRef(0);
  const commitTimersRef = useRef<Record<string, number>>({});
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const setArranging = useCallback((v: boolean) => {
    arrangingRef.current = v;
    setArrangingState(v);
  }, []);

  const setOverride = useCallback((group: string, ids: ReorderId[] | null) => {
    setOverrides((prev) => {
      if (ids === null) {
        if (!(group in prev)) return prev;
        const next = { ...prev };
        delete next[group];
        return next;
      }
      return { ...prev, [group]: ids };
    });
  }, []);

  const orderFor = useCallback(
    (group: string, baseIds: ReorderId[]): ReorderId[] => {
      baseOrdersRef.current[group] = baseIds;
      const override = overrides[group];
      if (!override) return baseIds;
      const present = new Set(baseIds.map(String));
      const kept = override.filter((id) => present.has(String(id)));
      const keptKeys = new Set(kept.map(String));
      return [...kept, ...baseIds.filter((id) => !keptKeys.has(String(id)))];
    },
    [overrides],
  );

  // Base order caught up with a committed override: drop the override so
  // later base changes (new chat, sync) flow through again.
  useEffect(() => {
    for (const [group, override] of Object.entries(overrides)) {
      const base = baseOrdersRef.current[group];
      if (base && base.map(String).join(",") === override.map(String).join(",")) {
        setOverride(group, null);
      }
    }
  }, [overrides, setOverride]);

  const commit = useCallback(
    (group: string, ids: ReorderId[], initialIds: ReorderId[]) => {
      if (ids.map(String).join(",") === initialIds.map(String).join(",")) return;
      setOverride(group, ids);
      const existing = commitTimersRef.current[group];
      if (existing) window.clearTimeout(existing);
      // Safety net: if the base order never matches (filtered subset),
      // release the override rather than pinning a stale order forever.
      commitTimersRef.current[group] = window.setTimeout(
        () => setOverride(group, null),
        10000,
      );
      Promise.resolve(onCommitRef.current(group, ids)).catch(() => {
        // Commit failed (caller surfaces the error): revert the order.
        setOverride(group, null);
      });
    },
    [setOverride],
  );

  const move = useCallback(
    (group: string, ids: ReorderId[], id: ReorderId, delta: number) => {
      const from = ids.findIndex((x) => String(x) === String(id));
      const to = from + delta;
      if (from < 0 || to < 0 || to >= ids.length) return;
      const next = [...ids];
      next.splice(from, 1);
      next.splice(to, 0, id);
      commit(group, next, ids);
    },
    [commit],
  );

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
      setArranging(true);
      suppressClickUntilRef.current = Date.now() + 600;
      document.addEventListener("touchmove", blockScroll, { passive: false });
      if (navigator.vibrate) navigator.vibrate(15);
      setOverride(press.group, press.currentIds);
      setDragView({
        id: press.id,
        group: press.group,
        x: press.rect.left,
        y: press.rect.top,
        width: press.rect.width,
        height: press.rect.height,
        preview: press.preview,
      });
    },
    [blockScroll, setArranging, setOverride],
  );

  const endPress = useCallback(() => {
    const press = pressRef.current;
    pressRef.current = null;
    document.removeEventListener("touchmove", blockScroll);
    if (!press) return;
    if (press.timer !== null) window.clearTimeout(press.timer);
    if (!press.activated) return;
    suppressClickUntilRef.current = Date.now() + 400;
    setDragView(null);
    commit(press.group, press.currentIds, press.initialIds);
  }, [blockScroll, commit]);

  // Window-level tracking: the pointer can leave the row mid-gesture.
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const press = pressRef.current;
      if (!press || e.pointerId !== press.pointerId) return;
      const dx = e.clientX - press.startX;
      const dy = e.clientY - press.startY;
      if (!press.activated) {
        const dist = Math.hypot(dx, dy);
        if (arrangingRef.current && dist > 6) {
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
      setDragView((current) =>
        current
          ? { ...current, x: e.clientX - press.grabDX, y: e.clientY - press.grabDY }
          : current,
      );
      // Edge auto-scroll so long lists/modules reorder in one drag:
      // the nearest reorder scroller (drawers), else the page itself.
      const scrollEl = press.scrollEl;
      if (scrollEl) {
        const sRect = scrollEl.getBoundingClientRect();
        if (e.clientY < sRect.top + 56) scrollEl.scrollTop -= 14;
        else if (e.clientY > sRect.bottom - 56) scrollEl.scrollTop += 14;
      } else if (e.clientY < 90) {
        window.scrollBy(0, -14);
      } else if (e.clientY > window.innerHeight - 110) {
        window.scrollBy(0, 14);
      }
      // The pointer is usually over a nested reorderable (a row inside
      // a module): walk up until an ancestor belongs to this group.
      let probe: HTMLElement | null =
        document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      let under: HTMLElement | null = null;
      while (probe) {
        const candidate = probe.closest<HTMLElement>("[data-reorder-id]");
        if (!candidate) break;
        if (candidate.dataset.reorderGroup === press.group) {
          under = candidate;
          break;
        }
        probe = candidate.parentElement;
      }
      if (!under) return;
      const overId = under.dataset.reorderId;
      if (!overId || overId === String(press.id)) return;
      const without = press.currentIds.filter((x) => String(x) !== String(press.id));
      const targetIndex = without.findIndex((x) => String(x) === overId);
      if (targetIndex < 0) return;
      const tRect = under.getBoundingClientRect();
      // Grids/wrapped rows insert by column within the same row band;
      // plain vertical lists insert by row midpoint.
      const parentStyle = under.parentElement
        ? getComputedStyle(under.parentElement)
        : null;
      const horizontal =
        parentStyle !== null &&
        (parentStyle.display === "grid" ||
          (parentStyle.display === "flex" &&
            parentStyle.flexDirection.startsWith("row")));
      const centreY = tRect.top + tRect.height / 2;
      const after = horizontal
        ? Math.abs(e.clientY - centreY) <= tRect.height / 2
          ? e.clientX > tRect.left + tRect.width / 2
          : e.clientY > centreY
        : e.clientY > centreY;
      const insertAt = targetIndex + (after ? 1 : 0);
      const next = [
        ...without.slice(0, insertAt),
        press.id,
        ...without.slice(insertAt),
      ];
      if (next.map(String).join(",") !== press.currentIds.map(String).join(",")) {
        press.currentIds = next;
        setOverride(press.group, next);
      }
    };
    const onUp = (e: PointerEvent) => {
      const press = pressRef.current;
      if (!press || e.pointerId !== press.pointerId) return;
      endPress();
    };
    const onCancel = (e: PointerEvent) => {
      const press = pressRef.current;
      if (!press || e.pointerId !== press.pointerId) return;
      // Commit what the user had already dragged to; reverting on a
      // browser scroll-takeover felt like the gesture "didn't work".
      endPress();
    };
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };
  }, [activate, endPress, setOverride]);

  // Escape exits reorganise mode before it closes the drawer.
  useEffect(() => {
    if (!arranging) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setArranging(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [arranging, setArranging]);

  const rowProps = useCallback(
    (spec: RowSpec): Record<string, unknown> => ({
      "data-reorder-id": String(spec.id),
      "data-reorder-group": spec.group,
      onPointerDown: (e: ReactPointerEvent) => {
        if (!enabledRef.current || spec.disabled) return;
        if (e.pointerType === "mouse" && e.button !== 0) return;
        if (pressRef.current) return;
        const target = e.target as HTMLElement;
        // ↑/↓ controls never start a drag; small icon buttons (info,
        // edit, expand…) only drag once already reorganising. Tiles run
        // their own gesture engine, so a press on a tile never also
        // starts dragging the module around it.
        if (target.closest("[data-reorder-control]")) return;
        if (target.closest("[data-tile-id]")) return;
        if (
          !arrangingRef.current &&
          target.closest("[data-reorder-ignore], input, select, textarea")
        ) {
          return;
        }
        const el = e.currentTarget as HTMLElement;
        const rect = el.getBoundingClientRect();
        const ids = orderFor(spec.group, spec.ids);
        const press: PressState = {
          id: spec.id,
          group: spec.group,
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
          grabDX: e.clientX - rect.left,
          grabDY: e.clientY - rect.top,
          timer: null,
          activated: false,
          initialIds: ids,
          currentIds: ids,
          preview: spec.preview,
          scrollEl: el.closest<HTMLElement>("[data-reorder-scroll]"),
        };
        pressRef.current = press;
        // Innermost reorderable wins: a row press must not also arm
        // the module wrapper around it (separate hook instances).
        e.stopPropagation();
        if (!arrangingRef.current) {
          press.timer = window.setTimeout(() => activate(press), LONG_PRESS_MS);
        }
      },
      onClickCapture: (e: React.MouseEvent) => {
        const target = e.target as HTMLElement;
        if (target.closest("[data-reorder-control]")) return;
        if (arrangingRef.current || Date.now() < suppressClickUntilRef.current) {
          e.preventDefault();
          e.stopPropagation();
        }
      },
      onContextMenu: (e: React.MouseEvent) => {
        if (enabledRef.current && !spec.disabled) e.preventDefault();
      },
      onDragStart: (e: React.DragEvent) => e.preventDefault(),
    }),
    [activate, orderFor],
  );

  const dragClone = dragView ? (
    <div
      aria-hidden
      className="pointer-events-none fixed z-50 rounded-lg bg-[var(--raised)] opacity-95 shadow-2xl ring-1 ring-[var(--accent)]"
      style={{
        left: dragView.x,
        top: dragView.y,
        width: dragView.width,
        minHeight: dragView.height,
      }}
    >
      {dragView.preview}
    </div>
  ) : null;

  return {
    arranging,
    setArranging,
    draggingId: dragView?.id ?? null,
    draggingGroup: dragView?.group ?? null,
    orderFor,
    rowProps,
    move,
    dragClone,
  };
}

/** Bar shown while reorganising: what to do + Done. */
export function ReorderBar({
  label,
  hint,
  onDone,
}: {
  label: string;
  hint: string;
  onDone: () => void;
}) {
  return (
    <div
      className="mx-2 mb-2 flex items-center gap-2 rounded-[var(--radius)] border border-[var(--accent)] bg-[var(--surface)] px-3 py-2"
      role="group"
      aria-label={`Reorganise ${label}`}
    >
      <span className="min-w-0 flex-1 text-xs font-semibold text-[var(--text)]">
        Reorganising — {hint}
      </span>
      <button
        type="button"
        aria-label={`Done reorganising ${label}`}
        className="flex shrink-0 items-center gap-1 rounded-full bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--on-accent)]"
        onClick={onDone}
      >
        <Check size={13} /> Done
      </button>
    </div>
  );
}

/** ↑/↓ move buttons shown on a row while reorganising (keyboard path). */
export function ReorderMoveButtons({
  label,
  canMoveUp,
  canMoveDown,
  onMoveUp,
  onMoveDown,
}: {
  label: string;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
}) {
  const btn =
    "flex h-8 w-7 items-center justify-center rounded-full border border-[var(--border)] text-[var(--text)] disabled:opacity-30";
  return (
    <span className="flex shrink-0 items-center gap-1" data-reorder-control>
      <button
        type="button"
        aria-label={`Move ${label} up`}
        className={btn}
        disabled={!canMoveUp}
        onClick={onMoveUp}
      >
        <ChevronUp size={14} />
      </button>
      <button
        type="button"
        aria-label={`Move ${label} down`}
        className={btn}
        disabled={!canMoveDown}
        onClick={onMoveDown}
      >
        <ChevronDown size={14} />
      </button>
    </span>
  );
}
