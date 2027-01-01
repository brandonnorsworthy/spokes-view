// Pieces the themes that draw everything themselves share: instanced quads and threads, render targets, the last pass.
import {
  AddEquation,
  BufferAttribute,
  ClampToEdgeWrapping,
  CustomBlending,
  DoubleSide,
  DynamicDrawUsage,
  HalfFloatType,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  Mesh,
  NodeMaterial,
  OneFactor,
  OneMinusSrcAlphaFactor,
  QuadMesh,
  RenderTarget,
  SrcColorFactor,
  ZeroFactor,
  type Color,
  type Node,
  type PerspectiveCamera,
  type Scene,
  type WebGPURenderer,
} from "three/webgpu";
import {
  attribute,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  interleavedGradientNoise,
  mix,
  positionGeometry,
  screenCoordinate,
  screenUV,
  texture,
  uniform,
  varying,
  vec3,
  vec4,
} from "three/tsl";
import type { LinkState, NodeState, PaintFrame } from "../theme";
import { LARGEST } from "../world";

export type F = Node<"float">;
export type V3 = Node<"vec3">;

/** A repeatable stream of numbers from 0 to 1. */
export function dice(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

export type Blend = "add" | "over" | "stain";

/** Unlit paint: added light, laid over (premultiplied), or a stain that darkens what is there. */
export function paint(blend: Blend, depthTest = false): NodeMaterial {
  const m = new NodeMaterial();
  m.transparent = true;
  m.depthTest = depthTest;
  m.depthWrite = false;
  m.side = DoubleSide;
  m.blending = CustomBlending;
  m.blendEquation = AddEquation;
  m.blendSrc = blend === "stain" ? ZeroFactor : OneFactor;
  m.blendDst =
    blend === "add" ? OneFactor : blend === "over" ? OneMinusSrcAlphaFactor : SrcColorFactor;
  // Only what lies over the picture makes it more solid.
  m.blendSrcAlpha = blend === "over" ? OneFactor : ZeroFactor;
  m.blendDstAlpha = blend === "over" ? OneMinusSrcAlphaFactor : OneFactor;
  m.fog = false;
  m.lights = false;
  return m;
}

/** Per-instance numbers by name. */
export class Instances {
  readonly geometry = new InstancedBufferGeometry();
  private readonly lists = new Map<string, InstancedBufferAttribute>();

  private room = 0;

  constructor(private readonly sizes: Record<string, number>) {
    this.count(0);
  }

  /** Draws this many from now on. What was written before is only kept while they fit. */
  count(count: number): void {
    this.geometry.instanceCount = count;
    if (count <= this.room && this.room > 0) return;
    this.room = Math.max(64, 2 ** Math.ceil(Math.log2(count + 1)));
    // Frees the buffers; the geometry itself comes back with the next frame.
    this.geometry.dispose();
    for (const [name, size] of Object.entries(this.sizes)) {
      const a = new InstancedBufferAttribute(new Float32Array(this.room * size), size);
      a.setUsage(DynamicDrawUsage);
      this.geometry.setAttribute(name, a);
      this.lists.set(name, a);
    }
  }

  set(name: string, i: number, ...values: number[]): void {
    const a = this.list(name);
    a.array.set(values, i * a.itemSize);
  }

  list(name: string): InstancedBufferAttribute {
    const a = this.lists.get(name);
    if (!a) throw new Error(`no attribute ${name}`);
    return a;
  }

  /** Sends the named lists, or all of them, to the card. */
  changed(...names: string[]): void {
    for (const name of names.length > 0 ? names : this.lists.keys())
      this.list(name).needsUpdate = true;
  }

  /** A square from -1 to 1. */
  quads(): this {
    this.geometry.setAttribute(
      "position",
      new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3),
    );
    this.geometry.setIndex([0, 1, 2, 0, 2, 3]);
    return this;
  }

  /** A strip: x runs 0 to 1 along it in `steps`, y is -1 and 1 across. */
  strips(steps: number): this {
    const corners = new Float32Array((steps + 1) * 6);
    const index: number[] = [];
    for (let i = 0; i <= steps; i++) {
      corners.set([i / steps, -1, 0, i / steps, 1, 0], i * 6);
      const a = i * 2;
      if (i < steps) index.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
    }
    this.geometry.setAttribute("position", new BufferAttribute(corners, 3));
    this.geometry.setIndex(index);
    return this;
  }

  mesh(material: NodeMaterial, order: number): Mesh {
    const m = new Mesh(this.geometry, material);
    m.frustumCulled = false;
    m.renderOrder = order;
    return m;
  }
}

export const attr = {
  f: (name: string): F => attribute<"float">(name, "float"),
  v2: (name: string): Node<"vec2"> => attribute<"vec2">(name, "vec2"),
  v3: (name: string): V3 => attribute<"vec3">(name, "vec3"),
  v4: (name: string): Node<"vec4"> => attribute<"vec4">(name, "vec4"),
};

/** World size of one drawn pixel at distance 1. Set on every resize. */
export const pixel = uniform(0.001);

/** World size of the picture's height at distance 1, and that height in drawn pixels. */
export const tallness = uniform(1);
export const rows = uniform(1000);

/** The largest radius a node may have on screen, as a part of the height, with all drawn round it. */
export const mostOf = (n: NodeState, around = 1): number => LARGEST[n.form] / around;

/** How much of its full size a node has while it comes or goes; the limit by distance is not in it. */
export const sizeNow = (n: NodeState): number => n.full / (n.node.size || 1);

/** A size that stays under such a part of the height at the place `p`. */
export const within = (size: F, most: F, p: V3): F =>
  size.min(most.mul(tallness).mul(p.sub(cameraPosition).length()));

/** A colour worked out once for each colour it is asked for. */
export function tinted(make: (c: Color) => Color): (c: Color) => Color {
  const known = new Map<string, Color>();
  return (c) => {
    const key = `${String(c.r)},${String(c.g)},${String(c.b)}`;
    let made = known.get(key);
    if (!made) {
      // Colours on their way to another are many, and soon of no more use.
      if (known.size > 500) known.clear();
      known.set(key, (made = make(c)));
    }
    return made;
  };
}

/** A sprite facing the camera: its corner's place for a middle and a radius, both in view space. */
export function facing(middle: V3, radius: F): Node<"vec4"> {
  return cameraProjectionMatrix.mul(vec4(middle.add(vec3(positionGeometry.xy.mul(radius), 0)), 1));
}

export const toView = (p: V3): V3 => cameraViewMatrix.mul(vec4(p, 1)).xyz;

export interface Thread {
  /** Where the strip's corner goes. */
  vertex: Node<"vec4">;
  /** Pixels from the middle of the line. */
  across: F;
  /** 0 at its start, 1 at its end. */
  along: F;
  /** The drawn point, in view space and in the world (vertex stage). */
  view: V3;
  world: V3;
}

/** A straight line from `a` to `b` on a strip `half` pixels to each side. */
export function thread(a: V3, b: V3, half: F): Thread {
  const t = positionGeometry.x;
  const world = mix(a, b, t);
  const view = toView(world);
  const tangent = cameraViewMatrix.mul(vec4(b.sub(a), 0)).xyz;
  const px = view.z.negate().max(0.02).mul(pixel);
  const side = tangent.cross(view).normalize().mul(positionGeometry.y).mul(half).mul(px);
  return {
    vertex: cameraProjectionMatrix.mul(vec4(view.add(side), 1)),
    across: varying(positionGeometry.y.mul(half)),
    along: varying(t),
    view,
    world,
  };
}

/** A picture in linear light that can go above 1. */
export function picture(samples = 0, depth = false): RenderTarget {
  const rt = new RenderTarget(4, 4, { type: HalfFloatType, samples, depthBuffer: depth });
  rt.texture.minFilter = rt.texture.magFilter = LinearFilter;
  rt.texture.wrapS = rt.texture.wrapT = ClampToEdgeWrapping;
  rt.texture.generateMipmaps = false;
  return rt;
}

export const srgb = (c: V3): V3 => {
  const v = c.clamp(0, 1);
  return mix(
    v.mul(12.92),
    v
      .pow(1 / 2.4)
      .mul(1.055)
      .sub(0.055),
    v.step(vec3(0.0031308)),
  );
};

/** Less than one step of noise, which hides the steps in soft gradients. */
export const grain = (amount = 1.5): F =>
  interleavedGradientNoise(screenCoordinate.xy)
    .sub(0.5)
    .mul(amount / 255);

/** Bright light rolls off to white and keeps its hue for longer than a plain clip. */
export const shoulder = (c: V3, from: number): V3 => {
  const peak = c.r.max(c.g).max(c.b);
  const over = peak.sub(from).max(0);
  const room = 1 - from;
  const squeezed = over.div(over.add(room)).mul(room).add(peak.min(from));
  const scaled = c.mul(squeezed.div(peak.max(1e-4)));
  // What was lost in brightness shows as white.
  return mix(scaled, vec3(squeezed), over.div(over.add(2.2)).mul(0.85));
};

/** A full-screen pass. */
export class Pass {
  private readonly quad: QuadMesh;
  readonly material = new NodeMaterial();

  constructor(colour: Node<"vec4">) {
    this.material.fragmentNode = colour;
    this.material.depthTest = false;
    this.material.depthWrite = false;
    this.quad = new QuadMesh(this.material);
  }

  draw(renderer: WebGPURenderer, target: RenderTarget | null): void {
    renderer.setRenderTarget(target);
    this.quad.render(renderer);
  }

  dispose(): void {
    this.material.dispose();
  }
}

/** Everything a look has to give back. */
export class Bin {
  private readonly things: { dispose: () => void }[] = [];
  keep<T extends { dispose: () => void }>(thing: T): T {
    this.things.push(thing);
    return thing;
  }
  empty(): void {
    for (const t of this.things.reverse()) t.dispose();
  }
}

/** A picture in one go: a ground, a scene over it, and the last touch to its colours. */
export class Sheet {
  private readonly target = picture();
  private readonly ground: Pass;
  private readonly last: Pass;
  /** Auto's part of the full resolution. */
  effort = 1;

  constructor(ground: V3, finish: (seen: V3) => V3) {
    this.ground = new Pass(vec4(ground, 1));
    const seen = texture(this.target.texture, screenUV).rgb;
    this.last = new Pass(vec4(srgb(finish(seen)).add(grain()), 1));
  }

  /** Sizes everything for a frame; gives the drawn height in pixels. */
  fit({ width, height, camera }: PaintFrame): number {
    const part = Math.max(0.5, this.effort);
    const tall = Math.max(1, Math.round(height * part));
    this.target.setSize(Math.max(1, Math.round(width * part)), tall);
    tallness.value = 2 * Math.tan((camera.fov * Math.PI) / 360);
    rows.value = tall;
    pixel.value = tallness.value / tall;
    return tall;
  }

  draw(renderer: WebGPURenderer, scene: Scene, camera: PerspectiveCamera): void {
    this.ground.draw(renderer, this.target);
    renderer.autoClear = false;
    renderer.render(scene, camera);
    renderer.autoClear = true;
    this.last.draw(renderer, null);
  }

  dispose(): void {
    this.ground.dispose();
    this.last.dispose();
    this.target.dispose();
  }
}

/** How much further away things are than through an ordinary lens, for the same size. */
export const reachOf = (camera: PerspectiveCamera): number =>
  0.414 / Math.tan((camera.fov * Math.PI) / 360);

/** What is in focus: the near face of the whole, or what the camera circles. */
export function focusOf({ view, camera, radius }: PaintFrame): number {
  const away = Math.hypot(view.pivot.x, view.pivot.y, view.pivot.z);
  const far = view.distance / reachOf(camera) / radius - 0.9;
  return view.distance - Math.max(0, radius - away) * 0.55 * Math.min(1, Math.max(0, far));
}

/** The same hue with its richness scaled and its lightness (0 to 1, as the eye sees it) set. */
export function toned(colour: Color, richness: number, lightness: number): Color {
  const hsl = { h: 0, s: 0, l: 0 };
  colour.getHSL(hsl);
  return colour.clone().setHSL(hsl.h, Math.min(1, hsl.s * richness), lightness);
}

export type Rank = "root" | "area" | "epic" | "parent" | "leaf";

/** What a node is to these themes. */
export const rankOf = (n: Pick<NodeState, "form" | "node">): Rank =>
  n.node.depth === 0
    ? "root"
    : n.form === "area"
      ? "area"
      : n.form === "gem"
        ? "epic"
        : n.form === "sphere"
          ? "parent"
          : "leaf";

/** Every line there is: from each node's parent to it, then the lit links. Gives their number. */
export function eachLine(
  { nodes, links }: Pick<PaintFrame, "nodes" | "links">,
  put: (k: number, a: NodeState, b: NodeState, link: LinkState | null) => void,
): number {
  let k = 0;
  for (const b of nodes) {
    const a = nodes[b.parent];
    if (a && a !== b && b.size > 0.002) put(k++, a, b, null);
  }
  for (const l of links) {
    const [a, b] = [nodes[l.from], nodes[l.to]];
    if (a && b) put(k++, a, b, l);
  }
  return k;
}
