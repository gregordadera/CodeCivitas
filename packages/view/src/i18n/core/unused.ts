/**
 * The approximation of the lens Unused (stage 1) in the language of the window. Core writes its summary in English
 * (`unusedSummary`) for `look` and the agent; the window says the same in German.
 */

import { unusedSummary, type UnusedApproximation } from "@codecivitas/core";
import { locale, messages } from "../i18n.js";
import { english } from "./english.js";

const m = messages("core.unused", {
  types: {
    en: { one: "{count} type without incoming relations", other: "{count} types without incoming relations" },
    de: { one: "{count} Typ ohne eingehende Beziehungen", other: "{count} Typen ohne eingehende Beziehungen" },
  },
  withPublic: {
    en: { one: "{count} type without incoming relations ({public} public)", other: "{count} types without incoming relations ({public} public)" },
    de: { one: "{count} Typ ohne eingehende Beziehungen ({public} öffentlich)", other: "{count} Typen ohne eingehende Beziehungen ({public} öffentlich)" },
  },
  aboutLines: { en: { one: "about {count} line", other: "about {count} lines" }, de: { one: "etwa {count} Zeile", other: "etwa {count} Zeilen" } },
  atLeastLines: { en: { one: "at least {count} line", other: "at least {count} lines" }, de: { one: "mindestens {count} Zeile", other: "mindestens {count} Zeilen" } },
});

/** "37 types without incoming relations (12 public), about 1,840 lines" / "37 Typen ohne eingehende Beziehungen (12 öffentlich), etwa 1.840 Zeilen". */
export function unusedSummaryL(a: UnusedApproximation): string {
  if (locale() !== "de") return english(unusedSummary(a));
  const total = a.noIncoming + a.noIncomingPublic;
  const parts = [a.noIncomingPublic > 0 ? m("withPublic", { count: total, public: a.noIncomingPublic }) : m("types", { count: total })];
  if (a.lines > 0) parts.push(m(a.linesAtLeast ? "atLeastLines" : "aboutLines", { count: a.lines }));
  return parts.join(", ");
}
