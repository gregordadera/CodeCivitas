/**
 * "Grown anew" (12 No. 13): the buildings that are new since a point in time rise from the ground once more, the
 * others stand. A light forerunner of a journey through time, on the build-up the city already has (`grow` of the
 * renderer, `render/growth.ts`). Flow control and words without DOM and without three.js, tested in Node.
 *
 *   growthChoices      which periods the data of the window gives, with the words for them and why one is off
 *   newBuildingsOf     the buildings of the city shown that are new in a period
 *   newGrowthPlan      the start of every node: the new ones rise in a wave from south to north, the rest stands
 *   NewGrowth          runs it: frames the new buildings when they are not in view, lets them rise (or lights them
 *                      where motion is reduced) and lights them for a moment after
 *
 * Decisions:
 *
 * - **Two periods, both from data the window has:** since the user's last visit (the report of the city chronicle,
 *   `ChronicleReport.city`) and since the previous analysis (the `changes` message). No period is made up: the
 *   chronicle keeps no list of types for its earlier visits, only counts, so "the last 7 days" cannot be told.
 * - **New is `added` of the comparison and nothing else.** A renamed type or one moved to another district is matched
 *   with its old self (`renamed`, `moved`), and a changed one is `changed`: none of them rises. A new type that might be
 *   one that went (several new ones could be it, `GoneType.candidates`) is new for the analysis and rises; the words
 *   say how many of them could be such a one.
 * - **Honest counts.** The comparison counts all new types (`counts.added`); the list of a large change may leave some
 *   out, and a type may not stand in the city shown. Those are said, not hidden. None new: the words say so and
 *   nothing moves.
 * - **The others stand from the first frame** (`STANDS`): the renderer lets only the new ones sink and rise.
 * - **Reduced motion.** Nothing rises; the new buildings are lit for a few seconds instead, and the camera comes over
 *   with a cross-fade, not a flight.
 * - **Hidden tab.** Nothing waits for a frame: `grow` resolves on a timer, the light goes on a timer.
 */

import { NodeKind, type ChronicleInfo, type CityChanges, type CityPackage } from "@codecivitas/core";
import { STANDS } from "../render/growth.js";
import type { CityRenderer } from "../render/types.js";
import { localTime } from "../ui/changes-line.js";
import { messages } from "../i18n/i18n.js";
import { changesOn } from "./changes.js";
import { chronicleState } from "./chronicle.js";

const m = messages("newGrowth", {
  sinceVisit: { en: "since your last visit ({time})", de: "seit deinem letzten Besuch ({time})" },
  sinceAnalysis: { en: "since the analysis of {time}", de: "seit der Analyse vom {time}" },
  visitShort: { en: "since your last visit", de: "seit deinem letzten Besuch" },
  analysisShort: { en: "since the previous analysis", de: "seit der vorigen Analyse" },
  command: { en: "Let the new buildings grow again: {since} ({count})", de: "Neue Gebäude noch einmal wachsen lassen: {since} ({count})" },
  commandStill: { en: "Light up the new buildings: {since} ({count})", de: "Neue Gebäude aufleuchten lassen: {since} ({count})" },
  button: { en: "Let the new buildings grow", de: "Neue Gebäude wachsen lassen" },
  buttonStill: { en: "Light up the new buildings", de: "Neue Gebäude aufleuchten lassen" },
  buttonHint: {
    en: { one: "The building that is new {since} sinks and grows again; the others stand", other: "The {count} buildings that are new {since} sink and grow again; the others stand" },
    de: { one: "Das Gebäude, das {since} neu ist, sinkt und wächst noch einmal; die anderen bleiben stehen", other: "Die {count} Gebäude, die {since} neu sind, sinken und wachsen noch einmal; die anderen bleiben stehen" },
  },
  buttonHintStill: {
    en: { one: "The building that is new {since} lights up for a moment", other: "The {count} buildings that are new {since} light up for a moment" },
    de: { one: "Das Gebäude, das {since} neu ist, leuchtet kurz auf", other: "Die {count} Gebäude, die {since} neu sind, leuchten kurz auf" },
  },
  grow: {
    en: { one: "{Since}: {count} new building grows again.", other: "{Since}: {count} new buildings grow again." },
    de: { one: "{Since}: {count} neues Gebäude wächst noch einmal.", other: "{Since}: {count} neue Gebäude wachsen noch einmal." },
  },
  lit: {
    en: { one: "{Since}: {count} new building lights up.", other: "{Since}: {count} new buildings light up." },
    de: { one: "{Since}: {count} neues Gebäude leuchtet auf.", other: "{Since}: {count} neue Gebäude leuchten auf." },
  },
  none: { en: "{Since}: no new building, so nothing grows.", de: "{Since}: kein neues Gebäude, also wächst nichts." },
  noneShown: {
    en: { one: "{Since}: the {count} new type does not stand in the city shown, so nothing grows.", other: "{Since}: the {count} new types do not stand in the city shown, so nothing grows." },
    de: { one: "{Since}: Der {count} neue Typ steht nicht in der gezeigten Stadt, also wächst nichts.", other: "{Since}: Die {count} neuen Typen stehen nicht in der gezeigten Stadt, also wächst nichts." },
  },
  notInCity: {
    en: { one: "{count} more new type is not in the city shown.", other: "{count} more new types are not in the city shown." },
    de: { one: "{count} weiterer neuer Typ steht nicht in der gezeigten Stadt.", other: "{count} weitere neue Typen stehen nicht in der gezeigten Stadt." },
  },
  uncertain: {
    en: { one: "{count} of them could be a type that went (several new ones could be it).", other: "{count} of them could be types that went (several new ones could be each)." },
    de: { one: "{count} davon könnte ein entfernter Typ sein (mehrere neue kämen infrage).", other: "{count} davon könnten entfernte Typen sein (mehrere neue kämen jeweils infrage)." },
  },
  visitPending: { en: "The comparison with your last visit is still running.", de: "Der Vergleich mit deinem letzten Besuch läuft noch." },
  visitFirst: { en: "This is the first visit recorded for this solution: there is no earlier one to count from.", de: "Das ist der erste aufgezeichnete Besuch dieser Solution: Es gibt keinen früheren, von dem aus gezählt wird." },
  visitNone: { en: "This server keeps no chronicle of your visits.", de: "Dieser Server führt keine Chronik deiner Besuche." },
  visitUnreadable: { en: "The record of your last visit could not be read.", de: "Die Aufzeichnung deines letzten Besuchs ließ sich nicht lesen." },
  visitUnavailable: { en: "The model is too large to compare without the model worker.", de: "Das Modell ist zu groß, um es ohne den Modell-Worker zu vergleichen." },
  analysisPending: { en: "The comparison with the previous analysis is still running.", de: "Der Vergleich mit der vorigen Analyse läuft noch." },
  analysisNone: { en: "The server has no earlier analysis of this model to compare with.", de: "Der Server hat keine frühere Analyse dieses Modells zum Vergleich." },
  notFull: { en: "The buildings are not there yet.", de: "Die Gebäude stehen noch nicht." },
  building: { en: "The city is still being built up; try again when it stands.", de: "Die Stadt baut sich noch auf; versuche es noch einmal, wenn sie steht." },
  flight: { en: "The first flight is still under way: any key ends it.", de: "Der erste Flug läuft noch: Jede Taste beendet ihn." },
  buildMode: { en: "Not in the build mode: leave it first (Z).", de: "Nicht im Baumodus: Verlasse ihn zuerst (Z)." },
});

/** The periods "grown anew" can count from, in the order they are offered. */
export type GrowthPeriod = "visit" | "analysis";
export const GROWTH_PERIODS: readonly GrowthPeriod[] = ["visit", "analysis"];

export function isGrowthPeriod(value: string): value is GrowthPeriod {
  return (GROWTH_PERIODS as readonly string[]).includes(value);
}

/** What the window has to tell the periods from. */
export interface GrowthSources {
  city: CityPackage | null;
  /** The changes since the previous analysis (`changes` message), and whether the server is still comparing. */
  analysis: CityChanges | null;
  analysisPending: boolean;
  /** The city chronicle (`chronicle` message); null without one. */
  chronicle: ChronicleInfo | null;
}

/** One period as the window offers it. */
export interface GrowthChoice {
  period: GrowthPeriod;
  /** The data of the period fit the city shown: it can be run. */
  available: boolean;
  /** The changes of the period; null when not available. */
  changes: CityChanges | null;
  /** New buildings in the city shown, when available. */
  count: number;
  /** "since your last visit (2026-12-07 17:40)": what it counts from; the short words when not available. */
  since: string;
  /** Why it is not available; "" when it is. */
  reason: string;
}

/** "since your last visit (…)" or "since the analysis of …", from the time the changes count from. */
export function growthSince(period: GrowthPeriod, since: string | null | undefined): string {
  if (!since) return period === "visit" ? m("visitShort") : m("analysisShort");
  return period === "visit" ? m("sinceVisit", { time: localTime(since) }) : m("sinceAnalysis", { time: localTime(since) });
}

/** Both periods with what they count and why one is off. Pure. */
export function growthChoices(s: GrowthSources): GrowthChoice[] {
  const full = s.city !== null && s.city.stage === "full";
  const choice = (period: GrowthPeriod, changes: CityChanges | null, reason: string, since: string | null | undefined): GrowthChoice => {
    const found = full && changes && reason === "" ? newBuildingsOf(s.city, changes, period) : null;
    return {
      period,
      available: found !== null,
      changes: found ? changes : null,
      count: found?.nodes.length ?? 0,
      since: growthSince(period, found ? (changes?.since ?? since) : null),
      reason: found ? "" : reason || m("notFull"),
    };
  };
  const info = s.chronicle;
  const state = chronicleState(info);
  // A report while the server compares anew is that of the analysis before: it does not fit the city shown.
  const visitReason =
    state === "ready" && !info?.pending
      ? ""
      : state === "pending" || state === "ready"
        ? m("visitPending")
        : state === "first"
          ? m("visitFirst")
          : state === "unreadable"
            ? m("visitUnreadable")
            : state === "unavailable"
              ? m("visitUnavailable")
              : m("visitNone");
  const analysisReason = s.analysis && !s.analysisPending ? "" : s.analysisPending ? m("analysisPending") : m("analysisNone");
  return [choice("visit", info?.report?.city ?? null, visitReason, info?.since), choice("analysis", s.analysis, analysisReason, s.analysis?.since)];
}

/** The buildings of the city shown that are new in a period. */
export interface NewBuildings {
  period: GrowthPeriod;
  /** The city they were found in; a run stops when another one is shown. */
  city: CityPackage;
  /** ISO time the changes count from. */
  since: string;
  /** Node indices of the new buildings in the city, from south to north (the order they rise in). */
  nodes: number[];
  /** New types the comparison counted, also those left out of its list. */
  total: number;
  /** Of `total`, the ones without a building here: left out of the list, or not in the city shown. */
  notInCity: number;
  /** Of `nodes`, those that could be a type that went (one of several candidates, `GoneType.candidates`). */
  uncertain: number;
}

/** South edge of a lot: the build-up rises from south to north, as the first build-up does. */
const southOf = (city: CityPackage, i: number) => city.lot[i * 4 + 1]! + city.lot[i * 4 + 3]!;

/**
 * The new buildings of `changes` in `city`: types of kind `added`, nothing renamed, moved or changed. Null when the
 * city has no buildings yet. Pure.
 */
export function newBuildingsOf(city: CityPackage | null, changes: CityChanges | null, period: GrowthPeriod): NewBuildings | null {
  const on = changesOn(city, changes);
  if (!on || !city || !changes) return null;
  const nodes: number[] = [];
  for (const [i, e] of on.byNode) if (e.kind === "added" && city.kind[i] === NodeKind.Building) nodes.push(i);
  nodes.sort((a, b) => southOf(city, b) - southOf(city, a) || city.lot[a * 4]! - city.lot[b * 4]! || a - b);
  const candidates = new Set<string>();
  for (const g of changes.gone) for (const c of g.candidates ?? []) candidates.add(c);
  let uncertain = 0;
  if (candidates.size > 0) for (const i of nodes) if (candidates.has(city.strings[city.idRef[i]!]!)) uncertain++;
  const total = Math.max(changes.counts.added, nodes.length);
  return { period, city, since: changes.since, nodes, total, notInCity: total - nodes.length, uncertain };
}

/** How long one new building rises: a little slower than the first build-up, so the eye catches it. */
export const NEW_RISE_SECONDS = 1.1;
/** The new buildings are gone for this long before the first rises: they sink, then grow. */
export const NEW_FIRST_START = 0.35;
/** Between the starts of two new buildings, at most `NEW_SPREAD_SECONDS` for all of them. */
export const NEW_STEP_SECONDS = 0.06;
export const NEW_SPREAD_SECONDS = 1.2;
/** How long the new buildings stay lit after they stand, and where motion is reduced. */
export const NEW_LIT_AFTER_MS = 2500;
export const NEW_LIT_STILL_MS = 4000;
/** Less of their box than this in the free part of the view: the camera frames them first. */
export const NEW_FRAME_SHARE = 0.95;

export interface NewGrowthPlan {
  /** Per node: `STANDS`, or the delay in seconds until the new building rises. */
  starts: Float32Array;
  riseSeconds: number;
  /** When the last one stands; 0 when nothing rises. */
  totalSeconds: number;
  /** Number of nodes that rise. */
  growing: number;
}

/**
 * The starts for `grow`: every node stands except `nodes` (in the order given), which rise one after the other in
 * `NEW_STEP_SECONDS` steps, all within `NEW_SPREAD_SECONDS`, after `NEW_FIRST_START`. Pure.
 */
export function newGrowthPlan(city: CityPackage, nodes: readonly number[]): NewGrowthPlan {
  const starts = new Float32Array(city.nodeCount).fill(STANDS);
  const seen = new Set<number>();
  const own = nodes.filter((i) => i > 0 && i < city.nodeCount && city.kind[i] === NodeKind.Building && !seen.has(i) && seen.add(i) !== null);
  const count = own.length;
  if (count === 0) return { starts, riseSeconds: NEW_RISE_SECONDS, totalSeconds: 0, growing: 0 };
  const spread = Math.min(NEW_SPREAD_SECONDS, NEW_STEP_SECONDS * (count - 1));
  let last = 0;
  own.forEach((i, k) => {
    const start = NEW_FIRST_START + (count > 1 ? (spread * k) / (count - 1) : 0);
    starts[i] = start;
    if (start > last) last = start;
  });
  return { starts, riseSeconds: NEW_RISE_SECONDS, totalSeconds: last + NEW_RISE_SECONDS, growing: count };
}

/** What the window says when a run starts: how many, since when, what it does not show. */
export function newGrowthText(found: NewBuildings, still: boolean): string {
  const since = growthSince(found.period, found.since);
  const Since = since.charAt(0).toUpperCase() + since.slice(1);
  const count = found.nodes.length;
  if (count === 0) return found.total > 0 ? m("noneShown", { Since, count: found.total }) : m("none", { Since });
  const parts = [m(still ? "lit" : "grow", { Since, count })];
  if (found.notInCity > 0) parts.push(m("notInCity", { count: found.notInCity }));
  if (found.uncertain > 0) parts.push(m("uncertain", { count: found.uncertain }));
  return parts.join(" ");
}

/** The label of the command of the search for a period. */
export function newGrowthCommand(choice: GrowthChoice, still: boolean): string {
  return m(still ? "commandStill" : "command", { since: choice.since, count: choice.count });
}

/** The button of the tab Chronicle, with its tip. */
export function newGrowthButton(choice: GrowthChoice, still: boolean): { label: string; title: string } {
  return { label: m(still ? "buttonStill" : "button"), title: m(still ? "buttonHintStill" : "buttonHint", { since: choice.since, count: choice.count }) };
}

/** Why "grown anew" cannot run now, or null when it can. */
export function newGrowthBlocked(state: { city: CityPackage | null; firstStart: "idle" | "site" | "growing" | "flight" | "done"; buildMode: boolean }): string | null {
  if (!state.city || state.city.stage !== "full") return m("notFull");
  if (state.firstStart === "flight") return m("flight");
  if (state.firstStart !== "idle" && state.firstStart !== "done") return m("building");
  if (state.buildMode) return m("buildMode");
  return null;
}

/** What `NewGrowth` drives of the renderer. */
export type NewGrowthDriver = Pick<CityRenderer, "grow" | "frame" | "framedShare">;

export interface NewGrowthEnv {
  /** True while nothing should move by itself (`render/motion-pref.ts`). */
  reducedMotion(): boolean;
  /** Lights these nodes of `city` (`NodeState.Highlighted`), or none with null. */
  mark(city: CityPackage | null, nodes: readonly number[] | null): void;
  /** The city shown now: a run stops when another one came. */
  city(): CityPackage | null;
  setTimeout?(run: () => void, ms: number): unknown;
  clearTimeout?(timer: unknown): void;
}

/** How a run ended: risen, lit (reduced motion), nothing new, or stopped (another run, another city, `stop`). */
export type NewGrowthOutcome = "grown" | "lit" | "none" | "stopped";

/** Runs "grown anew" on a renderer. One run at a time; a new one ends the one before. */
export class NewGrowth {
  private run = 0;
  private timer: unknown = null;
  private growing = false;
  private marked = false;
  private readonly later: (run: () => void, ms: number) => unknown;
  private readonly cancel: (timer: unknown) => void;
  /** The plan of the last run that rose, for tests and `look`. */
  lastPlan: NewGrowthPlan | null = null;

  constructor(
    private readonly driver: NewGrowthDriver,
    private readonly env: NewGrowthEnv,
  ) {
    this.later = env.setTimeout ?? ((run, ms) => setTimeout(run, ms));
    this.cancel = env.clearTimeout ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  }

  /** Motion is reduced now: a run lights the new buildings instead of letting them rise. */
  get still(): boolean {
    return this.env.reducedMotion();
  }

  /** True from the start of a run until its light goes. */
  get running(): boolean {
    return this.growing || this.marked;
  }

  /**
   * Frames the new buildings when less than `NEW_FRAME_SHARE` of them is in view, then lets them sink and rise (or
   * lights them where motion is reduced), and lights them for a moment after. Resolves when they stand.
   */
  async start(found: NewBuildings): Promise<NewGrowthOutcome> {
    this.stop();
    const run = ++this.run;
    const nodes = found.nodes;
    if (nodes.length === 0) return "none";
    const still = this.env.reducedMotion();
    const share = this.driver.framedShare ? this.driver.framedShare(nodes) : 0;
    if (share < NEW_FRAME_SHARE) {
      try {
        await this.driver.frame({ nodes: [...nodes], transition: still ? "fade" : "fly" });
      } catch {
        // The user took the camera: they grow where the camera is now.
      }
    }
    if (run !== this.run) return "stopped";
    if (this.env.city() !== found.city) {
      this.run++;
      return "stopped";
    }
    this.marked = true;
    this.env.mark(found.city, nodes);
    if (still) {
      this.unmarkAfter(run, NEW_LIT_STILL_MS);
      return "lit";
    }
    const plan = newGrowthPlan(found.city, nodes);
    this.lastPlan = plan;
    this.growing = true;
    try {
      // The time before the first of them rises is the time they sink in.
      await this.driver.grow(plan.starts, plan.riseSeconds, NEW_FIRST_START);
    } finally {
      if (run === this.run) this.growing = false;
    }
    if (run !== this.run) return "stopped";
    this.unmarkAfter(run, NEW_LIT_AFTER_MS);
    return "grown";
  }

  /** Ends a run: what rises stands at once, the light goes. */
  stop(): void {
    this.run++;
    if (this.timer !== null) this.cancel(this.timer);
    this.timer = null;
    if (this.growing) void this.driver.grow(null);
    this.growing = false;
    if (this.marked) this.env.mark(null, null);
    this.marked = false;
  }

  private unmarkAfter(run: number, ms: number): void {
    this.timer = this.later(() => {
      if (run !== this.run) return;
      this.timer = null;
      this.marked = false;
      this.env.mark(null, null);
    }, ms);
  }
}
