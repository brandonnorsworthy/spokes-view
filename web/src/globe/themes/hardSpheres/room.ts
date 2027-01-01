// The studio the balls are in: what shines in them, what lights them, and what is behind them.
import {
  DataTexture,
  LinearFilter,
  RGBAFormat,
  Vector3,
  type PerspectiveCamera,
} from "three/webgpu";
import { exp, float, mix, screenUV, smoothstep, texture, uniform, vec3 } from "three/tsl";
import type { F, V3 } from "../kit";
import { floorShadow, type Ball } from "./surroundings";

const FLOOR_GRID = 128;
/** Half the height of the room's picture at distance 1. */
const ROOM_LENS = 0.6;
const c3 = (r: number, g: number, b: number): V3 => vec3(r, g, b);

export class Room {
  /** Where the lamp is. */
  readonly key: Vector3;
  readonly sun: V3;
  readonly keyLight: V3;
  readonly eye = uniform(new Vector3());
  readonly right = uniform(new Vector3());
  readonly up = uniform(new Vector3());
  private readonly back = uniform(new Vector3());
  private readonly lens = uniform(new Vector3(1, 1, 0));
  private readonly stood = uniform(new Vector3());
  private readonly floorY = uniform(-13);
  private readonly spread = uniform(25);
  private readonly floorMap = new DataTexture(
    new Uint8Array(FLOOR_GRID * FLOOR_GRID * 4).fill(255),
    FLOOR_GRID,
    FLOOR_GRID,
    RGBAFormat,
  );
  private readonly side: Vector3;

  constructor(private readonly dark: boolean) {
    this.key = (dark ? new Vector3(-0.5, 0.72, 0.42) : new Vector3(-0.42, 0.8, 0.36)).normalize();
    this.sun = vec3(this.key.x, this.key.y, this.key.z);
    this.keyLight = dark ? c3(3.1, 2.7, 2.25) : c3(2.5, 2.26, 1.9);
    this.side = new Vector3(0, 1, 0).cross(this.key).normalize();
    this.floorMap.minFilter = this.floorMap.magFilter = LinearFilter;
    this.floorMap.needsUpdate = true;
  }

  private readonly shoulder = uniform(new Vector3());
  /** 0 on the lamp's side of things, 1 opposite it. */
  private readonly away = uniform(0);

  look(camera: PerspectiveCamera): void {
    this.eye.value.copy(camera.position);
    camera.matrixWorld.extractBasis(this.right.value, this.up.value, this.back.value);
    const [right, up, back] = [this.right.value, this.up.value, this.back.value];
    this.shoulder.value.copy(back).addScaledVector(up, 0.55).addScaledVector(right, -0.5);
    this.shoulder.value.normalize();
    this.away.value = Math.min(1, Math.max(0.04, 0.5 - back.dot(this.key) * 0.9));
    const tall = Math.tan((camera.fov * Math.PI) / 360);
    // The room is seen as through an ordinary lens from as near as that needs: through the globe's
    // own narrow one it would be one even patch of wall.
    const wide = Math.max(ROOM_LENS, tall);
    this.lens.value.set(wide * camera.aspect, wide, 0);
    this.stood.value.copy(camera.position).multiplyScalar(tall / wide);
    this.stood.value.y = Math.max(this.stood.value.y, this.floorY.value * 0.35);
  }

  /** Lays the floor under the balls, with their shadows on it. */
  stand(balls: readonly Ball[], radius: number): void {
    this.floorY.value = -radius - 1.1;
    this.spread.value = radius * 2.1;
    (this.floorMap.image.data as Uint8Array).set(
      floorShadow(balls, this.floorY.value, this.spread.value, this.key, FLOOR_GRID),
    );
    this.floorMap.needsUpdate = true;
  }

  /** A soft box of light: how much of it a direction sees, blurred by `rough`. */
  private box(d: V3, n: Vector3, u: Vector3, w: number, h: number, rough: F): F {
    const v = new Vector3().crossVectors(n, u);
    const z = d.dot(vec3(n.x, n.y, n.z));
    const px = d
      .dot(vec3(u.x, u.y, u.z))
      .div(z.max(0.05))
      .abs();
    const py = d
      .dot(vec3(v.x, v.y, v.z))
      .div(z.max(0.05))
      .abs();
    const soft = rough.mul(1.5).add(0.02);
    const on = smoothstep(soft.negate(), soft, float(w).sub(px)).mul(
      smoothstep(soft.negate(), soft, float(h).sub(py)),
    );
    const spread = float(w * h).div(float(w).add(soft).mul(float(h).add(soft)));
    return on.mul(smoothstep(0.05, 0.3, z)).mul(spread.clamp(0, 1).pow(0.55));
  }

  /** What the room looks like in direction `d` to a surface this rough. */
  seen(d: V3, rough: F): V3 {
    const { dark } = this;
    const strip = new Vector3(0.93, 0.22, 0.3).normalize();
    const rimWay = new Vector3(0.25, 0.3, -0.92).normalize();
    const h = d.y.mul(0.5).add(0.5);
    const walls = dark
      ? mix(c3(0.011, 0.012, 0.017), c3(0.036, 0.042, 0.062), smoothstep(0.1, 1, h))
      : mix(c3(0.27, 0.235, 0.21), c3(0.5, 0.53, 0.59), smoothstep(0.15, 0.95, h));
    const main = this.box(d, this.key, this.side, 0.62, 0.42, rough).mul(dark ? 7.5 : 5);
    const edge = this.box(
      d,
      strip,
      new Vector3(0, 1, 0).cross(strip).normalize(),
      0.13,
      1.1,
      rough,
    ).mul(dark ? 3.4 : 2.4);
    const rim = this.box(d, rimWay, new Vector3(1, 0, 0), 1.2, 0.16, rough).mul(dark ? 4.2 : 1.6);
    const soft = smoothstep(0.55, 1, d.dot(this.shoulder)).mul(this.away);
    return walls
      .add((dark ? c3(0.55, 0.6, 0.7) : c3(0.4, 0.4, 0.42)).mul(soft))
      .add(c3(1, 0.97, 0.92).mul(main))
      .add((dark ? c3(0.72, 0.84, 1) : c3(1, 1, 1)).mul(edge))
      .add((dark ? c3(1, 0.8, 0.62) : c3(1, 1, 1)).mul(rim));
  }

  /** Light from all round on a surface facing `n`. */
  fill(n: V3): V3 {
    const h = n.y.mul(0.5).add(0.5);
    const { dark } = this;
    const around = dark
      ? mix(c3(0.011, 0.01, 0.012), c3(0.038, 0.044, 0.062), h)
      : mix(c3(0.1, 0.085, 0.078), c3(0.17, 0.19, 0.225), h);
    // From behind the lamp a large, weak light at the viewer's shoulder keeps shapes readable.
    const turned = n.dot(this.shoulder).mul(0.7).add(0.3).max(0).pow(2);
    return around.add(
      (dark ? c3(0.75, 0.78, 0.86) : c3(0.2, 0.2, 0.21)).mul(turned).mul(this.away),
    );
  }

  /** The sweep the balls stand over: a floor that curves up into the wall. */
  backdrop(): V3 {
    const { dark, stood: eye, spread, floorY } = this;
    const d = this.right
      .mul(screenUV.x.mul(2).sub(1).mul(this.lens.x))
      .add(this.up.mul(screenUV.y.mul(-2).add(1).mul(this.lens.y)))
      .sub(this.back)
      .normalize();
    // One large window to the left of the camera lights the wall; it falls off across the room.
    const from = d
      .dot(vec3(-0.62, 0.34, -0.7))
      .mul(0.5)
      .add(0.5);
    const beam = exp(from.oneMinus().mul(-3.4)).toVar();
    const wall = dark
      ? c3(0.0045, 0.005, 0.0075).add(c3(0.05, 0.04, 0.035).mul(beam.pow(2.1)))
      : mix(c3(0.25, 0.225, 0.215), c3(1, 0.93, 0.82), beam.pow(0.8));
    const t = floorY.sub(eye.y).div(d.y.min(-0.001));
    const hit = eye.add(d.mul(t));
    const flat = hit.xz.length().div(spread);
    const shade = texture(this.floorMap, hit.xz.div(spread.mul(2)).add(0.5)).r;
    const pool = exp(
      hit.xz
        .sub(vec3(-2, 0, 2).xz)
        .length()
        .div(spread)
        .pow(2)
        .mul(-1.5),
    );
    const ground = dark
      ? c3(0.007, 0.007, 0.009).add(c3(0.085, 0.067, 0.055).mul(pool))
      : mix(c3(0.3, 0.265, 0.245), c3(1.02, 0.93, 0.81), pool);
    const lit = ground.mul(mix(float(1), shade.mul(0.92).add(0.08), smoothstep(1, 0.7, flat)));
    // The floor turns into the wall without an edge, and is not there from below.
    return mix(
      wall,
      lit,
      smoothstep(2.3, 0.7, flat)
        .mul(smoothstep(-0.01, -0.16, d.y))
        .mul(smoothstep(0, 2, eye.y.sub(floorY))),
    );
  }

  dispose(): void {
    this.floorMap.dispose();
  }
}
