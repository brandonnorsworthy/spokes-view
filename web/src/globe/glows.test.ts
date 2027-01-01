import { describe, expect, it } from "vitest";
import type { Glow } from "../glow";
import { GLOW_MS, Glows } from "./glows";

const glow = (step: number, id = step, change = "added"): Glow => ({ id, change, step });
const ids = (g: Glows, now: number, motion = true): number[] => g.at(now, motion).map((l) => l.id);

describe("glows", () => {
  it("fades a change out, and keeps the newest step marked", () => {
    const g = new Glows();
    g.set([glow(1)], 0);
    const [start, half, end] = [0, GLOW_MS / 2, GLOW_MS].map((t) => g.at(t, true)[0]);
    expect(start?.light).toBe(1);
    expect(half?.light).toBeCloseTo(0.9);
    expect(end?.light).toBe(0);
    expect(end?.newest).toBe(true);
    expect(g.fading(GLOW_MS - 1)).toBe(true);
    expect(g.fading(GLOW_MS)).toBe(false);
  });

  it("lets an older step fade on beside a newer one, also when it is no longer told", () => {
    const g = new Glows();
    g.set([glow(1)], 0);
    g.set([glow(2)], 1000);
    const [old, latest] = g.at(1000, true);
    expect([old?.id, latest?.id]).toEqual([1, 2]);
    expect(old?.newest).toBe(false);
    expect(old?.light).toBeLessThan(latest?.light ?? 0);
    expect(ids(g, GLOW_MS)).toEqual([2]);
  });

  it("does not start a change anew when it is told again", () => {
    const g = new Glows();
    g.set([glow(1)], 0);
    g.set([glow(1), glow(2)], 1000);
    expect(g.at(1300, true)[0]?.light).toBeCloseTo(0.9);
  });

  it("drops steps that were taken back, and everything at the start", () => {
    const g = new Glows();
    g.set([glow(1), glow(2), glow(3)], 0);
    g.set([glow(2)], 10);
    expect(ids(g, 20)).toEqual([1, 2]);
    g.set([], 30);
    expect(ids(g, 30)).toEqual([]);
  });

  it("does not light steps that were jumped over", () => {
    const g = new Glows();
    g.set([glow(40)], 0);
    g.set([glow(38), glow(39), glow(40), glow(41)], 100);
    expect(ids(g, 100)).toEqual([40, 41]);
  });

  it("lights at most twelve steps at once", () => {
    const g = new Glows();
    for (let s = 1; s <= 30; s++) g.set([glow(s)], s * 75);
    expect(ids(g, 30 * 75)).toEqual([19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30]);
  });

  it("without motion marks just the newest step, and is done at once", () => {
    const g = new Glows();
    g.set([glow(1)], 0);
    g.set([glow(2)], 10);
    const lit = g.at(10, false);
    expect(lit.map((l) => [l.id, l.light, l.halo, l.newest])).toEqual([[2, 0, 0, true]]);
  });

  it("names what changed when that is little and not in a rush", () => {
    const g = new Glows();
    g.set([glow(1, 7)], 0);
    expect(g.named).toEqual([7]);
    g.set([glow(2, 8)], 75);
    expect(g.named).toEqual([]);
    g.set([glow(3, 1), glow(3, 2), glow(3, 3)], 2000);
    expect(g.named).toEqual([]);
  });
});
