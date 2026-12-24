import { describe, expect, it } from "vitest";
import {
  boardHref,
  boardUrl,
  loadBoardLayout,
  moreDot,
  moreHasNoPages,
  moreOn,
  moreRows,
  PHONE_TABS,
  saveBoardLayout,
  type KeyValueStore,
} from "./phoneNav";

function stub(
  initial: Record<string, string> = {},
): KeyValueStore & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (k: string) => data[k] ?? null,
    setItem: (k: string, v: string) => {
      data[k] = v;
    },
  };
}

describe("board layout memory", () => {
  it("defaults to the backlog", () => {
    expect(loadBoardLayout(stub())).toBe("backlog");
    expect(loadBoardLayout(null)).toBe("backlog");
  });

  it("remembers the last layout under its key", () => {
    const s = stub();
    saveBoardLayout("kanban", s);
    expect(s.data["spokes-view.board-layout"]).toBe("kanban");
    expect(loadBoardLayout(s)).toBe("kanban");
    saveBoardLayout("backlog", s);
    expect(loadBoardLayout(s)).toBe("backlog");
  });

  it("ignores junk and broken storage", () => {
    expect(loadBoardLayout(stub({ "spokes-view.board-layout": "grid" }))).toBe("backlog");
    const broken: KeyValueStore = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    expect(loadBoardLayout(broken)).toBe("backlog");
    expect(() => {
      saveBoardLayout("kanban", broken);
    }).not.toThrow();
  });

  it("points the Board tab at the remembered layout", () => {
    const links = { backlog: "/b", kanban: "/k" };
    expect(boardHref(links, "backlog")).toBe("/b");
    expect(boardHref(links, "kanban")).toBe("/k");
    expect(boardHref({ backlog: "/b", kanban: null }, "kanban")).toBe("/b");
  });
});

describe("phone tabs", () => {
  it("are always Tree, Board, Search, Tracked, More", () => {
    expect(PHONE_TABS).toEqual(["tree", "board", "search", "tracked", "more"]);
  });
});

describe("More sheet", () => {
  const base = { agent: "/a" };
  const none = { ...base, roadmap: null, takeaway: null };
  const both = { ...base, roadmap: "/r", takeaway: "/t" };

  it("lists only Agent for a node without pages, plus the disabled note", () => {
    expect(moreRows(none, "tree").map((r) => r.label)).toEqual(["Agent"]);
    expect(moreHasNoPages(none)).toBe(true);
  });

  it("adds Roadmap and Takeaway when the node has them", () => {
    expect(
      moreRows({ ...base, roadmap: "/r", takeaway: null }, "tree").map((r) => r.label),
    ).toEqual(["Agent", "Roadmap"]);
    expect(moreRows(both, "tree").map((r) => [r.label, r.href])).toEqual([
      ["Agent", "/a"],
      ["Roadmap", "/r"],
      ["Takeaway", "/t"],
    ]);
    expect(moreHasNoPages(both)).toBe(false);
  });

  it("marks the current view's row", () => {
    expect(moreRows(both, "roadmap").map((r) => r.on)).toEqual([false, true, false]);
  });

  it("is on for Agent, Roadmap and Takeaway only", () => {
    expect(["agent", "roadmap", "takeaway"].map((v) => moreOn(v as never))).toEqual([
      true,
      true,
      true,
    ]);
    for (const v of ["tree", "backlog", "kanban", "tracked"] as const)
      expect(moreOn(v)).toBe(false);
  });

  it("shows the dot when the node has a page and you are elsewhere", () => {
    expect(moreDot(both, "tree")).toBe(true);
    expect(moreDot({ ...none, takeaway: "/t" }, "backlog")).toBe(true);
    expect(moreDot(none, "tree")).toBe(false);
    expect(moreDot(both, "roadmap")).toBe(false);
    expect(moreDot(both, "agent")).toBe(false);
  });
});

describe("boardUrl", () => {
  it("opens the backlog in the list layout and the board in the columns layout", () => {
    expect(boardUrl("backlog", "Dev", 5)).toBe("/?server=Dev&backlog=5");
    expect(boardUrl("kanban", "Dev", 5)).toBe("/?server=Dev&kanban=5");
  });
  it("carries the Show switches and Only what's next", () => {
    const show = { done: true, dropped: false };
    expect(boardUrl("backlog", "Dev", 5, show, true)).toBe("/?server=Dev&backlog=5&done=1&next=1");
    expect(boardUrl("kanban", "Dev", 5, show, true)).toBe("/?server=Dev&kanban=5&done=1&next=1");
  });
});
