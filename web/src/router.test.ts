import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  appUrl,
  getRoute,
  installRouter,
  interceptedHref,
  navigate,
  resetRouter,
  subscribeRoute,
  type ClickInfo,
} from "./router";

const BASE = "http://host:8788/?server=Home&kanban=1";

const click = (over: Partial<ClickInfo> = {}, href = "/?server=Home&tracked=1"): ClickInfo => ({
  defaultPrevented: false,
  button: 0,
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  link: {
    href: new URL(href, BASE).href,
    rawHref: href,
    target: null,
    download: false,
  },
  ...over,
});

describe("interceptedHref", () => {
  it("takes a plain click on an app link", () => {
    expect(interceptedHref(click(), BASE)).toBe("http://host:8788/?server=Home&tracked=1");
    expect(interceptedHref(click({}, "/"), BASE)).toBe("http://host:8788/");
  });

  it("takes target=_self and an empty target", () => {
    const c = click();
    if (c.link) c.link.target = "_self";
    expect(interceptedHref(c, BASE)).not.toBeNull();
    if (c.link) c.link.target = "";
    expect(interceptedHref(c, BASE)).not.toBeNull();
  });

  it("leaves modified, non-primary and already handled clicks alone", () => {
    for (const over of [
      { metaKey: true },
      { ctrlKey: true },
      { shiftKey: true },
      { altKey: true },
      { button: 1 },
      { button: 2 },
      { defaultPrevented: true },
    ]) {
      expect(interceptedHref(click(over), BASE)).toBeNull();
    }
  });

  it("leaves other targets, downloads and no link alone", () => {
    const blank = click();
    if (blank.link) blank.link.target = "_blank";
    expect(interceptedHref(blank, BASE)).toBeNull();
    const dl = click();
    if (dl.link) dl.link.download = true;
    expect(interceptedHref(dl, BASE)).toBeNull();
    expect(interceptedHref(click({ link: null }), BASE)).toBeNull();
  });

  it("leaves /doc, /api, /assets, other origins and hash links to the browser", () => {
    expect(interceptedHref(click({}, "/doc/Home/12/roadmap/1"), BASE)).toBeNull();
    expect(interceptedHref(click({}, "/api/servers"), BASE)).toBeNull();
    expect(interceptedHref(click({}, "/assets/x.js"), BASE)).toBeNull();
    expect(interceptedHref(click({}, "https://example.com/"), BASE)).toBeNull();
    expect(interceptedHref(click({}, "#main"), BASE)).toBeNull();
    expect(interceptedHref(click({}, "/?server=Home&kanban=1#x"), BASE)).toBeNull();
  });
});

describe("appUrl", () => {
  it("accepts only the same origin at the root path", () => {
    expect(appUrl("/?a=1", BASE)?.search).toBe("?a=1");
    expect(appUrl("/doc/x", BASE)).toBeNull();
    expect(appUrl("http://other:8788/", BASE)).toBeNull();
    expect(appUrl("http://", BASE)).toBeNull();
  });
});

interface Fake {
  listeners: Map<string, ((e: Event) => void)[]>;
  assigned: string[];
  pushed: string[];
  replaced: string[];
}

function fakeWindow(start: string): Fake {
  const state: Fake = { listeners: new Map(), assigned: [], pushed: [], replaced: [] };
  const loc = new URL(start);
  const set = (u: string): void => {
    const n = new URL(u, loc);
    loc.pathname = n.pathname;
    loc.search = n.search;
    loc.hash = n.hash;
  };
  const win = {
    location: {
      get href() {
        return loc.href;
      },
      get pathname() {
        return loc.pathname;
      },
      get search() {
        return loc.search;
      },
      get hash() {
        return loc.hash;
      },
      assign: (u: string) => state.assigned.push(u),
    },
    history: {
      state: null,
      pushState: (_s: unknown, _t: string, u: string) => {
        state.pushed.push(u);
        set(u);
      },
      replaceState: (_s: unknown, _t: string, u: string | URL) => {
        state.replaced.push(String(u));
        set(String(u));
      },
    },
    scrollTo: vi.fn(),
    addEventListener: (t: string, f: (e: Event) => void) => {
      state.listeners.set(t, [...(state.listeners.get(t) ?? []), f]);
    },
    dispatchEvent: (e: Event) => {
      for (const f of state.listeners.get(e.type) ?? []) f(e);
      return true;
    },
  };
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", { title: "" });
  return state;
}

let fake: Fake;
beforeEach(() => {
  resetRouter();
  fake = fakeWindow(BASE);
  installRouter();
});

describe("navigate", () => {
  it("pushes an app URL, scrolls to the top and tells the router", () => {
    const seen = vi.fn();
    subscribeRoute(seen);
    navigate("/?server=Home&tracked=1");
    expect(fake.pushed).toEqual(["/?server=Home&tracked=1"]);
    expect(fake.assigned).toEqual([]);
    expect((window.scrollTo as ReturnType<typeof vi.fn>).mock.calls).toEqual([[0, 0]]);
    expect(seen).toHaveBeenCalledTimes(1);
    expect(getRoute().search).toBe("?server=Home&tracked=1");
  });

  it("replaces with `replace`, or when the target is the page already shown", () => {
    navigate("/?server=Home&agent=1", { replace: true });
    expect(fake.replaced).toEqual(["/?server=Home&agent=1"]);
    expect(fake.pushed).toEqual([]);
    navigate("/?server=Home&agent=1");
    expect(fake.pushed).toEqual([]);
    expect(fake.replaced).toHaveLength(2);
  });

  it("falls back to a full load for anything that is not an app URL", () => {
    navigate("/doc/Home/12/roadmap/1");
    navigate("https://example.com/");
    expect(fake.assigned).toEqual(["/doc/Home/12/roadmap/1", "https://example.com/"]);
    expect(fake.pushed).toEqual([]);
  });
});

describe("route key", () => {
  it("changes on navigate and popstate, not on a page's own replaceState", () => {
    const k0 = getRoute().key;
    window.history.replaceState(null, "", "/?server=Home&kanban=1&group=type");
    expect(getRoute().key).toBe(k0);
    expect(getRoute().search).toBe("?server=Home&kanban=1");

    navigate("/?server=Home");
    const k1 = getRoute().key;
    expect(k1).not.toBe(k0);

    window.history.replaceState(null, "", "/?server=Home&done=1");
    expect(getRoute().key).toBe(k1);

    window.dispatchEvent(new Event("popstate"));
    expect(getRoute().key).not.toBe(k1);
    expect(getRoute().search).toBe("?server=Home&done=1");
  });

  it("rewrites a 0.18.0 doc link on a location change", () => {
    navigate("/?server=Home&node=12&doc=roadmap");
    expect(getRoute().search).toBe("?server=Home&roadmap=12");
  });
});
