/**
 * The tour bar at the foot of the city: playing a tour, presenting it, and starting a saved one.
 *
 * It is one part of `startWindow` (`../window.ts`), run once in the order of the page; what it shares with the other
 * parts goes through the context (`context.ts`).
 */

import type { TourInfo } from "@codecivitas/core";
import { stationTypes, tourMarks, type TourMarks } from "../understood.js";
import { TourBar } from "../../ui/tour-bar.js";
import { TourPlayback } from "../tour-player.js";
import { share, type WindowContext } from "./context.js";

export function setupTourBar(ctx: WindowContext): void {
  const {
    doc, $, bridge, lacks, motion, app, cockpit, panelOpen, city, go, say, renderFilters, copyText, markUnderstood,
    openSoundSettings, tourSound,
  } = ctx;
  share(ctx, {
    get win() { return win; },
    get reducedMotion() { return reducedMotion; },
    get tourBox() { return tourBox; },
    get playback() { return playback; },
    get presenting() { return presenting; },
    set presenting(value) { presenting = value; },
    get setPresenting() { return setPresenting; },
    get tourBar() { return tourBar; },
    get tourShown() { return tourShown; },
    set tourShown(value) { tourShown = value; },
    get lastTour() { return lastTour; },
    set lastTour(value) { lastTour = value; },
    get renderTourBar() { return renderTourBar; },
    get cityFirst() { return cityFirst; },
    get startTour() { return startTour; },
  });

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
    ctx.refresh();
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
      ctx.renderMap();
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
    ctx.renderNotice();
    ctx.renderRail();
    if (panelOpen("tours")) ctx.renderTours();
    // The lens Path offers to take a walk over while it plays; its key says when that changes.
    if (app.scene.lens === "path") {
      renderFilters();
      if (panelOpen("lenses")) ctx.renderLenses();
    }
  }
  /**
   * What plays in the city gets the city: in a narrow window the panel that started it lies over the lower half of
   * the city, and the bar of the tour over most of the rest. The bar has every control the panel has.
   */
  const cityFirst = () => {
    if (ctx.layout === "narrow" && cockpit.panel) ctx.closePanel();
  };
  /** Starts a saved tour of the solution (panel Tours, search). */
  const startTour = (name: string) => {
    cityFirst();
    return app.sendTour({ type: "tour.control", action: "start", file: name });
  };
  doc.addEventListener("visibilitychange", () => playback.setHidden(doc.hidden));
  // A step at the end of a station that fell into a dropped connection goes out again when it is back.
  bridge.onConnectionChange((connected) => playback.connectionChanged(connected));
}
