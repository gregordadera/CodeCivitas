/**
 * The graphics setting of the window: `auto` or one of five levels (`render/detail.ts`). Plain logic without DOM;
 * the cookies come from `cookieStorage` in `browser-env.ts`.
 *
 * - `auto` is the default, so it needs no cookie; an unknown value counts as `auto`.
 * - With `auto` the level the automatic found is remembered as well. The next window starts there instead of
 *   finding it again, so the picture does not change shortly after every start.
 * - Both are read before the renderer is created: the level holds from the first frame on.
 * - Neither the scene nor the protocol knows the setting. It is a matter of this screen alone.
 */

import {
  DEFAULT_DETAIL,
  DETAIL_LEVELS,
  DETAIL_NAMES,
  isDetailLevel,
  type DetailLevel,
  type DetailSetting,
} from "../render/detail.js";
import { formatDecimal, messages } from "../i18n/i18n.js";

const m = messages("graphics", {
  autoChoice: { en: "Auto ({level} now)", de: "Auto (jetzt {level})" },
  command: { en: "Graphics: {choice}", de: "Grafik: {choice}" },
  hintAuto: { en: "More detail while the view stays fluid", de: "Mehr Details, solange die Ansicht flüssig bleibt" },
  hintLowest: { en: "Least detail, fastest", de: "Am wenigsten Details, am schnellsten" },
  hintHighest: { en: "Most detail", de: "Die meisten Details" },
  hintBalanced: { en: "Balanced", de: "Ausgewogen" },
  fixedTitle: { en: "Graphics: level {level} of 5 ({name}). Click to choose.", de: "Grafik: Stufe {level} von 5 ({name}). Klicke zum Wählen." },
  cost: { en: ", a frame took {ms} ms", de: ", ein Bild brauchte {ms} ms" },
  autoText: { en: "Auto · {level}", de: "Auto · {level}" },
  autoTitle: { en: "Graphics: Auto, level {level} of 5 now{cost}. Click to choose.", de: "Grafik: Auto, jetzt Stufe {level} von 5{cost}. Klicke zum Wählen." },
});

export type { DetailLevel, DetailSetting } from "../render/detail.js";

export const GRAPHICS_SETTINGS: readonly DetailSetting[] = ["auto", ...DETAIL_LEVELS];

/** Cookie that remembers the setting ("auto", "1" … "5"). */
export const GRAPHICS_COOKIE = "codecivitas_graphics";
/** Cookie that remembers the level the automatic found ("1" … "5"). */
export const GRAPHICS_AUTO_COOKIE = "codecivitas_graphics_auto";

/** What a stored setting means; anything unknown, and nothing at all, is `auto`. */
export function parseGraphicsSetting(value: string | null | undefined): DetailSetting {
  const level = parseLevel(value);
  return level ?? "auto";
}

/** What a stored level means; anything unknown, and nothing at all, is level 3. */
export function parseGraphicsLevel(value: string | null | undefined): DetailLevel {
  return parseLevel(value) ?? DEFAULT_DETAIL;
}

function parseLevel(value: string | null | undefined): DetailLevel | null {
  if (typeof value !== "string" || !/^[1-5]$/.test(value)) return null;
  const level = Number(value);
  return isDetailLevel(level) ? level : null;
}

/** Entry of the menu of the switch: "Auto (4 now)", "3 · Medium". `level` is the level in force. */
export function graphicsChoice(setting: DetailSetting, level: DetailLevel): string {
  return setting === "auto" ? m("autoChoice", { level }) : `${setting} · ${DETAIL_NAMES[setting]}`;
}

/** Entry of the command palette: "Graphics: Auto (4 now)", "Graphics: 3 · Medium". */
export function graphicsCommandLabel(setting: DetailSetting, level: DetailLevel): string {
  return m("command", { choice: graphicsChoice(setting, level) });
}

/** What a menu entry says under its name. */
export function graphicsHint(setting: DetailSetting): string {
  if (setting === "auto") return m("hintAuto");
  if (setting === 1) return m("hintLowest");
  if (setting === 5) return m("hintHighest");
  return setting === DEFAULT_DETAIL ? m("hintBalanced") : "";
}

export interface GraphicsSwitch {
  /** Text of the small switch: "Auto · 4" or "3". */
  text: string;
  title: string;
}

/**
 * What the small switch shows. With `auto` it names the level in force as well, and the title says what a frame
 * cost when it was last measured.
 */
export function graphicsSwitch(setting: DetailSetting, level: DetailLevel, costMs: number | null = null): GraphicsSwitch {
  if (setting !== "auto") return { text: String(setting), title: m("fixedTitle", { level: setting, name: DETAIL_NAMES[setting].toLowerCase() }) };
  const cost = costMs !== null && Number.isFinite(costMs) ? m("cost", { ms: formatDecimal(costMs, 1) }) : "";
  return { text: m("autoText", { level }), title: m("autoTitle", { level, cost }) };
}

/** Where the setting is kept; `cookieStorage` in the browser. */
export interface GraphicsStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/**
 * Holds the setting and what the automatic found, and remembers both. The renderer is told by the window; this
 * class only keeps the choice.
 */
export class GraphicsControl {
  private current: DetailSetting;
  private found: DetailLevel;

  constructor(private readonly storage: GraphicsStorage | null) {
    this.current = parseGraphicsSetting(this.read(GRAPHICS_COOKIE));
    this.found = parseGraphicsLevel(this.read(GRAPHICS_AUTO_COOKIE));
  }

  get setting(): DetailSetting {
    return this.current;
  }

  /** The level `auto` starts from: what it found last, level 3 for a new user. */
  get autoLevel(): DetailLevel {
    return this.found;
  }

  /** Chooses a setting and remembers it. */
  set(setting: DetailSetting): void {
    this.current = setting;
    this.write(GRAPHICS_COOKIE, String(setting));
  }

  /** The level in force changed. With `auto` it is what the automatic found, and it is remembered. */
  noteLevel(level: DetailLevel): void {
    if (this.current !== "auto" || level === this.found) return;
    this.found = level;
    this.write(GRAPHICS_AUTO_COOKIE, String(level));
  }

  private read(key: string): string | null {
    try {
      return this.storage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  }

  private write(key: string, value: string): void {
    try {
      this.storage?.setItem(key, value);
    } catch {
      // No place to remember it (cookies are off): the choice holds for this window.
    }
  }
}
