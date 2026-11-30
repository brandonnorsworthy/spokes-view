import { describe, expect, it } from "vitest";
import { localizeTimes } from "./DetailPanel";
import {
  daysUntil,
  clip,
  formatInstant,
  EPIC_SCALE,
  hexagon,
  isEpic,
  typeOf,
  refinementOf,
  NODE_TYPES,
  REFINEMENTS,
  REFINEMENT_LABEL,
  TYPE_LABEL,
} from "./format";
import type { ViewNode } from "./types";

describe("format", () => {
  it("counts days between calendar dates", () => {
    expect(daysUntil("2026-11-15", "2026-11-20")).toBe(5);
    expect(daysUntil("2026-11-15", "2026-11-14")).toBe(-1);
    expect(daysUntil("2026-12-31", "2027-01-01")).toBe(1);
  });

  it("clips long titles with an ellipsis", () => {
    expect(clip("short", 10)).toBe("short");
    expect(clip("a much longer title", 8)).toBe("a much…");
  });

  it("shows UTC instants in the server's zone", () => {
    const local = formatInstant("2026-11-16T02:59:03Z", "America/Chicago");
    expect(local).toContain("8:59");
    expect(localizeTimes("until 2026-11-16T02:59:03Z", "America/Chicago")).toBe(`until ${local}`);
    expect(formatInstant("2026-11-16T02:59:03Z", "Not/AZone")).toContain("UTC");
  });

  it("reads type and refinement, treating missing, null and unknown as unset", () => {
    const n = (over: object) => over as ViewNode;
    expect(typeOf(n({ type: "bug" }))).toBe("bug");
    expect(typeOf(n({ type: "spike" }))).toBe("spike");
    expect(typeOf(n({ type: null }))).toBeNull();
    expect(typeOf(n({}))).toBeNull();
    expect(typeOf(n({ type: "saga" }))).toBeNull();
    expect(refinementOf(n({ refinement: "ready" }))).toBe("ready");
    expect(refinementOf(n({ refinement: "planned" }))).toBe("planned");
    expect(refinementOf(n({ refinement: null }))).toBeNull();
    expect(refinementOf(n({}))).toBeNull();
    expect(refinementOf(n({ refinement: "shipped" }))).toBeNull();
  });

  it("gives a done or dropped node no refinement, even with a stored value", () => {
    const n = (over: object) => over as ViewNode;
    expect(refinementOf(n({ refinement: "ready", status: "done" }))).toBeNull();
    expect(refinementOf(n({ refinement: "idea", status: "dropped" }))).toBeNull();
    expect(refinementOf(n({ refinement: "idea", status: "open" }))).toBe("idea");
  });

  it("ignores the old stage field", () => {
    const n = (over: object) => over as ViewNode;
    expect(refinementOf(n({ stage: "planned" }))).toBeNull();
    expect(refinementOf(n({ refinement: "idea", stage: "done" }))).toBe("idea");
  });

  it("labels refinements and types, spike included", () => {
    expect(REFINEMENTS).toEqual(["idea", "brainstormed", "understood", "planned", "ready"]);
    expect(REFINEMENT_LABEL.ready).toBe("Ready");
    expect(NODE_TYPES).toContain("spike");
    expect(TYPE_LABEL.spike).toBe("spike");
  });

  it("calls only typed tasks epics", () => {
    const n = (over: object) => over as ViewNode;
    expect(isEpic(n({ kind: "task", type: "epic" }))).toBe(true);
    expect(isEpic(n({ kind: "area", type: "epic" }))).toBe(false);
    expect(isEpic(n({ kind: "task", type: "feature" }))).toBe(false);
  });
});

describe("hexagon", () => {
  it("draws six vertices at the radius, the first on the x axis", () => {
    expect(hexagon(10)).toBe(
      "M10.00 0.00L5.00 8.66L-5.00 8.66L-10.00 0.00L-5.00 -8.66L5.00 -8.66Z",
    );
  });
  it("makes an epic clearly larger than a task", () => {
    expect(EPIC_SCALE).toBeGreaterThan(1.5);
  });
});
