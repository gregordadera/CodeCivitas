/**
 * Syntax highlighting for the code panel with Shiki (core build, JavaScript regex engine, no worker, no
 * WASM). Shiki, the grammars and the themes are loaded on first use, so the window does not carry them until
 * code is shown.
 *
 * Highlighting takes about 0.2 ms per line of C#. A long type is tokenized in chunks that carry the grammar state
 * on, with a pause between the chunks, so the window stays responsive; the panel shows plain text until then.
 */

import type { HighlighterCore } from "@shikijs/core";
import type { Token } from "./code.js";
import type { LineTokenizer, Piece } from "./source-colors.js";

const LANGUAGES: Record<string, () => Promise<unknown>> = {
  csharp: () => import("@shikijs/langs/csharp"),
  xml: () => import("@shikijs/langs/xml"),
  json: () => import("@shikijs/langs/json"),
  vb: () => import("@shikijs/langs/vb"),
  fsharp: () => import("@shikijs/langs/fsharp"),
  typescript: () => import("@shikijs/langs/typescript"),
  tsx: () => import("@shikijs/langs/tsx"),
  javascript: () => import("@shikijs/langs/javascript"),
  jsx: () => import("@shikijs/langs/jsx"),
  // Vue brings the grammars it embeds (HTML, CSS, TypeScript …) with it.
  vue: () => import("@shikijs/langs/vue"),
  // The template of an Angular component; brings the CSS and JavaScript it embeds.
  html: () => import("@shikijs/langs/html"),
};
const THEMES = { light: "github-light", dark: "github-dark" } as const;
const CHUNK_ROWS = 120;
/** Lines longer than this stay plain: minified or generated text would block the tokenizer. */
const MAX_LINE_LENGTH = 2000;

let highlighter: Promise<HighlighterCore> | null = null;
const loaded = new Set<string>();

function core(): Promise<HighlighterCore> {
  highlighter ??= (async () => {
    const [{ createHighlighterCore }, { createJavaScriptRegexEngine }] = await Promise.all([import("@shikijs/core"), import("@shikijs/engine-javascript")]);
    return createHighlighterCore({
      themes: [import("@shikijs/themes/github-light"), import("@shikijs/themes/github-dark")],
      langs: [],
      engine: createJavaScriptRegexEngine(),
    });
  })();
  return highlighter;
}

export function canHighlight(language: string): boolean {
  return language in LANGUAGES;
}

async function grammarOf(language: string): Promise<HighlighterCore | null> {
  const load = LANGUAGES[language];
  if (!load) return null;
  const hl = await core();
  if (!loaded.has(language)) {
    await hl.loadLanguage((await load()) as never);
    loaded.add(language);
  }
  return hl;
}

/** Foreground bits of a token's metadata in vscode-textmate (`EncodedTokenMetadata.getForeground`). */
const FOREGROUND_MASK = 0x00ff8000;
const FOREGROUND_OFFSET = 15;

/** Grammar state at the end of a line; `null` is the start of the file. Opaque outside this module. */
interface LineState {
  equals(other: LineState): boolean;
}

/**
 * One line at a time from a given grammar state, in the colours of one theme (the same themes as the code panel),
 * for the source editor (`source-colors.ts`): it colours again only the lines an edit touched. One theme halves
 * the work against the panel's two; the editor asks again when the theme changes.
 */
export async function lineTokenizer(language: string, mode: keyof typeof THEMES): Promise<LineTokenizer | null> {
  const hl = await grammarOf(language);
  if (!hl) return null;
  const themeName = THEMES[mode];
  return {
    initial: null,
    line(text, state) {
      // The highlighter has one current theme; the code panel may have switched it since the last line.
      const { colorMap } = hl.setTheme(themeName);
      if (text.length >= MAX_LINE_LENGTH) return { pieces: [{ text }], end: state };
      const result = hl.getLanguage(language).tokenizeLine2(text, state as never, 500);
      const pieces: Piece[] = [];
      const count = result.tokens.length / 2;
      for (let k = 0; k < count; k++) {
        const from = result.tokens[2 * k]!;
        const to = k + 1 < count ? result.tokens[2 * k + 2]! : text.length;
        if (from >= to) continue;
        const color = colorMap[(result.tokens[2 * k + 1]! & FOREGROUND_MASK) >>> FOREGROUND_OFFSET];
        const last = pieces[pieces.length - 1];
        if (last && last.color === color) last.text += text.slice(from, to);
        else pieces.push(color ? { text: text.slice(from, to), color } : { text: text.slice(from, to) });
      }
      return { pieces, end: result.ruleStack };
    },
    same: (a, b) => a === b || (a !== null && b !== null && (a as LineState).equals(b as LineState)),
  };
}

export interface HighlightJob {
  cancel(): void;
  /** True when every chunk was delivered, false when cancelled or failed. */
  done: Promise<boolean>;
}

/**
 * Tokenizes `text` and hands the rows over in chunks: `onRows(firstRow, rows)`. Nothing is delivered for a
 * language without a grammar.
 */
export function highlight(text: string, language: string, onRows: (firstRow: number, rows: Token[][]) => void): HighlightJob {
  let cancelled = false;
  const done = (async () => {
    const hl = await grammarOf(language);
    if (!hl) return false;
    const lines = text.split("\n");
    let state: unknown;
    for (let first = 0; first < lines.length; first += CHUNK_ROWS) {
      if (cancelled) return false;
      const chunk = lines.slice(first, first + CHUNK_ROWS).join("\n");
      const result = hl.codeToTokens(chunk, {
        lang: language,
        themes: THEMES,
        defaultColor: false,
        tokenizeMaxLineLength: MAX_LINE_LENGTH,
        ...(state ? { grammarState: state as never } : {}),
      });
      state = result.grammarState;
      onRows(
        first,
        result.tokens.map((row) =>
          row.map((t) => {
            const style = t.htmlStyle ?? {};
            const token: Token = { text: t.content };
            if (style["--shiki-light"]) token.light = style["--shiki-light"];
            if (style["--shiki-dark"]) token.dark = style["--shiki-dark"];
            return token;
          }),
        ),
      );
      await pause();
    }
    return true;
  })().catch((error) => {
    console.warn("[codecivitas] highlighting failed:", error);
    return false;
  });
  return {
    cancel: () => {
      cancelled = true;
    },
    done,
  };
}

function pause(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
