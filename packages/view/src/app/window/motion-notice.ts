/**
 * The note when the system asks for less motion, at the foot of the city, and after it, at the same place, the note
 * that offers a landscape when a solution is opened for the first time.
 *
 * It is one part of `startWindow` (`../window.ts`), run once in the order of the page; what it shares with the other
 * parts goes through the context (`context.ts`).
 */

import { button, h } from "../../ui/dom.js";
import {
  detectMotionSystem,
  MotionNotice,
  motionNoticeView,
  motionSystemOf,
  motionTurnedOn,
  motionFollowsSystem,
  REDUCED_MOTION_CLASS,
  type MotionSystem,
} from "../motion.js";
import { SceneryNotice, sceneryNoticeView } from "../scenery-choice.js";
import { fillSceneryNotice } from "../../ui/scenery-notice.js";
import { localeVersion } from "../../i18n/i18n.js";
import { share, type WindowContext } from "./context.js";

export function setupMotionNotice(ctx: WindowContext): void {
  const {
    doc, $, prefs, motion, app, cockpit, city, say, card, suggest, win, playback, tourBar, notice, renderNotice,
  } = ctx;
  share(ctx, {
    get motionNotice() { return motionNotice; },
    get sceneryNotice() { return sceneryNotice; },
    get motionSystem() { return motionSystem; },
    set motionSystem(value) { motionSystem = value; },
    get guideOpen() { return guideOpen; },
    set guideOpen(value) { guideOpen = value; },
    get renderMotionNotice() { return renderMotionNotice; },
  });

  // --- motion: the note when the system turns it off --------------------------------------------------------------
  // A system that asks for less motion: the note says once what that means here (the city moves anyway with On, stands
  // still with Like the system), at the place of the start check and never together with it: after the first flight,
  // the card that follows it and the guide, never over a tour or a suggestion. The settings say the same for as long
  // as the system asks.
  const motionBox = $("motion-notice");
  const motionNotice = new MotionNotice(motion, prefs);
  // The landscape: offered once per browser where the note about motion stands, after it and never together with it.
  const sceneryBox = $("scenery-notice");
  const sceneryNotice = new SceneryNotice(app.sceneries, prefs);
  let sceneryKey = "";
  function renderSceneryNotice(blocked: boolean) {
    const was = sceneryNotice.shown;
    if (!sceneryNotice.update(blocked)) {
      if (was) {
        sceneryBox.hidden = true;
        sceneryKey = "";
        doc.documentElement.style.setProperty("--start-h", "0px");
        // The start check waited for the note; it may stand here now.
        queueMicrotask(() => renderNotice());
      }
      return;
    }
    const key = `${app.sceneries.scenery}|${ctx.night()}|${localeVersion()}`;
    if (key !== sceneryKey) {
      sceneryKey = key;
      fillSceneryNotice(doc, sceneryBox, sceneryNoticeView(app.sceneries.scenery, app.sceneries.keptHere), ctx.night(), (scenery) => {
        // Any answer is a choice, also "keep it"; should the host not take it, the note steps aside for this window.
        if (!app.sceneries.choose(scenery)) sceneryNotice.dismiss();
        renderNotice();
      });
    }
    sceneryBox.hidden = false;
    doc.documentElement.style.setProperty("--start-h", `${sceneryBox.offsetHeight + 8}px`);
  }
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
      ctx.presenting ||
      ctx.startPrompt.shown ||
      notice.shown !== null ||
      (ctx.layout === "narrow" && (!card.hidden || cockpit.panel !== null));
    const shown = motionNotice.update(blocked);
    renderSceneryNotice(blocked || shown);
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
    ctx.refresh();
  });
  motion.subscribe(() => {
    doc.documentElement.classList.toggle(REDUCED_MOTION_CLASS, motion.reduced);
    // The settings and the palette read differently, and the note goes when the facts answered it.
    ctx.refresh();
    renderNotice();
  });
}
