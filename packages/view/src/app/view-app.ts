/**
 * ViewApp: the state of one view and the protocol logic between bridge and renderer.
 *
 * - Holds the resolved scene, the selection and the user's recent actions; the server adopts this state.
 * - Applies scenes from the server and answers each with `scene.ack` once the view shows what the report
 *   describes: the camera has arrived and the arcs for a relations focus are there (at most `ackWaitMs`).
 * - The human has priority: an LLM scene less than `USER_PRIORITY_MS` after a user input becomes a suggestion.
 * - Only the leading view keeps its GPU context; the others suspend the renderer.
 * - What the relations lens asks for and how it paints the city is decided in `relations.ts`; this class only
 *   passes the result on to the renderer.
 * - What happens by itself after opening (turning above the building land, growing, first flight) lives in
 *   `first-start.ts`; this class only tells it about cities, scenes and user input.
 * - The map from above (`mapView`) belongs to the view, not to the scene: the user switches it, back and forward
 *   restore it, and a camera request from Claude or the first flight leads back into the city.
 * - The opened building is the type whose code the panel shows (`scene.open`). Its members are drawn as
 *   floors (`floors.ts`); the member in `open.symbol` is the chosen floor. With the relations lens the arcs then
 *   start at that floor and show the relations of the member (`member-arcs.ts`), as long as nothing else is
 *   selected. No field of the scene was added for this: `open.symbol` already names the member.
 *
 * - Buildings under construction (`construction`): the whole state of the last message, handed to the renderer
 *   as sites (`construction.ts`) whenever a city is shown; the opened building marks the floors whose lines changed.
 *
 * - Tours (`tour`, `tours`): the tour as the server holds it is kept and passed on; the scene of a station is
 *   applied like any directed scene, and its confirmation is passed on too (`tourArrived`), so the tour bar
 *   (`tour-player.ts`) starts the text only once the camera has arrived. Tour controls go out with `sendTour` and are
 *   no user input.
 *
 * - The city chronicle (`chronicle`): what the server said last, for the notice, the tab Chronicle and the lens
 *   Changes since the last visit (`ChangesFilter.visit`: the lens paints `report.city` instead of the changes of the last
 *   analysis). A window that comes to the front (focus, visible again) is a sign of the user for the chronicle
 *   (`notePresent`, `ViewState.presentAt`); it is no input, so neither a tour pauses nor a scene of the agent waits.
 *
 * No DOM access here, so the logic runs in Node tests with a fake bridge and a fake renderer. The window shell
 * (`window/input.ts`) wires pointer and keyboard input to the methods in "user input".
 *
 * The class itself keeps no logic: it makes its parts (`view-app/*.ts`, each with the state it owns, named in the
 * constructor) and hands every member of its surface on to the part that owns it. The parts read and call each other
 * only through one host object (`view-app/host.ts`, made in `view-app/wiring.ts`).
 */

import type {
  ChronicleInfo,
  CityChanges,
  CityChurn,
  ConstructionInfo,
  Arc,
  Bookmark,
  CityPackage,
  CodeFacts,
  Focus,
  ImpactResult,
  Lens,
  LensMetric,
  Map2dReason,
  ModelStatus,
  PathMode,
  PathResult,
  NoteOrderKind,
  OrdersInfo,
  ViewPanelId,
  ResolvedScene,
  Scene,
  MemberRelation,
  MemberRelations,
  TodoItem,
  TodoKind,
  Tour,
  TourEdit,
  TourFileBroken,
  TourFileInfo,
  TourInfo,
  TypeDetails,
  ViewMessage,
  TrailSetupWire,
} from "@codecivitas/core";
import type { Bridge, ServerLost, Unsubscribe } from "../bridge/types.js";
import { timeOfDay, type Appearance, type LensLight } from "../render/daylight.js";
import type { CityRenderer, LotMark, TrailPicture } from "../render/types.js";
import type { Floor } from "../ui/code.js";
import type { FloorLens, FloorStack } from "./floors.js";
import { FirstStart } from "./first-start.js";
import { growthChoices, NewGrowth, newBuildingsOf, newGrowthBlocked, type GrowthChoice, type GrowthPeriod, type NewBuildings, type NewGrowthOutcome } from "./new-growth.js";
import { reducedMotion } from "../render/motion-pref.js";
import type { TrailAgentRow, TrailCardText } from "./trail.js";
import type { TimelineFilter, TimelinePanel } from "./timeline.js";
import { BuildMode } from "./build-mode.js";
import { Proposals } from "./proposals.js";
import { LiveRequests } from "./live.js";
import { CityActions } from "./city-actions.js";
import { LayerStyleRequests } from "./layer-style.js";
import { FoldRequests } from "./fold-choice.js";
import { SceneryChoice } from "./scenery-choice.js";
import { ZoningOriginRequests } from "./zoning-origin.js";
import { ShareRequests } from "./share-requests.js";
import { setActiveScenery } from "../render/scenery.js";
import type { LayerStyle } from "./status-fields.js";
import type { UnusedFilter } from "./unused.js";
import type { ChangesFilter } from "./changes.js";
import type { LegendItem } from "../ui/panels.js";
import type { VisitBasis } from "./chronicle.js";
import type { ImpactFilter } from "./impact.js";
import type { ArchitectureFilter, ArchitectureState } from "./architecture.js";
import type { PathView } from "./path.js";
import type { Understood, UnderstoodAction } from "./understood.js";
import type { HotspotHistory } from "./hotspots.js";
import type { FloorVerdict } from "./unused-verdict.js";
import { CodeFactsSource } from "./code-facts.js";
import type { FactInput } from "./fact-lens.js";
import type { HealthView } from "./health-lens.js";
import { makeHost, type ViewAppParts } from "./view-app/wiring.js";
import { ViewCore } from "./view-app/core.js";
import { Navigation } from "./view-app/navigation.js";
import { SceneDesk } from "./view-app/scenes.js";
import { Reports } from "./view-app/reports.js";
import { MessageDesk } from "./view-app/messages.js";
import { SolutionLists } from "./view-app/solution-lists.js";
import { ServerLink } from "./view-app/server-link.js";
import { Footprints } from "./view-app/footprints.js";
import { OpenedBuilding } from "./view-app/opened-building.js";
import { LensPainter } from "./view-app/painter.js";
import { LensSettings } from "./view-app/lens-settings.js";
import { CityHistory } from "./view-app/city-history.js";
import { Walks } from "./view-app/walks.js";
import type { ViewAppEvent, ViewAppOptions } from "./view-app/types.js";

export type { RequestKind, ViewAppEvent, ViewAppOptions } from "./view-app/types.js";
export { FLIGHT_REPORT_MS, PRESENT_NOTE_MS } from "./view-app/reports.js";

export class ViewApp {
  // The parts of the view app (`view-app/*.ts`): each owns its state and reads the others through the host (`view-app/host.ts`).
  private readonly core: ViewCore;
  private readonly nav: Navigation;
  private readonly scenes: SceneDesk;
  private readonly reports: Reports;
  private readonly messages: MessageDesk;
  private readonly lists: SolutionLists;
  private readonly link: ServerLink;
  private readonly trail: Footprints;
  private readonly opened: OpenedBuilding;
  private readonly painter: LensPainter;
  private readonly lenses: LensSettings;
  private readonly history: CityHistory;
  private readonly walks: Walks;
  /** Grows with every change of the marks or of what is said about them: a key for the card and the panels. */
  understoodVersion = 0;
  private readonly unsubscribe: Unsubscribe[] = [];
  /** Building land, build-up and first flight. The shell reads its captions. */
  readonly firstStart: FirstStart;
  /** "Grown anew" (`new-growth.ts`): the buildings new since a point in time rise once more; the others stand. */
  readonly newGrowth: NewGrowth;
  /**
   * The build mode: its requests go out with this view's bridge (IDs starting with "z"), its answers come in
   * through `onMessage`. The window draws it.
   */
  readonly build: BuildMode;
  /** The proposals of the open solution: the list, the requests of this view, what to tell the user. */
  readonly proposals: Proposals;
  /**
   * What the user asks of the whole city: a new analysis and surveying it anew, with its undo.
   * Requests with IDs starting with "v".
   */
  readonly cityActions: CityActions;
  /**
   * The layer direction of the solution: the request of this view, answered by a status that
   * carries the style. Request IDs start with "v", like those of `cityActions`.
   */
  readonly layerStyles: LayerStyleRequests;
  /** Whether the city folds its data types (`fold-choice.ts`): the request to the server and its answer. */
  readonly folds: FoldRequests;
  /** The landscape of the solution: what applies, the user's choice, the request to the server (`scenery-choice.ts`). */
  readonly sceneries: SceneryChoice;
  /**
   * Where the zoning comes from (the repository's or the user's own) and the way between them, for the bar of the
   * build mode (`zoning-origin.ts`). Request IDs start with "z", like those of `build`.
   */
  readonly zoningOrigin: ZoningOriginRequests;
  /**
   * "Share with the team": the user's bookmarks or zoning into the repository's file (`share-requests.ts`). Request
   * IDs start with "h".
   */
  readonly teamShare: ShareRequests;
  /**
   * The lens data of the model shown (`code-facts.ts`): the lenses Domain, Security and Health,
   * the analysis' cycles in the lens Architecture, the package audit, the domain map of the build plan, the parts on
   * request. Request IDs start with "f", "g" and "x".
   */
  readonly codeFacts: CodeFactsSource;
  /** The provider's runtime calls (`live.ts`). Request IDs start with "l". */
  readonly live: LiveRequests;

  constructor(
    private readonly bridge: Bridge,
    private readonly renderer: CityRenderer,
    options: ViewAppOptions = {},
  ) {
    const parts = {} as ViewAppParts;
    const host = makeHost(parts);
    this.core = parts.core = new ViewCore(host, bridge, renderer, options);
    this.nav = parts.nav = new Navigation(host);
    this.scenes = parts.scenes = new SceneDesk(host);
    this.reports = parts.reports = new Reports(host);
    this.messages = parts.messages = new MessageDesk(host);
    this.lists = parts.lists = new SolutionLists(host);
    this.link = parts.link = new ServerLink(host);
    this.trail = parts.trail = new Footprints(host);
    this.opened = parts.opened = new OpenedBuilding(host);
    this.painter = parts.painter = new LensPainter(host);
    this.lenses = parts.lenses = new LensSettings(host);
    this.history = parts.history = new CityHistory(host);
    this.walks = parts.walks = new Walks(host);
    parts.app = this;
    this.firstStart = new FirstStart(renderer, { now: this.core.now, monotonic: this.core.monotonic, ...options.firstStart });
    this.newGrowth = new NewGrowth(renderer, {
      reducedMotion: options.firstStart?.reducedMotion ?? reducedMotion,
      mark: (city, nodes) => this.painter.markNew(city, nodes),
      city: () => this.core.cityPackage,
    });
    this.build = new BuildMode(
      (m) => this.bridge.send(m),
      () => this.core.nextId("z"),
      (note) => this.core.emit(note ? { type: "build", note } : { type: "changed" }),
    );
    this.proposals = new Proposals(
      (m) => this.bridge.send(m),
      () => this.core.nextId("q"),
      (note) => this.core.emit(note ? { type: "proposal", note } : { type: "changed" }),
    );
    this.cityActions = new CityActions(
      (m) => this.bridge.send(m),
      () => this.core.nextId("v"),
      (note) => this.core.emit(note ? { type: "city", note } : { type: "changed" }),
      this.core.now,
    );
    this.folds = new FoldRequests(
      (m) => this.bridge.send(m),
      () => this.core.nextId("v"),
      () => this.core.emit({ type: "changed" }),
    );
    this.layerStyles = new LayerStyleRequests(
      (m) => this.bridge.send(m),
      () => this.core.nextId("v"),
      (note) => this.core.emit(note ? { type: "layerStyle", note } : { type: "changed" }),
    );
    this.sceneries = new SceneryChoice({
      send: (m) => this.bridge.send(m),
      nextId: () => this.core.nextId("v"),
      apply: (scenery) => {
        setActiveScenery(scenery);
        this.renderer.setScenery?.(scenery);
      },
      changed: (what) => this.core.emit(what.scenery || what.note ? { type: "scenery", ...(what.note ? { note: what.note } : {}) } : { type: "changed" }),
      local: this.bridge.limits?.lacks.has("save") === true,
      storage: options.sceneryStorage ?? null,
    });
    this.zoningOrigin = new ZoningOriginRequests({
      send: (m) => this.bridge.send(m),
      nextId: () => this.core.nextId("z"),
      // Said like an answer of the build mode, in its bar's words.
      changed: (note) => this.core.emit(note ? { type: "build", note: { kind: note.kind === "done" ? "info" : "error", text: note.text } } : { type: "changed" }),
      // The steps of the build mode belong to the zoning before the switch: they cannot be undone any more.
      switched: () => {
        this.build.history.clear();
        this.core.emit({ type: "changed" });
      },
    });
    this.teamShare = new ShareRequests({
      send: (m) => this.bridge.send(m),
      nextId: () => this.core.nextId("h"),
      changed: (note) => this.core.emit(note ? { type: "share", note } : { type: "changed" }),
    });
    this.codeFacts = new CodeFactsSource(
      (m) => this.bridge.send(m),
      (prefix) => this.core.nextId(prefix),
      (note) => {
        this.lenses.factsChanged();
        this.core.emit(note ? { type: "facts", note } : { type: "changed" });
      },
    );
    this.live = new LiveRequests(
      (m) => this.bridge.send(m),
      () => this.core.nextId("l"),
      (note) => {
        this.lenses.factsChanged();
        this.core.emit(note ? { type: "live", note } : { type: "live" });
      },
    );
    // Before the first frame, so a window that starts in dark mode never shows the day.
    if (this.core.look === "dark") renderer.setDaylight(timeOfDay(this.core.look, "day"));
  }

  start(): Promise<void> {
    this.unsubscribe.push(
      this.firstStart.subscribe(() => this.painter.onFirstStart()),
      this.bridge.onMessage((m) => this.messages.onMessage(m)),
      this.bridge.onConnectionChange((connected) => {
        this.link.online = connected;
        if (connected) this.link.everOnline = true;
        if (!connected) this.core.detailsAsked.clear();
        // Without the server the agent is out of reach: its aircraft leaves, and lands again with the next `hello`.
        if (!connected && this.link.linked) {
          this.link.linked = false;
          this.link.syncAgents("fly");
        }
        // Nor does anybody say when a call ends: the small aircraft of the calls leave too.
        if (!connected) this.renderer.setAgentCalls?.([], "fly");
        this.core.emit({ type: "changed" });
      }),
    );
    const lostChange = this.bridge.onLostChange?.((lost) => {
      this.link.lost = lost;
      this.core.emit({ type: "changed" });
    });
    if (lostChange) this.unsubscribe.push(lostChange);
    return this.bridge.connect();
  }

  stop(): void {
    if (this.trail.trailTimer !== null) clearInterval(this.trail.trailTimer);
    this.trail.trailTimer = null;
    this.unsubscribe.splice(0).forEach((u) => u());
    this.scenes.acks.forEach((a) => clearTimeout(a.timer));
    this.scenes.acks = [];
    clearTimeout(this.link.workTimer);
    if (this.reports.flightReport !== null) clearTimeout(this.reports.flightReport);
    this.reports.flightReport = null;
    this.firstStart.dispose();
    this.newGrowth.stop();
    this.bridge.close();
  }

  subscribe(listener: (event: ViewAppEvent) => void): Unsubscribe {
    return this.core.subscribe(listener);
  }

  // --- read access for the shell -----------------------------------------------------------------------------

  /** Footprints of the agents shown in the city (a setting of this window). */
  get footprints(): boolean {
    return this.trail.footprints;
  }
  setFootprints(on: boolean): void {
    this.trail.setFootprints(on);
  }
  /** The agents with footprints, newest first, each with its colour. */
  get trailAgentRows(): TrailAgentRow[] {
    return this.trail.trailAgentRows;
  }
  /** Where the trail comes from (the window's guide); null without a solution or from an older server. */
  get trailSetup(): TrailSetupWire | null {
    return this.trail.trailSetup;
  }
  /** Counts the trail messages and switches: a key for what shows the trail. */
  get trailVersion(): number {
    return this.trail.trailVersion;
  }
  /** Counts the timeline messages: a key for the panel that shows it. */
  get timelineVersion(): number {
    return this.trail.timelineVersion;
  }
  /** Whether the server sends a timeline (an older one does not). */
  get hasTimeline(): boolean {
    return this.trail.hasTimeline;
  }
  /** The timeline as the panel shows it now, or null without one; colours are those of the footprints. */
  timelinePanel(filter: TimelineFilter): TimelinePanel | null {
    return this.trail.timelinePanel(filter);
  }
  /** The card's lines about a building's footprints. */
  trailCard(type: string): TrailCardText | null {
    return this.trail.trailCard(type);
  }
  /** The footprints the city shows now (mini map); none while switched off. */
  get trailPrints(): TrailPicture["prints"] {
    return this.trail.trailPrints;
  }

  /** What of the trail the city shows now (legend): nothing while switched off. */
  get trailShown(): { prints: number; glows: boolean; stale: boolean } {
    return this.trail.trailShown;
  }

  get scene(): ResolvedScene {
    return this.core.scene;
  }
  /** Bookmarks of the open solution, as the server keeps them. */
  get bookmarks(): readonly Bookmark[] {
    return this.lists.bookmarks;
  }
  /** Orders to the agent, local notes, the analyser's spelling of code notes and notes no longer needed. */
  get orders(): OrdersInfo {
    return this.lists.orders;
  }
  /** The to-do list of the open solution, as the server keeps it. */
  get todos(): readonly TodoItem[] {
    return this.lists.todos;
  }
  get status(): ModelStatus {
    return this.link.status;
  }
  /** The layer direction the server holds for the solution ("auto" when the status does not say). */
  get layerStyle(): LayerStyle {
    return this.link.layerStyle;
  }
  /** When the phase of the status began (waiting for the agent, a relayout …), ms since 1970; null before any. */
  get statusSince(): number | null {
    return this.link.statusSince;
  }
  get arcs(): readonly Arc[] {
    return this.painter.arcs;
  }
  /** What the relations lens currently shows: mode, collapse level, number of arcs drawn, whether more exist. */
  get relationsInfo(): { mode: string; collapse: string; truncated: boolean; shown: number; pending: boolean; incoming: number; outgoing: number; member: string | null } {
    return this.painter.relationsInfo;
  }
  /**
   * The opened building as floors, for the shell (legend, hover, clicks): null while no building is open or its
   * members are not known yet. `arcs` is true while the arcs start at a floor.
   */
  get floors(): { type: string; node: number; stack: FloorStack; lens: FloorLens; marks?: FloorVerdict[]; complexityUnknown?: boolean; complexityNone?: boolean; changeItems?: LegendItem[]; arcs: boolean; partial: boolean; counts: boolean } | null {
    return this.opened.floors;
  }
  /**
   * Height in metres at which the anchor line of the code panel ends at the opened building: the middle of the
   * floor being read. Undefined when nothing is read or the floors are not shown (map from above): then the roof.
   */
  get readingHeight(): number | undefined {
    return this.opened.readingHeight;
  }
  /** The member being read in the opened building (its floor is marked), with its type; null when none (proposals on floors). */
  get readingFloor(): { type: string; floor: Floor; relations: MemberRelations | null } | null {
    return this.opened.readingFloor;
  }
  /** Callers and callees of the member the arcs start from, for a list; null without such a member. */
  get memberFocusRelations(): MemberRelations | null {
    return this.opened.memberFocusRelations;
  }
  /** Wall-clock time (ms) the current full city arrived; null before. */
  get loadedAt(): number | null {
    return this.core.loadedAt;
  }
  get connected(): boolean {
    return this.link.connected;
  }
  /** The server is gone for more than a moment, and why (`ServerLost`); null while connected or still just retrying. */
  get serverLost(): ServerLost | null {
    return this.link.serverLost;
  }
  get isLeading(): boolean {
    return this.link.isLeading;
  }
  /** Display name of the agent the server talks to ("Claude", "OpenCode", "Codex"); null when unknown. */
  get agent(): string | null {
    return this.link.agent;
  }
  /**
   * Since when this view has known the agent that is connected (wall clock), or null without one. `seenArriving`
   * is false for an agent that was there when the window opened: it connected some time before.
   */
  get agentSince(): { at: number; seenArriving: boolean } | null {
    return this.link.agentSince;
  }
  /** True while the agent counts as working: a scene of its own arrived a moment ago (`WORKING_MS`). */
  get agentWorking(): boolean {
    return this.link.agentWorking;
  }

  get generation(): number {
    return this.link.generation;
  }
  get cityPackage(): CityPackage | null {
    return this.core.cityPackage;
  }
  /**
   * Grows with every city loaded, also one with the same node count: a key for what the window keeps per city (its
   * rows and pins hold node indices of the city they were made from).
   */
  get cityNo(): number {
    return this.core.cityNo;
  }
  /**
   * The tour running now (or ended): a walk along a path this window plays itself ("Walk this path"), else the tour
   * as the server holds it; null before the first tour.
   */
  get tour(): TourInfo | null {
    return this.walks.tour;
  }
  /** The tour on screen is a walk this window plays itself: no agent hears a question at its stations. */
  get localTour(): boolean {
    return this.walks.localTour;
  }
  /** The curated tours in `.codecivitas/tours/` of the open solution, read and checked by the server. */
  get tourFiles(): readonly TourFileInfo[] {
    return this.walks.tourFiles;
  }

  /** The built-in tours the server can make now, started like a saved one by their name. */
  get tourBuiltins(): readonly TourFileInfo[] {
    return this.walks.tourBuiltins;
  }
  /** The files in `.codecivitas/tours/` that cannot play, with the reason (empty from an older server). */
  get tourFilesBroken(): readonly TourFileBroken[] {
    return this.walks.tourFilesBroken;
  }
  /**
   * An edit of the tour of the server: the user's own in the editor of the panel Tours. Like the tour bar's
   * controls it is no navigation input; the server pauses a tour that plays for it.
   */
  editTour(edit: TourEdit): void {
    this.walks.editTour(edit);
  }
  /** Saves the tour of the server: to its file (`name` absent) or as a new one; `reviewed` only from the user. */
  saveTour(options: { name?: string; reviewed: boolean; author?: string; overwrite?: boolean }): void {
    this.walks.saveTour(options);
  }
  /** What this view shows now as the scene of a tour station ("use this view", `stationSceneFromView`). */
  stationSceneNow(): Scene {
    return this.walks.stationSceneNow();
  }
  /**
   * A step of the tour bar or a question at a station. Tour controls and questions are no user input (contracts,
   * "Tours"): neither `userActiveAt` nor `lastActions` changes, so the server does not pause the tour for them.
   */
  sendTour(message: Extract<ViewMessage, { type: "tour.control" | "tour.question" }>): void {
    this.walks.sendTour(message);
  }

  get pendingSuggestion(): boolean {
    return this.scenes.pendingSuggestion;
  }
  /** True while the map from above is on (key M), and always on the 2D map. */
  get mapView(): boolean {
    return this.core.mapView;
  }

  /** Why the window shows the 2D map instead of the 3D city; null while the 3D city shows. */
  get map2d(): Map2dReason | null {
    return this.core.map2d;
  }

  /**
   * The window shows the 2D map from now on (`reason`), or the 3D city again (null). On the map the map from above is
   * on and stays on; the server learns it with the next state.
   */
  setMap2d(reason: Map2dReason | null): void {
    this.core.setMap2d(reason);
  }
  /** Light or dark mode. */
  get appearance(): Appearance {
    return this.core.appearance;
  }
  /**
   * Switches between light and dark mode. Interface and city change together; the city with a soft transition.
   * The scene stays as it is: the appearance belongs to this screen, not to what is shown.
   */
  setAppearance(appearance: Appearance): void {
    this.core.setAppearance(appearance);
  }
  /**
   * What the lens paints, for a second picture of the same city (the mini map): daylight, colour per node with its
   * palette, state bits per node as the lens sets them (without selection and hover). `version` changes whenever
   * any of it does, and with the appearance (`night`).
   */
  get lensPaint(): { version: number; daylight: LensLight; night: boolean; colors: Uint16Array | null; palette: readonly string[] | null; states: Uint8Array | null; strongest: boolean } {
    return this.painter.lensPaint;
  }

  /**
   * The metric the lens on screen shows (`scene.metric`, or the lens's default for this package); null for a lens
   * without metrics. The lenses Complexity and Layers colour by it.
   */
  get metric(): LensMetric | null {
    return this.lenses.metric;
  }

  /**
   * The history of the sources for the lens Hotspots, for the city shown: what the server said last for it, and the
   * columns when they fit it (its own, or those of the city before taken over by ID until its own come).
   */
  get hotspotHistory(): HotspotHistory {
    return this.history.hotspotHistory;
  }
  /** Counts the `churn` messages and the cities, so the window rebuilds what depends on the history. */
  get churnVersion(): number {
    return this.history.churnVersion;
  }

  /** The city shows the types often committed with the selected building instead of the arcs of the lens. */
  get togetherShown(): boolean {
    return this.lenses.togetherShown;
  }

  /** The history as received, for the card: its columns and pairs are of this city unless `carried`. */
  get togetherHistory(): { churn: CityChurn | null; carried: boolean } {
    return this.history.togetherHistory;
  }

  // --- what the user marked as understood --------------------------------------------------------------------------

  get understood(): Understood | null {
    return this.lenses.understood;
  }

  /** The switch "What I know" is on (always in the overview lens: another lens ends it). */
  get understoodShown(): boolean {
    return this.lenses.understoodShown;
  }

  /** Lights what is not marked yet; turns the overview on first. Never set by a scene. */
  setUnderstoodShown(on: boolean): void {
    this.lenses.setUnderstoodShown(on);
  }

  /** The code of this type changed with a new analysis while it was selected. */
  understoodMoved(id: string): boolean {
    return this.lenses.understoodMoved(id);
  }

  /**
   * The user marks a type as understood, takes the mark away, or takes that back. False without a connection: nothing
   * was sent. That it was done comes as an `understood` event.
   */
  changeUnderstood(id: string, action: UnderstoodAction): boolean {
    return this.lenses.changeUnderstood(id, action);
  }

  /** Shows or hides those arcs (the button on the card). A choice of this window: neither scene nor agent knows it. */
  setTogether(on: boolean): void {
    this.lenses.setTogether(on);
  }

  /**
   * The user chooses what the colours of the lens show (panel Lenses, palette). It goes into the scene
   * (`scene.metric`), so the agent and `look` see it, and only colours and states are written anew.
   */
  setMetric(metric: LensMetric | null): void {
    this.lenses.setMetric(metric);
  }

  indexOf(id: string): number | undefined {
    return this.core.indexOf(id);
  }
  idOf(index: number): string {
    return this.core.idOf(index);
  }
  labelOf(index: number): string {
    return this.core.labelOf(index);
  }
  /** Label for an ID; the ID itself if the city does not know it. */
  label(id: string): string {
    return this.core.label(id);
  }
  /** Ancestor labels of a node, land first, e.g. ["Shop", "Billing", "Shop.Billing"]. */
  path(index: number): string[] {
    return this.core.path(index);
  }

  // --- user input --------------------------------------------------------------------------------------------

  /**
   * Click: select a node (or clear with null). `fly` also frames it, or moves the current view with `keep-view`. `toggle`
   * adds the node to the selection or takes it out (Ctrl+click). `via` names the action for the server.
   */
  select(index: number | null, options: { fly?: boolean | "keep-view"; toggle?: boolean; via?: "select" | "search" } = {}): void {
    this.nav.select(index, options);
  }

  /** Several nodes at once, e.g. a chip removed from the filter bar. Unknown IDs are dropped. */
  setSelection(ids: readonly string[], options: { fly?: boolean } = {}): void {
    this.nav.setSelection(ids, options);
  }

  /**
   * A change in the build mode, for the server's record of what the user did (`look`) and for the priority of
   * the user: a scene of the agent right after it becomes a suggestion.
   */
  noteBuild(target?: string): void {
    this.nav.noteBuild(target);
  }

  /** Direction, depth, kinds and rest of the relations focus (lens settings, filter bar). */
  setFocus(focus: Focus): void {
    this.nav.setFocus(focus);
  }

  /**
   * Back and forward, bookmarks: selection, lens and focus of an earlier view. The camera frames `frame` if given
   * (a bookmark without selection keeps its place), else the selection. Symbols that are gone are left out.
   */
  restoreView(view: { select: readonly string[]; lens: Lens; metric?: LensMetric; path?: PathMode; healthView?: HealthView; focus: Focus | null; frame?: readonly string[]; map?: boolean; open?: string | null }): void {
    this.nav.restoreView(view);
  }

  /**
   * Saves the current view under `name` (the server keeps it; one of the same name is replaced). `place` is what
   * the camera should frame when nothing is selected, e.g. the district in the middle of the view.
   */
  saveBookmark(name: string, place: readonly string[] = [], replaces?: string): void {
    this.lists.saveBookmark(name, place, replaces);
  }

  deleteBookmark(name: string): void {
    this.lists.deleteBookmark(name);
  }

  /** Makes an order for the agent: add a code note, or remove one that is no longer needed. The server keeps it. */
  sendOrder(action: "add" | "remove", kind: NoteOrderKind, target: string, reason: string): void {
    this.lists.sendOrder(action, kind, target, reason);
  }

  withdrawOrder(id: number): void {
    this.lists.withdrawOrder(id);
  }

  /** The start check: "Later" closes the prompt for this start, in every window. */
  startCheckLater(): void {
    this.lists.startCheckLater();
  }

  /** The start check: the user asks the agent to check AICB and analyse (`model`) or agrees that it plans the city (`planning`). */
  startCheckAsk(step: "model" | "planning"): void {
    this.lists.startCheckAsk(step);
  }

  saveLocalNote(target: string, kind: NoteOrderKind, reason: string): void {
    this.lists.saveLocalNote(target, kind, reason);
  }

  deleteLocalNote(target: string, kind: NoteOrderKind): void {
    this.lists.deleteLocalNote(target, kind);
  }

  /** Puts a type on the to-do list, or with `id` changes the kind and text of an entry. */
  saveTodo(target: string, kind: TodoKind, text: string, id?: number): void {
    this.lists.saveTodo(target, kind, text, id);
  }

  setTodoDone(id: number, done: boolean): void {
    this.lists.setTodoDone(id, done);
  }

  deleteTodo(id: number): void {
    this.lists.deleteTodo(id);
  }

  /** Goes to a bookmark. False if there is none of that name. */
  openBookmark(name: string): boolean {
    return this.lists.openBookmark(name);
  }

  setLens(lens: Lens): void {
    this.nav.setLens(lens);
  }

  /**
   * Click on a collapsed arc end ("12 callers in Web"): opens it, so its buildings appear one by one.
   * Returns false if the node is not a collapsed end; the caller then treats the click as a selection.
   */
  expandRelation(index: number): boolean {
    return this.nav.expandRelation(index);
  }

  hover(index: number | null): void {
    this.painter.hover(index);
  }

  /**
   * Another part of the window points at a node (the structure tree): the renderer marks it strongly
   * (`CityRenderer.setPointer`), the camera stays. Not a node state, so no buffer of the whole city is written; the
   * quiet hover of the pointer in the city (`hover`) is left alone. A new city ends it.
   */
  point(index: number | null): void {
    this.core.point(index);
  }

  /** The node pointed at (`point`), or null. */
  get pointedAt(): number | null {
    return this.core.pointedAt;
  }

  // --- the opened building ------------------------------------------------------------------------------------

  /** Slab of the opened building under the pointer (`CityRenderer.pickSlab`), or null. */
  hoverFloor(slab: number | null): void {
    this.opened.hoverFloor(slab);
  }

  /**
   * The code panel reports the member being read (scrolling, or a jump): the mark at the building moves there at
   * once. The scene follows a moment later with `noteOpen`. No second computation of the reading line here.
   */
  noteReading(memberId: string | null): void {
    this.opened.noteReading(memberId);
  }

  /** The member a click on a slab goes to, with its type; null for a slab without a place in the source. */
  floorAt(slab: number): { type: string; floor: Floor } | null {
    return this.opened.floorAt(slab);
  }

  /** What a slab is called under the pointer: "Issue · public method · 24 lines". */
  floorTitle(slab: number): string {
    return this.opened.floorTitle(slab);
  }

  /**
   * What the user keeps outside the model, for the lens Unused: local notes, and note lines that are in the file but
   * in no analysis yet. The model's own notes are in the city package.
   */
  get keptElsewhere(): Map<string, string> {
    return this.lists.keptElsewhere;
  }

  /**
   * The member to open at a building that is the far end of an arc from a floor (flow C): the one with
   * the most places in the code. Null if the node is no such end.
   */
  relatedAt(index: number): MemberRelation | null {
    return this.opened.relatedAt(index);
  }

  /**
   * Brings an opened building close enough to read its floors: the camera frames it alone, from the side. Used
   * when the user opens a building; a scene from Claude brings its own camera request.
   */
  frameOpened(index: number): void {
    this.nav.frameOpened(index);
  }

  /**
   * The camera frames nodes the window chose (a proposal with where it starts and ends, the members of a large
   * cycle) without selecting them. The scene keeps its camera request; the server hears what is in view after the
   * flight.
   */
  frameNodes(nodes: readonly number[]): void {
    this.nav.frameNodes(nodes);
  }

  /**
   * "Grown anew": the periods it can count from (since the last visit, since the previous analysis), each with its
   * words, the number of new buildings in the city shown, and why it is off.
   */
  get newGrowthChoices(): GrowthChoice[] {
    return growthChoices({ city: this.core.cityPackage, analysis: this.history.cityChanges, analysisPending: this.history.cityChangesPending, chronicle: this.history.chronicleInfo });
  }

  /** Why "grown anew" cannot run now (no city, the first start runs, the build mode); null when it can. */
  get newGrowthBlocked(): string | null {
    return newGrowthBlocked({ city: this.core.cityPackage, firstStart: this.firstStart.phase, buildMode: this.build.on });
  }

  /**
   * Lets the buildings new in `period` sink and rise again, the others stand; where motion is reduced they light up
   * instead (`still`). The camera frames them first when they are not in view. Returns what was found and the run, or
   * why it cannot run; the window says it.
   */
  growNew(period: GrowthPeriod): { found: NewBuildings; still: boolean; done: Promise<NewGrowthOutcome> } | { refused: string } {
    const blocked = this.newGrowthBlocked;
    if (blocked !== null) return { refused: blocked };
    const choice = this.newGrowthChoices.find((c) => c.period === period);
    const found = choice?.available ? newBuildingsOf(this.core.cityPackage, choice.changes, period) : null;
    if (!found) return { refused: choice?.reason ?? "" };
    const still = this.newGrowth.still;
    return { found, still, done: this.newGrowth.start(found) };
  }

  /**
   * How much of the selection is in the free part of the city now (`CityRenderer.framedShare`), with the nodes it
   * was asked for; null without a selection, while a flight is under way or when the renderer cannot tell. The window
   * asks before it changes the room of the city and hands the answer to `keepFramed` afterwards.
   */
  framedNow(): { nodes: number[]; share: number } | null {
    return this.nav.framedNow();
  }

  /**
   * After the room of the city changed (the code panel or a panel opened or closed): brings the selection back into
   * the free part when it was framed before and is covered now (`needsReframe`), with the gentlest move
   * (`glideIntoFree`). Nothing moves for a selection that is still free, one the user had moved aside, a changed
   * selection, or while a flight is under way. The scene keeps its camera request; the server hears what is in view.
   */
  keepFramed(before: { nodes: number[]; share: number } | null): boolean {
    return this.nav.keepFramed(before);
  }

  /**
   * Map from above on or off (key M): the same city seen straight down, north up. The place in the middle of the
   * view stays the same in both directions.
   */
  setMapView(on: boolean): void {
    this.nav.setMapView(on);
  }

  toggleMapView(): void {
    this.nav.toggleMapView();
  }

  /** Home key: whole land. */
  frameLand(): void {
    this.nav.frameLand();
  }

  /**
   * F key: the selection, or the land without one. In the lens Path the way in front with all its stations, when one
   * is shown: the way is what the user looks at, and its far end may lie in another city.
   */
  frameSelection(): void {
    this.nav.frameSelection();
  }

  /** The user moved the camera (drag, wheel, keys). Call at most a few times per second. */
  noteCamera(): void {
    this.nav.noteCamera();
  }

  /** The panel the cockpit shows now (null: none). `byUser`: the user opened or closed it, which is user activity. */
  notePanel(panel: ViewPanelId | null, byUser = true): void {
    this.reports.notePanel(panel, byUser);
  }

  get panel(): ViewPanelId | null {
    return this.reports.panel;
  }

  /**
   * The window came to the front: it got the focus, or the page became visible again. A sign of the user for the city
   * chronicle, sent as `ViewState.presentAt` by the leading window, at most every `PRESENT_NOTE_MS`. It is no input:
   * `userActiveAt` and `lastActions` stay, so a tour plays on and a scene of the agent is applied, not suggested. A
   * window that does not lead says nothing: it becomes the lead with the user's first real input in it.
   */
  notePresent(): void {
    this.reports.notePresent();
  }

  /** The city chronicle as the server sent it last; null without one (no solution, or an older server). */
  get chronicle(): ChronicleInfo | null {
    return this.history.chronicle;
  }
  /** Counts the `chronicle` messages, so the window rebuilds what depends on them. */
  get chronicleVersion(): number {
    return this.history.chronicleVersion;
  }
  /** Whether the lens Changes can show the changes since the last visit, and why not. */
  get visitBasis(): VisitBasis {
    return this.history.visitBasis;
  }

  get unusedFilter(): UnusedFilter {
    return this.lenses.unusedFilter;
  }

  /**
   * The changes per building the lens Changes shows: since the previous analysis, or since the user's last visit
   * (`ChangesFilter.visit`, the report of the city chronicle). Null when there is nothing to compare (yet).
   */
  get changes(): CityChanges | null {
    return this.history.changes;
  }
  /** The changes since the previous analysis, whatever the lens shows (the line of the window counts these). */
  get analysisChanges(): CityChanges | null {
    return this.history.analysisChanges;
  }
  /** The server is still comparing: the changes follow in a moment. */
  get changesPending(): boolean {
    return this.history.changesPending;
  }
  get changesVersion(): number {
    return this.history.changesVersion;
  }
  get changesFilter(): ChangesFilter {
    return this.history.changesFilter;
  }

  /** Buildings under construction since the last commit; null without the message (an older server). */
  get construction(): ConstructionInfo | null {
    return this.history.construction;
  }
  /** Counts the `construction` messages, so the window rebuilds what depends on them. */
  get constructionVersion(): number {
    return this.history.constructionVersion;
  }

  /** Narrows the lens "changes" (relation-only changes on or off). */
  setChangesFilter(filter: ChangesFilter): void {
    this.history.setChangesFilter(filter);
  }

  /** What the lens Impact shows of the dependents (tests, the uncertain ones). */
  get impactFilter(): ImpactFilter {
    return this.lenses.impactFilter;
  }

  setImpactFilter(filter: ImpactFilter): void {
    this.lenses.setImpactFilter(filter);
  }

  /**
   * The impact of the selection in the lens Impact (`impactOf` over the relations of the package), or null without a
   * full city. Computed in the window, kept for the last few selections.
   */
  get impact(): ImpactResult | null {
    return this.lenses.impact;
  }

  /** What the lens Architecture shows: which findings. */
  get architectureFilter(): ArchitectureFilter {
    return this.lenses.architectureFilter;
  }

  setArchitectureFilter(filter: ArchitectureFilter): void {
    this.lenses.setArchitectureFilter(filter);
  }

  /**
   * The findings of the lens Architecture for the city on screen: the result, `"pending"` while they are computed
   * (asking starts it), null without a full city.
   */
  get architecture(): ArchitectureState {
    return this.lenses.architecture;
  }

  /** Milliseconds the last findings of the lens Architecture took, from the request to the answer. */
  get architectureMs(): number | null {
    return this.lenses.architectureMs;
  }

  /**
   * The answer of the lens Path for the scene (`pathOf` over the relations of the package): the gates without a
   * selection, else the question of `scene.path` or the one the selection implies; null without a full city. Computed
   * in the window, kept for the last few questions.
   */
  get pathAnswer(): PathResult | null {
    return this.walks.pathAnswer;
  }

  /** Which way of the lens Path is in front, and which station a walk shows. */
  get pathView(): PathView {
    return this.walks.pathView;
  }

  /**
   * The user asks another question of the lens Path (`gate`, `between`, `onward`; null: the one the selection
   * implies). It goes into the scene (`scene.path`), so the agent and `look` see it.
   */
  setPath(mode: PathMode | null): void {
    this.walks.setPath(mode);
  }

  /** Another way of the answer in front (the chips "Way 1 2 3"). A setting of the view. */
  setPathWay(way: number): void {
    this.walks.setPathWay(way);
  }

  /**
   * "Walk this path": the way in front as a tour this window plays itself, station by station with the tour bar
   * (`local-tour.ts`). False without a way to walk.
   */
  walkPath(): boolean {
    return this.walks.walkPath();
  }

  /**
   * The window speaks another language: a walk it plays itself says its stations in it at once, at the station it
   * is at (the walk is planned again from what it was planned from). A tour of the server keeps its words; the bar
   * picks a text in the language if the tour has one (`TourPlayback.relocalize`).
   */
  relocalizeWalk(): void {
    this.walks.relocalizeWalk();
  }

  /**
   * The walk along the path as it should become the user's own tour: planned again from what it
   * was planned from, in the window's language, with the documentation summaries of its stations. Summaries not known
   * yet are asked for (every station, not only the first 16 a walk asks for) and waited for up to `waitMs`; what has
   * not come by then is left out, as the walk leaves it out. Null without a walk of this window.
   */
  walkForTour(waitMs = 3000): Promise<Tour | null> {
    return this.walks.walkForTour(waitMs);
  }

  /**
   * The tour of the server, also while a walk of this window covers it (`tour` gives the walk then): a tour of the
   * user's with unsaved edits must not be replaced unseen.
   */
  get serverTour(): TourInfo | null {
    return this.walks.serverTour;
  }

  /**
   * A walk of this window is there (playing, paused or ended) and walks the question the lens Path asks now: the same
   * selection, question and way in front. The lens offers to take over only that walk, not one of another question.
   */
  get walkShown(): boolean {
    return this.walks.walkShown;
  }

  /** Ends a walk of this window and takes it away: the tour of the server shows again. */
  endWalk(): void {
    this.walks.endWalk();
  }

  /** Flies to a node and leaves the selection as it is (a station in the list of the lens Path). */
  lookAt(index: number): void {
    this.nav.lookAt(index);
  }

  /** The frames a lens puts on the ground (Architecture: districts and cities in cycles); null for none. */
  get lensMarks(): readonly LotMark[] | null {
    return this.painter.lensMarks;
  }

  // --- the lens data ---------------------------------------------------------------------------------------------

  /** What the lenses Domain, Security and Health read: the city shown and its lens data. */
  get factInput(): FactInput {
    return this.lenses.factInput;
  }

  /** The lens data with the diagnostics after a save over the analysis. */
  get facts(): CodeFacts | null {
    return this.lenses.facts;
  }

  /**
   * The view of the lens Health shown: the one asked for, else the compiler when it ran, else the refactor list. Asked
   * for by the user (the radios) or the agent (`scene.healthView`): it is part of the scene, so
   * `look` says which view the user sees, and a tour station can show one.
   */
  get healthView(): HealthView {
    return this.lenses.healthView;
  }

  setHealthView(view: HealthView): void {
    this.lenses.setHealthView(view);
  }

  /** The details of the building opened (its floors), or null. */
  get openTypeDetails(): TypeDetails | null {
    return this.opened.openTypeDetails;
  }

  /** The floors show the kind of each method by name (where they would show visibility). */
  get floorKinds(): boolean {
    return this.opened.floorKinds;
  }

  setFloorKinds(on: boolean): void {
    this.opened.setFloorKinds(on);
  }

  /** The preview of the domain map the lens Domain paints while the build plan edits domains; null otherwise. */
  get domainPreview(): Readonly<Record<string, string>> | null {
    return this.lenses.domainPreview;
  }

  /** The build plan edits domains (on) or stopped (off): the lens Domain shows the preview meanwhile. */
  setDomainPreview(on: boolean): void {
    this.lenses.setDomainPreview(on);
  }

  /** Narrows the lens Unused (public types on or off). */
  setUnusedFilter(filter: UnusedFilter): void {
    this.lenses.setUnusedFilter(filter);
  }

  /**
   * Raw input (pointer down, wheel, key press): ends the turning above the building land and the first flight.
   * Says what it ended, so the shell can keep a key or click that only skipped the flight from doing more.
   */
  userInput(): "flight" | "turn" | null {
    return this.nav.userInput();
  }

  /** The first flight again (key I). It is a flight through the city, so it leaves the map. */
  replayFirstFlight(): void {
    this.nav.replayFirstFlight();
  }

  /**
   * Opens the code panel at a type or member (ID). `line` is a line in the file, `file` one of the files of a
   * partial type. The answer arrives as a `source` event; an older answer that arrives later is dropped.
   */
  openCode(id: string, where: { line?: number; file?: number } | number = {}): void {
    this.opened.openCode(id, where);
  }

  /**
   * The code panel moved to another member or line within the text it already has: the scene says so (the LLM
   * sees it in `look`), without asking the server again.
   */
  noteOpen(id: string, line?: number): void {
    this.opened.noteOpen(id, line);
  }

  closeCode(): void {
    this.opened.closeCode();
  }

  /**
   * Details of a type that is not the selection (the code panel needs the members of the type it shows). The panel
   * Structure passes request IDs of its own (`dT…`) to tell its answers and refusals; any ID it passes starts with "d".
   */
  requestDetails(id: string, requestId = this.core.nextId("d")): void {
    this.core.requestDetails(id, requestId);
  }

  /** Members by name for the search; the answer arrives as a `members` event. */
  findMembers(query: string, limit = 20): void {
    this.opened.findMembers(query, limit);
  }

  /**
   * Who calls a member and what it calls, for the code panel and for the arcs from a floor; the answer arrives as
   * a `memberRelations` event. Asked once per member and city: a known answer is handed out again.
   */
  requestMemberRelations(id: string): void {
    this.opened.requestMemberRelations(id);
  }

  acceptSuggestion(): void {
    this.scenes.acceptSuggestion();
  }

  dismissSuggestion(): void {
    this.scenes.dismissSuggestion();
  }

  // --- protocol ----------------------------------------------------------------------------------------------

  // --- opened building: floors and the relations of one member ---------------------------------------------

  // --- states ------------------------------------------------------------------------------------------------

  // --- acks and reports --------------------------------------------------------------------------------------

  // --- helpers -----------------------------------------------------------------------------------------------
}
