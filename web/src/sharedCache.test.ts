import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadShared, peekShared, resetSharedCache } from "./sharedCache";

beforeEach(() => {
  resetSharedCache();
  const store = new Map<string, string>();
  vi.stubGlobal("window", {
    sessionStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    },
  });
});

describe("loadShared", () => {
  it("shares one request between concurrent callers", async () => {
    const f = vi.fn(() => Promise.resolve({ data: { n: 1 }, etag: "a" }));
    const [x, y] = await Promise.all([loadShared("k", f, 0), loadShared("k", f, 0)]);
    expect(f).toHaveBeenCalledTimes(1);
    expect(x).toEqual({ n: 1 });
    expect(y).toEqual({ n: 1 });
  });

  it("reuses a fresh answer without asking again", async () => {
    const f = vi.fn(() => Promise.resolve({ data: { n: 1 }, etag: "a" }));
    await loadShared("k", f, 10_000);
    await loadShared("k", f, 10_000);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("revalidates with the ETag and keeps the data on a 304", async () => {
    const f = vi
      .fn<(etag: string | null) => Promise<{ data: { n: number } | null; etag: string | null }>>()
      .mockResolvedValueOnce({ data: { n: 1 }, etag: "a" })
      .mockResolvedValueOnce({ data: null, etag: "a" });
    await loadShared("k", f, 0);
    const again = await loadShared("k", f, 0);
    expect(f).toHaveBeenLastCalledWith("a");
    expect(again).toEqual({ n: 1 });
  });

  it("renders from sessionStorage after a reload, then revalidates", async () => {
    await loadShared("k", () => Promise.resolve({ data: { n: 1 }, etag: "a" }), 0);
    resetSharedCache();
    expect(peekShared("k")).toEqual({ n: 1 });
    const f = vi.fn(() => Promise.resolve({ data: null, etag: "a" }));
    const got = await loadShared("k", f, 60_000);
    expect(f).toHaveBeenCalledWith("a");
    expect(got).toEqual({ n: 1 });
  });

  it("a failure rejects and a later call tries again", async () => {
    const f = vi
      .fn<() => Promise<{ data: number; etag: null }>>()
      .mockRejectedValueOnce(new Error("x"))
      .mockResolvedValueOnce({ data: 2, etag: null });
    await expect(loadShared("k", f, 0)).rejects.toThrow("x");
    expect(await loadShared("k", f, 0)).toBe(2);
  });
});
