/**
 * Buildings under construction: from the `construction` message of the server to what the view
 * shows. Pure logic, no DOM and no three.js; tested in Node.
 *
 *   constructionSites      message → the sites the renderer draws (`render/construction.ts`)
 *   constructionCardLines  the line in the card of a building ("Under construction since the last commit: lines …")
 *   districtCardLine       the line in the card of a district
 *   constructionRows       the list in the panel Places, with its filter
 *   constructionLegend     the entry of the legend
 *   touchedSlabs           the floors of an opened building whose lines changed
 *
 * Decisions:
 *
 * - **The message is the whole state.** Nothing is kept from one message to the next: the view shows what the last
 *   one says, and the renderer compares two pictures for its short animations only.
 * - **Always on.** Scaffolds need no lens ("erscheint sofort"); every lens keeps them, quietly.
 * - **Many sites are summed up** where the server says so (`summary`, from `summaryFrom` sites in a district): one
 *   sign with the count, the scaffolds once the user comes close (a format run must not turn half the
 *   city into a building site).
 * - Paths, names and numbers from the model go to the page as text only (`textContent`); this module only makes
 *   strings.
 */

import {
  NodeKind,
  shortNameOfId,
  type CityPackage,
  type ConstructionChange,
  type ConstructionInfo,
  type ConstructionPart,
  type ConstructionType,
} from "@codecivitas/core";
import type { BuildingSite, ConstructionSites, DistrictSite, SiteKind } from "../render/construction.js";
import { siteWork } from "../render/construction.js";
import type { LegendItem } from "../ui/panels.js";
import { labelOf } from "../ui/places.js";
import type { FloorStack } from "./floors.js";
import { localTable, messages } from "../i18n/i18n.js";
import { gitRefusal as gitRefusalText } from "../i18n/core/hotspots.js";
import { constructionLinesL } from "../i18n/core/construction.js";

const m = messages("construction", {
  wordChanged: { en: "Changed", de: "Geändert" },
  wordNew: { en: "New", de: "Neu" },
  wordDeleted: { en: "Deleted", de: "Gelöscht" },
  wordFiles: { en: "New files", de: "Neue Dateien" },
  sign: { en: "{types} of {buildings} under construction", de: "{types} von {buildings} im Bau" },
  newFiles: { en: { one: "{count} new file", other: "{count} new files" }, de: { one: "{count} neue Datei", other: "{count} neue Dateien" } },
  justNow: { en: "just now", de: "gerade eben" },
  minuteAgo: { en: "1 min ago", de: "vor 1 Min." },
  minutesAgo: { en: "{count} min ago", de: "vor {count} Min." },
  hoursAgo: { en: "{count} h ago", de: "vor {count} Std." },
  daysAgo: { en: "{count} days ago", de: "vor {count} Tagen" },
  headModified: { en: "Under construction since the last commit", de: "Im Bau seit dem letzten Commit" },
  headModifiedLoad: { en: "Changed since the model was loaded", de: "Geändert, seit das Modell geladen wurde" },
  headAdded: { en: "New since the last commit, not committed yet", de: "Neu seit dem letzten Commit, noch nicht committet" },
  headAddedLoad: { en: "New since the model was loaded", de: "Neu, seit das Modell geladen wurde" },
  headDeleted: { en: "Deleted since the last commit", de: "Gelöscht seit dem letzten Commit" },
  headDeletedLoad: { en: "Deleted since the model was loaded", de: "Gelöscht, seit das Modell geladen wurde" },
  itsFile: { en: "its file", de: "seine Datei" },
  stillHas: { en: "The analysis shown still has the type; the next analysis takes it away.", de: "Die gezeigte Analyse hat den Typ noch; die nächste Analyse nimmt ihn weg." },
  hasChange: {
    en: "The analysis shown has the change: the new facade is finished, the scaffold stays until the commit.",
    de: "Die gezeigte Analyse hat die Änderung: Die neue Fassade ist fertig, das Baugerüst bleibt bis zum Commit.",
  },
  notYet: { en: "The analysis shown does not have the change yet: the city shows the code as it was.", de: "Die gezeigte Analyse hat die Änderung noch nicht: Die Stadt zeigt den Code, wie er war." },
  workers: { en: "Workers on the scaffold: changed in the last two minutes.", de: "Arbeiter auf dem Baugerüst: in den letzten zwei Minuten geändert." },
  byFileTime: { en: "By file time: {why}.", de: "Nach Dateizeit: {why}." },
  fileNumber: { en: "file {number}", de: "Datei {number}" },
  partNew: { en: "{name} (new)", de: "{name} (neu)" },
  partDeleted: { en: "{name} (deleted)", de: "{name} (gelöscht)" },
  partLines: { en: "{lines} in {name}", de: "{lines} in {name}" },
  partWhole: { en: "{name}, outside a member or as a whole", de: "{name}, außerhalb eines Members oder als Ganzes" },
  ofBuildings: { en: { one: "{types} of {count} building", other: "{types} of {count} buildings" }, de: { one: "{types} von {count} Gebäude", other: "{types} von {count} Gebäuden" } },
  newFilesNotAnalysed: {
    en: { one: "{count} new file, not analysed yet", other: "{count} new files, not analysed yet" },
    de: { one: "{count} neue Datei, noch nicht analysiert", other: "{count} neue Dateien, noch nicht analysiert" },
  },
  districtLoad: { en: "Under construction since the model was loaded: {parts}", de: "Im Bau, seit das Modell geladen wurde: {parts}" },
  districtCommit: { en: "Under construction since the last commit: {parts}", de: "Im Bau seit dem letzten Commit: {parts}" },
  summedUp: {
    en: "Summed up on one sign; the scaffolds show from close by, and the list in Places names them.",
    de: "Auf einem Schild zusammengefasst; die Baugerüste zeigen sich aus der Nähe, und die Liste in Orte nennt sie.",
  },
  newFileRow: { en: "new file, not analysed yet", de: "neue Datei, noch nicht analysiert" },
  inWhere: { en: "in {where}", de: "in {where}" },
  rowNew: { en: "new", de: "neu" },
  rowFileDeleted: { en: "file deleted", de: "Datei gelöscht" },
  rowChanged: { en: "changed", de: "geändert" },
  inFiles: { en: { one: "in {count} file", other: "in {count} files" }, de: { one: "in {count} Datei", other: "in {count} Dateien" } },
  analysed: { en: "analysed", de: "analysiert" },
  typesIn: { en: { one: "{count} type in {files}", other: "{count} types in {files}" }, de: { one: "{count} Typ in {files}", other: "{count} Typen in {files}" } },
  files: { en: { one: "{count} file", other: "{count} files" }, de: { one: "{count} Datei", other: "{count} Dateien" } },
  newFilesPart: {
    en: { one: "{count} new file not analysed yet", other: "{count} new files not analysed yet" },
    de: { one: "{count} neue Datei noch nicht analysiert", other: "{count} neue Dateien noch nicht analysiert" },
  },
  summaryLoad: { en: "Since the model was loaded: {parts}", de: "Seit das Modell geladen wurde: {parts}" },
  summaryCommit: { en: "Since the last commit: {parts}", de: "Seit dem letzten Commit: {parts}" },
  sinceLoadingRefused: { en: "since loading, Git not used here", de: "seit dem Laden, Git wird hier nicht benutzt" },
  sinceLoading: { en: "since loading", de: "seit dem Laden" },
  sinceCommit: { en: "since the last commit", de: "seit dem letzten Commit" },
  legend: { en: "under construction {since} ({count})", de: "im Bau {since} ({count})" },
  wordNewNotCommitted: { en: "new, not committed", de: "neu, nicht committet" },
  wordUnderConstruction: { en: "under construction", de: "im Bau" },
});

/** The kind of site for the kind of change. */
export const SITE_KINDS: Readonly<Record<ConstructionChange, SiteKind>> = { modified: "renovation", added: "new", deleted: "demolition" };

/** What a row of the list is: a building of one of the three kinds, or a new file without a building yet. */
export type ConstructionKind = SiteKind | "file";
export type ConstructionFilter = "all" | ConstructionKind;

/** Words for the kinds, in the filter and in the list. */
export const CONSTRUCTION_WORDS: Readonly<Record<ConstructionKind, string>> = localTable(() => ({ renovation: m("wordChanged"), new: m("wordNew"), demolition: m("wordDeleted"), file: m("wordFiles") }));

/** A line of the list rows show at most; the rest is counted. */
export const CONSTRUCTION_ROWS_MAX = 60;

/** The sites the renderer draws; null when there is nothing (or no city to put it in). */
export function constructionSites(city: CityPackage | null, info: ConstructionInfo | null, indexOf: (id: string) => number | undefined): ConstructionSites | null {
  if (!city || city.stage !== "full" || !info) return null;
  const buildings: BuildingSite[] = [];
  for (const t of info.types) {
    const node = indexOf(t.id);
    if (node === undefined || city.kind[node] !== NodeKind.Building) continue;
    const site: BuildingSite = { node, kind: SITE_KINDS[t.change] ?? "renovation", at: t.at };
    if (t.analysed) site.analysed = true;
    buildings.push(site);
  }
  const districts: DistrictSite[] = [];
  for (const d of info.districts) {
    const node = indexOf(d.id);
    if (node === undefined || city.kind[node] !== NodeKind.District) continue;
    const site: DistrictSite = { node, summary: d.summary === true, newFiles: Math.max(0, d.newFiles | 0) };
    if (site.summary) site.text = m("sign", { types: d.types, buildings: d.buildings });
    if (site.newFiles > 0) site.pitText = m("newFiles", { count: site.newFiles });
    districts.push(site);
  }
  if (buildings.length === 0 && districts.length === 0) return null;
  return { buildings, districts };
}

/** How long ago, in a few words: "just now", "2 min ago", "3 h ago", "2 days ago". */
export function freshness(at: number, now: number): string {
  const s = Math.max(0, (now - at) / 1000);
  if (!Number.isFinite(s) || s < 45) return m("justNow");
  if (s < 90) return m("minuteAgo");
  const min = Math.round(s / 60);
  if (min < 60) return m("minutesAgo", { count: min });
  const h = Math.round(min / 60);
  if (h < 36) return m("hoursAgo", { count: h });
  return m("daysAgo", { count: Math.round(h / 24) });
}

/** The last part of a path. */
export function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

const HEADS: Readonly<Record<ConstructionChange, [string, string]>> = localTable(() => ({
  modified: [m("headModified"), m("headModifiedLoad")],
  added: [m("headAdded"), m("headAddedLoad")],
  deleted: [m("headDeleted"), m("headDeletedLoad")],
}));

/** One card line: the first says what and when, the others explain. */
export interface CardLine {
  text: string;
  detail?: boolean;
}

/**
 * The card of a building under construction: "Under construction since the last commit: lines 33–40 in
 * BatchService.cs, 2 min ago". `files` are the paths of the type (`TypeDetails.files`), null while the details are
 * not there. Null for a type that is not under construction.
 */
export function constructionCardLines(info: ConstructionInfo | null, id: string, files: readonly string[] | null, now: number): CardLine[] | null {
  const t = info?.types.find((x) => x.id === id);
  if (!info || !t) return null;
  const head = HEADS[t.change]?.[info.since === "load" ? 1 : 0] ?? HEADS.modified[0];
  const parts = t.parts.map((p) => partText(p, files));
  const lines: CardLine[] = [{ text: `${head}: ${parts.length > 0 ? parts.join("; ") : m("itsFile")}, ${freshness(t.at, now)}` }];
  const work = siteWork({ kind: SITE_KINDS[t.change] ?? "renovation", at: t.at, ...(t.analysed ? { analysed: true } : {}) }, now);
  if (t.change === "deleted") lines.push({ text: m("stillHas"), detail: true });
  else if (t.analysed) lines.push({ text: m("hasChange"), detail: true });
  else lines.push({ text: m("notYet"), detail: true });
  if (work.working) lines.push({ text: m("workers"), detail: true });
  const refused = constructionRefusedText(info);
  if (refused) lines.push({ text: refused, detail: true });
  return lines;
}

/**
 * Why the sites count from the load by file time although the solution is in a repository: the repository's own
 * configuration keeps Git from being called (`ConstructionInfo.refused`), in the words of `look` (`gitRefusalText`).
 * Null otherwise.
 */
export function constructionRefusedText(info: ConstructionInfo | null): string | null {
  return info?.since === "load" && info.refused ? m("byFileTime", { why: gitRefusalText(info.refused) }) : null;
}

function partText(p: ConstructionPart, files: readonly string[] | null): string {
  const path = files?.[p.file];
  const name = path ? fileName(path) : m("fileNumber", { number: p.file + 1 });
  if (p.change === "added") return m("partNew", { name });
  if (p.change === "deleted") return m("partDeleted", { name });
  // "lines 12–14, 9 lines inserted after line 42 in X.cs", in the words `look` uses (core).
  const lines = constructionLinesL([p]);
  return lines ? m("partLines", { lines, name }) : m("partWhole", { name });
}

/** The line in the card of a district: "Under construction: 12 of 30 buildings · 3 new files, not analysed yet". */
export function districtCardLine(info: ConstructionInfo | null, id: string): CardLine[] | null {
  const d = info?.districts.find((x) => x.id === id);
  if (!info || !d) return null;
  const parts: string[] = [];
  if (d.types > 0) parts.push(m("ofBuildings", { types: d.types, count: d.buildings }));
  if (d.newFiles > 0) parts.push(m("newFilesNotAnalysed", { count: d.newFiles }));
  const lines: CardLine[] = [{ text: m(info.since === "load" ? "districtLoad" : "districtCommit", { parts: parts.join(" · ") }) }];
  if (d.summary) lines.push({ text: m("summedUp"), detail: true });
  return lines;
}

/** One row of the list in Places. */
export interface ConstructionRow {
  kind: ConstructionKind;
  /** Type ID of a building, or null for a new file. */
  id: string | null;
  /** Node to go to: the building, or the district of a new file; null if the city does not have it. */
  index: number | null;
  title: string;
  detail: string;
  at: number;
}

export interface ConstructionCounts {
  all: number;
  renovation: number;
  new: number;
  demolition: number;
  file: number;
}

export function constructionCounts(info: ConstructionInfo | null): ConstructionCounts {
  const c: ConstructionCounts = { all: 0, renovation: 0, new: 0, demolition: 0, file: 0 };
  if (!info) return c;
  for (const t of info.types) c[SITE_KINDS[t.change] ?? "renovation"]++;
  c.file = info.newFiles.length + (info.moreNewFiles ?? 0);
  c.all = info.types.length + (info.more ?? 0) + c.file;
  return c;
}

/**
 * The list of sites, most recent first, as the filter asks; at most `CONSTRUCTION_ROWS_MAX` (`more` counts the
 * rest).
 */
export function constructionRows(city: CityPackage | null, info: ConstructionInfo | null, indexOf: (id: string) => number | undefined, filter: ConstructionFilter, now: number): { rows: ConstructionRow[]; more: number } {
  if (!info) return { rows: [], more: 0 };
  const rows: ConstructionRow[] = [];
  if (filter !== "file") {
    for (const t of info.types) {
      const kind = SITE_KINDS[t.change] ?? "renovation";
      if (filter !== "all" && filter !== kind) continue;
      const index = indexOf(t.id) ?? null;
      const known = city && index !== null && index < city.nodeCount;
      rows.push({ kind, id: t.id, index, title: known ? labelOf(city, index) : simpleName(t.id), detail: rowDetail(t, now), at: t.at });
    }
  }
  if (filter === "all" || filter === "file") {
    for (const f of info.newFiles) {
      const index = f.district !== undefined ? (indexOf(f.district) ?? null) : null;
      const where = city && index !== null ? labelOf(city, index) : "";
      rows.push({ kind: "file", id: null, index, title: fileName(f.path), detail: [m("newFileRow"), ...(where ? [m("inWhere", { where })] : []), freshness(f.at, now)].join(" · "), at: f.at });
    }
  }
  rows.sort((a, b) => b.at - a.at);
  // Types beyond the message are of no known kind: only "all" counts them.
  let more = Math.max(0, rows.length - CONSTRUCTION_ROWS_MAX);
  if (filter === "all") more += (info.more ?? 0) + (info.moreNewFiles ?? 0);
  else if (filter === "file") more += info.moreNewFiles ?? 0;
  return { rows: rows.slice(0, CONSTRUCTION_ROWS_MAX), more };
}

function rowDetail(t: ConstructionType, now: number): string {
  const lines = t.change === "modified" ? constructionLinesL(t.parts) : "";
  const what = t.change === "added" ? m("rowNew") : t.change === "deleted" ? m("rowFileDeleted") : lines || m("rowChanged");
  const head = t.parts.length > 1 ? `${what} ${m("inFiles", { count: t.parts.length })}` : what;
  return [head, ...(t.analysed ? [m("analysed")] : []), freshness(t.at, now)].join(" · ");
}

/** Last part of a type ID ("t:Shop.Core|Shop.Billing.InvoiceService" → "InvoiceService"). */
function simpleName(id: string): string {
  const path = shortNameOfId(id);
  if (path !== null) return path;
  const name = id.includes("|") ? id.slice(id.indexOf("|") + 1) : id;
  return name.split(".").pop() ?? name;
}

/** The head of the list: "Since the last commit: 3 types in 2 files, 1 new file". Null when nothing is under construction. */
export function constructionSummary(info: ConstructionInfo | null): string | null {
  if (!info) return null;
  const types = info.types.length + (info.more ?? 0);
  const files = info.newFiles.length + (info.moreNewFiles ?? 0);
  if (types === 0 && files === 0) return null;
  const parts: string[] = [];
  if (types > 0) parts.push(m("typesIn", { count: types, files: m("files", { count: Math.max(info.files - files, 1) }) }));
  if (files > 0) parts.push(m("newFilesPart", { count: files }));
  return m(info.since === "load" ? "summaryLoad" : "summaryCommit", { parts: parts.join(", ") });
}

/** The entry of the legend: always the same form, whatever the lens. Null when nothing is under construction. */
export function constructionLegend(info: ConstructionInfo | null): LegendItem | null {
  if (!info) return null;
  const n = info.types.length + (info.more ?? 0);
  const files = info.newFiles.length + (info.moreNewFiles ?? 0);
  if (n + files === 0) return null;
  const since = info.since === "load" ? (info.refused ? m("sinceLoadingRefused") : m("sinceLoading")) : m("sinceCommit");
  return { swatch: "scaffold", text: m("legend", { since, count: n + files }) };
}

/** A word for the tip under the pointer: "under construction", "new, not committed", "file deleted"; null if none. */
export function constructionWord(info: ConstructionInfo | null, id: string): string | null {
  const t = info?.types.find((x) => x.id === id);
  if (!t) return null;
  return t.change === "added" ? m("wordNewNotCommitted") : t.change === "deleted" ? m("rowFileDeleted") : m("wordUnderConstruction");
}

/**
 * The floors of an opened building whose lines changed: a slab counts if one of its members lies in a changed
 * range of its file, or if a part of that file has no ranges (the whole part counts). Members without a known place
 * are not marked: nothing says where they are.
 */
export function touchedSlabs(stack: FloorStack | null, parts: readonly ConstructionPart[] | null | undefined): Set<number> {
  const out = new Set<number>();
  if (!stack || !parts || parts.length === 0) return out;
  stack.slabs.forEach((s, k) => {
    for (const m of s.members) {
      if (m.file === null || !(m.start > 0) || m.end < m.start) continue;
      const hit = parts.some((p) => p.file === m.file && (!p.lines || p.lines.length === 0 || p.lines.some(([a, b]) => a <= m.end && b >= m.start)));
      if (hit) {
        out.add(k);
        return;
      }
    }
  });
  return out;
}
