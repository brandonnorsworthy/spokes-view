// Lines as threads, straight and a hair wide at any distance, and the rings that show how much of a
// parent is done. Where they run is the same in every theme; the theme shades them.
import {
  AddEquation,
  BufferAttribute,
  CustomBlending,
  DoubleSide,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  OneFactor,
  OneMinusSrcAlphaFactor,
  ZeroFactor,
  type Color,
  type Node,
  type TextureNode,
} from "three/webgpu";
import {
  attribute,
  cameraFar,
  cameraNear,
  cameraProjectionMatrix,
  cameraViewMatrix,
  exp,
  float,
  fract,
  instanceIndex,
  mix,
  perspectiveDepthToViewZ,
  positionGeometry,
  screenUV,
  smoothstep,
  varying,
  vec3,
  vec4,
} from "three/tsl";
import type { Vec3 } from "./layout3d";
import type { AirInputs, LineStyle } from "./theme";

/** Half the width of the strip a thread is drawn on, in pixels: room for its soft edge. */
const STRIP_PX = 2;
/** Threads this near the camera have faded out, and are whole again at the second distance. */
const TOO_CLOSE = [0.4, 2.2] as const;
/** Pieces a ring is drawn in. */
const ROUND = 72;

/**
 * Unlit things over the picture. Light is added and leaves how solid the picture is (alpha)
 * alone; paint covers what is behind it, with its colour already multiplied by its alpha.
 */
export function unlitMaterial(blend: LineStyle["blend"] = "add"): MeshBasicNodeMaterial {
  const over = blend === "over";
  const material = new MeshBasicNodeMaterial({
    transparent: true,
    blending: CustomBlending,
    blendEquation: AddEquation,
    blendSrc: OneFactor,
    blendDst: over ? OneMinusSrcAlphaFactor : OneFactor,
    blendSrcAlpha: over ? OneFactor : ZeroFactor,
    blendDstAlpha: over ? OneMinusSrcAlphaFactor : OneFactor,
    depthTest: false,
    depthWrite: false,
    side: DoubleSide,
  });
  material.fog = false;
  return material;
}

/** Hidden behind solid things; `z` is the drawn point's own depth in front of the camera. */
const inFrontOf = (depth: TextureNode, z: Node<"float">): Node<"float"> =>
  z
    .sub(perspectiveDepthToViewZ(depth.sample(screenUV).r, cameraNear, cameraFar))
    .add(0.03)
    .mul(16)
    .clamp(0, 1);

/** 1 for what lies behind the core's glass, seen through it. */
const behindCore = (place: Node<"vec3">, shell: Node<"float">): Node<"float"> => {
  const core = cameraViewMatrix.mul(vec4(0, 0, 0, 1)).xyz;
  const sight = place.normalize();
  const miss = core.sub(sight.mul(core.dot(sight))).length();
  return smoothstep(shell.mul(0.94), shell, miss)
    .oneMinus()
    .mul(smoothstep(0, 0.5, core.z.sub(place.z)));
};

/** A flat strip along x from 0 to 1, in `steps` pieces, with y from -1 to 1 across it. */
function strip(steps: number): InstancedBufferGeometry {
  const geometry = new InstancedBufferGeometry();
  const corners = new Float32Array((steps + 1) * 6);
  const index: number[] = [];
  for (let i = 0; i <= steps; i++) {
    corners.set([i / steps, -1, 0, i / steps, 1, 0], i * 6);
    const a = i * 2;
    if (i < steps) index.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
  }
  geometry.setAttribute("position", new BufferAttribute(corners, 3));
  geometry.setIndex(index);
  geometry.instanceCount = 0;
  return geometry;
}

/** Many strips drawn in one go, each with four numbers of each name. */
class Strips<Name extends string> {
  readonly mesh: Mesh<InstancedBufferGeometry, MeshBasicNodeMaterial>;
  protected readonly data: Record<Name, InstancedBufferAttribute>;

  protected constructor(
    readonly capacity: number,
    steps: number,
    names: readonly Name[],
    blend: LineStyle["blend"],
  ) {
    const geometry = strip(steps);
    this.data = Object.fromEntries(
      names.map((name) => {
        const a = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
        a.setUsage(DynamicDrawUsage);
        geometry.setAttribute(name, a);
        return [name, a];
      }),
    ) as Record<Name, InstancedBufferAttribute>;
    this.mesh = new Mesh(geometry, unlitMaterial(blend));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
  }

  /** Where the strip runs, in front of the camera, and what colour and how strong it is. */
  protected shade(
    point: Node<"vec3">,
    along: Node<"vec3">,
    pixel: Node<"float">,
    colour: Node<"vec3">,
    strength: Node<"float">,
  ): void {
    const px = point.z.negate().max(0.01).mul(pixel);
    const side = along.cross(point).normalize().mul(positionGeometry.y).mul(px.mul(STRIP_PX));
    const { material } = this.mesh;
    material.vertexNode = cameraProjectionMatrix.mul(vec4(point.add(side), 1));
    // Added light has no use for alpha; paint covers by it.
    const cover = strength.clamp(0, 1);
    material.colorNode =
      material.blendDst === OneFactor
        ? vec4(colour.mul(strength), 1)
        : vec4(colour.mul(cover), cover);
  }

  commit(count: number): void {
    this.mesh.geometry.instanceCount = count;
    this.mesh.visible = count > 0;
    for (const a of Object.values<InstancedBufferAttribute>(this.data)) a.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

const four = (name: string): Node<"vec4"> => attribute<"vec4">(name, "vec4");

/** How much of a point at `at`, in front of the camera, is to be seen. */
const seen = (inputs: AirInputs, at: Node<"vec3">): Node<"float"> =>
  inFrontOf(inputs.depth, at.z)
    .mul(behindCore(at, inputs.shell).mul(0.9).oneMinus())
    .mul(smoothstep(inputs.fadeFrom, inputs.fadeTo, at.z.negate()).oneMinus())
    .mul(smoothstep(TOO_CLOSE[0], TOO_CLOSE[1], at.z.negate()));

export class Beams extends Strips<"lineStart" | "lineEnd" | "startTint" | "endTint"> {
  /** `link`: as bright at its far end as at its start. */
  constructor(capacity: number, inputs: AirInputs, style: LineStyle, link: boolean) {
    super(capacity, 8, ["lineStart", "lineEnd", "startTint", "endTint"], style.blend);
    const from = four("lineStart");
    const to = four("lineEnd").xyz;
    const t = positionGeometry.x;
    const point = cameraViewMatrix.mul(vec4(mix(from.xyz, to, t), 1)).xyz;
    const way = cameraViewMatrix.mul(vec4(to.sub(from.xyz), 0)).xyz;

    const at = varying(point);
    const along = varying(t);
    const length = varying(to.sub(from.xyz).length());
    const away = along.mul(length);
    // The core hides the ends inside it.
    const core = cameraViewMatrix.mul(vec4(0, 0, 0, 1)).xyz;
    const outside = smoothstep(inputs.shell, inputs.shell.mul(1.2), at.sub(core).length());
    // Many lines leaving one node lie over each other there: each starts faint, so together they
    // are about as bright as one.
    const gather = away.div(varying(from.w).max(1e-3)).clamp(0.06, 1);
    const strength = style
      .strength(
        {
          across: varying(positionGeometry.y).mul(STRIP_PX),
          along,
          length,
          away,
          depth: at.z.negate(),
          own: varying(fract(float(instanceIndex).mul(0.618034))),
          time: inputs.time,
        },
        link,
      )
      .mul(seen(inputs, at))
      .mul(outside)
      .mul(link ? float(1) : gather);
    const first = varying(four("startTint"));
    const last = varying(four("endTint"));
    this.shade(
      point,
      way,
      inputs.pixel,
      mix(first.xyz, last.xyz, along),
      strength.mul(mix(first.w, last.w, along)),
    );
  }

  /**
   * Line `i`, from `a` to `b`, with the colour of each end. `gather`: how far from its start it
   * shares its place with others.
   */
  set(i: number, a: Vec3, b: Vec3, ca: Color, cb: Color, strength: number, gather = 0): void {
    const { lineStart, lineEnd, startTint, endTint } = this.data;
    lineStart.setXYZW(i, a.x, a.y, a.z, gather);
    lineEnd.setXYZW(i, b.x, b.y, b.z, 0);
    startTint.setXYZW(i, ca.r, ca.g, ca.b, strength);
    endTint.setXYZW(i, cb.r, cb.g, cb.b, strength);
  }
}

/**
 * Progress rings: the 2D map's, always facing the camera. The done part runs clockwise from the
 * top, over a faint whole circle.
 */
export class Rings extends Strips<"middle" | "ring" | "hue"> {
  constructor(capacity: number, inputs: AirInputs, blend: LineStyle["blend"], done: Color) {
    super(capacity, ROUND, ["middle", "ring", "hue"], blend);
    const middle = four("middle");
    // x: part done; y, z: strength of that part and of the rest.
    const ring = four("ring");
    const turn = positionGeometry.x.mul(2 * Math.PI);
    const centre = cameraViewMatrix.mul(vec4(middle.xyz, 1)).xyz;
    const point = centre.add(vec3(turn.sin(), turn.cos(), 0).mul(middle.w));
    const way = vec3(turn.cos(), turn.sin().negate(), 0);

    const at = varying(point);
    const across = varying(positionGeometry.y).mul(STRIP_PX);
    const values = varying(ring);
    const isDone = varying(positionGeometry.x).lessThan(values.x).select(float(1), float(0));
    // A ring only a few pixels wide is a smudge, so it fades away with distance.
    const wide = varying(middle.w.div(centre.z.negate().max(0.01).mul(inputs.pixel)));
    const strength = exp(across.mul(across).mul(-1.6))
      .mul(mix(values.z, values.y, isDone))
      .mul(seen(inputs, at))
      .mul(smoothstep(2.5, 7, wide));
    const colour = mix(varying(four("hue")).xyz, vec3(done.r, done.g, done.b), isDone);
    this.shade(point, way, inputs.pixel, colour, strength);
  }

  set(
    i: number,
    at: Vec3,
    radius: number,
    progress: number,
    rest: Color,
    strength: { done: number; rest: number },
  ): void {
    const { middle, ring, hue } = this.data;
    middle.setXYZW(i, at.x, at.y, at.z, radius);
    // Past 1, so the last piece of a finished ring is not lost to rounding.
    ring.setXYZW(i, progress >= 1 ? 2 : progress, strength.done, strength.rest, 0);
    hue.setXYZW(i, rest.r, rest.g, rest.b, 1);
  }
}
