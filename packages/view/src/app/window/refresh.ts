/**
 * Drawing the whole window anew after every change of the view app, the clocks that age what it says, and the events
 * of the view app that need more than that.
 *
 * It is one part of `startWindow` (`../window.ts`), run once in the order of the page; what it shares with the other
 * parts goes through the context (`context.ts`).
 */

import type { CityPackage } from "@codecivitas/core";
import { memberRows, sourceProblemText } from "../../ui/code.js";
import { LivePanels } from "../../ui/live-panel.js";
import { liveTools } from "../../ui/live-blocks.js";
import { understoodRefusal, understoodSaid } from "../understood.js";
import { factsNoteText } from "../facts-panel.js";
import { refusedText } from "../domain-edit.js";
import { exclusive } from "../../ui/cockpit.js";
import { reanalyzeQueuedText, reanalyzeRefusedText } from "../../ui/analysis.js";
import { undoActionLabel } from "../city-actions.js";
import { viewOf } from "../../ui/history.js";
import { labelOf } from "../../ui/places.js";
import { probablyFollowedText } from "../follow.js";
import { tourStarts } from "../build-mode.js";
import { crossingOffer } from "../proposals.js";
import { diskConflictInBox, savedLine } from "../../ui/tour-edit-text.js";
import { serverErrorText } from "../../ui/server-error-text.js";
import { w } from "../window-text.js";
import { solutionName } from "../../ui/postcard.js";
import { share, type WindowContext } from "./context.js";

export function setupRefresh(ctx: WindowContext): void {
  const {
    doc, showVeil, app, history, cockpit, panelOpen, detailsById, relationsById, relationsAsked, detailsOf, city, say,
    domainDrafts, layerDrafts, backButton, forwardButton, renderPath, typeSimpleName, code, trail, labelOfId, search,
    renderAppearance, renderLost, renderData, renderFilters, renderPins, shortName, toggleBuild, undoSurvey,
    renderBuild, renderCard, renderLegend, renderCaption, suggest, suggestText, win, playback, renderTourBar, renderMap,
    placePointerEdge, renderStructure, layoutZones, setPanel, renderRail, renderLensChip, fitTopBar, renderPlaces,
    showTourConflict, tourNew, renderAgent, renderNotice, renderPanel,
  } = ctx;
  share(ctx, {
    get refresh() { return refresh; },
    get livePanels() { return livePanels; },
    get renderCodeTools() { return renderCodeTools; },
  });

  // --- refresh ------------------------------------------------------------------------------------------------

  let detailsFor: CityPackage | null = null;
  const refresh = () => {
    if (city() !== detailsFor) {
      // A new model: details and member lists of the old one are stale.
      detailsFor = city();
      detailsById.clear();
      ctx.detailsVersion++;
      relationsById.clear();
      relationsAsked.clear();
    }
    if (playback.active) renderTourBar();
    // A lens that hides the place pointed at, a new city, a panel that covers it: the arrow at the edge follows.
    placePointerEdge();
    if (!ctx.restoring && city()?.stage === "full") history.record(viewOf(app.scene, app.mapView));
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
    const member = type !== undefined && ctx.readingMember ? memberRows(detailsOf(type)).find((f) => f.id === ctx.readingMember) : undefined;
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
    ctx.chipFitFor = "";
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
    ctx.trailTick++;
    renderCard();
    if (panelOpen("agent")) renderAgent();
  }, 10_000);
  // So does "2 min ago" of a building under construction, in the card and in Places.
  setInterval(() => {
    const info = app.construction;
    if (!info || info.types.length + info.newFiles.length === 0) return;
    ctx.constructionTick++;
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
          ctx.detailsVersion++;
          if (code.showing?.type === event.details.id) code.refreshFloors();
        }
        // The filter bar of the lens Relations counts all relations of a building once its details are there.
        renderFilters();
        return renderCard();
      case "source":
        // Code that was not reached by following a relation starts a new way back.
        if (event.source === null || event.source.type !== ctx.trailType) trail.length = 0;
        // A narrow window has one sheet: the code that opens puts the panel away.
        if (event.source !== null && !code.isOpen && exclusive(ctx.layout) && cockpit.panel) setPanel(null, false);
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
        ctx.suggestionText = event.text === null ? null : app.agent ? w("wantsToShow", { agent: app.agent, text: event.text }) : w("wantsToShowYours", { text: event.text });
        if (ctx.suggestionText !== null) suggestText.textContent = ctx.suggestionText;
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
        const before = ctx.lastTour;
        ctx.lastTour = event.tour ? { id: event.tour.id, state: event.tour.state } : null;
        if (app.build.on && tourStarts(before, event.tour)) toggleBuild(false, w("buildClosedForTour"));
        // The station's scene follows; its text starts once the camera has arrived (`tourArrived`).
        return playback.update(event.tour);
      }
      case "city": {
        // A new analysis or surveying anew: done, undone, kept until the running analysis or the city is done, or refused.
        const note = event.note;
        // A city laid out anew by new layout rules: said once, nothing to undo.
        if (note.kind === "newRules") {
          say(note.text);
          return refresh();
        }
        if (note.kind === "surveyed" || note.kind === "undone") {
          // The steps of the build mode name lots of the city before: they cannot be taken back any more.
          app.build.history.clear();
          ctx.surveyAsked = false;
          app.frameLand();
          if (note.kind === "surveyed" && note.info.moved > 0) say(note.text, { label: undoActionLabel(), run: undoSurvey });
          else say(note.text);
        } else if (note.kind === "queued") say(reanalyzeQueuedText(note.after, note.message));
        else say(note.action === "reanalyze" ? reanalyzeRefusedText(note.code, note.message) : note.text);
        // A resurvey and its undo are also said in the bar of the build mode, until the next step there.
        if (note.kind === "surveyed" || note.kind === "undone" || note.action !== "reanalyze") ctx.surveyNote = { text: note.text, mark: app.build.history.nextUndo() ?? null };
        return refresh();
      }
      case "layerStyle":
        // The layer direction: taken, refused, or no answer from an older server.
        say(event.note.text);
        return refresh();
      case "share":
        // "Share with the team": written, up to date, or refused; the panel or the bar says it below its button too.
        say(event.note.text);
        return refresh();
      case "scenery":
        // Another landscape: every name and colour of the land is drawn again, as after a change of the language.
        if (event.note) say(event.note.text);
        return ctx.relocalize();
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
        ctx.crossing = c && a !== undefined && b !== undefined ? crossingOffer(c, a, b, app.labelOf(a)) : null;
        // A building that stood at the square or the edge was set to normal with the swap or the move.
        const placed = (event.note.placed ?? []).map((p) => ` ${p.was === "square" ? w("wasSquare", { name: shortName(p.id) }) : w("wasEdge", { name: shortName(p.id) })}`).join("");
        if (ctx.crossing) say(event.note.text);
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
        if (event.code === "bad-tour" && ctx.tourEditing && diskConflictInBox(app.tour, ctx.lastTourSave, event.message)) return showTourConflict();
        // A new tour refused (an older server, a text empty once cleaned): the form stays as typed, the reason below.
        if ((event.code === "bad-tour" || event.code === "no-tour") && tourNew.waiting) tourNew.refused();
        const refusal = understoodRefusal(event.code, event.message);
        if (refusal) say(refusal);
        if (event.code === "bad-bookmark" || event.code === "bad-note" || event.code === "bad-todo" || event.code === "no-solution" || event.code === "no-tour" || event.code === "bad-tour" || event.code === "demo-unavailable") say(serverErrorText(event));
        return;
    }
  });
}
