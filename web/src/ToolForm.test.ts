import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { sortTools, type ToolDef, type ToolsResponse } from "./agent";
import { CallSummary, LockedTool, ToolAbout, ToolForm, ToolSelect, isRunnable } from "./ToolForm";

const tools = (JSON.parse(readFileSync("src/fixtures/agent/tools.json", "utf8")) as ToolsResponse)
  .tools;
const tool = (name: string): ToolDef => {
  const t = tools.find((x) => x.name === name);
  if (!t) throw new Error(name);
  return t;
};
const noop = (): void => undefined;
const form = (name: string, values = {}, more = false, focusChoice: string | null = null): string =>
  renderToStaticMarkup(
    createElement(ToolForm, {
      tool: tool(name),
      values,
      onChange: noop,
      onRun: noop,
      more,
      onToggleMore: noop,
      focusChoice,
    }),
  );

describe("ToolForm", () => {
  it("builds the visible fields from the schema, in the page's order", () => {
    const html = form("search", { query: "crumb", limit: 5 });
    const names = [...html.matchAll(/ id="ag-f-(\w+)"/g)].map((m) => m[1]);
    expect(names).toEqual(["query", "state", "type", "limit"]);
    expect(html).toContain('value="crumb"');
    expect(html).toContain('type="number"');
    expect(html).toContain('value="5"');
  });
  it("makes an enum argument a select, with the current value chosen", () => {
    const html = form("search", { state: "claimed" });
    expect(html).toMatch(/<select id="ag-f-state"[^>]*>/);
    expect(html).toContain('<option value="claimed" selected="">claimed</option>');
    expect(html).toContain('<option value="">any</option>');
    expect(html).toMatch(/<select id="ag-f-type"/);
    expect(html).not.toMatch(/<select id="ag-f-query"/);
  });
  it("hides the other arguments behind More options, and shows them when open", () => {
    const closed = form("search");
    expect(closed).toContain("More options (");
    expect(closed).not.toContain('id="ag-f-match"');
    const open = form("search", {}, true);
    expect(open).toContain("Fewer options");
    expect(open).toMatch(/<select id="ag-f-match"/);
    expect(open).toContain('role="switch"');
    expect(open).toContain('id="ag-f-include_done"');
    expect(open).not.toContain("ag-f-agent");
  });
  it("offers the focused node for a node argument", () => {
    const html = form("next", {}, false, "SPOKE-2104");
    expect(html).toContain('<datalist id="ag-f-scope-list"><option value="SPOKE-2104">');
    expect(form("next")).not.toContain("datalist");
  });
  it("has a Run button", () => {
    expect(form("recent")).toMatch(/<button type="submit"[^>]*>.*Run<\/button>/);
  });
});

describe("a write tool", () => {
  const claim = tool("claim");
  it("is not runnable, and is described with its arguments", () => {
    expect(isRunnable(claim)).toBe(false);
    expect(isRunnable(tool("next"))).toBe(true);
    const about = renderToStaticMarkup(createElement(ToolAbout, { tool: claim }));
    expect(about).toContain(claim.description.slice(0, 20));
    expect(about).toContain("lease_minutes");
    expect(about).toContain("required");
  });
  it("shows the lock card instead of a form", () => {
    const html = renderToStaticMarkup(createElement(LockedTool, { tool: claim }));
    expect(html).toContain("Spokes View is read-only");
    expect(html).toContain("claim");
    expect(html).not.toContain("<form");
  });
});

describe("the phone tool picker and call summary", () => {
  it("groups read tools first, then write tools marked locked", () => {
    const html = renderToStaticMarkup(
      createElement(ToolSelect, { tools: sortTools(tools), value: "next", onPick: noop }),
    );
    expect(html).toContain('aria-label="Tool"');
    const read = html.match(/<optgroup label="Read tools \(run here\)">(.*?)<\/optgroup>/);
    const write = html.match(/<optgroup label="Write tools \(read-only here\)">(.*?)<\/optgroup>/);
    const names = (g: string | undefined): string[] =>
      [...(g ?? "").matchAll(/<option[^>]*>([^<]*)<\/option>/g)].map((m) => m[1] ?? "");
    expect(names(read?.[1])).toEqual(["next", "search", "recent"]);
    expect(names(write?.[1]).length).toBeGreaterThan(0);
    expect(names(write?.[1]).every((n) => n.endsWith(" (locked)"))).toBe(true);
    expect(html).toContain("claim (locked)");
  });
  it("renders the summary as a labelled region with an Edit button wired to the form", () => {
    const html = renderToStaticMarkup(
      createElement(CallSummary, {
        text: "next \u00b7 limit 8",
        controls: "ag-form-card",
        onEdit: noop,
      }),
    );
    expect(html).toContain('role="region"');
    expect(html).toContain('aria-label="Current call"');
    expect(html).toContain('aria-controls="ag-form-card"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("next \u00b7 limit 8");
  });
});
