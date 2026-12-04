/**
 * Window shell: the page the server serves at `/` ("window" size). Wires the 3D renderer, the WebSocket
 * bridge and the ViewApp to the cockpit (laid out by `src/ui/cockpit.ts`):
 *
 *   location bar  back / forward, path bar (land › city › district › building), lens chip (the active lens as its
 *                 question), search (Ctrl+K), data state ("analysis running", "loaded 2 min ago")
 *   bar           the areas at the left edge (at the bottom of a narrow window); one panel at a time next to it:
 *     Lenses      catalog of the lenses, settings of the active one, the whole legend and the key to the city
 *     Places      the to-do list (T), bookmarks, recent views, map from above and mini map
 *     List (L)    the same result as a sortable table
 *     Tours       the tour running now, the saved tours of the solution (start one), the first flight
 *     Agent       the question for the chat, the agent's suggestion and marks
 *     Settings    appearance (auto, light, dark; also the small switch at the foot of the bar, see
 *                 `appearance.ts`), graphics level (auto, 1 to 5, see `graphics.ts`), the data, the keys
 *   filter bar    what the view shows and why; every restriction removable; floats over the city
 *   card          the selection: name, kind, place, figures with their source, actions
 *   legend        one line at the bottom, changes with the lens
 *   map           bottom left of the city: the map from above (M) and the mini map with field of view, selection
 *                 and marks; see `src/ui/minimap.ts` and `src/ui/minimap-panel.ts`
 *   tour bar      bottom of the city, only during a tour: steps, station list, subtitles, sound, evidence, a
 *                 question at the station; Space, ← → and Esc while it shows. "Present" leaves only the city and the
 *                 bar. Logic in `tour-player.ts`, words in `src/ui/tour-text.ts`, drawing in `src/ui/tour-bar.ts`
 *
 * The city is drawn in the free rectangle that bars, panel and code leave; a panel never changes the scene. `P`
 * opens and closes the last panel, `F6` walks the zones. The open panel is reported to the server (`look`), and a
 * scene from the agent may name one to open (`panel` beside the scene).
 *
 * What is shown is computed in `src/ui/` without DOM (tested in Node); this file only draws it and passes input on.
 *   code        the code panel (C, double click on a building): source text, members in source order, anchored
 *               to the building; see `src/ui/code-panel.ts`
 *   floors      the opened building shows its members as floors (`src/app/floors.ts`): the pointer names a floor,
 *               a click goes to its member in the code, the anchor ends at the floor being read
 *
 * All texts from the model are set with `textContent`, never as HTML.
 */

import {
  BUILDING_FORMS,
  DEFAULT_FOCUS,
  EDGE_KINDS,
  stationTitleIn,
  tourTitleIn,
  Flag,
  isOpenOrder,
  layerUndirectedOf,
  NodeKind,
  NOTE_ORDER_KINDS,
  NOTE_REASON_MAX,
  REPAIR_TOUR_NAME,
  REVIEW_TOUR_NAME,
  TODO_KINDS,
  TODO_TEXT_MAX,
  type CityPackage,
  type FileTree,
  type Focus,
  type HealthView,
  type KnownEdgeKind,
  type Lens,
  type LensMetric,
  type MemberHit,
  type MemberRelations,
  type NoteOrderKind,
  type ModelChangesInfo,
  type ViewPanelId,
  type PathMode,
  type PlanningState,
  type ProposalEntry,
  type TodoItem,
  type TodoKind,
  type TourInfo,
  type TypeDetails,
  type ViewCapabilities,
} from "@codecivitas/core";
import type { Bridge, HostTopic } from "../bridge/types.js";
import { WebSocketBridge } from "../bridge/websocket.js";
import { formOf } from "../render/building-shape.js";
import { ThreeCityRenderer } from "../render/index.js";
import { SwitchingRenderer } from "../render/switch-renderer.js";
import { webgl2Available } from "../render/view-choice.js";
import { ARC_KIND_COLORS } from "../render/arc-style.js";
import { driveInput, isDriveKey, isViewKey } from "../render/drive.js";
import { describeBookmark, matchBookmarks, placeOf, suggestBookmarkName } from "../ui/bookmarks.js";
import {
  accessWord,
  complexityText,
  MEMBER_KIND_SHORT,
  memberHeadline,
  memberLabel,
  memberRows,
  memberTestText,
  memberTitle,
  sourceProblemText,
  type Floor,
} from "../ui/code.js";
import { readableName } from "../ui/generated-names.js";
import {
  generatedLines,
  markupLine,
  semanticsParts,
  signsView,
  statedNoneTitle,
  summaryOf,
  testReachText,
  whyUsedView,
  type WhyView,
} from "./type-facts.js";
import { factLensAvailable, isFactLens } from "./fact-lens.js";
import {
  domainCard,
  domainChips,
  domainHover,
  domainKey,
  domainLegend,
  domainList,
  searchDomains,
  type DomainListTab,
} from "./domain-lens.js";
import {
  cityAuditLines,
  packageAuditLines,
  routesCard,
  routesChips,
  routesHover,
  routesHowTo,
  routesKey,
  routesLegend,
  routesList,
  securityCard,
  securityChips,
  securityChoices,
  securityHover,
  securityHowTo,
  securityKey,
  securityLegend,
  securityList,
  securitySightOf,
} from "./security-lens.js";
import {
  effectChoices,
  effectsCard,
  effectsChips,
  effectsHover,
  effectsHowTo,
  effectsKey,
  effectsLegend,
  effectsList,
} from "./effects-lens.js";
import {
  wiringCard,
  wiringChips,
  wiringChoices,
  wiringHover,
  wiringHowTo,
  wiringKey,
  wiringLegend,
  wiringList,
} from "./wiring-lens.js";
import {
  healthCard,
  healthChips,
  healthChoices,
  healthHover,
  healthKey,
  healthLegend,
  healthList,
} from "./health-lens.js";
import { aicbSharedOf, checkCardLines, diagnosticsCardLines, reviewCardLines, usagesCardLine } from "./live.js";
import { LivePanels } from "../ui/live-panel.js";
import {
  afterSaveSwitch,
  checkBlock,
  compileNow,
  liveCardElements,
  liveTools,
  reviewSection,
} from "../ui/live-blocks.js";
import { coverageCardLine, coverageDot, coverageFileTexts } from "./coverage-lens.js";
import { analysisCycleCard, analysisCyclesLegend, analysisCyclesNote, analysisCyclesSection } from "./cycles-facts.js";
import { entrancesView, kindsLine, testsLoadText, testsMoreText, testsView } from "./card-facts.js";
import { togetherButton, togetherCard, togetherHostLine, togetherLegend } from "./together.js";
import {
  stationTypes,
  tourMarks,
  UNDERSTOOD_COMMANDS,
  understoodCard,
  understoodLegend,
  understoodRefusal,
  understoodSaid,
  understoodWords,
  type TourMarks,
  type UnderstoodAction,
} from "./understood.js";
import { hasKinds, kindsToggleText } from "./floor-facts.js";
import { exportPartsSection, factsNoteText } from "./facts-panel.js";
import { domainEditWords, domainEditor, domainFieldNode, draftPicks, draftsLine, refusedText } from "./domain-edit.js";
import {
  trailCopyFor,
  trailGoTo,
  trailLegend,
  trailPanelWords,
  trailSnippetPlace,
  type TrailAgentRow,
} from "./trail.js";
import {
  TIMELINE_ROWS_SHOWN,
  timelineRunning,
  timelineShowMore,
  timelineWords,
  type TimelineFilter,
  type TimelineRow,
} from "./timeline.js";
import {
  layerDraftsLine,
  layerEditor,
  layerEditWords,
  layerFromLine,
  layerSaidByName,
  layerPicks,
  layerPlanLines,
  layerSuggestions,
} from "./layer-edit.js";
import { partStateWord } from "./facts-panel.js";
import { CodePanel } from "../ui/code-panel.js";
import { SourceEditor } from "../ui/source-editor.js";
import { FloorProposals } from "../ui/floor-proposals.js";
import { buildingSection, districtSection } from "../ui/build-panel.js";
import { attachBuildDrag, type BuildDrag } from "./build-drag.js";
import { CardFold, type CardFoldState } from "../ui/card-fold.js";
import { fitPlaceBar } from "../ui/place-bar-fit.js";
import {
  AREA_ICONS,
  areas,
  badges,
  cardYields,
  Cockpit,
  describeView,
  DRAWN_LENSES,
  exclusive,
  isPanel,
  lensCatalog,
  lensInfo,
  nextZone,
  panelWidthFor,
  panelWidthRange,
  RAIL_WIDTH,
  railKey,
  recentViews,
  ZONE_ORDER,
  zones,
  type Layout,
  type Zone,
  type Zones,
} from "../ui/cockpit.js";
import { widthSplitter } from "../ui/splitter.js";
import { breakAtDots, button, closeMenus, h, openMenu, openPopup, openTextPopup, type PopupHandle } from "../ui/dom.js";
import { linkChange, liveSayer, type LinkState } from "../ui/live-say.js";
import { attachRadioGroups } from "../ui/radio-keys.js";
import { ownsHomeKeys } from "./key-scope.js";
import {
  setSingleKeys,
  SINGLE_KEYS_COOKIE,
  singleKeyBlocked,
  singleKeysFromStore,
  singleKeysOn,
} from "./single-keys.js";
import {
  agentWaitCaption,
  aicbSharedShort,
  analysisCard,
  analysisDetails,
  analysisLabel,
  reanalyzeRefusedText,
} from "../ui/analysis.js";
import { surveyButtons, surveyChoices, surveyQuestion, undoActionLabel } from "./city-actions.js";
import { layerStyleLensItem, layerStyleSection } from "./layer-style.js";
import { viewOf, ViewHistory } from "../ui/history.js";
import { minimapFits, minimapSize } from "../ui/minimap.js";
import { MinimapPanel } from "../ui/minimap-panel.js";
import {
  askText,
  cityKey,
  contentRows,
  filterChips,
  fineArcsLegend,
  floorLegend,
  legendItems,
  memberRelationRows,
  relationRows,
  relationTotals,
  listRowKey,
  sortRows,
  type LegendItem,
  type ListModel,
  type SortDirection,
} from "../ui/panels.js";
import { requestQuestionAnnotation } from "./browser-annotation.js";
import {
  childrenOf,
  compactPath,
  dataState,
  hoverText,
  KIND_NAMES,
  labelOf,
  pathSegments,
  placeText,
  siblingsOf,
  summarize,
  summaryLine,
} from "../ui/places.js";
import { cardFiles, mainFileIndex } from "../ui/type-files.js";
import { isSearchKey, StructurePanel } from "../ui/structure-panel.js";
import { typeIcon, typeKindOfRoof } from "../ui/structure-look.js";
import { countBelow, namespaceSource, type TreeEntry, type TreeSource } from "../ui/structure-tree.js";
import {
  buildingDot,
  changedWord,
  filesMessage,
  folderGroupLabel,
  folderView,
  legendWords,
  lensLeavesOut,
  lensShows,
  memberAskKind,
  memberMenuLabel,
  memberMenuWords,
  membersFilterNote,
  namespaceView,
  noFileTypeText,
  structureMenuLabel,
  structureMenuWords,
  structureOnCard,
} from "../ui/structure-paint.js";
import { folderSource, type FolderSource } from "../ui/structure-files.js";
import { FilesAsk } from "../ui/structure-files-ask.js";
import { withMembers, type MemberLayer } from "../ui/structure-members.js";
import {
  loadStructureMemory,
  saveStructureMemory,
  saveStructureOpen,
  type KeyValueStore,
} from "../ui/structure-state.js";
import { solutionKey } from "./first-start.js";
import { SearchBox } from "../ui/search-box.js";
import { planningLine } from "../ui/planning-line.js";
import { startCheck, type StartCheck } from "@codecivitas/core";
import { lostWords } from "./server-lost.js";
import {
  DONE_LINGER_MS,
  StartPrompt,
  startChatText,
  startCopyWords,
  startHintView,
  startLabel,
  startNoticeView,
  type StartActionId,
} from "./start-notice.js";
import { changesLine } from "../ui/changes-line.js";
import type { Command } from "../ui/search.js";
import {
  AppearanceControl,
  APPEARANCE_SETTINGS,
  appearanceChoice,
  appearanceCommandLabel,
  appearanceSwitch,
  DARK_CLASS,
  type AppearanceSetting,
} from "./appearance.js";
import { browserFirstStartEnv, browserSystemAppearance, browserSystemMotion, cookieStorage } from "./browser-env.js";
import {
  detectMotionSystem,
  MOTION_SETTINGS,
  MotionControl,
  MotionNotice,
  motionChoice,
  motionCommandLabel,
  motionHint,
  motionNoticeView,
  motionSettingsLines,
  motionSystemOf,
  motionTurnedOn,
  motionFollowsSystem,
  motionWord,
  parseMotionSetting,
  REDUCED_MOTION_CLASS,
  type MotionSystem,
} from "./motion.js";
import { setMotionSource } from "../render/motion-pref.js";
import {
  GraphicsControl,
  GRAPHICS_SETTINGS,
  graphicsChoice,
  graphicsCommandLabel,
  graphicsHint,
  graphicsSwitch,
  parseGraphicsSetting,
} from "./graphics.js";
import { measureRelations } from "./relations-probe.js";
import { localRows, NOTE_KIND_NAMES, NOTE_PROMPTS, noteLines, notePreview, noteWays, orderRows } from "./notes.js";
import {
  TODO_COLORS,
  TODO_KIND_HINTS,
  TODO_KIND_NAMES,
  todoListSentence,
  TODO_PROMPTS,
  todoCounts,
  todoPins,
  todoRequest,
  todoRows,
  todosOf,
} from "./todos.js";
import {
  unusedCard,
  unusedChips,
  unusedLegend,
  unusedLimits,
  unusedNotes,
  unusedOf,
  unusedRows,
  unusedSwitches,
} from "./unused.js";
import { cardReasons } from "./card-lens.js";
import {
  complexityCard,
  complexityChipName,
  complexityCommandLabel,
  complexityChips,
  complexityHover,
  complexityKey,
  complexityLegendLine,
  complexityRowCount,
  complexityRows,
  DEFAULT_COMPLEXITY_LIST,
  metricOptions,
  shownMetric,
  toggleComplexityList,
  type ComplexityListState,
} from "./complexity.js";
import {
  DEFAULT_LAYERS_LIST,
  hasInfrastructure,
  layerOptions,
  layersCard,
  layersChips,
  layersCommandLabel,
  layersRoleChipName,
  layersKey,
  layersLegendLine,
  layersRowCount,
  layersRows,
  shownLayerMetric,
  toggleLayersList,
  type LayersListState,
} from "./layers.js";
import { countText, type LensKey } from "../ui/lens-key.js";
import {
  impactCard,
  impactChips,
  impactSelectionCard,
  impactHover,
  impactKey,
  impactLegendLine,
  impactList,
  impactRowCount,
  toggleImpactList,
} from "./impact.js";
import {
  architectureCard,
  architectureChips,
  architectureHover,
  architectureSelectionCard,
  architectureKey,
  architectureLegendLine,
  architectureList,
  architectureSwitches,
  SELECT_MEMBERS_MAX,
} from "./architecture.js";
import type { WorkerLike } from "./architecture-source.js";
import {
  DEFAULT_HOTSPOTS_LIST,
  historySentence,
  hotspotMetricOptions,
  hotspotsCard,
  hotspotsChipName,
  hotspotsChips,
  hotspotsCommandLabel,
  hotspotsHover,
  hotspotsKey,
  hotspotsLegendLine,
  hotspotsRowCount,
  hotspotsRows,
  shownHotspotMetric,
  toggleHotspotsList,
  type HotspotsListState,
} from "./hotspots.js";
import {
  pathCard,
  pathChips,
  pathChoices,
  pathHover,
  pathKey as pathLensKey,
  pathLegendLine,
  pathList,
  pathRowCount,
  pathSelectionCard,
  QUESTION_WORDS,
  shownWays,
  type PathAction,
} from "./path.js";
import {
  changesBasisChoice,
  changesCard,
  changesChips,
  changesLegend,
  changesNotes,
  changesOn,
  changesRows,
  changesSwitches,
  oldLotOf,
  type GroundRow,
} from "./changes.js";
import { probablyFollowedText } from "./follow.js";
import { ringCardLine, tourStarts } from "./build-mode.js";
import {
  ChronicleNotice,
  chronicleHasNews,
  chronicleTab,
  type ChronicleRow,
  type NoticeBlockers,
} from "./chronicle.js";
import { roomLine, type RoomLine } from "./proposal-city.js";
import { changeLotHover, changeLotPoints, goneCard } from "./changes-lots.js";
import { ChangeMarks } from "./changes-marks.js";
import {
  CONSTRUCTION_WORDS,
  constructionCardLines,
  constructionCounts,
  constructionLegend,
  constructionRefusedText,
  constructionRows,
  constructionSites,
  constructionSummary,
  constructionWord,
  districtCardLine,
  type ConstructionFilter,
  type ConstructionKind,
} from "./construction.js";
import type { ConstructionSites } from "../render/construction.js";
import { ProposalGhosts } from "./proposal-ghosts.js";
import { aliveInfo, FLOOR_VERDICT_WORDS, floorVerdicts } from "./unused-verdict.js";
import { ViewApp } from "./view-app.js";
import {
  cardProposal,
  crossingOffer,
  moveChoices,
  projectOf,
  proposalRows,
  stepLines,
  suggestedDrafts,
  type CardOp,
  type CrossingOffer,
  type ProposalAction,
  type ProposalRow,
} from "./proposals.js";
import { agentCallsLine, agentLine } from "./agents.js";
import { landCard, landHover } from "../ui/land-text.js";
import type { LandFeature } from "../render/types.js";
import { frameInsets, type CoverRect } from "../render/framing.js";
import { edgeArrow, freeRect } from "./pointer-edge.js";
import { TourBar } from "../ui/tour-bar.js";
import { TourEditor } from "../ui/tour-editor.js";
import { TourNew } from "../ui/tour-new.js";
import {
  composedUnsaved,
  draftTitle,
  newTourWords as nw,
  shownOriginLine,
  tourDraftRequest,
} from "../ui/tour-new-text.js";
import { shiftDigitOf, shiftLensOf } from "./lens-keys.js";
import {
  brokenLine,
  diskConflictInBox,
  editorWords as ew,
  fileChangedLine,
  fileCheckLines,
  notSavedLine,
  savedLine,
} from "../ui/tour-edit-text.js";
import { serverErrorText } from "../ui/server-error-text.js";
import { saveSentence, stateLine, stationCount, tourBadge, tourFileRows } from "../ui/tour-text.js";
import { TourPlayback, type TourBarAction } from "./tour-player.js";
import { TourSound } from "./tour-sound.js";
import { GuideWindow } from "./guide-window.js";
import { windowGuideHost } from "./guide-host.js";
import type { PracticeStart } from "./guide-practice.js";
import { formatNumber } from "../ui/number.js";
import { formatList, formatTime, locale, localeVersion } from "../i18n/i18n.js";
import { classText } from "../i18n/core/layers.js";
import { orderSentence } from "../i18n/core/orders.js";
import { formWord, formWordOfKey } from "../i18n/core/townscape.js";
import { zoningCardLines } from "../i18n/core/zoning.js";
import { KEYS, kindWord, modifierWord, pinLetter, sourceWord, typeKindWord, usedByText, w } from "./window-text.js";
import { applyPageTexts } from "./page-text.js";
import {
  LanguageControl,
  LANGUAGE_SETTINGS,
  languageChoice,
  languageCommandLabel,
  languageHint,
  languageWord,
  type LanguageSetting,
} from "./language.js";
import { PostcardPanel } from "../ui/postcard-panel.js";
import {
  map2dNote,
  map2dParagraphs,
  map2dTitle,
  map2dWords,
  VIEW_SETTINGS,
  ViewControl,
  viewChoice,
  viewCommandLabel,
  viewHint,
  type ViewSetting,
} from "./view-mode.js";
import { solutionName } from "../ui/postcard.js";
import { followTabKey } from "../ui/tab-ring.js";
import { RovingList, ROW_KEY } from "../ui/roving-list.js";

const CAMERA_NOTE_MS = 400;
/** Scrolling the code tells the scene which member is read, once the scrolling has settled. */
const READING_NOTE_MS = 800;
const LIST_ROWS_MAX = 500;
/** Cookie that remembers a hidden mini map ("0"); a cookie, because the port of the server changes. */
const MINIMAP_COOKIE = "codecivitas_minimap";
/** "0": the footprints of the agents are not drawn in the city. */
const FOOTPRINTS_COOKIE = "codecivitas_footprints";
/** Cookie with the width the panel was dragged to. */
const PANEL_WIDTH_COOKIE = "codecivitas_panel_width";
/** Steps `Esc` can lead back along relations that were followed from member to member. */
const TRAIL_MAX = 30;
/** A double click that follows a click on the far end of an arc belongs to that click. */
const FOLLOW_GUARD_MS = 600;
/** The interface fades with the city when the appearance changes; a little longer than the 260 ms of the fade. */
const APPEARANCE_FADE_MS = 320;

/**
 * The worker that finds the cycles of the lens Architecture (`architecture-worker.ts`, bundled by Vite); null where the
 * page cannot start one: the lens then computes on the main thread.
 */
function startArchitectureWorker(): WorkerLike | null {
  if (typeof Worker === "undefined") return null;
  return new Worker(new URL("./architecture-worker.ts", import.meta.url), { type: "module" }) as unknown as WorkerLike;
}

export interface WindowOptions {
  /** Another bridge than the socket of the server that served the page (the static demo). */
  bridge?(capabilities: ViewCapabilities): Bridge;
  /** The window is the practice tab of the interface guide (`guide-practice.ts`): the guide starts by itself. */
  guide?: PracticeStart;
}

export function startWindow(doc: Document = document, options: WindowOptions = {}): ViewApp | null {
  const $ = <T extends HTMLElement>(id: string) => {
    const element = doc.getElementById(id);
    if (!element) throw new Error(`window shell: #${id} is missing`);
    return element as T;
  };
  const canvas = $<HTMLCanvasElement>("city");
  const overlay = $("overlay");
  // The city and the code show a focus ring only to who moves with Tab (`tab-ring.ts`).
  followTabKey(doc);
  // Choice groups: one Tab stop each, the arrows move and choose (`radio-keys.ts`).
  attachRadioGroups(doc);

  // The graphics level holds from the first frame on: the setting, and what the automatic found last time.
  const prefs = cookieStorage(doc);
  // The language holds from the first word on: the setting, else the browser's; `?lang=` for this window only.
  const language = new LanguageControl(prefs, () => doc.defaultView?.navigator.languages, new URLSearchParams(location.search).get("lang"));
  // Single-key shortcuts before the first text: while off, the texts name no single key and the page hides them.
  const showSingleKeys = (on: boolean) => {
    setSingleKeys(on);
    doc.body.dataset.singleKeys = on ? "on" : "off";
  };
  showSingleKeys(singleKeysFromStore(prefs.getItem(SINGLE_KEYS_COOKIE)));
  applyPageTexts(doc);
  const graphics = new GraphicsControl(prefs);
  const savedFov = Number(prefs.getItem("codecivitas_fov"));
  let cameraFov = savedFov >= 30 && savedFov <= 75 ? savedFov : 45;
  let autoTilt = prefs.getItem("codecivitas_auto_tilt") !== "0";
  // The view: the 3D city, or the 2D map where the graphics card cannot draw it. Settled before the city is
  // loaded, so without a GPU context the map starts at once; a context lost for good turns the window to the map.
  const viewSetting = new ViewControl(prefs, new URLSearchParams(location.search).get("view"));
  const renderer = new SwitchingRenderer({
    setting: viewSetting.setting,
    create3d: () => new ThreeCityRenderer({ detail: graphics.setting, autoLevel: graphics.autoLevel }),
    webgl: () => webgl2Available(document),
  });
  try {
    renderer.mount(canvas);
    renderer.setNavigation(cameraFov, autoTilt);
  } catch (error) {
    overlay.textContent = w("noWebgl", { error: error instanceof Error ? error.message : String(error) });
    overlay.hidden = false;
    return null;
  }
  // Another window of the same server leads: a veil over this one says so, and a click anywhere on it takes the lead
  // back. Its sentence is a button, so the Tab key reaches it and a screen reader says what it does. The focus goes to
  // it when the veil comes (not out of a text field), and back to where it was when the veil goes.
  const veilButton = h(doc, "button", { attrs: { type: "button" } });
  let focusBeforeVeil: HTMLElement | null = null;
  const showVeil = (following: boolean) => {
    if (following && veilButton.textContent !== w("otherWindow")) veilButton.textContent = w("otherWindow");
    if (following === !overlay.hidden) return;
    if (following) {
      overlay.replaceChildren(veilButton);
      overlay.hidden = false;
      const active = doc.activeElement;
      focusBeforeVeil = active instanceof HTMLElement && active !== doc.body && active !== veilButton ? active : null;
      const typingIn = active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement || (active instanceof HTMLElement && active.isContentEditable);
      if (!typingIn) veilButton.focus({ preventScroll: true });
      return;
    }
    const hadFocus = doc.activeElement === veilButton;
    overlay.hidden = true;
    const back = focusBeforeVeil;
    focusBeforeVeil = null;
    if (hadFocus) (back !== null && back.isConnected && back.getClientRects().length > 0 ? back : canvas).focus({ preventScroll: true });
  };

  // Speech: the tour bar can speak (Web Speech, after the user switched sound on).
  // Lenses: the window draws Complexity and Layers too, so the server no longer says it does not.
  // Tours: the window plays them (tour bar, own steps at the end of a station).
  // WebGL: false on the 2D map; a later change reaches the server with the state (`map2d`) and the next `hello`.
  // Resurvey: the window offers "Survey anew" and its undo, so `look` may suggest it.
  const capabilities: ViewCapabilities = { host: "window", webgl: renderer.mode.mode === "3d", toolCalls: false, tours: true, resurvey: true, speech: typeof (doc.defaultView as { speechSynthesis?: unknown } | null)?.speechSynthesis === "object", lenses: [...DRAWN_LENSES] };
  // A server that is gone for good is told from a short drop by asking who answers at the address of the page.
  const bridge: Bridge = options.bridge?.(capabilities) ?? new WebSocketBridge({ url: WebSocketBridge.urlFromLocation(location), capabilities, whoAnswers: () => WebSocketBridge.whoAnswers(location, (url) => fetch(url, { cache: "no-store" })) });
  // A host that cannot do everything says so (`Bridge.limits`): what would run into nothing is not offered, and a key
  // or command that leads there says why.
  const lacks = (topic: HostTopic) => bridge.limits?.lacks.has(topic) ?? false;
  const unavailable = (topic: HostTopic) => say(bridge.limits!.note(topic));
  /** The lens Changes where nothing is analysed and nothing came to compare: why, instead of "the next analysis". */
  const noChanges = () => lacks("analyse") && !app.changes;
  // Light or dark: settled before the first frame, from the same cookie and media query the page itself read
  // in its head, so nothing flashes.
  const appearance = new AppearanceControl(prefs, browserSystemAppearance(doc.defaultView ?? window));
  doc.documentElement.classList.toggle(DARK_CLASS, appearance.appearance === "dark");
  // Motion: the setting decides and the system only suggests. It is the one source every part of the view asks, so it
  // is in place before the city and the first start begin; the page read the same cookie and media query in its head.
  const motion = new MotionControl(prefs, browserSystemMotion(doc.defaultView ?? window));
  setMotionSource(motion);
  doc.documentElement.classList.toggle(REDUCED_MOTION_CLASS, motion.reduced);
  const app = new ViewApp(bridge, renderer, { firstStart: browserFirstStartEnv(doc), appearance: appearance.appearance, architectureWorker: startArchitectureWorker });
  if (renderer.mode.reason) app.setMap2d(renderer.mode.reason);
  const night = () => app.appearance === "dark";
  const history = new ViewHistory();
  let restoring = false;
  const cockpit = new Cockpit();
  const panelOpen = (id: ViewPanelId) => cockpit.panel === id;
  /** Size stage and zones of the cockpit, as last laid out (`layoutZones`). */
  let layout: Layout = "wide";
  let zonesNow: Zones | null = null;
  /** What took room beside the city at the last layout, and the latest check of the framing it asked for. */
  let roomNow: { code: boolean; panel: boolean } | null = null;
  let reframeToken = 0;
  /** Width the user dragged the panel to. */
  let panelWidth: number | null = Number(prefs.getItem(PANEL_WIDTH_COOKIE)) || null;
  let listSort: { key: string; direction: SortDirection } | null = null;
  /** Details per type ID: of the selection (card) and of the type in the code panel. Cleared with a new city. */
  const detailsById = new Map<string, TypeDetails>();
  let detailsFor: CityPackage | null = null;
  let detailsVersion = 0;
  /** Callers and callees per member for the code panel, asked once per model. */
  const relationsById = new Map<string, MemberRelations>();
  const relationsAsked = new Set<string>();
  const detailsOf = (id: string | undefined) => (id === undefined ? null : (detailsById.get(id) ?? null));

  // --- small helpers ------------------------------------------------------------------------------------------

  const city = () => app.cityPackage;
  /** The one selected node, or null for none or several. */
  const single = (): number | null => {
    const s = app.scene.select;
    return s.length === 1 ? (app.indexOf(s[0]!) ?? null) : null;
  };
  const whereOf = (i: number) => (city() ? placeText(city()!, i) : "");
  const go = (index: number | null) => {
    if (index === null || index === 0) {
      app.select(null);
      app.frameLand();
    } else app.select(index, { fly: true });
  };
  const toast = $("toast");
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let toastMs = 2600;
  // Screen readers hear the note from a live region that is in the page from the start (`live-say.ts`): the toast
  // itself comes with its text, and a region that comes so is often not said.
  const sayToast = liveSayer($("toast-say"));
  /** Says something for a moment; with `action` a button in it (the undo of a survey), and 12 s. */
  const say = (text: string, action?: { label: string; run: () => void }) => {
    toast.textContent = text;
    sayToast(text);
    if (action) {
      toast.append(
        " ",
        button(doc, action.label, () => {
          toast.hidden = true;
          action.run();
        }, { cls: "toast-action" }),
      );
    }
    toast.hidden = false;
    // Long enough to read: a longer note (a refusal with its reason) stays longer, up to 8 s.
    toastMs = action ? 12_000 : Math.min(8000, Math.max(2600, text.length * 60));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toast.hidden = true), toastMs);
  };
  // A note the pointer rests on stays; it goes a moment after the pointer left.
  toast.addEventListener("pointerenter", () => clearTimeout(toastTimer));
  toast.addEventListener("pointerleave", () => {
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toast.hidden = true), Math.min(toastMs, 4000));
  });
  const focusOf = (): Focus => app.scene.focus ?? { ...DEFAULT_FOCUS };
  const withoutKinds = (f: Focus): Focus => {
    const { kinds: _kinds, ...rest } = f;
    return rest;
  };
  /** A cycle of the lens Architecture from the list: its members selected and framed; a large one framed only. */
  const selectMembers = (members: readonly number[]) => {
    if (members.length <= SELECT_MEMBERS_MAX) return app.setSelection(members.map((v) => app.idOf(v)), { fly: true });
    app.frameNodes(members);
    say(w("tooManyFramed", { count: members.length }));
  };
  /** Settings of the lists of Complexity and Layers: tab and filters, not part of the scene. */
  let complexityList: ComplexityListState = { ...DEFAULT_COMPLEXITY_LIST };
  let layersList: LayersListState = { ...DEFAULT_LAYERS_LIST };
  let hotspotsList: HotspotsListState = { ...DEFAULT_HOTSPOTS_LIST };
  /** What the lens on screen shows besides lens and selection: its metric, or the settings of Impact and Architecture. */
  const metricKey = () => {
    const lens = app.scene.lens;
    if (lens === "impact") return `impact:${JSON.stringify(app.impactFilter)}:${app.scene.focus?.kinds?.join(",") ?? ""}`;
    if (lens === "architecture") return `architecture:${JSON.stringify(app.architectureFilter)}:${app.architecture === "pending"}:${app.codeFacts.version}`;
    if (lens === "hotspots") return `hotspots:${app.metric ?? ""}:${app.churnVersion}`;
    if (lens === "path") return `path:${app.scene.path ?? ""}:${JSON.stringify(app.pathView)}:${app.scene.focus?.kinds?.join(",") ?? ""}:${app.scene.select.join(",")}`;
    // The lenses of the lens data follow its answers, the view of Health and the preview.
    // The lens Health lays the diagnostics after a save over its data: it follows them too.
    if (isFactLens(lens)) return `${lens}:${app.codeFacts.version}:${app.codeFacts.state}:${app.healthView}:${app.scene.metric ?? ""}:${app.domainPreview ? "p" : ""}:${domainTab}:${lens === "health" ? app.live.version : ""}`;
    return `${lens}:${app.metric ?? ""}`;
  };
  /** The tab of the list of the lens Domain (a setting of the list). */
  let domainTab: DomainListTab = "domains";
  /** Domains typed in the build plan and not saved yet, per district or city ID. */
  const domainDrafts = new Map<string, string>();
  let domainPreviewTimer: ReturnType<typeof setTimeout> | null = null;
  /** The drafts changed: the preview of the server is asked for a moment after the last key. */
  const previewDrafts = () => {
    if (domainPreviewTimer) clearTimeout(domainPreviewTimer);
    domainPreviewTimer = setTimeout(() => {
      domainPreviewTimer = null;
      app.codeFacts.preview(draftPicks(domainDrafts));
      app.setDomainPreview(domainDrafts.size > 0);
    }, 250);
  };
  /** Layers typed for districts and cities and not saved yet, per district or city ID. */
  const layerDrafts = new Map<string, string>();
  let layerPreviewTimer: ReturnType<typeof setTimeout> | null = null;
  const previewLayerDrafts = () => {
    if (layerPreviewTimer) clearTimeout(layerPreviewTimer);
    layerPreviewTimer = setTimeout(() => {
      layerPreviewTimer = null;
      app.codeFacts.previewLayers(layerPicks(layerDrafts));
    }, 250);
  };
  /** The lenses of the catalog: those of the lens data only with their data (an older model has none of them). */
  const catalogLenses = () => DRAWN_LENSES.filter((l) => !isFactLens(l) || factLensAvailable(l, app.facts, app.codeFacts.coverage) || app.scene.lens === l);
  /**
   * The sights of the lenses of AICB 0.5.530.215 in the filter bar: the token of Effects, the
   * sight of Wiring, the sight of Security (with routes). Each sets `scene.metric`.
   */
  const sightChoices = (): { label: string; options: { text: string; title: string; on: boolean; pick: () => void }[] }[] => {
    if (city()?.stage !== "full") return [];
    const lens = app.scene.lens;
    const pick = (metric: LensMetric) => () => app.setMetric(metric);
    if (lens === "effects") {
      const c = effectChoices(app.factInput, app.scene.metric);
      return c.length > 1 ? [{ label: w("effectsShows"), options: c.map((o) => ({ text: o.label, title: o.label, on: o.on, pick: pick(o.metric) })) }] : [];
    }
    if (lens === "wiring" && app.codeFacts.facts?.wiring) return [{ label: w("wiringShows"), options: wiringChoices(app.factInput, app.scene.metric).map((o) => ({ text: o.label, title: o.title, on: o.on, pick: pick(o.metric) })) }];
    if (lens === "security" && app.codeFacts.facts?.routes) return [{ label: w("securityShows"), options: securityChoices(app.factInput, app.scene.metric).map((o) => ({ text: o.label, title: o.title, on: o.on, pick: pick(o.metric) })) }];
    return [];
  };
  /** What a chip or a setting of the lens Path asks for. */
  const pathAction = (a: PathAction) => {
    if ("select" in a) return app.setSelection(a.select);
    if ("path" in a) return app.setPath(a.path);
    if ("way" in a) return app.setPathWay(a.way);
    if ("kinds" in a) return app.setFocus(withoutKinds(focusOf()));
    if (!app.walkPath()) say(w("noWay"));
  };
  const setLens = (lens: Lens) => app.setLens(lens);
  const back = () => {
    const v = history.back();
    if (v) restore(v);
  };
  const forward = () => {
    const v = history.forward();
    if (v) restore(v);
  };
  const restore = (v: ReturnType<typeof viewOf>) => {
    restoring = true;
    try {
      app.restoreView(v);
    } finally {
      restoring = false;
    }
  };
  // The agent is whichever MCP host started the server (Claude, OpenCode, Codex …); unknown hosts are "your agent".
  const askLabel = () => (app.agent ? w("askAgent", { agent: app.agent }) : w("askYourAgent"));
  const chatWith = () => (app.agent ? w("chatWith", { agent: app.agent }) : w("chatWithYours"));
  /** The agent by name, or "your agent". */
  const agentName = () => app.agent ?? w("yourAgent");
  /** The question about the selection that "Ask" opens as a draft. */
  const questionText = (): string => {
    const i = single();
    const c = city();
    if (i !== null && c) {
      const name = detailsOf(app.idOf(i))?.qualifiedName ?? app.labelOf(i);
      return askText(name, KIND_NAMES[c.kind[i] as NodeKind], whereOf(i));
    }
    if (app.scene.select.length > 1) return w("questionSeveral", { names: formatList(app.scene.select.map((id) => app.label(id))) });
    return w("questionWhole");
  };
  const annotationTarget = (anchor?: HTMLElement): HTMLElement => (!card.hidden && card.getClientRects().length > 0 ? card : (anchor?.isConnected ? anchor : $("top")));
  const questionDialog = $<HTMLDialogElement>("question-draft");
  const questionInput = $<HTMLTextAreaElement>("question-input");
  const questionStatus = $("question-status");
  const questionCancel = $<HTMLButtonElement>("question-cancel");
  const questionSend = $<HTMLButtonElement>("question-send");
  const questionToken = new URLSearchParams(location.search).get("token");
  const questionUrl = questionToken ? `/agent/question?token=${encodeURIComponent(questionToken)}` : null;
  let questionVersion = 0;
  let sendingQuestion = false;
  let submittedQuestion: string | null = null;
  const updateQuestionSend = () => {
    questionSend.disabled = sendingQuestion || !questionInput.value.trim() || questionInput.value === submittedQuestion;
  };
  questionCancel.onclick = () => questionDialog.close();
  questionDialog.addEventListener("cancel", (e) => { if (sendingQuestion) e.preventDefault(); });
  questionDialog.addEventListener("keydown", (e) => e.stopPropagation());
  questionInput.oninput = () => {
    questionStatus.textContent = "";
    updateQuestionSend();
  };
  questionSend.onclick = async () => {
    if (!questionUrl || questionSend.disabled || questionSend.hidden) return;
    const text = questionInput.value;
    sendingQuestion = questionInput.readOnly = questionCancel.disabled = true;
    updateQuestionSend();
    questionStatus.textContent = w("questionSending");
    const messages = {
      unavailable: "questionUnavailable", busy: "questionBusy",
      "missing-cli": "questionMissingCli", rejected: "questionRejected", invalid: "questionInvalid", unknown: "questionUnknown",
    } as const;
    let outcome: keyof typeof messages | "queued" = "unknown";
    try {
      const response = await fetch(questionUrl, { method: "POST", body: text });
      const result = await response.text();
      if (response.status === 202 && result === "queued") outcome = "queued";
      else if (Object.hasOwn(messages, result)) outcome = result as keyof typeof messages;
    } catch { /* A lost response cannot tell us whether Codex accepted the question. */ }
    sendingQuestion = questionInput.readOnly = questionCancel.disabled = false;
    if (outcome === "queued") {
      questionDialog.close();
      return say(w("questionQueued"));
    }
    if (outcome === "unknown") submittedQuestion = text;
    if (outcome === "unavailable") questionSend.hidden = true;
    questionStatus.textContent = w(messages[outcome]);
    updateQuestionSend();
  };
  $<HTMLFormElement>("question-form").onsubmit = async (e) => {
    e.preventDefault();
    const text = questionInput.value;
    try {
      await navigator.clipboard.writeText(text);
      if (questionInput.value === text) questionStatus.textContent = w("questionCopied", { chat: chatWith() });
    } catch {
      questionStatus.textContent = w("copyFailed");
    }
  };
  /**
   * `title`: the dialog's own title (a new tour by the agent). `example`: a draft the interface guide shows;
   * like every question of the practice tab, it never reaches the chat.
   */
  const openQuestion = (text: string, anchor?: HTMLElement, title?: string, example = false) => {
    if (!example && !options.guide && requestQuestionAnnotation(doc, annotationTarget(anchor), text)) return say(w("questionOpened", { chat: chatWith() }));
    $("question-title").textContent = title ?? askLabel();
    $("question-copy").textContent = w("copy");
    questionSend.textContent = w("questionSendCodex");
    questionSend.hidden = true;
    submittedQuestion = null;
    questionStatus.textContent = "";
    questionInput.value = text;
    updateQuestionSend();
    questionDialog.showModal();
    questionInput.setSelectionRange(text.length, text.length);
    const version = ++questionVersion;
    if (questionUrl && app.agent === "Codex") {
      void fetch(questionUrl).then((response) => {
        if (version === questionVersion && questionDialog.open) questionSend.hidden = response.status !== 204;
      }).catch(() => { /* Copy remains available when the local bridge cannot be reached. */ });
    }
  };
  const ask = (anchor?: HTMLElement) => {
    if (lacks("agent")) return unavailable("agent");
    openQuestion(questionText(), anchor);
  };

  // --- header: history, path bar, search ---------------------------------------------------------------------

  const backButton = $<HTMLButtonElement>("back");
  const forwardButton = $<HTMLButtonElement>("forward");
  const path = $("path");
  backButton.onclick = back;
  forwardButton.onclick = forward;

  let pathKey = "";
  const renderPath = () => {
    const c = city();
    const sel = app.scene.select;
    const key = `${app.generation}|${c?.nodeCount ?? 0}|${c?.stage}|${sel.join(",")}`;
    if (key === pathKey) return;
    pathKey = key;
    path.textContent = "";
    if (!c) {
      path.append(h(doc, "span", { cls: "muted", text: app.connected ? w("waitingSolution") : w("connecting") }));
      return;
    }
    const i = single();
    const { shown, hidden } = compactPath(pathSegments(c, i ?? 0));
    shown.forEach((s, k) => {
      if (k === 1 && hidden.length > 0) {
        const more = button(doc, "› … ›", () => openMenu(doc, more, hidden.map((x) => ({ label: x.label, hint: KIND_NAMES[x.kind], onPick: () => go(x.index) })), w("placesBetween")), {
          cls: "sep",
          title: hidden.map((x) => x.label).join(" › "),
          attrs: { "aria-haspopup": "menu", "aria-label": w("placesBetween") },
        });
        path.append(more);
      } else if (k > 0) {
        const parent = c.parent[s.index]!;
        const sep = button(doc, "›", () => showChildren(sep, parent, s.index), { cls: "sep", title: w("otherParts", { name: labelOf(c, parent) }), attrs: { "aria-haspopup": "menu", "aria-label": w("otherParts", { name: labelOf(c, parent) }) } });
        path.append(sep);
      }
      const label = k === 0 && c.stage === "site" ? w("buildingLand", { name: s.label }) : s.label;
      path.append(button(doc, label, () => go(s.index), { cls: k === shown.length - 1 ? "seg current" : "seg", title: `${KIND_NAMES[s.kind]} ${s.label}` }));
    });
    const segments = shown;
    const last = segments[segments.length - 1]!.index;
    if (sel.length > 1) path.append(h(doc, "span", { cls: "muted", text: w("selectedCount", { count: sel.length }) }));
    else if (c.kind[last] !== NodeKind.Building && childrenOf(c, last).length > 0) {
      const more = button(doc, "›", () => showChildren(more, last, null), { cls: "sep", title: w("partsOf", { name: labelOf(c, last) }), attrs: { "aria-haspopup": "menu", "aria-label": w("partsOf", { name: labelOf(c, last) }) } });
      path.append(more);
    }
  };
  const showChildren = (anchor: HTMLElement, parent: number, current: number | null) => {
    const c = city();
    if (!c) return;
    const items = (current !== null ? siblingsOf(c, current) : childrenOf(c, parent)).slice(0, 400);
    openMenu(
      doc,
      anchor,
      items.map((i) => ({ label: labelOf(c, i), hint: KIND_NAMES[c.kind[i] as NodeKind], current: i === current, onPick: () => go(i) })),
      w("partsOf", { name: labelOf(c, parent) }),
    );
  };

  // --- code panel -------------------------------------------------------------------------------------------

  /** Member being read in the code panel, marked in the card's member list. */
  let readingMember: string | null = null;
  const cardMembers = new Map<string, HTMLElement>();
  let readingTimer: ReturnType<typeof setTimeout> | undefined;
  const typeSimpleName = (typeId: string) => {
    const i = app.indexOf(typeId);
    return i === undefined ? "" : app.labelOf(i);
  };
  const sourceEditor = lacks("save") ? null : new SourceEditor(doc, bridge, say, (target) => {
    if (code.showing?.type === target.id && code.showing.file === target.file) {
      app.openCode(target.id, { file: target.file, line: target.line });
    }
  });
  const code = new CodePanel(doc, $("code"), $("anchor") as unknown as SVGSVGElement, {
    ...(sourceEditor ? { localSource: (target, editor) => sourceEditor.open(target, editor) } : {}),
    typeName: (id) => detailsOf(id)?.qualifiedName ?? (app.indexOf(id) !== undefined ? app.label(id) : null),
    files: (id) => detailsOf(id)?.files ?? null,
    floors: (id, file) => {
      const d = detailsOf(id);
      return d ? memberRows(d).filter((m) => m.file === file) : null;
    },
    needDetails: (id) => app.requestDetails(id),
    relations: (id) => relationsById.get(id) ?? null,
    needRelations: (id) => {
      if (relationsAsked.has(id)) return;
      relationsAsked.add(id);
      app.requestMemberRelations(id);
    },
    openRelated: (r) => follow(r.type, r.id),
    openKin: (r) => follow(r.type, r.id),
    openFile: (id, file) => app.openCode(id, { file }),
    reading: (typeId, floor, line, jumped, placed) => {
      const was = readingMember;
      readingMember = floor?.id ?? null;
      // The mark at the opened building follows at once; the anchor ends at the floor being read.
      app.noteReading(readingMember);
      code.updateAnchor();
      for (const [id, e] of cardMembers) e.classList.toggle("current", id === readingMember);
      // The card offers proposals on the floor being read.
      if (readingMember !== was) {
        renderCard();
        renderCodeTools();
      }
      clearTimeout(readingTimer);
      // Where the panel put the text is what was opened (by the user or the agent), not something the user read.
      if (placed) return;
      const note = () => (floor ? app.noteOpen(floor.id) : app.noteOpen(typeId, line));
      if (jumped) note();
      else readingTimer = setTimeout(note, READING_NOTE_MS);
    },
    showInCity: (id) => {
      const i = app.indexOf(id);
      if (i !== undefined) app.select(i, { fly: true });
    },
    close: () => app.closeCode(),
    resized: () => {
      layoutZones();
      renderMap();
    },
    say,
    anchor: (id) => {
      const i = app.indexOf(id);
      if (i === undefined) return null;
      // At the floor being read while the building shows its floors, else at the roof.
      return renderer.screenPoint(i, app.floors?.type === id ? app.readingHeight : undefined);
    },
  });
  /** Goes to a member: within the text shown if it is there, else asks the server. */
  const openMember = (typeId: string, floor: Floor) => {
    if (code.showing?.type === typeId && code.jump(floor)) return;
    app.openCode(floor.id);
  };
  /** Opens a building: its code next to the city, the camera close enough to read its floors. */
  const openBuilding = (index: number, symbol = app.idOf(index)) => {
    trail.length = 0;
    // A partial type opens at its main file, not at the first of its files by name.
    const d = symbol === app.idOf(index) ? detailsOf(symbol) : null;
    const main = d && d.files.length > 1 ? mainFileIndex(d.files, d.qualifiedName) : -1;
    app.openCode(symbol, main > 0 ? { file: main } : {});
    app.frameOpened(index);
  };
  /** Opens the code of the selected building, or closes it (C). */
  function toggleCode() {
    if (code.isOpen) return app.closeCode();
    const i = single();
    if (i !== null && city()?.kind[i] === NodeKind.Building) openBuilding(i);
    else say(w("selectBuildingCode"));
  }

  // Following relations from member to member (flow C): a click on the far end of an arc from a floor, or
  // on a member in the bar of the code panel. `Esc` leads back along the same way, step by step.
  const trail: { type: string; member: string }[] = [];
  let trailType: string | null = null;
  let followedAt = -Infinity;
  /** Shows a member: in the code if its type is open, else at its building, which becomes the selection. */
  const goToMember = (typeId: string, memberId: string) => {
    trailType = typeId;
    const floor = memberRows(detailsOf(typeId)).find((f) => f.id === memberId);
    if (code.showing?.type === typeId) {
      if (!floor || !code.jump(floor)) app.openCode(memberId);
      return;
    }
    const i = app.indexOf(typeId);
    if (i !== undefined) app.select(i);
    app.openCode(memberId);
    if (i !== undefined) app.frameOpened(i);
  };
  function follow(typeId: string, memberId: string) {
    const from = code.showing?.type;
    const at = app.scene.open?.symbol;
    if (from !== undefined && at !== undefined) {
      trail.push({ type: from, member: at });
      if (trail.length > TRAIL_MAX) trail.shift();
    }
    followedAt = performance.now();
    goToMember(typeId, memberId);
  }
  /** One step back along the relations that were followed. False if there is none. */
  const stepBack = (): boolean => {
    const previous = trail.pop();
    if (!previous) return false;
    goToMember(previous.type, previous.member);
    return true;
  };
  renderer.onCameraChange(() => code.updateAnchor());
  // Opening the panel narrows the city (CSS); redraw the anchor once the renderer has taken the new size.
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => requestAnimationFrame(() => code.updateAnchor())).observe(canvas);

  /** "Sound on/off" of what runs now (first flight, guide, tour), the same as the key V; none when nothing runs. */
  const soundCommand = (): Command[] => {
    const owner = tourSound.soundOwner();
    if (owner === null) return [];
    const on = owner === "flight" ? tourSound.flight.sound : owner === "guide" ? guide.guide.view().sound.on : playback.snapshot.sound;
    const key = owner === "flight" ? (on ? "cmdSoundOffFlight" : "cmdSoundOnFlight") : owner === "guide" ? (on ? "cmdSoundOffGuide" : "cmdSoundOnGuide") : on ? "cmdSoundOffTour" : "cmdSoundOnTour";
    return [{ id: "sound", label: w(key), keys: "V" }];
  };
  const commands = (): Command[] => {
    const list: Command[] = [
      { id: "lens:overview", label: w("cmdOverview"), keys: "1" },
      { id: "lens:relations", label: w("cmdRelations"), keys: "2" },
      { id: "lens:complexity", label: w("cmdComplexity"), keys: "3" },
      { id: "lens:layers", label: w("cmdLayers"), keys: "4" },
      { id: "lens:impact", label: w("cmdImpact"), keys: "6" },
      { id: "lens:architecture", label: w("cmdArchitecture"), keys: "7" },
      { id: "lens:hotspots", label: w("cmdHotspots"), keys: "8" },
      { id: "lens:path", label: w("cmdPath"), keys: "5" },
      { id: "lens:unused", label: w("cmdUnused"), keys: "0" },
      { id: "lens:changes", label: w("cmdChanges"), keys: "9" },
      // The lenses of the lens data, as the catalog shows them: only with their data.
      ...(["domain", "health", "security", "effects", "wiring"] as const).filter((l) => catalogLenses().includes(l)).map((l) => ({ id: `lens:${l}`, label: w(l === "domain" ? "cmdDomain" : l === "health" ? "cmdHealth" : l === "security" ? "cmdSecurity" : l === "effects" ? "cmdEffects" : "cmdWiring"), keys: w("keyShiftDigit", { digit: shiftDigitOf(l) ?? "" }) })),
      { id: "land", label: w("cmdLand"), keys: w("keyHome") },
      { id: "frame", label: w("cmdFrame"), keys: "F" },
      { id: "list", label: panelOpen("list") ? w("cmdListClose") : w("cmdList"), keys: "L" },
      { id: "panel", label: cockpit.panel ? w("cmdPanelClose") : w("cmdPanelOpen", { name: areaName(cockpit.last) }), keys: "P" },
      ...areaList().map((a) => ({ id: `panel:${a.id}`, label: w("cmdPanel", { name: a.name }) })),
      { id: "code", label: code.isOpen ? w("cmdCodeClose") : w("cmdCode"), keys: "C" },
      { id: "map", label: app.mapView ? w("cmdMapBack") : w("cmdMap"), keys: "M" },
      { id: "minimap", label: minimapWanted ? w("cmdMinimapHide") : w("cmdMinimapShow") },
      ...APPEARANCE_SETTINGS.map((s) => ({ id: `appearance:${s}`, label: appearanceCommandLabel(s, appearance.system) + (s === appearance.setting ? " ✓" : "") })),
      ...MOTION_SETTINGS.map((s) => ({ id: `motion:${s}`, label: motionCommandLabel(s, motion.systemReduced) + (s === motion.setting ? " ✓" : "") })),
      ...VIEW_SETTINGS.map((s) => ({ id: `view:${s}`, label: viewCommandLabel(s) + (s === viewSetting.setting ? " ✓" : "") })),
      ...(app.map2d ? [] : GRAPHICS_SETTINGS.map((s) => ({ id: `graphics:${s}`, label: graphicsCommandLabel(s, graphicsLevel()) + (s === graphics.setting ? " ✓" : "") }))),
      ...LANGUAGE_SETTINGS.map((s) => ({ id: `language:${s}`, label: languageCommandLabel(s, language.browser) + (s === language.setting ? " ✓" : "") })),
      ...(city()?.stage === "full" ? [{ id: "postcard", label: w("cmdPostcard") }] : []),
      { id: "back", label: w("back"), keys: "Alt+←" },
      { id: "forward", label: w("forward"), keys: "Alt+→" },
      { id: "flight", label: w("cmdFlight"), keys: "I" },
      ...soundCommand(),
      guide.command(),
      { id: "ask", label: app.agent ? w("cmdAsk", { agent: app.agent }) : w("cmdAskYours") },
      { id: "bookmark", label: w("cmdBookmark"), keys: "B" },
      { id: "todo", label: w("cmdTodo"), keys: "T" },
      ...(app.understood && city()?.stage === "full" ? [{ id: "understood", label: app.understoodShown ? UNDERSTOOD_COMMANDS.hide() : UNDERSTOOD_COMMANDS.show() }] : []),
      { id: "build", label: app.build.on ? w("cmdBuildLeave") : w("cmdBuild"), keys: "Z" },
    ];
    if (app.build.on) {
      if (app.build.history.canUndo) list.push({ id: "build-undo", label: w("cmdUndo", { what: app.build.history.nextUndo()!.label }), keys: w("keyUndo") });
      if (app.build.history.canRedo) list.push({ id: "build-redo", label: w("cmdRedo", { what: app.build.history.nextRedo()!.label }), keys: w("keyRedo") });
      list.push({ id: "build-reset", label: w("cmdReset") });
    }
    const survey = surveyButtons(app.status, app.cityActions);
    if (survey.undo && !survey.undo.disabled) list.push({ id: "resurvey-undo", label: survey.undo.label });
    else if (survey.survey && !survey.survey.disabled && !lacks("analyse")) list.push({ id: "resurvey", label: w("cmdResurvey") });
    if (app.status.state === "ready" && app.status.freshness?.auto && !app.status.freshness.running) list.push({ id: "reanalyze", label: w("cmdReanalyze") });
    for (const b of app.bookmarks.slice(0, 50)) list.push({ id: `unbookmark:${b.name}`, label: w("cmdUnbookmark", { name: b.name }) });
    if (app.scene.select.length > 0) list.push({ id: "clear", label: w("cmdClear"), keys: "Esc" });
    const tour = app.tour;
    if (tour && playback.active) {
      if (tour.state === "playing" || tour.state === "waiting") list.push({ id: "tour:pause", label: w("cmdTourPause"), keys: w("keySpace") });
      else if (tour.state === "paused") list.push({ id: "tour:resume", label: w("cmdTourResume"), keys: w("keySpace") });
      else list.push({ id: "tour:again", label: w("cmdTourAgain"), keys: w("keySpace") });
      if (tour.state !== "ended") list.push({ id: "tour:next", label: w("cmdTourNext"), keys: "→" }, { id: "tour:back", label: w("cmdTourBack"), keys: "←" }, { id: "tour:stop", label: w("cmdTourStop"), keys: "Esc" });
      list.push({ id: "tour:present", label: presenting ? w("cmdTourUnpresent") : w("cmdTourPresent") });
    }
    for (const f of app.tourFiles.slice(0, 30)) list.push({ id: `tourfile:${f.name}`, label: w("cmdTourFile", { title: f.title }) });
    if (app.scene.lens === "unused") unusedSwitches(city(), app.unusedFilter).forEach((s, k) => list.push({ id: `unused:${k}`, label: w("cmdUnusedSwitch", { what: s.label }) + (s.on ? " ✓" : "") }));
    if (app.scene.lens === "complexity") {
      for (const o of metricOptions(city(), shownMetric(city(), app.scene.metric))) if (o.available) list.push({ id: `metric:${o.metric}`, label: complexityCommandLabel(o.metric) + (o.on ? " ✓" : "") });
    }
    if (app.scene.lens === "hotspots") {
      for (const o of hotspotMetricOptions(city(), shownHotspotMetric(city(), app.scene.metric))) if (o.available) list.push({ id: `metric:${o.metric}`, label: hotspotsCommandLabel(o.metric as Parameters<typeof hotspotsCommandLabel>[0]) + (o.on ? " ✓" : "") });
    }
    if (app.scene.lens === "layers") {
      for (const o of layerOptions(city(), shownLayerMetric(app.scene.metric))) if (o.available) list.push({ id: `metric:${o.metric}`, label: layersCommandLabel(o.metric) + (o.on ? " ✓" : "") });
    }
    if (app.scene.lens === "changes") {
      changesSwitches(app.changesFilter).forEach((s, k) => list.push({ id: `changes:${k}`, label: w("cmdChangesSwitch", { what: s.label }) + (s.on ? " ✓" : "") }));
      if (!noChanges()) for (const o of changesBasisChoice(app.changesFilter, app.visitBasis).options) if (!o.disabled) list.push({ id: `since:${o.next.visit ? "visit" : "analysis"}`, label: w("cmdChangesSince", { what: o.text }) + (o.on ? " ✓" : "") });
    }
    if (chronicleHasNews(app.chronicle?.report)) list.push({ id: "chronicle", label: w("cmdChronicle") });
    if (app.scene.lens === "impact") {
      const fi = app.impactFilter;
      list.push({ id: "impact:tests", label: w("cmdImpactTests") + (fi.tests ? " ✓" : "") }, { id: "impact:uncertain", label: w("cmdImpactUncertain") + (fi.uncertain ? " ✓" : "") });
    }
    if (app.scene.lens === "architecture") architectureSwitches(app.architecture, app.architectureFilter).forEach((s, k) => list.push({ id: `architecture:${k}`, label: w("cmdArchitectureSwitch", { what: s.label }) + (s.on ? " ✓" : "") }));
    if (app.scene.lens === "path" && app.scene.select.length > 0) {
      for (const [ci, choice] of pathChoices(city(), app.scene.select, app.pathAnswer, app.pathView).entries()) {
        choice.options.forEach((o, k) => list.push({ id: ci === 1 ? `pathway:${k}` : `path:${"path" in o.pick ? (o.pick.path ?? "auto") : ""}`, label: (ci === 1 ? w("cmdPathWay", { n: o.text, title: o.title }) : w("cmdPathQuestion", { question: o.text, title: o.title })) + (o.on ? " ✓" : "") }));
      }
      if (shownWays(app.pathAnswer).length > 0) list.push({ id: "walk", label: w("cmdWalk") });
    }
    if (app.scene.lens === "relations") {
      list.push(
        { id: "dir:both", label: w("cmdDirBoth") },
        { id: "dir:in", label: w("cmdDirIn") },
        { id: "dir:out", label: w("cmdDirOut") },
        { id: "depth:1", label: w("cmdDepth1") },
        { id: "depth:2", label: w("cmdDepth2") },
        { id: "rest:isolate", label: w("cmdRestIsolate") },
        { id: "rest:dim", label: w("cmdRestDim") },
      );
    }
    return bridge.limits ? list.filter((c) => !((lacks("agent") && c.id === "ask") || (lacks("save") && ["bookmark", "todo", "build", "understood"].includes(c.id)))) : list;
  };
  const runCommand = (id: string) => {
    const colon = id.indexOf(":");
    const what = colon < 0 ? id : id.slice(0, colon);
    const arg = colon < 0 ? "" : id.slice(colon + 1);
    const f = focusOf();
    switch (what) {
      case "lens":
        return setLens(arg as Lens);
      case "metric":
        return app.setMetric(arg as LensMetric);
      case "unused": {
        const s = unusedSwitches(city(), app.unusedFilter)[Number(arg)];
        return s ? app.setUnusedFilter(s.next) : undefined;
      }
      case "changes": {
        const s = changesSwitches(app.changesFilter)[Number(arg)];
        return s ? app.setChangesFilter(s.next) : undefined;
      }
      case "since":
        return app.setChangesFilter({ ...app.changesFilter, visit: arg === "visit" });
      case "chronicle":
        return openChronicle();
      case "impact":
        return app.setImpactFilter(toggleImpactList(app.impactFilter, `impact:${arg}`));
      case "architecture": {
        const s = architectureSwitches(app.architecture, app.architectureFilter)[Number(arg)];
        return s ? app.setArchitectureFilter(s.next) : undefined;
      }
      case "path":
        return app.setPath(arg === "auto" ? null : (arg as PathMode));
      case "pathway":
        return app.setPathWay(Number(arg));
      case "walk":
        return pathAction({ walk: true });
      case "land":
        return app.frameLand();
      case "frame":
        return app.frameSelection();
      case "list":
        return toggleList();
      case "panel":
        return arg && isPanel(arg) ? togglePanel(arg) : togglePanel(null);
      case "code":
        return toggleCode();
      case "map":
        return toggleMap();
      case "minimap":
        return toggleMinimap();
      case "appearance":
        return appearance.set(arg as AppearanceSetting);
      case "motion":
        return motion.set(parseMotionSetting(arg));
      case "graphics":
        return setGraphics(parseGraphicsSetting(arg));
      case "view":
        return setView(arg as ViewSetting);
      case "language":
        return setLanguage(arg as LanguageSetting);
      case "postcard":
        return openPostcard();
      case "back":
        return back();
      case "forward":
        return forward();
      case "sound":
        return void tourSound.toggleSound();
      case "flight":
        return app.replayFirstFlight();
      case "guide":
        return guide.start();
      case "ask":
        return void ask();
      case "bookmark":
        return openBookmarkForm();
      case "todo":
        return openTodoForSelection();
      case "understood":
        return app.setUnderstoodShown(!app.understoodShown);
      case "build":
        return toggleBuild();
      case "build-undo":
        return buildUndo();
      case "build-redo":
        return buildRedo();
      case "build-reset":
        return askReset();
      case "resurvey":
        return askSurvey();
      case "resurvey-undo":
        return undoSurvey();
      case "reanalyze":
        return reanalyze();
      case "unbookmark":
        app.deleteBookmark(arg);
        return say(w("bookmarkDeleted", { name: arg }));
      case "clear":
        return app.select(null);
      case "tour":
        return arg === "present" ? setPresenting(!presenting) : playback.control(arg as TourBarAction);
      case "tourfile":
        return startTour(arg);
      case "dir":
        return app.setFocus({ ...f, direction: arg as Focus["direction"] });
      case "depth":
        return app.setFocus({ ...f, depth: Number(arg) });
      case "rest":
        return app.setFocus({ ...f, rest: arg as Focus["rest"] });
    }
  };

  // --- bookmarks (B, ★): the server keeps them per solution -------------------------------------------------

  const bookmarkForm = $<HTMLFormElement>("bookmark-form");
  const bookmarkName = $<HTMLInputElement>("bookmark-name");
  let bookmarkReturn: HTMLElement | null = null;
  const labelOfId = (id: string) => (app.indexOf(id) !== undefined ? app.label(id) : null);
  /** The district or city in the middle of the view: the place of a bookmark without selection. */
  const placeInView = (): string[] => {
    const c = city();
    if (!c) return [];
    const r = canvas.getBoundingClientRect();
    const node = placeOf(c, renderer.pick(r.left + r.width / 2, r.top + r.height / 2));
    return node === null ? [] : [app.idOf(node)];
  };
  const closeBookmarkForm = () => {
    if (bookmarkForm.hidden) return;
    bookmarkForm.hidden = true;
    bookmarkReturn?.focus();
  };
  function openBookmarkForm() {
    if (lacks("save")) return unavailable("save");
    if (city()?.stage !== "full") return say(w("bookmarkNeedsCity"));
    const i = single();
    const place = placeInView()[0];
    const n = app.scene.select.length;
    const base = i !== null ? app.labelOf(i) : n > 1 ? w("bookmarkSeveral", { count: n }) : place !== undefined ? app.label(place) : w("bookmarkWhole");
    bookmarkName.value = suggestBookmarkName(app.scene.lens === "relations" ? w("bookmarkRelations", { name: base }) : base, app.bookmarks);
    bookmarkReturn = doc.activeElement as HTMLElement | null;
    bookmarkForm.hidden = false;
    bookmarkName.focus();
    bookmarkName.select();
  }
  bookmarkForm.onsubmit = (e) => {
    e.preventDefault();
    const name = bookmarkName.value.replace(/\s+/g, " ").trim();
    if (name === "") return;
    const replaced = app.bookmarks.some((b) => b.name.toLowerCase() === name.toLowerCase());
    app.saveBookmark(name, placeInView());
    closeBookmarkForm();
    say(replaced ? w("bookmarkReplaced", { name }) : w("bookmarkSaved", { name }));
  };
  $("bookmark-cancel").onclick = closeBookmarkForm;
  bookmarkForm.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    // From Save or Cancel too, and without the window's Escape (it would clear the selection or close a panel).
    e.stopPropagation();
    closeBookmarkForm();
  });
  const goBookmark = (name: string) => {
    if (!app.openBookmark(name)) say(w("bookmarkMissing", { name }));
  };

  const search = new SearchBox(doc, $("palette"), $("palette-back"), $<HTMLInputElement>("palette-input"), $<HTMLUListElement>("palette-list"), {
    city,
    bookmarks: (query) => matchBookmarks(app.bookmarks, query).map((b) => ({ name: b.name, where: describeBookmark(b, labelOfId) })),
    pickBookmark: goBookmark,
    // Search by business domain: picking one shows the lens Domain with all its buildings selected.
    domains: (query) => searchDomains(app.codeFacts.facts, query, (id) => app.indexOf(id)).map((d) => ({ value: d.value, label: d.label, count: d.nodes.length })),
    pickDomain: (value) => {
      const hit = searchDomains(app.codeFacts.facts, value, (id) => app.indexOf(id), 50).find((d) => d.value === value);
      if (!hit) return;
      if (app.scene.lens !== "domain") app.setLens("domain");
      const c = city();
      app.setSelection(c ? hit.nodes.map((n) => c.strings[c.idRef[n]!]!) : [], { fly: true });
    },
    commands,
    pickNode: (index) => app.select(index, { fly: true, via: "search" }),
    pickCommand: runCommand,
    findMembers: (query) => app.findMembers(query, 20),
    describeMember: (hit: MemberHit) => {
      const i = app.indexOf(hit.type);
      const type = typeSimpleName(hit.type);
      return { label: memberLabel(hit.name, hit.kind, type), where: i === undefined ? hit.type : [type, whereOf(i)].filter((t) => t).join(" · "), kind: MEMBER_KIND_SHORT[hit.kind] };
    },
    pickMember: (hit: MemberHit) => {
      const i = app.indexOf(hit.type);
      if (i === undefined) return app.openCode(hit.id);
      app.select(i, { via: "search" });
      openBuilding(i, hit.id);
    },
  });
  $("search-open").onclick = () => search.open();

  // --- appearance: light and dark mode ------------------------------------------------------------------------

  // The small switch at the foot of the bar; the panel Settings has the same choice.
  const appearanceButton = h(doc, "button", { attrs: { id: "appearance", type: "button", "aria-haspopup": "menu" } });
  /** The switch shows what applies now, and says so if the system decides. */
  const renderAppearance = () => {
    const s = appearanceSwitch(appearance.setting, appearance.appearance);
    appearanceButton.textContent = s.icon;
    appearanceButton.title = s.title;
    appearanceButton.setAttribute("aria-label", s.title);
  };
  appearanceButton.onclick = () =>
    openMenu(
      doc,
      appearanceButton,
      APPEARANCE_SETTINGS.map((s) => ({
        label: appearanceChoice(s, appearance.system),
        hint: s === "auto" ? w("appearanceAutoHint") : s === "light" ? w("appearanceLightHint") : w("appearanceDarkHint"),
        current: s === appearance.setting,
        onPick: () => appearance.set(s),
      })),
      w("appearance"),
    );
  let fadeTimer: ReturnType<typeof setTimeout> | undefined;
  appearance.subscribe((look) => {
    const root = doc.documentElement;
    if (root.classList.contains(DARK_CLASS) !== (look === "dark")) {
      // Interface and city together: the panels fade while the city does (CSS drops the fade for reduced motion).
      root.classList.add("appearance-fade");
      clearTimeout(fadeTimer);
      fadeTimer = setTimeout(() => root.classList.remove("appearance-fade"), APPEARANCE_FADE_MS);
      root.classList.toggle(DARK_CLASS, look === "dark");
    }
    app.setAppearance(look);
    // Also when only the setting changed (auto and dark can look the same): the switch reads differently.
    refresh();
  });

  // --- graphics: five levels of detail and the automatic -----------------------------------------------------

  /** The level in force: with a fixed setting that level, with auto what the automatic chose. */
  const graphicsLevel = () => renderer.stats().detail?.level ?? graphics.autoLevel;
  /** The panel Settings names the setting, and with auto the level in force: "Auto · 4". */
  const renderGraphics = () => {
    if (panelOpen("settings")) renderPanel();
  };
  function setGraphics(setting: (typeof GRAPHICS_SETTINGS)[number]) {
    graphics.set(setting);
    renderer.setDetail(setting, graphics.autoLevel);
    renderGraphics();
  }
  // The automatic changed the level: the switch says so, and the next window starts there.
  renderer.onDetailChange(() => {
    graphics.noteLevel(graphicsLevel());
    renderGraphics();
  });

  // --- view: the 3D city or the 2D map ---------------------------------------------------------------------------

  /** The map from above, or on the 2D map a word that it is the view already. */
  function toggleMap() {
    if (app.map2d) return say(map2dWords.mapIsView());
    app.toggleMapView();
  }
  /**
   * Another view. The 2D map takes over at once, with the city, the lens and the selection as they are; the 3D city
   * needs a new load of the window (its context cannot follow the map on the same canvas), which Settings offers.
   */
  function setView(setting: ViewSetting) {
    if (!VIEW_SETTINGS.includes(setting)) return;
    viewSetting.set(setting);
    if (setting === "2d") renderer.showFlat("chosen");
    renderPanel();
  }
  renderer.onModeChange((mode) => {
    capabilities.webgl = mode.mode === "3d";
    app.setMap2d(mode.reason);
    if (mode.reason === "context-lost") say(map2dWords.switched());
    refresh();
  });

  // --- language: English and German --------------------------------------------------------------------------

  /**
   * Another language: the page and every part of the window speak it at once, with the city, the camera and the
   * selection as they are. What the agent reads (`look`) stays English whatever the window speaks.
   */
  function setLanguage(setting: LanguageSetting) {
    const before = localeVersion();
    language.set(setting);
    if (localeVersion() === before) return renderPanel();
    relocalize();
  }
  const relocalize = () => {
    applyPageTexts(doc);
    // Everything drawn from a key is drawn again: the keys do not know the language.
    pathKey = "";
    cardKey = "";
    filtersKey = "";
    legendKey = "";
    listKey = "";
    listCache = null;
    countCache = null;
    buildBarKey = "";
    railFor = "";
    pinKey = "";
    panelKeys.clear();
    legendMore?.remove();
    legendMore = null;
    // The hidden announcement of the last lens was said in the old language; it is not said again, so it goes
    // rather than wait in the page in the old language until the next change of lens. A live region does
    // not speak what is removed.
    $("announce").textContent = "";
    postcard.relabel();
    structurePanel.relabel();
    if (search.isOpen) search.refresh();
    code.relabel();
    // A walk of the window says its stations in the new language, a tour with texts in it shows them: at once, at
    // the station and the sentence where it is.
    app.relocalizeWalk();
    playback.relocalize();
    tourSound.relocalize();
    guide.relocalize();
    tourBar.relabel();
    refresh();
  };

  // --- postcard: a picture of the city to show ----------------------------------------------------------------

  const postcard = new PostcardPanel(doc, {
    capture: (request) => renderer.capture?.(request) ?? null,
    input: () => {
      const c = city();
      const lens = app.scene.lens;
      const legendOf = () =>
        lensLegend()
          .filter((item) => item.swatch !== "none")
          .map((item) => ({ color: item.color ?? null, text: item.text }));
      return {
        // The name, never the path of the solution file; without a solution the name of the land.
        solution: solutionName(app.status.solution) ?? (c ? app.labelOf(0) : ""),
        date: Date.now(),
        types: app.status.counts?.types ?? 0,
        projects: app.status.counts?.projects ?? (c ? childrenOf(c, 0).length : 0),
        lens: lens === "overview" ? null : { name: lensInfo(lens).name, items: legendOf() },
      };
    },
    appearance: () => app.appearance,
    storage: prefs,
    say,
  });
  function openPostcard() {
    if (city()?.stage !== "full") return say(w("postcardNeedsCity"));
    if (!renderer.capture) return say(w("postcardNoCapture"));
    search.close();
    postcard.open();
  }

  // --- data state -------------------------------------------------------------------------------------------

  const dataBox = $<HTMLButtonElement>("data");
  const dataText = $("data-text");
  /** The next render of the data state: every second while it counts, or when a quiet relayout ends. */
  let dataTick: ReturnType<typeof setTimeout> | undefined;
  /** The details of the analysis under the data state while they are open, and what they showed last. */
  let dataPopup: PopupHandle | null = null;
  let dataPopupKey = "";
  const analysisContext = () => ({ since: app.statusSince, agent: app.agent, surveying: app.cityActions.waitingFor(), aicb: aicbSharedOf(app.live.info) });
  const analysisNow = () => analysisDetails(app.status, Date.now(), { ...analysisContext(), asked: app.cityActions.asking("reanalyze") });
  /** "Analyse again" (way 2): the server analyses now; the button waits for its answer. */
  const reanalyze = () => {
    if (app.cityActions.reanalyze()) refresh();
  };
  /**
   * The details of the analysis: the status in a sentence, how fresh the analysis is, the files that
   * changed, "Analyse again" on way 2 and the notes of the analyser. In the popup of the data state and in Settings.
   */
  const analysisBlock = (box: HTMLElement, head: boolean) => {
    const d = analysisNow();
    if (head) box.append(h(doc, "div", { cls: "analysis-head", text: d.head }));
    for (const line of d.lines) box.append(h(doc, "div", { cls: "analysis-line", text: line }));
    if (d.files) box.append(h(doc, "div", { cls: "analysis-files muted", text: d.files }));
    // AICB's shared mode: one quiet line, only when shared.
    if (d.shared) box.append(h(doc, "div", { cls: "analysis-line analysis-shared muted", text: d.shared }));
    if (d.reanalyze) {
      const again = button(doc, d.reanalyze.label, reanalyze, { cls: "primary", title: d.reanalyze.title });
      again.disabled = d.reanalyze.disabled;
      box.append(h(doc, "div", { cls: "acts" }, again));
    }
    if (d.warningsTitle) {
      const notes = h(doc, "details", { cls: "analysis-notes" }, h(doc, "summary", { text: d.warningsTitle }));
      for (const note of d.warnings) notes.append(h(doc, "div", { cls: "muted", text: note }));
      box.append(notes);
    }
  };
  dataBox.onclick = () => {
    const handle = openPopup(doc, dataBox, analysisLabel(), (box) => analysisBlock(box, true), () => {
      dataPopup = null;
      dataBox.setAttribute("aria-expanded", "false");
    });
    if (!handle) return;
    dataPopup = handle;
    dataPopupKey = JSON.stringify(analysisNow());
    dataBox.setAttribute("aria-expanded", "true");
  };

  /** Settings of the relations focus (direction, steps, kinds, the rest), in the panel Lenses. */
  /** Direction, steps, kinds and the rest of the focus; the lens Impact has only the kinds (its direction is "used by"). */
  const focusSettings = (kindsOnly = false): HTMLElement => {
    const f = focusOf();
    const grid = h(doc, "div", { cls: "grid2" });
    const choice = (label: string, options: [string, string, Focus][], current: string) => {
      const target = h(doc, "span", { cls: "opts", attrs: { role: "radiogroup", "aria-label": label } });
      for (const [value, text, next] of options) {
        target.append(button(doc, text, () => app.setFocus(next), { attrs: { role: "radio", "aria-checked": String(value === current) } }));
      }
      grid.append(h(doc, "span", { cls: "muted", text: label }), target);
    };
    if (!kindsOnly) {
      choice(w("direction"), [["both", w("dirBoth"), { ...f, direction: "both" }], ["in", w("dirIn"), { ...f, direction: "in" }], ["out", w("dirOut"), { ...f, direction: "out" }]], f.direction);
      choice(w("steps"), [["1", "1", { ...f, depth: 1 }], ["2", "2", { ...f, depth: 2 }], ["3", "3", { ...f, depth: 3 }]], String(f.depth));
    }
    const kinds = h(doc, "span", { cls: "opts", attrs: { role: "group", "aria-label": w("kinds") } });
    const on = new Set<KnownEdgeKind>(f.kinds && f.kinds.length > 0 ? f.kinds : EDGE_KINDS);
    for (const kind of EDGE_KINDS) {
      const b = button(doc, kindWord(kind), () => {
        const next = new Set(on);
        if (next.has(kind)) next.delete(kind);
        else next.add(kind);
        if (next.size === 0) return; // at least one kind
        const { kinds: _drop, ...rest } = f;
        app.setFocus(next.size === EDGE_KINDS.length ? rest : { ...rest, kinds: EDGE_KINDS.filter((k) => next.has(k)) });
      }, { attrs: { role: "checkbox", "aria-checked": String(on.has(kind)) } });
      b.prepend(swatch("line", ARC_KIND_COLORS[kind]));
      kinds.append(b);
    }
    grid.append(h(doc, "span", { cls: "muted", text: w("kinds") }), kinds);
    if (!kindsOnly) choice(w("rest"), [["dim", w("restDim"), { ...f, rest: "dim" }], ["isolate", w("restHidden"), { ...f, rest: "isolate" }]], f.rest);
    return grid;
  };

  const swatch = (kind: string, color?: string) => {
    const s = h(doc, "span", { cls: `swatch ${kind}`, attrs: { "aria-hidden": "true" } });
    if (color) {
      s.style.background = color;
      s.style.color = color;
    }
    return s;
  };

  // The server is gone for more than a moment: said once, where every width shows it, and for screen readers.
  const lostBox = $("lost-notice");
  let lostShown: string | null = null;
  const renderLost = () => {
    const lost = app.serverLost;
    const key = lost ? `${lost} ${locale()}` : null;
    if (key === lostShown) return;
    lostShown = key;
    lostBox.hidden = lost === null;
    if (!lost) return;
    const words = lostWords(lost);
    $("lost-notice-title").textContent = words.title;
    $("lost-notice-text").textContent = words.text;
  };
  // A break of the connection is said at once in every width: the text of the location bar shows (and is read) only
  // from 1200 px, the notice above only after some seconds. Its sign at the dot is not only a colour (`data-link`).
  const sayLink = liveSayer($("link-say"));
  let link: LinkState = "never";
  bridge.onConnectionChange((connected) => {
    const change = linkChange(link, connected);
    link = change.state;
    if (change.say !== null && dataText.getClientRects().length === 0) sayLink(w(change.say === "lost" ? "linkLost" : "linkBack"));
  });

  const renderData = () => {
    clearTimeout(dataTick);
    const now = Date.now();
    const state = dataState(app.status, city(), app.loadedAt, now, analysisContext());
    const lost = app.serverLost;
    dataText.textContent = app.connected ? state.text : lost ? lostWords(lost).short : w("disconnected");
    dataBox.dataset.tone = app.connected ? state.tone : "warn";
    dataBox.dataset.link = app.connected ? "on" : "lost";
    const shared = aicbSharedShort(aicbSharedOf(app.live.info));
    dataBox.title = shared ? `${state.title}\n${shared}` : state.title;
    // Seconds of a running analysis, the countdown to the next one, the wait for the agent, the end of a quiet relayout.
    const next = state.ticking ? now + 1000 : state.recheckAt;
    if (next !== undefined) {
      dataTick = setTimeout(() => {
        renderData();
        renderCaption();
      }, Math.max(50, next - now));
    }
    if (dataPopup?.open) {
      const key = JSON.stringify(analysisNow());
      if (key !== dataPopupKey) {
        dataPopupKey = key;
        dataPopup.refresh();
      }
    }
  };

  // --- filter bar -------------------------------------------------------------------------------------------

  const filters = $("filters");
  let filtersKey = "";
  const renderFilters = () => {
    // Capped arcs: the counts of the one selected building are those of its card, all relations.
    const info = app.relationsInfo;
    const one = app.scene.select.length === 1 && !info.member ? detailsById.get(app.scene.select[0]!) : undefined;
    const totals = one ? relationTotals(one.counts) : undefined;
    // While "changed together" is shown no arc of a relation is drawn: a count of them would say there are none.
    const chips = app.togetherShown ? [] : filterChips(app.scene, totals ? { ...info, totals } : info, (id) => app.label(id));
    // The lens Unused: what it counts, and every restriction with its way back.
    const extra: { text: string; title: string; remove?: () => void; pick?: () => void }[] =
      app.scene.lens === "unused"
        ? unusedChips(city(), app.unusedFilter, app.keptElsewhere).map((c) => ({ text: c.text, title: c.title, ...(c.without ? { remove: () => app.setUnusedFilter(c.without!) } : {}) }))
        : app.scene.lens === "changes"
          ? (noChanges() ? [] : changesChips(app.changes, app.changesPending, app.changesFilter, app.visitBasis)).map((c) => ({ text: c.text, title: c.title, ...(c.without ? { remove: () => app.setChangesFilter(c.without!) } : {}) }))
          : app.scene.lens === "complexity"
            ? complexityChips(city(), shownMetric(city(), app.scene.metric))
            : app.scene.lens === "hotspots"
            ? hotspotsChips(city(), app.hotspotHistory, shownHotspotMetric(city(), app.scene.metric))
            : app.scene.lens === "layers"
              ? layersChips(city(), shownLayerMetric(app.scene.metric))
              : app.scene.lens === "impact"
                ? impactChips(city(), app.scene.select, app.impact, app.impactFilter, (id) => app.label(id)).map((c) => {
                    const r = c.remove;
                    const remove = !r ? undefined : "select" in r ? () => app.setSelection(r.select) : "filter" in r ? () => app.setImpactFilter(r.filter) : () => app.setFocus(withoutKinds(focusOf()));
                    return { text: c.text, title: c.title, ...(remove ? { remove } : {}) };
                  })
                : app.scene.lens === "architecture"
                  ? architectureChips(city(), app.architecture, app.architectureFilter).map((c) => ({ text: c.text, title: c.title, ...(c.without ? { remove: () => app.setArchitectureFilter(c.without!) } : {}) }))
                  : app.scene.lens === "path"
                    ? pathChips(city(), app.scene.select, app.pathAnswer, (id) => app.label(id), app.pathView).map((c) => ({ text: c.text, title: c.title, ...(c.remove ? { remove: () => pathAction(c.remove!) } : {}), ...(c.pick ? { pick: () => pathAction(c.pick!) } : {}) }))
                    : app.scene.lens === "domain"
                      ? domainChips(app.factInput, app.domainPreview)
                      : app.scene.lens === "security"
                        ? securitySightOf(app.scene.metric) === "routes"
                          ? routesChips(app.factInput)
                          : securityChips(app.factInput)
                        : app.scene.lens === "health"
                          ? healthChips(app.factInput, app.healthView)
                          : app.scene.lens === "effects"
                            ? effectsChips(app.factInput, app.scene.metric)
                            : app.scene.lens === "wiring"
                              ? wiringChips(app.factInput, app.scene.metric)
                              : [];
    // A walk of the lens Path that plays (or just ended) can become the user's own tour, right
    // beside "Walk this path"; the panel Tours goes on with it.
    if (app.walkShown && !lacks("save")) {
      extra.push({ text: nw("takeWalk"), title: nw("takeWalkHint"), pick: () => {
        setPanel("tours");
        void tourNew.takeWalk();
      } });
    }
    // The lens Path asks one of three questions and shows up to three ways: each a group of choices.
    // The lens Changes counts since the last analysis or since the user's last visit: a choice of two.
    type Choice = { label: string; options: { text: string; title: string; on: boolean; disabled?: boolean; pick: () => void }[] };
    const choices: Choice[] =
      app.scene.lens === "path" && city()?.stage === "full"
        ? pathChoices(city(), app.scene.select, app.pathAnswer, app.pathView).map((c) => ({ label: c.label, options: c.options.map((o) => ({ text: o.text, title: o.title, on: o.on, pick: () => pathAction(o.pick) })) }))
        : app.scene.lens === "changes" && city()?.stage === "full"
          ? (noChanges() ? [] : [changesBasisChoice(app.changesFilter, app.visitBasis)]).map((c) => ({ label: c.label, options: c.options.map((o) => ({ text: o.text, title: o.title, on: o.on, ...(o.disabled ? { disabled: true } : {}), pick: () => app.setChangesFilter(o.next) })) }))
          : sightChoices();
    if (app.scene.lens === "relations" && city()?.stage === "full" && !app.togetherShown) {
      const focus = focusOf();
      choices.unshift({ label: w("rest"), options: (["dim", "isolate"] as const).map((rest) => {
        const text = w(rest === "dim" ? "restDim" : "restHidden");
        return { text, title: text, on: focus.rest === rest, pick: () => app.setFocus({ ...focus, rest }) };
      }) });
    }
    const key = JSON.stringify(chips) + JSON.stringify(extra) + JSON.stringify(choices);
    if (key === filtersKey) return;
    filtersKey = key;
    filters.textContent = "";
    filters.hidden = chips.length + extra.length + choices.length === 0;
    for (const choice of choices) {
      const group = h(doc, "span", { cls: "chip choice", attrs: { role: "radiogroup", "aria-label": choice.label } });
      group.append(h(doc, "span", { cls: "muted", text: choice.label }));
      for (const o of choice.options) {
        const b = button(doc, o.text, o.pick, { title: o.title, attrs: { role: "radio", "aria-checked": String(o.on) } });
        // Off with its reason in the tooltip: the button says why it cannot be chosen.
        if (o.disabled) {
          b.disabled = true;
          b.setAttribute("aria-disabled", "true");
        }
        group.append(b);
      }
      filters.append(group);
      // On a phone the group is one line that is swiped: the chosen one stays in sight when the bar is drawn anew.
      const chosen = group.querySelector<HTMLElement>('[aria-checked="true"]');
      if (chosen && group.scrollWidth > group.clientWidth) group.scrollLeft = chosen.offsetLeft - group.offsetLeft - group.clientWidth / 3;
    }
    for (const chip of extra) {
      if (chip.pick) {
        filters.append(button(doc, chip.text, chip.pick, { cls: "chip act", title: chip.title }));
        continue;
      }
      const el = h(doc, "span", { cls: chip.remove ? "chip" : "chip info", text: chip.text, title: chip.title });
      if (chip.remove) el.append(button(doc, "×", chip.remove, { title: chip.title, attrs: { "aria-label": `${chip.title}: ${chip.text}` } }));
      filters.append(el);
    }
    for (const chip of chips) {
      const el = h(doc, "span", { cls: chip.remove ? "chip" : "chip info", text: chip.text, ...(chip.title && !chip.remove ? { title: chip.title } : {}) });
      const removal = chip.remove;
      if (removal) {
        el.append(
          button(doc, "×", () => ("select" in removal ? app.setSelection(removal.select) : app.setFocus(removal.focus)), {
            title: chip.title ?? w("remove"),
            attrs: { "aria-label": `${chip.title ?? w("remove")}: ${chip.text}` },
          }),
        );
      }
      filters.append(el);
    }
  };

  // --- selection card ---------------------------------------------------------------------------------------

  const card = $("card");
  // The floors of a building in its card: one Tab stop, the arrows move in them.
  new RovingList(card, { rows: ".members button:not(:disabled)", current: ".current" });
  let cardKey = "";

  // --- code notes and orders: the user decides in the card, the agent writes, the server follows --------------

  /** The note being written in the card; kept while the card is rebuilt. */
  let noteDraft: { target: string; kind: NoteOrderKind; reason: string } | null = null;
  let noteFocus = false;
  const notesKeyOf = (id: string | undefined) =>
    id === undefined ? "" : JSON.stringify([app.orders.orders.filter((o) => o.target === id), app.orders.localNotes.filter((n) => n.target === id), app.orders.spelling, noteDraft?.target === id ? noteDraft.kind : null]);
  const goTo = (id: string) => {
    const i = app.indexOf(id);
    if (i !== undefined) go(i);
  };
  /** Copies the short sentence for the chat; the order itself comes from the server. */
  const copySentence = (what: string) =>
    navigator.clipboard.writeText(orderSentence()).then(
      () => say(w("sentenceCopied", { what, chat: chatWith() })),
      () => say(w("tellAgent", { what, agent: agentName(), sentence: orderSentence() })),
    );
  const openNote = (target: string, kind: NoteOrderKind = "keep") => {
    if (lacks("save")) return unavailable("save");
    noteDraft = { target, kind, reason: noteDraft?.target === target ? noteDraft.reason : "" };
    todoDraft = null;
    proposalDraft = null;
    noteFocus = true;
    cardKey = "";
    renderCard();
  };
  const closeNote = () => {
    noteDraft = null;
    cardKey = "";
    renderCard();
  };
  /** What the card says about notes and orders on the type, each with its way out. */
  const noteList = (d: TypeDetails): HTMLElement | null => {
    const lines = noteLines(app.orders, d.id, d, app.agent);
    if (lines.length === 0) return null;
    const box = h(doc, "div", { cls: "notes" });
    for (const l of lines) {
      const row = h(doc, "div", { cls: `noteline ${l.kind}`, text: l.text });
      const r = l.remove;
      if (r) {
        row.append(
          button(doc, "×", () => (r.order !== undefined ? app.withdrawOrder(r.order) : r.local ? app.deleteLocalNote(r.local.target, r.local.kind) : undefined), {
            cls: "remove",
            title: r.label,
            attrs: { "aria-label": r.label },
          }),
        );
      }
      box.append(row);
    }
    return box;
  };
  /** The form of a note: kind, reason, the line it becomes, and the three ways (agent, clipboard, local). */
  const noteForm = (d: TypeDetails): HTMLElement => {
    const draft = noteDraft!;
    const box = h(doc, "div", { cls: "noteform" });
    box.append(h(doc, "h3", { text: w("codeNote") }));
    const kinds = h(doc, "div", { cls: "opts", attrs: { role: "radiogroup", "aria-label": w("noteKind") } });
    for (const k of NOTE_ORDER_KINDS) {
      kinds.append(
        button(doc, NOTE_KIND_NAMES[k], () => {
          draft.kind = k;
          noteFocus = true;
          cardKey = "";
          renderCard();
        }, { title: k === "keep" ? w("noteKeepHint") : w("noteCautionHint"), attrs: { role: "radio", "aria-checked": String(draft.kind === k) } }),
      );
    }
    const text = h(doc, "textarea", { cls: "note-reason", attrs: { rows: "2", maxlength: String(NOTE_REASON_MAX), placeholder: NOTE_PROMPTS[draft.kind], "aria-label": w("noteReason") } }) as HTMLTextAreaElement;
    text.value = draft.reason;
    const preview = h(doc, "code", { cls: "preview" });
    const hint = h(doc, "div", { cls: "note" });
    const send = button(doc, app.agent ? w("sendTo", { agent: app.agent }) : w("sendToYours"), () => {
      app.sendOrder("add", draft.kind, d.id, draft.reason);
      noteDraft = null;
      void copySentence(w("orderMade"));
    }, { cls: "primary", title: app.agent ? w("sendHint", { agent: app.agent }) : w("sendHintYours") });
    const copyLine = button(doc, w("copyLine"), () => {
      const line = notePreview(app.orders, draft.kind, draft.reason);
      if (line) navigator.clipboard.writeText(line).then(() => say(w("lineCopied")), () => say(w("copyFailed")));
    }, { title: w("copyLineHint") });
    const local = button(doc, w("localNote"), () => {
      app.saveLocalNote(d.id, draft.kind, draft.reason);
      noteDraft = null;
      say(w("localNoteKept"));
    }, { title: w("localNoteHint") });
    const update = () => {
      draft.reason = text.value;
      const line = notePreview(app.orders, draft.kind, draft.reason);
      preview.textContent = line ?? "";
      preview.hidden = line === null;
      const ways = noteWays(app.orders, draft.kind, draft.reason);
      send.disabled = !ways.order;
      copyLine.disabled = !ways.copy;
      local.disabled = !ways.local;
      hint.textContent =
        line === null
          ? w("noSpelling")
          : draft.reason.trim() !== "" && ways.problem
            ? ways.problem
            : w("lineHint");
    };
    text.addEventListener("input", update);
    text.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeNote();
      } else if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        if (!send.disabled) send.click();
      }
    });
    update();
    box.append(kinds, text, preview, hint, h(doc, "div", { cls: "actions" }, send, copyLine, local, button(doc, w("cancel"), closeNote)));
    if (noteFocus) {
      noteFocus = false;
      queueMicrotask(() => {
        text.focus();
        text.setSelectionRange(text.value.length, text.value.length);
      });
    }
    return box;
  };

  // --- to-do list: types the user remembers for later; the server keeps the list -------------------------------

  /** The entry being written in the card (with `id`: being changed); kept while the card is rebuilt. */
  let todoDraft: { target: string; kind: TodoKind; text: string; id?: number } | null = null;
  let todoFocus = false;
  /** What the panel Places shows of the list: one kind or all, done entries or not. */
  let todoFilter: TodoKind | null = null;
  /** What the panel Places lists of the buildings under construction, and a counter that ages "2 min ago". */
  let siteFilter: ConstructionFilter = "all";
  let constructionTick = 0;
  /** Counts the 10 s steps in which the footprints' "12 s ago" is drawn again. */
  let trailTick = 0;
  let todoShowDone = false;
  const todosKeyOf = (id: string | undefined) =>
    id === undefined ? "" : JSON.stringify([todosOf(app.todos, id), todoDraft?.target === id ? [todoDraft.kind, todoDraft.id ?? null] : null]);
  const openTodo = (target: string, entry?: TodoItem) => {
    const fresh = todoDraft?.target === target && todoDraft.id === undefined;
    todoDraft = entry ? { target, kind: entry.kind, text: entry.text, id: entry.id } : { target, kind: fresh ? todoDraft!.kind : "refactor", text: fresh ? todoDraft!.text : "" };
    noteDraft = null;
    proposalDraft = null;
    todoFocus = true;
    cardKey = "";
    renderCard();
  };
  const closeTodo = () => {
    todoDraft = null;
    cardKey = "";
    renderCard();
  };
  /** T and the command: the form for the one selected building, or away with it. */
  const openTodoForSelection = () => {
    if (lacks("save")) return unavailable("save");
    const sel = app.scene.select;
    const i = sel.length === 1 ? app.indexOf(sel[0]!) : undefined;
    if (i === undefined || city()?.kind[i] !== NodeKind.Building) return say(w("todoSelectOne"));
    const draft = todoDraft;
    if (draft && draft.target === sel[0] && draft.id === undefined) closeTodo();
    else openTodo(sel[0]!);
  };
  const copyText = (text: string, what: string) =>
    navigator.clipboard.writeText(text).then(
      () => say(w("pasteInto", { what, chat: chatWith() })),
      () => say(w("tellAgentText", { agent: agentName(), text })),
    );
  /** The open entries on a building, in the card: a click changes one, ✓ ticks it off. */
  const todoList = (target: string): HTMLElement | null => {
    const open = todosOf(app.todos, target).filter((t) => !t.done);
    if (open.length === 0) return null;
    const box = h(doc, "div", { cls: "notes" });
    for (const t of open) {
      const name = `${TODO_KIND_NAMES[t.kind]}${t.text ? `: ${t.text}` : ""}`;
      const row = h(doc, "div", { cls: "noteline todo" });
      row.style.borderLeftColor = TODO_COLORS[t.kind];
      row.append(
        button(doc, w("todoEntry", { name }), () => openTodo(target, t), { cls: "link", title: w("todoChange") }),
        button(doc, "✓", () => {
          app.setTodoDone(t.id, true);
          say(w("todoTicked", { name }));
        }, { cls: "remove", title: w("tickOff"), attrs: { "aria-label": w("tickOffName", { name }) } }),
      );
      box.append(row);
    }
    return box;
  };
  /** The form of an entry: kind, an optional text; a changed entry can also be copied as a request, or deleted. */
  const todoForm = (target: string): HTMLElement => {
    const draft = todoDraft!;
    const box = h(doc, "div", { cls: "noteform todoform" });
    box.append(h(doc, "h3", { text: draft.id === undefined ? w("todoList") : w("todoChangeTitle") }));
    const kinds = h(doc, "div", { cls: "opts", attrs: { role: "radiogroup", "aria-label": w("todoKind") } });
    for (const k of TODO_KINDS) {
      const b = button(doc, TODO_KIND_NAMES[k], () => {
        draft.kind = k;
        todoFocus = true;
        cardKey = "";
        renderCard();
      }, { title: TODO_KIND_HINTS[k], attrs: { role: "radio", "aria-checked": String(draft.kind === k) } });
      b.style.setProperty("--todo", TODO_COLORS[k]);
      kinds.append(b);
    }
    const text = h(doc, "input", { cls: "todo-text", attrs: { type: "text", maxlength: String(TODO_TEXT_MAX), placeholder: TODO_PROMPTS[draft.kind], "aria-label": w("todoWhat") } }) as HTMLInputElement;
    text.value = draft.text;
    text.addEventListener("input", () => (draft.text = text.value));
    const save = button(doc, draft.id === undefined ? w("remember") : w("save"), () => {
      app.saveTodo(target, draft.kind, draft.text, draft.id);
      say(draft.id === undefined ? w("todoAdded", { kind: TODO_KIND_NAMES[draft.kind] }) : w("todoChanged"));
      closeTodo();
    }, { cls: "primary", title: w("todoSaveHint") });
    const actions = h(doc, "div", { cls: "actions" }, save);
    const entry = draft.id === undefined ? undefined : app.todos.find((t) => t.id === draft.id);
    if (entry) {
      actions.append(
        button(doc, w("copyRequest"), () => void copyText(todoRequest({ ...entry, kind: draft.kind, text: draft.text.trim() }), w("requestCopied")), { title: app.agent ? w("copyRequestHint", { agent: app.agent }) : w("copyRequestHintYours") }),
        button(doc, w("delete"), () => {
          app.deleteTodo(entry.id);
          say(w("todoDeleted"));
          closeTodo();
        }, { title: w("deleteEntry") }),
      );
    }
    actions.append(button(doc, w("cancel"), closeTodo));
    text.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeTodo();
      } else if (e.key === "Enter") {
        e.preventDefault();
        save.click();
      }
    });
    box.append(kinds, text, h(doc, "div", { cls: "note", text: w("todoNote") }), actions);
    if (todoFocus) {
      todoFocus = false;
      queueMicrotask(() => {
        text.focus();
        text.setSelectionRange(text.value.length, text.value.length);
      });
    }
    return box;
  };

  // --- proposals: drafts from the card, the user orders, the agent builds, the server accepts ---

  /** The proposal being written in the card: the new name, or the namespace and project to move to. */
  let proposalDraft: { target: string; op: CardOp; value: string; project: string } | null = null;
  let proposalFocus = false;
  /** Ghost buildings: the city shows the proposal the card shows in full; a click on another one picks it. */
  const ghosts = new ProposalGhosts(app, renderer);
  const proposalsKeyOf = (id: string | undefined) =>
    id === undefined ? "" : JSON.stringify([ghosts.at(id).map((p) => [p.id, p.state, p.changedAt, p.current]), proposalDraft?.target === id ? proposalDraft.op : null, ghosts.key()]);
  /**
   * The user picked a proposal: the camera frames where it starts and where it ends together, beside the card.
   * Nothing moves by itself: only this click flies. An opened building stays as it is: its floors are the
   * picture. False when the plan shows nothing to frame.
   */
  const frameProposal = (): boolean => {
    if (app.floors && !app.mapView) return true;
    const nodes = ghosts.frameNodes();
    if (nodes.length === 0) return false;
    app.frameNodes(nodes);
    return true;
  };
  /** Proposals on the floor being read (members as targets): a section of the card with its own draft. */
  const floorProposals = new FloorProposals(doc, app, () => renderCard());
  const openProposal = (target: string, op: CardOp, name: string) => {
    const same = proposalDraft?.target === target && proposalDraft.op === op;
    proposalDraft = same ? proposalDraft : { target, op, value: op === "rename" ? name : "", project: "" };
    noteDraft = null;
    todoDraft = null;
    proposalFocus = true;
    cardKey = "";
    renderCard();
  };
  const closeProposal = () => {
    proposalDraft = null;
    cardKey = "";
    renderCard();
  };
  const proposalActionWords = (a: ProposalAction): [string, string] => {
    switch (a) {
      case "order":
        return [w("pOrder"), app.agent ? w("pOrderHint", { agent: app.agent }) : w("pOrderHintYours")];
      case "again":
        return [w("pAgain"), w("pAgainHint")];
      case "withdraw":
        return [w("pWithdraw"), w("pWithdrawHint")];
      case "refresh":
        return [w("pRefresh"), w("pRefreshHint")];
      case "remove":
        return [w("pClear"), w("pClearHint")];
    }
  };
  const runProposalAction = (a: ProposalAction, p: ProposalEntry) => {
    switch (a) {
      case "order":
      case "again":
        app.proposals.order(p.id);
        return void copySentence(a === "order" ? w("ordered") : w("sentAgain"));
      case "withdraw":
        return app.proposals.withdraw(p.id);
      case "refresh":
        return app.proposals.refresh();
      case "remove":
        return app.proposals.remove(p.id);
    }
  };
  const proposalButtons = (row: ProposalRow): HTMLElement => {
    const acts = h(doc, "div", { cls: "actions" });
    for (const a of row.actions) {
      const [word, title] = proposalActionWords(a);
      acts.append(button(doc, word, () => runProposalAction(a, row.entry), { cls: a === "order" ? "primary" : "", title }));
    }
    return acts;
  };
  /** Selects and frames buildings named by a check or a review. */
  const showBuildings = (ids: string[]) => {
    const nodes = ids.map((id) => app.indexOf(id)).filter((v): v is number => v !== undefined);
    if (nodes.length === 1) app.select(nodes[0]!, { fly: true });
    else if (nodes.length > 1) selectMembers(nodes);
  };
  /** "Check with AICB" of a proposal and what it answered. */
  const proposalCheck = (row: ProposalRow): HTMLElement | null => checkBlock(doc, app.live, row.entry.id, row.entry.state === "draft" || row.entry.state === "ordered" || row.entry.state === "deviates", showBuildings);
  /**
   * The buildings of a full district that make room for a proposal (an estimate of the layout after the steps): how
   * many, and the first by name with how far they move; a name looks at the building and keeps the selection, so the
   * city goes on showing the proposal.
   */
  const roomBlock = (room: RoomLine): HTMLElement => {
    const box = h(doc, "div", { cls: "pestimates proom", attrs: { role: "group", "aria-label": w("makeRoom") } }, h(doc, "span", { cls: "plabel", text: room.text }));
    const names = h(doc, "div", { cls: "room-names" });
    room.named.forEach((b, k) => {
      const i = app.indexOf(b.id);
      const label = `${b.name} ${b.distance}`;
      names.append(i !== undefined ? button(doc, label, () => app.lookAt(i), { cls: "link", title: w("roomMove", { name: b.name, distance: b.distance }) }) : h(doc, "span", { text: label }));
      if (k < room.named.length - 1) names.append(doc.createTextNode(", "));
    });
    // "A 6 m, B 4 m und 1 weiteres": no comma before "und", as in the line of the panel Agent.
    if (room.more > 0) names.append(doc.createTextNode(` ${w("andMore", { count: room.more })}`));
    box.append(names);
    return box;
  };
  /** One proposal in full: its steps with what the model says and what the preview estimates, apart. */
  const proposalDetail = (row: ProposalRow): HTMLElement => {
    const p = row.entry;
    const box = h(doc, "div", { cls: `proposal ${p.origin}` });
    box.append(h(doc, "div", { cls: "ptitle" }, h(doc, "b", { text: row.title }), h(doc, "span", { cls: "muted", text: ` · ${row.state}` })));
    if (p.reason) box.append(h(doc, "div", { cls: p.origin === "agent" ? "pwhy agent" : "pwhy", text: w("quoted", { text: p.reason }) }));
    p.preview.forEach((s, k) => {
      const lines = stepLines(s);
      if (p.preview.length > 1) box.append(h(doc, "div", { cls: "pstep", text: w("step", { n: k + 1, sentence: lines.sentence }) }));
      if (lines.facts.length > 0) {
        const facts = h(doc, "div", { cls: "pfacts", attrs: { role: "group", "aria-label": w("fromModel") } }, h(doc, "span", { cls: "plabel", text: w("fromModel") }));
        for (const f of lines.facts) facts.append(h(doc, "div", { text: f }));
        box.append(facts);
      }
      if (lines.estimates.length > 0) {
        const est = h(doc, "div", { cls: "pestimates", attrs: { role: "group", "aria-label": w("estimate") } }, h(doc, "span", { cls: "plabel", text: w("estimateLong") }));
        for (const e of lines.estimates) est.append(h(doc, "div", { text: e }));
        box.append(est);
      }
      for (const n of lines.notices) box.append(h(doc, "div", { cls: "note", text: n }));
    });
    const room = roomLine(p);
    if (room) box.append(roomBlock(room));
    for (const text of row.warnings) box.append(h(doc, "div", { cls: "note", text }));
    for (const x of row.stale) box.append(h(doc, "div", { cls: "note warn", text: w("staleFit", { what: x }) }));
    if (!p.current && p.state === "draft") box.append(h(doc, "div", { cls: "note", text: w("earlierPreview") }));
    if (row.acceptance.length > 0) {
      const acc = h(doc, "div", { cls: `pacceptance ${p.acceptance?.verdict ?? ""}`, attrs: { role: "group", "aria-label": w("acceptance") } }, h(doc, "span", { cls: "plabel", text: w("acceptanceLong") }));
      for (const a of row.acceptance) acc.append(h(doc, "div", { text: a }));
      box.append(acc);
    }
    box.append(proposalButtons(row));
    const check = proposalCheck(row);
    if (check) box.append(check);
    return box;
  };
  /**
   * The open proposals on a building: one in full (the one the user picked, else the newest), which is the one the
   * city shows; the others in one line each, a click picks one.
   */
  const proposalSection = (target: string): HTMLElement | null => {
    const open = ghosts.at(target);
    if (open.length === 0) return null;
    const rows = open.map((p) => proposalRows([p], app.agent)[0]!);
    const box = h(doc, "div", { cls: "proposals" }, h(doc, "h3", { text: rows.length === 1 ? w("proposal") : w("proposals", { count: rows.length }) }));
    rows.forEach((r, k) => {
      if (k === 0) {
        box.append(proposalDetail(r));
        // How to read what the city shows of it: the forms in words.
        const caption = ghosts.caption;
        if (caption) box.append(h(doc, "div", { cls: "note plan-caption", text: caption }));
      } else {
        box.append(button(doc, `${r.title} · ${r.state}`, () => {
          ghosts.pick(r.entry.id);
          renderCard();
          frameProposal();
        }, { cls: `link noteline ${r.entry.origin === "agent" ? "order" : ""}`, title: w("proposalShow") }));
      }
    });
    return box;
  };
  /** The form of a proposal from the card: remove asks once, rename takes a name, move a namespace (and a project). */
  const proposalForm = (i: number, name: string): HTMLElement => {
    const draft = proposalDraft!;
    const c = city()!;
    const box = h(doc, "div", { cls: "noteform proposalform" });
    const titles: Record<CardOp, string> = { remove: w("pRemoveTitle", { name }), rename: w("pRenameTitle", { name }), move: w("pMoveTitle", { name }) };
    box.append(h(doc, "h3", { text: titles[draft.op] }));
    const make = button(doc, w("makeDraft"), () => {
      const input = cardProposal(draft.op, draft.target, name, draft.value, draft.project || undefined);
      if (!input) return say(w("nameFirst"));
      app.proposals.create(input);
      closeProposal();
    }, { cls: "primary", title: app.agent ? w("makeDraftHint", { agent: app.agent }) : w("makeDraftHintYours") });
    const keys = (field: HTMLInputElement | HTMLSelectElement) =>
      field.addEventListener("keydown", (e) => {
        const k = (e as KeyboardEvent).key;
        if (k === "Escape") {
          e.stopPropagation();
          closeProposal();
        } else if (k === "Enter") {
          e.preventDefault();
          make.click();
        }
      });
    let first: HTMLElement | null = null;
    if (draft.op === "rename") {
      const field = h(doc, "input", { cls: "todo-text proposal-name", attrs: { type: "text", maxlength: "200", "aria-label": w("newName"), spellcheck: "false" } }) as HTMLInputElement;
      field.value = draft.value;
      field.addEventListener("input", () => (draft.value = field.value));
      keys(field);
      box.append(field);
      first = field;
    } else if (draft.op === "move") {
      const choices = moveChoices(c, i);
      const listId = "proposal-namespaces";
      const field = h(doc, "input", { cls: "todo-text proposal-ns", attrs: { type: "text", maxlength: "500", list: listId, placeholder: w("nsPlaceholder"), "aria-label": w("targetNs"), spellcheck: "false" } }) as HTMLInputElement;
      field.value = draft.value;
      const options = h(doc, "datalist", { attrs: { id: listId } });
      const fill = () => {
        options.textContent = "";
        for (const ch of choices) if (draft.project === "" ? ch.own : ch.project === draft.project) options.append(h(doc, "option", { attrs: { value: ch.namespace }, text: ch.label }));
      };
      fill();
      field.addEventListener("input", () => (draft.value = field.value));
      keys(field);
      const projects = h(doc, "select", { cls: "proposal-project", attrs: { "aria-label": w("project") } }) as HTMLSelectElement;
      projects.append(h(doc, "option", { attrs: { value: "" }, text: w("ownProject") }));
      const own = projectOf(c, i);
      for (let k = 0; k < c.nodeCount; k++) {
        if (c.kind[k] !== NodeKind.City) continue;
        const id = app.idOf(k);
        if (id === own) continue;
        projects.append(h(doc, "option", { attrs: { value: id }, text: w("intoProject", { name: app.labelOf(k) }) }));
      }
      projects.value = draft.project;
      projects.addEventListener("change", () => {
        draft.project = projects.value;
        fill();
      });
      keys(projects);
      box.append(field, options, projects);
      first = field;
    }
    box.append(
      h(doc, "div", { cls: "note", text: app.agent ? w("draftNote", { agent: app.agent }) : w("draftNoteYours") }),
      h(doc, "div", { cls: "actions" }, make, button(doc, w("cancel"), closeProposal)),
    );
    if (proposalFocus) {
      proposalFocus = false;
      const target = first ?? make;
      queueMicrotask(() => target.focus());
    }
    return box;
  };
  /** A swap the build mode refused across a district border: the offer to propose a move instead. */
  let crossing: CrossingOffer | null = null;
  /** Dragging a building in the build mode (`build-drag.ts`); attached below, next to the pointer input. */
  let buildDrag: BuildDrag | null = null;

  // Pins over the buildings on the list: a small flag with the letter of each kind, in the colour of the kind.
  const pinLayer = h(doc, "div", { attrs: { id: "todo-pins" } });
  canvas.after(pinLayer);
  const pinEls = new Map<string, HTMLElement>();
  let pinKey = "";
  const placePins = () => {
    if (pinEls.size === 0) return;
    const box = canvas.getBoundingClientRect();
    for (const [target, el] of pinEls) {
      const i = app.indexOf(target);
      const p = i === undefined ? null : renderer.screenPoint(i);
      const inside = p !== null && p.x >= box.left && p.x <= box.right && p.y >= box.top && p.y <= box.bottom;
      el.hidden = !inside;
      if (inside) {
        el.style.left = `${Math.round(p.x - box.left)}px`;
        el.style.top = `${Math.round(p.y - box.top)}px`;
      }
    }
  };
  const renderPins = () => {
    const c = city();
    const pins = c?.stage === "full" ? todoPins(app.todos).filter((pin) => app.indexOf(pin.target) !== undefined) : [];
    const key = `${c?.nodeCount}|${JSON.stringify(pins)}|${localeVersion()}`;
    if (key !== pinKey) {
      pinKey = key;
      pinLayer.textContent = "";
      pinEls.clear();
      for (const pin of pins) {
        const i = app.indexOf(pin.target)!;
        const el = button(doc, "", () => go(i), { cls: "todo-pin", title: `${app.labelOf(i)}\n${pin.lines.join("\n")}`, attrs: { tabindex: "-1", "aria-hidden": "true" } });
        for (const k of pin.kinds) {
          const flag = h(doc, "span", { text: pinLetter(k) });
          flag.style.background = TODO_COLORS[k];
          el.append(flag);
        }
        if (pin.count > pin.kinds.length) el.append(h(doc, "sup", { text: String(pin.count) }));
        pinEls.set(pin.target, el);
        pinLayer.append(el);
      }
    }
    placePins();
  };
  renderer.onCameraChange(placePins);

  // --- build mode: palette, place, ring, swap, undo; the server keeps every change ------------------------------

  const buildToggle = $<HTMLButtonElement>("build-toggle");
  const buildBar = $("build-bar");
  /** The question before "reset to rules" is on screen. */
  let resetAsked = false;
  /** Its tick: the suggestions of the agent go too (off each time the question comes). */
  let resetAgentToo = false;
  /** The question before surveying the city anew is on screen. */
  let surveyAsked = false;
  /**
   * What the last resurvey or its undo did, said in the bar of the build mode until the next step there (a note that
   * only flashes as a toast is easily missed). `mark` is the step to undo at that moment.
   */
  let surveyNote: { text: string; mark: unknown } | null = null;
  /** What the build section of the card shows for a node; the card is rebuilt when it changes. */
  const buildKeyOf = (id: string | undefined) => {
    if (id === undefined) return "";
    // Outside the build mode the card of a district still names its ring.
    if (!app.build.on) return id.startsWith("~") ? JSON.stringify(app.build.info(id)?.user?.ring ?? null) + JSON.stringify(app.build.info(id)?.agent ?? null) : "";
    const moving = app.build.moving === id ? `|move:${app.build.freeLots ? app.build.freeLots.lots.length : "asking"}` : "";
    return `${JSON.stringify(app.build.info(id) ?? null)}|${app.build.swapping ?? ""}${moving}`;
  };
  const shortName = (id: string) => {
    const i = app.indexOf(id);
    return i === undefined ? id : app.labelOf(i);
  };
  /** The build section of the card for a building or a district; null for other nodes. */
  const buildSection = (i: number, kind: NodeKind): HTMLElement | null => {
    const c = city();
    if (!c || c.stage !== "full" || (kind !== NodeKind.Building && kind !== NodeKind.District)) return null;
    const id = app.idOf(i);
    const info = app.build.info(id);
    if (!info) app.build.request(id);
    const name = app.labelOf(i);
    const change = (changes: Parameters<typeof app.build.change>[0], label: string) => {
      app.noteBuild(id);
      app.build.change(changes, label);
    };
    const back = () => change([{ target: id, clear: kind === NodeKind.District ? ["ring"] : ["form", "place"] }], w("undoBack", { name }));
    if (kind === NodeKind.District) {
      return districtSection(doc, info, app.agent, {
        ring: (ring) => change([{ target: id, ring }], ring === "core" ? w("undoRingCore", { name }) : ring === "edge" ? w("undoRingEdge", { name }) : w("undoRingMiddle", { name })),
        back,
      });
    }
    const shown = BUILDING_FORMS[formOf(c, i)]?.key;
    return buildingSection(doc, info, shown, app.agent, app.build.swapping === id, {
      form: (key) => change([{ target: id, form: key }], w("undoForm", { name, form: formWordOfKey(key) })),
      place: (place) => change([{ target: id, place }], place === "square" ? w("undoSquare", { name }) : place === "edge" ? w("undoEdge", { name }) : w("undoLaidOut", { name })),
      back,
      swap: (on) => {
        if (on) app.build.startMove(null);
        app.build.startSwap(on ? id : null);
        if (on) say(w("swapNow"));
      },
      moveList: (on) => {
        if (on) app.build.startSwap(null);
        app.build.startMove(on ? id : null);
      },
      moveTo: (lot, words) => {
        app.noteBuild(id);
        app.build.moveTo(id, lot.x, lot.z, w("undoMoved", { name, words }));
      },
    }, app.build.moving === id ? app.build.freeLots : undefined);
  };
  const toggleBuild = (on = !app.build.on, note?: string) => {
    if (on && lacks("save")) return unavailable("save");
    resetAsked = false;
    surveyAsked = false;
    surveyNote = null;
    crossing = null;
    // Tour and build mode never run together: building pauses a tour that plays.
    const tour = app.tour;
    const pause = on && !app.build.on && playback.active && (tour?.state === "playing" || tour?.state === "waiting");
    app.build.setOn(on);
    if (pause) playback.control("pause");
    say(note ?? (pause ? `${w("buildOn")} ${w("tourPausedForBuild")}` : on ? w("buildOn") : w("buildOff")));
  };
  /**
   * "Give domains in the build mode": opens the build mode and selects the district of the selection
   * (itself when it is a district or city), whose card has the field, focused. Without a selection it says what to do.
   */
  const openDomainField = () => {
    if (lacks("save")) return unavailable("save");
    if (!app.build.on) toggleBuild(true);
    const c = city();
    const at = app.scene.select[0] !== undefined ? app.indexOf(app.scene.select[0]) : undefined;
    const node = c ? domainFieldNode(c, at) : null;
    if (node === null) return say(w("domainInBuild"));
    domainFocus = app.idOf(node);
    app.select(node, { fly: true });
  };
  /** "Survey anew…": the question in the bar of the build mode first (it opens the build mode). */
  const askSurvey = () => {
    if (lacks("analyse")) return unavailable("analyse");
    if (!app.build.on) toggleBuild(true);
    resetAsked = false;
    surveyAsked = true;
    surveyNote = null;
    renderBuild();
  };
  const undoSurvey = () => {
    surveyNote = null;
    app.cityActions.undoResurvey();
    renderBuild();
  };
  /** The land of the city shown, metres (the lot of node 0). */
  const landSize = () => {
    const c = city();
    return c && c.nodeCount > 0 ? { width: c.lot[2]!, depth: c.lot[3]! } : null;
  };
  const buildUndo = () => {
    if (!app.build.undo()) say(app.build.busy ? w("buildBusy") : w("nothingUndo"));
  };
  const buildRedo = () => {
    if (!app.build.redo()) say(app.build.busy ? w("buildBusy") : w("nothingRedo"));
  };
  const askReset = () => {
    if (lacks("save")) return unavailable("save");
    if (!app.build.on) app.build.setOn(true);
    resetAsked = true;
    resetAgentToo = false;
    renderBuild();
  };
  buildToggle.onclick = () => toggleBuild();
  if (lacks("save")) buildToggle.style.display = "none";
  // The filter bar stands below the bar of the build mode, which would cover its first chip.
  const buildRoom = () => doc.documentElement.style.setProperty("--build-h", buildBar.hidden ? "0px" : `${buildBar.offsetHeight + 6}px`);
  if (typeof ResizeObserver === "function") new ResizeObserver(buildRoom).observe(buildBar);
  let buildBarKey = "";
  /** The bar of the build mode and the button in the location bar. */
  const renderBuild = () => {
    const on = app.build.on;
    buildToggle.setAttribute("aria-pressed", String(on));
    buildToggle.classList.toggle("on", on);
    doc.body.classList.toggle("building", on);
    // The outline of a building dragged across a district border stands as long as its question does.
    buildDrag?.sync(crossing !== null);
    const hist = app.build.history;
    const survey = surveyButtons(app.status, app.cityActions);
    // The build switch says when a fresh layout would be markedly more compact (the server measured it).
    buildToggle.classList.toggle("suggest", survey.survey?.suggested === true);
    // The note of the last resurvey stands until the next step of the build mode.
    if (surveyNote && (hist.nextUndo() ?? null) !== surveyNote.mark) surveyNote = null;
    const key = `${on}|${resetAsked}|${resetAgentToo}|${surveyAsked}|${JSON.stringify(survey)}|${surveyNote?.text ?? ""}|${crossing?.question ?? ""}|${hist.nextUndo()?.label ?? ""}|${hist.nextRedo()?.label ?? ""}|${app.build.busy}|${app.build.swapping ?? ""}|${app.agent}|${localeVersion()}`;
    if (key === buildBarKey) return;
    buildBarKey = key;
    buildBar.hidden = !on;
    buildBar.textContent = "";
    if (!on) return;
    if (surveyAsked && survey.survey && !survey.survey.disabled) {
      const choices = surveyChoices();
      buildBar.append(
        h(doc, "span", { cls: "question survey" }, ...surveyQuestion(app.status, landSize()).map((text) => h(doc, "span", { text }))),
        button(doc, choices.confirm, () => {
          surveyAsked = false;
          app.cityActions.resurvey();
          renderBuild();
        }, { cls: "primary" }),
        button(doc, choices.keep, () => {
          surveyAsked = false;
          renderBuild();
        }),
      );
      return;
    }
    surveyAsked = false;
    if (crossing) {
      const offer = crossing;
      buildBar.append(
        h(doc, "span", { cls: "question", text: offer.question }),
        button(doc, w("makeDraft"), () => {
          crossing = null;
          app.proposals.create(offer.proposal);
          renderBuild();
        }, { cls: "primary", title: app.agent ? w("crossDraftHint", { agent: app.agent }) : w("crossDraftHintYours") }),
        button(doc, w("no"), () => {
          crossing = null;
          renderBuild();
        }),
      );
      return;
    }
    if (resetAsked) {
      const who = agentName();
      // The tick "also the agent's suggestions" starts off each time the question is asked.
      const also = resetAgentToo;
      buildBar.append(
        h(doc, "span", {
          cls: "question",
          text: also ? w("resetAllQuestion", { agent: who }) : w("resetQuestion", { agent: who }),
        }),
        button(doc, `${also ? "☑" : "☐"} ${w("resetAlso", { agent: who })}`, () => {
          resetAgentToo = !resetAgentToo;
          renderBuild();
        }, { title: w("resetAlsoHint", { agent: who }), attrs: { role: "checkbox", "aria-checked": String(also) } }),
        button(doc, w("resetRules"), () => {
          resetAsked = false;
          resetAgentToo = false;
          app.noteBuild();
          app.build.reset(also ? w("resetRulesWith", { agent: who }) : w("resetRules"), also);
          renderBuild();
        }, { cls: "primary" }),
        button(doc, w("keep"), () => {
          resetAsked = false;
          renderBuild();
        }),
      );
      return;
    }
    const undo = button(doc, w("undo"), buildUndo, { title: hist.canUndo ? w("undoTitle", { what: hist.nextUndo()!.label }) : w("undoNone") });
    undo.disabled = !hist.canUndo || app.build.busy;
    const redo = button(doc, w("redo"), buildRedo, { title: hist.canRedo ? w("redoTitle", { what: hist.nextRedo()!.label }) : w("redoNone") });
    redo.disabled = !hist.canRedo || app.build.busy;
    // Surveying anew: the button, or its undo while the server keeps the plan before.
    let surveyButton: HTMLButtonElement | null = null;
    if (survey.undo) {
      surveyButton = button(doc, survey.undo.label, undoSurvey, { title: survey.undo.title });
      surveyButton.disabled = survey.undo.disabled;
    } else if (survey.survey) {
      surveyButton = button(doc, survey.survey.label, askSurvey, { title: survey.survey.title, ...(survey.survey.suggested ? { cls: "suggested" } : {}) });
      surveyButton.disabled = survey.survey.disabled;
    }
    buildBar.append(
      h(doc, "strong", { text: w("buildMode") }),
      h(doc, "span", {
        cls: survey.running ? "muted busy" : surveyNote && !app.build.swapping ? "survey-note" : "muted",
        text: survey.running ?? (app.build.swapping ? w("swapWith", { name: shortName(app.build.swapping) }) : (surveyNote?.text ?? w("buildHint"))),
        attrs: { "aria-live": "polite" },
      }),
      undo,
      redo,
      button(doc, w("resetRulesAsk"), askReset, { title: w("resetRulesHint") }),
      ...(surveyButton ? [surveyButton] : []),
      button(doc, w("done"), () => toggleBuild(false), { cls: "primary", title: w("doneHint") }),
    );
  };

  /** The type whose chain "Why used" shows every step (a click on the fold); null: long chains fold their middle. */
  let whyExpanded: string | null = null;
  /** The line "Why used:": from the root to the type, every step a link but the type itself. */
  const whyLine = (why: WhyView, d: TypeDetails, showWay = false): HTMLElement => {
    const typeId = d.id;
    const line = h(doc, "div", { cls: "alive why", title: why.title }, h(doc, "span", { cls: "lead", text: `${why.lead} ` }));
    why.items.forEach((item, k) => {
      if (k > 0) line.append(h(doc, "span", { cls: "arrow", text: " → ", ...(item.via ? { title: item.via } : {}) }));
      if (item.kind === "step") {
        // A member step selects the building of its type, as every step does.
        const name = item.self ? h(doc, "span", { cls: "self", text: item.name, title: item.title }) : button(doc, item.name, () => goTo(item.type), { cls: "link", title: item.title });
        line.append(name);
        if (item.note) line.append(h(doc, "span", { cls: "muted", text: ` ${item.note}` }));
      } else if (item.kind === "end") {
        line.append(item.go ? button(doc, item.text, () => goTo(item.go!.id), { cls: "link", title: item.title }) : h(doc, "span", { cls: "muted end", text: item.text, title: item.title }));
      } else {
        line.append(button(doc, item.text, () => {
          whyExpanded = typeId;
          renderCard();
        }, { cls: "link", title: item.title }));
      }
    });
    // The lens Unused shows the way in the city with the lens Relations, as it did for the way along the relations.
    const types = [...new Set([...(d.whyUsed?.steps ?? []).map((s) => s.type), ...(d.whyUsed?.userType ? [d.whyUsed.userType.id] : [])])].filter((id) => app.indexOf(id) !== undefined);
    if (showWay && types.length >= 2) {
      const view = { select: types.reverse(), lens: "relations" as const, focus: { direction: "out" as const, depth: 1, rest: "dim" as const } };
      line.append(doc.createTextNode(" "), button(doc, w("showWay"), () => app.restoreView(view), { title: w("showWayHint") }));
    }
    return line;
  };
  /**
   * The facts of AICB up to 0.5.530.209 on the card of a building, each only where the model
   * carries it: semantics, why used (outside the lens Unused, which says it first), tests, signs, generated code, markup.
   */
  const appendFacts = (d: TypeDetails, why: WhyView | null, withWhy: boolean) => {
    const sem = semanticsParts(d);
    if (sem.length > 0) {
      // Stated values can be long sentences: at most three lines, the whole of it in the title.
      const line = h(doc, "div", { cls: "muted more semantics", title: sem.map((p) => p.text).join("\n") });
      sem.forEach((p, k) => {
        if (k > 0) line.append(doc.createTextNode(" · "));
        line.append(h(doc, "span", { text: p.text, title: `${p.text}\n${p.none ? statedNoneTitle() : w("source", { source: sourceWord(p.source!) })}` }));
      });
      card.append(line);
    }
    if (withWhy && why) {
      const line = whyLine(why, d);
      line.classList.add("more");
      card.append(line);
    }
    const tests = testReachText(d);
    if (tests) card.append(h(doc, "div", { cls: "muted more tests", text: tests.text, title: tests.title }));
    // Measured coverage from the coverage file, apart from the static reach above; the view
    // Coverage of the lens Health says it first already.
    if (!(app.scene.lens === "health" && app.healthView === "coverage")) {
      const v = app.indexOf(d.id);
      const measured = coverageCardLine(app.codeFacts.coverage, d.id, v !== undefined && ((city()?.flags[v] ?? 0) & Flag.Test) !== 0);
      measured?.forEach((text, k) => {
        const line = h(doc, "div", { cls: "muted more coverage", text });
        if (k === 0) bandDot(line, d.id);
        card.append(line);
      });
    }
    // The tests that reach it ("10 of 37 tests"); without the part an offer to load them.
    const listed = testsView(d, (id) => {
      const v = app.indexOf(id);
      return v === undefined ? id.slice(id.lastIndexOf(".") + 1) : app.labelOf(v);
    });
    if (listed && listed.rows.length > 0) {
      const box = h(doc, "details", { cls: "tests-by more" }, h(doc, "summary", { text: listed.summary, title: listed.title }));
      for (const r of listed.rows) {
        const v = app.indexOf(r.testType);
        box.append(v === undefined ? h(doc, "div", { text: `${r.name} · ${r.reason}` }) : button(doc, `${r.name} · ${r.reason}`, () => go(v), { cls: "link", title: w("goTo", { name: r.name }) }));
      }
      if (listed.more > 0) box.append(h(doc, "div", { cls: "muted", text: testsMoreText(listed.more) }));
      card.append(box);
    } else if (listed) card.append(h(doc, "div", { cls: "muted more tests", text: listed.summary, title: listed.title }));
    else if (app.status.exportParts && !app.status.exportParts.testedBy && app.status.way === "provider") {
      const t = testsLoadText();
      const asked = app.codeFacts.partAsked("testedBy");
      card.append(h(doc, "div", { cls: "more tests" }, asked ? h(doc, "span", { cls: "muted busy", text: t.waiting }) : button(doc, t.label, () => app.codeFacts.setPart("testedBy", true), { cls: "link", title: t.title })));
    }
    // The kinds of its methods by name and its entrances from outside.
    const kinds = kindsLine(d);
    if (kinds) card.append(h(doc, "div", { cls: "muted more kinds", text: kinds.text, title: kinds.title }));
    const entrances = entrancesView(d);
    if (entrances) {
      const box = h(doc, "details", { cls: "entrances more" }, h(doc, "summary", { text: entrances.summary, title: entrances.title }));
      for (const r of entrances.rows) box.append(r.floor.file !== null ? button(doc, r.text, () => openMember(d.id, r.floor), { cls: `link entrance a-${r.access}`, title: r.text }) : h(doc, "div", { cls: `entrance a-${r.access}`, text: r.text }));
      if (app.scene.lens === "security") box.open = true;
      card.append(box);
    }
    const signs = signsView(d);
    if (signs) {
      const box = h(doc, "details", { cls: `signs more s-${signs.level}` }, h(doc, "summary", { text: signs.summary, title: signs.title }));
      const floors = memberRows(d);
      for (const r of signs.rows) {
        const floor = r.member ? floors.find((f) => f.id === r.member) : undefined;
        box.append(
          floor && floor.file !== null
            ? button(doc, r.text, () => openMember(d.id, floor), { cls: `link sign s-${r.level}`, title: r.text })
            : h(doc, "div", { cls: `sign s-${r.level}`, text: r.text }),
        );
      }
      card.append(box);
    }
    for (const g of generatedLines(d)) card.append(h(doc, "div", { cls: "muted more generated", text: g.text, ...(g.title ? { title: g.title } : {}) }));
    const markup = markupLine(d);
    if (markup) card.append(h(doc, "div", { cls: "muted more markup", text: markup.text, title: markup.title }));
  };

  /** "What do I know already?": the mark of the selected type. Only the user sets it (`understood.ts`). */
  const markUnderstood = (id: string, action: UnderstoodAction) => {
    // The message that it is done follows the answer of the server, never the click.
    if (!app.changeUnderstood(id, action)) say(understoodWords().offline);
  };
  const understoodSection = (id: string, d: TypeDetails | null): HTMLElement | null => {
    const data = app.understood;
    if (!data) return null;
    const view = understoodCard(data, id, {
      changedFiles: app.status.freshness?.changedFiles ?? 0,
      moved: app.understoodMoved(id),
      fingerprint: d ? d.fingerprint !== undefined : undefined,
    });
    const box = h(doc, "div", { cls: `understood s-${view.state}`, attrs: { role: "group", "aria-label": understoodWords().switchLabel, tabindex: "-1", "data-type": id } });
    if (view.text) box.append(h(doc, "div", { cls: "understood-text", text: view.text }));
    for (const n of view.notes) box.append(h(doc, "div", { cls: "muted understood-note", text: n }));
    const row = h(doc, "div", { cls: "understood-buttons" });
    for (const b of view.buttons) {
      row.append(button(doc, b.label, () => markUnderstood(id, b.action), { title: b.title, cls: b.action === "mark" ? "" : "link", attrs: { "data-understood": b.action } }));
    }
    box.append(row);
    return box;
  };

  /** The building whose list of "changed together" the user opened: it stays open while the card is written anew. */
  let togetherOpen: string | null = null;
  /** Types often committed with this one without a code relation (`together.ts`): a hint from the Git history. */
  const appendTogether = (node: number, id: string) => {
    const { churn, carried } = app.togetherHistory;
    const name = (v: number) => app.labelOf(v);
    const view = togetherCard(city(), churn, carried, node, name);
    if (!view) {
      const host = togetherHostLine(city(), churn, carried, node, name);
      if (host) card.append(h(doc, "div", { cls: "muted more together-host" }, button(doc, host.text, () => go(host.node), { cls: "link", title: w("goTo", { name: name(host.node) }) })));
      return;
    }
    const box = h(doc, "details", { cls: "together more" }, h(doc, "summary", { text: view.summary, title: view.title }));
    const toggle = togetherButton(app.togetherShown);
    box.append(button(doc, toggle.label, () => app.setTogether(!app.togetherShown), { cls: "together-show", title: toggle.title, attrs: { "aria-pressed": String(app.togetherShown) } }));
    for (const r of view.rows) {
      box.append(button(doc, r.text, () => go(r.node), { cls: "link together-row", title: r.title }), h(doc, "div", { cls: "muted together-detail", text: r.detail }));
    }
    if (view.more) box.append(h(doc, "div", { cls: "muted", text: view.more }));
    if (view.period) box.append(h(doc, "div", { cls: "muted together-period", text: view.period, title: view.title }));
    box.open = app.togetherShown || togetherOpen === id;
    box.addEventListener("toggle", () => {
      if (box.isConnected) togetherOpen = box.open ? id : null;
    });
    card.append(box);
  };

  /** "OrdersController.Get" from a member ID ("m:Shop.Web|Shop.Web.OrdersController.Get(int)"). */
  const memberLabelOf = (id: string): string => {
    const key = id.slice(id.lastIndexOf("|") + 1);
    const head = key.includes("(") ? key.slice(0, key.indexOf("(")) : key;
    return readableName(head.split(".").slice(-2).join("."));
  };
  /** A dot in the colour of a building's measured coverage band, before a card line; nothing when not measured. */
  const bandDot = (line: HTMLElement, id: string): void => {
    const color = coverageDot(app.codeFacts.coverage, id);
    if (color === null) return;
    const dot = h(doc, "span", { cls: "trail-dot", attrs: { "aria-hidden": "true" } });
    dot.style.background = color;
    dot.style.borderColor = color;
    line.prepend(dot);
  };
  /** What the lenses of the lens data say first on the card; null for any other lens. */
  const factCard = (i: number): string[] | null => {
    const lens = app.scene.lens;
    if (lens === "domain") return domainCard(app.factInput, i, app.domainPreview);
    if (lens === "security") return securitySightOf(app.scene.metric) === "routes" ? routesCard(app.factInput, i) : securityCard(app.factInput, i);
    if (lens === "health") return healthCard(app.factInput, i, app.healthView, detailsOf(app.idOf(i)));
    // AICB 0.5.530.215: with the chain of a token and the lifecycle by name from the details.
    if (lens === "effects") return effectsCard(app.factInput, i, detailsOf(app.idOf(i)), (id) => app.label(id));
    if (lens === "wiring") return wiringCard(app.factInput, i, app.scene.metric, detailsOf(app.idOf(i)), (id) => app.label(id));
    return null;
  };
  /** The field "Domain" of a district or city in the build plan, with the drafts, the preview and the save. */
  let domainFocus: string | null = null;
  const domainSection = (i: number): HTMLElement | null => {
    const c = city();
    if (!c || lacks("analyse")) return null;
    const field = domainEditor(app.factInput, i, domainDrafts, app.codeFacts.domainPreview?.blocked === true);
    if (!field) return null;
    const words = domainEditWords();
    const id = app.idOf(i);
    const box = h(doc, "div", { cls: "build domain-edit" }, h(doc, "h3", { text: words.title }));
    const listId = "domain-values";
    const input = h(doc, "input", { cls: "domain-field", attrs: { type: "text", maxlength: "60", list: listId, "aria-label": field.label, placeholder: field.placeholder, spellcheck: "false" } }) as HTMLInputElement;
    input.value = field.value;
    input.disabled = field.disabled;
    input.oninput = () => {
      domainDrafts.set(id, input.value);
      domainFocus = id;
      previewDrafts();
    };
    input.onkeydown = (e) => e.stopPropagation();
    const values = h(doc, "datalist", { attrs: { id: listId } });
    for (const v of field.suggestions) values.append(h(doc, "option", { attrs: { value: v } }));
    box.append(h(doc, "label", { cls: "muted", text: field.label }), input, values, h(doc, "div", { cls: "muted", text: field.hint }));
    if (domainDrafts.size > 0) {
      const preview = app.codeFacts.domainPreview;
      box.append(h(doc, "div", { cls: "note", text: draftsLine(domainDrafts.size, preview) }));
      const refused = preview ? refusedText(preview, (node) => { const v = app.indexOf(node); return v === undefined ? node : app.labelOf(v); }) : null;
      if (refused) box.append(h(doc, "div", { cls: "note warn", text: refused }));
      const agentWay = app.status.way === "agent";
      const save = button(doc, app.codeFacts.writing ? words.saving : agentWay ? words.saveAgent : words.save, () => {
        if (app.codeFacts.write(draftPicks(domainDrafts))) renderCard();
      }, { cls: "primary", title: agentWay ? words.saveAgentTitle : words.saveTitle });
      save.disabled = app.codeFacts.writing || field.disabled;
      const actions = h(doc, "div", { cls: "opts" }, save, button(doc, words.discard, () => {
        domainDrafts.clear();
        app.setDomainPreview(false);
        renderCard();
      }));
      if (app.scene.lens !== "domain") actions.append(button(doc, words.showLens, () => setLens("domain")));
      box.append(actions);
    }
    const written = app.codeFacts.domainWritten;
    if (written?.call) box.append(h(doc, "div", { cls: "muted", text: words.agent }), h(doc, "code", { cls: "call", text: written.call }), h(doc, "div", { cls: "muted", text: words.agentAfter }));
    if (domainFocus === id) queueMicrotask(() => {
      if (!input.disabled && doc.activeElement !== input) {
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
      }
    });
    return box;
  };

  /** The field "Layer" of a district or city: in the build plan and in the lens Layers, with drafts, preview and save. */
  let layerFocus: string | null = null;
  const layerSection = (i: number): HTMLElement | null => {
    const c = city();
    if (!c || lacks("analyse")) return null;
    const field = layerEditor(c, i, layerDrafts, layerSuggestions(c));
    if (!field) return null;
    const words = layerEditWords();
    const id = app.idOf(i);
    const box = h(doc, "div", { cls: "build domain-edit layer-edit" }, h(doc, "h3", { text: words.title }));
    const listId = "layer-values";
    const input = h(doc, "input", { cls: "domain-field", attrs: { type: "text", maxlength: "60", list: listId, "aria-label": field.label, placeholder: field.placeholder, spellcheck: "false" } }) as HTMLInputElement;
    input.value = field.value;
    input.disabled = field.disabled;
    input.oninput = () => {
      layerDrafts.set(id, input.value);
      layerFocus = id;
      previewLayerDrafts();
    };
    input.onkeydown = (e) => e.stopPropagation();
    const values = h(doc, "datalist", { attrs: { id: listId } });
    for (const v of field.suggestions) values.append(h(doc, "option", { attrs: { value: v } }));
    box.append(h(doc, "label", { cls: "muted", text: field.label }), input, values, h(doc, "div", { cls: "muted", text: field.hint }));
    if (layerDrafts.size > 0) {
      const preview = app.codeFacts.layerPreview;
      box.append(h(doc, "div", { cls: "note", text: layerDraftsLine(layerDrafts, app.codeFacts.layersPreviewing) }));
      const nameOf = (node: string) => labelOfId(node) ?? node;
      // The head of the preview (warnings first, the file, the counts) stands above the buttons, the rules below: in a
      // short card the save stays in view.
      const lines = preview ? layerPlanLines(preview, nameOf) : [];
      const headEnd = lines.findIndex((line) => line.kind === "head") + 1;
      const planOf = (part: typeof lines) => {
        const plan = h(doc, "div", { cls: "layer-plan" });
        for (const line of part) plan.append(h(doc, line.kind === "rule" ? "code" : "div", { cls: line.kind === "rule" ? "call rule" : line.kind === "warn" ? "note warn" : line.kind === "head" ? "note" : "muted", text: line.text }));
        return plan;
      };
      const above = headEnd > 0 ? lines.slice(0, headEnd) : lines;
      if (above.length > 0) box.append(planOf(above));
      const agentWay = app.status.way === "agent";
      const save = button(doc, app.codeFacts.layersWriting ? words.saving : agentWay ? words.saveAgent : words.save, () => {
        if (app.codeFacts.writeLayers(layerPicks(layerDrafts))) renderCard();
      }, { cls: "primary", title: agentWay ? words.saveAgentTitle : words.saveTitle });
      save.disabled = app.codeFacts.layersWriting || field.disabled || preview?.blocked !== undefined || preview?.needsProjectRules === true;
      const actions = h(doc, "div", { cls: "opts" }, save, button(doc, words.discard, () => {
        layerDrafts.clear();
        app.codeFacts.previewLayers([]);
        renderCard();
      }));
      if (app.scene.lens !== "layers") actions.append(button(doc, words.showLens, () => setLens("layers")));
      box.append(actions);
      if (headEnd > 0 && headEnd < lines.length) box.append(planOf(lines.slice(headEnd)));
    }
    const written = app.codeFacts.layersWritten;
    if (written?.call) box.append(h(doc, "div", { cls: "muted", text: words.agent }), h(doc, "code", { cls: "call", text: written.call }), h(doc, "div", { cls: "muted", text: words.agentAfter }));
    if (layerFocus === id) queueMicrotask(() => {
      if (!input.disabled && doc.activeElement !== input) {
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
      }
    });
    return box;
  };

  /**
   * The card folds to its title and its buttons while the code lies below a low city (`ui/card-fold.ts`): the title is
   * then a button that unfolds it, for the selection shown.
   */
  const cardFold = new CardFold();
  const cardFoldRoom = () => (zonesNow ? { layout: zonesNow.layout, codeBelow: zonesNow.codeBelow, cityHeight: zonesNow.city.height } : null);
  const cardFoldState = (): CardFoldState => cardFold.state(cardFoldRoom(), app.scene.select.join(","));
  const syncCardFold = () => {
    const state = cardFoldState();
    card.classList.toggle("folded", state === "folded");
    const fold = card.querySelector<HTMLButtonElement>(":scope > h2 > .card-fold");
    if (!fold) return;
    fold.setAttribute("aria-expanded", String(state !== "folded"));
    fold.title = state === "folded" ? w("cardUnfold") : w("cardFold");
  };
  /** The title of the card; where it folds, a button around the same words. */
  const cardTitle = (content: Node[]): HTMLElement => {
    if (cardFoldState() === "full") return h(doc, "h2", {}, ...content);
    const fold = button(doc, "", () => {
      cardFold.toggle(cardFoldRoom(), app.scene.select.join(","));
      syncCardFold();
    }, { cls: "card-fold", attrs: { "aria-controls": "card" } });
    fold.append(h(doc, "span", { cls: "words" }, ...content), h(doc, "span", { cls: "chev", attrs: { "aria-hidden": "true" } }));
    return h(doc, "h2", {}, fold);
  };
  const renderCard = () => {
    buildCard();
    syncCardFold();
  };
  const buildCard = () => {
    const c = city();
    const sel = app.scene.select;
    // The city shows the proposal the card shows: both follow the selection, the floor being read and the pick.
    ghosts.sync();
    // A narrow window has one sheet: panel and selection take turns; a medium one too, when both would leave only a
    // strip of the city.
    const sheetTaken = zonesNow ? cardYields(zonesNow, cockpit.pinned) : layout === "narrow" && cockpit.panel !== null;
    const key = `${c?.nodeCount}|${sel.join(",")}|${detailsVersion}|${app.scene.lens}|${c?.stage}|${code.showing?.type ?? ""}|${sheetTaken}|${app.agent}|${notesKeyOf(sel[0])}|${todosKeyOf(sel[0])}|${proposalsKeyOf(sel[0])}|${app.scene.lens === "unused" ? [...app.keptElsewhere.keys()].join(",") : ""}|${app.scene.lens === "changes" ? app.changesVersion : ""}|${metricKey()}|${buildKeyOf(sel[0])}|${floorProposals.key()}|${app.constructionVersion}:${constructionTick}|${whyExpanded ?? ""}|${app.codeFacts.version}|${domainDrafts.size}|${app.codeFacts.writing}|${layerDrafts.size}:${app.codeFacts.layersWriting}:${app.codeFacts.layersPreviewing}|${app.status.exportParts?.testedBy ?? ""}|${app.codeFacts.partAsked("testedBy")}|${app.trailVersion}:${trailTick}|${app.live.version}|${app.churnVersion}:${app.togetherShown}|${app.understoodVersion}:${app.status.freshness?.changedFiles ?? 0}|${cardFoldState() !== "full"}`;
    if (key === cardKey) return;
    cardKey = key;
    // A rebuild while the reason is being typed keeps the caret in the field.
    if (doc.activeElement instanceof HTMLTextAreaElement && card.contains(doc.activeElement)) noteFocus = true;
    if (doc.activeElement instanceof HTMLInputElement && doc.activeElement.classList.contains("todo-text") && card.contains(doc.activeElement)) todoFocus = true;
    if (noteDraft && noteDraft.target !== sel[0]) noteDraft = null;
    if (todoDraft && todoDraft.target !== sel[0]) todoDraft = null;
    if (proposalDraft && proposalDraft.target !== sel[0]) proposalDraft = null;
    if (doc.activeElement instanceof HTMLInputElement && doc.activeElement.closest(".proposalform") && card.contains(doc.activeElement)) proposalFocus = true;
    floorProposals.keepFocus();
    // A mark set by keyboard keeps the focus at the mark, but on no button (a second Enter must not take it back), and
    // only while the card shows the same type: the agent or a tour may have selected another one meanwhile.
    const focused = doc.activeElement instanceof HTMLElement ? doc.activeElement.closest<HTMLElement>("#card .understood")?.dataset.type : undefined;
    if (focused !== undefined && focused === sel[0]) queueMicrotask(() => card.querySelector<HTMLElement>(".understood")?.focus());
    card.textContent = "";
    cardMembers.clear();
    card.hidden = !c || sel.length === 0 || sheetTaken;
    if (card.hidden || !c) return;
    const actions = h(doc, "div", { cls: "actions card-actions" });
    const relationsAction = () => {
      if (app.scene.lens !== "relations") actions.append(button(doc, w("relations"), () => setLens("relations"), { title: w("relationsHint") }));
    };
    if (sel.length > 1) {
      card.append(cardTitle([doc.createTextNode(w("bookmarkSeveral", { count: sel.length }))]));
      // What the lens says about the whole selection: the impact of all together, the cycle they form.
      const nodes = sel.map((id) => app.indexOf(id)).filter((v): v is number => v !== undefined);
      const together =
        nodes.length === 0
          ? null
          : app.scene.lens === "impact"
            ? impactSelectionCard(c, app.impact)
            : app.scene.lens === "architecture"
              ? architectureSelectionCard(c, app.architecture, nodes)
              : app.scene.lens === "path"
                ? pathSelectionCard(c, app.pathAnswer)
                : null;
      together?.forEach((text, k) => card.append(h(doc, "div", { cls: k === 0 ? "reason" : "reason detail", text })));
      const list = h(doc, "ul");
      for (const id of sel) {
        const i = app.indexOf(id);
        list.append(h(doc, "li", {}, i === undefined ? h(doc, "span", { text: id }) : button(doc, app.labelOf(i), () => go(i), { cls: "link", title: whereOf(i) })));
      }
      card.append(list, actions);
      relationsAction();
      actions.append(button(doc, w("list"), toggleList, { title: w("listKey") }));
      if (!lacks("agent")) actions.append(button(doc, askLabel(), (e) => void ask(e.currentTarget as HTMLElement), { title: w("askSelectionHint") }));
      return;
    }
    const i = app.indexOf(sel[0]!);
    if (i === undefined) return;
    const kind = c.kind[i] as NodeKind;
    const d = detailsOf(sel[0]);
    card.append(cardTitle(breakAtDots(doc, d ? d.qualifiedName : app.labelOf(i))));
    card.append(h(doc, "div", { cls: "muted where", text: [d ? [typeKindWord(d.kind), accessWord(d.access), ...d.modifiers.map(modifierWord)].join(" · ") : KIND_NAMES[kind], whereOf(i)].filter((t) => t).join(w("inPlace")) }));
    // The purpose in one sentence, as its author wrote it; nothing when there is none.
    const purpose = summaryOf(d);
    if (purpose) card.append(h(doc, "div", { cls: "summary more", text: purpose, title: purpose }));
    const understood = kind === NodeKind.Building ? understoodSection(sel[0]!, d) : null;
    if (understood) card.append(understood);
    // The build mode comes first: it is what the user came for while it is on.
    const build = app.build.on ? buildSection(i, kind) : null;
    if (build) card.append(build);
    // The lens decides what the card says first: in Unused the verdict (or the fact), then why. Asked once
    // for a building and for a place alike (`card-lens.ts`): a district or city in Complexity says how many of its
    // types are high or above.
    const reasons = cardReasons(app.scene.lens, {
      unused: () => unusedCard(c, i, app.keptElsewhere),
      complexity: () => complexityCard(c, i, shownMetric(c, app.scene.metric)),
      hotspots: () => hotspotsCard(c, app.hotspotHistory, i, shownHotspotMetric(c, app.scene.metric)),
      layers: () => layersCard(c, i, shownLayerMetric(app.scene.metric)),
      impact: () => impactCard(c, app.impact, i),
      architecture: () => architectureCard(c, app.architecture, i),
      path: () => pathCard(c, app.pathAnswer, i, app.pathView),
      facts: () => factCard(i),
    });
    reasons?.forEach((text, k) => card.append(h(doc, "div", { cls: k === 0 ? "reason" : "reason detail", text })));
    // The view Coverage says the building's share first: its band's colour stands beside it.
    if (reasons && reasons.length > 0 && kind === NodeKind.Building && app.scene.lens === "health" && app.healthView === "coverage") {
      const first = card.querySelectorAll<HTMLElement>(":scope > .reason:not(.detail)");
      const line = first[first.length - 1];
      if (line) bandDot(line, sel[0]!);
    }
    // The provider's runtime calls on this building, whatever the lens; the view Compiler says the
    // diagnostics after a save itself (`healthCard`).
    if (kind === NodeKind.Building) {
      const id = sel[0]!;
      const usages = usagesCardLine(app.live.info, id);
      card.append(
        ...liveCardElements(doc, [
          ...(app.scene.lens === "health" && app.healthView === "compiler" ? [] : diagnosticsCardLines(app.live.info, id)),
          ...checkCardLines(app.live.info, id),
          ...reviewCardLines(app.live.info, id),
          ...(usages ? [usages] : []),
        ]),
      );
    }
    // The cycle as the analysis states it, with its closed path.
    if (app.scene.lens === "architecture") analysisCycleCard(c, app.codeFacts.facts, i, (id) => app.indexOf(id))?.forEach((text) => card.append(h(doc, "div", { cls: "reason detail", text })));
    // In Changes what changed since the last analysis; an estimate (a weak match) says so in its own style.
    const changed = app.scene.lens === "changes" ? changesCard(c, i, app.changes, app.changesFilter.visit === true) : null;
    changed?.forEach((line, k) => card.append(h(doc, "div", { cls: `${k === 0 ? "reason" : "reason detail"}${line.estimate ? " estimate" : ""}`, text: line.text, ...(line.estimate ? { title: w("weakEstimate") } : {}) })));
    const oldLot = app.scene.lens === "changes" ? oldLotOf(c, i, app.changes) : null;
    if (oldLot) {
      card.append(
        h(doc, "div", { cls: "reason detail" }, button(doc, w("oldLot"), () => {
          renderer.lookAtGround(oldLot.x, oldLot.z);
          noteCamera();
        }, { cls: "link", title: w("oldLotHint") })),
      );
    }
    // Under construction since the last commit: what changed where, and how long ago. Whatever the lens.
    const site = constructionCardLines(app.construction, sel[0]!, d ? d.files.map((f) => f.path) : null, Date.now());
    site?.forEach((line, k) => card.append(k === 0 ? h(doc, "div", { cls: "construction" }, swatch("scaffold"), doc.createTextNode(line.text)) : h(doc, "div", { cls: "construction detail", text: line.text })));
    // The agent's trail: who read this building, how often and when; whatever the lens.
    const trail = kind === NodeKind.Building ? app.trailCard(sel[0]!) : null;
    if (trail) {
      const dot = h(doc, "span", { cls: "trail-dot", attrs: { "aria-hidden": "true" } });
      dot.style.background = trail.color;
      dot.style.borderColor = trail.color;
      card.append(h(doc, "div", { cls: "trail-card" }, dot, doc.createTextNode(trail.text)));
      for (const line of [trail.members, trail.earlier]) if (line) card.append(h(doc, "div", { cls: "trail-card detail", text: line }));
    }
    // "Why is it alive?": the way from the nearest root; a click shows it with the lens Relations.
    const why = whyUsedView(d, whyExpanded === d?.id);
    // The verdict of the lens Unused says a root itself already; the chain only says how the others are reached.
    const selfRoot = d?.whyUsed?.end === "root" && d.whyUsed.steps.length === 1;
    if (app.scene.lens === "unused" && why && d && !selfRoot) card.append(whyLine(why, d, true));
    const alive = app.scene.lens === "unused" && !why ? aliveInfo(d) : null;
    if (alive) {
      const way = h(doc, "div", { cls: "alive", text: `${alive.lead} ` });
      alive.steps.forEach((s, k) => {
        if (k > 0) way.append(doc.createTextNode(s.inherits ? " ⇢ " : " → "));
        const title = k === 0 ? w("aliveRoot") : s.inherits ? w("aliveInherits") : w("aliveRefers");
        way.append(k === alive.steps.length - 1 ? h(doc, "span", { text: s.name, title }) : button(doc, s.name, () => goTo(s.id), { cls: "link", title }));
      });
      way.append(doc.createTextNode(" "), button(doc, w("showWay"), () => app.restoreView(alive.view), { title: w("showWayHint") }));
      card.append(way);
    }
    if (kind === NodeKind.Building) {
      if (!d) card.append(h(doc, "div", { cls: "note", text: w("loadingDetails") }));
      else {
        const metrics = [w("lines", { count: d.metrics.loc }), w("members", { count: d.metrics.members })];
        if (d.metrics.complexity !== undefined) metrics.push(w("complexityValue", { value: d.metrics.complexity }));
        // With a fleeting panel open in a medium window only title, place and actions stay (`.more` is hidden).
        // Where the figures come from is in the title: the same model for every card, so no line of its own.
        const figures = app.status.revision ? w("figuresFromRevision", { revision: app.status.revision }) : w("figuresFromModel");
        card.append(h(doc, "div", { cls: "facts more", title: figures }, h(doc, "div", { text: metrics.join(" · ") }), h(doc, "div", usedByText(d.counts))));
        // Source of the figures: derived values are marked as such.
        if (d.role) card.append(h(doc, "div", { cls: "muted more", text: w("role", { value: d.role.value }), title: w("source", { source: sourceWord(d.role.source) }) }, h(doc, "span", { cls: "note", text: ` (${sourceWord(d.role.source)})` })));
        const byName = d.layer ? layerSaidByName(d.layerFrom) : null;
        if (d.layer) {
          const source = byName?.source ?? sourceWord(d.layer.source);
          card.append(h(doc, "div", { cls: "muted more", text: w("layer", { value: d.layer.value }), title: w("source", { source }) }, h(doc, "span", { cls: "note", text: ` (${source})` })));
        }
        const fromRule = byName?.line ?? layerFromLine(d.layerFrom);
        if (fromRule) card.append(h(doc, "div", { cls: "muted more layer-from", text: fromRule }));
        appendFacts(d, why, app.scene.lens !== "unused");
        appendTogether(i, d.id);
        // Zoning: who chose the form and the place; a suggestion of the agent is drawn as its word.
        if (d.zoning) {
          const box = h(doc, "div", { cls: "notes more zoning" });
          for (const z of zoningCardLines(d.zoning, formWord(formOf(c, i)), app.agent)) {
            box.append(h(doc, "div", { cls: z.agent ? "noteline order" : "noteline", text: z.text, title: z.agent ? w("agentSuggestion") : w("yourChoice") }));
          }
          card.append(box);
        }
        // A partial type in many files: the main file, the others folded by their names.
        const files = cardFiles(d.files, d.qualifiedName);
        for (const f of files.shown) card.append(h(doc, "div", { cls: "muted path more", text: f.text }));
        if (files.folded.length > 0) {
          const list = h(doc, "details", { cls: "files more" }, h(doc, "summary", { text: w("moreFiles", { count: files.folded.length }) }));
          for (const f of files.folded) list.append(h(doc, "div", { cls: "muted path", text: f.text, title: f.title }));
          card.append(list);
        }
        const notes = noteList(d);
        if (notes) card.append(notes);
      }
      const todos = todoList(sel[0]!);
      if (todos) card.append(todos);
      const proposals = proposalSection(sel[0]!);
      if (proposals) card.append(proposals);
      card.append(actions);
      actions.append(button(doc, w("code"), () => openBuilding(i), { title: w("codeHint") }));
      // "Explain" and "Callers": of the floor being read where the code of this type is open.
      const reading = code.showing?.type === sel[0] ? readingMember : null;
      const readingName = reading ? memberRows(d).find((f) => f.id === reading)?.name : undefined;
      for (const t of liveTools(app.live, readingName ? reading! : sel[0]!, readingName ? `${app.labelOf(i)}.${readingName}` : app.labelOf(i))) actions.append(button(doc, t.label, t.run, { title: t.title }));
      relationsAction();
      if (!lacks("agent")) actions.append(button(doc, askLabel(), (e) => void ask(e.currentTarget as HTMLElement), { title: w("askTypeHint") }));
      // A code note needs a file to stand in (none in generated code).
      const keeps = !lacks("save");
      if (keeps && d && d.files.length > 0 && !d.files[0]!.path.endsWith(".g.cs")) {
        const unused = app.scene.lens === "unused";
        actions.append(button(doc, unused ? w("keepAction") : w("noteAction"), () => (noteDraft?.target === d.id ? closeNote() : openNote(d.id, "keep")), {
          title: unused ? w("keepActionHint") : w("noteActionHint"),
          attrs: { "aria-expanded": String(noteDraft?.target === d.id) },
        }));
      }
      const target = sel[0]!;
      const drafting = todoDraft?.target === target && todoDraft.id === undefined;
      if (keeps) actions.append(button(doc, w("todoAction"), () => (drafting ? closeTodo() : openTodo(target)), {
        title: w("todoActionHint"),
        attrs: { "aria-expanded": String(drafting) },
      }));
      // Proposals: a planned change as data; the server previews it, the user orders it.
      const simple = app.labelOf(i);
      for (const [op, word, title] of [
        ["remove", w("pRemove"), w("pRemoveHint")],
        ["rename", w("pRename"), w("pRenameHint")],
        ["move", w("pMove"), w("pMoveHint")],
      ] as const) {
        if (!keeps) break;
        const drafting = proposalDraft?.target === target && proposalDraft.op === op;
        actions.append(button(doc, word, () => (drafting ? closeProposal() : openProposal(target, op, simple)), { title, attrs: { "aria-expanded": String(drafting) } }));
      }
      if (d && noteDraft?.target === d.id) card.append(noteForm(d));
      if (todoDraft?.target === target) card.append(todoForm(target));
      if (proposalDraft?.target === target) card.append(proposalForm(i, simple));
      const floor = keeps ? floorProposals.section() : null;
      if (floor) card.append(floor);
      // With the code of this type open the list is left out: the code panel lists the same members right next to
      // the card, and the card would cover the opened building, whose floors are the members a third time.
      if (d && d.members.length > 0 && code.showing?.type !== d.id) {
        // The floors of the building: members in source order; a click opens the code there.
        const rows = memberRows(d);
        const typeId = d.id;
        const simple = app.labelOf(i);
        // Lens Unused: the members the analysis of use marks.
        const marks = app.scene.lens === "unused" ? floorVerdicts(c, i, rows, app.keptElsewhere) : null;
        card.append(h(doc, "h3", { cls: "more", text: w("membersTitle", { count: rows.length }) }));
        const list = h(doc, "div", { cls: "members more", attrs: { role: "list" } });
        let file: number | null | undefined;
        for (const m of rows) {
          if (d.files.length > 1 && m.file !== file) {
            file = m.file;
            const path = m.file === null ? w("placeUnknown") : (d.files[m.file]?.path.split(/[\\/]/).pop() ?? w("fileN", { n: m.file + 1 }));
            list.append(h(doc, "div", { cls: "file muted", text: path }));
          }
          const mark = marks?.get(m.id);
          const extra = [complexityText(m, false), memberTestText(m.facts?.testReach)].filter((t): t is string => t !== null);
          const b = button(doc, memberLabel(m.name, m.kind, simple), () => openMember(typeId, m), {
            cls: `member${m.id === readingMember ? " current" : ""}${mark ? ` v-${mark}` : ""}${m.facts?.summary ? " has-summary" : ""}${m.facts?.signs?.obsolete ? " obsolete" : ""}`,
            title: `${memberHeadline(m)}\n${[w("lines", { count: m.loc }), ...(m.file === null ? [] : [w("lineN", { n: m.start })]), ...(m.facts ? extra : []), ...(mark ? [FLOOR_VERDICT_WORDS[mark]] : [])].join(" · ")}`,
            attrs: { role: "listitem", [ROW_KEY]: m.id },
          });
          b.prepend(h(doc, "span", { cls: "kind", text: MEMBER_KIND_SHORT[m.kind] }));
          b.append(h(doc, "span", { cls: "loc", text: String(m.loc) }));
          if (m.facts?.summary) b.append(h(doc, "span", { cls: "summary", text: m.facts.summary }));
          if (m.file === null) b.disabled = true;
          cardMembers.set(m.id, b);
          list.append(b);
        }
        card.append(list);
      }
      return;
    }
    // City, district, region: figures from the city package.
    const s = summarize(c, i);
    // The package audit of a city, whatever the lens but Security (which says it first): never "no findings" unaudited.
    if (app.scene.lens !== "security") cityAuditLines(app.factInput, i).forEach((text) => card.append(h(doc, "div", { cls: "muted more audit", text })));
    // The domain of a district or city in the build plan.
    if (app.build.on && c.stage === "full") {
      const editor = domainSection(i);
      if (editor) card.append(editor);
    }
    // The layer of a district or city: in the build plan and in the lens Layers.
    if ((app.build.on || app.scene.lens === "layers") && c.stage === "full") {
      const editor = layerSection(i);
      if (editor) card.append(editor);
    }
    card.append(h(doc, "div", { cls: "facts", text: summaryLine(s) }));
    // The ring of a district: who chose it, like the line about the kind of a building.
    if (kind === NodeKind.District && c.stage === "full" && !lacks("save")) {
      const id = sel[0]!;
      if (!app.build.info(id)) app.build.request(id);
      const ring = ringCardLine(app.build.info(id), app.agent);
      if (ring) card.append(h(doc, "div", { cls: "notes more zoning" }, h(doc, "div", { cls: ring.agent ? "noteline order" : "noteline", text: ring.text, title: ring.agent ? w("agentSuggestion") : w("yourChoice") })));
    }
    districtCardLine(app.construction, sel[0]!)?.forEach((line, k) => card.append(k === 0 ? h(doc, "div", { cls: "construction" }, swatch("scaffold"), doc.createTextNode(line.text)) : h(doc, "div", { cls: "construction detail", text: line.text })));
    if (s.notAnalysed > 0) card.append(h(doc, "div", { cls: "note", text: w("notAnalysed", { count: s.notAnalysed }) }));
    card.append(actions);
    relationsAction();
    actions.append(button(doc, w("list"), toggleList, { title: w("listContains") }));
    if (!lacks("agent")) actions.append(button(doc, askLabel(), (e) => void ask(e.currentTarget as HTMLElement), { title: w("askPlaceHint") }));
    if (s.tallest.length > 0) {
      card.append(h(doc, "h3", { cls: "more", text: w("tallest") }));
      const list = h(doc, "ul", { cls: "more" });
      for (const b of s.tallest) list.append(h(doc, "li", {}, button(doc, app.labelOf(b), () => go(b), { cls: "link", title: whereOf(b) })));
      card.append(list);
    }
  };

  // --- list (L): the panel List -------------------------------------------------------------------------------

  const listBody = h(doc, "div", { cls: "list" });
  // One Tab stop for the rows, the arrows move in them.
  new RovingList(listBody, { rows: ".list-table tbody tr" });
  let listKey = "";
  /** What the list shows, kept as long as the view did not change: the bar counts its rows on every refresh. */
  let listCache: { key: string; model: ListModel | null } | null = null;
  const listViewKey = () => `${app.scene.select.join(",")}|${app.scene.lens}|${app.scene.lens === "unused" ? JSON.stringify(app.unusedFilter) + [...app.keptElsewhere.keys()].join(",") : ""}|${app.scene.lens === "changes" ? `${app.changesVersion}${JSON.stringify(app.changesFilter)}` : ""}|${app.arcs.length}|${JSON.stringify(app.scene.focus)}|${city()?.nodeCount}|${city()?.stage}|${app.memberFocusRelations?.id ?? ""}|${metricKey()}|${JSON.stringify(complexityList)}|${JSON.stringify(layersList)}|${JSON.stringify(hotspotsList)}`;
  const listModel = (): ListModel | null => {
    const key = listViewKey();
    if (listCache?.key === key) return listCache.model;
    const c = city();
    let model: ListModel | null = null;
    if (c) {
      // The arcs start at a floor: the list names the members behind them.
      const member = app.memberFocusRelations;
      const i = single();
      if (member) model = memberRelationRows(member, app.relationsInfo.member ?? w("theMember"), (id) => app.indexOf(id));
      else if (app.scene.lens === "unused" && unusedOf(c)) model = unusedRows(c, app.unusedFilter, app.keptElsewhere);
      else if (app.scene.lens === "changes" && app.changes) model = changesRows(c, app.changes, app.changesFilter);
      else if (app.scene.lens === "complexity" && c.stage === "full") model = complexityRows(c, shownMetric(c, app.scene.metric), complexityList);
      else if (app.scene.lens === "hotspots" && c.stage === "full") model = hotspotsRows(c, app.hotspotHistory, shownHotspotMetric(c, app.scene.metric), hotspotsList);
      else if (app.scene.lens === "layers" && c.stage === "full") model = layersRows(c, shownLayerMetric(app.scene.metric), layersList);
      else if (app.scene.lens === "impact" && c.stage === "full") model = impactList(c, app.impact, app.impactFilter);
      else if (app.scene.lens === "architecture" && c.stage === "full") {
        model = architectureList(c, app.architecture, app.architectureFilter);
        // The cycles as the analysis states them, a section of their own.
        const extra = analysisCyclesSection(c, app.codeFacts.facts, (id) => app.indexOf(id));
        if (model && extra) model = { ...model, sections: [...(model.sections ?? []), extra] };
      } else if (app.scene.lens === "domain" && c.stage === "full") model = domainList(app.factInput, domainTab, app.domainPreview);
      else if (app.scene.lens === "security" && c.stage === "full") model = securitySightOf(app.scene.metric) === "routes" ? routesList(app.factInput) : securityList(app.factInput, (id) => memberLabelOf(id));
      else if (app.scene.lens === "effects" && c.stage === "full") model = effectsList(app.factInput, app.scene.metric);
      else if (app.scene.lens === "wiring" && c.stage === "full") model = wiringList(app.factInput, (id) => app.label(id));
      else if (app.scene.lens === "health" && c.stage === "full") model = healthList(app.factInput, app.healthView);
      else if (app.scene.lens === "path" && c.stage === "full") model = pathList(c, app.pathAnswer, app.pathView);
      else if (app.scene.lens === "relations" && app.scene.select.length > 0 && app.relationsInfo.mode === "focus") {
        model = relationRows(app.arcs, app.scene.select, (id) => app.indexOf(id), (id) => app.label(id));
      } else model = contentRows(c, i !== null && c.kind[i] !== NodeKind.Building ? i : i !== null ? c.parent[i]! : 0);
    }
    listCache = { key, model };
    return model;
  };
  /**
   * Rows of the list for the badge on the rail. The lenses that list every type of a large city count them while
   * the list is closed (building and sorting 100,000 rows on every change of the metric would cost a frame).
   */
  let countCache: { key: string; count: number | null } | null = null;
  const listRowCount = (): number | null => {
    const c = city();
    const lens = app.scene.lens;
    if (lens === "impact" && c && !app.memberFocusRelations) return c.stage === "full" ? impactRowCount(app.impact, app.impactFilter) : null;
    if (lens === "path" && c && !app.memberFocusRelations) return c.stage === "full" ? pathRowCount(c, app.pathAnswer, app.pathView) : null;
    if (!c || panelOpen("list") || app.memberFocusRelations || (lens !== "complexity" && lens !== "layers" && lens !== "hotspots")) {
      const model = listModel();
      // A list that shows only its first entries counts all of them.
      return model ? (model.total ?? model.rows.length) : null;
    }
    const key = listViewKey();
    if (countCache?.key === key) return countCache.count;
    const count = lens === "complexity" ? complexityRowCount(c, shownMetric(c, app.scene.metric), complexityList) : lens === "hotspots" ? hotspotsRowCount(c, app.hotspotHistory, shownHotspotMetric(c, app.scene.metric), hotspotsList) : layersRowCount(c, shownLayerMetric(app.scene.metric), layersList);
    countCache = { key, count };
    return count;
  };
  function toggleList() {
    listSort = null;
    listKey = "";
    togglePanel("list");
  }
  /** `O`: the panel Structure; opened by key, the focus goes into the tree, on the selected entry. */
  function toggleStructure() {
    togglePanel("structure");
    if (cockpit.panel === "structure") structurePanel.focusTree();
  }
  /** The list as tab-separated text, for a table program or the chat. */
  const copyList = () => {
    const model = listModel();
    if (!model) return;
    const rows = listSort ? sortRows(model.rows, listSort.key, listSort.direction) : model.rows;
    const clean = (v: unknown) => String(v ?? "").replace(/[\t\r\n]+/g, " ");
    const text = [model.columns.map((c) => c.label), ...rows.map((r) => model.columns.map((c) => clean(r.shown?.[c.key] ?? r.cells[c.key])))].map((r) => r.join("\t")).join("\n");
    navigator.clipboard.writeText(text).then(
      () => say(w("rowsCopied", { count: rows.length })),
      () => say(w("copyFailed")),
    );
  };
  const renderList = () => {
    if (!panelOpen("list")) return;
    const model = listModel();
    const key = `${listViewKey()}|${listSort?.key}${listSort?.direction}`;
    if (key === listKey) return;
    listKey = key;
    listBody.textContent = "";
    if (!model) {
      listBody.append(h(doc, "p", { cls: "muted", text: w("nothingToList") }));
      return;
    }
    const rows = listSort ? sortRows(model.rows, listSort.key, listSort.direction) : model.rows;
    listBody.append(h(doc, "div", { cls: "list-head" }, h(doc, "span", { text: model.title, title: model.title }), button(doc, w("copy"), copyList, { title: w("copyListHint") })));
    // Tabs and switches of a lens list (Complexity: types or districts, high or above, without tests).
    const toggle = (id: string) => {
      if (app.scene.lens === "complexity") complexityList = toggleComplexityList(complexityList, id);
      else if (app.scene.lens === "layers") layersList = toggleLayersList(layersList, id);
      else if (app.scene.lens === "hotspots") hotspotsList = toggleHotspotsList(hotspotsList, id);
      else if (app.scene.lens === "impact") return app.setImpactFilter(toggleImpactList(app.impactFilter, id));
      else if (app.scene.lens === "health" && (id === "health:compiler" || id === "health:refactor" || id === "health:coverage" || id === "health:findings")) return app.setHealthView(id.slice("health:".length) as HealthView);
      else if (app.scene.lens === "domain" && (id === "domains" || id === "districts")) domainTab = id;
      // Another tab has other columns: its own default order.
      if (id === "types" || id === "districts" || id === "hotspots" || id === "changed" || id === "cities") listSort = null;
      renderList();
      renderRail();
    };
    if (model.tabs && model.tabs.length > 0) {
      const tabs = h(doc, "div", { cls: "opts list-tabs", attrs: { role: "radiogroup", "aria-label": w("listShows") } });
      for (const t of model.tabs) tabs.append(button(doc, t.label, () => toggle(t.id), { ...(t.title ? { title: t.title } : {}), attrs: { role: "radio", "aria-checked": String(t.on) } }));
      listBody.append(tabs);
    }
    if (model.chips && model.chips.length > 0) {
      const chips = h(doc, "div", { cls: "opts list-chips" });
      for (const t of model.chips) chips.append(button(doc, t.label, () => toggle(t.id), { ...(t.title ? { title: t.title } : {}), attrs: { role: "checkbox", "aria-checked": String(t.on) } }));
      listBody.append(chips);
    }
    if (model.empty && rows.length === 0) listBody.append(h(doc, "p", { cls: "muted", text: model.empty }));
    // The views of Health whose data come on request say "turn them on below": the switch stands right here too.
    if (app.scene.lens === "health" && rows.length === 0 && (app.healthView === "findings" || app.healthView === "compiler")) {
      const part = app.healthView === "findings" ? "insights" : "diagnostics";
      const sw = exportPartsSection(app.status, app.codeFacts)?.switches.find((x) => x.part === part);
      if (sw && !sw.on) listBody.append(h(doc, "div", { cls: "opts parts" }, partSwitch(sw, () => {
        listKey = "";
        renderList();
      })));
    }
    if (model.columns.length === 0) return;
    const cellText = (row: { cells: Record<string, string | number>; shown?: Record<string, string> }, key: string) => {
      const shown = row.shown?.[key];
      if (shown !== undefined) return shown;
      const v = row.cells[key];
      return typeof v === "number" ? formatNumber(v) : (v ?? "");
    };
    const table = h(doc, "table", { cls: "list-table" });
    const head = h(doc, "tr");
    for (const col of model.columns) {
      const sorted = listSort?.key === col.key ? listSort.direction : null;
      const th = h(doc, "th", { attrs: { "aria-sort": sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : "none" } });
      th.append(
        button(doc, col.label + (sorted === "asc" ? " ▲" : sorted === "desc" ? " ▼" : ""), () => {
          listSort = { key: col.key, direction: sorted === "asc" ? "desc" : sorted === "desc" ? "asc" : col.numeric ? "desc" : "asc" };
          renderList();
        }, { cls: col.numeric ? "num" : "" }),
      );
      head.append(th);
    }
    const body = h(doc, "tbody");
    for (const row of rows.slice(0, LIST_ROWS_MAX)) {
      const tr = h(doc, "tr", { attrs: { tabindex: "-1", [ROW_KEY]: listRowKey(row, model.columns) } });
      for (const col of model.columns) {
        // A long name is cut with "…" so the numbers stay in view (narrow panel): the whole name under the pointer.
        const text = cellText(row, col.key);
        tr.append(h(doc, "td", { cls: col.numeric ? "num" : "", text, attrs: { "data-label": col.label }, ...(!col.numeric && text.length > 18 ? { title: text } : {}) }));
      }
      const ground = (row as GroundRow).ground;
      if (row.index === null && ground) {
        // A type that went (lens Changes): no building to select, the brownfield it left to look at.
        const act = () => {
          renderer.lookAtGround(ground.x, ground.z);
          noteCamera();
          say(ground.text);
        };
        tr.onclick = act;
      }
      if (row.members && row.members.length > 1) {
        // A cycle (lens Architecture): its members are selected and framed; a large one is framed only.
        const members = row.members;
        const act = () => selectMembers(members);
        tr.onclick = act;
      } else if (row.index !== null) {
        const index = row.index;
        // A row that stands for a member also opens its code: the building shows its floors, the member is read. A
        // station of the lens Path is only flown to: selecting it would ask another question.
        const act = () => {
          if (row.look) return app.lookAt(index);
          go(index);
          if (row.open !== undefined) openBuilding(index, row.open);
        };
        tr.onclick = act;
      }
      body.append(tr);
    }
    if (rows.length > LIST_ROWS_MAX) body.append(h(doc, "tr", {}, h(doc, "td", { cls: "muted", text: w("moreRows", { count: rows.length - LIST_ROWS_MAX }), attrs: { colspan: String(model.columns.length) } })));
    table.append(h(doc, "thead", {}, head), body);
    const scroll = h(doc, "div", { cls: "list-scroll" }, table);
    if (model.footer) scroll.append(h(doc, "p", { cls: "list-foot muted", text: model.footer }));
    // Further tables of the lens (Layers: the cities with more than one layer); a click selects as above.
    for (const [n, section] of (model.sections ?? []).entries()) {
      const t = h(doc, "table", { cls: "list-table" });
      const hr = h(doc, "tr");
      for (const col of section.columns) hr.append(h(doc, "th", {}, h(doc, "span", { cls: col.numeric ? "num" : "", text: col.label })));
      const b = h(doc, "tbody");
      for (const row of section.rows.slice(0, LIST_ROWS_MAX)) {
        const tr = h(doc, "tr", { attrs: { tabindex: "-1", [ROW_KEY]: `${n}:${listRowKey(row, section.columns)}` } });
        for (const col of section.columns) tr.append(h(doc, "td", { cls: col.numeric ? "num" : "", text: cellText(row, col.key), attrs: { "data-label": col.label } }));
        if (row.index !== null) {
          const index = row.index;
          const act = () => (row.look ? app.lookAt(index) : go(index));
          tr.onclick = act;
        }
        b.append(tr);
      }
      t.append(h(doc, "thead", {}, hr), b);
      scroll.append(h(doc, "h4", { cls: "list-section", text: section.title }), t);
    }
    listBody.append(scroll);
    fitListTables();
  };
  /**
   * A table wider than the panel (320 px: lifetime, building or place outside, only a scroll bar) is laid out in two
   * lines per row instead: the first column as the name, the rest with their column names under it. Measured, so tables
   * of numbers stay tables; again when the panel changes its width.
   */
  const fitListTables = () => {
    for (const table of listBody.querySelectorAll<HTMLTableElement>(".list-table")) {
      table.classList.remove("stacked");
      const room = table.parentElement?.clientWidth ?? 0;
      if (room > 0 && table.scrollWidth > room + 1) table.classList.add("stacked");
    }
  };
  let listWidth = 0;
  const listObserver = doc.defaultView && "ResizeObserver" in doc.defaultView ? new doc.defaultView.ResizeObserver(() => {
    // Only a new width matters: stacking changes the height, which must not measure again.
    if (listBody.clientWidth === listWidth) return;
    listWidth = listBody.clientWidth;
    fitListTables();
  }) : null;
  listObserver?.observe(listBody);

  // --- legend -----------------------------------------------------------------------------------------------

  const legend = $("legend-items");
  const legendBar = $("legend");
  const factsLine = $("facts");
  // The planning by the agent: the offer or the progress, one line before the facts.
  const planningText = h(doc, "span", { cls: "facts", attrs: { id: "planning" } });
  planningText.hidden = true;
  factsLine.before(planningText);
  // The changes since the last analysis: one button in the legend, the list behind it.
  let changesShown: string[] = [];
  const changesButton = button(doc, "", () => openTextPopup(doc, changesButton, changesShown, w("changesSince")), { attrs: { id: "changes" } });
  changesButton.hidden = true;
  planningText.before(changesButton);
  let lastChanges: ModelChangesInfo | undefined;
  let lastPlanning: PlanningState | undefined;
  /**
   * Buildings under construction: one entry whatever the lens, since the scaffolds are always there; with an
   * opened building whose lines changed, the floors that carry a scaffold.
   */
  const constructionItems = () => {
    if (city()?.stage !== "full" || !renderer.setConstruction) return [];
    const item = constructionLegend(app.construction);
    if (!item) return [];
    const floors = app.mapView ? null : app.floors;
    const open = floors ? app.construction?.types.find((t) => t.id === floors.type) : undefined;
    return open && open.change !== "deleted" ? [item, { swatch: "scaffold" as const, text: w("scaffoldFloor") }] : [item];
  };
  /** The agent's trail: each agent in its colour, the light of what is likely next. */
  const trailItems = () => {
    const shown = app.trailShown;
    return shown.prints > 0 || shown.glows ? trailLegend(app.trailAgentRows, shown) : [];
  };
  /** The renderer draws the landscape and the land abroad: only then the legend and the key name them. */
  const landShown = () => renderer.stats().landscape !== undefined;
  /** More arcs than the map draws in full: the legend says how many more there are, before everything else. */
  const fineArcItems = () => fineArcsLegend(renderer.stats().arcs, night());
  /** The legend of the lens on screen; an opened building puts the meaning of its floors first. */
  const lensLegend = (kinds?: ReadonlySet<string>) => {
    const floors = app.mapView ? null : app.floors;
    const lens = app.scene.lens;
    if (lens === "unused") return unusedLegend(city(), app.unusedFilter, app.keptElsewhere, floors);
    if (lens === "changes") return [...(floors ? floorLegend(floors) : []), ...(noChanges() ? [{ swatch: "none" as const, text: bridge.limits!.note("analyse") }] : changesLegend(app.changes, app.changesPending, app.changesFilter, app.visitBasis))];
    if (lens === "complexity") return [...(floors ? floorLegend(floors) : []), ...complexityLegendLine(city(), shownMetric(city(), app.scene.metric), night())];
    if (lens === "hotspots") return [...(floors ? floorLegend(floors) : []), ...hotspotsLegendLine(city(), app.hotspotHistory, shownHotspotMetric(city(), app.scene.metric), night())];
    if (lens === "layers") return [...(floors ? floorLegend(floors) : []), ...layersLegendLine(city(), shownLayerMetric(app.scene.metric), night(), app.layerStyle)];
    if (lens === "impact") return [...(floors ? floorLegend(floors) : []), ...impactLegendLine(city(), app.impact, night())];
    if (lens === "architecture") return [...(floors ? floorLegend(floors) : []), ...architectureLegendLine(city(), app.architecture, app.layerStyle), ...(city()?.stage === "full" ? analysisCyclesLegend(app.codeFacts.facts) : [])];
    if (lens === "domain") return [...(floors ? floorLegend(floors) : []), ...domainLegend(app.factInput, night(), app.domainPreview)];
    if (lens === "security") return [...(floors ? floorLegend(floors) : []), ...(securitySightOf(app.scene.metric) === "routes" ? routesLegend(app.factInput) : securityLegend(app.factInput))];
    if (lens === "effects") return [...(floors ? floorLegend(floors) : []), ...effectsLegend(app.factInput, app.scene.metric)];
    if (lens === "wiring") return [...(floors ? floorLegend(floors) : []), ...wiringLegend(app.factInput, app.scene.metric)];
    if (lens === "health") return [...(floors ? floorLegend(floors) : []), ...healthLegend(app.factInput, app.healthView)];
    if (lens === "path") return [...(floors ? floorLegend(floors) : []), ...pathLegendLine(city(), app.pathAnswer, app.pathView)];
    return legendItems(lens, app.relationsInfo.mode, city(), kinds, floors, night(), landShown(), renderer.mode.mode === "2d");
  };
  /** The whole legend of a lens that counts, as a table: sample, word, range, count with a bar of its share. */
  const renderLensKey = (into: HTMLElement, key: LensKey) => {
    into.append(h(doc, "h4", { text: key.title }));
    renderKeyRows(into, key.rows);
    // A grid of counts by two tiers (lens Hotspots): every cell in the colour of the tier it gives, with its count.
    if (key.matrix) {
      const m = key.matrix;
      const grid = h(doc, "table", { cls: "lens-matrix", attrs: { "aria-label": w("matrixLabel", { title: m.title, rows: m.rowAxis, cols: m.colAxis }) } });
      grid.append(h(doc, "caption", { cls: "muted", text: w("matrixCaption", { rows: m.rowAxis, cols: m.colAxis }), title: m.title }));
      m.cells.forEach((line, r) => {
        const tr = h(doc, "tr", {}, h(doc, "th", { cls: "axis", text: m.rows[r]!, title: `${m.rowAxis} ${m.rowWords[r]}`, attrs: { scope: "row" } }));
        line.forEach((cell, c) => {
          const td = h(doc, "td", { cls: `${cell.count === 0 ? "empty" : ""}${cell.hot ? " hot" : ""}`.trim(), text: cell.count === 0 ? "·" : formatNumber(cell.count), title: cell.title });
          td.style.background = cell.color;
          td.style.color = cell.ink;
          td.setAttribute("aria-label", w("matrixCell", { row: m.rowWords[r]!, col: m.colWords[c]!, count: cell.count }));
          tr.append(td);
        });
        grid.append(tr);
      });
      const foot = h(doc, "tr", {}, h(doc, "th", {}));
      m.cols.forEach((label, c) => foot.append(h(doc, "th", { cls: "axis", text: label, title: `${m.colAxis}: ${m.colWords[c]}`, attrs: { scope: "col" } })));
      grid.append(foot);
      into.append(grid);
    }
    for (const s of key.sections ?? []) {
      into.append(h(doc, "h4", { cls: "sub", text: s.title }));
      renderKeyRows(into, s.rows);
    }
    for (const note of key.notes) into.append(h(doc, "p", { cls: "muted", text: note }));
  };
  /** The rows of a key as a table: sample, word with its range, count with a bar of its share; explaining rows below. */
  const renderKeyRows = (into: HTMLElement, keyRows: LensKey["rows"]) => {
    if (keyRows.length > 0) {
      const table = h(doc, "table", { cls: "lens-key" });
      for (const r of keyRows.filter((x) => !x.explain)) {
        const word = h(doc, "td", { cls: "word" });
        if (r.swatch !== "none") word.append(swatch(r.swatch, r.color));
        word.append(doc.createTextNode(r.label));
        // The range or manner under the word, not in a column of its own: in a narrow panel the word keeps its width.
        if (r.detail) word.append(h(doc, "span", { cls: "detail muted", text: r.detail }));
        const amount = h(doc, "td", { cls: "count", text: r.count === undefined ? "" : formatNumber(r.count) });
        const bar = h(doc, "td", { cls: "bar" });
        if (r.share !== undefined) {
          const track = h(doc, "span", { cls: "track", attrs: { "aria-hidden": "true" } });
          const width = Math.max(r.share > 0 ? 2 : 0, Math.round(r.share * 100));
          if (r.parts && r.parts.length > 0) {
            // How the count splits up (Layers: certain, by the provider, from names), each part in its own pattern.
            for (const p of r.parts) {
              const part = h(doc, "span", { cls: `part ${p.swatch}`, title: p.title });
              part.style.width = `${Math.max(1, p.share * width)}%`;
              if (p.color) {
                part.style.background = p.color;
                part.style.color = p.color;
              }
              track.append(part);
            }
          } else {
            const part = h(doc, "span", { cls: "part box" });
            part.style.width = `${width}%`;
            const fill = r.barColor ?? r.color;
            if (fill) part.style.background = fill;
            track.append(part);
          }
          bar.append(track);
        }
        const tr = h(doc, "tr", { ...(r.title ? { title: r.title } : {}), ...(r.explain ? { cls: "explain" } : {}) }, word, amount, bar);
        if (r.count !== undefined) tr.setAttribute("aria-label", `${r.label}${r.detail ? `, ${r.detail}` : ""}: ${countText(r.count, r.share)}`);
        table.append(tr);
      }
      into.append(table);
    }
    // What the samples mean (Layers: solid, hatched, dotted): lines under the table, as in the legend.
    for (const r of keyRows.filter((x) => x.explain)) {
      const line = h(doc, "div", { cls: "legend-line" });
      if (r.swatch !== "none") line.append(swatch(r.swatch, r.color));
      line.append(doc.createTextNode(r.detail ? `${r.label}: ${r.detail}` : r.label));
      into.append(line);
    }
  };
  let legendKey = "";
  /** The items of the legend line on screen: the panel Structure names the colours of its dots with them. */
  let legendNow: readonly LegendItem[] = [];
  // "…" next to the legend line: the whole legend in the panel Lenses. Outside the line, so a long line (floors and
  // tiers of an opened building) cannot push it onto the second row that is cut off.
  let legendMore: HTMLButtonElement | null = null;
  const renderLegend = () => {
    const info = app.relationsInfo;
    const kinds = info.mode === "focus" ? new Set(app.arcs.map((a) => a.kind)) : undefined;
    // With a member chosen the arcs are those of the member: name the kinds that are on screen.
    const memberKinds = app.memberFocusRelations;
    const shownKinds = memberKinds ? new Set([...memberKinds.callers, ...memberKinds.callees].map((r) => r.edge as string)) : kinds;
    // The map from above shows no floors, so its legend names none.
    // Footprints are live and few: before what the line cuts off first.
    // "Changed together" draws only its own arcs: the legend explains those instead of the lens.
    const items = app.togetherShown
      ? [...togetherLegend(), ...trailItems(), ...constructionItems()]
      : app.understoodShown && app.understood
        ? [...understoodLegend(city(), app.understood), ...trailItems(), ...constructionItems()]
        : [...fineArcItems(), ...trailItems(), ...lensLegend(shownKinds), ...constructionItems()];
    const key = JSON.stringify(items);
    legendNow = items;
    if (key !== legendKey) {
      legendKey = key;
      legend.textContent = "";
      for (const item of items) {
        const el = h(doc, "span", item.line ? { title: item.text } : {});
        if (item.swatch !== "none") el.append(swatch(item.swatch, item.color));
        el.append(doc.createTextNode(item.line ?? item.text));
        legend.append(el);
      }
    }
    // The rest of the line first: what it takes decides how much of the legend fits.
    const s = app.status;
    const parts: string[] = [];
    if (s.counts) parts.push(w("factsCounts", { types: s.counts.types, relations: s.counts.edges, typeWord: w("typeWord", { count: s.counts.types }), relationWord: w("relationWord", { count: s.counts.edges }) }));
    if (app.scene.lens === "relations" && info.mode === "focus") parts.push(w("arcs", { count: info.shown }));
    factsLine.textContent = parts.join(" · ");
    keyButton.hidden = city()?.stage !== "full";
    // While the city is laid out again after a suggestion the status says "loading" for a moment; the line stays.
    if (s.state !== "loading") lastPlanning = s.planning;
    const plan = city()?.stage === "full" ? planningLine(lastPlanning, app.agent) : null;
    planningText.hidden = plan === null;
    planningText.textContent = plan?.text ?? "";
    // The whole sentence and the cost: the line may show only its short form or end in "…".
    planningText.title = plan ? [plan.text, plan.title].filter(Boolean).join("\n") : "";
    planningText.classList.remove("short");
    // The short form is said whole: it does not shrink any more, the legend has its "…".
    const planningShort = () => {
      if (!plan?.short || planningText.textContent === plan.short) return;
      planningText.textContent = plan.short;
      planningText.classList.add("short");
    };
    // Kept while the city is laid out again; a new model file without a comparison yet takes it away.
    if (s.state !== "loading") lastChanges = s.changes;
    // The relation-only changes from the lens of the same analysis, so the line counts like the lens.
    const changes = city()?.stage === "full" ? changesLine(lastChanges, app.analysisChanges) : null;
    // In the lens Changes since the last analysis the filter bar counts the same changes, and the legend needs the
    // room of the line for all five kinds; since the last visit the line says what the lens does not.
    const same = app.scene.lens === "changes" && app.changesFilter.visit !== true;
    changesButton.hidden = changes === null || same;
    changesButton.textContent = changes?.text ?? "";
    changesButton.title = changes?.title ?? "";
    changesShown = changes?.lines ?? [];
    // Cut off: an entry wrapped onto the second row, which the bar does not show (again after a resize).
    const first = legend.firstElementChild as HTMLElement | null;
    const last = legend.lastElementChild as HTMLElement | null;
    // A first entry wider than the room of the line (a narrow window) would show cut in the middle of a word: it
    // stays out of sight, and the "…" has it.
    const isClipped = () => first !== null && first.offsetWidth > legend.clientWidth + 1;
    const isCut = () => isClipped() || (first !== null && last !== null && last.offsetTop > first.offsetTop);
    // The legend of the lens comes first: what else the line holds gives way, step by step, until it fits (at 1280 px the
// changes, the planning and the counts left the complexity lens its title only). First the
    // changes say it in a few words (the tooltip and the list keep the rest), then the counts go, then the planning
    // line takes less room.
    factsLine.hidden = false;
    legendBar.classList.remove("tight");
    if (first !== null && isCut()) {
      if (changes && !changesButton.hidden) changesButton.textContent = changes.short;
      if (isCut()) planningShort();
      if (isCut()) factsLine.hidden = true;
      if (isCut()) legendBar.classList.add("tight");
    }
    // The planning sentence that does not fit its room says it in a few words; the tooltip keeps the sentence.
    if (!planningText.hidden && planningText.scrollWidth > planningText.clientWidth + 1) planningShort();
    const clipped = isClipped();
    if (first) first.style.visibility = clipped ? "hidden" : "";
    const legendCut = isCut();
    // The lenses that count say what is not shown on the line, and so does a line that is cut off: the whole legend
    // is one click away.
    if (!legendMore) {
      legendMore = button(doc, "…", () => {
        openPanel("lenses");
        legendSection.scrollIntoView({ block: "start" });
      }, { cls: "link legend-more", title: w("legendMoreHint") });
      legendMore.setAttribute("aria-label", w("legendMore"));
      legend.after(legendMore);
    }
    legendMore.hidden = !(legendCut || app.scene.lens === "complexity" || app.scene.lens === "layers" || app.scene.lens === "impact" || app.scene.lens === "architecture" || app.scene.lens === "path" || app.scene.lens === "hotspots" || isFactLens(app.scene.lens));
  };

  // The whole legend and the key to the city: in the panel Lenses, opened from the legend line by its button.
  const keyButton = $<HTMLButtonElement>("key-open");
  const legendSection = h(doc, "div", { cls: "key", attrs: { id: "legend-full" } });
  const renderKeyContent = (into: HTMLElement) => {
    const info = app.relationsInfo;
    const kinds = info.mode === "focus" ? new Set(app.arcs.map((a) => a.kind)) : undefined;
    // The lenses that count have a table of their own; the floors of an opened building and the sites stay lines.
    const lens = app.scene.lens;
    let counting =
      lens === "complexity"
        ? complexityKey(city(), shownMetric(city(), app.scene.metric), night())
        : lens === "hotspots"
        ? hotspotsKey(city(), app.hotspotHistory, shownHotspotMetric(city(), app.scene.metric), night())
        : lens === "layers"
          ? layersKey(city(), shownLayerMetric(app.scene.metric), night(), app.layerStyle)
          : lens === "impact"
            ? impactKey(city(), app.impact, app.impactFilter, night())
            : lens === "architecture"
              ? architectureKey(city(), app.architecture, app.architectureFilter, app.layerStyle)
              : lens === "path"
                ? pathLensKey(city(), app.pathAnswer, app.pathView)
                : lens === "domain"
                  ? domainKey(app.factInput, night(), app.domainPreview)
                  : lens === "security"
                    ? securitySightOf(app.scene.metric) === "routes"
                      ? routesKey(app.factInput)
                      : securityKey(app.factInput)
                    : lens === "health"
                      ? healthKey(app.factInput, app.healthView)
                      : lens === "effects"
                        ? effectsKey(app.factInput, app.scene.metric)
                        : lens === "wiring"
                          ? wiringKey(app.factInput, app.scene.metric, (id) => app.label(id))
                          : null;
    if (app.togetherShown || app.understoodShown) counting = null;
    // The lens Architecture names the analysis' cycles beside its own.
    if (counting && lens === "architecture" && app.codeFacts.facts && app.codeFacts.facts.cycles.cycles.length > 0) counting = { ...counting, notes: [...counting.notes, ...analysisCyclesLegend(app.codeFacts.facts).map((x) => x.text), analysisCyclesNote()] };
    const floors = app.mapView ? null : app.floors;
    const items = app.togetherShown
      ? [...togetherLegend(), ...trailItems(), ...constructionItems()]
      : app.understoodShown && app.understood
        ? [...understoodLegend(city(), app.understood), ...trailItems(), ...constructionItems()]
        : counting
        ? [...fineArcItems(), ...trailItems(), ...(floors ? floorLegend(floors) : []), ...constructionItems()]
        : [...fineArcItems(), ...trailItems(), ...lensLegend(kinds), ...constructionItems()];
    if (counting) renderLensKey(into, counting);
    for (const item of items) {
      const line = h(doc, "div", { cls: "legend-line" });
      if (item.swatch !== "none") line.append(swatch(item.swatch, item.color));
      line.append(doc.createTextNode(item.text));
      into.append(line);
    }
    // Building land has no buildings to explain yet.
    if (city()?.stage !== "full") return;
    // Where nothing moves by itself (the map, reduced motion, the lowest graphics level) the key says what stands, not what flies.
    const stats = renderer.stats();
    const calm = reducedMotion() || stats.detail?.level === 1;
    for (const section of cityKey(city(), night(), stats.airport !== undefined, landShown(), renderer.mode.mode === "2d", !lacks("agent"), calm)) {
      const table = h(doc, "table", {});
      for (const entry of section.entries) {
        const word = h(doc, "td", { cls: "word" });
        if (entry.swatch && entry.swatch !== "none") word.append(swatch(entry.swatch, entry.color));
        word.append(doc.createTextNode(entry.word));
        const meaning = h(doc, "td", { text: entry.meaning });
        if (entry.look) meaning.append(h(doc, "div", { cls: "muted", text: entry.look }));
        table.append(h(doc, "tr", {}, word, meaning, h(doc, "td", { cls: "count", text: entry.count === undefined ? "" : formatNumber(entry.count) })));
      }
      into.append(h(doc, "h4", { text: section.title }), table);
    }
  };
  keyButton.onclick = () => {
    openPanel("lenses");
    legendSection.scrollIntoView({ block: "start" });
  };

  // --- first start, suggestion, code panel, overlay ------------------------------------------------------------

  const caption = $("caption");
  const captionText = $("caption-text");
  const captionHint = $("caption-hint");
  const captionBar = $("caption-bar");
  const captionFill = captionBar.firstElementChild as HTMLElement;
  const welcome = $("welcome");
  const welcomeAction = (action: () => void) => () => {
    app.firstStart.dismissWelcome();
    action();
  };
  $("welcome-search").onclick = welcomeAction(() => search.open());
  $("welcome-relations").onclick = welcomeAction(() => setLens("relations"));
  const welcomeAsk = $("welcome-ask");
  welcomeAsk.onclick = welcomeAction(() => void openQuestion(w("welcomeQuestion"), welcomeAsk));
  // Tour sound: settings shared by tours and the first flight, the sound switch at the caption. A line about a
  // missing voice (caption, tour bar, guide) links to the section "Tour sound" of the panel Settings.
  const openSoundSettings = () => {
    if (presenting) setPresenting(false);
    openPanel("settings");
    const section = tourSound.settingsSection();
    // After the panel has drawn: the section in view and the focus on it (Tab goes on to its fields; the field of a
    // language without a voice is disabled, so no field is the right one to land on).
    setTimeout(() => {
      if (!section.isConnected) return;
      section.scrollIntoView({ block: "start", behavior: reducedMotion() ? "auto" : "smooth" });
      section.tabIndex = -1;
      section.focus({ preventScroll: true });
    }, 0);
  };
  const tourSound = new TourSound({ doc, storage: prefs, firstStart: app.firstStart, caption, openSettings: openSoundSettings });
  /** The prompt of the start check stands at the foot of the city (set by `renderStart`). */
  let startPromptShown = false;
  const renderCaption = () => {
    const station = app.firstStart.caption;
    const hint = app.firstStart.hint;
    welcome.hidden = !app.firstStart.welcome;
    welcomeAsk.textContent = askLabel();
    welcomeAsk.hidden = lacks("agent");
    welcomeAsk.title = w("welcomeAskHint");
    // Way 1, a minute without a model: what the user can do. The prompt of the start check
    // says the same with its action and shows the progress, at the same place: it takes over.
    const wait = station === null && hint === null && !startPromptShown ? agentWaitCaption(app.status, app.statusSince, Date.now(), app.agent) : null;
    // Way 2 without a city yet: the analysis, its phase and its seconds (below 1200 px the bar has only a dot).
    const card = station === null && wait === null && !startPromptShown ? analysisCard(app.status, city(), app.statusSince, Date.now()) : null;
    caption.hidden = !tourSound.flying && station === null && hint === null && wait === null && card === null;
    tourSound.renderCaption();
    captionText.hidden = station === null && wait === null && card === null;
    captionText.textContent = station ? station.text : (wait?.text ?? card?.title ?? "");
    captionHint.textContent = station ? `${station.step} / ${station.of} · ${station.hint}` : (card?.phase ?? hint ?? wait?.hint ?? "");
    captionBar.hidden = card === null;
    captionBar.classList.toggle("unknown", card !== null && card.progress === null);
    captionFill.style.width = card?.progress != null ? `${Math.round(card.progress * 100)}%` : "";
    if (card && captionTick === null) captionTick = setInterval(renderCaption, 1000);
    else if (!card && captionTick !== null) {
      clearInterval(captionTick);
      captionTick = null;
    }
  };
  let captionTick: ReturnType<typeof setInterval> | null = null;

  const suggest = $("suggest");
  const suggestText = $("suggest-text");

  // --- tour bar -------------------------------------------------------------------------------------------------

  const win = doc.defaultView ?? window;
  const reducedMotion = () => motion.reduced;
  const tourBox = $("tour-bar");
  const playback = new TourPlayback({
    send: (m) => {
      if (m.type === "tour.control" || m.type === "tour.question") app.sendTour(m);
    },
    clock: { now: () => performance.now(), setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) },
    speaker: tourSound.tourSpeaker(),
    changed: () => renderTour(),
  });
  /** Presentation: only the city and the tour bar; full screen where the browser allows it. */
  let presenting = false;
  const setPresenting = (on: boolean) => {
    if (on === presenting) return;
    presenting = on;
    doc.body.classList.toggle("presenting", on);
    const root = doc.documentElement as HTMLElement & { requestFullscreen?: () => Promise<void> };
    if (on && !doc.fullscreenElement) void root.requestFullscreen?.().catch(() => {});
    if (!on && doc.fullscreenElement) void doc.exitFullscreen?.().catch(() => {});
    refresh();
  };
  // Esc of the browser leaves full screen: the presentation ends with it.
  doc.addEventListener("fullscreenchange", () => {
    if (!doc.fullscreenElement && presenting) setPresenting(false);
  });
  /** A symbol of the station: fly there and open its card, or the code of a member. Navigation: the tour pauses. */
  const tourSymbol = (id: string) => {
    const i = app.indexOf(id);
    if (i !== undefined) return go(i);
    app.openCode(id);
  };
  /** The button of the tour bar that marks the types of the station (`understood.ts`). */
  const stationMarks = (): TourMarks | null => {
    const station = playback.snapshot.station;
    if (!station) return null;
    return tourMarks(app.understood, stationTypes(city(), station.symbols, app.scene.select, (id) => app.indexOf(id), (i) => app.labelOf(i)));
  };
  const tourBar = new TourBar(doc, tourBox, {
    playback,
    marks: stationMarks,
    mark: markUnderstood,
    local: () => app.localTour || lacks("agent"),
    agent: () => app.agent,
    symbol: tourSymbol,
    copy: (text, done) => void copyText(text, done),
    say,
    present: setPresenting,
    presenting: () => presenting,
    reducedMotion,
    resized: (height) => {
      doc.documentElement.style.setProperty("--tour-h", `${height > 0 ? height + 8 : 0}px`);
      renderMap();
    },
    soundSettings: openSoundSettings,
  });
  // The key V switches the tour's sound while it plays, as the button of the bar does.
  tourSound.connect("tour", {
    running: () => playback.active && app.tour !== null && app.tour.state !== "ended",
    on: () => playback.snapshot.sound,
    toggle: () => {
      const snap = playback.snapshot;
      if (snap.soundSupported) playback.setSound(!snap.sound);
    },
  });
  let tourShown = false;
  /** The tour as the last `tour` event said it, to tell a tour that starts (`tourStarts`). */
  let lastTour: { id: number; state: TourInfo["state"] } | null = null;
  function renderTourBar() {
    tourBar.render();
    if (tourShown !== tourBar.shown) {
      tourShown = tourBar.shown;
      doc.body.classList.toggle("touring", tourShown);
    }
    // The presentation ends with the tour.
    if (presenting && !playback.active) setPresenting(false);
  }
  /** What the tour player changed: the bar, the badge at Tours, the panel Tours. */
  function renderTour() {
    renderTourBar();
    renderNotice();
    renderRail();
    if (panelOpen("tours")) renderTours();
    // The lens Path offers to take a walk over while it plays; its key says when that changes.
    if (app.scene.lens === "path") {
      renderFilters();
      if (panelOpen("lenses")) renderLenses();
    }
  }
  /**
   * What plays in the city gets the city: in a narrow window the panel that started it lies over the lower half of
   * the city, and the bar of the tour over most of the rest. The bar has every control the panel has.
   */
  const cityFirst = () => {
    if (layout === "narrow" && cockpit.panel) closePanel();
  };
  /** Starts a saved tour of the solution (panel Tours, search). */
  const startTour = (name: string) => {
    cityFirst();
    return app.sendTour({ type: "tour.control", action: "start", file: name });
  };
  doc.addEventListener("visibilitychange", () => playback.setHidden(doc.hidden));
  // A step at the end of a station that fell into a dropped connection goes out again when it is back.
  bridge.onConnectionChange((connected) => playback.connectionChanged(connected));

  // --- map from above (M) and mini map ----------------------------------------------------------------------

  let minimapWanted = prefs.getItem(MINIMAP_COOKIE) !== "0";
  const mapButton = $<HTMLButtonElement>("map-toggle");
  const minimapButton = $<HTMLButtonElement>("minimap-toggle");
  const compassDial = $<HTMLElement>("compass-dial");
  const updateCompass = () => {
    const azimuth = renderer.viewAzimuth?.() ?? 0;
    compassDial.style.transform = `rotate(${Number.isFinite(azimuth) ? azimuth : 0}rad)`;
  };
  const indices = (ids: readonly string[]) => ids.map((id) => app.indexOf(id)).filter((i): i is number => i !== undefined);
  /** The brownfields of the lens Changes: frames in the city, squares on the mini map, a card on a click. */
  const changeMarks = new ChangeMarks(app, renderer);
  /** The building sites of the last `construction` message, as the city draws them; again only after a new one. */
  let minimapConstruction: { city: CityPackage | null; version: number; sites: ConstructionSites | null } | null = null;
  const minimap = new MinimapPanel(doc, $<HTMLCanvasElement>("minimap"), {
    city,
    lots: () => changeLotPoints(changeMarks.lots),
    footprints: () => app.trailPrints,
    construction: () => {
      const c = city();
      const version = app.constructionVersion;
      if (minimapConstruction?.city !== c || minimapConstruction.version !== version) {
        minimapConstruction = { city: c, version, sites: constructionSites(c, app.construction, (id) => app.indexOf(id)) };
      }
      return minimapConstruction;
    },
    paint: () => {
      const p = app.lensPaint;
      return { version: p.version, dusk: p.daylight === "dusk", night: p.night, colors: p.colors, palette: p.palette, states: p.states, strongest: p.strongest };
    },
    selection: () => indices(app.scene.select),
    marks: () => indices(app.scene.marks.map((m) => m.at)),
    groundView: () => renderer.groundView(),
    // Moving the view with the mini map is a user activity like dragging the city.
    lookAt: (x, z, transition) => {
      renderer.lookAtGround(x, z, transition);
      noteCamera();
    },
  });
  renderer.onCameraChange(() => {
    minimap.cameraChanged();
    updateCompass();
  });
  updateCompass();
  function toggleMinimap() {
    minimapWanted = !minimapWanted;
    prefs.setItem(MINIMAP_COOKIE, minimapWanted ? "1" : "0");
    renderMap();
  }
  mapButton.onclick = toggleMap;
  // The 2D map says so in place of the switch of the map: why, and a click leads to the settings of the view.
  const view2d = $<HTMLButtonElement>("view-2d");
  view2d.onclick = () => openPanel("settings");
  minimapButton.onclick = toggleMinimap;
  const renderMap = () => {
    const free = zonesNow?.city;
    doc.body.classList.toggle("map-view", app.mapView);
    doc.body.classList.toggle("welcome-open", !welcome.hidden);
    mapButton.setAttribute("aria-pressed", String(app.mapView));
    const flat = app.map2d;
    mapButton.hidden = flat !== null;
    view2d.hidden = flat === null;
    if (flat) {
      view2d.textContent = map2dNote(flat, renderer.mode.detail).headline;
      view2d.title = map2dTitle(flat, renderer.mode.detail);
    }
    minimapButton.setAttribute("aria-pressed", String(minimapWanted));
    // The map from above is its own overview.
    minimapButton.disabled = app.mapView;
    // Where the city has no room for the mini map, its button would look switched on and show nothing.
    minimapButton.hidden = !minimapFits(free?.width ?? 1280, free?.height ?? 800);
    minimap.setSize(
      minimapSize({
        wanted: minimapWanted,
        city: city()?.stage === "full",
        mapView: app.mapView,
        // The free rectangle: panels and code already took their room.
        width: free?.width ?? 1280,
        height: free?.height ?? 800,
        // The tour bar lies at the bottom centre too.
        captionOpen: !welcome.hidden || !caption.hidden || tourShown,
      }),
    );
    minimap.refresh();
    keepLabelsClear();
  };
  // Labels keep clear of what the window lays over the city (the mini map with its buttons, the filter bar, the
  // selection card, the bars of build mode and of a tour, the caption): a label would otherwise run under it, half
  // hidden ("ColorMixer.SelectionL" at the edge of the card).
  const mapbox = $("mapbox");
  // In a narrow window the card spans the city at its lower edge: the map buttons stand above it (`--card-h`).
  if (typeof ResizeObserver === "function") {
    new ResizeObserver(() => doc.documentElement.style.setProperty("--card-h", `${card.hidden ? 0 : card.offsetHeight + 8}px`)).observe(card);
  }
  const buildBarBox = $("build-bar");
  const overCity = [mapbox, filters, card, buildBarBox, tourBox, caption];
  const keepLabelsClear = () => {
    const box = canvas.getBoundingClientRect();
    const rects = overCity
      .filter((el) => !el.hidden && el.getClientRects().length > 0)
      .map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.left - box.left, y: r.top - box.top, width: r.width, height: r.height };
      });
    renderer.setLabelKeepOut?.(rects);
  };
  // What the camera frames keeps clear of the panels over the city: the selection card on the right, the
  // buttons of the mini map, the filter bar, the bars of build mode and of a tour, the caption. Asked for at the
  // moment of each framing, so a card that opened with the selection a moment before counts.
  /** `forecast`: the card about to open counts as well (for a framing); the arrow of pointing takes what is there. */
  const coverNow = (forecast = true): CoverRect[] => {
    const box = canvas.getBoundingClientRect();
    const covers: CoverRect[] = [];
    // A flight that starts with a new selection starts before the card of that selection is drawn: the card that
    // is about to open counts, on the right edge, as wide as the stylesheet makes it (`--card-w`).
    if (forecast && card.hidden && app.scene.select.length > 0 && layout !== "narrow" && !(zonesNow && cardYields(zonesNow, cockpit.pinned)) && !tourShown && !presenting) {
      const cardWidth = Math.min(Math.min(340, Math.max(240, box.width * 0.45)), box.width - 16);
      covers.push({ x: box.width - 8 - cardWidth, y: 8, width: cardWidth, height: 1, side: "right" });
    }
    for (const el of overCity) {
      if (el.hidden || el.getClientRects().length === 0) continue;
      const r = el.getBoundingClientRect();
      // The card belongs to the right edge, however tall it is just now; in a narrow window it is a sheet.
      const side = el === card && layout !== "narrow" ? ("right" as const) : undefined;
      covers.push({ x: r.left - box.left, y: r.top - box.top, width: r.width, height: r.height, ...(side ? { side } : {}) });
    }
    return covers;
  };
  renderer.setFrameCover?.(() => coverNow());

  // Pointing from the structure tree: the renderer marks the place (`setPointer`); where it lies
  // outside the free part of the picture, an arrow at the edge points to it with its name (`pointer-edge.ts`). The
  // camera never moves for it. Placed again with every move of the camera and every refresh (a lens that hides it).
  const edgeLayer = h(doc, "div", { attrs: { id: "pointer-edge", "aria-hidden": "true" } });
  const edgeArrowEl = h(doc, "div", { cls: "pointer-edge-arrow" }, h(doc, "span"));
  const edgeName = h(doc, "div", { cls: "pointer-edge-name" });
  edgeLayer.append(edgeArrowEl, edgeName);
  edgeLayer.hidden = true;
  canvas.after(edgeLayer);
  let edgeNameSize = { width: 0, height: 0 };
  const placePointerEdge = () => {
    const i = app.pointedAt;
    const aim = i === null ? null : (renderer.screenAim?.(i) ?? null);
    const box = canvas.getBoundingClientRect();
    // The arrow stands at the real edge of the canvas and steps aside for the boxes over it as they are (card, mini
    // map); the insets of framing would give a corner box its whole edge and set the arrow far inside the picture.
    const free = freeRect(box.width, box.height, { left: 0, top: 0, right: 0, bottom: 0 });
    const covers = coverNow(false).map((c) => ({ x0: c.x, y0: c.y, x1: c.x + c.width, y1: c.y + c.height }));
    const local = aim ? { x: aim.x - box.left, y: aim.y - box.top, behind: aim.behind } : null;
    if (i === null || !edgeArrow(local, free, { covers })) {
      edgeLayer.hidden = true;
      return;
    }
    edgeLayer.hidden = false;
    // The name is measured once per name: its size keeps it inside the free part.
    const name = app.labelOf(i);
    if (edgeName.textContent !== name) {
      edgeName.textContent = name;
      edgeNameSize = { width: edgeName.offsetWidth, height: edgeName.offsetHeight };
    }
    const arrow = edgeArrow(local, free, { covers, labelWidth: edgeNameSize.width, labelHeight: edgeNameSize.height })!;
    edgeArrowEl.style.left = `${Math.round(arrow.x)}px`;
    edgeArrowEl.style.top = `${Math.round(arrow.y)}px`;
    // The arrow points to the right with its tip at its right middle; it turns about the tip.
    edgeArrowEl.style.transform = `translate(-100%, -50%) rotate(${arrow.angle.toFixed(3)}rad)`;
    edgeName.style.left = `${Math.round(arrow.labelX)}px`;
    edgeName.style.top = `${Math.round(arrow.labelY)}px`;
  };
  const pointAt = (i: number | null) => {
    app.point(i);
    placePointerEdge();
  };
  renderer.onCameraChange(placePointerEdge);
  if (typeof ResizeObserver !== "undefined") {
    const watch = new ResizeObserver(() => keepLabelsClear());
    for (const el of overCity) watch.observe(el);
  }
  // A new size can change the stage of the cockpit (wide, medium, narrow).
  doc.defaultView?.addEventListener("resize", () => refresh());
  doc.defaultView?.visualViewport?.addEventListener("resize", () => refresh());

  // --- Structure: the solution as a tree ----------------------------------------------------------------------
  //
  // Both ways: a pick in the tree selects in the city (and flies there), any selection of the city (a click, the
  // search, the path bar, the agent, a tour) opens the tree down to its entry. The tree is computed when the city, the
  // filter or what is expanded changes; a move of the camera only compares a few keys.

  // A second view by folders and files (the server's `files` answer, asked the first time it shows and again
  // after a new city), members as the last level of both (the type's details, asked when it is opened), and what is
  // expanded kept across a reload per solution (`structure-state.ts`).

  let structureFor: { city: CityPackage; source: ReturnType<typeof namespaceSource>; shown: TreeSource } | null = null;
  /** The namespace view of the city shown, read once per city; `shown` with the members as the last level. */
  const structureBase = () => {
    const c = city();
    if (!c) return null;
    if (structureFor?.city !== c) {
      const source = namespaceSource(c);
      structureFor = { city: c, source, shown: withMembers(source, memberLayer) };
    }
    return structureFor;
  };

  // Members: the details of a type, asked once per city when the type is opened in the tree. The answer lands in
  // `detailsById` (like the card's and the code panel's); a refusal is told by the request's ID.
  let membersFor: CityPackage | null = null;
  const membersPending = new Set<string>();
  const membersFailed = new Set<string>();
  const membersAsked = new Map<string, string>();
  let membersNo = 0;
  /** Grows with every refusal (and a new city): with `detailsVersion` it says when the members known changed. */
  let membersFailNo = 0;
  const membersCity = () => {
    if (membersFor === city()) return;
    membersFor = city();
    membersPending.clear();
    membersFailed.clear();
    membersAsked.clear();
    membersFailNo++;
  };
  const memberLayer: MemberLayer = {
    details: (id) => detailsOf(id),
    failed: (id) => {
      membersCity();
      return membersFailed.has(id);
    },
    loaded: () => detailsById.keys(),
    version: () => {
      membersCity();
      return detailsVersion * 1_000_000 + membersFailNo;
    },
    request: (id) => {
      membersCity();
      if (membersPending.has(id) || membersFailed.has(id) || detailsOf(id)) return;
      if (app.indexOf(id) === undefined) {
        membersFailed.add(id);
        membersFailNo++;
        // Asked while the rows were computed: they are computed again after this round, without "loading".
        queueMicrotask(() => {
          structurePanel.tree.invalidate(true);
          renderStructure();
        });
        return;
      }
      // At most so many at once (many types kept open across a reload): the rest is asked as answers come in, since
      // every answer computes the rows anew and an open type without members asks again.
      if (membersPending.size >= 24) return;
      membersPending.add(id);
      // "d…": an error to it counts as one of details in the app; only this window's tree reads the rest of the ID.
      // Through the app, which drops an answer that comes after the next city.
      const requestId = `dT${++membersNo}`;
      membersAsked.set(requestId, id);
      app.requestDetails(id, requestId);
    },
  };

  // Folders and files: asked when the view first shows, and again after each new city while it shows. The tree shown
  // stays until the new one is there; an answer to an older request is dropped. An older server stays silent: the
  // wait is bounded by the solution's size (some 3 to 10 s), and a dropped connection is no silence. A
  // server that says in `hello` whether it answers is waited for, or not asked at all.
  // Assumed connected until the bridge says otherwise: a request is only made once a city came from the server.
  const files = new FilesAsk<CityPackage>({
    send: (requestId) => bridge.send({ type: "files.request", requestId }),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    changed: () => renderStructure(),
  });
  bridge.onConnectionChange((connected) => files.connection(connected));
  const askFiles = () => {
    const c = city();
    if (c) files.ask(c);
  };
  bridge.onMessage((msg) => {
    // Whether the server answers at all (`hello.files`): no guessing by time when it says so.
    if (msg.type === "hello") return files.server(msg.files);
    if (msg.type === "files") {
      if (files.answer(msg.requestId, msg.tree, memoryOf)) renderStructure();
      return;
    }
    if (msg.type !== "error" || msg.requestId === undefined) return;
    if (files.refuse(msg.requestId, { code: msg.code, message: msg.message })) return renderStructure();
    const id = membersAsked.get(msg.requestId);
    if (id !== undefined) {
      membersAsked.delete(msg.requestId);
      membersPending.delete(id);
      membersFailed.add(id);
      membersFailNo++;
      structurePanel.tree.invalidate(true);
      renderStructure();
    }
  });
  let folderFor: { tree: FileTree; locale: number; land: string; source: FolderSource; shown: TreeSource } | null = null;
  const folderNow = (c: CityPackage) => {
    const tree = files.tree;
    // The tree of an older city stays only while the new one is on its way for the same solution: a refusal, a slow
    // answer or another solution show their message instead of an old tree.
    if (!tree || !files.usable(c, memoryOf)) return null;
    const land = solutionName(app.status.solution) ?? labelOf(c, 0);
    if (folderFor?.tree !== tree || folderFor.locale !== localeVersion() || folderFor.land !== land) {
      const source = folderSource(tree, { root: { label: land, target: app.idOf(0) }, groupLabel: folderGroupLabel });
      folderFor = { tree, locale: localeVersion(), land, source, shown: withMembers(source, memberLayer) };
    }
    return folderFor;
  };

  // Kept across a reload: open or closed, the view and what is expanded, per solution (by a short hash).
  const structureStore: KeyValueStore | null = (() => {
    try {
      return doc.defaultView?.localStorage ?? null;
    } catch {
      return null;
    }
  })();
  let structureView: "namespace" | "folder" = "namespace";
  /** The view is the default one, not chosen: it falls back to namespaces when the folders cannot be had. */
  let structureViewByDefault = false;
  /** The solution whose memory the tree holds now; null before a city. */
  let memoryOf: string | null = null;
  let openRestored = false;
  let structureShownBefore: boolean | null = null;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  const solutionHash = () => {
    const c = city();
    const name = app.status.solution ?? (c ? app.idOf(0) : null);
    return name ? solutionKey(name) : null;
  };
  const saveStructure = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      const open = cockpit.panel === "structure";
      if (memoryOf === null) return void saveStructureOpen(structureStore, open);
      // A view not chosen is not kept: the default (by folders, or namespaces without them) is decided anew.
      saveStructureMemory(structureStore, memoryOf, { open, view: structureViewByDefault ? "" : structureView, expanded: [...structurePanel.tree.expanded] }, Date.now());
    }, 400);
  };
  /** A city of another solution (or the first one): the tree takes what was kept for it. */
  const restoreStructure = () => {
    const hash = solutionHash();
    if (hash === null || hash === memoryOf) return;
    memoryOf = hash;
    const kept = loadStructureMemory(structureStore, hash);
    const tree = structurePanel.tree;
    tree.expanded.clear();
    for (const k of kept.expanded) tree.expanded.add(k);
    // A solution without a kept view opens by folders, as Visual Studio shows it; back to namespaces when
    // the server cannot send the folders (`renderStructure`). A kept view stays.
    structureView = kept.view === "folder" || kept.view === "" ? "folder" : "namespace";
    structureViewByDefault = kept.view === "";
    // The panel was open before the reload: open again, once per page, after this round of drawing.
    if (!openRestored) {
      openRestored = true;
      if (kept.open && cockpit.panel === null) queueMicrotask(() => cockpit.panel === null && setPanel("structure", false));
    }
  };

  /** What the lens paints, read for the tree once per paint: legend words, counts, the changed types. */
  let structurePaint: { key: string; words: Map<string, string>; leavesOut: boolean; changed: Set<string> | null; counts: Map<string, number> | null } | null = null;
  /** A number per source object: counts follow a new tree of the same view. */
  const sourceNos = new WeakMap<TreeSource, number>();
  let sourceCount = 0;
  const sourceNo = (s: TreeSource) => {
    let n = sourceNos.get(s);
    if (n === undefined) sourceNos.set(s, (n = ++sourceCount));
    return n;
  };
  const structurePaintNow = (c: CityPackage, source: TreeSource) => {
    const p = app.lensPaint;
    const key = `${p.version}|${legendKey}|${app.scene.lens}|${app.changesVersion}|${localeVersion()}|${c.nodeCount}|${sourceNo(source)}`;
    if (structurePaint?.key === key) return structurePaint;
    const on = changesOn(c, app.changes);
    const changed = on ? new Set([...on.byNode.keys()].map((i) => app.idOf(i))) : null;
    // A folder counts only where the lens counts something clear: the changed types under the lens Changes.
    const counts = app.scene.lens === "changes" && changed ? countBelow(source, changed) : null;
    structurePaint = { key, words: legendWords(legendNow), leavesOut: lensLeavesOut(c, p.states), changed, counts };
    return structurePaint;
  };
  /** Selects a member's building and its floor: the code goes to the member, as a click on the floor does. */
  const pickMember = (typeId: string, memberId: string, fly: boolean) => {
    const i = app.indexOf(typeId);
    if (i === undefined) return;
    if (app.scene.select.length !== 1 || app.scene.select[0] !== typeId) app.select(i);
    trailType = typeId;
    const floor = memberRows(detailsOf(typeId)).find((f) => f.id === memberId);
    if (code.showing?.type === typeId && floor && code.jump(floor)) return;
    app.openCode(memberId);
    if (fly) app.frameOpened(i);
  };
  const structurePanel = new StructurePanel(doc, {
    select: (target, how, entry) => {
      if (entry.kind === "member" && entry.owner) {
        const i = app.indexOf(entry.owner);
        if (how.toggle) return i === undefined ? undefined : app.select(i, { toggle: true });
        return pickMember(entry.owner, target, how.fly);
      }
      const i = app.indexOf(target);
      if (i === undefined) return;
      if (how.toggle) return app.select(i, { toggle: true });
      // The land is the whole solution: no selection, the whole land in view.
      if (i === 0) return how.fly ? go(0) : app.select(null);
      app.select(i, { fly: how.fly && (entry.kind === "building" ? "keep-view" : true) });
    },
    open: (target, entry) => {
      if (entry.kind === "member" && entry.owner) return pickMember(entry.owner, target, true);
      const i = app.indexOf(target);
      if (i === undefined) return;
      app.select(i);
      // A type in one of its files (the view by folders): the code of that file.
      if (entry.file !== undefined && entry.file >= 0) {
        trail.length = 0;
        app.openCode(target, { file: entry.file });
        app.frameOpened(i);
        return;
      }
      openBuilding(i);
    },
    openFile: (entry) => {
      const first = folderFor?.source.firstTypeIn(entry.key) ?? null;
      const i = first ? app.indexOf(first.target) : undefined;
      if (!first || i === undefined) {
        say(noFileTypeText(entry.label));
        return false;
      }
      app.select(i);
      trail.length = 0;
      app.openCode(first.target, first.file >= 0 ? { file: first.file } : {});
      app.frameOpened(i);
      return true;
    },
    // Showing without going: the place gets the strong mark of pointing, and an arrow at the edge
    // where it lies outside the picture; the camera stays. Not `app.hover`, which stays the quiet hover of the pointer
    // in the city: the source is the call, so neither path needs to be told where it comes from.
    hover: (target) => pointAt(target === null ? null : (app.indexOf(target) ?? null)),
    menu: (target, anchor, entry) => (entry.kind === "member" && entry.owner ? openMemberMenu(entry.owner, target, anchor) : openStructureMenu(target, anchor)),
    view: (id) => {
      const next = id === "folder" ? "folder" : "namespace";
      if (next === structureView) return;
      structureView = next;
      structureViewByDefault = false;
      saveStructure();
      renderStructure();
    },
  });
  structurePanel.tree.onExpandedChange = saveStructure;
  /**
   * The projects of a view for the solution's row, `(12 of 13 projects)`: its project entries, and of them those the
   * analysis could read (not `Flag.NotAnalyzed`), as Visual Studio counts the loaded ones. Counted once per source.
   */
  const projectCounts = new WeakMap<TreeSource, { loaded: number; total: number }>();
  const structureProjects = (c: CityPackage, source: TreeSource) => {
    let counts = projectCounts.get(source);
    if (counts) return counts;
    const ids = new Map<string, number>();
    for (let i = 0; i < c.nodeCount; i++) if (c.kind[i] === NodeKind.City) ids.set(app.idOf(i), i);
    counts = { loaded: 0, total: 0 };
    // Projects stand above the types: walk the branches down to them, never the types or members.
    const walk = (keys: readonly string[]) => {
      for (const k of keys) {
        const e = source.entry(k);
        if (!e) continue;
        if (e.kind === "city") {
          counts!.total++;
          const id = e.target ?? (k.startsWith("p:") ? k.slice(2) : null);
          const i = id === null ? undefined : ids.get(id);
          if (i === undefined || (c.flags[i]! & Flag.NotAnalyzed) === 0) counts!.loaded++;
        } else if (e.kind === "land" || e.kind === "region") walk(source.children(k) ?? []);
      }
    };
    walk(source.roots());
    projectCounts.set(source, counts);
    return counts;
  };
  let structureDetails = -1;
  const renderStructure = () => {
    const c = city();
    const shown = cockpit.panel === "structure";
    // A closed panel points at nothing: the mark in the city goes with it.
    if (!shown) {
      structurePanel.clearHover();
      if (app.pointedAt !== null) pointAt(null);
    }
    if (shown !== structureShownBefore) {
      // Open or closed is kept too; not the first look at it after loading the page.
      if (structureShownBefore !== null) saveStructure();
      structureShownBefore = shown;
    }
    if (c) restoreStructure();
    // Members arrived (or a new city cleared them): the tree reads them anew, the filter too.
    if (detailsVersion !== structureDetails) {
      structureDetails = detailsVersion;
      for (const id of membersPending) if (detailsOf(id)) membersPending.delete(id);
      structurePanel.tree.invalidate(true);
    }
    const views = [namespaceView(), folderView()];
    const off = { available: false, keep: () => true, version: "" };
    const empty = { selected: [], dot: () => null, count: () => null, paintVersion: "", onlyLens: off, onlyChanged: off, views, view: structureView };
    // A new city is read into a tree only once the panel shows (a solution of 100,000 types: some 20 ms).
    const base = c && (shown || structureFor?.city === c) ? structureBase() : null;
    if (!c || !base) return structurePanel.update({ source: null, ...empty }, shown);
    let source: TreeSource | null = base.shown;
    let message: string | null = null;
    // The default view by folders, when the server cannot send them (refused, or an older server that stays silent):
    // the view by namespace, as with an older server; nothing is kept of it, so a later server tries the folders again.
    if (structureView === "folder" && structureViewByDefault && files.cannot(c)) structureView = "namespace";
    if (structureView === "folder") {
      // Asked the first time the view shows, and again for a new city; the tree of the old one stays meanwhile.
      if (shown && files.asked !== c) askFiles();
      const folder = folderNow(c);
      source = folder?.shown ?? null;
      if (!source) message = files.error ? filesMessage({ kind: "error", ...files.error }) : files.unsupported ? filesMessage({ kind: "none" }) : files.slow ? filesMessage({ kind: files.broke ? "late" : "old" }) : filesMessage({ kind: "loading" });
    }
    if (!source) return structurePanel.update({ source: null, ...empty, message }, shown);
    const paint = structurePaintNow(c, source);
    const p = app.lensPaint;
    const lensName = app.scene.lens === "overview" ? null : lensInfo(app.scene.lens).name;
    const indexOf = (target: string | null) => (target === null ? -1 : (base.source.indexOf(target) ?? -1));
    const dotOf = (target: string) => {
      const i = indexOf(target);
      return buildingDot(c, i, p, i > 0 && c.kind[i] === NodeKind.Building ? lensHoverWord(c, i) : null, paint.words, lensName);
    };
    const isType = (e: TreeEntry) => e.kind === "building" && e.target !== null;
    const reading = code.showing && readingMember ? { type: code.showing.type, member: readingMember } : null;
    structurePanel.update(
      {
        source,
        selected: app.scene.select,
        dot: (e) => (isType(e) ? dotOf(e.target!) : null),
        count: (e) => {
          const n = paint.counts?.get(e.key) ?? 0;
          return n > 0 ? changedWord(n) : null;
        },
        paintVersion: paint.key,
        onlyLens: { available: paint.leavesOut, keep: (e) => isType(e) && lensShows(p.states, indexOf(e.target)), version: paint.key },
        onlyChanged: { available: paint.changed !== null && paint.changed.size > 0, keep: (e) => isType(e) && paint.changed!.has(e.target!), version: paint.key },
        views,
        view: structureView,
        filterNote: membersFilterNote(detailsById.size),
        reading,
        memberWords: (mm) => memberTitle(mm, true),
        // The symbol of a type from its details when they are there (record, struct), else from its roof.
        typeLook: (e) => {
          const d = detailsOf(e.target ?? undefined);
          if (d) return { icon: typeIcon(d.kind), access: d.access, word: typeKindWord(d.kind) };
          const i = indexOf(e.target);
          const kind = i >= 0 && c.kind[i] === NodeKind.Building ? typeKindOfRoof(c.roof[i]) : null;
          return { icon: typeIcon(kind), access: null, word: kind ? typeKindWord(kind) : null };
        },
        projects: structureProjects(c, source),
        accessWords: accessWord,
      },
      shown,
    );
  };
  /**
   * The context menu of a member: its place in the code, the relations of the member where the model has some, and
   * the question to the agent. Nothing of the building's card: those act on the type, not on the member.
   */
  const openMemberMenu = (typeId: string, memberId: string, anchor: HTMLElement) => {
    const d = detailsOf(typeId);
    const member = d?.members.find((x) => x.id === memberId);
    if (!d || !member) return;
    const words = memberMenuWords();
    const name = memberLabel(member.name, member.kind, typeSimpleName(typeId));
    const items: { label: string; hint?: string; onPick(): void }[] = [{ label: words.showCode, onPick: () => pickMember(typeId, memberId, true) }];
    if ((member.callers ?? 0) + (member.callees ?? 0) > 0) {
      items.push({
        label: words.relations,
        onPick: () => {
          // The arcs of the lens Relations start at the floor being read.
          if (app.scene.lens !== "relations") setLens("relations");
          pickMember(typeId, memberId, true);
        },
      });
    }
    if (!lacks("agent")) {
      items.push({
        label: askLabel(),
        onPick: () => {
          const i = app.indexOf(typeId);
          const text = askText(`${d.qualifiedName}.${name}`, memberAskKind(member.kind), i === undefined ? "" : whereOf(i));
          void openQuestion(text, anchor);
        },
      });
    }
    openMenu(doc, anchor.isConnected ? anchor : structurePanel.root, items, memberMenuLabel(name));
  };
  /**
   * The context menu of an entry: fly there, a bookmark, and the actions of the selection card for it (the city has no
   * menu of its own; the card is where its actions are). The entry is selected first, without a flight; a type waits a
   * moment for its details, which the card's actions need. Where the card makes way for the panel (a narrow window),
   * the panel closes and the focus goes to the card's actions.
   */
  const openStructureMenu = (target: string, anchor: HTMLElement) => {
    const i = app.indexOf(target);
    const c = city();
    if (i === undefined || !c) return;
    if (app.scene.select.length !== 1 || app.scene.select[0] !== target) app.select(i);
    const actionsSelector = "#card .card-actions button, #card .understood-buttons button";
    const show = () => {
      // Selecting wrote the rows anew: the row of the entry now, else the box of the tree.
      const at = structurePanel.rowOf(target) ?? (anchor.isConnected ? anchor : structurePanel.root);
      if (card.hidden && i !== 0) {
        setPanel(null);
        card.querySelector<HTMLElement>(".card-actions button")?.focus();
        say(structureOnCard(app.labelOf(i)));
        return;
      }
      const words = structureMenuWords();
      const items: { label: string; hint?: string; onPick(): void }[] = [{ label: words.flyThere, onPick: () => go(i) }];
      if (!lacks("save") && c.stage === "full") items.push({ label: words.bookmark, onPick: () => openBookmarkForm() });
      for (const b of card.querySelectorAll<HTMLButtonElement>(actionsSelector)) {
        const label = b.textContent ?? "";
        if (label === "" || b.disabled) continue;
        items.push({
          label,
          ...(b.title ? { hint: b.title } : {}),
          // The card may have been written anew meanwhile: the button of the same name now, else the one seen.
          onPick: () => ([...card.querySelectorAll<HTMLButtonElement>(actionsSelector)].find((x) => x.textContent === label) ?? b).click(),
        });
      }
      openMenu(doc, at, items, structureMenuLabel(app.labelOf(i)));
    };
    if (c.kind[i] !== NodeKind.Building || detailsOf(target)) return show();
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      off();
      show();
    };
    const off = app.subscribe((e) => {
      if (e.type === "details" && e.details?.id === target) queueMicrotask(finish);
    });
    setTimeout(finish, 1500);
  };

  // --- cockpit: bar of areas, one panel, the free rectangle ---------------------------------------------------

  const top = $("top");
  const rail = $("rail");
  const panelBox = $("panel");
  const panelTitle = $("panel-title");
  const panelBody = $("panel-body");
  const panelPin = $<HTMLButtonElement>("panel-pin");
  const codeBox = $("code");
  const lensChip = $<HTMLButtonElement>("lens-chip");
  const announce = $("announce");
  // Upkeep comes with the city chronicle: a server that keeps the visits of the solution shown.
  const areaList = () => areas(app.agent, { upkeep: app.chronicle !== null });
  const areaName = (id: ViewPanelId) => areaList().find((a) => a.id === id)?.name ?? id;
  const railButtons = new Map<ViewPanelId, HTMLButtonElement>();
  let railFor = "";
  /** The button of the bar that takes the Tab stop (roving tabindex). */
  let railCurrent: HTMLElement | null = null;
  const bodies: Record<ViewPanelId, HTMLElement> = {
    lenses: h(doc, "div"),
    places: h(doc, "div"),
    list: listBody,
    tours: h(doc, "div"),
    agent: h(doc, "div"),
    settings: h(doc, "div"),
    upkeep: h(doc, "div"),
    structure: structurePanel.root,
  };
  for (const body of Object.values(bodies)) {
    body.hidden = true;
    panelBody.append(body);
  }
  const panelKeys = new Map<ViewPanelId, string>();

  const SVG = "http://www.w3.org/2000/svg";
  const icon = (id: ViewPanelId) => {
    const svg = doc.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    for (const shape of AREA_ICONS[id]) {
      if ("path" in shape) {
        const p = doc.createElementNS(SVG, "path");
        p.setAttribute("d", shape.path);
        svg.append(p);
      } else {
        const c = doc.createElementNS(SVG, "circle");
        c.setAttribute("cx", String(shape.circle[0]));
        c.setAttribute("cy", String(shape.circle[1]));
        c.setAttribute("r", String(shape.circle[2]));
        svg.append(c);
      }
    }
    return svg;
  };

  /** Lays out the zones: the panel and the code take room, the city gets the rest (`--city-*`). */
  function layoutZones() {
    const win = doc.defaultView;
    // The visible part of the window, unzoomed. Not `innerWidth`: on a phone the layout viewport widens to content
    // that is too wide, and a city laid out for a wider window would keep it that wide.
    const vv = win?.visualViewport;
    const width = vv ? Math.round(vv.width * vv.scale) : (win?.innerWidth ?? 1280);
    const height = vv ? Math.round(vv.height * vv.scale) : (win?.innerHeight ?? 800);
    const dragged = parseInt(doc.documentElement.style.getPropertyValue("--code-width"), 10);
    const laid = zones({ width, height, panel: cockpit.panel !== null, panelWidth, code: code.isOpen, codeWidth: dragged > 0 ? dragged : null });
    // Presenting a tour, the city takes the whole window; the bars stay laid out underneath, out of sight.
    const z: Zones = presenting ? { ...laid, city: { left: 0, top: 0, width, height } } : laid;
    // The code panel or a panel opened or closed and the city got another room: what was framed and is covered
    // afterwards glides back into view (`keepFramed`). Measured now, while canvas and panels are as they were; checked
    // once the canvas has its new size. A window that is only resized, or a code column dragged wider, moves nothing.
    const room = { code: code.isOpen, panel: cockpit.panel !== null };
    const before = zonesNow?.city;
    const toggled = roomNow !== null && (roomNow.code !== room.code || roomNow.panel !== room.panel);
    roomNow = room;
    if (toggled && before && !presenting && (before.width !== z.city.width || before.height !== z.city.height || before.left !== z.city.left || before.top !== z.city.top)) {
      const framed = app.framedNow();
      const token = ++reframeToken;
      if (framed) requestAnimationFrame(() => requestAnimationFrame(() => token === reframeToken && app.keepFramed(framed)));
    }
    zonesNow = z;
    layout = z.layout;
    const body = doc.body;
    body.dataset.layout = z.layout;
    body.classList.toggle("panel-open", cockpit.panel !== null);
    body.classList.toggle("code-below", z.codeBelow);
    // In a narrow window the panel has the sheet; the code waits underneath until it closes.
    codeBox.style.visibility = code.isOpen && !z.code ? "hidden" : "";
    const style = doc.documentElement.style;
    style.setProperty("--city-l", `${z.city.left}px`);
    style.setProperty("--city-t", `${z.city.top}px`);
    style.setProperty("--city-w", `${z.city.width}px`);
    style.setProperty("--city-h", `${z.city.height}px`);
    style.setProperty("--city-r", `${width - z.city.left - z.city.width}px`);
    style.setProperty("--city-b", `${height - z.city.top - z.city.height}px`);
    const place = (el: HTMLElement, r: Zones["panel"]) => {
      if (!r) return;
      el.style.left = `${r.left}px`;
      el.style.top = `${r.top}px`;
      el.style.width = `${r.width}px`;
      el.style.height = `${r.height}px`;
    };
    place(panelBox, z.panel);
    place(codeBox, z.code);
  }

  /** Opens a panel (null: closes it). `byUser`: the user did it, which counts as activity; else the agent asked. */
  function setPanel(next: ViewPanelId | null, byUser = true) {
    const before = cockpit.panel;
    if (next) cockpit.open(next);
    else cockpit.close();
    panelChanged(before, byUser);
  }
  function panelChanged(before: ViewPanelId | null, byUser: boolean) {
    const now = cockpit.panel;
    if (now === before) return;
    if (now) {
      panelKeys.delete(now);
      panelBody.scrollTop = 0;
      const b = railButtons.get(now);
      if (b) railCurrent = b;
      if (!before) {
        panelBox.classList.remove("opening");
        void panelBox.offsetWidth;
        panelBox.classList.add("opening");
      }
    }
    // Focus inside a panel that closed goes back to its symbol in the bar.
    const focusInPanel = panelBox.contains(doc.activeElement);
    app.notePanel(now, byUser);
    refresh();
    if (focusInPanel && !now && before) railButtons.get(before)?.focus();
  }
  /** Opens `id`, or closes it if open; null: the last panel (`P`). */
  function togglePanel(id: ViewPanelId | null, byUser = true) {
    if (id === null) return setPanel(cockpit.panel ? null : cockpit.last, byUser);
    setPanel(cockpit.panel === id ? null : id, byUser);
  }
  function openPanel(id: ViewPanelId) {
    setPanel(id);
  }
  const closePanel = () => setPanel(null);
  $("panel-close").onclick = closePanel;
  panelPin.onclick = () => {
    cockpit.pinned = !cockpit.pinned;
    panelPin.setAttribute("aria-pressed", String(cockpit.pinned));
    // A pinned panel keeps the card beside it in a medium window; an unpinned one may make it wait (`cardYields`).
    renderCard();
  };
  lensChip.onclick = () => togglePanel("lenses");

  // The panel can be dragged wider, for a long list.
  const grip = $("panel-grip");
  grip.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) => {
      panelWidth = panelWidthFor(layout, doc.defaultView?.innerWidth ?? 1280, m.clientX - RAIL_WIDTH);
      layoutZones();
      renderMap();
    };
    const up = () => {
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
      if (panelWidth) prefs.setItem(PANEL_WIDTH_COOKIE, String(panelWidth));
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
  });
  // And with the keys (V9d): the grip is a separator, ← and → move it, the width is kept as after a drag.
  widthSplitter(grip, {
    name: "panel",
    controls: "panel",
    pane: "before",
    range: () => panelWidthRange(layout, doc.defaultView?.innerWidth ?? 1280, panelWidth),
    set: (width) => {
      panelWidth = width;
      layoutZones();
      renderMap();
      prefs.setItem(PANEL_WIDTH_COOKIE, String(width));
    },
  });

  const renderRail = () => {
    const list = areaList();
    const key = `${list.map((a) => `${a.id}:${a.name}`).join("|")}|${layout}`;
    if (key !== railFor) {
      railFor = key;
      rail.textContent = "";
      railButtons.clear();
      rail.setAttribute("aria-orientation", layout === "narrow" ? "horizontal" : "vertical");
      for (const a of list) {
        if (a.foot) rail.append(h(doc, "span", { cls: "gap", attrs: { "aria-hidden": "true" } }), appearanceButton);
        const b = button(doc, "", () => togglePanel(a.id), { title: a.title, attrs: { "aria-label": a.title, "aria-controls": "panel", "aria-expanded": "false" } });
        b.append(icon(a.id), h(doc, "span", { cls: "name", text: a.name, attrs: { "aria-hidden": "true" } }));
        railButtons.set(a.id, b);
        rail.append(b);
      }
      if (railCurrent && !rail.contains(railCurrent)) railCurrent = null;
    }
    const station = app.firstStart.caption;
    const counts = badges({
      listRows: city()?.stage === "full" ? listRowCount() : null,
      // A tour of the agent or from a file counts its stations; else the first flight while it runs.
      tour: tourBadge(app.tour) ?? (station ? { step: station.step, of: station.of } : null),
      marks: app.scene.marks.length,
      suggestion: app.pendingSuggestion,
      orders: app.orders.orders.filter(isOpenOrder).length + suggestedDrafts(app.proposals.list) + app.proposals.list.filter((p) => p.state === "ordered" || p.state === "deviates").length,
      todos: todoCounts(app.todos).open,
      upkeep: chronicleUnseen(),
    });
    for (const [id, b] of railButtons) {
      b.setAttribute("aria-expanded", String(cockpit.panel === id));
      const badge = counts[id];
      let el = b.querySelector<HTMLElement>(".badge");
      if (!badge) el?.remove();
      else {
        if (!el) {
          el = h(doc, "span", { attrs: { "aria-hidden": "true" } });
          b.append(el);
        }
        el.className = badge.agent ? "badge agent" : "badge";
        el.textContent = badge.text;
      }
    }
    const current = railCurrent ?? railButtons.values().next().value ?? null;
    for (const b of rail.querySelectorAll<HTMLElement>("button")) b.tabIndex = b === current ? 0 : -1;
  };
  rail.addEventListener("focusin", (e) => {
    if (e.target instanceof HTMLButtonElement) {
      railCurrent = e.target;
      for (const b of rail.querySelectorAll<HTMLElement>("button")) b.tabIndex = b === railCurrent ? 0 : -1;
    }
  });
  // The arrow keys move inside the bar; the keys stay out of the city (driving, Home).
  rail.addEventListener("keydown", (e) => {
    // Only the buttons on screen: the narrow bar hides the appearance button, which would trap the focus.
    const all = [...rail.querySelectorAll<HTMLButtonElement>("button")];
    const shown = all.filter((b) => b.getClientRects().length > 0);
    const buttons = shown.length > 0 ? shown : all;
    const at = buttons.indexOf(doc.activeElement as HTMLButtonElement);
    if (at < 0) return;
    const next = railKey(e.key, at, buttons.length, layout);
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    buttons[next]!.focus();
  });

  let chipLens: Lens | null = null;
  let chipMetric: string | null = null;
  const renderLensChip = () => {
    const info = lensInfo(app.scene.lens);
    // A lens with a metric names it: "Complexity · lines", "Layers · by role".
    const metric = app.metric;
    const name = app.scene.lens === "complexity" && metric ? complexityChipName(shownMetric(city(), metric)) : app.scene.lens === "hotspots" ? hotspotsChipName(shownHotspotMetric(city(), metric)) : app.scene.lens === "layers" && metric === "role" ? layersRoleChipName() : info.name;
    lensChip.querySelector(".name")!.textContent = name;
    // The lens Changes since the last visit asks its own question; a long question has a short form for the chip.
    const question = app.scene.lens === "changes" && app.changesFilter.visit ? w("sinceVisitQuestion") : info.question;
    lensChip.querySelector(".question")!.textContent = app.scene.lens === "changes" && app.changesFilter.visit ? question : (info.chip ?? info.question);
    lensChip.title = w("chipTitle", { name: info.name, question });
    lensChip.setAttribute("aria-label", w("chipLabel", { name: info.name, question }));
    if (app.understoodShown) {
      const words = understoodWords();
      lensChip.querySelector(".name")!.textContent = words.chip;
      lensChip.querySelector(".question")!.textContent = words.chipQuestion;
      lensChip.title = w("chipTitle", { name: words.chip, question: words.chipQuestion });
      lensChip.setAttribute("aria-label", w("chipLabel", { name: words.chip, question: words.chipQuestion }));
    }
    lensChip.setAttribute("aria-expanded", String(panelOpen("lenses")));
    // A change of lens is announced.
    if (chipLens !== null && chipLens !== app.scene.lens) announce.textContent = w("announceLens", { name, question: info.question });
    else if (chipMetric !== null && chipLens === app.scene.lens && chipMetric !== (metric ?? "")) announce.textContent = w("announceMetric", { name });
    chipLens = app.scene.lens;
    chipMetric = metric ?? "";
  };
  /**
   * The question of the lens chip gives way before the path is cut, the parts before the current place before its
   * name (`ui/place-bar-fit.ts`): one step after another, measured after each. Only when the bar's
   * words or the window changed; a narrow window never shows the question and shows the current place alone (its CSS).
   */
  let chipFitFor = "";
  const fitTopBar = () => {
    const shown = [...top.children].map((el) => ((el as HTMLElement).hidden ? "0" : "1")).join("");
    const key = `${layout}|${win.innerWidth}|${shown}|${top.textContent}`;
    if (key === chipFitFor) return;
    chipFitFor = key;
    lensChip.classList.remove("no-question");
    path.classList.remove("squeeze-parts", "squeeze");
    if (layout === "narrow") return;
    const widths = (el: HTMLElement) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth });
    fitPlaceBar(
      () => ({ path: widths(path), bar: widths(top) }),
      (step) => (step === "question" ? lensChip.classList.add("no-question") : path.classList.add(step === "parts" ? "squeeze-parts" : "squeeze")),
    );
  };

  /** Rebuilds a panel body; the focus stays on the same control if it was inside. */
  const rebuild = (id: ViewPanelId, key: string, build: (body: HTMLElement) => void) => {
    if (panelKeys.get(id) === key) return;
    panelKeys.set(id, key);
    const body = bodies[id];
    const focusables = () => [...body.querySelectorAll<HTMLElement>("button, [tabindex='0'], input")];
    const focused = focusables().indexOf(doc.activeElement as HTMLElement);
    body.textContent = "";
    build(body);
    if (focused >= 0) focusables()[Math.min(focused, focusables().length - 1)]?.focus();
  };
  const section = (body: HTMLElement, title: string) => body.append(h(doc, "h3", { text: title }));
  /** `key`: the key of the item, a hint a touch-only device leaves out; `count`: a number in the same frame, always shown. */
  const item = (title: string, sub: string, onClick: () => void, options: { pressed?: boolean; key?: string; count?: string; hint?: string } = {}) => {
    const b = button(doc, "", onClick, { cls: "item", title: options.hint ?? `${title}${sub ? `: ${sub}` : ""}`, ...(options.pressed !== undefined ? { attrs: { "aria-pressed": String(options.pressed) } } : {}) });
    b.append(h(doc, "span", { cls: "t" }, h(doc, "b", { text: title }), sub ? h(doc, "span", { text: sub }) : null));
    if (options.key) b.append(h(doc, "kbd", { text: options.key }));
    if (options.count) b.append(h(doc, "kbd", { cls: "count", text: options.count }));
    return b;
  };
  const para = (text: string, cls = "muted") => h(doc, "p", { cls, text });
  /**
   * Sentences under a label as a real list (`<ul>`, one item per sentence): a screen reader says
   * how many there are, a long sentence wraps under itself and not under its bullet, and the bullet is no character in
   * the text. A group named by `name` (the label when not given). Text only by `textContent`.
   */
  const sentenceBox = (cls: string, label: string, sentences: readonly string[], name = label): HTMLElement => {
    const list = h(doc, "ul", { cls: "plist" });
    for (const text of sentences) list.append(h(doc, "li", { text }));
    return h(doc, "div", { cls, attrs: { role: "group", "aria-label": name } }, h(doc, "span", { cls: "plabel", text: label }), list);
  };
  const radios = (label: string, options: { text: string; on: boolean; title?: string; disabled?: boolean; pick: () => void }[]) => {
    const group = h(doc, "div", { cls: "opts", attrs: { role: "radiogroup", "aria-label": label } });
    for (const o of options) {
      const b = button(doc, o.text, o.pick, { ...(o.title ? { title: o.title } : {}), attrs: { role: "radio", "aria-checked": String(o.on) } });
      if (o.disabled) b.disabled = true;
      group.append(b);
    }
    return group;
  };

  /** One switch of a part on request; `changed` redraws where it stands. */
  function partSwitch(sw: NonNullable<ReturnType<typeof exportPartsSection>>["switches"][number], changed: () => void): HTMLButtonElement {
    const b = button(doc, `${sw.label}: ${partStateWord(sw)}`, () => {
      if (app.codeFacts.setPart(sw.part, !sw.on)) changed();
    }, { title: sw.title, attrs: { role: "checkbox", "aria-checked": String(sw.on), "aria-label": sw.label }, ...(sw.waiting ? { cls: "busy" } : {}) });
    b.disabled = sw.disabled;
    return b;
  }

  /** The switches of the parts on request; `only` shows one of them (the lens Health: the compiler). */
  const partsSection = (body: HTMLElement, only?: "testedBy" | "diagnostics" | "insights") => {
    if (lacks("analyse")) {
      if (!only) {
        section(body, exportPartsSection(app.status, app.codeFacts)?.title ?? w("data"));
        body.append(para(bridge.limits!.note("analyse"), "muted"));
      }
      return;
    }
    const s = exportPartsSection(app.status, app.codeFacts);
    if (!s) return;
    if (!only) {
      section(body, s.title);
      body.append(para(s.intro));
    }
    const checks = h(doc, "div", { cls: "opts parts" });
    for (const sw of s.switches.filter((x) => !only || x.part === only)) checks.append(partSwitch(sw, renderPanel));
    if (checks.childElementCount > 0) body.append(checks);
    if (s.note) body.append(para(s.note, "muted"));
  };

  /**
   * The coverage file of the view Coverage: which one is read, a field to name another (an absolute
   * path; a browser cannot hand the server a path), and the way back to the newest under the solution.
   */
  let coverageDraft = "";
  const coverageFileSection = (body: HTMLElement) => {
    const info = app.codeFacts.coverage;
    const t = coverageFileTexts(info, app.codeFacts.coverageAsking);
    section(body, t.label);
    if (lacks("analyse")) return void body.append(para(bridge.limits!.note("analyse"), "muted"));
    if (t.now) body.append(para(t.now, "muted"));
    const field = h(doc, "input", { cls: "todo-text coverage-path", attrs: { type: "text", maxlength: "2000", placeholder: t.placeholder, "aria-label": t.label, spellcheck: "false" } }) as HTMLInputElement;
    field.value = coverageDraft;
    const use = () => {
      const path = field.value.trim();
      if (path.length === 0) return;
      coverageDraft = path;
      app.codeFacts.useCoverage(path);
    };
    field.addEventListener("input", () => (coverageDraft = field.value));
    field.addEventListener("keydown", (e) => {
      if (e.key === "Enter") use();
    });
    body.append(field);
    const opts = h(doc, "div", { cls: "opts" });
    opts.append(button(doc, t.use, use));
    if (info?.named) opts.append(button(doc, t.auto, () => app.codeFacts.useCoverage(null)));
    else opts.append(button(doc, t.again, () => app.codeFacts.useCoverage(undefined)));
    body.append(opts);
  };

  const renderLenses = () => {
    const info = app.relationsInfo;
    const key = `${metricKey()}|${app.layerStyle}|${JSON.stringify(app.scene.focus)}|${JSON.stringify(app.unusedFilter)}|${app.changesVersion}|${app.chronicleVersion}|${JSON.stringify(app.changesFilter)}|${app.scene.lens === "unused" ? app.keptElsewhere.size : 0}|${app.scene.select.length > 0}|${app.scene.lens === "domain" ? `${app.build.on}:${app.scene.select[0] ?? ""}` : ""}|${night()}|${city()?.nodeCount}|${city()?.stage}|${info.mode}|${app.arcs.length}|${app.mapView}|${app.floors?.type ?? ""}|${app.codeFacts.version}|${app.floorKinds}|${JSON.stringify(app.codeFacts.exportParts)}|${app.codeFacts.partAsked("testedBy")}${app.codeFacts.partAsked("diagnostics")}|${app.status.freshness?.running ?? ""}|${app.healthView}|${app.codeFacts.coverageAsking}|${app.tourBuiltins.length}|${app.live.version}|${app.understoodShown}:${app.understood !== null}|${app.scene.lens === "path" ? `${app.walkShown}${lacks("save")}` : ""}`;
    rebuild("lenses", key, (body) => {
      for (const group of lensCatalog(catalogLenses())) {
        section(body, group.title);
        for (const l of group.lenses) body.append(item(l.name, l.question, () => setLens(l.lens), { pressed: app.scene.lens === l.lens, ...(l.key ? { key: l.key } : {}) }));
        // "What do I know already?": a switch of the overview, not a lens (`understood.ts`).
        if (app.understood && city()?.stage === "full" && group.lenses.some((l) => l.lens === "overview")) {
          const words = understoodWords();
          const toggle = item(words.switchLabel, words.switchQuestion, () => app.setUnderstoodShown(!app.understoodShown), { pressed: app.understoodShown });
          toggle.classList.add("understood-switch");
          toggle.title = `${words.switchTitle} ${words.switchHint}`;
          body.append(toggle);
        }
      }
      const active = lensInfo(app.scene.lens);
      section(body, w("lensSettings", { name: active.name }));
      if (app.scene.lens === "unused") {
        // The switches of the stage on screen: stage 1 has one, stage 2 the filters of the list.
        const switches = unusedSwitches(city(), app.unusedFilter);
        const checks = h(doc, "div", { cls: "opts" });
        for (const s of switches.filter((x) => x.kind === "check")) checks.append(button(doc, s.label, () => app.setUnusedFilter(s.next), { title: s.title, attrs: { role: "checkbox", "aria-checked": String(s.on) } }));
        body.append(checks);
        const levels = switches.filter((x) => x.kind === "choice");
        if (levels.length > 0) body.append(radios(w("level"), levels.map((s) => ({ text: s.label, on: s.on, title: s.title, pick: () => app.setUnusedFilter(s.next) }))));
        for (const text of unusedNotes(city(), app.keptElsewhere)) body.append(para(text));
        // The limits of the analysis in the provider's words: short, the whole text behind a disclosure.
        const limits = unusedLimits(city());
        if (limits) {
          const fold = h(doc, "details", { cls: "limits" }, h(doc, "summary", { text: limits.summary, title: limits.title }));
          for (const sentence of limits.sentences) fold.append(h(doc, "p", { text: sentence, attrs: { lang: "en" } }));
          body.append(fold);
        }
      } else if (noChanges() && app.scene.lens === "changes") {
        body.append(para(bridge.limits!.note("analyse")));
      } else if (app.scene.lens === "changes") {
        const checks = h(doc, "div", { cls: "opts" });
        for (const s of changesSwitches(app.changesFilter)) checks.append(button(doc, s.label, () => app.setChangesFilter(s.next), { title: s.title, attrs: { role: "checkbox", "aria-checked": String(s.on) } }));
        if (app.changes) body.append(checks);
        const since = changesBasisChoice(app.changesFilter, app.visitBasis);
        body.append(h(doc, "div", { cls: "muted label", text: since.label }), radios(since.label, since.options.map((o) => ({ text: o.text, on: o.on, title: o.title, ...(o.disabled ? { disabled: true } : {}), pick: () => app.setChangesFilter(o.next) }))));
        // Without a chronicle the second choice is off; the reason stands under it.
        const off = since.options.find((o) => o.disabled);
        if (off) body.append(para(off.title));
        for (const text of changesNotes(city(), app.changes, app.changesPending, app.changesFilter, app.visitBasis)) body.append(para(text));
        // The changed places of the branch by risk, asked of the provider on request.
        const review = reviewSection(doc, app.live, {
          open: (row) => (row.memberId ? goToMember(row.typeId, row.memberId) : showBuildings([row.typeId])),
          show: showBuildings,
          startTour,
          tours: app.tourBuiltins,
        });
        if (review) body.append(review);
      } else if (app.scene.lens === "complexity") {
        // The metric: every one of core, those the package does not carry greyed out with the reason.
        const options = metricOptions(city(), shownMetric(city(), app.scene.metric));
        const group = h(doc, "div", { cls: "opts metrics", attrs: { role: "radiogroup", "aria-label": w("colourBy") } });
        for (const o of options) {
          const b = button(doc, o.label, () => app.setMetric(o.metric), { title: o.title, attrs: { role: "radio", "aria-checked": String(o.on) } });
          if (!o.available) {
            b.disabled = true;
            b.append(h(doc, "span", { cls: "why", text: o.reason ?? "" }));
          }
          group.append(b);
        }
        body.append(h(doc, "div", { cls: "muted label", text: w("colourBy") }), group);
      } else if (app.scene.lens === "hotspots") {
        // The complexity weighed against the changes: the metrics of Complexity that say how hard a type is to change.
        const options = hotspotMetricOptions(city(), shownHotspotMetric(city(), app.scene.metric));
        const group = h(doc, "div", { cls: "opts metrics", attrs: { role: "radiogroup", "aria-label": w("complexityBy") } });
        for (const o of options) {
          const b = button(doc, o.label, () => app.setMetric(o.metric), { title: o.title, attrs: { role: "radio", "aria-checked": String(o.on) } });
          if (!o.available) {
            b.disabled = true;
            b.append(h(doc, "span", { cls: "why", text: o.reason ?? "" }));
          }
          group.append(b);
        }
        body.append(h(doc, "div", { cls: "muted label", text: w("complexityAgainst") }), group);
        // Without a history the city stays in daylight: the sentence why, and the way to the complexity alone.
        const why = historySentence(app.hotspotHistory);
        if (why) body.append(para(why), h(doc, "div", { cls: "opts" }, button(doc, w("complexityAlone"), () => setLens("complexity"), { title: w("complexityAloneHint") })));
      } else if (app.scene.lens === "layers") {
        const options = layerOptions(city(), shownLayerMetric(app.scene.metric));
        const group = h(doc, "div", { cls: "opts metrics", attrs: { role: "radiogroup", "aria-label": w("colourBy") } });
        for (const o of options) {
          const b = button(doc, o.label, () => app.setMetric(o.metric), { title: o.title, attrs: { role: "radio", "aria-checked": String(o.on) } });
          if (!o.available) b.disabled = true;
          group.append(b);
        }
        body.append(group);
        if (shownLayerMetric(app.scene.metric) === "layer" && hasInfrastructure(city())) {
          const li = layerStyleLensItem(app.layerStyle, layerUndirectedOf(city()));
          body.append(item(li.title, li.sub, openLayerStyle));
        }
      } else if (app.scene.lens === "impact") {
        // The kinds of the focus count for the impact too; tests and the uncertain ones can be hidden.
        body.append(focusSettings(true));
        const fi = app.impactFilter;
        const checks = h(doc, "div", { cls: "opts" });
        checks.append(
          button(doc, w("showTests"), () => app.setImpactFilter({ ...fi, tests: !fi.tests }), { title: w("showTestsHint"), attrs: { role: "checkbox", "aria-checked": String(fi.tests) } }),
          button(doc, w("showUncertain"), () => app.setImpactFilter({ ...fi, uncertain: !fi.uncertain }), { title: w("showUncertainHint"), attrs: { role: "checkbox", "aria-checked": String(fi.uncertain) } }),
        );
        body.append(checks);
        if (app.scene.select.length === 0) body.append(para(w("impactSelect")));
      } else if (app.scene.lens === "architecture") {
        const checks = h(doc, "div", { cls: "opts" });
        for (const sw of architectureSwitches(app.architecture, app.architectureFilter)) checks.append(button(doc, sw.label, () => app.setArchitectureFilter(sw.next), { title: sw.title, attrs: { role: "checkbox", "aria-checked": String(sw.on) } }));
        body.append(checks);
        if (hasInfrastructure(city())) {
          const li = layerStyleLensItem(app.layerStyle, layerUndirectedOf(city()));
          body.append(item(li.title, li.sub, openLayerStyle));
        }
      } else if (app.scene.lens === "path") {
        // The question, the way in front, the kinds of relations followed, and the walk along the way.
        const r = app.pathAnswer;
        for (const [ci, choice] of pathChoices(city(), app.scene.select, r, app.pathView).entries()) {
          body.append(h(doc, "div", { cls: "muted label", text: ci === 1 ? w("wayInFront") : w("question") }), radios(choice.label, choice.options.map((o) => ({ text: o.text, on: o.on, title: o.title, pick: () => pathAction(o.pick) }))));
        }
        body.append(focusSettings(true));
        if (shownWays(r).some((s) => s.way.stations.length >= 2)) {
          const opts = h(doc, "div", { cls: "opts" }, button(doc, w("walkPath"), () => pathAction({ walk: true }), { title: w("walkPathHint") }));
          // A walk that plays (or just ended) can become the user's own tour: the panel Tours
          // takes it over and opens the editor; it names a tour there that would be lost first.
          if (app.walkShown && !lacks("save")) {
            // The panel Tours shows how it goes on (taking over, a warning, the editor).
            opts.append(button(doc, nw("takeWalk"), () => {
              setPanel("tours");
              void tourNew.takeWalk();
            }, { title: nw("takeWalkHint") }));
          }
          body.append(opts);
        }
        if (app.scene.select.length === 0) body.append(para(w("pathNoSelection", { gate: QUESTION_WORDS.gate.title })));
      } else if (app.scene.lens === "relations") {
        body.append(focusSettings());
        if (app.scene.select.length === 0) body.append(para(w("relationsSelect")));
      } else if (app.scene.lens === "health") {
        // Two lists of one question: the compiler or the refactor list; the compiler on request.
        const choices = healthChoices(app.factInput, app.healthView);
        body.append(radios(w("healthShows"), choices.map((c) => ({ text: c.label, on: c.on, title: c.title, pick: () => app.setHealthView(c.view) }))));
        if (app.healthView === "coverage") coverageFileSection(body);
        else if (app.healthView === "findings") partsSection(body, "insights");
        else partsSection(body, "diagnostics");
        // The compiler on request, beside the one of the analysis.
        const compile = app.healthView === "compiler" ? compileNow(doc, app.live) : null;
        if (compile) body.append(compile);
        // The built-in tour of this question, when the server can make it.
        if (app.tourBuiltins.some((b) => b.name === REPAIR_TOUR_NAME)) {
          body.append(h(doc, "div", { cls: "opts" }, button(doc, w("repairTourButton"), () => startTour(REPAIR_TOUR_NAME), { title: w("repairTourHint") })));
        }
      } else if (app.scene.lens === "domain") {
        body.append(para(w("domainHowTo")));
        // The button leads to the field of the district: the selected one, or the district of the
        // selected building; with a district or city selected in the build mode its card has the field already.
        const c = city();
        const at = app.scene.select[0] !== undefined ? app.indexOf(app.scene.select[0]) : undefined;
        const placeSelected = c !== null && at !== undefined && domainFieldNode(c, at) === at;
        if (app.build.on && placeSelected) body.append(para(w("domainInBuild")));
        else if (lacks("analyse")) body.append(para(bridge.limits!.note("analyse"), "muted"));
        else body.append(h(doc, "div", { cls: "opts" }, button(doc, w("domainOpenBuild"), openDomainField, { title: w("domainInBuild") })));
      } else if (app.scene.lens === "security") {
        // Two sights: the entrances, and the HTTP routes as signs.
        if (app.codeFacts.facts?.routes !== undefined) body.append(radios(w("securityShows"), securityChoices(app.factInput, app.scene.metric).map((c) => ({ text: c.label, on: c.on, title: c.title, pick: () => app.setMetric(c.metric) }))));
        body.append(para(securitySightOf(app.scene.metric) === "routes" ? routesHowTo() : securityHowTo(app.factInput)));
      } else if (app.scene.lens === "effects") {
        const choices = effectChoices(app.factInput, app.scene.metric);
        if (choices.length > 0) body.append(radios(w("effectsShows"), choices.map((c) => ({ text: c.label, on: c.on, title: c.label, pick: () => app.setMetric(c.metric) }))));
        body.append(para(effectsHowTo()));
      } else if (app.scene.lens === "wiring") {
        body.append(radios(w("wiringShows"), wiringChoices(app.factInput, app.scene.metric).map((c) => ({ text: c.label, on: c.on, title: c.title, pick: () => app.setMetric(c.metric) }))));
        body.append(para(wiringHowTo(app.scene.metric)));
      } else body.append(para(w("noSettings")));
      // The floors by kind of method: wherever the floors of the opened building show their visibility.
      if (hasKinds(app.openTypeDetails) && !isFactLens(app.scene.lens)) {
        const t = kindsToggleText();
        body.append(h(doc, "div", { cls: "opts" }, button(doc, t.label, () => app.setFloorKinds(!app.floorKinds), { title: t.title, attrs: { role: "checkbox", "aria-checked": String(app.floorKinds) } })));
      }
      section(body, w("legend"));
      legendSection.textContent = "";
      renderKeyContent(legendSection);
      body.append(legendSection);
    });
  };

  const renderPlaces = () => {
    const key = `${app.constructionVersion}:${constructionTick}:${siteFilter}|${JSON.stringify(app.todos)}|${todoFilter}|${todoShowDone}|${app.agent}|${app.bookmarks.map((b) => `${b.name}:${b.select.join(",")}:${b.lens}`).join("|")}|${history.size}|${history.position}|${app.mapView}|${minimapWanted}|${city()?.stage}|${city()?.nodeCount}`;
    rebuild("places", key, (body) => {
      // Buildings under construction since the last commit: the list of sites, most recent first.
      const head = city()?.stage === "full" ? constructionSummary(app.construction) : null;
      if (head) {
        section(body, w("underConstruction"));
        body.append(para(head));
        // A repository whose own configuration keeps Git from being called: why the sites count by file time.
        const refused = constructionRefusedText(app.construction);
        if (refused) body.append(para(refused, "note"));
        const counts = constructionCounts(app.construction);
        if (siteFilter !== "all" && counts[siteFilter] === 0) siteFilter = "all";
        const chips = h(doc, "div", { cls: "opts", attrs: { role: "radiogroup", "aria-label": w("siteKind") } });
        const chip = (k: ConstructionFilter, text: string) =>
          chips.append(button(doc, text, () => {
            siteFilter = k;
            renderPlaces();
          }, { attrs: { role: "radio", "aria-checked": String(siteFilter === k) } }));
        chip("all", w("allCount", { count: counts.all }));
        for (const k of ["renovation", "new", "demolition", "file"] as ConstructionKind[]) if (counts[k] > 0) chip(k, `${CONSTRUCTION_WORDS[k]} ${formatNumber(counts[k])}`);
        body.append(chips);
        const list = constructionRows(city(), app.construction, (id) => app.indexOf(id), siteFilter, Date.now());
        for (const r of list.rows) {
          body.append(item(r.title, r.detail, () => {
            if (r.index === null) return say(r.id ? w("notInCity", { name: r.title }) : w("noDistrictYet", { name: r.title }));
            go(r.index);
          }, { hint: r.kind === "file" ? w("siteFileHint") : app.construction?.since === "load" ? w("siteSinceLoad", { kind: CONSTRUCTION_WORDS[r.kind] }) : w("siteSinceCommit", { kind: CONSTRUCTION_WORDS[r.kind] }) }));
        }
        if (list.more > 0) body.append(para(w("andMoreDots", { count: list.more })));
      }
      section(body, w("todoSection"));
      const counts = todoCounts(app.todos);
      if (lacks("save")) body.append(para(bridge.limits!.note("save"), "muted"));
      else if (app.todos.length === 0) body.append(para(w("todoEmpty")));
      else {
        if (todoFilter && counts.byKind[todoFilter] === 0 && !todoShowDone) todoFilter = null;
        const chips = h(doc, "div", { cls: "opts", attrs: { role: "radiogroup", "aria-label": w("todoKind") } });
        const chip = (k: TodoKind | null, text: string) =>
          chips.append(button(doc, text, () => {
            todoFilter = k;
            renderPlaces();
          }, { attrs: { role: "radio", "aria-checked": String(todoFilter === k) } }));
        chip(null, w("allCount", { count: counts.open }));
        for (const k of TODO_KINDS) if (counts.byKind[k] > 0 || todoFilter === k) chip(k, `${TODO_KIND_NAMES[k]} ${counts.byKind[k]}`);
        body.append(chips);
        const rows = todoRows(app.todos, (id) => app.indexOf(id) !== undefined, { kind: todoFilter, done: todoShowDone });
        if (rows.length === 0) body.append(para(counts.open === 0 ? w("allDone") : w("noOpenKind")));
        for (const r of rows) {
          const t = r.item;
          const what = t.done ? w("openAgain") : w("tickOff");
          const tick = button(doc, t.done ? "☑" : "☐", () => app.setTodoDone(t.id, !t.done), { cls: "remove tick", title: what, attrs: { role: "checkbox", "aria-checked": String(t.done), "aria-label": `${what}: ${r.title}` } });
          tick.style.color = TODO_COLORS[t.kind];
          const open = item(r.title, r.detail, () => {
            if (app.indexOf(t.target) === undefined) return say(w("notInModel", { name: t.name }));
            goTo(t.target);
          }, { hint: todoRequest(t) });
          const remove = button(doc, "×", () => {
            app.deleteTodo(t.id);
            say(w("todoDeletedName", { name: r.title }));
          }, { cls: "remove", title: w("delete"), attrs: { "aria-label": w("deleteName", { name: r.title }) } });
          body.append(h(doc, "div", { cls: `row-item todo${t.done ? " done" : ""}` }, tick, open, remove));
        }
        const acts = h(doc, "div", { cls: "acts" });
        if (counts.done > 0) acts.append(button(doc, todoShowDone ? w("hideDone") : w("showDone", { count: counts.done }), () => {
          todoShowDone = !todoShowDone;
          renderPlaces();
        }, { attrs: { "aria-pressed": String(todoShowDone) } }));
        if (counts.open > 0) acts.append(button(doc, w("copySentence"), () => void copyText(todoListSentence(), w("sentenceCopiedShort")), { title: w("forAgent", { agent: agentName(), text: todoListSentence() }) }));
        body.append(acts);
      }
      section(body, w("bookmarks"));
      if (lacks("save")) body.append(para(bridge.limits!.note("save"), "muted"));
      else if (app.bookmarks.length === 0) body.append(para(w("noBookmarks")));
      for (const b of app.bookmarks) {
        const remove = button(doc, "×", () => {
          app.deleteBookmark(b.name);
          say(w("bookmarkDeleted", { name: b.name }));
        }, { cls: "remove", title: w("cmdUnbookmark", { name: b.name }), attrs: { "aria-label": w("cmdUnbookmark", { name: b.name }) } });
        body.append(h(doc, "div", { cls: "row-item" }, item(`★ ${b.name}`, describeBookmark(b, labelOfId), () => goBookmark(b.name)), remove));
      }
      if (!lacks("save")) body.append(h(doc, "div", { cls: "acts" }, button(doc, w("saveView"), openBookmarkForm, { title: w("saveViewHint") })));
      section(body, w("recent"));
      const recent = recentViews(history.views, history.position);
      if (recent.length === 0) body.append(para(w("noRecent")));
      for (const r of recent) body.append(item(describeView(r.view, labelOfId), "", () => {
        const v = history.go(r.position);
        if (v) restore(v);
      }));
      section(body, w("map"));
      const map = button(doc, w("cmdMap"), toggleMap, { title: w("mapHint"), attrs: { "aria-pressed": String(app.mapView) } });
      map.disabled = app.map2d !== null;
      map.append(h(doc, "kbd", { text: "M" }));
      const mini = button(doc, w("minimap"), toggleMinimap, { title: w("minimapHint"), attrs: { "aria-pressed": String(minimapWanted) } });
      body.append(h(doc, "div", { cls: "acts" }, map, mini));
      // The postcard: a picture of this city to show, saved in the browser.
      section(body, w("postcard"));
      body.append(para(w("postcardText")));
      const card = button(doc, w("postcardOpen"), () => openPostcard(), { cls: "primary", title: w("postcardHint") });
      card.disabled = city()?.stage !== "full";
      body.append(h(doc, "div", { cls: "acts" }, card));
    });
  };

  // The tour editor of the panel Tours: the tour of the server, edited through `tour.edit`, saved by the user.
  let tourEditing = false;
  /** A saved tour asked to open in the editor whose `tour` message has not arrived yet: the editor stays open for it. */
  let openPending: string | null = null;
  /** The last save sent from this window: tells the refusal of a file changed on disk from others (`diskConflictInBox`). */
  let lastTourSave: { name?: string; overwrite?: boolean } | null = null;
  const tourEditor = new TourEditor(doc, {
    edit: (edit) => app.editTour(edit),
    save: (options) => {
      lastTourSave = { ...(options.name ? { name: options.name } : {}), ...(options.overwrite ? { overwrite: true } : {}) };
      app.saveTour(options);
    },
    sceneNow: () => app.stationSceneNow(),
    files: () => app.tourFiles,
    close: () => {
      tourEditing = false;
      openPending = null;
      renderTours();
    },
    preview: () => playback.control("again"),
    fromWalk: (tour) => tourNew.tookFromWalk(tour),
  }, (() => {
    // Per origin, so per port: forgotten with a new port, but never sent to another server as a cookie would be.
    try {
      return doc.defaultView?.localStorage ?? null;
    } catch {
      return null;
    }
  })());
  /**
   * A save refused because the tour's file changed on disk: the box with the choices stands at the top
   * of the editor; it comes into view and its first choice takes the focus (the save button that was pressed is gone).
   */
  const showTourConflict = () => {
    renderTours();
    const at = () => {
      const box = $("panel-body").querySelector<HTMLElement>(".tour-conflict");
      if (!box || !box.isConnected) return;
      box.scrollIntoView({ block: "start", behavior: "auto" });
      box.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
    };
    (doc.defaultView?.requestAnimationFrame ?? ((f: () => void) => setTimeout(f, 0)))(() => at());
  };
  /**
   * "New tour" at the top of the panel: a request for the agent, or a tour the user composes
   * from views; the composed one is edited and saved in the editor above.
   */
  const tourNew = new TourNew(doc, {
    abilities: () => ({ agent: !lacks("agent"), save: !lacks("save"), city: !!city() }),
    agent: () => app.agent,
    tour: () => app.tour,
    walking: () => app.localTour,
    serverTour: () => app.serverTour,
    walkTour: () => app.walkForTour(),
    endWalk: () => app.endWalk(),
    say: (text) => say(text),
    draft: (anchor) => {
      const i = single();
      const focus = i !== null ? (detailsOf(app.idOf(i))?.qualifiedName ?? app.labelOf(i)) : undefined;
      openQuestion(tourDraftRequest(focus), anchor, draftTitle(app.agent));
    },
    sceneNow: () => app.stationSceneNow(),
    locale: () => locale(),
    edit: (edit) => app.editTour(edit),
    redraw: () => {
      panelKeys.delete("tours");
      renderTours();
    },
  });
  /** Opens the editor on a saved tour: the server makes it the current tour, paused at its first station. */
  let discardArmed: string | null = null;
  const editTourFile = (name: string) => {
    // Unsaved edits of another tour would be lost: the first click says so, a second one opens it anyway.
    const now = app.tour;
    if (now?.edited === "unsaved" && now.file !== name && discardArmed !== name) {
      discardArmed = name;
      return say(ew("unsavedFirst"));
    }
    discardArmed = null;
    tourEditing = true;
    openPending = name;
    app.editTour({ op: "open", file: name });
    renderTours();
  };

  const renderTours = () => {
    const station = app.firstStart.caption;
    const tour = app.tour;
    const snap = playback.snapshot;
    // A walk of this window is no tour of the server: nothing to edit.
    // A saved tour opened while no tour ran keeps the editor open until the server's `tour` message brings it.
    if (app.localTour) openPending = null;
    else if (tour && openPending !== null && tour.file === openPending) openPending = null;
    // The tour this window composed has arrived: the editor opens on it, and comes into view.
    const composed = tourNew.arrived(tour);
    if (composed) {
      tourEditing = true;
      openPending = null;
    }
    if (app.localTour || (!tour && openPending === null)) tourEditing = false;
    const now = tour ? `${tour.id}|${tour.index}|${tour.total}|${tour.stations.length}|${tour.state}|${tour.pausedBy}|${tour.agentAction ?? ""}|${tour.file}|${tour.title}|${tour.origin}|${tour.author ?? ""}|${tour.draftedBy ?? ""}|${tour.edited ?? ""}|${tour.fileChanged ?? ""}|${tour.madeFrom ?? ""}|${snap.dismissed}|${snap.pausedHere}` : "";
    const editing = tour && tourEditing ? tourEditor.key(tour) : "";
    const key = `${station?.step}|${station?.text}|${snap.choice?.lang ?? ""}|${city()?.stage}|${now}|${JSON.stringify(app.tourFiles)}|${JSON.stringify(app.tourFilesBroken)}|${app.agent}|${editing}|${tourNew.key()}|${lacks("agent")}|${lacks("save")}`;
    rebuild("tours", key, (body) => {
      // Always first: a new tour, by the agent or composed here.
      tourNew.render(body, (title) => section(body, title));
      // The tour running now, or the last one.
      if (tour) {
        section(body, tour.state === "ended" ? w("lastTour") : w("now"));
        // A tour composed here and not saved yet is the user's own, not "reviewed by a person".
        const own = composedUnsaved(tour);
        const origin = shownOriginLine(tour, app.agent);
        const box = h(doc, "div", { cls: `pbox${origin.agent ? " agent" : ""}` },
          h(doc, "b", { text: tourTitleIn(tour, snap.choice?.lang) }),
          h(doc, "div", { cls: "muted", text: `${stationCount(tour)} · ${tour.stations[tour.index] ? stationTitleIn(tour.stations[tour.index]!, tour.lang, snap.choice?.lang) : ""}` }),
          h(doc, "div", { cls: origin.agent ? "agent-word" : "muted", text: origin.agent ? `✦ ${origin.text}` : origin.text }),
        );
        const state = stateLine(tour, app.agent, snap.pausedHere);
        if (state) box.append(h(doc, "div", { text: state }));
        body.append(box);
        const acts = h(doc, "div", { cls: "acts" });
        const act = (text: string, a: TourBarAction, title: string) => acts.append(button(doc, text, () => playback.control(a), { title }));
        if (tour.state === "playing" || tour.state === "waiting") act(w("pause"), "pause", w("pauseHint"));
        else if (tour.state === "paused") act(w("resume"), "resume", w("resumeHint"));
        else act(w("playAgain"), "again", w("playAgainHint"));
        if (tour.state !== "ended") act(w("end"), "stop", w("endHint"));
        if (!app.localTour && !tourEditing && !lacks("save")) {
          acts.append(button(doc, ew("editTour"), () => {
            tourEditing = true;
            renderTours();
          }, { title: ew("editTourHint") }));
        }
        body.append(acts);
        // A walk of this window: what it is, and "Take over as your own tour".
        if (app.localTour) tourNew.renderWalk(body);
        // The own file changed on disk: not "saved as" any more. With the editor open its box says it
        // first, with the choices; without, this line says it.
        else if (tour.file && fileChangedLine(tour)) {
          if (!tourEditing) body.append(para(fileChangedLine(tour)!, "note warn"));
        } else if (tour.file) body.append(para(w("tourSavedAs", { file: tour.file })));
        else if (own) body.append(para(nw("own"), "note"));
        else if (tour.origin === "agent") {
          body.append(para(notSavedLine(app.agent)));
          body.append(h(doc, "div", { cls: "acts" }, button(doc, w("copyAskSave"), () => void copyText(saveSentence(tour), w("sentenceCopiedShort")), { title: saveSentence(tour) })));
        }
        if (tourEditing) {
          section(body, ew("editing"));
          tourEditor.render(body, tour, () => {
            panelKeys.delete("tours");
            renderTours();
          });
        }
      }
      // Tours the server makes from the analysis when they start: played, not edited as files.
      if (app.tourBuiltins.length > 0) {
        section(body, w("builtinTours"));
        if (!bridge.limits) body.append(para(w("builtinToursText")));
        for (const b of app.tourBuiltins) {
          const known = b.name === REPAIR_TOUR_NAME ? (["repairTour", "repairTourDetail"] as const) : b.name === REVIEW_TOUR_NAME ? (["reviewTour", "reviewTourDetail"] as const) : null;
          const title = known ? w(known[0]) : b.title;
          const running = !!tour && [tour.title, ...(tour.titles?.map((t) => t.title) ?? [])].includes(b.title) && !tour.file && tour.origin === "generated" && tour.state !== "ended";
          body.append(h(doc, "div", { cls: "row-item" }, item(title, known ? w(known[1]) : "", () => startTour(b.name), { hint: w("playFromStart", { title }), pressed: running })));
        }
      }
      // The curated tours of the solution (`.codecivitas/tours/`), read and checked by the server.
      section(body, w("savedTours"));
      const rows = tourFileRows(app.tourFiles);
      if (lacks("save")) body.append(para(bridge.limits!.note("save"), "muted"));
      // "New tour" above offers the request for the agent and composing one.
      else if (rows.length === 0) body.append(para(nw("noSaved")));
      rows.forEach((r, i) => {
        const running = tour?.file === r.name && tour.state !== "ended";
        const play = item(`${r.agent ? "✦ " : ""}${r.title}`, r.detail, () => startTour(r.name), { hint: w("playFromStart", { title: r.title }), pressed: running });
        const edit = button(doc, "✎", () => editTourFile(r.name), { cls: "remove", title: ew("editFile", { title: r.title }), attrs: { "aria-label": ew("editFile", { title: r.title }) } });
        body.append(h(doc, "div", { cls: "row-item" }, play, edit));
        // The check of the file, as `codecivitas tours check` prints it.
        for (const warning of [...r.warnings, ...fileCheckLines(app.tourFiles[i]!)]) body.append(para(warning, "note warn"));
      });
      if (app.tourFilesBroken.length > 0) {
        section(body, ew("brokenSection"));
        for (const b of app.tourFilesBroken) body.append(para(brokenLine(b), "note warn"));
        body.append(para(ew("checkHint")));
      }
      guide.toursSection(body);
      section(body, w("firstFlight"));
      body.append(para(w("firstFlightText"), ""));
      if (station) body.append(h(doc, "div", { cls: "pbox" }, h(doc, "b", { text: `${station.step} / ${station.of} ` }), doc.createTextNode(station.text)));
      const replay = () => {
        cityFirst();
        app.replayFirstFlight();
      };
      const play = button(doc, station ? w("startAgain") : w("playFlight"), replay, { title: w("playFlightHint") });
      play.append(h(doc, "kbd", { text: "I" }));
      body.append(h(doc, "div", { cls: "acts" }, play, tourSound.withSoundButton(replay)));
    });
    // The editor of a tour just composed comes into view (the form that started it stood at the top).
    if (composed) {
      (doc.defaultView?.requestAnimationFrame ?? ((f: () => void) => setTimeout(f, 0)))(() => {
        $("panel-body").querySelector<HTMLElement>(".tour-edit:not(.tour-new)")?.scrollIntoView({ block: "start", behavior: "auto" });
      });
    }
  };

  let suggestionText: string | null = null;
  /** The filter of the timeline in the panel of the agent, and how many rows of its history it shows. */
  let timelineFilter: TimelineFilter = { lane: null, source: null };
  let timelineShown = TIMELINE_ROWS_SHOWN;
  const renderAgent = () => {
    const who = agentName();
    const question = questionText();
    const proposalKey = app.proposals.list.map((p) => `${p.id}:${p.state}:${p.changedAt}:${p.current}:${p.order?.read}:${p.placing ?? ""}:${p.ground?.roomTotal ?? 0}`).join(",");
    const trails = app.trailAgentRows;
    const setup = app.trailSetup;
    const timelineKey = `${app.timelineVersion}|${timelineFilter.lane ?? ""}|${timelineFilter.source ?? ""}|${timelineShown}`;
    const key = `${app.live.version}|${app.trailVersion}|${trails.map((r) => r.text).join(";")}|${setup?.folder}|${app.footprints}|${app.agent}|${question}|${suggestionText}|${JSON.stringify(app.scene.marks)}|${JSON.stringify(app.orders)}|${proposalKey}|${ghosts.shown?.id ?? ""}|${timelineKey}`;
    rebuild("agent", key, (body) => {
      if (lacks("agent")) return void body.append(para(bridge.limits!.note("agent")));
      // What the agent does now and did before stands first, then what the agents read (footprints); without
      // footprints the guide to get them stands at the end.
      timelineSection(body);
      if (trails.length > 0) footprintSection(body, trails);
      // Orders first: they wait for the agent, and the user follows them here.
      section(body, w("orders"));
      const rows = orderRows(app.orders, app.agent);
      if (rows.length === 0) body.append(para(w("noOrders", { agent: who })));
      for (const r of rows) {
        const label = r.open ? w("withdrawOrder", { id: r.order.id }) : w("clearOrder", { id: r.order.id });
        const remove = button(doc, "×", () => app.withdrawOrder(r.order.id), { cls: "remove", title: label, attrs: { "aria-label": label } });
        body.append(h(doc, "div", { cls: "row-item" }, item(r.title, r.state, () => goTo(r.order.target), { hint: `${r.order.comment} · ${r.order.file}:${r.order.line}` }), remove));
      }
      if (rows.some((r) => r.open)) body.append(h(doc, "div", { cls: "acts" }, button(doc, w("copySentence"), () => void copySentence(""), { title: orderSentence() })));
      // Proposals: drafts wait for the user, orders for the agent, the acceptance follows the next analysis.
      section(body, w("proposalsSection"));
      const proposals = proposalRows(app.proposals.list, app.agent);
      if (proposals.length === 0) body.append(para(app.agent ? w("noProposals", { agent: app.agent }) : w("noProposalsYours")));
      for (const r of proposals) {
        const p = r.entry;
        const shown = ghosts.shown?.id === p.id;
        const row = h(doc, "div", { cls: `proposal-row ${p.origin}${p.state === "accepted" || p.state === "withdrawn" ? " done" : ""}${shown ? " shown" : ""}` });
        // A click goes to its first type and picks it: the card shows it in full, the city what it would change.
        row.append(item(`${p.origin === "agent" ? "✦ " : ""}${r.title}`, shown ? w("shownInCity", { state: r.state }) : r.state, () => {
          // Its first type is selected; the camera frames the whole change, or that type when the city shows nothing.
          const first = app.indexOf(p.preview[0]?.target ?? r.target);
          if (first !== undefined) app.select(first);
          ghosts.pick(p.id);
          refresh();
          if (!frameProposal() && first !== undefined) go(first);
        }, { hint: r.summary, pressed: shown }));
        for (const st of r.steps) row.append(para(st, "muted step"));
        // Before and after, and the acceptance: each a box with its label over a list, one item per sentence, as the
        // card draws them (estimates dashed, the acceptance in the colour of its verdict).
        if (r.overall.length > 0) row.append(sentenceBox("pestimates", r.overallLabel, r.overall));
        const room = roomLine(p);
        if (room) row.append(para(`${room.text}: ${room.named.map((b) => `${b.name} ${b.distance}`).join(", ")}${room.more > 0 ? ` ${w("andMore", { count: room.more })}` : ""}.`, "muted step"));
        for (const x of r.stale) row.append(para(w("staleFit", { what: x }), "note warn"));
        if (r.acceptance.length > 0) row.append(sentenceBox(`pacceptance ${p.acceptance?.verdict ?? ""}`, w("acceptanceLong"), r.acceptance, w("acceptance")));
        row.append(proposalButtons(r));
        const check = proposalCheck(r);
        if (check) row.append(check);
        body.append(row);
      }
      const local = localRows(app.orders);
      if (local.length > 0) {
        section(body, w("localNotes"));
        body.append(para(w("localNotesText")));
        for (const n of local) {
          const label = w("deleteLocalNote", { name: n.short });
          const remove = button(doc, "×", () => app.deleteLocalNote(n.target, n.kind), { cls: "remove", title: label, attrs: { "aria-label": label } });
          body.append(h(doc, "div", { cls: "row-item" }, item(`${NOTE_KIND_NAMES[n.kind]} · ${n.short}`, n.reason, () => goTo(n.target)), remove));
        }
      }
      const stale = app.orders.notNeeded;
      if (stale.length > 0) {
        section(body, w("notesNotNeeded"));
        body.append(para(w("notesNotNeededText")));
        for (const n of stale) {
          const remove = button(doc, w("pRemove"), () => {
            app.sendOrder("remove", "keep", n.target, n.text ?? "");
            void copySentence(w("orderMade"));
          }, { title: w("deleteNoteHint", { agent: who }) });
          body.append(h(doc, "div", { cls: "row-item" }, item(n.name.split(".").pop() ?? n.name, n.text ?? "", () => goTo(n.target)), remove));
        }
      }
      section(body, w("ask"));
      body.append(para(w("askText")));
      body.append(h(doc, "div", { cls: "pbox agent" }, h(doc, "div", { cls: "text", text: question })));
      body.append(h(doc, "div", { cls: "acts" }, button(doc, askLabel(), (e) => void ask(e.currentTarget as HTMLElement), { title: w("askHint") })));
      if (suggestionText !== null) {
        section(body, w("suggestion"));
        body.append(
          h(doc, "div", { cls: "pbox agent" }, h(doc, "div", { cls: "text", text: `✦ ${suggestionText}` })),
          h(doc, "div", { cls: "acts" }, button(doc, w("show"), () => app.acceptSuggestion()), button(doc, w("dismiss"), () => app.dismissSuggestion())),
        );
      }
      section(body, w("marks"));
      if (app.scene.marks.length === 0) body.append(para(w("noMarks", { agent: who })));
      for (const m of app.scene.marks) {
        const i = app.indexOf(m.at);
        body.append(item(`✦ ${app.label(m.at)}`, m.text, () => go(i ?? null), { hint: m.text }));
      }
      if (trails.length === 0 && setup) footprintSection(body, trails);
      section(body, w("connection"));
      body.append(para(app.agent ? w("startedBy", { agent: app.agent }) : w("startedByUnknown")));
    });
  };

  /**
   * Footprints in the panel of the agent: the switch, the agents with what they read last, what the marks mean,
   * and how to set an agent up (open while there are no footprints).
   */
  const footprintSection = (body: HTMLElement, rows: readonly TrailAgentRow[]) => {
    const words = trailPanelWords();
    const setup = app.trailSetup;
    section(body, words.title);
    const toggle = button(doc, `${app.footprints ? "☑" : "☐"} ${words.show}`, () => setFootprints(!app.footprints), { title: words.showHint, attrs: { role: "switch", "aria-checked": String(app.footprints) } });
    body.append(h(doc, "div", { cls: "acts" }, toggle));
    for (const r of rows) {
      const go1 = () => (r.target ? goTo(r.target) : undefined);
      const row = item(r.label, r.text, go1, { hint: trailGoTo(r.label) });
      row.classList.add("trail-agent");
      row.prepend(h(doc, "span", { cls: `trail-dot ${r.age}`, attrs: { "aria-hidden": "true" } }));
      (row.firstElementChild as HTMLElement).style.borderColor = r.color;
      if (r.age !== "earlier") (row.firstElementChild as HTMLElement).style.background = r.color;
      body.append(row);
    }
    if (rows.length > 0) body.append(para(words.keyRing, "muted trail-key"), para(words.keyBand, "muted trail-key"), para(words.keyLight, "muted trail-key"));
    else body.append(para(words.none));
    if (!setup) return;
    const guide = h(doc, "details", { cls: "trail-setup", ...(rows.length === 0 ? { attrs: { open: "" } } : {}) }, h(doc, "summary", { text: words.guide }));
    guide.append(para(setup.way === "provider" ? words.provider : words.agent));
    for (const s of setup.snippets) {
      guide.append(
        h(doc, "div", { cls: "trail-snippet" },
          h(doc, "div", { cls: "muted", text: `${s.agent}: ${trailSnippetPlace(s)}` }),
          h(doc, "code", { cls: "call", text: s.text }),
          button(doc, words.copy, () => void copyText(s.text, words.copied), { cls: "link", title: trailCopyFor(s.agent), attrs: { "aria-label": trailCopyFor(s.agent) } }),
        ),
      );
    }
    guide.append(h(doc, "div", { cls: "muted trail-folder", text: `${words.folder}: ${setup.folder}`, title: setup.folder }));
    body.append(guide);
  };
  /**
   * The agent's timeline in the panel of the agent: what runs now (counting on each second), the history below it,
   * filters by agent and by source as groups of buttons (the panel is rebuilt with each message, which would close an
   * open drop-down), and one line about what the timeline cannot show yet. A row with a building flies there.
   */
  const setTimelineFilter = (next: TimelineFilter) => {
    timelineFilter = next;
    timelineShown = TIMELINE_ROWS_SHOWN;
    renderAgent();
  };
  const timelineRow = (r: TimelineRow, now: number): HTMLElement => {
    const go1 = r.target;
    const row = go1 ? button(doc, "", () => goTo(go1), { cls: `item tl-row ${r.state}`, title: r.hint }) : h(doc, "div", { cls: `item static tl-row ${r.state}`, attrs: { title: r.hint } });
    const dot = h(doc, "span", { cls: `trail-dot${r.state === "running" ? " running" : ""}`, attrs: { "aria-hidden": "true" } });
    dot.style.borderColor = r.color;
    if (r.state !== "noEnd" && r.state !== "refused") dot.style.background = r.color;
    const meta = r.since !== null ? timelineRunning(now - r.since) : [r.duration, r.stateText].filter(Boolean).join(" · ");
    const metaEl = meta ? h(doc, "em", { cls: "tl-meta", text: meta }) : null;
    if (metaEl && r.since !== null) metaEl.dataset.tlSince = String(r.since);
    row.append(
      dot,
      h(doc, "span", { cls: "t" },
        h(doc, "b", {}, h(doc, "time", { cls: "tl-time", text: r.clock }), doc.createTextNode(` ${r.tool} `), h(doc, "small", { text: r.who })),
        r.what ? h(doc, "span", { text: r.what }) : null,
      ),
      ...(metaEl ? [metaEl] : []),
    );
    return row;
  };
  const timelineSection = (body: HTMLElement) => {
    if (!app.hasTimeline) return;
    const words = timelineWords();
    // A filter for an agent that is no longer there shows all again.
    let panel = app.timelinePanel(timelineFilter);
    if (panel && timelineFilter.lane !== null && !panel.lanes.some((l) => l.key === timelineFilter.lane)) {
      timelineFilter = { ...timelineFilter, lane: null };
      panel = app.timelinePanel(timelineFilter);
    }
    if (!panel) return;
    const now = Date.now();
    section(body, words.title);
    if (panel.lanes.length > 1) {
      body.append(radios(words.filterAgent, [
        { text: words.allAgents, on: timelineFilter.lane === null, pick: () => setTimelineFilter({ ...timelineFilter, lane: null }) },
        ...panel.lanes.map((l) => ({ text: l.label, on: timelineFilter.lane === l.key, pick: () => setTimelineFilter({ ...timelineFilter, lane: l.key }) })),
      ]));
    }
    if (panel.sources.length > 1 || timelineFilter.source !== null) {
      body.append(radios(words.filterSource, [
        { text: words.allSources, on: timelineFilter.source === null, pick: () => setTimelineFilter({ ...timelineFilter, source: null }) },
        { text: words.sourceAicb, on: timelineFilter.source === "aicb", pick: () => setTimelineFilter({ ...timelineFilter, source: "aicb" }) },
        { text: words.sourceAgent, on: timelineFilter.source === "agent", pick: () => setTimelineFilter({ ...timelineFilter, source: "agent" }) },
      ]));
    }
    if (panel.empty) body.append(para(panel.empty));
    else {
      body.append(h(doc, "h4", { text: words.runningNow }));
      if (panel.running.length === 0) body.append(para(words.nothingRuns));
      const running = h(doc, "div", { cls: "tl-list running" });
      for (const r of panel.running) running.append(timelineRow(r, now));
      if (panel.running.length > 0) body.append(running);
      body.append(h(doc, "h4", { text: words.history }));
      const history = h(doc, "div", { cls: "tl-list" });
      for (const r of panel.rows.slice(0, timelineShown)) history.append(timelineRow(r, now));
      body.append(history);
      const rest = panel.rows.length - timelineShown;
      if (rest > 0) body.append(h(doc, "div", { cls: "acts" }, button(doc, timelineShowMore(Math.min(rest, TIMELINE_ROWS_SHOWN)), () => {
        timelineShown += TIMELINE_ROWS_SHOWN;
        renderAgent();
      })));
      if (panel.notSent) body.append(para(panel.notSent, "muted tl-foot"));
    }
    body.append(para(panel.reach, "muted tl-foot"));
    if (panel.note) body.append(para(panel.note, "note tl-note"));
  };
  // A running call counts on each second while the panel of the agent is open; the server says when it stops.
  setInterval(() => {
    if (!panelOpen("agent")) return;
    const now = Date.now();
    for (const el of bodies.agent.querySelectorAll<HTMLElement>("[data-tl-since]")) el.textContent = timelineRunning(now - Number(el.dataset.tlSince));
  }, 1000);
  const setFootprints = (on: boolean) => {
    prefs.setItem(FOOTPRINTS_COOKIE, on ? "1" : "0");
    app.setFootprints(on);
  };
  if (prefs.getItem(FOOTPRINTS_COOKIE) === "0") app.setFootprints(false);

  /** The heading of the layer direction in Settings, where the item of the lenses Architecture and Layers leads. */
  let layerStyleHeading: HTMLElement | null = null;
  const openLayerStyle = () => {
    openPanel("settings");
    requestAnimationFrame(() => layerStyleHeading?.scrollIntoView({ block: "start" }));
  };
  const renderSettingsPanel = () => {
    const level = graphicsLevel();
    const state = dataState(app.status, city(), app.loadedAt, Date.now(), analysisContext());
    const key = `${JSON.stringify(analysisNow())}|${app.layerStyle}|${app.layerStyles.asking}|${JSON.stringify(app.codeFacts.exportParts)}${app.codeFacts.partAsked("testedBy")}${app.codeFacts.partAsked("diagnostics")}${app.status.way ?? ""}${app.status.freshness?.running ?? ""}|${app.codeFacts.version}|${appearance.setting}|${appearance.appearance}|${graphics.setting}|${level}|${state.text}|${app.status.solution}|${app.status.revision}|${language.setting}|${localeVersion()}|${viewSetting.setting}|${app.map2d}|${app.live.afterSave}|${motion.setting}|${motion.reduced}|${motion.systemReduced}|${motionSystem}`;
    rebuild("settings", key + String(autoTilt) + String(singleKeysOn()), (body) => {
      section(body, w("appearance"));
      body.append(radios(w("appearance"), APPEARANCE_SETTINGS.map((s) => ({ text: appearanceChoice(s, appearance.system), on: s === appearance.setting, title: s === "auto" ? w("appearanceAutoHint") : s === "light" ? w("appearanceLightHint") : w("appearanceDarkHint"), pick: () => appearance.set(s) }))));
      // Motion: whether cars, people and the camera move by themselves. While the system asks for less, it says so here.
      section(body, motionWord());
      body.append(radios(motionWord(), MOTION_SETTINGS.map((s) => ({ text: motionChoice(s, motion.systemReduced), on: s === motion.setting, title: motionHint(s), pick: () => motion.set(s) }))));
      for (const line of motionSettingsLines(motion.setting, motion.systemReduced, motionSystem)) body.append(para(line, "muted"));
      // The language of the window: each in its own words, so it can be found whatever the window speaks.
      section(body, languageWord());
      body.append(radios(languageWord(), LANGUAGE_SETTINGS.map((s) => ({ text: languageChoice(s, language.browser), on: s === language.setting, title: languageHint(s), pick: () => setLanguage(s) }))));
      if (!lacks("agent")) body.append(para(w("languageNote")));
      body.append(tourSound.settingsSection());
      // The view: the 3D city or the 2D map, and on the map why it shows and what it leaves out.
      section(body, map2dWords.section());
      body.append(radios(map2dWords.section(), VIEW_SETTINGS.map((s) => ({ text: viewChoice(s), on: s === viewSetting.setting, title: viewHint(s), pick: () => setView(s) }))));
      const flat = app.map2d;
      for (const sentence of map2dParagraphs(flat, renderer.mode.detail, viewSetting.setting)) body.append(para(sentence));
      if (flat && viewSetting.setting !== "2d") body.append(h(doc, "div", { cls: "acts" }, button(doc, map2dWords.reloadNow(), () => location.reload())));
      if (!flat) {
        section(body, w("cameraControls"));
        const fov = h(doc, "input", { attrs: { type: "range", min: "30", max: "75", value: String(cameraFov), "aria-label": w("cameraFov") } });
        const value = h(doc, "output", { text: cameraFov + "°" });
        fov.addEventListener("input", () => {
          cameraFov = fov.valueAsNumber;
          value.textContent = cameraFov + "°";
          renderer.setNavigation(cameraFov, autoTilt);
        });
        fov.addEventListener("change", () => prefs.setItem("codecivitas_fov", String(cameraFov)));
        body.append(h(doc, "label", { cls: "acts" }, doc.createTextNode(w("cameraFov")), fov, value));
        body.append(radios(w("cameraPitch"), [true, false].map((on) => {
          const text = w(on ? "cameraAuto" : "cameraManual");
          return { text, title: w("cameraPitch") + " · " + text, on: autoTilt === on, pick: () => {
            autoTilt = on;
            prefs.setItem("codecivitas_auto_tilt", on ? "1" : "0");
            renderer.setNavigation(cameraFov, autoTilt);
            renderSettingsPanel();
          } };
        })));
        body.append(para(w("cameraHint"), "muted"));
      }
      section(body, w("graphics"));
      if (flat) body.append(para(map2dWords.graphicsOnMap()));
      else {
        body.append(radios(w("graphics"), GRAPHICS_SETTINGS.map((s) => ({ text: s === "auto" ? w("graphicsAutoNow", { level }) : String(s), on: s === graphics.setting, title: graphicsChoice(s, level) + (graphicsHint(s) ? ` · ${graphicsHint(s)}` : ""), pick: () => setGraphics(s) }))));
        body.append(para(graphicsSwitch(graphics.setting, level, renderer.stats().detail?.costMs ?? null).title.replace(/ (Click to choose|Klicke zum Wählen)\.$/, "")));
      }
      section(body, w("data"));
      const s = app.status;
      const facts = h(doc, "div", { cls: "grid2" });
      const fact = (label: string, value: string) => facts.append(h(doc, "span", { cls: "muted", text: label }), h(doc, "span", { text: value }));
      fact(w("state"), state.text);
      if (s.solution) fact(w("solution"), s.solution);
      if (s.revision) fact(w("model"), s.revision);
      if (s.counts) fact(w("size"), w("sizeValue", { projects: s.counts.projects, projectWord: w("projectWord", { count: s.counts.projects }), types: s.counts.types, typeWord: w("typeWord", { count: s.counts.types }), relations: s.counts.edges, relationWord: w("relationWord", { count: s.counts.edges }) }));
      body.append(facts);
      // How fresh the analysis is, "Analyse again" (way 2) and the notes of the analyser.
      const analysis = h(doc, "div", { cls: "analysis" });
      analysisBlock(analysis, false);
      body.append(analysis);
      // The layer direction of the solution: checked by the server's value, never by the pick.
      const ls = layerStyleSection(app.status, app.layerStyles.asking);
      layerStyleHeading = h(doc, "h3", { text: ls.title });
      body.append(layerStyleHeading);
      // The intro promises that the choice holds for every window and the agent: not said where nothing is saved.
      if (!lacks("save")) body.append(para(ls.intro));
      const styles = h(doc, "div", { cls: "layer-styles", attrs: { role: "radiogroup", "aria-label": ls.title } });
      for (const c of ls.choices) {
        const b = button(doc, "", () => {
          if (app.layerStyles.choose(c.style, app.status)) renderPanel();
        }, { cls: "item", title: `${c.label}: ${c.line}`, attrs: { role: "radio", "aria-checked": String(c.on) } });
        b.append(h(doc, "span", { cls: "t" }, h(doc, "b", { text: c.label }), h(doc, "span", { text: c.line })));
        b.disabled = c.disabled;
        styles.append(b);
      }
      body.append(styles);
      if (ls.note) body.append(para(ls.note, app.layerStyles.asking ? "muted busy" : "muted"));
      // The parts of the analysis on request: tests per building, compiler diagnostics.
      partsSection(body);
      // The diagnostics after a save (way 2): the same switch as at "Compile now" in the lens Health.
      const afterSave = afterSaveSwitch(doc, app.live);
      if (afterSave) body.append(afterSave);
      section(body, w("keys"));
      // Single-key shortcuts can be switched off (WCAG 2.1.4); the list says so.
      const singleKeysGroup = radios(w("singleKeys"), [true, false].map((on) => ({
        text: w(on ? "singleKeysOn" : "singleKeysOff"),
        title: `${w("singleKeys")} · ${w(on ? "singleKeysOn" : "singleKeysOff")}`,
        on: singleKeysOn() === on,
        pick: () => {
          if (singleKeysOn() === on) return;
          showSingleKeys(on);
          prefs.setItem(SINGLE_KEYS_COOKIE, on ? "1" : "0");
          // The hints at single keys come and go in every text, as after a change of language.
          relocalize();
          renderSettingsPanel();
        },
      })));
      body.append(h(doc, "div", { cls: "acts" }, h(doc, "span", { text: w("singleKeys") }), singleKeysGroup));
      body.append(para(w(singleKeysOn() ? "singleKeysHint" : "singleKeysOffNote"), singleKeysOn() ? "muted" : ""));
      const table = h(doc, "table", { cls: "keys" });
      for (const [keys, what] of KEYS().filter(([k]) => !(lacks("save") && (k === "B" || k === "T")))) table.append(h(doc, "tr", {}, h(doc, "td", {}, h(doc, "kbd", { text: keys })), h(doc, "td", { text: what })));
      body.append(table);
    });
  };

  // --- Upkeep: the city chronicle --------------------------------------------------------------------------------

  /** The report the user has looked at in the tab Chronicle: until then Upkeep counts what changed. */
  let chronicleSeen: string | null = null;
  const chronicleKey = () => {
    const c = app.chronicle;
    return c?.report ? `${c.visit}|${c.since ?? ""}|${c.summary ?? ""}` : null;
  };
  /** Changes since the last visit not looked at yet: the badge of Upkeep. */
  const chronicleUnseen = (): number => {
    const r = app.chronicle?.report;
    if (!chronicleHasNews(r) || chronicleKey() === chronicleSeen) return 0;
    return Math.max(1, chronicleTab(app.chronicle).total);
  };
  /** The lens Changes with the changes since the last visit. */
  const showChangesSinceVisit = () => {
    if (!app.changesFilter.visit) app.setChangesFilter({ ...app.changesFilter, visit: true });
    if (app.scene.lens !== "changes") setLens("changes");
  };
  /** "Show what changed" of the notice, the command of the palette: the tab Chronicle. */
  const openChronicle = () => {
    notice.dismiss();
    renderNotice();
    setPanel("upkeep");
  };
  const chronicleRow = (r: ChronicleRow): HTMLElement => {
    // A renamed group: the new name first, the old one under it (a long "from → to" would cut the new name off).
    if (r.now !== undefined && r.was !== undefined) r = { ...r, text: r.now, sub: r.sub ? `${w("was", { name: r.was })} · ${r.sub}` : w("was", { name: r.was }), title: r.title ?? `${r.was} → ${r.now}` };
    const i = r.go !== undefined ? app.indexOf(r.go) : undefined;
    if (i !== undefined || r.lens) {
      const act = () => (r.lens ? setLens(r.lens) : go(i!));
      return item(r.text, r.sub ?? "", act, { hint: r.lens ? w("lensShows", { what: r.text, lens: lensInfo(r.lens).name }) : w("flyThere", { what: r.title ?? r.text }), ...(r.count !== undefined ? { count: formatNumber(r.count) } : {}) });
    }
    // A line without a place in the city (a type or group that went): the same look, no button.
    const line = h(doc, "div", { cls: "item static", ...(r.title ? { title: r.title } : {}) });
    line.append(h(doc, "span", { cls: "t" }, h(doc, "b", { text: r.text }), r.sub ? h(doc, "span", { text: r.sub }) : null));
    if (r.count !== undefined) line.append(h(doc, "kbd", { cls: "count", text: formatNumber(r.count) }));
    return line;
  };
  const renderUpkeep = () => {
    const info = app.chronicle;
    const visit = app.changesFilter.visit === true && app.scene.lens === "changes";
    const key = `${app.chronicleVersion}|${city()?.nodeCount}|${city()?.stage}|${visit}`;
    // Opening the tab is looking at the report: the badge goes.
    const seen = chronicleKey();
    if (seen !== null && seen !== chronicleSeen) {
      chronicleSeen = seen;
      renderRail();
    }
    rebuild("upkeep", key, (body) => {
      const tab = chronicleTab(info, (id) => app.indexOf(id) !== undefined);
      section(body, w("chronicle"));
      if (tab.stateText) body.append(para(tab.stateText));
      if (tab.heading && tab.summary) {
        body.append(h(doc, "div", { cls: "pbox chronicle" }, h(doc, "div", { cls: "muted", text: tab.heading }), h(doc, "b", { text: tab.summary })));
        if (tab.updating) body.append(para(w("chronicleUpdating")));
        if (tab.compared) body.append(para(tab.compared));
        if (tab.canPaint) {
          body.append(
            h(
              doc,
              "div",
              { cls: "acts" },
              visit
                ? button(doc, w("sinceAnalysis"), () => app.setChangesFilter({ ...app.changesFilter, visit: false }), { title: w("sinceAnalysisHint") })
                : button(doc, w("showInCity"), showChangesSinceVisit, { title: w("showInCityHint") }),
            ),
          );
        }
        for (const n of tab.notes) body.append(para(n, "note"));
        for (const s of tab.sections) {
          body.append(h(doc, "h4", { text: s.title }));
          for (const r of s.rows) body.append(chronicleRow(r));
        }
      }
      if (tab.visits.length > 0) {
        body.append(h(doc, "h4", { text: w("earlierVisits") }));
        for (const v of tab.visits) body.append(chronicleRow(v));
      }
    });
  };

  // The notice when the window opens: once per visit, calm, never over a tour, a hint or a suggestion.
  const noticeBox = $("chronicle-notice");
  const notice = new ChronicleNotice(prefs);
  $("chronicle-show").onclick = () => openChronicle();
  $("chronicle-dismiss").onclick = () => {
    notice.dismiss();
    renderNotice();
  };
  function renderNotice() {
    // The start check first: the notice of the chronicle waits while its prompt stands at the foot of the city, and
    // the note about motion waits for both.
    renderStart();
    renderChronicleNotice();
    renderMotionNotice();
  }

  function renderChronicleNotice() {
    const fs = app.firstStart;
    const blockers: NoticeBlockers = {
      // A tour that plays, waits or is paused; an ended one (its bar says so and offers Play again) does not hold the
      // notice back: the notice stands above the bar.
      tour: (tourBar.shown || playback.active) && app.tour !== null && app.tour.state !== "ended",
      firstStart: city()?.stage !== "full" || (fs.phase !== "done" && fs.phase !== "idle") || fs.caption !== null || fs.hint !== null || fs.welcome,
      suggestion: !suggest.hidden,
      busy: app.build.on || presenting || startPrompt.shown || motionNotice.shown,
      sheet: layout === "narrow" && (!card.hidden || cockpit.panel !== null),
      looking: cockpit.panel === "upkeep" || (app.scene.lens === "changes" && app.changesFilter.visit === true),
    };
    if (!notice.update(app.chronicle, blockers) && noticeBox.hidden === (notice.shown === null)) return;
    const v = notice.shown;
    noticeBox.hidden = v === null;
    doc.documentElement.style.setProperty("--notice-h", v ? `${noticeBox.offsetHeight + 8}px` : "0px");
    if (!v) return;
    $("chronicle-notice-title").textContent = v.title;
    $("chronicle-notice-when").textContent = ` · ${v.when}`;
    $("chronicle-notice-text").textContent = v.text;
    // Three lines at most (index.html); the whole sentence as a tip, the tab Chronicle has every detail.
    $("chronicle-notice-text").title = v.text;
    noticeBox.setAttribute("aria-label", v.sentence);
    doc.documentElement.style.setProperty("--notice-h", `${noticeBox.offsetHeight + 8}px`);
  }

  // --- motion: the note when the system turns it off --------------------------------------------------------------
  // A system that asks for less motion: the note says once what that means here (the city moves anyway with On, stands
  // still with Like the system), at the place of the start check and never together with it: after the first flight,
  // the card that follows it and the guide, never over a tour or a suggestion. The settings say the same for as long
  // as the system asks.
  const motionBox = $("motion-notice");
  const motionNotice = new MotionNotice(motion, prefs);
  let motionSystem: MotionSystem = motionSystemOf(win.navigator);
  let motionKey = "";
  /** Whether the interface guide is open (set once the guide exists). */
  let guideOpen: () => boolean = () => false;
  function renderMotionNotice() {
    const fs = app.firstStart;
    const blocked =
      city()?.stage !== "full" ||
      (fs.phase !== "done" && fs.phase !== "idle") ||
      fs.caption !== null ||
      fs.hint !== null ||
      fs.welcome ||
      guideOpen() ||
      ((tourBar.shown || playback.active) && app.tour !== null && app.tour.state !== "ended") ||
      !suggest.hidden ||
      app.build.on ||
      presenting ||
      startPrompt.shown ||
      notice.shown !== null ||
      (layout === "narrow" && (!card.hidden || cockpit.panel !== null));
    const shown = motionNotice.update(blocked);
    if (!shown) {
      if (!motionBox.hidden) {
        motionBox.hidden = true;
        doc.documentElement.style.setProperty("--start-h", "0px");
        motionKey = "";
        // The start check waited for the note; it may stand here now.
        queueMicrotask(() => renderNotice());
      }
      return;
    }
    const view = motionNoticeView(motionSystem, motionNotice.kind ?? "still");
    const key = JSON.stringify([view, localeVersion()]);
    if (key !== motionKey) {
      motionKey = key;
      motionBox.textContent = "";
      motionBox.setAttribute("aria-label", view.title);
      const primary = button(doc, view.primary.label, () => {
        motionNotice.dismiss();
        motion.set(view.primary.sets);
        if (view.kind === "moving") say(motionFollowsSystem());
        else {
          say(motionTurnedOn());
          // The first flight ran as cross-fades, if at all: now it can be flown.
          app.firstStart.offerReplay();
        }
      }, { cls: "primary", title: view.primary.title });
      const keep = button(doc, view.keep.label, () => {
        motionNotice.dismiss();
        renderNotice();
      }, { title: view.keep.title });
      motionBox.append(
        h(doc, "b", { text: view.title }),
        h(doc, "div", { cls: "words", attrs: { role: "status", "aria-live": "polite" } }, h(doc, "div", { text: view.why }), h(doc, "div", { cls: "muted", text: view.where })),
        h(doc, "div", { cls: "actions" }, primary, keep),
      );
    }
    motionBox.hidden = false;
    doc.documentElement.style.setProperty("--start-h", `${motionBox.offsetHeight + 8}px`);
  }
  // Windows 10 and 11 differ in where the switch is; the browser tells the version only when asked.
  void detectMotionSystem(win.navigator).then((system) => {
    if (system === motionSystem) return;
    motionSystem = system;
    refresh();
  });
  motion.subscribe(() => {
    doc.documentElement.classList.toggle(REDUCED_MOTION_CLASS, motion.reduced);
    // The settings and the palette read differently, and the note goes when the facts answered it.
    refresh();
    renderNotice();
  });

  // --- start check -----------------------------------------------------------------------------------------------
  // What is open for this solution: AICB and its analysis, then the planning of the city. A calm prompt at the foot of
  // the city with the action for it; "Later" closes it for this start (in every window), the note in the location bar
  // names the open step and opens it again. The sample and a model file opened on its own have none (no `start`).
  const startBox = $("start-notice");
  const startTitle = $("start-notice-title");
  const startLines = $("start-notice-lines");
  const startDetails = $("start-notice-details");
  const startActions = $("start-notice-actions");
  const startHint = $<HTMLButtonElement>("start-hint");
  const startPrompt = new StartPrompt();
  let startKey = "";
  let startTimer: ReturnType<typeof setTimeout> | undefined;
  let lastStartCheck: StartCheck | null = null;
  /** The check of the moment; while the city is laid out again ("loading" for a moment) the prompt keeps what it said. */
  const startCheckNow = (now: number): StartCheck | null => {
    if (app.status.state === "loading" && lastStartCheck && city()?.stage === "full") return lastStartCheck;
    lastStartCheck = startCheck(app.status, now);
    return lastStartCheck;
  };
  const startAct = (id: StartActionId, check: StartCheck) => {
    switch (id) {
      case "setup":
        startPrompt.toggle("setup");
        break;
      case "plan":
        startPrompt.toggle("plan");
        break;
      case "cancel":
        startPrompt.expanded = null;
        break;
      case "analyse":
        startPrompt.acted();
        app.cityActions.reanalyze();
        break;
      case "askModel":
      case "agree": {
        if (lacks("agent")) return unavailable("agent");
        const step = id === "askModel" ? "model" : "planning";
        startPrompt.acted();
        // The server keeps the ask for this start and names it to the agent; the chat gets the request from the user.
        app.startCheckAsk(step);
        renderNotice();
        // The draft of the request takes the focus (or the browser's own annotation does).
        openQuestion(startChatText(step, check), startBox);
        return;
      }
      case "later":
        app.startCheckLater();
        startPrompt.close();
        break;
      case "close":
        startPrompt.close();
        break;
    }
    renderNotice();
    // The focus stays with the prompt while it shows, else it goes to the note that opens it again.
    if (!startBox.hidden) (startActions.querySelector<HTMLButtonElement>(`button[data-act="${id === "plan" ? "agree" : id === "cancel" ? "plan" : id}"]`) ?? startActions.querySelector<HTMLButtonElement>("button.primary"))?.focus();
    else if (!startHint.hidden) startHint.focus();
  };
  startHint.onclick = () => {
    startPrompt.reopen();
    renderNotice();
    startActions.querySelector<HTMLButtonElement>("button.primary, button")?.focus();
  };
  // Escape in the prompt is "Later" (or "Close" when all is done); keys in it never reach the city.
  startBox.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    startActions.querySelector<HTMLButtonElement>('button[data-act="later"], button[data-act="close"]')?.click();
  });
  function renderStart() {
    clearTimeout(startTimer);
    const now = Date.now();
    const check = startCheckNow(now);
    const fs = app.firstStart;
    // Never over a tour, the build-up and first flight, their captions, the card after it, a suggestion of the agent,
    // the build mode, a presentation, or a sheet on a narrow screen. The building land (`site`) does not hold it back.
    const blocked =
      ((tourBar.shown || playback.active) && app.tour !== null && app.tour.state !== "ended") ||
      fs.phase === "growing" ||
      fs.phase === "flight" ||
      fs.caption !== null ||
      fs.hint !== null ||
      fs.welcome ||
      !suggest.hidden ||
      app.build.on ||
      presenting ||
      motionNotice.shown ||
      (layout === "narrow" && (!card.hidden || cockpit.panel !== null));
    const shown = startPrompt.update(check, blocked, now);
    // The waiting words and the analysis card at the foot of the city give way to the prompt, and come back after it.
    if (startPromptShown !== shown.prompt) {
      startPromptShown = shown.prompt;
      renderCaption();
    }
    const hint = shown.hint ? startHintView(check, app.agent) : null;
    startHint.hidden = hint === null;
    startHint.setAttribute("aria-expanded", String(shown.prompt));
    if (hint) {
      startHint.querySelector(".text")!.textContent = hint.text;
      startHint.title = hint.title;
      startHint.setAttribute("aria-label", hint.title.replace(/\n/g, " "));
    }
    // Again when time alone changes it: the agent's grace or an ask's wait ends, "done" has been said long enough.
    const lingerEnd = startPrompt.shown && check?.open.length === 0 ? now + DONE_LINGER_MS + 50 : Infinity;
    const next = Math.min(check?.recheckAt ?? Infinity, lingerEnd);
    if (next !== Infinity) startTimer = setTimeout(() => renderNotice(), Math.max(50, next - now));
    if (!shown.prompt || !check) {
      if (!startBox.hidden) {
        startBox.hidden = true;
        doc.documentElement.style.setProperty("--start-h", "0px");
      }
      startKey = "";
      return;
    }
    const view = startNoticeView(check, { agent: app.agent, now, expanded: startPrompt.expanded, analysing: app.cityActions.asking("reanalyze") });
    startBox.hidden = false;
    const key = JSON.stringify([view, localeVersion()]);
    if (key !== startKey) {
      startKey = key;
      startBox.classList.toggle("done", view.done);
      startBox.setAttribute("aria-label", startLabel());
      startTitle.textContent = view.title;
      startLines.textContent = "";
      for (const l of view.lines) {
        const row = h(doc, "div", { cls: `start-line ${l.tone}` }, h(doc, "span", { text: l.text }));
        if (l.progress !== undefined) {
          const bar = h(doc, "div", { cls: `start-bar${l.progress === "unknown" ? " unknown" : ""}`, attrs: { "aria-hidden": "true" } }, h(doc, "i"));
          if (l.progress !== "unknown") (bar.firstElementChild as HTMLElement).style.width = `${Math.round(l.progress * 100)}%`;
          row.append(h(doc, "span"), bar);
        }
        startLines.append(row);
      }
      startDetails.textContent = "";
      startDetails.hidden = view.details.length === 0;
      const copy = startCopyWords();
      for (const d of view.details) {
        if ("text" in d) {
          startDetails.append(h(doc, "div", { text: d.text }));
          continue;
        }
        const command = d.code;
        startDetails.append(
          h(doc, "div", { cls: "start-code" }, h(doc, "code", { text: command }), button(doc, copy.label, () => {
            void navigator.clipboard.writeText(command).then(() => say(copy.copied), () => say(copy.failed));
          }, { title: copy.title })),
        );
      }
      startActions.textContent = "";
      for (const b of view.buttons) {
        const el = button(doc, b.label, () => startAct(b.id, check), { ...(b.primary ? { cls: "primary" } : {}), ...(b.title ? { title: b.title } : {}) });
        el.dataset.act = b.id;
        el.disabled = b.disabled === true;
        startActions.append(el);
      }
    }
    doc.documentElement.style.setProperty("--start-h", `${startBox.offsetHeight + 8}px`);
  }

  function renderPanel() {
    const id = cockpit.panel;
    panelBox.hidden = id === null;
    if (id === null) return;
    panelTitle.textContent = areaName(id);
    panelPin.setAttribute("aria-pressed", String(cockpit.pinned));
    for (const [k, body] of Object.entries(bodies)) body.hidden = k !== id;
    switch (id) {
      case "lenses":
        return renderLenses();
      case "places":
        return renderPlaces();
      case "list":
        return renderList();
      case "tours":
        return renderTours();
      case "agent":
        return renderAgent();
      case "settings":
        return renderSettingsPanel();
      case "upkeep":
        return renderUpkeep();
      case "structure":
        return;
    }
  }

  // F6 walks the zones: city, location bar, bar, panel, selection, code.
  const zoneElement = (z: Zone): HTMLElement | null => {
    switch (z) {
      case "city":
        return canvas;
      case "top":
        return top;
      case "rail":
        return rail;
      case "panel":
        return cockpit.panel ? panelBox : null;
      case "selection":
        return card.hidden ? null : card;
      case "code":
        return code.isOpen && codeBox.style.visibility !== "hidden" ? codeBox : null;
    }
  };
  const focusZone = (back: boolean) => {
    const active = doc.activeElement;
    const shown = ZONE_ORDER.filter((z) => zoneElement(z) !== null);
    const current = ZONE_ORDER.find((z) => {
      const el = zoneElement(z);
      return el !== null && active !== null && (el === active || el.contains(active));
    }) ?? null;
    const next = nextZone(current, shown, back);
    if (!next) return;
    if (next === "city") return canvas.focus();
    if (next === "rail") return (rail.querySelector<HTMLElement>("button[tabindex='0']") ?? rail.querySelector<HTMLElement>("button"))?.focus();
    // In the panel its content comes first, not the pin and close buttons of its header.
    const el = next === "panel" ? panelBody : zoneElement(next)!;
    const focusable = "button:not([disabled]):not([tabindex='-1']), [tabindex='0'], input, a[href]";
    const target = [...el.querySelectorAll<HTMLElement>(focusable)].find((e) => e.offsetParent !== null) ?? (next === "panel" ? panelBox.querySelector<HTMLElement>(focusable) : null);
    (target ?? el).focus();
  };

  // --- refresh ------------------------------------------------------------------------------------------------

  const refresh = () => {
    if (city() !== detailsFor) {
      // A new model: details and member lists of the old one are stale.
      detailsFor = city();
      detailsById.clear();
      detailsVersion++;
      relationsById.clear();
      relationsAsked.clear();
    }
    if (playback.active) renderTourBar();
    // A lens that hides the place pointed at, a new city, a panel that covers it: the arrow at the edge follows.
    placePointerEdge();
    if (!restoring && city()?.stage === "full") history.record(viewOf(app.scene, app.mapView));
    backButton.disabled = !history.canBack;
    forwardButton.disabled = !history.canForward;
    doc.body.classList.toggle("follower", !app.isLeading);
    // One voice: only the leading window speaks a tour; a following one shows the bar and the subtitles.
    playback.setFollowing(!app.isLeading);
    doc.body.classList.toggle("dusk", app.togetherShown || app.understoodShown || app.scene.lens === "relations" || app.scene.lens === "unused" || (app.scene.lens === "changes" && app.changes !== null) || ((app.scene.lens === "complexity" || app.scene.lens === "hotspots" || app.scene.lens === "impact" || app.scene.lens === "architecture" || app.scene.lens === "path" || app.scene.lens === "security" || app.scene.lens === "health" || app.scene.lens === "effects" || app.scene.lens === "wiring") && app.lensPaint.daylight === "dusk"));
    // Upkeep goes with the chronicle (no solution any more): its panel with it.
    if (cockpit.panel === "upkeep" && app.chronicle === null) cockpit.close();
    showVeil(!app.isLeading);
    renderLost();
    layoutZones();
    // The tab of the browser names what is open, as the breadcrumb does (a solution filter by its own name).
    const shownCity = city();
    const opened = shownCity ? labelOf(shownCity, 0) : solutionName(app.status.solution);
    const tabTitle = opened ? `${opened} · CodeCivitas` : "CodeCivitas";
    if (doc.title !== tabTitle) doc.title = tabTitle;
    renderPath();
    renderLensChip();
    renderAppearance();
    renderData();
    fitTopBar();
    renderFilters();
    renderBuild();
    renderCard();
    renderLegend();
    renderCaption();
    renderTourBar();
    renderNotice();
    renderRail();
    renderPanel();
    // The tree follows the selection also while it is closed; it draws only while open.
    renderStructure();
    renderMap();
    renderPins();
    livePanels.render();
    renderCodeTools();
  };
  /** The sheet of an explanation and the strip of the calls under way. */
  const livePanels = new LivePanels(doc, app.live);
  /** "Explain" and "Callers" in the code panel, for the member being read, else the type shown. */
  const renderCodeTools = () => {
    const type = code.showing?.type;
    const member = type !== undefined && readingMember ? memberRows(detailsOf(type)).find((f) => f.id === readingMember) : undefined;
    const id = member ? member.id : type;
    const name = type === undefined ? "" : member ? `${typeSimpleName(type)}.${member.name}` : typeSimpleName(type);
    code.setTools(id === undefined ? [] : liveTools(app.live, id, name));
  };
  // "loaded 2 min ago" ages without any event; the notice of the chronicle goes by itself after a while.
  setInterval(() => {
    renderData();
    fitTopBar();
    renderNotice();
  }, 30_000);
  // Words are measured again once the fonts of the page are in.
  void doc.fonts?.ready.then(() => {
    chipFitFor = "";
    fitTopBar();
  });
  // A window that comes to the front is a sign of the user for the city chronicle; no input: tours play on.
  win.addEventListener("focus", () => app.notePresent());
  doc.addEventListener("visibilitychange", () => {
    if (!doc.hidden) app.notePresent();
  });
  // So does "12 s ago" of the agent's footprints, in the card and in the panel of the agent.
  setInterval(() => {
    if (app.trailShown.prints === 0) return;
    trailTick++;
    renderCard();
    if (panelOpen("agent")) renderAgent();
  }, 10_000);
  // So does "2 min ago" of a building under construction, in the card and in Places.
  setInterval(() => {
    const info = app.construction;
    if (!info || info.types.length + info.newFiles.length === 0) return;
    constructionTick++;
    renderCard();
    if (panelOpen("places")) renderPlaces();
  }, 30_000);

  app.subscribe((event) => {
    switch (event.type) {
      case "changed":
        return refresh();
      case "details":
        if (event.details) {
          detailsById.set(event.details.id, event.details);
          detailsVersion++;
          if (code.showing?.type === event.details.id) code.refreshFloors();
        }
        // The filter bar of the lens Relations counts all relations of a building once its details are there.
        renderFilters();
        return renderCard();
      case "source":
        // Code that was not reached by following a relation starts a new way back.
        if (event.source === null || event.source.type !== trailType) trail.length = 0;
        // A narrow window has one sheet: the code that opens puts the panel away.
        if (event.source !== null && !code.isOpen && exclusive(layout) && cockpit.panel) setPanel(null, false);
        code.show(event.source);
        return refresh();
      case "sourceChanges":
        return code.showChanges(event.changes);
      case "live":
        if (event.note) say(event.note.text);
        return refresh();
      case "members":
        return search.showMembers(event.query, event.hits, event.more);
      case "memberRelations":
        relationsById.set(event.relations.id, event.relations);
        return code.refreshRelations();
      case "understood": {
        const i = app.indexOf(event.id);
        say(understoodSaid(event.action, i === undefined ? event.id : app.labelOf(i)));
        return;
      }
      case "suggestion":
        suggest.hidden = event.text === null;
        suggestionText = event.text === null ? null : app.agent ? w("wantsToShow", { agent: app.agent, text: event.text }) : w("wantsToShowYours", { text: event.text });
        if (suggestionText !== null) suggestText.textContent = suggestionText;
        renderNotice();
        renderRail();
        return renderPanel();
      case "panel":
        // The agent named a panel beside its scene.
        return setPanel(event.panel, false);
      case "followed":
        // A new analysis renamed what the window remembers: back and forward show the renamed buildings.
        history.follow(event.next);
        // A selected type that went came back as its probable successor: an estimate, said as one.
        if (event.estimate && event.estimate.length > 0) say(probablyFollowedText(event.estimate, shortName));
        return;
      case "tour": {
        // A tour that starts or plays on closes the build mode: the later one wins.
        const before = lastTour;
        lastTour = event.tour ? { id: event.tour.id, state: event.tour.state } : null;
        if (app.build.on && tourStarts(before, event.tour)) toggleBuild(false, w("buildClosedForTour"));
        // The station's scene follows; its text starts once the camera has arrived (`tourArrived`).
        return playback.update(event.tour);
      }
      case "city": {
        // A new analysis or surveying anew: done, undone, or refused.
        const note = event.note;
        if (note.kind === "surveyed" || note.kind === "undone") {
          // The steps of the build mode name lots of the city before: they cannot be taken back any more.
          app.build.history.clear();
          surveyAsked = false;
          app.frameLand();
          if (note.kind === "surveyed" && note.info.moved > 0) say(note.text, { label: undoActionLabel(), run: undoSurvey });
          else say(note.text);
        } else say(note.action === "reanalyze" ? reanalyzeRefusedText(note.code, note.message) : note.text);
        // A resurvey and its undo are also said in the bar of the build mode, until the next step there.
        if (note.kind !== "refused" || note.action !== "reanalyze") surveyNote = { text: note.text, mark: app.build.history.nextUndo() ?? null };
        return refresh();
      }
      case "layerStyle":
        // The layer direction: taken, refused, or no answer from an older server.
        say(event.note.text);
        return refresh();
      case "tourSaved":
        return say(savedLine(event.file, event.origin));
      case "tourArrived":
        return playback.arrived(event.id, event.index, event.durationMs, event.fallback, event.camera);
      case "build": {
        // Saved, undone, redone, or refused with the server's reason (the city follows by itself).
        const pair = event.note.crossing;
        const c = city();
        const a = pair ? app.indexOf(pair[0]) : undefined;
        const b = pair ? app.indexOf(pair[1]) : undefined;
        // Across a district border the swap becomes the offer of a proposal for the agent.
        crossing = c && a !== undefined && b !== undefined ? crossingOffer(c, a, b, app.labelOf(a)) : null;
        // A building that stood at the square or the edge was set to normal with the swap or the move.
        const placed = (event.note.placed ?? []).map((p) => ` ${p.was === "square" ? w("wasSquare", { name: shortName(p.id) }) : w("wasEdge", { name: shortName(p.id) })}`).join("");
        if (crossing) say(event.note.text);
        else if (event.note.kind === "done") say(w("saved", { text: placed ? `${event.note.text.replace(/\.$/, "")}.${placed}` : event.note.text }));
        else say(event.note.text);
        return refresh();
      }
      case "proposal":
        // The order copied the sentence for the chat already; everything else is said.
        if (event.note.kind !== "ordered") say(event.note.text);
        return refresh();
      case "facts": {
        // A domain map written (the drafts are now the map) or refused, a part on request refused or not answered.
        const note = event.note;
        if (note.kind === "domainWritten" && (note.answer.written || note.answer.call)) domainDrafts.clear();
        if (note.kind === "layersWritten" && (note.answer.written || note.answer.call)) layerDrafts.clear();
        say(factsNoteText(note));
        if (note.kind === "domainWritten") {
          const refused = refusedText(note.answer, (id) => labelOfId(id) ?? id);
          if (refused) say(refused);
        }
        return refresh();
      }
      case "error":
        console.warn(`[codecivitas] ${event.code}: ${event.message}`);
        if (event.request === "source") code.showProblem(() => sourceProblemText(event.code, event.message), app.scene.open ? app.label(app.scene.open.symbol) : undefined);
        // A save refused because the tour's file changed on disk: the box of the editor says it, in the window's
        // language and with the choices; the server's English text would only repeat it as a toast.
        if (event.code === "bad-tour" && tourEditing && diskConflictInBox(app.tour, lastTourSave, event.message)) return showTourConflict();
        // A new tour refused (an older server, a text empty once cleaned): the form stays as typed, the reason below.
        if ((event.code === "bad-tour" || event.code === "no-tour") && tourNew.waiting) tourNew.refused();
        const refusal = understoodRefusal(event.code, event.message);
        if (refusal) say(refusal);
        if (event.code === "bad-bookmark" || event.code === "bad-note" || event.code === "bad-todo" || event.code === "no-solution" || event.code === "no-tour" || event.code === "bad-tour" || event.code === "demo-unavailable") say(serverErrorText(event));
        return;
    }
  });

  // --- input ------------------------------------------------------------------------------------------------

  // Any input ends what the view does by itself (turning above the building land, first flight). Listening in
  // the capture phase of the document comes before every other handler, the camera's included. A click or key
  // that skipped the flight does nothing else.
  let skippedBy: Event | null = null;
  const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock", "NumLock", "ScrollLock", "ContextMenu"]);
  const rawInput = (e: Event) => {
    if (e instanceof KeyboardEvent && (e.ctrlKey || e.metaKey || e.altKey || MODIFIER_KEYS.has(e.key))) return;
    // The card after the first flight takes its own clicks and keys; anything else closes it. The tour bar's buttons
    // and its question field are no user input either (contracts, "Tours").
    // Nor the sound switch of the first flight and Tab to reach it, nor the key V, which switches the sound of whatever
    // runs (flight, tour, guide) and goes no further, wherever the focus is.
    if (!(e instanceof KeyboardEvent && singleKeyBlocked(e)) && tourSound.soundKey(e)) return;
    if ((e.target instanceof Node && (welcome.contains(e.target) || tourBar.contains(e.target))) || tourSound.spares(e)) return;
    skippedBy = app.userInput() === "flight" ? e : null;
    // The user works in the city: the notice of the chronicle may go by itself a while after (they saw it).
    if (!(e.target instanceof Node && noticeBox.contains(e.target))) notice.userInput();
  };
  doc.addEventListener("pointerdown", rawInput, true);
  doc.addEventListener("keydown", rawInput, true);
  doc.addEventListener("wheel", rawInput, { capture: true, passive: true });

  // Floors of the opened building: the pointer names the floor under it, a click goes to its member.
  const floorTip = $("floor-tip");
  let tipSlab: number | null = null;
  const hoverFloor = (slab: number | null, x: number, y: number) => {
    app.hoverFloor(slab);
    canvas.style.cursor = slab === null ? "" : "pointer";
    floorTip.hidden = slab === null;
    if (slab === null) return void (tipSlab = null);
    if (slab !== tipSlab) floorTip.textContent = app.floorTitle(slab);
    tipSlab = slab;
    const win = doc.defaultView;
    const w = floorTip.offsetWidth;
    floorTip.style.left = `${Math.max(4, Math.min((win?.innerWidth ?? 1e4) - w - 4, x + 14))}px`;
    floorTip.style.top = `${Math.max(4, y + 18 + floorTip.offsetHeight > (win?.innerHeight ?? 1e4) ? y - floorTip.offsetHeight - 10 : y + 18)}px`;
  };
  // Any place of the city: the pointer names it and says what it is, at once and everywhere. A road, a
  // bridge, a package or a border crossing is named the same way, though it is not a node (`feature`).
  const placeTip = $("place-tip");
  let tipNode: number | null = null;
  let tipFeature = "";
  /** What the lens says of a building in a few words (the sign under the pointer, the dots of the panel Structure). */
  const lensHoverWord = (c: CityPackage, building: number): string | null => {
    const lens = app.scene.lens;
    return lens === "complexity"
      ? complexityHover(c, building, shownMetric(c, app.scene.metric))
      : lens === "hotspots"
      ? hotspotsHover(c, app.hotspotHistory, building, shownHotspotMetric(c, app.scene.metric))
      : lens === "layers"
        ? classText(c, shownLayerMetric(app.scene.metric), building)
        : lens === "impact"
          ? impactHover(c, app.impact, building)
          : lens === "architecture"
            ? architectureHover(c, app.architecture, building)
            : lens === "path"
              ? pathHover(c, app.pathAnswer, building, app.pathView)
              : lens === "domain"
              ? domainHover(app.factInput, building, app.domainPreview)
              : lens === "security"
              ? securitySightOf(app.scene.metric) === "routes"
                ? routesHover(app.factInput, building)
                : securityHover(app.factInput, building)
              : lens === "health"
              ? healthHover(app.factInput, building, app.healthView)
              : lens === "effects"
              ? effectsHover(app.factInput, building)
              : lens === "wiring"
              ? wiringHover(app.factInput, building, app.scene.metric)
              : null;
  };
  const hoverPlace = (node: number | null, x: number, y: number, feature: LandFeature | null = null, words: string | null = null) => {
    const c = city();
    const key = words ?? (feature ? JSON.stringify(feature) : "");
    const base = !c ? null : (words ?? (feature ? landHover(c, feature) : node === null ? null : hoverText(c, node)));
    // A building under construction says so (the scaffold is not a node of its own).
    const site = c && !words && !feature && node !== null && c.kind[node] === NodeKind.Building ? constructionWord(app.construction, app.idOf(node)) : null;
    // The lenses that count add their word: "lines 1,234 · very high", "Domain, derived from names".
    const building = c && !words && !feature && node !== null && c.kind[node] === NodeKind.Building ? node : null;
    const lensWord = building === null || !c ? null : lensHoverWord(c, building);
    const text = base === null ? null : [base, lensWord, site].filter((t) => t).join(" · ");
    placeTip.hidden = text === null;
    if (text === null) {
      tipFeature = "";
      return void (tipNode = null);
    }
    if (node !== tipNode || key !== tipFeature || placeTip.textContent !== text) placeTip.textContent = text;
    tipNode = node;
    tipFeature = key;
    const win = doc.defaultView;
    const w = placeTip.offsetWidth;
    placeTip.style.left = `${Math.max(4, Math.min((win?.innerWidth ?? 1e4) - w - 4, x + 14))}px`;
    placeTip.style.top = `${Math.max(4, y + 18 + placeTip.offsetHeight > (win?.innerHeight ?? 1e4) ? y - placeTip.offsetHeight - 10 : y + 18)}px`;
  };
  const clickFloor = (slab: number) => {
    // Operating the building is a user activity like dragging the city.
    app.noteCamera();
    const target = app.floorAt(slab);
    if (!target) return say(w("memberPlaceUnknown"));
    openMember(target.type, target.floor);
  };

  // Landscape and abroad: a click on a road, a bridge, a package or a border crossing shows its card
  // next to the pointer. The card stays until the next click or key; nothing of it is a node, so the selection card
  // and the path bar stay with the city.
  const landCardBox = $("land-card");
  const closeLandCard = () => {
    landCardBox.hidden = true;
  };
  const openLandCard = (card: { title: string; kind: string; warning?: string | null; lines: readonly string[] }, x: number, y: number) => {
    landCardBox.textContent = "";
    landCardBox.append(h(doc, "div", { cls: "title", text: card.title }), h(doc, "div", { cls: "muted", text: card.kind }));
    if (card.warning) landCardBox.append(h(doc, "div", { cls: "warning", text: card.warning }));
    for (const line of card.lines) landCardBox.append(h(doc, "div", { cls: "line", text: line }));
    landCardBox.hidden = false;
    dropPlaceTip();
    const win = doc.defaultView;
    const w = landCardBox.offsetWidth;
    const hgt = landCardBox.offsetHeight;
    landCardBox.style.left = `${Math.max(4, Math.min((win?.innerWidth ?? 1e4) - w - 4, x + 16))}px`;
    landCardBox.style.top = `${Math.max(4, y + 20 + hgt > (win?.innerHeight ?? 1e4) ? y - hgt - 12 : y + 20)}px`;
  };
  const showLandCard = (feature: LandFeature, x: number, y: number): boolean => {
    const c = city();
    const plain = c ? landCard(c, feature) : null;
    if (!c || !plain) return false;
    // The package audit: a harbour lot with a known vulnerability says so on its card, in every lens.
    const audit = feature.kind === "package" ? packageAuditLines(app.codeFacts.facts, plain.title) : { lines: [] };
    const card = audit.lines.length > 0 ? { ...plain, lines: [...audit.lines, ...plain.lines], ...(audit.warning && !plain.warning ? { warning: audit.warning } : {}) } : plain;
    openLandCard(card, x, y);
    // A package or a crossing abroad selects the cities whose projects use it: they are what one can go to. A road
    // or a bridge between two cities is read on its card; the selection stays as it is.
    if (feature.kind === "package" || feature.kind === "gate" || feature.kind === "country" || feature.kind === "special" || feature.kind === "carPark") {
      const ids = card.select.map((i) => c.strings[c.idRef[i]!]).filter((id): id is string => typeof id === "string");
      if (ids.length > 0) app.setSelection(ids);
    }
    return true;
  };
  // Any press, in the city or on a button, takes the card away; a click on the next bridge brings the next one.
  doc.addEventListener("pointerdown", closeLandCard, true);
  /** The road, bridge, package or crossing under the pointer, where no building or city is meant. */
  const featureAt = (x: number, y: number): LandFeature | null => renderer.pickFeature?.(x, y) ?? null;
  // Lens Changes: the brownfields this analysis left carry a frame. A click on one names the type that went
  // (a card next to the pointer: it has no building to select), or goes to the type that moved away from there.
  const clickChangeLot = (x: number, y: number): boolean => {
    const lot = changeMarks.at(x, y);
    if (!lot) return false;
    if (lot.kind === "left" && lot.node !== undefined) go(lot.node);
    else if (lot.gone && app.changes) openLandCard(goneCard(lot.gone, app.changes.since, labelOfId), x, y);
    else return false;
    return true;
  };

  let down: { x: number; y: number; moved: boolean } | null = null;
  let hoverPending: PointerEvent | null = null;
  let lastCameraNote = 0;
  const noteCamera = () => {
    const now = performance.now();
    if (now - lastCameraNote < CAMERA_NOTE_MS) return;
    lastCameraNote = now;
    app.noteCamera();
  };

  canvas.addEventListener("pointerdown", (e) => {
    down = { x: e.clientX, y: e.clientY, moved: skippedBy === e };
    canvas.focus();
  });
  // While the city moves under the pointer the sign would name what is no longer there.
  const dropPlaceTip = () => hoverPlace(null, 0, 0);
  canvas.addEventListener("pointermove", (e) => {
    if (down && e.buttons !== 0) {
      if (!down.moved && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) down.moved = true;
      if (down.moved) {
        noteCamera();
        dropPlaceTip();
      }
      return;
    }
    if (!hoverPending) requestAnimationFrame(() => {
      const event = hoverPending;
      hoverPending = null;
      if (!event) return;
      const node = renderer.pick(event.clientX, event.clientY);
      const slab = renderer.pickSlab(event.clientX, event.clientY);
      app.hover(node);
      hoverFloor(slab, event.clientX, event.clientY);
      // A road, a bridge or something abroad lies on the ground of the land or of a region, or outside the land:
      // there it is what the pointer means.
      const kind = node === null ? -1 : (city()?.kind[node] ?? -1);
      // Build mode: a building can be taken by the hand.
      if (slab === null && kind === NodeKind.Building && app.build.on && app.build.swapping === null) canvas.style.cursor = "grab";
      // A special place stands on the meadow of its city, maybe in front of a building: it is asked for everywhere.
      const found = slab === null ? featureAt(event.clientX, event.clientY) : null;
      // So is a car park: it lies on the free land of its city.
      const feature = found && (found.kind === "special" || found.kind === "carPark" || kind <= NodeKind.Region) ? found : null;
      if (feature?.kind === "special" && kind === NodeKind.Building) app.hover(null);
      // A brownfield this analysis left (lens Changes) says what stood there.
      const lot = slab === null && kind !== NodeKind.Building ? changeMarks.at(event.clientX, event.clientY) : null;
      const stood = lot ? changeLotHover(lot, (i) => app.labelOf(i)) : null;
      if (stood) canvas.style.cursor = "pointer";
      // On a floor of the opened building the floor is named instead.
      hoverPlace(slab === null ? node : null, event.clientX, event.clientY, feature, stood);
    });
    hoverPending = e;
  });
  canvas.addEventListener("pointerup", (e) => {
    const click = down !== null && !down.moved && e.button === 0;
    down = null;
    if (!click) return;
    // A click into the city puts a fleeting panel away (medium and narrow windows), and still does what it does.
    const before = cockpit.panel;
    if (cockpit.cityClicked(layout)) panelChanged(before, true);
    const add = e.ctrlKey || e.metaKey;
    // An aircraft at the airport: whose it is and since when, nothing else. Selection and view stay as they are.
    const agent = add ? null : renderer.pickAgent(e.clientX, e.clientY);
    if (agent !== null) return say(agentLine(agent, agent === app.agent ? app.agentSince : null, (at) => formatTime(at)));
    // A small aircraft there: whose tool calls it carries.
    const calls = add ? null : renderer.pickAgentCalls(e.clientX, e.clientY);
    if (calls !== null) return say(agentCallsLine(calls.name, calls.calls, calls.running));
    // A floor of the opened building: the code goes to its member.
    const slab = add ? null : renderer.pickSlab(e.clientX, e.clientY);
    if (slab !== null) return clickFloor(slab);
    const node = renderer.pick(e.clientX, e.clientY);
    // Build mode, choosing the building to swap with: the click names it instead of selecting it.
    if (app.build.on && app.build.swapping !== null && !add) {
      if (node === null || city()?.kind[node] !== NodeKind.Building) return say(w("swapClick"));
      const from = app.build.swapping;
      app.noteBuild(from);
      app.build.swapWith(app.idOf(node), w("swapped", { a: shortName(from), b: app.labelOf(node) }));
      return;
    }
    // The far end of an arc from a floor: the member there opens (flow C).
    const related = node === null || add ? null : app.relatedAt(node);
    if (related) return follow(related.type, related.id);
    // A brownfield this analysis left (lens Changes): the type that stood there.
    if (!add && (node === null || city()?.kind[node] !== NodeKind.Building) && clickChangeLot(e.clientX, e.clientY)) return;
    // A road, a bridge, a package, a border crossing: its card. They lie on open ground, never on a city.
    // A special place lies in its city: its card comes wherever the pointer meets it.
    if (!add) {
      const feature = featureAt(e.clientX, e.clientY);
      const open = node === null || (city()?.kind[node] ?? 9) <= NodeKind.Region;
      if (feature && (open || feature.kind === "special" || feature.kind === "carPark") && showLandCard(feature, e.clientX, e.clientY)) return;
    }
    // Ctrl (Cmd) adds to the selection or takes out; a click on a collapsed arc end opens it; else it selects.
    if (node !== null && add) app.select(node, { toggle: true });
    else if (node === null || !app.expandRelation(node)) app.select(node);
  });
  canvas.addEventListener("pointerleave", () => {
    app.hover(null);
    hoverFloor(null, 0, 0);
    dropPlaceTip();
  });
  canvas.addEventListener("dblclick", (e) => {
    if (e.ctrlKey || e.metaKey) return;
    // On a floor the two clicks already went to its member; after following an arc the building is open already.
    if (renderer.pickSlab(e.clientX, e.clientY) !== null || performance.now() - followedAt < FOLLOW_GUARD_MS) return;
    const node = renderer.pick(e.clientX, e.clientY);
    if (node === null) return;
    // Opening a building shows its code and its floors.
    if (city()?.kind[node] === NodeKind.Building) {
      app.select(node);
      openBuilding(node);
    } else app.select(node, { fly: true });
  });
  // Dragging a building in the build mode. Attached after the listeners above, so a drag has the last word
  // on the line next to the pointer; everything else of it lives in `build-drag.ts`.
  buildDrag = attachBuildDrag({
    doc,
    canvas,
    app,
    renderer,
    tip: placeTip,
    allowed: (e) => skippedBy !== e,
    say,
    offer: (offer) => {
      crossing = offer;
      renderBuild();
    },
  });
  canvas.addEventListener("wheel", noteCamera, { passive: true });
  canvas.addEventListener("wheel", dropPlaceTip, { passive: true });
  canvas.addEventListener("wheel", closeLandCard, { passive: true });

  const typing = (t: EventTarget | null) => t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || (t instanceof HTMLElement && t.isContentEditable);
  // A focused select takes letters, digits and arrows itself (type-ahead, the next entry); Escape stays the window's.
  const choosing = (e: KeyboardEvent) => e.target instanceof HTMLSelectElement && e.key !== "Escape";
  // Keys of a tour, before the keys of the window: Space pauses and resumes, ← and → go to the previous
  // and next station (they drive sideways otherwise; A and D still do), Esc leaves the presentation, then ends the
  // tour, then closes the bar of an ended one. Only while the bar shows, never in a text field, a menu or a panel
  // whose lists use the arrows; Space on a button stays the button's.
  doc.addEventListener("keydown", (e) => {
    if (!playback.active || search.isOpen || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || typing(e.target) || choosing(e)) return;
    const tour = app.tour;
    if (!tour) return;
    const target = e.target instanceof Element ? e.target : null;
    const inBar = target !== null && tourBar.contains(target);
    const elsewhere = target !== null && !inBar && target !== canvas && target !== doc.body && target.closest(".panel, .menu, [role='dialog']") !== null;
    const key = e.key;
    let done = true;
    if (key === " " || key === "Spacebar") {
      if (elsewhere || (target !== null && target.closest("button, a, select, [role='menuitem'], [role='radio'], [role='checkbox']") !== null)) return;
      playback.control("toggle");
    } else if (key === "ArrowLeft" || key === "ArrowRight") {
      if (elsewhere || tour.state === "ended") return;
      playback.control(key === "ArrowLeft" ? "back" : "next");
    } else if (key === "Escape") {
      // A menu, the card of a road, the build mode and its questions, and the open panel the focus is in take their
      // Esc first.
      if (!landCardBox.hidden || app.build.on || doc.querySelector(".menu") !== null || (target !== null && panelBox.contains(target))) return;
      if (presenting) setPresenting(false);
      else if (tour.state === "ended") playback.dismiss();
      else playback.control("stop");
    } else done = false;
    if (!done) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  });
  doc.addEventListener("keydown", (e) => {
    if (search.isOpen) return;
    // F6 also leaves a text field: it walks the zones of the cockpit.
    if (e.key === "F6" && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      return focusZone(e.shiftKey);
    }
    if (typing(e.target) || choosing(e)) return;
    if (skippedBy === e) return e.preventDefault();
    const key = e.key;
    const ctrl = e.ctrlKey || e.metaKey;
    // Any key that does something takes the card of a road or a package away; Escape does nothing else then.
    if (!landCardBox.hidden) {
      closeLandCard();
      if (key === "Escape") return e.preventDefault();
    }
    // Build mode: undo and redo as in every editor (Ctrl+Z; Ctrl+Y or Ctrl+Shift+Z).
    if (app.build.on && ctrl && !e.altKey && (key === "z" || key === "Z" || key === "y" || key === "Y")) {
      e.preventDefault();
      return (key === "y" || key === "Y" || e.shiftKey) ? buildRedo() : buildUndo();
    }
    if (ctrl && (key === "k" || key === "K")) search.open();
    else if (ctrl && (key === "f" || key === "F") && code.isOpen) code.focusFind();
    else if (isSearchKey(e)) {
      // Ctrl+; (Strg+ü), as in Visual Studio: the search of the panel Structure, which opens for it.
      e.preventDefault();
      if (cockpit.panel !== "structure") togglePanel("structure");
      structurePanel.focusFilter();
    } else if (ctrl || (e.altKey && key !== "ArrowLeft" && key !== "ArrowRight")) return;
    // The setting "Single-key shortcuts" off: letters, digits and signs do nothing here (`single-keys.ts`).
    else if (singleKeyBlocked(e)) return;
    else if (shiftLensOf(e)) setLens(shiftLensOf(e)!);
    else if (key === "/") search.open();
    else if (e.altKey && key === "ArrowLeft") back();
    else if (e.altKey && key === "ArrowRight") forward();
    // In the code, a panel, a list or a menu Home and Backspace stay theirs (to the start; `key-scope.ts`).
    else if ((key === "Backspace" || key === "Home") && ownsHomeKeys(e.target)) return;
    else if (key === "Backspace") back();
    else if (key === "Home") app.frameLand();
    else if (key === "1") setLens("overview");
    else if (key === "2") setLens("relations");
    else if (key === "3") setLens("complexity");
    else if (key === "4") setLens("layers");
    else if (key === "6") setLens("impact");
    else if (key === "7") setLens("architecture");
    else if (key === "8") setLens("hotspots");
    else if (key === "5") setLens("path");
    else if (key === "0") setLens("unused");
    else if (key === "9") setLens("changes");
    else if (key === "i" || key === "I") app.replayFirstFlight();
    else if (key === "f" || key === "F") app.frameSelection();
    else if (key === "Enter" && e.target === canvas && app.scene.select.length > 0) app.frameSelection();
    else if (key === "l" || key === "L") toggleList();
    else if (key === "c" || key === "C") toggleCode();
    else if (key === "b" || key === "B") openBookmarkForm();
    else if (key === "t" || key === "T") openTodoForSelection();
    else if (key === "m" || key === "M") toggleMap();
    else if (key === "p" || key === "P") togglePanel(null);
    else if (key === "o" || key === "O") toggleStructure();
    else if (key === "z" || key === "Z") toggleBuild();
    else if (key === "Escape") {
      if (closeMenus()) return;
      // An explanation of the provider is on top of the city.
      if (livePanels.explaining) {
        app.live.closeExplanation();
        e.preventDefault();
        return;
      }
      // In the build mode Esc steps out of it: first the swap or the question being asked, then the mode itself.
      if (app.build.on) {
        if (app.build.swapping !== null) app.build.startSwap(null);
        else if (app.build.moving !== null) app.build.startMove(null);
        else if (crossing) {
          crossing = null;
          renderBuild();
        } else if (resetAsked || surveyAsked) {
          resetAsked = false;
          surveyAsked = false;
          renderBuild();
        } else toggleBuild(false);
        e.preventDefault();
        return;
      }
      // One step back: a fleeting panel first, then the code (back along the relations that were followed, one
      // member per press), then the selection, and a docked panel last.
      if (cockpit.closesFirst(layout)) closePanel();
      else if (code.isOpen) {
        if (!stepBack()) app.closeCode();
      } else if (app.scene.select.length > 0) app.select(null);
      else if (cockpit.panel) closePanel();
    } else if (key === "r" || key === "R") setLens(app.scene.lens === "relations" ? "overview" : "relations");
    else return;
    e.preventDefault();
  });

  // Driving with the keyboard: W A S D or the arrows move, Q/E turn, PageUp/PageDown tilt, Shift is faster
  // (render/drive.ts). Keys go by position, so they lie under the same fingers on every layout. Arrows and the
  // page keys inside a panel or menu stay theirs (scrolling the code, moving through a menu). Driving counts as
  // user activity like dragging.
  const held = new Set<string>();
  let fast = false;
  const updateDrive = () => renderer.drive(driveInput(held, fast));
  const releaseKeys = () => {
    if (held.size === 0) return;
    held.clear();
    updateDrive();
  };
  doc.addEventListener("keydown", (e) => {
    if (e.key === "Shift") {
      fast = true;
      if (held.size > 0) updateDrive();
      return;
    }
    // W A S D Q E are single-key shortcuts too; the arrows and the page keys drive with the setting off as well.
    if (!isDriveKey(e.code) || e.ctrlKey || e.metaKey || e.altKey || search.isOpen || typing(e.target) || choosing(e) || skippedBy === e || singleKeyBlocked(e)) return;
    if ((e.code.startsWith("Arrow") || e.code.startsWith("Page")) && e.target instanceof Element && e.target.closest(".panel, .menu")) return;
    // The map from above keeps north up and looks straight down: turning and tilting are off there.
    if (app.mapView && isViewKey(e.code)) return;
    e.preventDefault();
    noteCamera();
    if (held.has(e.code)) return; // key repeat
    held.add(e.code);
    fast = e.shiftKey;
    updateDrive();
  });
  doc.addEventListener("keyup", (e) => {
    if (e.key === "Shift") {
      fast = false;
      if (held.size > 0) updateDrive();
    } else if (held.delete(e.code)) updateDrive();
  });
  // A key released while the window had no focus never sends its keyup.
  globalThis.addEventListener("blur", releaseKeys);
  doc.addEventListener("visibilitychange", () => {
    if (doc.hidden) releaseKeys();
  });

  $("suggest-apply").onclick = () => app.acceptSuggestion();
  $("suggest-dismiss").onclick = () => app.dismissSuggestion();
  overlay.onclick = () => {
    if (!app.isLeading) app.noteCamera();
  };

  // The search index of a large solution takes a moment; build it when the browser has nothing else to do.
  let preparedFor: unknown = null;
  app.subscribe((event) => {
    if (event.type !== "changed" || city() === preparedFor || city()?.stage !== "full") return;
    preparedFor = city();
    const idle = (globalThis as { requestIdleCallback?: (f: () => void) => void }).requestIdleCallback ?? ((f: () => void) => setTimeout(f, 200));
    idle(() => search.prepare());
  });

  // --- interface guide "Learn the interface": flow, card and voice in `guide-window.ts`, what it asks of the
  // window in `guide-host.ts`. A sample city (the demo, the practice tab) runs it in place; a solution opens the tab.
  const guide = new GuideWindow({
    doc,
    canvas,
    draft: questionDialog,
    speaker: tourSound.tourSpeaker(),
    clock: { now: () => performance.now(), setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) },
    inPlace: bridge.limits !== undefined,
    practice: options.guide ?? null,
    say,
    soundSettings: openSoundSettings,
    resized: (height) => {
      doc.documentElement.style.setProperty("--guide-h", `${height > 0 ? height + 8 : 0}px`);
      renderMap();
    },
    host: windowGuideHost({
      app,
      renderer,
      canvas,
      elements: { compass: $("compass"), search: $("search-open"), path, lensChip, filters, card, code: $("code"), mapbox: $("mapbox") },
      rail: (id) => railButtons.get(id) ?? null,
      draft: questionDialog,
      search,
      code,
      panel: () => cockpit.panel,
      openPanel,
      closePanel,
      setLens,
      openBuilding: (i) => openBuilding(i),
      openDraft: () => openQuestion(questionText(), card, undefined, true),
      codeLabel: () => w("code"),
      askLabel,
      lacksAgent: () => lacks("agent"),
      reducedMotion,
      begin: () => {
        app.firstStart.dismissWelcome();
        app.firstStart.cancel();
        // A tour ends, and its bar goes as well: "The tour has ended" would stand between the guide and the city.
        if (playback.active) {
          playback.control("stop");
          playback.dismiss();
        }
      },
      agent: () => app.agent ?? options.guide?.agent ?? null,
    }),
  });
  app.subscribe((event) => {
    if (event.type === "changed") guide.cityChanged();
  });
  guideOpen = () => guide.isOpen;
  // The key V switches the guide's voice while it is open, as the button of its card does.
  tourSound.connect("guide", { running: () => guide.isOpen, on: () => guide.guide.view().sound.on, toggle: () => guide.guide.toggleSound() });
  // Offered once after the first flight, beside search, relations and the question (the card shows once ever).
  welcome.querySelector(".actions")?.append(guide.entryButton(() => app.firstStart.dismissWelcome()));

  // Handles for manual checks in the console and for automated browser tests.
  // `renderer` is the one that draws now (the 3D city or the 2D map); `view` switches between them.
  const handles = { app, view: renderer, search, history, code, minimap, tour: playback, guide: guide.guide, postcard, openPostcard, language, setLanguage, setView, openPanel, toggleBuild, structure: structurePanel, measureRelations: () => measureRelations(app, renderer) };
  Object.defineProperty(handles, "renderer", { get: () => renderer.active, enumerable: true });
  Object.assign(globalThis, { __codecivitas: handles });

  refresh();
  void app.start();
  return app;
}

