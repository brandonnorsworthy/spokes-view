import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { linkMarkers, markers } from "./format";
import { blockedText, linkGroups, NodeLinks } from "./NodeLinks";
import type { NodeLink, ViewNode } from "./types";

const link = (id: number, over: Partial<NodeLink> = {}): NodeLink => ({
  id,
  title: `Node ${String(id)}`,
  status: "open",
  type: "related",
  direction: "related",
  ...over,
});
const blocker = (id: number, over: Partial<NodeLink> = {}): NodeLink =>
  link(id, { type: "blocks", direction: "blocked_by", ...over });

const html = (links: NodeLink[] | undefined): string =>
  renderToStaticMarkup(createElement(NodeLinks, { links, onOpen: () => {} }));

const bare = { due: null, waiting_on: null, focus: null, status: "open" } as unknown as ViewNode;
const keys = (over: Partial<ViewNode>): string[] =>
  markers({ ...bare, ...over }, "2026-12-22").map((m) => m.key);

describe("linkGroups", () => {
  it("groups by direction, blockers first, and drops empty groups", () => {
    const groups = linkGroups([
      link(1),
      link(2, { type: "blocks", direction: "blocks" }),
      blocker(3),
      link(4),
    ]);
    expect(groups.map((g) => [g.label, g.links.map((l) => l.id)])).toEqual([
      ["Blocked by", [3]],
      ["Blocks", [2]],
      ["Related", [1, 4]],
    ]);
    expect(linkGroups([link(1)]).map((g) => g.label)).toEqual(["Related"]);
  });
});

describe("blockedText", () => {
  it("names one open blocker, counts several, and ignores finished ones", () => {
    expect(blockedText([blocker(39), blocker(40, { status: "done" })])).toContain("SPOKE-39");
    expect(blockedText([blocker(39), blocker(40)])).toContain("2 unfinished items");
  });
  it("points above the node when none of its own links block it", () => {
    for (const links of [undefined, [link(1)], [blocker(2, { status: "dropped" })]]) {
      expect(blockedText(links)).toContain("above it");
    }
  });
});

describe("NodeLinks", () => {
  it("draws nothing without links (or on a server that sends none)", () => {
    expect(html([])).toBe("");
    expect(html(undefined)).toBe("");
  });
  it("shows each linked node's title, ID and status as a button", () => {
    const out = html([blocker(39, { title: "Migrate it", status: "in_progress" })]);
    for (const part of ["<button", "Blocked by", "Migrate it", "SPOKE-39", "in progress"]) {
      expect(out).toContain(part);
    }
  });
});

describe("blocked and linked markers", () => {
  it("marks only what the server flags", () => {
    expect(keys({})).toEqual([]);
    expect(keys({ blocked: false, links: [] })).toEqual([]);
    expect(keys({ blocked: true, links: [] })).toEqual(["blocked"]);
    expect(keys({ blocked: true, links: [link(1), link(2)] })).toEqual(["blocked", "linked"]);
  });
  it("names the linked nodes in the tooltip", () => {
    const title = (links: NodeLink[], blocked = false): string[] =>
      linkMarkers({ ...bare, blocked, links }).map((m) => m.title);
    expect(title([link(9, { title: "AI Workspace" })])).toEqual(["Linked to SPOKE-9 AI Workspace"]);
    expect(title([link(1), link(2), link(3), link(4)])[0]).toContain("and 1 more");
    expect(title([blocker(5)], true)[0]).toBe("Blocked by SPOKE-5 Node 5");
    expect(title([], true)).toEqual(["Blocked through something above it"]);
  });
  it("counts the links when there is more than one", () => {
    expect(linkMarkers({ ...bare, links: [link(1)] })[0]?.glyph).toBe("⇄");
    expect(linkMarkers({ ...bare, links: [link(1), link(2), link(3)] })[0]?.glyph).toBe("⇄3");
  });
});
