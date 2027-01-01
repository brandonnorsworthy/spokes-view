// The things in the globe's scenes and how they move: nodes, the lines between them, links, rings
// and the core. Every value eases toward its target, so a change is a movement. What they look like
// is the theme's.
import {
  Color,
  DynamicDrawUsage,
  Fog,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  PerspectiveCamera,
  Quaternion,
  type Object3D,
  Scene,
  Vector3,
  type TextureNode,
  type WebGPURenderer,
} from "three/webgpu";
import { uniform } from "three/tsl";
import { FOV, pixelSize, pose, type Size, type View } from "./camera";
import { clear } from "./clear";
import { Beams, Rings } from "./beams";
import type { Layout3d, Node3d, Vec3 } from "./layout3d";
import type { LevelSpec } from "./quality";
import type {
  AirInputs,
  Form,
  GlobeTheme,
  LineStyle,
  LinkState,
  NodeParts,
  NodeState,
  Part,
  ThemeContext,
  ThemeLayer,
  ThemeStage,
} from "./theme";
import type { Mode } from "./themes";

/** How one node looks apart from where it is. */
export interface NodeLook {
  colour: string;
  /** Its own light, 0 upward. */
  glow: number;
  form: Form;
  /** Part of it that is done: a ring shows it. Null for a node without one. */
  progress: number | null;
  /** Put off until later: half as strong. */
  faded: boolean;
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
  done: string;
}

const FAR = 450;
/**
 * The largest a node gets on screen: its radius as a part of the height. Close up a to-do right in
 * front of the camera would otherwise outgrow the branch it hangs on.
 */
export const LARGEST: Record<Form, number> = { star: 0.026, sphere: 0.065, gem: 0.07, area: 0.1 };
const NOTHING = new Matrix4().makeScale(0, 0, 0);
/** At most this many nodes are drawn rounder, those over this many pixels in radius. */
const MOST_NEAR = 64;
const NEAR_PX = 15;
const UP = new Vector3(0, 1, 0);
/** Easing rates per second: places and sizes, and the quicker highlights. */
const MOVE_RATE = 7;
const LIGHT_RATE = 12;
/** A new node waits this long per level, so the globe grows outward when it opens. */
const WAVE_S = 0.09;
const STILL = 0.002;

/** One node on the move. */
interface Body extends NodeState {
  x: number;
  y: number;
  z: number;
  node: Node3d;
  /** Index of its parent's body; itself for the root. */
  parent: number;
  /** Whether it is drawn, or folded into the closest drawn node above it. */
  shown: boolean;
  target: Vec3;
  size: number;
  /** Its size before that limit. */
  full: number;
  wait: number;
  colour: Color;
  form: Form;
  progress: number | null;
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
    this.form.setX(i, b.form === "star" ? 0 : b.form === "area" ? 2 : 1);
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
  private inputs: AirInputs | null = null;
  private readonly pixel = uniform(0.001);
  private readonly fadeFrom = uniform(20);
  private readonly fadeTo = uniform(40);
  private readonly time = uniform(0);
  private readonly shell = uniform(1);
  private readonly coreLight = uniform(1);
  private core: Object3D | null = null;
  private gems: Balls | null = null;
  private rings: Rings | null = null;
  /** The theme's own picture, when it has one. */
  layer: ThemeLayer | null = null;

  private readonly stage: ThemeStage;
  private readonly parts: NodeParts;
  private readonly lines: LineStyle;
  private readonly context: ThemeContext;
  private readonly fog: Fog;
  private readonly background: Color;
  private readonly focus: Color;
  private readonly done: Color;
  private readonly linkColours: Record<GlobeLink["kind"], Color>;

  constructor(
    renderer: WebGPURenderer,
    readonly theme: GlobeTheme,
    readonly mode: Mode,
    spec: LevelSpec,
    { background, core, focus, blocks, related, done }: GlobeColours,
  ) {
    this.background = new Color(background);
    this.scene.background = this.background.clone();
    this.fog = new Fog(background, 20, 50);
    this.scene.fog = this.fog;
    this.focus = new Color(focus);
    this.done = new Color(done);
    this.linkColours = { blocks: new Color(blocks), related: new Color(related) };
    this.parts = theme.nodes(spec.detail, mode);
    this.lines = theme.lines(mode);
    this.context = { renderer, scene: this.scene, spec, mode, background, core };
    this.stage = theme.stage(this.context);
  }

  /** Called by the pipeline once the solid pass exists: the see-through things read it. */
  onSolid(colour: TextureNode, depth: TextureNode): void {
    const { pixel, fadeFrom, fadeTo, time, shell, coreLight: light } = this;
    this.inputs = { colour, depth, pixel, fadeFrom, fadeTo, time, shell, light };
    const { core, others } = this.stage.air(this.inputs);
    this.core = core ?? null;
    if (core) this.lineScene.add(core);
    if (others.length > 0) this.lineScene.add(...others);
    this.layer = this.theme.layer?.(this.inputs, this.context) ?? null;
  }

  /** Distance of the furthest node from the core; it eases too, for what is sized by it. */
  reach = 0;
  private reachTarget = 0;
  private scenery: Layout3d | null = null;

  /**
   * A new tree, or the same one with other nodes drawn. Nodes that stay glide to their place, and
   * those that left shrink into their parent's. `scenery`: what the backdrop follows when that is
   * not the tree itself.
   */
  setTree(
    layout: Layout3d,
    shown: ReadonlySet<number>,
    look: (id: number) => NodeLook,
    scenery: Layout3d | null = null,
  ): void {
    const before = this.bodies;
    const old = new Map(before.map((b) => [b.node.id, b]));
    this.index.clear();
    this.bodies = [];
    layout.nodes.forEach((node, i) => {
      this.index.set(node.id, i);
      const parent = node.parent === null ? i : (this.index.get(node.parent) ?? i);
      const above = this.bodies[parent];
      const visible = shown.has(node.id);
      const { colour, glow, form, progress, faded } = look(node.id);
      const body: Body = old.get(node.id) ?? {
        x: above?.x ?? node.x,
        y: above?.y ?? node.y,
        z: above?.z ?? node.z,
        node,
        parent,
        shown: visible,
        target: node,
        size: 0,
        full: 0,
        // Only the first time: later arrivals come in at once.
        wait: old.size === 0 ? node.depth * WAVE_S : 0,
        colour: new Color(),
        form,
        progress,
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
      if (faded) body.colour.lerp(this.background, 0.5);
      body.glow = glow;
      body.form = form;
      body.progress = progress;
      this.bodies.push(body);
    });
    if (before[0]?.node.id === layout.nodes[0]?.id) this.keepLeaving(before);
    let far = 3.5;
    for (const b of this.bodies)
      if (b.shown) far = Math.max(far, Math.hypot(b.node.x, b.node.y, b.node.z) + b.node.size);
    this.reachTarget = far;
    if (this.reach === 0) this.reach = far;
    if (this.hovered !== null && !this.index.has(this.hovered)) this.hovered = null;
    this.makeRoom();
    const tint = (id: number): Color => new Color(look(id).colour);
    if (!scenery || scenery !== this.scenery) this.stage.arrange(scenery ?? layout, tint);
    this.scenery = scenery;
    this.moving = true;
  }

  /** Nodes that are gone stay, after all others, until they have shrunk away. */
  private keepLeaving(before: readonly Body[]): void {
    for (const b of before) {
      if (this.index.has(b.node.id) || b.full < STILL) continue;
      const above = before[b.parent]?.node.id ?? 0;
      b.parent = this.index.get(above) ?? 0;
      b.shown = false;
      b.target = this.bodies[b.parent]?.target ?? b.target;
      this.index.set(b.node.id, this.bodies.length);
      this.bodies.push(b);
    }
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

  /** A node and everything above it, up to the core. */
  *way(id: number): Generator<NodeState> {
    let i = this.index.get(id);
    for (let b = this.bodies[i ?? -1]; b; b = this.bodies[i]) {
      yield b;
      if (i === 0 || i === undefined) return;
      i = b.parent;
    }
  }

  /** Every node drawn right now. */
  *drawn(): Generator<NodeState> {
    for (const b of this.bodies) if (b.shown && b.size > 0.01) yield b;
  }

  /** For a theme that draws everything itself: the nodes, the lit links, and a number that is a
   *  new one whenever any of them changed. */
  changes = 0;
  /** A number that is a new one whenever a node moved or changed, whatever the camera does. */
  moves = 0;
  view: View | null = null;
  get states(): readonly NodeState[] {
    return this.bodies;
  }
  litLinks(): LinkState[] {
    return this.links.flatMap((l) => {
      const [from, to] = [this.index.get(l.from), this.index.get(l.to)];
      const lit = l.strong ? 3 : 2 * Math.max(this.lit(l.from), this.lit(l.to));
      if (from === undefined || to === undefined || lit < 0.01) return [];
      return [{ from, to, colour: this.linkColours[l.kind], lit }];
    });
  }

  /** Lets the slow glows go on for `dt` seconds. */
  pass(dt: number): void {
    this.time.value = (this.time.value + dt) % 1000;
  }

  /** Moves everything on by `dt` seconds (Infinity: straight to the end). True if anything did. */
  step(dt: number): boolean {
    if (!this.moving) return false;
    this.moves += 1;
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
    this.reach = ease(this.reach, this.reachTarget, move);
    this.bodies.forEach((b, i) => {
      if (b.wait > 0) {
        b.wait -= dt;
        left = 1;
        if (b.wait > 0) return;
      }
      b.x = ease(b.x, b.target.x, move);
      b.y = ease(b.y, b.target.y, move);
      b.z = ease(b.z, b.target.z, move);
      b.full = ease(b.full, b.shown ? b.node.size : 0, move);
      b.hover = ease(b.hover, this.hovered === b.node.id ? 1 : 0, light);
      b.dim = ease(b.dim, this.keepBright && !this.keepBright.has(b.node.id) ? 1 : 0, light);
      b.selected = ease(b.selected, this.selectedId === b.node.id ? 1 : 0, light);
      b.path = ease(b.path, this.onPath.has(i) ? 1 : 0, light);
    });
    this.moving = left > 0;
    this.limitSizes();
    this.write();
    return true;
  }

  private eye: Vec3 = { x: 0, y: 0, z: FAR };
  /** World size of the picture's height at distance 1. */
  private tall = 1;

  /** Keeps nodes near the camera from filling the picture. True when one changed. */
  private limitSizes(): boolean {
    const { eye, tall } = this;
    let changed = false;
    this.bodies.forEach((b, i) => {
      const away = Math.hypot(b.x - eye.x, b.y - eye.y, b.z - eye.z);
      const size = i === 0 ? b.full : Math.min(b.full, LARGEST[b.form] * tall * away);
      if (size !== b.size) changed = true;
      b.size = size;
    });
    return changed;
  }

  private makeRoom(): void {
    if (!this.inputs) return;
    const count = this.bodies.length;
    const few = (old: Balls | null, needed: number, part: Part | undefined): Balls | null => {
      if (!part || (old && old.room >= needed)) return old;
      if (old) {
        this.scene.remove(old.mesh);
        old.mesh.dispose();
      }
      const made = new Balls(roomFor(needed), part);
      this.scene.add(made.mesh);
      return made;
    };
    const { ball, fine, gem } = this.parts;
    this.nodes = few(this.nodes, count, ball);
    this.near = few(this.near, MOST_NEAR, fine);
    this.gems = few(this.gems, this.bodies.filter((b) => b.form === "gem").length, gem);
    const rings = this.bodies.filter((b) => b.progress !== null).length;
    if (!this.rings || this.rings.capacity < rings) {
      if (this.rings) {
        this.lineScene.remove(this.rings.mesh);
        this.rings.dispose();
      }
      this.rings = new Rings(roomFor(rings), this.inputs, this.lines.blend, this.done);
      this.lineScene.add(this.rings.mesh);
    }
    const beams = (old: Beams | null, needed: number, link: boolean): Beams => {
      if (old && old.capacity >= needed) return old;
      if (old) {
        this.lineScene.remove(old.mesh);
        old.dispose();
      }
      const made = new Beams(roomFor(needed), this.inputs as AirInputs, this.lines, link);
      this.lineScene.add(made.mesh);
      return made;
    };
    this.edges = beams(this.edges, count, false);
    this.beams = beams(this.beams, this.links.length, true);
  }

  /** Copies every node's current state into the buffers the graphics card reads. */
  private write(): void {
    this.changes += 1;
    const { nodes, near, places, edges, gems, rings, lines } = this;
    if (!edges || !rings) return;
    for (let i = 0; i < MOST_NEAR; i++) near?.hide(i);
    const count = { gems: 0, rings: 0 };
    const matrix = new Matrix4();
    const at = new Vector3();
    const size = new Vector3();
    const turn = new Quaternion();
    const starts = new Color();
    const ends = new Color();
    const kids = new Map<number, number>();
    for (const b of this.bodies) kids.set(b.parent, (kids.get(b.parent) ?? 0) + 1);
    this.bodies.forEach((b, i) => {
      const r = b.size * (1 + b.hover * (i === 0 ? 0.06 : this.parts.hoverGrow));
      if (i === 0) {
        this.shell.value = Math.max(0.001, r) * this.theme.shell;
        this.core?.scale.setScalar(this.shell.value);
      }
      const ring = i === 0 ? lines.coreRing : lines.ring;
      if (b.progress !== null && ring && r > 0.001) {
        const shine = (1 + b.hover * 0.6 + b.selected * 0.4) * (1 - 0.9 * b.dim);
        rings.set(
          count.rings++,
          b,
          (i === 0 ? this.shell.value : r) * ring.radius,
          b.progress,
          b.colour,
          { done: ring.done * shine, rest: ring.rest * shine },
        );
      }
      // Every body's own axis points away from the core, which the theme draws itself.
      turn.setFromUnitVectors(UP, at.set(b.x, b.y, b.z).normalize());
      at.set(b.x, b.y, b.z);
      matrix.compose(at, turn, size.setScalar(i === 0 ? 0 : r));
      if (b.form === "gem" && gems) {
        nodes?.set(i, NOTHING, b);
        gems.set(count.gems++, matrix, b);
      } else {
        const place = near ? places.get(b.node.id) : undefined;
        nodes?.set(i, place === undefined ? matrix : NOTHING, b);
        if (place !== undefined) near?.set(place, matrix, b);
      }
      if (i === 0) return;
      const from = this.bodies[b.parent] as Body;
      // Where many lines leave one node each is fainter, so together they do not turn white.
      const fan = kids.get(b.parent) ?? 1;
      const crowd = 1 / Math.sqrt(1 + (fan - 1) / 10);
      const plain = Math.max(0.16, Math.min(0.6, 0.75 * crowd * (b.node.weight > 1 ? 1.4 : 1)));
      const there = b.node.size > 0 ? Math.min(1, b.full / b.node.size) : 0;
      starts.copy(lines.colour(from.node.depth === 0 ? b.colour : from.colour));
      starts.lerp(this.focus, b.path);
      ends.copy(lines.colour(b.colour)).lerp(this.focus, b.path);
      const lit = Math.max(b.hover, from.hover) * 0.5;
      const strength = (plain + lit) * (1 - 0.9 * b.dim);
      // A thread lit up as the way to the selected node is whole all along.
      const gather = from.size * (1 + Math.sqrt(fan) * 0.35) * (1 - b.path);
      edges.set(
        i - 1,
        from,
        b,
        starts,
        ends,
        (strength + (1.5 - strength) * b.path) * there,
        gather,
      );
    });
    nodes?.commit(this.bodies.length);
    near?.commit(places.size === 0 ? 0 : MOST_NEAR);
    gems?.commit(count.gems);
    rings.commit(count.rings);
    edges.commit(Math.max(0, this.bodies.length - 1));
    this.layer?.update(this.bodies);
    this.writeLinks();
  }

  /** Picks the nodes to draw rounder. One that stays keeps its place, so its motion is known. */
  private chooseNear(eye: Vec3, pixel: number): void {
    if (!this.near) return;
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
    this.view = view;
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
    this.eye = eye;
    this.tall = pixelSize(size) * size.height;
    if (this.limitSizes()) this.write();
    this.chooseNear(eye, pixelSize(size));
    const away = Math.hypot(eye.x, eye.y, eye.z);
    const far = Math.min(1, Math.max(0, (away - radius) / (radius * 2)));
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
    // The renderer hangs the sky's own ball on this.
    this.scene.backgroundNode?.dispose();
    clear(this.lineScene);
    if (this.layer) clear(this.layer.scene);
    for (const part of [this.parts.ball, this.parts.fine, this.parts.gem]) {
      part?.geometry.dispose();
      part?.material.dispose();
    }
    this.stage.dispose();
  }
}
