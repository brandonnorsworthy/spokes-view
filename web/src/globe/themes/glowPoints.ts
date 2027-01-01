// "Glow points": no bodies at all. Every node is light and nothing else, seen through a fast lens:
// what is in focus is a pinprick, the rest opens into soft discs. On dark the light adds up; on
// light it is colour laid on paper, which never gets darker than the colour itself.
import { Color, Scene } from "three/webgpu";
import {
  abs,
  atan,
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
  facing,
  focusOf,
  Instances,
  mostOf,
  paint as paintOf,
  pixel,
  rankOf,
  reachOf,
  Sheet,
  shoulder,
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

/** Radius of the light next to the node's size, and how bright it is. */
const CORE: Record<Rank, number> = { root: 0.2, area: 0.5, epic: 0.33, parent: 0.3, leaf: 0.27 };
const POWER: Record<Rank, number> = { root: 5.5, area: 4.6, epic: 2.6, parent: 1.25, leaf: 0.5 };
const GLYPH: Record<Rank, number> = { root: 1, area: 1, epic: 2, parent: 0, leaf: 0 };

/** With a ring or a hexagon round its light, which is then the largest thing drawn there. */
const ringed = (n: NodeState): boolean => n.progress !== null || GLYPH[rankOf(n)] > 0;
const largest = (n: NodeState): number => mostOf(n, ringed(n) ? 3.4 : 1.7);
/** Radius of a node's light. */
const lightOf = (n: NodeState): number => n.full * CORE[rankOf(n)] * (n.glow > 0.5 ? 1.35 : 1);

function paint({ renderer, mode, colours }: PaintContext): Painter {
  const bin = new Bin();
  const dark = mode === "dark";
  const scene = new Scene();
  const focus = uniform(20);
  /** Height of the picture in pixels, and the same for an ordinary lens. */
  const height = uniform(1000);
  const lensHeight = uniform(1000);
  const c3 = (c: Color): V3 => vec3(c.r, c.g, c.b);
  const green = c3(new Color(colours.done));
  const gold = new Color(colours.focus);

  const tint = tinted((c) => (dark ? toned(c, 1.25, 0.6) : toned(c, 1.5, 0.42)));

  /** How far out of focus something at this depth is, in pixels of radius. */
  const blurred = (z: F): F =>
    abs(
      float(1)
        .div(focus)
        .sub(float(1).div(z.max(0.05))),
    )
      .mul(lensHeight)
      .mul(dark ? 0.05 : 0.025)
      .min(height.mul(dark ? 0.007 : 0.003));

  // Threads first, so points sit on their ends.
  const lines = new Instances({ lineFrom: 3, lineTo: 3, hueA: 3, hueB: 4, lit: 4 }).strips(10);
  bin.keep(lines.geometry);
  {
    const at = toView(mix(attr.v3("lineFrom"), attr.v3("lineTo"), positionGeometry.x));
    const blur = blurred(at.z.negate());
    const wide = blur.mul(0.8).add(attr.v4("hueB").w.mul(0.5)).add(0.62);
    const t = thread(attr.v3("lineFrom"), attr.v3("lineTo"), wide.mul(2.2).add(0.6));
    const w = varying(wide);
    const lit = varying(attr.v4("lit"));
    const near = varying(smoothstep(1, 4, at.z.negate()));
    const end = varying(attr.v4("hueB"));
    const across = t.across.div(w);
    // Brightest where it leaves a node, thinnest in the middle; a dependency is whole all along.
    const run = t.along.mul(t.along.oneMinus()).mul(4).oneMinus().pow(2).mul(0.75).add(0.25);
    const on = exp(across.mul(across).mul(-1.1))
      .mul(run.max(end.w).max(lit.z.mul(0.9)))
      .mul(near)
      .div(w.add(0.38).pow(0.85))
      .mul(lit.w.mul(0.85).oneMinus());
    const hue = mix(varying(attr.v3("hueA")), end.rgb, t.along);
    const gain = lit.z
      .mul(1.5)
      .add(lit.x.mul(0.5))
      .add(end.w.mul(1.4))
      .add(dark ? 0.4 : 0.8);
    const m = bin.keep(paintOf(dark ? "add" : "over"));
    m.vertexNode = t.vertex;
    const a = on.mul(gain);
    m.fragmentNode = dark ? vec4(hue.mul(a), 1) : vec4(hue.mul(a.clamp(0, 0.92)), a.clamp(0, 0.92));
    scene.add(lines.mesh(m, 1));
  }

  const dots = new Instances({ middle: 4, hue: 4, glyph: 3, lit: 4 }).quads();
  bin.keep(dots.geometry);
  {
    const middle = attr.v4("middle");
    const view = toView(middle.xyz);
    const z = view.z.negate();
    const px = z.max(0.05).mul(pixel);
    const state = attr.v4("lit");
    const grow = state.x.mul(0.7).add(state.y.mul(0.5)).add(1);
    const own = within(middle.w, attr.v3("glyph").z, middle.xyz)
      .mul(grow)
      .div(px)
      .max(dark ? 0.95 : 1.3);
    const blur = blurred(z).mul(state.x.max(state.y).mul(0.85).oneMinus());
    const halo = own
      .mul(dark ? 9 : 10)
      .add(blur.mul(1.7))
      .add(dark ? 5 : 8);
    const m = bin.keep(paintOf(dark ? "add" : "over"));
    m.vertexNode = facing(view, halo.mul(px));
    const q = varying(positionGeometry.xy.mul(halo));
    const r = q.length();
    const core = varying(own);
    const c = varying(blur);
    const reach = varying(halo);
    const hue = varying(attr.v4("hue"));
    const lit = varying(state);
    const glyph = varying(attr.v3("glyph"));
    const near = varying(smoothstep(0.8, 2.6, z));

    const disc = core.add(c);
    const thin = core.mul(core).div(disc.mul(disc)).pow(0.6);
    // A filament no larger than a few pixels; its light falls off in the node's own colour, so close
    // up it is a glowing thing with a middle and not a disc.
    const wire = core.min(core.mul(0.3).add(1.9)).add(c.mul(0.6));
    const filament = smoothstep(wire.add(0.7), wire.mul(0.25).sub(0.3), r).mul(thin);
    const v = r.div(disc.mul(1.7).add(1));
    const flesh = exp(v.mul(v).mul(-2.6))
      .mul(smoothstep(1.2, 6, core))
      .mul(thin);
    // Like light in clean air, brought to nothing at the edge of the sprite.
    const u = r.div(reach);
    const fade = u.mul(u).oneMinus().max(0).pow(2);
    const air = fade.div(r.div(disc).pow(2).mul(1.4).add(1)).mul(thin);

    const ring = mix(
      r.sub(core.mul(3.1)),
      // A hexagon's edge, points up.
      abs(q.x).mul(0.866).add(abs(q.y).mul(0.5)).max(abs(q.y)).sub(core.mul(2.9)),
      glyph.x.sub(1).clamp(0, 1),
    );
    const wide = c.mul(0.6).add(core.mul(0.05)).add(0.7);
    const line = exp(ring.div(wide).pow(2).mul(-1))
      .mul(float(1.3).div(c.add(1.3)))
      .mul(glyph.x.clamp(0, 1))
      .mul(smoothstep(4, 8, core.mul(3)))
      .mul(lit.w.mul(0.8).oneMinus())
      .mul(near);
    const turn = atan(q.x, q.y)
      .div(Math.PI * 2)
      .add(1)
      .fract();
    const arc = turn
      .lessThan(glyph.y)
      .select(float(1), float(0))
      .mul(glyph.y.greaterThan(0.001).select(float(1), float(0)));

    const power = hue.w
      .mul(lit.x.mul(1.3).add(lit.y).add(lit.z.mul(0.25)).add(1))
      .mul(lit.w.mul(0.85).oneMinus())
      .mul(near);
    const ringHue = mix(hue.rgb, green, arc);
    const bright = power.div(power.mul(0.3).add(1));
    if (dark) {
      const light = mix(hue.rgb, vec3(1, 0.93, 0.82), 0.72)
        .mul(filament)
        .mul(bright.add(0.35))
        .mul(1.9)
        .add(hue.rgb.mul(flesh).mul(bright.mul(0.42).add(0.1)))
        .add(hue.rgb.mul(air).mul(bright).mul(0.55));
      m.fragmentNode = vec4(light.add(ringHue.mul(line).mul(arc.mul(0.9).add(0.35))), 1);
    } else {
      // Ink with a light in it: full colour round a white-hot middle, and a wide, faint halo.
      const faded = lit.w.mul(0.8).oneMinus().mul(near);
      const firm = smoothstep(core.mul(1.1).add(0.7), core.mul(0.6).sub(0.2), r.sub(c.mul(0.7)));
      const halo1 = air.mul(bright.mul(0.3)).min(0.3);
      const a = firm.mul(thin.pow(0.2)).mul(0.96).max(flesh.mul(0.9)).max(halo1).mul(faded);
      const hot = filament.mul(smoothstep(1.6, 4, core)).mul(faded);
      const deep = mix(hue.rgb, hue.rgb.pow(vec3(1.5)), firm.mul(0.6));
      const colour = mix(deep.mul(a), vec3(1.15, 1.1, 1), hot);
      const mark = line.mul(arc.mul(0.45).add(0.65)).clamp(0, 1);
      const all = a.add(hot.mul(a.oneMinus()));
      m.fragmentNode = vec4(mix(colour, ringHue, mark), all.add(mark.mul(all.oneMinus())));
    }
    scene.add(dots.mesh(m, 2));
  }

  const d = screenUV
    .sub(vec3(0.5, 0.46, 0).xy)
    .mul(vec3(1.15, 1, 0).xy)
    .length();
  const ground = dark
    ? mix(vec3(0.0125, 0.0165, 0.03), vec3(0.0035, 0.004, 0.0085), smoothstep(0, 0.8, d)).add(
        vec3(0.006, 0.002, 0.007).mul(smoothstep(0.3, 1.1, screenUV.y)),
      )
    : mix(vec3(0.95, 0.94, 0.925), vec3(0.79, 0.8, 0.83), smoothstep(0.1, 0.85, d));
  const sheet = bin.keep(new Sheet(ground, (seen) => (dark ? shoulder(seen, 0.7) : seen)));

  const write = (f: PaintFrame): void => {
    const tints = f.nodes.map((n) => tint(n.colour));
    lines.count(f.nodes.length + f.links.length);
    const count = eachLine(f, (k, a, b, link) => {
      lines.set("lineFrom", k, a.x, a.y, a.z);
      lines.set("lineTo", k, b.x, b.y, b.z);
      const own = tints[f.nodes.indexOf(b, k)] ?? b.colour;
      const from = a.node.depth === 0 ? own : (tints[b.parent] ?? own);
      const [p, q] = link
        ? [link.colour, link.colour]
        : [from.clone().lerp(gold, b.path), own.clone().lerp(gold, b.path)];
      lines.set("hueA", k, p.r, p.g, p.b);
      lines.set("hueB", k, q.r, q.g, q.b, link ? Math.min(1, link.lit / 2) : 0);
      lines.set("lit", k, Math.max(a.hover, b.hover), b.selected, b.path, link ? 0 : b.dim);
    });
    lines.count(count);
    lines.changed();
    dots.count(f.nodes.length);
    f.nodes.forEach((n, i) => {
      const rank = rankOf(n);
      const c = tints[i] ?? n.colour;
      dots.set("middle", i, n.x, n.y, n.z, lightOf(n));
      dots.set("hue", i, c.r, c.g, c.b, POWER[rank] * (0.65 + n.glow * 2.3));
      // A circle round an area and a hexagon round an epic; what is done is green on a parent's.
      const glyph = n.progress === null ? GLYPH[rank] : 1;
      dots.set("glyph", i, glyph, n.progress ?? 0, largest(n));
      dots.set("lit", i, n.hover, n.selected, n.path, n.dim);
    });
    dots.changed();
  };

  return {
    settleFrames: 1,
    setEffort: (effort) => (sheet.effort = effort),
    draw: (f) => {
      const tall = sheet.fit(f);
      height.value = tall;
      lensHeight.value = tall * reachOf(f.camera);
      focus.value = focusOf(f);
      if (f.changed) write(f);
      sheet.draw(renderer, scene, f.camera);
    },
    dispose: () => bin.empty(),
  };
}

export const theme = painted({
  shell: 0.4,
  outline: (n) => {
    const k = ringed(n) ? 3.1 : 1.9;
    return [k * lightOf(n), k * largest(n)];
  },
  css: {
    dark: { "--space": "#0a0c14" },
    light: { "--space": "#f3f1ee", "--label-bg": "rgb(250 249 246 / 0.78)" },
  },
  paint,
});
