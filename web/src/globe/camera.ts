// The globe's camera as plain numbers. It circles a pivot: the core at first, or whatever was
// zoomed in on or selected. Pure maths, no three.js.
import type { Vec3 } from "./layout3d";

export interface View {
  /** What the camera circles. */
  pivot: Vec3;
  /** Radians round the globe and up from its equator. */
  yaw: number;
  pitch: number;
  /** From the pivot. */
  distance: number;
  /** How far the camera sits below the line to the pivot, which moves the picture up (a phone's
   * details sheet covers the bottom). */
  drop: number;
}

export interface Size {
  width: number;
  height: number;
}

/** A point on the picture. */
export interface Spot {
  x: number;
  y: number;
  /** Distance in front of the camera; 0 or less is behind it. */
  depth: number;
  /** Pixels per unit there. */
  scale: number;
}

/** Narrow, so balls near the edge of the picture stay round. */
export const FOV = 28;
const HALF = Math.tan((FOV * Math.PI) / 360);
const MAX_PITCH = 1.45;
export const ORIGIN: Vec3 = { x: 0, y: 0, z: 0 };
export const MIN_DISTANCE = 2;
/** The camera stays outside the core's glass. */
export const CLEAR = 3.6;
/** Backing out this far (a part of the furthest) is enough to circle the core again. */
const HOME = 0.7;
/** A node is looked at this far off its own line to the core, so the core is not right behind. */
const ASIDE = 0.38;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
const lerp = (a: Vec3, b: Vec3, t: number): Vec3 => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
  z: a.z + (b.z - a.z) * t,
});
export const easeInOut = (t: number): number => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);

/** World size of one pixel at distance 1. */
export function pixelSize(size: Size): number {
  return (2 * HALF) / Math.max(1, size.height);
}

/** The camera's place and its right, up and backward axes. */
/** Where the camera is and which ways it faces. */
export interface Pose {
  eye: Vec3;
  right: Vec3;
  up: Vec3;
  back: Vec3;
}

export function pose(v: View): Pose {
  const [sy, cy] = [Math.sin(v.yaw), Math.cos(v.yaw)];
  const [sp, cp] = [Math.sin(v.pitch), Math.cos(v.pitch)];
  const back = { x: sy * cp, y: sp, z: cy * cp };
  const up = { x: -sy * sp, y: cp, z: -cy * sp };
  return {
    eye: {
      x: v.pivot.x + back.x * v.distance - up.x * v.drop,
      y: v.pivot.y + back.y * v.distance - up.y * v.drop,
      z: v.pivot.z + back.z * v.distance - up.z * v.drop,
    },
    right: { x: cy, y: 0, z: -sy },
    up,
    back,
  };
}

/** Where points land on the picture, for one view and size. */
export function projector(v: View, size: Size): (p: Vec3) => Spot {
  const { eye, right, up, back } = pose(v);
  const focal = 1 / pixelSize(size);
  return (p) => {
    const d = { x: p.x - eye.x, y: p.y - eye.y, z: p.z - eye.z };
    const depth = -dot(d, back);
    const scale = depth > 0 ? focal / depth : 0;
    return {
      x: size.width / 2 + dot(d, right) * scale,
      y: size.height / 2 - dot(d, up) * scale,
      depth,
      scale,
    };
  };
}

/**
 * Distance at which a ball of `radius` round the core fills most of the picture, or of the `tall`
 * pixels of its height that nothing covers.
 */
export function fitDistance(radius: number, size: Size, tall = size.height): number {
  const narrow = Math.min(tall, size.width) / Math.max(1, size.height);
  return Math.max(12.5, (radius * 1.04) / Math.sin(Math.atan(HALF * narrow)));
}

/** The angles that bring `p` to the front; the core keeps the current ones. */
export function facing(v: View, p: Vec3): { yaw: number; pitch: number } {
  const away = Math.hypot(p.x, p.y, p.z);
  if (away < 1e-6) return { yaw: v.yaw, pitch: v.pitch };
  return {
    yaw: Math.atan2(p.x, p.z),
    pitch: clamp(Math.asin(clamp(p.y / away, -1, 1)), -MAX_PITCH, MAX_PITCH),
  };
}

/**
 * A node brought to the middle from no further than `reach`, or `lift` (a part of the picture's
 * height) above the middle. The camera then circles it.
 */
export function nodeView(v: View, p: Vec3, reach: number, lift: number): View {
  const { eye } = pose(v);
  const now = Math.hypot(eye.x - p.x, eye.y - p.y, eye.z - p.z);
  const distance = Math.max(3.3, Math.min(now, reach));
  const core = Math.hypot(p.x, p.y, p.z) < 1e-6;
  const { yaw, pitch } = facing(v, p);
  return {
    pivot: { ...p },
    yaw: core ? yaw : yaw + ASIDE,
    pitch,
    distance,
    drop: lift * 2 * HALF * distance,
  };
}

/** Several nodes at once, seen from the side they are on, inside the top `room` of the picture. */
export function groupView(points: readonly Vec3[], v: View, size: Size, room: number): View {
  const mid = points.reduce((m, p) => ({ x: m.x + p.x, y: m.y + p.y, z: m.z + p.z }), {
    x: 0,
    y: 0,
    z: 0,
  });
  const view: View = { pivot: ORIGIN, ...facing(v, mid), distance: 0, drop: 0 };
  const { right, up, back } = pose(view);
  const wide = HALF * (size.width / Math.max(1, size.height)) * 0.75;
  const tall = HALF * room * 0.75;
  const distance = points.reduce(
    (most, p) =>
      Math.max(
        most,
        dot(p, back) + Math.max(5, Math.abs(dot(p, right)) / wide, Math.abs(dot(p, up)) / tall),
      ),
    MIN_DISTANCE,
  );
  const depth = distance - dot(mid, back) / Math.max(1, points.length);
  return { ...view, distance, drop: (1 - room) * HALF * depth };
}

function fromCore(v: View): number {
  const { eye } = pose(v);
  return Math.hypot(eye.x, eye.y, eye.z);
}

/**
 * Zooms by `factor` (above 1: closer), never beyond `most`. Going in heads for `toward`, which
 * stays where it is on the picture and becomes the pivot bit by bit; backing out drifts home.
 */
export function zoomed(v: View, factor: number, most: number, toward: Vec3 = v.pivot): View {
  const distance = clamp(v.distance / factor, MIN_DISTANCE, Math.max(most, MIN_DISTANCE));
  const k = distance / v.distance;
  if (k <= 1) {
    const at = (part: number): View => ({
      ...v,
      distance: v.distance * part,
      drop: v.drop * part,
      pivot: lerp(toward, v.pivot, part),
    });
    if (fromCore(at(k)) >= CLEAR) return at(k);
    // As close as it gets without going into the core's glass.
    let [inside, outside] = [k, 1];
    for (let i = 0; i < 12; i++) {
      const middle = (inside + outside) / 2;
      if (fromCore(at(middle)) < CLEAR) inside = middle;
      else outside = middle;
    }
    return at(outside);
  }
  const home = most * HOME;
  const keep = Math.max(0, (home - distance) / Math.max(1e-6, home - v.distance));
  return { ...v, distance, drop: v.drop * keep, pivot: lerp(ORIGIN, v.pivot, keep) };
}

/** Slides the picture by (dx, dy) pixels, no further than `most` from the core. */
export function panned(v: View, dx: number, dy: number, size: Size, most: number): View {
  const { right, up } = pose(v);
  const k = pixelSize(size) * v.distance;
  const p = {
    x: v.pivot.x - right.x * dx * k + up.x * dy * k,
    y: v.pivot.y - right.y * dx * k + up.y * dy * k,
    z: v.pivot.z - right.z * dx * k + up.z * dy * k,
  };
  const away = Math.hypot(p.x, p.y, p.z);
  return { ...v, pivot: away > most ? lerp(ORIGIN, p, most / away) : p };
}

/**
 * The place in the scene under a picture point: at the distance of the thing drawn there, or on
 * the globe's near side, or level with the core when the ray misses the globe.
 */
export function under(
  v: View,
  size: Size,
  x: number,
  y: number,
  depth: number | null,
  r: number,
): Vec3 {
  const { eye, right, up, back } = pose(v);
  const k = pixelSize(size);
  const [sx, sy] = [(x - size.width / 2) * k, (size.height / 2 - y) * k];
  const ray = {
    x: right.x * sx + up.x * sy - back.x,
    y: right.y * sx + up.y * sy - back.y,
    z: right.z * sx + up.z * sy - back.z,
  };
  let t = depth;
  if (t === null) {
    const a = dot(ray, ray);
    const b = dot(eye, ray);
    const hit = b * b - a * (dot(eye, eye) - r * r);
    const near = hit > 0 ? (-b - Math.sqrt(hit)) / a : 0;
    t = near > 0 ? near : Math.max(2, dot(eye, back));
  }
  return { x: eye.x + ray.x * t, y: eye.y + ray.y * t, z: eye.z + ray.z * t };
}

export function turned(v: View, yaw: number, pitch: number): View {
  return { ...v, yaw: v.yaw + yaw, pitch: clamp(v.pitch + pitch, -MAX_PITCH, MAX_PITCH) };
}

/**
 * Radians turned for one pixel of dragging: round the core its front roughly follows the
 * pointer; round a node up close it is a steady turn.
 */
export function turnPerPixel(v: View, radius: number, size: Size): number {
  const front = radius * 0.8;
  const home = (1.3 * Math.max(2, v.distance - front) * pixelSize(size)) / Math.max(1, front);
  const away = Math.min(1, Math.hypot(v.pivot.x, v.pivot.y, v.pivot.z) / Math.max(1, front));
  return home + (0.0055 - home) * away;
}

/** Part way from one view to another, the short way round. */
export function between(a: View, b: View, t: number): View {
  if (t >= 1) return b;
  const mix = (p: number, q: number): number => p + (q - p) * t;
  const round = 2 * Math.PI;
  const turn = ((((b.yaw - a.yaw + Math.PI) % round) + round) % round) - Math.PI;
  return {
    pivot: lerp(a.pivot, b.pivot, t),
    yaw: a.yaw + turn * t,
    pitch: mix(a.pitch, b.pitch),
    distance: mix(a.distance, b.distance),
    drop: mix(a.drop, b.drop),
  };
}

/** Whether the core hides `p` from the camera. */
export function behindCore(eye: Vec3, p: Vec3, core: number): boolean {
  const d = { x: p.x - eye.x, y: p.y - eye.y, z: p.z - eye.z };
  const t = -dot(eye, d) / (dot(d, d) || 1);
  if (t <= 0 || t >= 1) return false;
  return Math.hypot(eye.x + d.x * t, eye.y + d.y * t, eye.z + d.z * t) < core;
}
