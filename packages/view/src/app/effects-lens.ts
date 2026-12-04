/**
 * The lens Effects (AICB 0.5.530.215): what each building touches
 * outside the code, by its own code or only through the code it calls, and the ways the effects flow. The data come
 * from the server (`CodeFacts.effects`, core `lens-effects.ts`). Pure logic without DOM or three.js.
 *
 * Decisions:
 *
 * - **Six stages, never folded.** Own code causes the token: filled in the token's colour. Only through calls: the
 *   token's colour paled and dotted (the renderer has no outline of a building, so the pattern stands for it; the
 *   legend says "only through calls"). Only unclassified outside calls (`unknown`): a stage and colour of its own, never
 *   a known token. Analysed without the token: dark. Pure: clear. Not analysed: hatched grey, never clear, so "not
 *   analysed" never looks like "pure".
 * - **The metric is the filter** (`scene.metric`: `effects` for every token, or one token). With every token a building
 *   takes the heaviest one it carries (a database before a log line). `logging` are the street lamps: lit where a log
 *   is written, dark alleys where analysed code writes none.
 * - **Ways with the token's colour**: from a building that gets a token only through calls to the one it calls that
 *   carries it. Around the selection all of its ways, else the busiest `WAYS_SHOWN`.
 * - **The sources** (buildings that cause effects, those many others draw from first) are the list; their biggest
 *   carry a sign. The card of a building that gets a token only through calls names the chain to its cause.
 */

import {
  Flag,
  NodeKind,
  byEffectRank,
  effectStage,
  effectWaysFor,
  type CityPackage,
  type EffectStage,
  type EffectsFacts,
  type Arc,
  type LensMetric,
  type TypeDetails,
} from "@codecivitas/core";
import { NodeState, type ArcLabel, type RenderArc } from "../render/types.js";
import type { KeyRow, LensKey } from "../ui/lens-key.js";
import type { LegendItem, ListModel, ListRow } from "../ui/panels.js";
import { labelOf, placeText } from "../ui/places.js";
import { formatNumber } from "../ui/number.js";
import { formatList, localeVersion, messages } from "../i18n/i18n.js";
import { dayPaint } from "./lens-tiers.js";
import type { RelationPaint } from "./relations.js";
import { factsMissing, type FactInput } from "./fact-lens.js";
import type { FloorClass } from "./floors.js";
import type { Floor } from "../ui/code.js";

const m = messages("lens.effects", {
  title: { en: "Effects", de: "Wirkungen" },
  olderServer: { en: "This server sends no effects yet: it is older than the window. Update CodeCivitas.", de: "Dieser Server sendet noch keine Wirkungen: Er ist älter als das Fenster. CodeCivitas aktualisieren." },
  none: {
    en: "The analysis carries no effects: it needs AICB 0.5.530.215 or later with the part effects.",
    de: "Die Analyse enthält keine Wirkungen: Dafür braucht es AICB 0.5.530.215 oder neuer mit dem Teil effects.",
  },
  all: { en: "All effects", de: "Alle Wirkungen" },
  tok_database: { en: "database", de: "Datenbank" },
  tok_network: { en: "network", de: "Netzwerk" },
  tok_io: { en: "files and I/O", de: "Dateien und E/A" },
  tok_messaging: { en: "messaging", de: "Nachrichten" },
  tok_cache: { en: "cache", de: "Cache" },
  tok_serialization: { en: "serialization", de: "Serialisierung" },
  tok_logging: { en: "street lamps (logging)", de: "Straßenlaternen (Logging)" },
  tok_unknown: { en: "unclassified outside calls", de: "unklassifizierte Aufrufe nach außen" },
  direct: { en: "own code", de: "eigener Code" },
  throughCalls: { en: "only through calls", de: "nur über Aufrufe" },
  unclassified: { en: "only unclassified outside calls", de: "nur unklassifizierte Aufrufe nach außen" },
  without: { en: "analysed, without it", de: "analysiert, ohne" },
  withoutLamps: { en: "dark alley: analysed, writes no log", de: "dunkle Gasse: analysiert, schreibt kein Log" },
  pure: { en: "pure: touches nothing outside", de: "rein: berührt nichts außerhalb" },
  notAnalysed: { en: "not analysed (says nothing)", de: "nicht analysiert (sagt nichts)" },
  notAnalysedNote: {
    en: "Not analysed is not pure: a building whose members carry no body (fields, auto-properties, interfaces) says nothing about its effects. It is hatched, never clear.",
    de: "Nicht analysiert heißt nicht rein: Ein Gebäude, dessen Member keinen Rumpf haben (Felder, Auto-Properties, Schnittstellen), sagt nichts über seine Wirkungen. Es ist schraffiert, nie klar.",
  },
  throughNote: {
    en: "Paled and dotted: the token reaches the building only through the code it calls; filled: its own code causes it.",
    de: "Blass und gepunktet: Das Token erreicht das Gebäude nur über den Code, den es aufruft; gefüllt: sein eigener Code verursacht es.",
  },
  unknownNote: {
    en: "Unclassified: an outside call no rule of the analysis classifies. Its own stage, never a known token.",
    de: "Unklassifiziert: ein Aufruf nach außen, den keine Regel der Analyse einordnet. Eine eigene Stufe, nie ein bekanntes Token.",
  },
  lampsNote: {
    en: "Street lamps: buildings that write a log are lit; analysed ones that write none are dark alleys.",
    de: "Straßenlaternen: Gebäude, die ein Log schreiben, leuchten; analysierte, die keines schreiben, sind dunkle Gassen.",
  },
  leadNote: { en: "A building with several tokens shows the heaviest: database, network, files, messaging, cache, serialization, logging.", de: "Ein Gebäude mit mehreren Token zeigt das schwerste: Datenbank, Netzwerk, Dateien, Nachrichten, Cache, Serialisierung, Logging." },
  waysMember: { en: { one: "{count} way of calls carries effects (from member calls).", other: "{count} ways of calls carry effects (from member calls)." }, de: { one: "{count} Weg von Aufrufen trägt Wirkungen (aus Member-Aufrufen).", other: "{count} Wege von Aufrufen tragen Wirkungen (aus Member-Aufrufen)." } },
  waysType: { en: { one: "{count} way carries effects (from type relations, coarse).", other: "{count} ways carry effects (from type relations, coarse)." }, de: { one: "{count} Weg trägt Wirkungen (aus Typbeziehungen, grob).", other: "{count} Wege tragen Wirkungen (aus Typbeziehungen, grob)." } },
  waysNone: { en: "No ways: the model has no call relations.", de: "Keine Wege: Das Modell hat keine Aufrufbeziehungen." },
  waysDrawn: { en: "Without a selection the busiest {drawn} from production code are drawn; select a building for all of its.", de: "Ohne Auswahl sind die {drawn} meistbefahrenen aus dem Produktivcode gezeichnet; ein Gebäude wählen für alle seine." },
  way: { en: "way of an effect", de: "Weg einer Wirkung" },
  limits: { en: "Limits of the analysis: {list}", de: "Grenzen der Analyse: {list}" },
  sign: { en: { one: "{token} · {count} draws on it", other: "{token} · {count} draw on it" }, de: { one: "{token} · {count} greift zu", other: "{token} · {count} greifen zu" } },
  cardOwn: { en: "Effects: {list}.", de: "Wirkungen: {list}." },
  cardThrough: { en: "Only through calls: {list}.", de: "Nur über Aufrufe: {list}." },
  cardPure: { en: "Effects: pure, touches nothing outside.", de: "Wirkungen: rein, berührt nichts außerhalb." },
  cardNotAnalysed: { en: "Effects: not analysed (that says nothing about its effects).", de: "Wirkungen: nicht analysiert (das sagt nichts über seine Wirkungen)." },
  cardMembers: { en: "Members: {analysed} analysed ({pure} pure), {not} not analysed.", de: "Member: {analysed} analysiert ({pure} rein), {not} nicht analysiert." },
  cardTrail: { en: "{token} comes through: {chain}", de: "{token} kommt über: {chain}" },
  unitEnd: { en: "through a unit of the type (static initialization or constructor)", de: "über eine Einheit des Typs (statische Initialisierung oder Konstruktor)" },
  cardPlace: { en: "Here: {direct} with own effects, {through} only through calls, {pure} pure, {not} not analysed.", de: "Hier: {direct} mit eigenen Wirkungen, {through} nur über Aufrufe, {pure} rein, {not} nicht analysiert." },
  listTitle: { en: { one: "{count} building causes effects, most drawn on first", other: "{count} buildings cause effects, most drawn on first" }, de: { one: "{count} Gebäude verursacht Wirkungen, meistgenutzte zuerst", other: "{count} Gebäude verursachen Wirkungen, meistgenutzte zuerst" } },
  listMore: { en: "{listed} of {count} listed.", de: "{listed} von {count} aufgeführt." },
  listEmpty: { en: "No building causes effects of this kind.", de: "Kein Gebäude verursacht Wirkungen dieser Art." },
  colBuilding: { en: "Building", de: "Gebäude" },
  colTokens: { en: "Own effects", de: "Eigene Wirkungen" },
  colFeeds: { en: "Draw on it", de: "Greifen zu" },
  colWhere: { en: "Where", de: "Wo" },
  chip: { en: "{token} {count}", de: "{token} {count}" },
  chipNot: { en: "not analysed {count}", de: "nicht analysiert {count}" },
  howTo: {
    en: "Buildings in the colour of what they touch outside: filled by their own code, paled and dotted only through calls, clear when pure, hatched grey when not analysed. Choose a token to see only it; logging shows the street lamps.",
    de: "Gebäude in der Farbe dessen, was sie außerhalb berühren: gefüllt durch eigenen Code, blass und gepunktet nur über Aufrufe, klar wenn rein, grau schraffiert wenn nicht analysiert. Ein Token wählen, um nur dieses zu sehen; Logging zeigt die Straßenlaternen.",
  },
  filterLabel: { en: "Shows", de: "Zeigt" },
  floorOwn: { en: "floor causes it", de: "Etage verursacht es" },
  floorThrough: { en: "floor only through calls", de: "Etage nur über Aufrufe" },
  floorPure: { en: "pure floor", de: "reine Etage" },
  floorNot: { en: "floor not analysed", de: "Etage nicht analysiert" },
});

/** Colours of the tokens, mid tones that read by day and at dusk; the lamps are yellow. */
export const EFFECT_COLORS: Record<string, string> = {
  database: "#4f8cff",
  network: "#2fc4b2",
  io: "#e8a33a",
  messaging: "#c46be0",
  cache: "#5cc85e",
  serialization: "#e5709b",
  logging: "#ffd65a",
  unknown: "#a493b8",
};
/** A token of another vocabulary (kept as the provider wrote it). */
export const FOREIGN_EFFECT_COLOR = "#b9b9b9";
export const STAGE_COLORS = { without: "#353a43", pure: "#eef2f5", notAnalysed: "#7d858f" } as const;
/** Ways drawn without a selection at most (the busiest first). */
export const WAYS_SHOWN = 80;
/** Sources that carry a sign at most. */
export const SIGNS_MAX = 10;

const fmt = (n: number) => formatNumber(n);

export const effectColor = (token: string): string => EFFECT_COLORS[token] ?? FOREIGN_EFFECT_COLOR;

/** The token paled towards white (only through calls). */
export function paled(hex: string, share = 0.5): string {
  const n = Number.parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.round(v + (255 - v) * share));
  return `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** A token in words ("street lamps (logging)"); a foreign one as written. */
export function tokenWord(token: string): string {
  const key = `tok_${token}` as "tok_database";
  const w = m(key);
  return w === key ? token : w;
}

/** The filter of a metric: `all`, or the token (`unclassified` is `unknown`). */
export function effectFilterOf(metric: LensMetric | null | undefined): string {
  if (!metric || metric === "effects") return "all";
  if (metric === "unclassified") return "unknown";
  return ["database", "network", "io", "messaging", "cache", "serialization", "logging"].includes(metric) ? metric : "all";
}

/** Why the lens has nothing to show; null when it has. */
export function effectsMissing(input: FactInput): string | null {
  const missing = factsMissing(input);
  if (missing) return missing;
  const e = input.facts!.effects;
  if (e === undefined) return m("olderServer");
  return e === null ? m("none") : null;
}

const facts = (input: FactInput): EffectsFacts => input.facts!.effects!;

/** The choices of the filter: every token with buildings, in lead order, and all. */
export function effectChoices(input: FactInput, metric: LensMetric | null | undefined): { metric: LensMetric; label: string; on: boolean; count: number }[] {
  if (effectsMissing(input)) return [];
  const f = facts(input);
  const now = effectFilterOf(metric);
  const out = [{ metric: "effects" as LensMetric, label: m("all"), on: now === "all", count: f.analysedTypes }];
  for (const r of f.tokens) {
    if (r.types.direct + r.types.through === 0) continue;
    const metricOf = r.token === "unknown" ? "unclassified" : r.token;
    if (!["database", "network", "io", "messaging", "cache", "serialization", "logging", "unclassified"].includes(metricOf)) continue;
    out.push({ metric: metricOf as LensMetric, label: tokenWord(r.token), on: now === r.token, count: r.types.direct + r.types.through });
  }
  return out;
}

const paints = new WeakMap<CityPackage, WeakMap<EffectsFacts, Map<string, RelationPaint>>>();

/** The stage and token of a building for a filter. */
export function buildingStage(f: EffectsFacts, typeId: string, filter: string): { stage: EffectStage; token: string | null } {
  return effectStage(f.byType[typeId] ?? null, filter);
}

/** Buildings by stage and token, the sources with signs, and the ways (around the selection all of its). */
export function paintEffects(input: FactInput, metric: LensMetric | null | undefined, selected: readonly number[] = []): RelationPaint {
  const { city } = input;
  if (effectsMissing(input) || !city) return dayPaint();
  const f = facts(input);
  const filter = effectFilterOf(metric);
  let byFacts = paints.get(city);
  if (!byFacts) paints.set(city, (byFacts = new WeakMap()));
  let byKey = byFacts.get(f);
  if (!byKey) byFacts.set(f, (byKey = new Map()));
  // The signs are texts: a paint holds for one language (`localeVersion`).
  const key = `${localeVersion()}|${filter}|${selected.join(",")}`;
  const known = byKey.get(key);
  if (known) return known;
  const n = city.nodeCount;
  const palette = [...city.palette];
  const slot = new Map<string, number>();
  const colorAt = (hex: string) => {
    let i = slot.get(hex);
    if (i === undefined) slot.set(hex, (i = palette.push(hex) - 1));
    return i;
  };
  const colors = Uint16Array.from(city.color);
  const states = new Uint8Array(n);
  const typeOf = new Map<number, string>();
  for (let i = 0; i < n; i++) {
    if (city.kind[i] !== NodeKind.Building) continue;
    const id = city.strings[city.idRef[i]!]!;
    typeOf.set(i, id);
    const { stage, token } = buildingStage(f, id, filter);
    if (stage === "direct") {
      colors[i] = colorAt(effectColor(token!));
      states[i] = NodeState.Highlighted;
    } else if (stage === "throughCalls") {
      colors[i] = colorAt(paled(effectColor(token!)));
      states[i] = NodeState.Highlighted | NodeState.Dotted;
    } else if (stage === "unclassified") {
      colors[i] = colorAt(EFFECT_COLORS.unknown!);
      states[i] = NodeState.Highlighted | NodeState.Dotted;
    } else if (stage === "without") colors[i] = colorAt(STAGE_COLORS.without);
    else if (stage === "pure") {
      colors[i] = colorAt(STAGE_COLORS.pure);
      states[i] = 0;
    } else {
      colors[i] = colorAt(STAGE_COLORS.notAnalysed);
      states[i] = NodeState.Hatched;
    }
  }
  // Ways: around the selection all of them, else the busiest.
  const chosen = new Set(selected.map((s) => typeOf.get(s)).filter((x): x is string => x !== undefined));
  const all = effectWaysFor(f, filter);
  // Without a selection the ways from tests stay out: they call much and would cover the production code.
  const fromTest = (id: string) => {
    const v = input.indexOf(id);
    return v !== undefined && (city.flags[v]! & Flag.Test) !== 0;
  };
  const ways = chosen.size > 0 ? all.filter((w) => chosen.has(w.from) || chosen.has(w.to)) : all.filter((w) => !fromTest(w.from)).slice(0, WAYS_SHOWN);
  const arcs: RenderArc[] = [];
  for (const w of ways) {
    const from = input.indexOf(w.from);
    const to = input.indexOf(w.to);
    if (from === undefined || to === undefined || from === to) continue;
    const token = filter === "all" ? [...w.tokens].sort(byEffectRank)[0]! : filter;
    const arc: Arc = { from: w.from, to: w.to, kind: "call", count: w.calls, edges: 1, uncertain: false, distance: 1 };
    arcs.push({ from, to, arc, color: effectColor(token), width: Math.min(5, 1 + Math.log2(1 + w.calls)) });
  }
  const labels: ArcLabel[] = [];
  for (const s of f.sources) {
    if (labels.length >= SIGNS_MAX || s.feeds === 0) break;
    const token = filter === "all" ? s.direct[0]! : s.direct.includes(filter) ? filter : null;
    if (!token) continue;
    const node = input.indexOf(s.type);
    if (node !== undefined) labels.push({ node, text: m("sign", { token: tokenWord(token), count: s.feeds }), color: effectColor(token) });
  }
  const paint: RelationPaint = { ...dayPaint(), mode: "off", daylight: "dusk", states, colors, palette, arcs, labels };
  byKey.set(key, paint);
  return paint;
}

/** Buildings per stage for the filter (`effectStageCounts` over the city's buildings). */
function stageCounts(input: FactInput, filter: string, within?: number): Record<EffectStage, number> {
  const city = input.city!;
  const f = facts(input);
  const out = { direct: 0, throughCalls: 0, unclassified: 0, without: 0, pure: 0, notAnalysed: 0 } as Record<EffectStage, number>;
  for (let i = 0; i < city.nodeCount; i++) {
    if (city.kind[i] !== NodeKind.Building) continue;
    if (within !== undefined && !inside(city, i, within)) continue;
    out[buildingStage(f, city.strings[city.idRef[i]!]!, filter).stage]++;
  }
  return out;
}

function inside(city: CityPackage, v: number, node: number): boolean {
  for (let q = city.parent[v]!; q > 0; q = city.parent[q]!) if (q === node) return true;
  return false;
}

const stageWord = (s: EffectStage, filter: string) => (s === "without" && filter === "logging" ? m("withoutLamps") : m(s));

function stageRows(input: FactInput, filter: string): KeyRow[] {
  const c = stageCounts(input, filter);
  const total = Object.values(c).reduce((a, b) => a + b, 0) || 1;
  const tone = filter === "all" ? EFFECT_COLORS.database! : effectColor(filter);
  const rows: KeyRow[] = [
    { swatch: "box", color: tone, label: m("direct"), count: c.direct, share: c.direct / total },
    { swatch: "dots", color: paled(tone), label: m("throughCalls"), count: c.throughCalls, share: c.throughCalls / total },
  ];
  if (filter === "all" || filter === "unknown") rows.push({ swatch: "dots", color: EFFECT_COLORS.unknown!, label: m("unclassified"), count: c.unclassified, share: c.unclassified / total });
  if (filter !== "all") rows.push({ swatch: "box", color: STAGE_COLORS.without, label: stageWord("without", filter), count: c.without, share: c.without / total });
  rows.push(
    { swatch: "box", color: STAGE_COLORS.pure, label: m("pure"), count: c.pure, share: c.pure / total },
    { swatch: "hatch", color: STAGE_COLORS.notAnalysed, label: m("notAnalysed"), count: c.notAnalysed, share: c.notAnalysed / total },
  );
  return rows;
}

export function effectsLegend(input: FactInput, metric: LensMetric | null | undefined): LegendItem[] {
  const missing = effectsMissing(input);
  if (missing) return [{ swatch: "none", text: missing }];
  const filter = effectFilterOf(metric);
  // A filter names its token first, so the stages below read as stages of that token.
  const items: LegendItem[] = filter === "all" ? [] : [{ swatch: "box", color: effectColor(filter), text: tokenWord(filter) }];
  if (filter === "all") {
    for (const r of facts(input).tokens.slice(0, 5)) if (r.types.direct > 0) items.push({ swatch: "box", color: effectColor(r.token), text: `${tokenWord(r.token)} ${fmt(r.types.direct)}` });
  }
  for (const r of stageRows(input, filter)) if (filter !== "all" || r.label !== m("direct")) items.push({ swatch: r.swatch, ...(r.color ? { color: r.color } : {}), text: `${r.label} ${fmt(r.count ?? 0)}` });
  if (facts(input).ways.length > 0) items.push({ swatch: "line", color: filter === "all" ? EFFECT_COLORS.database! : effectColor(filter), text: m("way") });
  return items;
}

export function effectsKey(input: FactInput, metric: LensMetric | null | undefined): LensKey {
  const missing = effectsMissing(input);
  if (missing) return { title: m("title"), rows: [], notes: [missing] };
  const f = facts(input);
  const filter = effectFilterOf(metric);
  const notes = [m("notAnalysedNote"), m("throughNote")];
  if (filter === "logging") notes.unshift(m("lampsNote"));
  if (filter === "all") notes.push(m("leadNote"), m("unknownNote"));
  if (filter === "unknown") notes.push(m("unknownNote"));
  notes.push(f.waysFrom === "none" ? m("waysNone") : m(f.waysFrom === "memberCalls" ? "waysMember" : "waysType", { count: f.waysTotal }));
  if (f.waysFrom !== "none" && f.ways.length > 0) notes.push(m("waysDrawn", { drawn: fmt(WAYS_SHOWN) }));
  if (f.limits.length > 0) notes.push(m("limits", { list: f.limits.slice(0, 4).join("; ") }));
  const key: LensKey = { title: `${m("title")} · ${filter === "all" ? m("all") : tokenWord(filter)}`, rows: stageRows(input, filter), notes };
  if (filter === "all") {
    key.sections = [
      {
        title: m("all"),
        rows: f.tokens.map((r) => ({ swatch: "box" as const, color: effectColor(r.token), label: tokenWord(r.token), detail: `${fmt(r.types.through)} ${m("throughCalls")}`, count: r.types.direct })),
      },
    ];
  }
  return key;
}

export function effectsHowTo(): string {
  return m("howTo");
}

/** The card's first lines: own tokens, those only through calls with the chain to their cause, or why nothing is known. */
export function effectsCard(input: FactInput, node: number, details: TypeDetails | null, nameOf: (id: string) => string): string[] | null {
  if (effectsMissing(input) || !input.city) return null;
  const city = input.city;
  const f = facts(input);
  const id = city.strings[city.idRef[node]!]!;
  if (city.kind[node] !== NodeKind.Building) {
    const c = stageCounts(input, "all", node);
    if (c.direct + c.throughCalls + c.unclassified + c.pure + c.notAnalysed === 0) return null;
    return [m("cardPlace", { direct: fmt(c.direct), through: fmt(c.throughCalls + c.unclassified), pure: fmt(c.pure), not: fmt(c.notAnalysed) })];
  }
  const e = f.byType[id];
  if (!e) return [m("cardNotAnalysed")];
  const lines: string[] = [];
  if (e.direct.length + e.through.length === 0) lines.push(m("cardPure"));
  if (e.direct.length > 0) lines.push(m("cardOwn", { list: formatList(e.direct.map(tokenWord)) }));
  if (e.through.length > 0) lines.push(m("cardThrough", { list: formatList(e.through.map(tokenWord)) }));
  const mem = e.members;
  if (mem.analysed + mem.notAnalysed > 0) lines.push(m("cardMembers", { analysed: fmt(mem.analysed), pure: fmt(mem.pure), not: fmt(mem.notAnalysed) }));
  if (details?.id === id)
    for (const t of details.effectTrails ?? []) {
      const chain = t.chains[0]!;
      const text = m("cardTrail", { token: tokenWord(t.token), chain: chain.map((s) => s.name || nameOf(s.id)).join(" → ") });
      // AICB 0.5.530.221: the chain may end at a unit of the last type (static initialization or a constructor).
      lines.push(chain[chain.length - 1]?.unit ? `${text.replace(/\.$/, "")}, ${m("unitEnd")}.` : text);
    }
  return lines;
}

export function effectsHover(input: FactInput, node: number): string | null {
  if (effectsMissing(input) || !input.city) return null;
  const e = facts(input).byType[input.city.strings[input.city.idRef[node]!]!];
  if (!e) return m("notAnalysed");
  if (e.direct.length + e.through.length === 0) return m("pure");
  return [e.direct.map(tokenWord).join(", "), e.through.length > 0 ? `${m("throughCalls")}: ${e.through.map(tokenWord).join(", ")}` : ""].filter((x) => x).join(" · ");
}

export function effectsChips(input: FactInput, metric: LensMetric | null | undefined): { text: string; title: string }[] {
  if (effectsMissing(input)) return [];
  const f = facts(input);
  const filter = effectFilterOf(metric);
  const rows = filter === "all" ? f.tokens.filter((r) => r.types.direct > 0).slice(0, 3) : f.tokens.filter((r) => r.token === filter);
  return [...rows.map((r) => ({ text: m("chip", { token: tokenWord(r.token), count: fmt(r.types.direct + r.types.through) }), title: `${fmt(r.types.direct)} ${m("direct")}, ${fmt(r.types.through)} ${m("throughCalls")}` })), { text: m("chipNot", { count: fmt(f.notAnalysedTypes) }), title: m("notAnalysedNote") }];
}

/** The sources: buildings that cause effects (of the filter), those many draw on first. */
export function effectsList(input: FactInput, metric: LensMetric | null | undefined): ListModel | null {
  if (effectsMissing(input) || !input.city) return null;
  const city = input.city;
  const f = facts(input);
  const filter = effectFilterOf(metric);
  const rows: ListRow[] = [];
  for (const s of f.sources) {
    if (filter !== "all" && !s.direct.includes(filter)) continue;
    const node = input.indexOf(s.type);
    rows.push({ index: node ?? null, cells: { building: node === undefined ? s.type : labelOf(city, node), tokens: s.direct.map(tokenWord).join(", "), feeds: s.feeds, where: node === undefined ? "" : placeText(city, node) } });
  }
  return {
    title: m("listTitle", { count: f.sourcesTotal }),
    // With a filter the rows are those of the shown sources that have the token: no total of the solution for it.
    ...(filter === "all" ? { total: f.sourcesTotal } : {}),
    columns: [
      { key: "building", label: m("colBuilding") },
      { key: "feeds", label: m("colFeeds"), numeric: true },
      { key: "tokens", label: m("colTokens") },
      { key: "where", label: m("colWhere") },
    ],
    rows,
    ...(f.sources.length < f.sourcesTotal ? { footer: m("listMore", { listed: fmt(f.sources.length), count: fmt(f.sourcesTotal) }) } : {}),
    ...(rows.length === 0 ? { empty: m("listEmpty") } : {}),
  };
}

/** The floors of an opened building by their member's effects for the filter. */
export function effectsFloor(floor: Floor, filter: string): FloorClass | null {
  const facts = floor.facts;
  if (facts?.effectsNotAnalysed) return { color: STAGE_COLORS.notAnalysed, rank: 0, hatched: true };
  const e = facts?.effects;
  if (!e) return null;
  const { stage, token } = effectStage(e, filter);
  if (stage === "direct") return { color: effectColor(token!), rank: 4 };
  if (stage === "throughCalls") return { color: paled(effectColor(token!)), rank: 3 };
  if (stage === "unclassified") return { color: EFFECT_COLORS.unknown!, rank: 2 };
  if (stage === "pure") return { color: STAGE_COLORS.pure, rank: 1 };
  return null;
}

export function effectsFloorLegend(floors: readonly Floor[], filter: string): LegendItem[] {
  const shown = floors.map((f) => effectsFloor(f, filter));
  const items: LegendItem[] = [];
  const tone = filter === "all" ? EFFECT_COLORS.database! : effectColor(filter);
  if (shown.some((c) => c?.rank === 4)) items.push({ swatch: "box", color: tone, text: m("floorOwn") });
  if (shown.some((c) => c?.rank === 3)) items.push({ swatch: "box", color: paled(tone), text: m("floorThrough") });
  if (shown.some((c) => c?.rank === 1)) items.push({ swatch: "box", color: STAGE_COLORS.pure, text: m("floorPure") });
  if (shown.some((c) => c?.hatched)) items.push({ swatch: "hatch", color: STAGE_COLORS.notAnalysed, text: m("floorNot") });
  return items;
}
