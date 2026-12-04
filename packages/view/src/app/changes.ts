/**
 * The lens "changes": what changed since the previous analysis, on the city. The server sends the changes per
 * building (`changes` message, `CityChanges` in core); this file paints them, says them in the legend, lists them and
 * gives the lines of the selection card.
 *
 * - The city turns to dusk; unchanged buildings are dimmed. New, renamed, moved, changed and relation-only types glow
 *   in their colour; a type whose code changed also carries a grid on its walls (`NodeState.Scaffold`). The
 *   scaffolds of files changed since the last commit are another thing (`construction.ts`): they stand in every
 *   lens.
 * - A weak match (renamed or moved on weak evidence) is an estimate: its own lighter colour and hatched
 *   (`NodeState.Hatched`), and the card says "probably".
 * - Types that went are not drawn. Their lots are brownfields (gravel); the list names them, and a click looks at the
 *   brownfield when the city shows one there. The brownfields of this analysis carry a frame (`changes-lots.ts`).
 * - Without a previous analysis the lens says that there is nothing to compare yet and leaves the city as it is: no
 *   city full of "new" buildings.
 * - **Since the last visit** (`ChangesFilter.visit`): the same painting with the changes the city chronicle counted
 *   since the end of the user's last visit (`ChronicleReport.city`). They carry no lots, so no brownfield is framed;
 *   the words say "since your last visit (…)" instead of "since the analysis of …". Without a chronicle the switch is
 *   off and says why (`visitBasis` in `chronicle.ts`).
 *
 * No DOM here, tested in Node.
 */

import {
  CHANGE_KINDS,
  cityChangesTotal,
  contentChanged,
  NodeKind,
  type ChangedType,
  type ChangeKind,
  type ChangeLine,
  type CityChanges,
  type CityPackage,
  type GoneType,
  type LotBox,
} from "@codecivitas/core";
import { NodeState } from "../render/types.js";
import { localTime } from "../ui/changes-line.js";
import type { LegendItem, ListModel, ListRow } from "../ui/panels.js";
import { labelOf, placeText } from "../ui/places.js";
import type { RelationPaint } from "./relations.js";
import type { VisitBasis } from "./chronicle.js";
import { formatNumber } from "../ui/number.js";
import { localTable, messages } from "../i18n/i18n.js";
import { moreTextDe, NOM_M } from "../i18n/core/more-de.js";
import {
  CHANGE_WORDS_L as CHANGE_WORDS,
  changedLines as changedTypeLines,
  changesSummary as cityChangesSummary,
  goneLine as goneTypeLine,
} from "../i18n/core/changes.js";

const m = messages("lens.changes", {
  sinceVisit: { en: "your last visit ({time})", de: "deinem letzten Besuch ({time})" },
  sinceAnalysis: { en: "the analysis of {time}", de: "der Analyse vom {time}" },
  comparingVisit: { en: "comparing with your last visit …", de: "Vergleich mit deinem letzten Besuch …" },
  visitNotKnown: { en: "the changes since your last visit are not known yet", de: "die Änderungen seit deinem letzten Besuch sind noch nicht bekannt" },
  comparingPrevious: { en: "comparing with the previous analysis …", de: "Vergleich mit der vorigen Analyse …" },
  nothingYet: {
    en: "nothing to compare yet: the server has no earlier analysis of this model. The next analysis fills the lens",
    de: "noch nichts zu vergleichen: Der Server hat keine frühere Analyse dieses Modells. Die nächste Analyse füllt die Linse",
  },
  legendAdded: { en: "new", de: "neu" },
  legendRenamed: { en: "renamed, kept its lot", de: "umbenannt, Grundstück behalten" },
  legendMoved: { en: "moved: a new lot, the old one is free (double frame)", de: "verschoben: neues Grundstück, das alte ist frei (doppelter Rahmen)" },
  legendMovedNoLot: { en: "moved: a new lot", de: "verschoben: neues Grundstück" },
  legendChanged: { en: "changed", de: "geändert" },
  legendRelations: { en: "only its relations changed", de: "nur die Beziehungen geändert" },
  // The same kinds in a word, for the legend line under the city: all five fit beside each other; the sentence
  // above is its tooltip and stands in the full legend.
  lineRenamed: { en: "renamed", de: "umbenannt" },
  lineMoved: { en: "moved", de: "verschoben" },
  lineRelations: { en: "relations only", de: "nur Beziehungen" },
  lineRelationsHidden: { en: "{word} ({count}) hidden", de: "{word} ({count}) ausgeblendet" },
  nothingChanged: { en: "nothing changed since {since}", de: "nichts geändert seit {since}" },
  relationsHidden: { en: "{word} ({count}): hidden, see the switch Relations only", de: "{word} ({count}): ausgeblendet, siehe den Schalter „Nur Beziehungen“" },
  weak: { en: "renamed or moved on weak evidence: an estimate ({count})", de: "umbenannt oder verschoben auf schwacher Grundlage: eine Schätzung ({count})" },
  grid: { en: "grid on the walls: the code of the type changed", de: "Gitter an den Wänden: Der Code des Typs hat sich geändert" },
  goneFramed: {
    en: {
      one: "{count} type gone: not drawn, a double frame on the lot it left (gravel); click it, or see the list",
      other: "{count} types gone: not drawn, a double frame on the lot it left (gravel); click it, or see the list",
    },
    de: {
      one: "{count} Typ verschwunden: nicht gezeichnet, ein doppelter Rahmen auf dem Grundstück, das er verlassen hat (Kies); klicke darauf oder sieh in die Liste",
      other: "{count} Typen verschwunden: nicht gezeichnet, ein doppelter Rahmen auf den Grundstücken, die sie verlassen haben (Kies); klicke darauf oder sieh in die Liste",
    },
  },
  gonePlain: {
    en: { one: "{count} type gone: not drawn; see the list", other: "{count} types gone: not drawn; see the list" },
    de: { one: "{count} Typ verschwunden: nicht gezeichnet; sieh in die Liste", other: "{count} Typen verschwunden: nicht gezeichnet; sieh in die Liste" },
  },
  dimmedRelations: { en: "dimmed: unchanged or only other relations since {since}", de: "gedimmt: unverändert oder nur andere Beziehungen seit {since}" },
  dimmed: { en: "dimmed: unchanged since {since}", de: "gedimmt: unverändert seit {since}" },
  estimate: { en: "estimate", de: "Schätzung" },
  fact: { en: "fact", de: "Tatsache" },
  gone: { en: "gone", de: "verschwunden" },
  removed: { en: "removed", de: "entfernt" },
  lines: { en: { one: "{count} line", other: "{count} lines" }, de: { one: "{count} Zeile", other: "{count} Zeilen" } },
  linesLotFree: { en: { one: "{count} line; lot free", other: "{count} lines; lot free" }, de: { one: "{count} Zeile; Grundstück frei", other: "{count} Zeilen; Grundstück frei" } },
  noChanges: { en: "No changes since {since}", de: "Keine Änderungen seit {since}" },
  sinceSummary: { en: "Since {since}: {summary}", de: "Seit {since}: {summary}" },
  colName: { en: "Name", de: "Name" },
  colChange: { en: "Change", de: "Änderung" },
  colBefore: { en: "Before", de: "Vorher" },
  colWhat: { en: "What", de: "Was" },
  colWhere: { en: "Where", de: "Wo" },
  colBasis: { en: "Basis", de: "Grundlage" },
  unchanged: { en: "Unchanged since {since}.", de: "Unverändert seit {since}." },
  newMembers: { en: "New members", de: "Neue Member" },
  changedMembers: { en: "Changed members (lines or access)", de: "Geänderte Member (Zeilen oder Zugriff)" },
  removedMembers: { en: "Removed members", de: "Entfernte Member" },
  andMore: { en: "{names} and {count} more", de: moreTextDe("{names} und {count} {weitere}", NOM_M) },
  lastVisitNotKnown: { en: "last visit not known", de: "letzter Besuch nicht bekannt" },
  comparingVisitTitle: {
    en: "The server compares the analysis shown with what you saw at the end of your last visit",
    de: "Der Server vergleicht die gezeigte Analyse mit dem, was du am Ende deines letzten Besuchs gesehen hast",
  },
  noChronicle: { en: "The server sent no chronicle of your visits", de: "Der Server hat keine Chronik deiner Besuche geschickt" },
  comparing: { en: "comparing …", de: "Vergleich läuft …" },
  nothingYetChip: { en: "nothing to compare yet", de: "noch nichts zu vergleichen" },
  comparingTitle: { en: "The server compares this analysis with the previous one", de: "Der Server vergleicht diese Analyse mit der vorigen" },
  nothingYetTitle: { en: "The lens needs two analyses of the same model: it fills with the next one", de: "Die Linse braucht zwei Analysen desselben Modells: Mit der nächsten füllt sie sich" },
  noChangesChip: { en: "no changes", de: "keine Änderungen" },
  summaryTitle: { en: "Since {since}; facts of the comparison, weak matches hatched", de: "Seit {since}; Tatsachen des Vergleichs, schwache Zuordnungen schraffiert" },
  relationsHiddenChip: { en: "relation-only changes hidden", de: "nur Beziehungen: ausgeblendet" },
  relationsHiddenTitle: { en: "Show types whose only change is in their relations", de: "Typen zeigen, die sich nur in ihren Beziehungen geändert haben" },
  relationsSwitch: { en: "Relations only", de: "Nur Beziehungen" },
  relationsSwitchTitle: { en: "Show types whose only change is in their relations to other types", de: "Typen zeigen, die sich nur in ihren Beziehungen zu anderen Typen geändert haben" },
  since: { en: "Since", de: "Seit" },
  lastAnalysis: { en: "last analysis", de: "letzter Analyse" },
  lastAnalysisTitle: { en: "The changes since the previous analysis of this model", de: "Die Änderungen seit der vorigen Analyse dieses Modells" },
  yourLastVisit: { en: "your last visit", de: "deinem letzten Besuch" },
  comparingVisitNote: {
    en: "The server compares the analysis shown with what you saw at the end of your last visit; the lens fills in a moment.",
    de: "Der Server vergleicht die gezeigte Analyse mit dem, was du am Ende deines letzten Besuchs gesehen hast; die Linse füllt sich gleich.",
  },
  comparingNote: { en: "The server compares this analysis with the previous one; the lens fills in a moment.", de: "Der Server vergleicht diese Analyse mit der vorigen; die Linse füllt sich gleich." },
  nothingYetNote: {
    en: "Nothing to compare yet. The lens shows what changed between two analyses of the same model: when the model file is written again (after a change to the code), the server compares it with the one shown now.",
    de: "Noch nichts zu vergleichen. Die Linse zeigt, was sich zwischen zwei Analysen desselben Modells geändert hat: Wird die Modelldatei neu geschrieben (nach einer Änderung am Code), vergleicht der Server sie mit der jetzt gezeigten.",
  },
  nothingChangedNote: { en: "Nothing changed since {since}.", de: "Seit {since} hat sich nichts geändert." },
  sinceSummaryNote: { en: "Since {since}: {summary}.", de: "Seit {since}: {summary}." },
  visitNote: {
    en: "The city chronicle compares the analysis shown with the one you saw at the end of your last visit. Types that went are not drawn; the chronicle keeps no lots, so their brownfields carry no frame.",
    de: "Die Stadtchronik vergleicht die gezeigte Analyse mit der, die du am Ende deines letzten Besuchs gesehen hast. Verschwundene Typen werden nicht gezeichnet; die Chronik merkt sich keine Grundstücke, darum tragen ihre Brachen keinen Rahmen.",
  },
  matchNote: {
    en: "Renamed and moved types are matched by the comparison: by ID, else by name, file, members and relations. A weak match is an estimate and hatched; zoning, to-do list and notes did not follow it.",
    de: "Umbenannte und verschobene Typen ordnet der Vergleich zu: nach ID, sonst nach Name, Datei, Membern und Beziehungen. Eine schwache Zuordnung ist eine Schätzung und schraffiert; Bebauungsplan, Merkliste und Notizen sind ihr nicht gefolgt.",
  },
  goneNote: { en: "Types that went are not drawn; their lots stay free as brownfields.", de: "Verschwundene Typen werden nicht gezeichnet; ihre Grundstücke bleiben als Brachen frei." },
  missingNote: {
    en: { one: "{count} changed type not in this city.", other: "{count} changed types not in this city." },
    de: { one: "{count} geänderter Typ ist nicht in dieser Stadt.", other: "{count} geänderte Typen sind nicht in dieser Stadt." },
  },
  omittedNote: {
    en: { one: "{count} more change not sent to the window (too many).", other: "{count} more changes not sent to the window (too many)." },
    de: { one: "{count} weitere Änderung nicht ans Fenster geschickt (zu viele).", other: "{count} weitere Änderungen nicht ans Fenster geschickt (zu viele)." },
  },
});

/**
 * Colours of the lens: apart from the reds of Unused and the warm and cool of Relations, bright enough on the dusk of
 * light and dark mode. The weak match is pale and hatched: it is an estimate.
 */
export const CHANGE_COLORS: Record<ChangeKind | "weak", string> = {
  added: "#4fd68b",
  moved: "#b08cff",
  renamed: "#5aa7ff",
  changed: "#ffc145",
  relations: "#c8b98f",
  weak: "#b8c4d8",
};

/**
 * Colour of the frame around the lot a type left that is gone (`changes-lots.ts`): no building has it. The lot a type
 * moved away from has the same frame in the colour of "moved".
 */
export const CHANGE_GONE_COLOR = "#ff8fb3";

/** What the lens shows; a setting of the view, not of the scene. */
export interface ChangesFilter {
  /** Types whose only change is in their relations. */
  relations: boolean;
  /**
   * Since the user's last visit (the city chronicle) instead of since the previous analysis. A setting of the view like
   * `relations`, not of the scene or a bookmark: "the last visit" means another time tomorrow, and the agent reads both
   * in `look` anyway.
   */
  visit?: boolean;
}
/**
 * Relation-only changes start hidden: one changed class can give dozens of them (L, 10 % changed: some 31,000),
 * and they would bury what really changed. The chip says they are hidden and brings them back.
 */
export const DEFAULT_CHANGES_FILTER: ChangesFilter = Object.freeze({ relations: false });

/** A type that went, and the brownfield it left in the city shown (centre, world metres), if there is one. */
export interface GoneOnCity {
  entry: GoneType;
  ground: { x: number; z: number } | null;
}

/** The changes laid onto one city package. */
export interface ChangesOnCity {
  byNode: Map<number, ChangedType>;
  gone: GoneOnCity[];
  /** Moved types: the brownfield of their old lot, by node. */
  oldLots: Map<number, { x: number; z: number }>;
  /** Entries whose ID the city does not have (left out of the package, or a city laid out from something else). */
  missing: number;
}

const cache = new WeakMap<CityChanges, WeakMap<CityPackage, ChangesOnCity>>();

/** The changes on a city, kept per pair: paint, legend, list and card all ask. Null without either. */
export function changesOn(city: CityPackage | null, changes: CityChanges | null): ChangesOnCity | null {
  if (!city || !changes || city.stage !== "full") return null;
  let perCity = cache.get(changes);
  if (!perCity) cache.set(changes, (perCity = new WeakMap()));
  const known = perCity.get(city);
  if (known) return known;
  const byId = new Map<string, number>();
  for (let i = 1; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.Building) byId.set(city.strings[city.idRef[i]!]!, i);
  const byNode = new Map<number, ChangedType>();
  let missing = 0;
  for (const e of changes.types) {
    const i = byId.get(e.id);
    if (i === undefined) missing++;
    else byNode.set(i, e);
  }
  const fields = brownfieldsOf(city);
  const gone = changes.gone.map((entry) => ({ entry, ground: entry.lot ? fields.find(entry.lot) : null }));
  const oldLots = new Map<number, { x: number; z: number }>();
  for (const [i, e] of byNode) {
    const at = e.kind === "moved" && e.lot ? fields.find(e.lot) : null;
    if (at) oldLots.set(i, at);
  }
  const on: ChangesOnCity = { byNode, gone, oldLots, missing };
  perCity.set(city, on);
  return on;
}

/** Brownfields of a package by a coarse grid of their centres, to find the one an old lot left. */
function brownfieldsOf(city: CityPackage): { find(lot: LotBox): { x: number; z: number } | null } {
  const b = city.brownfields;
  const cell = 16;
  const grid = new Map<string, number[]>();
  if (b) {
    for (let k = 0; k + 3 < b.length; k += 4) {
      const cx = b[k]! + b[k + 2]! / 2;
      const cz = b[k + 1]! + b[k + 3]! / 2;
      const key = `${Math.floor(cx / cell)}|${Math.floor(cz / cell)}`;
      const list = grid.get(key);
      if (list) list.push(k);
      else grid.set(key, [k]);
    }
  }
  return {
    find(lot) {
      if (!b) return null;
      const [x, z, w, d] = lot;
      let best: { x: number; z: number } | null = null;
      let bestDistance = Infinity;
      for (let gx = Math.floor(x / cell); gx <= Math.floor((x + w) / cell); gx++) {
        for (let gz = Math.floor(z / cell); gz <= Math.floor((z + d) / cell); gz++) {
          for (const k of grid.get(`${gx}|${gz}`) ?? []) {
            const cx = b[k]! + b[k + 2]! / 2;
            const cz = b[k + 1]! + b[k + 3]! / 2;
            // The brownfield lies on the old lot: its centre inside it (half a metre of slack for rounding).
            if (cx < x - 0.5 || cx > x + w + 0.5 || cz < z - 0.5 || cz > z + d + 0.5) continue;
            const distance = Math.hypot(cx - (x + w / 2), cz - (z + d / 2));
            if (distance < bestDistance) {
              bestDistance = distance;
              best = { x: cx, z: cz };
            }
          }
        }
      }
      return best;
    },
  };
}

/** "the analysis of 2026-11-26 10:42", or "your last visit (2026-11-26 17:40)": what the lens counts from. */
export function sinceWords(changes: CityChanges, visit = false): string {
  return visit ? m("sinceVisit", { time: localTime(changes.since) }) : m("sinceAnalysis", { time: localTime(changes.since) });
}

/** The lens without changes to paint: comparing, nothing to compare yet, or why the last visit is not known. */
function emptyText(pending: boolean, filter: ChangesFilter, basis: VisitBasis | undefined): string {
  if (filter.visit) return pending ? m("comparingVisit") : basis && !basis.available ? basis.reason : m("visitNotKnown");
  return pending ? m("comparingPrevious") : m("nothingYet");
}

const shown = (e: ChangedType, filter: ChangesFilter) => e.kind !== "relations" || filter.relations;
const colorKey = (e: ChangedType): ChangeKind | "weak" => (e.weak ? "weak" : e.kind);
const PALETTE_KEYS = [...CHANGE_KINDS, "weak"] as const;

/**
 * States, colours and daylight of the lens. Without changes (no previous analysis, or still comparing) the city stays
 * as it is, in daylight.
 */
export function paintChanges(city: CityPackage | null, changes: CityChanges | null, filter: ChangesFilter = DEFAULT_CHANGES_FILTER): RelationPaint {
  const off: RelationPaint = { mode: "off", daylight: "day", states: null, colors: null, palette: undefined, arcs: [], labels: [], incoming: 0, outgoing: 0, truncated: false };
  const on = changesOn(city, changes);
  if (!city || !on) return off;
  const n = city.nodeCount;
  const base = city.palette.length;
  const palette = [...city.palette, ...PALETTE_KEYS.map((k) => CHANGE_COLORS[k])];
  const colors = Uint16Array.from(city.color);
  const states = new Uint8Array(n);
  for (let i = 1; i < n; i++) {
    if (city.kind[i] !== NodeKind.Building) continue;
    const e = on.byNode.get(i);
    if (!e || !shown(e, filter)) {
      states[i] = NodeState.Dimmed;
      continue;
    }
    colors[i] = base + PALETTE_KEYS.indexOf(colorKey(e));
    states[i] = NodeState.Highlighted | (e.weak ? NodeState.Hatched : 0) | (contentChanged(e) ? NodeState.Scaffold : 0);
  }
  return { ...off, daylight: "dusk", states, colors, palette };
}

const LEGEND_WORDS: Readonly<Record<ChangeKind, string>> = localTable(() => ({
  added: m("legendAdded"),
  renamed: m("legendRenamed"),
  moved: m("legendMoved"),
  changed: m("legendChanged"),
  relations: m("legendRelations"),
}));

/** The kinds in one word each, for the legend line (`LegendItem.line`). */
const LINE_WORDS: Readonly<Record<ChangeKind, string>> = localTable(() => ({
  added: m("legendAdded"),
  renamed: m("lineRenamed"),
  moved: m("lineMoved"),
  changed: m("legendChanged"),
  relations: m("lineRelations"),
}));

/** The legend: what each colour stands for with its number, what is dimmed, and since when. */
export function changesLegend(changes: CityChanges | null, pending: boolean, filter: ChangesFilter = DEFAULT_CHANGES_FILTER, basis?: VisitBasis): LegendItem[] {
  if (!changes) return [{ swatch: "none", text: emptyText(pending, filter, basis) }];
  const c = changes.counts;
  const since = sinceWords(changes, filter.visit);
  if (cityChangesTotal(c) === 0) return [{ swatch: "none", text: m("nothingChanged", { since }) }];
  // The chronicle keeps no lots: nothing is framed where a type went or moved away from.
  const lots = changes.gone.some((g) => g.lot) || changes.types.some((e) => e.kind === "moved" && e.lot);
  const items: LegendItem[] = [];
  const empty: LegendItem[] = [];
  for (const kind of CHANGE_KINDS) {
    const k = c[kind] - (kind === "moved" || kind === "renamed" ? weakOf(changes, kind) : 0);
    // Every kind with its colour, also one that did not happen: the key reads the same on every city, and a
    // zero says that nothing of the kind changed rather than leaving the reader to wonder. The kinds that happened
    // come first, so a short line shows them before the zeros.
    // Hidden by the switch, still counted: the line of the window names them too.
    if (kind === "relations" && !filter.relations && k > 0) items.push({ swatch: "none", text: m("relationsHidden", { word: LEGEND_WORDS[kind], count: k }), line: m("lineRelationsHidden", { word: LINE_WORDS[kind], count: k }) });
    else (k > 0 ? items : empty).push({ swatch: "box", color: CHANGE_COLORS[kind], text: `${kind === "moved" && !lots ? m("legendMovedNoLot") : LEGEND_WORDS[kind]} (${formatNumber(k)})`, line: `${LINE_WORDS[kind]} (${formatNumber(k)})` });
  }
  items.push(...empty);
  if (c.weak > 0) items.push({ swatch: "hatch", color: CHANGE_COLORS.weak, text: m("weak", { count: c.weak }) });
  if (c.changed + c.renamed + c.moved > 0 && changes.types.some(contentChanged)) items.push({ swatch: "none", text: m("grid") });
  if (c.removed + c.ambiguous > 0) {
    if (lots) items.push({ swatch: "frame", color: CHANGE_GONE_COLOR, text: m("goneFramed", { count: c.removed + c.ambiguous }) });
    else items.push({ swatch: "none", text: m("gonePlain", { count: c.removed + c.ambiguous }) });
  }
  items.push({ swatch: "none", text: !filter.relations && c.relations > 0 ? m("dimmedRelations", { since }) : m("dimmed", { since }) });
  return items;
}

function weakOf(changes: CityChanges, kind: ChangeKind): number {
  let k = 0;
  for (const e of changes.types) if (e.weak && e.kind === kind) k++;
  return k;
}

/** One row of the list for a type that went: no building to select, the brownfield to look at. */
export interface GroundRow extends ListRow {
  ground?: { x: number; z: number; text: string };
}

/**
 * The list of the lens: changed types (a click selects the building) and types that went (a click looks at the
 * brownfield, when there is one). New, moved and renamed first, then changed, then relation-only, then gone.
 */
export function changesRows(city: CityPackage | null, changes: CityChanges | null, filter: ChangesFilter = DEFAULT_CHANGES_FILTER): ListModel | null {
  const on = changesOn(city, changes);
  if (!city || !changes || !on) return null;
  const rows: GroundRow[] = [];
  const order = [CHANGE_WORDS.added, CHANGE_WORDS.moved, CHANGE_WORDS.renamed, CHANGE_WORDS.changed, CHANGE_WORDS.relations, m("removed"), m("gone")];
  const rank = (word: string) => order.indexOf(word);
  const estimate = m("estimate");
  const fact = m("fact");
  for (const [i, e] of on.byNode) {
    if (!shown(e, filter)) continue;
    const lines = changedTypeLines(e);
    rows.push({
      index: i,
      cells: {
        name: labelOf(city, i),
        change: CHANGE_WORDS[e.kind],
        before: e.from ?? e.fromPlace ?? "",
        what: lines.slice(1).filter((l) => !l.estimate).map((l) => l.text).join(" "),
        where: placeText(city, i),
        basis: e.weak ? estimate : fact,
      },
    });
  }
  for (const g of on.gone) {
    const row: GroundRow = {
      index: null,
      cells: {
        name: g.entry.qualifiedName,
        change: g.entry.candidates ? m("gone") : m("removed"),
        before: g.entry.place,
        what: m(g.ground ? "linesLotFree" : "lines", { count: g.entry.lines }),
        where: g.entry.place,
        basis: fact,
      },
    };
    if (g.ground) row.ground = { ...g.ground, text: goneTypeLine(g.entry) };
    rows.push(row);
  }
  rows.sort((x, y) => rank(String(x.cells.change)) - rank(String(y.cells.change)) || String(x.cells.name).localeCompare(String(y.cells.name)));
  const total = cityChangesTotal(changes.counts);
  return {
    title: total === 0 ? m("noChanges", { since: sinceWords(changes, filter.visit) }) : m("sinceSummary", { since: sinceWords(changes, filter.visit), summary: cityChangesSummary(changes.counts) }),
    columns: [
      { key: "name", label: m("colName") },
      { key: "change", label: m("colChange") },
      { key: "before", label: m("colBefore") },
      { key: "what", label: m("colWhat") },
      { key: "where", label: m("colWhere") },
      { key: "basis", label: m("colBasis") },
    ],
    rows,
  };
}

/** What the selection card says first in this lens; null for a building that did not change or a non-building. */
export function changesCard(city: CityPackage | null, node: number, changes: CityChanges | null, visit = false): ChangeLine[] | null {
  const on = changesOn(city, changes);
  if (!city || city.kind[node] !== NodeKind.Building) return null;
  if (!changes) return null;
  const e = on?.byNode.get(node);
  if (!e) return [{ text: m("unchanged", { since: sinceWords(changes, visit) }) }];
  return [...changedTypeLines(e), ...memberChangeLines(e).map((text) => ({ text }))];
}

/**
 * The lines the selection card adds about the members of a type: which are new, changed and gone, by signature (at
 * most `max` each; the floors of the opened building show them). Nothing for a new type, for members that did not
 * change, or against the hashes of the chronicle (the counts of `changedTypeLines` say it then).
 */
export function memberChangeLines(e: ChangedType | undefined, max = 4): string[] {
  const mc = e?.memberChanges;
  if (!mc || mc.hashed) return [];
  const list = (label: string, names: readonly string[] | undefined) => {
    if (!names || names.length === 0) return null;
    const first = names.slice(0, max).join(", ");
    return `${label}: ${names.length > max ? m("andMore", { names: first, count: names.length - max }) : first}.`;
  };
  return [list(m("newMembers"), mc.added), list(m("changedMembers"), mc.changed), list(m("removedMembers"), mc.removed)].filter((x): x is string => x !== null);
}

/** The brownfield a moved building left, to look at from its card. */
export function oldLotOf(city: CityPackage | null, node: number, changes: CityChanges | null): { x: number; z: number } | null {
  return changesOn(city, changes)?.oldLots.get(node) ?? null;
}

export interface ChangesChip {
  text: string;
  title: string;
  without?: ChangesFilter;
}

/** The chips of the filter bar: what the lens compares, and the restriction with its way back. */
export function changesChips(changes: CityChanges | null, pending: boolean, filter: ChangesFilter = DEFAULT_CHANGES_FILTER, basis?: VisitBasis): ChangesChip[] {
  if (!changes && filter.visit) {
    return [{ text: pending ? m("comparingVisit") : m("lastVisitNotKnown"), title: pending ? m("comparingVisitTitle") : (basis?.reason ?? m("noChronicle")) }];
  }
  if (!changes) return [{ text: pending ? m("comparing") : m("nothingYetChip"), title: pending ? m("comparingTitle") : m("nothingYetTitle") }];
  const summary = cityChangesSummary(changes.counts);
  const chips: ChangesChip[] = [{ text: summary === "" ? m("noChangesChip") : summary, title: m("summaryTitle", { since: sinceWords(changes, filter.visit) }) }];
  if (!filter.relations && changes.counts.relations > 0) chips.push({ text: m("relationsHiddenChip"), title: m("relationsHiddenTitle"), without: { ...filter, relations: true } });
  return chips;
}

export interface ChangesSwitch {
  label: string;
  title: string;
  on: boolean;
  next: ChangesFilter;
}

/** The switch of the lens for its panel and the command palette. */
export function changesSwitches(filter: ChangesFilter = DEFAULT_CHANGES_FILTER): ChangesSwitch[] {
  return [{ label: m("relationsSwitch"), title: m("relationsSwitchTitle"), on: filter.relations, next: { ...filter, relations: !filter.relations } }];
}

/** The choice of the filter bar and the panel: since the last analysis, or since the user's last visit. */
export interface ChangesBasisChoice {
  label: string;
  options: { text: string; on: boolean; title: string; disabled?: true; next: ChangesFilter }[];
}

export function changesBasisChoice(filter: ChangesFilter, basis: VisitBasis): ChangesBasisChoice {
  const visit = filter.visit === true;
  return {
    label: m("since"),
    options: [
      { text: m("lastAnalysis"), on: !visit, title: m("lastAnalysisTitle"), next: { ...filter, visit: false } },
      { text: m("yourLastVisit"), on: visit, title: basis.reason, ...(basis.available || visit ? {} : { disabled: true as const }), next: { ...filter, visit: true } },
    ],
  };
}

/** What the panel of the lens says under its switch. */
export function changesNotes(city: CityPackage | null, changes: CityChanges | null, pending: boolean, filter: ChangesFilter = DEFAULT_CHANGES_FILTER, basis?: VisitBasis): string[] {
  if (!changes && filter.visit) {
    const why = basis?.reason ?? m("noChronicle");
    return [pending ? m("comparingVisitNote") : /\.⁆?$/.test(why) ? why : `${why}.`];
  }
  if (!changes) {
    return [
      pending ? m("comparingNote") : m("nothingYetNote"),
    ];
  }
  const out: string[] = [];
  const summary = cityChangesSummary(changes.counts);
  const since = sinceWords(changes, filter.visit);
  out.push(summary === "" ? m("nothingChangedNote", { since }) : m("sinceSummaryNote", { since, summary }));
  if (filter.visit) out.push(m("visitNote"));
  out.push(filter.visit ? m("matchNote") : `${m("matchNote")} ${m("goneNote")}`);
  const on = changesOn(city, changes);
  if (on && on.missing > 0) out.push(m("missingNote", { count: on.missing }));
  if (changes.omitted) out.push(m("omittedNote", { count: changes.omitted }));
  return out;
}
