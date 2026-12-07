/**
 * The start check: what is open for this solution, as a calm prompt at the foot of the city with the action for it.
 *
 * It is one part of `startWindow` (`../window.ts`), run once in the order of the page; what it shares with the other
 * parts goes through the context (`context.ts`).
 */

import { nextZone, ZONE_ORDER, type Zone } from "../../ui/cockpit.js";
import { button, h } from "../../ui/dom.js";
import { startCheck, type StartCheck } from "@codecivitas/core";
import {
  DONE_LINGER_MS,
  StartPrompt,
  startChatText,
  startCopyWords,
  startHintView,
  startLabel,
  startNoticeView,
  type StartActionId,
} from "../start-notice.js";
import { localeVersion } from "../../i18n/i18n.js";
import { share, type WindowContext } from "./context.js";

export function setupStartCheck(ctx: WindowContext): void {
  const {
    doc, $, canvas, lacks, unavailable, app, cockpit, city, say, openQuestion, code, card, renderList, renderCaption,
    suggest, playback, tourBar, top, rail, panelBox, panelTitle, panelBody, panelPin, codeBox, areaName, bodies,
    renderLenses, renderPlaces, renderTours, renderAgent, renderSettingsPanel, renderUpkeep, renderNotice, motionNotice,
  } = ctx;
  share(ctx, {
    get startPrompt() { return startPrompt; },
    get renderStart() { return renderStart; },
    get renderPanel() { return renderPanel; },
    get focusZone() { return focusZone; },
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
      ctx.presenting ||
      motionNotice.shown ||
      ctx.sceneryNotice.shown ||
      (ctx.layout === "narrow" && (!card.hidden || cockpit.panel !== null));
    const shown = startPrompt.update(check, blocked, now);
    // The waiting words and the analysis card at the foot of the city give way to the prompt, and come back after it.
    if (ctx.startPromptShown !== shown.prompt) {
      ctx.startPromptShown = shown.prompt;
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
}
