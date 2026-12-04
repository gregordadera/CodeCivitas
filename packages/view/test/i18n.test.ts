import { describe, expect, it } from "vitest";
import { BUILDING_FORMS } from "@codecivitas/core";
import {
  fill,
  formatDecimal,
  formatList,
  localTable,
  locale,
  messages,
  placeholders,
  render,
  setLocale,
  withLocale,
} from "../src/i18n/i18n.js";
import { browserLocale, LanguageControl, parseLanguageSetting, resolveLanguage } from "../src/app/language.js";
import { FORM_WORDS_DE, formWithArticle, formWord } from "../src/i18n/core/townscape.js";
import { formatNumber } from "../src/ui/number.js";

describe("i18n: tables, placeholders, plurals", () => {
  const m = messages("test.basics", {
    hello: { en: "Hello {name}", de: "Hallo {name}" },
    types: { en: { one: "{count} type", other: "{count} types" }, de: { one: "{count} Typ", other: "{count} Typen" } },
  });

  it("says a text in the language in force, English by default", () => {
    expect(locale()).toBe("en");
    expect(m("hello", { name: "Shop.Core" })).toBe("Hello Shop.Core");
    expect(withLocale("de", () => m("hello", { name: "Shop.Core" }))).toBe("Hallo Shop.Core");
    expect(locale()).toBe("en");
  });

  it("picks the plural form by count and formats the number for the language", () => {
    expect(m("types", { count: 1 })).toBe("1 type");
    expect(m("types", { count: 12345 })).toBe("12,345 types");
    expect(withLocale("de", () => m("types", { count: 1 }))).toBe("1 Typ");
    expect(withLocale("de", () => m("types", { count: 12345 }))).toBe("12.345 Typen");
  });

  it("leaves an unknown placeholder visible and puts strings in as they are", () => {
    expect(fill("{a} and {b}", { a: "{b}" })).toBe("{b} and {b}");
    expect(placeholders({ one: "{count} x", other: "{count} {what}" })).toEqual(["count", "what"]);
  });

  it("marks every text in pseudo", () => {
    setLocale("en", { pseudo: true });
    try {
      expect(render({ en: "Close", de: "Schließen" })).toBe("⁅Close⁆");
    } finally {
      setLocale("en");
    }
  });

  it("refuses a second table under the same area", () => {
    expect(() => messages("test.basics", {})).toThrow(/two tables/);
  });

  it("builds a table of words again after a change of language", () => {
    const words = localTable(() => ({ a: m("hello", { name: "x" }) }));
    expect(words.a).toBe("Hello x");
    expect(withLocale("de", () => words.a)).toBe("Hallo x");
    expect(Object.entries(words)).toEqual([["a", "Hello x"]]);
  });

  it("formats numbers, decimals and lists for the language", () => {
    expect(formatNumber(1234567)).toBe("1,234,567");
    expect(withLocale("de", () => formatNumber(1234567))).toBe("1.234.567");
    expect(formatDecimal(0.4, 1)).toBe("0.4");
    expect(withLocale("de", () => formatDecimal(0.4, 1))).toBe("0,4");
    expect(formatList(["a", "b", "c"])).toBe("a, b and c");
    expect(withLocale("de", () => formatList(["a", "b", "c"]))).toBe("a, b und c");
  });
});

describe("language setting", () => {
  const store = () => {
    const map = new Map<string, string>();
    return { map, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) };
  };

  it("follows the first language of the browser the window speaks", () => {
    expect(browserLocale(["de-AT", "en"])).toBe("de");
    expect(browserLocale(["fr-FR", "en-GB", "de"])).toBe("en");
    expect(browserLocale(["fr-FR"])).toBe("en");
    expect(browserLocale(undefined)).toBe("en");
    expect(resolveLanguage("auto", ["de"])).toBe("de");
    expect(resolveLanguage("en", ["de"])).toBe("en");
    expect(parseLanguageSetting("xx")).toBe("auto");
  });

  it("remembers a choice and switches the tables", () => {
    const s = store();
    const heard: string[] = [];
    try {
      const control = new LanguageControl(s, () => ["de-DE"]);
      expect(locale()).toBe("de");
      control.subscribe((l) => heard.push(l));
      control.set("en");
      expect(locale()).toBe("en");
      expect(s.map.get("codecivitas_language")).toBe("en");
      expect(new LanguageControl(s, () => ["de-DE"]).locale).toBe("en");
      expect(heard).toEqual(["en"]);
    } finally {
      setLocale("en");
    }
  });
});

describe("building forms in German", () => {
  it("has a German word for every form of core", () => {
    for (const f of BUILDING_FORMS) expect(FORM_WORDS_DE[f.key], f.key).toBeDefined();
    expect(Object.keys(FORM_WORDS_DE).sort()).toEqual(BUILDING_FORMS.map((f) => f.key).sort());
  });

  it("says the word with an article", () => {
    expect(formWord(3)).toBe("warehouse");
    expect(formWithArticle(0)).toBe("an office");
    withLocale("de", () => {
      expect(formWord(3)).toBe("Lager");
      expect(formWord(99)).toBe("Gebäude");
      expect(formWithArticle(4)).toBe("eine Fabrik");
      expect(formWithArticle(2, true)).toBe("einen Bahnhof");
    });
  });
});
