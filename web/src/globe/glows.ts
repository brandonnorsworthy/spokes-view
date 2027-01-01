// The changes of a replay lighting up: which ones are lit, and how far each has faded. Pure: the
// caller gives the time. A glow belongs to its step, so a newer step does not cut it short.
import type { Glow } from "../glow";

/** How long a change glows, as on the 2D map. */
export const GLOW_MS = 2600;
/** At most this many steps glow at once. */
const MOST_STEPS = 12;
/** The newest step's nodes are named when it changed this few, and not in a rush. */
const MOST_NAMED = 2;
const RUSH_MS = 500;

export interface Lit {
  id: number;
  change: string;
  /** Light of the branch and the node, 1 to 0. */
  light: number;
  /** The soft light round the node, and how wide that is. */
  halo: number;
  spread: number;
  /** A ring that widens and fades. */
  wave: number;
  reach: number;
  /** Of the newest step: marked until the next one. */
  newest: boolean;
}

const between = (t: number, a: number, b: number, from: number, to: number): number =>
  from + (to - from) * Math.min(1, Math.max(0, (t - a) / (b - a)));

export class Glows {
  private lit = new Map<string, { glow: Glow; start: number }>();
  private newest = 0;
  private setAt = -Infinity;
  /** Nodes to name for a moment. */
  named: readonly number[] = [];

  /** The latest steps' changes. Steps after them were taken back; those before fade on. */
  set(glows: readonly Glow[], now: number): void {
    const newest = glows.reduce((m, g) => Math.max(m, g.step), 0);
    for (const [key, { glow }] of this.lit)
      if (glows.length === 0 || glow.step > newest || glow.step <= newest - MOST_STEPS)
        this.lit.delete(key);
    for (const glow of glows) {
      // Older steps that were jumped over have nothing to fade from.
      if (glow.step !== newest && glow.step <= this.newest) continue;
      const key = `${String(glow.step)} ${String(glow.id)}`;
      const old = this.lit.get(key);
      this.lit.set(key, { glow, start: old?.start ?? now });
    }
    if (newest !== this.newest) {
      const latest = glows.filter((g) => g.step === newest).map((g) => g.id);
      this.named = now - this.setAt > RUSH_MS && latest.length <= MOST_NAMED ? latest : [];
      this.setAt = now;
    }
    this.newest = newest;
  }

  /** Every lit change, oldest first. Without `motion` only the newest step is marked. */
  at(now: number, motion: boolean): Lit[] {
    const out: Lit[] = [];
    for (const { glow, start } of this.lit.values()) {
      const t = motion ? Math.max(0, (now - start) / GLOW_MS) : 1;
      const newest = glow.step === this.newest;
      if (t >= 1 && !newest) continue;
      const { id, change } = glow;
      out.push({
        id,
        change,
        newest,
        light: t < 0.5 ? between(t, 0, 0.5, 1, 0.9) : between(t, 0.5, 1, 0.9, 0),
        halo: t < 0.12 ? between(t, 0, 0.12, 0, 1) : between(t, 0.12, 1, 1, 0) ** 0.8,
        spread: t < 0.12 ? between(t, 0, 0.12, 0.3, 1) : between(t, 0.12, 1, 1, 1.35),
        wave: between(t, 0, 0.6, 1, 0),
        reach: between(Math.sqrt(t), 0, 1, 0.6, 2.4),
      });
    }
    return out;
  }

  /** Whether any is still fading. */
  fading(now: number): boolean {
    for (const { start } of this.lit.values()) if (now - start < GLOW_MS) return true;
    return false;
  }
}
