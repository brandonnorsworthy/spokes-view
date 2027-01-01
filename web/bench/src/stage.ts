// One renderer on the page's canvas, and the one test case currently built on it.
import { WebGPURenderer } from "three/webgpu";
import type { GlobeNode } from "./globe";
import type { Config, Params } from "./params";
import { buildPipeline, type BenchPipeline } from "./pipeline";
import { buildScene, type BenchScene } from "./scene";

/** The parts of three's backends the bench reads; its own types leave them out. */
interface BackendHandle {
  isWebGPUBackend?: boolean;
  device?: {
    adapterInfo?: { vendor: string; architecture: string; device: string; description: string };
    queue: { onSubmittedWorkDone: () => Promise<undefined> };
  };
  gl?: WebGL2RenderingContext;
}

export interface Stage {
  renderer: WebGPURenderer;
  backend: "WebGPU" | "WebGL2";
  adapter: string;
  /** Software renderers are fine for checking errors; their speed means nothing. */
  software: boolean;
  lost: () => boolean;
  /** Resolves once the GPU has finished everything submitted so far. */
  finish: () => Promise<void>;
}

export interface Case {
  frame: (degrees: number) => void;
  dispose: () => void;
}

export async function openStage(canvas: HTMLCanvasElement, params: Params): Promise<Stage> {
  const renderer = new WebGPURenderer({
    canvas,
    antialias: false,
    forceWebGL: params.forceWebGL,
    powerPreference: "high-performance",
  });
  let lost = false;
  const report = renderer.onDeviceLost.bind(renderer);
  renderer.onDeviceLost = (info) => {
    lost = true;
    report(info);
  };
  await renderer.init();
  // The bench drives frames itself, so several can be rendered per display refresh.
  renderer.frameAutoUpdate = false;
  renderer.setPixelRatio(1);
  renderer.setSize(params.width, params.height, false);

  const handle = renderer.backend as unknown as BackendHandle;
  const webgpu = handle.isWebGPUBackend === true;
  const adapter = webgpu ? webgpuName(handle) : webglName(handle.gl);
  return {
    renderer,
    backend: webgpu ? "WebGPU" : "WebGL2",
    adapter,
    software: /swiftshader|llvmpipe|softpipe|lavapipe|software/i.test(adapter),
    lost: () => lost,
    finish: async () => {
      if (webgpu) {
        await handle.device?.queue.onSubmittedWorkDone();
      } else if (handle.gl) {
        // Reading a pixel back is the only wait WebGL honours everywhere.
        handle.gl.readPixels(
          0,
          0,
          1,
          1,
          handle.gl.RGBA,
          handle.gl.UNSIGNED_BYTE,
          new Uint8Array(4),
        );
      }
    },
  };
}

function webgpuName(handle: BackendHandle): string {
  const info = handle.device?.adapterInfo;
  if (!info) return "unknown";
  const parts = [info.vendor, info.architecture, info.device, info.description];
  return parts.filter((s) => s !== "").join(" / ") || "unknown";
}

function webglName(gl: WebGL2RenderingContext | undefined): string {
  if (!gl) return "unknown";
  const ext = gl.getExtension("WEBGL_debug_renderer_info");
  return String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
}

export function openCase(stage: Stage, nodes: GlobeNode[], config: Config, params: Params): Case {
  const { renderer } = stage;
  const world: BenchScene = buildScene(
    renderer,
    nodes,
    config,
    params.width,
    params.height,
    params.distance,
    params.floor,
  );
  let pipeline: BenchPipeline;
  try {
    pipeline = buildPipeline(renderer, world, config, params.tone);
  } catch (e) {
    world.dispose();
    throw e;
  }
  return {
    frame: (degrees) => {
      renderer.updateFrame();
      world.orbit(degrees);
      pipeline.render();
    },
    dispose: () => {
      pipeline.dispose();
      world.dispose();
    },
  };
}

/** The canvas as it is right now; only valid straight after a frame, in the same task. */
export function grab(canvas: HTMLCanvasElement): HTMLCanvasElement {
  const copy = document.createElement("canvas");
  copy.width = canvas.width;
  copy.height = canvas.height;
  copy.getContext("2d", { willReadFrequently: true })?.drawImage(canvas, 0, 0);
  return copy;
}

export function nextFrame(): Promise<number> {
  return new Promise((resolve) => requestAnimationFrame(resolve));
}

export async function save(name: string, body: Blob | string): Promise<void> {
  const res = await fetch(`/bench/save?name=${encodeURIComponent(name)}`, { method: "POST", body });
  if (!res.ok) throw new Error(`saving ${name} failed: ${res.status}`);
}

export async function savePicture(name: string, canvas: HTMLCanvasElement): Promise<void> {
  const type = name.endsWith(".png") ? "image/png" : "image/jpeg";
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.9));
  if (blob) await save(name, blob);
}
