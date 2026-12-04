/**
 * Lists with one Tab stop: the keys of a list whose rows are real elements, the WAI-ARIA "roving tabindex".
 *
 * A list of 500 rows was 500 stops of the Tab key. Now the list is one stop: the row that had the focus last (or the
 * row being read, while none had it), with tabindex 0, every other row -1. In the list, ↑ and ↓ move by a row, Home and
 * End go to the first and the last, Page Up and Page Down by a page, Enter and Space act as a click. The keys are those
 * of the tree of the panel Structure (`treeKey` in `structure-tree.ts`), which keeps its focus on itself and names the
 * active row instead (`aria-activedescendant`): its rows are drawn virtually, these lists draw every row they show.
 *
 * Pure logic, no DOM: `roving-list.ts` puts it on a list of the window.
 */

export interface RovingKeyInput {
  key: string;
  ctrl?: boolean;
  alt?: boolean;
  meta?: boolean;
  shift?: boolean;
}

/** Move the focus to row `focus`, or act on row `activate` as a click would. */
export type RovingCommand = { focus: number } | { activate: number };

/**
 * What a key does on row `at` of `count` rows; null when the key is not the list's (Tab, Esc, letters, Backspace and
 * every key with Ctrl, Alt, Cmd or Shift go on to the window). `page`: rows a page key moves.
 */
export function rovingKey(input: RovingKeyInput, at: number, count: number, page = 10): RovingCommand | null {
  if (input.ctrl || input.alt || input.meta || input.shift) return null;
  if (count <= 0) return null;
  const last = count - 1;
  const here = Math.max(0, Math.min(last, at));
  const step = Math.max(1, Math.floor(page));
  switch (input.key) {
    case "ArrowDown":
      return { focus: at < 0 ? 0 : Math.min(last, here + 1) };
    case "ArrowUp":
      return { focus: at < 0 ? 0 : Math.max(0, here - 1) };
    case "Home":
      return { focus: 0 };
    case "End":
      return { focus: last };
    case "PageDown":
      return { focus: Math.min(last, here + step) };
    case "PageUp":
      return { focus: Math.max(0, here - step) };
    case "Enter":
    case " ":
    case "Spacebar":
      return at < 0 ? null : { activate: here };
  }
  return null;
}

/** The row a list remembers: its key, and where it stood when the list was drawn last. */
export interface RovingMemory {
  key: string | null;
  index: number;
}

/**
 * The stop of a list drawn anew (filter, sorting, new data), by the keys of its rows: the remembered row where it still
 * is; else the `current` row (the member being read); else the row now at the remembered place (the last one when the
 * list got shorter); else the first. -1 for an empty list.
 */
export function rovingStop(keys: readonly string[], memory: RovingMemory, current = -1): number {
  if (keys.length === 0) return -1;
  if (memory.key !== null) {
    const k = keys.indexOf(memory.key);
    if (k >= 0) return k;
  }
  if (current >= 0 && current < keys.length) return current;
  if (memory.index >= 0) return Math.min(keys.length - 1, memory.index);
  return 0;
}

export interface RovingFocusState {
  /** The focus was on a row of the list when it was drawn anew (no click, no key and no focus elsewhere since). */
  inside: boolean;
  /** The focused element went with the old rows: the focus is on nothing now (the body). */
  lost: boolean;
  /** The row that had the focus is in the new list. */
  found: boolean;
  /** The last thing the user did in the list was a key (not the mouse). */
  byKeys: boolean;
}

/**
 * Whether the focus goes back into a list drawn anew. Only when it was on a row and fell to nothing with the old rows:
 * to the same row where it still is; to the row at its place only for who works with the keys (a mouse user would see
 * a row marked that nobody clicked).
 */
export function restoresFocus(state: RovingFocusState): boolean {
  return state.inside && state.lost && (state.found || state.byKeys);
}

/** Rows a page key moves in a view of `viewport` pixels with rows of `rowHeight`: one less than fits, at least one. */
export function rowsPerPage(viewport: number, rowHeight: number): number {
  if (!(rowHeight > 0) || !(viewport > 0)) return 10;
  return Math.max(1, Math.floor(viewport / rowHeight) - 1);
}
