// The cloud's shape and light, worked out once into small 3D pictures the shader walks through.
// Pure: no three.js.
import type { Vec3 } from "../../layout3d";

export interface Puff extends Vec3 {
  r: number;
  /** How thick it is in the middle. */
  d: number;
  /** Height of the flat underside below its middle, as a part of `r`. */
  base: number;
}
/** A thread of vapour between two places. */
export interface Wisp {
  a: Vec3;
  b: Vec3;
  r: number;
  d: number;
}
/** A light in the cloud: colour, strength and how far it reaches. */
export interface Lamp extends Vec3 {
  rgb: readonly number[];
  reach: number;
}

export interface Bake {
  /** Density, sunlight that gets there, open sky above, distance to the nearest vapour. */
  shape: Uint8Array<ArrayBuffer>;
  /** Square root of the lamps' light; alpha unused. */
  glow: Uint8Array<ArrayBuffer>;
}

/** Density above this counts as vapour when distances are measured. */
const SOME = 0.02;
/** Distances are stored in voxels, this many at most. */
export const FAR = 24;

/**
 * `n` voxels a side over a box of `half` to each side, and `m` for the lamps' light, which is soft
 * anyway; `sun` points at the sun.
 */
export function bake(
  n: number,
  m: number,
  half: number,
  puffs: readonly Puff[],
  wisps: readonly Wisp[],
  lamps: readonly Lamp[],
  sun: Vec3,
): Bake {
  const cell = (2 * half) / n;
  const all = n * n * n;
  const dens = new Float32Array(all);
  const at = (v: number): number => (v + half) / cell - 0.5;
  const lo = (v: number): number => Math.max(0, Math.ceil(v));
  const hi = (v: number): number => Math.min(n - 1, Math.floor(v));

  for (const p of puffs) {
    const [cx, cy, cz, r] = [at(p.x), at(p.y), at(p.z), p.r / cell];
    for (let z = lo(cz - r); z <= hi(cz + r); z++)
      for (let y = lo(cy - r); y <= hi(cy + r); y++)
        for (let x = lo(cx - r); x <= hi(cx + r); x++) {
          // Squeezed below the middle: clouds end flat where the air is warm enough.
          const dy = y < cy ? (y - cy) / p.base : y - cy;
          const q = ((x - cx) ** 2 + dy ** 2 + (z - cz) ** 2) / (r * r);
          if (q < 1)
            dens[(z * n + y) * n + x] = (dens[(z * n + y) * n + x] as number) + p.d * (1 - q) ** 2;
        }
  }
  for (const w of wisps) {
    const d = { x: w.b.x - w.a.x, y: w.b.y - w.a.y, z: w.b.z - w.a.z };
    const long = Math.hypot(d.x, d.y, d.z) || 1;
    // Round beads close together make the thread; each only touches its own few voxels.
    const beads = Math.max(2, Math.ceil(long / (w.r * 0.5)));
    for (let i = 0; i <= beads; i++) {
      const t = i / beads;
      const thin = 1 - 0.35 * Math.sin(Math.PI * t);
      const r = (w.r * thin) / cell;
      const [cx, cy, cz] = [at(w.a.x + d.x * t), at(w.a.y + d.y * t), at(w.a.z + d.z * t)];
      for (let z = lo(cz - r); z <= hi(cz + r); z++)
        for (let y = lo(cy - r); y <= hi(cy + r); y++)
          for (let x = lo(cx - r); x <= hi(cx + r); x++) {
            const q = ((x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2) / (r * r);
            const k = (z * n + y) * n + x;
            if (q < 1) dens[k] = Math.max(dens[k] as number, w.d * thin * (1 - q));
          }
    }
  }

  // Sunlight: layer by layer from the top, each asking the layer it came through.
  const sunny = new Float32Array(all);
  const open = new Float32Array(all);
  const [sx, sz] = [sun.x / sun.y, sun.z / sun.y];
  const stepLong = Math.hypot(sx, 1, sz) * cell;
  const clampAt = (v: number): number => Math.min(n - 1.001, Math.max(0, v));
  for (let y = n - 2; y >= 0; y--)
    for (let z = 0; z < n; z++)
      for (let x = 0; x < n; x++) {
        const k = (z * n + y) * n + x;
        const here = Math.min(1, dens[k] as number);
        const [fx, fz] = [clampAt(x + sx), clampAt(z + sz)];
        const [i, j] = [Math.floor(fx), Math.floor(fz)];
        const [u, v] = [fx - i, fz - j];
        const up = (j * n + y + 1) * n + i;
        const through = (t: Float32Array): number =>
          ((t[up] as number) * (1 - u) + (t[up + 1] as number) * u) * (1 - v) +
          ((t[up + n * n] as number) * (1 - u) + (t[up + n * n + 1] as number) * u) * v;
        sunny[k] = through(sunny) + here * stepLong;
        // The sky's light comes from all over, so it spreads as it falls.
        const b = (z * n + y + 1) * n + x;
        const left = open[b - (x > 1 ? 2 : 0)] as number;
        const right = open[b + (x < n - 2 ? 2 : 0)] as number;
        const front = open[b - (z > 1 ? 2 * n * n : 0)] as number;
        const rear = open[b + (z < n - 2 ? 2 * n * n : 0)] as number;
        open[k] = ((open[b] as number) * 2 + left + right + front + rear) / 6 + here * cell;
      }

  // Distance to the nearest vapour, so the walk can leap over clear air.
  const far = new Float32Array(all);
  for (let k = 0; k < all; k++) far[k] = (dens[k] as number) > SOME ? 0 : FAR;
  const near = (k: number, j: number, d: number): void => {
    const v = (far[j] as number) + d;
    if (v < (far[k] as number)) far[k] = v;
  };
  for (let z = 1; z < n; z++)
    for (let y = 1; y < n - 1; y++)
      for (let x = 1; x < n - 1; x++) {
        const k = (z * n + y) * n + x;
        near(k, k - 1, 1);
        near(k, k - n, 1);
        near(k, k - n * n, 1);
        near(k, k - n - 1, 1.41);
        near(k, k - n + 1, 1.41);
        near(k, k - n * n - 1, 1.41);
        near(k, k - n * n + 1, 1.41);
        near(k, k - n * n - n, 1.41);
        near(k, k - n * n + n, 1.41);
      }
  for (let z = n - 2; z >= 0; z--)
    for (let y = n - 2; y > 0; y--)
      for (let x = n - 2; x > 0; x--) {
        const k = (z * n + y) * n + x;
        near(k, k + 1, 1);
        near(k, k + n, 1);
        near(k, k + n * n, 1);
        near(k, k + n + 1, 1.41);
        near(k, k + n - 1, 1.41);
        near(k, k + n * n + 1, 1.41);
        near(k, k + n * n - 1, 1.41);
        near(k, k + n * n + n, 1.41);
        near(k, k + n * n - n, 1.41);
      }

  const light = new Float32Array(m ** 3 * 3);
  const wide = (2 * half) / m;
  const spot = (v: number): number => (v + half) / wide - 0.5;
  const last = (v: number): number => Math.min(m - 1, Math.floor(v));
  for (const l of lamps) {
    const [cx, cy, cz, r] = [spot(l.x), spot(l.y), spot(l.z), l.reach / wide];
    for (let z = lo(cz - r); z <= last(cz + r); z++)
      for (let y = lo(cy - r); y <= last(cy + r); y++)
        for (let x = lo(cx - r); x <= last(cx + r); x++) {
          const q = ((x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2) / (r * r);
          if (q >= 1) continue;
          const on = (1 - q) ** 2 / (1 + q * 14);
          const k = ((z * m + y) * m + x) * 3;
          for (let c = 0; c < 3; c++)
            light[k + c] = (light[k + c] as number) + on * (l.rgb[c] as number);
        }
  }

  const shape = new Uint8Array(all * 4);
  const glow = new Uint8Array(m ** 3 * 4);
  for (let k = 0; k < all; k++) {
    shape[k * 4] = Math.min(255, (dens[k] as number) * 127.5);
    shape[k * 4 + 1] = 255 * Math.exp(-(sunny[k] as number) * 0.5);
    shape[k * 4 + 2] = 255 * Math.exp(-(open[k] as number) * 0.34);
    shape[k * 4 + 3] = ((far[k] as number) / FAR) * 255;
  }
  for (let k = 0; k < m ** 3; k++) {
    // Many lamps together roll off as one, so they never lose their colour to a clip.
    const peak = Math.max(...light.subarray(k * 3, k * 3 + 3));
    const kept = 1 / (1 + peak * 0.5);
    for (let c = 0; c < 3; c++)
      glow[k * 4 + c] = 255 * Math.sqrt((light[k * 3 + c] as number) * kept * 0.5);
  }
  return { shape, glow };
}
