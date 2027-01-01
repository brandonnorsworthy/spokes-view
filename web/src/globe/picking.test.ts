import { describe, expect, it } from "vitest";
import { pick, placeLabels, type LabelWish } from "./picking";

describe("pick", () => {
  const nodes = [
    { id: 1, x: 100, y: 100, depth: 20, r: 40 },
    { id: 2, x: 110, y: 100, depth: 10, r: 6 },
    { id: 3, x: 200, y: 100, depth: 10, r: 3 },
  ];
  it("takes the nearest ball under the pointer", () => {
    expect(pick(nodes, 110, 100, 5)).toBe(2);
    expect(pick(nodes, 80, 100, 5)).toBe(1);
  });
  it("forgives a near miss, and only that", () => {
    expect(pick(nodes, 206, 100, 5)).toBe(3);
    expect(pick(nodes, 220, 100, 5)).toBeNull();
  });
});

describe("placeLabels", () => {
  const wish = (id: number, x: number, rank: number, always = false): LabelWish => ({
    id,
    x,
    y: 0,
    width: 50,
    height: 20,
    rank,
    always,
  });
  it("keeps the best ranked of two that overlap", () => {
    expect(
      placeLabels([wish(1, 0, 5), wish(2, 20, 1), wish(3, 200, 9)], 9).map((w) => w.id),
    ).toEqual([2, 3]);
  });
  it("stops at the limit but always shows what it must", () => {
    const all = [wish(1, 0, 1), wish(2, 100, 2), wish(3, 110, 3, true)];
    expect(placeLabels(all, 1).map((w) => w.id)).toEqual([1, 3]);
  });
  it("moves a name to another place when its own is taken", () => {
    const moving = {
      ...wish(2, 20, 5),
      spots: [
        { x: 30, y: 0 },
        { x: 20, y: 40 },
      ],
    };
    expect(placeLabels([wish(1, 0, 1), moving], 9)).toMatchObject([{ id: 1 }, { x: 20, y: 40 }]);
    expect(placeLabels([wish(1, 0, 1), wish(2, 20, 5)], 9)).toHaveLength(1);
  });
  it("keeps names of the far side off the core", () => {
    const core = { x: 0, y: 0, width: 80, height: 80 };
    const far = { ...wish(1, 10, 1), far: true, spots: [{ x: 10, y: 70 }] };
    expect(placeLabels([far], 9, core)).toMatchObject([{ x: 10, y: 70 }]);
    expect(placeLabels([{ ...far, spots: [] }], 9, core)).toEqual([]);
    // One in front of it prefers a clear place too, but may lie on it.
    expect(placeLabels([{ ...far, far: false }], 9, core)).toMatchObject([{ x: 10, y: 70 }]);
    expect(placeLabels([{ ...far, far: false, spots: [] }], 9, core)).toHaveLength(1);
  });
});
