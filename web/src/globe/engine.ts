// Runs the globe: opens the graphics card, owns the camera, and draws only while something moves.
import { WebGPURenderer } from "three/webgpu";
import {
  behindCore,
  between,
  easeInOut,
  fitDistance,
  groupView,
  nodeView,
  pose,
  projector,
  turned,
  turnPerPixel,
  zoomed,
  type Size,
  type View,
} from "./camera";
import { adapterName, isSoftware, markStarting, NO_GPU, softwareAllowed } from "./gpu";
import { LabelLayer, labelSize, type LabelText, type Ring } from "./labels";
import { CORE_SIZE, type Layout3d, type Vec3 } from "./layout3d";
import { plainStyle } from "./nodeStyle";
import { pick, placeLabels, type Drawn, type LabelWish } from "./picking";
import { plainPipeline, type GlobePipeline } from "./pipeline";
import { World, type GlobeColours, type GlobeLink, type NodeLook } from "./world";

/** The parts of three's backends read here; its own types leave them out. */
interface BackendHandle {
  isWebGPUBackend?: boolean;
  device?: { adapterInfo?: Partial<Record<"vendor" | "architecture" | "description", string>> };
  gl?: WebGL2RenderingContext;
}

/** Every render starts three's own endless frame loop, which would keep an idle page awake. */
interface SelfDriving {
  _animation: { stop: () => void };
}

const FLY_MS = 700;
const OPENING_MS = 1600;
/** Frames drawn before the start counts as safe. */
const STABLE_FRAMES = 40;
/** Labels are chosen again every this many moving frames; they follow their nodes on each one. */
const CHOOSE_EVERY = 8;
/** A node this large on screen, in pixels, may have its name shown. */
const NAME_FROM_PX = 8;
const LOST = "The graphics card stopped responding, so the tree went back to 2D.";
const FAILED = "3D mode could not start here, so the tree went back to 2D.";

export interface EngineOptions {
  /** Where the canvas goes. */
  stage: HTMLElement;
  /** Where the labels go. */
  overlay: HTMLElement;
  colours: GlobeColours;
  onFail: (reason: string) => void;
  onReady: () => void;
}

export interface GlobeTree {
  layout: Layout3d;
  shown: ReadonlySet<number>;
  look: (id: number) => NodeLook;
}

interface Flight {
  from: View;
  /** Worked out every frame: opening the details panel resizes the globe mid-flight. */
  to: () => View;
  start: number | null;
  ms: number;
}

export class Engine {
  private readonly canvas = document.createElement("canvas");
  private readonly labels: LabelLayer;
  private readonly sizes: ResizeObserver;
  private readonly calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  private renderer: WebGPURenderer | null = null;
  private world: World | null = null;
  private pipeline: GlobePipeline | null = null;
  private disposed = false;
  private paused = false;

  private size: Size = { width: 0, height: 0 };
  private sizeChanged = true;
  private view: View = { yaw: 0.5, pitch: 0.35, distance: 30, drop: 0 };
  private flight: Flight | null = null;
  private spin = { yaw: 0, pitch: 0, at: 0 };
  /** The view is still the last fit, so a resize fits again. */
  private fitted = false;
  private opened = false;

  private tree: GlobeTree | null = null;
  private links: GlobeLink[] = [];
  private tags: ReadonlyMap<number, LabelText> = new Map();
  private textOf: (id: number) => LabelText | null = () => null;
  private bright: ReadonlySet<number> | null = null;
  private selected: number | null = null;
  private focused: number | null = null;
  private found: { id: number; key: number } | null = null;
  private pointer: { x: number; y: number; label: number | null } | null = null;
  private hovered: number | null = null;
  private most = 40;

  private frame = 0;
  private last = 0;
  private frames = 0;
  private settle = 0;
  private sinceChosen = CHOOSE_EVERY;

  constructor(private readonly options: EngineOptions) {
    this.labels = new LabelLayer(options.overlay);
    options.stage.append(this.canvas);
    this.sizes = new ResizeObserver(() => {
      this.sizeChanged = true;
      this.draw();
    });
    this.sizes.observe(options.stage);
    document.addEventListener("visibilitychange", this.draw);
    window.addEventListener("pagehide", this.leaving);
    markStarting(true);
    this.open().catch((e: unknown) => {
      console.error("3D globe:", e);
      this.fail(FAILED);
    });
  }

  private async open(): Promise<void> {
    const renderer = new WebGPURenderer({
      canvas: this.canvas,
      antialias: false,
      powerPreference: "high-performance",
    });
    renderer.onDeviceLost = () => this.fail(LOST);
    try {
      await renderer.init();
    } catch (e) {
      void renderer.dispose();
      throw e;
    }
    if (this.disposed) {
      void renderer.dispose();
      return;
    }
    this.renderer = renderer;
    const handle = renderer.backend as unknown as BackendHandle;
    const info = handle.device?.adapterInfo;
    const adapter = handle.isWebGPUBackend
      ? `${info?.vendor ?? ""} ${info?.architecture ?? ""} ${info?.description ?? ""}`
      : handle.gl
        ? adapterName(handle.gl)
        : "";
    const software = isSoftware(adapter);
    if (software && !softwareAllowed()) {
      this.fail(NO_GPU);
      return;
    }
    renderer.frameAutoUpdate = false;
    const { colours } = this.options;
    const world = new World(renderer, plainStyle(colours.background), colours);
    this.world = world;
    this.pipeline = plainPipeline({
      renderer,
      scene: world.scene,
      lineScene: world.lineScene,
      camera: world.camera,
      onDepth: world.onDepth,
      lowest: software,
    });
    this.lowest = software;
    if (this.tree) this.setTree(this.tree);
    world.setLinks(this.links);
    world.setBright(this.bright);
    world.setSelected(this.selected);
    this.options.onReady();
    this.draw();
  }

  private lowest = false;

  private fail(reason: string): void {
    if (this.disposed) return;
    this.dispose();
    this.options.onFail(reason);
  }

  /** Reloading or leaving during the start is not a crash. */
  private readonly leaving = (): void => markStarting(false);

  // ---- what to show ----

  setTree(tree: GlobeTree): void {
    this.tree = tree;
    this.world?.setTree(tree.layout, tree.shown, tree.look);
    this.changed();
  }

  setLabels(textOf: (id: number) => LabelText | null, tags: ReadonlyMap<number, LabelText>): void {
    this.textOf = textOf;
    this.tags = tags;
    this.changed();
  }

  /** The most names shown at once, besides the hovered, selected and linked nodes'. */
  setMostLabels(most: number): void {
    this.most = most;
    this.changed();
  }

  setLinks(links: GlobeLink[]): void {
    this.links = links;
    this.world?.setLinks(links);
    this.changed();
  }

  setSelected(id: number | null): void {
    this.selected = id;
    this.world?.setSelected(id);
    this.changed();
  }

  setBright(ids: ReadonlySet<number> | null): void {
    this.bright = ids;
    this.world?.setBright(ids);
    this.changed();
  }

  /** Rings the node a search landed on for a moment. */
  setFound(found: { id: number; key: number } | null): void {
    this.found = found;
    this.changed();
  }

  /** The node with keyboard focus: ringed, lit and turned to the front. */
  setFocused(id: number | null): void {
    this.focused = id;
    if (id !== null) this.fly(() => this.viewOf(id, Infinity, 0));
    this.changed();
  }

  setPointer(at: { x: number; y: number; label: number | null } | null): void {
    this.pointer = at;
    this.draw();
  }

  /** Stops drawing while something covers the globe. */
  setPaused(paused: boolean): void {
    this.paused = paused;
    this.draw();
  }

  private changed(): void {
    this.sinceChosen = CHOOSE_EVERY;
    this.draw();
  }

  // ---- the camera ----

  private radius(): number {
    let far = 3.5;
    for (const n of this.tree?.layout.nodes ?? [])
      if (this.tree?.shown.has(n.id)) far = Math.max(far, Math.hypot(n.x, n.y, n.z) + n.size);
    return far;
  }

  private fitNow(): View {
    return { ...this.view, distance: fitDistance(this.radius(), this.size), drop: 0 };
  }

  private viewOf(id: number, reach: number, lift: number): View {
    const p = this.tree?.layout.byId.get(id);
    return p ? nodeView(this.view, p, reach, lift) : this.view;
  }

  private fly(to: () => View, ms = FLY_MS): void {
    this.spin = { yaw: 0, pitch: 0, at: 0 };
    this.fitted = false;
    this.flight = { from: this.view, to, start: null, ms };
    this.draw();
  }

  fit(): void {
    if (!this.opened) return;
    this.fly(() => this.fitNow());
    this.fitted = true;
  }

  /** The first look: the largest region a little off the middle, closing in from outside. */
  private openingView(): void {
    const biggest = this.tree?.layout.nodes
      .filter((n) => n.depth === 1)
      .reduce<Vec3 & { weight: number }>((m, n) => (n.weight > m.weight ? n : m), {
        x: 0.5,
        y: 0.35,
        z: 0.8,
        weight: 0,
      });
    if (biggest) {
      const { yaw } = nodeView(this.view, biggest, 0, 0);
      this.view = { ...this.view, yaw: yaw - 0.5, pitch: 0.3 };
    }
    const end = this.fitNow();
    this.opened = true;
    this.view = { ...end, yaw: end.yaw - 0.9, distance: end.distance * 1.5 };
    this.fly(() => ({ ...this.fitNow(), yaw: end.yaw, pitch: end.pitch }), OPENING_MS);
    this.fitted = true;
  }

  /** Glides to a node, `lift` above the middle (a part of the height). */
  flyTo(id: number, lift: number): void {
    // A big branch is seen from further back, with what hangs off it.
    const weight = this.tree?.layout.byId.get(id)?.weight ?? 1;
    const reach = (this.size.width < this.size.height ? 9 : 6) + Math.log2(weight);
    this.fly(() => this.viewOf(id, reach, lift));
  }

  /** Shows several nodes at once in the top `room` of the picture. */
  frameNodes(ids: readonly number[], room: number): void {
    const points = ids.flatMap((id) => this.tree?.layout.byId.get(id) ?? []);
    if (points.length > 0) this.fly(() => groupView(points, this.view, this.size, room));
  }

  zoom(factor: number, glide: boolean): void {
    const most = fitDistance(this.radius(), this.size) * 1.6;
    // Quick presses of a zoom button add up: start from where the last one is heading.
    const from = glide && this.flight ? this.flight.to() : this.view;
    const to = zoomed(from, factor, most);
    if (glide) this.fly(() => to, 250);
    else {
      this.flight = null;
      this.fitted = false;
      this.view = to;
      this.draw();
    }
  }

  grab(): void {
    this.flight = null;
    this.fitted = false;
    this.spin = { yaw: 0, pitch: 0, at: 0 };
  }

  turn(dx: number, dy: number): void {
    const k = turnPerPixel(this.view, this.radius(), this.size);
    const now = performance.now();
    const ms = Math.max(4, now - this.spin.at);
    this.spin = { yaw: (-dx * k * 1000) / ms, pitch: (dy * k * 1000) / ms, at: now };
    this.view = turned(this.view, -dx * k, dy * k);
    this.draw();
  }

  /** Lets go: a flick keeps turning for a moment. */
  release(): void {
    if (performance.now() - this.spin.at > 60 || this.calm.matches)
      this.spin = { yaw: 0, pitch: 0, at: 0 };
    const limit = (v: number): number => Math.max(-4, Math.min(4, v * 0.6));
    this.spin = { yaw: limit(this.spin.yaw), pitch: limit(this.spin.pitch), at: 0 };
    this.draw();
  }

  private moveCamera(now: number, dt: number): boolean {
    if (this.flight) {
      const f = this.flight;
      f.start ??= now;
      const t = this.calm.matches ? 1 : Math.min(1, (now - f.start) / f.ms);
      this.view = between(f.from, f.to(), easeInOut(t));
      if (t >= 1) this.flight = null;
      return true;
    }
    // `at` is set while a finger or button still holds the globe.
    const { yaw, pitch, at } = this.spin;
    if (at !== 0 || Math.hypot(yaw, pitch) < 0.01) return false;
    this.view = turned(this.view, yaw * dt, pitch * dt);
    const slow = Math.exp(-dt * 4);
    this.spin = { yaw: yaw * slow, pitch: pitch * slow, at: 0 };
    return true;
  }

  // ---- asking ----

  private project(): Drawn[] {
    const at = projector(this.view, this.size);
    const out: Drawn[] = [];
    for (const b of this.world?.drawn() ?? []) {
      const s = at(b);
      if (s.depth > 0.3)
        out.push({ id: b.node.id, x: s.x, y: s.y, depth: s.depth, r: b.size * s.scale });
    }
    return out;
  }

  nodeAt(x: number, y: number, touch: boolean): number | null {
    return pick(this.project(), x, y, touch ? 16 : 6);
  }

  /** A node's place on the page's screen, for a menu opened from the keyboard. */
  screenOf(id: number): { x: number; y: number } {
    const box = this.canvas.getBoundingClientRect();
    const b = this.world?.body(id);
    const s = b && projector(this.view, this.size)(b);
    const inside = s && s.depth > 0 && s.x > 0 && s.y > 0 && s.x < box.width && s.y < box.height;
    return inside
      ? { x: box.left + s.x, y: box.top + s.y }
      : { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  }

  // ---- drawing ----

  private readonly draw = (): void => {
    if (this.frame || this.disposed || this.paused || !this.pipeline || document.hidden) return;
    this.frame = requestAnimationFrame(this.tick);
  };

  private readonly tick = (now: number): void => {
    this.frame = 0;
    if (this.disposed || this.paused) return;
    try {
      this.drawFrame(now);
    } catch (e) {
      console.error("3D globe:", e);
      this.fail(FAILED);
    }
  };

  private drawFrame(now: number): void {
    const { renderer, world, pipeline } = this;
    if (!renderer || !world || !pipeline) return;
    if (this.sizeChanged) this.resize(renderer);
    if (this.size.width === 0 || this.size.height === 0) return;
    if (!this.opened && this.tree && this.tree.layout.nodes.length > 1) this.openingView();

    // After a rest the clock jumps; count that as one ordinary frame.
    const dt = now - this.last > 100 ? 1 / 60 : (now - this.last) / 1000;
    this.last = now;
    const turning = this.moveCamera(now, dt);
    this.hover(world);
    const moving = world.step(this.calm.matches ? Infinity : dt) || turning;

    renderer.updateFrame();
    world.look(this.view, this.size, this.tree?.layout.radius ?? 10);
    pipeline.render();
    (renderer as unknown as SelfDriving)._animation.stop();
    this.drawLabels(!moving);

    this.frames += 1;
    if (this.frames === STABLE_FRAMES) markStarting(false);
    this.settle = moving ? pipeline.settleFrames : this.settle - 1;
    if (moving || this.settle > 0 || this.frames < STABLE_FRAMES) this.draw();
  }

  private resize(renderer: WebGPURenderer): void {
    this.sizeChanged = false;
    const { clientWidth: width, clientHeight: height } = this.options.stage;
    this.size = { width, height };
    if (width === 0 || height === 0) return;
    renderer.setPixelRatio(this.lowest ? 1 : Math.min(2, window.devicePixelRatio));
    renderer.setSize(width, height, false);
    if (this.opened && this.fitted && !this.flight) this.view = this.fitNow();
    this.sinceChosen = CHOOSE_EVERY;
  }

  private hover(world: World): void {
    const at = this.pointer;
    let id = at ? (at.label ?? this.nodeAt(at.x, at.y, false)) : null;
    // Keyboard focus lights a node like the pointer does, unless the pointer is on another.
    id ??= this.focused;
    if (id === this.hovered) return;
    this.hovered = id;
    this.options.stage.classList.toggle("over-node", id !== null && at !== null);
    world.setHovered(id);
    this.sinceChosen = CHOOSE_EVERY;
  }

  private drawLabels(resting: boolean): void {
    const nodes = this.project();
    const byId = new Map(nodes.map((n) => [n.id, n]));
    this.sinceChosen += 1;
    if (resting || this.sinceChosen >= CHOOSE_EVERY) {
      this.sinceChosen = 0;
      this.labels.show(this.chooseLabels(nodes), (id) => this.tags.get(id) ?? this.textOf(id));
    } else {
      for (const id of this.labels.ids()) {
        const n = byId.get(id);
        if (n) this.labels.move(id, n.x, labelY(n));
      }
    }
    const ring = (key: string, cls: string, id: number | null, room: number): Ring[] => {
      const n = id === null ? undefined : byId.get(id);
      return n ? [{ key, cls, x: n.x, y: n.y, size: Math.max(14, 2 * n.r + room) }] : [];
    };
    this.labels.setRings([
      ...ring("selected", "selected", this.selected, 10),
      ...ring("focused", "focused", this.focused, 18),
      ...ring(`found-${String(this.found?.key)}`, "found", this.found?.id ?? null, 14),
      ...[...this.tags].flatMap(([id, t]) => ring(`link-${String(id)}`, t.cls, id, 8)),
    ]);
  }

  private chooseLabels(nodes: readonly Drawn[]): LabelWish[] {
    const layout = this.tree?.layout;
    if (!layout) return [];
    const { eye } = pose(this.view);
    const { width, height } = this.size;
    const middle = this.view.distance;
    const wishes: LabelWish[] = [];
    for (const n of nodes) {
      const node = layout.byId.get(n.id);
      if (!node || n.x < 0 || n.y < 0 || n.x > width || n.y > height) continue;
      const pointed = n.id === this.hovered || n.id === this.selected;
      const always = pointed || this.tags.has(n.id);
      let rank = pointed ? 0 : 1;
      let far = false;
      if (!always) {
        if (this.bright && !this.bright.has(n.id)) continue;
        // Names on the far side would only add noise, but a region's tells where it is.
        far = n.depth > middle + 1;
        if (far && node.depth > 1) continue;
        if (behindCore(eye, node, CORE_SIZE)) continue;
        if (node.depth > 1 && n.r < NAME_FROM_PX) continue;
        // A name that is already up keeps its place against an equal one.
        const held = this.labels.has(n.id) ? 1.3 : 1;
        rank =
          node.depth === 1
            ? (far ? 1000 : 2) - node.weight / 1e6
            : node.depth === 0
              ? 2.5
              : 3 + 100 / (n.r * held);
      }
      const text = this.tags.get(n.id) ?? this.textOf(n.id);
      if (!text) continue;
      wishes.push({ id: n.id, x: n.x, y: labelY(n), ...labelSize(text), rank, always, far });
    }
    return placeLabels(wishes, this.most);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    this.sizes.disconnect();
    document.removeEventListener("visibilitychange", this.draw);
    window.removeEventListener("pagehide", this.leaving);
    markStarting(false);
    this.labels.show([], () => null);
    this.labels.setRings([]);
    this.pipeline?.dispose();
    this.world?.dispose();
    void this.renderer?.dispose();
    this.canvas.remove();
  }
}

/** Names sit just under their node. */
function labelY(n: Drawn): number {
  return n.y + n.r + 14;
}
