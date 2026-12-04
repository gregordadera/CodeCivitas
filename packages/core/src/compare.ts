/**
 * Comparing two models: which type of the earlier model is which type of the later one, and what changed in
 * between. Pure data, for the comparison city, the lens Changes, the acceptance of a proposal and the
 * stores that hang on type IDs (city plan, zoning, bookmarks, to-do list).
 *
 *   compareModels(before, after) → ModelComparison → comparisonSummary (compare-text.ts) for `look`
 *
 * ## Which old type is which new type
 *
 * IDs are usually made from the project and the full name (`ids.ts`), so a rename or a move gives a new ID. The
 * types are therefore matched in steps, strongest first; a type takes part in a step only while it is unmatched:
 *
 * 1. Hints of the caller (`CompareOptions.hints`), e.g. an order that renamed a type. Certain.
 * 2. The same ID. Certain, with one exception: when the type of the old ID now has other members (at most 30 % of
 *    the same signatures, at least three on each side) and exactly one unmatched new type has its members (at
 *    least 60 %), the old type is that new type and its old ID now belongs to a new type (`reusesId`). This is
 *    "renamed, and a new type took the old name".
 * 3. Evidence. Every pair of an unmatched old and an unmatched new type of compatible kinds that share a name, a
 *    file, a member signature or a related type is scored (see `scorePair`): the same full name, the same simple
 *    name, a shared file, similar member signatures, similar relations to types that are matched already, similar
 *    size, the same namespace and project, the same outer type. Signals that contradict (members or relations that
 *    differ, another kind) subtract. A pair needs at least `MATCH_MIN_SCORE` **and** one signal beyond names and
 *    place: a file that holds only this type, the same full name, similar members (three at least on each side),
 *    similar relations (two related types at least) or, for a nested type, the same simple name inside the outer type
 *    it was matched with. A type of one or two members has its own signal (`smallRename`): all its members the same
 *    and had by no other type of either model, and the same related types or its file renamed alongside in the same
 *    folder; with both, in the same namespace and project, the match is `high`.
 *
 *    A pair is taken when each is the other's best candidate and both lead their next candidate by at least
 *    `MATCH_MARGIN`. Two candidates that are about as good are never decided by guessing: the old type stays
 *    unmatched and is listed under `ambiguous`. Taking pairs removes them from the competition, so the step runs in
 *    rounds until nothing changes, then once more with the relations of the pairs just found.
 * 4. The same place inside a followed district. Projects are matched by their types, then the districts follow the
 *    majority of their types (`districtFollow`, `ModelComparison.districts`). An unmatched top-level old type is then
 *    paired with the unmatched top-level new type of the same simple name and the same kind (not only the same kind
 *    group) at the same place inside the district its own namespace went to (`successorOf`): an enum without
 *    members, a delegate, a marker interface, which keep nothing else to be found by when a project or namespace is
 *    renamed. Only where it is one on each side; two of that name and kind on either side, or a
 *    type that takes part in an undecided pair of step 3, give no pair, and the old type is listed under
 *    `ambiguous`. The pair is scored as in step 3 plus `DISTRICT_PLACE_SCORE` (evidence `district`) and needs
 *    `MATCH_MIN_SCORE`, so members that differ (−2) keep it apart. It is `high` where the district is `sure` and there
 *    are no doubts, else `low`. The nested types of the types step 4 paired then get the evidence step once more
 *    (`matchNestedBelow`): with their outer type matched now, the same simple name inside it counts
 *    as in step 3, under the same rules, and only those nested types are taken (deeper ones round by round). When
 *    pairs were taken, the districts are counted again with them. Last, a `low` pair of the evidence step without
 *    doubts becomes `high` (evidence `district`) where the new type keeps its simple name and its place inside a
 *    `sure` district its old district followed (`raiseInDistricts`): a project renamed as an IDE
 *    does leaves its types without the bonus for the project, the namespace and the file, though they are found by
 *    members and relations. The districts are not counted again after this, so none is made sure by what it raised.
 *
 * Why a simple name alone never makes a move: a type that is deleted while another one of the same name appears
 * elsewhere happens all the time ("Options", "Mapper", "Program"). A real move keeps its members and its relations,
 * so it is still found when the model has members or the type has relations; one that keeps neither cannot be told
 * from a new type, and calling it a move would carry zoning, notes and lots over to a stranger. Step 4 does not
 * contradict this: it pairs no type that went elsewhere, only one that stayed where its district says it would be,
 * when the district itself went by the majority of its other types. A type deleted in one district while another of
 * the same name appears in a district that is not where the first went stays removed.
 *
 * Projects are matched by ID, then by project file, then by name, then by where their types went.
 *
 * Regions (solution folders, `~r:<folder>`) follow the majority of their projects the way districts follow their types
 * (`regionFollow`, `ModelComparison.regions`): a renamed solution folder keeps its place in the city plan.
 *
 * ## What else is compared
 *
 * - Per matched type: name, namespace, project, kind, access, role, lines, member count, members added and removed
 *   (by signature, with `members` in both models), access of members, modifiers, files, and the state of use (with
 *   `analyses.usage` in both models).
 * - Relations between types, and aggregated per district (namespace inside a project, `~n:<project>|<ns>`) and per
 *   project (= city). Old relations are first carried over to the new IDs, so a renamed type brings no new
 *   relations. Group keys of the old model are those of the new one where the project is matched.
 * - Cycles between projects and between districts: strongly connected components (Tarjan, linear), reported when
 *   new, changed or gone.
 * - New dependencies against the layer direction: a new project dependency that runs from a lower to a higher rank
 *   of the old model (the rank of `deriveModel`, computed with the same `dependencyRank`); where a project is new,
 *   the new model's own verdict (`against`) decides.
 * - Projects: added, removed, renamed; packages, outside projects and unresolved references (with
 *   `analyses.references` in both models).
 *
 * Everything is sorted by IDs and decided on sets, so the result does not depend on the row order of the models.
 */

import { dependencyRank, type Flow } from "./graph.js";
import { namespaceChain, namespaceId, regionId } from "./ids.js";
import {
  ACCESS_LEVELS,
  EDGE_KINDS,
  normalizeEdgeKind,
  type Access,
  type KnownEdgeKind,
  type Member,
  type Model,
  type ModelSource,
  type OutsideProject,
  type PackageUse,
  type Project,
  type TypeKind,
  type TypeNode,
  type UnresolvedReference,
} from "./model.js";
import { compareLabels, compareStrings } from "./text.js";

/** A pair below this score is no match. */
export const MATCH_MIN_SCORE = 3;
/**
 * From this score on, and without doubts, a match is `high`. Matching step 4 (the same place inside a followed
 * district) decides by the district instead: `high` where the district is `sure` and there are no doubts. So does a
 * match of the evidence step at the same place inside a sure district (`raiseInDistricts`).
 */
export const MATCH_HIGH_SCORE = 5.5;
/** A candidate must lead the next one by this much; otherwise the type is ambiguous. */
export const MATCH_MARGIN = 1;

/** What speaks for a match found by evidence. */
export const MATCH_EVIDENCE = ["fullName", "name", "file", "folder", "members", "relations", "size", "namespace", "project", "outer", "district"] as const;
export type MatchEvidence = (typeof MATCH_EVIDENCE)[number];

/** What speaks against it. A match with doubts is never `high`. */
export const MATCH_DOUBTS = ["membersDiffer", "relationsDiffer", "kindChanged", "nestingChanged"] as const;
export type MatchDoubt = (typeof MATCH_DOUBTS)[number];

/** How sure a match is: `certain` (hint or ID), `high` (strong evidence, no doubts), `low` (enough, but weak). */
export type MatchConfidence = "certain" | "high" | "low";

export interface TypeMatch {
  /** `hint` from the caller, `id` the same ID, `evidence` found by `scorePair`. */
  by: "hint" | "id" | "evidence";
  confidence: MatchConfidence;
  /** Score of the evidence, two decimals; absent for hints and IDs. */
  score?: number;
  /** Signals that agreed, in the order of `MATCH_EVIDENCE`; empty for hints and IDs. */
  evidence: MatchEvidence[];
  doubts?: MatchDoubt[];
}

export interface Change<T> {
  before: T;
  after: T;
}

/** A change of a value that may be absent on one side. */
export interface OptionalChange<T> {
  before?: T;
  after?: T;
}

export interface ListChange<T> {
  added: T[];
  removed: T[];
}

/** What changed in a matched type. Only fields that changed are present. */
export interface TypeChanges {
  /** Display name, e.g. "Repository<T>". */
  name?: Change<string>;
  namespace?: Change<string>;
  /** Project IDs, when the type went to another project (a renamed project is no move). */
  project?: Change<string>;
  kind?: Change<TypeKind>;
  access?: Change<Access>;
  role?: OptionalChange<string>;
  loc?: Change<number>;
  /** `metrics.members`. */
  members?: Change<number>;
  /** Member signatures relative to the type, e.g. "Issue(Shop.Billing.Invoice)". With `members` in both models. */
  membersAdded?: string[];
  membersRemoved?: string[];
  memberAccess?: { member: string; before: Access; after: Access }[];
  modifiers?: ListChange<string>;
  files?: ListChange<string>;
  /** `used`, `unused`, `testsOnly` or `root`. With `analyses.usage` in both models, for judged types only. */
  usage?: Change<string>;
}

/** A type of the old model and the type it became. Listed when the ID or anything else changed. */
export interface TypePair {
  before: string;
  after: string;
  /** Display name in the new model. */
  name: string;
  qualifiedName: string;
  match: TypeMatch;
  renamed: boolean;
  /** `project` when it went to another project, `namespace` to another namespace of the same project. */
  moved?: "namespace" | "project";
  changes: TypeChanges;
}

export interface TypeRef {
  id: string;
  name: string;
  qualifiedName: string;
  kind: TypeKind;
  /** Project ID. */
  project: string;
  /** Added types only: this ID belonged to another type in the old model, which was renamed (matching step 2). */
  reusesId?: true;
}

/** An old type with candidates that are about equally good: nobody inherits from it. */
export interface AmbiguousType {
  before: TypeRef;
  /** New types within `MATCH_MARGIN` of the best, best first. */
  candidates: { id: string; score: number }[];
}

export interface ProjectRef {
  id: string;
  name: string;
}

export interface PackageChange {
  name: string;
  before?: string;
  after?: string;
}

export interface ProjectChanges {
  name?: Change<string>;
  path?: Change<string>;
  folder?: OptionalChange<string>;
  isTest?: Change<boolean>;
  analyzed?: Change<boolean>;
  outputKind?: OptionalChange<string>;
  /** By package name; `changed` when the version as written (or else the resolved one) differs. */
  packages?: { added: PackageUse[]; removed: PackageUse[]; changed: PackageChange[] };
  /** By path. */
  outsideProjects?: ListChange<OutsideProject>;
  /** By kind, name and path. */
  unresolved?: ListChange<UnresolvedReference>;
}

export interface ProjectPair {
  before: string;
  after: string;
  /** Name in the new model. */
  name: string;
  by: "id" | "path" | "name" | "types";
  changes: ProjectChanges;
}

/** A relation between two types that is new or gone, all code locations of one (from, to, kind). */
export interface RelationChange {
  from: string;
  to: string;
  kind: KnownEdgeKind;
  /** Code locations. */
  count: number;
}

/** A relation between two districts or two projects that is new or gone, all kinds summed. */
export interface GroupRelationChange {
  from: string;
  to: string;
  /** Number of type relations. */
  edges: number;
  /** Code locations. */
  locations: number;
}

export interface CycleChange {
  /** District or project keys, sorted. For `gone`, the keys of the old model. */
  members: string[];
  /** `new`: none of them were in a cycle together; `changed`: a cycle grew, shrank or merged; `gone`: resolved. */
  state: "new" | "changed" | "gone";
  /** New relations inside the cycle: those that closed or widened it. */
  added: { from: string; to: string }[];
}

/** A new project dependency against the layer direction (south to north). */
export interface LayerViolation {
  /** Project IDs of the new model. */
  from: string;
  to: string;
  edges: number;
  locations: number;
  /** `before`: against the ranks of the old model; `after`: a project is new, the new model counts it as against. */
  judgedBy: "before" | "after";
  fromRank: number;
  toRank: number;
}

export interface ComparisonCounts {
  types: {
    before: number;
    after: number;
    matched: number;
    /** Matched with no change at all (the ID may still differ). */
    unchanged: number;
    changed: number;
    renamed: number;
    moved: number;
    removed: number;
    added: number;
    ambiguous: number;
    /** Matches of confidence `low`. */
    uncertain: number;
  };
  projects: { before: number; after: number; matched: number; changed: number; renamed: number; removed: number; added: number };
}

/**
 * An old district and the district of the new model most of its types went to: a renamed or moved namespace, or the
 * districts of a renamed project. Only districts whose key changed are listed.
 */
export interface DistrictPair {
  /** `~n:<project>|<namespace>` in the IDs of the old model. */
  before: string;
  /** The same in the IDs of the new model. */
  after: string;
  /** Old types inside it (its namespace and every namespace within) that went there. */
  types: number;
  /**
   * Old types inside it that were counted: all of them, removed and ambiguous ones too, except a type whose namespace
   * within the district changed in another way (it says nothing about where the district went).
   */
  counted: number;
  /** The majority holds with `certain` and `high` matches alone. Zoning follows only these. */
  sure: boolean;
}

/** A district follows where more than this share of its counted types went (`DistrictPair`), a region its projects. */
export const DISTRICT_FOLLOW_SHARE = 0.5;

/**
 * An old region (solution folder) and the region of the new model most of its projects went to: a renamed solution
 * folder, or one above it. Only regions whose key changed are listed. Projects are always sure, so a region is too.
 */
export interface RegionPair {
  /** `~r:<folder>` of the old model, folder path joined with "/" as the hierarchy keys it. */
  before: string;
  /** The same in the new model. */
  after: string;
  /** Old projects inside it (in its folder and every folder within) that went there. */
  projects: number;
  /**
   * Old projects inside it that were counted: all of them, removed ones too, except a project whose folder within the
   * region changed in another way (it says nothing about where the region went).
   */
  counted: number;
}

export interface ModelComparison {
  before: ModelSource;
  after: ModelSource;
  /**
   * Districts that followed their types, sorted by `before`. A district goes where more than
   * `DISTRICT_FOLLOW_SHARE` of its counted types went; each new district is taken by one old district at most (the one
   * with the most types there; on a tie the one that keeps its key). Counted with the pairs of matching step 4, which
   * itself goes by a first count. Absent in comparisons made before this field.
   */
  districts?: DistrictPair[];
  /**
   * Regions that followed their projects, sorted by `before`: the same rule as `districts`, with projects in place of
   * types (a region goes where more than `DISTRICT_FOLLOW_SHARE` of its counted projects went; each new region is taken
   * by one old region at most). Absent in comparisons made before this field.
   */
  regions?: RegionPair[];
  types: {
    /** Pairs whose ID or content changed, by new ID. Pairs not listed kept their ID and everything else. */
    matched: TypePair[];
    added: TypeRef[];
    /** Old types without any candidate. */
    removed: TypeRef[];
    ambiguous: AmbiguousType[];
  };
  projects: {
    /** Pairs whose ID or content changed, by new ID. */
    matched: ProjectPair[];
    added: ProjectRef[];
    removed: ProjectRef[];
    /** Whether packages and references were compared (both models have `analyses.references`). */
    referencesCompared: boolean;
  };
  /** Whether the state of use was compared (both models have `analyses.usage`). */
  usageCompared: boolean;
  /** Whether members were compared (both models have `members`). */
  membersCompared: boolean;
  relations: {
    /** `added` in IDs of the new model, `removed` in IDs of the old one. */
    types: ListChange<RelationChange>;
    districts: ListChange<GroupRelationChange>;
    projects: ListChange<GroupRelationChange>;
  };
  cycles: { projects: CycleChange[]; districts: CycleChange[] };
  layering: LayerViolation[];
  /** Name of every project key used above (projects of the new model, and removed ones of the old). */
  projectNames: Record<string, string>;
  /** Hints the caller gave: how many were applied and how many named unknown or repeated IDs. */
  hints?: { used: number; ignored: number };
  counts: ComparisonCounts;
}

/** The caller knows that `before` (an ID of the old model) became `after` (an ID of the new one). */
export interface TypeHint {
  before: string;
  after: string;
}

export interface CompareOptions {
  hints?: readonly TypeHint[];
}

// --- helpers on names ----------------------------------------------------------------------------

/** The name of a type without namespace, outer types and type parameters: "Repository<T>" → "Repository". */
export function simpleTypeName(name: string): string {
  let depth = 0;
  let plain = "";
  for (const c of name) {
    if (c === "<") depth++;
    else if (c === ">") depth = Math.max(0, depth - 1);
    else if (depth === 0) plain += c;
  }
  const cut = plain.replace(/`\d+$/, "");
  return cut.slice(cut.lastIndexOf(".") + 1);
}

/**
 * The signature of a member relative to its type: for the recommended IDs (`m:<P>|<TypeKey>.<rest>` of type
 * `t:<P>|<TypeKey>`) the rest, e.g. "Issue(Shop.Billing.Invoice)", which a rename of the type keeps. Otherwise the
 * member name.
 */
export function memberSignature(memberId: string, typeId: string, name: string): string {
  return memberIdSuffix(memberId, typeId) ?? name;
}

function memberIdSuffix(memberId: string, typeId: string): string | undefined {
  if (typeId.startsWith("t:") && memberId.startsWith("m:")) {
    const key = typeId.slice(2);
    if (memberId.startsWith(key, 2) && memberId.charAt(2 + key.length) === ".") return memberId.slice(3 + key.length);
  }
  return undefined;
}

const KIND_GROUP: Readonly<Record<string, string>> = { record: "class", recordStruct: "struct" };
const kindGroup = (kind: string): string => KIND_GROUP[kind] ?? kind;

function folderOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

// --- one side ------------------------------------------------------------------------------------

interface Side {
  model: Model;
  projects: Project[];
  projectRow: Map<string, number>;
  types: TypeNode[];
  typeRow: Map<string, number>;
  typeProject: Int32Array;
  plain: string[];
  /** Sorted unique member signatures per type, and the access of each; null without `members`. */
  sigs: string[][] | null;
  sigAccess: Access[][] | null;
  /** Number of types per file path. */
  fileCount: Map<string, number>;
  edgeCount: number;
  edgeFrom: Uint32Array;
  edgeTo: Uint32Array;
  edgeKind: Uint8Array;
  edgeLocations: Uint32Array;
  /** Related types of type i, as row * 2 + (0 outgoing, 1 incoming), sorted: nb[nbStart[i] .. nbStart[i + 1]). */
  nbStart: Uint32Array;
  nb: Uint32Array;
  /** Projects whose types are not judged (`analyses.usage.notJudged`). */
  notJudged: Set<string>;
  /** Projects whose references are not known (`analyses.references.notRead`). */
  notRead: Set<string>;
}

function readSide(model: Model, otherMembers?: readonly Member[]): Side {
  const projects: Project[] = [];
  const projectRow = new Map<string, number>();
  for (const p of model.projects) {
    if (projectRow.has(p.id)) continue;
    projectRow.set(p.id, projects.length);
    projects.push(p);
  }
  const types: TypeNode[] = [];
  const typeRow = new Map<string, number>();
  for (const t of model.types) {
    if (typeRow.has(t.id) || !projectRow.has(t.project)) continue;
    typeRow.set(t.id, types.length);
    types.push(t);
  }
  const tc = types.length;
  const typeProject = Int32Array.from(types, (t) => projectRow.get(t.project)!);
  const plain = types.map((t) => simpleTypeName(t.name));
  const fileCount = new Map<string, number>();
  for (const t of types) {
    const paths = new Set((t.files ?? []).map((f) => f.path));
    for (const p of paths) fileCount.set(p, (fileCount.get(p) ?? 0) + 1);
  }

  let sigs: string[][] | null = null;
  let sigAccess: Access[][] | null = null;
  if (model.members) {
    const lists: [string, Access][][] = Array.from({ length: tc }, () => []);
    let otherById: Map<string, Member> | undefined;
    for (const m of model.members) {
      const r = typeRow.get(m.type);
      if (r === undefined) continue;
      let signature = memberIdSuffix(m.id, m.type);
      // A snapshot can have the new owner while the member ID still names the old one. The exact ID
      // in the other snapshot supplies its owner key, preserving overloads as evidence for the rename.
      if (signature === undefined && otherMembers && m.id.startsWith("m:") && m.type.startsWith("t:")) {
        otherById ??= new Map(otherMembers.map((member) => [member.id, member]));
        const other = otherById.get(m.id);
        if (other?.name === m.name) signature = memberIdSuffix(m.id, other.type);
      }
      lists[r]!.push([signature ?? m.name, m.access]);
    }
    const rank = (a: Access) => ACCESS_LEVELS.indexOf(a);
    sigs = [];
    sigAccess = [];
    for (const list of lists) {
      // Equal signatures (only without the recommended IDs) keep the most visible access, whatever the row order.
      list.sort((x, y) => compareStrings(x[0], y[0]) || rank(x[1]) - rank(y[1]));
      const s: string[] = [];
      const a: Access[] = [];
      for (const [sig, access] of list) {
        if (s.length > 0 && s[s.length - 1] === sig) continue;
        s.push(sig);
        a.push(access);
      }
      sigs.push(s);
      sigAccess.push(a);
    }
  }

  // Edges merged per (from, to, kind), self-edges and dangling ones left out, as `normalizeModel` does.
  // Bucketed by `from`, then each bucket sorted by (to, kind) with the row packed into the low digits.
  const raw = model.edges.length;
  const rawFrom = new Uint32Array(raw);
  const rawSub = new Float64Array(raw);
  const rawLocations = new Uint32Array(raw);
  const bucket = new Uint32Array(tc + 1);
  let n = 0;
  for (const e of model.edges) {
    const a = typeRow.get(e.from);
    const b = typeRow.get(e.to);
    if (a === undefined || b === undefined || a === b) continue;
    rawFrom[n] = a;
    rawSub[n] = b * 8 + EDGE_KINDS.indexOf(normalizeEdgeKind(e.kind));
    rawLocations[n] = Math.max(1, Math.floor(Number(e.count)) || 1);
    bucket[a + 1]!++;
    n++;
  }
  for (let t = 0; t < tc; t++) bucket[t + 1]! += bucket[t]!;
  const packed = new Float64Array(n);
  const fill = bucket.slice(0, tc);
  for (let i = 0; i < n; i++) packed[fill[rawFrom[i]!]!++] = rawSub[i]! * n + i;
  for (let t = 0; t < tc; t++) packed.subarray(bucket[t]!, bucket[t + 1]!).sort();
  const edgeFrom = new Uint32Array(n);
  const edgeTo = new Uint32Array(n);
  const edgeKind = new Uint8Array(n);
  const edgeLocations = new Uint32Array(n);
  let ec = 0;
  for (let t = 0; t < tc; t++) {
    let last = -1;
    for (let k = bucket[t]!, end = bucket[t + 1]!; k < end; k++) {
      const sub = Math.floor(packed[k]! / n);
      const row = packed[k]! - sub * n;
      if (sub === last) {
        edgeLocations[ec - 1]! += rawLocations[row]!;
        continue;
      }
      last = sub;
      edgeFrom[ec] = t;
      edgeTo[ec] = Math.floor(sub / 8);
      edgeKind[ec] = sub % 8;
      edgeLocations[ec] = rawLocations[row]!;
      ec++;
    }
  }
  const nbStart = new Uint32Array(tc + 1);
  for (let i = 0; i < ec; i++) {
    nbStart[edgeFrom[i]! + 1]!++;
    nbStart[edgeTo[i]! + 1]!++;
  }
  for (let t = 0; t < tc; t++) nbStart[t + 1]! += nbStart[t]!;
  const nb = new Uint32Array(2 * ec);
  const cursor = nbStart.slice(0, tc);
  for (let i = 0; i < ec; i++) {
    nb[cursor[edgeFrom[i]!]!++] = edgeTo[i]! * 2;
    nb[cursor[edgeTo[i]!]!++] = edgeFrom[i]! * 2 + 1;
  }
  for (let t = 0; t < tc; t++) nb.subarray(nbStart[t]!, nbStart[t + 1]!).sort();

  return {
    model,
    projects,
    projectRow,
    types,
    typeRow,
    typeProject,
    plain,
    sigs,
    sigAccess,
    fileCount,
    edgeCount: ec,
    edgeFrom,
    edgeTo,
    edgeKind,
    edgeLocations,
    nbStart,
    nb,
    notJudged: new Set(model.analyses?.usage?.notJudged ?? []),
    notRead: new Set(model.analyses?.references?.notRead ?? []),
  };
}

function overlap(x: readonly string[], y: readonly string[]): number {
  let i = 0;
  let j = 0;
  let n = 0;
  while (i < x.length && j < y.length) {
    const c = compareStrings(x[i]!, y[j]!);
    if (c === 0) {
      n++;
      i++;
      j++;
    } else if (c < 0) i++;
    else j++;
  }
  return n;
}

function jaccard(x: readonly string[], y: readonly string[]): number {
  const n = overlap(x, y);
  return n / (x.length + y.length - n);
}

const round2 = (v: number) => Math.round(v * 100) / 100;

// --- the comparison ------------------------------------------------------------------------------

interface Scored {
  b: number;
  a: number;
  score: number;
  evidence: MatchEvidence[];
  doubts: MatchDoubt[];
  /** A small type renamed with everything it has (`smallRename` "sure"): `high` without doubts, whatever the score. */
  sure?: true;
}

/** Candidate lists longer than this (a very common name, a file of many types, a hub) are not used. */
const CANDIDATE_CAP = 50;
const SIGNATURE_CAP = 20;
const MAX_ROUNDS = 200;

class Comparer {
  readonly b2a: Int32Array;
  readonly a2b: Int32Array;
  readonly matchOf: (TypeMatch | undefined)[];
  /** Old project row → new project row, -1 when unmatched; and back. */
  readonly pB2A: Int32Array;
  readonly pA2B: Int32Array;
  readonly projectBy: (ProjectPair["by"] | undefined)[];
  /** Related types per old type, valid while the matching does not change (see `relationsOfB`). */
  private related = new Map<number, Set<number>>();
  ambiguous: Scored[] = [];
  hintsUsed = 0;
  hintsIgnored = 0;

  constructor(
    readonly B: Side,
    readonly A: Side,
  ) {
    this.b2a = new Int32Array(B.types.length).fill(-1);
    this.a2b = new Int32Array(A.types.length).fill(-1);
    this.matchOf = new Array<TypeMatch | undefined>(B.types.length);
    this.pB2A = new Int32Array(B.projects.length).fill(-1);
    this.pA2B = new Int32Array(A.projects.length).fill(-1);
    this.projectBy = new Array<ProjectPair["by"] | undefined>(B.projects.length);
  }

  pair(b: number, a: number, match: TypeMatch): void {
    this.b2a[b] = a;
    this.a2b[a] = b;
    this.matchOf[b] = match;
  }

  unpair(b: number): void {
    const a = this.b2a[b]!;
    if (a >= 0) this.a2b[a] = -1;
    this.b2a[b] = -1;
    this.matchOf[b] = undefined;
  }

  pairProject(b: number, a: number, by: ProjectPair["by"]): void {
    this.pB2A[b] = a;
    this.pA2B[a] = b;
    this.projectBy[b] = by;
  }

  // --- projects ----------------------------------------------------------------------------------

  matchProjectsByName(): void {
    const { B, A } = this;
    B.projects.forEach((p, b) => {
      const a = A.projectRow.get(p.id);
      if (a !== undefined) this.pairProject(b, a, "id");
    });
    const unique = (key: (p: Project) => string, by: ProjectPair["by"]) => {
      const fromB = new Map<string, number[]>();
      const fromA = new Map<string, number[]>();
      B.projects.forEach((p, b) => this.pB2A[b]! < 0 && push(fromB, key(p), b));
      A.projects.forEach((p, a) => this.pA2B[a]! < 0 && push(fromA, key(p), a));
      for (const [k, bs] of fromB) {
        const as = fromA.get(k);
        if (bs.length === 1 && as?.length === 1) this.pairProject(bs[0]!, as[0]!, by);
      }
    };
    unique((p) => p.path.replaceAll("\\", "/").toLowerCase(), "path");
    unique((p) => p.name.toLowerCase(), "name");
  }

  /** Unmatched old projects whose matched types went mostly to one unmatched new project (both ways at least half). */
  matchProjectsByTypes(): void {
    const { B, A } = this;
    const tally = new Map<number, Map<number, number>>();
    const matchedA = new Map<number, number>();
    for (let b = 0; b < B.types.length; b++) {
      const a = this.b2a[b]!;
      if (a < 0) continue;
      const pb = B.typeProject[b]!;
      const pa = A.typeProject[a]!;
      matchedA.set(pa, (matchedA.get(pa) ?? 0) + 1);
      if (this.pB2A[pb]! >= 0 || this.pA2B[pa]! >= 0) continue;
      let row = tally.get(pb);
      if (!row) tally.set(pb, (row = new Map()));
      row.set(pa, (row.get(pa) ?? 0) + 1);
    }
    const matchedB = new Map<number, number>();
    for (let b = 0; b < B.types.length; b++) if (this.b2a[b]! >= 0) matchedB.set(B.typeProject[b]!, (matchedB.get(B.typeProject[b]!) ?? 0) + 1);
    const choice = new Map<number, number>();
    const claims = new Map<number, number>();
    for (const [pb, row] of tally) {
      let best = -1;
      let bestCount = 0;
      let tie = false;
      for (const [pa, n] of row) {
        if (n > bestCount) {
          best = pa;
          bestCount = n;
          tie = false;
        } else if (n === bestCount) tie = true;
      }
      if (best < 0 || tie || 2 * bestCount < matchedB.get(pb)! || 2 * bestCount < matchedA.get(best)!) continue;
      choice.set(pb, best);
      claims.set(best, (claims.get(best) ?? 0) + 1);
    }
    for (const [pb, pa] of choice) if (claims.get(pa) === 1) this.pairProject(pb, pa, "types");
  }

  // --- types -------------------------------------------------------------------------------------

  applyHints(hints: readonly TypeHint[]): void {
    const { B, A } = this;
    const countB = new Map<number, number>();
    const countA = new Map<number, number>();
    const valid: [number, number][] = [];
    for (const h of hints) {
      const b = B.typeRow.get(h.before);
      const a = A.typeRow.get(h.after);
      if (b === undefined || a === undefined) {
        this.hintsIgnored++;
        continue;
      }
      valid.push([b, a]);
      countB.set(b, (countB.get(b) ?? 0) + 1);
      countA.set(a, (countA.get(a) ?? 0) + 1);
    }
    // A type named by two hints gets neither: the caller contradicts itself.
    for (const [b, a] of valid) {
      if (countB.get(b) !== 1 || countA.get(a) !== 1) {
        this.hintsIgnored++;
        continue;
      }
      this.pair(b, a, { by: "hint", confidence: "certain", evidence: [] });
      this.hintsUsed++;
    }
  }

  matchIds(): void {
    const { B, A } = this;
    for (let b = 0; b < B.types.length; b++) {
      if (this.b2a[b]! >= 0) continue;
      const a = A.typeRow.get(B.types[b]!.id);
      if (a !== undefined && this.a2b[a]! < 0) this.pair(b, a, { by: "id", confidence: "certain", evidence: [] });
    }
  }

  /** Step 2's exception: the old ID now names a stranger, while one unmatched new type has the old members. */
  contestIds(): void {
    const { B, A } = this;
    if (!B.sigs || !A.sigs) return;
    const contested: number[] = [];
    for (let b = 0; b < B.types.length; b++) {
      const a = this.b2a[b]!;
      if (a < 0 || this.matchOf[b]!.by !== "id") continue;
      const x = B.sigs[b]!;
      const y = A.sigs[a]!;
      if (x.length >= 3 && y.length >= 3 && jaccard(x, y) < 0.3) contested.push(b);
    }
    if (contested.length === 0) return;
    const bySig = new Map<string, number[]>();
    for (let a = 0; a < A.types.length; a++) if (this.a2b[a]! < 0) for (const s of A.sigs[a]!) push(bySig, s, a);
    const choice = new Map<number, number>();
    const claims = new Map<number, number>();
    for (const b of contested) {
      const seen = new Set<number>();
      for (const s of B.sigs[b]!) {
        const list = bySig.get(s);
        if (list && list.length <= SIGNATURE_CAP) for (const a of list) seen.add(a);
      }
      let best = -1;
      let bestJ = 0;
      let second = 0;
      for (const a of seen) {
        if (kindGroup(A.types[a]!.kind) !== kindGroup(B.types[b]!.kind) || A.sigs[a]!.length < 3) continue;
        const j = jaccard(B.sigs[b]!, A.sigs[a]!);
        if (j > bestJ) {
          second = bestJ;
          bestJ = j;
          best = a;
        } else if (j > second) second = j;
      }
      if (best < 0 || bestJ < 0.6 || bestJ - second < 0.2) continue;
      choice.set(b, best);
      claims.set(best, (claims.get(best) ?? 0) + 1);
    }
    // All contested pairs are opened at once and scored before any is decided, so no row order plays a part.
    const open = [...choice].filter(([, a]) => claims.get(a) === 1).map(([b, a]) => ({ b, a, old: this.b2a[b]! }));
    for (const o of open) this.unpair(o.b);
    this.related.clear();
    const scored = open.map((o) => ({ ...o, s: this.scorePair(o.b, o.a) }));
    for (const { b, a, old, s } of scored) {
      if (s) this.pair(b, a, matchOfScore(s));
      else this.pair(b, old, { by: "id", confidence: "certain", evidence: [] });
    }
    this.related.clear();
  }

  /** Related types of old type b, as codes in the new model (row * 2 + direction), only those already matched. */
  private relationsOfB(b: number): Set<number> {
    const { B } = this;
    const cached = this.related.get(b);
    if (cached) return cached;
    const out = new Set<number>();
    for (let k = B.nbStart[b]!, end = B.nbStart[b + 1]!; k < end; k++) {
      const code = B.nb[k]!;
      const m = this.b2a[code >>> 1]!;
      if (m >= 0) out.add(m * 2 + (code & 1));
    }
    this.related.set(b, out);
    return out;
  }

  /** Overlap of the related types; null when either side has no matched related type. */
  private relationSimilarity(b: number, a: number): { j: number; min: number } | null {
    const { A } = this;
    const bs = this.relationsOfB(b);
    let size = 0;
    let shared = 0;
    let prev = -1;
    for (let k = A.nbStart[a]!, end = A.nbStart[a + 1]!; k < end; k++) {
      const code = A.nb[k]!;
      if (code === prev) continue;
      prev = code;
      if (this.a2b[code >>> 1]! < 0) continue;
      size++;
      if (bs.has(code)) shared++;
    }
    if (bs.size === 0 || size === 0) return null;
    return { j: shared / (bs.size + size - shared), min: Math.min(bs.size, size) };
  }

  /**
   * The evidence that old type b is new type a (module comment, step 3); null when it is not enough. Weights:
   * full name 3.5, else simple name 1.5; a shared file 2 (1 when the file holds other types too), else a shared
   * folder 0.5; members 4 × similarity, relations 2 × similarity, both scaled down below three on either side;
   * size 0.5 × ratio; namespace 0.5; project 0.5; outer type 1. Members below 20 % similarity −2, relations below
   * 10 % −1, another kind −1, nested on one side only −1.
   */
  scorePair(b: number, a: number): Scored | null {
    const e = this.evaluate(b, a);
    if (!e || !e.content || e.score < MATCH_MIN_SCORE) return null;
    return { b, a, score: e.score, evidence: MATCH_EVIDENCE.filter((x) => e.ev.has(x)), doubts: e.doubts, ...(e.sure ? { sure: true as const } : {}) };
  }

  /**
   * How many types of each side have a member signature, for the signatures of small types (fewer than three members
   * on either side; `smallRename`), counted over all types, matched or not. Built on first use: one pass over the
   * signatures of both models.
   */
  private smallSigs: { B: Map<string, number>; A: Map<string, number> } | null = null;

  private signatureSpread(): { B: Map<string, number>; A: Map<string, number> } {
    if (this.smallSigs) return this.smallSigs;
    const sides = [this.B.sigs ?? [], this.A.sigs ?? []];
    const wanted = new Set<string>();
    for (const sigs of sides) for (const s of sigs) if (s.length > 0 && s.length < 3) for (const x of s) wanted.add(x);
    const count = (sigs: string[][]): Map<string, number> => {
      const m = new Map<string, number>();
      for (const s of sigs) for (const x of s) if (wanted.has(x)) m.set(x, (m.get(x) ?? 0) + 1);
      return m;
    };
    this.smallSigs = { B: count(sides[0]!), A: count(sides[1]!) };
    return this.smallSigs;
  }

  /**
   * A small type renamed: a type of one or two members has too few for the signal of members (three
   * at least) and usually too few relations for that of relations (two at least), so a class renamed together with its
   * file was "1 new, 1 removed". It counts as a signal beyond names and place when all of this holds:
   * - the same member signatures on both sides (one or two, all of them), and each of them is had by no other type of
   *   either model, so a common one ("Id", "Name", "Execute()") never pairs two strangers;
   * - and the same related types (at least one, all of those matched so far), or the file renamed alongside: each side
   *   in a file of its own in the same folder, the old file gone from the new model and the new one not in the old.
   *   The file alone counts only with a member that takes parameters: a property or field is just a name.
   * "sure" (the match is `high` without doubts) when both of these hold and the namespace and the project are the same;
   * "likely" (a `low` match: the lot follows, zoning, to-do list and notes do not) with one of them. Null otherwise.
   */
  private smallRename(b: number, a: number, rel: { j: number; min: number } | null): "sure" | "likely" | null {
    const { B, A } = this;
    if (!B.sigs || !A.sigs) return null;
    const x = B.sigs[b]!;
    const y = A.sigs[a]!;
    if (x.length === 0 || x.length >= 3 || x.length !== y.length || overlap(x, y) !== x.length) return null;
    const spread = this.signatureSpread();
    if (!x.every((s) => spread.B.get(s) === 1 && spread.A.get(s) === 1)) return null;
    const relations = rel !== null && rel.j === 1;
    const fb = B.types[b]!.files ?? [];
    const fa = A.types[a]!.files ?? [];
    const file =
      fb.length === 1 &&
      fa.length === 1 &&
      fb[0]!.path !== fa[0]!.path &&
      folderOf(fb[0]!.path) === folderOf(fa[0]!.path) &&
      B.fileCount.get(fb[0]!.path) === 1 &&
      A.fileCount.get(fa[0]!.path) === 1 &&
      !A.fileCount.has(fb[0]!.path) &&
      !B.fileCount.has(fa[0]!.path);
    if (!relations && !(file && x.some((s) => /\(.+\)/.test(s)))) return null;
    const place = B.types[b]!.ns === A.types[a]!.ns && this.pB2A[B.typeProject[b]!] === A.typeProject[a];
    return relations && file && place ? "sure" : "likely";
  }

  /** The signals of `scorePair` before its bar is applied; null for kinds that never match. */
  private evaluate(b: number, a: number): { score: number; ev: Set<MatchEvidence>; doubts: MatchDoubt[]; content: boolean; sure: boolean } | null {
    const { B, A } = this;
    const tb = B.types[b]!;
    const ta = A.types[a]!;
    if (kindGroup(tb.kind) !== kindGroup(ta.kind)) return null;
    const ev = new Set<MatchEvidence>();
    const doubts: MatchDoubt[] = [];
    let score = 0;
    let content = false;

    if (tb.qualifiedName === ta.qualifiedName) {
      score += 3.5;
      ev.add("fullName");
      ev.add("name");
      content = true;
    } else if (B.plain[b] === A.plain[a]) {
      score += 1.5;
      ev.add("name");
    }

    let file = 0;
    let folder = false;
    const filesB = tb.files ?? [];
    const filesA = ta.files ?? [];
    for (const fb of filesB) {
      for (const fa of filesA) {
        if (fb.path === fa.path) file = Math.max(file, B.fileCount.get(fb.path) === 1 && A.fileCount.get(fa.path) === 1 ? 2 : 1);
        else if (folderOf(fb.path) === folderOf(fa.path)) folder = true;
      }
    }
    if (file > 0) {
      score += file;
      ev.add("file");
      if (file === 2) content = true;
    } else if (folder) {
      score += 0.5;
      ev.add("folder");
    }

    if (B.sigs && A.sigs) {
      const x = B.sigs[b]!;
      const y = A.sigs[a]!;
      if (x.length > 0 && y.length > 0) {
        const j = jaccard(x, y);
        const min = Math.min(x.length, y.length);
        if (j >= 0.2) {
          score += 4 * j * Math.min(1, min / 3);
          if (j >= 0.5) {
            ev.add("members");
            // Two members ("Id", "Name") are too common to tell types apart on their own.
            if (min >= 3) content = true;
          }
        } else if (min >= 2) {
          score -= 2;
          doubts.push("membersDiffer");
        }
      }
    }

    const rel = this.relationSimilarity(b, a);
    if (rel) {
      if (rel.j >= 0.1) {
        score += 2 * rel.j * Math.min(1, rel.min / 3);
        if (rel.j >= 0.5 && rel.min >= 2) {
          ev.add("relations");
          content = true;
        }
      } else if (rel.min >= 3) {
        score -= 1;
        doubts.push("relationsDiffer");
      }
    }

    const locB = Math.max(1, tb.metrics?.loc ?? 1);
    const locA = Math.max(1, ta.metrics?.loc ?? 1);
    const ratio = Math.min(locB, locA) / Math.max(locB, locA);
    score += 0.5 * ratio;
    if (ratio >= 0.8) ev.add("size");
    if (tb.ns === ta.ns) {
      score += 0.5;
      ev.add("namespace");
    }
    if (this.pB2A[B.typeProject[b]!] === A.typeProject[a]) {
      score += 0.5;
      ev.add("project");
    }
    if (tb.kind !== ta.kind) {
      score -= 1;
      doubts.push("kindChanged");
    }
    const outerB = tb.outer ? B.typeRow.get(tb.outer) : undefined;
    const outerA = ta.outer ? A.typeRow.get(ta.outer) : undefined;
    if (outerB !== undefined && outerA !== undefined) {
      if (this.b2a[outerB] === outerA) {
        score += 1;
        ev.add("outer");
        // The same simple name inside the outer type it was matched with: the same place relative to its outer type,
        // as when a namespace or the outer type was renamed.
        if (B.plain[b] === A.plain[a]) content = true;
      }
    } else if ((outerB === undefined) !== (outerA === undefined)) {
      score -= 1;
      doubts.push("nestingChanged");
    }

    // A small type has too few members and relations for the signals above.
    let sure = false;
    if (!content) {
      const small = this.smallRename(b, a, rel);
      if (small) {
        content = true;
        sure = small === "sure";
        // Its few related types agreed: a signal it went by, though too few for the signal of relations above.
        if (rel && rel.j === 1) ev.add("relations");
      }
    }

    return { score: round2(score), ev, doubts, content, sure };
  }

  /** All scored pairs of unmatched types that share a name, a file, a member signature or a related type. */
  candidates(): Scored[] {
    const { B, A } = this;
    this.related.clear();
    const byFull = new Map<string, number[]>();
    const byName = new Map<string, number[]>();
    const byFile = new Map<string, number[]>();
    const bySig = new Map<string, number[]>();
    const byRelated = new Map<number, number[]>();
    for (let a = 0; a < A.types.length; a++) {
      if (this.a2b[a]! >= 0) continue;
      const t = A.types[a]!;
      push(byFull, t.qualifiedName, a);
      push(byName, `${kindGroup(t.kind)}|${A.plain[a]}`, a);
      for (const p of new Set((t.files ?? []).map((f) => f.path))) push(byFile, p, a);
      if (A.sigs) for (const s of A.sigs[a]!) push(bySig, s, a);
      let last = -1;
      for (let k = A.nbStart[a]!, end = A.nbStart[a + 1]!; k < end; k++) {
        const row = A.nb[k]! >>> 1;
        if (row === last || this.a2b[row]! < 0) continue;
        last = row;
        push(byRelated, row, a);
      }
    }
    const out: Scored[] = [];
    for (let b = 0; b < B.types.length; b++) {
      if (this.b2a[b]! >= 0) continue;
      const t = B.types[b]!;
      const seen = new Set<number>();
      const add = (list: number[] | undefined, cap = CANDIDATE_CAP) => {
        if (list && list.length <= cap) for (const a of list) seen.add(a);
      };
      add(byFull.get(t.qualifiedName));
      add(byName.get(`${kindGroup(t.kind)}|${B.plain[b]}`));
      for (const f of t.files ?? []) add(byFile.get(f.path));
      if (B.sigs && A.sigs) for (const s of B.sigs[b]!) add(bySig.get(s), SIGNATURE_CAP);
      for (let k = B.nbStart[b]!, end = B.nbStart[b + 1]!; k < end; k++) {
        const m = this.b2a[B.nb[k]! >>> 1]!;
        if (m >= 0) add(byRelated.get(m));
      }
      for (const a of seen) {
        const s = this.scorePair(b, a);
        if (s) out.push(s);
      }
    }
    return out;
  }

  /**
   * Takes mutual best pairs with a clear lead, in rounds; returns the pairs left undecided. With `only`, just the pairs
   * of those old types are taken; the others still compete, so such a pair needs the same lead over all of them.
   */
  settle(pairs: Scored[], only?: ReadonlySet<number>): Scored[] {
    let live = pairs;
    for (let round = 0; round < MAX_ROUNDS && live.length > 0; round++) {
      const bestB = new Map<number, number>();
      const secondB = new Map<number, number>();
      const bestA = new Map<number, number>();
      const secondA = new Map<number, number>();
      for (const c of live) {
        rank(bestB, secondB, c.b, c.score);
        rank(bestA, secondA, c.a, c.score);
      }
      const lead = (best: Map<number, number>, second: Map<number, number>, key: number, score: number) => score === best.get(key) && (second.get(key) ?? -Infinity) <= score - MATCH_MARGIN;
      const taken = live.filter((c) => (!only || only.has(c.b)) && lead(bestB, secondB, c.b, c.score) && lead(bestA, secondA, c.a, c.score));
      if (taken.length === 0) break;
      for (const c of taken) this.pair(c.b, c.a, matchOfScore(c));
      this.related.clear();
      live = live.filter((c) => this.b2a[c.b]! < 0 && this.a2b[c.a]! < 0);
    }
    return live;
  }

  matchByEvidence(): void {
    this.settle(this.candidates());
    // Once more: the pairs just found make the relations of their neighbours comparable.
    this.ambiguous = this.settle(this.candidates());
  }

  /**
   * Matching step 4 (module comment): an unmatched top-level old type and the one unmatched top-level new type of the
   * same simple name and kind at the same place inside the district its own district followed (`successorOf`).
   * Everything is scored before anything is paired, so the row order plays no part. Where either side has more than
   * one type of that name and kind there, or where a type takes part in an undecided pair of step 3, nobody is paired
   * and the old types are listed under `ambiguous`. Returns the old types paired.
   */
  matchInDistricts(follow: DistrictFollow): number[] {
    const { B, A } = this;
    if (follow.moved.size === 0) return [];
    const undecidedB = new Set<number>();
    const contestedA = new Set<number>();
    for (const s of this.ambiguous) {
      undecidedB.add(s.b);
      contestedA.add(s.a);
    }
    const fromB = new Map<string, number[]>();
    const sureOf = new Map<number, boolean>();
    for (let b = 0; b < B.types.length; b++) {
      if (this.b2a[b]! >= 0) continue;
      const t = B.types[b]!;
      if (t.outer) continue;
      const to = successorOf(follow, B.projects[B.typeProject[b]!]!.id, t.ns);
      if (!to) continue;
      push(fromB, `${to.pa}|${to.ns}|${t.kind}|${B.plain[b]}`, b);
      sureOf.set(b, to.sure);
    }
    if (fromB.size === 0) return [];
    const toA = new Map<string, number[]>();
    for (let a = 0; a < A.types.length; a++) {
      if (this.a2b[a]! >= 0) continue;
      const t = A.types[a]!;
      if (t.outer) continue;
      const key = `${A.typeProject[a]!}|${t.ns}|${t.kind}|${A.plain[a]}`;
      if (fromB.has(key)) push(toA, key, a);
    }
    this.related.clear();
    const score = (b: number, a: number): Scored | null => {
      const e = this.evaluate(b, a);
      if (!e) return null;
      e.ev.add("district");
      const s = round2(e.score + DISTRICT_PLACE_SCORE);
      return s < MATCH_MIN_SCORE ? null : { b, a, score: s, evidence: MATCH_EVIDENCE.filter((x) => e.ev.has(x)), doubts: e.doubts };
    };
    const taken: Scored[] = [];
    for (const [key, bs] of fromB) {
      const as = toA.get(key);
      if (!as) continue;
      if (bs.length === 1 && as.length === 1 && !undecidedB.has(bs[0]!) && !contestedA.has(as[0]!)) {
        const s = score(bs[0]!, as[0]!);
        if (s) taken.push(s);
        continue;
      }
      for (const b of bs) {
        if (undecidedB.has(b)) continue;
        for (const a of as) {
          const s = score(b, a);
          if (s) this.ambiguous.push(s);
        }
      }
    }
    for (const s of taken) {
      // Only a district whose majority holds with sure matches makes the type sure: that is what zoning follows.
      const m: TypeMatch = { by: "evidence", confidence: sureOf.get(s.b) && s.doubts.length === 0 ? "high" : "low", score: s.score, evidence: s.evidence };
      if (s.doubts.length > 0) m.doubts = s.doubts;
      this.pair(s.b, s.a, m);
    }
    this.related.clear();
    return taken.map((s) => s.b);
  }

  /**
   * Matching step 4, nested types: the evidence step once more for the unmatched nested types of
   * the old types `outers` (those step 4 paired). Their outer type is matched now, so the same simple name inside the
   * outer type it was matched with counts (`evaluate`, signal `outer`), with the same scores, bar and lead as in step 3.
   * Every unmatched type competes, but only these nested types are taken; a nested type of one taken is tried in the
   * next round. A nested type still undecided is listed under `ambiguous` with its new candidates. Returns the number
   * of pairs taken.
   */
  matchNestedBelow(outers: readonly number[]): number {
    const { B } = this;
    const inner = new Map<number, number[]>();
    for (let b = 0; b < B.types.length; b++) {
      const outer = B.types[b]!.outer;
      const row = outer ? B.typeRow.get(outer) : undefined;
      if (row !== undefined) push(inner, row, b);
    }
    let total = 0;
    let fresh = outers;
    while (fresh.length > 0 && inner.size > 0) {
      const only = new Set<number>();
      for (const o of fresh) for (const b of inner.get(o) ?? []) if (this.b2a[b]! < 0) only.add(b);
      if (only.size === 0) break;
      const live = this.settle(this.candidates(), only);
      const taken = [...only].filter((b) => this.b2a[b]! >= 0);
      const undecided = live.filter((s) => only.has(s.b));
      if (undecided.length > 0) {
        const again = new Set(undecided.map((s) => s.b));
        this.ambiguous = [...this.ambiguous.filter((s) => !again.has(s.b)), ...undecided];
      }
      total += taken.length;
      fresh = taken;
    }
    return total;
  }

  /**
   * The same place inside a sure district: a `low` pair found by evidence becomes `high` (signal
   * `district`) when it has no doubts, the new type has the same simple name and the same place inside the district its
   * old district followed (`successorOf`: the rest of the namespace kept; top-level on both sides, or nested in the
   * outer type its old outer type was matched with), and that district is `sure`. Score and pairing stay as they are.
   * Runs after the last count of the districts and changes nothing they were counted with, so a district is never made
   * sure by the pairs it raises. Returns the number of pairs raised.
   */
  raiseInDistricts(follow: DistrictFollow): number {
    const { B, A } = this;
    if (follow.moved.size === 0) return 0;
    let raised = 0;
    for (let b = 0; b < B.types.length; b++) {
      const a = this.b2a[b]!;
      const m = this.matchOf[b];
      if (a < 0 || !m || m.by !== "evidence" || m.confidence !== "low" || (m.doubts?.length ?? 0) > 0) continue;
      const tb = B.types[b]!;
      const ta = A.types[a]!;
      if (B.plain[b] !== A.plain[a]) continue;
      const outerB = tb.outer ? B.typeRow.get(tb.outer) : undefined;
      const outerA = ta.outer ? A.typeRow.get(ta.outer) : undefined;
      const sameLevel = tb.outer ? outerB !== undefined && outerA !== undefined && this.b2a[outerB] === outerA : !ta.outer;
      if (!sameLevel) continue;
      const to = successorOf(follow, B.projects[B.typeProject[b]!]!.id, tb.ns);
      if (!to || !to.sure || to.pa !== A.typeProject[a] || to.ns !== ta.ns) continue;
      const evidence = MATCH_EVIDENCE.filter((x) => x === "district" || m.evidence.includes(x));
      this.matchOf[b] = { ...m, confidence: "high", evidence };
      raised++;
    }
    return raised;
  }
}

/** What the same place inside a followed district adds to the score (matching step 4). */
const DISTRICT_PLACE_SCORE = 2;

/**
 * Where an old namespace went, for matching step 4: the district it followed (`DistrictFollow.moved`), or, for a
 * district none of whose counted types was matched, the district the nearest district above it followed, with the
 * part of the namespace below that district kept (`Shop.Billing.Enums` when `Shop.Billing` became `Shop.Invoicing`:
 * `Shop.Invoicing.Enums`). Null when the district stayed, split or follows nobody, or when a district above it on the
 * way did.
 */
function successorOf(follow: DistrictFollow, projectId: string, ns: string): { pa: number; ns: string; sure: boolean } | null {
  const chain = ns === "" ? [""] : namespaceChain(ns);
  for (let i = chain.length - 1; i >= 0; i--) {
    const prefix = chain[i]!;
    const key = namespaceId(projectId, prefix);
    const m = follow.moved.get(key);
    if (m) {
      const rest = ns.slice(prefix.length);
      return { pa: m.pa, ns: m.ns === "" ? rest.slice(1) : m.ns + rest, sure: m.sure };
    }
    if (follow.informed.has(key)) return null;
  }
  return null;
}

function matchOfScore(s: Scored): TypeMatch {
  const m: TypeMatch = { by: "evidence", confidence: (s.score >= MATCH_HIGH_SCORE || s.sure === true) && s.doubts.length === 0 ? "high" : "low", score: s.score, evidence: s.evidence };
  if (s.doubts.length > 0) m.doubts = s.doubts;
  return m;
}

function rank(best: Map<number, number>, second: Map<number, number>, key: number, score: number): void {
  const b = best.get(key);
  if (b === undefined) best.set(key, score);
  else if (score > b) {
    second.set(key, b);
    best.set(key, score);
  } else {
    const s = second.get(key);
    if (s === undefined || score > s) second.set(key, score);
  }
}

/** Binary search in a sorted array. */
function contains(sorted: Float64Array, value: number): boolean {
  let lo = 0;
  let hi = sorted.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const v = sorted[mid]!;
    if (v === value) return true;
    if (v < value) lo = mid + 1;
    else hi = mid - 1;
  }
  return false;
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

// --- changes -------------------------------------------------------------------------------------

function listChange(before: readonly string[], after: readonly string[]): ListChange<string> | undefined {
  if (before.length === after.length && before.every((x, i) => x === after[i])) return undefined;
  const b = [...new Set(before)].sort(compareStrings);
  const a = [...new Set(after)].sort(compareStrings);
  const added = a.filter((x) => !b.includes(x));
  const removed = b.filter((x) => !a.includes(x));
  return added.length > 0 || removed.length > 0 ? { added, removed } : undefined;
}

function usageState(side: Side, row: number): string | undefined {
  if (!side.model.analyses?.usage) return undefined;
  const t = side.types[row]!;
  const p = side.projects[side.typeProject[row]!]!;
  if (t.generated || p.isTest || p.outputKind === "test" || side.notJudged.has(p.id)) return undefined;
  return t.usage?.state ?? "used";
}

function typeChanges(c: Comparer, b: number, a: number): TypeChanges {
  const { B, A } = c;
  const tb = B.types[b]!;
  const ta = A.types[a]!;
  const ch: TypeChanges = {};
  if (tb.name !== ta.name) ch.name = { before: tb.name, after: ta.name };
  if (tb.ns !== ta.ns) ch.namespace = { before: tb.ns, after: ta.ns };
  if (c.pB2A[B.typeProject[b]!] !== A.typeProject[a]) ch.project = { before: tb.project, after: ta.project };
  if (tb.kind !== ta.kind) ch.kind = { before: tb.kind, after: ta.kind };
  if (tb.access !== ta.access) ch.access = { before: tb.access, after: ta.access };
  if (tb.role?.value !== ta.role?.value) {
    const role: OptionalChange<string> = {};
    if (tb.role) role.before = tb.role.value;
    if (ta.role) role.after = ta.role.value;
    ch.role = role;
  }
  const locB = tb.metrics?.loc ?? 0;
  const locA = ta.metrics?.loc ?? 0;
  if (locB !== locA) ch.loc = { before: locB, after: locA };
  const memB = tb.metrics?.members ?? 0;
  const memA = ta.metrics?.members ?? 0;
  if (memB !== memA) ch.members = { before: memB, after: memA };
  if (B.sigs && A.sigs && B.sigAccess && A.sigAccess) {
    const x = B.sigs[b]!;
    const y = A.sigs[a]!;
    const added: string[] = [];
    const removed: string[] = [];
    const access: { member: string; before: Access; after: Access }[] = [];
    let i = 0;
    let j = 0;
    while (i < x.length || j < y.length) {
      const cmp = i >= x.length ? 1 : j >= y.length ? -1 : compareStrings(x[i]!, y[j]!);
      if (cmp === 0) {
        const before = B.sigAccess[b]![i]!;
        const after = A.sigAccess[a]![j]!;
        if (before !== after) access.push({ member: x[i]!, before, after });
        i++;
        j++;
      } else if (cmp < 0) removed.push(x[i++]!);
      else added.push(y[j++]!);
    }
    if (added.length > 0) ch.membersAdded = added;
    if (removed.length > 0) ch.membersRemoved = removed;
    if (access.length > 0) ch.memberAccess = access;
  }
  const modifiers = listChange(tb.modifiers ?? [], ta.modifiers ?? []);
  if (modifiers) ch.modifiers = modifiers;
  const files = listChange(
    (tb.files ?? []).map((f) => f.path),
    (ta.files ?? []).map((f) => f.path),
  );
  if (files) ch.files = files;
  const ub = usageState(B, b);
  const ua = usageState(A, a);
  if (ub !== undefined && ua !== undefined && ub !== ua) ch.usage = { before: ub, after: ua };
  return ch;
}

function packageKey(p: PackageUse): string {
  return p.name.toLowerCase();
}

function projectChanges(c: Comparer, b: number, a: number, references: boolean): ProjectChanges {
  const pb = c.B.projects[b]!;
  const pa = c.A.projects[a]!;
  const ch: ProjectChanges = {};
  if (pb.name !== pa.name) ch.name = { before: pb.name, after: pa.name };
  if (pb.path !== pa.path) ch.path = { before: pb.path, after: pa.path };
  if ((pb.folder ?? null) !== (pa.folder ?? null)) {
    const folder: OptionalChange<string> = {};
    if (pb.folder) folder.before = pb.folder;
    if (pa.folder) folder.after = pa.folder;
    ch.folder = folder;
  }
  if (pb.isTest !== pa.isTest) ch.isTest = { before: pb.isTest, after: pa.isTest };
  if (pb.analyzed !== pa.analyzed) ch.analyzed = { before: pb.analyzed, after: pa.analyzed };
  if (pb.outputKind !== pa.outputKind) {
    const kind: OptionalChange<string> = {};
    if (pb.outputKind) kind.before = pb.outputKind;
    if (pa.outputKind) kind.after = pa.outputKind;
    ch.outputKind = kind;
  }
  if (references && !c.B.notRead.has(pb.id) && !c.A.notRead.has(pa.id)) {
    const before = new Map((pb.packages ?? []).map((p) => [packageKey(p), p]));
    const after = new Map((pa.packages ?? []).map((p) => [packageKey(p), p]));
    const byName = (x: PackageUse, y: PackageUse) => compareStrings(packageKey(x), packageKey(y));
    const added = [...after].filter(([k]) => !before.has(k)).map(([, p]) => p).sort(byName);
    const removed = [...before].filter(([k]) => !after.has(k)).map(([, p]) => p).sort(byName);
    const changed: PackageChange[] = [];
    for (const [k, p] of after) {
      const old = before.get(k);
      if (!old) continue;
      const v0 = old.version ?? old.resolved;
      const v1 = p.version ?? p.resolved;
      if (v0 === v1) continue;
      const pc: PackageChange = { name: p.name };
      if (v0 !== undefined) pc.before = v0;
      if (v1 !== undefined) pc.after = v1;
      changed.push(pc);
    }
    changed.sort((x, y) => compareStrings(x.name.toLowerCase(), y.name.toLowerCase()));
    if (added.length + removed.length + changed.length > 0) ch.packages = { added, removed, changed };
    const outside = keyedChange(pb.outsideProjects ?? [], pa.outsideProjects ?? [], (o) => o.path.toLowerCase());
    if (outside) ch.outsideProjects = outside;
    const unresolved = keyedChange(pb.unresolved ?? [], pa.unresolved ?? [], (u) => `${u.kind}|${u.name}|${u.path ?? ""}`.toLowerCase());
    if (unresolved) ch.unresolved = unresolved;
  }
  return ch;
}

function keyedChange<T>(before: readonly T[], after: readonly T[], key: (x: T) => string): ListChange<T> | undefined {
  const b = new Map(before.map((x) => [key(x), x]));
  const a = new Map(after.map((x) => [key(x), x]));
  const order = (x: [string, T], y: [string, T]) => compareStrings(x[0], y[0]);
  const added = [...a].filter(([k]) => !b.has(k)).sort(order).map(([, x]) => x);
  const removed = [...b].filter(([k]) => !a.has(k)).sort(order).map(([, x]) => x);
  return added.length > 0 || removed.length > 0 ? { added, removed } : undefined;
}

// --- relations, cycles, layering -------------------------------------------------------------------

interface GroupSum {
  edges: number;
  locations: number;
}

/** Type relations summed per pair of groups (`groupOf` per type row); relations inside one group are left out. */
function sumGroups(side: Side, groupOf: Int32Array, groups: number): Map<number, GroupSum> {
  const out = new Map<number, GroupSum>();
  for (let e = 0; e < side.edgeCount; e++) {
    const f = groupOf[side.edgeFrom[e]!]!;
    const t = groupOf[side.edgeTo[e]!]!;
    if (f === t) continue;
    const key = f * groups + t;
    const s = out.get(key);
    if (s) {
      s.edges++;
      s.locations += side.edgeLocations[e]!;
    } else out.set(key, { edges: 1, locations: side.edgeLocations[e]! });
  }
  return out;
}

/** Strongly connected components (Tarjan, iterative) of a graph given as pair keys `from * n + to`. */
function components(n: number, pairs: Iterable<number>): Int32Array {
  const start = new Uint32Array(n + 1);
  const list: number[] = [];
  for (const k of pairs) {
    list.push(k);
    start[Math.floor(k / n) + 1]!++;
  }
  for (let v = 0; v < n; v++) start[v + 1]! += start[v]!;
  const adj = new Uint32Array(list.length);
  const cursor = start.slice(0, n);
  for (const k of list) adj[cursor[Math.floor(k / n)]!++] = k % n;

  const comp = new Int32Array(n).fill(-1);
  const index = new Int32Array(n).fill(-1);
  const low = new Int32Array(n);
  const onStack = new Uint8Array(n);
  const stack = new Int32Array(n);
  const callNode = new Int32Array(n);
  const callEdge = new Uint32Array(n);
  let sp = 0;
  let counter = 0;
  let count = 0;
  for (let s = 0; s < n; s++) {
    if (index[s]! >= 0) continue;
    let depth = 0;
    callNode[depth] = s;
    callEdge[depth++] = start[s]!;
    index[s] = low[s] = counter++;
    stack[sp++] = s;
    onStack[s] = 1;
    while (depth > 0) {
      const v = callNode[depth - 1]!;
      const e = callEdge[depth - 1]!;
      if (e < start[v + 1]!) {
        callEdge[depth - 1] = e + 1;
        const w = adj[e]!;
        if (index[w]! < 0) {
          index[w] = low[w] = counter++;
          stack[sp++] = w;
          onStack[w] = 1;
          callNode[depth] = w;
          callEdge[depth++] = start[w]!;
        } else if (onStack[w]) low[v] = Math.min(low[v]!, index[w]!);
        continue;
      }
      if (low[v] === index[v]) {
        let w: number;
        do {
          w = stack[--sp]!;
          onStack[w] = 0;
          comp[w] = count;
        } while (w !== v);
        count++;
      }
      depth--;
      if (depth > 0) {
        const u = callNode[depth - 1]!;
        low[u] = Math.min(low[u]!, low[v]!);
      }
    }
  }
  return comp;
}

function cycleChanges(n: number, keys: string[], before: Map<number, GroupSum>, after: Map<number, GroupSum>, present: { before: Uint8Array; after: Uint8Array }): CycleChange[] {
  const cb = components(n, before.keys());
  const ca = components(n, after.keys());
  const groupsOf = (comp: Int32Array, live: Uint8Array) => {
    const m = new Map<number, number[]>();
    for (let v = 0; v < n; v++) if (live[v]) push(m, comp[v]!, v);
    return [...m.values()].filter((g) => g.length >= 2);
  };
  const sizeOf = (comp: Int32Array) => {
    const s = new Map<number, number>();
    for (let v = 0; v < n; v++) s.set(comp[v]!, (s.get(comp[v]!) ?? 0) + 1);
    return s;
  };
  const sizeB = sizeOf(cb);
  const sizeA = sizeOf(ca);
  // New relations inside a component of the new model, per component, in one pass.
  const addedInside = new Map<number, { from: string; to: string }[]>();
  for (const k of after.keys()) {
    const f = Math.floor(k / n);
    const t = k % n;
    if (ca[f] === ca[t] && !before.has(k)) push(addedInside, ca[f]!, { from: keys[f]!, to: keys[t]! });
  }
  const out: CycleChange[] = [];
  for (const group of groupsOf(ca, present.after)) {
    const seen = new Map<number, number>();
    for (const v of group) if (present.before[v] && sizeB.get(cb[v]!)! >= 2) seen.set(cb[v]!, (seen.get(cb[v]!) ?? 0) + 1);
    if (seen.size === 1 && [...seen][0]![1] === group.length && sizeB.get(cb[group[0]!]!) === group.length) continue;
    const state = [...seen.values()].some((k) => k >= 2) ? "changed" : "new";
    const added = (addedInside.get(ca[group[0]!]!) ?? []).sort((x, y) => compareStrings(x.from, y.from) || compareStrings(x.to, y.to));
    out.push({ members: group.map((v) => keys[v]!).sort(compareStrings), state, added });
  }
  for (const group of groupsOf(cb, present.before)) {
    const seen = new Map<number, number>();
    for (const v of group) if (present.after[v] && sizeA.get(ca[v]!)! >= 2) seen.set(ca[v]!, (seen.get(ca[v]!) ?? 0) + 1);
    if ([...seen.values()].some((k) => k >= 2)) continue;
    out.push({ members: group.map((v) => keys[v]!).sort(compareStrings), state: "gone", added: [] });
  }
  return out.sort((x, y) => compareStrings(x.members.join("\n"), y.members.join("\n")) || compareStrings(x.state, y.state));
}

function groupDiff(keys: string[], n: number, before: Map<number, GroupSum>, after: Map<number, GroupSum>): ListChange<GroupRelationChange> {
  const make = (k: number, s: GroupSum): GroupRelationChange => ({ from: keys[Math.floor(k / n)]!, to: keys[k % n]!, edges: s.edges, locations: s.locations });
  const order = (x: GroupRelationChange, y: GroupRelationChange) => compareStrings(x.from, y.from) || compareStrings(x.to, y.to);
  const added: GroupRelationChange[] = [];
  const removed: GroupRelationChange[] = [];
  for (const [k, s] of after) if (!before.has(k)) added.push(make(k, s));
  for (const [k, s] of before) if (!after.has(k)) removed.push(make(k, s));
  return { added: added.sort(order), removed: removed.sort(order) };
}

interface Ranked {
  rank: Int32Array;
  cycle: Int32Array;
  /** Flow per project pair key `from * projects + to`. */
  flow: Map<number, Flow>;
}

/** The dependency rank of the projects exactly as `deriveModel` computes it (same edges, weights and order). */
function rankProjects(side: Side): Ranked {
  const pc = side.projects.length;
  const weights = new Map<number, number>();
  for (let e = 0; e < side.edgeCount; e++) {
    const f = side.typeProject[side.edgeFrom[e]!]!;
    const t = side.typeProject[side.edgeTo[e]!]!;
    if (f === t) continue;
    const key = f * pc + t;
    weights.set(key, (weights.get(key) ?? 0) + side.edgeLocations[e]!);
  }
  const keys = [...weights.keys()].sort((x, y) => x - y);
  const edges = keys.map((k) => ({ from: Math.floor(k / pc), to: k % pc, weight: weights.get(k)! }));
  const lower = side.projects.map((p) => p.name.toLowerCase());
  const order = side.projects
    .map((_, p) => p)
    .sort((a, b) => compareLabels(lower[a]!, side.projects[a]!.name, lower[b]!, side.projects[b]!.name) || compareStrings(side.projects[a]!.id, side.projects[b]!.id));
  const ranked = dependencyRank(pc, edges, order);
  const flow = new Map<number, Flow>();
  keys.forEach((k, i) => flow.set(k, ranked.flow[i]!));
  return { rank: ranked.rank, cycle: ranked.cycle, flow };
}

/** The dependency rank per project row, as `deriveModel` gives it in `projectRank`. Exposed for tests. */
export function projectRanks(model: Model): Int32Array {
  return rankProjects(readSide(model)).rank;
}

// --- districts -----------------------------------------------------------------------------------

/** Where the old districts went: the pairs of `ModelComparison.districts`, and what matching step 4 needs of them. */
interface DistrictFollow {
  pairs: DistrictPair[];
  /** Old district key of every pair → the new project row and namespace it went to, and `DistrictPair.sure`. */
  moved: Map<string, { pa: number; ns: string; sure: boolean }>;
  /** Old district keys some of whose counted types were matched: whether they stayed, went or split, they know it. */
  informed: Set<string>;
}

/**
 * Where the districts went: every namespace of the old model and every namespace above it (the
 * district `Shop` of `Shop.Billing.Invoice`) follows the majority of the old types inside it. A type tells where a
 * district went by the part of its namespace below the district: `Shop.Billing.Internal` → `Shop.Invoicing.Internal`
 * says that `Shop.Billing` became `Shop.Invoicing`; a type whose part below changed too (`Shop.Billing.Internal` →
 * `Shop.Ledger`) says nothing about `Shop` and is not counted there. Removed and ambiguous types count, so a district
 * most of whose types are gone stays where it is.
 *
 * Two traps are closed by claims: every old district claims its own key with the types that stayed in it, and the
 * district its majority went to with those types. The claims are taken strongest first, one per old district and one
 * per new key. So a district whose types split into two goes to neither (no majority), two districts that merged give
 * the new one to the larger, and a new district under the old name of a renamed one does not inherit: the renamed one
 * took its own types with it, and the key it leaves has no old district any more.
 */
function districtFollow(c: Comparer): DistrictFollow {
  const { B, A } = c;
  // Old types grouped by (old project, old namespace, new project, new namespace): the prefixes of a namespace are
  // worked out once per group, not once per type.
  type Group = { pb: number; nb: string; pa: number; na: string; n: number; sure: number };
  const nsB = new Map<string, number>();
  const nsA = new Map<string, number>();
  const intern = (table: Map<string, number>, ns: string) => {
    let i = table.get(ns);
    if (i === undefined) table.set(ns, (i = table.size));
    return i;
  };
  // Keyed by numbers in two steps: a string key per type costs more than the rest of this function.
  const groups = new Map<number, Map<number, Group>>();
  const list: Group[] = [];
  const spanA = A.types.length + 1;
  for (let b = 0; b < B.types.length; b++) {
    const a = c.b2a[b]!;
    const pb = B.typeProject[b]!;
    const nb = B.types[b]!.ns;
    const pa = a >= 0 ? A.typeProject[a]! : -1;
    const na = a >= 0 ? A.types[a]!.ns : "";
    const outer = pb * (B.types.length + 1) + intern(nsB, nb);
    const inner = (pa + 1) * spanA + (a >= 0 ? intern(nsA, na) : 0);
    let row = groups.get(outer);
    if (!row) groups.set(outer, (row = new Map()));
    let g = row.get(inner);
    if (!g) {
      row.set(inner, (g = { pb, nb, pa, na, n: 0, sure: 0 }));
      list.push(g);
    }
    g.n++;
    if (a >= 0 && c.matchOf[b]!.confidence !== "low") g.sure++;
  }
  const tallies = new Map<string, { counted: number; to: Map<string, { n: number; sure: number; pa: number; ns: string }> }>();
  for (const g of list) {
    for (const prefix of g.nb === "" ? [""] : namespaceChain(g.nb)) {
      const rest = g.nb.slice(prefix.length);
      let target: string | null = null;
      if (g.pa >= 0) {
        if (rest === "") target = g.na;
        else if (g.na.length > rest.length && g.na.endsWith(rest)) target = g.na.slice(0, g.na.length - rest.length);
        else continue;
      }
      const from = namespaceId(B.projects[g.pb]!.id, prefix);
      let tally = tallies.get(from);
      if (!tally) tallies.set(from, (tally = { counted: 0, to: new Map() }));
      tally.counted += g.n;
      if (target === null) continue;
      const to = namespaceId(A.projects[g.pa]!.id, target);
      const v = tally.to.get(to);
      if (v) {
        v.n += g.n;
        v.sure += g.sure;
      } else tally.to.set(to, { n: g.n, sure: g.sure, pa: g.pa, ns: target });
    }
  }
  interface Claim {
    from: string;
    to: string;
    n: number;
    sure: number;
    counted: number;
    pa: number;
    ns: string;
  }
  const claims: Claim[] = [];
  const informed = new Set<string>();
  for (const [from, tally] of tallies) {
    if (tally.to.size > 0) informed.add(from);
    const own = tally.to.get(from);
    claims.push({ from, to: from, n: own?.n ?? 0, sure: own?.sure ?? 0, counted: tally.counted, pa: -1, ns: "" });
    let best: string | null = null;
    let bv: { n: number; sure: number; pa: number; ns: string } | null = null;
    for (const [to, v] of tally.to) {
      if (!bv || v.n > bv.n || (v.n === bv.n && compareStrings(to, best!) < 0)) {
        best = to;
        bv = v;
      }
    }
    if (best !== null && bv && best !== from && bv.n > tally.counted * DISTRICT_FOLLOW_SHARE) claims.push({ from, to: best, n: bv.n, sure: bv.sure, counted: tally.counted, pa: bv.pa, ns: bv.ns });
  }
  const pairs: DistrictPair[] = [];
  const moved: DistrictFollow["moved"] = new Map();
  for (const k of takeClaims(claims)) {
    const sure = k.sure > k.counted * DISTRICT_FOLLOW_SHARE;
    pairs.push({ before: k.from, after: k.to, types: k.n, counted: k.counted, sure });
    moved.set(k.from, { pa: k.pa, ns: k.ns, sure });
  }
  return { pairs: pairs.sort((x, y) => compareStrings(x.before, y.before)), moved, informed };
}

/**
 * The claims of old groups on new keys (`districtFollow`, `regionFollow`) taken strongest first, one per old group and
 * one per new key; on a tie the group that keeps its key, then by keys, so the result does not depend on order.
 * Returns the claims taken whose key changed.
 */
function takeClaims<C extends { from: string; to: string; n: number }>(claims: C[]): C[] {
  claims.sort((x, y) => y.n - x.n || Number(x.from !== x.to) - Number(y.from !== y.to) || compareStrings(x.from, y.from) || compareStrings(x.to, y.to));
  const decided = new Set<string>();
  const taken = new Set<string>();
  const out: C[] = [];
  for (const k of claims) {
    if (decided.has(k.from) || taken.has(k.to)) continue;
    decided.add(k.from);
    taken.add(k.to);
    if (k.from !== k.to) out.push(k);
  }
  return out;
}

/** The path of a solution folder as the hierarchy keys its region (`hierarchy.ts`); "" at the solution root. */
function folderPath(folder: string | null | undefined): string {
  return (folder ?? "")
    .split(/[\\/]+/)
    .filter((s) => s !== "")
    .join("/");
}

/**
 * Where the regions went: every solution folder of the old model and every folder above it follows
 * the majority of the old projects inside it, as `districtFollow` does with namespaces and types. A project tells
 * where a region went by the part of its folder below the region: `src/Billing/Api` → `code/Billing/Api` says that
 * `src` became `code` and `src/Billing` became `code/Billing`; a project whose part below changed too is not counted
 * there. Removed projects count, and so does a project now at the solution root, which goes to no region. The same
 * claims as for districts: a split region follows neither part, of two merged ones the larger wins, a new region under
 * the old key of a renamed one inherits nothing.
 */
function regionFollow(c: Comparer): RegionPair[] {
  const { B, A } = c;
  const tallies = new Map<string, { counted: number; to: Map<string, number> }>();
  for (let b = 0; b < B.projects.length; b++) {
    const path = folderPath(B.projects[b]!.folder);
    if (path === "") continue;
    const a = c.pB2A[b]!;
    const now = a >= 0 ? folderPath(A.projects[a]!.folder) : null;
    for (let cut = path.indexOf("/"); ; cut = path.indexOf("/", cut + 1)) {
      const prefix = cut < 0 ? path : path.slice(0, cut);
      const rest = path.slice(prefix.length);
      let target: string | null = null;
      let counts = true;
      if (now !== null) {
        if (rest === "") target = now;
        else if (now.length > rest.length && now.endsWith(rest)) target = now.slice(0, now.length - rest.length);
        else counts = false;
      }
      if (counts) {
        const from = regionId(prefix);
        let tally = tallies.get(from);
        if (!tally) tallies.set(from, (tally = { counted: 0, to: new Map() }));
        tally.counted++;
        if (target) tally.to.set(regionId(target), (tally.to.get(regionId(target)) ?? 0) + 1);
      }
      if (cut < 0) break;
    }
  }
  const claims: { from: string; to: string; n: number; counted: number }[] = [];
  for (const [from, tally] of tallies) {
    claims.push({ from, to: from, n: tally.to.get(from) ?? 0, counted: tally.counted });
    let best: string | null = null;
    let bn = 0;
    for (const [to, n] of tally.to) if (n > bn || (n === bn && best !== null && compareStrings(to, best) < 0)) [best, bn] = [to, n];
    if (best !== null && best !== from && bn > tally.counted * DISTRICT_FOLLOW_SHARE) claims.push({ from, to: best, n: bn, counted: tally.counted });
  }
  return takeClaims(claims)
    .map((k) => ({ before: k.from, after: k.to, projects: k.n, counted: k.counted }))
    .sort((x, y) => compareStrings(x.before, y.before));
}

// --- entry ---------------------------------------------------------------------------------------

/** Compares an earlier and a later model; see the module comment. */
export function compareModels(before: Model, after: Model, options: CompareOptions = {}): ModelComparison {
  const B = readSide(before, after.members);
  const A = readSide(after, before.members);
  const c = new Comparer(B, A);

  c.matchProjectsByName();
  if (options.hints) c.applyHints(options.hints);
  c.matchIds();
  c.contestIds();
  c.matchByEvidence();
  c.matchProjectsByTypes();
  let follow = districtFollow(c);
  // The types just paired went with their districts, and their nested types with them: counted again, they may take a
  // district of their own along.
  const placed = c.matchInDistricts(follow);
  if (placed.length > 0) {
    c.matchNestedBelow(placed);
    follow = districtFollow(c);
  }
  // Last, and without counting the districts again: a district is never made sure by the pairs it raises.
  c.raiseInDistricts(follow);

  // --- types ---
  const ref = (side: Side, row: number): TypeRef => {
    const t = side.types[row]!;
    return { id: t.id, name: t.name, qualifiedName: t.qualifiedName, kind: t.kind, project: t.project };
  };
  const byId = (x: { id: string }, y: { id: string }) => compareStrings(x.id, y.id);
  const matched: TypePair[] = [];
  let changedCount = 0;
  let renamed = 0;
  let moved = 0;
  let uncertain = 0;
  let matchedCount = 0;
  for (let b = 0; b < B.types.length; b++) {
    const a = c.b2a[b]!;
    if (a < 0) continue;
    matchedCount++;
    const match = c.matchOf[b]!;
    if (match.confidence === "low") uncertain++;
    const changes = typeChanges(c, b, a);
    const changed = Object.keys(changes).length > 0;
    if (changed) changedCount++;
    const tb = B.types[b]!;
    const ta = A.types[a]!;
    if (!changed && tb.id === ta.id) continue;
    const p: TypePair = { before: tb.id, after: ta.id, name: ta.name, qualifiedName: ta.qualifiedName, match, renamed: tb.name !== ta.name, changes };
    if (changes.project) p.moved = "project";
    else if (changes.namespace) p.moved = "namespace";
    if (p.renamed) renamed++;
    if (p.moved) moved++;
    matched.push(p);
  }
  matched.sort((x, y) => compareStrings(x.after, y.after));
  const added: TypeRef[] = [];
  for (let a = 0; a < A.types.length; a++) {
    if (c.a2b[a]! >= 0) continue;
    const r = ref(A, a);
    // Its ID named another type before, which was matched elsewhere (a hint or matching step 2).
    if (B.typeRow.has(r.id)) r.reusesId = true;
    added.push(r);
  }
  added.sort(byId);
  const undecided = new Map<number, Scored[]>();
  for (const s of c.ambiguous) push(undecided, s.b, s);
  const ambiguous: AmbiguousType[] = [];
  const removed: TypeRef[] = [];
  for (let b = 0; b < B.types.length; b++) {
    if (c.b2a[b]! >= 0) continue;
    const list = undecided.get(b);
    if (!list) {
      removed.push(ref(B, b));
      continue;
    }
    const best = Math.max(...list.map((s) => s.score));
    const candidates = list
      .filter((s) => s.score >= best - MATCH_MARGIN)
      .map((s) => ({ id: A.types[s.a]!.id, score: s.score }))
      .sort((x, y) => y.score - x.score || compareStrings(x.id, y.id));
    ambiguous.push({ before: ref(B, b), candidates });
  }
  removed.sort(byId);
  ambiguous.sort((x, y) => compareStrings(x.before.id, y.before.id));

  // --- projects ---
  const references = !!(before.analyses?.references && after.analyses?.references);
  const projectPairs: ProjectPair[] = [];
  let projectsChanged = 0;
  let projectsRenamed = 0;
  let projectsMatched = 0;
  for (let b = 0; b < B.projects.length; b++) {
    const a = c.pB2A[b]!;
    if (a < 0) continue;
    projectsMatched++;
    const changes = projectChanges(c, b, a, references);
    const changed = Object.keys(changes).length > 0;
    if (changed) projectsChanged++;
    if (changes.name) projectsRenamed++;
    if (!changed && B.projects[b]!.id === A.projects[a]!.id) continue;
    projectPairs.push({ before: B.projects[b]!.id, after: A.projects[a]!.id, name: A.projects[a]!.name, by: c.projectBy[b]!, changes });
  }
  projectPairs.sort((x, y) => compareStrings(x.after, y.after));
  const projectsAdded = A.projects.filter((_, a) => c.pA2B[a]! < 0).map((p) => ({ id: p.id, name: p.name })).sort(byId);
  const projectsRemoved = B.projects.filter((_, b) => c.pB2A[b]! < 0).map((p) => ({ id: p.id, name: p.name })).sort(byId);
  const projectNames: Record<string, string> = {};
  for (const p of [...A.projects, ...projectsRemoved].sort(byId)) projectNames[p.id] = p.name;

  // --- relations between types ---
  const span = A.types.length + B.types.length;
  const keyOf = (f: number, t: number, k: number) => (f * span + t) * 8 + k;
  // Sorted key arrays and binary search: a Set of a million large numbers costs more than the rest together.
  const afterKeys = new Float64Array(A.edgeCount);
  for (let e = 0; e < A.edgeCount; e++) afterKeys[e] = keyOf(A.edgeFrom[e]!, A.edgeTo[e]!, A.edgeKind[e]!);
  afterKeys.sort();
  const carried = (row: number) => (c.b2a[row]! >= 0 ? c.b2a[row]! : A.types.length + row);
  const beforeKeys = new Float64Array(B.edgeCount);
  const relRemoved: RelationChange[] = [];
  for (let e = 0; e < B.edgeCount; e++) {
    const k = keyOf(carried(B.edgeFrom[e]!), carried(B.edgeTo[e]!), B.edgeKind[e]!);
    beforeKeys[e] = k;
    if (!contains(afterKeys, k)) relRemoved.push({ from: B.types[B.edgeFrom[e]!]!.id, to: B.types[B.edgeTo[e]!]!.id, kind: EDGE_KINDS[B.edgeKind[e]!]!, count: B.edgeLocations[e]! });
  }
  beforeKeys.sort();
  const relAdded: RelationChange[] = [];
  for (let e = 0; e < A.edgeCount; e++) {
    if (!contains(beforeKeys, keyOf(A.edgeFrom[e]!, A.edgeTo[e]!, A.edgeKind[e]!))) relAdded.push({ from: A.types[A.edgeFrom[e]!]!.id, to: A.types[A.edgeTo[e]!]!.id, kind: EDGE_KINDS[A.edgeKind[e]!]!, count: A.edgeLocations[e]! });
  }
  const relOrder = (x: RelationChange, y: RelationChange) => compareStrings(x.from, y.from) || compareStrings(x.to, y.to) || compareStrings(x.kind, y.kind);
  relAdded.sort(relOrder);
  relRemoved.sort(relOrder);

  // --- groups: districts and projects in the key space of the new model ---
  const projectKeyB = B.projects.map((p, b) => (c.pB2A[b]! >= 0 ? A.projects[c.pB2A[b]!]!.id : p.id));
  const projectKeyA = A.projects.map((p) => p.id);
  const districtTable = new Map<string, number>();
  const districtKeys: string[] = [];
  const projectTable = new Map<string, number>();
  const projectKeys: string[] = [];
  const intern = (table: Map<string, number>, keys: string[], key: string) => {
    let i = table.get(key);
    if (i === undefined) {
      i = keys.length;
      table.set(key, i);
      keys.push(key);
    }
    return i;
  };
  const cityB = Int32Array.from(B.types, (_, b) => intern(projectTable, projectKeys, projectKeyB[B.typeProject[b]!]!));
  const cityA = Int32Array.from(A.types, (_, a) => intern(projectTable, projectKeys, projectKeyA[A.typeProject[a]!]!));
  // Districts by (city, namespace) as numbers first; the key text is made once per district.
  const nsTable = new Map<string, number>();
  const byCityNs = new Map<number, number>();
  const district = (city: number, ns: string) => {
    let n = nsTable.get(ns);
    if (n === undefined) nsTable.set(ns, (n = nsTable.size));
    const key = n * projectKeys.length + city;
    let d = byCityNs.get(key);
    if (d === undefined) {
      d = intern(districtTable, districtKeys, namespaceId(projectKeys[city]!, ns));
      byCityNs.set(key, d);
    }
    return d;
  };
  const districtB = Int32Array.from(B.types, (t, b) => district(cityB[b]!, t.ns));
  const districtA = Int32Array.from(A.types, (t, a) => district(cityA[a]!, t.ns));
  const dn = districtKeys.length;
  const pn = projectKeys.length;
  const presence = (n: number, of: Int32Array) => {
    const p = new Uint8Array(n);
    for (const g of of) p[g] = 1;
    return p;
  };
  const dB = sumGroups(B, districtB, dn);
  const dA = sumGroups(A, districtA, dn);
  const pB = sumGroups(B, cityB, pn);
  const pA = sumGroups(A, cityA, pn);
  const projectRelations = groupDiff(projectKeys, pn, pB, pA);

  // --- layering ---
  const rankB = rankProjects(B);
  const rankA = rankProjects(A);
  const layering: LayerViolation[] = [];
  for (const r of projectRelations.added) {
    const fa = A.projectRow.get(r.from)!;
    const ta = A.projectRow.get(r.to)!;
    const fb = c.pA2B[fa]!;
    const tb = c.pA2B[ta]!;
    if (fb >= 0 && tb >= 0) {
      const cyc = rankB.cycle[fb]!;
      if (cyc >= 0 && cyc === rankB.cycle[tb]) continue;
      if (rankB.rank[fb]! < rankB.rank[tb]!) layering.push({ ...r, judgedBy: "before", fromRank: rankB.rank[fb]!, toRank: rankB.rank[tb]! });
    } else if (rankA.flow.get(fa * A.projects.length + ta) === "against") {
      layering.push({ ...r, judgedBy: "after", fromRank: rankA.rank[fa]!, toRank: rankA.rank[ta]! });
    }
  }

  const result: ModelComparison = {
    before: before.source,
    after: after.source,
    districts: follow.pairs,
    regions: regionFollow(c),
    types: { matched, added, removed, ambiguous },
    projects: { matched: projectPairs, added: projectsAdded, removed: projectsRemoved, referencesCompared: references },
    usageCompared: !!(before.analyses?.usage && after.analyses?.usage),
    membersCompared: !!(B.sigs && A.sigs),
    relations: {
      types: { added: relAdded, removed: relRemoved },
      districts: groupDiff(districtKeys, dn, dB, dA),
      projects: projectRelations,
    },
    cycles: {
      projects: cycleChanges(pn, projectKeys, pB, pA, { before: presence(pn, cityB), after: presence(pn, cityA) }),
      districts: cycleChanges(dn, districtKeys, dB, dA, { before: presence(dn, districtB), after: presence(dn, districtA) }),
    },
    layering,
    projectNames,
    counts: {
      types: {
        before: B.types.length,
        after: A.types.length,
        matched: matchedCount,
        unchanged: matchedCount - changedCount,
        changed: changedCount,
        renamed,
        moved,
        removed: removed.length,
        added: added.length,
        ambiguous: ambiguous.length,
        uncertain,
      },
      projects: {
        before: B.projects.length,
        after: A.projects.length,
        matched: projectsMatched,
        changed: projectsChanged,
        renamed: projectsRenamed,
        removed: projectsRemoved.length,
        added: projectsAdded.length,
      },
    },
  };
  if (options.hints) result.hints = { used: c.hintsUsed, ignored: c.hintsIgnored };
  return result;
}

/** Looks up IDs across a comparison: which new type an old ID became, and where a new ID came from. */
export interface ComparisonIndex {
  /** The new ID of a type of the old model; undefined when it was removed or is ambiguous. */
  afterOf(beforeId: string): string | undefined;
  /** The old ID of a type of the new model; undefined when it is new. */
  beforeOf(afterId: string): string | undefined;
  /**
   * The new ID of a group of the old model: a district (`~n:…`, `ModelComparison.districts`), a project, that is a
   * city (`projects.matched`), or a region (`~r:…`, `ModelComparison.regions`). The ID itself when it stayed or is not
   * known (the land). `sure` keeps to districts whose majority holds with sure matches alone (projects and regions are
   * always sure).
   */
  groupAfterOf(beforeId: string, sure?: boolean): string;
}

/**
 * The index of a comparison. Pass only IDs of the respective model: an ID that is not listed is taken to have
 * stayed as it was.
 */
export function comparisonIndex(c: ModelComparison): ComparisonIndex {
  const forward = new Map<string, string>();
  const back = new Map<string, string>();
  for (const p of c.types.matched) {
    forward.set(p.before, p.after);
    back.set(p.after, p.before);
  }
  const gone = new Set([...c.types.removed.map((t) => t.id), ...c.types.ambiguous.map((t) => t.before.id)]);
  const fresh = new Set(c.types.added.map((t) => t.id));
  const groups = new Map<string, { after: string; sure: boolean }>();
  for (const p of c.projects.matched) if (p.before !== p.after) groups.set(p.before, { after: p.after, sure: true });
  for (const d of c.districts ?? []) groups.set(d.before, { after: d.after, sure: d.sure });
  for (const r of c.regions ?? []) groups.set(r.before, { after: r.after, sure: true });
  return {
    afterOf: (id) => forward.get(id) ?? (gone.has(id) ? undefined : id),
    beforeOf: (id) => back.get(id) ?? (fresh.has(id) ? undefined : id),
    groupAfterOf: (id, sure = false) => {
      const g = groups.get(id);
      return g && (g.sure || !sure) ? g.after : id;
    },
  };
}
