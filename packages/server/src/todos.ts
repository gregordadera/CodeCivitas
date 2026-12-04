/**
 * The to-do list of one solution: types the user remembers for later, such as "refactor", kept by
 * the server in a file of their own under the CodeCivitas home (`todos/<name>-<hash>.json`), like the bookmarks.
 * Nothing is written into the solution; the agent reads the list through `look`.
 */

import { createHash } from "node:crypto";
import { withReason } from "./refusal.js";
import { basename, join, resolve } from "node:path";
import { HomeFile } from "./home-file.js";
import { TODO_KINDS, TODO_TEXT_MAX, type TodoItem, type TodoKind } from "@codecivitas/core";

export const TODOS_SCHEMA = "codecivitas.todos/0.1";
/** Entries kept per solution; at the limit the oldest done ones go first, then nothing new is taken. */
export const TODOS_MAX = 500;

interface TodoFile {
  schema: typeof TODOS_SCHEMA;
  solution: string;
  nextId: number;
  todos: TodoItem[];
}

export class TodoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TodoError";
  }
}

/** Where the to-do list of a solution is kept. */
export function todosPathFor(home: string, solution: string): string {
  const full = resolve(solution);
  const hash = createHash("sha256").update(process.platform === "win32" ? full.toLowerCase() : full).digest("hex").slice(0, 10);
  const name = basename(full).replace(/\.(sln[xf]?|model\.json|json)$/i, "").replace(/[^A-Za-z0-9._-]/g, "_");
  return join(home, "todos", `${name}-${hash}.json`);
}

export const isTodoKind = (k: unknown): k is TodoKind => typeof k === "string" && (TODO_KINDS as readonly string[]).includes(k);

/** One line, spaces collapsed, at most `TODO_TEXT_MAX` characters. */
export function cleanTodoText(text: unknown): string {
  return typeof text === "string" ? text.replace(/\s+/g, " ").trim().slice(0, TODO_TEXT_MAX) : "";
}

export class TodoStore {
  private items: TodoItem[] = [];
  private nextId = 1;
  /** The file, which another CodeCivitas on the same home may write too (`home-file.ts`). */
  private readonly file: HomeFile;

  private constructor(
    readonly path: string,
    readonly solution: string,
  ) {
    this.file = new HomeFile(path);
  }

  /** The list of a solution; an unreadable file counts as empty and is replaced on the next change. */
  static open(home: string, solution: string): TodoStore {
    const store = new TodoStore(todosPathFor(home, solution), solution);
    store.load();
    return store;
  }

  /** What another CodeCivitas wrote since is read first. */
  private fresh(): void {
    if (this.file.changed()) this.load();
  }

  /** A change on the file as it is now, under its lock: numbers of new entries follow the file's, so none is given twice. */
  private change<T>(apply: () => T): T {
    return this.file.locked(() => {
      this.fresh();
      return apply();
    });
  }

  private load(): void {
    const text = this.file.read();
    // There but not readable now: what this process holds stays (`HomeFile.read`).
    if (text === undefined) return;
    const store = this;
    store.items = [];
    store.nextId = 1;
    if (text === null) return;
    try {
      const file = JSON.parse(text) as Partial<TodoFile>;
      for (const t of Array.isArray(file.todos) ? file.todos : []) {
        if (t && typeof t.id === "number" && typeof t.target === "string" && isTodoKind(t.kind)) {
          store.items.push({
            id: t.id,
            target: t.target,
            name: typeof t.name === "string" ? t.name : t.target,
            kind: t.kind,
            text: cleanTodoText(t.text),
            done: t.done === true,
            createdAt: typeof t.createdAt === "string" ? t.createdAt : "",
            changedAt: typeof t.changedAt === "string" ? t.changedAt : "",
          });
        }
      }
      store.nextId = Math.max(typeof file.nextId === "number" ? file.nextId : 1, ...store.items.map((t) => t.id + 1));
    } catch {
      // A broken file shows as an empty list; the next change writes a fresh one.
    }
  }

  list(): TodoItem[] {
    this.fresh();
    return this.items.map((t) => ({ ...t }));
  }

  /**
   * Puts a type on the list, or with `id` changes kind and text of an entry. `name` is the full name of the type,
   * which the caller looks up in the model. Throws `TodoError` on bad input.
   */
  save(input: { id?: unknown; target?: unknown; kind?: unknown; text?: unknown }, name: string, now: Date = new Date()): TodoItem {
    return this.change(() => {
      if (!isTodoKind(input.kind)) throw new TodoError(`A to-do is one of: ${TODO_KINDS.join(", ")}.`);
      const text = cleanTodoText(input.text);
      const at = now.toISOString();
      if (input.id !== undefined) {
        const item = this.items.find((t) => t.id === input.id);
        if (!item) throw withReason(new TodoError(`There is no to-do ${String(input.id)}.`), "todo-unknown", { id: String(input.id) });
        item.kind = input.kind;
        item.text = text;
        item.changedAt = at;
        this.write();
        return { ...item };
      }
      if (typeof input.target !== "string" || input.target === "") throw new TodoError("A to-do needs a type.");
      if (this.items.length >= TODOS_MAX) {
        const done = this.items.findIndex((t) => t.done);
        if (done < 0) throw withReason(new TodoError(`The to-do list is full (${TODOS_MAX}). Tick off or delete some first.`), "todo-full", { max: TODOS_MAX });
        this.items.splice(done, 1);
      }
      const item: TodoItem = { id: this.nextId++, target: input.target, name, kind: input.kind, text, done: false, createdAt: at, changedAt: at };
      this.items.push(item);
      this.write();
      return { ...item };
    });
  }

  /** Ticks an entry off or takes the tick back. False if there is none of that number. */
  setDone(id: number, done: boolean, now: Date = new Date()): boolean {
    return this.change(() => {
      const item = this.items.find((t) => t.id === id);
      if (!item) return false;
      if (item.done !== done) {
        item.done = done;
        item.changedAt = now.toISOString();
        this.write();
      }
      return true;
    });
  }

  /**
   * Hangs entries on the new ID of their type after a new analysis: `succession` gives the new ID of an old one
   * (sure matches only, `changes.ts`), `nameOf` its full name now. An entry without one stays where it is and is "not
   * in the model now" in `look`, as before. Returns the number of entries moved; writes the file when there are any.
   */
  follow(succession: (id: string) => string | null | undefined, nameOf: (id: string) => string | null): number {
    return this.change(() => {
      let moved = 0;
      for (const item of this.items) {
        const next = succession(item.target);
        if (typeof next !== "string" || next === item.target) continue;
        const name = nameOf(next);
        if (name === null) continue;
        item.target = next;
        item.name = name;
        moved++;
      }
      if (moved > 0) this.write();
      return moved;
    });
  }

  /** Deletes an entry. False if there is none of that number. */
  remove(id: number): boolean {
    return this.change(() => {
      const before = this.items.length;
      this.items = this.items.filter((t) => t.id !== id);
      if (this.items.length === before) return false;
      this.write();
      return true;
    });
  }

  private write(): void {
    const file: TodoFile = { schema: TODOS_SCHEMA, solution: this.solution, nextId: this.nextId, todos: this.items };
    this.file.write(JSON.stringify(file, null, 2) + "\n");
  }
}

const KIND_WORDS: Record<TodoKind, string> = { refactor: "Refactor", review: "Review", test: "Test", later: "Later" };
/** Entries `look` names in full; the rest are counted. */
const LOOK_TODOS_MAX = 20;

/**
 * What `look` says about the to-do list: the open entries, oldest first, each with the type and its ID. `known` tells
 * whether the model now has the type (an entry outlives a rename). Nothing when the list has no open entry.
 */
export function todoLines(items: readonly TodoItem[], known: (id: string) => boolean): string[] {
  const open = items.filter((t) => !t.done);
  if (open.length === 0) return [];
  const done = items.length - open.length;
  const out = [`To-do list of the user (${open.length} open${done > 0 ? `, ${done} done` : ""}). Work on an entry only when the user asks; the user ticks it off in the window.`];
  for (const t of open.slice(0, LOOK_TODOS_MAX)) {
    out.push(`- ${KIND_WORDS[t.kind]} ${t.name} = ${t.target}${t.text ? `: ${t.text}` : ""}${known(t.target) ? "" : " (not in the model now)"}`);
  }
  if (open.length > LOOK_TODOS_MAX) out.push(`- and ${open.length - LOOK_TODOS_MAX} more`);
  return out;
}
