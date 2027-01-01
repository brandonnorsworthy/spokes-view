import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  ApiError,
  fetchHistory,
  fetchNode,
  fetchTree,
  listServers,
  versionAtLeast,
  type TreeQuery,
} from "./api";
import { areaOf, areaSlots } from "./areas";
import { DetailPanel, type DetailState } from "./DetailPanel";
import { FindBox } from "./FindBox";
import { clock, spokeId } from "./format";
import { CRASHED, diedStarting, gpuProblem, markStarting } from "./globe/gpu";
import { GlobeBoundary } from "./globe/GlobeBoundary";
import { loadQuality, saveQuality, type Level } from "./globe/quality";
import type { Glow } from "./glow";
import { Graph, type MenuVia } from "./Graph";
import { backlogUrl } from "./backlog";
import { kanbanUrl } from "./kanban";
import { layoutRadial } from "./layout";
import { Legend } from "./Legend";
import { copyActions, docActions, NodeActions } from "./NodeActions";
import { nextOnlyKeep } from "./nextOnly";
import {
  initialMotion,
  initialTheme,
  initialThreeD,
  initialView,
  persistMotion,
  persistTheme,
  persistThreeD,
  persistView,
} from "./prefs";
import { buildReplay, changes, describeStep, storeAt, type Replay } from "./replay";
import { ReplayBar, scopeLabel, type Speed } from "./ReplayBar";
import { togglesForHit } from "./searchQuery";
import {
  FOCUS_PARAM,
  focusParamFrom,
  isolateFrom,
  NODE_PARAM,
  nodeFrom,
  replaceQuery,
  withIsolate,
} from "./urlState";
import { focusLinks } from "./viewFocus";
import { Crumbs } from "./Crumbs";
import { Shell, useIsPhone } from "./Shell";
import type { SidebarArea } from "./Sidebar";
import {
  ancestors,
  buildStore,
  closeOthers,
  fullExpansion,
  initialBudget,
  initialExpansion,
  knownChildren,
  needsFetch,
  ROOT_ID,
  rooted,
  type Store,
} from "./treeStore";
import { useMediaQuery } from "./useMediaQuery";
import type { Crumb, NodeLink, SearchHit, ServerEntry, Shown, TreeResponse } from "./types";

/** three.js and the 3D globe: fetched only when 3D is turned on. */
const Globe = lazy(() => import("./globe/Globe"));

/** Levels loaded on a server's first load, and per branch opened later. */
const FIRST_DEPTH = 3;
const BRANCH_DEPTH = 2;
const REFRESH_MS = 30_000;
/** "Expand all": levels fetched per unloaded branch, and the most nodes it will draw. */
const EXPAND_ALL_DEPTH = 10;
const EXPAND_ALL_LIMIT = 3000;
const STORAGE_KEY = "spokes-view.server";
/** Time per replay step at 1×. */
const STEP_MS = 1200;
/** How long a change glows (keep in step with the glow animations in graph.css). */
const GLOW_MS = 2600;
/** Room the replay bar takes at the top of the graph, so a fit stays clear of it. */
const REPLAY_BAR_PX = 130;
/** The globe also leaves a gap under the bar. */
const REPLAY_BAR_3D_PX = 150;
/** The same for the phone's bar at the bottom, which only the globe keeps clear of. */
const REPLAY_BAR_PHONE_PX = 155;

type ReplayState =
  | { kind: "loading"; root: number }
  | { kind: "ready"; root: number; replay: Replay }
  | { kind: "error"; root: number; message: string };

/** One loaded slice: the query that fetched it, its tag and its body. */
interface Slice {
  q: TreeQuery;
  etag: string | null;
  data: TreeResponse;
}

type TreeState =
  { kind: "idle" } | { kind: "loading" } | { kind: "ready" } | { kind: "error"; error: ApiError };

function errorOf(e: unknown): ApiError {
  return e instanceof ApiError ? e : new ApiError("upstream_error", 0, String(e));
}

function isAbort(e: unknown): boolean {
  return e instanceof DOMException && e.name === "AbortError";
}

function serverFromUrl(): string | null {
  return new URLSearchParams(window.location.search).get("server");
}

function rememberServer(name: string) {
  try {
    localStorage.setItem(STORAGE_KEY, name);
  } catch {
    // Storage may be disabled; the URL still carries the choice.
  }
  const url = new URL(window.location.href);
  if (url.searchParams.get("server") !== name) {
    url.searchParams.set("server", name);
    window.history.replaceState(null, "", url);
  }
}

const FULL_GLOW_KEY = "spokes-view.replay-full-glow";

function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeFlag(key: string, on: boolean) {
  try {
    localStorage.setItem(key, on ? "1" : "0");
  } catch {
    // Storage may be disabled; the setting then lasts for this page only.
  }
}

function storedServer(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

const COMPACT_QUERY = "(max-width: 599px)";

let compactMql: MediaQueryList | null = null;
function compactQuery(): MediaQueryList {
  compactMql ??= window.matchMedia(COMPACT_QUERY);
  return compactMql;
}

function subscribeCompact(onChange: () => void): () => void {
  const mq = compactQuery();
  mq.addEventListener("change", onChange);
  return () => {
    mq.removeEventListener("change", onChange);
  };
}

/** A viewport under 600px: the graph labels only areas and parents at the first fit. */
function useCompact(): boolean {
  return useSyncExternalStore(
    subscribeCompact,
    () => compactQuery().matches,
    () => false,
  );
}

const CAPPED_NOTE =
  "Large tree: the node limit cut the full load short, so some next steps may be missing.";

/** Whether the page opens in 3D, and what to say when it was asked for but did not work out. */
function openingThreeD(): { on: boolean; note: string | null } {
  if (!initialThreeD()) return { on: false, note: null };
  if (diedStarting()) return { on: false, note: CRASHED };
  const problem = gpuProblem();
  return { on: problem === null, note: problem && `3D globe: ${problem.toLowerCase()}.` };
}

/** Every loaded node that has loaded children: all of them open. */
function allBranches(store: Store): Set<number> {
  const out = new Set<number>();
  for (const id of store.nodes.keys()) if (knownChildren(store, id).length > 0) out.add(id);
  return out;
}

/** Runs `tasks` with at most `limit` in flight; results in order. */
async function pool<T>(tasks: (() => Promise<T>)[], limit: number): Promise<T[]> {
  const out = new Array<T>(tasks.length);
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const i = next++;
      const task = tasks[i];
      if (task) out[i] = await task();
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
  return out;
}

export function App(): ReactElement {
  const [servers, setServers] = useState<ServerEntry[] | null>(null);
  const [serversError, setServersError] = useState<string | null>(null);
  const [server, setServer] = useState<string | null>(null);
  const [view] = useState(initialView);
  const [shown, setShown] = useState<Shown>(view.shown);
  const [nextOnly, setNextOnly] = useState(view.nextOnly);
  const [opening] = useState(openingThreeD);
  const [threeD, setThreeD] = useState(opening.on);
  /** Why 3D is not showing although it was asked for. */
  const [quality, setQuality] = useState(loadQuality);
  const [theme, setTheme] = useState(initialTheme);
  /** Null until chosen: then the system's setting counts. */
  const [motionChoice, setMotionChoice] = useState(initialMotion);
  const still = useMediaQuery("(prefers-reduced-motion: reduce)");
  const motion = motionChoice ?? !still;
  const [level, setLevel] = useState<Level | null>(null);
  const [threeDNote, setThreeDNote] = useState(opening.note);
  /** Undefined until the browser has been checked. */
  const [noThreeD, setNoThreeD] = useState<string | null | undefined>(undefined);
  const [slices, setSlices] = useState<Slice[]>([]);
  const [tree, setTree] = useState<TreeState>({ kind: "idle" });
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [loading, setLoading] = useState<Set<number>>(new Set());
  const [selected, setSelected] = useState<number | null>(null);
  const [detail, setDetail] = useState<DetailState | null>(null);
  const [fitKey, setFitKey] = useState(0);
  const [changedAt, setChangedAt] = useState<Date | null>(null);
  const [checkedAt, setCheckedAt] = useState<Date | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [expandingAll, setExpandingAll] = useState(false);
  const [expandNote, setExpandNote] = useState<string | null>(null);
  const [menu, setMenu] = useState<{
    id: number;
    x: number;
    y: number;
    via: MenuVia;
    fromDetails?: boolean;
  } | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ id: number; seq: number } | null>(null);
  const [activeArea, setActiveArea] = useState<number | null>(null);
  const focusSeq = useRef(0);
  const compact = useCompact();
  const phone = useIsPhone();
  const [replay, setReplay] = useState<ReplayState | null>(null);
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<Speed>(1);
  const [fullGlow, setFullGlow] = useState(() => readFlag(FULL_GLOW_KEY));
  /** The node find last jumped to: glowing for a moment. */
  const [found, setFound] = useState<{ id: number; key: number } | null>(null);
  const [glowing, setGlowing] = useState(false);
  /** The node the tree is laid out from (`isolate=<id>`), or null for the whole tree. */
  const [isolated, setIsolated] = useState<number | null>(
    () => isolateFrom(window.location.search) ?? focusParamFrom(window.location.search),
  );

  /** The isolated node's ancestors, fetched once (a cold isolate link loads only the branch). */
  const [isoPath, setIsoPath] = useState<{ id: number; path: Crumb[] } | null>(null);
  useEffect(() => {
    if (!server || isolated === null || isoPath?.id === isolated) return;
    let live = true;
    fetchNode(server, isolated, { done: false, dropped: false }, null)
      .then((r) => {
        if (live && r.data) setIsoPath({ id: isolated, path: r.data.path });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [server, isolated, isoPath]);

  // The latest values, for async work that outlives a render.
  const slicesRef = useRef(slices);
  const detailRef = useRef(detail);
  const shownRef = useRef(shown);
  const nextOnlyRef = useRef(nextOnly);
  const threeDRef = useRef(threeD);
  useLayoutEffect(() => {
    slicesRef.current = slices;
    detailRef.current = detail;
    shownRef.current = shown;
    nextOnlyRef.current = nextOnly;
    threeDRef.current = threeD;
  }, [slices, detail, shown, nextOnly, threeD]);

  useEffect(() => {
    persistView({ shown, nextOnly });
  }, [shown, nextOnly]);
  useEffect(() => persistThreeD(threeD), [threeD]);
  useEffect(() => persistTheme(theme, threeD), [theme, threeD]);
  useEffect(() => persistMotion(motionChoice, threeD), [motionChoice, threeD]);
  // The check opens a graphics context, so it waits until the page is up.
  useEffect(() => {
    if (opening.note === CRASHED) markStarting(false);
    const t = window.setTimeout(() => setNoThreeD(gpuProblem()), 300);
    return () => window.clearTimeout(t);
  }, [opening]);
  /** The branches that were open in 2D, for the way back. Null: opened straight in 3D. */
  const openIn2d = useRef<Set<number> | null>(null);
  /** Bumped on every server or Show switch; stale responses are dropped. */
  const generation = useRef(0);
  const abort = useRef<AbortController | null>(null);
  const refreshBusy = useRef(false);
  const replayRef = useRef(replay);
  const isolatedRef = useRef(isolated);
  /** The server the page is on, so choosing another one can drop the isolation. */
  const serverRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    replayRef.current = replay;
    isolatedRef.current = isolated;
  }, [replay, isolated]);

  const store = useMemo(() => buildStore(slices.map((s) => s.data)), [slices]);

  // Load (or reload) a server. `keep` keeps expansion and selection (a Show switch).
  // `whole` loads the full tree (depth EXPAND_ALL_DEPTH, under the node cap) for "Only what's next"
  // and for the 3D globe, which starts with every branch open.
  // Resolves to the slices it loaded, or null when it failed or was overtaken.
  const load = useCallback(async (name: string, show: Shown, keep: boolean, whole: boolean) => {
    const gen = ++generation.current;
    abort.current?.abort();
    const ctl = new AbortController();
    abort.current = ctl;
    const previous = keep ? slicesRef.current : [];
    setTree({ kind: "loading" });
    setRefreshError(null);
    setExpandNote(null);
    if (!keep) {
      setReplay(null);
      setPlaying(false);
      setSlices([]);
      setExpanded(new Set());
      setSelected(null);
      setDetail(null);
    }
    try {
      const rootQuery: TreeQuery = {
        root: ROOT_ID,
        depth: whole ? EXPAND_ALL_DEPTH : FIRST_DEPTH,
        show,
      };
      const first = await fetchTree(name, rootQuery, null, ctl.signal);
      if (gen !== generation.current || !first.data) return null;
      const loaded: Slice[] = [{ q: rootQuery, etag: first.etag, data: first.data }];
      // Reload the branches that were open, with the new Show setting.
      // The whole tree already holds them.
      const branches = whole ? [] : previous.slice(1).map((s) => ({ ...s.q, show }));
      const got = await pool(
        branches.map((q) => async () => {
          try {
            const r = await fetchTree(name, q, null, ctl.signal);
            return r.data ? { q, etag: r.etag, data: r.data } : null;
          } catch (e) {
            if (isAbort(e)) throw e;
            return null;
          }
        }),
        4,
      );
      if (gen !== generation.current) return null;
      for (const s of got) if (s) loaded.push(s);
      setSlices(loaded);
      const loadedStore = buildStore(loaded.map((s) => s.data));
      if (whole) {
        setExpanded(allBranches(loadedStore));
        setFitKey((k) => k + 1);
        if (loadedStore.truncated) setExpandNote(CAPPED_NOTE);
      } else if (!keep) {
        setExpanded(initialExpansion(loadedStore, initialBudget(window.innerWidth)));
        setFitKey((k) => k + 1);
      }
      setTree({ kind: "ready" });
      const now = new Date();
      setChangedAt(now);
      setCheckedAt(now);
      return loaded;
    } catch (e) {
      if (isAbort(e) || gen !== generation.current) return null;
      setTree({ kind: "error", error: errorOf(e) });
      return null;
    }
  }, []);

  // Picking a server loads it from scratch, with the saved Show setting.
  const choose = useCallback(
    (name: string) => {
      rememberServer(name);
      // Node ids belong to one server: another server starts from its whole tree.
      if (serverRef.current !== null && serverRef.current !== name) {
        setIsolated(null);
        openIn2d.current = null;
      }
      serverRef.current = name;
      setServer(name);
      setActiveArea(null);
      setFocusRequest(null);
      void load(name, shownRef.current, false, nextOnlyRef.current || threeDRef.current);
    },
    [load],
  );

  // Server list, then the initial choice: URL, then the last one used, then the first.
  useEffect(() => {
    listServers()
      .then((list) => {
        setServers(list);
        const names = list.map((s) => s.name);
        const pick = (n: string | null) =>
          n ? names.find((x) => x.toLowerCase() === n.toLowerCase()) : undefined;
        const choice = pick(serverFromUrl()) ?? pick(storedServer()) ?? names[0];
        if (choice) choose(choice);
      })
      .catch((e: unknown) => {
        setServersError(errorOf(e).message);
      });
  }, [choose]);

  const changeShown = (next: Shown) => {
    setShown(next);
    if (server) void load(server, next, true, nextOnly || threeD);
  };
  const toggleDone = () => changeShown({ ...shown, done: !shown.done });
  const toggleDropped = () => changeShown({ ...shown, dropped: !shown.dropped });

  const toggleNextOnly = () => {
    const next = !nextOnly;
    setNextOnly(next);
    setExpandNote(null);
    // What was open in 2D belonged to the other setting.
    openIn2d.current = null;
    const whole = slices[0]?.q.depth === EXPAND_ALL_DEPTH && slices[0].q.root === ROOT_ID;
    if (next && server && !whole) {
      // Next steps sit deep: load the whole tree first; the fit follows the load.
      void load(server, shown, true, true);
      return;
    }
    if (next || threeD) {
      setExpanded(allBranches(store));
      if (next && store.truncated) setExpandNote(CAPPED_NOTE);
    } else if (whole) {
      // Keep the loaded data, but go back to a first-view opening.
      setExpanded(initialExpansion(store, initialBudget(window.innerWidth)));
    }
    setFitKey((k) => k + 1);
  };

  /** Glides the graph to `id` once it is drawn. */
  const requestFocus = useCallback((id: number) => {
    focusSeq.current += 1;
    setFocusRequest({ id, seq: focusSeq.current });
  }, []);

  // Detail: fetched on click, and again on refresh with its tag.
  const loadDetail = useCallback(
    async (name: string, id: number, show: Shown, etag: string | null) => {
      const gen = generation.current;
      try {
        const r = await fetchNode(name, id, show, etag);
        if (gen !== generation.current || detailRef.current?.id !== id) return;
        if (r.data) setDetail({ id, data: r.data, etag: r.etag, error: null, loading: false });
      } catch (e) {
        if (gen !== generation.current || detailRef.current?.id !== id) return;
        const err = errorOf(e);
        setDetail((d) =>
          d && d.id === id
            ? {
                ...d,
                loading: false,
                error:
                  err.code === "not_found"
                    ? "This node is no longer in the tree (closed, or moved out of view)."
                    : err.message,
              }
            : d,
        );
      }
    },
    [],
  );

  const select = useCallback(
    (id: number) => {
      if (!server) return;
      setSelected(id);
      setDetail({ id, data: null, etag: null, error: null, loading: true });
      // Open every ancestor so the node is drawn.
      const up = ancestors(store, id);
      if (up.length > 0) {
        setExpanded((ex) => {
          if (up.every((a) => ex.has(a))) return ex;
          const n = new Set(ex);
          for (const a of up) n.add(a);
          return n;
        });
      }
      void loadDetail(server, id, shown, null);
    },
    [server, store, shown, loadDetail],
  );

  /**
   * Opens `id`: loads its children if they are not loaded yet (or the node is not in the
   * store at all), then marks it expanded. Resolves false when the branch could not load.
   */
  const openBranch = useCallback(
    async (id: number): Promise<boolean> => {
      if (!server) return false;
      if (store.nodes.has(id) && !needsFetch(store, id)) {
        setExpanded((ex) => (ex.has(id) ? ex : new Set(ex).add(id)));
        return true;
      }
      if (loading.has(id)) return false;
      const gen = generation.current;
      setLoading((l) => new Set(l).add(id));
      const q = {
        root: id,
        depth: BRANCH_DEPTH,
        show: shown,
      };
      try {
        const r = await fetchTree(server, q, null);
        if (gen !== generation.current || !r.data) return false;
        const data = r.data;
        setSlices((s) => [...s.filter((x) => x.q.root !== id), { q, etag: r.etag, data }]);
        setExpanded((ex) => new Set(ex).add(id));
        return true;
      } catch (e) {
        if (gen === generation.current)
          setRefreshError(`Could not open SPOKE-${id}: ${errorOf(e).message}`);
        return false;
      } finally {
        setLoading((l) => {
          const n = new Set(l);
          n.delete(id);
          return n;
        });
      }
    },
    [server, store, loading, shown],
  );

  const toggle = useCallback(
    async (id: number) => {
      if (!server) return;
      if (expanded.has(id) && knownChildren(store, id).length > 0) {
        setExpanded((ex) => {
          const n = new Set(ex);
          n.delete(id);
          return n;
        });
        return;
      }
      await openBranch(id);
    },
    [server, store, expanded, openBranch],
  );

  // ---- isolate ----
  /** Lays the tree out from `id` alone (not the root), with `isolate=<id>` in the URL. */
  const isolate = useCallback((id: number) => {
    if (id === ROOT_ID) return;
    setIsolated(id);
    setFitKey((k) => k + 1);
  }, []);
  /** Back to the whole tree. */
  const exitIsolate = useCallback(() => {
    setIsolated(null);
    setFitKey((k) => k + 1);
  }, []);

  // Keep `isolate=` in step with the state, so a reload keeps it. The isolated node is the
  // focus every view link carries, so a cold `focus=` link is folded into it.
  useEffect(() => {
    replaceQuery((p) => {
      withIsolate(p, isolated);
      p.delete(FOCUS_PARAM);
    });
  }, [isolated]);

  // Once the tree is ready, make sure the isolated node's children are loaded and open, and
  // fit the view to them. A node that cannot be loaded (bad id) ends the isolation. A reload
  // (a Show switch) asks again, since it may have dropped the branch's slice.
  const preparedIso = useRef<number | null>(null);
  const fittedIso = useRef<number | null>(null);
  useEffect(() => {
    if (isolated === null) {
      preparedIso.current = null;
      fittedIso.current = null;
      return;
    }
    if (tree.kind === "loading") preparedIso.current = null;
    if (tree.kind !== "ready" || preparedIso.current === isolated) return;
    preparedIso.current = isolated;
    const gen = generation.current;
    void openBranch(isolated).then((ok) => {
      if (gen !== generation.current || isolatedRef.current !== isolated) return;
      if (!ok) {
        setIsolated(null);
      } else if (fittedIso.current !== isolated) {
        fittedIso.current = isolated;
        setFitKey((k) => k + 1);
      }
    });
  }, [isolated, tree.kind, openBranch]);

  // Find: select and glide to a node, loading the branches down to it when it is not loaded.
  // `over` is a reload that has not rendered yet: its Show switches and slices.
  const jump = useCallback(
    async (id: number, over?: { show: Shown; slices: Slice[] }) => {
      if (!server) return;
      // A jump outside the isolated branch leaves the isolation first.
      const iso = isolatedRef.current;
      if (!over && rooted(store, id)) {
        if (iso !== null && id !== iso && !ancestors(store, id).includes(iso)) setIsolated(null);
        select(id);
        requestFocus(id);
        return;
      }
      const show = over?.show ?? shown;
      const gen = generation.current;
      setRefreshError(null);
      try {
        const found = await fetchNode(server, id, show, null);
        if (gen !== generation.current || !found.data) return;
        const path = found.data.path.map((c) => c.id);
        if (iso !== null && id !== iso && !path.includes(iso)) setIsolated(null);
        let work = over?.slices ?? slicesRef.current;
        let have = buildStore(work.map((s) => s.data));
        // Fetch from the deepest loaded ancestor until the node arrives.
        while (!rooted(have, id)) {
          const from = [...path].reverse().find((a) => rooted(have, a));
          if (from === undefined) throw new Error("its branch is not in this tree");
          const q = {
            root: from,
            depth: BRANCH_DEPTH,
            show,
          };
          const r = await fetchTree(server, q, null);
          if (gen !== generation.current) return;
          if (!r.data) throw new Error(`${spokeId(from)} did not load`);
          const data = r.data;
          const next = [...work.filter((x) => x.q.root !== from), { q, etag: r.etag, data }];
          const after = buildStore(next.map((s) => s.data));
          const deeper = [...path, id].reverse().find((a) => rooted(after, a));
          // A branch over the node cap may leave the path out: stop rather than loop.
          if (deeper === from) throw new Error(`${spokeId(from)} is too large to open`);
          work = next;
          have = after;
        }
        setSlices(work);
        setExpanded((ex) => {
          const n = new Set(ex);
          for (const a of path) n.add(a);
          return n;
        });
        setSelected(id);
        setDetail({ id, data: found.data, etag: found.etag, error: null, loading: false });
        requestFocus(id);
      } catch (e) {
        if (gen === generation.current)
          setRefreshError(`Could not find ${spokeId(id)}: ${errorOf(e).message}`);
      }
    },
    [server, store, shown, select, requestFocus],
  );

  // A linked node is shown on the tree when it can be; a closed one the Show switches hide
  // only opens its details, so following a link never changes what the tree shows.
  const openLink = useCallback(
    (link: NodeLink) => {
      const hidden =
        (link.status === "done" && !shown.done) || (link.status === "dropped" && !shown.dropped);
      if (hidden) select(link.id);
      else void jump(link.id);
    },
    [shown, select, jump],
  );

  // Zooms out to the selected node and all it links to; an isolated branch that leaves some of
  // them out is left first.
  const [linksRequest, setLinksRequest] = useState<{ id: number; seq: number } | null>(null);
  /** What the 2D map had followed when the globe was turned on: the globe does not replay it. */
  const [followedIn2d, setFollowedIn2d] = useState({ focus: 0, links: 0 });
  const showLinks = useCallback(
    async (id: number) => {
      const links = store.nodes.get(id)?.links ?? [];
      const outside = (l: NodeLink): boolean =>
        l.id !== isolated && !l.path?.includes(isolated ?? 0);
      if (isolated !== null && links.some(outside)) {
        setIsolated(null);
        // Loads and opens the way down from the root, which the isolated branch did without.
        await jump(id);
      }
      setLinksRequest((r) => ({ id, seq: (r?.seq ?? 0) + 1 }));
    },
    [store, isolated, jump],
  );

  // A search hit that "Show done" / "Show dropped" hide turns those on (URL and prefs follow
  // `shown`), reloads the tree under them, and then jumps.
  const pickHit = useCallback(
    async (hit: SearchHit) => {
      const next = togglesForHit(hit, shown);
      if (!next || !server) {
        await jump(hit.id);
        return;
      }
      setShown(next);
      const slices = await load(server, next, true, nextOnly || threeD);
      if (slices) await jump(hit.id, { show: next, slices });
    },
    [server, shown, nextOnly, threeD, load, jump],
  );

  // `?node=<id>` (a hit picked on another page): once the tree is ready, jump to it.
  const pendingNode = useRef<number | null>(nodeFrom(window.location.search));
  useEffect(() => {
    const id = pendingNode.current;
    if (id === null || !server || tree.kind !== "ready") return;
    pendingNode.current = null;
    replaceQuery((p) => p.delete(NODE_PARAM));
    void jump(id);
  }, [server, tree.kind, jump]);

  // Open every branch, fetching the ones not loaded yet, up to EXPAND_ALL_LIMIT drawn nodes.
  /** Opens everything beneath `from`: the whole tree, or one node's branch. */
  const expandAll = useCallback(
    async (from: number = ROOT_ID) => {
      if (!server || expandingAll || tree.kind !== "ready") return;
      const gen = generation.current;
      const in3d = threeDRef.current;
      setExpandingAll(true);
      setExpandNote(null);
      let work = slicesRef.current;
      try {
        let plan = fullExpansion(buildStore(work.map((s) => s.data)), EXPAND_ALL_LIMIT, from);
        while (plan.pending.length > 0) {
          const batch = plan.pending.slice(0, 8);
          const got = await pool(
            batch.map((id) => async () => {
              const q = {
                root: id,
                depth: EXPAND_ALL_DEPTH,
                show: shown,
              };
              const r = await fetchTree(server, q, null);
              return r.data ? { q, etag: r.etag, data: r.data } : null;
            }),
            4,
          );
          if (gen !== generation.current) return;
          const fetched = got.filter((s): s is Slice => s !== null);
          // A branch that returned nothing would be asked for again forever.
          if (fetched.length < batch.length) throw new Error("a branch did not load");
          work = [...work.filter((s) => !batch.includes(s.q.root)), ...fetched];
          plan = fullExpansion(buildStore(work.map((s) => s.data)), EXPAND_ALL_LIMIT, from);
        }
        setSlices(work);
        // Left for the other view meanwhile, which has its own open branches.
        if (threeDRef.current !== in3d) return;
        if (from === ROOT_ID) {
          setExpanded(plan.expanded);
          setFitKey((k) => k + 1);
        } else {
          // One branch: open the way to it and leave the rest and the view as they are.
          const path = ancestors(buildStore(work.map((s) => s.data)), from);
          setExpanded((ex) => new Set([...ex, ...path, ...plan.expanded]));
        }
        if (plan.limited)
          setExpandNote(
            `Large tree: opened the first ${String(EXPAND_ALL_LIMIT)} nodes. Open deeper branches one at a time.`,
          );
      } catch (e) {
        if (gen === generation.current)
          setRefreshError(`Could not expand everything: ${errorOf(e).message}`);
      } finally {
        setExpandingAll(false);
      }
    },
    [server, expandingAll, tree.kind, shown],
  );

  // ---- the 3D globe ----
  /** Every branch open, loading the whole tree first when it is not. What was open is kept. */
  const enterThreeD = () => {
    if (noThreeD) return;
    openIn2d.current = expanded.size > 0 ? expanded : null;
    threeDRef.current = true;
    setFollowedIn2d({ focus: focusSeq.current, links: linksRequest?.seq ?? 0 });
    setThreeD(true);
    setThreeDNote(null);
    const whole = slices[0]?.q.depth === EXPAND_ALL_DEPTH && tree.kind === "ready";
    if (whole) setExpanded(allBranches(store));
    else if (server) void load(server, shown, slices.length > 0, true);
  };

  /** Back to 2D with the branches that were open there, and the way to the selected node. */
  const leaveThreeD = useCallback(
    (note: string | null) => {
      threeDRef.current = false;
      setThreeD(false);
      setThreeDNote(note);
      setExpandNote(null);
      const open = new Set(
        openIn2d.current ??
          (nextOnly
            ? allBranches(store)
            : initialExpansion(store, initialBudget(window.innerWidth))),
      );
      openIn2d.current = null;
      for (const id of [selected, isolated])
        if (id !== null) for (const a of ancestors(store, id)) open.add(a);
      if (isolated !== null) open.add(isolated);
      setExpanded(open);
      setFitKey((k) => k + 1);
      // A whole-tree load still on its way would open everything again.
      if (tree.kind === "loading" && server) void load(server, shown, slices.length > 0, nextOnly);
    },
    [store, selected, isolated, nextOnly, tree.kind, server, shown, slices.length, load],
  );

  // A tree over the server's node cap comes in parts: fetch the rest, up to the drawing limit.
  const toppedUp = useRef(0);
  useEffect(() => {
    if (!threeD || tree.kind !== "ready" || toppedUp.current === generation.current) return;
    const t = window.setTimeout(() => {
      toppedUp.current = generation.current;
      if (store.truncated) void expandAll();
    }, 0);
    return () => window.clearTimeout(t);
  }, [threeD, tree.kind, store, expandAll]);

  const collapseAll = () => {
    // Back to the root and its direct children.
    setExpanded(new Set([ROOT_ID]));
    setExpandNote(null);
    setFitKey((k) => k + 1);
  };

  // Refresh every loaded slice with its tag: unchanged slices cost a 304.
  const refresh = useCallback(async () => {
    if (!server || refreshBusy.current || tree.kind === "loading") return;
    const current = slicesRef.current;
    if (current.length === 0) {
      void load(server, shown, false, nextOnly || threeD);
      return;
    }
    refreshBusy.current = true;
    setRefreshing(true);
    const gen = generation.current;
    try {
      const results = await pool(
        current.map((s) => async () => {
          try {
            const r = await fetchTree(server, s.q, s.etag);
            return r.data ? { ...s, etag: r.etag, data: r.data } : s;
          } catch (e) {
            const err = errorOf(e);
            // A branch whose root was closed or moved away is dropped.
            if (err.code === "not_found" && s.q.root !== ROOT_ID) return null;
            throw err;
          }
        }),
        4,
      );
      if (gen !== generation.current) return;
      const changed = results.some((r, i) => r !== current[i]);
      if (changed) {
        const next = results.filter((r): r is Slice => r !== null);
        setSlices(next);
        setChangedAt(new Date());
        if (threeDRef.current) {
          // A node that just got its first child opens, like everything else on the globe.
          const before = allBranches(buildStore(current.map((s) => s.data)));
          const after = allBranches(buildStore(next.map((s) => s.data)));
          const fresh = [...after].filter((id) => !before.has(id));
          if (fresh.length > 0) setExpanded((ex) => new Set([...ex, ...fresh]));
        }
      }
      setCheckedAt(new Date());
      setRefreshError(null);
      const d = detailRef.current;
      if (d) void loadDetail(server, d.id, shown, d.etag);
    } catch (e) {
      if (gen === generation.current) {
        setRefreshError(`Refresh failed: ${errorOf(e).message}`);
        setCheckedAt(new Date());
      }
    } finally {
      refreshBusy.current = false;
      setRefreshing(false);
    }
  }, [server, tree.kind, shown, nextOnly, threeD, load, loadDetail]);

  useEffect(() => {
    const t = window.setInterval(() => {
      if (document.visibilityState === "visible" && !replayRef.current) void refresh();
    }, REFRESH_MS);
    return () => window.clearInterval(t);
  }, [refresh]);

  // Escape closes the panel; with no panel open it leaves the isolated view, and then turns the 3D
  // globe back to its core (sheets, menus, the find box and replay handle their own Escape first).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (detailRef.current) {
        setSelected(null);
        setDetail(null);
      } else if (isolatedRef.current !== null && !replayRef.current && !e.defaultPrevented) {
        exitIsolate();
      } else if (threeDRef.current && !replayRef.current && !e.defaultPrevented) {
        setFitKey((k) => k + 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [exitIsolate]);

  const closeMenu = useCallback(() => setMenu(null), []);
  const menuNode = menu ? store.nodes.get(menu.id) : undefined;

  // The tree is laid out from the isolated node when it is known, else from the root.
  const layoutFrom = isolated !== null && store.nodes.has(isolated) ? isolated : ROOT_ID;
  const childrenOf = useMemo(() => {
    const keep = nextOnly ? nextOnlyKeep(store.nodes.values(), layoutFrom) : null;
    return (id: number): readonly number[] => {
      const kids = knownChildren(store, id);
      return keep ? kids.filter((k) => keep.has(k)) : kids;
    };
  }, [store, nextOnly, layoutFrom]);
  const layout = useMemo(
    () => layoutRadial(layoutFrom, (id) => (expanded.has(id) ? childrenOf(id) : []), undefined),
    [layoutFrom, childrenOf, expanded],
  );
  const isoNode = isolated !== null ? store.nodes.get(isolated) : undefined;

  // A find pick glows once; the glow is dropped after it has played.
  const glowAt = useCallback((id: number) => {
    setFound((f) => ({ id, key: (f?.key ?? 0) + 1 }));
    setGlowing(true);
  }, []);
  useEffect(() => {
    if (!found) return;
    const t = window.setTimeout(() => setGlowing(false), GLOW_MS);
    return () => window.clearTimeout(t);
  }, [found]);
  const glowFound = useMemo<Glow[]>(
    () => (found && glowing ? [{ id: found.id, change: "found", step: found.key }] : []),
    [found, glowing],
  );

  // ---- replay ----
  const startReplay = useCallback(
    async (root: number) => {
      if (!server) return;
      const gen = generation.current;
      setReplay({ kind: "loading", root });
      setPlaying(false);
      try {
        const history = await fetchHistory(server, root);
        if (gen !== generation.current) return;
        const r = buildReplay(history);
        setReplay({ kind: "ready", root, replay: r });
        setStep(0);
        setFitKey((k) => k + 1);
        setPlaying(r.steps.length > 0);
      } catch (e) {
        if (gen !== generation.current) return;
        const err = errorOf(e);
        setReplay({
          kind: "error",
          root,
          message:
            err.code === "history_unsupported"
              ? "Replay needs Spokes 0.4.0 or later on this server."
              : err.code === "not_found"
                ? `SPOKE-${String(root)} is no longer in the tree.`
                : `Could not load the history: ${err.message}`,
        });
      }
    },
    [server],
  );

  const exitReplay = useCallback(() => {
    setReplay(null);
    setPlaying(false);
    setFitKey((k) => k + 1);
    void refresh();
  }, [refresh]);

  const ready = replay?.kind === "ready" ? replay.replay : null;
  const total = ready?.steps.length ?? 0;

  // Playing: one step per tick, stopping at the end.
  useEffect(() => {
    if (!playing || !ready || step >= total) return;
    const t = window.setTimeout(() => {
      const next = Math.min(total, step + 1);
      setStep(next);
      if (next >= total) setPlaying(false);
    }, STEP_MS / speed);
    return () => window.clearTimeout(t);
  }, [playing, ready, step, total, speed]);

  const replayStore = useMemo(
    () => (ready ? storeAt(ready, step, shown) : null),
    [ready, step, shown],
  );
  const replayLayout = useMemo(
    () =>
      replayStore && ready && !threeD
        ? layoutRadial(ready.history.root, (id) => knownChildren(replayStore, id), undefined)
        : null,
    [replayStore, ready, threeD],
  );
  const globeReplay = useMemo(
    () =>
      ready && {
        of: ready,
        show: shown,
        top: phone ? 0 : REPLAY_BAR_3D_PX,
        bottom: phone ? REPLAY_BAR_PHONE_PX : 0,
      },
    [ready, shown, phone],
  );
  const replayExpanded = useMemo(
    () => new Set(replayStore ? replayStore.complete : []),
    [replayStore],
  );
  // Glows for the steps recent enough to still be fading (more of them at higher speed).
  const highlight = useMemo(() => {
    if (!ready) return [];
    // At most 12 steps at once: at 16× more would only cost frames, not show more.
    const window = playing ? Math.min(12, Math.ceil(GLOW_MS / (STEP_MS / speed))) : 1;
    const out: Glow[] = [];
    for (let s = Math.max(1, step - window + 1); s <= step; s++)
      for (const c of changes(ready, s)) {
        // A change to a hidden node (done or dropped, with its toggle off) lights up the
        // nearest ancestor that is drawn, so the spot still shows.
        let id: number | null = c.id;
        const seen = new Set<number>();
        while (id !== null && !replayStore?.nodes.has(id) && !seen.has(id)) {
          seen.add(id);
          id = ready.byId.get(id)?.parent ?? null;
        }
        const shownId = id;
        if (shownId !== null && replayStore?.nodes.has(shownId)) {
          // One glow per node per step (several hidden children can share an ancestor).
          if (!out.some((g) => g.step === s && g.id === shownId))
            out.push({ ...c, id: shownId, step: s });
        }
      }
    return out;
  }, [ready, replayStore, step, playing, speed]);

  const slots = useMemo(() => areaSlots(store), [store]);
  const areaSlotOf = useCallback((id: number) => slots.get(id) ?? null, [slots]);
  const areas: SidebarArea[] = [...slots].flatMap(([id, slot]) => {
    const n = store.nodes.get(id);
    if (!n) return [];
    const active = activeArea === id;
    return [
      {
        id,
        title: n.title,
        slot,
        count: n.descendant_count,
        active,
        onPick: () => {
          if (active) {
            setActiveArea(null);
            setFocusRequest(null);
          } else {
            setActiveArea(id);
            requestFocus(id);
          }
        },
      },
    ];
  });

  const root = store.nodes.get(ROOT_ID);
  const current = servers?.find((s) => s.name === server);
  const canReplay = current?.status === "ok" && versionAtLeast(current.version, 0, 4);
  const replayDisabled = tree.kind !== "ready" || !root || replay !== null || !canReplay;
  // With nothing selected, replay covers the isolated branch, else the whole tree.
  const replayScope = selected ?? isoNode?.id ?? ROOT_ID;
  const replayTitle = canReplay
    ? selected !== null || isoNode
      ? `Replay the history of ${scopeLabel(replayScope, store.nodes.get(replayScope)?.title, replayScope === ROOT_ID)}`
      : "Replay the history of the whole tree (select a node to replay just its branch)"
    : "Replay needs Spokes 0.4.0 or later";
  const replayLabel = replay?.kind === "loading" ? "Loading history…" : "Replay";

  let body: ReactElement | null;
  if (serversError) {
    body = <Message title="Cannot load the server list">{serversError}</Message>;
  } else if (!servers) {
    body = <Message title="Loading…" />;
  } else if (servers.length === 0) {
    body = <Message title="No servers configured">Set SPOKES_VIEW_SERVERS.</Message>;
  } else if (tree.kind === "error") {
    body = (
      <TreeError
        error={tree.error}
        server={server ?? ""}
        onRetry={() => server && void load(server, shown, false, nextOnly || threeD)}
      />
    );
  } else if (tree.kind === "loading" && slices.length === 0) {
    body = <Message title={`Loading ${server ?? ""}…`} />;
  } else if (root && root.child_count === 0) {
    body = (
      <Message title="This tree is empty">
        {root.closed_child_count > 0 && !(shown.done && shown.dropped)
          ? `There are ${root.closed_child_count} done or dropped items; turn on "Show done" or "Show dropped" to see them.`
          : "Nothing has been added to it yet."}
      </Message>
    );
  } else if (root && ready && replayStore && (threeD || replayLayout)) {
    body = !replayStore.nodes.has(ready.history.root) ? (
      <Message title="Nothing here yet">
        At this point in the history the subtree did not exist yet (or is closed).
      </Message>
    ) : replayLayout ? (
      <Graph
        layout={replayLayout}
        store={replayStore}
        expanded={replayExpanded}
        loading={new Set()}
        selected={selected}
        fitKey={fitKey}
        onSelect={select}
        onToggle={() => undefined}
        onMenu={() => undefined}
        areaSlotOf={areaSlotOf}
        compact={compact}
        highlight={highlight}
        follow
        topInset={phone ? 0 : REPLAY_BAR_PX}
        softGlow={fullGlow || !playing || speed === 1}
      />
    ) : // It plays on the globe.
    null;
  } else if (root && isolated !== null && !isoNode) {
    body = <Message title={`Loading ${spokeId(isolated)}…`} />;
  } else if (root && threeD) {
    // The globe shows it, under anything else this page has to say.
    body = null;
  } else if (root) {
    body = (
      <Graph
        layout={layout}
        store={store}
        expanded={expanded}
        loading={loading}
        selected={selected}
        fitKey={fitKey}
        onSelect={select}
        onToggle={(id) => void toggle(id)}
        onMenu={(id, x, y, via) => setMenu({ id, x, y, via })}
        areaSlotOf={areaSlotOf}
        focusRequest={focusRequest}
        linksRequest={linksRequest}
        showLinks
        dimOutside={activeArea}
        compact={compact}
        highlight={glowFound}
      />
    );
  } else {
    body = <Message title="Loading…" />;
  }

  const detailArea = detail ? areaOf(store, detail.id) : null;
  const panel =
    detail && server ? (
      <DetailPanel
        detail={detail}
        fromTree={store.nodes.get(detail.id)}
        children={knownChildren(store, detail.id).flatMap((c) => store.nodes.get(c) ?? [])}
        areaSlot={detailArea === null ? null : (slots.get(detailArea) ?? null)}
        timeZone={store.meta?.time_zone ?? "UTC"}
        today={store.meta?.today ?? ""}
        expanded={expanded.has(detail.id)}
        onClose={() => {
          setSelected(null);
          setDetail(null);
        }}
        onSelect={select}
        onOpenLink={openLink}
        {...(replay === null && store.nodes.has(detail.id)
          ? { onShowLinks: () => void showLinks(detail.id) }
          : {})}
        onActions={(n, x, y) => setMenu({ id: n.id, x, y, via: "pointer", fromDetails: true })}
        onFocus={requestFocus}
        onToggle={(id) => void toggle(id)}
        server={server}
      />
    ) : null;

  const rootCrumb = { id: ROOT_ID, title: root?.title ?? "To do" };
  // The trail over the graph: the root, then (while one branch is isolated) down to that branch.
  // A cold isolate link has loaded only that branch, so its details panel's path fills the gap.
  const loadedAbove = isoNode
    ? ancestors(store, isoNode.id).flatMap((a) => store.nodes.get(a) ?? [])
    : [];
  const fetchedAbove = isoPath && isoPath.id === isoNode?.id ? isoPath.path : [];
  const treeTrail =
    isoNode && replay === null
      ? [
          rootCrumb,
          ...(loadedAbove.length >= fetchedAbove.length ? loadedAbove : fetchedAbove)
            .filter((a) => a.id !== ROOT_ID)
            .map((a) => ({ id: a.id, title: a.title })),
        ]
      : [];

  const main = (
    <>
      {!phone && (
        <div className={`tree-bar ${isoNode && replay === null ? "isolating" : ""}`}>
          <Crumbs
            path={treeTrail}
            current={
              isoNode && replay === null ? { id: isoNode.id, title: isoNode.title } : rootCrumb
            }
            onOpen={select}
          />
          {isoNode && replay === null && (
            <div className="tree-iso" role="status">
              <span className="tree-iso-label">Isolated:</span>
              <span className="tree-iso-id" title={spokeId(isoNode.id)}>
                {spokeId(isoNode.id)}
              </span>
              <button
                type="button"
                className="btn tree-iso-exit"
                onClick={exitIsolate}
                aria-label={`Exit isolated view of ${spokeId(isoNode.id)}`}
              >
                Exit
              </button>
            </div>
          )}
          <span className="tree-bar-gap" />
          <button
            type="button"
            className="btn"
            onClick={() => void expandAll()}
            disabled={expandingAll || tree.kind !== "ready" || !root || replay !== null}
          >
            {expandingAll ? "Expanding…" : "Expand all"}
          </button>
          <button
            type="button"
            className="btn"
            onClick={collapseAll}
            disabled={
              expandingAll || tree.kind !== "ready" || expanded.size <= 1 || replay !== null
            }
          >
            Collapse all
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => void startReplay(replayScope)}
            disabled={replayDisabled}
            title={replayTitle}
          >
            {replayLabel}
          </button>
        </div>
      )}
      {(refreshError ?? expandNote ?? (store.truncated && tree.kind === "ready")) && (
        <div className={`notice ${refreshError ? "warn" : ""}`} role="status">
          {refreshError ??
            expandNote ??
            "Large tree: only the first levels are loaded. Branches load when you open them."}
        </div>
      )}
      <div className="main tree-main">
        {threeD && (
          <GlobeBoundary onFail={leaveThreeD}>
            <Suspense fallback={body === null && <Message title="Loading the 3D globe…" />}>
              <Globe
                layout={layout}
                store={replayStore ?? store}
                rootId={layoutFrom}
                childrenOf={childrenOf}
                expanded={ready ? replayExpanded : expanded}
                loading={loading}
                selected={selected}
                fitKey={fitKey}
                onSelect={select}
                onToggle={(id) => void (ready ? undefined : toggle(id))}
                onMenu={(id, x, y, via) => (ready ? undefined : setMenu({ id, x, y, via }))}
                areaSlotOf={areaSlotOf}
                focusRequest={ready ? null : focusRequest}
                linksRequest={ready ? null : linksRequest}
                followed={followedIn2d}
                dimOutside={ready ? null : activeArea}
                compact={compact}
                highlight={ready ? highlight : glowFound}
                replay={globeReplay}
                covered={body !== null}
                quality={quality}
                theme={theme}
                motion={motion}
                onLevel={setLevel}
                onFail={leaveThreeD}
              />
            </Suspense>
          </GlobeBoundary>
        )}
        {threeD && ready && body ? <div className="globe-cover">{body}</div> : body}
        {ready && replay?.kind === "ready" && (
          <ReplayBar
            scope={scopeLabel(
              replay.root,
              ready.byId.get(replay.root)?.title,
              replay.root === ROOT_ID,
            )}
            step={step}
            total={total}
            playing={playing}
            speed={speed}
            at={ready.steps[step - 1]?.at ?? null}
            agent={ready.steps[step - 1]?.agent ?? null}
            caption={describeStep(ready, step)}
            firstAt={ready.steps[0]?.at ?? null}
            timeZone={ready.history.time_zone}
            truncated={ready.history.truncated}
            onStep={setStep}
            onPlay={setPlaying}
            onSpeed={setSpeed}
            // On the globe the full glow costs next to nothing, so there is nothing to choose.
            fullGlow={threeD ? null : fullGlow}
            onFullGlow={(on) => {
              setFullGlow(on);
              writeFlag(FULL_GLOW_KEY, on);
            }}
            onExit={exitReplay}
          />
        )}
        {replay?.kind === "error" && (
          <div className="notice warn floating replay-error" role="alert">
            {replay.message}{" "}
            <button type="button" className="btn" onClick={() => setReplay(null)}>
              OK
            </button>
          </div>
        )}
        {threeDNote && (
          <div className="notice warn floating replay-error" role="alert">
            {threeDNote}{" "}
            <button type="button" className="btn" onClick={() => setThreeDNote(null)}>
              OK
            </button>
          </div>
        )}
        {tree.kind === "ready" && root && <Legend threeD={threeD} />}
        {current && current.status !== "ok" && tree.kind !== "error" && (
          <div className="notice warn floating">{current.message}</div>
        )}
      </div>
    </>
  );

  return (
    <>
      <Shell
        phoneTitle={isoNode && replay === null ? isoNode.title : (root?.title ?? "To do")}
        header={
          isoNode && replay === null
            ? {
                path: treeTrail,
                current: { id: isoNode.id, title: isoNode.title },
                onOpen: select,
                onExit: exitIsolate,
                exitLabel: `Exit isolated view of ${spokeId(isoNode.id)}`,
              }
            : undefined
        }
        main={main}
        options={
          <section className="side-section" aria-labelledby="sheet-tree">
            <h3 id="sheet-tree" className="side-heading">
              Tree
            </h3>
            <button
              type="button"
              className="btn"
              data-close-sheet
              onClick={() => void startReplay(replayScope)}
              disabled={replayDisabled}
              title={replayTitle}
            >
              {replayLabel}
            </button>
          </section>
        }
        panel={panel}
        sidebar={{
          view: "tree",
          // The isolated node is the focus: every view link keeps it, and leaving the isolation
          // (Exit, Esc) clears it.
          links: focusLinks(server, isolated, isoNode, shown, nextOnly),
          focus: isolated === null ? null : { id: isolated, title: isoNode?.title ?? null },
          find: (
            // Find jumps in the live tree: it rests while a replay is showing.
            <div style={{ display: "contents" }} inert={replay !== null}>
              <FindBox
                server={server}
                show={shown}
                nodes={() => store.nodes.values()}
                onJump={(id) => void jump(id).then(() => glowAt(id))}
                onPick={(hit) => void pickHit(hit).then(() => glowAt(hit.id))}
              />
            </div>
          ),
          areas,
          shown,
          onToggleDone: toggleDone,
          onToggleDropped: toggleDropped,
          nextOnly,
          onToggleNext: toggleNextOnly,
          threeD: {
            on: threeD,
            problem: noThreeD ?? null,
            onToggle: () => (threeD ? leaveThreeD(null) : enterThreeD()),
            quality,
            onQuality: (q) => {
              setQuality(q);
              saveQuality(q);
            },
            theme,
            onTheme: setTheme,
            motion,
            onMotion: setMotionChoice,
            level,
          },
          serverName: server,
          server: (
            <label className="picker">
              <span className="sr-only">Server</span>
              <select
                value={server ?? ""}
                onChange={(e) => {
                  choose(e.target.value);
                }}
                disabled={!servers || servers.length === 0}
              >
                {(servers ?? []).map((s) => (
                  <option key={s.name} value={s.name}>
                    {s.name}
                    {s.status === "ok"
                      ? s.version
                        ? ` (${s.version})`
                        : ""
                      : ` (${s.status.replace("_", " ")})`}
                  </option>
                ))}
              </select>
            </label>
          ),
          refresh: {
            onClick: () => void refresh(),
            busy: refreshing,
            disabled: refreshing || tree.kind === "loading" || replay !== null,
            caption:
              (changedAt ? `Updated ${clock(changedAt)}` : "") +
              (checkedAt && changedAt && checkedAt.getTime() !== changedAt.getTime()
                ? ` · checked ${clock(checkedAt)}`
                : ""),
          },
        }}
      />
      {menu && menuNode && (
        <NodeActions
          via={menu.via}
          x={menu.x}
          y={menu.y}
          id={menuNode.id}
          title={menuNode.title}
          onClose={closeMenu}
          items={[
            ...(menuNode.child_count > 0 && server
              ? [
                  {
                    label: "View Backlog",
                    icon: "backlog" as const,
                    href: backlogUrl(server, menuNode.id, shown, undefined, nextOnly),
                  },
                  {
                    label: "View Kanban",
                    icon: "board" as const,
                    href: kanbanUrl(server, menuNode.id, undefined, shown, nextOnly),
                  },
                ]
              : []),
            // The details' own button opened this menu: they are already showing.
            ...(menu.fromDetails
              ? []
              : [
                  {
                    label: "Show details",
                    icon: "details" as const,
                    onPick: () => select(menuNode.id),
                  },
                ]),
            ...(menuNode.child_count > 0
              ? [
                  {
                    label:
                      expanded.has(menuNode.id) && knownChildren(store, menuNode.id).length > 0
                        ? "Collapse branch"
                        : "Expand branch",
                    icon: "expand" as const,
                    onPick: () => void toggle(menuNode.id),
                  },
                  {
                    label: "Expand all below",
                    hint: "Open every level under it",
                    icon: "expand" as const,
                    onPick: () => void expandAll(menuNode.id),
                  },
                ]
              : []),
            ...(menuNode.id !== ROOT_ID && menuNode.child_count > 0
              ? [
                  {
                    label: "Isolate",
                    hint: "Only this branch, with a way back",
                    icon: "focus" as const,
                    onPick: () => isolate(menuNode.id),
                  },
                ]
              : []),
            ...(menuNode.id !== ROOT_ID
              ? [
                  {
                    label: "Close others",
                    hint: "Collapse every other branch",
                    icon: "collapse" as const,
                    onPick: () => {
                      setExpanded(closeOthers(store, expanded, menuNode.id));
                      setExpandNote(null);
                      setFitKey((k) => k + 1);
                    },
                  },
                ]
              : []),
            ...(server ? docActions(server, menuNode) : []),
            ...(server ? copyActions(server, menuNode) : []),
          ]}
        />
      )}
    </>
  );
}

function Message({ title, children }: { title: string; children?: ReactNode }): ReactElement {
  return (
    <div className="message" role="status">
      <h2>{title}</h2>
      {children && <p>{children}</p>}
    </div>
  );
}

function TreeError({
  error,
  server,
  onRetry,
}: {
  error: ApiError;
  server: string;
  onRetry: () => void;
}): ReactElement {
  const title =
    error.code === "too_old"
      ? `${server} is too old`
      : error.code === "unreachable"
        ? `${server} is unreachable`
        : error.code === "network"
          ? "spokes-view is unreachable"
          : `Cannot show ${server}`;
  const hint =
    error.code === "too_old"
      ? "Upgrade that Spokes server to 0.2.0 or later to view it here."
      : error.code === "unreachable"
        ? "Check that the server is running and reachable from the spokes-view host."
        : null;
  return (
    <div className="message error" role="alert">
      <h2>{title}</h2>
      <p>{error.message}</p>
      {hint && <p className="muted">{hint}</p>}
      <button type="button" className="btn" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}
