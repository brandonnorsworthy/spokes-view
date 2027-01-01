import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AutoQuality,
  FrameTimes,
  IGNORE,
  LEVELS,
  loadQuality,
  saveQuality,
  WINDOW,
  type Rung,
} from "./quality";

afterEach(() => vi.unstubAllGlobals());

/** Feeds `windows` full windows of equal frames and lists the changes asked for. */
function run(auto: AutoQuality, windows: number, frame: number, gpu: number | null): Rung[] {
  const out: Rung[] = [];
  for (let i = 0; i < windows * (WINDOW + IGNORE); i++) {
    const change = auto.push(frame, gpu);
    if (change) out.push(change);
  }
  return out;
}

describe("AutoQuality", () => {
  it("stays put when frames are on time", () => {
    const auto = new AutoQuality("high");
    expect(run(auto, 20, 16.7, 10)).toEqual([]);
    expect(run(auto, 20, 16.7, null)).toEqual([]);
    expect(auto.rung.level).toBe("high");
  });

  it("gives up resolution first, then the level", () => {
    const changes = run(new AutoQuality("high"), 20, 25, 22);
    expect(changes[0]).toEqual({ level: "high", scale: 0.58 });
    expect(changes.map((c) => c.level)).toEqual([
      "high",
      "high",
      "medium",
      "medium",
      "medium",
      "low",
      "low",
      "low",
    ]);
  });

  it("drops faster when it is very slow", () => {
    expect(run(new AutoQuality("high"), 1, 60, null)[0]?.level).toBe("medium");
  });

  it("ignores the frames right after a change", () => {
    const auto = new AutoQuality("high");
    for (let i = 0; i < IGNORE; i++) expect(auto.push(500, 400)).toBeNull();
    expect(run(auto, 3, 16.7, 10)).toEqual([]);
  });

  it("does not blame the card for a slow page", () => {
    expect(run(new AutoQuality("high"), 10, 30, 4)).toEqual([]);
  });

  it("steps up from a low start a few times at most", () => {
    const ups = run(new AutoQuality("low"), 100, 16.7, 3);
    expect(ups).toHaveLength(3);
    expect(ups.at(-1)?.level).toBe("medium");
  });

  it("never returns to a stop that was too slow", () => {
    const auto = new AutoQuality("high");
    expect(run(auto, 1, 25, 22)).toHaveLength(1);
    expect(run(auto, 100, 16.7, 3)).toEqual([]);
    expect(auto.rung.scale).toBe(0.58);
  });
});

describe("levels", () => {
  it("keep the effects apart that do the same job", () => {
    for (const l of Object.values(LEVELS)) expect(l.ao && l.bounce !== null).toBe(false);
  });

  it("are saved, with Auto for anything unknown", () => {
    const m = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
    });
    expect(loadQuality()).toBe("auto");
    saveQuality("ultra");
    expect(loadQuality()).toBe("ultra");
    for (const k of m.keys()) m.set(k, "epic");
    expect(loadQuality()).toBe("auto");
  });
});

describe("FrameTimes", () => {
  it("gives the average and the slow end", () => {
    const t = new FrameTimes();
    expect(t.summary()).toEqual({ frames: 0, avg: 0, p95: 0 });
    for (let i = 1; i <= 100; i++) t.push(i);
    expect(t.summary()).toEqual({ frames: 100, avg: 50.5, p95: 96 });
  });
});
