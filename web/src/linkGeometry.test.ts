import { describe, expect, it } from "vitest";
import {
  anchorOf,
  drawnLinks,
  linkMiddle,
  linkPath,
  placeNames,
  selectedLinks,
} from "./linkGeometry";
import { layoutRadial } from "./layout";
import type { NodeLink, ViewNode } from "./types";

// 1 -> (2 -> 4, 3 -> 5); 9 lies in 3's closed part, below 8.
const kids: Record<number, number[]> = { 1: [2, 3], 2: [4], 3: [5] };
const layout = layoutRadial(1, (id) => kids[id] ?? []);
const link = (id: number, direction: NodeLink["direction"], path: number[] = []): NodeLink => ({
  id,
  title: `Node ${String(id)}`,
  status: "open",
  type: direction === "related" ? "related" : "blocks",
  direction,
  path,
});
const node = (id: number, links: NodeLink[]): ViewNode => ({ id, links }) as unknown as ViewNode;

describe("anchorOf", () => {
  it("is the node when drawn, else the closest drawn branch above it, else nothing", () => {
    expect(anchorOf(link(5, "related", [1, 3]), layout)?.id).toBe(5);
    expect(anchorOf(link(9, "related", [1, 3, 8]), layout)?.id).toBe(3);
    expect(anchorOf(link(9, "related", [70]), layout)).toBeNull();
  });
});

describe("drawnLinks", () => {
  it("draws each link once, a block from its blocker, and skips undrawn ends", () => {
    const nodes = new Map([
      [4, node(4, [link(5, "related"), link(2, "blocked_by"), link(9, "related", [1, 3])])],
      [5, node(5, [link(4, "related")])],
      [2, node(2, [link(4, "blocks")])],
    ]);
    const got = drawnLinks(layout, (id) => nodes.get(id)).map((l) => [l.kind, l.from.id, l.to.id]);
    expect(got).toHaveLength(2);
    expect(got).toContainEqual(["related", 4, 5]);
    expect(got).toContainEqual(["blocks", 2, 4]);
  });
});

describe("selectedLinks", () => {
  it("points a block at what waits and names a node inside a closed branch", () => {
    const got = selectedLinks(node(4, [link(5, "blocked_by"), link(9, "related", [1, 3])]), layout);
    expect(got.map((l) => [l.from.id, l.to.id, l.far.id, l.name])).toEqual([
      [5, 4, 5, "SPOKE-5 Node 5"],
      [4, 3, 3, "SPOKE-9 Node 9"],
    ]);
  });
  it("shares one line for several links into the same closed branch", () => {
    const links = [link(9, "related", [1, 3]), link(10, "related", [1, 3])];
    const got = selectedLinks(node(4, links), layout);
    expect(got.map((l) => l.name)).toEqual(["2 linked items inside"]);
  });
  it("draws nothing for a link inside the node's own closed branch, or an undrawn node", () => {
    expect(selectedLinks(node(3, [link(9, "related", [1, 3])]), layout)).toEqual([]);
    expect(selectedLinks(node(77, [link(5, "related")]), layout)).toEqual([]);
    expect(selectedLinks(undefined, layout)).toEqual([]);
  });
});

describe("link geometry", () => {
  it("runs end to end, with its middle on the curve", () => {
    const [a, b] = [layout.byId.get(4), layout.byId.get(5)];
    if (!a || !b) throw new Error("not drawn");
    expect(linkPath(a, b)).toMatch(/^M\S+ \S+Q\S+ \S+ \S+ \S+$/);
    const m = linkMiddle(a, b);
    expect(Number.isFinite(m.x + m.y + m.deg)).toBe(true);
  });
});

describe("placeNames", () => {
  it("keeps names apart where lines end at one place, at any turn", () => {
    const links = [
      link(9, "related", [1, 3]),
      link(3, "related", [1]),
      link(8, "blocked_by", [1, 3]),
    ];
    for (const turn of [0, 70]) {
      const tags = placeNames(selectedLinks(node(4, links), layout), 0.5, turn);
      expect(tags).toHaveLength(3);
      const ys = tags.map((t) => t.y).sort((a, b) => a - b);
      expect((ys[1] ?? 0) - (ys[0] ?? 0)).toBeGreaterThanOrEqual(24);
      expect((ys[2] ?? 0) - (ys[1] ?? 0)).toBeGreaterThanOrEqual(24);
    }
  });
  it("says when the linked node is finished", () => {
    const done = { ...link(5, "related"), status: "done" as const };
    expect(selectedLinks(node(4, [done]), layout)[0]?.name).toBe("SPOKE-5 Node 5 (done)");
  });
});
