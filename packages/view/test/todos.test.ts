import { describe, expect, it } from "vitest";
import type { TodoItem } from "@codecivitas/core";
import { todoCounts, todoPins, todoRequest, todoRows, todosOf } from "../src/app/todos.js";

const T = "t:Shop.Core|Shop.Billing.InvoiceService";
const todo = (id: number, over: Partial<TodoItem> = {}): TodoItem => ({
  id,
  target: T,
  name: "Shop.Billing.InvoiceService",
  kind: "refactor",
  text: "",
  done: false,
  createdAt: "2026-11-26T10:00:00Z",
  changedAt: `2026-11-26T10:00:0${id}Z`,
  ...over,
});

describe("to-do list in the view", () => {
  it("turns an entry into a request for the chat", () => {
    expect(todoRequest(todo(1, { text: "Split issuing from sending." }))).toBe("Please refactor Shop.Billing.InvoiceService: Split issuing from sending.");
    expect(todoRequest(todo(1, { kind: "test" }))).toBe("Please write tests for Shop.Billing.InvoiceService.");
    expect(todoRequest(todo(1, { kind: "later" }))).toBe("Please look at Shop.Billing.InvoiceService.");
  });

  it("lists the open entries in the order they were made, done ones only on request, the last ticked first", () => {
    const list = [todo(3, { done: true }), todo(2, { kind: "test", target: "t:gone", name: "Old.Name" }), todo(1, { text: "Split it." }), todo(4, { done: true })];
    const known = (id: string) => id !== "t:gone";
    expect(todoRows(list, known).map((r) => r.item.id)).toEqual([1, 2]);
    expect(todoRows(list, known, { done: true }).map((r) => r.item.id)).toEqual([1, 2, 4, 3]);
    expect(todoRows(list, known, { kind: "test" }).map((r) => r.item.id)).toEqual([2]);
    const [first, second] = todoRows(list, known);
    expect(first).toMatchObject({ title: "Refactor · InvoiceService", detail: "Split it.", known: true });
    expect(second).toMatchObject({ title: "Test · Name", detail: "not in the model now", known: false });
    expect(todoCounts(list)).toEqual({ open: 2, done: 2, byKind: { refactor: 1, review: 0, test: 1, later: 0 } });
    expect(todosOf(list, T).map((t) => t.id)).toEqual([1, 3, 4]);
  });

  it("puts one pin on a building with open entries, its kinds in a fixed order", () => {
    const pins = todoPins([todo(1, { kind: "test" }), todo(2, { text: "Split it." }), todo(3, { kind: "test" }), todo(4, { target: "t:b", done: true })]);
    expect(pins).toEqual([{ target: T, kinds: ["refactor", "test"], count: 3, lines: ["Test", "Refactor: Split it.", "Test"] }]);
  });
});
