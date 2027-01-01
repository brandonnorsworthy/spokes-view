// What lies behind the globe: a soft nebula in the area colours, worked out once in code, and the
// places of the stars and dust. Pure.
import type { Vec3 } from "../../layout3d";

export interface Cloud {
  /** Direction from the core. */
  out: Vec3;
  /** Linear red, green and blue. */
  tint: readonly number[];
}

/** A repeatable stream of numbers from 0 to 1. */
export function dice(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

const table = ((): Float32Array => {
  const roll = dice(7321);
  return Float32Array.from({ length: 4096 }, roll);
})();
const at = (x: number, y: number, z: number): number =>
  table[(x * 73 + y * 179 + z * 283) & 4095] as number;

/** Smooth value noise, 0 to 1. */
function noise(x: number, y: number, z: number): number {
  const [i, j, k] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  const ease = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);
  const [u, v, w] = [ease(x - i), ease(y - j), ease(z - k)];
  const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
  const plane = (kk: number): number =>
    mix(mix(at(i, j, kk), at(i + 1, j, kk), u), mix(at(i, j + 1, kk), at(i + 1, j + 1, kk), u), v);
  return mix(plane(k), plane(k + 1), w);
}

function clouds(x: number, y: number, z: number, octaves: number): number {
  let [sum, size, most] = [0, 1, 0];
  for (let o = 0; o < octaves; o++) {
    const f = 2.03 ** o;
    sum += noise(x * f + o * 17, y * f + o * 31, z * f) * size;
    most += size;
    size *= 0.5;
  }
  return sum / most;
}

/**
 * Red, green, blue, 1 per pixel of a picture wrapped round the whole scene (`height` rows, twice
 * as wide). Each cloud glows on its own side.
 */
export function nebula(height: number, base: readonly number[], parts: readonly Cloud[]): number[] {
  const width = height * 2;
  // Deeper than the nodes' own colours: where several meet they would otherwise turn grey.
  const deep = parts.map(({ out, tint }) => ({
    out,
    tint: tint.map(
      (v, c) => Math.max(0, v - 0.8 * Math.min(...tint)) * 0.7 + ([0.1, 0.13, 0.42][c] as number),
    ),
  }));
  const out = new Array<number>(width * height * 4);
  for (let row = 0; row < height; row++) {
    const rise = ((row + 0.5) / height - 0.5) * Math.PI;
    for (let column = 0; column < width; column++) {
      const turn = ((column + 0.5) / width - 0.5) * 2 * Math.PI;
      // The same way round as three's equirectUV.
      const x = Math.cos(rise) * Math.cos(turn);
      const y = Math.sin(rise);
      const z = Math.cos(rise) * Math.sin(turn);
      const bend = clouds(x * 1.4 + 9, y * 1.4, z * 1.4, 2) * 1.6;
      const body = clouds(x * 2 + bend, y * 2.6 + bend, z * 2 + 5, 5);
      const thick = Math.max(0, body - 0.4) * 2.6;
      const lanes = 0.55 + 0.45 * clouds(x * 5 + 3, y * 5 + bend, z * 5, 3);
      const rgb = [0, 0, 0];
      for (const { out: o, tint } of deep) {
        const near = Math.max(0, (x * o.x + y * o.y + z * o.z + 0.1) / 1.1) ** 3;
        for (let c = 0; c < 3; c++) rgb[c] = (rgb[c] as number) + (tint[c] as number) * near;
      }
      const i = (row * width + column) * 4;
      for (let c = 0; c < 3; c++)
        out[i + c] =
          (base[c] as number) +
          (rgb[c] as number) * (0.0025 + thick * thick * thick * lanes * 0.055);
      out[i + 3] = 1;
    }
  }
  return out;
}

/** Stars far outside and a little dust among the nodes: x, y, z and size for each. */
export function starField(count: number): Float32Array {
  const roll = dice(4211);
  const out = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const dust = i % 5 === 0;
    const up = roll() * 2 - 1;
    const turn = roll() * 2 * Math.PI;
    const away = dust ? 6 + roll() * 20 : 55 + roll() * 45;
    const flat = Math.sqrt(1 - up * up);
    // Mostly small: a few bright ones make the depth.
    const size = dust ? 0.012 + roll() * 0.014 : 0.06 + roll() ** 6 * 0.22;
    out.set([Math.cos(turn) * flat * away, up * away, Math.sin(turn) * flat * away, size], i * 4);
  }
  return out;
}
