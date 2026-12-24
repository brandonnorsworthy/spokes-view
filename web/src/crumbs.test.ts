import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CrumbList, Crumbs, collapsible, foldCount, trailOf } from "./Crumbs";

const path = [
  { id: 1, title: "To do" },
  { id: 5, title: "Work" },
  { id: 9, title: "Project" },
  { id: 20, title: "Epic" },
];
const current = { id: 325, title: "The node" };

/** Every element with an onClick under `node`, in document order, with its label. */
function clickables(node: ReactNode, out: { label: string; click: () => void }[] = []) {
  if (Array.isArray(node)) node.forEach((c) => clickables(c as ReactNode, out));
  else if (isValidElement(node)) {
    const el = node as ReactElement<{
      onClick?: () => void;
      "aria-label"?: string;
      children?: ReactNode;
    }>;
    const click = el.props.onClick;
    if (click) out.push({ label: el.props["aria-label"] ?? "", click });
    clickables(el.props.children, out);
  }
  return out;
}

describe("trailOf", () => {
  it("puts the current node last and marks the middle crumbs", () => {
    const t = trailOf(path, current);
    expect(t.map((i) => i.id)).toEqual([1, 5, 9, 20, 325]);
    expect(t.map((i) => i.middle)).toEqual([false, true, true, true, false]);
    expect(t.map((i) => i.current)).toEqual([false, false, false, false, true]);
  });
  it("only folds when two or more crumbs would hide", () => {
    expect(collapsible(trailOf(path, current))).toBe(true);
    expect(collapsible(trailOf(path.slice(0, 2), current))).toBe(false);
    expect(collapsible(trailOf([], current))).toBe(false);
  });
});

describe("Crumbs markup", () => {
  const html = renderToStaticMarkup(
    createElement(Crumbs, { path, current, onOpen: () => undefined }),
  );
  it("is a labelled nav with a list and real buttons for every crumb, current included", () => {
    expect(html).toContain('<nav class="crumbs-nav foldable" aria-label="Breadcrumb"><ol>');
    expect(html.match(/<button type="button"/g)?.length).toBe(6); // 5 crumbs + the "…"
    for (const c of [...path, current]) expect(html).toContain(`Open details for ${c.title}`);
  });
  it("marks only the current node with aria-current", () => {
    expect(html.match(/aria-current="page"/g)?.length).toBe(1);
    expect(html).toMatch(/aria-current="page"[^>]*>|<li class="crumbs-item cur"/);
  });
});

describe("CrumbList clicks", () => {
  const items = trailOf(path, current);
  it("calls onOpen with the id of every crumb, including the current node", () => {
    const onOpen = vi.fn();
    const tree = CrumbList({
      items,
      expanded: false,
      onOpen,
      onExpand: () => undefined,
      wrap: false,
    });
    const buttons = clickables(tree).filter((b) => b.label.startsWith("Open details for"));
    expect(buttons).toHaveLength(5);
    buttons.forEach((b) => b.click());
    expect(onOpen.mock.calls.map((c) => c[0] as number)).toEqual([1, 5, 9, 20, 325]);
  });
  it('the "…" button expands the folded crumbs', () => {
    const onExpand = vi.fn();
    const tree = CrumbList({ items, expanded: false, onOpen: vi.fn(), onExpand, wrap: false });
    clickables(tree)
      .find((b) => b.label === "Show the full path")
      ?.click();
    expect(onExpand).toHaveBeenCalledOnce();
    const folded = renderToStaticMarkup(
      createElement(CrumbList, { items, expanded: false, onOpen: vi.fn(), onExpand, wrap: false }),
    );
    const open = renderToStaticMarkup(
      createElement(CrumbList, { items, expanded: true, onOpen: vi.fn(), onExpand, wrap: false }),
    );
    expect(folded).not.toContain("crumbs-nav foldable open");
    expect(open).toContain("crumbs-nav foldable open");
  });
  it("has no fold button for a short trail", () => {
    const short = trailOf(path.slice(0, 1), current);
    const html = renderToStaticMarkup(
      createElement(CrumbList, {
        items: short,
        expanded: false,
        onOpen: vi.fn(),
        onExpand: vi.fn(),
        wrap: false,
      }),
    );
    expect(html).not.toContain("Show the full path");
  });
});

describe("foldCount", () => {
  const w = [60, 80, 100, 90, 200]; // first, three middles, current
  it("folds nothing when the trail fits", () => {
    expect(foldCount(w, 30, 530)).toBe(0);
    expect(foldCount(w, 30, 900)).toBe(0);
  });
  it('folds middle crumbs from the left until it fits, counting the "…" width', () => {
    expect(foldCount(w, 30, 500)).toBe(1); // 530 + 30 - 80 = 480
    expect(foldCount(w, 30, 450)).toBe(2); // 480 - 100 = 380
    expect(foldCount(w, 30, 380)).toBe(2);
    expect(foldCount(w, 30, 370)).toBe(3);
  });
  it("folds every middle crumb, never the first or current, when nothing else fits", () => {
    expect(foldCount(w, 30, 10)).toBe(3);
  });
  it("has nothing to fold in a short trail", () => {
    expect(foldCount([60, 200], 30, 10)).toBe(0);
    expect(foldCount([], 30, 10)).toBe(0);
  });
});

describe("CrumbList fold", () => {
  const items = trailOf(path, current);
  const html = (fold: number, expanded = false) =>
    renderToStaticMarkup(
      createElement(CrumbList, {
        items,
        fold,
        expanded,
        onOpen: vi.fn(),
        onExpand: vi.fn(),
        wrap: false,
      }),
    );
  it("marks the folded middle crumbs and shows the nav as folded", () => {
    const h = html(2);
    expect(h).toContain("crumbs-nav foldable folded");
    expect(h.match(/crumbs-item mid fold/g)?.length).toBe(2);
    expect(html(0)).not.toContain("folded");
  });
  it("keeps every crumb in the DOM so each still opens its details", () => {
    for (const c of items) expect(html(3)).toContain(`Open details for ${c.title}`);
  });
});
