/**
 * Readers for the facts a provider adds beside structure and use (AICB up to 0.5.530.209, all within `codecivitas.model/0.1`):
 * why a node is used (`reachedVia`), how tests reach it (`testReach`), fingerprints (`hash`, `bodyHash`,
 * `source.files`), signs in the code (`obsolete`, `task` notes), the kind of an entry (`usage.entry`), member facts
 * (`enumMember`, `implicit`, `primary`, `overrides`, `implements`, `signature`) and relations only a documentation
 * cref makes (`docCrefOnly`). AICB 0.5.530.210 and .211: the domain map (`domainRules`), files
 * outside the solution (`external`), dependency cycles, the kind of a method (`returnsSemantic`), attributes and
 * authorization, and the tests that reach a node (`testedBy`). AICB 0.5.530.215: `modelEvidence`
 * counts effects, lifecycles, injection, insights and routes; their readers live in `effects.ts`, `lifecycle.ts`,
 * `injection.ts`, `insights.ts` and `routes.ts`.
 *
 * The reader rules are those of every other reader of the model:
 * - absent means not known, never "none" or 0;
 * - a value of the wrong type or an unknown state is foreign data and is dropped (the field reads as absent);
 * - unknown kinds of a step or an entry are kept as written where they only name something (they are shown, never
 *   counted as a known kind).
 * Pure functions; the model is never changed (`withoutDocRefs` returns a copy).
 */

import {
  DIAGNOSTICS_VERDICTS,
  VULNERABILITY_SEVERITIES,
  AUTHORIZATION_EFFECTS,
  AUTHORIZATION_SOURCES,
  ORIGINS,
  RETURNS_SEMANTICS,
  SEMANTIC_AXES,
  ENTRY_KINDS,
  REACHED_VIA_KINDS,
  SIGN_KINDS,
  TEST_REACH_STATES,
  type Classified,
  type CodeAttribute,
  type DiagnosticCounts,
  type DiagnosticItem,
  type StaleRestore,
  type DiagnosticsFile,
  type DiagnosticsVerdict,
  type NarrowedAudit,
  type PackageAudit,
  type RefactorItem,
  type Vulnerability,
  type VulnerabilitySeverity,
  type CodeNote,
  type DependencyCycle,
  type DomainRule,
  type KnownReturnsSemantic,
  type MemberAuthorization,
  type TestedBy,
  type TestedByType,
  type TypeNode,
  type SemanticAxis,
  type Edge,
  type KnownEntryKind,
  type KnownSignKind,
  type Member,
  type MemberTestReach,
  type Model,
  type NoteForm,
  type ReachedVia,
  type TestReachState,
  type TypeTestReach,
  type Usage,
  type UsageEntry,
} from "./model.js";
import { effectsLens } from "./effects.js";
import { injectionLens } from "./injection.js";
import { insightsLens } from "./insights.js";
import { lifecycleLens } from "./lifecycle.js";
import { routesLens } from "./routes.js";

const isObject =(v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string" && v !== "";
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
/** A kind or a state as the provider spells them: a lower-case word in camel case. */
const WORD = /^[a-z][a-zA-Z0-9]*$/;
const known = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === "string" && (list as readonly string[]).includes(v);

// ---------------------------------------------------------------------------------------------
// Why used: reachedVia and the chain to the root

/** `reachedVia` of a node as written, or null when it is absent or foreign. A step names `from` or `user`, or both. */
export function readReachedVia(raw: unknown): ReachedVia | null {
  if (!isObject(raw) || typeof raw.kind !== "string" || !WORD.test(raw.kind)) return null;
  const out: ReachedVia = { kind: raw.kind };
  if (isText(raw.from)) out.from = raw.from;
  if (isText(raw.user)) out.user = raw.user;
  if (isText(raw.root)) out.root = raw.root;
  if (typeof raw.userForm === "string" && WORD.test(raw.userForm)) out.userForm = raw.userForm;
  if (isText(raw.userNode)) out.userNode = raw.userNode;
  if (out.from === undefined && out.user === undefined && out.root === undefined && out.userNode === undefined) return null;
  return out;
}

/** True for a kind of step this reader knows (`REACHED_VIA_KINDS`). */
export const isKnownReachedViaKind = (kind: string): boolean => known(REACHED_VIA_KINDS, kind);

/** One step of a chain: the node, and how it was reached (null at the root or where nothing more is known). */
export interface WitnessStep {
  id: string;
  via: ReachedVia | null;
}

/**
 * How a chain ends: `root` at a node that is a root itself (`rootKind` its kind, or the root kind a type reached
 * through a root member names), `user` at a user that is no node (`user`), `unknown` at a node without `reachedVia`
 * (not reached, or not judged), `broken` where `from` names no node of the model, `cycle` where it comes back to a
 * node of the chain, `limit` after `maxSteps` steps.
 */
export type WitnessEnd = "root" | "user" | "unknown" | "broken" | "cycle" | "limit";

export interface WitnessChain {
  /** From the node asked for to the last node reached; the first entry is the node itself. */
  steps: WitnessStep[];
  end: WitnessEnd;
  rootKind?: string;
  user?: string;
}

/** What the chain needs of a node. */
export interface WitnessNode {
  reachedVia?: unknown;
  usage?: unknown;
}

/** Steps a chain follows at most by default: far more than a real chain (the nearest root, breadth first). */
export const WITNESS_STEPS_MAX = 64;

/**
 * Follows `reachedVia.from` (or the `userNode` of an accessor) from a node to the nearest root, with a guard against cycles and a limit of steps. `nodeOf`
 * looks up a type or member ID (`witnessIndex` builds one). Null when the node is not known.
 */
export function witnessChain(nodeOf: (id: string) => WitnessNode | undefined, id: string, maxSteps: number = WITNESS_STEPS_MAX): WitnessChain | null {
  let node = nodeOf(id);
  if (!node) return null;
  const steps: WitnessStep[] = [];
  const seen = new Set<string>();
  let current = id;
  for (;;) {
    seen.add(current);
    const rootKind = rootKindOfUsage(node.usage);
    const via = readReachedVia(node.reachedVia);
    if (rootKind !== null) {
      steps.push({ id: current, via: null });
      return { steps, end: "root", rootKind };
    }
    steps.push({ id: current, via });
    if (!via) return { steps, end: "unknown" };
    // A user that is an accessor names the member it belongs to (AICB 0.5.530.212): the chain goes on there.
    const onward = via.from ?? (via.userNode !== undefined && nodeOf(via.userNode) ? via.userNode : undefined);
    if (onward === undefined) {
      if (via.root !== undefined) return { steps, end: "root", rootKind: via.root };
      return { steps, end: "user", user: via.user ?? via.userNode ?? "" };
    }
    if (seen.has(onward)) return { steps, end: "cycle" };
    if (steps.length > maxSteps) return { steps, end: "limit" };
    const next = nodeOf(onward);
    if (!next) {
      // A type reached through one of its members that is a root names that member's root kind as well.
      if (via.root !== undefined) return { steps, end: "root", rootKind: via.root };
      return { steps, end: "broken" };
    }
    current = onward;
    node = next;
  }
}

function rootKindOfUsage(usage: unknown): string | null {
  if (!isObject(usage) || usage.state !== "root") return null;
  return typeof usage.root === "string" ? usage.root : "";
}

/** Types and members by ID, for `witnessChain`. */
export function witnessIndex(model: Pick<Model, "types" | "members">): (id: string) => WitnessNode | undefined {
  const index = new Map<string, WitnessNode>();
  for (const t of model.types) index.set(t.id, t);
  for (const m of model.members ?? []) if (!index.has(m.id)) index.set(m.id, m);
  return (id) => index.get(id);
}

/** Nodes (types and members) that carry a readable `reachedVia`. */
export function countReachedVia(model: Pick<Model, "types" | "members">): number {
  let n = 0;
  for (const t of model.types) if (readReachedVia(t.reachedVia)) n++;
  for (const m of model.members ?? []) if (readReachedVia(m.reachedVia)) n++;
  return n;
}

// ---------------------------------------------------------------------------------------------
// Test reach

/** `testReach` of a member, or null when absent or foreign (an unknown state reads as not judged). */
export function readMemberTestReach(raw: unknown): (MemberTestReach & { state: TestReachState }) | null {
  if (!isObject(raw) || !known(TEST_REACH_STATES, raw.state)) return null;
  const out: MemberTestReach & { state: TestReachState } = { state: raw.state };
  if (isCount(raw.depth)) out.depth = raw.depth;
  if (raw.viaDispatch === true) out.viaDispatch = true;
  if (Array.isArray(raw.why)) {
    const why = raw.why.filter((w): w is string => isText(w));
    if (why.length > 0) out.why = why;
  }
  return out;
}

/** `testReach` of a type (judged members per state), or null when absent or any count is not a count. */
export function readTypeTestReach(raw: unknown): TypeTestReach | null {
  if (!isObject(raw)) return null;
  const { direct, indirect, none, unknown } = raw;
  if (!isCount(direct) || !isCount(indirect) || !isCount(none) || !isCount(unknown)) return null;
  return { direct, indirect, none, unknown };
}

/** Judged members per state over the whole model, from the members (null: none is judged, or no members). */
export function testReachTally(model: Pick<Model, "members">): (Record<TestReachState, number> & { judged: number }) | null {
  const out = { direct: 0, indirect: 0, none: 0, unknown: 0, judged: 0 };
  for (const m of model.members ?? []) {
    const r = readMemberTestReach(m.testReach);
    if (!r) continue;
    out[r.state]++;
    out.judged++;
  }
  return out.judged > 0 ? out : null;
}

// ---------------------------------------------------------------------------------------------
// Fingerprints

/** A fingerprint: lower-case hex (AICB: 16 digits of a SHA-256). Anything else is foreign. */
const HASH = /^[0-9a-f]{8,128}$/;

export function readHash(raw: unknown): string | null {
  return typeof raw === "string" && HASH.test(raw) ? raw : null;
}

/** Fingerprints of the source files per path (`source.files`); empty when the model has none. */
export function fileFingerprints(model: Pick<Model, "source">): Map<string, string> {
  const out = new Map<string, string>();
  const files = (model.source as { files?: unknown }).files;
  if (!Array.isArray(files)) return out;
  for (const f of files) {
    if (!isObject(f) || !isText(f.path)) continue;
    const hash = readHash(f.hash);
    if (hash) out.set(f.path, hash);
  }
  return out;
}

/** The version of the fingerprints, or null without them. Hashes compare only between models of the same version. */
export function fingerprintsVersion(model: Pick<Model, "analyses">): number | null {
  const v = model.analyses?.fingerprints?.version;
  return isCount(v) && v > 0 ? v : null;
}

/** Can the fingerprints of two models be compared? Both carry them, in the same version. */
export function fingerprintsComparable(a: Pick<Model, "analyses">, b: Pick<Model, "analyses">): boolean {
  const va = fingerprintsVersion(a);
  return va !== null && va === fingerprintsVersion(b);
}

/**
 * How a member changed between two models by its fingerprints: `same`, `renamed` (the declaration moved, the body did
 * not: renamed or re-signed), `changed`, or null when it cannot be told (a hash missing on either side, or the
 * fingerprints of the models are not comparable; the caller checks `fingerprintsComparable`).
 */
export function memberChange(before: Pick<Member, "hash" | "bodyHash">, after: Pick<Member, "hash" | "bodyHash">): "same" | "renamed" | "changed" | null {
  const h0 = readHash(before.hash);
  const h1 = readHash(after.hash);
  if (!h0 || !h1) return null;
  if (h0 === h1) return "same";
  const b0 = readHash(before.bodyHash);
  const b1 = readHash(after.bodyHash);
  return b0 && b1 && b0 === b1 ? "renamed" : "changed";
}

// ---------------------------------------------------------------------------------------------
// Signs: obsolete and task notes

/** A sign in the code: an `[Obsolete]` or a task comment (TODO, HACK, FIXME, UNDONE). */
export interface Sign {
  kind: KnownSignKind;
  form: NoteForm;
  /** The message, or what the task comment says after its keyword. */
  text?: string;
  /** `Obsolete`, or the keyword of the task comment. */
  via?: string;
  /** Index into `files` of the owning type. */
  file?: number;
  line?: number;
  /** An obsolete one whose use is a compile error. */
  error?: true;
}

/** The signs among the notes of a node; other kinds are skipped (`readUsage` reads `keep` and `caution`). */
export function readSigns(raw: CodeNote[] | undefined): Sign[] {
  if (!Array.isArray(raw)) return [];
  const out: Sign[] = [];
  for (const n of raw) {
    if (!isObject(n) || !known(SIGN_KINDS, n.kind) || (n.form !== "comment" && n.form !== "attribute" && n.form !== "suppression")) continue;
    const sign: Sign = { kind: n.kind, form: n.form };
    if (isText(n.text)) sign.text = n.text;
    if (isText(n.via)) sign.via = n.via;
    if (isCount(n.file)) sign.file = n.file;
    if (typeof n.line === "number" && Number.isInteger(n.line) && n.line >= 1) sign.line = n.line;
    if (n.error === true && n.kind === "obsolete") sign.error = true;
    out.push(sign);
  }
  return out;
}

/** Signs over the whole model: how many types and members carry each kind. */
export function signTally(model: Pick<Model, "types" | "members">): { obsolete: number; obsoleteError: number; task: number } {
  const out = { obsolete: 0, obsoleteError: 0, task: 0 };
  const count = (notes: CodeNote[] | undefined) => {
    for (const s of readSigns(notes)) {
      if (s.kind === "task") out.task++;
      else {
        out.obsolete++;
        if (s.error) out.obsoleteError++;
      }
    }
  };
  for (const t of model.types) count(t.notes);
  for (const m of model.members ?? []) count(m.notes);
  return out;
}

// ---------------------------------------------------------------------------------------------
// The kind of an entry

/** `usage.entry` of a root, or null when absent or foreign. An unknown kind is kept as written. */
export function readEntry(usage: Usage | undefined): UsageEntry | null {
  const raw = isObject(usage) ? usage.entry : undefined;
  if (!isObject(raw) || typeof raw.kind !== "string" || !WORD.test(raw.kind)) return null;
  const out: UsageEntry = { kind: raw.kind };
  if (isText(raw.via)) out.via = raw.via;
  return out;
}

export const isKnownEntryKind = (kind: string): kind is KnownEntryKind => known(ENTRY_KINDS, kind);

/** Words of the entry kinds for legend, card and `look`; an unknown kind is shown as written. */
export const ENTRY_KIND_TEXT: Record<KnownEntryKind, string> = {
  main: "a Main method",
  topLevel: "top-level statements",
  controller: "a controller",
  action: "a controller action",
  middleware: "middleware",
  filter: "an MVC filter",
  hostedService: "a hosted service",
  httpModule: "an HTTP module",
  page: "a routable page",
  pageHandler: "a page handler",
  viewComponent: "a view component",
  hubMethod: "a hub method",
  view: "the class of a markup file",
  mcpTool: "an MCP tool",
  mcpResource: "an MCP resource",
  migration: "an EF Core migration",
  generatorHost: "read by a source generator",
  mefPart: "a MEF part",
  attribute: "called because of an attribute",
  override: "an override of a member outside the solution",
  implementation: "an implementation of an interface outside the solution",
  pattern: "called by the compiler by its shape",
  role: "an entry by its role",
};

/** "a controller action", "an MCP tool (via Tool)", or the kind as written for one this reader does not know. */
export function entryText(entry: UsageEntry): string {
  const word = isKnownEntryKind(entry.kind) ? ENTRY_KIND_TEXT[entry.kind] : entry.kind;
  return entry.via ? `${word} (via ${entry.via})` : word;
}

// ---------------------------------------------------------------------------------------------
// Member facts

/**
 * A member whose use is its type's: an enum member, a constructor the compiler supplies, a primary constructor. It is
 * never a candidate of the lens Unused of its own (`readUsage`), whatever the model says.
 */
export function livesWithItsType(m: Pick<Member, "enumMember" | "implicit" | "primary">): boolean {
  return m.enumMember === true || m.implicit === true || m.primary === true;
}

/** The member IDs a member overrides or implements (members of the model), deduplicated; empty when none. */
export function kinOf(m: Pick<Member, "overrides" | "implements">): string[] {
  const out = new Set<string>();
  if (isText(m.overrides)) out.add(m.overrides);
  else if (Array.isArray(m.overrides)) for (const id of m.overrides) if (isText(id)) out.add(id);
  if (Array.isArray(m.implements)) for (const id of m.implements) if (isText(id)) out.add(id);
  return [...out];
}

/** The members that override or implement a member, per member ID (the reverse of `kinOf`). */
export function implementersOf(model: Pick<Model, "members">): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const m of model.members ?? []) {
    for (const target of kinOf(m)) {
      const list = out.get(target);
      if (list) list.push(m.id);
      else out.set(target, [m.id]);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Relations only a documentation cref makes

/** True when the edge counts as a relation: not one whose every reference is a documentation cref. */
export const countsAsRelation = (e: Pick<Edge, "docCrefOnly">): boolean => e.docCrefOnly !== true;

const docRefsOf = new WeakMap<Model, number>();

/**
 * The model without the type relations only a `<see cref>` makes (`docCrefOnly`): they keep nothing in use, and
 * CodeCivitas does not count them as relations (no fan-in, no road, no breach of the layers, no stage 1 of the lens
 * Unused). The same model when it has none; else a shallow copy, and `docRefsLeftOut` tells how many were left out.
 */
export function withoutDocRefs(model: Model): Model {
  let n = 0;
  for (const e of model.edges) if (!countsAsRelation(e)) n++;
  if (n === 0) return model;
  const out: Model = { ...model, edges: model.edges.filter(countsAsRelation) };
  docRefsOf.set(out, n);
  return out;
}

/** How many relations `withoutDocRefs` left out of this model (0 for any other model). */
export function docRefsLeftOut(model: Model): number {
  return docRefsOf.get(model) ?? 0;
}

/**
 * `copy`, a copy of `model` with other projects or analyses (the references read from the project files), as the count of
 * `docRefsLeftOut` goes: it is kept by the model object, which the copy is not.
 */
export function keepDocRefs<M extends Model>(model: Model, copy: M): M {
  const n = docRefsOf.get(model);
  if (n !== undefined) docRefsOf.set(copy, n);
  return copy;
}

// ---------------------------------------------------------------------------------------------
// Layers: the place a value takes in the provider's order

/** Per layer value the canonical layer the provider ranks it as (`analyses.layers.values[].rankedAs`). */
export function layerRankedAs(model: Pick<Model, "analyses">): Map<string, string> {
  const out = new Map<string, string>();
  const values = model.analyses?.layers?.values;
  if (!Array.isArray(values)) return out;
  for (const v of values) if (isObject(v) && isText(v.value) && isText(v.rankedAs)) out.set(v.value, v.rankedAs);
  return out;
}

// ---------------------------------------------------------------------------------------------
// What a model knows

/** Versions of the analyses a reader checks (`analyses.<name>.version`), only those present. */
export function analysisVersions(model: Pick<Model, "analyses">): Record<string, number> {
  const out: Record<string, number> = {};
  const a = model.analyses;
  if (!isObject(a)) return out;
  for (const [name, block] of Object.entries(a)) {
    const v = isObject(block) ? block.version : undefined;
    if (isCount(v) && v > 0) out[name] = v;
  }
  return out;
}

/** The facts beyond structure a model carries, in counts: what `look` names and the window can offer. */
export interface ModelEvidence {
  /** Nodes with a step of why they are used (`reachedVia`). */
  reachedVia: number;
  /** Members tests reach, by state; null when the model does not say. */
  testReach: (Record<TestReachState, number> & { judged: number }) | null;
  /** Fingerprints: source files, types and members with a hash; null without the analysis. */
  fingerprints: { version: number; files: number; types: number; members: number } | null;
  signs: { obsolete: number; obsoleteError: number; task: number };
  /** Roots per entry kind. */
  entries: Record<string, number>;
  /** Relations left out because only a documentation cref makes them (`withoutDocRefs`). */
  docRefs: number;
  /** Types and members with a documentation summary (AICB 0.5.530.209). */
  summaries: { types: number; members: number };
  /** Types and members with a stated value per axis of semantics. */
  semantics: Partial<Record<SemanticAxis, number>>;
  /** Types with a domain from the domain map, and the rules of the map; null before `semantics` version 2. */
  domainMap: { rules: number; types: number } | null;
  /** Source files outside the solution's tree (`source.files[].external`). */
  externalFiles: number;
  /** Type cycles as the provider found them; null without `analyses.cycles`. */
  cycles: { count: number; types: number; largest: number } | null;
  /** Methods per kind of `returnsSemantic`; null without `analyses.returnsSemantic`. */
  returnsSemantic: Record<string, number> | null;
  /** Types and members with attributes, and methods per authorization; null without `analyses.attributes`. */
  attributes: { types: number; members: number; required: number; anonymous: number } | null;
  /** Types and members tests reach; null without `analyses.testedBy`. */
  testedBy: { types: number; members: number; cap: number | null; capped: number } | null;
  /** The refactor list: methods listed and the candidates in all; null without `analyses.refactorPriority`. */
  refactor: { listed: number; candidates: number | null } | null;
  /** The compiler run: its verdict, the counts (null with `notRun`) and types with a diagnostic. */
  diagnostics: { verdict: DiagnosticsVerdict; counts: DiagnosticCounts | null; types: number; reason?: string } | null;
  /** The package audit: projects audited, vulnerable packages (direct and transitive rows) per severity. */
  audit: { audited: number | null; notChecked: number; findings: number; bySeverity: Record<VulnerabilitySeverity, number> } | null;
  /**
   * Side effects (AICB 0.5.530.215): members and types analysed and of them verified pure, and tokens the reader does
   * not know; null without `analyses.effects`.
   */
  effects: { members: { analysed: number; pure: number }; types: { analysed: number; pure: number }; unknownTokens: string[] } | null;
  /** Types with a lifecycle; null without `analyses.lifecycle`. */
  lifecycle: { types: number } | null;
  /** The container's registrations (null with `notRun`: not known) and the inject edges bound or partial. */
  injection: { verdict: string; registrations: number | null; bound: number; partial: number; injectEdges: number } | null;
  /** Insight lines listed on nodes per standing, and the triage; null without `analyses.insights`. */
  insights: { triage: string | null; open: number; tolerated: number; resolved: number; other: number; nodes: number } | null;
  /** HTTP routes: all, listed, and listed per access; null without `analyses.routes`. */
  routes: { total: number; listed: number; required: number; anonymous: number; unknown: number } | null;
}

export function modelEvidence(model: Model): ModelEvidence {
  const version = fingerprintsVersion(model);
  let types = 0;
  let members = 0;
  const entries: Record<string, number> = {};
  const summaries = { types: 0, members: 0 };
  const semantics: Partial<Record<SemanticAxis, number>> = {};
  const axes = (node: SemanticNode) => {
    for (const axis of SEMANTIC_AXES) {
      const v = semanticsOf(node)[axis];
      if (v !== null && v !== "none") semantics[axis] = (semantics[axis] ?? 0) + 1;
    }
  };
  const entry = (u: Usage | undefined) => {
    const e = isObject(u) && u.state === "root" ? readEntry(u) : null;
    if (e) entries[e.kind] = (entries[e.kind] ?? 0) + 1;
  };
  const a = model.analyses;
  const rules = readDomainRules(model);
  const domainMap = rules === null ? null : { rules: rules.length, types: 0 };
  const returnsSemantic = isObject(a?.returnsSemantic) ? ({} as Record<string, number>) : null;
  const attributes = isObject(a?.attributes) ? { types: 0, members: 0, required: 0, anonymous: 0 } : null;
  const testedByCap = isObject(a?.testedBy) && isCount(a.testedBy.cap) && a.testedBy.cap > 0 ? a.testedBy.cap : null;
  const testedBy = isObject(a?.testedBy) ? { types: 0, members: 0, cap: testedByCap, capped: 0 } : null;
  const reach = (node: Pick<TypeNode, "testedBy" | "testedByTotal">, kind: "types" | "members") => {
    if (!testedBy) return;
    const tests = readTestedBy(node.testedBy);
    if (tests.length === 0) return;
    testedBy[kind]++;
    if (testedByTotal(node) > tests.length) testedBy.capped++;
  };
  for (const t of model.types) {
    if (readHash(t.hash)) types++;
    entry(t.usage);
    if (readSummary(t.summary)) summaries.types++;
    axes(t);
    if (domainMap && readClassified(t.domain)?.source === "rule") domainMap.types++;
    if (attributes && readAttributes(t.attributes).length > 0) attributes.types++;
    reach(t, "types");
  }
  for (const m of model.members ?? []) {
    if (readHash(m.hash)) members++;
    entry(m.usage);
    if (readSummary(m.summary)) summaries.members++;
    axes({ domain: m.domain, domainExplicitlyNone: m.domainExplicitlyNone });
    if (returnsSemantic) {
      const kind = readReturnsSemantic(m.returnsSemantic);
      if (kind) returnsSemantic[kind] = (returnsSemantic[kind] ?? 0) + 1;
    }
    if (attributes) {
      if (readAttributes(m.attributes).length > 0) attributes.members++;
      const auth = readAuthorization(m.authorization);
      if (auth) attributes[auth.effective]++;
    }
    reach(m, "members");
  }
  const cycles = readCycles(model);
  const refactorItems = readRefactorPriority(model);
  const candidates = a?.refactorPriority?.candidates;
  const diag = readDiagnostics(model);
  const packageAudit = readPackageAudit(model);
  let audit: ModelEvidence["audit"] = null;
  if (packageAudit) {
    const bySeverity: Record<VulnerabilitySeverity, number> = { low: 0, moderate: 0, high: 0, critical: 0 };
    let findings = 0;
    for (const p of model.projects ?? []) {
      for (const pkg of [...(p.packages ?? []), ...(p.vulnerablePackages ?? [])]) {
        const worst = worstSeverity(readVulnerabilities(pkg.vulnerabilities));
        if (!worst) continue;
        findings++;
        bySeverity[worst]++;
      }
    }
    const notChecked = new Set([...(packageAudit.notAudited ?? []), ...(packageAudit.unknown ?? []), ...(packageAudit.noAuditData ?? [])]).size;
    audit = { audited: packageAudit.audited ?? null, notChecked, findings, bySeverity };
  }
  return {
    reachedVia: countReachedVia(model),
    testReach: testReachTally(model),
    fingerprints: version === null ? null : { version, files: fileFingerprints(model).size, types, members },
    signs: signTally(model),
    entries,
    docRefs: docRefsLeftOut(model),
    summaries,
    semantics,
    domainMap,
    externalFiles: externalFiles(model).size,
    cycles: cycles === null ? null : { count: cycles.length, types: cycles.reduce((n, c) => n + c.nodes.length, 0), largest: cycles[0]?.nodes.length ?? 0 },
    returnsSemantic,
    attributes,
    testedBy,
    refactor: refactorItems === null ? null : { listed: refactorItems.length, candidates: isCount(candidates) ? candidates : null },
    diagnostics: diag === null ? null : { verdict: diag.verdict, counts: diag.counts, types: diag.verdict === "notRun" ? 0 : model.types.filter((t) => readDiagnosticCounts(t.diagnostics) !== null).length, ...(diag.reason !== undefined ? { reason: diag.reason } : {}) },
    audit,
    ...evidence215(model),
  };
}

/** The evidence of the parts of AICB 0.5.530.215. */
function evidence215(model: Model): Pick<ModelEvidence, "effects" | "lifecycle" | "injection" | "insights" | "routes"> {
  const fx = effectsLens(model);
  const life = lifecycleLens(model);
  const inj = injectionLens(model);
  const ins = insightsLens(model);
  const routes = routesLens(model);
  return {
    effects: fx === null ? null : { members: { analysed: fx.members.analysed, pure: fx.members.pure }, types: { analysed: fx.types.analysed, pure: fx.types.pure }, unknownTokens: fx.unknownTokens },
    lifecycle: life === null ? null : { types: Object.keys(life.byType).length },
    injection: inj === null ? null : { verdict: inj.verdict, registrations: inj.registrations?.length ?? null, bound: inj.injectEdges.bound, partial: inj.injectEdges.partial, injectEdges: inj.injectEdges.total },
    insights: ins === null ? null : { triage: ins.triage, ...ins.listed, nodes: Object.keys(ins.byType).length + Object.keys(ins.byMember).length },
    routes: routes === null ? null : { total: routes.total, listed: routes.routes.length, ...routes.byAccess },
  };
}

// ---------------------------------------------------------------------------------------------
// Summaries and semantics (AICB 0.5.530.209)

/** The longest summary a reader keeps; the provider cuts at 300 characters, so anything longer is foreign. */
export const SUMMARY_CHARS_MAX = 400;

/** `summary` of a type or member: one plain line, or null when absent or foreign. */
export function readSummary(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const line = raw.replace(/\s+/g, " ").trim();
  return line !== "" && line.length <= SUMMARY_CHARS_MAX ? line : null;
}

/** A classified value of semantics, or null when absent or foreign (an origin this reader does not know). */
export function readClassified(raw: unknown): Classified | null {
  if (!isObject(raw) || !isText(raw.value) || !known(ORIGINS, raw.source)) return null;
  return { value: raw.value, source: raw.source };
}

/** What a node says on one axis: a value, "none" stated on purpose, or nothing known (null). */
export type SemanticValue = Classified | "none" | null;

type SemanticNode = { [K in SemanticAxis]?: unknown } & { [K in `${SemanticAxis}ExplicitlyNone`]?: unknown };

/** The axes of a node (members: `domain` only), each read by `readClassified`; `<axis>ExplicitlyNone` reads "none". */
export function semanticsOf(node: SemanticNode): Record<SemanticAxis, SemanticValue> {
  const out = {} as Record<SemanticAxis, SemanticValue>;
  for (const axis of SEMANTIC_AXES) {
    const value = readClassified(node[axis]);
    out[axis] = value ?? (node[`${axis}ExplicitlyNone`] === true ? "none" : null);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// The domain map (AICB 0.5.530.210)

/** A rule of the domain map, or null when it is foreign: a domain, and a namespace prefix or a project or both. */
export function readDomainRule(raw: unknown): (DomainRule & { rule?: string }) | null {
  if (!isObject(raw) || !isText(raw.domain) || raw.domain.trim() === "") return null;
  const out: DomainRule & { rule?: string } = { domain: raw.domain };
  if (isText(raw.namespace)) out.namespace = raw.namespace;
  if (isText(raw.project)) out.project = raw.project;
  if (out.namespace === undefined && out.project === undefined) return null;
  if (isText(raw.rule)) out.rule = raw.rule;
  return out;
}

/**
 * The domain map the provider read (`analyses.semantics.domainRules`, version 2), in its order; empty when it has
 * none. Null when the model does not say (no semantics, or version 1: that provider knew no map).
 */
export function readDomainRules(model: Pick<Model, "analyses">): (DomainRule & { rule?: string })[] | null {
  const s = model.analyses?.semantics;
  if (!isObject(s) || !isCount(s.version) || s.version < 2) return null;
  if (!Array.isArray(s.domainRules)) return [];
  const out: (DomainRule & { rule?: string })[] = [];
  for (const r of s.domainRules) {
    const rule = readDomainRule(r);
    if (rule) out.push(rule);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Files outside the solution and members not judged (AICB 0.5.530.210)

/** Paths of the source files marked `external` (a file of the NuGet cache a project compiles). */
export function externalFiles(model: Pick<Model, "source">): Set<string> {
  const out = new Set<string>();
  const files = (model.source as { files?: unknown }).files;
  if (!Array.isArray(files)) return out;
  for (const f of files) if (isObject(f) && isText(f.path) && f.external === true) out.add(f.path);
  return out;
}

/** `analyses.tests.notMembers` as a number (AICB 0.5.530.210 on), or null when absent or a sentence. */
export function testsNotMembers(model: Pick<Model, "analyses">): number | null {
  const v = model.analyses?.tests?.notMembers;
  return isCount(v) ? v : null;
}

// ---------------------------------------------------------------------------------------------
// Dependency cycles (AICB 0.5.530.211)

/** Relations of a cycle the provider lists at most (`edges`); `edgeCount` counts all of them. */
export const CYCLE_EDGES_LISTED = 50;

/**
 * A cycle as written, or null when it is foreign: at least two distinct node IDs. A `cycle` path is kept only when it
 * starts at `nodes[0]` and every step is one of its nodes; else it reads as empty (not known).
 */
export function readCycle(raw: unknown): DependencyCycle | null {
  if (!isObject(raw) || !Array.isArray(raw.nodes)) return null;
  const nodes = raw.nodes.filter(isText);
  if (nodes.length < 2 || new Set(nodes).size !== nodes.length) return null;
  const inside = new Set(nodes);
  let cycle = Array.isArray(raw.cycle) ? raw.cycle.filter(isText) : [];
  if (cycle.length < 2 || cycle[0] !== nodes[0] || cycle.some((id) => !inside.has(id))) cycle = [];
  const out: DependencyCycle = { nodes, cycle };
  if (Array.isArray(raw.projects)) {
    const projects = raw.projects.filter(isText);
    if (projects.length > 0) out.projects = projects;
  }
  if (isCount(raw.edgeCount)) out.edgeCount = raw.edgeCount;
  if (Array.isArray(raw.edges)) {
    const edges = raw.edges.filter(
      (e): e is { from: string; to: string; kind: string } => isObject(e) && isText(e.from) && isText(e.to) && isText(e.kind) && inside.has(e.from) && inside.has(e.to),
    );
    if (edges.length > 0) out.edges = edges.map((e) => ({ from: e.from, to: e.to, kind: e.kind }));
  }
  return out;
}

/**
 * The type cycles of `analyses.cycles`, largest first as the provider wrote them; null without the analysis. A cycle
 * whose nodes overlap an earlier one is foreign (cycles are disjoint) and is dropped.
 */
export function readCycles(model: Pick<Model, "analyses">): DependencyCycle[] | null {
  const c = model.analyses?.cycles;
  if (!isObject(c) || !isCount(c.version) || c.version < 1) return null;
  const out: DependencyCycle[] = [];
  const seen = new Set<string>();
  for (const raw of Array.isArray(c.types) ? c.types : []) {
    const cycle = readCycle(raw);
    if (!cycle || cycle.nodes.some((id) => seen.has(id))) continue;
    for (const id of cycle.nodes) seen.add(id);
    out.push(cycle);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// The kind of a method (AICB 0.5.530.211)

export const isKnownReturnsSemantic = (v: string): v is KnownReturnsSemantic => known(RETURNS_SEMANTICS, v);

/** `returnsSemantic` of a member: a kind (an unknown one as written), or null when absent or foreign. */
export function readReturnsSemantic(raw: unknown): string | null {
  return typeof raw === "string" && WORD.test(raw) ? raw : null;
}

// ---------------------------------------------------------------------------------------------
// Attributes and authorization (AICB 0.5.530.211)

/** Characters of `args` a reader keeps at most; the provider cuts at 120, so anything far longer is foreign. */
export const ATTRIBUTE_ARGS_MAX = 200;

/** The attributes of a node as written; entries without a name are dropped. Empty when absent. */
export function readAttributes(raw: unknown): CodeAttribute[] {
  if (!Array.isArray(raw)) return [];
  const out: CodeAttribute[] = [];
  for (const a of raw) {
    if (!isObject(a) || !isText(a.name)) continue;
    const attr: CodeAttribute = { name: a.name };
    if (isText(a.full)) attr.full = a.full;
    if (isText(a.args) && a.args.length <= ATTRIBUTE_ARGS_MAX) attr.args = a.args;
    out.push(attr);
  }
  return out;
}

/** `authorization` of a member, or null when absent or foreign (an unknown effect). */
export function readAuthorization(raw: unknown): MemberAuthorization | null {
  if (!isObject(raw) || !known(AUTHORIZATION_EFFECTS, raw.effective)) return null;
  const out: MemberAuthorization = { effective: raw.effective };
  if (known(AUTHORIZATION_SOURCES, raw.from)) out.from = raw.from;
  return out;
}

// ---------------------------------------------------------------------------------------------
// The tests that reach a node (AICB 0.5.530.211)

/** A reason as the provider spells it: lower-case words joined by hyphens ("invokes-via"). */
const REASON = /^[a-z][a-zA-Z0-9]*(-[a-z][a-zA-Z0-9]*)*$/;

/** `testedBy` of a node as written, strongest first; entries without a test, a test method or a reason are dropped. */
export function readTestedBy(raw: unknown): TestedBy[] {
  if (!Array.isArray(raw)) return [];
  const out: TestedBy[] = [];
  for (const t of raw) {
    if (!isObject(t) || !isText(t.testMethod) || !isText(t.testType) || typeof t.reason !== "string" || !REASON.test(t.reason)) continue;
    out.push({ testType: t.testType, testMethod: t.testMethod, reason: t.reason });
  }
  return out;
}

/**
 * `testedByTypes` of a node as written (testedBy version 2): the test classes among all its tests, with how many of
 * their methods reach it; null where the model does not carry the field (an older model). Entries without a class or a
 * positive count are dropped, a class named twice counts once with the higher count.
 */
export function readTestedByTypes(raw: unknown): TestedByType[] | null {
  if (!Array.isArray(raw)) return null;
  const out = new Map<string, TestedByType>();
  for (const t of raw) {
    if (!isObject(t) || !isText(t.testType) || !isCount(t.methods) || t.methods === 0) continue;
    const had = out.get(t.testType);
    if (!had || had.methods < t.methods) out.set(t.testType, { testType: t.testType, methods: t.methods });
  }
  return [...out.values()];
}

/** How many test classes reach a node where `testedByTypes` is capped (`testedByTypesTotal`); null where it is complete. */
export function testedByTypesTotal(node: { testedByTypes?: unknown; testedByTypesTotal?: unknown }): number | null {
  const listed = readTestedByTypes(node.testedByTypes)?.length ?? 0;
  return isCount(node.testedByTypesTotal) && node.testedByTypesTotal > listed ? node.testedByTypesTotal : null;
}

/** How many tests reach a node in all: `testedByTotal`, and never fewer than are listed. */
export function testedByTotal(node: { testedBy?: unknown; testedByTotal?: unknown }): number {
  const listed = readTestedBy(node.testedBy).length;
  return isCount(node.testedByTotal) && node.testedByTotal >= listed ? node.testedByTotal : listed;
}

// ---------------------------------------------------------------------------------------------
// The refactor list, compiler diagnostics and the package audit (AICB 0.5.530.212)

/** The items of `analyses.refactorPriority` as written (most complex first); null without the analysis. */
export function readRefactorPriority(model: Pick<Model, "analyses">): RefactorItem[] | null {
  const a = model.analyses?.refactorPriority;
  if (!isObject(a) || !isCount(a.version) || a.version < 1) return null;
  const out: RefactorItem[] = [];
  for (const raw of Array.isArray(a.items) ? a.items : []) {
    if (!isObject(raw) || !isText(raw.member) || !isCount(raw.complexity) || typeof raw.testState !== "string" || !WORD.test(raw.testState)) continue;
    const item: RefactorItem = { member: raw.member, complexity: raw.complexity, testState: raw.testState };
    if (isCount(raw.parameters)) item.parameters = raw.parameters;
    if (isCount(raw.depth)) item.depth = raw.depth;
    if (Array.isArray(raw.why)) {
      const why = raw.why.filter(isText);
      if (why.length > 0) item.why = why;
    }
    out.push(item);
  }
  return out;
}

/** `diagnostics` of a type: the three counts, or null when absent or foreign. */
export function readDiagnosticCounts(raw: unknown): DiagnosticCounts | null {
  if (!isObject(raw) || !isCount(raw.errors) || !isCount(raw.warnings) || !isCount(raw.infos)) return null;
  return { errors: raw.errors, warnings: raw.warnings, infos: raw.infos };
}

/** What the compiler run says over the whole model; null without `analyses.diagnostics`. */
export interface DiagnosticsReading {
  /** An unknown verdict reads as `inconclusive`: the counts then say no more than "some were found". */
  verdict: DiagnosticsVerdict;
  reason?: string;
  /** Null with `notRun`: nothing was compiled, which is not "0 errors". */
  counts: DiagnosticCounts | null;
  incompleteProjects: string[];
  files: DiagnosticsFile[];
  /** Diagnostics without a source location; null when there are none or the model does not say. */
  unlocated: (DiagnosticCounts & { items: Omit<DiagnosticItem, "line" | "column">[] }) | null;
  /**
   * AICB 0.5.530.213: projects whose restore output is out of date (`dotnet restore` would likely clear their items),
   * and how many of the counts stand in them; the counts include them. Empty and null when the model does not say.
   */
  staleRestore: StaleRestore[];
  inStaleRestore: DiagnosticCounts | null;
}

export function readDiagnostics(model: Pick<Model, "analyses">): DiagnosticsReading | null {
  const a = model.analyses?.diagnostics;
  if (!isObject(a) || !isCount(a.version) || a.version < 1) return null;
  const verdict: DiagnosticsVerdict = known(DIAGNOSTICS_VERDICTS, a.verdict) ? a.verdict : "inconclusive";
  const out: DiagnosticsReading = { verdict, counts: null, incompleteProjects: Array.isArray(a.incompleteProjects) ? a.incompleteProjects.filter(isText) : [], files: [], unlocated: null, staleRestore: [], inStaleRestore: null };
  if (isText(a.reason)) out.reason = a.reason;
  for (const s of Array.isArray(a.staleRestore) ? a.staleRestore : []) {
    if (isObject(s) && isText(s.project)) out.staleRestore.push({ project: s.project, packages: Array.isArray(s.packages) ? s.packages.filter(isText) : [] });
  }
  const stale = readDiagnosticCounts(a.inStaleRestore);
  if (stale && verdict !== "notRun") out.inStaleRestore = stale;
  if (verdict !== "notRun" && isCount(a.errorCount) && isCount(a.warningCount) && isCount(a.infoCount)) out.counts = { errors: a.errorCount, warnings: a.warningCount, infos: a.infoCount };
  if (verdict === "notRun") return out;
  const unlocated = readDiagnosticCounts(a.unlocated);
  if (unlocated && unlocated.errors + unlocated.warnings + unlocated.infos > 0) {
    const raw = isObject(a.unlocated) && Array.isArray(a.unlocated.items) ? a.unlocated.items : [];
    const items = raw.filter((i): i is { id: string; severity: string; message: string } => isObject(i) && isText(i.id) && typeof i.severity === "string" && WORD.test(i.severity) && typeof i.message === "string").map((i) => ({ id: i.id, severity: i.severity, message: i.message }));
    out.unlocated = { ...unlocated, items };
  }
  for (const f of Array.isArray(a.files) ? a.files : []) {
    if (!isObject(f) || !isText(f.path)) continue;
    const counts = readDiagnosticCounts(f);
    if (!counts) continue;
    const file: DiagnosticsFile = { path: f.path, ...counts };
    if (isCount(f.itemsTotal)) file.itemsTotal = f.itemsTotal;
    const items: DiagnosticItem[] = [];
    for (const i of Array.isArray(f.items) ? f.items : []) {
      if (!isObject(i) || !isText(i.id) || typeof i.severity !== "string" || !WORD.test(i.severity) || typeof i.message !== "string" || !isCount(i.line) || i.line < 1) continue;
      const item: DiagnosticItem = { id: i.id, severity: i.severity, message: i.message, line: i.line };
      if (isCount(i.column) && i.column >= 1) item.column = i.column;
      if (i.staleRestore === true) item.staleRestore = true;
      items.push(item);
    }
    if (items.length > 0) file.items = items;
    out.files.push(file);
  }
  return out;
}

/** The vulnerabilities of a package as written; entries of an unknown severity are dropped. */
export function readVulnerabilities(raw: unknown): Vulnerability[] {
  if (!Array.isArray(raw)) return [];
  const out: Vulnerability[] = [];
  for (const v of raw) {
    if (!isObject(v) || !known(VULNERABILITY_SEVERITIES, v.severity)) continue;
    out.push(isText(v.advisoryUrl) ? { severity: v.severity, advisoryUrl: v.advisoryUrl } : { severity: v.severity });
  }
  return out;
}

/**
 * `audit.narrowed` as objects: a project ID becomes {project}, an object keeps its level and mode when they are text.
 * Entries without a project ID are dropped.
 */
function readNarrowed(raw: unknown): NarrowedAudit[] {
  if (!Array.isArray(raw)) return [];
  const out: NarrowedAudit[] = [];
  for (const entry of raw) {
    if (isText(entry)) out.push({ project: entry });
    else if (isObject(entry) && isText(entry.project)) {
      const n: NarrowedAudit = { project: entry.project };
      if (isText(entry.level)) n.level = entry.level;
      if (isText(entry.mode)) n.mode = entry.mode;
      out.push(n);
    }
  }
  return out;
}

/** `analyses.references.audit` (version 3), or null when the packages were not audited. */
export function readPackageAudit(model: Pick<Model, "analyses">): PackageAudit | null {
  const r = model.analyses?.references;
  if (!isObject(r) || !isCount(r.version) || r.version < 3 || !isObject(r.audit)) return null;
  const a = r.audit;
  const ids = (v: unknown) => (Array.isArray(v) ? v.filter(isText) : []);
  const out: PackageAudit = { notAudited: ids(a.notAudited), unknown: ids(a.unknown), noAuditData: ids(a.noAuditData), narrowed: readNarrowed(a.narrowed) };
  if (isCount(a.audited)) out.audited = a.audited;
  if (isCount(a.vulnerablePackages)) out.vulnerablePackages = a.vulnerablePackages;
  if (isCount(a.unknownWithoutRestore)) out.unknownWithoutRestore = a.unknownWithoutRestore;
  if (isObject(a.bySeverity)) {
    const by: Partial<Record<VulnerabilitySeverity, number>> = {};
    for (const s of VULNERABILITY_SEVERITIES) if (isCount(a.bySeverity[s])) by[s] = a.bySeverity[s];
    out.bySeverity = by;
  }
  return out;
}

/** The most severe of some vulnerabilities, or null without any. */
export function worstSeverity(list: readonly Vulnerability[]): VulnerabilitySeverity | null {
  let worst = -1;
  for (const v of list) worst = Math.max(worst, VULNERABILITY_SEVERITIES.indexOf(v.severity));
  return worst < 0 ? null : VULNERABILITY_SEVERITIES[worst]!;
}
