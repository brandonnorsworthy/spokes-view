import { backlogUrl, BACKLOG_PARAM } from "./backlog";
import { docViewUrl, hasDoc } from "./docs";
import { agentUrl } from "./agent";
import { kanbanUrl, KANBAN_PARAM } from "./kanban";
import { trackedUrl } from "./tracked";
import type { Shown } from "./types";
import {
  focusParamFrom,
  focusTreeUrl,
  ISOLATE_PARAM,
  ROADMAP_PARAM,
  TAKEAWAY_PARAM,
  treeUrl,
} from "./urlState";

/** Where each entry of the views list goes. Null: the page has no such link (it is left out or disabled). */
export interface ViewLinkSet {
  /** The Spokes View logo: the whole tree, with no focus. */
  home: string;
  tree: string;
  backlog: string;
  /** Null when the page has no board to link to; the Kanban entry is then disabled. */
  kanban: string | null;
  /** Null unless the focused node has a roadmap page. */
  roadmap: string | null;
  /** Null unless the focused node has a takeaway page. */
  takeaway: string | null;
  tracked: string;
  /** The Agent view: what a model gets back from the MCP read tools. */
  agent: string;
}

/** What the page knows about the focused node's pages. */
export interface FocusDocs {
  has_roadmap?: boolean | undefined;
  has_takeaway?: boolean | undefined;
}

/**
 * The node the page is focused on, from a query string. One node is in focus across the views:
 * each page's own scope names it (`isolate`, `backlog`, `kanban`, `roadmap`, `takeaway`), and the
 * Tracked page, which has none, carries it in `focus=<id>`. The root (SPOKE-1) is no focus.
 */
export function focusFrom(search: string): number | null {
  const q = new URLSearchParams(search);
  for (const name of [ROADMAP_PARAM, TAKEAWAY_PARAM, KANBAN_PARAM, BACKLOG_PARAM, ISOLATE_PARAM]) {
    const raw = q.get(name);
    if (raw === null) continue;
    const id = Number(raw.replace(/^SPOKE-/i, ""));
    if (Number.isInteger(id) && id > 1) return id;
  }
  return focusParamFrom(search);
}

/**
 * The left menu's links for a page whose focus is `focus` (null: no focus, the whole tree).
 * Every view link keeps the focus: Tree isolates it, Backlog and Kanban are rooted on it,
 * Tracked remembers it in `focus=`, and Roadmap/Takeaway appear when it has such a page.
 * `server` null (no server picked) gives the bare page.
 */
export function focusLinks(
  server: string | null,
  focus: number | null,
  docs: FocusDocs | null | undefined,
  show: Shown,
  next: boolean,
): ViewLinkSet {
  if (!server) {
    return {
      home: "/",
      tree: "/",
      backlog: "/",
      kanban: null,
      roadmap: null,
      takeaway: null,
      tracked: "/",
      agent: "/",
    };
  }
  const root = focus ?? 1;
  const f = focus !== null && focus > 1 ? focus : null;
  return {
    home: treeUrl(server, show, next),
    tree: focusTreeUrl(server, f, show, next),
    backlog: backlogUrl(server, root, show, undefined, next),
    kanban: kanbanUrl(server, root, undefined, show, next),
    roadmap:
      f !== null && hasDoc(docs, "roadmap")
        ? docViewUrl(server, f, "roadmap", null, show, next)
        : null,
    takeaway:
      f !== null && hasDoc(docs, "takeaway")
        ? docViewUrl(server, f, "takeaway", null, show, next)
        : null,
    tracked: trackedUrl(server, show, next, f),
    agent: agentUrl(server, show, next, f),
  };
}
