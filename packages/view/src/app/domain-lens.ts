/**
 * The lens Domain: which business area is this? Each building in the
 * colour of its domain as the model states it (an author's `<ai domain>` or a rule of the solution's domain map), the
 * plates of districts and cities in their dominant one, and the search by domain. Pure logic without DOM or three.js.
 *
 * Decisions:
 *
 * - **Never guessed.** A type without a domain stays grey; nothing is derived from names or folders (core
 *   `lens-domain.ts`). A model without the part semantics has no lens Domain (the catalog leaves it out), and an agent's
 *   scene that asks for it gets the sentence why.
 * - **Colours by size.** The eight domains with the most types get the eight colours of Okabe and Ito
 *   (`CLASS_COLORS`), largest first, so the same solution keeps its colours; the rest share a neutral colour and the
 *   legend counts them.
 * - **The dominant domain of a district is a share.** A plate whose dominant domain holds at least half of its types is
 *   drawn in its colour, a weaker one paler ("mixed"); the card names the share.
 * - **Author or map** are both decisions of people, drawn alike; the card says which ("stated by its author", "from the
 *   domain map, rule Billing").
 * - **Preview.** While a domain is typed in the zoning plan the lens paints what the map would give
 *   (`DomainRulesAnswer.preview`), so the user sees the result before it is written.
 */

import { NodeKind, type CityPackage, type CodeFacts, type DomainLens, type DomainShare } from "@codecivitas/core";
import { CLASS_COLORS, hexRgb, mixRgb, rgbHex } from "../render/lens-ramp.js";
import { nightTone } from "../render/town-colors.js";
import { NodeState } from "../render/types.js";
import { countText, type KeyRow, type LensKey } from "../ui/lens-key.js";
import type { LegendItem, ListModel, ListRow } from "../ui/panels.js";
import { labelOf, placeText } from "../ui/places.js";
import { formatNumber } from "../ui/number.js";
import { messages } from "../i18n/i18n.js";
import { dayPaint } from "./lens-tiers.js";
import type { RelationPaint } from "./relations.js";
import { factsMissing, type FactInput } from "./fact-lens.js";

const m = messages("lens.domain", {
  none: {
    en: "The analysis says nothing about business domains: it needs AICB 0.5.530.209 or later with the part semantics.",
    de: "Die Analyse sagt nichts über Fachbereiche: Dafür braucht es AICB 0.5.530.209 oder neuer mit dem Teil semantics.",
  },
  noneYet: {
    en: "No type has a domain yet. Give a district or a city one in the build mode (Z), or let the agent write a domain map.",
    de: "Noch hat kein Typ einen Fachbereich. Gib einem Viertel oder einer Stadt einen im Baumodus (Z), oder lass den Agenten eine Fachlichkeits-Karte schreiben.",
  },
  noneYetLine: { en: "no domain known yet", de: "noch kein Fachbereich bekannt" },
  without: { en: "no domain", de: "kein Fachbereich" },
  withoutTitle: { en: "The model gives these types no domain; nothing is guessed.", de: "Das Modell gibt diesen Typen keinen Fachbereich; nichts wird geraten." },
  otherDomains: { en: { one: "{count} other domain", other: "{count} other domains" }, de: { one: "{count} weiterer Fachbereich", other: "{count} weitere Fachbereiche" } },
  title: { en: "Domains", de: "Fachbereiche" },
  noteSource: {
    en: "A domain is what the model states: an author's tag in the code, or a rule of the solution's domain map (<Solution>.aicb.json). Nothing is derived from names or folders.",
    de: "Ein Fachbereich ist, was das Modell angibt: eine Angabe des Autors im Code oder eine Regel der Fachlichkeits-Karte der Solution (<Solution>.aicb.json). Nichts wird aus Namen oder Ordnern abgeleitet.",
  },
  notePlates: {
    en: "Districts and cities show their dominant domain; paler where it holds less than half of their types.",
    de: "Viertel und Städte zeigen ihren vorherrschenden Fachbereich; blasser, wo er weniger als die Hälfte ihrer Typen umfasst.",
  },
  noteRules: { en: { one: "The domain map has {count} rule. Change it in the build mode (Z).", other: "The domain map has {count} rules. Change them in the build mode (Z)." }, de: { one: "Die Fachlichkeits-Karte hat {count} Regel. Ändern im Baumodus (Z).", other: "Die Fachlichkeits-Karte hat {count} Regeln. Ändern im Baumodus (Z)." } },
  noteNoMap: { en: "The solution has no domain map yet. Give districts a domain in the build mode (Z).", de: "Die Solution hat noch keine Fachlichkeits-Karte. Gib Vierteln einen Fachbereich im Baumodus (Z)." },
  noteStatedNone: { en: { one: "{count} type: its author stated that it has none.", other: "{count} types: their authors stated that they have none." }, de: { one: "{count} Typ: Laut seinem Autor hat er keinen.", other: "{count} Typen: Laut ihren Autoren haben sie keinen." } },
  preview: { en: "Preview of the domains typed in the build mode: not saved yet", de: "Vorschau der Fachbereiche aus dem Baumodus: noch nicht gespeichert" },
  cardDomain: { en: "Domain: {value}", de: "Fachbereich: {value}" },
  fromRule: { en: "from the domain map, rule {rule}", de: "aus der Fachlichkeits-Karte, Regel {rule}" },
  fromMap: { en: "from the domain map", de: "aus der Fachlichkeits-Karte" },
  fromAuthor: { en: "stated by its author", de: "vom Autor angegeben" },
  fromOther: { en: "source: {source}", de: "Quelle: {source}" },
  cardNone: { en: "No domain: the model gives none (nothing is guessed).", de: "Kein Fachbereich: Das Modell gibt keinen an (nichts wird geraten)." },
  cardStatedNone: { en: "No domain: its author stated that it has none.", de: "Kein Fachbereich: Laut seinem Autor hat er keinen." },
  cardShare: { en: { one: "Domain: {value} (its only type)", other: "Domain: {value}, {percent} % of its {count} types" }, de: { one: "Fachbereich: {value} (sein einziger Typ)", other: "Fachbereich: {value}, {percent} % seiner {count} Typen" } },
  cardAlso: { en: "also {values}", de: "außerdem {values}" },
  cardPlaceNone: { en: { one: "Its only type has no domain.", other: "None of its {count} types has a domain." }, de: { one: "Sein einziger Typ hat keinen Fachbereich.", other: "Keiner seiner {count} Typen hat einen Fachbereich." } },
  cardWithout: { en: "{count} without a domain", de: "{count} ohne Fachbereich" },
  cardPreview: { en: "With the drafts: {value}", de: "Mit den Entwürfen: {value}" },
  cardPreviewNone: { en: "With the drafts: no domain", de: "Mit den Entwürfen: kein Fachbereich" },
  hoverNone: { en: "no domain", de: "kein Fachbereich" },
  colDomain: { en: "Domain", de: "Fachbereich" },
  colTypes: { en: "Types", de: "Typen" },
  colDistricts: { en: "Districts led", de: "Viertel geführt" },
  colPlace: { en: "District", de: "Viertel" },
  colShare: { en: "Share %", de: "Anteil %" },
  colCity: { en: "City", de: "Stadt" },
  tabDomains: { en: "Domains", de: "Fachbereiche" },
  tabDistricts: { en: "Districts", de: "Viertel" },
  tabDomainsTitle: { en: "Each domain with its types; a click selects them", de: "Jeder Fachbereich mit seinen Typen; ein Klick wählt sie aus" },
  tabDistrictsTitle: { en: "Each district with its dominant domain", de: "Jedes Viertel mit seinem vorherrschenden Fachbereich" },
  listTitle: { en: { one: "{count} domain over {types} types", other: "{count} domains over {types} types" }, de: { one: "{count} Fachbereich über {types} Typen", other: "{count} Fachbereiche über {types} Typen" } },
  listDistricts: { en: "Districts by their dominant domain", de: "Viertel nach ihrem vorherrschenden Fachbereich" },
  footer: { en: "{typed} of {types} types with a domain", de: "{typed} von {types} Typen mit Fachbereich" },
  chipCount: { en: { one: "{count} domain", other: "{count} domains" }, de: { one: "{count} Fachbereich", other: "{count} Fachbereiche" } },
  chipTyped: { en: "{percent} % of types", de: "{percent} % der Typen" },
  chipTypedTitle: {
    en: { one: "{count} of {types} types has a domain; the others stay grey", other: "{count} of {types} types have a domain; the others stay grey" },
    de: { one: "{count} von {types} Typen hat einen Fachbereich; die anderen bleiben grau", other: "{count} von {types} Typen haben einen Fachbereich; die anderen bleiben grau" },
  },
  chipPreview: { en: "preview", de: "Vorschau" },
  chipPreviewTitle: { en: "The city shows what the domains typed in the build mode would give; nothing is saved yet", de: "Die Stadt zeigt, was die im Baumodus eingetragenen Fachbereiche ergäben; noch ist nichts gespeichert" },
  searchHit: { en: "domain {value}", de: "Fachbereich {value}" },
});

/** Domains with a colour of their own; the rest share `OTHER_SLOT`. */
export const DOMAIN_COLORS_MAX = 8;
const OTHER_SLOT = 8;
/** Below this share of its types a dominant domain is drawn paler on its plate. */
export const DOMINANT_SHARE = 0.5;
const PALE = 0.45;

const fmt = (n: number) => formatNumber(n);

/** A domain per type for the lens: the model's, or the preview of the build plan over it. */
export interface DomainView {
  /** Per type ID its domain. */
  byType: ReadonlyMap<string, string>;
  /** Domains most types first, with their counts. */
  values: { value: string; types: number }[];
  /** The colour slot of each domain (0 to 7, the rest 8). */
  slot: ReadonlyMap<string, number>;
  preview: boolean;
}

const views = new WeakMap<object, DomainView>();

/** The domains the lens draws: those of the model, or with `preview` (type ID → domain) what the build plan would give. */
export function domainView(lens: DomainLens, preview: Readonly<Record<string, string>> | null = null): DomainView {
  const key = preview ?? lens;
  const known = views.get(key);
  if (known) return known;
  const byType = new Map<string, string>();
  for (const [id, d] of Object.entries(lens.byType)) {
    // The preview covers the types the map reaches; an author's tag wins and stays.
    if (preview === null || d.source === "explicit") byType.set(id, d.value);
  }
  if (preview) for (const [id, value] of Object.entries(preview)) if (!byType.has(id)) byType.set(id, value);
  const tally = new Map<string, number>();
  for (const v of byType.values()) tally.set(v, (tally.get(v) ?? 0) + 1);
  const values = [...tally].map(([value, types]) => ({ value, types })).sort((a, b) => b.types - a.types || (a.value < b.value ? -1 : a.value > b.value ? 1 : 0));
  const slot = new Map(values.map((v, k) => [v.value, k < DOMAIN_COLORS_MAX ? k : OTHER_SLOT] as const));
  const view: DomainView = { byType, values, slot, preview: preview !== null };
  views.set(key, view);
  return view;
}

/** The colour of a domain slot; paler for a weak dominant domain; toned for the night in the legend. */
export function domainColor(slot: number, pale = false, night = false): string {
  let rgb = hexRgb(CLASS_COLORS[Math.max(0, Math.min(CLASS_COLORS.length - 1, slot))]!);
  if (pale) rgb = mixRgb(rgb, [255, 255, 255], PALE);
  return rgbHex(night ? nightTone(rgb) : rgb);
}

/** Why the lens has nothing to show; null when it has. */
export function domainMissing(input: FactInput): string | null {
  const missing = factsMissing(input);
  if (missing) return missing;
  const d = input.facts!.domain;
  if (!d) return m("none");
  return null;
}

/** Paints per lens data (the model's domains) or per preview answer. */
const paints = new WeakMap<CityPackage, WeakMap<object, RelationPaint>>();

/**
 * Buildings in the colour of their domain, the plates of districts and cities in their dominant one; buildings
 * without a domain dimmed. In daylight, as the lens Layers: it says what something is, not where it is wrong.
 */
export function paintDomain(input: FactInput, preview: Readonly<Record<string, string>> | null = null): RelationPaint {
  const { city, facts } = input;
  if (domainMissing(input) || !city) return dayPaint();
  const lens = facts!.domain!;
  const view = domainView(lens, preview);
  if (view.byType.size === 0) return dayPaint();
  const key: object = preview ?? lens;
  let byCity = paints.get(city);
  if (!byCity) paints.set(city, (byCity = new WeakMap()));
  const known = byCity.get(key);
  if (known) return known;
  const n = city.nodeCount;
  const palette = [...city.palette];
  const base = palette.length;
  for (let s = 0; s <= OTHER_SLOT; s++) palette.push(domainColor(s), domainColor(s, true));
  const index = (slot: number, pale: boolean) => base + slot * 2 + (pale ? 1 : 0);
  const colors = Uint16Array.from(city.color);
  const states = new Uint8Array(n);
  // Per district and city node: types per domain (the plate's own tally; districts count what lies in and below them).
  const plates = new Map<number, Map<string, number>>();
  const totals = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    if (city.kind[i] !== NodeKind.Building) continue;
    const id = city.strings[city.idRef[i]!]!;
    const value = view.byType.get(id);
    for (let q = city.parent[i]!; q > 0; q = city.parent[q]!) {
      const kind = city.kind[q];
      if (kind !== NodeKind.District && kind !== NodeKind.City) continue;
      totals.set(q, (totals.get(q) ?? 0) + 1);
      if (value === undefined) continue;
      let t = plates.get(q);
      if (!t) plates.set(q, (t = new Map()));
      t.set(value, (t.get(value) ?? 0) + 1);
    }
    if (value === undefined) {
      states[i] = NodeState.Dimmed;
      continue;
    }
    colors[i] = index(view.slot.get(value) ?? OTHER_SLOT, false);
  }
  for (const [node, tally] of plates) {
    let best: string | null = null;
    let most = 0;
    for (const [value, count] of tally) if (count > most || (count === most && best !== null && value < best)) [best, most] = [value, count];
    if (best === null) continue;
    const share = most / (totals.get(node) ?? most);
    colors[node] = index(view.slot.get(best) ?? OTHER_SLOT, share < DOMINANT_SHARE);
  }
  const paint: RelationPaint = { ...dayPaint(), states, colors, palette };
  byCity.set(key, paint);
  return paint;
}

/** The legend line: the largest domains with their counts, the rest, the types without one. */
export function domainLegend(input: FactInput, night = false, preview: Readonly<Record<string, string>> | null = null): LegendItem[] {
  const missing = domainMissing(input);
  if (missing) return [{ swatch: "none", text: missing }];
  const view = domainView(input.facts!.domain!, preview);
  if (view.byType.size === 0) return [{ swatch: "none", text: m("noneYetLine"), line: m("noneYetLine") }];
  const items: LegendItem[] = [];
  if (view.preview) items.push({ swatch: "none", text: m("preview") });
  for (const v of view.values.slice(0, 5)) items.push({ swatch: "box", color: domainColor(view.slot.get(v.value) ?? OTHER_SLOT, false, night), text: `${v.value} ${fmt(v.types)}` });
  if (view.values.length > 5) items.push({ swatch: "none", text: m("otherDomains", { count: view.values.length - 5 }) });
  const types = buildingCount(input.city!);
  const without = types - countBuilt(input, view);
  if (without > 0) items.push({ swatch: "outline", text: `${m("without")} ${fmt(without)}` });
  return items;
}

/** Buildings of the city that are types (every building). */
function buildingCount(city: CityPackage): number {
  let n = 0;
  for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.Building) n++;
  return n;
}

/** Buildings in the city with a domain of the view. */
function countBuilt(input: FactInput, view: DomainView): number {
  let n = 0;
  for (const id of view.byType.keys()) if (input.indexOf(id) !== undefined) n++;
  return n;
}

/** The whole legend: every domain with its count and share, the rest, and where the domains come from. */
export function domainKey(input: FactInput, night = false, preview: Readonly<Record<string, string>> | null = null): LensKey {
  const missing = domainMissing(input);
  if (missing) return { title: m("title"), rows: [], notes: [missing] };
  const d = input.facts!.domain!;
  const view = domainView(d, preview);
  const notes: string[] = [];
  if (view.byType.size === 0) notes.push(m("noneYet"));
  const types = buildingCount(input.city!);
  const rows: KeyRow[] = view.values.map((v) => ({
    swatch: "box",
    color: domainColor(view.slot.get(v.value) ?? OTHER_SLOT, false, night),
    label: v.value,
    count: v.types,
    share: types > 0 ? v.types / types : 0,
    title: `${v.value}: ${countText(v.types, types > 0 ? v.types / types : 0)}`,
  }));
  const without = types - countBuilt(input, view);
  if (view.byType.size > 0 && without > 0) rows.push({ swatch: "outline", label: m("without"), count: without, share: types > 0 ? without / types : 0, title: m("withoutTitle") });
  if (view.preview) notes.push(m("preview"));
  notes.push(m("noteSource"), m("notePlates"));
  if (d.rules && d.rules.length > 0) notes.push(m("noteRules", { count: d.rules.length }));
  else if (d.rules && view.byType.size > 0) notes.push(m("noteNoMap"));
  if (d.explicitlyNone.length > 0) notes.push(m("noteStatedNone", { count: d.explicitlyNone.length }));
  return { title: m("title"), rows, notes };
}

/** The share of a district or city by the view (the model's, or the preview recounted over its buildings). */
function shareOf(input: FactInput, view: DomainView, node: number): DomainShare | null {
  const city = input.city!;
  const id = city.strings[city.idRef[node]!]!;
  const d = input.facts!.domain!;
  if (!view.preview) return city.kind[node] === NodeKind.City ? (d.cities[id] ?? null) : (d.districts[id] ?? null);
  const tally = new Map<string, number>();
  let types = 0;
  for (let i = 0; i < city.nodeCount; i++) {
    if (city.kind[i] !== NodeKind.Building) continue;
    let inside = false;
    for (let q = city.parent[i]!; q > 0; q = city.parent[q]!) if (q === node) inside = true;
    if (!inside) continue;
    types++;
    const v = view.byType.get(city.strings[city.idRef[i]!]!);
    if (v !== undefined) tally.set(v, (tally.get(v) ?? 0) + 1);
  }
  const values = [...tally].map(([value, types]) => ({ value, types })).sort((a, b) => b.types - a.types || (a.value < b.value ? -1 : 1));
  const withDomain = values.reduce((s, v) => s + v.types, 0);
  return { dominant: values[0]?.value ?? null, share: values[0] && types > 0 ? values[0].types / types : 0, withDomain, types, values };
}

/** What the card says first: the domain and where it comes from; for a district or city its dominant one and the share. */
export function domainCard(input: FactInput, node: number, preview: Readonly<Record<string, string>> | null = null): string[] | null {
  if (domainMissing(input) || !input.city) return null;
  const city = input.city;
  const d = input.facts!.domain!;
  const id = city.strings[city.idRef[node]!]!;
  const kind = city.kind[node];
  if (kind === NodeKind.Building) {
    const t = d.byType[id];
    const lines: string[] = [];
    if (t) lines.push(`${m("cardDomain", { value: t.value })} (${t.source === "rule" ? (t.rule ? m("fromRule", { rule: t.rule }) : m("fromMap")) : t.source === "explicit" ? m("fromAuthor") : m("fromOther", { source: t.source })})`);
    else lines.push(d.explicitlyNone.includes(id) ? m("cardStatedNone") : m("cardNone"));
    if (preview && t?.source !== "explicit") {
      const next = preview[id];
      if ((next ?? null) !== (t?.value ?? null)) lines.push(next ? m("cardPreview", { value: next }) : m("cardPreviewNone"));
    }
    return lines;
  }
  if (kind !== NodeKind.District && kind !== NodeKind.City) return null;
  const view = domainView(d, preview);
  const s = shareOf(input, view, node);
  if (!s || s.types === 0) return null;
  if (s.dominant === null) return [m("cardPlaceNone", { count: s.types })];
  const lines = [m("cardShare", { value: s.dominant, percent: Math.round(s.share * 100), count: s.types })];
  const also = s.values.slice(1, 4).map((v) => `${v.value} ${fmt(v.types)}`);
  if (also.length > 0) lines.push(m("cardAlso", { values: also.join(", ") }));
  if (s.types > s.withDomain) lines.push(m("cardWithout", { count: s.types - s.withDomain }));
  return lines;
}

/** The word under the pointer: the domain, or "no domain". */
export function domainHover(input: FactInput, node: number, preview: Readonly<Record<string, string>> | null = null): string | null {
  if (domainMissing(input) || !input.city) return null;
  const view = domainView(input.facts!.domain!, preview);
  return view.byType.get(input.city.strings[input.city.idRef[node]!]!) ?? m("hoverNone");
}

/** The chips of the filter bar: how many domains, and how many types have one. */
export function domainChips(input: FactInput, preview: Readonly<Record<string, string>> | null = null): { text: string; title: string }[] {
  const missing = domainMissing(input);
  if (missing) return [];
  const view = domainView(input.facts!.domain!, preview);
  const types = buildingCount(input.city!);
  const typed = countBuilt(input, view);
  // No domain yet: the legend says so once; "0 domains · 0 %" would only repeat it.
  if (view.values.length === 0 && !view.preview) return [];
  const chips = [
    { text: m("chipCount", { count: view.values.length }), title: m("noteSource") },
    { text: m("chipTyped", { percent: types > 0 ? Math.round((typed / types) * 100) : 0 }), title: m("chipTypedTitle", { count: typed, types }) },
  ];
  if (view.preview) chips.push({ text: m("chipPreview"), title: m("chipPreviewTitle") });
  return chips;
}

export type DomainListTab = "domains" | "districts";

/** The list: the domains with their buildings (a click selects them), or the districts by their dominant domain. */
export function domainList(input: FactInput, tab: DomainListTab = "domains", preview: Readonly<Record<string, string>> | null = null): ListModel | null {
  if (domainMissing(input) || !input.city) return null;
  const city = input.city;
  const d = input.facts!.domain!;
  const view = domainView(d, preview);
  const tabs = [
    { id: "domains", label: m("tabDomains"), on: tab === "domains", title: m("tabDomainsTitle") },
    { id: "districts", label: m("tabDistricts"), on: tab === "districts", title: m("tabDistrictsTitle") },
  ];
  const types = buildingCount(city);
  const typed = countBuilt(input, view);
  if (tab === "districts") {
    const rows: ListRow[] = [];
    for (const [id, s] of Object.entries(d.districts)) {
      const node = input.indexOf(id);
      if (node === undefined || s.dominant === null || city.kind[node] !== NodeKind.District) continue;
      rows.push({ index: node, cells: { place: labelOf(city, node), city: placeText(city, node), domain: s.dominant, share: Math.round(s.share * 100), types: s.types } });
    }
    rows.sort((a, b) => (b.cells.types as number) - (a.cells.types as number));
    return {
      title: m("listDistricts"),
      columns: [
        { key: "place", label: m("colPlace") },
        { key: "city", label: m("colCity") },
        { key: "domain", label: m("colDomain") },
        { key: "share", label: m("colShare"), numeric: true },
        { key: "types", label: m("colTypes"), numeric: true },
      ],
      rows,
      tabs,
      footer: m("footer", { typed, types }),
      ...(rows.length === 0 ? { empty: m("noneYet") } : {}),
    };
  }
  const nodesOf = new Map<string, number[]>();
  for (const [id, value] of view.byType) {
    const node = input.indexOf(id);
    if (node === undefined) continue;
    let list = nodesOf.get(value);
    if (!list) nodesOf.set(value, (list = []));
    list.push(node);
  }
  const led = new Map<string, number>();
  for (const s of Object.values(d.districts)) if (s.dominant !== null && s.share >= DOMINANT_SHARE) led.set(s.dominant, (led.get(s.dominant) ?? 0) + 1);
  const rows: ListRow[] = view.values.map((v) => {
    const nodes = nodesOf.get(v.value) ?? [];
    return { index: nodes[0] ?? null, members: nodes, cells: { domain: v.value, types: v.types, districts: view.preview ? "" : (led.get(v.value) ?? 0) } };
  });
  return {
    title: m("listTitle", { count: view.values.length, types: typed }),
    columns: [
      { key: "domain", label: m("colDomain") },
      { key: "types", label: m("colTypes"), numeric: true },
      { key: "districts", label: m("colDistricts"), numeric: true },
    ],
    rows,
    tabs,
    footer: m("footer", { typed, types }),
    ...(rows.length === 0 ? { empty: m("noneYet") } : {}),
  };
}

/** A domain that matches a search: its name and the buildings that carry it. */
export interface DomainHit {
  value: string;
  nodes: number[];
  /** "domain Billing" for the result list. */
  label: string;
}

/**
 * The domains whose name contains the query (case does not matter), most types first, with their buildings. Empty
 * for a query of less than two characters or without domains.
 */
export function searchDomains(facts: CodeFacts | null, query: string, indexOf: (id: string) => number | undefined, limit = 5): DomainHit[] {
  const d = facts?.domain;
  // "domain:Billing" (or "fachbereich:…") asks for the domain alone; a bare word finds it too.
  const q = query
    .trim()
    .toLocaleLowerCase()
    .replace(/^(domain|fachbereich):\s*/, "");
  if (!d || q.length < 2) return [];
  const want = new Map<string, number[]>();
  for (const v of d.values) if (v.value.toLocaleLowerCase().includes(q)) want.set(v.value, []);
  if (want.size === 0) return [];
  for (const [id, t] of Object.entries(d.byType)) {
    const list = want.get(t.value);
    const node = list ? indexOf(id) : undefined;
    if (list && node !== undefined) list.push(node);
  }
  return [...want]
    .filter(([, nodes]) => nodes.length > 0)
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, limit)
    .map(([value, nodes]) => ({ value, nodes, label: m("searchHit", { value }) }));
}
