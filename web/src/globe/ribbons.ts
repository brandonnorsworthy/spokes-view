// Unlit glowing lines: one camera-facing curved ribbon per line, added onto the picture.
import {
  AdditiveBlending,
  BufferAttribute,
  DoubleSide,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  type Color,
  type TextureNode,
  type UniformNode,
} from "three/webgpu";
import {
  attribute,
  cameraFar,
  cameraNear,
  cameraProjectionMatrix,
  cameraViewMatrix,
  float,
  fract,
  mix,
  perspectiveDepthToViewZ,
  positionGeometry,
  screenUV,
  smoothstep,
  varying,
  vec4,
} from "three/tsl";
import type { Vec3 } from "./layout3d";

const STEPS = 12;

/** What every ribbon's shader reads besides its own line. */
export interface RibbonInputs {
  /** The solid things' depth, so lines go behind them. */
  depth: TextureNode;
  /** World size of a pixel at distance 1. */
  pixel: UniformNode<"float", number>;
  /** Distances from the camera where lines start and finish fading away. */
  fadeFrom: UniformNode<"float", number>;
  fadeTo: UniformNode<"float", number>;
}

export class Ribbons {
  readonly mesh: Mesh<InstancedBufferGeometry, MeshBasicNodeMaterial>;
  private readonly attributes: InstancedBufferAttribute[];

  /** `width` is half a line's width in the world; `dashes` is how many it has (0: solid). */
  constructor(
    readonly capacity: number,
    inputs: RibbonInputs,
    { width, pixels, dashes }: { width: number; pixels: number; dashes: number },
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
    this.attributes = ["lineStart", "lineBend", "lineEnd", "lineTint"].map((name) => {
      const a = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
      a.setUsage(DynamicDrawUsage);
      geometry.setAttribute(name, a);
      return a;
    });
    geometry.instanceCount = 0;

    const a = attribute<"vec3">("lineStart", "vec3");
    const b = attribute<"vec3">("lineBend", "vec3");
    const c = attribute<"vec3">("lineEnd", "vec3");
    const t = positionGeometry.x;
    const point = mix(mix(a, b, t), mix(b, c, t), t);
    const tangent = mix(b.sub(a), c.sub(b), t);
    const viewPoint = cameraViewMatrix.mul(vec4(point, 1)).xyz;
    const viewTangent = cameraViewMatrix.mul(vec4(tangent, 0)).xyz;
    // Never thinner than `pixels`; the brightness drops instead, so far lines do not shimmer.
    const thin = float(width);
    const wide = thin.max(viewPoint.z.negate().mul(inputs.pixel).mul(pixels));
    const side = viewTangent.cross(viewPoint).normalize().mul(positionGeometry.y).mul(wide);

    const across = varying(positionGeometry.y);
    const along = varying(positionGeometry.x);
    const lineZ = varying(viewPoint.z);
    const thinned = varying(thin.div(wide).max(0.3));
    const solidZ = perspectiveDepthToViewZ(inputs.depth.sample(screenUV).r, cameraNear, cameraFar);
    const inFront = lineZ.sub(solidZ).add(0.03).mul(16).clamp(0, 1);
    const near = smoothstep(inputs.fadeFrom, inputs.fadeTo, lineZ.negate()).oneMinus();
    let strength = across.abs().oneMinus().pow(1.5).mul(thinned).mul(inFront).mul(near);
    if (dashes > 0) {
      const wave = fract(along.mul(dashes)).sub(0.5).abs();
      strength = strength.mul(smoothstep(0.2, 0.28, wave).oneMinus());
    }
    const material = new MeshBasicNodeMaterial({
      transparent: true,
      blending: AdditiveBlending,
      depthTest: false,
      depthWrite: false,
      side: DoubleSide,
    });
    material.vertexNode = cameraProjectionMatrix.mul(vec4(viewPoint.add(side), 1));
    material.colorNode = vec4(attribute<"vec3">("lineTint", "vec3").mul(strength), 1);
    this.mesh = new Mesh(geometry, material);
    this.mesh.frustumCulled = false;
  }

  /** Line `i`: from `a` to `b`, pulled toward `bend`. */
  set(i: number, a: Vec3, bend: Vec3, b: Vec3, colour: Color, brightness: number): void {
    const [start, middle, end, tint] = this.attributes as [
      InstancedBufferAttribute,
      InstancedBufferAttribute,
      InstancedBufferAttribute,
      InstancedBufferAttribute,
    ];
    start.setXYZ(i, a.x, a.y, a.z);
    middle.setXYZ(i, bend.x, bend.y, bend.z);
    end.setXYZ(i, b.x, b.y, b.z);
    tint.setXYZ(i, colour.r * brightness, colour.g * brightness, colour.b * brightness);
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
