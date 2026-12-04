/**
 * The lens Wiring (AICB 0.5.530.215): how each building comes to life.
 * Two sights (`scene.metric`): `made` (who builds it: created by code, provided by a factory, injected by the container,
 * never made though referenced) and `container` (the registrations of the dependency injection container with their
 * lifetimes, and the inject relations with the implementation behind them). Data: `CodeFacts.wiring` (core
 * `lens-wiring.ts`). Pure logic without DOM or three.js.
 *
 * Decisions:
 *
 * - **Not known is never "unbound".** An inject relation the registrations say nothing for is drawn grey and dotted and
 *   called "not known" (a framework service, or a form of registration the analysis does not read); one whose
 *   registration binds something the model has no type for is "partly known", dashed. A building taken injected
 *   without a registration is "injected, registration not known", hatched.
 * - **Not run is not none**: with the verdict `notRun` the registrations were not read; the sight says so and paints
 *   nothing as "no registration".
 * - **Tests apart**: registrations in test projects are a section of their own in the list and never colour a building.
 * - **The captive hint** (a singleton that takes a scoped service) only where the data make it sure; with a warning sign
 *   on the card and in the key.
 */

import {
  NodeKind,
  type Arc,
  type CityPackage,
  type ContainerStage,
  type LensMetric,
  type MadeStage,
  type Registration,
  type TypeDetails,
  type WiringWire,
} from "@codecivitas/core";
import { NodeState, type ArcLabel, type RenderArc } from "../render/types.js";
import type { KeyRow, LensKey } from "../ui/lens-key.js";
import type { LegendItem, ListModel, ListRow } from "../ui/panels.js";
import { formatNumber } from "../ui/number.js";
import { localeVersion, messages } from "../i18n/i18n.js";
import { dayPaint } from "./lens-tiers.js";
import type { RelationPaint } from "./relations.js";
import { factsMissing, type FactInput } from "./fact-lens.js";

const m = messages("lens.wiring", {
  title: { en: "Wiring", de: "Verdrahtung" },
  made: { en: "Who builds it", de: "Wer es baut" },
  container: { en: "Container", de: "Container" },
  madeTitle: { en: "Who creates, provides or injects each type", de: "Wer jeden Typ erzeugt, liefert oder injiziert" },
  containerTitle: { en: "The registrations of the DI container, lifetimes and inject relations", de: "Die Registrierungen des DI-Containers, Lebensdauern und Inject-Beziehungen" },
  olderServer: { en: "This server sends no wiring yet: it is older than the window. Update CodeCivitas.", de: "Dieser Server sendet noch keine Verdrahtung: Er ist älter als das Fenster. CodeCivitas aktualisieren." },
  none: { en: "The analysis carries neither lifecycle nor injection: it needs AICB 0.5.530.215 or later.", de: "Die Analyse enthält weder Lebenszyklus noch Injektion: Dafür braucht es AICB 0.5.530.215 oder neuer." },
  noLifecycle: { en: "The analysis has no lifecycle (the part lifecycle): who builds a type is not known.", de: "Die Analyse hat keinen Lebenszyklus (Teil lifecycle): Wer einen Typ baut, ist nicht bekannt." },
  noInjection: { en: "The analysis has no registrations of a container (the part injection).", de: "Die Analyse hat keine Registrierungen eines Containers (Teil injection)." },
  notRun: { en: "The registrations were not read ({verdict}): not known, which is not “none”.", de: "Die Registrierungen wurden nicht gelesen ({verdict}): nicht bekannt, was nicht „keine“ heißt." },
  st_created: { en: "created by code (new)", de: "durch Code erzeugt (new)" },
  st_provided: { en: "provided by a factory", de: "von einer Fabrik geliefert" },
  st_injected: { en: "injected (made by the container)", de: "injiziert (vom Container gebaut)" },
  st_neverMade: { en: "never made, though referenced", de: "nie gebaut, obwohl referenziert" },
  st_other: { en: "other (static, a value, not referenced)", de: "anderes (statisch, ein Wert, nicht referenziert)" },
  st_notKnown: { en: "not known", de: "nicht bekannt" },
  lt_singleton: { en: "singleton", de: "Singleton" },
  lt_scoped: { en: "scoped", de: "Scoped" },
  lt_transient: { en: "transient", de: "Transient" },
  lt_dynamic: { en: "lifetime chosen at runtime", de: "Lebensdauer zur Laufzeit gewählt" },
  lt_mixed: { en: "registrations with different lifetimes", de: "Registrierungen mit verschiedenen Lebensdauern" },
  lt_unstated: { en: "lifetime not written", de: "Lebensdauer nicht angegeben" },
  lt_injectedNotKnown: { en: "taken injected, registration not known", de: "injiziert genommen, Registrierung nicht bekannt" },
  lt_none: { en: "no part in the container", de: "kein Teil im Container" },
  lt_notKnown: { en: "not known (registrations not read)", de: "nicht bekannt (Registrierungen nicht gelesen)" },
  wayBound: { en: "inject relation to its implementation", de: "Inject-Beziehung zur Implementierung" },
  wayPartial: { en: "partly known (binds something outside the model)", de: "teilweise bekannt (bindet etwas außerhalb des Modells)" },
  wayNotKnown: { en: "not known (never “unbound”)", de: "nicht bekannt (nie „ungebunden“)" },
  notKnownNote: {
    en: "An inject relation without a known registration is not known, never unbound: a framework service or a form of registration the analysis does not read may bind it.",
    de: "Eine Inject-Beziehung ohne bekannte Registrierung ist nicht bekannt, nie ungebunden: Ein Framework-Dienst oder eine Registrierungsform, die die Analyse nicht liest, kann sie binden.",
  },
  neverMadeNote: { en: "Never made, though referenced: no code creates it, no factory provides it, no container injects it. Worth a closer look (reflection, serialization).", de: "Nie gebaut, obwohl referenziert: Kein Code erzeugt ihn, keine Fabrik liefert ihn, kein Container injiziert ihn. Einen genaueren Blick wert (Reflection, Serialisierung)." },
  testsApart: { en: { one: "{count} registration in tests is listed apart and colours no building.", other: "{count} registrations in tests are listed apart and colour no building." }, de: { one: "{count} Registrierung in Tests ist getrennt aufgeführt und färbt kein Gebäude.", other: "{count} Registrierungen in Tests sind getrennt aufgeführt und färben kein Gebäude." } },
  captive: { en: "⚠ {consumer} is a singleton but takes {service}, which is scoped: one instance for the whole run (a captive dependency).", de: "⚠ {consumer} ist ein Singleton, nimmt aber {service}, das Scoped ist: eine Instanz für die ganze Laufzeit (eine gefangene Abhängigkeit)." },
  captiveSign: { en: "⚠ singleton takes scoped", de: "⚠ Singleton nimmt Scoped" },
  waysDrawn: { en: "{drawn} of {count} inject relations drawn; select a building for all of its.", de: "{drawn} von {count} Inject-Beziehungen gezeichnet; ein Gebäude wählen für alle seine." },
  cardMade: { en: "Created by {created}, provided by {provided}, injected into {injected}, referenced by {referenced}.", de: "Erzeugt von {created}, geliefert von {provided}, injiziert in {injected}, referenziert von {referenced}." },
  cardMadeNot: { en: "Who builds it: not known (the analysis has no lifecycle for it).", de: "Wer es baut: nicht bekannt (die Analyse hat keinen Lebenszyklus dafür)." },
  cardBy: { en: "{bucket}: {list}", de: "{bucket}: {list}" },
  b_createdBy: { en: "Created in", de: "Erzeugt in" },
  b_providedBy: { en: "Provided by", de: "Geliefert von" },
  b_injectedInto: { en: "Injected into", de: "Injiziert in" },
  b_referencedBy: { en: "Referenced by", de: "Referenziert von" },
  countNone: { en: "none", de: "keinem" },
  countNotKnown: { en: "not known", de: "nicht bekannt" },
  countOf: { en: "{listed} of {total}", de: "{listed} von {total}" },
  cardReg: { en: "Registered {list}.", de: "Registriert {list}." },
  cardService: { en: "Registered as a service: {list}.", de: "Als Dienst registriert: {list}." },
  cardTests: { en: { one: "{count} registration in tests.", other: "{count} registrations in tests." }, de: { one: "{count} Registrierung in Tests.", other: "{count} Registrierungen in Tests." } },
  cardInjectedNotKnown: { en: "Taken injected, but no registration is known (a framework service or a form not read; not unbound).", de: "Injiziert genommen, aber keine Registrierung bekannt (ein Framework-Dienst oder eine nicht gelesene Form; nicht ungebunden)." },
  cardNoReg: { en: "No registration names it.", de: "Keine Registrierung nennt ihn." },
  cardPlace: { en: "Here: {injected} injected, {created} created by code, {never} never made.", de: "Hier: {injected} injiziert, {created} durch Code erzeugt, {never} nie gebaut." },
  listTitle: { en: { one: "{count} registration of the container", other: "{count} registrations of the container" }, de: { one: "{count} Registrierung des Containers", other: "{count} Registrierungen des Containers" } },
  listTests: { en: "In tests", de: "In Tests" },
  listEmpty: { en: "No registration.", de: "Keine Registrierung." },
  colService: { en: "Service", de: "Dienst" },
  colImpl: { en: "Implementation", de: "Implementierung" },
  colLifetime: { en: "Lifetime", de: "Lebensdauer" },
  colWhere: { en: "Where", de: "Wo" },
  colKey: { en: "Key", de: "Schlüssel" },
  howToMade: { en: "Buildings by who builds them: blue created by code, violet provided by a factory, green injected by the container, amber never made though referenced. Grey hatched: not known.", de: "Gebäude danach, wer sie baut: blau durch Code erzeugt, violett von einer Fabrik geliefert, grün vom Container injiziert, bernstein nie gebaut, obwohl referenziert. Grau schraffiert: nicht bekannt." },
  howToContainer: { en: "Buildings by the lifetime of their registrations; inject relations run to the implementation the registrations bind: dashed where partly known, grey dotted where not known (never unbound).", de: "Gebäude nach der Lebensdauer ihrer Registrierungen; Inject-Beziehungen laufen zur Implementierung, die die Registrierungen binden: gestrichelt, wo teilweise bekannt, grau gepunktet, wo nicht bekannt (nie ungebunden)." },
  sightLabel: { en: "Sight", de: "Sicht" },
});

export const MADE_COLORS: Record<MadeStage, string> = {
  created: "#5aa9e6",
  provided: "#9b7be0",
  injected: "#3fb68b",
  neverMade: "#f2a23a",
  other: "#454c57",
  notKnown: "#8c939c",
};
export const LIFETIME_COLORS: Record<string, string> = {
  singleton: "#e5622d",
  scoped: "#3fae6a",
  transient: "#56b4e9",
  dynamic: "#c46be0",
  mixed: "#f2c230",
  unstated: "#c9b98a",
  injectedNotKnown: "#8c939c",
  none: "#3c424c",
  notKnown: "#8c939c",
};
const FOREIGN_LIFETIME = "#b9b9b9";
export const WAY_COLORS = { bound: "#7fe0b8", partial: "#f2c230", notKnown: "#9aa1aa" } as const;
/** Inject relations drawn without a selection at most. */
export const INJECT_WAYS_SHOWN = 200;

const fmt = (n: number) => formatNumber(n);
export type WiringSight = "made" | "container";
export const wiringSightOf = (metric: LensMetric | null | undefined): WiringSight => (metric === "container" ? "container" : "made");

const lifetimeColor = (s: ContainerStage): string => LIFETIME_COLORS[s] ?? FOREIGN_LIFETIME;
export const lifetimeWord = (s: string): string => {
  const k = `lt_${s}` as "lt_singleton";
  const w = m(k);
  return w === k ? s : w;
};
const madeWord = (s: MadeStage) => m(`st_${s}` as "st_created");

export function wiringMissing(input: FactInput, sight?: WiringSight): string | null {
  const missing = factsMissing(input);
  if (missing) return missing;
  const w = input.facts!.wiring;
  if (w === undefined) return m("olderServer");
  if (w === null) return m("none");
  if (sight === "made" && !w.lifecycleRead) return m("noLifecycle");
  if (sight === "container" && w.injectionVerdict === null) return m("noInjection");
  return null;
}

const wire = (input: FactInput): WiringWire => input.facts!.wiring!;

/** The two sights with why one has no data. */
export function wiringChoices(input: FactInput, metric: LensMetric | null | undefined): { metric: LensMetric; label: string; title: string; on: boolean }[] {
  const now = wiringSightOf(metric);
  return (["made", "container"] as const).map((s) => ({ metric: s, label: m(s), title: wiringMissing(input, s) ?? m(s === "made" ? "madeTitle" : "containerTitle"), on: s === now }));
}

function stageOf(w: WiringWire, id: string, sight: WiringSight): string {
  const t = w.byType[id];
  if (sight === "made") return t?.made ?? (w.lifecycleRead ? "other" : "notKnown");
  if (w.injectionVerdict !== null && w.registrations === null) return "notKnown";
  return t?.container ?? "none";
}

const paints = new WeakMap<CityPackage, WeakMap<WiringWire, Map<string, RelationPaint>>>();

/** Buildings by the sight; in the sight container the inject relations (around the selection all of its). */
export function paintWiring(input: FactInput, metric: LensMetric | null | undefined, selected: readonly number[] = []): RelationPaint {
  const { city } = input;
  const sight = wiringSightOf(metric);
  if (wiringMissing(input, sight) || !city) return dayPaint();
  const w = wire(input);
  let byFacts = paints.get(city);
  if (!byFacts) paints.set(city, (byFacts = new WeakMap()));
  let byKey = byFacts.get(w);
  if (!byKey) byFacts.set(w, (byKey = new Map()));
  const key = `${localeVersion()}|${sight}|${selected.join(",")}`;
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
  const ids = new Map<number, string>();
  for (let i = 0; i < n; i++) {
    if (city.kind[i] !== NodeKind.Building) continue;
    const id = city.strings[city.idRef[i]!]!;
    ids.set(i, id);
    const s = stageOf(w, id, sight);
    if (sight === "made") {
      colors[i] = colorAt(MADE_COLORS[s as MadeStage] ?? MADE_COLORS.other);
      states[i] = s === "notKnown" ? NodeState.Hatched : s === "other" ? 0 : NodeState.Highlighted;
    } else {
      colors[i] = colorAt(lifetimeColor(s));
      states[i] = s === "none" ? 0 : s === "injectedNotKnown" || s === "notKnown" ? NodeState.Hatched : NodeState.Highlighted;
    }
  }
  const arcs: RenderArc[] = [];
  const labels: ArcLabel[] = [];
  if (sight === "container") {
    const chosen = new Set(selected.map((s) => ids.get(s)).filter((x): x is string => x !== undefined));
    const ways = chosen.size > 0 ? w.ways.filter((x) => chosen.has(x.from) || chosen.has(x.service) || x.implementations.some((i) => chosen.has(i))) : w.ways.slice(0, INJECT_WAYS_SHOWN);
    for (const x of ways) {
      const from = input.indexOf(x.from);
      if (from === undefined) continue;
      const ends = x.state !== "notKnown" && x.implementations.length > 0 ? x.implementations : [x.service];
      for (const end of ends) {
        const to = input.indexOf(end);
        if (to === undefined || to === from) continue;
        const arc: Arc = { from: x.from, to: end, kind: "inject", count: 1, edges: 1, uncertain: x.state === "partial", distance: 1 };
        arcs.push({ from, to, arc, color: WAY_COLORS[x.state], ...(x.state === "notKnown" ? { pattern: "dotted" as const, opacity: 0.6 } : {}) });
      }
    }
    for (const h of w.hints.slice(0, 10)) {
      const node = input.indexOf(h.consumer);
      if (node !== undefined) labels.push({ node, text: m("captiveSign"), color: LIFETIME_COLORS.singleton! });
    }
  }
  const paint: RelationPaint = { ...dayPaint(), mode: "off", daylight: "dusk", states, colors, palette, arcs, labels };
  byKey.set(key, paint);
  return paint;
}

function counts(input: FactInput, sight: WiringSight, within?: number): Map<string, number> {
  const city = input.city!;
  const w = wire(input);
  const out = new Map<string, number>();
  for (let i = 0; i < city.nodeCount; i++) {
    if (city.kind[i] !== NodeKind.Building) continue;
    if (within !== undefined && !inside(city, i, within)) continue;
    const s = stageOf(w, city.strings[city.idRef[i]!]!, sight);
    out.set(s, (out.get(s) ?? 0) + 1);
  }
  return out;
}

function inside(city: CityPackage, v: number, node: number): boolean {
  for (let q = city.parent[v]!; q > 0; q = city.parent[q]!) if (q === node) return true;
  return false;
}

const MADE_ORDER: readonly MadeStage[] = ["created", "provided", "injected", "neverMade", "other", "notKnown"];
const CONTAINER_ORDER = ["singleton", "scoped", "transient", "dynamic", "mixed", "unstated", "injectedNotKnown", "notKnown", "none"];

function keyRows(input: FactInput, sight: WiringSight): KeyRow[] {
  const c = counts(input, sight);
  const total = [...c.values()].reduce((a, b) => a + b, 0) || 1;
  const order = sight === "made" ? [...MADE_ORDER] : [...CONTAINER_ORDER, ...[...c.keys()].filter((k) => !CONTAINER_ORDER.includes(k))];
  return order
    .filter((s) => (c.get(s) ?? 0) > 0)
    .map((s) => {
      const hatched = s === "notKnown" || s === "injectedNotKnown";
      return { swatch: hatched ? ("hatch" as const) : ("box" as const), color: sight === "made" ? MADE_COLORS[s as MadeStage] : lifetimeColor(s), label: sight === "made" ? madeWord(s as MadeStage) : lifetimeWord(s), count: c.get(s)!, share: c.get(s)! / total };
    });
}

export function wiringLegend(input: FactInput, metric: LensMetric | null | undefined): LegendItem[] {
  const sight = wiringSightOf(metric);
  const missing = wiringMissing(input, sight);
  if (missing) return [{ swatch: "none", text: missing }];
  const w = wire(input);
  if (sight === "container" && w.registrations === null) return [{ swatch: "hatch", color: LIFETIME_COLORS.notKnown!, text: m("notRun", { verdict: w.injectionVerdict ?? "" }) }];
  const items: LegendItem[] = keyRows(input, sight).filter((r) => r.label !== lifetimeWord("none") && r.label !== madeWord("other")).map((r) => ({ swatch: r.swatch, ...(r.color ? { color: r.color } : {}), text: `${r.label} ${fmt(r.count ?? 0)}` }));
  if (sight === "container") {
    if (w.waysCounts.bound > 0) items.push({ swatch: "line", color: WAY_COLORS.bound, text: `${m("wayBound")} ${fmt(w.waysCounts.bound)}` });
    if (w.waysCounts.partial > 0) items.push({ swatch: "dashed", color: WAY_COLORS.partial, text: `${m("wayPartial")} ${fmt(w.waysCounts.partial)}` });
    if (w.waysCounts.notKnown > 0) items.push({ swatch: "dotted", color: WAY_COLORS.notKnown, text: `${m("wayNotKnown")} ${fmt(w.waysCounts.notKnown)}` });
  }
  return items;
}

export function wiringKey(input: FactInput, metric: LensMetric | null | undefined, nameOf: (id: string) => string): LensKey {
  const sight = wiringSightOf(metric);
  const title = `${m("title")} · ${m(sight)}`;
  const missing = wiringMissing(input, sight);
  if (missing) return { title, rows: [], notes: [missing] };
  const w = wire(input);
  if (sight === "container" && w.registrations === null) return { title, rows: [], notes: [m("notRun", { verdict: w.injectionVerdict ?? "" })] };
  const notes: string[] = [];
  if (sight === "made") notes.push(m("neverMadeNote"));
  else {
    notes.push(m("notKnownNote"));
    const tests = Object.values(w.lifetimes.tests).reduce((a, b) => a + b, 0);
    if (tests > 0) notes.push(m("testsApart", { count: tests }));
    if (w.ways.length > INJECT_WAYS_SHOWN) notes.push(m("waysDrawn", { drawn: fmt(INJECT_WAYS_SHOWN), count: fmt(w.ways.length) }));
    for (const h of w.hints.slice(0, 5)) notes.push(m("captive", { consumer: nameOf(h.consumer), service: nameOf(h.service) }));
  }
  const rows = keyRows(input, sight);
  if (sight === "container") {
    rows.push(
      { swatch: "line", color: WAY_COLORS.bound, label: m("wayBound"), count: w.waysCounts.bound },
      { swatch: "dashed", color: WAY_COLORS.partial, label: m("wayPartial"), count: w.waysCounts.partial },
      { swatch: "dotted", color: WAY_COLORS.notKnown, label: m("wayNotKnown"), count: w.waysCounts.notKnown },
    );
  }
  return { title, rows, notes };
}

export function wiringHowTo(metric: LensMetric | null | undefined): string {
  return m(wiringSightOf(metric) === "made" ? "howToMade" : "howToContainer");
}

const countWord = (n: number | null | undefined, listed?: number): string => (n === null || n === undefined ? m("countNotKnown") : n === 0 ? m("countNone") : listed !== undefined && listed < n ? m("countOf", { listed: fmt(listed), total: fmt(n) }) : fmt(n));

function placeOf(r: Registration): string {
  return r.file ? (r.line ? `${r.file}:${r.line}` : r.file) : "";
}

/** The card's lines in the lens: who builds it (with names from the details), the container, the hint. */
export function wiringCard(input: FactInput, node: number, metric: LensMetric | null | undefined, details: TypeDetails | null, nameOf: (id: string) => string): string[] | null {
  const sight = wiringSightOf(metric);
  if (wiringMissing(input) || !input.city) return null;
  const city = input.city;
  const w = wire(input);
  const id = city.strings[city.idRef[node]!]!;
  if (city.kind[node] !== NodeKind.Building) {
    const c = counts(input, "made", node);
    return w.lifecycleRead ? [m("cardPlace", { injected: fmt(c.get("injected") ?? 0), created: fmt(c.get("created") ?? 0), never: fmt(c.get("neverMade") ?? 0) })] : null;
  }
  const t = w.byType[id];
  const lines: string[] = [];
  const own = details?.id === id ? details.lifecycle : undefined;
  if (!w.lifecycleRead || !t?.counts) lines.push(m("cardMadeNot"));
  else {
    const [created, provided, injected, referenced] = t.counts;
    lines.push(m("cardMade", { created: countWord(created, own?.createdBy.ids.length), provided: countWord(provided, own?.providedBy.ids.length), injected: countWord(injected, own?.injectedInto.ids.length), referenced: countWord(referenced, own?.referencedBy.ids.length) }));
    if (own && sight === "made") {
      for (const b of ["createdBy", "providedBy", "injectedInto"] as const) {
        const list = own[b].ids.slice(0, 4).map((x) => x.name || nameOf(x.id));
        if (list.length > 0) lines.push(m("cardBy", { bucket: m(`b_${b}`), list: list.join(", ") + (own[b].ids.length > 4 ? ", …" : "") }));
      }
    }
  }
  if (w.injectionVerdict !== null) {
    if (w.registrations === null) lines.push(m("notRun", { verdict: w.injectionVerdict }));
    else {
      const regs = w.registrations;
      const reg = (i: number) => `${lifetimeWord(regs[i]!.lifetime ?? "unstated")}${placeOf(regs[i]!) ? ` (${placeOf(regs[i]!)})` : ""}`;
      if (t?.asImplementation?.length) lines.push(m("cardReg", { list: t.asImplementation.slice(0, 3).map(reg).join(", ") }));
      else if (t?.asService?.length) lines.push(m("cardService", { list: t.asService.slice(0, 3).map(reg).join(", ") }));
      else if (t?.container === "injectedNotKnown") lines.push(m("cardInjectedNotKnown"));
      else if (sight === "container") lines.push(m("cardNoReg"));
      if (t?.inTests?.length) lines.push(m("cardTests", { count: t.inTests.length }));
    }
  }
  for (const h of w.hints) if (h.consumer === id || h.service === id) lines.push(m("captive", { consumer: nameOf(h.consumer), service: nameOf(h.service) }));
  return lines;
}

export function wiringHover(input: FactInput, node: number, metric: LensMetric | null | undefined): string | null {
  const sight = wiringSightOf(metric);
  if (wiringMissing(input, sight) || !input.city) return null;
  const s = stageOf(wire(input), input.city.strings[input.city.idRef[node]!]!, sight);
  return sight === "made" ? madeWord(s as MadeStage) : lifetimeWord(s);
}

export function wiringChips(input: FactInput, metric: LensMetric | null | undefined): { text: string; title: string }[] {
  const sight = wiringSightOf(metric);
  if (wiringMissing(input, sight)) return [];
  return keyRows(input, sight)
    .filter((r) => r.label !== lifetimeWord("none") && r.label !== madeWord("other"))
    .slice(0, 4)
    .map((r) => ({ text: `${r.label} ${fmt(r.count ?? 0)}`, title: r.label }));
}

/** The registrations: production first, the tests in a section of their own. */
export function wiringList(input: FactInput, nameOf: (id: string) => string): ListModel | null {
  if (wiringMissing(input) || !input.city) return null;
  const w = wire(input);
  const columns = [
    { key: "service", label: m("colService") },
    { key: "implementation", label: m("colImpl") },
    { key: "lifetime", label: m("colLifetime") },
    { key: "key", label: m("colKey") },
    { key: "where", label: m("colWhere") },
  ];
  if (w.registrations === null) return { title: m("title"), columns: [], rows: [], empty: w.injectionVerdict === null ? m("noInjection") : m("notRun", { verdict: w.injectionVerdict }) };
  const row = (r: Registration): ListRow => {
    const at = r.implementation ? input.indexOf(r.implementation) : r.service ? input.indexOf(r.service) : undefined;
    return {
      index: at ?? null,
      cells: {
        service: (r.service ? nameOf(r.service) : undefined) ?? r.serviceName ?? r.serviceForm ?? "",
        implementation: (r.implementation ? nameOf(r.implementation) : undefined) ?? r.implementationName ?? r.implementationForm ?? "",
        lifetime: lifetimeWord(r.lifetime ?? "unstated"),
        key: r.key ?? "",
        where: placeOf(r),
      },
    };
  };
  const production = w.registrations.filter((r) => !r.test).map(row);
  const tests = w.registrations.filter((r) => r.test).map(row);
  return {
    title: m("listTitle", { count: production.length }),
    columns,
    rows: production,
    ...(tests.length > 0 ? { sections: [{ title: `${m("listTests")} (${fmt(tests.length)})`, columns, rows: tests }] } : {}),
    ...(production.length === 0 ? { empty: m("listEmpty") } : {}),
  };
}
