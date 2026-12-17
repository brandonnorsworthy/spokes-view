import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DocIndicators, docKindsOf } from "./DocIndicators";

const html = (props: Parameters<typeof DocIndicators>[0]): string =>
  renderToStaticMarkup(createElement(DocIndicators, props));

describe("DocIndicators", () => {
  it("draws nothing for a node with no page (or an older server's node)", () => {
    expect(html({ node: { id: 5 }, server: "Dev" })).toBe("");
    expect(html({ node: { id: 5, has_roadmap: false, has_takeaway: false } })).toBe("");
  });
  it("lists the kinds in order, roadmap first", () => {
    expect(docKindsOf({ has_takeaway: true, has_roadmap: true })).toEqual(["roadmap", "takeaway"]);
    expect(docKindsOf({ has_takeaway: true })).toEqual(["takeaway"]);
  });
  it("makes each a link to its view, with a name and a tooltip", () => {
    const out = html({ node: { id: 2104, has_roadmap: true, has_takeaway: true }, server: "Dev" });
    expect(out).toContain('href="/?server=Dev&amp;roadmap=2104"');
    expect(out).toContain('href="/?server=Dev&amp;takeaway=2104"');
    expect(out).toContain('aria-label="Has a roadmap page"');
    expect(out).toContain('title="Has a roadmap page"');
    expect(out).toContain('aria-label="Has a takeaway page"');
    expect(out).toContain('title="Has a takeaway page"');
    expect(out).toContain("doc-ind-roadmap");
    expect(out).toContain("doc-ind-takeaway");
  });
  it("is a plain labelled icon, not a link, without a server (search results)", () => {
    const out = html({ node: { id: 7, has_takeaway: true } });
    expect(out).not.toContain("<a ");
    expect(out).toContain('role="img"');
    expect(out).toContain('aria-label="Has a takeaway page"');
  });
});
