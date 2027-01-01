// Runs the globe: opens the graphics card, owns the camera, and draws only while something moves.
import { GPUTimer, WebGPURenderer } from "three/webgpu";
import {
  behindCore,
  between,
  easeInOut,
  fitDistance,
  groupView,
  nodeView,
  ORIGIN,
  panned,
  pixelSize,
  pose,
  projector,
  turned,
  turnPerPixel,
  under,
  zoomed,
  type Size,
  type Spot,
  type View,
} from "./camera";
import { adapterName, isSoftware, markStarting, NO_GPU, softwareAllowed } from "./gpu";
import { Badges, bodyOf } from "./badges";
import type { Detail } from "./details";
import { Glows } from "./glows";
import type { Glow } from "../glow";
import { LabelLayer, labelSize, type LabelText, type Ring } from "./labels";
import { CORE_SIZE, type Layout3d, type Vec3 } from "./layout3d";
import { Marks, type Lane, type MarkColours, type Spark } from "./marks";
import { pick, placeLabels, type Drawn, type LabelWish } from "./picking";
import { buildPipeline, type GlobePipeline } from "./pipeline";
import { Rest } from "./rest";
import { AutoQuality, FrameTimes, LEVELS, type Level, type Quality } from "./quality";
import type { GlobeTheme, NodeState } from "./theme";
import type { Mode } from "./themes";
import { buildPainting } from "./themes/painting";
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
/** A node this large on screen, as a part of its height, may have its name shown. */
const NAME_FROM = 0.019;
/** Zooming heads for a node this near the pointer, in pixels. */
const AIM_PX = 80;
/** Every how many moving frames the graphics card's own time is taken. */
const TIME_EVERY = 3;
const LOST = "The graphics card stopped responding, so the tree went back to 2D.";
const FAILED = "3D mode could not start here, so the tree went back to 2D.";

export interface EngineOptions {
  /** Where the canvas goes. */
  stage: HTMLElement;
  /** Where the labels go. */
  overlay: HTMLElement;
  /** A fresh copy of one of the page's small pictures. */
  iconOf: (name: string) => Node | null;
  onFail: (reason: string) => void;
  onReady: () => void;
  quality: Quality;
  motion: boolean;
  /** A phone: Auto starts low there. */
  compact: boolean;
  /** The level in use, when it changes. */
  onLevel: (level: Level) => void;
}

/** A theme, loaded, in one of its modes and with its colours read from the page. */
export interface Dress {
  theme: GlobeTheme;
  mode: Mode;
  colours: GlobeColours;
  marks: MarkColours;
}

/** What `stats=1` shows and leaves on the window, over the last moving frames. */
export interface GlobeStats {
  quality: Quality;
  level: Level;
  backend: string;
  scale: number;
  frames: number;
  avg: number;
  p95: number;
  /** The graphics card's own time, where the browser tells. */
  gpu: number | null;
  script: number;
  /** Shapes and textures on the card, which a change of theme must not add to. */
  held: { shapes: number; textures: number };
}

declare global {
  interface Window {
    __globeStats?: GlobeStats;
  }
}

export interface GlobeTree {
  layout: Layout3d;
  shown: ReadonlySet<number>;
  look: (id: number) => NodeLook;
  /** What the backdrop follows when that is not the tree itself. */
  scenery: Layout3d | null;
}

/** What lies over the globe's top and bottom, in pixels, and whether the view follows its growth. */
export interface Frame {
  top: number;
  bottom: number;
  follow: boolean;
}

/** How fast the view backs out from a growing globe, per second. */
const FOLLOW_RATE = 2.2;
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
  private readonly marks = new Marks();
  private readonly glows = new Glows();
  private badges: Badges | null = null;
  /** The world's `moves` when the badges were last written. */
  private written = -1;
  private details: (id: number) => Detail | null = () => null;
  private around: Frame = { top: 0, bottom: 0, follow: false };
  /** The next frame is only for the marks: the globe stands still. */
  private marksOnly = false;
  private readonly sizes: ResizeObserver;
  /** Things glide to their places; otherwise they are there at once. */
  private motion: boolean;
  private renderer: WebGPURenderer | null = null;
  private world: World | null = null;
  private pipeline: GlobePipeline | null = null;
  private disposed = false;
  private paused = false;

  private size: Size = { width: 0, height: 0 };
  private sizeChanged = true;
  private view: View = { pivot: ORIGIN, yaw: 0.5, pitch: 0.35, distance: 30, drop: 0 };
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
  /** Where each name is from its node. */
  private readonly nameAt = new Map<
    number,
    { x: number; y: number; width: number; pushed: boolean }
  >();

  private frame = 0;
  private last = 0;
  private frames = 0;
  private readonly rest = new Rest();
  private sinceChosen = CHOOSE_EVERY;

  private quality: Quality;
  private auto: AutoQuality;
  private level: Level | null = null;
  private dress: Dress | null = null;
  private scale = 1;
  private software = false;
  private backend = "";
  private timer: GPUTimer | null = null;
  private timing = false;
  /** The card's last time, until a frame has used it. */
  private cardMs: number | null = null;
  /** The last frame asked for this one, so the time between them is the frame's own. */
  private rolling = false;
  private readonly times = new FrameTimes();
  private readonly cardTimes = new FrameTimes();
  private readonly scriptTimes = new FrameTimes();
  private readonly statsBox: HTMLElement | null = null;

  constructor(private readonly options: EngineOptions) {
    this.quality = options.quality;
    this.motion = options.motion;
    this.auto = new AutoQuality(options.compact ? "low" : "high");
    if (new URLSearchParams(window.location.search).get("stats") === "1") {
      this.statsBox = document.createElement("div");
      this.statsBox.className = "globe-stats";
      options.overlay.append(this.statsBox);
    }
    this.labels = new LabelLayer(options.overlay, options.iconOf);
    options.stage.append(this.canvas, this.marks.canvas);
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
    this.software = isSoftware(adapter);
    if (this.software && !softwareAllowed()) {
      this.fail(NO_GPU);
      return;
    }
    renderer.frameAutoUpdate = false;
    this.backend = handle.isWebGPUBackend ? "WebGPU" : "WebGL 2";
    this.timer = new GPUTimer(renderer);
    this.start();
  }

  /** Once both the graphics card and the theme are there. */
  private start(): void {
    if (!this.renderer || !this.dress || this.disposed) return;
    const first = this.world === null;
    try {
      this.badges ??= new Badges();
      this.badges.dress(this.dress.marks, this.dress.mode, this.dress.theme.shell);
      this.level = null;
      this.applyQuality();
    } catch (e) {
      console.error("3D globe:", e);
      this.fail(FAILED);
      return;
    }
    if (first) this.options.onReady();
    this.draw();
  }

  /** Puts a theme on, and frees everything of the one before. */
  setTheme(dress: Dress): void {
    this.dress = dress;
    this.marks.dress(dress.marks, dress.mode);
    this.start();
  }

  // ---- quality ----

  setQuality(quality: Quality): void {
    if (quality === this.quality) return;
    this.quality = quality;
    this.auto = new AutoQuality(this.options.compact ? "low" : "high");
    if (!this.renderer || !this.dress) return;
    try {
      this.applyQuality();
    } catch (e) {
      console.error("3D globe:", e);
      this.fail(FAILED);
    }
    this.draw();
  }

  setMotion(motion: boolean): void {
    this.motion = motion;
    this.draw();
  }

  /** Auto on a software renderer, which only tests use, is the least there is. */
  private get plain(): boolean {
    return this.software && this.quality === "auto";
  }

  private applyQuality(): void {
    const { rung } = this.auto;
    const level = this.plain ? "low" : this.quality === "auto" ? rung.level : this.quality;
    this.scale = this.plain ? 1 : this.quality === "auto" ? rung.scale : LEVELS[level].scale;
    if (level !== this.level) this.build(level);
    else this.pipeline?.setScale(this.scale);
    for (const t of [this.times, this.cardTimes, this.scriptTimes]) t.clear();
    this.cardMs = null;
    this.rolling = false;
    this.sizeChanged = true;
    this.rest.again(this.pipeline?.settleFrames ?? 0);
  }

  /** Makes the scene and its effects anew for a level or theme; the camera and everything shown stay. */
  private build(level: Level): void {
    const { renderer, dress } = this;
    if (!renderer || !dress) return;
    const before = this.world !== null;
    this.pipeline?.dispose();
    this.world?.dispose();
    const { theme, mode, colours } = dress;
    // Small lights in clusters are only cheap on WebGPU.
    const clustered = this.backend === "WebGPU" ? LEVELS[level].clustered : 0;
    const spec = { ...LEVELS[level], clustered };
    const world = new World(renderer, theme, mode, spec, colours);
    this.world = world;
    const own = { level, calm: () => !this.motion, wake: this.draw };
    this.pipeline =
      buildPainting(renderer, world, colours, this.scale, own) ??
      buildPipeline(renderer, world, spec, this.scale, this.plain);
    this.level = level;
    this.written = -1;
    if (this.tree) {
      const { layout, shown, look, scenery } = this.tree;
      world.setTree(layout, shown, look, scenery);
    }
    world.setLinks(this.links);
    world.setBright(this.bright);
    world.setSelected(this.selected);
    world.setHovered(this.hovered);
    // The opening already played: a new level shows everything in its place at once.
    if (before) world.step(Infinity);
    this.options.onLevel(level);
  }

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
    this.world?.setTree(tree.layout, tree.shown, tree.look, tree.scenery);
    this.changed();
  }

  /** What is drawn round each node. */
  setDetails(of: (id: number) => Detail | null): void {
    this.details = of;
    this.written = -1;
    this.changed();
  }

  /** A replay's latest changes, which light up with the branch down to them and fade. */
  setGlows(glows: readonly Glow[]): void {
    this.glows.set(glows, performance.now());
    this.changed();
  }

  setFrame(around: Frame): void {
    this.around = around;
    this.draw();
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

  /** Where the whole globe fills what is free of the picture. */
  private fitNow(): View {
    const { top, bottom } = this.around;
    const distance = this.fitAway();
    const drop = ((bottom - top) / 2) * pixelSize(this.size) * distance;
    return { ...this.view, pivot: ORIGIN, distance, drop };
  }

  private fitAway(): number {
    const { top, bottom } = this.around;
    const { height } = this.size;
    return fitDistance(this.radius(), this.size, Math.max(height * 0.4, height - top - bottom));
  }

  /** Keeps a globe that grows or shrinks in the picture, until the user takes over the view. */
  private followGrowth(dt: number): boolean {
    if (!this.around.follow || !this.fitted || !this.opened) return false;
    const to = this.fitNow();
    if (Math.abs(to.distance - this.view.distance) < 0.005 * to.distance) return false;
    this.view = between(this.view, to, this.motion ? 1 - Math.exp(-dt * FOLLOW_RATE) : 1);
    return true;
  }

  private viewOf(id: number, reach: number, lift: number): View {
    const p = this.tree?.layout.byId.get(id);
    return p ? nodeView(this.view, p, reach, lift) : this.view;
  }

  /** Where to go once the opening has its starting point. */
  private next: (() => View) | null = null;

  private fly(to: () => View, ms = FLY_MS): void {
    if (!this.opened) {
      this.next = to;
      return;
    }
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
      const { yaw, pitch } = nodeView(this.view, biggest, 0, 0);
      this.view = { ...this.view, yaw: yaw - 0.5, pitch: pitch * 0.6 + 0.12 };
    }
    const end = this.fitNow();
    this.opened = true;
    this.view = { ...end, yaw: end.yaw - 0.9, distance: end.distance * 1.5 };
    this.fly(() => ({ ...this.fitNow(), yaw: end.yaw, pitch: end.pitch }), OPENING_MS);
    this.fitted = true;
    // Asked for before there was a globe: it closes in on that instead.
    if (this.next) this.fly(this.next, OPENING_MS);
    this.next = null;
  }

  /** Glides to a node, `lift` above the middle (a part of the height). */
  flyTo(id: number, lift: number): void {
    // A big branch is seen from further back, with what hangs off it.
    const weight = this.tree?.layout.byId.get(id)?.weight ?? 1;
    const reach = (this.size.width < this.size.height ? 15 : 10) + 1.66 * Math.log2(weight);
    this.fly(() => this.viewOf(id, reach, lift));
  }

  /** Shows several nodes at once in the top `room` of the picture. */
  frameNodes(ids: readonly number[], room: number): void {
    const points = ids.flatMap((id) => this.tree?.layout.byId.get(id) ?? []);
    if (points.length > 0) this.fly(() => groupView(points, this.view, this.size, room));
  }

  /** Closer or further: toward what is at `at`, or the middle. */
  zoom(factor: number, glide: boolean, at: { x: number; y: number } | null = null): void {
    const most = this.fitAway() * 1.6;
    // Quick presses of a zoom button add up: start from where the last one is heading.
    const from = glide && this.flight ? this.flight.to() : this.view;
    const to = zoomed(from, factor, most, at && factor > 1 ? this.aim(at) : undefined);
    if (glide) this.fly(() => to, 250);
    else {
      this.flight = null;
      this.fitted = false;
      this.view = to;
      this.draw();
    }
  }

  /** What zooming in at a place heads for: the node there or close by, else the globe. */
  private aim(at: { x: number; y: number }): Vec3 {
    let best: { depth: number; miss: number } | null = null;
    for (const n of this.project()) {
      // A node behind others counts a little further off.
      const miss = Math.max(0, Math.hypot(n.x - at.x, n.y - at.y) - n.r) + n.depth;
      if (miss < (best?.miss ?? AIM_PX + this.view.distance)) best = { depth: n.depth, miss };
    }
    return under(this.view, this.size, at.x, at.y, best?.depth ?? null, this.radius() * 0.8);
  }

  pan(dx: number, dy: number): void {
    this.view = panned(this.view, dx, dy, this.size, this.radius() * 1.2);
    this.draw();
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
    if (performance.now() - this.spin.at > 60 || !this.motion)
      this.spin = { yaw: 0, pitch: 0, at: 0 };
    const limit = (v: number): number => Math.max(-4, Math.min(4, v * 0.6));
    this.spin = { yaw: limit(this.spin.yaw), pitch: limit(this.spin.pitch), at: 0 };
    this.draw();
  }

  private moveCamera(now: number, dt: number): boolean {
    if (this.flight) {
      const f = this.flight;
      f.start ??= now;
      const t = !this.motion ? 1 : Math.min(1, (now - f.start) / f.ms);
      this.view = between(f.from, f.to(), easeInOut(t));
      if (t >= 1) this.flight = null;
      return true;
    }
    if (this.followGrowth(dt)) return true;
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
    this.marksOnly = false;
    this.ask();
  };

  private ask(): void {
    if (this.frame || this.disposed || this.paused || !this.pipeline || document.hidden) return;
    this.frame = requestAnimationFrame(this.tick);
  }

  private readonly tick = (now: number): void => {
    this.frame = 0;
    if (this.disposed || this.paused) return;
    try {
      if (this.marksOnly) this.drawGlows(this.project(), performance.now());
      else this.drawFrame(now);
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
    const gap = now - this.last;
    const dt = gap > 100 ? 1 / 60 : gap / 1000;
    this.last = now;
    const turning = this.moveCamera(now, dt);
    this.hover(world);
    const stepped = world.step(this.motion ? dt : Infinity);
    // The view is a new object whenever it changed, however it did.
    const seen = [this.view, this.size];
    const moving = this.rest.frame(stepped || turning, seen, pipeline.settleFrames);
    if (this.motion && moving) world.pass(dt);

    if (this.rolling && this.judge(gap)) {
      this.drawFrame(now);
      return;
    }

    const began = performance.now();
    const timed = !this.timing && moving && this.frames % TIME_EVERY === 0;
    if (timed) this.timer?.begin();
    renderer.updateFrame();
    const shrunk = LEVELS[this.level ?? "low"].temporal ? this.scale : 1;
    world.look(this.view, this.size, this.tree?.layout.radius ?? 10, shrunk);
    pipeline.render();
    this.drawBadges(renderer, world);
    if (timed) this.takeTime();
    (renderer as unknown as SelfDriving)._animation.stop();
    this.drawLabels(!moving);
    this.scriptTimes.push(performance.now() - began);

    this.frames += 1;
    if (this.frames === STABLE_FRAMES) markStarting(false);
    const going = pipeline.busy?.() ?? false;
    const again = going || this.rest.wanted || this.frames < STABLE_FRAMES;
    this.rolling = again;
    if (again) this.draw();
    else if (this.stirring(performance.now())) this.askMarks();
    if (this.statsBox && (!again || this.frames % 15 === 0)) this.showStats(this.statsBox);
  }

  /** Notes how long a frame took, and lets Auto act on it. True when the quality changed. */
  private judge(gap: number): boolean {
    this.times.push(gap);
    const card = this.cardMs;
    this.cardMs = null;
    if (this.quality !== "auto" || this.plain) return false;
    if (!this.auto.push(Math.min(gap, 250), card)) return false;
    this.applyQuality();
    return true;
  }

  private takeTime(): void {
    this.timing = true;
    void this.timer?.end().then((r) => {
      // No answer at all: this browser does not tell, so stop asking.
      if (!r) {
        this.timer = null;
        return;
      }
      this.timing = false;
      this.cardMs = r.delta;
      this.cardTimes.push(r.delta);
    });
  }

  private showStats(box: HTMLElement): void {
    const { frames, avg, p95 } = this.times.summary();
    const card = this.cardTimes.summary();
    const round = (v: number): number => Math.round(v * 100) / 100;
    const s: GlobeStats = {
      quality: this.quality,
      level: this.level ?? "low",
      backend: this.backend,
      scale: this.scale,
      frames,
      avg: round(avg),
      p95: round(p95),
      gpu: card.frames > 0 ? round(card.avg) : null,
      script: round(this.scriptTimes.summary().avg),
      held: {
        shapes: this.renderer?.info.memory.geometries ?? 0,
        textures: this.renderer?.info.memory.textures ?? 0,
      },
    };
    window.__globeStats = s;
    const level = s.quality === s.level ? s.level : `${s.quality} (${s.level})`;
    box.textContent =
      `${level} · ${s.backend} · scale ${s.scale.toFixed(2)}\n` +
      `frame ${s.avg.toFixed(1)} ms, p95 ${s.p95.toFixed(1)} (${String(s.frames)} frames)\n` +
      `card ${s.gpu === null ? "not told" : `${s.gpu.toFixed(1)} ms`} · script ${s.script.toFixed(1)} ms`;
  }

  private resize(renderer: WebGPURenderer): void {
    this.sizeChanged = false;
    const { clientWidth: width, clientHeight: height } = this.options.stage;
    this.size = { width, height };
    if (width === 0 || height === 0) return;
    this.marks.resize(width, height);
    const { pixelRatio, temporal } = LEVELS[this.level ?? "low"];
    const ratio = this.plain ? 1 : Math.min(pixelRatio, window.devicePixelRatio);
    renderer.setPixelRatio(ratio * (temporal ? 1 : this.scale));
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
    const named = id !== null && at !== null ? this.textOf(id)?.tip : undefined;
    this.options.stage.title = named ?? "";
    this.sinceChosen = CHOOSE_EVERY;
  }

  /** Marks still change while the globe stands still. */
  private stirring(now: number): boolean {
    return this.motion && this.glows.fading(now);
  }

  private askMarks(): void {
    if (this.frame) return;
    this.marksOnly = true;
    this.ask();
  }

  /** The marks that stay round nodes; written anew only when one of those changed. */
  private drawBadges(renderer: WebGPURenderer, world: World): void {
    const { badges, view } = this;
    if (!badges) return;
    if (this.written !== world.moves) {
      this.written = world.moves;
      const arrows = this.links.flatMap((l) => {
        if (!l.strong || l.kind !== "blocks") return [];
        const [a, b] = [world.body(l.from), world.body(l.to)];
        return a && b ? [[a, b] as const] : [];
      });
      badges.write(world.drawn(), world.theme, this.details, arrows);
    }
    const { eye, back } = pose(view);
    const middle = eye.x * back.x + eye.y * back.y + eye.z * back.z;
    badges.draw(renderer, world.steadyCamera, this.size, middle);
  }

  /** What a replay lit up, while it is. */
  private drawGlows(nodes: readonly Drawn[], now: number): void {
    const { world } = this;
    const glowing = this.glows.at(now, this.motion);
    if (!world || glowing.length === 0) {
      this.marks.draw({ lanes: [], sparks: [] });
      return;
    }
    const at = projector(this.view, this.size);
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const core = CORE_SIZE * world.theme.shell;
    const { eye } = pose(this.view);
    const body = (b: NodeState, r: number): number => {
      const [size, most] = bodyOf(world.theme, b);
      return Math.min((size * r) / (b.size || 1), most * this.size.height);
    };

    // Where several changes meet, the brightest has the place: together they would only turn white.
    const sparks = new Map<number, Spark>();
    const lanes = new Map<number, Lane>();
    for (const lit of glowing) {
      const colour = this.dress?.marks.glows[lit.change] ?? "";
      let below: NodeState | null = null;
      for (const b of world.way(lit.id)) {
        const n = byId.get(b.node.id);
        if (!below && n) {
          const light = behindCore(eye, b, core) ? 0.4 : 1;
          sparks.set(lit.id, { at: n, lit, body: body(b, n.r), light });
        }
        if (below && (lanes.get(below.node.id)?.light ?? 0) <= lit.light) {
          const ends = segment(at, b, below, b.node.depth === 0 ? b.size * world.theme.shell : 0);
          const { light, newest: steady } = lit;
          if (ends) lanes.set(below.node.id, { ...ends, colour, light, steady });
        }
        below = b;
      }
    }

    this.marks.draw({ lanes: [...lanes.values()], sparks: [...sparks.values()] });
    if (!this.frame && this.stirring(now)) this.askMarks();
  }

  private drawLabels(resting: boolean): void {
    const nodes = this.project();
    this.drawGlows(nodes, performance.now());
    const byId = new Map(nodes.map((n) => [n.id, n]));
    this.sinceChosen += 1;
    if (resting || this.sinceChosen >= CHOOSE_EVERY) {
      this.sinceChosen = 0;
      this.labels.show(this.chooseLabels(nodes), (id) => this.tags.get(id) ?? this.textOf(id));
    } else {
      for (const id of this.labels.ids()) {
        const n = byId.get(id);
        const from = this.nameAt.get(id);
        if (n && from)
          this.labels.move(
            id,
            keepIn(n.x + from.x, n.x, from.width, this.size.width),
            n.y + from.y,
          );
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
    const { back } = pose(this.view);
    const middle = eye.x * back.x + eye.y * back.y + eye.z * back.z;
    const core = nodes.find((n) => layout.byId.get(n.id)?.depth === 0);
    const closest = height * NAME_FROM;
    // From outside the regions are enough; going in brings out the rest.
    const near = Math.min(1, Math.max(0, 1.6 - middle / (2.8 * layout.radius)));
    // The regions' names are the map's headings, so there is room for them in any case.
    const regions = layout.nodes.filter((n) => n.depth === 1).length;
    const most = Math.max(
      Math.round(this.most * (0.4 + 0.6 * near)),
      Math.min(this.most, regions + 1),
    );
    const shell = this.world?.theme.shell ?? 1;
    const wishes: LabelWish[] = [];
    for (const n of nodes) {
      const node = layout.byId.get(n.id);
      if (!node || n.x < 0 || n.y < 0 || n.x > width || n.y > height) continue;
      const pointed = n.id === this.hovered || n.id === this.selected;
      const always = pointed || this.tags.has(n.id);
      let rank = pointed ? 0 : 1;
      let far = false;
      const changed = this.glows.named.includes(n.id);
      if (!always && !changed) {
        if (this.bright && !this.bright.has(n.id)) continue;
        // Names on the far side would only add noise, but a region's tells where it is.
        far = n.depth > middle + 1;
        if (far && node.depth > 1) continue;
        if (node.depth > 0 && behindCore(eye, node, CORE_SIZE * shell)) continue;
        if (node.depth > 1 && n.r < closest) continue;
        // A name that is already up keeps its place against an equal one.
        const held = this.labels.has(n.id) ? 1.3 : 1;
        rank =
          node.depth === 1
            ? (far ? 1000 : 2) - node.weight / 1e6
            : node.depth === 0
              ? 1.5
              : 3 + 100 / (n.r * held);
      }
      const text = this.tags.get(n.id) ?? this.textOf(n.id);
      if (!text) continue;
      const size = labelSize(text);
      const all = nameSpots(n, size, node.depth === 1 && core ? core : null);
      // The place it has now comes first, so names do not hop about while the globe turns.
      const now = this.labels.has(n.id) ? this.nameAt.get(n.id) : undefined;
      if (now && !now.pushed) all.unshift({ x: n.x + now.x, y: n.y + now.y });
      // Places with room for all of it first; then those where it has to be pushed in from the edge.
      const inside = all.map((p) => ({ ...p, x: keepIn(p.x, n.x, size.width, width) }));
      const fits = (_: unknown, i: number): boolean => inside[i]?.x === all[i]?.x;
      const [first, ...rest] = [...inside.filter(fits), ...inside.filter((p, i) => !fits(p, i))];
      if (first) wishes.push({ id: n.id, ...first, spots: rest, ...size, rank, always, far });
    }
    const disc = core && 2 * core.r * shell;
    const placed = placeLabels(wishes, most, disc ? { ...core, width: disc, height: disc } : null);
    const nodeAt = new Map(nodes.map((n) => [n.id, n]));
    this.nameAt.clear();
    for (const w of placed) {
      const n = nodeAt.get(w.id);
      const room = w.width / 2 + EDGE_PX;
      const pushed = w.x <= room || w.x >= width - room;
      if (n) this.nameAt.set(w.id, { x: w.x - n.x, y: w.y - n.y, width: w.width, pushed });
    }
    return placed;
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
    this.statsBox?.remove();
    delete window.__globeStats;
    this.marks.canvas.remove();
    this.badges?.dispose();
    this.pipeline?.dispose();
    this.world?.dispose();
    void this.renderer?.dispose();
    this.canvas.remove();
  }
}

/** Names keep this far from the picture's sides. */
const EDGE_PX = 4;

/** A name's middle moved in from the side of the picture, as long as it still touches its node. */
function keepIn(x: number, node: number, width: number, picture: number): number {
  const room = width / 2 + EDGE_PX;
  if (x >= room && x <= picture - room) return x;
  const moved = Math.max(room, Math.min(picture - room, x));
  return Math.max(Math.min(x, node - width / 2), Math.min(Math.max(x, node + width / 2), moved));
}

/** Nearer than this to the camera nothing is drawn. */
const NEAR = 0.3;

/** A straight line on the picture, from `skip` past `a` to `b`, without what is behind the camera. */
function segment(
  at: (p: Vec3) => Spot,
  a: Vec3,
  b: Vec3,
  skip: number,
): { from: Spot; to: Spot } | null {
  const long = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) || 1;
  const along = (t: number): Spot =>
    at({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t });
  const start = Math.min(1, skip / long);
  const [from, to] = [along(start), along(1)];
  if (from.depth <= NEAR && to.depth <= NEAR) return null;
  const cut = start + ((NEAR - from.depth) / (to.depth - from.depth)) * (1 - start) || 0;
  const edge = cut + (from.depth < to.depth ? 0.001 : -0.001);
  return {
    from: from.depth <= NEAR ? along(edge) : from,
    to: to.depth <= NEAR ? along(edge) : to,
  };
}

/**
 * Where a node's name may go, best first: under it, over it, and for a region also beside it or
 * further out from the core, since the regions' nodes stand close round that.
 */
function nameSpots(
  n: Drawn,
  { width }: { width: number; height: number },
  core: Drawn | null,
): { x: number; y: number }[] {
  const down = n.r + 14;
  const aside = n.r + 10 + width / 2;
  const spots = [
    { x: n.x, y: n.y + down },
    { x: n.x, y: n.y - down },
  ];
  if (!core) return spots;
  const side = n.x < core.x ? -1 : 1;
  const up = n.y < core.y ? -1 : 1;
  spots.push({ x: n.x + side * aside, y: n.y }, { x: n.x - side * aside, y: n.y });
  for (const far of [28, 52, 76])
    spots.push(
      { x: n.x + side * (aside + far * 0.5), y: n.y + up * far },
      { x: n.x, y: n.y + up * (down + far) },
    );
  return spots;
}
