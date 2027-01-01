// The globe's quality levels, and how Auto moves between them. Free of three.js: the page shows
// the choice before the globe is loaded.

export type Level = "low" | "medium" | "high" | "ultra";
export type Quality = Level | "auto";

export const QUALITIES: readonly { value: Quality; label: string }[] = [
  { value: "auto", label: "Auto" },
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "ultra", label: "Ultra" },
];

export interface LevelSpec {
  /** Smoothing over several frames (TRAA), then sharpened and enlarged (FSR1). Else MSAA. */
  temporal: boolean;
  /** Part of the full resolution the scene is drawn at. */
  scale: number;
  /** Most device pixels per page pixel. */
  pixelRatio: number;
  shadows: { cascades: number; size: number } | null;
  /** Ambient occlusion by itself; bounce light brings its own. */
  ao: boolean;
  /** Bounce light: its resolution next to the scene's, and how carefully it looks around. */
  bounce: { resolution: number; slices: number; steps: number } | null;
  /** Screen-space reflections, by their resolution next to the scene's. */
  reflections: number | null;
  /** Plain coloured lights over the largest regions. */
  lights: number;
  /** More small lights over big branches where they are cheap (WebGPU only). */
  clustered: number;
  /** Subdivisions of a node's ball. */
  detail: number;
  stars: number;
}

// Measured on an RTX 4070 at 1440p with WebGL 2: bounce light and reflections cost the most, and
// clustered lights are slow there, so High halves the first two and leaves those to WebGPU.
export const LEVELS: Record<Level, LevelSpec> = {
  low: {
    temporal: false,
    scale: 1,
    pixelRatio: 1.25,
    shadows: null,
    ao: false,
    bounce: null,
    reflections: null,
    lights: 2,
    clustered: 0,
    detail: 2,
    stars: 500,
  },
  medium: {
    temporal: true,
    scale: 0.77,
    pixelRatio: 1.5,
    shadows: { cascades: 2, size: 1024 },
    ao: true,
    bounce: null,
    reflections: null,
    lights: 3,
    clustered: 0,
    detail: 3,
    stars: 1000,
  },
  high: {
    temporal: true,
    scale: 0.67,
    pixelRatio: 2,
    shadows: { cascades: 3, size: 2048 },
    ao: false,
    bounce: { resolution: 0.5, slices: 1, steps: 10 },
    reflections: 0.5,
    lights: 4,
    clustered: 48,
    detail: 3,
    stars: 1600,
  },
  ultra: {
    temporal: true,
    scale: 1,
    pixelRatio: 2,
    shadows: { cascades: 4, size: 2048 },
    ao: false,
    bounce: { resolution: 1, slices: 2, steps: 8 },
    reflections: 1,
    lights: 8,
    clustered: 96,
    detail: 4,
    stars: 2400,
  },
};

const KEY = "spokes-view.3d-quality";

export function loadQuality(): Quality {
  try {
    const saved = localStorage.getItem(KEY);
    return QUALITIES.find((q) => q.value === saved)?.value ?? "auto";
  } catch {
    return "auto";
  }
}

export function saveQuality(quality: Quality): void {
  try {
    localStorage.setItem(KEY, quality);
  } catch {
    // Storage may be disabled; the choice then lasts for this page only.
  }
}

/** One stop on Auto's way down: resolution goes first, then the level. */
export interface Rung {
  level: Level;
  scale: number;
}

const LADDER: readonly Rung[] = [
  { level: "high", scale: 0.67 },
  { level: "high", scale: 0.58 },
  { level: "high", scale: 0.5 },
  { level: "medium", scale: 0.77 },
  { level: "medium", scale: 0.63 },
  { level: "medium", scale: 0.5 },
  { level: "low", scale: 1 },
  { level: "low", scale: 0.8 },
  { level: "low", scale: 0.6 },
];

/** Frames left out after a change, while shaders compile and caches fill. */
export const IGNORE = 30;
/** Frames judged together. */
export const WINDOW = 45;
/** Frame times in milliseconds. The gap between slow and fast keeps it from going to and fro. */
const SLOW = { frame: 19.5, gpu: 14.5 };
const FAST = { frame: 17.5, gpu: 8 };
/** Good windows in a row before trying better: fewer when the graphics card's own time is known. */
const PATIENCE = { frame: 8, gpu: 4 };
const MAX_UPS = 3;

/** Auto: judges moving frames and says when to change. It never returns to a stop that failed. */
export class AutoQuality {
  private at: number;
  private best = 0;
  private ups = 0;
  private skip = IGNORE;
  private good = 0;
  private frames: number[] = [];
  private gpu: number[] = [];

  constructor(start: Level) {
    this.at = Math.max(
      0,
      LADDER.findIndex((r) => r.level === start),
    );
  }

  get rung(): Rung {
    return LADDER[this.at] as Rung;
  }

  /** One frame that followed another: the time since it, and the graphics card's own if known. */
  push(frameMs: number, gpuMs: number | null): Rung | null {
    if (this.skip > 0) {
      this.skip -= 1;
      return null;
    }
    this.frames.push(frameMs);
    if (gpuMs !== null) this.gpu.push(gpuMs);
    if (this.frames.length < WINDOW) return null;
    const mean = (v: readonly number[]): number => v.reduce((a, b) => a + b, 0) / v.length;
    const frame = mean(this.frames);
    const card = this.gpu.length >= 5 ? mean(this.gpu) : null;
    this.frames = [];
    this.gpu = [];

    // A slow frame with an idle card is the page's doing: fewer effects would not help it.
    const slow = frame > SLOW.frame && (card === null || card > FAST.gpu);
    if (slow || (card !== null && card > SLOW.gpu)) {
      this.good = 0;
      const last = LADDER.length - 1;
      if (this.at === last) return null;
      this.best = this.at + 1;
      return this.move(Math.min(last, this.at + (frame > 2 * SLOW.frame ? 3 : 1)));
    }
    const fast = card === null ? frame < FAST.frame : card < FAST.gpu;
    this.good = fast ? this.good + 1 : 0;
    const wait = card === null ? PATIENCE.frame : PATIENCE.gpu;
    if (this.good < wait || this.at <= this.best || this.ups >= MAX_UPS) return null;
    this.ups += 1;
    return this.move(this.at - 1);
  }

  private move(to: number): Rung {
    this.at = to;
    this.skip = IGNORE;
    this.good = 0;
    return this.rung;
  }
}

/** Recent frame times, for the numbers `stats=1` shows. */
export class FrameTimes {
  private readonly recent: number[] = [];

  push(ms: number): void {
    this.recent.push(ms);
    if (this.recent.length > 240) this.recent.shift();
  }

  clear(): void {
    this.recent.length = 0;
  }

  summary(): { frames: number; avg: number; p95: number } {
    const sorted = [...this.recent].sort((a, b) => a - b);
    const frames = sorted.length;
    return {
      frames,
      avg: frames === 0 ? 0 : sorted.reduce((a, b) => a + b, 0) / frames,
      p95: sorted[Math.min(frames - 1, Math.floor(frames * 0.95))] ?? 0,
    };
  }
}
