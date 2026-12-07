/**
 * The shape of a proposal preview (`previewProposal`, `proposal-preview.ts`): what a step preview, the totals and the
 * scope of a proposal carry, and the one limit on its lists. Types only, apart from how a preview is computed, so the
 * protocol, the server and the window can be read against them alone.
 */

import type { MemberKind } from "./model.js";
import type { ProposalEffect } from "./proposal-effect.js";
import type { Proposal, ProposalNotice, ProposalProblem } from "./proposal.js";
import type { LayerStyle, NoteOrderKind } from "./protocol.js";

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
