/**
 * The server's refusals in the window's language, without DOM: tested in Node.
 *
 * The server writes its refusals in English (`error.message`) and, names which sentence it is
 * (`error.reason`, one of `ERROR_REASONS`) with the parts that vary (`error.values`). The window says a known sentence
 * in its own words; an unknown reason (a newer server), a value it needs that is missing, or no reason at all (an
 * older server) leaves the server's English text as it is.
 */

import type { ErrorReason, ErrorValues } from "@codecivitas/core";
import { messages, type Params } from "../i18n/i18n.js";

const m = messages("server.error", {
  bookmarkInvalid: { en: "A bookmark needs a name of 1 to {nameMax} characters, a lens and at most {symbolsMax} symbols.", de: "Ein Lesezeichen braucht einen Namen mit 1 bis {nameMax} Zeichen, eine Linse und höchstens {symbolsMax} Symbole." },
  bookmarkLimit: { en: "At most {max} bookmarks per solution.", de: "Höchstens {max} Lesezeichen pro Solution." },
  bookmarkNoSolution: { en: "Open a solution to keep bookmarks.", de: "Öffne eine Solution, um Lesezeichen zu behalten." },
  bookmarkShared: { en: "“{name}” is shared in the repository (.codecivitas/bookmarks.json): it is changed there, not here. Save it under its name to keep a copy of your own.", de: "„{name}“ ist im Repository geteilt (.codecivitas/bookmarks.json): Es wird dort geändert, nicht hier. Speichere es unter seinem Namen, um eine eigene Kopie zu behalten." },
  noteNoTarget: { en: "No note is possible there: the symbol is unknown, generated, or has no source file.", de: "Dort ist kein Vermerk möglich: Das Symbol ist unbekannt, erzeugt oder hat keine Quelldatei." },
  noteNoSpelling: { en: "The analyser of this model names no spelling for code notes. Keep a local note instead.", de: "Die Analyse dieses Modells nennt keine Schreibweise für Vermerke im Code. Halte stattdessen eine lokale Notiz fest." },
  noteReasonEmpty: { en: "Say in one sentence who or what uses it.", de: "Sag in einem Satz, wer oder was es benutzt." },
  noteReasonLong: { en: "At most {max} characters.", de: "Höchstens {max} Zeichen." },
  noteLimit: { en: "At most {max} local notes per solution.", de: "Höchstens {max} lokale Notizen pro Solution." },
  noteNoSolution: { en: "Open a solution to keep notes and orders.", de: "Öffne eine Solution, um Notizen und Aufträge zu behalten." },
  todoNotType: { en: "Only a type can go on the to-do list.", de: "Nur ein Typ kann auf die Merkliste." },
  todoNoModel: { en: "Wait for the model: the to-do list needs it.", de: "Warte auf das Modell: Die Merkliste braucht es." },
  todoUnknown: { en: "There is no to-do {id}.", de: "Es gibt keinen Eintrag {id} auf der Merkliste." },
  todoFull: { en: "The to-do list is full ({max}). Tick off or delete some first.", de: "Die Merkliste ist voll ({max}). Hake zuerst Einträge ab oder lösche welche." },
  todoNoSolution: { en: "Open a solution to keep a to-do list.", de: "Öffne eine Solution, um eine Merkliste zu führen." },
  tourNotRunning: { en: "No tour is running.", de: "Es läuft keine Tour." },
  tourQuestionEmpty: { en: "The question is empty.", de: "Die Frage ist leer." },
  tourEditNone: { en: "No tour is running: open a saved tour to edit it.", de: "Es läuft keine Tour: Öffne eine gespeicherte Tour, um sie zu bearbeiten." },
  tourSaveNone: { en: "No tour is running, so there is nothing to save.", de: "Es läuft keine Tour, also gibt es nichts zu speichern." },
  tourSaveNoFolder: { en: "No solution folder is known: open the solution (.sln/.slnx) to save tours with it.", de: "Kein Solution-Ordner bekannt: Öffne die Solution (.sln/.slnx), um Touren mit ihr zu speichern." },
  tourListNoFolder: { en: "No solution folder is known, so there are no saved tours.", de: "Kein Solution-Ordner bekannt, also gibt es keine gespeicherten Touren." },
  tourNameEmpty: { en: "The name needs letters or digits, e.g. onboarding.", de: "Der Name braucht Buchstaben oder Ziffern, z. B. onboarding." },
  tourNoFile: { en: "This tour has no file yet: give it a name to save it as a new file.", de: "Diese Tour hat noch keine Datei: Gib ihr einen Namen, um sie als neue Datei zu speichern." },
  tourNoStations: { en: "The tour has no stations to save (detours of the agent are not saved).", de: "Die Tour hat keine Stationen zum Speichern (Abstecher des Agenten werden nicht gespeichert)." },
  tourNameTaken: { en: "A saved tour “{name}” exists already; choose another name.", de: "Eine gespeicherte Tour „{name}“ gibt es schon; wähle einen anderen Namen." },
  tourNoStation: { en: "There is no station {station}; the tour has {total}.", de: "Es gibt keine Station {station}; die Tour hat {total}." },
  tourUnknown: { en: "No saved tour “{name}” in .codecivitas/tours.", de: "Keine gespeicherte Tour „{name}“ in .codecivitas/tours." },
  tourUnknownSaved: { en: "No saved tour “{name}” in .codecivitas/tours. Saved: {saved}.", de: "Keine gespeicherte Tour „{name}“ in .codecivitas/tours. Gespeichert: {saved}." },
  tourDiskChanged: {
    en: "{file} changed on disk since it was opened here (for example by git pull). Overwrite it with this version, open it again to take the version on disk (the edits here are lost), or save as a new file.",
    de: "{file} wurde auf der Festplatte geändert, seit die Tour hier geöffnet wurde (zum Beispiel durch git pull). Überschreibe sie mit dieser Fassung, öffne sie neu, um die Fassung auf der Festplatte zu nehmen (die Änderungen hier gehen verloren), oder speichere sie als neue Datei.",
  },
  tourDiskRemoved: {
    en: "{file} was removed on disk since it was opened here. Save it again to write it back, or save as a new file.",
    de: "{file} wurde auf der Festplatte gelöscht, seit die Tour hier geöffnet wurde. Speichere sie erneut, um sie zurückzuschreiben, oder speichere sie als neue Datei.",
  },
  zoningNoRepositoryPlan: {
    en: "There is no zoning of the repository to adopt: .codecivitas/zoning.json beside the solution brings none that can be used, or the city follows it already.",
    de: "Es gibt keinen Bebauungsplan des Repositorys zu übernehmen: .codecivitas/zoning.json neben der Solution bringt keinen brauchbaren, oder die Stadt folgt ihm schon.",
  },
  zoningNothingSetAside: { en: "No zoning of yours is set aside, so there is nothing to bring back.", de: "Kein Bebauungsplan von dir ist beiseitegelegt, also gibt es nichts zurückzuholen." },
  shareNoFolder: {
    en: "Only a solution in a folder of this machine can share into its repository.",
    de: "Nur eine Solution in einem Ordner dieses Rechners kann in ihr Repository teilen.",
  },
  shareNothingBookmarks: { en: "There is no bookmark of yours to share yet: save a view first (key B).", de: "Es gibt noch kein Lesezeichen von dir zum Teilen: Speichere zuerst eine Ansicht (Taste B)." },
  shareNothingZoning: { en: "There is no zoning of yours to share yet: plan the city first.", de: "Es gibt noch keinen Bebauungsplan von dir zum Teilen: Plane zuerst die Stadt." },
  shareUnusable: {
    en: "{file} is there but cannot be used. It is the team's and is not overwritten; fix or remove it first.",
    de: "{file} ist da, kann aber nicht verwendet werden. Sie gehört dem Team und wird nicht überschrieben; korrigiere oder entferne sie zuerst.",
  },
  shareUnreadable: {
    en: "{file} holds {count} bookmark(s) this version of CodeCivitas cannot read; writing it would lose them. Nothing was written.",
    de: "{file} enthält {count} Lesezeichen, die diese Version von CodeCivitas nicht lesen kann; Schreiben würde sie verlieren. Nichts wurde geschrieben.",
  },
  shareNoneFits: {
    en: "None of your bookmarks can go into the repository: they name an absolute path of this machine, or a clone would not read them. Nothing was written.",
    de: "Keines deiner Lesezeichen kann ins Repository: Sie nennen einen absoluten Pfad dieses Rechners, oder ein Klon könnte sie nicht lesen. Nichts wurde geschrieben.",
  },
  shareTooLarge: { en: "The file would be larger than a clone reads; it is not written.", de: "Die Datei wäre größer, als ein Klon liest; sie wird nicht geschrieben." },
  shareNotWritten: { en: "{file} cannot be written. Nothing was written.", de: "{file} kann nicht geschrieben werden. Nichts wurde geschrieben." },
});

type Key = Parameters<typeof m>[0];

/** The window's sentence of each reason, and the values it needs. */
const SENTENCES: Readonly<Record<ErrorReason, { key: Key; needs: readonly string[] }>> = {
  "bookmark-invalid": { key: "bookmarkInvalid", needs: ["nameMax", "symbolsMax"] },
  "bookmark-limit": { key: "bookmarkLimit", needs: ["max"] },
  "bookmark-no-solution": { key: "bookmarkNoSolution", needs: [] },
  "bookmark-shared": { key: "bookmarkShared", needs: ["name"] },
  "note-no-target": { key: "noteNoTarget", needs: [] },
  "note-no-spelling": { key: "noteNoSpelling", needs: [] },
  "note-reason-empty": { key: "noteReasonEmpty", needs: [] },
  "note-reason-long": { key: "noteReasonLong", needs: ["max"] },
  "note-limit": { key: "noteLimit", needs: ["max"] },
  "note-no-solution": { key: "noteNoSolution", needs: [] },
  "todo-not-type": { key: "todoNotType", needs: [] },
  "todo-no-model": { key: "todoNoModel", needs: [] },
  "todo-unknown": { key: "todoUnknown", needs: ["id"] },
  "todo-full": { key: "todoFull", needs: ["max"] },
  "todo-no-solution": { key: "todoNoSolution", needs: [] },
  "tour-not-running": { key: "tourNotRunning", needs: [] },
  "tour-question-empty": { key: "tourQuestionEmpty", needs: [] },
  "tour-edit-none": { key: "tourEditNone", needs: [] },
  "tour-save-none": { key: "tourSaveNone", needs: [] },
  "tour-save-no-folder": { key: "tourSaveNoFolder", needs: [] },
  "tour-list-no-folder": { key: "tourListNoFolder", needs: [] },
  "tour-name-empty": { key: "tourNameEmpty", needs: [] },
  "tour-no-file": { key: "tourNoFile", needs: [] },
  "tour-no-stations": { key: "tourNoStations", needs: [] },
  "tour-name-taken": { key: "tourNameTaken", needs: ["name"] },
  "tour-no-station": { key: "tourNoStation", needs: ["station", "total"] },
  "tour-unknown": { key: "tourUnknown", needs: ["name"] },
  "tour-disk-changed": { key: "tourDiskChanged", needs: ["file"] },
  "tour-disk-removed": { key: "tourDiskRemoved", needs: ["file"] },
  "zoning-no-repository-plan": { key: "zoningNoRepositoryPlan", needs: [] },
  "zoning-nothing-set-aside": { key: "zoningNothingSetAside", needs: [] },
  "share-no-folder": { key: "shareNoFolder", needs: [] },
  "share-nothing": { key: "shareNothingBookmarks", needs: ["what"] },
  "share-unusable": { key: "shareUnusable", needs: ["file"] },
  "share-unreadable": { key: "shareUnreadable", needs: ["file", "count"] },
  "share-none-fits": { key: "shareNoneFits", needs: [] },
  "share-too-large": { key: "shareTooLarge", needs: [] },
  "share-not-written": { key: "shareNotWritten", needs: ["file"] },
};

/** What the window holds of an `error` message of the server. */
export interface ServerError {
  code: string;
  message: string;
  reason?: string | undefined;
  values?: ErrorValues | undefined;
}

/**
 * The sentence of a refusal of the server, in the window's language: by its reason and values when the window knows
 * them, else the server's English `message` unchanged.
 */
export function serverErrorText(error: ServerError): string {
  const sentence = error.reason !== undefined && Object.hasOwn(SENTENCES, error.reason) ? SENTENCES[error.reason as ErrorReason] : undefined;
  if (!sentence) return error.message;
  const values = error.values ?? {};
  const params: Record<string, string | number> = {};
  for (const name of sentence.needs) {
    const v = values[name];
    if (typeof v !== "string" && (typeof v !== "number" || !Number.isFinite(v))) return error.message;
    params[name] = v;
  }
  // The saved tours, when the server names them: the longer sentence.
  if (error.reason === "tour-unknown" && typeof values.saved === "string" && values.saved !== "") return m("tourUnknownSaved", { ...params, saved: values.saved } as Params);
  // Nothing to share: the sentence of the bookmarks or of the zoning.
  if (error.reason === "share-nothing") return values.what === "zoning" ? m("shareNothingZoning") : values.what === "bookmarks" ? m("shareNothingBookmarks") : error.message;
  return m(sentence.key, params as Params);
}
