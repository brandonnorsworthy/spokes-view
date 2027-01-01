// The things in the globe's scenes and how they move: nodes, the lines between them, links and
// the glowing core. Every value eases toward its target, so a change is a movement.
import {
  Color,
  DynamicDrawUsage,
  Euler,
  Fog,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  PerspectiveCamera,
  Quaternion,
  Scene,
  Vector3,
  type TextureNode,
  type WebGPURenderer,
} from "three/webgpu";
import { uniform } from "three/tsl";
import { FOV, pixelSize, pose, type Size, type View } from "./camera";
import { clear } from "./clear";
import { Beams, Orbits, type BeamInputs } from "./beams";
import { makeCore } from "./core";
import type { Layout3d, Node3d, Vec3 } from "./layout3d";
import type { Form, NodeStyle, Part } from "./nodeStyle";
import type { LevelSpec } from "./quality";
import { makeStars, Stage } from "./stage";

/** How one node looks apart from where it is. */
export interface NodeLook {
  colour: string;
  /** Its own light, 0 upward. */
  glow: number;
  form: Form;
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

/** The core's glass next to its size in the layout. */
export const SHELL = 1.35;
/** The orbits round it: radius next to the glass, and how they lean. */
const CORE_ORBITS = [
  [1.14, 0.5, 0.25],
  [1.2, -0.75, 1.1],
  [1.42, 0.12, -0.3],
] as const;
const FAR = 130;
const NOTHING = new Matrix4().makeScale(0, 0, 0);
/** At most this many nodes are drawn rounder, those over this many pixels in radius. */
const MOST_NEAR = 64;
const NEAR_PX = 15;
const UP = new Vector3(0, 1, 0);
const SIDE = new Vector3(1, 0, 0);
/** The rings round an area: how wide next to its ball, and how far tipped. */
const RINGS = [
  [1.45, 0],
  [1.75, 0.42],
] as const;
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
  form: Form;
  glow: number;
  hover: number;
  dim: number;
  selected: number;
  /** On the way from the core to the selected node, 0 to 1. */
  path: number;
}

/** Many balls drawn in one go, each with its colour and state. */
class Balls {
  readonly mesh: InstancedMesh;
  private readonly tint: InstancedBufferAttribute;
  private readonly state: InstancedBufferAttribute;

  private readonly form: InstancedBufferAttribute;

  constructor(
    readonly room: number,
    { geometry, material }: Part,
  ) {
    this.mesh = new InstancedMesh(geometry, material, room);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.tint = new InstancedBufferAttribute(new Float32Array(room * 3), 3);
    this.state = new InstancedBufferAttribute(new Float32Array(room * 4), 4);
    this.form = new InstancedBufferAttribute(new Float32Array(room), 1);
    for (const [name, a] of Object.entries({
      tint: this.tint,
      state: this.state,
      form: this.form,
    })) {
      a.setUsage(DynamicDrawUsage);
      geometry.setAttribute(name, a);
    }
  }

  set(i: number, matrix: Matrix4, b: Body): void {
    this.mesh.setMatrixAt(i, matrix);
    this.tint.setXYZ(i, b.colour.r, b.colour.g, b.colour.b);
    this.state.setXYZW(i, b.glow, b.hover, b.dim, b.selected);
    this.form.setX(i, b.form === "star" ? 0 : 1);
  }

  hide(i: number): void {
    this.mesh.setMatrixAt(i, NOTHING);
  }

  commit(count: number): void {
    this.mesh.count = count;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.tint.needsUpdate = true;
    this.state.needsUpdate = true;
    this.form.needsUpdate = true;
  }
}

const roomFor = (count: number): number => Math.max(64, 2 ** Math.ceil(Math.log2(count + 1)));

export class World {
  readonly scene = new Scene();
  readonly lineScene = new Scene();
  readonly camera = new PerspectiveCamera(FOV, 1, 0.2, FAR);
  /** The same view for the unlit things: temporal smoothing shakes the other one a little. */
  readonly steadyCamera = new PerspectiveCamera(FOV, 1, 0.2, FAR);

  private bodies: Body[] = [];
  private readonly index = new Map<number, number>();
  private links: GlobeLink[] = [];
  private hovered: number | null = null;
  private moving = true;

  private nodes: Balls | null = null;
  /** The few nodes near the camera, drawn rounder, and which place in it each has. */
  private near: Balls | null = null;
  private readonly places = new Map<number, number>();
  private edges: Beams | null = null;
  private beams: Beams | null = null;
  private inputs: BeamInputs | null = null;
  private readonly pixel = uniform(0.001);
  private readonly fadeFrom = uniform(20);
  private readonly fadeTo = uniform(40);
  private readonly time = uniform(0);
  private readonly shell = uniform(1);
  /** The core's brightness: lower close up, where it lies behind the node in view. */
  private readonly coreLight = uniform(1);
  private core: Mesh | null = null;
  private gems: Balls | null = null;
  private rings: Orbits | null = null;

  private readonly stage: Stage;
  private readonly fog: Fog;
  private readonly focus: Color;
  private readonly linkColours: Record<GlobeLink["kind"], Color>;

  constructor(
    renderer: WebGPURenderer,
    private readonly style: NodeStyle,
    private readonly spec: LevelSpec,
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
    this.stage = new Stage(renderer, this.scene, spec, colours.background);
  }

  /** Called by the pipeline once the solid pass exists: the see-through things read it. */
  readonly onSolid = (colour: TextureNode, depth: TextureNode): void => {
    const { pixel, fadeFrom, fadeTo, time, shell, coreLight: light } = this;
    const { environment } = this.stage;
    this.inputs = { depth, pixel, fadeFrom, fadeTo, time, shell };
    this.core = makeCore({ colour, depth, environment, time, light, shell }, this.colours.core);
    this.lineScene.add(this.core, makeStars(this.spec.stars, depth));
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
      const { colour, glow, form } = look(node.id);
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
        form,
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
      body.form = form;
      this.bodies.push(body);
    });
    if (this.hovered !== null && !this.index.has(this.hovered)) this.hovered = null;
    this.makeRoom();
    const tint = (id: number): Color => new Color(look(id).colour);
    this.stage.arrange(layout, tint);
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

  /** Lets the slow glows go on for `dt` seconds. */
  pass(dt: number): void {
    this.time.value = (this.time.value + dt) % 1000;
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
    if (!this.nodes || this.nodes.room < count) {
      if (this.nodes) {
        this.scene.remove(this.nodes.mesh);
        this.nodes.mesh.dispose();
      }
      this.nodes = new Balls(roomFor(count), this.style.ball);
      this.scene.add(this.nodes.mesh);
    }
    if (!this.near) {
      this.near = new Balls(MOST_NEAR, this.style.fine);
      this.scene.add(this.near.mesh);
    }
    const formed = (form: Form): number => this.bodies.filter((b) => b.form === form).length;
    const few = (old: Balls | null, needed: number, part: Part): Balls => {
      if (old && old.room >= needed) return old;
      if (old) {
        this.scene.remove(old.mesh);
        old.mesh.dispose();
      }
      const made = new Balls(roomFor(needed), part);
      this.scene.add(made.mesh);
      return made;
    };
    this.gems = few(this.gems, formed("gem"), this.style.gem);
    const rings = 2 * formed("area") + CORE_ORBITS.length;
    if (!this.rings || this.rings.capacity < rings) {
      if (this.rings) {
        this.lineScene.remove(this.rings.mesh);
        this.rings.dispose();
      }
      this.rings = new Orbits(roomFor(rings), this.inputs);
      this.lineScene.add(this.rings.mesh);
    }
    const beams = (old: Beams | null, needed: number, even: boolean): Beams => {
      if (old && old.capacity >= needed) return old;
      if (old) {
        this.lineScene.remove(old.mesh);
        old.dispose();
      }
      const made = new Beams(roomFor(needed), this.inputs as BeamInputs, even);
      this.lineScene.add(made.mesh);
      return made;
    };
    this.edges = beams(this.edges, count, false);
    this.beams = beams(this.beams, this.links.length, true);
  }

  /** Copies every node's current state into the buffers the graphics card reads. */
  private write(): void {
    const { nodes, near, places, edges, gems, rings } = this;
    if (!nodes || !near || !edges || !gems || !rings) return;
    for (let i = 0; i < MOST_NEAR; i++) near.hide(i);
    const count = { gems: 0, rings: 0 };
    const matrix = new Matrix4();
    const at = new Vector3();
    const size = new Vector3();
    const turn = new Quaternion();
    const lean = new Quaternion();
    const starts = new Color();
    const ends = new Color();
    const hub = this.bodies[0];
    if (hub) {
      const wide = hub.size * (1 + hub.hover * 0.06) * SHELL;
      for (const [out, a, c] of CORE_ORBITS) {
        lean.setFromEuler(new Euler(a, 0, c));
        matrix.compose(at.set(0, 0, 0), lean, size.setScalar(wide * out));
        rings.set(count.rings++, matrix, starts.set(this.colours.core), 1.3 + hub.hover);
      }
    }
    this.bodies.forEach((b, i) => {
      const r = i === 0 ? 0 : b.size * (1 + b.hover * this.style.hoverGrow);
      // Every body's own axis points away from the core.
      turn.setFromUnitVectors(UP, at.set(b.x, b.y, b.z).normalize());
      at.set(b.x, b.y, b.z);
      matrix.compose(at, turn, size.setScalar(r));
      if (b.form === "gem") {
        nodes.set(i, NOTHING, b);
        gems.set(count.gems++, matrix, b);
      } else {
        const place = places.get(b.node.id);
        nodes.set(i, place === undefined ? matrix : NOTHING, b);
        if (place !== undefined) near.set(place, matrix, b);
      }
      if (b.form === "area" && i > 0) {
        // A region has two; an area further down has one, fainter.
        const main = b.node.depth === 1;
        for (const [wide, tip] of main ? RINGS : RINGS.slice(0, 1)) {
          lean.setFromAxisAngle(SIDE, tip).premultiply(turn);
          matrix.compose(at, lean, size.setScalar(r * wide));
          const shine = ((main ? 1.5 : 0.6) + b.hover + b.selected) * (1 - 0.9 * b.dim);
          rings.set(count.rings++, matrix, b.colour, shine);
        }
      }
      if (i === 0) return;
      const from = this.bodies[b.parent] as Body;
      // Where many lines leave one node each is fainter, so together they do not turn white.
      const crowd = 1 / Math.sqrt(1 + (from.node.weight - 1) / 12);
      const plain = Math.max(0.12, Math.min(0.6, 0.75 * crowd * (b.node.weight > 1 ? 1.5 : 1)));
      const there = b.node.size > 0 ? Math.min(1, b.size / b.node.size) : 0;
      starts.copy(from.node.depth === 0 ? b.colour : from.colour).lerp(this.focus, b.path);
      ends.copy(b.colour).lerp(this.focus, b.path);
      const lit = Math.max(b.hover, from.hover) * 0.5;
      const strength = (plain + lit) * (1 - 0.9 * b.dim);
      edges.set(i - 1, from, b, starts, ends, (strength + (1.5 - strength) * b.path) * there);
    });
    nodes.commit(this.bodies.length);
    near.commit(places.size === 0 ? 0 : MOST_NEAR);
    gems.commit(count.gems);
    rings.commit(count.rings);
    edges.commit(Math.max(0, this.bodies.length - 1));

    const core = this.bodies[0];
    const scale = core ? Math.max(0.001, core.size * (1 + core.hover * 0.06)) : 0.001;
    this.shell.value = scale * SHELL;
    this.core?.scale.setScalar(scale * SHELL);
    this.writeLinks();
  }

  /** Picks the nodes to draw rounder. One that stays keeps its place, so its motion is known. */
  private chooseNear(eye: Vec3, pixel: number): void {
    const large = this.bodies
      .flatMap((b) => {
        const away = Math.hypot(b.x - eye.x, b.y - eye.y, b.z - eye.z);
        const px = b.size / Math.max(1e-6, away * pixel);
        return px > (this.places.has(b.node.id) ? NEAR_PX * 0.8 : NEAR_PX) ? [{ b, px }] : [];
      })
      .sort((a, b) => b.px - a.px)
      .slice(0, MOST_NEAR);
    const wanted = new Set(large.map(({ b }) => b.node.id));
    let changed = false;
    for (const id of this.places.keys())
      if (!wanted.has(id)) changed = this.places.delete(id) || changed;
    const taken = new Set(this.places.values());
    let free = 0;
    for (const id of wanted) {
      if (this.places.has(id)) continue;
      while (taken.has(free)) free += 1;
      this.places.set(id, free);
      taken.add(free);
      changed = true;
    }
    if (changed) this.write();
  }

  /** Lights the selected node's links, and those of a node under the pointer. */
  private writeLinks(): void {
    const { beams } = this;
    if (!beams) return;
    let count = 0;
    for (const l of this.links) {
      const a = this.body(l.from);
      const b = this.body(l.to);
      const lit = l.strong ? 3 : 2 * Math.max(this.lit(l.from), this.lit(l.to));
      if (!a || !b || lit < 0.01) continue;
      const colour = this.linkColours[l.kind];
      beams.set(count++, a, b, colour, colour, lit);
    }
    beams.commit(count);
  }

  private lit(id: number): number {
    const b = this.bodies[this.index.get(id) ?? -1];
    return b ? Math.max(b.hover, b.selected) : 0;
  }

  /** Points the camera, and keeps the light and the fading with it. */
  look(view: View, size: Size, radius: number, scale: number): void {
    const at = pose(view);
    const { eye, right, up, back } = at;
    const turn = new Matrix4().makeBasis(
      new Vector3(right.x, right.y, right.z),
      new Vector3(up.x, up.y, up.z),
      new Vector3(back.x, back.y, back.z),
    );
    for (const camera of [this.camera, this.steadyCamera]) {
      camera.aspect = size.width / Math.max(1, size.height);
      camera.near = Math.min(0.4, Math.max(0.05, view.distance * 0.03));
      camera.position.set(eye.x, eye.y, eye.z);
      camera.quaternion.setFromRotationMatrix(turn);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
    }
    this.pixel.value = pixelSize(size) / scale;
    this.chooseNear(eye, pixelSize(size));
    const away = Math.hypot(eye.x, eye.y, eye.z);
    const far = Math.min(1, Math.max(0, (away - radius) / (radius * 1.2)));
    const core = this.bodies[0];
    this.coreLight.value = 0.45 + 0.55 * far + (core ? core.hover * 0.5 + core.selected * 0.25 : 0);
    // Everything fades with the distance past the core's own.
    const middle = Math.max(radius * 0.6, eye.x * back.x + eye.y * back.y + eye.z * back.z);
    this.fadeFrom.value = middle - radius * 0.3;
    this.fadeTo.value = middle + radius * 1.2;
    this.fog.near = middle - radius * 0.2;
    this.fog.far = middle + radius * 1.5;
    this.stage.follow(at, this.camera, radius);
  }

  dispose(): void {
    clear(this.scene);
    clear(this.lineScene);
    for (const { geometry, material } of [this.style.ball, this.style.fine, this.style.gem]) {
      geometry.dispose();
      material.dispose();
    }
    this.stage.dispose();
  }
}
