/**
 * The context the parts of the window share. `startWindow` (`../window.ts`) runs the parts one after another; each
 * part puts what others need of it into the context as it starts (`share`): read through a getter, and for a variable
 * that changes a setter as well. A part reads what an earlier part made once at its start, and goes through the
 * context for what changes or what a later part makes. So every part sees the same values it saw when all of them
 * were one function, and a value read before its part has made it fails as it did then.
 */

import type {
  NodeKind,
  CityPackage,
  Focus,
  Lens,
  MemberRelations,
  NoteOrderKind,
  ViewPanelId,
  TodoItem,
  TodoKind,
  TourInfo,
  TypeDetails,
  ViewCapabilities,
} from "@codecivitas/core";
import type { Bridge, HostTopic } from "../../bridge/types.js";
import type { SwitchingRenderer } from "../../render/switch-renderer.js";
import type { Floor } from "../../ui/code.js";
import type { DomainListTab } from "../domain-lens.js";
import type { LivePanels } from "../../ui/live-panel.js";
import type { UnderstoodAction } from "../understood.js";
import type { exportPartsSection } from "../facts-panel.js";
import type { CodePanel } from "../../ui/code-panel.js";
import type { FloorProposals } from "../../ui/floor-proposals.js";
import type { BuildDrag } from "../build-drag.js";
import type { Cockpit, Layout, Zones } from "../../ui/cockpit.js";
import type { viewOf, ViewHistory } from "../../ui/history.js";
import type { MinimapPanel } from "../../ui/minimap-panel.js";
import type { LegendItem, ListModel } from "../../ui/panels.js";
import type { StructurePanel } from "../../ui/structure-panel.js";
import type { SearchBox } from "../../ui/search-box.js";
import type { StartPrompt } from "../start-notice.js";
import type { Command } from "../../ui/search.js";
import type { AppearanceControl } from "../appearance.js";
import type { MotionControl, MotionNotice, MotionSystem } from "../motion.js";
import type { SceneryNotice } from "../scenery-choice.js";
import type { GraphicsControl, GRAPHICS_SETTINGS } from "../graphics.js";
import type { PathAction } from "../path.js";
import type { ChronicleNotice } from "../chronicle.js";
import type { GrowthPeriod } from "../new-growth.js";
import type { ChangeMarks } from "../changes-marks.js";
import type { ConstructionFilter } from "../construction.js";
import type { ProposalGhosts } from "../proposal-ghosts.js";
import type { ViewApp } from "../view-app.js";
import type { CardOp, CrossingOffer, ProposalRow } from "../proposals.js";
import type { TourBar } from "../../ui/tour-bar.js";
import type { TourNew } from "../../ui/tour-new.js";
import type { TourPlayback } from "../tour-player.js";
import type { TourSound } from "../tour-sound.js";
import type { GuideWindow } from "../guide-window.js";
import type { PracticeStart } from "../guide-practice.js";
import type { LanguageControl, LanguageSetting } from "../language.js";
import type { PostcardPanel } from "../../ui/postcard-panel.js";
import type { ViewControl, ViewSetting } from "../view-mode.js";

/** Everything one part of the window uses of another, grouped by the part that makes it. */
export interface WindowContext {
  // window.ts
  readonly doc: Document;
  /** What the parts read of the `WindowOptions` of `startWindow`. */
  readonly options: { readonly guide?: PracticeStart; readonly token?: string };
  readonly $: <T extends HTMLElement>(id: string) => T;
  readonly canvas: HTMLCanvasElement;
  readonly overlay: HTMLElement;
  readonly prefs: import("../first-start.js").SeenStorage;
  readonly language: LanguageControl;
  readonly showSingleKeys: (on: boolean) => void;
  readonly graphics: GraphicsControl;
  cameraFov: number;
  autoTilt: boolean;
  readonly viewSetting: ViewControl;
  readonly renderer: SwitchingRenderer;
  readonly showVeil: (following: boolean) => void;
  readonly capabilities: ViewCapabilities;
  readonly bridge: Bridge;
  readonly lacks: (topic: HostTopic) => boolean;
  readonly unavailable: (topic: HostTopic) => void;
  readonly noChanges: () => boolean;
  readonly appearance: AppearanceControl;
  readonly motion: MotionControl;
  readonly app: ViewApp;
  readonly night: () => boolean;
  readonly history: ViewHistory;
  restoring: boolean;
  readonly cockpit: Cockpit;
  readonly panelOpen: (id: ViewPanelId) => boolean;
  layout: Layout;
  zonesNow: Zones | null;
  readonly detailsById: Map<string, TypeDetails>;
  detailsVersion: number;
  readonly relationsById: Map<string, MemberRelations>;
  readonly relationsAsked: Set<string>;
  readonly detailsOf: (id: string | undefined) => TypeDetails | null;

  // helpers.ts
  readonly city: () => CityPackage | null;
  readonly single: () => number | null;
  readonly whereOf: (i: number) => string;
  readonly go: (index: number | null) => void;
  readonly say: (text: string, action?: {
      label: string;
      run: () => void;
  }) => void;
  readonly focusOf: () => Focus;
  readonly withoutKinds: (f: Focus) => Focus;
  readonly selectMembers: (members: readonly number[]) => void;
  readonly metricKey: () => string;
  domainTab: DomainListTab;
  readonly domainDrafts: Map<string, string>;
  readonly previewDrafts: () => void;
  readonly layerDrafts: Map<string, string>;
  readonly previewLayerDrafts: () => void;
  readonly catalogLenses: () => ("architecture" | "changes" | "complexity" | "domain" | "effects" | "health" | "hotspots" | "impact" | "layers" | "overview" | "path" | "relations" | "security" | "unused" | "wiring")[];
  readonly sightChoices: () => {
      label: string;
      options: {
          text: string;
          title: string;
          on: boolean;
          pick: () => void;
      }[];
  }[];
  readonly pathAction: (a: PathAction) => void;
  readonly setLens: (lens: Lens) => void;
  readonly back: () => void;
  readonly forward: () => void;
  readonly restore: (v: ReturnType<typeof viewOf>) => void;

  // question.ts
  readonly askLabel: () => string;
  readonly chatWith: () => string;
  readonly agentName: () => string;
  readonly questionText: () => string;
  readonly questionDialog: HTMLDialogElement;
  readonly openQuestion: (text: string, anchor?: HTMLElement, title?: string, example?: boolean) => void;
  readonly ask: (anchor?: HTMLElement) => void;

  // header.ts
  readonly backButton: HTMLButtonElement;
  readonly forwardButton: HTMLButtonElement;
  readonly path: HTMLElement;
  pathKey: string;
  readonly renderPath: () => void;

  // code-panel.ts
  readingMember: string | null;
  readonly cardMembers: Map<string, HTMLElement>;
  readonly typeSimpleName: (typeId: string) => string;
  readonly code: CodePanel;
  readonly openMember: (typeId: string, floor: Floor) => void;
  readonly openBuilding: (index: number, symbol?: string) => void;
  readonly toggleCode: () => void;
  readonly trail: {
      type: string;
      member: string;
  }[];
  trailType: string | null;
  followedAt: number;
  readonly goToMember: (typeId: string, memberId: string) => void;
  readonly follow: (typeId: string, memberId: string) => void;
  readonly stepBack: () => boolean;

  // commands.ts
  readonly commands: () => Command[];
  readonly runCommand: (id: string) => void;

  // bookmarks.ts
  readonly labelOfId: (id: string) => string | null;
  readonly openBookmarkForm: () => void;
  readonly goBookmark: (name: string) => void;
  readonly search: SearchBox;

  // display.ts
  readonly appearanceButton: HTMLButtonElement;
  readonly renderAppearance: () => void;
  readonly graphicsLevel: () => import("../graphics.js").DetailLevel;
  readonly setGraphics: (setting: (typeof GRAPHICS_SETTINGS)[number]) => void;
  readonly toggleMap: () => void;
  readonly setView: (setting: ViewSetting) => void;
  readonly setLanguage: (setting: LanguageSetting) => void;
  readonly relocalize: () => void;
  readonly postcard: PostcardPanel;
  readonly openPostcard: () => void;

  // data-state.ts
  readonly analysisContext: () => {
      since: number | null;
      agent: string | null;
      surveying: "resurvey" | "undo" | null;
      aicb: import("@codecivitas/core").LiveAicbInfo | null;
  };
  readonly analysisNow: () => import("../../ui/analysis.js").AnalysisDetails;
  readonly reanalyze: () => void;
  readonly analysisBlock: (box: HTMLElement, head: boolean) => void;
  readonly focusSettings: (kindsOnly?: boolean) => HTMLElement;
  readonly swatch: (kind: string, color?: string) => HTMLSpanElement;
  readonly renderLost: () => void;
  readonly renderData: () => void;

  // filter-bar.ts
  readonly filters: HTMLElement;
  filtersKey: string;
  readonly renderFilters: () => void;

  // notes.ts
  readonly card: HTMLElement;
  cardKey: string;
  noteDraft: { target: string; kind: NoteOrderKind; reason: string } | null;
  noteFocus: boolean;
  readonly notesKeyOf: (id: string | undefined) => string;
  readonly goTo: (id: string) => void;
  readonly copySentence: (what: string) => Promise<void>;
  readonly openNote: (target: string, kind?: NoteOrderKind) => void;
  readonly closeNote: () => void;
  readonly noteList: (d: TypeDetails) => HTMLElement | null;
  readonly noteForm: (d: TypeDetails) => HTMLElement;

  // todo-list.ts
  todoDraft: { target: string; kind: TodoKind; text: string; id?: number } | null;
  todoFocus: boolean;
  todoFilter: TodoKind | null;
  siteFilter: ConstructionFilter;
  constructionTick: number;
  trailTick: number;
  todoShowDone: boolean;
  readonly todosKeyOf: (id: string | undefined) => string;
  readonly openTodo: (target: string, entry?: TodoItem) => void;
  readonly closeTodo: () => void;
  readonly openTodoForSelection: () => void;
  readonly copyText: (text: string, what: string) => Promise<void>;
  readonly todoList: (target: string) => HTMLElement | null;
  readonly todoForm: (target: string) => HTMLElement;

  // proposals.ts
  proposalDraft: { target: string; op: CardOp; value: string; project: string } | null;
  proposalFocus: boolean;
  readonly ghosts: ProposalGhosts;
  readonly proposalsKeyOf: (id: string | undefined) => string;
  readonly frameProposal: () => boolean;
  readonly floorProposals: FloorProposals;
  readonly openProposal: (target: string, op: CardOp, name: string) => void;
  readonly closeProposal: () => void;
  readonly proposalButtons: (row: ProposalRow) => HTMLElement;
  readonly showBuildings: (ids: string[]) => void;
  readonly proposalCheck: (row: ProposalRow) => HTMLElement | null;
  readonly proposalSection: (target: string) => HTMLElement | null;
  readonly proposalForm: (i: number, name: string) => HTMLElement;
  crossing: CrossingOffer | null;
  buildDrag: BuildDrag | null;
  pinKey: string;
  readonly renderPins: () => void;

  // build-mode.ts
  resetAsked: boolean;
  surveyAsked: boolean;
  surveyNote: { text: string; mark: unknown } | null;
  readonly buildKeyOf: (id: string | undefined) => string;
  readonly shortName: (id: string) => string;
  readonly buildSection: (i: number, kind: NodeKind) => HTMLElement | null;
  readonly toggleBuild: (on?: boolean, note?: string) => void;
  readonly openDomainField: () => void;
  readonly askSurvey: () => void;
  readonly undoSurvey: () => void;
  readonly buildUndo: () => void;
  readonly buildRedo: () => void;
  readonly askReset: () => void;
  buildBarKey: string;
  readonly renderBuild: () => void;

  // card.ts
  readonly markUnderstood: (id: string, action: UnderstoodAction) => void;
  readonly memberLabelOf: (id: string) => string;
  domainFocus: string | null;
  readonly renderCard: () => void;
  /** Copies the way of the lens Path, the selection with its neighbours, or the projects as a Mermaid diagram. */
  readonly copyDiagram: () => Promise<void>;

  // list-panel.ts
  readonly listBody: HTMLDivElement;
  listKey: string;
  listCache: { key: string; model: ListModel | null } | null;
  countCache: { key: string; count: number | null } | null;
  readonly listRowCount: () => number | null;
  readonly toggleList: () => void;
  readonly toggleStructure: () => void;
  readonly renderList: () => void;

  // legend.ts
  readonly lensLegend: (kinds?: ReadonlySet<string>) => LegendItem[];
  legendKey: string;
  legendNow: readonly LegendItem[];
  legendMore: HTMLButtonElement | null;
  readonly renderLegend: () => void;
  readonly legendSection: HTMLDivElement;
  readonly renderKeyContent: (into: HTMLElement) => void;

  // caption.ts
  readonly caption: HTMLElement;
  readonly welcome: HTMLElement;
  readonly openSoundSettings: () => void;
  readonly tourSound: TourSound;
  startPromptShown: boolean;
  readonly renderCaption: () => void;
  readonly suggest: HTMLElement;
  readonly suggestText: HTMLElement;

  // tour-bar.ts
  readonly win: Window & typeof globalThis;
  readonly reducedMotion: () => boolean;
  readonly tourBox: HTMLElement;
  readonly playback: TourPlayback;
  presenting: boolean;
  readonly setPresenting: (on: boolean) => void;
  readonly tourBar: TourBar;
  tourShown: boolean;
  lastTour: { id: number; state: TourInfo["state"] } | null;
  readonly renderTourBar: () => void;
  readonly cityFirst: () => void;
  readonly startTour: (name: string) => void;

  // map.ts
  minimapWanted: boolean;
  readonly changeMarks: ChangeMarks;
  readonly minimap: MinimapPanel;
  readonly toggleMinimap: () => void;
  readonly renderMap: () => void;
  readonly placePointerEdge: () => void;
  readonly pointAt: (i: number | null) => void;

  // structure.ts
  readonly structurePanel: StructurePanel;
  readonly renderStructure: () => void;

  // cockpit.ts
  readonly top: HTMLElement;
  readonly rail: HTMLElement;
  readonly panelBox: HTMLElement;
  readonly panelTitle: HTMLElement;
  readonly panelBody: HTMLElement;
  readonly panelPin: HTMLButtonElement;
  readonly codeBox: HTMLElement;
  readonly lensChip: HTMLButtonElement;
  readonly areaList: () => import("../../ui/cockpit.js").Area[];
  readonly areaName: (id: ViewPanelId) => string;
  readonly railButtons: Map<"agent" | "lenses" | "list" | "places" | "settings" | "structure" | "tours" | "upkeep", HTMLButtonElement>;
  railFor: string;
  readonly bodies: Record<"agent" | "lenses" | "list" | "places" | "settings" | "structure" | "tours" | "upkeep", HTMLElement>;
  readonly panelKeys: Map<"agent" | "lenses" | "list" | "places" | "settings" | "structure" | "tours" | "upkeep", string>;
  readonly layoutZones: () => void;
  readonly setPanel: (next: ViewPanelId | null, byUser?: boolean) => void;
  readonly panelChanged: (before: ViewPanelId | null, byUser: boolean) => void;
  readonly togglePanel: (id: ViewPanelId | null, byUser?: boolean) => void;
  readonly openPanel: (id: ViewPanelId) => void;
  readonly closePanel: () => void;
  readonly renderRail: () => void;
  readonly renderLensChip: () => void;
  chipFitFor: string;
  readonly fitTopBar: () => void;
  readonly rebuild: (id: ViewPanelId, key: string, build: (body: HTMLElement) => void) => void;
  readonly section: (body: HTMLElement, title: string) => void;
  readonly item: (title: string, sub: string, onClick: () => void, options?: {
      pressed?: boolean;
      key?: string;
      count?: string;
      hint?: string;
  }) => HTMLButtonElement;
  readonly para: (text: string, cls?: string) => HTMLParagraphElement;
  readonly sentenceBox: (cls: string, label: string, sentences: readonly string[], name?: string) => HTMLElement;
  readonly radios: (label: string, options: {
      text: string;
      on: boolean;
      title?: string;
      disabled?: boolean;
      pick: () => void;
  }[]) => HTMLDivElement;
  readonly partSwitch: (sw: NonNullable<ReturnType<typeof exportPartsSection>>["switches"][number], changed: () => void) => HTMLButtonElement;
  readonly partsSection: (body: HTMLElement, only?: "testedBy" | "diagnostics" | "insights") => void;
  readonly coverageFileSection: (body: HTMLElement) => undefined;

  // lenses-panel.ts
  readonly renderLenses: () => void;

  // places-panel.ts
  readonly renderPlaces: () => void;

  // tours-panel.ts
  tourEditing: boolean;
  lastTourSave: { name?: string; overwrite?: boolean } | null;
  readonly showTourConflict: () => void;
  readonly tourNew: TourNew;
  readonly renderTours: () => void;

  // agent-panel.ts
  suggestionText: string | null;
  readonly renderAgent: () => void;

  // settings-panel.ts
  readonly openLayerStyle: () => void;
  readonly renderSettingsPanel: () => void;

  // upkeep.ts
  readonly chronicleUnseen: () => number;
  readonly openChronicle: () => void;
  readonly renderUpkeep: () => void;
  readonly noticeBox: HTMLElement;
  readonly notice: ChronicleNotice;
  readonly renderNotice: () => void;
  readonly growNew: (period: GrowthPeriod) => void;

  // motion-notice.ts
  readonly motionNotice: MotionNotice;
  readonly sceneryNotice: SceneryNotice;
  motionSystem: MotionSystem;
  guideOpen: () => boolean;
  readonly renderMotionNotice: () => void;

  // start-check.ts
  readonly startPrompt: StartPrompt;
  readonly renderStart: () => void;
  readonly renderPanel: () => void;
  readonly focusZone: (back: boolean) => void;

  // refresh.ts
  readonly refresh: () => void;
  readonly livePanels: LivePanels;
  readonly renderCodeTools: () => void;

  // input.ts
  readonly lensHoverWord: (c: CityPackage, building: number) => string | null;
  readonly noteCamera: () => void;

  // guide.ts
  readonly guide: GuideWindow;
}

/** Puts a part's share into the context: its getters (and setters) as they are, so they stay live. */
export function share<K extends keyof WindowContext>(ctx: WindowContext, parts: Pick<WindowContext, K>): void {
  Object.defineProperties(ctx, Object.getOwnPropertyDescriptors(parts));
}
