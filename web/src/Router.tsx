import { lazy, Suspense, useEffect, useSyncExternalStore, type ReactElement } from "react";
import "./Shell";
import { isAgentPage } from "./agent";
import { backlogRootFrom } from "./backlog";
import { kanbanRootFrom } from "./kanban";
import { getRoute, subscribeRoute } from "./router";
import { isTrackedPage } from "./tracked";
import { docRouteFrom } from "./urlState";

const loadApp = () => import("./App").then((m) => ({ default: m.App }));
const loadAgent = () => import("./AgentApp").then((m) => ({ default: m.AgentApp }));
const loadBacklog = () => import("./BacklogApp").then((m) => ({ default: m.BacklogApp }));
const loadDoc = () => import("./DocApp").then((m) => ({ default: m.DocApp }));
const loadKanban = () => import("./KanbanApp").then((m) => ({ default: m.KanbanApp }));
const loadTracked = () => import("./TrackedApp").then((m) => ({ default: m.TrackedApp }));

const App = lazy(loadApp);
const AgentApp = lazy(loadAgent);
const BacklogApp = lazy(loadBacklog);
const DocApp = lazy(loadDoc);
const KanbanApp = lazy(loadKanban);
const TrackedApp = lazy(loadTracked);

/** The page the query string asks for: a roadmap or takeaway, the agent, tracked, a backlog, a kanban board, or the graph. */
export function page(search: string): ReactElement {
  const server = new URLSearchParams(search).get("server");
  if (docRouteFrom(search) !== null) return <DocApp server={server} />;
  if (isAgentPage(search)) return <AgentApp server={server} />;
  if (isTrackedPage(search)) return <TrackedApp server={server} />;
  const backlog = backlogRootFrom(search);
  if (backlog !== null) return <BacklogApp server={server} rootId={backlog} />;
  const board = kanbanRootFrom(search);
  if (board !== null) return <KanbanApp server={server} rootId={board} />;
  return <App />;
}

/** Loads the other pages' code once the first page is up and the browser is idle. */
function preloadPages(): () => void {
  const run = (): void => {
    for (const load of [loadApp, loadKanban, loadBacklog, loadTracked, loadAgent, loadDoc]) {
      void load().catch(() => undefined);
    }
  };
  // Safari has no requestIdleCallback, so type it as optional.
  const w: {
    requestIdleCallback?: (cb: () => void) => number;
    cancelIdleCallback?: (id: number) => void;
  } = window;
  if (w.requestIdleCallback) {
    const id = w.requestIdleCallback(run);
    return () => {
      w.cancelIdleCallback?.(id);
    };
  }
  const t = window.setTimeout(run, 1500);
  return () => {
    window.clearTimeout(t);
  };
}

/** After an in-app navigation, moves focus to the new view so a screen reader announces it. */
function FocusView(): null {
  useEffect(() => {
    const main = document.querySelector<HTMLElement>("main");
    if (!main) return;
    const target = main.querySelector<HTMLElement>("h1") ?? main;
    if (!target.hasAttribute("tabindex")) target.tabIndex = -1;
    target.focus({ preventScroll: true });
  }, []);
  return null;
}

/** Shows the page for the current URL; each navigation (not a page's own URL edit) remounts it. */
export function Router(): ReactElement {
  const route = useSyncExternalStore(subscribeRoute, getRoute, getRoute);
  useEffect(() => preloadPages(), []);
  return (
    <Suspense fallback={<div className="route-pending" aria-hidden="true" />}>
      <PageAt key={route.key} search={route.search} navigated={route.key > 0} />
    </Suspense>
  );
}

function PageAt({ search, navigated }: { search: string; navigated: boolean }): ReactElement {
  return (
    <>
      {page(search)}
      {navigated && <FocusView />}
    </>
  );
}
