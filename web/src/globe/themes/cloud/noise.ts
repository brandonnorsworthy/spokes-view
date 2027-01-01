// The billows carved into the cloud: a small block of noise that repeats. Pure: no three.js.

/** No billow in red, nor a finer one in green, is ever higher than this. */
export const MOST = { big: 0.93, small: 0.945 };

/** Tiling noise, `n` a side: billows (rounded lumps) in red, finer ones in green, smooth in blue. */
export function billows(n: number): Uint8Array<ArrayBuffer> {
  let seed = 4177;
  const roll = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
  /** Nearness to scattered points, `cells` a side: 1 on a point, falling to 0. */
  const lumps = (cells: number): Float32Array => {
    const pts = Float32Array.from({ length: cells ** 3 * 3 }, roll);
    const out = new Float32Array(n ** 3);
    for (let z = 0; z < n; z++)
      for (let y = 0; y < n; y++)
        for (let x = 0; x < n; x++) {
          const [px, py, pz] = [(x / n) * cells, (y / n) * cells, (z / n) * cells];
          const [ix, iy, iz] = [Math.floor(px), Math.floor(py), Math.floor(pz)];
          let best = 9;
          for (let c = 0; c < 27; c++) {
            const [ox, oy, oz] = [
              ix + (c % 3) - 1,
              iy + (Math.floor(c / 3) % 3) - 1,
              iz + Math.floor(c / 9) - 1,
            ];
            const k =
              (((((oz + cells) % cells) * cells + ((oy + cells) % cells)) * cells +
                ((ox + cells) % cells)) *
                3) |
              0;
            const d =
              (ox + (pts[k] as number) - px) ** 2 +
              (oy + (pts[k + 1] as number) - py) ** 2 +
              (oz + (pts[k + 2] as number) - pz) ** 2;
            if (d < best) best = d;
          }
          out[(z * n + y) * n + x] = Math.max(0, 1 - Math.sqrt(best));
        }
    return out;
  };
  const smooth = (cells: number): Float32Array => {
    const pts = Float32Array.from({ length: cells ** 3 }, roll);
    const ease = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);
    const g = (x: number, y: number, z: number): number =>
      pts[((z % cells) * cells + (y % cells)) * cells + (x % cells)] as number;
    const out = new Float32Array(n ** 3);
    for (let z = 0; z < n; z++)
      for (let y = 0; y < n; y++)
        for (let x = 0; x < n; x++) {
          const [px, py, pz] = [(x / n) * cells, (y / n) * cells, (z / n) * cells];
          const [i, j, k] = [Math.floor(px), Math.floor(py), Math.floor(pz)];
          const [u, v, w] = [ease(px - i), ease(py - j), ease(pz - k)];
          const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
          out[(z * n + y) * n + x] = mix(
            mix(mix(g(i, j, k), g(i + 1, j, k), u), mix(g(i, j + 1, k), g(i + 1, j + 1, k), u), v),
            mix(
              mix(g(i, j, k + 1), g(i + 1, j, k + 1), u),
              mix(g(i, j + 1, k + 1), g(i + 1, j + 1, k + 1), u),
              v,
            ),
            w,
          );
        }
    return out;
  };
  const [a, b, c, d] = [lumps(4), lumps(8), lumps(16), smooth(4)];
  const e = smooth(9);
  const out = new Uint8Array(n ** 3 * 4);
  for (let k = 0; k < n ** 3; k++) {
    out[k * 4] =
      255 * Math.min(1, (a[k] as number) * 0.62 + (b[k] as number) * 0.28 + (c[k] as number) * 0.1);
    out[k * 4 + 1] = 255 * Math.min(1, (b[k] as number) * 0.6 + (c[k] as number) * 0.4);
    out[k * 4 + 2] = 255 * ((d[k] as number) * 0.65 + (e[k] as number) * 0.35);
    out[k * 4 + 3] = 255;
  }
  return out;
}
