/**
 * The to-do list in the card (T): the form of an entry and the open entries of a building; the server keeps the list.
 *
 * It is one part of `startWindow` (`../window.ts`), run once in the order of the page; what it shares with the other
 * parts goes through the context (`context.ts`).
 */

import { NodeKind, TODO_KINDS, TODO_TEXT_MAX, type TodoItem, type TodoKind } from "@codecivitas/core";
import { button, h } from "../../ui/dom.js";
import { TODO_COLORS, TODO_KIND_HINTS, TODO_KIND_NAMES, TODO_PROMPTS, todoRequest, todosOf } from "../todos.js";
import type { ConstructionFilter } from "../construction.js";
import { w } from "../window-text.js";
import { share, type WindowContext } from "./context.js";

export function setupTodoList(ctx: WindowContext): void {
  const { doc, lacks, unavailable, app, city, say, chatWith, agentName } = ctx;
  share(ctx, {
    get todoDraft() { return todoDraft; },
    set todoDraft(value) { todoDraft = value; },
    get todoFocus() { return todoFocus; },
    set todoFocus(value) { todoFocus = value; },
    get todoFilter() { return todoFilter; },
    set todoFilter(value) { todoFilter = value; },
    get siteFilter() { return siteFilter; },
    set siteFilter(value) { siteFilter = value; },
    get constructionTick() { return constructionTick; },
    set constructionTick(value) { constructionTick = value; },
    get trailTick() { return trailTick; },
    set trailTick(value) { trailTick = value; },
    get todoShowDone() { return todoShowDone; },
    set todoShowDone(value) { todoShowDone = value; },
    get todosKeyOf() { return todosKeyOf; },
    get openTodo() { return openTodo; },
    get closeTodo() { return closeTodo; },
    get openTodoForSelection() { return openTodoForSelection; },
    get copyText() { return copyText; },
    get todoList() { return todoList; },
    get todoForm() { return todoForm; },
  });

  // --- to-do list: types the user remembers for later; the server keeps the list -------------------------------

  /** The entry being written in the card (with `id`: being changed); kept while the card is rebuilt. */
  let todoDraft: { target: string; kind: TodoKind; text: string; id?: number } | null = null;
  let todoFocus = false;
  /** What the panel Places shows of the list: one kind or all, done entries or not. */
  let todoFilter: TodoKind | null = null;
  /** What the panel Places lists of the buildings under construction, and a counter that ages "2 min ago". */
  let siteFilter: ConstructionFilter = "all";
  let constructionTick = 0;
  /** Counts the 10 s steps in which the footprints' "12 s ago" is drawn again. */
  let trailTick = 0;
  let todoShowDone = false;
  const todosKeyOf = (id: string | undefined) =>
    id === undefined ? "" : JSON.stringify([todosOf(app.todos, id), todoDraft?.target === id ? [todoDraft.kind, todoDraft.id ?? null] : null]);
  const openTodo = (target: string, entry?: TodoItem) => {
    const fresh = todoDraft?.target === target && todoDraft.id === undefined;
    todoDraft = entry ? { target, kind: entry.kind, text: entry.text, id: entry.id } : { target, kind: fresh ? todoDraft!.kind : "refactor", text: fresh ? todoDraft!.text : "" };
    ctx.noteDraft = null;
    ctx.proposalDraft = null;
    todoFocus = true;
    ctx.cardKey = "";
    ctx.renderCard();
  };
  const closeTodo = () => {
    todoDraft = null;
    ctx.cardKey = "";
    ctx.renderCard();
  };
  /** T and the command: the form for the one selected building, or away with it. */
  const openTodoForSelection = () => {
    if (lacks("save")) return unavailable("save");
    const sel = app.scene.select;
    const i = sel.length === 1 ? app.indexOf(sel[0]!) : undefined;
    if (i === undefined || city()?.kind[i] !== NodeKind.Building) return say(w("todoSelectOne"));
    const draft = todoDraft;
    if (draft && draft.target === sel[0] && draft.id === undefined) closeTodo();
    else openTodo(sel[0]!);
  };
  const copyText = (text: string, what: string) =>
    navigator.clipboard.writeText(text).then(
      () => say(w("pasteInto", { what, chat: chatWith() })),
      () => say(w("tellAgentText", { agent: agentName(), text })),
    );
  /** The open entries on a building, in the card: a click changes one, ✓ ticks it off. */
  const todoList = (target: string): HTMLElement | null => {
    const open = todosOf(app.todos, target).filter((t) => !t.done);
    if (open.length === 0) return null;
    const box = h(doc, "div", { cls: "notes" });
    for (const t of open) {
      const name = `${TODO_KIND_NAMES[t.kind]}${t.text ? `: ${t.text}` : ""}`;
      const row = h(doc, "div", { cls: "noteline todo" });
      row.style.borderLeftColor = TODO_COLORS[t.kind];
      row.append(
        button(doc, w("todoEntry", { name }), () => openTodo(target, t), { cls: "link", title: w("todoChange") }),
        button(doc, "✓", () => {
          app.setTodoDone(t.id, true);
          say(w("todoTicked", { name }));
        }, { cls: "remove", title: w("tickOff"), attrs: { "aria-label": w("tickOffName", { name }) } }),
      );
      box.append(row);
    }
    return box;
  };
  /** The form of an entry: kind, an optional text; a changed entry can also be copied as a request, or deleted. */
  const todoForm = (target: string): HTMLElement => {
    const draft = todoDraft!;
    const box = h(doc, "div", { cls: "noteform todoform" });
    box.append(h(doc, "h3", { text: draft.id === undefined ? w("todoList") : w("todoChangeTitle") }));
    const kinds = h(doc, "div", { cls: "opts", attrs: { role: "radiogroup", "aria-label": w("todoKind") } });
    for (const k of TODO_KINDS) {
      const b = button(doc, TODO_KIND_NAMES[k], () => {
        draft.kind = k;
        todoFocus = true;
        ctx.cardKey = "";
        ctx.renderCard();
      }, { title: TODO_KIND_HINTS[k], attrs: { role: "radio", "aria-checked": String(draft.kind === k) } });
      b.style.setProperty("--todo", TODO_COLORS[k]);
      kinds.append(b);
    }
    const text = h(doc, "input", { cls: "todo-text", attrs: { type: "text", maxlength: String(TODO_TEXT_MAX), placeholder: TODO_PROMPTS[draft.kind], "aria-label": w("todoWhat") } }) as HTMLInputElement;
    text.value = draft.text;
    text.addEventListener("input", () => (draft.text = text.value));
    const save = button(doc, draft.id === undefined ? w("remember") : w("save"), () => {
      app.saveTodo(target, draft.kind, draft.text, draft.id);
      say(draft.id === undefined ? w("todoAdded", { kind: TODO_KIND_NAMES[draft.kind] }) : w("todoChanged"));
      closeTodo();
    }, { cls: "primary", title: w("todoSaveHint") });
    const actions = h(doc, "div", { cls: "actions" }, save);
    const entry = draft.id === undefined ? undefined : app.todos.find((t) => t.id === draft.id);
    if (entry) {
      actions.append(
        button(doc, w("copyRequest"), () => void copyText(todoRequest({ ...entry, kind: draft.kind, text: draft.text.trim() }), w("requestCopied")), { title: app.agent ? w("copyRequestHint", { agent: app.agent }) : w("copyRequestHintYours") }),
        button(doc, w("delete"), () => {
          app.deleteTodo(entry.id);
          say(w("todoDeleted"));
          closeTodo();
        }, { title: w("deleteEntry") }),
      );
    }
    actions.append(button(doc, w("cancel"), closeTodo));
    text.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeTodo();
      } else if (e.key === "Enter") {
        e.preventDefault();
        save.click();
      }
    });
    box.append(kinds, text, h(doc, "div", { cls: "note", text: w("todoNote") }), actions);
    if (todoFocus) {
      todoFocus = false;
      queueMicrotask(() => {
        text.focus();
        text.setSelectionRange(text.value.length, text.value.length);
      });
    }
    return box;
  };
}
