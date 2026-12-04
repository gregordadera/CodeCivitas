/**
 * Words of the city gates (lens Path) in the language of the window. Core writes them in English (`START_KIND_TEXT`,
 * `startOriginText`, `startKindsText`, `gatesSummaryText`), the words `look` and the agent read; the window says the
 * same in German. A test fails when core adds a kind of start without German words here.
 */

import {
  START_KIND_TEXT,
  GATE_KINDS,
  ROOT_KINDS_ONLY,
  startKindsText as startKindsTextEn,
  startOriginText as startOriginTextEn,
  gatesSummaryText as gatesSummaryTextEn,
  topLevelText as topLevelTextEn,
  type GateCounts,
  type GatesResult,
  type Start,
  type StartKind,
  type TopLevelStart,
} from "@codecivitas/core";
import { formatList, localTable, locale } from "../i18n.js";
import { formatNumber } from "../../ui/number.js";
import { english, englishTable } from "./english.js";
import type { Gender } from "./townscape.js";

type KindText = (typeof START_KIND_TEXT)[StartKind];

/** German words of each kind of start: singular, plural, what it means, and the gender of the noun. */
export const START_KIND_TEXT_DE: Readonly<Record<StartKind, KindText & { gender: Gender }>> = {
  entry: { one: "Einstiegspunkt", many: "Einstiegspunkte", what: "hier startet ein Programm", gender: "m" },
  request: { one: "Anfragetor", many: "Anfragetore", what: "hier kommen Anfragen von außen an (Controller, Endpoint, Hub)", gender: "n" },
  message: { one: "Nachrichten-Handler", many: "Nachrichten-Handler", what: "hier kommen Nachrichten, Befehle oder Ereignisse an", gender: "m" },
  background: { one: "Hintergrunddienst", many: "Hintergrunddienste", what: "der Host startet ihn, dann läuft er von selbst", gender: "m" },
  page: { one: "Ansicht", many: "Ansichten", what: "die Klasse einer Markup-Datei: Seite, Fenster, User-Control oder Komponente", gender: "f" },
  framework: { one: "Framework-Tor", many: "Framework-Tore", what: "das Framework ruft ihn auf", gender: "n" },
  markup: { one: "im Markup genannter Typ", many: "im Markup genannte Typen", what: "Markup nennt ihn (Bindung, Konverter, Ressource), er ist selbst keine Ansicht", gender: "m" },
  publicApi: { one: "Typ der öffentlichen API", many: "Typen der öffentlichen API", what: "wird von außerhalb der Solution benutzt", gender: "m" },
  declared: { one: "deklarierte Wurzel", many: "deklarierte Wurzeln", what: "per Attribut als benutzt deklariert", gender: "f" },
  generated: { one: "Wurzel aus generiertem Code", many: "Wurzeln aus generiertem Code", what: "wird von generiertem Code benutzt", gender: "f" },
};

/** The words of the kinds in the language of the window: `START_KIND_TEXT_L[kind].one`. */
export const START_KIND_TEXT_L: Readonly<Record<StartKind, KindText>> = localTable(() => (locale() === "de" ? START_KIND_TEXT_DE : englishTable(START_KIND_TEXT)));

/** Gender of the German word of a kind; a test ("Test") is masculine. */
export function startKindGender(k: StartKind | "test"): Gender {
  return k === "test" ? "m" : START_KIND_TEXT_DE[k].gender;
}

const DE_ORIGIN = { usage: "aus der Nutzungsanalyse", certain: "sichere Rolle", derived: "vom Analysewerkzeug abgeleitete Rolle", name: "aus Namen" } as const;

/** "from the analysis of use", "certain role", … / "aus der Nutzungsanalyse", "sichere Rolle", …, as core's. */
export function startOriginText(s: Pick<Start, "source" | "certain">): string {
  if (locale() !== "de") return english(startOriginTextEn(s));
  if (s.source === "usage") return DE_ORIGIN.usage;
  if (s.source === "role") return s.certain ? DE_ORIGIN.certain : DE_ORIGIN.derived;
  return DE_ORIGIN.name;
}

const countOf = (n: number, one: string, many: string) => `${formatNumber(n)} ${n === 1 ? one : many}`;

/** "9 entry points, 151 request gates and 44 message handlers" / "9 Einstiegspunkte, 151 Anfragetore und …". */
export function startKindsText(c: GateCounts, which: readonly StartKind[] = GATE_KINDS): string {
  if (locale() !== "de") return english(startKindsTextEn(c, which));
  return formatList(which.filter((k) => (c.byKind[k] ?? 0) > 0).map((k) => countOf(c.byKind[k]!, START_KIND_TEXT_DE[k].one, START_KIND_TEXT_DE[k].many)));
}

/**
 * The sentence of the legend: "204 gates in 12 cities (…); 184 other roots (…); from the analysis of use" /
 * "204 Tore in 12 Städten (…); 184 andere Wurzeln (…); aus der Nutzungsanalyse".
 */
export function gatesSummaryText(r: GatesResult): string {
  if (locale() !== "de") return english(gatesSummaryTextEn(r));
  const t = r.total;
  const withGates = r.cities.filter((c) => c.gates > 0).length;
  const top = r.topLevel ? topLevelText(r.topLevel) : "";
  if (t.gates === 0 && t.roots === 0) {
    if (top) return `kein Tor, das ein Typ trägt; ${top}`;
    return r.usage ? "keine Tore: die Nutzungsanalyse nennt keine Wurzeln" : "keine Tore: keine Rollen oder Namen von Einstiegspunkten in diesem Modell";
  }
  const parts = [t.gates > 0 ? `${countOf(t.gates, "Tor", "Tore")} in ${countOf(withGates, "Stadt", "Städten")} (${startKindsText(t)})` : "keine Tore"];
  if (t.roots > 0) parts.push(`${countOf(t.roots, "andere Wurzel", "andere Wurzeln")} (${startKindsText(t, ROOT_KINDS_ONLY)})`);
  const sources: string[] = [];
  if (t.bySource.usage) sources.push("der Nutzungsanalyse");
  if (t.bySource.role) sources.push("Rollen");
  if (t.bySource.name) sources.push("Namen");
  return `${parts.join("; ")}; aus ${formatList(sources)}${top ? `; ${top}` : ""}`;
}

/**
 * "the analysis of use counts 1 entry point without a type (top-level statements)" / "die Nutzungsanalyse zählt
 * 1 Einstiegspunkt ohne Typ (Top-Level-Anweisungen)".
 */
export function topLevelText(t: TopLevelStart): string {
  if (locale() !== "de") return english(topLevelTextEn(t));
  return `die Nutzungsanalyse zählt ${countOf(t.files, "Einstiegspunkt", "Einstiegspunkte")} ohne Typ (Top-Level-Anweisungen)`;
}
