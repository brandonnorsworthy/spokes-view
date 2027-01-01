import { describe, expect, it } from "vitest";
import {
  CORE_SIZE,
  GAP,
  layoutGlobe,
  MAX_SHARE,
  regionShares,
  type Layout3d,
  type Node3d,
} from "./layout3d";

type Tree = Map<number, number[]>;

const lay = (t: Tree, root = 1): Layout3d => layoutGlobe(root, (id) => t.get(id) ?? []);
const away = (p: Node3d): number => Math.hypot(p.x, p.y, p.z);
const apart = (a: Node3d, b: Node3d): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** A repeatable lopsided tree: one area holds most of the nodes, like the real one. */
function lopsided(n: number, areas = 6): Tree {
  const t: Tree = new Map([[1, []]]);
  const depth = new Map([[1, 0]]);
  const big: number[] = [];
  let seed = 7;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const add = (parent: number): number => {
    const id = depth.size + 1;
    t.set(id, []);
    t.get(parent)?.push(id);
    depth.set(id, (depth.get(parent) ?? 0) + 1);
    return id;
  };
  const tops = Array.from({ length: areas }, () => add(1));
  big.push(tops[0] as number);
  while (depth.size < n) {
    const inBig = random() < 0.88;
    const pool = inBig ? big : tops;
    // Squaring prefers early nodes, which makes a few very large branches.
    const parent = pool[Math.floor(random() ** 2 * pool.length)] as number;
    if ((depth.get(parent) ?? 0) >= 10) continue;
    const id = add(parent);
    if (inBig) big.push(id);
  }
  return t;
}

/** The closest two nodes come, beyond touching. */
function tightest(l: Layout3d): number {
  let min = Infinity;
  for (let i = 1; i < l.nodes.length; i++)
    for (let j = i + 1; j < l.nodes.length; j++) {
      const a = l.nodes[i] as Node3d;
      const b = l.nodes[j] as Node3d;
      min = Math.min(min, apart(a, b) - a.size - b.size);
    }
  return min;
}

/** How near the straight line from a node to its parent comes to the core. */
function passes(l: Layout3d, p: Node3d): number {
  const q = l.byId.get(p.parent ?? 0) as Node3d;
  const d = { x: p.x - q.x, y: p.y - q.y, z: p.z - q.z };
  const t = -(q.x * d.x + q.y * d.y + q.z * d.z) / (d.x ** 2 + d.y ** 2 + d.z ** 2);
  const k = Math.min(1, Math.max(0, t));
  return Math.hypot(q.x + d.x * k, q.y + d.y * k, q.z + d.z * k);
}

describe("layoutGlobe", () => {
  it("keeps the straight lines between nodes clear of the core", () => {
    for (const n of [60, 900, 3000]) {
      const l = lay(lopsided(n));
      const near = l.nodes.filter((p) => p.depth > 1).map((p) => passes(l, p));
      expect(Math.min(...near)).toBeGreaterThan(CORE_SIZE * 2);
    }
  });

  it("puts the root at the core and deeper nodes further out", () => {
    const l = lay(lopsided(400));
    const byDepth = new Map<number, number>();
    for (const p of l.nodes) {
      expect(away(p)).toBeCloseTo(byDepth.get(p.depth) ?? away(p), 6);
      byDepth.set(p.depth, away(p));
    }
    expect(byDepth.get(0)).toBe(0);
    const rings = [...byDepth].sort((a, b) => a[0] - b[0]).map(([, r]) => r);
    expect(rings).toEqual([...rings].sort((a, b) => a - b));
    expect(new Set(rings).size).toBe(rings.length);
  });

  it("gives the same places every time, whatever order siblings come in", () => {
    const t = lopsided(500);
    const turned: Tree = new Map([...t].map(([id, kids]) => [id, [...kids].reverse()]));
    const [a, b, c] = [lay(t), lay(t), lay(turned)];
    expect(b.nodes).toEqual(a.nodes);
    for (const p of c.nodes) expect(apart(p, a.byId.get(p.id) as Node3d)).toBeLessThan(0.6);
  });

  it("keeps every node clear of the others", () => {
    expect(tightest(lay(lopsided(900)))).toBeGreaterThan(GAP * 0.4);
  });

  it("lets no area take over the globe", () => {
    const shares = regionShares([880, 30, 25, 20, 10, 5]);
    expect(Math.max(...shares)).toBeLessThanOrEqual(MAX_SHARE);
    expect(Math.min(...shares)).toBeGreaterThan(0.02);
    // The other areas' own branches stay out of the big area's middle.
    const l = lay(lopsided(900));
    const [big, ...rest] = l.nodes.filter((p) => p.depth === 1).sort((a, b) => b.weight - a.weight);
    for (const p of rest) {
      const cos =
        (p.x * (big as Node3d).x + p.y * (big as Node3d).y + p.z * (big as Node3d).z) /
        (away(p) * away(big as Node3d));
      expect(Math.acos(cos)).toBeGreaterThan(1);
    }
  });

  it("barely moves when one leaf is added or removed", () => {
    const t = lopsided(900);
    const before = lay(t);
    for (const parent of [1, 2, 3, 40, 60]) {
      const more: Tree = new Map(t);
      more.set(parent, [...(t.get(parent) ?? []), 9001]);
      const after = lay(more);
      const moves = before.nodes
        .map((p) => apart(p, after.byId.get(p.id) as Node3d))
        .sort((a, b) => a - b);
      expect(moves[Math.floor(moves.length / 2)]).toBeLessThan(0.05);
      expect(moves[Math.floor(moves.length * 0.95)]).toBeLessThan(0.2);
    }
  });

  it("handles the odd shapes", () => {
    const chain: Tree = new Map(Array.from({ length: 11 }, (_, i) => [i + 1, [i + 2]]));
    const flat: Tree = new Map([[1, Array.from({ length: 200 }, (_, i) => i + 2)]]);
    const single: Tree = new Map([
      [1, [2]],
      [2, Array.from({ length: 50 }, (_, i) => i + 3)],
    ]);
    const shapes: [Tree, number][] = [
      [new Map<number, number[]>(), 1],
      [chain, 12],
      [flat, 201],
      [single, 52],
    ];
    for (const [t, count] of shapes) {
      const l = lay(t);
      expect(l.nodes).toHaveLength(count);
      for (const p of l.nodes) expect(Number.isFinite(p.x + p.y + p.z + p.size)).toBe(true);
      if (count > 2) expect(tightest(l)).toBeGreaterThan(0);
    }
  });

  it("starts from any node, so an isolated branch is its own globe", () => {
    const t = lopsided(300);
    const l = lay(t, 2);
    expect(away(l.nodes[0] as Node3d)).toBe(0);
    expect(l.byId.has(1)).toBe(false);
    expect(l.nodes.length).toBe(lay(t).byId.get(2)?.weight);
  });

  it("is quick enough to redo on a refresh at 3,000 nodes", () => {
    const t = lopsided(3000);
    lay(t);
    const times = [0, 1, 2, 3, 4].map(() => {
      const t0 = performance.now();
      lay(t);
      return performance.now() - t0;
    });
    const best = Math.min(...times);
    // Generous: a busy test machine is slower than a browser.
    expect(best).toBeLessThan(100);
    expect(tightest(lay(t))).toBeGreaterThan(0);
  });
});
