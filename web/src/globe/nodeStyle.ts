// How a node looks. A style gets the per-node values and returns a shape and a material, so a
// new look (the full materials, or clouds that gather when hovered) replaces only this file.
import {
  Color,
  IcosahedronGeometry,
  MeshStandardNodeMaterial,
  type BufferGeometry,
  type Material,
} from "three/webgpu";
import { attribute, mix, uniform } from "three/tsl";

/**
 * Per-instance attributes every style can read:
 * - `tint` (vec3): the node's colour.
 * - `state` (vec4): x glow; y hover, eased 0 to 1; z dimmed, eased 0 to 1; w selected, eased.
 */
export interface NodeStyle {
  geometry: BufferGeometry;
  material: Material;
  /** How much larger a node gets when it is fully hovered. */
  hoverGrow: number;
}

/** Plain: one glossy ball per node. */
export function plainStyle(background: string): NodeStyle {
  const geometry = new IcosahedronGeometry(1, 3);
  geometry.deleteAttribute("uv");
  const material = new MeshStandardNodeMaterial({ metalness: 0.2, roughness: 0.35 });
  const tint = attribute<"vec3">("tint", "vec3");
  const state = attribute<"vec4">("state", "vec4");
  const colour = mix(tint, uniform(new Color(background)), state.z.mul(0.85));
  material.colorNode = colour;
  material.emissiveNode = colour.mul(state.x.add(state.y.mul(0.9)).add(state.w.mul(0.6)));
  return { geometry, material, hoverGrow: 0.3 };
}
