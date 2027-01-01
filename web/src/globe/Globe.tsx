// The 3D globe: the same tree, selection and actions as the 2D map, on a sphere. Loaded only
// when 3D is turned on; everything from three.js lives behind this file.
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactElement,
} from "react";
import { areaOf, slotAt } from "../areas";
import { docKindsOf } from "../DocIndicators";
import { docIndicatorLabel } from "../docs";
import { clip, isAlert, isClosed, isEpic, markers, spokeId, STATUS_LABEL } from "../format";
import type { Glow, GraphProps } from "../Graph";
import { progressOf, treeProgress } from "../progress";
import type { Layout } from "../layout";
import { anchorOf, drawnLinks, selectedLinks } from "../linkGeometry";
import { knownChildren, ROOT_ID, type Store } from "../treeStore";
import type { ViewNode } from "../types";
import { Engine, type Dress } from "./engine";
import { listen } from "./gestures";
import "./globe.css";
import type { LabelText } from "./labels";
import { layoutGlobe } from "./layout3d";
import type { Level, Quality } from "./quality";
import { modeFor, themeEntry, type Mode } from "./themes";
import type { GlobeColours, GlobeLink, NodeLook } from "./world";

export interface GlobeProps extends Pick<
  GraphProps,
  | "store"
  | "expanded"
  | "loading"
  | "selected"
  | "fitKey"
  | "onSelect"
  | "onToggle"
  | "onMenu"
  | "areaSlotOf"
> {
  /** The 2D layout: which nodes are open right now, parents first. */
  layout: Layout;
  /** The node the globe grows from: the root, or the isolated one. */
  rootId: number;
  /** Children after the filters, open or not: places do not change when a branch is closed. */
  childrenOf: (id: number) => readonly number[];
  focusRequest: { id: number; seq: number } | null;
  linksRequest: { id: number; seq: number } | null;
  dimOutside: number | null;
  compact: boolean;
  highlight: readonly Glow[];
  /** Something covers the globe: it stays as it is and stops drawing. */
  covered: boolean;
  quality: Quality;
  /** A theme's id. */
  theme: string;
  /** The level in use: what Auto has picked, or the chosen one. */
  onLevel: (level: Level) => void;
  onFail: (reason: string) => void;
}

const LIGHT = "(prefers-color-scheme: light)";
const NO_THEME = "This 3D theme could not be loaded, so the tree went back to 2D.";
const MOST_LABELS = 30;
const MOST_LABELS_PHONE = 12;
/** On a phone the details sheet covers all but this part of the globe. */
const PHONE_ROOM = 0.38;

/** Reads the globe's own palette from its element. */
function palette(el: HTMLElement): { of: (name: string) => string; scene: GlobeColours } {
  const style = getComputedStyle(el);
  const of = (name: string): string => style.getPropertyValue(name).trim() || "#ffffff";
  return {
    of,
    scene: {
      background: of("--space"),
      core: of("--accent"),
      focus: of("--focus"),
      related: of("--accent"),
      blocks: of("--alert"),
      done: of("--done"),
    },
  };
}

/** The colour variable that stands for a node: what is wrong, then its status, then its area. */
function colourName(n: ViewNode, areaColour: string, today: string): string {
  if (isAlert(n, today)) return "--alert";
  if (n.status === "open") return areaColour;
  return `--${n.status.replace("_", "-")}`;
}

function glowOf(n: ViewNode, today: string): number {
  if (isClosed(n)) return 0.02;
  if (n.deferred) return 0.01;
  if (isAlert(n, today) || n.status === "in_progress") return 0.9;
  if (n.is_next || n.effective_priority === 1) return 0.55;
  return n.kind === "area" ? 0.4 : 0.14;
}

/** What a theme tells apart: areas, epics, other parents and single to-dos. */
function formOf(n: ViewNode): NodeLook["form"] {
  if (n.kind === "area") return "area";
  if (isEpic(n)) return "gem";
  return n.child_count > 0 ? "sphere" : "star";
}

/**
 * How much of a node is done, where the 2D map draws it as a ring: on parents other than epics and
 * top-level areas. The core's ring is for everything beneath it.
 */
function ringOf(n: ViewNode, store: Store, rootId: number): number | null {
  if (n.id === rootId) return treeProgress(rootId, store);
  const parent = n.child_count > 0 || knownChildren(store, n.id).length > 0;
  if (!parent || isEpic(n) || (n.kind === "area" && n.parent === rootId)) return null;
  return progressOf(n, store);
}

/** The page's own mode, as it changes. */
function usePageMode(): Mode {
  const [light, setLight] = useState(() => window.matchMedia(LIGHT).matches);
  useEffect(() => {
    const query = window.matchMedia(LIGHT);
    const read = () => setLight(query.matches);
    query.addEventListener("change", read);
    return () => query.removeEventListener("change", read);
  }, []);
  return light ? "light" : "dark";
}

/** What a screen reader hears for a node: the same words as on the 2D map. */
function describe(n: ViewNode, closed: boolean, today: string): string {
  return [
    isEpic(n) ? "epic" : n.kind,
    STATUS_LABEL[n.status],
    n.effective_priority ? `priority ${n.effective_priority}` : "",
    ...markers(n, today).map((m) => m.title),
    ...docKindsOf(n).map((k) => docIndicatorLabel(k).toLowerCase()),
    closed && n.descendant_count ? `${n.descendant_count} hidden beneath` : "",
  ]
    .filter(Boolean)
    .join(", ");
}

/** Which region of the globe each node is in: its index among the root's children. */
function regions(layout: Layout): Map<number, number> {
  const out = new Map<number, number>();
  let next = 0;
  for (const p of layout.nodes) {
    if (p.depth === 1) out.set(p.id, next++);
    else if (p.parent !== null) {
      const above = out.get(p.parent);
      if (above !== undefined) out.set(p.id, above);
    }
  }
  return out;
}

function useColourOf(
  { store, rootId, areaSlotOf, layout }: GlobeProps,
  today: string,
): (n: ViewNode) => string {
  const byRegion = useMemo(() => regions(layout), [layout]);
  return useMemo(() => {
    const areaColour = (id: number): string => {
      if (id === rootId) return "--accent";
      // An isolated branch is all one area: its own branches take the colours instead.
      const slot =
        rootId === ROOT_ID ? areaSlotOf?.(areaOf(store, id) ?? 0) : slotAt(byRegion.get(id) ?? 0);
      return slot == null ? "--accent" : `--area-${String(slot)}`;
    };
    return (n) => colourName(n, areaColour(n.id), today);
  }, [store, rootId, areaSlotOf, byRegion, today]);
}

export default function Globe(props: GlobeProps): ReactElement {
  const { store, layout, rootId, childrenOf, expanded, loading, selected } = props;
  const box = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const engine = useRef<Engine | null>(null);
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });

  // ---- one engine for as long as 3D is on ----
  useEffect(() => {
    if (!box.current || !stage.current || !overlay.current) return;
    const el = box.current;
    const made = new Engine({
      stage: stage.current,
      overlay: overlay.current,
      onFail: (reason) => latest.current.onFail(reason),
      onReady: () => el.classList.add("ready"),
      quality: latest.current.quality,
      compact: latest.current.compact,
      onLevel: (level) => latest.current.onLevel(level),
    });
    engine.current = made;
    const unlisten = listen(el, {
      nodeAt: (x, y, touch) => made.nodeAt(x, y, touch),
      onGrab: () => made.grab(),
      onTurn: (dx, dy) => made.turn(dx, dy),
      onRelease: () => made.release(),
      onPan: (dx, dy) => made.pan(dx, dy),
      onZoom: (factor, at) => made.zoom(factor, false, at),
      onPoint: (at) => made.setPointer(at),
      onClick: (id) => {
        latest.current.onSelect(id);
        made.flyTo(id, latest.current.compact ? (1 - PHONE_ROOM) / 2 : 0);
      },
      onToggle: (id) => latest.current.onToggle(id),
      onMenu: (id, x, y, via) => latest.current.onMenu(id, x, y, via),
    });
    return () => {
      unlisten();
      made.dispose();
      engine.current = null;
      el.classList.remove("ready");
    };
  }, []);

  // ---- the theme, whose code comes only when it is chosen ----
  const entry = themeEntry(props.theme);
  const mode = modeFor(entry, usePageMode());
  const [worn, setWorn] = useState<Omit<Dress, "colours"> | null>(null);
  useEffect(() => {
    let live = true;
    entry.load().then(
      ({ theme }) => live && setWorn({ theme, mode }),
      () => live && latest.current.onFail(NO_THEME),
    );
    return () => {
      live = false;
    };
  }, [entry, mode]);
  // After the page has the theme's colours, which are read from it here.
  useEffect(() => {
    if (worn && box.current)
      engine.current?.setTheme({ ...worn, colours: palette(box.current).scene });
  }, [worn]);

  // ---- what it shows ----
  const today = store.meta?.today ?? "";
  const colourOf = useColourOf(props, today);
  const globe = useMemo(
    () => (store.nodes.has(rootId) ? layoutGlobe(rootId, childrenOf) : null),
    [store, rootId, childrenOf],
  );
  const shown = useMemo(() => new Set(layout.nodes.map((p) => p.id)), [layout]);
  useEffect(() => {
    if (!box.current) return;
    const colours = palette(box.current);
    const look = (id: number): NodeLook => {
      const n = store.nodes.get(id);
      return n
        ? {
            colour: colours.of(colourOf(n)),
            glow: glowOf(n, today),
            form: formOf(n),
            progress: ringOf(n, store, rootId),
          }
        : { colour: colours.of("--accent"), glow: 0, form: "star", progress: null };
    };
    engine.current?.setTree({
      layout: globe ?? { nodes: [], byId: new Map(), radius: 0 },
      shown,
      look,
    });
  }, [globe, shown, store, colourOf, today, rootId, worn]);

  const links = useMemo<{ lines: GlobeLink[]; tags: Map<number, LabelText> }>(() => {
    const own = selected === null ? [] : selectedLinks(store.nodes.get(selected), layout);
    const tags = new Map<number, LabelText>();
    for (const l of own) {
      const blocks = l.to.id === l.far.id ? "Blocks" : "Blocked by";
      tags.set(l.far.id, {
        text: l.kind === "blocks" ? `${blocks} ${l.name}` : l.name,
        cls: `link ${l.kind}`,
        colour: "",
        marks: [],
        hidden: 0,
        toggle: null,
      });
    }
    const line =
      (strong: boolean) => (l: (typeof own)[number] | ReturnType<typeof drawnLinks>[number]) => ({
        from: l.from.id,
        to: l.to.id,
        kind: l.kind,
        strong,
      });
    const all = drawnLinks(layout, (id) => store.nodes.get(id));
    return { lines: [...all.map(line(false)), ...own.map(line(true))], tags };
  }, [selected, store, layout]);
  useEffect(() => engine.current?.setLinks(links.lines), [links]);

  useEffect(() => {
    const made = new Map<number, LabelText | null>();
    const textOf = (id: number): LabelText | null => {
      let text = made.get(id);
      if (text === undefined) {
        const n = store.nodes.get(id);
        text = n ? labelText(n, store, expanded, loading, colourOf(n), rootId, today) : null;
        made.set(id, text);
      }
      return text;
    };
    engine.current?.setLabels(textOf, links.tags);
  }, [store, expanded, loading, colourOf, rootId, today, links]);

  const { compact, dimOutside, covered, highlight, quality } = props;
  useEffect(() => engine.current?.setQuality(quality), [quality]);
  useEffect(
    () => engine.current?.setMostLabels(compact ? MOST_LABELS_PHONE : MOST_LABELS),
    [compact],
  );
  useEffect(() => engine.current?.setSelected(selected), [selected]);
  useEffect(() => engine.current?.setPaused(covered), [covered]);
  const bright = useMemo(() => {
    if (dimOutside === null || !layout.byId.has(dimOutside)) return null;
    const ids = new Set([dimOutside]);
    // Parents come first, so one pass finds the whole branch.
    for (const p of layout.nodes) if (p.parent !== null && ids.has(p.parent)) ids.add(p.id);
    return ids;
  }, [layout, dimOutside]);
  useEffect(() => engine.current?.setBright(bright), [bright]);
  useEffect(() => {
    const g = highlight.at(-1);
    engine.current?.setFound(g ? { id: g.id, key: g.step } : null);
  }, [highlight]);

  // ---- requests to move, each followed once its node is on the globe ----
  const { fitKey, focusRequest, linksRequest } = props;
  const done = useRef({
    fit: fitKey,
    focus: focusRequest?.seq ?? 0,
    links: linksRequest?.seq ?? 0,
  });
  useEffect(() => {
    if (done.current.fit === fitKey || layout.nodes.length === 0) return;
    done.current.fit = fitKey;
    engine.current?.fit();
  }, [fitKey, layout]);
  useEffect(() => {
    if (!focusRequest || done.current.focus === focusRequest.seq) return;
    if (!layout.byId.has(focusRequest.id)) return;
    done.current.focus = focusRequest.seq;
    const sheet = compact && selected === focusRequest.id;
    engine.current?.flyTo(focusRequest.id, sheet ? (1 - PHONE_ROOM) / 2 : 0);
  }, [focusRequest, layout, compact, selected]);
  useEffect(() => {
    if (!linksRequest || done.current.links === linksRequest.seq) return;
    if (!layout.byId.has(linksRequest.id)) return;
    done.current.links = linksRequest.seq;
    const far = (store.nodes.get(linksRequest.id)?.links ?? []).flatMap(
      (l) => anchorOf(l, layout)?.id ?? [],
    );
    engine.current?.frameNodes([linksRequest.id, ...far], compact ? PHONE_ROOM : 1);
  }, [linksRequest, layout, store, compact]);

  return (
    <div
      className="globe"
      ref={box}
      inert={covered}
      data-mode={worn?.mode ?? mode}
      style={worn?.theme.css?.[worn.mode]}
    >
      <div className="globe-stage" ref={stage} />
      <div className="globe-labels" ref={overlay} aria-hidden="true" />
      <NodeList
        {...props}
        today={today}
        onFocus={(id) => engine.current?.setFocused(id)}
        screenOf={(id) => engine.current?.screenOf(id) ?? { x: 0, y: 0 }}
      />
      <div className="zoom-buttons" role="group" aria-label="Zoom">
        <button
          type="button"
          onClick={() => engine.current?.zoom(1.4, true)}
          aria-label="Zoom in"
          title="Zoom in"
        >
          +
        </button>
        <button
          type="button"
          onClick={() => engine.current?.zoom(1 / 1.4, true)}
          aria-label="Zoom out"
          title="Zoom out"
        >
          −
        </button>
        <button
          type="button"
          onClick={() => engine.current?.fit()}
          aria-label="Fit to view"
          title="Fit to view"
        >
          ⤢
        </button>
      </div>
    </div>
  );
}

function labelText(
  n: ViewNode,
  store: Store,
  expanded: ReadonlySet<number>,
  loading: ReadonlySet<number>,
  colour: string,
  rootId: number,
  today: string,
): LabelText {
  const open = expanded.has(n.id) && (store.children.get(n.id)?.length ?? 0) > 0;
  const region = n.id !== rootId && (n.parent === rootId || n.kind === "area");
  const busy = loading.has(n.id) ? " loading…" : "";
  return {
    text: clip(n.title, region || n.id === rootId ? 36 : 26) + busy,
    cls: [
      region ? "area" : "",
      n.id === rootId ? "core" : "",
      isClosed(n) ? "closed" : "",
      n.status === "dropped" ? "dropped" : "",
    ]
      .filter(Boolean)
      .join(" "),
    colour: `var(${colour})`,
    marks: markers(n, today).map((m) => ({ key: m.key, glyph: m.glyph, cls: m.cls })),
    hidden: open ? 0 : n.child_count > 0 ? n.descendant_count : 0,
    toggle: n.child_count > 0 ? (open ? "open" : "closed") : null,
  };
}

/**
 * The same nodes as a list for the keyboard and screen readers, with the 2D map's keys. It is out
 * of sight: the globe turns to the focused node and rings it.
 */
function NodeList({
  store,
  layout,
  expanded,
  selected,
  today,
  onSelect,
  onToggle,
  onMenu,
  onFocus,
  screenOf,
}: GlobeProps & {
  today: string;
  onFocus: (id: number | null) => void;
  screenOf: (id: number) => { x: number; y: number };
}): ReactElement {
  const idOf = (target: EventTarget): number | null => {
    const id = target instanceof HTMLElement ? Number(target.dataset.node) : NaN;
    return Number.isFinite(id) ? id : null;
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const id = idOf(e.target);
    if (id === null) return;
    if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
      e.preventDefault();
      const at = screenOf(id);
      onMenu(id, at.x, at.y, "key");
    } else if (e.key === "Enter") {
      e.preventDefault();
      onSelect(id);
    } else if (e.key === " " || e.key === "+" || e.key === "-") {
      e.preventDefault();
      onToggle(id);
    }
  };
  const items = useMemo(
    () =>
      layout.nodes.flatMap((p) => {
        const n = store.nodes.get(p.id);
        if (!n) return [];
        const open = expanded.has(n.id) && (store.children.get(n.id)?.length ?? 0) > 0;
        return [
          <div
            key={n.id}
            role="treeitem"
            tabIndex={0}
            data-node={n.id}
            aria-level={p.depth + 1}
            aria-selected={n.id === selected}
            aria-expanded={n.child_count > 0 ? open : undefined}
            aria-label={`${spokeId(n.id)} ${n.title}: ${describe(n, !open && n.child_count > 0, today)}`}
          />,
        ];
      }),
    [layout, store, expanded, selected, today],
  );
  return (
    <div
      className="globe-list"
      role="tree"
      aria-label="To-do tree as a 3D globe. Drag to turn, scroll or pinch to zoom. Enter opens a node, Space expands or collapses it, right-click, the menu key or a long-press shows more."
      onKeyDown={onKeyDown}
      onFocus={(e) => onFocus(idOf(e.target))}
      onBlur={() => onFocus(null)}
    >
      {items}
    </div>
  );
}
