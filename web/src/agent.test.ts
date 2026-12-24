import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  agentUrl,
  approxTokens,
  cleanArgs,
  defaultArgs,
  enumOf,
  guideLines,
  isAgentPage,
  lanesOf,
  lineKind,
  linkSegments,
  metaOf,
  nextFold,
  normalizeArg,
  openingRun,
  parseChildren,
  parseGet,
  parseNext,
  parseRecent,
  parseSearch,
  presets,
  requestBody,
  searchWords,
  sortTools,
  splitArgs,
  summaryText,
  type ToolDef,
  type ToolsResponse,
} from "./agent";

// Real replies captured from a Spokes 0.44 dev server (`/api/tools/{name}`), with the titles replaced.
const fx = (name: string): string => readFileSync(`src/fixtures/agent/${name}`, "utf8");
const tools = JSON.parse(fx("tools.json")) as ToolsResponse;
const tool = (name: string): ToolDef => {
  const t = tools.tools.find((x) => x.name === name);
  if (!t) throw new Error(name);
  return t;
};

describe("parseNext on a real reply", () => {
  const p = parseNext(fx("next.txt"));
  it("has one section with every item, in order", () => {
    expect(p.sections.map((s) => s.name)).toEqual(["UP NEXT"]);
    expect(p.sections[0]?.items.map((i) => i.id)).toEqual([
      2104, 2148, 163, 844, 1011, 1189, 1187, 1352,
    ]);
  });
  it("reads priority, type, refinement and the tracked flag from the meta words", () => {
    const epic = p.sections[0]?.items[0];
    expect(epic).toMatchObject({
      p: 1,
      type: "epic",
      ref: "planned",
      tracked: true,
      meta: ["p1", "epic", "planned", "tracked"],
    });
    expect(p.sections[0]?.items[1]).toMatchObject({ type: "feature", ref: null });
  });
  it("splits the progress and the ordered step off the title", () => {
    const epic = p.sections[0]?.items[0];
    expect(epic?.prog).toBe("6/7");
    expect(epic?.step).toEqual({
      id: 2123,
      title: "Check roadmap pages on a phone (view.example.com)",
    });
    expect(epic?.title.startsWith("Roadmap pages: agents attach")).toBe(true);
    expect(epic?.title.endsWith("Roadmap button in Spokes View")).toBe(true);
  });
  it("keeps an item with only a priority (no type or refinement)", () => {
    const item = p.sections[0]?.items.find((i) => i.id === 844);
    expect(item).toMatchObject({ p: 1, meta: ["p1"], type: null, ref: null, prog: "7/12" });
    expect(item?.title.startsWith("CURRENT: plan the garden")).toBe(true);
  });
  it("keeps the footer lines and the Next: hint apart", () => {
    expect(p.footer).toEqual([
      "(Within a level, in tree order: move a task up to rank it higher.)",
      "(+159 more open. Pass scope or limit.)",
    ]);
    expect(p.hints).toEqual(["Claim the one you pick before starting."]);
    expect(p.empty).toBeNull();
  });
  it("sorts the items into priority lanes", () => {
    const lanes = lanesOf(p);
    expect(lanes.map((l) => [l.p, l.items.length])).toEqual([[1, 8]]);
    const bugs = lanesOf(parseNext("UP NEXT\n  SPOKE-1  p2 bug ready  A\n  SPOKE-2  idea  B\n"));
    expect(bugs.map((l) => l.label)).toEqual(["P2 · high", "No priority"]);
  });
});

describe("parseNext: an empty queue", () => {
  const p = parseNext(fx("next-empty.txt"));
  it("has no sections and says why", () => {
    expect(p.sections).toEqual([]);
    expect(p.empty?.startsWith("Nothing unfinished under SPOKE-2148")).toBe(true);
  });
});

describe("parseNext: the other sections", () => {
  // Constructed from the line formats in Spokes' format.rs / next.rs docs (this dev data has no
  // waiting or stalled work): a status word as meta, and a claim in parentheses.
  const text = [
    "NEEDS YOU",
    '  SPOKE-88  waiting  Set up emulator: "Install to D: or E:?" (sonnet-2, 3h ago)',
    "  SPOKE-90  stalled  Port the shader  (claim by opus-red expired 2h ago)",
    "UP NEXT",
    "  SPOKE-5  p3 chore  Tidy",
    "Next: Claim the one you pick before starting.",
  ].join("\n");
  const p = parseNext(text);
  it("keeps the section of each item", () => {
    expect(p.sections.map((s) => [s.name, s.items.length])).toEqual([
      ["NEEDS YOU", 2],
      ["UP NEXT", 1],
    ]);
    expect(p.sections[0]?.items[0]).toMatchObject({ section: "NEEDS YOU", meta: ["waiting"] });
  });
  it("reads who holds a stalled claim", () => {
    const stalled = p.sections[0]?.items[1];
    expect(stalled?.held).toBe("claim by opus-red expired 2h ago");
    expect(stalled?.title).toBe("Port the shader");
  });
});

describe("metaOf", () => {
  it("tells a type from a refinement when both are `idea`", () => {
    expect(metaOf(["p4", "idea", "idea"])).toEqual({ p: 4, type: "idea", ref: "idea", rest: [] });
  });
  it("leaves +flags out and keeps the other words", () => {
    expect(metaOf(["task", "p1", "+notes", "tracked", "(0/3)"]).rest).toEqual([
      "task",
      "tracked",
      "(0/3)",
    ]);
  });
});

describe("parseSearch on real replies", () => {
  it("reads the heading, every hit and its path and why-it-matched", () => {
    const s = parseSearch(fx("search.txt"));
    expect(s.head).toBe("3 matches for breadcrumb, crumb, trail:");
    expect(s.items.map((i) => i.id)).toEqual([2148, 2152, 2070]);
    expect(s.items[0]).toMatchObject({
      kind: "task",
      meta: "p1 feature +notes +source",
      path: "… / Spokes (SPOKE-5) / Spokes View (SPOKE-96) / Epic: next Spokes View update batch… (SPOKE-2152)",
      why: "",
    });
    expect(s.items[2]?.why).toBe("in notes; matched 2 of 3: crumb, trail");
    expect(s.items[1]?.meta).toBe("p4 epic (0/3) +notes tracked");
    expect(s.notes).toHaveLength(2);
    expect(s.notes[0]).toContain("20 weaker matches");
  });
  it("shows who holds a claimed task", () => {
    const s = parseSearch(fx("search-held.txt"));
    expect(s.items[0]).toMatchObject({
      id: 2153,
      meta: "in_progress +source unplanned",
      path: "Homelab (SPOKE-13)",
      why: "held by opus-blue until 21:04",
    });
  });
  it("finds nothing in a no-match reply, and handles a hit with no meta", () => {
    expect(parseSearch(fx("search-none.txt")).items).toEqual([]);
    const bare = parseSearch("1 match:\n  SPOKE-7 task  Plain title  in Home (SPOKE-2)");
    expect(bare.items[0]).toMatchObject({
      id: 7,
      meta: "",
      title: "Plain title",
      path: "Home (SPOKE-2)",
    });
  });
});

describe("parseRecent on a real reply", () => {
  it("reads id, kind, title, path and when", () => {
    const r = parseRecent(fx("recent.txt"));
    expect(r.map((i) => i.id)).toEqual([2153, 2152, 2151, 2150, 2149]);
    expect(r[0]).toEqual({
      id: 2153,
      kind: "task",
      title: "Set up a coding workspace on the spare PC",
      path: "Homelab",
      when: "16h ago, Dec 18 21:04",
    });
    expect(r[2]?.path).toBe(
      "Development / Projects / Spokes / Spokes View / Epic: next Spokes View update batch (2148, 2149, 2151)",
    );
  });
  it("copes with a node that has no path", () => {
    expect(
      parseRecent("1 most recent:\n  SPOKE-9 task  Top  (added 1h ago, Dec 1 09:00)")[0]?.path,
    ).toBe("");
  });
});

describe("parseChildren and parseGet on real replies", () => {
  it("lists the outline with status, meta and the title", () => {
    const k = parseChildren(fx("get.txt"));
    expect(k.map((c) => c.id)).toEqual([2148, 2149, 2151]);
    expect(k[0]).toMatchObject({ status: "open", meta: "p1 feature +notes +source", depth: 0 });
    expect(k[2]?.title.startsWith("Feature: an LLM/agent-mode view")).toBe(true);
  });
  it("indents deeper levels and keeps the `<- next` mark", () => {
    const k = parseChildren(fx("get-outline.txt"));
    expect(k.find((c) => c.id === 97)?.status).toBe("done");
    const ordered = parseChildren(
      "SPOKE-1 task  P\n  1. SPOKE-2 open ready  First <- next\n    - SPOKE-3 open  Nested\n  2. SPOKE-4 open  Second\n",
    );
    expect(ordered.map((c) => [c.id, c.depth, c.isNext])).toEqual([
      [2, 0, true],
      [3, 1, false],
      [4, 0, false],
    ]);
    expect(ordered[0]?.title).toBe("First");
  });
  it("reads an outline line with empty meta", () => {
    const k = parseChildren("SPOKE-1 task  P\n  - SPOKE-7 open  Bare\n");
    expect(k[0]).toMatchObject({ id: 7, status: "open", meta: "", title: "Bare" });
  });
  it("reads the header, path and facts of a node", () => {
    const g = parseGet(fx("get.txt"));
    expect(g).toMatchObject({
      id: 2152,
      kind: "task",
      meta: ["p4", "epic", "(0/3)", "+notes", "tracked"],
    });
    expect(g?.title).toBe("Epic: next Spokes View update batch (2148, 2149, 2151)");
    expect(g?.path.map((c) => c.id)).toEqual([null, 4, 5, 96]);
    expect(g?.path[3]?.title).toBe("Spokes View");
    expect(g?.facts).toEqual(["Created 2026-12-18.", "Tracked since 2026-12-18"]);
    expect(g?.hints[0]).toContain("SPOKE-2152 has no roadmap page");
  });
  it("is null for a refusal", () => {
    expect(parseGet(fx("get-missing.txt"))).toBeNull();
  });
});

describe("linking and lines", () => {
  it("splits at every SPOKE-n", () => {
    expect(linkSegments("see SPOKE-12 and SPOKE-3.")).toEqual([
      { text: "see " },
      { text: "SPOKE-12", id: 12 },
      { text: " and " },
      { text: "SPOKE-3", id: 3 },
      { text: "." },
    ]);
    expect(linkSegments("none")).toEqual([{ text: "none" }]);
  });
  it("marks hints and headers in the raw text", () => {
    expect(lineKind("Next: claim it")).toBe("hint");
    expect(lineKind("UP NEXT")).toBe("head");
    expect(lineKind("  SPOKE-1  p1")).toBe("plain");
    expect(lineKind("A")).toBe("plain");
  });
  it("formats the guide: headings, indented lines, blanks", () => {
    const g = guideLines(fx("guide.txt"));
    expect(g[0]).toMatchObject({ kind: "heading" });
    expect(g.some((l) => l.kind === "code")).toBe(true);
    expect(g.some((l) => l.kind === "blank")).toBe(true);
    expect(guideLines("hello")[0]).toEqual({ kind: "text", text: "hello" });
  });
});

describe("arguments", () => {
  it("drops blanks and false, keeps numbers and true, and fills in SPOKE-", () => {
    expect(
      cleanArgs({ scope: "12", limit: 8, type: "", notes: false, history: true, id: " SPOKE-3 " }),
    ).toEqual({ scope: "SPOKE-12", limit: 8, history: true, id: "SPOKE-3" });
    expect(cleanArgs({ limit: Number.NaN })).toEqual({});
    expect(normalizeArg("query", " 12 ")).toBe("12");
  });
  it("writes the request exactly as an MCP tools/call", () => {
    expect(JSON.parse(requestBody("next", { scope: "SPOKE-5", limit: 8 }))).toEqual({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "next", arguments: { scope: "SPOKE-5", limit: 8 } },
    });
  });
  it("estimates tokens as characters / 4", () => {
    expect(approxTokens("x".repeat(400))).toBe(100);
  });
  it("splits main arguments from More options (and never offers `agent`)", () => {
    const s = splitArgs(tool("search"));
    expect(s.main).toEqual(["query", "state", "type", "limit"]);
    expect(s.extra).toContain("match");
    expect(s.extra).not.toContain("agent");
    expect(splitArgs(tool("next")).main).toEqual(["scope", "limit", "type", "refinement"]);
    expect(splitArgs(tool("claim"))).toEqual({ main: [], extra: ["id", "lease_minutes"] });
  });
  it("knows the choices of an enum argument", () => {
    expect(enumOf("state", undefined)).toContain("stalled");
    expect(enumOf("limit", undefined)).toBeNull();
    expect(enumOf("x", { enum: ["a", null, "b"] })).toEqual(["a", "b"]);
  });
  it("lists read tools first, then write tools alphabetically", () => {
    const names = sortTools(tools.tools).map((t) => t.name);
    expect(names).toEqual(["next", "search", "recent", "claim"]);
  });
});

describe("presets and the opening run", () => {
  it("scopes to the focus; no focus, no scope", () => {
    expect(openingRun(2104)).toEqual({ tool: "next", args: { scope: "SPOKE-2104", limit: 8 } });
    expect(openingRun(null).args).toEqual({ limit: 8 });
  });
  it("offers Under focus only with a focus, and adapts the examples to it", () => {
    const withFocus = presets(2104, "Roadmap pages for epics");
    expect(withFocus.map((p) => p.label)).toEqual([
      "What's next",
      "Under focus",
      "Bugs",
      "Ready",
      "Being worked on",
      "Find by words",
      "The focused node",
      "Recently added",
    ]);
    expect(withFocus[1]?.args).toEqual({ scope: "SPOKE-2104", limit: 8 });
    expect(withFocus[5]?.args).toEqual({ query: "Roadmap pages epics", limit: 10 });
    expect(withFocus[6]).toMatchObject({ tool: "get", args: { id: "SPOKE-2104" } });
    const none = presets(null, null);
    expect(none.map((p) => p.label)).not.toContain("Under focus");
    expect(none[4]?.args).toEqual({ query: "task", limit: 10 });
  });
  it("starts each form from sensible values", () => {
    expect(defaultArgs("get", 7, null)).toEqual({ id: "SPOKE-7" });
    expect(defaultArgs("recent", null, null)).toEqual({ limit: 8 });
    expect(searchWords("A big plan for the thing")).toBe("plan thing");
  });
});

describe("the page's URL", () => {
  it("carries the focus and the switches", () => {
    expect(agentUrl("Dev", { done: true, dropped: false }, true, 2104)).toBe(
      "/?server=Dev&agent=1&done=1&next=1&focus=2104",
    );
    expect(isAgentPage("?server=Dev&agent=1")).toBe(true);
    expect(isAgentPage("?server=Dev&tracked=1")).toBe(false);
  });
});

describe("the folded call summary", () => {
  const order = ["scope", "type", "limit", "flag"];
  it("lists tool then the set args in form order, skipping blank, false and any", () => {
    expect(summaryText("next", order, { limit: 8, type: "bug", scope: "" })).toBe(
      "next \u00b7 type bug \u00b7 limit 8",
    );
    expect(summaryText("search", order, { type: "any", flag: false, limit: undefined })).toBe(
      "search",
    );
  });
  it("shows true booleans and a scope", () => {
    expect(summaryText("next", order, { scope: " SPOKE-2104 ", flag: true })).toBe(
      "next \u00b7 scope SPOKE-2104 \u00b7 flag true",
    );
  });
  it("keeps args outside the form order, last", () => {
    expect(summaryText("get", ["id"], { extra: 1, id: "SPOKE-1" })).toBe(
      "get \u00b7 id SPOKE-1 \u00b7 extra 1",
    );
  });
});

describe("fold transitions", () => {
  it("a finished run folds; a failed run, Edit and a new tool unfold", () => {
    expect(nextFold("ran")).toBe(true);
    expect(nextFold("failed")).toBe(false);
    expect(nextFold("edit")).toBe(false);
    expect(nextFold("tool")).toBe(false);
  });
});
