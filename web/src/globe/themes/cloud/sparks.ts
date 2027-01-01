// The lights in the cloud and the hairlines between them, drawn sharp at full size and dimmed by
// the vapour in front of them.
import { Color, Scene, type PerspectiveCamera, type WebGPURenderer } from "three/webgpu";
import {
  atan,
  exp,
  float,
  mix,
  positionGeometry,
  smoothstep,
  varying,
  vec3,
  vec4,
} from "three/tsl";
import type { PaintFrame } from "../../theme";
import {
  attr,
  Bin,
  eachLine,
  facing,
  Instances,
  paint,
  picture,
  pixel,
  rankOf,
  thread,
  toView,
  type F,
  type Rank,
  type V3,
} from "../kit";

const POWER: Record<Rank, number> = { root: 2.4, area: 2.2, epic: 1.25, parent: 0.85, leaf: 0.42 };
/** Radius of the light itself next to the node's size. */
const BULB: Record<Rank, number> = { root: 0.14, area: 0.33, epic: 0.3, parent: 0.3, leaf: 0.36 };

export class Sparks {
  private readonly bin = new Bin();
  readonly target = this.bin.keep(picture());
  private readonly scene = new Scene();
  private readonly lines = new Instances({ lineFrom: 3, lineTo: 3, hue: 4, lit: 4 }).strips(12);
  private readonly dots = new Instances({ middle: 4, hue: 4, lit: 4, part: 1 }).quads();
  private readonly none = new Color(0, 0, 0);

  constructor(
    private readonly dark: boolean,
    private readonly done: Color,
    private readonly focus: Color,
    private readonly veil: (p: V3) => F,
  ) {
    this.bin.keep(this.lines.geometry);
    this.bin.keep(this.dots.geometry);
    this.drawLines();
    this.drawDots();
  }

  /** `tint` is a node's colour here, `pull` how strongly it gathers the vapour round it. */
  write(f: PaintFrame, tint: readonly Color[], pull: (id: number) => number): void {
    const { lines, dots } = this;
    lines.count(f.nodes.length + f.links.length);
    const count = eachLine(f, (k, a, b, link) => {
      lines.set("lineFrom", k, a.x, a.y, a.z);
      lines.set("lineTo", k, b.x, b.y, b.z);
      const own = tint[f.nodes.indexOf(b, k)] ?? b.colour;
      // The way to the selected node has the colour of the ring round it.
      const hue = link?.colour ?? (b.path > 0 ? own.clone().lerp(this.focus, b.path) : own);
      lines.set("hue", k, hue.r, hue.g, hue.b, link ? Math.min(1, link.lit / 2) : 0);
      lines.set("lit", k, Math.max(a.hover, b.hover), b.selected, b.path, link ? 0 : b.dim);
    });
    lines.count(count);
    lines.changed();
    dots.count(f.nodes.length);
    f.nodes.forEach((n, i) => {
      const rank = rankOf(n);
      const c = tint[i] ?? n.colour;
      dots.set("middle", i, n.x, n.y, n.z, n.size * BULB[rank]);
      dots.set("hue", i, c.r, c.g, c.b, POWER[rank] * (0.8 + n.glow * 1.8));
      dots.set("lit", i, pull(n.node.id), n.selected, n.path, n.dim);
      dots.set("part", i, n.progress ?? -1);
    });
    dots.changed();
  }

  draw(renderer: WebGPURenderer, camera: PerspectiveCamera): void {
    renderer.setRenderTarget(this.target);
    renderer.setClearColor(this.none, 0);
    renderer.render(this.scene, camera);
  }

  dispose(): void {
    this.bin.empty();
  }

  private drawLines(): void {
    const { dark } = this;
    const [from, to] = [attr.v3("lineFrom"), attr.v3("lineTo")];
    const hue = varying(attr.v4("hue"));
    const wide = attr.v4("hue").w.mul(0.5).add(attr.v4("lit").z.mul(0.35)).add(1);
    const t = thread(from, to, wide.mul(2));
    const thick = varying(wide);
    const shown = varying(this.veil(mix(from, to, positionGeometry.x)));
    const lit = varying(attr.v4("lit"));
    const near = varying(smoothstep(0.8, 4, t.view.z.negate()));
    const across = t.across.div(thick);
    // A lit link shows through the cloud; a plain thread is part of it.
    const clear = hue.w.max(lit.z.mul(0.5));
    const on = exp(across.mul(across).mul(-1.5))
      .mul(mix(shown.mul(0.97).add(0.03), float(1), clear.mul(0.8)))
      .mul(near);
    const a = on
      .mul(
        lit.z
          .mul(0.7)
          .add(lit.x.mul(0.22))
          .add(hue.w.mul(0.85))
          .add(dark ? 0.03 : 0.07),
      )
      .mul(lit.w.mul(0.75).oneMinus())
      .clamp(0, 1);
    const m = this.bin.keep(paint("over"));
    m.vertexNode = t.vertex;
    m.fragmentNode = dark
      ? vec4(hue.rgb.mul(a).mul(1.6), hue.w.mul(a).mul(0.5))
      : vec4(hue.rgb.mul(a), a.mul(0.8));
    this.scene.add(this.lines.mesh(m, 1));
  }

  private drawDots(): void {
    const { dark } = this;
    const middle = attr.v4("middle");
    const view = toView(middle.xyz);
    const px = view.z.negate().max(0.05).mul(pixel);
    const state = attr.v4("lit");
    const pull = state.x;
    const own = middle.w.mul(pull.mul(0.5).add(1)).div(px).max(0.8);
    const reach = own.mul(8).add(4).min(own.mul(3).add(110));
    const m = this.bin.keep(paint("over"));
    m.vertexNode = facing(view, reach.mul(px));
    const q = varying(positionGeometry.xy.mul(reach));
    const r = q.length();
    const core = varying(own);
    const shown = varying(mix(this.veil(middle.xyz).pow(0.55), float(1), pull.mul(0.75))).mul(
      varying(smoothstep(0.6, 2, view.z.negate())),
    );
    const hue = varying(attr.v4("hue"));
    const lit = varying(state);
    const part = varying(attr.f("part"));

    // A filament no larger than a few pixels, with its light falling off in the node's own colour:
    // close up that is a glowing thing with a middle, not a white disc.
    const wire = core.min(core.mul(0.3).add(1.9));
    const filament = smoothstep(wire.add(0.7), wire.mul(0.25).sub(0.3), r);
    const u = r.div(core.mul(1.9).add(1));
    const flesh = exp(u.mul(u).mul(-2.6)).mul(smoothstep(2, 9, core));
    const edge = r.div(varying(reach));
    const fall = edge.mul(edge).oneMinus().max(0).pow(2).div(r.div(core).pow(2).mul(0.9).add(1));
    const power = hue.w
      .mul(lit.x.add(lit.y.mul(0.5)).mul(0.8).add(1))
      .mul(lit.w.mul(0.8).oneMinus());

    // How much of it is done, as the 2D map draws it; only where there is room for a ring.
    const rim = r.sub(core.mul(2.5).add(3));
    const ringed = smoothstep(1.8, 3.4, core)
      .mul(part.greaterThan(-0.5).select(float(1), float(0)))
      .mul(shown.mul(0.6).add(0.4))
      .mul(lit.w.mul(0.8).oneMinus());
    const line = exp(rim.div(core.mul(0.08).add(0.95)).pow(2).mul(-1)).mul(ringed);
    const groove = exp(rim.div(core.mul(0.16).add(2.1)).pow(2).mul(-1)).mul(ringed);
    const turn = atan(q.x, q.y)
      .div(Math.PI * 2)
      .add(1)
      .fract();
    const full = part
      .greaterThan(turn)
      .select(float(1), float(0))
      .mul(part.greaterThan(0.001).select(float(1), float(0)));
    const green = vec3(this.done.r, this.done.g, this.done.b);

    if (dark) {
      const light = mix(hue.rgb, vec3(1, 0.88, 0.7), 0.72)
        .mul(filament)
        .mul(power.add(0.5))
        .mul(2.4)
        .add(hue.rgb.mul(flesh).mul(power.mul(0.5).add(0.45)))
        .add(hue.rgb.mul(fall).mul(power).mul(0.5))
        .mul(shown)
        .mul(lit.w.mul(0.6).oneMinus());
      // A dark groove under the ring, so it reads on bright vapour as well.
      const ring = mix(hue.rgb.mul(0.34), green.mul(1.25), full).mul(line);
      const under = groove.mul(full.mul(0.25).add(0.6));
      m.fragmentNode = vec4(
        light.mul(under.mul(0.7).oneMinus()).add(ring),
        flesh.mul(shown).mul(0.35).max(under),
      );
    } else {
      // On a bright cloud a light shows by its colour: deep round a white-hot middle.
      const deep = hue.rgb.pow(vec3(1.7));
      const halo = fall
        .mul(0.55)
        .mul(power.min(1.5))
        .max(flesh.mul(0.94))
        .max(smoothstep(core.mul(1.15).add(0.9), core.mul(0.7), r).mul(0.9))
        .clamp(0, 1)
        .mul(shown.mul(0.85).add(0.15))
        .mul(lit.w.mul(0.75).oneMinus());
      const hot = filament
        .mul(shown.mul(0.9).add(0.1))
        .mul(smoothstep(1.2, 3, core))
        .mul(lit.w.mul(0.8).oneMinus());
      const lamp = vec4(
        mix(mix(hue.rgb, deep, flesh.max(0.35)).mul(halo), vec3(1.9, 1.8, 1.6), hot),
        halo.add(hot.mul(halo.oneMinus())),
      );
      const ring = line.mul(full.mul(0.65).add(0.3));
      m.fragmentNode = vec4(
        mix(lamp.rgb, mix(deep, green, full), ring),
        lamp.a.add(ring.mul(lamp.a.oneMinus())),
      );
    }
    this.scene.add(this.dots.mesh(m, 2));
  }
}
