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
  /** Other places it may go, best first, when its own is taken. */
  spots?: readonly { x: number; y: number }[];
}

/** A label's place: its middle and its size. */
type Box = Pick<LabelWish, "x" | "y" | "width" | "height">;

const touching = (a: Box, b: Box): boolean =>
  Math.abs(a.x - b.x) < (a.width + b.width) / 2 + 8 &&
  Math.abs(a.y - b.y) < (a.height + b.height) / 2 + 5;

/**
 * The labels that fit: best ranked first, none over another, at most `most` besides `always`. They
 * keep off `core` where they can; those on the far side, which it lies in front of, always do.
 */
export function placeLabels(
  wishes: readonly LabelWish[],
  most: number,
  core: Box | null = null,
): LabelWish[] {
  const out: LabelWish[] = [];
  for (const w of [...wishes].sort((a, b) => a.rank - b.rank)) {
    if (w.always) {
      out.push(w);
      continue;
    }
    if (out.length >= most) continue;
    const size = { width: w.width, height: w.height };
    const free = [{ x: w.x, y: w.y }, ...(w.spots ?? [])].filter(
      (spot) => !out.some((o) => touching(o, { ...spot, ...size })),
    );
    const clear = core ? free.find((spot) => !touching(core, { ...spot, ...size })) : free[0];
    const place = clear ?? (w.far ? undefined : free[0]);
    if (place) out.push({ ...w, ...place });
  }
  return out;
}
