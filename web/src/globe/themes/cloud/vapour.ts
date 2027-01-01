// The cloud itself: one body of vapour, walked through by every ray. Its shape, the sunlight and
// the lamps' light come from 3D pictures (bake.ts). The walk runs at a part of the resolution and
// is built up over frames into a full one, which is also how a new cloud takes over from the old.
import {
  Data3DTexture,
  LinearFilter,
  RepeatWrapping,
  RGBAFormat,
  UnsignedByteType,
  Vector3,
  type Node,
  type Texture,
  type WebGPURenderer,
} from "three/webgpu";
import {
  Break,
  exp,
  float,
  Fn,
  If,
  interleavedGradientNoise,
  Loop,
  mix,
  screenCoordinate,
  screenUV,
  smoothstep,
  texture,
  texture3D,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { Mode } from "..";
import type { Level } from "../../quality";
import { Bin, Pass, picture, type F, type V3 } from "../kit";
import { FAR } from "./bake";
import type { Baked } from "./bake.worker";
import { MOST } from "./noise";
import type { Sight } from "./sight";
import type { Wells } from "./wells";

interface Air {
  sun: Vector3;
  sunlight: readonly number[];
  sky: readonly number[];
  ground: readonly number[];
  /** Strength of the lamps in the vapour. */
  lamps: number;
  /** How much of an area's colour its vapour takes. */
  dye: number;
  thick: number;
}
export const AIR: Record<Mode, Air> = {
  light: {
    sun: new Vector3(-0.74, 0.62, 0.26).normalize(),
    sunlight: [2.5, 2.2, 1.78],
    sky: [0.15, 0.235, 0.43],
    ground: [0.16, 0.085, 0.13],
    lamps: 0.3,
    dye: 0.5,
    thick: 3.6,
  },
  dark: {
    sun: new Vector3(-0.72, 0.5, -0.5).normalize(),
    sunlight: [0.62, 0.21, 0.13],
    sky: [0.011, 0.016, 0.042],
    ground: [0.006, 0.0035, 0.011],
    lamps: 1.5,
    dye: 0.5,
    thick: 3.4,
  },
};

/** What a level spends: part of the full resolution, steps a ray takes, and the pictures' sizes. */
export const SPEND: Record<Level, { part: number; steps: number; grid: number; glow: number }> = {
  low: { part: 0.34, steps: 52, grid: 96, glow: 48 },
  medium: { part: 0.4, steps: 68, grid: 128, glow: 64 },
  high: { part: 0.6, steps: 96, grid: 160, glow: 80 },
  ultra: { part: 0.8, steps: 128, grid: 192, glow: 96 },
};

/** Nearer than this, as through an ordinary lens, no vapour shows. */
const CLEAR = 0.5;

/** Seconds a new cloud takes to replace the one before. */
const FADE = 1.1;

const c3 = (v: readonly number[]): V3 => vec3(v[0] ?? 0, v[1] ?? 0, v[2] ?? 0);

function block(data: Uint8Array<ArrayBuffer>, n: number, tile: boolean): Data3DTexture {
  const t = new Data3DTexture(data, n, n, n);
  t.format = RGBAFormat;
  t.type = UnsignedByteType;
  t.minFilter = t.magFilter = LinearFilter;
  if (tile) t.wrapS = t.wrapT = t.wrapR = RepeatWrapping;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

/** A 3D picture that can be replaced, with everything that reads it following along. */
class Block {
  private map: Data3DTexture;
  private readonly node;

  constructor(private readonly tile: boolean) {
    this.map = block(new Uint8Array(4), 1, tile);
    this.node = texture3D(this.map);
  }

  put(data: Uint8Array<ArrayBuffer>, n: number): void {
    if (this.map.image.width === n) {
      this.map.image.data = data;
      this.map.needsUpdate = true;
      return;
    }
    this.map.dispose();
    this.map = block(data, n, this.tile);
    this.node.value = this.map;
  }

  at(place: V3): Node<"vec4"> {
    return this.node.sample(place).level(float(0));
  }

  dispose(): void {
    this.map.dispose();
  }
}

const halton = (i: number, base: number): number => {
  let [f, r] = [1, 0];
  for (let k = i; k > 0; k = Math.floor(k / base)) {
    f /= base;
    r += f * (k % base);
  }
  return r;
};

export class Vapour {
  private readonly bin = new Bin();
  private readonly air: Air;
  private readonly shape = this.bin.keep(new Block(false));
  private readonly glow = this.bin.keep(new Block(false));
  private readonly noise = this.bin.keep(new Block(true));
  /** Half the side of the box the cloud is in, and the size of a voxel. */
  readonly half = uniform(10);
  private readonly cell = uniform(0.1);
  private readonly there = uniform(0);
  /** Seconds of drifting so far. */
  readonly time = uniform(0);
  private readonly jitter = uniform(new Vector3());
  private readonly lowPixel = uniform(new Vector3());
  private readonly blend = uniform(1);
  /** How far an old frame may be from what is seen now. */
  private readonly trust = uniform(1);

  private readonly low = this.bin.keep(picture());
  private targets = [this.bin.keep(picture()), this.bin.keep(picture())] as const;
  private readonly old = texture(this.targets[0].texture);
  private readonly walking: Pass;
  private readonly folding: Pass;
  private shown: Baked | null = null;
  private noisy = false;
  private count = 0;
  private fresh = true;
  private fading = 0;
  private size = "";

  constructor(
    private readonly mode: Mode,
    private readonly steps: number,
    private readonly sight: Sight,
    private readonly wells: Wells,
  ) {
    this.air = AIR[mode];
    this.walking = this.bin.keep(new Pass(this.walk()));
    this.folding = this.bin.keep(new Pass(this.fold()));
  }

  get result(): Texture {
    return this.targets[0].texture;
  }

  get moving(): boolean {
    return this.fading > 0;
  }

  /** Shows a newly made cloud, coming through the old one unless `at once`. */
  show(baked: Baked | null, noise: { data: Uint8Array<ArrayBuffer>; size: number } | null): void {
    if (noise && !this.noisy) {
      this.noise.put(noise.data, noise.size);
      this.noisy = true;
    }
    if (!baked || !this.noisy || baked === this.shown) return;
    this.shown = baked;
    this.shape.put(baked.shape, baked.grid);
    this.glow.put(baked.glow, baked.glowGrid);
    this.half.value = baked.half;
    this.cell.value = (2 * baked.half) / baked.grid;
    this.there.value = 1;
    this.fading = FADE;
  }

  /** The walk's own size may change at any time: what was built up is kept, at the full size. */
  resize(width: number, height: number, part: number): void {
    const [lw, lh] = [
      Math.max(1, Math.floor(width * part)),
      Math.max(1, Math.floor(height * part)),
    ];
    this.low.setSize(lw, lh);
    this.lowPixel.value.set(1 / lw, 1 / lh, 0);
    const size = [width, height].join();
    if (size === this.size) return;
    this.size = size;
    for (const t of this.targets) t.setSize(width, height);
    this.fresh = true;
  }

  draw(
    renderer: WebGPURenderer,
    on: { busy: boolean; drifting: boolean; calm: boolean; step: number },
  ): void {
    if (this.fading > 0 && on.calm) {
      this.fading = 0;
      this.fresh = true;
    }
    if (this.fresh) this.count = 0;
    else if (on.busy || this.fading > 0) this.count = Math.min(this.count, 5);
    this.count += 1;
    const k = this.count % 32;
    this.jitter.value.set(
      (halton(k + 1, 2) - 0.5) * this.lowPixel.value.x,
      (halton(k + 1, 3) - 0.5) * this.lowPixel.value.y,
      this.count % 64,
    );
    // Standing still it becomes a plain average; moving, old frames fade and are kept in bounds.
    this.blend.value = this.fresh
      ? 1
      : this.fading > 0
        ? Math.max(0.05, 1 - Math.exp(-on.step * 4.5))
        : Math.max(1 / this.count, on.busy ? 0.16 : on.drifting ? 0.05 : 1 / 96);
    // At rest nothing old is wrong, and bounds taken from a few rough pixels would only print them.
    const still = !on.busy && this.count > 8;
    this.trust.value = this.fading > 0 || (still && !on.drifting) ? 60 : on.busy ? 0.3 : 3;
    this.fresh = false;
    this.fading = Math.max(0, this.fading - on.step);

    this.walking.draw(renderer, this.low);
    const [from, to] = this.targets;
    this.old.value = from.texture;
    this.folding.draw(renderer, to);
    this.targets = [to, from];
  }

  dispose(): void {
    this.bin.empty();
  }

  private place(p: V3): V3 {
    return p.div(this.half.mul(2)).add(0.5);
  }

  /**
   * What lies behind: weather, not space. It is laid out by the picture, as through a much wider
   * lens, so there is a whole evening behind the cloud and not one patch of it.
   */
  private sky(uv: Node<"vec2">): V3 {
    const { sun } = this.air;
    const { right, up, back, lens } = this.sight;
    const tall = lens.y.max(0.42);
    const d = right
      .mul(uv.x.mul(2).sub(1).mul(tall).mul(lens.x.div(lens.y)))
      .add(up.mul(uv.y.mul(-2).add(1).mul(tall)))
      .sub(back)
      .normalize();
    const h = mix(float(0.7), float(0.2), uv.y).sub(back.y.mul(0.12));
    const toSun = d
      .dot(vec3(sun.x, sun.y, sun.z))
      .mul(0.5)
      .add(0.5);
    if (this.mode === "dark") {
      const low = mix(
        c3([0.024, 0.0115, 0.02]),
        c3([0.0085, 0.0095, 0.025]),
        smoothstep(0.2, 0.47, h),
      );
      return mix(low, c3([0.004, 0.0055, 0.016]), smoothstep(0.55, 1, h)).add(
        c3([0.1, 0.034, 0.022]).mul(toSun.pow(6)).mul(0.3),
      );
    }
    const low = mix(c3([0.88, 0.55, 0.42]), c3([0.33, 0.53, 0.78]), smoothstep(0.32, 0.56, h));
    return mix(low, c3([0.07, 0.22, 0.56]), smoothstep(0.48, 0.9, h)).add(
      c3([0.3, 0.22, 0.12]).mul(toSun.pow(6)).mul(0.6),
    );
  }

  private wind(): V3 {
    return vec3(this.time.mul(0.012), this.time.mul(-0.006), this.time.mul(0.009));
  }

  /**
   * How thick the vapour is, from its rough shape and the billows carved into it. `bare` carves
   * deeper, so that close up clouds part into separate banks instead of turning into fog.
   *
   * Most of what a ray passes close up is carved away. Each billow is only looked up while there
   * could still be vapour with the thickest ones yet to come, which changes nothing in the result.
   */
  private carved(rough: F, q: V3, close: { seen: F; bare: F } | null): F {
    const some = (base: F, lump: F) => base.add(lump.mul(0.95)).greaterThan(0.75);
    return Fn(() => {
      const wind = this.wind();
      const body = float(0).toVar();
      const base = (
        close ? mix(rough, rough.min(1), close.bare).sub(close.bare.mul(0.5)) : rough
      ).toVar();
      const fill = (lump: F): void => {
        body.assign(base.sub(lump.oneMinus().mul(0.95).sub(0.2)).mul(1.55).clamp(0, 1));
      };
      // The thinner it is the more the small billows tear at it.
      const torn = close
        ? rough.oneMinus().clamp(0, 1).mul(0.34).add(0.1).add(close.bare.mul(0.2)).toVar()
        : float(0);
      const fine = close
        ? torn.mul(smoothstep(11, 3, close.seen).mul(0.6).add(0.7)).toVar()
        : float(0);
      const finest = close
        ? torn
            .mul(smoothstep(4.5, 1.5, close.seen))
            .mul(0.55)
            .toVar()
        : float(0);
      const most = MOST.small - 0.45;
      If(some(base, fine.add(finest).mul(most).add(MOST.big)), () => {
        const big = this.noise.at(q.mul(0.17).add(wind)).r;
        const mid = this.noise.at(q.mul(0.47).sub(wind.mul(1.7))).r;
        const lump = big.mul(0.5).add(mid.mul(0.5)).toVar();
        if (!close) {
          fill(lump);
          return;
        }
        If(some(base, lump.add(fine.add(finest).mul(most))), () => {
          const small = this.noise.at(q.mul(1.5).add(wind.mul(3))).g;
          lump.addAssign(small.sub(0.45).mul(fine));
          If(finest.greaterThan(0).and(some(base, lump.add(finest.mul(most)))), () => {
            const tiny = this.noise.at(q.mul(4.3).sub(wind.mul(5))).g;
            lump.addAssign(tiny.sub(0.45).mul(finest));
          });
          fill(lump);
        });
      });
      return body.mul(body).mul(float(3).sub(body.mul(2)));
    })();
  }

  /** How much of a light at `p` gets through to the eye (for the vertex stage). */
  veil(p: V3): F {
    const { sight } = this;
    return Fn(() => {
      const toEye = sight.eye.sub(p);
      const long = toEye.length().toVar();
      const d = toEye.div(long).toVar();
      const sum = float(0).toVar();
      let s = 0.12;
      for (let i = 0; i < 9; i++) {
        const gap = s * 0.55;
        const on = float(s).min(long);
        const there = this.shape
          .at(this.place(p.add(d.mul(on))))
          .r.mul(2)
          .sub(0.42)
          .clamp(0, 1);
        sum.addAssign(there.mul(gap).mul(sight.bare(long.sub(on)).mul(0.8).oneMinus()));
        s += gap * 1.25;
      }
      return exp(sum.mul(this.there).mul(-this.air.thick * 0.5));
    })();
  }

  private walk(): Node<"vec4"> {
    const { air, sight, wells, half } = this;
    const dark = this.mode === "dark";
    const sun = vec3(air.sun.x, air.sun.y, air.sun.z);
    return Fn(() => {
      const { eye } = sight;
      const uv = screenUV.add(this.jitter.xy).toVar();
      const way = sight.ray(uv).toVar();
      const dir = way.normalize().toVar();
      const stretch = way.length();
      const ahead = this.sky(uv).toVar();
      // Where the ray is inside the ball that holds all vapour.
      const b = eye.dot(dir);
      const inside = b
        .mul(b)
        .sub(eye.dot(eye).sub(half.mul(half)))
        .toVar();
      const t = b.negate().sub(inside.max(0).sqrt()).max(0.25).toVar();
      const end = b.negate().add(inside.max(0).sqrt()).toVar();
      const light = vec3(0).toVar();
      const clear = float(1).toVar();
      const relief = float(1).toVar();
      const deep = float(0).toVar();
      const seen = float(0).toVar();
      const shake = interleavedGradientNoise(
        screenCoordinate.xy.add(this.jitter.z.mul(5.588)),
      ).toVar();

      // Sunlight scattered toward the eye: strongest looking into the sun (silver edges).
      const mu = dir.dot(sun);
      const lobe = (g: number): F =>
        float((1 - g * g) * 0.5).div(
          float(1 + g * g)
            .sub(mu.mul(2 * g))
            .pow(1.5),
        );
      const phase = lobe(0.62).mul(0.62).add(lobe(-0.25).mul(0.5)).add(0.62).toVar();
      const haze0 = eye.length().sub(half.mul(0.8)).toVar();

      If(inside.greaterThan(0).and(this.there.greaterThan(0.5)), () => {
        t.addAssign(shake.mul(0.24));
        // In the vapour the first steps are in front of where any shows: they are taken at once.
        const stride0 = (0.05 * 84) / this.steps;
        const spent = float(0).toVar();
        If(this.shape.at(this.place(eye.add(dir.mul(t)))).r.greaterThan(0.02), () => {
          spent.assign(sight.away(float(CLEAR)).sub(t).div(stride0).floor().max(0));
          t.addAssign(spent.mul(stride0));
        });
        Loop(this.steps, () => {
          If(
            t.greaterThan(end).or(clear.lessThan(0.02)).or(spent.greaterThanEqual(this.steps)),
            () => {
              Break();
            },
          );
          spent.addAssign(1);
          const p = eye.add(dir.mul(t)).toVar();
          const from = wells.from(p).toVar();
          const at = this.place(from).toVar();
          const well = wells.gathered(p, (q) => this.noise.at(q).r).toVar();
          const shape = this.shape.at(at).toVar();
          const near = sight.near(t).toVar();
          const stride = near
            .mul(0.0066)
            .clamp(0.05, 0.19)
            .mul(84 / this.steps)
            // What lies behind much vapour hardly shows: it needs fewer steps.
            .mul(clear.oneMinus().mul(1.1).add(1))
            .toVar();
          If(shape.r.greaterThan(0.02).or(well.y.greaterThan(0.01)), () => {
            const bare = sight.bare(t).toVar();
            const d = float(0).toVar();
            // Right in front of the eye there is none at all.
            If(near.greaterThan(CLEAR), () => {
              d.assign(this.carved(shape.r.mul(2), from, { seen: near, bare }).mul(well.x));
              If(well.y.greaterThan(0), () => {
                const wisp = this.noise.at(from.mul(0.8).add(this.wind()));
                const rag = wisp.r.mul(1.5).add(wisp.g.mul(0.7)).sub(0.42).clamp(0.03, 1);
                d.addAssign(well.y.mul(rag));
              });
              d.mulAssign(smoothstep(CLEAR, 3.4, near));
              // A ray that runs out of steps ends softly: cut off, its neighbours would show as a mesh.
              d.mulAssign(smoothstep(this.steps, this.steps * 0.88, spent));
            });
            If(d.greaterThan(0.01), () => {
              const glow = this.glow.at(at).rgb.toVar();
              // Steeper than it was baked: bright round each light, and dark between them.
              const lamp = glow.mul(glow).mul(2).toVar();
              const peak = lamp.r.max(lamp.g).max(lamp.b).toVar();
              const hue = lamp.div(peak.max(0.004)).toVar();
              // A short look toward the sun gives every billow a lit and a shaded side.
              If(clear.greaterThan(0.22), () => {
                const q = from.add(sun.mul(0.36)).toVar();
                const shadow = this.carved(this.shape.at(this.place(q)).r.mul(2), q, null);
                relief.assign(exp(shadow.mul(-1.7)));
              });
              const through = shape.g.pow(2.6).mul(0.8).add(shape.g.pow(0.7).mul(0.2));
              const sunny = c3(air.sunlight).mul(through).mul(relief).mul(phase).toVar();
              const open = shape.b.pow(1.2).mul(relief.mul(0.45).add(0.55));
              // The area's colour lives in the shade and the glow; sunlit vapour stays near white.
              const shade = c3(air.sky)
                .mul(open)
                .add(c3(air.ground).mul(shape.b.oneMinus().mul(0.5).add(0.5)));
              // Among the clouds the lamps would flood everything: they light what is near them.
              // Where there are many the light rolls off, and the folds keep their shade in it.
              const sum = dark ? peak.mul(peak.mul(3).add(0.02)) : peak.mul(1.3);
              const fold = relief.mul(0.75).add(shape.b.mul(0.35)).add(0.06);
              const lamps = hue
                .mul(sum.div(sum.mul(dark ? 1.15 : 0.6).add(1)))
                .mul(mix(vec3(1), hue, smoothstep(0.3, 1.3, peak).mul(0.6)))
                .mul(air.lamps)
                .mul(mix(float(1), fold, bare.max(smoothstep(0.15, 0.7, peak))));
              const lit = sunny
                .mul(mix(vec3(1), hue, air.dye * 0.35))
                .add(shade.mul(mix(vec3(1), hue.mul(1.25), air.dye * 1.5)))
                .add(lamps)
                .toVar();
              If(wells.pulling.greaterThan(0.5), () => {
                lit.assign(wells.lit(p, lit, sunny.g, dark));
              });
              // Far vapour takes on the colour of the air.
              const haze = exp(sight.near(t.sub(haze0).max(0)).mul(dark ? -0.034 : -0.05));
              const stop = exp(d.mul(stride).mul(-air.thick)).toVar();
              const part = clear.mul(stop.oneMinus()).toVar();
              light.addAssign(mix(ahead, lit, haze).mul(part));
              deep.addAssign(t.mul(part));
              seen.addAssign(part);
              clear.mulAssign(stop);
            });
            t.addAssign(stride);
          }).Else(() => {
            const leap = wells.stopAt(p, shape.a.mul(this.cell).mul(FAR * 0.92));
            // Uneven leaps, so that no two rays meet a bank at the same steps.
            t.addAssign(leap.mul(shake.mul(0.3).add(0.7)).max(stride));
          });
        });
      });
      const depth = seen.greaterThan(0.02).select(deep.div(seen.max(0.001)), float(eye.length()));
      return vec4(light.add(ahead.mul(clear)), depth.div(stretch));
    })();
  }

  /** Each frame's walk, a fraction of a pixel apart, is folded into what the earlier ones saw. */
  private fold(): Node<"vec4"> {
    const { sight, lowPixel } = this;
    const low = texture(this.low.texture);
    return Fn(() => {
      const from = screenUV.sub(this.jitter.xy);
      const now = low.sample(from).toVar();
      const least = now.toVar();
      const most = now.toVar();
      for (const [x, y] of [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
        [-1, -1],
        [1, 1],
        [1, -1],
        [-1, 1],
      ] as const) {
        const n = low.sample(from.add(vec2(lowPixel.x.mul(x), lowPixel.y.mul(y)))).toVar();
        least.assign(least.min(n));
        most.assign(most.max(n));
      }
      const p = sight.eye.add(sight.ray(screenUV).mul(now.a)).sub(sight.eye0);
      const z = p.dot(sight.back0).negate();
      const was = vec2(
        p.dot(sight.right0).div(z).div(sight.lens.x).mul(0.5).add(0.5),
        p.dot(sight.up0).div(z).div(sight.lens.y).mul(-0.5).add(0.5),
      ).toVar();
      // While a new cloud comes in, anything goes.
      const spread = most.sub(least).mul(this.trust).add(this.trust.sub(3).max(0));
      const before = this.old.sample(was).clamp(least.sub(spread), most.add(spread));
      const gone = was.x
        .lessThan(0)
        .or(was.y.lessThan(0))
        .or(was.x.greaterThan(1))
        .or(was.y.greaterThan(1));
      return mix(before, now, gone.select(float(1), this.blend));
    })();
  }
}
