import { describe, expect, it } from "vitest";
import { bake } from "./bake";
import { heap, shapeKey, type Seed } from "./heap";
import { billows, MOST } from "./noise";

const seed = (id: number, x: number, more: Partial<Seed> = {}): Seed => ({
  id,
  parent: 0,
  x,
  y: 0,
  z: 0,
  rank: "leaf",
  weight: 1,
  glow: 0.14,
  faded: false,
  rgb: [0.2, 0.4, 0.8],
  ...more,
});
const tree = [seed(1, 0, { rank: "root", weight: 3 }), seed(2, 4), seed(3, -5)];

describe("the cloud", () => {
  it("is another one when anything it is made of changes", () => {
    const key = shapeKey(tree);
    expect(shapeKey(tree.map((n) => ({ ...n })))).toBe(key);
    for (const more of [{ x: 4.1 }, { glow: 0.9 }, { faded: true }, { rgb: [0.9, 0.4, 0.8] }])
      expect(shapeKey([tree[0] as Seed, seed(2, 4, more), tree[2] as Seed])).not.toBe(key);
    expect(shapeKey(tree.slice(0, 2))).not.toBe(key);
  });
  it("fits every node in its box and has no thread from the core to itself", () => {
    const { half, wisps, puffs } = heap(tree);
    expect(half).toBeGreaterThan(5);
    expect(wisps).toHaveLength(2);
    expect(puffs.length).toBeGreaterThan(tree.length);
  });
  it("dims what a filter fades back", () => {
    const light = (n: Seed[]): number => heap(n).lamps.reduce((sum, l) => sum + (l.rgb[2] ?? 0), 0);
    expect(light(tree.map((n) => ({ ...n, faded: true })))).toBeLessThan(light(tree) * 0.3);
  });
  it("has vapour at a node and none far from all, with shade beneath", () => {
    const n = 32;
    const { half, puffs, wisps, lamps } = heap(tree);
    const made = bake(n, 16, half, puffs, wisps, lamps, { x: 0, y: 1, z: 0 });
    const at = (x: number, y: number, z: number, c: number): number => {
      const v = [x, y, z].map((p) => Math.round(((p + half) / (2 * half)) * n - 0.5));
      return made.shape[(((v[2] ?? 0) * n + (v[1] ?? 0)) * n + (v[0] ?? 0)) * 4 + c] ?? 0;
    };
    expect(at(0, 0, 0, 0)).toBeGreaterThan(60);
    expect(at(0, 0, 6, 0)).toBe(0);
    expect(at(0, -3, 0, 1)).toBeLessThan(at(0, 3, 0, 1));
    expect(made.glow.some((v) => v > 0)).toBe(true);
  });
  it("has no billow higher than the walk counts on when it leaves one out", () => {
    const high = { big: 0, small: 0 };
    billows(64).forEach((v, i) => {
      if (i % 4 === 0) high.big = Math.max(high.big, v / 255);
      if (i % 4 === 1) high.small = Math.max(high.small, v / 255);
    });
    expect(high.big).toBeLessThanOrEqual(MOST.big);
    expect(high.small).toBeLessThanOrEqual(MOST.small);
  });
});
