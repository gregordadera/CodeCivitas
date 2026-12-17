/**
 * What the parts of the view app (`ViewApp`, `../view-app.ts`) read, set and call of each other. Every part names
 * the members it needs as a `Pick` of `ViewAppHost`; `wiring.ts` makes the one object that implements them, each member
 * handed on to the part that owns it (or to `ViewApp` itself). So the parts import none of each other, and what a part
 * depends on is written down in one place.
 */

import type {
  ChronicleInfo,
  CityChanges,
  CityChurn,
  CodeSignsOfType,
  ConstructionInfo,
  EncodedCityChurn,
  Bookmark,
  CameraDistance,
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
  OrdersInfo,
  PanelId,
  ResolvedScene,
  Scene,
  MemberRelations,
  ServerMessage,
  SourceText,
  TodoItem,
  TourFileBroken,
  TourFileInfo,
  TourInfo,
  TypeDetails,
  CoverageInfo,
  UserAction,
  ViewReport,
  ViewState,
  TimelineWire,
  TrailWire,
} from "@codecivitas/core";
import type { Bridge } from "../../bridge/types.js";
import type { Cutaway } from "../../render/cutaway.js";
import type { Appearance } from "../../render/daylight.js";
import type { CityRenderer } from "../../render/types.js";
import type { FloorStack } from "../floors.js";
import type { MemberPaint } from "../member-arcs.js";
import type { RelationsLens, RelationPaint, RelationsContext } from "../relations.js";
import type { FirstStart } from "../first-start.js";
import type { AgentActivity } from "../agents.js";
import type { BuildMode } from "../build-mode.js";
import type { Proposals } from "../proposals.js";
import type { LiveRequests } from "../live.js";
import type { CityActions } from "../city-actions.js";
import type { LayerStyleRequests } from "../layer-style.js";
import type { FoldRequests } from "../fold-choice.js";
import type { SceneryChoice } from "../scenery-choice.js";
import type { ZoningOriginRequests } from "../zoning-origin.js";
import type { ShareRequests } from "../share-requests.js";
import type { LayerStyle } from "../status-fields.js";
import type { UnusedFilter } from "../unused.js";
import type { ChangesFilter } from "../changes.js";
import type { ImpactFilter } from "../impact.js";
import type { ArchitectureFilter, ArchitectureState } from "../architecture.js";
import type { ArchitectureSource } from "../architecture-source.js";
import type { PathView } from "../path.js";
import type { Reading, Understood } from "../understood.js";
import type { HotspotHistory } from "../hotspots.js";
import type { LocalTour } from "../local-tour.js";
import type { FollowIds } from "../follow.js";
import type { CodeFactsSource } from "../code-facts.js";
import type { FactInput } from "../fact-lens.js";
import type { HealthView } from "../health-lens.js";
import type { ViewAppEvent, ViewAppOptions, PendingAck } from "./types.js";

/** The members of the view app and its parts that another part reads, sets or calls. */
export interface ViewAppHost {
  // --- `ViewApp` itself (`../view-app.ts`) ---
  readonly build: BuildMode;
  readonly cityActions: CityActions;
  readonly codeFacts: CodeFactsSource;
  readonly firstStart: FirstStart;
  readonly layerStyles: LayerStyleRequests;
  readonly folds: FoldRequests;
  readonly live: LiveRequests;
  readonly proposals: Proposals;
  readonly sceneries: SceneryChoice;
  understoodVersion: number;
  readonly zoningOrigin: ZoningOriginRequests;
  readonly teamShare: ShareRequests;

  // --- `core.ts` ---
  askDetails(id: string, requestId?: string): void;
  readonly bridge: Bridge;
  readonly byId: Map<string, number>;
  readonly city: CityPackage | null;
  cityArrivedAt: number | null;
  readonly cityNo: number;
  current: ResolvedScene;
  readonly detailsAsked: Map<string, number>;
  emit(event: ViewAppEvent): void;
  readonly flat: Map2dReason | null;
  followProbably(): void;
  idOf(index: number): string;
  indices(ids: readonly string[]): number[];
  label(id: string): string;
  labelOf(index: number): string;
  loadCity(city: CityPackage, arrivedAt: number, follow?: FollowIds | null): void;
  readonly look: Appearance;
  readonly map: boolean;
  readonly monotonic: () => number;
  nextId(prefix: string): string;
  readonly now: () => number;
  readonly options: ViewAppOptions;
  readonly renderer: CityRenderer;
  requestDetails(id: string, requestId?: string): void;
  selectedIndices(): number[];
  switchMap(on: boolean, transition?: "fly" | "cut"): boolean;

  // --- `navigation.ts` ---
  afterSelectionChange(selectionChanged?: boolean): void;
  flyTo(nodes: number[], distance?: CameraDistance, transition?: "fly" | "cut", keepView?: boolean): Promise<void>;
  requestArcs(): void;
  requestSelectedDetails(): void;
  restoreView(view: { select: readonly string[]; lens: Lens; metric?: LensMetric; path?: PathMode; healthView?: HealthView; focus: Focus | null; frame?: readonly string[]; map?: boolean; open?: string | null }): void;
  setLens(lens: Lens): void;

  // --- `scenes.ts` ---
  flushAcks(only?: PendingAck, force?: boolean): void;
  onScene(seq: number, scene: Scene, origin: "llm" | "tour" | "server", panel?: PanelId | null, tour?: { id: number; index: number } | null): void;
  keepLocalScene(): void;
  playLocal(scene: Scene, id: number, index: number): void;

  // --- `reports.ts` ---
  readonly carParksReported: string;
  checkSpecialHidden(): void;
  drawnCarParks(): ViewState["carParks"] | null;
  drawnSpecial(): string[] | null;
  reportAfterFlight(): void;
  reportRelationsIfChanged(): void;
  reportState(): void;
  sendUnsent(): boolean;
  readonly specialReported: string;
  userAction(action: UserAction["action"], target?: string): void;
  readonly userActiveAt: number;

  // --- `solution-lists.ts` ---
  bookmarkList: Bookmark[];
  readonly keptElsewhere: Map<string, string>;
  ordersInfo: OrdersInfo;
  todoList: TodoItem[];

  // --- `server-link.ts` ---
  readonly activity: AgentActivity;
  readonly agent: string | null;
  agentName: string | null;
  generationNo: number;
  helloCount: number;
  readonly layerStyle: LayerStyle;
  readonly leading: boolean;
  linked: boolean;
  modelStatus: ModelStatus;
  readonly online: boolean;
  readonly offline: boolean;
  setLeading(leading: boolean): void;
  statusSinceAt: number | null;
  syncAgents(transition: "fly" | "cut"): void;
  viewId: string | null;

  // --- `footprints.ts` ---
  applyTrail(): boolean;
  receiveTrail(m: ServerMessage & { type: "trail" }): void;
  timelineNo: number;
  timelineOffset: number;
  timelineWire: TimelineWire | null;
  trailDrawn: string;
  readonly trailWire: TrailWire | null;

  // --- `opened-building.ts` ---
  clearOpened(paint?: boolean): void;
  coverageArrived(info: CoverageInfo | null): void;
  cut: Cutaway | null;
  floorHover: number | null;
  lastDetails: TypeDetails | null;
  memberFocus(): { member: string; node: number; typeId: string } | null;
  memberName(id: string): string;
  readonly memberPending: boolean;
  readonly memberRelations: Map<string, MemberRelations>;
  readonly memberRequest: string | null;
  readonly memberRequests: Map<string, string>;
  openType: string | null;
  paintCutaway(): void;
  requestMemberArcs(): void;
  requestSource(id: string, line?: number, file?: number): void;
  restoreOpen(symbol: string | null): void;
  setOpenDetails(details: TypeDetails, paint?: boolean): void;
  sourceArrived(source: SourceText): void;
  readonly sourceRequest: string | null;
  readonly stack: FloorStack | null;

  // --- `painter.ts` ---
  arcsHeld: boolean;
  coloured: boolean;
  hovered: number | null;
  memberPaint: MemberPaint | null;
  paint: RelationPaint | null;
  paintNo: number;
  readonly paintedTogether: boolean;
  readonly relations: RelationsLens;
  relationsContext(): RelationsContext;
  repaint(): void;
  shownColors: Uint16Array | null;
  shownPalette: string[] | undefined;
  spotlight: number | null;
  states: Uint8Array;
  updateStates(): void;
  visibleCounts(): ViewReport["visible"];

  // --- `lens-settings.ts` ---
  readonly architecture: ArchitectureState;
  readonly architectureShown: ArchitectureFilter;
  readonly architectureSource: ArchitectureSource;
  readonly domainPreview: Readonly<Record<string, string>> | null;
  readonly factInput: FactInput;
  readonly facts: CodeFacts | null;
  readonly healthView: HealthView;
  readonly impact: ImpactResult | null;
  readonly impactShown: ImpactFilter;
  readonly metricOf: { complexity?: LensMetric; layers?: LensMetric; hotspots?: LensMetric };
  readonly reading: Reading;
  rememberMetric(): void;
  togetherOn: boolean;
  togetherPaint(): RelationPaint | null;
  understoodData: Understood | null;
  understoodOn: boolean;
  readonly understoodShown: boolean;
  readonly unusedShown: UnusedFilter;

  // --- `city-history.ts` ---
  applyConstruction(): void;
  applySignMarks(): void;
  readonly changes: CityChanges | null;
  readonly changesShown: ChangesFilter;
  chronicleInfo: ChronicleInfo | null;
  chronicleNo: number;
  chronicleReceived: boolean;
  churnCarried: boolean;
  churnNo: number;
  churnShown: CityChurn | null;
  cityChanges: CityChanges | null;
  cityChangesNo: number;
  cityChangesPending: boolean;
  codeSigns: CodeSignsOfType[] | null;
  constructionInfo: ConstructionInfo | null;
  constructionNo: number;
  readonly hotspotHistory: HotspotHistory;
  receiveChurn(encoded: EncodedCityChurn | null): void;
  readonly togetherHistory: { churn: CityChurn | null; carried: boolean };

  // --- `walks.ts` ---
  readonly local: LocalTour;
  noteSummary(d: TypeDetails | null | undefined): void;
  readonly pathAnswer: PathResult | null;
  readonly pathView: PathView;
  readonly summaries: Map<string, string | null>;
  readonly tour: TourInfo | null;
  tourBrokenList: TourFileBroken[];
  tourBuiltinList: TourFileInfo[];
  tourFileList: TourFileInfo[];
  tourInfo: TourInfo | null;
  readonly walkAsked: Set<string>;
}
