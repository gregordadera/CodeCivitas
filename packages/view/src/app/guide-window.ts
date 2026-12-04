/**
 * The interface guide in the window: the flow (`guide.ts`), the card (`ui/guide-card.ts`) and
 * the voice, in one piece. The window shell creates it once and asks it at a few places: the panel Tours, the search,
 * the card after the first flight, a change of the city or of the language.
 *
 * - **Where it runs.** In the sample city: the online demo and the practice tab run it in the city they show. The
 *   window of a real solution never practises in its own city: "Learn the interface" opens the practice tab
 *   (`guide-practice.ts`), so the project view, its files and the agent chat stay as they are.
 * - **Waits for the city.** Opened before the city stands (the practice tab right after loading), it starts once it does.
 * - **The voice of the tours.** A `FlightVoice` on a speaker with the tour sound settings (`TourSound.tourSpeaker`):
 *   mute at the start, sentence by sentence, a new step ends the old sentence at once; one voice per window, so a tour
 *   or the first flight stop when the guide speaks and the other way round. The key V switches it while the guide is
 *   open (`TourSound.soundKey`); without a voice for the language the card's note links to the tour sound settings.
 * - **Ending cleans up.** The end closes a draft the guide left open (`GuideHost.ended`).
 */

import { locale, messages } from "../i18n/i18n.js";
import { button, h } from "../ui/dom.js";
import { GuideCard } from "../ui/guide-card.js";
import { FlightVoice } from "./flight-voice.js";
import { Guide, guideTitle, type GuideChapterId, type GuideHost, type GuideTarget } from "./guide.js";
import { practiceText, practiceUrl, type PracticeStart } from "./guide-practice.js";
import type { TourClock, TourSpeaker } from "./tour-player.js";

const m = messages("guide.entry", {
  text: {
    en: "Short exercises in a sample city: moving and the compass, search and selection, the lens Relations, the building card and the code, asking your agent up to the draft.",
    de: "Kurze Übungen in einer Beispielstadt: bewegen und Kompass, suchen und auswählen, die Linse Beziehungen, Gebäudekarte und Code, deinen Agenten fragen bis zum Entwurf.",
  },
  hintHere: { en: "Starts the guide in this sample city", de: "Startet die Führung in dieser Beispielstadt" },
  hintTab: {
    en: "Opens a separate practice city in a new tab; this solution, its files and the chat with your agent stay as they are",
    de: "Öffnet eine getrennte Übungsstadt in einem neuen Tab; diese Solution, ihre Dateien und der Chat mit deinem Agenten bleiben, wie sie sind",
  },
  newTab: { en: "Opens in a new tab: this solution stays as it is.", de: "Öffnet sich in einem neuen Tab: Diese Solution bleibt, wie sie ist." },
});

/** A start that waited for the city goes this long after it (the host's first scene comes right behind the city). */
const START_DELAY_MS = 300;

export interface GuideWindowHost extends GuideHost {
  /** The city stands (stage full): the guide can show it. */
  ready(): boolean;
  /** The element of a control, where the window has one now. */
  element(target: GuideTarget): HTMLElement | null;
  /** Things that would stand in front of the guide go: the card after the first flight, the flight, a tour. */
  begin(): void;
  searching(): boolean;
  /** What the card keeps clear of within the city, and what it rather does not cover when it moves (`soft`). */
  keepClear(): { obstacles: HTMLElement[]; within: HTMLElement; soft?: HTMLElement[] };
}

export interface GuideWindowOptions {
  doc: Document;
  canvas: HTMLElement;
  host: GuideWindowHost;
  /** The draft of a question (modal dialog); the card moves into it while it is open. */
  draft: HTMLDialogElement | null;
  speaker: TourSpeaker;
  clock: TourClock;
  /** The window shows a sample city (demo, practice tab): the guide runs here. Else it opens the practice tab. */
  inPlace: boolean;
  /** The window is the practice tab, with what its address asked for. */
  practice: PracticeStart | null;
  say(text: string): void;
  /** Opens the tour sound settings (the card's note "no voice" links there). */
  soundSettings?(): void;
  /** The card's height, so the toast and the minimap make room (0 when hidden). */
  resized(height: number): void;
  /** The guide opened or closed (the shell redraws what depends on it). */
  changed?(): void;
}

export class GuideWindow {
  readonly guide: Guide;
  readonly card: GuideCard;
  private readonly voice: FlightVoice;
  /** A start that waits for the city: the chapter (null: the first). */
  private pending: { chapter: GuideChapterId | null } | null = null;
  private drawn = false;

  constructor(private readonly options: GuideWindowOptions) {
    const { doc, host } = options;
    this.voice = new FlightVoice({
      speaker: options.speaker,
      clock: options.clock,
      changed: () => {
        if (this.drawn) this.card.render();
      },
    });
    this.guide = new Guide({
      host,
      narrator: this.voice,
      clock: options.clock,
      practice: options.practice !== null,
      changed: () => {
        if (!this.drawn) return;
        this.card.render();
        options.changed?.();
      },
    });
    this.card = new GuideCard(doc, {
      guide: this.guide,
      canvas: options.canvas,
      element: (t) => host.element(t),
      draft: options.draft,
      searching: () => host.searching(),
      practice: options.practice !== null,
      closeTab: () => this.closeTab(),
      resized: options.resized,
      keepClear: () => host.keepClear(),
      ...(options.soundSettings ? { soundSettings: options.soundSettings } : {}),
    });
    this.drawn = true;
    if (options.practice) this.pending = { chapter: options.practice.chapter };
  }

  get isOpen(): boolean {
    return this.guide.isOpen;
  }

  /**
   * "Learn the interface": here in a sample city, else in the practice tab. `chapter`: the topic to start with.
   */
  start(chapter: GuideChapterId | null = null): void {
    if (!this.options.inPlace) return this.openTab(chapter);
    if (!this.options.host.ready()) {
      this.pending = { chapter };
      return;
    }
    this.begin(chapter);
  }

  /** The city or the window changed: a waiting start may go, a check may be met. */
  cityChanged(): void {
    if (this.pending && this.options.host.ready()) {
      const { chapter } = this.pending;
      this.pending = null;
      // After the rest of the messages that came with the city (the first scene of the host would clear the view).
      this.options.clock.setTimeout(() => this.begin(chapter), START_DELAY_MS);
      return;
    }
    this.guide.observe();
  }

  /** Something the window shows changed (selection, lens, panel, code). */
  observe(): void {
    this.guide.observe();
  }

  relocalize(): void {
    this.guide.relocalize();
    this.card.render();
  }

  /** The entry of the panel Tours: title, what it is, the button. */
  toursSection(body: HTMLElement): void {
    const doc = this.options.doc;
    body.append(h(doc, "h3", { text: guideTitle() }), h(doc, "p", { text: m("text") }));
    const b = this.entryButton();
    body.append(h(doc, "div", { cls: "acts" }, b));
    if (!this.options.inPlace) body.append(h(doc, "p", { cls: "muted", text: m("newTab") }));
  }

  /** A button that starts the guide (panel Tours, the card after the first flight). */
  entryButton(before?: () => void): HTMLButtonElement {
    return button(this.options.doc, guideTitle(), () => {
      before?.();
      this.start();
    }, { title: this.options.inPlace ? m("hintHere") : m("hintTab") });
  }

  /** The entry of the search. */
  command(): { id: string; label: string } {
    return { id: "guide", label: guideTitle() };
  }

  dispose(): void {
    this.guide.dispose();
    this.voice.dispose();
  }

  private begin(chapter: GuideChapterId | null): void {
    this.options.host.begin();
    this.guide.open(chapter);
    this.card.focus();
  }

  private openTab(chapter: GuideChapterId | null): void {
    const win = this.options.doc.defaultView;
    const url = practiceUrl({ chapter, agent: this.options.host.agent() }, locale());
    // Not `noopener`: only so the window learns whether the browser opened the tab; the link back is cut at once.
    const tab = win?.open(url, "_blank");
    if (!tab) return this.options.say(practiceText("blocked"));
    try {
      tab.opener = null;
    } catch {
      // Some browsers do not let the opener be set; the practice page has no use for it either way.
    }
    this.options.say(practiceText("opened"));
  }

  private closeTab(): void {
    const win = this.options.doc.defaultView;
    win?.close();
    // Still here: the browser does not let a page close a tab it did not open by script.
    setTimeout(() => this.options.say(practiceText("closeFailed")), 300);
  }
}
