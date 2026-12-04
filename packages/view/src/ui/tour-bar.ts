/**
 * The tour bar of the window ("only during a tour: station, pause, next, subtitles, sound"). Draws
 * what `TourPlayback` holds; what it says comes from `tour-text.ts` (tested in Node). Everything of a tour is set
 * as text (`textContent`, text nodes), never as HTML: tours are foreign data.
 *
 *   head      back, pause / resume, next · "Station 2/5" (the station list) · station and tour title · who wrote it
 *             · language and level (when the texts have more than one) · text · sound · present · end
 *   flags     detour of the agent, outdated station, why it waits (paused, planning, ended), sound problems (no voice
 *             for the language: with a link to the tour sound settings)
 *   subtitle  the sentence read now; paused or with "Text" on, the whole text with the sentence marked
 *   foot      the evidence as chips (fly there, open the card) and the field for a question at the station
 *
 * The buttons and the field of the bar are no navigation: they never pause the tour by themselves. A chip or a name
 * in the text flies to the symbol, which is navigation, and the server pauses the tour.
 */

import {
  stationTitleIn,
  TOUR_LIMITS,
  tourTitleIn,
  type TourInfo,
  type TourStationInfo,
  type TourSymbol,
} from "@codecivitas/core";
import { soundSettingsHelp, type TourPlayback, type TourSnapshot } from "../app/tour-player.js";
import type { TourMarks, UnderstoodAction } from "../app/understood.js";
import { tourQuestion } from "../i18n/core/tour.js";
import { localeVersion, messages } from "../i18n/i18n.js";
import { moreTextDe, NOM_M } from "../i18n/core/more-de.js";
import { button, h, openMenu } from "./dom.js";
import { soundSettingsLink } from "./flight-sound.js";
import { shownOriginLine } from "./tour-new-text.js";
import {
  detourLine,
  outdatedLine,
  questionLine,
  stateLine,
  stationCount,
  stationEntries,
  symbolForCode,
  textChoices,
  type TourSentence,
} from "./tour-text.js";

export interface TourBarHooks {
  playback: TourPlayback;
  /**
   * The tour on screen is one the window plays itself (a walk along a path of the lens Path): no agent hears a question
   * at its stations, so the bar has no question field then. Missing: always the server's.
   */
  local?(): boolean;
  /** Display name of the agent from `hello`; null when unknown. */
  agent(): string | null;
  /** A symbol of the station was clicked: fly there and open its card (or the code of a member). */
  symbol(id: string): void;
  /** Copies a sentence for the chat; `done` starts the message that says so. */
  copy(text: string, done: string): void;
  say(text: string): void;
  /** Presentation: only the city and the bar. */
  present(on: boolean): void;
  presenting(): boolean;
  reducedMotion(): boolean;
  /** The types of the station the user can mark as understood, one by one; null: none. */
  marks?(): TourMarks | null;
  mark?(id: string, action: UnderstoodAction): void;
  /** The bar's height changed (0 when hidden), so the city's other floating parts can make room. */
  resized(height: number): void;
  /** Opens the tour sound settings (the line "no voice" links there); missing: no link. */
  soundSettings?(): void;
}

const SVG = "http://www.w3.org/2000/svg";
/** Symbols of the bar on a 24 × 24 grid; `fill` ones are filled, the others drawn with the line. */
const ICONS: Record<string, { d: string; fill?: boolean }[]> = {
  back: [{ d: "M15 5l-7 7 7 7" }],
  next: [{ d: "M9 5l7 7-7 7" }],
  pause: [{ d: "M8 5v14M16 5v14" }],
  play: [{ d: "M8 5l11 7-11 7z", fill: true }],
  again: [{ d: "M4 12a8 8 0 1 0 2.3-5.7M4 4v4h4" }],
  sound: [{ d: "M4 9v6h4l5 4V5L8 9z", fill: true }, { d: "M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" }],
  mute: [{ d: "M4 9v6h4l5 4V5L8 9z", fill: true }, { d: "M17 9.5l5 5M22 9.5l-5 5" }],
  present: [{ d: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" }],
  close: [{ d: "M6 6l12 12M18 6L6 18" }],
  down: [{ d: "M7 10l5 5 5-5" }],
};

const m = messages("tour.bar", {
  previous: { en: "Previous station (←)", de: "Vorige Station (←)" },
  pause: { en: "Pause (Space)", de: "Anhalten (Leertaste)" },
  next: { en: "Next station (→)", de: "Nächste Station (→)" },
  again: { en: "Play the tour again from the start (Space)", de: "Die Tour noch einmal von vorn spielen (Leertaste)" },
  resume: { en: "Resume: plays this station again (Space)", de: "Fortsetzen: spielt diese Station noch einmal (Leertaste)" },
  allStations: { en: "All stations of the tour", de: "Alle Stationen der Tour" },
  textChoice: { en: "Language and level of the texts (the facts stay the same)", de: "Sprache und Stufe der Texte (die Fakten bleiben gleich)" },
  text: { en: "Text", de: "Text" },
  textTitle: { en: "Show the whole text of the station, not only the sentence read now", de: "Den ganzen Text der Station zeigen, nicht nur den Satz, der gerade gelesen wird" },
  soundOff: { en: "Sound: off. Click to hear the tour (your system's voice) (V)", de: "Ton: aus. Klicken, um die Tour zu hören (die Stimme deines Systems) (V)" },
  soundOn: { en: "Sound: on. Click to switch it off (V)", de: "Ton: an. Klicken, um ihn auszuschalten (V)" },
  noSpeech: { en: "This browser cannot speak: subtitles only", de: "Dieser Browser kann nicht sprechen: nur Untertitel" },
  present: { en: "Present: only the city and the tour", de: "Präsentieren: nur die Stadt und die Tour" },
  leavePresent: { en: "Leave the presentation (Esc)", de: "Präsentation verlassen (Esc)" },
  end: { en: "End the tour (Esc)", de: "Tour beenden (Esc)" },
  closeBar: { en: "Close the tour bar", de: "Tourleiste schließen" },
  steps: { en: "Steps of the tour", de: "Schritte der Tour" },
  yourQuestion: { en: "Your question about this station", de: "Deine Frage zu dieser Station" },
  ask: { en: "Ask", de: "Fragen" },
  askAgent: { en: "Ask {agent} about this station …", de: "Frag {agent} zu dieser Station …" },
  askYourAgent: { en: "Ask your agent about this station …", de: "Frag deinen Agenten zu dieser Station …" },
  sentAgent: { en: "Question sent. The tour waits; {agent} reads it the next time it looks at CodeCivitas.", de: "Frage gesendet. Die Tour wartet; {agent} liest sie beim nächsten Blick in CodeCivitas." },
  sentYourAgent: { en: "Question sent. The tour waits; your agent reads it the next time it looks at CodeCivitas.", de: "Frage gesendet. Die Tour wartet; dein Agent liest sie beim nächsten Blick in CodeCivitas." },
  pausedResume: { en: "{state} Resume plays this station again.", de: "{state} „Fortsetzen“ spielt diese Station noch einmal." },
  held: { en: "Waits until the window is seen again.", de: "Wartet, bis das Fenster wieder zu sehen ist." },
  playAgain: { en: "Play again", de: "Noch einmal" },
  fromFirst: { en: "From the first station", de: "Ab der ersten Station" },
  close: { en: "Close", de: "Schließen" },
  closeBarEsc: { en: "Close the tour bar (Esc)", de: "Tourleiste schließen (Esc)" },
  flyThere: { en: "{label}: fly there and open its card (pauses the tour)", de: "{label}: hinfliegen und die Karte öffnen (hält die Tour an)" },
  evidence: { en: "Evidence", de: "Belege" },
  flyThereHint: { en: "Fly there and open its card", de: "Hinfliegen und die Karte öffnen" },
  moreEvidence: { en: "More evidence", de: "Weitere Belege" },
  // Evidence (der Beleg): types and members.
  more: { en: "{count} more: {list}", de: moreTextDe("{count} {weitere}: {list}", NOM_M) },
  copy: { en: "Copy for the chat", de: "Für den Chat kopieren" },
  copied: { en: "Copied.", de: "Kopiert." },
  stillPlanned: { en: "This station is still being planned.", de: "Diese Station wird noch geplant." },
  stationsMenu: { en: "Stations of the tour", de: "Stationen der Tour" },
  asWritten: { en: "As the tour was written", de: "Wie die Tour geschrieben wurde" },
  wordsOnly: { en: "Changes only the words, never the facts", de: "Ändert nur die Wörter, nie die Fakten" },
  choiceMenu: { en: "Language and level", de: "Sprache und Stufe" },
});

/** Evidence chips shown in the bar; the rest is behind "+N". */
const CHIPS_SHOWN = 6;

export class TourBar {
  private readonly back: HTMLButtonElement;
  private readonly play: HTMLButtonElement;
  private readonly next: HTMLButtonElement;
  private readonly stations: HTMLButtonElement;
  private readonly count: HTMLElement;
  private readonly stationTitle: HTMLElement;
  private readonly tourTitle: HTMLElement;
  private readonly origin: HTMLElement;
  private readonly textChoice: HTMLButtonElement;
  private readonly textToggle: HTMLButtonElement;
  private readonly sound: HTMLButtonElement;
  private readonly presentButton: HTMLButtonElement;
  private readonly close: HTMLButtonElement;
  private readonly flags: HTMLElement;
  private readonly text: HTMLElement;
  private readonly live: HTMLElement;
  private readonly progress: HTMLElement;
  private readonly evidence: HTMLElement;
  private readonly ask: HTMLFormElement;
  private readonly askButton: HTMLButtonElement;
  private readonly controls: HTMLElement;
  private readonly askInput: HTMLInputElement;
  private readonly understood: HTMLButtonElement;
  private marksKey = "";
  private readonly question: HTMLElement;
  private sentences: HTMLElement[] = [];
  private textKey = "";
  private chipsKey = "";
  private flagsKey = "";
  private questionKey = "";
  private progressKey = "";
  private liveText = "";
  /** The whole text stays open while the station plays (button "Text"). */
  private expanded = false;
  private height = -1;
  /** The language the fixed words of the bar were set in (`localeVersion`). */
  private wordsAt = -1;

  constructor(
    private readonly doc: Document,
    private readonly root: HTMLElement,
    private readonly hooks: TourBarHooks,
  ) {
    const p = hooks.playback;
    root.textContent = "";
    this.back = this.iconButton("back", m("previous"), () => p.control("back"));
    this.play = this.iconButton("pause", m("pause"), () => p.control("toggle"));
    this.next = this.iconButton("next", m("next"), () => p.control("next"));
    this.count = h(doc, "span", { cls: "count" });
    this.stations = button(doc, "", () => this.openStations(), { cls: "tb-stations", title: m("allStations"), attrs: { "aria-haspopup": "menu" } });
    this.stations.append(this.count, this.icon("down"));
    this.stationTitle = h(doc, "b", { cls: "tb-station" });
    this.tourTitle = h(doc, "span", { cls: "tb-tour muted" });
    this.origin = h(doc, "span", { cls: "tb-origin" });
    const titles = h(doc, "div", { cls: "tb-titles" }, this.stationTitle, this.tourTitle, this.origin);
    this.textChoice = button(doc, "", () => this.openTextChoice(), { cls: "tb-choice", title: m("textChoice"), attrs: { "aria-haspopup": "menu" } });
    this.textToggle = button(doc, m("text"), () => {
      this.expanded = !this.expanded;
      this.render();
    }, { cls: "tb-toggle", title: m("textTitle"), attrs: { "aria-pressed": "false" } });
    this.sound = this.iconButton("mute", m("soundOff"), () => p.setSound(!p.snapshot.sound));
    this.sound.setAttribute("aria-pressed", "false");
    this.presentButton = this.iconButton("present", m("present"), () => hooks.present(!hooks.presenting()));
    this.presentButton.setAttribute("aria-pressed", "false");
    this.close = this.iconButton("close", m("end"), () => p.control("stop"));
    this.controls = h(doc, "div", { cls: "tb-controls", attrs: { role: "group", "aria-label": m("steps") } }, this.back, this.play, this.next);
    const head = h(doc, "div", { cls: "tb-head" },
      this.controls,
      this.stations,
      titles,
      h(doc, "div", { cls: "tb-tools" }, this.textChoice, this.textToggle, this.sound, this.presentButton, this.close),
    );
    this.flags = h(doc, "div", { cls: "tb-flags" });
    this.text = h(doc, "div", { cls: "tb-text" });
    this.live = h(doc, "div", { cls: "sr-only", attrs: { "aria-live": "polite" } });
    const bar = h(doc, "div", { cls: "bar" });
    this.progress = h(doc, "div", { cls: "tb-progress", attrs: { "aria-hidden": "true" } }, bar);
    this.evidence = h(doc, "div", { cls: "tb-evidence" });
    this.askInput = h(doc, "input", { attrs: { type: "text", maxlength: String(TOUR_LIMITS.question), autocomplete: "off", spellcheck: "true", "aria-label": m("yourQuestion") } });
    this.askButton = h(doc, "button", { text: m("ask"), attrs: { type: "submit" } });
    this.ask = h(doc, "form", { cls: "tb-ask" }, this.askInput, this.askButton);
    this.ask.onsubmit = (e) => {
      e.preventDefault();
      const text = this.askInput.value;
      if (!p.ask(text)) return void this.askInput.focus();
      this.askInput.value = "";
      this.askInput.blur();
      const agent = hooks.agent();
      hooks.say(agent ? m("sentAgent", { agent }) : m("sentYourAgent"));
    };
    this.askInput.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      // Esc leaves the field; it does not end the tour.
      e.preventDefault();
      e.stopPropagation();
      this.askInput.value = "";
      this.askInput.blur();
    });
    // A button of the bar, so it neither pauses the tour nor counts as moving through the city.
    this.understood = button(doc, "", () => this.markStation(), { cls: "tb-understood" });
    this.understood.hidden = true;
    const foot = h(doc, "div", { cls: "tb-foot" }, this.evidence, this.understood, this.ask);
    this.question = h(doc, "div", { cls: "tb-question" });
    root.append(head, this.flags, this.text, this.progress, foot, this.question, this.live);
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => this.measure()).observe(root);
  }

  /** The bar is on screen. */
  get shown(): boolean {
    return !this.root.hidden;
  }

  contains(node: Node | null): boolean {
    return node !== null && this.root.contains(node);
  }

  /** Puts the focus into the question field (the bar's own way to ask). */
  focusQuestion(): void {
    if (this.shown && !this.ask.hidden) this.askInput.focus();
  }

  /**
   * The language changed (the window calls this): the next `render` builds the whole bar again, the fixed titles of
   * its buttons included. The texts of the tour and of the agent stay as they were written.
   */
  relabel(): void {
    this.textKey = "";
    this.chipsKey = "";
    this.marksKey = "";
    this.flagsKey = "";
    this.questionKey = "";
    this.progressKey = "";
    this.wordsAt = -1;
  }

  render(): void {
    const p = this.hooks.playback;
    const snap = p.snapshot;
    const tour = snap.tour;
    this.root.hidden = !p.active || !tour;
    if (!tour || this.root.hidden) {
      this.liveText = "";
      return this.measure();
    }
    const agent = this.hooks.agent();
    const station = snap.station;
    const playing = tour.state === "playing" || tour.state === "waiting";
    const ended = tour.state === "ended";
    this.root.dataset.state = tour.state;
    this.root.classList.toggle("presenting", this.hooks.presenting());
    if (this.wordsAt !== localeVersion()) this.setWords();

    // Head.
    this.count.textContent = stationCount(tour);
    // The titles in the language the text is read in.
    this.stationTitle.textContent = station ? stationTitleIn(station, tour.lang, snap.choice?.lang) : "";
    this.tourTitle.textContent = tourTitleIn(tour, snap.choice?.lang);
    const origin = shownOriginLine(tour, agent);
    this.origin.textContent = origin.agent ? `✦ ${origin.text}` : origin.text;
    this.origin.classList.toggle("agent", origin.agent);
    this.setIcon(this.play, playing ? "pause" : ended ? "again" : "play");
    this.label(this.play, playing ? m("pause") : ended ? m("again") : m("resume"));
    this.next.disabled = ended;
    const choices = textChoices(tour);
    this.textChoice.hidden = choices.length < 2;
    const chosen = choices.find((c) => snap.choice && c.lang.toLowerCase() === snap.choice.lang.toLowerCase() && c.level === snap.choice.level) ?? choices[0];
    if (chosen) this.textChoice.textContent = chosen.label;
    this.textChoice.append(this.icon("down"));
    this.textToggle.setAttribute("aria-pressed", String(this.expanded));
    this.textToggle.hidden = !playing;
    this.setIcon(this.sound, snap.sound ? "sound" : "mute");
    this.sound.setAttribute("aria-pressed", String(snap.sound));
    this.sound.disabled = !snap.soundSupported;
    this.label(this.sound, !snap.soundSupported ? m("noSpeech") : snap.sound ? m("soundOn") : m("soundOff"));
    this.presentButton.setAttribute("aria-pressed", String(this.hooks.presenting()));
    this.label(this.presentButton, this.hooks.presenting() ? m("leavePresent") : m("present"));
    this.label(this.close, ended ? m("closeBar") : m("end"));

    this.renderFlags(snap, agent);
    this.renderText(station, snap.sentences, snap.sentence, tour.id, tour.index, playing, snap.sound);
    this.renderProgress(snap.progress);
    this.renderEvidence(station);
    this.renderMarks(ended);
    this.ask.hidden = ended || this.hooks.local?.() === true;
    this.askInput.placeholder = agent ? m("askAgent", { agent }) : m("askYourAgent");
    this.renderQuestion(tour, agent);
    this.measure();
  }

  // --- parts -------------------------------------------------------------------------------------------------------

  private renderFlags(snap: TourSnapshot, agent: string | null): void {
    const tour = snap.tour!;
    const station = snap.station;
    const lines: { text: string; cls: string; settings?: true }[] = [];
    const detour = detourLine(tour, agent);
    if (detour) lines.push({ text: `✦ ${detour}`, cls: "agent" });
    // After the end the bar says only that, with its buttons: nothing about the station that was shown last.
    const outdated = station && tour.state !== "ended" ? outdatedLine(station) : null;
    if (outdated) lines.push({ text: outdated, cls: "warn" });
    const state = stateLine(tour, agent, snap.pausedHere);
    if (state) lines.push({ text: tour.state === "paused" ? m("pausedResume", { state }) : state, cls: `state ${tour.state}` });
    if (snap.held) lines.push({ text: m("held"), cls: "muted" });
    if (snap.soundProblem) lines.push({ text: snap.soundProblem, cls: "muted", ...(soundSettingsHelp(snap.soundProblemReason) && this.hooks.soundSettings ? { settings: true as const } : {}) });
    const key = JSON.stringify(lines) + tour.state + localeVersion();
    if (key === this.flagsKey) return;
    this.flagsKey = key;
    this.flags.textContent = "";
    for (const l of lines) {
      const flag = h(this.doc, "span", { cls: `flag ${l.cls}`, text: l.text });
      const open = this.hooks.soundSettings;
      if (l.settings && open) flag.append(soundSettingsLink(this.doc, () => open()));
      this.flags.append(flag);
    }
    if (tour.state === "ended") {
      this.flags.append(
        button(this.doc, m("playAgain"), () => this.hooks.playback.control("again"), { cls: "primary", title: m("fromFirst") }),
        button(this.doc, m("close"), () => this.hooks.playback.dismiss(), { title: m("closeBarEsc") }),
      );
    }
    this.flags.hidden = this.flags.childElementCount === 0;
  }

  private renderText(station: TourStationInfo | null, sentences: readonly TourSentence[], now: number, id: number, index: number, playing: boolean, sound: boolean): void {
    const key = `${id}|${index}|${localeVersion()}|${sentences.map((s) => s.text).join("\u0001")}`;
    if (key !== this.textKey) {
      this.textKey = key;
      this.text.textContent = "";
      this.sentences = sentences.map((s) => {
        const span = h(this.doc, "span", { cls: s.paragraph ? "s p" : "s" });
        for (const run of s.runs) span.append(this.run(run.kind, run.text, station?.symbols ?? []));
        this.text.append(span, this.doc.createTextNode(" "));
        return span;
      });
      this.text.scrollTop = 0;
    }
    // While the station is read, only its sentence shows (subtitles); paused, or with "Text" on, the whole text.
    const reading = now >= 0 && playing;
    this.text.classList.toggle("reading", reading && !this.expanded);
    this.sentences.forEach((s, i) => {
      s.classList.toggle("now", i === now);
      s.classList.toggle("past", now >= 0 && i < now);
    });
    if (reading && this.expanded) this.sentences[now]?.scrollIntoView?.({ block: "nearest" });
    // A screen reader hears the sentence read now, unless the voice speaks it already.
    const sentence = reading ? (sentences[now]?.text ?? "") : "";
    const live = sound ? "" : sentence;
    if (live !== this.liveText) {
      this.liveText = live;
      this.live.textContent = live;
    }
  }

  private run(kind: string, text: string, symbols: readonly TourSymbol[]): Node {
    if (kind === "strong") return h(this.doc, "strong", { text });
    if (kind !== "code") return this.doc.createTextNode(text);
    const symbol = symbolForCode(text, symbols);
    if (!symbol) return h(this.doc, "code", { text });
    return button(this.doc, text, () => this.hooks.symbol(symbol.id), { cls: "code-link", title: m("flyThere", { label: symbol.label }) });
  }

  private renderProgress(progress: { from: number; to: number; ms: number } | null): void {
    const bar = this.progress.firstElementChild as HTMLElement;
    this.progress.hidden = progress === null;
    const key = progress ? `${progress.from}|${progress.to}|${progress.ms}|${this.hooks.reducedMotion()}` : "";
    if (key === this.progressKey || !progress) return void (this.progressKey = key);
    this.progressKey = key;
    bar.style.transition = "none";
    bar.style.width = `${(progress.from * 100).toFixed(2)}%`;
    if (progress.ms <= 0 || this.hooks.reducedMotion()) return;
    void bar.offsetWidth;
    bar.style.transition = `width ${Math.round(progress.ms)}ms linear`;
    bar.style.width = `${(progress.to * 100).toFixed(2)}%`;
  }

  private renderEvidence(station: TourStationInfo | null): void {
    const symbols = station?.symbols ?? [];
    const key = `${localeVersion()}|${symbols.map((s) => `${s.id}=${s.label}`).join("|")}`;
    if (key === this.chipsKey) return;
    this.chipsKey = key;
    this.evidence.textContent = "";
    this.evidence.hidden = symbols.length === 0;
    if (symbols.length === 0) return;
    this.evidence.append(h(this.doc, "span", { cls: "muted", text: m("evidence") }));
    const chip = (s: TourSymbol) => button(this.doc, s.label, () => this.hooks.symbol(s.id), { cls: "chip", title: m("flyThere", { label: s.label }) });
    for (const s of symbols.slice(0, CHIPS_SHOWN)) this.evidence.append(chip(s));
    const rest = symbols.slice(CHIPS_SHOWN);
    if (rest.length > 0) {
      const more = button(this.doc, `+${rest.length}`, () => openMenu(this.doc, more, rest.map((s) => ({ label: s.label, hint: m("flyThereHint"), onPick: () => this.hooks.symbol(s.id) })), m("moreEvidence")), {
        cls: "chip more",
        title: m("more", { count: rest.length, list: rest.map((s) => s.label).join(", ") }),
        attrs: { "aria-haspopup": "menu" },
      });
      this.evidence.append(more);
    }
  }

  private renderMarks(ended: boolean): void {
    const marks = ended ? null : (this.hooks.marks?.() ?? null);
    const key = JSON.stringify(marks);
    if (key === this.marksKey) return;
    this.marksKey = key;
    // What the button does changed (another station, or done): a key still down must not act on the new one.
    if (this.doc.activeElement === this.understood) this.understood.blur();
    this.understood.hidden = marks === null;
    if (!marks) return;
    this.understood.textContent = marks.label;
    this.understood.title = marks.title;
    if (marks.direct) this.understood.removeAttribute("aria-haspopup");
    else this.understood.setAttribute("aria-haspopup", "menu");
  }

  /** One unmarked type: marked at once. Else a menu that names every type and what would happen. */
  private markStation(): void {
    const marks = this.hooks.marks?.() ?? null;
    if (!marks) return;
    const only = marks.direct ? marks.items[0] : undefined;
    if (only) return void this.hooks.mark?.(only.id, only.action);
    openMenu(
      this.doc,
      this.understood,
      marks.items.map((i) => ({ label: i.label, onPick: () => this.hooks.mark?.(i.id, i.action) })),
      marks.menu,
    );
  }

  private renderQuestion(tour: TourInfo, agent: string | null): void {
    // The question shows while the tour waits for it, and at the detour that answers it.
    const station = tour.stations[tour.index];
    const relevant = tour.question && tour.state !== "ended" && ((tour.state === "paused" && tour.pausedBy === "question") || station?.branch === true);
    const line = relevant ? questionLine(tour, agent) : null;
    const key = `${line}|${tour.question?.read}|${localeVersion()}`;
    if (key === this.questionKey) return;
    this.questionKey = key;
    this.question.textContent = "";
    this.question.hidden = line === null;
    if (line === null || !tour.question) return;
    this.question.append(h(this.doc, "span", { cls: "agent-word", text: line }));
    if (!tour.question.read) {
      // The user's words in the chat: in the language of the window.
      const sentence = tourQuestion(tour.question.station + 1, Math.max(tour.total, tour.stations.length));
      this.question.append(button(this.doc, m("copy"), () => this.hooks.copy(sentence, m("copied")), { title: sentence }));
    }
  }

  // --- menus -------------------------------------------------------------------------------------------------------

  private openStations(): void {
    const p = this.hooks.playback;
    const tour = p.snapshot.tour;
    if (!tour) return;
    const entries = stationEntries(tour, this.hooks.agent(), p.snapshot.choice?.lang);
    openMenu(
      this.doc,
      this.stations,
      entries.map((e) => ({
        label: e.label,
        hint: e.hint,
        current: e.current,
        onPick: () => (e.planned ? this.hooks.say(m("stillPlanned")) : p.control("go", e.index)),
      })),
      m("stationsMenu"),
    );
  }

  private openTextChoice(): void {
    const p = this.hooks.playback;
    const tour = p.snapshot.tour;
    if (!tour) return;
    const choices = textChoices(tour);
    const now = p.snapshot.choice;
    openMenu(
      this.doc,
      this.textChoice,
      choices.map((c, i) => ({
        label: c.label,
        current: now ? c.lang.toLowerCase() === now.lang.toLowerCase() && c.level === now.level : i === 0,
        hint: i === 0 ? m("asWritten") : m("wordsOnly"),
        onPick: () => p.choose(i === 0 ? null : { lang: c.lang, level: c.level }),
      })),
      m("choiceMenu"),
    );
  }

  // --- small helpers -----------------------------------------------------------------------------------------------

  /** The fixed words of the bar, again in the language of the window (the changing ones are set by `render`). */
  private setWords(): void {
    this.wordsAt = localeVersion();
    this.label(this.back, m("previous"));
    this.label(this.next, m("next"));
    this.stations.title = m("allStations");
    this.textChoice.title = m("textChoice");
    this.textToggle.textContent = m("text");
    this.textToggle.title = m("textTitle");
    this.controls.setAttribute("aria-label", m("steps"));
    this.askInput.setAttribute("aria-label", m("yourQuestion"));
    this.askButton.textContent = m("ask");
  }

  private measure(): void {
    const height = this.root.hidden ? 0 : this.root.offsetHeight;
    if (height === this.height) return;
    this.height = height;
    this.hooks.resized(height);
  }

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

  private iconButton(name: string, label: string, onClick: () => void): HTMLButtonElement {
    const b = button(this.doc, "", onClick, { cls: "icon" });
    b.append(this.icon(name));
    b.dataset.icon = name;
    this.label(b, label);
    return b;
  }

  private setIcon(b: HTMLButtonElement, name: string): void {
    if (b.dataset.icon === name) return;
    b.dataset.icon = name;
    b.textContent = "";
    b.append(this.icon(name));
  }

  private label(b: HTMLElement, text: string): void {
    if (b.title === text) return;
    b.title = text;
    b.setAttribute("aria-label", text);
  }
}
