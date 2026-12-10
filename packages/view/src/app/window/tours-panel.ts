/**
 * The panel Tours: the tour running now with its editor, a new tour, and the saved tours of the solution.
 *
 * It is one part of `startWindow` (`../window.ts`), run once in the order of the page; what it shares with the other
 * parts goes through the context (`context.ts`).
 */

import { stationTitleIn, tourTitleIn, REPAIR_TOUR_NAME, REVIEW_TOUR_NAME } from "@codecivitas/core";
import { button, h } from "../../ui/dom.js";
import { TourEditor } from "../../ui/tour-editor.js";
import { TourNew } from "../../ui/tour-new.js";
import {
  composedUnsaved,
  draftTitle,
  newTourWords as nw,
  shownOriginLine,
  tourDraftRequest,
} from "../../ui/tour-new-text.js";
import {
  brokenLine,
  editorWords as ew,
  fileChangedLine,
  fileCheckLines,
  notSavedLine,
} from "../../ui/tour-edit-text.js";
import { saveSentence, stateLine, stationCount, tourFileRows } from "../../ui/tour-text.js";
import type { TourBarAction } from "../tour-player.js";
import { locale } from "../../i18n/i18n.js";
import { w } from "../window-text.js";
import { share, type WindowContext } from "./context.js";

export function setupToursPanel(ctx: WindowContext): void {
  const {
    doc, $, bridge, lacks, app, detailsOf, city, single, say, openQuestion, copyText, tourSound, playback, cityFirst,
    startTour, panelKeys, rebuild, section, item, para,
  } = ctx;
  share(ctx, {
    get tourEditing() { return tourEditing; },
    set tourEditing(value) { tourEditing = value; },
    get lastTourSave() { return lastTourSave; },
    set lastTourSave(value) { lastTourSave = value; },
    get showTourConflict() { return showTourConflict; },
    get tourNew() { return tourNew; },
    get renderTours() { return renderTours; },
  });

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
      // The curated tours of the solution (`.codecivitas/tours/`), read and checked by the server. A page that cannot
      // save (a city as one HTML file) carries them to play only: the user's own tours, without the note and the pencil.
      const rows = tourFileRows(app.tourFiles);
      const carried = lacks("save") && rows.length > 0;
      section(body, carried ? w("ownTours") : w("savedTours"));
      if (lacks("save")) {
        if (!carried) body.append(para(bridge.limits!.note("save"), "muted"));
      }
      // "New tour" above offers the request for the agent and composing one.
      else if (rows.length === 0) body.append(para(nw("noSaved")));
      rows.forEach((r, i) => {
        const running = tour?.file === r.name && tour.state !== "ended";
        const play = item(`${r.agent ? "✦ " : ""}${r.title}`, r.detail, () => startTour(r.name), { hint: w("playFromStart", { title: r.title }), pressed: running });
        const edit = carried ? null : button(doc, "✎", () => editTourFile(r.name), { cls: "remove", title: ew("editFile", { title: r.title }), attrs: { "aria-label": ew("editFile", { title: r.title }) } });
        body.append(edit ? h(doc, "div", { cls: "row-item" }, play, edit) : h(doc, "div", { cls: "row-item" }, play));
        // The check of the file, as `codecivitas tours check` prints it.
        for (const warning of [...r.warnings, ...fileCheckLines(app.tourFiles[i]!)]) body.append(para(warning, "note warn"));
      });
      if (app.tourFilesBroken.length > 0) {
        section(body, ew("brokenSection"));
        for (const b of app.tourFilesBroken) body.append(para(brokenLine(b), "note warn"));
        body.append(para(ew("checkHint")));
      }
      ctx.guide.toursSection(body);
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
}
