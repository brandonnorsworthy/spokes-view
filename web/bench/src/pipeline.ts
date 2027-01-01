// Chains the passes and effects one config asks for.
import {
  ACESFilmicToneMapping,
  AgXToneMapping,
  NeutralToneMapping,
  NoToneMapping,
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
  vec3,
  vec4,
  velocity,
} from "three/tsl";
import { bloom } from "three/addons/tsl/display/BloomNode.js";
import { fsr1 } from "three/addons/tsl/display/FSR1Node.js";
import { ao } from "three/addons/tsl/display/GTAONode.js";
import { ssgi } from "three/addons/tsl/display/SSGINode.js";
import { ssr } from "three/addons/tsl/display/SSRNode.js";
import { taau } from "three/addons/tsl/display/TAAUNode.js";
import { traa } from "three/addons/tsl/display/TRAANode.js";
import { ClusteredLighting } from "three/addons/lighting/ClusteredLighting.js";
import type { Config, Tone } from "./params";
import type { BenchScene } from "./scene";

const TONES = { agx: AgXToneMapping, aces: ACESFilmicToneMapping, neutral: NeutralToneMapping };

/** TRAANode sizes its jitter by the output, which is too small when the scene is scaled down. */
interface Jittered {
  setViewOffset: (width: number, height: number) => void;
}

export interface BenchPipeline {
  render: () => void;
  dispose: () => void;
}

export function buildPipeline(
  renderer: WebGPURenderer,
  world: BenchScene,
  config: Config,
  tone: Tone,
): BenchPipeline {
  const { fx, scale } = config;
  const temporal = fx.has("traa") || fx.has("taau");
  if (temporal && fx.has("msaa")) throw new Error("MSAA cannot be combined with TRAA or TAAU");
  if (fx.has("traa") && fx.has("taau")) throw new Error("pick one of TRAA and TAAU");
  if (fx.has("gtao") && fx.has("ssgi")) throw new Error("SSGI brings its own AO; drop GTAO");

  const cleanup: { dispose: () => void }[] = [];
  const keep = <T extends { dispose: () => void }>(thing: T): T => {
    cleanup.push(thing);
    return thing;
  };

  renderer.shadowMap.enabled = fx.has("csm");
  renderer.shadowMap.type = PCFShadowMap;

  // Opaque things only: colour plus the surface data the effects read. Roughness and metalness
  // ride in alpha, so the worst case is four targets, WebGPU's 32 bytes per sample.
  const surfaces = fx.has("gtao") || fx.has("ssgi") || fx.has("ssr");
  const albedo = fx.has("ssgi") || fx.has("ssr");
  const main = keep(pass(world.scene, world.camera, { samples: fx.has("msaa") ? 4 : 0 }));
  main.setResolutionScale(scale);
  const targets: Record<string, Node> = { output };
  if (surfaces) targets.surface = vec4(normalView, roughness);
  if (albedo) targets.albedo = vec4(diffuseColor.rgb, metalness);
  if (temporal) targets.velocity = velocity;
  if (Object.keys(targets).length > 1) main.setMRT(mrt(targets));
  if (albedo) main.getTexture("albedo").type = UnsignedByteType;
  if (fx.has("clustered")) main.lighting = keep(new ClusteredLighting(128, 32, 24, 32));

  const sceneColour = main.getTextureNode("output");
  const depth = main.getTextureNode("depth");
  let colour: Node<"vec3"> = sceneColour.rgb;

  if (surfaces) {
    const surface = main.getTextureNode("surface");
    // Effects leave fill values or blur spill where there is no surface; keep the sky clean.
    const solid = depth.r.lessThan(1).select(float(1), float(0));
    const normal = sample<"vec3">((uv) => surface.sample(uv).rgb);

    if (fx.has("gtao")) {
      const occlusion = keep(ao(depth, normal, world.camera));
      occlusion.resolutionScale = scale * config.aoRes;
      occlusion.radius.value = 0.6;
      occlusion.useTemporalFiltering = temporal;
      colour = colour.mul(occlusion.getTextureNode().r);
    }
    if (albedo) {
      const paint = main.getTextureNode("albedo");
      if (fx.has("ssgi")) {
        const bounce = keep(ssgi(sceneColour, depth, normal, world.camera));
        bounce.resolutionScale = scale * config.giRes;
        bounce.sliceCount.value = config.giSlices;
        bounce.stepCount.value = config.giSteps;
        bounce.radius.value = 6;
        bounce.giIntensity.value = 8;
        bounce.useTemporalFiltering = temporal;
        const shade = vec3(bounce.getAONode().r);
        colour = colour.mul(shade).add(paint.rgb.mul(bounce.getGINode().rgb).mul(solid));
      }
      if (fx.has("ssr")) {
        const mirror = keep(
          ssr(sceneColour, depth, normal, {
            roughnessNode: surface.a,
            metalnessNode: paint.a,
            reflectNonMetals: true,
            camera: world.camera,
          }),
        );
        mirror.resolutionScale = scale * config.ssrRes;
        mirror.maxDistance.value = 6;
        mirror.thickness.value = 0.5;
        // The environment stays as the fallback; hits add on top, tinted like any specular.
        const f0 = mix(vec3(0.04), paint.rgb, paint.a);
        const grazing = surface.z.clamp(0, 1).oneMinus().pow(5);
        const fresnel = f0.add(f0.oneMinus().mul(grazing));
        colour = colour.add(mirror.getTextureNode().rgb.mul(fresnel).mul(solid));
      }
    }
  }

  // Lines live in their own pass so they never touch normals, roughness or velocity.
  const after = config.linesAfter;
  const lineCamera = after ? world.steadyCamera : world.camera;
  const lines = keep(pass(world.lineScene, lineCamera, { depthBuffer: false, samples: 0 }));
  // FSR1 enlarges everything at the end, so full-resolution lines would be wasted before it.
  const lineScale = after && !fx.has("fsr1") ? 1 : scale;
  lines.setResolutionScale(lineScale);
  world.buildLines(depth, lineScale);
  const lineColour = lines.getTextureNode().rgb;
  if (!after) colour = colour.add(lineColour);

  if (temporal) {
    const beauty = keep(rtt(vec4(colour, 1), null, null, { resolutionScale: scale }));
    const motion = main.getTextureNode("velocity");
    if (fx.has("taau")) {
      const resolved = keep(taau(beauty, depth, motion, world.camera));
      colour = resolved.getTextureNode().rgb;
    } else {
      const resolved = keep(traa(beauty, depth, motion, world.camera));
      const jitter = resolved as unknown as Jittered;
      const original = jitter.setViewOffset.bind(resolved);
      jitter.setViewOffset = (w, h) => original(Math.floor(w * scale), Math.floor(h * scale));
      colour = vec4(resolved).rgb;
    }
  }
  if (after) colour = colour.add(lineColour);

  if (fx.has("bloom")) {
    const source = keep(
      rtt(vec4(colour, 1), null, null, { resolutionScale: fx.has("fsr1") ? scale : 1 }),
    ) as unknown as TextureNode;
    const halo = keep(bloom(source, 0.45, 0.5, 0.9));
    colour = source.rgb.add(vec4(halo).rgb);
  }

  const toneMapping = fx.has("tone") ? TONES[tone] : NoToneMapping;
  let final: Node<"vec4"> = vec4(renderOutput(vec4(colour, float(1)), toneMapping, SRGBColorSpace));
  if (fx.has("fsr1")) {
    // FSR1 wants display-referred colour at the low resolution.
    const small = keep(rtt(final, null, null, { resolutionScale: scale }));
    final = vec4(keep(fsr1(small as unknown as Node<"vec4">, 0.3)));
  }

  const pipeline = keep(new RenderPipeline(renderer, final));
  pipeline.outputColorTransform = false;
  return {
    render: () => pipeline.render(),
    dispose: () => {
      for (const thing of cleanup.reverse()) thing.dispose();
    },
  };
}
