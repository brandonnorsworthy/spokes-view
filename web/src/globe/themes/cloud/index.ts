// "Cloud": the tree as weather. Each node is a small cumulus with a light inside, neighbours run
// together, and thin vapour follows the straight lines between them. Pointing at a node gives it
// gravity. By day it stands in the sun; at dusk it is a storm lit from inside.
import { Color } from "three/webgpu";
import { screenUV, texture, vec4 } from "three/tsl";
import type { Level } from "../../quality";
import type { NodeState, PaintContext, Painter, PaintFrame } from "../../theme";
import { Bin, grain, Pass, pixel, rankOf, shoulder, srgb, tinted, toned } from "../kit";
import { painted } from "../painting";
import { bodyOf, shapeKey, type Seed } from "./heap";
import { Maker } from "./maker";
import { Sight } from "./sight";
import { Sparks } from "./sparks";
import { AIR, SPEND, Vapour } from "./vapour";
import { Wells, type Pull } from "./wells";

/** Seconds the clouds keep drifting after the last touch. */
const DRIFT = 25;
/**
 * Among the clouds a ray takes five times the steps it takes from outside. So the walk runs at this
 * part of its size there, and its pixels' shifts from frame to frame make up for it. Low and Medium
 * have no pixels to spare.
 */
const CLOSE: Record<Level, number> = { low: 1, medium: 1, high: 0.72, ultra: 0.72 };
/** A pull reaches at least this part of the picture's height, so it is seen from anywhere. */
const LEAST_REACH = 0.2;

/** Another number whenever something the cloud is made of changes; cheap enough for every frame. */
function stateKey(nodes: readonly NodeState[]): number {
  let h = nodes.length;
  const add = (v: number): void => {
    h = Math.imul(h ^ (v | 0), 16777619);
  };
  for (const { node, shown, glow, dim, colour, form, parent } of nodes) {
    add(node.id);
    add(shown ? parent : -1);
    add(node.x * 1000);
    add(node.y * 1000);
    add(node.z * 1000);
    add(node.weight);
    add(glow * 100);
    add((dim > 0.5 ? 64 : 0) + form.length);
    add(colour.r * 255 + colour.g * 65025 + colour.b * 16581375);
  }
  return h;
}

function paint({ renderer, level, mode, colours, calm, wake }: PaintContext): Painter {
  const bin = new Bin();
  const dark = mode === "dark";
  const spend = SPEND[level];
  const sight = new Sight();
  const wells = new Wells(sight);
  const vapour = bin.keep(new Vapour(mode, spend.steps, sight, wells));
  const sparks = bin.keep(
    new Sparks(dark, new Color(colours.done), new Color(colours.focus), (p) => vapour.veil(p)),
  );
  const maker = bin.keep(new Maker(mode, wake));

  const cloud = texture(vapour.result, screenUV);
  const over = texture(sparks.target.texture, screenUV);
  const mixed = cloud.rgb.mul(over.a.clamp(0, 1).oneMinus()).add(over.rgb);
  const last = bin.keep(new Pass(vec4(srgb(shoulder(mixed, dark ? 0.5 : 0.72)).add(grain()), 1)));

  let effort = 1;
  let drift = 0;
  let tints: Color[] = [];

  const tint = tinted((c) => (dark ? toned(c, 1.3, 0.6) : toned(c, 1.25, 0.56)));
  /** What the cloud was last asked for with. Close up, sizes change with every move of the camera. */
  let asked = 0;

  /** Where the nodes are going to be: the cloud is made for that, not for the way there. */
  const seeds = (nodes: readonly NodeState[]): Seed[] => {
    const at = new Map<number, number>();
    const out: Seed[] = [];
    nodes.forEach((n, i) => {
      if (!n.shown) return;
      at.set(i, out.length);
      out.push({
        id: n.node.id,
        parent: at.get(n.parent) ?? out.length,
        x: n.node.x,
        y: n.node.y,
        z: n.node.z,
        rank: rankOf(n),
        weight: n.node.weight,
        glow: n.glow,
        faded: n.dim > 0.5,
        rgb: (tints[i] ?? n.colour).toArray(),
      });
    });
    return out;
  };

  const pulls = (f: PaintFrame): Map<number, Pull> => {
    const out = new Map<number, Pull>();
    const eye = f.camera.position;
    f.nodes.forEach((n, i) => {
      const goal = Math.max(n.hover > 0.5 ? 1 : 0, n.selected > 0.5 ? 0.8 : 0);
      if (goal === 0) return;
      const away = Math.hypot(n.x - eye.x, n.y - eye.y, n.z - eye.z);
      const reach = Math.max(
        bodyOf(rankOf(n), n.node.weight) * 1.35 + 0.5,
        Math.min(6, away * sight.lens.value.y * 2 * LEAST_REACH),
      );
      const own = tints[i] ?? n.colour;
      const colour = dark ? own : toned(own, 1.1, 0.42);
      out.set(n.node.id, { goal, x: n.x, y: n.y, z: n.z, reach, colour });
    });
    return out;
  };

  return {
    settleFrames: 24,
    setEffort: (now) => (effort = now),
    busy: () => wells.moving || vapour.moving || (drift > 0 && !calm()),
    draw: (f) => {
      const still = calm();
      sparks.target.setSize(f.width, f.height);
      const noise = maker.noise;
      vapour.show(maker.cloud, noise && { data: noise, size: maker.noiseSize });
      sight.move(f.camera, f.view.distance, vapour.half.value);
      // In steps, so that coming closer does not make a new picture for every frame.
      const close = Math.round(sight.within.value * 4) / 4;
      vapour.resize(f.width, f.height, spend.part * effort * (1 - (1 - CLOSE[level]) * close));
      pixel.value = (2 * sight.lens.value.y) / f.height;

      if (f.changed) {
        tints = f.nodes.map((n) => tint(n.colour));
        const now = stateKey(f.nodes);
        if (now !== asked) {
          asked = now;
          const all = seeds(f.nodes);
          const { sun } = AIR[mode];
          maker.ask({
            key: shapeKey(all),
            grid: spend.grid,
            glowGrid: spend.glow,
            sun: { x: sun.x, y: sun.y, z: sun.z },
            seeds: all,
          });
        }
      }
      if (f.changed || f.moved) {
        wells.aim(pulls(f));
        drift = DRIFT;
      } else drift = Math.max(0, drift - f.step);
      const gathering = wells.moving;
      wells.pass(still ? Infinity : f.step);
      if (f.changed || gathering || wells.moving)
        sparks.write(f, tints, (id) => wells.strength(id));
      if (!still) vapour.time.value += f.step;

      vapour.draw(renderer, {
        busy: f.changed || f.moved || gathering || wells.moving,
        drifting: !still,
        calm: still,
        step: f.step,
      });
      sparks.draw(renderer, f.camera);
      cloud.value = vapour.result;
      last.draw(renderer, null);
    },
    dispose: () => bin.empty(),
  };
}

export const theme = painted({
  shell: 0.35,
  css: {
    dark: {
      "--space": "#0b0c14",
      "--label-bg": "rgb(7 9 20 / 0.72)",
      "--label-bg-area": "rgb(7 9 20 / 0.82)",
    },
    light: {
      "--space": "#8fb3d9",
      "--label-bg": "rgb(250 251 253 / 0.84)",
      "--label-bg-area": "rgb(250 251 253 / 0.92)",
    },
  },
  paint,
});
