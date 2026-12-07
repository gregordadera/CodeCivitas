/**
 * "New tour" at the top of the panel Tours, without DOM: tested in Node. The window draws it with
 * `textContent` only (`tour-new.ts`).
 *
 * - **Two ways to a new tour.** The agent drafts one from a request the user can change before it goes out (the way of
 *   the question draft: a browser annotation in Codex, else the dialog with Send and Copy), or the user composes one
 *   from views of the city: a title and a text for the first station, then the tour editor below.
 * - **No half tour.** A composed tour is held by the server unsaved (`tour.edit` `new`) until the user saves it in the
 *   editor; the form starts it only with a title and a text.
 * - **Honest where nothing can be done.** In the demo (no agent, no saving) the section says what can be tried
 *   instead and offers no button that would run into nothing.
 * - **The agent by its name** (from the `hello` of the server), never a fixed name; "your agent" when unknown.
 * - **A walk becomes a tour in one click**. "Walk this path" of the lens Path plays in the window
 *   only; "Take over as your own tour" sends all its stations in one `new` (`walkTourEdit`), and the tour is then edited
 *   and saved like a composed one. A tour of the user's with unsaved edits is never replaced unseen (`replaceWarning`).
 */

import {
  TOUR_LIMITS,
  type Scene,
  type Tour,
  type TourEdit,
  type TourEditStation,
  type TourInfo,
} from "@codecivitas/core";
import { messages, type Locale } from "../i18n/i18n.js";
import { originLine, unnumberedTitle } from "./tour-text.js";

const m = messages("tour.new", {
  section: { en: "New tour", de: "Neue Tour" },
  intro: {
    en: "A tour of your own through this solution: {agent} drafts one, or you put it together yourself from views of the city.",
    de: "Eine eigene Tour durch diese Solution: {agent} entwirft sie, oder du stellst sie selbst aus Ansichten der Stadt zusammen.",
  },
  introYours: {
    en: "A tour of your own through this solution: your agent drafts one, or you put it together yourself from views of the city.",
    de: "Eine eigene Tour durch diese Solution: Dein Agent entwirft sie, oder du stellst sie selbst aus Ansichten der Stadt zusammen.",
  },
  introOwn: {
    en: "A tour of your own through this solution, put together from views of the city.",
    de: "Eine eigene Tour durch diese Solution, zusammengestellt aus Ansichten der Stadt.",
  },
  draftWith: { en: "Draft with {agent}", de: "Mit {agent} entwerfen" },
  draftWithYours: { en: "Draft with your agent", de: "Mit deinem Agenten entwerfen" },
  draftHint: {
    en: "Opens a request for a new tour that you can change, then send or copy; the agent saves the tour with the solution",
    de: "Öffnet einen Auftrag für eine neue Tour, den du ändern und dann senden oder kopieren kannst; der Agent speichert die Tour mit der Solution",
  },
  draftTitle: { en: "A new tour by {agent}", de: "Neue Tour von {agent}" },
  draftTitleYours: { en: "A new tour by your agent", de: "Neue Tour von deinem Agenten" },
  compose: { en: "Compose it yourself", de: "Selbst zusammenstellen" },
  composeHint: { en: "The view the city shows now becomes the first station", de: "Die Ansicht, die die Stadt jetzt zeigt, wird die erste Station" },
  title: { en: "Title of the tour", de: "Titel der Tour" },
  titlePlaceholder: { en: "e.g. How an invoice is made", de: "z. B. Wie eine Rechnung entsteht" },
  firstText: { en: "Text of the first station", de: "Text der ersten Station" },
  firstHint: {
    en: "The first station shows what the city shows now: selection, lens, focus, open code, marks. Set the view up first; you can take another one for it later.",
    de: "Die erste Station zeigt, was die Stadt jetzt zeigt: Auswahl, Linse, Fokus, offenen Code, Markierungen. Stell die Ansicht vorher ein; du kannst später eine andere für sie nehmen.",
  },
  create: { en: "Start the tour", de: "Tour anlegen" },
  createHint: {
    en: "Starts the tour with this view as station 1. Nothing is saved yet: add more views, change the order, preview it and save it in the editor",
    de: "Legt die Tour mit dieser Ansicht als Station 1 an. Noch wird nichts gespeichert: Weitere Ansichten aufnehmen, Reihenfolge ändern, Vorschau ansehen und im Editor speichern",
  },
  needs: { en: "Give the tour a title and the first station a text.", de: "Gib der Tour einen Titel und der ersten Station einen Text." },
  needsTitle: { en: "The tour needs a title.", de: "Die Tour braucht einen Titel." },
  needsText: { en: "The first station needs a text: what does it explain?", de: "Die erste Station braucht einen Text: Was erklärt sie?" },
  starting: { en: "Starting the tour …", de: "Die Tour wird angelegt …" },
  cancel: { en: "Cancel", de: "Abbrechen" },
  unsavedFirst: {
    en: "The tour you are editing has unsaved changes. Save it first, or click again to start the new tour anyway.",
    de: "Die Tour, die du bearbeitest, hat ungespeicherte Änderungen. Speichere sie zuerst, oder klicke noch einmal, um die neue Tour trotzdem anzulegen.",
  },
  walkEnds: {
    en: "The walk along the path ends when the new tour starts; you can walk it again from the lens Path.",
    de: "Der Gang entlang des Pfads endet, wenn die neue Tour beginnt; du kannst ihn aus der Linse Pfad wieder starten.",
  },
  noCity: { en: "Once a city is shown, its views become the stations of a new tour.", de: "Sobald eine Stadt zu sehen ist, werden ihre Ansichten die Stationen einer neuen Tour." },
  demo: {
    en: "On this page nothing is saved and no agent listens. You can play the tour below, the first flight (I), and walk a path (lens Path, “Walk this path”). Installed, you compose your own tours here or let your agent draft one.",
    de: "Auf dieser Seite wird nichts gespeichert, und kein Agent hört zu. Du kannst die Tour unten abspielen, den Erstflug (I) und einen Pfad abgehen (Linse Pfad, „Diesen Pfad abgehen“). Installiert stellst du hier eigene Touren zusammen oder lässt deinen Agenten eine entwerfen.",
  },
  walkLine: {
    en: "A walk of this window along the path. To keep it, take it over as your own tour: then you can edit its titles and texts, change the order and save it.",
    de: "Ein Gang dieses Fensters entlang des Pfads. Um ihn zu behalten, übernimm ihn als eigene Tour: Dann kannst du Titel und Texte bearbeiten, die Reihenfolge ändern und sie speichern.",
  },
  walkLineDemo: {
    en: "A walk of this window along the path; it is not saved.",
    de: "Ein Gang dieses Fensters entlang des Pfads; er wird nicht gespeichert.",
  },
  takeWalk: { en: "Take over as your own tour", de: "Als eigene Tour übernehmen" },
  takeWalkHint: {
    en: "Makes this walk your own tour with all its stations, views and texts. Nothing is saved yet: edit it, preview it and save it in the editor",
    de: "Macht diesen Gang zu deiner eigenen Tour mit allen Stationen, Ansichten und Texten. Noch wird nichts gespeichert: Im Editor bearbeiten, Vorschau ansehen und speichern",
  },
  takingWalk: { en: "Taking the walk over …", de: "Der Gang wird übernommen …" },
  walkGone: { en: "The walk has ended; start it again in the lens Path to take it over.", de: "Der Gang ist vorbei; starte ihn in der Linse Pfad neu, um ihn zu übernehmen." },
  replaceOwn: {
    en: "Your own tour “{title}” is not saved yet. Taking the walk over replaces it, and it is lost.",
    de: "Deine eigene Tour „{title}“ ist noch nicht gespeichert. Übernimmst du den Gang, wird sie ersetzt und ist verloren.",
  },
  replaceEdited: {
    en: "The tour “{title}” has unsaved changes. Taking the walk over replaces it, and the changes are lost.",
    de: "Die Tour „{title}“ hat ungespeicherte Änderungen. Übernimmst du den Gang, wird sie ersetzt, und die Änderungen gehen verloren.",
  },
  showUnsaved: { en: "Show that tour first", de: "Zuerst diese Tour zeigen" },
  showUnsavedHint: {
    en: "Ends the walk and shows that tour here, to edit and save it; you can walk the path again afterwards",
    de: "Beendet den Gang und zeigt jene Tour hier, um sie zu bearbeiten und zu speichern; den Pfad kannst du danach wieder abgehen",
  },
  replaceAnyway: { en: "Replace it with the walk", de: "Durch den Gang ersetzen" },
  fromWalkSave: {
    en: "You took this tour over from a walk along a path: read its texts first. It is saved as reviewed, with your name.",
    de: "Du hast diese Tour aus einem Gang entlang des Pfads übernommen: Lies zuerst ihre Texte. Sie wird als geprüft gespeichert, mit deinem Namen.",
  },
  own: {
    en: "Your own tour, not saved yet. Only what you save in the editor is kept.",
    de: "Deine eigene Tour, noch nicht gespeichert. Erhalten bleibt nur, was du im Editor speicherst.",
  },
  ownBy: { en: "your own tour", de: "deine eigene Tour" },
  ownSave: {
    en: "You wrote this tour yourself: it is saved as reviewed, with your name.",
    de: "Du hast diese Tour selbst geschrieben: Sie wird als geprüft gespeichert, mit deinem Namen.",
  },
  preview: { en: "Preview from station 1", de: "Vorschau ab Station 1" },
  previewHint: { en: "Plays the tour from the first station with its texts; an edit pauses it again", de: "Spielt die Tour ab der ersten Station mit ihren Texten; eine Änderung hält sie wieder an" },
  noSaved: {
    en: "No saved tours in .codecivitas/tours of this solution yet. Start one under “New tour”.",
    de: "Noch keine gespeicherten Touren in .codecivitas/tours dieser Solution. Leg unter „Neue Tour“ eine an.",
  },
  request: {
    en: "Draft a new tour of this solution in CodeCivitas with codecivitas_tour: about five stations, each with a short text and the view that shows it. Then save it with do \"save\" so I can check it in the panel Tours.",
    de: "Entwirf mit codecivitas_tour eine neue Tour durch diese Solution in CodeCivitas: etwa fünf Stationen, jede mit einem kurzen Text und der Ansicht, die ihn zeigt. Speichere sie dann mit dem Schritt save, damit ich sie im Panel Touren prüfen kann.",
  },
  requestFrom: {
    en: "Draft a new tour of this solution in CodeCivitas with codecivitas_tour, starting at {focus}: about five stations, each with a short text and the view that shows it. Then save it with do \"save\" so I can check it in the panel Tours.",
    de: "Entwirf mit codecivitas_tour eine neue Tour durch diese Solution in CodeCivitas, beginnend bei {focus}: etwa fünf Stationen, jede mit einem kurzen Text und der Ansicht, die ihn zeigt. Speichere sie dann mit dem Schritt save, damit ich sie im Panel Touren prüfen kann.",
  },
});

/** The words of "New tour" (also for the window's lines about a composed tour). */
export const newTourWords = m;

/** What the section can offer: from the host's limits, the agent known, whether a city is shown. */
export interface NewTourAbilities {
  /** The host can ask an agent (false in the demo). */
  agent: boolean;
  /** The host can save tours (false in the demo). */
  save: boolean;
  /** A city is shown: its view can be the first station. */
  city: boolean;
}

/** What the section shows: the intro line, and which of the two buttons; the demo's line instead of both. */
export function newTourOffer(can: NewTourAbilities, agent: string | null): { intro: string; draft: string | null; compose: boolean } {
  if (!can.save && !can.agent) return { intro: m("demo"), draft: null, compose: false };
  const draft = can.agent ? (agent ? m("draftWith", { agent }) : m("draftWithYours")) : null;
  const intro = draft ? (agent ? m("intro", { agent }) : m("introYours")) : m("introOwn");
  return { intro, draft, compose: can.save };
}

/** The title of the request's dialog: who is asked. */
export const draftTitle = (agent: string | null): string => (agent ? m("draftTitle", { agent }) : m("draftTitleYours"));

/**
 * The request for the agent, in the window's language (the user's words in the chat, changed before it goes out).
 * `focus`: the name of what the city shows selected, where the tour starts; absent: the whole solution.
 */
export function tourDraftRequest(focus?: string): string {
  const name = focus?.replace(/\s+/g, " ").trim() ?? "";
  return name === "" ? m("request") : m("requestFrom", { focus: name.length > 80 ? `${name.slice(0, 79)}…` : name });
}

/** Why the form cannot start the tour yet, or null when it can (a title and a text, as the server asks). */
export function composeProblem(title: string, text: string): string | null {
  const t = title.trim() !== "";
  const x = text.trim() !== "";
  if (t && x) return null;
  return !t && !x ? m("needs") : !t ? m("needsTitle") : m("needsText");
}

/** The edit that starts the composed tour: the title, the first station from the view, the window's language. */
export function newTourEdit(title: string, text: string, scene: Scene, lang: Locale): TourEdit {
  return { op: "new", title: title.slice(0, TOUR_LIMITS.title), scene, text: text.slice(0, TOUR_LIMITS.text), lang };
}

/**
 * The tour on screen is one the user composed and has not saved yet: the server holds it without a file, and only a
 * person's `new` makes a tour `reviewed` without one (a saved tour has its file, the agent's are `agent`, made ones
 * `generated`).
 */
export const composedUnsaved = (tour: Pick<TourInfo, "file" | "origin"> | null): boolean => !!tour && !tour.file && tour.origin === "reviewed";

/**
 * Who the tour is by, as the tour bar and the panel say it: a tour composed here and not saved yet is "your own tour"
 * (not "reviewed by a person", though the server holds it as reviewed); every other tour as `originLine` says.
 */
export function shownOriginLine(tour: Pick<TourInfo, "file" | "origin" | "author" | "draftedBy">, agent: string | null): { text: string; agent: boolean } {
  return composedUnsaved(tour) ? { text: m("ownBy"), agent: false } : originLine(tour, agent);
}

/**
 * The composed tour the server sent after this window asked for one: a tour other than the one shown when the user
 * pressed "Start the tour" (`before`: its id, or null when there was none), held without a file and unsaved.
 */
export function composedArrived(tour: Pick<TourInfo, "id" | "file" | "origin" | "edited"> | null, before: number | null): boolean {
  return !!tour && tour.id !== before && composedUnsaved(tour) && tour.edited === "unsaved";
}

/**
 * The edit that makes a walk along a path the user's own tour: its title, language and level,
 * every station in order with its scene, title, text and evidence, in one `new` (all stations or none). Null for a
 * walk without stations. The titles lose the numbers the walk gives them ("2. SessionCalculator"): the station list
 * numbers by place, and a number kept in a title would be wrong once a station moves. The edit
 * says it is a walk taken over (`madeFrom`), so the editor still asks to read its texts after a reload.
 */
export function walkTourEdit(tour: Pick<Tour, "title" | "lang" | "level" | "stations">): TourEdit | null {
  const [first, ...rest] = tour.stations;
  if (!first) return null;
  const station = (s: (typeof tour.stations)[number]): TourEditStation => {
    const out: TourEditStation = { scene: s.scene, text: s.text };
    if (s.title) out.title = unnumberedTitle(s.title);
    if (s.symbols && s.symbols.length > 0) out.symbols = [...s.symbols];
    return out;
  };
  const one = station(first);
  const edit: Extract<TourEdit, { op: "new" }> = { op: "new", title: tour.title.slice(0, TOUR_LIMITS.title), scene: one.scene, text: one.text, lang: tour.lang, level: tour.level, madeFrom: "walk" };
  if (one.title) edit.stationTitle = one.title;
  if (one.symbols) edit.symbols = one.symbols;
  if (rest.length > 0) edit.more = rest.slice(0, TOUR_LIMITS.stations - 1).map(station);
  return edit;
}

/**
 * What a new tour of this window would replace without a word: the tour of the server when it
 * has unsaved edits, the user's own unsaved tour (`own`) or another one edited (`edited`); null when nothing is lost.
 * The tour of the server counts, also while a walk of this window covers it in the bar.
 */
export function replaceWarning(server: Pick<TourInfo, "title" | "file" | "origin" | "edited"> | null): string | null {
  if (!server || server.edited !== "unsaved") return null;
  return composedUnsaved(server) ? m("replaceOwn", { title: server.title }) : m("replaceEdited", { title: server.title });
}
