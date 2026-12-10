/**
 * The airport in the land beyond the land: where it lies, what stands on it, and the aircraft of the agents as a
 * state machine over time. Pure logic, no DOM and no three.js; `three/airport.ts` draws it.
 *
 * What it means: **an agent comes by aircraft.** While an agent (Claude, Codex, OpenCode) is connected, an aircraft
 * with its name stands at a gate. When it connects the aircraft lands, when it leaves the aircraft takes off, and
 * while it works the tower and the light at its gate glow. Without an agent the airport is still: nothing moves
 * here unless it shows something real.
 *
 * **And its work comes and goes by small aircraft.** A small aircraft lands when an agent begins to call tools and
 * takes off when those calls have ended; the busier the agents, the denser the traffic (`setCalls`). Its pads lie
 * across the runway, apart from the gates, so the two kinds are told apart at a glance: the large aircraft at the
 * terminal are the agents, the small ones beyond the runway their calls.
 * - A shuttle gathers the calls of one agent that begin while it is on its way in; once it stands, later calls get
 *   the next one. It leaves when its own calls have ended, a long call keeps it standing with its light on. So calls
 *   in a row are a steady coming and going, a single call is one visit, and an idle agent leaves the field empty.
 * - More calls than the runway can carry share aircraft: there are `AIRPORT_PADS` pads and one runway, and nothing
 *   queues up beyond what happens now. The traffic never claims work that is over for longer than one visit takes.
 * - Where nothing moves by itself (reduced motion, the lowest graphics level, the map) a shuttle simply stands on
 *   its pad while its agent calls tools, with its light on while a call runs, and is gone a moment after.
 *
 * - **Place.** Outside the land, at a distance, at the middle of one of its sides (`AIRPORT_SIDE`). Its size is
 *   fixed in metres, in the scale of the buildings, whatever the size of the land. It is not a node: the camera
 *   frames the land as before, and picking, hover and selection never meet it.
 * - **Local frame.** Everything is laid out in two axes: `u` runs along the edge of the land, `v` away from it.
 *   The terminal faces the land, behind it the apron with the stands, the taxiway and, farthest out, the runway.
 *   Aircraft land in the direction of `u` and take off against it, so they come from and leave to the same side
 *   and never cross the land.
 * - **Time.** Where an aircraft is follows from the times at which agents came and went, not from the frames that
 *   were drawn: a view that drew nothing for a minute shows the same as one that drew every frame. There is one
 *   runway, used in both directions, so one aircraft is on it or in its air at a time (`runway` below), and one
 *   aircraft of an agent moves at a time, as they share the taxiway. A shuttle has its own way from the runway to
 *   its pad: it rolls to it or from it while another aircraft uses the runway, and waits at the edge until it is free.
 * - **A queue hurries the small ones.** While another aircraft waits for the runway, a shuttle that holds it plays its
 *   movement faster (`HURRY`, eased in over `HURRY_RAMP_MS`), and so does a shuttle that had to wait itself: two
 *   agents that call at nearly the same time do not keep the second waiting for long. A shuttle alone keeps its calm
 *   pace. The aircraft of the agents always keep theirs.
 */

import type { GroundBox, Ray, Vec3 } from "./math.js";

export type AirportSide = "east" | "west" | "north" | "south";

/**
 * The side of the land the airport lies on. East: the cities are ordered by rank with what everything depends on
 * at the bottom (south), so a coast with the harbour for packages belongs there; the top (north) is the horizon of
 * the first view, where the land runs into the haze; the panels of the window open at the left (west). East stays
 * free, is seen from the side in the first view, and the runway along it keeps every flight beside the land.
 */
export const AIRPORT_SIDE: AirportSide = "east";

/** Sizes in metres, in the scale of the buildings (a building is 4 to 20 m wide). `v` values are measured from the edge of the land. */
export const AIRPORT = {
  /** From the edge of the land to the wall of the terminal. */
  gap: 48,
  terminal: { half: 30, depth: 12, height: 7, hallHalf: 10, hallHeight: 9.5 },
  tower: { u: 38, v: 53, shaft: 4.4, height: 19, cab: 6.4, cabHeight: 3.2 },
  /** Where an aircraft stands: `u` per stand in the order they are taken, the first three at the terminal. */
  stands: [0, -24, 24, -48, 48] as readonly number[],
  gates: 3,
  /** `v` of the centre of a parked aircraft; its nose points at the terminal. */
  standV: 73,
  /** Half the width of the ground of one stand. */
  standHalf: 10,
  apronHalf: 62,
  taxiwayV: 100,
  taxiwayWidth: 9,
  taxiwayHalf: 104.5,
  runwayV: 130,
  runwayWidth: 16,
  runwayHalf: 110,
  /** `u` of the links between taxiway and runway: an end, the exit after landing, the entry for take-off. */
  connectors: [-100, 72, 100] as readonly number[],
  exitU: 72,
  entryU: 100,
  /** Where the wheels touch the runway, and where they leave it. */
  touchdownU: -75,
  liftoffU: -47,
  /** Length of the approach and of the climb over the ground, and the height at their far end. */
  approach: 430,
  approachHeight: 62,
  climb: 420,
  climbHeight: 80,
  /** `noseWheel`: how far the nose wheel is ahead of the middle of the aircraft. */
  aircraft: { length: 18, span: 16.7, height: 5.65, noseWheel: 6 },
  /**
   * The small aircraft of tool calls. `pads`: `u` of the place each stands at, across the runway, in the order they
   * are taken; `padLane`: how far beside it the lane runs it comes in on, before it turns round to face the runway.
   */
  pads: [36, 55, 74, 93] as readonly number[],
  padHalf: 8.5,
  padLane: 7,
  /** `v` of a standing shuttle and of the far end of its turn, both beyond the far edge of the runway, and of the end of the ground. */
  padV: 151,
  padTurnV: 157,
  padFarV: 168,
  /** The same model as an agent's aircraft, at this scale. */
  shuttle: { scale: 0.5, approach: 150, approachHeight: 22, roll: 62, takeoffRoll: 65, climb: 170, climbHeight: 36 },
} as const;

export const AIRPORT_STANDS = AIRPORT.stands.length;
export const AIRPORT_PADS = AIRPORT.pads.length;

/** What a flat piece of the airport is. A pad is the place of one small aircraft, beyond the runway. */
export const Surface = { Runway: 0, Taxiway: 1, Apron: 2, Stand: 3, Pad: 4 } as const;
export type Surface = (typeof Surface)[keyof typeof Surface];

export interface AirportSurface {
  kind: Surface;
  /** World space: min x, min z, width, depth. */
  rect: [number, number, number, number];
  /** The world axis its length runs along: 0 = x, 1 = z. */
  axis: 0 | 1;
  /** True if its length is counted against that axis (a stand: from the nose of the aircraft to its tail). */
  flip: boolean;
  /** Index of the stand, for a stand; else -1. */
  stand: number;
  /** Index of the pad, for a pad; else -1. */
  pad: number;
}

/** What a box of the airport is made of; the renderer gives each a colour. */
export const Part = { Wall: 0, Glass: 1, Shaft: 2, Cab: 3, Roof: 4, Bridge: 5, Mast: 6, Lamp: 7 } as const;
export type Part = (typeof Part)[keyof typeof Part];

export interface AirportBox {
  part: Part;
  /** World space: min x, min y, min z, max x, max y, max z. */
  box: [number, number, number, number, number, number];
  /** The stand whose light this is, for a lamp; else -1. */
  stand: number;
}

export interface AirportStand {
  /** Centre of a parked aircraft on the ground. */
  x: number;
  z: number;
  /** Radians, 0 faces +z: the nose points at the terminal. */
  heading: number;
  /** At the terminal (the others stand free on the apron). */
  gate: boolean;
}

export interface AirportSite {
  side: AirportSide;
  /** Middle of the edge of the land the airport lies at, and the two axes of its frame (x, z). */
  origin: [number, number];
  uAxis: [number, number];
  vAxis: [number, number];
  surfaces: AirportSurface[];
  boxes: AirportBox[];
  stands: AirportStand[];
  /** Where the small aircraft stand, across the runway: the nose points at the runway. */
  pads: AirportStand[];
  /** Everything that is built, and with the room in the air that arriving and leaving aircraft pass through. */
  bounds: GroundBox;
  airspace: GroundBox;
}

const NORMALS: Record<AirportSide, [number, number]> = { east: [1, 0], west: [-1, 0], north: [0, -1], south: [0, 1] };

/** The airport for a land (`lot` of node 0: min x, min z, width, depth). */
export function airportSite(land: readonly [number, number, number, number] | ArrayLike<number>, side: AirportSide = AIRPORT_SIDE): AirportSite {
  const [x, z, w, d] = [land[0] ?? 0, land[1] ?? 0, land[2] ?? 0, land[3] ?? 0];
  const n = NORMALS[side];
  const origin: [number, number] = [x + w / 2 + (n[0] * w) / 2, z + d / 2 + (n[1] * d) / 2];
  // East: u runs south, so aircraft come in from the north, the far side of the first view.
  const uAxis: [number, number] = [-n[1], n[0]];
  const site: AirportSite = { side, origin, uAxis, vAxis: n, surfaces: [], boxes: [], stands: [], pads: [], bounds: emptyBox(), airspace: emptyBox() };
  const A = AIRPORT;
  const v0 = A.gap;
  const v1 = v0 + A.terminal.depth;
  const taxiNear = A.taxiwayV - A.taxiwayWidth / 2;
  const taxiFar = A.taxiwayV + A.taxiwayWidth / 2;
  const runwayNear = A.runwayV - A.runwayWidth / 2;
  const runwayFar = A.runwayV + A.runwayWidth / 2;

  const surface = (kind: Surface, u0: number, va: number, u1: number, vb: number, along: "u" | "v", stand = -1, pad = -1) => {
    const axis = along === "u" ? uAxis : n;
    site.surfaces.push({ kind, rect: rectOf(site, u0, va, u1, vb), axis: axis[0] !== 0 ? 0 : 1, flip: axis[0] + axis[1] < 0, stand, pad });
  };
  // Painted in this order, each over the one before.
  surface(Surface.Runway, -A.runwayHalf, runwayNear, A.runwayHalf, runwayFar, "u");
  surface(Surface.Taxiway, -A.taxiwayHalf, taxiNear, A.taxiwayHalf, taxiFar, "u");
  for (const c of A.connectors) surface(Surface.Taxiway, c - A.taxiwayWidth / 2, taxiFar, c + A.taxiwayWidth / 2, runwayNear, "v");
  surface(Surface.Apron, -A.apronHalf, v1, A.apronHalf, taxiNear, "u");
  A.stands.forEach((u, k) => surface(Surface.Stand, u - A.standHalf, v1, u + A.standHalf, taxiNear, "v", k));
  // Across the runway: the ground of the small aircraft, and on it one pad each, counted from the runway outward.
  const padsFrom = Math.min(...A.pads) - A.padHalf - 2.5;
  const padsTo = Math.max(...A.pads) + A.padHalf + 2.5;
  surface(Surface.Apron, padsFrom, runwayFar, padsTo, A.padFarV, "u");
  A.pads.forEach((u, k) => {
    surface(Surface.Pad, u - A.padHalf, runwayFar, u + A.padHalf, A.padFarV, "v", -1, k);
    const [px, pz] = worldOf(site, u, A.padV);
    site.pads.push({ x: px, z: pz, heading: headingOf(site, 0, -1), gate: false });
  });

  const box = (part: Part, u0: number, va: number, u1: number, vb: number, y0: number, y1: number, stand = -1) => {
    const [bx, bz, bw, bd] = rectOf(site, u0, va, u1, vb);
    site.boxes.push({ part, box: [bx, y0, bz, bx + bw, y1, bz + bd], stand });
  };
  const T = A.terminal;
  // The walls stand a hand's width inside the footprint, so the glass on them stays within it.
  box(Part.Wall, -T.half, v0 + 0.08, T.half, v1 - 0.08, 0, T.height);
  box(Part.Wall, -T.hallHalf, v0 + 1, T.hallHalf, v1 - 1, T.height, T.hallHeight);
  // A band of glass on the side of the apron and on the side of the land.
  box(Part.Glass, -T.half + 2, v1 - 0.08, T.half - 2, v1, 2.2, 5.2);
  box(Part.Glass, -T.half + 2, v0, T.half - 2, v0 + 0.08, 2.2, 5.2);
  const W = A.tower;
  box(Part.Shaft, W.u - W.shaft / 2, W.v - W.shaft / 2, W.u + W.shaft / 2, W.v + W.shaft / 2, 0, W.height);
  box(Part.Cab, W.u - W.cab / 2, W.v - W.cab / 2, W.u + W.cab / 2, W.v + W.cab / 2, W.height, W.height + W.cabHeight);
  box(Part.Roof, W.u - W.cab / 2 - 0.3, W.v - W.cab / 2 - 0.3, W.u + W.cab / 2 + 0.3, W.v + W.cab / 2 + 0.3, W.height + W.cabHeight, W.height + W.cabHeight + 0.5);
  box(Part.Mast, W.u - 0.15, W.v - 0.15, W.u + 0.15, W.v + 0.15, W.height + W.cabHeight + 0.5, W.height + W.cabHeight + 3.8);
  A.stands.forEach((u, k) => {
    if (k < A.gates) {
      // A bridge from the terminal to the nose, and the light of the gate above it.
      box(Part.Bridge, u - 1.1, v1, u + 1.1, v1 + 3.8, 2.3, 4.4);
      box(Part.Lamp, u - 1.0, v1, u + 1.0, v1 + 0.5, 5.5, 6.4, k);
    } else {
      box(Part.Mast, u - 0.2, v1 + 1.0, u + 0.2, v1 + 1.4, 0, 6);
      box(Part.Lamp, u - 1.0, v1 + 0.9, u + 1.0, v1 + 1.5, 6, 6.7, k);
    }
    const [sx, sz] = worldOf(site, u, A.standV);
    site.stands.push({ x: sx, z: sz, heading: headingOf(site, 0, -1), gate: k < A.gates });
  });

  site.bounds = boxOf(site, -A.runwayHalf, v0, A.runwayHalf, A.padFarV, W.height + W.cabHeight + 4);
  const far = Math.min(A.touchdownU - A.approach, A.liftoffU - A.climb) - 10;
  site.airspace = boxOf(site, far, v0, A.runwayHalf, A.padFarV, Math.max(A.approachHeight, A.climbHeight) + 6);
  return site;
}

/** True if two sites are the same airport at the same place. */
export function sameSite(a: AirportSite | null, b: AirportSite | null): boolean {
  if (!a || !b) return a === b;
  return a.side === b.side && a.origin[0] === b.origin[0] && a.origin[1] === b.origin[1];
}

function emptyBox(): GroundBox {
  return { minX: 0, minZ: 0, maxX: 0, maxZ: 0, height: 0 };
}

/** A point of the frame of the airport in world space (x, z). */
export function worldOf(site: Pick<AirportSite, "origin" | "uAxis" | "vAxis">, u: number, v: number): [number, number] {
  return [site.origin[0] + u * site.uAxis[0] + v * site.vAxis[0], site.origin[1] + u * site.uAxis[1] + v * site.vAxis[1]];
}

/** Compass heading (radians, 0 faces +z) of a direction given in the frame of the airport. */
export function headingOf(site: Pick<AirportSite, "uAxis" | "vAxis">, du: number, dv: number): number {
  return Math.atan2(du * site.uAxis[0] + dv * site.vAxis[0], du * site.uAxis[1] + dv * site.vAxis[1]);
}

function rectOf(site: AirportSite, u0: number, v0: number, u1: number, v1: number): [number, number, number, number] {
  const a = worldOf(site, u0, v0);
  const b = worldOf(site, u1, v1);
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])];
}

function boxOf(site: AirportSite, u0: number, v0: number, u1: number, v1: number, height: number): GroundBox {
  const [x, z, w, d] = rectOf(site, u0, v0, u1, v1);
  return { minX: x, minZ: z, maxX: x + w, maxZ: z + d, height };
}

// ---------------------------------------------------------------------------------------------------------
// Routes: the way of one aircraft, as a line in space with a speed at its stations.

export type AircraftPhase = "away" | "approach" | "landing" | "taxi-in" | "gate" | "taxi-out" | "takeoff";

export interface AircraftPose {
  phase: AircraftPhase;
  x: number;
  /** Height of the wheels above the ground. */
  y: number;
  z: number;
  /** Radians, 0 faces +z. */
  heading: number;
  /** Radians, positive with the nose up. */
  pitch: number;
  /** 0 not there .. 1 there: an aircraft appears at the start of its approach and is gone at the end of its climb. */
  fade: number;
}

interface RoutePoint {
  u: number;
  v: number;
  /** Height above the ground. Default 0. */
  h?: number;
  /** Radius the corner at this point is rounded with. */
  r?: number;
  /** Metres per second when passing this point. */
  speed: number;
  /** The phase that begins here. */
  phase?: AircraftPhase;
}

interface RouteLeg {
  /** The aircraft is pushed backwards along this leg: its nose points against the way it moves. */
  reverse?: boolean;
  /** Seconds it stands still before this leg. */
  hold?: number;
  points: RoutePoint[];
}

/** Straight pieces a rounded corner is made of. */
const CORNER_STEPS = 10;
/** Seconds an aircraft takes to appear and to be gone. */
const FADE_SECONDS = 1.2;
/** Nose-up attitude in flight, radians, on top of the slope of the path. */
const FLIGHT_ATTITUDE = 0.09;

export class Route {
  /** Seconds from the first point to the last. */
  readonly duration: number;
  /** Metres. */
  readonly length: number;

  private readonly xs: number[] = [];
  private readonly ys: number[] = [];
  private readonly zs: number[] = [];
  private readonly heading: number[] = [];
  private readonly pitch: number[] = [];
  private readonly cum: number[] = [];
  private readonly stations: { s: number; v: number; t: number }[] = [];
  private readonly phases: { s: number; phase: AircraftPhase }[] = [];

  constructor(site: AirportSite, legs: readonly RouteLeg[], private readonly fadeIn: boolean, private readonly fadeOut: boolean) {
    let s = 0;
    let t = 0;
    for (const leg of legs) {
      const first = this.xs.length;
      const marks: number[] = [];
      const local: Vec3[] = [];
      // Corners become curves: from `r` before the point to `r` after it, pulled towards the point.
      leg.points.forEach((p, k) => {
        const here: Vec3 = [p.u, p.h ?? 0, p.v];
        const before = leg.points[k - 1];
        const after = leg.points[k + 1];
        if (!before || !after || !p.r) {
          marks.push(local.length);
          local.push(here);
          return;
        }
        // Two corners in a row share the way between them.
        const a = towards(here, [before.u, before.h ?? 0, before.v], p.r, before.r ? 0.5 : 1);
        const b = towards(here, [after.u, after.h ?? 0, after.v], p.r, after.r ? 0.5 : 1);
        for (let i = 0; i <= CORNER_STEPS; i++) {
          const q = i / CORNER_STEPS;
          if (i === CORNER_STEPS / 2) marks.push(local.length);
          local.push([0, 1, 2].map((c) => (1 - q) * (1 - q) * a[c]! + 2 * q * (1 - q) * here[c]! + q * q * b[c]!) as Vec3);
        }
      });
      for (const p of local) {
        const [x, z] = worldOf(site, p[0], p[2]);
        const n = this.xs.length;
        if (n > first) s += Math.hypot(x - this.xs[n - 1]!, p[1] - this.ys[n - 1]!, z - this.zs[n - 1]!);
        this.xs.push(x);
        this.ys.push(p[1]);
        this.zs.push(z);
        this.cum.push(s);
      }
      // Direction at every sample: the mean of the pieces before and after it, so a curve turns evenly.
      const last = this.xs.length - 1;
      for (let i = first; i <= last; i++) {
        const a = Math.max(first, i - 1);
        const b = Math.min(last, i + 1);
        const dx = this.xs[b]! - this.xs[a]!;
        const dy = this.ys[b]! - this.ys[a]!;
        const dz = this.zs[b]! - this.zs[a]!;
        const flying = Math.min(1, this.ys[i]! / 4);
        this.heading.push(Math.atan2(dx, dz) + (leg.reverse ? Math.PI : 0));
        this.pitch.push(leg.reverse ? 0 : Math.atan2(dy, Math.hypot(dx, dz)) + FLIGHT_ATTITUDE * flying * flying * (3 - 2 * flying));
      }
      // Stations: constant acceleration from one to the next.
      t += leg.hold ?? 0;
      leg.points.forEach((p, k) => {
        const at = this.cum[first + marks[k]!]!;
        const prev = this.stations[this.stations.length - 1];
        if (prev && k > 0) t += (2 * (at - prev.s)) / Math.max(0.2, prev.v + p.speed);
        this.stations.push({ s: at, v: p.speed, t });
        if (p.phase) this.phases.push({ s: at, phase: p.phase });
      });
    }
    this.length = s;
    this.duration = t;
  }

  /** Seconds after setting out at which a phase begins; the whole duration if the route has no such phase. */
  phaseStart(phase: AircraftPhase): number {
    const mark = this.phases.find((p) => p.phase === phase);
    if (!mark) return this.duration;
    return this.stations.find((s) => s.s >= mark.s - 1e-9)?.t ?? this.duration;
  }

  /** Where the aircraft is `seconds` after it set out. Before the start it is at the first point, after the end at the last. */
  poseAt(seconds: number, out: AircraftPose = emptyPose()): AircraftPose {
    const t = Math.max(0, Math.min(this.duration, seconds));
    const stations = this.stations;
    let k = 0;
    while (k + 2 < stations.length && stations[k + 1]!.t <= t) k++;
    const a = stations[k]!;
    const b = stations[k + 1] ?? a;
    let s = a.s;
    if (b.s > a.s && b.t > a.t) {
      const tau = Math.min(t, b.t) - a.t;
      const accel = (b.v * b.v - a.v * a.v) / (2 * (b.s - a.s));
      // A hold before a leg counts into the time between two stations at the same place; here both move.
      s = Math.max(a.s, Math.min(b.s, a.s + a.v * tau + 0.5 * accel * tau * tau));
    } else if (t >= b.t) s = b.s;

    // The piece of the line at `s`: the last sample at or before it, and the next. Where two legs meet, the samples
    // coincide in place and direction, so either of them is right.
    const cum = this.cum;
    let lo = 0;
    let top = cum.length - 1;
    while (top - lo > 1) {
      const mid = (lo + top) >> 1;
      if (cum[mid]! <= s) lo = mid;
      else top = mid;
    }
    if (cum[top]! <= s) lo = top;
    const hi = Math.min(cum.length - 1, lo + 1);
    const span = cum[hi]! - cum[lo]!;
    const q = span > 1e-9 ? (s - cum[lo]!) / span : 0;
    out.x = this.xs[lo]! + (this.xs[hi]! - this.xs[lo]!) * q;
    out.y = this.ys[lo]! + (this.ys[hi]! - this.ys[lo]!) * q;
    out.z = this.zs[lo]! + (this.zs[hi]! - this.zs[lo]!) * q;
    out.heading = mixAngle(this.heading[lo]!, this.heading[hi]!, q);
    out.pitch = this.pitch[lo]! + (this.pitch[hi]! - this.pitch[lo]!) * q;
    let phase: AircraftPhase = this.phases[0]?.phase ?? "away";
    for (const p of this.phases) if (p.s <= s) phase = p.phase;
    out.phase = phase;
    const into = this.fadeIn ? Math.min(1, t / FADE_SECONDS) : 1;
    const left = this.fadeOut ? Math.min(1, (this.duration - t) / FADE_SECONDS) : 1;
    out.fade = Math.max(0, Math.min(into, left));
    return out;
  }
}

function emptyPose(): AircraftPose {
  return { phase: "away", x: 0, y: 0, z: 0, heading: 0, pitch: 0, fade: 0 };
}

/** The point `distance` away from `from` on the way to `to`, at most the share `most` of the way. */
function towards(from: Vec3, to: Vec3, distance: number, most: number): Vec3 {
  const d: Vec3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  const length = Math.hypot(d[0], d[1], d[2]);
  const q = length > 1e-9 ? Math.min(most, distance / length) : 0;
  return [from[0] + d[0] * q, from[1] + d[1] * q, from[2] + d[2] * q];
}

/** From angle `a` to angle `b` the short way round. */
function mixAngle(a: number, b: number, q: number): number {
  let d = (b - a) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d < -Math.PI) d += 2 * Math.PI;
  return a + d * q;
}

const TAXI = 9;
const PUSH = 3.5;

/** Approach, landing and the way to a stand. */
export function arrivalRoute(site: AirportSite, stand: number): Route {
  const A = AIRPORT;
  const u = A.stands[stand] ?? 0;
  const [r, t] = [A.runwayV, A.taxiwayV];
  return new Route(
    site,
    [
      {
        points: [
          { u: A.touchdownU - A.approach, v: r, h: A.approachHeight, speed: 46, phase: "approach" },
          // The flare: the last metres come down more gently.
          { u: A.touchdownU - 55, v: r, h: 4.5, r: 40, speed: 41 },
          { u: A.touchdownU, v: r, r: 15, speed: 38, phase: "landing" },
          { u: A.exitU - 10, v: r, speed: TAXI },
          { u: A.exitU, v: r, r: 10, speed: TAXI, phase: "taxi-in" },
          { u: A.exitU, v: t, r: 10, speed: TAXI },
          { u, v: t, r: 8, speed: TAXI },
          { u, v: A.standV + 12, speed: 7 },
          { u, v: A.standV, speed: 0 },
        ],
      },
    ],
    true,
    false,
  );
}

/** Pushed back from a stand, to the runway, take-off and climb. */
export function departureRoute(site: AirportSite, stand: number): Route {
  const A = AIRPORT;
  const u = A.stands[stand] ?? 0;
  const [r, t] = [A.runwayV, A.taxiwayV];
  return new Route(
    site,
    [
      {
        reverse: true,
        points: [
          { u, v: A.standV, speed: 0, phase: "taxi-out" },
          { u, v: A.standV + 3, speed: PUSH },
          // Backwards round the corner onto the taxiway, the tail first: the nose ends up pointing at the entry.
          { u, v: t, r: 8, speed: PUSH },
          { u: u - 8, v: t, speed: PUSH },
          { u: u - 11, v: t, speed: 0 },
        ],
      },
      {
        hold: 1.2,
        points: [
          { u: u - 11, v: t, speed: 0 },
          { u: u - 3, v: t, speed: TAXI },
          { u: A.entryU, v: t, r: 10, speed: TAXI },
          { u: A.entryU, v: r, r: 10, speed: 7 },
          { u: A.entryU - 12, v: r, speed: 6, phase: "takeoff" },
          { u: A.liftoffU, v: r, r: 30, speed: 44 },
          { u: A.liftoffU - A.climb, v: r, h: A.climbHeight, speed: 50 },
        ],
      },
    ],
    false,
    true,
  );
}

/** A small aircraft: a short approach, a short roll, off the runway to its pad, and round to face the runway. */
export function shuttleArrivalRoute(site: AirportSite, pad: number): Route {
  const A = AIRPORT;
  const S = A.shuttle;
  const u = A.pads[pad] ?? 0;
  const lane = u - A.padLane;
  const touchdown = lane - S.roll;
  const r = A.runwayV;
  return new Route(
    site,
    [
      {
        points: [
          { u: touchdown - S.approach, v: r, h: S.approachHeight, speed: 27, phase: "approach" },
          { u: touchdown - 28, v: r, h: 2.2, r: 18, speed: 23 },
          { u: touchdown, v: r, r: 8, speed: 21, phase: "landing" },
          { u: lane - 9, v: r, speed: 7.5 },
          { u: lane, v: r, r: 6, speed: 7, phase: "taxi-in" },
          // In beside its place, round at the far end, and back to it: it stands facing the runway. The two
          // corners leave a straight step between them, so the nose turns evenly through both.
          { u: lane, v: A.padTurnV, r: A.padLane / 2 - 0.5, speed: 4 },
          { u, v: A.padTurnV, r: A.padLane / 2 - 0.5, speed: 4 },
          { u, v: A.padV, speed: 0 },
        ],
      },
    ],
    true,
    false,
  );
}

/** A small aircraft from its pad straight onto the runway, a short roll and away. */
export function shuttleDepartureRoute(site: AirportSite, pad: number): Route {
  const A = AIRPORT;
  const S = A.shuttle;
  const u = A.pads[pad] ?? 0;
  const r = A.runwayV;
  return new Route(
    site,
    [
      {
        points: [
          { u, v: A.padV, speed: 0, phase: "taxi-out" },
          { u, v: A.padV - 6, speed: 6 },
          { u, v: r, r: 6, speed: 6 },
          { u: u - 10, v: r, speed: 6, phase: "takeoff" },
          { u: u - 10 - S.takeoffRoll, v: r, r: 16, speed: 27 },
          { u: u - 10 - S.takeoffRoll - S.climb, v: r, h: S.climbHeight, speed: 31 },
        ],
      },
    ],
    false,
    true,
  );
}

/** A small aircraft standing at its pad. */
export function padPose(site: AirportSite, pad: number, out: AircraftPose = emptyPose()): AircraftPose {
  const s = site.pads[pad]!;
  out.phase = "gate";
  out.x = s.x;
  out.y = 0;
  out.z = s.z;
  out.heading = s.heading;
  out.pitch = 0;
  out.fade = 1;
  return out;
}

/** An aircraft standing at its stand. */
export function standPose(site: AirportSite, stand: number, out: AircraftPose = emptyPose()): AircraftPose {
  const s = site.stands[stand]!;
  out.phase = "gate";
  out.x = s.x;
  out.y = 0;
  out.z = s.z;
  out.heading = s.heading;
  out.pitch = 0;
  out.fade = 1;
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// Traffic: which agent has which stand, which calls ride in which small aircraft, and where each is at a time.

/** One connected agent, as the view knows it. The name is what tells agents apart. */
export interface AgentPresence {
  /** Display name: "Claude", "Codex", "OpenCode". */
  name: string;
  /** True while the agent works (see `app/agents.ts`). */
  working: boolean;
}

/** One tool call of an agent, as the view knows it from the agent's timeline. */
export interface AgentCall {
  /** Unique, and the same for as long as the call is named. */
  id: string;
  /** What tells its agent from the others (the key of its lane in the timeline). */
  agent: string;
  /** The agent's display name: "Claude", "Codex #2". */
  name: string;
  /** True while the call runs. */
  running: boolean;
}

export interface AircraftState extends AircraftPose {
  /** Name of the agent; "" while the stand is free. */
  name: string;
}

/** A small aircraft of tool calls at its pad, or on its way to or from it. */
export interface ShuttleState extends AircraftPose {
  /** Display name of the agent whose calls it carries; "" while the pad is free. */
  name: string;
  /** How many calls it carries, and how many of them still run. */
  calls: number;
  running: number;
}

type SlotState = "free" | "wait-arrival" | "arriving" | "gate" | "wait-departure" | "departing";

interface Slot {
  name: string;
  /** The agent is connected. */
  present: boolean;
  working: boolean;
  state: SlotState;
  /** Milliseconds: when the movement it waits for was asked for, or when the one it makes began. */
  at: number;
}

/** A small aircraft and the calls it carries. `gate` is standing on its pad. */
interface Shuttle {
  agent: string;
  name: string;
  state: SlotState;
  /** As for a slot. */
  at: number;
  /** Its calls: true while one runs. */
  calls: Map<string, boolean>;
  /** When it came to stand. */
  stoodAt: number;
  /** Counts up with every shuttle sent: the newest of an agent is the one its next call joins. */
  born: number;
  /** While it moves: from when on it hurries (`routeMs`); Infinity while it keeps its calm pace. */
  hurry: number;
}

/** A light on its way: from the value it had when it was switched, at the time it was switched. */
interface Light {
  on: boolean;
  from: number;
  at: number;
  value: number;
}

/** Milliseconds the runway rests between two movements. */
export const RUNWAY_GAP_MS = 1500;
/** An aircraft whose agent left while it was still arriving stands at its gate this long before it leaves. */
export const GATE_PAUSE_MS = 2000;
/** Time a light takes to come on and to go out: a calm change, never a blink. */
export const GLOW_MS = 900;
/** A small aircraft stands at least this long before it leaves again. */
export const PAD_PAUSE_MS = 2500;
/**
 * Where nothing moves by itself, a small aircraft stays this long after the last call of its agent ended: an agent
 * that calls one tool after the other keeps one aircraft standing, instead of one that comes and goes with every call.
 */
export const PAD_LINGER_MS = 8000;
/** Seconds an aircraft takes to be clear of the runway after it turned off it, and to reach it before it lines up. */
const RUNWAY_CLEAR_SECONDS = 2.5;
/** How much faster a shuttle moves while another aircraft waits for the runway, and how long it takes to get there. */
export const HURRY = 1.75;
export const HURRY_RAMP_MS = 1000;
/** Route time covered while the pace rises from 1 to `HURRY`. */
const HURRY_RAMP_ROUTE_MS = HURRY_RAMP_MS * (1 + HURRY) / 2;

/**
 * Milliseconds of its route a movement that began at `start` has covered at `now`, when it hurries from `hurry` on
 * (Infinity: never). The pace rises evenly from 1 to `HURRY` over `HURRY_RAMP_MS`, so the aircraft speeds up without a jump.
 */
export function routeMs(start: number, hurry: number, now: number): number {
  if (now <= hurry) return now - start;
  const calm = hurry - start;
  const u = now - hurry;
  if (u <= HURRY_RAMP_MS) return calm + u + ((HURRY - 1) * u * u) / (2 * HURRY_RAMP_MS);
  return calm + HURRY_RAMP_ROUTE_MS + HURRY * (u - HURRY_RAMP_MS);
}

/** The time at which a movement as in `routeMs` has covered `route` milliseconds of its route. */
export function wallMs(start: number, hurry: number, route: number): number {
  const calm = hurry - start;
  if (route <= calm) return start + route;
  const r = route - calm;
  if (r >= HURRY_RAMP_ROUTE_MS) return hurry + HURRY_RAMP_MS + (r - HURRY_RAMP_ROUTE_MS) / HURRY;
  // u + k u² = r, the time into the ramp.
  const k = (HURRY - 1) / (2 * HURRY_RAMP_MS);
  return hurry + (Math.sqrt(1 + 4 * k * r) - 1) / (2 * k);
}

export class AirportTraffic {
  /** One entry per stand; `phase` is `away` while nothing is to be drawn there. */
  readonly aircraft: AircraftState[];
  /** One entry per pad of the small aircraft, as `aircraft`. */
  readonly shuttles: ShuttleState[];
  /** Light of each stand, 0 .. 1: on while the agent whose aircraft stands there works. */
  readonly glow: Float32Array;
  /** Light of each pad, 0 .. 1: on while a call of the small aircraft that stands there runs. */
  readonly padGlow: Float32Array;
  /** Light of the tower, 0 .. 1: on while any agent works or any call runs. */
  tower = 0;
  /** Counts up whenever a pose or a light changed. */
  version = 0;
  /** Counts up whenever an aircraft reached or left a stand or a pad: the names there changed. */
  standing = 0;
  /**
   * The time (of the clock of `update`) at which something changes although nothing moves until then: a small
   * aircraft that stands where nothing moves is gone a while after its calls. Infinity if nothing is due. A view asks
   * again at that time; until then it needs no frame.
   */
  wakeAt = Infinity;

  private readonly slots: Slot[];
  private readonly pads: Shuttle[];
  /** Agents for whom no stand is free, in the order they came. */
  private waiting: AgentPresence[] = [];
  /** The aircraft of an agent that moves, and when the next one may: they share the taxiway. */
  private active = -1;
  private freeAt = -Infinity;
  /** When the runway and its air are free again, for any aircraft. */
  private runwayFreeAt = -Infinity;
  /** Nothing moves by itself: aircraft stand or are gone at once (`setStill`). */
  private still = false;
  /** The calls named last: the pad whose aircraft carries each (-1: none had room), and whether it ran. */
  private readonly known = new Map<string, { pad: number; running: boolean }>();
  private born = 0;
  /** The lights of the stands, and that of the tower last; then those of the pads. */
  private readonly lights: Light[];
  private readonly padLights: Light[];
  private readonly arrivals: (Route | undefined)[] = [];
  private readonly departures: (Route | undefined)[] = [];
  private readonly padArrivals: (Route | undefined)[] = [];
  private readonly padDepartures: (Route | undefined)[] = [];

  constructor(readonly site: AirportSite) {
    const n = site.stands.length;
    const m = site.pads.length;
    const light = (): Light => ({ on: false, from: 0, at: 0, value: 0 });
    this.slots = Array.from({ length: n }, () => ({ name: "", present: false, working: false, state: "free" as SlotState, at: 0 }));
    this.pads = Array.from({ length: m }, () => ({ agent: "", name: "", state: "free" as SlotState, at: 0, calls: new Map<string, boolean>(), stoodAt: 0, born: 0, hurry: Infinity }));
    this.aircraft = Array.from({ length: n }, () => ({ ...emptyPose(), name: "" }));
    this.shuttles = Array.from({ length: m }, () => ({ ...emptyPose(), name: "", calls: 0, running: 0 }));
    this.glow = new Float32Array(n);
    this.padGlow = new Float32Array(m);
    this.lights = Array.from({ length: n + 1 }, light);
    this.padLights = Array.from({ length: m }, light);
  }

  /**
   * The agents that are connected now. An agent that is new lands, one that is missing takes off; with
   * `animate: false` (the page has just loaded, motion is unwanted or unseen) aircraft stand at their stands or are
   * gone at once. Agents are told apart by their name; a name that occurs twice counts once.
   */
  set(agents: readonly AgentPresence[], now: number, animate = true): void {
    this.advance(now);
    const wanted = new Map<string, AgentPresence>();
    for (const agent of agents) if (agent.name !== "" && !wanted.has(agent.name)) wanted.set(agent.name, agent);
    for (const slot of this.slots) {
      if (slot.state === "free") continue;
      const agent = wanted.get(slot.name);
      if (agent) {
        slot.working = agent.working;
        if (!slot.present) {
          slot.present = true;
          // Not pushed back yet: it simply stays.
          if (slot.state === "wait-departure") slot.state = "gate";
        }
        wanted.delete(slot.name);
      } else if (slot.present) {
        slot.present = false;
        slot.working = false;
        if (slot.state === "gate") {
          slot.state = "wait-departure";
          slot.at = now;
        } else if (slot.state === "wait-arrival") this.release(slot);
      }
    }
    this.waiting = [...wanted.values()];
    this.seat(now);
    if (!animate || this.still) this.settle(now);
    this.update(now);
  }

  /**
   * The tool calls of the agents as they are known now: every call that runs, and those that ended a moment ago.
   * A call that is new lands with a small aircraft, and when the calls of an aircraft have ended it takes off (see
   * the head of this file); a call that is no longer named has ended. With `animate: false` aircraft stand on their
   * pads or are gone at once, as in `set`.
   */
  setCalls(calls: readonly AgentCall[], now: number, animate = true): void {
    this.advance(now);
    const named = new Set<string>();
    for (const call of calls) {
      if (call.id === "" || named.has(call.id)) continue;
      named.add(call.id);
      const before = this.known.get(call.id);
      if (!before) this.known.set(call.id, { pad: this.board(call, now), running: call.running });
      else if (before.running && !call.running) {
        before.running = false;
        this.callEnded(call.id, before.pad, now);
      }
    }
    for (const [id, call] of this.known) {
      if (named.has(id)) continue;
      if (call.running) this.callEnded(id, call.pad, now);
      this.known.delete(id);
    }
    if (!animate || this.still) this.settle(now);
    this.update(now);
  }

  /**
   * Whether nothing moves by itself from now on (reduced motion, the lowest graphics level, a map): aircraft then
   * stand or are gone at once, whatever `set` and `setCalls` are told, and a small aircraft stays for a while after
   * its calls (`PAD_LINGER_MS`) instead of leaving with each of them.
   */
  setStill(on: boolean, now: number): void {
    if (on === this.still) return;
    this.advance(now);
    this.still = on;
    if (on) this.settle(now);
    this.update(now);
  }

  /** Ends every movement at once: who is connected stands at a stand, everything else is gone. */
  settle(now: number): void {
    for (const slot of this.slots) {
      if (slot.state === "free") continue;
      if (slot.present) slot.state = "gate";
      else this.release(slot);
    }
    for (const pad of this.pads) {
      if (pad.state === "free") continue;
      const standing = pad.state === "gate" || pad.state === "wait-departure";
      if (running(pad) > 0) {
        if (!standing) pad.stoodAt = now;
        pad.state = "gate";
      } else if (this.still) {
        // Its calls are over: it lingers, so the next call of its agent finds it standing.
        if (pad.state !== "wait-departure") pad.at = now + PAD_LINGER_MS;
        if (!standing) pad.stoodAt = now;
        pad.state = "wait-departure";
      } else this.clear(pad);
    }
    this.active = -1;
    this.freeAt = now;
    this.runwayFreeAt = now;
    this.seat(now);
    for (const slot of this.slots) if (slot.state === "wait-arrival") slot.state = "gate";
    this.standing++;
    this.version++;
  }

  /**
   * Brings everything to the time `now` (milliseconds of a clock that only runs forward). Returns true while
   * something moves, waits to move or a light changes: then the next frame shows something new.
   */
  update(now: number): boolean {
    this.advance(now);
    let busy = this.active >= 0;
    let moving = busy;
    const pose = this.aircraft;
    let towerOn = this.waiting.some((a) => a.working);
    this.slots.forEach((slot, k) => {
      const out = pose[k]!;
      const before = out.phase;
      out.name = slot.state === "free" ? "" : slot.name;
      if (slot.state === "arriving") this.arrival(k).poseAt((now - slot.at) / 1000, out);
      else if (slot.state === "departing") this.departure(k).poseAt((now - slot.at) / 1000, out);
      else if (slot.state === "gate" || slot.state === "wait-departure") standPose(this.site, k, out);
      else gone(out);
      if (slot.state === "wait-arrival" || slot.state === "wait-departure") busy = true;
      if (out.phase !== before) this.version++;
      const here = slot.present && slot.working;
      if (here && slot.state !== "free" && slot.state !== "wait-arrival") towerOn = true;
      const lamp = this.lights[k]!;
      if (this.ease(lamp, here && slot.state === "gate", now)) busy = true;
      this.glow[k] = lamp.value;
    });
    let wake = Infinity;
    this.pads.forEach((pad, k) => {
      const out = this.shuttles[k]!;
      const before = out.phase;
      const runs = pad.state === "free" ? 0 : running(pad);
      out.name = pad.state === "free" ? "" : pad.name;
      out.calls = pad.state === "free" ? 0 : pad.calls.size;
      out.running = runs;
      const stands = pad.state === "gate" || pad.state === "wait-departure";
      if (pad.state === "arriving") this.padArrival(k).poseAt(routeMs(pad.at, pad.hurry, now) / 1000, out);
      else if (pad.state === "departing") this.padDeparture(k).poseAt(routeMs(pad.at, pad.hurry, now) / 1000, out);
      else if (stands) padPose(this.site, k, out);
      else gone(out);
      if (pad.state === "arriving" || pad.state === "departing") busy = moving = true;
      else if (pad.state === "wait-arrival") busy = true;
      else if (pad.state === "wait-departure") {
        // Where nothing moves it only stands until its time is over: no frame is needed for that.
        if (this.still) wake = Math.min(wake, pad.at);
        else busy = true;
      }
      if (out.phase !== before) this.version++;
      if (runs > 0) towerOn = true;
      const lamp = this.padLights[k]!;
      if (this.ease(lamp, runs > 0 && stands, now)) busy = true;
      this.padGlow[k] = lamp.value;
    });
    this.wakeAt = wake;
    const tower = this.lights[this.slots.length]!;
    if (this.ease(tower, towerOn, now)) busy = true;
    this.tower = tower.value;
    if (moving) this.version++;
    return busy;
  }

  /** The stand of an agent, or -1 if it has none (yet). */
  standOf(name: string): number {
    return this.slots.findIndex((s) => s.state !== "free" && s.name === name);
  }

  /**
   * The names to write at the small aircraft that stand: none while they all carry the calls of one agent (its
   * aircraft at the terminal says who that is), each its agent's while there are several to tell apart.
   */
  padNames(): string[] {
    const standing = this.pads.filter((p) => p.state === "gate" || p.state === "wait-departure");
    const several = new Set(standing.map((p) => p.agent)).size > 1;
    return this.pads.map((p) => (several && standing.includes(p) ? p.name : ""));
  }

  /** Agents that are connected but found no free stand. */
  get unseated(): readonly AgentPresence[] {
    return this.waiting;
  }

  /** True while an aircraft is on its way (not while one only waits for the runway). */
  get moving(): boolean {
    return this.active >= 0 || this.pads.some((p) => p.state === "arriving" || p.state === "departing");
  }

  /** Moves a light towards on or off. Returns true while it is on its way. */
  private ease(light: Light, on: boolean, now: number): boolean {
    if (on !== light.on) {
      light.on = on;
      light.from = light.value;
      light.at = now;
    }
    const q = Math.max(0, now - light.at) / GLOW_MS;
    const value = on ? Math.min(1, light.from + q) : Math.max(0, light.from - q);
    if (value !== light.value) {
      light.value = value;
      this.version++;
    }
    return value !== (on ? 1 : 0);
  }

  private arrival(stand: number): Route {
    return (this.arrivals[stand] ??= arrivalRoute(this.site, stand));
  }

  private departure(stand: number): Route {
    return (this.departures[stand] ??= departureRoute(this.site, stand));
  }

  private padArrival(pad: number): Route {
    return (this.padArrivals[pad] ??= shuttleArrivalRoute(this.site, pad));
  }

  private padDeparture(pad: number): Route {
    return (this.padDepartures[pad] ??= shuttleDepartureRoute(this.site, pad));
  }

  private release(slot: Slot): void {
    slot.name = "";
    slot.present = false;
    slot.working = false;
    slot.state = "free";
  }

  private clear(pad: Shuttle): void {
    pad.agent = "";
    pad.name = "";
    pad.state = "free";
    pad.calls = new Map();
  }

  /** Gives free stands to the agents that wait for one, in the order they came. */
  private seat(at: number): void {
    while (this.waiting.length > 0) {
      const slot = this.slots.find((s) => s.state === "free");
      if (!slot) return;
      const agent = this.waiting.shift()!;
      slot.name = agent.name;
      slot.present = true;
      slot.working = agent.working;
      slot.state = "wait-arrival";
      slot.at = at;
    }
  }

  /** The pad whose aircraft is the newest of an agent (or of any, with null) in one of the states; -1 for none. */
  private newest(agent: string | null, states: readonly SlotState[]): number {
    let best = -1;
    this.pads.forEach((pad, k) => {
      if (!states.includes(pad.state) || (agent !== null && pad.agent !== agent)) return;
      if (best < 0 || pad.born > this.pads[best]!.born) best = k;
    });
    return best;
  }

  /** Puts a call that is new into a small aircraft, and says into which (-1: none has room and none can take it). */
  private board(call: AgentCall, now: number): number {
    const inbound: SlotState[] = ["wait-arrival", "arriving"];
    const standing: SlotState[] = ["gate", "wait-departure"];
    // The one of its agent that is still on its way in gathers what begins meanwhile.
    let k = this.newest(call.agent, inbound);
    // Where nothing moves, the one that stands for its agent stays while the agent goes on.
    if (k < 0 && this.still) k = this.newest(call.agent, standing);
    if (k < 0) {
      k = this.pads.findIndex((p) => p.state === "free");
      if (k >= 0) {
        const pad = this.pads[k]!;
        pad.agent = call.agent;
        pad.name = call.name;
        pad.state = "wait-arrival";
        pad.at = now;
        pad.born = ++this.born;
      }
    }
    // Every pad is taken: with the one of its agent that stands, else with any that has not left yet.
    if (k < 0) k = this.newest(call.agent, standing);
    if (k < 0) k = this.newest(null, [...inbound, ...standing]);
    if (k < 0) return -1;
    const pad = this.pads[k]!;
    pad.calls.set(call.id, call.running);
    if (pad.state === "wait-departure") {
      // Not gone yet: it stays for a call that runs, and where nothing moves a while longer for one that is over.
      if (call.running) pad.state = "gate";
      else if (this.still) pad.at = now + PAD_LINGER_MS;
    }
    return k;
  }

  private callEnded(id: string, k: number, now: number): void {
    const pad = this.pads[k];
    // The pad may carry another aircraft by now: then the call left with the one before.
    if (!pad || pad.state === "free" || !pad.calls.has(id)) return;
    pad.calls.set(id, false);
    this.rest(pad, now);
  }

  /** An aircraft that stands with all its calls over asks to leave: after its pause, or where nothing moves after a while. */
  private rest(pad: Shuttle, now: number): void {
    if (pad.state !== "gate" || running(pad) > 0) return;
    pad.state = "wait-departure";
    pad.at = this.still ? now + PAD_LINGER_MS : Math.max(pad.stoodAt + PAD_PAUSE_MS, now);
  }

  /**
   * The share of a movement during which the runway and its air belong to it, in milliseconds from its start: an
   * arrival from the first moment until it has turned off the runway, a departure from just before it lines up until
   * it is gone.
   */
  private runwayUse(route: Route, arriving: boolean): [number, number] {
    if (arriving) return [0, Math.min(route.duration, route.phaseStart("taxi-in") + RUNWAY_CLEAR_SECONDS) * 1000];
    return [Math.max(0, route.phaseStart("takeoff") - RUNWAY_CLEAR_SECONDS) * 1000, route.duration * 1000];
  }

  /**
   * Plays what happened up to `now` in the order it happened: a movement that is over ends at the time it ended,
   * and the one that waited longest begins as soon as the runway (and, for an agent's aircraft, the taxiway) is
   * free; none that came later begins before it. So the state at a time does not depend on how often this was called.
   */
  private advance(now: number): void {
    for (;;) {
      // What ends next.
      let endAt = Infinity;
      let ending = -1;
      let endingPad = false;
      if (this.active >= 0) {
        const slot = this.slots[this.active]!;
        endAt = slot.at + (slot.state === "arriving" ? this.arrival(this.active) : this.departure(this.active)).duration * 1000;
        ending = this.active;
      }
      this.pads.forEach((pad, k) => {
        if (pad.state !== "arriving" && pad.state !== "departing") return;
        const end = wallMs(pad.at, pad.hurry, (pad.state === "arriving" ? this.padArrival(k) : this.padDeparture(k)).duration * 1000);
        if (end < endAt) {
          endAt = end;
          ending = k;
          endingPad = true;
        }
      });
      // What begins next: an aircraft of an agent before a small one that asked at the same moment.
      let head = -1;
      let headPad = false;
      let asked = Infinity;
      this.slots.forEach((slot, k) => {
        if ((slot.state === "wait-arrival" || slot.state === "wait-departure") && slot.at < asked) {
          asked = slot.at;
          head = k;
        }
      });
      this.pads.forEach((pad, k) => {
        if ((pad.state === "wait-arrival" || pad.state === "wait-departure") && pad.at < asked) {
          asked = pad.at;
          head = k;
          headPad = true;
        }
      });
      let startAt = Infinity;
      let hurries = false;
      if (head >= 0) {
        if (this.still) startAt = asked;
        // The aircraft of agents share one taxiway: the next waits until the one that moves has ended.
        else if (!headPad && this.active >= 0) startAt = Infinity;
        else {
          const arriving = (headPad ? this.pads[head]! : this.slots[head]!).state === "wait-arrival";
          const route = headPad ? (arriving ? this.padArrival(head) : this.padDeparture(head)) : arriving ? this.arrival(head) : this.departure(head);
          const before = this.runwayUse(route, arriving)[0];
          startAt = Math.max(asked, headPad ? -Infinity : this.freeAt, this.runwayFreeAt - before);
          // A shuttle that had to wait, or that others wait behind, hurries from the start; it reaches the runway
          // sooner then, so it may set out later and still find it free.
          if (headPad && (startAt > asked || this.queued(head, true, startAt))) {
            hurries = true;
            startAt = Math.max(asked, this.runwayFreeAt - wallMs(0, 0, before));
          }
        }
      }
      // A shuttle on its calm way that holds the runway when another aircraft begins to wait for it.
      const [hurryAt, hurrying] = this.nextHurry();
      if (Math.min(endAt, startAt, hurryAt) > now) return;
      if (hurryAt <= endAt && hurryAt <= startAt) this.padHurries(hurrying, hurryAt);
      else if (endAt <= startAt) {
        if (endingPad) this.padMoved(ending, endAt);
        else this.slotMoved(ending, endAt);
      } else if (headPad) this.padStarts(head, startAt, hurries);
      else this.slotStarts(head, startAt);
    }
  }

  /** True if an aircraft other than this one (a pad with `pad`, else a stand) waits to move at `at`. */
  private queued(self: number, pad: boolean, at: number): boolean {
    const waits = (state: SlotState, since: number) => (state === "wait-arrival" || state === "wait-departure") && since <= at;
    return this.slots.some((slot, k) => (pad || k !== self) && waits(slot.state, slot.at)) || this.pads.some((p, k) => (!pad || k !== self) && waits(p.state, p.at));
  }

  /**
   * The first moment at which a shuttle that moves at its calm pace, and still holds the runway, has another aircraft
   * waiting behind it; and which pad that is. Infinity and -1 if none.
   */
  private nextHurry(): [number, number] {
    let best = Infinity;
    let which = -1;
    this.pads.forEach((pad, k) => {
      if ((pad.state !== "arriving" && pad.state !== "departing") || pad.hurry !== Infinity) return;
      let since = Infinity;
      for (const slot of this.slots) if (slot.state === "wait-arrival" || slot.state === "wait-departure") since = Math.min(since, slot.at);
      this.pads.forEach((other, j) => {
        if (j !== k && (other.state === "wait-arrival" || other.state === "wait-departure")) since = Math.min(since, other.at);
      });
      const at = Math.max(pad.at, since);
      const route = pad.state === "arriving" ? this.padArrival(k) : this.padDeparture(k);
      if (at < pad.at + this.runwayUse(route, pad.state === "arriving")[1] && at < best) {
        best = at;
        which = k;
      }
    });
    return [best, which];
  }

  private slotStarts(k: number, at: number): void {
    const slot = this.slots[k]!;
    const leaving = slot.state === "wait-departure";
    if (this.still) {
      // Nothing moves: it stands, or is gone, at once.
      if (leaving) {
        this.release(slot);
        this.seat(at);
      } else slot.state = "gate";
      this.standing++;
      this.version++;
      return;
    }
    const route = leaving ? this.departure(k) : this.arrival(k);
    slot.state = leaving ? "departing" : "arriving";
    slot.at = at;
    this.active = k;
    this.runwayFreeAt = at + this.runwayUse(route, !leaving)[1] + RUNWAY_GAP_MS;
    if (leaving) this.standing++;
    this.version++;
  }

  private slotMoved(k: number, end: number): void {
    const slot = this.slots[k]!;
    if (slot.state === "arriving") {
      slot.state = slot.present ? "gate" : "wait-departure";
      slot.at = end + GATE_PAUSE_MS;
    } else if (slot.present) {
      // The agent came back while its aircraft was leaving: it lands again.
      slot.state = "wait-arrival";
      slot.at = end;
    } else {
      this.release(slot);
      this.seat(end);
    }
    this.active = -1;
    this.freeAt = end + RUNWAY_GAP_MS;
    this.standing++;
    this.version++;
  }

  private padStarts(k: number, at: number, hurries = false): void {
    const pad = this.pads[k]!;
    const leaving = pad.state === "wait-departure";
    if (this.still) {
      if (leaving) this.clear(pad);
      else {
        pad.state = "gate";
        pad.stoodAt = at;
        this.rest(pad, at);
      }
      this.standing++;
      this.version++;
      return;
    }
    const route = leaving ? this.padDeparture(k) : this.padArrival(k);
    pad.state = leaving ? "departing" : "arriving";
    pad.at = at;
    pad.hurry = hurries ? at : Infinity;
    this.runwayFreeAt = wallMs(at, pad.hurry, this.runwayUse(route, !leaving)[1]) + RUNWAY_GAP_MS;
    if (leaving) this.standing++;
    this.version++;
  }

  /** A shuttle that holds the runway hurries from `at` on, because another aircraft waits; the runway is free sooner. */
  private padHurries(k: number, at: number): void {
    const pad = this.pads[k]!;
    const route = pad.state === "arriving" ? this.padArrival(k) : this.padDeparture(k);
    const use = this.runwayUse(route, pad.state === "arriving")[1];
    const calmFree = wallMs(pad.at, Infinity, use) + RUNWAY_GAP_MS;
    pad.hurry = at;
    // Only if the runway is still kept for it: an aircraft that set out meanwhile counted on that time.
    if (this.runwayFreeAt === calmFree) this.runwayFreeAt = wallMs(pad.at, at, use) + RUNWAY_GAP_MS;
    this.version++;
  }

  private padMoved(k: number, end: number): void {
    const pad = this.pads[k]!;
    if (pad.state === "arriving") {
      pad.state = "gate";
      pad.stoodAt = end;
      this.rest(pad, end);
      this.standing++;
    } else this.clear(pad);
    this.version++;
  }
}

/** How many calls of a small aircraft still run. */
function running(pad: Shuttle): number {
  let n = 0;
  for (const runs of pad.calls.values()) if (runs) n++;
  return n;
}

/** Nothing to draw. */
function gone(out: AircraftPose): void {
  out.phase = "away";
  out.x = out.y = out.z = out.heading = out.pitch = out.fade = 0;
}

/** Radius of the ball around an aircraft that takes the pointer, and its height above the wheels. */
const PICK_RADIUS = 0.45 * AIRPORT.aircraft.length;
const PICK_HEIGHT = 2.4;

/**
 * The aircraft a ray meets first: its stand and the distance along the ray, or null. `scale`: the size of the
 * aircraft against that of an agent's (the small aircraft of tool calls: `AIRPORT.shuttle.scale`).
 */
export function pickAircraft(ray: Ray, aircraft: readonly AircraftPose[], scale = 1): { stand: number; t: number } | null {
  let best: { stand: number; t: number } | null = null;
  // A small aircraft is a small thing to point at: its ball shrinks less than it does.
  const radius = PICK_RADIUS * (scale < 1 ? Math.sqrt(scale) : scale);
  aircraft.forEach((a, stand) => {
    if (a.phase === "away" || a.fade < 0.5) return;
    const cx = a.x - ray.ox;
    const cy = a.y + PICK_HEIGHT * scale - ray.oy;
    const cz = a.z - ray.oz;
    const along = cx * ray.dx + cy * ray.dy + cz * ray.dz;
    const off = cx * cx + cy * cy + cz * cz - along * along;
    if (along <= 0 || off > radius * radius) return;
    const t = along - Math.sqrt(radius * radius - off);
    if (!best || t < best.t) best = { stand, t: Math.max(0, t) };
  });
  return best;
}
