/**
 * The lens "Layers": how the system is structured. The city keeps its places; the colour of a building
 * says its layer or its role ("roles and layers are properties and appear as colour, never as a place"), and
 * a pattern says how sure that is.
 *
 * Where the values come from, in this order:
 * 1. The model: `TypeNode.layer` and `TypeNode.role` as the provider wrote them, with their origin (`Classified`).
 *    `fact` and `explicit` are certain, `rule` and `inferred` are derived.
 * 2. For a layer the model does not give, a rule of CodeCivitas reads the names (`layerByNames`): the project name,
 *    then the solution folder, then the namespace. "Shop.Billing.Infrastructure" is Infrastructure, "Shop.Web" is
 *    Presentation. Origin `rule`, marked `byNames`, so legend and card can say "derived from names". It is the same
 *    kind of approximation as stage 1 of the lens Unused: a stated rule, never presented as a fact.
 *    Roles get no such rule: the building form already reads the type name (`townscape.ts`), and a second guess from
 *    the same name would only repeat it in another colour.
 * - Types in test projects belong to no layer, also where the model gives one; they are counted apart (`tests`), not
 *   as unknown, and they do not take part in the order of the layers.
 *
 * In the city package (`attachLayers`, called by `buildCity`): one byte per node for the layer and one for the role
 * (`classRef` the entry plus one, `classOrigin`, `classByNames`), and `layerInfo` with the entries in the order of
 * the legend. The colours are the view's; core gives each entry a slot of a fixed palette of eight (`slot`, 0 to 7)
 * so that the same layer keeps its colour in every solution: Presentation, Application, Domain, Infrastructure and
 * Shared have fixed slots, other values take the free ones by size, the rest shares `SLOT_OTHER`.
 * Layers are listed top down: by the mean dependency rank of the projects their types live in (`derive.ts`, 0 =
 * depends on nothing), so the layer that uses the others comes first, whatever it is called.
 */

import { Flag, NodeKind, type CityPackage } from "./city.js";
import type { Derived } from "./derive.js";
import { ORIGINS, type Classified, type Model, type Origin, type Project, type TypeNode } from "./model.js";
import { readLayerRule, readModelLayerRules, type LayerRule } from "./layer-rules.js";
import { layerRankedAs } from "./model-facts.js";
import type { LayerMetric } from "./scene.js";
import { compareCollated } from "./text.js";

/** Distinct colours of the palette; entries beyond them share `SLOT_OTHER`. */
export const CLASS_SLOTS = 8;
export const SLOT_OTHER = 8;
/** Entries a column can address (five bits); with more values the smallest share one entry "other". */
export const CLASS_ENTRIES_MAX = 31;

const REF_MASK = 0x1f;
const ORIGIN_SHIFT = 5;
const BY_NAMES = 0x80;

/** Entry of a node's `layer` or `role` byte plus one; 0 = none. */
export const classRef = (value: number): number => value & REF_MASK;
/** Origin of a node's `layer` or `role`; meaningless where `classRef` is 0. */
export const classOrigin = (value: number): Origin => ORIGINS[(value >> ORIGIN_SHIFT) & 3]!;
/** The layer was derived by CodeCivitas from names, not given by the model. */
export const classByNames = (value: number): boolean => (value & BY_NAMES) !== 0;
/** `fact` and `explicit` are certain; `rule` and `inferred` are derived. */
export const isCertainOrigin = (origin: Origin): boolean => origin === "fact" || origin === "explicit";

export function packClass(entry: number, origin: Origin, byNames: boolean): number {
  return ((entry + 1) & REF_MASK) | (Math.max(0, ORIGINS.indexOf(origin)) << ORIGIN_SHIFT) | (byNames ? BY_NAMES : 0);
}

/** One layer or role of the solution, as the legend lists it. */
export interface CityClassEntry {
  /** As the provider wrote it, or the canonical name the rule gave ("Infrastructure"). "other" for the rest. */
  value: string;
  /** Colour slot 0 to 7 of the palette, `SLOT_OTHER` for the shared colour of the rest. */
  slot: number;
  /** Buildings with this value. */
  count: number;
  /** Of them certain (`fact`, `explicit`). */
  certain: number;
  /** Of them derived from names by CodeCivitas (`layerByNames`). The rest is derived by the provider. */
  byNames: number;
  /** Layers only: mean dependency rank of the projects of its types (0 = depends on nothing). The legend runs top down. */
  rank?: number;
  /** The entry stands for several smaller values (more than `CLASS_ENTRIES_MAX`). */
  other?: true;
  /**
   * Layers only: the layer of the provider's order this value takes its place as (`analyses.layers.values[].rankedAs`,
   * e.g. "UI" as "Presentation"), where it differs from the value. Its canonical layer is read from it.
   */
  rankedAs?: string;
}

/** What `layer` and `role` refer to. Plain JSON. */
export interface CityLayerInfo {
  /** Layers, top down by `rank`. */
  layers: CityClassEntry[];
  /** Roles, largest first. */
  roles: CityClassEntry[];
  /** Buildings in test projects without a layer: tests are not a layer. */
  tests: number;
  /** Buildings outside test projects without a layer, and without a role. */
  unknownLayer: number;
  unknownRole: number;
  /** How CodeCivitas fills layers the model does not give: by names; known limits, one sentence each. */
  rule: { by: "names"; limits: string[] };
}

/** Canonical layers with fixed colour slots and the words of a name that mean them (lower case, letters only). */
export const LAYER_CANON: readonly { value: string; words: readonly string[] }[] = [
  {
    value: "Presentation",
    words: ["presentation", "ui", "web", "webapi", "api", "apis", "mvc", "blazor", "wpf", "winforms", "maui", "razor", "pages", "views", "viewmodels", "controllers", "frontend", "gui", "desktop", "endpoints"],
  },
  { value: "Application", words: ["application", "applications", "usecases", "usecase", "features", "worker", "workers", "jobs", "workflows"] },
  { value: "Domain", words: ["domain", "core", "model", "entities", "aggregates", "contracts", "abstractions", "business", "businesslogic", "bll"] },
  {
    value: "Infrastructure",
    words: ["infrastructure", "infra", "data", "dataaccess", "dal", "persistence", "repositories", "storage", "database", "db", "efcore", "entityframework", "migrations", "integration", "integrations", "adapters"],
  },
  { value: "Shared", words: ["shared", "common", "crosscutting", "utilities", "utils", "helpers"] },
];

export const LAYER_RULE_LIMITS = [
  "Derived from the names of projects, solution folders and namespaces; a name can say one thing and the code do another.",
  "Projects whose names name no layer stay unknown.",
];

const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");
const WORD_LAYER = new Map<string, number>();
for (const [i, c] of LAYER_CANON.entries()) {
  WORD_LAYER.set(norm(c.value), i);
  for (const w of c.words) WORD_LAYER.set(w, i);
}

/** Index into `LAYER_CANON` for a value or a word of a name, or -1. */
export function canonicalLayer(value: string): number {
  return WORD_LAYER.get(norm(value)) ?? -1;
}

/**
 * The layer a type's names suggest, or null: the project name from its last segment back ("Shop.Billing.Web"), then
 * the solution folder ("src/Infrastructure"), then the namespace from its root on. The project decides first because
 * an assembly boundary is the strongest sign of a layer; a namespace inside it is a folder.
 */
export function layerByNames(project: string, folder: string | null, ns: string): string | null {
  const pick = (segments: string[]) => {
    for (const s of segments) {
      const i = canonicalLayer(s);
      if (i >= 0) return LAYER_CANON[i]!.value;
    }
    return null;
  };
  return pick(project.split(".").reverse()) ?? (folder ? pick(folder.split("/").reverse()) : null) ?? pick(ns.split("."));
}

interface Tally {
  value: string;
  rankedAs?: string;
  count: number;
  certain: number;
  byNames: number;
  rankSum: number;
  canon: number;
}

/**
 * Writes `layer`, `role` and `layerInfo` into a city package of the same model. Nothing for building land, and
 * nothing when no type has a layer or a role, not even by its names.
 */
export function attachLayers(city: CityPackage, model: Model, derived?: Derived): void {
  if (city.stage !== "full") return;
  const n = city.nodeCount;
  const typeById = new Map<string, Model["types"][number]>();
  for (const t of model.types) typeById.set(t.id, t);
  const projectById = new Map<string, Project>(model.projects.map((p) => [p.id, p]));
  const rankOf = new Map<string, number>();
  if (derived) {
    const p = derived.model.projects;
    for (let r = 0; r < p.count; r++) rankOf.set(derived.model.strings[p.id[r]!]!, derived.projectRank[r]!);
  }
  const nameRule = new Map<string, string | null>();
  // The place the provider gives a layer value in its order, where it names one that differs from the value.
  const rankedAs = layerRankedAs(model);
  // First pass: the value and origin of every building, and a tally per value.
  const layerOf: (readonly [string, Origin, boolean] | null)[] = new Array(n).fill(null);
  const roleOf: (readonly [string, Origin] | null)[] = new Array(n).fill(null);
  const layers = new Map<string, Tally>();
  const roles = new Map<string, Tally>();
  const noRankedAs = new Map<string, string>();
  let tests = 0;
  let unknownLayer = 0;
  let unknownRole = 0;
  for (let i = 0; i < n; i++) {
    if (city.kind[i] !== NodeKind.Building) continue;
    const t = typeById.get(city.strings[city.idRef[i]!]!);
    if (!t) continue;
    const project = projectById.get(t.project);
    const inTest = (city.flags[i]! & Flag.Test) !== 0 || project?.isTest === true;
    const rank = rankOf.get(t.project) ?? 0;
    // A test type has no layer, also where the provider gives one: its namespace says what it tests ("Tests.Application"),
    // not where it sits, and its project depends on everything, which would pull that layer to the top of the order.
    const layer = inTest ? null : typeLayer(t, project, nameRule);
    if (layer) {
      layerOf[i] = layer;
      tally(layers, rankedAs, layer[0], layer[1], layer[2], rank);
    } else if (inTest) tests++;
    else unknownLayer++;
    if (validClass(t.role)) {
      roleOf[i] = [t.role.value, t.role.source];
      tally(roles, noRankedAs, t.role.value, t.role.source, false, rank);
    } else if (!inTest) unknownRole++;
  }
  if (layers.size === 0 && roles.size === 0) return;

  const layerEntries = entriesOf([...layers.values()], true);
  const roleEntries = entriesOf([...roles.values()], false);
  const layerIndex = indexOf(layerEntries.entries, layerEntries.rest);
  const roleIndex = indexOf(roleEntries.entries, roleEntries.rest);
  const layerColumn = new Uint8Array(n);
  const roleColumn = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const l = layerOf[i];
    if (l) layerColumn[i] = packClass(layerIndex.get(l[0])!, l[1], l[2]);
    const r = roleOf[i];
    if (r) roleColumn[i] = packClass(roleIndex.get(r[0])!, r[1], false);
  }
  if (layers.size > 0) city.layer = layerColumn;
  if (roles.size > 0) city.role = roleColumn;
  city.layerInfo = { layers: layerEntries.entries, roles: roleEntries.entries, tests, unknownLayer, unknownRole, rule: { by: "names", limits: [...LAYER_RULE_LIMITS] } };
}

/**
 * The layer of a type outside tests as `[value, origin, derived from names]`: the model's, else the one its names
 * suggest; null when neither says. `nameRule` keeps what the names gave per project and namespace.
 */
export function typeLayer(t: TypeNode, project: Project | undefined, nameRule: Map<string, string | null>): readonly [string, Origin, boolean] | null {
  if (validClass(t.layer)) return [t.layer.value, t.layer.source, false];
  if (!project) return null;
  const key = `${project.id}\u0000${t.ns}`;
  let byName = nameRule.get(key);
  if (byName === undefined) nameRule.set(key, (byName = layerByNames(project.name, project.folder, t.ns)));
  return byName ? [byName, "rule", true] : null;
}

/**
 * The legend of the layers for code that judges a model without a city package (the preview of a proposal): the same
 * entries in the same order as `attachLayers` gives them. `items`: the layer of every type outside tests with the
 * dependency rank of its project. `entryOf` maps a value to its entry.
 */
export function layerLegendEntries(model: Pick<Model, "analyses">, items: Iterable<{ value: string; origin: Origin; byNames: boolean; rank: number }>): { entries: CityClassEntry[]; entryOf: Map<string, number> } {
  const rankedAs = layerRankedAs(model as Model);
  const tallies = new Map<string, Tally>();
  for (const x of items) tally(tallies, rankedAs, x.value, x.origin, x.byNames, x.rank);
  if (tallies.size === 0) return { entries: [], entryOf: new Map() };
  const { entries, rest } = entriesOf([...tallies.values()], true);
  return { entries, entryOf: indexOf(entries, rest) };
}

/** Counts one building of a value. `rankedAs` is empty for roles. */
function tally(map: Map<string, Tally>, rankedAs: ReadonlyMap<string, string>, value: string, origin: Origin, byNames: boolean, rank: number): void {
  let t = map.get(value);
  if (!t) {
    const ranked = rankedAs.get(value);
    t = { value, count: 0, certain: 0, byNames: 0, rankSum: 0, canon: canonicalLayer(ranked ?? value) };
    if (ranked !== undefined && ranked !== value) t.rankedAs = ranked;
    map.set(value, t);
  }
  t.count++;
  if (isCertainOrigin(origin)) t.certain++;
  if (byNames) t.byNames++;
  t.rankSum += rank;
}

function validClass(c: Classified | undefined): c is Classified {
  return !!c && typeof c.value === "string" && c.value.trim() !== "";
}

/**
 * Entries in the order of the legend with their slots. Layers: top down by rank, canonical layers on their fixed
 * slots. Roles: largest first, slots in that order. More than `CLASS_ENTRIES_MAX` values: the smallest share "other".
 */
function entriesOf(tallies: Tally[], layers: boolean): { entries: CityClassEntry[]; rest: Set<string> } {
  const bySize = [...tallies].sort((a, b) => b.count - a.count || compareCollated(a.value, b.value));
  const kept = bySize.length > CLASS_ENTRIES_MAX ? bySize.slice(0, CLASS_ENTRIES_MAX - 1) : bySize;
  const rest = new Set(bySize.slice(kept.length).map((t) => t.value));
  const slots = new Map<string, number>();
  if (layers) {
    const taken = new Set<number>();
    // The largest value of a canonical layer takes its slot; a second value that means the same layer does not.
    for (const t of kept) {
      if (t.canon >= 0 && !taken.has(t.canon)) {
        slots.set(t.value, t.canon);
        taken.add(t.canon);
      }
    }
    let free = 0;
    for (const t of kept) {
      if (slots.has(t.value)) continue;
      while (free < CLASS_SLOTS && (taken.has(free) || free < LAYER_CANON.length)) free++;
      slots.set(t.value, free < CLASS_SLOTS ? free++ : SLOT_OTHER);
    }
  } else kept.forEach((t, i) => slots.set(t.value, i < CLASS_SLOTS ? i : SLOT_OTHER));
  const rank = (t: Tally) => (t.count > 0 ? t.rankSum / t.count : 0);
  const order = layers ? [...kept].sort((a, b) => rank(b) - rank(a) || slots.get(a.value)! - slots.get(b.value)! || compareCollated(a.value, b.value)) : kept;
  const entries: CityClassEntry[] = order.map((t) => ({
    value: t.value,
    slot: slots.get(t.value)!,
    count: t.count,
    certain: t.certain,
    byNames: t.byNames,
    ...(layers ? { rank: Math.round(rank(t) * 100) / 100 } : {}),
    ...(t.rankedAs !== undefined ? { rankedAs: t.rankedAs } : {}),
  }));
  if (rest.size > 0) {
    const others = bySize.slice(kept.length);
    const sum = (f: (t: Tally) => number) => others.reduce((s, t) => s + f(t), 0);
    entries.push({ value: "other", slot: SLOT_OTHER, count: sum((t) => t.count), certain: sum((t) => t.certain), byNames: sum((t) => t.byNames), ...(layers ? { rank: Math.round((sum((t) => t.rankSum) / Math.max(1, sum((t) => t.count))) * 100) / 100 } : {}), other: true });
  }
  return { entries, rest };
}

function indexOf(entries: CityClassEntry[], rest: Set<string>): Map<string, number> {
  const out = new Map<string, number>();
  entries.forEach((e, i) => {
    if (!e.other) out.set(e.value, i);
  });
  const other = entries.findIndex((e) => e.other);
  for (const v of rest) out.set(v, other);
  return out;
}

// ---------------------------------------------------------------------------------------------
// Reading the package: the same answers for the view and for `look`.

/** True when the package carries layers or roles. */
export function hasLayers(city: CityPackage | null): city is CityPackage & { layerInfo: CityLayerInfo } {
  return !!city && city.stage === "full" && !!city.layerInfo && (!!city.layer || !!city.role);
}

/** What a building is in the lens: its entry with origin, or null (unknown, test, not a building). */
export interface NodeClass {
  entry: CityClassEntry;
  /** Index into the entries. */
  index: number;
  origin: Origin;
  certain: boolean;
  byNames: boolean;
}

export function classOf(city: CityPackage, metric: LayerMetric, node: number): NodeClass | null {
  const column = metric === "layer" ? city.layer : city.role;
  const entries = metric === "layer" ? city.layerInfo?.layers : city.layerInfo?.roles;
  if (!column || !entries) return null;
  const v = column[node]!;
  const ref = classRef(v);
  if (ref === 0 || ref > entries.length) return null;
  const origin = classOrigin(v);
  return { entry: entries[ref - 1]!, index: ref - 1, origin, certain: isCertainOrigin(origin), byNames: classByNames(v) };
}

/**
 * What a building is in the lens, in words, for the card of the window and for `look`: "Domain, certain", "Domain,
 * derived from names", "Domain, rule by the provider". Null for a building without an entry (unknown, test).
 */
export function classText(city: CityPackage, metric: LayerMetric, node: number): string | null {
  const c = classOf(city, metric, node);
  if (!c) return null;
  return `${c.entry.value}, ${c.certain ? "certain" : c.byNames ? "derived from names" : `${c.origin} by the provider`}`;
}

/** One row of the legend. `entry` is null for the rows "unknown" and "tests". */
export interface LayerLegendRow {
  kind: "entry" | "unknown" | "tests";
  entry: CityClassEntry | null;
  /** Slot of the palette; -1 for unknown and tests (the view dims them). */
  slot: number;
  label: string;
  count: number;
  /** Share of all buildings, 0..1. */
  share: number;
  certain: number;
  /** Derived by the provider (`rule`, `inferred` from the model). */
  derivedByProvider: number;
  byNames: number;
}

/** Legend of the lens: one row per entry in legend order, then unknown, then tests (layers only). */
export function layerLegend(city: CityPackage, metric: LayerMetric): LayerLegendRow[] {
  const info = city.layerInfo;
  if (!info) return [];
  const entries = metric === "layer" ? info.layers : info.roles;
  let buildings = 0;
  for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.Building) buildings++;
  const share = (c: number) => (buildings > 0 ? c / buildings : 0);
  const rows: LayerLegendRow[] = entries.map((e) => ({
    kind: "entry",
    entry: e,
    slot: e.slot,
    label: e.other ? `other ${metric === "layer" ? "layers" : "roles"}` : e.value,
    count: e.count,
    share: share(e.count),
    certain: e.certain,
    derivedByProvider: e.count - e.certain - e.byNames,
    byNames: e.byNames,
  }));
  const unknown = metric === "layer" ? info.unknownLayer : info.unknownRole;
  if (unknown > 0) rows.push({ kind: "unknown", entry: null, slot: -1, label: metric === "layer" ? "no layer known" : "no role", count: unknown, share: share(unknown), certain: 0, derivedByProvider: 0, byNames: 0 });
  if (metric === "layer" && info.tests > 0) rows.push({ kind: "tests", entry: null, slot: -1, label: "tests (no layer)", count: info.tests, share: share(info.tests), certain: 0, derivedByProvider: 0, byNames: 0 });
  return rows;
}

/** Totals over the solution: how many buildings are certain, derived by the provider, derived from names, unknown. */
export interface LayerTotals {
  metric: LayerMetric;
  entries: number;
  assigned: number;
  certain: number;
  derivedByProvider: number;
  byNames: number;
  unknown: number;
  tests: number;
}

export function layerTotals(city: CityPackage, metric: LayerMetric): LayerTotals {
  const info = city.layerInfo;
  const entries = (metric === "layer" ? info?.layers : info?.roles) ?? [];
  const sum = (f: (e: CityClassEntry) => number) => entries.reduce((s, e) => s + f(e), 0);
  const certain = sum((e) => e.certain);
  const byNames = sum((e) => e.byNames);
  const assigned = sum((e) => e.count);
  return {
    metric,
    entries: entries.filter((e) => !e.other).length,
    assigned,
    certain,
    byNames,
    derivedByProvider: assigned - certain - byNames,
    unknown: info ? (metric === "layer" ? info.unknownLayer : info.unknownRole) : 0,
    tests: metric === "layer" ? (info?.tests ?? 0) : 0,
  };
}

/** A city (project) whose types fall into more than one layer: worth a look in the lens. */
export interface MixedCity {
  node: number;
  /** Entries and counts, largest first. */
  parts: { index: number; count: number }[];
}

/** Per city: the layers of its buildings. `mixed` lists cities with more than one layer, the most even split first. */
export function layersByCity(city: CityPackage, metric: LayerMetric): { dominant: Int16Array; mixed: MixedCity[] } {
  const n = city.nodeCount;
  const dominant = new Int16Array(n).fill(-1);
  const counts = new Map<number, Map<number, number>>();
  let current = -1;
  for (let i = 0; i < n; i++) {
    const k = city.kind[i]!;
    if (k === NodeKind.City) current = i;
    if (k !== NodeKind.Building || current < 0 || i >= city.subtreeEnd[current]!) continue;
    const c = classOf(city, metric, i);
    if (!c) continue;
    let m = counts.get(current);
    if (!m) counts.set(current, (m = new Map()));
    m.set(c.index, (m.get(c.index) ?? 0) + 1);
  }
  const mixed: MixedCity[] = [];
  for (const [node, m] of counts) {
    const parts = [...m.entries()].map(([index, count]) => ({ index, count })).sort((a, b) => b.count - a.count || a.index - b.index);
    dominant[node] = parts[0]!.index;
    if (parts.length > 1) mixed.push({ node, parts });
  }
  // The most even split first: the second largest part as a share of the city.
  const second = (c: MixedCity) => c.parts[1]!.count / c.parts.reduce((s, p) => s + p.count, 0);
  mixed.sort((a, b) => second(b) - second(a) || a.node - b.node);
  return { dominant, mixed };
}

/** Rows of the list: buildings with their entry, in legend order, then by label (`compareCollated`). Unknown and tests are left out. */
export function layerRows(city: CityPackage, metric: LayerMetric): { node: number; index: number; certain: boolean; byNames: boolean }[] {
  const out: { node: number; index: number; certain: boolean; byNames: boolean; label: string }[] = [];
  for (let i = 0; i < city.nodeCount; i++) {
    if (city.kind[i] !== NodeKind.Building) continue;
    const c = classOf(city, metric, i);
    if (c) out.push({ node: i, index: c.index, certain: c.certain, byNames: c.byNames, label: city.strings[city.labelRef[i]!]! });
  }
  out.sort((a, b) => a.index - b.index || compareCollated(a.label, b.label) || a.node - b.node);
  return out.map(({ label: _, ...r }) => r);
}

const fmt = (n: number) => n.toLocaleString("en-US");
const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)} %` : "0 %");

/**
 * One line for the legend and `look`: "4 layers: 1,200 types, 10 % certain, 60 % derived by the provider, 30 % from
 * names; 40 without a layer, 119 in tests".
 */
export function layerSummaryText(t: LayerTotals): string {
  const what = t.metric === "layer" ? "layer" : "role";
  if (t.entries === 0) return t.metric === "layer" ? "no layers known: the model gives none and the names suggest none" : "no roles known: the model gives none";
  const parts = [`${fmt(t.entries)} ${t.entries === 1 ? what : `${what}s`} on ${fmt(t.assigned)} ${t.assigned === 1 ? "type" : "types"}`];
  const origin: string[] = [];
  if (t.certain > 0) origin.push(`${pct(t.certain, t.assigned)} certain`);
  if (t.derivedByProvider > 0) origin.push(`${pct(t.derivedByProvider, t.assigned)} derived by the provider`);
  if (t.byNames > 0) origin.push(`${pct(t.byNames, t.assigned)} derived from names`);
  if (origin.length > 0) parts.push(origin.join(", "));
  const rest: string[] = [];
  if (t.unknown > 0) rest.push(`${fmt(t.unknown)} without a ${what}`);
  if (t.tests > 0) rest.push(`${fmt(t.tests)} in tests`);
  return `${parts.join(" (")}${origin.length > 0 ? ")" : ""}${rest.length > 0 ? `; ${rest.join(", ")}` : ""}`;
}

/**
 * Where a type's layer of origin `rule` came from (AICB 0.5.530.219, `include: ["layerRules"]`): a namespace rule of the
 * layer profile, with its position in `analyses.layers.rules`, or the project's name, when no rule matched. Null where
 * the model does not carry the rules (an older provider: either could be it) or the layer is not of origin `rule`.
 */
export type LayerRuleOrigin = { by: "rule"; index: number; rule: LayerRule | null } | { by: "projectName"; rules: number };

export function layerRuleOrigin(model: Pick<Model, "analyses">, type: Pick<TypeNode, "layer" | "layerRule">): LayerRuleOrigin | null {
  const carried = readModelLayerRules(model);
  if (!carried || type.layer?.source !== "rule") return null;
  const raw = model.analyses!.layers!.rules!;
  const i = type.layerRule;
  if (i === undefined) return { by: "projectName", rules: raw.length };
  return Number.isInteger(i) && i >= 0 ? { by: "rule", index: i, rule: i < raw.length ? readLayerRule(raw[i]) : null } : null;
}

/**
 * The card's line about it: "Layer from rule 3: StartsWith Shop.Domain" (rules counted from 1, as the file lists them),
 * or "Layer from the project name: no rule matched". Null where `layerRuleOrigin` is.
 */
export function layerRuleLine(model: Pick<Model, "analyses">, type: Pick<TypeNode, "layer" | "layerRule">): string | null {
  const origin = layerRuleOrigin(model, type);
  if (!origin) return null;
  if (origin.by === "projectName") return origin.rules === 0 ? "Layer from the project name: the analysis had no layer rules" : "Layer from the project name: no rule matched";
  const r = origin.rule;
  return `Layer from rule ${origin.index + 1}${r ? `: ${r.matchType ?? "Contains"} ${r.pattern}${r.project !== undefined ? ` (only ${r.project})` : ""}` : ""}`;
}
