/**
 * The stores that belong to the solution open (bookmarks, to-do list, understood types, proposals, orders and local
 * notes), and the follow-up of orders: done is what the city shows, not what the agent says.
 */

import { isOpenOrder, orderConfirmed, orderDoneInFile, orderText, type OrderState } from "@codecivitas/core";
import type { ViewHub } from "../hub.js";
import { BookmarkStore, bookmarkPathFor } from "../bookmarks.js";
import { repositoryBookmarks } from "../bookmark-file.js";
import { NoteStore, notesPathFor } from "../orders.js";
import { TodoStore, todosPathFor } from "../todos.js";
import { understoodPathFor, UnderstoodStore } from "../understood.js";
import { ProposalStore, proposalsPathFor } from "../proposals.js";
import { mtime } from "./common.js";
import type { ServerOptions } from "./options.js";
import type { ServerHost } from "./host.js";

/** What this part reads and calls of the server and its other parts (`host.ts`). */
export type SolutionListsHost = Pick<
  ServerHost,
  | "dropAcceptance"
  | "home"
  | "landPlace"
  | "loadedFile"
  | "modelWorker"
  | "orderedFrom"
>;

export class SolutionLists {
  constructor(private readonly host: SolutionListsHost, private readonly hub: ViewHub, private readonly options: ServerOptions) {}

  /** Follows the files of orders while a solution is open. */
  orderTimer: NodeJS.Timeout | null = null;
  /** Time of change of the order's file when it was last read, per order. */
  private readonly orderFileTimes = new Map<number, number>();

  /**
   * The bookmarks belong to the solution; a model file opened on its own uses the solution it names. Those the
   * repository shares (`.codecivitas/bookmarks.json`) are listed beside them, read when the solution opens, with every
   * model shown, and after a pull (`ShareDesk` watches the file).
   */
  useBookmarks(solution: string | null): void {
    this.useNotes(solution);
    this.useTodos(solution);
    this.useUnderstood(solution);
    this.useProposals(solution);
    if (!solution) return this.hub.setBookmarks(null);
    const bookmarks = this.hub.bookmarks;
    if (bookmarks?.path === bookmarkPathFor(this.host.home, solution)) {
      if (bookmarks.refreshShared()) this.hub.broadcastLists();
      return;
    }
    this.hub.setBookmarks(BookmarkStore.open(this.host.home, solution, { shared: repositoryBookmarks(this.host.landPlace(solution), this.options.log) }));
  }

  /** So does the to-do list. */
  private useTodos(solution: string | null): void {
    if (!solution) return this.hub.setTodos(null);
    if (this.hub.todos?.path === todosPathFor(this.host.home, solution)) return;
    this.hub.setTodos(TodoStore.open(this.host.home, solution));
  }

  /** So do the types the user marked as understood; their states are judged again with every call. */
  private useUnderstood(solution: string | null): void {
    if (!solution) return this.hub.setUnderstood(null);
    const same = this.hub.understood?.path === understoodPathFor(this.host.home, solution);
    this.hub.setUnderstood(same ? this.hub.understood : UnderstoodStore.open(this.host.home, solution, this.options.log));
  }

  /** So do the proposals. */
  private useProposals(solution: string | null): void {
    if (!solution) {
      this.host.orderedFrom = null;
      this.hub.proposals?.stop();
      return this.hub.setProposals(null);
    }
    if (this.hub.proposals?.path === proposalsPathFor(this.host.home, solution)) return;
    this.host.orderedFrom = null;
    this.host.dropAcceptance();
    this.hub.proposals?.stop();
    // The city plan places moves and splits of a preview (lots for the ghosts of the window).
    this.hub.setProposals(
      ProposalStore.open(this.host.home, solution, {
        plan: () => this.hub.modelStore?.plan,
        // The preview lays the city out after the steps with the zoning of the city now shown: in the worker for every
        // move and split (the worker reads the model file while it is the model shown), else where no lot is free.
        ground: () => {
          const store = this.hub.modelStore;
          if (!store) return null;
          const loaded = this.host.loadedFile;
          const file = loaded && loaded.store.model === store.model ? { path: loaded.path, mtimeMs: loaded.mtimeMs } : null;
          return { city: store.city, zoning: store.zoning?.layout ?? null, model: store.model, file };
        },
        layouts: this.options.lotWorker === false ? null : this.host.modelWorker,
        placed: () => this.hub.broadcastProposals(),
        ...(this.options.log ? { log: this.options.log } : {}),
      }),
    );
  }

  /** Orders and local notes belong to the solution too. */
  private useNotes(solution: string | null): void {
    if (!solution) return this.hub.setNotes(null);
    if (this.hub.notes?.path === notesPathFor(this.host.home, solution)) return;
    this.hub.setNotes(NoteStore.open(this.host.home, solution));
    this.orderFileTimes.clear();
    if (!this.orderTimer) {
      this.orderTimer = setInterval(() => this.checkOrdersKept(), this.options.orderPollMs ?? 1000);
      this.orderTimer.unref();
    }
  }

  /**
   * `checkOrders` from a timer or the file watcher: a state that cannot be written now (the home is full or locked)
   * is said in the log and tried again at the next beat, instead of ending the server as an uncaught exception.
   */
  checkOrdersKept(): void {
    try {
      this.checkOrders();
      this.ordersFailed = null;
    } catch (e) {
      const why = (e as NodeJS.ErrnoException).code ?? (e as Error).message;
      if (why !== this.ordersFailed) this.options.log?.(`the orders could not be checked: ${why}`);
      this.ordersFailed = why;
    }
  }
  /** Why the last timed check of the orders failed, so the log says it once and not every second. */
  private ordersFailed: string | null = null;

  /**
   * Follows the orders: done is what the city shows, not what the agent says. A file that changed is read
   * for the line; a new model confirms it; an order that waits too long counts as not seen. `modelChanged` re-reads
   * every file and asks the new model.
   */
  checkOrders(modelChanged = false): void {
    const notes = this.hub.notes;
    const store = this.hub.modelStore;
    if (!notes || !store) return;
    const now = Date.now();
    const changes = new Map<number, OrderState>();
    for (const o of notes.orders()) {
      if (o.state === "confirmed") continue;
      if (modelChanged && orderConfirmed(o, store.notesOf(o.target), store.notesAnalysed) === true) {
        changes.set(o.id, "confirmed");
        continue;
      }
      const full = store.fullPath(o.file);
      const m = full ? mtime(full) : 0;
      if (m !== 0 && (modelChanged || this.orderFileTimes.get(o.id) !== m)) {
        this.orderFileTimes.set(o.id, m);
        const lines = store.readLines(o.file);
        const done = lines !== null && orderDoneInFile(o, lines, store.model.analyses?.notes);
        if (done && o.state !== "found") {
          changes.set(o.id, "found");
          continue;
        }
        // The line was taken out again: the order waits once more.
        if (!done && o.state === "found") {
          changes.set(o.id, "waiting");
          continue;
        }
      }
      if ((o.state === "waiting" || o.state === "read") && now - Date.parse(o.createdAt) > (this.options.orderWaitMs ?? 600_000)) changes.set(o.id, "notSeen");
    }
    if (notes.setStates(changes)) this.hub.broadcastOrders();
  }

  /** Orders that still wait for the agent; every tool result names their number. */
  get openOrders(): number {
    return this.hub.notes?.orders().filter(isOpenOrder).length ?? 0;
  }

  /**
   * What `look` says about orders and notes: open orders in full (they count as read from now on), the local notes of
   * the user and the notes that are no longer needed.
   */
  orderLines(): string[] {
    const notes = this.hub.notes;
    if (!notes) return [];
    const out: string[] = [];
    const open = notes.orders().filter(isOpenOrder);
    if (open.length > 0) {
      out.push(`Open orders from the user (${open.length}). Carry them out with your file tools; the user confirms each edit in your host. CodeCivitas sees the line in the file by itself, no need to report back.`);
      for (const o of open) out.push(orderText(o));
      const read = new Map<number, OrderState>(open.filter((o) => o.state === "waiting").map((o) => [o.id, "read"]));
      if (notes.setStates(read)) this.hub.broadcastOrders();
    }
    const local = notes.localNotes();
    if (local.length > 0) {
      out.push(`Local notes of the user, not in the code (${local.length}): ${local.slice(0, 10).map((n) => `${n.name} ${n.kind}: "${n.reason}"`).join("; ")}${local.length > 10 ? ` and ${local.length - 10} more` : ""}`);
    }
    const stale = this.hub.modelStore?.notNeeded() ?? [];
    if (stale.length > 0) out.push(`Keep notes no longer needed, the code is used again (${stale.length}): ${stale.slice(0, 5).map((n) => `${n.name} = ${n.target}`).join("; ")}`);
    return out;
  }
}
