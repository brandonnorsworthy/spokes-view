import { describe, expect, it } from "vitest";
import { around, floorShadow, type Ball } from "./surroundings";

const ball = (x: number, y: number, z: number, size = 0.5): Ball => ({ x, y, z, size });
const up = { x: 0, y: 1, z: 0 };

describe("a ball's surroundings", () => {
  const balls = [ball(0, 0, 0), ball(0, 2, 0), ball(5, 0, 0), ball(1.2, 0, 0), ball(0, 1, 0, 0)];
  it("puts the nearest first and leaves out what is not there", () => {
    const { near } = around(balls, 0, up, 3, 3);
    expect(near).toEqual([3, 1, 2]);
  });
  it("finds what stands between it and the lamp", () => {
    expect(around(balls, 0, up, 3, 3).shade).toContain(1);
    expect(around(balls, 1, up, 3, 3).shade).not.toContain(0);
  });
  it("keeps to the number asked for", () => {
    expect(around(balls, 0, up, 1, 1).near).toEqual([3]);
  });
  it("darkens the floor under a ball only", () => {
    const n = 32;
    const floor = floorShadow([ball(0, 0, 0, 1)], -2, 10, up, n);
    const at = (x: number, z: number): number => floor[(z * n + x) * 4] ?? 0;
    expect(at(16, 16)).toBeLessThan(200);
    expect(at(1, 1)).toBe(255);
  });
});
