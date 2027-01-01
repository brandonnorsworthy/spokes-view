// What a replay lights up, over the globe and the same in every theme: the branch down to each change,
// a soft light and a ring on it. It is short-lived, so it has a canvas of its own, which is only on
// the page while something is lit; what stays round a node is in badges.ts.
import type { Lit } from "./glows";
import type { Vec3 } from "./layout3d";
import type { Drawn } from "./picking";
import type { Mode } from "./themes";

/** Colours the marks use, read from the page. */
export interface MarkColours {
  /** By change. */
  glows: Readonly<Record<string, string>>;
  priority: readonly string[];
  next: string;
  alert: string;
  muted: string;
  busy: string;
  background: string;
}

/** A straight piece of a lit branch, in page pixels. */
export interface Lane {
  from: Pick<Vec3, "x" | "y">;
  to: Pick<Vec3, "x" | "y">;
  colour: string;
  light: number;
  /** Of the newest step. */
  steady: boolean;
}

export interface Spark {
  at: Drawn;
  lit: Lit;
  body: number;
  /** Fainter behind the core. */
  light: number;
}

export interface Scene {
  lanes: readonly Lane[];
  sparks: readonly Spark[];
}

const ROUND = 2 * Math.PI;
/** Side of the picture a soft light is kept in. */
const SOFT = 128;
const MOST_WAVES = 8;

export class Marks {
  readonly canvas = document.createElement("canvas");
  private readonly pen: CanvasRenderingContext2D | null;
  private readonly soft = new Map<string, HTMLCanvasElement>();
  private colours: MarkColours | null = null;
  private mode: Mode = "dark";
  private size = { width: 0, height: 0 };

  constructor() {
    this.canvas.className = "globe-marks";
    this.canvas.hidden = true;
    this.pen = this.canvas.getContext("2d");
  }

  dress(colours: MarkColours, mode: Mode): void {
    this.colours = colours;
    this.mode = mode;
    this.soft.clear();
  }

  resize(width: number, height: number): void {
    this.size = { width, height };
  }

  draw({ lanes, sparks }: Scene): void {
    const { pen, colours } = this;
    if (!pen || !colours) return;
    // A canvas on the page costs time on every frame, even an empty one.
    const lit = lanes.length + sparks.length > 0;
    if (this.canvas.hidden === lit) this.canvas.hidden = !lit;
    if (!lit) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const [width, height] = [this.size.width * ratio, this.size.height * ratio].map(Math.round);
    // Setting the size clears it too.
    this.canvas.width = width ?? 0;
    this.canvas.height = height ?? 0;
    pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    // Light adds up on a dark picture; on a light one it would vanish, so there it is ink.
    pen.globalCompositeOperation = this.mode === "dark" ? "lighter" : "source-over";
    for (const lane of lanes) this.lane(pen, lane);
    // Where a step changed many, a widening ring on each would only be a tangle.
    const waves = sparks.length <= MOST_WAVES;
    for (const spark of sparks) this.spark(pen, spark, colours, waves);
  }

  private stroke(pen: CanvasRenderingContext2D, width: number, alpha: number): void {
    if (alpha < 0.01) return;
    pen.lineWidth = width;
    pen.globalAlpha = Math.min(1, alpha);
    pen.stroke();
  }

  private lane(pen: CanvasRenderingContext2D, { from, to, colour, light, steady }: Lane): void {
    const dark = this.mode === "dark";
    pen.strokeStyle = colour;
    pen.lineCap = "round";
    pen.beginPath();
    pen.moveTo(from.x, from.y);
    pen.lineTo(to.x, to.y);
    this.stroke(pen, 14, light * (dark ? 0.07 : 0.1));
    this.stroke(pen, 6, light * (dark ? 0.16 : 0.14));
    this.stroke(pen, 1.6, Math.max(light, steady ? 0.6 : 0));
  }

  private spark(
    pen: CanvasRenderingContext2D,
    { at, lit, body, light }: Spark,
    colours: MarkColours,
    waves: boolean,
  ): void {
    const colour = colours.glows[lit.change] ?? colours.muted;
    const wide = Math.max(body + 16, 30);
    if (lit.halo > 0.01) {
      const r = wide * lit.spread;
      pen.globalAlpha = lit.halo * light * (this.mode === "dark" ? 0.7 : 0.55);
      pen.drawImage(this.softLight(colour), at.x - r, at.y - r, 2 * r, 2 * r);
    }
    pen.strokeStyle = colour;
    const ring = (r: number): void => {
      pen.beginPath();
      pen.arc(at.x, at.y, r, 0, ROUND);
    };
    if (waves && lit.wave > 0.01) {
      ring(Math.max(body, wide * 0.45) * lit.reach);
      this.stroke(pen, 1.5, lit.wave * light);
    }
    if (lit.newest) {
      ring(Math.max(body + 4, 7));
      this.stroke(pen, 5, 0.2 * light);
      this.stroke(pen, 1.8, light);
    }
  }

  private softLight(colour: string): HTMLCanvasElement {
    let made = this.soft.get(colour);
    if (made) return made;
    made = document.createElement("canvas");
    made.width = made.height = SOFT;
    const pen = made.getContext("2d");
    if (pen) {
      const half = SOFT / 2;
      // The colour everywhere, cut out by a fading disc: a colour that fades to "transparent" greys.
      const fade = pen.createRadialGradient(half, half, 0, half, half, half);
      for (const [at, alpha] of [
        [0, 1],
        [0.2, 0.62],
        [0.45, 0.24],
        [0.72, 0.06],
        [1, 0],
      ] as const)
        fade.addColorStop(at, `rgb(0 0 0 / ${String(alpha)})`);
      pen.fillStyle = fade;
      pen.fillRect(0, 0, SOFT, SOFT);
      pen.globalCompositeOperation = "source-in";
      pen.fillStyle = colour;
      pen.fillRect(0, 0, SOFT, SOFT);
    }
    this.soft.set(colour, made);
    return made;
  }
}
