// The looks the globe can have. Free of three.js: the page shows the choice before the globe is
// loaded, and a theme's own code comes only when it is used. A new theme is one file (or folder)
// that exports a `GlobeTheme` as `theme`, and one line here.
import type { GlobeTheme } from "../theme";

export type Mode = "dark" | "light";

export interface ThemeEntry {
  /** Saved and in the URL, so it must not change. */
  id: string;
  label: string;
  /** With both, the theme follows the page; with one it stays as it is. */
  modes: readonly [Mode, ...Mode[]];
  load: () => Promise<{ theme: GlobeTheme }>;
}

/** The first one is the default. */
export const THEMES: readonly [ThemeEntry, ...ThemeEntry[]] = [
  { id: "cloud", label: "Cloud", modes: ["dark", "light"], load: () => import("./cloud") },
  { id: "black-hole", label: "Black hole", modes: ["dark"], load: () => import("./blackHole") },
  {
    id: "glow-points",
    label: "Glow points",
    modes: ["dark", "light"],
    load: () => import("./glowPoints"),
  },
  {
    id: "hard-spheres",
    label: "Hard spheres",
    modes: ["dark", "light"],
    load: () => import("./hardSpheres"),
  },
  {
    id: "rings",
    label: "Rings and spokes",
    modes: ["dark", "light"],
    load: () => import("./rings"),
  },
];

/** The theme called `id`, or the default when there is none (any more). */
export function themeEntry(id: string | null): ThemeEntry {
  return THEMES.find((t) => t.id === id) ?? THEMES[0];
}

/** The mode a theme shows on a page in `page` mode. */
export function modeFor(entry: Pick<ThemeEntry, "modes">, page: Mode): Mode {
  return entry.modes.includes(page) ? page : entry.modes[0];
}
