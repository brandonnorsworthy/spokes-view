import { useMemo, useSyncExternalStore } from "react";
import type { DocKind } from "./types";
import { docFrom, replaceQuery, withDoc, type DocRoute } from "./urlState";

/** Fired after the code here changes the URL, so the viewer notices (`popstate` covers Back). */
const CHANGED = "spokes-doc-route";

/** Marks the history entry this code pushed, so Close can go back instead of piling up entries. */
const OPENED = "docOpened";

function announce(): void {
  window.dispatchEvent(new Event(CHANGED));
}

/** Opens a node's page: a new history entry, so Back closes it. */
export function openDoc(node: number, kind: DocKind, version: number | null = null): void {
  const url = new URL(window.location.href);
  withDoc(url.searchParams, { node, kind, version });
  const state = (window.history.state ?? {}) as Record<string, unknown>;
  window.history.pushState({ ...state, [OPENED]: true }, "", url);
  announce();
}

/** Switches the open page to another version (no new history entry). */
export function setDocVersion(route: DocRoute, version: number): void {
  replaceQuery((p) => withDoc(p, { ...route, version }));
  announce();
}

/** Closes the viewer: Back when it pushed an entry, else the parameters are dropped. */
export function closeDoc(): void {
  const state = window.history.state as Record<string, unknown> | null;
  if (state?.[OPENED] === true) {
    window.history.back();
    return;
  }
  replaceQuery((p) => withDoc(p, null));
  announce();
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener("popstate", onChange);
  window.addEventListener(CHANGED, onChange);
  return () => {
    window.removeEventListener("popstate", onChange);
    window.removeEventListener(CHANGED, onChange);
  };
}

/** The page the URL asks to have open, or null. */
export function useDocRoute(): DocRoute | null {
  const search = useSyncExternalStore(
    subscribe,
    () => window.location.search,
    () => "",
  );
  return useMemo(() => docFrom(search), [search]);
}
