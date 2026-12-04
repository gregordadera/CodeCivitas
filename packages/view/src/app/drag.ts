/**
 * Dragging a building in the build mode. Pure logic without DOM or three.js: when a press becomes a
 * drag, what letting go at a place would do, and what is then asked of the server. `build-drag.ts` connects it to
 * the pointer and the renderer.
 *
 * - A press that moves less than `DRAG_THRESHOLD_PX` is a click, as before.
 * - The place under the pointer comes from the renderer (`pickLot`): a building, a brownfield, or a ground point
 *   with its district. Free building land is not in the city package; the server lists the free squares of the
 *   building's footprint (`lots.free`), and the pointer snaps to them here.
 * - What letting go does (`DragOutcome`): `ok` moves to a free lot (`lots.move`), `swap` trades lots with a building
 *   of the same footprint in the same district (`lots.swap`), `other-district` is no move but the offer of a
 *   proposal for the agent, `blocked` and `home` change nothing.
 * - Nothing is decided here that the server does not check again. A building the zoning puts at the square or the
 *   edge may move or swap: the server sets it to "as laid out" in the same step, and undo puts it back.
 */

import type { FreeLotsInfo } from "@codecivitas/core";
import type { DragPreviewState, LotHit } from "../render/types.js";
import { freeLotLabel } from "./build-mode.js";
import { messages } from "../i18n/i18n.js";

const m = messages("drag", {
  notHere: { en: "Not here", de: "Nicht hier" },
  outsideLand: { en: "that is outside the land", de: "das liegt außerhalb des Landes" },
  ownLot: { en: "Its own lot: nothing changes", de: "Sein eigenes Grundstück: nichts ändert sich" },
  noDistrictOf: { en: "{name} stands in no district", de: "{name} steht in keinem Viertel" },
  otherDistrict: { en: "Another district: a proposal for the agent, not a move", de: "Anderes Viertel: ein Vorhaben für den Agenten, kein Umzug" },
  swapWith: { en: "Swap with {name}", de: "Tauschen mit {name}" },
  otherSize: { en: "Not here: {name} has another size", de: "Nicht hier: {name} hat eine andere Größe" },
  otherSizeWhy: { en: "{name} has another size, and only buildings of the same size swap their lots", de: "{name} hat eine andere Größe, und nur gleich große Gebäude tauschen ihre Grundstücke" },
  noDistrict: { en: "Not here: no district", de: "Nicht hier: kein Viertel" },
  noDistrictWhy: { en: "a building stands in a district", de: "ein Gebäude steht in einem Viertel" },
  looking: { en: "One moment: looking for free lots", de: "Einen Moment: suche freie Grundstücke" },
  lookingWhy: { en: "the free lots were not known yet; try again", de: "die freien Grundstücke waren noch nicht bekannt; versuch es noch einmal" },
  moveHereBrownfield: { en: "Move here (brownfield)", de: "Hierher verschieben (Brache)" },
  moveHere: { en: "Move here", de: "Hierher verschieben" },
  noLotOfSize: { en: "No free lot of this size in the district", de: "Kein freies Grundstück dieser Größe im Viertel" },
  noLotOfSizeWhy: { en: "its district has no free lot of this size", de: "sein Viertel hat kein freies Grundstück dieser Größe" },
  noLotHere: { en: "No free lot here", de: "Hier ist kein freies Grundstück" },
  noLotHereWhy: { en: "there is no free lot there; the frames show where it fits", de: "dort ist kein freies Grundstück; die Rahmen zeigen, wo es passt" },
  moved: { en: "{name} moved {where}", de: "{name} verschoben, {where}" },
  swapped: { en: "{a} and {b} swapped lots", de: "{a} und {b} haben die Grundstücke getauscht" },
  keepsLot: { en: "{name} keeps its lot: {why}.", de: "{name} behält sein Grundstück: {why}." },
});

/** A press may move this many pixels and still be a click (the same measure the window uses for a click). */
export const DRAG_THRESHOLD_PX = 4;

export interface Lot {
  x: number;
  z: number;
  w: number;
  d: number;
}

export type FreeLot = Lot & { brownfield: boolean };

/** The building being dragged. */
export interface DragSubject {
  /** Node index in the city package. */
  node: number;
  id: string;
  /** Its short name, for what the window says. */
  name: string;
  /** Node index of the district it stands in. */
  district: number;
  lot: Lot;
}

/** What letting go would do. `home`: the pointer is back on the building itself. */
export type DragOutcome = "home" | "ok" | "swap" | "blocked" | "other-district";

export interface DragDecision {
  outcome: DragOutcome;
  /** How the renderer shows it (`dragPreview`); `home` is `ok` on the building's own lot. */
  state: DragPreviewState;
  /** Corner of the lot the preview stands on, in world metres; null when the pointer is off the land. */
  target: { x: number; z: number } | null;
  /** The building under the pointer (swap, other size, other district), else null. */
  other: number | null;
  /** The district the pointer is in; -1 on ground of no district. */
  district: number;
  /** `ok`: the free lot the building would take. */
  lot: FreeLot | null;
  /** A few words next to the pointer: what letting go does here. */
  hint: string;
  /** `blocked`: why nothing happens, as the rest of the sentence "X keeps its lot: …". */
  why: string;
}

const SAME = 0.01;
/** Ground positions of a preview that follows the pointer are rounded to this many metres. */
const FOLLOW_STEP = 0.5;

/** How far outside a free lot the pointer still snaps to it, in metres: wider for large buildings. */
export function snapMargin(size: number): number {
  return Math.max(1, Math.min(2.5, size * 0.2));
}

/**
 * The free lot the pointer snaps to: one that contains the ground point or lies within the margin around it; of
 * several the one whose middle is nearest. Null when none is near.
 */
export function snapLot(point: { x: number; z: number }, lots: readonly FreeLot[], margin: number): FreeLot | null {
  let best: FreeLot | null = null;
  let bestDistance = Infinity;
  for (const lot of lots) {
    if (point.x < lot.x - margin || point.z < lot.z - margin || point.x > lot.x + lot.w + margin || point.z > lot.z + lot.d + margin) continue;
    const distance = (lot.x + lot.w / 2 - point.x) ** 2 + (lot.z + lot.d / 2 - point.z) ** 2;
    if (distance < bestDistance) {
      best = lot;
      bestDistance = distance;
    }
  }
  return best;
}

const follow = (v: number) => Math.round(v / FOLLOW_STEP) * FOLLOW_STEP;
/** The corner of the building's footprint when its middle is at a point. */
const around = (subject: DragSubject, x: number, z: number) => ({ x: follow(x - subject.lot.w / 2), z: follow(z - subject.lot.d / 2) });

/**
 * What letting go would do with the pointer at `hit`. `free` is the answer of the server to `lots.free` for the
 * building, or null while it is on its way; `nameOf` names a building for the hint.
 */
export function decideDrag(subject: DragSubject, hit: LotHit | null, free: FreeLotsInfo | null, nameOf: (node: number) => string): DragDecision {
  const blocked = (target: { x: number; z: number } | null, hint: string, why: string, other: number | null = null, district = hit?.district ?? -1): DragDecision => ({
    outcome: "blocked",
    state: "blocked",
    target,
    other,
    district,
    lot: null,
    hint,
    why,
  });
  if (!hit) return blocked(null, m("notHere"), m("outsideLand"));
  const own = subject.lot;

  if (hit.occupant !== null) {
    const other = hit.occupant;
    if (other === subject.node) {
      return { outcome: "home", state: "ok", target: { x: own.x, z: own.z }, other: null, district: subject.district, lot: null, hint: m("ownLot"), why: "" };
    }
    // Centred on the building under the pointer: a ghost or an outline of another size stands in its middle.
    const centred = around(subject, hit.x + hit.w / 2, hit.z + hit.d / 2);
    if (hit.district !== subject.district) {
      if (hit.district < 0) return blocked(centred, m("notHere"), m("noDistrictOf", { name: nameOf(other) }), other);
      return { outcome: "other-district", state: "other-district", target: centred, other, district: hit.district, lot: null, hint: m("otherDistrict"), why: "" };
    }
    if (Math.abs(hit.w - own.w) < SAME && Math.abs(hit.d - own.d) < SAME) {
      return { outcome: "swap", state: "swap", target: { x: hit.x, z: hit.z }, other, district: hit.district, lot: null, hint: m("swapWith", { name: nameOf(other) }), why: "" };
    }
    // The lot of the building in the way is the target: the preview marks that building, not a ghost inside it.
    return blocked({ x: hit.x, z: hit.z }, m("otherSize", { name: nameOf(other) }), m("otherSizeWhy", { name: nameOf(other) }), other);
  }

  const at = around(subject, hit.at.x, hit.at.z);
  if (hit.district !== subject.district) {
    if (hit.district < 0) return blocked(at, m("noDistrict"), m("noDistrictWhy"));
    return { outcome: "other-district", state: "other-district", target: at, other: null, district: hit.district, lot: null, hint: m("otherDistrict"), why: "" };
  }
  if (!free) return blocked(at, m("looking"), m("lookingWhy"));
  const lot = snapLot(hit.at, free.lots, snapMargin(Math.max(own.w, own.d)));
  if (lot) {
    return { outcome: "ok", state: "ok", target: { x: lot.x, z: lot.z }, other: null, district: hit.district, lot, hint: lot.brownfield ? m("moveHereBrownfield") : m("moveHere"), why: "" };
  }
  if (free.lots.length === 0) return blocked(at, m("noLotOfSize"), m("noLotOfSizeWhy"));
  return blocked(at, m("noLotHere"), m("noLotHereWhy"));
}

/** What the window does when the building is let go. */
export type DropAction =
  /** `lots.move` to the corner of a free lot. */
  | { kind: "move"; id: string; x: number; z: number; label: string }
  /** `lots.swap` of the dragged building with the node `other`. */
  | { kind: "swap"; id: string; other: number; label: string }
  /** Across a district border: offer a proposal that moves the class there. `other` is the building it was let go on, if
 * any. */
  | { kind: "offer"; node: number; other: number | null; district: number }
  /** Nothing changes; `say` tells why, null where there is nothing to tell. */
  | { kind: "none"; say: string | null };

/** The action of a decision: what is asked of the server, offered or said. */
export function dropAction(subject: DragSubject, decision: DragDecision | null, nameOf: (node: number) => string): DropAction {
  if (!decision || decision.outcome === "home") return { kind: "none", say: null };
  switch (decision.outcome) {
    case "ok":
      return { kind: "move", id: subject.id, x: decision.lot!.x, z: decision.lot!.z, label: m("moved", { name: subject.name, where: freeLotLabel(subject.lot, decision.lot!) }) };
    case "swap":
      return { kind: "swap", id: subject.id, other: decision.other!, label: m("swapped", { a: subject.name, b: nameOf(decision.other!) }) };
    case "other-district":
      return { kind: "offer", node: subject.node, other: decision.other, district: decision.district };
    case "blocked":
      return { kind: "none", say: m("keepsLot", { name: subject.name, why: decision.why }) };
  }
}

/**
 * One drag from press to release: `idle` → `armed` (pressed on a building) → `dragging` (moved past the threshold)
 * → `idle`. One pointer at a time.
 */
export class DragSession {
  private state: "idle" | "armed" | "dragging" = "idle";
  private from = { x: 0, y: 0 };
  private pointerId = -1;
  private who: DragSubject | null = null;
  private last: DragDecision | null = null;

  get phase(): "idle" | "armed" | "dragging" {
    return this.state;
  }
  get dragging(): boolean {
    return this.state === "dragging";
  }
  get pointer(): number {
    return this.pointerId;
  }
  /** The building pressed or dragged; null while idle. */
  get subject(): DragSubject | null {
    return this.who;
  }
  /** What letting go would do, as last decided; null before the first `aim`. */
  get decision(): DragDecision | null {
    return this.last;
  }

  /** A press on a building. False if another press is still held. */
  press(subject: DragSubject, x: number, y: number, pointerId: number): boolean {
    if (this.state !== "idle") return false;
    this.state = "armed";
    this.who = subject;
    this.from = { x, y };
    this.pointerId = pointerId;
    this.last = null;
    return true;
  }

  /** The pointer moved. `started`: this move turned the press into a drag. */
  move(x: number, y: number): "idle" | "armed" | "started" | "dragging" {
    if (this.state !== "armed") return this.state;
    if (Math.hypot(x - this.from.x, y - this.from.y) <= DRAG_THRESHOLD_PX) return "armed";
    this.state = "dragging";
    return "started";
  }

  /** The place under the pointer while dragging; returns what letting go there would do. */
  aim(hit: LotHit | null, free: FreeLotsInfo | null, nameOf: (node: number) => string): DragDecision | null {
    if (this.state !== "dragging" || !this.who) return null;
    this.last = decideDrag(this.who, hit, free, nameOf);
    return this.last;
  }

  /** The button was released. A press that never became a drag is a click: null. */
  drop(nameOf: (node: number) => string): DropAction | null {
    const { state, who, last } = this;
    this.cancel();
    if (state !== "dragging" || !who) return null;
    return dropAction(who, last, nameOf);
  }

  /** Esc, a lost pointer, a new city: nothing happens. Returns true if a drag was under way. */
  cancel(): boolean {
    const was = this.state === "dragging";
    this.state = "idle";
    this.who = null;
    this.last = null;
    this.pointerId = -1;
    return was;
  }
}
