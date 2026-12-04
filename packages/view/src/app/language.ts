/**
 * Language of the window: one setting with three steps, `auto`, `en` and `de`. Plain logic without DOM;
 * the browser side is `navigator.languages` and `cookieStorage` in `browser-env.ts`.
 *
 * - `auto` follows the browser: the first of its languages the window speaks (`de-AT` is German), else English.
 * - The choice is kept in a cookie, like the appearance: the port of the server changes, the host does not.
 *   `auto` is the default, so it needs no cookie; an unknown value counts as `auto`.
 * - The language is a matter of this screen alone. Neither the scene nor the protocol knows it, and what the agent
 *   reads (`look`) stays English.
 * - `?lang=pseudo` in the address marks every text of the tables (`i18n.ts`), for checks; `?lang=de` and
 *   `?lang=en` choose a language for this window without remembering it.
 */

import { capital, LOCALES, locale, messages, setLocale, type Locale } from "../i18n/i18n.js";

export type LanguageSetting = "auto" | Locale;

export const LANGUAGE_SETTINGS: readonly LanguageSetting[] = ["auto", ...LOCALES];

/** Cookie that remembers the setting ("auto", "en" or "de"). */
export const LANGUAGE_COOKIE = "codecivitas_language";

/** What a stored value means; anything unknown, and nothing at all, is `auto`. */
export function parseLanguageSetting(value: string | null | undefined): LanguageSetting {
  return value === "en" || value === "de" ? value : "auto";
}

/** The language of the browser's list the window speaks first, else English. */
export function browserLocale(languages: readonly string[] | undefined): Locale {
  for (const tag of languages ?? []) {
    const primary = tag.toLowerCase().split(/[-_]/)[0];
    if (primary === "de" || primary === "en") return primary;
  }
  return "en";
}

/** The language a setting leads to, given what the browser prefers. */
export function resolveLanguage(setting: LanguageSetting, languages: readonly string[] | undefined): Locale {
  return setting === "auto" ? browserLocale(languages) : setting;
}

const m = messages("language", {
  auto: { en: "Auto", de: "Auto" },
  autoNow: { en: "Auto ({language})", de: "Auto ({language})" },
  command: { en: "Language: {choice}", de: "Sprache: {choice}" },
  autoHint: { en: "Follows the browser", de: "Folgt dem Browser" },
  fixedHint: { en: "Always {language}", de: "Immer {language}" },
  name: { en: "Language", de: "Sprache" },
  en: { en: "English", de: "Englisch" },
  de: { en: "German", de: "Deutsch" },
});

/** Each language in its own words, so it can be found whatever the window speaks now. */
export const LANGUAGE_NAMES: Readonly<Record<Locale, string>> = { en: "English", de: "Deutsch" };

/** Entry of the menu and the panel Settings: "Auto (Deutsch)", "English", "Deutsch". */
export function languageChoice(setting: LanguageSetting, browser: Locale): string {
  return setting === "auto" ? m("autoNow", { language: LANGUAGE_NAMES[browser] }) : LANGUAGE_NAMES[setting];
}

/**
 * Entry of the command palette: "Language: Auto (English)". It names the other word too ("Sprache"), so the command
 * is found in the language the user thinks in, whatever the window speaks now.
 */
export function languageCommandLabel(setting: LanguageSetting, browser: Locale): string {
  const text = m("command", { choice: languageChoice(setting, browser) });
  return locale() === "de" ? `${text} · Language` : `${text} · Sprache`;
}

/** What a choice says under its name, in the words of the window: "Always German" / "Immer Englisch". */
export function languageHint(setting: LanguageSetting): string {
  return setting === "auto" ? m("autoHint") : m("fixedHint", { language: m(setting) });
}

/** "Language" in the language of the window. */
export function languageWord(): string {
  return capital(m("name"));
}

/** Where the setting is kept; `cookieStorage` in the browser. */
export interface LanguageStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/**
 * Holds the setting, resolves it against the browser and sets the language of the tables. `override` is a
 * language for this window only (`?lang=`), which is not remembered.
 */
export class LanguageControl {
  private current: LanguageSetting;
  private readonly listeners = new Set<(locale: Locale) => void>();

  constructor(
    private readonly storage: LanguageStorage | null,
    private readonly languages: () => readonly string[] | undefined,
    override: string | null = null,
  ) {
    this.current = parseLanguageSetting(this.read());
    if (override === "pseudo") setLocale("en", { pseudo: true });
    else if (override === "de" || override === "en") setLocale(override);
    else setLocale(this.locale);
  }

  get setting(): LanguageSetting {
    return this.current;
  }

  /** The language the setting leads to. */
  get locale(): Locale {
    return resolveLanguage(this.current, this.languages());
  }

  /** What `auto` leads to right now: the browser's language. */
  get browser(): Locale {
    return browserLocale(this.languages());
  }

  /** Chooses a setting, remembers it and switches the tables. */
  set(setting: LanguageSetting): void {
    this.current = setting;
    try {
      this.storage?.setItem(LANGUAGE_COOKIE, setting);
    } catch {
      // No place to remember it (cookies are off): the choice holds for this window.
    }
    setLocale(this.locale);
    for (const listener of this.listeners) listener(locale());
  }

  /** Hears every choice, also one that keeps the language (the settings read differently). */
  subscribe(listener: (locale: Locale) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private read(): string | null {
    try {
      return this.storage?.getItem(LANGUAGE_COOKIE) ?? null;
    } catch {
      return null;
    }
  }
}
