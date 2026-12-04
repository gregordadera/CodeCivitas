/**
 * The panel Structure as DOM: a filter field with its switches, the choice of the view, and the
 * tree itself as a virtual list (only the rows in view exist, so a solution with thousands of types stays fluent).
 * The logic is in `structure-tree.ts`; what a pick does is decided by the window through `StructureHooks`.
 *
 * Drawn as Visual Studio's Solution Explorer draws a solution: a narrow bar of symbol buttons and
 * the search field at the top; rows with a grey chevron, a 16 px symbol per kind with the mark of access over it
 * (`structure-look.ts`, `structure-icons.ts`), members written as declarations; the selection a flat fill over the
 * whole width with a narrow bar on the left, stronger while the tree has the focus. No frame around the tree or a row.
 *
 * ARIA tree pattern with `aria-activedescendant`: the tree keeps the focus, the active row is named by its ID. Rows are
 * flat with `aria-level`, `aria-setsize`, `aria-posinset`, `aria-expanded` and `aria-selected`, so a screen reader
 * hears the place in the tree although only a few rows exist at a time. Keys the tree handles never reach the city
 * (the arrows drive it, letters are its shortcuts).
 *
 * Model names are set with `textContent` only.
 */

import { NodeKind, type Access } from "@codecivitas/core";
import { messages } from "../i18n/i18n.js";
import { h } from "./dom.js";
import { KIND_NAMES } from "./places.js";
import { iconStyleSheet, TOOL_ICONS, type Shape, type ToolIcon } from "./structure-icons.js";
import { accessMark, entryIcon, type TypeIcon } from "./structure-look.js";
import {
  findByPrefix,
  scrollToShow,
  StructureTree,
  treeKey,
  TypeAhead,
  virtualWindow,
  type EntryKind,
  type TreeEntry,
  type TreeRow,
  type TreeSource,
} from "./structure-tree.js";

const m = messages("structure", {
  tree: { en: "Structure of the solution", de: "Struktur der Solution" },
  filter: { en: "Search Structure (Ctrl+;)", de: "Struktur durchsuchen (Strg+ü)" },
  filterLabel: { en: "Search the structure by name", de: "Struktur nach Namen durchsuchen" },
  views: { en: "Order of the tree", de: "Ordnung des Baums" },
  tools: { en: "Tools of the structure", de: "Werkzeuge der Struktur" },
  collapseAll: { en: "Collapse all", de: "Alle zuklappen" },
  showSelection: { en: "Show the selection in the tree", de: "Auswahl im Baum zeigen" },
  showSelectionNone: { en: "Show the selection in the tree (nothing is selected in the city)", de: "Auswahl im Baum zeigen (in der Stadt ist nichts ausgewählt)" },
  solution: {
    en: { one: 'Solution "{name}" ({loaded} of {count} project)', other: 'Solution "{name}" ({loaded} of {count} projects)' },
    de: { one: 'Projektmappe "{name}" ({loaded} von {count} Projekt)', other: 'Projektmappe "{name}" ({loaded} von {count} Projekten)' },
  },
  onlyLens: { en: "Only what the lens shows", de: "Nur was die Linse zeigt" },
  onlyLensHint: { en: "Leaves out the types the lens dims or hides.", de: "Lässt die Typen weg, die die Linse abblendet oder ausblendet." },
  onlyLensNone: { en: "The lens on screen dims nothing: every type is shown.", de: "Die Linse blendet nichts ab: Jeder Typ wird gezeigt." },
  onlyChanged: { en: "Only changed", de: "Nur geänderte" },
  onlyChangedHint: { en: "Only the types changed since the previous analysis.", de: "Nur die Typen, die sich seit der vorigen Analyse geändert haben." },
  onlyChangedNone: { en: "No comparison with a previous analysis yet.", de: "Noch kein Vergleich mit einer vorigen Analyse." },
  matches: { en: { one: "{count} match", other: "{count} matches" }, de: { one: "{count} Treffer", other: "{count} Treffer" } },
  nothing: { en: "Nothing matches the filter.", de: "Nichts passt zum Filter." },
  noCity: { en: "The structure follows once the city stands.", de: "Die Struktur folgt, sobald die Stadt steht." },
  loading: { en: "loading…", de: "lädt …" },
  folder: { en: "folder", de: "Ordner" },
  file: { en: "file", de: "Datei" },
  member: { en: "member", de: "Member" },
  rowLabel: { en: "{name}, {what}", de: "{name}, {what}" },
  hint: {
    en: "Click: select and fly there. Ctrl+click: add to the selection. Double click on a type or a file: its code. A member: its floor and its code. Right click: actions.",
    de: "Klick: auswählen und hinfliegen. Strg+Klick: zur Auswahl hinzufügen. Doppelklick auf einen Typ oder eine Datei: der Code. Ein Member: seine Etage und sein Code. Rechtsklick: Aktionen.",
  },
  parts: { en: "{at}/{of} files", de: "{at}/{of} Dateien" },
  partsLong: { en: "partial: file {at} of {of}", de: "partiell: Datei {at} von {of}" },
  generated: { en: "generated", de: "generiert" },
  markup: { en: "markup", de: "Markup" },
  noTypes: { en: "no types", de: "keine Typen" },
  reading: { en: "being read", de: "wird gelesen" },
});

/** The words of a file's flags (`FileTreeFlag`): generated, markup, no types. */
export function fileFlagWords(flags: number | undefined): string[] {
  if (!flags) return [];
  const out: string[] = [];
  if (flags & 1) out.push(m("generated"));
  if (flags & 2) out.push(m("markup"));
  if (flags & 4) out.push(m("noTypes"));
  return out;
}

/** Height of one row in CSS pixels; also the smallest target size (24 px). */
export const ROW_HEIGHT = 24;
/** Indent per level, as in the Solution Explorer, and the room before the first level. */
export const INDENT = 16;
const INDENT_START = 2;

/** A word for what an entry is: "namespace", "type", "folder". */
export function kindWord(kind: EntryKind): string {
  switch (kind) {
    case "land":
      return KIND_NAMES[NodeKind.Land];
    case "region":
      return KIND_NAMES[NodeKind.Region];
    case "city":
      return KIND_NAMES[NodeKind.City];
    case "district":
      return KIND_NAMES[NodeKind.District];
    case "building":
      return KIND_NAMES[NodeKind.Building];
    case "folder":
      return m("folder");
    case "file":
      return m("file");
    case "member":
      return m("member");
  }
}

/** The small dot of a row: the colour the lens gives the place, never alone (its word goes into title and name). */
export interface RowDot {
  color: string;
  /** Dimmed or hidden by the lens: drawn as a ring. */
  faint: boolean;
  /** What the colour says, e.g. "high (above 20)", "changed". */
  word: string;
}

export interface StructureSwitch {
  /** The data are there (the lens dims something, there is a comparison). */
  available: boolean;
  /** Which entries the switch keeps while on. */
  keep: (entry: TreeEntry) => boolean;
  /** Changes whenever `keep` would answer differently. */
  version: string;
}

export interface StructureView {
  id: string;
  label: string;
  title?: string;
}

/** What the window gives the panel. Cheap to build: the panel compares versions and does nothing when they are the same. */
export interface StructureInput {
  source: TreeSource | null;
  /** Model IDs of the selected places, in the order they were added. */
  selected: readonly string[];
  /** The dot of an entry, or null for none. */
  dot: (entry: TreeEntry) => RowDot | null;
  /** The count at a folder ("3 changed"), or null. */
  count: (entry: TreeEntry) => string | null;
  /** Changes whenever dots or counts would answer differently (a new lens paint). */
  paintVersion: string;
  onlyLens: StructureSwitch;
  onlyChanged: StructureSwitch;
  /** The orders of the tree: by namespace, by folders. */
  views: readonly StructureView[];
  view: string;
  /** Said instead of the tree while there is no source: the view is loading, or why it cannot be shown. */
  message?: string | null;
  /** Said beside the matches while a name is typed (members are filtered only where they are loaded). */
  filterNote?: string | null;
  /** The member being read in the code panel, with its type: its row is marked where the type is open. */
  reading?: { type: string; member: string } | null;
  /** The words of a member's kind and access ("public method"). */
  memberWords?: (member: NonNullable<TreeEntry["member"]>) => string;
  /**
   * A type entry's symbol, its access (null: not known yet) and the word of its kind ("class"; null: not known), from
   * the type's details when they are there, else from its roof.
   */
  typeLook?: (entry: TreeEntry) => { icon: TypeIcon; access: Access | null; word: string | null };
  /** The projects of the solution for its row: `Solution "Sample" (12 of 13 projects)`, analysed of all. */
  projects?: { loaded: number; total: number } | null;
  /** The words of an access level ("private"), for the names of rows. */
  accessWords?: (access: Access) => string;
}

/** Ctrl+; as in Visual Studio; on a German keyboard the same key writes "ü" (Strg+ü). */
export function isSearchKey(e: { key: string; ctrlKey: boolean; metaKey?: boolean; altKey: boolean }): boolean {
  return (e.ctrlKey || e.metaKey === true) && !e.altKey && (e.key === ";" || e.key === "ü" || e.key === "Ü");
}

/** `Solution "Sample" (13 of 13 projects)`, as the top row of Visual Studio's Solution Explorer reads. */
export function solutionText(name: string, projects: { loaded: number; total: number }): string {
  return m("solution", { name, loaded: projects.loaded, count: projects.total });
}

const SVG = "http://www.w3.org/2000/svg";

/** An SVG symbol of static shapes (never model data): the buttons of the bar. */
function svgOf(doc: Document, shapes: readonly Shape[], cls: string): SVGSVGElement {
  const svg = doc.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", "16");
  svg.setAttribute("height", "16");
  svg.setAttribute("class", cls);
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  for (const s of shapes) {
    const el = doc.createElementNS(SVG, s.el);
    for (const [k, v] of Object.entries(s.a)) el.setAttribute(k, String(v));
    if (!s.c.includes("f-")) el.setAttribute("fill", "none");
    el.setAttribute("class", s.c);
    svg.append(el);
  }
  return svg;
}

/**
 * The symbols of the rows come from the stylesheet (`iconStyleSheet`): written once per document into its head, so a
 * row carries only classes (`ic-class ac-private`), as cheap to write anew as the rows before symbols.
 */
const styled = new WeakSet<Document>();
function styleIcons(doc: Document): void {
  if (styled.has(doc)) return;
  styled.add(doc);
  const style = doc.createElement("style");
  style.dataset.structureIcons = "";
  style.textContent = iconStyleSheet();
  (doc.head ?? doc.documentElement).append(style);
}

export interface StructureHooks {
  /** Click, Enter (`fly`), Space (no flight), Ctrl+click or Ctrl+Space (`toggle`). `entry`: the row picked. */
  select(target: string, how: { fly: boolean; toggle: boolean }, entry: TreeEntry): void;
  /** Double click on an entry: a type opens its code, a file the code of its first type, a member its place. */
  open(target: string, entry: TreeEntry): void;
  /** Double click on a file: opens its code; false when it has no type, then it opens or closes. */
  openFile?(entry: TreeEntry): boolean;
  /**
   * The pointer over an entry (null: left the tree, or the panel closed): the city marks the place strongly, the
   * camera stays.
   */
  hover(target: string | null): void;
  /** Right click, the context menu key or Shift+F10 on an entry. */
  menu(target: string, anchor: HTMLElement, entry: TreeEntry): void;
  /** Another order of the tree was chosen. */
  view?(id: string): void;
}

export class StructurePanel {
  readonly root: HTMLElement;
  readonly tree = new StructureTree();
  private readonly field: HTMLInputElement;
  private readonly lensSwitch: HTMLButtonElement;
  private readonly changedSwitch: HTMLButtonElement;
  private readonly collapseButton: HTMLButtonElement;
  private readonly showButton: HTMLButtonElement;
  private readonly viewsBox: HTMLElement;
  private readonly status: HTMLElement;
  private readonly box: HTMLElement;
  private readonly spacer: HTMLElement;
  private readonly empty: HTMLElement;
  private input: StructureInput | null = null;
  private onlyLens = false;
  private onlyChanged = false;
  private active: string | null = null;
  private selected = new Set<string>();
  private selectedKey = "";
  private drawnFor = "";
  /** What the rows in the list were written for; rows of the same stay on a scroll step. */
  private rowsFor = "";
  private hovered: string | null = null;
  /**
   * The keys lead: the active row points at its place in the city, as the pointer does over a row. Starts with a key
   * that moves through the tree; ends when the pointer moves over the tree again or the focus leaves it. Rows that
   * scroll under a resting pointer do not take it over.
   */
  private keysLead = false;
  private readonly typeAhead = new TypeAhead();
  private filterTimer: ReturnType<typeof setTimeout> | undefined;
  private scrollQueued = false;
  private viewsFor = "";
  /** The selection arrived while the panel was closed: it is revealed when the panel shows again. */
  private revealPending: string | null = null;
  private readingFor = "";
  private readingPending = false;

  constructor(
    private readonly doc: Document,
    private readonly hooks: StructureHooks,
  ) {
    this.root = h(doc, "div", { cls: "structure" });
    // The bar of symbol buttons over the search field, as in the Solution Explorer: the order of the tree, collapse
    // all, show the selection, and the two switches of what is shown.
    this.viewsBox = h(doc, "div", { cls: "structure-views", attrs: { role: "group", "aria-label": m("views") } });
    this.field = h(doc, "input", { cls: "structure-filter", attrs: { type: "search", placeholder: m("filter"), "aria-label": m("filterLabel"), "aria-controls": "structure-tree", "aria-keyshortcuts": "Control+;", autocomplete: "off", spellcheck: "false" } });
    this.collapseButton = this.tool("collapseAll", m("collapseAll"), null, () => this.collapseAll());
    this.showButton = this.tool("showSelection", m("showSelection"), null, () => this.showSelection());
    this.lensSwitch = this.tool("onlyLens", m("onlyLens"), false, () => this.flip("lens"));
    this.changedSwitch = this.tool("onlyChanged", m("onlyChanged"), false, () => this.flip("changed"));
    this.status = h(doc, "div", { cls: "muted structure-status", attrs: { role: "status", "aria-live": "polite" } });
    this.box = h(doc, "div", {
      cls: "structure-tree",
      title: m("hint"),
      attrs: { id: "structure-tree", role: "tree", tabindex: "0", "aria-label": m("tree"), "aria-multiselectable": "true" },
    });
    this.spacer = h(doc, "div", { cls: "structure-rows", attrs: { role: "none" } });
    this.box.append(this.spacer);
    this.empty = h(doc, "p", { cls: "muted structure-empty" });
    const sep = () => h(doc, "span", { cls: "sep", attrs: { "aria-hidden": "true" } });
    const bar = h(doc, "div", { cls: "structure-toolbar", attrs: { role: "toolbar", "aria-label": m("tools") } }, this.viewsBox, sep(), this.collapseButton, this.showButton, sep(), this.lensSwitch, this.changedSwitch);
    this.root.append(bar, this.field, this.status, this.box, this.empty);
    styleIcons(doc);
    // Ctrl+; (Ctrl+ü on a German keyboard, as in Visual Studio) from anywhere in the panel: into the search field.
    this.root.addEventListener("keydown", (e) => {
      if (isSearchKey(e)) {
        e.preventDefault();
        e.stopPropagation();
        this.focusFilter();
      }
    });

    this.field.addEventListener("input", () => {
      clearTimeout(this.filterTimer);
      // A large solution filters a moment after the last key, not on every one.
      this.filterTimer = setTimeout(() => this.applyFilter(), 120);
    });
    this.field.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        this.applyFilter();
        this.focusTree();
        this.pointActive();
      } else if (e.key === "Enter") {
        // Enter in the field takes the first match.
        e.preventDefault();
        this.applyFilter();
        const rows = this.tree.rows();
        const first = rows.findIndex((r) => r.match);
        if (first >= 0) {
          this.setActive(first);
          this.focusTree();
          this.pointActive();
        }
      } else if (e.key === "Escape" && this.field.value !== "") {
        e.preventDefault();
        e.stopPropagation();
        this.field.value = "";
        this.applyFilter();
      }
    });
    this.box.addEventListener("keydown", (e) => this.onKey(e));
    // Focus and blur only mark rows: rows written anew between pointer down and up would swallow the click.
    this.box.addEventListener("focus", () => {
      if (this.active === null || this.tree.indexOf(this.active) < 0) {
        const rows = this.tree.rows();
        const sel = rows.findIndex((r) => this.isSelected(r));
        const row = rows[sel >= 0 ? sel : 0];
        if (row) this.active = row.key;
      }
      this.markActive();
    });
    this.box.addEventListener("blur", () => {
      this.markActive();
      if (this.keysLead) {
        this.keysLead = false;
        this.hover(null);
      }
    });
    this.box.addEventListener("scroll", () => {
      if (this.scrollQueued) return;
      this.scrollQueued = true;
      const raf = this.doc.defaultView?.requestAnimationFrame ?? ((f: FrameRequestCallback) => setTimeout(() => f(0), 16));
      raf(() => {
        this.scrollQueued = false;
        this.draw(false);
      });
    });
    this.box.addEventListener("click", (e) => {
      const row = this.rowAt(e.target);
      if (!row) return;
      const at = this.tree.indexOf(row.key);
      this.setActive(at);
      this.focusTree();
      // The arrow before the name opens and closes only.
      if ((e.target as Element).closest(".twisty") && row.open !== null) {
        this.tree.toggle(row.key);
        this.draw(true);
        return;
      }
      this.pick(row, { fly: !(e.ctrlKey || e.metaKey), toggle: e.ctrlKey || e.metaKey });
    });
    this.box.addEventListener("dblclick", (e) => {
      const row = this.rowAt(e.target);
      if (!row || (e.target as Element).closest(".twisty") || e.ctrlKey || e.metaKey) return;
      if (row.entry.target !== null && (row.entry.kind === "building" || row.entry.kind === "member")) this.hooks.open(row.entry.target, row.entry);
      else if (row.entry.kind === "file" && this.hooks.openFile?.(row.entry)) return;
      else if (row.open !== null) {
        this.tree.toggle(row.key);
        this.draw(true);
      }
    });
    this.box.addEventListener("contextmenu", (e) => {
      const row = this.rowAt(e.target);
      if (!row || row.entry.target === null) return;
      e.preventDefault();
      this.setActive(this.tree.indexOf(row.key));
      this.focusTree();
      const el = this.rowElement(row.key);
      if (el) this.hooks.menu(row.entry.target, el, row.entry);
    });
    this.box.addEventListener("pointerover", (e) => {
      if (this.keysLead) return;
      const row = this.rowAt(e.target);
      // A member lights up its building.
      this.hover(row ? (row.entry.owner ?? row.entry.target) : null);
    });
    // A pointer that really moves takes the lead back from the keys.
    this.box.addEventListener("pointermove", (e) => {
      if (!this.keysLead || (e.movementX === 0 && e.movementY === 0)) return;
      this.keysLead = false;
      const row = this.rowAt(e.target);
      this.hover(row ? (row.entry.owner ?? row.entry.target) : null);
    });
    this.box.addEventListener("pointerleave", () => {
      if (!this.keysLead) this.hover(null);
    });
  }

  /** Feeds the panel; cheap when nothing changed. `shown`: the panel is open, so the rows are drawn. */
  update(input: StructureInput, shown: boolean): void {
    this.input = input;
    const newSource = input.source !== this.tree.source;
    this.tree.setSource(input.source);
    this.renderViews(input);
    this.renderSwitches(input);
    this.applyFilter(false);
    // The selection of the city, from wherever it came (a click, the search, the path bar, the agent, a tour).
    const key = input.selected.join("\n");
    if (key !== this.selectedKey) {
      const added = input.selected.filter((t) => !this.selected.has(t));
      this.selected = new Set(input.selected);
      this.selectedKey = key;
      const target = added[added.length - 1] ?? null;
      if (target !== null) this.revealPending = target;
      this.drawnFor = "";
    } else if (newSource && input.source && input.selected.length > 0) {
      // Another view, or one that just arrived (the folders load later than the selection): it opens down to it too.
      this.revealPending = input.selected[input.selected.length - 1]!;
    }
    const reading = input.reading ? `${input.reading.type}\n${input.reading.member}` : "";
    if (reading !== this.readingFor) {
      this.readingFor = reading;
      this.readingPending = reading !== "";
      this.drawnFor = "";
    }
    if (!shown) return;
    if (this.revealPending !== null) {
      const target = this.revealPending;
      this.revealPending = null;
      // A partial type: its entries in its other files open too (they are marked as well), the first one is active.
      const at = this.tree.reveal(target, 8);
      if (at >= 0) this.setActive(at);
    }
    // The floor being read: where its type is open, its member comes into view (the tree does not open for it).
    if (this.readingPending) {
      const at = this.readingRow();
      if (at >= 0) {
        this.readingPending = false;
        this.setActive(at);
      }
    }
    this.draw(false);
  }

  /** The row of the member being read among those shown, or -1. */
  private readingRow(): number {
    const r = this.input?.reading;
    const src = this.tree.source;
    if (!r || !src) return -1;
    for (const k of src.entriesOf(r.type)) {
      for (const c of (this.tree.isOpen(k) ? src.children(k) : null) ?? []) {
        if (src.entry(c)?.target === r.member) return this.tree.indexOf(c);
      }
    }
    return -1;
  }

  private isReading(row: TreeRow): boolean {
    const r = this.input?.reading;
    return !!r && row.entry.kind === "member" && row.entry.target === r.member && row.entry.owner === r.type;
  }

  /** A row is selected when the place it stands for is (a folded namespace is selected through its project). */
  private isSelected(row: TreeRow): boolean {
    const src = this.tree.source;
    if (!src || this.selected.size === 0) return false;
    if (row.entry.target !== null && this.selected.has(row.entry.target)) return true;
    for (const t of this.selected) if (src.entriesOf(t)[0] === row.key) return true;
    return false;
  }

  /** The row drawn now for a place of the city (rows are written anew when the selection changes), or null. */
  rowOf(target: string): HTMLElement | null {
    const key = this.tree.source?.entriesOf(target)[0];
    return key === undefined ? null : this.rowElement(key);
  }

  /**
   * The window speaks another language: the names, the placeholder and the hints set once are set anew, and the bar,
   * the status and the rows are written again with the next `update`.
   */
  relabel(): void {
    this.viewsBox.setAttribute("aria-label", m("views"));
    this.field.placeholder = m("filter");
    this.field.setAttribute("aria-label", m("filterLabel"));
    this.root.querySelector(".structure-toolbar")?.setAttribute("aria-label", m("tools"));
    for (const [b, label] of [[this.collapseButton, m("collapseAll")], [this.showButton, m("showSelection")], [this.lensSwitch, m("onlyLens")], [this.changedSwitch, m("onlyChanged")]] as const) {
      b.setAttribute("aria-label", label);
      b.title = label;
    }
    this.box.title = m("hint");
    this.box.setAttribute("aria-label", m("tree"));
    this.viewsFor = "";
    this.drawnFor = "";
    this.rowsFor = "";
  }

  /** Puts the focus into the tree, on the active row. */
  focusTree(): void {
    if (this.doc.activeElement !== this.box) this.box.focus({ preventScroll: true });
  }

  /** Puts the focus into the search field (Ctrl+;), its text selected. */
  focusFilter(): void {
    this.field.focus({ preventScroll: true });
    this.field.select();
  }

  /**
   * A symbol button of the bar. `pressed`: a switch (`aria-pressed`), null for an action. Its name is its `title` and
   * `aria-label`; the symbol is static SVG.
   */
  private tool(icon: ToolIcon, label: string, pressed: boolean | null, onClick: () => void): HTMLButtonElement {
    const attrs: Record<string, string> = { type: "button", "aria-label": label };
    if (pressed !== null) attrs["aria-pressed"] = String(pressed);
    const b = h(this.doc, "button", { cls: "tool", title: label, attrs });
    b.append(svgOf(this.doc, TOOL_ICONS[icon], "icon"));
    b.addEventListener("click", onClick);
    return b;
  }

  /** "Collapse all": the solution shows its projects; the active row moves up to the entry it was folded into. */
  private collapseAll(): void {
    const src = this.tree.source;
    if (!src) return;
    let key = this.active;
    this.tree.collapseAll();
    // The active row went into a closed entry: its nearest shown ancestor takes over.
    while (key !== null && this.tree.indexOf(key) < 0) key = src.parent(key);
    this.active = key;
    this.box.scrollTop = 0;
    if (key !== null) this.setActive(this.tree.indexOf(key));
    this.draw(true);
  }

  /** "Show the selection in the tree": opens down to the place selected last in the city, makes it active, shows it. */
  private showSelection(): void {
    const target = this.input?.selected[this.input.selected.length - 1];
    if (target === undefined) return;
    const at = this.tree.reveal(target, 8);
    if (at >= 0) {
      this.setActive(at);
      this.draw(true);
    }
    this.focusTree();
  }

  private flip(which: "lens" | "changed"): void {
    if (which === "lens") this.onlyLens = !this.onlyLens;
    else this.onlyChanged = !this.onlyChanged;
    if (this.input) this.renderSwitches(this.input);
    this.applyFilter();
  }

  private renderViews(input: StructureInput): void {
    const key = `${input.view}|${input.views.map((v) => `${v.id}:${v.label}`).join("|")}`;
    if (key === this.viewsFor) return;
    this.viewsFor = key;
    this.viewsBox.textContent = "";
    // Two symbol buttons, one pressed: the order shown now. A view without a symbol of its own takes the namespace's.
    for (const v of input.views) {
      const b = this.tool(v.id === "folder" ? "viewFolder" : "viewNamespace", v.label, v.id === input.view, () => this.hooks.view?.(v.id));
      if (v.title) b.title = `${v.label}: ${v.title}`;
      this.viewsBox.append(b);
    }
  }

  private renderSwitches(input: StructureInput): void {
    const set = (b: HTMLButtonElement, on: boolean, sw: StructureSwitch, label: string, hint: string, none: string) => {
      b.disabled = !sw.available;
      b.setAttribute("aria-pressed", String(on && sw.available));
      b.title = `${label}: ${sw.available ? hint : none}`;
    };
    set(this.lensSwitch, this.onlyLens, input.onlyLens, m("onlyLens"), m("onlyLensHint"), m("onlyLensNone"));
    set(this.changedSwitch, this.onlyChanged, input.onlyChanged, m("onlyChanged"), m("onlyChangedHint"), m("onlyChangedNone"));
    const none = input.selected.length === 0;
    this.showButton.disabled = none || !input.source;
    this.showButton.title = none ? m("showSelectionNone") : m("showSelection");
    this.collapseButton.disabled = !input.source;
  }

  /** Hands the filter to the tree; `draw`: draw at once (typed), else the caller draws. */
  private applyFilter(draw = true): void {
    const input = this.input;
    const lens = this.onlyLens && input?.onlyLens.available ? input.onlyLens : null;
    const changed = this.onlyChanged && input?.onlyChanged.available ? input.onlyChanged : null;
    const keep = lens && changed ? (e: TreeEntry) => lens.keep(e) && changed.keep(e) : (lens?.keep ?? changed?.keep ?? null);
    const changedRows = this.tree.setFilter({ text: this.field.value, keep, version: `${lens?.version ?? ""}|${changed?.version ?? ""}` });
    if (changedRows) {
      this.drawnFor = "";
      // The active row may be filtered away: the first match takes over.
      if (this.active !== null && this.tree.indexOf(this.active) < 0) this.active = null;
      if (draw) this.draw(false);
    }
  }

  private onKey(e: KeyboardEvent): void {
    // Tab, F6 and Esc belong to the window; so do shortcuts with Ctrl, Alt or Cmd (search, history).
    const passes = e.key === "Tab" || e.key === "F6" || e.key === "Escape" || e.metaKey || e.altKey || (e.ctrlKey && e.key !== " ");
    if (passes) return;
    // Everything else stays in the tree: the arrows and letters must not drive the city or switch a lens.
    e.stopPropagation();
    const rows = this.tree.rows();
    const at = this.active === null ? -1 : this.tree.indexOf(this.active);
    const page = Math.max(1, Math.floor(this.box.clientHeight / ROW_HEIGHT) - 1);
    const cmd = treeKey({ key: e.key, ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey }, rows, at, page);
    if (!cmd) return;
    e.preventDefault();
    if ("focus" in cmd) this.setActive(cmd.focus);
    else if ("open" in cmd) {
      this.tree.setOpen(cmd.open, cmd.value);
      this.draw(true);
    } else if ("select" in cmd) {
      const row = rows[this.tree.indexOf(cmd.select)];
      if (row) this.pick(row, { fly: cmd.fly, toggle: cmd.toggle });
    } else if ("expandSiblings" in cmd) {
      this.tree.expandSiblings(cmd.expandSiblings);
      this.draw(true);
    } else if ("type" in cmd) {
      const prefix = this.typeAhead.feed(cmd.type, Date.now());
      const found = findByPrefix(rows, prefix, at);
      if (found >= 0) this.setActive(found);
    } else if ("menu" in cmd) {
      const row = rows[this.tree.indexOf(cmd.menu)];
      const el = this.rowElement(cmd.menu);
      if (row?.entry.target && el) this.hooks.menu(row.entry.target, el, row.entry);
    }
    if (!("menu" in cmd)) this.pointActive();
  }

  /** The keys take the lead: the active row points at its place (a member at its building, a folder at nothing). */
  private pointActive(): void {
    this.keysLead = true;
    const row = this.active === null ? undefined : this.tree.rows()[this.tree.indexOf(this.active)];
    this.hover(row ? (row.entry.owner ?? row.entry.target) : null);
  }

  private pick(row: TreeRow, how: { fly: boolean; toggle: boolean }): void {
    if (row.entry.target === null) {
      if (row.open !== null) {
        this.tree.toggle(row.key);
        this.draw(true);
      }
      return;
    }
    if (!how.toggle && row.entry.kind === "building" && row.open === false) {
      this.tree.setOpen(row.key, true);
      this.draw(true);
    }
    this.hooks.select(row.entry.target, how, row.entry);
  }

  /** Forgets the entry under the pointer (the panel closed): the city drops its mark. Nothing happens without one. */
  clearHover(): void {
    this.keysLead = false;
    this.hover(null);
  }

  private hover(target: string | null): void {
    if (target === this.hovered) return;
    this.hovered = target;
    this.hooks.hover(target);
  }

  /** Makes a row the active one and scrolls as little as needed to show it whole. */
  private setActive(index: number): void {
    const rows = this.tree.rows();
    const row = rows[index];
    if (!row) return;
    this.active = row.key;
    // The spacer first: the browser clamps a scroll position to the height the list had before rows were opened.
    this.spacer.style.height = `${rows.length * ROW_HEIGHT}px`;
    const top = scrollToShow(index, this.box.scrollTop, this.box.clientHeight, ROW_HEIGHT);
    if (top !== null && this.box.clientHeight > 0) this.box.scrollTop = top;
    this.draw(false);
  }

  private rowAt(target: EventTarget | null): TreeRow | null {
    const el = target instanceof Element ? target.closest<HTMLElement>("[role='treeitem']") : null;
    const at = el ? Number(el.dataset.row) : NaN;
    return Number.isInteger(at) ? (this.tree.rows()[at] ?? null) : null;
  }

  private rowElement(key: string): HTMLElement | null {
    const at = this.tree.indexOf(key);
    return at < 0 ? null : this.spacer.querySelector<HTMLElement>(`[data-row="${at}"]`);
  }

  /**
   * Draws the rows in view. `force`: also when the rows, the paint and the scroll window are the same (the active row
   * or the focus moved).
   */
  private draw(force: boolean): void {
    const input = this.input;
    const rows = this.tree.rows();
    const { start, end } = virtualWindow(this.box.scrollTop, this.box.clientHeight || 600, ROW_HEIGHT, rows.length);
    const key = `${this.tree.version}|${input?.paintVersion}|${start}:${end}`;
    if (!force && key === this.drawnFor) return this.markActive();
    this.drawnFor = key;
    const noCity = !input?.source;
    const nothing = !noCity && rows.length === 0;
    this.empty.hidden = !noCity && !nothing;
    this.empty.textContent = noCity ? (input?.message ?? m("noCity")) : nothing ? m("nothing") : "";
    // Members are searched by name only where they are loaded: said whenever a name is typed.
    const note = input?.filterNote && this.tree.filter !== "" ? ` · ${input.filterNote}` : "";
    this.status.textContent = this.tree.filtering && !noCity ? m("matches", { count: this.tree.matchCount }) + note : "";
    this.spacer.style.height = `${rows.length * ROW_HEIGHT}px`;
    // Rows that stay in view on a scroll step stay as they are: only the rows that come into view are
    // written. Anything else that changed (rows, paint, selection, the member being read, `force`) writes all anew.
    const base = `${this.tree.version}|${input?.paintVersion}|${this.selectedKey}|${this.readingFor}`;
    const keep = !force && base === this.rowsFor;
    this.rowsFor = base;
    const kept = new Map<number, HTMLElement>();
    if (keep) {
      for (const el of [...(this.spacer.children as HTMLCollectionOf<HTMLElement>)]) {
        const k = Number(el.dataset.row);
        if (k >= start && k < end) kept.set(k, el);
      }
    }
    this.spacer.textContent = "";
    for (let k = start; k < end; k++) this.spacer.append(kept.get(k) ?? this.rowNode(rows[k]!, k, input));
    this.markActive();
  }

  /** Marks the active row among those drawn and names it as the tree's active descendant; writes no row anew. */
  private markActive(): void {
    const focused = this.doc.activeElement === this.box;
    const at = this.active === null ? -1 : this.tree.indexOf(this.active);
    let activeId: string | null = null;
    for (const el of this.spacer.children as HTMLCollectionOf<HTMLElement>) {
      const on = Number(el.dataset.row) === at;
      el.classList.toggle("active", on);
      el.classList.toggle("focus", on && focused);
      if (on) activeId = el.id;
    }
    if (activeId) this.box.setAttribute("aria-activedescendant", activeId);
    else this.box.removeAttribute("aria-activedescendant");
    // With several rows selected the fill no longer says which one the keys are on: the active one shows its line.
    this.box.classList.toggle("multi", this.selected.size > 1);
  }

  private rowNode(row: TreeRow, k: number, input: StructureInput | null): HTMLElement {
    const doc = this.doc;
    const e = row.entry;
    const selected = this.isSelected(row);
    const reading = this.isReading(row);
    const attrs: Record<string, string> = {
      id: `structure-row-${k}`,
      role: "treeitem",
      "data-row": String(k),
      "aria-level": String(row.level),
      "aria-setsize": String(row.setsize),
      "aria-posinset": String(row.posinset),
      "aria-selected": String(selected),
    };
    if (row.open !== null) attrs["aria-expanded"] = String(row.open);
    if (row.loading) attrs["aria-busy"] = "true";
    const el = h(doc, "div", { cls: `row k-${e.kind}${selected ? " selected" : ""}${row.match ? " match" : ""}${reading ? " reading" : ""}`, attrs });
    el.style.top = `${k * ROW_HEIGHT}px`;
    el.style.paddingLeft = `${INDENT_START + (row.level - 1) * INDENT}px`;
    // The chevron: grey, pointing right, turned down while open (the stylesheet turns it). A leaf keeps its room.
    el.append(h(doc, "span", { cls: row.open === null ? "twisty" : row.open ? "twisty branch open" : "twisty branch", attrs: { "aria-hidden": "true" } }));
    // The symbol, with the mark of access over it: images of the stylesheet, classes only.
    const type = e.kind === "building" ? (input?.typeLook?.(e) ?? null) : null;
    const mark = accessMark(e.member?.access ?? type?.access ?? null);
    el.append(h(doc, "span", { cls: `icon ic-${entryIcon(e, row.open === true, type?.icon)}${mark ? ` ac-${mark}` : ""}`, attrs: { "aria-hidden": "true" } }));
    // The top row reads as in the Solution Explorer: Solution "Sample" (13 of 13 projects).
    const projects = e.kind === "land" && row.level === 1 ? (input?.projects ?? null) : null;
    const text = projects ? solutionText(e.label, projects) : (e.display ?? e.label);
    el.append(this.nameNode(text, row.match ? this.tree.filter : ""));
    const what = e.member && input?.memberWords ? input.memberWords(e.member) : (type?.word ?? kindWord(e.kind));
    const parts = [what];
    if (type?.access && input?.accessWords) parts.push(input.accessWords(type.access));
    // A file's flags and the part of a partial type: short quiet words, never colour alone. Markup says its symbol.
    const flags = fileFlagWords(e.flags);
    const shownFlags = fileFlagWords((e.flags ?? 0) & ~2);
    for (const t of shownFlags) el.append(h(doc, "span", { cls: "tag", text: t, attrs: { "aria-hidden": "true" } }));
    parts.push(...flags);
    if (e.parts) {
      el.append(h(doc, "span", { cls: "tag parts", text: m("parts", { at: e.parts.at, of: e.parts.of }), attrs: { "aria-hidden": "true" } }));
      parts.push(m("partsLong", { at: e.parts.at, of: e.parts.of }));
    }
    if (reading) parts.push(m("reading"));
    // The colour of the lens: a small quiet mark at the end of the row, its word in the name and the title.
    const dot = input?.dot(e) ?? null;
    if (dot) {
      const d = h(doc, "span", { cls: dot.faint ? "dot faint" : "dot", attrs: { "aria-hidden": "true" } });
      d.style.setProperty("--dot", dot.color);
      el.append(d);
      parts.push(dot.word);
    }
    const count = input?.count(e) ?? null;
    if (count) {
      el.append(h(doc, "span", { cls: "count", text: count, attrs: { "aria-hidden": "true" } }));
      parts.push(count);
    }
    if (row.loading) {
      el.append(h(doc, "span", { cls: "count", text: m("loading"), attrs: { "aria-hidden": "true" } }));
      parts.push(m("loading"));
    }
    const name = m("rowLabel", { name: text, what: parts.join(", ") });
    el.setAttribute("aria-label", name);
    el.title = name;
    return el;
  }

  /** The name of a row; the part that matches the search is marked, as Visual Studio marks it. Text nodes only. */
  private nameNode(text: string, filter: string): HTMLElement {
    const doc = this.doc;
    const span = h(doc, "span", { cls: "name" });
    const at = filter === "" ? -1 : text.toLowerCase().indexOf(filter);
    if (at < 0) {
      span.textContent = text;
      return span;
    }
    span.append(doc.createTextNode(text.slice(0, at)), h(doc, "mark", { text: text.slice(at, at + filter.length) }), doc.createTextNode(text.slice(at + filter.length)));
    return span;
  }
}
