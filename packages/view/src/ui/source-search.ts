/**
 * The search bar (Ctrl+F) and "Go to line" (Ctrl+Alt+G) of the source editor in the look of the window: its buttons,
 * fields, font and colours, by day, by night and under a lens. CodeMirror builds both panels; this module
 * only gives them words and a look, so their keys, focus order and screen reader announcements stay CodeMirror's.
 *
 * Plain data without DOM or CodeMirror code (the type import is erased), so it can be tested in Node.
 *
 * Every colour is a CSS variable of the window (`--button`, `--line`, `--accent` …). The window redefines them for
 * dark mode and the lenses, so the bar changes with the window, also while the dialog is open, without code here.
 * The window shows options as buttons that are filled while on (`role="checkbox"`); CodeMirror's options are
 * checkboxes in labels, so each label takes that look and the checkbox inside stays the control: Tab reaches it,
 * Space switches it, and the label shows its focus ring.
 *
 * In a narrow editor (a phone) the bar takes three rows instead of five or six (`searchCompactTheme`).
 */

import type { EditorView } from "@codemirror/view";

type ThemeSpec = Parameters<typeof EditorView.theme>[0];

/**
 * CodeMirror's texts, keyed by its own English phrases. Button texts start with a capital letter like every button
 * of the window; the replace field says what it takes, so it does not read like the button beside it.
 */
export const SEARCH_PHRASES: Record<"en" | "de", Record<string, string>> = {
  en: {
    Find: "Find",
    Replace: "Replace with",
    next: "Next",
    previous: "Previous",
    all: "Select all",
    "match case": "Match case",
    regexp: "Regexp",
    "by word": "Whole word",
    replace: "Replace",
    "replace all": "Replace all",
    close: "Close",
    "current match": "Current match",
    "replaced $ matches": "Replaced $ matches",
    "replaced match on line $": "Replaced match on line $",
    "on line": "on line",
    "Go to line": "Go to line",
    go: "Go",
    "Selection deleted": "Selection deleted",
    "Control character": "Control character",
  },
  de: {
    Find: "Suchen",
    Replace: "Ersetzen durch",
    next: "Weiter",
    previous: "Zurück",
    all: "Alle auswählen",
    "match case": "Groß/klein",
    regexp: "Regulärer Ausdruck",
    "by word": "Ganzes Wort",
    replace: "Ersetzen",
    "replace all": "Alle ersetzen",
    close: "Schließen",
    "current match": "Aktueller Treffer",
    "replaced $ matches": "$ Treffer ersetzt",
    "replaced match on line $": "Treffer in Zeile $ ersetzt",
    "on line": "in Zeile",
    "Go to line": "Gehe zu Zeile",
    go: "Springen",
    "Selection deleted": "Auswahl gelöscht",
    "Control character": "Steuerzeichen",
  },
};

export function searchPhrases(lang: string): Record<string, string> {
  return lang === "de" ? SEARCH_PHRASES.de : SEARCH_PHRASES.en;
}

/**
 * Shorter words for a narrow bar (a phone), keyed like `SEARCH_PHRASES`: only what the eye sees. The control keeps its
 * full name for screen readers (its own text stays, the short word is drawn by CSS and has no name of its own).
 */
export const SEARCH_SHORT: Record<"en" | "de", Record<string, string>> = {
  en: { all: "All" },
  de: { all: "Alle", regexp: "Regex" },
};

/** Below this width of the editor the bar is compact (`searchCompactTheme`). */
export const COMPACT_WIDTH = 560;
/**
 * The room the buttons beside a field take in the compact bar: "Weiter", "Zurück", "Alle" and "Ersetzen", "Alle
 * ersetzen" measure 169 px with their margins at the window's 13 px (English less); a little more, for other fonts.
 */
const ROW_BUTTONS = "14rem";

/** Where CodeMirror puts each text of the bar that has a short word. */
const SHORT_AT: Record<string, string> = {
  all: ".cm-button[name=select]",
  regexp: "label:has(input[name=re])",
};

/** A CSS string literal. */
const literal = (text: string) => `"${text.replace(/["\\]/g, "\\$&")}"`;

/**
 * The search bar on a narrow editor (a phone): three rows instead of five or six.
 *
 *   find field (as wide as there is room) · Next · Previous · All
 *   the three options
 *   replace field · Replace · Replace all
 *
 * The controls keep CodeMirror's order (Tab follows what the eye sees); the rows come from wrapping: each field leaves
 * just the room of its buttons in its row. "Select all" and, in German, the regular expression show a short word;
 * the full word stays their name for screen readers (the short one is generated content with an empty alternative).
 * A container query on the editor's panels, so it follows the width of the dialog, not of the window.
 */
export function searchCompactTheme(lang: string): ThemeSpec {
  const short = lang === "de" ? SEARCH_SHORT.de : SEARCH_SHORT.en;
  const narrow: ThemeSpec = {
    ".cm-panel.cm-search": { display: "flex", flexWrap: "wrap", alignItems: "center" },
    // Each field takes the row but for the room of the buttons beside it, so the buttons stay in its row and nothing
    // else joins it (a browser does not let the line break of CodeMirror end a row of a flex box).
    ".cm-panel.cm-search .cm-textfield": { flex: `1 1 calc(100% - ${ROW_BUTTONS})`, width: "auto", minWidth: "6em" },
  };
  for (const [key, word] of Object.entries(short)) {
    const at = `.cm-panel.cm-search ${SHORT_AT[key]}`;
    // The full word stays in the element (its name), drawn at size 0; the short word is drawn instead.
    narrow[at] = { fontSize: "0" };
    narrow[`${at}::after`] = { content: `${literal(word)} / ""`, fontSize: "1rem" };
  }
  return {
    ".cm-panels": { containerType: "inline-size" },
    [`@container (max-width: ${COMPACT_WIDTH}px)`]: narrow,
  };
}

/** A control of the window: as `button` in the window's CSS (font of the window, 4 px corners, its colours). */
const CONTROL = {
  font: "inherit",
  color: "var(--fg)",
  backgroundColor: "var(--button)",
  backgroundImage: "none",
  border: "1px solid var(--line)",
  borderRadius: "4px",
  padding: "2px 8px",
  margin: "3px 6px 3px 0",
  verticalAlign: "middle",
  boxSizing: "border-box",
};
/** The focus ring of the window (`:focus-visible` there), set here too so no rule of CodeMirror can hide it. */
const RING = { outline: "2px solid var(--accent)", outlineOffset: "1px" };
/** The small × that closes a panel: quiet in the muted colour, a button of the window once hovered. */
const CLOSE = {
  position: "absolute",
  top: "5px",
  right: "6px",
  width: "24px",
  height: "24px",
  margin: "0",
  padding: "0",
  font: "inherit",
  fontSize: "16px",
  lineHeight: "1",
  color: "var(--muted)",
  backgroundColor: "transparent",
  backgroundImage: "none",
  border: "1px solid transparent",
  borderRadius: "4px",
  cursor: "pointer",
};

/**
 * The look of both panels. CodeMirror's own rules sit in its base themes (lower precedence than a theme), with the
 * same selectors, so each rule here replaces theirs by day and by night (`&light`/`&dark` of CodeMirror are not used:
 * the window's variables already know the mode).
 */
export const SEARCH_THEME: ThemeSpec = {
  ".cm-panels": { backgroundColor: "var(--panel-solid)", color: "var(--fg)" },
  ".cm-panels.cm-panels-top": { borderBottom: "1px solid var(--line)" },
  ".cm-panels.cm-panels-bottom": { borderTop: "1px solid var(--line)" },

  ".cm-panel.cm-search": { padding: "4px 36px 4px 8px", lineHeight: "1.4" },
  ".cm-panel.cm-search input, .cm-panel.cm-search button, .cm-panel.cm-search label": { margin: "3px 6px 3px 0" },

  // Fields: as the search field of the code panel, the focus ring of the window.
  ".cm-textfield": { ...CONTROL, padding: "2px 6px", width: "15em", maxWidth: "100%", cursor: "text" },
  ".cm-textfield::placeholder": { color: "var(--muted)", opacity: "1" },
  ".cm-textfield:focus-visible": { ...RING, outlineOffset: "0" },

  // Buttons: as every button of the window; no gradient of CodeMirror, also not while pressed.
  ".cm-button": { ...CONTROL, cursor: "pointer" },
  ".cm-button:active": { backgroundImage: "none" },
  ".cm-button:hover": { backgroundColor: "var(--hover)" },
  ".cm-button:focus-visible": RING,

  // Options: a label in the look of a button, filled while on, as the switches of the window.
  ".cm-panel.cm-search label": {
    ...CONTROL,
    display: "inline-block",
    position: "relative",
    fontSize: "inherit",
    whiteSpace: "nowrap",
    cursor: "pointer",
    userSelect: "none",
  },
  ".cm-panel.cm-search label:hover": { backgroundColor: "var(--hover)" },
  ".cm-panel.cm-search label:has(input:checked)": { borderColor: "var(--accent)", backgroundColor: "var(--accent-soft)" },
  ".cm-panel.cm-search label:has(input:focus-visible)": RING,
  // The checkbox stays the control (Tab, Space, screen readers) but draws nothing of its own.
  ".cm-panel.cm-search input[type=checkbox]": {
    position: "absolute",
    left: "0",
    top: "0",
    width: "1px",
    height: "1px",
    margin: "0",
    opacity: "0",
    pointerEvents: "none",
  },

  ".cm-panel.cm-search [name=close]": CLOSE,
  ".cm-panel.cm-search [name=close]:hover, .cm-dialog-close:hover": { color: "var(--fg)", backgroundColor: "var(--hover)" },
  ".cm-panel.cm-search [name=close]:focus-visible, .cm-dialog-close:focus-visible": RING,

  // "Go to line": one line with its label, field and button.
  ".cm-dialog": { padding: "4px 36px 4px 8px", lineHeight: "1.4" },
  ".cm-dialog label": { fontSize: "inherit" },
  ".cm-dialog .cm-textfield": { width: "6em", margin: "3px 6px" },
  ".cm-dialog-close": { ...CLOSE, top: "5px" },
};
