/**
 * The floors of an opened building in the lens Changes: which members are new, which changed (lines or access),
 * which stayed, in the colours of the lens; the gone ones cannot be floors, so the legend and the card name them.
 * The data is `ChangedType.memberChanges` of core, by the members' signatures relative to their type (or their
 * hashes, against the print of the chronicle). Pure logic without DOM and without three.js.
 *
 * Decisions:
 *
 * - **Unchanged floors stay dark** (the idle colour of the floors), so the few that changed stand out as the changed
 *   buildings do in the dusk of the lens.
 * - **A merged slab** (several thin members) takes the strongest state of its members: new before changed before
 *   unknown before unchanged. A slab must not hide a new member.
 * - **Not compared** (the previous analysis had no members): the floors of a type that changed in itself are plain
 *   and the legend says the members were not compared; nothing is guessed.
 * - **A weak match** (the type was probably renamed or moved) hatches the new and changed floors: the comparison of
 *   its members rests on that estimate.
 */

import { memberChangeOf, type ChangedType, type CityChanges } from "@codecivitas/core";
import type { Floor } from "../ui/code.js";
import type { LegendItem } from "../ui/panels.js";
import { CHANGE_COLORS } from "./changes.js";
import type { FloorSlab } from "./floors.js";
import { messages } from "../i18n/i18n.js";

const m = messages("floor-changes", {
  newType: { en: "new type", de: "neuer Typ" },
  newMember: { en: "new member", de: "neuer Member" },
  newAmong: { en: "a new member among them", de: "ein neuer Member darunter" },
  probablyNewMember: { en: "probably new member", de: "wahrscheinlich neuer Member" },
  probablyNewAmong: { en: "probably a new member among them", de: "wahrscheinlich ein neuer Member darunter" },
  changed: { en: "changed (lines or access)", de: "geändert (Zeilen oder Zugriff)" },
  changedAmong: { en: "a member among them changed (lines or access)", de: "ein Member darunter geändert (Zeilen oder Zugriff)" },
  probablyChanged: { en: "probably changed (lines or access)", de: "wahrscheinlich geändert (Zeilen oder Zugriff)" },
  probablyChangedAmong: { en: "probably a member among them changed (lines or access)", de: "wahrscheinlich ein Member darunter geändert (Zeilen oder Zugriff)" },
  notCompared: { en: "members not compared", de: "Member nicht verglichen" },
  unchanged: { en: "unchanged", de: "unverändert" },
  legendNewType: { en: "floors: a new type", de: "Etagen: ein neuer Typ" },
  legendNewMember: { en: "floor: new member", de: "Etage: neuer Member" },
  legendChanged: { en: "floor: changed (lines or access)", de: "Etage: geändert (Zeilen oder Zugriff)" },
  legendNotCompared: { en: "floors: members not compared (the previous analysis had none)", de: "Etagen: Member nicht verglichen (die vorige Analyse hatte keine)" },
  legendNoChange: { en: "floors: no member changed", de: "Etagen: kein Member geändert" },
  moreNotListed: {
    en: { one: "{count} more changed member not listed", other: "{count} more changed members not listed" },
    de: { one: "{count} weiterer geänderter Member nicht aufgeführt", other: "{count} weitere geänderte Member nicht aufgeführt" },
  },
  removedNoFloor: {
    en: { one: "{count} member removed (no floor any more)", other: "{count} members removed (no floor any more)" },
    de: "{count} Member entfernt (keine Etage mehr)",
  },
  removedNames: { en: { one: "{count} member removed: {names}", other: "{count} members removed: {names}" }, de: "{count} Member entfernt: {names}" },
});

export type FloorChange = "added" | "changed" | "same" | "unknown";

/** Colours of the floors in the lens Changes: those of the lens for new and changed, dark for the rest. */
export const FLOOR_CHANGE_COLORS: Record<FloorChange, string> = {
  added: CHANGE_COLORS.added,
  changed: CHANGE_COLORS.changed,
  same: "#2c3746",
  unknown: "#56667b",
};

const RANK: Record<FloorChange, number> = { added: 3, changed: 2, unknown: 1, same: 0 };

/** What the floors of one opened building show in the lens Changes. */
export interface FloorChanges {
  /** The state of a member (a floor) of the building. */
  of(floor: Pick<Floor, "id" | "name">): FloorChange;
  /** The type is new: every floor is new. */
  added: boolean;
  /** The match of the type rests on weak evidence. */
  weak: boolean;
  /** Members of the previous analysis that are gone: their signatures, or only their number (`hashed`). */
  removed: string[];
  removedCount: number;
  /** The gone members are known only by hash (since the last visit). */
  hashed: boolean;
  /** Members left out of the lists (very many changed). */
  more: number;
  /** The members were not compared and the type changed in itself. */
  unknown: boolean;
}

/** The floors of the type `typeId` in the changes shown; `e` its entry (undefined: it did not change). */
export function floorChanges(changes: CityChanges, e: ChangedType | undefined, typeId: string): FloorChanges {
  const members = changes.members === true;
  const state = memberChangeOf(e, members, typeId);
  const mc = e?.memberChanges;
  const removed = mc && !mc.hashed ? (mc.removed ?? []) : [];
  return {
    of: (f) => state(f.id, f.name),
    added: e?.kind === "added",
    weak: e?.weak === true,
    removed,
    removedCount: mc?.removed?.length ?? e?.members?.[1] ?? 0,
    hashed: mc?.hashed === true,
    more: mc?.more ?? 0,
    unknown: state("", "") === "unknown",
  };
}

/** The state of a slab: the strongest of its members. */
export function slabChange(slab: FloorSlab, changes: FloorChanges): FloorChange {
  let best: FloorChange = "same";
  for (const m of slab.members) {
    const s = changes.of(m);
    if (RANK[s] > RANK[best]) best = s;
  }
  return best;
}

/** What the pointer says about a slab in the lens Changes. */
export function slabChangeWords(slab: FloorSlab, changes: FloorChanges): string {
  const s = slabChange(slab, changes);
  const several = slab.members.length > 1;
  const probably = changes.weak && (s === "added" || s === "changed");
  switch (s) {
    case "added":
      return changes.added ? m("newType") : m(probably ? (several ? "probablyNewAmong" : "probablyNewMember") : several ? "newAmong" : "newMember");
    case "changed":
      return m(probably ? (several ? "probablyChangedAmong" : "probablyChanged") : several ? "changedAmong" : "changed");
    case "unknown":
      return m("notCompared");
    default:
      return m("unchanged");
  }
}

/** The legend lines for the floors of the opened building: the states it shows, and the members that went. */
export function floorChangesLegend(slabs: readonly FloorSlab[], changes: FloorChanges): LegendItem[] {
  const shown = new Set(slabs.map((s) => slabChange(s, changes)));
  const items: LegendItem[] = [];
  const swatch = changes.weak ? "hatch" : "box";
  if (shown.has("added")) items.push({ swatch, color: FLOOR_CHANGE_COLORS.added, text: changes.added ? m("legendNewType") : m("legendNewMember") });
  if (shown.has("changed")) items.push({ swatch, color: FLOOR_CHANGE_COLORS.changed, text: m("legendChanged") });
  if (shown.has("unknown")) items.push({ swatch: "box", color: FLOOR_CHANGE_COLORS.unknown, text: m("legendNotCompared") });
  if (shown.has("same")) items.push({ swatch: "box", color: FLOOR_CHANGE_COLORS.same, text: shown.size === 1 ? m("legendNoChange") : m("unchanged") });
  const gone = removedText(changes);
  if (gone) items.push({ swatch: "none", text: gone });
  if (changes.more > 0) items.push({ swatch: "none", text: m("moreNotListed", { count: changes.more }) });
  return items;
}

/** "2 members removed: Cancel(int), Export(Stream)"; "" when none went. */
export function removedText(changes: FloorChanges, max = 3): string {
  const n = changes.removedCount;
  if (n === 0) return "";
  if (changes.removed.length === 0) return m("removedNoFloor", { count: n });
  const names = changes.removed.slice(0, max).join(", ");
  return m("removedNames", { count: n, names: `${names}${n > max ? ", …" : ""}` });
}
