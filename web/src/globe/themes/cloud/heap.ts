// What the cloud is made of for a tree: its heaps of vapour, the threads between them and the
// lights inside. Pure: no three.js.
import type { Rank } from "../kit";
import type { Vec3 } from "../../layout3d";
import type { Lamp, Puff, Wisp } from "./bake";

/** A node where it will come to rest. Parents come first. */
export interface Seed extends Vec3 {
  id: number;
  parent: number;
  rank: Rank;
  weight: number;
  /** Its own light: status and priority. */
  glow: number;
  /** Faded back by a filter. */
  faded: boolean;
  rgb: readonly number[];
}

export interface Heap {
  half: number;
  puffs: Puff[];
  wisps: Wisp[];
  lamps: Lamp[];
}

const BODY: Record<Rank, number> = { root: 1.5, area: 1.25, epic: 0.95, parent: 0.86, leaf: 0.62 };
const LAMP: Record<Rank, number> = { root: 1.3, area: 1.3, epic: 0.62, parent: 0.34, leaf: 0.16 };

/** Radius of a node's own vapour. */
export const bodyOf = (rank: Rank, weight: number): number =>
  BODY[rank] * (rank === "leaf" ? 1 : 1 + Math.log2(weight) * 0.035);

function dice(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/**
 * Big soft volumes, one over each branch, heaped with billows on top and flat underneath. A single
 * to-do only swells the cloud it belongs to; whole branches run together.
 */
function puffsOf(seeds: readonly Seed[]): Puff[] {
  const out: Puff[] = [];
  const kids: Seed[][] = seeds.map(() => []);
  seeds.forEach((n, i) => {
    if (n.parent !== i) kids[n.parent]?.push(n);
  });
  seeds.forEach((n, i) => {
    const roll = dice(n.id * 7919 + 13);
    roll();
    const own = bodyOf(n.rank, n.weight);
    const thick = n.faded ? 0.55 : 1;
    if (n.rank === "leaf") {
      out.push({ x: n.x, y: n.y + 0.06, z: n.z, r: own, d: 0.42 * thick, base: 0.6 });
      return;
    }
    // The branch's middle and how far its own children reach.
    const near = kids[i] ?? [];
    const mid = { x: n.x, y: n.y, z: n.z };
    for (const q of near) {
      mid.x += (q.x - n.x) / (near.length + 1);
      mid.y += (q.y - n.y) / (near.length + 1);
      mid.z += (q.z - n.z) / (near.length + 1);
    }
    const reach =
      near.reduce((a, q) => a + Math.hypot(q.x - mid.x, q.y - mid.y, q.z - mid.z), 0) /
      Math.max(1, near.length);
    const r = Math.min(2.1, own + (n.rank === "root" ? 0 : reach * 0.42));
    out.push({ ...mid, r: r * 1.15, d: 0.62 * thick, base: 0.5 });
    const heaps = Math.round(7 + r * 7);
    for (let k = 0; k < heaps; k++) {
      const turn = roll() * 2 * Math.PI;
      const far = Math.sqrt(roll());
      const up = roll() * (1 - far * far * 0.75);
      out.push({
        x: mid.x + Math.cos(turn) * far * r * 0.95,
        y: mid.y + up * r * 0.85 - 0.05,
        z: mid.z + Math.sin(turn) * far * r * 0.95,
        r: r * (0.3 + roll() * 0.3) * (1.12 - far * 0.4),
        d: 0.8 * thick,
        base: 0.62,
      });
    }
  });
  return out;
}

export function heap(seeds: readonly Seed[]): Heap {
  const wisps: Wisp[] = [];
  const lamps: Lamp[] = [];
  let far = 2;
  seeds.forEach((n, i) => {
    far = Math.max(far, Math.hypot(n.x, n.y, n.z));
    const on = LAMP[n.rank] * (0.8 + n.glow * 1.7) * (n.faded ? 0.12 : 1);
    lamps.push({
      x: n.x,
      y: n.y,
      z: n.z,
      rgb: n.rgb.map((v) => v * on),
      reach: (n.rank === "leaf" ? 0.9 : bodyOf(n.rank, n.weight) * 2) + (n.glow > 0.5 ? 0.9 : 0),
    });
    const a = seeds[n.parent];
    if (!a || n.parent === i) return;
    const first = n.parent === 0;
    wisps.push({
      a: { x: a.x, y: a.y, z: a.z },
      b: { x: n.x, y: n.y, z: n.z },
      r: first ? 0.42 : n.weight > 8 ? 0.36 : 0.28,
      d: first ? 0.5 : 0.4,
    });
    const rgb = n.rgb.map((v) => v * (n.faded ? 0.012 : 0.1));
    const count = Math.ceil(Math.hypot(a.x - n.x, a.y - n.y, a.z - n.z) / 0.45);
    for (let k = 1; k < count; k++) {
      const t = k / count;
      lamps.push({
        x: a.x + (n.x - a.x) * t,
        y: a.y + (n.y - a.y) * t,
        z: a.z + (n.z - a.z) * t,
        rgb,
        reach: 0.6,
      });
    }
  });
  return { half: far + 1.9, puffs: puffsOf(seeds), wisps, lamps };
}

/** A number that is another one whenever the cloud has to be made anew. */
export function shapeKey(seeds: readonly Seed[]): number {
  let h = 2166136261;
  const add = (v: number): void => {
    h = Math.imul(h ^ (v | 0), 16777619);
  };
  for (const n of seeds) {
    add(n.id);
    add(n.parent);
    for (const v of [n.x, n.y, n.z]) add(v * 1000);
    add(n.rank.charCodeAt(0) * 31 + n.rank.length);
    add(n.glow * 100 + (n.faded ? 1000 : 0));
    for (const v of n.rgb) add(v * 255);
  }
  return h >>> 0;
}
