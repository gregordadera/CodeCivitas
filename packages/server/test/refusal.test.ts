/**
 * Which sentence a refusal says: the stores name the reason and the values of the English
 * sentences a person can meet in the window, and the message keeps its English text, so an older window reads what
 * it always read.
 */
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ERROR_REASONS, NOTE_REASON_MAX } from "@codecivitas/core";
import { BookmarkStore } from "../src/bookmarks.js";
import { NoteStore } from "../src/orders.js";
import { reason, reasonOf, withReason } from "../src/refusal.js";
import { TodoStore, TODOS_MAX } from "../src/todos.js";
import { shopWorkspace } from "./fixtures.js";

/** The error a call throws, with the fields its `error` message gets. */
function refusal(call: () => unknown): { message: string; reason?: string; values?: Record<string, string | number> } {
  try {
    call();
  } catch (e) {
    return { message: (e as Error).message, ...reasonOf(e) };
  }
  throw new Error("no refusal");
}

describe("the reason of a refusal", () => {
  it("travels on the error thrown, and only a known one", () => {
    expect(reasonOf(withReason(new Error("x"), "tour-no-file"))).toEqual({ reason: "tour-no-file" });
    expect(reasonOf(withReason(new Error("x"), "todo-full", { max: 3 }))).toEqual({ reason: "todo-full", values: { max: 3 } });
    expect(reasonOf(new Error("plain"))).toEqual({});
    expect(reasonOf("not an error")).toEqual({});
    expect(reasonOf(withReason(new Error("x"), "no-such-reason" as never))).toEqual({});
    expect(reason("note-limit", { max: 2 })).toEqual({ reason: "note-limit", values: { max: 2 } });
    // Reasons are stable words: lower case with hyphens, each once.
    expect(new Set(ERROR_REASONS).size).toBe(ERROR_REASONS.length);
    for (const r of ERROR_REASONS) expect(r).toMatch(/^[a-z]+(-[a-z]+)+$/);
  });

  it("is named by the bookmarks, the notes and the to-do list", () => {
    const ws = shopWorkspace();
    const bookmarks = BookmarkStore.open(ws.home, ws.slnPath);
    expect(refusal(() => bookmarks.save({ name: "", lens: "relations", select: [] }))).toEqual({
      message: "A bookmark needs a name of 1 to 80 characters, a lens and at most 50 symbols.",
      reason: "bookmark-invalid",
      values: { nameMax: 80, symbolsMax: 50 },
    });

    const notes = NoteStore.open(ws.home, join(ws.dir, "Shop.sln"));
    const target = { name: "Shop.Price", file: "Price.cs", line: 1 };
    expect(refusal(() => notes.create({ action: "add", kind: "keep", target: "t:x", reason: "  " }, target, "x"))).toEqual({ message: "Say in one sentence who or what uses it.", reason: "note-reason-empty" });
    expect(refusal(() => notes.saveLocal({ target: "t:x", kind: "keep", reason: "y".repeat(NOTE_REASON_MAX + 1) }, "X"))).toEqual({
      message: `At most ${NOTE_REASON_MAX} characters.`,
      reason: "note-reason-long",
      values: { max: NOTE_REASON_MAX },
    });
    // A refusal of a malformed message (no person meets it) keeps its English text without a reason.
    expect(refusal(() => notes.create({ action: "nope", kind: "keep", target: "t:x", reason: "x" }, target, "x"))).toEqual({ message: "An order adds or removes a code note." });

    const todos = TodoStore.open(ws.home, ws.slnPath);
    expect(refusal(() => todos.save({ id: 7, kind: "later", text: "" }, ""))).toEqual({ message: "There is no to-do 7.", reason: "todo-unknown", values: { id: "7" } });
    for (let i = 0; i < TODOS_MAX; i++) todos.save({ target: `t:${i}`, kind: "later", text: "" }, `T${i}`);
    expect(refusal(() => todos.save({ target: "t:one-more", kind: "later", text: "" }, "One"))).toEqual({
      message: `The to-do list is full (${TODOS_MAX}). Tick off or delete some first.`,
      reason: "todo-full",
      values: { max: TODOS_MAX },
    });
  });
});
