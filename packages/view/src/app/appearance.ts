/**
 * Light and dark mode: one setting with three steps, `auto`, `light` and `dark`. Plain logic without
 * DOM; the browser side is `browserSystemAppearance` and `cookieStorage` in `browser-env.ts`.
 *
 * - `auto` follows the system (`prefers-color-scheme`), also when it changes while the window is open.
 * - Interface and city always change together; there is no mixed mode.
 * - The choice is kept in a cookie, like the mini map: the port of the server changes, the host does not.
 *   `auto` is the default, so it needs no cookie; an unknown value counts as `auto`.
 * - Neither the scene nor the protocol knows the appearance. It is a matter of this screen alone.
 *
 * The page decides its first colours before this module is loaded: a few lines in the head of `window/index.html`
 * read the same cookie and the same media query, so nothing flashes. `test/appearance.test.ts` runs those lines
 * against `resolveAppearance` and keeps the two in step.
 */

import type { Appearance } from "../render/daylight.js";
import { localTable, messages } from "../i18n/i18n.js";

export type { Appearance } from "../render/daylight.js";

export type AppearanceSetting = "auto" | "light" | "dark";

export const APPEARANCE_SETTINGS: readonly AppearanceSetting[] = ["auto", "light", "dark"];

/** Cookie that remembers the setting ("auto", "light" or "dark"). */
export const APPEARANCE_COOKIE = "codecivitas_appearance";

/** Class on the root element of the page while the dark colours apply. */
export const DARK_CLASS = "dark";

/** What a stored value means; anything unknown, and nothing at all, is `auto`. */
export function parseAppearanceSetting(value: string | null | undefined): AppearanceSetting {
  return value === "light" || value === "dark" ? value : "auto";
}

/** The appearance a setting leads to, given what the system prefers. */
export function resolveAppearance(setting: AppearanceSetting, systemDark: boolean): Appearance {
  if (setting === "auto") return systemDark ? "dark" : "light";
  return setting;
}

const m = messages("appearance", {
  auto: { en: "Auto", de: "Auto" },
  light: { en: "Light", de: "Hell" },
  dark: { en: "Dark", de: "Dunkel" },
  lightNow: { en: "light now", de: "jetzt hell" },
  darkNow: { en: "dark now", de: "jetzt dunkel" },
  command: { en: "Appearance: {choice}", de: "Darstellung: {choice}" },
  autoChoice: { en: "Auto ({now})", de: "Auto ({now})" },
  autoTitle: { en: "Appearance: Auto, follows the system ({now}). Click to choose.", de: "Darstellung: Auto, folgt dem System ({now}). Klicke zum Wählen." },
  fixedTitle: { en: "Appearance: {setting}. Click to choose.", de: "Darstellung: {setting}. Klicke zum Wählen." },
});

const SETTING_WORDS: Record<AppearanceSetting, string> = localTable(() => ({ auto: m("auto"), light: m("light"), dark: m("dark") }));
/** "dark now": what applies right now. */
const nowWords = (a: Appearance) => (a === "dark" ? m("darkNow") : m("lightNow"));

/**
 * Entry of the command palette: "Appearance: Auto (dark now)". `system` is what the system prefers, so the entry
 * for `auto` says what choosing it leads to, also while another setting applies.
 */
export function appearanceCommandLabel(setting: AppearanceSetting, system: Appearance): string {
  return m("command", { choice: appearanceChoice(setting, system) });
}

/** Entry of the menu of the switch: "Auto (dark now)", "Light", "Dark". */
export function appearanceChoice(setting: AppearanceSetting, system: Appearance): string {
  return setting === "auto" ? m("autoChoice", { now: nowWords(system) }) : SETTING_WORDS[setting];
}

export interface AppearanceSwitch {
  /** The sign for what applies now: a sun or a moon. */
  icon: string;
  /** Short text next to it: "Auto" while the system decides, else nothing. */
  text: string;
  title: string;
}

/**
 * What the small switch shows. With `auto` it says so and still shows what applies right now, so one glance
 * tells both.
 */
export function appearanceSwitch(setting: AppearanceSetting, appearance: Appearance): AppearanceSwitch {
  const icon = appearance === "dark" ? "☾" : "☀";
  if (setting === "auto") return { icon, text: m("auto"), title: m("autoTitle", { now: nowWords(appearance) }) };
  return { icon, text: "", title: m("fixedTitle", { setting: SETTING_WORDS[setting] }) };
}

/** Where the setting is kept; `cookieStorage` in the browser. */
export interface AppearanceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** What the system prefers, and a way to hear when that changes. */
export interface SystemAppearance {
  dark(): boolean;
  /** Calls back when the preference of the system changes; returns a function that ends it. */
  onChange(listener: () => void): () => void;
}

/**
 * Holds the setting, resolves it against the system and tells the window when the appearance changes. A change of
 * the system matters only with `auto`, and then it is exactly one change of the appearance.
 */
export class AppearanceControl {
  private current: AppearanceSetting;
  private shown: Appearance;
  private readonly listeners = new Set<(appearance: Appearance) => void>();
  private readonly unwatch: () => void;

  constructor(
    private readonly storage: AppearanceStorage | null,
    private readonly systemAppearance: SystemAppearance,
  ) {
    this.current = parseAppearanceSetting(read(storage));
    this.shown = resolveAppearance(this.current, systemAppearance.dark());
    this.unwatch = systemAppearance.onChange(() => this.update());
  }

  get setting(): AppearanceSetting {
    return this.current;
  }

  /** What applies now. */
  get appearance(): Appearance {
    return this.shown;
  }

  /** What `auto` leads to right now, whatever the setting is: what the system prefers. */
  get system(): Appearance {
    return resolveAppearance("auto", this.systemAppearance.dark());
  }

  /** Chooses a setting and remembers it. */
  set(setting: AppearanceSetting): void {
    this.current = setting;
    try {
      this.storage?.setItem(APPEARANCE_COOKIE, setting);
    } catch {
      // No place to remember it (cookies are off): the choice holds for this window.
    }
    this.update(true);
  }

  /** Hears every change of the appearance, and every change of the setting (the switch reads differently). */
  subscribe(listener: (appearance: Appearance) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  dispose(): void {
    this.unwatch();
    this.listeners.clear();
  }

  private update(settingChanged = false): void {
    const next = resolveAppearance(this.current, this.systemAppearance.dark());
    if (next === this.shown && !settingChanged) return;
    this.shown = next;
    for (const listener of this.listeners) listener(next);
  }
}

function read(storage: AppearanceStorage | null): string | null {
  try {
    return storage?.getItem(APPEARANCE_COOKIE) ?? null;
  } catch {
    return null;
  }
}
