/**
 * Words and decisions of the tour editor in the panel Tours, without DOM: tested in Node. The window draws them
 * with `textContent` only (`tour-editor.ts`).
 *
 * - **What may be done to a station.** Up, down, delete (never the last one), and which station is open in the editor:
 *   the current one of the tour.
 * - **Where a save goes.** To the tour's own file, or as a new file under a name the user gives (a suggestion from the
 *   title, not taken by another tour yet).
 * - **The check of a saved tour**, as `codecivitas tours check` prints it: corrections while reading, the symbols of
 *   outdated stations, files that cannot play.
 */

import {
  draftAuthorFor,
  isTourLang,
  reviewerName,
  TOUR_LIMITS,
  tourFileName,
  type TourEdit,
  type TourFileBroken,
  type TourFileInfo,
  type TourInfo,
  type TourLevel,
  type TourStationInfo,
  type TourText,
  stationTitleIn,
} from "@codecivitas/core";
import { messages } from "../i18n/i18n.js";
import { moreTextDe, NOM_F, NOM_M } from "../i18n/core/more-de.js";
import { LEVEL_NAMES, listNumbers } from "./tour-text.js";

const m = messages("tour.editor", {
  edit: { en: "Edit", de: "Bearbeiten" },
  editTour: { en: "Edit this tour", de: "Diese Tour bearbeiten" },
  editTourHint: { en: "Change texts, order and scenes, check the wording and save it with the solution", de: "Texte, Reihenfolge und Szenen ändern, den Wortlaut prüfen und mit der Solution speichern" },
  editFile: { en: "Edit “{title}”", de: "„{title}“ bearbeiten" },
  doneEditing: { en: "Done editing", de: "Bearbeiten beenden" },
  editing: { en: "Edit tour", de: "Tour bearbeiten" },
  title: { en: "Title", de: "Titel" },
  level: { en: "Level", de: "Stufe" },
  stations: { en: "Stations", de: "Stationen" },
  up: { en: "Up", de: "Nach oben" },
  down: { en: "Down", de: "Nach unten" },
  remove: { en: "Delete station {station}", de: "Station {station} löschen" },
  moveUp: { en: "Move station {station} up", de: "Station {station} nach oben schieben" },
  moveDown: { en: "Move station {station} down", de: "Station {station} nach unten schieben" },
  showStation: { en: "Show station {station} (without playing it)", de: "Station {station} zeigen (ohne sie abzuspielen)" },
  stationTitle: { en: "Name of the station (empty: named by what it shows)", de: "Name der Station (leer: benannt nach dem, was sie zeigt)" },
  stationText: { en: "Text of station {station}", de: "Text von Station {station}" },
  textHint: { en: "Plain text: `name` for code, **words** for emphasis, an empty line between paragraphs.", de: "Reiner Text: `Name` für Code, **Wörter** für Betonung, eine Leerzeile zwischen Absätzen." },
  apply: { en: "Apply text", de: "Text übernehmen" },
  applyHint: { en: "Takes the name and text of this station", de: "Übernimmt Name und Text dieser Station" },
  useView: { en: "Use this view", de: "Diese Ansicht nehmen" },
  useViewHint: { en: "The station shows what the city shows now: selection, lens, focus, open code, marks", de: "Die Station zeigt, was die Stadt jetzt zeigt: Auswahl, Linse, Fokus, offener Code, Markierungen" },
  addStation: { en: "Add a station from this view", de: "Station aus dieser Ansicht hinzufügen" },
  addHint: { en: "A new station after station {station}, with what the city shows now", de: "Eine neue Station nach Station {station}, mit dem, was die Stadt jetzt zeigt" },
  newText: { en: "Text of the new station", de: "Text der neuen Station" },
  add: { en: "Add", de: "Hinzufügen" },
  cancel: { en: "Cancel", de: "Abbrechen" },
  detour: { en: "detour of the agent, not saved", de: "Umweg des Agenten, wird nicht gespeichert" },
  outdated: { en: "outdated", de: "veraltet" },
  current: { en: "shown now", de: "jetzt gezeigt" },
  unsaved: { en: "Changes not saved yet.", de: "Änderungen noch nicht gespeichert." },
  unsavedFirst: {
    en: "The tour you are editing has unsaved changes. Save it first, or click again to open the other tour anyway.",
    de: "Die Tour, die du bearbeitest, hat ungespeicherte Änderungen. Speichere sie zuerst, oder klicke noch einmal, um die andere Tour trotzdem zu öffnen.",
  },
  saved: { en: "Your changes are saved.", de: "Deine Änderungen sind gespeichert." },
  save: { en: "Save", de: "Speichern" },
  saveTo: { en: "Save to {file}", de: "In {file} speichern" },
  saveToHint: { en: "Replaces .codecivitas/tours/{file}.tour.json, the file of this tour", de: "Ersetzt .codecivitas/tours/{file}.tour.json, die Datei dieser Tour" },
  saveNew: { en: "Save as a new file", de: "Als neue Datei speichern" },
  fileName: { en: "File name", de: "Dateiname" },
  fileNameHint: { en: "Letters, digits and hyphens; saved as .codecivitas/tours/<name>.tour.json", de: "Buchstaben, Ziffern und Bindestriche; gespeichert als .codecivitas/tours/<Name>.tour.json" },
  reviewed: { en: "I checked the wording (reviewed by a person)", de: "Ich habe den Wortlaut geprüft (von einem Menschen geprüft)" },
  reviewedHint: {
    en: "Marks the tour as reviewed, with your name as reviewer; the author of the draft stays named. Only you can do this here, never the agent.",
    de: "Markiert die Tour als geprüft, mit deinem Namen als Prüfer; der Autor des Entwurfs bleibt genannt. Nur du kannst das hier, nie der Agent.",
  },
  yourName: { en: "Your name (kept in this browser)", de: "Dein Name (in diesem Browser gemerkt)" },
  yourNamePlaceholder: { en: "e.g. Jane Doe; empty: “user”", de: "z. B. Erika Muster; leer: „user“" },
  savedAs: { en: "Saved as {file}.", de: "Gespeichert als {file}." },
  savedReviewed: { en: "Saved as {file}, reviewed by a person.", de: "Gespeichert als {file}, von einem Menschen geprüft." },
  notSaved: {
    en: "Not saved. Edit and save it here, or ask {agent} to save it.",
    de: "Nicht gespeichert. Bearbeite und speichere sie hier, oder bitte {agent}, sie zu speichern.",
  },
  notSavedYours: { en: "Not saved. Edit and save it here, or ask your agent to save it.", de: "Nicht gespeichert. Bearbeite und speichere sie hier, oder bitte deinen Agenten, sie zu speichern." },
  missing: { en: "Gone from the model: {names}", de: "Nicht mehr im Modell: {names}" },
  // Types and members gone from the model (der Typ); translations of stations (die Station).
  namesMore: { en: "{names} and {count} more", de: moreTextDe("{names} und {count} {weitere}", NOM_M) },
  namesMoreF: { en: "{names} and {count} more", de: moreTextDe("{names} und {count} {weitere}", NOM_F) },
  broken: { en: "{name}: cannot play. {problem}", de: "{name}: kann nicht abgespielt werden. {problem}" },
  brokenSection: { en: "Files that cannot play", de: "Dateien, die nicht abspielbar sind" },
  checkHint: {
    en: "codecivitas tours check prints the same check for a pull request.",
    de: "codecivitas tours check gibt dieselbe Prüfung für einen Pull Request aus.",
  },
  // Translations of a station.
  translations: { en: "Translations", de: "Übersetzungen" },
  translationsHint: {
    en: "The same text in other languages or levels. When the station's text changes, the translations are marked to check.",
    de: "Derselbe Text in anderen Sprachen oder Stufen. Ändert sich der Text der Station, werden die Übersetzungen zum Prüfen markiert.",
  },
  translationText: { en: "Text in {name}", de: "Text in {name}" },
  stale: { en: "May be outdated: the station's text changed after this one was written.", de: "Vielleicht veraltet: Der Text der Station hat sich geändert, nachdem dieser geschrieben wurde." },
  stillFits: { en: "Still fits", de: "Passt noch" },
  stillFitsHint: { en: "Keeps this translation as it is and removes the mark (with “Apply text and translations”)", de: "Behält diese Übersetzung und entfernt die Markierung (mit „Text und Übersetzungen übernehmen“)" },
  removeTranslation: { en: "Remove the translation {name}", de: "Übersetzung {name} entfernen" },
  addTranslation: { en: "Add a translation", de: "Übersetzung hinzufügen" },
  addTranslationHint: { en: "A text of this station in another language or level", de: "Ein Text dieser Station in einer anderen Sprache oder Stufe" },
  langField: { en: "Language (e.g. de, en-GB)", de: "Sprache (z. B. de, en-GB)" },
  /** An example of another language than the window's. */
  langPlaceholder: { en: "de", de: "en" },
  levelField: { en: "Level of the translation", de: "Stufe der Übersetzung" },
  levelOfTour: { en: "Level of the tour", de: "Stufe der Tour" },
  badLang: { en: "“{lang}” is no language tag: write for example de or en-GB.", de: "„{lang}“ ist kein Sprachkürzel: Schreibe zum Beispiel de oder en-GB." },
  ownLang: { en: "{name} is the language and level of the tour: that is the station's own text above.", de: "{name} ist die Sprache und Stufe der Tour: Das ist der Text der Station oben." },
  twice: { en: "There is a translation {name} already.", de: "Es gibt schon eine Übersetzung {name}." },
  emptyTranslation: { en: "The translation {name} has no text: write one or remove it.", de: "Die Übersetzung {name} hat keinen Text: Schreibe einen oder entferne sie." },
  tooMany: { en: "A station has at most {max} translations.", de: "Eine Station hat höchstens {max} Übersetzungen." },
  staleNote: { en: "translation to check", de: "Übersetzung prüfen" },
  // The own file changed on disk since it was opened.
  fileChanged: {
    en: "{file} changed on disk since the tour was opened here (for example by git pull). Saving to it would replace that version.",
    de: "{file} wurde auf der Platte geändert, seit die Tour hier geöffnet wurde (zum Beispiel durch git pull). Speichern würde diese Fassung ersetzen.",
  },
  fileRemoved: { en: "{file} was removed on disk since the tour was opened here.", de: "{file} wurde auf der Platte gelöscht, seit die Tour hier geöffnet wurde." },
  overwrite: { en: "Overwrite with this version", de: "Mit dieser Fassung überschreiben" },
  overwriteHint: { en: "Replaces the version on disk with the tour as it is here", de: "Ersetzt die Fassung auf der Platte durch die Tour, wie sie hier ist" },
  writeBack: { en: "Save it again", de: "Wieder speichern" },
  writeBackHint: { en: "Writes the file again with the tour as it is here", de: "Schreibt die Datei wieder, mit der Tour, wie sie hier ist" },
  reload: { en: "Open the version on disk", de: "Fassung von der Platte öffnen" },
  reloadHint: { en: "Reads the file again; changes made here are lost", de: "Liest die Datei neu; Änderungen hier gehen verloren" },
  reloadConfirm: {
    en: "Your changes here would be lost. Click again to open the version on disk.",
    de: "Deine Änderungen hier gehen verloren. Klicke noch einmal, um die Fassung von der Platte zu öffnen.",
  },
  conflictBelow: { en: "{file} changed on disk: choose at the top of the editor what to keep.", de: "{file} wurde auf der Platte geändert: Oben im Editor wählst du, was bleibt." },
  applyTranslations: { en: "Apply text and translations", de: "Text und Übersetzungen übernehmen" },
  applyTranslationsHint: { en: "Takes the name, text and translations of this station", de: "Übernimmt Name, Text und Übersetzungen dieser Station" },
  staleBlocks: {
    en: {
      one: "It can be saved as reviewed once every translation is checked: {list} may be outdated. Edit it, or click “Still fits”, and apply it.",
      other: "It can be saved as reviewed once every translation is checked: {list} may be outdated. Edit them, or click “Still fits”, and apply them.",
    },
    de: {
      one: "Als geprüft speicherbar, sobald jede Übersetzung geprüft ist: {list} ist vielleicht veraltet. Bearbeite sie oder klicke „Passt noch“ und übernimm sie.",
      other: "Als geprüft speicherbar, sobald jede Übersetzung geprüft ist: {list} sind vielleicht veraltet. Bearbeite sie oder klicke „Passt noch“ und übernimm sie.",
    },
  },
  staleItem: { en: "station {station} ({name})", de: "Station {station} ({name})" },
  // The draft author a review keeps.
  draftKept: {
    en: "Saved as reviewed, the tour names you as its reviewer and “{drafter}” as the author of the draft.",
    de: "Als geprüft gespeichert, nennt die Tour dich als Prüfer und „{drafter}“ als Autor des Entwurfs.",
  },
  reviewerReplaced: {
    en: "Saved as reviewed, the tour names you as its reviewer instead of “{author}”.",
    de: "Als geprüft gespeichert, nennt die Tour dich als Prüfer statt „{author}“.",
  },
});

/** The editor's words, for the window. */
export const editorWords = m;

/** One station in the editor's list. */
export interface EditorStation {
  index: number;
  /** "2. Billing" */
  label: string;
  /** What is special: shown now, a detour (not saved), outdated. */
  notes: string[];
  current: boolean;
  canUp: boolean;
  canDown: boolean;
  canDelete: boolean;
}

/** The stations of the tour as the editor lists them (only those planned; the agent may plan more). */
export function editorStations(tour: Pick<TourInfo, "stations" | "index"> & Partial<Pick<TourInfo, "lang">>): EditorStation[] {
  const n = tour.stations.length;
  const titles = tour.stations.map((s) => ownTitle(s, tour.lang));
  const number = listNumbers(titles);
  return tour.stations.map((s: TourStationInfo, i) => ({
    index: i,
    label: `${number(i)}${titles[i]}`,
    notes: [i === tour.index ? m("current") : null, s.branch ? m("detour") : null, s.missing?.length ? m("outdated") : null, s.texts?.some((t) => t.stale) ? m("staleNote") : null].filter((x): x is string => x !== null),
    current: i === tour.index,
    canUp: i > 0,
    canDown: i < n - 1,
    canDelete: n > 1,
  }));
}

/** A station can still be added (at most `TOUR_LIMITS.stations`). */
export const canAddStation = (tour: Pick<TourInfo, "stations">): boolean => tour.stations.length < TOUR_LIMITS.stations;

/**
 * The name a new file gets unless the user types another: from the title, not taken by a saved tour (a number added
 * when it is: "onboarding-2"). Empty when the title has no letters or digits.
 */
export function suggestedFileName(title: string, files: readonly Pick<TourFileInfo, "name">[]): string {
  const base = tourFileName(title);
  if (base === "") return "";
  const taken = new Set(files.map((f) => f.name.toLowerCase()));
  if (!taken.has(base)) return base;
  for (let k = 2; k < 100; k++) {
    const name = `${base.slice(0, TOUR_LIMITS.name - 3)}-${k}`;
    if (!taken.has(name)) return name;
  }
  return base;
}

/** The file name a typed name becomes (`tourFileName`), and whether a saved tour other than `own` has it already. */
export function fileNameState(typed: string, files: readonly Pick<TourFileInfo, "name">[], own?: string): { name: string; taken: boolean } {
  const name = tourFileName(typed);
  const taken = name !== "" && files.some((f) => f.name.toLowerCase() === name && f.name.toLowerCase() !== own?.toLowerCase());
  return { name, taken };
}

/** Whether the "reviewed" box starts ticked: a tour that is reviewed already stays so unless the user unticks it. */
export const reviewedByDefault = (tour: Pick<TourInfo, "origin">): boolean => tour.origin === "reviewed";

/** The line after a save, from `tour.saved`. */
export function savedLine(file: string, origin: TourInfo["origin"]): string {
  return origin === "reviewed" ? m("savedReviewed", { file }) : m("savedAs", { file });
}

/** What the check of a saved tour adds under its row: the names gone from the model and what reading changed. */
export function fileCheckLines(file: Pick<TourFileInfo, "missing" | "notes">): string[] {
  const out: string[] = [];
  const gone = file.missing ?? [];
  if (gone.length > 0) {
    const list = gone.slice(0, 3).map((r) => r.replace(/^[a-z]:[^|]*\|/, "")).join(", ");
    out.push(m("missing", { names: gone.length > 3 ? m("namesMore", { names: list, count: gone.length - 3 }) : list }));
  }
  for (const n of (file.notes ?? []).slice(0, 3)) out.push(n);
  return out;
}

/** A file that cannot play, as one line. */
export function brokenLine(b: TourFileBroken): string {
  return m("broken", { name: b.name, problem: b.problem });
}

/** The line about saving a tour that has no file: the window can save it now, or the agent. */
export function notSavedLine(agent: string | null): string {
  return agent ? m("notSaved", { agent }) : m("notSavedYours");
}

// ---------------------------------------------------------------------------------------------------------------
// Translations of a station

/** A translation as the editor holds it while the user types: `stale` while the mark is on. */
export interface DraftText {
  lang: string;
  level?: TourLevel;
  text: string;
  stale?: boolean;
}

/** What the editor holds for the station it shows, typed and not applied yet. */
export interface StationDraft {
  title: string;
  text: string;
  texts: DraftText[];
}

/** A station's title in the tour's own language: what the editor shows and edits (a title made in words follows it). */
function ownTitle(station: Pick<TourStationInfo, "title" | "titles">, lang: string | undefined): string {
  return lang ? stationTitleIn(station, lang) : station.title;
}

/** The draft of a station as the server has it now; `lang`: the tour's language. */
export function stationDraft(station: Pick<TourStationInfo, "title" | "titles" | "text" | "texts">, lang?: string): StationDraft {
  return { title: ownTitle(station, lang), text: station.text, texts: (station.texts ?? []).map((t) => ({ lang: t.lang, ...(t.level ? { level: t.level } : {}), text: t.text, ...(t.stale ? { stale: true } : {}) })) };
}

/** "en", "en · Beginner" (a level other than the tour's), "de-AT". */
export function translationName(t: Pick<TourText, "lang" | "level">, tour: Pick<TourInfo, "level">): string {
  return t.level && t.level !== tour.level ? `${t.lang} · ${LEVEL_NAMES[t.level]}` : t.lang;
}

const keyOf = (t: Pick<TourText, "lang" | "level">, tour: Pick<TourInfo, "level">) => `${t.lang.trim().toLowerCase()}|${t.level ?? tour.level}`;

/**
 * Whether a translation of this language and level can be added: null, or what speaks against it (no language tag,
 * the tour's own language and level, there already, too many).
 */
export function newTranslationProblem(lang: string, level: TourLevel | undefined, existing: readonly Pick<TourText, "lang" | "level">[], tour: Pick<TourInfo, "lang" | "level">): string | null {
  const l = lang.trim();
  const name = translationName({ lang: l, ...(level ? { level } : {}) }, tour);
  if (!isTourLang(l)) return m("badLang", { lang: l });
  if (existing.length >= TOUR_LIMITS.texts) return m("tooMany", { max: TOUR_LIMITS.texts });
  if (keyOf({ lang: l, ...(level ? { level } : {}) }, tour) === keyOf({ lang: tour.lang }, tour)) return m("ownLang", { name });
  if (existing.some((t) => keyOf(t, tour) === keyOf({ lang: l, ...(level ? { level } : {}) }, tour))) return m("twice", { name });
  return null;
}

/**
 * The edit "Apply text" sends for the station shown: only what differs from the server's station (name, text, the
 * translations as a whole list). `edit` null: nothing changed. `problem`: a translation cannot be sent as it is.
 */
export function stationEditOf(index: number, station: Pick<TourStationInfo, "title" | "titles" | "text" | "texts">, draft: StationDraft, tour: Pick<TourInfo, "lang" | "level">): { edit: TourEdit | null; problem?: string } {
  const edit: Extract<TourEdit, { op: "station" }> = { op: "station", index };
  if (draft.text !== station.text) edit.text = draft.text;
  if (draft.title !== ownTitle(station, tour.lang)) edit.title = draft.title;
  const texts: TourText[] = [];
  const seen = new Set<string>();
  for (const t of draft.texts) {
    const name = translationName(t, tour);
    if (t.text.trim() === "") return { edit: null, problem: m("emptyTranslation", { name }) };
    const key = keyOf(t, tour);
    if (seen.has(key)) return { edit: null, problem: m("twice", { name }) };
    seen.add(key);
    texts.push({ lang: t.lang.trim(), ...(t.level ? { level: t.level } : {}), text: t.text, ...(t.stale ? { stale: true as const } : {}) });
  }
  const before = stationDraft(station).texts;
  const same = before.length === texts.length && before.every((b, i) => b.lang === texts[i]!.lang && b.level === texts[i]!.level && b.text === texts[i]!.text && (b.stale === true) === (texts[i]!.stale === true));
  if (!same) edit.texts = texts;
  return { edit: edit.text !== undefined || edit.title !== undefined || edit.texts !== undefined ? edit : null };
}

/** The warning above the save buttons when the tour's own file changed on disk; null when it did not. */
export function fileChangedLine(tour: Pick<TourInfo, "file" | "fileChanged">): string | null {
  if (!tour.file || !tour.fileChanged) return null;
  const file = `${tour.file}.tour.json`;
  return tour.fileChanged === "removed" ? m("fileRemoved", { file }) : m("fileChanged", { file });
}

/**
 * Is a `bad-tour` refusal the one of a file changed on disk, which the box of the editor shows already
 * (`fileChangedLine`)? Then the window shows only the box, not the English server text as a toast beside it. It is when
 * the last save of this window went to the tour's own file without `overwrite`, and the tour
 * now carries `fileChanged` (the server says so before it refuses). Every other refusal is still said, a name taken
 * or no stations included: the text must also name a change on disk.
 */
export function diskConflictInBox(tour: Pick<TourInfo, "file" | "fileChanged"> | null | undefined, lastSave: { name?: string; overwrite?: boolean } | null, message: string): boolean {
  if (!tour || !lastSave || lastSave.name || lastSave.overwrite) return false;
  if (fileChangedLine(tour) === null) return false;
  return /\b(changed|removed) on disk\b/.test(message);
}

// ---------------------------------------------------------------------------------------------------------------
// Check III

/** The translations still marked `stale` in the tour as the server has it: station number and name. */
export function staleTranslations(tour: Pick<TourInfo, "stations" | "level">): { station: number; name: string }[] {
  const out: { station: number; name: string }[] = [];
  tour.stations.forEach((s, i) => {
    for (const t of s.texts ?? []) if (t.stale) out.push({ station: i + 1, name: translationName(t, tour) });
  });
  return out;
}

/**
 * Why the tour cannot be saved as reviewed now; null when it can. A translation marked "may be outdated" was not
 * checked since its station's text changed, so ticking "I checked the wording" would claim what is not so: the person
 * edits it or confirms it ("Still fits") and applies it first. Saving without the tick stays possible.
 */
export function reviewedBlocked(tour: Pick<TourInfo, "stations" | "level">): string | null {
  const stale = staleTranslations(tour);
  if (stale.length === 0) return null;
  const shown = stale.slice(0, 3).map((s) => m("staleItem", s));
  const list = stale.length > 3 ? m("namesMoreF", { names: shown.join(", "), count: stale.length - 3 }) : shown.join(", ");
  return m("staleBlocks", { count: stale.length, list });
}

/**
 * The line under "Your name": what a review writes about who stands behind the words. The author
 * of the draft (an agent, another person) stays in `draftedBy` as the server keeps it (`draftAuthorFor` of core), the
 * reviewer becomes `author`. A tour reviewed before by someone else, whose drafter is not known, names the new reviewer
 * instead of the old one. Null when nobody else is named, or it is the same name.
 */
export function reviewAuthorLine(tour: Pick<TourInfo, "origin" | "author" | "draftedBy">, reviewer: string): string | null {
  const now = reviewerName(reviewer);
  const drafter = draftAuthorFor(tour, now);
  if (drafter) return m("draftKept", { drafter });
  const before = tour.author?.trim() ?? "";
  if (tour.origin === "reviewed" && before !== "" && before.toLowerCase() !== now.toLowerCase()) return m("reviewerReplaced", { author: before });
  return null;
}

/** The words of the button that applies the station shown: its text, and its translations when it has some. */
export function applyWords(draft: Pick<StationDraft, "texts">): { label: string; title: string } {
  return draft.texts.length > 0 ? { label: m("applyTranslations"), title: m("applyTranslationsHint") } : { label: m("apply"), title: m("applyHint") };
}
