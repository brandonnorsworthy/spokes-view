import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, MouseEvent, ReactElement } from "react";
import type { Layout, NodePos } from "./layout";
import { branchProgress } from "./DetailPanel";
import {
  clip,
  EPIC_SCALE,
  hexagon,
  isAlert,
  isEpic,
  markers,
  spokeId,
  STATUS_LABEL,
} from "./format";
import { docKindsOf } from "./DocIndicators";
import { docIndicatorLabel } from "./docs";
import { iconPaths } from "./Icon";
import { LinkLines, LinkNames, SelectedLinks } from "./LinkLines";
import { anchorOf, selectedLinks } from "./linkGeometry";
import { easeInOut, focusTarget, interpolateView, labelFlip, screenOf } from "./focus";
import type { View } from "./focus";
import type { Store } from "./treeStore";
import { knownChildren, missingChildren, needsFetch } from "./treeStore";
import type { ViewNode } from "./types";
import { glyphScale, onScreenGrowth } from "./zoomScale";
import {
  fitPadding,
  inkFits,
  innerLabelRank,
  labelledBounds,
  labelWidth,
  overflowZoom,
  placeInnerLabels,
} from "./labels";
import type { LabelBox } from "./labels";

const MIN_K = 0.01;
const MAX_K = 4;
/** Label font size on screen, px. */
const FONT = 13.5;
/** Zoom bucket from which a compact (phone) tree shows its leaves' labels. */
const COMPACT_LABEL_K = 1.5;
/** Width of an area pill beyond its label, in label font sizes. */
const PILL_PAD = 1.8;
/** Area pill labels are bold, so they run a little wider than the estimate. */
const PILL_BOLD = 1.08;
/** Number of area colours (`--area-1` … `--area-6`). */
const AREA_COLOURS = 6;
/** Radius of a parent's progress ring, layout units at glyph scale. */
const PARENT_R = 8;
/** Circumference of a parent's progress ring. */
const PARENT_C = 2 * Math.PI * PARENT_R;
/** How long a click-to-focus animation runs, ms. */
const FOCUS_MS = 450;
/** Zoom levels are bucketed so labels re-render only when the zoom moves a step. */
const LOD_STEP = 1.2;

function bucket(k: number): number {
  return Math.pow(LOD_STEP, Math.round(Math.log(k) / Math.log(LOD_STEP)));
}

/** A change to light up: the node, a class naming the kind of change, and its step. */
export interface Glow {
  id: number;
  change: string;
  step: number;
}

export interface GraphProps {
  layout: Layout;
  store: Store;
  expanded: ReadonlySet<number>;
  loading: ReadonlySet<number>;
  selected: number | null;
  /** Changes when the view should be fitted to the tree (a new server). */
  fitKey: number;
  onSelect: (id: number) => void;
  onToggle: (id: number) => void;
  /**
   * Right-click, the menu key or a long-press on a node, at a point in viewport pixels.
   * `via` says how, so touch can get a bottom sheet and a mouse a menu at the pointer.
   */
  onMenu: (id: number, x: number, y: number, via: MenuVia) => void;
  /** Colour slot (1…6) of an area; null falls back to the area's place among the root's areas. */
  areaSlotOf?: (id: number) => number | null;
  /** A new `seq` glides the view to `id`, as a click on it does. */
  focusRequest?: { id: number; seq: number } | null;
  /** Draws lines between linked nodes (not in a replay, whose links are today's). */
  showLinks?: boolean;
  /** A new `seq` fits the view to `id` and everything it links to. */
  linksRequest?: { id: number; seq: number } | null;
  /** Fades everything outside this node's subtree. */
  dimOutside?: number | null;
  /** Phone: leaves' labels stay hidden until zoomed in. */
  compact?: boolean;
  /** Nodes to glow, with the branch down to them (replay: what recent steps changed). */
  highlight?: readonly Glow[];
  /** Refit when the tree grows or shrinks a lot, until the user pans or zooms (replay). */
  follow?: boolean;
  /** Blur the glows for a real glow (costly: replay turns it off at higher speeds). */
  softGlow?: boolean;
  /** Screen pixels at the top covered by something floating (the replay bar). */
  topInset?: number;
}

/** How a node's actions were asked for: a mouse, a finger, or the keyboard. */
export type MenuVia = "pointer" | "touch" | "key";

/** How long a finger rests on a node before its actions open. */
export const LONG_PRESS_MS = 450;

const noAreaSlot = (): number | null => null;

export function Graph(props: GraphProps): ReactElement {
  const { layout, store, expanded, loading, selected, fitKey, onSelect, onToggle, onMenu } = props;
  const areaSlotOf = props.areaSlotOf ?? noAreaSlot;
  const focusRequest = props.focusRequest ?? null;
  const linksRequest = props.linksRequest ?? null;
  const showLinks = props.showLinks ?? false;
  const dimOutside = props.dimOutside ?? null;
  const compact = props.compact ?? false;
  const highlight = props.highlight;
  const follow = props.follow ?? false;
  const topInset = props.topInset ?? 0;
  // The gesture effect below reads the latest onMenu without re-binding its listeners.
  const onMenuRef = useRef(onMenu);
  useEffect(() => {
    onMenuRef.current = onMenu;
  }, [onMenu]);
  // When a long-press last opened the actions; a touch browser's own contextmenu event
  // for the same press is ignored.
  const longPressAt = useRef(0);
  const svgRef = useRef<SVGSVGElement>(null);
  const viewportRef = useRef<SVGGElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const view = useRef<View>({ x: 0, y: 0, k: 1, r: 0 });
  const [lod, setLod] = useState(1);
  /** The committed rotation: labels are laid out for it. */
  const [rot, setRot] = useState(0);
  /** Animation frame of a running click-to-focus, 0 when none. */
  const focusFrame = useRef(0);
  const frame = useRef(0);
  const dragged = useRef(false);

  /** The view last written into the SVG; while a gesture runs, `view` moves ahead of it. */
  const committed = useRef<View>({ x: 0, y: 0, k: 1, r: 0 });
  const idle = useRef(0);

  // Writes the view into the SVG and re-buckets the zoom (labels may change).
  const commit = useCallback(() => {
    window.clearTimeout(idle.current);
    idle.current = 0;
    const v = view.current;
    committed.current = v;
    const svg = svgRef.current;
    viewportRef.current?.setAttribute(
      "transform",
      `translate(${v.x} ${v.y}) rotate(${v.r}) scale(${v.k})`,
    );
    if (svg) svg.style.transform = "";
    const b = bucket(v.k);
    setLod((old) => (old === b ? old : b));
    setRot((old) => (old === v.r ? old : v.r));
  }, []);

  // Moves the composited SVG layer to show `view` relative to the committed view.
  const paint = useCallback(() => {
    const v = view.current;
    const c = committed.current;
    const s = v.k / c.k;
    const svg = svgRef.current;
    if (svg) {
      svg.style.transform = `translate(${v.x}px, ${v.y}px) rotate(${v.r - c.r}deg) scale(${s}) translate(${-c.x}px, ${-c.y}px)`;
    }
  }, []);

  // During a pan or zoom only the composited SVG layer moves (a CSS transform relative
  // to the committed view), so a frame costs the same with ten nodes or ten thousand.
  // The real transform is written once the gesture has been idle for a moment.
  const apply = useCallback(
    (now = false) => {
      if (now) {
        cancelAnimationFrame(frame.current);
        frame.current = 0;
        commit();
        return;
      }
      if (!frame.current) {
        frame.current = requestAnimationFrame(() => {
          frame.current = 0;
          paint();
        });
      }
      window.clearTimeout(idle.current);
      idle.current = window.setTimeout(commit, 160);
    },
    [commit, paint],
  );

  // Stops a click-to-focus where it is (the user took over the view).
  const stopFocus = useCallback(() => {
    if (!focusFrame.current) return;
    cancelAnimationFrame(focusFrame.current);
    focusFrame.current = 0;
    apply();
  }, [apply]);

  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current);
      cancelAnimationFrame(focusFrame.current);
      window.clearTimeout(idle.current);
    },
    [],
  );

  /** The user panned or zoomed since the last fit: following stops until the next fit. */
  const userMoved = useRef(false);

  const zoomAt = useCallback(
    (factor: number, cx: number, cy: number) => {
      userMoved.current = true;
      stopFocus();
      const v = view.current;
      const k = Math.min(MAX_K, Math.max(MIN_K, v.k * factor));
      const f = k / v.k;
      view.current = { k, r: v.r, x: cx - (cx - v.x) * f, y: cy - (cy - v.y) * f };
      apply();
    },
    [apply, stopFocus],
  );

  const fit = useCallback(() => {
    const svg = svgRef.current;
    if (!svg) return;
    stopFocus();
    const w = svg.clientWidth || 800;
    // Something floating over the top (the replay bar) shrinks the room to fit into.
    const top = Math.min(topInset, (svg.clientHeight || 600) / 2);
    const h = (svg.clientHeight || 600) - top;
    const b = layout.bounds;
    const bw = Math.max(1, b.maxX - b.minX);
    const bh = Math.max(1, b.maxY - b.minY);
    // Leave room, in screen pixels, for the outermost labels that show at the zoom (their
    // size is fixed on screen). More labels show the further in we zoom, so the room needed
    // grows with the zoom: search for the largest zoom whose labels still fit.
    const today = store.meta?.today ?? "";
    // On-screen length of each outward label that shows at zoom k (0 when it does not).
    const labelPxAt = (k: number) => {
      const lod = bucket(k);
      // Labels are drawn for the zoom bucket, so on screen they are k / lod of their size.
      const grow = (onScreenGrowth(lod) * k) / lod;
      return (id: number) => {
        const p = layout.byId.get(id);
        const n = store.nodes.get(id);
        if (!p) return 0;
        const m = labelMode(p, lod);
        if (!m.show || !m.outward || leafLabelHidden(n, lod, compact)) return 0;
        if (n && isNestedArea(n, p)) {
          const hidden = n.child_count > 0 ? n.descendant_count : 0;
          const pill = nestedPill(n, hidden, FONT * grow, outwardMaxChars(lod), today);
          return pill.w + FONT * grow * 1.2;
        }
        return outwardLabelPx(n, isAreaPill(n, p), today, grow, outwardMaxChars(lod));
      };
    };
    const fitsAt = (k: number) => {
      const { padX, padY } = fitPadding(layout, labelPxAt(k), w, h);
      return k <= Math.min((w - 2 * padX) / bw, (h - 2 * padY) / bh);
    };
    let lo = MIN_K;
    let hi = Math.min(MAX_K, 1.4);
    if (fitsAt(hi)) lo = hi;
    for (let i = 0; i < 30 && hi / lo > 1.001; i++) {
      const mid = Math.sqrt(lo * hi);
      if (fitsAt(mid)) lo = mid;
      else hi = mid;
    }
    // If no label on the outermost ring can show inside the viewport at any zoom, fit the
    // rings with modest room instead and let the outermost labels run past the edge: zoom out
    // from there while the labels still show, as far as their ink needs to fit (or as little
    // as runs past the edge); or zoom in further, if need be, until the first of them shows.
    const outer = layout.radii.length - 1;
    const labelledAt = (k: number) => {
      const z = bucket(k);
      return layout.nodes.some((p) => {
        const m = labelMode(p, z);
        return (
          p.depth === outer &&
          m.show &&
          m.outward &&
          !leafLabelHidden(store.nodes.get(p.id), z, compact)
        );
      });
    };
    let k = lo;
    let cx = (b.minX + b.maxX) / 2;
    let cy = (b.minY + b.maxY) / 2;
    if (!labelledAt(lo)) {
      const modest = Math.min(
        MAX_K,
        Math.max(
          MIN_K,
          Math.min(
            (w - 2 * Math.min(260, w * 0.2)) / bw,
            (h - 2 * Math.min(230, h * 0.25)) / bh,
            1.4,
          ),
        ),
      );
      k = modest;
      let top = Math.min(MAX_K, 1.4);
      if (labelledAt(modest) && lo < modest) {
        k = overflowZoom(lo, modest, labelledAt, (z) =>
          inkFits(labelledBounds(layout, z, labelPxAt(z)), z, w, h),
        );
      } else if (!labelledAt(modest) && modest < top && labelledAt(top)) {
        let bottom = modest;
        for (let i = 0; i < 30 && top / bottom > 1.001; i++) {
          const mid = Math.sqrt(bottom * top);
          if (labelledAt(mid)) top = mid;
          else bottom = mid;
        }
        k = top;
      }
      // Labels may run past the edge here: centre on the nodes and their labels together,
      // so any overflow is split between the two sides.
      const ink = labelledBounds(layout, k, labelPxAt(k));
      cx = (ink.minX + ink.maxX) / 2;
      cy = (ink.minY + ink.maxY) / 2;
    }
    // Fitting also turns the tree back north-up.
    view.current = { k, r: 0, x: w / 2 - cx * k, y: top + h / 2 - cy * k };
    userMoved.current = false;
    apply(true);
  }, [layout, store, compact, topInset, apply, stopFocus]);

  // Click-to-focus: turn the tree so the node's label reads horizontally, glide the node
  // to the centre and zoom in. Frames use the composited fast path; the end commits.
  const focusOn = useCallback(
    (id: number) => {
      const p = layout.byId.get(id);
      const svg = svgRef.current;
      if (!p || !svg) return;
      cancelAnimationFrame(focusFrame.current);
      userMoved.current = true;
      const from = view.current;
      // The target is worked out each frame from the graph's current size: selecting the
      // node opens the detail panel, which narrows the graph after this click.
      const target = () =>
        focusTarget(from, p, { x: (svg.clientWidth || 800) / 2, y: (svg.clientHeight || 600) / 2 });
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const t0 = performance.now();
      const step = (now: number) => {
        const t = reduce ? 1 : Math.min(1, (now - t0) / FOCUS_MS);
        const to = target();
        view.current = t < 1 ? interpolateView(from, to, p, easeInOut(t)) : to;
        if (t < 1) {
          paint();
          focusFrame.current = requestAnimationFrame(step);
        } else {
          focusFrame.current = 0;
          apply(true);
        }
      };
      focusFrame.current = requestAnimationFrame(step);
    },
    [layout, apply, paint],
  );

  // Fit on a new server's first layout; later layouts (refresh, expand) keep the view.
  const fitted = useRef(-1);
  useLayoutEffect(() => {
    if (fitted.current !== fitKey && layout.nodes.length > 0) {
      fitted.current = fitKey;
      fit();
    }
  }, [fitKey, layout, fit]);

  // A focus request glides to its node once the node is in the layout (a jump may still be
  // loading the branches that lead to it). Each `seq` is followed once.
  const focusedSeq = useRef<number | null>(null);
  useEffect(() => {
    if (!focusRequest || focusedSeq.current === focusRequest.seq) return;
    if (!layout.byId.has(focusRequest.id)) return;
    focusedSeq.current = focusRequest.seq;
    focusOn(focusRequest.id);
  }, [focusRequest, layout, focusOn]);

  // A links request fits the node and the far end of each of its links, north-up.
  const linkedSeq = useRef<number | null>(null);
  useEffect(() => {
    if (!linksRequest || linkedSeq.current === linksRequest.seq) return;
    const svg = svgRef.current;
    const here = layout.byId.get(linksRequest.id);
    if (!svg || !here) return;
    linkedSeq.current = linksRequest.seq;
    const links = store.nodes.get(linksRequest.id)?.links ?? [];
    const pts = [here, ...links.flatMap((l) => anchorOf(l, layout) ?? [])];
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const w = svg.clientWidth || 800;
    // On a phone the details sheet covers all but the top of the graph.
    const h = (svg.clientHeight || 600) * (compact ? 0.38 : 1);
    const k = Math.min(
      1.2,
      Math.max(MIN_K, Math.min((w * 0.6) / Math.max(1, x1 - x0), (h * 0.7) / Math.max(1, y1 - y0))),
    );
    stopFocus();
    userMoved.current = true;
    view.current = { k, r: 0, x: w / 2 - ((x0 + x1) / 2) * k, y: h / 2 - ((y0 + y1) / 2) * k };
    apply(true);
  }, [linksRequest, layout, store, compact, apply, stopFocus]);

  // Following a growing tree: refit once it is a good deal larger than at the last fit.
  const fittedSize = useRef({ key: -1, size: 0 });
  useLayoutEffect(() => {
    const b = layout.bounds;
    const size = Math.max(b.maxX - b.minX, b.maxY - b.minY, 1);
    if (fitted.current !== fitKey) return;
    // A fresh fit (or not following) sets the reference size.
    if (fittedSize.current.key !== fitKey || !follow || userMoved.current) {
      fittedSize.current = { key: fitKey, size };
      return;
    }
    // Grown well past the last fit, or shrunk a lot (stepping back): refit.
    if (size > fittedSize.current.size * 1.25 || size < fittedSize.current.size * 0.5) {
      fittedSize.current = { key: fitKey, size };
      fit();
    }
  }, [layout, follow, fitKey, fit]);

  // Area colours, keyed by content so a new `areaSlotOf` each render does not redraw the nodes.
  const slotKey = areaSlotKey(layout, store, areaSlotOf);
  const areaSlots = useMemo(() => parseAreaSlotKey(slotKey), [slotKey]);
  const dim = useMemo(() => subtreeOf(layout, dimOutside), [layout, dimOutside]);
  // Which inner labels have room: runs when the layout, store, zoom bucket or turn changes.
  const placed = useMemo(
    () => placeInner(layout, store, expanded, lod, rot),
    [layout, store, expanded, lod, rot],
  );

  // Wheel and pinch zoom, drag to pan. Listeners are native so wheel can preventDefault.
  useEffect(() => {
    // Listen on the container: the SVG itself moves during a gesture.
    const svg = boxRef.current;
    if (!svg) return;
    const pointers = new Map<number, { x: number; y: number }>();
    let start: { x: number; y: number } | null = null;
    let pinch: { d: number } | null = null;
    let press: number | undefined;
    const cancelPress = () => {
      if (press !== undefined) window.clearTimeout(press);
      press = undefined;
    };
    const local = (e: { clientX: number; clientY: number }) => {
      const r = svg.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = local(e);
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      zoomAt(Math.exp(-delta * 0.0015), p.x, p.y);
    };
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      pointers.set(e.pointerId, local(e));
      start = local(e);
      dragged.current = false;
      cancelPress();
      // A finger resting on a node opens its actions (a mouse uses right-click).
      const node = (e.target as Element | null)?.closest("[data-id]");
      const id = node ? Number(node.getAttribute("data-id")) : NaN;
      if (e.pointerType !== "mouse" && pointers.size === 1 && Number.isFinite(id)) {
        const { clientX, clientY } = e;
        press = window.setTimeout(() => {
          press = undefined;
          if (pointers.size !== 1 || dragged.current) return;
          // Swallow the click that ends this press.
          dragged.current = true;
          longPressAt.current = Date.now();
          if ("vibrate" in navigator) navigator.vibrate(10);
          onMenuRef.current(id, clientX, clientY, "touch");
        }, LONG_PRESS_MS);
      }
      if (pointers.size === 2) {
        cancelPress();
        const [a, b] = [...pointers.values()];
        if (a && b) pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) };
      }
    };
    const onMove = (e: PointerEvent) => {
      const prev = pointers.get(e.pointerId);
      if (!prev) return;
      const p = local(e);
      pointers.set(e.pointerId, p);
      if (start && Math.hypot(p.x - start.x, p.y - start.y) > 4 && !dragged.current) {
        cancelPress();
        dragged.current = true;
        userMoved.current = true;
        stopFocus();
        try {
          svg.setPointerCapture(e.pointerId);
        } catch {
          // The pointer is already gone; the drag still works without capture.
        }
        svg.classList.add("dragging");
      }
      if (pointers.size === 2 && pinch) {
        const [a, b] = [...pointers.values()];
        if (!a || !b) return;
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch.d > 0) zoomAt(d / pinch.d, (a.x + b.x) / 2, (a.y + b.y) / 2);
        pinch.d = d;
        dragged.current = true;
        return;
      }
      if (dragged.current) {
        view.current = {
          ...view.current,
          x: view.current.x + p.x - prev.x,
          y: view.current.y + p.y - prev.y,
        };
        apply();
      }
    };
    const onUp = (e: PointerEvent) => {
      cancelPress();
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
      if (pointers.size === 0) {
        start = null;
        svg.classList.remove("dragging");
        if (dragged.current) apply(true);
      }
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    svg.addEventListener("pointerdown", onDown);
    svg.addEventListener("pointermove", onMove);
    svg.addEventListener("pointerup", onUp);
    svg.addEventListener("pointercancel", onUp);
    return () => {
      cancelPress();
      svg.removeEventListener("wheel", onWheel);
      svg.removeEventListener("pointerdown", onDown);
      svg.removeEventListener("pointermove", onMove);
      svg.removeEventListener("pointerup", onUp);
      svg.removeEventListener("pointercancel", onUp);
    };
  }, [zoomAt, apply, stopFocus]);

  const idFrom = (target: EventTarget | null): number | null => {
    const el = (target as Element | null)?.closest("[data-id]");
    const id = el ? Number(el.getAttribute("data-id")) : NaN;
    return Number.isFinite(id) ? id : null;
  };

  const onClick = (e: MouseEvent) => {
    if (dragged.current) return;
    const toggle = (e.target as Element).closest("[data-toggle]");
    const id = idFrom(e.target);
    if (id === null) return;
    if (toggle) {
      onToggle(id);
    } else {
      onSelect(id);
      focusOn(id);
    }
  };
  const onDoubleClick = (e: MouseEvent) => {
    const id = idFrom(e.target);
    if (id !== null) onToggle(id);
  };
  const onContextMenu = (e: MouseEvent) => {
    const id = idFrom(e.target);
    if (id === null) return;
    e.preventDefault();
    if (Date.now() - longPressAt.current < 1000) return;
    onMenu(id, e.clientX, e.clientY, "pointer");
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const id = idFrom(e.target);
    if (id === null) return;
    if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
      e.preventDefault();
      const r = (e.target as Element).getBoundingClientRect();
      onMenu(id, r.left + r.width / 2, r.top + r.height / 2, "key");
    } else if (e.key === "Enter") {
      e.preventDefault();
      onSelect(id);
    } else if (e.key === " " || e.key === "+" || e.key === "-") {
      e.preventDefault();
      onToggle(id);
    }
  };

  const centre = () => {
    const svg = svgRef.current;
    return { x: (svg?.clientWidth ?? 800) / 2, y: (svg?.clientHeight ?? 600) / 2 };
  };

  const sel = selected !== null ? layout.byId.get(selected) : undefined;
  const selLinks = useMemo(
    () => (showLinks && selected !== null ? selectedLinks(store.nodes.get(selected), layout) : []),
    [showLinks, selected, store, layout],
  );
  const selPath = useMemo(() => {
    if (!sel) return "";
    let d = "";
    let cur: NodePos = sel;
    while (cur.parent !== null) {
      const p = layout.byId.get(cur.parent);
      if (!p) break;
      d += edgePath(p, cur);
      cur = p;
    }
    return d;
  }, [sel, layout]);

  return (
    <div className="graph" ref={boxRef}>
      <svg
        ref={svgRef}
        className="graph-svg"
        role="tree"
        aria-label="To-do tree. Drag to pan, scroll or pinch to zoom. Enter opens a node, Space expands or collapses it, right-click, the menu key or a long-press shows more."
        onClick={onClick}
        onDoubleClick={onDoubleClick}
        onContextMenu={onContextMenu}
        onKeyDown={onKeyDown}
      >
        <g ref={viewportRef}>
          <Edges layout={layout} dim={dim} />
          {showLinks && <LinkLines layout={layout} store={store} />}
          {highlight && highlight.length > 0 && (
            <Glows
              layout={layout}
              store={store}
              glows={highlight}
              k={lod}
              soft={props.softGlow ?? true}
            />
          )}
          {selPath && <path className="edge-selected" d={selPath} />}
          {selLinks.length > 0 && <SelectedLinks lines={selLinks} k={lod} />}
          <Nodes
            placed={placed}
            layout={layout}
            store={store}
            expanded={expanded}
            loading={loading}
            k={lod}
            turn={rot}
            areaSlots={areaSlots}
            dim={dim}
            compact={compact}
          />
          {sel && (
            <SelectedRing
              p={sel}
              store={store}
              expanded={expanded}
              k={lod}
              turn={rot}
              placed={placed}
              compact={compact}
            />
          )}
          {selLinks.length > 0 && <LinkNames lines={selLinks} k={lod} turn={rot} />}
        </g>
      </svg>
      <div className="zoom-buttons" role="group" aria-label="Zoom">
        <button
          type="button"
          onClick={() => {
            const c = centre();
            zoomAt(1.4, c.x, c.y);
          }}
          aria-label="Zoom in"
          title="Zoom in"
        >
          +
        </button>
        <button
          type="button"
          onClick={() => {
            const c = centre();
            zoomAt(1 / 1.4, c.x, c.y);
          }}
          aria-label="Zoom out"
          title="Zoom out"
        >
          −
        </button>
        <button type="button" onClick={fit} aria-label="Fit to view" title="Fit to view">
          ⤢
        </button>
      </div>
    </div>
  );
}

/** Glow colour per change, from the theme's status tokens. */
const GLOW_COLOURS: Record<string, string> = {
  added: "var(--next)",
  done: "var(--done)",
  dropped: "var(--dropped)",
  claimed: "var(--in-progress)",
  waiting: "var(--waiting)",
  moved: "var(--accent)",
  reopened: "var(--p2)",
  edited: "var(--focus)",
  /** Not a replay change: the node a search jumped to. */
  found: "var(--accent)",
};

/** On-screen radius of a node's glyph at zoom bucket `k`, layout units. */
function glyphRadius(p: NodePos, store: Store, k: number): number {
  const n = store.nodes.get(p.id);
  if (n && isAreaPill(n, p)) return (FONT * onScreenGrowth(k)) / k;
  if (n && isNestedArea(n, p)) return ((FONT * onScreenGrowth(k)) / k) * 0.85;
  const r = n ? glyphBase(n, p, store) : nodeRadius(p, false);
  return r * glyphScale(k, p.room, r);
}

/**
 * Replay glows: each changed node gets a soft halo, and the branch from the root down to
 * it lights up, both fading out. Each glow is keyed by its step, so it plays once and a
 * newer step does not cut an older one short.
 */
function Glows({
  layout,
  store,
  glows,
  k,
  soft,
}: {
  layout: Layout;
  store: Store;
  glows: readonly Glow[];
  k: number;
  soft: boolean;
}): ReactElement {
  // The halo keeps at least this size on screen (px), however far out the view is.
  const minHalo = 34 / k;
  // The newest step stays marked (a steady ring and branch) until the next one.
  const latest = glows.reduce((m, g) => Math.max(m, g.step), 0);
  const b = layout.bounds;
  // Room around the tree for halos and blur, in layout units.
  const pad = 120 / k;
  return (
    <g className="glows" aria-hidden="true">
      <defs>
        {/* A real glow: the layer blurred at two radii (in screen pixels, so it looks the
            same at any zoom) under the sharp strokes. The region is in user space because
            a straight branch has a zero-height box, which would clip a box-relative one. */}
        <filter
          id="glow-blur"
          filterUnits="userSpaceOnUse"
          x={b.minX - pad}
          y={b.minY - pad}
          width={b.maxX - b.minX + 2 * pad}
          height={b.maxY - b.minY + 2 * pad}
        >
          <feGaussianBlur in="SourceGraphic" stdDeviation={4 / k} result="near" />
          <feGaussianBlur in="SourceGraphic" stdDeviation={12 / k} result="far" />
          <feMerge>
            <feMergeNode in="far" />
            <feMergeNode in="near" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        {Object.entries(GLOW_COLOURS).map(([change, colour]) => (
          <radialGradient key={change} id={`glow-${change}`}>
            <stop offset="0%" style={{ stopColor: colour, stopOpacity: 0.85 }} />
            <stop offset="45%" style={{ stopColor: colour, stopOpacity: 0.35 }} />
            <stop offset="100%" style={{ stopColor: colour, stopOpacity: 0 }} />
          </radialGradient>
        ))}
      </defs>
      <g filter={soft ? "url(#glow-blur)" : undefined}>
        {glows.map((g) => {
          const p = layout.byId.get(g.id);
          if (!p) return null;
          let d = "";
          let cur: NodePos = p;
          while (cur.parent !== null) {
            const up = layout.byId.get(cur.parent);
            if (!up) break;
            d += edgePath(up, cur);
            cur = up;
          }
          const colour = GLOW_COLOURS[g.change] ?? "var(--focus)";
          const nr = glyphRadius(p, store, k);
          const r = Math.max(nr + 18, minHalo);
          return (
            <g key={`${String(g.step)}-${String(g.id)}`} className="glow" style={{ color: colour }}>
              {d && <path className="glow-branch-halo" d={d} />}
              {d && <path className="glow-branch-wide" d={d} />}
              {d && <path className="glow-branch" d={d} />}
              <circle
                className="glow-halo"
                cx={p.x}
                cy={p.y}
                r={r}
                fill={`url(#glow-${g.change in GLOW_COLOURS ? g.change : "edited"})`}
              />
              <circle className="glow-ring" cx={p.x} cy={p.y} r={r * 0.45} />
              {g.step === latest && (
                <>
                  {d && <path className="glow-steady-branch" d={d} />}
                  <circle className="glow-steady" cx={p.x} cy={p.y} r={Math.max(nr + 7, 12 / k)} />
                </>
              )}
            </g>
          );
        })}
      </g>
    </g>
  );
}

/**
 * An edge: a straight spoke from the root; deeper, out along the parent's angle to
 * halfway between the rings, around that circle to the child's angle, then out to the
 * child. Edges then stay between their two rings and never cut across the centre.
 */
export function edgePath(p: NodePos, c: NodePos): string {
  const f = (v: number) => v.toFixed(1);
  if (p.depth === 0) return `M${f(p.x)} ${f(p.y)}L${f(c.x)} ${f(c.y)}`;
  const rp = Math.hypot(p.x, p.y);
  const rc = Math.hypot(c.x, c.y);
  const rm = (rp + rc) / 2;
  const ax = rm * Math.sin(p.angle);
  const ay = -rm * Math.cos(p.angle);
  const bx = rm * Math.sin(c.angle);
  const by = -rm * Math.cos(c.angle);
  const delta = c.angle - p.angle;
  if (Math.abs(delta) < 1e-6) return `M${f(p.x)} ${f(p.y)}L${f(c.x)} ${f(c.y)}`;
  const large = Math.abs(delta) > Math.PI ? 1 : 0;
  const sweep = delta > 0 ? 1 : 0;
  return `M${f(p.x)} ${f(p.y)}L${f(ax)} ${f(ay)}A${f(rm)} ${f(rm)} 0 ${large} ${sweep} ${f(bx)} ${f(by)}L${f(c.x)} ${f(c.y)}`;
}

/**
 * On-screen length, px, of a leaf's outward label at the outermost ring with its gap from
 * the node, as drawn at fit (a collapsed node shows its hidden count too). An area drawn as
 * a pill has no outward label: the pill, centred on the node, reaches half its width.
 */
function outwardLabelPx(
  n: ViewNode | undefined,
  pill: boolean,
  today: string,
  grow: number,
  maxChars: number,
): number {
  if (!n) return 0;
  const hasKids = n.child_count > 0;
  if (pill) {
    const chars = areaPillText(n, hasKids ? n.descendant_count : 0).length;
    return pillWidth(chars, FONT * grow) / 2;
  }
  let chars = clip(n.title, maxChars).length;
  for (const m of markers(n, today)) chars += 1 + m.glyph.length;
  chars += DOC_CHARS * docKindsOf(n).length;
  if (hasKids) chars += ` +${n.descendant_count}`.length;
  const r = (hasKids ? PARENT_R : LEAF_R) * (isEpic(n) ? EPIC_SCALE : 1);
  return (hasKids ? r + 20 : r + 6) + labelWidth(chars, FONT * grow);
}

/**
 * Longest outward label at zoom bucket `k`, characters. Zoomed out (where a fit lands) the
 * labels are short so the fit can show them inside the view; from 1x they run longer.
 */
function outwardMaxChars(k: number): number {
  return k < 1 ? 18 : 36;
}

/** Radius of the root's dot, layout units at glyph scale. */
const ROOT_R = 6;
/** Radius of a leaf's dot, layout units at glyph scale. */
const LEAF_R = 4.5;

/** Whether a node is drawn as a parent (progress ring): it has drawn or known children. */
function isParent(n: ViewNode, p: NodePos, store: Store): boolean {
  return n.child_count > 0 || p.childCount > 0 || knownChildren(store, n.id).length > 0;
}

/** An area below the hub: it takes an area colour (its own, or its top-level area's). */
function isArea(n: ViewNode | undefined, p: NodePos): boolean {
  return p.depth >= 1 && n?.kind === "area";
}

/** A top-level area (depth 1), drawn as a filled pill in its colour centred on its node. */
function isAreaPill(n: ViewNode | undefined, p: NodePos): boolean {
  return p.depth === 1 && n?.kind === "area";
}

/** A nested area (below a top-level area): drawn as an outlined pill holding its ring. */
function isNestedArea(n: ViewNode | undefined, p: NodePos): boolean {
  return isArea(n, p) && p.depth > 1;
}

/** Share of the font a flipped nested pill reaches past its node. */
const FLIP_INSET = 0.5;

/** A nested area's pill: its text and sizes, layout units at label font size `font`. */
interface NestedPill {
  title: string;
  /** "+N" hidden beneath when collapsed, else "". */
  count: string;
  w: number;
  hh: number;
  /** Radius of the progress ring inside the pill, on its left. */
  rr: number;
  padL: number;
  gap: number;
  countGap: number;
}

const measured = new Map<string, number>();
let measureCtx: CanvasRenderingContext2D | null | undefined;

/**
 * Drawn width of bold UI text at font size `font`, measured on a canvas (cached per text);
 * the character estimate where there is no canvas (tests). The cache is dropped once the
 * web fonts load, so later draws use their real widths.
 */
function textPx(text: string, font: number): number {
  if (measureCtx === undefined) {
    measureCtx =
      typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
    if (measureCtx) void document.fonts.ready.then(() => measured.clear());
  }
  if (!measureCtx) return labelWidth(text.length, font * PILL_BOLD);
  let at100 = measured.get(text);
  if (at100 === undefined) {
    const family =
      getComputedStyle(document.documentElement).getPropertyValue("--font-ui").trim() ||
      "sans-serif";
    measureCtx.font = `700 100px ${family}`;
    at100 = measureCtx.measureText(text).width;
    measured.set(text, at100);
  }
  return (at100 * font) / 100;
}

/** The pill of a nested area: [ring] title markers [+N], sized from the drawn text. */
function nestedPill(
  n: ViewNode,
  hidden: number,
  font: number,
  maxChars: number,
  today: string,
): NestedPill {
  const title = clip(n.title, maxChars);
  const titleText =
    title +
    markers(n, today)
      .map((m) => ` ${m.glyph}`)
      .join("");
  const count = hidden > 0 ? `+${hidden}` : "";
  const hh = font * 0.85;
  const rr = font * 0.42;
  const padL = font * 0.42;
  const gap = font * 0.38;
  const countGap = font * 0.4;
  const padR = font * 0.7;
  const w =
    padL +
    2 * rr +
    gap +
    textPx(titleText, font) +
    (count ? countGap + textPx(count, font) : 0) +
    padR;
  return { title, count, w, hh, rr, padL, gap, countGap };
}

/**
 * How a nested area is drawn: centred on its node when open and its pill has room
 * ("centre"), running out along its spoke when it ends a branch ("out", or "flip" where
 * that text would read upside down), or as just its ring in an outline ("compact") when
 * there is no room for the text.
 */
type NestedMode = "centre" | "out" | "flip" | "compact";

function nestedMode(
  n: ViewNode,
  p: NodePos,
  k: number,
  turn: number,
  placed: ReadonlySet<number>,
  compact: boolean,
): NestedMode {
  const { show, outward } = labelMode(p, k);
  if (outward) {
    if (!show || leafLabelHidden(n, k, compact)) return "compact";
    return labelFlip(p.angle, turn) ? "flip" : "out";
  }
  return placed.has(n.id) ? "centre" : "compact";
}

/** Left edge of a nested pill in its own frame, and how far its far end reaches out. */
function nestedSpan(
  pill: NestedPill,
  mode: NestedMode,
  font: number,
): { x0: number; outer: number } {
  if (mode === "out") return { x0: -(pill.padL + pill.rr), outer: pill.w - pill.padL - pill.rr };
  if (mode === "flip")
    return { x0: -pill.w + font * FLIP_INSET, outer: pill.w - font * FLIP_INSET };
  return { x0: -pill.w / 2, outer: pill.w / 2 };
}

/** Rotation of a nested pill's frame in the node's frame, degrees. */
function nestedFrame(mode: NestedMode, deg: number, turn: number): number {
  if (mode === "out") return deg;
  if (mode === "flip") return deg + 180;
  return -turn;
}

function nodeRadius(p: NodePos, parent: boolean): number {
  if (p.depth === 0) return ROOT_R;
  return parent ? PARENT_R : LEAF_R;
}

/** Whether a node is drawn as an epic hexagon: an epic task that is not the root. */
function isEpicGlyph(n: ViewNode, p: NodePos): boolean {
  return isEpic(n) && p.depth > 0;
}

/** Radius of a node's glyph, layout units at glyph scale: an epic is drawn larger. */
function glyphBase(n: ViewNode, p: NodePos, store: Store): number {
  return nodeRadius(p, isParent(n, p, store)) * (isEpicGlyph(n, p) ? EPIC_SCALE : 1);
}

/**
 * Share of a parent's children that are done, by the same rule as the details panel, the
 * Backlog and Kanban (`branchProgress`); 0 when unknown.
 */
function progressOf(n: ViewNode, store: Store): number {
  const kids: ViewNode[] = [];
  for (const id of knownChildren(store, n.id)) {
    const kid = store.nodes.get(id);
    if (kid) kids.push(kid);
  }
  const p = branchProgress(n, kids);
  return p && p.total > 0 ? Math.min(1, p.done / p.total) : 0;
}

/** Progress of every drawn node with children, by id. */
function progressMap(layout: Layout, store: Store): ReadonlyMap<number, number> {
  const out = new Map<number, number>();
  for (const p of layout.nodes) {
    const n = store.nodes.get(p.id);
    if (n) out.set(p.id, progressOf(n, store));
  }
  return out;
}

/** Text inside an area's pill: its title, and the count hidden beneath when collapsed. */
function areaPillText(n: ViewNode, hidden: number): string {
  return clip(n.title, 22) + (hidden > 0 ? ` +${hidden}` : "");
}

/** Width of a pill holding `chars` characters at font size `font` (same units). */
function pillWidth(chars: number, font: number): number {
  return labelWidth(chars, font * PILL_BOLD) + font * PILL_PAD;
}

/** Half width and half height of an area's pill, layout units, at label font size `font`. */
function pillHalf(text: string, font: number): { hw: number; hh: number } {
  return { hw: pillWidth(text.length, font) / 2, hh: font };
}

/** Area nodes whose collapse hides children, with the count shown in the pill. */
function hiddenBeneath(n: ViewNode, p: NodePos, expanded: ReadonlySet<number>): number {
  const isOpen = expanded.has(n.id) && p.childCount > 0;
  return n.child_count > 0 && !isOpen ? n.descendant_count : 0;
}

/**
 * Colour slots of the drawn areas as a string key ("id:slot,…"). A top-level area takes
 * `areaSlotOf` where it knows the area, else its place among the root's areas, cycling
 * through the colours; a nested area takes the slot of the top-level area it sits under.
 */
function areaSlotKey(
  layout: Layout,
  store: Store,
  areaSlotOf: (id: number) => number | null,
): string {
  const top = new Map<number, number>();
  let index = 0;
  for (const p of layout.nodes) {
    if (p.depth !== 1 || !isArea(store.nodes.get(p.id), p)) continue;
    top.set(p.id, areaSlotOf(p.id) ?? (index % AREA_COLOURS) + 1);
    index++;
  }
  const parts: string[] = [];
  for (const p of layout.nodes) {
    if (!isArea(store.nodes.get(p.id), p)) continue;
    let at: NodePos | undefined = p;
    while (at && at.depth > 1 && at.parent !== null) at = layout.byId.get(at.parent);
    const slot = (at && top.get(at.id)) ?? areaSlotOf(p.id) ?? 1;
    parts.push(`${p.id}:${slot}`);
  }
  return parts.join(",");
}

function parseAreaSlotKey(key: string): ReadonlyMap<number, number> {
  const slots = new Map<number, number>();
  if (!key) return slots;
  for (const part of key.split(",")) {
    const [id, slot] = part.split(":").map(Number);
    if (id !== undefined && slot !== undefined) slots.set(id, slot);
  }
  return slots;
}

/** Ids of `rootId` and everything drawn beneath it; null when there is nothing to dim. */
function subtreeOf(layout: Layout, rootId: number | null): ReadonlySet<number> | null {
  if (rootId === null || !layout.byId.has(rootId)) return null;
  const kids = new Map<number, number[]>();
  for (const p of layout.nodes) {
    if (p.parent === null) continue;
    const list = kids.get(p.parent);
    if (list) list.push(p.id);
    else kids.set(p.parent, [p.id]);
  }
  const inside = new Set<number>();
  const stack = [rootId];
  for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
    inside.add(id);
    stack.push(...(kids.get(id) ?? []));
  }
  return inside;
}

/** Whether a leaf's outward label waits for a closer zoom (compact trees, phones). */
function leafLabelHidden(n: ViewNode | undefined, k: number, compact: boolean): boolean {
  return compact && k < COMPACT_LABEL_K && n !== undefined && n.child_count === 0;
}

interface SelectedRingProps {
  p: NodePos;
  store: Store;
  expanded: ReadonlySet<number>;
  k: number;
  turn: number;
  placed: ReadonlySet<number>;
  compact: boolean;
}

/** The ring around the selected node: a rounded box around an area's pill. */
function SelectedRing(props: SelectedRingProps): ReactElement | null {
  const { p, store, expanded, k, turn, placed, compact } = props;
  const n = store.nodes.get(p.id);
  if (!n) return null;
  if (isNestedArea(n, p)) {
    const font = (FONT * onScreenGrowth(k)) / k;
    const pad = font * 0.4;
    const mode = nestedMode(n, p, k, turn, placed, compact);
    const outward = labelMode(p, k).outward;
    const pill = nestedPill(
      n,
      hiddenBeneath(n, p, expanded),
      font,
      outward ? outwardMaxChars(k) : 22,
      store.meta?.today ?? "",
    );
    const at = `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})`;
    if (mode === "compact")
      return <circle className="selected-ring" cx={p.x} cy={p.y} r={pill.hh + pad} />;
    const deg = (p.angle * 180) / Math.PI - 90;
    const { x0 } = nestedSpan(pill, mode, font);
    return (
      <rect
        className="selected-ring"
        transform={`${at} rotate(${nestedFrame(mode, deg, turn).toFixed(2)})`}
        x={x0 - pad}
        y={-pill.hh - pad}
        width={pill.w + 2 * pad}
        height={2 * (pill.hh + pad)}
        rx={pill.hh + pad}
      />
    );
  }
  if (isAreaPill(n, p)) {
    const font = (FONT * onScreenGrowth(k)) / k;
    const { hw, hh } = pillHalf(areaPillText(n, hiddenBeneath(n, p, expanded)), font);
    const pad = font * 0.4;
    return (
      <rect
        className="selected-ring"
        transform={`translate(${p.x.toFixed(1)} ${p.y.toFixed(1)}) rotate(${(-turn).toFixed(2)})`}
        x={-hw - pad}
        y={-hh - pad}
        width={2 * (hw + pad)}
        height={2 * (hh + pad)}
        rx={hh + pad}
      />
    );
  }
  return <circle className="selected-ring" cx={p.x} cy={p.y} r={glyphBase(n, p, store) + 7} />;
}

interface EdgesProps {
  layout: Layout;
  /** The subtree that stays bright; edges into anything else fade. */
  dim: ReadonlySet<number> | null;
}

const Edges = memo(function Edges({ layout, dim }: EdgesProps) {
  // Two paths for every edge (bright and faded): a few thousand segments cost two DOM nodes.
  const { bright, faded } = useMemo(() => {
    const on: string[] = [];
    const off: string[] = [];
    for (const n of layout.nodes) {
      if (n.parent === null) continue;
      const p = layout.byId.get(n.parent);
      if (!p) continue;
      (dim && !dim.has(n.id) ? off : on).push(edgePath(p, n));
    }
    return { bright: on.join(""), faded: off.join("") };
  }, [layout, dim]);
  return (
    <>
      <path className="edges" d={bright} aria-hidden="true" />
      {faded && <path className="edges dim" d={faded} aria-hidden="true" />}
    </>
  );
});

interface NodesProps {
  layout: Layout;
  store: Store;
  expanded: ReadonlySet<number>;
  loading: ReadonlySet<number>;
  /** Zoom bucket: decides which labels show and how long they may be. */
  k: number;
  /** The tree's rotation, degrees: labels are turned to stay readable under it. */
  turn: number;
  /** Colour slot of each drawn area. */
  areaSlots: ReadonlyMap<number, number>;
  /** The subtree that stays bright; every other node fades. */
  dim: ReadonlySet<number> | null;
  /** Phone: leaves' labels wait for a closer zoom. */
  compact: boolean;
  /** Inner labels (and open nested areas' pills) that have room, from `placeInner`. */
  placed: ReadonlySet<number>;
}

/** Characters in a label with its marker glyphs, for estimating its width. */
function labelChars(label: string, ms: readonly { glyph: string }[]): number {
  let chars = label.length;
  for (const m of ms) chars += 1 + m.glyph.length;
  return chars;
}

/** Whether a node shows a label at zoom bucket `k`, and whether it runs outward. */
function labelMode(p: NodePos, k: number): { show: boolean; outward: boolean } {
  // A label shows when its wedge is tall enough on screen for one line of text.
  // The hub's and the areas' (depth 1) labels always show.
  const show = p.depth <= 1 || p.room * k >= FONT * onScreenGrowth(k) + 2;
  // An open inner node gets a short level label under it; a leaf or a collapsed node
  // a long one running outward (nothing else is drawn in its wedge beyond it).
  const outward = p.depth > 0 && p.childCount === 0;
  return { show, outward };
}

/** Offset of an inner label's baseline below its node, layout units. */
function innerLabelY(p: NodePos, r: number, z: number, font: number): number {
  return r * z + font * (p.depth === 0 ? 1.4 : 1.25);
}

/**
 * Which inner labels show at zoom bucket `k` and turn `turn` without colliding with each
 * other or with a node glyph. Boxes are in layout units, in the turned frame where inner
 * labels read horizontally. An area's pill is a glyph: it holds the area's label.
 */
function placeInner(
  layout: Layout,
  store: Store,
  expanded: ReadonlySet<number>,
  k: number,
  turn: number,
): Set<number> {
  const today = store.meta?.today ?? "";
  const font = (FONT * onScreenGrowth(k)) / k;
  const items: LabelBox[] = [];
  for (const p of layout.nodes) {
    const n = store.nodes.get(p.id);
    if (!n) continue;
    const at = screenOf({ x: 0, y: 0, k: 1, r: turn }, p);
    if (isAreaPill(n, p)) {
      const { hw, hh } = pillHalf(areaPillText(n, hiddenBeneath(n, p, expanded)), font);
      items.push({ id: p.id, x: at.x - hw, y: at.y - hh, width: 2 * hw, height: 2 * hh, rank: -1 });
      continue;
    }
    if (isNestedArea(n, p)) {
      // Its ring always shows; an open one competes for room for its whole pill.
      const pill = nestedPill(n, hiddenBeneath(n, p, expanded), font, 22, today);
      const hh = pill.hh;
      items.push({ id: p.id, x: at.x - hh, y: at.y - hh, width: 2 * hh, height: 2 * hh, rank: -1 });
      if (p.childCount > 0)
        items.push({
          id: p.id,
          x: at.x - pill.w / 2,
          y: at.y - hh,
          width: pill.w,
          height: 2 * hh,
          rank: innerLabelRank(p.depth, n.descendant_count),
        });
      continue;
    }
    const r = glyphBase(n, p, store);
    const z = glyphScale(k, p.room, r);
    const half = r * z;
    items.push({
      id: p.id,
      x: at.x - half,
      y: at.y - half,
      width: 2 * half,
      height: 2 * half,
      rank: -1,
    });
    const { show, outward } = labelMode(p, k);
    if (!show || outward) continue;
    const label = clip(n.title, p.depth === 0 ? 40 : 22);
    const width =
      labelWidth(labelChars(label, markers(n, today)), font) +
      font * 0.3 +
      2 * docWidth(docKindsOf(n).length, font);
    const baseline = at.y + innerLabelY(p, r, z, font);
    items.push({
      id: p.id,
      x: at.x - width / 2,
      y: baseline - font,
      width,
      height: font * 1.25,
      rank: innerLabelRank(p.depth, n.descendant_count),
      // The hub's and depth-1 labels always show.
      fixed: p.depth <= 1,
    });
  }
  return placeInnerLabels(items);
}

/** Point `d` layout units out along a spoke at `deg` degrees (0 = right). */
function along(deg: number, d: number): string {
  const a = (deg * Math.PI) / 180;
  return `translate(${(Math.cos(a) * d).toFixed(1)} ${(Math.sin(a) * d).toFixed(1)})`;
}

/** The +/− badge that expands or collapses a node. */
function Toggle({ at, open, scale }: { at: string; open: boolean; scale?: number }): ReactElement {
  return (
    <g
      data-toggle="1"
      className="toggle"
      aria-hidden="true"
      transform={scale === undefined ? at : `${at} scale(${scale.toFixed(3)})`}
    >
      <circle r={6} className="toggle-bg" />
      <path className="toggle-glyph" d={open ? "M-3 0H3" : "M-3 0H3M0 -3V3"} />
    </g>
  );
}

interface AreaPillProps {
  text: string;
  slot: number;
  font: number;
  turn: number;
  /** The spoke's direction, degrees (0 = right): the toggle sits beyond the pill along it. */
  deg: number;
  prio: number | null;
  ownPrio: boolean;
  collapsed: boolean;
  busy: boolean;
  alert: boolean;
  /** Whether the area has children (shows the +/− badge), and whether it is open. */
  toggle: { open: boolean } | null;
}

/**
 * An area: a pill in its area colour with the label inside, reading horizontally whatever
 * the turn. Its rings follow the pill's outline. Sizes follow the label font.
 */
function AreaPill(props: AreaPillProps): ReactElement {
  const { text, slot, font, turn, deg, prio, ownPrio, collapsed, busy, alert, toggle } = props;
  const { hw, hh } = pillHalf(text, font);
  // Glyph sizes are drawn for a FONT-sized label.
  const s = font / FONT;
  const outline = (cls: string, grow: number) => (
    <rect
      className={cls}
      x={-hw - grow}
      y={-hh - grow}
      width={2 * (hw + grow)}
      height={2 * (hh + grow)}
      rx={hh + grow}
    />
  );
  // The toggle sits where the spoke leaves the pill, plus its own radius and a gap.
  const a = ((deg + turn) * Math.PI) / 180;
  const exit = Math.min(
    Math.abs(Math.cos(a)) > 1e-6 ? hw / Math.abs(Math.cos(a)) : Infinity,
    Math.abs(Math.sin(a)) > 1e-6 ? hh / Math.abs(Math.sin(a)) : Infinity,
  );
  return (
    <>
      <g transform={turn ? `rotate(${(-turn).toFixed(2)})` : undefined}>
        {prio !== null && outline(`prio p${prio} ${ownPrio ? "own" : "inherited"}`, 3.5 * s)}
        {collapsed && outline("collapsed-halo", (prio ? 7 : 4) * s)}
        {busy && outline("busy pill-busy", 9 * s)}
        <rect
          className="shape area-pill"
          x={-hw}
          y={-hh}
          width={2 * hw}
          height={2 * hh}
          rx={hh}
          style={{ fill: `var(--area-${slot})` }}
        />
        <text className="area-label" dy="0.35em" fontSize={font}>
          {text}
        </text>
        {alert && <circle className="alert-dot" cx={hw - hh * 0.4} cy={-hh * 0.8} r={3.2 * s} />}
      </g>
      {toggle && <Toggle at={along(deg, exit + 8 * s)} open={toggle.open} scale={s} />}
    </>
  );
}

interface NestedAreaPillProps {
  pill: NestedPill;
  mode: NestedMode;
  slot: number;
  font: number;
  turn: number;
  /** The spoke's direction, degrees (0 = right). */
  deg: number;
  /** Share of its children done, for the ring. */
  progress: number;
  ms: readonly { key: string; cls: string; glyph: string }[];
  prio: number | null;
  ownPrio: boolean;
  collapsed: boolean;
  busy: boolean;
  alert: boolean;
  toggle: { open: boolean } | null;
}

/**
 * A nested area: a pill outlined in its top-level area's colour holding, left to right,
 * its progress ring, its title (with markers) and the count hidden beneath. Without room
 * for the text ("compact") only the ring shows, in an outlined circle.
 */
function NestedAreaPill(props: NestedAreaPillProps): ReactElement {
  const { pill, mode, slot, font, turn, deg, progress, ms, prio, ownPrio } = props;
  const { collapsed, busy, alert, toggle } = props;
  const s = font / FONT;
  const { hh, rr } = pill;
  const circ = 2 * Math.PI * rr;
  const ring = font * 0.17;
  const colour = { ["--outline" as string]: `var(--area-${slot})` };
  const arc = (cx: number, frame: number) =>
    progress > 0 && (
      <circle
        className="progress-arc"
        cx={cx}
        r={rr}
        style={{ strokeWidth: ring }}
        transform={`rotate(${(-90 - frame - turn).toFixed(2)} ${cx.toFixed(2)} 0)`}
        strokeDasharray={`${(progress * circ).toFixed(2)} ${circ.toFixed(2)}`}
      />
    );
  const halos = (shape: (cls: string, grow: number) => ReactElement) => (
    <>
      {prio !== null && shape(`prio p${prio} ${ownPrio ? "own" : "inherited"}`, 3.5 * s)}
      {collapsed && shape("collapsed-halo", (prio ? 7 : 4) * s)}
      {busy && shape("busy pill-busy", 9 * s)}
    </>
  );
  if (mode === "compact") {
    return (
      <g className="nested-area" style={colour}>
        {halos((cls, grow) => (
          <circle className={cls} r={hh + grow} />
        ))}
        <circle className="nested-pill" r={hh} />
        <circle className="track nested-track" r={rr} style={{ strokeWidth: ring }} />
        {arc(0, 0)}
        {alert && <circle className="alert-dot" cx={hh * 0.7} cy={-hh * 0.7} r={3.2 * s} />}
        {toggle && <Toggle at={along(deg, hh + 8 * s)} open={toggle.open} scale={s} />}
      </g>
    );
  }
  const frame = nestedFrame(mode, deg, turn);
  const { x0, outer } = nestedSpan(pill, mode, font);
  const cx = x0 + pill.padL + rr;
  let reach = outer;
  if (mode === "centre") {
    // The toggle sits where the spoke leaves the pill, as for a top-level area.
    const a = ((deg + turn) * Math.PI) / 180;
    reach = Math.min(
      Math.abs(Math.cos(a)) > 1e-6 ? pill.w / 2 / Math.abs(Math.cos(a)) : Infinity,
      Math.abs(Math.sin(a)) > 1e-6 ? hh / Math.abs(Math.sin(a)) : Infinity,
    );
  }
  return (
    <g className="nested-area" style={colour}>
      <g transform={`rotate(${frame.toFixed(2)})`}>
        {halos((cls, grow) => (
          <rect
            className={cls}
            x={x0 - grow}
            y={-hh - grow}
            width={pill.w + 2 * grow}
            height={2 * (hh + grow)}
            rx={hh + grow}
          />
        ))}
        <rect className="nested-pill" x={x0} y={-hh} width={pill.w} height={2 * hh} rx={hh} />
        <circle className="track nested-track" cx={cx} r={rr} style={{ strokeWidth: ring }} />
        {arc(cx, frame)}
        <text className="nested-label" x={cx + rr + pill.gap} dy="0.35em" fontSize={font}>
          {pill.title}
          {ms.map((m) => (
            <tspan key={m.key} className={`marker ${m.cls}`}>
              {" " + m.glyph}
            </tspan>
          ))}
          {pill.count && (
            <tspan className="nested-count" dx={pill.countGap}>
              {pill.count}
            </tspan>
          )}
        </text>
        {alert && (
          <circle className="alert-dot" cx={x0 + pill.w - hh * 0.4} cy={-hh * 0.8} r={3.2 * s} />
        )}
      </g>
      {toggle && <Toggle at={along(deg, reach + 8 * s)} open={toggle.open} scale={s} />}
    </g>
  );
}

/** A page icon's size in label font sizes, and the gap after it. */
const DOC_ICON = 1.1;
const DOC_GAP = 0.3;
/** Characters an icon is worth when estimating a label's length. */
const DOC_CHARS = 2;

/** Width the page icons take before an outward label, layout units at label font size `font`. */
function docWidth(count: number, font: number): number {
  return count === 0 ? 0 : count * (font * (DOC_ICON + DOC_GAP));
}

/** One page icon on the tree: the same line icon as everywhere else, with a tooltip. */
function DocGlyph({
  kind,
  x,
  y,
  size,
}: {
  kind: "roadmap" | "takeaway";
  x: number;
  y: number;
  size: number;
}): ReactElement {
  return (
    <g
      className={`doc-glyph doc-glyph-${kind}`}
      transform={`translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${(size / 16).toFixed(3)})`}
    >
      <title>{docIndicatorLabel(kind)}</title>
      {iconPaths(kind)}
    </g>
  );
}

const Nodes = memo(function Nodes(props: NodesProps) {
  const { layout, store, expanded, loading, k, turn, areaSlots, dim, compact, placed } = props;
  const today = store.meta?.today ?? "";
  // Labels keep the same size on screen when zoomed out and grow gently with glyphs past 1x.
  const grow = onScreenGrowth(k);
  const font = (FONT * grow) / k;

  // Progress depends on the store only, so a zoom or turn does not recount it.
  const progressById = useMemo(() => progressMap(layout, store), [layout, store]);
  return (
    <g className="nodes">
      {layout.nodes.map((p) => {
        const n = store.nodes.get(p.id);
        if (!n) return null;
        const parent = isParent(n, p, store);
        const epic = isEpicGlyph(n, p);
        const r = glyphBase(n, p, store);
        const hasKids = n.child_count > 0;
        const isOpen = expanded.has(n.id) && p.childCount > 0;
        const collapsed = hasKids && !isOpen;
        const busy = loading.has(n.id);
        const ms = markers(n, today);
        const docs = docKindsOf(n);
        const docW = docWidth(docs.length, font);
        const area = isAreaPill(n, p);
        const nested = isNestedArea(n, p);
        const { show, outward } = labelMode(p, k);
        // Inner labels also give way to a higher-ranked label or a glyph they would cover.
        // An area's label is in its pill; a compact tree keeps leaves unlabelled until close.
        const showLabel =
          !area &&
          !nested &&
          show &&
          !leafLabelHidden(n, k, compact) &&
          (outward || placed.has(n.id));
        const maxChars = p.depth === 0 ? 40 : outward ? outwardMaxChars(k) : 22;
        const missing = missingChildren(store, n.id);
        const hidden = collapsed ? n.descendant_count : 0;
        const label = clip(n.title, maxChars);
        const describe = [
          epic ? "epic" : n.kind,
          STATUS_LABEL[n.status],
          n.effective_priority ? `priority ${n.effective_priority}` : "",
          ...ms.map((m) => m.title),
          ...docs.map((k) => docIndicatorLabel(k).toLowerCase()),
          hidden ? `${hidden} hidden beneath` : "",
        ]
          .filter(Boolean)
          .join(", ");
        const prio = n.effective_priority;
        const ownPrio = n.priority !== null;
        const deg = (p.angle * 180) / Math.PI - 90;
        const flip = labelFlip(p.angle, turn);
        const rot = flip ? deg + 180 : deg;
        // Zoomed out, glyphs grow back toward their on-screen size, but never wider than
        // the node's wedge, so a dense ring does not turn into a smear. Zoomed in they grow
        // in step with the labels.
        const z = glyphScale(k, p.room, r);
        const offset = (hasKids ? r + 20 : r + 6) * z;
        const progress = parent && !area && p.depth > 0 ? (progressById.get(n.id) ?? 0) : 0;
        const cls = [
          "node",
          `s-${n.status}`,
          `k-${n.kind}`,
          p.depth === 0 ? "root" : "",
          epic ? "epic" : "",
          parent ? "parent" : "leaf",
          n.deferred ? "deferred" : "",
          collapsed ? "collapsed" : "",
          n.is_next ? "is-next" : "",
          dim && !dim.has(n.id) ? "dim" : "",
        ]
          .filter(Boolean)
          .join(" ");
        return (
          <g
            key={n.id}
            className={cls}
            transform={`translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})`}
            data-id={n.id}
            tabIndex={0}
            role="treeitem"
            aria-label={`${spokeId(n.id)} ${n.title}: ${describe}`}
            aria-expanded={hasKids ? isOpen : undefined}
          >
            <title>{`${spokeId(n.id)}  ${n.title}\n${describe}`}</title>
            {nested ? (
              <NestedAreaPill
                pill={nestedPill(n, hidden, font, outward ? outwardMaxChars(k) : 22, today)}
                mode={nestedMode(n, p, k, turn, placed, compact)}
                slot={areaSlots.get(n.id) ?? 1}
                font={font}
                turn={turn}
                deg={deg}
                progress={progressById.get(n.id) ?? 0}
                ms={ms}
                prio={prio}
                ownPrio={ownPrio}
                collapsed={collapsed}
                busy={busy}
                alert={isAlert(n, today)}
                toggle={hasKids ? { open: isOpen } : null}
              />
            ) : area ? (
              <AreaPill
                text={areaPillText(n, hidden)}
                slot={areaSlots.get(n.id) ?? 1}
                font={font}
                turn={turn}
                deg={deg}
                prio={prio}
                ownPrio={ownPrio}
                collapsed={collapsed}
                busy={busy}
                alert={isAlert(n, today)}
                toggle={hasKids ? { open: isOpen } : null}
              />
            ) : (
              <g transform={Math.abs(z - 1) < 1e-3 ? undefined : `scale(${z.toFixed(3)})`}>
                {prio !== null && p.depth > 0 && (
                  <circle
                    className={`prio p${prio} ${ownPrio ? "own" : "inherited"}`}
                    r={r + 3.5}
                  />
                )}
                {collapsed && <circle className="collapsed-halo" r={r + (prio ? 7 : 4)} />}
                {busy && <circle className="busy" r={r + 9} />}
                {epic ? (
                  <path
                    className="shape"
                    d={hexagon(r)}
                    transform={`rotate(${((p.angle * 180) / Math.PI).toFixed(2)})`}
                  />
                ) : p.depth > 0 && parent ? (
                  <>
                    <circle className="shape track" r={r} />
                    {progress > 0 && (
                      <circle
                        className="progress-arc"
                        r={r}
                        transform={`rotate(${(-90 - turn).toFixed(2)})`}
                        strokeDasharray={`${(progress * PARENT_C).toFixed(2)} ${PARENT_C.toFixed(2)}`}
                      />
                    )}
                  </>
                ) : (
                  <circle className="shape" r={r} />
                )}
                {isAlert(n, today) && (
                  <circle className="alert-dot" cx={r * 0.8} cy={-r * 0.8} r={3.2} />
                )}
                {hasKids && p.depth > 0 && <Toggle at={along(deg, r + 10)} open={isOpen} />}
              </g>
            )}
            {showLabel &&
              (() => {
                const text = !outward ? (
                  <text
                    className="label inner-label"
                    y={innerLabelY(p, r, z, font)}
                    fontSize={font}
                  >
                    {label}
                    {ms.map((m) => (
                      <tspan key={m.key} className={`marker ${m.cls}`}>
                        {" " + m.glyph}
                      </tspan>
                    ))}
                  </text>
                ) : (
                  <text
                    className="label"
                    x={flip ? -offset - docW : offset + docW}
                    dy="0.35em"
                    textAnchor={flip ? "end" : "start"}
                    fontSize={font}
                  >
                    {label}
                    {ms.map((m) => (
                      <tspan key={m.key} className={`marker ${m.cls}`}>
                        {" " + m.glyph}
                      </tspan>
                    ))}
                    {hidden > 0 && <tspan className="hidden-count">{` +${hidden}`}</tspan>}
                    {missing > 0 && (
                      <tspan className="hidden-count">{` (+${missing} not loaded)`}</tspan>
                    )}
                    {busy && <tspan className="hidden-count"> loading…</tspan>}
                  </text>
                );
                const at = outward
                  ? `rotate(${rot.toFixed(2)})`
                  : turn
                    ? `rotate(${(-turn).toFixed(2)})`
                    : undefined;
                // The page icons sit before an outward label (exact) and after an inner one
                // (past the estimated end of its centred text).
                const iconSize = font * DOC_ICON;
                const glyphs = docs.map((kind, i) => {
                  const step = iconSize + font * DOC_GAP;
                  const inner = labelWidth(labelChars(label, ms), font) / 2 + font * 0.25;
                  const x = outward
                    ? flip
                      ? -offset - i * step - iconSize
                      : offset + i * step
                    : inner + i * step;
                  const y = outward ? -iconSize / 2 : innerLabelY(p, r, z, font) - iconSize * 0.85;
                  return <DocGlyph key={kind} kind={kind} x={x} y={y} size={iconSize} />;
                });
                return (
                  <g transform={at}>
                    {glyphs}
                    {text}
                  </g>
                );
              })()}
            {needsFetch(store, n.id) && !busy && collapsed && <desc>children load on expand</desc>}
          </g>
        );
      })}
    </g>
  );
});
