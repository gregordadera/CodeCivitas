/**
 * The two places the runtime calls of the provider show by themselves: the sheet with an
 * explanation, and the strip of the calls under way with their seconds and Cancel. A call never blocks the window: the
 * city stays usable while it runs. Every text of the provider is set as text (`markdown.ts`).
 */

import { plainLine } from "@codecivitas/core";
import { runningText, warmingText, type LiveRequests } from "../app/live.js";
import { messages } from "../i18n/i18n.js";
import { button, h } from "./dom.js";
import { renderMarkdown } from "./markdown.js";

const m = messages("live.panel", {
  title: { en: "Explanation", de: "Erklärung" },
  close: { en: "Close", de: "Schließen" },
  from: { en: "Written by AICB from its analysis; CodeCivitas does not check it.", de: "Von AICB aus seiner Analyse geschrieben; CodeCivitas prüft es nicht." },
  waiting: { en: "Asking AICB …", de: "Frage an AICB …" },
  failed: { en: "AICB did not explain it: {message}", de: "AICB hat es nicht erklärt: {message}" },
  clipped: { en: "Shortened: the explanation is longer than what is shown here.", de: "Gekürzt: Die Erklärung ist länger als das hier Gezeigte." },
  cut: { en: "The rest is not shown.", de: "Der Rest wird nicht gezeigt." },
  agentNotes: { en: "Notes from AICB (written for agents)", de: "Hinweise von AICB (für Agenten geschrieben)" },
  namesakes: { en: "Several symbols are named so ({count}): the text may cover them together.", de: "Mehrere Symbole heißen so ({count}): Der Text kann sie zusammen behandeln." },
  overloads: { en: "The text covers all {count} overloads of this name.", de: "Der Text behandelt alle {count} Überladungen dieses Namens." },
  cancel: { en: "Cancel", de: "Abbrechen" },
  runs: { en: "AICB at work", de: "AICB arbeitet" },
});

export class LivePanels {
  private readonly sheet: HTMLElement;
  private readonly strip: HTMLElement;
  private sheetKey = "";
  private stripKey = "";
  private texts: HTMLElement[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  /** What had the focus when the sheet came; it gets it back when the sheet goes. */
  private opener: HTMLElement | null = null;

  constructor(
    private readonly doc: Document,
    private readonly live: LiveRequests,
    private readonly now: () => number = () => Date.now(),
  ) {
    this.sheet = h(doc, "aside", { cls: "panel", attrs: { id: "explain", role: "dialog", "aria-labelledby": "explain-title" } });
    this.sheet.hidden = true;
    // A group, not a live region: the seconds would be read out every second.
    this.strip = h(doc, "div", { cls: "panel", attrs: { id: "live-run", role: "group" } });
    this.strip.hidden = true;
    doc.body.append(this.sheet, this.strip);
  }

  get explaining(): boolean {
    return !this.sheet.hidden;
  }

  render(): void {
    this.renderSheet();
    this.renderStrip();
    const running = (this.live.info?.running.length ?? 0) > 0 || this.live.info?.warming !== undefined;
    if (running && this.timer === null) this.timer = setInterval(() => this.renderStrip(), 1000);
    else if (!running && this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  dispose(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.sheet.remove();
    this.strip.remove();
  }

  private renderSheet(): void {
    const e = this.live.explanation;
    const key = e ? `${e.requestId}:${e.state}:${m("title")}` : "";
    if (key === this.sheetKey) return;
    this.sheetKey = key;
    const wasShown = !this.sheet.hidden;
    const active = this.doc.activeElement;
    const focusInSheet = active !== null && this.sheet.contains(active);
    this.sheet.textContent = "";
    this.sheet.hidden = !e;
    if (!e) {
      // The sheet goes: what opened it gets the focus back, if the focus was in the sheet (or fell out of it).
      const opener = this.opener;
      this.opener = null;
      const lost = focusInSheet || this.doc.activeElement === null || this.doc.activeElement === this.doc.body;
      if (wasShown && lost && opener !== null && opener.isConnected && opener.getClientRects().length > 0) opener.focus({ preventScroll: true });
      return;
    }
    if (!wasShown) this.opener = active instanceof HTMLElement && active !== this.doc.body ? active : null;
    const doc = this.doc;
    const name = plainLine(e.answer?.name ?? e.label, 200);
    const close = button(doc, "×", () => this.live.closeExplanation(), { title: m("close"), attrs: { "aria-label": m("close") } });
    this.sheet.append(h(doc, "header", {}, h(doc, "h2", { attrs: { id: "explain-title" } }, h(doc, "span", { cls: "muted", text: `${m("title")} · ` }), doc.createTextNode(name)), close));
    const body = h(doc, "div", { cls: "body", attrs: { tabindex: "0" } });
    if (e.state === "waiting") body.append(h(doc, "p", { cls: "muted", text: m("waiting") }), button(doc, m("cancel"), () => this.live.closeExplanation()));
    else if (e.state === "failed") body.append(h(doc, "p", { cls: "note warn", text: m("failed", { message: plainLine(e.message ?? "", 400) }) }));
    else if (e.answer) {
      const a = e.answer;
      body.append(h(doc, "p", { cls: "muted small", text: m("from") }));
      if (a.union && (a.covers ?? 0) > 1) body.append(h(doc, "p", { cls: "note", text: m(a.union, { count: a.covers! }) }));
      if (a.clipped) body.append(h(doc, "p", { cls: "note", text: m("clipped") }));
      body.append(renderMarkdown(doc, a.markdown, m("cut"), m("agentNotes")));
    }
    this.sheet.append(body);
    if (e.state !== "waiting") close.focus();
  }

  /**
   * The calls under way, and the warm-up of the provider while nothing else is asked (it cannot be cancelled: AICB
   * finishes loading anyway). The rows stay while the same calls run, so a focused Cancel keeps the focus.
   */
  private renderStrip(): void {
    const running = this.live.info?.running ?? [];
    const warming = running.length === 0 ? this.live.info?.warming : undefined;
    this.strip.hidden = running.length === 0 && !warming;
    this.strip.classList.toggle("quiet", warming !== undefined);
    const key = `${warming ? "warming" : running.map((r) => r.kind).join(",")}:${m("cancel")}`;
    if (key !== this.stripKey) {
      this.stripKey = key;
      this.strip.textContent = "";
      this.texts = [];
      this.strip.setAttribute("aria-label", m("runs"));
      const doc = this.doc;
      for (const run of running) {
        const text = h(doc, "span");
        this.texts.push(text);
        this.strip.append(h(doc, "div", { cls: "run" }, h(doc, "span", { cls: "spin", attrs: { "aria-hidden": "true" } }), text, button(doc, m("cancel"), () => this.live.cancel(run.kind), { cls: "link" })));
      }
      if (warming) {
        const text = h(this.doc, "span");
        this.texts.push(text);
        this.strip.append(h(this.doc, "div", { cls: "run" }, h(this.doc, "span", { cls: "spin", attrs: { "aria-hidden": "true" } }), text));
      }
    }
    if (warming) this.texts[0]!.textContent = warmingText(warming, this.now());
    running.forEach((run, k) => (this.texts[k]!.textContent = runningText(run, this.now())));
  }
}
