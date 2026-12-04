/**
 * What a window says once its server is gone for good or for long (`ServerLost`, final check before 0.1). Pure, no
 * DOM. Before, such a tab said "disconnected, retrying …" for as long as it lived, also when a new start had taken the
 * address and no attempt could ever succeed.
 *
 * - `restarted`: the tab belongs to an earlier start. Where the current window is, for both ways CodeCivitas runs
 *   (started in a terminal, or by an agent).
 * - `ended`: nothing runs. What to do, and that a computer that only slept needs nothing.
 */

import type { ServerLost } from "../bridge/types.js";
import { messages } from "../i18n/i18n.js";

const t = messages("server-lost", {
  restartedTitle: { en: "This tab belongs to an earlier start of CodeCivitas", de: "Dieser Tab gehört zu einem früheren Start von CodeCivitas" },
  restartedText: {
    en: "CodeCivitas was started again, and every start has a new address. Use the tab the new start opened, or the address on its line \"Window\" in the terminal, or ask your agent to open the city. You can close this tab.",
    de: "CodeCivitas wurde neu gestartet, und jeder Start hat eine neue Adresse. Nimm den Tab, den der neue Start geöffnet hat, oder die Adresse aus seiner Zeile „Window“ im Terminal, oder bitte deinen Agenten, die Stadt zu öffnen. Diesen Tab kannst du schließen.",
  },
  restartedShort: { en: "tab of an earlier start", de: "Tab eines früheren Starts" },
  endedTitle: { en: "CodeCivitas is not running any more", de: "CodeCivitas läuft nicht mehr" },
  endedText: {
    en: "You can still look around, but code, analysis and your agent do not reach this tab. Start CodeCivitas again, or ask your agent to open the city, and use the tab that opens: a new start has a new address. If the computer only slept, this tab reconnects by itself.",
    de: "Du kannst dich weiter umsehen, aber Code, Analyse und dein Agent erreichen diesen Tab nicht. Starte CodeCivitas neu oder bitte deinen Agenten, die Stadt zu öffnen, und nimm den Tab, der sich öffnet: Ein neuer Start hat eine neue Adresse. Hat der Rechner nur geschlafen, verbindet sich dieser Tab von selbst wieder.",
  },
  endedShort: { en: "CodeCivitas is not running", de: "CodeCivitas läuft nicht" },
});

export interface LostWords {
  title: string;
  text: string;
  /** For the data state in the location bar, in place of "disconnected, retrying …". */
  short: string;
}

export function lostWords(lost: ServerLost): LostWords {
  return lost === "restarted"
    ? { title: t("restartedTitle"), text: t("restartedText"), short: t("restartedShort") }
    : { title: t("endedTitle"), text: t("endedText"), short: t("endedShort") };
}
