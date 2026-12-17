/**
 * The facts of AICB up to 0.5.530.209 on the card of a building and in the code panel: the
 * store builds `TypeDetails` from structure and use; this adds what the provider says beside it, read by the readers of
 * `core/src/model-facts.ts`:
 *
 * - the documentation summary and the semantics (domain, responsibility, context; "none" where stated on purpose);
 * - why the type is used, as the chain of `reachedVia` to the nearest root (`witnessChain`);
 * - how tests reach its methods, with the methods the analysis did not judge apart;
 * - signs in the code (`[Obsolete]`, TODO, HACK, FIXME, UNDONE) on the type and its members;
 * - generated code, the markup file of a view, the kind of entry of a root;
 * - per member: the declaration as written, its summary, cognitive complexity, test reach, what it overrides or
 *   implements and what overrides or implements it.
 *
 * Every field is left out when the model does not carry it: the card of an older model stays exactly as it was. The
 * lookups are built once per model (a `WeakMap`), not per request.
 */

import {
  livesWithItsType,
  MEMBER_KIN_MAX,
  nativeKindOf,
  normalizeEdgeKind,
  readEntry,
  readMemberTestReach,
  readReachedVia,
  readSigns,
  readSummary,
  readReturnsSemantic,
  readTypeTestReach,
  securityLens,
  semanticsOf,
  testsOf,
  witnessChain,
  type Arc,
  type CodeSignEntry,
  type CodeSignsOfType,
  type Entrance,
  type EntranceInfo,
  type NodeTestsInfo,
  type Member,
  type MemberDetailFacts,
  type MemberRef,
  type Model,
  type Sign,
  type TypeDetails,
  type TypeNode,
  type WhyUsed,
  type WhyUsedStep,
} from "@codecivitas/core";

interface FactsIndex {
  types: Map<string, TypeNode>;
  members: Map<string, Member>;
  /** Members that override a member, and members that implement one, per member ID. */
  overriddenBy: Map<string, string[]>;
  implementedBy: Map<string, string[]>;
  /** The model carries steps of why it is used (`reachedVia`) at all. */
  reachedVia: boolean;
  /** The model says how tests reach its methods (`analyses.tests`, or any `testReach`). */
  tests: boolean;
  testProjects: Set<string>;
  /** Project names by ID. */
  projects: Map<string, string>;
  /** The model carries the tests per building (`analyses.testedBy`). */
  testedBy: boolean;
  /** The model carries the kinds of methods by name (`analyses.returnsSemantic`). */
  kinds: boolean;
  /** Entrances from outside per member ID (`securityLens`); empty when the model cannot tell an entrance. */
  entrances: Map<string, Entrance>;
}

const indexes = new WeakMap<Model, FactsIndex>();

function indexOf(model: Model): FactsIndex {
  let index = indexes.get(model);
  if (index) return index;
  const types = new Map<string, TypeNode>();
  const members = new Map<string, Member>();
  const overriddenBy = new Map<string, string[]>();
  const implementedBy = new Map<string, string[]>();
  let reachedVia = false;
  let tests = model.analyses?.tests !== undefined;
  for (const t of model.types) {
    types.set(t.id, t);
    if (!reachedVia && t.reachedVia !== undefined) reachedVia = readReachedVia(t.reachedVia) !== null;
  }
  const push = (map: Map<string, string[]>, key: string, id: string) => {
    const list = map.get(key);
    if (list) list.push(id);
    else map.set(key, [id]);
  };
  for (const m of model.members ?? []) {
    if (!members.has(m.id)) members.set(m.id, m);
    if (!reachedVia && m.reachedVia !== undefined) reachedVia = readReachedVia(m.reachedVia) !== null;
    if (!tests && m.testReach !== undefined) tests = true;
    for (const target of overridesOf(m)) push(overriddenBy, target, m.id);
    if (Array.isArray(m.implements)) for (const target of m.implements) if (typeof target === "string" && target !== "") push(implementedBy, target, m.id);
  }
  const testProjects = new Set(model.projects.filter((p) => p.isTest || p.outputKind === "test").map((p) => p.id));
  const projects = new Map(model.projects.map((p) => [p.id, p.name] as const));
  const testedBy = typeof model.analyses?.testedBy === "object" && model.analyses.testedBy !== null;
  const kinds = model.analyses?.returnsSemantic !== undefined && model.analyses.returnsSemantic !== null;
  const entrances = new Map((securityLens(model)?.entrances ?? []).map((e) => [e.member, e] as const));
  index = { types, members, overriddenBy, implementedBy, reachedVia, tests, testProjects, projects, testedBy, kinds, entrances };
  indexes.set(model, index);
  return index;
}

function overridesOf(m: Pick<Member, "overrides">): string[] {
  if (typeof m.overrides === "string") return m.overrides === "" ? [] : [m.overrides];
  if (Array.isArray(m.overrides)) return m.overrides.filter((id): id is string => typeof id === "string" && id !== "");
  return [];
}

/** The details of a type with what the model says beside structure and use; the same object when it says nothing. */
export function withTypeFacts(details: TypeDetails, model: Model): TypeDetails {
  const index = indexOf(model);
  const t = index.types.get(details.id);
  if (!t) return details;
  const out: TypeDetails = { ...details };
  const summary = readSummary(t.summary);
  if (summary) out.summary = summary;
  const axes = semanticsOf(t);
  const semantics: NonNullable<TypeDetails["semantics"]> = {};
  for (const axis of ["domain", "responsibility", "context"] as const) {
    const v = axes[axis];
    if (v !== null) semantics[axis] = v;
  }
  if (Object.keys(semantics).length > 0) out.semantics = semantics;
  if (t.roleExplicitlyNone === true && !t.role) out.roleNone = true;
  const why = whyUsedOf(index, t);
  if (why) out.whyUsed = why;
  const reach = testReachOf(index, t);
  if (reach) out.testReach = reach;
  const signs = signsOf(index, t);
  if (signs.length > 0) out.signs = signs;
  const generated = generatedOf(t, model.analyses?.generated !== undefined);
  if (generated) out.generated = generated;
  if (typeof t.markupFile === "string" && t.markupFile !== "") out.markupFile = t.markupFile;
  const entry = t.usage?.state === "root" ? readEntry(t.usage) : null;
  if (entry) out.entry = entry;
  if (index.testedBy) {
    out.testsKnown = true;
    const tests = testsInfoOf(t);
    if (tests) out.tests = tests;
  }
  out.members = details.members.map((m) => {
    const facts = memberFactsOf(index, m.id);
    return facts ? { ...m, ...facts } : m;
  });
  return out;
}

// ---------------------------------------------------------------------------------------------
// Why used

function stepOf(index: FactsIndex, id: string, via: string | undefined): WhyUsedStep {
  const t = index.types.get(id);
  if (t) return { id, name: t.name, type: id, ...(via ? { via } : {}) };
  const m = index.members.get(id);
  const owner = m ? index.types.get(m.type) : undefined;
  return { id, name: m ? `${owner?.name ?? "?"}.${m.name}` : id, type: m?.type ?? id, member: true, ...(via ? { via } : {}) };
}

/**
 * The chain of `reachedVia` from the type to its root. Absent from a model without `reachedVia` (a root of such a model
 * says nothing new here), and where the chain says nothing: a type that is not reached and no root.
 */
function whyUsedOf(index: FactsIndex, t: TypeNode): WhyUsed | null {
  if (!index.reachedVia) return null;
  const nodeOf = (id: string) => index.types.get(id) ?? index.members.get(id);
  const chain = witnessChain(nodeOf, t.id);
  if (!chain) return null;
  if (chain.end === "unknown" && chain.steps.length <= 1) return null;
  const out: WhyUsed = { end: chain.end, steps: chain.steps.map((s) => stepOf(index, s.id, s.via?.kind)) };
  if (chain.end === "root") {
    if (chain.rootKind) out.rootKind = chain.rootKind;
    const last = nodeOf(chain.steps[chain.steps.length - 1]!.id);
    const entry = last?.usage?.state === "root" ? readEntry(last.usage) : null;
    if (entry) out.entry = entry;
  }
  if (chain.end === "user" && chain.user) {
    out.user = chain.user;
    const holder = topLevelTypeOf(index, chain.user);
    if (holder) out.userType = { id: holder.id, name: holder.name };
  }
  return out;
}

/** A user AICB names for top-level statements: "Project/Program.cs (top-level)". */
const TOP_LEVEL_USER = /^(.*) \(top-level\)$/;

/**
 * The type that stands for the top-level statements a user names (AICB writes `{kind:"user"}` there): a root whose
 * entry is `topLevel` and one of whose files is the file of the user (the same path, or the same project folder and
 * file name). Null when the model has none, or more than one fits.
 */
function topLevelTypeOf(index: FactsIndex, user: string): TypeNode | null {
  const match = TOP_LEVEL_USER.exec(user);
  if (!match) return null;
  const path = match[1]!.replace(/\\/g, "/");
  const name = path.split("/").pop()!;
  const project = path.includes("/") ? path.split("/")[0]! : null;
  let found: TypeNode | null = null;
  let count = 0;
  for (const t of topLevelTypes(index)) {
    const files = t.files.map((f) => f.path.replace(/\\/g, "/"));
    if (files.includes(path)) return t;
    const projectName = index.projects.get(t.project);
    if (files.some((f) => f.split("/").pop() === name) && (project === null || projectName === project)) {
      found = t;
      count++;
    }
  }
  return count === 1 ? found : null;
}

const topLevelOf = new WeakMap<FactsIndex, TypeNode[]>();

function topLevelTypes(index: FactsIndex): TypeNode[] {
  let list = topLevelOf.get(index);
  if (!list) {
    list = [...index.types.values()].filter((t) => t.usage?.state === "root" && readEntry(t.usage)?.kind === "topLevel");
    topLevelOf.set(index, list);
  }
  return list;
}

// ---------------------------------------------------------------------------------------------
// Test reach

/** The judged methods per state, and the methods with a body that were not judged. */
function testReachOf(index: FactsIndex, t: TypeNode): (NonNullable<TypeDetails["testReach"]>) | null {
  if (!index.tests || t.generated || index.testProjects.has(t.project)) return null;
  const stated = readTypeTestReach(t.testReach);
  let notJudged = 0;
  // Only methods with a body are judged; a method whose complexity is measured has one.
  for (const m of membersOfType(index, t.id)) if (m.kind === "method" && typeof m.complexity === "number" && !readMemberTestReach(m.testReach)) notJudged++;
  if (!stated && notJudged === 0) return null;
  const out = stated ? { ...stated } : { direct: 0, indirect: 0, none: 0, unknown: 0 };
  return notJudged > 0 ? { ...out, notJudged } : out;
}

const membersByType = new WeakMap<FactsIndex, Map<string, Member[]>>();

function membersOfType(index: FactsIndex, type: string): Member[] {
  let map = membersByType.get(index);
  if (!map) {
    map = new Map();
    for (const m of index.members.values()) {
      const list = map.get(m.type);
      if (list) list.push(m);
      else map.set(m.type, [m]);
    }
    membersByType.set(index, map);
  }
  return map.get(type) ?? [];
}

// ---------------------------------------------------------------------------------------------
// Signs

function entryOfSign(s: Sign, member?: Member): CodeSignEntry {
  const out: CodeSignEntry = { kind: s.kind };
  if (s.via !== undefined) out.via = s.via;
  if (s.text !== undefined) out.text = s.text;
  if (s.error) out.error = true;
  if (member) {
    out.member = member.id;
    out.memberName = member.name;
  }
  const file = s.file ?? (member && member.file !== null ? member.file : undefined);
  if (file !== undefined) out.file = file;
  const line = s.line ?? member?.start;
  if (line !== undefined) out.line = line;
  return out;
}

function signsOf(index: FactsIndex, t: TypeNode): CodeSignEntry[] {
  const own = readSigns(t.notes).map((s) => entryOfSign(s));
  const ofMembers: CodeSignEntry[] = [];
  for (const m of membersOfType(index, t.id)) for (const s of readSigns(m.notes)) ofMembers.push(entryOfSign(s, m));
  ofMembers.sort((a, b) => (a.file ?? Infinity) - (b.file ?? Infinity) || (a.line ?? Infinity) - (b.line ?? Infinity));
  return [...own, ...ofMembers];
}

const signsOfModel = new WeakMap<Model, CodeSignsOfType[]>();

/** Per type that carries any: the strongest obsolete and the number of task comments, of the type and its members. */
export function codeSignsOf(model: Model): CodeSignsOfType[] {
  const known = signsOfModel.get(model);
  if (known) return known;
  const byType = new Map<string, CodeSignsOfType>();
  const keywords = new Map<string, Map<string, number>>();
  const add = (type: string, notes: Member["notes"]) => {
    for (const s of readSigns(notes)) {
      let entry = byType.get(type);
      if (!entry) byType.set(type, (entry = { id: type }));
      if (s.kind === "task") {
        entry.tasks = (entry.tasks ?? 0) + 1;
        const word = s.via ?? "TODO";
        let counts = keywords.get(type);
        if (!counts) keywords.set(type, (counts = new Map()));
        counts.set(word, (counts.get(word) ?? 0) + 1);
      } else entry.obsolete = s.error || entry.obsolete === "error" ? "error" : "warning";
    }
  };
  for (const t of model.types) if (t.notes) add(t.id, t.notes);
  // Part of the type machine-written, the type itself not: panels on its top storey only.
  for (const t of model.types) {
    if (t.generated === true) continue;
    const files = t.files.some((f) => f.generated === true);
    const parts = Array.isArray(t.generatedParts) && t.generatedParts.some((p) => typeof p === "string" && p !== "");
    if (!files && !parts) continue;
    let entry = byType.get(t.id);
    if (!entry) byType.set(t.id, (entry = { id: t.id }));
    entry.generated = parts ? "parts" : "files";
  }
  for (const m of model.members ?? []) if (m.notes) add(m.type, m.notes);
  for (const [type, counts] of keywords) {
    const top = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    if (top) byType.get(type)!.task = top[0];
  }
  const out = [...byType.values()];
  signsOfModel.set(model, out);
  return out;
}

// ---------------------------------------------------------------------------------------------
// Generated code

function generatedOf(t: TypeNode, known: boolean): TypeDetails["generated"] | null {
  const out: NonNullable<TypeDetails["generated"]> = {};
  // The whole type only where the model says what generated code it has: the card of an older model stays.
  if (t.generated === true && known) out.whole = true;
  const files = t.files.flatMap((f, i) => (f.generated === true ? [i] : []));
  if (files.length > 0) out.files = files;
  const parts = Array.isArray(t.generatedParts) ? t.generatedParts.filter((p): p is string => typeof p === "string" && p !== "") : [];
  if (parts.length > 0) out.parts = parts;
  return Object.keys(out).length > 0 ? out : null;
}

// ---------------------------------------------------------------------------------------------
// Members

function refOf(index: FactsIndex, id: string): MemberRef | null {
  const m = index.members.get(id);
  if (!m) return null;
  return { id, type: m.type, owner: index.types.get(m.type)?.name ?? "", name: m.name, kind: m.kind, ...nativeKindOf(m) };
}

function refsOf(index: FactsIndex, ids: readonly string[]): MemberRef[] {
  return ids.map((id) => refOf(index, id)).filter((r): r is MemberRef => r !== null);
}

function memberFactsOf(index: FactsIndex, id: string): MemberDetailFacts | null {
  const m = index.members.get(id);
  if (!m) return null;
  const out: MemberDetailFacts = {};
  if (typeof m.signature === "string" && m.signature.trim() !== "") out.signature = m.signature.trim();
  const summary = readSummary(m.summary);
  if (summary) out.summary = summary;
  if (typeof m.cognitive === "number" && Number.isFinite(m.cognitive) && m.cognitive >= 0) out.cognitive = m.cognitive;
  const reach = readMemberTestReach(m.testReach);
  if (reach) out.testReach = reach;
  const overrides = refsOf(index, overridesOf(m));
  if (overrides.length > 0) out.overrides = overrides;
  const implementsIds = Array.isArray(m.implements) ? [...new Set(m.implements.filter((x): x is string => typeof x === "string" && x !== ""))] : [];
  const implemented = refsOf(index, implementsIds);
  if (implemented.length > 0) out.implements = implemented;
  const by = index.overriddenBy.get(id) ?? [];
  const impl = index.implementedBy.get(id) ?? [];
  if (by.length > 0) out.overriddenBy = refsOf(index, by.slice(0, MEMBER_KIN_MAX));
  if (impl.length > 0) out.implementedBy = refsOf(index, impl.slice(0, MEMBER_KIN_MAX));
  const more = Math.max(0, by.length - MEMBER_KIN_MAX) + Math.max(0, impl.length - MEMBER_KIN_MAX);
  if (more > 0) out.kinMore = more;
  const signs = readSigns(m.notes);
  if (signs.length > 0) {
    const s: NonNullable<MemberDetailFacts["signs"]> = {};
    for (const x of signs) {
      if (x.kind === "task") s.tasks = (s.tasks ?? 0) + 1;
      else s.obsolete = x.error || s.obsolete === "error" ? "error" : "warning";
    }
    out.signs = s;
  }
  if (livesWithItsType(m)) out.livesWithType = true;
  // The kind by name (not in test projects, as `methodKinds`), the tests, the entrance.
  if (index.kinds && m.kind === "method" && m.implicit !== true && !index.testProjects.has(index.types.get(m.type)?.project ?? "")) {
    const kind = readReturnsSemantic(m.returnsSemantic);
    if (kind !== null) out.returnsSemantic = kind;
  }
  if (index.testedBy) {
    const tests = testsInfoOf(m);
    if (tests) out.tests = tests;
  }
  const entrance = index.entrances.get(id);
  if (entrance) out.entrance = entranceInfoOf(entrance);
  return Object.keys(out).length > 0 ? out : null;
}

/** The tests of a type or member for the card; null when none is listed. */
function testsInfoOf(node: { testedBy?: unknown; testedByTotal?: unknown; testedByTypes?: unknown; testedByTypesTotal?: unknown }): NodeTestsInfo | null {
  const n = testsOf(node);
  if (!n) return null;
  const out: NodeTestsInfo = { tests: n.tests.map((x) => ({ testType: x.testType, testMethod: x.testMethod, reason: x.reason })), total: n.total };
  if (n.types) out.types = n.types.map((x) => ({ testType: x.testType, methods: x.methods }));
  if (n.typesTotal !== undefined) out.typesTotal = n.typesTotal;
  return out;
}

function entranceInfoOf(e: Entrance): EntranceInfo {
  const out: EntranceInfo = { access: e.access, by: e.by, verbs: e.verbs };
  if (e.from) out.from = e.from;
  if (e.route !== undefined) out.route = e.route;
  // With the HTTP routes read (AICB 0.5.530.215): where the access is stated, and every route.
  if (e.statedAt) out.statedAt = e.statedAt;
  if (e.routes && e.routes.length > 0) out.routes = e.routes;
  return out;
}

// ---------------------------------------------------------------------------------------------
// Why a relation is uncertain

const REASON_WORD = /^[a-z][a-zA-Z0-9]*$/;
const reasonsOf = new WeakMap<Model, Map<string, string>>();

/**
 * The arcs with `uncertainReason` where an uncertain arc joins two types whose relation of that kind names one
 * (`edges[].uncertainReason`). The same list when the model names none; arcs between districts or cities stay as they are.
 */
export function withUncertainReasons(arcs: Arc[], model: Model): Arc[] {
  let reasons = reasonsOf.get(model);
  if (!reasons) {
    reasons = new Map();
    for (const e of model.edges) if (e.uncertain && typeof e.uncertainReason === "string" && REASON_WORD.test(e.uncertainReason)) reasons.set(`${e.from}\n${e.to}\n${normalizeEdgeKind(e.kind)}`, e.uncertainReason);
    reasonsOf.set(model, reasons);
  }
  if (reasons.size === 0) return arcs;
  const known = reasons;
  return arcs.map((a) => {
    const reason = a.uncertain ? known.get(`${a.from}\n${a.to}\n${a.kind}`) : undefined;
    return reason ? { ...a, uncertainReason: reason } : a;
  });
}
