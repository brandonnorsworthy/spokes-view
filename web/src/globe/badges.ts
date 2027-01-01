// The thin marks that stay round a node, the same in every theme: rings for its priority and for
// being next, folded up or loading, the dot of what needs the user, and the arrow on a block. The
// graphics card draws them over the finished picture, in the page's own pixels and colours, and
// works out their size and fading by itself: they are only written when a node or its marks change.
import {
  Color,
  CustomBlending,
  HalfFloatType,
  LinearSRGBColorSpace,
  MaxEquation,
  NearestFilter,
  NodeMaterial,
  NoToneMapping,
  OneFactor,
  RenderTarget,
  Scene,
  Vector2,
  Vector3,
  type PerspectiveCamera,
  type WebGPURenderer,
} from "three/webgpu";
import {
  atan,
  cameraProjectionMatrix,
  cameraViewMatrix,
  float,
  fract,
  mix,
  positionGeometry,
  smoothstep,
  texture,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { pixelSize, type Size } from "./camera";
import type { Detail } from "./details";
import { CORE_SIZE, type Vec3 } from "./layout3d";
import type { MarkColours } from "./marks";
import type { GlobeTheme, NodeState } from "./theme";
import type { Mode } from "./themes";
import { attr, Instances, paint, toView, type F } from "./themes/kit";
import { LARGEST } from "./world";

/** A ring round a node; `away` is how far outside its body, in pixels. */
export interface Band {
  colour: string;
  width: number;
  strength: number;
  /** Pixels drawn and left out in turn, or null for a whole ring. */
  dash: readonly [on: number, off: number] | null;
  away: number;
  /** An inherited priority only shows on a node large enough for it. */
  shy: boolean;
}

/** A node's rings, from its body outward: next, priority, folded up, loading. */
export function bandsOf(detail: Detail, colours: MarkColours): Band[] {
  const bands: Band[] = [];
  const add = (
    colour: string,
    width: number,
    strength = 1,
    dash: Band["dash"] = null,
    shy = false,
  ): void => {
    bands.push({ colour, width, strength, dash, shy, away: 2.5 + 3.5 * bands.length });
  };
  if (detail.next) add(colours.next, 1.3);
  if (detail.priority !== null) {
    const colour = colours.priority[detail.priority - 1] ?? colours.muted;
    if (detail.own) add(colour, 1.5);
    else add(colour, 1, 0.6, [3, 3], true);
  }
  if (detail.closed) add(colours.muted, 1.1, 0.9, [1.5, 3]);
  if (detail.busy) add(colours.busy, 1.6, 1, [6, 6]);
  return bands;
}

/** How large a node is drawn when its theme does not say. */
const outlineOf = (n: NodeState): readonly [number, number] => {
  const k = n.progress === null ? 1.05 : 1.5;
  return [k * n.full, k * LARGEST[n.form]];
};

/** Radius of what a theme draws at a node, and the most of the picture's height that may be. */
export const bodyOf = (theme: GlobeTheme, n: NodeState): readonly [size: number, most: number] =>
  n.node.depth === 0 ? [n.full * theme.shell, 1e3] : (theme.outline ?? outlineOf)(n);

/** The largest a node itself is, as a part of the height; the core has no limit. */
const mostOf = (n: NodeState): number => (n.node.depth === 0 ? 1e3 : LARGEST[n.form]);

const KIND = { ring: 0, dot: 1, arrow: 2 } as const;
/** Radius in pixels from which a node hides the marks of those behind it. */
const HIDES_PX = 5;
/** What nodes hide is worked out at this part of the page's pixels. */
const COARSE = 0.5;
const ALWAYS = [-2, -1] as const;

export class Badges {
  private readonly scene = new Scene();
  private readonly screens = new Scene();
  private readonly marks = new Instances({ place: 4, body: 4, ink: 4, look: 4, fade: 4 }).quads();
  /** A disc for every node, which leaves how near it is in the picture `hidden` reads. */
  private readonly discs = new Instances({ place: 4, most: 1 }).quads();
  private readonly hidden = new RenderTarget(4, 4, { type: HalfFloatType, depthBuffer: false });
  private readonly materials: NodeMaterial[];
  /** World size of a page pixel at distance 1, and how many of those a drawn pixel is. */
  private readonly pixel = uniform(0.001);
  private readonly grain = uniform(1);
  private readonly height = uniform(1000);
  private readonly lens = uniform(new Vector2(1, 1));
  private readonly middle = uniform(0);
  private readonly core = uniform(1);
  private readonly glow = uniform(0);
  private readonly edge = uniform(new Vector3());
  private readonly alert = uniform(new Vector3());
  private readonly known = new Map<string, Color>();
  private colours: MarkColours | null = null;
  private count = 0;

  constructor() {
    this.hidden.texture.minFilter = this.hidden.texture.magFilter = NearestFilter;
    this.hidden.texture.generateMipmaps = false;
    this.materials = [this.shadeMarks(), this.shadeDiscs()];
    const [marks, discs] = this.materials as [NodeMaterial, NodeMaterial];
    this.scene.add(this.marks.mesh(marks, 0));
    this.screens.add(this.discs.mesh(discs, 0));
  }

  dress(colours: MarkColours, mode: Mode, shell: number): void {
    this.colours = colours;
    this.known.clear();
    const plain = (c: Color): [number, number, number] => [c.r, c.g, c.b];
    this.edge.value.set(...plain(this.raw(colours.background)));
    this.alert.value.set(...plain(this.raw(colours.alert)));
    // Only on a dark picture do they shine.
    this.glow.value = mode === "dark" ? 0.16 : 0;
    this.core.value = CORE_SIZE * shell;
  }

  /** A page colour as it is: these marks are mixed like the page's, not like light. */
  private raw(colour: string): Color {
    let c = this.known.get(colour);
    if (!c) this.known.set(colour, (c = new Color().setStyle(colour, LinearSRGBColorSpace)));
    return c;
  }

  /** Radius in page pixels of a node of this size at `at`, in front of the camera. */
  private radius(size: F, most: F, at: ReturnType<typeof toView>): F {
    const limit = most.mul(this.pixel).mul(this.height).mul(at.length());
    return size.min(limit).div(at.z.negate().max(0.01).mul(this.pixel));
  }

  private shadeMarks(): NodeMaterial {
    const m = paint("over");
    const { pixel, grain, height, middle, core } = this;
    // place: where, and the node's size. body: the most of the height that may be, the radius the
    // theme draws and the most of that, pixels outside it; for an arrow, which way it points.
    const [place, body, ink, look, fade] = [
      attr.v4("place"),
      attr.v4("body"),
      attr.v4("ink"),
      attr.v4("look"),
      attr.v4("fade"),
    ];
    const kind = look.w;
    const isDot = kind.greaterThan(0.5).and(kind.lessThan(1.5));
    const isArrow = kind.greaterThan(1.5);
    const at = toView(place.xyz);
    const z = at.z.negate();
    const r = this.radius(place.w, body.x, at);
    const drawn = body.y.div(z.max(0.01).mul(pixel)).min(body.z.mul(height));

    const dot = r.mul(0.35).clamp(2, 3.6);
    const ring = isDot.select(dot, drawn.add(body.w));
    const aside = isDot.select(r.max(3).mul(0.8).add(1), float(0));
    const half = isArrow.select(float(12), isDot.select(dot.add(2.5), ring.add(look.x).add(3)));

    // The core in the way: the sight line to the node passes through it before it gets there.
    const heart = cameraViewMatrix.mul(vec4(0, 0, 0, 1)).xyz;
    const near = heart.dot(at).div(at.dot(at).max(1e-4));
    const clear = heart
      .sub(at.mul(near))
      .length()
      .greaterThanEqual(core)
      .or(near.lessThanEqual(0))
      .or(near.greaterThanEqual(1));
    // Another node in the way of this one's middle.
    const spot = at.xy.div(z.max(0.01)).div(this.lens).mul(vec2(0.5, -0.5)).add(0.5);
    const inside = spot.x
      .greaterThan(0)
      .and(spot.x.lessThan(1))
      .and(spot.y.greaterThan(0))
      .and(spot.y.lessThan(1));
    // 1 over the distance, so an empty place is 0. Kept with few digits, hence the margin.
    const before = texture(this.hidden.texture, spot).level(float(0)).r;
    const open = before.mul(z.sub(0.05)).lessThanEqual(1.002).or(inside.not());

    const light = smoothstep(fade.x, fade.y, r)
      .mul(smoothstep(fade.z, fade.w, r))
      .mul(z.greaterThan(middle.add(1)).select(float(0.45), float(1)));
    const strength = ink.w.mul(isArrow.select(float(1), clear.and(open).select(light, float(0))));
    const shown = strength.greaterThan(0.02).and(z.greaterThan(0.3));
    const reach = shown.select(half, float(0));
    const corner = positionGeometry.xy.mul(reach).add(vec2(aside, aside));
    m.vertexNode = cameraProjectionMatrix.mul(vec4(at.add(vec3(corner.mul(z.mul(pixel)), 0)), 1));

    // A straight line's direction on the picture, from that in front of the camera.
    const way = cameraViewMatrix.mul(vec4(body.xyz, 0)).xyz;
    const turn = way.xy.mul(z).add(at.xy.mul(way.z));
    const facing = turn.div(turn.length().max(1e-6));

    const p = varying(positionGeometry.xy.mul(half));
    const size = varying(ring);
    const alpha = varying(strength);
    const hue = varying(ink.xyz);
    const style = varying(look);
    const point = varying(facing);
    const cover = (outside: F): F => outside.div(grain).oneMinus().sub(0.5).clamp(0, 1);

    const out = p.length();
    const off = out.sub(size).abs();
    const whole = cover(off.sub(style.x.mul(0.5)));
    const shine = cover(off.sub(style.x.mul(0.5).add(1.5))).mul(this.glow);
    // A whole number of dashes goes round, starting on the right.
    const round = size.mul(2 * Math.PI);
    const step = style.y.add(style.z);
    const many = round.div(step.max(0.1)).round().max(4);
    const each = round.div(many);
    const long = each.mul(style.y.div(step.max(0.1)));
    const along = fract(
      atan(p.y.negate(), p.x)
        .div(2 * Math.PI)
        .mul(many)
        .sub(long.div(each).mul(0.5))
        .add(0.5),
    )
      .sub(0.5)
      .abs()
      .mul(each);
    const dashed = whole.mul(cover(along.sub(long.mul(0.5))));
    const ringed = style.y.greaterThan(0).select(dashed, whole.add(shine.mul(whole.oneMinus())));

    // Along and across the arrow: its tip is 9 pixels ahead, its back 6 behind and 12 wide.
    const ahead = p.dot(point);
    const across = p.x.mul(point.y).sub(p.y.mul(point.x)).abs();
    const tip = ahead
      .negate()
      .sub(6)
      .max(ahead.mul(6).add(across.mul(15)).sub(54).div(Math.hypot(6, 15)));
    const isMark = style.w.greaterThan(0.5);
    const isTip = style.w.greaterThan(1.5);
    const solid = isTip.select(tip, out.sub(size));
    const rim = isTip.select(float(1.25), float(1.2));
    const filled = cover(solid);
    const colour = isMark.select(mix(this.edge, this.alert, filled), hue);
    const a = alpha.mul(isMark.select(cover(solid.sub(rim)), ringed)).clamp(0, 1);
    m.fragmentNode = vec4(colour.mul(a), a);
    return m;
  }

  private shadeDiscs(): NodeMaterial {
    const m = paint("add");
    // The largest wins: that is the nearest.
    m.blending = CustomBlending;
    m.blendEquation = MaxEquation;
    m.blendSrc = m.blendDst = m.blendSrcAlpha = m.blendDstAlpha = OneFactor;
    const place = attr.v4("place");
    const at = toView(place.xyz);
    const z = at.z.negate();
    const r = this.radius(place.w, attr.f("most"), at);
    const reach = r.greaterThan(HIDES_PX).and(z.greaterThan(0.3)).select(r.mul(0.9), float(0));
    m.vertexNode = cameraProjectionMatrix.mul(
      vec4(at.add(vec3(positionGeometry.xy.mul(reach).mul(z).mul(this.pixel), 0)), 1),
    );
    const within = varying(positionGeometry.xy).length().step(1);
    m.fragmentNode = vec4(varying(float(1).div(z.max(0.3))).mul(within), 0, 0, 1);
    return m;
  }

  /** Writes down every node's marks; `arrows`: the blocks that have one, by their two ends. */
  write(
    nodes: Iterable<NodeState>,
    theme: GlobeTheme,
    detailOf: (id: number) => Detail | null,
    arrows: readonly (readonly [from: Vec3, to: Vec3])[],
  ): void {
    const { colours, marks, discs } = this;
    if (!colours) return;
    const all = [...nodes];
    const marked = all.flatMap((n) => {
      const detail = detailOf(n.node.id);
      return detail ? [{ n, detail, bands: bandsOf(detail, colours) }] : [];
    });
    const dots = marked.filter((m) => m.detail.alert);
    this.count = marked.reduce((sum, m) => sum + m.bands.length, dots.length + arrows.length);
    marks.count(this.count);
    if (this.count === 0) return;

    let i = 0;
    const about = ({ n, detail }: (typeof marked)[number], away: number, shy: boolean): void => {
      const [size, most] = bodyOf(theme, n);
      const urgent = detail.alert || (detail.own && detail.priority === 1);
      marks.set("place", i, n.x, n.y, n.z, n.full);
      marks.set("body", i, mostOf(n), size, most, away);
      marks.set("fade", i, ...(urgent ? [2, 3.5] : [4, 7.5]), ...(shy ? [6, 11] : ALWAYS));
    };
    for (const m of marked)
      for (const b of m.bands) {
        const { r, g, b: blue } = this.raw(b.colour);
        about(m, b.away, b.shy);
        marks.set("ink", i, r, g, blue, b.strength * (1 - 0.9 * m.n.dim));
        marks.set("look", i++, b.width, ...(b.dash ?? [0, 0]), KIND.ring);
      }
    for (const m of dots) {
      about(m, 0, false);
      marks.set("ink", i, 0, 0, 0, 1 - 0.9 * m.n.dim);
      marks.set("look", i++, 0, 0, 0, KIND.dot);
    }
    for (const [a, b] of arrows) {
      marks.set("place", i, (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2, 0);
      marks.set("body", i, b.x - a.x, b.y - a.y, b.z - a.z, 0);
      marks.set("fade", i, ...ALWAYS, ...ALWAYS);
      marks.set("ink", i, 0, 0, 0, 1);
      marks.set("look", i++, 0, 0, 0, KIND.arrow);
    }
    marks.changed();

    discs.count(all.length);
    all.forEach((n, k) => {
      discs.set("place", k, n.x, n.y, n.z, n.full);
      discs.set("most", k, mostOf(n));
    });
    discs.changed();
  }

  /** Draws them over what is on the canvas. `middle`: how far off the globe's own middle is. */
  draw(
    renderer: WebGPURenderer,
    camera: PerspectiveCamera,

    size: Size,
    middle: number,
  ): void {
    if (this.count === 0) return;
    this.pixel.value = pixelSize(size);
    this.grain.value = 1 / renderer.getPixelRatio();
    this.height.value = size.height;
    this.middle.value = middle;
    const tall = (pixelSize(size) * size.height) / 2;
    this.lens.value.set((tall * size.width) / size.height, tall);
    const [width, height] = [size.width, size.height].map((v) =>
      Math.max(1, Math.round(v * COARSE)),
    );
    this.hidden.setSize(width ?? 1, height ?? 1);

    const { toneMapping, outputColorSpace, autoClear } = renderer;
    const clear = renderer.getClearColor(new Color());
    const alpha = renderer.getClearAlpha();
    renderer.toneMapping = NoToneMapping;
    renderer.outputColorSpace = LinearSRGBColorSpace;
    try {
      renderer.setClearColor(0, 0);
      renderer.setRenderTarget(this.hidden);
      renderer.render(this.screens, camera);
      renderer.setRenderTarget(null);
      renderer.autoClear = false;
      renderer.render(this.scene, camera);
    } finally {
      renderer.setRenderTarget(null);
      renderer.toneMapping = toneMapping;
      renderer.outputColorSpace = outputColorSpace;
      renderer.autoClear = autoClear;
      renderer.setClearColor(clear, alpha);
    }
  }

  dispose(): void {
    this.marks.geometry.dispose();
    this.discs.geometry.dispose();
    this.hidden.dispose();
    for (const m of this.materials) m.dispose();
  }
}
