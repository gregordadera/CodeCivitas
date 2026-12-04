import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { TODO_TEXT_MAX, type Model, type TodoItem } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { TodoError, todoLines, todosPathFor, TodoStore, TODOS_MAX } from "../src/todos.js";
import { FakeView } from "./fixtures.js";

const fixtures = fileURLToPath(new URL("../../core/test/fixtures/notes/", import.meta.url));

function workspace() {
  const dir = mkdtempSync(join(tmpdir(), "codecivitas-todos-"));
  cpSync(join(fixtures, "solution"), dir, { recursive: true });
  const model = JSON.parse(readFileSync(join(fixtures, "notes-usage-members.model.json"), "utf8")) as Model;
  model.source.solution = join(dir, "Notes.slnx");
  const modelPath = join(dir, "notes.model.json");
  writeFileSync(modelPath, JSON.stringify(model));
  return { dir, model, modelPath, home: join(dir, ".home") };
}

const typeId = (model: Model, name: string) => model.types.find((t) => t.name === name)!.id;

describe("to-do store", () => {
  it("keeps the list per solution, outside the solution, across starts", () => {
    const ws = workspace();
    const store = TodoStore.open(ws.home, ws.model.source.solution);
    expect(store.path).toBe(todosPathFor(ws.home, ws.model.source.solution));
    expect(store.path.startsWith(join(ws.home, "todos"))).toBe(true);
    const a = store.save({ target: "t:a", kind: "refactor", text: "  Split   the\nparser. " }, "A.Alpha", new Date("2026-11-26T10:00:00Z"));
    expect(a).toMatchObject({ id: 1, target: "t:a", name: "A.Alpha", kind: "refactor", text: "Split the parser.", done: false, createdAt: "2026-11-26T10:00:00.000Z" });
    store.save({ target: "t:b", kind: "later", text: "" }, "B.Beta");
    expect(store.setDone(1, true)).toBe(true);
    // A change keeps target and name; only kind and text change.
    store.save({ id: 2, target: "t:other", kind: "review", text: "x".repeat(TODO_TEXT_MAX + 50) }, "");
    const again = TodoStore.open(ws.home, ws.model.source.solution);
    expect(again.list()).toMatchObject([
      { id: 1, done: true },
      { id: 2, target: "t:b", name: "B.Beta", kind: "review" },
    ]);
    expect(again.list()[1]!.text).toHaveLength(TODO_TEXT_MAX);
    expect(again.save({ target: "t:c", kind: "test", text: "" }, "C").id).toBe(3);
    expect(() => again.save({ target: "t:c", kind: "keep", text: "" }, "C")).toThrow(TodoError);
    expect(() => again.save({ id: 99, kind: "test", text: "" }, "")).toThrow(/no to-do 99/);
    expect(again.remove(3)).toBe(true);
    expect(again.remove(3)).toBe(false);
    expect(again.setDone(42, true)).toBe(false);
  });

  it("makes room by dropping the oldest done entry, and refuses when none is done", () => {
    const ws = workspace();
    const store = TodoStore.open(ws.home, ws.model.source.solution);
    for (let i = 0; i < TODOS_MAX; i++) store.save({ target: `t:${i}`, kind: "later", text: "" }, `T${i}`);
    expect(() => store.save({ target: "t:x", kind: "later", text: "" }, "X")).toThrow(/full/);
    store.setDone(5, true);
    store.save({ target: "t:x", kind: "later", text: "" }, "X");
    expect(store.list()).toHaveLength(TODOS_MAX);
    expect(store.list().some((t) => t.id === 5)).toBe(false);
  });

  it("names the open entries for the agent, and those the model no longer has", () => {
    const item = (id: number, over: Partial<TodoItem> = {}): TodoItem => ({ id, target: `t:${id}`, name: `N.T${id}`, kind: "refactor", text: "", done: false, createdAt: "", changedAt: "", ...over });
    expect(todoLines([item(1, { done: true })], () => true)).toEqual([]);
    const lines = todoLines([item(1, { text: "Split it." }), item(2, { kind: "test" }), item(3, { done: true })], (id) => id !== "t:2");
    expect(lines).toEqual([
      "To-do list of the user (2 open, 1 done). Work on an entry only when the user asks; the user ticks it off in the window.",
      "- Refactor N.T1 = t:1: Split it.",
      "- Test N.T2 = t:2 (not in the model now)",
    ]);
    expect(todoLines(Array.from({ length: 25 }, (_, i) => item(i)), () => true).at(-1)).toBe("- and 5 more");
  });
});

describe("to-do list through the server", () => {
  const servers: CodeCivitasServer[] = [];
  const views: FakeView[] = [];
  afterEach(async () => {
    views.splice(0).forEach((v) => v.close());
    await Promise.all(servers.splice(0).map((s) => s.close()));
  });

  it("puts a type on the list, ticks it off, and tells the agent through look", async () => {
    const ws = workspace();
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, ackTimeoutMs: 1500, pollMs: 50 });
    servers.push(app);
    const opened = await app.open(ws.modelPath);
    const v = await FakeView.connect(opened.url);
    views.push(v);
    expect((await v.next("todos")).todos).toEqual([]);

    const price = typeId(ws.model, "PriceTable");
    v.send({ type: "todo.save", todo: { target: price, kind: "refactor", text: "Read prices from the database." } });
    const saved = await v.next("todos", (m) => m.todos.length === 1);
    expect(saved.todos[0]).toMatchObject({ id: 1, target: price, name: "Notes.Lib.PriceTable", kind: "refactor", done: false });
    expect((await app.look()).text).toContain(`To-do list of the user (1 open).`);
    expect((await app.look()).text).toContain(`- Refactor Notes.Lib.PriceTable = ${price}: Read prices from the database.`);

    // Only a type the model knows goes on the list; the view hears why not.
    v.send({ type: "todo.save", todo: { target: "t:nowhere", kind: "later", text: "" } });
    expect(await v.next("error")).toMatchObject({ code: "bad-todo", reason: "todo-not-type" });

    v.send({ type: "todo.save", todo: { id: 1, target: price, kind: "review", text: "" } });
    await v.next("todos", (m) => m.todos[0]?.kind === "review");
    v.send({ type: "todo.done", id: 1, done: true });
    await v.next("todos", (m) => m.todos[0]?.done === true);
    expect((await app.look()).text).not.toContain("To-do list");

    // A second window gets the list when it connects; the list outlives the server.
    const w = await FakeView.connect(opened.url);
    views.push(w);
    expect((await w.next("todos")).todos).toMatchObject([{ id: 1, done: true }]);
    v.send({ type: "todo.delete", id: 1 });
    await w.next("todos", (m) => m.todos.length === 0);
    expect(TodoStore.open(ws.home, ws.model.source.solution).list()).toEqual([]);
  });
});
