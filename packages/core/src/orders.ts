/**
 * Code notes and orders: the pure part. The user decides that some code stays (`keep`) or needs care
 * (`caution`); an agent writes the note into the code; CodeCivitas follows it in the file and in the next analysis.
 *
 * - The spelling of a note comes from the model (`analyses.notes.syntax`, decided by the analyser), never from
 *   this file. Without it there is no line to write; the view then offers a local note only.
 * - An order is done when the city shows it, not when the agent says so: first the line in the file (`found`), then
 *   the note in a newer model (`confirmed`).
 */

import type { NotesAnalysis } from "./model.js";
import { NOTE_ORDER_KINDS, NOTE_REASON_MAX, type CodeOrder, type NoteOrderKind, type OrderState } from "./protocol.js";
import { noteMatcher, type Note } from "./usage.js";

/** One line, no double quotes (they end the value in the analyser's spelling), no surrounding spaces. */
export function cleanReason(text: string): string {
  return text.replace(/\s+/g, " ").replace(/"/g, "'").trim();
}

/** Why a reason cannot be used, or null. */
export function reasonProblem(text: string): string | null {
  const r = cleanReason(text);
  if (r === "") return "Say in one sentence who or what uses it.";
  if (r.length > NOTE_REASON_MAX) return `At most ${NOTE_REASON_MAX} characters.`;
  return null;
}

/** The line of a note: the analyser's example with the reason in place of `<reason>`. */
export function noteLine(example: string, reason: string): string {
  return example.replace("<reason>", cleanReason(reason)).trim();
}

/**
 * The spelling per kind the view may offer: the analyser's example, but only when a line built from it is found
 * again by the analyser's own pattern. Otherwise the agent would write a line the next analysis does not see.
 */
export function spellingOf(analysis: NotesAnalysis | undefined): Partial<Record<NoteOrderKind, string>> {
  const out: Partial<Record<NoteOrderKind, string>> = {};
  const match = noteMatcher(analysis);
  for (const kind of NOTE_ORDER_KINDS) {
    const example = analysis?.syntax?.[kind]?.example;
    if (typeof example !== "string" || !example.includes("<reason>")) continue;
    const probe = "Loaded by name from a plugin list.";
    const found = match(`    ${noteLine(example, probe)}`);
    if (found?.kind === kind && (found.reason === undefined || found.reason === probe)) out[kind] = example;
  }
  return out;
}

/** States in which an order still waits for the agent. */
export const OPEN_ORDER_STATES: readonly OrderState[] = ["waiting", "read", "notSeen"];
export const isOpenOrder = (o: CodeOrder) => OPEN_ORDER_STATES.includes(o.state);

const same = (a: string | undefined, b: string) => a !== undefined && cleanReason(a) === cleanReason(b);

/** How far from the line of the model a note may be found: lines above may have been added or removed since. */
const NEAR = 30;

/**
 * Is the order carried out in the file? For `add`: a note of the kind with the same reason near the declaration.
 * For `remove`: no such note there any more. `lines` is the whole file; the analyser's pattern finds the notes.
 */
export function orderDoneInFile(order: CodeOrder, lines: readonly string[], analysis: NotesAnalysis | undefined): boolean {
  const match = noteMatcher(analysis);
  const from = Math.max(0, order.line - 1 - NEAR);
  const to = Math.min(lines.length, order.line + NEAR);
  let present = false;
  for (let i = from; i < to && !present; i++) {
    const line = lines[i]!;
    const m = match(line);
    present = m?.kind === order.kind && (m.reason === undefined ? line.trim() === order.comment : same(m.reason, order.reason));
  }
  return order.action === "add" ? present : !present;
}

/**
 * Does a newer analysis show the order? `notes` are the notes of the target in that model. Null when the model has
 * no analysis of notes: then it cannot tell.
 */
export function orderConfirmed(order: CodeOrder, notes: readonly Note[] | undefined, analysed: boolean): boolean | null {
  if (!analysed) return null;
  const has = (notes ?? []).some((n) => n.kind === order.kind && (n.form !== "comment" || n.text === undefined || same(n.text, order.reason)));
  if (order.action === "add") return has;
  return !(notes ?? []).some((n) => n.kind === order.kind && n.form === "comment");
}

/** What the user reads about an order, with the agent's name where it helps. */
export function orderStateText(order: CodeOrder, agent: string | null): string {
  const who = agent ?? "your agent";
  switch (order.state) {
    case "waiting":
      return `waiting for ${who}`;
    case "read":
      return `read by ${who}`;
    case "found":
      return order.action === "add" ? "line found in the file, not yet analysed" : "line gone from the file, not yet analysed";
    case "confirmed":
      return "confirmed by the analysis";
    case "notSeen":
      return "not seen yet in the file";
  }
}

const KIND_WORD: Record<NoteOrderKind, string> = { keep: "keep", caution: "caution" };

/** The order in the words the agent gets from `codecivitas_look`: file, place, the exact line, the rules. */
export function orderText(order: CodeOrder): string {
  const what = order.action === "add" ? `add a ${KIND_WORD[order.kind]} note` : `remove a ${KIND_WORD[order.kind]} note that is no longer needed`;
  const head = `Order ${order.id} (${what}) for ${order.name} = ${order.target}`;
  if (order.action === "add") {
    return [
      `${head}: in ${order.file}, insert this line on its own line directly above the declaration (line ${order.line} in the last analysis; above its attributes, if it has any), with the indentation of the declaration:`,
      order.comment,
      "Change nothing else.",
    ].join("\n");
  }
  return [`${head}: in ${order.file}, delete this line above the declaration (near line ${order.line}):`, order.comment, "Change nothing else."].join("\n");
}

/** The short sentence the user pastes into the chat; the order itself comes from the server. */
export const ORDER_SENTENCE = "Please carry out my open CodeCivitas orders (codecivitas_look lists them).";
