import { themeEntry, THEMES } from "./globe/themes";
import type { Shown } from "./types";
import {
  MOTION_PARAM,
  nextFrom,
  NEXT_PARAM,
  replaceQuery,
  shownFrom,
  THEME_PARAM,
  THREE_D_PARAM,
  threeDFrom,
  withMotion,
  withNext,
  withShown,
  withTheme,
  withThreeD,
} from "./urlState";

/** The view switches every page shares: Show done / Show dropped and "Only what's next". */
export interface Prefs {
  shown: Shown;
  nextOnly: boolean;
}

const KEY = "spokes-view.prefs";
/** Kept apart from `KEY`: only the tree page has a 3D globe, and every page saves the others. */
const THREE_D_KEY = "spokes-view.3d";
const THEME_KEY = "spokes-view.3d-theme";
const MOTION_KEY = "spokes-view.3d-motion";

/**
 * Saved view preferences; any storage or parse failure yields the defaults. The older single
 * `includeClosed: true` switch reads as both Show done and Show dropped on.
 */
export function loadPrefs(): Prefs {
  const prefs: Prefs = { shown: { done: false, dropped: false }, nextOnly: false };
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return prefs;
    const v: unknown = JSON.parse(raw);
    if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      const shown = o.shown;
      if (shown && typeof shown === "object") {
        const s = shown as Record<string, unknown>;
        prefs.shown = { done: s.done === true, dropped: s.dropped === true };
      } else if (o.includeClosed === true) {
        prefs.shown = { done: true, dropped: true };
      }
      prefs.nextOnly = o.nextOnly === true;
    }
  } catch {
    // Storage unavailable or corrupt: fall back to the defaults.
  }
  return prefs;
}

export function savePrefs(p: Prefs): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    // Storage unavailable or full: the preference just does not persist.
  }
}

/**
 * The view a page opens with: the URL wins when it names the switches (`done` / `dropped` for
 * the Show pair, `next` for "Only what's next"), else the saved preferences.
 */
export function viewFrom(search: string, saved: Prefs): Prefs {
  const q = new URLSearchParams(search);
  const showInUrl = q.has("done") || q.has("dropped");
  return {
    shown: showInUrl ? shownFrom(search) : saved.shown,
    nextOnly: q.has(NEXT_PARAM) ? nextFrom(search) : saved.nextOnly,
  };
}

/** The view for the page being loaded now. */
export function initialView(): Prefs {
  return viewFrom(window.location.search, loadPrefs());
}

/** Remembers `view` in the saved preferences and in the current URL (no history entry). */
export function persistView(view: Prefs): void {
  savePrefs(view);
  replaceQuery((p) => {
    withShown(p, view.shown);
    withNext(p, view.nextOnly);
  });
}

/** Whether the tree opens as the 3D globe: the URL wins when it says so, else the saved choice. */
export function initialThreeD(search: string = window.location.search): boolean {
  if (new URLSearchParams(search).has(THREE_D_PARAM)) return threeDFrom(search);
  try {
    return localStorage.getItem(THREE_D_KEY) === "1";
  } catch {
    return false;
  }
}

/** Remembers the 3D choice in storage and in the current URL (no history entry). */
export function persistThreeD(on: boolean): void {
  try {
    if (on) localStorage.setItem(THREE_D_KEY, "1");
    else localStorage.removeItem(THREE_D_KEY);
  } catch {
    // Storage may be disabled; the URL still carries the choice.
  }
  replaceQuery((p) => withThreeD(p, on));
}

/** The globe's theme to open with: the URL's, else the saved one, else the default. */
export function initialTheme(search: string = window.location.search): string {
  const named = new URLSearchParams(search).get(THEME_PARAM);
  try {
    return themeEntry(named ?? localStorage.getItem(THEME_KEY)).id;
  } catch {
    return themeEntry(named).id;
  }
}

/** Remembers the globe's theme; the URL names it while 3D is on, unless it is the default. */
export function persistTheme(theme: string, on: boolean): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Storage may be disabled; the URL still carries the choice.
  }
  replaceQuery((p) => withTheme(p, on && theme !== THEMES[0].id ? theme : null));
}

/** The chosen motion of the globe: the URL's, else the saved one; null follows the system. */
export function initialMotion(search: string = window.location.search): boolean | null {
  const read = (v: string | null): boolean | null =>
    v === "on" ? true : v === "off" ? false : null;
  const named = read(new URLSearchParams(search).get(MOTION_PARAM));
  if (named !== null) return named;
  try {
    return read(localStorage.getItem(MOTION_KEY));
  } catch {
    return null;
  }
}

/** Remembers the globe's motion once it was chosen; the URL names it while 3D is on. */
export function persistMotion(motion: boolean | null, on: boolean): void {
  try {
    if (motion !== null) localStorage.setItem(MOTION_KEY, motion ? "on" : "off");
  } catch {
    // Storage may be disabled; the URL still carries the choice.
  }
  replaceQuery((p) => withMotion(p, on ? motion : null));
}
