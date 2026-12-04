import { describe, expect, it } from "vitest";
import { clampPanelWidth, maxPanelWidth, parsePanelWidth } from "./panelWidth";

describe("panel width", () => {
  it("clamps to the minimum", () => {
    expect(clampPanelWidth(100, 1600)).toBe(300);
  });
  it("clamps to half the window", () => {
    expect(clampPanelWidth(2000, 1600)).toBe(800);
    expect(clampPanelWidth(500, 1000)).toBe(500);
    expect(clampPanelWidth(501, 1000)).toBe(500);
  });
  it("never goes below the minimum on a small window", () => {
    expect(maxPanelWidth(500)).toBe(300);
    expect(clampPanelWidth(360, 500)).toBe(300);
  });
  it("rounds and handles non-finite input", () => {
    expect(clampPanelWidth(400.6, 1600)).toBe(401);
    expect(clampPanelWidth(NaN, 1600)).toBe(360);
  });
  it("parses stored values with a fallback to 360", () => {
    expect(parsePanelWidth("420")).toBe(420);
    expect(parsePanelWidth(null)).toBe(360);
    expect(parsePanelWidth(undefined)).toBe(360);
    expect(parsePanelWidth("")).toBe(360);
    expect(parsePanelWidth("abc")).toBe(360);
    expect(parsePanelWidth("-5")).toBe(360);
    expect(parsePanelWidth("Infinity")).toBe(360);
  });
});
