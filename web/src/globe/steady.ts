// Where nodes are while a replay plays on the globe. Pure.
//
// The globe is laid out once, for everything the replay ever shows, and a step only picks who is
// there. So nothing but what a step changed moves, and a step costs no layout. A node has the place
// its last parent gives it, and one more for every other parent it has had: moving takes it, and its
// branch as it stands, from one to the other.
import { stateAt, type Replay } from "../replay";
import type { Store } from "../treeStore";
import type { Shown } from "../types";
import {
  depthRadius,
  globeScale,
  layoutGlobe,
  nodeSize,
  type Layout3d,
  type Node3d,
  type Vec3,
} from "./layout3d";

export interface Steady {
  root: number;
  /** Everything that ever shows, in the places its last parents give. */
  layout: Layout3d;
  /** A node's place under a parent it has left, by `key`. */
  left: ReadonlyMap<string, Node3d>;
  /** Everything that was ever right under the root, in the order it came: regions keep colours. */
  tops: ReadonlyMap<number, number>;
  scale: number;
}

const key = (id: number, parent: number): string => `${String(id)} ${String(parent)}`;

/** Every node that shows at some step, and every parent each one had. */
function everything(r: Replay, show: Shown): { ids: Set<number>; parents: Map<number, number[]> } {
  const ids = new Set<number>();
  const parents = new Map<number, number[]>();
  const shows = (status: string | null): boolean =>
    status === "done" ? show.done : status === "dropped" ? show.dropped : true;
  const under = (id: number, parent: number | null): void => {
    if (parent === null || !r.byId.has(parent)) return;
    const list = parents.get(id);
    if (!list) parents.set(id, [parent]);
    else if (!list.includes(parent)) list.push(parent);
  };
  // A repeating to-do brings its finished steps back without an event of their own.
  const repeats = r.history.events.some((e) => e.type === "recurred");
  for (const [id, s] of r.initial) {
    under(id, s.parent);
    if (repeats || (s.present && shows(s.status))) ids.add(id);
  }
  for (const e of r.history.events) {
    if (!r.byId.has(e.node)) continue;
    if (e.type === "moved") under(e.node, e.to_parent);
    else if (e.type === "status") {
      if (shows(e.to_status)) ids.add(e.node);
    } else if (e.type === "created" || e.type === "claimed" || e.type === "asked") ids.add(e.node);
    else if (e.type === "released" || e.type === "answered") ids.add(e.node);
  }
  return { ids, parents };
}

/** Lays out a whole replay. */
export function steadyLayout(r: Replay, show: Shown): Steady {
  const { root } = r.history;
  const { ids, parents } = everything(r, show);
  ids.add(root);
  const last = stateAt(r, r.steps.length);
  const home = (id: number): number | null => last.get(id)?.parent ?? null;
  // What hangs on a node that never shows still needs it to hang on.
  for (const id of [...ids])
    for (let up = home(id); up !== null && r.byId.has(up) && !ids.has(up); up = home(up))
      ids.add(up);

  const kids = new Map<number, number[]>();
  const put = (parent: number, id: number): void => {
    const list = kids.get(parent);
    if (list) list.push(id);
    else kids.set(parent, [id]);
  };
  for (const id of ids) {
    const up = home(id);
    if (id !== root && up !== null && ids.has(up)) put(up, id);
  }
  const weights = branchWeights(root, kids);

  // The places left behind are held open by stand-ins with negative ids.
  const standIns = new Map<number, { id: number; parent: number }>();
  for (const id of ids) {
    for (const parent of parents.get(id) ?? []) {
      if (id === root || parent === home(id) || !ids.has(parent)) continue;
      const stand = -1 - standIns.size;
      standIns.set(stand, { id, parent });
      put(parent, stand);
    }
  }
  const all = layoutGlobe(
    root,
    (id) => kids.get(id) ?? [],
    (id) => weights.get(standIns.get(id)?.id ?? 0) ?? 1,
  );
  const nodes = all.nodes.filter((n) => n.id > 0);
  const left = new Map<string, Node3d>();
  for (const [stand, { id, parent }] of standIns) {
    const place = all.byId.get(stand);
    if (place) left.set(key(id, parent), place);
  }
  const tops = new Map<number, number>();
  const order = (id: number): number => r.order.get(id) ?? 0;
  const first = [...ids].filter((id) => id !== root && parents.get(id)?.includes(root));
  for (const id of first.sort((a, b) => order(a) - order(b))) tops.set(id, tops.size);
  return {
    root,
    layout: { nodes, byId: new Map(nodes.map((n) => [n.id, n])), radius: all.radius },
    left,
    tops,
    scale: globeScale(all.nodes.length),
  };
}

/** Nodes in each branch, itself included. */
function branchWeights(root: number, kids: ReadonlyMap<number, number[]>): Map<number, number> {
  const order = [root];
  for (let i = 0; i < order.length; i++) order.push(...(kids.get(order[i] as number) ?? []));
  const out = new Map(order.map((id) => [id, 1]));
  for (const id of order.reverse())
    for (const kid of kids.get(id) ?? []) out.set(id, (out.get(id) ?? 1) + (out.get(kid) ?? 1));
  return out;
}

type Turn = (p: Vec3) => Vec3;

/** The turn round the core that takes the direction of `a` to that of `b`, the short way. */
export function turnFrom(a: Vec3, b: Vec3): Turn {
  const [la, lb] = [Math.hypot(a.x, a.y, a.z) || 1, Math.hypot(b.x, b.y, b.z) || 1];
  const [p, q] = [
    { x: a.x / la, y: a.y / la, z: a.z / la },
    { x: b.x / lb, y: b.y / lb, z: b.z / lb },
  ];
  let axis = { x: p.y * q.z - p.z * q.y, y: p.z * q.x - p.x * q.z, z: p.x * q.y - p.y * q.x };
  const sin = Math.hypot(axis.x, axis.y, axis.z);
  const cos = p.x * q.x + p.y * q.y + p.z * q.z;
  if (sin < 1e-9) {
    if (cos > 0) return (v) => v;
    // Right across: any axis square to it will do.
    axis = Math.abs(p.y) < 0.9 ? { x: -p.z, y: 0, z: p.x } : { x: 0, y: p.z, z: -p.y };
  }
  const long = Math.hypot(axis.x, axis.y, axis.z);
  const [x, y, z] = [axis.x / long, axis.y / long, axis.z / long];
  return (v) => {
    const along = (x * v.x + y * v.y + z * v.z) * (1 - cos);
    return {
      x: v.x * cos + (y * v.z - z * v.y) * sin + x * along,
      y: v.y * cos + (z * v.x - x * v.z) * sin + y * along,
      z: v.z * cos + (x * v.y - y * v.x) * sin + z * along,
    };
  };
}

/** The globe at one step: what `store` holds, parents first, each in its steady place. */
export function placesAt(s: Steady, store: Store): Layout3d {
  const nodes: Node3d[] = [];
  const byId = new Map<number, Node3d>();
  const walk: { id: number; parent: number | null; depth: number; turn: Turn | null }[] = [];
  if (store.nodes.has(s.root)) walk.push({ id: s.root, parent: null, depth: 0, turn: null });
  for (let at = walk.pop(); at; at = walk.pop()) {
    const { id, parent, depth } = at;
    if (byId.has(id)) continue;
    let { turn } = at;
    const above = parent === null ? undefined : byId.get(parent);
    const home = s.layout.byId.get(id);
    const other = parent === null ? undefined : s.left.get(key(id, parent));
    let place: Vec3 = other ?? home ?? above ?? { x: 0, y: 0, z: 0 };
    if (turn) place = turn(place);
    if (other && home) turn = turnFrom(home, place);
    const away = depthRadius(depth) * s.scale;
    const long = Math.hypot(place.x, place.y, place.z);
    const k = long > 0 ? away / long : 0;
    const node: Node3d = {
      id,
      parent,
      depth,
      size: 0,
      weight: 1,
      x: place.x * k,
      y: place.y * k,
      z: place.z * k,
    };
    nodes.push(node);
    byId.set(id, node);
    const kids = store.children.get(id) ?? [];
    for (let i = kids.length - 1; i >= 0; i--)
      walk.push({ id: kids[i] as number, parent: id, depth: depth + 1, turn });
  }
  // A branch is as large as it is by now.
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i] as Node3d;
    n.size = nodeSize(n.depth, n.weight);
    const above = n.parent === null ? undefined : byId.get(n.parent);
    if (above) above.weight += n.weight;
  }
  return { nodes, byId, radius: s.layout.radius };
}
