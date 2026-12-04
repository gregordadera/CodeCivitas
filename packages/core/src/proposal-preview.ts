/**
 * Preview of a proposal (preview of the effect): the steps applied in order to a working copy of the model,
 * and what each one changes. The model passed in is never changed.
 *
 * What is a fact and what is an estimate:
 * - Facts from the model: the lines and files of a type, who refers to it and how often, names already taken, the
 *   relations between districts and projects as they are today.
 * - Estimates: everything after a step assumes that all references follow it ("estimate from the model"). The chain
 *   of a removal assumes the referring code is changed so it no longer needs the type. A move assumes that every
 *   reference to the type is updated. Each step preview says `estimate: true` where it rests on that.
 *
 * Chain of a removal: what would then be unused as well. It keeps to the reader rules, never to "fan-in 0":
 * - With the provider's analysis of use (`analyses.usage`, basis `analysis`): what the roots reach along the type
 *   relations lives. Roots are the roots of the analysis, kept code (`keep` notes), code that was not judged, and used
 *   types the type relations do not reach (their use is outside the model: top-level statements, markup). An
 *   implementation lives with its base type or interface, a nested type with its outer type. Candidates are never
 *   entered. What only tests reach afterwards `becomes: "testsOnly"`.
 * - Without it (basis `approximation`): the rules of the lens Unused, stage 1 (`unused.ts`): a type without incoming
 *   relations, not counting entry points, request handlers, start-up wiring, tests and generated code; kept code stays.
 *   Like the lens it cannot see islands (types that only use each other), and it cannot tell tests from other users.
 *
 * Levels: a district is a namespace inside a project (the district of the outermost type, as in the city); a city is a
 * project. Relations between projects count only edges that are not `uncertain`: a reference by reflection needs no
 * project reference and makes no build cycle. The direction of the layers is the dependency rank of the city
 * (`dependencyRank`, all edges, as `deriveModel` computes it): a new project dependency from a lower to a higher rank
 * runs against the flow.
 *
 * The steps of a move report what each of them makes. What all steps together change, also what dissolves or shrinks
 * and the relations against the layers, is `ProposalPreview.effect` (`proposal-effect.ts`).
 */

import { dependencyRank } from "./graph.js";
import { namespaceId } from "./ids.js";
import { normalizeEdgeKind, type Member, type MemberKind, type Model } from "./model.js";
import {
  proposalEffectOf,
  type EffectAfter,
  type EffectBase,
  type EffectGap,
  type ProposalEffect,
} from "./proposal-effect.js";
import {
  checkProposal,
  plainTypeName,
  renamedTypeName,
  typeArity,
  type Proposal,
  type ProposalProblem,
  type ResolvedStep,
  type ProposalNotice,
} from "./proposal.js";
import { MemberIndex, memberDisplaySignature, renamedSignature, signatureRest } from "./proposal-member.js";
import { pairAfter, pairShift, type PairShift } from "./proposal-member-shift.js";

export * from "./proposal-member.js";
export type {
  EffectCycle,
  EffectCycleKind,
  EffectCycleLevel,
  EffectGap,
  EffectFlow,
  LayerEffect,
  LayerPairChange,
  ProposalEffect,
} from "./proposal-effect.js";
import type { LayerStyle, NoteOrderKind } from "./protocol.js";
import { compareLabels, compareStrings } from "./text.js";
import { BuildingForm, classifyBuilding, isUiProject } from "./townscape.js";
import { readUsage, type UsageReading } from "./usage.js";

/** How many entries a list in a step preview carries at most; the totals count all. */
export const PREVIEW_LIST_MAX = 50;

/** A type in a preview, with its qualified name as the model has it. */
export interface PreviewType {
  id: string;
  name: string;
  /** Lines of code (`metrics.loc`). */
  lines: number;
}

/** A type that refers to a target, with the places by edge kind. */
export interface PreviewReferrer {
  id: string;
  name: string;
  /** Sum of the code locations of its edges to the target. */
  places: number;
  byKind: Record<string, number>;
  /** It lies in a test project. */
  test: boolean;
}

export interface ChainEntry {
  id: string;
  name: string;
  lines: number;
  /** 1 = only the removed code refers to it; n + 1 = only code of depth n (and removed code) does. */
  depth: number;
  /** `testsOnly`: afterwards only tests reach it (basis `analysis` only). */
  becomes: "unused" | "testsOnly";
  /** Public: code outside the solution may use it (a doubt of its own, as in the lens). */
  public: boolean;
}

/** A relation between two groups (districts or projects), all edges summed. */
export interface GroupLink {
  /** District ID (`~n:<projectId>|<namespace>`) or project ID. */
  from: string;
  to: string;
  fromLabel: string;
  toLabel: string;
  /** Type edges in this relation after the step (added) or before it (removed). */
  edges: number;
  locations: number;
}

export interface LevelChange {
  /** Relations that did not exist before the step. */
  added: GroupLink[];
  /** Relations that no longer exist after it. */
  removed: GroupLink[];
  addedTotal: number;
  removedTotal: number;
  /** Type edges that cross a border of this level after the step and did not before. */
  nowCrossing: number;
  /** Type edges that crossed a border of this level before the step and no longer do. */
  noLongerCrossing: number;
}

/** A cycle between groups that the step creates or makes larger. */
export interface CycleFinding {
  level: "district" | "project";
  /** Group IDs and labels in the cycle, at most `PREVIEW_LIST_MAX`. */
  members: { id: string; label: string }[];
  size: number;
  /** Some of the groups were in a cycle together before; it grows. */
  grown: boolean;
}

/** A type whose access would have to change for a move into another project. */
export interface AccessNeed {
  id: string;
  name: string;
  access: string;
  /** Project names that would use it from outside its project. */
  usedFrom: string[];
}

/** A member in a preview (a step whose target is a member). */
export interface PreviewMember {
  id: string;
  /** Name as the model has it, e.g. "Issue" or ".ctor". */
  name: string;
  kind: MemberKind;
  access: string;
  /** Relative to its type (`memberSignature`, as the comparison pairs members): "Issue(Shop.Billing.Invoice)". */
  signature: string;
  /** As people read it: "Issue(Shop.Billing.Invoice)", "InvoiceMapper(int)" for a constructor. */
  display: string;
  /** Qualified name of the type and the display signature: "Shop.Billing.InvoiceService.Issue(Shop.Billing.Invoice)". */
  qualifiedName: string;
  /** Type ID and qualified name of the type that declares it. */
  type: string;
  typeName: string;
  /** Lines of the member (`Member.loc`). */
  lines: number;
  /** File and first line of the declaration, when the model knows them. */
  file?: string;
  line?: number;
  /** Other members of its type with the same name (overloads, told apart by the signature). */
  overloads: number;
}

/** A member that calls or uses the target member (`memberEdges`), with the places by edge kind. */
export interface MemberCaller {
  id: string;
  /** Qualified name of its type and its display signature. */
  name: string;
  /** Type ID of the caller. */
  type: string;
  places: number;
  byKind: Record<string, number>;
  /** It lies in a test project. */
  test: boolean;
}

/**
 * A member of the same signature along the `inherit` relations of the target's type: what it overrides or implements
 * (up), and what overrides or implements it (down). Found in the model by relation and signature, not by the compiler.
 */
export interface MemberKin {
  id: string;
  name: string;
  /** Type ID. */
  type: string;
  how: "overrides" | "implements" | "overriddenBy" | "implementedBy";
}

/** What the model says about the member of a step (facts; the step preview keeps estimates apart). */
export interface MemberFacts {
  member: PreviewMember;
  /** The model carries relations between members (`memberEdges`); without them `callers` is empty and not known. */
  relationsKnown: boolean;
  /** Who calls or uses it, most places first, at most `PREVIEW_LIST_MAX`; the totals count all. */
  callers: MemberCaller[];
  callerTotal: number;
  callerPlaces: number;
  /** Distinct types of the callers, its own type included. */
  callerTypes: number;
  kin: MemberKin[];
  kinTotal: number;
  /** It has a keep note in the model: someone decided it stays. */
  kept: boolean;
}

/** A private member that only the removed member (or the chain before it) calls: estimate of a removal. */
export interface MemberChainEntry {
  id: string;
  name: string;
  lines: number;
  depth: number;
}

/**
 * A square in world metres (`PlanLot` of the city plan): x and z of the corner, width and depth. Without `estimate` it
 * is a lot that is free now (a brownfield or free land of the district).
 */
export interface PreviewLot {
  x: number;
  z: number;
  w: number;
  d: number;
  /**
   * Present (always `true`) when no lot is free now: the target district has no room for the footprint, or does not
   * exist yet. The lot is then where the layout of the city after the steps puts the building (an estimate: the
   * code the agent writes may differ). The district grows or is new for it; `district` says how, and
   * `ProposalPreview.ground` lists what moves with it.
   */
  estimate?: true;
  /** With `estimate`: the target district after the steps, when its lot differs from now or it is new. */
  district?: PreviewGround;
  /**
   * Present (always `true`) when the lot comes from the layout of the city after the steps, with the server's city plan
   * and zoning of that moment: where the next analysis puts the building if the code follows the steps. Absent: a free
   * lot picked now, provisional (the server may still send the lot of the layout, see `ProposalEntry.placing`), or a
   * preview of an older server. With `estimate` as well when the district grows, is new or the lot is taken now.
   */
  settled?: true;
  /**
   * Present (always `true`) when the target already has a type of the same name (`MovePreview.conflicts`): as written,
   * the move does not compile. The lot is where the building would stand once the clash is resolved by a rename.
   */
  conflict?: true;
}

/**
 * A group of the city (the land, a region, a city or a district) whose lot the layout after the steps changes
 * (estimate): it grows, it is new, or it gives way to one that grows. World metres, like `PreviewLot`.
 */
export interface PreviewGround {
  /** Node ID: `~root`, `~r:…`, a project ID or `~n:…`. */
  id: string;
  /** Its lot after the steps. */
  x: number;
  z: number;
  w: number;
  d: number;
  /** Its lot now; absent for a group that is new (a namespace that does not exist yet). */
  from?: { x: number; z: number; w: number; d: number };
  /** A district that was full: its buildings are laid out again (rule 6), they stand elsewhere after the steps. */
  relaid?: true;
}

/**
 * A building of the city now that makes room in its district for the buildings of a proposal (estimate): the
 * layout after the steps puts it elsewhere in the district's building field (a full district lets up to six buildings
 * move up instead of growing). World metres, like `PreviewLot`.
 */
export interface PreviewRoomBuilding {
  /** Node ID of the building (its type ID). */
  id: string;
  /** Its name as the city labels it. */
  name: string;
  /** Its district (`~n:…`), one of the target districts of the proposal. */
  district: string;
  /** Its lot after the steps. */
  x: number;
  z: number;
  w: number;
  d: number;
  /** Its lot now. */
  from: { x: number; z: number; w: number; d: number };
  /** How far it moves: metres between the centres of the two lots, rounded to centimetres. */
  distance: number;
}

/** What the layout after the steps changes around the estimated lots (`ProposalPreview.ground`). */
export interface PreviewGroundChange {
  /** Always `true`: an estimate. */
  estimate: true;
  /**
   * Groups whose lot changes, the target districts first, then in the order of the city; at most 100 (the server's
   * limit). Empty when no group changes and only buildings make room (`room`).
   */
  groups: PreviewGround[];
  /** All groups whose lot changes, also those beyond the list. */
  total: number;
  /**
   * Buildings of the target districts that make room (they stand elsewhere in their district after the steps), in the
   * order of the city; at most 50 (the server's limit). Absent when none does, and from older servers.
   */
  room?: PreviewRoomBuilding[];
  /** All buildings that make room, also those beyond `room`; present with `room`. */
  roomTotal?: number;
}

interface StepBase {
  /** Index of the step, 0-based. */
  step: number;
  /** Type ID of the target; for a member, the type that declares it. */
  target: string;
  /** Qualified name of the target in the model (the code as it is now); for a member, with its display signature. */
  name: string;
  /** True when the preview rests on the assumption that all references follow. */
  estimate: boolean;
  /** Short sentences worth knowing (estimates, limits, oddities). */
  notices: string[];
  /** `notices` as keys and values, in the same order (for a window in another language). */
  noticeNotes?: ProposalNotice[];
  /** Present when the target is a member: the member and what the model says about it. */
  member?: MemberFacts;
  /**
   * What all steps together change (`ProposalPreview.effect`), on the last step of the preview a window gets
   * (`ProposalEntry.preview`); never in `ProposalPreview.steps`.
   */
  overall?: ProposalEffect;
}

export interface NotePreview extends StepBase {
  op: "note";
  kind: NoteOrderKind;
  text: string;
  /** The target already has a note of this kind in the model. */
  exists: boolean;
  /** Declaration: first file and line of the type. */
  file?: string;
  line?: number;
}

export interface RemovePreview extends StepBase {
  op: "remove";
  /** The target and its nested types. */
  removed: PreviewType[];
  /** Fact: lines of the removed declarations (nested types counted with their outer type). */
  freedLines: number;
  /** Files that would hold nothing any more, and files that keep other types. */
  filesDeleted: string[];
  filesChanged: string[];
  /** Fact: live types that still refer to what is removed. The order has to change them first. */
  referrers: PreviewReferrer[];
  referrerTotal: number;
  referrerPlaces: number;
  /** Estimate: what would then be unused as well, nearest first; not removed by the step. */
  chain: ChainEntry[];
  chainTotal: number;
  chainLines: number;
  /** For a member: estimate of private members of its type that only it (or this chain) calls. */
  memberChain?: MemberChainEntry[];
  memberChainTotal?: number;
}

export interface RenamePreview extends StepBase {
  op: "rename";
  /** New display name, with type parameters. */
  newName: string;
  newQualifiedName: string;
  /**
   * Fact: code locations where other types refer to the type or to one of its nested types (incoming edges). An upper
   * bound of what the rename changes: a call on an instance refers to the type without writing its name.
   */
  places: number;
  /**
   * Of `places`, those that refer to the type itself, and those that refer to its nested types (which name it where
   * they are written in full, `Outer.Inner`); `nestedTypes` is how many nested types are referred to. Absent in
   * previews made before (then `places` alone).
   */
  ownPlaces?: number;
  nestedPlaces?: number;
  nestedTypes?: number;
  /** All types nested in it, at any depth, referred to or not: "45 of its 100 nested types". */
  nestedTotal?: number;
  byKind: Record<string, number>;
  /** Distinct types with such places. */
  referrerTotal: number;
  referrers: PreviewReferrer[];
  /** Files of the declaration. */
  files: string[];
  /** Files named after the type, with the name they would get. */
  fileRenames: { from: string; to: string }[];
  /** Types with the new name and arity in the same namespace and project (or the same outer type): a compile error. */
  conflicts: PreviewType[];
  /** Types with that name in the same namespace of other projects: ambiguous where both are visible. */
  sameNameElsewhere: PreviewType[];
  /** For a member: its signature after the rename, as the acceptance looks for it ("Send(Shop.Order)"). */
  newSignature?: string;
  /** For a member: members of its type the new name clashes with (display signatures): a compile error. */
  memberConflicts?: string[];
  /** For a member: other members of its type with the new name and other parameters (it becomes an overload). */
  memberOverloads?: string[];
}

export interface MovePreview extends StepBase {
  op: "move";
  /** The target and its nested types. */
  moved: PreviewType[];
  /** Project IDs and names before and after. */
  fromProject: string;
  fromProjectName: string;
  fromNamespace: string;
  toProject: string;
  toProjectName: string;
  toNamespace: string;
  newQualifiedName: string;
  /** Types with the same name and arity at the target. */
  conflicts: PreviewType[];
  /** Relations between districts (namespaces inside a project). */
  districts: LevelChange;
  /** Relations between projects (cities), certain edges only. */
  projects: LevelChange;
  /** New cycles between districts or projects. A cycle between projects does not build. */
  newCycles: CycleFinding[];
  /** New project dependencies that point from a lower to a higher rank: against the layering. */
  againstFlow: GroupLink[];
  /** Project references the move would need (a project relation that did not exist). Same as `projects.added`. */
  newProjectReferences: { from: string; to: string; fromLabel: string; toLabel: string }[];
  /** Project relations that would have no use left: the reference may no longer be needed. */
  unusedProjectReferences: { from: string; to: string; fromLabel: string; toLabel: string }[];
  /** For a move into another project: types that are not public but would be used from another project. */
  access: AccessNeed[];
  /** Files of the moved types that also hold other types: they would have to be split. */
  sharedFiles: string[];
  /** Files of the moved types. */
  files: string[];
  /**
   * Where the building would stand in the target district: a free lot of its footprint in the city plan of the
   * server (brownfields first). When none is free, or the target district does not exist yet, the lot the layout after
   * the steps gives it, marked `estimate`. Absent when there is no plan, the server did not estimate (too large a
   * model), or the target is a member. Set by the server, not by `previewProposal`.
   */
  lot?: PreviewLot;
  /** For a member: type ID and qualified name of the type it goes into. */
  toType?: string;
  toTypeName?: string;
  /** For a member: members of its own type it calls or uses, which stay behind (display names), and their number. */
  leftBehind?: string[];
  leftBehindTotal?: number;
  /** For a member: members of the target type with the same signature (display signatures): a compile error. */
  memberConflicts?: string[];
}

export interface SplitPreview extends StepBase {
  op: "split";
  /** `lot`: where the new building could stand in the district of the target (set by the server, as for a move). */
  parts: { name: string; members: string[]; lot?: PreviewLot }[];
  /** Always false in 0.1: splitting is part of the format, not of the preview. */
  estimated: false;
  files: string[];
}

export type StepPreview = NotePreview | RemovePreview | RenamePreview | MovePreview | SplitPreview;

/** Why a file is in the scope of a proposal. */
export type ScopeReason = "target" | "referrer" | "project";

/**
 * What an order made from the proposal may touch (acceptance: "outside the order"). A file changed by
 * the agent that is not in here is outside the order. It is generous on purpose: referrers may need a changed name or
 * `using`; project files may need a new reference.
 */
export interface ProposalScope {
  /** Types the steps name, with their nested types. */
  types: string[];
  /** Types that refer to a target of a rename, move or removal: their code may change with it. */
  referrers: string[];
  /** Every file in the scope, once, with the strongest reason (target before referrer before project). */
  files: { path: string; why: ScopeReason }[];
  /** Paths the order suggests to create: renamed files. Moves into another folder are not predicted. */
  newFiles: string[];
  /** Files the order suggests to delete: they would hold nothing any more. */
  deletedFiles: string[];
}

export interface ProposalTotals {
  removedTypes: number;
  freedLines: number;
  chainTypes: number;
  chainLines: number;
  /** Places where other types refer to a renamed type or its nested types (`RenamePreview.places`). */
  renamePlaces: number;
  /** Of `renamePlaces`, those that refer to nested types of a renamed type. Absent in previews made before. */
  renameNestedPlaces?: number;
  /** Types moved, nested types included; `movedNested` of them are nested (they go with their outer type). */
  movedTypes: number;
  movedNested?: number;
  newCycles: number;
  againstFlow: number;
  newProjectReferences: number;
  /** Conflicts of names (renames and moves). */
  conflicts: number;
  /** Removals of types something still refers to (and of members something still calls). */
  stillReferenced: number;
  /** Steps on members, by operation; absent in previews made before members could be targets. */
  removedMembers?: number;
  renamedMembers?: number;
  movedMembers?: number;
}

export interface ProposalPreview {
  /** False when the proposal has errors; then `steps` is empty. */
  valid: boolean;
  problems: ProposalProblem[];
  proposal: Proposal | null;
  /** Where the chain of a removal comes from: the provider's analysis of use, or the approximation of the lens. */
  basis: "analysis" | "approximation";
  steps: StepPreview[];
  totals: ProposalTotals;
  scope: ProposalScope;
  /** What the preview assumes, one sentence each, for the card, `look` and the order. */
  assumptions: string[];
  /**
   * Present when a lot of a move or split is an estimate (`PreviewLot.estimate`) and the layout after the steps moves
   * or grows groups of the city: what grows and what gives way. Set by the server, not by `previewProposal`.
   */
  ground?: PreviewGroundChange;
  /**
   * What all steps together change: cycles that appear, dissolve or shrink and relations against the layers that come
   * or go (`proposal-effect.ts`). Present with a step that moves or removes something; absent in previews made before.
   */
  effect?: ProposalEffect;
}

export interface PreviewOptions {
  /** The layer direction of the solution, as the lens Architecture judges it. Default: `auto`. */
  layerStyle?: LayerStyle;
}

// ---------------------------------------------------------------------------------------------
// Working copy

const SEP = 2 ** 21;
const key2 = (a: number, b: number) => a * SEP + b;
const EMPTY = new Int32Array(0);

interface Agg {
  edges: number;
  locations: number;
}

/** Relations between groups, kept up to date edge by edge: out[a].get(b). */
class LevelGraph {
  readonly out = new Map<number, Map<number, Agg>>();
  /** Per step: the aggregate of each touched relation before the step. */
  private touched = new Map<number, Agg>();
  /** Off while the graph is first built: nothing to report then. */
  tracking = false;
  /** Counts the flushes that changed a relation. */
  version = 0;
  /** Components as of `version`, from the last `newCycles`: the graph before the next step, if nothing changed since. */
  cached: { version: number; comp: Int32Array } | null = null;
  /**
   * The graph this one was forked from (`fork`): its relations per group are shared until a step changes them here,
   * then copied first. The graph it was forked from is never changed through this one.
   */
  private base: Map<number, Map<number, Agg>> | null = null;

  /** A graph with the same relations, for one preview: the relations of this graph stay as they are, whatever it does. */
  fork(): LevelGraph {
    const g = new LevelGraph();
    for (const [a, m] of this.out) g.out.set(a, m);
    g.base = this.out;
    g.tracking = true;
    return g;
  }

  /** The relations out of a, to be changed: copied first while they are still those of the graph forked from. */
  private own(a: number): Map<number, Agg> | undefined {
    const m = this.out.get(a);
    if (!m || !this.base || this.base.get(a) !== m) return m;
    const copy = new Map<number, Agg>();
    for (const [b, agg] of m) copy.set(b, { ...agg });
    this.out.set(a, copy);
    return copy;
  }

  add(a: number, b: number, edges: number, locations: number): void {
    if (a === b) return;
    this.touch(a, b);
    let m = this.own(a);
    if (!m) this.out.set(a, (m = new Map()));
    const agg = m.get(b);
    if (agg) {
      agg.edges += edges;
      agg.locations += locations;
    } else m.set(b, { edges, locations });
  }

  sub(a: number, b: number, edges: number, locations: number): void {
    if (a === b) return;
    this.touch(a, b);
    const m = this.own(a);
    const agg = m?.get(b);
    if (!m || !agg) return;
    agg.edges -= edges;
    agg.locations -= locations;
    if (agg.edges <= 0) m.delete(b);
  }

  private touch(a: number, b: number): void {
    if (!this.tracking) return;
    const k = key2(a, b);
    if (this.touched.has(k)) return;
    const agg = this.out.get(a)?.get(b);
    this.touched.set(k, agg ? { ...agg } : { edges: 0, locations: 0 });
  }

  /** Relations that appeared and vanished since the last call, and starts the next step. */
  flush(): { added: [number, number, Agg][]; removed: [number, number, Agg][] } {
    const added: [number, number, Agg][] = [];
    const removed: [number, number, Agg][] = [];
    for (const [k, before] of this.touched) {
      const a = Math.floor(k / SEP);
      const b = k % SEP;
      const now = this.out.get(a)?.get(b);
      if (before.edges === 0 && now) added.push([a, b, { ...now }]);
      else if (before.edges > 0 && !now) removed.push([a, b, before]);
    }
    this.touched = new Map();
    if (added.length > 0 || removed.length > 0) this.version++;
    return { added, removed };
  }

  /**
   * Component number per group (Tarjan, iterative), on the relations as they are, minus `skip` and plus `extra`
   * (both keyed by `key2`): with the relations a step added skipped and those it removed added back, this is the
   * graph before the step.
   */
  components(nodeCount: number, skip: Set<number>, extra: Map<number, number[]>): Int32Array {
    const neighbours = (v: number): number[] => {
      const list: number[] = [];
      const m = this.out.get(v);
      if (m) for (const w of m.keys()) if (!skip.has(key2(v, w))) list.push(w);
      const more = extra.get(v);
      if (more) list.push(...more);
      return list;
    };
    const comp = new Int32Array(nodeCount).fill(-1);
    const index = new Int32Array(nodeCount).fill(-1);
    const low = new Int32Array(nodeCount);
    const onStack = new Uint8Array(nodeCount);
    const stack: number[] = [];
    let next = 0;
    let comps = 0;
    for (let s = 0; s < nodeCount; s++) {
      if (index[s]! >= 0) continue;
      if (!this.out.has(s) && !extra.has(s)) {
        // No outgoing relation: a component of its own.
        index[s] = next++;
        comp[s] = comps++;
        continue;
      }
      const frames: { v: number; list: number[]; i: number }[] = [{ v: s, list: neighbours(s), i: 0 }];
      index[s] = low[s] = next++;
      stack.push(s);
      onStack[s] = 1;
      while (frames.length > 0) {
        const f = frames[frames.length - 1]!;
        if (f.i < f.list.length) {
          const w = f.list[f.i++]!;
          if (index[w]! < 0) {
            index[w] = low[w] = next++;
            stack.push(w);
            onStack[w] = 1;
            frames.push({ v: w, list: neighbours(w), i: 0 });
          } else if (onStack[w]) low[f.v] = Math.min(low[f.v]!, index[w]!);
          continue;
        }
        frames.pop();
        if (frames.length > 0) {
          const p = frames[frames.length - 1]!.v;
          low[p] = Math.min(low[p]!, low[f.v]!);
        }
        if (low[f.v] === index[f.v]) {
          let w: number;
          do {
            w = stack.pop()!;
            onStack[w] = 0;
            comp[w] = comps;
          } while (w !== f.v);
          comps++;
        }
      }
    }
    return comp;
  }
}

/** Compressed adjacency: the neighbours of v are `list[start[v] .. start[v + 1])`. */
interface Csr {
  start: Int32Array;
  list: Int32Array;
}

function csr(n: number, pairs: [Int32Array, Int32Array], count: number, distinct: boolean): Csr {
  const [from, to] = pairs;
  const start = new Int32Array(n + 1);
  for (let i = 0; i < count; i++) start[from[i]! + 1]!++;
  for (let v = 0; v < n; v++) start[v + 1]! += start[v]!;
  const list = new Int32Array(count);
  const cursor = start.slice(0, n);
  for (let i = 0; i < count; i++) list[cursor[from[i]!]!++] = to[i]!;
  if (!distinct) return { start, list };
  // Drop repeated neighbours: one entry per (v, w).
  const stamp = new Int32Array(n).fill(-1);
  const outStart = new Int32Array(n + 1);
  const out = new Int32Array(count);
  let k = 0;
  for (let v = 0; v < n; v++) {
    outStart[v] = k;
    for (let i = start[v]!, end = start[v + 1]!; i < end; i++) {
      const w = list[i]!;
      if (stamp[w] === v) continue;
      stamp[w] = v;
      out[k++] = w;
    }
  }
  outStart[n] = k;
  return { start: outStart, list: out.subarray(0, k) };
}

const neighboursOf = (g: Csr, v: number) => (g.start[v + 1]! > g.start[v]! ? g.list.subarray(g.start[v]!, g.start[v + 1]!) : EMPTY);

/** The chain of a removal: which further types it leaves unused. */
interface ChainRule {
  readonly basis: "analysis" | "approximation";
  /** Marks `group` as removed and returns what is unused only because of it. */
  remove(group: number[]): { index: number; depth: number; testsOnly: boolean }[];
  /** A chain in the state this one has, for one preview; removals there leave this one as it is. */
  fork(): ChainRule;
}

/** Basis `analysis`: reachability from the roots of the provider's analysis, kept up to date on removal. */
class AnalysisChain implements ChainRule {
  readonly basis = "analysis" as const;
  private alive: Uint8Array;
  /** Alive and may die: used, reached through the type relations, not a root of any kind. */
  private mortal: Uint8Array;
  private gone: Uint8Array;
  /** Reached only by tests (the provider said so, or an earlier step left it so). */
  private testReached: Uint8Array;

  constructor(
    private n: number,
    private liveOut: Csr,
    private liveIn: Csr,
    private refOut: Csr,
    private refIn: Csr,
    private inTest: Uint8Array,
    reading: UsageReading,
    ids: string[],
    kept: Uint8Array,
  ) {
    this.alive = new Uint8Array(n);
    this.mortal = new Uint8Array(n);
    this.gone = new Uint8Array(n);
    this.testReached = new Uint8Array(n);
    const state = (i: number) => reading.types.get(ids[i]!)?.verdict.state ?? "notJudged";
    const enter = new Uint8Array(n);
    const queue: number[] = [];
    for (let i = 0; i < n; i++) {
      if (inTest[i]) continue;
      const s = state(i);
      if (s === "testsOnly") this.testReached[i] = 1;
      if (s !== "used" && s !== "root" && s !== "notJudged") continue;
      enter[i] = 1;
      if (s === "root" || s === "notJudged" || kept[i]) {
        this.alive[i] = 1;
        queue.push(i);
      }
    }
    const spread = (from: number) => {
      for (let q = from; q < queue.length; q++) {
        for (const w of neighboursOf(liveOut, queue[q]!)) {
          if (this.alive[w] || !enter[w]) continue;
          this.alive[w] = 1;
          this.mortal[w] = 1;
          queue.push(w);
        }
      }
    };
    spread(0);
    // Used types the relations do not reach live for reasons outside the model; they never die here.
    const first = queue.length;
    for (let i = 0; i < n; i++) {
      if (enter[i] && !this.alive[i]) {
        this.alive[i] = 1;
        queue.push(i);
      }
    }
    spread(first);
  }

  /** Per node: the epoch of the last removal that put it into the region, and its position there. */
  private seen: Int32Array | null = null;
  private position: Int32Array | null = null;
  private epoch = 0;

  fork(): AnalysisChain {
    // The graphs, the tests and the mortal types never change; what is alive, gone and reached by tests does.
    const c = Object.create(AnalysisChain.prototype) as AnalysisChain;
    Object.assign(c, this, { alive: this.alive.slice(), gone: this.gone.slice(), testReached: this.testReached.slice(), seen: null, position: null, epoch: 0 });
    return c;
  }

  /** True when an immortal live type refers to v: then v lives whatever is removed. */
  private heldByImmortal(v: number): boolean {
    for (const u of neighboursOf(this.liveIn, v)) if (this.alive[u] && !this.mortal[u] && !this.gone[u]) return true;
    return false;
  }

  remove(group: number[]): { index: number; depth: number; testsOnly: boolean }[] {
    const fresh = group.filter((g) => !this.gone[g]);
    const wasAlive = fresh.filter((g) => this.alive[g]);
    for (const g of fresh) {
      this.gone[g] = 1;
      this.alive[g] = 0;
    }
    const seen = (this.seen ??= new Int32Array(this.n));
    const position = (this.position ??= new Int32Array(this.n));
    const epoch = ++this.epoch;
    const inRegion = (w: number) => seen[w] === epoch;
    // Affected: what the removed types kept alive, followed through mortal types. Only what was alive kept anything
    // alive; a type an immortal one refers to stays, and so does everything it reaches, so the region stops there.
    const region: number[] = [];
    const visit = (w: number) => {
      if (!this.alive[w] || !this.mortal[w] || this.gone[w] || seen[w] === epoch) return;
      seen[w] = epoch;
      if (this.heldByImmortal(w)) {
        position[w] = -1;
        return;
      }
      position[w] = region.length;
      region.push(w);
    };
    for (const g of wasAlive) for (const w of neighboursOf(this.liveOut, g)) visit(w);
    for (let q = 0; q < region.length; q++) for (const w of neighboursOf(this.liveOut, region[q]!)) visit(w);
    if (region.length === 0) return [];
    // Supported from outside the region: still alive, and what it reaches in the region too.
    const keep = new Uint8Array(region.length);
    const queue: number[] = [];
    for (let q = 0; q < region.length; q++) {
      const v = region[q]!;
      for (const u of neighboursOf(this.liveIn, v)) {
        if (this.alive[u] && !this.gone[u] && !(inRegion(u) && position[u]! >= 0)) {
          keep[q] = 1;
          queue.push(v);
          break;
        }
      }
    }
    for (let q = 0; q < queue.length; q++) {
      for (const w of neighboursOf(this.liveOut, queue[q]!)) {
        if (!inRegion(w)) continue;
        const at = position[w]!;
        if (at < 0 || keep[at]) continue;
        keep[at] = 1;
        queue.push(w);
      }
    }
    // Dead: in the region and not kept. Marked by epoch + position, read through `isDead`.
    const isDead = (w: number) => inRegion(w) && position[w]! >= 0 && !keep[position[w]!];
    let deadCount = 0;
    for (let q = 0; q < region.length; q++) {
      if (keep[q]) continue;
      this.alive[region[q]!] = 0;
      deadCount++;
    }
    if (deadCount === 0) return [];

    // Depth: breadth first from the removed types through what dies.
    const depth = new Map<number, number>();
    const order: number[] = [];
    for (const g of fresh) for (const w of neighboursOf(this.liveOut, g)) if (isDead(w) && !depth.has(w)) depth.set(w, 1), order.push(w);
    for (let q = 0; q < order.length; q++) {
      const v = order[q]!;
      for (const w of neighboursOf(this.liveOut, v)) if (isDead(w) && !depth.has(w)) depth.set(w, depth.get(v)! + 1), order.push(w);
    }
    // What tests still reach: from a test type or a type only tests reach, through what dies (refers only).
    const tests: number[] = [];
    for (const d of order) {
      for (const u of neighboursOf(this.refIn, d)) {
        if (this.gone[u]) continue;
        if (this.inTest[u] || (this.testReached[u] && !isDead(u))) {
          this.testReached[d] = 1;
          tests.push(d);
          break;
        }
      }
    }
    for (let q = 0; q < tests.length; q++) {
      for (const w of neighboursOf(this.refOut, tests[q]!)) {
        if (!isDead(w) || this.testReached[w]) continue;
        this.testReached[w] = 1;
        tests.push(w);
      }
    }
    return order.map((index) => ({ index, depth: depth.get(index)!, testsOnly: this.testReached[index] === 1 }));
  }
}

/** Basis `approximation`: the rules of the lens Unused, stage 1, counted on: no incoming relation left. */
class ApproximationChain implements ChainRule {
  readonly basis = "approximation" as const;
  private dependants: Int32Array;
  private wasCandidate: Uint8Array;
  private gone: Uint8Array;

  constructor(
    n: number,
    private refOut: Csr,
    refIn: Csr,
    private counted: Uint8Array,
  ) {
    this.dependants = new Int32Array(n);
    this.wasCandidate = new Uint8Array(n);
    this.gone = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      this.dependants[i] = refIn.start[i + 1]! - refIn.start[i]!;
      if (this.dependants[i] === 0) this.wasCandidate[i] = 1;
    }
  }

  fork(): ApproximationChain {
    const c = Object.create(ApproximationChain.prototype) as ApproximationChain;
    Object.assign(c, this, { dependants: this.dependants.slice(), gone: this.gone.slice() });
    return c;
  }

  remove(group: number[]): { index: number; depth: number; testsOnly: boolean }[] {
    const out: { index: number; depth: number; testsOnly: boolean }[] = [];
    const queue: [number, number][] = [];
    for (const g of group) {
      if (this.gone[g]) continue;
      this.gone[g] = 1;
      queue.push([g, 0]);
    }
    for (let q = 0; q < queue.length; q++) {
      const [v, d] = queue[q]!;
      for (const w of neighboursOf(this.refOut, v)) {
        if (this.gone[w]) continue;
        this.dependants[w]!--;
        if (this.dependants[w] !== 0 || !this.counted[w] || this.wasCandidate[w]) continue;
        this.gone[w] = 1;
        out.push({ index: w, depth: d + 1, testsOnly: false });
        queue.push([w, d + 1]);
      }
    }
    return out;
  }
}

/** Forms the lens does not count: nothing refers to them by design (`unused.ts`). */
const NOT_COUNTED_FORMS: ReadonlySet<number> = new Set([BuildingForm.Station, BuildingForm.Hall, BuildingForm.Power, BuildingForm.School]);

const EFFECTIVE_PUBLIC = "public";

/** Districts as a working copy numbers them: by project and namespace of the outermost type. */
interface DistrictTable {
  index: Map<string, number>;
  project: number[];
  ns: string[];
}

function districtRowOf(table: DistrictTable, projectIndex: Map<string, number>, project: string, ns: string): number {
  const key = `${project}\u0000${ns}`;
  let d = table.index.get(key);
  if (d === undefined) {
    d = table.project.length;
    table.index.set(key, d);
    table.project.push(projectIndex.get(project)!);
    table.ns.push(ns);
  }
  return d;
}

/** Key of the name index of type i: live top-level types by project, namespace, plain name and arity; nested ones by outer type. */
function nameKeyOf(outer: number, project: string, ns: string, name: string): string {
  const plain = plainTypeName(name);
  const arity = typeArity(name);
  return outer >= 0 ? `o${outer}|${plain}|${arity}` : `${project}|${ns}|${plain}|${arity}`;
}

/** Key of the name index over all projects; null for a nested type. */
function anywhereKeyOf(outer: number, ns: string, name: string): string | null {
  return outer >= 0 ? null : `${ns}|${plainTypeName(name)}|${typeArity(name)}`;
}

/**
 * What a preview reads from a model before its first step: the types and their places, the edges and their graphs,
 * the relations between districts and projects, the rank of the projects, the analysis of use and the chain as it
 * starts. It is built once per model (`workspaceBase`) and never changed: every preview works on its own `Workspace`,
 * which copies only what its steps change. The lists built on first use (members, files, names) are kept here too.
 */
class WorkspaceBase implements EffectBase {
  readonly n: number;
  readonly ids: string[];
  readonly index = new Map<string, number>();
  readonly qualified: string[];
  /** The state before any step; a workspace starts from copies of these. */
  readonly project: string[];
  readonly ns: string[];
  readonly name: string[];
  readonly districtRow: Int32Array;
  readonly projectRow: Int32Array;
  readonly districtTable: DistrictTable = { index: new Map(), project: [], ns: [] };
  readonly outer: Int32Array;
  readonly root: Int32Array;
  readonly children: number[][];
  readonly loc: Float64Array;
  readonly access: string[];
  readonly files: string[][];
  readonly firstLine: number[];
  readonly inTest: Uint8Array;
  readonly kept: Uint8Array;
  readonly kind: string[];

  readonly edgeCount: number;
  readonly eFrom: Int32Array;
  readonly eTo: Int32Array;
  readonly eCount: Float64Array;
  readonly eKind: string[];
  readonly eUncertain: Uint8Array;
  readonly outEdges: Csr;
  readonly inEdges: Csr;
  readonly refOut: Csr;
  readonly refIn: Csr;

  readonly projectIndex = new Map<string, number>();
  readonly projectName: string[];
  readonly projectTest: Uint8Array;
  readonly projectFriends: Set<string>[];
  readonly projectPath: string[];
  readonly rank: Int32Array;
  readonly unanalysedProjects: number;
  readonly projectCount: number;
  readonly districtCount: number;
  /** Direction of the project relations as the city ranks them, keyed `from * projectCount + to`. */
  readonly flow = new Map<number, "down" | "against" | "cycle">();

  /** The relations between districts and between projects before any step; a workspace forks them. */
  readonly districts = new LevelGraph();
  readonly projects = new LevelGraph();
  /** The chain before any removal; a workspace forks it. */
  readonly chain: ChainRule;
  readonly reading: UsageReading;

  /** What the base was built from, to notice a model that was changed after its first preview. */
  private readonly shape: readonly unknown[];

  constructor(readonly model: Model) {
    this.shape = shapeOf(model);
    // --- projects -------------------------------------------------------------------------------
    const seenProjects = new Set<string>();
    const projects = model.projects.filter((p) => !seenProjects.has(p.id) && !!seenProjects.add(p.id));
    projects.forEach((p, i) => this.projectIndex.set(p.id, i));
    this.projectName = projects.map((p) => p.name);
    this.projectPath = projects.map((p) => p.path);
    this.projectTest = Uint8Array.from(projects, (p) => (p.isTest || p.outputKind === "test" ? 1 : 0));
    this.projectFriends = projects.map((p) => new Set(p.friends ?? []));
    this.unanalysedProjects = projects.filter((p) => !p.analyzed).length;

    // --- types ----------------------------------------------------------------------------------
    const types = model.types.filter((t) => {
      if (this.index.has(t.id) || !this.projectIndex.has(t.project)) return false;
      this.index.set(t.id, this.index.size);
      return true;
    });
    const n = (this.n = types.length);
    this.ids = types.map((t) => t.id);
    this.qualified = types.map((t) => t.qualifiedName);
    this.project = types.map((t) => t.project);
    this.ns = types.map((t) => t.ns);
    this.name = types.map((t) => t.name);
    this.kind = types.map((t) => t.kind);
    this.outer = Int32Array.from(types, (t) => (t.outer !== null ? (this.index.get(t.outer) ?? -1) : -1));
    this.children = Array.from({ length: n }, () => []);
    for (let i = 0; i < n; i++) if (this.outer[i]! >= 0) this.children[this.outer[i]!]!.push(i);
    this.root = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      let r = i;
      for (let guard = 0; this.outer[r]! >= 0 && guard < 64; guard++) r = this.outer[r]!;
      this.root[i] = r;
    }
    this.loc = Float64Array.from(types, (t) => t.metrics?.loc ?? 0);
    this.access = types.map((t) => t.access);
    this.files = types.map((t) => (t.files ?? []).map((f) => f.path));
    this.firstLine = types.map((t) => t.files?.[0]?.start ?? 1);
    this.projectRow = Int32Array.from(types, (t) => this.projectIndex.get(t.project)!);
    this.inTest = Uint8Array.from(this.projectRow, (p) => this.projectTest[p]!);
    this.reading = readUsage(model);
    const keeps = (id: string) => this.reading.types.get(id)?.notes.some((note) => note.kind === "keep" && note.form !== "attribute") ?? false;
    this.kept = Uint8Array.from(this.ids, (id) => (keeps(id) ? 1 : 0));
    this.districtRow = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const r = this.root[i]!;
      this.districtRow[i] = districtRowOf(this.districtTable, this.projectIndex, this.project[r]!, this.ns[r]!);
    }

    // --- edges ----------------------------------------------------------------------------------
    const ec = model.edges.length;
    const eFrom = new Int32Array(ec);
    const eTo = new Int32Array(ec);
    const eCount = new Float64Array(ec);
    const eUncertain = new Uint8Array(ec);
    const eKind: string[] = [];
    let k = 0;
    for (const e of model.edges) {
      const a = this.index.get(e.from);
      const b = this.index.get(e.to);
      if (a === undefined || b === undefined || a === b) continue;
      eFrom[k] = a;
      eTo[k] = b;
      eCount[k] = Math.max(1, e.count || 1);
      eUncertain[k] = e.uncertain ? 1 : 0;
      eKind.push(normalizeEdgeKind(e.kind));
      k++;
    }
    this.edgeCount = k;
    this.eFrom = eFrom.subarray(0, k);
    this.eTo = eTo.subarray(0, k);
    this.eCount = eCount.subarray(0, k);
    this.eUncertain = eUncertain.subarray(0, k);
    this.eKind = eKind;
    const edgeIds = Int32Array.from({ length: k }, (_, i) => i);
    this.outEdges = csr(n, [this.eFrom, edgeIds], k, false);
    this.inEdges = csr(n, [this.eTo, edgeIds], k, false);
    this.refOut = csr(n, [this.eFrom, this.eTo], k, true);
    this.refIn = csr(n, [this.eTo, this.eFrom], k, true);

    // --- levels: each edge's share, as `Workspace.addEdge` adds it -------------------------------------------
    for (let e = 0; e < k; e++) {
      const a = this.eFrom[e]!;
      const b = this.eTo[e]!;
      const da = this.districtRow[a]!;
      const db = this.districtRow[b]!;
      const count = this.eCount[e]!;
      if (da !== db) this.districts.add(da, db, 1, count);
      if (this.eUncertain[e]) continue;
      const pa = this.projectRow[a]!;
      const pb = this.projectRow[b]!;
      if (pa !== pb) this.projects.add(pa, pb, 1, count);
    }

    // --- rank of the projects, as the city computes it ----------------------------------------------
    const pc = projects.length;
    const weights = new Map<number, number>();
    for (let e = 0; e < k; e++) {
      const a = this.projectRow[this.eFrom[e]!]!;
      const b = this.projectRow[this.eTo[e]!]!;
      if (a !== b) weights.set(key2(a, b), (weights.get(key2(a, b)) ?? 0) + this.eCount[e]!);
    }
    const rankEdges = [...weights].sort((x, y) => x[0] - y[0]).map(([key, weight]) => ({ from: Math.floor(key / SEP), to: key % SEP, weight }));
    const lower = this.projectName.map((s) => s.toLowerCase());
    const order = Array.from({ length: pc }, (_, p) => p).sort(
      (a, b) => compareLabels(lower[a]!, this.projectName[a]!, lower[b]!, this.projectName[b]!) || compareStrings(projects[a]!.id, projects[b]!.id),
    );
    const ranked = dependencyRank(pc, rankEdges, order);
    this.rank = ranked.rank;
    rankEdges.forEach((e, i) => this.flow.set(e.from * pc + e.to, ranked.flow[i]!));
    this.projectCount = pc;
    this.districtCount = this.districtTable.project.length;

    // --- chain ----------------------------------------------------------------------------------
    if (this.reading.judged) {
      const live: [number[], number[]] = [[], []];
      for (let e = 0; e < k; e++) {
        live[0].push(this.eFrom[e]!);
        live[1].push(this.eTo[e]!);
        if (this.eKind[e] === "inherit") {
          live[0].push(this.eTo[e]!);
          live[1].push(this.eFrom[e]!);
        }
      }
      for (let i = 0; i < n; i++) {
        if (this.outer[i]! < 0) continue;
        live[0].push(this.outer[i]!);
        live[1].push(i);
      }
      const from = Int32Array.from(live[0]);
      const to = Int32Array.from(live[1]);
      const liveOut = csr(n, [from, to], from.length, true);
      const liveIn = csr(n, [to, from], from.length, true);
      this.chain = new AnalysisChain(n, liveOut, liveIn, this.refOut, this.refIn, this.inTest, this.reading, this.ids, this.kept);
    } else {
      const counted = new Uint8Array(n);
      const ui = this.projectName.map((p) => isUiProject(p));
      for (let i = 0; i < n; i++) {
        const t = types[i]!;
        if (t.generated || this.inTest[i] || this.kept[i]) continue;
        const form = classifyBuilding({
          kind: t.kind,
          name: t.name,
          role: t.role,
          isStatic: t.modifiers?.includes("static") === true,
          inTest: false,
          inUi: ui[this.projectIndex.get(t.project)!] === true,
        }).form;
        if (!NOT_COUNTED_FORMS.has(form)) counted[i] = 1;
      }
      this.chain = new ApproximationChain(n, this.refOut, this.refIn, counted);
    }
  }

  /** False when the model's lists were replaced or grew or shrank since the base was built: then it is built anew. */
  fits(model: Model): boolean {
    const now = shapeOf(model);
    return now.length === this.shape.length && now.every((x, i) => x === this.shape[i]);
  }

  readonly projectId = (p: number): string => this.projectIdOf(p);
  readonly edgesOut = (v: number): Int32Array => neighboursOf(this.outEdges, v);
  readonly edgesIn = (v: number): Int32Array => neighboursOf(this.inEdges, v);

  private memberIndex: MemberIndex | null = null;
  /** Members and their relations, built on the first step on a member of any preview. */
  get members(): MemberIndex {
    return (this.memberIndex ??= new MemberIndex(this.model));
  }

  private memberPlaces_ = new Map<number, Map<string, { all: number; certain: number }>>();
  /**
   * Places of the member relations out of the members of type row a, per `<type row of the other member>>kind`
   * (relations inside a left out), all and certain ones; built per type on first use.
   */
  memberPlaces(a: number): ReadonlyMap<string, { all: number; certain: number }> {
    let out = this.memberPlaces_.get(a);
    if (out) return out;
    out = new Map();
    const mi = this.members;
    for (const m of mi.of(this.ids[a]!)) {
      for (const e of mi.callees(m.id)) {
        const y = mi.byId.get(e.to)!;
        const b = this.index.get(y.type);
        if (b === undefined || b === a) continue;
        const key = `${b}>${normalizeEdgeKind(e.kind)}`;
        let p = out.get(key);
        if (!p) out.set(key, (p = { all: 0, certain: 0 }));
        const places = Math.max(1, e.count || 1);
        p.all += places;
        if (!e.uncertain) p.certain += places;
      }
    }
    this.memberPlaces_.set(a, out);
    return out;
  }

  private files_: Map<string, number[]> | null = null;
  /** Types per file, built on first use. */
  get fileTypes(): Map<string, number[]> {
    if (!this.files_) {
      this.files_ = new Map();
      for (let i = 0; i < this.n; i++) {
        for (const f of new Set(this.files[i])) {
          const list = this.files_.get(f);
          if (list) list.push(i);
          else this.files_.set(f, [i]);
        }
      }
    }
    return this.files_;
  }

  private projectIds: string[] | null = null;
  projectIdOf(p: number): string {
    if (!this.projectIds) {
      this.projectIds = [];
      for (const [id, i] of this.projectIndex) this.projectIds[i] = id;
    }
    return this.projectIds[p]!;
  }

  private nameIndex: { names: SortedNames; anywhere: SortedNames } | null = null;
  /** The name indexes before any step; built on the first use of a preview. */
  get names(): { names: SortedNames; anywhere: SortedNames } {
    return (this.nameIndex ??= {
      names: new SortedNames(this.n, (i) => nameKeyOf(this.outer[i]!, this.project[i]!, this.ns[i]!, this.name[i]!)),
      anywhere: new SortedNames(this.n, (i) => anywhereKeyOf(this.outer[i]!, this.ns[i]!, this.name[i]!)),
    });
  }
}

/**
 * A name index before any step, kept small for the life of the model: the types sorted by key and then by row, so the
 * types of one key are one run, found by binary search, in ascending order of the type. The keys are made again from
 * the base on each search instead of being kept (at 100,000 types that is 40 MB less).
 */
class SortedNames {
  private readonly order: Int32Array;

  constructor(n: number, private readonly keyOf: (i: number) => string | null) {
    const keys: (string | null)[] = new Array(n);
    const rows: number[] = [];
    for (let i = 0; i < n; i++) {
      keys[i] = keyOf(i);
      if (keys[i] !== null) rows.push(i);
    }
    rows.sort((a, b) => (keys[a]! < keys[b]! ? -1 : keys[a]! > keys[b]! ? 1 : a - b));
    this.order = Int32Array.from(rows);
  }

  /** The types of a key in ascending order, or undefined when no type has it. */
  list(key: string): number[] | undefined {
    const { order } = this;
    let lo = 0;
    let hi = order.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.keyOf(order[mid]!)! < key) lo = mid + 1;
      else hi = mid;
    }
    const out: number[] = [];
    for (let i = lo; i < order.length && this.keyOf(order[i]!) === key; i++) out.push(order[i]!);
    return out.length > 0 ? out : undefined;
  }
}

/** The lists of a model and their lengths: replacing or resizing one makes the base of its previews stale. */
function shapeOf(model: Model): unknown[] {
  return [
    model.types, model.types.length, model.edges, model.edges.length, model.projects, model.projects.length,
    model.members, model.members?.length, model.memberEdges, model.memberEdges?.length, model.analyses, model.analyses?.usage,
  ];
}

const bases = new WeakMap<Model, WorkspaceBase>();

/**
 * The base of the previews of a model, built on its first preview and kept as long as the model lives. A model is
 * taken to stay as it is once previewed (the server never changes a loaded model); one whose lists were replaced or
 * changed in size gets a new base.
 */
function workspaceBase(model: Model): WorkspaceBase {
  let base = bases.get(model);
  if (!base || !base.fits(model)) {
    base = new WorkspaceBase(model);
    bases.set(model, base);
  }
  return base;
}

/**
 * The working copy of one preview: the base of the model for everything no step changes, and its own copies of what
 * the steps change (places and names of the types, removals, the relations between districts and projects, the
 * chain, the members a step touched, the edges a member move made or took away).
 */
class Workspace {
  readonly n: number;
  readonly ids: string[];
  readonly index: Map<string, number>;
  readonly qualified: string[];
  /** Current state, changed by the steps. */
  readonly project: string[];
  readonly ns: string[];
  readonly name: string[];
  readonly removed: Uint8Array;
  readonly outer: Int32Array;
  readonly root: Int32Array;
  readonly children: number[][];
  readonly loc: Float64Array;
  readonly access: string[];
  readonly files: string[][];
  readonly firstLine: number[];
  readonly inTest: Uint8Array;
  readonly kept: Uint8Array;
  /** District and project row per type, kept up to date by moves. */
  private districtRow: Int32Array;
  private projectRow: Int32Array;

  readonly edgeCount: number;
  readonly eFrom: Int32Array;
  readonly eTo: Int32Array;
  readonly eCount: Float64Array;
  readonly eKind: string[];
  readonly eUncertain: Uint8Array;
  readonly outEdges: Csr;
  readonly inEdges: Csr;
  readonly refOut: Csr;
  readonly refIn: Csr;

  readonly projectIndex: Map<string, number>;
  readonly projectName: string[];
  readonly projectTest: Uint8Array;
  readonly projectFriends: Set<string>[];
  readonly projectPath: string[];
  readonly rank: Int32Array;

  readonly districtIndex: Map<string, number>;
  readonly districtProject: number[];
  readonly districtNs: string[];
  readonly districts: LevelGraph;
  readonly projects: LevelGraph;
  /** Live top-level types by project, namespace, plain name and arity; nested ones by outer type. Only keys used so far. */
  private names = new Map<string, Set<number>>();
  /** Live top-level types by namespace, plain name and arity, over all projects. Only keys used so far. */
  private namesAnywhere = new Map<string, Set<number>>();
  readonly chain: ChainRule;
  readonly unanalysedProjects: number;
  readonly reading: UsageReading;

  readonly kind: string[];
  /** Types a step moved or removed. */
  readonly touched = new Set<number>();
  /** Members removed by earlier steps: they no longer call anything. */
  readonly goneMembers = new Set<string>();
  /** Members an earlier step moved: the type row they are in now. */
  readonly movedMembers = new Map<string, number>();
  /** Members an earlier step renamed: their name and signature now. */
  readonly renamedMembers = new Map<string, { name: string; signature: string }>();

  // --- type edges a member move changed: the edges of the model stay, these lie over them -----------------------------
  /** Edges of the model a member move took away, by index; null until the first one. */
  private edgeGone: Uint8Array | null = null;
  /** Edges of the model whose certainty a member move changed. */
  private edgeUncertainNow = new Map<number, boolean>();
  /** Edges a member move made, with indexes from `edgeCount` on; `gone` while no member relation makes one. */
  private extra: { from: number; to: number; count: number; kind: string; uncertain: boolean; gone: boolean }[] = [];
  private extraOut = new Map<number, number[]>();
  private extraIn = new Map<number, number[]>();
  /** Per pair of types and kind that a member move touched (`a>b>kind`): the places that left and came. */
  private shifts = new Map<string, PairShift>();

  /** Members and their relations, built on the first step on a member. */
  get members(): MemberIndex {
    return this.base.members;
  }

  edgeFrom(e: number): number {
    return e < this.edgeCount ? this.eFrom[e]! : this.extra[e - this.edgeCount]!.from;
  }
  edgeTo(e: number): number {
    return e < this.edgeCount ? this.eTo[e]! : this.extra[e - this.edgeCount]!.to;
  }
  edgeCountOf(e: number): number {
    return e < this.edgeCount ? this.eCount[e]! : this.extra[e - this.edgeCount]!.count;
  }
  edgeKind(e: number): string {
    return e < this.edgeCount ? this.eKind[e]! : this.extra[e - this.edgeCount]!.kind;
  }
  edgeUncertain(e: number): boolean {
    if (e >= this.edgeCount) return this.extra[e - this.edgeCount]!.uncertain;
    return this.edgeUncertainNow.get(e) ?? this.eUncertain[e] === 1;
  }

  /** Live type edges out of v (the model's, without those member moves took away, and those they made). */
  outOf(v: number): ArrayLike<number> & Iterable<number> {
    return this.overlaid(neighboursOf(this.outEdges, v), this.extraOut.get(v));
  }

  /** Live type edges into v. */
  inOf(v: number): ArrayLike<number> & Iterable<number> {
    return this.overlaid(neighboursOf(this.inEdges, v), this.extraIn.get(v));
  }

  private overlaid(base: Int32Array, more: number[] | undefined): ArrayLike<number> & Iterable<number> {
    if (!this.edgeGone && !more) return base;
    const out: number[] = [];
    for (const e of base) if (!this.edgeGone?.[e]) out.push(e);
    if (more) for (const e of more) if (!this.extra[e - this.edgeCount]!.gone) out.push(e);
    return out;
  }

  /** The working copy as the comparison of before and after reads it (`proposal-effect.ts`). */
  after(): EffectAfter {
    return {
      touched: this.touched,
      removed: this.removed,
      district: (i) => this.district(i),
      project: (i) => this.projectOf(i),
      ns: this.ns,
      districts: this.districts,
      projects: this.projects,
      districtCount: this.districtProject.length,
      districtId: (d) => this.districtId(d),
      districtLabel: (d) => this.districtLabel(d),
      movedMembers: this.movedMembers,
    };
  }

  /**
   * Moves member `id` into type row `to`: every relation of the member leaves the pair of types it is on and
   * comes to the pair it is on afterwards; the relations of the types follow (`pairAfter`), and so do the level graphs.
   * The steps after see the member where it went: a type move takes the relations it made along, a removal counts them
   * among its referrers. Relations of removed members are counted as the comparison counts them: they stay.
   */
  moveMember(id: string, to: number): void {
    const mi = this.members;
    const relations = new Set([...mi.callees(id), ...mi.callers(id)]);
    const changes: { places: number; certain: boolean; home: PairShift | null; from: PairShift | null; into: PairShift | null; back: boolean; away: boolean }[] = [];
    const touched = new Set<PairShift>();
    const shiftOf = (a: number, b: number, kind: string): PairShift | null => {
      if (a === b) return null;
      const s = this.shiftAt(a, b, kind);
      touched.add(s);
      return s;
    };
    for (const e of relations) {
      const x = mi.byId.get(e.from)!;
      const y = mi.byId.get(e.to)!;
      const a0 = this.index.get(x.type);
      const b0 = this.index.get(y.type);
      const a1 = this.memberRow(x);
      const b1 = this.memberRow(y);
      if (a0 === undefined || b0 === undefined || a1 === undefined || b1 === undefined) continue;
      const a2 = e.from === id ? to : a1;
      const b2 = e.to === id ? to : b1;
      if (a1 === a2 && b1 === b2) continue;
      const kind = normalizeEdgeKind(e.kind);
      const wasHome = a1 === a0 && b1 === b0;
      const goesHome = a2 === a0 && b2 === b0;
      changes.push({
        places: Math.max(1, e.count || 1),
        certain: !e.uncertain,
        home: wasHome || goesHome ? shiftOf(a0, b0, kind) : null,
        from: wasHome ? null : shiftOf(a1, b1, kind),
        into: goesHome ? null : shiftOf(a2, b2, kind),
        back: goesHome,
        away: wasHome,
      });
    }
    // The relations as they were leave the level graphs, and come back as they are after the move.
    for (const s of touched) this.contribute(s, -1);
    for (const c of changes) {
      const certain = c.certain ? c.places : 0;
      if (c.away && c.home) {
        c.home.homeAll -= c.places;
        c.home.homeCertain -= certain;
      } else if (c.from) {
        c.from.inAll -= c.places;
        c.from.inCertain -= certain;
      }
      if (c.back && c.home) {
        c.home.homeAll += c.places;
        c.home.homeCertain += certain;
      } else if (c.into) {
        c.into.inAll += c.places;
        c.into.inCertain += certain;
      }
    }
    this.movedMembers.set(id, to);
    for (const s of touched) {
      this.settle(s);
      this.contribute(s, 1);
    }
  }

  /** The record of a pair and kind, made on first use with every member relation of it still in place. */
  private shiftAt(a: number, b: number, kind: string): PairShift {
    const key = `${a}>${b}>${kind}`;
    let s = this.shifts.get(key);
    if (s) return s;
    const edges: number[] = [];
    let places = 0;
    let anyCertain = false;
    for (const e of neighboursOf(this.outEdges, a)) {
      if (this.eTo[e] !== b || this.eKind[e] !== kind) continue;
      edges.push(e);
      places += this.eCount[e]!;
      if (!this.eUncertain[e]) anyCertain = true;
    }
    const members = this.base.memberPlaces(a).get(`${b}>${kind}`);
    s = pairShift(a, b, kind, edges, places, anyCertain, members?.all ?? 0, members?.certain ?? 0);
    this.shifts.set(key, s);
    return s;
  }

  /** The live edges of a pair as the overlay has them now. */
  private liveEdges(s: PairShift): number[] {
    const out = s.edges.filter((e) => !this.edgeGone?.[e]);
    if (s.made >= 0 && !this.extra[s.made - this.edgeCount]!.gone) out.push(s.made);
    return out;
  }

  /** Adds (1) or takes away (-1) what the live edges of a pair give the level graphs, unless a type of it is removed. */
  private contribute(s: PairShift, sign: 1 | -1): void {
    if (this.removed[s.a] || this.removed[s.b]) return;
    for (const e of this.liveEdges(s)) this.addEdge(e, sign);
  }

  /** Lays the relation of a pair as it is now over the edges of the model. */
  private settle(s: PairShift): void {
    const now = pairAfter(s);
    const gone = now.is === "gone";
    for (const e of s.edges) {
      if (gone) (this.edgeGone ??= new Uint8Array(this.edgeCount))[e] = 1;
      else if (this.edgeGone) this.edgeGone[e] = 0;
      if (now.is === "kept" && now.certain === (this.eUncertain[e] === 1)) this.edgeUncertainNow.set(e, !now.certain);
      else this.edgeUncertainNow.delete(e);
    }
    if (now.is !== "made") {
      if (s.made >= 0) this.extra[s.made - this.edgeCount]!.gone = true;
      return;
    }
    if (s.made < 0) {
      s.made = this.edgeCount + this.extra.length;
      this.extra.push({ from: s.a, to: s.b, count: now.places, kind: s.kind, uncertain: !now.certain, gone: false });
      for (const [map, v] of [[this.extraOut, s.a], [this.extraIn, s.b]] as const) {
        const list = map.get(v);
        if (list) list.push(s.made);
        else map.set(v, [s.made]);
      }
      return;
    }
    const x = this.extra[s.made - this.edgeCount]!;
    x.count = now.places;
    x.uncertain = !now.certain;
    x.gone = false;
  }

  /** The type row a member is in now (an earlier step may have moved it); undefined when its type has no row. */
  memberRow(m: Member): number | undefined {
    return this.movedMembers.get(m.id) ?? this.index.get(m.type);
  }

  /** The members of type row t now: without those removed or moved away, with those moved in. */
  membersOf(t: number): Member[] {
    const mi = this.members;
    const out = mi.of(this.ids[t]!).filter((m) => !this.goneMembers.has(m.id) && (this.movedMembers.get(m.id) ?? t) === t);
    for (const [id, row] of this.movedMembers) if (row === t && mi.byId.get(id)!.type !== this.ids[t] && !this.goneMembers.has(id)) out.push(mi.byId.get(id)!);
    return out;
  }

  /** Name and signature of a member now (an earlier step may have renamed it). */
  memberNow(m: Member): { name: string; signature: string } {
    return this.renamedMembers.get(m.id) ?? { name: m.name, signature: this.members.signature(m) };
  }

  constructor(private readonly base: WorkspaceBase) {
    // What no step changes is the base's; what a step changes starts as a copy of it.
    this.n = base.n;
    this.ids = base.ids;
    this.index = base.index;
    this.qualified = base.qualified;
    this.project = base.project.slice();
    this.ns = base.ns.slice();
    this.name = base.name.slice();
    this.kind = base.kind;
    this.removed = new Uint8Array(base.n);
    this.outer = base.outer;
    this.children = base.children;
    this.root = base.root;
    this.loc = base.loc;
    this.access = base.access;
    this.files = base.files;
    this.firstLine = base.firstLine;
    this.projectRow = base.projectRow.slice();
    this.inTest = base.inTest;
    this.reading = base.reading;
    this.kept = base.kept;
    this.districtRow = base.districtRow.slice();
    this.districtIndex = new Map(base.districtTable.index);
    this.districtProject = base.districtTable.project.slice();
    this.districtNs = base.districtTable.ns.slice();

    this.edgeCount = base.edgeCount;
    this.eFrom = base.eFrom;
    this.eTo = base.eTo;
    this.eCount = base.eCount;
    this.eUncertain = base.eUncertain;
    this.eKind = base.eKind;
    this.outEdges = base.outEdges;
    this.inEdges = base.inEdges;
    this.refOut = base.refOut;
    this.refIn = base.refIn;

    this.projectIndex = base.projectIndex;
    this.projectName = base.projectName;
    this.projectTest = base.projectTest;
    this.projectFriends = base.projectFriends;
    this.projectPath = base.projectPath;
    this.unanalysedProjects = base.unanalysedProjects;
    this.rank = base.rank;

    this.districts = base.districts.fork();
    this.projects = base.projects.fork();
    this.chain = base.chain.fork();
  }

  /** Kinds of the notes a type has in the model. */
  noteKinds(i: number): Set<string> {
    return new Set(this.reading.types.get(this.ids[i]!)?.notes.map((note) => note.kind) ?? []);
  }

  /** Types per file (the files of a type never change). */
  get fileTypes(): Map<string, number[]> {
    return this.base.fileTypes;
  }

  // --- names ---------------------------------------------------------------------------------------

  private namesBuilt = false;
  /**
   * The name indexes are built on first use, from the state as it is then; claims and releases keep them. They start
   * from the indexes of the base: the keys of the types that earlier steps renamed, moved or removed are built anew
   * here, in ascending order of the type as a full build gives them; every other key is copied from the base when it
   * is first used.
   */
  private ensureNames(): void {
    if (this.namesBuilt) return;
    this.namesBuilt = true;
    const b = this.base;
    const dirty = new Set<number>();
    for (let i = 0; i < this.n; i++) if (this.removed[i] || this.name[i] !== b.name[i] || this.ns[i] !== b.ns[i] || this.project[i] !== b.project[i]) dirty.add(i);
    if (dirty.size === 0) return;
    const rebuild = (own: Map<string, Set<number>>, from: SortedNames, before: (i: number) => string | null, now: (i: number) => string | null) => {
      const keys = new Set<string>();
      for (const i of dirty) {
        const k = before(i);
        if (k !== null) keys.add(k);
        const c = this.removed[i] ? null : now(i);
        if (c !== null) keys.add(c);
      }
      for (const key of keys) {
        const list = (from.list(key) ?? []).filter((i) => !dirty.has(i));
        for (const i of dirty) if (!this.removed[i] && now(i) === key) list.push(i);
        list.sort((x, y) => x - y);
        own.set(key, new Set(list));
      }
    };
    const { names, anywhere } = b.names;
    rebuild(this.names, names, (i) => nameKeyOf(b.outer[i]!, b.project[i]!, b.ns[i]!, b.name[i]!), (i) => this.nameKey(i));
    rebuild(this.namesAnywhere, anywhere, (i) => anywhereKeyOf(b.outer[i]!, b.ns[i]!, b.name[i]!), (i) => this.anywhereKey(i));
  }

  /** The set of a key as this preview has it: the base's list, copied the first time it is used or changed here. */
  private nameSet(own: Map<string, Set<number>>, from: SortedNames, key: string): Set<number> | undefined {
    let set = own.get(key);
    if (!set) {
      const list = from.list(key);
      if (!list) return undefined;
      own.set(key, (set = new Set(list)));
    }
    return set;
  }

  private nameKey(i: number): string {
    return nameKeyOf(this.outer[i]!, this.project[i]!, this.ns[i]!, this.name[i]!);
  }

  private anywhereKey(i: number): string | null {
    return anywhereKeyOf(this.outer[i]!, this.ns[i]!, this.name[i]!);
  }

  claimName(i: number): void {
    if (!this.namesBuilt) return;
    const { names, anywhere } = this.base.names;
    const put = (own: Map<string, Set<number>>, from: SortedNames, key: string | null) => {
      if (key === null) return;
      const set = this.nameSet(own, from, key);
      if (set) set.add(i);
      else own.set(key, new Set([i]));
    };
    put(this.names, names, this.nameKey(i));
    put(this.namesAnywhere, anywhere, this.anywhereKey(i));
  }

  releaseName(i: number): void {
    if (!this.namesBuilt) return;
    const { names, anywhere } = this.base.names;
    this.nameSet(this.names, names, this.nameKey(i))?.delete(i);
    const k = this.anywhereKey(i);
    if (k !== null) this.nameSet(this.namesAnywhere, anywhere, k)?.delete(i);
  }

  /** Live types that would clash with type i under a new name, namespace or project (i itself left out). */
  clashes(i: number, name: string, ns: string, project: string): { same: number[]; elsewhere: number[] } {
    this.ensureNames();
    const { names, anywhere } = this.base.names;
    const plain = plainTypeName(name);
    const arity = typeArity(name);
    const nested = this.outer[i]! >= 0;
    const sameKey = nested ? `o${this.outer[i]}|${plain}|${arity}` : `${project}|${ns}|${plain}|${arity}`;
    const same = [...(this.nameSet(this.names, names, sameKey) ?? [])].filter((j) => j !== i && !this.removed[j]);
    const elsewhere = nested ? [] : [...(this.nameSet(this.namesAnywhere, anywhere, `${ns}|${plain}|${arity}`) ?? [])].filter((j) => j !== i && !this.removed[j] && this.project[j] !== project);
    return { same, elsewhere };
  }

  // --- levels --------------------------------------------------------------------------------------

  district(i: number): number {
    return this.districtRow[i]!;
  }

  /** Moves type i (and nothing else) to a project and namespace, with its cached district. */
  place(i: number, project: string, ns: string): void {
    this.touched.add(i);
    this.project[i] = project;
    this.ns[i] = ns;
    this.projectRow[i] = this.projectIndex.get(project)!;
  }

  /** Recomputes the cached districts of a group after a move (their root must be placed first). */
  replace(group: number[]): void {
    for (const g of group) this.districtRow[g] = this.districtOfRoot(this.root[g]!);
  }

  private districtOfRoot(r: number): number {
    return districtRowOf({ index: this.districtIndex, project: this.districtProject, ns: this.districtNs }, this.projectIndex, this.project[r]!, this.ns[r]!);
  }

  projectOf(i: number): number {
    return this.projectRow[i]!;
  }

  /** Adds (sign 1) or takes away (sign -1) the contribution of edge e to the level graphs. */
  addEdge(e: number, sign: 1 | -1): void {
    const a = this.edgeFrom(e);
    const b = this.edgeTo(e);
    const da = this.district(a);
    const db = this.district(b);
    const count = this.edgeCountOf(e);
    if (da !== db) {
      if (sign > 0) this.districts.add(da, db, 1, count);
      else this.districts.sub(da, db, 1, count);
    }
    if (this.edgeUncertain(e)) return;
    const pa = this.projectOf(a);
    const pb = this.projectOf(b);
    if (pa !== pb) {
      if (sign > 0) this.projects.add(pa, pb, 1, count);
      else this.projects.sub(pa, pb, 1, count);
    }
  }

  districtLabel(d: number): string {
    const ns = this.districtNs[d]!;
    return `${ns === "" ? "(global)" : ns} in ${this.projectName[this.districtProject[d]!]}`;
  }

  districtId(d: number): string {
    return namespaceId(this.projectIdOf(this.districtProject[d]!), this.districtNs[d]!);
  }

  projectIdOf(p: number): string {
    return this.base.projectIdOf(p);
  }

  // --- helpers ------------------------------------------------------------------------------------

  /** Type i and its nested types, outer first. */
  subtree(i: number): number[] {
    const out = [i];
    const seen = new Set(out);
    // The set guards against a model whose outer types form a loop (checkModel reports it).
    for (let q = 0; q < out.length; q++) for (const c of this.children[out[q]!]!) if (!seen.has(c)) seen.add(c), out.push(c);
    return out;
  }

  currentQualified(i: number): string {
    const o = this.outer[i]!;
    if (o >= 0) return `${this.currentQualified(o)}.${this.name[i]}`;
    return this.ns[i] === "" ? this.name[i]! : `${this.ns[i]}.${this.name[i]}`;
  }

  previewType(i: number): PreviewType {
    return { id: this.ids[i]!, name: this.qualified[i]!, lines: this.loc[i]! };
  }

  /** Lines of a set of types, a nested type counted with its outer type when that is in the set too. */
  lines(set: Iterable<number>, inSet: (i: number) => boolean): number {
    let sum = 0;
    for (const i of set) {
      let counted = true;
      for (let o = this.outer[i]!; o >= 0; o = this.outer[o]!) if (inSet(o)) counted = false;
      if (counted) sum += this.loc[i]!;
    }
    return sum;
  }

  /** Live types outside `group` with edges into it, by places. */
  referrers(group: number[]): { list: PreviewReferrer[]; total: number; places: number; byKind: Record<string, number>; all: number[] } {
    const inGroup = new Set(group);
    const per = new Map<number, PreviewReferrer>();
    const byKind: Record<string, number> = {};
    let places = 0;
    for (const g of group) {
      for (const e of this.inOf(g)) {
        const f = this.edgeFrom(e);
        if (inGroup.has(f) || this.removed[f]) continue;
        const kind = this.edgeKind(e);
        const c = this.edgeCountOf(e);
        let r = per.get(f);
        if (!r) per.set(f, (r = { id: this.ids[f]!, name: this.qualified[f]!, places: 0, byKind: {}, test: this.inTest[f] === 1 }));
        r.places += c;
        r.byKind[kind] = (r.byKind[kind] ?? 0) + c;
        byKind[kind] = (byKind[kind] ?? 0) + c;
        places += c;
      }
    }
    const all = [...per.keys()];
    const list = [...per.values()].sort((a, b) => b.places - a.places || compareStrings(a.name, b.name));
    return { list: list.slice(0, PREVIEW_LIST_MAX), total: list.length, places, byKind, all };
  }

  /** Public, and so is every type it is nested in. */
  isPublic(t: number): boolean {
    for (let i = t; i >= 0; i = this.outer[i]!) if (this.access[i] !== EFFECTIVE_PUBLIC) return false;
    return true;
  }

  /** Can code in project `user` see type t of project `owner`? */
  visible(t: number, owner: number, user: number): boolean {
    if (owner === user) return true;
    return this.isPublic(t) || this.projectFriends[owner]!.has(this.projectName[user]!);
  }
}

// ---------------------------------------------------------------------------------------------
// Steps

const sortedLinks = (links: GroupLink[]) => links.sort((a, b) => b.edges - a.edges || compareStrings(a.fromLabel, b.fromLabel) || compareStrings(a.toLabel, b.toLabel));

function levelChange(
  w: Workspace,
  level: "district" | "project",
  flushed: { added: [number, number, Agg][]; removed: [number, number, Agg][] },
  now: number,
  noLonger: number,
): LevelChange {
  const link = ([a, b, agg]: [number, number, Agg]): GroupLink =>
    level === "district"
      ? { from: w.districtId(a), to: w.districtId(b), fromLabel: w.districtLabel(a), toLabel: w.districtLabel(b), edges: agg.edges, locations: agg.locations }
      : { from: w.projectIdOf(a), to: w.projectIdOf(b), fromLabel: w.projectName[a]!, toLabel: w.projectName[b]!, edges: agg.edges, locations: agg.locations };
  const added = sortedLinks(flushed.added.map(link));
  const removed = sortedLinks(flushed.removed.map(link));
  return {
    added: added.slice(0, PREVIEW_LIST_MAX),
    removed: removed.slice(0, PREVIEW_LIST_MAX),
    addedTotal: added.length,
    removedTotal: removed.length,
    nowCrossing: now,
    noLongerCrossing: noLonger,
  };
}

/** Cycles the added relations close, compared with the graph before the step. */
function newCycles(
  w: Workspace,
  level: "district" | "project",
  graph: LevelGraph,
  nodeCount: number,
  flushed: { added: [number, number, Agg][]; removed: [number, number, Agg][] },
): CycleFinding[] {
  if (flushed.added.length === 0) return [];
  // Before the step: the components kept from the step that last changed the graph, if this step is the next change;
  // otherwise the graph as it is, without the relations the step added and with those it removed.
  const kept = graph.cached && graph.cached.version === graph.version - 1 ? graph.cached.comp : null;
  const after = graph.components(nodeCount, new Set(), new Map());
  graph.cached = { version: graph.version, comp: after };
  const beforeGraph = (): Int32Array => {
    if (kept) return Int32Array.from({ length: nodeCount }, (_, v) => (v < kept.length ? kept[v]! : -1 - v));
    const skip = new Set(flushed.added.map(([a, b]) => key2(a, b)));
    const extra = new Map<number, number[]>();
    for (const [a, b] of flushed.removed) {
      const list = extra.get(a);
      if (list) list.push(b);
      else extra.set(a, [b]);
    }
    return graph.components(nodeCount, skip, extra);
  };
  let before: Int32Array | null = null;
  const out: CycleFinding[] = [];
  const seen = new Set<number>();
  for (const [a, b] of flushed.added) {
    const c = after[a]!;
    if (c !== after[b] || seen.has(c)) continue;
    seen.add(c);
    before ??= beforeGraph();
    const members: number[] = [];
    for (let v = 0; v < nodeCount; v++) if (after[v] === c) members.push(v);
    const beforeComps = new Map<number, number>();
    for (const v of members) beforeComps.set(before[v]!, (beforeComps.get(before[v]!) ?? 0) + 1);
    if (beforeComps.size === 1) continue; // all of them were one cycle already
    const grown = [...beforeComps.values()].some((count) => count > 1);
    const label = (v: number) => (level === "district" ? { id: w.districtId(v), label: w.districtLabel(v) } : { id: w.projectIdOf(v), label: w.projectName[v]! });
    const named = members.map(label).sort((x, y) => compareStrings(x.label, y.label));
    out.push({ level, members: named.slice(0, PREVIEW_LIST_MAX), size: members.length, grown });
  }
  return out;
}

/** The notices of a step: the English sentence and its key with values, in step. */
class Notes {
  readonly text: string[] = [];
  readonly keys: ProposalNotice[] = [];
  add(text: string, key: ProposalNotice["key"], values?: ProposalNotice["values"]): void {
    this.text.push(text);
    this.keys.push(values ? { key, values } : { key });
  }
  /** The fields of a step preview; no keys where there is no notice. */
  fields(): { notices: string[]; noticeNotes?: ProposalNotice[] } {
    return this.keys.length > 0 ? { notices: this.text, noticeNotes: this.keys } : { notices: this.text };
  }
}

function previewNote(w: Workspace, step: ResolvedStep & { op: "note" }, i: number, t: number): NotePreview {
  const exists = w.noteKinds(t).has(step.kind);
  const notes = new Notes();
  if (exists) notes.add(`${w.name[t]} already has a ${step.kind} note in the model.`, "noteExists", { name: w.name[t]!, kind: step.kind });
  const p: NotePreview = {
    op: "note",
    step: i,
    target: w.ids[t]!,
    name: w.qualified[t]!,
    estimate: false,
    ...notes.fields(),
    kind: step.kind,
    text: step.text.replace(/\s+/g, " ").trim(),
    exists,
  };
  const file = w.files[t]![0];
  if (file !== undefined) {
    p.file = file;
    p.line = w.firstLine[t]!;
  }
  return p;
}

function previewRemove(w: Workspace, i: number, t: number): RemovePreview {
  const group = w.subtree(t).filter((g) => !w.removed[g]);
  const refs = w.referrers(group);
  const inGroup = new Set(group);
  // The level graphs hold the edges between live types: take away those of the removed ones (inner edges once).
  for (const g of group) {
    for (const e of w.outOf(g)) if (!w.removed[w.edgeTo(e)]) w.addEdge(e, -1);
    for (const e of w.inOf(g)) if (!w.removed[w.edgeFrom(e)] && !inGroup.has(w.edgeFrom(e))) w.addEdge(e, -1);
  }
  for (const g of group) {
    w.removed[g] = 1;
    w.touched.add(g);
    w.releaseName(g);
  }
  w.districts.flush();
  w.projects.flush();
  const filesDeleted: string[] = [];
  const filesChanged: string[] = [];
  for (const f of new Set(group.flatMap((g) => w.files[g]!))) {
    const all = w.fileTypes.get(f) ?? [];
    (all.every((x) => w.removed[x]) ? filesDeleted : filesChanged).push(f);
  }
  const chainRaw = w.chain.remove(group);
  const chainSet = new Set(chainRaw.map((c) => c.index));
  const chain: ChainEntry[] = chainRaw
    .map((c) => ({
      id: w.ids[c.index]!,
      name: w.qualified[c.index]!,
      lines: w.loc[c.index]!,
      depth: c.depth,
      becomes: c.testsOnly ? ("testsOnly" as const) : ("unused" as const),
      public: w.isPublic(c.index),
    }))
    .sort((a, b) => a.depth - b.depth || compareStrings(a.name, b.name));
  const notes = new Notes();
  if (refs.total > 0) notes.add(`Still referenced by ${refs.total} ${refs.total === 1 ? "type" : "types"} (${refs.places} ${refs.places === 1 ? "place" : "places"}): those uses have to go first.`, "stillReferenced", { types: refs.total, places: refs.places });
  if (w.kept[t]) notes.add(`${w.name[t]} has a keep note: someone decided it stays.`, "keepNote", { name: w.name[t]! });
  return {
    op: "remove",
    step: i,
    target: w.ids[t]!,
    name: w.qualified[t]!,
    estimate: chain.length > 0 || refs.total > 0,
    ...notes.fields(),
    removed: group.map((g) => w.previewType(g)),
    freedLines: w.lines(group, (x) => inGroup.has(x)),
    filesDeleted: filesDeleted.sort(compareStrings),
    filesChanged: filesChanged.sort(compareStrings),
    referrers: refs.list,
    referrerTotal: refs.total,
    referrerPlaces: refs.places,
    chain: chain.slice(0, PREVIEW_LIST_MAX),
    chainTotal: chain.length,
    chainLines: w.lines(chainSet, (x) => chainSet.has(x) || w.removed[x] === 1),
  };
}

function fileRenamesFor(files: string[], oldName: string, newName: string): { from: string; to: string }[] {
  const oldPlain = plainTypeName(oldName);
  const newPlain = plainTypeName(newName);
  const out: { from: string; to: string }[] = [];
  for (const f of new Set(files)) {
    const slash = f.lastIndexOf("/");
    const dir = f.slice(0, slash + 1);
    const base = f.slice(slash + 1);
    // "InvoiceMapper.cs", and parts of a partial type: "InvoiceMapper.Pdf.cs".
    if (base === `${oldPlain}.cs` || (base.startsWith(`${oldPlain}.`) && base.endsWith(".cs"))) out.push({ from: f, to: dir + newPlain + base.slice(oldPlain.length) });
  }
  return out;
}

function previewRename(w: Workspace, step: ResolvedStep & { op: "rename" }, i: number, t: number): RenamePreview {
  const newName = renamedTypeName(w.name[t]!, step.name)!;
  const group = w.subtree(t);
  const refs = w.referrers(group);
  // The places on the type itself and on its nested types, apart: a nested type names its outer one only where it is
  // written in full.
  const inGroup = new Set(group);
  let ownPlaces = 0;
  let nestedTypes = 0;
  for (const g of group) {
    let any = false;
    for (const e of w.inOf(g)) {
      const f = w.edgeFrom(e);
      if (inGroup.has(f) || w.removed[f]) continue;
      if (g === t) ownPlaces += w.edgeCountOf(e);
      any = true;
    }
    if (any && g !== t) nestedTypes++;
  }
  const clash = w.clashes(t, newName, w.ns[t]!, w.project[t]!);
  w.releaseName(t);
  const oldName = w.name[t]!;
  w.name[t] = newName;
  w.claimName(t);
  const notes = new Notes();
  if (clash.same.length > 0) notes.add(`The name ${newName} is taken: ${clash.same.map((j) => w.currentQualified(j)).join(", ")}.`, "nameTaken", { name: newName, names: clash.same.map((j) => w.currentQualified(j)) });
  if (refs.byKind["inherit"]) notes.add("Types that inherit from it or implement it name it too; they are counted.", "inheritorsName");
  return {
    op: "rename",
    step: i,
    target: w.ids[t]!,
    name: w.qualified[t]!,
    estimate: false,
    ...notes.fields(),
    newName,
    newQualifiedName: w.currentQualified(t),
    places: refs.places,
    ownPlaces,
    nestedPlaces: refs.places - ownPlaces,
    nestedTypes,
    nestedTotal: group.length - 1,
    byKind: refs.byKind,
    referrerTotal: refs.total,
    referrers: refs.list,
    files: [...new Set(w.files[t])],
    fileRenames: fileRenamesFor(w.files[t]!, oldName, newName),
    conflicts: clash.same.map((j) => w.previewType(j)),
    sameNameElsewhere: clash.elsewhere.map((j) => w.previewType(j)),
  };
}

function previewMove(w: Workspace, step: ResolvedStep & { op: "move" }, i: number, t: number): MovePreview {
  const group = w.subtree(t).filter((g) => !w.removed[g]);
  const inGroup = new Set(group);
  const toProject = step.projectId ?? w.project[t]!;
  const fromProject = w.project[t]!;
  const fromNs = w.ns[t]!;
  const clash = w.clashes(t, w.name[t]!, step.to, toProject);
  const crossProject = toProject !== fromProject;

  // Edges between the moved types and the rest: their contribution before, the move, their contribution after.
  const border: number[] = [];
  for (const g of group) {
    for (const e of w.outOf(g)) if (!inGroup.has(w.edgeTo(e)) && !w.removed[w.edgeTo(e)]) border.push(e);
    for (const e of w.inOf(g)) if (!inGroup.has(w.edgeFrom(e)) && !w.removed[w.edgeFrom(e)]) border.push(e);
  }
  const crossesBefore = border.map((e) => [w.district(w.edgeFrom(e)) !== w.district(w.edgeTo(e)), w.projectOf(w.edgeFrom(e)) !== w.projectOf(w.edgeTo(e))] as const);
  const visibleBefore = border.map((e) => w.visible(w.edgeTo(e), w.projectOf(w.edgeTo(e)), w.projectOf(w.edgeFrom(e))));
  for (const e of border) w.addEdge(e, -1);
  for (const g of group) w.releaseName(g);
  for (const g of group) w.place(g, toProject, step.to);
  w.replace(group);
  for (const g of group) w.claimName(g);
  for (const e of border) w.addEdge(e, 1);
  let districtNow = 0;
  let districtNoLonger = 0;
  let projectNow = 0;
  let projectNoLonger = 0;
  const accessNeeds = new Map<number, Set<string>>();
  border.forEach((e, k) => {
    const a = w.edgeFrom(e);
    const b = w.edgeTo(e);
    const [dBefore, pBefore] = crossesBefore[k]!;
    const dAfter = w.district(a) !== w.district(b);
    const pAfter = w.projectOf(a) !== w.projectOf(b);
    if (dAfter && !dBefore) districtNow++;
    if (!dAfter && dBefore) districtNoLonger++;
    if (pAfter && !pBefore) projectNow++;
    if (!pAfter && pBefore) projectNoLonger++;
    if (crossProject && visibleBefore[k] && !w.visible(b, w.projectOf(b), w.projectOf(a))) {
      const set = accessNeeds.get(b) ?? new Set<string>();
      set.add(w.projectName[w.projectOf(a)]!);
      accessNeeds.set(b, set);
    }
  });
  const dFlushed = w.districts.flush();
  const pFlushed = w.projects.flush();
  const districts = levelChange(w, "district", dFlushed, districtNow, districtNoLonger);
  const projects = levelChange(w, "project", pFlushed, projectNow, projectNoLonger);
  const cycles = [
    ...newCycles(w, "project", w.projects, w.projectName.length, pFlushed),
    ...newCycles(w, "district", w.districts, w.districtProject.length, dFlushed),
  ];
  const ref = (l: GroupLink) => ({ from: l.from, to: l.to, fromLabel: l.fromLabel, toLabel: l.toLabel });
  const againstFlow = pFlushed.added
    .filter(([a, b]) => w.rank[a]! < w.rank[b]!)
    .map(([a, b, agg]) => ({ from: w.projectIdOf(a), to: w.projectIdOf(b), fromLabel: w.projectName[a]!, toLabel: w.projectName[b]!, edges: agg.edges, locations: agg.locations }));
  const files = [...new Set(group.flatMap((g) => w.files[g]!))].sort(compareStrings);
  const sharedFiles = files.filter((f) => (w.fileTypes.get(f) ?? []).some((x) => !inGroup.has(x) && !w.removed[x]));
  const notes = new Notes();
  notes.add("Estimate: assumes every reference to the type is updated.", "estimateReferences");
  if (clash.same.length > 0) notes.add(`The target already has a type named ${w.name[t]}: ${clash.same.map((j) => w.currentQualified(j)).join(", ")}.`, "targetHasType", { name: w.name[t]!, names: clash.same.map((j) => w.currentQualified(j)) });
  if (sharedFiles.length > 0) notes.add(`${sharedFiles.length === 1 ? "A file holds" : `${sharedFiles.length} files hold`} other types as well: the moved types have to go into a file of their own.`, "sharedFiles", { count: sharedFiles.length });
  for (const [a, b] of pFlushed.added) if (w.projectTest[b] && !w.projectTest[a]) notes.add(`${w.projectName[a]} would depend on the test project ${w.projectName[b]}.`, "dependsOnTest", { project: w.projectName[a]!, test: w.projectName[b]! });
  const access: AccessNeed[] = [...accessNeeds]
    .map(([b, from]) => ({ id: w.ids[b]!, name: w.qualified[b]!, access: w.access[b]!, usedFrom: [...from].sort(compareStrings) }))
    .sort((x, y) => compareStrings(x.name, y.name));
  return {
    op: "move",
    step: i,
    target: w.ids[t]!,
    name: w.qualified[t]!,
    estimate: true,
    ...notes.fields(),
    moved: group.map((g) => w.previewType(g)),
    fromProject,
    fromProjectName: w.projectName[w.projectIndex.get(fromProject)!]!,
    fromNamespace: fromNs,
    toProject,
    toProjectName: w.projectName[w.projectIndex.get(toProject)!]!,
    toNamespace: step.to,
    newQualifiedName: w.currentQualified(t),
    conflicts: clash.same.map((j) => w.previewType(j)),
    districts,
    projects,
    newCycles: cycles,
    againstFlow: sortedLinks(againstFlow).slice(0, PREVIEW_LIST_MAX),
    newProjectReferences: projects.added.map(ref),
    unusedProjectReferences: projects.removed.map(ref),
    access: access.slice(0, PREVIEW_LIST_MAX),
    sharedFiles,
    files,
  };
}

function previewSplit(w: Workspace, step: ResolvedStep & { op: "split" }, i: number, t: number): SplitPreview {
  return {
    op: "split",
    step: i,
    target: w.ids[t]!,
    name: w.qualified[t]!,
    estimate: false,
    notices: ["Splitting is not estimated yet."],
    noticeNotes: [{ key: "splitNotEstimated" }],
    parts: step.into.map((p) => ({ name: p.name, members: [...p.members] })),
    estimated: false,
    files: [...new Set(w.files[t])],
  };
}

// ---------------------------------------------------------------------------------------------
// Steps on members

/** Kin searched along `inherit` at most this deep each way, and listed at most this often. */
const KIN_DEPTH = 16;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The display signature of a member of type row t: "Issue(Shop.Order)", "InvoiceMapper(int)" for a constructor. */
function memberShown(w: Workspace, m: Member, t: number): string {
  return memberDisplaySignature(w.members.signature(m), m.name, m.kind, w.name[t]!);
}

/** What the model says about member `id` of type row t, on the working copy as the steps before left it. */
function memberFacts(w: Workspace, id: string, t: number): MemberFacts {
  const mi = w.members;
  const m = mi.byId.get(id)!;
  const signature = mi.signature(m);
  const display = memberShown(w, m, t);
  const member: PreviewMember = {
    id,
    name: m.name,
    kind: m.kind,
    access: m.access,
    signature,
    display,
    qualifiedName: `${w.qualified[t]}.${display}`,
    type: w.ids[t]!,
    typeName: w.qualified[t]!,
    lines: m.loc ?? 0,
    overloads: w.membersOf(t).filter((x) => x !== m && w.memberNow(x).name === m.name).length,
  };
  const file = m.file !== null ? w.files[t]![m.file] : undefined;
  if (file !== undefined) {
    member.file = file;
    member.line = m.start;
  }
  // Callers, per calling member.
  const per = new Map<string, MemberCaller>();
  const types = new Set<number>();
  let places = 0;
  for (const e of mi.callers(id)) {
    if (w.goneMembers.has(e.from)) continue;
    const from = mi.byId.get(e.from)!;
    const ft = w.memberRow(from);
    if (ft === undefined || w.removed[ft]) continue;
    const c = Math.max(1, e.count || 1);
    const kind = normalizeEdgeKind(e.kind);
    let r = per.get(e.from);
    if (!r) per.set(e.from, (r = { id: e.from, name: `${w.qualified[ft]}.${memberShown(w, from, ft)}`, type: w.ids[ft]!, places: 0, byKind: {}, test: w.inTest[ft] === 1 }));
    r.places += c;
    r.byKind[kind] = (r.byKind[kind] ?? 0) + c;
    places += c;
    types.add(ft);
  }
  const callers = [...per.values()].sort((a, b) => b.places - a.places || compareStrings(a.name, b.name));
  // Kin: the same signature along `inherit`, up (bases and interfaces) and down (derived types and implementations).
  const kin: MemberKin[] = [];
  const sigOf = (typeRow: number) => w.membersOf(typeRow).find((x) => w.memberNow(x).signature === signature);
  const walk = (dir: "up" | "down") => {
    const seen = new Set<number>([t]);
    let level = [t];
    for (let depth = 0; depth < KIN_DEPTH && level.length > 0; depth++) {
      const next: number[] = [];
      for (const v of level) {
        const list = dir === "up" ? neighboursOf(w.outEdges, v) : neighboursOf(w.inEdges, v);
        for (const e of list) {
          if (w.eKind[e] !== "inherit") continue;
          const u = dir === "up" ? w.eTo[e]! : w.eFrom[e]!;
          if (seen.has(u) || w.removed[u]) continue;
          seen.add(u);
          next.push(u);
          const x = sigOf(u);
          if (!x) continue;
          const iface = (dir === "up" ? w.kind[u] : w.kind[t]) === "interface";
          const how = dir === "up" ? (iface ? "implements" : "overrides") : iface ? "implementedBy" : "overriddenBy";
          kin.push({ id: x.id, name: `${w.qualified[u]}.${memberShown(w, x, u)}`, type: w.ids[u]!, how });
        }
      }
      level = next;
    }
  };
  walk("up");
  walk("down");
  kin.sort((a, b) => compareStrings(a.how, b.how) || compareStrings(a.name, b.name));
  return {
    member,
    relationsKnown: mi.relationsKnown,
    callers: callers.slice(0, PREVIEW_LIST_MAX),
    callerTotal: callers.length,
    callerPlaces: places,
    callerTypes: types.size,
    kin: kin.slice(0, PREVIEW_LIST_MAX),
    kinTotal: kin.length,
    kept: (m.notes ?? []).some((note) => note.kind === "keep"),
  };
}

/** Types (other than `except`) of the callers of a member, as referrers: their code changes with it. */
function memberReferrers(w: Workspace, facts: MemberFacts, except: number | null): { list: PreviewReferrer[]; total: number; places: number; byKind: Record<string, number> } {
  const per = new Map<string, PreviewReferrer>();
  const byKind: Record<string, number> = {};
  let places = 0;
  const mi = w.members;
  for (const e of mi.callers(facts.member.id)) {
    if (w.goneMembers.has(e.from)) continue;
    const from = mi.byId.get(e.from)!;
    const ft = w.memberRow(from);
    if (ft === undefined || w.removed[ft] || ft === except) continue;
    const c = Math.max(1, e.count || 1);
    const kind = normalizeEdgeKind(e.kind);
    let r = per.get(w.ids[ft]!);
    if (!r) per.set(w.ids[ft]!, (r = { id: w.ids[ft]!, name: w.qualified[ft]!, places: 0, byKind: {}, test: w.inTest[ft] === 1 }));
    r.places += c;
    r.byKind[kind] = (r.byKind[kind] ?? 0) + c;
    byKind[kind] = (byKind[kind] ?? 0) + c;
    places += c;
  }
  const list = [...per.values()].sort((a, b) => b.places - a.places || compareStrings(a.name, b.name));
  return { list: list.slice(0, PREVIEW_LIST_MAX), total: list.length, places, byKind };
}

/** Notices every member step shares: the limits of what the model knows, and kin. */
function memberNotices(out: Notes, facts: MemberFacts, op: "remove" | "rename" | "move" | "note"): void {
  const name = facts.member.display;
  if (!facts.relationsKnown && op !== "note") out.add("The model has no relations between members: who calls it is not known, only which types refer to its type.", "noMemberRelations");
  const up = facts.kin.filter((k) => k.how === "overrides" || k.how === "implements");
  const down = facts.kinTotal - up.length;
  if (op !== "note" && up.length > 0) out.add(`${name} overrides or implements ${up.map((k) => k.name).slice(0, 3).join(", ")} (same signature): ${op === "rename" ? "rename them together, or it no longer does" : op === "remove" ? "removing it changes which code runs, or does not build" : "it no longer does in another type"}.`, "overrides", { name, names: up.map((k) => k.name).slice(0, 3), op });
  if (op !== "note" && down > 0) out.add(`${plural(down, "type declares", "types declare")} it again with the same signature (overrides or implementations): ${op === "rename" ? "rename them together" : "they no longer override or implement it"}.`, "redeclared", { count: down, op });
}

function previewMemberNote(w: Workspace, step: ResolvedStep & { op: "note" }, i: number, t: number): NotePreview {
  const facts = memberFacts(w, step.memberId!, t);
  const m = w.members.byId.get(step.memberId!)!;
  const exists = (m.notes ?? []).some((note) => note.kind === step.kind);
  const notes = new Notes();
  if (exists) notes.add(`${facts.member.display} already has a ${step.kind} note in the model.`, "noteExists", { name: facts.member.display, kind: step.kind });
  const p: NotePreview = {
    op: "note",
    step: i,
    target: w.ids[t]!,
    name: facts.member.qualifiedName,
    estimate: false,
    ...notes.fields(),
    kind: step.kind,
    text: step.text.replace(/\s+/g, " ").trim(),
    exists,
    member: facts,
  };
  if (facts.member.file !== undefined) {
    p.file = facts.member.file;
    p.line = facts.member.line!;
  }
  return p;
}

function previewMemberRemove(w: Workspace, step: ResolvedStep & { op: "remove" }, i: number, t: number): RemovePreview {
  const facts = memberFacts(w, step.memberId!, t);
  const mi = w.members;
  const refs = memberReferrers(w, facts, t);
  // Estimate: private members of its type that only the removed member, or this chain, calls.
  const dead = new Set<string>([facts.member.id]);
  const chain: MemberChainEntry[] = [];
  let level = [facts.member.id];
  for (let depth = 1; level.length > 0 && depth <= 64; depth++) {
    const next: string[] = [];
    for (const id of level) {
      for (const e of mi.callees(id)) {
        const c = mi.byId.get(e.to)!;
        if (dead.has(c.id) || w.memberRow(c) !== t || c.access !== "private") continue;
        const callers = mi.callers(c.id).filter((x) => !w.goneMembers.has(x.from));
        if (callers.length === 0 || !callers.every((x) => dead.has(x.from))) continue;
        dead.add(c.id);
        next.push(c.id);
        chain.push({ id: c.id, name: `${w.qualified[t]}.${memberShown(w, c, t)}`, lines: c.loc ?? 0, depth });
      }
    }
    level = next;
  }
  w.goneMembers.add(facts.member.id);
  chain.sort((a, b) => a.depth - b.depth || compareStrings(a.name, b.name));
  const notes = new Notes();
  if (facts.callerTotal > 0) notes.add(`Still called or used by ${plural(facts.callerTotal, "member", "members")} in ${plural(facts.callerTypes, "type", "types")} (${plural(facts.callerPlaces, "place", "places")}): those uses have to go first.`, "stillCalled", { members: facts.callerTotal, types: facts.callerTypes, places: facts.callerPlaces });
  if (facts.kept) notes.add(`${facts.member.display} has a keep note: someone decided it stays.`, "keepNote", { name: facts.member.display });
  memberNotices(notes, facts, "remove");
  const files = facts.member.file !== undefined ? [facts.member.file] : [...new Set(w.files[t])].sort(compareStrings);
  return {
    op: "remove",
    step: i,
    target: w.ids[t]!,
    name: facts.member.qualifiedName,
    estimate: chain.length > 0 || facts.callerTotal > 0 || !facts.relationsKnown,
    ...notes.fields(),
    member: facts,
    removed: [],
    freedLines: facts.member.lines,
    filesDeleted: [],
    filesChanged: files,
    referrers: refs.list,
    referrerTotal: refs.total,
    referrerPlaces: refs.places,
    chain: [],
    chainTotal: 0,
    chainLines: 0,
    memberChain: chain.slice(0, PREVIEW_LIST_MAX),
    memberChainTotal: chain.length,
  };
}

/**
 * Members of type row t (other than `self`) whose name clashes with a member called `name` with `rest` as parameters:
 * the members as the steps before left them (removed, moved and renamed ones followed).
 */
function memberClashes(w: Workspace, t: number, self: string | null, name: string, rest: string, kind: MemberKind): { conflicts: string[]; overloads: string[] } {
  const conflicts: string[] = [];
  const overloads: string[] = [];
  for (const x of w.membersOf(t)) {
    const now = w.memberNow(x);
    if (x.id === self || now.name !== name) continue;
    const shown = memberDisplaySignature(now.signature, now.name, x.kind, w.name[t]!);
    // Methods of one name are overloads when the parameters differ; any other pair of one name does not build.
    if (x.kind === "method" && kind === "method" && signatureRest(now.signature, now.name) !== rest) overloads.push(shown);
    else conflicts.push(shown);
  }
  return { conflicts: conflicts.sort(compareStrings), overloads: overloads.sort(compareStrings) };
}

function previewMemberRename(w: Workspace, step: ResolvedStep & { op: "rename" }, i: number, t: number): RenamePreview {
  const facts = memberFacts(w, step.memberId!, t);
  const m = facts.member;
  const newName = step.name.trim();
  const newSignature = renamedSignature(m.signature, m.name, newName);
  const clash = memberClashes(w, t, m.id, newName, signatureRest(m.signature, m.name), m.kind);
  if (plainTypeName(w.name[t]!) === newName) clash.conflicts.push(`${newName} (the name of its type)`);
  const refs = memberReferrers(w, facts, null);
  const notes = new Notes();
  if (clash.conflicts.length > 0) notes.add(`The name ${newName} is taken in ${plainTypeName(w.name[t]!)}: ${clash.conflicts.join(", ")}.`, "memberNameTaken", { name: newName, type: plainTypeName(w.name[t]!), names: clash.conflicts });
  if (clash.overloads.length > 0) notes.add(`${newName} becomes an overload of ${clash.overloads.join(", ")}.`, "overloadOf", { name: newName, names: clash.overloads });
  memberNotices(notes, facts, "rename");
  const shownNew = memberDisplaySignature(newSignature, newName, m.kind, w.name[t]!);
  // The steps after see it under its new name (name clashes, kin by signature).
  w.renamedMembers.set(m.id, { name: newName, signature: newSignature });
  return {
    op: "rename",
    step: i,
    target: w.ids[t]!,
    name: m.qualifiedName,
    estimate: !facts.relationsKnown,
    ...notes.fields(),
    member: facts,
    newName,
    newQualifiedName: `${w.currentQualified(t)}.${shownNew}`,
    places: refs.places,
    byKind: refs.byKind,
    referrerTotal: refs.total,
    referrers: refs.list,
    files: m.file !== undefined ? [m.file] : [...new Set(w.files[t])],
    fileRenames: [],
    conflicts: [],
    sameNameElsewhere: [],
    newSignature,
    memberConflicts: clash.conflicts,
    memberOverloads: clash.overloads,
  };
}

/**
 * A member into another type (estimate): its relations go with it. Each relation of the member between its type A and
 * another type C becomes one between the target B and C. The relations of the types follow the places of the member
 * relations (`Workspace.moveMember`, `proposal-member-shift.ts`): A–C ends when every place of it went and none came,
 * what no member makes stays, B–C begins where B had none. Counted on the state the steps before left, as the
 * comparison of before and after counts it, so several member steps that touch one another add up to what applying
 * all of them to the model gives. The type edges of the working copy take the change, so districts, projects, cycles
 * and the layering are judged as for a type, and the steps after see the member in its new type: a later move of
 * either type takes the new relations along, a later removal counts them among its referrers. The chain of a later
 * removal of a type still follows the relations of the model.
 */
function previewMemberMove(w: Workspace, step: ResolvedStep & { op: "move" }, i: number, t: number): MovePreview {
  const facts = memberFacts(w, step.memberId!, t);
  const mi = w.members;
  const m = facts.member;
  const b = w.index.get(step.toTypeId!)!;
  const clash = memberClashes(w, b, null, m.name, signatureRest(m.signature, m.name), m.kind);
  /** The type row a member is in now: an earlier step may have moved it. */
  const typeOf = (memberId: string) => w.memberRow(mi.byId.get(memberId)!);

  // Per member relation: the pair of types before and after, for what stays behind and what crosses a border now.
  const leftBehind: string[] = [];
  const moves: { from: [number, number]; to: [number, number] }[] = [];
  for (const e of mi.callees(m.id)) {
    if (w.goneMembers.has(e.to)) continue;
    const c = typeOf(e.to);
    if (c === undefined || w.removed[c]) continue;
    if (c === t) leftBehind.push(memberShown(w, mi.byId.get(e.to)!, t));
    moves.push({ from: [t, c], to: [b, c] });
  }
  for (const e of mi.callers(m.id)) {
    if (w.goneMembers.has(e.from)) continue;
    const x = typeOf(e.from);
    if (x === undefined || w.removed[x]) continue;
    // A caller in the target type calls it in its own type afterwards: no relation between types.
    moves.push({ from: [x, t], to: [x, b] });
  }
  let districtNow = 0;
  let districtNoLonger = 0;
  let projectNow = 0;
  let projectNoLonger = 0;
  for (const { from: [a, c], to: [a2, c2] } of moves) {
    const before = [w.district(a) !== w.district(c), w.projectOf(a) !== w.projectOf(c)];
    const after = [w.district(a2) !== w.district(c2), w.projectOf(a2) !== w.projectOf(c2)];
    if (after[0] && !before[0]) districtNow++;
    if (!after[0] && before[0]) districtNoLonger++;
    if (after[1] && !before[1]) projectNow++;
    if (!after[1] && before[1]) projectNoLonger++;
  }
  // The change lies on the type edges of the working copy; the level graphs follow edge by edge.
  w.moveMember(m.id, b);
  const dFlushed = w.districts.flush();
  const pFlushed = w.projects.flush();
  const districts = levelChange(w, "district", dFlushed, districtNow, districtNoLonger);
  const projects = levelChange(w, "project", pFlushed, projectNow, projectNoLonger);
  const cycles = [...newCycles(w, "project", w.projects, w.projectName.length, pFlushed), ...newCycles(w, "district", w.districts, w.districtProject.length, dFlushed)];
  const ref = (l: GroupLink) => ({ from: l.from, to: l.to, fromLabel: l.fromLabel, toLabel: l.toLabel });
  const againstFlow = pFlushed.added
    .filter(([x, y]) => w.rank[x]! < w.rank[y]!)
    .map(([x, y, agg]) => ({ from: w.projectIdOf(x), to: w.projectIdOf(y), fromLabel: w.projectName[x]!, toLabel: w.projectName[y]!, edges: agg.edges, locations: agg.locations }));
  // Access: into another project, a member that is not public is no longer seen by callers of its old project.
  const access: AccessNeed[] = [];
  const pb = w.projectOf(b);
  if (pb !== w.projectOf(t)) {
    const users = new Set<string>();
    for (const e of mi.callers(m.id)) {
      const x = typeOf(e.from);
      if (x !== undefined && w.projectOf(x) !== pb) users.add(w.projectName[w.projectOf(x)]!);
    }
    if (users.size > 0 && (m.access !== "public" || !w.isPublic(b))) access.push({ id: m.id, name: m.qualifiedName, access: m.access, usedFrom: [...users].sort(compareStrings) });
  }
  const notes = new Notes();
  notes.add("Estimate: assumes every call follows the member into its new type.", "estimateCalls");
  const behindCount = new Set(leftBehind).size;
  if (behindCount > 0) notes.add(`It uses ${plural(behindCount, "member", "members")} of ${plainTypeName(w.name[t]!)} that ${behindCount === 1 ? "stays behind: it needs a way to reach it, or it moves" : "stay behind: it needs a way to reach them, or they move"} too.`, "leftBehind", { count: behindCount, type: plainTypeName(w.name[t]!) });
  if (clash.conflicts.length > 0) notes.add(`${plainTypeName(w.name[b]!)} already has ${clash.conflicts.join(", ")}.`, "targetAlreadyHas", { type: plainTypeName(w.name[b]!), names: clash.conflicts });
  memberNotices(notes, facts, "move");
  const files = [...new Set([...(m.file !== undefined ? [m.file] : w.files[t]!), ...w.files[b]!])].sort(compareStrings);
  const behind = [...new Set(leftBehind)].sort(compareStrings);
  return {
    op: "move",
    step: i,
    target: w.ids[t]!,
    name: m.qualifiedName,
    estimate: true,
    ...notes.fields(),
    member: facts,
    moved: [],
    fromProject: w.project[t]!,
    fromProjectName: w.projectName[w.projectOf(t)]!,
    fromNamespace: w.ns[w.root[t]!]!,
    toProject: w.project[b]!,
    toProjectName: w.projectName[pb]!,
    toNamespace: w.ns[w.root[b]!]!,
    newQualifiedName: `${w.currentQualified(b)}.${m.display}`,
    conflicts: [],
    districts,
    projects,
    newCycles: cycles,
    againstFlow: sortedLinks(againstFlow).slice(0, PREVIEW_LIST_MAX),
    newProjectReferences: projects.added.map(ref),
    unusedProjectReferences: projects.removed.map(ref),
    access,
    sharedFiles: [],
    files,
    toType: w.ids[b]!,
    toTypeName: w.currentQualified(b),
    leftBehind: behind.slice(0, PREVIEW_LIST_MAX),
    leftBehindTotal: behind.length,
    memberConflicts: clash.conflicts,
  };
}

// ---------------------------------------------------------------------------------------------
// Entry point

const emptyTotals = (): ProposalTotals => ({
  removedTypes: 0,
  freedLines: 0,
  chainTypes: 0,
  chainLines: 0,
  renamePlaces: 0,
  movedTypes: 0,
  newCycles: 0,
  againstFlow: 0,
  newProjectReferences: 0,
  conflicts: 0,
  stillReferenced: 0,
});

/**
 * What all steps together change, compared with the model as it is. Undefined when no step moves or removes anything:
 * a rename, a note and a split change no relation in the preview.
 */
function overallEffect(base: WorkspaceBase, w: Workspace, steps: readonly StepPreview[], layerStyle: LayerStyle): ProposalEffect | undefined {
  if (!steps.some((s) => s.op === "move" || s.op === "remove")) return undefined;
  const result = proposalEffectOf(base, w.after(), layerStyle);
  const gaps: EffectGap[] = [];
  if (steps.some((s) => s.op === "remove" && s.member)) gaps.push("removedMember");
  if (steps.some((s) => s.op === "move" && s.member && !s.member.relationsKnown)) gaps.push("memberRelations");
  if (steps.some((s) => s.op === "split")) gaps.push("split");
  // Removed types something left still refers to after the last step, and removed members that still have callers.
  let stillUsed = 0;
  for (const s of steps) {
    if (s.op !== "remove") continue;
    if (s.member) {
      if (s.member.callers.some((c) => !w.removed[w.index.get(c.type)!])) stillUsed++;
      continue;
    }
    const t = w.index.get(s.target)!;
    if (w.subtree(t).some((g) => [...w.inOf(g)].some((e) => !w.removed[w.edgeFrom(e)]))) stillUsed++;
  }
  if (stillUsed > 0) gaps.push("stillUsed");
  const effect: ProposalEffect = { ...result.effect, gaps };
  if (stillUsed > 0) effect.stillUsed = stillUsed;
  const passing = steps.some(
    (s) => s.op === "move" && (s.newCycles.some((c) => !result.stillCycle(c.level, c.members.map((x) => x.id))) || s.againstFlow.some((l) => !result.stillDepends(l.from, l.to))),
  );
  if (passing) effect.passing = true;
  return effect;
}

/**
 * Previews a proposal on a working copy of the model: each step in order, on the state the steps before left. The
 * model is not changed. With errors in the proposal there are no step previews, only the problems.
 */
export function previewProposal(model: Model, proposal: unknown, options: PreviewOptions = {}): ProposalPreview {
  const check = checkProposal(proposal, model);
  const basis = model.analyses?.usage && typeof model.analyses.usage === "object" ? "analysis" : "approximation";
  const empty: ProposalScope = { types: [], referrers: [], files: [], newFiles: [], deletedFiles: [] };
  if (!check.ok) return { valid: false, problems: check.problems, proposal: check.proposal, basis, steps: [], totals: emptyTotals(), scope: empty, assumptions: [] };

  const base = workspaceBase(model);
  const w = new Workspace(base);
  // A type whose project is missing from the model has no place in the city: nothing to preview (checkModel reports it).
  const lost = check.steps.map((s, i) => [s, i] as const).filter(([s]) => !w.index.has(s.targetId) || (s.toTypeId !== undefined && !w.index.has(s.toTypeId)));
  if (lost.length > 0) {
    const problems = [...check.problems, ...lost.map(([s, i]): ProposalProblem => ({ severity: "error", code: "unknownTarget", step: i, field: "target", message: `${s.target} belongs to a project the model does not list.` }))];
    return { valid: false, problems, proposal: check.proposal, basis, steps: [], totals: emptyTotals(), scope: empty, assumptions: [] };
  }
  const totals = emptyTotals();
  const steps: StepPreview[] = [];
  const scopeTypes = new Set<number>();
  const scopeReferrers = new Set<number>();
  const scopeFiles = new Map<string, ScopeReason>();
  const newFiles = new Set<string>();
  const deletedFiles = new Set<string>();
  const strength: Record<ScopeReason, number> = { target: 3, referrer: 2, project: 1 };
  const addFile = (path: string, why: ScopeReason) => {
    const had = scopeFiles.get(path);
    if (!had || strength[had] < strength[why]) scopeFiles.set(path, why);
  };
  const addReferrers = (group: number[]) => {
    const inGroup = new Set(group);
    for (const g of group) {
      for (const e of w.inOf(g)) {
        const f = w.edgeFrom(e);
        if (inGroup.has(f) || w.removed[f]) continue;
        scopeReferrers.add(f);
        for (const path of w.files[f]!) addFile(path, "referrer");
      }
    }
  };

  /** The types of the callers of a member and its kin: their code may change with it (generous, as for types). */
  const addMemberReferrers = (p: StepPreview, t: number) => {
    const facts = p.member!;
    if (!facts.relationsKnown) return addReferrers([t]);
    for (const e of w.members.callers(facts.member.id)) {
      if (w.goneMembers.has(e.from)) continue;
      const f = w.memberRow(w.members.byId.get(e.from)!);
      if (f === undefined || f === t || w.removed[f]) continue;
      scopeReferrers.add(f);
      for (const path of w.files[f]!) addFile(path, "referrer");
    }
    for (const k of facts.kin) {
      const f = w.index.get(k.type);
      if (f === undefined || w.removed[f]) continue;
      scopeReferrers.add(f);
      for (const path of w.files[f]!) addFile(path, "referrer");
    }
  };
  let memberSteps = 0;

  check.steps.forEach((step, i) => {
    const t = w.index.get(step.targetId)!;
    if (step.memberId !== undefined) {
      memberSteps++;
      // A step on a member: its type (not the nested ones) is in the scope; for a move, the target type too.
      scopeTypes.add(t);
      for (const path of w.files[t]!) addFile(path, "target");
      const into = step.op === "move" ? w.index.get(step.toTypeId!) : undefined;
      if (into !== undefined) {
        scopeTypes.add(into);
        for (const path of w.files[into]!) addFile(path, "target");
      }
      let p: StepPreview;
      switch (step.op) {
        case "note":
          p = previewMemberNote(w, step, i, t);
          break;
        case "remove": {
          const r = (p = previewMemberRemove(w, step, i, t));
          totals.removedMembers = (totals.removedMembers ?? 0) + 1;
          totals.freedLines += r.freedLines;
          if (r.member!.callerTotal > 0) totals.stillReferenced++;
          break;
        }
        case "rename": {
          const r = (p = previewMemberRename(w, step, i, t));
          totals.renamedMembers = (totals.renamedMembers ?? 0) + 1;
          totals.renamePlaces += r.places;
          totals.conflicts += (r.memberConflicts?.length ?? 0) > 0 ? 1 : 0;
          break;
        }
        case "move": {
          const r = (p = previewMemberMove(w, step, i, t));
          totals.movedMembers = (totals.movedMembers ?? 0) + 1;
          totals.newCycles += r.newCycles.length;
          totals.againstFlow += r.againstFlow.length;
          totals.newProjectReferences += r.projects.addedTotal;
          totals.conflicts += (r.memberConflicts?.length ?? 0) > 0 ? 1 : 0;
          for (const x of r.newProjectReferences) {
            const project = w.projectIndex.get(x.from);
            if (project !== undefined) addFile(w.projectPath[project]!, "project");
          }
          break;
        }
        case "split":
          // `checkProposal` refuses a split of a member.
          return;
      }
      if (step.op !== "note") addMemberReferrers(p, t);
      steps.push(p);
      return;
    }
    const group = w.subtree(t);
    for (const g of group) {
      scopeTypes.add(g);
      for (const path of w.files[g]!) addFile(path, "target");
    }
    switch (step.op) {
      case "note":
        steps.push(previewNote(w, step, i, t));
        break;
      case "remove": {
        addReferrers(group);
        const p = previewRemove(w, i, t);
        totals.removedTypes += p.removed.length;
        totals.freedLines += p.freedLines;
        totals.chainTypes += p.chainTotal;
        totals.chainLines += p.chainLines;
        if (p.referrerTotal > 0) totals.stillReferenced++;
        for (const f of p.filesDeleted) deletedFiles.add(f);
        steps.push(p);
        break;
      }
      case "rename": {
        addReferrers(group);
        const p = previewRename(w, step, i, t);
        totals.renamePlaces += p.places;
        totals.renameNestedPlaces = (totals.renameNestedPlaces ?? 0) + (p.nestedPlaces ?? 0);
        totals.conflicts += p.conflicts.length > 0 ? 1 : 0;
        for (const r of p.fileRenames) newFiles.add(r.to);
        steps.push(p);
        break;
      }
      case "move": {
        addReferrers(group);
        const p = previewMove(w, step, i, t);
        totals.movedTypes += p.moved.length;
        totals.movedNested = (totals.movedNested ?? 0) + Math.max(0, p.moved.length - 1);
        totals.newCycles += p.newCycles.length;
        totals.againstFlow += p.againstFlow.length;
        totals.newProjectReferences += p.projects.addedTotal;
        totals.conflicts += p.conflicts.length > 0 ? 1 : 0;
        for (const r of p.newProjectReferences) {
          const project = w.projectIndex.get(r.from);
          if (project !== undefined) addFile(w.projectPath[project]!, "project");
        }
        steps.push(p);
        break;
      }
      case "split":
        steps.push(previewSplit(w, step, i, t));
        break;
    }
  });
  // A file that a later step deletes is no longer one to create.
  for (const f of deletedFiles) newFiles.delete(f);

  const assumptions: string[] = [];
  const ops = new Set(check.steps.map((s) => s.op));
  if (ops.has("move") || ops.has("rename") || ops.has("remove")) assumptions.push("Estimate from the model: every reference follows the change.");
  const typeOps = new Set(check.steps.filter((s) => s.memberId === undefined).map((s) => s.op));
  if (memberSteps > 0) {
    assumptions.push(
      w.members.relationsKnown
        ? "Who calls a member comes from the relations between members; overrides and implementations are found by signature along the inheritance."
        : "The model has no relations between members: who calls a member is not known.",
    );
  }
  if (typeOps.has("remove")) {
    assumptions.push(
      basis === "analysis"
        ? "The chain follows the analysis of use along the type relations: roots, kept code and code that was not judged stay alive."
        : "The chain uses the approximation of the lens Unused: types without incoming relations; islands and reflection are not seen.",
    );
  }
  if (ops.has("move")) assumptions.push("Relations between projects count certain edges only; a reference by reflection needs no project reference.");
  if (check.steps.some((s) => s.memberId !== undefined && s.op === "remove")) assumptions.push("A removed member leaves unused only the private members of its type that nothing else calls.");
  if (w.unanalysedProjects > 0) assumptions.push(`${w.unanalysedProjects} ${w.unanalysedProjects === 1 ? "project was" : "projects were"} not analysed: their uses are missing.`);
  if (ops.has("split")) assumptions.push("Splitting is not estimated yet.");
  const effect = overallEffect(base, w, steps, options.layerStyle ?? "auto");
  if (effect && (effect.layers || effect.flow.length > 0)) assumptions.push("Before and after compares with the layering and the order of the layers as they are today.");
  if (effect?.layers?.assumed) assumptions.push("The model carries no layer rules: a moved type is assumed to take the layer of its new neighbours.");

  const byName = (a: number, b: number) => compareStrings(w.ids[a]!, w.ids[b]!);
  for (const t of scopeTypes) scopeReferrers.delete(t);
  return {
    valid: true,
    problems: check.problems,
    proposal: check.proposal,
    basis: w.chain.basis,
    steps,
    totals,
    scope: {
      types: [...scopeTypes].sort(byName).map((i) => w.ids[i]!),
      referrers: [...scopeReferrers].sort(byName).map((i) => w.ids[i]!),
      files: [...scopeFiles].map(([path, why]) => ({ path, why })).sort((a, b) => compareStrings(a.path, b.path)),
      newFiles: [...newFiles].sort(compareStrings),
      deletedFiles: [...deletedFiles].sort(compareStrings),
    },
    assumptions,
    ...(effect ? { effect } : {}),
  };
}

/** Convenience for the acceptance: is a changed file inside the scope of a proposal? */
export function inProposalScope(scope: ProposalScope, path: string): boolean {
  return scope.files.some((f) => f.path === path) || scope.newFiles.includes(path);
}

