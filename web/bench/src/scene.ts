// The test scene: glossy instanced nodes, a glass core, unlit additive lines, an environment,
// one point light per area.
import {
  AdditiveBlending,
  BackSide,
  BoxGeometry,
  BufferAttribute,
  Color,
  DirectionalLight,
  DoubleSide,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshBasicNodeMaterial,
  MeshPhysicalNodeMaterial,
  MeshStandardNodeMaterial,
  PerspectiveCamera,
  PMREMGenerator,
  PointLight,
  Quaternion,
  Scene,
  SphereGeometry,
  Vector3,
  type TextureNode,
  type WebGPURenderer,
} from "three/webgpu";
import {
  attribute,
  cameraFar,
  cameraNear,
  cameraProjectionMatrix,
  cameraViewMatrix,
  float,
  mix,
  perspectiveDepthToViewZ,
  positionGeometry,
  screenUV,
  uniform,
  varying,
  vec4,
} from "three/tsl";
import { CSMShadowNode } from "three/addons/csm/CSMShadowNode.js";
import type { GlobeNode } from "./globe";
import type { Config } from "./params";

// The dark theme's --area-1..6 and --accent (web/src/styles.css).
const AREA_COLOURS = ["#7dcfff", "#bb9af7", "#73daca", "#ff9e64", "#2ac3de", "#c3e88d"];
const CORE_COLOUR = "#7aa2f7";
const FOV = 45;
const LINE_STEPS = 12;

export interface BenchScene {
  scene: Scene;
  lineScene: Scene;
  camera: PerspectiveCamera;
  /** Same pose as `camera` but never jittered by temporal anti-aliasing. */
  steadyCamera: PerspectiveCamera;
  /** Called by the pipeline with the opaque pass's depth (hides lines behind things) and the
   * line pass's resolution scale. */
  buildLines: (depth: TextureNode, scale: number) => void;
  orbit: (degrees: number) => void;
  dispose: () => void;
}

function areaColour(area: number): Color {
  return new Color(AREA_COLOURS[area % AREA_COLOURS.length]);
}

/** A dark studio: a dim room with a few bright panels, for reflections. */
function studio(): Scene {
  const scene = new Scene();
  scene.add(
    new Mesh(
      new SphereGeometry(20, 32, 16),
      new MeshBasicMaterial({ color: "#0b1024", side: BackSide }),
    ),
  );
  const panels: [string, number, number, number, number][] = [
    ["#cfe0ff", 9, 0, 14, 0],
    ["#7aa2f7", 5, -14, 2, 4],
    ["#bb9af7", 4, 13, -3, -6],
    ["#ffb27a", 3, 4, -12, 10],
  ];
  for (const [colour, strength, x, y, z] of panels) {
    const material = new MeshBasicMaterial({ color: new Color(colour).multiplyScalar(strength) });
    const panel = new Mesh(new BoxGeometry(8, 3, 0.2), material);
    panel.position.set(x, y, z);
    panel.lookAt(0, 0, 0);
    scene.add(panel);
  }
  return scene;
}

function nodeMesh(nodes: GlobeNode[], config: Config): InstancedMesh {
  const body = nodes.slice(1);
  const geometry = new IcosahedronGeometry(1, config.detail);
  const tint = new Float32Array(body.length * 3);
  const glow = new Float32Array(body.length);
  const material = new MeshStandardNodeMaterial({ metalness: 0.45, roughness: 0.22 });
  const mesh = new InstancedMesh(geometry, material, body.length);
  const matrix = new Matrix4();
  const turn = new Quaternion();
  body.forEach((n, i) => {
    areaColour(n.area).toArray(tint, i * 3);
    glow[i] = n.hot ? 2.2 : n.isArea ? 0.7 : 0.06;
    mesh.setMatrixAt(i, matrix.compose(n.position, turn, new Vector3().setScalar(n.radius)));
  });
  geometry.setAttribute("tint", new InstancedBufferAttribute(tint, 3));
  geometry.setAttribute("glow", new InstancedBufferAttribute(glow, 1));
  const colour = attribute<"vec3">("tint", "vec3");
  material.colorNode = colour;
  material.emissiveNode = colour.mul(attribute<"float">("glow", "float"));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** Curved camera-facing ribbons, one instance per edge, soft across their width. */
function lineMesh(nodes: GlobeNode[], depth: TextureNode, pixel: { value: number }): Mesh {
  const edges = nodes.slice(1);
  const start = new Float32Array(edges.length * 3);
  const bend = new Float32Array(edges.length * 3);
  const end = new Float32Array(edges.length * 3);
  const tint = new Float32Array(edges.length * 4);
  edges.forEach((n, i) => {
    const from = nodes[n.parent]?.position ?? new Vector3();
    from.toArray(start, i * 3);
    n.position.toArray(end, i * 3);
    // Bending at the parent's direction, further out, makes branches fan like the 2D map's.
    const middle = from.clone().add(n.position).multiplyScalar(0.5);
    if (n.depth > 1) middle.setLength((from.length() + n.position.length()) / 2);
    middle.toArray(bend, i * 3);
    areaColour(n.area).toArray(tint, i * 4);
    tint[i * 4 + 3] = n.depth === 1 ? 1.6 : n.hot ? 1.4 : 0.55;
  });

  const geometry = new InstancedBufferGeometry();
  const corners = new Float32Array((LINE_STEPS + 1) * 6);
  const index: number[] = [];
  for (let i = 0; i <= LINE_STEPS; i++) {
    corners.set([i / LINE_STEPS, -1, 0, i / LINE_STEPS, 1, 0], i * 6);
    const a = i * 2;
    if (i < LINE_STEPS) index.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
  }
  geometry.setAttribute("position", new BufferAttribute(corners, 3));
  geometry.setIndex(index);
  geometry.setAttribute("lineStart", new InstancedBufferAttribute(start, 3));
  geometry.setAttribute("lineBend", new InstancedBufferAttribute(bend, 3));
  geometry.setAttribute("lineEnd", new InstancedBufferAttribute(end, 3));
  geometry.setAttribute("tint", new InstancedBufferAttribute(tint, 4));
  geometry.instanceCount = edges.length;

  const a = attribute<"vec3">("lineStart", "vec3");
  const b = attribute<"vec3">("lineBend", "vec3");
  const c = attribute<"vec3">("lineEnd", "vec3");
  const t = positionGeometry.x;
  const point = mix(mix(a, b, t), mix(b, c, t), t);
  const tangent = mix(b.sub(a), c.sub(b), t);
  const viewPoint = cameraViewMatrix.mul(vec4(point, 1)).xyz;
  const viewTangent = cameraViewMatrix.mul(vec4(tangent, 0)).xyz;
  // Never thinner than about 1.5 px each side; the brightness drops instead.
  const thin = float(0.022);
  const width = thin.max(viewPoint.z.negate().mul(uniform(0).onRenderUpdate(() => pixel.value)));
  const side = viewTangent.cross(viewPoint).normalize().mul(positionGeometry.y).mul(width);

  const across = varying(positionGeometry.y);
  const lineZ = varying(viewPoint.z);
  const fade = varying(thin.div(width));
  const sceneZ = perspectiveDepthToViewZ(depth.sample(screenUV).r, cameraNear, cameraFar);
  const visible = lineZ.sub(sceneZ).add(0.03).mul(16).clamp(0, 1);
  const colour = attribute<"vec4">("tint", "vec4");
  const soft = across.abs().oneMinus().pow(1.5);

  const material = new MeshBasicNodeMaterial({
    transparent: true,
    blending: AdditiveBlending,
    depthTest: false,
    depthWrite: false,
    side: DoubleSide,
  });
  material.vertexNode = cameraProjectionMatrix.mul(vec4(viewPoint.add(side), 1));
  material.colorNode = vec4(colour.rgb.mul(colour.a).mul(soft).mul(fade).mul(visible), 1);
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}

export function buildScene(
  renderer: WebGPURenderer,
  nodes: GlobeNode[],
  config: Config,
  width: number,
  height: number,
  distance: number,
  floor: boolean,
): BenchScene {
  const scene = new Scene();
  const lineScene = new Scene();
  scene.background = new Color("#05070f");

  const room = studio();
  const pmrem = new PMREMGenerator(renderer);
  const environment = pmrem.fromScene(room, 0.03);
  scene.environment = environment.texture;
  scene.environmentIntensity = 0.8;

  const camera = new PerspectiveCamera(FOV, width / height, 1, 80);
  const steadyCamera = camera.clone();

  // Core: a bright heart inside a glass shell.
  const heart = new MeshStandardNodeMaterial({
    color: CORE_COLOUR,
    emissive: CORE_COLOUR,
    emissiveIntensity: 2.5,
    roughness: 0.5,
  });
  scene.add(new Mesh(new SphereGeometry(0.8, 48, 32), heart));
  const glass = new MeshPhysicalNodeMaterial({
    color: "#dfe8ff",
    metalness: 0,
    roughness: 0.04,
    transmission: 1,
    thickness: 1.2,
    ior: 1.35,
    attenuationColor: new Color(CORE_COLOUR),
    attenuationDistance: 4,
  });
  scene.add(new Mesh(new SphereGeometry(2, 64, 48), glass));
  scene.add(nodeMesh(nodes, config));
  if (floor) {
    // Shadows, occlusion and reflections have little to land on in a globe; this shows they work.
    const slab = new MeshStandardNodeMaterial({
      color: "#8a90a8",
      metalness: 0.2,
      roughness: 0.15,
    });
    const ground = new Mesh(new BoxGeometry(30, 0.4, 30), slab);
    ground.position.y = -3;
    ground.receiveShadow = true;
    scene.add(ground);
  }

  // Lights.
  const sun = new DirectionalLight("#dbe6ff", 2);
  sun.position.set(14, 20, 12);
  scene.add(sun, sun.target);
  let csm: CSMShadowNode | null = null;
  if (config.fx.has("csm")) {
    sun.castShadow = true;
    sun.shadow.mapSize.set(config.shadowSize, config.shadowSize);
    sun.shadow.camera.near = 0.1;
    sun.shadow.camera.far = 120;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.03;
    sun.shadow.radius = 3;
    csm = new CSMShadowNode(sun, {
      cascades: config.cascades,
      maxFar: 45,
      lightMargin: 40,
      mode: "practical",
    });
    csm.fade = true;
    sun.shadow.shadowNode = csm;
  }
  for (const n of nodes) {
    if (n.depth !== 1) continue;
    const light = new PointLight(areaColour(n.area), 30, 9, 2);
    light.position.copy(n.position).multiplyScalar(1.15);
    scene.add(light);
  }
  if (config.fx.has("manylights") || config.fx.has("clustered")) {
    const biggest = nodes.filter((n) => n.depth > 1).sort((a, b) => b.weight - a.weight);
    for (const n of biggest.slice(0, config.lights)) {
      const light = new PointLight(areaColour(n.area), 5, 2.5, 2);
      light.position.copy(n.position).multiplyScalar(1.06);
      scene.add(light);
    }
  }

  const pixel = { value: 0 };
  const orbit = (degrees: number): void => {
    const angle = (degrees * Math.PI) / 180;
    const rise = 0.35;
    camera.position.set(
      Math.sin(angle) * Math.cos(rise) * distance,
      Math.sin(rise) * distance,
      Math.cos(angle) * Math.cos(rise) * distance,
    );
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    steadyCamera.position.copy(camera.position);
    steadyCamera.quaternion.copy(camera.quaternion);
    steadyCamera.updateMatrixWorld();
  };
  orbit(0);

  return {
    scene,
    lineScene,
    camera,
    steadyCamera,
    buildLines: (depth, scale) => {
      pixel.value = (1.5 * 2 * Math.tan((FOV * Math.PI) / 360)) / (height * scale);
      lineScene.add(lineMesh(nodes, depth, pixel));
    },
    orbit,
    dispose: () => {
      csm?.dispose();
      sun.dispose();
      for (const s of [scene, lineScene, room]) {
        s.traverse((o) => {
          if (!(o instanceof Mesh)) return;
          const mesh = o as Mesh;
          mesh.geometry.dispose();
          for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
            m.dispose();
          }
          if (o instanceof InstancedMesh) o.dispose();
        });
      }
      environment.dispose();
      pmrem.dispose();
    },
  };
}
