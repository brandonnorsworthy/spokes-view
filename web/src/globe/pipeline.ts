// From the scenes to the picture: the solid things with their shadows, occlusion, bounce light and
// reflections, smoothed over time; then glass, lines and stars over them; then bloom, tone mapping
// and enlarging. The level decides which of these are in it.
import {
  PCFShadowMap,
  RenderPipeline,
  SRGBColorSpace,
  UnsignedByteType,
  type Node,
  type TextureNode,
  type WebGPURenderer,
} from "three/webgpu";
import {
  diffuseColor,
  float,
  interleavedGradientNoise,
  luminance,
  metalness,
  mix,
  mrt,
  normalView,
  output,
  pass,
  renderOutput,
  roughness,
  rtt,
  sample,
  screenCoordinate,
  smoothstep,
  vec3,
  vec4,
  velocity,
} from "three/tsl";
import { ClusteredLighting } from "three/addons/lighting/ClusteredLighting.js";
import { bloom } from "three/addons/tsl/display/BloomNode.js";
import { fsr1 } from "three/addons/tsl/display/FSR1Node.js";
import { ao } from "three/addons/tsl/display/GTAONode.js";
import { ssgi } from "three/addons/tsl/display/SSGINode.js";
import { ssr } from "three/addons/tsl/display/SSRNode.js";
import { traa } from "three/addons/tsl/display/TRAANode.js";
import type { LevelSpec } from "./quality";
import type { World } from "./world";

export interface GlobePipeline {
  render: () => void;
  dispose: () => void;
  /** Draws the scene at this part of the full resolution from now on. */
  setScale: (scale: number) => void;
  /** Frames to keep drawing after everything has stopped, for effects that build up over time. */
  settleFrames: number;
  /** Whether the theme itself is still moving something. */
  busy?: () => boolean;
}

/** TRAANode sizes its jitter by the output, which is too small when the scene is scaled down. */
interface Jittered {
  setViewOffset: (width: number, height: number) => void;
}

/** Each frame counts for a twentieth, so by now the first, rough one has all but gone. */
const SETTLE = 64;

/** `plain` is for software rendering in tests: no smoothing, no bloom. */
export function buildPipeline(
  renderer: WebGPURenderer,
  world: World,
  spec: LevelSpec,
  first: number,
  plain: boolean,
): GlobePipeline {
  const { scene, lineScene, camera, steadyCamera } = world;
  const { tone, exposure, bloom: halos, grain } = world.theme.post(world.mode);
  const { temporal } = spec;
  // Without temporal smoothing nothing enlarges the picture: the canvas itself gets smaller.
  let scale = temporal ? first : 1;
  const resize: ((scale: number) => void)[] = [];
  const cleanup: { dispose: () => void }[] = [];
  const keep = <T extends { dispose: () => void }>(thing: T): T => {
    cleanup.push(thing);
    return thing;
  };
  /** An effect that works at `part` of the scene's resolution. */
  const sized = <T extends { dispose: () => void; resolutionScale: number }>(
    effect: T,
    part: number,
  ): T => {
    resize.push((s) => (effect.resolutionScale = s * part));
    return keep(effect);
  };
  const buffer = (colour: Node) => {
    const target = keep(rtt(colour, null, null, { resolutionScale: scale }));
    resize.push((s) => target.setResolutionScale(s));
    return target;
  };

  renderer.shadowMap.enabled = spec.shadows !== null;
  renderer.shadowMap.type = PCFShadowMap;

  // Solid things: colour plus the surface data the effects read. Roughness and metalness ride in
  // alpha, which keeps it at WebGPU's limit of 32 bytes per pixel.
  const painted = spec.bounce !== null || spec.reflections !== null;
  const surfaces = spec.ao || painted;
  const solid = keep(pass(scene, camera, { samples: temporal || plain ? 0 : 4 }));
  resize.push((s) => solid.setResolutionScale(s));
  const targets: Record<string, Node> = { output };
  if (surfaces) targets.surface = vec4(normalView, roughness);
  if (painted) targets.albedo = vec4(diffuseColor.rgb, metalness);
  if (temporal) targets.velocity = velocity;
  if (Object.keys(targets).length > 1) solid.setMRT(mrt(targets));
  if (painted) solid.getTexture("albedo").type = UnsignedByteType;
  if (spec.clustered > 0) solid.lighting = keep(new ClusteredLighting(128, 32, 24, 32));

  const sceneColour = solid.getTextureNode("output");
  const depth = solid.getTextureNode("depth");
  world.onSolid(sceneColour, depth);
  let colour: Node<"vec3"> = sceneColour.rgb;

  if (surfaces) {
    const surface = solid.getTextureNode("surface");
    // Effects leave fill values or blur spill where there is no surface; keep the sky clean.
    const there = depth.r.lessThan(1).select(float(1), float(0));
    const normal = sample<"vec3">((uv) => surface.sample(uv).rgb);

    // What gives off light is not darkened by the things near it, and noise would show there most.
    const unlit = smoothstep(0.04, 0.35, luminance(sceneColour.rgb)).oneMinus().mul(there);

    if (spec.ao) {
      const shade = sized(ao(depth, normal, camera), 0.5);
      shade.radius.value = 0.7;
      shade.useTemporalFiltering = temporal;
      colour = colour.mul(mix(float(1), shade.getTextureNode().r, unlit));
    }
    if (painted) {
      const paint = solid.getTextureNode("albedo");
      if (spec.bounce) {
        const bounce = sized(ssgi(sceneColour, depth, normal, camera), spec.bounce.resolution);
        bounce.sliceCount.value = spec.bounce.slices;
        bounce.stepCount.value = spec.bounce.steps;
        bounce.radius.value = 6;
        bounce.giIntensity.value = 8;
        bounce.useTemporalFiltering = temporal;
        const shade = mix(float(1), bounce.getAONode().r, unlit);
        colour = colour.mul(vec3(shade)).add(paint.rgb.mul(bounce.getGINode().rgb).mul(there));
      }
      if (spec.reflections !== null) {
        const mirror = sized(
          ssr(sceneColour, depth, normal, {
            // Never quite sharp: at this resolution a sharp one comes out in blocks.
            roughnessNode: surface.a.max(0.4),
            metalnessNode: paint.a,
            reflectNonMetals: true,
            camera,
          }),
          spec.reflections,
        );
        mirror.maxDistance.value = 6;
        mirror.thickness.value = 0.5;
        // The room stays as the fallback; hits add on top, tinted like any reflection.
        const f0 = mix(vec3(0.04), paint.rgb, paint.a);
        const grazing = surface.z.clamp(0, 1).oneMinus().pow(5);
        const fresnel = f0.add(f0.oneMinus().mul(grazing));
        // Where a surface turns away the rays run along it and mostly find itself, or what is
        // hidden behind it: the room's own reflection is the better answer there.
        const sure = smoothstep(0.3, 0.65, surface.z);
        colour = colour.add(mirror.getTextureNode().rgb.mul(fresnel).mul(sure).mul(there));
      }
    }
  }

  if (temporal) {
    const beauty = buffer(vec4(colour, 1));
    const resolved = keep(traa(beauty, depth, solid.getTextureNode("velocity"), camera));
    const jitter = resolved as unknown as Jittered;
    const original = jitter.setViewOffset.bind(resolved);
    jitter.setViewOffset = (w, h) => original(Math.floor(w * scale), Math.floor(h * scale));
    colour = vec4(resolved).rgb;
  }

  // The theme's own picture, such as clouds, at its own resolution.
  const { layer } = world;
  if (layer) {
    const drawn = keep(pass(layer.scene, steadyCamera, { depthBuffer: false, samples: 0 }));
    resize.push((s) => drawn.setResolutionScale(s * layer.part));
    colour = layer.compose(colour, drawn.getTextureNode());
  }

  // Glass, lines and stars come after it, so they never smear or disturb what it reads.
  const air = keep(pass(lineScene, steadyCamera, { depthBuffer: false, samples: 0 }));
  resize.push((s) => air.setResolutionScale(s));
  const over = air.getTextureNode();
  colour = colour.mul(over.a.clamp(0, 1).oneMinus()).add(over.rgb);

  if (!plain && halos) {
    const source = buffer(vec4(colour, 1));
    const halo = keep(
      bloom(source as unknown as TextureNode, halos.strength, halos.radius, halos.threshold),
    );
    colour = vec4(source).rgb.add(vec4(halo).rgb);
  }
  let final: Node<"vec4"> = vec4(renderOutput(vec4(colour.mul(exposure), 1), tone, SRGBColorSpace));
  if (temporal && spec.scale < 1) {
    // FSR1 wants finished colours at the low resolution.
    const small = buffer(final);
    final = vec4(keep(fsr1(small as unknown as Node<"vec4">, 0.25)));
  }
  // Less than one step of noise hides the steps in the dark gradients.
  const noise = interleavedGradientNoise(screenCoordinate.xy)
    .sub(0.5)
    .mul(grain / 255);
  const pipeline = keep(new RenderPipeline(renderer, vec4(final.rgb.add(noise), 1)));
  pipeline.outputColorTransform = false;

  const setScale = (next: number): void => {
    scale = temporal ? next : 1;
    for (const set of resize) set(scale);
  };
  setScale(first);
  return {
    render: () => pipeline.render(),
    dispose: () => {
      for (const thing of cleanup.reverse()) thing.dispose();
    },
    setScale,
    settleFrames: temporal ? SETTLE : 1,
  };
}
