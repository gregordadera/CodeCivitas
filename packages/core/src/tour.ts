/**
 * Tour, schema `codecivitas.tour/0.1`: a list of stations, each a scene, an explanation and the
 * symbols it rests on. JSON Schema: `schema/tour-0.1.schema.json`.
 *
 * - **A station is a scene.** The scene is `codecivitas.scene/0.1` as it is; a station adds the text and the evidence.
 *   Unlike a scene from the agent, a station is complete: what it leaves out is reset (`stationScene`), so a station
 *   looks the same whether it is reached forward, backward or directly.
 * - **Texts are plain text** with three marks (`tourTextRuns`): `` `name` `` for code, `**words**` for emphasis and an
 *   empty line between paragraphs. Nothing else is interpreted; nothing is HTML; nothing in a tour is executed.
 * - **Tour files are foreign data.** `readTour` checks every field, cuts lengths and leaves out what it does not know.
 *   No path, URL or command is ever taken from a tour.
 * - **Outdated stations.** On loading, every symbol of a station is resolved against the current model
 *   (`checkTourSymbols`); a station with a symbol that is gone is outdated and still plays with what is left.
 * - **Speech and subtitles** belong to the view: `tourSentences` splits a text into the sentences it speaks and shows
 *   one by one, `stationSeconds` is how long a station stays without speech.
 */

import {
  CAMERA_DISTANCES,
  CAMERA_TRANSITIONS,
  FOCUS_DEPTH_MAX,
  FOCUS_DIRECTIONS,
  FOCUS_RESTS,
  HEALTH_VIEWS,
  LENS_METRICS,
  LENSES,
  METRIC_LENSES,
  metricsOfLens,
  PATH_MODES,
  type Camera,
  type CameraDistance,
  type CameraTransition,
  type Focus,
  type HealthView,
  type Lens,
  type LensMetric,
  type Mark,
  type OpenCode,
  type PathMode,
  type Scene,
  type SymbolRef,
  sceneRefs,
} from "./scene.js";
import { EDGE_KINDS, type KnownEdgeKind, type Model } from "./model.js";
import { pathMemberRef } from "./path-ids.js";

export const TOUR_SCHEMA = "codecivitas.tour/0.1" as const;

/** A list of values as a message names them: "in", "out", "both". */
const quoted = (values: readonly string[]): string => values.map((value) => `"${value}"`).join(", ");

/** Explanation levels: the level changes the words, never the facts or the interface. */
export const TOUR_LEVELS = ["beginner", "developer", "architect"] as const;
export type TourLevel = (typeof TOUR_LEVELS)[number];

/**
 * Who wrote the words: `agent` (an AI planned it; unchecked wording), `reviewed` (a human checked the file),
 * `generated` (made from key figures without AI, like the first flight).
 */
export const TOUR_ORIGINS = ["agent", "reviewed", "generated"] as const;
export type TourOrigin = (typeof TOUR_ORIGINS)[number];

/** Folder of curated tours in the repository of the solution, and the ending of a tour file. */
export const TOURS_DIR = ".codecivitas/tours" as const;
export const TOUR_FILE_SUFFIX = ".tour.json" as const;

export const TOUR_LIMITS = Object.freeze({
  title: 120,
  author: 80,
  stationTitle: 80,
  /** About a minute of speech. */
  text: 1000,
  stations: 30,
  symbols: 20,
  /** Texts in other languages or levels per station. */
  texts: 6,
  minSeconds: 3,
  maxSeconds: 120,
  /** A question of the user at a station. */
  question: 500,
  /** File name of a saved tour, without the ending. */
  name: 60,
  ref: 500,
  select: 50,
  marks: 20,
  markText: 200,
});

/** A text of a station in another language or level. */
export interface TourText {
  /** BCP 47 language tag ("de", "en-GB"). */
  lang: string;
  /** Absent: the level of the tour. */
  level?: TourLevel;
  text: string;
  /** The station's title in this language; absent: the station's own title is shown. */
  title?: string;
  /**
   * Possibly outdated: a person changed the station's own `text` in the window after this one was
   * written, so it may no longer say the same. Set by the window's edit, cleared when a person edits this text or
   * confirms it still fits. It still plays; `codecivitas tours check` names it without failing. Absent from older
   * files; a reader that does not know it leaves it out.
   */
  stale?: true;
}

export interface TourStation {
  /** Short name for the station list; absent: the view names the station by its subject. */
  title?: string;
  /** The scene of the station (`codecivitas.scene/0.1`). Complete: what it leaves out is reset when it plays. */
  scene: Scene;
  /** The explanation in the language and level of the tour: plain text with `code`, **emphasis** and paragraphs. */
  text: string;
  /** The same explanation in other languages or levels. */
  texts?: TourText[];
  /** The symbols the station rests on: clickable in the view, checked on loading. */
  symbols?: SymbolRef[];
  /** How long the station stays without speech, in seconds; absent: estimated from the text. */
  seconds?: number;
}

/** The tour's title in another language than `lang`. */
export interface TourTitle {
  lang: string;
  title: string;
}

export interface Tour {
  schema: typeof TOUR_SCHEMA;
  title: string;
  /** The title in other languages. Optional; a reader that does not know it leaves it out. */
  titles?: TourTitle[];
  /** BCP 47 language tag of `text` in every station; the view picks the voice by it. */
  lang: string;
  /** The level the texts are written for (the audience). */
  level: TourLevel;
  origin: TourOrigin;
  /**
   * The land the tour is for, by the name of its entry (world contract B-1, 3.4): a solution's file name without its
   * ending (`Shop`), any other entry's file name with it (`shop.model.json`, `package.json`), `.` for a folder. A tour
   * with it is listed only for the land of that name (case does not matter); one without it for every land of the
   * folder, as before. CodeCivitas writes it whenever it saves a tour of a land it knows. Absent from older files; a
   * reader that does not know it leaves it out.
   */
  solutionName?: string;
  /** Who wrote it: the agent's name or a person, plain text. With `origin: "reviewed"`: the person who reviewed it. */
  author?: string;
  /**
   * Who wrote the draft a person reviewed: the author before the review (an agent such as "Codex",
   * or another person), one line like `author`. Set only by a person's review in the window (`savedByPerson`), never
   * by an agent; kept by later saves of a person, dropped when the agent takes the tour over (its `add` or `save` make
   * it the agent's again). Absent: no review replaced an author, or a file written before; a reader that does not know
   * it leaves it out.
   */
  draftedBy?: string;
  /** ISO 8601. */
  createdAt?: string;
  /**
   * ISO 8601: when a person last saved it from the window (`tour.save`). Absent from files written before; a reader
   * that does not know it leaves it out (`readTour` drops unknown top-level fields without a word).
   */
  updatedAt?: string;
  stations: TourStation[];
}

/** The tour with its fields in the order a file shows them (title and origin first, the stations last). */
export function orderedTour(tour: Tour): Tour {
  const out: Partial<Tour> = { schema: tour.schema, title: tour.title, lang: tour.lang, level: tour.level, origin: tour.origin };
  if (tour.solutionName !== undefined) out.solutionName = tour.solutionName;
  if (tour.titles !== undefined) out.titles = tour.titles;
  if (tour.author !== undefined) out.author = tour.author;
  if (tour.draftedBy !== undefined) out.draftedBy = tour.draftedBy;
  if (tour.createdAt !== undefined) out.createdAt = tour.createdAt;
  if (tour.updatedAt !== undefined) out.updatedAt = tour.updatedAt;
  out.stations = tour.stations;
  return out as Tour;
}

// ---------------------------------------------------------------------------------------------------------------
// Reading foreign data

const LANG = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/;

/**
 * The name of an entry as a tour names its land (`Tour.solutionName`): a file name or `.`, at most 255 characters, no
 * folder separator, no control character, not `..`.
 */
// eslint-disable-next-line no-control-regex
export const isTourLandName = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 255 && v.trim() === v && v !== ".." && !/[\\/\u0000-\u001f\u007f]/.test(v);

/** Is a tour for the land of this name (`Tour.solutionName`)? Without either name: yes, as before. */
export function tourIsForLand(tour: Pick<Tour, "solutionName">, land: string | null | undefined): boolean {
  return tour.solutionName === undefined || land === null || land === undefined || tour.solutionName.toLowerCase() === land.toLowerCase();
}

/** A BCP 47 language tag as a tour takes it ("de", "en-GB"). */
export const isTourLang = (v: unknown): v is string => typeof v === "string" && LANG.test(v);

/**
 * Plain text as a tour may hold it: no control characters except line breaks and tabs, Windows line ends made plain,
 * at most one empty line in a row, trimmed and cut to `max` characters (at a word end where there is one).
 */
export function cleanTourText(text: string, max: number): string {
  // eslint-disable-next-line no-control-regex
  let t = text.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f\u2028\u2029]/g, "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (t.length > max) {
    const cut = t.slice(0, max - 1);
    const space = cut.lastIndexOf(" ");
    t = `${space > max * 0.6 ? cut.slice(0, space) : cut}…`;
  }
  return t;
}

/** One line of plain text: line breaks become spaces. */
function cleanLine(text: string, max: number): string {
  return cleanTourText(text.replace(/\s+/g, " "), max);
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * How a problem names a value it read. The agent's own station (`codecivitas_tour`) hears its value back, cut to 40
 * characters with control characters as "?", so it sees its mistake. A tour file is foreign data whose problems reach
 * the agent too: they name neither its values nor its unknown field names, only where the problem is and how many
 * (`readTour`; contract: "Messages about a model or tour file never quote it").
 */
export type TourQuote = (value: unknown) => string;
/** Quotes the agent's own value: ` "complx"`. */
export const QUOTE_VALUE: TourQuote = (value) => {
  // eslint-disable-next-line no-control-regex
  const text = String(value).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, "?");
  return ` "${text.length > 40 ? `${text.slice(0, 39)}…` : text}"`;
};
/** Quotes nothing (a tour file). */
export const QUOTE_NOTHING: TourQuote = () => "";

/** "scene: unknown field "x" left out." for the agent, "scene: 2 unknown fields left out." for a file. */
function unknownFields(where: string, keys: readonly string[], quote: TourQuote, hint = ""): string[] {
  if (keys.length === 0) return [];
  if (quote !== QUOTE_NOTHING) return keys.map((k) => `${where}: unknown field${quote(k)} left out${hint}.`);
  return [`${where}: ${keys.length} unknown ${keys.length === 1 ? "field" : "fields"} left out${hint}.`];
}
/** A symbol name or ID: no control characters or line breaks (no name has them), at most `TOUR_LIMITS.ref` long. */
// eslint-disable-next-line no-control-regex
const isRef = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= TOUR_LIMITS.ref && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(v);

function refList(v: unknown, max: number, what: string, problems: string[]): SymbolRef[] | undefined {
  if (v === undefined) return undefined;
  if (!Array.isArray(v)) {
    problems.push(`${what} must be a list of symbol names or IDs.`);
    return undefined;
  }
  const out = v.filter(isRef).map((r) => r.trim());
  if (out.length < v.length) problems.push(`${what}: ${v.length - out.length === 1 ? "1 entry is not a symbol name and was" : `${v.length - out.length} entries are not symbol names and were`} left out.`);
  if (out.length > max) problems.push(`${what}: only the first ${max} entries are kept.`);
  return [...new Set(out)].slice(0, max);
}

/**
 * Checks a scene from a tour or from the agent's station field (`schema/scene-0.1.schema.json`): unknown
 * fields are left out with a word in `problems`; a field with a wrong value is a problem and left out. `clear`
 * (as `codecivitas_show` takes it) is accepted and changes nothing, since a station resets what it leaves out anyway.
 */
export function readTourScene(data: unknown, problems: string[] = [], quote: TourQuote = QUOTE_VALUE): Scene {
  const scene: Scene = {};
  if (!isObject(data)) {
    problems.push("scene must be an object with the fields of a scene (select, lens, focus, camera, open, marks).");
    return scene;
  }
  problems.push(...unknownFields("scene", Object.keys(data).filter((key) => !["schema", "select", "lens", "metric", "path", "healthView", "focus", "camera", "open", "marks", "clear"].includes(key)), quote));
  const select = refList(data.select, TOUR_LIMITS.select, "scene.select", problems);
  if (select) scene.select = select;
  if (data.lens !== undefined) {
    if ((LENSES as readonly unknown[]).includes(data.lens)) scene.lens = data.lens as Lens;
    else problems.push(`scene.lens${quote(data.lens)} is unknown; lenses: ${LENSES.join(", ")}.`);
  }
  // What the colours of the lens show (Complexity, Layers); a station without one plays the lens's default.
  if (data.metric !== undefined && data.metric !== null) {
    if ((LENS_METRICS as readonly unknown[]).includes(data.metric)) scene.metric = data.metric as LensMetric;
    else {
      // The metrics of the station's lens when it takes any; else the lenses that do, so the problem stays short (with the
      // sights of Effects, Wiring and Security, all metrics together no longer fit one line).
      const own = scene.lens ? metricsOfLens(scene.lens) : [];
      problems.push(own.length > 0 ? `scene.metric${quote(data.metric)} is unknown; metrics of the lens ${scene.lens}: ${own.join(", ")}.` : `scene.metric${quote(data.metric)} is unknown; metrics belong to the lenses ${METRIC_LENSES.join(", ")}.`);
    }
  }
  // The question of the lens Path; a station without one asks what its selection implies.
  if (data.path !== undefined && data.path !== null) {
    if ((PATH_MODES as readonly unknown[]).includes(data.path)) scene.path = data.path as PathMode;
    else problems.push(`scene.path${quote(data.path)} is unknown; questions: ${PATH_MODES.join(", ")}.`);
  }
  // The view of the lens Health; a station without one plays the view the window has.
  if (data.healthView !== undefined) {
    if ((HEALTH_VIEWS as readonly unknown[]).includes(data.healthView)) scene.healthView = data.healthView as HealthView;
    else problems.push(`scene.healthView${quote(data.healthView)} is unknown; views: ${HEALTH_VIEWS.join(", ")}.`);
  }
  const focus = data.focus;
  if (focus !== undefined && focus !== null) {
    if (!isObject(focus) || !(FOCUS_DIRECTIONS as readonly unknown[]).includes(focus.direction) || !(FOCUS_RESTS as readonly unknown[]).includes(focus.rest)) {
      problems.push(`scene.focus needs direction (${quoted(FOCUS_DIRECTIONS)}), depth (1 to ${FOCUS_DEPTH_MAX}) and rest (${quoted(FOCUS_RESTS)}).`);
    } else {
      const depth = Number.isInteger(focus.depth) ? Math.min(FOCUS_DEPTH_MAX, Math.max(1, focus.depth as number)) : 1;
      const f: Focus = { direction: focus.direction as Focus["direction"], depth, rest: focus.rest as Focus["rest"] };
      if (Array.isArray(focus.kinds)) {
        const kinds = focus.kinds.filter((k): k is KnownEdgeKind => (EDGE_KINDS as readonly unknown[]).includes(k));
        if (kinds.length > 0) f.kinds = [...new Set(kinds)];
      }
      scene.focus = f;
    }
  } else if (focus === null) scene.focus = null;
  const camera = data.camera;
  if (camera !== undefined && camera !== null) {
    if (!isObject(camera)) problems.push("scene.camera must be an object with frame (symbols that must be in view).");
    else {
      const c: Camera = { frame: refList(camera.frame ?? [], TOUR_LIMITS.select, "scene.camera.frame", problems) ?? [] };
      if (camera.distance !== undefined) {
        if ((CAMERA_DISTANCES as readonly unknown[]).includes(camera.distance)) c.distance = camera.distance as CameraDistance;
        else problems.push(`scene.camera.distance${quote(camera.distance)} is unknown.`);
      }
      if ((CAMERA_TRANSITIONS as readonly unknown[]).includes(camera.transition)) c.transition = camera.transition as CameraTransition;
      problems.push(...unknownFields("scene.camera", Object.keys(camera).filter((key) => !["frame", "distance", "transition"].includes(key)), quote, " (the camera is semantic, never coordinates)"));
      scene.camera = c;
    }
  } else if (camera === null) scene.camera = null;
  const open = data.open;
  if (typeof open === "string" && isRef(open)) scene.open = { symbol: open.trim() };
  else if (isObject(open)) {
    if (!isRef(open.symbol)) problems.push('scene.open needs a symbol: { "symbol": "InvoiceService.Issue" }.');
    else {
      const o: OpenCode = { symbol: open.symbol.trim() };
      if (Number.isInteger(open.line) && (open.line as number) >= 1) o.line = open.line as number;
      scene.open = o;
    }
  } else if (open === null) scene.open = null;
  else if (open !== undefined) problems.push('scene.open needs a symbol: { "symbol": "InvoiceService.Issue" }.');
  if (data.marks !== undefined) {
    if (!Array.isArray(data.marks)) problems.push("scene.marks must be a list of { at, text }.");
    else {
      const marks: Mark[] = [];
      for (const m of data.marks) {
        if (isObject(m) && isRef(m.at) && typeof m.text === "string" && m.text.trim() !== "") marks.push({ at: m.at.trim(), text: cleanLine(m.text, TOUR_LIMITS.markText) });
        else problems.push("scene.marks: an entry without at and text was left out.");
      }
      if (marks.length > TOUR_LIMITS.marks) problems.push(`scene.marks: only the first ${TOUR_LIMITS.marks} are kept.`);
      scene.marks = marks.slice(0, TOUR_LIMITS.marks);
    }
  }
  return scene;
}

/**
 * Checks one station from a file or from the agent. Returns null when it cannot play (no text or no scene); the
 * reason is in `problems`, prefixed with the station's number.
 */
export function readTourStation(data: unknown, number: number, problems: string[] = [], quote: TourQuote = QUOTE_VALUE): TourStation | null {
  const own: string[] = [];
  const done = (station: TourStation | null) => {
    problems.push(...own.map((p) => `Station ${number}: ${p}`));
    return station;
  };
  if (!isObject(data)) {
    own.push("must be an object with scene and text.");
    return done(null);
  }
  const text = typeof data.text === "string" ? cleanTourText(data.text, TOUR_LIMITS.text) : "";
  if (text === "") own.push("text is missing: every station explains what it shows.");
  if (!isObject(data.scene)) own.push("scene is missing: an object with the fields of codecivitas_show.");
  if (text === "" || !isObject(data.scene)) return done(null);
  const station: TourStation = { scene: readTourScene(data.scene, own, quote), text };
  if (typeof data.title === "string" && data.title.trim() !== "") station.title = cleanLine(data.title, TOUR_LIMITS.stationTitle);
  const symbols = refList(data.symbols, TOUR_LIMITS.symbols, "symbols", own);
  if (symbols && symbols.length > 0) station.symbols = symbols;
  if (typeof data.seconds === "number" && Number.isFinite(data.seconds)) station.seconds = Math.round(Math.min(TOUR_LIMITS.maxSeconds, Math.max(TOUR_LIMITS.minSeconds, data.seconds)));
  if (Array.isArray(data.texts)) {
    const texts: TourText[] = [];
    for (const t of data.texts) {
      if (!isObject(t) || typeof t.lang !== "string" || !LANG.test(t.lang) || typeof t.text !== "string" || t.text.trim() === "") {
        own.push("texts: an entry without lang and text was left out.");
        continue;
      }
      const entry: TourText = { lang: t.lang, text: cleanTourText(t.text, TOUR_LIMITS.text) };
      if ((TOUR_LEVELS as readonly unknown[]).includes(t.level)) entry.level = t.level as TourLevel;
      if (typeof t.title === "string" && t.title.trim() !== "") entry.title = cleanLine(t.title, TOUR_LIMITS.stationTitle);
      if (t.stale === true) entry.stale = true;
      texts.push(entry);
    }
    if (texts.length > 0) station.texts = texts.slice(0, TOUR_LIMITS.texts);
  }
  return done(station);
}

/**
 * Checks a tour file (foreign data). `tour` is null when nothing can play: not a tour of this version, or no station
 * with a scene and a text. Stations that cannot play are left out; every change is named in `problems`.
 */
export function readTour(data: unknown, quote: TourQuote = QUOTE_NOTHING): { tour: Tour | null; problems: string[] } {
  const problems: string[] = [];
  if (!isObject(data)) return { tour: null, problems: ["A tour is a JSON object."] };
  if (data.schema !== TOUR_SCHEMA) return { tour: null, problems: [`Not a tour of ${TOUR_SCHEMA}${quote === QUOTE_NOTHING ? "" : ` (schema:${quote(data.schema ?? null)})`}.`] };
  const title = typeof data.title === "string" ? cleanLine(data.title, TOUR_LIMITS.title) : "";
  if (title === "") problems.push("title is missing.");
  const lang = typeof data.lang === "string" && LANG.test(data.lang) ? data.lang : "en";
  if (data.lang !== undefined && lang !== data.lang) problems.push(`lang${quote(data.lang)} is no language tag; taken as en.`);
  const level = (TOUR_LEVELS as readonly unknown[]).includes(data.level) ? (data.level as TourLevel) : "developer";
  if (data.level !== undefined && level !== data.level) problems.push(`level${quote(data.level)} is unknown; taken as developer.`);
  const origin = (TOUR_ORIGINS as readonly unknown[]).includes(data.origin) ? (data.origin as TourOrigin) : "agent";
  if (data.origin !== undefined && origin !== data.origin) problems.push(`origin${quote(data.origin)} is unknown; taken as agent (unchecked wording).`);
  if (!Array.isArray(data.stations)) return { tour: null, problems: [...problems, "stations is missing."] };
  const stations: TourStation[] = [];
  data.stations.slice(0, TOUR_LIMITS.stations).forEach((s, i) => {
    const station = readTourStation(s, i + 1, problems, quote);
    if (station) stations.push(station);
  });
  if (data.stations.length > TOUR_LIMITS.stations) problems.push(`Only the first ${TOUR_LIMITS.stations} stations are kept.`);
  if (stations.length === 0) return { tour: null, problems: [...problems, "No station can play."] };
  const tour: Tour = { schema: TOUR_SCHEMA, title: title || "Tour", lang, level, origin, stations };
  if (Array.isArray(data.titles)) {
    const titles: TourTitle[] = [];
    for (const t of data.titles.slice(0, TOUR_LIMITS.texts)) {
      if (isObject(t) && typeof t.lang === "string" && LANG.test(t.lang) && typeof t.title === "string" && t.title.trim() !== "") titles.push({ lang: t.lang, title: cleanLine(t.title, TOUR_LIMITS.title) });
    }
    if (titles.length > 0) tour.titles = titles;
  }
  if (data.solutionName !== undefined) {
    if (isTourLandName(data.solutionName)) tour.solutionName = data.solutionName;
    else problems.push("solutionName is not the name of an entry (a file name, or . for a folder); the tour is listed for every land of the folder.");
  }
  if (typeof data.author === "string" && data.author.trim() !== "") tour.author = cleanLine(data.author, TOUR_LIMITS.author);
  if (typeof data.draftedBy === "string" && data.draftedBy.trim() !== "") tour.draftedBy = cleanLine(data.draftedBy, TOUR_LIMITS.author);
  if (typeof data.createdAt === "string" && !Number.isNaN(Date.parse(data.createdAt))) tour.createdAt = data.createdAt;
  if (typeof data.updatedAt === "string" && !Number.isNaN(Date.parse(data.updatedAt))) tour.updatedAt = data.updatedAt;
  return { tour, problems };
}

// ---------------------------------------------------------------------------------------------------------------
// Playing

/** Every symbol a station names: those of its scene and its evidence. */
export function stationRefs(station: TourStation): SymbolRef[] {
  return [...new Set([...sceneRefs(station.scene), ...(station.symbols ?? [])])];
}

/**
 * What the check of a station against the model found: the refs that resolve to nothing (`missing`; empty = current)
 * and the members the model cannot answer for (`unchecked`: it carries no member data, their type is there). An
 * unchecked ref does not make a station outdated; it is left out of the scene as a missing one is, since the window
 * cannot show a member the model does not have.
 */
export interface TourStationCheck {
  missing: SymbolRef[];
  /** Absent when there are none. */
  unchecked?: SymbolRef[];
}

/**
 * What `exists` says of a ref: it names something in the model, it does not, or it names a member of a type the model
 * has while the model carries no member data ("unchecked").
 */
export type TourRefFound = boolean | "unchecked";

/**
 * Resolves every symbol of every station. `exists` says whether a ref names something in the current model;
 * a station with a ref that does not is outdated. Without a model nothing can be checked: pass null and every
 * station counts as current.
 */
export function checkTourSymbols(stations: readonly TourStation[], exists: ((ref: SymbolRef) => TourRefFound) | null): TourStationCheck[] {
  return stations.map((s) => {
    if (!exists) return { missing: [] };
    const missing: SymbolRef[] = [];
    const unchecked: SymbolRef[] = [];
    for (const r of stationRefs(s)) {
      const found = exists(r);
      if (found === "unchecked") unchecked.push(r);
      else if (!found) missing.push(r);
    }
    return unchecked.length > 0 ? { missing, unchecked } : { missing };
  });
}

/** The refs a station leaves out of its scene: the missing ones and those the model cannot answer for. */
export function leftOutRefs(check: TourStationCheck): Set<SymbolRef> {
  return new Set([...check.missing, ...(check.unchecked ?? [])]);
}

/**
 * Does the model carry data on members (methods, properties, …)? Not when `members` is absent (the export was not
 * asked for them), nor when the list is empty while the model has types and `source.parts` does not name members: an
 * export cut short of them, as a test model may be.
 */
export function hasMemberData(model: Pick<Model, "members" | "types"> & { source?: Pick<Model["source"], "parts"> }): boolean {
  const members = model.members;
  if (!members) return false;
  return members.length > 0 || model.types.length === 0 || (model.source?.parts?.includes("members") ?? false);
}

/**
 * The type a member ref names as its owner, or null: "Type.Member" (also "Type.Member(int)") by the type's name, a
 * member ID ("m:Project|Ns.Type.Member(…)") by the type's ID. `type` resolves a name or ID to exactly one type ID, or
 * null.
 */
export function memberRefOwner(ref: SymbolRef, type: (nameOrId: string) => string | null): string | null {
  if (typeof ref !== "string") return null;
  const id = ref.startsWith("m:");
  // An ID or name in path form ("m:<package>|<module>#<Type>.<name>"): split at its "#", never inside the module path.
  const path = pathMemberRef(ref);
  if (path) return type(id ? `t:${path.owner}` : path.owner);
  const bare = (id ? ref.slice(2) : ref).replace(/\(.*$/, "");
  const dot = bare.lastIndexOf(".");
  if (dot <= 0 || dot === bare.length - 1) return null;
  return type(id ? `t:${bare.slice(0, dot)}` : bare.slice(0, dot));
}

/** The scene without the refs that are gone: what an outdated station can still show. */
export function sceneWithout(scene: Scene, missing: ReadonlySet<SymbolRef>): Scene {
  if (missing.size === 0) return scene;
  const keep = (r: SymbolRef) => !missing.has(r);
  const out: Scene = { ...scene };
  if (scene.select) out.select = scene.select.filter(keep);
  if (scene.camera) out.camera = { ...scene.camera, frame: scene.camera.frame.filter(keep) };
  if (scene.open && missing.has(scene.open.symbol)) out.open = null;
  if (scene.marks) out.marks = scene.marks.filter((m) => keep(m.at));
  return out;
}

/**
 * The scene a station plays: complete, so the station looks the same however it is reached. A field it leaves out is
 * reset (nothing selected, lens overview with its default metric, no focus, code panel closed, no marks). Without a
 * camera the station frames its selection, else its evidence; with neither the camera stays where it is.
 */
export function stationScene(station: TourStation, missing: ReadonlySet<SymbolRef> = new Set()): Scene {
  const scene = sceneWithout(station.scene, missing);
  const symbols = (station.symbols ?? []).filter((r) => !missing.has(r));
  const out: Scene = {
    select: scene.select ?? [],
    lens: scene.lens ?? "overview",
    metric: scene.metric ?? null,
    path: scene.path ?? null,
    ...(scene.healthView ? { healthView: scene.healthView } : {}),
    focus: scene.focus ?? null,
    open: scene.open ?? null,
    marks: scene.marks ?? [],
  };
  if (scene.camera) out.camera = scene.camera;
  else {
    const frame = (out.select ?? []).length > 0 ? out.select! : symbols;
    if (frame.length > 0) out.camera = { frame: [...frame] };
  }
  return out;
}

/**
 * The text of a station for a language and level: the exact match, else the language, else the tour's own text.
 * Takes a station of a tour file as well as one of `TourInfo` (the window's tour bar), which carries no scene.
 */
export function stationText(station: Pick<TourStation, "text" | "texts">, tour: Pick<Tour, "lang" | "level">, lang?: string, level?: TourLevel): string {
  const texts = station.texts ?? [];
  const wantLang = (lang ?? tour.lang).toLowerCase();
  const wantLevel = level ?? tour.level;
  const base = (l: string) => l.toLowerCase().split("-")[0];
  const sameLang = (l: string) => l.toLowerCase() === wantLang || base(l) === base(wantLang);
  if (sameLang(tour.lang) && wantLevel === tour.level) return station.text;
  return (
    texts.find((t) => sameLang(t.lang) && (t.level ?? tour.level) === wantLevel)?.text ??
    (sameLang(tour.lang) ? station.text : texts.find((t) => sameLang(t.lang))?.text) ??
    station.text
  );
}

const baseLang = (l: string) => l.toLowerCase().split("-")[0];

/**
 * A station's title for a language (the one its text is read in); its own title where it has none in that language.
 * A title CodeCivitas made in words (`titles`) follows the language too, also in the tour's own language.
 */
export function stationTitleIn(station: { title?: string; titles?: readonly TourTitle[]; texts?: readonly TourText[] }, tourLang: string, lang?: string): string {
  const own = station.title ?? "";
  const read = lang || tourLang;
  const translated = baseLang(read) === baseLang(tourLang) ? undefined : station.texts?.find((t) => t.title !== undefined && baseLang(t.lang) === baseLang(read))?.title;
  return translated ?? station.titles?.find((t) => baseLang(t.lang) === baseLang(read))?.title ?? own;
}

/** The tour's title for a language; its own where it has none in that language. */
export function tourTitleIn(tour: { title: string; titles?: readonly TourTitle[]; lang: string }, lang?: string): string {
  if (!lang || baseLang(lang) === baseLang(tour.lang)) return tour.title;
  return tour.titles?.find((t) => baseLang(t.lang) === baseLang(lang))?.title ?? tour.title;
}

/** One piece of a station text as the view draws it: always as text, never as HTML. */
export interface TourTextRun {
  kind: "text" | "code" | "strong" | "paragraph";
  /** Empty for `paragraph`. */
  text: string;
}

/**
 * Splits a station text into runs: `` `name` `` is code (the view may link it to the symbol), `**words**` is emphasis,
 * an empty line starts a paragraph. A mark that is not closed stays plain text. Nothing else is interpreted.
 */
export function tourTextRuns(text: string): TourTextRun[] {
  const out: TourTextRun[] = [];
  const push = (kind: TourTextRun["kind"], t: string) => {
    if (kind === "paragraph") {
      if (out.length > 0 && out[out.length - 1]!.kind !== "paragraph") out.push({ kind, text: "" });
      return;
    }
    if (t === "") return;
    const last = out[out.length - 1];
    if (kind === "text" && last?.kind === "text") last.text += t;
    else out.push({ kind, text: t });
  };
  const paragraphs = text.replace(/\r\n?/g, "\n").split(/\n\s*\n/);
  paragraphs.forEach((p, i) => {
    if (i > 0) push("paragraph", "");
    const line = p.replace(/\s*\n\s*/g, " ");
    const re = /`([^`\n]{1,200})`|\*\*([^*\n]{1,200})\*\*/g;
    let at = 0;
    for (let m = re.exec(line); m; m = re.exec(line)) {
      push("text", line.slice(at, m.index));
      if (m[1] !== undefined) push("code", m[1]);
      // Code inside emphasis ("**Who uses `X`?**") stays code, never literal backticks.
      else m[2]!.split(/`([^`\n]{1,200})`/).forEach((part, k) => push(k % 2 ? "code" : "strong", part));
      at = m.index + m[0].length;
    }
    push("text", line.slice(at));
  });
  if (out[out.length - 1]?.kind === "paragraph") out.pop();
  return out;
}

/** The text without its marks: what is spoken and what a plain caption shows. */
export function tourPlainText(text: string): string {
  return tourTextRuns(text)
    .map((r) => (r.kind === "paragraph" ? "\n\n" : r.text))
    .join("")
    .trim();
}

/** Words before a full stop that do not end a sentence: single letters and a few common abbreviations. */
const ABBREVIATION = /(?:^|[\s(])(?:\p{L}|Dr|Mr|Mrs|Ms|Nr|St|vs|ca|bzw|vgl|Abb|Fig)$/u;

/**
 * The sentences of a text, in order: spoken one by one (word boundary events are unreliable) and shown as
 * subtitles. A sentence ends at `.`, `!`, `?` or `…` followed by a space and an upper-case letter, a digit or a quote,
 * and at every paragraph. A full stop after a single letter ("z. B.", "J. Smith") or a few short abbreviations ("Dr.")
 * does not end one, nor does one followed by a lower-case word ("e.g. this").
 */
export function tourSentences(text: string): string[] {
  const out: string[] = [];
  for (const paragraph of tourPlainText(text).split(/\n\n/)) {
    const p = paragraph.trim();
    if (p === "") continue;
    const re = /[.!?…]+["'”’»)]?\s+(?=[\p{Lu}\p{N}"'“„«(`])/gu;
    let at = 0;
    for (let m = re.exec(p); m; m = re.exec(p)) {
      // "z. B. Text", "J. Smith", "Dr. Who": a single letter or a known short word before a full stop ends nothing.
      if (m[0].startsWith(".") && ABBREVIATION.test(p.slice(Math.max(0, m.index - 6), m.index))) continue;
      const end = m.index + m[0].trimEnd().length;
      out.push(p.slice(at, end).trim());
      at = m.index + m[0].length;
    }
    if (at < p.length) out.push(p.slice(at).trim());
  }
  return out.filter((s) => s !== "");
}

/**
 * How long a station stays without speech: its own `seconds`, else the reading time of its text (about 2.5 words a
 * second, plus 2 s for the flight to settle), between 4 and 60 s.
 */
export function stationSeconds(station: Pick<TourStation, "text" | "seconds">): number {
  if (station.seconds !== undefined) return station.seconds;
  const words = tourPlainText(station.text).split(/\s+/).filter(Boolean).length;
  return Math.round(Math.min(60, Math.max(4, words / 2.5 + 2)));
}

/**
 * The file name of a saved tour from what the agent or user calls it: lower case letters, digits and hyphens, at most
 * `TOUR_LIMITS.name` characters ("Onboarding: Billing" → "onboarding-billing"). Empty when nothing is left.
 */
export function tourFileName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\.tour\.json$|\.json$/, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, TOUR_LIMITS.name)
    .replace(/-+$/, "");
}

/** A sentence for the chat about a question the user asked at a station, for the clipboard of the window. */
export function tourQuestionSentence(station: number, of: number, agentTool = "codecivitas_look"): string {
  return `I asked a question at station ${station}/${of} of the tour in CodeCivitas; read it with ${agentTool}.`;
}

// ---------------------------------------------------------------------------------------------------------------
// Payloads of the view protocol (`codecivitas.ws/0.1`, messages `tour`, `tours`, `tour.control`, `tour.question`)

/**
 * `playing`: the station plays; the view advances by itself when its text is done. `paused`: it waits for "resume"
 * (`pausedBy` says why). `waiting`: the last station planned so far is done and the agent still plans more.
 * `ended`: done or stopped; "resume" or "go" plays again.
 */
export const TOUR_STATES = ["playing", "paused", "waiting", "ended"] as const;
export type TourPlayState = (typeof TOUR_STATES)[number];

/**
 * Why a tour is paused: the user moved in the city (`user`), clicked pause in the tour bar (`button`), the agent
 * paused it or showed a scene of its own (`agent`), the user asked a question (`question`), or no window was open to
 * show the station (`no-view`), or a person edits the tour in the window (`edit`: an edit, a station shown or a
 * saved tour opened in the editor). `button` and `edit` came later in protocol 0.1;
 * a view that does not know one reads it like `user`.
 */
export type TourPauseReason = "user" | "button" | "agent" | "question" | "no-view" | "edit";

/** A symbol a station rests on, resolved: the view links it (fly there, open the card). */
export interface TourSymbol {
  id: string;
  label: string;
  /** For a member: the ID of its type, so the window can say which type the user marks as understood. */
  type?: string;
}

export interface TourStationInfo {
  /** The station's own title, else its subject (the label of what it selects or frames), else "Overview". */
  title: string;
  /**
   * Set only when `title` is words CodeCivitas made itself ("Overview of Shop", not a name or the station's own
   * title): those words in other languages. Absent from older servers.
   */
  titles?: TourTitle[];
  /** In the tour's language and level; plain text with the marks of `tourTextRuns`. */
  text: string;
  texts?: TourText[];
  /** The evidence that resolves in the current model. */
  symbols: TourSymbol[];
  /** How long the station stays without speech (`stationSeconds`). */
  seconds: number;
  /** Outdated: the refs of the station that are gone from the model. */
  missing?: SymbolRef[];
  /** A detour the agent inserted to answer a question; not saved with the tour. */
  branch?: true;
}

/** A question the user asked at a station. `read`: the agent has it (look, or the answer to its `wait`). */
export interface TourQuestion {
  /** 0-based index of the station it was asked at. */
  station: number;
  text: string;
  /** ISO 8601. */
  at: string;
  read: boolean;
}

/** The tour running now, as every view sees it. */
export interface TourInfo {
  /** The title in other languages (`Tour.titles`). */
  titles?: TourTitle[];
  /** Changes with every new tour, so a view can tell a new tour from a step of the same one. */
  id: number;
  title: string;
  lang: string;
  level: TourLevel;
  origin: TourOrigin;
  author?: string;
  /** Who wrote the draft a person reviewed (`Tour.draftedBy`). Absent: none, or an older server. */
  draftedBy?: string;
  /** Name of the tour file in `.codecivitas/tours/` (without the ending) when it was started from one or saved. */
  file?: string;
  stations: TourStationInfo[];
  /** Stations planned in all; more than `stations.length` while the agent still plans (the bar shows "2/5"). */
  total: number;
  /** 0-based index of the current station. */
  index: number;
  state: TourPlayState;
  pausedBy?: TourPauseReason;
  /**
   * With `pausedBy: "agent"`: what the agent did. `show`: it showed a scene of its own (`codecivitas_show`), so the
   * tour waits under it; `pause`: it paused the tour (`do: "pause"`). Absent from older servers; read it as `pause`.
   */
  agentAction?: "show" | "pause";
  /** The latest question of the user, until the next tour. */
  question?: TourQuestion;
  /**
   * A person edited the tour in the window: `unsaved` while those changes are not in a file, `saved` once the
   * person saved them (`tour.save`). Absent: nobody edited it in the window since it started. Absent from older servers.
   */
  edited?: "unsaved" | "saved";
  /** When a person last saved it from the window (`Tour.updatedAt`, ISO 8601); absent when nobody did. */
  updatedAt?: string;
  /**
   * The tour's own file (`file`) is no longer what was read or saved here: `changed` on disk (a `git pull`,
   * another editor), or `removed`. Compared by the SHA-256 of its bytes, found when the server lists the saved tours or
   * when a save to that file is refused for it. A save to the file then needs `tour.save` with `overwrite`; opening it
   * again (`tour.edit` `open`) takes the version on disk. Absent: unchanged, no file, or an older server.
   */
  fileChanged?: "changed" | "removed";
  /**
   * What the user's own tour was made from, while it is held unsaved (`tour.edit` `new` with `madeFrom`): `walk`, a
   * walk along a path of the window taken over, so its texts are the window's words the person has
   * not read yet. Server state only, never written to the tour file; gone once the tour is saved. Absent: composed from
   * views, any other tour, or an older server.
   */
  madeFrom?: TourMadeFrom;
}

/** What the user's own unsaved tour was made from (`TourInfo.madeFrom`): a walk along a path taken over. */
export type TourMadeFrom = "walk";
export const TOUR_MADE_FROM: readonly TourMadeFrom[] = ["walk"];

/** A curated tour in `.codecivitas/tours/` of the solution, as the tour panel lists it. */
export interface TourFileInfo {
  /** File name without `.tour.json`; what `tour.control { action: "start", file }` takes. */
  name: string;
  title: string;
  /** The title in other languages (`Tour.titles`). Absent when the file has none, and from older servers. */
  titles?: TourTitle[];
  stations: number;
  /** Stations with a symbol the current model lacks; 0 while no model is loaded. */
  outdated: number;
  level: TourLevel;
  lang: string;
  origin: TourOrigin;
  /** Changes the check made while reading (fields left out or cut); 0 for a clean file. */
  problems: number;
  /** Who wrote or reviewed it (plain text from the file). Absent: the file names nobody, or an older server. */
  author?: string;
  /** Who wrote the draft a person reviewed (`Tour.draftedBy`). Absent: none, or an older server. */
  draftedBy?: string;
  /**
   * The check in words, as `codecivitas tours check` prints it: what reading changed (at most 5 of `problems`;
   * they never quote the file). Absent when there is nothing to say, and from older servers.
   */
  notes?: string[];
  /** The symbols of outdated stations the model lacks (at most 10). Absent when none, and from older servers. */
  missing?: SymbolRef[];
}

/**
 * A file in `.codecivitas/tours/` that cannot play: broken JSON, another schema, no station that can play. Listed
 * beside the tours (`tours` message, `broken`), so a team sees it in the window as `codecivitas tours check` does.
 */
export interface TourFileBroken {
  /** File name without `.tour.json`. */
  name: string;
  /** Why, in words that never quote the file. */
  problem: string;
}

/** What the window's tour bar can ask for. `start` takes `file`; `go` takes `index`. */
export const TOUR_ACTIONS = ["start", "next", "back", "go", "pause", "resume", "stop"] as const;
export type TourAction = (typeof TOUR_ACTIONS)[number];
