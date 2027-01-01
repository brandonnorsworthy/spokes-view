// "Black hole": a star held in glass in the middle of deep space, with threads of light running out
// to small lamps and dark machined parts. Dark only.
import { ACESFilmicToneMapping, Color } from "three/webgpu";
import { exp, float, fract, mix } from "three/tsl";
import type { GlobeTheme, LineStyle } from "../../theme";
import { darkNodes } from "./nodes";
import { Stage } from "./stage";

const lines: LineStyle = {
  blend: "add",
  strength: ({ across, along, length, depth, own, time }, link) => {
    const thread = exp(across.mul(across).mul(-3.2));
    // From afar many threads share each pixel, so each gives less.
    const far = float(15).div(depth.max(15)).pow(1.1);
    const fall = link ? float(1) : mix(float(0.16), float(0.62), along.oneMinus().pow(1.4));
    // One small pulse on each, each at its own time.
    const at = fract(time.mul(0.16).add(own)).mul(1.3).sub(0.15);
    const gap = along.sub(at).mul(length);
    const pulse = exp(gap.mul(gap).mul(-90)).mul(link ? 5 : 6);
    return thread.mul(far).mul(fall.add(pulse.mul(fall.mul(0.6).add(0.4))));
  },
  // Deeper than the nodes' own: where pale lines cross they add up to white.
  colour: (c) => new Color(c.r ** 1.6, c.g ** 1.6, c.b ** 1.6).multiplyScalar(1.15),
  ring: { done: 1.1, rest: 0.22, radius: 1.5 },
  coreRing: { done: 1.6, rest: 0.3, radius: 1.16 },
};

export const theme: GlobeTheme = {
  shell: 1.35,
  post: () => ({
    tone: ACESFilmicToneMapping,
    exposure: 1,
    bloom: { strength: 0.3, radius: 0.85, threshold: 1 },
    grain: 1.6,
  }),
  nodes: (detail) => darkNodes(detail),
  lines: () => lines,
  stage: (context) => new Stage(context),
};
