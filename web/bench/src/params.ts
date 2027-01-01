// Everything the bench can switch, and how the URL sets it.

export const EFFECTS = [
  "bloom",
  "csm",
  "gtao",
  "ssr",
  "ssgi",
  "traa",
  "taau",
  "fsr1",
  "manylights",
  "clustered",
  "msaa",
  "tone",
] as const;
export type Effect = (typeof EFFECTS)[number];

export interface Config {
  name: string;
  fx: Set<Effect>;
  /** Scene resolution as a share of the output; below 1 needs taau or fsr1 to look right. */
  scale: number;
  cascades: number;
  shadowSize: number;
  /** Resolution of the screen-space effects, relative to the scene's. */
  aoRes: number;
  giRes: number;
  ssrRes: number;
  giSlices: number;
  giSteps: number;
  /** Small lights added on top of the one per area (manylights and clustered). */
  lights: number;
  /** Icosahedron subdivision of a node. */
  detail: number;
  /** Lines drawn at full resolution after temporal anti-aliasing instead of going through it. */
  linesAfter: boolean;
}

const BASE: Omit<Config, "name" | "fx" | "scale"> = {
  cascades: 3,
  shadowSize: 2048,
  aoRes: 1,
  giRes: 1,
  ssrRes: 1,
  giSlices: 1,
  giSteps: 12,
  lights: 64,
  detail: 3,
  linesAfter: false,
};

const UPSCALE = 0.67;

/** Baseline plus the named effects, nothing else. */
export function custom(name: string, fx: Effect[], over: Partial<Config> = {}): Config {
  const scale = fx.includes("taau") || fx.includes("fsr1") ? UPSCALE : 1;
  return { ...BASE, name, fx: new Set(fx), scale, ...over };
}

// Brief's rules: no MSAA with TRAA, GTAO only without SSGI. Lines go in after the temporal step:
// still mode shows them smearing badly when they go through it.
export const PRESETS: Record<string, Config> = {
  low: custom("low", ["tone", "bloom", "msaa"], { detail: 2, lights: 0 }),
  medium: custom("medium", ["tone", "bloom", "csm", "gtao", "traa"], {
    cascades: 2,
    shadowSize: 1024,
    aoRes: 0.5,
    linesAfter: true,
  }),
  high: custom("high", ["tone", "bloom", "csm", "ssgi", "ssr", "taau", "clustered"], {
    giRes: 0.5,
    ssrRes: 0.5,
    linesAfter: true,
  }),
  ultra: custom("ultra", ["tone", "bloom", "csm", "ssgi", "ssr", "traa", "clustered"], {
    cascades: 4,
    giSlices: 2,
    giSteps: 8,
    linesAfter: true,
  }),
};

/** The automatic run: baseline, each effect alone, the presets, then High's other upscaler. */
export function runCases(): Config[] {
  const high = PRESETS.high;
  return [
    custom("baseline", []),
    ...EFFECTS.map((e) => custom(e, [e])),
    ...Object.values(PRESETS),
    ...(high
      ? [{ ...high, name: "high-traa-fsr1", fx: swap(high.fx, ["taau"], ["traa", "fsr1"]) }]
      : []),
  ];
}

function swap(fx: Set<Effect>, remove: Effect[], add: Effect[]): Set<Effect> {
  return new Set([...[...fx].filter((e) => !remove.includes(e)), ...add]);
}

export type Tone = "agx" | "aces" | "neutral";

export interface Params {
  mode: "view" | "run" | "shot";
  forceWebGL: boolean;
  width: number;
  height: number;
  /** 0: the real tree. */
  nodes: number;
  tone: Tone;
  /** Camera orbit, degrees per 60 frames. */
  speed: number;
  /** Camera distance from the core; the globe's radius is about 10.5. */
  distance: number;
  /** Adds a slab under the core, to check that shadows, AO and reflections really land. */
  floor: boolean;
  warm: number;
  frames: number;
  /** Save a picture of each case. */
  pictures: boolean;
  /** Only these cases in a run. */
  only: string[];
  config: Config;
}

function isEffect(s: string): s is Effect {
  return (EFFECTS as readonly string[]).includes(s);
}

export function readParams(search: string): Params {
  const q = new URLSearchParams(search);
  const num = (key: string, fallback: number): number => {
    const v = Number(q.get(key) ?? NaN);
    return Number.isFinite(v) ? v : fallback;
  };
  const size = /^(\d+)x(\d+)$/.exec(q.get("size") ?? "");
  const tone = q.get("tone");

  // fx=bloom,csm sets the list; fx=+ssr,-taau edits the preset's. A raw "+" arrives as a space.
  const preset = PRESETS[q.get("preset") ?? ""];
  const start = preset ?? custom("custom", []);
  const fx = new Set(start.fx);
  for (const raw of (q.get("fx") ?? "").split(",")) {
    const name = raw.trim().replace(/^[+-]/, "");
    if (!isEffect(name)) continue;
    if (raw.startsWith("-")) fx.delete(name);
    else fx.add(name);
  }
  const config: Config = {
    ...start,
    fx,
    scale: num("scale", fx.has("taau") || fx.has("fsr1") ? UPSCALE : 1),
    cascades: num("cascades", start.cascades),
    shadowSize: num("shadow", start.shadowSize),
    aoRes: num("aores", start.aoRes),
    giRes: num("gires", start.giRes),
    ssrRes: num("ssrres", start.ssrRes),
    giSlices: num("gislices", start.giSlices),
    giSteps: num("gisteps", start.giSteps),
    lights: num("lights", start.lights),
    detail: num("detail", start.detail),
    linesAfter: q.has("lines") ? q.get("lines") === "after" : start.linesAfter,
  };

  return {
    mode: q.get("run") === "1" ? "run" : q.get("shot") === "1" ? "shot" : "view",
    forceWebGL: q.get("backend") === "webgl",
    width: size ? Number(size[1]) : 2560,
    height: size ? Number(size[2]) : 1440,
    nodes: num("nodes", 0),
    tone: tone === "aces" || tone === "neutral" ? tone : "agx",
    speed: num("speed", 30),
    distance: num("distance", 29),
    floor: q.get("floor") === "1",
    warm: num("warm", 60),
    frames: num("frames", 180),
    pictures: q.get("pictures") !== "0",
    only: (q.get("only") ?? "").split(",").filter((s) => s !== ""),
    config,
  };
}
