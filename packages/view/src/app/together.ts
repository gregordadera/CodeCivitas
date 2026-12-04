/**
 * "Changed together" in the window: what the card of a building says about the types often committed with it although
 * the analysed code shows no relation (`core/co-change.ts`), and the arcs that show them in the city.
 *
 * The arcs must not read as code relations, so they differ from those in every way the renderer has: dotted, white
 * (no colour of a kind), as wide at one end as at the other (`RenderArc.even`: the pair has no direction) and drawn
 * alone, in place of whatever arcs the lens shows. A label at each partner says the number of common commits.
 *
 * The words never say "depends": it is a hint from the history. While the history is not read, or the model holds no
 * relations, nothing is said here rather than "no partner".
 *
 * No DOM here, tested in Node.
 */

import {
  hostOf,
  NodeKind,
  notCompared,
  partnersOf,
  togetherPeriod,
  type CityChurn,
  type CityPackage,
  type TogetherPartner,
} from "@codecivitas/core";
import { localeTag, messages } from "../i18n/i18n.js";
import { DAT, moreTextDe, NOM_M } from "../i18n/core/more-de.js";
import type { LegendItem } from "../ui/panels.js";
import { NodeState, type ArcLabel, type RenderArc } from "../render/types.js";
import type { RelationPaint } from "./relations.js";

const m = messages("card.together", {
  summary: { en: "Often committed together, no code relation found: {count}", de: "Oft zusammen committet, keine Code-Beziehung gefunden: {count}" },
  title: {
    en: "Types whose files often changed in the same commit although the analysed code shows no direct relation: no reference either way, no DI binding, no implemented or shared base type. Reflection, configuration, strings, markup and other repositories are not seen. A hint from the Git history, not a dependency.",
    de: "Typen, deren Dateien oft im selben Commit geändert wurden, obwohl der analysierte Code keine direkte Beziehung zeigt: kein Verweis in eine der Richtungen, keine DI-Bindung, kein implementierter oder gemeinsamer Basistyp. Reflection, Konfiguration, Zeichenketten, Markup und andere Repositories werden nicht gesehen. Ein Hinweis aus der Git-Historie, keine Abhängigkeit.",
  },
  row: { en: { one: "{name}: {count} commit together", other: "{name}: {count} commits together" }, de: { one: "{name}: {count} gemeinsamer Commit", other: "{name}: {count} gemeinsame Commits" } },
  rowDetail: { en: { one: "Changed in {count} commit here, {other} there", other: "Changed in {count} commits here, {other} there" }, de: { one: "Hier in {count} Commit geändert, dort in {other}", other: "Hier in {count} Commits geändert, dort in {other}" } },
  via: { en: "both have a relation with {name}", de: "beide haben eine Beziehung zu {name}" },
  viaMore: { en: "both have a relation with {name} and {count} more", de: moreTextDe("beide haben eine Beziehung zu {name} und {count} {weitere}", DAT) },
  partial: { en: "relations of one of the two are incomplete: a link may be missing from the analysis", de: "Beziehungen eines der beiden sind unvollständig: Der Analyse kann eine Verbindung fehlen" },
  more: { en: "{count} more", de: moreTextDe("{count} {weitere}", NOM_M) },
  period: { en: "Commits {from} to {to}. A hint, not a dependency.", de: "Commits vom {from} bis {to}. Ein Hinweis, keine Abhängigkeit." },
  show: { en: "Show in city", de: "In der Stadt zeigen" },
  hide: { en: "Hide in city", de: "In der Stadt ausblenden" },
  showTitle: { en: "Dotted white arcs to these types, in place of the code relations", de: "Gepunktete weiße Bögen zu diesen Typen, anstelle der Code-Beziehungen" },
  host: { en: "Changed together: this type shares its file with {name}; the commits of the file are compared there.", de: "Gemeinsam geändert: Dieser Typ teilt seine Datei mit {name}; die Commits der Datei werden dort verglichen." },
  legend: { en: "dotted white: committed together, not a code relation", de: "weiß gepunktet: zusammen committet, keine Code-Beziehung" },
  legendShort: { en: "dotted: committed together", de: "gepunktet: zusammen committet" },
  legendWidth: { en: "thicker: more common commits; the number stands at the partner", de: "dicker: mehr gemeinsame Commits; die Zahl steht beim Partner" },
  label: { en: { one: "{name}: {count} commit together", other: "{name}: {count} commits together" }, de: "{name}: {count}× gemeinsam" },
});

/** Partners listed on the card, and arcs drawn in the city. */
export const TOGETHER_CARD_ROWS = 6;
export const TOGETHER_ARCS_MAX = 12;
/** The colour of the arcs: no colour of a kind of relation, nor of a direction. */
export const TOGETHER_COLOR = "#ffffff";

/** The partners of a building in a history that is this city's; none while it is not read, carried or pending. */
export function togetherPartners(city: CityPackage | null, churn: CityChurn | null, carried: boolean, node: number): TogetherPartner[] {
  if (!city || city.stage !== "full" || !churn || carried || churn.info.state !== "ready") return [];
  if (city.kind[node] !== NodeKind.Building || notCompared(city, node)) return [];
  return partnersOf(churn.together, node);
}

export interface TogetherCardRow {
  node: number;
  text: string;
  /** The commits of both, what both have a relation with, and whether relations are incomplete. */
  detail: string;
  title: string;
}

export interface TogetherCard {
  summary: string;
  title: string;
  rows: TogetherCardRow[];
  more: string | null;
  period: string | null;
}

const day = (iso: string) => new Intl.DateTimeFormat(localeTag(), { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

/** The section of the card; null when there is no partner to name. */
export function togetherCard(city: CityPackage | null, churn: CityChurn | null, carried: boolean, node: number, name: (node: number) => string): TogetherCard | null {
  const partners = togetherPartners(city, churn, carried, node);
  if (partners.length === 0) return null;
  const period = togetherPeriod(churn!.info);
  const rows = partners.slice(0, TOGETHER_CARD_ROWS).map((p): TogetherCardRow => {
    const detail = [
      m("rowDetail", { count: p.own, other: p.other }),
      p.via === undefined ? "" : p.viaCount! > 1 ? m("viaMore", { name: name(p.via), count: p.viaCount! - 1 }) : m("via", { name: name(p.via) }),
      p.partial ? m("partial") : "",
    ]
      .filter((t) => t)
      .join(" · ");
    const text = m("row", { name: name(p.node), count: p.shared });
    return { node: p.node, text, detail, title: `${text}\n${detail}` };
  });
  return {
    summary: m("summary", { count: partners.length }),
    title: m("title"),
    rows,
    more: partners.length > rows.length ? m("more", { count: partners.length - rows.length }) : null,
    period: period ? m("period", { from: day(period.from), to: day(period.to) }) : null,
  };
}

/** The line for a type whose file counts for another type; null otherwise. */
export function togetherHostLine(city: CityPackage | null, churn: CityChurn | null, carried: boolean, node: number, name: (node: number) => string): { node: number; text: string } | null {
  if (!city || !churn || carried || churn.info.state !== "ready" || city.kind[node] !== NodeKind.Building || notCompared(city, node)) return null;
  const host = hostOf(churn.together, node);
  // Only where there is something to see there: a line on every nested type would be noise.
  if (host === null || partnersOf(churn.together, host).length === 0) return null;
  return { node: host, text: m("host", { name: name(host) }) };
}

export const togetherButton = (shown: boolean): { label: string; title: string } => ({ label: shown ? m("hide") : m("show"), title: m("showTitle") });

export const togetherLegend = (): LegendItem[] => [
  { swatch: "dotted", color: TOGETHER_COLOR, text: m("legend"), line: m("legendShort") },
  { swatch: "none", text: m("legendWidth") },
];

const WIDTH_MIN = 3;
const WIDTH_MAX = 7;

/**
 * The city with the partners of one building: the rest dimmed, an arc to each partner and nothing else. Null without
 * partners: the lens then paints as always.
 */
export function paintTogether(city: CityPackage, node: number, partners: readonly TogetherPartner[], name: (node: number) => string): RelationPaint | null {
  const shown = partners.slice(0, TOGETHER_ARCS_MAX);
  if (shown.length === 0) return null;
  const states = new Uint8Array(city.nodeCount);
  for (let i = 1; i < city.nodeCount; i++) states[i] = NodeState.Dimmed;
  const keep = (i: number) => {
    for (let p = i; p >= 0 && states[p] !== 0; p = city.parent[p]!) states[p] = 0;
  };
  keep(node);
  const most = Math.max(...shown.map((p) => p.shared));
  const idOf = (i: number) => city.strings[city.idRef[i]!]!;
  const arcs: RenderArc[] = [];
  const labels: ArcLabel[] = [{ node, text: name(node), color: TOGETHER_COLOR }];
  for (const p of shown) {
    keep(p.node);
    states[p.node] = NodeState.Highlighted;
    arcs.push({
      from: node,
      to: p.node,
      // The renderer needs a relation for its defaults; colour, width, opacity and pattern are all given here.
      arc: { from: idOf(node), to: idOf(p.node), kind: "use", count: p.shared, edges: 0, uncertain: false, distance: 1 },
      color: TOGETHER_COLOR,
      width: WIDTH_MIN + (WIDTH_MAX - WIDTH_MIN) * (p.shared / most),
      opacity: 0.95,
      pattern: "dotted",
      even: true,
    });
    labels.push({ node: p.node, text: m("label", { name: name(p.node), count: p.shared }), color: TOGETHER_COLOR });
  }
  return { mode: "network", daylight: "dusk", states, colors: null, palette: undefined, arcs, labels, incoming: 0, outgoing: 0, truncated: partners.length > shown.length };
}
