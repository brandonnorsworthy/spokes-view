// For themes that draw the whole picture themselves: hands them what the globe knows, every frame,
// in place of the usual scenes and effects.
import {
  Color,
  LinearSRGBColorSpace,
  Matrix4,
  NoToneMapping,
  Vector2,
  type WebGPURenderer,
} from "three/webgpu";
import type { GlobePipeline } from "../pipeline";
import { LEVELS } from "../quality";
import type { GlobeTheme, LineStyle, PaintContext, Painter } from "../theme";
import type { GlobeColours, World } from "../world";

const nothing = (): void => undefined;
const noLines = (): LineStyle => ({
  blend: "add",
  strength: ({ along }) => along,
  colour: (c) => c,
  ring: { done: 0, rest: 0, radius: 1 },
  coreRing: null,
});

/** A theme that draws everything itself. */
export function painted(
  own: Pick<GlobeTheme, "css" | "shell"> & { paint: (context: PaintContext) => Painter },
): GlobeTheme {
  return {
    ...own,
    post: () => ({ tone: NoToneMapping, exposure: 1, bloom: null, grain: 0 }),
    nodes: () => ({ hoverGrow: 0 }),
    lines: noLines,
    stage: () => ({
      arrange: nothing,
      follow: nothing,
      air: () => ({ others: [] }),
      dispose: nothing,
    }),
  };
}

/** The pipeline of such a theme, or null for any other. */
export function buildPainting(
  renderer: WebGPURenderer,
  world: World,
  colours: GlobeColours,
  scale: number,
  own: Pick<PaintContext, "level" | "calm" | "wake">,
): GlobePipeline | null {
  const { paint } = world.theme;
  if (!paint) return null;
  const painter = paint({ renderer, mode: world.mode, colours, ...own });
  const effort = (now: number): void => {
    painter.setEffort(Math.min(1, now / LEVELS[own.level].scale));
  };
  effort(scale);
  const size = new Vector2();
  const clear = new Color();
  const seen = { view: new Matrix4(), lens: new Matrix4(), changes: -1, at: 0 };
  return {
    render: () => {
      const { view, steadyCamera: camera, states: nodes } = world;
      if (!view || nodes.length === 0) return;
      const now = performance.now();
      const gap = (now - seen.at) / 1000;
      renderer.getDrawingBufferSize(size);
      const moved =
        !seen.view.equals(camera.matrixWorld) || !seen.lens.equals(camera.projectionMatrix);
      const changed = seen.changes !== world.changes;
      seen.view.copy(camera.matrixWorld);
      seen.lens.copy(camera.projectionMatrix);
      seen.changes = world.changes;
      seen.at = now;
      // The painter's picture is finished: nothing may be done to its colours after it.
      const { toneMapping, outputColorSpace, autoClear } = renderer;
      const alpha = renderer.getClearAlpha();
      renderer.getClearColor(clear);
      renderer.toneMapping = NoToneMapping;
      renderer.outputColorSpace = LinearSRGBColorSpace;
      try {
        painter.draw({
          camera,
          view,
          radius: nodes.reduce(
            (far, n) =>
              n.shown ? Math.max(far, Math.hypot(n.node.x, n.node.y, n.node.z) + n.node.size) : far,
            3.5,
          ),
          width: size.x,
          height: size.y,
          nodes,
          links: world.litLinks(),
          changed,
          moved,
          // After a rest the clock jumps; that counts as one ordinary frame.
          step: gap > 0.1 ? 1 / 60 : gap,
        });
      } finally {
        renderer.toneMapping = toneMapping;
        renderer.outputColorSpace = outputColorSpace;
        renderer.autoClear = autoClear;
        renderer.setClearColor(clear, alpha);
        renderer.setRenderTarget(null);
      }
    },
    dispose: painter.dispose,
    setScale: effort,
    settleFrames: painter.settleFrames,
    busy: painter.busy,
  };
}
