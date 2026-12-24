import { abortPageRequests } from "./api";
import { legacyDocRedirect, withOnlyServer } from "./urlState";

/** Fired on `window` after `navigate` changed the URL; `popstate` covers Back and Forward. */
export const NAV_EVENT = "spokes-navigate";

/**
 * Where the app is: the query string at the last navigation (or Back/Forward), and a counter that
 * changes with each of those. The page is keyed by the counter, so every in-app navigation
 * remounts it, exactly as a full reload did. A page's own `replaceState` fires no event, so it
 * changes neither.
 */
export interface Route {
  key: number;
  search: string;
}

let route: Route | null = null;
let installed = false;
const listeners = new Set<() => void>();

function here(): Route {
  route ??= { key: 0, search: window.location.search };
  return route;
}

/** The app URL a link or `navigate` target means: same origin and the root path, else null. */
export function appUrl(href: string, base: string): URL | null {
  let url: URL;
  let from: URL;
  try {
    from = new URL(base);
    url = new URL(href, from);
  } catch {
    return null;
  }
  return url.origin === from.origin && url.pathname === "/" ? url : null;
}

function changed(): void {
  // A 0.18.0 link (`?node=<id>&doc=<kind>`) now opens the Roadmap or Takeaway view.
  const moved = legacyDocRedirect(window.location.search);
  if (moved !== null) window.history.replaceState(window.history.state, "", moved);
  // The view being left stops its requests; the next one sets its own title (the tree has none).
  abortPageRequests();
  document.title = "Spokes View";
  route = { key: here().key + 1, search: window.location.search };
  for (const l of [...listeners]) l();
}

/** Listens for Back/Forward and `navigate`, once. Call before the first render. */
export function installRouter(): void {
  if (installed) return;
  installed = true;
  const moved = legacyDocRedirect(window.location.search);
  if (moved !== null) window.history.replaceState(window.history.state, "", moved);
  route = { key: 0, search: window.location.search };
  window.addEventListener("popstate", changed);
  window.addEventListener(NAV_EVENT, changed);
}

/**
 * A link with no `server=` gets the only configured server, written into the URL in place (no new
 * history entry) so every page and link built from it carries it. Call after `installRouter`
 * and before the first render; a failed lookup leaves the URL alone.
 */
export async function resolveOnlyServer(list: () => Promise<{ name: string }[]>): Promise<void> {
  if (new URLSearchParams(window.location.search).get("server")) return;
  try {
    const next = withOnlyServer(
      window.location.search,
      (await list()).map((s) => s.name),
    );
    if (next === null) return;
    window.history.replaceState(
      window.history.state,
      "",
      `${window.location.pathname}${next}${window.location.hash}`,
    );
    route = { key: 0, search: window.location.search };
  } catch {
    // The server list is unavailable: the pages show their own message.
  }
}

export function subscribeRoute(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

export function getRoute(): Route {
  return here();
}

/**
 * Opens `href`. An app URL (same origin, path "/") changes in place: a new history entry (or none
 * with `replace`, or when it is the page already shown), scrolled to the top, then the router
 * remounts the page. Anything else is a full page load.
 */
export function navigate(href: string, opts?: { replace?: boolean }): void {
  const url = appUrl(href, window.location.href);
  if (!url) {
    window.location.assign(href);
    return;
  }
  const next = url.pathname + url.search + url.hash;
  const now = window.location.pathname + window.location.search + window.location.hash;
  if (opts?.replace === true || next === now) window.history.replaceState(null, "", next);
  else window.history.pushState(null, "", next);
  window.scrollTo(0, 0);
  window.dispatchEvent(new Event(NAV_EVENT));
}

/** What a click carries that decides whether the router takes it. */
export interface ClickInfo {
  defaultPrevented: boolean;
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  /** The `<a href>` the click landed in, if any. */
  link: { href: string; rawHref: string; target: string | null; download: boolean } | null;
}

/** The URL to navigate to for a click, or null to leave it to the browser. */
export function interceptedHref(c: ClickInfo, base: string): string | null {
  if (c.defaultPrevented || c.button !== 0) return null;
  if (c.metaKey || c.ctrlKey || c.shiftKey || c.altKey) return null;
  const a = c.link;
  if (!a || a.download) return null;
  if (a.target !== null && a.target !== "" && a.target !== "_self") return null;
  if (a.rawHref.startsWith("#")) return null;
  const url = appUrl(a.href, base);
  if (!url) return null;
  const from = new URL(base);
  if (url.hash !== "" && url.pathname + url.search === from.pathname + from.search) return null;
  return url.href;
}

/** One `click` listener on the document (bubble phase, after React's own handlers). */
export function installLinkInterceptor(): void {
  document.addEventListener("click", (e) => {
    const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
    const href = interceptedHref(
      {
        defaultPrevented: e.defaultPrevented,
        button: e.button,
        metaKey: e.metaKey,
        ctrlKey: e.ctrlKey,
        shiftKey: e.shiftKey,
        altKey: e.altKey,
        link:
          a instanceof HTMLAnchorElement
            ? {
                href: a.href,
                rawHref: a.getAttribute("href") ?? "",
                target: a.getAttribute("target"),
                download: a.hasAttribute("download"),
              }
            : null,
      },
      window.location.href,
    );
    if (href === null) return;
    e.preventDefault();
    navigate(href);
  });
}

/** For tests: forget the router's state and listeners. */
export function resetRouter(): void {
  route = null;
  installed = false;
  listeners.clear();
}
