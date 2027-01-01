import { describe, expect, it } from "vitest";
import {
  behindCore,
  between,
  fitDistance,
  groupView,
  CLEAR,
  nodeView,
  ORIGIN,
  panned,
  pose,
  projector,
  turned,
  under,
  zoomed,
  type View,
} from "./camera";

const SIZE = { width: 1000, height: 600 };
const PHONE = { width: 390, height: 700 };
const view: View = { pivot: ORIGIN, yaw: 0.4, pitch: 0.3, distance: 30, drop: 0 };

describe("camera", () => {
  it("puts the core in the middle and right and up where they belong", () => {
    const at = projector({ pivot: ORIGIN, yaw: 0, pitch: 0, distance: 20, drop: 0 }, SIZE);
    expect(at({ x: 0, y: 0, z: 0 })).toMatchObject({ x: 500, y: 300, depth: 20 });
    expect(at({ x: 1, y: 0, z: 0 }).x).toBeGreaterThan(500);
    expect(at({ x: 0, y: 1, z: 0 }).y).toBeLessThan(300);
    expect(at({ x: 0, y: 0, z: 25 }).depth).toBeLessThan(0);
  });

  it("fits the whole globe on wide and narrow screens", () => {
    for (const size of [SIZE, PHONE]) {
      const at = projector({ ...view, distance: fitDistance(11, size) }, size);
      const { right, up } = pose(view);
      for (const axis of [right, up])
        for (const k of [-11, 11]) {
          const s = at({ x: axis.x * k, y: axis.y * k, z: axis.z * k });
          expect(s.x).toBeGreaterThan(0);
          expect(s.x).toBeLessThan(size.width);
          expect(s.y).toBeGreaterThan(0);
          expect(s.y).toBeLessThan(size.height);
        }
    }
  });

  it("brings a node to the middle, or above a phone's details sheet", () => {
    const p = { x: 4, y: -5, z: -6 };
    const s = projector(nodeView(view, p, 7, 0), SIZE)(p);
    expect(s.x).toBeCloseTo(500, 3);
    expect(s.y).toBeCloseTo(300, 3);
    const lifted = projector(nodeView(view, p, 7, 0.3), PHONE)(p);
    expect(lifted.y).toBeLessThan(PHONE.height * 0.3);
    expect(lifted.y).toBeGreaterThan(0);
  });

  it("does not back away to reach a node", () => {
    const p = { x: 8, y: 0, z: 0 };
    const close: View = { ...view, pivot: p, distance: 4 };
    expect(nodeView(close, p, 7, 0).distance).toBeCloseTo(4, 6);
    expect(nodeView(close, p, 7, 0).pivot).toEqual(p);
  });

  it("frames a group inside the free part of the picture", () => {
    const points = [
      { x: 8, y: 2, z: 1 },
      { x: -3, y: 7, z: 5 },
      { x: 2, y: -6, z: 6 },
    ];
    for (const [size, room] of [
      [SIZE, 1],
      [PHONE, 0.38],
    ] as const) {
      const at = projector(groupView(points, view, size, room), size);
      for (const p of points) {
        const s = at(p);
        expect(s.depth).toBeGreaterThan(0);
        expect(s.x).toBeGreaterThan(0);
        expect(s.x).toBeLessThan(size.width);
        expect(s.y).toBeGreaterThan(0);
        expect(s.y).toBeLessThan(size.height * (room === 1 ? 1 : 0.5));
      }
    }
  });

  it("zooms towards a place, which stays put on the picture", () => {
    const spot = under(view, SIZE, 700, 200, 20, 11);
    const before = projector(view, SIZE)(spot);
    expect(before.x).toBeCloseTo(700, 6);
    expect(before.y).toBeCloseTo(200, 6);
    const near = zoomed(view, 5, 50, spot);
    const after = projector(near, SIZE)(spot);
    expect(after.x).toBeCloseTo(700, 6);
    expect(after.y).toBeCloseTo(200, 6);
    expect(after.depth).toBeCloseTo(4, 6);
    // All the way in it circles that place, and all the way out it is home again.
    const { pivot } = zoomed(near, 1000, 50, spot);
    expect(Math.hypot(pivot.x - spot.x, pivot.y - spot.y, pivot.z - spot.z)).toBeLessThan(0.75);
    expect(zoomed(near, 0.0001, 50).pivot).toEqual(ORIGIN);
  });

  it("finds the globe's near side under an empty spot", () => {
    const p = under(view, SIZE, 520, 310, null, 9);
    expect(Math.hypot(p.x, p.y, p.z)).toBeCloseTo(9, 6);
    expect(projector(view, SIZE)(p).depth).toBeLessThan(25);
  });

  it("pans with the pointer, within reach of the core", () => {
    const moved = panned(view, 40, -25, SIZE, 12);
    const s = projector(moved, SIZE)(ORIGIN);
    expect(s.x).toBeCloseTo(540, 3);
    expect(s.y).toBeCloseTo(275, 3);
    const { pivot } = panned(view, 9999, 0, SIZE, 12);
    expect(Math.hypot(pivot.x, pivot.y, pivot.z)).toBeCloseTo(12, 6);
  });

  it("zooms within limits and never turns over the top", () => {
    expect(zoomed(view, 1.4, 50).distance).toBeLessThan(30);
    expect(zoomed(view, 1000, 50).distance).toBeCloseTo(CLEAR, 1);
    expect(zoomed(view, 0.001, 50).distance).toBe(50);
    expect(turned(view, 0, 9).pitch).toBeLessThan(Math.PI / 2);
  });

  it("turns the short way round", () => {
    const half = between({ ...view, yaw: 3 }, { ...view, yaw: -3 }, 0.5);
    expect(Math.abs(half.yaw)).toBeCloseTo(Math.PI, 1);
    expect(between(view, { ...view, yaw: 9 }, 1).yaw).toBe(9);
  });

  it("knows what the core hides", () => {
    const eye = { x: 0, y: 0, z: 20 };
    expect(behindCore(eye, { x: 0.2, y: 0, z: -8 }, 1)).toBe(true);
    expect(behindCore(eye, { x: 0.2, y: 0, z: 8 }, 1)).toBe(false);
    expect(behindCore(eye, { x: 6, y: 0, z: -8 }, 1)).toBe(false);
  });
});
