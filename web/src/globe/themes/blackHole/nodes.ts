// How the nodes look. Colour is light here, never paint: every surface is nearly black, and what
// shines is inside it.
import {
  BufferGeometry,
  Float32BufferAttribute,
  IcosahedronGeometry,
  MeshStandardNodeMaterial,
  Vector3,
  type Material,
  type Node,
} from "three/webgpu";
import {
  attribute,
  atan,
  cameraViewMatrix,
  exp,
  float,
  fract,
  fwidth,
  mix,
  normalView,
  positionGeometry,
  positionView,
  positionViewDirection,
  positionWorld,
  screenSize,
  smoothstep,
  varying,
  vec3,
  vec4,
} from "three/tsl";
import { FOV } from "../../camera";
import type { NodeParts } from "../../theme";

const FINE = 14;

const tint = (): Node<"vec3"> => attribute<"vec3">("tint", "vec3");
const state = (): Node<"vec4"> => attribute<"vec4">("state", "vec4");

/** How strongly a node shines: its status and priority, and whether it is pointed at. */
const power = (): Node<"float"> => {
  const s = state();
  return s.x.add(s.y.mul(0.9)).add(s.w.mul(0.7)).mul(s.z.mul(0.93).oneMinus());
};

/** The colour of a faint glow: deeper than the node's own, which would look pale. */
const deep = (): Node<"vec3"> => tint().mul(tint()).mul(1.15);

/** How many pixels across something `size` in radius is, at the drawn point's distance. */
const pixels = (size: number): Node<"float"> =>
  screenSize.y
    .mul(size / Math.tan((FOV * Math.PI) / 360) / 2)
    .div(positionView.z.negate().max(0.1));

/** A line about `width` wide where `value` is 0, never thinner than the screen can show. */
const hairline = (value: Node<"float">, width: number): Node<"float"> => {
  const soft = fwidth(value).mul(1.2);
  const wide = soft.max(width);
  return smoothstep(wide, wide.mul(0.35), value.abs()).mul(float(width).div(wide).max(0.02));
};

function ballMaterial(): Material {
  const material = new MeshStandardNodeMaterial();
  const form = varying(attribute<"float">("form", "float"));
  const parent = form.clamp(0, 1);
  const area = form.sub(1).clamp(0, 1);
  const facing = normalView.dot(positionViewDirection).clamp(0, 1);
  const on = power();

  // A to-do: a star in dark glass. The nearer the middle a ray passes, the brighter.
  const miss = facing.mul(facing).oneMinus();
  // Close up the star is a tight point; from afar it has to fill a pixel.
  const across = pixels(0.1);
  const sharp = across.mul(across).mul(0.2).clamp(7, 190);
  const large = smoothstep(7, 26, across);
  const star = mix(mix(deep(), tint(), 0.45), mix(tint(), vec3(1), 0.4), large)
    .mul(exp(miss.mul(sharp.negate())))
    .mul(on.mul(6).add(1.5).mul(large.mul(0.6).add(1)));
  const haze = deep()
    .mul(
      exp(miss.mul(-7))
        .mul(0.9)
        .add(exp(miss.mul(-2.5)).mul(0.14)),
    )
    .mul(on.mul(0.9).add(0.2));
  const rim = deep().mul(facing.oneMinus().pow(4)).mul(on.mul(0.7).add(0.4)).mul(large);

  // A parent: turned dark metal in two halves, light in the gap between them.
  const p = positionGeometry;
  const gap = hairline(p.y, 0.04);
  const upper = hairline(p.y.sub(0.66), 0.018);
  const lower = hairline(p.y.add(0.66), 0.018);
  const turn = atan(p.z, p.x).div(2 * Math.PI);
  const panel = fract(turn.mul(8)).sub(0.5);
  const groove = hairline(panel, 0.018).mul(smoothstep(0.66, 0.64, p.y.abs()));
  const seams = mix(tint(), deep(), 0.4)
    .mul(gap.mul(on.mul(4.2).add(1.5)))
    .add(deep().mul(upper.add(lower)).mul(on.mul(1.6).add(0.5)));
  // From afar a dark ball would vanish, so a light in its middle takes over from the seams.
  const beacon = mix(deep(), tint(), 0.5)
    .mul(exp(miss.mul(-9)))
    .mul(smoothstep(13, 5, pixels(0.22)))
    .mul(on.mul(3).add(1.5));
  const spill = deep()
    .mul(exp(p.y.abs().mul(-9)))
    .mul(on.mul(0.35).add(0.05));

  // An area is a small sun of its colour where the others are dark: light without a surface.
  const lantern = mix(deep(), tint(), 0.3)
    .mul(
      exp(miss.mul(-1.9))
        .mul(0.95)
        .add(exp(miss.mul(-9)).mul(0.7)),
    )
    .mul(on.mul(0.6).add(0.5))
    .mul(area);

  const brushed = p.y
    .mul(173)
    .add(p.y.mul(61).sin().mul(3))
    .add(p.x.mul(3).sin())
    .sin()
    .mul(p.y.mul(97).add(p.z.mul(2)).sin());
  const metal = mix(vec3(0.11, 0.12, 0.15), tint().mul(0.2), 0.4).mul(groove.mul(0.85).oneMinus());
  material.colorNode = metal.mul(parent).mul(area.mul(0.85).oneMinus());
  material.metalnessNode = parent;
  material.roughnessNode = mix(float(0.05), brushed.mul(0.13).add(0.24), parent).max(area.mul(0.7));
  material.emissiveNode = mix(
    star.add(haze).add(rim),
    seams.add(spill).add(beacon).mul(area.mul(0.8).oneMinus()).add(lantern),
    parent,
  );
  // The halves are rounded off where they meet, and the turning marks catch the light.
  const outward = cameraViewMatrix.mul(vec4(positionWorld.normalize(), 0)).xyz;
  const bevel = p.y
    .sign()
    .negate()
    .mul(smoothstep(0.11, 0.04, p.y.abs()))
    .mul(0.7);
  material.normalNode = normalView
    .add(outward.mul(bevel.add(brushed.mul(0.035))).mul(parent))
    .normalize();
  return material;
}

/** Twenty flat faces, each corner knowing how far it is from the opposite edge. */
function gemGeometry(): BufferGeometry {
  const g = new IcosahedronGeometry(1, 0);
  g.deleteAttribute("uv");
  g.computeVertexNormals();
  const count = g.getAttribute("position").count;
  // Each face a touch rounded, so a lamp sweeps across it instead of filling it all at once.
  const at = new Vector3();
  const normal = new Vector3();
  for (let i = 0; i < count; i++) {
    at.fromBufferAttribute(g.getAttribute("position"), i).normalize();
    normal.fromBufferAttribute(g.getAttribute("normal"), i).lerp(at, 0.3).normalize();
    g.getAttribute("normal").setXYZ(i, normal.x, normal.y, normal.z);
  }
  const edge = Array.from({ length: count }, (_, i) => [0, 1, 2].map((k) => (i % 3 === k ? 1 : 0)));
  g.setAttribute("corner", new Float32BufferAttribute(edge.flat(), 3));
  return g;
}

/** An epic: a cut dark stone, lit along its edges, with a fire inside. */
function gemMaterial(): Material {
  const material = new MeshStandardNodeMaterial();
  const corner = attribute<"vec3">("corner", "vec3");
  const edge = corner.x.min(corner.y).min(corner.z);
  const on = power();
  const facing = normalView.dot(positionViewDirection).clamp(0, 1);
  // Close up it is cut and lit along its edges; further off that would only be noise where many
  // stand together, so it turns into a calm point of light.
  const close = smoothstep(11, 30, pixels(0.3));
  const line = hairline(edge, 0.014).mul(close);
  const beacon = exp(facing.oneMinus().mul(-3)).mul(close.oneMinus()).mul(1.1);
  const inner = exp(edge.mul(-16))
    .mul(0.3)
    .add(facing.pow(12).mul(0.05))
    .mul(close.mul(0.8).add(0.2));
  material.colorNode = mix(vec3(0.07, 0.08, 0.1), tint().mul(0.12), 0.5).mul(
    close.mul(0.7).add(0.3),
  );
  material.metalness = 1;
  material.roughnessNode = mix(float(0.55), float(0.18), close);
  material.emissiveNode = mix(tint(), deep(), 0.35)
    .mul(line.mul(on.mul(3).add(0.8)))
    .add(deep().mul(inner.add(beacon)).mul(on.add(0.25)));
  return material;
}

export function darkNodes(detail: number): NodeParts {
  const ball = (subdivisions: number): BufferGeometry => {
    const made = new IcosahedronGeometry(1, subdivisions);
    made.deleteAttribute("uv");
    return made;
  };
  return {
    ball: { geometry: ball(detail), material: ballMaterial() },
    fine: { geometry: ball(FINE), material: ballMaterial() },
    gem: { geometry: gemGeometry(), material: gemMaterial() },
    hoverGrow: 0.18,
  };
}
