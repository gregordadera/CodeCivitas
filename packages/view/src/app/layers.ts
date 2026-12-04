/**
 * The lens "Layers": how is the system structured? The city keeps its places and its daylight (Understand, no dusk);
 * the colour of a building says its layer or its role, and a pattern says how sure that is:
 *
 *   certain (the model says so)             full colour
 *   derived by the provider (rule, inferred) the colour, hatched (`NodeState.Hatched`)
 *   derived from names by CodeCivitas        the colour paler, dotted (`NodeState.Dotted`)
 *
 * so the origin never rests on colour alone. Where every building of the solution has the same origin, the pattern
 * would say nothing a building does not share with all others: then the city shows plain colours, and the legend,
 * the filter bar and the card say the origin in words (`sharedOrigin`). Buildings without a layer, and tests (no
 * layer by design), are dimmed.
 * Colours come from the slots of `layerInfo` (`CLASS_COLORS`): Presentation, Application, Domain, Infrastructure and
 * Shared keep theirs in every solution. Districts and cities carry the colour of the layer most of their types have,
 * on their plates and on the mini map.
 *
 * The metric is the scene's (`scene.metric`: `layer` or `role`), so the agent and `look` see the choice. The words
 * and counts come from core (`lens-layers.ts`), the same ones `look` uses. Paints are kept per package and metric.
 *
 * No DOM here, tested in Node.
 */

import {
  canonicalLayer,
  classOf,
  Flag,
  hasLayers,
  LAYER_CANON,
  LAYER_METRICS,
  layerRows,
  layersByCity,
  layerTotals,
  NodeKind,
  type CityPackage,
  type LayerMetric,
  type LensMetric,
  type NodeClass,
} from "@codecivitas/core";
import { CLASS_COLORS, classLook, hexRgb, rgbHex, type ClassOrigin } from "../render/lens-ramp.js";
import { nightTone } from "../render/town-colors.js";
import { NodeState } from "../render/types.js";
import { countText, type KeyRow, type LensKey } from "../ui/lens-key.js";
import type { LegendItem, ListModel, ListRow, ListToggle } from "../ui/panels.js";
import { labelOf, placeText } from "../ui/places.js";
import { dayPaint } from "./lens-tiers.js";
import { layerStyleKeyNote, layerStyleLegendItem } from "./layer-style.js";
import type { LayerStyle } from "./status-fields.js";
import type { RelationPaint } from "./relations.js";
import { formatNumber } from "../ui/number.js";
import { capital, localeVersion, localTable, messages } from "../i18n/i18n.js";
import { moreTextDe, NOM_F } from "../i18n/core/more-de.js";
import {
  classText,
  layerLegendRows as layerLegend,
  layerSummary as layerSummaryText,
  ruleLimits,
} from "../i18n/core/layers.js";

const m = messages("lens.layers", {
  originCertain: { en: "certain", de: "sicher" },
  originProvider: { en: "derived by the provider", de: "vom Analysewerkzeug abgeleitet" },
  originNames: { en: "derived from names", de: "aus Namen abgeleitet" },
  shortCertain: { en: "certain", de: "sicher" },
  shortProvider: { en: "by provider", de: "Analysewerkzeug" },
  shortNames: { en: "from names", de: "aus Namen" },
  allCertain: { en: "all certain", de: "alle sicher" },
  allOrigin: { en: "all {origin}", de: "alle {origin}" },
  noneLayer: { en: "no layers known: the model gives none and the names suggest none", de: "keine Schichten bekannt: Das Modell nennt keine, und die Namen legen keine nahe" },
  noneRole: { en: "no roles known: the model gives none", de: "keine Rollen bekannt: Das Modell nennt keine" },
  noneLayerShort: { en: "no layers known", de: "keine Schichten bekannt" },
  noneRoleShort: { en: "no roles known", de: "keine Rollen bekannt" },
  hatchedProvider: { en: "hatched: by the provider", de: "schraffiert: vom Analysewerkzeug" },
  dottedNames: { en: "dotted: from names", de: "gepunktet: aus Namen" },
  waitingLine: { en: "waiting for the buildings", de: "warte auf die Gebäude" },
  waiting: { en: "Waiting for the buildings.", de: "Warte auf die Gebäude." },
  // Layers and roles (die Schicht, die Rolle).
  more: { en: "{count} more", de: moreTextDe("{count} {weitere}", NOM_F) },
  layers: { en: "Layers", de: "Schichten" },
  roles: { en: "Roles", de: "Rollen" },
  staysAsItIs: { en: "{sentence}. The city stays as it is.", de: "{sentence}. Die Stadt bleibt, wie sie ist." },
  byLayerShows: { en: { one: "By layer shows {count} layer.", other: "By layer shows {count} layers." }, de: { one: "„Nach Schicht“ zeigt {count} Schicht.", other: "„Nach Schicht“ zeigt {count} Schichten." } },
  byRoleShows: { en: { one: "By role shows {count} role.", other: "By role shows {count} roles." }, de: { one: "„Nach Rolle“ zeigt {count} Rolle.", other: "„Nach Rolle“ zeigt {count} Rollen." } },
  testsTitle: { en: "Types of test projects belong to no layer: dimmed", de: "Typen aus Testprojekten gehören zu keiner Schicht: gedimmt" },
  unknownTitle: { en: "Dimmed: neither the model nor the names say", de: "Gedimmt: Weder das Modell noch die Namen sagen etwas" },
  mixed: { en: "mixed", de: "gemischt" },
  rowTitle: {
    en: "{label}: {amount}; {certain} certain, {provider} derived by the provider, {names} from names",
    de: "{label}: {amount}; {certain} sicher, {provider} vom Analysewerkzeug abgeleitet, {names} aus Namen",
  },
  solid: { en: "solid", de: "voll" },
  solidDetail: { en: "certain: the model says so", de: "sicher: Das Modell sagt es" },
  hatched: { en: "hatched", de: "schraffiert" },
  hatchedDetail: { en: "derived by the provider (a rule or an inference)", de: "vom Analysewerkzeug abgeleitet (eine Regel oder ein Schluss)" },
  dotted: { en: "dotted, paler", de: "gepunktet, blasser" },
  dottedDetail: { en: "derived from names by CodeCivitas", de: "von CodeCivitas aus Namen abgeleitet" },
  sharedLayer: {
    en: "Every layer here is {origin}, so the buildings carry no pattern for it; the card says it for each one.",
    de: "Jede Schicht hier ist {origin}, darum tragen die Gebäude kein Muster dafür; die Karte sagt es für jedes einzelne.",
  },
  sharedRole: {
    en: "Every role here is {origin}, so the buildings carry no pattern for it; the card says it for each one.",
    de: "Jede Rolle hier ist {origin}, darum tragen die Gebäude kein Muster dafür; die Karte sagt es für jedes einzelne.",
  },
  topDown: { en: "Top down by project dependencies: the layer that uses the others comes first.", de: "Von oben nach unten nach den Abhängigkeiten der Projekte: Die Schicht, die die anderen benutzt, steht zuerst." },
  titleLayer: { en: "Layers · colour by layer", de: "Schichten · Farbe nach Schicht" },
  titleRole: { en: "Roles · colour by role", de: "Rollen · Farbe nach Rolle" },
  chipLayer: { en: { one: "by layer · {count} layer", other: "by layer · {count} layers" }, de: { one: "nach Schicht · {count} Schicht", other: "nach Schicht · {count} Schichten" } },
  chipRole: { en: { one: "by role · {count} role", other: "by role · {count} roles" }, de: { one: "nach Rolle · {count} Rolle", other: "nach Rolle · {count} Rollen" } },
  namesLayerTitle: { en: "No layer comes from the model: a rule of CodeCivitas read them from the names", de: "Keine Schicht kommt aus dem Modell: Eine Regel von CodeCivitas hat sie aus den Namen gelesen" },
  namesRoleTitle: { en: "No role comes from the model: a rule of CodeCivitas read them from the names", de: "Keine Rolle kommt aus dem Modell: Eine Regel von CodeCivitas hat sie aus den Namen gelesen" },
  providerLayerTitle: {
    en: "The provider derived every layer (a rule or an inference); none is given as a fact",
    de: "Das Analysewerkzeug hat jede Schicht abgeleitet (eine Regel oder ein Schluss); keine ist als Tatsache gegeben",
  },
  providerRoleTitle: {
    en: "The provider derived every role (a rule or an inference); none is given as a fact",
    de: "Das Analysewerkzeug hat jede Rolle abgeleitet (eine Regel oder ein Schluss); keine ist als Tatsache gegeben",
  },
  noneCertain: { en: "none certain", de: "keine sicher" },
  noneCertainLayerTitle: { en: "Every layer is derived, by the provider or from names", de: "Jede Schicht ist abgeleitet, vom Analysewerkzeug oder aus Namen" },
  noneCertainRoleTitle: { en: "Every role is derived, by the provider or from names", de: "Jede Rolle ist abgeleitet, vom Analysewerkzeug oder aus Namen" },
  cardLayer: { en: "Layer: {text}", de: "Schicht: {text}" },
  cardRole: { en: "Role: {text}", de: "Rolle: {text}" },
  cardTest: { en: "A test: tests belong to no layer.", de: "Ein Test: Tests gehören zu keiner Schicht." },
  cardNoLayer: { en: "No layer known: neither the model nor the names say.", de: "Keine Schicht bekannt: Weder das Modell noch die Namen sagen etwas." },
  cardNoRole: { en: "No role known.", de: "Keine Rolle bekannt." },
  onlyCertain: { en: "only certain", de: "nur sichere" },
  onlyCertainTitle: { en: "Only types whose layer the model gives as a fact", de: "Nur Typen, deren Schicht das Modell als Tatsache nennt" },
  tryRole: { en: "Try “by role” in the panel Lenses.", de: "Versuche „Nach Rolle“ im Panel Linsen." },
  tryLayer: { en: "Try “by layer” in the panel Lenses.", de: "Versuche „Nach Schicht“ im Panel Linsen." },
  otherLayers: { en: "other layers", de: "andere Schichten" },
  otherRoles: { en: "other roles", de: "andere Rollen" },
  typesByLayer: { en: { one: "{count} type by layer", other: "{count} types by layer" }, de: { one: "{count} Typ nach Schicht", other: "{count} Typen nach Schicht" } },
  typesByRole: { en: { one: "{count} type by role", other: "{count} types by role" }, de: { one: "{count} Typ nach Rolle", other: "{count} Typen nach Rolle" } },
  colName: { en: "Name", de: "Name" },
  colLayer: { en: "Layer", de: "Schicht" },
  colRole: { en: "Role", de: "Rolle" },
  colOrigin: { en: "Origin", de: "Herkunft" },
  colWhere: { en: "Where", de: "Wo" },
  noCertain: { en: "No type has a certain layer: every one is derived.", de: "Kein Typ hat eine sichere Schicht: Jede ist abgeleitet." },
  noneHasOne: { en: "No type has one.", de: "Kein Typ hat eine." },
  mixedCities: { en: "Cities with more than one layer ({count})", de: "Städte mit mehr als einer Schicht ({count})" },
  colCity: { en: "City", de: "Stadt" },
  colLayers: { en: "Layers", de: "Schichten" },
  colSecond: { en: "Second", de: "Zweite" },
  byLayer: { en: "By layer", de: "Nach Schicht" },
  byRole: { en: "By role", de: "Nach Rolle" },
  commandLayer: { en: "Layers: by layer", de: "Schichten: nach Schicht" },
  commandRole: { en: "Layers: by role", de: "Schichten: nach Rolle" },
  chipNameRole: { en: "Layers · by role", de: "Schichten · nach Rolle" },
  optionLayer: { en: { one: "{count} layer on {assigned} types", other: "{count} layers on {assigned} types" }, de: { one: "{count} Schicht auf {assigned} Typen", other: "{count} Schichten auf {assigned} Typen" } },
  optionRole: { en: { one: "{count} role on {assigned} types", other: "{count} roles on {assigned} types" }, de: { one: "{count} Rolle auf {assigned} Typen", other: "{count} Rollen auf {assigned} Typen" } },
});

const fmt = (n: number) => formatNumber(n);
const ORIGINS: readonly ClassOrigin[] = ["certain", "provider", "names"];

/** The scene's metric when it is one of this lens, else undefined. */
export function layerChoice(metric: LensMetric | null | undefined): LayerMetric | undefined {
  return metric && (LAYER_METRICS as readonly string[]).includes(metric) ? (metric as LayerMetric) : undefined;
}

/** What the lens colours by: the scene's choice, else layers (`lensMetricOf`). */
export function shownLayerMetric(metric: LensMetric | null | undefined): LayerMetric {
  return layerChoice(metric) ?? "layer";
}

export function originOf(c: NodeClass): ClassOrigin {
  return c.certain ? "certain" : c.byNames ? "names" : "provider";
}

/** Words of the origins, for legend, card and list. */
export const ORIGIN_WORDS: Record<ClassOrigin, string> = localTable(() => ({ certain: m("originCertain"), provider: m("originProvider"), names: m("originNames") }));
/** The same, short, for the narrow columns of the list and the legend. */
export const ORIGIN_SHORT: Record<ClassOrigin, string> = localTable(() => ({ certain: m("shortCertain"), provider: m("shortProvider"), names: m("shortNames") }));

/** The package carries entries for the metric (layers, or roles). */
export function hasEntries(city: CityPackage | null, metric: LayerMetric): boolean {
  if (!hasLayers(city)) return false;
  return (metric === "layer" ? city.layerInfo.layers : city.layerInfo.roles).length > 0;
}

/** The colour of a slot as the city shows it: as it is by day, graded at night. */
export function slotSwatch(slot: number, origin: ClassOrigin = "certain", night = false): string {
  const color = classLook(slot, origin).color;
  return night ? rgbHex(nightTone(hexRgb(color))) : color;
}

/**
 * The one origin every building with an entry has, or null when they differ (or there are none). With one origin
 * the city draws no pattern: on every building it would only repeat what the legend says once.
 */
export function sharedOrigin(city: CityPackage | null, metric: LayerMetric): ClassOrigin | null {
  if (!city || !hasEntries(city, metric)) return null;
  const t = layerTotals(city, metric);
  if (t.assigned === 0) return null;
  if (t.certain === t.assigned) return "certain";
  if (t.byNames === t.assigned) return "names";
  if (t.derivedByProvider === t.assigned) return "provider";
  return null;
}

/** "all derived by the provider": the words for a shared origin. */
export function sharedOriginText(origin: ClassOrigin): string {
  return origin === "certain" ? m("allCertain") : m("allOrigin", { origin: ORIGIN_WORDS[origin] });
}

/** A building without a layer, as the city shows it: dimmed. */
export const unknownSwatch = (night: boolean) => (night ? "#2a3039" : "#cfd5db");

// --- the city ----------------------------------------------------------------------------------------------------

const paints = new WeakMap<CityPackage, Map<LayerMetric, RelationPaint>>();

/**
 * Colours and states of the lens: per building its entry with the pattern of its origin, dimmed without one; per
 * district and city the entry most of its own types have. By day. Without entries the city stays as it is.
 */
export function paintLayers(city: CityPackage | null, metric: LayerMetric): RelationPaint {
  if (!city || !hasEntries(city, metric)) return dayPaint();
  let byMetric = paints.get(city);
  if (!byMetric) paints.set(city, (byMetric = new Map()));
  const known = byMetric.get(metric);
  if (known) return known;
  const n = city.nodeCount;
  const base = city.palette.length;
  const palette = [...city.palette];
  for (let slot = 0; slot < CLASS_COLORS.length; slot++) for (const o of ORIGINS) palette.push(classLook(slot, o).color);
  const indexOf = (slot: number, o: ClassOrigin) => base + Math.max(0, Math.min(CLASS_COLORS.length - 1, slot)) * ORIGINS.length + ORIGINS.indexOf(o);
  const colors = Uint16Array.from(city.color);
  const states = new Uint8Array(n);
  // One origin for all: plain colours, the words say it (see the module comment).
  const shared = sharedOrigin(city, metric) !== null;
  // Entries of the direct buildings of each district (and of each city, over all its buildings), for the plates.
  const tally = new Map<number, Map<number, number>>();
  const add = (node: number, slot: number) => {
    let m = tally.get(node);
    if (!m) tally.set(node, (m = new Map()));
    m.set(slot, (m.get(slot) ?? 0) + 1);
  };
  for (let i = 0; i < n; i++) {
    if (city.kind[i] !== NodeKind.Building) continue;
    const c = classOf(city, metric, i);
    if (!c) {
      states[i] = NodeState.Dimmed;
      continue;
    }
    const o = shared ? "certain" : originOf(c);
    colors[i] = indexOf(c.entry.slot, o);
    states[i] = classLook(c.entry.slot, o).state;
    const p = city.parent[i]!;
    if (p > 0) add(p, c.entry.slot);
    for (let q = p; q > 0; q = city.parent[q]!) {
      if (city.kind[q] === NodeKind.City) {
        if (q !== p) add(q, c.entry.slot);
        break;
      }
    }
  }
  for (const [node, m] of tally) {
    let best = -1;
    let most = 0;
    for (const [slot, count] of m) if (count > most || (count === most && slot < best)) [best, most] = [slot, count];
    if (best >= 0) colors[node] = indexOf(best, "certain");
  }
  const paint: RelationPaint = { ...dayPaint(), states, colors, palette };
  byMetric.set(metric, paint);
  return paint;
}

// --- legend ----------------------------------------------------------------------------------------------------

const noneSentence = (metric: LayerMetric) => (metric === "layer" ? m("noneLayer") : m("noneRole"));

/** Which origins occur among the entries of the metric. */
function originsIn(city: CityPackage, metric: LayerMetric): Set<ClassOrigin> {
  const out = new Set<ClassOrigin>();
  for (const r of layerLegend(city, metric)) {
    if (r.kind !== "entry") continue;
    if (r.certain > 0) out.add("certain");
    if (r.derivedByProvider > 0) out.add("provider");
    if (r.byNames > 0) out.add("names");
  }
  return out;
}

/** The samples of the patterns, in a neutral colour: what solid, hatched and dotted mean. */
function patternItems(origins: ReadonlySet<ClassOrigin>, night: boolean): LegendItem[] {
  const grey = night ? "#8d96a1" : "#7d8894";
  const items: LegendItem[] = [];
  if (origins.has("provider")) items.push({ swatch: "hatch-fill", color: grey, text: m("hatchedProvider") });
  if (origins.has("names")) items.push({ swatch: "dots", color: grey, text: m("dottedNames") });
  return items;
}

const INFRASTRUCTURE = LAYER_CANON.findIndex((c) => c.value === "Infrastructure");

/** The package has a layer that reads as Infrastructure: only then does the layer direction say anything. */
export function hasInfrastructure(city: CityPackage | null): boolean {
  return city?.layerInfo?.layers.some((e) => canonicalLayer(String(e.value)) === INFRASTRUCTURE) ?? false;
}

/** The legend line: the entries top down with their counts (at most five), the patterns that occur, and "no layer". */
export function layersLegendLine(city: CityPackage | null, metric: LayerMetric, night = false, style: LayerStyle = "auto"): LegendItem[] {
  if (!city || city.stage !== "full") return [{ swatch: "none", text: m("waitingLine") }];
  if (!hasEntries(city, metric)) return [{ swatch: "none", text: noneSentence(metric) }];
  const rows = layerLegend(city, metric);
  const entries = rows.filter((r) => r.kind === "entry");
  const items: LegendItem[] = entries.slice(0, 5).map((r) => ({ swatch: "box", color: slotSwatch(r.slot, "certain", night), text: `${r.label} ${fmt(r.count)}` }));
  if (entries.length > 5) items.push({ swatch: "none", text: m("more", { count: entries.length - 5 }) });
  const shared = sharedOrigin(city, metric);
  if (shared) items.push({ swatch: "none", text: sharedOriginText(shared) });
  else items.push(...patternItems(originsIn(city, metric), night));
  const unknown = rows.find((r) => r.kind === "unknown");
  if (unknown) items.push({ swatch: "box", color: unknownSwatch(night), text: `${unknown.label} ${fmt(unknown.count)}` });
  // A layer direction other than auto: last, in its short form.
  const direction = metric === "layer" && hasInfrastructure(city) ? layerStyleLegendItem(style) : null;
  if (direction) items.push({ swatch: "none", text: direction.text, line: direction.line });
  return items;
}

/**
 * The whole legend: one row per entry in the order of core (layers top down by project dependencies, roles by
 * size) with count, share and a bar of how sure; no layer and tests; the patterns explained; and the summary.
 */
export function layersKey(city: CityPackage | null, metric: LayerMetric, night = false, style: LayerStyle = "auto"): LensKey {
  const what = metric === "layer" ? m("layers") : m("roles");
  if (!city || city.stage !== "full") return { title: what, rows: [], notes: [m("waiting")] };
  if (!hasEntries(city, metric)) {
    const other: LayerMetric = metric === "layer" ? "role" : "layer";
    const notes = [m("staysAsItIs", { sentence: capital(noneSentence(metric)) })];
    if (hasEntries(city, other)) notes.push(m(other === "layer" ? "byLayerShows" : "byRoleShows", { count: layerTotals(city, other).entries }));
    return { title: what, rows: [], notes };
  }
  const grey = night ? "#8d96a1" : "#7d8894";
  const shared = sharedOrigin(city, metric);
  const rows: KeyRow[] = [];
  for (const r of layerLegend(city, metric)) {
    if (r.kind !== "entry") {
      rows.push({ swatch: "box", color: unknownSwatch(night), label: r.label, count: r.count, share: r.share, title: r.kind === "tests" ? m("testsTitle") : m("unknownTitle") });
      continue;
    }
    const origin = r.certain === r.count ? ORIGIN_SHORT.certain : r.byNames === r.count ? ORIGIN_SHORT.names : r.derivedByProvider === r.count ? ORIGIN_SHORT.provider : m("mixed");
    const part = (count: number, o: ClassOrigin) => ({
      share: r.count > 0 ? count / r.count : 0,
      swatch: (shared || o === "certain" ? "box" : o === "provider" ? "hatch-fill" : "dots") as LegendItem["swatch"],
      color: slotSwatch(r.slot, shared ? "certain" : o, night),
      title: `${fmt(count)} ${ORIGIN_WORDS[o]}`,
    });
    rows.push({
      swatch: "box",
      color: slotSwatch(r.slot, "certain", night),
      label: r.label,
      detail: origin,
      count: r.count,
      share: r.share,
      parts: [part(r.certain, "certain"), part(r.derivedByProvider, "provider"), part(r.byNames, "names")].filter((p) => p.share > 0),
      title: m("rowTitle", { label: r.label, amount: countText(r.count, r.share), certain: r.certain, provider: r.derivedByProvider, names: r.byNames }),
    });
  }
  if (!shared) {
    const occur = originsIn(city, metric);
    if (occur.has("certain")) rows.push({ swatch: "box", color: grey, label: m("solid"), detail: m("solidDetail"), explain: true });
    if (occur.has("provider")) rows.push({ swatch: "hatch-fill", color: grey, label: m("hatched"), detail: m("hatchedDetail"), explain: true });
    if (occur.has("names")) rows.push({ swatch: "dots", color: slotSwatch(8, "names", night), label: m("dotted"), detail: m("dottedDetail"), explain: true });
  }
  const notes = [`${capital(layerSummaryText(layerTotals(city, metric)))}.`];
  if (shared && shared !== "certain") notes.push(m(metric === "layer" ? "sharedLayer" : "sharedRole", { origin: ORIGIN_WORDS[shared] }));
  if (metric === "layer") notes.push(m("topDown"));
  const styleNote = metric === "layer" && hasInfrastructure(city) ? layerStyleKeyNote(style) : null;
  if (styleNote) notes.push(styleNote);
  if (metric === "layer" && city.layerInfo?.layers.some((e) => e.byNames > 0)) notes.push(...ruleLimits(city.layerInfo?.rule.limits ?? []));
  return { title: metric === "layer" ? m("titleLayer") : m("titleRole"), rows, notes };
}

/** Chips of the filter bar: what the lens colours by, and how sure. */
export function layersChips(city: CityPackage | null, metric: LayerMetric): { text: string; title: string }[] {
  if (!city || city.stage !== "full") return [];
  const layer = metric === "layer";
  if (!hasEntries(city, metric)) return [{ text: layer ? m("noneLayerShort") : m("noneRoleShort"), title: capital(noneSentence(metric)) }];
  const t = layerTotals(city, metric);
  const chips = [{ text: m(layer ? "chipLayer" : "chipRole", { count: t.entries }), title: capital(layerSummaryText(t)) }];
  const shared = sharedOrigin(city, metric);
  if (shared === "names") chips.push({ text: sharedOriginText(shared), title: m(layer ? "namesLayerTitle" : "namesRoleTitle") });
  else if (shared === "provider") chips.push({ text: sharedOriginText(shared), title: m(layer ? "providerLayerTitle" : "providerRoleTitle") });
  else if (shared === null && t.assigned > 0 && t.certain === 0) chips.push({ text: m("noneCertain"), title: m(layer ? "noneCertainLayerTitle" : "noneCertainRoleTitle") });
  return chips;
}

// --- card ----------------------------------------------------------------------------------------------------

/** What the card says first: "Domain, derived from names", and the other metric if the package has it. */
export function layersCard(city: CityPackage | null, node: number, metric: LayerMetric): string[] | null {
  if (!city || !hasLayers(city) || city.kind[node] !== NodeKind.Building) return null;
  const lines: string[] = [];
  const text = classText(city, metric, node);
  if (text) lines.push(m(metric === "layer" ? "cardLayer" : "cardRole", { text }));
  else if (metric === "layer" && (city.flags[node]! & Flag.Test) !== 0) lines.push(m("cardTest"));
  else lines.push(metric === "layer" ? m("cardNoLayer") : m("cardNoRole"));
  const other: LayerMetric = metric === "layer" ? "role" : "layer";
  const second = classText(city, other, node);
  if (second) lines.push(m(other === "layer" ? "cardLayer" : "cardRole", { text: second }));
  return lines;
}

// --- list ----------------------------------------------------------------------------------------------------

export interface LayersListState {
  /** Only buildings whose entry is certain. */
  certainOnly: boolean;
}

export const DEFAULT_LAYERS_LIST: LayersListState = Object.freeze({ certainOnly: false }) as LayersListState;

export function toggleLayersList(state: LayersListState, id: string): LayersListState {
  return id === "certain" ? { ...state, certainOnly: !state.certainOnly } : state;
}

/** Lists per package, metric and setting. */
const lists = new WeakMap<CityPackage, Map<string, ListModel>>();

/** How many rows the list has, without building it (the badge of the list on the rail). */
export function layersRowCount(city: CityPackage | null, metric: LayerMetric, state: LayersListState = DEFAULT_LAYERS_LIST): number | null {
  if (!city || city.stage !== "full") return null;
  if (!hasEntries(city, metric)) return 0;
  let n = 0;
  for (let i = 0; i < city.nodeCount; i++) {
    if (city.kind[i] !== NodeKind.Building) continue;
    const c = classOf(city, metric, i);
    if (c && (!state.certainOnly || c.certain)) n++;
  }
  return n;
}

/** The list: buildings by entry (top down), then name; "only certain"; the cities that mix layers below. Kept. */
export function layersRows(city: CityPackage | null, metric: LayerMetric, state: LayersListState = DEFAULT_LAYERS_LIST): ListModel | null {
  if (!city || city.stage !== "full") return null;
  let byKey = lists.get(city);
  if (!byKey) lists.set(city, (byKey = new Map()));
  const key = `${metric}|${state.certainOnly}|${localeVersion()}`;
  let model = byKey.get(key);
  if (!model) byKey.set(key, (model = buildLayersRows(city, metric, state)));
  return model;
}

function buildLayersRows(city: CityPackage, metric: LayerMetric, state: LayersListState): ListModel {
  const chips: ListToggle[] = [{ id: "certain", label: m("onlyCertain"), on: state.certainOnly, title: m("onlyCertainTitle") }];
  if (!hasEntries(city, metric)) return { title: capital(noneSentence(metric)), columns: [], rows: [], chips, empty: metric === "layer" ? m("tryRole") : m("tryLayer") };
  const info = city.layerInfo!;
  const entries = metric === "layer" ? info.layers : info.roles;
  const rows: ListRow[] = [];
  const places = new Map<number, string>();
  const where = (node: number) => {
    const p = city.parent[node]!;
    let s = places.get(p);
    if (s === undefined) places.set(p, (s = placeText(city, node)));
    return s;
  };
  const otherWord = metric === "layer" ? m("otherLayers") : m("otherRoles");
  for (const r of layerRows(city, metric)) {
    if (state.certainOnly && !r.certain) continue;
    const c = classOf(city, metric, r.node)!;
    const e = entries[r.index]!;
    rows.push({
      index: r.node,
      cells: { name: labelOf(city, r.node), where: where(r.node), entry: r.index, origin: ORIGIN_SHORT[originOf(c)] },
      shown: { entry: e.other ? otherWord : e.value },
    });
  }
  const model: ListModel = {
    title: `${m(metric === "layer" ? "typesByLayer" : "typesByRole", { count: rows.length })}${state.certainOnly ? ` · ${m("onlyCertain")}` : ""}`,
    columns: [
      { key: "name", label: m("colName") },
      { key: "entry", label: metric === "layer" ? m("colLayer") : m("colRole") },
      { key: "origin", label: m("colOrigin") },
      { key: "where", label: m("colWhere") },
    ],
    rows,
    chips,
    footer: capital(layerSummaryText(layerTotals(city, metric))),
    ...(rows.length === 0 ? { empty: state.certainOnly ? m("noCertain") : m("noneHasOne") } : {}),
  };
  if (metric === "layer") {
    const { mixed } = layersByCity(city, "layer");
    if (mixed.length > 0) {
      model.sections = [
        {
          title: m("mixedCities", { count: mixed.length }),
          columns: [
            { key: "name", label: m("colCity") },
            { key: "layers", label: m("colLayers") },
            { key: "second", label: m("colSecond"), numeric: true },
          ],
          rows: mixed.map((m) => {
            const total = m.parts.reduce((s, p) => s + p.count, 0);
            const second = Math.round((m.parts[1]!.count / Math.max(1, total)) * 100);
            return {
              index: m.node,
              cells: { name: labelOf(city, m.node), layers: m.parts.slice(0, 4).map((p) => `${info.layers[p.index]?.value ?? "?"} ${fmt(p.count)}`).join(", "), second },
              shown: { second: `${second} %` },
            };
          }),
        },
      ];
    }
  }
  return model;
}

/** "Layers: by role" / "Schichten: nach Rolle": the entry of the command palette that chooses what the lens colours by. */
export function layersCommandLabel(metric: LayerMetric): string {
  return m(metric === "layer" ? "commandLayer" : "commandRole");
}

/** "Layers · by role": the lens chip when the lens colours by role (by layer it carries the plain name of the lens). */
export function layersRoleChipName(): string {
  return m("chipNameRole");
}

/** Switches of the panel Lenses: by layer, by role; one that the package has nothing for is disabled with its reason. */
export function layerOptions(city: CityPackage | null, shown: LayerMetric): { metric: LayerMetric; label: string; on: boolean; available: boolean; title: string }[] {
  return LAYER_METRICS.map((metric) => {
    const available = hasEntries(city, metric);
    const t = city && city.stage === "full" ? layerTotals(city, metric) : null;
    return {
      metric,
      label: metric === "layer" ? m("byLayer") : m("byRole"),
      on: metric === shown,
      available,
      title: available && t ? m(metric === "layer" ? "optionLayer" : "optionRole", { count: t.entries, assigned: t.assigned }) : capital(noneSentence(metric)),
    };
  });
}
