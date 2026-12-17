import { describe, expect, it } from "vitest";
import {
  ageText,
  changesText,
  docSrc,
  nudgeText,
  orderedDocs,
  staleBadge,
  statusLine,
  summaryLine,
} from "./docs";
import type { DocSummary } from "./types";

const doc = (kind: "roadmap" | "takeaway", over: Partial<DocSummary> = {}): DocSummary => ({
  kind,
  version: 3,
  title: "Plan",
  bytes: 100,
  created_at: "2026-12-16T03:00:00Z",
  agent: null,
  versions: 3,
  changes_since: 4,
  ...over,
});

describe("document status", () => {
  it("writes the button line in the server's zone", () => {
    expect(summaryLine(doc("roadmap"), "UTC")).toBe("v3 · 16 Dec · 4 changes since");
    // 03:00 UTC is still the 15th in Chicago.
    expect(summaryLine(doc("roadmap"), "America/Chicago")).toBe("v3 · 15 Dec · 4 changes since");
    expect(summaryLine(doc("roadmap", { changes_since: 1 }), "UTC")).toContain("1 change since");
    expect(changesText(0)).toBe("no changes since");
  });
  it("writes the viewer status line with the age", () => {
    expect(statusLine("2026-12-13T10:00:00Z", 4, "UTC", "2026-12-16")).toBe(
      "Made 13 Dec 2026 (3 days ago) · 4 changes since",
    );
    expect(ageText("2026-12-16T10:00:00Z", "UTC", "2026-12-16")).toBe("today");
    expect(ageText("2026-12-15T10:00:00Z", "UTC", "2026-12-16")).toBe("yesterday");
    expect(ageText("garbage", "UTC", "2026-12-16")).toBe("");
  });
  it("flags older versions and many changes", () => {
    expect(staleBadge(2, 3, 0)).toBe("older version");
    expect(staleBadge(3, 3, 14)).toBeNull();
    expect(staleBadge(3, 3, 15)).toBe("may be out of date");
    expect(staleBadge(2, 3, 99)).toBe("older version");
  });
  it("builds the frame address and orders buttons", () => {
    expect(docSrc("Home lab", 12, "roadmap", 2)).toBe("/doc/Home%20lab/12/roadmap/2");
    expect(orderedDocs([doc("takeaway"), doc("roadmap")]).map((d) => d.kind)).toEqual([
      "roadmap",
      "takeaway",
    ]);
    expect(orderedDocs(undefined)).toEqual([]);
  });
  it("says whether nudges are on", () => {
    expect(nudgeText({ encourage_documents: true })).toBe("Roadmap nudges: on");
    expect(nudgeText({ encourage_documents: false })).toBe("Roadmap nudges: off");
    expect(nudgeText(null)).toBeNull();
  });
});
