/**
 * The view Findings of the lens Health (AICB 0.5.530.215): the findings of the
 * provider's insight producers per building (long methods, fat interfaces, many parameters, ...). Data:
 * `CodeFacts.findings` (core `lens-insights.ts`). Pure logic without DOM or three.js.
 *
 * Decisions:
 *
 * - **Open marked, tolerated grey, resolved apart.** A building with an open line glows in the colour of its worst
 *   severity; one whose lines are all tolerated (suppressed by design, dismissed as seen) is grey; one with only resolved
 *   lines is a quiet green, apart. A line in a state the reader does not know is hatched, never open or tolerated.
 * - **The list by severity**, open lines first; tolerated and resolved in sections of their own.
 * - **Without a triage** (`triage: notRead`) every line counts as open because nobody's decisions were read: the legend
 *   says it in one sentence, so a red city is not read as a verdict of the team.
 * - **On request**: the part insights runs the producers on every export (about 2.7 s on a large solution); without
 *   it the view says how to turn it on.
 */

import { NodeKind, type CityPackage, type FindingRow, type FindingsFacts, type TypeDetails } from "@codecivitas/core";
import { NodeState, type ArcLabel } from "../render/types.js";
import type { KeyRow, LensKey } from "../ui/lens-key.js";
import type { LegendItem, ListModel, ListRow, ListToggle } from "../ui/panels.js";
import { labelOf } from "../ui/places.js";
import { formatNumber } from "../ui/number.js";
import { localeVersion, messages } from "../i18n/i18n.js";
import { dayPaint } from "./lens-tiers.js";
import type { RelationPaint } from "./relations.js";
import { factsMissing, type FactInput } from "./fact-lens.js";
import type { FloorClass } from "./floors.js";
import type { Floor } from "../ui/code.js";

const m = messages("lens.findings", {
  findings: { en: "Findings", de: "Mängel" },
  findingsTitle: { en: "The findings of the analysis's insight producers: open, tolerated, resolved", de: "Die Mängel, die die Insight-Produzenten der Analyse melden: offen, toleriert, erledigt" },
  olderServer: { en: "This server sends no findings yet: it is older than the window. Update CodeCivitas.", de: "Dieser Server sendet noch keine Mängel: Er ist älter als das Fenster. CodeCivitas aktualisieren." },
  none: {
    en: "The findings are not in the analysis: they are written on request (the part insights, AICB 0.5.530.215 or later). Turn them on below (about 3 s more per analysis on a large solution).",
    de: "Die Mängel sind nicht in der Analyse: Sie werden nur auf Anfrage geschrieben (Teil insights, AICB 0.5.530.215 oder neuer). Unten einschalten (bei einer großen Solution etwa 3 s mehr je Analyse).",
  },
  noneLine: { en: "findings not asked for", de: "Mängel nicht angefordert" },
  open: { en: "open", de: "offen" },
  sev_critical: { en: "open, critical", de: "offen, kritisch" },
  sev_warning: { en: "open, warning", de: "offen, Warnung" },
  sev_info: { en: "open, info", de: "offen, Hinweis" },
  sev_ok: { en: "open, ok", de: "offen, ok" },
  sev_other: { en: "open, severity not known", de: "offen, Schwere nicht bekannt" },
  other: { en: "in a state not known", de: "in einem unbekannten Zustand" },
  tolerated: { en: "only tolerated (suppressed, dismissed)", de: "nur toleriert (unterdrückt, verworfen)" },
  resolved: { en: "only resolved", de: "nur erledigt" },
  triage: {
    en: "No triage was read: every line counts as open because nobody's decisions were read, not because nothing is tolerated.",
    de: "Keine Triage gelesen: Jede Zeile zählt als offen, weil keine Entscheidungen gelesen wurden, nicht weil nichts toleriert wird.",
  },
  triageLine: { en: "no triage read: all open", de: "keine Triage gelesen: alles offen" },
  otherNote: { en: "A state the reader does not know is hatched: never read as open or tolerated.", de: "Ein Zustand, den der Leser nicht kennt, ist schraffiert: nie als offen oder toleriert gelesen." },
  beyondNote: { en: { one: "{count} more line stands beyond the lists of its node (its state is not listed).", other: "{count} more lines stand beyond the lists of their nodes (their state is not listed)." }, de: { one: "{count} weitere Zeile steht jenseits der Liste ihres Knotens (ihr Zustand ist nicht aufgeführt).", other: "{count} weitere Zeilen stehen jenseits der Listen ihrer Knoten (ihr Zustand ist nicht aufgeführt)." } },
  profile: { en: "Profile: {name}.", de: "Profil: {name}." },
  producers: { en: "Most open: {list}.", de: "Am meisten offen: {list}." },
  signOpen: { en: "{count} open", de: "{count} offen" },
  cardNone: { en: "Findings: none on this building.", de: "Mängel: keine an diesem Gebäude." },
  cardCounts: { en: "Findings: {open} open, {tolerated} tolerated, {resolved} resolved{other}.", de: "Mängel: {open} offen, {tolerated} toleriert, {resolved} erledigt{other}." },
  cardOther: { en: ", {count} in a state not known", de: ", {count} in unbekanntem Zustand" },
  cardWorst: { en: "Worst open: {severity}.", de: "Schlimmste offene: {severity}." },
  cardLine: { en: "{producer}: {text}", de: "{producer}: {text}" },
  cardPlace: { en: { one: "Here: {count} building with open findings.", other: "Here: {count} buildings with open findings." }, de: "Hier: {count} Gebäude mit offenen Mängeln." },
  colSeverity: { en: "Severity", de: "Schwere" },
  colProducer: { en: "Producer", de: "Produzent" },
  colText: { en: "Finding", de: "Mangel" },
  colBuilding: { en: "Building", de: "Gebäude" },
  colState: { en: "State", de: "Zustand" },
  listTitle: { en: { one: "{count} open finding, worst first", other: "{count} open findings, worst first" }, de: { one: "{count} offener Mangel, schlimmste zuerst", other: "{count} offene Mängel, schlimmste zuerst" } },
  listMore: { en: "{listed} of {count} open lines listed.", de: "{listed} von {count} offenen Zeilen aufgeführt." },
  listTolerated: { en: "Tolerated", de: "Toleriert" },
  listResolved: { en: "Resolved", de: "Erledigt" },
  listEmpty: { en: "No open finding.", de: "Kein offener Mangel." },
  floorOpen: { en: "floor with an open finding", de: "Etage mit offenem Mangel" },
  floorTolerated: { en: "floor with tolerated findings only", de: "Etage nur mit tolerierten Mängeln" },
  word_critical: { en: "critical", de: "kritisch" },
  word_warning: { en: "warning", de: "Warnung" },
  word_info: { en: "info", de: "Hinweis" },
});

export const SEVERITY_COLORS: Record<string, string> = { critical: "#e5484d", warning: "#f2a23a", info: "#56b4e9", ok: "#8fd18f", other: "#e8d48a" };
export const FINDING_COLORS = { tolerated: "#7d858f", resolved: "#4f8a6a", other: "#b0a0c8" } as const;
/** Buildings with open findings that carry a sign at most. */
export const FINDING_SIGNS = 10;

const fmt = (n: number) => formatNumber(n);
const sevKey = (s: string | null) => (s && s in SEVERITY_COLORS ? s : "other");
const sevColor = (s: string | null) => SEVERITY_COLORS[sevKey(s)]!;
const sevWord = (s: string | null) => m(`sev_${sevKey(s)}` as "sev_critical");
const SEV_ORDER = ["critical", "warning", "info", "ok", "other"];

export function findingsMissing(input: FactInput): string | null {
  const missing = factsMissing(input);
  if (missing) return missing;
  const f = input.facts!.findings;
  if (f === undefined) return m("olderServer");
  return f === null ? (input.hostNote ?? m("none")) : null;
}

export function findingsChoice(input: FactInput): { label: string; title: string } {
  return { label: m("findings"), title: findingsMissing(input) ?? m("findingsTitle") };
}

const facts = (input: FactInput): FindingsFacts => input.facts!.findings!;

/** Per city and data the paint of one language (its signs are texts). */
const paints = new WeakMap<CityPackage, WeakMap<FindingsFacts, { language: number; paint: RelationPaint }>>();

export function paintFindings(input: FactInput): RelationPaint {
  const { city } = input;
  if (findingsMissing(input) || !city) return dayPaint();
  const f = facts(input);
  let byFacts = paints.get(city);
  if (!byFacts) paints.set(city, (byFacts = new WeakMap()));
  const known = byFacts.get(f);
  if (known && known.language === localeVersion()) return known.paint;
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
  for (let i = 0; i < n; i++) if (city.kind[i] === NodeKind.Building) states[i] = NodeState.Dimmed;
  const open: { node: number; count: number; worst: string | null }[] = [];
  for (const [id, t] of Object.entries(f.byType)) {
    const node = input.indexOf(id);
    if (node === undefined) continue;
    if (t.stage === "open") {
      colors[node] = colorAt(sevColor(t.worst));
      states[node] = NodeState.Highlighted;
      open.push({ node, count: t.open, worst: t.worst });
    } else if (t.stage === "other") {
      colors[node] = colorAt(FINDING_COLORS.other);
      states[node] = NodeState.Highlighted | NodeState.Hatched;
    } else if (t.stage === "tolerated") {
      colors[node] = colorAt(FINDING_COLORS.tolerated);
      states[node] = 0;
    } else {
      colors[node] = colorAt(FINDING_COLORS.resolved);
      states[node] = 0;
    }
  }
  open.sort((a, b) => SEV_ORDER.indexOf(sevKey(a.worst)) - SEV_ORDER.indexOf(sevKey(b.worst)) || b.count - a.count || a.node - b.node);
  const labels: ArcLabel[] = open.slice(0, FINDING_SIGNS).map((o) => ({ node: o.node, text: m("signOpen", { count: o.count }), color: sevColor(o.worst) }));
  // The palette rises with urgency so the mini map keeps the strongest of a pixel.
  const paint: RelationPaint = { ...dayPaint(), daylight: "dusk", states, colors, palette, labels };
  byFacts.set(f, { language: localeVersion(), paint });
  return paint;
}

function severityRows(f: FindingsFacts): KeyRow[] {
  const by = new Map<string, number>();
  for (const t of Object.values(f.byType)) if (t.stage === "open") by.set(sevKey(t.worst), (by.get(sevKey(t.worst)) ?? 0) + 1);
  const total = Object.values(f.counts).reduce((a, b) => a + b, 0) || 1;
  const rows: KeyRow[] = SEV_ORDER.filter((s) => (by.get(s) ?? 0) > 0).map((s) => ({ swatch: "box", color: SEVERITY_COLORS[s]!, label: sevWord(s), count: by.get(s)!, share: by.get(s)! / total }));
  if (f.counts.other > 0) rows.push({ swatch: "hatch", color: FINDING_COLORS.other, label: m("other"), count: f.counts.other, share: f.counts.other / total });
  rows.push({ swatch: "box", color: FINDING_COLORS.tolerated, label: m("tolerated"), count: f.counts.tolerated, share: f.counts.tolerated / total });
  rows.push({ swatch: "box", color: FINDING_COLORS.resolved, label: m("resolved"), count: f.counts.resolved, share: f.counts.resolved / total });
  return rows;
}

export function findingsLegend(input: FactInput): LegendItem[] {
  const missing = findingsMissing(input);
  if (missing) return [{ swatch: "none", text: missing, ...(input.facts?.findings === null ? { line: m("noneLine") } : {}) }];
  const f = facts(input);
  const items: LegendItem[] = severityRows(f)
    .filter((r) => (r.count ?? 0) > 0)
    .map((r) => ({ swatch: r.swatch, ...(r.color ? { color: r.color } : {}), text: `${r.label} ${fmt(r.count ?? 0)}` }));
  if (f.triageNote) items.push({ swatch: "none", text: m("triage"), line: m("triageLine") });
  return items;
}

export function findingsKey(input: FactInput): LensKey {
  const missing = findingsMissing(input);
  if (missing) return { title: m("findings"), rows: [], notes: [missing] };
  const f = facts(input);
  const notes: string[] = [];
  if (f.triageNote) notes.push(m("triage"));
  if (f.counts.other > 0) notes.push(m("otherNote"));
  if (f.lines.beyond > 0) notes.push(m("beyondNote", { count: f.lines.beyond }));
  if (f.profile) notes.push(m("profile", { name: f.profile }));
  const top = f.producers.filter((p) => p.open > 0).slice(0, 4).map((p) => `${p.title ?? p.id} ${fmt(p.open)}`);
  if (top.length > 0) notes.push(m("producers", { list: top.join(", ") }));
  return { title: `${m("findings")} · ${m("signOpen", { count: fmt(f.lines.open) })}`, rows: severityRows(f), notes };
}

export function findingsCard(input: FactInput, node: number, details: TypeDetails | null): string[] | null {
  if (findingsMissing(input) || !input.city) return null;
  const city = input.city;
  const f = facts(input);
  const id = city.strings[city.idRef[node]!]!;
  if (city.kind[node] !== NodeKind.Building) {
    let count = 0;
    for (const [t, x] of Object.entries(f.byType)) {
      const v = input.indexOf(t);
      if (v !== undefined && x.stage === "open" && inside(city, v, node)) count++;
    }
    return count > 0 ? [m("cardPlace", { count: fmt(count) })] : null;
  }
  const t = f.byType[id];
  if (!t) return [m("cardNone")];
  const lines = [m("cardCounts", { open: fmt(t.open), tolerated: fmt(t.tolerated), resolved: fmt(t.resolved), other: t.other > 0 ? m("cardOther", { count: fmt(t.other) }) : "" })];
  if (t.stage === "open" && t.worst) lines.push(m("cardWorst", { severity: t.worst }));
  // The type's own open lines, then those of its members (a type's count takes both in).
  const own = details?.id === id ? [...(details.findings?.open ?? []), ...details.members.flatMap((x) => x.findings?.open ?? [])] : [];
  for (const l of own.slice(0, 3)) lines.push(m("cardLine", { producer: l.producer, text: l.text.length > 160 ? `${l.text.slice(0, 157)}…` : l.text }));
  return lines;
}

function inside(city: CityPackage, v: number, node: number): boolean {
  for (let q = city.parent[v]!; q > 0; q = city.parent[q]!) if (q === node) return true;
  return false;
}

export function findingsHover(input: FactInput, node: number): string | null {
  if (findingsMissing(input) || !input.city) return null;
  const t = facts(input).byType[input.city.strings[input.city.idRef[node]!]!];
  if (!t) return null;
  return t.stage === "open" ? `${m("signOpen", { count: t.open })} · ${sevWord(t.worst)}` : t.stage === "other" ? m("other") : m(t.stage);
}

export function findingsChips(input: FactInput): { text: string; title: string }[] {
  if (findingsMissing(input)) return [];
  const f = facts(input);
  const chips = [{ text: m("signOpen", { count: fmt(f.lines.open) }), title: f.triageNote ? m("triage") : m("findingsTitle") }];
  if (f.lines.tolerated > 0) chips.push({ text: `${m("listTolerated")} ${fmt(f.lines.tolerated)}`, title: m("tolerated") });
  if (f.triageNote) chips.push({ text: m("triageLine"), title: m("triage") });
  return chips;
}

export function findingsList(input: FactInput, tabs: ListToggle[]): ListModel {
  // The building before the long finding, so it stays in view in the narrow panel.
  const columns = [
    { key: "severity", label: m("colSeverity") },
    { key: "building", label: m("colBuilding") },
    { key: "producer", label: m("colProducer") },
    { key: "text", label: m("colText") },
  ];
  const missing = findingsMissing(input);
  if (missing || !input.city) return { title: m("findings"), columns: [], rows: [], tabs, empty: missing ?? "" };
  const city = input.city;
  const f = facts(input);
  // The producer's title says what was found ("Methods longer than 50 lines"); its ID stays where no title is given.
  const titles = new Map(f.producers.map((p) => [p.id, p.title ?? p.id] as const));
  const row = (r: FindingRow): ListRow => {
    const node = input.indexOf(r.type);
    return {
      index: node ?? null,
      ...(r.node !== r.type ? { open: r.node } : {}),
      cells: { severity: SEV_ORDER.indexOf(sevKey(r.line.severity)), producer: titles.get(r.line.producer) ?? r.line.producer, text: r.line.text, building: node === undefined ? r.type : labelOf(city, node) },
      shown: { severity: severityWord(r.line.severity) },
    };
  };
  const sections: NonNullable<ListModel["sections"]> = [];
  if (f.tolerated.length > 0) sections.push({ title: `${m("listTolerated")} (${fmt(f.lines.tolerated)})`, columns, rows: f.tolerated.map(row) });
  if (f.resolved.length > 0) sections.push({ title: `${m("listResolved")} (${fmt(f.lines.resolved)})`, columns, rows: f.resolved.map(row) });
  return {
    title: m("listTitle", { count: f.openTotal }),
    columns,
    rows: f.open.map(row),
    tabs,
    ...(sections.length > 0 ? { sections } : {}),
    ...(f.open.length < f.openTotal ? { footer: m("listMore", { listed: fmt(f.open.length), count: fmt(f.openTotal) }) } : {}),
    ...(f.open.length === 0 ? { empty: m("listEmpty") } : {}),
  };
}

/** The severity in a list cell, in the window's language; a word the reader does not know as written. */
const severityWord = (s: string): string => (s === "critical" || s === "warning" || s === "info" ? m(`word_${s}`) : s);

/** A floor with an open finding in its worst severity; tolerated only grey; none idle. */
export function findingsFloor(floor: Floor): FloorClass | null {
  const l = floor.facts?.findings;
  if (!l) return null;
  if (l.open.length > 0) {
    const worst = l.open.map((x) => sevKey(x.severity)).sort((a, b) => SEV_ORDER.indexOf(a) - SEV_ORDER.indexOf(b))[0]!;
    return { color: SEVERITY_COLORS[worst]!, rank: 10 - SEV_ORDER.indexOf(worst) };
  }
  if (l.other.length > 0) return { color: FINDING_COLORS.other, rank: 2, hatched: true };
  if (l.tolerated.length > 0) return { color: FINDING_COLORS.tolerated, rank: 1 };
  return null;
}

export function findingsFloorLegend(floors: readonly Floor[]): LegendItem[] {
  const shown = floors.map(findingsFloor);
  const items: LegendItem[] = [];
  if (shown.some((c) => c && c.rank > 2)) items.push({ swatch: "box", color: SEVERITY_COLORS.warning!, text: m("floorOpen") });
  if (shown.some((c) => c?.rank === 1)) items.push({ swatch: "box", color: FINDING_COLORS.tolerated, text: m("floorTolerated") });
  return items;
}
