import { describe, expect, it } from "vitest";
import { focusFrom, focusLinks } from "./viewFocus";

const SHOW = { done: false, dropped: false };

describe("focusFrom: the focused node, from whichever page the URL is", () => {
  it("is each page's own scope", () => {
    expect(focusFrom("?server=Dev&kanban=2104")).toBe(2104);
    expect(focusFrom("?server=Dev&backlog=2104")).toBe(2104);
    expect(focusFrom("?server=Dev&isolate=2104&node=2104")).toBe(2104);
    expect(focusFrom("?server=Dev&roadmap=2104&v=2")).toBe(2104);
    expect(focusFrom("?server=Dev&takeaway=2105")).toBe(2105);
  });
  it("is focus=<id> on the Tracked page", () => {
    expect(focusFrom("?server=Dev&tracked=1&focus=2104")).toBe(2104);
  });
  it("is nothing on the whole tree, the root's board or backlog, or a bad id", () => {
    expect(focusFrom("?server=Dev")).toBeNull();
    expect(focusFrom("?server=Dev&tracked=1")).toBeNull();
    expect(focusFrom("?server=Dev&kanban=1")).toBeNull();
    expect(focusFrom("?server=Dev&backlog=SPOKE-1")).toBeNull();
    expect(focusFrom("?server=Dev&kanban=x")).toBeNull();
  });
  it("lets the page's own scope beat a stale focus=", () => {
    expect(focusFrom("?server=Dev&kanban=5&focus=7")).toBe(5);
  });
});

describe("focusLinks: every view link carries the focus", () => {
  const docs = { has_roadmap: true, has_takeaway: false };
  it("keeps the focus across Tree, Backlog, Kanban, Roadmap and Tracked", () => {
    const l = focusLinks("Dev", 2104, docs, SHOW, false);
    expect(l.tree).toBe("/?server=Dev&isolate=2104");
    expect(l.backlog).toBe("/?server=Dev&backlog=2104");
    expect(l.kanban).toBe("/?server=Dev&kanban=2104");
    expect(l.roadmap).toBe("/?server=Dev&roadmap=2104");
    expect(l.tracked).toBe("/?server=Dev&tracked=1&focus=2104");
    expect(l.agent).toBe("/?server=Dev&agent=1&focus=2104");
  });
  it("lists Roadmap / Takeaway only for a focus that has such a page", () => {
    expect(focusLinks("Dev", 2104, docs, SHOW, false).takeaway).toBeNull();
    expect(focusLinks("Dev", 2104, { has_takeaway: true }, SHOW, false).roadmap).toBeNull();
    expect(focusLinks("Dev", 2104, null, SHOW, false).roadmap).toBeNull();
    expect(focusLinks("Dev", null, docs, SHOW, false).roadmap).toBeNull();
  });
  it("the logo clears the focus: the unscoped tree", () => {
    expect(focusLinks("Dev", 2104, docs, SHOW, false).home).toBe("/?server=Dev");
    expect(focusLinks("Dev", 2104, docs, { done: true, dropped: false }, true).home).toBe(
      "/?server=Dev&done=1&next=1",
    );
  });
  it("with no focus the links are the whole tree, as before", () => {
    const l = focusLinks("Dev", null, null, SHOW, false);
    expect(l.tree).toBe("/?server=Dev");
    expect(l.backlog).toBe("/?server=Dev&backlog=1");
    expect(l.kanban).toBe("/?server=Dev&kanban=1");
    expect(l.tracked).toBe("/?server=Dev&tracked=1");
    expect(l.agent).toBe("/?server=Dev&agent=1");
    expect(focusLinks("Dev", 1, null, SHOW, false).tree).toBe("/?server=Dev");
  });
  it("carries the Show switches and Only what's next", () => {
    const l = focusLinks("Dev", 7, null, { done: true, dropped: true }, true);
    expect(l.tree).toBe("/?server=Dev&done=1&dropped=1&next=1&isolate=7");
    expect(l.kanban).toBe("/?server=Dev&kanban=7&done=1&dropped=1&next=1");
    expect(l.tracked).toBe("/?server=Dev&tracked=1&done=1&dropped=1&next=1&focus=7");
  });
  it("gives bare links without a server", () => {
    const l = focusLinks(null, 7, docs, SHOW, false);
    expect(l.tree).toBe("/");
    expect(l.kanban).toBeNull();
    expect(l.roadmap).toBeNull();
  });
});

describe("a walk through the views keeps the focus until a reset", () => {
  /** Follows a link's query string the way a click would: the page the URL lands on. */
  const land = (href: string) => href.slice(href.indexOf("?"));
  it("Kanban -> Tree -> Backlog -> Tracked -> Kanban", () => {
    const docs = { has_roadmap: true };
    let at = "?server=Dev&kanban=2104";
    for (const want of ["tree", "backlog", "tracked", "kanban"] as const) {
      const links = focusLinks("Dev", focusFrom(at), docs, SHOW, false);
      const href = links[want];
      expect(href).not.toBeNull();
      at = land(href ?? "");
      expect(focusFrom(at)).toBe(2104);
    }
  });
  it("the logo then lands on the unscoped tree, and a tracked tile replaces the focus", () => {
    const atTracked = "?server=Dev&tracked=1&focus=2104";
    expect(
      focusFrom(land(focusLinks("Dev", focusFrom(atTracked), null, SHOW, false).home)),
    ).toBeNull();
    // a tile is a kanban link for its node
    expect(focusFrom("?server=Dev&kanban=3000")).toBe(3000);
  });
});
