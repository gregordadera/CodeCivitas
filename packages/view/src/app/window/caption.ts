/**
 * The caption of the first start and of a running analysis, the card after the first flight, and the tour sound.
 *
 * It is one part of `startWindow` (`../window.ts`), run once in the order of the page; what it shares with the other
 * parts goes through the context (`context.ts`).
 */

import { agentWaitCaption, analysisCard } from "../../ui/analysis.js";
import { TourSound } from "../tour-sound.js";
import { w } from "../window-text.js";
import { share, type WindowContext } from "./context.js";

export function setupCaption(ctx: WindowContext): void {
  const { doc, $, prefs, lacks, app, city, setLens, askLabel, openQuestion, search } = ctx;
  share(ctx, {
    get caption() { return caption; },
    get welcome() { return welcome; },
    get openSoundSettings() { return openSoundSettings; },
    get tourSound() { return tourSound; },
    get startPromptShown() { return startPromptShown; },
    set startPromptShown(value) { startPromptShown = value; },
    get renderCaption() { return renderCaption; },
    get suggest() { return suggest; },
    get suggestText() { return suggestText; },
  });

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
    if (ctx.presenting) ctx.setPresenting(false);
    ctx.openPanel("settings");
    const section = tourSound.settingsSection();
    // After the panel has drawn: the section in view and the focus on it (Tab goes on to its fields; the field of a
    // language without a voice is disabled, so no field is the right one to land on).
    setTimeout(() => {
      if (!section.isConnected) return;
      section.scrollIntoView({ block: "start", behavior: ctx.reducedMotion() ? "auto" : "smooth" });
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
}
