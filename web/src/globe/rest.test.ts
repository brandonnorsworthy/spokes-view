import { describe, expect, it } from "vitest";
import { Rest } from "./rest";

describe("coming to rest", () => {
  const view = { yaw: 1 };
  /** Frames drawn from now on while nothing changes. */
  const settle = (rest: Rest, seen: unknown[]): number => {
    let frames = 0;
    while (rest.wanted && frames < 100) {
      rest.frame(false, seen, 9);
      frames += 1;
    }
    return frames;
  };

  it("finishes the picture after a view that jumped in one frame", () => {
    const rest = new Rest();
    rest.frame(false, [view], 9);
    expect(settle(rest, [view])).toBe(9);
    const turned = { yaw: 2 };
    expect(rest.frame(false, [turned], 9)).toBe(true);
    expect(settle(rest, [turned])).toBe(9);
  });

  it("starts over when nodes change on the way, and then stays at rest", () => {
    const rest = new Rest();
    rest.frame(true, [view], 9);
    for (let i = 0; i < 5; i++) rest.frame(false, [view], 9);
    rest.frame(true, [view], 9);
    expect(settle(rest, [view])).toBe(9);
    expect(rest.frame(false, [view], 9)).toBe(false);
    expect(rest.wanted).toBe(false);
  });
});
