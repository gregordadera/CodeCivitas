/**
 * What the user does to the scene of the view app (`ViewApp`): select, focus, change lens, go back to an earlier view,
 * frame, fly and switch the map. Each change asks for the arcs it needs and tells the server as a user action.
 */

import {
  DEFAULT_FOCUS,
  mergeScene,
  NodeKind,
  type CameraDistance,
  type Focus,
  type Lens,
  type LensMetric,
  type PathMode,
} from "@codecivitas/core";
import { needsReframe } from "../../render/framing.js";
import { complexityChoice } from "../complexity.js";
import { layerChoice } from "../layers.js";
import { pathFrameNodes } from "../path.js";
import { hotspotChoice } from "../hotspots.js";
import type { HealthView } from "../health-lens.js";
import type { ViewAppHost } from "./host.js";

/** What this part reads and calls of the view app and its other parts (`host.ts`). */
export type NavigationHost = Pick<
  ViewAppHost,
  | "askDetails"
  | "byId"
  | "city"
  | "current"
  | "emit"
  | "firstStart"
  | "flushAcks"
  | "idOf"
  | "map"
  | "metricOf"
  | "paintCutaway"
  | "paintNo"
  | "paintedTogether"
  | "pathAnswer"
  | "pathView"
  | "reading"
  | "relations"
  | "relationsContext"
  | "rememberMetric"
  | "renderer"
  | "repaint"
  | "reportAfterFlight"
  | "requestMemberArcs"
  | "restoreOpen"
  | "selectedIndices"
  | "switchMap"
  | "togetherOn"
  | "updateStates"
  | "userAction"
>;

export class Navigation {
  constructor(private readonly host: NavigationHost) {}

  /**
   * Click: select a node (or clear with null). `fly` also frames it, or moves the current view with `keep-view`. `toggle`
   * adds the node to the selection or takes it out (Ctrl+click). `via` names the action for the server.
   */
  select(index: number | null, options: { fly?: boolean | "keep-view"; toggle?: boolean; via?: "select" | "search" } = {}): void {
    const id = index === null || index === 0 ? null : this.host.idOf(index);
    let select = id ? [id] : [];
    if (options.toggle && id) select = this.host.current.select.includes(id) ? this.host.current.select.filter((s) => s !== id) : [...this.host.current.select, id];
    this.host.current = { ...this.host.current, select };
    this.afterSelectionChange();
    if (options.fly && index !== null) this.flyTo(this.host.selectedIndices(), undefined, "fly", options.fly === "keep-view");
    this.host.userAction(options.via ?? "select", id ?? undefined);
  }

  /** Several nodes at once, e.g. a chip removed from the filter bar. Unknown IDs are dropped. */
  setSelection(ids: readonly string[], options: { fly?: boolean } = {}): void {
    this.host.current = { ...this.host.current, select: ids.filter((id) => this.host.byId.has(id)) };
    this.afterSelectionChange();
    if (options.fly) this.flyTo(this.host.selectedIndices());
    this.host.userAction("select", this.host.current.select[0]);
  }

  /**
   * A change in the build mode, for the server's record of what the user did (`look`) and for the priority of
   * the user: a scene of the agent right after it becomes a suggestion.
   */
  noteBuild(target?: string): void {
    this.host.userAction("build", target);
  }

  /** Direction, depth, kinds and rest of the relations focus (lens settings, filter bar). */
  setFocus(focus: Focus): void {
    this.host.current = { ...this.host.current, focus: { ...focus } };
    this.afterSelectionChange(false);
    this.host.userAction("focus");
  }

  /**
   * Back and forward, bookmarks: selection, lens and focus of an earlier view. The camera frames `frame` if given
   * (a bookmark without selection keeps its place), else the selection. Symbols that are gone are left out.
   */
  restoreView(view: { select: readonly string[]; lens: Lens; metric?: LensMetric; path?: PathMode; healthView?: HealthView; focus: Focus | null; frame?: readonly string[]; map?: boolean; open?: string | null }): void {
    // A view that was seen on the map comes back as a map, one from the city as the city; a bookmark has no
    // say in this and keeps what is on.
    if (view.map !== undefined) this.host.switchMap(view.map);
    // The same for the code: a view comes back with the member that was open in it (or with the panel closed).
    if (view.open !== undefined) this.host.restoreOpen(view.open);
    this.host.togetherOn = false;
    const select = view.select.filter((id) => this.host.byId.has(id));
    const frame = view.frame ? view.frame.filter((id) => this.host.byId.has(id)) : select;
    const selectionChanged = select.length !== this.host.current.select.length || select.some((id, k) => id !== this.host.current.select[k]);
    const painted = this.host.paintNo;
    const before = this.host.current;
    this.host.current = { ...this.host.current, select, lens: view.lens, focus: view.focus, camera: { frame: [...frame] } };
    // The metric of a lens that colours by one comes back with the view; a view without one shows the default.
    if (view.metric !== undefined || view.lens === "complexity" || view.lens === "layers" || view.lens === "hotspots") this.host.current = mergeScene(this.host.current, { metric: view.metric ?? null });
    // The question of the lens Path the same way: a view of the lens without one asks what its selection implies.
    if (view.path !== undefined || view.lens === "path") this.host.current = mergeScene(this.host.current, { path: view.path ?? null });
    // The view of the lens Health: a view that saved one brings it back; one without keeps the window's.
    if (view.healthView !== undefined) this.host.current = mergeScene(this.host.current, { healthView: view.healthView });
    this.host.rememberMetric();
    this.afterSelectionChange(selectionChanged);
    if (this.host.paintNo === painted && (before.lens !== this.host.current.lens || before.metric !== this.host.current.metric || before.path !== this.host.current.path || before.healthView !== this.host.current.healthView)) {
      this.host.repaint();
      this.host.updateStates();
    }
    if (before.healthView !== this.host.current.healthView) this.host.paintCutaway();
    this.flyTo(frame.map((id) => this.host.byId.get(id)!));
    this.host.userAction("camera");
  }

  setLens(lens: Lens): void {
    if (lens === this.host.current.lens) return;
    this.host.current = { ...this.host.current, lens, focus: lens === "relations" ? (this.host.current.focus ?? { ...DEFAULT_FOCUS }) : this.host.current.focus };
    // The metric chosen last in this lens comes back, though the other lens with metrics changed the scene's one.
    const remembered = lens === "complexity" ? this.host.metricOf.complexity : lens === "layers" ? this.host.metricOf.layers : lens === "hotspots" ? this.host.metricOf.hotspots : undefined;
    const own = lens === "complexity" ? complexityChoice(this.host.current.metric) : lens === "layers" ? layerChoice(this.host.current.metric) : lens === "hotspots" ? hotspotChoice(this.host.current.metric) : undefined;
    if (remembered && !own) this.host.current = mergeScene(this.host.current, { metric: remembered });
    const painted = this.host.paintNo;
    this.requestArcs();
    // Lenses without arcs (Structure, Unused, Changes) ask the server for the same nothing: paint the new one anyway.
    if (this.host.paintNo === painted) this.host.repaint();
    this.host.updateStates();
    this.host.userAction("lens", lens);
  }

  /**
   * Click on a collapsed arc end ("12 callers in Web"): opens it, so its buildings appear one by one.
   * Returns false if the node is not a collapsed end; the caller then treats the click as a selection.
   */
  expandRelation(index: number): boolean {
    const id = this.host.idOf(index);
    if (!this.host.relations.expand(this.host.relationsContext(), id)) return false;
    this.host.userAction("focus", id);
    return true;
  }

  /**
   * Brings an opened building close enough to read its floors: the camera frames it alone, from the side. Used
   * when the user opens a building; a scene from Claude brings its own camera request.
   */
  frameOpened(index: number): void {
    if (!this.host.city || index <= 0 || index >= this.host.city.nodeCount) return;
    this.host.current = { ...this.host.current, camera: { frame: [this.host.idOf(index)], distance: "close" } };
    // An interrupted flight still counts as done: the user took over.
    void this.host.renderer.frame({ nodes: [index], distance: "floors", transition: "fly" }).then(
      () => this.host.reportAfterFlight(),
      () => this.host.reportAfterFlight(),
    );
    this.host.userAction("camera");
  }

  /**
   * The camera frames nodes the window chose (a proposal with where it starts and ends, the members of a large
   * cycle) without selecting them. The scene keeps its camera request; the server hears what is in view after the
   * flight.
   */
  frameNodes(nodes: readonly number[]): void {
    void this.flyTo([...nodes]);
  }

  /**
   * How much of the selection is in the free part of the city now (`CityRenderer.framedShare`), with the nodes it
   * was asked for; null without a selection, while a flight is under way or when the renderer cannot tell. The window
   * asks before it changes the room of the city and hands the answer to `keepFramed` afterwards.
   */
  framedNow(): { nodes: number[]; share: number } | null {
    const nodes = this.host.selectedIndices();
    if (nodes.length === 0 || !this.host.renderer.framedShare || this.host.renderer.flying) return null;
    return { nodes, share: this.host.renderer.framedShare(nodes) };
  }

  /**
   * After the room of the city changed (the code panel or a panel opened or closed): brings the selection back into
   * the free part when it was framed before and is covered now (`needsReframe`), with the gentlest move
   * (`glideIntoFree`). Nothing moves for a selection that is still free, one the user had moved aside, a changed
   * selection, or while a flight is under way. The scene keeps its camera request; the server hears what is in view.
   */
  keepFramed(before: { nodes: number[]; share: number } | null): boolean {
    if (!before || !this.host.city || !this.host.renderer.framedShare || !this.host.renderer.glideIntoFree || this.host.renderer.flying) return false;
    const now = this.host.selectedIndices();
    if (now.length !== before.nodes.length || now.some((n, k) => n !== before.nodes[k])) return false;
    if (!needsReframe(before.share, this.host.renderer.framedShare(now))) return false;
    void this.host.renderer.glideIntoFree(now).then(
      () => this.host.reportAfterFlight(),
      () => this.host.reportAfterFlight(),
    );
    return true;
  }

  /**
   * Map from above on or off (key M): the same city seen straight down, north up. The place in the middle of the
   * view stays the same in both directions.
   */
  setMapView(on: boolean): void {
    if (!this.host.switchMap(on)) return;
    this.host.userAction("camera");
  }

  toggleMapView(): void {
    this.setMapView(!this.host.map);
  }

  /** Home key: whole land. */
  frameLand(): void {
    this.host.current = { ...this.host.current, camera: { frame: [] } };
    this.flyTo([]);
    this.host.userAction("camera");
  }

  /**
   * F key: the selection, or the land without one. In the lens Path the way in front with all its stations, when one
   * is shown: the way is what the user looks at, and its far end may lie in another city.
   */
  frameSelection(): void {
    const way = this.host.current.lens === "path" ? pathFrameNodes(this.host.pathAnswer, this.host.pathView) : null;
    const nodes = way ?? this.host.selectedIndices();
    this.host.current = { ...this.host.current, camera: { frame: way ? way.map((v) => this.host.idOf(v)) : [...this.host.current.select] } };
    this.flyTo(nodes);
    this.host.userAction("camera");
  }

  /** The user moved the camera (drag, wheel, keys). Call at most a few times per second. */
  noteCamera(): void {
    this.host.userAction("camera");
  }

  /** Flies to a node and leaves the selection as it is (a station in the list of the lens Path). */
  lookAt(index: number): void {
    if (!this.host.city || index <= 0 || index >= this.host.city.nodeCount) return;
    void this.flyTo([index], "building");
    this.host.userAction("camera");
  }

  /**
   * Raw input (pointer down, wheel, key press): ends the turning above the building land and the first flight.
   * Says what it ended, so the shell can keep a key or click that only skipped the flight from doing more.
   */
  userInput(): "flight" | "turn" | null {
    const ended = this.host.firstStart.userInput();
    if (ended) this.host.userAction("camera"); // taking the controls is a user action like any other
    return ended;
  }

  /** The first flight again (key I). It is a flight through the city, so it leaves the map. */
  replayFirstFlight(): void {
    this.host.switchMap(false);
    this.host.userAction("camera");
    this.host.firstStart.replay();
  }

  afterSelectionChange(selectionChanged = true): void {
    this.requestArcs();
    this.host.updateStates();
    if (selectionChanged) {
      this.host.reading.select(this.host.current.select.length === 1 ? this.host.current.select[0]! : null);
      this.requestSelectedDetails();
    }
  }

  /**
   * Asks for the details of the one selected building; with none, the card has no details. A selected folded type
   * (`CityPackage.folded`) lies in the building of its file: its own details, by its ID, not those of that building.
   */
  requestSelectedDetails(): void {
    const selected = this.host.selectedIndices();
    const only = selected.length === 1 ? selected[0]! : null;
    if (only !== null && this.host.city?.kind[only] === NodeKind.Building) {
      const ids = this.host.current.select;
      this.host.askDetails(ids.length === 1 ? ids[0]! : this.host.idOf(only));
    } else {
      this.host.emit({ type: "details", details: null });
    }
  }

  /** Selection, lens or focus changed: let the relations lens ask for what it shows now. */
  requestArcs(): void {
    const reset = this.host.relations.request(this.host.relationsContext());
    this.host.requestMemberArcs();
    // The lenses Impact, Architecture and Path answer a new selection here, without the server.
    const lens = this.host.current.lens;
    if (reset || this.host.togetherOn || this.host.paintedTogether || lens === "relations" || lens === "impact" ||
      lens === "architecture" || lens === "path" || lens === "effects" || lens === "wiring") this.host.repaint();
    this.host.flushAcks();
  }

  flyTo(nodes: number[], distance?: CameraDistance, transition: "fly" | "cut" = "fly", keepView = false): Promise<void> {
    if (!this.host.city) return Promise.resolve();
    const request = { nodes, transition, ...(distance ? { distance } : {}), ...(keepView ? { keepView } : {}) };
    // An interrupted flight still counts as done: the user took over, the scene itself was applied. Either way the
    // city shows something else now, and the server hears what.
    return this.host.renderer.frame(request).then(
      () => this.host.reportAfterFlight(),
      () => this.host.reportAfterFlight(),
    );
  }
}
