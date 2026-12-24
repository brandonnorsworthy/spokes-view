import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { FocusEvent } from "react";

/** Lists shorter than this render every row, exactly as a plain list would. */
export const WINDOW_THRESHOLD = 120;

/** What to draw for a windowed list: a mounted row (by index) or a gap standing in for rows. */
export type WindowItem =
  { kind: "row"; index: number } | { kind: "spacer"; key: string; height: number };

export interface Range {
  /** First index to mount. */
  start: number;
  /** One past the last index to mount. */
  end: number;
}

/** Whether a list of `count` rows is long enough to draw only the rows near the screen. */
export function shouldWindow(count: number, threshold = WINDOW_THRESHOLD): boolean {
  return count >= threshold;
}

const at = (offsets: number[], i: number): number => offsets[i] ?? 0;

/** Row tops: `offsets[i]` is where row i starts and `offsets[count]` is the total height. */
export function prefixOffsets(count: number, heightOf: (index: number) => number): number[] {
  const offsets = [0];
  for (let i = 0; i < count; i++) offsets.push(at(offsets, i) + heightOf(i));
  return offsets;
}

/** The row covering the vertical position `y`, clamped to the first and last row. */
export function indexAtOffset(offsets: number[], y: number): number {
  const count = offsets.length - 1;
  if (count <= 0) return 0;
  let lo = 0;
  let hi = count - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (at(offsets, mid) <= y) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * The rows to mount for the visible band [top, bottom] (list-relative pixels), widened by
 * `overscan` each way.
 */
export function windowRange(
  offsets: number[],
  top: number,
  bottom: number,
  overscan: number,
): Range {
  const count = offsets.length - 1;
  if (count <= 0) return { start: 0, end: 0 };
  const start = indexAtOffset(offsets, top - overscan);
  const end = indexAtOffset(offsets, bottom + overscan) + 1;
  return { start, end: Math.max(end, start + 1) };
}

/**
 * The rows and gaps to render: every row in `range` plus each pinned row outside it, with a
 * spacer of the right height before, between and after, so the scroll height never changes.
 */
export function windowItems(
  offsets: number[],
  range: Range,
  pinned: readonly number[],
): WindowItem[] {
  const count = offsets.length - 1;
  const extra = [...new Set(pinned)]
    .filter((i) => i >= 0 && i < count && (i < range.start || i >= range.end))
    .sort((a, b) => a - b);
  const items: WindowItem[] = [];
  let next = 0;
  const gap = (to: number): void => {
    const height = at(offsets, to) - at(offsets, next);
    if (height > 0) items.push({ kind: "spacer", key: `gap-${String(next)}`, height });
  };
  const mount = (from: number, to: number): void => {
    gap(from);
    for (let i = from; i < to; i++) items.push({ kind: "row", index: i });
    next = to;
  };
  for (const i of extra.filter((i) => i < range.start)) mount(i, i + 1);
  mount(Math.max(range.start, next), Math.max(range.end, next));
  for (const i of extra.filter((i) => i >= range.end)) mount(i, i + 1);
  gap(count);
  return items;
}

interface Options {
  /** One stable key per row, in order (a node id). */
  keys: readonly (string | number)[];
  /** Height in px for a row that has not been measured yet. */
  estimate: number;
  /** Extra px to mount above and below the visible band. */
  overscanPx: number;
  /** A row that stays mounted wherever it is (the selected row). */
  pinnedKey?: string | number;
  /** The key of the row that holds a DOM node, or null when it is in none. */
  keyOfElement: (el: Element) => string | null;
  threshold?: number;
}

export interface Windowed {
  enabled: boolean;
  items: WindowItem[];
  /** Pass to the list element. */
  bindList: (el: HTMLElement | null) => void;
  /** Pass `bindRow(key)` as the ref of each row's `li`. */
  bindRow: (key: string | number) => (el: HTMLElement | null) => void;
  onFocus: (e: FocusEvent<HTMLElement>) => void;
  onBlur: (e: FocusEvent<HTMLElement>) => void;
  /** Scroll so the row with this key sits at the top; false when it is not in the list. */
  scrollToKey: (key: string | number) => boolean;
}

/** Which row element holds which key, and the one observer that watches their heights. */
class RowRegistry {
  keyOf = new Map<Element, string>();
  private observer: ResizeObserver | null = null;
  private refs = new Map<string, (el: HTMLElement | null) => void>();

  attach(ro: ResizeObserver): void {
    this.observer = ro;
    for (const el of this.keyOf.keys()) ro.observe(el);
  }

  detach(): void {
    this.observer = null;
  }

  /** A stable ref callback per key, so rows that did not change do not re-attach. */
  bind = (key: string | number): ((el: HTMLElement | null) => void) => {
    const k = String(key);
    let ref = this.refs.get(k);
    if (!ref) {
      let current: HTMLElement | null = null;
      ref = (el) => {
        if (current) {
          this.observer?.unobserve(current);
          this.keyOf.delete(current);
        }
        current = el;
        if (el) {
          this.keyOf.set(el, k);
          this.observer?.observe(el);
        }
      };
      this.refs.set(k, ref);
    }
    return ref;
  };
}

/** The nearest ancestor that scrolls, or null when the page itself does. */
function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if (o === "auto" || o === "scroll" || o === "overlay") return p;
  }
  return null;
}

/**
 * Draw only the rows of a tall list that are near the screen. Row heights are measured as they
 * mount (unmeasured rows use the average measured height, or `estimate` before any), the focused and pinned rows stay mounted, and lists
 * under the threshold render whole.
 */
export function useWindowedList(opts: Options): Windowed {
  const { keys, estimate, overscanPx, pinnedKey, keyOfElement } = opts;
  const enabled = shouldWindow(keys.length, opts.threshold);
  const [list, setList] = useState<HTMLElement | null>(null);
  const [range, setRange] = useState<Range>({ start: 0, end: 0 });
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [heights, setHeights] = useState<ReadonlyMap<string, number>>(new Map());
  const [rows] = useState(() => new RowRegistry());

  const offsets = useMemo(() => {
    // Rows not yet drawn are taken to be as tall as the average one drawn so far.
    let sum = 0;
    for (const h of heights.values()) sum += h;
    const fallback = heights.size > 0 ? sum / heights.size : estimate;
    return prefixOffsets(keys.length, (i) => heights.get(String(keys[i])) ?? fallback);
  }, [keys, estimate, heights]);
  const indexOfKey = useMemo(() => new Map(keys.map((k, i) => [String(k), i])), [keys]);

  /** The visible band of the list in list-relative px. */
  const band = useCallback((): { top: number; bottom: number } | null => {
    if (!list) return null;
    const scroller = scrollParent(list);
    const rect = list.getBoundingClientRect();
    if (scroller) {
      const s = scroller.getBoundingClientRect();
      return { top: s.top - rect.top, bottom: s.bottom - rect.top };
    }
    return { top: -rect.top, bottom: window.innerHeight - rect.top };
  }, [list]);

  const update = useEffectEvent((): void => {
    const b = band();
    if (!b) return;
    const next = windowRange(offsets, b.top, b.bottom, overscanPx);
    setRange((r) => (r.start === next.start && r.end === next.end ? r : next));
  });
  const measured = useEffectEvent((entries: ResizeObserverEntry[]): void => {
    const changes: [string, number][] = [];
    for (const e of entries) {
      const key = rows.keyOf.get(e.target);
      if (key === undefined) continue;
      const h = e.borderBoxSize[0]?.blockSize ?? e.target.getBoundingClientRect().height;
      const prev = heights.get(key);
      if (prev === undefined || Math.abs(prev - h) > 0.5) changes.push([key, h]);
    }
    if (changes.length > 0) setHeights((prev) => new Map([...prev, ...changes]));
  });

  // Listen to scrolling and resizing, one frame at a time.
  useEffect(() => {
    if (!enabled || !list) return;
    const scroller = scrollParent(list);
    let frame = 0;
    const schedule = (): void => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        update();
      });
    };
    const target: EventTarget = scroller ?? window;
    target.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    const ro = new ResizeObserver((entries) => {
      measured(entries);
      schedule();
    });
    rows.attach(ro);
    if (scroller) ro.observe(scroller);
    return () => {
      target.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      ro.disconnect();
      rows.detach();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [enabled, list, rows]);

  // Row heights, the row set or the threshold changed: place the window again before paint.
  useLayoutEffect(() => {
    // Reads the DOM (scroll position, list offset), so it can only run after render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (enabled) update();
  }, [enabled, offsets]);

  const bindRow = rows.bind;

  const onFocus = useCallback(
    (e: FocusEvent<HTMLElement>) => {
      setFocusKey(keyOfElement(e.target));
    },
    [keyOfElement],
  );
  const onBlur = useCallback((e: FocusEvent<HTMLElement>) => {
    const to = e.relatedTarget;
    if (!(to instanceof Node && e.currentTarget.contains(to))) setFocusKey(null);
  }, []);

  const latest = useRef({ list, offsets, indexOfKey });
  useLayoutEffect(() => {
    latest.current = { list, offsets, indexOfKey };
  });
  const scrollToKey = useCallback((key: string | number): boolean => {
    const { list: el, offsets: o, indexOfKey: idx } = latest.current;
    const i = idx.get(String(key));
    if (!el || i === undefined) return false;
    const scroller = scrollParent(el);
    const listTop = el.getBoundingClientRect().top;
    if (scroller) {
      scroller.scrollTop += listTop - scroller.getBoundingClientRect().top + at(o, i);
    } else {
      window.scrollTo({ top: window.scrollY + listTop + at(o, i) });
    }
    return true;
  }, []);

  const items = useMemo<WindowItem[]>(() => {
    const count = keys.length;
    if (!enabled) return Array.from({ length: count }, (_, index) => ({ kind: "row", index }));
    const pinned: number[] = [];
    for (const k of [focusKey, pinnedKey]) {
      const i = k === null || k === undefined ? undefined : indexOfKey.get(String(k));
      if (i !== undefined) pinned.push(i);
    }
    const clamped = { start: Math.min(range.start, count), end: Math.min(range.end, count) };
    return windowItems(offsets, clamped, pinned);
  }, [enabled, keys, offsets, range, focusKey, pinnedKey, indexOfKey]);

  return { enabled, items, bindList: setList, bindRow, onFocus, onBlur, scrollToKey };
}
