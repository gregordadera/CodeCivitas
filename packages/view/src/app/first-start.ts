/**
 * First start: what the view does by itself between the open window and the standing city.
 *
 *   building land   →   the model arrives   →   first flight         →   overview
 *   camera turns        buildings grow          three captions from
 *   "analysis running"  city by city            this code base
 *
 * Flow control only, without DOM and without three.js. The renderer is driven through `grow`, `orbit` and
 * `frame`; the shell reads `phase`, `analysis`, `caption` and `hint` and renders them. Runs in Node tests with a
 * fake renderer and fake timers.
 *
 * Rules:
 * - **The user has the controls.** Any input ends the turning and a running first flight. A flight that is due
 *   less than `USER_PRIORITY_MS` after an input does not start; a hint offers it instead.
 * - **Claude's scenes come before the first flight.** `sceneArrived` ends a running flight and cancels a pending
 *   one. The flight itself is no user input, so it never turns a scene into a suggestion.
 * - **Where next.** When the first flight ends, finished or skipped, a card offers search, the relations lens and a
 *   question for Claude. It shows once ever (`WELCOME_KEY`) and goes with the next input or a scene from Claude.
 * - **Once per solution.** The first flight runs when a solution is opened for the first time (remembered in
 *   `env.storage`) and again on `replay()`. The second time the city stands at once.
 * - **Reload.** When the model of the shown city is written again, only new buildings grow.
 * - **One flight.** With motion the stations pass into each other as somebody would fly them: the camera leaves a
 *   station out of its slow turn, rises over a long way and comes to rest at the next (`render/flight-path.ts`); a
 *   long way takes longer than a short one (`FLIGHT_MS` up to `FLIGHT_LONG_MS`).
 * - **Reduced motion.** No growing, no turning; each station appears with a short cross-fade (`fade`) and its
 *   caption: the place changes, nothing flies.
 * - **Hidden tab.** Nothing waits for an animation frame: growth ends on a timer, flights have a time limit,
 *   and the first flight waits until the page is visible, because nobody would see it.
 * - **Sound on request.** The flight is silent with captions. A `narrator` (the shell's `FlightVoice`) may speak
 *   them: it hears every caption and the end of the flight, and a station lasts until it has finished speaking
 *   (`narrationChanged`), at most `NARRATION_MAX_MS` more. Skipping ends the voice with the flight.
 */

import {
  NodeKind,
  USER_PRIORITY_MS,
  type CameraDistance,
  type CityPackage,
  type ModelFacts,
  type ModelStatus,
} from "@codecivitas/core";
import { planGrowth } from "../render/growth.js";
import type { CityRenderer } from "../render/types.js";
import { messages } from "../i18n/i18n.js";
import { sameWords } from "./type-facts.js";

const m = messages("first.start", {
  cities: { en: { one: "{count} city", other: "{count} cities" }, de: { one: "{count} Stadt", other: "{count} Städte" } },
  buildings: { en: { one: "{count} building", other: "{count} buildings" }, de: { one: "{count} Gebäude", other: "{count} Gebäude" } },
  lines: { en: { one: "{count} line of code", other: "{count} lines of code" }, de: { one: "{count} Codezeile", other: "{count} Codezeilen" } },
  district: { en: "Largest district: {name} · {buildings}", de: "Größtes Viertel: {name} · {buildings}" },
  districtIn: { en: "Largest district: {name} in {city} · {buildings}", de: "Größtes Viertel: {name} in {city} · {buildings}" },
  centralSummary: { en: "{said}. {summary}", de: "{said}. {summary}" },
  central: {
    en: { one: "Most central building: {name} · {count} type depends on it", other: "Most central building: {name} · {count} types depend on it" },
    de: { one: "Zentralstes Gebäude: {name} · {count} Typ hängt davon ab", other: "Zentralstes Gebäude: {name} · {count} Typen hängen davon ab" },
  },
  skip: { en: "Click or press a key to skip", de: "Klicke oder drücke eine Taste, um zu überspringen" },
  replay: { en: "Press I for the first flight", de: "Drücke I für den Erstflug" },
  waiting: { en: "analysis running", de: "Analyse läuft" },
  loading: { en: "loading the model", de: "Modell wird geladen" },
});

// ---------------------------------------------------------------------------------------------------------------
// The first flight as data: stations and captions from the key figures of this code base.

export interface FlightStation {
  key: "scale" | "district" | "landmark";
  /** Nodes the camera frames. Empty = the whole land. */
  nodes: number[];
  distance: CameraDistance;
  /** Node that lights up while the station is shown, or null. */
  spotlight: number | null;
  /** The statement, in the language of the window at the moment it is read: a change of language shows at once. */
  readonly caption: string;
  holdMs: number;
}

const HOLD_MS = { scale: 5000, district: 4500, landmark: 4500 } as const;

/** A count in the words of the window ("36 buildings" / "36 Gebäude"), rounded to whole ones. */
const count = (key: "cities" | "buildings" | "lines", n: number) => m(key, { count: Math.round(n) });

/**
 * Three statements about this code base, each with the place the camera shows for it:
 *
 * 1. Size: cities and buildings counted from the package, lines of code from `facts` (left out if unknown).
 * 2. The largest district: the district with the most buildings below it. A district that makes up its whole
 *    city is passed over, since that would name the largest city instead.
 * 3. The most central building and the number of types that depend on it, from `facts`. Without facts the
 *    station is left out; the package marks landmarks, but not which one leads.
 */
export function planFirstFlight(city: CityPackage, facts?: ModelFacts | null): FlightStation[] {
  const { kind, parent, nodeCount } = city;
  const label = (i: number) => city.strings[city.labelRef[i]!] ?? "";
  const stations: FlightStation[] = [];

  // Buildings below every node; children come after their parents, so one pass from the end is enough.
  const below = new Uint32Array(nodeCount);
  let cities = 0;
  for (let i = nodeCount - 1; i >= 1; i--) {
    if (kind[i] === NodeKind.Building) below[i] = 1;
    else if (kind[i] === NodeKind.City) cities++;
    below[parent[i]!]! += below[i]!;
  }
  const buildings = below[0] ?? 0;

  const lines = facts && facts.lines > 0 ? facts.lines : 0;
  stations.push({
    key: "scale",
    nodes: [],
    distance: "land",
    spotlight: null,
    get caption() {
      const size = [count("cities", cities), count("buildings", buildings)];
      if (lines > 0) size.push(count("lines", lines));
      return size.join(", ");
    },
    holdMs: HOLD_MS.scale,
  });

  const cityOf = (i: number): number => {
    let c = parent[i]!;
    while (c > 0 && kind[c] !== NodeKind.City) c = parent[c]!;
    return c;
  };
  let part = -1; // largest district that is a part of its city
  let any = -1; // largest district of all
  for (let i = 1; i < nodeCount; i++) {
    if (kind[i] !== NodeKind.District || below[i] === 0) continue;
    if (any < 0 || below[i]! > below[any]!) any = i;
    const c = cityOf(i);
    if (c > 0 && below[i]! >= below[c]!) continue;
    if (part < 0 || below[i]! > below[part]!) part = i;
  }
  const district = part >= 0 ? part : any;
  if (district >= 0) {
    const c = cityOf(district);
    const name = label(district);
    const n = below[district]!;
    stations.push({
      key: "district",
      nodes: [district],
      distance: "district",
      spotlight: district,
      get caption() {
        const buildingsBelow = count("buildings", n);
        return c > 0 && label(c) !== name ? m("districtIn", { name, city: label(c), buildings: buildingsBelow }) : m("district", { name, buildings: buildingsBelow });
      },
      holdMs: HOLD_MS.district,
    });
  }

  const central = facts?.central;
  if (central) {
    let node = -1;
    for (let i = 1; i < nodeCount && node < 0; i++) {
      if (kind[i] === NodeKind.Building && city.strings[city.idRef[i]!] === central.id) node = i;
    }
    if (node >= 0) {
      const n = central.dependents;
      stations.push({
        key: "landmark",
        nodes: [node],
        distance: "building",
        spotlight: node,
        get caption() {
          const said = m("central", { name: label(node), count: Math.round(n) });
          // Its purpose in one sentence, where its documentation gives one short enough for a caption.
          const summary = central.summary;
          return summary && summary.length <= CAPTION_SUMMARY_MAX && !sameWords(summary, label(node)) ? m("centralSummary", { said, summary }) : said;
        },
        holdMs: HOLD_MS.landmark,
      });
    }
  }
  return stations;
}

/** The longest summary a caption of the first flight says (a longer one is left out, never cut). */
export const CAPTION_SUMMARY_MAX = 140;

// ---------------------------------------------------------------------------------------------------------------
// Memory: which solutions have been opened before.

export interface SeenStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const SEEN_KEY = "codecivitas_seen";
/** Set once the card after the first flight has been shown; it does not come back. */
export const WELCOME_KEY = "codecivitas_welcomed";
const SEEN_MAX = 60;

/** Short, stable stand-in for a solution path, so that no path is written into browser storage. */
export function solutionKey(solution: string): string {
  const text = solution.replace(/\\/g, "/").toLowerCase();
  let h = 0x811c9dc5; // FNV-1a
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

// ---------------------------------------------------------------------------------------------------------------
// Flow control.

export interface FirstStartEnv {
  /** Where "opened before" is kept across page loads. Without it the memory lasts as long as the page. */
  storage?: SeenStorage | null;
  /** `prefers-reduced-motion`. Default: motion is fine. */
  reducedMotion?: () => boolean;
  /** Is the page hidden (background tab)? Default: no. */
  hidden?: () => boolean;
  /** Calls back when the page becomes visible; returns a function that withdraws the request. */
  whenVisible?: (callback: () => void) => () => void;
  /** Wall clock in milliseconds, for "the user acted a moment ago". Default `Date.now`. */
  now?: () => number;
  /** Monotonic clock in milliseconds, for the timings. Default `performance.now`. */
  monotonic?: () => number;
  log?: (line: string) => void;
}

export type FirstStartPhase = "idle" | "site" | "growing" | "flight" | "done";

export interface FirstStartCaption {
  text: string;
  /** Station number, starting at 1, and the number of stations. */
  step: number;
  of: number;
  hint: string;
}

/**
 * Speaks the captions of the first flight (`flight-voice.ts`). Set by the shell; the flow works the same without one.
 */
export interface FlightNarrator {
  /** The caption shown now; null between stations. */
  station(caption: FirstStartCaption | null): void;
  /** The flight is over: finished, skipped or cancelled. */
  ended(): void;
  /** Still speaking (or lingering after the last sentence): the station waits for it. */
  readonly busy: boolean;
}

export interface FirstStartTimings {
  /** From the arrival of the city message to the last building standing. */
  modelToStandingMs: number;
  /** Decoding, indexing and building the GPU objects (the synchronous part of the above). */
  buildMs: number;
  /** Length of the build-up animation; 0 if the city stood at once. */
  growMs: number;
  /** Was the page hidden when the model arrived? Browsers hand out no animation frames then. */
  hidden: boolean;
}

/** One turn of the camera above the building land, in seconds. */
export const SITE_TURN_SECONDS = 120;
/** Slow drift while a station of the flight is shown. */
export const STATION_TURN_SECONDS = 240;
/** A flight between two stations takes this long for an ordinary way, and a long way up to `FLIGHT_LONG_MS`. */
export const FLIGHT_MS = 2000;
export const FLIGHT_LONG_MS = 4500;
/**
 * A flight counts as arrived this long after its planned end at the latest. The damped camera needs a while for
 * its last centimetres, and without animation frames it does not report an arrival at all.
 */
const FLIGHT_GRACE_MS = 200;
/** The key figures follow the city package in a message of their own; wait this long for them at most. */
const FACTS_WAIT_MS = 1500;
const HINT_MS = 8000;
/** A station waits this long at most for its voice beyond its own time (a voice that never ends must not hold it). */
export const NARRATION_MAX_MS = 30_000;

/** The hints in English, as at load; the window shows them in its language (`hint`, `caption`). */
export const HINT_SKIP = m("skip");
export const HINT_REPLAY = m("replay");

type Driver = Pick<CityRenderer, "grow" | "orbit" | "frame">;

export class FirstStart {
  private phaseNow: FirstStartPhase = "idle";
  private captionNow: FirstStartCaption | null = null;
  /** The hint shown now, as its key: the words follow the language of the window. */
  private hintNow: "replay" | null = null;
  private spot: number | null = null;
  private timingsNow: FirstStartTimings | null = null;
  private status: ModelStatus = { state: "none", solution: null };
  private city: CityPackage | null = null;
  private facts: ModelFacts | null = null;
  /** Changes with every city package; steps that belong to an older package stop. */
  private loadNo = 0;
  /** Changes whenever the automatic sequence is cancelled; a flight that holds an older number stops. */
  private autoNo = 0;
  private orbitWanted = false;
  private userActiveAt = -Infinity;
  private hintTimer: ReturnType<typeof setTimeout> | null = null;
  private welcomeNow = false;
  private welcomed = false;
  private readonly remembered = new Set<string>();
  private readonly checks = new Set<() => void>();
  private readonly listeners = new Set<() => void>();
  /** Speaks the captions when the user wants sound (`FlightNarrator`); null: silent. */
  narrator: FlightNarrator | null = null;

  constructor(
    private readonly renderer: Driver,
    private readonly env: FirstStartEnv = {},
  ) {}

  // --- what the shell shows ------------------------------------------------------------------------------------

  get phase(): FirstStartPhase {
    return this.phaseNow;
  }

  /**
   * The honest note while the model is not there yet: "analysis running". A progress value only if the server
   * reports one; over the agent (way 1) nothing is known, and nothing is made up.
   */
  get analysis(): { text: string; progress: number | null } | null {
    const s = this.status;
    if (s.state !== "waiting" && s.state !== "loading") return null;
    const known = typeof s.progress === "number" && s.progress >= 0 && s.progress <= 1;
    return { text: s.state === "waiting" ? m("waiting") : m("loading"), progress: known ? s.progress! : null };
  }

  /** Caption of the station the first flight is showing. */
  get caption(): FirstStartCaption | null {
    return this.captionNow;
  }

  /** A short offer outside the flight, e.g. how to start it. */
  get hint(): string | null {
    return this.hintNow === null ? null : m(this.hintNow);
  }

  /** Node the current station points at; the view lights it up. */
  get spotlight(): number | null {
    return this.spot;
  }

  get timings(): FirstStartTimings | null {
    return this.timingsNow;
  }

  /** The card after the first flight: where to go from here. */
  get welcome(): boolean {
    return this.welcomeNow;
  }

  /** Hides the card (a button on it was used, or the user acted elsewhere). */
  dismissWelcome(): void {
    if (!this.welcomeNow) return;
    this.welcomeNow = false;
    this.emit();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // --- events from the view ------------------------------------------------------------------------------------

  statusChanged(status: ModelStatus): void {
    this.status = status;
    this.facts = status.facts ?? null;
    this.recheck();
    this.emit();
  }

  /**
   * A city package was loaded into the renderer. `previous` is the package shown before, `arrivedAt` the
   * monotonic time at which the message came in.
   */
  cityLoaded(city: CityPackage, previous: CityPackage | null, arrivedAt: number = this.monotonic()): void {
    const turning = this.orbitWanted;
    const load = ++this.loadNo;
    this.dismissWelcome();
    this.cancel();
    this.setHint(null);
    this.city = city;
    const reduced = this.reduced();

    if (city.stage === "site") {
      this.setPhase("site");
      if (!reduced) this.startOrbit(SITE_TURN_SECONDS);
      return;
    }

    if (previous !== null && previous.stage === "full" && previous.source.solution === city.source.solution) {
      // The model file was written again: the city stands, at most new buildings grow.
      if (!reduced) {
        const plan = planGrowth(city, { previous });
        if (plan.growing > 0) void this.renderer.grow(plan.starts, plan.riseSeconds);
      }
      this.setPhase("done");
      return;
    }

    // Which solution this is, the server says in its status: the path that was opened. The model has its own
    // spelling of that path (written by the provider), so it only counts when the server names none.
    const solution = this.status.solution ?? city.source.solution;
    const first = !this.seen(solution);
    if (first) this.remember(solution);
    // Buildings grow where the user watches the data arrive: on the first opening, and after building land.
    const watched = previous !== null && previous.stage === "site";
    let standing: Promise<void> | null = null;
    if (!reduced && (first || watched)) {
      const plan = planGrowth(city);
      if (plan.growing > 0) standing = this.renderer.grow(plan.starts, plan.riseSeconds);
    }
    this.setPhase(standing ? "growing" : "done");
    // The camera keeps turning while the city grows, unless the user took the controls on the building land.
    if (standing && (watched ? turning : true)) this.startOrbit(SITE_TURN_SECONDS);
    void this.afterLoad(load, this.autoNo, standing, first, arrivedAt);
  }

  /**
   * Any input of the user (pointer down, wheel, key, an action in the interface). Ends the turning and a running
   * first flight and says which, if any.
   */
  userInput(): "flight" | "turn" | null {
    this.userActiveAt = this.now();
    this.dismissWelcome();
    if (this.phaseNow === "flight") {
      this.cancel();
      this.offerWelcome();
      return "flight";
    }
    return this.stopOrbit() ? "turn" : null;
  }

  /** A scene from Claude (or a tour) is about to be applied: it has priority over the first flight. */
  sceneArrived(): void {
    this.dismissWelcome();
    this.cancel();
  }

  /** Ends every automatic camera movement and a pending first flight. A running build-up finishes. */
  cancel(): void {
    this.autoNo++;
    this.stopOrbit();
    const flying = this.phaseNow === "flight";
    if (flying) {
      this.captionNow = null;
      this.spot = null;
      this.phaseNow = "done";
      this.narrator?.ended();
    }
    this.recheck();
    if (flying) this.emit();
  }

  /** The narrator finished (or started) speaking: a station that waits for it may go on. */
  narrationChanged(): void {
    this.recheck();
  }

  /** The first flight again, on request. False if no city stands yet. */
  replay(): boolean {
    if (!this.city || this.city.stage !== "full") return false;
    this.dismissWelcome();
    this.cancel();
    this.setHint(null);
    void this.fly(this.autoNo);
    return true;
  }

  /**
   * Says for a moment how to start the first flight (motion was just turned on: it can be flown now). Not while
   * something of the first start runs, and not before a city stands.
   */
  offerReplay(): void {
    if (!this.city || this.city.stage !== "full" || this.phaseNow !== "done") return;
    this.setHint("replay", HINT_MS);
  }

  dispose(): void {
    this.loadNo++;
    this.cancel();
    this.setHint(null);
    this.welcomeNow = false;
    this.listeners.clear();
  }

  // --- the sequence --------------------------------------------------------------------------------------------

  private async afterLoad(load: number, auto: number, standing: Promise<void> | null, first: boolean, arrivedAt: number): Promise<void> {
    const built = this.monotonic();
    const hidden = this.env.hidden?.() ?? false;
    if (standing) await standing;
    if (load !== this.loadNo) return;
    const now = this.monotonic();
    this.timingsNow = { modelToStandingMs: now - arrivedAt, buildMs: built - arrivedAt, growMs: standing ? now - built : 0, hidden };
    this.env.log?.(
      `city standing ${(this.timingsNow.modelToStandingMs / 1000).toFixed(2)} s after the model arrived` +
        ` (build ${Math.round(this.timingsNow.buildMs)} ms, growth ${(this.timingsNow.growMs / 1000).toFixed(2)} s${hidden ? ", page hidden" : ""})`,
    );
    // The city stands. The camera keeps turning only if the first flight follows.
    const pending = first && auto === this.autoNo;
    if (this.phaseNow === "growing") {
      if (!pending) this.stopOrbit();
      this.setPhase("done");
    }
    if (!pending) return;

    await this.until(() => this.facts !== null || auto !== this.autoNo, FACTS_WAIT_MS);
    if (auto === this.autoNo && this.env.hidden?.() && this.env.whenVisible) {
      const withdraw = this.env.whenVisible(() => this.recheck());
      await this.until(() => !this.env.hidden!() || auto !== this.autoNo);
      withdraw();
    }
    if (auto !== this.autoNo) return; // cancelled meanwhile; whoever did it has stopped the camera
    if (this.now() - this.userActiveAt < USER_PRIORITY_MS) {
      // The user is at the controls: offer the flight instead of taking the camera away.
      this.stopOrbit();
      this.setHint("replay", HINT_MS);
      return;
    }
    await this.fly(auto);
  }

  private async fly(auto: number): Promise<void> {
    const city = this.city;
    if (!city || city.stage !== "full") return;
    const stations = planFirstFlight(city, this.facts);
    this.setPhase("flight");
    for (let k = 0; k < stations.length; k++) {
      const station = stations[k]!;
      // The caption appears once the camera has arrived.
      this.stopOrbit();
      this.show(null, null);
      await this.flyTo(station.nodes, station.distance, auto);
      if (auto !== this.autoNo) return;
      // Read when drawn, so the caption follows a change of language at once.
      this.show(
        {
          get text() {
            return station.caption;
          },
          step: k + 1,
          of: stations.length,
          get hint() {
            return m("skip");
          },
        },
        station.spotlight,
      );
      if (!this.reduced()) this.startOrbit(STATION_TURN_SECONDS);
      // The station's time, and while a voice reads its caption until it is done (switched on late: from its start).
      let held = false;
      const hold = setTimeout(() => {
        held = true;
        this.recheck();
      }, station.holdMs);
      await this.until(() => auto !== this.autoNo || (held && !(this.narrator?.busy ?? false)), station.holdMs + NARRATION_MAX_MS);
      clearTimeout(hold);
      if (auto !== this.autoNo) return;
    }
    this.stopOrbit();
    this.show(null, null);
    await this.flyTo([], "land", auto);
    if (auto !== this.autoNo) return;
    this.setPhase("done");
    this.narrator?.ended();
    this.offerWelcome();
  }

  /**
   * Flies (or fades over, with reduced motion) and waits for the arrival, but never longer than the longest flight
   * may take.
   */
  private async flyTo(nodes: number[], distance: CameraDistance, auto: number): Promise<void> {
    let arrived = false;
    void this.renderer
      .frame({ nodes, distance, transition: this.reduced() ? "fade" : "fly", durationMs: FLIGHT_MS, durationMaxMs: FLIGHT_LONG_MS })
      .catch((error: unknown) => {
        // The renderer notices pointer and wheel itself; that is a user input like any other.
        if ((error as { reason?: unknown } | null)?.reason === "user" && auto === this.autoNo) this.userInput();
      })
      .then(() => {
        arrived = true;
        this.recheck();
      });
    await this.until(() => arrived || auto !== this.autoNo, FLIGHT_LONG_MS + FLIGHT_GRACE_MS);
  }

  private startOrbit(secondsPerTurn: number): void {
    this.orbitWanted = true;
    const auto = this.autoNo;
    void this.renderer.orbit(secondsPerTurn).then((end) => {
      if (auto !== this.autoNo || !this.orbitWanted) return;
      if (end === "user") this.userInput();
      // A cut from elsewhere (a scene the server sent for synchronisation) is not the user: keep turning.
      else if (end === "superseded") this.startOrbit(secondsPerTurn);
    });
  }

  private stopOrbit(): boolean {
    if (!this.orbitWanted) return false;
    this.orbitWanted = false;
    void this.renderer.orbit(null);
    return true;
  }

  // --- helpers -------------------------------------------------------------------------------------------------

  /**
   * Resolves once `condition` holds or `ms` have passed. The condition is looked at again whenever something
   * changes (`recheck`), so a cancelled step ends at once instead of at its timer.
   */
  private until(condition: () => boolean, ms?: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = ms === undefined ? null : setTimeout(() => finish(), ms);
      const finish = () => {
        if (timer !== null) clearTimeout(timer);
        this.checks.delete(check);
        resolve();
      };
      const check = () => {
        if (condition()) finish();
      };
      this.checks.add(check);
      check();
    });
  }

  private recheck(): void {
    for (const check of [...this.checks]) check();
  }

  private show(caption: FirstStartCaption | null, spotlight: number | null): void {
    if (caption === this.captionNow && spotlight === this.spot) return;
    const changed = caption !== this.captionNow;
    this.captionNow = caption;
    this.spot = spotlight;
    if (changed) this.narrator?.station(caption);
    this.emit();
  }

  private setHint(hint: "replay" | null, ms?: number): void {
    if (this.hintTimer !== null) clearTimeout(this.hintTimer);
    this.hintTimer = hint !== null && ms !== undefined ? setTimeout(() => this.setHint(null), ms) : null;
    if (hint === this.hintNow) return;
    this.hintNow = hint;
    this.emit();
  }

  private setPhase(phase: FirstStartPhase): void {
    if (phase === this.phaseNow) return;
    this.phaseNow = phase;
    this.emit();
  }

  /** Shows the card after the first flight, unless it was shown before (on this page or in an earlier one). */
  private offerWelcome(): void {
    if (this.welcomed) return;
    this.welcomed = true;
    try {
      const storage = this.env.storage;
      if (storage?.getItem(WELCOME_KEY)) return;
      storage?.setItem(WELCOME_KEY, "1");
    } catch {
      // Storage blocked: the card shows once for this page.
    }
    this.welcomeNow = true;
    this.emit();
  }

  private seen(solution: string): boolean {
    const key = solutionKey(solution);
    if (this.remembered.has(key)) return true;
    try {
      return (this.env.storage?.getItem(SEEN_KEY) ?? "").split(".").includes(key);
    } catch {
      return false;
    }
  }

  private remember(solution: string): void {
    const key = solutionKey(solution);
    this.remembered.add(key);
    try {
      const storage = this.env.storage;
      if (!storage) return;
      const keys = (storage.getItem(SEEN_KEY) ?? "").split(".").filter((k) => k !== "" && k !== key);
      keys.push(key);
      storage.setItem(SEEN_KEY, keys.slice(-SEEN_MAX).join("."));
    } catch {
      // Storage blocked or full: the memory lasts for this page.
    }
  }

  private reduced(): boolean {
    return this.env.reducedMotion?.() ?? false;
  }

  private now(): number {
    return this.env.now ? this.env.now() : Date.now();
  }

  private monotonic(): number {
    return this.env.monotonic ? this.env.monotonic() : performance.now();
  }

  private emit(): void {
    for (const listener of [...this.listeners]) listener();
  }
}
