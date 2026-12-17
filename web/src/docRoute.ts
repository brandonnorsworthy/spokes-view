import { useMemo, useSyncExternalStore } from "react";
import { docRouteFrom, replaceQuery, withDocRoute, type DocRoute } from "./urlState";

/** Fired after the code here changes the URL, so the view notices (`popstate` covers Back). */
const CHANGED = "spokes-doc-route";

/** Switches the open page to another version, or the newest for null (no new history entry). */
export function setDocVersion(route: DocRoute, version: number | null): void {
  replaceQuery((p) => withDocRoute(p, { ...route, version }));
  window.dispatchEvent(new Event(CHANGED));
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener("popstate", onChange);
  window.addEventListener(CHANGED, onChange);
  return () => {
    window.removeEventListener("popstate", onChange);
    window.removeEventListener(CHANGED, onChange);
  };
}

/** The page the URL asks the Roadmap/Takeaway view to show, or null. */
export function useDocRoute(): DocRoute | null {
  const search = useSyncExternalStore(
    subscribe,
    () => window.location.search,
    () => "",
  );
  return useMemo(() => docRouteFrom(search), [search]);
}
