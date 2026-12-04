/**
 * The way of the camera from one view to another, as somebody would fly it: one line through the air, soft at both
 * ends, never a cut and never a jerk. Pure logic, no three.js; `three/camera-rig.ts` flies it.
 *
 * A view is an orbit: the ground point in the centre of the screen, the distance to it, the tilt and the compass
 * direction. A flight moves all four together:
 *
 * - **Over the city, not through it.** The ground point and the distance follow the path of van Wijk and Nuij
 *   ("Smooth and efficient zooming and panning", 2003): a long way rises until the view shows about as much ground as
 *   the way is long, travels, and comes down again, so the middle of a long flight is an overview and the eye can
 *   follow; a short way stays low. Where roofs would still be in the way (`clearance`), the whole flight is lifted
 *   over them, most in its middle and not at all at its ends.
 * - **Soft at both ends.** Time is eased (`flightEase`): the camera starts from rest and comes to rest, with no
 *   speed and no acceleration at either end.
 * - **No halt before it starts.** A camera that was moving when the flight began (a slow turn at a station, a flight
 *   cut short by the next one) keeps its speed at first and gives it up along the way (`rates`), so one movement
 *   passes into the next.
 * - **How long.** As long as its way: `flightSeconds` gives a short hop half a second and a way across the land a
 *   little over two; an unhurried flight (the first flight, a tour) names its own time and how far a long way may
 *   stretch it.
 */

import type { Vec3 } from "./math.js";

/** A view of the camera as an orbit. Angles in radians: `polar` from the vertical, `azimuth` round it. */
export interface OrbitView {
  /** The point in the centre of the screen. */
  target: Vec3;
  distance: number;
  polar: number;
  azimuth: number;
}

/** What a view was changing by when a flight began, per second. */
export interface OrbitRates {
  target: Vec3;
  /** Change of the natural logarithm of the distance. */
  zoom: number;
  polar: number;
  azimuth: number;
}

export interface FlightOptions {
  /** Ground a view shows per metre of distance: twice the tangent of half the vertical field of view. */
  span: number;
  /** The camera never goes further from its point than this. */
  maxDistance: number;
  /** A walk at street level: the distance stays, the view only moves along. */
  level?: boolean;
  /** What the camera was doing when the flight began. */
  rates?: OrbitRates | null;
  /** The time the flight takes, for an ordinary way; default: by its length. */
  seconds?: number | undefined;
  /** With `seconds`: a long way may take up to this. */
  maxSeconds?: number | undefined;
  /** The height the eye must keep above a ground place (roofs and some room), or 0 where nothing stands. */
  clearance?: ((x: number, z: number) => number) | null;
}

export interface Flight {
  from: OrbitView;
  to: OrbitView;
  /** Length of the way in the units of the paper: what a duration is measured by. */
  length: number;
  seconds: number;
  /** The view after the share `t` (0 .. 1) of the time. Writes to `out` if given. */
  at(t: number, out?: OrbitView): OrbitView;
}

/** How far a flight zooms out to travel: with √2 the view at its height shows as much ground as the way is long. */
export const FLIGHT_RHO = 1.25;
/** Length of an ordinary way: a flight that names its time takes it for this, and longer for a longer way. */
export const FLIGHT_ORDINARY_LENGTH = 3;
/** Seconds of a flight that names no time: a short hop, the share per unit of length, a way across the land. */
export const FLIGHT_SECONDS = { least: 0.5, base: 0.45, perLength: 0.3, most: 2.2 } as const;

/** Share of the way after the share `t` of the time: from rest to rest, no speed and no acceleration at the ends. */
export function flightEase(t: number): number {
  const u = Math.min(1, Math.max(0, t));
  return u * u * u * (u * (u * 6 - 15) + 10);
}

/** A speed given up along the way: slope 1 at the start, nothing left at the end (value, speed and acceleration 0). */
function settle(t: number): number {
  const u = Math.min(1, Math.max(0, t));
  return u * (1 - u) ** 3;
}

/** The time a flight takes: its own for an ordinary way and up to `longest` for a long one, else by its length. */
export function flightSeconds(length: number, requested?: number, longest?: number): number {
  if (requested !== undefined && Number.isFinite(requested) && requested > 0) {
    if (longest === undefined || !(longest > requested)) return requested;
    return Math.min(longest, Math.max(requested, (requested * length) / FLIGHT_ORDINARY_LENGTH));
  }
  return Math.min(FLIGHT_SECONDS.most, Math.max(FLIGHT_SECONDS.least, FLIGHT_SECONDS.base + FLIGHT_SECONDS.perLength * length));
}

/**
 * The path of van Wijk and Nuij between two views of widths `w0` and `w1` whose centres are `d` apart: `at(s)` for
 * `s` from 0 to `length` gives the share of the way the centre has gone and the width of the view there.
 */
export function zoomPan(w0: number, w1: number, d: number, rho: number = FLIGHT_RHO): { length: number; at(s: number): [number, number] } {
  if (d < 1e-6 * Math.max(w0, w1)) {
    // Only zooming: the width changes along a straight line in its logarithm.
    const k = Math.log(w1 / w0);
    const length = Math.abs(k) / rho;
    return { length, at: (s) => (length > 0 ? [s / length, w0 * Math.exp((k * s) / length)] : [1, w1]) };
  }
  const rho2 = rho * rho;
  const b0 = (w1 * w1 - w0 * w0 + rho2 * rho2 * d * d) / (2 * w0 * rho2 * d);
  const b1 = (w1 * w1 - w0 * w0 - rho2 * rho2 * d * d) / (2 * w1 * rho2 * d);
  const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0);
  const r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1);
  const length = (r1 - r0) / rho;
  const coshR0 = Math.cosh(r0);
  const sinhR0 = Math.sinh(r0);
  return {
    length,
    at: (s) => [(w0 / (rho2 * d)) * (coshR0 * Math.tanh(rho * s + r0) - sinhR0), (w0 * coshR0) / Math.cosh(rho * s + r0)],
  };
}

/** The eye of a view. */
export function eyeOf(view: OrbitView, out: Vec3 = [0, 0, 0]): Vec3 {
  const s = Math.sin(view.polar) * view.distance;
  out[0] = view.target[0] + s * Math.sin(view.azimuth);
  out[1] = view.target[1] + Math.cos(view.polar) * view.distance;
  out[2] = view.target[2] + s * Math.cos(view.azimuth);
  return out;
}

/** From angle `a` to angle `b` the short way round. */
function turn(a: number, b: number): number {
  let d = (b - a) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d < -Math.PI) d += 2 * Math.PI;
  return d;
}

/** Shares of the time at which a flight is checked against the roofs. */
const CLEARANCE_SAMPLES = 40;
/** The lift over roofs comes in over this share of the time at each end, and is whole in between. */
const LIFT_RAMP = 0.3;
/** A roof this close to an end of the flight is the place the flight starts from or arrives at: left alone. */
const LIFT_FROM = 0.2;
/** A flight is never lifted to more than this many times its distance. */
const LIFT_MOST = 4;

/** 0 at both ends of the time, 1 in between, soft in and out. */
function plateau(t: number): number {
  return flightEase(t / LIFT_RAMP) * flightEase((1 - t) / LIFT_RAMP);
}

/** The flight from one view to another. */
export function planFlight(from: OrbitView, to: OrbitView, options: FlightOptions): Flight {
  const span = options.span > 0 ? options.span : 1;
  const start: OrbitView = { target: [...from.target], distance: Math.max(1e-6, from.distance), polar: from.polar, azimuth: from.azimuth };
  const end: OrbitView = { target: [...to.target], distance: Math.max(1e-6, to.distance), polar: to.polar, azimuth: to.azimuth };
  const dx = end.target[0] - start.target[0];
  const dy = end.target[1] - start.target[1];
  const dz = end.target[2] - start.target[2];
  const d = Math.hypot(dx, dz);
  const w0 = start.distance * span;
  const w1 = end.distance * span;
  const dPolar = end.polar - start.polar;
  const dAzimuth = turn(start.azimuth, end.azimuth);

  let length: number;
  let way: (share: number) => [number, number];
  if (options.level) {
    // Along the street: the view keeps its scale, and its way is as long as it looks at that scale.
    const k = Math.log(w1 / w0);
    length = Math.hypot((FLIGHT_RHO * d) / Math.sqrt(w0 * w1), k / FLIGHT_RHO);
    way = (share) => [share, w0 * Math.exp(k * share)];
  } else {
    const path = zoomPan(w0, w1, d);
    length = path.length;
    way = (share) => path.at(share * length);
  }
  // A turn on the spot is a way too, though the ground point and the distance stay.
  length = Math.max(length, Math.abs(dAzimuth) / 2, Math.abs(dPolar));
  const seconds = flightSeconds(length, options.seconds, options.maxSeconds);
  const rates = options.rates ?? null;

  let lift = 1;
  const view = (t: number, out: OrbitView): OrbitView => {
    if (t >= 1) {
      out.target[0] = end.target[0];
      out.target[1] = end.target[1];
      out.target[2] = end.target[2];
      out.distance = end.distance;
      out.polar = end.polar;
      out.azimuth = start.azimuth + dAzimuth;
      return out;
    }
    const e = flightEase(t);
    const [share, w] = way(e);
    const kept = rates ? settle(t) * seconds : 0;
    out.target[0] = start.target[0] + dx * share + (rates ? rates.target[0] * kept : 0);
    out.target[1] = start.target[1] + dy * e + (rates ? rates.target[1] * kept : 0);
    out.target[2] = start.target[2] + dz * share + (rates ? rates.target[2] * kept : 0);
    let distance = w / span;
    if (rates) distance *= Math.exp(rates.zoom * kept);
    if (lift > 1) distance *= 1 + (lift - 1) * plateau(t);
    out.distance = Math.min(distance, Math.max(options.maxDistance, start.distance, end.distance));
    out.polar = start.polar + dPolar * e + (rates ? rates.polar * kept : 0);
    out.azimuth = start.azimuth + dAzimuth * e + (rates ? rates.azimuth * kept : 0);
    return out;
  };

  const clearance = options.level ? null : (options.clearance ?? null);
  if (clearance) {
    // Twice: a lifted eye is a little further back and may meet another roof there.
    const probe: OrbitView = { target: [0, 0, 0], distance: 0, polar: 0, azimuth: 0 };
    const eye: Vec3 = [0, 0, 0];
    for (let pass = 0; pass < 2; pass++) {
      let need = lift;
      for (let k = 1; k < CLEARANCE_SAMPLES; k++) {
        const t = k / CLEARANCE_SAMPLES;
        const p = plateau(t);
        if (p < LIFT_FROM) continue;
        eyeOf(view(t, probe), eye);
        const roof = clearance(eye[0], eye[2]);
        const height = eye[1] - probe.target[1];
        if (roof <= eye[1] || height <= 1e-6) continue;
        // The distance that puts the eye over the roof, as a factor on the lift that is whole in the middle.
        const now = 1 + (lift - 1) * p;
        const factor = (now * (roof - probe.target[1])) / height;
        need = Math.max(need, 1 + (factor - 1) / p);
      }
      if (need <= lift) break;
      lift = Math.min(LIFT_MOST, need);
    }
  }

  return {
    from: start,
    to: end,
    length,
    seconds,
    at: (t, out = { target: [0, 0, 0], distance: 0, polar: 0, azimuth: 0 }) => view(Math.min(1, Math.max(0, t)), out),
  };
}
