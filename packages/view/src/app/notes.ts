/**
 * Code notes and orders in the view: what the card says about a building, the line a note would become,
 * and the rows of the panel of the agent. The server keeps the orders and follows them; the view only shows them.
 * The line of a note (`// KEEP: …`) is code and stays as the analyser spells it; everything around it follows the
 * language of the window.
 *
 * No DOM here, tested in Node.
 */

import {
  isOpenOrder,
  memberShortOfId,
  noteLine,
  shortNameOfId,
  type CodeOrder,
  type LocalNote,
  type NoteOrderKind,
  type OrdersInfo,
  type TypeDetails,
} from "@codecivitas/core";
import { localTable, messages } from "../i18n/i18n.js";
import { orderStateText, reasonProblem } from "../i18n/core/orders.js";

const m = messages("notes", {
  keep: { en: "Keep", de: "Behalten" },
  caution: { en: "Caution", de: "Vorsicht" },
  keepWord: { en: "keep", de: "Behalten" },
  cautionWord: { en: "caution", de: "Vorsicht" },
  keepPrompt: { en: "Who or what uses it? e.g. Loaded by name from plugins.json.", de: "Wer oder was benutzt ihn? z. B. Wird per Name aus plugins.json geladen." },
  cautionPrompt: {
    en: "What must someone know before changing it? e.g. Field order is the wire format.",
    de: "Was muss man wissen, bevor man ihn ändert? z. B. Die Reihenfolge der Felder ist das Übertragungsformat.",
  },
  keptOnPurpose: { en: "Kept on purpose", de: "Bewusst behalten" },
  noteInCode: { en: "note in the code", de: "Vermerk im Code" },
  attribute: { en: "attribute", de: "Attribut" },
  attributeVia: { en: "attribute {via}", de: "Attribut {via}" },
  suppression: { en: "suppression", de: "unterdrückte Regel" },
  suppressionVia: { en: "suppression {via}", de: "unterdrückte Regel {via}" },
  codeNote: { en: "{what}: {text} ({how})", de: "{what}: {text} ({how})" },
  codeNoteBare: { en: "{what} ({how})", de: "{what} ({how})" },
  localNote: { en: "{kind}: {reason} (local note, only you)", de: "{kind}: {reason} (lokale Notiz, nur für dich)" },
  deleteLocal: { en: "Delete local note", de: "Lokale Notiz löschen" },
  addNote: { en: "{kind} note", de: "Vermerk „{kind}“" },
  removeNote: { en: "Remove {kind} note", de: "Vermerk „{kind}“ entfernen" },
  order: { en: "Order {id} · {what}: {state}", de: "Auftrag {id} · {what}: {state}" },
  withdraw: { en: "Withdraw order", de: "Auftrag zurückziehen" },
  clear: { en: "Clear from the list", de: "Aus der Liste entfernen" },
  removeShort: { en: "Remove {kind}", de: "„{kind}“ entfernen" },
});

export const NOTE_KIND_NAMES: Record<NoteOrderKind, string> = localTable(() => ({ keep: m("keep"), caution: m("caution") }));

/** What the user is asked for, per kind of note. */
export const NOTE_PROMPTS: Record<NoteOrderKind, string> = localTable(() => ({ keep: m("keepPrompt"), caution: m("cautionPrompt") }));

/** The kind inside a line: "keep" in English, as the window always wrote it; "Behalten" in German. */
const kindWord = (kind: NoteOrderKind) => (kind === "keep" ? m("keepWord") : m("cautionWord"));

/** How a note stands in the code: "note in the code", "attribute UsedImplicitly"; a form core does not know as it is. */
function howText(form: string, via: string | undefined): string {
  if (form === "comment") return m("noteInCode");
  if (form === "attribute") return via ? m("attributeVia", { via }) : m("attribute");
  if (form === "suppression") return via ? m("suppressionVia", { via }) : m("suppression");
  return via ? `${form} ${via}` : form;
}

/** One line of the card about notes and orders on a building. */
export interface NoteLine {
  text: string;
  /** What the line is: a note in the code, a local note, or an order. */
  kind: "code" | "local" | "order";
  /** A local note can be deleted, an order withdrawn or cleared. */
  remove?: { label: string; local?: { target: string; kind: NoteOrderKind }; order?: number };
}

/** The notes and orders the card names for a type: in the code, kept locally, on their way. */
export function noteLines(info: OrdersInfo, target: string, details: TypeDetails | null, agent: string | null): NoteLine[] {
  const out: NoteLine[] = [];
  for (const n of details?.id === target ? (details.notes ?? []) : []) {
    const what = n.kind === "keep" ? m("keptOnPurpose") : n.kind === "caution" ? m("caution") : n.kind;
    const how = howText(n.form, n.via);
    out.push({ kind: "code", text: n.text ? m("codeNote", { what, text: n.text, how }) : m("codeNoteBare", { what, how }) });
  }
  for (const n of info.localNotes) {
    if (n.target !== target) continue;
    out.push({ kind: "local", text: m("localNote", { kind: NOTE_KIND_NAMES[n.kind], reason: n.reason }), remove: { label: m("deleteLocal"), local: { target: n.target, kind: n.kind } } });
  }
  for (const o of info.orders) {
    if (o.target !== target) continue;
    const what = o.action === "add" ? m("addNote", { kind: NOTE_KIND_NAMES[o.kind] }) : m("removeNote", { kind: kindWord(o.kind) });
    out.push({ kind: "order", text: m("order", { id: o.id, what, state: orderStateText(o, agent) }), remove: { label: isOpenOrder(o) ? m("withdraw") : m("clear"), order: o.id } });
  }
  return out;
}

/** The line the note would become, or null when the model names no spelling for this kind. */
export function notePreview(info: OrdersInfo, kind: NoteOrderKind, reason: string): string | null {
  const example = info.spelling[kind];
  if (!example) return null;
  return noteLine(example, reason.trim() === "" ? "…" : reason);
}

/** Which ways the form offers, and why one is not possible. */
export function noteWays(info: OrdersInfo, kind: NoteOrderKind, reason: string): { order: boolean; copy: boolean; local: boolean; problem: string | null } {
  const problem = reasonProblem(reason);
  const spelled = info.spelling[kind] !== undefined;
  return { order: spelled && problem === null, copy: spelled && problem === null, local: problem === null, problem };
}

/** Rows of the panel of the agent: open orders first, then the rest, newest first within each. */
export function orderRows(info: OrdersInfo, agent: string | null): { order: CodeOrder; title: string; state: string; open: boolean }[] {
  const rank = (o: CodeOrder) => (isOpenOrder(o) ? 0 : 1);
  return [...info.orders]
    .sort((a, b) => rank(a) - rank(b) || b.id - a.id)
    .map((o) => ({
      order: o,
      title: `${o.id} · ${o.action === "add" ? NOTE_KIND_NAMES[o.kind] : m("removeShort", { kind: kindWord(o.kind) })} · ${shortName(o.name, o.target)}`,
      state: orderStateText(o, agent),
      open: isOpenOrder(o),
    }));
}

/** Local notes with the names of their targets, sorted by name. */
export function localRows(info: OrdersInfo): (LocalNote & { short: string })[] {
  return [...info.localNotes].sort((a, b) => a.name.localeCompare(b.name)).map((n) => ({ ...n, short: shortName(n.name, n.target) }));
}

/** "Shop.Billing.InvoiceService.Issue" → "InvoiceService.Issue" for a member (ID `m:…`), the simple name for a type. */
export function shortName(name: string, id: string): string {
  const path = id.startsWith("m:") ? memberShortOfId(id) : shortNameOfId(id);
  if (path !== null) return path;
  const parts = name.replace(/<.*>/, "").split(".");
  return parts.slice(id.startsWith("m:") ? -2 : -1).join(".");
}
