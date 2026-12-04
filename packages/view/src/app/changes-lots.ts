/**
 * The brownfields of the lens Changes: the lots that removed and moved types left since the previous analysis,
 * told apart from older brownfields. Pure logic without DOM or three.js, tested in Node.
 *
 * The package knows brownfields as rectangles and nothing else (`CityPackage.brownfields`); the changes know the lot a
 * type had in the previous city (`GoneType.lot`, `ChangedType.lot`). `changesOn` (`changes.ts`) pairs the two; here
 * the pairs become the frames the renderer draws (`CityRenderer.setLotMarks`), the squares of the mini map, the
 * answer to a click on such a lot and the card of a type that went.
 *
 * - **Only this analysis.** A brownfield no entry of the changes points at is older and stays plain gravel.
 * - **Form as well as colour.** A frame with a dashed frame inside it, in a colour no building of the lens
 *   has; the lot a type moved away from has the same form in the colour of "moved".
 * - **A type that went has no building.** A click on its lot shows a card next to the pointer, like the card of a
 *   road; the selection stays as it is. A click on the lot a type moved away from selects that type where it is now.
 */

import type { CityChanges, CityPackage, GoneType } from "@codecivitas/core";
import { brownfieldAt, type GroundLot } from "../render/lots.js";
import type { LotMark } from "../render/types.js";
import { localTime } from "../ui/changes-line.js";
import { CHANGE_COLORS, CHANGE_GONE_COLOR, changesOn } from "./changes.js";
import { messages } from "../i18n/i18n.js";
import { goneLine as goneTypeLine } from "../i18n/core/changes.js";

const m = messages("changes.lots", {
  lotFree: {
    en: { one: "{count} line. The lot is free: gravel, until something is built there.", other: "{count} lines. The lot is free: gravel, until something is built there." },
    de: { one: "{count} Zeile. Das Grundstück ist frei: Kies, bis dort etwas gebaut wird.", other: "{count} Zeilen. Das Grundstück ist frei: Kies, bis dort etwas gebaut wird." },
  },
  couldBe: { en: "It could be: {names}.", de: "Infrage kommen: {names}." },
  kindGone: { en: "{kind} · gone since the analysis of {time}", de: "{kind} · verschwunden seit der Analyse vom {time}" },
  kindRemoved: { en: "{kind} · removed since the analysis of {time}", de: "{kind} · entfernt seit der Analyse vom {time}" },
  hoverGone: { en: "{name} stood here: gone · click for more", de: "Hier stand {name}: verschwunden · klicken für mehr" },
  hoverRemoved: { en: "{name} stood here: removed · click for more", de: "Hier stand {name}: entfernt · klicken für mehr" },
  hoverLeft: { en: "{name} stood here: moved · click to go to it", de: "Hier stand {name}: verschoben · klicken, um hinzugehen" },
});

/** A brownfield this analysis left. */
export interface ChangeLot extends GroundLot {
  /** `gone`: a type that was removed, or went without a sure successor. `left`: a type that moved away. */
  kind: "gone" | "left";
  /** The type that went. */
  gone?: GoneType;
  /** Node index of the type that moved away, where it stands now. */
  node?: number;
}

const cache = new WeakMap<CityChanges, WeakMap<CityPackage, ChangeLot[]>>();
const EMPTY: ChangeLot[] = [];

/**
 * The brownfields of this analysis in a city, those of gone types first. One per brownfield: two types that left the
 * same lot share it, and the first one names it.
 */
export function changeLots(city: CityPackage | null, changes: CityChanges | null): ChangeLot[] {
  const on = changesOn(city, changes);
  if (!city || !changes || !on) return EMPTY;
  let perCity = cache.get(changes);
  if (!perCity) cache.set(changes, (perCity = new WeakMap()));
  const known = perCity.get(city);
  if (known) return known;
  const out: ChangeLot[] = [];
  const taken = new Set<string>();
  const add = (at: { x: number; z: number } | null | undefined, rest: Pick<ChangeLot, "kind" | "gone" | "node">) => {
    const lot = at ? brownfieldAt(city, at.x, at.z) : null;
    if (!lot) return;
    const key = `${lot.x}|${lot.z}`;
    if (taken.has(key)) return;
    taken.add(key);
    out.push({ ...lot, ...rest });
  };
  for (const g of on.gone) add(g.ground, { kind: "gone", gone: g.entry });
  for (const [node, at] of on.oldLots) add(at, { kind: "left", node });
  perCity.set(city, out);
  return out;
}

/** The frames for the renderer: one per lot, in the colour of what happened there. */
export function changeLotMarks(lots: readonly ChangeLot[]): LotMark[] {
  return lots.map((l) => ({ x: l.x, z: l.z, w: l.w, d: l.d, color: l.kind === "gone" ? CHANGE_GONE_COLOR : CHANGE_COLORS.moved }));
}

/** The brownfield of this analysis that contains a ground point, or null. */
export function changeLotAt(lots: readonly ChangeLot[], x: number, z: number): ChangeLot | null {
  for (const l of lots) if (x >= l.x && z >= l.z && x <= l.x + l.w && z <= l.z + l.d) return l;
  return null;
}

/** A point of the mini map: the middle of a brownfield of this analysis, with its colour. */
export interface ChangeLotPoint {
  x: number;
  z: number;
  /** Side of the lot in metres (the longer one). */
  size: number;
  color: string;
}

export function changeLotPoints(lots: readonly ChangeLot[]): ChangeLotPoint[] {
  return lots.map((l) => ({ x: l.x + l.w / 2, z: l.z + l.d / 2, size: Math.max(l.w, l.d), color: l.kind === "gone" ? CHANGE_GONE_COLOR : CHANGE_COLORS.moved }));
}

/** The card of a type that went: its name, what it was, the sentence of the comparison and where it stood. */
export interface GoneCard {
  title: string;
  kind: string;
  lines: string[];
}

/**
 * What a click on the brownfield of a gone type says. `nameOf` gives the name of a type of the model now shown, for
 * the candidates of an ambiguous one; an ID it does not know is left out.
 */
export function goneCard(g: GoneType, since: string, nameOf: (id: string) => string | null = () => null): GoneCard {
  const lines = [goneTypeLine(g), m("lotFree", { count: g.lines })];
  const names = (g.candidates ?? []).map(nameOf).filter((n): n is string => n !== null);
  if (names.length > 0) lines.push(m("couldBe", { names: names.join(", ") }));
  // The kind of the type ("class") is a word of the model: it stays as the model says it.
  return { title: g.qualifiedName, kind: m(g.candidates && g.candidates.length > 0 ? "kindGone" : "kindRemoved", { kind: g.kind, time: localTime(since) }), lines };
}

/** What the pointer says over a brownfield of this analysis; null over a lot that names no type. */
export function changeLotHover(lot: ChangeLot, labelOf: (node: number) => string): string | null {
  if (lot.kind === "gone" && lot.gone) return m(lot.gone.candidates && lot.gone.candidates.length > 0 ? "hoverGone" : "hoverRemoved", { name: lot.gone.qualifiedName });
  if (lot.kind === "left" && lot.node !== undefined) return m("hoverLeft", { name: labelOf(lot.node) });
  return null;
}
