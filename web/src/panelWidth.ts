import { useCallback, useEffect, useState } from "react";

export const PANEL_DEFAULT = 360;
export const PANEL_MIN = 300;
export const PANEL_STEP = 16;
const KEY = "spokes-view.panelWidth";

/** The widest the panel may be: half the window, but never below the minimum. */
export function maxPanelWidth(windowWidth: number): number {
  return Math.max(PANEL_MIN, Math.floor(windowWidth / 2));
}

/** `w` rounded and held between the minimum and half the window (non-finite gives the default). */
export function clampPanelWidth(w: number, windowWidth: number): number {
  if (!Number.isFinite(w)) w = PANEL_DEFAULT;
  return Math.min(maxPanelWidth(windowWidth), Math.max(PANEL_MIN, Math.round(w)));
}

/** A stored width: a positive number, else the default. */
export function parsePanelWidth(raw: string | null | undefined): number {
  if (raw == null || raw.trim() === "") return PANEL_DEFAULT;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : PANEL_DEFAULT;
}

function load(): number {
  try {
    return parsePanelWidth(localStorage.getItem(KEY));
  } catch {
    return PANEL_DEFAULT;
  }
}

function save(w: number): void {
  try {
    localStorage.setItem(KEY, String(w));
  } catch {
    // Storage unavailable or full: the width just does not persist.
  }
}

export interface PanelWidth {
  /** The width to show now, already clamped to the current window. */
  width: number;
  max: number;
  /** Sets the width live (clamped) without saving. */
  preview: (w: number) => void;
  /** Sets the width (clamped) and remembers it. */
  commit: (w: number) => void;
}

/** The docked panel's width: remembered in the browser, clamped to the live window width. */
export function usePanelWidth(): PanelWidth {
  const [raw, setRaw] = useState(load);
  const [winW, setWinW] = useState(() => window.innerWidth);
  useEffect(() => {
    const onResize = () => {
      setWinW(window.innerWidth);
    };
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
    };
  }, []);
  const preview = useCallback(
    (w: number) => {
      setRaw(clampPanelWidth(w, winW));
    },
    [winW],
  );
  const commit = useCallback(
    (w: number) => {
      const c = clampPanelWidth(w, winW);
      setRaw(c);
      save(c);
    },
    [winW],
  );
  return { width: clampPanelWidth(raw, winW), max: maxPanelWidth(winW), preview, commit };
}
