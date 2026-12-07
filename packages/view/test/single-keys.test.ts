import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { KEYS } from "../src/app/window-text.js";
import {
  allMessages,
  keyHintsShown,
  localeVersion,
  render,
  setLocale,
  withoutSingleKeyHints,
} from "../src/i18n/i18n.js";
import { PAGE_TEXT } from "../src/app/page-text.js";
import "../src/app/window-text.js";
import "../src/ui/cockpit.js";
import "../src/ui/flight-sound.js";
import "../src/ui/guide-card.js";
import "../src/ui/tour-bar.js";
import "../src/app/hotspots.js";
import {
  isSingleKeyShortcut,
  setSingleKeys,
  singleKeyBlocked,
  singleKeysFromStore,
  singleKeysOn,
} from "../src/app/single-keys.js";
import { readWindowSource } from "./window-source.js";

const press = (key: string, mods: { ctrl?: boolean; alt?: boolean; meta?: boolean } = {}) => ({ key, ctrlKey: mods.ctrl ?? false, altKey: mods.alt ?? false, metaKey: mods.meta ?? false });

afterEach(() => setSingleKeys(true));

describe("single-key shortcuts", () => {
  it("are letters, digits and signs without Ctrl, Alt or Cmd, with Shift too", () => {
    for (const key of ["c", "C", "1", "0", "/", "!", "w", "ü"]) expect(isSingleKeyShortcut(press(key))).toBe(true);
  });

  it("are not keys with Ctrl, Alt or Cmd, nor named keys, nor Space", () => {
    expect(isSingleKeyShortcut(press("k", { ctrl: true }))).toBe(false);
    expect(isSingleKeyShortcut(press("ü", { ctrl: true }))).toBe(false); // Strg+ü, the search of the panel Structure
    expect(isSingleKeyShortcut(press("ArrowLeft", { alt: true }))).toBe(false);
    expect(isSingleKeyShortcut(press("z", { meta: true }))).toBe(false);
    for (const key of ["Escape", "Home", "Backspace", "ArrowUp", "PageDown", "Enter", "F6", "Tab", " "]) expect(isSingleKeyShortcut(press(key))).toBe(false);
  });

  it("are on unless switched off, and only then blocked", () => {
    expect(singleKeysFromStore(null)).toBe(true);
    expect(singleKeysFromStore("1")).toBe(true);
    expect(singleKeysFromStore("0")).toBe(false);
    expect(singleKeysOn()).toBe(true);
    expect(singleKeyBlocked(press("c"))).toBe(false);
    setSingleKeys(false);
    expect(singleKeyBlocked(press("c"))).toBe(true);
    expect(singleKeysOn()).toBe(false);
    expect(singleKeyBlocked(press("/"))).toBe(true);
    expect(singleKeyBlocked(press("Escape"))).toBe(false);
    expect(singleKeyBlocked(press("k", { ctrl: true }))).toBe(false);
  });

  it("are asked by every handler of the window that acts on a letter, and the setting stands in the list of keys", () => {
    const windowTs = readWindowSource();
    // The keys of the window: asked before the first letter or digit is looked at.
    const main = windowTs.indexOf("else if (singleKeyBlocked(e)) return;");
    expect(main).toBeGreaterThan(0);
    expect(main).toBeLessThan(windowTs.indexOf("else if (shiftLensOf(e)) setLens(shiftLensOf(e)!);"));
    expect(main).toBeLessThan(windowTs.indexOf('else if (key === "c" || key === "C") toggleCode();'));
    // Driving with W A S D Q E, and the key V of the sound.
    expect(windowTs).toContain("skippedBy === e || singleKeyBlocked(e)) return;");
    expect(windowTs).toContain("!(e instanceof KeyboardEvent && singleKeyBlocked(e)) && tourSound.soundKey(e)");
    // Stored as the other settings, and read at the start.
    expect(windowTs).toContain("showSingleKeys(singleKeysFromStore(prefs.getItem(SINGLE_KEYS_COOKIE)));");
    // Before the first text of the page, so the page starts without the hints when the shortcuts are off.
    expect(windowTs.indexOf("showSingleKeys(singleKeysFromStore(")).toBeLessThan(windowTs.indexOf("applyPageTexts(doc);"));
    expect(windowTs).toContain('prefs.setItem(SINGLE_KEYS_COOKIE, on ? "1" : "0");');
    expect(windowTs.indexOf('const singleKeysGroup = radios(w("singleKeys")')).toBeGreaterThan(0);
    expect(windowTs.indexOf('const singleKeysGroup = radios(w("singleKeys")')).toBeLessThan(windowTs.indexOf('const table = h(doc, "table", { cls: "keys" });'));
    // The key G of the guide.
    const guide = readFileSync(new URL("../src/ui/guide-card.ts", import.meta.url), "utf8");
    expect(guide.match(/singleKeyBlocked\(e\)/g)?.length).toBe(2);
  });
});

describe("the list of keys in the settings", () => {
  it("names every key the window acts on, in both languages", () => {
    const expected = {
      en: ["Ctrl K, /", "Ctrl F", "Ctrl ;", "R", "Z", "Ctrl Z; Ctrl Y, Ctrl Shift Z", "F", "Enter", "Home", "Backspace", "Alt ←, Alt →", "Esc", "I", "V", "G", "←, →, ↑, ↓"],
      de: ["Strg K, /", "Strg F", "Strg ü", "R", "Z", "Strg Z; Strg Y, Strg Umschalt Z", "F", "Eingabe", "Pos1", "Rücktaste", "Alt ←, Alt →", "Esc", "I", "V", "G", "←, →, ↑, ↓"],
    };
    for (const locale of ["en", "de"] as const) {
      setLocale(locale);
      const keys = KEYS().map(([k]) => k);
      for (const key of expected[locale]) expect(keys).toContain(key);
      // Enter has a row of its own: it frames only with the focus on the city.
      expect(keys).not.toContain("F, Enter");
    }
    setLocale("en");
  });
});

describe("hints at single keys while the shortcuts are off", () => {
  it("leave the texts, with their placeholders, and only the single keys", () => {
    expect(withoutSingleKeyHints("Build mode: change what buildings are and where they stand (Z)")).toBe("Build mode: change what buildings are and where they stand");
    expect(withoutSingleKeyHints("The list (L) shows what changes often.")).toBe("The list shows what changes often.");
    expect(withoutSingleKeyHints("Who uses it, what does it use? (2)")).toBe("Who uses it, what does it use?");
    expect(withoutSingleKeyHints("Search types (Ctrl+K or /)")).toBe("Search types (Ctrl+K)");
    expect(withoutSingleKeyHints("Typen suchen (Strg+K oder /)")).toBe("Typen suchen (Strg+K)");
    // Combinations, named keys and placeholders stay.
    for (const text of ["Back (Alt+←)", "Back (←)", "Next station (→)", "Previous match (Shift+Enter)", "{name} ({count})", "Notes ({n})"]) expect(withoutSingleKeyHints(text)).toBe(text);
  });

  it("follow the setting, redraw as a change of language and never touch what is put in", () => {
    const before = localeVersion();
    setSingleKeys(false);
    expect(keyHintsShown()).toBe(false);
    expect(localeVersion()).toBe(before + 1);
    expect(PAGE_TEXT("buildTitle")).toBe("Build mode: change what buildings are and where they stand");
    expect(PAGE_TEXT("searchTitle")).toBe("Search types, namespaces, projects and commands (Ctrl+K)");
    expect(PAGE_TEXT("backTitle")).toBe("Back (Alt+←)");
    // A name of the model that looks like a hint stays: hints come off the fixed text only.
    expect(render({ en: "{name}", de: "{name}" }, { name: "Shop (Z)" })).toBe("Shop (Z)");
    setSingleKeys(true);
    expect(PAGE_TEXT("buildTitle")).toContain("(Z)");
  });

  it("are, in every table, only keys: a letter, a digit or the slash (the arrows stay)", () => {
    const found = new Set<string>();
    for (const table of allMessages().values()) {
      for (const entry of Object.values(table)) {
        for (const text of [entry.en, entry.de].flatMap((x) => (typeof x === "string" ? [x] : [x.one, x.other]))) {
          for (const match of text.matchAll(/ \(([^\s(){}])\)/g)) found.add(match[1]!);
        }
      }
    }
    expect(found.size).toBeGreaterThan(5);
    for (const key of found) expect(key).toMatch(/^[A-Z0-9/←→↑↓]$/);
  });
});
