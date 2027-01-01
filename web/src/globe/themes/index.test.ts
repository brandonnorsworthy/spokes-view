import { describe, expect, it } from "vitest";
import { modeFor, themeEntry, THEMES } from ".";

describe("the globe's themes", () => {
  it("have ids of their own", () => {
    expect(new Set(THEMES.map((t) => t.id)).size).toBe(THEMES.length);
  });
  it("fall back to the first for an unknown choice", () => {
    expect(themeEntry("gone")).toBe(THEMES[0]);
    expect(themeEntry(null)).toBe(THEMES[0]);
    expect(themeEntry("black-hole").label).toBe("Black hole");
  });
  it("follow the page only when they have both modes", () => {
    expect(modeFor({ modes: ["dark", "light"] }, "light")).toBe("light");
    expect(modeFor({ modes: ["dark"] }, "light")).toBe("dark");
    expect(modeFor({ modes: ["light"] }, "dark")).toBe("light");
  });
});
