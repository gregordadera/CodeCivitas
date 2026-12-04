/**
 * Places in the city package for the interface: the path bar (land › city › district › building), the members of a
 * place for menus and lists, and the summary of a city or district on the selection card. All from the package the
 * view holds; buildings get their exact figures from `details` (server).
 */

import { Flag, NodeKind, type CityPackage } from "@codecivitas/core";
import { localTable, messages } from "../i18n/i18n.js";
import { formWord } from "../i18n/core/townscape.js";
import { formOf, isGuessed } from "../render/building-shape.js";
import { formatNumber } from "./number.js";

const m = messages("places", {
  solution: { en: "solution", de: "Solution" },
  folder: { en: "folder", de: "Solution-Ordner" },
  project: { en: "project", de: "Projekt" },
  namespace: { en: "namespace", de: "Namespace" },
  type: { en: "type", de: "Typ" },
  guessed: { en: "{word} (guessed)", de: "{word} (geschätzt)" },
  hover: { en: "{name} · {what}", de: "{name} · {what}" },
  hoverNotAnalysed: { en: "{name} · {what}, not analysed", de: "{name} · {what}, nicht analysiert" },
  hoverTests: { en: "{name} · {what}, tests", de: "{name} · {what}, Tests" },
  projects: { en: { one: "{count} project", other: "{count} projects" }, de: { one: "{count} Projekt", other: "{count} Projekte" } },
  namespaces: { en: { one: "{count} namespace", other: "{count} namespaces" }, de: { one: "{count} Namespace", other: "{count} Namespaces" } },
  types: { en: { one: "{count} type", other: "{count} types" }, de: { one: "{count} Typ", other: "{count} Typen" } },
  testTypes: { en: { one: "{count} test type", other: "{count} test types" }, de: { one: "{count} Testtyp", other: "{count} Testtypen" } },
});

/** What a node is, in a word of the language of the window: "project", "Projekt". */
export const KIND_NAMES: Readonly<Record<NodeKind, string>> = localTable(() => ({
  [NodeKind.Land]: m("solution"),
  [NodeKind.Region]: m("folder"),
  [NodeKind.City]: m("project"),
  [NodeKind.District]: m("namespace"),
  [NodeKind.Building]: m("type"),
}));

export interface PathSegment {
  index: number;
  label: string;
  kind: NodeKind;
}

export function labelOf(city: CityPackage, i: number): string {
  return city.strings[city.labelRef[i]!] ?? "";
}

/** What kind of building a type is, in a word: "warehouse", or "warehouse (guessed)" if only the name says so. */
export function buildingWord(city: CityPackage, i: number): string {
  if (city.kind[i] !== NodeKind.Building) return "";
  const word = formWord(formOf(city, i));
  return isGuessed(city, i) ? m("guessed", { word }) : word;
}

/**
 * The small sign under the pointer: the full name and what the place is ("InvoiceRepository · warehouse",
 * "Shop.Web · project"). Null for the land, which is everywhere.
 */
export function hoverText(city: CityPackage, i: number): string | null {
  if (i < 0 || i >= city.nodeCount) return null;
  const kind = city.kind[i] as NodeKind;
  if (kind === NodeKind.Land) return null;
  const name = labelOf(city, i);
  if (kind === NodeKind.Building) return m("hover", { name, what: buildingWord(city, i) });
  const flags = city.flags[i]!;
  const what = KIND_NAMES[kind];
  if (kind === NodeKind.City && flags & Flag.NotAnalyzed) return m("hoverNotAnalysed", { name, what });
  if (kind === NodeKind.City && flags & Flag.Test) return m("hoverTests", { name, what });
  return m("hover", { name, what });
}

/** From the land to the node itself. */
export function pathSegments(city: CityPackage, index: number): PathSegment[] {
  const out: PathSegment[] = [];
  for (let i = index; i >= 0; i = city.parent[i]!) out.unshift({ index: i, label: labelOf(city, i), kind: city.kind[i] as NodeKind });
  return out;
}

/**
 * The path bar as shown: a node named like the node above it (the root namespace of a project, "Shop.Web" in
 * "Shop.Web") is left out, and long paths keep the land and the last `keep` places; the places in between are
 * `hidden` and reachable through a menu.
 */
export function compactPath(segments: readonly PathSegment[], keep = 3): { shown: PathSegment[]; hidden: PathSegment[] } {
  const named: PathSegment[] = [];
  for (const s of segments) {
    const prev = named[named.length - 1];
    // Keep the deeper node of a pair with the same name when it is the last one (the selection itself).
    if (prev && prev.label === s.label && s !== segments[segments.length - 1]) continue;
    if (prev && prev.label === s.label) named.pop();
    named.push(s);
  }
  if (named.length <= keep + 2) return { shown: named, hidden: [] };
  return { shown: [named[0]!, ...named.slice(named.length - keep)], hidden: named.slice(1, named.length - keep) };
}

/** Where a node is, for cards and hit lists: "src › Shop.Web › Controllers", names that repeat once. */
export function placeText(city: CityPackage, index: number): string {
  const parts: string[] = [];
  for (let p = city.parent[index]!; p > 0; p = city.parent[p]!) {
    const label = labelOf(city, p);
    if (parts[0] !== label) parts.unshift(label);
  }
  return parts.join(" › ");
}

/** Direct children of a node, sorted by label (case-insensitive). */
export function childrenOf(city: CityPackage, index: number): number[] {
  const out: number[] = [];
  for (let c = index + 1; c < city.subtreeEnd[index]!; c = city.subtreeEnd[c]!) out.push(c);
  return out.sort((a, b) => labelOf(city, a).localeCompare(labelOf(city, b), "en", { sensitivity: "base" }));
}

/** Nodes that share the parent of `index`, the node itself included, sorted by label. */
export function siblingsOf(city: CityPackage, index: number): number[] {
  const p = city.parent[index]!;
  return p < 0 ? [index] : childrenOf(city, p);
}

export interface PlaceSummary {
  index: number;
  kind: NodeKind;
  buildings: number;
  /** Districts directly or indirectly below. */
  districts: number;
  cities: number;
  /** Buildings in projects that could not be analysed are missing; these projects are counted here. */
  notAnalysed: number;
  tests: number;
  /** The tallest buildings below, at most five, tallest first. */
  tallest: number[];
}

export function summarize(city: CityPackage, index: number, tallestMax = 5): PlaceSummary {
  const s: PlaceSummary = { index, kind: city.kind[index] as NodeKind, buildings: 0, districts: 0, cities: 0, notAnalysed: 0, tests: 0, tallest: [] };
  const tall: number[] = [];
  for (let i = index + 1; i < city.subtreeEnd[index]!; i++) {
    const k = city.kind[i]!;
    if (k === NodeKind.Building) {
      s.buildings++;
      if (city.flags[i]! & Flag.Test) s.tests++;
      tall.push(i);
    } else if (k === NodeKind.District) s.districts++;
    else if (k === NodeKind.City) {
      s.cities++;
      if (city.flags[i]! & Flag.NotAnalyzed) s.notAnalysed++;
    }
  }
  if (s.kind === NodeKind.City && city.flags[index]! & Flag.NotAnalyzed) s.notAnalysed++;
  s.tallest = tall.sort((a, b) => city.height[b]! - city.height[a]!).slice(0, tallestMax);
  return s;
}

/** "1,243 types · 31 namespaces · 12 tests" for the card of a city or district. */
export function summaryLine(s: PlaceSummary): string {
  const parts: string[] = [];
  if (s.cities > 0) parts.push(m("projects", { count: s.cities }));
  if (s.districts > 0) parts.push(m("namespaces", { count: s.districts }));
  parts.push(m("types", { count: s.buildings }));
  if (s.tests > 0) parts.push(m("testTypes", { count: s.tests }));
  return parts.join(" · ");
}

/** "3 projects": English only; the window's own texts count with plural messages instead. */
export function count(n: number, one: string, many = `${one}s`): string {
  return `${formatNumber(n)} ${n === 1 ? one : many}`;
}

// ---------------------------------------------------------------------------------------------------------
// Data state (right end of the lens bar)

// The data state of the location bar and "2 min ago" live with the analysis (`analysis.ts`).
export { ago, dataState, type DataState } from "./analysis.js";
