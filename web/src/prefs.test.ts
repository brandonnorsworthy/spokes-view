import { afterEach, describe, expect, it, vi } from "vitest";
import {
  initialMotion,
  initialTheme,
  initialThreeD,
  loadPrefs,
  persistMotion,
  persistTheme,
  persistThreeD,
  savePrefs,
  viewFrom,
  type Prefs,
} from "./prefs";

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

describe("the 3D choice", () => {
  function page(search: string) {
    const m = new Map<string, string>();
    stubStorage({
      getItem: (k) => m.get(k) ?? null,
      setItem: (k, v) => void m.set(k, v),
      removeItem: (k) => void m.delete(k),
    });
    const location = { href: `http://h/${search}`, search };
    vi.stubGlobal("window", {
      location,
      history: {
        replaceState: (_: unknown, __: string, url: string | URL) => {
          location.href = new URL(String(url), location.href).href;
          location.search = new URL(location.href).search;
        },
      },
    });
    return location;
  }

  it("is off until chosen, then lasts in storage and the URL", () => {
    const at = page("?server=s");
    expect(initialThreeD()).toBe(false);
    persistThreeD(true);
    expect(at.search).toBe("?server=s&3d=1");
    expect(initialThreeD("?server=s")).toBe(true);
    persistThreeD(false);
    expect(at.search).toBe("?server=s");
    expect(initialThreeD()).toBe(false);
  });

  it("follows the URL over the saved choice, and other pages' saves leave it alone", () => {
    page("");
    expect(initialThreeD("?3d=1")).toBe(true);
    persistThreeD(true);
    savePrefs(OFF);
    expect(initialThreeD("")).toBe(true);
    expect(initialThreeD("?3d=0")).toBe(false);
  });

  it("keeps the globe's theme, and leaves the default and unknown ones out of the URL", () => {
    const at = page("?3d=1&3d-theme=gone");
    expect(initialTheme()).toBe("black-hole");
    persistTheme("other", true);
    expect(at.search).toBe("?3d=1&3d-theme=other");
    persistTheme("other", false);
    expect(at.search).toBe("?3d=1");
    persistTheme("black-hole", true);
    expect(at.search).toBe("?3d=1");
  });

  it("keeps the globe's motion only once it was chosen", () => {
    const at = page("?3d=1");
    expect(initialMotion()).toBeNull();
    persistMotion(null, true);
    expect(at.search).toBe("?3d=1");
    persistMotion(true, true);
    expect(at.search).toBe("?3d=1&3d-motion=on");
    persistMotion(true, false);
    expect(at.search).toBe("?3d=1");
    expect(initialMotion()).toBe(true);
    expect(initialMotion("?3d-motion=off")).toBe(false);
  });
});
