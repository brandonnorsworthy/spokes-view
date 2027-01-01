// The core: a star held in two layers of glass, with slow plasma between it and the inner one.
// One ball is drawn; what is inside is worked out along each ray that enters it.
import {
  AddEquation,
  CustomBlending,
  Mesh,
  MeshBasicNodeMaterial,
  OneFactor,
  OneMinusSrcAlphaFactor,
  Color,
  SphereGeometry,
  Vector3,
  type Node,
  type Texture,
} from "three/webgpu";
import {
  cameraFar,
  cameraNear,
  cameraPosition,
  cameraViewMatrix,
  cos,
  exp,
  float,
  fwidth,
  Fn,
  Loop,
  mix,
  normalWorld,
  perspectiveDepthToViewZ,
  pmremTexture,
  positionView,
  positionWorld,
  refract,
  screenSize,
  screenUV,
  smoothstep,
  sqrt,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { FOV } from "../../camera";
import type { AirInputs } from "../../theme";

export interface CoreInputs extends Pick<
  AirInputs,
  "colour" | "depth" | "time" | "light" | "shell"
> {
  environment: Texture;
}

const STEPS = 18;
/** Radius of the inner glass, next to the outer one's. */
const INNER = 0.7;

/** The colours a very thin film shows at an angle. */
const film = (facing: Node<"float">, thickness: number): Node<"vec3"> =>
  cos(
    vec3(1, 1.24, 1.52)
      .mul(facing.mul(0.75).add(0.25).mul(thickness))
      .mul(2 * Math.PI),
  )
    .mul(0.5)
    .add(0.5);

export function makeCore(inputs: CoreInputs, colour: string): Mesh {
  const { r, g, b } = new Color(colour);
  const tint = uniform(new Vector3(r, g, b));
  const { time, shell, light, environment } = inputs;

  const picture = Fn(() => {
    const ray = positionWorld.sub(cameraPosition).normalize().toVar();
    const normal = normalWorld.normalize().toVar();
    const facing = normal.dot(ray).negate().clamp(0, 1).toVar();
    const grazing = facing.oneMinus();
    const fresnel = grazing.pow(5).mul(0.6).add(0.045);

    // Inside, in units of the outer glass.
    const start = positionWorld.div(shell).toVar();
    const inside = refract(ray, normal, float(1 / 1.18)).toVar();
    const middle = start.dot(inside).negate().toVar();
    const miss2 = start.dot(start).sub(middle.mul(middle)).max(0).toVar();

    // Plasma: threads where two moving noises cross, thinning out from the star.
    const half = sqrt(
      float(INNER * INNER)
        .sub(miss2)
        .max(0),
    ).toVar();
    const step = half.mul(2 / STEPS).toVar();
    const glow = vec3(0).toVar();
    Loop(STEPS, ({ i }) => {
      const t = middle.sub(half).add(step.mul(float(i).add(0.5)));
      const p = start.add(inside.mul(t)).toVar();
      const away = p.length().div(INNER).toVar();
      // Folded waves, warped by slower ones: far cheaper than noise, and it flows.
      const slow = p
        .mul(4.2)
        .add(vec3(time.mul(0.1), time.mul(-0.07), 1.3))
        .toVar();
      const warp = slow.add(slow.yzx.mul(1.3).sin().mul(1.1)).toVar();
      const q = warp.mul(1.9).add(warp.zxy.sin().mul(1.4)).toVar();
      const thread = q.sin().dot(q.yzx.mul(1.27).cos()).abs();
      const bright = exp(thread.mul(-5.5))
        .mul(exp(away.mul(-2.6)))
        .mul(smoothstep(1, 0.75, away));
      const hue = mix(vec3(1, 0.93, 0.86), tint.mul(tint).mul(1.6), smoothstep(0.1, 0.62, away));
      glow.addAssign(hue.mul(bright).mul(step));
    });

    // The star itself, by how near the ray passes it.
    const star = exp(miss2.mul(-150))
      .mul(14)
      .add(exp(miss2.mul(-28)).mul(0.9));
    const corona = exp(sqrt(miss2).mul(-7)).mul(0.5);
    const lit = mix(tint, vec3(1), 0.72).mul(star).add(tint.mul(corona)).add(glow.mul(26));

    // The inner glass: a film that catches light at its rim.
    // Both edges are softened over a pixel and a half: nothing else smooths them.
    const inner = sqrt(miss2);
    const hits = smoothstep(0, fwidth(inner).mul(1.6).max(0.001), float(INNER).sub(inner));
    const innerFacing = half.div(INNER).clamp(0, 1);
    const innerRim = innerFacing.oneMinus().pow(3.5).mul(hits);
    const innerLight = film(innerFacing, 2.1).mul(tint.add(0.35)).mul(innerRim).mul(0.5);

    // What is behind, bent toward the rim, each colour by its own amount.
    const size = shell
      .div(Math.tan((FOV * Math.PI) / 360))
      .div(positionView.z.negate().max(0.1))
      .mul(0.5);
    const across = cameraViewMatrix.mul(vec4(normal, 0)).xy;
    const push = across
      .mul(vec2(screenSize.y.div(screenSize.x).negate(), 1))
      .mul(size)
      .mul(grazing.pow(1.6).mul(1.3).add(0.06));
    // Averaged over a few places along the push: one sample would show the raw edges of the
    // things behind as coloured steps. Toward the rim the picture is
    // squeezed past use, so it is left out there.
    const bent = (k: number): Node<"vec3"> =>
      inputs.colour.sample(screenUV.add(push.mul(k))).rgb.min(vec3(1.5));
    const [near, middling, far] = [bent(0.8), bent(0.95), bent(1.1)];
    const through = near
      .mul(vec3(0.45, 0.33, 0.22))
      .add(middling.mul(0.34))
      .add(far.mul(vec3(0.21, 0.33, 0.44)))
      .mul(0.55)
      .mul(smoothstep(0.35, 0.8, facing))
      .mul(hits.mul(0.6).oneMinus());

    const mirror = pmremTexture(
      environment,
      ray.reflect(normal),
      smoothstep(0.5, 1, grazing).mul(0.6).add(0.06),
    ).min(vec3(4));
    const sheen = film(facing, 1.7).mul(1.1).add(0.25);
    const surface = mirror
      .mul(fresnel)
      .mul(sheen)
      .mul(1.4)
      .add(
        // A hair-thin bright edge.
        tint
          .mul(smoothstep(0.72, 0.98, grazing))
          .mul(film(facing, 3).add(0.3))
          .mul(0.55),
      );
    const colourNode = lit
      .add(innerLight)
      .mul(light)
      .mul(fresnel.oneMinus())
      .add(through)
      .add(surface);

    const solidZ = perspectiveDepthToViewZ(inputs.depth.sample(screenUV).r, cameraNear, cameraFar);
    const clear = positionView.z.sub(solidZ).mul(6).add(0.5).clamp(0, 1);
    // How far from the middle this line of sight passes: 1 at the very edge.
    const past = cameraPosition.cross(ray).length().div(shell);
    const edge = smoothstep(0, fwidth(past).mul(1.8).max(0.001), past.oneMinus());
    const solidity = edge.mul(clear);
    return vec4(colourNode.mul(solidity), solidity);
  });

  const material = new MeshBasicNodeMaterial({
    transparent: true,
    blending: CustomBlending,
    blendEquation: AddEquation,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
    depthTest: false,
    depthWrite: false,
  });
  material.fog = false;
  material.fragmentNode = picture();
  return new Mesh(new SphereGeometry(1, 128, 80), material);
}
