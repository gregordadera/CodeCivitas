/**
 * One Tab stop for a list of the window: puts the keys of `roving.ts` on the rows of a container.
 *
 * The container stays; its rows may be drawn anew at any time (a filter, another sorting, new data). A row is an
 * element matching `rows` that carries `ROW_KEY` (its identity across drawings). The list watches its container and
 * after every drawing sets the stop again; if the focus was on a row and fell to nothing with the old rows, it goes
 * back to the same row, or for who works with the keys to the row at its place.
 *
 * The keys the list takes (arrows up and down, Home, End, the page keys, Enter and Space on a row that is no button)
 * stop there, so the window's keys do not act as well (Home frames the city land; that is what `structure-panel.ts`
 * does for its tree). Every other key goes on to the window. A list carries `ROVING_ATTR` on its container, so the
 * window can tell that the focus is in one: `target.closest("[data-roving-list]")`.
 */
import { restoresFocus, rovingKey, rovingStop, rowsPerPage, type RovingMemory } from "./roving.js";

/** Attribute on the container of a list with one Tab stop. */
export const ROVING_ATTR = "data-roving-list";
/** Attribute of a row: what makes it the same row in the next drawing. */
export const ROW_KEY = "data-row-key";

export interface RovingListOptions {
  /** Selector of the rows within the container, in the order of the document (`[data-row-key]` is added). */
  rows: string;
  /** Selector of the row that is the stop while no row of the list had the focus yet (the member being read). */
  current?: string;
}

/** A native control acts on Enter and Space itself (a click); a row of another kind is clicked by the list. */
const acts = (el: Element): boolean => el.matches("button, a[href], input, select, textarea, summary");

export class RovingList {
  private memory: RovingMemory = { key: null, index: -1 };
  private stopRow: HTMLElement | null = null;
  /** The focus is on a row of this list (see `RovingFocusState.inside`). */
  private inside = false;
  private byKeys = false;
  private readonly selector: string;

  constructor(private readonly container: HTMLElement, private readonly options: RovingListOptions) {
    this.selector = `${options.rows}[${ROW_KEY}]`;
    container.setAttribute(ROVING_ATTR, "");
    container.addEventListener("keydown", (e) => this.onKey(e));
    container.addEventListener("focusin", (e) => this.onFocus(e));
    const doc = container.ownerDocument;
    // Anything the user does outside the list (a click anywhere, a key or a focus elsewhere) ends its claim on the
    // focus; a click on a row gives it back right after, with the focus. Capture: before any handler stops it.
    doc.addEventListener("pointerdown", () => {
      this.inside = false;
      this.byKeys = false;
    }, true);
    doc.addEventListener("keydown", (e) => {
      if (!this.within(e.target)) this.inside = false;
    }, true);
    doc.addEventListener("focusin", (e) => {
      if (!this.within(e.target)) this.inside = false;
    }, true);
    const Observer = doc.defaultView?.MutationObserver;
    // After every drawing, once the drawing code is through (a microtask, before the next frame).
    if (Observer) new Observer(() => this.refresh()).observe(container, { childList: true, subtree: true });
    this.refresh();
  }

  /** The rows as drawn now. */
  private rows(): HTMLElement[] {
    return [...this.container.querySelectorAll<HTMLElement>(this.selector)];
  }

  private within(target: EventTarget | null): boolean {
    return target instanceof Node && this.container.contains(target);
  }

  private rowOf(target: EventTarget | null): HTMLElement | null {
    if (!(target instanceof Element) || !this.within(target) || !target.matches(this.selector)) return null;
    return target as HTMLElement;
  }

  /** Sets the stop again after a drawing, and brings the focus back if it fell with the old rows. */
  refresh(): void {
    const rows = this.rows();
    const keys = rows.map((r) => r.getAttribute(ROW_KEY) ?? "");
    const current = this.options.current ? rows.findIndex((r) => r.matches(this.options.current!)) : -1;
    const found = this.memory.key !== null && keys.includes(this.memory.key);
    const stop = rovingStop(keys, this.memory, current);
    rows.forEach((r, k) => {
      r.tabIndex = k === stop ? 0 : -1;
    });
    this.stopRow = stop >= 0 ? rows[stop]! : null;
    if (stop < 0) {
      // The list emptied (the card of another place, the code closed): it gives up its claim, so that a list filled
      // again later, without the user, does not pull the focus back.
      this.inside = false;
      return;
    }
    const active = this.container.ownerDocument.activeElement;
    const lost = active === null || active === this.container.ownerDocument.body || !active.isConnected;
    const back = restoresFocus({ inside: this.inside, lost, found, byKeys: this.byKeys });
    this.memory = { key: keys[stop]!, index: stop };
    if (back) this.focusRow(rows[stop]!);
  }

  /**
   * The row with this key becomes the stop (the member being read changed), unless the focus is in the list: then the
   * user's row stays it.
   */
  follow(key: string | null): void {
    // Also while the focus fell with rows drawn anew and is about to come back to the user's row.
    if (key === null || this.inside || this.within(this.container.ownerDocument.activeElement)) return;
    this.memory = { key, index: this.memory.index };
    this.refresh();
  }

  private setStop(row: HTMLElement): void {
    if (this.stopRow && this.stopRow !== row) this.stopRow.tabIndex = -1;
    row.tabIndex = 0;
    this.stopRow = row;
  }

  private focusRow(row: HTMLElement): void {
    this.setStop(row);
    // Scrolls the row into view only where it is not, as Tab does.
    row.focus();
  }

  private onFocus(e: FocusEvent): void {
    const row = this.rowOf(e.target);
    this.inside = row !== null;
    if (!row) return;
    const rows = this.rows();
    this.memory = { key: row.getAttribute(ROW_KEY) ?? "", index: rows.indexOf(row) };
    this.setStop(row);
  }

  /** Rows a page key moves: as many as the scrolling box around the list shows. */
  private page(row: HTMLElement): number {
    const view = this.container.ownerDocument.defaultView;
    // From the row up: the box that scrolls may lie inside the container (the floors of the card) or around it.
    let box: HTMLElement | null = row.parentElement;
    while (box && !(/(auto|scroll)/.test(view?.getComputedStyle(box).overflowY ?? "") && box.scrollHeight > box.clientHeight + 1)) box = box.parentElement;
    const viewport = box?.clientHeight ?? view?.innerHeight ?? 0;
    return rowsPerPage(viewport, row.offsetHeight);
  }

  private onKey(e: KeyboardEvent): void {
    const row = this.rowOf(e.target);
    if (!row) return;
    this.byKeys = true;
    const rows = this.rows();
    const cmd = rovingKey({ key: e.key, ctrl: e.ctrlKey, alt: e.altKey, meta: e.metaKey, shift: e.shiftKey }, rows.indexOf(row), rows.length, e.key === "PageUp" || e.key === "PageDown" ? this.page(row) : 1);
    if (!cmd) return;
    if ("activate" in cmd) {
      // A button clicks itself, as before; the window does nothing with Enter or Space on a button.
      if (acts(row)) return;
      e.preventDefault();
      e.stopPropagation();
      row.click();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const to = rows[cmd.focus];
    if (to) this.focusRow(to);
  }
}
