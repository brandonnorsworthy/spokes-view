// The globe's camera as plain numbers. It always looks at the core from outside, like a map
// globe: turning moves round it, zooming moves in and out. Pure maths, no three.js.
import type { Vec3 } from "./layout3d";

export interface View {
  /** Radians round the globe and up from its equator. */
  yaw: number;
  pitch: number;
  /** From the core. */
  distance: number;
  /** How far the camera sits below the line to the core, which moves the picture up (a phone's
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

export const FOV = 45;
const HALF = Math.tan((FOV * Math.PI) / 360);
const MAX_PITCH = 1.45;
export const MIN_DISTANCE = 5;
/** Zoom steps are measured from here, so they stay fine near the nodes. */
const ZOOM_FROM = 3;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export const easeInOut = (t: number): number => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);

/** World size of one pixel at distance 1. */
export function pixelSize(size: Size): number {
  return (2 * HALF) / Math.max(1, size.height);
}

/** The camera's place and its right, up and backward axes. */
export function pose(v: View): { eye: Vec3; right: Vec3; up: Vec3; back: Vec3 } {
  const [sy, cy] = [Math.sin(v.yaw), Math.cos(v.yaw)];
  const [sp, cp] = [Math.sin(v.pitch), Math.cos(v.pitch)];
  const back = { x: sy * cp, y: sp, z: cy * cp };
  const up = { x: -sy * sp, y: cp, z: -cy * sp };
  return {
    eye: {
      x: back.x * v.distance - up.x * v.drop,
      y: back.y * v.distance - up.y * v.drop,
      z: back.z * v.distance - up.z * v.drop,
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

/** Distance at which a ball of `radius` round the core fills most of the picture. */
export function fitDistance(radius: number, size: Size): number {
  const narrow = Math.min(1, size.width / Math.max(1, size.height));
  return Math.max(MIN_DISTANCE * 1.5, (radius * 1.04) / Math.sin(Math.atan(HALF * narrow)));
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
 * A node brought to the middle from no further than `reach` outside it, or `lift` (a part of the
 * picture's height) above the middle.
 */
export function nodeView(v: View, p: Vec3, reach: number, lift: number): View {
  const away = Math.hypot(p.x, p.y, p.z);
  const distance = Math.min(v.distance, away + reach);
  return { ...facing(v, p), distance, drop: lift * 2 * HALF * Math.max(0, distance - away) };
}

/** Several nodes at once, seen from the side they are on, inside the top `room` of the picture. */
export function groupView(points: readonly Vec3[], v: View, size: Size, room: number): View {
  const mid = points.reduce((m, p) => ({ x: m.x + p.x, y: m.y + p.y, z: m.z + p.z }), {
    x: 0,
    y: 0,
    z: 0,
  });
  const view: View = { ...facing(v, mid), distance: 0, drop: 0 };
  const { right, up, back } = pose(view);
  const wide = HALF * (size.width / Math.max(1, size.height)) * 0.75;
  const tall = HALF * room * 0.75;
  const distance = points.reduce(
    (most, p) =>
      Math.max(
        most,
        dot(p, back) + Math.max(3, Math.abs(dot(p, right)) / wide, Math.abs(dot(p, up)) / tall),
      ),
    MIN_DISTANCE,
  );
  const depth = distance - dot(mid, back) / Math.max(1, points.length);
  return { ...view, distance, drop: (1 - room) * HALF * depth };
}

/** Zooms by `factor` (above 1: closer), never beyond `most`. */
export function zoomed(v: View, factor: number, most: number): View {
  const distance = clamp(
    ZOOM_FROM + (v.distance - ZOOM_FROM) / factor,
    MIN_DISTANCE,
    Math.max(most, MIN_DISTANCE),
  );
  return { ...v, distance, drop: (v.drop * distance) / v.distance };
}

export function turned(v: View, yaw: number, pitch: number): View {
  return { ...v, yaw: v.yaw + yaw, pitch: clamp(v.pitch + pitch, -MAX_PITCH, MAX_PITCH) };
}

/** Radians the globe turns for one pixel of dragging: its front roughly follows the pointer. */
export function turnPerPixel(v: View, radius: number, size: Size): number {
  const front = radius * 0.8;
  return (1.3 * Math.max(2, v.distance - front) * pixelSize(size)) / Math.max(1, front);
}

/** Part way from one view to another, the short way round. */
export function between(a: View, b: View, t: number): View {
  if (t >= 1) return b;
  const mix = (p: number, q: number): number => p + (q - p) * t;
  const round = 2 * Math.PI;
  const turn = ((((b.yaw - a.yaw + Math.PI) % round) + round) % round) - Math.PI;
  return {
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
