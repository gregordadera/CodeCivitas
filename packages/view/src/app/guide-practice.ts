/**
 * The practice tab of the interface guide: from a real solution, "Learn the interface" opens a separate
 * sample city in a tab of its own, so practising never changes the project view, its files or the agent chat.
 *
 * - **Where.** The server serves the built window under `/view/` without a token; `/view/index.html?guide=<chapter>`
 *   starts the window on the demo bridge with the practice city written beside it (`scripts/practice.mjs`). No socket:
 *   nothing reaches the server.
 * - **Nothing kept.** The page shares the origin, and so the cookies and the `localStorage`, with the project view.
 *   The practice page reads them (language, appearance, tour sound) but writes only into memory (`CookieJar`,
 *   `MemoryStore`): what is changed while practising is gone with the tab.
 *
 * Plain logic without DOM, tested in Node; the page itself is `window/practice.ts`.
 */

import { messages } from "../i18n/i18n.js";
import { SEEN_KEY, solutionKey, WELCOME_KEY } from "./first-start.js";
import { chapterOf, type GuideChapterId } from "./guide.js";

const m = messages("guide.practice", {
  chip: { en: "Practice", de: "Übung" },
  chipLong: { en: "Practice city", de: "Übungsstadt" },
  aboutTitle: { en: "About this practice city", de: "Über diese Übungsstadt" },
  about: {
    en: "This tab is for practising. The city is a small generated example, not your solution.",
    de: "Dieser Tab ist zum Üben da. Die Stadt ist ein kleines erzeugtes Beispiel, nicht deine Solution.",
  },
  untouched: {
    en: "Nothing here reaches your solution, its files or the chat with your agent, and nothing is kept: settings changed here are gone with the tab.",
    de: "Nichts hiervon erreicht deine Solution, ihre Dateien oder den Chat mit deinem Agenten, und nichts wird behalten: Hier geänderte Einstellungen sind mit dem Tab wieder weg.",
  },
  closeTab: { en: "Close this tab", de: "Diesen Tab schließen" },
  closeFailed: { en: "The browser keeps this tab open; close it yourself.", de: "Der Browser lässt diesen Tab offen; schließe ihn selbst." },
  save: {
    en: "Not in the practice city: nothing is saved here. Your solution keeps what you mark there.",
    de: "Nicht in der Übungsstadt: Hier wird nichts gespeichert. Deine Solution behält, was du dort markierst.",
  },
  analyse: {
    en: "Not in the practice city: nothing is analysed here. The city was made from a generated example beforehand.",
    de: "Nicht in der Übungsstadt: Hier wird nichts analysiert. Die Stadt wurde vorab aus einem erzeugten Beispiel gebaut.",
  },
  agent: {
    en: "Not in the practice city: no agent reads this tab. A question stays a draft you can copy.",
    de: "Nicht in der Übungsstadt: Kein Agent liest diesen Tab. Eine Frage bleibt ein Entwurf zum Kopieren.",
  },
  blocked: {
    en: "The browser did not open the practice tab. Allow pop-ups for this page and try again.",
    de: "Der Browser hat den Übungs-Tab nicht geöffnet. Erlaube Pop-ups für diese Seite und versuche es noch einmal.",
  },
  opened: { en: "The practice city opened in a new tab.", de: "Die Übungsstadt wurde in einem neuen Tab geöffnet." },
  missing: {
    en: "This CodeCivitas has no practice city (built without it). Try the sample city: codecivitas --sample",
    de: "Dieses CodeCivitas hat keine Übungsstadt (ohne sie gebaut). Probiere die Beispielstadt: codecivitas --sample",
  },
});

export type PracticeText = Parameters<typeof m>[0];
/** The words of the practice page and of its bridge, in the window's language. */
export const practiceText = (key: PracticeText): string => m(key);

/** Where the built window lies on the server, and the folder of the practice city in it (`scripts/practice.mjs`). */
export const PRACTICE_PAGE = "/view/index.html";
export const PRACTICE_DATA = "sample/";
/** The solution name the practice city's data gives (`demo-data.mjs`); its first flight counts as seen. */
export const PRACTICE_SOLUTION = "Sample.slnx";

/** What the address of the practice tab says. */
export interface PracticeStart {
  /** The chapter to start with; null: the first one. */
  chapter: GuideChapterId | null;
  /** The name of the user's agent in the project view, for the texts ("Ask Codex"); null when unknown. */
  agent: string | null;
}

const AGENT_NAME = /^[\p{L}\p{N} ._-]{1,40}$/u;

/** The address of the practice tab, on the same server as the project view. */
export function practiceUrl(start: PracticeStart, lang: string): string {
  const query = new URLSearchParams();
  query.set("guide", start.chapter ?? "");
  query.set("lang", lang);
  if (start.agent && AGENT_NAME.test(start.agent)) query.set("agent", start.agent);
  return `${PRACTICE_PAGE}?${query.toString()}`;
}

/** The practice start an address asks for (`?guide=`), or null for an ordinary page. */
export function practiceOf(search: string): PracticeStart | null {
  const query = new URLSearchParams(search);
  if (!query.has("guide")) return null;
  const agent = query.get("agent");
  return { chapter: chapterOf(query.get("guide")), agent: agent && AGENT_NAME.test(agent) ? agent : null };
}

// ---------------------------------------------------------------------------------------------------------------
// Storage that stays in the tab.

/**
 * `document.cookie` in memory: starts with the cookies of the page and takes every assignment
 * (`name=value; Max-Age=…; Path=/`) as the browser would, without writing it anywhere. `Max-Age=0` or an expiry in the
 * past deletes the cookie.
 */
export class CookieJar {
  private readonly cookies = new Map<string, string>();

  constructor(initial: string) {
    for (const part of initial.split(";")) {
      const at = part.indexOf("=");
      const name = (at < 0 ? "" : part.slice(0, at)).trim();
      if (name !== "") this.cookies.set(name, part.slice(at + 1).trim());
    }
  }

  /** As `document.cookie` reads: `a=1; b=2`. */
  get text(): string {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  }

  /** As `document.cookie = …` writes. */
  set(assignment: string): void {
    const [pair, ...attributes] = assignment.split(";");
    const at = pair!.indexOf("=");
    if (at < 0) return;
    const name = pair!.slice(0, at).trim();
    if (name === "") return;
    const gone = attributes.some((a) => {
      const [k, v] = a.split("=").map((s) => s.trim().toLowerCase());
      if (k === "max-age") return Number(v) <= 0;
      if (k === "expires") return Date.parse(v ?? "") < Date.now();
      return false;
    });
    if (gone) this.cookies.delete(name);
    else this.cookies.set(name, pair!.slice(at + 1).trim());
  }

  get(name: string): string | null {
    const value = this.cookies.get(name);
    return value === undefined ? null : decodeURIComponent(value);
  }
}

/** A `Storage` (as `localStorage`) in memory, filled from another one at the start. */
export class MemoryStore {
  private readonly items = new Map<string, string>();

  constructor(seed: Iterable<readonly [string, string]> = []) {
    for (const [k, v] of seed) this.items.set(k, v);
  }

  get length(): number {
    return this.items.size;
  }

  key(index: number): string | null {
    return [...this.items.keys()][index] ?? null;
  }

  getItem(key: string): string | null {
    return this.items.get(String(key)) ?? null;
  }

  setItem(key: string, value: string): void {
    this.items.set(String(key), String(value));
  }

  removeItem(key: string): void {
    this.items.delete(String(key));
  }

  clear(): void {
    this.items.clear();
  }
}

/**
 * The cookies of the practice tab at its start: those of the page, and the first flight of the practice city and the
 * card after it as seen, so neither stands in front of the guide.
 */
export function practiceCookies(initial: string): CookieJar {
  const jar = new CookieJar(initial);
  const seen = (jar.get(SEEN_KEY) ?? "").split(".").filter((k) => k !== "");
  const key = solutionKey(PRACTICE_SOLUTION);
  if (!seen.includes(key)) seen.push(key);
  jar.set(`${SEEN_KEY}=${encodeURIComponent(seen.join("."))}`);
  jar.set(`${WELCOME_KEY}=1`);
  return jar;
}
