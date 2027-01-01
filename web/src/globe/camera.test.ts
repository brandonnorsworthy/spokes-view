import { describe, expect, it } from "vitest";
import {
  behindCore,
  between,
  fitDistance,
  groupView,
  MIN_DISTANCE,
  nodeView,
  pose,
  projector,
  turned,
  zoomed,
  type View,
} from "./camera";

const SIZE = { width: 1000, height: 600 };
const PHONE = { width: 390, height: 700 };
const view: View = { yaw: 0.4, pitch: 0.3, distance: 30, drop: 0 };

describe("camera", () => {
  it("puts the core in the middle and right and up where they belong", () => {
    const at = projector({ yaw: 0, pitch: 0, distance: 20, drop: 0 }, SIZE);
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
    const close = { ...view, distance: 9 };
    expect(nodeView(close, { x: 8, y: 0, z: 0 }, 7, 0).distance).toBe(9);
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

  it("zooms within limits and never turns over the top", () => {
    expect(zoomed(view, 1.4, 50).distance).toBeLessThan(30);
    expect(zoomed(view, 1000, 50).distance).toBe(MIN_DISTANCE);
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
