// Which balls each ball has near it and between it and the lamp: what its shadows, its contact
// shading and its reflections are worked out from. Pure: no three.js.
import type { Vec3 } from "../../layout3d";

export interface Ball extends Vec3 {
  size: number;
}

/** The `room` best of what is offered, best first. */
class Best {
  readonly ids: number[] = [];
  private readonly scores: number[] = [];
  constructor(private readonly room: number) {}
  offer(id: number, score: number): void {
    const { ids, scores, room } = this;
    if (ids.length === room && score <= (scores[room - 1] as number)) return;
    let k = Math.min(ids.length, room - 1);
    for (; k > 0 && (scores[k - 1] as number) < score; k--) {
      ids[k] = ids[k - 1] as number;
      scores[k] = scores[k - 1] as number;
    }
    ids[k] = id;
    scores[k] = score;
  }
}

/** The balls that take up most of the view from ball `i`, and those that hide most of the lamp. */
export function around(
  balls: readonly Ball[],
  i: number,
  lamp: Vec3,
  near: number,
  shade: number,
): { near: number[]; shade: number[] } {
  const p = balls[i] as Ball;
  const close = new Best(near);
  const above = new Best(shade);
  balls.forEach((q, j) => {
    if (j === i || q.size <= 0) return;
    const [dx, dy, dz] = [q.x - p.x, q.y - p.y, q.z - p.z];
    const d2 = dx * dx + dy * dy + dz * dz;
    const d = Math.sqrt(d2) || 1e-6;
    close.offer(j, q.size / d);
    const along = dx * lamp.x + dy * lamp.y + dz * lamp.z;
    if (along <= 0) return;
    const miss = Math.sqrt(Math.max(0, d2 - along * along));
    const s = (q.size - Math.max(0, miss - p.size - q.size)) / along;
    if (s > 0.01) above.offer(j, s);
  });
  return { near: close.ids, shade: above.ids };
}

/** The balls' shadows on the floor, `n` a side over `spread` each way: 255 is full light. */
export function floorShadow(
  balls: readonly Ball[],
  floorY: number,
  spread: number,
  lamp: Vec3,
  n: number,
): Uint8Array<ArrayBuffer> {
  const sum = new Float32Array(n * n);
  const cell = (2 * spread) / n;
  for (const p of balls) {
    if (p.size <= 0) continue;
    // Spread by how high it hangs.
    const rise = p.y - floorY;
    const [x, z] = [p.x - (lamp.x / lamp.y) * rise, p.z - (lamp.z / lamp.y) * rise];
    const r = p.size + rise * 0.14;
    const on = (p.size * p.size) / (r * r);
    const [cx, cz, cr] = [(x + spread) / cell, (z + spread) / cell, (r * 1.7) / cell];
    for (let j = Math.max(0, Math.floor(cz - cr)); j <= Math.min(n - 1, cz + cr); j++)
      for (let i = Math.max(0, Math.floor(cx - cr)); i <= Math.min(n - 1, cx + cr); i++) {
        const q = ((i + 0.5 - cx) ** 2 + (j + 0.5 - cz) ** 2) / (cr * cr);
        if (q < 1) sum[j * n + i] = (sum[j * n + i] as number) + on * (1 - q) ** 2;
      }
  }
  const out = new Uint8Array(n * n * 4);
  sum.forEach((s, k) => (out[k * 4] = Math.round(255 * Math.exp(-s * 1.5))));
  return out;
}
