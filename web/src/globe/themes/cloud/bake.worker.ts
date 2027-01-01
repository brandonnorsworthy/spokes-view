// Makes the cloud away from the page, so changing the tree never holds up a frame.
import type { Vec3 } from "../../layout3d";
import { bake, type Bake } from "./bake";
import { heap, type Seed } from "./heap";
import { billows } from "./noise";

export interface Order {
  key: number;
  grid: number;
  glowGrid: number;
  sun: Vec3;
  seeds: readonly Seed[];
}
export interface Baked extends Bake {
  key: number;
  grid: number;
  glowGrid: number;
  half: number;
}
export type Ask = { noise: number } | Order;
export type Answer = { noise: Uint8Array<ArrayBuffer> } | Baked;

/** The page's own types do not know a worker's side of things. */
interface WorkerSide {
  onmessage: ((e: MessageEvent<Ask>) => void) | null;
  postMessage: (answer: Answer, given: Transferable[]) => void;
}

export function make({ key, grid, glowGrid, sun, seeds }: Order): Baked {
  const { half, puffs, wisps, lamps } = heap(seeds);
  return {
    key,
    grid,
    glowGrid,
    half,
    ...bake(grid, glowGrid, half, puffs, wisps, lamps, sun),
  };
}

const side = self as unknown as WorkerSide;
side.onmessage = ({ data }) => {
  if ("noise" in data) {
    const noise = billows(data.noise);
    side.postMessage({ noise }, [noise.buffer]);
    return;
  }
  const baked = make(data);
  side.postMessage(baked, [baked.shape.buffer, baked.glow.buffer]);
};
