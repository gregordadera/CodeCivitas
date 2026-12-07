/**
 * The lens Path and the tours in the view app (`ViewApp`): which way is in front, a walk along it this window plays
 * itself (`local-tour.ts`), and the tour of the server with its saved and built-in tours.
 */

import {
  mergeScene,
  type Focus,
  type PathMode,
  type PathResult,
  type Scene,
  stationSceneFromView,
  type Tour,
  type TourEdit,
  type TourFileBroken,
  type TourFileInfo,
  type TourInfo,
  type TourSymbol,
  type TypeDetails,
  type ViewMessage,
} from "@codecivitas/core";
import { DEFAULT_PATH_VIEW, pathFor, pathWalkTour, shownWays, type PathView } from "../path.js";
import { LocalTour } from "../local-tour.js";
import { summaryOf } from "../type-facts.js";
import { MAX_REPORTED_IDS } from "./types.js";
import type { ViewAppHost } from "./host.js";

/** What this part reads and calls of the view app and its other parts (`host.ts`). */
export type WalksHost = Pick<
  ViewAppHost,
  | "bridge"
  | "byId"
  | "city"
  | "current"
  | "emit"
  | "idOf"
  | "labelOf"
  | "playLocal"
  | "renderer"
  | "repaint"
  | "requestDetails"
  | "togetherOn"
  | "updateStates"
  | "userAction"
>;

export class Walks {
  /**
   * What the lens Path shows besides the scene: which way is in front (for the answer it was chosen for; another answer
   * starts with the best way) and which station a walk shows. Settings of the view, not of the scene.
   */
  private pathWay: { way: number; for: PathResult | null } = { way: 0, for: null };
  private pathStation: number | null = null;
  /** A walk along a path this window plays itself ("Walk this path"). */
  readonly local: LocalTour;
  /** What the walk along a path was planned from, so a change of language can say it again. */
  private walk: { answer: PathResult | null; view: PathView; select: readonly string[]; path: Parameters<typeof pathWalkTour>[4]; focus: Focus | null } | null = null;
  /** The tour running now and the saved tours of the solution, as the server last sent them. */
  tourInfo: TourInfo | null = null;
  tourFileList: TourFileInfo[] = [];
  /** The built-in tours the server can make now (`tours.builtins`). */
  tourBuiltinList: TourFileInfo[] = [];
  tourBrokenList: TourFileBroken[] = [];

  constructor(private readonly host: WalksHost) {
    this.local = new LocalTour({
      publish: (info) => {
        // The station the walk shows carries "▶" in the lens; none once it ended or was taken away.
        const station = info && info.state !== "ended" ? info.index : null;
        if (station !== this.pathStation) {
          this.pathStation = station;
          if (this.host.current.lens === "path") {
            this.host.repaint();
            this.host.updateStates();
          }
        }
        this.host.emit({ type: "tour", tour: this.tour });
      },
      play: (scene, id, index) => this.host.playLocal(scene, id, index),
    });
  }

  /**
   * The tour running now (or ended): a walk along a path this window plays itself ("Walk this path"), else the tour
   * as the server holds it; null before the first tour.
   */
  get tour(): TourInfo | null {
    return this.local.info ?? this.tourInfo;
  }

  /** The tour on screen is a walk this window plays itself: no agent hears a question at its stations. */
  get localTour(): boolean {
    return this.local.active;
  }

  /** The curated tours in `.codecivitas/tours/` of the open solution, read and checked by the server. */
  get tourFiles(): readonly TourFileInfo[] {
    return this.tourFileList;
  }

  /** The built-in tours the server can make now, started like a saved one by their name. */
  get tourBuiltins(): readonly TourFileInfo[] {
    return this.tourBuiltinList;
  }

  /** The files in `.codecivitas/tours/` that cannot play, with the reason (empty from an older server). */
  get tourFilesBroken(): readonly TourFileBroken[] {
    return this.tourBrokenList;
  }

  /**
   * An edit of the tour of the server: the user's own in the editor of the panel Tours. Like the tour bar's
   * controls it is no navigation input; the server pauses a tour that plays for it.
   */
  editTour(edit: TourEdit): void {
    this.host.bridge.send({ type: "tour.edit", edit });
  }

  /** Saves the tour of the server: to its file (`name` absent) or as a new one; `reviewed` only from the user. */
  saveTour(options: { name?: string; reviewed: boolean; author?: string; overwrite?: boolean }): void {
    this.host.bridge.send({ type: "tour.save", reviewed: options.reviewed, ...(options.name ? { name: options.name } : {}), ...(options.author ? { author: options.author } : {}), ...(options.overwrite ? { overwrite: true } : {}) });
  }

  /** What this view shows now as the scene of a tour station ("use this view", `stationSceneFromView`). */
  stationSceneNow(): Scene {
    const inView = this.host.city ? this.host.renderer.inView().slice(0, MAX_REPORTED_IDS).map((i) => this.host.idOf(i)) : [];
    return stationSceneFromView(this.host.current, inView);
  }

  /**
   * A step of the tour bar or a question at a station. Tour controls and questions are no user input (contracts,
   * "Tours"): neither `userActiveAt` nor `lastActions` changes, so the server does not pause the tour for them.
   */
  sendTour(message: Extract<ViewMessage, { type: "tour.control" | "tour.question" }>): void {
    // A walk along a path is this window's own: its controls stay here. A saved tour started from the panel is the
    // server's, and replaces it.
    if (this.local.active && !(message.type === "tour.control" && message.action === "start")) {
      if (message.type === "tour.control") this.local.control(message.action, message.at, message.index, message.auto === true);
      else this.local.pause("question");
      return;
    }
    this.host.bridge.send(message);
  }

  /**
   * The answer of the lens Path for the scene (`pathOf` over the relations of the package): the gates without a
   * selection, else the question of `scene.path` or the one the selection implies; null without a full city. Computed
   * in the window, kept for the last few questions.
   */
  get pathAnswer(): PathResult | null {
    return pathFor(this.host.city, this.host.current.select, this.host.current.path, this.host.current.focus?.kinds);
  }

  /** Which way of the lens Path is in front, and which station a walk shows. */
  get pathView(): PathView {
    const r = this.pathAnswer;
    return { way: r !== null && r === this.pathWay.for ? this.pathWay.way : DEFAULT_PATH_VIEW.way, station: this.pathStation };
  }

  /**
   * The user asks another question of the lens Path (`gate`, `between`, `onward`; null: the one the selection
   * implies). It goes into the scene (`scene.path`), so the agent and `look` see it.
   */
  setPath(mode: PathMode | null): void {
    if ((mode ?? undefined) === this.host.current.path) return;
    this.host.current = mergeScene(this.host.current, { path: mode });
    this.host.repaint();
    this.host.updateStates();
    this.host.userAction("lens", this.host.current.lens);
  }

  /** Another way of the answer in front (the chips "Way 1 2 3"). A setting of the view. */
  setPathWay(way: number): void {
    const r = this.pathAnswer;
    const n = shownWays(r).length;
    if (n === 0) return;
    this.host.togetherOn = false;
    this.pathWay = { way: Math.max(0, Math.min(n - 1, Math.floor(way))), for: r };
    if (this.host.current.lens === "path") {
      this.host.repaint();
      this.host.updateStates();
    }
    this.host.emit({ type: "changed" });
  }

  /**
   * "Walk this path": the way in front as a tour this window plays itself, station by station with the tour bar
   * (`local-tour.ts`). False without a way to walk.
   */
  walkPath(): boolean {
    const walk = { answer: this.pathAnswer, view: this.pathView, select: this.host.current.select, path: this.host.current.path, focus: this.host.current.focus };
    const tour = pathWalkTour(this.host.city, walk.answer, walk.view, walk.select, walk.path, walk.focus, this.summaryOf);
    if (!tour) return false;
    this.walk = walk;
    this.local.start(tour, this.walkSymbol);
    // The stations whose summaries are not known yet: asked for once, a station says it when it comes.
    this.walkAsked.clear();
    for (const st of tour.stations) {
      const id = st.scene.camera?.frame[0];
      if (id && !this.summaries.has(id) && this.host.byId.has(id) && this.walkAsked.size < 16) {
        this.walkAsked.add(id);
        this.host.requestDetails(id);
      }
    }
    return true;
  }

  /**
   * Documentation summaries of the types whose details came, null where a type has none: the walk
   * along a path says them at its stations. Cleared with every new model.
   */
  readonly summaries = new Map<string, string | null>();

  /** Types a walk asked the details of, for their summaries. */
  readonly walkAsked = new Set<string>();

  private readonly summaryOf = (id: string): string | null => this.summaries.get(id) ?? null;

  noteSummary(d: TypeDetails | null | undefined): void {
    if (!d) return;
    const had = this.summaries.get(d.id);
    const now = summaryOf(d);
    this.summaries.set(d.id, now);
    // A walk that asked for it says the summary at its station from now on.
    if (this.walkAsked.delete(d.id) && now !== (had ?? null)) this.relocalizeWalk();
  }

  /**
   * The window speaks another language: a walk it plays itself says its stations in it at once, at the station it
   * is at (the walk is planned again from what it was planned from). A tour of the server keeps its words; the bar
   * picks a text in the language if the tour has one (`TourPlayback.relocalize`).
   */
  relocalizeWalk(): void {
    const w = this.walk;
    if (!w || !this.local.active) return;
    const tour = pathWalkTour(this.host.city, w.answer, w.view, w.select, w.path, w.focus, this.summaryOf);
    if (tour) this.local.retext(tour, this.walkSymbol);
  }

  /**
   * The walk along the path as it should become the user's own tour: planned again from what it
   * was planned from, in the window's language, with the documentation summaries of its stations. Summaries not known
   * yet are asked for (every station, not only the first 16 a walk asks for) and waited for up to `waitMs`; what has
   * not come by then is left out, as the walk leaves it out. Null without a walk of this window.
   */
  async walkForTour(waitMs = 3000): Promise<Tour | null> {
    const w = this.walk;
    if (!w || !this.local.active) return null;
    const planned = pathWalkTour(this.host.city, w.answer, w.view, w.select, w.path, w.focus, this.summaryOf);
    if (!planned) return null;
    for (const st of planned.stations) {
      const id = st.scene.camera?.frame[0];
      if (id && !this.summaries.has(id) && !this.walkAsked.has(id) && this.host.byId.has(id)) {
        this.walkAsked.add(id);
        this.host.requestDetails(id);
      }
    }
    const until = Date.now() + waitMs;
    const ids = planned.stations.map((st) => st.scene.camera?.frame[0]).filter((id): id is string => !!id);
    while (ids.some((id) => this.walkAsked.has(id)) && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
    // The walk may have ended meanwhile (a new city, a tour of the server).
    if (this.walk !== w || !this.local.active) return null;
    return pathWalkTour(this.host.city, w.answer, w.view, w.select, w.path, w.focus, this.summaryOf);
  }

  /**
   * The tour of the server, also while a walk of this window covers it (`tour` gives the walk then): a tour of the
   * user's with unsaved edits must not be replaced unseen.
   */
  get serverTour(): TourInfo | null {
    return this.tourInfo;
  }

  /**
   * A walk of this window is there (playing, paused or ended) and walks the question the lens Path asks now: the same
   * selection, question and way in front. The lens offers to take over only that walk, not one of another question.
   */
  get walkShown(): boolean {
    const w = this.walk;
    if (!w || !this.local.active || this.host.current.lens !== "path") return false;
    const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
    return same(w.select, this.host.current.select) && (w.path ?? null) === (this.host.current.path ?? null) && w.view.way === this.pathView.way;
  }

  /** Ends a walk of this window and takes it away: the tour of the server shows again. */
  endWalk(): void {
    this.local.clear();
  }

  private readonly walkSymbol =(ref: string): TourSymbol | null => {
    const i = this.host.byId.get(ref);
    return i === undefined ? null : { id: ref, label: this.host.labelOf(i) };
  };
}
