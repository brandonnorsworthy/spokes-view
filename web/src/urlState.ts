import { NODE_TYPES, REFINEMENTS } from "./format";
import type { DocKind, NodeType, Refinement, Shown } from "./types";

/** What the backlog's filters ask for (the same shape as `RowFilter` in backlog.ts). */
export interface UrlFilter {
  text: string;
  type: NodeType | "any" | "none";
  refinement: Refinement | "any" | "none";
}

/** URL parameter that names the node the tree page should select and centre. */
export const NODE_PARAM = "node";

/** URL parameter for "Only what's next". */
export const NEXT_PARAM = "next";

/** Whether "Show done" / "Show dropped" are on, from `done=1` / `dropped=1`. */
export function shownFrom(search: string): Shown {
  const q = new URLSearchParams(search);
  return { done: q.get("done") === "1", dropped: q.get("dropped") === "1" };
}

/** Writes `show` into `params`: `done=1` / `dropped=1`, removed when off. */
export function withShown(params: URLSearchParams, show: Shown): void {
  if (show.done) params.set("done", "1");
  else params.delete("done");
  if (show.dropped) params.set("dropped", "1");
  else params.delete("dropped");
}

/** Whether "Only what's next" is on, from `next=1`. */
export function nextFrom(search: string): boolean {
  return new URLSearchParams(search).get(NEXT_PARAM) === "1";
}

/** Writes "Only what's next" into `params`: `next=1`, removed when off. */
export function withNext(params: URLSearchParams, next: boolean): void {
  if (next) params.set(NEXT_PARAM, "1");
  else params.delete(NEXT_PARAM);
}

/** URL parameter for the 3D globe. */
export const THREE_D_PARAM = "3d";

/** Whether the 3D globe is on, from `3d=1`. */
export function threeDFrom(search: string): boolean {
  return new URLSearchParams(search).get(THREE_D_PARAM) === "1";
}

/** Writes the 3D globe into `params`: `3d=1`, removed when off. */
export function withThreeD(params: URLSearchParams, on: boolean): void {
  if (on) params.set(THREE_D_PARAM, "1");
  else params.delete(THREE_D_PARAM);
}

/** URL parameter for the globe's theme. */
export const THEME_PARAM = "3d-theme";

/** Writes the globe's theme into `params`; the default (null) is left out. */
export function withTheme(params: URLSearchParams, theme: string | null): void {
  if (theme === null) params.delete(THEME_PARAM);
  else params.set(THEME_PARAM, theme);
}

/** URL parameter for the globe's motion: `on` or `off`. */
export const MOTION_PARAM = "3d-motion";

/** Writes the globe's motion into `params`; null, the system's own setting, is left out. */
export function withMotion(params: URLSearchParams, motion: boolean | null): void {
  if (motion === null) params.delete(MOTION_PARAM);
  else params.set(MOTION_PARAM, motion ? "on" : "off");
}

/** The tree page on `server`, carrying the current Show switches and "Only what's next". */
export function treeUrl(server: string, show?: Shown, next?: boolean): string {
  const q = new URLSearchParams({ server });
  if (show) withShown(q, show);
  if (next) withNext(q, next);
  return `/?${q.toString()}`;
}

/** The backlog filter from a query string; anything invalid falls back to "any". */
export function filterFrom(search: string): UrlFilter {
  const q = new URLSearchParams(search);
  const type = q.get("type");
  const ref = q.get("ref");
  return {
    text: q.get("q") ?? "",
    type: type === "none" ? "none" : (NODE_TYPES.find((t) => t === type) ?? "any"),
    refinement: ref === "none" ? "none" : (REFINEMENTS.find((r) => r === ref) ?? "any"),
  };
}

/** Writes `filter` into `params`: `q`, `type`, `ref`, each removed when unset or "any". */
export function withFilter(params: URLSearchParams, filter: UrlFilter): void {
  if (filter.text !== "") params.set("q", filter.text);
  else params.delete("q");
  if (filter.type !== "any") params.set("type", filter.type);
  else params.delete("type");
  if (filter.refinement !== "any") params.set("ref", filter.refinement);
  else params.delete("ref");
}

/** The tree page's `node` id from a query string, or null when absent or invalid. */
export function nodeFrom(search: string): number | null {
  const raw = new URLSearchParams(search).get(NODE_PARAM);
  if (raw === null) return null;
  const id = Number(raw.replace(/^SPOKE-/i, ""));
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** URL parameter that names the node the tree page is isolated on. */
export const ISOLATE_PARAM = "isolate";

/** The isolated node's id from a query string; null when absent, invalid or the root (id 1). */
export function isolateFrom(search: string): number | null {
  const raw = new URLSearchParams(search).get(ISOLATE_PARAM);
  if (raw === null) return null;
  const id = Number(raw.replace(/^SPOKE-/i, ""));
  return Number.isInteger(id) && id > 1 ? id : null;
}

/** Writes `id` into `params` as `isolate=<id>`, removed when null or the root. */
export function withIsolate(params: URLSearchParams, id: number | null): void {
  if (id !== null && id > 1) params.set(ISOLATE_PARAM, String(id));
  else params.delete(ISOLATE_PARAM);
}

/** The tree page on `server`, centred on node `id`; the root gives the plain tree. */
export function nodeTreeUrl(server: string, id: number): string {
  const q = new URLSearchParams({ server });
  if (id !== 1) q.set(NODE_PARAM, String(id));
  return `/?${q.toString()}`;
}

/** The tree page on `server`, centred on node `id` and laid out from it alone (isolated). */
export function isolateUrl(server: string, id: number): string {
  return `${nodeTreeUrl(server, id)}&${ISOLATE_PARAM}=${String(id)}`;
}

/** URL parameter that names the node whose roadmap or takeaway page the view shows. */
export const ROADMAP_PARAM = "roadmap";
export const TAKEAWAY_PARAM = "takeaway";
/** URL parameter for an older version of that page (the newest when absent). */
export const DOC_VERSION_PARAM = "v";
/** URL parameter that carries the focused node on pages with no scope of their own (Tracked). */
export const FOCUS_PARAM = "focus";

/** The page the Roadmap or Takeaway view shows: `?roadmap=<id>[&v=<n>]` or `?takeaway=<id>`. */
export interface DocRoute {
  node: number;
  kind: DocKind;
  /** Null: the newest version. */
  version: number | null;
}

const KIND_PARAM: Record<DocKind, string> = { roadmap: ROADMAP_PARAM, takeaway: TAKEAWAY_PARAM };

/** A node id (`12` or `SPOKE-12`) from a parameter value; null when absent or not above `min`. */
function idParam(raw: string | null, min = 1): number | null {
  if (raw === null) return null;
  const id = Number(raw.replace(/^SPOKE-/i, ""));
  return Number.isInteger(id) && id >= min ? id : null;
}

/** A version number from `v=`: a whole number from 1, else null (the newest). */
function versionParam(raw: string | null): number | null {
  const v = raw !== null && /^\d+$/.test(raw) ? Number(raw) : null;
  return v !== null && v >= 1 && Number.isSafeInteger(v) ? v : null;
}

/** The open Roadmap or Takeaway view from a query string; null when it is some other page. */
export function docRouteFrom(search: string): DocRoute | null {
  const q = new URLSearchParams(search);
  for (const kind of ["roadmap", "takeaway"] as const) {
    const node = idParam(q.get(KIND_PARAM[kind]));
    if (node !== null) return { node, kind, version: versionParam(q.get(DOC_VERSION_PARAM)) };
  }
  return null;
}

/** Writes a Roadmap/Takeaway view into `params`; null removes every parameter of it. */
export function withDocRoute(params: URLSearchParams, route: DocRoute | null): void {
  params.delete(ROADMAP_PARAM);
  params.delete(TAKEAWAY_PARAM);
  params.delete(DOC_VERSION_PARAM);
  if (route === null) return;
  params.set(KIND_PARAM[route.kind], String(route.node));
  if (route.version !== null) params.set(DOC_VERSION_PARAM, String(route.version));
}

/** The focus carried in `focus=<id>`, null when absent or the root. */
export function focusParamFrom(search: string): number | null {
  return idParam(new URLSearchParams(search).get(FOCUS_PARAM), 2);
}

/** Writes `id` into `params` as `focus=<id>`, removed when null or the root. */
export function withFocus(params: URLSearchParams, id: number | null): void {
  if (id !== null && id > 1) params.set(FOCUS_PARAM, String(id));
  else params.delete(FOCUS_PARAM);
}

/** The tree page isolated on `id` (the whole tree for null), carrying the Show switches. */
export function focusTreeUrl(
  server: string,
  id: number | null,
  show?: Shown,
  next?: boolean,
): string {
  const q = new URLSearchParams({ server });
  if (show) withShown(q, show);
  if (next) withNext(q, next);
  withIsolate(q, id);
  return `/?${q.toString()}`;
}

/**
 * Where a 0.18.0 link (`?node=<id>&doc=<kind>[&docv=<n>]`) now lives: the Roadmap or Takeaway
 * view (`?roadmap=<id>[&v=<n>]`), keeping the server and the other switches. Null when the
 * query is not such a link.
 */
export function legacyDocRedirect(search: string): string | null {
  const q = new URLSearchParams(search);
  const kind = q.get("doc");
  const node = nodeFrom(search);
  if (node === null || (kind !== "roadmap" && kind !== "takeaway")) return null;
  const version = versionParam(q.get("docv"));
  q.delete(NODE_PARAM);
  q.delete("doc");
  q.delete("docv");
  withDocRoute(q, { node, kind, version });
  return `?${q.toString()}`;
}

/** Rewrites the current URL's query in place (no history entry). */
export function replaceQuery(update: (params: URLSearchParams) => void): void {
  const url = new URL(window.location.href);
  update(url.searchParams);
  window.history.replaceState(window.history.state, "", url);
}

/**
 * The query string with `server=<name>` added when it has none and exactly one server is
 * configured; null when nothing should change (a server is already named, or there are 0 or
 * several to choose from).
 */
export function withOnlyServer(search: string, names: readonly string[]): string | null {
  const q = new URLSearchParams(search);
  if ((q.get("server") ?? "") !== "") return null;
  const only = names.length === 1 ? names[0] : undefined;
  if (only === undefined) return null;
  q.set("server", only);
  return `?${q.toString()}`;
}
