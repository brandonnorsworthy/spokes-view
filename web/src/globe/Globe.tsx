// The 3D globe: the same tree, selection and actions as the 2D map, on a sphere. Loaded only
// when 3D is turned on; everything from three.js lives behind this file.
import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactElement,
  type RefObject,
} from "react";
import { slotAt } from "../areas";
import { docKindsOf } from "../DocIndicators";
import { DOC_KINDS, docIndicatorLabel } from "../docs";
import {
  clip,
  isAlert,
  isClosed,
  isEpic,
  markers,
  NODE_TYPES,
  REFINEMENT_LABEL,
  refinementOf,
  spokeId,
  STATUS_LABEL,
  TYPE_LABEL,
  typeOf,
} from "../format";
import { GLOW_COLOURS, type Glow } from "../glow";
import type { GraphProps } from "../Graph";
import { Icon } from "../Icon";
import { progressOf, treeProgress } from "../progress";
import type { Layout, NodePos } from "../layout";
import { anchorOf, drawnLinks, selectedLinks } from "../linkGeometry";
import type { Replay } from "../replay";
import { knownChildren, missingChildren, ROOT_ID, type Store } from "../treeStore";
import { TypeIcon } from "../TypeIcon";
import type { Shown, ViewNode } from "../types";
import { useMediaQuery } from "../useMediaQuery";
import { detailOf, type Detail } from "./details";
import { Engine, type Dress } from "./engine";
import { listen } from "./gestures";
import "./globe.css";
import type { LabelText } from "./labels";
import { layoutGlobe } from "./layout3d";
import type { MarkColours } from "./marks";
import type { Level, Quality } from "./quality";
import { modeFor, themeEntry } from "./themes";
import { Requests, type Followed } from "./requests";
import { placesAt, steadyLayout } from "./steady";
import type { GlobeColours, GlobeLink, NodeLook } from "./world";

/** A replay playing on the globe; `store` and `highlight` are then its current step's. */
export interface GlobeReplay {
  of: Replay;
  show: Shown;
  /** Pixels that its bar covers. */
  top: number;
  bottom: number;
}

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
  /** The last requests the 2D map followed before the globe took over. */
  followed: Followed;
  dimOutside: number | null;
  compact: boolean;
  highlight: readonly Glow[];
  replay: GlobeReplay | null;
  /** Something covers the globe: it stays as it is and stops drawing. */
  covered: boolean;
  quality: Quality;
  /** Whether things glide and pulse. */
  motion: boolean;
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
const NO_FRAME = { top: 0, bottom: 0, follow: false };

interface Palette {
  of: (name: string) => string;
  scene: GlobeColours;
  marks: MarkColours;
}

/** Reads the globe's own palette from its element. */
function palette(el: HTMLElement): Palette {
  const style = getComputedStyle(el);
  const known = new Map<string, string>();
  const of = (name: string): string => {
    let value = known.get(name);
    if (value === undefined)
      known.set(name, (value = style.getPropertyValue(name).trim() || "#ffffff"));
    return value;
  };
  return {
    of,
    marks: {
      glows: Object.fromEntries(Object.entries(GLOW_COLOURS).map(([k, name]) => [k, of(name)])),
      priority: [1, 2, 3, 4].map((p) => of(`--p${String(p)}`)),
      next: of("--next"),
      alert: of("--alert"),
      muted: of("--muted"),
      busy: of("--accent"),
      background: of("--space"),
    },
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

/** What a screen reader hears for a node: the same words as on the 2D map. */
function describe(n: ViewNode, closed: boolean, today: string): string {
  const [type, refinement] = [typeOf(n), refinementOf(n)];
  return [
    isEpic(n) ? "epic" : n.kind,
    type && type !== "epic" ? TYPE_LABEL[type] : "",
    STATUS_LABEL[n.status],
    refinement ? `refinement ${REFINEMENT_LABEL[refinement].toLowerCase()}` : "",
    n.effective_priority ? `priority ${n.effective_priority}` : "",
    ...markers(n, today).map((m) => m.title),
    ...docKindsOf(n).map((k) => docIndicatorLabel(k).toLowerCase()),
    closed && n.descendant_count ? `${n.descendant_count} hidden beneath` : "",
  ]
    .filter(Boolean)
    .join(", ");
}

/** A node that is on the globe right now; parents come first. */
type Listed = Pick<NodePos, "id" | "parent" | "depth">;

/** Which of the root's children each node is under. */
function regions(...lists: (readonly Listed[])[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const p of lists.flat()) {
    if (p.depth === 1) out.set(p.id, p.id);
    else if (p.parent !== null) {
      const above = out.get(p.parent);
      if (above !== undefined) out.set(p.id, above);
    }
  }
  return out;
}

/**
 * `all`: every node there will be, where that is known, and `tops`: the order of the root's
 * children among those, so colours stay when one comes or goes.
 */
function useColourOf(
  areaSlotOf: GlobeProps["areaSlotOf"],
  rootId: number,
  listed: readonly Listed[],
  all: readonly Listed[],
  tops: ReadonlyMap<number, number> | null,
  today: string,
): (n: ViewNode) => string {
  return useMemo(() => {
    const region = regions(all, listed);
    const order =
      tops ?? new Map(listed.filter((p) => p.depth === 1).map((p, i) => [p.id, i] as const));
    const areaColour = (id: number): string => {
      if (id === rootId) return "--accent";
      const top = region.get(id) ?? 0;
      // An isolated branch is all one area: its own branches take the colours instead.
      const slot = rootId === ROOT_ID ? areaSlotOf?.(top) : slotAt(order.get(top) ?? 0);
      return slot == null ? "--accent" : `--area-${String(slot)}`;
    };
    return (n) => colourName(n, areaColour(n.id), today);
  }, [areaSlotOf, rootId, listed, all, tops, today]);
}

const NOBODY: readonly Listed[] = [];

export default function Globe(props: GlobeProps): ReactElement {
  const { store, layout, childrenOf, expanded, loading, selected, replay } = props;
  const rootId = replay?.of.history.root ?? props.rootId;
  const box = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const icons = useRef<HTMLDivElement>(null);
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
      iconOf: (name) =>
        [...(icons.current?.children ?? [])]
          .find((i) => i instanceof HTMLElement && i.dataset.icon === name)
          ?.cloneNode(true) ?? null,
      onFail: (reason) => latest.current.onFail(reason),
      onReady: () => el.classList.add("ready"),
      quality: latest.current.quality,
      motion: latest.current.motion,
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
  const mode = modeFor(entry, useMediaQuery(LIGHT) ? "light" : "dark");
  const [worn, setWorn] = useState<Pick<Dress, "theme" | "mode"> | null>(null);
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
    if (!worn || !box.current) return;
    const { scene, marks } = palette(box.current);
    engine.current?.setTheme({ ...worn, colours: scene, marks });
  }, [worn]);

  // ---- what it shows ----
  const today = store.meta?.today ?? "";
  const history = replay?.of ?? null;
  const show = replay?.show ?? null;
  const steady = useMemo(
    () => (history && show ? steadyLayout(history, show) : null),
    [history, show],
  );
  const globe = useMemo(() => {
    if (steady) return placesAt(steady, store);
    return store.nodes.has(rootId) ? layoutGlobe(rootId, childrenOf) : null;
  }, [steady, store, rootId, childrenOf]);
  const listed: readonly Listed[] = steady ? (globe?.nodes ?? NOBODY) : layout.nodes;
  const shown = useMemo(() => new Set(listed.map((p) => p.id)), [listed]);
  const colourOf = useColourOf(
    props.areaSlotOf,
    rootId,
    listed,
    steady?.layout.nodes ?? NOBODY,
    steady?.tops ?? null,
    today,
  );
  useEffect(() => {
    if (!box.current) return;
    const colours = palette(box.current);
    const look = (id: number): NodeLook => {
      // The backdrop of a replay also asks for what is not there yet.
      const n = store.nodes.get(id) ?? history?.byId.get(id);
      return n
        ? {
            colour: colours.of(colourOf(n)),
            glow: glowOf(n, today),
            form: formOf(n),
            progress: ringOf(n, store, rootId),
            faded: n.deferred,
          }
        : { colour: colours.of("--accent"), glow: 0, form: "star", progress: null, faded: false };
    };
    engine.current?.setTree({
      layout: globe ?? { nodes: [], byId: new Map(), radius: 0 },
      shown,
      look,
      scenery: steady?.layout ?? null,
    });
  }, [globe, shown, store, colourOf, today, rootId, worn, steady, history]);

  const replaying = steady !== null;
  const links = useMemo<{ lines: GlobeLink[]; tags: Map<number, LabelText> }>(() => {
    // Links are today's, so a replay has none.
    if (replaying) return { lines: [], tags: new Map() };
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
  }, [replaying, selected, store, layout]);
  useEffect(() => engine.current?.setLinks(links.lines), [links]);

  useEffect(() => {
    const made = new Map<number, LabelText | null>();
    const textOf = (id: number): LabelText | null => {
      let text = made.get(id);
      if (text === undefined) {
        const n = store.nodes.get(id);
        text = n ? labelText(n, store, expanded, loading, colourOf(n), rootId, today) : null;
        if (text && replaying) text.toggle = null;
        made.set(id, text);
      }
      return text;
    };
    engine.current?.setLabels(textOf, links.tags);
  }, [store, expanded, loading, colourOf, rootId, today, links, replaying]);

  useEffect(() => {
    const made = new Map<number, Detail | null>();
    engine.current?.setDetails((id) => {
      let detail = made.get(id);
      if (detail === undefined) {
        const n = store.nodes.get(id);
        const closed = n !== undefined && n.child_count > 0 && !isOpen(n, store, expanded);
        detail = n
          ? detailOf(n, { closed, busy: loading.has(id), core: id === rootId, today })
          : null;
        made.set(id, detail);
      }
      return detail;
    });
  }, [store, expanded, loading, rootId, today]);

  const { compact, dimOutside, covered, highlight, quality, motion } = props;
  useEffect(() => engine.current?.setQuality(quality), [quality]);
  useEffect(() => engine.current?.setMotion(motion), [motion]);
  useEffect(
    () => engine.current?.setMostLabels(compact ? MOST_LABELS_PHONE : MOST_LABELS),
    [compact],
  );
  // A to-do picked in a replay may not be there yet at an earlier step.
  const picked = replaying && selected !== null && !shown.has(selected) ? null : selected;
  useEffect(() => engine.current?.setSelected(picked), [picked]);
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
    const found = highlight.findLast((g) => g.change === "found");
    engine.current?.setFound(found ? { id: found.id, key: found.step } : null);
    engine.current?.setGlows(highlight.filter((g) => g.change !== "found"));
  }, [highlight]);
  const top = replay?.top ?? 0;
  const bottom = replay?.bottom ?? 0;
  useEffect(
    () => engine.current?.setFrame(replaying ? { top, bottom, follow: true } : NO_FRAME),
    [replaying, top, bottom],
  );

  // ---- requests to move, each followed once its node is on the globe ----
  const { fitKey, focusRequest, linksRequest } = props;
  const [requests] = useState(() => new Requests(props.followed));
  // A new globe opens on the whole of it, so only a later fit has something to do.
  const fitted = useRef(fitKey);
  useEffect(() => {
    if (fitted.current === fitKey || listed.length === 0) return;
    fitted.current = fitKey;
    engine.current?.fit();
  }, [fitKey, listed]);
  useEffect(() => {
    if (!requests.due("focus", focusRequest, (id) => layout.byId.has(id))) return;
    const sheet = compact && selected === focusRequest.id;
    engine.current?.flyTo(focusRequest.id, sheet ? (1 - PHONE_ROOM) / 2 : 0);
  }, [requests, focusRequest, layout, compact, selected]);
  useEffect(() => {
    if (!requests.due("links", linksRequest, (id) => layout.byId.has(id))) return;
    const far = (store.nodes.get(linksRequest.id)?.links ?? []).flatMap(
      (l) => anchorOf(l, layout)?.id ?? [],
    );
    engine.current?.frameNodes([linksRequest.id, ...far], compact ? PHONE_ROOM : 1);
  }, [requests, linksRequest, layout, store, compact]);

  return (
    <div
      className="globe"
      ref={box}
      inert={covered}
      data-mode={worn?.mode ?? mode}
      data-motion={motion ? "on" : "off"}
      style={worn?.theme.css?.[worn.mode]}
    >
      <div className="globe-stage" ref={stage} />
      <div className="globe-labels" ref={overlay} aria-hidden="true" />
      <LabelIcons box={icons} />
      <NodeList
        {...props}
        listed={listed}
        fixed={replaying}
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

const isOpen = (n: ViewNode, store: Store, expanded: ReadonlySet<number>): boolean =>
  expanded.has(n.id) && (store.children.get(n.id)?.length ?? 0) > 0;

/** The small pictures a name can carry. They are copied from here, so they are React's own. */
const LabelIcons = memo(function LabelIcons({ box }: { box: RefObject<HTMLDivElement | null> }) {
  return (
    <div ref={box} hidden>
      {NODE_TYPES.map((type) => (
        <span key={type} data-icon={type} className="globe-icon">
          <TypeIcon type={type} />
        </span>
      ))}
      {DOC_KINDS.map((kind) => (
        <span key={kind} data-icon={kind} className={`globe-icon doc-ind-${kind}`}>
          <Icon name={kind} size="13px" />
        </span>
      ))}
    </div>
  );
});

function labelText(
  n: ViewNode,
  store: Store,
  expanded: ReadonlySet<number>,
  loading: ReadonlySet<number>,
  colour: string,
  rootId: number,
  today: string,
): LabelText {
  const open = isOpen(n, store, expanded);
  const closed = !open && n.child_count > 0;
  const missing = missingChildren(store, n.id);
  const [type, refinement] = [typeOf(n), refinementOf(n)];
  const region = n.id !== rootId && (n.parent === rootId || n.kind === "area");
  const more =
    (missing > 0 ? ` (+${String(missing)} not loaded)` : "") +
    (loading.has(n.id) ? " loading…" : "");
  return {
    text: clip(n.title, region || n.id === rootId ? 36 : 26) + more,
    cls: [
      region ? "area" : "",
      n.id === rootId ? "core" : "",
      isClosed(n) ? "closed" : "",
      n.status === "dropped" ? "dropped" : "",
      n.deferred ? "deferred" : "",
    ]
      .filter(Boolean)
      .join(" "),
    colour: `var(${colour})`,
    marks: markers(n, today).map((m) => ({ key: m.key, glyph: m.glyph, cls: m.cls })),
    hidden: open ? 0 : n.child_count > 0 ? n.descendant_count : 0,
    toggle: n.child_count > 0 ? (open ? "open" : "closed") : null,
    icons: [...(type ? [type] : []), ...docKindsOf(n)],
    dot: refinement && `st-${refinement}`,
    tip: `${spokeId(n.id)}  ${n.title}\n${describe(n, closed, today)}`,
  };
}

/**
 * The same nodes as a list for the keyboard and screen readers, with the 2D map's keys. It is out
 * of sight: the globe turns to the focused node and rings it.
 */
function NodeList({
  store,
  listed,
  fixed,
  expanded,
  selected,
  today,
  onSelect,
  onToggle,
  onMenu,
  onFocus,
  screenOf,
}: GlobeProps & {
  listed: readonly Listed[];
  /** Nothing opens or closes. */
  fixed: boolean;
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
      listed.flatMap((p) => {
        const n = store.nodes.get(p.id);
        if (!n) return [];
        const open = isOpen(n, store, expanded);
        return [
          <div
            key={n.id}
            role="treeitem"
            tabIndex={0}
            data-node={n.id}
            aria-level={p.depth + 1}
            aria-selected={n.id === selected}
            aria-expanded={n.child_count > 0 && !fixed ? open : undefined}
            aria-label={`${spokeId(n.id)} ${n.title}: ${describe(n, !open && n.child_count > 0, today)}`}
          />,
        ];
      }),
    [listed, fixed, store, expanded, selected, today],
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
