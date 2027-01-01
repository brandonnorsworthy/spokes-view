// Entry of the throwaway 3D bench. URL switches are in params.ts.
import "./bench.css";
import { GPUTimer } from "three/webgpu";
import { layoutGlobe, realTree, syntheticTree, type GlobeNode } from "./globe";
import { readParams, type Params } from "./params";
import { watchProblems } from "./problems";
import { automaticRun, timing, type Report } from "./run";
import { nextFrame, openCase, openStage } from "./stage";
import { stills } from "./still";

function element(id: string): HTMLElement {
  const found = document.getElementById(id);
  if (!found) throw new Error(`no #${id}`);
  return found;
}

const canvas = element("stage") as HTMLCanvasElement;
const hud = element("hud");
const results = element("results");
const say = (text: string): void => {
  hud.textContent = text;
};

function showReport(report: Report): void {
  const table = document.createElement("table");
  const row = (cells: string[], tag: "th" | "td", bad = false): void => {
    const tr = table.insertRow();
    if (bad) tr.className = "bad";
    for (const text of cells) {
      const cell = document.createElement(tag);
      cell.textContent = text;
      tr.append(cell);
    }
  };
  row(
    ["case", "burst avg", "burst p95", "fps possible", "gpu avg", "gpu p95", "frame avg"].concat([
      "frame p95",
      "cpu avg",
      "draws",
      "problems",
    ]),
    "th",
  );
  const ms = (v: number | undefined): string => (v === undefined ? "-" : v.toFixed(2));
  for (const c of report.cases) {
    const fps = c.burst ? Math.floor(1000 / c.burst.avg).toString() : "-";
    row(
      [
        c.name,
        ms(c.burst?.avg),
        ms(c.burst?.p95),
        fps,
        ms(c.gpu?.avg),
        ms(c.gpu?.p95),
        ms(c.frame?.avg),
        ms(c.frame?.p95),
        ms(c.cpu?.avg),
        c.drawCalls.toString(),
        c.errors.map((e) => e.slice(0, 120)).join(" | "),
      ],
      "td",
      c.errors.length > 0,
    );
  }
  const note = document.createElement("p");
  note.textContent =
    `${report.width}x${report.height}, ${report.nodes} nodes, ${report.backend}, ` +
    `${report.adapter}. Milliseconds. Burst is the real cost of a frame.` +
    (report.software ? " SOFTWARE RENDERING: these speeds mean nothing." : "");
  results.replaceChildren(note, table);
}

async function view(nodes: GlobeNode[], params: Params): Promise<void> {
  const stage = await openStage(canvas, params);
  const current = openCase(stage, nodes, params.config, params);
  const timer = new GPUTimer(stage.renderer);
  let gpu: number[] = [];
  let frames: number[] = [];
  let previous = performance.now();
  for (let i = 0; !stage.lost(); i++) {
    await nextFrame();
    const now = performance.now();
    frames.push(now - previous);
    previous = now;
    timer.begin();
    current.frame((i * params.speed) / 60);
    void timer.end().then((r) => {
      if (r) gpu.push(r.delta);
    });
    if (i % 60 === 59) {
      say(
        `${params.config.name} [${[...params.config.fx].join(", ")}] scale ${params.config.scale}  ` +
          `frame ${timing(frames)?.avg ?? "-"} ms, gpu ${timing(gpu)?.avg ?? "-"} ms  ` +
          `(${stage.backend}, ${stage.adapter})`,
      );
      gpu = [];
      frames = [];
    }
  }
}

async function start(): Promise<void> {
  watchProblems();
  const params = readParams(location.search);
  const nodes = layoutGlobe(params.nodes > 0 ? syntheticTree(params.nodes) : await realTree());
  if (params.mode === "run") await automaticRun(canvas, nodes, params, say, showReport);
  else if (params.mode === "shot") await stills(canvas, nodes, params, say, results);
  else await view(nodes, params);
}

start().catch((e: unknown) => {
  console.error(e);
  say(`Failed: ${e instanceof Error ? e.message : String(e)}`);
});
