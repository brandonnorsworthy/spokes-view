// Still mode: the same orbit frozen at the same pose under each kind of temporal anti-aliasing.
// "smear" compares the moving picture with what the same settings settle to once the camera
// stops, so it measures what motion did and nothing else.
import type { GlobeNode } from "./globe";
import { custom, type Config, type Params } from "./params";
import { takeProblems } from "./problems";
import { grab, openCase, openStage, save, savePicture } from "./stage";

const MOVING_FRAMES = 90;
const SETTLE_FRAMES = 96;
const ZOOM_SHARE = 0.16;

function variants(): Config[] {
  const look = ["tone", "bloom"] as const;
  return [
    custom("none", [...look]),
    custom("traa", [...look, "traa"]),
    custom("traa-lines-after", [...look, "traa"], { linesAfter: true }),
    custom("taau", [...look, "taau"]),
    custom("taau-lines-after", [...look, "taau"], { linesAfter: true }),
    custom("traa-fsr1", [...look, "traa", "fsr1"]),
    custom("traa-fsr1-lines-after", [...look, "traa", "fsr1"], { linesAfter: true }),
  ];
}

/** Mean absolute difference per channel, 0 to 255. */
function difference(a: HTMLCanvasElement, b: HTMLCanvasElement): number {
  const x = a.getContext("2d")?.getImageData(0, 0, a.width, a.height).data;
  const y = b.getContext("2d")?.getImageData(0, 0, b.width, b.height).data;
  if (!x || !y) return Number.NaN;
  let sum = 0;
  for (let i = 0; i < x.length; i++) sum += Math.abs((x[i] ?? 0) - (y[i] ?? 0));
  return Math.round((sum / (x.length * 0.75)) * 1000) / 1000;
}

/** Two crops magnified: the globe's edge over empty space, and lines over nodes. */
function magnify(picture: HTMLCanvasElement): HTMLCanvasElement {
  const size = Math.round(picture.height * ZOOM_SHARE);
  const out = document.createElement("canvas");
  out.width = 1000;
  out.height = 500;
  const ctx = out.getContext("2d");
  if (!ctx) return out;
  ctx.imageSmoothingEnabled = false;
  const centres: [number, number][] = [
    [0.5 - (0.3 * picture.height) / picture.width, 0.3],
    [0.5 + (0.16 * picture.height) / picture.width, 0.58],
  ];
  centres.forEach(([x, y], i) => {
    const left = Math.round(x * picture.width - size / 2);
    const top = Math.round(y * picture.height - size / 2);
    ctx.drawImage(picture, left, top, size, size, i * 500, 0, 496, 500);
  });
  return out;
}

export async function stills(
  canvas: HTMLCanvasElement,
  nodes: GlobeNode[],
  params: Params,
  say: (text: string) => void,
  into: HTMLElement,
): Promise<void> {
  const stage = await openStage(canvas, params);
  const id = `still-${new Date().toISOString().replace(/[^\d]/g, "").slice(0, 14)}-${stage.backend}`;
  into.className = "stills";
  const summary: Record<string, unknown>[] = [];
  for (const config of variants()) {
    say(`${config.name}  (${stage.backend}, ${stage.adapter})`);
    takeProblems();
    let smear: number | null = null;
    try {
      const current = openCase(stage, nodes, config, params);
      for (let i = 0; i < MOVING_FRAMES; i++) {
        current.frame((i * params.speed) / 60);
        if (i % 3 === 0) await stage.finish();
      }
      const last = (MOVING_FRAMES * params.speed) / 60;
      current.frame(last);
      const moving = grab(canvas);
      for (let i = 0; i < SETTLE_FRAMES; i++) {
        current.frame(last);
        if (i % 3 === 0) await stage.finish();
      }
      current.frame(last);
      const settled = grab(canvas);
      current.dispose();
      smear = difference(moving, settled);

      for (const [kind, picture] of Object.entries({ moving, settled })) {
        const figure = document.createElement("figure");
        const caption = document.createElement("figcaption");
        caption.textContent = `${config.name}, ${kind}${kind === "moving" ? `: smear ${smear}` : ""}`;
        const zoomed = magnify(picture);
        figure.append(caption, zoomed);
        into.append(figure);
        await savePicture(`${id}-${config.name}-${kind}.png`, picture);
        await savePicture(`${id}-${config.name}-${kind}-zoom.png`, zoomed);
      }
    } catch (e) {
      console.error(e);
    }
    summary.push({ name: config.name, smear, ...takeProblems() });
  }
  const { backend, adapter, software } = stage;
  const { width, height, speed } = params;
  const head = { backend, adapter, software, width, height, speed, complete: true };
  await save(`${id}.json`, JSON.stringify({ ...head, variants: summary }, null, 1));
  say(`Finished: ${id}.json  (${backend}, ${adapter})`);
}
