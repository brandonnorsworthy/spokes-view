import { clip, spokeId } from "./format";
import type { Layout, NodePos } from "./layout";
import type { NodeLink, ViewNode } from "./types";

/** Which way a drawn link reads: `blocks` runs from the blocker to what waits on it. */
export type LineKind = "blocks" | "related";

export interface LinkLine {
  key: string;
  kind: LineKind;
  from: NodePos;
  to: NodePos;
}

/** A selected node's link: `far` is where it lands on the tree. */
export interface SelectedLine extends LinkLine {
  far: NodePos;
  /** Names the linked node, or how many of them lie inside `far` when it is a closed branch. */
  name: string;
}

/** The linked node when it is drawn, else the closest branch above it that is. */
export function anchorOf(link: NodeLink, layout: Layout): NodePos | null {
  const own = layout.byId.get(link.id);
  if (own) return own;
  for (const id of [...(link.path ?? [])].reverse()) {
    const p = layout.byId.get(id);
    if (p) return p;
  }
  return null;
}

/** Every link whose two ends are both drawn, once each. */
export function drawnLinks(
  layout: Layout,
  nodeOf: (id: number) => ViewNode | undefined,
): LinkLine[] {
  const out: LinkLine[] = [];
  for (const p of layout.nodes) {
    for (const l of nodeOf(p.id)?.links ?? []) {
      const q = layout.byId.get(l.id);
      // Listed at both ends: a block is taken from its blocker, a related pair from its lower id.
      if (!q || l.direction === "blocked_by" || (l.direction === "related" && l.id < p.id))
        continue;
      out.push({ key: `${l.type}-${String(p.id)}-${String(l.id)}`, kind: l.type, from: p, to: q });
    }
  }
  return out;
}

/**
 * The selected node's links as lines. Links that end in the same closed branch share one
 * line per kind and direction, named by what is inside it.
 */
export function selectedLinks(node: ViewNode | undefined, layout: Layout): SelectedLine[] {
  const here = node && layout.byId.get(node.id);
  if (!here) return [];
  const groups = new Map<string, { far: NodePos; links: NodeLink[] }>();
  for (const l of node.links ?? []) {
    const far = anchorOf(l, layout);
    // Inside its own closed branch there is nowhere to draw to; the panel still lists it.
    if (!far || far.id === here.id) continue;
    const key = `${l.direction}-${String(far.id)}-${far.id === l.id ? "own" : "in"}`;
    const g = groups.get(key);
    if (g) g.links.push(l);
    else groups.set(key, { far, links: [l] });
  }
  return [...groups].map(([key, { far, links }]) => {
    const first = links[0] as NodeLink;
    const closed = first.status === "done" || first.status === "dropped";
    const name =
      links.length > 1
        ? `${String(links.length)} linked items inside`
        : `${spokeId(first.id)} ${clip(first.title, 34)}${closed ? ` (${first.status})` : ""}`;
    const blockedBy = first.direction === "blocked_by";
    return {
      key,
      kind: first.type,
      from: blockedBy ? far : here,
      to: blockedBy ? here : far,
      far,
      name,
    };
  });
}

/**
 * Control point of a line's curve: bent toward the centre, off the tree's own spokes, and by
 * less the closer the two ends are.
 */
function bend(a: NodePos, b: NodePos): { x: number; y: number } {
  const [x, y] = [(a.x + b.x) / 2, (a.y + b.y) / 2];
  const out = Math.hypot(x, y);
  if (out === 0) return { x, y };
  const pull = Math.min(out * 0.4, Math.hypot(b.x - a.x, b.y - a.y) * 0.6);
  return { x: x * (1 - pull / out), y: y * (1 - pull / out) };
}

export function linkPath(a: NodePos, b: NodePos): string {
  const c = bend(a, b);
  const f = (v: number): string => v.toFixed(1);
  return `M${f(a.x)} ${f(a.y)}Q${f(c.x)} ${f(c.y)} ${f(b.x)} ${f(b.y)}`;
}

/** The middle of a line's curve and its heading there, degrees: where its arrow sits. */
export function linkMiddle(a: NodePos, b: NodePos): { x: number; y: number; deg: number } {
  const c = bend(a, b);
  return {
    x: (a.x + 2 * c.x + b.x) / 4,
    y: (a.y + 2 * c.y + b.y) / 4,
    deg: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI,
  };
}

/** A name tag, in screen pixels of the turned view; `x`, `y` is its centre. */
export interface NameTag {
  key: string;
  kind: LineKind;
  name: string;
  x: number;
  y: number;
  w: number;
}

const TAG_H = 24;

/**
 * Where each line's name goes at zoom `k` and rotation `turn` (degrees): above its far end,
 * moved further up while it would cover a name already placed. Lowest ends are placed first.
 */
export function placeNames(lines: readonly SelectedLine[], k: number, turn: number): NameTag[] {
  const t = (turn * Math.PI) / 180;
  const tags = lines
    .map((l) => ({
      key: l.key,
      kind: l.kind,
      name: l.name,
      x: (l.far.x * Math.cos(t) - l.far.y * Math.sin(t)) * k,
      y: (l.far.x * Math.sin(t) + l.far.y * Math.cos(t)) * k - 32,
      w: l.name.length * 6.7 + 18,
    }))
    .sort((a, b) => b.y - a.y);
  const placed: NameTag[] = [];
  for (const tag of tags) {
    const hit = (): NameTag | undefined =>
      placed.find(
        (p) => Math.abs(p.x - tag.x) < (p.w + tag.w) / 2 + 4 && Math.abs(p.y - tag.y) < TAG_H,
      );
    for (let p = hit(); p; p = hit()) tag.y = p.y - TAG_H;
    placed.push(tag);
  }
  return placed;
}
