import { backlogUrl } from "./backlog";
import type { IconName } from "./Icon";
import { kanbanUrl } from "./kanban";
import type { ViewName } from "./Sidebar";
import type { Shown } from "./types";
import type { ViewLinkSet } from "./viewFocus";

/** The two layouts of the phone's Board tab: the backlog list, or the kanban columns. */
export type BoardLayout = "backlog" | "kanban";

const BOARD_KEY = "spokes-view.board-layout";

/** The slice of `Storage` the layout memory needs (a stub in tests). */
export type KeyValueStore = Pick<Storage, "getItem" | "setItem">;

function defaultStore(): KeyValueStore | null {
  try {
    return localStorage;
  } catch {
    return null;
  }
}

/** The Board layout used last; backlog when nothing valid is saved or storage is unavailable. */
export function loadBoardLayout(store: KeyValueStore | null = defaultStore()): BoardLayout {
  try {
    return store?.getItem(BOARD_KEY) === "kanban" ? "kanban" : "backlog";
  } catch {
    return "backlog";
  }
}

/** Remembers the layout of the Backlog or Kanban page that just rendered. */
export function saveBoardLayout(
  layout: BoardLayout,
  store: KeyValueStore | null = defaultStore(),
): void {
  try {
    store?.setItem(BOARD_KEY, layout);
  } catch {
    // Storage unavailable or full: the layout just is not remembered.
  }
}

/** A board layout when the view is one, else null. */
export function boardLayoutOf(view: ViewName): BoardLayout | null {
  return view === "backlog" || view === "kanban" ? view : null;
}

/** The phone tab bar: always these five, in this order. */
export type PhoneTab = "tree" | "board" | "search" | "tracked" | "more";
export const PHONE_TABS: readonly PhoneTab[] = ["tree", "board", "search", "tracked", "more"];

/** Where the Board tab goes: the focus's page in the layout used last. */
export function boardHref(
  links: Pick<ViewLinkSet, "backlog" | "kanban">,
  layout: BoardLayout,
): string {
  return (layout === "kanban" ? links.kanban : links.backlog) ?? links.backlog;
}

/** The Board page of `id` in the given layout, carrying the Show switches and "Only what's next". */
export function boardUrl(
  layout: BoardLayout,
  server: string,
  id: number,
  show?: Shown,
  next?: boolean,
): string {
  return layout === "kanban"
    ? kanbanUrl(server, id, undefined, show, next)
    : backlogUrl(server, id, show, undefined, next);
}

/** The views that live behind the More tab. */
export const MORE_VIEWS: readonly ViewName[] = ["agent", "roadmap", "takeaway"];

/** Whether the More tab is "on": the current page is one of its views. */
export function moreOn(view: ViewName): boolean {
  return MORE_VIEWS.includes(view);
}

/** Whether the More icon carries a dot: the focus has a page, and you are not on a More view. */
export function moreDot(links: Pick<ViewLinkSet, "roadmap" | "takeaway">, view: ViewName): boolean {
  return !moreOn(view) && (links.roadmap !== null || links.takeaway !== null);
}

export interface MoreRow {
  view: "agent" | "roadmap" | "takeaway";
  label: string;
  description: string;
  icon: IconName;
  href: string;
  on: boolean;
}

/** The link rows of the More sheet: Agent, plus Roadmap and Takeaway when the focus has them. */
export function moreRows(
  links: Pick<ViewLinkSet, "agent" | "roadmap" | "takeaway">,
  view: ViewName,
): MoreRow[] {
  const rows: MoreRow[] = [
    {
      view: "agent",
      label: "Agent",
      description: "What an AI sees from the tools",
      icon: "agent",
      href: links.agent,
      on: view === "agent",
    },
  ];
  if (links.roadmap !== null) {
    rows.push({
      view: "roadmap",
      label: "Roadmap",
      description: "The roadmap page of this node",
      icon: "roadmap",
      href: links.roadmap,
      on: view === "roadmap",
    });
  }
  if (links.takeaway !== null) {
    rows.push({
      view: "takeaway",
      label: "Takeaway",
      description: "The takeaway page of this node",
      icon: "takeaway",
      href: links.takeaway,
      on: view === "takeaway",
    });
  }
  return rows;
}

/** Whether the More sheet shows its disabled "no page" row: the focus has neither page. */
export function moreHasNoPages(links: Pick<ViewLinkSet, "roadmap" | "takeaway">): boolean {
  return links.roadmap === null && links.takeaway === null;
}
