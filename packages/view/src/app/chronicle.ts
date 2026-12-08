/**
 * The city chronicle in the window (panel Upkeep, tab Chronicle; a short note on opening): what
 * changed since the user's last visit of the solution, as the server reports it (`chronicle` message,
 * `ChronicleInfo` in core). Pure logic without DOM, tested in Node; `window/upkeep.ts` draws it.
 *
 * - **The notice.** When the report of the visit has news, the window says it once per visit, calmly: the sentence of
 *   `look` ("Since your last visit (…): 3 types changed …") with "Show what changed" and "Dismiss". It waits while
 *   something else has the user's attention (a tour, the first start and its hints, a suggestion of the agent, the
 *   build mode, a sheet at the bottom of a narrow window), and goes by itself a minute after it appeared once the user
 *   worked in the city since. A first visit says nothing; a record that could not be read says so only in the tab.
 * - **The tab.** The sentence, the counts, where most changed, the groups that are new, gone or renamed, the
 *   architecture, the types (at most 30), the analyser if it changed, and the earlier visits. Every line that names a
 *   place in the city flies there, as the rows of the other lists do. The words are those of `chronicleLines` in core,
 *   so the window and `look` say the same (tested).
 * - **The lens Changes since the last visit.** The report carries its changes per building (`report.city`); the lens
 *   paints them instead of those of the last analysis when the user switches it (`ChangesFilter.visit`). Without a
 *   chronicle the switch is off and says why (`visitBasis`).
 */

import {
  chronicleDistrictRoots,
  chronicleTotal,
  shortTypeName,
  useTotals,
  type ChronicleBrownfields,
  type ChronicleBuilt,
  type ChronicleGroup,
  type ChronicleInfo,
  type ChronicleReport,
  type ChronicleType,
  type ChronicleUsage,
  type ChronicleUseType,
  type ChronicleVisit,
  type Lens,
} from "@codecivitas/core";
import { localTime } from "../ui/changes-line.js";
import { formatNumber } from "../ui/number.js";
import { capital, locale, localTable, messages } from "../i18n/i18n.js";
import { moreTextDe, NOM_M } from "../i18n/core/more-de.js";
import { chronicleRenameText as chronicleRenameBits, chronicleSummaryText } from "../i18n/core/chronicle.js";

const m = messages("chronicle", {
  sentence: { en: "Since your last visit ({time}): {summary}.", de: "Seit deinem letzten Besuch ({time}): {summary}." },
  noticeTitle: { en: "Since your last visit", de: "Seit deinem letzten Besuch" },
  stateNone: { en: "This server keeps no chronicle of your visits.", de: "Dieser Server führt keine Chronik deiner Besuche." },
  statePending: { en: "Comparing with your last visit …", de: "Vergleich mit deinem letzten Besuch …" },
  stateFirst: {
    en: "This is the first visit recorded for this solution. From your next visit on, this tab says what changed in between.",
    de: "Das ist der erste aufgezeichnete Besuch dieser Solution. Ab deinem nächsten Besuch steht hier, was sich dazwischen geändert hat.",
  },
  stateUnreadable: {
    en: "The record of your last visit could not be read; the chronicle starts again with this visit.",
    de: "Die Aufzeichnung deines letzten Besuchs ließ sich nicht lesen; die Chronik beginnt mit diesem Besuch neu.",
  },
  stateUnavailable: {
    en: "This model is too large to compare without the model worker: the server keeps no chronicle of it.",
    de: "Dieses Modell ist zu groß, um es ohne den Modell-Worker zu vergleichen: Der Server führt keine Chronik dafür.",
  },
  grew: { en: "{count} grew", de: "{count} gewachsen" },
  shrank: { en: "{count} shrank", de: "{count} geschrumpft" },
  changed: { en: "changed", de: "geändert" },
  new: { en: "new", de: "neu" },
  removed: { en: "removed", de: "entfernt" },
  renamed: { en: "renamed", de: "umbenannt" },
  moved: { en: "moved", de: "verschoben" },
  changedTitle: {
    en: "Types that changed in themselves (lines, members, kind, access …) and kept their name and place",
    de: "Typen, die sich selbst geändert haben (Zeilen, Member, Art, Zugriff …) und Name und Ort behielten",
  },
  couldBeOne: { en: "{count} could be one of several new types", de: { one: "{count} könnte einer von mehreren neuen Typen sein", other: "{count} könnten einer von mehreren neuen Typen sein" } },
  ownName: { en: "own name", de: "eigener Name" },
  renamedTitle: {
    en: "Types whose own name changed; types that only went with a renamed namespace or project are not counted here",
    de: "Typen, deren eigener Name sich geändert hat; Typen, die nur mit einem umbenannten Namespace oder Projekt mitgingen, zählen hier nicht",
  },
  movedTitle: { en: "Types that went to another district than the one their district went to", de: "Typen, die in ein anderes Viertel gingen als dorthin, wohin ihr Viertel ging" },
  was: { en: "was {name}", de: "vorher {name}" },
  weakEvidence: { en: "weak evidence", de: "schwache Grundlage" },
  linesFromTo: { en: "lines {before} → {after}", de: "Zeilen {before} → {after}" },
  lines: { en: { one: "{count} line", other: "{count} lines" }, de: { one: "{count} Zeile", other: "{count} Zeilen" } },
  membersAdded: { en: { one: "{count} member added", other: "{count} members added" }, de: "{count} Member hinzugefügt" },
  membersRemoved: { en: { one: "{count} member removed", other: "{count} members removed" }, de: "{count} Member entfernt" },
  kindAmbiguous: { en: "gone, several could be it", de: "verschwunden, mehrere kommen infrage" },
  nothingChanged: { en: "nothing changed", de: "nichts geändert" },
  nothingCompared: { en: "nothing compared", de: "nichts verglichen" },
  firstVisit: { en: "first visit", de: "erster Besuch" },
  countChanged: { en: "{count} changed", de: "{count} geändert" },
  countNew: { en: "{count} new", de: "{count} neu" },
  countRemoved: { en: "{count} removed", de: "{count} entfernt" },
  countRenamed: { en: "{count} renamed", de: "{count} umbenannt" },
  countMoved: { en: "{count} moved", de: "{count} verschoben" },
  heading: { en: "Since your last visit · {time}", de: "Seit deinem letzten Besuch · {time}" },
  compared: {
    en: "Compared: the analysis of {before} ({beforeTypes} types) with the one shown ({after}, {afterTypes} types).",
    de: "Verglichen: die Analyse vom {before} ({beforeTypes} Typen) mit der gezeigten ({after}, {afterTypes} Typen).",
  },
  now: { en: "now", de: "jetzt" },
  providerChanged: {
    en: "The analyser changed ({before} → {after}): some differences may come from it, not from the code.",
    de: "Das Analysewerkzeug hat gewechselt ({before} → {after}): Manche Unterschiede können daher kommen, nicht vom Code.",
  },
  regrouped: {
    en: { one: "{count} type went with a renamed namespace or project (kept their lots).", other: "{count} types went with a renamed namespace or project (kept their lots)." },
    de: { one: "{count} Typ ging mit einem umbenannten Namespace oder Projekt mit (Grundstück behalten).", other: "{count} Typen gingen mit einem umbenannten Namespace oder Projekt mit (Grundstücke behalten)." },
  },
  reidentified: {
    en: {
      one: "{count} type has a new ID, name and place unchanged: the analyser names them anew; not counted as changes.",
      other: "{count} types have a new ID, name and place unchanged: the analyser names them anew; not counted as changes.",
    },
    de: {
      one: "{count} Typ hat eine neue ID, Name und Ort unverändert: Das Analysewerkzeug benennt ihn neu; zählt nicht als Änderung.",
      other: "{count} Typen haben eine neue ID, Name und Ort unverändert: Das Analysewerkzeug benennt sie neu; zählt nicht als Änderung.",
    },
  },
  relations: {
    en: { one: "{count} type has other relations only.", other: "{count} types have other relations only." },
    de: { one: "{count} Typ hat nur andere Beziehungen.", other: "{count} Typen haben nur andere Beziehungen." },
  },
  weak: {
    en: { one: "{count} match rests on weak evidence: an estimate, not a fact.", other: "{count} matches rest on weak evidence: an estimate, not a fact." },
    de: { one: "{count} Zuordnung beruht auf schwacher Grundlage: eine Schätzung, keine Tatsache.", other: "{count} Zuordnungen beruhen auf schwacher Grundlage: eine Schätzung, keine Tatsache." },
  },
  counts: { en: "Counts", de: "Zahlen" },
  layering: {
    en: { one: "{count} new project dependency against the layers", other: "{count} new project dependencies against the layers" },
    de: { one: "{count} neue Projektabhängigkeit gegen die Schichten", other: "{count} neue Projektabhängigkeiten gegen die Schichten" },
  },
  projectCycles: {
    en: { one: "{count} new or grown cycle of projects", other: "{count} new or grown cycles of projects" },
    de: { one: "{count} neuer oder gewachsener Zyklus von Projekten", other: "{count} neue oder gewachsene Zyklen von Projekten" },
  },
  districtCycles: {
    en: { one: "{count} new or grown cycle of districts", other: "{count} new or grown cycles of districts" },
    de: { one: "{count} neuer oder gewachsener Zyklus von Vierteln", other: "{count} neue oder gewachsene Zyklen von Vierteln" },
  },
  architecture: { en: "Architecture", de: "Architektur" },
  andMore: { en: "and {count} more", de: moreTextDe("und {count} {weitere}", NOM_M) },
  types: { en: "Types", de: "Typen" },
  mostChanges: { en: "Most changes in", de: "Die meisten Änderungen in" },
  byCity: { en: "By city", de: "Nach Stadt" },
  citiesRenamed: { en: "Cities renamed", de: "Umbenannte Städte" },
  typeCount: { en: { one: "{count} type", other: "{count} types" }, de: { one: "{count} Typ", other: "{count} Typen" } },
  newCities: { en: "New cities", de: "Neue Städte" },
  citiesGone: { en: "Cities gone", de: "Verschwundene Städte" },
  districtsRenamed: { en: "Districts renamed ({count})", de: "Umbenannte Viertel ({count})" },
  newDistricts: { en: "New districts ({count})", de: "Neue Viertel ({count})" },
  districtsGone: { en: "Districts gone ({count})", de: "Verschwundene Viertel ({count})" },
  foldersRenamed: { en: "Solution folders renamed", de: "Umbenannte Solution-Ordner" },
  basisReady: { en: "The changes since your last visit, which ended {time} (the city chronicle)", de: "Die Änderungen seit deinem letzten Besuch, der am {time} endete (die Stadtchronik)" },
  basisPending: {
    en: "Comparing the analysis shown with what you saw at the end of your last visit …",
    de: "Vergleich der gezeigten Analyse mit dem, was du am Ende deines letzten Besuchs gesehen hast …",
  },
  basisNoneOpen: { en: "No chronicle: the server keeps the visits of a solution, and none is open.", de: "Keine Chronik: Der Server führt die Besuche einer Solution, und keine ist geöffnet." },
  basisOlder: { en: "No chronicle: this server does not keep your visits (an older version).", de: "Keine Chronik: Dieser Server führt deine Besuche nicht (eine ältere Version)." },
  notAvailable: { en: "Not available: {why}", de: "Nicht verfügbar: {why}" },
  useTitle: { en: "State of use", de: "Nutzung" },
  useLost: { en: "no longer used", de: "nicht mehr benutzt" },
  useGained: { en: "now used", de: "jetzt benutzt" },
  useLostTitle: {
    en: "Used by production code at your last visit, unused or used by tests only now",
    de: "Beim letzten Besuch von Produktivcode benutzt, jetzt unbenutzt oder nur von Tests benutzt",
  },
  useGainedTitle: { en: "Unused or used by tests only at your last visit, used by production code now", de: "Beim letzten Besuch unbenutzt oder nur von Tests benutzt, jetzt von Produktivcode benutzt" },
  useTypes: { en: { one: "{count} type", other: "{count} types" }, de: { one: "{count} Typ", other: "{count} Typen" } },
  useMembers: { en: { one: "{count} member", other: "{count} members" }, de: "{count} Member" },
  useAnd: { en: "{a} and {b}", de: "{a} und {b}" },
  useTests: { en: "{count} only in tests", de: "{count} nur in Tests" },
  useChangedTitle: { en: "Use changed", de: "Nutzung geändert" },
  useTypeUnused: { en: "no longer used", de: "nicht mehr benutzt" },
  useTypeTests: { en: "used by tests only now", de: "jetzt nur von Tests benutzt" },
  useTypeUsed: { en: "now used", de: "jetzt benutzt" },
  useMembersLost: { en: { one: "{count} member no longer used", other: "{count} members no longer used" }, de: "{count} Member nicht mehr benutzt" },
  useMembersGained: { en: { one: "{count} member now used", other: "{count} members now used" }, de: "{count} Member jetzt benutzt" },
  useMoreGained: { en: "{count} now used", de: "{count} jetzt benutzt" },
  brownfieldsTitle: {
    en: { one: "Brownfields ({count} lot left free{moved})", other: "Brownfields ({count} lots left free{moved})" },
    de: { one: "Brachen ({count} Grundstück frei geworden{moved})", other: "Brachen ({count} Grundstücke frei geworden{moved})" },
  },
  brownfieldsMoved: {
    en: { one: ", {count} of them by a type moved away", other: ", {count} of them by types moved away" },
    de: { one: ", {count} davon durch einen verschobenen Typ", other: ", {count} davon durch verschobene Typen" },
  },
  builtTitle: {
    en: { one: "Brownfields built on ({count} new building{moved})", other: "Brownfields built on ({count} new buildings{moved})" },
    de: { one: "Brachen bebaut ({count} neues Gebäude{moved})", other: "Brachen bebaut ({count} neue Gebäude{moved})" },
  },
  builtMoved: {
    en: { one: ", {count} of them by a type moved here", other: ", {count} of them by types moved here" },
    de: { one: ", {count} davon durch einen hierher verschobenen Typ", other: ", {count} davon durch hierher verschobene Typen" },
  },
  builtMovedHere: { en: "moved here", de: "hierher verschoben" },
  builtRowTitle: {
    en: "A new building on a lot that was a brownfield at your last visit",
    de: "Ein neues Gebäude auf einem Grundstück, das beim letzten Besuch eine Brache war",
  },
});

const num = formatNumber;

/**
 * The summary of a report in the language of the window. English: the server's sentence when it sent one (the words
 * of `look`), else core's; German: built from the report, since the server writes English only.
 */
function summaryOf(info: ChronicleInfo, r: ChronicleReport): string {
  return locale() === "de" ? chronicleSummaryText(r) : (info.summary ?? chronicleSummaryText(r));
}

// --- what there is to tell --------------------------------------------------------------------------------------------

/** True when the report has something to tell: types that changed, came, went or moved, groups, or the architecture. */
export function chronicleHasNews(r: ChronicleReport | null | undefined): boolean {
  if (!r) return false;
  if (chronicleTotal(r.counts) > 0) return true;
  const d = r.districts.count;
  if (d.added + d.removed + d.renamed > 0) return true;
  if (r.cities.added.length + r.cities.removed.length + r.cities.renamed.length + r.regions.length > 0) return true;
  const a = r.architecture;
  if (a.layering + a.projectCycles + a.districtCycles > 0) return true;
  // A change of use alone is news: code nobody uses any more, or used again.
  if (r.usage) {
    const u = useTotals(r.usage);
    if (u.lostTypes + u.lostMembers + u.gainedTypes + u.gainedMembers > 0) return true;
  }
  return false;
}

/** What the window knows of the chronicle. `none`: the server sent none (an older server) or there is no solution. */
export type ChronicleState = "none" | "pending" | "first" | "unreadable" | "unavailable" | "ready";

export function chronicleState(info: ChronicleInfo | null | undefined): ChronicleState {
  if (!info) return "none";
  if (info.report) return "ready";
  if (info.pending) return "pending";
  if (info.missing) return info.missing;
  // Known visit, no report and nothing missing: the report follows (the server has not compared yet).
  return "pending";
}

/** "Since your last visit (2026-11-26 17:40): 3 types changed, 1 new; most in Shop.Billing." The sentence of `look`. */
export function chronicleSentence(info: ChronicleInfo | null | undefined): string | null {
  if (!info?.report) return null;
  return m("sentence", { time: localTime(info.since ?? ""), summary: summaryOf(info, info.report) });
}

// --- the notice when the window opens ------------------------------------------------------------------------------------

/** What has the user's attention now: the notice waits while any of it is true. */
export interface NoticeBlockers {
  /** A tour plays or its bar shows. */
  tour: boolean;
  /** The first start is not over: building land, growing, the first flight, its caption, a hint or the welcome card. */
  firstStart: boolean;
  /** The agent suggests a view (the notice must not cover or crowd it). */
  suggestion: boolean;
  /** The build mode is on, or a tour is presented. */
  busy: boolean;
  /** A narrow window shows a sheet at the bottom (the card or a panel), where the notice would stand. */
  sheet: boolean;
  /** The user looks at the chronicle already: the tab is open, or the lens Changes shows the changes since the visit. */
  looking: boolean;
}

export const NOTHING_BLOCKS: NoticeBlockers = Object.freeze({ tour: false, firstStart: false, suggestion: false, busy: false, sheet: false, looking: false });

/** Where the notice remembers the visits it told (a cookie: the port of the server changes, the host does not). */
export interface NoticeStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const NOTICE_KEY = "codecivitas_chronicle_told";
/** Visits remembered: enough for a few solutions open in turn. */
const TOLD_MAX = 8;
/** The notice goes by itself this long after it appeared, once the user worked in the city since (they saw it). */
export const NOTICE_LINGER_MS = 60_000;

export interface NoticeView {
  /** "Since your last visit" and the time, then the sentence without them. */
  title: string;
  when: string;
  text: string;
  /** The whole sentence, for screen readers and the tooltip. */
  sentence: string;
}

/**
 * The notice of one visit. `update` decides whether it shows; it shows at most once per visit (remembered in
 * `storage` from the moment it first shows, so another window or a reload does not show it again).
 */
export class ChronicleNotice {
  private visible: NoticeView | null = null;
  private visit: string | null = null;
  /** When it first showed in this window for this visit; null: not yet, or told. */
  private shownAt: number | null = null;
  private inputSince = false;
  private done = new Set<string>();

  constructor(
    private readonly storage: NoticeStorage | null,
    private readonly now: () => number = () => Date.now(),
  ) {
    for (const v of (this.read() ?? "").split(",")) if (v) this.done.add(v);
  }

  /** What shows now; null for nothing. */
  get shown(): NoticeView | null {
    return this.visible;
  }

  /**
   * Brings the notice in step with the chronicle and what else is on screen. Returns true when what shows changed.
   * A blocked notice waits (it was not told); one that showed and is blocked now hides and comes back afterwards.
   */
  update(info: ChronicleInfo | null | undefined, blockers: NoticeBlockers = NOTHING_BLOCKS): boolean {
    const before = this.visible;
    const key = info?.visit ?? null;
    const news = info?.report && chronicleHasNews(info.report) ? info : null;
    if (!news || key === null) {
      this.visible = null;
      return before !== null;
    }
    if (key !== this.visit) {
      this.visit = key;
      this.shownAt = null;
      this.inputSince = false;
    }
    const told = this.done.has(key) && this.shownAt === null;
    const blocked = blockers.tour || blockers.firstStart || blockers.suggestion || blockers.busy || blockers.sheet || blockers.looking;
    if (told || (this.shownAt !== null && this.inputSince && this.now() - this.shownAt >= NOTICE_LINGER_MS)) {
      if (this.shownAt !== null) this.finish();
      this.visible = null;
      return before !== null;
    }
    if (blocked) {
      // Looking at the chronicle tells it: the notice has nothing to add.
      if (blockers.looking) this.finish();
      this.visible = null;
      return before !== null;
    }
    const sentence = chronicleSentence(news)!;
    const when = localTime(news.since ?? "");
    this.visible = { title: m("noticeTitle"), when, text: `${capital(summaryOf(news, news.report!))}.`, sentence };
    if (this.shownAt === null) {
      this.shownAt = this.now();
      this.remember(key);
    }
    return before === null || before.sentence !== this.visible.sentence;
  }

  /** The user worked in the city: from now on the notice may go by itself (`NOTICE_LINGER_MS` after it appeared). */
  userInput(): void {
    if (this.shownAt !== null) this.inputSince = true;
  }

  /** Dismiss, or "Show what changed": the notice goes for this visit. */
  dismiss(): void {
    if (this.visit !== null) this.remember(this.visit);
    this.finish();
    this.visible = null;
  }

  private finish(): void {
    if (this.visit !== null) this.remember(this.visit);
    // Told: it does not come back in this window either.
    this.shownAt = null;
  }

  private remember(visit: string): void {
    if (this.done.has(visit)) {
      this.done.delete(visit);
      this.done.add(visit);
    } else this.done.add(visit);
    const list = [...this.done].slice(-TOLD_MAX);
    this.done = new Set(list);
    try {
      this.storage?.setItem(NOTICE_KEY, list.join(","));
    } catch {
      // Without storage the notice is told once per window.
    }
  }

  private read(): string | null {
    try {
      return this.storage?.getItem(NOTICE_KEY) ?? null;
    } catch {
      return null;
    }
  }
}

// --- the tab Chronicle -----------------------------------------------------------------------------------------------

/** A line of the tab. `go`: the node it flies to (a type, district or city ID); `lens`: a lens it opens. */
export interface ChronicleRow {
  text: string;
  sub?: string;
  count?: number;
  go?: string;
  lens?: Lens;
  title?: string;
  /** A renamed group: its old name (`text` says "from → to" as look does; the window shows the new name first). */
  was?: string;
  /** A renamed group: its new name. */
  now?: string;
}

export interface ChronicleSection {
  title: string;
  rows: ChronicleRow[];
}

export interface ChronicleTab {
  state: ChronicleState;
  /** A calm sentence about the state while there is no report (comparing, first visit, unreadable, too large). */
  stateText: string | null;
  /** "Since your last visit · 2026-11-26 17:40". */
  heading: string | null;
  /** The sentence of `look`, without its date: "3 types changed (2 grew), 1 new." */
  summary: string | null;
  /** Which analyses were compared. */
  compared: string | null;
  /** A report of an earlier analysis is being replaced (`pending` with a report). */
  updating: boolean;
  /** Lines worth knowing: the analyser changed, groups renamed with their types, relation-only changes, new IDs, weak matches. */
  notes: string[];
  sections: ChronicleSection[];
  /** The changes per building can be painted (lens Changes since the last visit). */
  canPaint: boolean;
  visits: ChronicleRow[];
  /** All changes that count, for the badge of Upkeep. */
  total: number;
}

const STATE_TEXT: Readonly<Record<Exclude<ChronicleState, "ready">, string>> = localTable(() => ({
  none: m("stateNone"),
  pending: m("statePending"),
  first: m("stateFirst"),
  unreadable: m("stateUnreadable"),
  unavailable: m("stateUnavailable"),
}));

/** "Shop.Billing in Shop.Core (5)": a group of the report with its number of types. */
const groupRow = (g: ChronicleGroup, has: (id: string) => boolean): ChronicleRow => ({ text: g.name, ...(g.types !== undefined ? { count: g.types } : {}), ...(has(g.id) ? { go: g.id } : {}) });

/** The rows of the counts: what changed, in the order of the sentence. */
function countRows(r: ChronicleReport): ChronicleRow[] {
  const c = r.counts;
  const rows: ChronicleRow[] = [];
  const how: string[] = [];
  if (c.grown > 0) how.push(m("grew", { count: c.grown }));
  if (c.shrunk > 0) how.push(m("shrank", { count: c.shrunk }));
  if (c.changed > 0) rows.push({ text: m("changed"), count: c.changed, ...(how.length > 0 ? { sub: how.join(", ") } : {}), title: m("changedTitle") });
  if (c.added > 0) rows.push({ text: m("new"), count: c.added });
  if (c.removed > 0) rows.push({ text: m("removed"), count: c.removed, ...(c.ambiguous > 0 ? { sub: m("couldBeOne", { count: c.ambiguous }) } : {}) });
  // Their own name: types that only went with a renamed namespace or project are said per group, below.
  if (c.renamed > 0) rows.push({ text: m("renamed"), count: c.renamed, sub: m("ownName"), title: m("renamedTitle") });
  if (c.moved > 0) rows.push({ text: m("moved"), count: c.moved, title: m("movedTitle") });
  return rows;
}

/** "lines 120 → 180, 2 members added": what `chronicleTypeLine` says in its brackets after the kind. */
export function chronicleTypeBits(t: ChronicleType): string[] {
  const bits: string[] = [];
  if (t.from) bits.push(m("was", { name: t.from }));
  if (t.weak) bits.push(m("weakEvidence"));
  if (t.lines && t.kind !== "removed" && t.kind !== "ambiguous" && t.lines[0] !== t.lines[1]) bits.push(m("linesFromTo", { before: t.lines[0], after: t.lines[1] }));
  if (t.kind === "removed" || t.kind === "ambiguous") bits.push(m("lines", { count: t.lines?.[0] ?? 0 }));
  if (t.members) {
    if (t.members[0] > 0) bits.push(m("membersAdded", { count: t.members[0] }));
    if (t.members[1] > 0) bits.push(m("membersRemoved", { count: t.members[1] }));
  }
  return bits;
}

/** The word for the kind of a type, as `look` says it. */
export function chronicleKindWord(t: ChronicleType): string {
  return t.kind === "ambiguous" ? m("kindAmbiguous") : t.kind === "added" ? m("new") : m(t.kind);
}

/** A type of the report as a row: its short name, what happened; it flies to the building unless the type went. */
function typeRow(t: ChronicleType, has: (id: string) => boolean): ChronicleRow {
  const bits = chronicleTypeBits(t);
  const gone = t.kind === "removed" || t.kind === "ambiguous";
  return {
    text: shortTypeName(t.qualifiedName),
    sub: `${chronicleKindWord(t)}${bits.length > 0 ? `: ${bits.join(", ")}` : ""}`,
    title: t.qualifiedName,
    ...(!gone && has(t.id) ? { go: t.id } : {}),
  };
}

/** "2026-11-26 09:10–17:40" for a visit within a day, else both times; with what it saw change. */
export function visitRow(v: ChronicleVisit): ChronicleRow {
  const end = localTime(v.end);
  const start = localTime(v.start || v.end);
  const span = start.slice(0, 10) === end.slice(0, 10) ? `${start}–${end.slice(11)}` : `${start} – ${end}`;
  const what = v.counts ? countsWords(v) || m("nothingChanged") : v.since ? m("nothingCompared") : m("firstVisit");
  // The summary of a visit comes from the server, in English: German shows the counts alone.
  return { text: span, sub: what, ...(v.summary && locale() !== "de" ? { title: capital(v.summary) } : {}) };
}

function countsWords(v: ChronicleVisit): string {
  const c = v.counts!;
  const parts: string[] = [];
  if (c.changed > 0) parts.push(m("countChanged", { count: c.changed }));
  if (c.added > 0) parts.push(m("countNew", { count: c.added }));
  if (c.removed > 0) parts.push(m("countRemoved", { count: c.removed }));
  if (c.renamed > 0) parts.push(m("countRenamed", { count: c.renamed }));
  if (c.moved > 0) parts.push(m("countMoved", { count: c.moved }));
  return parts.join(", ");
}

/**
 * The tab Chronicle. `has` says whether the city shown has a node of that ID (a line flies there only then).
 * Section titles and their rows read like the lines of `chronicleLines`: "Most changes in: A (5), B (3)."
 */
export function chronicleTab(info: ChronicleInfo | null | undefined, has: (id: string) => boolean = () => false): ChronicleTab {
  const state = chronicleState(info);
  const visits = (info?.visits ?? []).filter((v) => v.end).map(visitRow);
  const empty: ChronicleTab = { state, stateText: null, heading: null, summary: null, compared: null, updating: false, notes: [], sections: [], canPaint: false, visits, total: 0 };
  if (state !== "ready") return { ...empty, stateText: STATE_TEXT[state] };
  const r = info!.report!;
  const c = r.counts;
  const tab: ChronicleTab = {
    ...empty,
    heading: m("heading", { time: localTime(info!.since ?? "") }),
    summary: `${capital(summaryOf(info!, r))}.`,
    compared: m("compared", { before: localTime(r.before.analyzedAt || info!.since || ""), beforeTypes: r.before.types, after: r.after.analyzedAt ? localTime(r.after.analyzedAt) : m("now"), afterTypes: r.after.types }),
    updating: info!.pending === true,
    canPaint: r.city.types.length + r.city.gone.length > 0,
    total: chronicleTotal(c),
  };
  if (r.providerChanged) tab.notes.push(m("providerChanged", { before: r.before.provider, after: r.after.provider }));
  // The plain sentences of `look`, word for word (in English).
  if (c.regrouped > 0) tab.notes.push(m("regrouped", { count: c.regrouped }));
  if (c.reidentified > 0) tab.notes.push(m("reidentified", { count: c.reidentified }));
  if (c.relations > 0) tab.notes.push(m("relations", { count: c.relations }));
  if (c.weak > 0) tab.notes.push(m("weak", { count: c.weak }));

  const counts = countRows(r);
  if (counts.length > 0) tab.sections.push({ title: m("counts"), rows: counts });
  for (const s of groupSections(r, has)) tab.sections.push(s);
  const a = r.architecture;
  if (a.layering + a.projectCycles + a.districtCycles > 0) {
    const rows: ChronicleRow[] = [];
    if (a.layering > 0) rows.push({ text: m("layering", { count: a.layering }), lens: "architecture" });
    if (a.projectCycles > 0) rows.push({ text: m("projectCycles", { count: a.projectCycles }), lens: "architecture" });
    if (a.districtCycles > 0) rows.push({ text: m("districtCycles", { count: a.districtCycles }), lens: "architecture" });
    tab.sections.push({ title: m("architecture"), rows });
  }
  for (const s of upkeepSections(r, has)) tab.sections.push(s);
  if (r.types.length > 0) {
    const rows = r.types.map((t) => typeRow(t, has));
    const total = chronicleTotal(c);
    if (total > r.types.length) rows.push({ text: m("andMore", { count: total - r.types.length }) });
    tab.sections.push({ title: m("types"), rows });
  }
  return tab;
}

/** "1 type and 3 members", "3 members": as core's words for the changes of use. */
function useWords(types: number, members: number): string {
  const bits: string[] = [];
  if (types > 0) bits.push(m("useTypes", { count: types }));
  if (members > 0) bits.push(m("useMembers", { count: members }));
  return bits.length === 2 ? m("useAnd", { a: bits[0]!, b: bits[1]! }) : (bits[0] ?? "");
}

/** What a type of the list of use says, as core's `chronicleUseBits`: "no longer used", "2 members no longer used, 1 now used". */
export function chronicleUseWords(t: ChronicleUseType): string {
  if (t.type === "unused") return m("useTypeUnused");
  if (t.type === "testsOnly") return m("useTypeTests");
  if (t.type === "used") return m("useTypeUsed");
  const [lost, gained] = t.members ?? [0, 0];
  const bits: string[] = [];
  if (lost > 0) bits.push(m("useMembersLost", { count: lost }));
  if (gained > 0) bits.push(lost > 0 ? m("useMoreGained", { count: gained }) : m("useMembersGained", { count: gained }));
  return bits.join(", ");
}

/** The state of use: what is no longer used and what is used now (each row opens the lens Unused), then the types. */
function useSections(u: ChronicleUsage, has: (id: string) => boolean): ChronicleSection[] {
  const x = useTotals(u);
  const rows: ChronicleRow[] = [];
  const lost = useWords(x.lostTypes, x.lostMembers);
  const tests = u.types.testsOnly + (u.members?.testsOnly ?? 0);
  if (lost) rows.push({ text: m("useLost"), sub: tests > 0 ? `${lost}, ${m("useTests", { count: tests })}` : lost, lens: "unused", title: m("useLostTitle") });
  const gained = useWords(x.gainedTypes, x.gainedMembers);
  if (gained) rows.push({ text: m("useGained"), sub: gained, lens: "unused", title: m("useGainedTitle") });
  const out: ChronicleSection[] = [];
  if (rows.length > 0) out.push({ title: m("useTitle"), rows });
  if (u.list.length > 0) {
    const list: ChronicleRow[] = u.list.map((t) => ({ text: shortTypeName(t.qualifiedName), sub: chronicleUseWords(t), title: t.qualifiedName, ...(has(t.id) ? { go: t.id } : {}) }));
    if (u.count > u.list.length) list.push({ text: m("andMore", { count: u.count - u.list.length }) });
    out.push({ title: m("useChangedTitle"), rows: list });
  }
  return out;
}

/** The title of the brownfields, as core's `chronicleBrownfieldTitle`: "Brownfields (3 lots left free, 1 of them by a type moved away)". */
export function brownfieldsTitle(b: ChronicleBrownfields): string {
  return m("brownfieldsTitle", { count: b.left, moved: b.moved > 0 ? m("brownfieldsMoved", { count: b.moved }) : "" });
}

/** The title of the brownfields built on, as core's `chronicleBuiltTitle`: "Brownfields built on (2 new buildings, 1 of them by a type moved here)". */
export function builtTitle(b: ChronicleBuilt): string {
  return m("builtTitle", { count: b.count, moved: b.moved > 0 ? m("builtMoved", { count: b.moved }) : "" });
}

/**
 * Upkeep beside the changes of the types: the state of use (absent when either analysis had none:
 * then nothing is said), the brownfields by district and the new buildings on brownfields of the last visit (absent
 * without the city plans of both visits), each section a line of `chronicleLines` (the types of the state
 * of use as its list, like the types).
 */
function upkeepSections(r: ChronicleReport, has: (id: string) => boolean): ChronicleSection[] {
  const out = r.usage ? useSections(r.usage, has) : [];
  const b = r.brownfields;
  if (b) {
    const rows: ChronicleRow[] = b.districts.map((g) => groupRow(g, has));
    if (b.count > b.districts.length) rows.push({ text: "…" });
    out.push({ title: brownfieldsTitle(b), rows });
  }
  const built = r.built;
  if (built) {
    const rows: ChronicleRow[] = built.types.map((t) => ({
      text: shortTypeName(t.qualifiedName),
      sub: t.moved ? `${t.district}, ${m("builtMovedHere")}` : t.district,
      title: `${t.qualifiedName} · ${m("builtRowTitle")}`,
      ...(has(t.id) ? { go: t.id } : {}),
    }));
    if (built.count > built.types.length) rows.push({ text: "…" });
    out.push({ title: builtTitle(built), rows });
  }
  return out;
}

/**
 * The groups of the report, each section one line of `chronicleLines`: where most changed, by city, cities and
 * districts renamed, new or gone, solution folders renamed.
 */
function groupSections(r: ChronicleReport, has: (id: string) => boolean): ChronicleSection[] {
  const out: ChronicleSection[] = [];
  // Groups are named when one of them has several; one change in each says nothing about where.
  const hot = (r.hot[0]?.types ?? 0) >= 2 ? r.hot.filter((g) => (g.types ?? 0) > 0) : [];
  if (hot.length > 0) out.push({ title: m("mostChanges"), rows: hot.map((g) => groupRow(g, has)) });
  const cities = (r.hotCities[0]?.types ?? 0) >= 2 ? r.hotCities.filter((g) => (g.types ?? 0) > 0) : [];
  if (cities.length > 1) out.push({ title: m("byCity"), rows: cities.map((g) => groupRow(g, has)) });
  const d = r.districts;
  if (r.cities.renamed.length > 0) out.push({ title: m("citiesRenamed"), rows: r.cities.renamed.map((x) => ({ text: `${x.from} → ${x.to}`, was: x.from, now: x.to, sub: m("typeCount", { count: x.types }), ...(has(x.id) ? { go: x.id } : {}) })) });
  if (r.cities.added.length > 0) out.push({ title: m("newCities"), rows: r.cities.added.map((x) => ({ text: x.name, sub: m("typeCount", { count: x.types ?? 0 }), ...(has(x.id) ? { go: x.id } : {}) })) });
  if (r.cities.removed.length > 0) out.push({ title: m("citiesGone"), rows: r.cities.removed.map((x) => ({ text: x.name, sub: m("typeCount", { count: x.types ?? 0 }) })) });
  if (d.renamed.length > 0) {
    // One row per namespace renamed with those within it, as look says it.
    const { roots, count } = chronicleDistrictRoots(d);
    out.push({ title: m("districtsRenamed", { count: d.count.renamed }), rows: [...roots.map((x) => ({ text: `${x.from} → ${x.to}`, was: x.from, now: x.to, sub: chronicleRenameBits(x), ...(has(x.id) ? { go: x.id } : {}) })), ...(count > roots.length ? [{ text: "…" }] : [])] });
  }
  if (d.added.length > 0) out.push({ title: m("newDistricts", { count: d.count.added }), rows: [...d.added.map((x) => ({ text: x.name, ...(has(x.id) ? { go: x.id } : {}) })), ...(d.count.added > d.added.length ? [{ text: "…" }] : [])] });
  if (d.removed.length > 0) out.push({ title: m("districtsGone", { count: d.count.removed }), rows: [...d.removed.map((x) => ({ text: x.name })), ...(d.count.removed > d.removed.length ? [{ text: "…" }] : [])] });
  if (r.regions.length > 0) out.push({ title: m("foldersRenamed"), rows: r.regions.map((x) => ({ text: `${x.from} → ${x.to}`, was: x.from, now: x.to })) });
  return out;
}

/**
 * A section as the line of `look` says it ("Most changes in: A (5), B (3)."), for the test that window and `look`
 * agree. Rows with a count carry it in brackets, rows with `sub` too ("A → B (12 types)").
 */
export function sectionLine(s: ChronicleSection): string {
  const item = (r: ChronicleRow) => (r.count !== undefined ? `${r.text} (${num(r.count)})` : r.sub !== undefined ? `${r.text} (${r.sub})` : r.text);
  // Renamed groups ("A → B") are set apart by semicolons, as `look` writes them; their rows carry the old name.
  const sep = s.rows.some((r) => r.was !== undefined) ? "; " : ", ";
  const rows = s.rows.filter((r) => r.text !== "…");
  const more = rows.length < s.rows.length ? (sep === "; " ? "; …" : ", …") : "";
  return `${s.title}: ${rows.map(item).join(sep)}${more}.`;
}

// --- the lens Changes since the last visit -------------------------------------------------------------------------------

/** Whether the lens Changes can show the changes since the last visit, and the words for its switch. */
export interface VisitBasis {
  /** The switch can be turned on (a report is there or follows). */
  available: boolean;
  /** The report follows: the lens says "comparing with your last visit …". */
  pending: boolean;
  /** The title of the switch: since when, or why it is off. */
  reason: string;
  /** The end of the last visit, for the words of the lens ("since your last visit (…)"). */
  since: string | null;
}

/** `received`: a `chronicle` message came at all (an older server sends none). */
export function visitBasis(info: ChronicleInfo | null | undefined, received = true): VisitBasis {
  const state = chronicleState(info);
  const since = info?.since ?? null;
  switch (state) {
    case "ready":
      return { available: true, pending: false, reason: m("basisReady", { time: localTime(since ?? "") }), since };
    case "pending":
      return { available: true, pending: true, reason: m("basisPending"), since };
    case "none":
      return { available: false, pending: false, reason: received ? m("basisNoneOpen") : m("basisOlder"), since: null };
    default:
      return { available: false, pending: false, reason: m("notAvailable", { why: `${STATE_TEXT[state].charAt(0).toLowerCase()}${STATE_TEXT[state].slice(1)}` }), since: null };
  }
}
