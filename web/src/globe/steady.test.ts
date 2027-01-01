import { describe, expect, it } from "vitest";
import { buildReplay, storeAt, type Replay } from "../replay";
import type { HistoryEvent, Status, ViewNode } from "../types";
import { depthRadius, type Layout3d, type Node3d, type Vec3 } from "./layout3d";
import { placesAt, steadyLayout, turnFrom } from "./steady";

const OPEN = { done: false, dropped: false };
const ALL = { done: true, dropped: true };

function node(id: number, parent: number | null, status: Status = "open"): ViewNode {
  return {
    id,
    parent,
    kind: "task",
    ordered: false,
    title: `N${String(id)}`,
    status,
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
    dropped_child_count: 0,
    children_loaded: true,
  };
}

/** One step for each event: [node, type, details]. */
type Happening = [id: number, type: string, more?: Partial<HistoryEvent>];
const replay = (nodes: ViewNode[], happenings: Happening[]): Replay =>
  buildReplay({
    rev: 1,
    version: "0.4.0",
    time_zone: "UTC",
    today: "2026-11-15",
    root: 1,
    path: [],
    node_limit: 20000,
    event_limit: 100000,
    truncated: false,
    nodes,
    events: happenings.map(([id, type, more], i) => ({
      id: i + 1,
      node: id,
      type,
      detail: null,
      agent: "a",
      at: new Date(Date.UTC(2026, 10, 15, 0, i)).toISOString(),
      from_parent: null,
      to_parent: null,
      from_status: null,
      to_status: null,
      ...more,
    })),
  });

const at = (l: Layout3d, id: number): Node3d => {
  const n = l.byId.get(id);
  if (!n) throw new Error(`no ${String(id)}`);
  return n;
};
const gap = (a: Vec3, b: Vec3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** Two regions; 5 with its own 6 and 7 starts under 2 and moves to 3 at the last step. */
const moving = replay(
  [
    node(1, null),
    node(2, 1),
    node(3, 1),
    node(4, 2),
    node(5, 3),
    node(6, 5),
    node(7, 5),
    node(8, 3),
  ],
  [
    [4, "created"],
    [5, "created"],
    [6, "created"],
    [7, "created"],
    [8, "created"],
    [5, "moved", { from_parent: 2, to_parent: 3 }],
  ],
);

describe("steady places", () => {
  const steady = steadyLayout(moving, OPEN);
  const step = (k: number): Layout3d => placesAt(steady, storeAt(moving, k, OPEN));

  it("shows what exists at the step, parents first", () => {
    expect(step(0).nodes.map((n) => n.id)).toEqual([1, 2, 3]);
    const last = step(6);
    expect(last.nodes).toHaveLength(8);
    const seen = new Set<number | null>([null]);
    for (const n of last.nodes) {
      expect(seen.has(n.parent)).toBe(true);
      seen.add(n.id);
    }
  });

  it("moves nothing when a step adds a node", () => {
    for (let k = 1; k <= 5; k++) {
      const [before, after] = [step(k - 1), step(k)];
      for (const n of before.nodes) expect(gap(n, at(after, n.id))).toBe(0);
    }
  });

  it("moves only the branch that got a new parent, and keeps it together", () => {
    const [before, after] = [step(5), step(6)];
    for (const id of [1, 2, 3, 4, 8]) expect(gap(at(before, id), at(after, id))).toBe(0);
    for (const id of [5, 6, 7]) expect(gap(at(before, id), at(after, id))).toBeGreaterThan(1);
    expect(at(before, 5).parent).toBe(2);
    expect(at(after, 5).parent).toBe(3);
    expect(gap(at(before, 5), at(before, 6))).toBeCloseTo(gap(at(after, 5), at(after, 6)), 5);
    // It is on its parent's side of the globe both times.
    for (const l of [before, after]) {
      const [own, other] = [at(l, 5).parent ?? 0, at(l, 5).parent === 2 ? 3 : 2];
      expect(gap(at(l, 5), at(l, own))).toBeLessThan(gap(at(l, 5), at(l, other)));
    }
  });

  it("keeps every node as far out as it is deep", () => {
    for (const k of [0, 3, 5, 6])
      for (const n of step(k).nodes)
        expect(Math.hypot(n.x, n.y, n.z)).toBeCloseTo(depthRadius(n.depth) * steady.scale, 5);
  });

  it("gives a branch the size it has by then", () => {
    expect(at(step(0), 2).weight).toBe(1);
    expect(at(step(5), 2).weight).toBe(5);
    expect(at(step(6), 2).weight).toBe(2);
    expect(at(step(5), 2).size).toBeGreaterThan(at(step(0), 2).size);
  });

  it("has no stand-ins among its nodes, and numbers the regions in order", () => {
    expect(steady.layout.nodes.every((n) => n.id > 0)).toBe(true);
    expect([...steady.tops]).toEqual([
      [2, 0],
      [3, 1],
    ]);
  });

  it("leaves out what never shows, but not what something hangs on", () => {
    const r = replay(
      [node(1, null), node(2, 1, "done"), node(3, 1, "done"), node(4, 3), node(5, 1, "done")],
      [
        [4, "created"],
        [5, "created"],
        [5, "status", { from_status: "open", to_status: "done" }],
      ],
    );
    const ids = (show: typeof OPEN): number[] =>
      steadyLayout(r, show)
        .layout.nodes.map((n) => n.id)
        .sort((a, b) => a - b);
    expect(ids(OPEN)).toEqual([1, 3, 4, 5]);
    expect(ids(ALL)).toEqual([1, 2, 3, 4, 5]);
  });

  it("is empty before the root exists", () => {
    const r = replay([node(1, null, "done"), node(2, 1)], [[2, "created"]]);
    expect(placesAt(steadyLayout(r, OPEN), storeAt(r, 0, OPEN)).nodes).toEqual([]);
  });
});

describe("turning", () => {
  const near = (a: Vec3, b: Vec3): void => expect(gap(a, b)).toBeLessThan(1e-9);
  const x = { x: 1, y: 0, z: 0 };
  const y = { x: 0, y: 1, z: 0 };
  const z = { x: 0, y: 0, z: 1 };

  it("takes one direction to the other and turns the rest with it", () => {
    const turn = turnFrom({ x: 3, y: 0, z: 0 }, { x: 0, y: 2, z: 0 });
    near(turn(x), y);
    near(turn(z), z);
    near(turn(y), { x: -1, y: 0, z: 0 });
  });

  it("knows no turn and the turn right across", () => {
    near(turnFrom(x, x)(z), z);
    near(turnFrom(y, { x: 0, y: -1, z: 0 })(y), { x: 0, y: -1, z: 0 });
    near(turnFrom(x, { x: -1, y: 0, z: 0 })(x), { x: -1, y: 0, z: 0 });
  });
});
