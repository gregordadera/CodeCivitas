/**
 * The interface guide "Learn the interface" ("Bedienführung"): short exercises in the sample city, one topic
 * at a time. Plain logic without DOM: chapters, steps, their targets and the checks "has the user done it?", and the
 * flow of the guide. The window passes a `GuideHost` (what it shows now, what it can show) and a narrator (the voice
 * of the tours, `FlightVoice` with the tour sound settings); `ui/guide-card.ts` draws the card and the highlight.
 *
 * - **A card per step.** It explains one visible control and the window highlights it. "Try it" invites the user to
 *   do it (the guide stays open and watches); "Show me" does it in the sample city. "Next" always goes on: during an
 *   exercise, in the middle of a spoken sentence (the old one ends at once), with a control that is not on screen.
 * - **Topics.** Each chapter starts with a fitting view of the sample city (`GuideScene`), also when the user jumps
 *   to it from the topic list or goes back into it.
 * - **Checks.** A step looks at what the window shows (`GuideObserved`), compared with the moment the step began, and
 *   at what the user did meanwhile (`GuideEvent`). After the guide moved the camera or changed the view itself, it
 *   waits `SETTLE_MS` before it takes the new picture as the start, so its own flight never counts as the user's.
 * - **Silent unless asked.** The narrator starts mute; the text always shows. Sound on reads the step from its start.
 * - **Never stuck.** A target that is not on screen (narrow window, 2D map, no agent) gives an explanation, and Next
 *   goes on. Reduced motion: "Show me" never turns the camera by itself (the host cuts instead of flying).
 */

import { messages } from "../i18n/i18n.js";
import type { FirstStartCaption } from "./first-start.js";
import type { SpeechResult, TourClock } from "./tour-player.js";

// ---------------------------------------------------------------------------------------------------------------
// Words.

const m = messages("guide", {
  title: { en: "Learn the interface", de: "Oberfläche kennenlernen" },
  region: { en: "Interface guide", de: "Bedienführung" },
  yourAgent: { en: "your agent", de: "dein Agent" },
  exampleNone: { en: "a type name", de: "einen Typnamen" },

  moveTitle: { en: "Move the city and use the compass", de: "Stadt bewegen und Kompass benutzen" },
  moveDrag: {
    en: "Drag the city with the mouse to move it, turn the wheel to zoom. W A S D drive through it as in a game.",
    de: "Ziehe die Stadt mit der Maus, um sie zu verschieben, und drehe am Mausrad, um zu zoomen. W A S D fahren hindurch wie in einem Spiel.",
  },
  moveDragTry: { en: "Your turn: drag the city or turn the wheel.", de: "Du bist dran: Ziehe die Stadt oder drehe am Mausrad." },
  moveCompass: {
    en: "The compass shows where north is. Drag with the right mouse button, or hold Q or E, to turn the city: the needle turns with it.",
    de: "Der Kompass zeigt, wo Norden ist. Ziehe mit der rechten Maustaste oder halte Q oder E, um die Stadt zu drehen: Die Nadel dreht sich mit.",
  },
  moveCompassTry: { en: "Your turn: turn the city and watch the compass.", de: "Du bist dran: Drehe die Stadt und achte auf den Kompass." },
  moveLand: {
    en: "Lost? Home, or the first part of the path bar at the top, shows the whole land again.",
    de: "Verirrt? Pos1 oder der erste Teil der Ortsleiste oben zeigt wieder das ganze Land.",
  },
  moveLandTry: { en: "Your turn: press Home, or click the land in the path bar.", de: "Du bist dran: Drücke Pos1 oder klicke in der Ortsleiste auf das Land." },

  findTitle: { en: "Search for a type and select it", de: "Einen Typ suchen und auswählen" },
  findSearch: {
    en: "The search finds every project, namespace, type and member by its name. Open it here at the top, with Ctrl+K or with /.",
    de: "Die Suche findet jedes Projekt, jeden Namespace, Typ und Member über seinen Namen. Öffne sie hier oben, mit Strg+K oder mit /.",
  },
  findSearchTry: { en: "Your turn: open the search and type {example}.", de: "Du bist dran: Öffne die Suche und tippe {example}." },
  findSelect: {
    en: "Pick a hit with Enter, or click a building in the city: it becomes the selection, and the camera goes there.",
    de: "Wähle einen Treffer mit Enter oder klicke ein Gebäude in der Stadt an: Es wird zur Auswahl, und die Kamera geht dorthin.",
  },
  findSelectTry: { en: "Your turn: select {example} or any other building.", de: "Du bist dran: Wähle {example} oder ein anderes Gebäude aus." },
  findPath: {
    en: "The path bar shows where the selection lies: land › city › district › building. Each part leads there; Esc clears the selection.",
    de: "Die Ortsleiste zeigt, wo die Auswahl liegt: Land › Stadt › Viertel › Gebäude. Jeder Teil führt dorthin; Esc hebt die Auswahl auf.",
  },
  findPathTry: { en: "Your turn: click a part of the path bar.", de: "Du bist dran: Klicke auf einen Teil der Ortsleiste." },

  relationsTitle: { en: "Make relations visible with a lens", de: "Beziehungen mit der Linse sichtbar machen" },
  relationsLens: {
    en: "A lens answers one question about the city. The lens Relations shows whom the selected building uses and who uses it. Press 2, or choose it with the lens button at the top.",
    de: "Eine Linse beantwortet eine Frage an die Stadt. Die Linse Beziehungen zeigt, wen das ausgewählte Gebäude benutzt und wer es benutzt. Drücke 2 oder wähle sie mit der Linsen-Schaltfläche oben.",
  },
  relationsLensTry: { en: "Your turn: switch to the lens Relations.", de: "Du bist dran: Schalte auf die Linse Beziehungen." },
  relationsArcs: {
    en: "Arcs lead to the related buildings, and their arrows show the direction. Click a building at the other end of an arc: its relations show.",
    de: "Bögen führen zu den verbundenen Gebäuden, ihre Pfeile zeigen die Richtung. Klicke ein Gebäude am anderen Ende eines Bogens an: Seine Beziehungen erscheinen.",
  },
  relationsArcsTry: { en: "Your turn: click a building at the end of an arc.", de: "Du bist dran: Klicke ein Gebäude am Ende eines Bogens an." },
  relationsFilters: {
    en: "The filter bar says what the view shows, and × takes a restriction away. Press 1 to go back to the overview.",
    de: "Die Filterleiste sagt, was die Ansicht zeigt, und × nimmt eine Einschränkung weg. Mit 1 geht es zurück zum Überblick.",
  },
  relationsFiltersTry: { en: "Your turn: press 1 for the overview.", de: "Du bist dran: Drücke 1 für den Überblick." },

  cardTitle: { en: "Understand the building card and the code panel", de: "Gebäudekarte und Codepanel verstehen" },
  cardCard: {
    en: "The card describes the selection: its kind and place, figures with their source, and what you can do with it.",
    de: "Die Karte beschreibt die Auswahl: Art und Ort, Kennzahlen mit ihrer Quelle und was du damit tun kannst.",
  },
  cardCode: {
    en: "Code opens the source text beside the city; so do C and a double click on the building.",
    de: "Code öffnet den Quelltext neben der Stadt; ebenso C und ein Doppelklick auf das Gebäude.",
  },
  cardCodeTry: { en: "Your turn: open the code of the building.", de: "Du bist dran: Öffne den Code des Gebäudes." },
  cardFloors: {
    en: "While its code is open, the building shows its members as floors: point at a floor to name it, click it to jump there in the code. C or Esc closes the code.",
    de: "Solange sein Code offen ist, zeigt das Gebäude seine Member als Etagen: Zeige auf eine Etage, um sie zu benennen, und klicke sie an, um im Code dorthin zu springen. C oder Esc schließt den Code.",
  },
  cardFloorsTry: { en: "Your turn: close the code with C or Esc.", de: "Du bist dran: Schließe den Code mit C oder Esc." },

  agentTitle: { en: "Ask {agent}, up to the draft", de: "{agent} fragen, bis zum Entwurf" },
  agentTitleYours: { en: "Ask your agent, up to the draft", de: "Deinen Agenten fragen, bis zum Entwurf" },
  agentPanel: {
    en: "In the installed CodeCivitas, {agent} sees the same city as you. The panel Agent collects its orders, suggestions and marks.",
    de: "Im installierten CodeCivitas sieht {agent} dieselbe Stadt wie du. Das Panel Agent sammelt seine Aufträge, Vorschläge und Markierungen.",
  },
  agentPanelTry: { en: "Your turn: open the panel Agent.", de: "Du bist dran: Öffne das Panel Agent." },
  agentAsk: {
    en: "“{ask}” on the card writes a question about the selected building. Here it stays an example: nothing is sent.",
    de: "„{ask}“ auf der Karte schreibt eine Frage zum ausgewählten Gebäude. Hier bleibt sie ein Beispiel: Nichts wird gesendet.",
  },
  agentAskTry: { en: "Your turn: click “{ask}” on the card.", de: "Du bist dran: Klicke auf der Karte auf „{ask}“." },
  agentDraft: {
    en: "The question is a draft you can change. Copy puts it on the clipboard for the chat; where Codex runs, “Send to Codex” hands it over directly. While practising nothing reaches the chat.",
    de: "Die Frage ist ein Entwurf, den du ändern kannst. Kopieren legt ihn in die Zwischenablage für den Chat; wo Codex läuft, übergibt „An Codex senden“ ihn direkt. Beim Üben erreicht nichts den Chat.",
  },

  done: { en: "Done. Go on with Next.", de: "Geschafft. Weiter geht es mit „Weiter“." },
  shown: { en: "That is how it goes. Try it yourself, or go on with Next.", de: "So geht es. Probiere es selbst oder gehe mit „Weiter“ weiter." },
  absentHidden: {
    en: "This control is not on screen in this view or at this window size. The text explains it; Next goes on.",
    de: "Dieses Bedienelement ist in dieser Ansicht oder Fenstergröße nicht zu sehen. Der Text erklärt es; „Weiter“ geht weiter.",
  },
  absentSelection: { en: "Select a building first, or let “Show me” do it.", de: "Wähle zuerst ein Gebäude aus oder lass es „Zeig es mir“ tun." },
  absentAgent: {
    en: "No agent is connected here. “Show me” opens the example; Next goes on.",
    de: "Hier ist kein Agent verbunden. „Zeig es mir“ öffnet das Beispiel; „Weiter“ geht weiter.",
  },
  absentMap: {
    en: "On a map from above north stays up: here the city does not turn. Next goes on.",
    de: "Auf einer Karte von oben bleibt Norden oben: Hier dreht sich die Stadt nicht. „Weiter“ geht weiter.",
  },
  reduced: {
    en: "With reduced motion the camera does not turn by itself. Turn it yourself, or go on with Next.",
    de: "Bei reduzierter Bewegung dreht sich die Kamera nicht von selbst. Drehe sie selbst oder gehe mit „Weiter“ weiter.",
  },
  finished: {
    en: "That was the guide. Every topic can be opened again from the topic list.",
    de: "Das war die Führung. Jedes Thema lässt sich über die Themenliste wieder öffnen.",
  },
  finishedPractice: {
    en: "That was the guide. Your solution was not touched: this practice city keeps nothing. You can close this tab.",
    de: "Das war die Führung. Deine Solution blieb unberührt: Diese Übungsstadt behält nichts. Du kannst diesen Tab schließen.",
  },
  paused: { en: "The guide is paused.", de: "Die Führung ist angehalten." },
  topicOf: { en: "Topic {n} of {of}", de: "Thema {n} von {of}" },
  stepOf: { en: "Step {n} of {of}", de: "Schritt {n} von {of}" },
});

/** "Learn the interface", in the window's language. */
export const guideTitle = (): string => m("title");
/** The label of the guide's region for screen readers. */
export const guideRegion = (): string => m("region");

// ---------------------------------------------------------------------------------------------------------------
// What the guide sees and does in the window.

/** A control of the window a step points at; the window finds the element (`ui/guide-card.ts`). */
export type GuideTarget = "city" | "compass" | "land" | "search" | "path" | "lensChip" | "filters" | "card" | "codeButton" | "code" | "agentArea" | "askButton" | "draft";

/** What "Show me" does in the sample city. */
export type GuideShow = "zoom" | "turn" | "land" | "search" | "select" | "relations" | "arcs" | "overview" | "code" | "closeCode" | "agentPanel" | "draft";

/** The view a chapter starts with: the whole land, or the example building selected and in view. */
export type GuideScene = "land" | "example";

/** Why a target is not on screen: not visible, needs a selection, no agent connected here, a map that never turns. */
export type GuideAbsent = "hidden" | "selection" | "agent" | "map";

/** What the window shows now, as far as the checks need it. */
export interface GuideObserved {
  /** Direction of the camera (radians), null where there is none (2D map). */
  azimuth: number | null;
  /** The one selected building, else null. */
  selected: string | null;
  lens: string;
  codeOpen: boolean;
  searchOpen: boolean;
  /** The open panel of the cockpit, or null. */
  panel: string | null;
  /** The draft of a question to the agent is open. */
  draftOpen: boolean;
}

/** Something the user did, seen by the card's listeners. */
export type GuideEvent = { kind: "camera" } | { kind: "key"; key: string } | { kind: "click"; target: GuideTarget };

/** How "Show me" went: done, not done because of reduced motion, or not possible here. */
export type GuideShowResult = "ok" | "reduced" | "unavailable";

export interface GuideHost {
  /** The window now. */
  observe(): GuideObserved;
  /** Null when the target is on screen; else why not. */
  absent(target: GuideTarget): GuideAbsent | null;
  /** Sets the view a chapter starts with (closes search, draft and code, sets lens and selection, frames). */
  prepare(scene: GuideScene): void;
  show(action: GuideShow): GuideShowResult;
  /** "Try it": the focus goes to the target, so the keyboard can act at once. */
  focus(target: GuideTarget): void;
  /** The name of the example type, for the texts; null without a city. */
  example(): string | null;
  /** The agent by name ("Codex"), null when unknown. */
  agent(): string | null;
  /** The label of the button that asks the agent ("Ask Codex"). */
  askLabel(): string;
  /**
   * The guide ended: what it left open that would stand in the way goes (the draft of its example question, a modal
   * dialog). The view the user worked out stays (selection, lens, code, panel).
   */
  ended?(): void;
}

/** Speaks the steps (`FlightVoice` with the tour sound settings). The guide works the same without one. */
export interface GuideNarrator {
  station(caption: FirstStartCaption | null): void;
  setSound(on: boolean): void;
  ended(): void;
  relocalize(): void;
  readonly sound: boolean;
  readonly supported: boolean;
  /** Why the step is not spoken; null when sound works or is off. */
  readonly problem: string | null;
  /** The reason behind `problem` ("no-voice" links to the tour sound settings); missing or null: none. */
  readonly problemReason?: SpeechResult | null;
}

// ---------------------------------------------------------------------------------------------------------------
// The chapters.

type Check = (now: GuideObserved, base: GuideObserved, events: readonly GuideEvent[]) => boolean;

export type GuideChapterId = "move" | "find" | "relations" | "card" | "agent";

interface StepDef {
  id: string;
  target: GuideTarget | null;
  show: GuideShow | null;
  /** Has the user done it? Null: a step that only explains. */
  check: Check | null;
  text: () => string;
  /** What "Try it" asks for; only for steps with a check. */
  tryText: (() => string) | null;
  /** A view this step starts with even inside its chapter (the card it needs might have gone with a panel). */
  scene?: GuideScene;
}

interface ChapterDef {
  id: GuideChapterId;
  scene: GuideScene;
  title: () => string;
  steps: StepDef[];
}

/** A turn of the camera that counts: about 30 degrees. */
export const TURN_MIN = 0.5;

/** The smallest angle between two directions, in radians. */
export function turnedBy(a: number | null, b: number | null): number {
  if (a === null || b === null || !Number.isFinite(a) || !Number.isFinite(b)) return 0;
  const d = Math.abs(a - b) % (2 * Math.PI);
  return Math.min(d, 2 * Math.PI - d);
}

const has = (events: readonly GuideEvent[], test: (e: GuideEvent) => boolean) => events.some(test);
const clicked = (target: GuideTarget) => (e: GuideEvent) => e.kind === "click" && e.target === target;
const key = (k: string) => (e: GuideEvent) => e.kind === "key" && e.key === k;

/** The checks, by step (exported for the tests). */
export const CHECKS: Readonly<Record<string, Check>> = {
  "move.drag": (_now, _base, events) => has(events, (e) => e.kind === "camera"),
  "move.compass": (now, base) => turnedBy(now.azimuth, base.azimuth) >= TURN_MIN,
  "move.land": (_now, _base, events) => has(events, key("Home")) || has(events, clicked("land")),
  "find.search": (now, _base, events) => now.searchOpen || has(events, key("search")),
  // The topic starts without a selection: one picked in the search a step before counts as well.
  "find.select": (now) => now.selected !== null,
  "find.path": (_now, _base, events) => has(events, clicked("path")) || has(events, clicked("land")),
  "relations.lens": (now) => now.lens === "relations",
  "relations.arcs": (now, base) => now.selected !== null && now.selected !== base.selected,
  "relations.filters": (now, base) => base.lens !== "overview" && now.lens === "overview",
  "card.code": (now) => now.codeOpen,
  "card.floors": (now, base) => base.codeOpen && !now.codeOpen,
  "agent.panel": (now) => now.panel === "agent",
  "agent.ask": (now) => now.draftOpen,
};

function chapters(host: GuideHost): ChapterDef[] {
  const example = () => host.example() ?? m("exampleNone");
  const agent = () => host.agent() ?? m("yourAgent");
  const ask = () => host.askLabel();
  const step = (chapter: string, id: string, target: GuideTarget | null, show: GuideShow | null, text: () => string, tryText: (() => string) | null = null): StepDef => ({
    id,
    target,
    show,
    check: CHECKS[`${chapter}.${id}`] ?? null,
    text,
    tryText,
  });
  return [
    {
      id: "move",
      scene: "land",
      title: () => m("moveTitle"),
      steps: [
        step("move", "drag", "city", "zoom", () => m("moveDrag"), () => m("moveDragTry")),
        step("move", "compass", "compass", "turn", () => m("moveCompass"), () => m("moveCompassTry")),
        step("move", "land", "land", "land", () => m("moveLand"), () => m("moveLandTry")),
      ],
    },
    {
      id: "find",
      scene: "land",
      title: () => m("findTitle"),
      steps: [
        step("find", "search", "search", "search", () => m("findSearch"), () => m("findSearchTry", { example: example() })),
        step("find", "select", "city", "select", () => m("findSelect"), () => m("findSelectTry", { example: example() })),
        step("find", "path", "path", null, () => m("findPath"), () => m("findPathTry")),
      ],
    },
    {
      id: "relations",
      scene: "example",
      title: () => m("relationsTitle"),
      steps: [
        step("relations", "lens", "lensChip", "relations", () => m("relationsLens"), () => m("relationsLensTry")),
        step("relations", "arcs", "city", "arcs", () => m("relationsArcs"), () => m("relationsArcsTry")),
        step("relations", "filters", "filters", "overview", () => m("relationsFilters"), () => m("relationsFiltersTry")),
      ],
    },
    {
      id: "card",
      scene: "example",
      title: () => m("cardTitle"),
      steps: [
        step("card", "card", "card", "select", () => m("cardCard")),
        step("card", "code", "codeButton", "code", () => m("cardCode"), () => m("cardCodeTry")),
        step("card", "floors", "code", "closeCode", () => m("cardFloors"), () => m("cardFloorsTry")),
      ],
    },
    {
      id: "agent",
      scene: "example",
      title: () => (host.agent() ? m("agentTitle", { agent: host.agent()! }) : m("agentTitleYours")),
      steps: [
        step("agent", "panel", "agentArea", "agentPanel", () => m("agentPanel", { agent: agent() }), () => m("agentPanelTry")),
        { ...step("agent", "ask", "askButton", "draft", () => m("agentAsk", { ask: ask() }), () => m("agentAskTry", { ask: ask() })), scene: "example" },
        step("agent", "draft", "draft", "draft", () => m("agentDraft")),
      ],
    },
  ];
}

/** The chapters in their order, for the tests and the entry of the search. */
export const GUIDE_CHAPTERS: readonly GuideChapterId[] = ["move", "find", "relations", "card", "agent"];

/** A chapter by its ID from outside (the address of the practice tab); null for anything else. */
export function chapterOf(text: string | null | undefined): GuideChapterId | null {
  return GUIDE_CHAPTERS.find((c) => c === text) ?? null;
}

// ---------------------------------------------------------------------------------------------------------------
// The flow.

/** After the guide changed the view itself, the start of the checks is taken this much later (its flight is done). */
export const SETTLE_MS = 1400;

export type GuideStepStatus = "open" | "done" | "shown";
export type GuideNote = "done" | "shown" | "reduced" | GuideAbsent;

/** What the card shows. */
export interface GuideCardView {
  state: "closed" | "open" | "paused" | "finished";
  /** 0-based chapter, the number of chapters, its title, "Topic 2 of 5". */
  chapter: number;
  chapters: number;
  title: string;
  topicLine: string;
  /** 0-based step and the number of steps of the chapter, "Step 1 of 3". */
  step: number;
  steps: number;
  stepLine: string;
  /** The words of the step: the explanation, or what "Try it" asks for. */
  text: string;
  /** The control the step points at, when on screen. */
  target: GuideTarget | null;
  status: GuideStepStatus;
  practicing: boolean;
  note: GuideNote | null;
  noteText: string | null;
  canTry: boolean;
  canShow: boolean;
  first: boolean;
  last: boolean;
  topics: { id: GuideChapterId; title: string; visited: boolean; current: boolean }[];
  sound: { on: boolean; supported: boolean; problem: string | null; reason: SpeechResult | null };
}

export interface GuideOptions {
  host: GuideHost;
  narrator?: GuideNarrator | null;
  clock: TourClock;
  /** The guide runs in the practice tab of a solution (the last words say that the solution was not touched). */
  practice?: boolean;
  changed(): void;
}

export class Guide {
  private readonly chapterList: ChapterDef[];
  private openNow = false;
  private finishedNow = false;
  private pausedNow = false;
  private practicingNow = false;
  private chapterNow = 0;
  private stepNow = 0;
  private readonly statuses = new Map<string, GuideStepStatus>();
  private readonly visited = new Set<GuideChapterId>();
  private base: GuideObserved | null = null;
  private events: GuideEvent[] = [];
  private settleTimer: unknown = null;
  private noteNow: "reduced" | null = null;

  constructor(private readonly options: GuideOptions) {
    this.chapterList = chapters(options.host);
  }

  get isOpen(): boolean {
    return this.openNow;
  }

  get paused(): boolean {
    return this.pausedNow;
  }

  get finished(): boolean {
    return this.finishedNow;
  }

  /** The control the current step points at (none while paused or finished). */
  get target(): GuideTarget | null {
    return this.openNow && !this.pausedNow && !this.finishedNow ? this.current.target : null;
  }

  /** Opens the guide at a chapter (the first one by default); open already, it jumps there. */
  open(chapter: GuideChapterId | null = null): void {
    const k = Math.max(0, chapter ? this.chapterList.findIndex((c) => c.id === chapter) : 0);
    const wasOpen = this.openNow;
    this.openNow = true;
    this.enter(k, 0, !wasOpen || k !== this.chapterNow || this.finishedNow);
  }

  /** Jumps to a chapter (topic list), at its first step, with its view. */
  goTo(chapter: number, step = 0): void {
    if (!this.openNow || chapter < 0 || chapter >= this.chapterList.length) return;
    this.enter(chapter, Math.max(0, Math.min(step, this.chapterList[chapter]!.steps.length - 1)), true);
  }

  /** Next step, at any time; after the last one of the last chapter the guide says it is through. */
  next(): void {
    if (!this.openNow) return;
    if (this.finishedNow) return this.end();
    const chapter = this.chapterList[this.chapterNow]!;
    if (this.stepNow + 1 < chapter.steps.length) return this.enter(this.chapterNow, this.stepNow + 1, false);
    this.visited.add(chapter.id);
    if (this.chapterNow + 1 < this.chapterList.length) return this.enter(this.chapterNow + 1, 0, true);
    this.finish();
  }

  /** The step before; from the first step of a chapter the last one of the chapter before. */
  back(): void {
    if (!this.openNow) return;
    if (this.finishedNow) {
      const last = this.chapterList.length - 1;
      return this.enter(last, this.chapterList[last]!.steps.length - 1, true);
    }
    if (this.stepNow > 0) return this.enter(this.chapterNow, this.stepNow - 1, false);
    if (this.chapterNow > 0) this.enter(this.chapterNow - 1, this.chapterList[this.chapterNow - 1]!.steps.length - 1, true);
  }

  /** "Try it": the guide stays open, watches, and the focus goes to the control. */
  tryIt(): void {
    if (!this.openNow || this.finishedNow) return;
    const step = this.current;
    if (!step.check || !step.tryText) return;
    if (this.pausedNow) this.resume();
    this.practicingNow = true;
    if (step.target) this.options.host.focus(step.target);
    this.options.changed();
  }

  /** "Show me": the window does it in the sample city. */
  showMe(): void {
    if (!this.openNow || this.finishedNow) return;
    const step = this.current;
    if (!step.show) return;
    if (this.pausedNow) this.resume();
    const result = this.options.host.show(step.show);
    this.noteNow = result === "reduced" ? "reduced" : null;
    if (result === "ok" && this.status !== "done") this.statuses.set(this.key, "shown");
    if (result === "ok") this.settle();
    this.options.changed();
  }

  pause(): void {
    if (!this.openNow || this.pausedNow || this.finishedNow) return;
    this.pausedNow = true;
    this.practicingNow = false;
    this.narrate();
    this.options.changed();
  }

  resume(): void {
    if (!this.openNow || !this.pausedNow) return;
    this.pausedNow = false;
    this.narrate();
    this.options.changed();
  }

  togglePause(): void {
    if (this.pausedNow) this.resume();
    else this.pause();
  }

  /** Sound on (the step is read from its start) or off (the voice stops at once). */
  setSound(on: boolean): void {
    const narrator = this.options.narrator;
    if (!narrator || !narrator.supported) return;
    narrator.setSound(on);
    this.options.changed();
  }

  toggleSound(): void {
    this.setSound(!(this.options.narrator?.sound ?? false));
  }

  /**
   * Ends the guide: the card goes, the voice stops, the next start is silent again, and an open draft closes (nothing
   * of the guide stays open).
   */
  end(): void {
    if (!this.openNow) return;
    this.openNow = false;
    this.finishedNow = false;
    this.pausedNow = false;
    this.practicingNow = false;
    this.clearSettle();
    this.options.narrator?.ended();
    this.options.host.ended?.();
    this.options.changed();
  }

  /** The window changed, or the user did something: the check of the step may be met now. */
  observe(event?: GuideEvent): void {
    if (!this.openNow || this.finishedNow) return;
    if (event) this.events.push(event);
    if (this.pausedNow || this.settleTimer !== null || this.status === "done") return;
    const check = this.current.check;
    if (!check || !this.base) return;
    if (!check(this.options.host.observe(), this.base, this.events)) return;
    // After "Show me" the view already holds what the guide did: only a change the user makes on top of it counts.
    if (this.status === "shown" && check(this.base, this.base, [])) return;
    this.statuses.set(this.key, "done");
    this.practicingNow = false;
    this.options.changed();
  }

  /** The window speaks another language: the voice goes on in it. */
  relocalize(): void {
    this.options.narrator?.relocalize();
    if (this.openNow) this.options.changed();
  }

  dispose(): void {
    this.clearSettle();
    this.openNow = false;
  }

  // --- what the card shows --------------------------------------------------------------------------------------

  view(): GuideCardView {
    const chapter = this.chapterList[this.chapterNow]!;
    const step = chapter.steps[this.stepNow]!;
    const narrator = this.options.narrator;
    const state = !this.openNow ? "closed" : this.finishedNow ? "finished" : this.pausedNow ? "paused" : "open";
    const absent = state === "open" && step.target ? this.options.host.absent(step.target) : null;
    const status = this.status;
    const note: GuideNote | null = this.finishedNow ? null : status === "done" ? "done" : absent ?? this.noteNow ?? (status === "shown" ? "shown" : null);
    const noteText = note === null ? null : NOTE_TEXT[note]();
    const practicing = this.practicingNow && status !== "done" && absent === null;
    return {
      state,
      chapter: this.chapterNow,
      chapters: this.chapterList.length,
      title: chapter.title(),
      topicLine: m("topicOf", { n: this.chapterNow + 1, of: this.chapterList.length }),
      step: this.stepNow,
      steps: chapter.steps.length,
      stepLine: m("stepOf", { n: this.stepNow + 1, of: chapter.steps.length }),
      text: this.finishedNow ? this.finishedText() : this.pausedNow ? m("paused") : practicing && step.tryText ? step.tryText() : step.text(),
      target: state === "open" && absent === null ? step.target : null,
      status,
      practicing,
      note,
      noteText,
      canTry: state !== "finished" && step.check !== null && step.tryText !== null && absent === null && status !== "done",
      canShow: state !== "finished" && step.show !== null,
      first: this.chapterNow === 0 && this.stepNow === 0 && !this.finishedNow,
      last: this.finishedNow,
      topics: this.chapterList.map((c, k) => ({ id: c.id, title: c.title(), visited: this.visited.has(c.id), current: k === this.chapterNow && !this.finishedNow })),
      sound: { on: narrator?.sound ?? false, supported: narrator?.supported ?? false, problem: narrator?.problem ?? null, reason: narrator?.problemReason ?? null },
    };
  }

  // --- inside ---------------------------------------------------------------------------------------------------

  private get current(): StepDef {
    return this.chapterList[this.chapterNow]!.steps[this.stepNow]!;
  }

  private get key(): string {
    return `${this.chapterList[this.chapterNow]!.id}.${this.current.id}`;
  }

  private get status(): GuideStepStatus {
    return this.statuses.get(this.key) ?? "open";
  }

  private enter(chapter: number, step: number, newView: boolean): void {
    this.chapterNow = chapter;
    this.stepNow = step;
    this.finishedNow = false;
    this.pausedNow = false;
    this.practicingNow = false;
    this.noteNow = null;
    this.events = [];
    // Each visit of a step starts it afresh: what was done before is not taken over.
    this.statuses.delete(this.key);
    const scene = newView ? this.chapterList[chapter]!.scene : this.current.scene;
    if (scene) {
      this.options.host.prepare(scene);
      this.settle();
    } else {
      this.clearSettle();
      this.base = this.options.host.observe();
    }
    this.narrate();
    this.options.changed();
    // A step whose check holds at once (the user already did it, a moment ago) says so.
    this.observe();
  }

  private finish(): void {
    this.finishedNow = true;
    this.pausedNow = false;
    this.practicingNow = false;
    this.clearSettle();
    this.narrate();
    this.options.changed();
  }

  private finishedText(): string {
    return this.options.practice ? m("finishedPractice") : m("finished");
  }

  /** The start of the checks, taken once the guide's own change of the view has settled. */
  private settle(): void {
    this.clearSettle();
    this.base = this.options.host.observe();
    const handle = this.options.clock.setTimeout(() => {
      if (this.settleTimer !== handle) return;
      this.settleTimer = null;
      this.base = this.options.host.observe();
      this.observe();
    }, SETTLE_MS);
    this.settleTimer = handle;
  }

  private clearSettle(): void {
    if (this.settleTimer !== null) this.options.clock.clearTimeout(this.settleTimer);
    this.settleTimer = null;
  }

  /** The voice reads what the card says now; paused: it stops. */
  private narrate(): void {
    const narrator = this.options.narrator;
    if (!narrator) return;
    if (!this.openNow || this.pausedNow) return narrator.station(null);
    const guide = this;
    const of = this.chapterList[this.chapterNow]!.steps.length;
    const step = this.stepNow + 1;
    const finished = this.finishedNow;
    const current = this.current;
    narrator.station({
      // Read when spoken, so a change of language is heard at once.
      get text() {
        return finished ? guide.finishedText() : current.text();
      },
      step,
      of,
      hint: "",
    });
  }
}

const NOTE_TEXT: Record<GuideNote, () => string> = {
  done: () => m("done"),
  shown: () => m("shown"),
  reduced: () => m("reduced"),
  hidden: () => m("absentHidden"),
  selection: () => m("absentSelection"),
  agent: () => m("absentAgent"),
  map: () => m("absentMap"),
};

/**
 * The example building of the guide: the most central type of the solution where the key figures name it, else the
 * first building of the city. `centralIndex` is the index of the central type (undefined when unknown).
 */
export function guideExample(kinds: ArrayLike<number>, buildingKind: number, centralIndex: number | undefined): number | null {
  if (centralIndex !== undefined && kinds[centralIndex] === buildingKind) return centralIndex;
  for (let i = 1; i < kinds.length; i++) if (kinds[i] === buildingKind) return i;
  return null;
}
