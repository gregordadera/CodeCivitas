/**
 * What the panel Structure shows of the lens, without DOM: the dot of a type in the colour the
 * lens gives its building, with the word of the legend for that colour (colour is never alone), whether the
 * lens dims or hides it, and the counts at folders where the lens counts something clear ("3 changed").
 */

import { NodeKind, type CityPackage, type MemberKind } from "@codecivitas/core";
import { NodeState } from "../render/types.js";
import { locale, messages } from "../i18n/i18n.js";
import { MEMBER_KIND_WORDS_DE, memberKindWord } from "../i18n/core/proposal.js";
import { formatNumber } from "./number.js";
import type { LegendItem } from "./panels.js";
import type { RowDot } from "./structure-panel.js";

const m = messages("structure.paint", {
  ofLens: { en: "colour of the lens {lens}", de: "Farbe der Linse {lens}" },
  ofProject: { en: "colour of its project {name}", de: "Farbe seines Projekts {name}" },
  dimmed: { en: "dimmed by the lens", de: "von der Linse abgeblendet" },
  hidden: { en: "hidden by the lens", de: "von der Linse ausgeblendet" },
  changed: { en: "{count} changed", de: "{count} geändert" },
  flyThere: { en: "Fly there", de: "Hinfliegen" },
  bookmark: { en: "Bookmark…", de: "Lesezeichen …" },
  menu: { en: "Actions for {name}", de: "Aktionen für {name}" },
  onCard: { en: "The actions for {name} are on the card.", de: "Die Aktionen für {name} stehen auf der Karte." },
  view: { en: "By namespace", de: "Nach Namespace" },
  viewTitle: {
    en: "As the city orders it: solution, projects, namespaces, types",
    de: "Wie die Stadt es ordnet: Solution, Projekte, Namespaces, Typen",
  },
  folderView: { en: "By folder", de: "Nach Ordnern" },
  folderViewTitle: {
    en: "As the solution explorer shows it: solution, projects, folders, files, types",
    de: "Wie der Projektmappen-Explorer: Solution, Projekte, Ordner, Dateien, Typen",
  },
  groupNoFile: { en: "(no source file)", de: "(keine Quelldatei)" },
  groupOutside: { en: "(outside the project folder)", de: "(außerhalb des Projektordners)" },
  groupLoose: { en: "(other source files)", de: "(weitere Quelldateien)" },
  filesLoading: { en: "Loading the folders and files of the solution…", de: "Ordner und Dateien der Solution werden geladen …" },
  filesNoModel: { en: "The folders and files follow once an analysis is loaded.", de: "Ordner und Dateien folgen, sobald eine Analyse geladen ist." },
  filesFailed: { en: "The folders and files could not be loaded: {message}", de: "Ordner und Dateien konnten nicht geladen werden: {message}" },
  filesOld: {
    en: "Still no answer with the folders and files. An older server does not send them; the view by namespace shows the same types.",
    de: "Noch keine Antwort mit Ordnern und Dateien. Ein älterer Server sendet sie nicht; die Ansicht nach Namespace zeigt dieselben Typen.",
  },
  filesNone: {
    en: "This server does not send the folders and files; the view by namespace shows the same types.",
    de: "Dieser Server sendet keine Ordner und Dateien; die Ansicht nach Namespace zeigt dieselben Typen.",
  },
  filesLate: {
    en: "The server has not sent the folders and files yet, although it said it would. The view by namespace shows the same types.",
    de: "Der Server hat Ordner und Dateien noch nicht gesendet, obwohl er sie angekündigt hat. Die Ansicht nach Namespace zeigt dieselben Typen.",
  },
  membersNone: { en: "members: none loaded yet (open a type)", de: "Member: noch keine geladen (Typ aufklappen)" },
  membersSome: {
    en: { one: "members only of the {count} type loaded", other: "members only of the {count} types loaded" },
    de: { one: "Member nur des {count} geladenen Typs", other: "Member nur der {count} geladenen Typen" },
  },
  showCode: { en: "Show in the code", de: "Im Code zeigen" },
  memberRelations: { en: "Relations of this member", de: "Beziehungen dieses Members" },
  memberMenu: { en: "Actions for the member {name}", de: "Aktionen für den Member {name}" },
  noFileType: { en: "No type is declared in {name}.", de: "In {name} ist kein Typ deklariert." },
});

/** The orders of the tree the window offers: by namespace, as the city orders it, and by folders and files. */
export const namespaceView = () => ({ id: "namespace", label: m("view"), title: m("viewTitle") });
export const folderView = () => ({ id: "folder", label: m("folderView"), title: m("folderViewTitle") });

/** The name of a group of the view by folders, in the language of the window. */
export function folderGroupLabel(group: "noFile" | "outside" | "loose"): string {
  return group === "noFile" ? m("groupNoFile") : group === "outside" ? m("groupOutside") : m("groupLoose");
}

/**
 * Why the view by folders shows no tree: loading, no model, refused (the server's words), an older server, a server
 * that says it does not send them (`none`), or one that said it would and has not (`late`).
 */
export function filesMessage(state: { kind: "loading" } | { kind: "error"; code: string; message: string } | { kind: "old" } | { kind: "none" } | { kind: "late" }): string {
  if (state.kind === "loading") return m("filesLoading");
  if (state.kind === "old") return m("filesOld");
  if (state.kind === "none") return m("filesNone");
  if (state.kind === "late") return m("filesLate");
  if (state.code === "no-model") return m("filesNoModel");
  return m("filesFailed", { message: state.message });
}

/** Under the filter: members are searched only in the types whose members are loaded. */
export function membersFilterNote(loadedTypes: number): string {
  return loadedTypes === 0 ? m("membersNone") : m("membersSome", { count: loadedTypes });
}

/** A member's kind for the question to the agent: "method" / "die Methode" (German in the accusative). */
export function memberAskKind(kind: MemberKind): string {
  if (locale() !== "de") return memberKindWord(kind);
  const w = MEMBER_KIND_WORDS_DE[kind];
  if (!w) return kind;
  return `${w.gender === "m" ? "den" : w.gender === "f" ? "die" : "das"} ${w.word}`;
}

/** Words of the context menu of a member, and of a file without a type. */
export const memberMenuWords = () => ({ showCode: m("showCode"), relations: m("memberRelations") });
export const memberMenuLabel = (name: string) => m("memberMenu", { name });
export const noFileTypeText = (name: string) => m("noFileType", { name });

/** What the lens paints, as `ViewApp.lensPaint` gives it. */
export interface PaintInput {
  colors: Uint16Array | null;
  palette: readonly string[] | null;
  states: Uint8Array | null;
}

/** The legend's word per colour ("#rrggbb", any case), from the items of the legend line on screen. */
export function legendWords(items: readonly LegendItem[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const item of items) {
    if (!item.color || item.swatch === "none" || item.swatch === "line" || item.swatch === "dashed") continue;
    const key = item.color.toLowerCase();
    if (!out.has(key)) out.set(key, item.text);
  }
  return out;
}

/** The project (city) a node lies in, or null. */
function cityOf(city: CityPackage, i: number): number | null {
  for (let p = i; p >= 0; p = city.parent[p]!) if (city.kind[p] === NodeKind.City) return p;
  return null;
}

/**
 * The dot of node `i`: buildings only. The colour of the lens, else the base colour of the package (the colour of
 * its project). The word is what the lens says of the building under the pointer (`lensWord`, "cyclomatic 24 · high"),
 * else the legend's for exactly that colour, else the lens's name, or in the overview the project. A building the lens
 * dims or hides gets a faint dot and says so.
 */
export function buildingDot(city: CityPackage, i: number, paint: PaintInput, lensWord: string | null, words: ReadonlyMap<string, string>, lensName: string | null): RowDot | null {
  if (i < 0 || i >= city.nodeCount || city.kind[i] !== NodeKind.Building) return null;
  const lensColor = paint.colors && paint.palette && i < paint.colors.length ? paint.palette[paint.colors[i]!] : undefined;
  const color = lensColor ?? city.palette[city.color[i]!] ?? "#888888";
  const state = paint.states && i < paint.states.length ? paint.states[i]! : 0;
  const hidden = (state & NodeState.Hidden) !== 0;
  const faint = hidden || (state & NodeState.Dimmed) !== 0;
  let word = lensWord ?? words.get(color.toLowerCase()) ?? null;
  if (faint) word = [lensWord, hidden ? m("hidden") : m("dimmed")].filter((t) => t).join(", ");
  if (word === null) {
    const project = cityOf(city, i);
    word = lensColor === undefined || lensName === null ? m("ofProject", { name: project === null ? "" : (city.strings[city.labelRef[project]!] ?? "") }) : m("ofLens", { lens: lensName });
  }
  return { color, faint, word };
}

/** Whether the lens dims or hides any building: only then "only what the lens shows" leaves something out. */
export function lensLeavesOut(city: CityPackage, states: Uint8Array | null): boolean {
  if (!states) return false;
  const n = Math.min(states.length, city.nodeCount);
  for (let i = 0; i < n; i++) if (city.kind[i] === NodeKind.Building && (states[i]! & (NodeState.Dimmed | NodeState.Hidden)) !== 0) return true;
  return false;
}

/** Whether the lens shows building `i` (neither dims nor hides it). */
export function lensShows(states: Uint8Array | null, i: number): boolean {
  if (!states || i < 0 || i >= states.length) return true;
  return (states[i]! & (NodeState.Dimmed | NodeState.Hidden)) === 0;
}

/** Words of the context menu of the tree; its other entries are the actions of the selection card. */
export const structureMenuWords = () => ({ flyThere: m("flyThere"), bookmark: m("bookmark") });
export const structureMenuLabel = (name: string) => m("menu", { name });
export const structureOnCard = (name: string) => m("onCard", { name });

/** "3 changed" at a folder. */
export function changedWord(count: number): string {
  return m("changed", { count: formatNumber(count) });
}
