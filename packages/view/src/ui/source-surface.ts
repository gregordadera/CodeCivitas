/**
 * The text field of the source editor with colours, on CodeMirror 6. The window loads this module only
 * when the user edits a file, so the editor does not weigh on the start of the window.
 *
 * Why CodeMirror and not a transparent textarea over coloured rows (measured with a 128 KiB C# file): a textarea lays out and paints the whole file on every key, and a coloured layer of all rows
 * beside it doubled that; CodeMirror draws only the lines in view, so a key costs one frame at any file size,
 * pasting 200 lines takes milliseconds instead of seconds, and there is no second layer that could drift from the
 * caret. CodeMirror brings its own undo history, search and input method handling.
 *
 * The colours are those of the code panel: Shiki with the same grammar and themes (`highlight.ts`), one line at a
 * time with the grammar state carried on (`source-colors.ts`). They are applied as marks to the visible lines only.
 * An edit colours its own lines within the same frame; when it changes the state of the rest of the file (an
 * opened comment or string), the rest follows in slices of a few milliseconds, never holding up the input.
 */

import { Compartment, EditorState, RangeSetBuilder, StateEffect, type Extension, type Text } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import { history, historyKeymap, insertNewlineKeepIndent, redo, standardKeymap } from "@codemirror/commands";
import { search, searchKeymap } from "@codemirror/search";
import { locale } from "../i18n/i18n.js";
import { lineTokenizer } from "./highlight.js";
import { changedLines, ColorModel, languageOfPath } from "./source-colors.js";
import { SEARCH_THEME, searchCompactTheme, searchPhrases } from "./source-search.js";

/** Milliseconds of colouring within an edit, and per slice afterwards. */
const EDIT_BUDGET = 3;
const SLICE_BUDGET = 8;
/** The line opened from the code panel stands this many lines below the top, as in the textarea before. */
const LINES_ABOVE = 8;
const LINE_HEIGHT = 19;

type Mode = "light" | "dark";

const refresh = StateEffect.define<null>();
const marks = new Map<string, Decoration>();
function mark(color: string): Decoration {
  let m = marks.get(color);
  if (!m) marks.set(color, (m = Decoration.mark({ attributes: { style: `color: ${color}` } })));
  return m;
}

export class SourceSurface {
  private view: EditorView | null = null;
  private model = new ColorModel("");
  private initial: Text | null = null;
  private language = "text";
  private mode: Mode = "light";
  private timer: ReturnType<typeof setTimeout> | undefined;
  private loading = false;
  /** Rises with every new draft, so a tokenizer that arrives late for an old one is dropped. */
  private generation = 0;
  private readonly readOnly = new Compartment();
  private readonly dark = new Compartment();
  private readonly themeWatch: MutationObserver | null;

  constructor(
    private readonly doc: Document,
    private readonly parent: HTMLElement,
    private readonly options: { labelledBy: string; changed: () => void },
  ) {
    const view = doc.defaultView;
    this.themeWatch = view?.MutationObserver ? new view.MutationObserver(() => this.themeChanged()) : null;
  }

  get value(): string {
    return this.view?.state.doc.toString() ?? "";
  }

  /** True when the text differs from the draft it was opened with (undoing every edit makes it false again). */
  get changed(): boolean {
    return !!this.view && !!this.initial && !this.initial.eq(this.view.state.doc);
  }

  /** True while some lines still wait for their colours (for tests and measurements). */
  get colouring(): boolean {
    return this.loading || this.model.pending;
  }

  /** A new draft with a new undo history; the caret at the start of `line` (1-based), a few lines below the top. */
  show(text: string, path: string, line: number): void {
    this.clear();
    this.generation++;
    this.language = languageOfPath(path);
    this.mode = this.currentMode();
    this.model = new ColorModel(text);
    let state = EditorState.create({ doc: text, extensions: this.extensions() });
    const at = state.doc.line(Math.min(Math.max(1, line), state.doc.lines)).from;
    state = state.update({ selection: { anchor: at } }).state;
    this.initial = state.doc;
    // `scrollTo` is applied once the editor has measured its lines, so the line lands where it should.
    const scrollTo = EditorView.scrollIntoView(at, { y: "start", yMargin: LINES_ABOVE * LINE_HEIGHT });
    this.view = new EditorView({ state, parent: this.parent, scrollTo });
    this.view.dom.addEventListener("keydown", closePanelOnEscape);
    this.loadColors();
    this.themeWatch?.observe(this.doc.documentElement, { attributes: true, attributeFilter: ["class"] });
    this.themeWatch?.observe(this.doc.body, { attributes: true, attributeFilter: ["class"] });
  }

  focus(): void {
    this.view?.focus();
  }

  /** Called on every change of the buttons, also from inside an editor update: only a real change dispatches. */
  setReadOnly(readOnly: boolean): void {
    if (!this.view || readOnly === this.view.state.readOnly) return;
    this.view.dispatch({ effects: this.readOnly.reconfigure(EditorState.readOnly.of(readOnly)) });
  }

  clear(): void {
    this.themeWatch?.disconnect();
    this.generation++;
    this.loading = false;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.view?.destroy();
    this.view = null;
    this.initial = null;
    this.model = new ColorModel("");
  }

  private extensions(): Extension[] {
    const surface = this;
    const colours = ViewPlugin.fromClass(
      class {
        decorations: DecorationSet;
        constructor(view: EditorView) {
          this.decorations = surface.decorate(view);
        }
        update(update: ViewUpdate) {
          if (update.docChanged) {
            const ranges: [number, number, number, number][] = [];
            update.changes.iterChangedRanges((fromA, toA, fromB, toB) => ranges.push([fromA, toA, fromB, toB]));
            surface.model.replaceLines(changedLines(update.startState.doc, update.state.doc, ranges));
            // The edited lines get their colours in this frame; the rest of the file follows in slices.
            const end = performance.now() + EDIT_BUDGET;
            surface.model.work(() => performance.now() > end);
            surface.schedule();
          }
          if (update.docChanged || update.viewportChanged || update.transactions.some((t) => t.effects.some((e) => e.is(refresh)))) {
            this.decorations = surface.decorate(update.view);
          }
        }
      },
      { decorations: (plugin) => plugin.decorations },
    );
    return [
      lineNumbers(),
      highlightActiveLineGutter(),
      history(),
      search({ top: true }),
      // The keys of the textarea this replaces: a new line keeps the indentation (no language-aware indent),
      // Ctrl+Shift+Z redoes as well as Ctrl+Y, Tab leaves the field, Escape closes the dialog.
      keymap.of([
        { key: "Enter", shift: insertNewlineKeepIndent, run: insertNewlineKeepIndent },
        { key: "Mod-Shift-z", run: redo, preventDefault: true },
        ...searchKeymap,
        ...standardKeymap,
        ...historyKeymap,
      ]),
      EditorState.tabSize.of(4),
      EditorState.phrases.of(searchPhrases(locale())),
      EditorView.contentAttributes.of({ "aria-labelledby": this.options.labelledBy, spellcheck: "false", autocapitalize: "off", autocorrect: "off" }),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) this.options.changed();
      }),
      this.readOnly.of(EditorState.readOnly.of(false)),
      this.dark.of(EditorView.darkTheme.of(this.mode === "dark")),
      THEME,
      compactSearch(locale()),
      colours,
    ];
  }

  /** Marks for the lines in view, from the colour model. */
  private decorate(view: EditorView): DecorationSet {
    const builder = new RangeSetBuilder<Decoration>();
    const text = view.state.doc;
    for (const { from, to } of view.visibleRanges) {
      for (let n = text.lineAt(from).number; n <= text.lines; n++) {
        const line = text.line(n);
        if (line.from > to) break;
        let at = line.from;
        for (const piece of this.model.pieces(n - 1)) {
          const end = at + piece.text.length;
          if (piece.color && end > at && end <= line.to) builder.add(at, end, mark(piece.color));
          at = end;
        }
      }
    }
    return builder.finish();
  }

  /** Colours the rest of the file in slices; draws again when a slice changed a line in view. */
  private schedule(): void {
    if (!this.model.pending || this.timer !== undefined) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      const view = this.view;
      if (!view) return;
      const end = performance.now() + SLICE_BUDGET;
      const rows = this.model.work(() => performance.now() > end);
      const first = view.state.doc.lineAt(view.viewport.from).number - 1;
      const last = view.state.doc.lineAt(view.viewport.to).number - 1;
      if (rows.some((row) => row >= first && row <= last)) view.dispatch({ effects: refresh.of(null) });
      this.schedule();
    }, 0);
  }

  private loadColors(): void {
    const generation = this.generation;
    const mode = this.mode;
    this.loading = true;
    void lineTokenizer(this.language, mode).then((tokenizer) => {
      if (generation !== this.generation || mode !== this.mode) return;
      this.loading = false;
      if (!tokenizer) return;
      this.model.setTokenizer(tokenizer);
      this.schedule();
    });
  }

  /** Dark colours in dark mode and under a lens, as in the code panel. */
  private currentMode(): Mode {
    return this.doc.documentElement.classList.contains("dark") || this.doc.body.classList.contains("dusk") ? "dark" : "light";
  }

  private themeChanged(): void {
    const mode = this.currentMode();
    if (mode === this.mode || !this.view) return;
    this.mode = mode;
    this.generation++;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.view.dispatch({ effects: this.dark.reconfigure(EditorView.darkTheme.of(mode === "dark")) });
    this.loadColors();
  }
}

/**
 * Escape closes the panel it was pressed in before the dialog asks to close. The search bar and the field of "Go to
 * line" do that themselves; this covers the × of "Go to line", which sits outside its form and would otherwise let
 * Escape close the whole dialog.
 */
function closePanelOnEscape(event: KeyboardEvent): void {
  if (event.key !== "Escape" || event.defaultPrevented || !(event.target instanceof Element)) return;
  const close = event.target.closest(".cm-dialog")?.querySelector<HTMLElement>(".cm-dialog-close");
  if (!close) return;
  event.preventDefault();
  close.click();
}

/**
 * The look of the editor in the colours of the window (light, dark and dusk come from its CSS variables); the search
 * bar and "Go to line" in the look of its controls (`source-search.ts`).
 */
const THEME = EditorView.theme({
  ...SEARCH_THEME,
  "&": { height: "100%", color: "var(--fg)", backgroundColor: "var(--bg)" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { font: `13px/${LINE_HEIGHT}px ui-monospace, Consolas, monospace`, fontVariantLigatures: "none" },
  ".cm-content": { padding: "10px 0", caretColor: "var(--fg)" },
  ".cm-line": { padding: "0 10px" },
  ".cm-gutters": { backgroundColor: "var(--bg)", color: "var(--muted)", borderRight: "1px solid var(--line)" },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 8px 0 10px" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--fg)", fontWeight: "600" },
  // The browser's own selection, tinted so the colours of the text stay readable by day and by night.
  ".cm-content ::selection, .cm-line::selection": { backgroundColor: "rgb(70 140 235 / 0.38)" },
  ".cm-searchMatch": { backgroundColor: "rgb(255 210 60 / 0.45)" },
  ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: "rgb(255 150 30 / 0.75)" },
});

/** The compact search bar of a narrow editor, with the short words of the language (one theme per language). */
const compactThemes = new Map<string, Extension>();
function compactSearch(lang: string): Extension {
  const key = lang === "de" ? "de" : "en";
  let theme = compactThemes.get(key);
  if (!theme) compactThemes.set(key, (theme = EditorView.theme(searchCompactTheme(key))));
  return theme;
}
