/**
 * The tour player of the window: what the tour bar shows and when the window steps on. No DOM,
 * no three.js, no speech engine: clock, speech and the bridge are passed in, so the logic runs in Node tests.
 *
 * - **The server leads, the window paces.** The server says which station plays and in which state (`tour`); the
 *   station's scene follows as a `scene` with origin "tour". The text starts only once the view has confirmed that
 *   scene (the camera has arrived and the arcs are there: `arrived`). When the text is done the window sends
 *   `tour.control { action: "next", at, auto: true }`, and only while the tour plays at that station.
 * - **Sentence by sentence.** Subtitles are always there, one sentence at a time (`tourSentences`). Without sound a
 *   station lasts its `seconds`, shared out over its sentences by their length. With sound (only after the user
 *   switched it on) each sentence is spoken and the next follows when it ended; the station still lasts at least
 *   its `seconds`, so a curated station keeps its pace.
 * - **The human leads too.** Pause, back, next, the station list, a question and stop cut the speech at once; the
 *   server's answer follows. A tour that plays while the window is hidden waits for it without sound (the user would
 *   miss the station); with sound it goes on, as one listens to a talk.
 * - **Nothing stays stuck.** A scene that never comes (a window that reconnected in the middle of a station) starts
 *   the text after `ARRIVE_WAIT_MS`; a voice that never reports its end is cut after a generous estimate; a sentence
 *   the browser cannot speak (no voice for the language, speech blocked) is shown for its time instead. A step that
 *   fell into a dropped connection (the bridge sends only while it is open) goes out again when it is back
 *   (`connectionChanged`); the server ignores it if the tour moved on meanwhile (another `at`).
 * - **One voice.** Only the leading window speaks (`setFollowing`): a second window shows the bar and the subtitles
 *   at its own pace, without sound, so two voices never talk over each other. It speaks again from the sentence
 *   shown once the user works in it (it leads then).
 */

import type { TourAction, TourInfo, TourLevel, TourStationInfo, ViewMessage } from "@codecivitas/core";
import { messages } from "../i18n/i18n.js";
import { chosenLang, chosenText, preferredChoice, sentenceRuns, type TourSentence } from "../ui/tour-text.js";

const m = messages("tour.player", {
  follower: { en: "Sound plays in the window in use; this one shows the subtitles.", de: "Der Ton läuft im Fenster, das gerade benutzt wird; dieses zeigt die Untertitel." },
  noVoice: { en: "No voice for “{lang}” on this system: subtitles only.", de: "Keine Stimme für „{lang}“ auf diesem System: nur Untertitel." },
  blocked: { en: "The browser did not allow speech yet: click Sound once more.", de: "Der Browser hat das Sprechen noch nicht erlaubt: klicke noch einmal auf Ton." },
  failed: { en: "The voice stopped: this station goes on with subtitles.", de: "Die Stimme ist verstummt: Diese Station geht mit Untertiteln weiter." },
});

/** Timers and time, so tests can step through a tour. */
export interface TourClock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** How speaking one sentence ended. `ended`: it was spoken; the others say why it was not. */
export type SpeechResult = "ended" | "no-voice" | "blocked" | "failed";

/** The speech engine of the browser behind a small interface (`speak(text, language)` with an end). */
export interface TourSpeaker {
  /** The browser can speak at all. */
  readonly supported: boolean;
  /** Speaks one sentence; `done` once it ended or failed. Not called after `cancel`. */
  speak(text: string, lang: string, done: (result: SpeechResult) => void): void;
  /** Stops at once; the pending `done` is dropped. */
  cancel(): void;
  /** Speed of the voice (1: the system's pace); the estimates of a sentence's length follow it. */
  readonly rate?: number;
}

/**
 * `idle`: nothing plays here (paused, waiting, ended, no tour). `arriving`: the station plays, its scene is on its
 * way. `reading`: subtitles (and speech) of the station. `lingering`: the last sentence is done, the station stays
 * until its time is up. `stepping`: the window asked for the next station.
 */
export type TourPhase = "idle" | "arriving" | "reading" | "lingering" | "stepping";

/** A step the user asks for at the tour bar. `toggle`: pause or resume (Space); `again`: from the first station. */
export type TourBarAction = "back" | "next" | "toggle" | "pause" | "resume" | "stop" | "again" | "go";

/** The scene of a station was confirmed: when, how long it took, and whether the view had to give up waiting. */
export interface TourArrival {
  id: number;
  index: number;
  /** Time from the scene to its confirmation, ms. */
  durationMs: number;
  /** Confirmed by the view's time limit (`ackWaitMs`), or started without a scene (`ARRIVE_WAIT_MS`). */
  fallback: boolean;
  /** The camera had arrived by itself when the scene was confirmed. */
  camera: boolean;
  at: number;
}

/** Longest wait for the scene of a station before its text starts anyway (the view confirms after 3 s at most). */
export const ARRIVE_WAIT_MS = 6000;
/** A sentence without sound stays at least this long. */
export const SENTENCE_MIN_MS = 1500;
/** After the last spoken sentence the picture stays a moment before the next station. */
export const LINGER_MS = 1200;
/** Pause between two spoken sentences. */
export const SENTENCE_GAP_MS = 150;
/** How long a pause pressed in this window counts as "pressed here" for the words of the bar. */
const PAUSED_HERE_MS = 5000;

/** Words of a sentence; at least one. */
const words = (s: string) => Math.max(1, s.split(/\s+/).filter(Boolean).length);

/**
 * How long each sentence stays without sound: the station's time shared out by the length of the sentences, each
 * at least `SENTENCE_MIN_MS`. The sum is the station's time, or more when short sentences needed their minimum.
 */
export function sentenceSchedule(sentences: readonly string[], totalMs: number): number[] {
  if (sentences.length === 0) return [];
  const weights = sentences.map((s) => Math.max(2, words(s)));
  const sum = weights.reduce((a, b) => a + b, 0);
  return weights.map((w) => Math.max(SENTENCE_MIN_MS, Math.round((totalMs * w) / sum)));
}

/** About how long a voice takes for a sentence (2.6 words a second, as the browsers' voices do at rate 1). */
export function speechEstimateMs(sentence: string): number {
  return Math.max(1500, Math.round((words(sentence) / 2.6) * 1000 + 600));
}

/** When a voice that never reported its end is cut: twice the estimate and four seconds more. */
export function speechWatchdogMs(sentence: string): number {
  return speechEstimateMs(sentence) * 2 + 4000;
}

export interface TourPlaybackOptions {
  send: (message: ViewMessage) => void;
  clock: TourClock;
  speaker: TourSpeaker;
  /** Something the bar shows changed. */
  changed: () => void;
}

/** The line at the sound switch of a window that does not lead: the leading one speaks (English, as at load). */
export const FOLLOWER_SOUND_TEXT = m("follower");

/** What the bar draws, as one snapshot. */
export interface TourSnapshot {
  tour: TourInfo | null;
  /** The station the bar shows (the server's current one). */
  station: TourStationInfo | null;
  phase: TourPhase;
  sentences: readonly TourSentence[];
  /** The sentence shown now; -1: the whole text (nothing is read now). */
  sentence: number;
  /** Where the line under the bar stands: at `from`, moving to `to` within `ms` (fractions of the station). */
  progress: { from: number; to: number; ms: number } | null;
  sound: boolean;
  soundSupported: boolean;
  /**
   * Why the last sentence was not spoken, in the user's words; null when sound works or is off. In a window that does
   * not lead: `FOLLOWER_SOUND_TEXT`.
   */
  soundProblem: string | null;
  /**
   * The reason behind `soundProblem` when the voice of this window failed; null otherwise (sound works or is off, or
   * another window leads). "no-voice": the bar links the line to the tour sound settings (`soundSettingsHelp`).
   */
  soundProblemReason: SpeechResult | null;
  /** The chosen language and level; null: the tour's own. */
  choice: { lang: string; level: TourLevel } | null;
  /** The bar was closed after the end; it comes back with the next tour or step. */
  dismissed: boolean;
  /** The user pressed pause in this window a moment ago. */
  pausedHere: boolean;
  /** The window waits for the page to be seen again before it goes on (no sound). */
  held: boolean;
}

interface Timer {
  handle: unknown;
  deadline: number;
  fn: () => void;
}

export class TourPlayback {
  private info: TourInfo | null = null;
  private phaseNow: TourPhase = "idle";
  /** Station of the playback (server index) and tour id. */
  private id = -1;
  private index = -1;
  private reading: TourSentence[] = [];
  /** The text the station being read was split from, to see whether a change of language changes it. */
  private readingText = "";
  private schedule: number[] = [];
  private sentenceNow = -1;
  private stationStartedAt = 0;
  /** When the sentence shown now started (its line under the bar runs from there). */
  private sentenceStartedAt = 0;
  private stationMinMs = 0;
  private lang = "en";
  private timer: Timer | null = null;
  /** Time left of a timer held while the page is hidden. */
  private heldTimer: { ms: number; fn: () => void } | null = null;
  /** Speech of the current sentence is running. */
  private speaking = false;
  /** The voice failed at this station: the rest of it is shown without sound. */
  private silentStation = false;
  /** Counts the starts of sentences, so an old end of speech is not taken for a new one. */
  private token = 0;
  private progressNow: TourSnapshot["progress"] = null;
  private soundOn = false;
  /** Why the voice failed, kept as a reason so the line follows the language of the window. */
  private problem: { result: SpeechResult; lang: string } | null = null;
  private choiceNow: { lang: string; level: TourLevel } | null = null;
  /** The user chose a text in the bar: the window no longer picks one in its own language (`preferredChoice`). */
  private chosenByUser = false;
  private dismissedNow = false;
  private pausedAt = -Infinity;
  private hidden = false;
  /** Another window leads: this one does not speak (`setFollowing`). */
  private following = false;
  /** The last confirmations of station scenes, for checks in the browser console. */
  readonly arrivals: TourArrival[] = [];

  constructor(private readonly options: TourPlaybackOptions) {}

  // --- reading ---------------------------------------------------------------------------------------------------

  get snapshot(): TourSnapshot {
    const tour = this.info;
    const station = tour ? (tour.stations[tour.index] ?? null) : null;
    const reading = this.phaseNow === "reading" || this.phaseNow === "lingering";
    return {
      tour,
      station,
      phase: this.phaseNow,
      sentences: reading ? this.reading : station && tour ? sentenceRuns(chosenText(station, tour, this.choiceNow)) : [],
      sentence: reading ? this.sentenceNow : -1,
      progress: reading ? this.progressNow : null,
      sound: this.soundOn,
      soundSupported: this.options.speaker.supported,
      soundProblem: !this.soundOn ? null : this.following && this.options.speaker.supported ? m("follower") : this.problem && soundProblemText(this.problem.result, this.problem.lang),
      soundProblemReason: !this.soundOn || (this.following && this.options.speaker.supported) ? null : (this.problem?.result ?? null),
      choice: this.choiceNow,
      dismissed: this.dismissedNow,
      pausedHere: this.options.clock.now() - this.pausedAt < PAUSED_HERE_MS,
      held: this.heldTimer !== null,
    };
  }

  get phase(): TourPhase {
    return this.phaseNow;
  }

  /** A tour runs or has ended and its bar was not closed. */
  get active(): boolean {
    return this.info !== null && !(this.info.state === "ended" && this.dismissedNow);
  }

  // --- what the server says --------------------------------------------------------------------------------------

  /** A `tour` message: the tour as the server holds it now. */
  update(info: TourInfo | null): void {
    const before = this.info;
    this.info = info;
    if (!info) {
      this.halt();
      this.id = -1;
      this.index = -1;
      this.choiceNow = null;
      this.chosenByUser = false;
      this.dismissedNow = false;
      return this.options.changed();
    }
    const fresh = !before || before.id !== info.id;
    if (fresh) {
      this.choiceNow = null;
      this.chosenByUser = false;
      this.dismissedNow = false;
    }
    if (info.state !== "ended") this.dismissedNow = false;
    if (info.state !== "playing") {
      this.halt();
      this.index = info.index;
      this.id = info.id;
    } else {
      const same = !fresh && before!.state === "playing" && this.id === info.id && this.index === info.index;
      // A step, a resume, a new tour: the station's scene is on its way. The same station playing on (stations were
      // added, a question was read): nothing changes, unless its words did (`restated`).
      if (!same || this.phaseNow === "idle") this.expect(info.id, info.index);
      else this.restated();
    }
    // Until the user chooses, a tour in another language shows its texts in the window's language when the stations
    // have them (stations planned later may bring them). Not while a station is read: its text stays as it started.
    if (!this.chosenByUser && this.phaseNow !== "reading" && this.phaseNow !== "lingering") this.choiceNow = preferredChoice(info);
    this.options.changed();
  }

  /** The view confirmed the scene of a station (`ViewApp` event `tourArrived`). */
  arrived(id: number, index: number, durationMs: number, fallback: boolean, camera = !fallback): void {
    this.arrivals.push({ id, index, durationMs, fallback, camera, at: this.options.clock.now() });
    if (this.arrivals.length > 30) this.arrivals.shift();
    const info = this.info;
    // An older station, another tour, a tour that was paused meanwhile: the text does not start.
    if (!info || info.id !== id || info.index !== index || info.state !== "playing") return;
    this.id = id;
    this.index = index;
    this.startStation();
  }

  // --- what the user does ----------------------------------------------------------------------------------------

  /** A button or key of the tour bar. Tour controls are no user input: they never count as navigation. */
  control(action: TourBarAction, index?: number): void {
    const info = this.info;
    if (!info) return;
    const at = info.index;
    const send = (a: TourAction, extra: { index?: number } = {}) => this.options.send({ type: "tour.control", action: a, at, ...extra });
    switch (action) {
      case "toggle":
        if (info.state === "playing" || info.state === "waiting") return this.control("pause");
        return this.control(info.state === "ended" ? "again" : "resume");
      case "pause":
        if (info.state !== "playing" && info.state !== "waiting") return;
        this.pausedAt = this.options.clock.now();
        this.halt();
        send("pause");
        break;
      case "resume":
        if (info.state === "ended") return this.control("again");
        this.halt();
        send("resume");
        break;
      case "back":
        // At the first station, back plays it again (as the back key of a player starts the track again).
        this.halt();
        send("back");
        break;
      case "next":
        if (info.state === "ended") return;
        this.halt();
        send("next");
        break;
      case "go": {
        if (index === undefined || !Number.isInteger(index) || index < 0 || index >= info.stations.length) return;
        this.halt();
        send("go", { index });
        break;
      }
      case "again":
        this.halt();
        send("go", { index: 0 });
        break;
      case "stop":
        if (info.state === "ended") {
          this.dismissedNow = true;
          break;
        }
        this.halt();
        send("stop");
        break;
    }
    this.options.changed();
  }

  /** A question at the station. False when there is nothing to send. The server pauses the tour. */
  ask(text: string): boolean {
    const info = this.info;
    const q = text.replace(/\s+/g, " ").trim();
    if (!info || q === "") return false;
    this.halt();
    this.options.send({ type: "tour.question", text: q, at: info.index });
    this.options.changed();
    return true;
  }

  /** Closes the bar of an ended tour. */
  dismiss(): void {
    this.dismissedNow = true;
    this.options.changed();
  }

  /** Sound on or off (only ever on after the user switched it on). Applies to the sentence shown now. */
  setSound(on: boolean): void {
    if (on === this.soundOn) return;
    this.soundOn = on;
    this.problem = null;
    this.silentStation = false;
    if (this.phaseNow === "reading" && this.sentenceNow >= 0) this.startSentence(this.sentenceNow);
    else if (!on) this.options.speaker.cancel();
    this.options.changed();
  }

  /** Another language or level for the texts. The station being read starts its text again. */
  choose(choice: { lang: string; level: TourLevel } | null): void {
    this.choiceNow = choice;
    this.chosenByUser = true;
    if (this.phaseNow === "reading" || this.phaseNow === "lingering") this.startStation();
    this.options.changed();
  }

  /**
   * The window speaks another language. Unless the user chose a text in the bar, a tour that has texts in the new
   * language shows them, and the station being read changes its words at once: it goes on at the same share of its
   * text, from the start of a sentence, in the voice of the new language. A walk of the window itself comes in new
   * words through `update` first; its text changes the same way.
   */
  relocalize(): void {
    const info = this.info;
    if (!info) return this.options.changed();
    if (!this.chosenByUser) this.choiceNow = preferredChoice(info);
    const station = info.stations[this.index];
    if ((this.phaseNow === "reading" || this.phaseNow === "lingering") && station && chosenText(station, info, this.choiceNow) !== this.readingText) this.readAtShare();
    this.options.changed();
  }

  /** The station being read starts its new text at the same share of it, from the start of a sentence. */
  private readAtShare(): void {
    const share = this.phaseNow === "lingering" ? 1 : this.reading.length > 0 ? Math.max(0, this.sentenceNow) / this.reading.length : 0;
    this.startStation();
    const at = Math.min(this.reading.length - 1, Math.floor(share * this.reading.length));
    if (at > 0) this.startSentence(at);
  }

  /**
   * The station being read came again in other words while it plays: a walk of this window got the documentation
   * summary of its station after its text had started (the summary is asked for when the walk
   * starts and may come late). The subtitles take the new text at once, without starting the station again: the
   * sentence shown (and spoken) goes on where it is, and the station reads on in the new text after it. A sentence
   * added after it is read and spoken in turn (also when the station only lingered); one added before it is not, so
   * nothing is said twice. A text with nothing in common at the sentence shown starts at the same share, as a change of
   * language does.
   */
  private restated(): void {
    if (this.phaseNow !== "reading" && this.phaseNow !== "lingering") return;
    const info = this.info!;
    const station = info.stations[this.index];
    if (!station) return;
    const text = chosenText(station, info, this.choiceNow);
    if (text === this.readingText) return;
    const next = sentenceRuns(text);
    const at = sameSentenceAt(this.reading.map((s) => s.text), next.map((s) => s.text), this.sentenceNow);
    if (at === null) return this.readAtShare();
    const n = next.length;
    this.readingText = text;
    this.reading = next;
    this.sentenceNow = at;
    // A longer text gets the station's longer time; the sentence shown keeps the time it started with.
    this.stationMinMs = Math.max(1, station.seconds) * 1000;
    this.schedule = sentenceSchedule(next.map((s) => s.text), this.stationMinMs);
    if (this.phaseNow === "lingering") {
      // The last sentence was done: what came after it is read now.
      if (at + 1 < n) {
        this.phaseNow = "reading";
        return this.startSentence(at + 1);
      }
      this.progressNow = { from: 1, to: 1, ms: 0 };
      return this.options.changed();
    }
    // The line under the bar goes on from where it stands, in the shares of the new text.
    const old = this.progressNow;
    const elapsed = Math.max(0, this.options.clock.now() - this.sentenceStartedAt);
    const share = old && old.ms > 0 ? Math.min(1, elapsed / old.ms) : 0;
    this.progressNow = { from: (at + share) / n, to: (at + 1) / n, ms: old ? Math.max(0, old.ms - elapsed) : 0 };
    this.sentenceStartedAt = this.options.clock.now() - (old ? Math.min(elapsed, old.ms) : 0);
    this.options.changed();
  }

  /** The page was hidden or is seen again. Without sound the tour waits for it. */
  setHidden(hidden: boolean): void {
    if (hidden === this.hidden) return;
    this.hidden = hidden;
    if (hidden) this.hold();
    else this.release();
    this.options.changed();
  }

  /**
   * Another window leads (true) or this one leads again (false). Only the leading window speaks: the sentence shown
   * goes on silently for its time, or is spoken from its start when this window leads again.
   */
  setFollowing(following: boolean): void {
    if (following === this.following) return;
    const voicedBefore = this.voiced;
    this.following = following;
    if (voicedBefore !== this.voiced && this.phaseNow === "reading" && this.sentenceNow >= 0) this.startSentence(this.sentenceNow);
    else if (following && this.soundOn) this.options.speaker.cancel();
    this.options.changed();
  }

  /**
   * The connection to the server is back (true) or gone (false). A step sent at the end of a station while the
   * connection was down was lost: it goes out again, as long as the tour still plays that station here. The server
   * ignores it when the tour moved on meanwhile.
   */
  connectionChanged(connected: boolean): void {
    if (!connected || this.phaseNow !== "stepping") return;
    const info = this.info;
    if (!info || info.state !== "playing" || info.id !== this.id || info.index !== this.index) return;
    this.options.send({ type: "tour.control", action: "next", at: this.index, auto: true });
  }

  dispose(): void {
    this.halt();
  }

  // --- the station -----------------------------------------------------------------------------------------------

  /** The station plays and its scene is on its way; if none comes, the text starts after `ARRIVE_WAIT_MS`. */
  private expect(id: number, index: number): void {
    this.halt();
    this.id = id;
    this.index = index;
    this.phaseNow = "arriving";
    this.wait(ARRIVE_WAIT_MS, () => {
      const info = this.info;
      if (this.phaseNow !== "arriving" || !info || info.state !== "playing" || info.index !== index) return;
      this.arrivals.push({ id, index, durationMs: ARRIVE_WAIT_MS, fallback: true, camera: false, at: this.options.clock.now() });
      this.startStation();
    });
  }

  private startStation(): void {
    const info = this.info!;
    const station = info.stations[this.index];
    this.halt();
    if (!station) return;
    this.phaseNow = "reading";
    this.readingText = chosenText(station, info, this.choiceNow);
    this.reading = sentenceRuns(this.readingText);
    if (this.reading.length === 0) this.reading = [{ text: station.title, runs: [{ kind: "text", text: station.title }], paragraph: false }];
    this.lang = chosenLang(station, info, this.choiceNow);
    this.stationStartedAt = this.options.clock.now();
    this.stationMinMs = Math.max(1, station.seconds) * 1000;
    this.schedule = sentenceSchedule(this.reading.map((s) => s.text), this.stationMinMs);
    this.silentStation = false;
    this.startSentence(0);
  }

  private get voiced(): boolean {
    return this.soundOn && this.options.speaker.supported && !this.silentStation && !this.following;
  }

  private startSentence(i: number): void {
    this.clearTimer();
    this.heldTimer = null;
    this.stopSpeech();
    this.sentenceNow = i;
    this.sentenceStartedAt = this.options.clock.now();
    const n = this.reading.length;
    const sentence = this.reading[i]!;
    const token = ++this.token;
    if (this.voiced) {
      this.speaking = true;
      // A slower voice takes longer: the line under the bar and the watchdog follow its speed.
      const pace = Math.max(0.5, this.options.speaker.rate ?? 1);
      const estimate = Math.round(speechEstimateMs(sentence.text) / pace);
      this.progressNow = { from: i / n, to: (i + 1) / n, ms: estimate };
      this.options.speaker.speak(sentence.text, this.lang, (result) => this.spoken(token, result));
      // A voice that never says it ended must not hold the tour.
      this.wait(Math.round(speechWatchdogMs(sentence.text) / Math.min(1, pace)), () => this.spoken(token, "ended"), false);
    } else {
      const ms = this.schedule[i] ?? SENTENCE_MIN_MS;
      this.progressNow = { from: i / n, to: (i + 1) / n, ms };
      this.wait(ms, () => this.nextSentence());
    }
    this.options.changed();
  }

  private spoken(token: number, result: SpeechResult): void {
    if (token !== this.token || this.phaseNow !== "reading") return;
    this.speaking = false;
    this.clearTimer();
    if (result === "ended") {
      this.wait(SENTENCE_GAP_MS, () => this.nextSentence(), false);
      return;
    }
    this.problem = { result, lang: this.lang };
    // The rest of the station is shown for its time; the next station tries the voice again.
    this.silentStation = true;
    this.startSentence(this.sentenceNow);
  }

  private nextSentence(): void {
    if (this.phaseNow !== "reading") return;
    if (this.sentenceNow + 1 < this.reading.length) return this.startSentence(this.sentenceNow + 1);
    const rest = this.stationMinMs - (this.options.clock.now() - this.stationStartedAt);
    const linger = this.voiced ? Math.max(LINGER_MS, rest) : rest;
    if (linger > 30) {
      this.phaseNow = "lingering";
      this.progressNow = { from: 1, to: 1, ms: 0 };
      this.wait(linger, () => this.step());
      this.options.changed();
      return;
    }
    this.step();
  }

  /** The text is done: ask for the next station, only while the tour plays at this one. */
  private step(): void {
    const info = this.info;
    this.clearTimer();
    if (info && info.state === "playing" && info.id === this.id && info.index === this.index) {
      this.phaseNow = "stepping";
      this.options.send({ type: "tour.control", action: "next", at: this.index, auto: true });
    } else this.phaseNow = "idle";
    this.options.changed();
  }

  // --- timers and speech -----------------------------------------------------------------------------------------

  /** Runs `fn` after `ms`. `holdable`: the timer waits while the page is hidden and nothing is spoken. */
  private wait(ms: number, fn: () => void, holdable = true): void {
    this.clearTimer();
    if (holdable && this.hidden && !this.voiced && this.phaseNow !== "arriving") {
      this.heldTimer = { ms, fn };
      return;
    }
    const deadline = this.options.clock.now() + ms;
    const timer: Timer = {
      deadline,
      fn,
      handle: this.options.clock.setTimeout(() => {
        if (this.timer !== timer) return;
        this.timer = null;
        fn();
      }, ms),
    };
    this.timer = timer;
  }

  private clearTimer(): void {
    if (this.timer) this.options.clock.clearTimeout(this.timer.handle);
    this.timer = null;
  }

  private hold(): void {
    // Speech goes on in the background, as does the wait for a scene; a silent station waits to be seen.
    if (!this.timer || this.speaking || this.phaseNow === "arriving" || this.voiced) return;
    const ms = Math.max(0, this.timer.deadline - this.options.clock.now());
    const fn = this.timer.fn;
    this.clearTimer();
    this.heldTimer = { ms, fn };
  }

  private release(): void {
    const held = this.heldTimer;
    if (!held) return;
    this.heldTimer = null;
    if (this.phaseNow === "reading" && this.sentenceNow >= 0) {
      const n = this.reading.length;
      const total = this.schedule[this.sentenceNow] ?? held.ms;
      const from = (this.sentenceNow + Math.max(0, Math.min(1, 1 - held.ms / Math.max(1, total)))) / n;
      this.progressNow = { from, to: (this.sentenceNow + 1) / n, ms: held.ms };
    }
    this.wait(held.ms, held.fn);
  }

  private stopSpeech(): void {
    if (this.speaking) this.options.speaker.cancel();
    this.speaking = false;
  }

  /** Stops what plays here: speech, timers; the bar shows the whole text again. */
  private halt(): void {
    this.token++;
    this.clearTimer();
    this.heldTimer = null;
    this.stopSpeech();
    // A voice queued by the browser stops too, even when no sentence of ours is speaking now.
    if (this.soundOn) this.options.speaker.cancel();
    this.phaseNow = "idle";
    this.sentenceNow = -1;
    this.progressNow = null;
  }
}

/**
 * Where the sentence shown (`at` of `before`) stands in a new text of the same station (`after`), or null when the new
 * text does not hold it in the same place: unchanged up to it (a sentence added after it, as the summary of a walk's
 * first station is), or unchanged from it to the end (a sentence added before it, as at the last station of a walk,
 * whose summary comes before its closing paragraph).
 */
export function sameSentenceAt(before: readonly string[], after: readonly string[], at: number): number | null {
  if (at < 0 || at >= before.length) return null;
  const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
  if (after.length > at && same(before.slice(0, at + 1), after.slice(0, at + 1))) return at;
  const tail = before.length - at;
  if (after.length >= tail && same(before.slice(at), after.slice(after.length - tail))) return after.length - tail;
  return null;
}

/**
 * The line about a failed voice links to the tour sound settings: only when the system has no voice for the
 * language, which the settings show and let the user choose around. A blocked or stopped voice is no matter of them.
 */
export function soundSettingsHelp(result: SpeechResult | null | undefined): boolean {
  return result === "no-voice";
}

/** Why a sentence was not spoken, for the line at the sound switch. */
export function soundProblemText(result: SpeechResult, lang: string): string | null {
  switch (result) {
    case "no-voice":
      return m("noVoice", { lang });
    case "blocked":
      return m("blocked");
    case "failed":
      return m("failed");
    default:
      return null;
  }
}
