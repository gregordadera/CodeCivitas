/**
 * The code panel: source text of a type next to the city, sharp 2D, anchored to its building by a line.
 * Line numbers, syntax highlighting (Shiki, loaded on first use), the members of the file as a rail in source
 * order, search (Ctrl+F), copy, "open in VS Code".
 *
 * Coupling: clicking a member in the rail (or in the selection card) moves the code there without asking the
 * server again; scrolling tells which member is being read. Above the text a bar names who calls the member being
 * read and what it calls (when the model knows relations between members); a click goes there. What is computed lives in `code.ts`; this class only
 * draws. All texts are set with `textContent`.
 *
 * Changed lines (idea 3, `code-changes.ts`): a sign beside the line number and a line above the text that says what is
 * compared, with buttons from change to change and to the other changed files of a partial type.
 */

import type {
  LocalEditor,
  MemberRef,
  MemberRelation,
  MemberRelations,
  SourceChanges,
  SourceText,
} from "@codecivitas/core";
import { changeNote, changeRows, rowMarkText, rowToShow, stepPlace, type ChangeRows } from "./code-changes.js";
import { button, h } from "./dom.js";
import { fileChooser, fileName, fileOrder, type TypeFile } from "./type-files.js";
import {
  anchorLine,
  codeTitle,
  complexityText,
  complexityTitle,
  editorLink,
  findMatches,
  floorAt,
  kinGroups,
  kinLabel,
  livesWithTypeText,
  locationText,
  markPieces,
  memberHeadline,
  memberKindMark,
  memberKindShort,
  memberLabel,
  memberSignsText,
  memberTestText,
  memberTestTitle,
  memberTitle,
  readingFloor,
  readingLine,
  shownLine,
  relationGroupLabel,
  relationSideLabel,
  relationsBar,
  scrollTopFor,
  stepMatch,
  type Floor,
  type RelationGroup,
  type TextMatch,
  type Token,
} from "./code.js";
import { codeWidthRange } from "./cockpit.js";
import { widthSplitter } from "./splitter.js";
import { canHighlight, highlight, type HighlightJob } from "./highlight.js";
import { messages } from "../i18n/i18n.js";
import { reducedMotion } from "../render/motion-pref.js";
import { editSourceLabel, editorName, type SourceTarget } from "./source-editor.js";
import { RovingList, ROW_KEY } from "./roving-list.js";

const m = messages("code.panel", {
  copyLocationTitle: { en: "Copy the location (path:line)", de: "Ort kopieren (Pfad:Zeile)" },
  find: { en: "Find in code", de: "Im Code suchen" },
  editorTitle: { en: "Open the file at this line in VS Code", de: "Die Datei an dieser Zeile in VS Code öffnen" },
  relationsLabel: { en: "Calls and uses of the member being read", de: "Aufrufe und Benutzungen des gelesenen Members" },
  city: { en: "City", de: "Stadt" },
  cityTitle: { en: "Show the building in the city", de: "Das Gebäude in der Stadt zeigen" },
  closeTitle: { en: "Close the code (Esc)", de: "Code schließen (Esc)" },
  close: { en: "Close the code", de: "Code schließen" },
  previousTitle: { en: "Previous match (Shift+Enter)", de: "Voriger Treffer (Umschalt+Enter)" },
  previous: { en: "Previous match", de: "Voriger Treffer" },
  nextTitle: { en: "Next match (Enter)", de: "Nächster Treffer (Enter)" },
  next: { en: "Next match", de: "Nächster Treffer" },
  copy: { en: "Copy", de: "Kopieren" },
  copyTitle: { en: "Copy the highlighted member, or all lines shown", de: "Den hervorgehobenen Member kopieren, sonst alle gezeigten Zeilen" },
  rail: { en: "Members in source order", de: "Member in der Reihenfolge des Quelltexts" },
  source: { en: "Source text", de: "Quelltext" },
  grip: { en: "Drag to change the width", de: "Ziehen, um die Breite zu ändern" },
  code: { en: "Code", de: "Code" },
  membersLoading: { en: "members …", de: "Member …" },
  floorTitle: { en: "{member} · lines {from}–{to}", de: "{member} · Zeilen {from}–{to}" },
  noMembers: { en: "no members in this file", de: "keine Member in dieser Datei" },
  fileN: { en: "file {n}", de: "Datei {n}" },
  filePartial: { en: "file {n} of the partial type", de: "Datei {n} des partiellen Typs" },
  filesLabel: { en: "Files of the partial type ({count})", de: "Dateien des partiellen Typs ({count})" },
  filesCount: { en: "{n} of {count} files", de: "{n} von {count} Dateien" },
  relationsLoading: { en: "relations …", de: "Beziehungen …" },
  noneKnown: { en: "none known", de: "keine bekannt" },
  previousChange: { en: "Previous change", de: "Vorige Änderung" },
  nextChange: { en: "Next change", de: "Nächste Änderung" },
  previousChangeShort: { en: "↑ change", de: "↑ Änderung" },
  nextChangeShort: { en: "↓ change", de: "↓ Änderung" },
  alsoChanged: { en: "Also changed:", de: "Auch geändert:" },
  noMatch: { en: "none", de: "keiner" },
  copiedLines: { en: "Copied lines {from}–{to}.", de: "Zeilen {from}–{to} kopiert." },
  copiedAll: { en: "Copied all lines shown.", de: "Alle gezeigten Zeilen kopiert." },
  copiedLocation: { en: "Copied the location.", de: "Ort kopiert." },
  copyFailed: { en: "Could not copy to the clipboard.", de: "Das Kopieren in die Zwischenablage hat nicht geklappt." },
});

/**
 * Title of a member in the rail: "public method · lines 12–30" / "Methode · öffentlich · Zeilen 12–30"; the declaration
 * as written instead where the model gives it, and the summary on a line of its own.
 */
const floorTitle = (f: Floor) => m("floorTitle", { member: memberHeadline(f), from: f.start, to: f.end });

export interface CodePanelOptions {
  /** Qualified name of a type, null if not known yet. */
  typeName(typeId: string): string | null;
  /** Files of a type with their lines (partial classes have several), null if the details are not there yet. */
  files(typeId: string): readonly TypeFile[] | null;
  /** Members of a type in one file in source order; null while the details are on their way (`needDetails`). */
  floors(typeId: string, file: number): Floor[] | null;
  needDetails(typeId: string): void;
  /** Another file of a partial type. */
  openFile(typeId: string, file: number): void;
  /** Callers and callees of a member; null while they are on their way (`needRelations`). */
  relations(memberId: string): MemberRelations | null;
  needRelations(memberId: string): void;
  /** A member in the relations bar was clicked. */
  openRelated(relation: MemberRelation): void;
  /** A member the member being read overrides or implements (or one that overrides or implements it) was clicked. */
  openKin?(ref: MemberRef): void;
  /**
   * The member being read changed (scrolling or a jump). `jumped` is true for a click on a member. `placed` is true
   * when the panel itself put the text there (a new source, its members arriving): the user did nothing yet.
   */
  reading(typeId: string, floor: Floor | null, line: number, jumped: boolean, placed?: boolean): void;
  showInCity(typeId: string): void;
  close(): void;
  localSource?(target: SourceTarget, editor?: LocalEditor): void;
  say(text: string): void;
  /** Screen point of the building of a type, for the anchor line. */
  anchor(typeId: string): { x: number; y: number } | null;
  /** The user dragged the width (`--code-width`): the cockpit lays out the zones again. */
  resized?(): void;
}

export class CodePanel {
  private source: SourceText | null = null;
  /** The changed lines of the text shown, once they arrived, and where they lie in its rows. */
  private changes: SourceChanges | null = null;
  private changed: ChangeRows | null = null;
  private readonly changeBar: HTMLElement;
  /** The message shown in place of a text, kept so a change of language says it again. */
  private problem: { text: string | (() => string); title: string | undefined } | null = null;
  /** The quiet line in the rail while members load or when there are none, so a change of language says it again. */
  private railNote: { el: HTMLElement; key: "membersLoading" | "noMembers" } | null = null;
  private lines: string[] = [];
  private tokens: Token[][] = [];
  private rows: HTMLElement[] = [];
  private floors: Floor[] = [];
  private floorButtons = new Map<string, HTMLButtonElement>();
  private readingFloor: Floor | null = null;
  /** ID of the member last reported as being read ("" above the first member), undefined before the first report. */
  private reported: string | undefined;
  private highlightRange: { start: number; end: number } | null = null;
  private job: HighlightJob | null = null;
  private matches: TextMatch[] = [];
  private currentMatch = -1;
  private rowHeight = 18;
  private scrollPending = false;
  /** Scroll position the panel set itself; the scroll event it causes is not the user reading. */
  private placedTop: number | null = null;
  /** Line the text was opened at, placed again when the panel gets its height (only while the user has not scrolled). */
  private openLine: number | null = null;
  private readonly title: HTMLElement;
  private readonly detail: HTMLElement;
  private readonly location: HTMLButtonElement;
  private readonly fileBox: HTMLElement;
  private readonly fileRow: HTMLElement;
  private readonly rail: HTMLElement;
  /** The members of the rail are one Tab stop, the member being read unless the user had another. */
  private readonly railKeys: RovingList;
  private readonly scroller: HTMLElement;
  private readonly body: HTMLElement;
  private readonly find: HTMLInputElement;
  private readonly findCount: HTMLElement;
  private readonly editor: HTMLAnchorElement;
  private readonly localTools: HTMLElement;
  private readonly editFile: HTMLButtonElement;
  private currentLine = 1;
  private readonly note: HTMLElement;
  private readonly links: HTMLElement;
  /**
   * The facts of the member being read: its declaration, summary, complexity, tests and kin. Which
   * rows it has is decided once per type (`factRows`), so moving from member to member never changes its height:
   * a bar that grew and shrank would move the text, and with it the member being read.
   */
  private readonly factsBox: HTMLElement;
  private factRows: { signature: boolean; summary: boolean; facts: boolean } = { signature: false, summary: false, facts: false };
  /** Whether the model knows relations between members (from the last answer); until then the bar stays hidden. */
  private relationsKnown = false;
  /** Elements of the head whose words are set by `labelStatic`. */
  private readonly fixed: { city: HTMLButtonElement; close: HTMLButtonElement; previous: HTMLButtonElement; next: HTMLButtonElement; copy: HTMLButtonElement; grip: HTMLElement };
  /** Tools of the window beside the fixed ones ("Explain", "Callers"). */
  private readonly extra: HTMLElement;
  private extraKey = "";

  constructor(
    private readonly doc: Document,
    private readonly root: HTMLElement,
    private readonly anchorSvg: SVGSVGElement,
    private readonly options: CodePanelOptions,
  ) {
    root.textContent = "";
    this.title = h(doc, "strong", { cls: "title" });
    this.detail = h(doc, "span", { cls: "muted detail" });
    this.location = button(doc, "", () => void this.copyLocation(), { cls: "link path" });
    this.fileBox = h(doc, "span", { cls: "files" });
    this.find = h(doc, "input", { attrs: { type: "search", spellcheck: "false", autocomplete: "off" } });
    this.findCount = h(doc, "span", { cls: "muted count" });
    this.editor = h(doc, "a", { cls: "button", text: "VS Code" });
    this.editFile = button(doc, "", () => this.localAction());
    this.localTools = h(doc, "span", { cls: "extra-tools" }, this.editFile,
      button(doc, editorName("vscode"), () => this.localAction("vscode")),
      button(doc, editorName("visualstudio"), () => this.localAction("visualstudio")));
    this.note = h(doc, "div", { cls: "note", attrs: { role: "status" } });
    this.note.hidden = true;
    this.links = h(doc, "div", { cls: "relations", attrs: { role: "group" } });
    this.links.hidden = true;
    this.changeBar = h(doc, "div", { cls: "changes", attrs: { role: "status" } });
    this.changeBar.hidden = true;
    this.factsBox = h(doc, "div", { cls: "member-facts", attrs: { role: "group" } });
    this.factsBox.hidden = true;
    const city = button(doc, "", () => this.source?.type && options.showInCity(this.source.type));
    const close = button(doc, "×", () => options.close());
    const previous = button(doc, "↑", () => this.step(-1));
    const next = button(doc, "↓", () => this.step(1));
    const copy = button(doc, "", () => void this.copy());
    // The files of a partial type in a row of their own, which scrolls sideways: however many there are, the tools
    // stay in the window. Many files are a list instead (`fileChooser`).
    this.fileRow = h(doc, "div", { cls: "row file-row" }, this.fileBox);
    this.fileRow.hidden = true;
    this.extra = h(doc, "span", { cls: "extra-tools" });
    this.fileBox.addEventListener(
      "wheel",
      (e) => {
        if (this.fileBox.scrollWidth <= this.fileBox.clientWidth || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
        this.fileBox.scrollLeft += e.deltaY;
        e.preventDefault();
      },
      { passive: false },
    );
    const head = h(
      doc,
      "header",
      {},
      h(doc, "div", { cls: "row" }, this.title, this.detail, h(doc, "span", { cls: "grow" }), city, close),
      h(doc, "div", { cls: "row tools" }, this.location, h(doc, "span", { cls: "grow" }), this.extra, this.find, this.findCount,
        previous,
        next,
        copy,
        this.localTools,
        this.editor),
      this.fileRow,
    );
    this.rail = h(doc, "nav", { cls: "rail" });
    this.railKeys = new RovingList(this.rail, { rows: "button", current: ".current" });
    this.body = h(doc, "div", { cls: "lines", attrs: { role: "code" } });
    this.scroller = h(doc, "div", { cls: "scroll", attrs: { tabindex: "0" } }, this.body);
    const grip = h(doc, "div", { cls: "grip", attrs: { "aria-hidden": "true" } });
    this.fixed = { city, close, previous, next, copy, grip };
    this.labelStatic();
    root.append(head, this.factsBox, this.links, this.note, this.changeBar, h(doc, "div", { cls: "main" }, this.rail, this.scroller), grip);

    this.scroller.addEventListener("scroll", () => this.onScroll(), { passive: true });
    // The window lays the panel out after it was filled: on the first opening it has no height yet, every row fits and
    // the scroll position stays at the top. So the opening line is placed again once the height is there.
    const Resize = doc.defaultView?.ResizeObserver;
    if (Resize) new Resize(() => this.placeAgain()).observe(this.scroller);
    this.find.addEventListener("input", () => this.search());
    this.find.addEventListener("keydown", (e) => {
      if (e.key === "Enter") this.step(e.shiftKey ? -1 : 1);
      else if (e.key === "Escape") {
        if (this.find.value) {
          this.find.value = "";
          this.search();
        } else this.scroller.focus();
      } else return;
      e.preventDefault();
      e.stopPropagation();
    });
    this.dragWidth(grip);
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  private localAction(editor?: LocalEditor): void {
    const target = this.showing;
    if (target && this.source?.localTools) this.options.localSource?.({ id: target.type, file: target.file, line: this.currentLine }, editor);
  }

  /** The tools beside the fixed ones; the same ones are not built again (focus stays). */
  setTools(tools: readonly { label: string; title: string; run(): void }[]): void {
    const key = tools.map((t) => t.title).join("\n");
    if (key === this.extraKey) return;
    this.extraKey = key;
    this.extra.textContent = "";
    for (const t of tools) this.extra.append(button(this.doc, t.label, t.run, { title: t.title }));
  }

  /** Type and file shown, or null. */
  get showing(): { type: string; file: number } | null {
    const s = this.source;
    return s?.type !== undefined ? { type: s.type, file: s.file ?? 0 } : null;
  }

  /** Shows a source answer, or closes the panel for null. */
  show(source: SourceText | null): void {
    this.job?.cancel();
    this.job = null;
    this.source = source;
    this.localTools.hidden = !source?.localTools || !this.options.localSource;
    this.editor.hidden = !source?.fullPath || !this.localTools.hidden;
    this.problem = null;
    this.readingFloor = null;
    this.links.hidden = true;
    this.factsBox.hidden = true;
    this.factRows = { signature: false, summary: false, facts: false };
    this.changes = null;
    this.changed = null;
    this.renderChangeBar();
    this.body.classList.remove("marked");
    this.root.hidden = source === null;
    this.doc.body.classList.toggle("code-open", source !== null);
    this.note.hidden = true;
    if (!source) {
      this.body.textContent = "";
      this.rows = [];
      this.updateAnchor();
      return;
    }
    this.lines = source.text === "" ? [] : source.text.split("\n");
    this.tokens = this.lines.map((text) => [{ text }]);
    this.highlightRange = source.highlight ?? null;
    this.matches = [];
    this.currentMatch = -1;
    this.renderHead();
    this.renderRows();
    if (this.find.value) this.search(false);
    // Bring the focus line a third down the view, then find the member there.
    this.rowHeight = this.rows[0]?.offsetHeight || 18;
    this.openLine = source.focus ?? source.highlight?.start ?? source.startLine;
    this.scroller.scrollTop = scrollTopFor(this.openLine, this.scroller.clientHeight, this.rowHeight, source.startLine);
    this.placedTop = this.scroller.scrollTop;
    this.refreshFloors();
    this.updateAnchor();
    if (canHighlight(source.language)) {
      const job = (this.job = highlight(source.text, source.language, (first, rows) => {
        if (this.job !== job) return;
        rows.forEach((tokens, k) => {
          const row = first + k;
          // A token list that does not add up to the line (cut long line) keeps the plain text.
          if (row < this.tokens.length && tokens.map((t) => t.text).join("") === this.lines[row]) {
            this.tokens[row] = tokens;
            this.renderRow(row);
          }
        });
      }));
    }
  }

  /**
   * Shows a message in place of the text (no source, file too large, …), as one line in the panel; `title` names the
   * type that was asked for. Both set as text, never as HTML. A function as `text` is asked again when the language
   * changes, so the message follows it.
   */
  showProblem(text: string | (() => string), title?: string): void {
    this.show(null);
    this.problem = { text, title };
    this.root.hidden = false;
    this.doc.body.classList.add("code-open");
    this.detail.textContent = "";
    this.location.textContent = "";
    this.fileBox.textContent = "";
    this.rail.textContent = "";
    this.railNote = null;
    this.note.hidden = false;
    this.sayProblem();
  }

  private sayProblem(): void {
    const p = this.problem;
    if (!p) return;
    this.title.textContent = p.title || m("code");
    this.note.textContent = typeof p.text === "function" ? p.text() : p.text;
  }

  private sayInRail(key: "membersLoading" | "noMembers"): void {
    const el = h(this.doc, "div", { cls: "muted", text: m(key) });
    this.rail.append(el);
    this.railNote = { el, key };
  }

  /** The details of a type arrived: draw its members. */
  refreshFloors(): void {
    const s = this.source;
    this.rail.textContent = "";
    this.railNote = null;
    this.floorButtons.clear();
    if (!s?.type) return;
    const typeName = this.options.typeName(s.type);
    this.title.textContent = codeTitle(s, typeName).title;
    this.renderFiles();
    const floors = this.options.floors(s.type, s.file ?? 0);
    if (floors === null) {
      this.options.needDetails(s.type);
      this.sayInRail("membersLoading");
      return;
    }
    this.floors = floors;
    this.reported = undefined;
    const simple = (typeName ?? "").split(".").pop() ?? "";
    const measured = floors.some((f) => f.complexity !== undefined || f.facts?.cognitive !== undefined);
    this.factRows = {
      signature: floors.some((f) => f.facts?.signature !== undefined),
      summary: floors.some((f) => f.facts?.summary !== undefined),
      facts: floors.some((f) => f.facts !== undefined && (f.facts.testReach !== undefined || f.facts.cognitive !== undefined || kinGroups(f).length > 0 || f.facts.signs !== undefined)),
    };
    this.measured = measured;
    for (const f of floors) {
      const b = button(this.doc, memberLabel(f.name, f.kind, simple), () => this.jump(f), { cls: `${f.access === "public" ? "public" : ""}${f.facts?.summary ? " has-summary" : ""}`, title: floorTitle(f), attrs: { [ROW_KEY]: f.id } });
      b.prepend(h(this.doc, "span", memberKindMark(f)));
      if (f.facts?.summary) b.append(h(this.doc, "span", { cls: "summary", text: f.facts.summary }));
      this.floorButtons.set(f.id, b);
      this.rail.append(b);
    }
    if (floors.length === 0) this.sayInRail("noMembers");
    this.updateReading(true);
  }

  /**
   * Moves to a member or line within the text shown (no server request). False when it is not in the text, then
   * the caller asks the server (`openCode`).
   */
  jump(target: Floor | { line: number }): boolean {
    const s = this.source;
    if (!s) return false;
    if ("id" in target && target.file !== (s.file ?? 0)) return false;
    const line = "id" in target ? target.start : target.line;
    if (line < s.startLine || line >= s.startLine + this.lines.length) return false;
    this.openLine = null;
    const previous = this.highlightRange;
    this.highlightRange = "id" in target ? { start: target.start, end: target.end } : { start: line, end: line };
    this.repaintRange(previous);
    this.repaintRange(this.highlightRange);
    const calm = reducedMotion();
    this.scroller.scrollTo({ top: scrollTopFor(line, this.scroller.clientHeight, this.rowHeight, s.startLine), behavior: calm ? "auto" : "smooth" });
    const floor = "id" in target ? target : floorAt(this.floors, line);
    this.readingFloor = floor;
    this.reported = floor?.id ?? "";
    this.markFloor();
    if (s.type) this.options.reading(s.type, floor, line, true);
    return true;
  }

  /**
   * The changed lines of the text shown arrived (they follow the text). While the user has not moved the text, the
   * first change of the highlighted member is brought into view; nothing else moves.
   */
  showChanges(changes: SourceChanges): void {
    const s = this.source;
    if (!s || this.problem) return;
    this.changes = changes;
    const total = s.totalLines ?? s.startLine + this.lines.length - 1;
    this.changed = changeRows(changes, s.startLine, this.lines.length, total);
    const untouched = this.openLine !== null && this.placedTop !== null && Math.abs(this.scroller.scrollTop - this.placedTop) < 1;
    this.renderMarks();
    this.renderChangeBar();
    if (!untouched) return;
    // The bar took some of the room: the opening line is placed again first.
    this.placeAgain();
    const first = Math.ceil(this.scroller.scrollTop / this.rowHeight);
    const view = { first, last: first + Math.floor(this.scroller.clientHeight / this.rowHeight) - 1 };
    const hl = this.highlightRange;
    // A type opened as a whole moves only at the stations of a review; a new file is read from its start.
    const row = changes.state === "changed" ? rowToShow(this.changed, hl ? { from: hl.start - s.startLine, to: hl.end - s.startLine } : null, view, changes.base.kind === "branch") : -1;
    if (row < 0) return;
    this.openLine = s.startLine + row;
    this.placeLine(this.openLine);
    this.updateReading(true);
  }

  private placeLine(line: number): void {
    this.scroller.scrollTop = scrollTopFor(line, this.scroller.clientHeight, this.rowHeight, this.source!.startLine);
    this.placedTop = this.scroller.scrollTop;
  }

  /** The column of signs beside the line numbers, only while there is something to mark. */
  private renderMarks(): void {
    const rows = this.changed?.rows;
    const any = !!rows && rows.size > 0;
    this.body.classList.toggle("marked", any);
    this.rows.forEach((e, row) => {
      e.classList.remove("ch-added", "ch-changed", "ch-above", "ch-below");
      e.querySelector(".cm")?.remove();
      if (!any) return;
      const mark = rows.get(row);
      const cell = h(this.doc, "span", { cls: "cm" });
      if (mark) {
        const { sign, words } = rowMarkText(mark);
        if (mark.kind) e.classList.add(`ch-${mark.kind}`);
        if (mark.removedAbove) e.classList.add("ch-above");
        if (mark.removedBelow) e.classList.add("ch-below");
        cell.title = words;
        cell.append(h(this.doc, "span", { text: sign, attrs: { "aria-hidden": "true" } }), h(this.doc, "span", { cls: "sr", text: words }));
      }
      e.insertBefore(cell, e.lastElementChild);
    });
  }

  private renderChangeBar(): void {
    const bar = this.changeBar;
    bar.textContent = "";
    const note = this.changes && this.changed ? changeNote(this.changes, this.changed) : null;
    bar.hidden = note === null;
    const s = this.source;
    if (!note || !s) return;
    const first = h(this.doc, "div", { cls: "row" }, h(this.doc, "span", { cls: "text", text: note.text }));
    if (this.changed!.places.length > 0) {
      for (const direction of [-1, 1] as const) {
        const label = direction < 0 ? m("previousChange") : m("nextChange");
        const b = button(this.doc, direction < 0 ? m("previousChangeShort") : m("nextChangeShort"), () => this.stepChange(direction), { title: label });
        b.setAttribute("aria-label", label);
        first.append(b);
      }
    }
    bar.append(first);
    for (const text of note.notes) bar.append(h(this.doc, "div", { cls: "row muted", text }));
    const others = this.changes!.otherFiles ?? [];
    if (others.length > 0 && s.type) {
      const type = s.type;
      const files = this.options.files(type);
      const row = h(this.doc, "div", { cls: "row others" }, h(this.doc, "span", { cls: "muted", text: m("alsoChanged") }));
      for (const k of others) {
        const path = files?.[k]?.path;
        row.append(button(this.doc, path ? fileName(path) : m("fileN", { n: k + 1 }), () => this.options.openFile(type, k), { title: path ?? m("filePartial", { n: k + 1 }) }));
      }
      bar.append(row);
    }
  }

  private stepChange(direction: 1 | -1): void {
    const s = this.source;
    if (!s || !this.changed) return;
    // From the row "next" put a third down the view, so that pressing again goes on.
    const at = Math.round((this.scroller.scrollTop + this.scroller.clientHeight / 3 - this.rowHeight / 2) / this.rowHeight);
    // Near the top or the end the text cannot be placed there: then from the place last gone to.
    const from = this.steppedTo !== null && Math.abs(this.scroller.scrollTop - this.steppedTop) < 1 ? this.steppedTo : at;
    const row = stepPlace(this.changed.places, from, direction);
    if (row < 0) return;
    this.openLine = null;
    this.scroller.scrollTo({ top: scrollTopFor(s.startLine + row, this.scroller.clientHeight, this.rowHeight, s.startLine) });
    this.steppedTo = row;
    this.steppedTop = this.scroller.scrollTop;
  }

  private steppedTo: number | null = null;
  private steppedTop = 0;

  /** Callers and callees arrived: redraw the bar for the member being read. */
  refreshRelations(): void {
    this.renderRelations();
  }

  focusFind(): void {
    this.find.focus();
    this.find.select();
  }

  /** Redraws the anchor line to the building (camera moved, panel resized). */
  updateAnchor(): void {
    const line = this.anchorSvg.querySelector("line");
    const s = this.source;
    const point = s?.type && this.isOpen ? this.options.anchor(s.type) : null;
    const r = this.root.getBoundingClientRect();
    const view = this.doc.defaultView;
    const geometry = anchorLine({ left: r.left, top: r.top, right: r.right, bottom: r.bottom }, point, { width: view?.innerWidth ?? 0, height: view?.innerHeight ?? 0 });
    this.anchorSvg.style.display = geometry ? "" : "none";
    if (geometry && line) {
      line.setAttribute("x1", String(geometry.x1));
      line.setAttribute("y1", String(geometry.y1));
      line.setAttribute("x2", String(geometry.x2));
      line.setAttribute("y2", String(geometry.y2));
      const dot = this.anchorSvg.querySelector("circle");
      dot?.setAttribute("cx", String(geometry.x2));
      dot?.setAttribute("cy", String(geometry.y2));
    }
  }

  // --- drawing ------------------------------------------------------------------------------------------------

  /** The fixed words of the panel (titles of the buttons, placeholder, labels), in the current language. */
  private labelStatic(): void {
    const { city, close, previous, next, copy, grip } = this.fixed;
    this.location.title = m("copyLocationTitle");
    this.find.placeholder = m("find");
    this.find.setAttribute("aria-label", m("find"));
    this.editor.title = m("editorTitle");
    this.editFile.textContent = editSourceLabel();
    this.links.setAttribute("aria-label", m("relationsLabel"));
    city.textContent = m("city");
    city.title = m("cityTitle");
    close.title = m("closeTitle");
    close.setAttribute("aria-label", m("close"));
    previous.title = m("previousTitle");
    previous.setAttribute("aria-label", m("previous"));
    next.title = m("nextTitle");
    next.setAttribute("aria-label", m("next"));
    copy.textContent = m("copy");
    copy.title = m("copyTitle");
    this.rail.setAttribute("aria-label", m("rail"));
    this.scroller.setAttribute("aria-label", m("source"));
    grip.title = m("grip");
  }

  /**
   * The language changed (the window calls this): the fixed words and those of what is shown follow, without asking
   * the server again, without moving the text or the search and without reporting a new member being read.
   */
  relabel(): void {
    this.labelStatic();
    this.sayProblem();
    if (this.railNote) this.railNote.el.textContent = m(this.railNote.key);
    const s = this.source;
    if (!s) return;
    const { title, detail } = codeTitle(s, s.type ? this.options.typeName(s.type) : null, this.fileOrderOf(s));
    this.title.textContent = title;
    this.detail.textContent = detail;
    for (const f of this.floors) {
      const b = this.floorButtons.get(f.id);
      if (!b) continue;
      b.title = floorTitle(f);
      const kind = b.querySelector(".kind");
      if (kind) kind.textContent = memberKindShort(f);
    }
    this.renderFiles();
    this.renderRelations();
    this.showCount();
    if (this.changes) {
      this.renderMarks();
      this.renderChangeBar();
    }
  }

  private renderHead(): void {
    const s = this.source!;
    const { title, detail } = codeTitle(s, s.type ? this.options.typeName(s.type) : null, this.fileOrderOf(s));
    this.title.textContent = title;
    this.detail.textContent = detail;
    const line = s.focus ?? s.startLine;
    this.currentLine = line;
    this.location.textContent = locationText(s.path, line);
    if (s.fullPath) this.editor.href = editorLink(s.fullPath, line);
  }

  /** The order of the file tabs of a partial type: the main file first; undefined while its files are not known. */
  private fileOrderOf(s: SourceText): number[] | undefined {
    if (!s.type || !s.files || s.files < 2) return undefined;
    const files = this.options.files(s.type);
    return files && files.length === s.files ? fileOrder(files, this.options.typeName(s.type) ?? "") : undefined;
  }

  private renderFiles(): void {
    const s = this.source;
    this.fileBox.textContent = "";
    const chooser = s?.type ? fileChooser(s.files ?? 0) : "none";
    this.fileRow.hidden = chooser === "none";
    if (!s?.type || !s.files || chooser === "none") return;
    const type = s.type;
    const files = this.options.files(type);
    const shown = s.file ?? 0;
    // The main file first (named like the type, else the largest), then the others by name.
    const order = this.fileOrderOf(s) ?? Array.from({ length: s.files }, (_, k) => k);
    const nameOf = (k: number) => {
      const path = files?.[k]?.path;
      return { name: path ? fileName(path) : m("fileN", { n: k + 1 }), title: path ?? m("filePartial", { n: k + 1 }) };
    };
    if (chooser === "list") {
      const list = h(this.doc, "select", { attrs: { "aria-label": m("filesLabel", { count: s.files }) } });
      for (const k of order) {
        const { name, title } = nameOf(k);
        const option = h(this.doc, "option", { text: name, attrs: { value: String(k), title } });
        if (k === shown) option.selected = true;
        list.append(option);
      }
      list.title = nameOf(shown).title;
      list.addEventListener("change", () => this.options.openFile(type, Number(list.value)));
      this.fileBox.append(list, h(this.doc, "span", { cls: "muted count", text: m("filesCount", { n: order.indexOf(shown) + 1, count: s.files }) }));
      return;
    }
    let pressed: HTMLElement | null = null;
    for (const k of order) {
      const { name, title } = nameOf(k);
      const b = button(this.doc, name, () => this.options.openFile(type, k), { title });
      if (k === shown) {
        b.setAttribute("aria-pressed", "true");
        pressed = b;
      }
      this.fileBox.append(b);
    }
    // The tab of the file shown in sight, without scrolling anything but the row.
    const view = this.doc.defaultView;
    if (pressed && view?.requestAnimationFrame) {
      const tab = pressed;
      view.requestAnimationFrame(() => {
        const box = this.fileBox;
        if (tab.offsetLeft < box.scrollLeft) box.scrollLeft = tab.offsetLeft;
        else if (tab.offsetLeft + tab.offsetWidth > box.scrollLeft + box.clientWidth) box.scrollLeft = tab.offsetLeft + tab.offsetWidth - box.clientWidth;
      });
    }
  }

  private renderRows(): void {
    const s = this.source!;
    this.body.textContent = "";
    const digits = String(s.startLine + this.lines.length).length;
    this.steppedTo = null;
    this.body.style.setProperty("--digits", String(digits));
    this.rows = this.lines.map((_, row) => {
      const e = h(this.doc, "div", { cls: "ln" }, h(this.doc, "span", { cls: "no", text: String(s.startLine + row), attrs: { "aria-hidden": "true" } }), h(this.doc, "span", { cls: "tx" }));
      this.body.append(e);
      return e;
    });
    for (let row = 0; row < this.rows.length; row++) this.renderRow(row);
  }

  private renderRow(row: number): void {
    const e = this.rows[row];
    const s = this.source;
    if (!e || !s) return;
    const line = s.startLine + row;
    const hl = this.highlightRange;
    e.classList.toggle("hl", !!hl && line >= hl.start && line <= hl.end);
    const marks = this.marksOf(row);
    const tx = e.lastElementChild as HTMLElement;
    tx.textContent = "";
    for (const p of markPieces(this.tokens[row]!, marks)) {
      const span = this.doc.createElement(p.mark ? "mark" : "span");
      span.textContent = p.text;
      if (p.light) span.style.setProperty("--l", p.light);
      if (p.dark) span.style.setProperty("--d", p.dark);
      if (p.mark === "current") span.className = "current";
      tx.append(span);
    }
  }

  private repaintRange(range: { start: number; end: number } | null): void {
    const s = this.source;
    if (!range || !s) return;
    const from = Math.max(0, range.start - s.startLine);
    const to = Math.min(this.rows.length - 1, range.end - s.startLine);
    for (let row = from; row <= to; row++) this.renderRow(row);
  }

  private marksOf(row: number): { from: number; to: number; current: boolean }[] {
    if (this.matches.length === 0) return [];
    const out: { from: number; to: number; current: boolean }[] = [];
    // Matches are sorted by row: find the first of this row by bisection.
    let lo = 0;
    let hi = this.matches.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.matches[mid]!.row < row) lo = mid + 1;
      else hi = mid;
    }
    for (let k = lo; k < this.matches.length && this.matches[k]!.row === row; k++) {
      const m = this.matches[k]!;
      out.push({ from: m.from, to: m.to, current: k === this.currentMatch });
    }
    return out;
  }

  // --- reading position ------------------------------------------------------------------------------------

  private placeAgain(): void {
    const s = this.source;
    // Once the user scrolled (`placedTop` cleared) or moved to another member, the position is theirs.
    if (!s || this.openLine === null || this.placedTop === null || Math.abs(this.scroller.scrollTop - this.placedTop) >= 1) return;
    this.scroller.scrollTop = scrollTopFor(this.openLine, this.scroller.clientHeight, this.rowHeight, s.startLine);
    this.placedTop = this.scroller.scrollTop;
  }

  private onScroll(): void {
    // The echo of a position the panel set itself is not reading; any other position is.
    if (this.placedTop !== null && Math.abs(this.scroller.scrollTop - this.placedTop) < 1) return;
    this.placedTop = null;
    if (this.scrollPending) return;
    this.scrollPending = true;
    requestAnimationFrame(() => {
      this.scrollPending = false;
      this.updateReading();
    });
  }

  private updateReading(placed = false): void {
    const s = this.source;
    if (!s?.type) return;
    // While the text stands where the panel put it, the line it opened is the one named and linked.
    const own = this.placedTop !== null && Math.abs(this.scroller.scrollTop - this.placedTop) < 1;
    const line = shownLine(this.scroller.scrollTop, this.scroller.clientHeight, this.rowHeight, s.startLine, this.lines.length, own ? this.openLine : null);
    this.currentLine = line;
    const first = s.startLine + Math.floor(this.scroller.scrollTop / this.rowHeight);
    const last = s.startLine + Math.floor((this.scroller.scrollTop + this.scroller.clientHeight) / this.rowHeight) - 1;
    const floor = readingFloor(this.floors, line, this.highlightRange, { first, last });
    this.location.textContent = locationText(s.path, line);
    if (s.fullPath) this.editor.href = editorLink(s.fullPath, line);
    if ((floor?.id ?? "") === this.reported) return;
    this.reported = floor?.id ?? "";
    this.readingFloor = floor;
    this.markFloor();
    this.options.reading(s.type, floor, line, false, placed);
  }

  private markFloor(): void {
    for (const [id, b] of this.floorButtons) {
      b.classList.toggle("current", id === this.readingFloor?.id);
      if (id === this.readingFloor?.id) b.setAttribute("aria-current", "true");
      else b.removeAttribute("aria-current");
    }
    this.railKeys.follow(this.readingFloor?.id ?? null);
    const b = this.readingFloor ? this.floorButtons.get(this.readingFloor.id) : undefined;
    b?.scrollIntoView({ block: "nearest" });
    this.renderRelations();
  }

  /** Whether the type shown has any measured complexity: then "–" stands for one that is not known. */
  private measured = false;

  /** The facts bar for the member being read; its rows stay the same for every member of the type. */
  private renderFacts(): void {
    const box = this.factsBox;
    box.textContent = "";
    const rows = this.factRows;
    const s = this.source;
    box.hidden = !s?.type || !(rows.signature || rows.summary || rows.facts);
    if (box.hidden || !s?.type) return;
    const floor = this.readingFloor;
    const own = s.type;
    if (rows.signature) {
      const text = floor ? (floor.facts?.signature ?? memberTitle(floor)) : "";
      box.append(h(this.doc, "div", { cls: "row sig", text, title: text }));
    }
    if (rows.summary) {
      const text = floor?.facts?.summary ?? "";
      box.append(h(this.doc, "div", { cls: "row summary", text, title: text }));
    }
    if (rows.facts) {
      const row = h(this.doc, "div", { cls: "row facts" });
      if (floor) {
        const parts: { text: string; title: string; cls?: string }[] = [];
        const cc = complexityText(floor, this.measured);
        if (cc) parts.push({ text: cc, title: complexityTitle() });
        const test = memberTestText(floor.facts?.testReach);
        if (test) parts.push({ text: test, title: memberTestTitle(), cls: `test t-${floor.facts!.testReach!.state}` });
        const signs = memberSignsText(floor);
        if (signs) parts.push({ text: signs, title: signs, cls: "signs" });
        const lives = livesWithTypeText(floor);
        if (lives) parts.push({ text: lives.text, title: lives.title });
        for (const p of parts) row.append(h(this.doc, "span", { cls: `fact${p.cls ? ` ${p.cls}` : ""}`, text: p.text, title: p.title }));
        for (const g of kinGroups(floor)) {
          row.append(h(this.doc, "span", { cls: "label", text: g.label }));
          for (const ref of g.refs) {
            const b = button(this.doc, kinLabel(ref, own), () => this.options.openKin?.(ref), { title: `${ref.owner}.${ref.name}` });
            b.prepend(h(this.doc, "span", memberKindMark(ref)));
            row.append(b);
          }
          if (g.more) row.append(h(this.doc, "span", { cls: "muted", text: g.more }));
        }
      }
      box.append(row);
    }
  }

  private renderRelations(): void {
    this.renderFacts();
    const s = this.source;
    const floor = this.readingFloor;
    this.links.textContent = "";
    if (!s?.type) {
      this.links.hidden = true;
      return;
    }
    if (!floor) {
      // Keep the bar (and the room it takes) once the model is known to have relations: hiding it would resize the
      // text, move the reading line and could bring the member back, back and forth.
      this.links.hidden = !this.relationsKnown;
      if (this.relationsKnown) this.links.append(h(this.doc, "div", { cls: "row muted", text: m("relationsLabel") }), h(this.doc, "div", { cls: "row" }));
      return;
    }
    const r = this.options.relations(floor.id);
    if (r === null) {
      this.options.needRelations(floor.id);
      // Keep the room while they load, so the text does not jump; hidden as long as none are known.
      this.links.hidden = !this.relationsKnown;
      if (this.relationsKnown) this.links.append(h(this.doc, "div", { cls: "row muted", text: m("relationsLoading") }), h(this.doc, "div", { cls: "row" }));
      return;
    }
    this.relationsKnown = r.known;
    const bar = relationsBar(r, s.type);
    this.links.hidden = bar === null;
    if (!bar) return;
    // One row per side, as before: a bar that changed its height would move the reading line. Each group of the side
    // is a part of the row with its count in its label ("Calls 4", "Uses 3"); chips that do not fit are cut off at
    // the right of their part, so the label of the next group stays in view.
    const side = (incoming: boolean, groups: RelationGroup[]) => {
      const row = h(this.doc, "div", { cls: "row" });
      if (groups.length === 0) row.append(h(this.doc, "span", { cls: "label", text: relationSideLabel(incoming) }), h(this.doc, "span", { cls: "muted", text: m("noneKnown") }));
      for (const g of groups) {
        const part = h(this.doc, "span", { cls: `group g-${g.group}` }, h(this.doc, "span", { cls: "label", text: relationGroupLabel(g, incoming) }));
        for (const c of g.chips) {
          const b = button(this.doc, c.label, () => this.options.openRelated(c.relation), { cls: c.relation.uncertain ? "uncertain" : "", title: c.title });
          b.prepend(h(this.doc, "span", memberKindMark(c.relation)));
          part.append(b);
        }
        row.append(part);
      }
      return row;
    };
    this.links.append(side(true, bar.callers), side(false, bar.callees));
  }

  // --- search, copy ------------------------------------------------------------------------------------------

  private search(jump = true): void {
    const before = new Set(this.matches.map((m) => m.row));
    this.matches = findMatches(this.lines, this.find.value);
    const s = this.source;
    const top = s ? readingLine(this.scroller.scrollTop, 0, this.rowHeight, 0, this.lines.length) : 0;
    this.currentMatch = jump ? stepMatch(this.matches, -1, 1, top) : -1;
    for (const m of this.matches) before.add(m.row);
    for (const row of before) this.renderRow(row);
    this.showCount();
    if (jump) this.reveal();
  }

  private step(direction: 1 | -1): void {
    if (this.matches.length === 0) return;
    const previous = this.matches[this.currentMatch]?.row;
    this.currentMatch = stepMatch(this.matches, this.currentMatch, direction);
    if (previous !== undefined) this.renderRow(previous);
    this.renderRow(this.matches[this.currentMatch]!.row);
    this.showCount();
    this.reveal();
  }

  private showCount(): void {
    const n = this.matches.length;
    this.findCount.textContent = this.find.value === "" ? "" : n === 0 ? m("noMatch") : this.currentMatch < 0 ? String(n) : `${this.currentMatch + 1} / ${n}`;
  }

  private reveal(): void {
    const m = this.matches[this.currentMatch];
    const s = this.source;
    if (!m || !s) return;
    this.openLine = null;
    this.scroller.scrollTo({ top: scrollTopFor(s.startLine + m.row, this.scroller.clientHeight, this.rowHeight, s.startLine) });
  }

  private async copy(): Promise<void> {
    const s = this.source;
    if (!s) return;
    const hl = this.highlightRange;
    const text = hl ? this.lines.slice(Math.max(0, hl.start - s.startLine), hl.end - s.startLine + 1).join("\n") : s.text;
    await this.clipboard(text, hl ? m("copiedLines", { from: hl.start, to: hl.end }) : m("copiedAll"));
  }

  private async copyLocation(): Promise<void> {
    await this.clipboard(this.location.textContent ?? "", m("copiedLocation"));
  }

  private async clipboard(text: string, done: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      this.options.say(done);
    } catch {
      this.options.say(m("copyFailed"));
    }
  }

  // --- width ---------------------------------------------------------------------------------------------------

  private dragWidth(grip: HTMLElement): void {
    const key = "codecivitas.codeWidth";
    const style = this.doc.documentElement.style;
    const stored = Number(globalThis.localStorage?.getItem(key));
    if (stored > 0) style.setProperty("--code-width", `${stored}px`);
    grip.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      grip.setPointerCapture(e.pointerId);
      const right = this.root.getBoundingClientRect().right;
      const move = (m: PointerEvent) => {
        const width = Math.round(Math.max(360, Math.min(right - 120, right - m.clientX)));
        style.setProperty("--code-width", `${width}px`);
        this.options.resized?.();
        this.updateAnchor();
      };
      // The drag ends with the button, and also when the browser takes the pointer (a touch turned into a scroll, a
      // pen out of range): the listeners go either way, and the width reached so far is kept.
      const up = () => {
        grip.removeEventListener("pointermove", move);
        grip.removeEventListener("pointerup", up);
        grip.removeEventListener("pointercancel", up);
        grip.removeEventListener("lostpointercapture", up);
        const width = parseInt(style.getPropertyValue("--code-width"), 10);
        if (width > 0) globalThis.localStorage?.setItem(key, String(width));
      };
      grip.addEventListener("pointermove", move);
      grip.addEventListener("pointerup", up);
      grip.addEventListener("pointercancel", up);
      grip.addEventListener("lostpointercapture", up);
    });
    // The keys (V9d): from the least width to what leaves the city its room beside the code, as the window lays it out
    // (`--city-w` is the city beside the column now).
    widthSplitter(grip, {
      name: "code",
      controls: this.root.id || "code",
      pane: "after",
      range: () => {
        const now = Math.round(this.root.getBoundingClientRect().width);
        const city = parseFloat(style.getPropertyValue("--city-w")) || 0;
        return { now, ...codeWidthRange(city + now) };
      },
      set: (width) => {
        style.setProperty("--code-width", `${width}px`);
        this.options.resized?.();
        this.updateAnchor();
        globalThis.localStorage?.setItem(key, String(width));
      },
    });
  }
}
