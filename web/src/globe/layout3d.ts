// Where every node sits on the globe. Pure: the same tree always gives the same places.
//
// The root is the core. Each of its children gets a region of the sphere sized by the square
// root of its node count, so one huge area cannot swallow the globe. Inside a region every
// branch gets its own smaller patch, and a node's depth is its distance from the core. First
// guesses come from node ids, not from the order or size of siblings, so a small change to the
// tree moves few nodes.

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Node3d extends Vec3 {
  id: number;
  parent: number | null;
  depth: number;
  /** Radius of its sphere. */
  size: number;
  /** Nodes in its branch, itself included. */
  weight: number;
}

export interface Layout3d {
  /** Parents before children. */
  nodes: Node3d[];
  byId: Map<number, Node3d>;
  /** Distance of the furthest node from the core. */
  radius: number;
}

export const CORE_SIZE = 1.1;
/** Clear space between two nodes. */
export const GAP = 0.15;
const INNER = 2;
const OUTER = 11.5;
const DEPTH_STEP = 0.8;
/** Above this many nodes the globe grows, so the spacing holds. */
const ROOMY = 1200;
/** The largest part of the globe one region may take while there are others. */
export const MAX_SHARE = 0.5;
const GOLDEN = 0.618033988749895;
const PLASTIC = 0.754877666246693;

interface Branch {
  id: number;
  parent: number | null;
  depth: number;
  weight: number;
  kids: Branch[];
}

/** A direction from the core and the two axes across it. */
interface Frame {
  out: Vec3;
  u: Vec3;
  v: Vec3;
}

const fract = (n: number): number => n - Math.floor(n);
const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
function unit(a: Vec3): Vec3 {
  const l = Math.hypot(a.x, a.y, a.z) || 1;
  return { x: a.x / l, y: a.y / l, z: a.z / l };
}
const sum = (a: Vec3, ka: number, b: Vec3, kb: number): Vec3 => ({
  x: a.x * ka + b.x * kb,
  y: a.y * ka + b.y * kb,
  z: a.z * ka + b.z * kb,
});

/** Distance from the core at `depth` (the core itself is 0), before the globe grows. */
export function depthRadius(depth: number): number {
  if (depth === 0) return 0;
  return INNER + ((OUTER - INNER) * (1 - DEPTH_STEP ** depth)) / (1 - DEPTH_STEP ** 10);
}

/** How much the globe grows to hold `count` nodes. */
export const globeScale = (count: number): number => Math.sqrt(Math.max(1, count / ROOMY));

export function nodeSize(depth: number, weight: number): number {
  if (depth === 0) return CORE_SIZE;
  const own = weight > 1 ? 0.12 + 0.034 * Math.log2(weight) : 0.1;
  return depth === 1 ? Math.max(0.24, own * 1.25) : own;
}

function grow(
  rootId: number,
  childrenOf: (id: number) => readonly number[],
  ownWeight: (id: number) => number,
): { root: Branch; all: Branch[] } {
  const root: Branch = { id: rootId, parent: null, depth: 0, weight: 1, kids: [] };
  const all: Branch[] = [];
  const seen = new Set([rootId]);
  const stack = [root];
  for (let b = stack.pop(); b; b = stack.pop()) {
    all.push(b);
    for (const id of childrenOf(b.id)) {
      if (seen.has(id)) continue;
      seen.add(id);
      b.kids.push({ id, parent: b.id, depth: b.depth + 1, weight: ownWeight(id), kids: [] });
    }
    for (let i = b.kids.length - 1; i >= 0; i--) stack.push(b.kids[i] as Branch);
  }
  // Children come after their parent, so walking back adds every branch up.
  for (let i = all.length - 1; i >= 0; i--) {
    const b = all[i] as Branch;
    for (const k of b.kids) b.weight += k.weight;
    b.kids.sort((p, q) => p.id - q.id);
  }
  return { root, all };
}

/** Each region's part of the globe, by the square root of its node count. */
export function regionShares(weights: readonly number[]): number[] {
  const roots = weights.map(Math.sqrt);
  const total = roots.reduce((a, b) => a + b, 0);
  const most = weights.length > 1 ? MAX_SHARE : 1;
  return roots.map((r) => Math.min(most, r / total));
}

/** Half-angle of a cap covering `part` of the sphere. */
const capAngle = (part: number): number => Math.acos(Math.max(-1, 1 - 2 * part));

/** Spreads the root's children over the sphere: each starts where its id says, then they push. */
function placeRegions(kids: readonly Branch[], shares: readonly number[]): Vec3[] {
  const places = kids.map((k) => {
    const z = 1 - 2 * fract(0.5 + k.id * PLASTIC);
    const turn = 2 * Math.PI * fract(k.id * GOLDEN);
    const across = Math.sqrt(1 - z * z);
    return { x: across * Math.cos(turn), y: z, z: across * Math.sin(turn) };
  });
  if (kids.length < 2) return places;
  const reach = shares.map((s) => capAngle(s * 0.95));
  const rounds = Math.min(120, Math.ceil(400_000 / kids.length ** 2));
  for (let round = 0; round < rounds; round++) {
    for (let i = 0; i < places.length; i++) {
      for (let j = i + 1; j < places.length; j++) {
        const a = places[i] as Vec3;
        const b = places[j] as Vec3;
        const between = Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
        const over = (reach[i] as number) + (reach[j] as number) - between;
        if (over <= 0) continue;
        const away = unit(sum(a, 1, b, -1));
        // The smaller region gives way, so a new leaf under the root does not turn the globe.
        const [p, q] = [(shares[i] as number) ** 2, (shares[j] as number) ** 2];
        const heavy = p / (p + q);
        places[i] = unit(sum(a, 1, away, over * 0.5 * (1 - heavy)));
        places[j] = unit(sum(b, 1, away, -over * 0.5 * heavy));
      }
    }
  }
  return places;
}

/** Children's patches inside a patch of half-angle `angle`: flat offsets and half-angles. */
function placeBranches(
  kids: readonly Branch[],
  angle: number,
): { x: number; y: number; r: number }[] {
  // Softened, so a big branch leaves its small siblings some room.
  const need = kids.map((k) => k.weight ** 0.85);
  const total = need.reduce((a, b) => a + b, 0);
  let before = 0;
  const spots = kids.map((k, i) => {
    const part = (need[i] as number) / total;
    const r = angle * Math.sqrt(part) * (0.8 + 0.2 * part);
    // An only child steps aside a little, or it would sit right behind its parent.
    const out = kids.length === 1 ? 0.05 : Math.sqrt(before + part / 2) * (1 - part) * (angle - r);
    before += part;
    const turn = 2 * Math.PI * fract(k.id * GOLDEN);
    return { x: out * Math.cos(turn), y: out * Math.sin(turn), r };
  });
  if (spots.length < 2 || spots.length > 80) return spots;
  for (let round = 0; round < 24; round++) {
    for (let i = 0; i < spots.length; i++) {
      const a = spots[i] as (typeof spots)[number];
      for (let j = i + 1; j < spots.length; j++) {
        const b = spots[j] as (typeof spots)[number];
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const d = Math.hypot(dx, dy) || 1e-6;
        const over = a.r + b.r - d;
        if (over <= 0) continue;
        const heavy = a.r / (a.r + b.r);
        const push = (over * 0.5) / d;
        a.x += dx * push * (1 - heavy);
        a.y += dy * push * (1 - heavy);
        b.x -= dx * push * heavy;
        b.y -= dy * push * heavy;
      }
      const out = Math.hypot(a.x, a.y);
      const most = Math.max(0, angle - a.r);
      if (out > most) {
        a.x *= most / out;
        a.y *= most / out;
      }
    }
  }
  return spots;
}

/** Turns a frame toward the flat offset (x, y), in radians, without spinning it. */
function lean(f: Frame, x: number, y: number): Frame {
  const angle = Math.hypot(x, y);
  if (angle < 1e-9) return f;
  const side = sum(f.u, x / angle, f.v, y / angle);
  const axis = sum(f.v, x / angle, f.u, -y / angle);
  const out = unit(sum(f.out, Math.cos(angle), side, Math.sin(angle)));
  const across = sum(side, Math.cos(angle), f.out, -Math.sin(angle));
  return {
    out,
    u: unit(sum(across, x / angle, axis, -y / angle)),
    v: unit(sum(across, y / angle, axis, x / angle)),
  };
}

function frameAt(out: Vec3): Frame {
  const helper = Math.abs(out.y) < 0.95 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
  const u = unit(cross(helper, out));
  return { out, u, v: cross(out, u) };
}

/** Pushes nodes apart until each has clear space, keeping every one at its own distance. */
function separate(nodes: Node3d[]): void {
  const n = nodes.length;
  if (n < 3) return;
  const biggest = nodes.slice(1).reduce((m, p) => Math.max(m, p.size), 0);
  const cell = 2 * biggest + GAP;
  const reach = Math.max(...[...new Set(nodes.map((p) => p.depth))].map(depthRadius)) * 2;
  const side = Math.ceil((2 * reach) / cell) + 3;
  const at = (v: number): number => Math.floor((v + reach) / cell) + 1;
  const next = new Int32Array(n);
  const away = nodes.map((p) => Math.hypot(p.x, p.y, p.z));
  for (let round = 0; round < 14; round++) {
    const head = new Map<number, number>();
    for (let i = 1; i < n; i++) {
      const p = nodes[i] as Node3d;
      const key = (at(p.x) * side + at(p.y)) * side + at(p.z);
      next[i] = head.get(key) ?? 0;
      head.set(key, i);
    }
    let moved = false;
    for (let i = 1; i < n; i++) {
      const a = nodes[i] as Node3d;
      const [cx, cy, cz] = [at(a.x), at(a.y), at(a.z)];
      for (let c = 0; c < 27; c++) {
        const key =
          ((cx + (c % 3) - 1) * side + cy + (Math.floor(c / 3) % 3) - 1) * side +
          cz +
          Math.floor(c / 9) -
          1;
        for (let j = head.get(key) ?? 0; j > 0; j = next[j] as number) {
          if (j <= i) continue;
          const b = nodes[j] as Node3d;
          let [dx, dy, dz] = [a.x - b.x, a.y - b.y, a.z - b.z];
          // A little extra, so the last round leaves the full gap.
          const want = a.size + b.size + GAP * 1.25;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 >= want * want) continue;
          let d = Math.sqrt(d2);
          if (d < 1e-4) {
            const turn = 2 * Math.PI * fract(a.id * GOLDEN);
            [dx, dy, dz] = [Math.cos(turn), Math.sin(turn), Math.cos(2 * turn)];
            d = 1;
          }
          const push = ((want - Math.sqrt(d2)) * 0.6) / d;
          const heavy = a.size / (a.size + b.size);
          a.x += dx * push * (1 - heavy);
          a.y += dy * push * (1 - heavy);
          a.z += dz * push * (1 - heavy);
          b.x -= dx * push * heavy;
          b.y -= dy * push * heavy;
          b.z -= dz * push * heavy;
          moved = true;
        }
      }
    }
    for (let i = 1; i < n; i++) {
      const p = nodes[i] as Node3d;
      const k = (away[i] as number) / (Math.hypot(p.x, p.y, p.z) || 1);
      p.x *= k;
      p.y *= k;
      p.z *= k;
    }
    if (!moved) break;
  }
}

/** `ownWeight`: how many nodes' room one takes up by itself. */
export function layoutGlobe(
  rootId: number,
  childrenOf: (id: number) => readonly number[],
  ownWeight: (id: number) => number = () => 1,
): Layout3d {
  const { root, all } = grow(rootId, childrenOf, ownWeight);
  const scale = globeScale(all.length);
  const byId = new Map<number, Node3d>();
  const spots = new Map<Branch, { frame: Frame; angle: number }>();

  const shares = regionShares(root.kids.map((k) => k.weight));
  const places = placeRegions(root.kids, shares);
  root.kids.forEach((k, i) => {
    spots.set(k, {
      frame: frameAt(places[i] as Vec3),
      angle: capAngle((shares[i] as number) * 0.9),
    });
  });

  const nodes = all.map((b) => {
    const spot = spots.get(b);
    const away = depthRadius(b.depth) * scale;
    const out = spot?.frame.out ?? { x: 0, y: 0, z: 0 };
    const node: Node3d = {
      id: b.id,
      parent: b.parent,
      depth: b.depth,
      size: nodeSize(b.depth, b.weight),
      weight: b.weight,
      x: out.x * away,
      y: out.y * away,
      z: out.z * away,
    };
    byId.set(b.id, node);
    if (spot && b.kids.length > 0) {
      const patches = placeBranches(b.kids, spot.angle);
      b.kids.forEach((k, i) => {
        const p = patches[i] as (typeof patches)[number];
        spots.set(k, { frame: lean(spot.frame, p.x, p.y), angle: p.r });
      });
    }
    return node;
  });
  separate(nodes);
  const deepest = all.reduce((m, b) => Math.max(m, b.depth), 0);
  return { nodes, byId, radius: depthRadius(deepest) * scale };
}
