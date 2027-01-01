import { describe, expect, it } from "vitest";
import type { ViewNode } from "../types";
import { bandsOf } from "./badges";
import { detailOf } from "./details";

const node = (over: Partial<ViewNode>): ViewNode =>
  ({
    id: 5,
    status: "open",
    priority: null,
    effective_priority: null,
    due: null,
    stalled: false,
    waiting_on: null,
    is_next: false,
    ...over,
  }) as ViewNode;
const plain = { closed: false, busy: false, core: false, today: "2026-11-15" };

describe("details", () => {
  it("has nothing for a plain to-do", () => {
    expect(detailOf(node({}), plain)).toBeNull();
  });

  it("tells a node's own priority from an inherited one", () => {
    expect(detailOf(node({ priority: 1, effective_priority: 1 }), plain)).toMatchObject({
      priority: 1,
      own: true,
    });
    expect(detailOf(node({ effective_priority: 3 }), plain)).toMatchObject({
      priority: 3,
      own: false,
    });
  });

  it("leaves priority off the core, like the 2D map", () => {
    const d = detailOf(node({ priority: 1, effective_priority: 1 }), { ...plain, core: true });
    expect(d).toBeNull();
  });

  it("marks what needs the user, what is next, folded up or loading", () => {
    expect(detailOf(node({ stalled: true }), plain)?.alert).toBe(true);
    expect(detailOf(node({ waiting_on: "?" }), plain)?.alert).toBe(true);
    expect(detailOf(node({ due: "2026-11-01" }), plain)?.alert).toBe(true);
    expect(detailOf(node({ is_next: true }), plain)?.next).toBe(true);
    expect(detailOf(node({}), { ...plain, closed: true })?.closed).toBe(true);
    expect(detailOf(node({}), { ...plain, busy: true })?.busy).toBe(true);
  });
});

describe("rings", () => {
  const colours = {
    glows: {},
    priority: ["p1", "p2", "p3", "p4"],
    next: "next",
    alert: "alert",
    muted: "muted",
    busy: "busy",
    background: "ground",
  };
  const none = {
    priority: null,
    own: false,
    next: false,
    closed: false,
    busy: false,
    alert: false,
  };

  it("go outward in one order, evenly", () => {
    const all = { ...none, priority: 2, own: true, next: true, closed: true, busy: true };
    const bands = bandsOf(all, colours);
    expect(bands.map((b) => b.colour)).toEqual(["next", "p2", "muted", "busy"]);
    expect(bands.map((b) => b.away)).toEqual([2.5, 6, 9.5, 13]);
    expect(bandsOf({ ...none, closed: true }, colours)[0]?.away).toBe(2.5);
  });

  it("are whole for an own priority, and dashed and fainter for an inherited one", () => {
    const [own] = bandsOf({ ...none, priority: 1, own: true }, colours);
    const [inherited] = bandsOf({ ...none, priority: 1 }, colours);
    expect(own).toMatchObject({ dash: null, strength: 1, shy: false });
    expect(inherited).toMatchObject({ dash: [3, 3], strength: 0.6, shy: true });
  });

  it("are not there for what only has a dot", () => {
    expect(bandsOf({ ...none, alert: true }, colours)).toEqual([]);
  });
});
