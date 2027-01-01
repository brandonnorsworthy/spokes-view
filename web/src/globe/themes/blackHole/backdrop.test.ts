import { describe, expect, it } from "vitest";
import { nebula, starField } from "./backdrop";

describe("the backdrop", () => {
  const picture = nebula(
    24,
    [0.001, 0.001, 0.002],
    [{ out: { x: 1, y: 0, z: 0 }, tint: [1, 0, 0] }],
  );
  const red = (column: number): number => {
    let sum = 0;
    for (let row = 6; row < 18; row++) sum += picture[(row * 48 + column) * 4] ?? 0;
    return sum / 12;
  };

  it("glows on a region's own side and stays dark enough to read names on", () => {
    expect(red(24)).toBeGreaterThan(4 * red(0));
    expect(Math.max(...picture.filter((_, i) => i % 4 !== 3))).toBeLessThan(0.25);
    expect(picture.every(Number.isFinite)).toBe(true);
  });

  it("meets itself where it wraps round", () => {
    expect(Math.abs(red(0) - red(47))).toBeLessThan(0.01);
  });

  it("keeps stars outside the globe", () => {
    const stars = starField(50);
    for (let i = 0; i < 50; i++) {
      const away = Math.hypot(stars[i * 4] ?? 0, stars[i * 4 + 1] ?? 0, stars[i * 4 + 2] ?? 0);
      expect(away).toBeGreaterThan(i % 5 === 0 ? 5 : 50);
    }
  });
});
