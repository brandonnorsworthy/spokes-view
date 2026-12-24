import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { activeSelectCount, boardControls, pathLabel, pathLevels, pathParts } from "./phoneHeader";
import { BoardToolbar, PathButton } from "./PhoneHeader";
import type { ViewLinkSet } from "./viewFocus";

describe("pathParts", () => {
  it("shows no, one or two ancestors as they are", () => {
    expect(pathParts([])).toEqual([]);
    expect(pathParts(["Projects"])).toEqual(["Projects"]);
    expect(pathParts(["Projects", "Spokes"])).toEqual(["Projects", "Spokes"]);
  });
  it("keeps the first and the parent with an ellipsis between from three up", () => {
    expect(pathParts(["To do", "Projects", "Spokes"])).toEqual(["To do", "…", "Spokes"]);
    expect(pathParts(["A", "B", "C", "D", "E"])).toEqual(["A", "…", "E"]);
  });
  it("names the whole path for assistive tech", () => {
    expect(pathLabel(["A", "B", "C"])).toBe("Path: A / B / C. Show the full path");
  });
});

describe("pathLevels", () => {
  it("lists the root down to the current node, indented by depth, the current one last", () => {
    const levels = pathLevels(
      [
        { id: 1, title: "To do" },
        { id: 4, title: "Projects" },
      ],
      { id: 2152, title: "View batch" },
    );
    expect(levels.map((l) => [l.id, l.depth, l.here])).toEqual([
      [1, 0, false],
      [4, 1, false],
      [2152, 2, true],
    ]);
  });
});

describe("activeSelectCount", () => {
  it("counts the Type and Refinement selects that narrow the list", () => {
    expect(activeSelectCount({ type: "any", refinement: "any" })).toBe(0);
    expect(activeSelectCount({ type: "bug", refinement: "any" })).toBe(1);
    expect(activeSelectCount({ type: "none", refinement: "ready" })).toBe(2);
  });
});

const links = {
  backlog: "/?backlog=1",
  kanban: "/?kanban=1",
} as unknown as ViewLinkSet;

function bar(view: "backlog" | "kanban", activeCount = 0): string {
  return renderToStaticMarkup(
    createElement(BoardToolbar, {
      view,
      links,
      onGroup: () => undefined,
      onOptions: () => undefined,
      bar:
        view === "kanban"
          ? {
              group: {
                value: "status",
                options: [
                  { value: "status", label: "Status" },
                  { value: "refinement", label: "Refinement" },
                ],
                onChange: () => undefined,
              },
              activeCount,
            }
          : {
              search: { value: "", placeholder: "Filter 12 items", onChange: () => undefined },
              activeCount,
            },
    }),
  );
}

const count = (html: string, needle: string) => html.split(needle).length - 1;

describe("the phone Board toolbar", () => {
  it("shows the switch, Group and one Options button on Columns", () => {
    expect(boardControls("kanban")).toEqual({ group: true, search: false });
    const html = bar("kanban");
    expect(html).toContain('aria-label="Board layout"');
    expect(html).toContain('aria-label="List"');
    expect(html).toContain('aria-label="Columns"');
    expect(html).toContain("Group");
    expect(html).toContain("Status");
    expect(html).not.toContain('type="search"');
    expect(count(html, 'aria-label="Options"')).toBe(1);
  });
  it("shows the switch, a search field and one Options button on List", () => {
    expect(boardControls("backlog")).toEqual({ group: false, search: true });
    const html = bar("backlog");
    expect(html).toContain('type="search"');
    expect(html).toContain('placeholder="Filter 12 items"');
    expect(html).not.toContain("Group");
    expect(count(html, 'aria-label="Options"')).toBe(1);
  });
  it("marks the current layout and shows the badge only when selects are active", () => {
    expect(bar("kanban")).toMatch(
      /aria-label="Columns" aria-current="true"|aria-current="true"[^>]*aria-label="Columns"/,
    );
    expect(bar("backlog")).not.toContain("bar-badge");
    expect(bar("backlog", 2)).toContain('<span class="bar-badge">2</span>');
  });
});

describe("PathButton", () => {
  it("is one dialog button with the full path as its name and the short path as text", () => {
    const html = renderToStaticMarkup(
      createElement(PathButton, {
        ancestors: ["To do", "Projects", "Spokes"],
        onClick: () => undefined,
      }),
    );
    expect(count(html, "<button")).toBe(1);
    expect(html).toContain('aria-label="Path: To do / Projects / Spokes. Show the full path"');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain("…");
  });
});
