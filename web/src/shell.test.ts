import { describe, expect, it } from "vitest";
import { trapTarget } from "./BottomSheet";
import { phoneCaption } from "./Shell";
import { VIEWS, visibleViews } from "./Sidebar";

describe("visibleViews", () => {
  const labels = (r: string | null, t: string | null, v: Parameters<typeof visibleViews>[1]) =>
    visibleViews({ roadmap: r, takeaway: t }, v).map((x) => x.label);

  it("lists Roadmap and Takeaway only when the focus has them", () => {
    expect(labels(null, null, "tree")).toEqual(["Tree", "Backlog", "Kanban", "Tracked", "Agent"]);
    expect(labels("/r", "/t", "tree")).toContain("Roadmap");
    expect(labels("/r", "/t", "tree")).toContain("Takeaway");
  });

  it("keeps the open page's entry even before it is known to exist", () => {
    expect(labels(null, null, "takeaway")).toContain("Takeaway");
    expect(labels(null, null, "takeaway")).not.toContain("Roadmap");
  });
});

describe("VIEWS", () => {
  it("lists the views with their icons", () => {
    expect(VIEWS.map((v) => [v.view, v.icon])).toEqual([
      ["tree", "tree"],
      ["backlog", "backlog"],
      ["kanban", "board"],
      ["roadmap", "roadmap"],
      ["takeaway", "takeaway"],
      ["tracked", "tracked"],
      ["agent", "agent"],
    ]);
  });
});

describe("phoneCaption", () => {
  it("joins the server and a lower-cased caption", () => {
    expect(phoneCaption("Home", "Updated 4:12 PM")).toBe("Home · updated 4:12 PM");
  });

  it("drops the missing parts", () => {
    expect(phoneCaption(null, "Updated 4:12 PM")).toBe("updated 4:12 PM");
    expect(phoneCaption("Home", "")).toBe("Home");
  });
});

describe("trapTarget", () => {
  const items = ["a", "b", "c"];

  it("wraps Tab from the last item to the first", () => {
    expect(trapTarget(items, "c", false, true)).toBe("a");
  });

  it("wraps Shift+Tab from the first item to the last", () => {
    expect(trapTarget(items, "a", true, true)).toBe("c");
  });

  it("leaves Tab alone in the middle", () => {
    expect(trapTarget(items, "b", false, true)).toBeNull();
    expect(trapTarget(items, "b", true, true)).toBeNull();
  });

  it("pulls focus back in from outside", () => {
    expect(trapTarget(items, null, false, false)).toBe("a");
    expect(trapTarget(items, null, true, false)).toBe("c");
  });

  it("does nothing with no focusable items", () => {
    expect(trapTarget([], null, false, false)).toBeNull();
  });
});
