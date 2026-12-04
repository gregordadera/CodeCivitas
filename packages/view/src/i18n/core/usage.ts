/**
 * Words of the analysis of use (lens Unused, stage 2) in the language of the window. Core writes them in English
 * (`USAGE_REASON_TEXT`, `USAGE_DOUBT_TEXT`, `ROOT_KIND_TEXT`, `keepNoteHow`, `usageSummaryText`, `usageSourceText`,
 * `keptByUser`), the words `look` and the agent read; the window says the same in German. A test fails when core adds
 * a reason, a doubt or a kind of root without German words here.
 *
 * A candidate and a member are both masculine in German ("der Typ", "der Member"), so the sentences say "er" / "ihn".
 */

import {
  ENTRY_KIND_TEXT,
  isKnownEntryKind,
  keepNoteHow,
  keptByUser,
  ROOT_KIND_TEXT,
  type KnownEntryKind,
  type UsageEntry,
  USAGE_DOUBT_TEXT,
  USAGE_REASON_TEXT,
  usageSourceText,
  usageSummaryText,
  type CityKeepNote,
  type CityUsageInfo,
  type CodeOrder,
  type KnownRootKind,
  type KnownUsageDoubt,
  type KnownUsageReason,
  type LocalNote,
  type UsageSummary,
} from "@codecivitas/core";
import { formatDate, localTable, locale, messages } from "../i18n.js";
import { english, englishTable } from "./english.js";

type Sentence = { sentence: string; short: string };

/** German sentence and short words of each reason of core. */
export const USAGE_REASON_TEXT_DE: Readonly<Record<KnownUsageReason, Sentence>> = {
  noReferences: { sentence: "Nichts in der Solution verweist darauf.", short: "keine Verweise" },
  unreachable: { sentence: "Nur ungenutzter Code verweist darauf.", short: "nur ungenutzter Code verweist darauf" },
  testsOnly: { sentence: "Nur Tests verweisen darauf.", short: "nur Tests verweisen darauf" },
};

/** German sentence and short words of each doubt of core. */
export const USAGE_DOUBT_TEXT_DE: Readonly<Record<KnownUsageDoubt, Sentence>> = {
  nameInText: { sentence: "Sein Name steht irgendwo als Text (in einem String oder in einer Datei, die kein C# ist): Er wird vielleicht über den Namen geladen.", short: "Name im Text" },
  registeredByScan: { sentence: "Ein DI-Scan seiner Assembly registriert ihn vielleicht.", short: "DI-Scan" },
  publicInLibrary: { sentence: "Er ist öffentlich in einer Bibliothek: Code außerhalb der Solution kann ihn benutzen.", short: "öffentlich in einer Bibliothek" },
  friendAssembly: { sentence: "Eine Assembly außerhalb der Solution kann ihn sehen (InternalsVisibleTo).", short: "Friend-Assembly" },
  serialized: { sentence: "Ein Serializer liest oder schreibt ihn vielleicht.", short: "serialisiert" },
  boundByName: { sentence: "Markup oder ein Designer bindet ihn vielleicht über den Namen.", short: "über den Namen gebunden" },
  dynamicUse: { sentence: "Sein Typ wird über `dynamic` benutzt: Solche Verwendungen sieht die Analyse nicht.", short: "dynamische Verwendung" },
  otherConfiguration: { sentence: "Sein Name steht in Code einer anderen Build-Konfiguration (#if).", short: "andere Build-Konfiguration" },
  usedByDoubtful: { sentence: "Ein Kandidat mit einem Zweifel verweist darauf: Was diesen Kandidaten vielleicht ausführt, führt vielleicht auch diesen aus.", short: "von zweifelhaftem Code benutzt" },
};

/** What a root is, after "Eine Wurzel der Analyse: ". */
export const ROOT_KIND_TEXT_DE: Readonly<Record<KnownRootKind, string>> = {
  entryPoint: "ein Einstiegspunkt",
  test: "ein Test",
  publicApi: "öffentliche API einer Bibliothek, die außerhalb der Solution benutzt wird",
  framework: "vom Framework aufgerufen",
  markup: "im Markup genannt",
  declared: "durch ein Attribut als benutzt erklärt",
  generated: "von generiertem Code benutzt",
};

export const USAGE_REASON_TEXT_L: Readonly<Record<KnownUsageReason, Sentence>> = localTable(() => (locale() === "de" ? USAGE_REASON_TEXT_DE : englishTable(USAGE_REASON_TEXT)));
export const USAGE_DOUBT_TEXT_L: Readonly<Record<KnownUsageDoubt, Sentence>> = localTable(() => (locale() === "de" ? USAGE_DOUBT_TEXT_DE : englishTable(USAGE_DOUBT_TEXT)));
export const ROOT_KIND_TEXT_L: Readonly<Record<KnownRootKind, string>> = localTable(() => (locale() === "de" ? ROOT_KIND_TEXT_DE : englishTable(ROOT_KIND_TEXT)));

/** German words of each kind of entry of core (`ENTRY_KIND_TEXT`), with the article as core has it. */
export const ENTRY_KIND_TEXT_DE: Readonly<Record<KnownEntryKind, string>> = {
  main: "eine Main-Methode",
  topLevel: "Anweisungen auf oberster Ebene",
  controller: "ein Controller",
  action: "eine Controller-Aktion",
  middleware: "Middleware",
  filter: "ein MVC-Filter",
  hostedService: "ein gehosteter Dienst",
  httpModule: "ein HTTP-Modul",
  page: "eine routbare Seite",
  pageHandler: "ein Page-Handler",
  viewComponent: "eine View-Komponente",
  hubMethod: "eine Hub-Methode",
  view: "die Klasse einer Markup-Datei",
  mcpTool: "ein MCP-Tool",
  mcpResource: "eine MCP-Ressource",
  migration: "eine EF-Core-Migration",
  generatorHost: "von einem Source Generator gelesen",
  mefPart: "ein MEF-Teil",
  attribute: "wegen eines Attributs aufgerufen",
  override: "eine Überschreibung eines Members außerhalb der Solution",
  implementation: "eine Implementierung einer Schnittstelle außerhalb der Solution",
  pattern: "vom Compiler über seine Form aufgerufen",
  role: "ein Einstieg über seine Rolle",
};

export const ENTRY_KIND_TEXT_L: Readonly<Record<KnownEntryKind, string>> = localTable(() => (locale() === "de" ? ENTRY_KIND_TEXT_DE : englishTable(ENTRY_KIND_TEXT)));

/** "a controller action", "an MCP tool (via Tool)" / "eine Controller-Aktion", "ein MCP-Tool (über Tool)"; an unknown kind as written. */
export function entryTextL(entry: UsageEntry): string {
  const word = isKnownEntryKind(entry.kind) ? ENTRY_KIND_TEXT_L[entry.kind] : entry.kind;
  return entry.via ? m("entryVia", { word, via: entry.via }) : word;
}

const m = messages("core.usage", {
  entryVia: { en: "{word} (via {via})", de: "{word} (über {via})" },
  noteInCode: { en: "note in the code", de: "Vermerk im Code" },
  attribute: { en: "attribute", de: "Attribut" },
  attributeVia: { en: "attribute {via}", de: "Attribut {via}" },
  rule: { en: "suppressed rule", de: "unterdrückte Regel" },
  ruleVia: { en: "suppressed rule {via}", de: "unterdrückte Regel {via}" },
  candidates: { en: { one: "{count} candidate", other: "{count} candidates" }, de: { one: "{count} Kandidat", other: "{count} Kandidaten" } },
  aboutLines: { en: { one: "about {count} line", other: "about {count} lines" }, de: { one: "etwa {count} Zeile", other: "etwa {count} Zeilen" } },
  atLeastLines: { en: { one: "at least {count} line", other: "at least {count} lines" }, de: { one: "mindestens {count} Zeile", other: "mindestens {count} Zeilen" } },
  kept: { en: "{count} kept", de: "{count} behalten" },
  source: { en: "analysis by {provider}", de: "Analyse von {provider}" },
  sourceDay: { en: "analysis by {provider}, {day}", de: "Analyse von {provider}, {day}" },
  lineNotAnalysed: { en: "{reason} (line in the file, not yet analysed)", de: "{reason} (Zeile in der Datei, noch nicht analysiert)" },
  localNote: { en: "{reason} (local note)", de: "{reason} (lokale Notiz)" },
  neededBy: { en: "needed by {name}, which is kept", de: "gebraucht von {name}, der selbst behalten wird" },
});

/** "note in the code", "attribute UsedImplicitly", "suppressed rule CA1812"; German "Vermerk im Code" … */
export function keepNoteHowL(note: CityKeepNote): string {
  if (locale() !== "de") return english(keepNoteHow(note));
  if (note.form === "comment") return m("noteInCode");
  if (note.form === "attribute") return note.via ? m("attributeVia", { via: note.via }) : m("attribute");
  return note.via ? m("ruleVia", { via: note.via }) : m("rule");
}

/** "needed by PluginLoader, which is kept": why a candidate that only kept code reaches is kept. */
export function neededByText(name: string): string {
  return m("neededBy", { name });
}

/** The total of the list: "37 candidates · about 1,840 lines · 4 kept" / "37 Kandidaten · etwa 1.840 Zeilen · 4 behalten". */
export function usageSummary(s: UsageSummary): string {
  if (locale() !== "de") return english(usageSummaryText(s));
  const parts = [m("candidates", { count: s.candidates })];
  if (s.lines > 0) parts.push(m(s.linesAtLeast ? "atLeastLines" : "aboutLines", { count: s.lines }));
  if (s.kept > 0) parts.push(m("kept", { count: s.kept }));
  return parts.join(" · ");
}

/** Where the verdict comes from: "analysis by aicb 0.5.530.157, 2026-11-26" / "Analyse von aicb 0.5.530.157, 26. Nov. 2026". */
export function usageSource(info: CityUsageInfo): string {
  if (locale() !== "de") return english(usageSourceText(info));
  const provider = `${info.provider}${info.providerVersion ? ` ${info.providerVersion}` : ""}`;
  const day = info.analyzedAt?.slice(0, 10);
  const match = day ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(day) : null;
  if (!match) return m("source", { provider });
  return m("sourceDay", { provider, day: formatDate(new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))) });
}

/**
 * What the user keeps beyond the notes of the model, as core's `keptByUser`, with the words of the window: the reason
 * is the user's own, the note after it says where it is kept.
 */
export function keptByUserL(orders: readonly CodeOrder[], localNotes: readonly LocalNote[]): Map<string, string> {
  if (locale() !== "de") return keptByUser(orders, localNotes);
  const out = new Map<string, string>();
  for (const o of orders) if (o.action === "add" && o.kind === "keep" && o.state === "found") out.set(o.target, m("lineNotAnalysed", { reason: o.reason }));
  for (const n of localNotes) if (n.kind === "keep") out.set(n.target, m("localNote", { reason: n.reason }));
  return out;
}
