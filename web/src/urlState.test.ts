import { describe, expect, it } from "vitest";
import {
  docFrom,
  filterFrom,
  isolateFrom,
  isolateUrl,
  nextFrom,
  nodeFrom,
  nodeTreeUrl,
  shownFrom,
  withDoc,
  withFilter,
  withIsolate,
  withNext,
  withShown,
} from "./urlState";

describe("shown in the URL", () => {
  it("round-trips and omits what is off", () => {
    const p = new URLSearchParams("server=Home");
    withShown(p, { done: true, dropped: false });
    expect(p.toString()).toBe("server=Home&done=1");
    expect(shownFrom(`?${p.toString()}`)).toEqual({ done: true, dropped: false });
    withShown(p, { done: false, dropped: true });
    expect(p.toString()).toBe("server=Home&dropped=1");
    withShown(p, { done: false, dropped: false });
    expect(p.toString()).toBe("server=Home");
  });
  it("treats anything but 1 as off", () => {
    expect(shownFrom("?done=yes&dropped=0")).toEqual({ done: false, dropped: false });
    expect(shownFrom("")).toEqual({ done: false, dropped: false });
  });
});

describe("only what's next in the URL", () => {
  it("round-trips and omits it when off", () => {
    const p = new URLSearchParams("server=Home");
    withNext(p, true);
    expect(p.toString()).toBe("server=Home&next=1");
    expect(nextFrom(`?${p.toString()}`)).toBe(true);
    withNext(p, false);
    expect(p.toString()).toBe("server=Home");
    expect(nextFrom(`?${p.toString()}`)).toBe(false);
  });
  it("treats anything but 1 as off", () => {
    expect(nextFrom("?next=yes")).toBe(false);
    expect(nextFrom("?next=0")).toBe(false);
    expect(nextFrom("")).toBe(false);
  });
});

describe("backlog filter in the URL", () => {
  it("round-trips every field", () => {
    const f = { text: "mobile app", type: "feature", refinement: "none" } as const;
    const p = new URLSearchParams("server=Home&backlog=5");
    withFilter(p, f);
    expect(filterFrom(`?${p.toString()}`)).toEqual(f);
    expect(p.get("q")).toBe("mobile app");
  });
  it("round-trips a spike and a refinement", () => {
    const f = { text: "", type: "spike", refinement: "ready" } as const;
    const p = new URLSearchParams();
    withFilter(p, f);
    expect(p.toString()).toBe("type=spike&ref=ready");
    expect(filterFrom(`?${p.toString()}`)).toEqual(f);
  });
  it("omits empty text and any", () => {
    const p = new URLSearchParams("q=old&type=bug&ref=idea");
    withFilter(p, { text: "", type: "any", refinement: "any" });
    expect(p.toString()).toBe("");
  });
  it("falls back to the defaults on invalid values", () => {
    expect(filterFrom("?type=bogus&ref=nope")).toEqual({
      text: "",
      type: "any",
      refinement: "any",
    });
    expect(filterFrom("")).toEqual({ text: "", type: "any", refinement: "any" });
  });
});

describe("node in the URL", () => {
  it("reads ids and SPOKE-ids, rejects the rest", () => {
    expect(nodeFrom("?node=1017")).toBe(1017);
    expect(nodeFrom("?node=SPOKE-12")).toBe(12);
    expect(nodeFrom("?node=abc")).toBeNull();
    expect(nodeFrom("?node=-4")).toBeNull();
    expect(nodeFrom("?node=1.5")).toBeNull();
    expect(nodeFrom("?node=0")).toBeNull();
    expect(nodeFrom("")).toBeNull();
  });
});

describe("isolate in the URL", () => {
  it("reads a valid id, with or without the SPOKE- prefix", () => {
    expect(isolateFrom("?isolate=96")).toBe(96);
    expect(isolateFrom("?server=Home&isolate=SPOKE-12")).toBe(12);
  });
  it("ignores anything absent, invalid or the root", () => {
    for (const q of [
      "",
      "?isolate=",
      "?isolate=abc",
      "?isolate=-4",
      "?isolate=1.5",
      "?isolate=0",
      "?isolate=1",
    ])
      expect(isolateFrom(q)).toBeNull();
  });
  it("writes and removes the parameter", () => {
    const p = new URLSearchParams("server=Home");
    withIsolate(p, 96);
    expect(p.toString()).toBe("server=Home&isolate=96");
    withIsolate(p, 1);
    expect(p.toString()).toBe("server=Home");
    withIsolate(p, 7);
    withIsolate(p, null);
    expect(p.toString()).toBe("server=Home");
  });
});

describe("links to the tree", () => {
  it("centres the tree on a node, or gives the plain tree for the root", () => {
    expect(nodeTreeUrl("My Home", 96)).toBe("/?server=My+Home&node=96");
    expect(nodeTreeUrl("Home", 1)).toBe("/?server=Home");
  });
  it("isolates a node's branch", () => {
    expect(isolateUrl("My Home", 96)).toBe("/?server=My+Home&node=96&isolate=96");
  });
});

describe("an open document in the URL", () => {
  it("reads node, kind and version", () => {
    expect(docFrom("?server=Home&node=12&doc=roadmap")).toEqual({
      node: 12,
      kind: "roadmap",
      version: null,
    });
    expect(docFrom("?node=SPOKE-7&doc=takeaway&docv=2")).toEqual({
      node: 7,
      kind: "takeaway",
      version: 2,
    });
  });
  it("ignores anything invalid", () => {
    expect(docFrom("?doc=roadmap")).toBeNull();
    expect(docFrom("?node=3&doc=notes")).toBeNull();
    expect(docFrom("?node=3")).toBeNull();
    expect(docFrom("?node=3&doc=roadmap&docv=0")?.version).toBeNull();
    expect(docFrom("?node=3&doc=roadmap&docv=-1")?.version).toBeNull();
    expect(docFrom("?node=3&doc=roadmap&docv=x")?.version).toBeNull();
    expect(docFrom("?node=3&doc=roadmap&docv=1.5")?.version).toBeNull();
  });
  it("round-trips and clears", () => {
    const p = new URLSearchParams("server=Home");
    withDoc(p, { node: 5, kind: "roadmap", version: 2 });
    expect(p.toString()).toBe("server=Home&node=5&doc=roadmap&docv=2");
    expect(docFrom(`?${p.toString()}`)).toEqual({ node: 5, kind: "roadmap", version: 2 });
    withDoc(p, { node: 5, kind: "roadmap", version: null });
    expect(p.toString()).toBe("server=Home&node=5&doc=roadmap");
    withDoc(p, null);
    expect(p.toString()).toBe("server=Home&node=5");
  });
});
