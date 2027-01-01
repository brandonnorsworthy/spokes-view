// Has the cloud made by a worker, one at a time and always the newest wish, and keeps the last one
// of each mode, so coming back to the theme shows it at once.
import type { Mode } from "..";
import type { Answer, Ask, Baked, Order } from "./bake.worker";

const NOISE = 64;
let noise: Uint8Array<ArrayBuffer> | null = null;
const kept = new Map<Mode, Baked>();

export class Maker {
  readonly noiseSize = NOISE;
  private readonly worker = new Worker(new URL("./bake.worker.ts", import.meta.url), {
    type: "module",
  });
  private busy = false;
  private next: Order | null = null;
  private wanted = "";

  constructor(
    private readonly mode: Mode,
    /** Something new is there. */
    private readonly onDone: () => void,
  ) {
    this.worker.onmessage = ({ data }: MessageEvent<Answer>) => {
      if ("noise" in data) noise = data.noise;
      else {
        this.busy = false;
        kept.set(this.mode, data);
        if (this.next) this.send(this.next);
      }
      this.onDone();
    };
    this.worker.onerror = (e) => {
      // The points and lines stay; only the vapour is missing.
      console.error("3D globe: the cloud could not be made.", e.message);
      this.busy = false;
    };
    if (!noise) this.post({ noise: NOISE });
  }

  get noise(): Uint8Array<ArrayBuffer> | null {
    return noise;
  }

  /** The newest cloud there is, which may be the one of a moment ago. */
  get cloud(): Baked | null {
    return kept.get(this.mode) ?? null;
  }

  ask(order: Order): void {
    const name = `${String(order.key)}-${String(order.grid)}`;
    if (name === this.wanted) return;
    this.wanted = name;
    const old = this.cloud;
    this.next = null;
    // One made finer for another level will do.
    if (old?.key === order.key && old.grid >= order.grid) return;
    if (this.busy) this.next = order;
    else this.send(order);
  }

  private send(order: Order): void {
    this.next = null;
    this.busy = true;
    this.post(order);
  }

  private post(ask: Ask): void {
    this.worker.postMessage(ask);
  }

  dispose(): void {
    this.worker.terminate();
  }
}
