/**
 * Editing and reviewing a tour in the window ("the AI drafts, a person checks, the tour lives as a file in the
 * repository"). Pure logic without DOM: what an edit of the window does to a tour, how a view's own scene becomes the
 * scene of a station, and what a save by a person writes.
 *
 * - **Every edit is checked like foreign data.** The window is trusted to speak for the user, not to send clean values:
 *   texts are cleaned and cut as `readTour` does, a scene goes through `readTourScene`, an index out of range is a
 *   refusal with a reason (`TourEditError`).
 * - **A tour keeps at least one station** and at most `TOUR_LIMITS.stations`.
 * - **Only a person reviews.** `reviewedTour` is called for `tour.save` of the window with `reviewed: true`, never for
 *   anything the agent sends (the server has no such path from MCP); the agent's `save` always writes `origin: "agent"`.
 */

import {
  cleanTourText,
  isTourLang,
  orderedTour,
  readTourScene,
  TOUR_LEVELS,
  TOUR_LIMITS,
  TOUR_SCHEMA,
  QUOTE_NOTHING,
  TOUR_MADE_FROM,
  type Tour,
  type TourLevel,
  type TourMadeFrom,
  type TourOrigin,
  type TourStation,
  type TourText,
} from "./tour.js";
import type { ResolvedScene, Scene, SymbolRef } from "./scene.js";

/** What the window can change in a tour (`tour.edit` of protocol `codecivitas.ws/0.1`). */
export const TOUR_EDIT_OPS = ["open", "show", "station", "delete", "move", "scene", "add", "tour", "new"] as const;
export type TourEditOp = (typeof TOUR_EDIT_OPS)[number];

/**
 * One edit of the window. Indexes are 0-based, as in `TourInfo`.
 * - `open`: a saved tour (a name from `tours`) becomes the current tour, paused at its first station, to be edited.
 * - `show`: shows station `index` without playing its text, so the user can look at it (the tour stays paused).
 * - `station`: the text, title and/or translations of a station; an empty title removes it (the view names it by its
 *   subject). `texts` is the whole list of translations (other languages or levels) as the person left it: one left
 *   out is removed. When the station's own text changes, every translation this edit does not change is marked `stale`
 *   (possibly outdated); one the person edits loses the mark, and one sent without it while the own text stays is
 *   confirmed.
 * - `delete`, `move` (to the place `to`): the order of the stations.
 * - `scene`: the station takes this scene ("use this view").
 * - `add`: a new station with this scene and text after station `after` (absent: at the end).
 * - `tour`: the title and/or the level of the tour.
 * - `new`: a tour a person starts in the window ("Compose it yourself"): its title and its first
 *   station (the view's scene and a text). It becomes the current tour, unsaved and paused at that station, to be
 *   built further and saved with the editor; nothing is written before the person saves (`tourByPerson`). Optional:
 *   `symbols`, the evidence of the first station, and `more`, the stations after it (a walk along
 *   a path of the window, taken over as the person's own tour, arrives in one edit, with all its stations or none),
 *   and `madeFrom` ("walk", kept by the server beside the unsaved tour as `TourInfo.madeFrom`, not in the file).
 */
export type TourEdit =
  | { op: "open"; file: string }
  | { op: "show"; index: number }
  | { op: "station"; index: number; text?: string; title?: string; texts?: TourText[] }
  | { op: "delete"; index: number }
  | { op: "move"; index: number; to: number }
  | { op: "scene"; index: number; scene: Scene }
  | { op: "add"; after?: number; scene: Scene; text: string; title?: string }
  | { op: "tour"; title?: string; level?: TourLevel }
  | { op: "new"; title: string; scene: Scene; text: string; stationTitle?: string; symbols?: SymbolRef[]; more?: TourEditStation[]; level?: TourLevel; lang?: string; madeFrom?: TourMadeFrom };

/**
 * A station after the first of a tour a person starts (`new` with `more`): its scene and text,
 * optionally its title and the symbols it rests on (its evidence, checked on loading like a file's).
 */
export interface TourEditStation {
  scene: Scene;
  text: string;
  title?: string;
  symbols?: SymbolRef[];
}

/** A refusal of an edit, with a reason in the user's words (the window shows it). */
export class TourEditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TourEditError";
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isIndex = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;

/** Checks the edit a window sent (foreign data); throws `TourEditError` with the reason. */
export function readTourEdit(data: unknown): TourEdit {
  if (!isObject(data) || !(TOUR_EDIT_OPS as readonly unknown[]).includes(data.op)) throw new TourEditError(`edit needs op: ${TOUR_EDIT_OPS.join(", ")}.`);
  const op = data.op as TourEditOp;
  const index = () => {
    if (!isIndex(data.index)) throw new TourEditError(`${op} needs index, the station from 0 on.`);
    return data.index;
  };
  const scene = () => {
    if (!isObject(data.scene)) throw new TourEditError(`${op} needs the scene of the view.`);
    return data.scene as Scene;
  };
  const text = (v: unknown, what: string) => {
    if (v !== undefined && typeof v !== "string") throw new TourEditError(`${what} must be text.`);
    return v as string | undefined;
  };
  switch (op) {
    case "open":
      if (typeof data.file !== "string" || data.file.trim() === "") throw new TourEditError("open needs file: a name from tours.");
      return { op, file: data.file };
    case "show":
    case "delete":
      return { op, index: index() };
    case "move":
      if (!isIndex(data.to)) throw new TourEditError("move needs to, the new place from 0 on.");
      return { op, index: index(), to: data.to };
    case "station": {
      const out: TourEdit = { op, index: index() };
      const t = text(data.text, "text");
      const title = text(data.title, "title");
      if (t !== undefined) out.text = t;
      if (title !== undefined) out.title = title;
      if (data.texts !== undefined) out.texts = readEditTexts(data.texts);
      if (t === undefined && title === undefined && out.texts === undefined) throw new TourEditError("station needs text, title or texts.");
      return out;
    }
    case "scene":
      return { op, index: index(), scene: scene() };
    case "add": {
      const t = text(data.text, "text") ?? "";
      const out: TourEdit = { op, scene: scene(), text: t };
      if (data.after !== undefined) {
        if (!isIndex(data.after)) throw new TourEditError("after must be a station from 0 on.");
        out.after = data.after;
      }
      const title = text(data.title, "title");
      if (title !== undefined) out.title = title;
      return out;
    }
    case "tour": {
      const out: TourEdit = { op };
      const title = text(data.title, "title");
      if (title !== undefined) out.title = title;
      if (data.level !== undefined) {
        if (!(TOUR_LEVELS as readonly unknown[]).includes(data.level)) throw new TourEditError(`level must be ${TOUR_LEVELS.join(", ")}.`);
        out.level = data.level as TourLevel;
      }
      if (out.title === undefined && out.level === undefined) throw new TourEditError("tour needs title or level.");
      return out;
    }
    case "new": {
      const title = text(data.title, "title") ?? "";
      const out: TourEdit = { op, title, scene: scene(), text: text(data.text, "text") ?? "" };
      const stationTitle = text(data.stationTitle, "stationTitle");
      if (stationTitle !== undefined) out.stationTitle = stationTitle;
      if (data.level !== undefined) {
        if (!(TOUR_LEVELS as readonly unknown[]).includes(data.level)) throw new TourEditError(`level must be ${TOUR_LEVELS.join(", ")}.`);
        out.level = data.level as TourLevel;
      }
      if (data.lang !== undefined) {
        if (!isTourLang(data.lang)) throw new TourEditError('lang must be a language tag such as "en" or "de".');
        out.lang = data.lang;
      }
      const symbols = readEditSymbols(data.symbols, "symbols");
      if (symbols !== undefined) out.symbols = symbols;
      if (data.madeFrom !== undefined) {
        if (!(TOUR_MADE_FROM as readonly unknown[]).includes(data.madeFrom)) throw new TourEditError(`madeFrom must be ${TOUR_MADE_FROM.join(", ")}.`);
        out.madeFrom = data.madeFrom as TourMadeFrom;
      }
      if (data.more !== undefined) {
        if (!Array.isArray(data.more)) throw new TourEditError("more must be a list of stations { scene, text, title, symbols }.");
        if (data.more.length + 1 > TOUR_LIMITS.stations) throw new TourEditError(`A tour has at most ${TOUR_LIMITS.stations} stations.`);
        out.more = data.more.map((s: unknown, i) => {
          const where = `Station ${i + 2}`;
          if (!isObject(s) || !isObject(s.scene)) throw new TourEditError(`${where} needs the scene it shows.`);
          const st: TourEditStation = { scene: s.scene as Scene, text: text(s.text, `${where}: text`) ?? "" };
          const title = text(s.title, `${where}: title`);
          if (title !== undefined) st.title = title;
          const refs = readEditSymbols(s.symbols, `${where}: symbols`);
          if (refs !== undefined) st.symbols = refs;
          return st;
        });
      }
      return out;
    }
  }
}

/** The symbols of a station in an edit (foreign data): a list of texts; checked here, cleaned with the station. */
function readEditSymbols(v: unknown, what: string): SymbolRef[] | undefined {
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || v.some((r) => typeof r !== "string")) throw new TourEditError(`${what} must be a list of symbol names or IDs.`);
  return v as SymbolRef[];
}

/** The translations of a station edit (foreign data): a list of { lang, level?, text, stale? }; checked, not cleaned. */
function readEditTexts(v: unknown): TourText[] {
  if (!Array.isArray(v)) throw new TourEditError("texts must be a list of { lang, level, text }.");
  if (v.length > TOUR_LIMITS.texts) throw new TourEditError(`A station has at most ${TOUR_LIMITS.texts} translations.`);
  return v.map((t) => {
    if (!isObject(t)) throw new TourEditError("texts must be a list of { lang, level, text }.");
    if (!isTourLang(t.lang)) throw new TourEditError('A translation needs lang, a language tag such as "en" or "de-AT".');
    if (typeof t.text !== "string") throw new TourEditError("A translation needs its text.");
    const out: TourText = { lang: t.lang, text: t.text };
    if (t.level !== undefined) {
      if (!(TOUR_LEVELS as readonly unknown[]).includes(t.level)) throw new TourEditError(`level must be ${TOUR_LEVELS.join(", ")}.`);
      out.level = t.level as TourLevel;
    }
    if (t.stale === true) out.stale = true;
    return out;
  });
}

/** Language and level of a translation as one key: "de|beginner"; no level is the level of the tour. */
const textKey = (t: Pick<TourText, "lang" | "level">, tour: Pick<Tour, "level">) => `${t.lang.toLowerCase()}|${t.level ?? tour.level}`;

/**
 * The translations of a station after an edit: cleaned like a file, each language and level once and never the one
 * of the station's own text. `textChanged`: the own text changed in this edit, so a translation the person left as it
 * was is marked stale (possibly outdated); without that, a translation keeps the mark only when the edit sends it.
 */
function editedTexts(texts: readonly TourText[], before: readonly TourText[], tour: Pick<Tour, "lang" | "level">, textChanged: boolean): TourText[] {
  const seen = new Set<string>();
  const own = textKey({ lang: tour.lang }, tour);
  return texts.map((t) => {
    const text = cleanTourText(t.text, TOUR_LIMITS.text);
    const name = `${t.lang}${t.level ? ` (${t.level})` : ""}`;
    if (text === "") throw new TourEditError(`The translation ${name} needs a text; remove it instead.`);
    const key = textKey(t, tour);
    if (key === own) throw new TourEditError(`${name} is the language and level of the tour: that is the station's own text.`);
    if (seen.has(key)) throw new TourEditError(`The translation ${name} is there twice.`);
    seen.add(key);
    const out: TourText = { lang: t.lang, text };
    if (t.level) out.level = t.level;
    const old = before.find((b) => textKey(b, tour) === key);
    // The editor edits texts only: a translation keeps the title it had.
    if (old?.title !== undefined) out.title = old.title;
    const untouched = old !== undefined && old.text === text;
    if (textChanged ? untouched : t.stale === true && untouched) out.stale = true;
    return out;
  });
}

/** The part of a running tour an edit changes:the tour, which stations are detours, the current one, the total. */
export interface EditableTour {
  tour: Tour;
  /** Per station: a detour of the agent (`branch`), not saved. */
  branch: boolean[];
  index: number;
  /** Stations planned in all (more while the agent still plans). */
  total: number;
}

/** One line of plain text: line breaks become spaces. */
const line = (text: string, max: number) => cleanTourText(text.replace(/\s+/g, " "), max);

function stationText(text: string): string {
  const t = cleanTourText(text, TOUR_LIMITS.text);
  if (t === "") throw new TourEditError("A station needs a text: what does it explain?");
  return t;
}

/** The scene as a station keeps it: checked like a scene from a tour file; what it does not know is left out. */
function stationSceneOf(scene: Scene): Scene {
  return readTourScene(scene, [], QUOTE_NOTHING);
}

/**
 * Applies a station edit (`station`, `delete`, `move`, `scene`, `add`, `tour`) and returns the changed copy; the input
 * stays as it is. `open` and `show` are the server's (they read a file or show a scene) and are refused here.
 */
export function applyTourEdit(current: EditableTour, edit: TourEdit): EditableTour {
  const stations = current.tour.stations.map((s) => ({ ...s }));
  const branch = [...current.branch];
  let index = current.index;
  let total = current.total;
  const tour: Tour = { ...current.tour };
  const at = (i: number) => {
    if (i >= stations.length) throw new TourEditError(`There is no station ${i + 1}; the tour has ${stations.length}.`);
    return stations[i]!;
  };
  switch (edit.op) {
    case "station": {
      const s = at(edit.index);
      const before = s.text;
      if (edit.text !== undefined) s.text = stationText(edit.text);
      const changed = s.text !== before;
      const old = s.texts ?? [];
      // The translations as sent, or as they were; a change of the own text marks those left as they were.
      const texts = edit.texts !== undefined ? editedTexts(edit.texts, old, tour, changed) : changed ? old.map((t) => ({ ...t, stale: true as const })) : old;
      if (texts.length > 0) s.texts = texts;
      else delete s.texts;
      if (edit.title !== undefined) {
        const title = line(edit.title, TOUR_LIMITS.stationTitle);
        // Another title: the translated ones named the old one.
        if (title !== (s.title ?? "") && s.texts) s.texts = s.texts.map(({ title: _old, ...rest }) => rest);
        if (title === "") delete s.title;
        else s.title = title;
      }
      break;
    }
    case "delete": {
      at(edit.index);
      if (stations.length <= 1) throw new TourEditError("A tour keeps at least one station.");
      stations.splice(edit.index, 1);
      branch.splice(edit.index, 1);
      if (index > edit.index || index >= stations.length) index = Math.max(0, index - 1);
      total = Math.max(stations.length, total - 1);
      break;
    }
    case "move": {
      at(edit.index);
      const to = Math.min(edit.to, stations.length - 1);
      const [s] = stations.splice(edit.index, 1);
      const [b] = branch.splice(edit.index, 1);
      stations.splice(to, 0, s!);
      branch.splice(to, 0, b!);
      // The current station stays the current one where it moved to.
      if (index === edit.index) index = to;
      else if (edit.index < index && to >= index) index--;
      else if (edit.index > index && to <= index) index++;
      break;
    }
    case "scene":
      at(edit.index).scene = stationSceneOf(edit.scene);
      break;
    case "add": {
      if (stations.length >= TOUR_LIMITS.stations) throw new TourEditError(`A tour has at most ${TOUR_LIMITS.stations} stations.`);
      const after = edit.after === undefined ? stations.length - 1 : Math.min(edit.after, stations.length - 1);
      const s: TourStation = { scene: stationSceneOf(edit.scene), text: stationText(edit.text) };
      const title = edit.title !== undefined ? line(edit.title, TOUR_LIMITS.stationTitle) : "";
      if (title !== "") s.title = title;
      stations.splice(after + 1, 0, s);
      branch.splice(after + 1, 0, false);
      if (index > after) index++;
      total = Math.min(TOUR_LIMITS.stations, total + 1);
      break;
    }
    case "tour": {
      if (edit.title !== undefined) {
        const title = line(edit.title, TOUR_LIMITS.title);
        if (title === "") throw new TourEditError("A tour needs a title.");
        if (title !== tour.title) delete tour.titles;
        tour.title = title;
      }
      if (edit.level !== undefined) tour.level = edit.level;
      break;
    }
    default:
      throw new TourEditError(`${edit.op} is not an edit of the stations.`);
  }
  tour.stations = stations;
  return { tour, branch, index, total: Math.max(total, stations.length) };
}

/**
 * The tour a person starts in the window (`tour.edit` `new`): one station from the view's scene and
 * the person's text, under the person's title, and the stations of `more` after it (a walk along
 * a path taken over; all or none, a station without a text refuses the whole edit). A person wrote the words, so it is `reviewed` from the start (only a
 * window sends `tour.edit`, never the agent); the reviewer's name is set when the person saves it (`savedByPerson`),
 * and the agent's `add` makes it the agent's as with any reviewed tour. Language `en` and level `developer` unless
 * given. Throws `TourEditError` without a title or a text: no half tour.
 */
export function tourByPerson(edit: Extract<TourEdit, { op: "new" }>, now: Date): Tour {
  const title = line(edit.title, TOUR_LIMITS.title);
  if (title === "") throw new TourEditError("A tour needs a title.");
  const more = edit.more ?? [];
  if (more.length + 1 > TOUR_LIMITS.stations) throw new TourEditError(`A tour has at most ${TOUR_LIMITS.stations} stations.`);
  const first: TourEditStation = { scene: edit.scene, text: edit.text };
  if (edit.stationTitle !== undefined) first.title = edit.stationTitle;
  if (edit.symbols !== undefined) first.symbols = edit.symbols;
  const stations = [first, ...more].map((s, i) => personStation(s, i + 1));
  return { schema: TOUR_SCHEMA, title, lang: edit.lang ?? "en", level: edit.level ?? "developer", origin: "reviewed", createdAt: now.toISOString(), stations };
}

/** A symbol name or ID as a file keeps it: one line without control characters, at most `TOUR_LIMITS.ref` long. */
// eslint-disable-next-line no-control-regex
const isRef = (r: string): boolean => r.trim() !== "" && r.length <= TOUR_LIMITS.ref && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(r);

/**
 * One station of a tour a person starts (`new`), cleaned as a file's would be: the scene through `readTourScene`, text
 * and title cut, the symbols without what is no name (each once, at most `TOUR_LIMITS.symbols`). `number` (from 1)
 * names a station after the first that has no text; the first keeps the error of `stationText`.
 */
function personStation(s: TourEditStation, number: number): TourStation {
  let text: string;
  try {
    text = stationText(s.text);
  } catch (e) {
    if (number === 1) throw e;
    throw new TourEditError(`Station ${number} needs a text: what does it explain?`);
  }
  const station: TourStation = { scene: stationSceneOf(s.scene), text };
  const name = s.title !== undefined ? line(s.title, TOUR_LIMITS.stationTitle) : "";
  if (name !== "") station.title = name;
  const symbols = [...new Set((s.symbols ?? []).filter(isRef).map((r) => r.trim()))].slice(0, TOUR_LIMITS.symbols);
  if (symbols.length > 0) station.symbols = symbols;
  return station;
}

/**
 * The scene of a station from what a view shows now ("use this view"): its selection, lens, metric, question of the
 * lens Path, focus, open code and marks. The camera is semantic: a station frames its selection by itself; without a
 * selection it frames what is in view (`ViewState.inView`, cities and districts), else the whole city.
 */
export function stationSceneFromView(scene: Pick<ResolvedScene, "select" | "lens" | "focus" | "open" | "marks"> & Partial<Pick<ResolvedScene, "metric" | "path" | "healthView">>, inView: readonly string[] = []): Scene {
  const out: Scene = {};
  if (scene.select.length > 0) out.select = scene.select.slice(0, TOUR_LIMITS.select);
  if (scene.lens !== "overview") out.lens = scene.lens;
  if (scene.metric) out.metric = scene.metric;
  if (scene.path) out.path = scene.path;
  if (scene.healthView && scene.lens === "health") out.healthView = scene.healthView;
  if (scene.focus) out.focus = { ...scene.focus, ...(scene.focus.kinds ? { kinds: [...scene.focus.kinds] } : {}) };
  if (scene.open) out.open = { ...scene.open };
  if (scene.marks.length > 0) out.marks = scene.marks.slice(0, TOUR_LIMITS.marks).map((m) => ({ ...m }));
  if (scene.select.length === 0) out.camera = { frame: inView.slice(0, TOUR_LIMITS.select) };
  return out;
}

/** The author a person gives in the window: one line, cut; "user" when none is given (neutral, no guess). */
export function reviewerName(author: unknown): string {
  const name = typeof author === "string" ? line(author, TOUR_LIMITS.author) : "";
  return name === "" ? "user" : name;
}

/**
 * Who wrote the draft of a tour a person now reviews: the draft author the tour names already
 * (`draftedBy`, from an earlier review), else its author unless that author is a reviewer (`origin: "reviewed"`: a
 * file reviewed before the field existed does not say who drafted it). Null when nobody is known, or when it is the
 * reviewer (any case): the tour then names one person.
 */
export function draftAuthorFor(tour: Pick<Tour, "origin" | "author" | "draftedBy">, reviewer: string): string | null {
  const drafted = tour.draftedBy?.trim() || (tour.origin === "reviewed" ? "" : (tour.author?.trim() ?? ""));
  if (drafted === "" || drafted.toLowerCase() === reviewer.trim().toLowerCase()) return null;
  return line(drafted, TOUR_LIMITS.author) || null;
}

/**
 * The tour as a save from the window writes it. `reviewed`: the person marked the wording as checked; the tour is then
 * `reviewed` with the person as author, and the author of the draft moves to `draftedBy` (`draftAuthorFor`). Without it
 * a reviewed tour that was edited is no longer reviewed (`agent`: unchecked wording) and keeps its
 * author and draft author; an agent's or generated tour keeps what it was. `updatedAt` is the time of this save;
 * `createdAt` stays (or is set now when the tour had none).
 */
export function savedByPerson(tour: Tour, options: { reviewed: boolean; author?: unknown; now: Date }): Tour {
  const at = options.now.toISOString();
  const origin: TourOrigin = options.reviewed ? "reviewed" : tour.origin === "reviewed" ? "agent" : tour.origin;
  const { author, draftedBy, ...rest } = tour;
  const out: Tour = { ...rest, origin, createdAt: tour.createdAt ?? at, updatedAt: at };
  if (options.reviewed) {
    out.author = reviewerName(options.author);
    const drafter = draftAuthorFor(tour, out.author);
    if (drafter) out.draftedBy = drafter;
  } else {
    if (author) out.author = author;
    if (draftedBy) out.draftedBy = draftedBy;
  }
  return orderedTour(out);
}
