/**
 * The type cycles as the analysis states them, as a layer of the lens
 * Architecture: "where does it go round in circles?". Pure logic without DOM or three.js.
 *
 * The lens Architecture finds its own cycles (nested types merged into their outermost type, tests and generated code
 * apart, with the weakest relation to cut). The analysis' cycles (`analyses.cycles`, or the same sets computed from the
 * relations: `source: "computed"`) take every type on its own, tests included. Both are true; they answer slightly
 * different questions. This layer adds the analysis' view without changing the lens:
 *
 * - the card of a building in such a cycle names it with its closed path ("A → B → C → A"), and says when the cycle is
 *   only a type with its nested types (mostly harmless, 151 of 172 on a large solution);
 * - a selected building draws its cycle's closed path as a ring of arrows, nested ones dimmer;
 * - the legend line and the key count them; the list has them as a section, largest first, a click selects them.
 */

import { NodeKind, shortNameOfId, type CityPackage, type CodeFacts, type CodeFactsCycles } from "@codecivitas/core";
import type { RenderArc } from "../render/types.js";
import type { LegendItem, ListRow } from "../ui/panels.js";
import { labelOf } from "../ui/places.js";
import { formatNumber } from "../ui/number.js";
import { messages } from "../i18n/i18n.js";
import { moreTextDe, NOM_M } from "../i18n/core/more-de.js";
import { ARCHITECTURE_COLORS, arcBetween } from "./architecture.js";

const m = messages("lens.cycles", {
  legend: {
    en: { one: "{count} type cycle of the analysis ({nested} a type with its nested types)", other: "{count} type cycles of the analysis ({nested} a type with its nested types)" },
    de: { one: "{count} Typzyklus der Analyse ({nested} ein Typ mit seinen geschachtelten)", other: "{count} Typzyklen der Analyse ({nested} ein Typ mit seinen geschachtelten)" },
  },
  legendLine: { en: { one: "{count} cycle in the analysis", other: "{count} cycles in the analysis" }, de: { one: "{count} Zyklus in der Analyse", other: "{count} Zyklen in der Analyse" } },
  legendNone: { en: "no type cycle in the analysis", de: "kein Typzyklus in der Analyse" },
  computed: { en: "computed from the relations", de: "aus den Beziehungen berechnet" },
  card: { en: "In a cycle of the analysis: {count} types · {path}", de: "In einem Zyklus der Analyse: {count} Typen · {path}" },
  cardNested: { en: "only the type with its nested types: mostly harmless", de: "nur der Typ mit seinen geschachtelten: meist harmlos" },
  cardComputed: { en: "(computed from the relations: the analysis gives none)", de: "(aus den Beziehungen berechnet: die Analyse gibt keine an)" },
  more: { en: "… {count} more", de: moreTextDe("… {count} {weitere}", NOM_M) },
  section: { en: "Type cycles of the analysis, largest first", de: "Typzyklen der Analyse, größte zuerst" },
  colSize: { en: "Types", de: "Typen" },
  colFirst: { en: "Types in it", de: "Typen darin" },
  colNested: { en: "Nested", de: "Geschachtelt" },
  yes: { en: "yes", de: "ja" },
  note: {
    en: "The analysis takes every type on its own and counts tests in; the lens merges nested types into their outer one and leaves tests apart. A cycle of a type with its nested types is mostly harmless.",
    de: "Die Analyse nimmt jeden Typ für sich und zählt Tests mit; die Linse fasst geschachtelte Typen mit ihrem äußeren zusammen und lässt Tests beiseite. Ein Zyklus eines Typs mit seinen geschachtelten ist meist harmlos.",
  },
});

/** Steps of a path named on the card at most. */
const PATH_SHOWN = 6;
/** A ring of arrows is drawn for cycles of at most this many types. */
export const PATH_ARCS_MAX = 40;
/** Rows of the section in the list at most. */
const ROWS_MAX = 200;
/** The colour of a nested cycle's ring: the ring colour, quieter. */
export const NESTED_RING = "#c98bb0";

const fmt = (n: number) => formatNumber(n);

/** The index of the cycle a type stands in, kept per lens data. */
const cycleIndex = new WeakMap<CodeFactsCycles, Map<string, number>>();
export function analysisCycleOf(cycles: CodeFactsCycles | undefined, typeId: string): CodeFactsCycles["cycles"][number] | null {
  if (!cycles) return null;
  let index = cycleIndex.get(cycles);
  if (!index) {
    index = new Map();
    cycles.cycles.forEach((c, k) => {
      for (const t of c.types) index!.set(t, k);
    });
    cycleIndex.set(cycles, index);
  }
  const k = index.get(typeId);
  return k === undefined ? null : cycles.cycles[k]!;
}

/** The card's lines for a building in a cycle of the analysis; null when it stands in none. */
export function analysisCycleCard(city: CityPackage, facts: CodeFacts | null, node: number, indexOf: (id: string) => number | undefined): string[] | null {
  if (!facts || city.kind[node] !== NodeKind.Building) return null;
  const c = analysisCycleOf(facts.cycles, city.strings[city.idRef[node]!]!);
  if (!c) return null;
  const path = c.path.length > 0 ? c.path : c.types;
  const name = (id: string) => {
    const v = indexOf(id);
    return v === undefined ? (shortNameOfId(id) ?? id.slice(id.lastIndexOf(".") + 1)) : labelOf(city, v);
  };
  const steps = path.slice(0, PATH_SHOWN).map(name);
  const tail = path.length > PATH_SHOWN ? m("more", { count: path.length - PATH_SHOWN }) : name(path[0]!);
  const lines = [m("card", { count: c.types.length, path: [...steps, tail].join(" → ") })];
  if (c.nested) lines.push(m("cardNested"));
  if (facts.cycles.source === "computed") lines.push(m("cardComputed"));
  return lines;
}

/** The arrows of the closed path of the selected buildings' cycles (at most one per cycle). */
export function analysisCycleArcs(city: CityPackage, facts: CodeFacts | null, selected: readonly number[], indexOf: (id: string) => number | undefined): RenderArc[] {
  if (!facts) return [];
  const out: RenderArc[] = [];
  const drawn = new Set<object>();
  for (const v of selected) {
    if (city.kind[v] !== NodeKind.Building) continue;
    const c = analysisCycleOf(facts.cycles, city.strings[city.idRef[v]!]!);
    if (!c || drawn.has(c) || c.path.length < 2 || c.path.length > PATH_ARCS_MAX) continue;
    drawn.add(c);
    const nodes = c.path.map(indexOf);
    if (nodes.some((x) => x === undefined)) continue;
    const color = c.nested ? NESTED_RING : ARCHITECTURE_COLORS.ring;
    for (let k = 0; k < nodes.length; k++) out.push(arcBetween(city, nodes[k]!, nodes[(k + 1) % nodes.length]!, "use", 1, 1, false, color, c.nested));
  }
  return out;
}

/** The legend line of the layer: how many cycles the analysis states, how many only nested. */
export function analysisCyclesLegend(facts: CodeFacts | null): LegendItem[] {
  if (!facts) return [];
  const c = facts.cycles;
  if (c.cycles.length === 0) return [{ swatch: "none", text: `${m("legendNone")}${c.source === "computed" ? ` (${m("computed")})` : ""}` }];
  const nested = c.cycles.filter((x) => x.nested).length;
  return [{ swatch: "line", color: ARCHITECTURE_COLORS.ring, text: `${m("legend", { count: fmt(c.cycles.length), nested: fmt(nested) })}${c.source === "computed" ? `, ${m("computed")}` : ""}`, line: m("legendLine", { count: fmt(c.cycles.length) }) }];
}

/** A sentence for the key of the lens. */
export const analysisCyclesNote = (): string => m("note");

/** The list's section of the analysis' cycles; null without any. */
export function analysisCyclesSection(city: CityPackage, facts: CodeFacts | null, indexOf: (id: string) => number | undefined): { title: string; columns: { key: string; label: string; numeric?: boolean }[]; rows: ListRow[] } | null {
  if (!facts || facts.cycles.cycles.length === 0) return null;
  const rows: ListRow[] = facts.cycles.cycles.slice(0, ROWS_MAX).map((c) => {
    const members = c.types.map(indexOf).filter((v): v is number => v !== undefined);
    const names = members.slice(0, 3).map((v) => labelOf(city, v));
    return {
      index: members[0] ?? null,
      members,
      cells: { size: c.types.length, first: `${names.join(", ")}${c.types.length > 3 ? ", …" : ""}`, nested: c.nested ? m("yes") : "" },
    };
  });
  return {
    title: m("section"),
    columns: [
      { key: "size", label: m("colSize"), numeric: true },
      { key: "first", label: m("colFirst") },
      { key: "nested", label: m("colNested") },
    ],
    rows,
  };
}
