/**
 * Sentences of tours that core writes in English and the window shows (`tourQuestionSentence`): in the language of
 * the window, since the user copies them into the chat as their own words. The texts of the stations, their titles
 * and the questions are words of the agent or the user and are never translated; `stationText`, `tourSentences` and
 * `tourTextRuns` only choose and split them.
 */

import { tourQuestionSentence } from "@codecivitas/core";
import { locale } from "../i18n.js";
import { formatNumber } from "../../ui/number.js";
import { english } from "./english.js";

/**
 * "I asked a question at station 2/5 of the tour in CodeCivitas; read it with codecivitas_look." / "Ich habe an
 * Station 2/5 der Tour in CodeCivitas eine Frage gestellt; lies sie mit codecivitas_look." Same signature as core.
 */
export function tourQuestion(station: number, of: number, agentTool = "codecivitas_look"): string {
  if (locale() !== "de") return english(tourQuestionSentence(station, of, agentTool));
  return `Ich habe an Station ${formatNumber(station)}/${formatNumber(of)} der Tour in CodeCivitas eine Frage gestellt; lies sie mit ${agentTool}.`;
}
