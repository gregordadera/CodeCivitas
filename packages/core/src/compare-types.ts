/**
 * The shape of a comparison of two models (`compareModels`, `compare.ts`): matches, pairs, changes, relations,
 * cycles and counts, and the constants the matching is tuned with. Types and constants only, apart from how a
 * comparison is computed, so its readers can be read against them alone.
 */

import type {
  Access,
  KnownEdgeKind,
  ModelSource,
  OutsideProject,
  PackageUse,
  TypeKind,
  UnresolvedReference,
} from "./model.js";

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

/**
 * A package both analyses reference, with the version as written (`declared`) and the restored one (`resolved`)
 * compared apart: a restore can move inside an unchanged range ("[1.0,2.0)": 1.2.0 → 1.3.0).
 */
export interface PackageChange {
  name: string;
  /** The version as written, when it differs; a side that writes none is absent. */
  declared?: OptionalChange<string>;
  /**
   * The restored version, when it differs and both analyses know it. A model without it (an older one, or a reader of
   * the project files) says nothing of a restore: no upgrade or downgrade is read from it.
   */
  resolved?: Change<string>;
  /** The version as written on both sides, when only the restored one changed. */
  declaredUnchanged?: string;
  /** The restored version on both sides, when only the version as written changed. */
  resolvedUnchanged?: string;
}

export interface ProjectChanges {
  name?: Change<string>;
  path?: Change<string>;
  folder?: OptionalChange<string>;
  isTest?: Change<boolean>;
  analyzed?: Change<boolean>;
  outputKind?: OptionalChange<string>;
  /** By package name; `changed` when the version as written or the restored one (known on both sides) differs. */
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
