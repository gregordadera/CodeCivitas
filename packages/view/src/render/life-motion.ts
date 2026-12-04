/**
 * How the life of the city moves: people walk in front of the buildings they stand at, cars drive round
 * the ring road of their city and along the roads between cities. Pure logic, no GPU.
 *
 * Every moving instance carries eight numbers (`MOTION_FLOATS`): its kind of motion and the parameters of it. The
 * vertex shader of the life layer (`LIFE_VERTEX` in `three/town-shaders.ts`) turns them and one clock into a place,
 * so nothing is computed per figure and frame on the processor. `motionAt` here does the same in TypeScript: the
 * tests hold the paths to it, and the shader follows it line by line (keep both in step).
 *
 * The clock is the time the figures were seen moving, not the time of day: it stands while the renderer sleeps, so a
 * figure goes on from where it was. All parameters follow from the IDs of the nodes and from the layout, never from
 * a random source, so the same city at the same clock always shows the same picture.
 *
 *   Still  stands where it is (trees, the people at a door).
 *   Walk   goes to and fro along +x in front of a front: `span` metres from its place, at `speed`, and rests `pause`
 *          seconds at each end. `phase` shifts it in its cycle.
 *   Flow   one of `n` cars `spacing` metres apart that run through a stretch of `length` metres from its place, in the
 *          direction of its heading, at `speed`. A car is drawn while it is on the stretch; the stretches of one way
 *          hand the cars on to each other without a gap (`wayFlow`). An open end shrinks a car in or out. Traffic is
 *          not a conveyor belt: a way leaves most of these places empty, by a pattern of its own (`flowPattern`), so
 *          its cars come in twos and threes with long gaps between them.
 *   Loop   drives round a rectangle with rounded corners (the ring road of a city) at `speed`; a negative speed
 *          drives against the clock of the map.
 *
 * **Where nothing moves** (reduced motion, the map from above, the lowest graphics level: `lifeStands`) the clock
 * stands for good, and what was traffic becomes a picture. Cars that drive in a group then stand in a group, and a
 * group that stands is a queue: it would say that a dependency runs the wrong way (`wayJammed` in `ways.ts`), which
 * is not so. So every car that drives carries one more number, how far along its path it stands while nothing moves
 * (`stillSpread`): the cars of a ring and of a road keep their number and their order and stand far apart, like
 * single cars on their way. The queue of a jam does not drive and is not touched: it stays the only one.
 */

/** Numbers per instance. */
export const MOTION_FLOATS = 8;

export const MotionKind = { Still: 0, Walk: 1, Flow: 2, Loop: 3 } as const;
export type MotionKind = (typeof MotionKind)[keyof typeof MotionKind];

/** Flags of a flow: the car grows in at the start, shrinks away at the end. Bits from 2 on: the seed of its colours. */
export const FlowFlag = { FadeIn: 1, FadeOut: 2 } as const;

/** Metres over which a car of a flow grows in or shrinks away at an open end. */
export const FLOW_FADE = 2.5;
/** Length of a step of a walking person in metres, for the bob of the head. */
export const STRIDE = 0.7;

/** Where an instance is at a clock, and how. */
export interface MotionState {
  x: number;
  z: number;
  /** Radians, 0 faces +z (south), π/2 faces +x (east). */
  heading: number;
  /** 0 hides it, 1 is its full size. */
  scale: number;
  /** Metres walked in the current walk, for the bob; 0 while it rests or does not walk. */
  stride: number;
  /** The car of a flow this is (its colour follows it from stretch to stretch); 0 for every other kind. */
  car: number;
}

// --- building the eight numbers -------------------------------------------------------------------------------

export function walkMotion(span: number, speed: number, phase: number, pause: number): number[] {
  return [MotionKind.Walk, Math.max(0, span), Math.max(0.05, speed), phase, Math.max(0, pause), 0, 0, 0];
}

export function flowMotion(length: number, spacing: number, n: number, phase: number, speed: number, flags: number, car0: number): number[] {
  return [MotionKind.Flow, length, spacing, n, phase, speed, flags, car0];
}

export function loopMotion(x0: number, z0: number, x1: number, z1: number, start: number, speed: number, radius: number): number[] {
  return [MotionKind.Loop, x0, z0, x1, z1, start, speed, radius];
}

/** x - y·floor(x / y), as GLSL `mod`: never negative for a positive y. */
export function glslMod(x: number, y: number): number {
  return x - y * Math.floor(x / y);
}

// --- the ring of rounded corners ------------------------------------------------------------------------------

/** Length of the loop round the rectangle (x0, z0)–(x1, z1) with corners of radius r. */
export function loopLength(x0: number, z0: number, x1: number, z1: number, r: number): number {
  return 2 * (x1 - x0 - 2 * r) + 2 * (z1 - z0 - 2 * r) + 2 * Math.PI * r;
}

/**
 * The point `s` metres along the loop, clockwise on the map from the west end of the north side: east along the
 * north side, south along the east side, west, north. Returns x, z and the heading of a car that drives clockwise.
 */
export function loopPoint(x0: number, z0: number, x1: number, z1: number, r: number, s: number): [number, number, number] {
  const a = x1 - x0 - 2 * r;
  const b = z1 - z0 - 2 * r;
  const arc = (Math.PI * r) / 2;
  // Sides in order: start of the straight part, its direction, its length; then the centre of the corner after it.
  const sides: [number, number, number, number, number, number, number][] = [
    [x0 + r, z0, 1, 0, a, x1 - r, z0 + r],
    [x1, z0 + r, 0, 1, b, x1 - r, z1 - r],
    [x1 - r, z1, -1, 0, a, x0 + r, z1 - r],
    [x0, z1 - r, 0, -1, b, x0 + r, z0 + r],
  ];
  let rest = glslMod(s, loopLength(x0, z0, x1, z1, r));
  for (let q = 0; q < 4; q++) {
    const [sx, sz, dx, dz, length, cx, cz] = sides[q]!;
    const heading = Math.PI / 2 - (q * Math.PI) / 2;
    if (rest < length) return [sx + dx * rest, sz + dz * rest, heading];
    rest -= length;
    if (rest < arc || q === 3) {
      // The corner: the heading turns a quarter to the right, the car keeps the radius round the centre.
      const h = heading - (Math.min(rest, arc) / arc) * (Math.PI / 2);
      return [cx + Math.cos(h) * r, cz - Math.sin(h) * r, h];
    }
    rest -= arc;
  }
  return [x0 + r, z0, Math.PI / 2];
}

// --- where an instance is ---------------------------------------------------------------------------------------

/** Integer hash for the colour of a car of a flow; the shader has the same (`carHash`). */
export function carHash(car: number, seed: number): number {
  let h = (Math.imul(car | 0, 0x27d4eb2d) ^ Math.imul(seed | 0, 0x165667b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  h ^= h >>> 12;
  return h >>> 0;
}

/** How many colours a car of a flow chooses from (`CAR_COLORS`), and how many in ten are vans. */
export const FLOW_COLORS = 5;
export const VANS_IN_TEN = 3;

/** Colour (index into `CAR_COLORS`) and variant of car `car` of a flow with `seed`; the shader has the same. */
export function carLook(car: number, seed: number): { color: number; van: boolean } {
  const h = carHash(car, seed);
  return { color: h % FLOW_COLORS, van: (h >>> 8) % 10 < VANS_IN_TEN };
}

/**
 * The state of an instance with place (x, z, heading) and the eight numbers of its motion at a clock of `t`
 * seconds. What the vertex shader computes. With `still` nothing moves (`lifeStands`): a car stands that many
 * metres further along its path (`stillSpread`), and one at an open end of its stretch is there or not, never half.
 */
export function motionAt(x: number, z: number, heading: number, m: ArrayLike<number>, t: number, still?: number): MotionState {
  const kind = m[0]!;
  if (kind === MotionKind.Walk) {
    const span = m[1]!;
    const speed = m[2]!;
    const pause = m[4]!;
    const walk = Math.max(span / speed, 0.01);
    const cycle = 2 * walk + 2 * pause;
    const tau = glslMod(t + m[3]!, cycle);
    let u: number;
    let dir: number;
    let walking = 0;
    if (tau < walk) {
      u = tau / walk;
      dir = 1;
      walking = 1;
    } else if (tau < walk + pause) {
      u = 1;
      dir = 1;
    } else if (tau < 2 * walk + pause) {
      u = 1 - (tau - walk - pause) / walk;
      dir = -1;
      walking = 1;
    } else {
      u = 0;
      dir = -1;
    }
    return { x: x + span * u, z, heading: (dir * Math.PI) / 2, scale: 1, stride: walking * span * (dir > 0 ? u : 1 - u), car: 0 };
  }
  if (kind === MotionKind.Flow) {
    const length = m[1]!;
    const spacing = m[2]!;
    const n = m[3]!;
    const period = n * spacing;
    const run = m[4]! + m[5]! * t + (still ?? 0);
    const wraps = Math.floor(run / period);
    const s = run - wraps * period;
    const flags = m[6]!;
    let scale = s <= length ? 1 : 0;
    if (scale > 0 && flags & FlowFlag.FadeIn) scale = Math.min(scale, smoothstep(0, FLOW_FADE, s));
    if (scale > 0 && flags & FlowFlag.FadeOut) scale = Math.min(scale, smoothstep(0, FLOW_FADE, length - s));
    if (still !== undefined) scale = scale >= 0.5 ? 1 : 0;
    return { x: x + Math.sin(heading) * s, z: z + Math.cos(heading) * s, heading, scale, stride: 0, car: m[7]! - wraps * n };
  }
  if (kind === MotionKind.Loop) {
    const speed = m[6]!;
    const [px, pz, h] = loopPoint(m[1]!, m[2]!, m[3]!, m[4]!, m[7]!, m[5]! + speed * t + (still ?? 0));
    return { x: px, z: pz, heading: speed < 0 ? h + Math.PI : h, scale: 1, stride: 0, car: 0 };
  }
  return { x, z, heading, scale: 1, stride: 0, car: 0 };
}

function smoothstep(a: number, b: number, v: number): number {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// --- where nothing moves ------------------------------------------------------------------------------------------

/** What switches the motion of people and cars off for as long as it holds, as a renderer knows it. */
export interface LifeHold {
  /** Graphics level, 1 to 5: the lowest draws no motion. */
  level: number;
  /** The map from above. */
  map: boolean;
  /** The system asks for reduced motion. */
  reducedMotion: boolean;
}

/**
 * Size on screen in pixels (of a person 1.75 m tall, of a car 1.5 m high) from which a figure is drawn at all, at
 * the middle graphics level; other levels draw earlier or later (`lifeScale`).
 */
export const PEOPLE_DRAWN_PX = 6;
export const CARS_DRAWN_PX = 3.5;

/**
 * Size on screen in pixels below which a figure's movement is not seen and not worth frames: a car 2.5 pixels high
 * is about 7 long and drives 8 pixels a second, a person 4.5 pixels tall walks 2 to 3; half of that is a crawl nobody
 * reads as motion.
 */
export const PEOPLE_MOTION_PX = 4.5;
export const CARS_MOTION_PX = 2.5;

/**
 * Whether a figure of `px` pixels moves: **what is drawn moves.** `drawnFromPx` is the size from which its kind is
 * drawn at the graphics level in force. A size at which cars are drawn but stand would show every road as a queue,
 * and a queue has a meaning in the city (a way against the flow, a cycle); so the only figures that stand while
 * others move are those too small for their movement to be seen (`motionPx`).
 */
export function seenMoving(px: number, drawnFromPx: number, motionPx: number): boolean {
  return motionPx > 0 && px >= Math.max(drawnFromPx, motionPx);
}

/**
 * True where people and cars stand for as long as the view stays as it is: at the lowest graphics level, on the map
 * from above and with reduced motion. Then the cars take their places of `stillSpread`. Not where they only wait for
 * a moment and go on from where they were (too far away to be seen moving, a hidden page, the clock of the day being
 * set): a car that jumps as it drives off would be worse than a group that stands for a moment.
 */
export function lifeStands(hold: LifeHold): boolean {
  return hold.level <= 1 || hold.map || hold.reducedMotion;
}

/** Cars that stand keep this many times the distance of two cars of a group, where their line is long enough. */
export const STILL_CLEAR = 3;
/** A standing car is off its even place by up to this share of the even distance, to either side: no parade. */
export const STILL_SWAY = 0.18;

/**
 * Where the cars of one closed line stand while nothing moves: the ring road of a city, or the row of places of a
 * road, which repeats. `at` are their places along the line in metres (each from 0 to below `length`), in any order.
 * Returns per car the metres to move it by along the line: the cars keep their order and stand evenly over the whole
 * line, each a little off its even place (`STILL_SWAY`, fixed by `seed`), all together moved as little as can be. Two
 * neighbours are never closer than `clear` metres; on a line too short for that they stand as far apart as it
 * allows. A car alone on its line stays where it is.
 */
export function stillSpread(at: readonly number[], length: number, clear: number, seed: number): number[] {
  const n = at.length;
  const out = new Array<number>(n).fill(0);
  if (n < 2 || !(length > 0)) return out;
  const order = at.map((_, i) => i).sort((a, b) => at[a]! - at[b]! || a - b);
  const gap = length / n;
  // The even places are `base + k·gap`; the base that moves the cars least (least squares) is the mean of what is left.
  let base = 0;
  order.forEach((i, k) => (base += at[i]! - k * gap));
  base /= n;
  const sway = Math.max(0, Math.min(STILL_SWAY * gap, (gap - clear) / 2));
  let state = (seed ^ 0x51ed270b) >>> 0;
  const rnd = (): number => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0;
    return ((state ^ (state >>> 13)) >>> 0) / 4294967296;
  };
  order.forEach((i, k) => {
    out[i] = base + k * gap + (rnd() * 2 - 1) * sway - at[i]!;
  });
  return out;
}

// --- cars along a way ---------------------------------------------------------------------------------------------

/** A straight stretch of a lane: from (ax, az) to (bx, bz), axis-parallel or not. */
export interface LaneStretch {
  ax: number;
  az: number;
  bx: number;
  bz: number;
}

/** One instance of a flow: where its stretch starts, its heading, and the eight numbers. */
export interface FlowInstance {
  x: number;
  z: number;
  heading: number;
  motion: number[];
  /** Metres it stands further along the way while nothing moves (`stillSpread`); 0 without a pattern. */
  still: number;
  /** The stretch as a box, for the cells of the renderer. */
  box: [number, number, number, number];
}

/**
 * The right-hand lane of a way given as a polyline of its centre (`points`), `lane` metres beside it: one stretch per
 * piece, cut where it meets the lane of the next piece, so a car that leaves one stretch is at the start of the next.
 * Points closer than a millimetre to the one before are dropped.
 */
export function rightLane(points: readonly (readonly [number, number])[], lane: number): LaneStretch[] {
  const p: [number, number][] = [];
  for (const q of points) {
    const last = p[p.length - 1];
    if (!last || Math.hypot(q[0] - last[0], q[1] - last[1]) > 1e-3) p.push([q[0], q[1]]);
  }
  const out: LaneStretch[] = [];
  if (p.length < 2) return out;
  const dir = (k: number): [number, number] => {
    const dx = p[k + 1]![0] - p[k]![0];
    const dz = p[k + 1]![1] - p[k]![1];
    const l = Math.hypot(dx, dz);
    return [dx / l, dz / l];
  };
  // Right of a direction (dx, dz) is (-dz, dx): facing south (+z), the right hand points west.
  for (let k = 0; k + 1 < p.length; k++) {
    const [dx, dz] = dir(k);
    const rx = -dz * lane;
    const rz = dx * lane;
    let start = 0;
    let end = Math.hypot(p[k + 1]![0] - p[k]![0], p[k + 1]![1] - p[k]![1]);
    // Where the lane of the piece before meets this one: (right of the piece before) · (this direction) along it. A
    // right turn starts later and ends sooner, a left turn the other way round; a straight joint changes nothing.
    if (k > 0) {
      const [px, pz] = dir(k - 1);
      start = (-pz * dx + px * dz) * lane;
    }
    if (k + 2 < p.length) {
      const [nx, nz] = dir(k + 1);
      end += (-nz * dx + nx * dz) * lane;
    }
    if (end - start < 1e-3) continue;
    out.push({ ax: p[k]![0] + rx + dx * start, az: p[k]![1] + rz + dz * start, bx: p[k]![0] + rx + dx * end, bz: p[k]![1] + rz + dz * end });
  }
  return out;
}

/**
 * Which places of a flow carry a car: `slots` places in a row, `cars` of them taken, and the row repeats. The cars
 * come as traffic does, in groups of one to three behind each other with gaps of unequal length between the groups,
 * so a spot at the road is empty for a while and then a few cars pass. Fixed by `seed`.
 */
export function flowPattern(cars: number, slots: number, seed: number): boolean[] {
  const out = new Array<boolean>(slots).fill(false);
  const want = Math.max(0, Math.min(Math.floor(cars), Math.floor(slots / 2)));
  if (want === 0) return out;
  let state = (seed ^ 0x9e3779b9) >>> 0;
  const rnd = (): number => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0;
    return ((state ^ (state >>> 13)) >>> 0) / 4294967296;
  };
  // The groups: mostly single cars and pairs, now and then three.
  const groups: number[] = [];
  for (let left = want; left > 0; ) {
    const r = rnd();
    const size = Math.min(left, r < 0.4 ? 1 : r < 0.8 ? 2 : 3);
    groups.push(size);
    left -= size;
  }
  // The free places between them: one each at least, the rest shared out unequally.
  const spare = slots - want - groups.length;
  const weights = groups.map(() => rnd() ** 2 + 0.05);
  const total = weights.reduce((a, b) => a + b, 0);
  const gaps = weights.map((w) => 1 + Math.floor((spare * w) / total));
  let at = Math.floor(rnd() * slots);
  groups.forEach((size, g) => {
    for (let k = 0; k < size; k++) out[(at + k) % slots] = true;
    at += size + gaps[g]!;
  });
  return out;
}

/**
 * Cars that drive through the stretches one after the other, `spacing` metres apart at `speed`, the first stretch
 * starting where the way begins. `visible(x, z)` says where a car may be seen (where its way lies on top); a stretch is
 * cut into the parts where it may, sampled every metre. Where a part does not meet the part before or after it, a car
 * grows in or shrinks away. `seed` gives the colours. With a `pattern` (`flowPattern`) only the places it names carry
 * a car: `spacing` is then the distance of two cars that follow each other closely. Every car of a pattern also knows
 * where it stands while nothing moves (`still`): the cars of the row spread out evenly (`stillSpread`), the same
 * for every stretch of the way, so a car is still handed on from one stretch to the next.
 */
export function wayFlow(stretches: readonly LaneStretch[], spacing: number, speed: number, seed: number, visible: (x: number, z: number) => boolean = () => true, pattern?: readonly boolean[]): FlowInstance[] {
  const out: FlowInstance[] = [];
  if (!(spacing > 0)) return out;
  const slots = pattern && pattern.length > 0 ? pattern.length : 1;
  // Where the cars of the row stand while nothing moves: per place of the pattern the metres to move its car by.
  const still = new Array<number>(slots).fill(0);
  if (pattern && pattern.length > 0) {
    const taken = pattern.flatMap((on, k) => (on ? [k] : []));
    const shifts = stillSpread(taken.map((k) => k * spacing), slots * spacing, STILL_CLEAR * spacing, seed);
    taken.forEach((k, i) => (still[k] = shifts[i]!));
  }
  let origin = 0;
  stretches.forEach((st, k) => {
    const length = Math.hypot(st.bx - st.ax, st.bz - st.az);
    const ux = (st.bx - st.ax) / length;
    const uz = (st.bz - st.az) / length;
    const heading = Math.atan2(ux, uz);
    // The parts of the stretch where a car may be seen.
    const parts: [number, number][] = [];
    const steps = Math.max(1, Math.ceil(length));
    let from = -1;
    for (let i = 0; i <= steps; i++) {
      const s = (length * i) / steps;
      const ok = visible(st.ax + ux * s, st.az + uz * s);
      if (ok && from < 0) from = s;
      if ((!ok || i === steps) && from >= 0) {
        const to = ok ? s : (length * (i - 1)) / steps;
        if (to - from >= 3) parts.push([from, to]);
        from = -1;
      }
    }
    for (const [s0, s1] of parts) {
      const partLength = s1 - s0;
      const opensIn = s0 > 1e-6 || k === 0;
      const opensOut = s1 < length - 1e-6 || k === stretches.length - 1;
      const flags = (opensIn ? FlowFlag.FadeIn : 0) | (opensOut ? FlowFlag.FadeOut : 0) | ((seed & 0xfffff) << 2);
      // With a pattern the places of a part are whole rows of it: a car that comes round again (`wraps` in
      // `motionAt`) is `n` places further back and so on a place of the same kind.
      const n = Math.ceil((Math.ceil(partLength / spacing) + 1) / slots) * slots;
      const period = n * spacing;
      const start = origin + s0;
      const x = st.ax + ux * s0;
      const z = st.az + uz * s0;
      const ex = st.ax + ux * s1;
      const ez = st.az + uz * s1;
      const box: [number, number, number, number] = [Math.min(x, ex), Math.min(z, ez), Math.max(x, ex), Math.max(z, ez)];
      for (let j = 0; j < n; j++) {
        // The cars of the whole way stand on one lattice: car j at `start + phase` is `start + phase - j·spacing` ≡ 0.
        const phase = glslMod(j * spacing - start, period);
        const car = Math.round((start + phase) / spacing);
        if (pattern && !pattern[glslMod(car, slots)]) continue;
        out.push({ x, z, heading, motion: flowMotion(partLength, spacing, n, phase, speed, flags, car), still: still[glslMod(car, slots)]!, box });
      }
    }
    origin += length;
  });
  return out;
}
