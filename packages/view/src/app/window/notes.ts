/**
 * The selection card's element, and the code notes and orders in it: the user decides, the agent writes, the server
 * follows.
 *
 * It is one part of `startWindow` (`../window.ts`), run once in the order of the page; what it shares with the other
 * parts goes through the context (`context.ts`).
 */

import { NOTE_ORDER_KINDS, NOTE_REASON_MAX, type NoteOrderKind, type TypeDetails } from "@codecivitas/core";
import { button, h } from "../../ui/dom.js";
import { NOTE_KIND_NAMES, NOTE_PROMPTS, noteLines, notePreview, noteWays } from "../notes.js";
import { orderSentence } from "../../i18n/core/orders.js";
import { w } from "../window-text.js";
import { RovingList } from "../../ui/roving-list.js";
import { share, type WindowContext } from "./context.js";

export function setupNotes(ctx: WindowContext): void {
  const { doc, $, lacks, unavailable, app, go, say, chatWith, agentName } = ctx;
  share(ctx, {
    get card() { return card; },
    get cardKey() { return cardKey; },
    set cardKey(value) { cardKey = value; },
    get noteDraft() { return noteDraft; },
    set noteDraft(value) { noteDraft = value; },
    get noteFocus() { return noteFocus; },
    set noteFocus(value) { noteFocus = value; },
    get notesKeyOf() { return notesKeyOf; },
    get goTo() { return goTo; },
    get copySentence() { return copySentence; },
    get openNote() { return openNote; },
    get closeNote() { return closeNote; },
    get noteList() { return noteList; },
    get noteForm() { return noteForm; },
  });

  // --- selection card ---------------------------------------------------------------------------------------

  const card = $("card");
  // The floors of a building in its card: one Tab stop, the arrows move in them.
  new RovingList(card, { rows: ".members button:not(:disabled)", current: ".current" });
  let cardKey = "";

  // --- code notes and orders: the user decides in the card, the agent writes, the server follows --------------

  /** The note being written in the card; kept while the card is rebuilt. */
  let noteDraft: { target: string; kind: NoteOrderKind; reason: string } | null = null;
  let noteFocus = false;
  const notesKeyOf = (id: string | undefined) =>
    id === undefined ? "" : JSON.stringify([app.orders.orders.filter((o) => o.target === id), app.orders.localNotes.filter((n) => n.target === id), app.orders.spelling, noteDraft?.target === id ? noteDraft.kind : null]);
  const goTo = (id: string) => {
    const i = app.indexOf(id);
    if (i !== undefined) go(i);
  };
  /** Copies the short sentence for the chat; the order itself comes from the server. */
  const copySentence = (what: string) =>
    navigator.clipboard.writeText(orderSentence()).then(
      () => say(w("sentenceCopied", { what, chat: chatWith() })),
      () => say(w("tellAgent", { what, agent: agentName(), sentence: orderSentence() })),
    );
  const openNote = (target: string, kind: NoteOrderKind = "keep") => {
    if (lacks("save")) return unavailable("save");
    noteDraft = { target, kind, reason: noteDraft?.target === target ? noteDraft.reason : "" };
    ctx.todoDraft = null;
    ctx.proposalDraft = null;
    noteFocus = true;
    cardKey = "";
    ctx.renderCard();
  };
  const closeNote = () => {
    noteDraft = null;
    cardKey = "";
    ctx.renderCard();
  };
  /** What the card says about notes and orders on the type, each with its way out. */
  const noteList = (d: TypeDetails): HTMLElement | null => {
    const lines = noteLines(app.orders, d.id, d, app.agent);
    if (lines.length === 0) return null;
    const box = h(doc, "div", { cls: "notes" });
    for (const l of lines) {
      const row = h(doc, "div", { cls: `noteline ${l.kind}`, text: l.text });
      const r = l.remove;
      if (r) {
        row.append(
          button(doc, "×", () => (r.order !== undefined ? app.withdrawOrder(r.order) : r.local ? app.deleteLocalNote(r.local.target, r.local.kind) : undefined), {
            cls: "remove",
            title: r.label,
            attrs: { "aria-label": r.label },
          }),
        );
      }
      box.append(row);
    }
    return box;
  };
  /** The form of a note: kind, reason, the line it becomes, and the three ways (agent, clipboard, local). */
  const noteForm = (d: TypeDetails): HTMLElement => {
    const draft = noteDraft!;
    const box = h(doc, "div", { cls: "noteform" });
    box.append(h(doc, "h3", { text: w("codeNote") }));
    const kinds = h(doc, "div", { cls: "opts", attrs: { role: "radiogroup", "aria-label": w("noteKind") } });
    for (const k of NOTE_ORDER_KINDS) {
      kinds.append(
        button(doc, NOTE_KIND_NAMES[k], () => {
          draft.kind = k;
          noteFocus = true;
          cardKey = "";
          ctx.renderCard();
        }, { title: k === "keep" ? w("noteKeepHint") : w("noteCautionHint"), attrs: { role: "radio", "aria-checked": String(draft.kind === k) } }),
      );
    }
    const text = h(doc, "textarea", { cls: "note-reason", attrs: { rows: "2", maxlength: String(NOTE_REASON_MAX), placeholder: NOTE_PROMPTS[draft.kind], "aria-label": w("noteReason") } }) as HTMLTextAreaElement;
    text.value = draft.reason;
    const preview = h(doc, "code", { cls: "preview" });
    const hint = h(doc, "div", { cls: "note" });
    const send = button(doc, app.agent ? w("sendTo", { agent: app.agent }) : w("sendToYours"), () => {
      app.sendOrder("add", draft.kind, d.id, draft.reason);
      noteDraft = null;
      void copySentence(w("orderMade"));
    }, { cls: "primary", title: app.agent ? w("sendHint", { agent: app.agent }) : w("sendHintYours") });
    const copyLine = button(doc, w("copyLine"), () => {
      const line = notePreview(app.orders, draft.kind, draft.reason);
      if (line) navigator.clipboard.writeText(line).then(() => say(w("lineCopied")), () => say(w("copyFailed")));
    }, { title: w("copyLineHint") });
    const local = button(doc, w("localNote"), () => {
      app.saveLocalNote(d.id, draft.kind, draft.reason);
      noteDraft = null;
      say(w("localNoteKept"));
    }, { title: w("localNoteHint") });
    const update = () => {
      draft.reason = text.value;
      const line = notePreview(app.orders, draft.kind, draft.reason);
      preview.textContent = line ?? "";
      preview.hidden = line === null;
      const ways = noteWays(app.orders, draft.kind, draft.reason);
      send.disabled = !ways.order;
      copyLine.disabled = !ways.copy;
      local.disabled = !ways.local;
      hint.textContent =
        line === null
          ? w("noSpelling")
          : draft.reason.trim() !== "" && ways.problem
            ? ways.problem
            : w("lineHint");
    };
    text.addEventListener("input", update);
    text.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeNote();
      } else if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        if (!send.disabled) send.click();
      }
    });
    update();
    box.append(kinds, text, preview, hint, h(doc, "div", { cls: "actions" }, send, copyLine, local, button(doc, w("cancel"), closeNote)));
    if (noteFocus) {
      noteFocus = false;
      queueMicrotask(() => {
        text.focus();
        text.setSelectionRange(text.value.length, text.value.length);
      });
    }
    return box;
  };
}
