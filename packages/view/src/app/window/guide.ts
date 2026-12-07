/**
 * The interface guide "Learn the interface" in the window: its host, its voice and its entry after the first flight.
 *
 * It is one part of `startWindow` (`../window.ts`), run once in the order of the page; what it shares with the other
 * parts goes through the context (`context.ts`).
 */

import { GuideWindow } from "../guide-window.js";
import { windowGuideHost } from "../guide-host.js";
import { w } from "../window-text.js";
import { share, type WindowContext } from "./context.js";

export function setupGuide(ctx: WindowContext): void {
  const {
    doc, options, $, canvas, renderer, bridge, lacks, app, cockpit, say, setLens, askLabel, questionText,
    questionDialog, openQuestion, path, code, openBuilding, search, filters, card, welcome, openSoundSettings,
    tourSound, reducedMotion, playback, renderMap, lensChip, railButtons, openPanel, closePanel,
  } = ctx;
  share(ctx, {
    get guide() { return guide; },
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
  ctx.guideOpen = () => guide.isOpen;
  // The key V switches the guide's voice while it is open, as the button of its card does.
  tourSound.connect("guide", { running: () => guide.isOpen, on: () => guide.guide.view().sound.on, toggle: () => guide.guide.toggleSound() });
  // Offered once after the first flight, beside search, relations and the question (the card shows once ever).
  welcome.querySelector(".actions")?.append(guide.entryButton(() => app.firstStart.dismissWelcome()));
}
