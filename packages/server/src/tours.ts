/**
 * The tour player of the server: holds the running tour, sends its stations to the window and
 * takes the window's tour bar, the agent's `codecivitas_tour` and the user's questions.
 *
 * - **The first station plays at once.** The agent may start with one station and add the rest while it plays; the
 *   view waits at the end of the stations planned so far (`waiting`) until the next one comes.
 * - **Every station is a scene** with origin "tour", sent through the hub like a scene of the agent and confirmed
 *   by the view. The `tour` message (stations, current one, state) goes out first, so the view knows the text when
 *   the scene arrives. The view starts the text once the camera has arrived and steps on by itself when it is done
 *   (`tour.control` with `auto`); the server never steps on by a clock, since only the view knows when speech ended.
 * - **The leading view paces.** Every window plays the tour bar, but the station's scene goes to the leading view only,
 *   so a following window starts its text later (when no scene came) and may speak at another pace. Its step counts
 *   only when the leading view does not play tours (`ViewCapabilities.tours` false: the stub, a widget without a tour
 *   bar), when it becomes the leading view, or when the leading view has not stepped on `FOLLOWER_STEP_MS` later (it
 *   is hidden and silent, or hangs). So a second window never cuts the leading one short, and a tour never hangs on a
 *   view that cannot step.
 * - **The human has priority.** A navigation input in the city (a new entry in `lastActions`) pauses the tour; resume
 *   plays the station again. A step the agent asks for less than `USER_PRIORITY_MS` after a user input is not sent:
 *   the tour pauses instead, like a scene of the agent becomes a suggestion. A scene the agent shows of its own pauses
 *   the tour too. The tour bar's own buttons are no user input.
 * - **Questions.** The user asks at a station (`tour.question`): the tour pauses, `look` gives the question to the
 *   agent (and every other tool result says that there is one), and `wait` returns at once. The agent answers with a
 *   detour (`branch`: stations inserted after the current one, not saved) and resumes.
 * - **Outdated stations.** Every symbol is checked against the model now shown, again with every new analysis; a
 *   station with a symbol that is gone plays with what is left and is marked.
 * - **A person edits and reviews.** The window edits the current tour (`tour.edit`: texts, titles, order, scenes
 *   from the view, new stations, title and level; `open` makes a saved tour the current one) and saves it (`tour.save`)
 *   to the file it came from or as a new one. Only that save can mark the tour `reviewed`; the agent's `save` always
 *   writes `agent`, and the agent's `add` to a reviewed tour makes it the agent's again. An edit pauses a tour that
 *   plays (`pausedBy` "edit"); `look` names that a person edited or reviewed it.
 * - **A file changed on disk is not overwritten unseen.** The hash of the bytes read or written is kept
 *   per file; a save that would replace the file checks it first, and the list of saved tours checks it too. A change
 *   (`git pull`, another editor) or a removal is told to every view (`fileChanged`); the person's save then needs
 *   `overwrite`, the agent's is refused.
 */

import { reason, reasonOf, withReason, type ReasonFields } from "./refusal.js";
import {
  applyTourEdit,
  checkTourSymbols,
  hasMemberData,
  leftOutRefs,
  memberRefOwner,
  readTourEdit,
  readTourStation,
  savedByPerson,
  tourByPerson,
  TourEditError,
  type TourEdit,
  type TourFileBroken,
  ROOT_ID,
  solutionName,
  stationScene,
  stationSeconds,
  TOUR_LEVELS,
  TOUR_LIMITS,
  TOUR_SCHEMA,
  TOURS_DIR,
  TOUR_FILE_SUFFIX,
  tourFileName,
  USER_PRIORITY_MS,
  cleanTourText,
  type Scene,
  type ServerMessage,
  type SymbolRef,
  type Tour,
  type TourFileInfo,
  type TourInfo,
  type TourLevel,
  type TourMadeFrom,
  type TourPauseReason,
  type TourPlayState,
  type TourQuestion,
  type TourStation,
  type TourRefFound,
  type TourStationCheck,
  type TourStationInfo,
  type TourTitle,
  type TourSymbol,
  type ViewState,
  tourIsForLand,
} from "@codecivitas/core";
import type { ShowOutcome, TourHooks, TourMessage, ViewHub } from "./hub.js";
import type { ModelStore } from "./store.js";
import { join } from "node:path";
import {
  findTourFile,
  listTourFiles,
  readTourFile,
  tourFileHash,
  TourFolderError,
  toursDirOf,
  writeTourFile,
} from "./tour-files.js";
import { tourLookLines } from "./tour-look.js";

/** What `codecivitas_tour` takes; checked here, so one wrong value gets a reason instead of a schema error. */
export interface TourInput {
  do: string;
  title?: string | undefined;
  level?: string | undefined;
  lang?: string | undefined;
  total?: number | undefined;
  stations?: unknown[] | undefined;
  /** Station number for `go`, 1-based as the agent counts. */
  n?: number | undefined;
  /** File name for `save`, or the saved tour `start` plays. */
  name?: string | undefined;
}

export interface TourResult {
  text: string;
  ok: boolean;
}

export interface TourPlayerOptions {
  hub: ViewHub;
  /** The folder of the solution now open, where `.codecivitas/tours/` lies; null when unknown. */
  solutionDir: () => string | null;
  /**
   * The name of the entry of the land open (`landNameOf`): a tour naming another land (`Tour.solutionName`) is not
   * listed nor played, and a tour saved here names this one. Absent or null: every tour of the folder, saved without it.
   */
  landName?: () => string | null;
  /** The text the agent reads about a shown scene (as after `codecivitas_show`). */
  report: (outcome: ShowOutcome) => string;
  /** Waits for the window the server has just opened, as `show` does. */
  windowStarting: () => Promise<void>;
  /** Display name of the agent connected over MCP, for `author`. */
  agent: () => string | null;
  /**
   * Null when the symbol index of the model shown is built (or no model is), else the end of its warm-up after the
   * load (`warmSymbolIndex` in short turns). The saved tours are checked against the model only then, unless a command
   * asks: a check builds the whole index in one block (L about 0.25 s), which the warm-up spreads out.
   */
  whenIndexed?: () => Promise<void> | null;
  /**
   * Built-in tours: made from the model shown each time they start, never files. `make` gives
   * the tour, or why it cannot be made now (then it is not listed).
   */
  builtinTours?: () => BuiltinTour[];
  /** The longest `wait` (ms). Default 50 s: below the 60 s many hosts allow a tool call. */
  waitMs?: number;
  /** How long the step of a following view waits for the leading one (ms). Default `FOLLOWER_STEP_MS`. */
  followerStepMs?: number;
  now?: () => number;
}

/** A tour CodeCivitas makes itself (`TourPlayerOptions.builtinTours`). */
export interface BuiltinTour {
  /** What starts it; never the name of a saved file (it has a colon). */
  name: string;
  make: () => Tour | string;
  /**
   * For a tour that needs work first: the agent starting it by name when `make` cannot give it
   * gets this answer, and the work starts (null: nothing to start; then `make`'s reason is given).
   */
  prepare?: () => string | null;
}

export const TOUR_WAIT_MS = 50_000;
/**
 * A following view finished the station before the leading one: its step counts when the leading view has not stepped
 * on this long after (module comment, "The leading view paces").
 */
export const FOLLOWER_STEP_MS = 8000;

/** The agent's `do` values (the window's are `TOUR_ACTIONS`). */
export const TOUR_DO = ["start", "add", "branch", "next", "back", "go", "pause", "resume", "stop", "status", "wait", "save"] as const;

/** Who asked for a station: the agent, the user at the tour bar, the view's own step, the agent's answer to a question. */
type By = "agent" | "user" | "auto" | "answer";

interface Run {
  id: number;
  tour: Tour;
  /** Per station: a detour of the agent (`branch`), not saved. */
  branch: boolean[];
  /** The file it was started from or saved as. */
  file?: string;
  /** A file this run wrote: saving again under that name replaces it. */
  wrote?: string;
  /** The tour was read from a saved file (not planned by the agent in this run). */
  loaded?: true;
  total: number;
  index: number;
  state: TourPlayState;
  pausedBy?: TourPauseReason;
  /** With `pausedBy` "agent": a scene of its own (`show`) or the pause of the tour (`pause`). */
  agentAction?: "show" | "pause";
  question?: TourQuestion;
  checks: TourStationCheck[];
  /** The newest user action seen (view clock, ms); a newer one is a navigation input. */
  lastActionAt: number;
  /** A person edited it in the window: not saved yet, or saved (`TourInfo.edited`). */
  edited?: "unsaved" | "saved";
  /**
   * The hash of the bytes of each file this run read or wrote (`tourBytesHash`), by file name: a save that would replace
   * one checks that the file is still what it was here (`TourInfo.fileChanged`).
   */
  hashes: Map<string, string>;
  /** The own file (`file`) is no longer what was read or written here. */
  fileChanged?: "changed" | "removed";
  /** What the person's own tour was made from, until it is saved (`TourInfo.madeFrom`, never in the file). */
  madeFrom?: TourMadeFrom;
}

class TourError extends Error {}
/** No tour to edit or save (`error` code `no-tour`). */
class NoTourError extends TourError {}
/** No solution folder to save in (`error` code `no-solution`). */
class NoSolutionError extends TourError {}

export class TourPlayer {
  private run: Run | null = null;
  private nextId = 1;
  /** Counts the stations sent; an older acknowledgement does not change the state of a newer step. */
  private playNo = 0;
  private files: TourFileInfo[] = [];
  /** The built-in tours that can be made now. */
  private builtinFiles: TourFileInfo[] = [];
  /** Files in the tours folder that cannot play, listed beside the tours. */
  private broken: TourFileBroken[] = [];
  /** The warm-up of the index a passive refresh of the saved tours waits for (`whenIndexed`), and the last one that ended. */
  private filesAfter: Promise<void> | null = null;
  private filesAfterEnded: Promise<void> | null = null;
  private waiters: ((why: string) => void)[] = [];
  /** The step a following view asked for at the end of a station, held for the leading view (`FOLLOWER_STEP_MS`). */
  private closed = false;
  private heldStep: { viewId: string; run: number; at: number; played: number; timer: NodeJS.Timeout } | null = null;
  readonly hooks: TourHooks;

  constructor(private readonly options: TourPlayerOptions) {
    this.hooks = {
      messages: () => {
        this.refreshFiles(false, true);
        return [{ type: "tour", tour: this.info }, this.toursMessage()];
      },
      handle: (message, viewId, reply) => this.handle(message, reply, viewId),
      viewState: (state) => this.viewState(state),
      modelChanged: () => this.modelChanged(),
      playing: () => this.playing(),
      leadChanged: (viewId) => {
        // The view that asked for the step leads now (the leading one went): its step counts. After the turn: a lead
        // taken by a navigation input pauses the tour first, and then nothing steps on.
        if (this.heldStep?.viewId === viewId) queueMicrotask(() => this.heldStep?.viewId === viewId && this.takeHeldStep());
      },
    };
  }

  private get hub(): ViewHub {
    return this.options.hub;
  }

  private get store(): ModelStore | null {
    return this.hub.modelStore;
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  // --- state for the views -------------------------------------------------------------------------------------

  /** The tour as every view sees it; null before the first tour. */
  get info(): TourInfo | null {
    const run = this.run;
    if (!run) return null;
    const t = run.tour;
    const info: TourInfo = {
      id: run.id,
      title: t.title,
      lang: t.lang,
      level: t.level,
      origin: t.origin,
      stations: t.stations.map((s, i) => this.stationInfo(s, run.checks[i]!, run.branch[i]!)),
      total: Math.max(run.total, t.stations.length),
      index: run.index,
      state: run.state,
    };
    if (t.titles) info.titles = t.titles.map((x) => ({ ...x }));
    if (t.author) info.author = t.author;
    if (t.draftedBy) info.draftedBy = t.draftedBy;
    if (run.file) info.file = run.file;
    if (run.state === "paused" && run.pausedBy) {
      info.pausedBy = run.pausedBy;
      if (run.pausedBy === "agent" && run.agentAction) info.agentAction = run.agentAction;
    }
    if (run.question) info.question = { ...run.question };
    if (run.edited) info.edited = run.edited;
    if (t.updatedAt) info.updatedAt = t.updatedAt;
    if (run.file && run.fileChanged) info.fileChanged = run.fileChanged;
    if (run.madeFrom) info.madeFrom = run.madeFrom;
    return info;
  }

  /** The `tours` message: the saved tours, and the files that cannot play when there are any. */
  private toursMessage(): ServerMessage {
    return { type: "tours", tours: this.files, ...(this.broken.length > 0 ? { broken: this.broken } : {}), ...(this.builtinFiles.length > 0 ? { builtins: this.builtinFiles } : {}) };
  }

  /** The question of the user the agent has not read yet. */
  get unreadQuestion(): TourQuestion | null {
    const q = this.run?.question;
    return q && !q.read ? q : null;
  }

  private stationInfo(s: TourStation, check: TourStationCheck, branch: boolean): TourStationInfo {
    const missing = leftOutRefs(check);
    const symbols: TourSymbol[] = [];
    for (const ref of s.symbols ?? []) if (!missing.has(ref)) symbols.push(...this.symbolsOf(ref));
    const subject = s.title === undefined ? this.subject(s, missing) : null;
    const info: TourStationInfo = { title: s.title ?? subject!.title, text: s.text, symbols: symbols.slice(0, TOUR_LIMITS.symbols), seconds: stationSeconds(s) };
    if (subject?.titles) info.titles = subject.titles;
    if (s.texts) info.texts = s.texts.map((x) => ({ ...x }));
    if (check.missing.length > 0) info.missing = [...check.missing];
    if (branch) info.branch = true;
    return info;
  }

  /** The IDs and names a ref stands for (a namespace stands for one per project); the ref itself without a model. */
  private symbolsOf(ref: SymbolRef): TourSymbol[] {
    const store = this.store;
    if (!store) return [{ id: ref, label: ref }];
    const member = store.resolveMember(ref);
    if (member) {
      const type = store.memberTypeId(member);
      return [{ id: member, label: store.describeOpen(member).split(" = ")[0]!, ...(type ? { type } : {}) }];
    }
    const r = store.index.resolve(ref);
    return r.ok ? r.ids.slice(0, 5).map((id) => ({ id, label: store.label(id) })) : [];
  }

  /**
   * What a station is about: its selection, else what it frames, else its code, else its evidence. A station that
   * selects nothing, frames the whole city (`camera.frame: []`) and opens no code is an overview, whatever its
   * evidence names: "Overview of <solution>".
   */
  private subject(s: TourStation, missing: ReadonlySet<SymbolRef>): { title: string; titles?: TourTitle[] } {
    const selected = (s.scene.select ?? []).filter((r) => !missing.has(r));
    if (selected.length === 0 && s.scene.camera?.frame.length === 0 && !s.scene.open) return this.overviewTitle();
    const first = [...selected, ...(s.scene.camera?.frame ?? []), ...(s.scene.open ? [s.scene.open.symbol] : []), ...(s.symbols ?? [])].find((r) => !missing.has(r));
    if (!first) return this.overviewTitle();
    // A name of the model: the same in every language.
    return { title: this.clip(this.symbolsOf(first)[0]?.label ?? first) };
  }

  /**
   * "Overview of Shop" with the name of the land (the solution); "Overview" without a model or a solution name. Words
   * of CodeCivitas, so the window has them in German too.
   */
  private overviewTitle(): { title: string; titles: TourTitle[] } {
    const land = this.store?.label(ROOT_ID);
    const named = land && land !== ROOT_ID && land !== solutionName("") ? land : null;
    return {
      title: named ? this.clip(`Overview of ${named}`) : "Overview",
      titles: [{ lang: "de", title: named ? this.clip(`Überblick über ${named}`) : "Überblick" }],
    };
  }

  private clip(label: string): string {
    return label.length > TOUR_LIMITS.stationTitle ? `${label.slice(0, TOUR_LIMITS.stationTitle - 1)}…` : label;
  }

  /**
   * The station that plays now, for a view that attaches meanwhile (`TourHooks.playing`): its scene and where it is in
   * the tour. Nothing changes here: the tour stays at this station and plays on in the new view.
   */
  private playing(): { scene: Scene; tour: { id: number; index: number }; played: number } | null {
    const run = this.run;
    const station = run?.state === "playing" ? run.tour.stations[run.index] : undefined;
    if (!run || !station) return null;
    return { scene: this.sceneOf(station, leftOutRefs(run.checks[run.index]!)), tour: { id: run.id, index: run.index }, played: this.playNo };
  }

  /** The view's own step at the end of station `at`: at once from the leading view, else held (`FOLLOWER_STEP_MS`). */
  private autoStep(viewId: string | undefined, at: number): Promise<unknown> | null {
    const run = this.run!;
    const lead = this.hub.lead;
    if (viewId === undefined || !lead || lead.id === viewId || lead.capabilities.tours === false) return this.step("auto", at);
    if (this.heldStep?.run === run.id && this.heldStep.at === at && this.heldStep.played === this.playNo) return null;
    this.dropHeldStep();
    const timer = setTimeout(() => this.takeHeldStep(), this.options.followerStepMs ?? FOLLOWER_STEP_MS);
    timer.unref();
    this.heldStep = { viewId, run: run.id, at, played: this.playNo, timer };
    return null;
  }

  /** The held step of a following view, if the tour still plays the station it finished. */
  private takeHeldStep(): void {
    const held = this.heldStep;
    this.dropHeldStep();
    const run = this.run;
    if (!held || !run || run.id !== held.run || run.state !== "playing" || run.index !== held.at || this.playNo !== held.played) return;
    void this.step("auto", held.at).catch(() => {});
  }

  private dropHeldStep(): void {
    if (this.heldStep) clearTimeout(this.heldStep.timer);
    this.heldStep = null;
  }

  private publish(): void {
    this.hub.publish({ type: "tour", tour: this.info });
  }

  private wake(why: string): void {
    for (const w of this.waiters.splice(0)) w(why);
  }

  /**
   * Does a ref name something in the model now shown (exactly; an ambiguous name does not)? True without a model.
   * "unchecked": a member of a type the model has, while the model carries no member data (`hasMemberData`).
   */
  private exists = (ref: SymbolRef): TourRefFound => {
    const store = this.store;
    if (!store) return true;
    // The index first: the warm-up after the load built it; a member needs the lookups of the store (L: 0.2 s once).
    if (store.index.resolve(ref).ok || store.resolveMember(ref) !== null) return true;
    if (hasMemberData(store.model)) return false;
    const type = (nameOrId: string): string | null => {
      const r = store.index.resolve(nameOrId);
      return r.ok && r.ids.length === 1 && store.typeName(r.ids[0]!) != null ? r.ids[0]! : null;
    };
    return memberRefOwner(ref, type) !== null ? "unchecked" : false;
  };

  private check(stations: readonly TourStation[]): TourStationCheck[] {
    return checkTourSymbols(stations, this.store ? this.exists : null);
  }

  /**
   * The scene a station plays (`stationScene`) as the hub can show it: the camera frames buildings, districts and
   * cities, so a member among the evidence or in the frame is left out of it (its type stands in the selection or the
   * code panel opens at it).
   */
  private sceneOf(station: TourStation, missing: ReadonlySet<SymbolRef> = new Set()): Scene {
    const scene = stationScene(station, missing);
    const store = this.store;
    if (!scene.camera || !store) return scene;
    const frame = scene.camera.frame.filter((r) => store.index.resolve(r).ok);
    if (frame.length === scene.camera.frame.length) return scene;
    if (frame.length === 0 && !station.scene.camera) {
      const { camera: _dropped, ...rest } = scene;
      return rest;
    }
    return { ...scene, camera: { ...scene.camera, frame } };
  }

  // --- the curated tours ------------------------------------------------------------------------------------------

  /**
   * Reads the list of saved tours again; sends it when it changed (and `send`). `passive`: no command asked (a new
   * model, a view that attaches): while the index of a new model still warms up, the stations are checked once it is
   * built (the count of outdated ones stays as it was until then), so a saved tour does not build it in one block.
   * The tours CodeCivitas makes itself wait for it too: the list of them is made by making them,
   * which over a large model took 45 ms of the turn that shows the city, twice.
   */
  private refreshFiles(send = true, passive = false): void {
    const dir = this.options.solutionDir();
    const list: TourFileInfo[] = [];
    const broken: TourFileBroken[] = [];
    // A warm-up that ended is not waited for again (one stopped early ends without the index): the check builds it.
    const asked = passive && this.store ? (this.options.whenIndexed?.() ?? null) : null;
    const later = asked !== this.filesAfterEnded ? asked : null;
    if (later && this.filesAfter !== later) {
      this.filesAfter = later;
      void later.then(() => {
        this.filesAfterEnded = later;
        if (this.filesAfter !== later) return;
        this.filesAfter = null;
        this.refreshFiles(true, true);
      });
    }
    // The own file of the current tour, as read now: changed on disk since it was read or written here?
    let own: string | null | undefined;
    if (dir) {
      for (const f of listTourFiles(dir)) {
        const { tour, problems, hash } = readTourFile(f.path);
        if (this.run?.file === f.name) own = hash ?? tourFileHash(f.path);
        if (!tour) {
          broken.push({ name: f.name, problem: problems[0] ?? "It cannot play." });
          continue;
        }
        // A tour of another land of this folder (world contract B-1, 3.4) is that land's.
        if (!tourIsForLand(tour, this.landName())) continue;
        const before = this.files.find((x) => x.name === f.name);
        // While the index warms up, the counts stay as they were (see above).
        const checks = this.store && !later ? this.check(tour.stations) : null;
        const outdated = !this.store ? 0 : checks ? checks.filter((c) => c.missing.length > 0).length : (before?.outdated ?? 0);
        const missing = !this.store ? [] : checks ? [...new Set(checks.flatMap((c) => c.missing))].slice(0, 10) : (before?.missing ?? []);
        const info: TourFileInfo = { name: f.name, title: tour.title, stations: tour.stations.length, outdated, level: tour.level, lang: tour.lang, origin: tour.origin, problems: problems.length };
        if (tour.titles) info.titles = tour.titles;
        if (tour.author) info.author = tour.author;
        if (tour.draftedBy) info.draftedBy = tour.draftedBy;
        if (problems.length > 0) info.notes = problems.slice(0, 5);
        if (missing.length > 0) info.missing = missing;
        list.push(info);
      }
    }
    const builtins = later ? this.builtinFiles : this.builtinInfos();
    const changed = JSON.stringify(list) !== JSON.stringify(this.files) || JSON.stringify(broken) !== JSON.stringify(this.broken) || JSON.stringify(builtins) !== JSON.stringify(this.builtinFiles);
    this.files = list;
    this.broken = broken;
    this.builtinFiles = builtins;
    if (changed && send) this.hub.publish(this.toursMessage());
    if (dir) this.noteDisk(own === undefined ? null : own);
  }

  /**
   * Compares the own file of the current tour with what was read or written here: `hash` is the file as it is now
   * (null: gone). Says so to every view when that changed (`TourInfo.fileChanged`).
   */
  private noteDisk(hash: string | null): void {
    const run = this.run;
    const known = run?.file ? run.hashes.get(run.file) : undefined;
    if (!run || known === undefined) return;
    const now = hash === null ? "removed" : hash !== known ? "changed" : undefined;
    if (now === run.fileChanged) return;
    if (now) run.fileChanged = now;
    else delete run.fileChanged;
    this.publish();
  }

  /**
   * Before a save replaces `file`: is it still what this run read or wrote? Not when it changed or went on disk; then
   * every view hears it (`fileChanged`) and the save is refused with `why`, unless `overwrite`. A file this run never
   * read or wrote is not checked (the callers allow no such replacement).
   */
  private checkDisk(run: Run, dir: string, file: string, overwrite: boolean, why: (kind: "changed" | "removed") => string, reasons = false): void {
    const known = run.hashes.get(file);
    if (known === undefined) return;
    const hash = tourFileHash(join(toursDirOf(dir), `${file}${TOUR_FILE_SUFFIX}`));
    const kind = hash === null ? "removed" : hash !== known ? "changed" : null;
    if (run.file === file) {
      if (kind) run.fileChanged = kind;
      else delete run.fileChanged;
    }
    if (!kind || overwrite) return;
    this.publish();
    const error = new TourError(why(kind));
    throw reasons ? withReason(error, kind === "changed" ? "tour-disk-changed" : "tour-disk-removed", { file: `${TOURS_DIR}/${file}${TOUR_FILE_SUFFIX}` }) : error;
  }

  /** The built-in tours that can be made now, as the list shows them. */
  private builtinInfos(): TourFileInfo[] {
    const out: TourFileInfo[] = [];
    for (const b of this.options.builtinTours?.() ?? []) {
      const tour = b.make();
      if (typeof tour === "string") continue;
      const info: TourFileInfo = { name: b.name, title: tour.title, stations: tour.stations.length, outdated: 0, level: tour.level, lang: tour.lang, origin: tour.origin, problems: 0 };
      // Its title in the other languages, as for a saved tour: a view that does not know the name
      // of a built-in tour shows it in its language too.
      if (tour.titles) info.titles = tour.titles.map((x) => ({ ...x }));
      out.push(info);
    }
    return out;
  }

  /** What a built-in tour gives now (null: no built-in tour has that name). Throws `TourError` when it cannot be made. */
  private builtin(name: string): Tour | null {
    const b = (this.options.builtinTours?.() ?? []).find((x) => x.name === name.trim().toLowerCase());
    if (!b) return null;
    const tour = b.make();
    if (typeof tour === "string") throw new TourError(tour);
    return tour;
  }

  /** A tour CodeCivitas made on the user's request (the callers of a symbol): it takes the place of the current one. */
  playMade(tour: Tour): void {
    if (this.closed) return;
    this.newRun(tour, undefined, tour.stations.length);
    void this.play(0, "user").catch(() => {});
  }

  /** The signals of a built-in tour changed (a coverage file read): the list says again what can be made. */
  builtinsChanged(): void {
    // In a turn of its own (the coverage was just written to every window), and passive: the coverage of a new model is
    // told in the turn that shows it, before its index is built.
    setImmediate(() => {
      if (!this.closed) this.refreshFiles(true, true);
    });
  }

  /** The built-in tours that can be made now. */
  get builtins(): readonly TourFileInfo[] {
    return this.builtinFiles;
  }

  /** The name of the entry of the land open (`TourPlayerOptions.landName`); null when unknown. */
  private landName(): string | null {
    return this.options.landName?.() ?? null;
  }

  /** A tour as CodeCivitas saves it: naming the land open, when it knows one (`Tour.solutionName`). */
  private forLand(tour: Tour): Tour {
    const land = this.landName();
    return land === null ? tour : { ...tour, solutionName: land };
  }

  /** The saved tours as listed now (read again). */
  tourFiles(): TourFileInfo[] {
    this.refreshFiles();
    return this.files;
  }

  private loadFile(name: string): { tour: Tour; file: string; problems: string[]; hash?: string } {
    const dir = this.options.solutionDir();
    if (!dir) throw withReason(new TourError("No solution folder is known, so there are no saved tours."), "tour-list-no-folder");
    // The name as saved ("Onboarding Plus" was saved as onboarding-plus), or the file's own name.
    const f = findTourFile(dir, name) ?? (tourFileName(name) !== "" ? findTourFile(dir, tourFileName(name)) : null);
    if (!f) {
      const names = listTourFiles(dir).map((x) => x.name);
      const saved = names.slice(0, 10).join(", ");
      throw withReason(new TourError(`No saved tour "${name}" in ${TOURS_DIR}.${names.length > 0 ? ` Saved: ${saved}.` : ""}`), "tour-unknown", { name, ...(names.length > 0 ? { saved } : {}) });
    }
    const { tour, problems, hash } = readTourFile(f.path);
    if (!tour) throw new TourError(`The tour file ${f.name}${TOUR_FILE_SUFFIX} cannot play: ${problems.slice(0, 3).join(" ")}`);
    if (!tourIsForLand(tour, this.landName())) {
      throw new TourError(`The tour file ${f.name}${TOUR_FILE_SUFFIX} is for another land of this folder (${JSON.stringify(tour.solutionName)}): open that one to play it.`);
    }
    return { tour, file: f.name, problems, ...(hash ? { hash } : {}) };
  }

  // --- events ------------------------------------------------------------------------------------------------------

  private modelChanged(): void {
    const run = this.run;
    if (run) {
      run.checks = this.check(run.tour.stations);
      // Labels and IDs of the evidence may have changed with the model: send the tour again in any case.
      this.publish();
    }
    this.refreshFiles(true, true);
  }

  /** A view reported its state: a new navigation input of the user pauses a tour that plays or waits. */
  private viewState(state: ViewState): void {
    const run = this.run;
    if (!run) return;
    const newest = newestAction(state);
    if (newest <= run.lastActionAt) return;
    run.lastActionAt = newest;
    if (run.state !== "playing" && run.state !== "waiting") return;
    this.pause("user");
  }

  /** The agent showed a scene of its own (`codecivitas_show`): a playing tour pauses, so it does not move on under it. */
  agentShowed(): void {
    if (this.run?.state === "playing" || this.run?.state === "waiting") this.pause("agent", "show");
  }

  /** The user jumped from their editor into the city (`codecivitas show`): a playing tour pauses, as when they move. */
  userJumped(): void {
    if (this.run?.state === "playing" || this.run?.state === "waiting") this.pause("user");
  }

  private pause(by: TourPauseReason, agentAction?: "show" | "pause"): void {
    const run = this.run!;
    this.dropHeldStep();
    run.state = "paused";
    run.pausedBy = by;
    if (by === "agent") run.agentAction = agentAction ?? "pause";
    else delete run.agentAction;
    this.publish();
    this.wake("paused");
  }

  /** The user worked in the leading view less than `USER_PRIORITY_MS` ago. */
  private userBusy(): boolean {
    const at = this.hub.lead?.state?.userActiveAt ?? 0;
    return at > 0 && this.now() - at < USER_PRIORITY_MS;
  }

  // --- playing ---------------------------------------------------------------------------------------------------

  /**
   * Plays station `index`: the tour first, then the scene. A step the agent asks for while the user works is not sent;
   * the tour pauses instead. Returns the view's answer, or "held".
   */
  private async play(index: number, by: By): Promise<ShowOutcome | "held"> {
    const run = this.run!;
    this.dropHeldStep();
    run.index = index;
    if (by === "agent" && this.userBusy()) {
      this.pause("user");
      return "held";
    }
    run.state = "playing";
    delete run.pausedBy;
    this.publish();
    const token = ++this.playNo;
    const station = run.tour.stations[index]!;
    const outcome = await this.hub.show(this.sceneOf(station, leftOutRefs(run.checks[index]!)), "tour", undefined, { id: run.id, index });
    if (token !== this.playNo || this.run !== run || run.state !== "playing") return outcome;
    if (outcome.kind === "no-view") this.pause("no-view");
    else if (outcome.kind === "ack" && outcome.report.status === "suggested") this.pause("user");
    return outcome;
  }

  /** One station on, or the end: `waiting` while the agent still plans, else `ended`. */
  private async step(by: By, from = this.run!.index): Promise<ShowOutcome | "held" | "end"> {
    const run = this.run!;
    this.dropHeldStep();
    if (from + 1 < run.tour.stations.length) return this.play(from + 1, by);
    run.index = Math.min(from, run.tour.stations.length - 1);
    run.state = run.tour.stations.length < run.total ? "waiting" : "ended";
    delete run.pausedBy;
    this.publish();
    this.wake(run.state);
    return "end";
  }

  /** A new current tour; `file` and `hash`: the saved tour it was read from and the hash of the bytes read. */
  private newRun(tour: Tour, file: string | undefined, total: number, hash?: string): Run {
    this.wake("replaced");
    const run: Run = {
      hashes: new Map(file && hash ? [[file, hash]] : []),
      id: this.nextId++,
      tour,
      branch: tour.stations.map(() => false),
      total: Math.min(TOUR_LIMITS.stations, Math.max(total, tour.stations.length)),
      index: 0,
      state: "paused",
      checks: this.check(tour.stations),
      // What the user did before the tour does not pause it; every action after the newest one known now does.
      lastActionAt: newestAction(this.hub.lead?.state),
    };
    if (file) run.file = file;
    this.run = run;
    return run;
  }

  // --- the window's tour bar ------------------------------------------------------------------------------------------

  private handle(message: TourMessage, reply: (m: ServerMessage) => void, viewId?: string): void {
    const requestId = typeof message.requestId === "string" ? message.requestId : undefined;
    const refuse = (code: string, text: string, why: ReasonFields = {}) => reply({ type: "error", ...(requestId ? { requestId } : {}), code, message: text, ...why });
    const done = (p: Promise<unknown>) => void p.catch((e) => refuse("internal", (e as Error).message));
    if (message.type === "tour.question") {
      const run = this.run;
      if (!run) return refuse("no-tour", "No tour is running.", reason("tour-not-running"));
      const text = typeof message.text === "string" ? cleanTourText(message.text.replace(/\s+/g, " "), TOUR_LIMITS.question) : "";
      if (text === "") return refuse("bad-tour", "The question is empty.", reason("tour-question-empty"));
      run.question = { station: run.index, text, at: new Date(this.now()).toISOString(), read: false };
      this.pause("question");
      this.wake("question");
      return;
    }
    if (message.type === "tour.edit") {
      try {
        const shown = this.edit(message.edit);
        if (shown) done(shown);
      } catch (e) {
        if (e instanceof TourEditError || e instanceof TourError) return refuse(e instanceof NoTourError ? "no-tour" : "bad-tour", e.message, reasonOf(e));
        throw e;
      }
      return;
    }
    if (message.type === "tour.save") {
      try {
        const saved = this.saveByPerson(message);
        reply({ type: "tour.saved", ...(requestId ? { requestId } : {}), file: saved.file, origin: saved.origin });
        this.publish();
        this.refreshFiles();
      } catch (e) {
        if (e instanceof TourError) return refuse(e instanceof NoTourError ? "no-tour" : e instanceof NoSolutionError ? "no-solution" : "bad-tour", e.message, reasonOf(e));
        throw e;
      }
      return;
    }
    const action = message.action;
    if (action === "start") {
      if (typeof message.file !== "string") return refuse("bad-tour", "start needs file: a name from tours.");
      try {
        const made = this.builtin(message.file);
        if (made) this.newRun(made, undefined, made.stations.length);
        else {
          const { tour, file, hash } = this.loadFile(message.file);
          this.newRun(tour, file, tour.stations.length, hash);
        }
      } catch (e) {
        return refuse(e instanceof TourError ? "bad-tour" : "internal", (e as Error).message, reasonOf(e));
      }
      return done(this.play(0, "user"));
    }
    const run = this.run;
    if (!run) return refuse("no-tour", "No tour is running.", reason("tour-not-running"));
    const at = Number.isInteger(message.at) && message.at! >= 0 && message.at! < run.tour.stations.length ? message.at! : run.index;
    switch (action) {
      case "next":
        // The view's own step counts only while the tour plays at the station it finished.
        if (message.auto === true) {
          if (run.state !== "playing" || run.index !== at) return;
          const stepped = this.autoStep(viewId, at);
          return stepped ? done(stepped) : undefined;
        }
        return done(this.step("user", at));
      case "back":
        return done(this.play(Math.max(0, at - 1), "user"));
      case "go": {
        const index = message.index;
        if (!Number.isInteger(index) || index! < 0 || index! >= run.tour.stations.length) return refuse("bad-tour", `go needs index 0 to ${run.tour.stations.length - 1}.`);
        return done(this.play(index!, "user"));
      }
      case "pause":
        if (run.state === "playing" || run.state === "waiting") this.pause("button");
        return;
      case "resume":
        return done(this.play(run.index, "user"));
      case "stop":
        run.state = "ended";
        delete run.pausedBy;
        this.publish();
        this.wake("ended");
        return;
      default:
        return refuse("bad-tour", `Unknown tour action "${String(action)}".`);
    }
  }

  // --- editing in the window ------------------------------------------------------------------------------------------

  /**
   * An edit of the window (`tour.edit`). Returns the showing of a station's scene when the edit shows one (`open`,
   * `show`), else null. Throws `TourEditError` or `TourError` with the reason.
   */
  private edit(raw: unknown): Promise<unknown> | null {
    const edit: TourEdit = readTourEdit(raw);
    if (edit.op === "open") {
      // A built-in tour opens as made now; a person's save of it needs a name of its own.
      const made = this.builtin(edit.file);
      if (made) {
        this.newRun(made, undefined, made.stations.length);
        return this.showStation(0);
      }
      const { tour, file, hash } = this.loadFile(edit.file);
      const run = this.newRun(tour, file, tour.stations.length, hash);
      run.loaded = true;
      return this.showStation(0);
    }
    if (edit.op === "new") {
      // A tour a person starts in the window: held here, unsaved, until the person saves it.
      const run = this.newRun(tourByPerson(edit, new Date(this.now())), undefined, 1);
      run.edited = "unsaved";
      // A walk taken over: its editor asks to read the texts first, also after a reload.
      if (edit.madeFrom) run.madeFrom = edit.madeFrom;
      return this.showStation(0);
    }
    const run = this.run;
    if (!run) throw withReason(new NoTourError("No tour is running: open a saved tour to edit it."), "tour-edit-none");
    if (edit.op === "show") {
      if (edit.index >= run.tour.stations.length) throw withReason(new TourEditError(`There is no station ${edit.index + 1}; the tour has ${run.tour.stations.length}.`), "tour-no-station", { station: edit.index + 1, total: run.tour.stations.length });
      return this.showStation(edit.index);
    }
    const next = applyTourEdit({ tour: run.tour, branch: run.branch, index: run.index, total: run.total }, edit);
    run.tour = next.tour;
    run.branch = next.branch;
    run.index = next.index;
    run.total = next.total;
    // A new station is the one the user works on next; the view shows its scene already (it was taken from there).
    if (edit.op === "add") run.index = edit.after === undefined ? run.tour.stations.length - 1 : Math.min(edit.after + 1, run.tour.stations.length - 1);
    run.checks = this.check(run.tour.stations);
    run.edited = "unsaved";
    // Editing while it plays: the tour waits for the person who edits it.
    // A paused tour says it waits for the editing now, unless a question of the user waits (that stays in view).
    if (run.state === "playing" || run.state === "waiting" || (run.state === "paused" && run.pausedBy !== "question" && run.pausedBy !== "edit")) this.pause("edit");
    else this.publish();
    return null;
  }

  /** Shows station `index` of the current tour without playing its text: the tour is paused there, for the editor. */
  private showStation(index: number): Promise<ShowOutcome> {
    const run = this.run!;
    this.dropHeldStep();
    run.index = index;
    run.state = "paused";
    run.pausedBy = "edit";
    delete run.agentAction;
    this.publish();
    this.wake("paused");
    // A step played before must not change the state of this showing.
    ++this.playNo;
    return this.hub.show(this.sceneOf(run.tour.stations[index]!, leftOutRefs(run.checks[index]!)), "tour", undefined, { id: run.id, index });
  }

  /**
   * The save of the window (`tour.save`): to the file the tour came from or was saved as, or as a new file. Only here a
   * tour becomes `reviewed` (`savedByPerson`). Detours are left out; type IDs become qualified names (`fileStation`).
   */
  private saveByPerson(message: { name?: unknown; reviewed?: unknown; author?: unknown; overwrite?: unknown }): { file: string; origin: Tour["origin"] } {
    const run = this.run;
    if (!run) throw withReason(new NoTourError("No tour is running, so there is nothing to save."), "tour-save-none");
    const dir = this.options.solutionDir();
    if (!dir) throw withReason(new NoSolutionError("No solution folder is known: open the solution (.sln/.slnx) to save tours with it."), "tour-save-no-folder");
    const named = typeof message.name === "string" && message.name.trim() !== "";
    let file: string;
    let replace: boolean;
    if (named) {
      file = tourFileName(message.name as string);
      if (file === "") throw withReason(new TourError("The name needs letters or digits, e.g. onboarding."), "tour-name-empty");
      // The name of the tour's own file: that file is replaced, under the spelling it has on disk.
      const own = run.file !== undefined && run.file.toLowerCase() === file;
      if (own) file = run.file!;
      replace = own;
    } else {
      if (!run.file) throw withReason(new TourError("This tour has no file yet: give it a name to save it as a new file."), "tour-no-file");
      file = run.file;
      replace = true;
    }
    const stations = run.tour.stations.filter((_, i) => !run.branch[i]).map((s) => this.fileStation(s));
    if (stations.length === 0) throw withReason(new TourError("The tour has no stations to save (detours of the agent are not saved)."), "tour-no-stations");
    const tour = this.forLand(savedByPerson({ ...run.tour, stations }, { reviewed: message.reviewed === true, author: message.author, now: new Date(this.now()) }));
    // The own file changed on disk since it was read or saved here (a pull, another editor): the person decides.
    if (replace) {
      this.checkDisk(run, dir, file, message.overwrite === true, (kind) =>
        kind === "changed"
          ? `${TOURS_DIR}/${file}${TOUR_FILE_SUFFIX} changed on disk since it was opened here (for example by git pull). Overwrite it with this version, open it again to take the version on disk (the edits here are lost), or save as a new file.`
          : `${TOURS_DIR}/${file}${TOUR_FILE_SUFFIX} was removed on disk since it was opened here. Save it again to write it back, or save as a new file.`,
        true,
      );
    }
    let written: { hash: string };
    try {
      written = writeTourFile(dir, file, tour, replace);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") throw withReason(new TourError(`A saved tour "${file}" exists already; choose another name.`), "tour-name-taken", { name: file });
      if (e instanceof TourFolderError) throw new TourError(e.message);
      throw e;
    }
    const { stations: _saved, ...head } = tour;
    const { author: _author, draftedBy: _drafted, ...kept } = run.tour;
    run.tour = { ...kept, ...head, stations: run.tour.stations };
    run.file = file;
    run.hashes.set(file, written.hash);
    delete run.fileChanged;
    run.loaded = true;
    run.edited = "saved";
    // Saved: the person has made it theirs; what it was made from is not kept (not in the file either).
    delete run.madeFrom;
    return { file, origin: tour.origin };
  }

  // --- the agent's codecivitas_tour ---------------------------------------------------------------------------------

  /** Reads the agent's stations; refuses all of them with the first reason when one cannot play or names nothing. */
  private stations(raw: unknown, first: number): TourStation[] {
    if (!Array.isArray(raw) || raw.length === 0) throw new TourError('stations is missing: a list of { text, scene, symbols }, scene with the fields of codecivitas_show.');
    const out: TourStation[] = [];
    raw.forEach((r, i) => {
      const problems: string[] = [];
      const station = readTourStation(r, first + i, problems);
      if (!station) throw new TourError(problems.join(" "));
      // A wrong name is a mistake of the agent: say so now, with candidates, as show does. The camera frames buildings,
      // districts and cities (a member stands in for its type there): a frame ref that names neither is refused, not
      // left out of the station's scene.
      const store = this.store;
      const wrong = store ? (station.scene.camera?.frame ?? []).filter((r) => !store.index.resolve(r).ok && store.resolveMember(r) === null) : [];
      const resolved = this.hub.resolveScene(wrong.length > 0 ? { camera: { frame: wrong } } : this.sceneOf(station));
      if (!resolved.ok) throw new TourError(`Station ${first + i}: ${resolved.message}${resolved.candidates?.length ? ` Candidates: ${resolved.candidates.join(", ")}` : ""}`);
      const gone = (station.symbols ?? []).filter((s) => !this.exists(s));
      if (gone.length > 0) {
        const hits = this.store?.search(gone[0]!, 5).map((h) => h.qualifiedName) ?? [];
        throw new TourError(`Station ${first + i}: symbols "${gone.join('", "')}" not found.${hits.length > 0 ? ` Candidates: ${hits.join(", ")}` : ""}`);
      }
      out.push(station);
    });
    return out;
  }

  private stationLine(outcome: ShowOutcome | "held" | "end", index: number): string {
    const run = this.run!;
    const where = `station ${index + 1}/${Math.max(run.total, run.tour.stations.length)}`;
    if (outcome === "held") return `The user is working in the window, so ${where} waits: the tour is paused until the user resumes it (or call resume later).`;
    if (outcome === "end") return run.state === "waiting" ? `The window waits at the end of station ${index + 1}: add the next station.` : "The tour has ended.";
    return `${where[0]!.toUpperCase()}${where.slice(1)}: ${this.options.report(outcome)}`;
  }

  private status(): string {
    const lines = tourLookLines(this.info, this.files, this.now(), this.hub.lead?.capabilities.speech, this.builtinFiles);
    return lines.length > 0 ? lines.join("\n") : "No tour is running and none is saved for this solution.";
  }

  /** `look`: the tour lines; a question of the user counts as read once given. */
  lookLines(): string[] {
    this.refreshFiles();
    const lines = tourLookLines(this.info, this.files, this.now(), this.hub.lead?.capabilities.speech, this.builtinFiles);
    this.markRead();
    return lines;
  }

  private markRead(): void {
    const q = this.run?.question;
    if (q && !q.read) {
      q.read = true;
      this.publish();
    }
  }

  async tool(input: TourInput): Promise<TourResult> {
    try {
      return { text: await this.toolText(input), ok: true };
    } catch (e) {
      if (e instanceof TourError) return { text: e.message, ok: false };
      throw e;
    }
  }

  private async toolText(input: TourInput): Promise<string> {
    const what = input.do;
    if (what === "start") return this.start(input);
    if (what === "status") {
      this.refreshFiles();
      const text = this.status();
      this.markRead();
      return text;
    }
    const run = this.run;
    if (!run) throw new TourError('No tour is running: start one with do "start", a title and stations (or the name of a saved tour).');
    switch (what) {
      case "add": {
        const total = plannedTotal(input.total);
        const room = TOUR_LIMITS.stations - run.tour.stations.length;
        if (room <= 0) throw new TourError(`A tour has at most ${TOUR_LIMITS.stations} stations.`);
        const added = this.stations(input.stations, run.tour.stations.length + 1).slice(0, room);
        run.tour.stations.push(...added);
        run.branch.push(...added.map(() => false));
        // Stations of the agent in a reviewed tour: its wording is no longer all checked by a person.
        this.ownedByAgent(run);
        run.checks = this.check(run.tour.stations);
        run.total = Math.min(TOUR_LIMITS.stations, Math.max(run.total, run.tour.stations.length, total ?? 0));
        const from = run.tour.stations.length - added.length;
        const head = `Added station${added.length === 1 ? ` ${from + 1}` : `s ${from + 1} to ${run.tour.stations.length}`} of ${run.total}.`;
        if (run.state === "waiting") return `${head} ${this.stationLine(await this.play(from, "agent"), from)}`;
        this.publish();
        return `${head} Now at station ${run.index + 1}, ${run.state}.`;
      }
      case "branch": {
        const room = TOUR_LIMITS.stations - run.tour.stations.length;
        if (room <= 0) throw new TourError(`A tour has at most ${TOUR_LIMITS.stations} stations.`);
        const detour = this.stations(input.stations, run.index + 2).slice(0, room);
        const at = run.index + 1;
        run.tour.stations.splice(at, 0, ...detour);
        run.branch.splice(at, 0, ...detour.map(() => true));
        run.checks = this.check(run.tour.stations);
        run.total = Math.min(TOUR_LIMITS.stations, run.total + detour.length);
        if (run.question) run.question.read = true;
        // The answer to the user's own question: shown at once, as a scene the user asked for.
        const outcome = await this.play(at, "answer");
        const goesOn = run.state === "playing" ? "it plays now, and the tour goes on after it by itself (no resume needed)" : "the tour goes on after it";
        return `Detour of ${detour.length} station${detour.length === 1 ? "" : "s"} after station ${at}; ${goesOn}. ${this.stationLine(outcome, at)}`;
      }
      case "next":
        return this.stationLine(await this.step("agent"), run.index);
      case "back":
        return this.stationLine(await this.play(Math.max(0, run.index - 1), "agent"), run.index);
      case "go": {
        const n = input.n;
        if (!Number.isInteger(n) || n! < 1 || n! > run.tour.stations.length) throw new TourError(`go needs n from 1 to ${run.tour.stations.length}.`);
        return this.stationLine(await this.play(n! - 1, "agent"), n! - 1);
      }
      case "pause":
        if (run.state === "playing" || run.state === "waiting") this.pause("agent");
        return `Paused at station ${run.index + 1}.`;
      case "resume":
        // A tour that plays (after a branch, which plays its detour at once) goes on by itself: starting the station
        // again would cut its text off.
        if (run.state === "playing") {
          // The title as the window shows it: the one given, else the subject of the station.
          const info = this.info;
          const s = info?.stations[run.index];
          return `The tour plays already: station ${run.index + 1}/${info?.total ?? run.tour.stations.length}${s ? ` "${s.title}"` : ""}${s?.branch ? " (your detour)" : ""}; the window moves on by itself when the text is done.`;
        }
        if (run.state === "waiting") return `The window waits at the end of station ${run.index + 1}: add the next station.`;
        return this.stationLine(await this.play(run.index, "agent"), run.index);
      case "stop":
        run.state = "ended";
        delete run.pausedBy;
        this.publish();
        this.wake("ended");
        return "Tour stopped.";
      case "wait":
        return this.wait();
      case "save":
        return this.save(input.name);
      default:
        throw new TourError(`Unknown do "${String(what)}": ${TOUR_DO.join(", ")}.`);
    }
  }

  private async start(input: TourInput): Promise<string> {
    plannedTotal(input.total);
    let tour: Tour;
    let file: string | undefined;
    let hash: string | undefined;
    let note = "";
    const builtin = input.stations === undefined && typeof input.name === "string" ? (this.options.builtinTours?.() ?? []).find((x) => x.name === (input.name as string).trim().toLowerCase()) : undefined;
    if (builtin?.prepare && typeof builtin.make() === "string") {
      const preparing = builtin.prepare();
      if (preparing !== null) return preparing;
    }
    const made = input.stations === undefined && typeof input.name === "string" ? this.builtin(input.name) : null;
    if (made) tour = made;
    else if (input.stations === undefined && typeof input.name === "string") {
      const loaded = this.loadFile(input.name);
      tour = loaded.tour;
      file = loaded.file;
      hash = loaded.hash;
      if (loaded.problems.length > 0) note = ` The file needed ${loaded.problems.length} correction${loaded.problems.length === 1 ? "" : "s"}: ${loaded.problems.slice(0, 2).join(" ")}`;
    } else {
      const title = typeof input.title === "string" ? cleanTourText(input.title.replace(/\s+/g, " "), TOUR_LIMITS.title) : "";
      if (title === "") throw new TourError("start needs a title (or the name of a saved tour).");
      const level = input.level === undefined ? "developer" : input.level;
      if (!(TOUR_LEVELS as readonly string[]).includes(level)) throw new TourError(`level must be ${TOUR_LEVELS.join(", ")}.`);
      const lang = input.lang ?? "en";
      if (!/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/.test(lang)) throw new TourError('lang must be a language tag such as "en" or "de".');
      const stations = this.stations(input.stations, 1).slice(0, TOUR_LIMITS.stations);
      tour = { schema: TOUR_SCHEMA, title, lang, level: level as TourLevel, origin: "agent", createdAt: new Date(this.now()).toISOString(), stations };
      const agent = this.options.agent();
      if (agent) tour.author = agent;
    }
    const run = this.newRun(tour, file, plannedTotal(input.total) ?? tour.stations.length, hash);
    if (file) run.loaded = true;
    await this.options.windowStarting();
    const outcome = await this.play(0, "agent");
    const more = run.total > tour.stations.length ? ` Add stations ${tour.stations.length + 1} to ${run.total} with do "add"; the window waits at the end of the last one it has.` : "";
    const outdated = run.checks.filter((c) => c.missing.length > 0).length;
    const unchecked = run.checks.filter((c) => (c.unchecked?.length ?? 0) > 0).length;
    const stale =
      (outdated > 0 ? ` ${outdated} outdated station${outdated === 1 ? "" : "s"}: symbols gone from the model; look names them.` : "") +
      (unchecked > 0 ? ` ${unchecked} station${unchecked === 1 ? " names" : "s name"} members the model has no data for (an analysis without members): ${unchecked === 1 ? "it plays" : "they play"} without those members; not outdated.` : "");
    return `Tour "${tour.title}" started with ${tour.stations.length} of ${run.total} stations. ${this.stationLine(outcome, 0)}${more}${stale}${note}`;
  }

  /**
   * Returns at once when a question waits, the tour needs stations or has ended; else when one of these happens or
   * the user pauses, at most after `waitMs`.
   */
  private async wait(): Promise<string> {
    const run = this.run!;
    // After close nobody wakes a waiter: it answers at once.
    let woken = this.closed || this.unreadQuestion !== null || run.state === "waiting" || run.state === "ended";
    if (!woken) {
      woken = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => {
          this.waiters = this.waiters.filter((w) => w !== wake);
          resolve(false);
        }, this.options.waitMs ?? TOUR_WAIT_MS);
        const wake = () => {
          clearTimeout(timer);
          resolve(true);
        };
        this.waiters.push(wake);
      });
    }
    const text = this.status();
    this.markRead();
    return woken ? text : `${text}\nNothing new yet; call wait again to stay with the tour.`;
  }

  private async save(name: string | undefined): Promise<string> {
    const run = this.run!;
    const file = typeof name === "string" ? tourFileName(name) : "";
    if (file === "") throw new TourError("save needs a name, e.g. onboarding (letters, digits and hyphens).");
    const dir = this.options.solutionDir();
    if (!dir) throw new TourError("No solution folder is known: open the solution (.sln/.slnx) to save tours with it.");
    const stations = run.tour.stations.filter((_, i) => !run.branch[i]).map((s) => this.fileStation(s));
    if (stations.length === 0) throw new TourError("The tour has no stations to save.");
    // The agent writes the file: its wording counts as unchecked (origin "agent") and the agent as its author, also for a
    // tour read from a reviewed file. Under the name of the file this run wrote, or the one it was started from unless a
    // person reviewed that one, the file is replaced (after a change on disk the way out is to
    // start it by name, then save); a reviewed file the agent only read stays as it is; under another name a new file
    // is written, and another tour's file is never replaced.
    const fileOrigin = (f: string) => readTourFile(join(toursDirOf(dir), `${f}${TOUR_FILE_SUFFIX}`)).tour?.origin;
    const started = run.file !== undefined && run.file.toLowerCase() === file.toLowerCase();
    const reviewed = started && run.wrote !== run.file && fileOrigin(run.file!) === "reviewed";
    const own = started && (run.wrote === run.file || (run.hashes.has(run.file!) && !reviewed));
    if (reviewed) throw new TourError(`${TOURS_DIR}/${run.file}${TOUR_FILE_SUFFIX} holds the tour as a person reviewed it, so the agent does not replace it: save under another name (the person can take it over in the window).`);
    const target = own ? run.file! : file;
    // The agent's own draft now: a draft author of an earlier review (`draftedBy`) is no longer what the file says.
    const { author: _author, draftedBy: _drafted, updatedAt: _updated, ...rest } = run.tour;
    const agent = this.options.agent();
    const tour: Tour = this.forLand({
      ...rest,
      origin: "agent",
      ...(agent ? { author: agent } : {}),
      stations,
      createdAt: (!run.loaded || own) && run.tour.createdAt ? run.tour.createdAt : new Date(this.now()).toISOString(),
    });
    const replace = own;
    // The file changed on disk since it was read or saved here (a pull, a person's editor): never replaced without a word.
    if (replace) {
      const shown = `${TOURS_DIR}/${target}${TOUR_FILE_SUFFIX}`;
      try {
        this.checkDisk(run, dir, target, false, (kind) =>
          kind === "changed"
            ? `${shown} changed on disk since it was read or saved here (for example by git pull), so it is not replaced. Start it by name (do "start", name "${target}") to read the version on disk, then save under "${target}" to replace it (unless a person reviewed that version); or save under another name.`
            : `${shown} was removed on disk since it was read or saved here (for example by git pull), so nothing was written. Save again to write it anew under "${target}", or save under another name.`,
        );
      } catch (e) {
        // Removed: the next save writes a new file of that name (it replaces nobody's version).
        if (tourFileHash(join(toursDirOf(dir), `${target}${TOUR_FILE_SUFFIX}`)) === null) {
          run.hashes.delete(target);
          if (run.wrote === target) delete run.wrote;
        }
        throw e;
      }
    }
    let written: { hash: string };
    try {
      written = writeTourFile(dir, target, tour, replace);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") {
        throw new TourError(
          fileOrigin(file) === "reviewed"
            ? `A saved tour "${file}", reviewed by a person, exists already: choose another name.`
            : `A saved tour "${file}" exists already: choose another name, or start that tour by name first (do "start", name "${file}") to change it.`,
        );
      }
      throw e;
    }
    run.wrote = target;
    run.file = target;
    run.hashes.set(target, written.hash);
    delete run.fileChanged;
    // The tour shown is the one in the file now: the agent's, unchecked (a review of a person before is gone with it).
    this.ownedByAgent(run);
    this.publish();
    this.refreshFiles();
    return `${replace ? "Replaced" : "Saved as"} ${TOURS_DIR}/${target}${TOUR_FILE_SUFFIX} in the solution folder: ${stations.length} stations${stations.length < run.tour.stations.length ? " (your detours left out)" : ""}. Its wording is marked unchecked until a person reviews it (origin "reviewed").`;
  }

  /**
   * The agent changed or saved the tour: it is the agent's, unchecked wording, with the agent as its author and no
   * draft author of an earlier review (`draftedBy`; the agent never sets it).
   */
  private ownedByAgent(run: Run): void {
    // Not the person's own tour any more: what it was made from goes with that.
    delete run.madeFrom;
    if (run.tour.origin === "agent") return;
    const { author: _author, draftedBy: _drafted, ...rest } = run.tour;
    const agent = this.options.agent();
    run.tour = { ...rest, origin: "agent", ...(agent ? { author: agent } : {}) };
  }

  /**
   * A station as a file keeps it: type IDs become qualified names and project IDs (`p:…`) project names, each only where
   * the name finds the same one again (a type of the same qualified name in another project keeps the ID). Namespace
   * and member IDs stay: a namespace name stands for that namespace in every project, a member name is not unique.
   */
  private fileStation(s: TourStation): TourStation {
    const store = this.store;
    const ref = (r: SymbolRef): SymbolRef => {
      const name = store?.typeName(r) ?? (r.startsWith("p:") ? store?.index.label(r) : undefined);
      if (!store || !name) return r;
      const back = store.index.resolve(name);
      return back.ok && back.ids.length === 1 && back.ids[0] === r ? name : r;
    };
    const scene: Scene = { ...s.scene };
    if (scene.select) scene.select = scene.select.map(ref);
    if (scene.camera) scene.camera = { ...scene.camera, frame: scene.camera.frame.map(ref) };
    if (scene.open) scene.open = { ...scene.open, symbol: ref(scene.open.symbol) };
    if (scene.marks) scene.marks = scene.marks.map((m) => ({ ...m, at: ref(m.at) }));
    const out: TourStation = { ...s, scene };
    if (s.symbols) out.symbols = [...new Set(s.symbols.map(ref))];
    return out;
  }

  close(): void {
    this.closed = true;
    this.dropHeldStep();
    this.wake("closed");
  }
}

/** The newest user action of a view state (view clock, ms); 0 without one. */
function newestAction(state: ViewState | null | undefined): number {
  const actions = Array.isArray(state?.lastActions) ? state.lastActions : [];
  return actions.reduce((m, a) => Math.max(m, typeof a?.at === "number" && Number.isFinite(a.at) ? a.at : 0), 0);
}

/** `total` of start and add: absent, or a whole number of stations from 1 on (more than the limit counts as the limit). */
function plannedTotal(total: unknown): number | undefined {
  if (total === undefined) return undefined;
  if (!Number.isInteger(total) || (total as number) < 1) throw new TourError(`total must be a whole number of stations, 1 to ${TOUR_LIMITS.stations}.`);
  return Math.min(TOUR_LIMITS.stations, total as number);
}
