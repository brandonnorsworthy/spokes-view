import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listen, type GestureHandlers } from "./gestures";

/** As much of a page element as the gestures touch. */
class FakeElement extends EventTarget {
  constructor(private readonly within: string | null) {
    super();
  }
  closest(selector: string): FakeElement | null {
    return selector === this.within ? this : null;
  }
  getBoundingClientRect() {
    return { left: 0, top: 0 };
  }
}

describe("the globe's gestures", () => {
  beforeEach(() => {
    vi.stubGlobal("Element", FakeElement);
    vi.stubGlobal("window", globalThis);
  });
  afterEach(() => vi.unstubAllGlobals());

  function globe() {
    const calls: string[] = [];
    const box = new FakeElement(null);
    const note =
      (name: string) =>
      (...args: unknown[]) =>
        void calls.push(`${name} ${args.map(String).join()}`);
    const on: GestureHandlers = {
      nodeAt: () => 7,
      onGrab: note("grab"),
      onTurn: note("turn"),
      onRelease: note("release"),
      onPan: note("pan"),
      onZoom: note("zoom"),
      onPoint: (at) => calls.push(at ? "point" : "no point"),
      onClick: note("click"),
      onToggle: note("toggle"),
      onMenu: note("menu"),
    };
    listen(box as unknown as HTMLElement, on);
    const send = (type: string, target: FakeElement, pointerType = "mouse"): void => {
      const e = new Event(type, { cancelable: true });
      const extra = { clientX: 5, clientY: 5, button: 0, detail: 1, pointerId: 1, pointerType };
      for (const [k, v] of Object.entries({ ...extra, target }))
        Object.defineProperty(e, k, { value: v });
      box.dispatchEvent(e);
    };
    return { calls, send };
  }

  it("select the node under a click", () => {
    const { calls, send } = globe();
    send("click", new FakeElement(null));
    send("dblclick", new FakeElement(null));
    expect(calls).toEqual(["click 7", "toggle 7"]);
  });

  it("leave the zoom buttons' clicks to them, and light no node behind", () => {
    const { calls, send } = globe();
    const button = new FakeElement(".zoom-buttons");
    for (const type of ["pointerdown", "pointerup", "click", "dblclick", "contextmenu"])
      send(type, button, "touch");
    expect(calls).toEqual([]);
    send("pointermove", button);
    expect(calls).toEqual(["no point"]);
  });
});
