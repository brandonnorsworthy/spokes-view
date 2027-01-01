// How much of a branch is done, by one rule for the 2D map's rings and the globe's.
import { branchProgress } from "./DetailPanel";
import type { Layout } from "./layout";
import { knownChildren, type Store } from "./treeStore";
import type { ViewNode } from "./types";

function countOf(n: ViewNode, store: Store): { done: number; total: number } | null {
  const kids: ViewNode[] = [];
  for (const id of knownChildren(store, n.id)) {
    const kid = store.nodes.get(id);
    if (kid) kids.push(kid);
  }
  return branchProgress(n, kids);
}

/**
 * Share of a parent's children that are done, by the same rule as the details panel, the
 * Backlog and Kanban (`branchProgress`); 0 when unknown.
 */
export function progressOf(n: ViewNode, store: Store): number {
  const p = countOf(n, store);
  return p && p.total > 0 ? Math.min(1, p.done / p.total) : 0;
}

/** Progress of every drawn node with children, by id. */
export function progressMap(layout: Layout, store: Store): ReadonlyMap<number, number> {
  const out = new Map<number, number>();
  for (const p of layout.nodes) {
    const n = store.nodes.get(p.id);
    if (n) out.set(p.id, progressOf(n, store));
  }
  return out;
}

/** Share of everything beneath `root` that is done: every parent's count, added up. */
export function treeProgress(root: number, store: Store): number {
  let done = 0;
  let total = 0;
  const left = [root];
  for (let id = left.pop(); id !== undefined; id = left.pop()) {
    const n = store.nodes.get(id);
    const p = n && countOf(n, store);
    done += p?.done ?? 0;
    total += p?.total ?? 0;
    left.push(...knownChildren(store, id));
  }
  return total > 0 ? Math.min(1, done / total) : 0;
}
