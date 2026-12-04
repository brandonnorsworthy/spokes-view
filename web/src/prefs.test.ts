import { afterEach, describe, expect, it, vi } from "vitest";
import { loadPrefs, savePrefs, viewFrom, type Prefs } from "./prefs";

function stubStorage(impl: Partial<Storage>) {
  vi.stubGlobal("localStorage", impl);
}

afterEach(() => vi.unstubAllGlobals());

const OFF: Prefs = { shown: { done: false, dropped: false }, nextOnly: false };

describe("prefs", () => {
  it("round-trips through storage", () => {
    const m = new Map<string, string>();
    stubStorage({
      getItem: (k) => m.get(k) ?? null,
      setItem: (k, v) => void m.set(k, v),
    });
    expect(loadPrefs()).toEqual(OFF);
    const on: Prefs = { shown: { done: true, dropped: false }, nextOnly: true };
    savePrefs(on);
    expect(loadPrefs()).toEqual(on);
  });

  it("reads an old includeClosed switch as both Show done and Show dropped", () => {
    stubStorage({ getItem: () => '{"includeClosed":true,"nextOnly":true}' });
    expect(loadPrefs()).toEqual({ shown: { done: true, dropped: true }, nextOnly: true });
    stubStorage({ getItem: () => '{"includeClosed":false}' });
    expect(loadPrefs()).toEqual(OFF);
  });

  it("prefers the new shape over an old includeClosed", () => {
    stubStorage({
      getItem: () => '{"includeClosed":true,"shown":{"done":true,"dropped":false}}',
    });
    expect(loadPrefs().shown).toEqual({ done: true, dropped: false });
  });

  it("ignores corrupt data", () => {
    stubStorage({ getItem: () => "{nope" });
    expect(loadPrefs()).toEqual(OFF);
    stubStorage({ getItem: () => '{"includeClosed":"yes","shown":{"done":"yes"}}' });
    expect(loadPrefs()).toEqual(OFF);
  });

  it("survives a throwing localStorage", () => {
    const boom = () => {
      throw new Error("denied");
    };
    stubStorage({ getItem: boom, setItem: boom });
    expect(loadPrefs()).toEqual(OFF);
    expect(() => savePrefs(OFF)).not.toThrow();
  });
});

describe("viewFrom", () => {
  const saved: Prefs = { shown: { done: true, dropped: true }, nextOnly: true };

  it("uses the saved prefs when the URL names no switch", () => {
    expect(viewFrom("?server=s&backlog=4", saved)).toEqual(saved);
  });

  it("lets the URL win, per group of switches", () => {
    expect(viewFrom("?done=1", saved)).toEqual({
      shown: { done: true, dropped: false },
      nextOnly: true,
    });
    expect(viewFrom("?dropped=1", saved).shown).toEqual({ done: false, dropped: true });
    expect(viewFrom("?next=1", OFF)).toEqual({ ...OFF, nextOnly: true });
  });

  it("treats a next param that is not 1 as off", () => {
    expect(viewFrom("?next=0", saved).nextOnly).toBe(false);
  });
});
