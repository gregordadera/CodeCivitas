/**
 * Which labels are shown: assignment by importance with a simple grid against overlap.
 * Pure logic; drawing the glyphs is the job of the GPU side.
 *
 * Order of importance: regions, cities, districts, landmarks; larger areas first within a kind. Then the
 * selection, then **signs**: the class names of the buildings that are large on screen, the largest first, up to a
 * limit, so that zooming in shows what a building is before anyone clicks.
 * A label appears only once its node is large enough on screen to carry it (semantic zoom).
 */

import { Flag, NodeKind } from "@codecivitas/core";
import { roofTop, spireDrawnLength, SPIRE_SHARE, spireOf } from "./building-shape.js";
import type { CityIndex } from "./city-index.js";
import { tileInstances } from "./city-index.js";
import { facadePoint, type CutSlab } from "./cutaway.js";
import { TileLod } from "./lod.js";
import { distanceToBox, project, type Mat4, type Vec3 } from "./math.js";
import { pickRay } from "./pick.js";
import { NodeState } from "./types.js";

/**
 * `Badge` is a label a lens attaches to a node at run time (for example the count at a collapsed arc end),
 * `Selected` the name of a selected building, `Sign` the name of a building that is large on screen.
 */
export const LabelKind = { Region: 0, City: 1, District: 2, Landmark: 3, Badge: 4, Selected: 5, Sign: 6 } as const;
export type LabelKind = (typeof LabelKind)[keyof typeof LabelKind];

export interface LabelCandidate {
  node: number;
  kind: LabelKind;
  text: string;
  /** World point the label is attached to. */
  anchor: Vec3;
  /** Edge length on the ground that the label describes, in metres. */
  extent: number;
  /** Ink as bytes; default: the colour of the kind. */
  color?: readonly [number, number, number];
  /** Ink at night, for a label whose own colour would not read on dark ground; default: `color`. */
  colorNight?: readonly [number, number, number];
  /**
   * The node of a city or district above with the same name (the root namespace of a project, named like it): this
   * label is left out while that one is placed, so the name does not stand twice.
   */
  sameAs?: number;
  /**
   * The building of the label carries a spire that ends at the anchor (less `SIGN_LIFT`): from afar it is drawn longer
   * (`spireDrawnLength`), and the label stands above the drawn tip, never on its own needle.
   */
  spire?: LabelSpire;
  /**
   * The roof point the label belongs to, where `anchor` was lifted above a taller building in front of it
   * (`liftHiddenLabels`): a thin stem runs from the label down to it.
   */
  foot?: Vec3;
  /**
   * Stands only where the label of the same node before it found no place: the roof label as it was, after its lifted
   * form (`liftHiddenLabels`), so the name of the selection is never lost to the lift.
   */
  fallback?: boolean;
  /**
   * The roof this label names is hidden from the eye behind another building: the label still
   * reads, lifted over the building in front or in its old place, and stands on a plate with a dashed rim. Set anew by
   * every layout (`liftHiddenLabels`, `signCandidates` with `hidden`); never kept on a candidate between layouts.
   */
  occluded?: boolean;
  /**
   * The label names the building whose roof its anchor stands above: its plate is a board on two legs, a billboard on
   * that roof (`LabelStyle.legs`). Absent for a label at a facade, on the ground or in the air.
   */
  roof?: boolean;
  /**
   * A name of lower rank than its kind: the names abroad and of agents are landmarks, but their board has the thin
   * frame of a sign (`thinLook`), so the strong frame is left to cities, landmarks and the selection.
   */
  thin?: boolean;
}

export interface LabelStyle {
  /** Font size in CSS pixels. */
  size: number;
  /** The node must cover at least this many pixels … */
  minExtentPx: number;
  /** … and at least this share of the label's own width. */
  minExtentPerWidth: number;
  /** Wrap at the dots of a name into at most this many lines, each about as wide as the node. Default 1. */
  maxLines?: number;
  /** The label is a sign: it stands on a plate, so it reads in front of any facade. */
  plate?: boolean;
  /** At most this many labels of the kind per view. */
  max?: number;
  /**
   * The plate of a label on a roof (`LabelCandidate.roof`) stands this many pixels above its usual place, on two legs:
   * a board set up on the roof, not a tag floating over it. Default 0.
   */
  legs?: number;
  /** Room between the letters in em, for the wide capitals of a region. Default 0. */
  tracking?: number;
}

/** Most signs in one view: enough to read a street, few enough to stay calm. */
export const SIGN_MAX = 36;
/** A building carries its sign once its footprint covers this many pixels. */
export const SIGN_MIN_PX = 30;
/** Signs and names of landmarks are cut to this many characters; the full name is in the hover tip and the card. */
export const SIGN_MAX_TEXT = 22;
/** Height of a sign above the highest point of its building, in metres. */
export const SIGN_LIFT = 0.8;
/** Length of the legs a board stands on above its roof, in pixels: long enough to see, short enough to stay with its roof. */
export const SIGN_LEGS_PX = 5;

export const LABEL_STYLES: Record<LabelKind, LabelStyle> = {
  [LabelKind.Region]: { size: 18, minExtentPx: 140, minExtentPerWidth: 0.6, tracking: 0.08 },
  [LabelKind.City]: { size: 15, minExtentPx: 56, minExtentPerWidth: 0.5, plate: true },
  [LabelKind.District]: { size: 12.5, minExtentPx: 48, minExtentPerWidth: 0.9 },
  [LabelKind.Landmark]: { size: 12.5, minExtentPx: 9, minExtentPerWidth: 0, plate: true, legs: SIGN_LEGS_PX },
  [LabelKind.Badge]: { size: 13, minExtentPx: 0, minExtentPerWidth: 0 },
  [LabelKind.Selected]: { size: 12.5, minExtentPx: 0, minExtentPerWidth: 0, plate: true, legs: SIGN_LEGS_PX },
  [LabelKind.Sign]: { size: 11.5, minExtentPx: SIGN_MIN_PX, minExtentPerWidth: 0, plate: true, max: SIGN_MAX, legs: SIGN_LEGS_PX },
};

/**
 * Building land (`stage: "site"`): the project names are all there is to read, so every city carries its name
 * however small its lot is on screen. Long names wrap at their dots; overlap is still sorted out by the grid.
 */
export const SITE_LABEL_STYLES: Record<LabelKind, LabelStyle> = {
  ...LABEL_STYLES,
  [LabelKind.Region]: { size: 13, minExtentPx: 220, minExtentPerWidth: 1.2 },
  [LabelKind.City]: { size: 13, minExtentPx: 12, minExtentPerWidth: 0, maxLines: 3 },
};

/** Line pitch of wrapped labels in em. */
export const LABEL_LINE_HEIGHT = 1.15;
/** Narrowest box a wrapped label is fitted to, in pixels. */
const MIN_WRAP_PX = 72;

const MAX_TEXT = 32;
/** Names that may wrap (building land) are cut later. */
const MAX_TEXT_WRAPPED = 60;

/**
 * A name cut to `limit` characters. A dotted name keeps its last parts, which tell it from its neighbours, and drops
 * whole parts at the front: "…SelectionLab.Contracts", not "ColorMixer.SelectionLab.Contrac…", where every city of
 * the solution starts the same. A last part that alone is too long is shown cut at its end.
 */
export function shortLabel(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const parts = text.split(".");
  for (let k = 1; k < parts.length; k++) {
    const rest = parts.slice(k).join(".");
    if (rest.length + 1 <= limit) return `…${rest}`;
  }
  return parts[parts.length - 1]!.slice(0, limit - 1) + "…";
}

/** All nodes that can carry a label, most important first. */
export function labelCandidates(index: CityIndex): LabelCandidate[] {
  const { city } = index;
  const { kind, lot, flags, labelRef, strings, height } = city;
  const out: LabelCandidate[] = [];
  for (let i = 1; i < city.nodeCount; i++) {
    const k = kind[i]!;
    let label: LabelKind;
    if (k === NodeKind.Region) label = LabelKind.Region;
    else if (k === NodeKind.City) label = LabelKind.City;
    else if (k === NodeKind.District) label = LabelKind.District;
    else if (k === NodeKind.Building && flags[i]! & Flag.Landmark) label = LabelKind.Landmark;
    else continue;
    let text = strings[labelRef[i]!] ?? "";
    if (text.length === 0) continue;
    const limit = city.stage === "site" && label === LabelKind.City ? MAX_TEXT_WRAPPED : label === LabelKind.Landmark ? SIGN_MAX_TEXT : MAX_TEXT;
    text = shortLabel(text, limit);
    const o = i * 4;
    const w = lot[o + 2]!;
    const d = lot[o + 3]!;
    const y = label === LabelKind.Landmark ? roofTop(city, i) + SIGN_LIFT : label === LabelKind.Region ? 0 : index.subtreeHeight[i]! + (label === LabelKind.City ? 6 : 1.5);
    const candidate: LabelCandidate = { node: i, kind: label, text, anchor: [lot[o]! + w / 2, y, lot[o + 1]! + d / 2], extent: Math.sqrt(w * d) };
    if (label === LabelKind.Landmark) {
      candidate.roof = true;
      withSpire(city, i, candidate);
    }
    // A district named like the city or district it lies in (the root namespace of a project) says the same name.
    const p = city.parent[i]!;
    if (label === LabelKind.District && p > 0 && (kind[p] === NodeKind.City || kind[p] === NodeKind.District) && strings[labelRef[p]!] === strings[labelRef[i]!]) candidate.sameAs = p;
    out.push(candidate);
  }
  // On building land the cities come first: their names matter more than the folder names around them.
  const rank = (c: LabelCandidate) => (city.stage === "site" && c.kind <= LabelKind.City ? 1 - c.kind : c.kind);
  out.sort((a, b) => rank(a) - rank(b) || b.extent - a.extent || a.node - b.node);
  return out;
}

/** A name as it fits on a sign: cut after `SIGN_MAX_TEXT` characters, with an ellipsis. */
export function signText(name: string, max = SIGN_MAX_TEXT): string {
  return name.length > max ? name.slice(0, max - 1) + "…" : name;
}

/**
 * A small mark at the end of a building's sign: the signs in its code, as code writes them
 * ("[Obsolete]", "TODO ×2"). `color` and `colorNight` (bytes) give the whole sign a colour of its own, for an
 * obsolete one whose use is an error. Signs show only near (`SIGN_MIN_PX`), so the far overview stays as it was.
 */
export interface SignMark {
  text: string;
  color?: readonly [number, number, number];
  colorNight?: readonly [number, number, number];
}

/** The name on a sign with its mark after it: the name is cut as always, the mark is never cut. */
export function markedSignText(name: string, mark: SignMark | undefined): string {
  return mark ? `${signText(name)} ${mark.text}` : signText(name);
}

/** Gives the label of a building with a spire its needle, so it stands above the needle as drawn (`LabelCandidate.spire`). */
function withSpire(city: CityIndex["city"], node: number, candidate: LabelCandidate): void {
  if (!(city.flags[node]! & Flag.Spire)) return;
  const spire = spireOf(city, node);
  if (spire > 0) candidate.spire = { spire, height: city.height[node]! };
}

function buildingCandidate(index: CityIndex, node: number, kind: LabelKind, marks?: ReadonlyMap<number, SignMark> | null): LabelCandidate | null {
  const { city } = index;
  const text = city.strings[city.labelRef[node]!] ?? "";
  if (text.length === 0) return null;
  const o = node * 4;
  const w = city.lot[o + 2]!;
  const d = city.lot[o + 3]!;
  const mark = marks?.get(node);
  const out: LabelCandidate = { node, kind, text: markedSignText(text, mark), anchor: [city.lot[o]! + w / 2, roofTop(city, node) + SIGN_LIFT, city.lot[o + 1]! + d / 2], extent: Math.sqrt(w * d), roof: true };
  withSpire(city, node, out);
  if (mark?.color) out.color = mark.color;
  if (mark?.colorNight) out.colorNight = mark.colorNight;
  return out;
}

/** Most signs of floors in one view: an opened building with very many signed members shows the first ones, top down. */
export const FLOOR_SIGNS_MAX = 12;

/**
 * The signs in the code at the floors of the opened building: a small plate with "[Obsolete]" or
 * "TODO ×2" at the facade of each slab that carries one, on the side that faces the eye, at the foot of the slab (the
 * plate stands just above its anchor). On a plate, like the names of the selection, in the colour of the sign. The
 * opened building is always near, so these are near only.
 */
export function floorSignCandidates(index: CityIndex, node: number, slabs: readonly CutSlab[], eye: Vec3): LabelCandidate[] {
  const out: LabelCandidate[] = [];
  const { city } = index;
  if (node <= 0 || node >= city.nodeCount || city.kind[node] !== NodeKind.Building) return out;
  // Where plates of neighbouring thin floors would overlap, the stronger sign wins its place: an obsolete one that is an
  // error to use (it has a colour of its own), then an obsolete one, then the task comments; top down within each.
  const weight = (s: CutSlab) => (s.sign?.color ? 2 : s.sign?.text.includes("[Obsolete]") ? 1 : 0);
  const order = slabs.filter((s) => s.sign).sort((a, b) => weight(b) - weight(a) || b.top - a.top);
  for (const slab of order) {
    if (!slab.sign || out.length >= FLOOR_SIGNS_MAX) continue;
    const anchor = facadePoint(city.lot, node * 4, slab.bottom + Math.min(0.4, (slab.top - slab.bottom) * 0.15), eye[0], eye[2], 0.3);
    const c: LabelCandidate = { node, kind: LabelKind.Selected, text: slab.sign.text, anchor, extent: 0 };
    if (slab.sign.color) c.color = slab.sign.color;
    if (slab.sign.colorNight) c.colorNight = slab.sign.colorNight;
    out.push(c);
  }
  return out;
}

/** Names for the selected buildings, in the order given. Landmarks are left out: they carry their name anyway. */
export function selectedCandidates(index: CityIndex, nodes: readonly number[], marks?: ReadonlyMap<number, SignMark> | null): LabelCandidate[] {
  const out: LabelCandidate[] = [];
  for (const node of nodes) {
    if (index.city.kind[node] !== NodeKind.Building || index.city.flags[node]! & Flag.Landmark) continue;
    const c = buildingCandidate(index, node, LabelKind.Selected, marks);
    if (c) out.push(c);
  }
  return out;
}

export interface SignOptions {
  /** Level per tile; signs are only looked for where single buildings are drawn. Missing: everywhere. */
  lod?: Uint8Array | null;
  states?: Uint8Array | null;
  /** Real position of the camera: buildings whose top is hidden behind another one get no sign. Missing: no test. */
  occlusionEye?: Vec3 | null;
  /** Most candidates returned (more than `SIGN_MAX`, since some lose their place to other labels). */
  limit?: number;
  /** Marks after the names of some buildings: the signs in their code (`SignMark`). Missing: none. */
  marks?: ReadonlyMap<number, SignMark> | null;
  /**
   * Most signs of roofs hidden behind another building returned anyway: after all others, the
   * largest first, marked `occluded`, for `liftHiddenLabels` to lift over the building in front or leave out. Needs
   * `occlusionEye`. Missing or 0: left out, as before.
   */
  hidden?: number;
}

/** Most signs of hidden roofs in one view (`SignOptions.hidden`): a few, so a street seen from close by stays calm. */
export const HIDDEN_SIGNS_MAX = 6;

/**
 * Buildings that are large enough on screen for a sign, the largest first. Size on screen stands for both the
 * size of the building and how near it is. Landmarks, selected, dimmed and hidden buildings are left out: the
 * first two have their label already, the others are not what the lens looks at.
 */
export function signCandidates(index: CityIndex, view: LabelView, options: SignOptions = {}): LabelCandidate[] {
  const { city } = index;
  const { lot, flags } = city;
  const states = options.states ?? null;
  const lod = options.lod ?? null;
  const limit = options.limit ?? SIGN_MAX * 3;
  const [ex, ey, ez] = view.eye;
  const found: { node: number; px: number }[] = [];
  for (let t = 0; t < index.tileCount; t++) {
    if (lod && lod[t] !== TileLod.Near) continue;
    const o = t * 5;
    const tileDistance = distanceToBox(ex, ey, ez, index.tileBox[o]!, index.tileBox[o + 1]!, index.tileBox[o + 2]!, index.tileBox[o + 3]!, index.tileBox[o + 4]!);
    // No footprint is longer than about 20 m (core/layout): a tile beyond this distance holds no sign.
    if (tileDistance > 1e-6 && (24 * view.pixelsPerMetre) / tileDistance < SIGN_MIN_PX) continue;
    const [s, e] = tileInstances(index, t);
    for (let j = s; j < e; j++) {
      const i = index.order[j]!;
      if (flags[i]! & (Flag.Landmark | Flag.NotAnalyzed)) continue;
      if (states && states[i]! & (NodeState.Hidden | NodeState.Dimmed | NodeState.Selected)) continue;
      const b = i * 4;
      const w = lot[b + 2]!;
      const d = lot[b + 3]!;
      const distance = Math.hypot(lot[b]! + w / 2 - ex, city.height[i]! - ey, lot[b + 1]! + d / 2 - ez);
      const px = (Math.sqrt(w * d) * view.pixelsPerMetre) / Math.max(1e-3, distance);
      if (px >= SIGN_MIN_PX) found.push({ node: i, px });
    }
  }
  found.sort((a, b) => b.px - a.px || a.node - b.node);
  const out: LabelCandidate[] = [];
  const hidden: LabelCandidate[] = [];
  const p = new Float64Array(4);
  const eye = options.occlusionEye ?? null;
  const keep = eye ? Math.max(0, Math.floor(options.hidden ?? 0)) : 0;
  for (const f of found) {
    if (out.length >= limit) break;
    const c = buildingCandidate(index, f.node, LabelKind.Sign, options.marks);
    if (!c) continue;
    project(view.viewProjection, c.anchor[0], c.anchor[1], c.anchor[2], p);
    if (p[3]! <= 0 || Math.abs(p[0]!) > 1 || Math.abs(p[1]!) > 1) continue;
    if (eye && !topVisible(index, eye, f.node, lod, states)) {
      if (hidden.length < keep) hidden.push({ ...c, occluded: true });
      continue;
    }
    out.push(c);
  }
  return hidden.length > 0 ? [...out, ...hidden] : out;
}

/** True if nothing stands between the eye and the top of a building. */
export function topVisible(index: CityIndex, eye: Vec3, node: number, lod?: Uint8Array | null, states?: Uint8Array | null): boolean {
  const { city } = index;
  const o = node * 4;
  const tx = city.lot[o]! + city.lot[o + 2]! / 2;
  const ty = city.height[node]! - 0.05;
  const tz = city.lot[o + 1]! + city.lot[o + 3]! / 2;
  const dx = tx - eye[0];
  const dy = ty - eye[1];
  const dz = tz - eye[2];
  const distance = Math.hypot(dx, dy, dz);
  if (distance < 1e-6) return true;
  const hit = pickRay(index, { ox: eye[0], oy: eye[1], oz: eye[2], dx: dx / distance, dy: dy / distance, dz: dz / distance }, { lod: lod ?? null, states: states ?? null });
  return !hit || hit.surface === "ground" || hit.node === node || hit.t > distance - 0.5;
}

/** Most a name is lifted over a taller building in front of its roof, metres (`liftedAnchor`). */
export const HIDDEN_LIFT_MAX = 40;
/** Room kept above the roof of the building in front, metres. */
const HIDDEN_LIFT_ROOM = 1.2;
/** Most names lifted in one layout: each lift casts a few rays. */
export const HIDDEN_LIFT_COUNT = 48;
/** A stem is drawn from this many pixels between label and roof. */
const STEM_MIN_PX = 6;

/**
 * Where a name above the roof of `node` reads as its own when a taller building stands between the eye and that roof:
 * straight above the roof, just high enough that the line of sight passes over
 * the building in front. Null when nothing is in the way (the anchor stays), or when it would take more than
 * `HIDDEN_LIFT_MAX` (an eye low between high houses: lifting would only float the name away from any roof).
 */
export function liftedAnchor(index: CityIndex, eye: Vec3, node: number, anchor: Vec3, options: { lod?: Uint8Array | null; states?: Uint8Array | null } = {}): Vec3 | null {
  return hiddenLift(index, eye, node, anchor, options).anchor;
}

/** Whether a label's anchor is hidden from the eye, and where it reads when it is (`hiddenLift`). */
export interface HiddenLift {
  /** Another building stands between the eye and the anchor. */
  occluded: boolean;
  /** The anchor lifted over that building; null when nothing hides it or the lift would take more than `HIDDEN_LIFT_MAX`. */
  anchor: Vec3 | null;
}

/**
 * `liftedAnchor` with the reason for a null: a hidden roof that cannot be lifted (an eye low between
 * high houses) is still hidden, and its label says so with a dashed rim. The same rays, nothing cast twice.
 */
export function hiddenLift(index: CityIndex, eye: Vec3, node: number, anchor: Vec3, options: { lod?: Uint8Array | null; states?: Uint8Array | null } = {}): HiddenLift {
  const { city } = index;
  const [ax, ay0, az] = anchor;
  const hd = Math.hypot(ax - eye[0], az - eye[2]);
  if (hd < 1e-3) return { occluded: false, anchor: null };
  let y = ay0;
  for (let k = 0; k < 5; k++) {
    const dx = ax - eye[0];
    const dy = y - eye[1];
    const dz = az - eye[2];
    const distance = Math.hypot(dx, dy, dz);
    const hit = pickRay(index, { ox: eye[0], oy: eye[1], oz: eye[2], dx: dx / distance, dy: dy / distance, dz: dz / distance }, { lod: options.lod ?? null, states: options.states ?? null });
    const inner = hit !== null && hit.surface !== "ground" && hit.node >= node && hit.node < city.subtreeEnd[node]!;
    if (!hit || hit.surface === "ground" || hit.node === node || inner || hit.t > distance - 0.5) return k === 0 ? { occluded: false, anchor: null } : { occluded: true, anchor: [ax, y, az] };
    // The building (or the block of a far tile) in front: its top, and how far along the ground it stands.
    const top = (hit.surface === "building" ? city.height[hit.node]! : index.subtreeHeight[hit.node]!) + HIDDEN_LIFT_ROOM;
    const along = (hit.t * Math.hypot(dx, dz)) / distance;
    if (along < 1e-3) return { occluded: true, anchor: null };
    // The line from the eye over that top reaches the anchor's upright at this height.
    const need = eye[1] + ((top - eye[1]) * hd) / along;
    const next = Math.max(need, y + 0.5);
    if (next - ay0 > HIDDEN_LIFT_MAX) return { occluded: true, anchor: null };
    y = next;
  }
  return { occluded: true, anchor: [ax, y, az] };
}

/**
 * The names of the selection and of a lens (badges) above roofs hidden behind a taller building, lifted over it with
 * their roof as `foot` (`liftedAnchor`). Names of areas stand above all their buildings and stay. Only candidates whose
 * anchor stands above the lot of a building count; at most `HIDDEN_LIFT_COUNT`, in the order given (most important
 * first), so signs come after the selection and the badges.
 *
 * Every label of a hidden roof is marked `occluded`, lifted, as its fallback, or where it cannot
 * be lifted (more than `HIDDEN_LIFT_MAX`) in its old place: it is drawn with a dashed rim. Signs are only looked at
 * when `signCandidates` returned them as hidden (`SignOptions.hidden`): they stand lifted or not at all, without a
 * fallback, and not past the budget of rays. The candidates given are never changed; the marks hold for this eye only.
 */
export function liftHiddenLabels(index: CityIndex, candidates: readonly LabelCandidate[], eye: Vec3, options: { lod?: Uint8Array | null; states?: Uint8Array | null } = {}): LabelCandidate[] {
  const { city } = index;
  /** Per candidate: its lifted form, `null` to leave it out, or itself marked `occluded` where it stands. */
  const changed = new Map<number, LabelCandidate | null>();
  let tried = 0;
  for (let c = 0; c < candidates.length; c++) {
    const cand = candidates[c]!;
    const sign = cand.kind === LabelKind.Sign && cand.occluded === true;
    if (cand.kind !== LabelKind.Selected && cand.kind !== LabelKind.Badge && !sign) continue;
    // A sign of a hidden roof stands only lifted: past the budget, or off its building, it is left out as before.
    if (tried >= HIDDEN_LIFT_COUNT) {
      if (sign) changed.set(c, null);
      continue;
    }
    const node = cand.node;
    const o = node * 4;
    const [x, y, z] = cand.anchor;
    const onRoof =
      node > 0 &&
      node < city.nodeCount &&
      city.kind[node] === NodeKind.Building &&
      !(options.states && options.states[node]! & NodeState.Hidden) &&
      !(x < city.lot[o]! || x > city.lot[o]! + city.lot[o + 2]! || z < city.lot[o + 1]! || z > city.lot[o + 1]! + city.lot[o + 3]! || y < city.height[node]!);
    if (!onRoof) {
      if (sign) changed.set(c, null);
      continue;
    }
    tried++;
    const { occluded, anchor } = hiddenLift(index, eye, node, cand.anchor, options);
    if (anchor) changed.set(c, { ...cand, anchor, foot: cand.anchor, occluded: true });
    else if (sign) changed.set(c, null);
    else if (occluded) changed.set(c, { ...cand, occluded: true });
  }
  if (changed.size === 0) return candidates as LabelCandidate[];
  // The lifted label, then, where it finds no place (a name of an area above the roof in front), the roof label as it
  // was, on the facade in front: a name in the wrong place reads better than none. Both stand last among the labels of
  // their kind: lifted, a name rises to where the roofs in front carry their own names, and those come first.
  const out: LabelCandidate[] = [];
  let held: LabelCandidate[] = [];
  let heldKind = -1;
  candidates.forEach((cand, c) => {
    if (held.length > 0 && cand.kind !== heldKind) {
      out.push(...held);
      held = [];
    }
    const next = changed.get(c);
    if (next === undefined) out.push(cand);
    else if (next === null) return;
    else if (next.foot) {
      held.push(next);
      if (cand.kind !== LabelKind.Sign) held.push({ ...cand, fallback: true, occluded: true });
      heldKind = cand.kind;
    } else out.push(next);
  });
  out.push(...held);
  return out;
}

/**
 * Breaks a dotted name ("Shop.Billing.Contracts") into at most `maxLines` lines no wider than `maxWidth` (same
 * unit as `measure`). A break comes after a dot. What does not fit stays on the last line.
 */
export function wrapLabel(text: string, maxWidth: number, maxLines: number, measure: (text: string) => number): string[] {
  if (maxLines <= 1 || measure(text) <= maxWidth) return [text];
  const parts = text.match(/[^.]*\.|[^.]+$/g) ?? [text];
  const lines: string[] = [];
  let line = "";
  for (const part of parts) {
    if (line !== "" && lines.length < maxLines - 1 && measure(line + part) > maxWidth) {
      lines.push(line);
      line = part;
    } else line += part;
  }
  if (line !== "") lines.push(line);
  return lines;
}

export interface LabelView {
  viewProjection: Mat4;
  eye: Vec3;
  /** Viewport in CSS pixels. */
  width: number;
  height: number;
  /** Pixels covered by one metre at a distance of one metre. */
  pixelsPerMetre: number;
  /**
   * Parts of the view the window covers with panels of its own (mini map, filter bar), in CSS pixels from the top left:
   * no label is placed where it would run under one of them, half hidden.
   */
  blocked?: readonly ScreenRect[];
  /**
   * The tallest spires, foot and tip in world coordinates (`tallSpires`): no label covers one where room is left
   * (`placeLabels`).
   */
  spires?: readonly Spire[];
}

/** A spire as the names keep clear of it: the top of the body and the tip, world coordinates. */
export interface Spire {
  node: number;
  foot: Vec3;
  tip: Vec3;
  /**
   * Length of the needle in metres (it ends at `tip`) and the height of the capped body: from afar the needle is drawn
   * longer (`spireDrawnLength`), and the labels keep clear of what is drawn. Absent: as foot and tip say.
   */
  spire?: number;
  height?: number;
}

/** The names keep clear of this many spires, the tallest. */
export const SPIRES_KEPT_FREE = 32;

/**
 * The tallest spires of the city: in the overview the name of a city sits
 * in its middle, often right over its tallest building, whose spire is what tells the greatest outlier. The spires
 * taller than the usual one (more than `SPIRE_SHARE` of the body) count, the tallest first.
 */
export function tallSpires(index: CityIndex, max = SPIRES_KEPT_FREE): Spire[] {
  const { city } = index;
  const found: { node: number; spire: number }[] = [];
  for (let i = 1; i < city.nodeCount; i++) {
    if (city.kind[i] !== NodeKind.Building || !(city.flags[i]! & Flag.Spire)) continue;
    const spire = spireOf(city, i);
    if (spire > city.height[i]! * SPIRE_SHARE * 1.5) found.push({ node: i, spire });
  }
  found.sort((a, b) => b.spire - a.spire || a.node - b.node);
  return found.slice(0, max).map(({ node, spire }) => {
    const o = node * 4;
    const x = city.lot[o]! + city.lot[o + 2]! / 2;
    const z = city.lot[o + 1]! + city.lot[o + 3]! / 2;
    return { node, foot: [x, city.height[node]!, z], tip: [x, roofTop(city, node), z], spire, height: city.height[node]! };
  });
}

/** How the label of a building with a spire is lifted: its needle and body, as `Spire` (`LabelCandidate.spire`). */
export interface LabelSpire {
  spire: number;
  height: number;
}

/** Pixels on screen that a metre upwards covers at a world point; 0 where it lies behind the eye. */
function pixelsUp(view: LabelView, x: number, y: number, z: number, p: Float64Array): number {
  project(view.viewProjection, x, y, z, p);
  if (p[3]! <= 0) return 0;
  const ax = p[0]!;
  const ay = p[1]!;
  project(view.viewProjection, x, y + 1, z, p);
  if (p[3]! <= 0) return 0;
  return Math.hypot((p[0]! - ax) * 0.5 * view.width, (p[1]! - ay) * 0.5 * view.height);
}

/** What a drawn spire adds on top of its tip from afar, in metres (`spireDrawnLength`). */
function spireExtra(view: LabelView, x: number, base: number, z: number, spire: number, height: number, p: Float64Array): number {
  return spireDrawnLength(spire, height, pixelsUp(view, x, base, z, p)) - spire;
}

/** Does the segment from (ax, ay) to (bx, by) touch the box? Sampled: a spire is a short, thin line on screen. */
function segmentInBox(ax: number, ay: number, bx: number, by: number, left: number, top: number, right: number, bottom: number): boolean {
  for (let k = 0; k <= 8; k++) {
    const t = k / 8;
    const x = ax + (bx - ax) * t;
    const y = ay + (by - ay) * t;
    if (x >= left && x <= right && y >= top && y <= bottom) return true;
  }
  return false;
}

/** A rectangle on screen in CSS pixels, origin top left. */
export interface ScreenRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PlacedLabel {
  /** Index into the candidate list. */
  candidate: number;
  /** Centre of the text box in CSS pixels, origin top left. */
  x: number;
  y: number;
  width: number;
  size: number;
  /** Set for labels that wrap: the lines from top to bottom with their widths in pixels. */
  lines?: { text: string; width: number }[];
  /** The label stands on a plate (`LabelStyle.plate`). */
  plate?: boolean;
  /**
   * Pixels the plate stands above the usual place of a label, on its legs (`LabelStyle.legs`, a label on a roof). They
   * belong to the usual place of such a label and are not part of `drop`.
   */
  legs?: number;
  /** Room between the letters in pixels (`LabelStyle.tracking`); `width` includes it. */
  tracking?: number;
  /**
   * Pixels the label moved down from its usual place above the anchor: to stay inside the top edge of the view, or
   * off a spire. Negative: up, above the drawn needle of its own building.
   */
  drop?: number;
  /** Pixels the label moved right (negative: left) of its anchor, off a spire. */
  shift?: number;
  /**
   * A label lifted over a taller building in front (`LabelCandidate.foot`): pixels from its anchor down to the roof it
   * names, for a stem. Absent when the foot lies too far to the side for an upright stem, or close below the anchor.
   */
  stem?: number;
  /**
   * The roof the label names is hidden behind another building (LabelCandidate.occluded): the
   * label stands on a plate (plate is set, whatever its kind) with a dashed rim instead of a solid one.
   */
  occluded?: boolean;
}

/** Room a plate takes around its text, in pixels: left and right, above and below. */
export const PLATE_PAD_X = 5;
export const PLATE_PAD_Y = 3;

const CELL = 12;

/**
 * Greedy placement in order of importance. `measure` returns the width of a text in em.
 * A label is skipped if its node is too small on screen, if it is off screen, hidden, or if its box
 * touches a grid cell that a more important label already uses.
 */
export function placeLabels(
  candidates: readonly LabelCandidate[],
  view: LabelView,
  measure: (text: string) => number,
  states?: Uint8Array | null,
  max = 300,
  styles: Record<LabelKind, LabelStyle> = LABEL_STYLES,
): PlacedLabel[] {
  const cols = Math.max(1, Math.ceil(view.width / CELL));
  const rows = Math.max(1, Math.ceil(view.height / CELL));
  const used = new Uint8Array(cols * rows);
  // What the window covers counts as taken: a label there would be half hidden.
  for (const r of view.blocked ?? []) {
    if (!(r.width > 0 && r.height > 0)) continue;
    const x0 = Math.max(0, Math.floor(r.x / CELL));
    const x1 = Math.min(cols - 1, Math.floor((r.x + r.width) / CELL));
    const y0 = Math.max(0, Math.floor(r.y / CELL));
    const y1 = Math.min(rows - 1, Math.floor((r.y + r.height) / CELL));
    for (let gy = y0; gy <= y1; gy++) if (x1 >= x0) used.fill(1, gy * cols + x0, gy * cols + x1 + 1);
  }
  const placed: PlacedLabel[] = [];
  const p = new Float64Array(4);
  // The tallest spires on screen: foot and drawn tip in pixels (from afar a needle is drawn longer, `spireDrawnLength`).
  const spires: number[] = [];
  for (const s of view.spires ?? []) {
    project(view.viewProjection, s.foot[0], s.foot[1], s.foot[2], p);
    if (p[3]! <= 0) continue;
    const fx = (p[0]! * 0.5 + 0.5) * view.width;
    const fy = (1 - (p[1]! * 0.5 + 0.5)) * view.height;
    const extra = s.spire !== undefined && s.height !== undefined ? spireExtra(view, s.tip[0], s.tip[1] - s.spire, s.tip[2], s.spire, s.height, p) : 0;
    project(view.viewProjection, s.tip[0], s.tip[1] + extra, s.tip[2], p);
    if (p[3]! <= 0) continue;
    spires.push(s.node, fx, fy, (p[0]! * 0.5 + 0.5) * view.width, (1 - (p[1]! * 0.5 + 0.5)) * view.height);
  }
  /** Room kept between a label and a needle, pixels: the needle is a few pixels wide. */
  const SPIRE_ROOM = 3;
  /** Does a box cover the spire of another node? */
  const coversSpire = (node: number, left: number, top: number, right: number, bottom: number) => {
    for (let k = 0; k < spires.length; k += 5) {
      if (spires[k] === node) continue;
      if (segmentInBox(spires[k + 1]!, spires[k + 2]!, spires[k + 3]!, spires[k + 4]!, left - SPIRE_ROOM, top, right + SPIRE_ROOM, bottom)) return true;
    }
    return false;
  };
  /** Left and right end of the needles a box covers, pixels; null if it covers none. */
  const coveredSpan = (node: number, left: number, top: number, right: number, bottom: number): [number, number] | null => {
    let lo = Infinity;
    let hi = -Infinity;
    for (let k = 0; k < spires.length; k += 5) {
      if (spires[k] === node) continue;
      if (!segmentInBox(spires[k + 1]!, spires[k + 2]!, spires[k + 3]!, spires[k + 4]!, left - SPIRE_ROOM, top, right + SPIRE_ROOM, bottom)) continue;
      lo = Math.min(lo, spires[k + 1]!, spires[k + 3]!);
      hi = Math.max(hi, spires[k + 1]!, spires[k + 3]!);
    }
    return lo <= hi ? [lo, hi] : null;
  };
  /** Is a box free of the labels placed so far (the grid)? */
  const gridFree = (left: number, top: number, right: number, bottom: number) => {
    const x0 = Math.max(0, Math.floor(left / CELL));
    const x1 = Math.min(cols - 1, Math.floor(right / CELL));
    const y0 = Math.max(0, Math.floor(top / CELL));
    const y1 = Math.min(rows - 1, Math.floor(bottom / CELL));
    if (x1 < x0 || y1 < y0) return false;
    for (let gy = y0; gy <= y1; gy++) for (let gx = x0; gx <= x1; gx++) if (used[gy * cols + gx]) return false;
    return true;
  };
  const perKind = new Map<LabelKind, number>();
  /** Nodes whose label is placed, for `sameAs`. */
  const named = new Set<number>();
  for (let c = 0; c < candidates.length && placed.length < max; c++) {
    const cand = candidates[c]!;
    if (states && states[cand.node]! & NodeState.Hidden) continue;
    if (cand.sameAs !== undefined && named.has(cand.sameAs)) continue;
    // A lifted name and its fallback stand once per building: a badge of the lens and the name of the selection over
    // the same hidden roof would stack two names on one stem.
    if ((cand.fallback || cand.foot) && named.has(cand.node)) continue;
    const limit = styles[cand.kind].max;
    if (limit !== undefined && (perKind.get(cand.kind) ?? 0) >= limit) continue;
    const [ax, ay, az] = cand.anchor;
    project(view.viewProjection, ax, ay, az, p);
    if (p[3]! <= 0 || Math.abs(p[0]!) > 1 || Math.abs(p[1]!) > 1) continue;
    const style = styles[cand.kind];
    const distance = Math.hypot(ax - view.eye[0], ay - view.eye[1], az - view.eye[2]);
    const extentPx = distance > 1e-6 ? (cand.extent * view.pixelsPerMetre) / distance : Infinity;
    // Wide capitals take the room between their letters as well.
    const tracking = style.tracking ?? 0;
    const em = tracking > 0 ? (text: string) => measure(text) + tracking * Math.max(0, [...text].length - 1) : measure;
    let width = em(cand.text) * style.size;
    if (extentPx < style.minExtentPx || extentPx < width * style.minExtentPerWidth) continue;
    let lines: PlacedLabel["lines"];
    if ((style.maxLines ?? 1) > 1 && width > Math.max(MIN_WRAP_PX, extentPx)) {
      const wrapped = wrapLabel(cand.text, Math.max(MIN_WRAP_PX, extentPx) / style.size, style.maxLines!, em);
      if (wrapped.length > 1) {
        lines = wrapped.map((text) => ({ text, width: em(text) * style.size }));
        width = Math.max(...lines.map((l) => l.width));
      }
    }
    // Further lines stack upwards from the anchor.
    const stack = lines ? ((lines.length - 1) * style.size * LABEL_LINE_HEIGHT) / 2 : 0;
    const ax0 = (p[0]! * 0.5 + 0.5) * view.width;
    const anchorY = (1 - (p[1]! * 0.5 + 0.5)) * view.height;
    // A label of a hidden roof stands on a plate, whatever its kind: its dashed rim needs one, and so it reads over the
    // building in front (a badge of a lens has none otherwise).
    const plate = style.plate === true || cand.occluded === true;
    // A board on a roof stands on legs: that much higher, and the legs count as part of it.
    const legs = cand.roof === true && style.plate === true ? (style.legs ?? 0) : 0;
    // Where the renderer puts the label without a drop: 0.9 em above the anchor, a board on its legs above that.
    const usual = anchorY - style.size * 0.9 - stack - legs;
    // The label of a building with a spire stands above the needle as drawn, which from afar is longer than its tip.
    let at = anchorY;
    if (cand.spire) {
      // A lifted label (`foot`) keeps the needle of its roof: the drawn tip counts from there.
      const tipY = cand.foot ? cand.foot[1] : ay;
      const extra = spireExtra(view, ax, tipY - SIGN_LIFT - cand.spire.spire, az, cand.spire.spire, cand.spire.height, p);
      if (extra > 0) {
        project(view.viewProjection, ax, tipY + extra, az, p);
        if (p[3]! > 0) at = Math.min(at, (1 - (p[1]! * 0.5 + 0.5)) * view.height);
      }
    }
    // A label lifted over a taller building in front: a stem from it down to its roof, while that stands upright.
    let stem: number | undefined;
    if (cand.foot) {
      project(view.viewProjection, cand.foot[0], cand.foot[1], cand.foot[2], p);
      if (p[3]! > 0) {
        const dx = (p[0]! * 0.5 + 0.5) * view.width - ax0;
        const dy = (1 - (p[1]! * 0.5 + 0.5)) * view.height - anchorY;
        if (dy >= STEM_MIN_PX && Math.abs(dx) <= 2 + dy * 0.2) stem = dy;
      }
    }
    const padX = plate ? PLATE_PAD_X + 2 : 4;
    const padY = plate ? PLATE_PAD_Y + 1 : 0;
    const half = style.size * 0.7 + stack + padY;
    const above = at - style.size * 0.9 - stack - legs;
    // Below the anchor a label keeps the same clearance as above it; a plate is taller by its padding.
    const below = anchorY + style.size * 0.9 + stack + padY;
    const inside = (x: number, y: number) => x - width / 2 - padX >= 0 && x + width / 2 + padX <= view.width && y - half >= 0 && y + half <= view.height;
    // The room a label takes in the grid; under a board, its legs as well.
    const box = (x: number, y: number) => [x - width / 2 - padX, y - half, x + width / 2 + padX, y + half + legs] as const;
    // A label that would run over the edge of the view is left out rather than cut ("…of 66 types" at the left edge).
    if (ax0 - width / 2 - padX < 0 || ax0 + width / 2 + padX > view.width) continue;
    // Where the label may stand: above its anchor; then, off a spire it would cover, the name of a
    // region, city or district below its anchor, any label to the side; the name of a building below it last, since
    // there it would stand on its own building. Over the top edge (a sign of a country in the north on the map): below.
    const area = cand.kind <= LabelKind.District;
    const places: [number, number][] = [];
    if (inside(ax0, above)) places.push([ax0, above]);
    else if (inside(ax0, below)) places.push([ax0, below]);
    if (places.length === 0) continue;
    // A label lifted over a building in front (`foot`) may rise further, on a longer stem, past the name of an area.
    if (cand.foot && places[0]![1] === above) {
      for (let k = 1; k <= 3; k++) if (inside(ax0, above - k * (2 * half + 2))) places.push([ax0, above - k * (2 * half + 2)]);
    }
    // The name of the selection gives way to a name before it (a district beside the roof) rather than go: to either
    // side, with its edge over the anchor, then below it.
    if (cand.kind === LabelKind.Selected) {
      const [x, y] = places[0]!;
      const side = width / 2 + padX - 6;
      if (inside(x - side, y)) places.push([x - side, y]);
      if (inside(x + side, y)) places.push([x + side, y]);
      if (y !== below && inside(x, below)) places.push([x, below]);
    }
    if (spires.length > 0 && coversSpire(cand.node, ...box(places[0]![0], places[0]![1]))) {
      const [x, y] = places[0]!;
      if (area && y !== below && inside(x, below)) places.push([x, below]);
      // To the side, just clear of the needles the label covers, but never so far that it leaves its anchor.
      const span = coveredSpan(cand.node, ...box(x, y));
      if (span) {
        const reach = width / 2 + padX + 12;
        const left = span[0] - SPIRE_ROOM - 1 - width / 2 - padX;
        const right = span[1] + SPIRE_ROOM + 1 + width / 2 + padX;
        if (x - left <= reach && inside(left, y)) places.push([left, y]);
        if (right - x <= reach && inside(right, y)) places.push([right, y]);
      }
      if (!area && y !== below && inside(x, below)) places.push([x, below]);
    }
    // The first place that is free of other labels and of spires. Where none is free of spires, a clear rule: names of
    // regions, cities and districts, of the selection and of a lens stay at their first place (a name is never lost
    // for a spire); the signs of buildings and the names of landmarks give way to the spire.
    let chosen: [number, number] | null = null;
    for (const [x, y] of places) {
      const [l, t, r, b] = box(x, y);
      if (gridFree(l, t, r, b) && (spires.length === 0 || !coversSpire(cand.node, l, t, r, b))) {
        chosen = [x, y];
        break;
      }
    }
    if (!chosen) {
      if (cand.kind === LabelKind.Sign || cand.kind === LabelKind.Landmark) {
        if (spires.length > 0 && coversSpire(cand.node, ...box(places[0]![0], places[0]![1]))) continue;
      }
      // The first place free of other labels, the needles aside (only the first place for any other name, as before).
      const free = (cand.kind === LabelKind.Selected ? places : places.slice(0, 1)).find(([x, y]) => gridFree(...box(x, y)));
      if (!free) continue;
      chosen = free;
    }
    const [x, y] = chosen;
    const x0 = Math.max(0, Math.floor((x - width / 2 - padX) / CELL));
    const x1 = Math.min(cols - 1, Math.floor((x + width / 2 + padX) / CELL));
    const y0 = Math.max(0, Math.floor((y - half) / CELL));
    const y1 = Math.min(rows - 1, Math.floor((y + half + legs) / CELL));
    for (let gy = y0; gy <= y1; gy++) used.fill(1, gy * cols + x0, gy * cols + x1 + 1);
    perKind.set(cand.kind, (perKind.get(cand.kind) ?? 0) + 1);
    const label: PlacedLabel = { candidate: c, x, y, width, size: style.size };
    if (lines) label.lines = lines;
    if (plate) label.plate = true;
    if (legs > 0) label.legs = legs;
    if (tracking > 0) label.tracking = tracking * style.size;
    if (cand.occluded) label.occluded = true;
    if (y !== usual) label.drop = y - usual;
    if (x !== ax0) label.shift = x - ax0;
    if (stem !== undefined) label.stem = stem;
    placed.push(label);
    named.add(cand.node);
  }
  return placed;
}
