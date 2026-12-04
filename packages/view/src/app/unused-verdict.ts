/**
 * The lens "Unused", stage 2: the verdict of the provider's analysis, as the city package carries it
 * (`CityPackage.usage`, read with `usageCandidates` in core). What it paints, says in the legend, lists, and writes
 * on the card and on the floors of an opened building. Stage 1 (`unused.ts`) hands over to this file as soon as the
 * package has a verdict.
 *
 * - *likely* glows in the signal colour; *possible* is lighter and hatched (`NodeState.Hatched`): a doubt speaks
 *   against it. *Used by tests only* has a second colour. *Kept on purpose* has a calm colour and does not glow.
 *   Everything else is dimmed: used code, and code without a judgement (the legend says which).
 * - Candidates, not proof: the legend says so and names the analyser and the day of the analysis.
 * - A member of a used type is a floor, not a building. Its building glows in a colour of its own ("holds unused
 *   members") and the card names them; with the level "Members" only those buildings are shown. On the review of
 *   real solutions most candidates were members: a dimmed building hid them.
 * - The five largest candidates carry their name, as in the lenses that rate: in the overview of a large city the
 *   candidates are small buildings, and the names say where they are.
 * - Besides the notes of the model the user may keep code with a local note, or a note line may be in the file
 *   but in no analysis yet (`KeptElsewhere`, from the orders). Both count as kept here.
 *
 * No DOM here, tested in Node.
 */

import {
  Flag,
  hasUsage,
  NodeKind,
  rootKindOf,
  summarizeUsage,
  unusedBuildings,
  UsageBit,
  usageCandidates,
  UsageCode,
  usageCodeOf,
  type CityPackage,
  type Focus,
  type KeptElsewhere,
  type KnownRootKind,
  type TypeDetails,
  type UsageCandidate,
  type UsageSummary,
} from "@codecivitas/core";
import { NodeState, type ArcLabel } from "../render/types.js";
import type { LegendItem, ListModel, ListRow } from "../ui/panels.js";
import { labelOf, placeText } from "../ui/places.js";
import { formatNumber } from "../ui/number.js";
import { localTable, messages } from "../i18n/i18n.js";
import { DAT, moreTextDe, NOM_M } from "../i18n/core/more-de.js";
import {
  entryTextL,
  keepNoteHowL as keepNoteHow,
  neededByText,
  ROOT_KIND_TEXT_L as ROOT_KIND_TEXT,
  USAGE_DOUBT_TEXT_L as USAGE_DOUBT_TEXT,
  USAGE_REASON_TEXT_L as USAGE_REASON_TEXT,
  usageSource as usageSourceText,
  usageSummary as usageSummaryText,
} from "../i18n/core/usage.js";

const m = messages("lens.unused.verdict", {
  wordLikely: { en: "likely unused", de: "wahrscheinlich ungenutzt" },
  wordPossible: { en: "possibly unused", de: "möglicherweise ungenutzt" },
  wordTestsOnly: { en: "used by tests only", de: "nur von Tests benutzt" },
  wordKept: { en: "kept on purpose", de: "bewusst behalten" },
  notJudgedWhy: { en: "tests, generated code", de: "Tests, generierter Code" },
  notJudgedWhyProjects: {
    en: { one: "tests, generated code, {count} project code outside could use", other: "tests, generated code, {count} projects code outside could use" },
    de: { one: "Tests, generierter Code, {count} Projekt, das Code von außen benutzen könnte", other: "Tests, generierter Code, {count} Projekte, die Code von außen benutzen könnten" },
  },
  holdsMembers: { en: "holds unused members: open it to see the floors", de: "enthält ungenutzte Member: öffnen, um die Etagen zu sehen" },
  legendLikely: { en: "likely unused: nothing speaks against it", de: "wahrscheinlich ungenutzt: nichts spricht dagegen" },
  legendPossible: { en: "possibly unused: a doubt speaks against it", de: "möglicherweise ungenutzt: ein Zweifel spricht dagegen" },
  notProof: { en: "candidates, not proof · {source}", de: "Kandidaten, kein Beweis · {source}" },
  dimmed: { en: "dimmed: used, or not judged ({why})", de: "gedimmt: benutzt oder nicht beurteilt ({why})" },
  withMembers: {
    en: { one: "{count} used type with unused members: dimmed, the card names them", other: "{count} used types with unused members: dimmed, the card names them" },
    de: { one: "{count} benutzter Typ mit ungenutzten Membern: gedimmt, die Karte nennt sie", other: "{count} benutzte Typen mit ungenutzten Membern: gedimmt, die Karte nennt sie" },
  },
  withMembersShown: {
    en: { one: "{count} used type with unused members", other: "{count} used types with unused members" },
    de: { one: "{count} benutzter Typ mit ungenutzten Membern", other: "{count} benutzte Typen mit ungenutzten Membern" },
  },
  signType: { en: { one: "{name} · {count} line", other: "{name} · {count} lines" }, de: { one: "{name} · {count} Zeile", other: "{name} · {count} Zeilen" } },
  signMembers: {
    en: { one: "{name} · {count} member, {lines}", other: "{name} · {count} members, {lines}" },
    de: { one: "{name} · {count} Member, {lines}", other: "{name} · {count} Member, {lines}" },
  },
  lines: { en: { one: "{count} line", other: "{count} lines" }, de: { one: "{count} Zeile", other: "{count} Zeilen" } },
  largestNamed: { en: "The five largest candidates carry their name.", de: "Die fünf größten Kandidaten tragen ihren Namen." },
  floorLikely: { en: "floor: likely unused member", de: "Etage: wahrscheinlich ungenutzter Member" },
  floorTestsOnly: { en: "tests only", de: "nur Tests" },
  floorKept: { en: "kept", de: "behalten" },
  chipTitle: { en: "Candidates of the {source}, not proof", de: "Kandidaten der {source}, kein Beweis" },
  likelyOnlyChip: { en: "likely only", de: "nur wahrscheinliche" },
  showPossible: { en: "Show possible candidates again", de: "Mögliche Kandidaten wieder zeigen" },
  typesOnly: { en: "types only", de: "nur Typen" },
  membersOnly: { en: "members only", de: "nur Member" },
  showBoth: { en: "Show types and members", de: "Typen und Member zeigen" },
  testsHidden: { en: "tests hidden", de: "Tests ausgeblendet" },
  showTests: { en: "Show what only tests use again", de: "Wieder zeigen, was nur Tests benutzen" },
  keptHidden: { en: "kept hidden", de: "Behaltenes ausgeblendet" },
  showKeptAgain: { en: "Show what is kept on purpose again", de: "Bewusst Behaltenes wieder zeigen" },
  likelyOnly: { en: "Likely only", de: "Nur wahrscheinliche" },
  likelyOnlyTitle: { en: "Only candidates without a doubt", de: "Nur Kandidaten ohne Zweifel" },
  hideTests: { en: "Hide tests", de: "Tests ausblenden" },
  hideTestsTitle: { en: "Leave out what only tests refer to", de: "Weglassen, worauf nur Tests verweisen" },
  showKept: { en: "Show kept", de: "Behaltenes zeigen" },
  showKeptTitle: { en: "Show what is kept on purpose by a note", de: "Zeigen, was ein Vermerk bewusst behält" },
  levelAll: { en: "Types and members", de: "Typen und Member" },
  levelAllTitle: { en: "Unused types, and unused members of used types", de: "Ungenutzte Typen und ungenutzte Member benutzter Typen" },
  levelTypes: { en: "Types", de: "Typen" },
  levelTypesTitle: { en: "Only unused types: buildings", de: "Nur ungenutzte Typen: Gebäude" },
  levelMembers: { en: "Members", de: "Member" },
  levelMembersTitle: { en: "Only unused members of used types: floors", de: "Nur ungenutzte Member benutzter Typen: Etagen" },
  likelyPossible: { en: "{likely} likely, {possible} possible", de: "{likely} wahrscheinlich, {possible} möglich" },
  ofThemTests: { en: "{count} of them used by tests only", de: "davon {count} nur von Tests benutzt" },
  types: { en: { one: "{count} type", other: "{count} types" }, de: { one: "{count} Typ", other: "{count} Typen" } },
  members: { en: { one: "{count} member", other: "{count} members" }, de: "{count} Member" },
  ofUsedTypes: { en: { one: "{count} used type", other: "{count} used types" }, de: { one: "{count} benutztem Typ", other: "{count} benutzten Typen" } },
  typesAndMembers: { en: "{types} and {members} of {users}", de: "{types} und {members} in {users}" },
  islands: { en: { one: "{count} island", other: "{count} islands" }, de: { one: "{count} Insel", other: "{count} Inseln" } },
  notesSummary: {
    en: { one: "{summary}: {parts}. Not judged: {count} type ({why}).", other: "{summary}: {parts}. Not judged: {count} types ({why})." },
    de: { one: "{summary}: {parts}. Nicht beurteilt: {count} Typ ({why}).", other: "{summary}: {parts}. Nicht beurteilt: {count} Typen ({why})." },
  },
  notesSource: {
    en: "The verdict comes from the {source}. Used is what a root reaches. These are candidates, not proof.",
    de: "Das Urteil kommt aus der {source}. Benutzt ist, was eine Wurzel erreicht. Das sind Kandidaten, kein Beweis.",
  },
  notesSourceRoots: {
    en: "The verdict comes from the {source}. Used is what a root reaches: {roots}. These are candidates, not proof.",
    de: "Das Urteil kommt aus der {source}. Benutzt ist, was eine Wurzel erreicht: {roots}. Das sind Kandidaten, kein Beweis.",
  },
  limits: { en: "Limits of the analysis: {limits}", de: "Grenzen der Analyse: {limits}" },
  limitsSummary: {
    en: { one: "Limits of the analysis ({count} note of {provider})", other: "Limits of the analysis ({count} notes of {provider})" },
    de: { one: "Grenzen der Analyse ({count} Hinweis von {provider}, auf Englisch)", other: "Grenzen der Analyse ({count} Hinweise von {provider}, auf Englisch)" },
  },
  limitsTitle: {
    en: "What the analysis cannot see, in the words of its provider. Open for the whole text.",
    de: "Was die Analyse nicht sehen kann, in den Worten ihres Analysewerkzeugs (auf Englisch). Aufklappen für den ganzen Text.",
  },
  rootEntryPoint: { en: "entry points", de: "Einstiegspunkte" },
  rootTest: { en: "tests", de: "Tests" },
  rootPublicApi: { en: "public API", de: "öffentliche API" },
  rootFramework: { en: "called by the framework", de: "vom Framework aufgerufen" },
  rootMarkup: { en: "named in markup", de: "im Markup genannt" },
  rootDeclared: { en: "declared by attribute", de: "per Attribut erklärt" },
  rootGenerated: { en: "used by generated code", de: "von generiertem Code benutzt" },
  islandOf: { en: "island of {count}", de: "Insel aus {count}" },
  levelType: { en: "type", de: "Typ" },
  levelMember: { en: "member", de: "Member" },
  confidenceLikely: { en: "likely", de: "wahrscheinlich" },
  confidencePossible: { en: "possible", de: "möglich" },
  confidenceKept: { en: "kept", de: "behalten" },
  colName: { en: "Name", de: "Name" },
  colWhere: { en: "Where", de: "Wo" },
  colLevel: { en: "Level", de: "Ebene" },
  colConfidence: { en: "Confidence", de: "Sicherheit" },
  colWhy: { en: "Why", de: "Grund" },
  colDoubts: { en: "Doubts", de: "Zweifel" },
  colLines: { en: "Lines", de: "Zeilen" },
  colNote: { en: "Note", de: "Vermerk" },
  testsOnlyDoubt: { en: "Used by tests only, with a doubt.", de: "Nur von Tests benutzt, mit einem Zweifel." },
  testsOnly: { en: "Used by tests only.", de: "Nur von Tests benutzt." },
  possibly: { en: "Possibly unused: a doubt speaks against it.", de: "Möglicherweise ungenutzt: Ein Zweifel spricht dagegen." },
  likely: { en: "Likely unused: nothing speaks against it.", de: "Wahrscheinlich ungenutzt: Nichts spricht dagegen." },
  aNoteKeeps: { en: "a note keeps it", de: "ein Vermerk behält ihn" },
  keptHeld: { en: "Kept: {note} on purpose.", de: "Behalten: {note}." },
  keptNote: { en: "Kept on purpose: {note}", de: "Bewusst behalten: {note}" },
  withoutTests: { en: "Without that, the analysis finds only tests that use it.", de: "Ohne das findet die Analyse nur Tests, die ihn benutzen." },
  withoutPossible: { en: "Without that, the analysis calls it possibly unused.", de: "Ohne das nennt die Analyse ihn möglicherweise ungenutzt." },
  withoutLikely: { en: "Without that, the analysis calls it likely unused.", de: "Ohne das nennt die Analyse ihn wahrscheinlich ungenutzt." },
  doubt: { en: "Doubt: {sentence}", de: "Zweifel: {sentence}" },
  more: { en: "{names} and {count} more", de: moreTextDe("{names} und {count} {weitere}", NOM_M) },
  // After "mit": the dative.
  moreDat: { en: "{names} and {count} more", de: moreTextDe("{names} und {count} {weitere}", DAT) },
  noneHere: {
    en: { one: "No unused types found among the {count} type here.", other: "No unused types found among the {count} types here." },
    de: { one: "Kein ungenutzter Typ gefunden: Hier steht {count} Typ.", other: "Unter den {count} Typen hier ist kein ungenutzter." },
  },
  foundHere: {
    en: { one: "{count} of {types} here is a candidate.", other: "{count} of {types} here are candidates." },
    de: { one: "{count} von {types} hier ist ein Kandidat.", other: "{count} von {types} hier sind Kandidaten." },
  },
  island: {
    en: "It is on an island of {count} unused types that refer only to each other: with {names}.",
    de: "Er liegt auf einer Insel aus {count} ungenutzten Typen, die nur aufeinander verweisen: mit {names}.",
  },
  notJudgedTest: { en: "Not judged: test code is left out of the analysis.", de: "Nicht beurteilt: Testcode bleibt außerhalb der Analyse." },
  notJudgedGenerated: { en: "Not judged: generated code is left out of the analysis.", de: "Nicht beurteilt: Generierter Code bleibt außerhalb der Analyse." },
  notJudgedOutside: { en: "Not judged: code outside the analysis could use this project.", de: "Nicht beurteilt: Code außerhalb der Analyse könnte dieses Projekt benutzen." },
  rootOf: { en: "A root of the analysis: {kind}.", de: "Eine Wurzel der Analyse: {kind}." },
  rootOfEntry: { en: "A root of the analysis: {kind}, as {entry}.", de: "Eine Wurzel der Analyse: {kind}, als {entry}." },
  rootEntry: { en: "A root of the analysis, as {entry}.", de: "Eine Wurzel der Analyse, als {entry}." },
  root: { en: "A root of the analysis.", de: "Eine Wurzel der Analyse." },
  keptOnPurpose: { en: "Kept on purpose: {text} ({how}).", de: "Bewusst behalten: {text} ({how})." },
  keptOnPurposeBare: { en: "Kept on purpose ({how}).", de: "Bewusst behalten ({how})." },
  used: { en: "Used: a root reaches it.", de: "Benutzt: Eine Wurzel erreicht ihn." },
  noteNotNeeded: { en: "It carries a keep note, but is used again: the note is no longer needed.", de: "Er trägt einen Vermerk zum Behalten, wird aber wieder benutzt: Der Vermerk ist nicht mehr nötig." },
  splitLikely: { en: "likely", de: "wahrscheinlich" },
  splitPossible: { en: "possible", de: "möglich" },
  membersLook: {
    en: { one: "{count} member of it looks unused ({split}): {names}.", other: "{count} members of it look unused ({split}): {names}." },
    de: { one: "{count} Member davon wirkt ungenutzt ({split}): {names}.", other: "{count} Member davon wirken ungenutzt ({split}): {names}." },
  },
  onlyTestsReach: { en: "Only tests reach it, from", de: "Nur Tests erreichen ihn, von" },
  aliveFrom: { en: "Why is it alive? Reached from a root ({kind}):", de: "Warum ist er lebendig? Erreicht von einer Wurzel ({kind}):" },
  alive: { en: "Why is it alive? Reached from a root:", de: "Warum ist er lebendig? Erreicht von einer Wurzel:" },
});

export const VERDICT_COLORS = {
  /** Candidate without a doubt. */
  likely: "#ff6b5b",
  /** Candidate with a doubt: lighter, and hatched. */
  possible: "#ffb3a7",
  /** Only tests refer to it. */
  testsOnly: "#f2c14e",
  /** Kept on purpose: calm, not a signal. */
  kept: "#7fb6d9",
  /** A used type that holds unused members (shown with the level "Members"). */
  withMembers: "#d99a8f",
} as const;

/** What the view lets the user narrow. `showPublic` belongs to stage 1, the rest to stage 2. */
export interface UnusedFilter {
  /** Stage 1: show public types without incoming relations as well. */
  showPublic: boolean;
  /** Only candidates without a doubt. */
  likelyOnly: boolean;
  /** Types (buildings), members of used types (floors), or both. */
  level: "all" | "types" | "members";
  /** Leave out what only tests refer to. */
  hideTests: boolean;
  /** Show what is kept on purpose. */
  showKept: boolean;
}

export const DEFAULT_UNUSED_FILTER: UnusedFilter = { showPublic: true, likelyOnly: false, level: "all", hideTests: false, showKept: true };

/** How a floor (or a row of the member list) is marked in this lens. */
export type FloorVerdict = "likely" | "possible" | "testsOnly" | "kept";

export const FLOOR_VERDICT_WORDS: Record<FloorVerdict, string> = localTable(() => ({
  likely: m("wordLikely"),
  possible: m("wordPossible"),
  testsOnly: m("wordTestsOnly"),
  kept: m("wordKept"),
}));

/** Words of the kinds of roots the provider counts, for the notes; an unknown kind is shown as written. */
const ROOT_WORDS: Readonly<Record<string, string>> = localTable(() => ({
  entryPoint: m("rootEntryPoint"),
  test: m("rootTest"),
  publicApi: m("rootPublicApi"),
  framework: m("rootFramework"),
  markup: m("rootMarkup"),
  declared: m("rootDeclared"),
  generated: m("rootGenerated"),
}));

const LEVEL_WORDS: Readonly<Record<UsageCandidate["level"], string>> = localTable(() => ({ type: m("levelType"), member: m("levelMember") }));
const CONFIDENCE_WORDS: Readonly<Record<UsageCandidate["confidence"], string>> = localTable(() => ({ likely: m("confidenceLikely"), possible: m("confidencePossible"), kept: m("confidenceKept") }));

/**
 * Why a kept candidate is kept, in the words of the window. Core writes the note in English where it makes it up
 * ("needed by PluginLoader, which is kept", "note in the code"); a reason written by someone stays as written.
 */
function noteOf(city: CityPackage & { usageInfo: NonNullable<CityPackage["usageInfo"]> }, c: UsageCandidate): string | undefined {
  if (c.keptBy === "held") {
    const by = c.level === "type" ? city.usageInfo.held.find((h) => h.node === c.node)?.by : c.member?.heldBy;
    if (by !== undefined) return neededByText(by);
  } else if (c.keptBy === "note") {
    const note = c.level === "type" ? city.usageInfo.kept.find((k) => k.node === c.node) : c.member?.note;
    if (note && (note.text === undefined || note.text === "")) return keepNoteHow(note);
  }
  return c.note;
}

// ---------------------------------------------------------------------------------------------------------
// Reading, kept per package: the lens, the legend, the list, the bar and the card all ask for it

interface Reading {
  key: string;
  candidates: UsageCandidate[];
  /** The candidate of a building, when its type is one. */
  byNode: Map<number, UsageCandidate>;
  /** Candidate members per building of a used type. */
  membersOf: Map<number, UsageCandidate[]>;
  summary: UsageSummary;
}

const cache = new WeakMap<CityPackage, Reading>();

function readingOf(city: CityPackage, kept?: KeptElsewhere): Reading {
  const key = kept && kept.size > 0 ? [...kept].map(([id, text]) => `${id}=${text}`).join("\n") : "";
  const cached = cache.get(city);
  if (cached && cached.key === key) return cached;
  const candidates = usageCandidates(city, kept);
  const byNode = new Map<number, UsageCandidate>();
  const membersOf = new Map<number, UsageCandidate[]>();
  for (const c of candidates) {
    if (c.level === "type") byNode.set(c.node, c);
    else {
      const list = membersOf.get(c.node);
      if (list) list.push(c);
      else membersOf.set(c.node, [c]);
    }
  }
  const reading: Reading = { key, candidates, byNode, membersOf, summary: summarizeUsage(city, candidates) };
  cache.set(city, reading);
  return reading;
}

/** Does the filter let a candidate through? */
function passes(c: UsageCandidate, f: UnusedFilter): boolean {
  if (f.level === "types" && c.level !== "type") return false;
  if (f.level === "members" && c.level !== "member") return false;
  if (c.confidence === "kept") return f.showKept;
  if (c.confidence === "possible" && f.likelyOnly) return false;
  if (c.state === "testsOnly" && f.hideTests) return false;
  return true;
}

const classOf = (c: UsageCandidate): FloorVerdict => (c.confidence === "kept" ? "kept" : c.state === "testsOnly" ? "testsOnly" : c.confidence);

/** The candidates the filter lets through, in the order of the list. */
export function shownCandidates(city: CityPackage | null, filter: UnusedFilter, kept?: KeptElsewhere): UsageCandidate[] {
  if (!hasUsage(city)) return [];
  return readingOf(city, kept).candidates.filter((c) => passes(c, filter));
}

// ---------------------------------------------------------------------------------------------------------
// Paint

/** Buildings named in the dusk: the largest candidates. */
export const UNUSED_LABELS = 5;

/** The candidates of a building that the filter lets through and that are not kept: what makes it glow. */
function openMembers(r: Reading, node: number, filter: UnusedFilter): UsageCandidate[] {
  return (r.membersOf.get(node) ?? []).filter((c) => c.confidence !== "kept" && passes(c, filter));
}

/**
 * The signs of the lens: the largest candidates the filter shows, a type by its lines, a used type by the lines of
 * its unused members ("OrderService · 3 members, 120 lines"); ties by confidence, then by name. In the colour of
 * their verdict. The order is core's `unusedBuildings`, so `look` names the same buildings in
 * the same order; kept code never carries a sign, whatever `showKept` says.
 */
export function verdictLabels(city: CityPackage | null, filter: UnusedFilter, kept?: KeptElsewhere, max = UNUSED_LABELS): ArcLabel[] {
  if (!hasUsage(city)) return [];
  const r = readingOf(city, kept);
  const buildings = unusedBuildings(city, r.candidates, { level: filter.level, likelyOnly: filter.likelyOnly, hideTests: filter.hideTests });
  return buildings.slice(0, max).map((b) =>
    b.type
      ? { node: b.node, text: m("signType", { name: labelOf(city, b.node), count: b.lines }), color: VERDICT_COLORS[classOf(b.type)] }
      : { node: b.node, text: m("signMembers", { name: labelOf(city, b.node), count: b.members.length, lines: m("lines", { count: b.lines }) }), color: VERDICT_COLORS.withMembers },
  );
}

/** Colours, states and signs per node; `null` when the package has no verdict. */
export function verdictPaint(city: CityPackage | null, filter: UnusedFilter, kept?: KeptElsewhere): { states: Uint8Array; colors: Uint16Array; palette: string[]; strongest: true; labels: ArcLabel[] } | null {
  if (!hasUsage(city)) return null;
  const r = readingOf(city, kept);
  const base = city.palette.length;
  // Weakest first: a later entry is the stronger one, so the mini map shows a district in its strongest colour.
  const order = ["kept", "withMembers", "testsOnly", "possible", "likely"] as const;
  const palette = [...city.palette, ...order.map((k) => VERDICT_COLORS[k])];
  const at = (k: (typeof order)[number]) => base + order.indexOf(k);
  const colors = Uint16Array.from(city.color);
  const states = new Uint8Array(city.nodeCount);
  for (let i = 1; i < city.nodeCount; i++) {
    if (city.kind[i] !== NodeKind.Building) continue;
    const c = r.byNode.get(i);
    if (c && passes(c, filter)) {
      const cls = classOf(c);
      colors[i] = at(cls);
      // Kept is decided: it stands in its calm colour and does not glow.
      states[i] = cls === "kept" ? 0 : NodeState.Highlighted | (c.confidence === "possible" ? NodeState.Hatched : 0);
      continue;
    }
    // The buildings that hold unused members glow in their own colour, unless only types are asked for.
    if (filter.level !== "types" && openMembers(r, i, filter).length > 0) {
      colors[i] = at("withMembers");
      states[i] = NodeState.Highlighted;
      continue;
    }
    states[i] = NodeState.Dimmed;
  }
  return { states, colors, palette, strongest: true, labels: verdictLabels(city, filter, kept) };
}

// ---------------------------------------------------------------------------------------------------------
// Legend, filter bar, settings

/** What carries no judgement: "tests, generated code, 2 projects code outside could use". */
function notJudgedWhy(city: CityPackage & { usageInfo: NonNullable<CityPackage["usageInfo"]> }): string {
  const left = city.usageInfo.notJudgedProjects;
  return left > 0 ? m("notJudgedWhyProjects", { count: left }) : m("notJudgedWhy");
}

/** The legend of stage 2: what the colours mean, what is dimmed and why, and where the verdict comes from. */
export function verdictLegend(city: CityPackage | null, filter: UnusedFilter, kept?: KeptElsewhere): LegendItem[] {
  if (!hasUsage(city)) return [];
  const { summary: s, candidates } = readingOf(city, kept);
  const items: LegendItem[] = [];
  if (filter.level === "members") items.push({ swatch: "box", color: VERDICT_COLORS.withMembers, text: m("holdsMembers") });
  else {
    items.push({ swatch: "box", color: VERDICT_COLORS.likely, text: m("legendLikely") });
    if (!filter.likelyOnly) items.push({ swatch: "hatch", color: VERDICT_COLORS.possible, text: m("legendPossible") });
    if (!filter.hideTests && candidates.some((c) => c.level === "type" && c.state === "testsOnly")) items.push({ swatch: "box", color: VERDICT_COLORS.testsOnly, text: m("wordTestsOnly") });
    if (filter.showKept && candidates.some((c) => c.level === "type" && c.confidence === "kept")) items.push({ swatch: "box", color: VERDICT_COLORS.kept, text: m("wordKept") });
  }
  if (filter.level === "all" && s.typesWithMembers > 0) items.push({ swatch: "box", color: VERDICT_COLORS.withMembers, text: m("withMembersShown", { count: s.typesWithMembers }) });
  // Right after the colours: the line at the bottom is cut where the window ends, and this must not be lost.
  items.push({ swatch: "none", text: m("notProof", { source: usageSourceText(city.usageInfo) }) });
  items.push({ swatch: "none", text: m("dimmed", { why: notJudgedWhy(city) }) });
  if (filter.level === "types" && s.typesWithMembers > 0) items.push({ swatch: "none", text: m("withMembers", { count: s.typesWithMembers }) });
  return items;
}

/** Legend entries for the floors of an opened building in this lens. */
export function floorVerdictLegend(): LegendItem[] {
  return [
    { swatch: "box", color: VERDICT_COLORS.likely, text: m("floorLikely") },
    { swatch: "box", color: VERDICT_COLORS.possible, text: m("wordPossible") },
    { swatch: "box", color: VERDICT_COLORS.testsOnly, text: m("floorTestsOnly") },
    { swatch: "box", color: VERDICT_COLORS.kept, text: m("floorKept") },
  ];
}

/** A chip of the filter bar: the total, or one restriction that can be taken away. */
export interface UnusedChip {
  text: string;
  title: string;
  /** The filter without this restriction; missing: the chip only informs. */
  without?: UnusedFilter;
}

export function verdictChips(city: CityPackage | null, filter: UnusedFilter, kept?: KeptElsewhere): UnusedChip[] {
  if (!hasUsage(city)) return [];
  const chips: UnusedChip[] = [{ text: usageSummaryText(readingOf(city, kept).summary), title: m("chipTitle", { source: usageSourceText(city.usageInfo) }) }];
  if (filter.likelyOnly) chips.push({ text: m("likelyOnlyChip"), title: m("showPossible"), without: { ...filter, likelyOnly: false } });
  if (filter.level !== "all") chips.push({ text: filter.level === "types" ? m("typesOnly") : m("membersOnly"), title: m("showBoth"), without: { ...filter, level: "all" } });
  if (filter.hideTests) chips.push({ text: m("testsHidden"), title: m("showTests"), without: { ...filter, hideTests: false } });
  if (!filter.showKept) chips.push({ text: m("keptHidden"), title: m("showKeptAgain"), without: { ...filter, showKept: true } });
  return chips;
}

/** A switch of the lens: a label, whether it is on, and the filter a click leads to. */
export interface UnusedSwitch {
  label: string;
  title: string;
  on: boolean;
  next: UnusedFilter;
  /** `check` stands alone; `choice` is one of a group of which exactly one is on. */
  kind: "check" | "choice";
}

export function verdictSwitches(filter: UnusedFilter): UnusedSwitch[] {
  const level = (value: UnusedFilter["level"], label: string, title: string): UnusedSwitch => ({ label, title, on: filter.level === value, next: { ...filter, level: value }, kind: "choice" });
  return [
    { label: m("likelyOnly"), title: m("likelyOnlyTitle"), on: filter.likelyOnly, next: { ...filter, likelyOnly: !filter.likelyOnly }, kind: "check" },
    { label: m("hideTests"), title: m("hideTestsTitle"), on: filter.hideTests, next: { ...filter, hideTests: !filter.hideTests }, kind: "check" },
    { label: m("showKept"), title: m("showKeptTitle"), on: filter.showKept, next: { ...filter, showKept: !filter.showKept }, kind: "check" },
    level("all", m("levelAll"), m("levelAllTitle")),
    level("types", m("levelTypes"), m("levelTypesTitle")),
    level("members", m("levelMembers"), m("levelMembersTitle")),
  ];
}

/** What the panel of the lens says under its switches: the counts, the source, and the limits of the analysis. */
export function verdictNotes(city: CityPackage | null, kept?: KeptElsewhere): string[] {
  if (!hasUsage(city)) return [];
  const { summary: s } = readingOf(city, kept);
  const info = city.usageInfo;
  const parts = [m("likelyPossible", { likely: s.likely, possible: s.possible })];
  if (s.testsOnly > 0) parts.push(m("ofThemTests", { count: s.testsOnly }));
  const types = m("types", { count: s.types });
  parts.push(s.members > 0 ? m("typesAndMembers", { types, members: m("members", { count: s.members }), users: m("ofUsedTypes", { count: s.typesWithMembers }) }) : types);
  if (s.islands > 0) parts.push(m("islands", { count: s.islands }));
  const roots = Object.entries(info.roots).filter(([, n]) => n > 0).map(([kind, n]) => `${formatNumber(n)} ${ROOT_WORDS[kind] ?? kind}`);
  const source = usageSourceText(info);
  const out = [
    m("notesSummary", { summary: usageSummaryText(s), parts: parts.join("; "), count: s.notJudged, why: notJudgedWhy(city) }),
    roots.length > 0 ? m("notesSourceRoots", { source, roots: roots.join(", ") }) : m("notesSource", { source }),
  ];
  out.push(m("largestNamed"));
  return out;
}

/** The limits of the analysis: a short summary and the provider's sentences, folded (`verdictLimits`). */
export interface UsageLimits {
  summary: string;
  title: string;
  /** The provider's sentences, as it wrote them (English: they come from the model). */
  sentences: string[];
}

/**
 * The limits of the analysis, for a disclosure under the notes: AICB writes several kilobytes of English
 * sentences, which would bury the notes of the lens, also in a German window. The summary says how many and whose;
 * the sentences stand behind it unchanged. Null without usage or without limits.
 */
export function verdictLimits(city: CityPackage | null): UsageLimits | null {
  if (!hasUsage(city)) return null;
  const sentences = city.usageInfo.limits.filter((s) => s.trim() !== "");
  if (sentences.length === 0) return null;
  return { summary: m("limitsSummary", { count: sentences.length, provider: city.usageInfo.provider }), title: m("limitsTitle"), sentences };
}

// ---------------------------------------------------------------------------------------------------------
// List

function whyShort(c: UsageCandidate): string {
  const parts = c.reasons.map((r) => USAGE_REASON_TEXT[r].short);
  if (c.island !== undefined) parts.push(m("islandOf", { count: c.island }));
  return parts.join(" · ");
}

/** The list of stage 2: one row per candidate, by confidence and then lines; a member row opens its code. */
export function verdictRows(city: CityPackage | null, filter: UnusedFilter, kept?: KeptElsewhere): ListModel | null {
  if (!hasUsage(city)) return null;
  const shown = shownCandidates(city, filter, kept);
  const rows: ListRow[] = shown.map((c) => ({
    index: c.node,
    ...(c.level === "member" ? { open: c.id } : {}),
    cells: {
      name: c.name,
      where: placeText(city, c.node),
      level: c.level,
      confidence: c.confidence,
      why: whyShort(c),
      doubts: c.doubts.map((d) => USAGE_DOUBT_TEXT[d].short).join(", "),
      lines: c.lines,
      note: noteOf(city, c) ?? "",
    },
    shown: { level: LEVEL_WORDS[c.level], confidence: CONFIDENCE_WORDS[c.confidence] },
  }));
  return {
    title: usageSummaryText(summarizeUsage(city, shown)),
    columns: [
      { key: "name", label: m("colName") },
      { key: "where", label: m("colWhere") },
      { key: "level", label: m("colLevel") },
      { key: "confidence", label: m("colConfidence") },
      { key: "why", label: m("colWhy") },
      { key: "doubts", label: m("colDoubts") },
      { key: "lines", label: m("colLines"), numeric: true },
      { key: "note", label: m("colNote") },
    ],
    rows,
  };
}

// ---------------------------------------------------------------------------------------------------------
// Card

function candidateLines(c: UsageCandidate, note: string | undefined, island: string | null): string[] {
  const verdict = c.state === "testsOnly" ? (c.confidence === "possible" ? m("testsOnlyDoubt") : m("testsOnly")) : c.confidence === "possible" ? m("possibly") : m("likely");
  const out: string[] = [];
  if (c.confidence === "kept") {
    const why = note ?? m("aNoteKeeps");
    out.push(c.keptBy === "held" ? m("keptHeld", { note: why }) : m("keptNote", { note: why }));
    out.push(c.state === "testsOnly" ? m("withoutTests") : c.doubts.length > 0 ? m("withoutPossible") : m("withoutLikely"));
  } else out.push(verdict);
  // The reason `testsOnly` repeats the verdict; the others say why it is a candidate.
  for (const r of c.reasons) if (!(r === "testsOnly" && c.state === "testsOnly")) out.push(USAGE_REASON_TEXT[r].sentence);
  if (island) out.push(island);
  for (const d of c.doubts) out.push(m("doubt", { sentence: USAGE_DOUBT_TEXT[d].sentence }));
  return out;
}

function names(list: readonly string[], key: "more" | "moreDat" = "more", max = 4): string {
  return list.length <= max ? list.join(", ") : m(key, { names: list.slice(0, max).join(", "), count: list.length - max });
}

/**
 * What the card says first in this lens: the verdict, then one sentence per reason and doubt. The first
 * line is the verdict. Null when the package has no verdict or the node none (the land).
 */
export function verdictCard(city: CityPackage | null, node: number, kept?: KeptElsewhere): string[] | null {
  if (!hasUsage(city) || node <= 0 || node >= city.nodeCount) return null;
  const r = readingOf(city, kept);
  if (city.kind[node] !== NodeKind.Building) {
    // A place: how much of it the analysis found.
    let buildings = 0;
    let found = 0;
    for (let i = node + 1; i < city.subtreeEnd[node]!; i++) {
      if (city.kind[i] !== NodeKind.Building) continue;
      buildings++;
      const c = r.byNode.get(i);
      if (c && c.confidence !== "kept") found++;
    }
    if (buildings === 0) return null;
    return [found === 0 ? m("noneHere", { count: buildings }) : m("foundHere", { count: found, types: m("types", { count: buildings }) })];
  }

  const verdict = city.usage[node]!;
  const c = r.byNode.get(node);
  if (c) {
    const island = city.usageInfo.islands.find((g) => g.includes(node));
    const others = island ? island.filter((n) => n !== node).map((n) => labelOf(city, n)) : [];
    return candidateLines(c, noteOf(city, c), island ? m("island", { count: island.length, names: names(others, "moreDat") }) : null);
  }
  const out: string[] = [];
  switch (usageCodeOf(verdict)) {
    case UsageCode.NotJudged: {
      const flags = city.flags[node]!;
      out.push(flags & Flag.Test ? m("notJudgedTest") : flags & Flag.Generated ? m("notJudgedGenerated") : m("notJudgedOutside"));
      return out;
    }
    case UsageCode.Root: {
      const kind: KnownRootKind | null = rootKindOf(city.usageWhy[node]!);
      // The kind of entry where the model names it (`usageInfo.entries`): "…: an entry point, as top-level statements."
      const e = city.usageInfo.entries?.find((x) => x.node === node);
      const entry = e && typeof e.kind === "string" ? entryTextL(e.via ? { kind: e.kind, via: e.via } : { kind: e.kind }) : null;
      out.push(kind ? (entry ? m("rootOfEntry", { kind: ROOT_KIND_TEXT[kind], entry }) : m("rootOf", { kind: ROOT_KIND_TEXT[kind] })) : entry ? m("rootEntry", { entry }) : m("root"));
      const note = verdict & UsageBit.Kept ? city.usageInfo.kept.find((k) => k.node === node) : undefined;
      if (note) out.push(note.text ? m("keptOnPurpose", { text: note.text, how: keepNoteHow(note) }) : m("keptOnPurposeBare", { how: keepNoteHow(note) }));
      break;
    }
    case UsageCode.Used:
      out.push(m("used"));
      break;
    default:
      return null;
  }
  if (verdict & UsageBit.NoteNotNeeded) out.push(m("noteNotNeeded"));
  const members = (r.membersOf.get(node) ?? []).filter((x) => x.confidence !== "kept");
  if (members.length > 0) {
    const likely = members.filter((x) => x.confidence === "likely").length;
    const split = likely === members.length ? m("splitLikely") : likely === 0 ? m("splitPossible") : m("likelyPossible", { likely, possible: members.length - likely });
    out.push(m("membersLook", { count: members.length, split, names: names(members.map((x) => x.member!.name)) }));
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// Floors of an opened building

/**
 * How the members of a building are marked: the candidates among them, or all of them when the type itself is a
 * candidate (they share its verdict). Empty for a building without any, and without a verdict in the package.
 */
export function floorVerdicts(city: CityPackage | null, node: number, members: readonly { id: string }[], kept?: KeptElsewhere): Map<string, FloorVerdict> {
  const out = new Map<string, FloorVerdict>();
  if (!hasUsage(city)) return out;
  const r = readingOf(city, kept);
  const type = r.byNode.get(node);
  if (type) for (const m of members) out.set(m.id, classOf(type));
  else for (const c of r.membersOf.get(node) ?? []) out.set(c.id, classOf(c));
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// "Why is it alive?"

/** The way from a root to a used type, for the card: a lead-in, the steps, and the view that shows it. */
export interface AliveInfo {
  lead: string;
  steps: { id: string; name: string; inherits: boolean }[];
  /** Selection, lens and focus that show the way with the lens Relations: every step, and what each refers to. */
  view: { select: string[]; lens: "relations"; focus: Focus };
}

/** Null without a way of at least two steps (a root says so itself on the card). */
export function aliveInfo(details: TypeDetails | null): AliveInfo | null {
  const alive = details?.alive;
  if (!alive || alive.path.length < 2) return null;
  const kind = alive.root as KnownRootKind | undefined;
  const root = kind === "test" ? m("onlyTestsReach") : kind && ROOT_KIND_TEXT[kind] ? m("aliveFrom", { kind: ROOT_KIND_TEXT[kind] }) : m("alive");
  return {
    lead: root,
    steps: alive.path.map((s) => ({ id: s.id, name: s.name, inherits: s.inherits === true })),
    view: { select: alive.path.map((s) => s.id), lens: "relations", focus: { direction: "out", depth: 1, rest: "dim" } },
  };
}
