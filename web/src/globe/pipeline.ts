// From the scenes to the picture. Plain for now: solid things, then lines over them, a little
// bloom and tone mapping. The full look replaces `plainPipeline` with another GlobePipeline.
import {
  ACESFilmicToneMapping,
  RenderPipeline,
  SRGBColorSpace,
  type PerspectiveCamera,
  type Scene,
  type TextureNode,
  type WebGPURenderer,
} from "three/webgpu";
import { pass, renderOutput, rtt, vec4 } from "three/tsl";
import { bloom } from "three/addons/tsl/display/BloomNode.js";

export interface PipelineInputs {
  renderer: WebGPURenderer;
  scene: Scene;
  /** Unlit and transparent things, drawn after everything temporal. */
  lineScene: Scene;
  camera: PerspectiveCamera;
  /** Called once with the solid pass's depth, before the lines are first drawn. */
  onDepth: (depth: TextureNode) => void;
  /** For software rendering in tests: no smoothing, no bloom. */
  lowest: boolean;
}

export interface GlobePipeline {
  render: () => void;
  dispose: () => void;
  /** Frames to keep drawing after everything has stopped, for effects that build up over time. */
  settleFrames: number;
}

export function plainPipeline(inputs: PipelineInputs): GlobePipeline {
  const { renderer, scene, lineScene, camera, onDepth, lowest } = inputs;
  const solid = pass(scene, camera, { samples: lowest ? 0 : 4 });
  const lines = pass(lineScene, camera, { depthBuffer: false, samples: 0 });
  onDepth(solid.getTextureNode("depth"));
  const colour = solid.getTextureNode("output").rgb.add(lines.getTextureNode().rgb);
  const cleanup: { dispose: () => void }[] = [solid, lines];

  let lit = colour;
  if (!lowest) {
    const source = rtt(vec4(colour, 1));
    const halo = bloom(source, 0.35, 0.5, 0.85);
    cleanup.push(source, halo);
    lit = vec4(source).rgb.add(vec4(halo).rgb);
  }
  const final = vec4(renderOutput(vec4(lit, 1), ACESFilmicToneMapping, SRGBColorSpace));
  const pipeline = new RenderPipeline(renderer, final);
  pipeline.outputColorTransform = false;
  cleanup.push(pipeline);
  return {
    render: () => pipeline.render(),
    dispose: () => {
      for (const thing of cleanup.reverse()) thing.dispose();
    },
    settleFrames: 1,
  };
}
