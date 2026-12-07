/**
 * `codecivitas tours check`: the words of the check of curated tours, as pure logic. `main.ts` reads the files
 * with the reader of the window (`checkTourFolder` of the server) and prints what this module makes of it.
 *
 * Every tour gets one line: OK, OUTDATED (stations whose symbols the model lacks, with their names), FORMAT (reading
 * changed the file: a field left out or cut) or BROKEN (it cannot play). A file the window does not list is IGNORED.
 * Any of these but OK is a problem: the command ends with exit code 1, so a pull request can be held up by it.
 * Nothing of a file is quoted but its title and the symbol names of its stations (`--json` also gives its author and
 * draft author as data, one line each, as the reader cut them). Translations written before their
 * station's text changed (`stale`) are named, never a problem.
 *
 * `--json` prints the same check as one object (`toursCheckJson`, stable field names, no null); `--github` prints the
 * lines and then GitHub Actions annotations (`::error file=…,line=…::…`, `toursCheckAnnotations`), on the line of the
 * station where it is known. The exit code is the same in every format.
 *
 * A model that carries no member data (an export without them, as the test model of the repository) cannot say
 * whether a member a station names is still there. Such members are named as not checked, with the reason, never as
 * outdated, and are no problem: the head line says the model has no member data, and the stations follow the tour.
 */

import { TOUR_FILE_SUFFIX, TOURS_DIR, type TourFileCheck } from "@codecivitas/core";

export interface ToursCheckInput {
  /** How the folder of the solution is named to the user (as typed, or "."). */
  shown: string;
  /** The tours folder is a link or not a folder. */
  link: boolean;
  files: readonly TourFileCheck[];
  unlisted: readonly string[];
  /**
   * The model checked against: how it is named and when it was analysed; null: none, so only the format was checked
   * (`why` says why).
   */
  model: { shown: string; analyzedAt?: string | undefined; types: number; file?: string | undefined; members?: boolean | undefined } | null;
  /** Why no model was used: none found, or it could not be read. */
  noModel?: string | undefined;
}

export interface ToursCheckOutput {
  lines: string[];
  /** Something is wrong: exit code 1. */
  failed: boolean;
}

/** A symbol name as printed: one line, at most 120 characters. */
function name(ref: string): string {
  // eslint-disable-next-line no-control-regex
  const line = ref.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, "?");
  return line.length > 120 ? `${line.slice(0, 119)}…` : line;
}

/** "1 station" / "2 stations". */
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "2026-11-28 05:15" in local time, as the server's `look` names times. */
export function localTime(iso: string): string {
  const d = new Date(iso);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** The last line: "The tour is OK.", "All 3 tours are OK.", "1 of 3 tours has problems.". */
function summaryLine(problems: number, total: number): string {
  if (problems === 0) return total === 1 ? "The tour is OK." : `All ${total} tours are OK.`;
  if (total === 1) return "The tour has problems.";
  return `${problems} of ${total} tours ${problems === 1 ? "has" : "have"} problems.`;
}

export function toursCheckText(input: ToursCheckInput): ToursCheckOutput {
  const lines: string[] = [];
  const where = `${input.shown === "." ? "" : `${input.shown.replace(/[\\/]+$/, "")}/`}${TOURS_DIR}`;
  if (input.link) {
    return { lines: [`BROKEN    ${where} is a link or not a folder; tours are read only from a plain folder there.`], failed: true };
  }
  if (input.files.length === 0 && input.unlisted.length === 0) {
    return { lines: [`No curated tours in ${where}.`], failed: false };
  }
  if (input.model) {
    // Local time, as `look` and the window name the time of an analysis.
    const when = input.model.analyzedAt && !Number.isNaN(Date.parse(input.model.analyzedAt)) ? ` of ${localTime(input.model.analyzedAt)}` : "";
    const noMembers = input.model.members === false ? " It has no member data, so members are not checked." : "";
    lines.push(`Checking ${count(input.files.length, "tour")} in ${where} against the analysis${when} (${count(input.model.types, "type")}, ${input.model.shown}).${noMembers}`);
  } else {
    lines.push(`Checking ${count(input.files.length, "tour")} in ${where}: the format only. ${input.noModel ?? "No model of this solution was found."}`);
    lines.push("  Outdated stations need a model: analyse the solution once (codecivitas <solution>), or pass --model <file>.");
  }
  let problems = 0;
  let stale = 0;
  let unchecked = 0;
  const width = Math.min(30, Math.max(8, ...input.files.map((f) => f.name.length)));
  for (const f of input.files) {
    const label = f.name.padEnd(width);
    // Translations written before the station's own text changed: named, never a problem.
    const staleLine = () => {
      const s = f.staleTexts ?? [];
      if (s.length === 0) return;
      stale += s.length;
      const list = s.slice(0, 6).map((t) => `station ${t.station} ${name(t.lang)}${t.level ? ` ${t.level}` : ""}`).join(", ");
      lines.push(`          ${"".padEnd(width)}  ${count(s.length, "translation")} to check (the station's text changed since): ${list}${s.length > 6 ? ` and ${s.length - 6} more` : ""}`);
    };
    // Members the model cannot answer for: named, never a problem.
    const uncheckedLine = () => {
      const u = f.unchecked ?? [];
      if (u.length === 0) return;
      unchecked += u.length;
      const list = u.slice(0, 6).map((x) => `station ${x.station}: ${x.members.slice(0, 3).map(name).join(", ")}${x.members.length > 3 ? ` and ${x.members.length - 3} more` : ""}`).join("; ");
      lines.push(`          ${"".padEnd(width)}  ${count(u.length, "station")} not checked, the model has no member data: ${list}${u.length > 6 ? `; and ${u.length - 6} more` : ""}`);
    };
    if (f.title === null) {
      problems++;
      // Why it cannot play first (the reader names it last), then what it corrected on the way.
      lines.push(`BROKEN    ${label}  ${brokenReason(f.problems)}`);
      for (const p of f.problems.slice(0, -1).slice(0, 3)) lines.push(`          ${"".padEnd(width)}  ${p}`);
      continue;
    }
    const head = `${label}  "${name(f.title)}" (${count(f.stations, "station")})`;
    if (f.ok) {
      lines.push(`OK        ${head}`);
      uncheckedLine();
      staleLine();
      continue;
    }
    problems++;
    if (f.outdated.length > 0) {
      lines.push(`OUTDATED  ${head}: ${count(f.outdated.length, "station")} ${f.outdated.length === 1 ? "names" : "name"} symbols the model lacks`);
      for (const o of f.outdated.slice(0, 10)) lines.push(`          ${"".padEnd(width)}  station ${o.station}: ${o.missing.slice(0, 5).map(name).join(", ")}${o.missing.length > 5 ? ` and ${o.missing.length - 5} more` : ""}`);
      if (f.outdated.length > 10) lines.push(`          ${"".padEnd(width)}  and ${f.outdated.length - 10} more stations`);
    }
    if (f.problems.length > 0) {
      lines.push(`FORMAT    ${head}: reading it changed ${count(f.problems.length, "thing")}`);
      for (const p of f.problems.slice(0, 5)) lines.push(`          ${"".padEnd(width)}  ${p}`);
      if (f.problems.length > 5) lines.push(`          ${"".padEnd(width)}  and ${f.problems.length - 5} more`);
    }
    uncheckedLine();
    staleLine();
  }
  for (const u of input.unlisted) {
    problems++;
    lines.push(`IGNORED   ${name(u)}: ${IGNORED_WHY}`);
  }
  const total = input.files.length + input.unlisted.length;
  const check = `${unchecked > 0 ? ` ${count(unchecked, "station")} not checked (no member data).` : ""}${stale > 0 ? ` ${count(stale, "translation")} to check.` : ""}`;
  lines.push(`${summaryLine(problems, total)}${check}`);
  return { lines, failed: problems > 0 };
}

const LISTED_NAME = `a name of letters, digits, ".", "_" and "-", at most 80, ending in ${TOUR_FILE_SUFFIX}`;
const IGNORED_WHY = `the window does not list it (${LISTED_NAME}).`;

// ---------------------------------------------------------------------------------------------------------------
// --json: the same check as one JSON object

/** The name of the format `--json` prints; its fields only grow (contract: "Tour", `tours check`). */
export const TOURS_CHECK_SCHEMA = "codecivitas.tours-check/0.1" as const;

/** What a tour got: the first of broken, outdated, format, ok that applies (the lists say all). */
export type TourCheckStatus = "ok" | "outdated" | "format" | "broken";

/** `codecivitas tours check --json`. No field is null: what does not apply is left out, lists are empty. */
export interface ToursCheckJson {
  schema: typeof TOURS_CHECK_SCHEMA;
  /** No tour has a problem: exit code 0. */
  ok: boolean;
  /** The tours folder as the command names it, with "/" ("src/.codecivitas/tours"). */
  folder: string;
  /** The tours folder is a link or not a folder; nothing in it was read. */
  link: boolean;
  /** What was checked: the symbols against a model, or the format only. */
  checked: "symbols" | "format";
  /**
   * The model checked against: the last analysis in the CodeCivitas home or the file named with --model. `members`:
   * whether it carries member data; without it members are not checked (`unchecked` of a tour).
   */
  model?: { from: "home" | "file"; file?: string; analyzedAt?: string; types: number; members: boolean };
  /** Why only the format was checked. */
  noModel?: string;
  tours: {
    /** File name without `.tour.json`. */
    name: string;
    /** The file, relative as `folder`. */
    file: string;
    status: TourCheckStatus;
    /** Absent when it cannot play. */
    title?: string;
    stations: number;
    /** What reading changed, or why it cannot play; never a quote of the file. */
    problems: string[];
    /** Stations (1-based) naming symbols the model lacks. */
    outdated: { station: number; missing: string[] }[];
    /** Stations (1-based) naming members the model cannot answer for (it has no member data); no problem. */
    unchecked: { station: number; members: string[] }[];
    /** Translations to check (the station's text changed since); no problem. */
    staleTexts: { station: number; lang: string; level?: string }[];
    /**
     * Who stands behind the words: `origin` (`agent`, `reviewed`, `generated`), `author` (the
     * reviewer when `reviewed`) and `draftedBy` (who wrote the draft a person reviewed). Absent when the tour cannot
     * play, or the file names nobody.
     */
    origin?: string;
    author?: string;
    draftedBy?: string;
  }[];
  /** Files ending in `.tour.json` the window does not list. */
  ignored: { file: string; reason: string }[];
  summary: { tours: number; problems: number; staleTexts: number; unchecked: number };
}

const statusOf = (f: TourFileCheck): TourCheckStatus => (f.title === null ? "broken" : f.outdated.length > 0 ? "outdated" : f.problems.length > 0 ? "format" : "ok");

/** The tours folder as named to the user, with "/" between the parts. */
export function toursFolderShown(shown: string): string {
  const base = shown === "." ? "" : `${shown.replace(/\\/g, "/").replace(/\/+$/, "")}/`;
  return `${base}${TOURS_DIR}`;
}

export function toursCheckJson(input: ToursCheckInput): ToursCheckJson {
  const folder = toursFolderShown(input.shown);
  const tours = input.files.map((f) => {
    const t: ToursCheckJson["tours"][number] = { name: f.name, file: `${folder}/${f.name}${TOUR_FILE_SUFFIX}`, status: statusOf(f), stations: f.stations, problems: [...f.problems], outdated: f.outdated.map((o) => ({ station: o.station, missing: [...o.missing] })), unchecked: (f.unchecked ?? []).map((u) => ({ station: u.station, members: [...u.members] })), staleTexts: (f.staleTexts ?? []).map((s) => ({ ...s })) };
    if (f.title !== null) t.title = f.title;
    if (f.origin) t.origin = f.origin;
    if (f.author) t.author = f.author;
    if (f.draftedBy) t.draftedBy = f.draftedBy;
    return t;
  });
  const ignored = input.unlisted.map((u) => ({ file: `${folder}/${u}`, reason: `The window does not list it: it needs ${LISTED_NAME}.` }));
  const problems = input.link ? 1 : tours.filter((t) => t.status !== "ok").length + ignored.length;
  const out: ToursCheckJson = {
    schema: TOURS_CHECK_SCHEMA,
    ok: problems === 0,
    folder,
    link: input.link,
    checked: input.model ? "symbols" : "format",
    tours,
    ignored,
    summary: { tours: tours.length + ignored.length, problems, staleTexts: tours.reduce((n, t) => n + t.staleTexts.length, 0), unchecked: tours.reduce((n, t) => n + t.unchecked.length, 0) },
  };
  if (input.model) {
    out.model = { from: input.model.file !== undefined ? "file" : "home", types: input.model.types, members: input.model.members !== false };
    if (input.model.file !== undefined) out.model.file = input.model.file;
    if (input.model.analyzedAt) out.model.analyzedAt = input.model.analyzedAt;
  } else out.noModel = input.noModel ?? "No model of this solution was found.";
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// --github: annotations for GitHub Actions

/** A value in a workflow command (`::error file=…::message`): %, CR and LF escaped, in a property also ":" and ",". */
const ghData = (s: string) => s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
const ghProp = (s: string) => ghData(s).replace(/:/g, "%3A").replace(/,/g, "%2C");

function annotation(level: "error" | "warning", message: string, props: { file?: string; line?: number; title: string }): string {
  const parts = [props.file !== undefined ? `file=${ghProp(props.file)}` : null, props.line !== undefined ? `line=${props.line}` : null, `title=${ghProp(props.title)}`].filter((p): p is string => p !== null);
  return `::${level} ${parts.join(",")}::${ghData(message)}`;
}

/**
 * The line each station of a tour file starts on (1-based, station 1 first), from the text of the file: where an
 * annotation points. Empty when the text has no list `stations` at the top. A small scanner, no parser: it only
 * follows strings, brackets and commas.
 */
export function tourStationLines(text: string): number[] {
  return tourFileLines(text).stations;
}

/**
 * `tourStationLines` and the line of each key at the top of the file ("schema", "stations", …; the last one where a
 * key comes twice, as `JSON.parse` takes it): where an annotation on a tour that cannot play points.
 */
export function tourFileLines(text: string): { stations: number[]; keys: Record<string, number> } {
  let out: number[] = [];
  const keys: Record<string, number> = {};
  let line = 1;
  let depth = 0;
  let key: string | null = null;
  let inStations = -1;
  let expect = false;
  const element = () => {
    if (inStations >= 0 && depth === inStations && expect) {
      out.push(line);
      expect = false;
    }
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === "\n") line++;
    else if (c === '"') {
      element();
      const startLine = line;
      let s = "";
      for (i++; i < text.length && text[i] !== '"'; i++) {
        if (text[i] === "\\") i++;
        else if (text[i] === "\n") line++;
        s += text[i] ?? "";
      }
      if (depth === 1) {
        key = s;
        keys[s] = startLine;
      }
    } else if (c === "{" || c === "[") {
      element();
      depth++;
      if (c === "[" && depth === 2 && key === "stations") {
        // A second "stations" counts as JSON.parse takes it: the last one.
        out = [];
        inStations = depth;
        expect = true;
      }
    } else if (c === "}" || c === "]") {
      if (c === "]" && depth === inStations) inStations = -1;
      depth--;
    } else if (c === ",") {
      if (depth === inStations) expect = true;
    } else if (!/\s|:/.test(c)) element();
  }
  return { stations: out, keys };
}

/** Why a tour cannot play: the reader names it last, after what it corrected on the way. */
function brokenReason(problems: readonly string[]): string {
  return problems[problems.length - 1] ?? "It cannot play.";
}

/**
 * The line a problem of a tour that cannot play points to, where the file tells: the place `JSON.parse` named, the
 * station named, else the key the reason is about ("schema", the stations), line 1 for a value that is no object.
 */
function brokenLine(p: string, at: { stations: readonly number[]; keys: Readonly<Record<string, number>> } | undefined): number | undefined {
  const exact = problemLine(p);
  if (exact !== undefined) return exact;
  if (!at) return undefined;
  const station = problemStation(p);
  if (station !== undefined) return at.stations[station - 1];
  if (/^Not a tour of\b/.test(p)) return at.keys.schema ?? 1;
  if (/^No station can play\b/.test(p)) return at.keys.stations ?? at.stations[0];
  if (/^A tour is a JSON object\b/.test(p)) return 1;
  return undefined;
}

/** "Station 3: …" at the start of a problem: the station it is about (1-based). */
const problemStation = (p: string) => Number(/^Station (\d+):/.exec(p)?.[1] ?? 0) || undefined;
/** "… at line 3, column 13" or "near line 3" in the problem of a broken file. */
const problemLine = (p: string) => Number(/\b(?:at|near) line (\d+)/.exec(p)?.[1] ?? 0) || undefined;

/**
 * The annotations of `--github`: an error for every problem (on the line of its station where that is known), a warning
 * for every translation to check. `folder`: the tours folder relative to the root of the repository (the working
 * folder of the workflow), with "/"; `lines`: `tourFileLines` (or `tourStationLines`) of each file by name, where the
 * file could be read; a tour that cannot play gets the line of its reason where the file tells.
 */
export function toursCheckAnnotations(input: ToursCheckInput, folder: string, lines: ReadonlyMap<string, readonly number[] | ReturnType<typeof tourFileLines>> = new Map()): string[] {
  const out: string[] = [];
  if (input.link) return [annotation("error", `${folder} is a link or not a folder; tours are read only from a plain folder there.`, { title: "CodeCivitas tours" })];
  for (const f of input.files) {
    const file = `${folder}/${f.name}${TOUR_FILE_SUFFIX}`;
    const known = lines.get(f.name);
    const scan = known === undefined ? undefined : Array.isArray(known) ? { stations: known as readonly number[], keys: {} } : (known as ReturnType<typeof tourFileLines>);
    const at = (station: number | undefined) => (station !== undefined ? scan?.stations[station - 1] : undefined);
    const where = (station: number | undefined) => {
      const line = at(station);
      return line !== undefined ? { file, line } : { file };
    };
    if (f.title === null) {
      const p = brokenReason(f.problems);
      const line = brokenLine(p, scan);
      out.push(annotation("error", `The tour cannot play: ${p}`, { ...(line !== undefined ? { file, line } : { file }), title: "Tour cannot play" }));
      continue;
    }
    for (const o of f.outdated) {
      out.push(annotation("error", `Station ${o.station} names symbols the model lacks: ${o.missing.slice(0, 10).map(name).join(", ")}${o.missing.length > 10 ? ` and ${o.missing.length - 10} more` : ""}.`, { ...where(o.station), title: "Outdated tour station" }));
    }
    for (const p of f.problems) out.push(annotation("error", `Reading the tour changed it: ${p}`, { ...where(problemStation(p)), title: "Tour format" }));
    for (const u of f.unchecked ?? []) {
      out.push(annotation("warning", `Station ${u.station}: the model has no member data, so ${u.members.slice(0, 10).map(name).join(", ")}${u.members.length > 10 ? ` and ${u.members.length - 10} more` : ""} ${u.members.length === 1 ? "is" : "are"} not checked.`, { ...where(u.station), title: "Members not checked" }));
    }
    for (const s of f.staleTexts ?? []) {
      out.push(annotation("warning", `Station ${s.station}: the ${s.lang}${s.level ? ` ${s.level}` : ""} translation was written before the station's text changed; check it.`, { ...where(s.station), title: "Translation to check" }));
    }
  }
  for (const u of input.unlisted) out.push(annotation("error", `${name(u)}: ${IGNORED_WHY}`, { file: `${folder}/${u}`, title: "Tour file ignored" }));
  return out;
}
