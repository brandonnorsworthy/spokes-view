// What a 3D theme is. The globe itself (where things are, how they move, the camera, names and
// clicks) is the same in all of them; a theme says what everything looks like.
import type {
  BufferGeometry,
  Color,
  Material,
  Node,
  Object3D,
  PerspectiveCamera,
  Scene,
  TextureNode,
  ToneMapping,
  UniformNode,
  WebGPURenderer,
} from "three/webgpu";
import type { Pose, View } from "./camera";
import type { Layout3d, Node3d } from "./layout3d";
import type { Level, LevelSpec } from "./quality";
import type { Mode } from "./themes";
import type { GlobeColours } from "./world";

/** What kind of body a node gets. */
export type Form = "star" | "sphere" | "gem" | "area";

/** A node as it is at this moment; every number eases toward its target. */
export interface NodeState {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly node: Node3d;
  /** Index of its parent among the nodes; its own for the core, which comes first. */
  readonly parent: number;
  readonly size: number;
  /** Its size without the limit for nodes close to the camera. */
  readonly full: number;
  readonly colour: Color;
  readonly form: Form;
  /** Its own light, 0 upward: status and priority. */
  readonly glow: number;
  /** 0 to 1: pointed at, faded back by a filter, selected. */
  readonly hover: number;
  readonly dim: number;
  readonly selected: number;
  /** 0 to 1: on the way from the core to the selected node. */
  readonly path: number;
  /** Whether it is on the globe; otherwise it is on its way into the node it is folded into. */
  readonly shown: boolean;
  /** Part of it that is done, or null for one without a ring. */
  readonly progress: number | null;
}

export interface Part {
  geometry: BufferGeometry;
  material: Material;
}

/**
 * The nodes' shapes, drawn as instances. Per-instance attributes their materials can read:
 * - `tint` (vec3): the node's colour.
 * - `state` (vec4): x glow; y hover; z dimmed; w selected.
 * - `form` (float): 0 a single to-do, 1 a parent, 2 an area.
 *
 * Each part has a material of its own: three ties a material to one set of instances.
 */
export interface NodeParts {
  /** Every node without a part of its own. Without it, nodes are only in the theme's layer. */
  ball?: Part;
  /** The same with more detail, for the few near the camera. */
  fine?: Part;
  /** Epics. */
  gem?: Part;
  /** How much larger a node gets when it is fully hovered. */
  hoverGrow: number;
}

/** What the see-through things can read. */
export interface AirInputs {
  /** The solid things: their colour and depth. */
  colour: TextureNode;
  depth: TextureNode;
  /** World size of a page pixel at distance 1, and how many drawn pixels that is. */
  pixel: UniformNode<"float", number>;
  /** Distances from the camera where things start and finish fading away. */
  fadeFrom: UniformNode<"float", number>;
  fadeTo: UniformNode<"float", number>;
  /** Seconds of movement so far: it stands still when the globe does. */
  time: UniformNode<"float", number>;
  /** Radius of the core as drawn. */
  shell: UniformNode<"float", number>;
  /** The core's brightness: lower close up, where it lies behind the node in view. */
  light: UniformNode<"float", number>;
}

/** A place on a line, for its theme to shade. */
export interface LinePlace {
  /** Pixels from the middle of the line. */
  across: Node<"float">;
  /** 0 at the parent, 1 at the child. */
  along: Node<"float">;
  /** Length of the whole line, and distance from the parent, in the globe's units. */
  length: Node<"float">;
  away: Node<"float">;
  /** Distance from the camera. */
  depth: Node<"float">;
  /** A number of its own, 0 to 1. */
  own: Node<"float">;
  time: Node<"float">;
}

/** Thin things: lines and progress rings. */
export interface LineStyle {
  /** Light added onto the picture, or paint laid over it (for a light background). */
  blend: "add" | "over";
  /** How strong a line is at a place. `link`: between two linked nodes, equal at both ends. */
  strength: (at: LinePlace, link: boolean) => Node<"float">;
  /** A line's colour, from its node's. */
  colour: (c: Color) => Color;
  /** A parent's ring: how strong the done part and the rest are, and its radius next to the node. */
  ring: { done: number; rest: number; radius: number };
  /** The same round the core; null for none. */
  coreRing: { done: number; rest: number; radius: number } | null;
}

/** Light, shadows and backdrop. It adds what it needs to the scene, which is cleared for it. */
export interface ThemeStage {
  /** Called when the tree changed. */
  arrange: (layout: Layout3d, tint: (id: number) => Color) => void;
  /** Called when the camera moved. */
  follow: (pose: Pose, camera: PerspectiveCamera, radius: number) => void;
  /** Things drawn over the solid ones, unlit, once those have been drawn. The core is placed
   *  and sized by the globe; the rest stays where it is. */
  air: (inputs: AirInputs) => { core?: Object3D; others: Object3D[] };
  dispose: () => void;
}

/** A theme's own picture, such as clouds, drawn small and laid over the solid things. */
export interface ThemeLayer {
  scene: Scene;
  /** Its resolution next to the scene's. */
  part: number;
  /** Called on every frame in which a node moved or changed. */
  update: (nodes: readonly NodeState[]) => void;
  compose: (picture: Node<"vec3">, layer: TextureNode) => Node<"vec3">;
}

/** How the finished picture is developed. */
export interface PostSettings {
  tone: ToneMapping;
  exposure: number;
  bloom: { strength: number; radius: number; threshold: number } | null;
  /** Noise in steps of 1/255, against banding. */
  grain: number;
}

export interface ThemeContext {
  renderer: WebGPURenderer;
  scene: Scene;
  spec: LevelSpec;
  mode: Mode;
  background: string;
  core: string;
}

/** A dependency that is lit up, between two nodes by their index. */
export interface LinkState {
  readonly from: number;
  readonly to: number;
  readonly colour: Color;
  /** 0 upward; 3 for the selected node's own. */
  readonly lit: number;
}

export interface PaintContext {
  renderer: WebGPURenderer;
  level: Level;
  mode: Mode;
  colours: GlobeColours;
  /** Whether nothing may move by itself. */
  calm: () => boolean;
  /** Asks for a frame when something became ready between frames. */
  wake: () => void;
}

/** Everything there is to draw in one frame. */
export interface PaintFrame {
  camera: PerspectiveCamera;
  view: View;
  /** Distance of the furthest node on the globe from the core. */
  radius: number;
  /** Drawn size in device pixels. */
  width: number;
  height: number;
  /** Parents first; the core is the first one. */
  nodes: readonly NodeState[];
  links: readonly LinkState[];
  /** Whether nodes or links, or the camera, are not what they were a frame ago. */
  changed: boolean;
  moved: boolean;
  /** Seconds since the last frame. */
  step: number;
}

/** A theme's own way to the whole picture. */
export interface Painter {
  /** Draws the finished picture, in the screen's own colours. */
  draw: (frame: PaintFrame) => void;
  /** Auto asks for less (below 1) when the card cannot keep up with the level. */
  setEffort: (effort: number) => void;
  /** Frames to keep drawing after everything has stopped. */
  settleFrames: number;
  /** Whether something of its own is still moving. It must come to an end by itself. */
  busy?: () => boolean;
  dispose: () => void;
}

export interface GlobeTheme {
  /**
   * Draws the whole picture in place of everything below `post`, which then goes unused. The globe
   * still decides where things are and what state they are in (`painted` makes such a theme).
   */
  paint?: (context: PaintContext) => Painter;
  /** Changes to the globe's palette (globe.css), names' colours included, for each mode. */
  css?: Partial<Record<Mode, Record<`--${string}`, string>>>;
  /** Radius of the core as drawn, next to its size in the layout. */
  shell: number;
  /**
   * Radius of everything the theme draws at a node, its progress ring included, and the largest part
   * of the picture's height that may be. The thin marks round it (priority, a replay's changes)
   * start there. Without it, a node is as large as its layout says and a ring half as large again.
   */
  outline?: (n: NodeState) => readonly [size: number, most: number];
  post: (mode: Mode) => PostSettings;
  nodes: (detail: number, mode: Mode) => NodeParts;
  lines: (mode: Mode) => LineStyle;
  stage: (context: ThemeContext) => ThemeStage;
  layer?: (inputs: AirInputs, context: ThemeContext) => ThemeLayer;
}
