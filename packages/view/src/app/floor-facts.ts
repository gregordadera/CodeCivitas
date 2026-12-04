/**
 * The floors of an opened building from the lens data: what each member shows in the lenses
 * Security (its entrance and access) and Health (its diagnostics, its place on the refactor list), and, wherever the
 * floors would show their visibility, the kind of each method by its name when the user turns that on (a setting of the
 * window). Pure logic without DOM or three.js.
 *
 * Decisions:
 *
 * - **Kinds of methods are a hint.** They come from names and return types (`returnsSemantic`, source inferred), never
 *   from the body: the legend says "from names". A method no rule matched is "no kind" (hatched grey), which says
 *   nothing about what it does; fields, properties and the like have no kind and stay idle.
 * - **Reading, writing, other**: query and predicate read, command writes; the other kinds (factory, mapper,
 *   validator, builder, initializer, handler) count as other, as in core `lens-method-kind.ts`.
 * - **A diagnostic is on the member whose lines hold it**, in the file of the floor; errors before warnings.
 */

import { methodKindClass, type CodeFacts, type MethodKindClass, type TypeDetails } from "@codecivitas/core";
import type { Floor } from "../ui/code.js";
import type { LegendItem } from "../ui/panels.js";
import { messages } from "../i18n/i18n.js";
import type { FloorClass } from "./floors.js";
import { ACCESS_COLORS, accessWord } from "./security-lens.js";
import { HEALTH_COLORS, RANK_COLORS, rankBand } from "./health-lens.js";
import { coverageFloor, coverageFloorLegend } from "./coverage-lens.js";
import { effectsFloor, effectsFloorLegend } from "./effects-lens.js";
import { findingsFloor, findingsFloorLegend } from "./findings-lens.js";

const m = messages("floors.facts", {
  reading: { en: "reads (query, predicate)", de: "liest (Abfrage, Prädikat)" },
  writing: { en: "writes (command)", de: "schreibt (Befehl)" },
  other: { en: "other kind (factory, mapper, handler, …)", de: "andere Art (Fabrik, Mapper, Handler, …)" },
  unlabelled: { en: "method without a kind", de: "Methode ohne Art" },
  notMethod: { en: "no method", de: "keine Methode" },
  byNames: { en: "kinds from names, not read from the body", de: "Arten aus Namen geschlossen, nicht aus dem Rumpf gelesen" },
  noEntrance: { en: "no entrance", de: "kein Eingang" },
  error: { en: "floor with an error", de: "Etage mit Fehler" },
  warning: { en: "floor with a warning", de: "Etage mit Warnung" },
  noDiag: { en: "no diagnostic listed", de: "keine Diagnose aufgeführt" },
  ranked: { en: "on the refactor list", de: "auf der Sanierungsliste" },
  notRanked: { en: "not on the list", de: "nicht auf der Liste" },
  noEffect: { en: "without it", de: "ohne" },
  noFinding: { en: "no finding", de: "kein Mangel" },
  toggle: { en: "Floors by kind of method", de: "Etagen nach Methodenart" },
  toggleTitle: {
    en: "Colour the floors of the opened building by what their methods do by name: read, write or other. A hint from names, not from the code.",
    de: "Die Etagen des geöffneten Gebäudes danach färben, was ihre Methoden dem Namen nach tun: lesen, schreiben oder anderes. Ein Hinweis aus Namen, nicht aus dem Code.",
  },
});

export const KIND_COLORS: Record<MethodKindClass | "unlabelled", string> = {
  reading: "#56b4e9",
  writing: "#d55e00",
  other: "#cc79a7",
  unlabelled: "#7d858f",
};
/** A floor that says nothing in these views: a quiet grey that reads by day and at dusk. */
export const FACT_FLOOR_IDLE = "#5b6370";

/** `effects` and `findings` (AICB 0.5.530.215). */
export type FactFloorMode = "kinds" | "security" | "compiler" | "refactor" | "coverage" | "effects" | "findings";

const KIND_RANK: Record<MethodKindClass | "unlabelled", number> = { writing: 4, reading: 3, other: 2, unlabelled: 1 };

/** The class of a member by its kind; null for anything but a method. */
export function kindClassOf(floor: Floor): MethodKindClass | "unlabelled" | null {
  if (floor.kind !== "method") return null;
  const kind = floor.facts?.returnsSemantic;
  return kind === undefined ? "unlabelled" : methodKindClass(kind);
}

/** The model of the opened building says the kinds of its methods at all (one carries one). */
export function hasKinds(details: TypeDetails | null | undefined): boolean {
  return !!details?.members.some((x) => x.returnsSemantic !== undefined);
}

/** What each floor shows in a mode; null when the mode has nothing for this building. */
export function factFloorClass(mode: FactFloorMode, details: TypeDetails, facts: CodeFacts | null, effectFilter = "all"): ((floor: Floor) => FloorClass | null) | null {
  // The effects of each member for the filter of the lens Effects, and its findings.
  if (mode === "effects") return details.members.some((x) => x.effects !== undefined || x.effectsNotAnalysed) ? (f) => effectsFloor(f, effectFilter) : null;
  if (mode === "findings") return details.members.some((x) => x.findings !== undefined) ? (f) => findingsFloor(f) : null;
  if (mode === "kinds") {
    return (f) => {
      const c = kindClassOf(f);
      return c === null ? null : { color: KIND_COLORS[c], rank: KIND_RANK[c], ...(c === "unlabelled" ? { hatched: true } : {}) };
    };
  }
  if (mode === "security") {
    return (f) => {
      const e = f.facts?.entrance;
      if (!e) return null;
      return { color: ACCESS_COLORS[e.access], rank: e.access === "anonymous" ? 3 : e.access === "unknown" ? 2 : 1, ...(e.access === "unknown" ? { hatched: true } : {}) };
    };
  }
  // Measured coverage per floor: the band of its lines; a floor without a measured line stays idle.
  if (mode === "coverage") return details.members.some((x) => x.coverage !== undefined) ? (f) => coverageFloor(f.facts?.coverage) : null;
  if (mode === "refactor") {
    const r = facts?.refactor;
    if (!r) return null;
    const rankOf = new Map(r.entries.filter((e) => e.type === details.id).map((e) => [e.member, e.rank] as const));
    return (f) => {
      const rank = rankOf.get(f.id);
      return rank === undefined ? null : { color: RANK_COLORS[rankBand(rank)]!, rank: 100 - rankBand(rank) };
    };
  }
  const d = facts?.diagnostics;
  const items = d?.itemsByType[details.id];
  if (!items || items.length === 0) return null;
  return (f) => {
    const path = f.file === null ? undefined : details.files[f.file]?.path;
    let level = 0;
    for (const item of items) {
      // A live item names its member: the lines of the floors are those of the analysis.
      if (item.memberId !== undefined) {
        if (item.memberId !== f.id) continue;
      } else {
        if (path !== undefined && item.path !== path) continue;
        if (item.line < f.start || item.line > f.end) continue;
      }
      level = Math.max(level, item.severity === "error" ? 2 : item.severity === "warning" ? 1 : 0);
    }
    return level === 0 ? null : { color: level === 2 ? HEALTH_COLORS.error : HEALTH_COLORS.warning, rank: level };
  };
}

/** What the colours of the floors mean in a mode: the classes that occur, then the idle floor. */
export function factFloorLegend(mode: FactFloorMode, floors: readonly Floor[], classOf: ((floor: Floor) => FloorClass | null) | null, effectFilter = "all"): LegendItem[] {
  if (mode === "effects") return [...effectsFloorLegend(floors, effectFilter), { swatch: "box", color: FACT_FLOOR_IDLE, text: m("noEffect") }];
  if (mode === "findings") return [...findingsFloorLegend(floors), { swatch: "box", color: FACT_FLOOR_IDLE, text: m("noFinding") }];
  if (mode === "kinds") {
    const seen = new Set(floors.map(kindClassOf).filter((c): c is MethodKindClass | "unlabelled" => c !== null));
    const items: LegendItem[] = (["reading", "writing", "other", "unlabelled"] as const)
      .filter((c) => seen.has(c))
      .map((c) => ({ swatch: c === "unlabelled" ? ("hatch" as const) : ("box" as const), color: KIND_COLORS[c], text: m(c) }));
    if (floors.some((f) => kindClassOf(f) === null)) items.push({ swatch: "box", color: FACT_FLOOR_IDLE, text: m("notMethod") });
    items.push({ swatch: "none", text: m("byNames") });
    return items;
  }
  if (mode === "security") {
    const seen = new Set(floors.map((f) => f.facts?.entrance?.access).filter((a): a is "required" | "anonymous" | "unknown" => a !== undefined));
    const items: LegendItem[] = (["anonymous", "unknown", "required"] as const)
      .filter((a) => seen.has(a))
      .map((a) => ({ swatch: a === "unknown" ? ("hatch" as const) : ("box" as const), color: ACCESS_COLORS[a], text: accessWord(a) }));
    items.push({ swatch: "box", color: FACT_FLOOR_IDLE, text: m("noEntrance") });
    return items;
  }
  const shown = classOf ? floors.map(classOf) : [];
  if (mode === "coverage") return coverageFloorLegend(shown);
  if (mode === "refactor") {
    const items: LegendItem[] = shown.some((c) => c) ? [{ swatch: "box", color: RANK_COLORS[0], text: m("ranked") }] : [];
    items.push({ swatch: "box", color: FACT_FLOOR_IDLE, text: m("notRanked") });
    return items;
  }
  const items: LegendItem[] = [];
  if (shown.some((c) => c?.rank === 2)) items.push({ swatch: "box", color: HEALTH_COLORS.error, text: m("error") });
  if (shown.some((c) => c?.rank === 1)) items.push({ swatch: "box", color: HEALTH_COLORS.warning, text: m("warning") });
  items.push({ swatch: "box", color: FACT_FLOOR_IDLE, text: m("noDiag") });
  return items;
}

export const kindsToggleText = (): { label: string; title: string } => ({ label: m("toggle"), title: m("toggleTitle") });
