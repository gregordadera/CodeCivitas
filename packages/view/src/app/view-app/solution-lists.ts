/**
 * What the server keeps for the open solution and the view app (`ViewApp`) sends it: bookmarks, orders to the agent,
 * local notes, the start check and the to-do list; and what the user keeps outside the model, for the lens Unused.
 */

import type { Bookmark, NoteOrderKind, OrdersInfo, TodoItem, TodoKind } from "@codecivitas/core";
import { keptByUserL } from "../../i18n/core/usage.js";
import { localeVersion } from "../../i18n/i18n.js";
import type { ViewAppHost } from "./host.js";

/** What this part reads and calls of the view app and its other parts (`host.ts`). */
export type SolutionListsHost = Pick<
  ViewAppHost,
  | "bridge"
  | "current"
  | "healthView"
  | "restoreView"
>;

export class SolutionLists {
  bookmarkList: Bookmark[] = [];
  ordersInfo: OrdersInfo = { orders: [], localNotes: [], spelling: {}, notNeeded: [] };
  todoList: TodoItem[] = [];

  constructor(private readonly host: SolutionListsHost) {}

  /** Bookmarks of the open solution, as the server keeps them. */
  get bookmarks(): readonly Bookmark[] {
    return this.bookmarkList;
  }

  /** Orders to the agent, local notes, the analyser's spelling of code notes and notes no longer needed. */
  get orders(): OrdersInfo {
    return this.ordersInfo;
  }

  /** The to-do list of the open solution, as the server keeps it. */
  get todos(): readonly TodoItem[] {
    return this.todoList;
  }

  /**
   * Saves the current view under `name` (the server keeps it; one of the same name is replaced). `place` is what
   * the camera should frame when nothing is selected, e.g. the district in the middle of the view.
   */
  saveBookmark(name: string, place: readonly string[] = [], replaces?: string): void {
    const s = this.host.current;
    // `path` is not in the bookmark contract yet (`Bookmark` in protocol.ts); a server that knows it keeps it, one that
    // does not drops it, and the bookmark shows the question its selection implies.
    const bookmark = { name, select: [...s.select], lens: s.lens, ...(s.metric ? { metric: s.metric } : {}), ...(s.path ? { path: s.path } : {}), ...(s.lens === "health" ? { healthView: this.host.healthView } : {}), focus: s.focus, frame: s.select.length > 0 ? [...s.select] : [...place] } as Omit<Bookmark, "savedAt">;
    this.host.bridge.send({ type: "bookmark.save", bookmark, ...(replaces !== undefined ? { replaces } : {}) });
  }

  deleteBookmark(name: string): void {
    this.host.bridge.send({ type: "bookmark.delete", name });
  }

  /** Makes an order for the agent: add a code note, or remove one that is no longer needed. The server keeps it. */
  sendOrder(action: "add" | "remove", kind: NoteOrderKind, target: string, reason: string): void {
    this.host.bridge.send({ type: "order.create", order: { action, kind, target, reason } });
  }

  withdrawOrder(id: number): void {
    this.host.bridge.send({ type: "order.withdraw", id });
  }

  /** The start check: "Later" closes the prompt for this start, in every window. */
  startCheckLater(): void {
    this.host.bridge.send({ type: "startCheck.later" });
  }

  /** The start check: the user asks the agent to check AICB and analyse (`model`) or agrees that it plans the city (`planning`). */
  startCheckAsk(step: "model" | "planning"): void {
    this.host.bridge.send({ type: "startCheck.ask", step });
  }

  saveLocalNote(target: string, kind: NoteOrderKind, reason: string): void {
    this.host.bridge.send({ type: "note.save", note: { target, kind, reason } });
  }

  deleteLocalNote(target: string, kind: NoteOrderKind): void {
    this.host.bridge.send({ type: "note.delete", target, kind });
  }

  /** Puts a type on the to-do list, or with `id` changes the kind and text of an entry. */
  saveTodo(target: string, kind: TodoKind, text: string, id?: number): void {
    this.host.bridge.send({ type: "todo.save", todo: { ...(id !== undefined ? { id } : {}), target, kind, text } });
  }

  setTodoDone(id: number, done: boolean): void {
    this.host.bridge.send({ type: "todo.done", id, done });
  }

  deleteTodo(id: number): void {
    this.host.bridge.send({ type: "todo.delete", id });
  }

  /** Goes to a bookmark. False if there is none of that name. */
  openBookmark(name: string): boolean {
    const b = this.bookmarkList.find((x) => x.name.toLowerCase() === name.trim().toLowerCase());
    if (!b) return false;
    this.host.restoreView(b);
    return true;
  }

  /**
   * What the user keeps outside the model, for the lens Unused: local notes, and note lines that are in the file but
   * in no analysis yet. The model's own notes are in the city package.
   */
  get keptElsewhere(): Map<string, string> {
    // The words in brackets follow the language of the window: built again after a change of it.
    if (this.keptFor !== this.ordersInfo || this.keptLocale !== localeVersion()) {
      this.keptFor = this.ordersInfo;
      this.keptLocale = localeVersion();
      this.keptMap = keptByUserL(this.ordersInfo.orders, this.ordersInfo.localNotes);
    }
    return this.keptMap;
  }

  private keptFor: OrdersInfo | null = null;

  private keptLocale = -1;

  private keptMap = new Map<string, string>();
}
