// The things in the globe's scenes and how they move: nodes, the lines between them, links and
// the glowing core. Every value eases toward its target, so a change is a movement.
import {
  AdditiveBlending,
  BackSide,
  BoxGeometry,
  Color,
  DirectionalLight,
  DynamicDrawUsage,
  Fog,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  SphereGeometry,
  Vector3,
  type TextureNode,
  type WebGPURenderer,
} from "three/webgpu";
import {
  cameraFar,
  cameraNear,
  color,
  normalView,
  perspectiveDepthToViewZ,
  positionView,
  positionViewDirection,
  screenUV,
  uniform,
} from "three/tsl";
import { FOV, pixelSize, pose, type Size, type View } from "./camera";
import { CORE_SIZE, type Layout3d, type Node3d, type Vec3 } from "./layout3d";
import type { NodeStyle } from "./nodeStyle";
import { Ribbons, type RibbonInputs } from "./ribbons";

/** How one node looks apart from where it is. */
export interface NodeLook {
  colour: string;
  /** Its own light, 0 upward. */
  glow: number;
}

export interface GlobeLink {
  from: number;
  to: number;
  kind: "blocks" | "related";
  /** One of the selected node's own links. */
  strong: boolean;
}

export interface GlobeColours {
  background: string;
  core: string;
  focus: string;
  related: string;
  blocks: string;
}

const SHELL_SIZE = 2;
/** Easing rates per second: places and sizes, and the quicker highlights. */
const MOVE_RATE = 7;
const LIGHT_RATE = 12;
/** A new node waits this long per level, so the globe grows outward when it opens. */
const WAVE_S = 0.09;
const STILL = 0.002;

/** One node on the move. */
interface Body extends Vec3 {
  node: Node3d;
  /** Index of its parent's body; itself for the root. */
  parent: number;
  /** Whether it is drawn, or folded into the closest drawn node above it. */
  shown: boolean;
  target: Vec3;
  size: number;
  wait: number;
  colour: Color;
  glow: number;
  hover: number;
  dim: number;
  selected: number;
  /** On the way from the core to the selected node, 0 to 1. */
  path: number;
}

/** A dark studio: a dim room with a few bright panels, which is what shiny things reflect. */
function studio(): Scene {
  const scene = new Scene();
  const walls = new MeshBasicMaterial({ color: "#0b1024", side: BackSide });
  scene.add(new Mesh(new SphereGeometry(20, 32, 16), walls));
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

function clear(scene: Scene): void {
  scene.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    const mesh = o as Mesh;
    mesh.geometry.dispose();
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) m.dispose();
    if (o instanceof InstancedMesh) o.dispose();
  });
}

const roomFor = (count: number): number => Math.max(64, 2 ** Math.ceil(Math.log2(count + 1)));

export class World {
  readonly scene = new Scene();
  readonly lineScene = new Scene();
  readonly camera = new PerspectiveCamera(FOV, 1, 0.2, 200);

  private bodies: Body[] = [];
  private readonly index = new Map<number, number>();
  private links: GlobeLink[] = [];
  private hovered: number | null = null;
  private moving = true;

  private nodes: InstancedMesh | null = null;
  private tint: InstancedBufferAttribute | null = null;
  private state: InstancedBufferAttribute | null = null;
  private edges: Ribbons | null = null;
  private faintLinks: Ribbons | null = null;
  private strongLinks: Ribbons | null = null;
  private inputs: RibbonInputs | null = null;
  private readonly pixel = uniform(0.001);
  private readonly fadeFrom = uniform(20);
  private readonly fadeTo = uniform(40);
  /** The core's brightness: lower close up, where it lies right behind the node in view. */
  private readonly coreLight = uniform(1);

  private readonly heart: Mesh<SphereGeometry, MeshStandardNodeMaterial>;
  private readonly sun = new DirectionalLight("#e4ecff", 2.2);
  private readonly fog: Fog;
  private readonly cleanup: () => void;
  private readonly focus: Color;
  private readonly linkColours: Record<GlobeLink["kind"], Color>;

  constructor(
    renderer: WebGPURenderer,
    private readonly style: NodeStyle,
    private readonly colours: GlobeColours,
  ) {
    this.scene.background = new Color(colours.background);
    this.fog = new Fog(colours.background, 20, 50);
    this.scene.fog = this.fog;
    this.focus = new Color(colours.focus);
    this.linkColours = {
      blocks: new Color(colours.blocks),
      related: new Color(colours.related),
    };

    const room = studio();
    const pmrem = new PMREMGenerator(renderer);
    const environment = pmrem.fromScene(room, 0.03);
    this.scene.environment = environment.texture;
    this.scene.environmentIntensity = 0.45;
    clear(room);

    const material = new MeshStandardNodeMaterial({
      color: new Color(colours.core).multiplyScalar(0.35),
      emissive: colours.core,
      roughness: 0.4,
    });
    this.heart = new Mesh(new SphereGeometry(1, 48, 32), material);
    this.heart.scale.setScalar(CORE_SIZE);
    this.scene.add(this.heart, this.sun, this.sun.target);
    this.cleanup = () => {
      environment.dispose();
      pmrem.dispose();
      this.sun.dispose();
    };
  }

  /** Called by the pipeline once the solid pass exists: the unlit things read its depth. */
  readonly onDepth = (depth: TextureNode): void => {
    this.inputs = { depth, pixel: this.pixel, fadeFrom: this.fadeFrom, fadeTo: this.fadeTo };
    const solid = perspectiveDepthToViewZ(depth.sample(screenUV).r, cameraNear, cameraFar);
    const rim = normalView.dot(positionViewDirection).clamp(0, 1).oneMinus();
    const glass = new MeshBasicNodeMaterial({
      transparent: true,
      blending: AdditiveBlending,
      depthTest: false,
      depthWrite: false,
    });
    glass.fog = false;
    const inFront = positionView.z.sub(solid).mul(4).clamp(0, 1);
    glass.colorNode = color(this.colours.core)
      .mul(rim.pow(2.5).mul(0.9).add(0.05))
      .mul(inFront)
      .mul(this.coreLight);
    this.lineScene.add(new Mesh(new SphereGeometry(SHELL_SIZE, 64, 48), glass));
  };

  /** A new tree, or the same one with other nodes drawn. Nodes that stay glide to their place. */
  setTree(layout: Layout3d, shown: ReadonlySet<number>, look: (id: number) => NodeLook): void {
    const old = new Map(this.bodies.map((b) => [b.node.id, b]));
    this.index.clear();
    this.bodies = [];
    layout.nodes.forEach((node, i) => {
      this.index.set(node.id, i);
      const parent = node.parent === null ? i : (this.index.get(node.parent) ?? i);
      const above = this.bodies[parent];
      const visible = shown.has(node.id);
      const { colour, glow } = look(node.id);
      const body: Body = old.get(node.id) ?? {
        x: above?.x ?? node.x,
        y: above?.y ?? node.y,
        z: above?.z ?? node.z,
        node,
        parent,
        shown: visible,
        target: node,
        size: 0,
        // Only the first time: later arrivals come in at once.
        wait: old.size === 0 ? node.depth * WAVE_S : 0,
        colour: new Color(),
        glow: 0,
        hover: 0,
        dim: 0,
        selected: 0,
        path: 0,
      };
      body.node = node;
      body.parent = parent;
      body.shown = visible;
      body.target = visible || !above ? node : above.target;
      body.colour.set(colour);
      body.glow = glow;
      this.bodies.push(body);
    });
    if (this.hovered !== null && !this.index.has(this.hovered)) this.hovered = null;
    this.makeRoom();
    this.moving = true;
  }

  private selectedId: number | null = null;
  private onPath = new Set<number>();
  private keepBright: ReadonlySet<number> | null = null;

  setSelected(id: number | null): void {
    this.selectedId = id;
    this.refreshPath();
    this.moving = true;
  }

  /** Dims every node outside `ids`; null dims nothing. */
  setBright(ids: ReadonlySet<number> | null): void {
    this.keepBright = ids;
    this.moving = true;
  }

  setHovered(id: number | null): void {
    if (this.hovered === id) return;
    this.hovered = id;
    this.moving = true;
  }

  setLinks(links: GlobeLink[]): void {
    this.links = links;
    this.makeRoom();
    this.moving = true;
  }

  private refreshPath(): void {
    this.onPath = new Set();
    let i = this.selectedId === null ? undefined : this.index.get(this.selectedId);
    while (i !== undefined && i !== 0 && !this.onPath.has(i)) {
      this.onPath.add(i);
      i = this.bodies[i]?.parent;
    }
  }

  /** Where a node is right now and how big, or null when it is not on the globe. */
  body(id: number): (Vec3 & { size: number; shown: boolean }) | null {
    const i = this.index.get(id);
    return i === undefined ? null : (this.bodies[i] ?? null);
  }

  /** Every node drawn right now. */
  *drawn(): Generator<Vec3 & { node: Node3d; size: number }> {
    for (const b of this.bodies) if (b.shown && b.size > 0.01) yield b;
  }

  /** Moves everything on by `dt` seconds (Infinity: straight to the end). False when at rest. */
  step(dt: number): boolean {
    if (!this.moving) return false;
    this.refreshPath();
    const move = 1 - Math.exp(-dt * MOVE_RATE);
    const light = 1 - Math.exp(-dt * LIGHT_RATE);
    let left = 0;
    const ease = (from: number, to: number, k: number): number => {
      const gap = to - from;
      if (Math.abs(gap) < STILL) return to;
      left = Math.max(left, Math.abs(gap));
      return from + gap * k;
    };
    this.bodies.forEach((b, i) => {
      if (b.wait > 0) {
        b.wait -= dt;
        left = 1;
        if (b.wait > 0) return;
      }
      b.x = ease(b.x, b.target.x, move);
      b.y = ease(b.y, b.target.y, move);
      b.z = ease(b.z, b.target.z, move);
      b.size = ease(b.size, b.shown ? b.node.size : 0, move);
      b.hover = ease(b.hover, this.hovered === b.node.id ? 1 : 0, light);
      b.dim = ease(b.dim, this.keepBright && !this.keepBright.has(b.node.id) ? 1 : 0, light);
      b.selected = ease(b.selected, this.selectedId === b.node.id ? 1 : 0, light);
      b.path = ease(b.path, this.onPath.has(i) ? 1 : 0, light);
    });
    this.moving = left > 0;
    this.write();
    return this.moving;
  }

  private makeRoom(): void {
    if (!this.inputs) return;
    const count = this.bodies.length;
    if (!this.nodes || this.nodes.instanceMatrix.count < count) {
      if (this.nodes) {
        this.scene.remove(this.nodes);
        this.nodes.dispose();
      }
      const room = roomFor(count);
      const { geometry, material } = this.style;
      this.nodes = new InstancedMesh(geometry, material, room);
      this.nodes.instanceMatrix.setUsage(DynamicDrawUsage);
      this.nodes.frustumCulled = false;
      this.tint = new InstancedBufferAttribute(new Float32Array(room * 3), 3);
      this.state = new InstancedBufferAttribute(new Float32Array(room * 4), 4);
      this.tint.setUsage(DynamicDrawUsage);
      this.state.setUsage(DynamicDrawUsage);
      geometry.setAttribute("tint", this.tint);
      geometry.setAttribute("state", this.state);
      this.scene.add(this.nodes);
    }
    const ribbons = (
      old: Ribbons | null,
      needed: number,
      shape: ConstructorParameters<typeof Ribbons>[2],
    ): Ribbons => {
      if (old && old.capacity >= needed) return old;
      if (old) {
        this.lineScene.remove(old.mesh);
        old.dispose();
      }
      const made = new Ribbons(roomFor(needed), this.inputs as RibbonInputs, shape);
      this.lineScene.add(made.mesh);
      return made;
    };
    const strong = this.links.filter((l) => l.strong).length;
    this.edges = ribbons(this.edges, count, { width: 0.022, pixels: 1.3, dashes: 0 });
    this.faintLinks = ribbons(this.faintLinks, this.links.length - strong, {
      width: 0.018,
      pixels: 1.2,
      dashes: 16,
    });
    this.strongLinks = ribbons(this.strongLinks, strong, { width: 0.05, pixels: 2.4, dashes: 16 });
  }

  /** Copies every node's current state into the buffers the graphics card reads. */
  private write(): void {
    const { nodes, tint, state, edges } = this;
    if (!nodes || !tint || !state || !edges) return;
    const matrix = new Matrix4();
    const bend = new Vector3();
    const mixed = new Color();
    this.bodies.forEach((b, i) => {
      const size = i === 0 ? 0 : b.size * (1 + b.hover * this.style.hoverGrow);
      matrix.makeScale(size, size, size).setPosition(b.x, b.y, b.z);
      nodes.setMatrixAt(i, matrix);
      tint.setXYZ(i, b.colour.r, b.colour.g, b.colour.b);
      state.setXYZW(i, b.glow, b.hover, b.dim, b.selected);
      if (i === 0) return;
      const from = this.bodies[b.parent] as Body;
      bend.set(from.x + b.x, from.y + b.y, from.z + b.z).multiplyScalar(0.5);
      // Bending at the parent's side of the way out makes branches fan like the 2D map's.
      if (b.node.depth > 1)
        bend.setLength((Math.hypot(from.x, from.y, from.z) + Math.hypot(b.x, b.y, b.z)) / 2);
      const plain = (b.node.depth === 1 ? 1.1 : 0.42) * (1 - 0.8 * b.dim);
      const there = b.node.size > 0 ? Math.min(1, b.size / b.node.size) : 0;
      mixed.copy(b.colour).lerp(this.focus, b.path);
      edges.set(i - 1, from, bend, b, mixed, (plain + (1.6 - plain) * b.path) * there);
    });
    nodes.count = this.bodies.length;
    nodes.instanceMatrix.needsUpdate = true;
    tint.needsUpdate = true;
    state.needsUpdate = true;
    edges.commit(Math.max(0, this.bodies.length - 1));

    const core = this.bodies[0];
    this.heart.visible = core !== undefined;
    if (core) {
      this.heart.scale.setScalar(Math.max(0.001, core.size * (1 + core.hover * 0.12)));
    }
    this.writeLinks();
  }

  private writeLinks(): void {
    const counts = { faint: 0, strong: 0 };
    const bend = new Vector3();
    for (const l of this.links) {
      const a = this.body(l.from);
      const b = this.body(l.to);
      const ribbons = l.strong ? this.strongLinks : this.faintLinks;
      if (!a || !b || !ribbons) continue;
      // An arc over the outside of the globe, off the tree's own lines.
      const gap = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
      bend.set(a.x + b.x, a.y + b.y, a.z + b.z);
      if (bend.length() < 0.01) bend.set(0, 1, 0);
      const height = Math.max(Math.hypot(a.x, a.y, a.z), Math.hypot(b.x, b.y, b.z));
      bend.setLength(height + gap * 0.45);
      const i = l.strong ? counts.strong++ : counts.faint++;
      ribbons.set(i, a, bend, b, this.linkColours[l.kind], l.strong ? 1.8 : 0.2);
    }
    this.faintLinks?.commit(counts.faint);
    this.strongLinks?.commit(counts.strong);
  }

  /** Points the camera, and keeps the light and the fading with it. */
  look(view: View, size: Size, radius: number): void {
    const { eye, right, up, back } = pose(view);
    const { camera } = this;
    camera.aspect = size.width / Math.max(1, size.height);
    camera.far = view.distance + radius * 3;
    camera.position.set(eye.x, eye.y, eye.z);
    camera.matrixAutoUpdate = true;
    camera.quaternion.setFromRotationMatrix(
      new Matrix4().makeBasis(
        new Vector3(right.x, right.y, right.z),
        new Vector3(up.x, up.y, up.z),
        new Vector3(back.x, back.y, back.z),
      ),
    );
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    this.pixel.value = pixelSize(size);
    const far = Math.min(1, Math.max(0, (view.distance - radius) / (radius * 1.2)));
    this.coreLight.value = 0.2 + 0.8 * far;
    const core = this.bodies[0];
    this.heart.material.emissiveIntensity =
      1.5 * this.coreLight.value + (core ? core.hover * 0.8 + core.selected * 0.5 : 0);
    this.fadeFrom.value = view.distance - radius * 0.3;
    this.fadeTo.value = view.distance + radius * 1.2;
    this.fog.near = view.distance - radius * 0.2;
    this.fog.far = view.distance + radius * 1.5;
    this.sun.position.set(
      back.x * 12 + up.x * 14 - right.x * 8,
      back.y * 12 + up.y * 14 - right.y * 8,
      back.z * 12 + up.z * 14 - right.z * 8,
    );
  }

  dispose(): void {
    clear(this.scene);
    clear(this.lineScene);
    this.style.geometry.dispose();
    this.style.material.dispose();
    this.cleanup();
  }
}
