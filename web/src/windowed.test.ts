import { describe, expect, it } from "vitest";
import {
  indexAtOffset,
  prefixOffsets,
  shouldWindow,
  WINDOW_THRESHOLD,
  windowItems,
  windowRange,
} from "./windowed";

const even = (n: number, h = 10) => prefixOffsets(n, () => h);

describe("prefixOffsets", () => {
  it("sums variable heights", () => {
    const o = prefixOffsets(4, (i) => [10, 20, 5, 15][i] ?? 0);
    expect(o).toEqual([0, 10, 30, 35, 50]);
  });
  it("is just a zero for an empty list", () => {
    expect(prefixOffsets(0, () => 10)).toEqual([0]);
  });
});

describe("indexAtOffset", () => {
  const o = prefixOffsets(4, (i) => [10, 20, 5, 15][i] ?? 0);
  it("finds the row covering a position", () => {
    expect(indexAtOffset(o, 0)).toBe(0);
    expect(indexAtOffset(o, 9.9)).toBe(0);
    expect(indexAtOffset(o, 10)).toBe(1);
    expect(indexAtOffset(o, 34)).toBe(2);
    expect(indexAtOffset(o, 35)).toBe(3);
  });
  it("clamps outside the list", () => {
    expect(indexAtOffset(o, -50)).toBe(0);
    expect(indexAtOffset(o, 9999)).toBe(3);
  });
});

describe("windowRange", () => {
  it("widens the visible band by the overscan and clamps", () => {
    const o = even(100);
    expect(windowRange(o, 300, 400, 0)).toEqual({ start: 30, end: 41 });
    expect(windowRange(o, 300, 400, 50)).toEqual({ start: 25, end: 46 });
    expect(windowRange(o, -500, 100, 20)).toEqual({ start: 0, end: 13 });
    expect(windowRange(o, 900, 5000, 100)).toEqual({ start: 80, end: 100 });
  });
  it("keeps one row when scrolled far past the list", () => {
    const r = windowRange(even(10), 5000, 6000, 0);
    expect(r.end - r.start).toBe(1);
  });
  it("is empty for no rows", () => {
    expect(windowRange(even(0), 0, 100, 10)).toEqual({ start: 0, end: 0 });
  });
});

describe("windowItems", () => {
  const rows = (items: ReturnType<typeof windowItems>) =>
    items.map((i) => (i.kind === "row" ? i.index : `s${String(i.height)}`));
  it("pads both ends so the height is the whole list", () => {
    const items = windowItems(even(100), { start: 20, end: 25 }, []);
    expect(rows(items)).toEqual(["s200", 20, 21, 22, 23, 24, "s750"]);
  });
  it("omits a spacer that would be empty", () => {
    expect(rows(windowItems(even(5), { start: 0, end: 5 }, []))).toEqual([0, 1, 2, 3, 4]);
  });
  it("keeps a pinned row below the window with gaps either side", () => {
    expect(rows(windowItems(even(100), { start: 0, end: 3 }, [50]))).toEqual([
      0,
      1,
      2,
      "s470",
      50,
      "s490",
    ]);
  });
  it("keeps a pinned row above the window", () => {
    expect(rows(windowItems(even(100), { start: 90, end: 100 }, [4]))).toEqual([
      "s40",
      4,
      "s850",
      ...[90, 91, 92, 93, 94, 95, 96, 97, 98, 99],
    ]);
  });
  it("ignores pinned rows already inside, duplicates and out of range", () => {
    const items = windowItems(even(100), { start: 10, end: 20 }, [12, 12, -1, 100]);
    expect(items.filter((i) => i.kind === "row")).toHaveLength(10);
  });
  it("totals the full height whatever is pinned", () => {
    const o = prefixOffsets(100, (i) => 10 + (i % 7));
    const items = windowItems(o, { start: 30, end: 40 }, [3, 70, 99]);
    const sum = items.reduce(
      (t, i) => t + (i.kind === "spacer" ? i.height : 10 + (i.index % 7)),
      0,
    );
    expect(sum).toBeCloseTo(o.at(-1) ?? 0);
  });
});

describe("shouldWindow", () => {
  it("renders short lists whole", () => {
    expect(shouldWindow(WINDOW_THRESHOLD - 1)).toBe(false);
    expect(shouldWindow(WINDOW_THRESHOLD)).toBe(true);
    expect(shouldWindow(5, 3)).toBe(true);
  });
});
