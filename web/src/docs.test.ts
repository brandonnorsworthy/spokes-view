import { describe, expect, it } from "vitest";
import {
  ageText,
  changesText,
  docIndicatorLabel,
  docSrc,
  docViewUrl,
  hasDoc,
  liveDecision,
  nudgeHelp,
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

describe("page indicators", () => {
  it("knows which pages a node has, and treats a missing flag as none", () => {
    expect(hasDoc({ has_roadmap: true }, "roadmap")).toBe(true);
    expect(hasDoc({ has_roadmap: true }, "takeaway")).toBe(false);
    expect(hasDoc({ has_takeaway: true }, "takeaway")).toBe(true);
    expect(hasDoc({}, "roadmap")).toBe(false);
    expect(hasDoc(undefined, "roadmap")).toBe(false);
  });
  it("words the tooltip and links the view", () => {
    expect(docIndicatorLabel("roadmap")).toBe("Has a roadmap page");
    expect(docIndicatorLabel("takeaway")).toBe("Has a takeaway page");
    expect(docViewUrl("Dev", 2104, "roadmap")).toBe("/?server=Dev&roadmap=2104");
    expect(docViewUrl("Dev", 2104, "takeaway", 2, { done: true, dropped: false }, true)).toBe(
      "/?server=Dev&takeaway=2104&v=2&done=1&next=1",
    );
  });
});

describe("live update", () => {
  it("follows the newest page: swaps when another version is newest, else keeps", () => {
    expect(liveDecision(null, 2, 3)).toEqual({ action: "swap", version: 3 });
    expect(liveDecision(null, 3, 3)).toEqual({ action: "keep" });
    expect(liveDecision(null, null, 3)).toEqual({ action: "swap", version: 3 });
  });
  it("never moves a pinned view, only offers the newer version", () => {
    expect(liveDecision(2, 2, 3)).toEqual({ action: "newer", version: 3 });
    expect(liveDecision(3, 3, 3)).toEqual({ action: "keep" });
    expect(liveDecision(1, 1, 1)).toEqual({ action: "keep" });
  });
});

describe("nudges tooltip", () => {
  it("explains both states and names the server setting", () => {
    expect(nudgeHelp(true)).toContain("Roadmap nudges are on");
    expect(nudgeHelp(true)).toContain("SPOKES_ENCOURAGE_DOCS");
    expect(nudgeHelp(true)).toContain("0 turns the reminders off");
    expect(nudgeHelp(false)).toContain("Roadmap nudges are off");
    expect(nudgeHelp(false)).toContain("1 turns the reminders on");
    expect(nudgeHelp(false)).toContain("Pages work either way");
  });
});
