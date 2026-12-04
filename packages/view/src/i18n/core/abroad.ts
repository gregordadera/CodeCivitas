/**
 * Words of the land abroad in the language of the window. Core writes them in English (`ABROAD_TEXT`,
 * `ABROAD_STATE_TEXT`, `UNRESOLVED_REASON_TEXT`, `gateReason`), the words of the legend, the map and `look`; the window
 * says the same in German. A test fails when core adds a word without a German one here.
 */

import { ABROAD_STATE_TEXT, ABROAD_TEXT, gateReason, type AbroadGate, type AbroadState } from "@codecivitas/core";
import { localTable, locale } from "../i18n.js";
import { english, englishTable } from "./english.js";

/** The shape of `ABROAD_TEXT` with plain strings. */
export type AbroadWords = { readonly [K in keyof typeof ABROAD_TEXT]: { readonly [P in keyof (typeof ABROAD_TEXT)[K]]: string } };

export const ABROAD_TEXT_DE: AbroadWords = {
  harbour: { word: "Hafen", legend: "Hafen an der Küste: die Pakete, die die Solution benutzt (NuGet)" },
  warehouse: { word: "Lagerhaus", many: "Lagerhäuser", legend: "Lagerhaus: ein Paket, von dem viele Typen abhängen; je größer, desto mehr Typen in den Projekten, die es benutzen" },
  container: { word: "Containerstapel", many: "Containerstapel", legend: "Containerstapel: ein Paket, von dem wenige Typen abhängen" },
  country: { word: "Nachbarland", many: "Nachbarländer", legend: "Nachbarland hinter den Bergen: ein Ordner außerhalb der Solution, ein anderes Repository oder eine andere Solution" },
  fogCity: { word: "Stadt im Nebel", many: "Städte im Nebel", legend: "Stadt im Nebel: ein Projekt außerhalb der Solution, auf das ein Projekt verweist; nicht analysiert, darum ist seine Größe unbekannt" },
  gate: { word: "Grenzübergang", many: "Grenzübergänge", legend: "Grenzübergang: ein Projektverweis auf ein Projekt außerhalb der Solution" },
  closedGate: { word: "geschlossener Grenzübergang", many: "geschlossene Grenzübergänge", legend: "geschlossener Grenzübergang, Schranke unten: ein Verweis, der sich nicht auflösen lässt; das Schild nennt den Grund" },
  road: { word: "Straße zur Grenze", many: "Straßen zur Grenze", legend: "Straße zur Grenze: das Projekt, das auf etwas jenseits der Grenze verweist" },
};

export const ABROAD_STATE_TEXT_DE: Readonly<Record<AbroadState, string>> = { found: "gefunden", missing: "fehlt", notChecked: "nicht geprüft" };

/** German words of the known reasons of an unresolved reference; same keys as core. */
export const UNRESOLVED_REASON_TEXT_DE: Readonly<Record<string, string>> = { fileMissing: "Datei fehlt", notFound: "nicht gefunden", loadFailed: "Laden fehlgeschlagen" };

// The entries differ in their keys (`harbour` has no `many`), which `localTable` folds into one type: cast back.
export const ABROAD_TEXT_L = localTable(() => (locale() === "de" ? ABROAD_TEXT_DE : englishTable<AbroadWords>(ABROAD_TEXT))) as unknown as AbroadWords;
export const ABROAD_STATE_TEXT_L: Readonly<Record<AbroadState, string>> = localTable(() => (locale() === "de" ? ABROAD_STATE_TEXT_DE : englishTable(ABROAD_STATE_TEXT)));

/** The reason of a closed crossing in words, with the provider's message (as written) when there is one. */
export function gateReasonL(g: Pick<AbroadGate, "reason" | "message">): string {
  if (g.reason === undefined) return "";
  if (locale() !== "de") return english(gateReason(g));
  const word = UNRESOLVED_REASON_TEXT_DE[g.reason] ?? g.reason;
  return g.message ? `${word}: ${g.message}` : word;
}
