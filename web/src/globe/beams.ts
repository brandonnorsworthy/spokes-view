// Lines as threads of light: straight, a hair wide at any distance, added onto the picture. The
// glow round them comes from bloom.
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
  ZeroFactor,
  type Color,
  type Matrix4,
  type Node,
  type TextureNode,
  type UniformNode,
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
  vec4,
} from "three/tsl";
import type { Vec3 } from "./layout3d";

const STEPS = 8;
/** Half the width of the strip a thread is drawn on, in pixels: room for its soft edge. */
const STRIP_PX = 2;
/** Threads this near the camera have faded out, and are whole again at the second distance. */
const TOO_CLOSE = [0.4, 2.2] as const;

/** Unlit light added onto the picture, leaving how solid it is (alpha) alone. */
export function glowMaterial(): MeshBasicNodeMaterial {
  const material = new MeshBasicNodeMaterial({
    transparent: true,
    blending: CustomBlending,
    blendEquation: AddEquation,
    blendSrc: OneFactor,
    blendDst: OneFactor,
    blendSrcAlpha: ZeroFactor,
    blendDstAlpha: OneFactor,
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

/** What every beam's shader reads besides its own line. */
export interface BeamInputs {
  /** The solid things' depth, so lines go behind them. */
  depth: TextureNode;
  /** World size of a page pixel at distance 1, and how many drawn pixels that is. */
  pixel: UniformNode<"float", number>;
  /** Distances from the camera where lines start and finish fading away. */
  fadeFrom: UniformNode<"float", number>;
  fadeTo: UniformNode<"float", number>;
  /** Seconds of movement so far: it stands still when the globe does. */
  time: UniformNode<"float", number>;
  /** Radius of the glass round the core. */
  shell: UniformNode<"float", number>;
}

export class Beams {
  readonly mesh: Mesh<InstancedBufferGeometry, MeshBasicNodeMaterial>;
  private readonly attributes: InstancedBufferAttribute[];

  /** `even`: as bright at its far end as at its start, which is right for a link. */
  constructor(
    readonly capacity: number,
    inputs: BeamInputs,
    even: boolean,
  ) {
    const geometry = new InstancedBufferGeometry();
    const corners = new Float32Array((STEPS + 1) * 6);
    const index: number[] = [];
    for (let i = 0; i <= STEPS; i++) {
      corners.set([i / STEPS, -1, 0, i / STEPS, 1, 0], i * 6);
      const a = i * 2;
      if (i < STEPS) index.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
    }
    geometry.setAttribute("position", new BufferAttribute(corners, 3));
    geometry.setIndex(index);
    this.attributes = ["lineStart", "lineEnd", "startTint", "endTint"].map((name) => {
      const a = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
      a.setUsage(DynamicDrawUsage);
      geometry.setAttribute(name, a);
      return a;
    });
    geometry.instanceCount = 0;

    const from = attribute<"vec3">("lineStart", "vec3");
    const to = attribute<"vec3">("lineEnd", "vec3");
    const t = positionGeometry.x;
    const viewPoint = cameraViewMatrix.mul(vec4(mix(from, to, t), 1)).xyz;
    const viewTangent = cameraViewMatrix.mul(vec4(to.sub(from), 0)).xyz;
    const px = viewPoint.z.negate().max(0.01).mul(inputs.pixel);
    const side = viewTangent
      .cross(viewPoint)
      .normalize()
      .mul(positionGeometry.y)
      .mul(px.mul(STRIP_PX));

    const across = varying(positionGeometry.y).mul(STRIP_PX);
    const along = varying(t);
    const long = varying(to.sub(from).length());
    const place = varying(viewPoint);
    const lineZ = place.z;
    const thread = exp(across.mul(across).mul(-2.6));
    const inFront = inFrontOf(inputs.depth, lineZ);
    const near = smoothstep(inputs.fadeFrom, inputs.fadeTo, lineZ.negate()).oneMinus();
    const close = smoothstep(TOO_CLOSE[0], TOO_CLOSE[1], lineZ.negate());
    // From afar many threads share each pixel, so each gives less.
    const far = float(9).div(lineZ.negate().max(9)).pow(0.9);

    // The core's glass hides the ends inside it and dims what passes behind.
    const core = cameraViewMatrix.mul(vec4(0, 0, 0, 1)).xyz;
    const outside = smoothstep(inputs.shell, inputs.shell.mul(1.2), place.sub(core).length());
    const behind = behindCore(place, inputs.shell);

    // One small pulse on each thread, each at its own time.
    const own = varying(fract(float(instanceIndex).mul(0.618034)));
    const at = fract(inputs.time.mul(0.16).add(own)).mul(1.3).sub(0.15);
    const gap = along.sub(at).mul(long);
    const pulse = exp(gap.mul(gap).mul(-90)).mul(even ? 5 : 7);
    const fall = even ? float(1) : mix(float(0.14), float(0.8), along.oneMinus().pow(1.6));
    const tint = mix(
      varying(attribute<"vec3">("startTint", "vec3")),
      varying(attribute<"vec3">("endTint", "vec3")),
      along,
    );
    const strength = thread
      .mul(inFront)
      .mul(near)
      .mul(close)
      .mul(far)
      .mul(outside)
      .mul(behind.mul(0.9).oneMinus())
      .mul(fall.add(pulse.mul(fall.mul(0.6).add(0.4))));
    const material = glowMaterial();
    material.vertexNode = cameraProjectionMatrix.mul(vec4(viewPoint.add(side), 1));
    material.colorNode = vec4(tint.mul(strength), 1);
    this.mesh = new Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
  }

  /** Line `i`, from `a` to `b`, with the colour and brightness of each end. */
  set(i: number, a: Vec3, b: Vec3, ca: Color, cb: Color, brightness: number): void {
    const [start, end, first, last] = this.attributes as [
      InstancedBufferAttribute,
      InstancedBufferAttribute,
      InstancedBufferAttribute,
      InstancedBufferAttribute,
    ];
    start.setXYZ(i, a.x, a.y, a.z);
    end.setXYZ(i, b.x, b.y, b.z);
    first.setXYZ(i, ca.r * brightness, ca.g * brightness, ca.b * brightness);
    last.setXYZ(i, cb.r * brightness, cb.g * brightness, cb.b * brightness);
  }

  commit(count: number): void {
    this.mesh.geometry.instanceCount = count;
    this.mesh.visible = count > 0;
    for (const a of this.attributes) a.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

const ROUND = 128;

/** Orbits: circles of light round a node, as thin as the threads. */
export class Orbits {
  readonly mesh: Mesh<InstancedBufferGeometry, MeshBasicNodeMaterial>;
  private readonly attributes: InstancedBufferAttribute[];

  constructor(
    readonly capacity: number,
    inputs: BeamInputs,
  ) {
    const geometry = new InstancedBufferGeometry();
    const corners = new Float32Array((ROUND + 1) * 6);
    const index: number[] = [];
    for (let i = 0; i <= ROUND; i++) {
      corners.set([i / ROUND, -1, 0, i / ROUND, 1, 0], i * 6);
      const a = i * 2;
      if (i < ROUND) index.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
    }
    geometry.setAttribute("position", new BufferAttribute(corners, 3));
    geometry.setIndex(index);
    this.attributes = ["middle", "axisA", "axisB", "hue"].map((name) => {
      const a = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
      a.setUsage(DynamicDrawUsage);
      geometry.setAttribute(name, a);
      return a;
    });
    geometry.instanceCount = 0;

    const turn = positionGeometry.x.mul(2 * Math.PI);
    const a = attribute<"vec3">("axisA", "vec3");
    const b = attribute<"vec3">("axisB", "vec3");
    const point = attribute<"vec3">("middle", "vec3").add(a.mul(turn.cos())).add(b.mul(turn.sin()));
    const along = b.mul(turn.cos()).sub(a.mul(turn.sin()));
    const viewPoint = cameraViewMatrix.mul(vec4(point, 1)).xyz;
    const viewAlong = cameraViewMatrix.mul(vec4(along, 0)).xyz;
    const px = viewPoint.z.negate().max(0.01).mul(inputs.pixel);
    const side = viewAlong
      .cross(viewPoint)
      .normalize()
      .mul(positionGeometry.y)
      .mul(px.mul(STRIP_PX));
    const across = varying(positionGeometry.y).mul(STRIP_PX);
    const at = varying(viewPoint);
    const z = at.z;
    // A bright arc runs round each, so the circle has a direction.
    const place = fract(
      varying(positionGeometry.x)
        .add(inputs.time.mul(0.07))
        .add(varying(fract(float(instanceIndex).mul(0.618034)))),
    );
    const strength = exp(across.mul(across).mul(-2.6))
      .mul(inFrontOf(inputs.depth, z))
      .mul(behindCore(at, inputs.shell).mul(0.93).oneMinus())
      .mul(smoothstep(inputs.fadeFrom, inputs.fadeTo, z.negate()).oneMinus())
      .mul(smoothstep(TOO_CLOSE[0], TOO_CLOSE[1], z.negate()))
      .mul(
        place
          .pow(5)
          .mul(2.2)
          .mul(smoothstep(1, 0.985, place))
          .add(0.22),
      );
    const material = glowMaterial();
    material.vertexNode = cameraProjectionMatrix.mul(vec4(viewPoint.add(side), 1));
    material.colorNode = vec4(varying(attribute<"vec3">("hue", "vec3")).mul(strength), 1);
    this.mesh = new Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
  }

  /** Circle `i`: the unit circle across the y axis, placed by `m`. */
  set(i: number, m: Matrix4, colour: Color, brightness: number): void {
    const e = m.elements;
    const [middle, a, b, hue] = this.attributes as [
      InstancedBufferAttribute,
      InstancedBufferAttribute,
      InstancedBufferAttribute,
      InstancedBufferAttribute,
    ];
    middle.setXYZ(i, e[12], e[13], e[14]);
    a.setXYZ(i, e[0], e[1], e[2]);
    b.setXYZ(i, e[8], e[9], e[10]);
    hue.setXYZ(i, colour.r * brightness, colour.g * brightness, colour.b * brightness);
  }

  commit(count: number): void {
    this.mesh.geometry.instanceCount = count;
    this.mesh.visible = count > 0;
    for (const a of this.attributes) a.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
