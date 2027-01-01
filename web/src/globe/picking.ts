// Which node is under the pointer, and which nodes get a label. Pure.

export interface Drawn {
  id: number;
  x: number;
  y: number;
  depth: number;
  /** Radius on screen, pixels. */
  r: number;
}

/** The node at (x, y): the nearest one whose ball covers it, else the closest within `slop`. */
export function pick(nodes: readonly Drawn[], x: number, y: number, slop: number): number | null {
  let over: Drawn | null = null;
  let near: { node: Drawn; miss: number } | null = null;
  for (const n of nodes) {
    const miss = Math.hypot(n.x - x, n.y - y) - n.r;
    if (miss <= 0) {
      if (!over || n.depth < over.depth) over = n;
    } else if (miss <= slop && (!near || miss < near.miss)) near = { node: n, miss };
  }
  return (over ?? near?.node)?.id ?? null;
}

export interface LabelWish {
  id: number;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Lower is placed first. */
  rank: number;
  /** Shown even over another label (hovered, selected). */
  always: boolean;
  /** Its node is on the far side: drawn fainter. */
  far?: boolean;
}

/** The labels that fit: best ranked first, none over another, at most `most` besides `always`. */
export function placeLabels(wishes: readonly LabelWish[], most: number): LabelWish[] {
  const out: LabelWish[] = [];
  for (const w of [...wishes].sort((a, b) => a.rank - b.rank)) {
    if (!w.always) {
      if (out.length >= most) continue;
      const hit = out.some(
        (o) =>
          Math.abs(o.x - w.x) < (o.width + w.width) / 2 + 2 &&
          Math.abs(o.y - w.y) < (o.height + w.height) / 2 + 1,
      );
      if (hit) continue;
    }
    out.push(w);
  }
  return out;
}
