/**
 * Buildings under construction, as a picture. Pure logic, no
 * GPU: what stands where, decided from the city package and the sites the view hands over (`app/construction.ts`
 * makes them from the `construction` message). `three/construction.ts` draws it.
 *
 * What a site looks like (one form per meaning, never colour alone):
 *
 * - **Renovation** (a changed file): a scaffold around the body of the building, fine tubes and boards, see-through.
 *   Behind it the new facade goes up in courses from the bottom while somebody works (the change is young), and
 *   it is complete once the analysis shown has the change (`analysed`); the scaffold stays until the commit.
 * - **New building** (every changed file is new, not committed yet): the same scaffold and a tower crane.
 * - **Demolition** (the file is gone, the analysis still has the type): a low barrier around the lot, an
 *   excavator in front of it, the facade grey with empty windows.
 * - **Workers** at young changes only: a few small figures on the scaffold that walk a few steps and work at the
 *   wall. They are the one thing here that moves by itself.
 * - **A district with many sites** (`DistrictSite.summary`, a rename or a format run): one sign with its count instead
 *   of a scaffold per building. Its scaffolds come back where the user comes close or selects something in it.
 * - **New files** the analysis does not know yet: a building pit on free land of their district, with a barrier
 *   and a few words; a sign where the district has no free land.
 *
 * Every number about the appearance of a site lives here, so the tests and the shaders read the same.
 */

import { NodeKind, type CityPackage } from "@codecivitas/core";
import { bodyHeight } from "./building-shape.js";
import { DecorKind, greensOf } from "./greens.js";

/** What happens to a building: its file changed, it is new, or its file is gone. */
export type SiteKind = "renovation" | "new" | "demolition";

/** One building under construction, for the renderer (`CityRenderer.setConstruction`). */
export interface BuildingSite {
  /** Node index of the building. */
  node: number;
  kind: SiteKind;
  /** Time of the latest change of its files (ms since 1970). Workers are there while it is young (`YOUNG_MS`). */
  at: number;
  /** The analysis shown has the change already: the new facade is complete, nobody works. */
  analysed?: boolean;
}

/** A district with something under construction. */
export interface DistrictSite {
  /** Node index of the district. */
  node: number;
  /** One sign for the district instead of a scaffold per building (the server suggests it from a number on). */
  summary: boolean;
  /** Words on that sign, e.g. "12 of 30 under construction". */
  text?: string;
  /** New source files the analysis does not know yet: a building pit. */
  newFiles: number;
  /** Words at the pit, e.g. "2 new files". */
  pitText?: string;
}

export interface ConstructionSites {
  buildings: readonly BuildingSite[];
  districts: readonly DistrictSite[];
}

/** A change is young this long: workers are there, the new facade goes up. */
export const YOUNG_MS = 120_000;
/** Share of the facade that is new when the work starts, and the share it reaches while the analysis has not the change. */
export const FACADE_START = 0.2;
export const FACADE_WAIT = 0.8;
/** At most this many sites have workers: the most recent ones. Few and calm: a building site, not a crowd. */
export const WORK_SITES_MAX = 16;
/** The most recent this many sites have up to two workers, the others one. */
export const WORK_PAIRS_MAX = 6;
/** At most this many cranes and excavators: the most recent new buildings and demolitions. */
export const CRANES_MAX = 32;
export const EXCAVATORS_MAX = 32;
/** At most this many buildings under construction are drawn (as many as one message carries). */
export const SITES_MAX = 5000;
/** At most this many building pits, and summarised districts that can open on their own. */
export const PITS_MAX = 256;
export const SUMMARY_SLOTS_MAX = 1023;

/** Room between a wall and the outer plane of its scaffold, in metres; the workers walk in it. */
export const SCAFFOLD_GAP = 0.55;
/** Height of one lift of the scaffold (a deck every this many metres) and width of a bay (a standard every this many). */
export const SCAFFOLD_LIFT = 2;
export const SCAFFOLD_BAY = 2.4;
/** The guard rail stands this far above the eaves. */
export const SCAFFOLD_RAIL = 1;
/** A barrier stands this far from the lot it closes off, and is this high. */
export const FENCE_GAP = 1.2;
export const FENCE_HEIGHT = 1.1;
/** A new facade is put up in courses: about one per this many metres of the body. */
export const FACADE_COURSE = 1.6;
/**
 * A summarised district shows its scaffolds once it is this large on screen (the square root of its area, in CSS
 * pixels), fully from the second number on.
 */
export const OPEN_FROM_PX = 240;
export const OPEN_FULL_PX = 360;

/** The new facade of a building, as the shader of the buildings reads it: 0 none, 1 + percent done, or demolition. */
export const FACADE_NONE = 0;
export const FACADE_DEMOLITION = 102;

/** How a ring of tubes or boards stands: a scaffold around a body, or a low barrier around a lot. */
export const CageStyle = { Scaffold: 0, Fence: 1 } as const;
export type CageStyle = (typeof CageStyle)[keyof typeof CageStyle];

/** Machines and things on the ground, drawn from one kit of boxes. */
export const PropKind = { Crane: 0, Excavator: 1, Sign: 2, Pit: 3 } as const;
export type PropKind = (typeof PropKind)[keyof typeof PropKind];

/** A scaffold or a barrier: four walls and, for a scaffold, a rim of boards on top. Corner and size in metres. */
export interface Cage {
  key: string;
  /** The building (or district, for the barrier of a pit) it belongs to. */
  node: number;
  x: number;
  z: number;
  w: number;
  d: number;
  height: number;
  style: CageStyle;
  /** Summarised district it waits in (1 and up), 0: always shown. */
  slot: number;
}

/**
 * A crane (`a` height of the mast, `b` length of the jib, `c` height of the hook), an excavator (`a` scale), a
 * sign (`a` width of the board), a pit (`a` × `b` metres). `x`, `z` is its foot, `heading` turns its local +x
 * (the jib, the arm, the long side of a pit) to the direction (cos, sin) on the ground; a sign faces +z unturned.
 */
export interface Prop {
  key: string;
  node: number;
  kind: PropKind;
  x: number;
  z: number;
  heading: number;
  a: number;
  b: number;
  c: number;
  slot: number;
}

/**
 * A worker walks `span` metres back and forth along the direction `heading` (cos, sin) around the point `x`, `y`, `z`,
 * and stops at both ends to work at the wall, which lies in the direction (sin, −cos). `phase` (0..1) puts him
 * somewhere on that way.
 */
export interface Worker {
  key: string;
  node: number;
  x: number;
  y: number;
  z: number;
  heading: number;
  span: number;
  phase: number;
  slot: number;
}

/** Words of a sign or a pit, for the labels (a tag: gone while a lens asks). */
export interface SiteTag {
  key: string;
  node: number;
  text: string;
  anchor: [number, number, number];
  /** Size of what it names, in metres: it shows once that is a few pixels large. */
  extent: number;
}

/** A summarised district: which slot its scaffolds wait in, and its ground (corner and size). */
export interface SummarySlot {
  node: number;
  slot: number;
  x: number;
  z: number;
  w: number;
  d: number;
}

/** The new facade of a building (`FACADE_*`). */
export interface Facade {
  node: number;
  code: number;
  slot: number;
}

export interface SitePicture {
  cages: Cage[];
  props: Prop[];
  workers: Worker[];
  tags: SiteTag[];
  summaries: SummarySlot[];
  facades: Facade[];
  /** Buildings under construction, as drawn (beyond `SITES_MAX` they are left out: `omitted`). */
  sites: number;
  /** Sites with workers. */
  working: number;
  omitted: number;
}

/** What the work on a site is at a moment: whether somebody works there, and how much of its facade is new (0..1). */
export function siteWork(site: Pick<BuildingSite, "kind" | "at" | "analysed">, now: number): { working: boolean; share: number } {
  const age = Math.max(0, now - (Number.isFinite(site.at) ? site.at : now));
  const young = age < YOUNG_MS;
  if (site.kind === "demolition") return { working: young, share: 0 };
  if (site.analysed) return { working: false, share: 1 };
  if (!young) return { working: false, share: FACADE_WAIT };
  return { working: true, share: FACADE_START + ((FACADE_WAIT - FACADE_START) * age) / YOUNG_MS };
}

/** Courses a new facade is put up in. */
export function facadeCourses(body: number): number {
  return Math.max(2, Math.min(48, Math.round(body / FACADE_COURSE)));
}

/** Courses of a new facade that are up at a share: whole ones, and the first from the start. */
export function coursesDone(share: number, courses: number): number {
  return Math.min(courses, Math.max(1, Math.floor(share * courses + 1e-6)));
}

/** The code of the new facade for the shader: whole courses only, so a course appears at once and stays. */
export function facadeCode(site: Pick<BuildingSite, "kind" | "at" | "analysed">, body: number, now: number): number {
  if (site.kind === "demolition") return FACADE_DEMOLITION;
  const { share } = siteWork(site, now);
  if (share >= 1) return 101;
  const courses = facadeCourses(body);
  return 1 + Math.round((coursesDone(share, courses) / courses) * 100);
}

/**
 * When the picture next changes by itself (ms since 1970): a course of a new facade, or a young change that
 * becomes old (its workers go). Null while nothing will change.
 */
export function nextSiteChange(city: CityPackage, sites: ConstructionSites | null, now: number): number | null {
  if (!sites) return null;
  let next = Infinity;
  const rate = (FACADE_WAIT - FACADE_START) / YOUNG_MS;
  for (const s of sites.buildings) {
    if (!validBuilding(city, s.node) || !Number.isFinite(s.at)) continue;
    const end = s.at + YOUNG_MS;
    if (end <= now) continue;
    if (s.kind === "demolition" || s.analysed) {
      next = Math.min(next, end);
      continue;
    }
    const courses = facadeCourses(bodyOf(city, s.node));
    const share = siteWork(s, now).share;
    const course = coursesDone(share, courses) + 1;
    const at = s.at + (course / courses - FACADE_START) / rate;
    next = Math.min(next, at > now && at < end ? at : end);
  }
  return Number.isFinite(next) ? Math.ceil(next) : null;
}

/**
 * Where a summarised district shows its scaffolds: 0 while it is small on screen, 1 from close by (`size` is the
 * square root of its area on screen, in CSS pixels).
 */
export function summaryOpenness(size: number): number {
  const t = Math.min(1, Math.max(0, (size - OPEN_FROM_PX) / (OPEN_FULL_PX - OPEN_FROM_PX)));
  return t * t * (3 - 2 * t);
}

/** The picture of the sites at a moment. Sites that name no building or district of the city are left out. */
export function sitePicture(city: CityPackage, sites: ConstructionSites | null, now: number): SitePicture {
  const picture: SitePicture = { cages: [], props: [], workers: [], tags: [], summaries: [], facades: [], sites: 0, working: 0, omitted: 0 };
  if (!sites || city.stage !== "full") return picture;
  const { lot } = city;

  // Summarised districts first: their buildings wait in a slot.
  const slots = new Map<number, number>();
  for (const d of sites.districts) {
    if (!validDistrict(city, d.node) || slots.has(d.node)) continue;
    const o = d.node * 4;
    const [x, z, w, dd] = [lot[o]!, lot[o + 1]!, lot[o + 2]!, lot[o + 3]!];
    if (d.summary && slots.size < SUMMARY_SLOTS_MAX) {
      const slot = slots.size + 1;
      slots.set(d.node, slot);
      picture.summaries.push({ node: d.node, slot, x, z, w, d: dd });
      // The sign: on two posts at the south-west corner, facing the camera of the start.
      const sx = x + Math.min(2.6, w * 0.3);
      const sz = z + dd - Math.min(0.9, dd * 0.1);
      picture.props.push({ key: `s${d.node}`, node: d.node, kind: PropKind.Sign, x: sx, z: sz, heading: 0, a: 3, b: 0, c: 0, slot: 0 });
      if (d.text) picture.tags.push({ key: `s${d.node}`, node: d.node, text: d.text, anchor: [sx, 3.4, sz], extent: Math.sqrt(w * dd) });
    }
  }
  let pits = 0;
  for (const d of sites.districts) {
    if (!validDistrict(city, d.node) || !(d.newFiles > 0) || pits >= PITS_MAX) continue;
    pits++;
    pitOf(city, d, picture);
  }

  // Most recent first: workers, cranes and excavators go to the latest changes.
  const seen = new Set<number>();
  const buildings = sites.buildings.filter((s) => validBuilding(city, s.node) && !seen.has(s.node) && (seen.add(s.node), true));
  if (buildings.length > SITES_MAX) picture.omitted = buildings.length - SITES_MAX;
  const order = buildings.slice(0, SITES_MAX).sort((a, b) => (b.at || 0) - (a.at || 0));
  let workSites = 0;
  let cranes = 0;
  let excavators = 0;
  for (const s of order) {
    const i = s.node;
    const o = i * 4;
    const [x, z, w, d] = [lot[o]!, lot[o + 1]!, lot[o + 2]!, lot[o + 3]!];
    const body = bodyOf(city, i);
    const slot = slots.get(districtOf(city, i)) ?? 0;
    const work = siteWork(s, now);
    picture.sites++;
    picture.facades.push({ node: i, code: facadeCode(s, body, now), slot });
    if (s.kind === "demolition") {
      picture.cages.push({ key: `f${i}`, node: i, x: x - FENCE_GAP, z: z - FENCE_GAP, w: w + 2 * FENCE_GAP, d: d + 2 * FENCE_GAP, height: FENCE_HEIGHT, style: CageStyle.Fence, slot });
      if (excavators < EXCAVATORS_MAX) {
        excavators++;
        // In front of the barrier, its arm towards the building.
        const scale = Math.max(0.7, Math.min(1.25, Math.min(w, d) / 7));
        picture.props.push({ key: `e${i}`, node: i, kind: PropKind.Excavator, x: x + w / 2 - 0.8 * scale, z: z + d + FENCE_GAP + 2.4 * scale, heading: -Math.PI / 2, a: scale, b: 0, c: 0, slot });
      }
    } else {
      picture.cages.push({ key: `c${i}`, node: i, x: x - SCAFFOLD_GAP, z: z - SCAFFOLD_GAP, w: w + 2 * SCAFFOLD_GAP, d: d + 2 * SCAFFOLD_GAP, height: body + SCAFFOLD_RAIL, style: CageStyle.Scaffold, slot });
      if (s.kind === "new" && cranes < CRANES_MAX) {
        cranes++;
        // Behind the building to the north-west, its jib over the building.
        const mx = x - SCAFFOLD_GAP - 1.4;
        const mz = z - SCAFFOLD_GAP - 1.4;
        const height = city.height[i]!;
        const jib = Math.max(10, Math.min(40, Math.hypot(w, d) + 5));
        picture.props.push({ key: `k${i}`, node: i, kind: PropKind.Crane, x: mx, z: mz, heading: Math.atan2(z + d / 2 - mz, x + w / 2 - mx), a: Math.max(12, height + 7), b: jib, c: height + 2.5, slot });
      }
    }
    if (work.working && workSites < WORK_SITES_MAX) {
      workSites++;
      workersOf(i, s.kind, x, z, w, d, body, slot, workSites <= WORK_PAIRS_MAX ? 2 : 1, picture.workers);
    }
  }
  picture.working = workSites;
  return picture;
}

/** The workers of one young site: on the decks of its scaffold, or on the ground where there is no deck. */
function workersOf(node: number, kind: SiteKind, x: number, z: number, w: number, d: number, body: number, slot: number, most: number, out: Worker[]): void {
  const h = hash(node);
  const lifts = Math.floor((body + 0.2) / SCAFFOLD_LIFT);
  if (kind === "demolition" || lifts < 1) {
    // On the ground in front: outside the barrier of a demolition, at the foot of the scaffold of a low building.
    const off = kind === "demolition" ? FENCE_GAP + 0.7 : SCAFFOLD_GAP + 0.8;
    const span = Math.max(0, Math.min(3.2, w - 1));
    out.push({ key: `w${node}:0`, node, x: x + w / 2, y: 0, z: z + d + off, heading: 0, span, phase: frac(h * 7.13), slot });
    return;
  }
  const count = Math.min(most, 1 + Math.floor(body / 10));
  for (let k = 0; k < count; k++) {
    // South first: the front of every building faces the camera of the start. Then east.
    const face = k % 3;
    const level = 1 + ((Math.floor(h * 97) + k * 2) % lifts);
    const y = level * SCAFFOLD_LIFT;
    const length = face === 0 ? w : d;
    const span = Math.max(0, Math.min(3.6, length - 1.2));
    const room = Math.max(0, length - 1.2 - span);
    const shift = (frac(h * (13 + k * 5)) - 0.5) * room;
    const phase = frac(h * (3.7 + k * 1.9));
    const mid = SCAFFOLD_GAP / 2;
    if (face === 0) out.push({ key: `w${node}:${k}`, node, x: x + w / 2 + shift, y, z: z + d + mid, heading: 0, span, phase, slot });
    else if (face === 1) out.push({ key: `w${node}:${k}`, node, x: x + w + mid, y, z: z + d / 2 + shift, heading: -Math.PI / 2, span, phase, slot });
    else out.push({ key: `w${node}:${k}`, node, x: x - mid, y, z: z + d / 2 + shift, heading: Math.PI / 2, span, phase, slot });
  }
}

/** A pit on the largest free land of the district, with a barrier; a sign where there is none. */
function pitOf(city: CityPackage, d: DistrictSite, picture: SitePicture): void {
  const greens = greensOf(city);
  let best = -1;
  let area = 0;
  for (let g = 0; g < greens.count; g++) {
    if (greens.kind[g] !== DecorKind.Park || greens.owner[g] !== d.node) continue;
    const a = greens.rect[g * 4 + 2]! * greens.rect[g * 4 + 3]!;
    if (a > area) [best, area] = [g, a];
  }
  const o = d.node * 4;
  const [x, z, w, dd] = [city.lot[o]!, city.lot[o + 1]!, city.lot[o + 2]!, city.lot[o + 3]!];
  if (best >= 0) {
    const r = greens.rect.subarray(best * 4, best * 4 + 4);
    const room = Math.min(r[2]!, r[3]!) - 2;
    const side = Math.min(room, Math.max(3.5, Math.min(9, 3 + 2 * Math.sqrt(d.newFiles))));
    if (side >= 3) {
      const cx = r[0]! + r[2]! / 2;
      const cz = r[1]! + r[3]! / 2;
      picture.props.push({ key: `p${d.node}`, node: d.node, kind: PropKind.Pit, x: cx, z: cz, heading: 0, a: side, b: side * 0.8, c: 0, slot: 0 });
      picture.cages.push({ key: `t${d.node}`, node: d.node, x: cx - side / 2 - 0.6, z: cz - side * 0.4 - 0.6, w: side + 1.2, d: side * 0.8 + 1.2, height: 1, style: CageStyle.Fence, slot: 0 });
      if (d.pitText) picture.tags.push({ key: `p${d.node}`, node: d.node, text: d.pitText, anchor: [cx, 2.4, cz], extent: side });
      return;
    }
  }
  const sx = x + w - Math.min(2.6, w * 0.3);
  const sz = z + dd - Math.min(0.9, dd * 0.1);
  picture.props.push({ key: `q${d.node}`, node: d.node, kind: PropKind.Sign, x: sx, z: sz, heading: 0, a: 2.2, b: 0, c: 0, slot: 0 });
  if (d.pitText) picture.tags.push({ key: `p${d.node}`, node: d.node, text: d.pitText, anchor: [sx, 3.2, sz], extent: Math.sqrt(w * dd) / 2 });
}

/** Seconds of the clock of the layer at which something appears, and leaves (Infinity while it stays). */
export interface Life {
  appear: number;
  leave: number;
}

/** A site goes up in this long, and comes down in this long; seconds. Different sites start up to `STAGGER_S` apart. */
export const RISE_S = 0.55;
export const FALL_S = 0.45;
export const STAGGER_S = 0.25;
/** Long ago: what stands from the start, without going up. */
export const STANDING = -1e6;

/**
 * Compares the keys of a new picture with what is drawn: what stays keeps its time, what is new goes up, what is
 * gone comes down and is dropped once it is down. Without `animate` (reduced motion, a hidden window, the first
 * picture) everything stands or goes at once. Only the picture before and this one are compared: no history.
 */
export function mergeLives(previous: ReadonlyMap<string, Life>, keys: Iterable<string>, clock: number, animate: boolean): Map<string, Life> {
  const next = new Map<string, Life>();
  for (const key of keys) {
    if (next.has(key)) continue;
    const was = previous.get(key);
    if (was && was.leave === Infinity) next.set(key, was);
    else next.set(key, { appear: animate ? clock + stagger(key) : STANDING, leave: Infinity });
  }
  if (!animate) return next;
  for (const [key, was] of previous) {
    if (next.has(key)) continue;
    if (was.leave === Infinity) next.set(key, { appear: was.appear, leave: clock + stagger(key) });
    else if (clock < was.leave + FALL_S) next.set(key, was);
  }
  return next;
}

/** True while something of the lives goes up or comes down at `clock`. */
export function livesMoving(lives: ReadonlyMap<string, Life>, clock: number): boolean {
  for (const l of lives.values()) if (clock < l.appear + RISE_S || (l.leave !== Infinity && clock < l.leave + FALL_S)) return true;
  return false;
}

function stagger(key: string): number {
  let h = 0;
  for (let k = 0; k < key.length; k++) h = (h * 31 + key.charCodeAt(k)) >>> 0;
  return ((h % 997) / 997) * STAGGER_S;
}

function validBuilding(city: CityPackage, node: number): boolean {
  return Number.isInteger(node) && node > 0 && node < city.nodeCount && city.kind[node] === NodeKind.Building;
}

function validDistrict(city: CityPackage, node: number): boolean {
  return Number.isInteger(node) && node > 0 && node < city.nodeCount && city.kind[node] === NodeKind.District;
}

function bodyOf(city: CityPackage, node: number): number {
  const o = node * 4;
  return bodyHeight(city.roof[node]!, city.flags[node]!, city.lot[o + 2]!, city.lot[o + 3]!, city.height[node]!);
}

/** The innermost district a node lies in, or -1. */
export function districtOf(city: CityPackage, node: number): number {
  for (let i = city.parent[node]!; i >= 0; i = city.parent[i]!) {
    if (city.kind[i] === NodeKind.District) return i;
    if (city.parent[i] === i) break;
  }
  return -1;
}

/** 0..1 from a node index, fixed: the same site always looks the same. */
function hash(n: number): number {
  return frac(Math.sin(n * 12.9898 + 78.233) * 43758.5453);
}

function frac(v: number): number {
  return v - Math.floor(v);
}

/** Colours of the sites; the night grades them like the city, a lens turns them to quiet light lines. */
export const SITE_COLORS = {
  tube: "#8f99a5",
  board: "#b08a55",
  tubeDusk: "#aeb9c8",
  boardDusk: "#7f8a9a",
  barrierRed: "#d0453a",
  barrierWhite: "#f2f2ef",
  machine: "#e3ac1e",
  dark: "#3b4148",
  concrete: "#9aa0a6",
  post: "#7c858f",
  boardFace: "#f4f4f1",
  boardBand: "#e3ac1e",
  earth: "#8a6c4c",
  glass: "#2c3a48",
  silhouette: "#56657a",
  lamp: "#ff4a3a",
  vest: "#f37f1f",
  helmet: "#f6f3ea",
  plank: "#a8824e",
  trousers: "#38414e",
  /** Ink of the words of a sign or a pit, by day and at night. */
  ink: "#6e4a00",
  inkNight: "#f2c46a",
} as const;
