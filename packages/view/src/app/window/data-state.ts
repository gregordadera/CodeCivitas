/**
 * The data state in the location bar with the details of the analysis, the settings of the relations focus, the
 * notice of a lost server and the spoken change of the connection.
 *
 * It is one part of `startWindow` (`../window.ts`), run once in the order of the page; what it shares with the other
 * parts goes through the context (`context.ts`).
 */

import { EDGE_KINDS, type Focus, type KnownEdgeKind } from "@codecivitas/core";
import { ARC_KIND_COLORS } from "../../render/arc-style.js";
import { aicbSharedOf } from "../live.js";
import { button, h, openPopup, type PopupHandle } from "../../ui/dom.js";
import { linkChange, liveSayer, type LinkState } from "../../ui/live-say.js";
import { aicbSharedShort, analysisDetails, analysisLabel } from "../../ui/analysis.js";
import { dataState } from "../../ui/places.js";
import { lostWords } from "../server-lost.js";
import { locale } from "../../i18n/i18n.js";
import { kindWord, w } from "../window-text.js";
import { share, type WindowContext } from "./context.js";

export function setupDataState(ctx: WindowContext): void {
  const { doc, $, bridge, app, city, focusOf } = ctx;
  share(ctx, {
    get analysisContext() { return analysisContext; },
    get analysisNow() { return analysisNow; },
    get reanalyze() { return reanalyze; },
    get analysisBlock() { return analysisBlock; },
    get focusSettings() { return focusSettings; },
    get swatch() { return swatch; },
    get renderLost() { return renderLost; },
    get renderData() { return renderData; },
  });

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
    if (app.cityActions.reanalyze()) ctx.refresh();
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
        ctx.renderCaption();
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
}
