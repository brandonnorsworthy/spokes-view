// What the globe stands in: the room that shiny things reflect, the lights and shadows, the
// nebula and the stars.
import {
  BackSide,
  Color,
  DataTexture,
  DataUtils,
  DirectionalLight,
  EquirectangularReflectionMapping,
  HalfFloatType,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  PMREMGenerator,
  PointLight,
  RepeatWrapping,
  Scene,
  SphereGeometry,
  Vector3,
  type Node,
  type PerspectiveCamera,
  type RenderTarget,
  type TextureNode,
} from "three/webgpu";
import {
  attribute,
  cameraProjectionMatrix,
  cameraViewMatrix,
  equirectUV,
  float,
  positionGeometry,
  positionLocal,
  positionWorldDirection,
  screenUV,
  texture,
  varying,
  vec3,
  vec4,
} from "three/tsl";
import { CSMShadowNode } from "three/addons/csm/CSMShadowNode.js";
import { nebula, starField, type Cloud } from "./backdrop";
import { unlitMaterial } from "../../beams";
import type { Pose } from "../../camera";
import { clear } from "../../clear";
import type { Layout3d } from "../../layout3d";
import type { LevelSpec } from "../../quality";
import type { AirInputs, ThemeContext, ThemeStage } from "../../theme";
import { makeCore } from "./core";

const SKY_ROWS = 160;

/** Long thin lamps, fading toward their ends: where they are, which way they run, how long. */
const LAMPS: [string, number, number[], number[], number][] = [
  ["#f2f6ff", 48, [0.15, 1, 0.3], [1, 0, 0], 0.55],
  ["#cfe0ff", 34, [-1, 0.3, 0.45], [0, 1, 0], 0.5],
  ["#fff1e0", 28, [1, -0.1, 0.6], [0.2, 1, 0], 0.42],
  ["#dfe8ff", 22, [0.1, 0.2, -1], [1, 0.1, 0], 0.5],
  ["#9fc0ff", 16, [-0.35, -0.75, 0.6], [1, 0.2, 0.3], 0.35],
];

/** A dark studio: black walls, soft coloured glows and a few lamps as thin as a blade. */
function studio(): Scene {
  const scene = new Scene();
  // Nearly black walls with soft coloured glows, like a nebula seen from inside.
  const glows: [string, number, number, number, number][] = [
    ["#2f6bff", 0.6, -0.75, -0.3, -0.5],
    ["#8a3dff", 0.7, 0.7, 0.4, -0.6],
    ["#ff6a2c", 0.6, 0.3, -0.9, 0.3],
    ["#16c8b4", 0.35, -0.5, -0.6, 0.6],
  ];
  const walls = new MeshBasicNodeMaterial({ side: BackSide });
  const toward = positionLocal.normalize();
  const glow = glows.reduce<Node<"vec3">>(
    (sum, [colour, strength, x, y, z]) => {
      const c = new Color(colour).multiplyScalar(strength);
      const l = Math.hypot(x, y, z);
      const near = toward.dot(vec3(x / l, y / l, z / l));
      return sum.add(vec3(c.r, c.g, c.b).mul(near.sub(1).mul(5).exp()));
    },
    vec3(0.0015, 0.002, 0.005),
  );
  walls.colorNode = LAMPS.reduce<Node<"vec3">>((sum, [colour, strength, at, run, long]) => {
    const middle = new Vector3(...at).normalize();
    const side = new Vector3(...run).cross(middle).normalize();
    const along = middle.clone().cross(side);
    const c = new Color(colour).multiplyScalar(strength);
    const v = (p: Vector3): Node<"vec3"> => vec3(p.x, p.y, p.z);
    const across = toward.dot(v(side)).div(0.022);
    const length = toward.dot(v(along)).div(long);
    const front = toward.dot(v(middle)).greaterThan(0).select(float(1), float(0));
    const shape = across.mul(across).add(length.pow2().pow2()).negate().exp().mul(front);
    return sum.add(vec3(c.r, c.g, c.b).mul(shape));
  }, glow);
  scene.add(new Mesh(new SphereGeometry(20, 64, 32), walls));
  return scene;
}

/** Unlit points that always face the camera, hidden behind solid things. */
function makeStars(count: number, depth: TextureNode): Mesh {
  const geometry = new InstancedBufferGeometry();
  const quad = new PlaneGeometry(2, 2);
  geometry.setAttribute("position", quad.getAttribute("position"));
  geometry.setIndex(quad.getIndex());
  geometry.setAttribute("star", new InstancedBufferAttribute(starField(count), 4));
  geometry.instanceCount = count;
  const star = attribute<"vec4">("star", "vec4");
  const corner = positionGeometry.xy;
  const centre = cameraViewMatrix.mul(vec4(star.xyz, 1));
  const material = unlitMaterial();
  material.vertexNode = cameraProjectionMatrix.mul(centre.add(vec4(corner.mul(star.w), 0, 0)));
  const from = varying(corner);
  const away = varying(centre.z.negate());
  const body = from.length().oneMinus().clamp(0, 1).pow(2.5);
  const open = depth.sample(screenUV).r.greaterThanEqual(1).select(float(1), float(0));
  const warm = varying(star.x.mul(91.7).add(star.y.mul(37.3)).fract());
  const tint = vec4(0.75, 0.85, 1, 1)
    .mul(warm.oneMinus())
    .add(vec4(1, 0.88, 0.75, 1).mul(warm));
  const glow = body.mul(open).mul(away.smoothstep(1, 5)).mul(0.85);
  material.colorNode = vec4(tint.rgb.mul(glow), 1);
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  return mesh;
}

export class Stage implements ThemeStage {
  private readonly sun = new DirectionalLight("#dfe8ff", 0.5);
  private readonly lamps: PointLight[] = [];
  private readonly csm: CSMShadowNode | null = null;
  private readonly room: RenderTarget;
  private readonly pmrem: PMREMGenerator;
  private sky: DataTexture | null = null;
  private skyKey = "";
  private lens = "";

  private readonly scene: Scene;
  private readonly spec: LevelSpec;

  constructor(private readonly context: ThemeContext) {
    const { renderer, scene, spec } = context;
    this.scene = scene;
    this.spec = spec;
    const room = studio();
    this.pmrem = new PMREMGenerator(renderer);
    this.room = this.pmrem.fromScene(room, 0);
    clear(room);
    scene.environment = this.room.texture;
    scene.environmentIntensity = 1;

    const { sun } = this;
    scene.add(sun, sun.target);
    if (spec.shadows) {
      sun.castShadow = true;
      sun.shadow.mapSize.set(spec.shadows.size, spec.shadows.size);
      sun.shadow.camera.near = 0.1;
      sun.shadow.camera.far = 120;
      sun.shadow.bias = -0.0008;
      sun.shadow.normalBias = 0.07;
      sun.shadow.radius = 3;
      this.csm = new CSMShadowNode(sun, {
        cascades: spec.shadows.cascades,
        maxFar: 75,
        lightMargin: 40,
        mode: "practical",
      });
      this.csm.fade = true;
      sun.shadow.shadowNode = this.csm;
    }
    // A fixed number, unused ones dark: adding a light later would rebuild every material.
    for (let i = 0; i < spec.lights + spec.clustered; i++) {
      const big = i < spec.lights;
      const lamp = new PointLight("#ffffff", 0, big ? 9 : 2.5, 1);
      this.lamps.push(lamp);
      scene.add(lamp);
    }
    this.big = spec.lights;
  }

  private readonly big: number;

  air(inputs: AirInputs): { core: Mesh; others: Mesh[] } {
    const environment = this.room.texture;
    return {
      core: makeCore({ ...inputs, environment }, this.context.core),
      others: [makeStars(this.spec.stars, inputs.depth)],
    };
  }

  /** Puts the coloured lights over the largest regions and branches, and tints the nebula. */
  arrange(layout: Layout3d, tint: (id: number) => Color): void {
    const byWeight = [...layout.nodes].sort((a, b) => b.weight - a.weight || a.id - b.id);
    const regions = byWeight.filter((n) => n.depth === 1);
    const branches = byWeight.filter((n) => n.depth > 1 && n.weight > 1);
    this.lamps.forEach((lamp, i) => {
      const big = i < this.big;
      const n = big ? regions[i] : branches[i - this.big];
      lamp.intensity = n ? (big ? 0.5 : 0.25) : 0;
      if (!n) return;
      const k = big ? 1.3 : 1.08;
      lamp.position.set(n.x * k, n.y * k, n.z * k);
      lamp.color.copy(tint(n.id));
    });

    const clouds: Cloud[] = regions.slice(0, 7).map((n) => {
      const away = Math.hypot(n.x, n.y, n.z) || 1;
      const c = tint(n.id);
      return { out: { x: n.x / away, y: n.y / away, z: n.z / away }, tint: [c.r, c.g, c.b] };
    });
    const key = JSON.stringify(
      clouds.map((c) => [c.out.x, c.out.y, c.out.z, ...c.tint].map((v) => v.toFixed(1))),
    );
    if (key !== this.skyKey) this.paintSky(key, clouds);
  }

  private paintSky(key: string, clouds: readonly Cloud[]): void {
    const base = new Color(this.context.background);
    const picture = nebula(SKY_ROWS, [base.r, base.g, base.b], clouds);
    const data = Uint16Array.from(picture, (v) => DataUtils.toHalfFloat(v));
    if (this.sky && this.skyKey !== "") {
      (this.sky.image.data as Uint16Array).set(data);
    } else {
      const sky = new DataTexture(data, SKY_ROWS * 2, SKY_ROWS);
      sky.type = HalfFloatType;
      sky.mapping = EquirectangularReflectionMapping;
      sky.minFilter = sky.magFilter = LinearFilter;
      sky.wrapS = RepeatWrapping;
      this.sky = sky;
      // Level 0 by hand: the seam would otherwise pick a tiny one.
      this.scene.backgroundNode = texture(sky, equirectUV(positionWorldDirection)).level(float(0));
    }
    this.skyKey = key;
    this.sky.needsUpdate = true;
  }

  /** The sun comes over the camera's shoulder; the shadows cover what the camera sees. */
  follow({ right, up, back, eye }: Pose, camera: PerspectiveCamera, radius: number): void {
    this.sun.position.set(
      back.x * 9 + up.x * 15 - right.x * 11,
      back.y * 9 + up.y * 15 - right.y * 11,
      back.z * 9 + up.z * 15 - right.z * 11,
    );
    if (!this.csm?.mainFrustum) return;
    const far = Math.round(Math.hypot(eye.x, eye.y, eye.z) + radius);
    const lens = [camera.near, camera.aspect, far].map((v) => v.toFixed(3)).join();
    if (lens === this.lens) return;
    this.lens = lens;
    this.csm.maxFar = far;
    this.csm.updateFrustums();
  }

  dispose(): void {
    // Its own clean-up leaves out the shadow of every cascade.
    for (const part of this.csm?.lights ?? []) part.shadow?.dispose();
    this.csm?.dispose();
    this.sun.dispose();
    for (const lamp of this.lamps) lamp.dispose();
    this.sky?.dispose();
    this.room.dispose();
    this.pmrem.dispose();
  }
}
