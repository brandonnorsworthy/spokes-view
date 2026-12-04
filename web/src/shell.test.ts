import { describe, expect, it } from "vitest";
import { trapTarget } from "./BottomSheet";
import { phoneCaption, phoneTabs } from "./Shell";
import { VIEWS } from "./Sidebar";

describe("phoneTabs", () => {
  it("puts Search between Kanban and Tracked", () => {
    const labels = phoneTabs(VIEWS).map((t) => (t.kind === "search" ? "Search" : t.label));
    expect(labels).toEqual(["Tree", "Backlog", "Kanban", "Search", "Tracked"]);
  });

  it("appends Search when there is no Tracked view", () => {
    const tabs = phoneTabs([{ view: "tree", label: "Tree" }]);
    expect(tabs.map((t) => t.kind)).toEqual(["view", "search"]);
  });
});

describe("VIEWS", () => {
  it("lists the four views with upstream's icons", () => {
    expect(VIEWS.map((v) => [v.view, v.icon])).toEqual([
      ["tree", "tree"],
      ["backlog", "backlog"],
      ["kanban", "board"],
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
