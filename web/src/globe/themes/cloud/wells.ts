// Gravity: what a node that is pointed at does to the vapour round it. The space is wound up and
// drawn in, streams of it run inward along a spiral, and in the middle it packs into a bright knot.
import { Vector4, type Color, type UniformNode } from "three/webgpu";
import { atan, exp, float, Fn, If, mix, smoothstep, uniform, vec2, vec3 } from "three/tsl";
import type { F, V3 } from "../kit";
import type { Sight } from "./sight";

const WELLS = 3;
/** How fast it gathers and lets go, per second. */
const IN = 2.1;
const OUT = 1.7;

export interface Pull {
  /** 0 to 1: how much it should pull. */
  goal: number;
  x: number;
  y: number;
  z: number;
  /** How far it reaches. */
  reach: number;
  colour: Color;
}

interface Well {
  /** Middle and strength. */
  at: UniformNode<"vec4", Vector4>;
  /** Colour and reach. */
  hue: UniformNode<"vec4", Vector4>;
}

export class Wells {
  private readonly wells: Well[] = Array.from({ length: WELLS }, () => ({
    at: uniform(new Vector4(0, 0, 0, 0)),
    hue: uniform(new Vector4(0, 0, 0, 1)),
  }));
  /** 1 while any node is gathering. */
  readonly pulling = uniform(0);
  private readonly turn = uniform(0);
  private readonly flow = uniform(0);
  private readonly held = new Map<number, Pull & { now: number }>();
  /** Whether one of them is still gathering or letting go. */
  moving = false;

  constructor(private readonly sight: Sight) {}

  /** The nodes that pull right now, by id; those left out let go. */
  aim(pulls: ReadonlyMap<number, Pull>): void {
    for (const [id, w] of this.held) if (!pulls.has(id)) w.goal = 0;
    for (const [id, p] of pulls) this.held.set(id, { ...p, now: this.held.get(id)?.now ?? 0 });
  }

  /** Lets time pass; `step` may be Infinity. */
  pass(step: number): void {
    this.moving = false;
    for (const [id, w] of this.held) {
      const gap = w.goal - w.now;
      w.now =
        Math.abs(gap) < 0.004 ? w.goal : w.now + gap * (1 - Math.exp(-step * (gap > 0 ? IN : OUT)));
      if (w.now !== w.goal) this.moving = true;
      if (w.now <= 0.004 && w.goal === 0) this.held.delete(id);
    }
    const strongest = [...this.held.values()].sort((a, b) => b.now - a.now);
    this.wells.forEach((w, k) => {
      const on = strongest[k];
      if (!on) {
        w.at.value.w = 0;
        return;
      }
      w.at.value.set(on.x, on.y, on.z, on.now * on.now * (3 - 2 * on.now));
      w.hue.value.set(on.colour.r, on.colour.g, on.colour.b, on.reach);
    });
    this.pulling.value = strongest.length > 0 ? 1 : 0;
    if (strongest.length > 0 && Number.isFinite(step)) {
      this.turn.value = (this.turn.value + step * 0.9) % (2 * Math.PI);
      this.flow.value = (this.flow.value + step * 0.75) % 64;
    }
  }

  /** How strongly a node pulls right now. */
  strength(id: number): number {
    return this.held.get(id)?.now ?? 0;
  }

  // Wells turn about an axis that leans toward the viewer, so their spiral is seen from above.
  private axis(): V3 {
    return this.sight.up.mul(0.62).add(this.sight.back.mul(0.785));
  }

  /** Where the vapour now at `p` came from. */
  from(p: V3): V3 {
    return Fn(() => {
      const q = vec3(p).toVar();
      If(this.pulling.greaterThan(0.5), () => {
        const axis = this.axis().toVar();
        for (const w of this.wells) {
          const d = q.sub(w.at.xyz).toVar();
          const f = d.length().div(w.hue.w).clamp(0, 1).oneMinus().pow(2).mul(w.at.w).toVar();
          If(f.greaterThan(0), () => {
            const angle = f.mul(4.6);
            const along = axis.mul(d.dot(axis)).toVar();
            const flat = d.sub(along).toVar();
            const turned = flat.mul(angle.cos()).add(axis.cross(flat).mul(angle.sin()));
            q.assign(w.at.xyz.add(turned.mul(f.mul(1.5).add(1))).add(along.mul(f.mul(2.4).add(1))));
          });
        }
      });
      return q;
    })();
  }

  /**
   * How much of the vapour at `p` is left (x) and how much new is packed there (y). A well clears a
   * pocket round its node, and a gap in front so it can be seen. `noise` gives lumps from 0 to 1.
   */
  gathered(p: V3, noise: (q: V3) => F) {
    return Fn(() => {
      const left = float(1).toVar();
      const more = float(0).toVar();
      If(this.pulling.greaterThan(0.5), () => {
        const axis = this.axis().toVar();
        const { right, eye } = this.sight;
        const across = axis.cross(right).toVar();
        for (const w of this.wells) {
          const s = w.at.w;
          If(s.greaterThan(0.001), () => {
            const d = p.sub(w.at.xyz).div(w.hue.w).toVar();
            const x = d.length().toVar();
            const sight = eye.sub(w.at.xyz).normalize().toVar();
            const ahead = d.dot(sight).toVar();
            const aside = d.sub(sight.mul(ahead)).length();
            const near = smoothstep(1.02, 0.66, x);
            const gap = smoothstep(0.95, 0.4, aside).mul(smoothstep(0, 0.4, ahead));
            left.mulAssign(near.max(gap.mul(0.95)).mul(s).oneMinus());
            If(x.lessThan(1), () => {
              const [u, v, h] = [d.dot(right), d.dot(across), d.dot(axis).toVar()];
              // The spiral is a thin sheet: above and below it there is nothing to work out.
              const sheet = exp(h.mul(h).mul(mix(float(-26), float(-70), s))).toVar();
              const spiral = float(0).toVar();
              If(sheet.greaterThan(0.002), () => {
                const round = atan(v, u).toVar();
                const deep = x.max(0.02).log().toVar();
                const wind = round.mul(2).add(deep.mul(5.2)).sub(this.turn.mul(2));
                // Two arms, wide and thin at first, and tighter as the knot takes them in.
                const arms = wind
                  .cos()
                  .mul(0.5)
                  .add(0.5)
                  .pow(4)
                  .mul(smoothstep(1, 0.6, x))
                  .mul(mix(float(2.6), float(1.9), s));
                // Strands that run down the same spiral, so the vapour is seen to stream in.
                const lane = round.add(deep.mul(2.6)).sub(this.turn);
                const strand = smoothstep(
                  0.42,
                  0.66,
                  noise(
                    vec3(
                      lane.cos().mul(0.42),
                      lane.sin().mul(0.42),
                      deep.mul(0.3).add(this.flow.mul(0.25)),
                    ),
                  ),
                )
                  .mul(smoothstep(1, 0.72, x))
                  .mul(2.2);
                spiral.assign(arms.add(strand).mul(sheet));
              });
              const tight = mix(float(0.46), float(0.2), s).toVar();
              const knot = smoothstep(tight, tight.mul(0.35), x.add(h.abs().mul(0.5))).mul(4);
              // As thick to look through however far it reaches.
              const thin = float(2).div(w.hue.w).min(1);
              more.addAssign(spiral.add(knot).mul(s.mul(1.7).min(1)).mul(thin));
            });
          });
        }
      });
      return vec2(left, more);
    })();
  }

  /** Shortens a leap of the walk so that it lands on a well's rim, not past it. */
  stopAt(p: V3, leap: F): F {
    return this.wells.reduce<F>(
      (l, w) =>
        w.at.w.greaterThan(0.001).select(l.min(p.sub(w.at.xyz).length().sub(w.hue.w).max(0.05)), l),
      leap,
    );
  }

  /**
   * The light in the vapour at `p`. What gathers takes the node's own colour, deep at the rim and
   * hot in the middle; the rest of the cloud dims, most of all right behind it, so it stands out.
   */
  lit(p: V3, lit: V3, sunny: F, dark: boolean): V3 {
    return Fn(() => {
      const out = vec3(lit).toVar();
      for (const w of this.wells) {
        If(w.at.w.greaterThan(0.001), () => {
          const d = p.sub(w.at.xyz).div(w.hue.w).toVar();
          const r = d.length().toVar();
          const sight = this.sight.eye.sub(w.at.xyz).normalize();
          const ahead = d.dot(sight).toVar();
          const aside = d.sub(sight.mul(ahead)).length();
          const behind = smoothstep(1.25, 0.55, aside).mul(smoothstep(0.1, -0.5, ahead));
          out.mulAssign(
            behind
              .mul(dark ? 0.86 : 0.72)
              .max(dark ? 0.3 : 0.12)
              .mul(w.at.w)
              .oneMinus(),
          );
          const own = smoothstep(0.98, 0.4, r)
            .mul(w.at.w)
            .mul(dark ? 0.92 : 0.94);
          const body = w.hue.rgb.mul(sunny.mul(dark ? 0.9 : 0.34).add(dark ? 0.55 : 0.24));
          const heart = mix(w.hue.rgb, vec3(1, 0.95, 0.88), exp(r.mul(r).mul(-70)).mul(0.6));
          const shine = exp(r.mul(r).mul(-60))
            .mul(dark ? 8 : 4)
            .add(exp(r.mul(r).mul(-6)).mul(dark ? 1.1 : 0.14));
          out.assign(mix(out, body, own).add(heart.mul(w.at.w).mul(shine)));
        });
      }
      return out;
    })();
  }
}
