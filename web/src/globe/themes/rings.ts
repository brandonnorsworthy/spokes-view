// "Rings and spokes": the 2D map's own language in depth. Every line is a straight spoke outward and
// every parent is a dial whose ring is green for the part that is done. Of the shells only a thin
// limb and a few hairlines behind the nodes are left, so the dials carry the meaning.
// Dark: lines of light. Light: ink, with the shells as the thinnest glass.
import { Color, Scene, Vector3 } from "three/webgpu";
import {
  abs,
  atan,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  exp,
  float,
  mix,
  positionGeometry,
  screenUV,
  smoothstep,
  uniform,
  varying,
  vec3,
  vec4,
} from "three/tsl";
import type { NodeState, PaintContext, Painter, PaintFrame } from "../theme";
import {
  attr,
  Bin,
  eachLine,
  Instances,
  mostOf,
  paint as paintOf,
  pixel,
  rankOf,
  rows,
  Sheet,
  shoulder,
  sizeNow,
  thread,
  tinted,
  toned,
  toView,
  within,
  type F,
  type Rank,
  type V3,
} from "./kit";
import { painted } from "./painting";

/** Radius of a dial or bead, next to the node's size on the globe as it is drawn elsewhere. */
const SIZE: Record<Rank, number> = {
  root: 0.62,
  area: 0.52,
  epic: 0.3,
  parent: 0.215,
  leaf: 0.072,
};
/** With the ring of an area's ticks, the gold one, and room to grow when it is pointed at. */
const largest = (n: NodeState): number => mostOf(n, rankOf(n) === "leaf" ? 1.1 : 1.3 * (1 + SWELL));
/** Marks round an area. */
const TICKS = 60;
/** How much larger a dial gets when it is pointed at. */
const SWELL = 0.2;
const KIND: Record<Rank, number> = { leaf: 0, parent: 1, epic: 2, area: 3, root: 4 };
/** Half the side of a dial's square, in radii of the dial. */
const REACH = 2.1;

interface Arc {
  middle: Vector3;
  u: Vector3;
  v: Vector3;
  gain: number;
  /** Width in the world and, at least, in pixels. */
  wide: number;
  least: number;
  /** In how many parts the circle is graduated; 0 for a plain ring. */
  ticks: number;
}

/** A circle round `axis` on the ball of radius `r`, `angle` away from the axis. */
function circle(axis: Vector3, r: number, angle: number, gain: number, more?: Partial<Arc>): Arc {
  const helper = Math.abs(axis.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0);
  const u = new Vector3().crossVectors(helper, axis).normalize();
  const v = new Vector3().crossVectors(axis, u);
  const across = Math.sin(angle) * r;
  return {
    middle: axis.clone().multiplyScalar(Math.cos(angle) * r),
    u: u.multiplyScalar(across),
    v: v.multiplyScalar(across),
    gain,
    wide: 0.01,
    least: 0.5,
    ticks: 0,
    ...more,
  };
}

/** The cage round everything: a graduated equator, a few meridians, and one ring to a level. */
function cage(shells: readonly number[]): Arc[] {
  const pole = new Vector3(0.2, 1, 0.1).normalize();
  const rim = (shells[shells.length - 1] ?? 8) + 0.55;
  const half = Math.PI / 2;
  const arcs = [
    circle(pole, rim, half, 0.8),
    circle(pole, rim + 0.18, half, 0.7, { wide: 0.26, ticks: 180 }),
  ];
  for (let k = 0; k < 3; k++) {
    const turn = (k / 3) * Math.PI;
    const side = new Vector3(Math.cos(turn), 0, Math.sin(turn));
    side.addScaledVector(pole, -side.dot(pole)).normalize();
    arcs.push(circle(side, rim, half, 0.3));
  }
  for (const r of shells.slice(0, -1)) arcs.push(circle(pole, r, half, 0.35));
  return arcs;
}

function paint({ renderer, mode, colours }: PaintContext): Painter {
  const bin = new Bin();
  const dark = mode === "dark";
  const scene = new Scene();
  const blend = dark ? "add" : "stain";
  const whole = 2 * Math.PI;
  const tint = tinted((c) => (dark ? toned(c, 1.25, 0.6) : toned(c, 1.05, 0.4)));
  const c3 = (c: Color): V3 => vec3(c.r, c.g, c.b);
  const green = new Color(colours.done);
  const gold = new Color(colours.focus);
  const gold3 = c3(gold);
  const line = dark ? new Color(0.2, 0.25, 0.42) : new Color(0.3, 0.33, 0.42);

  /** Light to add, or ink to lay down: `on` says how much of `hue`. */
  const mark = (hue: V3, on: F) =>
    dark ? vec4(hue.mul(on), 1) : vec4(hue.max(0.004).pow(vec3(on)), 1);
  /** Lines fade with distance, so the far rim sits back. Counted in radii from the middle. */
  const distance = uniform(30);
  const ball = uniform(10);
  const airOf = (z: F): F =>
    exp(z.sub(distance).div(ball).clamp(-1, 1.5).mul(-0.45))
      .min(1.3)
      .mul(smoothstep(0.8, 3, z));

  const limbs = new Instances({ size: 2 }).quads();
  const circles = new Instances({
    middle: 3,
    sideU: 3,
    sideV: 3,
    span: 3,
    hue: 4,
    width: 2,
  }).strips(200);
  const spokes = new Instances({ lineFrom: 4, lineTo: 4, most: 2, hue: 4, lit: 4 }).strips(6);
  const dials = new Instances({ middle: 4, outward: 3, hue: 4, kind: 3, lit: 4 }).quads();
  for (const set of [limbs, circles, spokes, dials]) bin.keep(set.geometry);

  // --- the shells themselves: nothing but a faint limb, like very thin glass ---
  {
    const middle = toView(vec3(0));
    const size = attr.v2("size");
    const z = middle.z.negate();
    // The outline of a ball is wider than the ball, the more the nearer it is.
    const limb = size.x.mul(z.div(z.mul(z).sub(size.x.mul(size.x)).max(0.5).sqrt()));
    const m = bin.keep(paintOf(blend));
    m.vertexNode = cameraProjectionMatrix.mul(
      vec4(middle.add(vec3(positionGeometry.xy.mul(limb).mul(1.02), 0)), 1),
    );
    const r = varying(positionGeometry.xy).length().mul(1.02);
    const outside = varying(smoothstep(size.x.mul(1.02), size.x.mul(1.25), z));
    const edge = r
      .pow(9)
      .mul(0.3)
      .add(r.pow(44))
      .mul(smoothstep(1.004, 0.992, r));
    m.fragmentNode = mark(
      c3(dark ? new Color(0.12, 0.2, 0.44) : new Color(0.42, 0.5, 0.66)),
      edge
        .mul(varying(size.y))
        .mul(outside)
        .mul(dark ? 0.2 : 0.3),
    );
    scene.add(limbs.mesh(m, 0));
  }

  // --- circles: the cage ---
  {
    const span = attr.v3("span");
    const turn = mix(span.x, span.y, positionGeometry.x);
    const [u, v] = [attr.v3("sideU"), attr.v3("sideV")];
    const p = attr.v3("middle").add(u.mul(turn.cos())).add(v.mul(turn.sin()));
    const view = toView(p);
    const along = cameraViewMatrix.mul(vec4(v.mul(turn.cos()).sub(u.mul(turn.sin())), 0)).xyz;
    const px = view.z.negate().max(0.05).mul(pixel);
    const width = attr.v2("width");
    const half = width.x.mul(0.5).div(px).max(width.y);
    const strip = half.mul(dark ? 2.6 : 1).add(1.5);
    const m = bin.keep(paintOf(blend));
    m.vertexNode = cameraProjectionMatrix.mul(
      vec4(view.add(along.cross(view).normalize().mul(positionGeometry.y).mul(strip).mul(px)), 1),
    );
    const across = varying(positionGeometry.y.mul(strip));
    const h = varying(half);
    const hue = varying(attr.v4("hue"));
    // The cage stands behind the nodes: on the near side there is next to nothing of it.
    const front = p.normalize().dot(cameraPosition.normalize());
    const air = varying(
      airOf(view.z.negate()).mul(smoothstep(-0.05, 0.4, front).mul(0.94).oneMinus()),
    );
    const marks = varying(span.z);
    const at = varying(turn).div(whole).mul(marks);
    const body = smoothstep(h.add(0.7), h.sub(0.6), across.abs());
    const glow = dark
      ? exp(across.div(h.add(1)).pow(2).mul(-0.55))
          .mul(0.2)
          .mul(marks.lessThan(0.5).select(float(1), float(0)))
      : float(0);
    // Graduations: short strokes across the band, every fifth and tenth one longer.
    const near = abs(at.sub(at.round())).div(at.fwidth().max(0.001));
    const tenth = abs(at.div(10).sub(at.div(10).round()))
      .lessThan(0.04)
      .select(float(1), float(0));
    const fifth = abs(at.div(5).sub(at.div(5).round()))
      .lessThan(0.08)
      .select(float(1), float(0));
    const long = tenth.mul(0.45).add(fifth.mul(0.25)).add(0.3);
    const stroke = smoothstep(1.1, 0.35, near).mul(
      smoothstep(long.add(0.1), long, across.div(h).mul(0.5).add(0.5)),
    );
    // Too fine to tell apart, the strokes fade into an even band.
    const shown = marks
      .greaterThan(0.5)
      .select(mix(stroke, float(0.18), smoothstep(0.25, 0.5, at.fwidth())), float(1));
    m.fragmentNode = mark(
      hue.rgb,
      body.mul(shown).add(glow).mul(hue.w).mul(air).mul(h.mul(2).min(1)),
    );
    scene.add(circles.mesh(m, 1));
  }

  // --- spokes ---
  {
    const lit = attr.v4("lit");
    const half = lit.z.mul(0.45).add(0.55);
    // From rim to rim of the two dials, whatever size they have from here.
    const [a, b] = [attr.v4("lineFrom"), attr.v4("lineTo")];
    const most = attr.v2("most");
    const way = b.xyz.sub(a.xyz);
    const long = way.length().max(0.001);
    const start = within(a.w, most.x, a.xyz).div(long).min(0.45);
    const stop = within(b.w, most.y, b.xyz).div(long).oneMinus().max(0.55);
    const t = thread(a.xyz.add(way.mul(start)), a.xyz.add(way.mul(stop)), half.mul(3.4).add(1));
    const h = varying(half);
    const on = varying(lit);
    const hue = varying(attr.v4("hue"));
    const q = t.across.div(h);
    const core = exp(q.mul(q).mul(-1)).add(dark ? exp(q.mul(q).mul(-0.14)).mul(0.07) : 0);
    const gain = hue.w
      .mul(on.z.mul(1.7).add(0.55))
      .mul(on.w.mul(0.85).oneMinus())
      .mul(varying(airOf(t.view.z.negate())));
    const m = bin.keep(paintOf(blend));
    m.vertexNode = t.vertex;
    m.fragmentNode = mark(mix(hue.rgb, gold3, on.y), core.mul(gain));
    scene.add(spokes.mesh(m, 2));
  }

  // --- dials and beads ---
  {
    const middle = attr.v4("middle");
    const state = attr.v4("lit");
    const kind = attr.v3("kind");
    const bead = kind.x.lessThan(0.5).select(float(1), float(0));
    // A dial lies on its shell, but leans toward the viewer, so it never shows only its edge.
    const sight = cameraPosition.sub(middle.xyz).normalize();
    const own = attr.v3("outward");
    const normal = own.mul(own.dot(sight).sign()).add(sight.mul(0.9)).normalize();
    const level = vec3(0, 1, 0)
      .cross(normal)
      .add(vec3(0.001, 0, 0))
      .normalize();
    const high = normal.cross(level);
    // One that is pointed at lifts off it.
    const centre = middle.xyz.add(normal.mul(state.x.mul(0.3).add(state.y.mul(0.15))));
    const size = within(middle.w, kind.z, middle.xyz).mul(
      state.x.mul(SWELL).add(state.y.mul(0.1)).add(1),
    );
    const view = toView(centre);
    const px = view.z.negate().max(0.05).mul(pixel);
    const spread = size.mul(REACH).max(px.mul(3.2));
    const corner = positionGeometry.xy.mul(spread);
    const onDish = cameraViewMatrix.mul(vec4(level.mul(corner.x).add(high.mul(corner.y)), 0)).xyz;
    const spot = view.add(mix(onDish, vec3(corner, 0), bead));
    const m = bin.keep(paintOf(blend));
    m.vertexNode = cameraProjectionMatrix.mul(vec4(spot, 1));
    const s = varying(size);
    const q = varying(corner).div(s);
    const r = q.length();
    const one = varying(px.div(size));
    const hue = varying(attr.v4("hue"));
    const k = varying(kind);
    const on = varying(state);
    const isBead = varying(bead);
    const air = varying(airOf(view.z.negate()));
    // Seen from low down a dial is thin: lines keep a pixel in that direction too.
    const aa = r.fwidth().max(one).mul(0.9);
    // Lines stay hairlines: close up a dial grows, its lines do not. `most`: in hairs.
    const hair = one.mul(rows.div(1000).max(1));
    const stroke = (d: F, half: number, most = 1): F => {
      const h = hair.mul(most).min(half);
      return smoothstep(aa.add(h), h.sub(aa), abs(d)).mul(h.mul(2).div(aa.mul(1.6)).clamp(0, 1));
    };
    const disc = (d: F): F => smoothstep(aa, aa.negate(), d);
    const halo = (d: F, k2: number): F =>
      dark ? exp(abs(d).mul(-k2)).mul(smoothstep(REACH, REACH * 0.55, r)) : float(0);
    const is = (x: number): F => abs(k.x.sub(x)).lessThan(0.5).select(float(1), float(0));
    const [epic, area, root] = [is(2), is(3), is(4)];
    const parent = k.x.greaterThan(0.5).select(float(1), float(0));

    const ringed = k.y.greaterThan(-0.5).select(float(1), float(0));
    const turn = atan(q.x.negate(), q.y.negate()).div(whole).add(0.5);
    const filled = smoothstep(k.y.add(0.004), k.y.sub(0.004), turn).mul(k.y.step(float(0.001)));
    const rim = r.sub(0.86);
    const track = stroke(rim, 0.045).mul(ringed);
    const arc = stroke(rim, 0.13, 2.6).add(halo(rim, 7).mul(0.5)).mul(filled).mul(ringed);
    const hexagon = abs(q.x).mul(0.866).add(abs(q.y).mul(0.5)).max(abs(q.y)).sub(0.56);
    const hex6 = stroke(hexagon, 0.045)
      .add(stroke(hexagon.add(0.13), 0.02, 0.6).mul(0.5))
      .add(disc(hexagon).mul(0.035))
      .mul(epic);
    const plate = disc(r.sub(0.66))
      .mul(0.03)
      .add(stroke(r.sub(0.66), 0.03))
      .mul(area.add(root));
    // Degrees round an area, as on any instrument: every fifth one longer, and none filled in.
    const at = turn.mul(TICKS).add(0.5);
    const off = at
      .fract()
      .sub(0.5)
      .abs()
      .mul(whole / TICKS)
      .mul(r);
    const fifth = at.floor().div(5).fract().lessThan(0.1).select(float(1), float(0));
    const tickW = hair.mul(0.7).min(0.022);
    const far = smoothstep(0.02, 0.05, one);
    const ticks = mix(smoothstep(tickW.add(aa), tickW.sub(aa), off), float(0.35), far)
      .mul(smoothstep(0.99, 1.01, r))
      .mul(smoothstep(aa, aa.negate(), r.sub(fifth.mul(far.oneMinus()).mul(0.07).add(1.08))));
    const fins = ticks.add(stroke(r.sub(1), 0.03, 0.8).mul(0.7)).mul(area.add(root));
    // A small light in the middle, which falls off and is never a plate.
    const hubR = mix(float(0.24), float(0.18), epic).min(hair.mul(4));
    const hub = disc(r.sub(hubR))
      .add(exp(r.div(hubR).pow(2).mul(-0.28)).mul(dark ? 0.5 : 0.25))
      .mul(parent);
    const grain1 = hair.mul(3.2).min(0.62).max(one.mul(1.1));
    const pearl = smoothstep(grain1.add(aa), grain1.sub(aa), r)
      .add(halo(r.sub(0.3), 3.2).mul(0.45))
      .add(
        stroke(r.sub(0.96), 0.02, 0.7)
          .mul(smoothstep(0.16, 0.08, one))
          .mul(0.55),
      )
      .mul(isBead);
    const bloom = dark
      ? exp(r.mul(r).mul(-2.6)).mul(0.1).mul(on.x.mul(2.5).add(on.y).add(1))
      : float(0);

    const power = hue.w
      .mul(on.x.mul(1.1).add(on.y.mul(0.8)).add(on.z.mul(0.35)).add(1))
      .mul(on.w.mul(0.82).oneMinus())
      .mul(air);
    const gold = stroke(r.sub(1.22), 0.05).mul(on.y);
    const shape = hub.mul(1.3).add(pearl).add(hex6).add(plate).add(fins).add(bloom);
    if (dark)
      m.fragmentNode = vec4(
        hue.rgb
          .mul(shape)
          .mul(power.mul(1.25))
          .add(c3(line).mul(track).mul(1.6).mul(power))
          .add(c3(green).mul(arc).mul(power).mul(1.7))
          .add(gold3.mul(gold).mul(1.8)),
        1,
      );
    else
      m.fragmentNode = vec4(
        mark(hue.rgb, shape.mul(power.min(1.4)))
          .rgb.mul(mark(c3(line), track.mul(filled.oneMinus()).mul(power.min(1.2)).mul(0.7)).rgb)
          .mul(mark(c3(green), arc.mul(power.min(1.3))).rgb)
          .mul(mark(gold3, gold).rgb),
        1,
      );
    scene.add(dials.mesh(m, 3));
  }

  const d = screenUV
    .sub(vec3(0.5, 0.5, 0).xy)
    .mul(vec3(1.25, 1, 0).xy)
    .length();
  const ground = dark
    ? mix(vec3(0.0105, 0.0135, 0.0245), vec3(0.0035, 0.004, 0.0075), smoothstep(0, 0.75, d))
    : mix(vec3(0.93, 0.935, 0.95), vec3(0.76, 0.785, 0.84), smoothstep(0.1, 0.85, d));
  const sheet = bin.keep(new Sheet(ground, (seen) => (dark ? shoulder(seen, 0.6) : seen)));

  let built = "";
  /** The cage fits the levels that are on the globe, and is made anew when those change. */
  const fitCage = ({ nodes }: PaintFrame): void => {
    const shells: number[] = [];
    for (const { node, shown } of nodes)
      if (shown && node.depth > 0)
        shells[node.depth - 1] = Math.max(
          shells[node.depth - 1] ?? 0,
          Math.hypot(node.x, node.y, node.z),
        );
    const levels = shells.filter((r) => r > 0).sort((a, b) => a - b);
    const key = levels.map((r) => r.toFixed(2)).join();
    if (key === built) return;
    built = key;
    limbs.count(Math.min(1, levels.length));
    limbs.set("size", 0, levels[levels.length - 1] ?? 1, 1);
    limbs.changed();
    const arcs = cage(levels);
    circles.count(arcs.length);
    arcs.forEach((a, i) => {
      circles.set("middle", i, ...a.middle.toArray());
      circles.set("sideU", i, ...a.u.toArray());
      circles.set("sideV", i, ...a.v.toArray());
      circles.set("span", i, 0, whole, a.ticks);
      circles.set("hue", i, line.r, line.g, line.b, a.gain);
      circles.set("width", i, a.wide, a.least);
    });
    circles.changed();
  };

  const write = (f: PaintFrame): void => {
    const { nodes, links } = f;
    fitCage(f);
    const tints = nodes.map((n) => tint(n.colour));
    const sizes = nodes.map((n) => SIZE[rankOf(n)] * sizeNow(n));
    const most = nodes.map(largest);
    spokes.count(nodes.length + links.length);
    const count = eachLine(f, (k, a, b, link) => {
      const [i, j] = link ? [link.from, link.to] : [b.parent, nodes.indexOf(b, k)];
      spokes.set("lineFrom", k, a.x, a.y, a.z, sizes[i] ?? 0);
      spokes.set("lineTo", k, b.x, b.y, b.z, sizes[j] ?? 0);
      spokes.set("most", k, most[i] ?? 0, most[j] ?? 0);
      const c = link?.colour ?? tints[j] ?? b.colour;
      const gain = link ? 1.2 : b.node.depth === 1 ? 1.5 : rankOf(b) === "leaf" ? 0.6 : 0.95;
      spokes.set("hue", k, c.r, c.g, c.b, gain);
      const lit = link ? Math.min(1, link.lit / 2) : Math.max(b.path, a.hover, b.hover);
      spokes.set("lit", k, 0, link ? 0 : b.path, lit, link ? 0 : b.dim);
    });
    spokes.count(count);
    spokes.changed();
    dials.count(nodes.length);
    nodes.forEach((n, i) => {
      const c = tints[i] ?? n.colour;
      const long = Math.hypot(n.x, n.y, n.z);
      dials.set("middle", i, n.x, n.y, n.z, sizes[i] ?? 0);
      if (i === 0 || long < 1e-3) dials.set("outward", i, 0, 0, 1);
      else dials.set("outward", i, n.x / long, n.y / long, n.z / long);
      dials.set("hue", i, c.r, c.g, c.b, 0.8 + n.glow);
      dials.set("kind", i, KIND[rankOf(n)], n.progress ?? -1, most[i] ?? 0.1);
      dials.set("lit", i, n.hover, n.selected, n.path, n.dim);
    });
    dials.changed();
  };

  return {
    settleFrames: 1,
    setEffort: (effort) => (sheet.effort = effort),
    draw: (f) => {
      sheet.fit(f);
      distance.value = Math.max(4, f.camera.position.length());
      ball.value = Math.max(2, f.radius);
      if (f.changed) write(f);
      sheet.draw(renderer, scene, f.camera);
    },
    dispose: () => bin.empty(),
  };
}

export const theme = painted({
  shell: 0.5,
  outline: (n) => {
    const k = rankOf(n) === "area" ? 1.16 : 1.04;
    return [k * SIZE[rankOf(n)] * sizeNow(n), k * largest(n)];
  },
  css: {
    dark: { "--space": "#0a0c14" },
    light: { "--space": "#eef0f5", "--label-bg": "rgb(250 250 252 / 0.8)" },
  },
  paint,
});
