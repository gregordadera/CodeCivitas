/**
 * Proposals in the window: planned changes to the code as data, made by a click in the card or
 * suggested by the agent, ordered only by the user. Pure logic without DOM or three.js: the requests to the
 * server and what came back, the words of the card and the list, and the offer when the build mode refuses a swap
 * across a district border. The window (`window/proposals.ts`) draws it.
 *
 * - The card keeps facts and estimates apart: what the model says (lines, places, who refers to it) and what
 *   the preview assumes (everything that follows from "all references move with it").
 * - A proposal of the agent is its suggestion and says so ("suggested by Claude"), like a suggestion in the zoning.
 * - Names and titles come from the model or a person; the window sets them as text only.
 * - The words follow the language of the window, the titles of drafts made here too: they are the user's words for
 *   the agent. What the server writes (summary, notices, acceptance, errors) is said by its keys where it sends them
 *   (notices, acceptance), else it comes as it is.
 */

import {
  memberShortOfId,
  NodeKind,
  pathMemberRef,
  plainLine,
  shortTypeName,
  type CityPackage,
  type MemberFacts,
  type MemberKin,
  type MemberKind,
  type MemberRelations,
  type ProposalEntry,
  type ProposalInput,
  type ProposalState,
  type ServerMessage,
  type StepPreview,
  type ViewMessage,
} from "@codecivitas/core";
import { formatList, locale, localTable, messages } from "../i18n/i18n.js";
import { effectSentences, noticeDe, STALE_DE, stepSentence } from "../i18n/core/proposal.js";
import { sentenceDe } from "../i18n/core/acceptance.js";
import { ACC_M, DAT, NOM_F, NOM_M, NOM_N, namesWithMoreDe, type MoreDe } from "../i18n/core/more-de.js";

const m = messages("proposals", {
  draft: { en: "draft, not ordered", de: "Entwurf, nicht beauftragt" },
  ordered: { en: "ordered", de: "beauftragt" },
  accepted: { en: "accepted", de: "abgenommen" },
  deviates: { en: "deviates from the plan", de: "weicht vom Plan ab" },
  withdrawn: { en: "withdrawn", de: "zurückgezogen" },
  andMore: { en: "{names} and {count} more", de: "{names} und {count} weitere" },
  globalNamespace: { en: "the global namespace", de: "globaler Namespace" },
  // Counts inside the sentences; German in the case the sentence needs (dative after "von", "in", "an").
  lines: { en: { one: "{count} line", other: "{count} lines" }, de: { one: "{count} Zeile", other: "{count} Zeilen" } },
  places: { en: { one: "{count} place", other: "{count} places" }, de: { one: "{count} Stelle", other: "{count} Stellen" } },
  types: { en: { one: "{count} type", other: "{count} types" }, de: { one: "{count} Typ", other: "{count} Typen" } },
  members: { en: { one: "{count} member", other: "{count} members" }, de: { one: "{count} Member", other: "{count} Membern" } },
  // What the model says about a member.
  callersUnknown: { en: "Who calls it is not known: the model has no relations between members.", de: "Wer ihn aufruft, ist nicht bekannt: Das Modell kennt keine Beziehungen zwischen Membern." },
  noCallers: { en: "Nothing in the solution calls or uses it.", de: "Nichts in der Solution ruft ihn auf oder benutzt ihn." },
  callers: { en: "Called or used by {members} in {types} at {places}: {names}.", de: "Aufgerufen oder benutzt von {members} in {types} an {places}: {names}." },
  overrides: { en: "overrides", de: "überschreibt" },
  implements: { en: "implements", de: "implementiert" },
  overriddenBy: { en: "is overridden in", de: "wird überschrieben in" },
  implementedBy: { en: "is implemented in", de: "wird implementiert in" },
  kinPart: { en: "it {how} {names}", de: "er {how} {names}" },
  kin: { en: "Same signature along the inheritance: {parts}.", de: "Gleiche Signatur entlang der Vererbung: {parts}." },
  overloads: {
    en: { one: "{count} other overload of {name} stays as it is.", other: "{count} other overloads of {name} stay as they are." },
    de: { one: "{count} weitere Überladung von {name} bleibt, wie sie ist.", other: "{count} weitere Überladungen von {name} bleiben, wie sie sind." },
  },
  // Steps on a member.
  freesIn: { en: "Frees {lines} in {type}.", de: "Gibt {lines} in {type} frei." },
  privateChain: {
    en: { one: "Then {count} private member would be unused: {names}.", other: "Then {count} private members would be unused: {names}." },
    de: { one: "Dann wäre {count} privater Member ungenutzt: {names}.", other: "Dann wären {count} private Member ungenutzt: {names}." },
  },
  nothingElse: { en: "Nothing else would become unused.", de: "Sonst würde nichts ungenutzt." },
  renameMember: { en: "Changes {places} in {types} that call or use it.", de: "Ändert {places} in {types}, die ihn aufrufen oder benutzen." },
  renamePlacesUnknown: { en: "The places that call it are not known.", de: "Die Stellen, die ihn aufrufen, sind nicht bekannt." },
  nameTakenIn: { en: "The name is taken in {type}: {names}.", de: "Der Name ist in {type} schon vergeben: {names}." },
  becomesOverload: { en: "It becomes an overload of {names}.", de: "Er wird zu einer Überladung von {names}." },
  moveMember: { en: "From {from} into {to}; new full name {name}.", de: "Aus {from} in {to}; neuer vollständiger Name {name}." },
  leftBehind: {
    en: { one: "It uses {count} member that stays in {type}: {names}.", other: "It uses {count} members that stay in {type}: {names}." },
    de: { one: "Er benutzt {count} Member, der in {type} bleibt: {names}.", other: "Er benutzt {count} Member, die in {type} bleiben: {names}." },
  },
  targetHas: { en: "The target already has {names}.", de: "Das Ziel hat schon {names}." },
  noteKeep: { en: "keep", de: "KEEP" },
  noteCaution: { en: "caution", de: "CAUTION" },
  noteExists: { en: "It already has a {kind} note.", de: "Er hat schon einen Vermerk {kind}." },
  noteNew: { en: "A {kind} note: “{text}”.", de: "Ein Vermerk {kind}: „{text}“." },
  notEstimated: { en: "Not estimated yet.", de: "Noch nicht geschätzt." },
  // What a move changes: estimates.
  noRelationChange: { en: "No change in the relations between districts.", de: "Keine Änderung der Beziehungen zwischen Vierteln." },
  newRelations: { en: { one: "{count} new relation", other: "{count} new relations" }, de: { one: "{count} neue Beziehung", other: "{count} neue Beziehungen" } },
  droppedRelations: { en: { one: "{count} dropped relation", other: "{count} dropped relations" }, de: { one: "{count} entfallene Beziehung", other: "{count} entfallene Beziehungen" } },
  relationChange: { en: "{added} and {dropped} between districts.", de: "{added} und {dropped} zwischen Vierteln." },
  projectReferences: { en: { one: "{count} new project reference", other: "{count} new project references" }, de: { one: "{count} neue Projektreferenz", other: "{count} neue Projektreferenzen" } },
  needs: { en: "Needs {references}: {names}.", de: "Braucht {references}: {names}." },
  noNewCycles: { en: "No new cycles.", de: "Keine neuen Zyklen." },
  // What all steps together change (before and after).
  beforeAfter: { en: "Before and after:", de: "Vorher und nachher:" },
  beforeAfterAll: { en: "Before and after, all steps together:", de: "Vorher und nachher, alle Schritte zusammen:" },
  // The list of proposals: a heading over a list with one item per sentence.
  beforeAfterLine: { en: "Before and after (estimate)", de: "Vorher und nachher (Schätzung)" },
  cycleGrowsProjects: {
    en: { one: "A cycle between {count} project grows: {members} (does not build).", other: "A cycle between {count} projects grows: {members} (does not build)." },
    de: { one: "Ein Zyklus zwischen {count} Projekt wächst: {members} (der Build schlägt fehl).", other: "Ein Zyklus zwischen {count} Projekten wächst: {members} (der Build schlägt fehl)." },
  },
  cycleGrowsDistricts: {
    en: { one: "A cycle between {count} district grows: {members}.", other: "A cycle between {count} districts grows: {members}." },
    de: { one: "Ein Zyklus zwischen {count} Viertel wächst: {members}.", other: "Ein Zyklus zwischen {count} Vierteln wächst: {members}." },
  },
  cycleNewProjects: { en: "A new cycle between the projects: {members} (does not build).", de: "Ein neuer Zyklus zwischen den Projekten: {members} (der Build schlägt fehl)." },
  cycleNewDistricts: { en: "A new cycle between the districts: {members}.", de: "Ein neuer Zyklus zwischen den Vierteln: {members}." },
  moreCycles: { en: { one: "And {count} more cycle.", other: "And {count} more cycles." }, de: { one: "Und {count} weiterer Zyklus.", other: "Und {count} weitere Zyklen." } },
  againstLayers: { en: "Against the layering: {names}.", de: "Gegen die Schichten: {names}." },
  becomePublic: { en: "Would have to become public: {names}.", de: { one: "Müsste öffentlich werden: {names}.", other: "Müssten öffentlich werden: {names}." } },
  // Steps on a type.
  frees: { en: "Frees {lines}.", de: "Gibt {lines} frei." },
  freesNested: {
    en: { one: "Frees {lines} (with {count} nested type).", other: "Frees {lines} (with {count} nested types)." },
    de: { one: "Gibt {lines} frei (mit {count} verschachteltem Typ).", other: "Gibt {lines} frei (mit {count} verschachtelten Typen)." },
  },
  deletesFiles: { en: { one: "Deletes the file {names}.", other: "Deletes the files {names}." }, de: { one: "Löscht die Datei {names}.", other: "Löscht die Dateien {names}." } },
  changesFiles: { en: "Changes {names}; other types stay there.", de: "Ändert {names}; andere Typen bleiben dort." },
  stillUsed: { en: "Still used by {types} at {places}: {names}.", de: "Noch benutzt von {types} an {places}: {names}." },
  noReferrer: { en: "No other type refers to it.", de: "Kein anderer Typ verweist darauf." },
  typeChain: {
    en: { one: "Then {count} more type would be unused, about {lines}: {names}.", other: "Then {count} more types would be unused, about {lines}: {names}." },
    de: { one: "Dann wäre {count} weiterer Typ ungenutzt, etwa {lines}: {names}.", other: "Dann wären {count} weitere Typen ungenutzt, etwa {lines}: {names}." },
  },
  renameType: { en: "Changes {places} in {types} that name it.", de: "Ändert {places} in {types}, die ihn nennen." },
  renameFile: { en: "Renames the file {from} to {to}.", de: "Benennt die Datei {from} in {to} um." },
  nameTakenNamespace: { en: "The name is taken in the same namespace: {names}.", de: "Der Name ist im selben Namespace schon vergeben: {names}." },
  sameNameElsewhere: { en: "The same name in another project: {names}.", de: "Derselbe Name in einem anderen Projekt: {names}." },
  inProject: { en: " in {project}", de: " im Projekt {project}" },
  moveType: { en: "From {from} to {to}{project}; new full name {name}.", de: "{from} → {to}{project}; neuer vollständiger Name {name}." },
  files: { en: { one: "File: {names}.", other: "Files: {names}." }, de: { one: "Datei: {names}.", other: "Dateien: {names}." } },
  sharedFile: { en: "{file} declares other types too: only this declaration moves.", de: "{file} deklariert auch andere Typen: Nur diese Deklaration wird verschoben." },
  nameTakenTarget: { en: "The name is taken at the target: {names}.", de: "Der Name ist am Ziel schon vergeben: {names}." },
  // Who made it, and its state.
  yours: { en: "yours", de: "von dir" },
  suggestedBy: { en: "suggested by {agent}", de: "von {agent} vorgeschlagen" },
  suggestedByYourAgent: { en: "suggested by your agent", de: "von deinem Agenten vorgeschlagen" },
  readBy: { en: ", read by {agent}", de: ", gelesen von {agent}" },
  readByYourAgent: { en: ", read by your agent", de: ", gelesen von deinem Agenten" },
  notRead: { en: ", not read yet", de: ", noch nicht gelesen" },
  // Titles of drafts: the user's words for the agent.
  removeTitle: { en: "Remove {name}", de: "{name} entfernen" },
  renameTitle: { en: "Rename {name} to {to}", de: "{name} in {to} umbenennen" },
  moveTitle: { en: "Move {name} to {to}", de: "{name} nach {to} verschieben" },
  moveGlobalTitle: { en: "Move {name} to the global namespace", de: "{name} in den globalen Namespace verschieben" },
  moveIntoTitle: { en: "Move {name} into {to}", de: "{name} in {to} verschieben" },
  offer: { en: "Move {name} to {to}{project}? (a proposal for the agent)", de: "{name} nach {to}{project} verschieben? (ein Vorhaben für den Agenten)" },
  offerGlobal: { en: "Move {name} to the global namespace{project}? (a proposal for the agent)", de: "{name} in den globalen Namespace{project} verschieben? (ein Vorhaben für den Agenten)" },
  // What the window says after an answer.
  suggests: { en: "{agent} suggests a proposal: {title}. The panel Agent lists it.", de: "{agent} schlägt ein Vorhaben vor: {title}. Das Panel Agent listet es." },
  yourAgentSuggests: { en: "Your agent suggests a proposal: {title}. The panel Agent lists it.", de: "Dein Agent schlägt ein Vorhaben vor: {title}. Das Panel Agent listet es." },
  judged: { en: "Proposal “{title}”: {verdict}", de: "Vorhaben „{title}“: {verdict}" },
  quoted: { en: "“{title}”", de: "„{title}“" },
  theProposal: { en: "the proposal", de: "das Vorhaben" },
  created: { en: "Draft made: {title}. Nothing is ordered yet.", de: "Entwurf angelegt: {title}. Noch ist nichts beauftragt." },
  orderedNote: { en: "Ordered: {title}. {agent} reads it with look.", de: "Beauftragt: {title}. {agent} liest es mit look." },
  orderedNoteYourAgent: { en: "Ordered: {title}. Your agent reads it with look.", de: "Beauftragt: {title}. Dein Agent liest es mit look." },
  withdrawnNote: { en: "Withdrawn: {title}.", de: "Zurückgezogen: {title}." },
  removed: { en: "Cleared from the list.", de: "Aus der Liste entfernt." },
  refreshed: { en: "Drafts previewed again on the analysis now shown.", de: "Entwürfe für die jetzt gezeigte Analyse neu berechnet." },
});

/** How the list and the card name a state. */
export const PROPOSAL_STATE_WORDS: Readonly<Record<ProposalState, string>> = localTable(() => ({
  draft: m("draft"),
  ordered: m("ordered"),
  accepted: m("accepted"),
  deviates: m("deviates"),
  withdrawn: m("withdrawn"),
}));

/** Names in a line before "and n more". */
const NAMES_MAX = 3;

const short = (qualified: string) => plainLine(shortTypeName(qualified), 120);
/**
 * "a, b, c and 2 more". German says the rest in the case and gender of its sentence (`more`: a type or member as subject
 * when not given): "Das Ziel hat schon A und 1 weiteren", "Dateien: a, b, c und 1 weitere".
 */
function names(list: readonly string[], total = list.length, more: MoreDe = NOM_M): string {
  if (locale() === "de") return namesWithMoreDe(list, total, NAMES_MAX, more);
  const shown = list.slice(0, NAMES_MAX);
  const rest = total - shown.length;
  if (rest > 0) return m("andMore", { names: shown.join(", "), count: Math.round(rest) });
  return formatList(shown);
}
const nsWords = (ns: string) => (ns === "" ? m("globalNamespace") : plainLine(ns, 200));
const lines = (n: number) => m("lines", { count: Math.round(n) });
const places = (n: number) => m("places", { count: Math.round(n) });
const types = (n: number) => m("types", { count: Math.round(n) });

/** One step of a preview in lines: what the model says, what the preview estimates, and what is worth knowing. */
export interface StepLines {
  /** The sentence of `core` for the step, as in `look` (in German the same, said in German). */
  sentence: string;
  facts: string[];
  estimates: string[];
  notices: string[];
}

const KIN_WORDS: Readonly<Record<MemberKin["how"], string>> = localTable(() => ({
  overrides: m("overrides"),
  implements: m("implements"),
  overriddenBy: m("overriddenBy"),
  implementedBy: m("implementedBy"),
}));

/**
 * What the model says about the member of a step: who calls it, and the same signature along the inheritance.
 * `callers` false leaves out who calls it (a rename says how many places change instead).
 */
function memberFactLines(f: MemberFacts, callers = true): string[] {
  const out: string[] = [];
  if (!f.relationsKnown) out.push(m("callersUnknown"));
  else if (f.callerTotal === 0) out.push(m("noCallers"));
  else if (callers) out.push(m("callers", { members: m("members", { count: f.callerTotal }), types: types(f.callerTypes), places: places(f.callerPlaces), names: names(f.callers.map((c) => memberShort(c.name)), f.callerTotal) }));
  if (f.kinTotal > 0) {
    const byHow = new Map<MemberKin["how"], string[]>();
    for (const k of f.kin) byHow.set(k.how, [...(byHow.get(k.how) ?? []), memberShort(k.name)]);
    // "er überschreibt A und 1 weiteren", "er wird überschrieben in A und 1 weiteren".
    const parts = [...byHow].map(([how, list]) => m("kinPart", { how: KIN_WORDS[how], names: names(list, list.length, how === "overrides" || how === "implements" ? ACC_M : DAT) }));
    out.push(m("kin", { parts: parts.join("; ") }));
  }
  if (f.member.overloads > 0) out.push(m("overloads", { count: f.member.overloads, name: plainLine(f.member.name, 80) }));
  return out;
}

/** "InvoiceService.Issue(Order)" from "Shop.Billing.InvoiceService.Issue(Order)": the type by its simple name. */
export function memberShort(qualified: string): string {
  const path = memberShortOfId(qualified);
  if (path !== null) return plainLine(`${path}${pathMemberRef(qualified)!.params}`, 160);
  const open = qualified.indexOf("(");
  const head = open < 0 ? qualified : qualified.slice(0, open);
  const dot = head.lastIndexOf(".");
  if (dot < 0) return plainLine(qualified, 160);
  return plainLine(`${shortTypeName(head.slice(0, dot))}.${qualified.slice(dot + 1)}`, 160);
}

/** "It already has a keep note." or "A keep note: “…”." */
function noteLine(p: StepPreview & { op: "note" }): string {
  const kind = p.kind === "keep" ? m("noteKeep") : m("noteCaution");
  return p.exists ? m("noteExists", { kind }) : m("noteNew", { kind, text: plainLine(p.text, 200) });
}

/** Facts and estimates of a step on a member, apart. */
function memberStepLines(p: StepPreview, f: MemberFacts): StepLines {
  const facts: string[] = [];
  const estimates: string[] = [];
  switch (p.op) {
    case "remove": {
      facts.push(m("freesIn", { lines: lines(p.freedLines), type: short(f.member.typeName) }));
      facts.push(...memberFactLines(f));
      const chain = p.memberChainTotal ?? 0;
      estimates.push(chain > 0 ? m("privateChain", { count: chain, names: names((p.memberChain ?? []).map((c) => memberShort(c.name)), chain) }) : m("nothingElse"));
      break;
    }
    case "rename":
      facts.push(f.relationsKnown ? m("renameMember", { places: places(p.places), types: types(p.referrerTotal) }) : m("renamePlacesUnknown"));
      facts.push(...memberFactLines(f, false));
      if ((p.memberConflicts?.length ?? 0) > 0) facts.push(m("nameTakenIn", { type: short(f.member.typeName), names: names(p.memberConflicts!.map((c) => plainLine(c, 120))) }));
      if ((p.memberOverloads?.length ?? 0) > 0) facts.push(m("becomesOverload", { names: names(p.memberOverloads!.map((c) => plainLine(c, 120)), p.memberOverloads!.length, DAT) }));
      break;
    case "move": {
      facts.push(m("moveMember", { from: short(f.member.typeName), to: short(p.toTypeName ?? ""), name: plainLine(p.newQualifiedName, 200) }));
      if ((p.leftBehindTotal ?? 0) > 0) facts.push(m("leftBehind", { count: p.leftBehindTotal!, type: short(f.member.typeName), names: names((p.leftBehind ?? []).map((c) => plainLine(c, 120)), p.leftBehindTotal!) }));
      if ((p.memberConflicts?.length ?? 0) > 0) facts.push(m("targetHas", { names: names(p.memberConflicts!.map((c) => plainLine(c, 120)), p.memberConflicts!.length, ACC_M) }));
      facts.push(...memberFactLines(f));
      estimates.push(...moveEstimates(p));
      break;
    }
    case "note":
      facts.push(noteLine(p));
      break;
    case "split":
      estimates.push(m("notEstimated"));
      break;
  }
  return { sentence: stepSentence(p), facts, estimates, notices: noticeTexts(p) };
}

/** What a move changes between districts and projects: an estimate, for a type and for a member alike. */
function moveEstimates(p: StepPreview & { op: "move" }): string[] {
  const estimates: string[] = [];
  const d = p.districts;
  estimates.push(
    d.addedTotal === 0 && d.removedTotal === 0
      ? m("noRelationChange")
      : m("relationChange", { added: m("newRelations", { count: d.addedTotal }), dropped: m("droppedRelations", { count: d.removedTotal }) }),
  );
  if (p.projects.addedTotal > 0) {
    const refs = names(p.newProjectReferences.map((r) => `${plainLine(r.fromLabel, 80)} → ${plainLine(r.toLabel, 80)}`), p.projects.addedTotal, NOM_F);
    estimates.push(m("needs", { references: m("projectReferences", { count: p.projects.addedTotal }), names: refs }));
  }
  if (p.newCycles.length === 0) estimates.push(m("noNewCycles"));
  for (const c of p.newCycles.slice(0, NAMES_MAX)) {
    const members = names(c.members.map((x) => plainLine(x.label, 80)), c.size, NOM_N);
    // A cycle that was there and takes in more is not new; the user should see which it is.
    const key = c.level === "project" ? (c.grown ? "cycleGrowsProjects" : "cycleNewProjects") : c.grown ? "cycleGrowsDistricts" : "cycleNewDistricts";
    estimates.push(m(key, { count: c.size, members }));
  }
  if (p.newCycles.length > NAMES_MAX) estimates.push(m("moreCycles", { count: p.newCycles.length - NAMES_MAX }));
  if (p.againstFlow.length > 0) estimates.push(m("againstLayers", { names: names(p.againstFlow.map((a) => `${plainLine(a.fromLabel, 80)} → ${plainLine(a.toLabel, 80)}`), p.againstFlow.length, NOM_F) }));
  if (p.access.length > 0) estimates.push(m("becomePublic", { count: p.access.length, names: names(p.access.map((a) => (p.member ? memberShort(a.name) : short(a.name)))) }));
  return estimates;
}

/**
 * Facts and estimates of a step, apart. The last step of a preview also carries what all steps together change
 * (`StepPreview.overall`): it follows among the estimates. `steps` are the steps of that preview; without them the
 * step counts as the only one when it is the first.
 */
export function stepLines(p: StepPreview, steps?: readonly StepPreview[]): StepLines {
  const lines = ownStepLines(p);
  if (p.overall) {
    const all = steps ?? (p.step === 0 ? [p] : [p, p]);
    lines.estimates.push(m(all.length > 1 ? "beforeAfterAll" : "beforeAfter"), ...effectSentences(p.overall, all));
  }
  return lines;
}

function ownStepLines(p: StepPreview): StepLines {
  if (p.member) return memberStepLines(p, p.member);
  const facts: string[] = [];
  const estimates: string[] = [];
  switch (p.op) {
    case "remove": {
      const nested = p.removed.length - 1;
      facts.push(nested > 0 ? m("freesNested", { lines: lines(p.freedLines), count: nested }) : m("frees", { lines: lines(p.freedLines) }));
      if (p.filesDeleted.length > 0) facts.push(m("deletesFiles", { count: p.filesDeleted.length, names: names(p.filesDeleted.map((f) => plainLine(f, 160)), p.filesDeleted.length, NOM_F) }));
      if (p.filesChanged.length > 0) facts.push(m("changesFiles", { names: names(p.filesChanged.map((f) => plainLine(f, 160)), p.filesChanged.length, NOM_F) }));
      facts.push(p.referrerTotal > 0 ? m("stillUsed", { types: types(p.referrerTotal), places: places(p.referrerPlaces), names: names(p.referrers.map((r) => short(r.name)), p.referrerTotal) }) : m("noReferrer"));
      estimates.push(p.chainTotal > 0 ? m("typeChain", { count: p.chainTotal, lines: lines(p.chainLines), names: names(p.chain.map((c) => short(c.name)), p.chainTotal) }) : m("nothingElse"));
      break;
    }
    case "rename":
      facts.push(m("renameType", { places: places(p.places), types: types(p.referrerTotal) }));
      for (const r of p.fileRenames.slice(0, NAMES_MAX)) facts.push(m("renameFile", { from: plainLine(r.from, 160), to: plainLine(r.to, 160) }));
      if (p.conflicts.length > 0) facts.push(m("nameTakenNamespace", { names: names(p.conflicts.map((c) => short(c.name))) }));
      if (p.sameNameElsewhere.length > 0) facts.push(m("sameNameElsewhere", { names: names(p.sameNameElsewhere.map((c) => plainLine(c.name, 160))) }));
      break;
    case "move": {
      const project = p.toProject !== p.fromProject ? m("inProject", { project: plainLine(p.toProjectName, 120) }) : "";
      facts.push(m("moveType", { from: nsWords(p.fromNamespace), to: nsWords(p.toNamespace), project, name: plainLine(p.newQualifiedName, 200) }));
      if (p.files.length > 0) facts.push(m("files", { count: p.files.length, names: names(p.files.map((f) => plainLine(f, 160)), p.files.length, NOM_F) }));
      for (const f of p.sharedFiles.slice(0, NAMES_MAX)) facts.push(m("sharedFile", { file: plainLine(f, 160) }));
      if (p.conflicts.length > 0) facts.push(m("nameTakenTarget", { names: names(p.conflicts.map((c) => short(c.name))) }));
      estimates.push(...moveEstimates(p));
      break;
    }
    case "note":
      facts.push(noteLine(p));
      break;
    case "split":
      estimates.push(m("notEstimated"));
      break;
  }
  return { sentence: stepSentence(p), facts, estimates, notices: noticeTexts(p) };
}

/**
 * The notices of a step in the language of the window: German from their keys, else the server's
 * English sentences (an older server, a key not known).
 */
function noticeTexts(p: StepPreview): string[] {
  const keys = locale() === "de" && p.noticeNotes?.length === p.notices.length ? p.noticeNotes : undefined;
  return p.notices.map((n, k) => (keys ? (noticeDe(keys[k]!) ?? plainLine(n, 300)) : plainLine(n, 300)));
}

/**
 * The sentences of an acceptance in the language of the window: German from their keys, sentence by sentence; the
 * server's English where there is no key or the window does not know it.
 */
export function acceptanceTexts(a: NonNullable<ProposalEntry["acceptance"]>): string[] {
  const notes = locale() === "de" && a.notes?.length === a.sentences.length ? a.notes : undefined;
  return a.sentences.map((s, k) => (notes ? sentenceDe(notes[k]!) : null) ?? plainLine(s, 300)).map((s) => plainLine(s, 400));
}

/** The warnings of the check, as the notices; German names the step in front. */
export function warningTexts(p: ProposalEntry): string[] {
  const keys = locale() === "de" && p.warningNotes?.length === p.warnings.length ? p.warningNotes : undefined;
  return p.warnings.map((text, k) => {
    const x = keys?.[k];
    const de = x?.note ? noticeDe(x.note) : null;
    if (de === null) return plainLine(text, 300);
    return x!.step !== undefined && p.steps.length > 1 ? `Schritt ${x!.step + 1}: ${de}` : de;
  });
}

/**
 * Why a draft no longer fits: in German by the code of each problem, with the step and its target (the English sentence
 * of the server names more; it stays for the agent).
 */
export function staleTexts(p: ProposalEntry): string[] {
  const list = p.stale ?? [];
  const keys = locale() === "de" && p.staleProblems?.length === list.length ? p.staleProblems : undefined;
  return list.map((text, k) => {
    const x = keys?.[k];
    const de = x ? STALE_DE[x.code] : undefined;
    if (!de) return plainLine(text, 300);
    const target = x!.step !== undefined ? p.steps[x!.step]?.target : undefined;
    const name = target ? (p.preview.find((s) => s.step === x!.step)?.name ?? target) : undefined;
    return `${x!.step !== undefined ? `Schritt ${x!.step + 1}${name ? ` (${plainLine(name, 120)})` : ""}: ` : ""}${de}`;
  });
}

/** Who made it: the user, or the agent that suggested it (its words). */
export function proposalAuthor(p: ProposalEntry, agent: string | null): string {
  if (p.origin === "user") return m("yours");
  const who = p.agent ?? agent;
  return who ? m("suggestedBy", { agent: who }) : m("suggestedByYourAgent");
}


/** What a row of the list offers. */
export type ProposalAction = "order" | "again" | "withdraw" | "refresh" | "remove";

export interface ProposalRow {
  entry: ProposalEntry;
  title: string;
  /** "draft, not ordered · suggested by Claude". */
  state: string;
  /** The summary line. */
  summary: string;
  /** One sentence per step. */
  steps: string[];
  /**
   * What all steps together change, one sentence each; empty without a comparison. The panel draws it under
   * `overallLabel` as a list with one item per sentence, as it draws the acceptance.
   */
  overall: string[];
  /** "Before and after (estimate):", the heading of `overall`; empty without a comparison. */
  overallLabel: string;
  /** The last acceptance, the verdict first, one sentence each; empty before one. */
  acceptance: string[];
  /** Problems on the model now shown (a target is gone). */
  stale: string[];
  /** Warnings of the check. */
  warnings: string[];
  actions: ProposalAction[];
  /** The first target, to go to in the city. */
  target: string;
}

/** The comparison of before and after, one sentence each; empty when the preview has none. */
function overallSentences(p: ProposalEntry): string[] {
  const overall = p.preview[p.preview.length - 1]?.overall;
  return overall ? effectSentences(overall, p.preview) : [];
}

const OPEN: ReadonlySet<ProposalState> = new Set(["draft", "ordered", "deviates"]);

/** The rows of the list: open ones first (drafts, orders, deviations), then the final ones; newest first within. */
export function proposalRows(list: readonly ProposalEntry[], agent: string | null): ProposalRow[] {
  const rank = (p: ProposalEntry) => (p.state === "draft" ? 0 : p.state === "ordered" || p.state === "deviates" ? 1 : 2);
  return [...list]
    .sort((a, b) => rank(a) - rank(b) || b.id - a.id)
    .map((p) => {
      const actions: ProposalAction[] = [];
      if (p.state === "draft") {
        if (!p.stale) actions.push("order");
        if (!p.current) actions.push("refresh");
        actions.push("withdraw");
      } else if (p.state === "ordered" || p.state === "deviates") {
        actions.push("again", "withdraw");
      } else actions.push("remove");
      const overall = overallSentences(p);
      let state = PROPOSAL_STATE_WORDS[p.state];
      if (p.state === "ordered") state += p.order?.read ? (agent ? m("readBy", { agent }) : m("readByYourAgent")) : m("notRead");
      return {
        entry: p,
        title: plainLine(p.title, 120),
        state: `${state} · ${proposalAuthor(p, agent)}`,
        summary: plainLine(p.summary, 300),
        steps: p.preview.map((s) => stepSentence(s)),
        overall,
        overallLabel: overall.length > 0 ? m("beforeAfterLine") : "",
        acceptance: p.acceptance ? acceptanceTexts(p.acceptance) : [],
        stale: staleTexts(p),
        warnings: warningTexts(p),
        actions,
        target: p.steps[0]?.target ?? "",
      };
    });
}

/** Open proposals with a step on this type, newest first: the card shows them. */
export function proposalsOn(list: readonly ProposalEntry[], target: string): ProposalEntry[] {
  return list.filter((p) => OPEN.has(p.state) && p.preview.some((s) => s.target === target)).sort((a, b) => b.id - a.id);
}

/** Drafts the agent suggested that the user has not taken up: the bar counts them for the panel Agent. */
export function suggestedDrafts(list: readonly ProposalEntry[]): number {
  return list.filter((p) => p.state === "draft" && p.origin === "agent").length;
}

// ---------------------------------------------------------------------------------------------
// Drafts from the card

/** What the card can propose for a building. */
export type CardOp = "remove" | "rename" | "move";

/**
 * The proposal a button of the card makes. `name` is the simple name of the type as the card shows it; `value` the new
 * name (rename) or the target namespace (move, "" for the global one); `project` the target project for a move into
 * another project. Null when the input cannot be a proposal (no name given).
 */
export function cardProposal(op: CardOp, target: string, name: string, value = "", project?: string): ProposalInput | null {
  const shown = short(name);
  switch (op) {
    case "remove":
      return { title: m("removeTitle", { name: shown }), steps: [{ op: "remove", target }] };
    case "rename": {
      const to = value.trim();
      if (to === "") return null;
      return { title: m("renameTitle", { name: shown, to: plainLine(to, 120) }), steps: [{ op: "rename", target, name: to }] };
    }
    case "move": {
      const ns = value.trim();
      const step: ProposalInput["steps"][number] = project ? { op: "move", target, to: ns, project } : { op: "move", target, to: ns };
      return { title: ns === "" ? m("moveGlobalTitle", { name: shown }) : m("moveTitle", { name: shown, to: plainLine(ns, 120) }), steps: [step] };
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Drafts for a floor (a member of the opened building)

/** A floor as the card names it: the member's ID, its name and kind, and the simple name of its type. */
export interface FloorTarget {
  id: string;
  name: string;
  kind: MemberKind;
  /** The language's own word for the member where the provider wrote one ("function"). */
  nativeKind?: string;
  /** Simple name of the type, e.g. "InvoiceService". */
  typeName: string;
}

/** Constructors, destructors, operators and indexers can be removed, not renamed or moved on their own (core). */
const FIXED_NAME: ReadonlySet<MemberKind> = new Set<MemberKind>(["constructor", "destructor", "operator", "indexer"]);

/** What the card offers for a floor: remove always; rename and move for members with a name of their own. */
export function floorOps(floor: FloorTarget): CardOp[] {
  return FIXED_NAME.has(floor.kind) || floor.name === ".ctor" || floor.name === ".cctor" ? ["remove"] : ["remove", "rename", "move"];
}

/** "InvoiceService.Issue" for the title of a draft and the head of the form. */
export function floorLabel(floor: FloorTarget, shown: string): string {
  return plainLine(`${floor.typeName.replace(/<.*$/, "")}.${shown}`, 160);
}

/**
 * The proposal a floor makes: the member by its ID (overloads have one each, so the order names exactly this one).
 * `shown` is how the card names the member; `value` the new name (rename) or the target type (move, an ID or a name).
 * Null when the input cannot be a proposal (nothing given).
 */
export function floorProposal(op: CardOp, floor: FloorTarget, shown: string, value = ""): ProposalInput | null {
  const label = floorLabel(floor, shown);
  switch (op) {
    case "remove":
      return { title: m("removeTitle", { name: label }), steps: [{ op: "remove", target: floor.id }] };
    case "rename": {
      const to = value.trim();
      if (to === "") return null;
      return { title: m("renameTitle", { name: label, to: plainLine(to, 120) }), steps: [{ op: "rename", target: floor.id, name: to }] };
    }
    case "move": {
      const to = value.trim();
      if (to === "") return null;
      return { title: m("moveIntoTitle", { name: label, to: short(to) }), steps: [{ op: "move", target: floor.id, to }] };
    }
  }
}

/**
 * Types a member could move into, from what the model says about it: the types it calls or uses and the types that
 * call or use it, most places first, its own type left out. `known` false: the model has no member relations.
 */
export function floorMoveChoices(relations: MemberRelations | null, ownType: string, max = 12): { type: string; label: string; places: number }[] {
  if (!relations || !relations.known) return [];
  const per = new Map<string, { type: string; label: string; places: number }>();
  for (const r of [...relations.callees, ...relations.callers]) {
    if (r.type === ownType) continue;
    const had = per.get(r.type);
    if (had) had.places += r.count;
    else per.set(r.type, { type: r.type, label: plainLine(r.owner, 120), places: r.count });
  }
  return [...per.values()].sort((a, b) => b.places - a.places || a.label.localeCompare(b.label)).slice(0, max);
}

/** Open proposals with a step on this member, newest first: the floor shows them. */
export function proposalsOnMember(list: readonly ProposalEntry[], member: string): ProposalEntry[] {
  return list.filter((p) => OPEN.has(p.state) && p.preview.some((s) => s.member?.member.id === member)).sort((a, b) => b.id - a.id);
}

/** A district of the city: its node, namespace and project, read from its ID (`~n:<projectId>|<namespace>`). */
export interface DistrictPlace {
  node: number;
  id: string;
  namespace: string;
  project: string;
}

const idOf = (city: CityPackage, i: number) => city.strings[city.idRef[i]!]!;

/** Reads a district ID; null for other IDs. */
export function districtPlace(id: string, node = -1): DistrictPlace | null {
  if (!id.startsWith("~n:")) return null;
  const bar = id.lastIndexOf("|");
  if (bar < 3) return null;
  return { node, id, project: id.slice(3, bar), namespace: id.slice(bar + 1) };
}

/** The district a building stands in (for a nested type: the one of its outer type). */
export function districtOf(city: CityPackage, building: number): DistrictPlace | null {
  for (let i = city.parent[building]!; i >= 0; i = city.parent[i]!) {
    if (city.kind[i] === NodeKind.District) return districtPlace(idOf(city, i), i);
    if (city.kind[i] === NodeKind.City) return null;
  }
  return null;
}

/** The project a building belongs to: the ID of its city. */
export function projectOf(city: CityPackage, building: number): string | null {
  for (let i = city.parent[building]!; i >= 0; i = city.parent[i]!) if (city.kind[i] === NodeKind.City) return idOf(city, i);
  return null;
}

/** Namespaces the card offers for "Move to…": every district, by project, the building's own project first. */
export function moveChoices(city: CityPackage, building: number): { namespace: string; project: string; label: string; own: boolean }[] {
  const own = projectOf(city, building);
  const here = districtOf(city, building)?.namespace;
  const out: { namespace: string; project: string; label: string; own: boolean }[] = [];
  for (let i = 0; i < city.nodeCount; i++) {
    if (city.kind[i] !== NodeKind.District) continue;
    const d = districtPlace(idOf(city, i), i);
    if (!d || (d.project === own && d.namespace === here)) continue;
    const city_ = projectNameOf(city, i);
    out.push({ namespace: d.namespace, project: d.project, label: d.project === own ? nsWords(d.namespace) : `${nsWords(d.namespace)} (${city_})`, own: d.project === own });
  }
  return out.sort((a, b) => Number(b.own) - Number(a.own) || a.label.localeCompare(b.label));
}

function projectNameOf(city: CityPackage, district: number): string {
  for (let i = city.parent[district]!; i >= 0; i = city.parent[i]!) if (city.kind[i] === NodeKind.City) return city.strings[city.labelRef[i]!]!;
  return "";
}

/** What the build mode offers when a swap across a district border is refused: a move of `a` to where `b` is. */
export interface CrossingOffer {
  /** "Move InvoiceService to Shop.Tax? (a proposal for the agent)". */
  question: string;
  proposal: ProposalInput;
}

/**
 * The offer for a refused swap of `a` with `b` across a district border: move `a` into the district of `b`, and into
 * its project when that is another one. Null when either is not a building of a district, or they share one.
 */
export function crossingOffer(city: CityPackage, a: number, b: number, nameOfA: string): CrossingOffer | null {
  if (city.kind[b] !== NodeKind.Building) return null;
  return crossingOfferTo(city, a, districtOf(city, b)?.node ?? -1, nameOfA);
}

/**
 * The same offer for a building dragged onto the ground of another district: move `a` into `district` (a
 * node index). Null when `a` is no building of a district, `district` is none, or `a` stands in it already.
 */
export function crossingOfferTo(city: CityPackage, a: number, district: number, nameOfA: string): CrossingOffer | null {
  if (city.kind[a] !== NodeKind.Building || district < 0 || district >= city.nodeCount || city.kind[district] !== NodeKind.District) return null;
  const from = districtOf(city, a);
  const to = districtPlace(idOf(city, district), district);
  if (!from || !to || (from.project === to.project && from.namespace === to.namespace)) return null;
  const project = to.project !== from.project ? to.project : undefined;
  const proposal = cardProposal("move", idOf(city, a), nameOfA, to.namespace, project)!;
  const inProject = project ? m("inProject", { project: projectNameOf(city, to.node) }) : "";
  const name = short(nameOfA);
  const question = to.namespace === "" ? m("offerGlobal", { name, project: inProject }) : m("offer", { name, to: plainLine(to.namespace, 120), project: inProject });
  return { question, proposal };
}

// ---------------------------------------------------------------------------------------------
// Requests and answers

/** What the window tells the user after an answer of the server. */
export interface ProposalNote {
  kind: "created" | "ordered" | "withdrawn" | "removed" | "refreshed" | "suggested" | "accepted" | "error";
  text: string;
  /** The proposal the note is about. */
  id?: number;
}

type Purpose = "create" | "order" | "withdraw" | "remove" | "refresh";

/** The proposals of one view: the list the server sent, requests on their way, and what to tell the user. */
export class Proposals {
  private entries: ProposalEntry[] = [];
  private readonly pending = new Map<string, Purpose>();
  /** Proposals this view knows, so a new suggestion of the agent and a fresh acceptance are told once. */
  private known: Map<number, { state: ProposalState; acceptance?: string }> | null = null;

  constructor(
    private readonly send: (m: ViewMessage) => void,
    private readonly nextId: () => string,
    /** Something changed for the window to draw; with a note the window also says it. */
    private readonly changed: (note?: ProposalNote) => void,
  ) {}

  get list(): readonly ProposalEntry[] {
    return this.entries;
  }

  get(id: number): ProposalEntry | undefined {
    return this.entries.find((p) => p.id === id);
  }

  /** A draft of the user (the server sets the origin). */
  create(proposal: ProposalInput): void {
    this.ask({ type: "proposal.create", requestId: "", proposal }, "create");
  }
  /** The user's click: the draft becomes an order for the agent; an open order is sent again. */
  order(id: number): void {
    this.ask({ type: "proposal.order", requestId: "", id }, "order");
  }
  withdraw(id: number): void {
    this.ask({ type: "proposal.withdraw", requestId: "", id }, "withdraw");
  }
  remove(id: number): void {
    this.ask({ type: "proposal.remove", requestId: "", id }, "remove");
  }
  refresh(): void {
    this.ask({ type: "proposal.refresh", requestId: "" }, "refresh");
  }

  private ask(m: ViewMessage & { requestId: string }, purpose: Purpose): void {
    const requestId = this.nextId();
    this.pending.set(requestId, purpose);
    this.send({ ...m, requestId } as ViewMessage);
  }

  /** Takes the list and the answers of the server; true if `m` was about proposals. */
  receive(m: ServerMessage, agent: string | null): boolean {
    if (m.type === "error") {
      const purpose = m.requestId === undefined ? undefined : this.pending.get(m.requestId);
      if (purpose === undefined) return false;
      this.pending.delete(m.requestId!);
      this.changed({ kind: "error", text: m.message });
      return true;
    }
    if (m.type !== "proposals") return false;
    this.entries = m.proposals;
    const purpose = m.requestId === undefined ? undefined : this.pending.get(m.requestId);
    if (purpose !== undefined) this.pending.delete(m.requestId!);
    const before = this.known;
    this.known = new Map(m.proposals.map((p) => [p.id, { state: p.state, ...(p.acceptance ? { acceptance: p.acceptance.at } : {}) }]));
    const entry = m.id === undefined ? undefined : this.get(m.id);
    this.changed(purpose ? answerNote(purpose, entry, agent) : before ? newsSince(before, m.proposals, agent) : undefined);
    return true;
  }
}

/** What is new in a list that answers no request of this view, at most one thing: a suggestion, or an acceptance. */
function newsSince(before: ReadonlyMap<number, { state: ProposalState; acceptance?: string }>, list: readonly ProposalEntry[], agent: string | null): ProposalNote | undefined {
  const fresh = list.find((p) => !before.has(p.id) && p.origin === "agent" && p.state === "draft");
  if (fresh) {
    const who = fresh.agent ?? agent;
    const title = plainLine(fresh.title, 120);
    return { kind: "suggested", id: fresh.id, text: who ? m("suggests", { agent: who, title }) : m("yourAgentSuggests", { title }) };
  }
  const judged = list.find((p) => p.acceptance && before.has(p.id) && before.get(p.id)!.acceptance !== p.acceptance.at);
  if (judged) {
    // The verdict, and what changed outside the order (with the types that changed only in lines, not counted).
    const s = acceptanceTexts(judged.acceptance!);
    const at = judged.acceptance!.sentences.findIndex((x) => x.startsWith("Nothing changed outside") || x.startsWith("Changed outside"));
    const outside = at < 0 ? undefined : s[at];
    const verdict = `${s[0] ?? PROPOSAL_STATE_WORDS[judged.state]}${outside ? ` ${outside}` : ""}`;
    return { kind: "accepted", id: judged.id, text: m("judged", { title: plainLine(judged.title, 80), verdict }) };
  }
  return undefined;
}

function answerNote(purpose: Purpose, entry: ProposalEntry | undefined, agent: string | null): ProposalNote {
  const title = entry ? m("quoted", { title: plainLine(entry.title, 80) }) : m("theProposal");
  const id = entry ? { id: entry.id } : {};
  switch (purpose) {
    case "create":
      return { kind: "created", ...id, text: m("created", { title }) };
    case "order":
      return { kind: "ordered", ...id, text: agent ? m("orderedNote", { title, agent }) : m("orderedNoteYourAgent", { title }) };
    case "withdraw":
      return { kind: "withdrawn", ...id, text: m("withdrawnNote", { title }) };
    case "remove":
      return { kind: "removed", ...id, text: m("removed") };
    case "refresh":
      return { kind: "refreshed", text: m("refreshed") };
  }
}
