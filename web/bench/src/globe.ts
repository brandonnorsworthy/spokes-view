// A rough sphere layout of the tree. Deterministic; the real one comes in a later step.
import { Vector3 } from "three/webgpu";
import type { TreeResponse } from "../../src/types";

interface Raw {
  id: number;
  parent: number | null;
  area: boolean;
  hot: boolean;
}

export interface GlobeNode {
  parent: number;
  depth: number;
  /** Index of the area it belongs to, 0 upward; picks the colour. */
  area: number;
  isArea: boolean;
  hot: boolean;
  weight: number;
  radius: number;
  position: Vector3;
}

const GOLDEN = Math.PI * (3 - Math.sqrt(5));

export async function realTree(): Promise<Raw[]> {
  const res = await fetch("/api/servers/Home/tree?depth=10");
  if (!res.ok) throw new Error(`tree request failed: ${res.status}`);
  const tree = (await res.json()) as TreeResponse;
  return tree.nodes.map((n) => ({
    id: n.id,
    parent: n.parent,
    area: n.kind === "area",
    hot: n.is_next || n.status === "in_progress",
  }));
}

/** As lopsided as the real tree: ten areas, one with 88% of the nodes. */
export function syntheticTree(count: number): Raw[] {
  let seed = 7;
  const rand = (): number => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const nodes: Raw[] = [{ id: 1, parent: null, area: true, hot: false }];
  const members: number[][] = [];
  for (let a = 0; a < 10; a++) {
    nodes.push({ id: a + 2, parent: 1, area: true, hot: false });
    members.push([a + 2]);
  }
  for (let id = 12; id <= count; id++) {
    const group = members[rand() < 0.88 ? 0 : 1 + Math.floor(rand() * 9)] ?? [];
    // Squaring favours earlier members, which gives a few big branches and some depth.
    const parent = group[Math.floor(rand() ** 1.6 * group.length)] ?? 1;
    nodes.push({ id, parent, area: false, hot: rand() < 0.06 });
    group.push(id);
  }
  return nodes;
}

/** Turns the frame (0,1,0) onto `axis` and returns the direction at (polar, azimuth) in it. */
function around(axis: Vector3, polar: number, azimuth: number): Vector3 {
  const helper = Math.abs(axis.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0);
  const u = new Vector3().crossVectors(helper, axis).normalize();
  const v = new Vector3().crossVectors(axis, u);
  return new Vector3()
    .addScaledVector(axis, Math.cos(polar))
    .addScaledVector(u, Math.sin(polar) * Math.cos(azimuth))
    .addScaledVector(v, Math.sin(polar) * Math.sin(azimuth))
    .normalize();
}

/** Index 0 is the root, at the centre; parents come before their children. */
export function layoutGlobe(raw: Raw[]): GlobeNode[] {
  const children = new Map<number, Raw[]>();
  for (const n of raw) {
    if (n.parent === null) continue;
    const list = children.get(n.parent);
    if (list) list.push(n);
    else children.set(n.parent, [n]);
  }
  const root = raw.find((n) => n.parent === null);
  if (!root) throw new Error("the tree has no root");

  const weights = new Map<number, number>();
  const weigh = (id: number): number => {
    const total = (children.get(id) ?? []).reduce((sum, c) => sum + weigh(c.id), 1);
    weights.set(id, total);
    return total;
  };
  weigh(root.id);

  const nodeScale = Math.min(1, Math.sqrt(900 / raw.length));
  const out: GlobeNode[] = [
    {
      parent: -1,
      depth: 0,
      area: 0,
      isArea: true,
      hot: false,
      weight: weights.get(root.id) ?? 1,
      radius: 1,
      position: new Vector3(),
    },
  ];

  const place = (
    node: Raw,
    parent: number,
    depth: number,
    area: number,
    dir: Vector3,
    cap: number,
  ): void => {
    const index = out.length;
    const weight = weights.get(node.id) ?? 1;
    const base = depth === 1 ? 0.42 : (0.1 + 0.035 * Math.log2(weight)) * nodeScale;
    out.push({
      parent,
      depth,
      area,
      isArea: node.area,
      hot: node.hot,
      weight,
      radius: base,
      position: dir.clone().multiplyScalar(3.2 + 7.5 * (1 - 0.72 ** depth)),
    });
    let before = 0;
    const kids = children.get(node.id) ?? [];
    const total = Math.max(1, weight - 1);
    kids.forEach((kid, i) => {
      const w = weights.get(kid.id) ?? 1;
      const polar = i === 0 ? 0 : cap * Math.sqrt((before + w / 2) / total);
      before += w;
      const kidCap = cap * Math.min(0.9, Math.sqrt(w / total));
      place(kid, index, depth + 1, area, around(dir, polar, i * GOLDEN + depth), kidCap);
    });
  };

  // Regions share the sphere by the square root of their size; the biggest takes the pole.
  const pole = new Vector3(0.35, 0.3, 1).normalize();
  const areas = [...(children.get(root.id) ?? [])].sort(
    (a, b) => (weights.get(b.id) ?? 1) - (weights.get(a.id) ?? 1) || a.id - b.id,
  );
  const share = (n: Raw): number => Math.sqrt(weights.get(n.id) ?? 1);
  const whole = areas.reduce((sum, a) => sum + share(a), 0);
  let before = 0;
  areas.forEach((area, i) => {
    const part = share(area) / whole;
    const polar = i === 0 ? 0 : Math.acos(1 - 2 * (before + part / 2));
    before += part;
    place(area, 0, 1, i, around(pole, polar, i * GOLDEN), 0.9 * Math.acos(1 - 2 * part));
  });
  return out;
}
