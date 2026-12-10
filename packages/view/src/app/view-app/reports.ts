/**
 * What the view app (`ViewApp`) tells the server of itself: the state after every user action and after a flight, the
 * open panel, the sign that the window came to the front, and what the city draws (the relations around the selection,
 * the special places, those out of sight, the car parks), each sent again only when it changed.
 */

import {
  carParkId,
  carParks,
  specialId,
  specialPlaces,
  type CityPackage,
  type ViewPanelId,
  type UserAction,
  type ViewState,
} from "@codecivitas/core";
import { greensOf } from "../../render/greens.js";
import { specialSceneOf } from "../../render/special-places.js";
import { NodeState } from "../../render/types.js";
import { MAX_REPORTED_IDS } from "./types.js";
import type { ViewAppHost } from "./host.js";

/** At most this many cities without a car park are named in `state` (the server keeps as many). */
const MAX_REPORTED_CAR_PARKS = 32;

/**
 * A window that comes to the front tells the server at most this often (`notePresent`): the chronicle needs the sign,
 * not every switch between windows.
 */
export const PRESENT_NOTE_MS = 15_000;

/**
 * After a flight the server hears what is in view now, at most this often: `look` answers from it, and a scene
 * of the agent reported its new view only before its flight, with what was in view before.
 */
export const FLIGHT_REPORT_MS = 400;

/** What this part reads and calls of the view app and its other parts (`host.ts`). */
export type ReportsHost = Pick<
  ViewAppHost,
  | "bridge"
  | "city"
  | "current"
  | "emit"
  | "firstStart"
  | "flat"
  | "idOf"
  | "leading"
  | "local"
  | "map"
  | "memberFocus"
  | "memberPaint"
  | "monotonic"
  | "now"
  | "offline"
  | "online"
  | "paint"
  | "relations"
  | "renderer"
  | "states"
  | "viewId"
>;

export class Reports {
  /** The report after a flight that waits for its turn (`reportAfterFlight`), and when the last one went out. */
  flightReport: ReturnType<typeof setTimeout> | null = null;
  private flightReportAt = -Infinity;
  /** The panel of the cockpit that is open, reported to the server (`look`). */
  private openPanel: ViewPanelId | null = null;
  /** When the window last came to the front (`ViewState.presentAt`); 0 until it did. */
  private presentAt = 0;
  userActiveAt = 0;
  private actions: UserAction[] = [];
  /** The relations last reported in `state` (JSON), so new arcs report only a change. */
  private relationsReported = "";
  /** The special places last reported in `state` (JSON), so a new city reports only a change. */
  specialReported = "";
  private specialDrawn: { city: CityPackage; ids: string[] | null } | null = null;
  /** The drawn special places last reported as out of sight with their city (JSON), and whether a check is queued. */
  private specialHiddenReported = "";
  private specialHiddenQueued = false;
  /** The car parks last reported in `state` (JSON), and what this view draws of them for the package. */
  carParksReported = "";
  private carParksDrawn: { city: CityPackage; parks: ViewState["carParks"] | null } | null = null;
  /**
   * A state that went nowhere: it was due while the connection was down (`sendUnsent` sends it once it is back). And
   * the scene the server heard last.
   */
  private unsent = false;
  private sceneSent: ViewState["scene"] | null = null;

  constructor(private readonly host: ReportsHost) {}

  /** The panel the cockpit shows now (null: none). `byUser`: the user opened or closed it, which is user activity. */
  notePanel(panel: ViewPanelId | null, byUser = true): void {
    if (panel === this.openPanel) return;
    this.openPanel = panel;
    if (byUser) this.userActiveAt = this.host.now();
    this.reportState();
  }

  get panel(): ViewPanelId | null {
    return this.openPanel;
  }

  /**
   * The window came to the front: it got the focus, or the page became visible again. A sign of the user for the city
   * chronicle, sent as `ViewState.presentAt` by the leading window, at most every `PRESENT_NOTE_MS`. It is no input:
   * `userActiveAt` and `lastActions` stay, so a tour plays on and a scene of the agent is applied, not suggested. A
   * window that does not lead says nothing: it becomes the lead with the user's first real input in it.
   */
  notePresent(): void {
    const now = this.host.now();
    if (this.presentAt > 0 && now - this.presentAt < PRESENT_NOTE_MS) return;
    this.presentAt = now;
    if (this.host.leading && this.host.online && this.host.viewId !== null) this.reportState();
  }

  /**
   * Tells the server what is in view after a flight: `inView` of a report sent when a scene of the agent
   * arrived still named what was in view before its flight. At most every `FLIGHT_REPORT_MS`; a flight that ends
   * sooner is reported when the time is up, with the view of that moment.
   */
  reportAfterFlight(): void {
    if (this.flightReport !== null || !this.host.city) return;
    const wait = Math.max(0, this.flightReportAt + FLIGHT_REPORT_MS - this.host.monotonic());
    this.flightReport = setTimeout(() => {
      this.flightReport = null;
      this.flightReportAt = this.host.monotonic();
      if (this.host.city) this.reportState();
    }, wait);
  }

  userAction(action: UserAction["action"], target?: string): void {
    // The human leads: navigating pauses a walk along a path, as the server pauses a tour of its own.
    this.host.local.pause("user");
    this.host.firstStart.userInput();
    this.userActiveAt = this.host.now();
    this.actions = [target ? { at: this.userActiveAt, action, target } : { at: this.userActiveAt, action }, ...this.actions].slice(0, 10);
    this.reportState();
    this.host.emit({ type: "changed" });
  }

  /**
   * Tells the server what this view shows now. While the connection is down nothing is sent and nothing counts as
   * reported: the state is due again once the connection is back (`sendUnsent`).
   */
  reportState(): void {
    if (this.host.offline) {
      this.unsent = true;
      return;
    }
    const inView = this.host.city ? this.host.renderer.inView().slice(0, MAX_REPORTED_IDS).map((i) => this.host.idOf(i)) : [];
    const relations = this.reportedRelations();
    this.relationsReported = relations ? JSON.stringify(relations) : "";
    const special = this.drawnSpecial();
    this.specialReported = special ? JSON.stringify(special) : "";
    const specialHidden = this.hiddenSpecial();
    this.specialHiddenReported = JSON.stringify(specialHidden);
    const carParks = this.drawnCarParks();
    this.carParksReported = carParks ? JSON.stringify(carParks) : "";
    const state: ViewState = { scene: this.host.current, userActiveAt: this.userActiveAt, lastActions: this.actions, inView, ...(this.host.map ? { mapView: true } : {}), ...(this.host.flat ? { map2d: this.host.flat } : {}), ...(this.openPanel ? { panel: this.openPanel } : {}), ...(this.presentAt > 0 ? { presentAt: this.presentAt } : {}), ...(relations ? { relations } : {}), ...(special ? { specialPlaces: special } : {}), ...(specialHidden.length > 0 ? { specialHidden } : {}), ...(carParks ? { carParks } : {}) };
    this.host.bridge.send({ type: "state", state });
    this.sceneSent = state.scene;
  }

  /**
   * The connection is back (the server greeted this view again): a state that was due while it was down is sent now,
   * so the server takes the user's view and not the one it heard before the drop. True when the scene in it is not the
   * one the server heard last: the server's scene for synchronisation, sent before it hears this state, is stale then.
   */
  sendUnsent(): boolean {
    if (!this.unsent) return false;
    this.unsent = false;
    const sent = this.sceneSent;
    const changed = sent === null || (sent !== this.host.current && JSON.stringify(sent) !== JSON.stringify(this.host.current));
    this.reportState();
    return changed;
  }

  /**
   * What the lens Relations draws around the selection (`ViewState.relations`), counted as the
   * report of a scene counts it: null outside that lens, without a selection, and while no arcs of the focus are known.
   */
  private reportedRelations(): ViewState["relations"] | null {
    if (this.host.current.lens !== "relations" || this.host.current.select.length === 0) return null;
    const paint = this.host.paint;
    if (paint?.mode !== "focus" || this.host.relations.pending) return null;
    const collapse = this.host.memberPaint && this.host.memberFocus() ? "building" : this.host.relations.collapse;
    return { incoming: paint.incoming, outgoing: paint.outgoing, ...(paint.truncated ? { truncated: true as const } : {}), collapse };
  }

  /**
   * The special places this view draws (`ViewState.specialPlaces`): those of the rules that found room, in the city
   * and on the 2D map alike. Null where the rules give none, so the field is absent then.
   */
  drawnSpecial(): string[] | null {
    const city = this.host.city;
    if (!city) return null;
    // Reckoned once per package: every state names them.
    if (this.specialDrawn?.city !== city) this.specialDrawn = { city, ids: specialPlaces(city).length === 0 ? null : specialSceneOf(city).sites.map((s) => specialId(city, s.place)) };
    return this.specialDrawn.ids;
  }

  /**
   * The drawn special places this view does not show right now (`ViewState.specialHidden`): a place follows its city,
   * and the renderer leaves it out while that city is hidden or dimmed (a lens, a filter, a focus). The lighthouse has
   * no city and always shows.
   */
  private hiddenSpecial(): string[] {
    const city = this.host.city;
    if (!city || !this.drawnSpecial()) return [];
    const states = this.host.states;
    return specialSceneOf(city)
      .sites.filter((s) => s.owner >= 0 && ((states[s.owner] ?? 0) & (NodeState.Hidden | NodeState.Dimmed)) !== 0)
      .map((s) => specialId(city, s.place));
  }

  /**
   * After the states changed: tells the server when the special places out of sight changed (`look` names them). Once
   * per turn of the event loop, however often the states change in it, and only from the leading window.
   */
  checkSpecialHidden(): void {
    if (this.specialHiddenQueued) return;
    this.specialHiddenQueued = true;
    queueMicrotask(() => {
      this.specialHiddenQueued = false;
      if (!this.host.city || !this.host.leading || !this.host.online || this.host.viewId === null) return;
      if (JSON.stringify(this.hiddenSpecial()) !== this.specialHiddenReported) this.reportState();
    });
  }

  /**
   * The car parks this view draws (`ViewState.carParks`): how many, and the cities the rule gives one that have no
   * free land for it here, the most used first. Null where the rule gives none, so the field is absent then.
   */
  drawnCarParks(): ViewState["carParks"] | null {
    const city = this.host.city;
    if (!city) return null;
    if (this.carParksDrawn?.city !== city) {
      const wanted = carParks(city);
      const drawn = new Set((city.stage === "full" ? (greensOf(city).carParks ?? []) : []).map((p) => p.node));
      const missing = wanted.filter((p) => !drawn.has(p.node)).slice(0, MAX_REPORTED_CAR_PARKS).map((p) => carParkId(city, p));
      this.carParksDrawn = { city, parks: wanted.length === 0 ? null : { drawn: drawn.size, missing } };
    }
    return this.carParksDrawn.parks;
  }

  /** The arcs around the selection came or changed: the server hears the new counts (`look` names them). */
  reportRelationsIfChanged(): void {
    const relations = this.reportedRelations();
    if ((relations ? JSON.stringify(relations) : "") === this.relationsReported) return;
    if (this.host.leading && this.host.online && this.host.viewId !== null) this.reportState();
  }
}
