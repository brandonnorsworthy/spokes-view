import { StrictMode, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { backlogRootFrom } from "./backlog";
import { BacklogApp } from "./BacklogApp";
import { DocApp } from "./DocApp";
import { kanbanRootFrom } from "./kanban";
import { KanbanApp } from "./KanbanApp";
import { isTrackedPage } from "./tracked";
import { docRouteFrom, legacyDocRedirect } from "./urlState";
import { TrackedApp } from "./TrackedApp";
import "@fontsource-variable/atkinson-hyperlegible-next/wght.css";
import "@fontsource-variable/martian-mono/wdth.css";
import "./styles.css";
import "./shell.css";
import "./graph.css";
import "./panel.css";
import "./kanban.css";
import "./backlog.css";
import "./tracked.css";
import "./doc.css";

const el = document.getElementById("root");
if (!el) throw new Error("missing #root");

/** The page the query string asks for: a roadmap or takeaway, the tracked list, a backlog, a kanban board, or the graph. */
function page(search: string): ReactElement {
  const server = new URLSearchParams(search).get("server");
  if (docRouteFrom(search) !== null) return <DocApp server={server} />;
  if (isTrackedPage(search)) return <TrackedApp server={server} />;
  const backlog = backlogRootFrom(search);
  if (backlog !== null) return <BacklogApp server={server} rootId={backlog} />;
  const board = kanbanRootFrom(search);
  if (board !== null) return <KanbanApp server={server} rootId={board} />;
  return <App />;
}

// A 0.18.0 link (`?node=<id>&doc=<kind>`) now opens the Roadmap or Takeaway view.
const moved = legacyDocRedirect(window.location.search);
if (moved !== null) window.history.replaceState(window.history.state, "", moved);

createRoot(el).render(<StrictMode>{page(window.location.search)}</StrictMode>);
