/**
 * The card of the interface guide and the ring that highlights the control a step explains.
 * Draws what `Guide.view()` says (`app/guide.ts`); every word comes from there or from the table below.
 *
 *   head   topic n of m and its title · topic list · sound · pause · end
 *   body   step n of m · the explanation (or what "Try it" asks for) · a note: done, shown, not on screen here
 *   acts   back · try it · show me · next (finish)
 *
 * Bottom centre of the city like the tour bar, above the tour bar, the prompt of the start check and the chronicle note
 * (it never covers them). It moves aside for the compass and the map, and up (to the top of the city, or just above
 * compass and map) when it would cover the control of the step or the compass and the map there (`guide-place.ts`);
 * where no place leaves that control free, its note says so.
 *
 * Keys: G moves the focus to the card from anywhere outside a text field; in the card ← and → go back and on, Esc
 * returns to the city. The buttons stay the same elements, so the focus stays where it was.
 *
 * While the draft of a question is open (a modal dialog, which makes the rest of the page inert), card and ring move
 * into the dialog, so "Next" and the rest stay reachable there too.
 *
 * The card also listens to what the user does (`GuideEvent`): dragging or wheeling the city, driving keys, Home, the
 * search keys, and a click on the control of the step. It never takes an input away from the window.
 */

import { isDriveKey } from "../render/drive.js";
import { localeVersion, messages } from "../i18n/i18n.js";
import { guideRegion, guideTitle, type Guide, type GuideCardView, type GuideTarget } from "../app/guide.js";
import { practiceText } from "../app/guide-practice.js";
import { ownsHomeKeys } from "../app/key-scope.js";
import { singleKeyBlocked, singleKeysOn } from "../app/single-keys.js";
import { soundSettingsHelp } from "../app/tour-player.js";
import { button, h, openMenu } from "./dom.js";
import { relabelSoundSettingsLink, soundSettingsLink } from "./flight-sound.js";
import { guidePlace, type GuidePlacement } from "./guide-place.js";

const m = messages("guide.card", {
  back: { en: "Back (←)", de: "Zurück (←)" },
  backShort: { en: "Back", de: "Zurück" },
  next: { en: "Next (→)", de: "Weiter (→)" },
  nextShort: { en: "Next", de: "Weiter" },
  finish: { en: "Finish", de: "Fertig" },
  finishTitle: { en: "End the guide", de: "Die Führung beenden" },
  tryIt: { en: "Try it", de: "Ausprobieren" },
  tryTitle: { en: "Do it yourself; the guide stays open and watches", de: "Selbst machen; die Führung bleibt offen und schaut zu" },
  showMe: { en: "Show me", de: "Zeig es mir" },
  showTitle: { en: "The guide does it in the sample city", de: "Die Führung macht es in der Beispielstadt vor" },
  topics: { en: "Topics", de: "Themen" },
  topicsTitle: { en: "All topics of the guide", de: "Alle Themen der Führung" },
  pause: { en: "Pause", de: "Anhalten" },
  resume: { en: "Resume", de: "Fortsetzen" },
  soundOff: { en: "Sound: off. Click to hear the guide (your system's voice) (V)", de: "Ton: aus. Klicken, um die Führung zu hören (die Stimme deines Systems) (V)" },
  soundOn: { en: "Sound: on. Click to switch it off (V)", de: "Ton: an. Klicken, um ihn auszuschalten (V)" },
  noSpeech: { en: "This browser cannot speak: text only", de: "Dieser Browser kann nicht sprechen: nur Text" },
  end: { en: "End the guide", de: "Führung beenden" },
  again: { en: "From the start", de: "Von vorn" },
  keys: { en: "G: to the guide · ← →: back and next · V: sound · Esc: to the city", de: "G: zur Führung · ← →: zurück und weiter · V: Ton · Esc: zur Stadt" },
  keysNoSingle: { en: "← →: back and next · Esc: to the city", de: "← →: zurück und weiter · Esc: zur Stadt" },
  visited: { en: "{title} ✓", de: "{title} ✓" },
  covered: {
    en: "The control lies under this card: the window is too small to show both. The text explains it; Next goes on.",
    de: "Das Bedienelement liegt unter dieser Karte: Das Fenster ist zu klein für beide. Der Text erklärt es; „Weiter“ geht weiter.",
  },
});

const SVG = "http://www.w3.org/2000/svg";
/** Symbols on a 24 × 24 grid, drawn like those of the tour bar. */
const ICONS: Record<string, { d: string; fill?: boolean }[]> = {
  pause: [{ d: "M8 5v14M16 5v14" }],
  play: [{ d: "M8 5l11 7-11 7z", fill: true }],
  sound: [{ d: "M4 9v6h4l5 4V5L8 9z", fill: true }, { d: "M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" }],
  mute: [{ d: "M4 9v6h4l5 4V5L8 9z", fill: true }, { d: "M17 9.5l5 5M22 9.5l-5 5" }],
  close: [{ d: "M6 6l12 12M18 6L6 18" }],
  list: [{ d: "M5 7h14M5 12h14M5 17h14" }],
};

/** A drag of the city counts from this many pixels on (a click does not move the camera). */
const DRAG_PX = 6;
/** How often the ring follows its control and the checks look at the window, while the guide is open. */
const FOLLOW_MS = 250;

export interface GuideCardHooks {
  guide: Guide;
  canvas: HTMLElement;
  /** The element of a control, where the window has one now. */
  element(target: GuideTarget): HTMLElement | null;
  /** The draft of a question: a modal dialog the card moves into while it is open. */
  draft: HTMLDialogElement | null;
  /** Search open: its keys are the search's. */
  searching(): boolean;
  /** The guide runs in the practice tab: the last card offers to close it. */
  practice: boolean;
  closeTab(): void;
  /** The card's height changed (0 when hidden). */
  resized(height: number): void;
  /**
   * What the card keeps clear of within the city (the compass and the map at the bottom left, the filter bar), and what
   * it rather does not cover when it moves (`soft`: the building card). See `guide-place.ts`.
   */
  keepClear?(): { obstacles: HTMLElement[]; within: HTMLElement; soft?: HTMLElement[] };
  /** Opens the tour sound settings (the note "no voice" links there); missing: no link. */
  soundSettings?(): void;
}

const typing = (t: EventTarget | null) => t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || (t instanceof HTMLElement && t.isContentEditable);

export class GuideCard {
  readonly root: HTMLElement;
  private readonly ring: HTMLElement;
  private readonly topicLine: HTMLElement;
  private readonly titleLine: HTMLElement;
  private readonly topics: HTMLButtonElement;
  private readonly sound: HTMLButtonElement;
  private readonly pause: HTMLButtonElement;
  private readonly close: HTMLButtonElement;
  private readonly stepLine: HTMLElement;
  private readonly text: HTMLElement;
  private readonly note: HTMLElement;
  private readonly noteText: HTMLElement;
  private readonly settingsLink: HTMLButtonElement | null;
  private readonly backButton: HTMLButtonElement;
  private readonly tryButton: HTMLButtonElement;
  private readonly showButton: HTMLButtonElement;
  private readonly nextButton: HTMLButtonElement;
  private readonly againButton: HTMLButtonElement;
  private readonly closeTabButton: HTMLButtonElement;
  private readonly keys: HTMLElement;
  private follow: ReturnType<typeof setInterval> | null = null;
  private height = -1;
  private view: GuideCardView | null = null;
  private dragFrom: { x: number; y: number } | null = null;
  private wordsAt = -1;
  /** Where the card stands outside the draft, and for which step it chose that (a new step starts from home). */
  private placement: GuidePlacement | null = null;
  private placedFor = "";
  /** The control of the step lies wholly under the card: its note says so. */
  private covered = false;

  constructor(
    private readonly doc: Document,
    private readonly hooks: GuideCardHooks,
  ) {
    const g = hooks.guide;
    this.root = h(doc, "section", { attrs: { id: "guide", class: "panel", role: "region" } });
    this.root.hidden = true;
    this.ring = h(doc, "div", { attrs: { id: "guide-ring", "aria-hidden": "true" } });
    this.ring.hidden = true;
    this.topicLine = h(doc, "span", { cls: "g-topic" });
    this.titleLine = h(doc, "b", { cls: "g-title" });
    this.topics = button(doc, "", () => this.openTopics(), { cls: "g-topics", attrs: { "aria-haspopup": "menu" } });
    this.sound = this.iconButton("mute", () => g.toggleSound());
    this.sound.setAttribute("aria-pressed", "false");
    this.pause = this.iconButton("pause", () => g.togglePause());
    this.close = this.iconButton("close", () => g.end());
    this.stepLine = h(doc, "div", { cls: "g-step muted" });
    this.text = h(doc, "p", { cls: "g-text", attrs: { "aria-live": "polite" } });
    this.noteText = h(doc, "span", {});
    const settings = hooks.soundSettings;
    this.settingsLink = settings ? soundSettingsLink(doc, () => settings()) : null;
    if (this.settingsLink) this.settingsLink.hidden = true;
    this.note = h(doc, "div", { cls: "g-note", attrs: { role: "status" } }, this.noteText, ...(this.settingsLink ? [this.settingsLink] : []));
    this.backButton = button(doc, "", () => g.back(), { cls: "g-back" });
    this.tryButton = button(doc, "", () => g.tryIt(), { cls: "g-try" });
    this.showButton = button(doc, "", () => g.showMe(), { cls: "g-show" });
    this.nextButton = button(doc, "", () => g.next(), { cls: "g-next primary" });
    this.againButton = button(doc, "", () => g.open(null), { cls: "g-again" });
    this.closeTabButton = button(doc, "", () => hooks.closeTab(), { cls: "g-close-tab" });
    this.keys = h(doc, "div", { cls: "g-keys muted" });
    this.root.append(
      h(doc, "div", { cls: "g-head" }, h(doc, "div", { cls: "g-titles" }, this.topicLine, this.titleLine), h(doc, "div", { cls: "g-tools" }, this.topics, this.sound, this.pause, this.close)),
      this.stepLine,
      this.text,
      this.note,
      h(doc, "div", { cls: "g-acts" }, this.backButton, h(doc, "span", { cls: "g-gap" }), this.tryButton, this.showButton, this.againButton, this.closeTabButton, this.nextButton),
      this.keys,
    );
    // The ring before the card: where the card has to cover part of a large control (the building card in a small
    // window), the ring runs under the card, not across its words.
    doc.body.append(this.ring, this.root);
    this.listen();
  }

  /** Draws the guide as it is now. */
  render(): void {
    const v = this.hooks.guide.view();
    this.view = v;
    const open = v.state !== "closed";
    const closing = !open && !this.root.hidden;
    const active = this.doc.activeElement;
    // The focus was in the card (End, Finish) or went with the closed draft: it goes to the city, not to nowhere.
    const refocus = closing && (active === null || active === this.doc.body || this.root.contains(active));
    if (this.root.hidden === open) this.root.hidden = !open;
    if (refocus) this.hooks.canvas.focus();
    if (!open) {
      this.stopFollowing();
      this.ring.hidden = true;
      this.covered = false;
      this.place();
      this.measure();
      return;
    }
    this.words();
    this.topicLine.textContent = v.state === "finished" ? guideTitle() : v.topicLine;
    this.titleLine.textContent = v.state === "finished" ? "" : v.title;
    this.stepLine.textContent = v.state === "open" ? v.stepLine : "";
    this.stepLine.hidden = v.state !== "open";
    if (this.text.textContent !== v.text) this.text.textContent = v.text;
    this.drawNote();
    this.root.classList.toggle("practicing", v.practicing);
    this.root.classList.toggle("paused", v.state === "paused");

    const finished = v.state === "finished";
    this.backButton.disabled = v.first;
    this.tryButton.hidden = !v.canTry || v.practicing;
    this.showButton.hidden = !v.canShow;
    this.againButton.hidden = !finished;
    this.closeTabButton.hidden = !(finished && this.hooks.practice);
    this.setLabel(this.nextButton, finished ? m("finish") : m("nextShort"), finished ? m("finishTitle") : m("next"));
    this.nextButton.classList.toggle("ready", v.note === "done" || v.note === "shown");
    this.pause.hidden = finished;
    this.setIcon(this.pause, v.state === "paused" ? "play" : "pause");
    this.setLabel(this.pause, "", v.state === "paused" ? m("resume") : m("pause"));
    this.setIcon(this.sound, v.sound.on ? "sound" : "mute");
    this.setLabel(this.sound, "", !v.sound.supported ? m("noSpeech") : v.sound.on ? m("soundOn") : m("soundOff"));
    this.sound.setAttribute("aria-pressed", String(v.sound.on));
    this.sound.disabled = !v.sound.supported;
    this.startFollowing();
    this.place();
    this.follow_();
    this.measure();
  }

  /** Moves the focus into the card (key G, the start of the guide). */
  focus(): void {
    if (this.root.hidden) return;
    const v = this.view;
    const first = v?.state === "paused" ? this.pause : this.nextButton;
    first.focus();
  }

  get shown(): boolean {
    return !this.root.hidden;
  }

  contains(node: Node | null): boolean {
    return node !== null && (this.root.contains(node) || this.ring.contains(node));
  }

  // --- drawing ----------------------------------------------------------------------------------------------------

  /** The words that change only with the language. */
  private words(): void {
    if (this.wordsAt === localeVersion()) return;
    this.wordsAt = localeVersion();
    this.root.setAttribute("aria-label", guideRegion());
    this.setLabel(this.backButton, m("backShort"), m("back"));
    this.setLabel(this.tryButton, m("tryIt"), m("tryTitle"));
    this.setLabel(this.showButton, m("showMe"), m("showTitle"));
    this.setLabel(this.againButton, m("again"), m("again"));
    this.setLabel(this.closeTabButton, practiceText("closeTab"), practiceText("closeTab"));
    this.setLabel(this.close, "", m("end"));
    this.topics.textContent = "";
    this.topics.append(this.icon("list"), h(this.doc, "span", { text: m("topics") }));
    this.topics.title = m("topicsTitle");
    // Single-key shortcuts off: G and V do nothing, the line names only the keys that work.
    this.keys.textContent = m(singleKeysOn() ? "keys" : "keysNoSingle");
  }

  /** The note: what the guide says (done, not on screen …), that the card covers its control, a sound problem. */
  private drawNote(): void {
    const v = this.view;
    if (!v) return;
    const problem = v.sound.on ? v.sound.problem : null;
    const covered = this.covered ? m("covered") : null;
    const noteText = [v.noteText, covered, problem].filter((t): t is string => !!t).join(" ");
    if (this.noteText.textContent !== noteText) this.noteText.textContent = noteText;
    if (this.settingsLink) {
      this.settingsLink.hidden = problem === null || !soundSettingsHelp(v.sound.reason);
      relabelSoundSettingsLink(this.settingsLink);
    }
    this.note.hidden = noteText === "";
    const absent = covered !== null || v.note === "hidden" || v.note === "agent" || v.note === "selection" || v.note === "map";
    const cls = `g-note${v.note === "done" ? " done" : absent ? " absent" : ""}`;
    if (this.note.className !== cls) this.note.className = cls;
  }

  /** The control of the step, where the window has one now (and the user can reach it). */
  private stepElement(): HTMLElement | null {
    const v = this.view;
    const target = v && v.state === "open" ? v.target : null;
    const el = target ? this.hooks.element(target) : null;
    // Behind the open draft a control cannot be reached.
    const draft = this.hooks.draft;
    if (el && draft?.open && el !== draft && !draft.contains(el)) return null;
    return el;
  }

  /** The ring around the control of the step; hidden when there is none on screen. */
  private follow_(): void {
    const target = this.view?.state === "open" ? this.view.target : null;
    const el = this.stepElement();
    const rect = el && el.getClientRects().length > 0 ? el.getBoundingClientRect() : null;
    // Only a control that can be seen gets a ring: not one under the dialog, the guide's card or another panel.
    const seen = !el || !rect || rect.width === 0 || rect.height === 0 ? "hidden" : target === "city" ? "seen" : this.seen(el, rect);
    // Under the card itself, though the card moved where it could (`guidePlace`): the card says so.
    const covered = seen === "card";
    if (covered !== this.covered) {
      this.covered = covered;
      this.drawNote();
    }
    if (seen !== "seen" || !rect) {
      this.ring.hidden = true;
      return;
    }
    // The city fills the window: its ring lies inside the edge.
    const inset = target === "city" ? 6 : -4;
    const s = this.ring.style;
    s.left = `${Math.round(rect.left + inset)}px`;
    s.top = `${Math.round(rect.top + inset)}px`;
    s.width = `${Math.max(0, Math.round(rect.width - 2 * inset))}px`;
    s.height = `${Math.max(0, Math.round(rect.height - 2 * inset))}px`;
    this.ring.classList.toggle("wide", target === "city");
    this.ring.hidden = false;
  }

  /**
   * Some part of the control is on top where it lies (`elementFromPoint` at its middle and four points around it): not
   * covered by the open draft, the guide's own card, a panel. The ring itself takes no pointer, so it never counts. A
   * control that lets the pointer through to the city (the compass) is found as the city below it. "card": nothing of
   * it shows, and the guide's own card lies on it.
   */
  private seen(el: HTMLElement, rect: DOMRect): "seen" | "card" | "hidden" {
    const view = this.doc.defaultView;
    const w = view?.innerWidth ?? Infinity;
    const hgt = view?.innerHeight ?? Infinity;
    const through = view?.getComputedStyle(el).pointerEvents === "none";
    const points: [number, number][] = [[0.5, 0.5], [0.2, 0.25], [0.8, 0.25], [0.2, 0.75], [0.8, 0.75]];
    let card = false;
    for (const [fx, fy] of points) {
      const x = rect.left + rect.width * fx;
      const y = rect.top + rect.height * fy;
      if (x < 0 || y < 0 || x >= w || y >= hgt) continue;
      const hit = this.doc.elementFromPoint(x, y);
      if (hit === null) continue;
      if (hit === el || el.contains(hit) || (through && hit === this.hooks.canvas)) return "seen";
      if (this.root.contains(hit)) card = true;
    }
    return card ? "card" : "hidden";
  }

  /** Inside the open draft (a modal dialog), else at the end of the page. */
  private place(): void {
    const draft = this.hooks.draft;
    const host = draft && draft.open && !this.root.hidden ? draft : this.doc.body;
    if (this.root.parentElement !== host) {
      // The ring never shows in its new place before it has measured its control there (`follow_`).
      this.ring.hidden = true;
      const focused = this.root.contains(this.doc.activeElement);
      if (host === draft) host.prepend(this.ring, this.root);
      else host.append(this.ring, this.root);
      this.root.classList.toggle("in-draft", host === draft);
      if (focused) this.focus();
    }
    this.moveAside(host !== draft);
  }

  /**
   * Out of the way (`guidePlace`): sideways of the compass and the map, as far as the city allows, and to the top of
   * the city when the card would cover the control of the step at the bottom. Measured from home every time (the
   * margins go and come back within one task, so nothing is drawn in between); a place is held while it fits.
   */
  private moveAside(free: boolean): void {
    const clear = this.hooks.keepClear?.();
    const style = this.root.style;
    style.marginLeft = "";
    style.marginBottom = "";
    if (!free || !clear || this.root.hidden) {
      this.placement = null;
      return;
    }
    const v = this.view;
    const step = v && v.state === "open" ? `${v.topicLine}\n${v.stepLine}` : "";
    const current = step === this.placedFor ? (this.placement?.place ?? null) : null;
    this.placedFor = step;
    const el = v?.target === "city" ? null : this.stepElement();
    const target = el && !el.hidden && el.getClientRects().length > 0 ? el.getBoundingClientRect() : null;
    const boxes = (els: HTMLElement[]) => els.filter((o) => !o.hidden && o.getClientRects().length > 0).map((o) => o.getBoundingClientRect());
    const p = guidePlace({
      home: this.root.getBoundingClientRect(),
      within: clear.within.getBoundingClientRect(),
      target: target && target.width > 0 && target.height > 0 ? target : null,
      keep: boxes(clear.obstacles),
      soft: boxes(clear.soft ?? []),
      current,
    });
    this.placement = p;
    if (p.dx > 0) style.marginLeft = `${Math.round(p.dx)}px`;
    if (p.dy > 0) style.marginBottom = `${Math.round(p.dy)}px`;
  }

  private measure(): void {
    // At the top of the city the card takes no room from what stands at the bottom (the toast); raised, it takes the
    // room up to its top.
    const place = this.placement?.place;
    const height = this.root.hidden || this.root.classList.contains("in-draft") || place === "top" ? 0 : this.root.offsetHeight + (place === "raised" ? Math.round(this.placement?.dy ?? 0) : 0);
    if (height === this.height) return;
    this.height = height;
    this.hooks.resized(height);
  }

  private startFollowing(): void {
    if (this.follow !== null) return;
    this.follow = setInterval(() => {
      this.place();
      this.follow_();
      // Some changes of the window reach the guide by no event (the search opened, the camera turned).
      this.hooks.guide.observe();
      this.measure();
    }, FOLLOW_MS);
  }

  private stopFollowing(): void {
    if (this.follow === null) return;
    clearInterval(this.follow);
    this.follow = null;
  }

  private openTopics(): void {
    const v = this.view;
    if (!v) return;
    // A menu outside the open draft would be inert: the draft of the practice goes.
    if (this.hooks.draft?.open) this.hooks.draft.close();
    openMenu(
      this.doc,
      this.topics,
      v.topics.map((t, k) => ({
        label: `${k + 1}. ${t.visited ? m("visited", { title: t.title }) : t.title}`,
        current: t.current,
        onPick: () => this.hooks.guide.goTo(k),
      })),
      m("topicsTitle"),
    );
    // The list lies over the card's level; it opens upwards, over the city, unless the card stands at its top.
    const menu = this.doc.body.lastElementChild;
    if (!(menu instanceof HTMLElement) || !menu.classList.contains("menu")) return;
    const r = this.topics.getBoundingClientRect();
    menu.style.zIndex = "10";
    const above = Math.round(r.top - 4 - menu.offsetHeight);
    menu.style.top = `${above >= 4 ? above : Math.round(r.bottom + 4)}px`;
  }

  // --- input ------------------------------------------------------------------------------------------------------

  private listen(): void {
    const g = this.hooks.guide;
    const canvas = this.hooks.canvas;
    const later = () => setTimeout(() => g.observe(), 0);
    canvas.addEventListener("pointerdown", (e) => {
      this.dragFrom = { x: e.clientX, y: e.clientY };
    });
    canvas.addEventListener("pointermove", (e) => {
      const from = this.dragFrom;
      if (!from || e.buttons === 0 || !g.isOpen) return;
      if (Math.hypot(e.clientX - from.x, e.clientY - from.y) < DRAG_PX) return;
      this.dragFrom = null;
      g.observe({ kind: "camera" });
    });
    canvas.addEventListener("pointerup", () => (this.dragFrom = null));
    canvas.addEventListener("wheel", () => g.isOpen && g.observe({ kind: "camera" }), { passive: true });
    // Seen before the window acts on it; the window's change is looked at a moment later.
    this.doc.addEventListener(
      "keydown",
      (e) => {
        if (!g.isOpen) return;
        const ctrl = e.ctrlKey || e.metaKey;
        if (ctrl && (e.key === "k" || e.key === "K")) {
          g.observe({ kind: "key", key: "search" });
          return void later();
        }
        // A letter, digit or sign the window leaves alone (single-key shortcuts off) moves nothing to count.
        if (typing(e.target) || this.contains(e.target as Node | null) || singleKeyBlocked(e)) return;
        if (!ctrl && !e.altKey && e.key === "/") g.observe({ kind: "key", key: "search" });
        else if (!ctrl && !e.altKey && e.key === "Home" && !ownsHomeKeys(e.target)) g.observe({ kind: "key", key: "Home" });
        else if (!ctrl && !e.altKey && isDriveKey(e.code) && !this.hooks.searching()) g.observe({ kind: "camera" });
        later();
      },
      true,
    );
    // A click on the control of the step.
    this.doc.addEventListener(
      "click",
      (e) => {
        const target = g.target;
        if (!target || !(e.target instanceof Node)) return;
        const el = this.hooks.element(target);
        if (el?.contains(e.target)) g.observe({ kind: "click", target });
        later();
      },
      true,
    );
    // G: to the card, from anywhere outside a text field and the search.
    this.doc.addEventListener("keydown", (e) => {
      if (!g.isOpen || e.ctrlKey || e.metaKey || e.altKey || e.repeat || typing(e.target) || this.hooks.searching() || singleKeyBlocked(e)) return;
      if (e.key !== "g" && e.key !== "G") return;
      if (this.contains(e.target as Node | null)) return;
      e.preventDefault();
      this.focus();
    });
    // In the card: ← back, → next, Esc to the city. Not inside the topic menu (it is not in the card).
    this.root.addEventListener("keydown", (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (e.key === "ArrowLeft") g.back();
      else if (e.key === "ArrowRight") g.next();
      else if (e.key === "Escape") this.hooks.canvas.focus();
      else return;
      e.preventDefault();
      e.stopPropagation();
    });
    const win = this.doc.defaultView;
    win?.addEventListener("resize", () => this.follow_());
  }

  // --- helpers ----------------------------------------------------------------------------------------------------

  private icon(name: string): SVGSVGElement {
    const svg = this.doc.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    for (const shape of ICONS[name] ?? []) {
      const path = this.doc.createElementNS(SVG, "path");
      path.setAttribute("d", shape.d);
      if (shape.fill) path.setAttribute("class", "fill");
      svg.append(path);
    }
    return svg;
  }

  private iconButton(name: string, onClick: () => void): HTMLButtonElement {
    const b = button(this.doc, "", onClick, { cls: "icon" });
    b.append(this.icon(name));
    b.dataset.icon = name;
    return b;
  }

  private setIcon(b: HTMLButtonElement, name: string): void {
    if (b.dataset.icon === name) return;
    b.dataset.icon = name;
    b.textContent = "";
    b.append(this.icon(name));
  }

  /** Visible text (empty for an icon button), and the title that also names it for screen readers. */
  private setLabel(b: HTMLButtonElement, text: string, title: string): void {
    if (text !== "" && b.textContent !== text) b.textContent = text;
    if (b.title !== title) b.title = title;
    if (b.getAttribute("aria-label") !== title) b.setAttribute("aria-label", text !== "" && text !== title ? `${text}: ${title}` : title);
  }
}
