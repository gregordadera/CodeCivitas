/**
 * Orders for code notes in the language of the window. Core writes the state of an order, the problem of a
 * reason and the sentence for the chat in English (`orderStateText`, `reasonProblem`, `ORDER_SENTENCE`); the window
 * says the same in German. The sentence the user pastes into the chat is the user's words, so it follows the window
 * too. The line of the note itself (`noteLine`, "// KEEP: …") is code and stays as the analyser writes it.
 */

import {
  NOTE_REASON_MAX,
  ORDER_SENTENCE,
  orderStateText as orderStateTextEn,
  reasonProblem as reasonProblemEn,
  type CodeOrder,
} from "@codecivitas/core";
import { locale } from "../i18n.js";
import { formatNumber } from "../../ui/number.js";
import { english } from "./english.js";

/** The German sentence for the chat; the tool name stays as the agent knows it. */
export const ORDER_SENTENCE_DE = "Bitte führe meine offenen CodeCivitas-Aufträge aus (codecivitas_look listet sie).";

/** "Please carry out my open CodeCivitas orders …" / "Bitte führe meine offenen CodeCivitas-Aufträge aus …". */
export function orderSentence(): string {
  return locale() === "de" ? ORDER_SENTENCE_DE : english(ORDER_SENTENCE);
}

/** Where an order stands, as core's `orderStateText` (same signature): "waiting for Claude" / "wartet auf Claude". */
export function orderStateText(order: CodeOrder, agent: string | null): string {
  if (locale() !== "de") return english(orderStateTextEn(order, agent));
  switch (order.state) {
    case "waiting":
      return agent ? `wartet auf ${agent}` : "wartet auf deinen Agenten";
    case "read":
      return agent ? `gelesen von ${agent}` : "gelesen von deinem Agenten";
    case "found":
      return order.action === "add" ? "Zeile in der Datei gefunden, noch nicht analysiert" : "Zeile aus der Datei verschwunden, noch nicht analysiert";
    case "confirmed":
      return "von der Analyse bestätigt";
    case "notSeen":
      return "noch nicht in der Datei gesehen";
  }
}

/** What is wrong with a reason, as core's `reasonProblem` (same signature); null when it is fine. */
export function reasonProblem(text: string): string | null {
  const problem = reasonProblemEn(text);
  if (problem === null || locale() !== "de") return problem === null ? null : english(problem);
  // Core knows two problems: an empty reason (its sentence for "") and one that is too long.
  return problem === reasonProblemEn("") ? "Sag in einem Satz, wer oder was ihn benutzt." : `Höchstens ${formatNumber(NOTE_REASON_MAX)} Zeichen.`;
}
