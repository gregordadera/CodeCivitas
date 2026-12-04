/**
 * The one line of the window about the city planning by the agent: the offer while the city is not
 * planned, the progress while an agent plans, nothing when all is planned or the server does not say. Pure, no DOM.
 */

import type { PlanningState } from "@codecivitas/core";
import { capital, formatList, messages } from "../i18n/i18n.js";

const t = messages("planning-line", {
  about: { en: "about {count} tokens", de: "etwa {count} Token" },
  cost: { en: "Planning what is open costs {agent} {about}; it plans only when you ask.", de: "Das Offene zu planen kostet {agent} {about}; geplant wird nur, wenn du darum bittest." },
  costYourAgent: { en: "Planning what is open costs your agent {about}; it plans only when you ask.", de: "Das Offene zu planen kostet deinen Agenten {about}; geplant wird nur, wenn du darum bittest." },
  planning: { en: "{agent} is planning the city", de: "{agent} plant die Stadt" },
  planningYourAgent: { en: "Your agent is planning the city", de: "Dein Agent plant die Stadt" },
  districtsDone: { en: { one: "{subject}: {done} of {count} district", other: "{subject}: {done} of {count} districts" }, de: { one: "{subject}: {done} von {count} Viertel", other: "{subject}: {done} von {count} Vierteln" } },
  typesDone: { en: { one: "{subject}: {done} of {count} type", other: "{subject}: {done} of {count} types" }, de: { one: "{subject}: {done} von {count} Typ", other: "{subject}: {done} von {count} Typen" } },
  // The short forms of the footer when the whole sentence does not fit; the tooltip has it all.
  notPlannedShort: { en: "City not planned yet", de: "Stadt noch nicht geplant" },
  partlyShort: { en: "{open} not planned yet", de: "{open} noch nicht geplant" },
  notPlanned: { en: "The city is not planned yet ({about}). Ask {agent} to plan it.", de: "Die Stadt ist noch nicht geplant ({about}). Bitte {agent}, sie zu planen." },
  notPlannedYourAgent: { en: "The city is not planned yet ({about}). Ask your agent to plan it.", de: "Die Stadt ist noch nicht geplant ({about}). Bitte deinen Agenten, sie zu planen." },
  districts: { en: { one: "{count} district", other: "{count} districts" }, de: { one: "{count} Viertel", other: "{count} Viertel" } },
  types: { en: { one: "{count} type", other: "{count} types" }, de: { one: "{count} Typ", other: "{count} Typen" } },
  partly: {
    en: { one: "{open} not planned yet ({about}). Ask {agent} to plan it.", other: "{open} not planned yet ({about}). Ask {agent} to plan them." },
    de: { one: "{open} noch nicht geplant ({about}). Bitte {agent}, das zu planen.", other: "{open} noch nicht geplant ({about}). Bitte {agent}, sie zu planen." },
  },
  partlyYourAgent: {
    en: { one: "{open} not planned yet ({about}). Ask your agent to plan it.", other: "{open} not planned yet ({about}). Ask your agent to plan them." },
    de: { one: "{open} noch nicht geplant ({about}). Bitte deinen Agenten, das zu planen.", other: "{open} noch nicht geplant ({about}). Bitte deinen Agenten, sie zu planen." },
  },
});

export interface PlanningLine {
  text: string;
  /** Tooltip: the rough cost for the agent. */
  title: string;
  /**
   * A few words for a footer without room for `text` ("City not planned yet"); the window then puts `text` into the
   * tooltip before `title`. Absent when `text` is short already (the progress of an agent that plans).
   */
  short?: string;
}

/** "about 81,000 tokens": hundreds below a thousand, else thousands. Also the cost in the start check. */
export function about(tokens: number): string {
  const rounded = tokens < 1000 ? Math.max(100, Math.round(tokens / 100) * 100) : Math.round(tokens / 1000) * 1000;
  return t("about", { count: rounded });
}

export function planningLine(state: PlanningState | undefined, agent: string | null): PlanningLine | null {
  if (!state) return null;
  const open = state.openDistricts + state.openTypes;
  if (open === 0) return null;
  const cost = about(state.tokens);
  const title = agent ? t("cost", { agent, about: cost }) : t("costYourAgent", { about: cost });
  if (state.active) {
    const subject = agent ? t("planning", { agent: capital(agent) }) : t("planningYourAgent");
    if (state.openDistricts > 0) return { text: t("districtsDone", { subject, done: state.districts - state.openDistricts, count: state.districts }), title };
    return { text: t("typesDone", { subject, done: state.types - state.openTypes, count: state.types }), title };
  }
  if (state.openDistricts === state.districts && state.openTypes === state.types) {
    return { text: agent ? t("notPlanned", { about: cost, agent }) : t("notPlannedYourAgent", { about: cost }), title, short: t("notPlannedShort") };
  }
  const parts: string[] = [];
  if (state.openDistricts > 0) parts.push(t("districts", { count: state.openDistricts }));
  if (state.openTypes > 0) parts.push(t("types", { count: state.openTypes }));
  const what = formatList(parts);
  return { text: agent ? t("partly", { count: open, open: what, about: cost, agent }) : t("partlyYourAgent", { count: open, open: what, about: cost }), title, short: t("partlyShort", { open: what }) };
}
