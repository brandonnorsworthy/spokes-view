import { describe, expect, it } from "vitest";
import { progressOf, treeProgress } from "./progress";
import { emptyStore, type Store } from "./treeStore";
import type { ViewNode } from "./types";

function node(id: number, parent: number | null, over: Partial<ViewNode> = {}): ViewNode {
  return {
    id,
    parent,
    kind: "task",
    ordered: false,
    title: `N${id}`,
    status: "open",
    priority: null,
    effective_priority: null,
    focus: null,
    due: null,
    defer_until: null,
    deferred: false,
    claimed_by: null,
    claim_expires: null,
    stalled: false,
    waiting_on: null,
    answered: false,
    repeat: null,
    has_notes: false,
    unplanned: false,
    is_step: false,
    is_next: false,
    progress: null,
    created_at: "2026-11-15T00:00:00Z",
    updated_at: "2026-11-15T00:00:00Z",
    touched_at: "2026-11-15T00:00:00Z",
    child_count: 0,
    descendant_count: 0,
    closed_child_count: 0,
    children_loaded: true,
    ...over,
  };
}

function storeOf(nodes: ViewNode[]): Store {
  const store = emptyStore();
  for (const n of nodes) {
    store.nodes.set(n.id, n);
    if (n.parent !== null)
      store.children.set(n.parent, [...(store.children.get(n.parent) ?? []), n.id]);
  }
  return store;
}

describe("progress", () => {
  const store = storeOf([
    node(1, null, { child_count: 2 }),
    node(2, 1, { child_count: 1, closed_child_count: 3 }),
    node(3, 1),
    node(4, 2, { progress: { done: 1, total: 2 }, child_count: 1, closed_child_count: 1 }),
  ]);
  const of = (id: number): number => progressOf(store.nodes.get(id) as ViewNode, store);

  it("is the share of a parent's own children that are done", () => {
    expect([1, 2, 3, 4].map(of)).toEqual([0, 0.75, 0, 0.5]);
  });
  it("adds every parent's count up for a whole tree or branch", () => {
    expect(treeProgress(1, store)).toBeCloseTo(4 / 8);
    expect(treeProgress(2, store)).toBeCloseTo(4 / 6);
    expect(treeProgress(3, store)).toBe(0);
  });
});
