import { NODE_TYPES, REFINEMENTS } from "./format";
import type { NodeType, Refinement, Shown } from "./types";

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

/** Rewrites the current URL's query in place (no history entry). */
export function replaceQuery(update: (params: URLSearchParams) => void): void {
  const url = new URL(window.location.href);
  update(url.searchParams);
  window.history.replaceState(window.history.state, "", url);
}
