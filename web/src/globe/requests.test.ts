import { describe, expect, it } from "vitest";
import { Requests } from "./requests";

const yes = (): boolean => true;

describe("requests to move the camera", () => {
  it("follows one that was made before the globe was there", () => {
    const requests = new Requests({ focus: 0, links: 0 });
    expect(requests.due("focus", { id: 7, seq: 1 }, yes)).toBe(true);
    expect(requests.due("focus", { id: 7, seq: 1 }, yes)).toBe(false);
  });
  it("does not replay what the 2D map has followed", () => {
    const requests = new Requests({ focus: 3, links: 2 });
    expect(requests.due("focus", { id: 7, seq: 3 }, yes)).toBe(false);
    expect(requests.due("links", { id: 7, seq: 2 }, yes)).toBe(false);
    expect(requests.due("focus", { id: 7, seq: 4 }, yes)).toBe(true);
  });
  it("waits until the node is on the globe", () => {
    const requests = new Requests({ focus: 0, links: 0 });
    const shown = new Set<number>();
    const ask = (): boolean => requests.due("links", { id: 7, seq: 1 }, (id) => shown.has(id));
    expect(ask()).toBe(false);
    shown.add(7);
    expect(ask()).toBe(true);
  });
  it("has nothing to do without a request", () => {
    expect(new Requests({ focus: 0, links: 0 }).due("focus", null, yes)).toBe(false);
  });
});
