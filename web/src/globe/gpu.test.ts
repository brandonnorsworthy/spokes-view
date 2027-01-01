import { afterEach, describe, expect, it, vi } from "vitest";
import { diedStarting, markStarting, NO_GPU, refusal } from "./gpu";

afterEach(() => vi.unstubAllGlobals());

describe("refusal", () => {
  it("accepts real graphics cards, including hidden names", () => {
    for (const name of [
      "ANGLE (NVIDIA, NVIDIA GeForce RTX 4070)",
      "Apple GPU",
      "Adreno 740",
      "Mozilla",
    ])
      expect(refusal(name, false)).toBeNull();
  });

  it("refuses no WebGL and software renderers, which a test may allow", () => {
    expect(refusal(null, true)).toBe(NO_GPU);
    for (const name of ["llvmpipe (LLVM 19)", "ANGLE (Google, Vulkan (SwiftShader Device))"]) {
      expect(refusal(name, false)).toBe(NO_GPU);
      expect(refusal(name, true)).toBeNull();
    }
  });
});

describe("the crash flag", () => {
  it("stays until cleared", () => {
    const m = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
    });
    expect(diedStarting()).toBe(false);
    markStarting(true);
    expect(diedStarting()).toBe(true);
    markStarting(false);
    expect(diedStarting()).toBe(false);
  });

  it("is off without storage", () => {
    vi.stubGlobal("localStorage", undefined);
    expect(() => markStarting(true)).not.toThrow();
    expect(diedStarting()).toBe(false);
  });
});
