/**
 * The answers of a provider's runtime calls, read and laid onto the model: diagnostics after a
 * save (`get_diagnostics`), review context per symbol (`review_context`), the users of a symbol
 * (`find_usages`) and the verdict on a change set (`evaluate_change_set`). Pure; a provider calls the tools, the
 * server lays the answers onto the model it shows.
 *
 * Model IDs:
 * - An answer that names model IDs (AICB 0.5.530.218: `typeId`, `memberId`, `typeIds`/`memberIds` for a name several
 *   symbols share) is taken at its word, as long as the model has those IDs.
 * - Without IDs (AICB 0.5.530.217) the names are laid onto the model here (`SymbolNames`): a simple name, `Type.Member`
 *   or a qualified form, resolved as AICB resolves it. A name several symbols share stays several (`ambiguous`), never
 *   the first. Places (file and line) go through `PlaceIndex` (`code-places.ts`), never by file name alone.
 * - AICB keys a type by its simple name and unions its namesakes, and a member name unions its overloads: the counts of
 *   such an entry are an upper bound for one symbol (`countsUnion`), which the reader says.
 *
 * Every reader takes `unknown` (the parsed JSON text) and keeps what it knows; a field of another form is left out,
 * never guessed. Lists are capped (`LIVE_LIST_MAX`).
 */

import { PlaceIndex, splitLocation, type PlaceIndexOptions } from "./code-places.js";
import type { DiagnosticCounts, Member, Model, TypeNode } from "./model.js";
import { MemberIndex, splitMemberRef } from "./proposal-member.js";

/** At most this many rows of any list a reader returns. */
export const LIVE_LIST_MAX = 500;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x !== "") : []);

// --- names to model IDs ------------------------------------------------------------------------------------------

/** A type name without its type parameters: "Store<T>" → "Store". */
const simpleTypeName = (name: string) => name.replace(/<.*$/, "");
/** A qualified type name as a key: type parameters dropped, `+` as `.`. */
function qualifiedKey(q: string): string {
  let s = q;
  for (let i = 0; i < 4 && s.includes("<"); i++) s = s.replace(/<[^<>]*>/g, "");
  return s.replace(/`\d+/g, "").replace(/\+/g, ".").replace(/^global::/, "");
}

/** AICB's kinds of a member answer and the model's member kinds they stand for. */
const KIND_OF_ANSWER = new Map<string, readonly Member["kind"][]>([
  ["method", ["method"]],
  ["property", ["property", "indexer"]],
  ["field", ["field"]],
  ["event", ["event"]],
  ["constructor", ["constructor"]],
  ["operator", ["operator"]],
  ["enum_member", ["field"]],
]);

/** What a name stands for in the model. */
export interface NameHit {
  kind: "type" | "member" | "none";
  typeIds: string[];
  memberIds: string[];
}

/** The name a provider asks about for a model symbol, and the symbols its answer unions under that name. */
export interface AskName {
  name: string;
  /** Model IDs the answer for `name` covers (the symbol itself first); more than one: the counts are a union. */
  covers: string[];
  /** Why the answer covers more than the symbol: types of the same simple name, or overloads of the member. */
  union?: "namesakes" | "overloads";
  /** The name carries the parameter list of one overload (AICB 0.5.530.226 resolves it to that one). */
  signature?: true;
  /**
   * A qualified type name beside namesakes, answered for that declaration alone (AICB 0.5.530.227); its covering
   * tests are only those that refer to this declaration.
   */
  declaration?: true;
}

export interface AskNameOptions {
  /**
   * The provider takes a parameter list to pick one overload (`Type.Member(int, string)`, AICB 0.5.530.226, in
   * `find_usages`, `review_context`, `impact_of_change` and `find_tests_for`).
   */
  signatures?: boolean;
  /**
   * A qualified type name beside a namesake answers that declaration alone (AICB 0.5.530.227, in `find_usages`,
   * `review_context` and `impact_of_change`); before, the namesakes were unioned under it.
   */
  declarations?: boolean;
}

/**
 * The parameter list of a member as its ID writes it ("(int, string)"), or null where the ID has none. AICB ignores
 * `ref`, `out` and `in`, and resolves no list after a method's own type parameters ("Add<T>(T)" is asked as "Add(T)").
 */
function parameterList(memberId: string): string | null {
  const ref = splitMemberRef(memberId.slice(memberId.indexOf("|") + 1));
  const open = ref ? ref.member.indexOf("(") : -1;
  return ref && open >= 0 && ref.member.endsWith(")") ? ref.member.slice(open) : null;
}
const withoutRefKinds = (list: string) => list.replace(/(\(|, )(?:ref|out|in) /g, "$1");

/**
 * Names of the model as AICB resolves them (`review_context`, `find_usages`, `explain_symbol`): a type by its simple
 * name (namesakes unioned) or a qualified form ("Ns.Type", "Outer.Inner"); a member bare, as `Type.Member` or as
 * `Ns.Type.Member` (overloads unioned). Built once per model.
 */
export class SymbolNames {
  private readonly typesBySimple = new Map<string, TypeNode[]>();
  private readonly typesByQualified = new Map<string, TypeNode[]>();
  private readonly membersByName = new Map<string, Member[]>();
  readonly typeById = new Map<string, TypeNode>();
  readonly members: MemberIndex;

  constructor(readonly model: Model) {
    for (const t of model.types) {
      this.typeById.set(t.id, t);
      push(this.typesBySimple, simpleTypeName(t.name), t);
      push(this.typesByQualified, qualifiedKey(t.qualifiedName || (t.ns ? `${t.ns}.${t.name}` : t.name)), t);
    }
    this.members = new MemberIndex(model);
    for (const m of this.members.byId.values()) push(this.membersByName, m.name, m);
  }

  hasType(id: string): boolean {
    return this.typeById.has(id);
  }

  hasMember(id: string): boolean {
    return this.members.byId.has(id);
  }

  /** Types a written type name names: the simple name, else a qualified form or its tail on segment boundaries. */
  types(name: string): TypeNode[] {
    const n = qualifiedKey(name.trim());
    if (!n.includes(".")) return [...(this.typesBySimple.get(simpleTypeName(n)) ?? [])];
    const exact = this.typesByQualified.get(n);
    if (exact) return [...exact];
    const tail = n.slice(n.lastIndexOf(".") + 1);
    return (this.typesBySimple.get(tail) ?? []).filter((t) => {
      const q = qualifiedKey(t.qualifiedName);
      return q === n || q.endsWith(`.${n}`);
    });
  }

  /**
   * What a name stands for. `resolvedKind` (AICB's word for the answer: "type", "method", "not_found" ...) narrows it;
   * without it a type wins over members, as AICB resolves a bare name. Overloads and namesakes all stay.
   */
  resolve(name: string, resolvedKind?: string): NameHit {
    const none: NameHit = { kind: "none", typeIds: [], memberIds: [] };
    const n = name.trim().replace(/^global::/, "");
    if (n === "" || resolvedKind === "not_found") return none;
    const wantType = resolvedKind === undefined || resolvedKind === "type";
    const kinds = resolvedKind !== undefined ? KIND_OF_ANSWER.get(resolvedKind) : undefined;
    if (wantType && !n.includes("(")) {
      const ts = this.types(n);
      if (ts.length > 0) return { kind: "type", typeIds: ts.map((t) => t.id), memberIds: [] };
      if (resolvedKind === "type") return none;
    }
    let found: Member[] = [];
    const ref = splitMemberRef(n);
    if (ref) {
      for (const t of this.types(ref.type)) {
        // "Type.Type" names the constructors.
        const part = ref.member === simpleTypeName(t.name) ? ".ctor" : ref.member;
        found.push(...this.members.find(t.id, part).filter((m) => part !== ".ctor" || m.kind === "constructor"));
      }
    } else found = [...(this.membersByName.get(n) ?? [])];
    if (kinds) found = found.filter((m) => kinds.includes(m.kind) && (resolvedKind !== "enum_member" || m.enumMember === true));
    if (found.length === 0) return none;
    return { kind: "member", typeIds: [...new Set(found.map((m) => m.type))], memberIds: found.map((m) => m.id) };
  }

  /**
   * The name to ask about a symbol by, and what the answer will cover. A type: its simple name when no other type has
   * it, else its qualified name (AICB answers the union of the namesakes under it, but names the one asked). A member:
   * `Ns.Type.Member` (AICB resolves that to the one type), its overloads unioned. Constructors: `Type.Type` (only
   * tests resolve it). Null for an ID the model does not have.
   */
  askName(id: string, options: AskNameOptions = {}): AskName | null {
    const t = this.typeById.get(id);
    if (t) {
      // The class of top-level statements has no name in the code (measured: AICB resolves neither "Program" nor its
      // `<Main>$`); a compiler name is no name to ask by.
      // A generic type is named by its type parameters too ("Box<T>"): only a compiler name begins with "<".
      if (t.name.startsWith("<") || t.name.includes("$") || this.members.of(t.id).some((m) => m.name === "<Main>$")) return null;
      const simple = simpleTypeName(t.name);
      const namesakes = this.typesBySimple.get(simple) ?? [t];
      if (namesakes.length === 1) return { name: simple, covers: [t.id] };
      if (options.declarations) {
        // Types of one qualified name ("Box" and "Box<T>" of one namespace, or one in two projects) stay together.
        const q = qualifiedKey(t.qualifiedName);
        const covers = [t.id, ...namesakes.filter((x) => x.id !== t.id && qualifiedKey(x.qualifiedName) === q).map((x) => x.id)];
        return covers.length > 1 ? { name: q, covers, union: "namesakes" } : { name: q, covers, declaration: true };
      }
      return { name: qualifiedKey(t.qualifiedName), covers: [t.id, ...namesakes.filter((x) => x.id !== t.id).map((x) => x.id)], union: "namesakes" };
    }
    const m = this.members.byId.get(id);
    if (!m || /[<>$]/.test(m.name)) return null;
    const owner = this.typeById.get(m.type);
    if (!owner || this.askName(owner.id) === null) return null;
    const typeName = this.typesBySimple.get(simpleTypeName(owner.name))!.length === 1 ? simpleTypeName(owner.name) : qualifiedKey(owner.qualifiedName);
    const memberName = m.kind === "constructor" ? simpleTypeName(owner.name) : m.name;
    const same = this.members.of(owner.id).filter((x) => (m.kind === "constructor" ? x.kind === "constructor" : x.name === m.name && x.kind !== "constructor"));
    // One overload by its parameter list, where the provider takes one and there are several.
    if (options.signatures && same.length > 1 && (m.kind === "method" || m.kind === "constructor")) {
      const list = parameterList(m.id);
      if (list !== null) {
        const wanted = withoutRefKinds(list);
        const covers = [m.id, ...same.filter((x) => x.id !== m.id && withoutRefKinds(parameterList(x.id) ?? "?") === wanted).map((x) => x.id)];
        return { name: `${typeName}.${memberName}${list}`, covers, signature: true, ...(covers.length > 1 ? { union: "overloads" as const } : {}) };
      }
    }
    const covers = [m.id, ...same.filter((x) => x.id !== m.id).map((x) => x.id)];
    return { name: `${typeName}.${memberName}`, covers, ...(covers.length > 1 ? { union: "overloads" as const } : {}) };
  }
}

/** The names to ask `review_context` about for model symbols (the changed members of a branch). */
export interface ReviewRequest {
  /** Each name once, at most `max`. */
  names: string[];
  /** Per name the IDs asked for under it (several: overloads that changed together, or namesakes). */
  idsByName: Record<string, string[]>;
  /** IDs no name can be asked by (the class of top-level statements, compiler names, unknown IDs). */
  notAskable: string[];
  /** IDs left out above `max` names. */
  cut: string[];
}

/** The names for a list of model IDs (members first as given, then types), each name once, at most `max` (50). */
export function reviewRequestFor(names: SymbolNames, ids: readonly string[], max = 50, options: AskNameOptions = {}): ReviewRequest {
  const out: ReviewRequest = { names: [], idsByName: {}, notAskable: [], cut: [] };
  for (const id of ids) {
    // `review_context` resolves no parameter list of a constructor (measured on 0.5.530.226).
    const ask = names.askName(id, names.members.byId.get(id)?.kind === "constructor" ? { ...options, signatures: false } : options);
    if (!ask) {
      out.notAskable.push(id);
      continue;
    }
    const list = out.idsByName[ask.name];
    if (list) {
      if (!list.includes(id)) list.push(id);
      continue;
    }
    if (out.names.length >= max) {
      out.cut.push(id);
      continue;
    }
    out.names.push(ask.name);
    out.idsByName[ask.name] = [id];
  }
  return out;
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** Model IDs an answer named, kept when the model has them. */
function knownIds(names: SymbolNames, o: Record<string, unknown>): { typeIds: string[]; memberIds: string[] } | null {
  const typeIds = [...(str(o.typeId) ? [o.typeId as string] : []), ...strings(o.typeIds)].filter((id, i, a) => a.indexOf(id) === i && names.hasType(id));
  const memberIds = [...(str(o.memberId) ? [o.memberId as string] : []), ...strings(o.memberIds)].filter((id, i, a) => a.indexOf(id) === i && names.hasMember(id));
  return typeIds.length > 0 || memberIds.length > 0 ? { typeIds, memberIds } : null;
}


/** Where the IDs of a row came from: the answer, the model (names or places), or nowhere. */
export type IdSource = "answer" | "model" | "none";

/**
 * The IDs of an answer's symbol: AICB's (it lists at most 10 of a shared name and counts the rest in `typeIdsTotal` /
 * `memberIdsTotal`; then the model's resolution of the name is taken when it holds every ID AICB listed), else the
 * model's resolution of the name, else none.
 */
function symbolIds(names: SymbolNames, raw: Record<string, unknown>, symbol: string, resolvedKind: string): { typeIds: string[]; memberIds: string[]; idsFrom: IdSource } {
  const ids = knownIds(names, raw);
  const hit = resolvedKind === "not_found" ? null : names.resolve(symbol, resolvedKind === "unknown" ? undefined : resolvedKind);
  if (ids) {
    const cut = (num(raw.typeIdsTotal) ?? 0) > ids.typeIds.length || (num(raw.memberIdsTotal) ?? 0) > ids.memberIds.length;
    if (cut && hit && ids.typeIds.every((id) => hit.typeIds.includes(id)) && ids.memberIds.every((id) => hit.memberIds.includes(id))) return { typeIds: hit.typeIds, memberIds: hit.memberIds, idsFrom: "answer" };
    return { ...ids, idsFrom: "answer" };
  }
  if (hit && hit.kind !== "none") return { typeIds: hit.typeIds, memberIds: hit.memberIds, idsFrom: "model" };
  return { typeIds: [], memberIds: [], idsFrom: "none" };
}

// --- diagnostics ------------------------------------------------------------------------------------------------

export type LiveSeverity = "error" | "warning" | "info" | "hidden";

export interface LiveDiagnostic {
  code: string;
  severity: LiveSeverity | "other";
  message: string;
  /** The location as AICB prints it ("Proj\\File.cs:12"); absent without a source location. */
  location?: string;
  project?: string;
  typeId?: string;
  memberId?: string;
}

/** `get_diagnostics` as read. */
export interface LiveDiagnosticsAnswer {
  /** AICB's verdict when it gives one ("stale", "inconclusive"); absent: the compile is complete. */
  verdict?: string;
  /** False: most projects are incomplete, the counts are no verdict. */
  reliable?: boolean;
  counts: DiagnosticCounts;
  /** The floor the counts used ("warning" for the default). */
  severityFloor?: string;
  /** Warnings counted but not listed (floor "auto" with errors). */
  warningsNotListed?: number;
  items: LiveDiagnostic[];
  /** Items AICB found; more than `items` when it cut the list (at most 200). */
  totalFound: number;
  truncated: boolean;
  /** Projects whose core references did not resolve: counted, not listed. */
  incompleteProjects: string[];
  projectsScanned?: number;
  /**
   * AICB 0.5.530.224: some errors stand in projects whose restore output is out of date; `dotnet restore` likely
   * removes them. The counts stay as compiled.
   */
  staleRestore?: { note?: string; projects: { project: string; packages: string[] }[] };
  /**
   * AICB's `designTimeBuildFailures`: the design-time build of some project files reported a failure. Its loader reports
   * an MSBuild warning like an error, so a build decides; until then the diagnostics of these projects and those that
   * depend on them are unconfirmed, too high or too low.
   */
  buildFailures?: {
    /** Counted diagnostics in such a project or downstream of one. */
    unconfirmed?: number;
    projects: { projectFile?: string; projects: string[]; dependents: string[]; message?: string }[];
  };
}

const SEVERITIES: Record<string, LiveSeverity> = { error: "error", warning: "warning", info: "info", hidden: "hidden" };

/** Reads the answer of `get_diagnostics`; null when it is not one. */
export function readDiagnosticsAnswer(value: unknown): LiveDiagnosticsAnswer | null {
  if (!isObject(value)) return null;
  const errors = num(value.errorCount);
  const warnings = num(value.warningCount);
  if (errors === undefined || warnings === undefined) return null;
  const list = isObject(value.diagnostics) ? value.diagnostics : {};
  const items: LiveDiagnostic[] = [];
  for (const raw of Array.isArray(list.items) ? list.items : []) {
    if (!isObject(raw) || items.length >= LIVE_LIST_MAX) continue;
    const sev = SEVERITIES[String(raw.severity ?? "").toLowerCase()] ?? "other";
    const d: LiveDiagnostic = { code: str(raw.id) ?? "", severity: sev, message: str(raw.message) ?? "" };
    const loc = str(raw.location);
    if (loc && splitLocation(loc)) d.location = loc;
    if (str(raw.project)) d.project = raw.project as string;
    if (str(raw.typeId)) d.typeId = raw.typeId as string;
    if (str(raw.memberId)) d.memberId = raw.memberId as string;
    items.push(d);
  }
  const incomplete: string[] = [];
  for (const p of Array.isArray(value.incompleteProjects) ? value.incompleteProjects : []) {
    const name = typeof p === "string" ? p : isObject(p) ? (str(p.project) ?? str(p.name)) : undefined;
    if (name) incomplete.push(name);
  }
  const out: LiveDiagnosticsAnswer = {
    counts: { errors, warnings, infos: num(value.infoCount) ?? 0 },
    items,
    totalFound: num(list.totalFound) ?? items.length,
    truncated: list.truncated === true || (num(list.totalFound) ?? 0) > items.length,
    incompleteProjects: incomplete,
  };
  if (str(value.verdict)) out.verdict = value.verdict as string;
  if (typeof value.reliable === "boolean") out.reliable = value.reliable;
  if (str(value.severityFloor)) out.severityFloor = value.severityFloor as string;
  if (num(value.warningsNotListed) !== undefined) out.warningsNotListed = value.warningsNotListed as number;
  if (num(value.projectsScanned) !== undefined) out.projectsScanned = value.projectsScanned as number;
  if (isObject(value.staleRestore)) {
    const projects: { project: string; packages: string[] }[] = [];
    for (const p of Array.isArray(value.staleRestore.projects) ? value.staleRestore.projects : []) {
      if (!isObject(p) || !str(p.project) || projects.length >= LIVE_LIST_MAX) continue;
      projects.push({ project: p.project as string, packages: strings(p.packages).slice(0, 50) });
    }
    const note = str(value.staleRestore.note);
    out.staleRestore = { ...(note ? { note } : {}), projects };
  }
  const failures = readBuildFailures(value.designTimeBuildFailures);
  if (failures) out.buildFailures = failures;
  return out;
}

function readBuildFailures(value: unknown): LiveDiagnosticsAnswer["buildFailures"] {
  if (!isObject(value) || !Array.isArray(value.projects)) return undefined;
  const projects: NonNullable<LiveDiagnosticsAnswer["buildFailures"]>["projects"] = [];
  for (const p of value.projects) {
    if (!isObject(p) || projects.length >= LIVE_LIST_MAX) continue;
    const file = str(p.projectFile);
    let names = strings(p.projects).slice(0, 50);
    // A file without a project name: its name is the project's.
    if (names.length === 0 && file) names = [file.split(/[\\/]/).pop()!.replace(/\.[a-z]+proj$/i, "")];
    if (names.length === 0) continue;
    const entry: (typeof projects)[number] = { projects: names, dependents: strings(p.affectedDependents).slice(0, 500) };
    if (file) entry.projectFile = file;
    const message = str(p.firstFailure);
    if (message) entry.message = message;
    projects.push(entry);
  }
  if (projects.length === 0) return undefined;
  const unconfirmed = num(value.diagnosticsInAffectedProjects);
  return { ...(unconfirmed !== undefined ? { unconfirmed } : {}), projects };
}

/** A diagnostic on the model. */
export interface PlacedDiagnostic extends LiveDiagnostic {
  /** Where the IDs came from: AICB's answer, the model by file and line, or none. */
  placedBy: IdSource;
  /** Why it has no type: no source location, a file the model lacks or several files match, a line outside types. */
  unplaced?: "noLocation" | "unknownFile" | "ambiguousFile" | "outside";
  /** Its file changed since the model was made: the type may be an old one. */
  stale?: true;
}

/** Diagnostics per type and member of the model. */
export interface DiagnosticsOnModel {
  counts: DiagnosticCounts;
  /** Counts of the listed items per type (their own lines, nested types apart) and per member. */
  byType: Record<string, DiagnosticCounts>;
  byMember: Record<string, DiagnosticCounts>;
  items: PlacedDiagnostic[];
  /**
   * True when every diagnostic AICB counted is listed (not cut, none of an incomplete project unlisted, floor not
   * hiding warnings): then a type without an entry has none. Otherwise a missing type is not known to be clean.
   */
  complete: boolean;
  /** How the listed items were placed. */
  placed: { byAnswer: number; byLine: number; unplaced: number; idsNotInModel: number };
  verdict?: string;
  reliable?: boolean;
}

const zeroCounts = (): DiagnosticCounts => ({ errors: 0, warnings: 0, infos: 0 });
function countInto(c: DiagnosticCounts, sev: LiveDiagnostic["severity"]): void {
  if (sev === "error") c.errors++;
  else if (sev === "warning") c.warnings++;
  else if (sev === "info") c.infos++;
}

/**
 * Lays diagnostics onto the model. AICB's IDs first (when the model has them: a model older than the code may not),
 * else the file and line through the index. Hidden and other severities count nowhere but stay listed.
 */
export function diagnosticsOnModel(answer: LiveDiagnosticsAnswer, model: Model, options: PlaceIndexOptions & { index?: PlaceIndex } = {}): DiagnosticsOnModel {
  const index = options.index ?? new PlaceIndex(model, options);
  const typeIds = new Set(model.types.map((t) => t.id));
  const memberType = new Map((model.members ?? []).map((m) => [m.id, m.type] as const));
  const out: DiagnosticsOnModel = { counts: { ...answer.counts }, byType: {}, byMember: {}, items: [], complete: false, placed: { byAnswer: 0, byLine: 0, unplaced: 0, idsNotInModel: 0 } };
  if (answer.verdict) out.verdict = answer.verdict;
  if (answer.reliable !== undefined) out.reliable = answer.reliable;
  for (const d of answer.items) {
    const p: PlacedDiagnostic = { ...d, placedBy: "none" };
    delete p.typeId;
    delete p.memberId;
    const memberKnown = d.memberId !== undefined && memberType.has(d.memberId);
    const typeKnown = d.typeId !== undefined && typeIds.has(d.typeId);
    if (memberKnown || typeKnown) {
      p.typeId = memberKnown ? memberType.get(d.memberId!)! : d.typeId!;
      if (memberKnown) p.memberId = d.memberId!;
      p.placedBy = "answer";
      out.placed.byAnswer++;
    } else {
      if (d.typeId !== undefined || d.memberId !== undefined) out.placed.idsNotInModel++;
      const loc = d.location ? splitLocation(d.location) : null;
      if (!loc) p.unplaced = "noLocation";
      else {
        const place = index.placeOf(loc.path, loc.line);
        if (place.stale) p.stale = true;
        if (place.typeId) {
          p.typeId = place.typeId;
          if (place.memberId) p.memberId = place.memberId;
          p.placedBy = "model";
          out.placed.byLine++;
        } else p.unplaced = place.state === "outside" ? "outside" : place.state === "ambiguousFile" ? "ambiguousFile" : "unknownFile";
      }
      if (p.placedBy === "none") out.placed.unplaced++;
    }
    if (p.typeId) countInto((out.byType[p.typeId] ??= zeroCounts()), p.severity);
    if (p.memberId) countInto((out.byMember[p.memberId] ??= zeroCounts()), p.severity);
    out.items.push(p);
  }
  const listed = answer.items.length;
  out.complete = !answer.truncated && answer.totalFound <= listed && answer.incompleteProjects.length === 0 && !(answer.warningsNotListed && answer.warningsNotListed > 0) && answer.verdict === undefined;
  return out;
}

// --- review context ------------------------------------------------------------------------------------------------

export interface ReviewTest {
  testType: string;
  testMethod: string;
  project?: string;
  matchReason?: string;
  /** The test type in the model (by simple name within its project); several when several match. */
  typeIds: string[];
  /** The test methods of that name in those types (overloads all). */
  memberIds: string[];
}

export interface ReviewEntry {
  /** The name as AICB answered it (the answer is ordered by it, not by the request). */
  symbol: string;
  resolvedKind: string;
  risk?: string;
  directUsages: number;
  transitiveImpact: number;
  implementations: { name: string; typeIds: string[] }[];
  tests: ReviewTest[];
  testsTotal: number;
  testsTruncated: boolean;
  invokesTotal?: number;
  dispatchTotal?: number;
  /** Callers credited through an interface or base member (`viaContract.creditedCallers`). */
  viaContractCallers?: number;
  note?: string;
  nearest?: string;
  typeIds: string[];
  memberIds: string[];
  idsFrom: IdSource;
  /** The name stands for several symbols of the model. */
  ambiguous?: true;
  /** The counts are a union over several symbols (types of one simple name, overloads). */
  countsUnion?: true;
}

/** Reads `review_context` (a JSON array) and lays it onto the model; null when it is no array. */
export function readReviewAnswer(value: unknown, names: SymbolNames, options: AskNameOptions = {}): ReviewEntry[] | null {
  if (!Array.isArray(value)) return null;
  const out: ReviewEntry[] = [];
  for (const raw of value) {
    if (!isObject(raw) || out.length >= LIVE_LIST_MAX) continue;
    const symbol = str(raw.symbol);
    if (!symbol) continue;
    const resolvedKind = str(raw.resolvedKind) ?? "unknown";
    const e: ReviewEntry = {
      symbol,
      resolvedKind,
      directUsages: num(raw.directUsages) ?? 0,
      transitiveImpact: num(raw.transitiveImpact) ?? 0,
      implementations: strings(raw.implementations)
        .slice(0, LIVE_LIST_MAX)
        .map((name) => ({ name, typeIds: names.types(name).map((t) => t.id) })),
      tests: [],
      testsTotal: num(raw.coveringTestsTotal) ?? 0,
      testsTruncated: raw.coveringTestsTruncated === true,
      typeIds: [],
      memberIds: [],
      idsFrom: "none",
    };
    if (str(raw.risk)) e.risk = raw.risk as string;
    if (num(raw.invokesTotal) !== undefined) e.invokesTotal = raw.invokesTotal as number;
    if (num(raw.dispatchTotal) !== undefined) e.dispatchTotal = raw.dispatchTotal as number;
    if (isObject(raw.viaContract) && num(raw.viaContract.creditedCallers) !== undefined) e.viaContractCallers = raw.viaContract.creditedCallers as number;
    if (str(raw.note)) e.note = raw.note as string;
    if (str(raw.nearest)) e.nearest = raw.nearest as string;
    for (const t of Array.isArray(raw.coveringTests) ? raw.coveringTests : []) {
      if (!isObject(t) || e.tests.length >= LIVE_LIST_MAX) continue;
      const testType = str(t.testType);
      const testMethod = str(t.testMethod);
      if (!testType || !testMethod) continue;
      const project = str(t.project);
      const types = names.types(testType).filter((x) => !project || names.model.projects.find((p) => p.id === x.project)?.name === project);
      const members = types.flatMap((x) => names.members.of(x.id).filter((m) => m.name === testMethod).map((m) => m.id));
      e.tests.push({ testType, testMethod, ...(project ? { project } : {}), ...(str(t.matchReason) ? { matchReason: t.matchReason as string } : {}), typeIds: types.map((x) => x.id), memberIds: members });
    }
    Object.assign(e, symbolIds(names, raw, symbol, resolvedKind));
    // Several types: the name does not tell which one is meant. Overloads of one type are one entry, unioned.
    const ownerTypes = new Set(e.memberIds.length > 0 ? e.memberIds.map((id) => names.members.byId.get(id)!.type) : e.typeIds);
    if (ownerTypes.size > 1) e.ambiguous = true;
    if (e.memberIds.length > 1 || e.typeIds.length > 1 || unionedByName(names, e, options)) e.countsUnion = true;
    out.push(e);
  }
  return out;
}

/**
 * An entry for one type whose simple name other types share, or one member with overloads: AICB unioned them, unless
 * the name asked narrows it (a parameter list; a qualified type name where the provider answers the declaration).
 */
function unionedByName(names: SymbolNames, e: ReviewEntry, options: AskNameOptions): boolean {
  const id = e.memberIds.length === 1 ? e.memberIds[0]! : e.memberIds.length === 0 && e.typeIds.length === 1 ? e.typeIds[0]! : null;
  if (!id) return false;
  const ask = names.askName(id, {
    ...(options.signatures && e.symbol.includes("(") ? { signatures: true } : {}),
    ...(options.declarations && e.symbol.includes(".") ? { declarations: true } : {}),
  });
  return !!ask && ask.covers.length > 1;
}

// --- find_usages --------------------------------------------------------------------------------------------------

export interface UsageRow {
  /** The user as AICB names it (a type's simple name, a member's qualified signature). */
  name: string;
  /** Solution-relative file and the line where the user is declared (not the reference). */
  file?: string;
  line?: number;
  project?: string;
  typeId?: string;
  memberId?: string;
  placedBy: IdSource;
  /** Only through a doc comment's cref. */
  docCrefOnly?: true;
}

export interface UsagesOnModel {
  symbol: string;
  resolvedKind: string;
  /** The symbol asked about. */
  typeIds: string[];
  memberIds: string[];
  idsFrom: IdSource;
  users: UsageRow[];
  total: number;
  truncated: boolean;
  /**
   * False: AICB did not resolve the name (`not_found`) or sent no list of users. Then `total` is no count: it must not
   * read as "nobody uses it".
   */
  found: boolean;
  note?: string;
  nearest?: string;
}

/** Reads `find_usages` and lays it onto the model: AICB's IDs, else the declaration line of each user. */
export function readUsagesAnswer(value: unknown, names: SymbolNames, index: PlaceIndex): UsagesOnModel | null {
  if (!isObject(value) || !str(value.symbol)) return null;
  const list = isObject(value.usedBy) ? value.usedBy : {};
  const listed = Array.isArray(list.items);
  const users: UsageRow[] = [];
  for (const raw of Array.isArray(list.items) ? list.items : []) {
    if (!isObject(raw) || users.length >= LIVE_LIST_MAX) continue;
    const name = str(raw.name);
    if (!name) continue;
    const u: UsageRow = { name, placedBy: "none" };
    const file = str(raw.file);
    const line = num(raw.line);
    if (file) u.file = file;
    if (line !== undefined) u.line = line;
    if (str(raw.project)) u.project = raw.project as string;
    if (raw.docCrefOnly === true) u.docCrefOnly = true;
    const ids = knownIds(names, raw);
    if (ids) {
      const memberId = ids.memberIds[0];
      if (memberId) {
        u.memberId = memberId;
        u.typeId = names.members.byId.get(memberId)!.type;
      } else u.typeId = ids.typeIds[0]!;
      u.placedBy = "answer";
    } else if (file && line !== undefined) {
      const place = index.placeOf(file, line);
      if (place.typeId) {
        u.typeId = place.typeId;
        if (place.memberId) u.memberId = place.memberId;
        u.placedBy = "model";
      }
    }
    users.push(u);
  }
  const symbol = value.symbol as string;
  const resolvedKind = str(value.resolvedKind) ?? "unknown";
  const out: UsagesOnModel = { symbol, resolvedKind, typeIds: [], memberIds: [], idsFrom: "none", users, total: num(list.totalFound) ?? users.length, truncated: list.truncated === true, found: listed && resolvedKind !== "not_found" };
  Object.assign(out, symbolIds(names, value, symbol, resolvedKind));
  if (str(value.note)) out.note = value.note as string;
  if (str(value.nearest)) out.nearest = value.nearest as string;
  return out;
}

// --- change set verdict ----------------------------------------------------------------------------------------------

export const CHANGE_SET_RESULTS = ["pass", "warn", "block"] as const;
export type ChangeSetResult = (typeof CHANGE_SET_RESULTS)[number];

export interface IntroducedFinding {
  /** The producer's rule, e.g. "quality-complexity-hotspots". */
  rule: string;
  detail: string;
  severity: string;
  typeName?: string;
  memberName?: string;
  typeId?: string;
  memberId?: string;
  /**
   * `answer`: AICB named the IDs. `model`: the names name one symbol of the model. `new`: no type of the model has the
   * name (a type the change adds, e.g. a part of a split). `ambiguous`: several do (`candidates`). `none`: no locator.
   */
  placedBy: "answer" | "model" | "new" | "ambiguous" | "none";
  candidates?: string[];
  /**
   * An "unused" finding on a name the change set gave a declaration without rewriting its uses (a renamed symbol, a new
   * type of a split): it follows from the change set's limit, not from the proposal. Measured on ColorMixer: a type
   * rename and a split each introduce `design-unused-type` for the new name.
   */
  declarationOnly?: true;
}

/** A compile error the change set would introduce (`compile: true`, AICB 0.5.530.225). */
export interface IntroducedCompileError {
  id: string;
  message: string;
  project?: string;
  /** The file as AICB names it, and the line in the file as the change set would leave it. */
  file?: string;
  line?: number;
}

/** What the compile of the change set said (`compile: true`): before and after, affected and dependent projects. */
export interface ChangeSetCompile {
  projectsCompiled: number;
  errorsBefore: number;
  introducedCount: number;
  /** At most 30 from AICB; `introducedCount` counts all. */
  introduced: IntroducedCompileError[];
}

export interface ChangeSetVerdict {
  /** Present when the provider compiled the change set. Absent: only the findings were judged. */
  compile?: ChangeSetCompile;
  /** pass, warn or block; `other` for a word this reader does not know (kept in `resultText`). */
  result: ChangeSetResult | "other";
  resultText: string;
  reason?: string;
  policy?: string;
  introduced: IntroducedFinding[];
}

/**
 * Reads `evaluate_change_set`; null when the answer has no result. `newTypes`: simple names of types the change set
 * adds (`ProposalChangeSet.newTypes`); `declarationOnlyNames`: names it declared without rewriting their uses
 * (`ProposalChangeSet.declarationOnlyNames`).
 */
export function readChangeSetAnswer(value: unknown, names: SymbolNames, newTypes: readonly string[] = [], declarationOnlyNames: readonly string[] = []): ChangeSetVerdict | null {
  if (!isObject(value) || !str(value.result)) return null;
  const text = value.result as string;
  const result = (CHANGE_SET_RESULTS as readonly string[]).includes(text) ? (text as ChangeSetResult) : "other";
  const out: ChangeSetVerdict = { result, resultText: text, introduced: [] };
  if (str(value.reason)) out.reason = value.reason as string;
  if (str(value.policy)) out.policy = value.policy as string;
  if (isObject(value.compile) && num(value.compile.introducedCount) !== undefined) {
    const c = value.compile;
    const introduced: IntroducedCompileError[] = [];
    for (const raw of Array.isArray(c.introduced) ? c.introduced : []) {
      if (!isObject(raw) || introduced.length >= LIVE_LIST_MAX) continue;
      const e: IntroducedCompileError = { id: str(raw.id) ?? "", message: str(raw.message) ?? "" };
      if (str(raw.project)) e.project = raw.project as string;
      if (str(raw.file)) e.file = raw.file as string;
      if (num(raw.line) !== undefined && (raw.line as number) >= 1) e.line = raw.line as number;
      introduced.push(e);
    }
    out.compile = { projectsCompiled: num(c.projectsCompiled) ?? 0, errorsBefore: num(c.errorsBefore) ?? 0, introducedCount: num(c.introducedCount)!, introduced };
  }
  for (const raw of Array.isArray(value.introduced) ? value.introduced : []) {
    if (!isObject(raw) || out.introduced.length >= LIVE_LIST_MAX) continue;
    const f: IntroducedFinding = { rule: str(raw.id) ?? "", detail: str(raw.detail) ?? "", severity: str(raw.severity) ?? "", placedBy: "none" };
    const loc = isObject(raw.locator) ? raw.locator : null;
    if (loc) {
      if (str(loc.typeName)) f.typeName = loc.typeName as string;
      if (str(loc.memberName)) f.memberName = loc.memberName as string;
      const ids = knownIds(names, loc);
      if (ids) {
        if (ids.memberIds[0]) {
          f.memberId = ids.memberIds[0];
          f.typeId = names.members.byId.get(f.memberId)!.type;
        } else f.typeId = ids.typeIds[0]!;
        f.placedBy = "answer";
      } else if (f.typeName) {
        const types = names.types(f.typeName);
        if (types.length === 0 || newTypes.includes(simpleTypeName(f.typeName))) f.placedBy = "new";
        else if (types.length > 1) {
          f.placedBy = "ambiguous";
          f.candidates = types.map((t) => t.id);
        } else {
          f.typeId = types[0]!.id;
          f.placedBy = "model";
          if (f.memberName) {
            const ms = names.members.of(f.typeId).filter((m) => m.name === f.memberName);
            if (ms.length === 1) f.memberId = ms[0]!.id;
            else if (ms.length > 1) f.candidates = ms.map((m) => m.id);
          }
        }
      }
    }
    const named = [f.memberName, f.typeName].filter((n): n is string => !!n).map(simpleTypeName);
    if (/unused/i.test(f.rule) && named.some((n) => declarationOnlyNames.includes(n))) f.declarationOnly = true;
    out.introduced.push(f);
  }
  return out;
}

// --- explain_symbol ------------------------------------------------------------------------------------------------

/** Bytes of a character in UTF-8. */
const utf8Bytes = (code: number) => (code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4);

/** Bytes of a text in UTF-8. */
export function utf8Length(text: string): number {
  let n = 0;
  for (const ch of text) n += utf8Bytes(ch.codePointAt(0)!);
  return n;
}

/** Cuts a text to at most `maxBytes` bytes of UTF-8 at a line end, saying so in a last line. */
export function clipText(text: string, maxBytes: number): { text: string; bytes: number; clipped: boolean } {
  const bytes = utf8Length(text);
  if (bytes <= maxBytes) return { text, bytes, clipped: false };
  const note = `\n\n(cut at ${maxBytes} of ${bytes} bytes)`;
  const room = Math.max(0, maxBytes - utf8Length(note));
  let used = 0;
  let end = 0;
  for (const ch of text) {
    const b = utf8Bytes(ch.codePointAt(0)!);
    if (used + b > room) break;
    used += b;
    end += ch.length;
  }
  let cut = text.slice(0, end);
  // The broken last line goes.
  const nl = cut.lastIndexOf("\n");
  if (nl > 0) cut = cut.slice(0, nl);
  return { text: cut + note, bytes, clipped: true };
}

