/**
 * What the card of a building says from the facts of AICB up to 0.5.530.209: the summary of
 * the documentation, the semantics an author stated, why the type is used (the chain of `reachedVia` to its root), how
 * tests reach its methods, the signs in its code, generated code and the markup file of a view.
 *
 * Every function gives null (or nothing) when `TypeDetails` does not carry its field: the card of an older model stays
 * exactly as it was, without empty headings or "unknown". Nothing here makes up a text: the summary is the author's,
 * the rest names facts of the provider. Names from the model are placed into the texts, never translated.
 *
 * No DOM here, tested in Node. The window draws the lines with `textContent`.
 */

import {
  ROOT_KINDS,
  shortNameOfId,
  type CodeSignEntry,
  type CodeSignsOfType,
  type KnownRootKind,
  type Origin,
  type TypeDetails,
  type WhyUsed,
} from "@codecivitas/core";
import { formatList, messages } from "../i18n/i18n.js";
import { entryTextL, ROOT_KIND_TEXT_L } from "../i18n/core/usage.js";
import type { SignMark } from "../render/labels-layout.js";
import { readableName } from "../ui/generated-names.js";

const m = messages("card.facts", {
  // why used
  whyLead: { en: "Why used:", de: "Warum benutzt:" },
  whyTitle: {
    en: "The way the analysis of use first reached this type, from its root to here: each step is used because the one before it is.",
    de: "Der Weg, auf dem die Nutzungsanalyse diesen Typ zuerst erreicht hat, von seiner Wurzel bis hierher: Jeder Schritt wird benutzt, weil der davor benutzt wird.",
  },
  selfRoot: { en: "a root itself: {what}", de: "selbst eine Wurzel: {what}" },
  rootNote: { en: "({what})", de: "({what})" },
  userTopLevel: { en: "top-level statements in {file}", de: "Anweisungen auf oberster Ebene in {file}" },
  userGenerated: { en: "generated code in {file}", de: "generierter Code in {file}" },
  userOutside: { en: "{name}, outside the model", de: "{name}, außerhalb des Modells" },
  userTitle: { en: "Used by something that is no type of the model: {user}", de: "Benutzt von etwas, das kein Typ des Modells ist: {user}" },
  endUnknown: { en: "nothing more known", de: "nichts Weiteres bekannt" },
  endUnknownTitle: {
    en: "The analysis names no step before this one: it was not reached from a root, or not judged.",
    de: "Die Analyse nennt keinen Schritt davor: Er wurde von keiner Wurzel erreicht oder nicht beurteilt.",
  },
  endBroken: { en: "a step outside the model", de: "ein Schritt außerhalb des Modells" },
  endBrokenTitle: { en: "The step before names something the model does not contain.", de: "Der Schritt davor nennt etwas, das das Modell nicht enthält." },
  endCycle: { en: "round in a circle", de: "im Kreis" },
  endCycleTitle: { en: "The steps come back to a type they passed: the analysis names no root for this way.", de: "Die Schritte kommen zu einem Typ zurück, an dem sie schon waren: Die Analyse nennt für diesen Weg keine Wurzel." },
  endLimit: { en: "and more", de: "und weitere" },
  endLimitTitle: { en: "The way is longer than the card follows.", de: "Der Weg ist länger, als die Karte ihm folgt." },
  foldMore: { en: { one: "+{count} step", other: "+{count} steps" }, de: { one: "+{count} Schritt", other: "+{count} Schritte" } },
  foldTitle: { en: "Show every step", de: "Alle Schritte zeigen" },
  stepTitle: { en: "Select {name}", de: "{name} auswählen" },
  viaCall: { en: "reached by a call", de: "erreicht durch einen Aufruf" },
  viaUse: { en: "reached by a use", de: "erreicht durch eine Verwendung" },
  viaEvent: { en: "reached by an event", de: "erreicht durch ein Ereignis" },
  viaInherit: { en: "reached by inheritance", de: "erreicht durch Vererbung" },
  viaInject: { en: "reached by injection", de: "erreicht durch Injektion" },
  viaReference: { en: "reached by a reference", de: "erreicht durch einen Verweis" },
  viaMember: { en: "reached through one of its members", de: "erreicht über einen seiner Member" },
  viaNested: { en: "reached as a nested type", de: "erreicht als geschachtelter Typ" },
  viaWithType: { en: "reached with its type", de: "erreicht mit seinem Typ" },
  viaDispatch: { en: "reached by a virtual or interface call", de: "erreicht durch einen virtuellen oder Schnittstellenaufruf" },
  viaUser: { en: "reached by a user outside the model", de: "erreicht von einem Benutzer außerhalb des Modells" },
  viaOther: { en: "reached by: {kind}", de: "erreicht durch: {kind}" },
  // tests
  testsLead: { en: "Tests:", de: "Tests:" },
  testsDirect: { en: { one: "{count} method directly", other: "{count} methods directly" }, de: { one: "{count} Methode direkt", other: "{count} Methoden direkt" } },
  testsIndirect: { en: "{count} indirectly", de: "{count} indirekt" },
  testsIndirectFirst: { en: { one: "{count} method indirectly", other: "{count} methods indirectly" }, de: { one: "{count} Methode indirekt", other: "{count} Methoden indirekt" } },
  testsNone: { en: "{count} by no test", de: "{count} von keinem Test" },
  testsNoneFirst: { en: { one: "{count} method by no test", other: "{count} methods by no test" }, de: { one: "{count} Methode von keinem Test", other: "{count} Methoden von keinem Test" } },
  testsUnknown: { en: "{count} unclear", de: "{count} unklar" },
  testsUnknownFirst: { en: { one: "{count} method unclear", other: "{count} methods unclear" }, de: { one: "{count} Methode unklar", other: "{count} Methoden unklar" } },
  testsNotJudged: { en: "{count} not judged", de: "{count} nicht beurteilt" },
  testsOnlyNotJudged: { en: { one: "{count} method not judged", other: "{count} methods not judged" }, de: { one: "{count} Methode nicht beurteilt", other: "{count} Methoden nicht beurteilt" } },
  testsTitle: {
    en: "How tests reach the methods with a body, from recorded calls (no test was run). Directly: a test calls it; indirectly: through other calls; by no test: measured, and no test reaches it; unclear: a caller the analysis does not follow may run it. Not judged says nothing about tests.",
    de: "Wie Tests die Methoden mit Rumpf erreichen, aus aufgezeichneten Aufrufen (kein Test wurde ausgeführt). Direkt: Ein Test ruft sie auf; indirekt: über andere Aufrufe; von keinem Test: gemessen, und kein Test erreicht sie; unklar: Ein Aufrufer, dem die Analyse nicht folgt, kann sie ausführen. Nicht beurteilt sagt nichts über Tests.",
  },
  // semantics
  responsibility: { en: "responsibility: {value}", de: "Verantwortung: {value}" },
  domain: { en: "domain: {value}", de: "Fachbereich: {value}" },
  context: { en: "context: {value}", de: "Kontext: {value}" },
  roleNone: { en: "role: {value}", de: "Rolle: {value}" },
  statedNone: { en: "none (stated)", de: "keine (angegeben)" },
  statedNoneTitle: { en: "The author stated on purpose that there is none.", de: "Der Autor hat bewusst angegeben, dass es keine gibt." },
  // signs
  signsObsolete: { en: "Obsolete", de: "Veraltet" },
  signsObsoleteError: { en: "Obsolete (error)", de: "Veraltet (Fehler)" },
  signsTasks: { en: "{count} {via}", de: "{count} {via}" },
  signsTitle: { en: "Signs in the code: [Obsolete] and task comments (TODO, HACK, FIXME, UNDONE)", de: "Zeichen im Code: [Obsolete] und Aufgabenkommentare (TODO, HACK, FIXME, UNDONE)" },
  signObsolete: { en: "[Obsolete]", de: "[Obsolete]" },
  signObsoleteError: { en: "[Obsolete], use is an error", de: "[Obsolete], Benutzung ist ein Fehler" },
  signOnMember: { en: "{what} on {member}", de: "{what} an {member}" },
  signAtLine: { en: "{what}, line {line}", de: "{what}, Zeile {line}" },
  signWithText: { en: "{what}: {text}", de: "{what}: {text}" },
  // generated and markup
  generatedWhole: { en: "Generated code: written by a tool, not by hand.", de: "Generierter Code: von einem Werkzeug geschrieben, nicht von Hand." },
  generatedFiles: {
    en: { one: "{count} of its {of} files is generated.", other: "{count} of its {of} files are generated." },
    de: { one: "{count} seiner {of} Dateien ist generiert.", other: "{count} seiner {of} Dateien sind generiert." },
  },
  generatedParts: {
    en: { one: "It has a generated part: {names}.", other: "It has {count} generated parts: {names}." },
    de: { one: "Er hat einen generierten Teil: {names}.", other: "Er hat {count} generierte Teile: {names}." },
  },
  generatedPartsTitle: {
    en: "A source generator writes these parts at build time; their members and relations are not in the model.",
    de: "Ein Source Generator schreibt diese Teile beim Build; ihre Member und Beziehungen sind nicht im Modell.",
  },
  markupFile: { en: "Markup: {file}", de: "Markup: {file}" },
  markupTitle: { en: "The markup file whose class this type is: {path}", de: "Die Markup-Datei, deren Klasse dieser Typ ist: {path}" },
});

const fileName = (path: string) => path.replace(/\\/g, "/").split("/").pop() ?? path;

// ---------------------------------------------------------------------------------------------
// Summary and semantics

/**
 * The author's summary of the type, one line; null without one (never a text made up), and null where it only repeats
 * the name of the type ("GalleryWindow" for GalleryWindow): that says nothing the title does not.
 */
export function summaryOf(d: TypeDetails | null | undefined): string | null {
  const s = d?.summary;
  if (typeof s !== "string" || s.trim() === "") return null;
  const text = s.trim();
  return sameWords(text, shortNameOfId(d!.id) ?? d!.qualifiedName.split(".").pop() ?? "") ? null : text;
}

/** Two texts with the same letters and digits, case and punctuation aside ("Mixer." and "mixer"). */
export function sameWords(a: string, b: string): boolean {
  const norm = (t: string) => t.replace(/<.*$/, "").replace(/[^\p{L}\p{N}]+/gu, "").toLowerCase();
  return norm(a) !== "" && norm(a) === norm(b);
}

/** One part of the semantics line: "Responsibility: Builds the city", with where it comes from. */
export interface SemanticsPart {
  text: string;
  /** The origin of a stated value (`fact`, `explicit`, …), absent for "none". */
  source?: Origin;
  /** The value is "none", stated on purpose. */
  none?: true;
}

/** Responsibility, domain and context as stated, and a role stated as none; empty when the model says nothing. */
export function semanticsParts(d: TypeDetails | null | undefined): SemanticsPart[] {
  const out: SemanticsPart[] = [];
  const s = d?.semantics;
  for (const axis of ["responsibility", "domain", "context"] as const) {
    const v = s?.[axis];
    if (v === undefined) continue;
    if (v === "none") out.push({ text: m(axis, { value: m("statedNone") }), none: true });
    else out.push({ text: m(axis, { value: v.value }), source: v.source });
  }
  if (d?.roleNone) out.push({ text: m("roleNone", { value: m("statedNone") }), none: true });
  return out;
}

export const statedNoneTitle = (): string => m("statedNoneTitle");

// ---------------------------------------------------------------------------------------------
// Why used

/** One piece of the line "Why used:", in reading order from the root to the type. */
export type WhyItem =
  /** A type or member of the chain; `self` is the type of the card (not a link). */
  | { kind: "step"; id: string; type: string; name: string; member: boolean; self: boolean; title: string; via?: string; note?: string }
  /** How the chain ends where no node is: a user outside the model, nothing more known, a circle, the limit. */
  | { kind: "end"; text: string; title: string; via?: string; go?: { id: string; name: string } }
  /** Steps folded away in a long chain; a click shows them. */
  | { kind: "fold"; count: number; text: string; title: string; via?: string };

export interface WhyView {
  lead: string;
  title: string;
  items: WhyItem[];
}

/** Steps a chain shows before it folds the middle away. */
export const WHY_SHOWN_MAX = 5;

/** The words of a step's kind, for the arrow before it. */
export function viaText(kind: string | undefined): string | undefined {
  switch (kind) {
    case undefined:
      return undefined;
    case "call":
      return m("viaCall");
    case "use":
      return m("viaUse");
    case "event":
      return m("viaEvent");
    case "inherit":
      return m("viaInherit");
    case "inject":
      return m("viaInject");
    case "reference":
      return m("viaReference");
    case "member":
      return m("viaMember");
    case "nested":
      return m("viaNested");
    case "withType":
      return m("viaWithType");
    case "dispatch":
      return m("viaDispatch");
    case "user":
      return m("viaUser");
    default:
      return m("viaOther", { kind });
  }
}

/**
 * The user at the end of a chain in a few words: AICB names top-level statements "Project/Program.cs (top-level)",
 * generated code "…/File.g.cs (generated)", and a member it has no node for "global::Ns.Type.Member.get".
 */
export function userText(user: string): string {
  const top = /^(.*) \(top-level\)$/.exec(user);
  if (top) return m("userTopLevel", { file: fileName(top[1]!) });
  const gen = /^(.*) \(generated\)$/.exec(user);
  if (gen) return m("userGenerated", { file: fileName(gen[1]!) });
  const name = user.replace(/^global::/, "");
  const parts = name.split(".");
  return m("userOutside", { name: readableName(parts.length > 3 ? parts.slice(-3).join(".") : name) });
}

function rootNoteOf(why: WhyUsed): string | undefined {
  if (why.entry) return entryTextL(why.entry);
  const k = why.rootKind;
  if (!k) return undefined;
  return (ROOT_KINDS as readonly string[]).includes(k) ? ROOT_KIND_TEXT_L[k as KnownRootKind] : k;
}

/**
 * The line "Why used:" of the card: from the root (or how the chain ends) to the type, every step a link but the type
 * itself. A chain longer than `WHY_SHOWN_MAX` folds its middle unless `expanded`. Null without `whyUsed`.
 */
export function whyUsedView(d: TypeDetails | null | undefined, expanded = false): WhyView | null {
  const why = d?.whyUsed;
  if (!why || !Array.isArray(why.steps) || why.steps.length === 0) return null;
  const steps = why.steps;
  const self = steps[0]!.id;
  // A root itself: one sentence, no chain.
  if (why.end === "root" && steps.length === 1) {
    const what = rootNoteOf(why);
    if (!what) return null;
    return { lead: m("whyLead"), title: m("whyTitle"), items: [{ kind: "end", text: m("selfRoot", { what }), title: m("whyTitle") }] };
  }
  const items: WhyItem[] = [];
  // How the chain ends, before the last node (the user, nothing known, …); the root is a step of its own.
  const last = steps[steps.length - 1]!;
  switch (why.end) {
    case "user":
      if (why.user) {
        const go = why.userType ? { go: { id: why.userType.id, name: why.userType.name } } : {};
        items.push({ kind: "end", text: userText(why.user), title: m("userTitle", { user: why.user }), ...go });
      }
      break;
    case "unknown":
      items.push({ kind: "end", text: m("endUnknown"), title: m("endUnknownTitle") });
      break;
    case "broken":
      items.push({ kind: "end", text: m("endBroken"), title: m("endBrokenTitle") });
      break;
    case "cycle":
      items.push({ kind: "end", text: m("endCycle"), title: m("endCycleTitle") });
      break;
    case "limit":
      items.push({ kind: "end", text: m("endLimit"), title: m("endLimitTitle") });
      break;
    default:
      break;
  }
  // The steps from the root (or the last node) to the type. A step's `via` is how it was reached from the one before.
  const ordered = [...steps].reverse();
  const stepItems: WhyItem[] = ordered.map((s) => {
    const via = viaText(s.via);
    // A name the compiler made up (`Program.<Main>$`) in words; the tooltip keeps the name of the model.
    const item: WhyItem = { kind: "step", id: s.id, type: s.type, name: readableName(s.name), member: s.member === true, self: s.id === self, title: s.id === self ? s.name : m("stepTitle", { name: s.name }) };
    if (via !== undefined) item.via = via;
    if (s === last && why.end === "root") {
      const note = rootNoteOf(why);
      // A compiler-made name already says it ("Program (top-level statements)"): never the same words twice.
      if (note && !item.name.endsWith(m("rootNote", { what: note }))) item.note = m("rootNote", { what: note });
    }
    return item;
  });
  if (!expanded && stepItems.length > WHY_SHOWN_MAX) {
    const head = stepItems.slice(0, 2);
    const tail = stepItems.slice(-2);
    const hidden = stepItems.slice(2, -2);
    const fold: WhyItem = { kind: "fold", count: hidden.length, text: m("foldMore", { count: hidden.length }), title: m("foldTitle") };
    const firstHidden = hidden[0]!;
    if ("via" in firstHidden && firstHidden.via) fold.via = firstHidden.via;
    items.push(...head, fold, ...tail);
  } else items.push(...stepItems);
  // The first item has no arrow before it.
  const first = items[0]!;
  if ("via" in first) delete first.via;
  return { lead: m("whyLead"), title: m("whyTitle"), items };
}

// ---------------------------------------------------------------------------------------------
// Test reach

/** "Tests: 3 methods directly, 2 indirectly, 1 by no test · 1 not judged"; null when the model says nothing. */
export function testReachText(d: TypeDetails | null | undefined): { text: string; title: string } | null {
  const r = d?.testReach;
  if (!r) return null;
  const parts: string[] = [];
  const add = (n: number, first: Parameters<typeof m>[0], next: Parameters<typeof m>[0]) => {
    if (n > 0) parts.push(m(parts.length === 0 ? first : next, { count: n }));
  };
  add(r.direct, "testsDirect", "testsDirect");
  add(r.indirect, "testsIndirectFirst", "testsIndirect");
  add(r.none, "testsNoneFirst", "testsNone");
  add(r.unknown, "testsUnknownFirst", "testsUnknown");
  const notJudged = r.notJudged ?? 0;
  if (parts.length === 0 && notJudged === 0) return null;
  const judged = parts.length > 0 ? formatList(parts) : null;
  const rest = notJudged > 0 ? m(judged ? "testsNotJudged" : "testsOnlyNotJudged", { count: notJudged }) : null;
  return { text: `${m("testsLead")} ${[judged, rest].filter((x) => x).join(" · ")}`, title: m("testsTitle") };
}

// ---------------------------------------------------------------------------------------------
// Signs

export interface SignsView {
  /** "Obsolete (error) · 2 TODO". */
  summary: string;
  title: string;
  /** The strongest: an obsolete one whose use is an error, then any obsolete, then task comments. */
  level: "error" | "obsolete" | "task";
  rows: { text: string; member?: string; line?: number; file?: number; level: "error" | "obsolete" | "task" }[];
}

function signWhat(s: CodeSignEntry): string {
  if (s.kind === "obsolete") return s.error ? m("signObsoleteError") : m("signObsolete");
  return s.via ?? "TODO";
}

/** The signs of a type and its members for the card; null without any. */
export function signsView(d: TypeDetails | null | undefined): SignsView | null {
  const signs = d?.signs;
  if (!signs || signs.length === 0) return null;
  const error = signs.some((s) => s.kind === "obsolete" && s.error);
  const obsolete = signs.some((s) => s.kind === "obsolete");
  const tasks = new Map<string, number>();
  for (const s of signs) if (s.kind === "task") tasks.set(s.via ?? "TODO", (tasks.get(s.via ?? "TODO") ?? 0) + 1);
  const words = [...(obsolete ? [error ? m("signsObsoleteError") : m("signsObsolete")] : []), ...[...tasks].map(([via, count]) => m("signsTasks", { count, via }))];
  const rows = signs.map((s) => {
    let text = signWhat(s);
    if (s.memberName) text = m("signOnMember", { what: text, member: s.memberName });
    if (s.line !== undefined) text = m("signAtLine", { what: text, line: s.line });
    if (s.text) text = m("signWithText", { what: text, text: s.text });
    const level: SignsView["level"] = s.kind === "task" ? "task" : s.error ? "error" : "obsolete";
    return { text, level, ...(s.member !== undefined ? { member: s.member } : {}), ...(s.line !== undefined ? { line: s.line } : {}), ...(s.file !== undefined ? { file: s.file } : {}) };
  });
  return { summary: words.join(" · "), title: m("signsTitle"), level: error ? "error" : obsolete ? "obsolete" : "task", rows };
}

// ---------------------------------------------------------------------------------------------
// Generated code and markup

/** Lines about machine-written code; empty for code written by hand (or a model that does not say). */
export function generatedLines(d: TypeDetails | null | undefined): { text: string; title?: string }[] {
  const g = d?.generated;
  if (!g) return [];
  const out: { text: string; title?: string }[] = [];
  if (g.whole) out.push({ text: m("generatedWhole") });
  else if (g.files && g.files.length > 0) out.push({ text: m("generatedFiles", { count: g.files.length, of: d!.files.length }), title: g.files.map((i) => d!.files[i]?.path ?? "").filter((p) => p).join("\n") });
  if (g.parts && g.parts.length > 0) {
    const names = [...new Set(g.parts.map(fileName))];
    out.push({ text: m("generatedParts", { count: g.parts.length, names: names.slice(0, 3).join(", ") + (names.length > 3 ? " …" : "") }), title: `${m("generatedPartsTitle")}\n${g.parts.join("\n")}` });
  }
  return out;
}

/** "Markup: MainWindow.xaml", the whole path in the title; null for a type that is no view. */
export function markupLine(d: TypeDetails | null | undefined): { text: string; title: string } | null {
  const f = d?.markupFile;
  if (!f) return null;
  return { text: m("markupFile", { file: fileName(f) }), title: m("markupTitle", { path: f }) };
}

// ---------------------------------------------------------------------------------------------
// Marks on the signs of the buildings

/** Ink of a sign whose type carries an obsolete one that is an error to use: red by day, a lighter red at night. */
export const SIGN_ERROR_INK = [178, 38, 30] as const;
export const SIGN_ERROR_INK_NIGHT = [255, 138, 128] as const;

/**
 * The marks after the names on the signs of the buildings, from the server's `codeSigns`: "[Obsolete]" and the task
 * keyword ("TODO", "TODO ×3"), as code writes them (no language). The whole sign red where the obsolete one is an error.
 */
export function signMarksOf(signs: readonly CodeSignsOfType[] | null, indexOf: (id: string) => number | undefined): Map<number, SignMark> {
  const out = new Map<number, SignMark>();
  for (const s of signs ?? []) {
    const node = indexOf(s.id);
    if (node === undefined) continue;
    const words: string[] = [];
    if (s.obsolete) words.push("[Obsolete]");
    if (s.tasks && s.tasks > 0) words.push(s.tasks > 1 ? `${s.task ?? "TODO"} \u00d7${s.tasks}` : (s.task ?? "TODO"));
    if (words.length === 0) continue;
    out.set(node, s.obsolete === "error" ? { text: words.join(" "), color: SIGN_ERROR_INK, colorNight: SIGN_ERROR_INK_NIGHT } : { text: words.join(" ") });
  }
  return out;
}
