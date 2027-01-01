// "Hard spheres": small turned objects in a softly lit studio. Nothing is a mesh or a shadow map:
// each ball is a quad on which the ball itself is worked out exactly, and since everything in the
// room is a ball, so are its soft shadows, its contact shading, the colour its neighbours throw on
// it and their reflections. That keeps it free of noise and facets at any size.
import {
  Color,
  DataTexture,
  FloatType,
  NearestFilter,
  RGBAFormat,
  Scene,
  type Node,
} from "three/webgpu";
import {
  abs,
  atan,
  attribute,
  cameraProjectionMatrix,
  exp,
  float,
  Fn,
  If,
  int,
  ivec2,
  mix,
  positionGeometry,
  screenUV,
  smoothstep,
  textureLoad,
  uniform,
  varying,
  vec3,
  vec4,
} from "three/tsl";
import type { Level } from "../../quality";
import type { NodeState, PaintContext, Painter, PaintFrame } from "../../theme";
import { hash } from "../hash";
import {
  Bin,
  eachLine,
  focusOf,
  Instances,
  mostOf,
  paint as paintOf,
  pixel,
  rankOf,
  reachOf,
  Sheet,
  shoulder,
  sizeNow,
  tallness,
  tinted,
  toned,
  toView,
  type F,
  type Rank,
  type V3,
} from "../kit";
import { painted } from "../painting";
import { Room } from "./room";
import { around, type Ball } from "./surroundings";

/** Few and clearly different sizes, so the whole reads as a made thing and not as loose beads. */
const SIZE: Record<Rank, number> = {
  root: 0.85,
  area: 0.4,
  epic: 0.27,
  parent: 0.18,
  leaf: 0.09,
};
/** How much larger a ball gets when it is pointed at. */
const SWELL = 0.12;
/** A size and its largest part of the height share one number: whole steps of this, and the rest. */
const STEPS = 2048;
const packed = (size: number, most: number): number => Math.floor(size * STEPS) + most;
const KIND: Record<Rank, number> = { leaf: 0, parent: 1, epic: 2, area: 3, root: 4 };
/** How many neighbours each ball knows: those around it, and those in its light. */
const KNOWN: Record<Level, { near: number; shade: number }> = {
  low: { near: 4, shade: 4 },
  medium: { near: 7, shade: 6 },
  high: { near: 9, shade: 8 },
  ultra: { near: 12, shade: 12 },
};
/** Radius of a progress ring next to its ball. */
const GAUGE = 1.26;
/** With its ring, and room to grow when it is pointed at. */
const largest = (n: NodeState): number =>
  mostOf(n, (1 + SWELL) * (n.progress === null ? 1 : GAUGE * 1.05));
/** Milliseconds a frame may spend on finding neighbours. */
const SLICE = 4;

const c3 = (r: number, g: number, b: number): V3 => vec3(r, g, b);

function paint({ renderer, level, mode, colours }: PaintContext): Painter {
  const bin = new Bin();
  const dark = mode === "dark";
  const { near: near0, shade: shade0 } = KNOWN[level];
  // The table every ball reads: place, colour, state, then one neighbour to a row.
  const rows = 3 + near0 + shade0;
  const studio = bin.keep(new Room(dark));
  const green = vec3(...new Color(colours.done).toArray()).mul(dark ? 1.25 : 1);
  const goldColour = new Color(colours.focus);
  const gold = vec3(...goldColour.toArray());

  const rootTint = tinted((c) => toned(c, 1, dark ? 0.6 : 0.5));
  const tint = tinted((c) =>
    // Only ever an accent: a lit core, an inlay, or the tint of clear glass.
    dark ? toned(c, 1.15, 0.47) : toned(c, 1.1, 0.42),
  );

  let room = 0;
  let table = new Float32Array(rows * 4);
  const sheetOf = bin.keep(new DataTexture(table, 1, rows, RGBAFormat, FloatType));
  sheetOf.minFilter = sheetOf.magFilter = NearestFilter;
  sheetOf.needsUpdate = true;
  const put = (i: number, row: number, ...v: number[]): void => table.set(v, (row * room + i) * 4);
  const cellOf = (i: Node<"int">, row: number): Node<"vec4"> =>
    textureLoad(sheetOf, ivec2(i, int(row)));
  /** Single to-dos, marked by a size below zero, are smaller still from far away. */
  const small = uniform(1);
  const bodyAt = (i: Node<"int">): Node<"vec4"> => {
    const b = cellOf(i, 0);
    const own = b.w.abs();
    const size = own
      .floor()
      .div(STEPS)
      .mul(b.w.lessThan(0).select(small, float(1)));
    const away = b.xyz.sub(studio.eye).length();
    return vec4(b.xyz, size.min(own.fract().mul(tallness).mul(away)));
  };

  const focus = uniform(20);
  const reach = uniform(1);
  const height = uniform(1000);
  const count = uniform(0);
  const blurOf = (z: F): F =>
    abs(
      float(1)
        .div(focus)
        .sub(float(1).div(z.max(0.05))),
    )
      .mul(height)
      .mul(reach)
      .mul(0.045)
      .min(height.mul(0.006));
  const scene = new Scene();

  const order = new Instances({ which: 1 }).quads();
  bin.keep(order.geometry);
  {
    const whichOf = attribute<"float">("which", "float");
    const which = whichOf.add(0.5).toInt();
    const body = bodyAt(which);
    const paintOf0 = cellOf(which, 1);
    const stateOf = cellOf(which, 2);
    const swell = stateOf.x.mul(SWELL).add(1);
    const size = body.w.mul(swell);
    const partOf = cellOf(which, 3).z;
    const view = toView(body.xyz);
    const z = view.z.negate();
    const blur = blurOf(z).mul(stateOf.x.max(stateOf.y).mul(0.9).oneMinus());
    const px = z.max(0.05).mul(pixel);
    // A ball seen close is wider than its radius at its middle.
    // Toward the corners of the picture a ball is drawn out, so it needs a larger square there.
    const wide = size
      .mul(z.div(z.mul(z).sub(size.mul(size)).max(0.01).sqrt()))
      .mul(view.dot(view).div(z.mul(z).max(0.01)).min(3))
      .mul(partOf.greaterThan(-0.5).select(float(GAUGE + 0.1), float(1)))
      .add(px.mul(blur.add(1.5)));
    const isWire = whichOf.greaterThan(count.sub(0.5));
    // A wire: a strip as wide as it is thick, or as blurred.
    const ends = cellOf(which, 0);
    const endOf = (at: F): Node<"vec4"> =>
      bodyAt(isWire.select(at, float(0)).add(0.5).toInt()).toVar();
    const [a, z0] = [endOf(ends.x), endOf(ends.y)];
    // From surface to surface, whatever size the two balls have from here.
    const span = z0.xyz.sub(a.xyz).toVar();
    const long = span.length().max(0.001).toVar();
    const start = a.w.mul(0.96).div(long).min(0.5).toVar();
    const stop = z0.w.mul(0.96).div(long).oneMinus().max(0.5).toVar();
    const head = toView(a.xyz.add(span.mul(start)));
    const tail = toView(a.xyz.add(span.mul(stop)));
    const t01 = positionGeometry.x.mul(0.5).add(0.5);
    // The part behind the camera is left out.
    const safe = (p: V3, q: V3): V3 =>
      mix(p, q, p.z.add(0.35).max(0).div(p.z.sub(q.z).max(0.001)).clamp(0, 1));
    const wireAt = mix(safe(head, tail), safe(tail, head), t01);
    const wz = wireAt.z.negate();
    const wpx = wz.max(0.05).mul(pixel);
    const thick = float(0.0075)
      .mul(paintOf0.w.add(1))
      .div(wpx)
      .min(height.mul(0.0022))
      .max(paintOf0.w.mul(0.5).add(0.5));
    const half = blurOf(wz).add(thick);
    const aside = tail.sub(head).cross(wireAt).normalize();
    const wireSpot = wireAt.add(aside.mul(positionGeometry.y).mul(half.add(1.2)).mul(wpx));
    // Packed: WebGPU passes at most 16 values on from here, whatever their size.
    const strip = varying(
      vec4(isWire.select(float(1), float(0)), positionGeometry.y.mul(half.add(1.2)), half, thick),
    );
    const [wire, across, halfOf, fullOf] = [strip.x, strip.y, strip.z, strip.w];
    // No cut ends: a wire fades into what it is fixed to.
    const run = varying(vec3(smoothstep(0.8, 3, wz), t01, float(0.05).div(long)));
    const [wireNear, wireRun, wireFade] = [run.x, run.y, run.z];

    const m = bin.keep(paintOf("over"));
    m.vertexNode = cameraProjectionMatrix.mul(
      vec4(isWire.select(wireSpot, view.add(vec3(positionGeometry.xy.mul(wide), 0))), 1),
    );
    const id = varying(which.toFloat());
    const c = varying(body.xyz);
    const ball = varying(vec4(size, blur, px, smoothstep(0.6, 2, z.sub(size))));
    const [r, soft, unit, near] = [ball.x, ball.y, ball.z, ball.w];
    const hue = varying(paintOf0);
    const state = varying(stateOf);
    const part = varying(partOf);
    const from = varying(
      body.xyz.add(
        studio.right.mul(positionGeometry.x).add(studio.up.mul(positionGeometry.y)).mul(wide),
      ),
    );

    /** Drawn steel: dark edges and one soft highlight. */
    const wirePaint = (): Node<"vec4"> => {
      const cover = smoothstep(halfOf.add(0.8), halfOf.sub(0.5), across.abs())
        .mul(fullOf.div(halfOf))
        .mul(smoothstep(0, wireFade, wireRun.min(wireRun.oneMinus())))
        .mul(wireNear);
      const round = across.div(halfOf).mul(0.5).add(0.5);
      const steel = (dark ? c3(0.15, 0.16, 0.19) : c3(0.36, 0.36, 0.38)).mul(
        exp(round.sub(0.4).pow(2).mul(-14)).mul(1.5).add(0.45),
      );
      const colour = mix(steel, hue.rgb.mul(dark ? 1.9 : 0.9), state.z.mul(0.95));
      const a = cover.mul(mix(float(0.66), float(1), state.z)).mul(state.w.mul(0.8).oneMinus());
      return vec4(colour.mul(a), a);
    };
    m.fragmentNode = Fn(() => {
      const done = vec4(0).toVar();
      If(wire.greaterThan(0.5), () => {
        done.assign(wirePaint());
      }).Else(() => {
        const i = id.add(0.5).toInt().toVar();
        const rd = from.sub(studio.eye).normalize().toVar();
        const oc = studio.eye.sub(c).toVar();
        const b = oc.dot(rd).toVar();
        // Closest the ray comes to the middle: its distance from the ball's edge gives the coverage.
        const miss = oc.sub(rd.mul(b)).length().toVar();
        const edge = r.sub(miss).div(unit);
        const cover = smoothstep(soft.add(0.7).negate(), soft.add(0.7), edge).toVar();
        // How much of it is done, as the 2D map draws it: a thin ring that always faces the viewer.
        const flat = oc.sub(rd.mul(b)).toVar();
        const turn = atan(flat.dot(studio.right), flat.dot(studio.up))
          .div(Math.PI * 2)
          .add(1)
          .fract();
        const full = turn
          .lessThan(part)
          .select(float(1), float(0))
          .mul(part.greaterThan(0.001).select(float(1), float(0)))
          .toVar();
        const band0 = r.mul(mix(float(0.025), float(0.05), full)).max(unit.mul(0.6));
        const gauge = smoothstep(
          band0.add(unit.mul(soft.add(0.7))),
          band0.sub(unit.mul(soft.add(0.5))),
          abs(miss.sub(r.mul(GAUGE))),
        )
          .mul(part.greaterThan(-0.5).select(float(1), float(0)))
          .mul(smoothstep(3, 6, r.div(unit)))
          .mul(float(1).div(soft.mul(0.25).add(1)))
          .toVar();
        cover.max(gauge).lessThan(0.004).discard();
        // A blurred ball shows an average of its surface, so its soft edge never reaches the rim.
        const tuck = r.div(r.add(unit.mul(soft.mul(1.6).add(0.9))));
        const off = oc.sub(rd.mul(b)).mul(tuck);
        const deep = r.mul(r).sub(off.dot(off)).max(0).sqrt();
        const p = c.add(off).sub(rd.mul(deep)).toVar();
        const n = p.sub(c).normalize().toVar();
        const v = rd.negate();
        const k = hue.w.add(0.1).floor().toVar();
        const next = hue.w.sub(k).mul(2).toVar();
        const is = (x: number): F => abs(k.sub(x)).lessThan(0.5).select(float(1), float(0));
        const [glass, glaze, epic, area, root] = [is(0), is(1), is(2), is(3), is(4)];

        // Turned details: a brass band round an epic, a fine groove round an area.
        // Turned toward the viewer a little, so the inlay never hides behind the pole.
        const lat = n.dot(studio.up.add(vec3(0, 0.8, 0)).normalize());
        const aa = unit.div(r).mul(1.2).add(soft.mul(unit).div(r));
        const line = (at: number, half: number): F =>
          smoothstep(aa.add(half), float(half).sub(aa).max(0), abs(lat.sub(at))).mul(
            float(half * 2)
              .div(aa.add(half * 2))
              .clamp(0, 1),
          );
        const band = line(0, 0.1)
          .mul(epic)
          .add(line(0, 0.15).mul(glaze))
          .add(line(0, 0.07).mul(root))
          .clamp(0, 1)
          .toVar();
        const groove = line(0.125, 0.016)
          .add(line(-0.125, 0.016))
          .mul(epic)
          .add(line(0.175, 0.014).add(line(-0.175, 0.014)).mul(glaze))
          .add(line(0.09, 0.012).add(line(-0.09, 0.012)).mul(root))
          .clamp(0, 1)
          .toVar();

        // Brushed steel: fine rings turned round the axis, which spread its reflections upward.
        const brush = epic.max(root).mul(band.oneMinus()).toVar();
        const metal = brush.toVar();
        const clear = glass.max(area).toVar();
        const fineRings = lat
          .mul(190)
          .sin()
          .mul(0.5)
          .add(lat.mul(83).sin().mul(0.5))
          .mul(smoothstep(0.02, 0.004, aa));
        const rough = mix(
          mix(float(0.07), float(0.24), glass),
          float(0.26).add(fineRings.mul(0.05)),
          metal,
        )
          .add(soft.mul(0.012))
          .toVar();
        const china = dark ? c3(0.42, 0.405, 0.385) : c3(0.6, 0.575, 0.54);
        const steelTone = dark ? c3(0.5, 0.51, 0.54) : c3(0.62, 0.62, 0.64);
        const colour = mix(mix(china, steelTone, metal), hue.rgb, band.max(clear)).toVar();

        // Neighbours: what they hide, what they throw back, and how they mirror in this surface.
        const mirror = rd.sub(n.mul(rd.dot(n).mul(2))).toVar();
        const open = float(1).toVar();
        const thrown = vec3(0).toVar();
        const seen = studio.seen(mirror, rough).mul(1).toVar();
        for (let j = 0; j < near0; j++) {
          const ref = cellOf(i, 3 + j).toVar();
          const o = ref.x.add(0.5).toInt();
          const q = bodyAt(o).toVar();
          const d = q.xyz.sub(p).toVar();
          const l = d.length().toVar();
          const h = q.w.div(l).toVar();
          const facingIt = n.dot(d.div(l)).toVar();
          const hides = h
            .mul(h)
            .mul(facingIt.mul(0.75).add(0.25).clamp(0, 1))
            .mul(ref.y)
            .clamp(0, 0.95)
            .toVar();
          open.mulAssign(hides.mul(1.5).oneMinus().clamp(0, 1));
          const its = cellOf(o, 1).rgb.toVar();
          thrown.addAssign(its.mul(hides));
          const along = d.dot(mirror).toVar();
          const gap = d.sub(mirror.mul(along)).length().sub(q.w).div(along.max(0.01));
          const hit = smoothstep(rough.mul(0.55).add(0.02), rough.mul(-0.55).sub(0.02), gap)
            .mul(smoothstep(0, 0.05, along))
            .mul(ref.y)
            .toVar();
          const face = mirror.mul(along.sub(q.w)).sub(d).normalize();
          seen.assign(
            mix(
              seen,
              its.mul(
                studio.fill(face).add(studio.keyLight.mul(face.dot(studio.sun).max(0)).mul(0.6)),
              ),
              hit.mul(0.92),
            ),
          );
        }
        const lamp = float(1).toVar();
        for (let j = 0; j < shade0; j++) {
          const ref = cellOf(i, 3 + near0 + j);
          const q = bodyAt(ref.x.add(0.5).toInt()).toVar();
          const d = q.xyz.sub(p).toVar();
          const along = d.dot(studio.sun).toVar();
          const gap = d.sub(studio.sun.mul(along)).length().sub(q.w).div(along.max(0.01));
          // The lamp is a large soft box: near things cast sharp shadows, far ones only a hint.
          const covers = q.w.div(along.max(0.01)).mul(5).clamp(0, 1);
          lamp.mulAssign(
            smoothstep(-0.1, 0.13, gap)
              .oneMinus()
              .mul(covers)
              .mul(smoothstep(0, 0.04, along))
              .mul(ref.y)
              .mul(0.96)
              .oneMinus(),
          );
        }

        const nl = n.dot(studio.sun).toVar();
        const nv = n.dot(v).clamp(0, 1).toVar();
        const fres = nv.oneMinus().pow(5).toVar();
        const diffuse = studio.keyLight
          .mul(nl.add(0.12).max(0).div(1.12))
          .mul(lamp)
          .add(studio.fill(n).mul(open))
          .add(thrown.mul(dark ? 0.14 : 0.3))
          .toVar();

        // Glazed porcelain: a soft body under a thin clear coat.
        const coat = seen.mul(fres.mul(0.9).add(0.045)).mul(open.mul(0.6).add(0.4));
        // Along its edge it turns away from every light in front of it.
        const porcelain = colour.mul(diffuse).mul(nv.pow(0.8).mul(0.62).add(0.38)).add(coat);
        const satin = seen
          .mul(mix(colour, vec3(1), fres.mul(0.6)))
          .mul(open.mul(0.7).add(0.3))
          .mul(lamp.mul(0.55).add(0.45))
          .add(colour.mul(diffuse).mul(0.22));
        // Glass: the room behind, bent and blurred, darkening where the ray has further to go; and in
        // the middle a small core of the area's colour, seen through it.
        const long = nv.toVar();
        const bent = rd.mul(0.74).sub(n.mul(0.44)).normalize().toVar();
        // Smoked, with only a breath of the area's colour: that belongs to the light in the middle.
        const smoke = mix(
          dark ? c3(0.5, 0.53, 0.6) : c3(0.74, 0.76, 0.79),
          mix(dark ? c3(0.2, 0.21, 0.25) : c3(0.36, 0.37, 0.41), hue.rgb.pow(vec3(0.6)), 0.3),
          area,
        );
        const ink = smoke.pow(vec3(long.mul(1.5).add(0.15)));
        const gather = n
          .dot(studio.sun)
          .negate()
          .mul(0.5)
          .add(0.5)
          .pow(3)
          .mul(long.mul(0.6).add(0.4))
          .mul(lamp.mul(0.85).add(0.15));
        const through = ink
          .mul(
            studio
              .seen(bent, mix(float(0.5), float(0.22), area))
              .mul(0.72)
              .add(studio.keyLight.mul(gather).mul(0.62))
              .add(studio.fill(n).mul(0.25)),
          )
          .mul(open.mul(0.6).add(0.4));
        const hit = p.sub(c).div(r);
        const coreB = hit.dot(bent);
        const coreR = mix(float(0.34), float(0.33), area);
        const coreMiss = hit.sub(bent.mul(coreB)).length();
        const coreSoft = mix(float(0.07), float(0.03), area).add(aa.mul(1.5));
        const core = smoothstep(coreR.add(coreSoft), coreR.sub(coreSoft), coreMiss).toVar();
        const coreN = hit
          .sub(bent.mul(coreB.add(coreR.mul(coreR).sub(coreMiss.mul(coreMiss)).max(0).sqrt())))
          .normalize();
        const coreLit = hue.rgb
          .mul(mix(float(dark ? 0.5 : 0.62), float(0.3), area))

          .mul(
            studio.keyLight
              .mul(coreN.dot(studio.sun).mul(0.6).add(0.4).max(0))
              .mul(lamp.mul(0.6).add(0.4))
              .add(studio.fill(coreN))
              .add(dark ? 0.1 : 0.05),
          )
          .add(
            // An area's is a lamp: hot in the middle, its colour deepening to the edge.
            mix(hue.rgb, vec3(1, 0.95, 0.86), coreN.dot(v).max(0).pow(22).mul(0.8))
              .mul(
                coreN
                  .dot(v)
                  .max(0)
                  .pow(2.4)
                  .mul(dark ? 0.8 : 0.75),
              )
              .mul(area),
          );
        // Its light in the glass round it.
        const aura = hue.rgb
          .mul(exp(coreMiss.div(coreR).pow(2).mul(-0.9)))
          .mul(area)
          .mul(dark ? 0.5 : 0.28);
        const glassy = mix(through.add(aura), coreLit, core.mul(0.94)).add(
          seen.mul(fres.mul(0.85).add(0.06)).mul(open.mul(0.5).add(0.5)),
        );

        const body = mix(mix(porcelain, satin, metal), glassy, clear).toVar();
        body.mulAssign(groove.mul(0.72).oneMinus());
        // A light inside: what is in progress or next, and whatever is pointed at.
        const lit = next
          .mul(dark ? 1.3 : 0.6)
          .add(state.x.mul(dark ? 1.1 : 0.55))
          .add(state.y.mul(0.6))
          .toVar();
        const warm = nv.mul(nv).mul(0.85).add(0.15);
        body.addAssign(
          hue.rgb
            .mul(lit)
            .mul(mix(band.mul(1.6).add(warm.mul(0.1)), core.mul(1.5).add(warm.mul(0.28)), clear))
            .mul(1.7),
        );
        body.assign(
          mix(body, gold.mul(dark ? 1.6 : 1), smoothstep(0.55, 0.2, nv).mul(state.y).mul(0.85)),
        );
        body.mulAssign(state.w.mul(dark ? 0.78 : 0).oneMinus());
        const faded = dark ? body : mix(body, c3(0.55, 0.53, 0.51), state.w.mul(0.72));
        // The air between: far things lose a little contrast.
        const air = exp(
          b
            .negate()
            .sub(focus)
            .max(0)
            .div(reach)
            .mul(dark ? -0.018 : -0.02),
        );
        const behind = dark ? c3(0.014, 0.013, 0.015) : c3(0.5, 0.48, 0.46);
        const solid = cover.mul(near);
        const rest = gauge.mul(near).mul(solid.oneMinus()).mul(state.w.mul(0.75).oneMinus());
        const enamel = mix(dark ? c3(0.16, 0.17, 0.2) : c3(0.42, 0.41, 0.4), green, full);
        done.assign(
          vec4(mix(behind, faded, air).mul(solid).add(enamel.mul(rest)), solid.add(rest)),
        );
      });
      return done;
    })();
    scene.add(order.mesh(m, 2));
  }

  const corner = screenUV.sub(0.5).length();
  const sheet = bin.keep(
    new Sheet(studio.backdrop(), (seen) =>
      shoulder(
        seen.mul(
          smoothstep(0.35, 0.95, corner)
            .mul(dark ? 0.4 : 0.14)
            .oneMinus(),
        ),
        dark ? 0.55 : 0.74,
      ),
    ),
  );

  let things = 0;
  let middles = new Float32Array(0);
  let away = new Float32Array(0);
  let nearest: number[] = [];

  // --- neighbours, found a slice at a time ---
  let balls: Ball[] = [];
  let known = { ids: 0, places: 0 };
  let next = 0;
  const meet = (nodes: readonly NodeState[], radius: number): void => {
    const ids = hash(nodes.map((n) => n.node.id));
    const places = hash(
      nodes.flatMap(({ node, shown, form }) => [
        node.x * 1000,
        node.y * 1000,
        node.z * 1000,
        shown ? form.length : 0,
      ]),
    );
    if (ids !== known.ids)
      for (let k = 3; k < rows; k++) table.fill(0, k * room * 4, (k + 1) * room * 4);
    if (ids === known.ids && places === known.places) return;
    known = { ids, places };
    balls = nodes.map((n) => ({
      x: n.node.x,
      y: n.node.y,
      z: n.node.z,
      size: n.shown ? SIZE[rankOf(n)] : 0,
    }));
    studio.stand(balls, radius);
    next = 0;
  };
  const meetMore = (): boolean => {
    if (next >= balls.length) return false;
    const until = performance.now() + SLICE;
    while (next < balls.length && performance.now() < until) {
      const { near, shade } = around(balls, next, studio.key, near0, shade0);
      const set = (row: number, id: number | undefined): void => {
        const at = (row * room + next) * 4;
        table[at] = id ?? next;
        table[at + 1] = id === undefined ? 0 : 1;
      };
      for (let k = 0; k < near0; k++) set(3 + k, near[k]);
      for (let k = 0; k < shade0; k++) set(3 + near0 + k, shade[k]);
      next += 1;
    }
    return true;
  };

  const grow = (needed: number): void => {
    if (needed <= room) return;
    room = 2 ** Math.ceil(Math.log2(Math.max(64, needed)));
    table = new Float32Array(room * rows * 4);
    sheetOf.dispose();
    sheetOf.image = { data: table, width: room, height: rows };
    middles = new Float32Array(room * 3);
    away = new Float32Array(room);
    known = { ids: -1, places: -1 };
  };

  const write = (f: PaintFrame): void => {
    const { nodes, links, radius } = f;
    grow(nodes.length * 2 + links.length);
    meet(nodes, radius);
    count.value = nodes.length;
    const tints = nodes.map((n, i) => (i === 0 ? rootTint(n.colour) : tint(n.colour)));
    const sizes = nodes.map((n) => SIZE[rankOf(n)] * sizeNow(n));
    nodes.forEach((n, i) => {
      const rank = rankOf(n);
      const c = tints[i] ?? n.colour;
      const size = sizes[i] ?? 0;
      const most = largest(n);
      const body = packed(size, most);
      put(i, 0, n.x, n.y, n.z, rank === "leaf" ? -body : body);
      put(i, 1, c.r, c.g, c.b, KIND[rank] + Math.min(0.5, Math.max(0, n.glow - 0.3)));
      put(i, 2, n.hover, n.selected, n.path, n.dim);
      table[(3 * room + i) * 4 + 2] = n.progress ?? -1;
      middles.set([n.x, n.y, n.z], i * 3);
    });
    const lines = eachLine(f, (k, a, b, link) => {
      const at = nodes.length + k;
      const own = tints[nodes.indexOf(b, k)] ?? b.colour;
      const c = link?.colour ?? own.clone().lerp(goldColour, b.path);
      const lit = link ? Math.min(1, link.lit / 2) : 0;
      put(at, 0, nodes.indexOf(a), nodes.indexOf(b), 0, 1);
      put(at, 1, c.r, c.g, c.b, lit);
      put(at, 2, Math.max(a.hover, b.hover), b.selected, Math.max(lit, b.path), link ? 0 : b.dim);
      middles.set([(a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2], at * 3);
    });
    if (things !== nodes.length + lines) {
      things = nodes.length + lines;
      nearest = Array.from({ length: things }, (_, i) => i);
      order.count(things);
    }
  };

  /** Furthest first, so soft edges lie over what is behind them. */
  const sort = ({ camera }: PaintFrame): void => {
    const e = camera.position;
    for (let i = 0; i < things; i++)
      away[i] =
        ((middles[i * 3] as number) - e.x) ** 2 +
        ((middles[i * 3 + 1] as number) - e.y) ** 2 +
        ((middles[i * 3 + 2] as number) - e.z) ** 2;
    nearest.sort((a, b) => (away[b] as number) - (away[a] as number));
    (order.list("which").array as Float32Array).set(nearest);
    order.changed("which");
  };

  return {
    settleFrames: 1,
    setEffort: (effort) => (sheet.effort = effort),
    busy: () => next < balls.length,
    draw: (f) => {
      height.value = sheet.fit(f);
      studio.look(f.camera);
      reach.value = reachOf(f.camera);
      focus.value = focusOf(f);
      const out = f.view.distance / reach.value / f.radius;
      small.value = 1 - 0.3 * Math.min(1, Math.max(0, (out - 0.7) / 1.2));
      if (f.changed) write(f);
      if (meetMore() || f.changed) sheetOf.needsUpdate = true;
      if (f.changed || f.moved) sort(f);
      sheet.draw(renderer, scene, f.camera);
    },
    dispose: () => bin.empty(),
  };
}

export const theme = painted({
  shell: 0.96,
  outline: (n) => {
    const k = n.progress === null ? 1.02 : GAUGE * 1.03;
    return [k * SIZE[rankOf(n)] * sizeNow(n), k * largest(n)];
  },
  css: {
    dark: { "--space": "#121114", "--label-bg": "rgb(8 8 11 / 0.6)" },
    light: { "--space": "#d9d2c8", "--label-bg": "rgb(250 249 246 / 0.78)" },
  },
  paint,
});
