/**
 * Reader for the optional analyses `usage` and `notes` of a model (docs/contracts.md, export_model).
 *
 * It keeps the reader rules in one place:
 * - a node without `usage` is used, or not judged: not judged when its project is in `analyses.usage.notJudged`, is a
 *   test project, or the type is generated; a model without `analyses.usage` judges nothing;
 * - the classification is computed without the notes, and stays as the provider wrote it; notes stand beside it;
 * - what only kept code reaches is held by that note, derived here from the relations;
 * - unknown note kinds, root kinds, reasons and doubts are skipped;
 * - the spelling of a note comes from `analyses.notes.syntax`, never from this file.
 */

import {
  NOTE_KINDS,
  ROOT_KINDS,
  USAGE_DOUBTS,
  USAGE_REASONS,
  type CodeNote,
  type Edge,
  type KnownNoteKind,
  type KnownRootKind,
  type KnownUsageDoubt,
  type KnownUsageReason,
  type Member,
  type Model,
  type NoteForm,
  type NotesAnalysis,
  type Project,
  type Usage,
  type UsageEntry,
} from "./model.js";
import { livesWithItsType, readEntry } from "./model-facts.js";

/** The provider's verdict on one type or member, with unknown values skipped. */
export type Verdict =
  /** The model carries no judgement for this node (no analysis, a project not judged, tests, generated code). */
  | { state: "notJudged" }
  /** Reached from a root. */
  | { state: "used" }
  /** A root itself; `root` is null for a kind this reader does not know. */
  | { state: "root"; root: KnownRootKind | null; entry?: UsageEntry }
  | Candidate;

export interface Candidate {
  state: "unused" | "testsOnly";
  /** `possible` when there is at least one doubt, also one this reader does not know. */
  confidence: "likely" | "possible";
  reasons: KnownUsageReason[];
  /** 0 = nothing refers to it; 1 = only unused code or an island. Absent when the provider gave none. */
  depth?: number;
  doubts: KnownUsageDoubt[];
}

/** A note with a known kind. */
export interface Note {
  kind: KnownNoteKind;
  form: NoteForm;
  text?: string;
  via?: string;
  /** Index into `files` of the owning type. */
  file?: number;
  line?: number;
}

export interface NodeUsage {
  verdict: Verdict;
  notes: Note[];
  /**
   * For a candidate: the nearest node with a `keep` note whose relations reach it through candidates only. The
   * verdict stays as it is; this says why it may still be needed.
   */
  heldBy?: string;
  /** A `keep` note (comment or suppression) on code that is used again: the note is no longer needed. */
  noteNotNeeded?: boolean;
}

export interface UsageReading {
  /** True when the model carries `analyses.usage`. Without it, every verdict is `notJudged`. */
  judged: boolean;
  /** Per type ID. */
  types: Map<string, NodeUsage>;
  /** Per member ID; empty when the model has no members. */
  members: Map<string, NodeUsage>;
  /** Roots per known kind, as the provider counted them. */
  roots: Partial<Record<KnownRootKind, number>>;
  /** Known limits of the analysis, one sentence each. */
  limits: string[];
  /** Provider and version of the analysis, for the legend. */
  source?: { provider: string; version?: string; analysis: number };
}

const known = <T extends string>(list: readonly T[], value: unknown): value is T =>
  typeof value === "string" && (list as readonly string[]).includes(value);

function readNotes(raw: CodeNote[] | undefined): Note[] {
  if (!Array.isArray(raw)) return [];
  const out: Note[] = [];
  for (const n of raw) {
    if (!n || !known(NOTE_KINDS, n.kind)) continue;
    const note: Note = { kind: n.kind, form: n.form };
    if (typeof n.text === "string") note.text = n.text;
    if (typeof n.via === "string") note.via = n.via;
    if (typeof n.file === "number") note.file = n.file;
    if (typeof n.line === "number") note.line = n.line;
    out.push(note);
  }
  return out;
}

function readVerdict(usage: Usage | undefined, judged: boolean): Verdict {
  if (!judged) return { state: "notJudged" };
  if (!usage || typeof usage !== "object") return { state: "used" };
  if (usage.state === "root") {
    const root: Verdict = { state: "root", root: known(ROOT_KINDS, usage.root) ? usage.root : null };
    const entry = readEntry(usage);
    if (entry) root.entry = entry;
    return root;
  }
  if (usage.state === "unused" || usage.state === "testsOnly") {
    const rawDoubts = Array.isArray(usage.doubts) ? usage.doubts : [];
    const candidate: Candidate = {
      state: usage.state,
      confidence: usage.confidence === "likely" && rawDoubts.length === 0 ? "likely" : "possible",
      reasons: (Array.isArray(usage.reasons) ? usage.reasons : []).filter((r): r is KnownUsageReason => known(USAGE_REASONS, r)),
      doubts: rawDoubts.filter((d): d is KnownUsageDoubt => known(USAGE_DOUBTS, d)),
    };
    if (typeof usage.depth === "number") candidate.depth = usage.depth;
    return candidate;
  }
  // A state this reader does not know: no judgement rather than a wrong one.
  return { state: "notJudged" };
}

export const isCandidate = (v: Verdict): v is Candidate => v.state === "unused" || v.state === "testsOnly";

/** A `keep` note that says the code is needed although nothing reaches it (not an attribute, which is a root). */
const keeps = (u: NodeUsage) => u.notes.some((n) => n.kind === "keep" && n.form !== "attribute");

/**
 * Reads `usage` and `notes` of a model by the reader rules. Pure; the model is not changed.
 */
export function readUsage(model: Model): UsageReading {
  const steps = usageSteps(model);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/** Types and members read between two yields of `usageSteps`. */
const USAGE_STEP_ROWS = 4096;

/**
 * `readUsage` in steps: yields every `USAGE_STEP_ROWS` types or members and returns the reading. A caller that must not
 * block for long (a server after a load: about 0.1 s at 100,000 types) runs it in short turns; `readUsage` runs it to
 * its end at once. One code path, so both give the same reading.
 */
export function* usageSteps(model: Model): Generator<void, UsageReading, undefined> {
  let rows = 0;
  const analysis = model.analyses?.usage;
  const judgedModel = !!analysis && typeof analysis === "object";
  const notJudged = new Set(judgedModel && Array.isArray(analysis.notJudged) ? analysis.notJudged : []);
  const projects = new Map<string, Project>(model.projects.map((p) => [p.id, p]));
  const projectJudged = (id: string) => {
    const p = projects.get(id);
    return judgedModel && !notJudged.has(id) && !!p && p.outputKind !== "test" && !p.isTest;
  };

  const types = new Map<string, NodeUsage>();
  for (const t of model.types) {
    types.set(t.id, { verdict: readVerdict(t.usage, projectJudged(t.project) && !t.generated), notes: readNotes(t.notes) });
    if (++rows % USAGE_STEP_ROWS === 0) yield;
  }

  // Members are judged only inside a used type: inside a candidate they share its verdict and carry none of their own.
  const members = new Map<string, NodeUsage>();
  const memberById = new Map<string, Member>();
  for (const m of model.members ?? []) {
    memberById.set(m.id, m);
    const owner = types.get(m.type);
    const ownerJudged = !!owner && owner.verdict.state !== "notJudged";
    // An enum member, a constructor the compiler supplies and a primary constructor live with their type (their use is
    // its use): used inside a used type, never a candidate of their own, whatever the model says. Inside a candidate
    // type they share its verdict, as every member does.
    const verdict: Verdict = !ownerJudged
      ? { state: "notJudged" }
      : isCandidate(owner.verdict)
        ? owner.verdict
        : livesWithItsType(m)
          ? { state: "used" }
          : readVerdict(m.usage, true);
    members.set(m.id, { verdict, notes: readNotes(m.notes) });
    if (++rows % USAGE_STEP_ROWS === 0) yield;
  }

  for (const map of [types, members]) {
    for (const u of map.values()) {
      if (keeps(u) && (u.verdict.state === "used" || u.verdict.state === "root")) u.noteNotNeeded = true;
      if (++rows % USAGE_STEP_ROWS === 0) yield;
    }
  }

  yield* holdFromKeptNodes(types, members, model.edges, model.memberEdges ?? [], memberById);
  // A member of a kept or held type is held with it.
  for (const [id, u] of members) {
    if (++rows % USAGE_STEP_ROWS === 0) yield;
    if (u.heldBy || !isCandidate(u.verdict) || keeps(u)) continue;
    const type = memberById.get(id)!.type;
    const owner = types.get(type);
    if (!owner) continue;
    const keeper = keeps(owner) ? type : owner.heldBy;
    if (keeper) u.heldBy = keeper;
  }

  const roots: Partial<Record<KnownRootKind, number>> = {};
  if (judgedModel && analysis.roots && typeof analysis.roots === "object") {
    for (const [kind, n] of Object.entries(analysis.roots)) if (known(ROOT_KINDS, kind) && typeof n === "number") roots[kind] = n;
  }
  const reading: UsageReading = {
    judged: judgedModel,
    types,
    members,
    roots,
    limits: judgedModel && Array.isArray(analysis.limits) ? analysis.limits.filter((l) => typeof l === "string") : [],
  };
  if (judgedModel) {
    reading.source = { provider: model.source.provider, analysis: analysis.version };
    if (model.source.providerVersion) reading.source.version = model.source.providerVersion;
  }
  return reading;
}

/**
 * Marks candidates that kept code reaches. Starts at every candidate with a `keep` note and follows outgoing
 * relations through candidates only, breadth first, so `heldBy` names the nearest kept node. Type relations carry
 * it from type to type; member relations from member to member, and to the type of a member reached that way.
 */
function* holdFromKeptNodes(
  types: Map<string, NodeUsage>,
  members: Map<string, NodeUsage>,
  edges: Edge[],
  memberEdges: Edge[],
  memberById: Map<string, Member>,
): Generator<void, void, undefined> {
  // Yields as `usageSteps` does: every `USAGE_STEP_ROWS` nodes or relations looked at.
  let rows = 0;
  const at = (id: string) => types.get(id) ?? members.get(id);
  const queue: [string, string][] = [];
  for (const map of [types, members]) {
    for (const [id, u] of map) {
      if (isCandidate(u.verdict) && keeps(u)) queue.push([id, id]);
      if (++rows % USAGE_STEP_ROWS === 0) yield;
    }
  }
  // Usually no candidate is kept, or very few are: then nothing is held, and the relations need not be read.
  if (queue.length === 0) return;
  // Only a relation between two candidates can carry the hold: the walk starts at candidates and goes on through
  // candidates only. So only those relations are kept, and most are passed over by one look at where they start.
  const candidates = new Set<string>();
  for (const [id, u] of types) {
    if (isCandidate(u.verdict)) candidates.add(id);
    if (++rows % USAGE_STEP_ROWS === 0) yield;
  }
  for (const [id, u] of members) {
    if (!types.has(id) && isCandidate(u.verdict)) candidates.add(id);
    if (++rows % USAGE_STEP_ROWS === 0) yield;
  }
  const out = new Map<string, string[]>();
  const link = (from: string, to: string) => {
    if (from === to || !candidates.has(from) || !candidates.has(to)) return;
    const list = out.get(from);
    if (list) list.push(to);
    else out.set(from, [to]);
  };
  for (const e of edges) {
    link(e.from, e.to);
    if (++rows % USAGE_STEP_ROWS === 0) yield;
  }
  for (const e of memberEdges) {
    if (++rows % USAGE_STEP_ROWS === 0) yield;
    if (!candidates.has(e.from)) continue;
    link(e.from, e.to);
    const owner = memberById.get(e.to)?.type;
    if (owner) link(e.from, owner);
  }

  const seen = new Set(queue.map(([id]) => id));
  for (let i = 0; i < queue.length; i++) {
    if (++rows % USAGE_STEP_ROWS === 0) yield;
    const [id, keeper] = queue[i]!;
    for (const next of out.get(id) ?? []) {
      if (seen.has(next)) continue;
      const u = at(next);
      if (!u || !isCandidate(u.verdict)) continue;
      seen.add(next);
      if (!keeps(u)) u.heldBy = keeper;
      queue.push([next, keeper]);
    }
  }
}

/** One note found on a source line by the provider's pattern. */
export interface NoteMatch {
  kind: KnownNoteKind;
  /** The reason as written, when the pattern captures one (group `reason`). */
  reason?: string;
}

/**
 * Builds a matcher for notes on single source lines from `analyses.notes.syntax`. Kinds this reader does not know and
 * patterns that do not compile are skipped. A match says only that the line has the shape of a note; whether it is
 * one (not inside a string or a method body) the next export decides.
 */
export function noteMatcher(analysis: NotesAnalysis | undefined): (line: string) => NoteMatch | null {
  const rules: [KnownNoteKind, RegExp][] = [];
  for (const [kind, entry] of Object.entries(analysis?.syntax ?? {})) {
    if (!known(NOTE_KINDS, kind) || typeof entry?.pattern !== "string") continue;
    try {
      rules.push([kind, new RegExp(entry.pattern)]);
    } catch {
      // A pattern this engine cannot read: no matches for that kind rather than an error.
    }
  }
  return (line) => {
    for (const [kind, re] of rules) {
      const m = re.exec(line);
      if (!m) continue;
      const reason = m.groups?.["reason"];
      return reason === undefined ? { kind } : { kind, reason };
    }
    return null;
  };
}
