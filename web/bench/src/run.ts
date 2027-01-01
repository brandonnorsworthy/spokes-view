// The automatic run: every case, warmed up, measured while the camera orbits.
//
// Three numbers per case, because the display's refresh rate hides the first:
// - frame: time between display refreshes (never below 1/refresh rate);
// - gpu: the GPU's own timer, null where the browser has none;
// - burst: frames rendered back to back, waiting for the GPU, divided by their count. This is
//   the real cost of a frame and works in every browser.
import { GPUTimer } from "three/webgpu";
import type { GlobeNode } from "./globe";
import { runCases, type Params } from "./params";
import { takeProblems } from "./problems";
import { grab, nextFrame, openCase, openStage, save, savePicture, type Stage } from "./stage";

const BURST = 3;
const BURST_MS = 2000;
const STALLED_MS = 3000;
/** Pictures are taken at this angle, still moving, so cases can be compared side by side. */
const PICTURE_DEGREES = 60;
const PICTURE_FRAMES = 45;

interface Timing {
  avg: number;
  p95: number;
  samples: number;
}

interface CaseResult {
  name: string;
  effects: string[];
  scale: number;
  settings: Record<string, number | boolean>;
  frame: Timing | null;
  gpu: Timing | null;
  cpu: Timing | null;
  burst: Timing | null;
  /** Mean brightness of the last frame, 0 to 255: near 0 means a black picture. */
  brightness: number | null;
  drawCalls: number;
  triangles: number;
  errors: string[];
  warnings: string[];
}

interface Report {
  startedAt: string;
  url: string;
  userAgent: string;
  width: number;
  height: number;
  backend: string;
  adapter: string;
  software: boolean;
  nodes: number;
  complete: boolean;
  /** The case being measured when this was written: the culprit if the browser died. */
  running: string | null;
  cases: CaseResult[];
}

export function timing(values: number[]): Timing | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const avg = sorted.reduce((a, b) => a + b, 0) / sorted.length;
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? avg;
  return { avg: round(avg), p95: round(p95), samples: sorted.length };
}

function round(v: number): number {
  return Math.round(v * 100) / 100;
}

/** False when no display frame came: the tab is hidden. */
async function displayFrame(): Promise<boolean> {
  const stalled = new Promise<null>((resolve) => setTimeout(() => resolve(null), STALLED_MS));
  return (await Promise.race([nextFrame(), stalled])) !== null;
}

function brightness(picture: HTMLCanvasElement): number | null {
  const pixels = picture.getContext("2d")?.getImageData(0, 0, picture.width, picture.height).data;
  if (!pixels) return null;
  let sum = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    sum += (pixels[i] ?? 0) + (pixels[i + 1] ?? 0) + (pixels[i + 2] ?? 0);
  }
  return round(sum / (pixels.length / 4) / 3);
}

export async function automaticRun(
  canvas: HTMLCanvasElement,
  nodes: GlobeNode[],
  params: Params,
  say: (text: string) => void,
  show: (report: Report) => void,
): Promise<void> {
  let stage: Stage = await openStage(canvas, params);
  const startedAt = new Date().toISOString();
  const id = `bench-${startedAt.replace(/[^\d]/g, "").slice(0, 14)}-${stage.backend}`;
  const report: Report = {
    startedAt,
    url: location.href,
    userAgent: navigator.userAgent,
    width: params.width,
    height: params.height,
    backend: stage.backend,
    adapter: stage.adapter,
    software: stage.software,
    nodes: nodes.length,
    complete: false,
    running: null,
    cases: [],
  };
  const cases = runCases().filter((c) => params.only.length === 0 || params.only.includes(c.name));

  for (const [index, config] of cases.entries()) {
    say(`${index + 1}/${cases.length} ${config.name}  (${stage.backend}, ${stage.adapter})`);
    report.running = config.name;
    await save(`${id}.json`, JSON.stringify(report, null, 1));
    takeProblems();

    const frameTimes: number[] = [];
    const gpuTimes: number[] = [];
    const cpuTimes: number[] = [];
    const burstTimes: number[] = [];
    let picture: HTMLCanvasElement | null = null;
    let drawCalls = 0;
    let triangles = 0;
    try {
      if (stage.lost()) {
        // A lost device cannot draw again; carry on with a new one on a new canvas.
        const fresh = canvas.cloneNode() as HTMLCanvasElement;
        canvas.replaceWith(fresh);
        canvas = fresh;
        stage = await openStage(canvas, params);
      }
      const current = openCase(stage, nodes, config, params);
      const { renderer } = stage;
      let tick = 0;
      const step = (): void => current.frame((tick++ * params.speed) / 60);

      for (let i = 0; i < params.warm; i++) {
        if (!(await displayFrame())) break;
        step();
      }
      await stage.finish();

      const timer = new GPUTimer(renderer);
      let previous = 0;
      const pending: Promise<void>[] = [];
      for (let i = 0; i < params.frames; i++) {
        if (!(await displayFrame())) {
          console.warn("bench: no display frames, the tab looks hidden; frame times are missing");
          break;
        }
        const now = performance.now();
        if (previous > 0) frameTimes.push(now - previous);
        previous = now;
        timer.begin();
        step();
        cpuTimes.push(performance.now() - now);
        pending.push(
          timer.end().then((r) => {
            if (r) gpuTimes.push(r.delta);
          }),
        );
      }
      // Timer results arrive with later frames; give up on any that never do.
      const waiting = new Set(pending);
      for (const p of pending) void p.then(() => waiting.delete(p));
      for (let i = 0; i < 30 && waiting.size > 0; i++) {
        step();
        await stage.finish();
        await new Promise((resolve) => setTimeout(resolve, 5));
      }

      const until = performance.now() + BURST_MS;
      while (performance.now() < until && !stage.lost()) {
        const begin = performance.now();
        for (let i = 0; i < BURST; i++) step();
        await stage.finish();
        burstTimes.push((performance.now() - begin) / BURST);
      }

      for (let i = PICTURE_FRAMES; i >= 0; i--) {
        current.frame(PICTURE_DEGREES - (i * params.speed) / 60);
        if (i % BURST === 1) await stage.finish();
      }
      picture = grab(canvas);
      drawCalls = renderer.info.render.drawCalls;
      triangles = renderer.info.render.triangles;
      current.dispose();
    } catch (e) {
      console.error(e);
    }
    if (stage.lost()) console.error("bench: the GPU device was lost during this case");

    report.cases.push({
      name: config.name,
      effects: [...config.fx],
      scale: config.scale,
      settings: {
        cascades: config.cascades,
        shadowSize: config.shadowSize,
        aoRes: config.aoRes,
        giRes: config.giRes,
        ssrRes: config.ssrRes,
        giSlices: config.giSlices,
        giSteps: config.giSteps,
        lights: config.lights,
        detail: config.detail,
        linesAfter: config.linesAfter,
      },
      frame: timing(frameTimes),
      gpu: timing(gpuTimes),
      cpu: timing(cpuTimes),
      burst: timing(burstTimes),
      brightness: picture ? brightness(picture) : null,
      drawCalls,
      triangles,
      ...takeProblems(),
    });
    show(report);
    if (picture && params.pictures) await savePicture(`${id}-${config.name}.jpg`, picture);
  }

  report.running = null;
  report.complete = true;
  await save(`${id}.json`, JSON.stringify(report, null, 1));
  show(report);
  say(`Finished: ${id}.json  (${stage.backend}, ${stage.adapter})`);
}

export type { Report };
