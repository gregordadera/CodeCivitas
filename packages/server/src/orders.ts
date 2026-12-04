/**
 * Orders and local notes of one solution, kept by the server in a file of their own under the CodeCivitas
 * home (`notes/<name>-<hash>.json`), so an order survives a restart of the server and a local note stays. Nothing is
 * written into the solution: the code note itself is written by the agent, with the user's consent in its host.
 */

import { createHash } from "node:crypto";
import { withReason } from "./refusal.js";
import { basename, join, resolve } from "node:path";
import { HomeFile } from "./home-file.js";
import {
  NOTE_ORDER_KINDS,
  NOTE_REASON_MAX,
  cleanReason,
  reasonProblem,
  type CodeOrder,
  type LocalNote,
  type NoteOrderKind,
  type OrderState,
} from "@codecivitas/core";

export const NOTES_SCHEMA = "codecivitas.notes/0.1";
/** Orders kept per solution; the oldest done ones go first. */
const ORDERS_MAX = 100;
const LOCAL_NOTES_MAX = 2000;

interface NotesFile {
  schema: typeof NOTES_SCHEMA;
  solution: string;
  nextId: number;
  orders: CodeOrder[];
  localNotes: LocalNote[];
}

export class NoteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NoteError";
  }
}

/** The refusal of a note's reason (`reasonProblem`): empty, or longer than `NOTE_REASON_MAX`. */
function reasonError(problem: string, reason: string): NoteError {
  return reason === "" ? withReason(new NoteError(problem), "note-reason-empty") : withReason(new NoteError(problem), "note-reason-long", { max: NOTE_REASON_MAX });
}

/** What the model says about the target of an order: its name and where its declaration stands. */
export interface OrderTarget {
  name: string;
  file: string;
  line: number;
}

/** Where the orders and local notes of a solution are kept. */
export function notesPathFor(home: string, solution: string): string {
  const full = resolve(solution);
  const hash = createHash("sha256").update(process.platform === "win32" ? full.toLowerCase() : full).digest("hex").slice(0, 10);
  const name = basename(full).replace(/\.(sln[xf]?|model\.json|json)$/i, "").replace(/[^A-Za-z0-9._-]/g, "_");
  return join(home, "notes", `${name}-${hash}.json`);
}

const isKind = (k: unknown): k is NoteOrderKind => typeof k === "string" && (NOTE_ORDER_KINDS as readonly string[]).includes(k);
const STATES: readonly OrderState[] = ["waiting", "read", "found", "confirmed", "notSeen"];

export class NoteStore {
  private orderList: CodeOrder[] = [];
  private notes: LocalNote[] = [];
  private nextId = 1;

  /** The file, which another CodeCivitas on the same home may write too (`home-file.ts`). */
  private readonly file: HomeFile;

  private constructor(
    readonly path: string,
    readonly solution: string,
  ) {
    this.file = new HomeFile(path);
  }

  /** The orders and notes of a solution; an unreadable file counts as none and is replaced on the next change. */
  static open(home: string, solution: string): NoteStore {
    const store = new NoteStore(notesPathFor(home, solution), solution);
    store.load();
    return store;
  }

  private load(): void {
    const text = this.file.read();
    // There but not readable now: what this process holds stays (`HomeFile.read`).
    if (text === undefined) return;
    this.orderList = [];
    this.notes = [];
    this.nextId = 1;
    if (text === null) return;
    try {
      const file = JSON.parse(text) as Partial<NotesFile>;
      for (const o of Array.isArray(file.orders) ? file.orders : []) {
        if (o && typeof o.id === "number" && isKind(o.kind) && typeof o.target === "string" && typeof o.comment === "string" && STATES.includes(o.state)) this.orderList.push(o);
      }
      for (const n of Array.isArray(file.localNotes) ? file.localNotes : []) {
        if (n && isKind(n.kind) && typeof n.target === "string" && typeof n.reason === "string") this.notes.push(n);
      }
      this.nextId = Math.max(typeof file.nextId === "number" ? file.nextId : 1, ...this.orderList.map((o) => o.id + 1));
    } catch {
      // A broken file shows as nothing; the next change writes a fresh one.
    }
  }

  /** What another CodeCivitas wrote since is read first. */
  private fresh(): void {
    if (this.file.changed()) this.load();
  }

  /** A change on the file as it is now, under its lock: numbers of new orders follow the file's, so none is given twice. */
  private change<T>(apply: () => T): T {
    return this.file.locked(() => {
      this.fresh();
      return apply();
    });
  }

  orders(): CodeOrder[] {
    this.fresh();
    return this.orderList.map((o) => ({ ...o }));
  }

  localNotes(): LocalNote[] {
    this.fresh();
    return this.notes.map((n) => ({ ...n }));
  }

  /**
   * Makes an order. One for the same target, kind and action that is not done yet is replaced, so a second click
   * does not send the agent twice. Throws `NoteError` on bad input.
   */
  create(input: { action: unknown; kind: unknown; target: unknown; reason: unknown }, target: OrderTarget, comment: string, now: Date = new Date()): CodeOrder {
    return this.change(() => {
      if (input.action !== "add" && input.action !== "remove") throw new NoteError("An order adds or removes a code note.");
      if (!isKind(input.kind)) throw new NoteError(`A code note is one of: ${NOTE_ORDER_KINDS.join(", ")}.`);
      if (typeof input.target !== "string") throw new NoteError("An order needs a type or member.");
      const reason = typeof input.reason === "string" ? cleanReason(input.reason) : "";
      if (input.action === "add") {
        const problem = reasonProblem(reason);
        if (problem) throw reasonError(problem, reason);
      }
      const at = now.toISOString();
      const order: CodeOrder = {
        id: this.nextId++,
        action: input.action,
        kind: input.kind,
        target: input.target,
        name: target.name,
        file: target.file,
        line: target.line,
        reason,
        comment,
        state: "waiting",
        createdAt: at,
        changedAt: at,
      };
      this.orderList = this.orderList.filter((o) => !(o.target === order.target && o.kind === order.kind && o.action === order.action && o.state !== "confirmed"));
      this.orderList.push(order);
      while (this.orderList.length > ORDERS_MAX) {
        const done = this.orderList.findIndex((o) => o.state === "confirmed");
        this.orderList.splice(done >= 0 ? done : 0, 1);
      }
      this.write();
      return { ...order };
    });
  }

  /** Takes an order back (or clears a done one from the list). False if there is none of that number. */
  withdraw(id: number): boolean {
    return this.change(() => {
      const before = this.orderList.length;
      this.orderList = this.orderList.filter((o) => o.id !== id);
      if (this.orderList.length === before) return false;
      this.write();
      return true;
    });
  }

  /** Moves orders to a new state; writes once. Returns whether anything changed. */
  setStates(changes: ReadonlyMap<number, OrderState>, now: Date = new Date()): boolean {
    return this.change(() => {
      let changed = false;
      for (const o of this.orderList) {
        const s = changes.get(o.id);
        if (s && s !== o.state) {
          o.state = s;
          o.changedAt = now.toISOString();
          changed = true;
        }
      }
      if (changed) this.write();
      return changed;
    });
  }

  /** Keeps a local note; one for the same target and kind is replaced. */
  saveLocal(input: { target: unknown; kind: unknown; reason: unknown }, name: string, now: Date = new Date()): LocalNote {
    return this.change(() => {
      if (typeof input.target !== "string" || input.target === "") throw new NoteError("A local note needs a type or member.");
      if (!isKind(input.kind)) throw new NoteError(`A note is one of: ${NOTE_ORDER_KINDS.join(", ")}.`);
      const reason = typeof input.reason === "string" ? cleanReason(input.reason) : "";
      const problem = reasonProblem(reason);
      if (problem) throw reasonError(problem, reason);
      const note: LocalNote = { target: input.target, name, kind: input.kind, reason, savedAt: now.toISOString() };
      this.notes = this.notes.filter((n) => !(n.target === note.target && n.kind === note.kind));
      if (this.notes.length >= LOCAL_NOTES_MAX) throw withReason(new NoteError(`At most ${LOCAL_NOTES_MAX} local notes per solution.`), "note-limit", { max: LOCAL_NOTES_MAX });
      this.notes.push(note);
      this.write();
      return { ...note };
    });
  }

  deleteLocal(target: string, kind: NoteOrderKind): boolean {
    return this.change(() => {
      const before = this.notes.length;
      this.notes = this.notes.filter((n) => !(n.target === target && n.kind === kind));
      if (this.notes.length === before) return false;
      this.write();
      return true;
    });
  }

  private write(): void {
    const file: NotesFile = { schema: NOTES_SCHEMA, solution: this.solution, nextId: this.nextId, orders: this.orderList, localNotes: this.notes };
    this.file.write(JSON.stringify(file, null, 2) + "\n");
  }
}
