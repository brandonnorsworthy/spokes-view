import { describe, expect, it } from "vitest";
import { trapTarget } from "./BottomSheet";
import { phoneCaption, phoneTabs } from "./Shell";
import { VIEWS, visibleViews } from "./Sidebar";

describe("phoneTabs", () => {
  const none = { roadmap: null, takeaway: null };
  const labelsOf = (views: typeof VIEWS) =>
    phoneTabs(views).map((t) => (t.kind === "search" ? "Search" : t.label));

  it("puts Search between Kanban and Tracked", () => {
    expect(labelsOf(visibleViews(none, "tree"))).toEqual([
      "Tree",
      "Backlog",
      "Kanban",
      "Search",
      "Tracked",
    ]);
  });

  it("adds Roadmap and Takeaway when the focused node has such a page", () => {
    expect(labelsOf(visibleViews({ roadmap: "/r", takeaway: null }, "tree"))).toEqual([
      "Tree",
      "Backlog",
      "Kanban",
      "Roadmap",
      "Search",
      "Tracked",
    ]);
    expect(labelsOf(visibleViews({ roadmap: "/r", takeaway: "/t" }, "tree"))).toContain("Takeaway");
  });

  it("keeps the open page's entry even before it is known to exist", () => {
    expect(labelsOf(visibleViews(none, "takeaway"))).toContain("Takeaway");
    expect(labelsOf(visibleViews(none, "takeaway"))).not.toContain("Roadmap");
  });

  it("appends Search when there is no Tracked view", () => {
    const tabs = phoneTabs([{ view: "tree", label: "Tree" }]);
    expect(tabs.map((t) => t.kind)).toEqual(["view", "search"]);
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
