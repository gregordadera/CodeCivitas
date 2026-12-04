/**
 * The acceptance of an ordered proposal ("Bauabnahme"): the model after the agent's work against the model
 * the order was made from, step by step, plus what changed outside the order. Pure logic, plain data out.
 *
 * - Every step is judged by the matching of `compareModels` (old type → new type), never by names alone: a type of
 *   the planned name that appears beside the old one is a copy, not a rename. The comparison runs without hints
 *   first. Only where an old type has no match at all (removed or ambiguous) and exactly one new type carries the
 *   name and place the proposal planned for it, that pair is taken as planned and the comparison runs once more with
 *   it as a hint, so relations and the layout follow it.
 * - A step is `asPlanned`, `deviates` (with a reason) or `notChecked` (split; a note when the analysis reports no
 *   notes). The verdict: `asPlanned` when every checked step is; `notStarted` when no checked step shows any work;
 *   `notChecked` when nothing could be checked; else `deviates`.
 * - "Outside the order": types that changed although the proposal's scope (`preview.scope`) does not name them, and
 *   files that changed outside the scope (from the caller's file watch, when it has one). It does not tell who made
 *   the change: the user may have edited code by hand meanwhile. It never turns a step into a deviation.
 * - New and grown cycles and new dependencies against the layering come from the comparison as they are.
 * - Every sentence is English and also a key with its values (`SentenceNote`), made at the same
 *   place, so a window in another language says the same.
 */

import {
  comparisonIndex,
  compareModels,
  memberShortName,
  memberSignature,
  NOTE_KINDS,
  orderConfirmed,
  plainLine,
  shortTypeName,
  signatureRest,
  simpleTypeName,
  typeChangesText,
  type CodeOrder,
  type TypeChanges,
  type Member,
  type MemberFacts,
  type ModelComparison,
  type Model,
  type Note,
  type ProposalPreview,
  type SentenceNote,
  type TypeHint,
  type TypeNode,
} from "@codecivitas/core";

/** Entries per list of an acceptance; totals count all. */
export const ACCEPTANCE_LIST_MAX = 50;
/** Names given in a sentence before "and n more". */
const NAMES_MAX = 3;

export type StepOutcome = "asPlanned" | "deviates" | "notChecked";

export type DeviationReason =
  /** The type is still as it was: the step was not carried out. */
  | "notDone"
  /** The old type is still there, and a new one with the planned name or place was added beside it. */
  | "copied"
  /** No type of the new model matches the old one (for a rename, move or note). */
  | "removed"
  /** Two or more new types match about equally well. */
  | "ambiguous"
  /** Renamed, but to another name; or the name changed where only a move was planned. */
  | "otherName"
  /** In another namespace or project than planned. */
  | "otherPlace"
  /** A removal: the type is still there (perhaps renamed or moved). */
  | "stillThere"
  /** A removal: the type is gone, a nested type of it is not. */
  | "nestedStillThere"
  /** A note: the new analysis has no such note on the type. */
  | "noteMissing";

/** `noMembers`: a step on a member, and one of the two analyses carries no members. */
export type NotCheckedReason = "split" | "noNotes" | "noMembers";

export interface StepCheck {
  /** Index of the step, 0-based. */
  step: number;
  op: "note" | "remove" | "rename" | "move" | "split";
  /** Type ID and qualified name in the model the order was made from. */
  target: string;
  name: string;
  outcome: StepOutcome;
  reason?: DeviationReason | NotCheckedReason;
  /** The type it is in the new model, when there is one. */
  now?: { id: string; qualifiedName: string };
  /** How the old type was found: by the comparison (`id`, `evidence`, `hint`) or by the plan (`plan`). */
  by?: "id" | "evidence" | "hint" | "plan";
  /** `low` when the comparison was not sure. */
  confidence?: "certain" | "high" | "low";
  /** Nothing of this step shows in the new model: the target is unchanged. */
  untouched: boolean;
  /**
   * For a step on a member: its ID in the old model, and in the new one when it is there (in its type, or for a move
   * in the target type). Members are paired by their signature inside the matched type, as the comparison does.
   */
  member?: string;
  memberNow?: string;
  /** One English sentence, "Step 2: …". */
  sentence: string;
  /** The sentence without "Step 2: " as key and values. Absent in acceptances made before. */
  note?: SentenceNote;
}

export interface OutsideType {
  /** ID in the new model; for a removed type the old ID. */
  id: string;
  name: string;
  change: "changed" | "added" | "removed";
  /** What changed: fields of the comparison (`loc`, `members`, `name`, …) and `relations`. */
  what: string[];
  /**
   * The same in words for a changed type (`typeChangesText`, plus "relations"): "2 members added, 1 removed; lines
   * 40 → 52; relations". Absent for new and removed types, and in acceptances made before.
   */
  text?: string;
  files: string[];
}

export interface CycleFound {
  level: "project" | "district";
  state: "new" | "changed";
  /** Labels: project names, or namespaces (with the project for the global one). */
  members: string[];
}

export interface Acceptance {
  verdict: "asPlanned" | "deviates" | "notStarted" | "notChecked";
  steps: StepCheck[];
  counts: { steps: number; asPlanned: number; deviates: number; notChecked: number };
  /**
   * `linesOnly`: types outside the scope that changed only in their lines or files (no signature, member or relation
   * changed): harmless, counted, not listed as outside (decision of 2026-11-26). Absent in acceptances made before.
   */
  outside: { types: OutsideType[]; typeTotal: number; files: string[]; fileTotal: number; linesOnly?: number };
  cycles: CycleFound[];
  layering: { from: string; to: string; edges: number }[];
  /** What the preview expected: new cycles and dependencies against the layering of its moves. */
  expected: { newCycles: number; againstFlow: number };
  /** Pairs taken from the plan and given to the comparison as hints (old ID → new ID). */
  hints: TypeHint[];
  /** Short English sentences for `look` and the card, the verdict first. */
  sentences: string[];
  /** The same as keys and values, in the same order. Absent in acceptances made before. */
  sentenceNotes?: SentenceNote[];
}

export interface AcceptOptions {
  /** A comparison of the same two models made before (shared by orders made from the same model). */
  comparison?: ModelComparison;
  /** Files that changed since the order, relative to the solution, when the caller watches files. */
  changedFiles?: readonly string[];
  /** Run the comparison again with pairs found by the plan. Default true. */
  rematch?: boolean;
}

export interface AcceptResult {
  acceptance: Acceptance;
  /** The comparison the acceptance rests on: for the layout and the stores that follow renamed types. */
  comparison: ModelComparison;
}

/** A name as the sentences give it, without the quotes. */
const n = (qualified: string) => plainLine(shortTypeName(qualified), 120);
const q = (qualified: string) => `"${n(qualified)}"`;
/** The target of a step: a type by its simple name, a member as "Type.Member(…)". */
const nm = (s: { name: string; member?: MemberFacts }) => (s.member ? plainLine(memberShortName(s.member.member), 160) : n(s.name));
const qm = (s: { name: string; member?: MemberFacts }) => `"${nm(s)}"`;
/** One sentence in English and as key and values. */
interface Said {
  en: string;
  note: SentenceNote;
}
const say = (key: string, values: NonNullable<SentenceNote["values"]>, en: string): Said => ({ en, note: { key, values } });
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function list(items: readonly string[], total = items.length): string {
  const shown = items.slice(0, NAMES_MAX);
  const rest = total - shown.length;
  if (rest > 0) return `${shown.join(", ")} and ${rest} more`;
  if (shown.length <= 1) return shown.join("");
  return `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
}

/** What changed in a type, in words, without the fields an acceptance does not judge (state of use, role). */
function changeWords(changes: TypeChanges): string {
  const judged: TypeChanges = { ...changes };
  delete judged.usage;
  delete judged.role;
  return typeChangesText(judged);
}

/** What changed in a type as values, matching `typeChangesText` (and "relations", which the caller adds to `what`). */
function changeValues(changes: TypeChanges | undefined, what: readonly string[]): NonNullable<SentenceNote["values"]> {
  const out: Record<string, number | string[]> = {};
  const added = changes?.membersAdded?.length ?? 0;
  const removed = changes?.membersRemoved?.length ?? 0;
  if (added > 0) out.added = added;
  if (removed > 0) out.removed = removed;
  if (added === 0 && removed === 0 && changes?.members) out.members = [String(changes.members.before), String(changes.members.after)];
  if (changes?.loc) out.lines = [String(changes.loc.before), String(changes.loc.after)];
  const counted = new Set(["membersAdded", "membersRemoved", "members", "loc", "usage", "role", "relations"]);
  const fields = what.filter((f) => !counted.has(f));
  if (fields.length > 0) out.fields = fields;
  if (what.includes("relations")) out.relations = 1;
  return out;
}

/** A qualified name without type parameters and arity: "Shop.Store<T>" → "Shop.Store". */
function plainQualified(name: string): string {
  let depth = 0;
  let out = "";
  for (const c of name) {
    if (c === "<") depth++;
    else if (c === ">") depth = Math.max(0, depth - 1);
    else if (depth === 0) out += c;
  }
  return out.replace(/`\d+/g, "");
}

const KIND_GROUP: Readonly<Record<string, string>> = { record: "class", recordStruct: "struct" };
const sameKind = (a: string, b: string) => (KIND_GROUP[a] ?? a) === (KIND_GROUP[b] ?? b);
const nsWords = (ns: string) => (ns === "" ? "the global namespace" : ns);

/** Where a planned target should end up, from all steps on it. */
interface Expected {
  name?: string;
  ns?: string;
  /** Project ID in the old model. */
  project?: string;
  /** Qualified name after the last rename or move on it, from the preview. */
  qualifiedName?: string;
}

type Located =
  | { state: "found"; type: TypeNode; by: "id" | "evidence" | "hint" | "plan"; confidence: "certain" | "high" | "low" }
  | { state: "removed" }
  | { state: "ambiguous"; candidates: string[] };

/**
 * Accepts an ordered proposal: `preview` as stored with the order, `before` the model it was made from (or its
 * snapshot), `after` the new analysis.
 */
export function acceptProposal(preview: ProposalPreview, before: Model, after: Model, options: AcceptOptions = {}): AcceptResult {
  const comparison = options.comparison ?? compareModels(before, after);
  const first = evaluate(preview, before, after, comparison, options.changedFiles ?? [], new Set());
  if (first.hints.length === 0 || options.rematch === false) return { acceptance: first, comparison };
  const again = compareModels(before, after, { hints: first.hints });
  const second = evaluate(preview, before, after, again, options.changedFiles ?? [], new Set(first.hints.map((h) => h.before)));
  second.hints = first.hints;
  return { acceptance: second, comparison: again };
}

/** `byPlan`: old IDs whose pair was taken from the plan in an earlier round and is a hint of `c` now. */
function evaluate(preview: ProposalPreview, before: Model, after: Model, c: ModelComparison, changedFiles: readonly string[], byPlan: ReadonlySet<string>): Acceptance {
  const index = comparisonIndex(c);
  const beforeTypes = new Map(before.types.map((t) => [t.id, t]));
  const afterTypes = new Map(after.types.map((t) => [t.id, t]));
  const pairOf = new Map(c.types.matched.map((p) => [p.before, p]));
  const removed = new Set(c.types.removed.map((t) => t.id));
  const ambiguous = new Map(c.types.ambiguous.map((a) => [a.before.id, a.candidates.map((x) => x.id)]));
  const projectAfter = new Map(c.projects.matched.map((p) => [p.before, p.after]));
  const afterProjects = new Set(after.projects.map((p) => p.id));
  const newProject = (oldId: string) => projectAfter.get(oldId) ?? (afterProjects.has(oldId) ? oldId : undefined);
  const projectName = (newId: string | undefined) => (newId && c.projectNames[newId]) ?? after.projects.find((p) => p.id === newId)?.name ?? newId ?? "?";

  // --- what the steps expect ---
  const expected = new Map<string, Expected>();
  const expect = (id: string) => {
    let e = expected.get(id);
    if (!e) expected.set(id, (e = {}));
    return e;
  };
  // A move takes the nested types along: they get the place of their outer type.
  const nestedIn = new Map<string, string[]>();
  for (const t of before.types) {
    if (!t.outer) continue;
    const list = nestedIn.get(t.outer);
    if (list) list.push(t.id);
    else nestedIn.set(t.outer, [t.id]);
  }
  const ownMove = new Set<string>();
  const ownRename = new Set<string>();
  for (const s of preview.steps) {
    // A step on a member changes nothing of its type's name or place.
    if (s.member) continue;
    if (s.op === "rename") {
      ownRename.add(s.target);
      Object.assign(expect(s.target), { name: simpleTypeName(s.newName), qualifiedName: s.newQualifiedName });
    }
    if (s.op === "move") {
      ownMove.add(s.target);
      Object.assign(expect(s.target), { ns: s.toNamespace, project: s.toProject, qualifiedName: s.newQualifiedName });
      const stack = [...(nestedIn.get(s.target) ?? [])];
      for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
        Object.assign(expect(id), { ns: s.toNamespace, project: s.toProject });
        stack.push(...(nestedIn.get(id) ?? []));
      }
    }
  }
  /** New types (added, or among the candidates) that carry the planned name and place of an old type. */
  const plannedOnes = (old: TypeNode, among: readonly string[]): TypeNode[] => {
    const e = expected.get(old.id);
    if (!e?.qualifiedName) return [];
    const want = plainQualified(e.qualifiedName);
    const project = newProject(e.project ?? old.project);
    return among
      .map((id) => afterTypes.get(id))
      .filter((t): t is TypeNode => !!t && plainQualified(t.qualifiedName) === want && t.project === project && sameKind(t.kind, old.kind));
  };
  const addedIds = c.types.added.map((t) => t.id);

  // --- old type → new type ---
  const hints: TypeHint[] = [];
  const located = new Map<string, Located>();
  const locate = (oldId: string): Located => {
    const known = located.get(oldId);
    if (known) return known;
    const old = beforeTypes.get(oldId);
    let result: Located;
    const candidates = ambiguous.get(oldId);
    if (removed.has(oldId) || candidates) {
      // By the plan: exactly one new type with the planned name and place, and none that kept the old name.
      const pool = candidates ?? addedIds;
      const planned = old ? plannedOnes(old, pool) : [];
      const keptName = !!old && !!candidates && candidates.some((id) => afterTypes.get(id)?.qualifiedName === old.qualifiedName);
      if (planned.length === 1 && !keptName) {
        hints.push({ before: oldId, after: planned[0]!.id });
        result = { state: "found", type: planned[0]!, by: "plan", confidence: "low" };
      } else result = candidates ? { state: "ambiguous", candidates } : { state: "removed" };
    } else {
      const id = index.afterOf(oldId);
      const t = id !== undefined ? afterTypes.get(id) : undefined;
      const match = pairOf.get(oldId)?.match;
      if (!t) result = { state: "removed" };
      else if (byPlan.has(oldId)) result = { state: "found", type: t, by: "plan", confidence: "low" };
      else result = { state: "found", type: t, by: match?.by ?? "id", confidence: match?.confidence ?? "certain" };
    }
    located.set(oldId, result);
    return result;
  };

  // --- members: paired by signature inside the matched type, as the comparison pairs them ---
  const sigsOf = (model: Model) => {
    let built: Map<string, Map<string, Member>> | null = null;
    return (typeId: string): Map<string, Member> => {
      if (!built) {
        built = new Map();
        for (const m of model.members ?? []) {
          let byType = built.get(m.type);
          if (!byType) built.set(m.type, (byType = new Map()));
          const sig = memberSignature(m.id, m.type, m.name);
          if (!byType.has(sig)) byType.set(sig, m);
        }
      }
      return built.get(typeId) ?? new Map();
    };
  };
  const oldSigs = sigsOf(before);
  const newSigs = sigsOf(after);
  type Done = (outcome: StepOutcome, sentence: Said, extra?: Partial<StepCheck>) => StepCheck;
  const memberCheck = (s: ProposalPreview["steps"][number], f: MemberFacts, done: Done): StepCheck => {
    const m = f.member;
    const name = qm(s);
    const bare = nm(s);
    const base: Partial<StepCheck> = { member: m.id };
    if (!before.members || !after.members) return done("notChecked", say("memberNoMembers", { name: bare, side: !after.members ? "new" : "order" }, `${name} is not checked: ${!after.members ? "the new analysis" : "the analysis of the order"} carries no members.`), { reason: "noMembers", ...base });
    const at = locate(s.target);
    const typeName = q(m.typeName);
    if (at.state === "ambiguous") return done("deviates", say("memberAmbiguous", { name: bare, count: at.candidates.length, type: n(m.typeName) }, `${name} cannot be told apart: ${plural(at.candidates.length, "type matches", "types match")} ${typeName} about equally well.`), { reason: "ambiguous", ...base });
    if (at.state === "removed") return done("deviates", say("memberTypeGone", { name: bare, type: n(m.typeName) }, `${typeName} is gone: no type of the new analysis matches it, and ${name} with it.`), { reason: "removed", ...base });
    const t = at.type;
    const found = { now: { id: t.id, qualifiedName: t.qualifiedName }, by: at.by, confidence: at.confidence, ...base };
    const now = newSigs(t.id);
    const was = oldSigs(s.target);
    const still = now.get(m.signature);
    /** New members of the matched type (signatures the old type did not have). */
    const added = () => [...now.entries()].filter(([sig]) => !was.has(sig));
    switch (s.op) {
      case "remove":
        if (still) return done("deviates", say("stillThere", { name: bare }, `${name} is still there.`), { reason: "stillThere", untouched: true, ...found, memberNow: still.id });
        return done("asPlanned", say("removed", { name: bare }, `${name} removed as planned.`), found);
      case "rename": {
        const want = s.newSignature ?? m.signature;
        // Only a signature the type did not have before is the result (the preview warns when the name was taken).
        const renamed = was.has(want) ? undefined : now.get(want);
        if (!still && renamed) return done("asPlanned", say("memberRenamed", { name: bare, to: n(s.newName) }, `${name} renamed to ${q(s.newName)} as planned.`), { ...found, memberNow: renamed.id });
        if (still && renamed) return done("deviates", say("memberCopied", { name: bare, added: n(want) }, `${name} is still there; a new member ${q(want)} was added beside it.`), { reason: "copied", ...found, memberNow: still.id });
        // Another overload, or another name with the same parameters.
        const rest = signatureRest(m.signature, m.name);
        const same = added().filter(([sig, x]) => signatureRest(sig, x.name) === rest && x.name !== m.name);
        if (still) {
          const other = added().find(([, x]) => x.name === s.newName);
          return done("deviates", other ? say("memberOtherOverload", { name: bare, appeared: n(other[0]) }, `${name} was not renamed; ${q(other[0])} appeared instead (another overload?).`) : say("notRenamed", { name: bare }, `${name} was not renamed.`), { reason: "notDone", untouched: !other, ...found, memberNow: still.id });
        }
        if (same.length === 1) return done("deviates", say("memberOtherName", { name: bare, got: n(same[0]![1].name), wanted: n(s.newName) }, `${name} was renamed to ${q(same[0]![1].name)}, not ${q(s.newName)}.`), { reason: "otherName", ...found, memberNow: same[0]![1].id });
        return done("deviates", say("memberGone", { name: bare, type: n(t.qualifiedName), wanted: n(want) }, `${name} is gone from ${q(t.qualifiedName)}; no member ${q(want)} is there.`), { reason: "removed", ...found });
      }
      case "move": {
        const toOld = s.toType ?? "";
        const into = locate(toOld);
        const intoName = q(s.toTypeName ?? toOld);
        if (into.state !== "found") return done("deviates", say("targetUnclear", { name: bare, into: n(s.toTypeName ?? toOld), ambiguous: into.state === "ambiguous" ? 1 : 0 }, `${intoName}, where ${name} should go, ${into.state === "ambiguous" ? "cannot be told apart in the new analysis" : "is gone"}.`), { reason: into.state === "ambiguous" ? "ambiguous" : "removed", ...found });
        const target = newSigs(into.type.id);
        const targetWas = oldSigs(toOld);
        // The parameters may change on the way (an instance method takes what it used of its old type): the name counts.
        const arrived = (targetWas.has(m.signature) ? undefined : target.get(m.signature)) ?? [...target.entries()].find(([sig, x]) => !targetWas.has(sig) && x.name === m.name)?.[1];
        const foundThere = { ...found, now: { id: into.type.id, qualifiedName: into.type.qualifiedName } };
        if (!still && arrived) return done("asPlanned", say("memberMoved", { name: bare, into: n(into.type.qualifiedName) }, `${name} moved into ${q(into.type.qualifiedName)} as planned.`), { ...foundThere, memberNow: arrived.id });
        if (still && arrived) return done("deviates", say("memberMovedCopied", { name: bare, added: n(arrived.name), into: n(into.type.qualifiedName) }, `${name} is still there; a member ${q(arrived.name)} was added to ${q(into.type.qualifiedName)} as well.`), { reason: "copied", ...found, memberNow: still.id });
        if (still) return done("deviates", say("notMoved", { name: bare }, `${name} was not moved.`), { reason: "notDone", untouched: true, ...found, memberNow: still.id });
        return done("deviates", say("memberGoneElsewhere", { name: bare, from: n(t.qualifiedName), into: n(into.type.qualifiedName) }, `${name} is gone from ${q(t.qualifiedName)}, but not in ${q(into.type.qualifiedName)}.`), { reason: "otherPlace", ...found });
      }
      case "note": {
        if (!still) return done("deviates", say("memberSignatureGone", { name: bare, type: n(t.qualifiedName) }, `${name} is gone: no member of ${q(t.qualifiedName)} has its signature.`), { reason: "removed", ...found });
        const notes = (still.notes ?? []).filter((n) => (NOTE_KINDS as readonly string[]).includes(n.kind)) as Note[];
        const order: CodeOrder = { id: 0, action: "add", kind: s.kind, target: still.id, name: m.qualifiedName, file: "", line: 0, reason: s.text, comment: "", state: "waiting", createdAt: "", changedAt: "" };
        return orderConfirmed(order, notes, true)
          ? done("asPlanned", say("noteFound", { kind: s.kind, name: bare }, `${s.kind} note on ${name} found as planned.`), { ...found, memberNow: still.id })
          : done("deviates", say("noteMissing", { kind: s.kind, name: bare }, `no ${s.kind} note on ${name} with this reason in the new analysis.`), { reason: "noteMissing", untouched: true, ...found, memberNow: still.id });
      }
      case "split":
        return done("notChecked", say("splitNotChecked", { name: bare }, `splitting ${name} is not checked yet.`), { reason: "split", ...base });
    }
  };

  // --- steps ---
  const notesAnalysed = after.analyses?.notes !== undefined;
  const steps: StepCheck[] = preview.steps.map((s) => {
    const base = { step: s.step, op: s.op, target: s.target, name: s.name };
    const head = `Step ${s.step + 1}: `;
    const done = (outcome: StepOutcome, said: Said, extra: Partial<StepCheck> = {}): StepCheck => ({ ...base, outcome, untouched: false, ...extra, sentence: head + said.en, note: said.note });
    const old = beforeTypes.get(s.target);
    if (s.op === "split") return done("notChecked", say("splitNotChecked", { name: n(s.name) }, `splitting ${q(s.name)} is not checked yet.`), { reason: "split" });
    if (s.op === "note" && !notesAnalysed) return done("notChecked", say("noteNotAnalysed", { kind: s.kind, name: nm(s) }, `the ${s.kind} note on ${qm(s)} is not checked: the new analysis does not report notes.`), { reason: "noNotes" });
    if (s.member) return memberCheck(s, s.member, done);
    const at = locate(s.target);
    const found = at.state === "found" ? { now: { id: at.type.id, qualifiedName: at.type.qualifiedName }, by: at.by, confidence: at.confidence } : {};

    if (s.op === "remove") {
      if (at.state === "ambiguous") return done("deviates", say("maybeThere", { name: n(s.name), count: at.candidates.length }, `${q(s.name)} may still be there: ${plural(at.candidates.length, "type matches", "types match")} it about equally well.`), { reason: "ambiguous" });
      if (at.state === "found") {
        const same = old !== undefined && at.type.qualifiedName === old.qualifiedName;
        return done("deviates", same ? say("stillThere", { name: n(s.name) }, `${q(s.name)} is still there.`) : say("notRemoved", { name: n(s.name), now: n(at.type.qualifiedName) }, `${q(s.name)} was not removed; it is now ${q(at.type.qualifiedName)}.`), { reason: "stillThere", untouched: same, ...found });
      }
      const left = s.removed.slice(1).filter((n) => locate(n.id).state === "found");
      if (left.length > 0) return done("deviates", say("nestedStillThere", { name: n(s.name), list: left.slice(0, NAMES_MAX).map((x) => n(x.name)), total: left.length }, `${q(s.name)} is gone, but ${left.length === 1 ? "its nested type" : "its nested types"} ${list(left.map((n) => q(n.name)))} ${left.length === 1 ? "is" : "are"} still there.`), { reason: "nestedStillThere" });
      return done("asPlanned", say("removed", { name: n(s.name) }, `${q(s.name)} removed as planned.`));
    }

    if (at.state === "ambiguous") return done("deviates", say("cannotTell", { name: n(s.name), count: at.candidates.length }, `${q(s.name)} cannot be told apart in the new analysis: ${plural(at.candidates.length, "type matches", "types match")} it about equally well.`), { reason: "ambiguous" });
    if (at.state === "removed") return done("deviates", say("gone", { name: n(s.name) }, `${q(s.name)} is gone: no type of the new analysis matches it.`), { reason: "removed" });
    const t = at.type;
    const plan = at.by === "plan" ? " (found by its planned name: the analysis could not match it by itself)" : "";

    if (s.op === "note") {
      const notes = (t.notes ?? []).filter((n) => (NOTE_KINDS as readonly string[]).includes(n.kind)) as Note[];
      const order: CodeOrder = { id: 0, action: "add", kind: s.kind, target: t.id, name: t.qualifiedName, file: "", line: 0, reason: s.text, comment: "", state: "waiting", createdAt: "", changedAt: "" };
      return orderConfirmed(order, notes, true)
        ? done("asPlanned", say("noteFound", { kind: s.kind, name: n(s.name) }, `${s.kind} note on ${q(s.name)} found as planned.`), found)
        : done("deviates", say("noteMissing", { kind: s.kind, name: n(s.name) }, `no ${s.kind} note on ${q(s.name)} with this reason in the new analysis.`), { reason: "noteMissing", untouched: true, ...found });
    }

    // rename and move: each step judges its own part (the name, or the place). Where all steps on this type want it
    // to end up decides what is right; the other step's part is left to that step.
    const e = expected.get(s.target) ?? {};
    const oldName = old ? simpleTypeName(old.name) : simpleTypeName(shortTypeName(s.name));
    const wantName = e.name ?? oldName;
    const wantNs = e.ns ?? old?.ns ?? t.ns;
    const wantProject = newProject(e.project ?? old?.project ?? t.project);
    const nameOk = simpleTypeName(t.name) === wantName;
    const placeOk = t.ns === wantNs && t.project === wantProject;
    const copy = () => plannedOnes(old ?? t, addedIds);
    // The project is named when the plan changes it or the type is not where the plan wanted it.
    const showProject = (old !== undefined && newProject(old.project) !== wantProject) || t.project !== wantProject;
    const where = (ns: string, project: string | undefined) => `${nsWords(ns)}${showProject ? ` in project ${projectName(project)}` : ""}`;
    /** The same as values: the namespace ("" is the global one) and the project ("" when not named). */
    const place = (prefix: "" | "want", ns: string, project: string | undefined): Record<string, string> => ({
      [prefix ? "wantNs" : "ns"]: ns,
      [prefix ? "wantProject" : "project"]: showProject ? projectName(project) : "",
    });

    const placeAsBefore = old !== undefined && t.ns === old.ns && t.project === newProject(old.project);
    const nameAsBefore = simpleTypeName(t.name) === oldName;

    if (s.op === "rename") {
      // The place is the move step's part; without one the type stays where it was (or goes with its outer type).
      if (nameOk && (placeOk || ownMove.has(s.target))) return done("asPlanned", say("renamed", { name: n(s.name), to: n(s.newName), byPlan: plan ? 1 : 0 }, `${q(s.name)} renamed to ${q(s.newName)} as planned${plan}.`), found);
      if (nameOk) return done("deviates", say("renamedElsewhere", { name: n(s.name), ...place("", t.ns, t.project), ...place("want", wantNs, wantProject) }, `${q(s.name)} was renamed, but now lies in ${where(t.ns, t.project)}, not ${where(wantNs, wantProject)}.`), { reason: "otherPlace", ...found });
      if (nameAsBefore) {
        const copies = copy();
        if (copies.length > 0) return done("deviates", say("copiedType", { name: n(s.name), added: n(copies[0]!.qualifiedName) }, `${q(s.name)} is still there; a new type ${q(copies[0]!.qualifiedName)} was added beside it.`), { reason: "copied", ...found });
        return done("deviates", say("notRenamed", { name: n(s.name) }, `${q(s.name)} was not renamed.`), { reason: "notDone", untouched: placeAsBefore, ...found });
      }
      return done("deviates", say("memberOtherName", { name: n(s.name), got: n(t.name), wanted: n(s.newName) }, `${q(s.name)} was renamed to ${q(t.name)}, not ${q(s.newName)}.`), { reason: "otherName", ...found });
    }

    // move
    // The name is the rename step's part; without one the type keeps its name.
    if (placeOk && (nameOk || ownRename.has(s.target))) return done("asPlanned", say("moved", { name: n(s.name), ...place("", s.toNamespace, wantProject), byPlan: plan ? 1 : 0 }, `${q(s.name)} moved to ${where(s.toNamespace, wantProject)} as planned${plan}.`), found);
    if (placeOk) return done("deviates", say("movedOtherName", { name: n(s.name), got: n(t.name) }, `${q(s.name)} moved as planned, but is now called ${q(t.name)}.`), { reason: "otherName", ...found });
    if (placeAsBefore) {
      const copies = copy();
      if (copies.length > 0) return done("deviates", say("copiedAtTarget", { name: n(s.name), added: n(copies[0]!.qualifiedName) }, `${q(s.name)} is still there; a new type ${q(copies[0]!.qualifiedName)} was added at the target.`), { reason: "copied", ...found });
      return done("deviates", say("notMoved", { name: n(s.name) }, `${q(s.name)} was not moved.`), { reason: "notDone", untouched: nameAsBefore, ...found });
    }
    return done("deviates", say("wentElsewhere", { name: n(s.name), ...place("", t.ns, t.project), ...place("want", wantNs, wantProject) }, `${q(s.name)} went to ${where(t.ns, t.project)}, not ${where(wantNs, wantProject)}.`), { reason: "otherPlace", ...found });
  });

  // --- outside the order ---
  const scope = preview.scope;
  const inScopeType = new Set([...scope.types, ...scope.referrers]);
  const scopeFiles = new Set([...scope.files.map((f) => f.path), ...scope.newFiles]);
  // Where the types of the scope went: a moved file lies in a folder the preview does not predict.
  for (const p of c.types.matched) {
    if (!inScopeType.has(p.before)) continue;
    for (const f of afterTypes.get(p.after)?.files ?? []) scopeFiles.add(f.path);
  }
  // New types the plan names (a copy is reported with its step; split parts are not checked yet).
  const plannedNames = new Set<string>();
  for (const s of preview.steps) {
    if (s.member) continue;
    if (s.op === "rename" || s.op === "move") plannedNames.add(plainQualified(s.newQualifiedName));
    if (s.op === "split") {
      const ns = beforeTypes.get(s.target)?.ns ?? "";
      for (const part of s.parts) plannedNames.add(plainQualified(ns === "" ? part.name : `${ns}.${part.name}`));
    }
  }
  const paths = (t: TypeNode | undefined) => [...new Set((t?.files ?? []).map((f) => f.path))].sort();
  const outside = new Map<string, OutsideType>();
  const IGNORED = new Set(["usage", "role"]);
  // Decision of 2026-11-26: only real changes count as outside the order (signatures, members, relations; also name,
  // place, kind, access and modifiers). A type whose lines or files changed and nothing else is harmless: counted only.
  const HARMLESS = new Set(["loc", "files"]);
  const linesOnly = new Set<string>();
  for (const p of c.types.matched) {
    const what = Object.keys(p.changes).filter((k) => !IGNORED.has(k));
    if (what.length === 0 || inScopeType.has(p.before)) continue;
    const t = afterTypes.get(p.after);
    if (!t || t.generated) continue;
    // Only its file changed, into a file of the scope: a type that shared a renamed file with a target.
    if (what.length === 1 && what[0] === "files" && (p.changes.files?.added ?? []).every((f) => scopeFiles.has(f))) continue;
    if (what.every((k) => HARMLESS.has(k))) {
      linesOnly.add(p.after);
      continue;
    }
    outside.set(p.after, { id: p.after, name: t.qualifiedName, change: "changed", what, text: changeWords(p.changes), files: paths(t) });
  }
  for (const r of c.types.added) {
    const t = afterTypes.get(r.id);
    if (!t || t.generated || hints.some((h) => h.after === r.id)) continue;
    const files = paths(t);
    if (plannedNames.has(plainQualified(t.qualifiedName))) continue;
    if (files.length > 0 && files.every((f) => scopeFiles.has(f))) continue;
    outside.set(r.id, { id: r.id, name: t.qualifiedName, change: "added", what: [], files });
  }
  for (const r of c.types.removed) {
    const t = beforeTypes.get(r.id);
    if (!t || t.generated || inScopeType.has(r.id) || hints.some((h) => h.before === r.id)) continue;
    outside.set(r.id, { id: r.id, name: t.qualifiedName, change: "removed", what: [], files: paths(t) });
  }
  // A type whose own relations changed changed its code, even with the same size.
  const related = (newId: string | undefined, oldId: string | undefined) => {
    if (newId === undefined || oldId === undefined || inScopeType.has(oldId)) return;
    const known = outside.get(newId);
    if (known) {
      if (known.change === "changed" && !known.what.includes("relations")) {
        known.what.push("relations");
        known.text = known.text ? `${known.text}; relations` : "relations";
      }
      return;
    }
    const t = afterTypes.get(newId);
    if (!t || t.generated) return;
    // Lines and relations changed: a real change, with what else changed in it.
    const pair = pairOf.get(oldId);
    const also = linesOnly.delete(newId) && pair ? Object.keys(pair.changes).filter((k) => !IGNORED.has(k)) : [];
    const words = also.length > 0 && pair ? changeWords(pair.changes) : "";
    outside.set(newId, { id: newId, name: t.qualifiedName, change: "changed", what: [...also, "relations"], text: words ? `${words}; relations` : "relations", files: paths(t) });
  };
  for (const r of c.relations.types.added) related(r.from, index.beforeOf(r.from));
  for (const r of c.relations.types.removed) related(index.afterOf(r.from), r.from);

  const outsideTypes = [...outside.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const files = new Set<string>();
  for (const t of outsideTypes) for (const f of t.files) if (!scopeFiles.has(f)) files.add(f);
  // A changed file of the file watch counts unless only harmless types (lines only, or in the scope) live in it.
  const harmlessFiles = new Set<string>();
  for (const id of linesOnly) for (const f of afterTypes.get(id)?.files ?? []) harmlessFiles.add(f.path);
  for (const t of outsideTypes) for (const f of t.files) harmlessFiles.delete(f);
  for (const f of changedFiles) if (!scopeFiles.has(f) && !harmlessFiles.has(f)) files.add(f);
  const outsideFiles = [...files].sort();

  // --- cycles and layering ---
  const projectLabel = (id: string) => c.projectNames[id] ?? id;
  const districtLabel = (key: string) => {
    const bar = key.lastIndexOf("|");
    const ns = bar < 0 ? key : key.slice(bar + 1);
    return ns !== "" ? ns : `${projectLabel(key.slice(3, bar))} (global)`;
  };
  const cycles: CycleFound[] = [];
  for (const [level, items, label] of [
    ["project", c.cycles.projects, projectLabel],
    ["district", c.cycles.districts, districtLabel],
  ] as const) {
    for (const x of items) if (x.state !== "gone" && x.added.length > 0) cycles.push({ level, state: x.state, members: x.members.map(label) });
  }
  const layering = c.layering.map((v) => ({ from: projectLabel(v.from), to: projectLabel(v.to), edges: v.edges }));

  // --- verdict and sentences ---
  const counts = { steps: steps.length, asPlanned: 0, deviates: 0, notChecked: 0 };
  for (const s of steps) counts[s.outcome]++;
  const checked = steps.filter((s) => s.outcome !== "notChecked");
  const verdict: Acceptance["verdict"] =
    checked.length === 0 ? "notChecked" : counts.deviates === 0 ? "asPlanned" : checked.every((s) => s.untouched) ? "notStarted" : "deviates";
  const notCheckedText = counts.notChecked > 0 ? ` ${plural(counts.notChecked, "step is", "steps are")} not checked.` : "";
  const sentences: string[] = [];
  const sentenceNotes: SentenceNote[] = [];
  const add = (said: Said) => {
    sentences.push(said.en);
    sentenceNotes.push(said.note);
  };
  const verdictValues = { done: counts.asPlanned, checked: checked.length, notChecked: counts.notChecked };
  switch (verdict) {
    case "asPlanned":
      add(say("verdictAsPlanned", verdictValues, `As planned: ${counts.asPlanned} of ${checked.length} ${checked.length === 1 ? "step" : "steps"}.${notCheckedText}`));
      break;
    case "deviates":
      add(say("verdictDeviates", verdictValues, `Deviates from the plan: ${counts.asPlanned} of ${checked.length} ${checked.length === 1 ? "step" : "steps"} as planned.${notCheckedText}`));
      break;
    case "notStarted":
      add(say("verdictNotStarted", verdictValues, `Not carried out yet: no step shows in the new analysis.${notCheckedText}`));
      break;
    case "notChecked":
      add(say("verdictNotChecked", {}, "Nothing to check: no step of this proposal can be checked against an analysis yet."));
      break;
  }
  const ofStep = (s: StepCheck): Said => ({ en: s.sentence, note: { key: "step", values: { step: s.step + 1 }, parts: s.note ? [s.note] : [] } });
  if (verdict === "deviates") for (const s of steps.filter((x) => x.outcome === "deviates")) add(ofStep(s));
  for (const s of steps.filter((x) => x.outcome === "notChecked")) add(ofStep(s));
  const harmless = linesOnly.size > 0 ? ` ${plural(linesOnly.size, "other type", "other types")} changed only in lines (not counted as outside the order).` : "";
  if (outsideTypes.length === 0 && outsideFiles.length === 0) add(say("outsideNothing", { harmless: linesOnly.size }, `Nothing changed outside this order.${harmless}`));
  else {
    const parts: string[] = [];
    // A changed type with what changed in it, in words: "OrderService" (2 members added; relations).
    if (outsideTypes.length > 0) parts.push(`${plural(outsideTypes.length, "type", "types")}, ${list(outsideTypes.map((t) => (t.text ? `${q(t.name)} (${t.text})` : q(t.name))))},`);
    if (outsideFiles.length > 0) parts.push(`${plural(outsideFiles.length, "file", "files")} (${list(outsideFiles.map((f) => `"${plainLine(f, 160)}"`))})`);
    const changesOf = new Map(c.types.matched.map((p) => [p.after, p.changes] as const));
    const types: SentenceNote[] = outsideTypes.slice(0, NAMES_MAX).map((t) => ({
      key: "outsideType",
      values: { name: n(t.name), ...(t.text ? changeValues(changesOf.get(t.id), t.what) : {}) },
    }));
    add({
      en: `Changed outside this order, by the agent or by hand: ${parts.join(" in ").replace(/,$/, "")}.${harmless}`,
      note: { key: "outside", values: { types: outsideTypes.length, files: outsideFiles.length, fileNames: outsideFiles.slice(0, NAMES_MAX).map((f) => plainLine(f, 160)), harmless: linesOnly.size }, parts: types },
    });
  }
  if (cycles.length === 0) add(say("noNewCycles", {}, "No new cycles."));
  for (const x of cycles.slice(0, NAMES_MAX)) {
    const where = x.level === "project" ? "projects" : "namespaces";
    add(say("cycle", { state: x.state, level: x.level, members: x.members.slice(0, NAMES_MAX), total: x.members.length }, `${x.state === "new" ? "New cycle" : "A cycle grew"} between the ${where} ${list(x.members, x.members.length)}${x.level === "project" ? " (this does not build)" : ""}.`));
  }
  if (cycles.length > NAMES_MAX) add(say("moreCycles", { count: cycles.length - NAMES_MAX }, `And ${cycles.length - NAMES_MAX} more cycles.`));
  if (layering.length > 0) {
    const pairs = layering.map((l) => `${l.from} → ${l.to}`);
    add(say("layering", { count: layering.length, pairs: pairs.slice(0, NAMES_MAX) }, `${plural(layering.length, "new dependency runs", "new dependencies run")} against the layering: ${list(pairs)}.`));
  }

  return {
    verdict,
    steps,
    counts,
    outside: { types: outsideTypes.slice(0, ACCEPTANCE_LIST_MAX), typeTotal: outsideTypes.length, files: outsideFiles.slice(0, ACCEPTANCE_LIST_MAX), fileTotal: outsideFiles.length, linesOnly: linesOnly.size },
    cycles: cycles.slice(0, ACCEPTANCE_LIST_MAX),
    layering: layering.slice(0, ACCEPTANCE_LIST_MAX),
    expected: { newCycles: preview.totals.newCycles, againstFlow: preview.totals.againstFlow },
    hints,
    sentences,
    sentenceNotes,
  };
}
