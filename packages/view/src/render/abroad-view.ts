/**
 * The land beyond the solution as the view draws it: the harbour with a warehouse or a stack of containers
 * per package, the neighbour countries with a city in fog per project outside the solution, the passes through the
 * mountains with their border posts, and the barrier that is down where a reference does not resolve. Pure logic on
 * `CityPackage.abroad`, no DOM and no three.js; `three/landscape.ts` draws it.
 *
 * - **Surfaces** are the flat form of everything: the quay, a lot per package, the ground of a country, the plot of
 *   a city in fog, the floor of a pass. The lowest graphics level shows only these, so a package is then a coloured
 *   lot and a closed crossing a red bar across its pass.
 * - **What stands** is added to the mesh of the landscape: warehouses and containers, the houses of a city in fog
 *   (all alike, since nothing is known about them), a ruin where the file of the project is missing, booth and
 *   barrier of a border post.
 * - **Fog** (`fogBanks`) lies over what is not known: every neighbour country, the stub behind a closed crossing,
 *   and the lot of every project of the solution that could not be analysed.
 * - **Targets** are what the pointer can meet: packages, crossings, countries. They are not nodes of the city.
 *
 * No sign of a real company or state appears anywhere: colours and shapes are made up, and a border post carries
 * the name of the project, nothing else.
 */

import {
  hasAbroad,
  isContainer,
  type AbroadGate,
  type AbroadPackage,
  type AbroadRect,
  type CityPackage,
} from "@codecivitas/core";
import { Ground, notAnalysedCities, SurfaceFlag, type SurfaceList } from "./landscape.js";
import type { MeshBuild } from "./land-mesh.js";
import { boxOf, type Box } from "./land-rects.js";
import { hashText, seeded } from "./scatter.js";
import {
  CONTAINER_COLORS,
  DRIFT_COLOR,
  LAND_COLORS,
  townRgb,
  WAREHOUSE_COLORS,
  WAREHOUSE_ROOF,
  type Rgb,
} from "./town-colors.js";

const rgb = (hex: string): Rgb => townRgb(hex);
const boxOfRect = (r: AbroadRect): Box => boxOf(r.x, r.z, r.w, r.d);

/** Sizes abroad, in metres. */
export const ABROAD_VIEW = {
  /** A warehouse stands this far inside its lot; its walls are this high plus a share of its side. */
  warehouseInset: 0.7,
  warehouseHeight: 3.2,
  warehouseHeightPerMetre: 0.32,
  /** A container: width, height, and how far its stack stays inside the lot. */
  containerWidth: 2.4,
  containerHeight: 2.6,
  containerInset: 0.5,
  /** The border post stands this far inside the edge of the land, in the gap of the mountains. */
  postInset: 7,
  barrierHeight: 1.1,
  /** Heights of the layers of fog over a country and over a lot inside the land. */
  countryFog: [3, 7, 11] as readonly number[],
  lotFog: [1.6, 4.2, 7] as readonly number[],
  /** Houses of a city in fog: the tallest. */
  fogHouseMax: 12,
} as const;

/** True if a package is used in more than one version. */
export function drifts(p: Pick<AbroadPackage, "versions">): boolean {
  return p.versions.length > 1;
}

/** Height of what stands on the lot of a package: the ridge of a warehouse, the top of a stack. */
export function packageHeight(p: AbroadPackage): number {
  const V = ABROAD_VIEW;
  if (isContainer(p)) return V.containerHeight * containerLevels(p);
  const side = Math.min(p.w, p.d) - 2 * V.warehouseInset;
  return V.warehouseHeight + V.warehouseHeightPerMetre * side + 0.24 * side;
}

/** A stack is two or three containers high, by the name of the package. */
export function containerLevels(p: Pick<AbroadPackage, "name">): number {
  return 2 + (hashText(p.name.toLowerCase()) % 2);
}

/** The colour of a package, chosen by its name so it is the same in every city. */
export function packageColor(p: AbroadPackage): Rgb {
  const list = isContainer(p) ? CONTAINER_COLORS : WAREHOUSE_COLORS;
  return list[hashText(p.name.toLowerCase()) % list.length]!;
}

/** Where the border post of a crossing stands, the way it leads out of the land, and the direction across the road. */
export function borderPost(g: Pick<AbroadGate, "pass" | "side">): { x: number; z: number; ux: number; uz: number; ax: number; az: number; half: number } {
  const inset = Math.min(ABROAD_VIEW.postInset, Math.max(g.pass.w, g.pass.d) / 2);
  if (g.side === "north") return { x: g.pass.x + g.pass.w / 2, z: g.pass.z + inset, ux: 0, uz: -1, ax: 1, az: 0, half: g.pass.w / 2 };
  return { x: g.pass.x + inset, z: g.pass.z + g.pass.d / 2, ux: -1, uz: 0, ax: 0, az: 1, half: g.pass.d / 2 };
}

/** Adds everything flat abroad: countries and plots, the quay and the lots, the floors of the passes. */
export function abroadSurfaces(city: CityPackage, list: SurfaceList): void {
  if (!hasAbroad(city)) return;
  const a = city.abroad;
  for (const c of a.countries) list.add(Ground.Country, boxOfRect(c));
  for (const g of a.gates) {
    if (!g.plot) continue;
    list.add(Ground.Plot, boxOfRect(g.plot), { flags: g.state === "missing" ? SurfaceFlag.Missing : g.state === "notChecked" ? SurfaceFlag.NotChecked : 0 });
  }
  if (a.harbour) list.add(Ground.Quay, boxOfRect(a.harbour));
  for (const p of a.packages) {
    const c = packageColor(p);
    list.add(Ground.Lot, boxOfRect(p), { flags: drifts(p) ? SurfaceFlag.Drift : 0, extra: [c[0] / 255, c[1] / 255, c[2] / 255, isContainer(p) ? 1 : 0] });
  }
  for (const g of a.gates) {
    // Its length runs from the inner foot of the mountains out to the edge of the land.
    const post = borderPost(g);
    const length = g.side === "north" ? g.pass.d : g.pass.w;
    const inset = g.side === "north" ? post.z - g.pass.z : post.x - g.pass.x;
    list.add(Ground.Pass, boxOfRect(g.pass), { axis: g.side === "north" ? 1 : 0, flip: true, flags: g.closed ? SurfaceFlag.Closed : 0, param: length - inset });
  }
}

/** A layer of fog: a rectangle at a height, with a strength 0 .. 1. */
export interface FogBank extends Box {
  y: number;
  strength: number;
  /** Shifts the pattern, so two banks do not look alike. */
  seed: number;
  /** The city whose lot it lies over (it goes with it when a lens hides the city), or -1. */
  owner: number;
}

/** The fog over what is not known: countries, the stubs behind closed crossings, projects that were not analysed. */
export function fogBanks(city: CityPackage): FogBank[] {
  const out: FogBank[] = [];
  const V = ABROAD_VIEW;
  const bank = (b: Box, grow: number, heights: readonly number[], strength: number, seed: number, owner = -1): void => {
    heights.forEach((y, k) => out.push({ x0: b.x0 - grow, z0: b.z0 - grow, x1: b.x1 + grow, z1: b.z1 + grow, y, strength: strength * (1 - 0.12 * k), seed: seed + k * 0.37, owner }));
  };
  if (hasAbroad(city)) {
    city.abroad.countries.forEach((c, k) => bank(boxOfRect(c), 7, V.countryFog, 0.62, k * 1.7));
    city.abroad.gates.forEach((g, k) => {
      if (g.kind !== "unresolved" || g.outer.length === 0) return;
      const [x, z] = g.outer[g.outer.length - 1]!;
      bank({ x0: x - 5, z0: z - 5, x1: x + 5, z1: z + 5 }, 4, [1.4, 3.6], 0.6, 11 + k * 0.9);
    });
  }
  for (const i of notAnalysedCities(city)) {
    bank(boxOf(city.lot[i * 4]!, city.lot[i * 4 + 1]!, city.lot[i * 4 + 2]!, city.lot[i * 4 + 3]!), 3, V.lotFog, 0.6, 23 + i * 0.13, i);
  }
  return out;
}

function warehouse(mesh: MeshBuild, p: AbroadPackage): void {
  const V = ABROAD_VIEW;
  const haze = { haze: 1 };
  const wall = packageColor(p);
  const x0 = p.x + V.warehouseInset;
  const z0 = p.z + V.warehouseInset;
  const x1 = p.x + p.w - V.warehouseInset;
  const z1 = p.z + p.d - V.warehouseInset;
  const side = Math.min(x1 - x0, z1 - z0);
  const h = V.warehouseHeight + V.warehouseHeightPerMetre * side;
  mesh.box(x0, 0, z0, x1, h, z1, wall, haze);
  mesh.gable(x0 - 0.25, z0 - 0.25, x1 + 0.25, z1 + 0.25, h, 0.24 * side, WAREHOUSE_ROOF, haze);
  // The gate faces the land (north), where the goods go.
  const door = Math.min(3.2, (x1 - x0) * 0.42);
  const mx = (x0 + x1) / 2;
  mesh.box(mx - door / 2, 0, z0 - 0.08, mx + door / 2, Math.min(h - 0.6, 3.4), z0, rgb(LAND_COLORS.metal.day), haze);
  // More than one version in use: a band under the eaves, and the ridge in the same colour for the map from above.
  if (drifts(p)) {
    const mark = { haze: 1, warn: 1 };
    const rise = 0.24 * side;
    mesh.box(x0 - 0.06, h - 0.9, z0 - 0.06, x1 + 0.06, h - 0.3, z1 + 0.06, DRIFT_COLOR, mark);
    if (x1 - x0 >= z1 - z0) mesh.box(x0 - 0.25, h + rise - 0.25, (z0 + z1) / 2 - 0.4, x1 + 0.25, h + rise + 0.12, (z0 + z1) / 2 + 0.4, DRIFT_COLOR, mark);
    else mesh.box((x0 + x1) / 2 - 0.4, h + rise - 0.25, z0 - 0.25, (x0 + x1) / 2 + 0.4, h + rise + 0.12, z1 + 0.25, DRIFT_COLOR, mark);
  }
}

function containers(mesh: MeshBuild, p: AbroadPackage): void {
  const V = ABROAD_VIEW;
  const haze = { haze: 1 };
  const rnd = seeded(hashText(p.name.toLowerCase()));
  const levels = containerLevels(p);
  const columns = Math.max(1, Math.floor((p.w - 2 * V.containerInset + 0.3) / (V.containerWidth + 0.3)));
  const total = columns * V.containerWidth + (columns - 1) * 0.3;
  const base = packageColor(p);
  for (let c = 0; c < columns; c++) {
    const x0 = p.x + (p.w - total) / 2 + c * (V.containerWidth + 0.3);
    // The last column is one container lower, so a stack reads as a stack and not as a block.
    const high = columns > 1 && c === columns - 1 ? levels - 1 : levels;
    for (let l = 0; l < high; l++) {
      const top = l === high - 1;
      const shift = top ? (rnd() - 0.5) * 0.5 : 0;
      // More than one version in use: the container on top has the colour of the mark.
      const color = top && c === 0 && drifts(p) ? DRIFT_COLOR : l === 0 ? base : CONTAINER_COLORS[Math.floor(rnd() * CONTAINER_COLORS.length)]!;
      mesh.box(x0, l * V.containerHeight, p.z + V.containerInset + shift, x0 + V.containerWidth, (l + 1) * V.containerHeight - 0.08, p.z + p.d - V.containerInset + shift, color, top && c === 0 && drifts(p) ? { haze: 1, warn: 1 } : haze, true);
    }
  }
}

/** The houses of a city in fog: nothing is known about the project, so every such city is built by the same rule. */
function fogCity(mesh: MeshBuild, g: AbroadGate): void {
  if (!g.plot) return;
  const rnd = seeded(hashText(`fog:${g.name}`));
  const { x, z, w, d } = g.plot;
  if (g.state === "missing") {
    // A ruin: a few low walls where a city was expected.
    const stone: Rgb = [150, 153, 152];
    const look = { fog: 0.35, haze: 1 };
    for (let k = 0; k < 5; k++) {
      const cx = x + 5 + rnd() * (w - 10);
      const cz = z + 5 + rnd() * (d - 10);
      const length = 3 + rnd() * 4;
      const height = 0.7 + rnd() * 1.5;
      if (rnd() < 0.5) mesh.box(cx - length / 2, 0, cz - 0.3, cx + length / 2, height, cz + 0.3, stone, look);
      else mesh.box(cx - 0.3, 0, cz - length / 2, cx + 0.3, height, cz + length / 2, stone, look);
    }
    return;
  }
  const unsure = g.state === "notChecked";
  const look = unsure ? { fog: 0.7, haze: 1, ghost: 0.5 } : { fog: 0.5, haze: 1 };
  const color = rgb(LAND_COLORS.fogCity.day);
  const cells = 3;
  const inset = 3;
  const cw = (w - 2 * inset) / cells;
  const cd = (d - 2 * inset) / cells;
  for (let i = 0; i < cells; i++) {
    for (let j = 0; j < cells; j++) {
      if (rnd() < (unsure ? 0.35 : 0.15)) continue;
      const fw = 3.5 + rnd() * (cw - 5);
      const fd = 3.5 + rnd() * (cd - 5);
      const cx = x + inset + (i + 0.5) * cw + (rnd() - 0.5) * (cw - fw) * 0.6;
      const cz = z + inset + (j + 0.5) * cd + (rnd() - 0.5) * (cd - fd) * 0.6;
      const h = 3 + rnd() * rnd() * (ABROAD_VIEW.fogHouseMax - 3);
      mesh.box(cx - fw / 2, 0, cz - fd / 2, cx + fw / 2, h, cz + fd / 2, color, look);
    }
  }
}

function post(mesh: MeshBuild, g: AbroadGate): void {
  const V = ABROAD_VIEW;
  const p = borderPost(g);
  const metal = rgb(LAND_COLORS.metal.day);
  const red = rgb(LAND_COLORS.barrier.day);
  const white = rgb(LAND_COLORS.barrierWhite.day);
  const road = 2;
  const at = (across: number, along: number): [number, number] => [p.x + p.ax * across + p.ux * along, p.z + p.az * across + p.uz * along];
  // The booth beside the road, towards the land.
  const [bx, bz] = at(-(road + 1.4), -2.6);
  mesh.post(bx, bz, 1.0, 1.0, 0, 2.5, [226, 228, 230]);
  mesh.post(bx, bz, 1.25, 1.25, 2.5, 2.75, WAREHOUSE_ROOF);
  // The barrier: a post on each side of the road, the bar between them when it is down, upright when it is open.
  const [lx, lz] = at(-(road + 0.5), 0);
  const [rx, rz] = at(road + 0.5, 0);
  mesh.post(lx, lz, 0.2, 0.2, 0, V.barrierHeight + 0.25, metal);
  mesh.post(rx, rz, 0.14, 0.14, 0, V.barrierHeight, metal);
  const stripes = 6;
  if (g.closed) {
    for (let k = 0; k < stripes; k++) {
      const [sx, sz] = at(-(road + 0.5) + ((2 * road + 1) * k) / stripes, 0);
      const [ex, ez] = at(-(road + 0.5) + ((2 * road + 1) * (k + 1)) / stripes, 0);
      mesh.beam(sx, sz, ex, ez, 0.11, V.barrierHeight - 0.11, V.barrierHeight + 0.11, k % 2 === 0 ? red : white, { warn: 1 });
    }
    // A warning board beside the road and a red light on the post: the reason is on the card.
    const [wx, wz] = at(road + 1.6, -1.2);
    mesh.post(wx, wz, 0.1, 0.1, 0, 1.9, metal);
    const s = 1.3;
    const l: [number, number, number] = [wx - p.ax * s * 0.7 - p.ux * 0.06, 1.9, wz - p.az * s * 0.7 - p.uz * 0.06];
    const r: [number, number, number] = [wx + p.ax * s * 0.7 - p.ux * 0.06, 1.9, wz + p.az * s * 0.7 - p.uz * 0.06];
    const t: [number, number, number] = [wx - p.ux * 0.06, 1.9 + s * 1.2, wz - p.uz * 0.06];
    mesh.face([l, r, t], red, { warn: 1 });
    mesh.post(lx, lz, 0.26, 0.26, V.barrierHeight + 0.25, V.barrierHeight + 0.75, red, { glow: 1, warn: 1 });
  } else {
    const length = 2 * road + 1;
    for (let k = 0; k < stripes; k++) {
      mesh.post(lx, lz, 0.11, 0.11, V.barrierHeight + (length * k) / stripes, V.barrierHeight + (length * (k + 1)) / stripes, k % 2 === 0 ? red : white);
    }
  }
}

/** Adds what stands abroad to the mesh: warehouses, containers, lamps on the quay, cities in fog, border posts. */
export function abroadProps(city: CityPackage, mesh: MeshBuild): void {
  if (!hasAbroad(city)) return;
  const a = city.abroad;
  for (const p of a.packages) {
    if (isContainer(p)) containers(mesh, p);
    else warehouse(mesh, p);
  }
  if (a.harbour) {
    // A few lamps along the quay.
    const h = boxOfRect(a.harbour);
    const metal = rgb(LAND_COLORS.metal.day);
    const lamp = rgb(LAND_COLORS.lamp.day);
    const n = Math.max(2, Math.min(6, Math.round((h.x1 - h.x0) / 40) + 1));
    for (let k = 0; k < n; k++) {
      const x = h.x0 + 1.2 + ((h.x1 - h.x0 - 2.4) * k) / (n - 1);
      mesh.post(x, h.z1 - 1.2, 0.16, 0.16, 0, 5.2, metal, { haze: 1 });
      mesh.post(x, h.z1 - 1.2, 0.4, 0.4, 5.2, 5.7, lamp, { glow: 1, haze: 1 });
    }
  }
  for (const g of a.gates) {
    fogCity(mesh, g);
    post(mesh, g);
  }
}

// ---------------------------------------------------------------------------------------------------------
// Names and targets

/** A name on a plate at a place abroad. */
export interface LandTag {
  text: string;
  anchor: [number, number, number];
  /** Size of what it names in metres: the name shows once that is a few pixels large. */
  extent: number;
}

/** The names abroad: the label of every country, the name of the project or reference at every border post. */
export function abroadTags(city: CityPackage): LandTag[] {
  if (!hasAbroad(city)) return [];
  const out: LandTag[] = [];
  for (const c of city.abroad.countries) out.push({ text: c.label, anchor: [c.x + c.w / 2, ABROAD_VIEW.fogHouseMax + 4, c.z + c.d / 2], extent: Math.sqrt(c.w * c.d) });
  for (const g of city.abroad.gates) {
    const p = borderPost(g);
    out.push({ text: g.name, anchor: [p.x, 5.5, p.z], extent: 16 });
  }
  return out;
}

/** What the pointer can meet abroad, and on the ways of the landscape (`land-scene.ts` adds those). Not nodes. */
export type LandFeature =
  | { kind: "package"; index: number }
  | { kind: "gate"; index: number }
  | { kind: "country"; index: number }
  | { kind: "harbour" }
  | { kind: "crossing"; index: number }
  | { kind: "borderRoad"; index: number }
  /** A special place: `index` into `specialPlaces(city)` of core. */
  | { kind: "special"; index: number }
  /** A car park (`carParks` of core): `node` is the city it belongs to. */
  | { kind: "carPark"; node: number };

export interface LandTarget extends Box {
  feature: LandFeature;
  /** Height of what stands there; 0 for ground. */
  height: number;
}

/** The targets abroad, the ones that win first: packages, crossings (pass and city in fog), countries, the harbour. */
export function abroadTargets(city: CityPackage): LandTarget[] {
  if (!hasAbroad(city)) return [];
  const a = city.abroad;
  const out: LandTarget[] = [];
  a.packages.forEach((p, index) => out.push({ ...boxOfRect(p), feature: { kind: "package", index }, height: packageHeight(p) }));
  a.gates.forEach((g, index) => {
    out.push({ ...boxOfRect(g.pass), feature: { kind: "gate", index }, height: 3 });
    if (g.plot) out.push({ ...boxOfRect(g.plot), feature: { kind: "gate", index }, height: g.state === "missing" ? 2 : ABROAD_VIEW.fogHouseMax });
  });
  a.countries.forEach((c, index) => out.push({ ...boxOfRect(c), feature: { kind: "country", index }, height: 0 }));
  if (a.harbour) out.push({ ...boxOfRect(a.harbour), feature: { kind: "harbour" }, height: 0 });
  return out;
}
