/**
 * The one object that implements `ViewAppHost` (`host.ts`): every member handed on to the part of the view app that
 * owns it, read when it is used. `ViewApp` fills `ViewAppParts` as it makes its parts, so a part may be made after the
 * host it is given.
 */

import type { FirstStart } from "../first-start.js";
import type { BuildMode } from "../build-mode.js";
import type { Proposals } from "../proposals.js";
import type { LiveRequests } from "../live.js";
import type { CityActions } from "../city-actions.js";
import type { LayerStyleRequests } from "../layer-style.js";
import type { FoldRequests } from "../fold-choice.js";
import type { SceneryChoice } from "../scenery-choice.js";
import type { ZoningOriginRequests } from "../zoning-origin.js";
import type { ShareRequests } from "../share-requests.js";
import type { CodeFactsSource } from "../code-facts.js";
import type { ViewAppHost } from "./host.js";
import type { ViewCore } from "./core.js";
import type { Navigation } from "./navigation.js";
import type { SceneDesk } from "./scenes.js";
import type { Reports } from "./reports.js";
import type { MessageDesk } from "./messages.js";
import type { SolutionLists } from "./solution-lists.js";
import type { ServerLink } from "./server-link.js";
import type { Footprints } from "./footprints.js";
import type { OpenedBuilding } from "./opened-building.js";
import type { LensPainter } from "./painter.js";
import type { LensSettings } from "./lens-settings.js";
import type { CityHistory } from "./city-history.js";
import type { Walks } from "./walks.js";

/** The parts of the view app, and what `ViewApp` holds itself. */
export interface ViewAppParts {
  core: ViewCore;
  nav: Navigation;
  scenes: SceneDesk;
  reports: Reports;
  messages: MessageDesk;
  lists: SolutionLists;
  link: ServerLink;
  trail: Footprints;
  opened: OpenedBuilding;
  painter: LensPainter;
  lenses: LensSettings;
  history: CityHistory;
  walks: Walks;
  /** `ViewApp` itself: the objects of the window it holds, and the version of what the user marked as understood. */
  app: {
    understoodVersion: number;
    readonly firstStart: FirstStart;
    readonly build: BuildMode;
    readonly proposals: Proposals;
    readonly cityActions: CityActions;
    readonly layerStyles: LayerStyleRequests;
    readonly folds: FoldRequests;
    readonly sceneries: SceneryChoice;
    readonly zoningOrigin: ZoningOriginRequests;
    readonly teamShare: ShareRequests;
    readonly codeFacts: CodeFactsSource;
    readonly live: LiveRequests;
  };
}

/** The host of the parts: what each part reads, sets and calls of the others (`host.ts`). */
export function makeHost(p: ViewAppParts): ViewAppHost {
  return {
    // ViewApp itself
    get build() { return p.app.build; },
    get cityActions() { return p.app.cityActions; },
    get codeFacts() { return p.app.codeFacts; },
    get firstStart() { return p.app.firstStart; },
    get layerStyles() { return p.app.layerStyles; },
    get folds() { return p.app.folds; },
    get live() { return p.app.live; },
    get proposals() { return p.app.proposals; },
    get sceneries() { return p.app.sceneries; },
    get zoningOrigin() { return p.app.zoningOrigin; },
    get teamShare() { return p.app.teamShare; },
    get understoodVersion() { return p.app.understoodVersion; },
    set understoodVersion(v) { p.app.understoodVersion = v; },
    // core.ts
    askDetails: (...a) => p.core.askDetails(...a),
    get bridge() { return p.core.bridge; },
    get byId() { return p.core.byId; },
    get city() { return p.core.city; },
    get cityArrivedAt() { return p.core.cityArrivedAt; },
    set cityArrivedAt(v) { p.core.cityArrivedAt = v; },
    get cityNo() { return p.core.cityNo; },
    get current() { return p.core.current; },
    set current(v) { p.core.current = v; },
    get detailsAsked() { return p.core.detailsAsked; },
    emit: (...a) => p.core.emit(...a),
    get flat() { return p.core.flat; },
    followProbably: (...a) => p.core.followProbably(...a),
    idOf: (...a) => p.core.idOf(...a),
    indices: (...a) => p.core.indices(...a),
    label: (...a) => p.core.label(...a),
    labelOf: (...a) => p.core.labelOf(...a),
    loadCity: (...a) => p.core.loadCity(...a),
    get look() { return p.core.look; },
    get map() { return p.core.map; },
    get monotonic() { return p.core.monotonic; },
    nextId: (...a) => p.core.nextId(...a),
    get now() { return p.core.now; },
    get options() { return p.core.options; },
    get renderer() { return p.core.renderer; },
    requestDetails: (...a) => p.core.requestDetails(...a),
    selectedIndices: (...a) => p.core.selectedIndices(...a),
    switchMap: (...a) => p.core.switchMap(...a),
    // navigation.ts
    afterSelectionChange: (...a) => p.nav.afterSelectionChange(...a),
    flyTo: (...a) => p.nav.flyTo(...a),
    requestArcs: (...a) => p.nav.requestArcs(...a),
    requestSelectedDetails: (...a) => p.nav.requestSelectedDetails(...a),
    restoreView: (...a) => p.nav.restoreView(...a),
    setLens: (...a) => p.nav.setLens(...a),
    // scenes.ts
    flushAcks: (...a) => p.scenes.flushAcks(...a),
    keepLocalScene: (...a) => p.scenes.keepLocalScene(...a),
    onScene: (...a) => p.scenes.onScene(...a),
    playLocal: (...a) => p.scenes.playLocal(...a),
    // reports.ts
    get carParksReported() { return p.reports.carParksReported; },
    checkSpecialHidden: (...a) => p.reports.checkSpecialHidden(...a),
    drawnCarParks: (...a) => p.reports.drawnCarParks(...a),
    drawnSpecial: (...a) => p.reports.drawnSpecial(...a),
    reportAfterFlight: (...a) => p.reports.reportAfterFlight(...a),
    reportRelationsIfChanged: (...a) => p.reports.reportRelationsIfChanged(...a),
    reportState: (...a) => p.reports.reportState(...a),
    sendUnsent: (...a) => p.reports.sendUnsent(...a),
    get specialReported() { return p.reports.specialReported; },
    userAction: (...a) => p.reports.userAction(...a),
    get userActiveAt() { return p.reports.userActiveAt; },
    // solution-lists.ts
    get bookmarkList() { return p.lists.bookmarkList; },
    set bookmarkList(v) { p.lists.bookmarkList = v; },
    get keptElsewhere() { return p.lists.keptElsewhere; },
    get ordersInfo() { return p.lists.ordersInfo; },
    set ordersInfo(v) { p.lists.ordersInfo = v; },
    get todoList() { return p.lists.todoList; },
    set todoList(v) { p.lists.todoList = v; },
    // server-link.ts
    get activity() { return p.link.activity; },
    get agent() { return p.link.agent; },
    get agentName() { return p.link.agentName; },
    set agentName(v) { p.link.agentName = v; },
    get generationNo() { return p.link.generationNo; },
    set generationNo(v) { p.link.generationNo = v; },
    get helloCount() { return p.link.helloCount; },
    set helloCount(v) { p.link.helloCount = v; },
    get layerStyle() { return p.link.layerStyle; },
    get leading() { return p.link.leading; },
    get linked() { return p.link.linked; },
    set linked(v) { p.link.linked = v; },
    get modelStatus() { return p.link.modelStatus; },
    set modelStatus(v) { p.link.modelStatus = v; },
    get online() { return p.link.online; },
    get offline() { return p.link.offline; },
    setLeading: (...a) => p.link.setLeading(...a),
    get statusSinceAt() { return p.link.statusSinceAt; },
    set statusSinceAt(v) { p.link.statusSinceAt = v; },
    syncAgents: (...a) => p.link.syncAgents(...a),
    get viewId() { return p.link.viewId; },
    set viewId(v) { p.link.viewId = v; },
    // footprints.ts
    applyTrail: (...a) => p.trail.applyTrail(...a),
    receiveTrail: (...a) => p.trail.receiveTrail(...a),
    get timelineNo() { return p.trail.timelineNo; },
    set timelineNo(v) { p.trail.timelineNo = v; },
    get timelineOffset() { return p.trail.timelineOffset; },
    set timelineOffset(v) { p.trail.timelineOffset = v; },
    get timelineWire() { return p.trail.timelineWire; },
    set timelineWire(v) { p.trail.timelineWire = v; },
    get trailDrawn() { return p.trail.trailDrawn; },
    set trailDrawn(v) { p.trail.trailDrawn = v; },
    get trailWire() { return p.trail.trailWire; },
    // opened-building.ts
    clearOpened: (...a) => p.opened.clearOpened(...a),
    coverageArrived: (...a) => p.opened.coverageArrived(...a),
    get cut() { return p.opened.cut; },
    set cut(v) { p.opened.cut = v; },
    get floorHover() { return p.opened.floorHover; },
    set floorHover(v) { p.opened.floorHover = v; },
    get lastDetails() { return p.opened.lastDetails; },
    set lastDetails(v) { p.opened.lastDetails = v; },
    memberFocus: (...a) => p.opened.memberFocus(...a),
    memberName: (...a) => p.opened.memberName(...a),
    get memberPending() { return p.opened.memberPending; },
    get memberRelations() { return p.opened.memberRelations; },
    get memberRequest() { return p.opened.memberRequest; },
    get memberRequests() { return p.opened.memberRequests; },
    get openType() { return p.opened.openType; },
    set openType(v) { p.opened.openType = v; },
    paintCutaway: (...a) => p.opened.paintCutaway(...a),
    requestMemberArcs: (...a) => p.opened.requestMemberArcs(...a),
    requestSource: (...a) => p.opened.requestSource(...a),
    restoreOpen: (...a) => p.opened.restoreOpen(...a),
    setOpenDetails: (...a) => p.opened.setOpenDetails(...a),
    sourceArrived: (...a) => p.opened.sourceArrived(...a),
    get sourceRequest() { return p.opened.sourceRequest; },
    get stack() { return p.opened.stack; },
    // painter.ts
    get arcsHeld() { return p.painter.arcsHeld; },
    set arcsHeld(v) { p.painter.arcsHeld = v; },
    get coloured() { return p.painter.coloured; },
    set coloured(v) { p.painter.coloured = v; },
    get hovered() { return p.painter.hovered; },
    set hovered(v) { p.painter.hovered = v; },
    get memberPaint() { return p.painter.memberPaint; },
    set memberPaint(v) { p.painter.memberPaint = v; },
    get paint() { return p.painter.paint; },
    set paint(v) { p.painter.paint = v; },
    get paintNo() { return p.painter.paintNo; },
    set paintNo(v) { p.painter.paintNo = v; },
    get paintedTogether() { return p.painter.paintedTogether; },
    get relations() { return p.painter.relations; },
    relationsContext: (...a) => p.painter.relationsContext(...a),
    repaint: (...a) => p.painter.repaint(...a),
    get shownColors() { return p.painter.shownColors; },
    set shownColors(v) { p.painter.shownColors = v; },
    get shownPalette() { return p.painter.shownPalette; },
    set shownPalette(v) { p.painter.shownPalette = v; },
    get spotlight() { return p.painter.spotlight; },
    set spotlight(v) { p.painter.spotlight = v; },
    get states() { return p.painter.states; },
    set states(v) { p.painter.states = v; },
    updateStates: (...a) => p.painter.updateStates(...a),
    visibleCounts: (...a) => p.painter.visibleCounts(...a),
    // lens-settings.ts
    get architecture() { return p.lenses.architecture; },
    get architectureShown() { return p.lenses.architectureShown; },
    get architectureSource() { return p.lenses.architectureSource; },
    get domainPreview() { return p.lenses.domainPreview; },
    get factInput() { return p.lenses.factInput; },
    get facts() { return p.lenses.facts; },
    get healthView() { return p.lenses.healthView; },
    get impact() { return p.lenses.impact; },
    get impactShown() { return p.lenses.impactShown; },
    get metricOf() { return p.lenses.metricOf; },
    get reading() { return p.lenses.reading; },
    rememberMetric: (...a) => p.lenses.rememberMetric(...a),
    get togetherOn() { return p.lenses.togetherOn; },
    set togetherOn(v) { p.lenses.togetherOn = v; },
    togetherPaint: (...a) => p.lenses.togetherPaint(...a),
    get understoodData() { return p.lenses.understoodData; },
    set understoodData(v) { p.lenses.understoodData = v; },
    get understoodOn() { return p.lenses.understoodOn; },
    set understoodOn(v) { p.lenses.understoodOn = v; },
    get understoodShown() { return p.lenses.understoodShown; },
    get unusedShown() { return p.lenses.unusedShown; },
    // city-history.ts
    applyConstruction: (...a) => p.history.applyConstruction(...a),
    applySignMarks: (...a) => p.history.applySignMarks(...a),
    get changes() { return p.history.changes; },
    get changesShown() { return p.history.changesShown; },
    get chronicleInfo() { return p.history.chronicleInfo; },
    set chronicleInfo(v) { p.history.chronicleInfo = v; },
    get chronicleNo() { return p.history.chronicleNo; },
    set chronicleNo(v) { p.history.chronicleNo = v; },
    get chronicleReceived() { return p.history.chronicleReceived; },
    set chronicleReceived(v) { p.history.chronicleReceived = v; },
    get churnCarried() { return p.history.churnCarried; },
    set churnCarried(v) { p.history.churnCarried = v; },
    get churnNo() { return p.history.churnNo; },
    set churnNo(v) { p.history.churnNo = v; },
    get churnShown() { return p.history.churnShown; },
    set churnShown(v) { p.history.churnShown = v; },
    get cityChanges() { return p.history.cityChanges; },
    set cityChanges(v) { p.history.cityChanges = v; },
    get cityChangesNo() { return p.history.cityChangesNo; },
    set cityChangesNo(v) { p.history.cityChangesNo = v; },
    get cityChangesPending() { return p.history.cityChangesPending; },
    set cityChangesPending(v) { p.history.cityChangesPending = v; },
    get codeSigns() { return p.history.codeSigns; },
    set codeSigns(v) { p.history.codeSigns = v; },
    get constructionInfo() { return p.history.constructionInfo; },
    set constructionInfo(v) { p.history.constructionInfo = v; },
    get constructionNo() { return p.history.constructionNo; },
    set constructionNo(v) { p.history.constructionNo = v; },
    get hotspotHistory() { return p.history.hotspotHistory; },
    receiveChurn: (...a) => p.history.receiveChurn(...a),
    get togetherHistory() { return p.history.togetherHistory; },
    // walks.ts
    get local() { return p.walks.local; },
    noteSummary: (...a) => p.walks.noteSummary(...a),
    get pathAnswer() { return p.walks.pathAnswer; },
    get pathView() { return p.walks.pathView; },
    get summaries() { return p.walks.summaries; },
    get tour() { return p.walks.tour; },
    get tourBrokenList() { return p.walks.tourBrokenList; },
    set tourBrokenList(v) { p.walks.tourBrokenList = v; },
    get tourBuiltinList() { return p.walks.tourBuiltinList; },
    set tourBuiltinList(v) { p.walks.tourBuiltinList = v; },
    get tourFileList() { return p.walks.tourFileList; },
    set tourFileList(v) { p.walks.tourFileList = v; },
    get tourInfo() { return p.walks.tourInfo; },
    set tourInfo(v) { p.walks.tourInfo = v; },
    get walkAsked() { return p.walks.walkAsked; },
  };
}
