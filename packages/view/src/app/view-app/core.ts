/**
 * The city on screen and the scene of the view app (`ViewApp`, `../view-app.ts`): the package and its IDs, the scene
 * as the view resolved it, the map from above and the 2D map, light or dark mode, the node another part of the window
 * points at, the requests for details by city, the events to the shell and the IDs of requests. A new city is loaded
 * here (`loadCity`): what every other part holds of the city before is reset or carried over from here, through the host.
 */

import { EMPTY_SCENE, nodeIdIndex, type CityPackage, type Map2dReason, type ResolvedScene } from "@codecivitas/core";
import type { Bridge, Unsubscribe } from "../../bridge/types.js";
import { timeOfDay, type Appearance } from "../../render/daylight.js";
import type { CityRenderer } from "../../render/types.js";
import { carryChurn } from "../hotspots.js";
import { followScene, keepKnown, probableSuccessors, type FollowIds } from "../follow.js";
import type { ViewAppEvent, ViewAppOptions } from "./types.js";
import type { ViewAppHost } from "./host.js";

/** What this part reads and calls of the view app and its other parts (`host.ts`). */
export type ViewCoreHost = Pick<
  ViewAppHost,
  | "afterSelectionChange"
  | "applyConstruction"
  | "applySignMarks"
  | "applyTrail"
  | "architectureSource"
  | "arcsHeld"
  | "build"
  | "carParksReported"
  | "churnCarried"
  | "churnNo"
  | "churnShown"
  | "cityChanges"
  | "cityChangesPending"
  | "clearOpened"
  | "codeFacts"
  | "coloured"
  | "cut"
  | "drawnCarParks"
  | "drawnSpecial"
  | "firstStart"
  | "floorHover"
  | "flyTo"
  | "hovered"
  | "lastDetails"
  | "leading"
  | "local"
  | "memberPaint"
  | "memberRelations"
  | "memberRequests"
  | "online"
  | "openType"
  | "paint"
  | "paintNo"
  | "reading"
  | "repaint"
  | "reportState"
  | "requestArcs"
  | "requestSelectedDetails"
  | "requestSource"
  | "shownColors"
  | "shownPalette"
  | "specialReported"
  | "spotlight"
  | "states"
  | "summaries"
  | "trailDrawn"
  | "updateStates"
  | "viewId"
  | "walkAsked"
>;

export class ViewCore {
  city: CityPackage | null = null;
  byId = new Map<string, number>();
  current: ResolvedScene = { ...EMPTY_SCENE };
  /** The node another part of the window points at (`point`). */
  private pointed: number | null = null;
  private requestNo = 0;
  /** Grows with every city loaded: which city a request for details was asked for. */
  cityNo = 0;
  /**
   * Requests for details on their way, by request ID, with the city they were asked for. An answer asked for an older
   * city is dropped: it may describe the model before, and the caches of the window and the
   * panel Structure belong to the city shown. Cleared when the connection drops, since no answer comes then.
   */
  readonly detailsAsked = new Map<string, number>();
  private readonly listeners = new Set<(event: ViewAppEvent) => void>();
  readonly now: () => number;
  readonly monotonic: () => number;
  /** Wall-clock time the current full city arrived, for "loaded 2 min ago". */
  cityArrivedAt: number | null = null;
  /** The map from above is on. */
  map = false;
  /**
   * The window shows the 2D map because it cannot draw the 3D city, and why; null while the 3D city shows. The
   * map is on for as long and cannot be left: a camera request frames from above.
   */
  flat: Map2dReason | null = null;
  /** Light or dark mode: with the lens it gives the time of day. Not part of the scene; the agent does not see it. */
  look: Appearance;

  constructor(
    private readonly host: ViewCoreHost,
    readonly bridge: Bridge,
    readonly renderer: CityRenderer,
    readonly options: ViewAppOptions,
  ) {
    this.now = options.now ?? (() => Date.now());
    this.monotonic = options.monotonic ?? (() => performance.now());
    this.look = options.appearance ?? "light";
  }

  subscribe(listener: (event: ViewAppEvent) => void): Unsubscribe {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  get scene(): ResolvedScene {
    return this.current;
  }

  /** Wall-clock time (ms) the current full city arrived; null before. */
  get loadedAt(): number | null {
    return this.cityArrivedAt;
  }

  get cityPackage(): CityPackage | null {
    return this.city;
  }

  /** True while the map from above is on (key M), and always on the 2D map. */
  get mapView(): boolean {
    return this.map;
  }

  /** Why the window shows the 2D map instead of the 3D city; null while the 3D city shows. */
  get map2d(): Map2dReason | null {
    return this.flat;
  }

  /**
   * The window shows the 2D map from now on (`reason`), or the 3D city again (null). On the map the map from above is
   * on and stays on; the server learns it with the next state.
   */
  setMap2d(reason: Map2dReason | null): void {
    if (reason === this.flat) return;
    this.flat = reason;
    if (reason) this.switchMap(true, "cut");
    this.host.reportState();
    this.emit({ type: "changed" });
  }

  /** Light or dark mode. */
  get appearance(): Appearance {
    return this.look;
  }

  /**
   * Switches between light and dark mode. Interface and city change together; the city with a soft transition.
   * The scene stays as it is: the appearance belongs to this screen, not to what is shown.
   */
  setAppearance(appearance: Appearance): void {
    if (appearance === this.look) return;
    this.look = appearance;
    this.host.paintNo++; // the mini map has night colours as well
    // The main connections of the overview are ink, and ink follows the ground: draw them anew. Everything else
    // the lens shows keeps its colours, so only the time of day changes (and no light pulse runs again).
    if (this.city && this.host.paint?.mode === "overview") this.host.repaint();
    else this.renderer.setDaylight(timeOfDay(appearance, this.host.paint?.daylight ?? "day"));
    this.emit({ type: "changed" });
  }

  indexOf(id: string): number | undefined {
    return this.byId.get(id);
  }

  idOf(index: number): string {
    return this.city ? (this.city.strings[this.city.idRef[index]!] ?? "") : "";
  }

  labelOf(index: number): string {
    return this.city ? (this.city.strings[this.city.labelRef[index]!] ?? "") : "";
  }

  /** Label for an ID; the ID itself if the city does not know it. */
  label(id: string): string {
    const i = this.byId.get(id);
    return i === undefined ? id : this.labelOf(i);
  }

  /** Ancestor labels of a node, land first, e.g. ["Shop", "Billing", "Shop.Billing"]. */
  path(index: number): string[] {
    const out: string[] = [];
    if (!this.city) return out;
    for (let i = this.city.parent[index]!; i >= 0; i = this.city.parent[i]!) out.unshift(this.labelOf(i));
    return out;
  }

  /**
   * Another part of the window points at a node (the structure tree): the renderer marks it strongly
   * (`CityRenderer.setPointer`), the camera stays. Not a node state, so no buffer of the whole city is written; the
   * quiet hover of the pointer in the city (`hover`) is left alone. A new city ends it.
   */
  point(index: number | null): void {
    const next = index !== null && this.city && Number.isInteger(index) && index >= 0 && index < this.city.nodeCount ? index : null;
    if (next === this.pointed) return;
    this.pointed = next;
    this.renderer.setPointer?.(next);
  }

  /** The node pointed at (`point`), or null. */
  get pointedAt(): number | null {
    return this.pointed;
  }

  switchMap(on: boolean, transition: "fly" | "cut" = "fly"): boolean {
    // The 2D map has nothing to go back to.
    if (on === this.map || (this.flat && !on)) return false;
    this.map = on;
    this.renderer.setMapView(on, transition);
    return true;
  }

  /**
   * Details of a type that is not the selection (the code panel needs the members of the type it shows). The panel
   * Structure passes request IDs of its own (`dT…`) to tell its answers and refusals; any ID it passes starts with "d".
   */
  requestDetails(id: string, requestId = this.nextId("d")): void {
    this.askDetails(id, requestId);
  }

  /** Every request for details goes here: the answer counts only for the city it was asked for. */
  askDetails(id: string, requestId = this.nextId("d")): void {
    this.detailsAsked.set(requestId, this.cityNo);
    this.bridge.send({ type: "details.request", requestId, id });
  }

  /** Selected types the last city took away, and the selection that stayed (`followProbably`). */
  private dropped: { city: CityPackage; ids: string[]; select: readonly string[] } | null = null;

  /**
   * The changes of the new analysis are there: a selected type that went and has a probable successor (a match on
   * weak evidence, which `city.follow` leaves out) comes back as that successor, unless the user selected something
   * else meanwhile. The window says it is an estimate (`followed` with `estimate`).
   */
  followProbably(): void {
    const d = this.dropped;
    if (!d || this.host.cityChangesPending) return;
    this.dropped = null;
    if (d.city !== this.city || this.current.select !== d.select) return;
    const pairs = probableSuccessors(d.ids, this.host.cityChanges, (id) => this.byId.has(id));
    if (pairs.length === 0) return;
    const map = new Map(pairs);
    // Not an action of the user: the server hears the selection as it heard the one that followed for sure.
    this.current = { ...this.current, select: [...this.current.select, ...pairs.map(([, to]) => to)] };
    this.host.afterSelectionChange();
    this.host.reportState();
    this.emit({ type: "followed", next: (id) => map.get(id), estimate: pairs });
    this.emit({ type: "changed" });
  }

  loadCity(city: CityPackage, arrivedAt: number, follow: FollowIds | null = null): void {
    const previous = this.city;
    const known = this.byId;
    // The history is per node of the city before: a full city takes it over by ID until the server sends its own.
    if (previous && previous !== city && this.host.churnShown) {
      const carried = carryChurn(previous, this.host.churnShown, city);
      this.host.churnShown = carried;
      this.host.churnCarried = carried !== null;
      this.host.churnNo++;
    }
    // A walk of the lens Path went along the old city: its way may be gone, so it ends with it.
    if (previous && this.host.local.active) this.host.local.clear();
    this.city = city;
    this.cityNo++;
    // A folded type (`CityPackage.folded`) is found at the building it is folded into: a selection, a tour or a
    // bookmark that names it shows that building, and keeps its ID.
    this.byId = nodeIdIndex(city);
    // Renamed types, districts and projects: what the view holds by ID takes the new ID, and what the new city no
    // longer has leaves the selection, so no empty card stays. Only a full city decides what is gone.
    const scene = this.current;
    let reopen = false;
    if (follow) {
      this.current = followScene(this.current, follow);
      this.host.reading.follow(follow);
      reopen = this.current.open !== null && this.current.open.symbol !== scene.open?.symbol;
      if (this.host.openType !== null) this.host.openType = follow(this.host.openType) ?? this.host.openType;
      this.host.build.follow(follow);
      this.emit({ type: "followed", next: follow });
    }
    // An ID the previous city did not have either (an alias the server resolved) is left to the server.
    if (city.stage === "full") {
      const held = this.current.select;
      this.current = keepKnown(this.current, (id) => this.byId.has(id) || !known.has(id));
      // Selected types that went: the changes of this analysis may name a probable successor (a weak match).
      const dropped = held.filter((id) => !this.current.select.includes(id));
      this.dropped = dropped.length > 0 ? { city, ids: dropped, select: this.current.select } : null;
    }
    const sceneChanged = this.current !== scene;
    this.host.states = new Uint8Array(city.nodeCount);
    this.host.hovered = null;
    // The renderer ends the mark with `load`.
    this.pointed = null;
    this.host.paint = null;
    this.host.paintNo++;
    this.host.coloured = false;
    this.host.shownColors = null;
    this.host.shownPalette = undefined;
    this.host.arcsHeld = false;
    this.host.spotlight = null;
    // Relations between members belong to the model that was replaced. The opened building stays open if its
    // type is still there; the renderer starts without it and gets it again with the first paint.
    this.host.memberRelations.clear();
    this.host.memberRequests.clear();
    this.host.memberPaint = null;
    this.host.cut = null;
    this.host.floorHover = null;
    this.host.lastDetails = null;
    this.host.summaries.clear();
    this.host.walkAsked.clear();
    if (this.host.openType && !this.byId.has(this.host.openType)) this.host.clearOpened(false);
    this.host.build.cityChanged();
    this.renderer.load(city);
    this.host.architectureSource.prepare(city);
    // The lens data belongs to the model of this city: asked again with every full city.
    this.host.codeFacts.cityChanged(city.stage === "full");
    // The sites of the last message, in the new city (a new model also brings a new message).
    this.host.applyConstruction();
    this.host.trailDrawn = "";
    this.host.applyTrail();
    this.host.applySignMarks();
    this.host.firstStart.cityLoaded(city, previous, arrivedAt);
    // Re-apply what the scene says to the new package: selection, arcs, details, camera.
    this.host.requestArcs();
    this.host.updateStates();
    this.host.requestSelectedDetails();
    if (this.current.camera && this.current.camera.frame.length > 0) {
      this.host.flyTo(this.indices(this.current.camera.frame), this.current.camera.distance, "cut");
    }
    if (reopen && this.current.open) this.host.requestSource(this.current.open.symbol, this.current.open.line);
    // The server hears of the selection that followed or went, so the shared scene says the same; and of the special
    // places the new city draws, where they changed (`look` names them).
    const special = this.host.drawnSpecial();
    const carParks = this.host.drawnCarParks();
    const drawnChanged = (special ? JSON.stringify(special) : "") !== this.host.specialReported || (carParks ? JSON.stringify(carParks) : "") !== this.host.carParksReported;
    if (sceneChanged || (drawnChanged && this.host.leading && this.host.online && this.host.viewId !== null)) this.host.reportState();
  }

  selectedIndices(): number[] {
    return this.indices(this.current.select);
  }

  indices(ids: readonly string[]): number[] {
    const out: number[] = [];
    for (const id of ids) {
      const i = this.byId.get(id);
      if (i !== undefined) out.push(i);
    }
    return out;
  }

  nextId(prefix: string): string {
    return `${prefix}${++this.requestNo}`;
  }

  emit(event: ViewAppEvent): void {
    this.listeners.forEach((l) => l(event));
  }
}
