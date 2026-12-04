/**
 * Building forms in the language of the window. Core names them in English (`BUILDING_FORMS`, `buildingFormWord`),
 * the words `look` and the agent read; the window says the same in German. Keys are the keys of core, and a test
 * fails when core adds a form without a German word here.
 */

import { BUILDING_FORMS, buildingFormWord, type BuildingFormInfo } from "@codecivitas/core";
import { locale } from "../i18n.js";
import { english } from "./english.js";

/** Grammatical gender of a German noun, for articles: "ein Lager", "eine Fabrik", "einen Bahnhof". */
export type Gender = "m" | "f" | "n";

export interface FormWords {
  word: string;
  meaning: string;
  look: string;
  gender: Gender;
}

/** German words of each building form of core, by its key. */
export const FORM_WORDS_DE: Readonly<Record<string, FormWords>> = {
  office: { word: "Bürohaus", meaning: "Dienst, Logik, alles Übrige", look: "Fensterreihen, flaches Vordach", gender: "n" },
  hall: { word: "Rathaus", meaning: "nimmt Anfragen an: Controller, Endpoint, Hub", look: "Säulen, Stufen, Fahne", gender: "n" },
  station: { word: "Bahnhof", meaning: "Einstiegspunkt: Program, Startup", look: "großes Bogentor, langes Vordach", gender: "m" },
  warehouse: { word: "Lager", meaning: "speichert Daten: Repository, Store, Cache", look: "wenige Fenster, Rolltor, Rampe", gender: "n" },
  factory: { word: "Fabrik", meaning: "leistet die Arbeit: Handler, Worker, Job, Builder", look: "große Scheiben, Schornstein", gender: "f" },
  house: { word: "Wohnhaus", meaning: "hält Daten: Entity, Model, Record, Struct", look: "kleine Fenster, Schornstein", gender: "n" },
  shop: { word: "Laden", meaning: "Oberfläche: View, Page, Component", look: "Schaufenster, gestreifte Markise", gender: "m" },
  school: { word: "Schule", meaning: "Test", look: "Uhr, grau", gender: "f" },
  shed: { word: "Schuppen", meaning: "Werkzeug: statische Helfer, Extensions, Delegates", look: "Holzbretter, Scheunentor", gender: "m" },
  kiosk: { word: "Kiosk", meaning: "Enum", look: "klein, Theke unter breitem Dach", gender: "m" },
  frame: { word: "Tragwerk", meaning: "Interface", look: "offenes Gerüst ohne Wände", gender: "n" },
  police: { word: "Polizeiwache", meaning: "Sicherheit und Zugriff: Anmeldung, Berechtigung, Rechte, Verschlüsselung", look: "Blaulicht auf dem Dach, Schachbrettband, Streifenwagen davor", gender: "f" },
  fire: { word: "Feuerwache", meaning: "Fehler und Ausfälle: Exception-Handler, Retry, Circuit Breaker, Fallback", look: "rote Tore, Schlauchturm mit spitzem Dach", gender: "f" },
  hospital: { word: "Krankenhaus", meaning: "Zustand und Diagnose: Health Check, Diagnose, Monitor, Probe", look: "weißer Bau, Schild mit H, Landeplatz auf dem Dach", gender: "n" },
  post: { word: "Postamt", meaning: "Nachrichten und Ereignisse: Event-Bus, Message-Queue, Publisher, Mail, Benachrichtigung", look: "Briefumschlag auf dem Dach, Briefkasten, Lieferwagen an der Rampe", gender: "n" },
  power: { word: "Kraftwerk", meaning: "Versorgung: Konfiguration, Verdrahtung der Dienste, Startmodule", look: "Kühlturm oder Schornstein mit Ringen, Stromleitungen auf dem Dach", gender: "n" },
  customs: { word: "Zolltor", meaning: "Aufrufe an fremde Systeme: Client, Gateway, Proxy", look: "Torbogen mit Schranke, Zinnen auf dem Dach", gender: "n" },
};

/** The building form of core, in the language of the window: word, meaning and look. */
export function formInfo(form: number): BuildingFormInfo | null {
  const info = BUILDING_FORMS[form];
  if (!info) return null;
  if (locale() !== "de") return { ...info, word: english(info.word), meaning: english(info.meaning), look: english(info.look) };
  const de = FORM_WORDS_DE[info.key];
  return de ? { ...info, word: de.word, meaning: de.meaning, look: de.look } : info;
}

/** All forms of core in the order of the legend, in the language of the window. */
export function buildingForms(): BuildingFormInfo[] {
  return BUILDING_FORMS.map((f) => formInfo(f.form)!);
}

/** Word of a form ("warehouse", "Lager"); "building" / "Gebäude" for a value outside the table. */
export function formWord(form: number): string {
  if (locale() !== "de") return english(buildingFormWord(form));
  const key = BUILDING_FORMS[form]?.key;
  return (key !== undefined ? FORM_WORDS_DE[key]?.word : undefined) ?? "Gebäude";
}

/** The word of a form by its key ("post" → "post office" / "Postamt"); the key itself when core does not know it. */
export function formWordOfKey(key: string): string {
  const info = BUILDING_FORMS.find((f) => f.key === key);
  return info ? formWord(info.form) : key;
}

/** Gender of the German word of a form; neuter for a value outside the table ("Gebäude"). */
export function formGender(form: number): Gender {
  const key = BUILDING_FORMS[form]?.key;
  return (key !== undefined ? FORM_WORDS_DE[key]?.gender : undefined) ?? "n";
}

/** "ein Lager", "eine Fabrik", "einen Bahnhof" (accusative); English "a warehouse", "an office". */
export function formWithArticle(form: number, accusative = false): string {
  const word = formWord(form);
  if (locale() !== "de") return `${/^[aeiou]/i.test(word) ? "an" : "a"} ${word}`;
  const g = formGender(form);
  const article = g === "f" ? "eine" : g === "m" ? (accusative ? "einen" : "ein") : "ein";
  return `${article} ${word}`;
}
