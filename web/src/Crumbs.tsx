import { useLayoutEffect, useRef, useState, type ReactElement, type RefObject } from "react";
import type { Crumb } from "./types";

/** One entry of the trail: an ancestor, or the node the page is on. */
export interface TrailItem extends Crumb {
  current: boolean;
  /** A middle crumb: hidden behind "…" on a phone until it is tapped. */
  middle: boolean;
}

/** The ancestors then the current node, marking which ones fold away on a phone. */
export function trailOf(path: readonly Crumb[], current: Crumb | null): TrailItem[] {
  const all = current ? [...path, current] : [...path];
  return all.map((c, i) => ({
    id: c.id,
    title: c.title,
    current: current !== null && i === all.length - 1,
    middle: i > 0 && i < all.length - 1,
  }));
}

/** Folding only pays off when at least two crumbs would hide behind the "…". */
export function collapsible(items: readonly TrailItem[]): boolean {
  return items.filter((i) => i.middle).length >= 2;
}

/**
 * How many middle crumbs (counted from the left, nearest the first crumb) must fold behind the
 * "…" so the trail fits. `widths` is each crumb's natural width (separator included), the
 * current node last; `moreWidth` is the "…" item. The first crumb is kept, and so is the current
 * node, which is the only one left to ellipsize once every middle crumb has folded.
 */
export function foldCount(widths: readonly number[], moreWidth: number, available: number): number {
  const mids = widths.length - 2;
  if (mids < 1) return 0;
  const total = widths.reduce((a, b) => a + b, 0);
  if (total <= available) return 0;
  let width = total + moreWidth;
  for (let k = 1; k <= mids; k++) {
    width -= widths[k] ?? 0;
    if (width <= available) return k;
  }
  return mids;
}

interface ListProps {
  items: readonly TrailItem[];
  /** How many middle crumbs are folded by the measured width (desktop). */
  fold?: number;
  /** When given, an unseen copy of the trail is rendered to measure natural widths. */
  measureRef?: RefObject<HTMLOListElement | null>;
  expanded: boolean;
  onOpen: (id: number) => void;
  onExpand: () => void;
  wrap: boolean;
}

/** The markup alone (no state), so it can be rendered and walked in tests. */
export function CrumbList({
  items,
  fold = 0,
  measureRef,
  expanded,
  onOpen,
  onExpand,
  wrap,
}: ListProps): ReactElement {
  const foldable = collapsible(items);
  const cls = [
    "crumbs-nav",
    wrap ? "wrap" : "",
    foldable ? "foldable" : "",
    fold > 0 ? "folded" : "",
    expanded ? "open" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const sep = (
    <span className="crumbs-sep" aria-hidden="true">
      /
    </span>
  );
  const out: ReactElement[] = [];
  items.forEach((c, i) => {
    out.push(
      <li
        key={c.id}
        className={`crumbs-item${c.middle ? " mid" : ""}${c.middle && i <= fold ? " fold" : ""}${c.current ? " cur" : ""}`}
      >
        <button
          type="button"
          className="crumbs-btn"
          title={`Open details for ${c.title}`}
          aria-label={`Open details for ${c.title}`}
          {...(c.current ? { "aria-current": "page" as const } : {})}
          onClick={() => onOpen(c.id)}
        >
          <span className="crumbs-text">{c.title}</span>
        </button>
        {i < items.length - 1 && sep}
      </li>,
    );
    if (i === 0 && foldable) {
      out.push(
        <li key="more" className="crumbs-item more">
          <button
            type="button"
            className="crumbs-btn"
            aria-label="Show the full path"
            aria-expanded={expanded}
            onClick={onExpand}
          >
            …
          </button>
          {sep}
        </li>,
      );
    }
  });
  return (
    <nav className={cls} aria-label="Breadcrumb">
      <ol>{out}</ol>
      {measureRef && (
        <ol className="crumbs-measure" ref={measureRef} aria-hidden="true">
          {items.map((c) => (
            <li key={c.id} className={`crumbs-item${c.current ? " cur" : ""}`}>
              <span className="crumbs-btn">
                <span className="crumbs-text">{c.title}</span>
              </span>
              <span className="crumbs-sep">/</span>
            </li>
          ))}
          <li className="crumbs-item more-measure">
            <span className="crumbs-btn">…</span>
            <span className="crumbs-sep">/</span>
          </li>
        </ol>
      )}
    </nav>
  );
}

interface Props {
  /** The ancestors, outermost first. */
  path: readonly Crumb[];
  /** The node the page is on or focused on, last in the trail and bold. */
  current: Crumb | null;
  /** Opens that node's details panel; nothing else about the page changes. */
  onOpen: (id: number) => void;
  /** Let a long trail wrap onto more lines (the details panel); bars keep one line. */
  wrap?: boolean;
}

/**
 * A clickable breadcrumb trail: every ancestor and the current node open that node's details.
 * On a phone a long trail keeps its first crumb and the current node and folds the rest behind
 * a "…" button (CSS shows or hides them, so there is no width measuring).
 */
export function Crumbs({ path, current, onOpen, wrap = false }: Props): ReactElement | null {
  const [expanded, setExpanded] = useState(false);
  const [fold, setFold] = useState(0);
  const measureRef = useRef<HTMLOListElement | null>(null);
  const items = trailOf(path, current);
  const key = items.map((i) => `${i.id}:${i.title}`).join("|");
  const measured = !wrap && items.length > 2;

  // Re-decide what folds whenever the trail's width, or the trail itself, changes.
  useLayoutEffect(() => {
    const list = measureRef.current;
    const nav = list?.parentElement;
    if (!measured || !list || !nav) {
      setFold(0);
      return;
    }
    const decide = (): void => {
      const cells = [...list.children].map((c) => (c as HTMLElement).getBoundingClientRect().width);
      const more = cells.pop() ?? 0;
      setFold(foldCount(cells, more, nav.clientWidth - 2));
    };
    decide();
    const ro = new ResizeObserver(decide);
    ro.observe(nav);
    return () => ro.disconnect();
  }, [measured, key]);

  if (items.length === 0) return null;
  return (
    <CrumbList
      items={items}
      fold={measured ? fold : 0}
      measureRef={measured ? measureRef : undefined}
      expanded={expanded}
      onOpen={onOpen}
      onExpand={() => setExpanded(true)}
      wrap={wrap}
    />
  );
}
