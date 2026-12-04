/**
 * A tour the window plays on its own ("Walk this path"): the way of the lens Path as a generated tour
 * (`pathWalkTour`), with the same tour bar and player as a tour of the server (`tour-player.ts`), without the
 * server. This class takes the server's part for it: it holds the tour and its station, answers the controls of the bar
 * (`tour.control`: next, back, go, pause, resume, stop, and the bar's own `auto` step) the way `server/src/tours.ts`
 * does, and hands out the tour as the bar reads it (`TourInfo`) and the scene of each station.
 *
 * - The human leads: a navigation in the city (selecting, moving the camera) pauses it ("user"), as the server does
 *   with a tour of its own; a scene of the agent pauses it too ("agent"). A tour of the server ends it.
 * - The agent is not asked: a question at a station has nowhere to go, so the bar of a local tour has no question
 *   field; `look` sees the scenes, since the view reports its state as always.
 * - Ids of local tours start at `LOCAL_TOUR_ID`, far above those of the server, so the player never takes a step of
 *   the one for a step of the other.
 *
 * No DOM here, tested in Node.
 */

import {
  stationScene,
  stationSeconds,
  type Scene,
  type Tour,
  type TourAction,
  type TourInfo,
  type TourPauseReason,
  type TourStationInfo,
  type TourSymbol,
} from "@codecivitas/core";

export const LOCAL_TOUR_ID = 1_000_000_000;

export interface LocalTourHost {
  /** The tour as the bar should see it now (as the server's `tour` message), or null when there is none. */
  publish(info: TourInfo | null): void;
  /** Plays the scene of a station; the view confirms it with `tourArrived` for `id` and `index`. */
  play(scene: Scene, id: number, index: number): void;
}

export class LocalTour {
  private tour: Tour | null = null;
  private infoNow: TourInfo | null = null;
  private stations: TourStationInfo[] = [];
  private no = 0;

  constructor(private readonly host: LocalTourHost) {}

  /** The tour as the bar reads it, or null. */
  get info(): TourInfo | null {
    return this.infoNow;
  }

  /** A local tour is there (playing, paused or ended but not cleared). */
  get active(): boolean {
    return this.infoNow !== null;
  }

  get playing(): boolean {
    return this.infoNow?.state === "playing";
  }

  /** The station shown now, or null without a tour. */
  get index(): number | null {
    return this.infoNow ? this.infoNow.index : null;
  }

  /** Starts a tour at its first station. `symbol` names the evidence as the bar shows it. */
  start(tour: Tour, symbol: (ref: string) => TourSymbol | null): void {
    if (tour.stations.length === 0) return;
    this.tour = tour;
    this.no++;
    this.stations = stationsOf(tour, symbol);
    this.infoNow = {
      id: LOCAL_TOUR_ID + this.no,
      title: tour.title,
      ...(tour.titles ? { titles: tour.titles } : {}),
      lang: tour.lang,
      level: tour.level,
      origin: tour.origin,
      stations: this.stations,
      total: this.stations.length,
      index: 0,
      state: "paused",
    };
    this.play(0);
  }

  /** A control of the bar, as `tour.control` would carry it to the server. */
  control(action: TourAction, at?: number, index?: number, auto?: boolean): void {
    const info = this.infoNow;
    if (!info || !this.tour) return;
    const here = at ?? info.index;
    switch (action) {
      case "next":
        // The bar's own step counts only while the tour plays at the station it finished.
        if (auto && (info.state !== "playing" || info.index !== here)) return;
        if (here + 1 < this.stations.length) return this.play(here + 1);
        return this.set({ state: "ended", index: Math.min(here, this.stations.length - 1) });
      case "back":
        return this.play(Math.max(0, here - 1));
      case "go":
        if (index === undefined || !Number.isInteger(index) || index < 0 || index >= this.stations.length) return;
        return this.play(index);
      case "pause":
        return this.pause("user");
      case "resume":
        return this.play(info.index);
      case "stop":
        return this.set({ state: "ended" });
      case "start":
        return;
    }
  }

  /**
   * The same tour in other words (the window speaks another language): titles and texts change, the station, its
   * state and the id stay, so the bar shows the new words at once without a step. False, and nothing changes, when
   * there is no tour or the new one has another number of stations.
   */
  retext(tour: Tour, symbol: (ref: string) => TourSymbol | null): boolean {
    const info = this.infoNow;
    if (!info || !this.tour || tour.stations.length !== this.stations.length) return false;
    this.tour = tour;
    this.stations = stationsOf(tour, symbol);
    this.infoNow = { ...info, title: tour.title, lang: tour.lang, level: tour.level, stations: this.stations };
    this.host.publish(this.infoNow);
    return true;
  }

  /** Pauses a playing tour: the user navigated, or the agent showed something. */
  pause(by: TourPauseReason): void {
    if (this.infoNow?.state !== "playing") return;
    this.set({ state: "paused", pausedBy: by });
  }

  /** Takes the tour away (a tour of the server starts, a new city arrives). */
  clear(): void {
    if (!this.infoNow) return;
    this.tour = null;
    this.infoNow = null;
    this.stations = [];
    this.host.publish(null);
  }

  private play(index: number): void {
    const tour = this.tour!;
    this.set({ state: "playing", index });
    this.host.play(stationScene(tour.stations[index]!), this.infoNow!.id, index);
  }

  private set(change: Partial<Pick<TourInfo, "state" | "index" | "pausedBy">>): void {
    const info = this.infoNow!;
    const next: TourInfo = { ...info, ...change };
    if (next.state !== "paused") delete next.pausedBy;
    this.infoNow = next;
    this.host.publish(next);
  }
}

function stationsOf(tour: Tour, symbol: (ref: string) => TourSymbol | null): TourStationInfo[] {
  return tour.stations.map((s) => ({
    title: s.title ?? "",
    text: s.text,
    // The same station in other words (the demo tour carries both languages): the bar picks the window's own.
    ...(s.texts ? { texts: s.texts.map((x) => ({ ...x })) } : {}),
    symbols: (s.symbols ?? []).map(symbol).filter((x): x is TourSymbol => x !== null),
    seconds: stationSeconds(s),
  }));
}
