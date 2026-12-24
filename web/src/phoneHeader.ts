import type { Crumb } from "./types";

/** The path under the phone title: the first ancestor, "…" when more than two, then the parent. */
export function pathParts(ancestors: readonly string[]): string[] {
  if (ancestors.length <= 2) return [...ancestors];
  const first = ancestors[0] ?? "";
  const parent = ancestors[ancestors.length - 1] ?? "";
  return [first, "…", parent];
}

/** The path button's accessible name: every ancestor, outermost first. */
export function pathLabel(ancestors: readonly string[]): string {
  return `Path: ${ancestors.join(" / ")}. Show the full path`;
}

/** Every level the path sheet lists: the ancestors then the current node, with its depth. */
export function pathLevels(
  ancestors: readonly Crumb[],
  current: Crumb,
): { id: number; title: string; depth: number; here: boolean }[] {
  return [...ancestors, current].map((c, i, all) => ({
    id: c.id,
    title: c.title,
    depth: i,
    here: i === all.length - 1,
  }));
}

/** The selects that narrow the list; the Options badge counts them (the text has its own field). */
export function activeSelectCount(filter: { type: string; refinement: string }): number {
  return (filter.type !== "any" ? 1 : 0) + (filter.refinement !== "any" ? 1 : 0);
}

/** What each Board layout's phone toolbar shows besides the layout switch and Options. */
export function boardControls(layout: "backlog" | "kanban"): { group: boolean; search: boolean } {
  return { group: layout === "kanban", search: layout === "backlog" };
}
