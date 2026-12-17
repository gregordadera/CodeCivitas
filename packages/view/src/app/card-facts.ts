/**
 * What the card of a building says from the facts of AICB 0.5.530.211 and .212, whatever the lens:
 * the tests that reach it ("10 of 37 tests"), the kinds of its methods by name and its
 * entrances from outside with their access. Pure logic without DOM.
 *
 * Every function gives null when `TypeDetails` does not carry its field, so the card of an older model stays as it
 * was. The tests are a list of the provider's (from recorded calls; no test was run, and reaching is not covering).
 * Without the part (`testsKnown` absent) the card says nothing, or offers to load them when the server can.
 */

import { methodKindClass, shortNameOfId, type NodeTestsInfo, type TypeDetails } from "@codecivitas/core";
import { formatList, messages } from "../i18n/i18n.js";
import { moreTextDe, NOM_F, NOM_M } from "../i18n/core/more-de.js";
import { memberRows, type Floor } from "../ui/code.js";
import { entranceText } from "./security-lens.js";

const m = messages("card.facts61", {
  testsLead: { en: "Tests:", de: "Tests:" },
  testsCount: { en: { one: "{count} test reaches it", other: "{count} tests reach it" }, de: { one: "{count} Test erreicht ihn", other: "{count} Tests erreichen ihn" } },
  testsCapped: { en: "{shown} of {count} tests reach it", de: "{shown} von {count} Tests erreichen ihn" },
  testsNone: { en: "Tests: no listed test reaches it", de: "Tests: Kein aufgeführter Test erreicht ihn" },
  testsTitle: {
    en: "Tests that reach the type through recorded calls, at most one method between the test and the type, strongest first. No test was run: reaching is not covering.",
    de: "Tests, die den Typ über aufgezeichnete Aufrufe erreichen, höchstens eine Methode zwischen Test und Typ, die stärksten zuerst. Kein Test wurde ausgeführt: Erreichen ist nicht Abdecken.",
  },
  // Tests (der Test).
  testsMore: { en: "{count} more not listed", de: moreTextDe("{count} {weitere} nicht aufgeführt", NOM_M) },
  // The test classes among all its tests (die Testklasse): "From 5 test classes: A (12), B (9), C (4) and 2 more".
  testClasses: { en: { one: "From {count} test class: {names}", other: "From {count} test classes: {names}" }, de: { one: "Aus {count} Testklasse: {names}", other: "Aus {count} Testklassen: {names}" } },
  testClass: { en: "{name} ({count})", de: "{name} ({count})" },
  testClassesMore: { en: "{names} and {count} more", de: moreTextDe("{names} und {count} {weitere}", NOM_F) },
  testClassesTitle: {
    en: "The test classes among all tests that reach it, each with how many of its test methods do, in the order of the analysis: the class with the most direct way first.",
    de: "Die Testklassen unter allen Tests, die ihn erreichen, jede mit der Zahl ihrer Testmethoden, die es tun, in der Reihenfolge der Analyse: die Klasse mit dem direktesten Weg zuerst.",
  },
  testsLoad: { en: "Load tests", de: "Tests laden" },
  testsLoadTitle: {
    en: "Ask the analysis for the tests per building (about a fifth more of the model) and analyse again.",
    de: "Die Analyse um die Tests je Gebäude bitten (etwa ein Fünftel mehr Modell) und neu analysieren.",
  },
  testsLoading: { en: "The tests per building come with the next analysis.", de: "Die Tests je Gebäude kommen mit der nächsten Analyse." },
  reason_invokes: { en: "calls it", de: "ruft ihn auf" },
  "reason_invokes-via": { en: "calls it through one method", de: "ruft ihn über eine Methode auf" },
  reason_accesses: { en: "uses it", de: "benutzt ihn" },
  "reason_accesses-via": { en: "uses it through one method", de: "benutzt ihn über eine Methode" },
  reason_constructs: { en: "creates it", de: "erzeugt ihn" },
  "reason_constructs-via": { en: "creates it through one method", de: "erzeugt ihn über eine Methode" },
  kindsLead: { en: "Methods by name:", de: "Methoden dem Namen nach:" },
  kindsReading: { en: "{count} reading", de: "{count} lesend" },
  kindsWriting: { en: "{count} writing", de: "{count} schreibend" },
  kindsOther: { en: "{count} other", de: "{count} andere" },
  kindsNone: { en: "{count} not classified", de: "{count} nicht eingeordnet" },
  kindsTitle: {
    en: "What the methods do by their names and return types (query, predicate: reading; command: writing; factory, mapper and others: other; not classified: the name says nothing). A hint inferred from names, not read from the code.",
    de: "Was die Methoden nach Namen und Rückgabetyp tun (Abfrage, Prädikat: lesend; Befehl: schreibend; Fabrik, Mapper und andere: andere; nicht eingeordnet: Der Name sagt nichts). Ein Hinweis aus Namen, nicht aus dem Code gelesen.",
  },
  entrancesLead: { en: { one: "{count} entrance from outside", other: "{count} entrances from outside" }, de: { one: "{count} Eingang von außen", other: "{count} Eingänge von außen" } },
  entrancesTitle: {
    en: "Methods callers outside reach: by routing attribute or entry kind. Unknown is not open: a base class, a global filter or a fallback policy may still require a sign-in.",
    de: "Methoden, die Aufrufer von außen erreichen: nach Routing-Attribut oder Einstiegsart. Unbekannt heißt nicht offen: Eine Basisklasse, ein globaler Filter oder eine Fallback-Policy kann trotzdem eine Anmeldung verlangen.",
  },
});

/** The simple name of a test method from its ID: "m:Shop.Tests|Shop.OrderTests.Places_order()" → "Places_order". */
export function testMethodName(id: string): string {
  const path = shortNameOfId(id);
  if (path !== null) return path;
  const key = id.includes("|") ? id.slice(id.lastIndexOf("|") + 1) : id.replace(/^m:/, "");
  const head = key.includes("(") ? key.slice(0, key.indexOf("(")) : key;
  return head.slice(head.lastIndexOf(".") + 1) || head;
}

/**
 * The simple name of a test class from its ID, for one the city does not hold: the part after the last "." of the key
 * after "|". "t:Shop.Tests|Shop.Tests.InvoiceTests" → "InvoiceTests".
 */
export function testClassShortName(id: string): string {
  const path = shortNameOfId(id);
  if (path !== null) return path;
  const key = id.includes("|") ? id.slice(id.lastIndexOf("|") + 1) : id.replace(/^t:/, "");
  return key.slice(key.lastIndexOf(".") + 1) || key;
}

export interface TestsView {
  summary: string;
  title: string;
  rows: { testType: string; testMethod: string; name: string; reason: string }[];
  /** Tests that reach it beyond the listed ones. */
  more: number;
}

/** The tests on the card; null when the model does not carry the part (nothing is known). */
export function testsView(d: TypeDetails | null | undefined, testTypeName: (id: string) => string): TestsView | null {
  if (!d?.testsKnown) return null;
  const t = d.tests;
  if (!t || t.tests.length === 0) return { summary: m("testsNone"), title: m("testsTitle"), rows: [], more: 0 };
  const shown = t.tests.length;
  const summary = `${m("testsLead")} ${t.total > shown ? m("testsCapped", { shown, count: t.total }) : m("testsCount", { count: t.total })}`;
  const rows = t.tests.map((x) => ({
    testType: x.testType,
    testMethod: x.testMethod,
    name: `${testTypeName(x.testType)}.${testMethodName(x.testMethod)}`,
    reason: reasonWord(x.reason),
  }));
  return { summary, title: m("testsTitle"), rows, more: Math.max(0, t.total - shown) };
}

/** Test classes named on the card before "and n more". */
const TEST_CLASSES_MAX = 3;

/**
 * "From 5 test classes: MixerTests (12), ColorTests (9), PaletteTests (4) and 2 more": the test classes among all tests
 * that reach the node, with how many of their methods do, in the provider's order (strongest reason first, then more methods). Null where the model
 * names no classes (`types` absent: an older AICB).
 */
export function testClassesLine(t: NodeTestsInfo | undefined, nameOf: (id: string) => string): { text: string; title: string } | null {
  const types = t?.types;
  if (!types || types.length === 0) return null;
  const total = Math.max(t.typesTotal ?? types.length, types.length);
  const shown = types.slice(0, TEST_CLASSES_MAX).map((x) => m("testClass", { name: nameOf(x.testType), count: x.methods }));
  const rest = total - shown.length;
  const names = rest > 0 ? m("testClassesMore", { names: shown.join(", "), count: rest }) : formatList(shown);
  return { text: m("testClasses", { count: total, names }), title: m("testClassesTitle") };
}

export function reasonWord(reason: string): string {
  const key = `reason_${reason}`;
  const known = ["reason_invokes", "reason_invokes-via", "reason_accesses", "reason_accesses-via", "reason_constructs", "reason_constructs-via"];
  return known.includes(key) ? m(key as "reason_invokes") : reason;
}

export const testsMoreText = (count: number): string => m("testsMore", { count });
export const testsLoadText = (): { label: string; title: string; waiting: string } => ({ label: m("testsLoad"), title: m("testsLoadTitle"), waiting: m("testsLoading") });

/** "Methods by name: 5 read · 3 write · 2 other · 1 without a kind"; null when the model says no kinds. */
export function kindsLine(d: TypeDetails | null | undefined): { text: string; title: string } | null {
  if (!d || !d.members.some((x) => x.returnsSemantic !== undefined)) return null;
  const counts = { reading: 0, writing: 0, other: 0, none: 0 };
  for (const x of d.members) {
    if (x.kind !== "method") continue;
    if (x.returnsSemantic === undefined) counts.none++;
    else counts[methodKindClass(x.returnsSemantic)]++;
  }
  const parts = [
    counts.reading > 0 ? m("kindsReading", { count: counts.reading }) : "",
    counts.writing > 0 ? m("kindsWriting", { count: counts.writing }) : "",
    counts.other > 0 ? m("kindsOther", { count: counts.other }) : "",
    counts.none > 0 ? m("kindsNone", { count: counts.none }) : "",
  ].filter((x) => x);
  return { text: `${m("kindsLead")} ${parts.join(" · ")}`, title: m("kindsTitle") };
}

/** The entrances of the building, each a line with its floor to go to; null when it has none. */
export function entrancesView(d: TypeDetails | null | undefined): { summary: string; title: string; rows: { text: string; floor: Floor; access: "required" | "anonymous" | "unknown" }[] } | null {
  const floors = memberRows(d).filter((f) => f.facts?.entrance);
  if (floors.length === 0) return null;
  const order = { anonymous: 0, unknown: 1, required: 2 } as const;
  const rows = floors
    .map((f) => ({ text: entranceText(f.facts!.entrance!, f.name), floor: f, access: f.facts!.entrance!.access }))
    .sort((a, b) => order[a.access] - order[b.access]);
  return { summary: m("entrancesLead", { count: rows.length }), title: m("entrancesTitle"), rows };
}
