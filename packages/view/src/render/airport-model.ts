/**
 * Shapes of the airport as plain arrays: the aircraft, and the boxes of terminal, tower and lights as one mesh.
 * No three.js here; `three/airport.ts` puts the arrays into buffers.
 *
 * Faces need no normals: the shaders take them from the surface on screen. The aircraft is built so that its plain
 * form (body, wings, fin) comes first in the index: the lowest graphics level draws only that.
 */

import { AIRPORT, Part, type AirportBox } from "./airport.js";
import type { Vec3 } from "./math.js";

/** Which colour a vertex of the aircraft takes. */
export const AircraftPart = { Body: 0, Accent: 1, Dark: 2 } as const;

export interface AircraftModel {
  /** Metres; the nose points to +z, the wheels stand on y = 0, the middle of the body is above the origin. */
  position: Float32Array;
  part: Float32Array;
  index: Uint16Array;
  /** Number of indices of the plain form: body, wings and fin. */
  plain: number;
}

interface Build {
  position: number[];
  part: number[];
  index: number[];
}

function vertex(m: Build, p: Vec3, part: number): number {
  m.position.push(p[0], p[1], p[2]);
  m.part.push(part);
  return m.part.length - 1;
}

/**
 * A solid with eight corners. Bit 0 of the corner number is its end along the first axis, bit 1 along the second,
 * bit 2 is bottom or top; an axis-aligned box is the simplest case.
 */
function solid(m: Build, corners: readonly Vec3[], part: number): void {
  const v = corners.map((c) => vertex(m, c, part));
  for (const f of [2, 3, 7, 2, 7, 6, 1, 0, 4, 1, 4, 5, 3, 1, 5, 3, 5, 7, 0, 2, 6, 0, 6, 4, 4, 6, 7, 4, 7, 5, 0, 1, 3, 0, 3, 2]) m.index.push(v[f]!);
}

function box(m: Build, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, part: number): void {
  const corners: Vec3[] = [];
  for (let i = 0; i < 8; i++) corners.push([i & 1 ? x1 : x0, i & 4 ? y1 : y0, i & 2 ? z1 : z0]);
  solid(m, corners, part);
}

/** A flat piece like a wing: root and tip, each with a front and a back edge (z) and a bottom and a top (y). */
function blade(m: Build, root: { x: number; front: number; back: number; y0: number; y1: number }, tip: { x: number; front: number; back: number; y0: number; y1: number }, part: number): void {
  const corners: Vec3[] = [];
  for (let i = 0; i < 8; i++) {
    const end = i & 1 ? tip : root;
    corners.push([end.x, i & 4 ? end.y1 : end.y0, i & 2 ? end.front : end.back]);
  }
  solid(m, corners, part);
}

const SIDES = 6;

/** The aircraft is drawn up at this length and then brought to `AIRPORT.aircraft.length`. */
const DRAWN_LENGTH = 14;

/** A small jet, in the scale of the buildings (4 to 20 m wide): `AIRPORT.aircraft` says how long, wide and tall. */
export function aircraftModel(): AircraftModel {
  const m: Build = { position: [], part: [], index: [] };
  const { Body, Accent, Dark } = AircraftPart;
  const half = DRAWN_LENGTH / 2;

  // Body: rings around the long axis, closed by a point at the nose and at the tail.
  const rings: [number, number, number][] = [
    [half - 0.8, 1.9, 0.52],
    [half - 2.2, 2.0, 0.92],
    [-2.0, 2.0, 0.95],
    [-5.2, 2.25, 0.6],
  ];
  const nose = vertex(m, [0, 1.85, half], Body);
  const loops = rings.map(([z, y, r]) => Array.from({ length: SIDES }, (_, k) => vertex(m, [Math.cos((k / SIDES) * 2 * Math.PI) * r, y + Math.sin((k / SIDES) * 2 * Math.PI) * r, z], Body)));
  const tail = vertex(m, [0, 2.6, -half], Body);
  for (let k = 0; k < SIDES; k++) {
    const k1 = (k + 1) % SIDES;
    m.index.push(nose, loops[0]![k]!, loops[0]![k1]!);
    for (let r = 0; r + 1 < loops.length; r++) m.index.push(loops[r]![k]!, loops[r + 1]![k]!, loops[r + 1]![k1]!, loops[r]![k]!, loops[r + 1]![k1]!, loops[r]![k1]!);
    m.index.push(tail, loops[loops.length - 1]![k1]!, loops[loops.length - 1]![k]!);
  }
  const span = 6.5;
  for (const side of [1, -1]) {
    blade(m, { x: side * 0.7, front: 1.3, back: -1.7, y0: 1.5, y1: 1.78 }, { x: side * span, front: -1.5, back: -2.7, y0: 1.95, y1: 2.05 }, Body);
  }
  // Fin, in the colour of the agents: its top is shorter than its foot and leans back.
  const top = 4.4;
  const fin: Vec3[] = [];
  for (let i = 0; i < 8; i++) {
    const x = i & 1 ? 0.1 : -0.1;
    const up = (i & 4) !== 0;
    const front = (i & 2) !== 0;
    fin.push([x, up ? top : 2.55, up ? (front ? -5.9 : -half) : front ? -4.0 : -6.8]);
  }
  solid(m, fin, Accent);
  const plain = m.index.length;

  for (const side of [1, -1]) {
    // Tailplane, engine under the wing, main wheels.
    blade(m, { x: side * 0.3, front: -5.4, back: -6.7, y0: 2.72, y1: 2.86 }, { x: side * 2.5, front: -6.2, back: -6.9, y0: 2.78, y1: 2.86 }, Body);
    box(m, side * 2.6 - 0.48, 0.92, -1.5, side * 2.6 + 0.48, 1.72, 1.0, Accent);
    box(m, side * 1.1 - 0.16, 0, -0.9, side * 1.1 + 0.16, 1.2, -0.45, Dark);
  }
  // Nose wheel and the glass of the cockpit.
  box(m, -0.12, 0, half - 2.5, 0.12, 1.25, half - 2.15, Dark);
  box(m, -0.5, 2.3, half - 2.1, 0.5, 2.78, half - 1.15, Dark);

  const scale = AIRPORT.aircraft.length / DRAWN_LENGTH;
  return { position: new Float32Array(m.position.map((c) => c * scale)), part: new Float32Array(m.part), index: new Uint16Array(m.index), plain };
}

export interface BoxMesh {
  /** World space. */
  position: Float32Array;
  /** `Part` of the box a vertex belongs to. */
  part: Float32Array;
  /** The light a vertex shows: -1 none, the number of a stand for its lamp, the number of stands for the tower. */
  light: Float32Array;
  index: Uint16Array;
}

/** All boxes of the airport as one mesh. `towerLight` is the number the tower's cab gets as its light. */
export function boxMesh(boxes: readonly AirportBox[], towerLight: number): BoxMesh {
  const m: Build = { position: [], part: [], index: [] };
  const light: number[] = [];
  for (const b of boxes) {
    const [x0, y0, z0, x1, y1, z1] = b.box;
    box(m, x0, y0, z0, x1, y1, z1, b.part);
    const which = b.part === Part.Lamp ? b.stand : b.part === Part.Cab ? towerLight : -1;
    for (let i = 0; i < 8; i++) light.push(which);
  }
  return { position: new Float32Array(m.position), part: new Float32Array(m.part), light: new Float32Array(light), index: new Uint16Array(m.index) };
}
