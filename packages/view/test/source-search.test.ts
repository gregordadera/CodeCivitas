import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import {
  COMPACT_WIDTH,
  SEARCH_PHRASES,
  SEARCH_SHORT,
  SEARCH_THEME,
  searchCompactTheme,
  searchPhrases,
} from "../src/ui/source-search.js";

/** Every phrase the CodeMirror packages of the editor ask for, read from their code (so an update cannot add one unseen). */
function codeMirrorPhrases(): Set<string> {
  const require = createRequire(import.meta.url);
  const found = new Set<string>();
  for (const pkg of ["@codemirror/search", "@codemirror/view", "@codemirror/commands"]) {
    const code = readFileSync(require.resolve(pkg), "utf8");
    for (const m of code.matchAll(/phrase\((?:[\w.]+,\s*)?"([^"]+)"/g)) found.add(m[1]!);
  }
  return found;
}

/** The texts on buttons and option labels of the two panels. */
const BUTTONS = ["next", "previous", "all", "match case", "regexp", "by word", "replace", "replace all", "go"];

describe("search bar texts", () => {
  it("translate every phrase CodeMirror asks for, in English and German", () => {
    const asked = codeMirrorPhrases();
    expect(asked.size).toBeGreaterThan(15);
    for (const lang of ["en", "de"] as const) {
      for (const phrase of asked) expect(SEARCH_PHRASES[lang][phrase], `${lang}: ${phrase}`).toBeTruthy();
    }
  });

  it("start button texts with a capital letter, as the buttons of the window", () => {
    for (const lang of ["en", "de"] as const) {
      for (const key of BUTTONS) expect(SEARCH_PHRASES[lang][key]![0], `${lang}: ${key}`).toMatch(/\p{Lu}/u);
    }
  });

  it("name the replace field apart from the replace button", () => {
    for (const lang of ["en", "de"] as const) expect(SEARCH_PHRASES[lang].Replace).not.toBe(SEARCH_PHRASES[lang].replace);
  });

  it("keep the placeholders of the announcements", () => {
    for (const lang of ["en", "de"] as const) {
      expect(SEARCH_PHRASES[lang]["replaced $ matches"]).toContain("$");
      expect(SEARCH_PHRASES[lang]["replaced match on line $"]).toContain("$");
    }
  });

  it("follow the language of the window, English for any other", () => {
    expect(searchPhrases("de").next).toBe("Weiter");
    expect(searchPhrases("en").next).toBe("Next");
    expect(searchPhrases("fr").next).toBe("Next");
  });
});

describe("search bar look", () => {
  const rules = Object.entries(SEARCH_THEME) as [string, Record<string, string>][];
  const rule = (selector: string) => SEARCH_THEME[selector] as Record<string, string> | undefined;

  it("takes every colour from the window's variables, so day, night and the lenses follow the window", () => {
    for (const [selector, style] of rules) {
      for (const [prop, value] of Object.entries(style)) {
        if (!/color|background|border|outline/i.test(prop)) continue;
        expect(value, `${selector} ${prop}`).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|\b(white|black|silver|gr[ae]y)\b/i);
      }
    }
  });

  it("replaces CodeMirror's own look of buttons, fields and panels", () => {
    expect(rule(".cm-button")).toMatchObject({ backgroundColor: "var(--button)", backgroundImage: "none", border: "1px solid var(--line)", borderRadius: "4px", font: "inherit" });
    expect(rule(".cm-button:active")).toMatchObject({ backgroundImage: "none" });
    expect(rule(".cm-textfield")).toMatchObject({ backgroundColor: "var(--button)", border: "1px solid var(--line)", font: "inherit" });
    expect(rule(".cm-panels")).toMatchObject({ backgroundColor: "var(--panel-solid)", color: "var(--fg)" });
    expect(rule(".cm-panels.cm-panels-top")).toBeDefined();
    expect(rule(".cm-panels.cm-panels-bottom")).toBeDefined();
    expect(rule(".cm-panel.cm-search label")).toMatchObject({ fontSize: "inherit", border: "1px solid var(--line)" });
  });

  it("shows an option that is on as the window shows a switch that is on", () => {
    expect(rule(".cm-panel.cm-search label:has(input:checked)")).toEqual({ borderColor: "var(--accent)", backgroundColor: "var(--accent-soft)" });
  });

  it("keeps a visible focus ring on every control, the options on their label", () => {
    for (const selector of [".cm-button:focus-visible", ".cm-textfield:focus-visible", ".cm-panel.cm-search label:has(input:focus-visible)"]) {
      expect(rule(selector)?.outline, selector).toBe("2px solid var(--accent)");
    }
    const close = rules.find(([s]) => s.includes("[name=close]:focus-visible") && s.includes(".cm-dialog-close:focus-visible"));
    expect(close?.[1].outline).toBe("2px solid var(--accent)");
  });

  it("keeps the option checkboxes reachable by Tab (hidden from sight, not from the keyboard)", () => {
    const box = rule(".cm-panel.cm-search input[type=checkbox]")!;
    expect(box.opacity).toBe("0");
    expect(box.display).toBeUndefined();
    expect(box.visibility).toBeUndefined();
  });

  it("does not reorder the controls, so Tab follows what the eye sees", () => {
    const compact = (["en", "de"] as const).flatMap((lang) => Object.entries(narrowRules(lang)));
    for (const [selector, style] of [...rules, ...compact]) {
      expect(style.order, selector).toBeUndefined();
      expect(style.flexDirection, selector).toBeUndefined();
      expect(style.gridRow ?? style.gridColumn ?? style.gridArea, selector).toBeUndefined();
    }
  });
});

/** The rules of the compact bar, inside its container query. */
function narrowRules(lang: string): Record<string, Record<string, string>> {
  const theme = searchCompactTheme(lang) as Record<string, Record<string, unknown>>;
  return theme[`@container (max-width: ${COMPACT_WIDTH}px)`] as Record<string, Record<string, string>>;
}

describe("compact search bar (narrow editor)", () => {
  it("applies only in a narrow editor, measured on the editor's own panels", () => {
    const theme = searchCompactTheme("de") as Record<string, Record<string, unknown>>;
    expect(theme[".cm-panels"]).toEqual({ containerType: "inline-size" });
    expect(Object.keys(theme).filter((k) => k.startsWith("@"))).toEqual([`@container (max-width: ${COMPACT_WIDTH}px)`]);
    expect(COMPACT_WIDTH).toBeGreaterThanOrEqual(480);
    expect(COMPACT_WIDTH).toBeLessThan(700);
  });

  it("wraps the controls in rows and lets each field leave room for its buttons", () => {
    for (const lang of ["en", "de"]) {
      const rules = narrowRules(lang);
      expect(rules[".cm-panel.cm-search"]).toMatchObject({ display: "flex", flexWrap: "wrap" });
      expect(rules[".cm-panel.cm-search .cm-textfield"]?.flex).toMatch(/^1 1 calc\(100% - \d+(\.\d+)?rem\)$/);
      expect(rules[".cm-panel.cm-search .cm-textfield"]?.minWidth).toBeDefined();
    }
  });

  it("shows short words that are shorter, capitalised and keyed like CodeMirror's phrases", () => {
    for (const lang of ["en", "de"] as const) {
      expect(SEARCH_SHORT[lang].all, lang).toBeTruthy();
      for (const [key, word] of Object.entries(SEARCH_SHORT[lang])) {
        const full = SEARCH_PHRASES[lang][key];
        expect(full, `${lang}: ${key}`).toBeTruthy();
        expect(word.length, `${lang}: ${key}`).toBeLessThan(full!.length);
        expect(word[0], `${lang}: ${key}`).toMatch(/\p{Lu}/u);
      }
    }
    expect(SEARCH_SHORT.de.regexp).toBe("Regex");
  });

  it("keeps the full word as the name for screen readers and the keyboard", () => {
    for (const lang of ["en", "de"] as const) {
      const rules = narrowRules(lang);
      const shortRules = Object.entries(rules).filter(([s]) => s.endsWith("::after"));
      expect(shortRules.length).toBe(Object.keys(SEARCH_SHORT[lang]).length);
      for (const [selector, style] of shortRules) {
        // Generated content with an empty alternative: the short word has no name of its own.
        expect(style.content, selector).toMatch(/^".+" \/ ""$/);
        expect(style.fontSize, selector).toBe("1rem");
        // The element itself keeps its full word in the page, drawn at size 0: not removed, not hidden.
        const own = rules[selector.replace(/::after$/, "")]!;
        expect(own).toEqual({ fontSize: "0" });
      }
      for (const [selector, style] of Object.entries(rules)) {
        expect(style.display, selector).not.toBe("none");
        expect(style.visibility, selector).toBeUndefined();
      }
    }
    // The short word of every language is in its rules.
    expect(narrowRules("de")[".cm-panel.cm-search label:has(input[name=re])::after"]?.content).toBe('"Regex" / ""');
    expect(narrowRules("en")[".cm-panel.cm-search .cm-button[name=select]::after"]?.content).toBe('"All" / ""');
    expect(narrowRules("fr")[".cm-panel.cm-search .cm-button[name=select]::after"]?.content).toBe('"All" / ""');
  });
});
