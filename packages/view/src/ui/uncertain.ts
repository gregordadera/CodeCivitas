/**
 * Why a relation is uncertain, in the words of the window: the provider names a reason per
 * uncertain relation (`edges[].uncertainReason`). A reason this table does not know is shown as written.
 * No DOM here.
 */

import { messages } from "../i18n/i18n.js";

const m = messages("uncertain", {
  implementedOutside: { en: "no type of the solution implements it", de: "kein Typ der Solution implementiert es" },
  uncertainBecause: { en: "uncertain: {reason}", de: "unsicher: {reason}" },
  uncertain: { en: "uncertain", de: "unsicher" },
});

const KNOWN: Record<string, "implementedOutside"> = { implementedOutside: "implementedOutside" };

/** "no type of the solution implements it", or the reason as written. */
export function uncertainReasonText(reason: string): string {
  const key = KNOWN[reason];
  return key ? m(key) : reason;
}

/** "uncertain: no type of the solution implements it", or "uncertain" without a reason. */
export function uncertainText(reason: string | undefined): string {
  return reason ? m("uncertainBecause", { reason: uncertainReasonText(reason) }) : m("uncertain");
}
