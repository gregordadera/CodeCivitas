/**
 * The proposals of one solution: planned changes as data, the order made from one, and its acceptance
 * against a newer analysis. Kept by the server in a file of its own under the CodeCivitas home
 * (`proposals/<name>-<hash>.json`), like orders, bookmarks and the zoning; nothing is written into the solution.
 * CodeCivitas never changes code: an order is text for the agent, carried out under the agent's own permissions.
 *
 * States: `draft` (made by the user, or suggested by an agent and not yet taken up by the user) → `ordered` (the user
 * clicked; the order text is fixed and the model of that moment is kept as a snapshot) → `accepted` or `deviates`
 * after a newer analysis; `withdrawn` at any time before acceptance. `deviates` is checked again with every analysis,
 * so the agent can still finish the work; `accepted` and `withdrawn` are final.
 *
 * The preview is stored, not recomputed when shown: it is what the user saw, it costs up to a second at L, and the
 * targets of an ordered proposal are gone from the model after a rename. A draft is previewed again on the model of
 * the moment when it is ordered (`order`), or when the caller asks (`refresh`).
 *
 * The model the order was made from is kept as a snapshot (`proposal-snapshot.ts`): the model file is overwritten
 * by the next analysis, and the acceptance compares against exactly that state. Orders made from the same model
 * share one snapshot; it is deleted when no open order needs it any more.
 */

import { createHash } from "node:crypto";
import { closeSync, existsSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { HomeFile } from "./home-file.js";
import { SolutionSettings } from "./settings.js";
import {
  compareModels,
  FOOTPRINTS,
  freeLotsIn,
  namespaceId,
  NodeKind,
  planBuildingSide,
  PROPOSAL_STATES,
  previewProposal,
  proposalOrderText,
  proposalProblemText,
  sizeClassOf,
  type CityPackage,
  type CityPlan,
  type LayoutZoning,
  type Model,
  type MovePreview,
  type PreviewLot,
  type PreviewRoomBuilding,
  type ModelComparison,
  type Proposal,
  type ProposalOrderOptions,
  type ProposalPreview,
  type ProposalProblem,
  type ProposalState,
  type SplitPreview,
} from "@codecivitas/core";
import { acceptProposal, type Acceptance } from "./acceptance.js";
import type { LotLayouts } from "./model-worker.js";
import {
  ESTIMATE_REFRESH_BUDGET_MS,
  ESTIMATE_TYPES_MAX,
  estimateLots,
  roomOf,
  splitPartId,
  withRoom,
  type EstimateAsk,
  type LotLayout,
} from "./proposal-lots.js";
import { deleteSnapshot, readSnapshot, snapshotFile, snapshotKeyOf, writeSnapshot } from "./proposal-snapshot.js";

export const PROPOSALS_SCHEMA = "codecivitas.proposals/0.1";
/** The states live in `core` (`PROPOSAL_STATES`), so the window names them too. */
export { PROPOSAL_STATES, type ProposalState };
/** Proposals kept per solution; the oldest final ones (accepted, withdrawn) go first. */
export const PROPOSALS_MAX = 100;
/** Drafts and open orders per solution at the same time. */
export const PROPOSALS_OPEN_MAX = 50;
/** An agent's name as kept with its suggestion. */
const AGENT_NAME_MAX = 60;

/** Which analysis a preview or an order was made from, enough to tell that a newer one came since. */
export interface ModelStamp {
  provider: string;
  revision?: string;
  analyzedAt?: string;
  types: number;
}

export interface ProposalOrder {
  /** ISO time of the user's click. */
  at: string;
  /** The fixed English order for the agent (`proposalOrderText`). */
  text: string;
  /** Key of the snapshot of the model the order was made from. */
  snapshot: string;
  snapshotBytes: number;
  model: ModelStamp;
  /** When `look` first gave the text to an agent since the order was (last) sent. */
  readAt?: string;
  /** How often the user sent it: again after a deviation, for example. */
  sent: number;
}

export interface StoredAcceptance extends Acceptance {
  at: string;
  model: ModelStamp;
}

export interface StoredProposal {
  /** Counts up per solution. */
  id: number;
  /** As checked; `origin` is set by the server from who made it. */
  proposal: Proposal;
  /** The agent that suggested it, when it named itself. */
  agent?: string;
  state: ProposalState;
  /** ISO times. */
  createdAt: string;
  changedAt: string;
  preview: ProposalPreview;
  previewOf: ModelStamp;
  /** Errors of the proposal on a newer model (a target is gone): it cannot be ordered so. The old preview stays. */
  stale?: ProposalProblem[];
  /** The analysis `stale` was found on: previewing again on it gives nothing new. */
  staleOf?: ModelStamp;
  order?: ProposalOrder;
  /** The last acceptance. */
  acceptance?: StoredAcceptance;
}

interface ProposalsFile {
  schema: typeof PROPOSALS_SCHEMA;
  solution: string;
  nextId: number;
  proposals: StoredProposal[];
}

export class ProposalError extends Error {
  constructor(
    message: string,
    /** The problems of the check, when the proposal itself is the reason. */
    readonly problems: ProposalProblem[] = [],
  ) {
    super(message);
    this.name = "ProposalError";
  }
}

/** Who makes a proposal: the user (a click in the city) or an agent (a suggestion the user still has to take up). */
export type ProposalAuthor = { by: "user" } | { by: "agent"; agent?: string | null };

/** One acceptance of `accept`: the proposal after it, and the comparison it rests on (shared by orders of one model). */
export interface AcceptanceRun {
  proposal: StoredProposal;
  comparison: ModelComparison;
}

export interface AcceptRunResult {
  runs: AcceptanceRun[];
  /** Open orders whose snapshot is missing or unreadable: they cannot be accepted. */
  missing: number[];
  /** Snapshot keys whose model and comparison the caller gave (`known`): no snapshot read, no comparison made. */
  reused: string[];
}

export interface AcceptRunOptions {
  /** Files that changed since the orders (from a file watch), relative to the solution. */
  changedFiles?: readonly string[];
  /** Accept only these of the open orders (e.g. those older than the model file after a restart). Default: all. */
  only?: (p: StoredProposal) => boolean;
  /**
   * The model some orders were made from, still in memory, and when the caller compared it with `model` already, that
   * comparison (the server compares the previous analysis with the new one): the orders of these snapshot keys use them
   * instead of reading their snapshot and comparing again. The comparison must be `compareModels(before, model)`
   * without options; the snapshot gives the same comparison as the whole model.
   */
  known?: { keys: ReadonlySet<string>; before: Model; comparison?: ModelComparison };
}

/** Where the proposals of a solution are kept. */
export function proposalsPathFor(home: string, solution: string): string {
  const full = resolve(solution);
  const hash = createHash("sha256").update(process.platform === "win32" ? full.toLowerCase() : full).digest("hex").slice(0, 10);
  const name = basename(full).replace(/\.(sln[xf]?|model\.json|json)$/i, "").replace(/[^A-Za-z0-9._-]/g, "_");
  return join(home, "proposals", `${name}-${hash}.json`);
}

export function modelStamp(model: Model): ModelStamp {
  const stamp: ModelStamp = { provider: model.source.provider, types: model.types.length };
  if (model.source.revision) stamp.revision = model.source.revision;
  if (model.source.analyzedAt) stamp.analyzedAt = model.source.analyzedAt;
  return stamp;
}

/** Is `stamp` from the same analysis as `model`? */
export function sameAnalysis(stamp: ModelStamp, model: Model): boolean {
  const now = modelStamp(model);
  return stamp.provider === now.provider && stamp.revision === now.revision && stamp.analyzedAt === now.analyzedAt && stamp.types === now.types;
}

const isState = (s: unknown): s is ProposalState => typeof s === "string" && (PROPOSAL_STATES as readonly string[]).includes(s);
const isOpen = (p: StoredProposal) => p.state === "draft" || p.state === "ordered" || p.state === "deviates";
/** Orders that wait for their acceptance. */
export const isPendingOrder = (p: StoredProposal) => (p.state === "ordered" || p.state === "deviates") && p.order !== undefined;
const copy = <T>(value: T): T => structuredClone(value);

function errorsOf(problems: readonly ProposalProblem[]): ProposalProblem[] {
  return problems.filter((p) => p.severity === "error");
}

function checkError(problems: readonly ProposalProblem[]): ProposalError {
  const errors = errorsOf(problems);
  const lines = errors.slice(0, 10).map(proposalProblemText);
  if (errors.length > 10) lines.push(`And ${errors.length - 10} more problems.`);
  return new ProposalError(`The proposal cannot be used:\n${lines.join("\n")}`, errors);
}

const sameSteps = (a: Proposal, b: Proposal) => JSON.stringify(a.steps) === JSON.stringify(b.steps);

/** What the store lays the city out with for the lots of a proposal: the analysis, plan, zoning and city shown now. */
export interface LotGround {
  city: CityPackage;
  zoning: LayoutZoning | null;
  /** The model shown now. Without it the store lays out nothing in a worker (`layouts`). */
  model?: Model;
  /** The file `model` was read from, while it is that file (the worker reads it instead of getting the model). */
  file?: { path: string; mtimeMs: number } | null;
}

export interface ProposalStoreOptions {
  /**
   * The city plan of the model shown now, for the lots of moves and splits in the previews (`placeProposal`): where
   * the building would stand, so the window can show a ghost there. Without it the previews carry no lots.
   */
  plan?: () => CityPlan | null | undefined;
  /**
   * The city now shown and the zoning it was laid out with, for estimated lots when no lot is free (`placeProposal`,
   * `PlaceOptions`), and with `layouts` for the settled lots. Without it a step without a free lot gets none, as before.
   */
  ground?: () => LotGround | null | undefined;
  /**
   * Lays out the city after the steps off the main thread (`ModelWorker`): with it, every proposal with moves or splits
   * on the analysis shown gets the lots of that layout (`settled`) a moment after its preview, which carries the free
   * lots meanwhile; the main thread lays out nothing. Without it, the preview estimates in the main thread where no
   * lot is free (up to `ESTIMATE_TYPES_MAX` types), as before.
   */
  layouts?: LotLayouts | null;
  /** Told when settled lots arrived for proposals, or their `placing` ended: the windows get the list again. */
  placed?: (ids: number[]) => void;
  log?: (line: string) => void;
}

export interface PlaceOptions {
  /**
   * Estimate a lot where none is free: lay out the city after the steps (`estimateLots`). Off by default; the store
   * turns it on when it knows the city (`ProposalStoreOptions.ground`) and has no worker.
   */
  estimate?: boolean;
  /** The zoning the city now shown was laid out with. */
  zoning?: LayoutZoning | null;
  /** The city now shown: which groups grow or give way (`ProposalPreview.ground`). */
  city?: CityPackage | null;
  /** No estimate above this many types (default `ESTIMATE_TYPES_MAX`). */
  maxTypes?: number;
}

/** What `placeProposal` did, for the log and the tests. */
export interface PlaceReport {
  /** Lots that are free now. */
  free: number;
  /** Lots from the layout after the steps (`estimate`). */
  estimated: number;
  /** Buildings that got no lot. */
  none: number;
  /** Milliseconds of the layout after the steps; 0 when none was needed. */
  ms: number;
  /** The model was too large for an estimate (`maxTypes`). */
  tooLarge?: true;
}

/** What the last settled layout of the store took (log, tests, measurements). */
export interface SettleReport {
  id: number;
  /** Lots of the layout given to buildings. */
  lots: number;
  /** Lots that moved away from the provisional one by more than 1 cm (or that had none). */
  moved: number;
  /** Milliseconds of the layout in the worker, of reading the model there, and from the request to the answer. */
  ms: number;
  readMs: number;
  totalMs: number;
}

// Notices of a step about where its building stands. The server writes them, so it can take them back.
const NOTICE_NEW = "The district is new: where the building stands is an estimate from the layout after the steps.";
const NOTICE_GROWS = "No free lot of its size in the district: the district grows or some of its buildings make room, so where the building stands is an estimate from the layout after the steps.";
const NOTICE_GIVES_WAY = "The district gives way to one that grows: where the building stands is an estimate from the layout after the steps.";
const NOTICE_TAKEN = "Its lot is taken now by a building that leaves in these steps: where the building stands is an estimate from the layout after the steps.";
const NOTICE_CONFLICT = "Where the building stands assumes the name clash is resolved by a rename: as written, the move does not compile.";
const LOT_NOTICES = new Set([NOTICE_NEW, NOTICE_GROWS, NOTICE_GIVES_WAY, NOTICE_TAKEN, NOTICE_CONFLICT]);
/** How the sentence about buildings that make room begins (`roomNotice`); the server takes it back like the others. */
const NOTICE_ROOM_START = "No free lot of its size in the district: ";
const isLotNotice = (n: string) => LOT_NOTICES.has(n) || n.startsWith(NOTICE_ROOM_START);
/** Buildings named in the sentence about buildings that make room. */
const ROOM_NAMED = 3;

/**
 * The sentence for a building whose district makes room for it (`ProposalPreview.ground.room`): which buildings move
 * and how far, and whether the district grows as well.
 */
function roomNotice(room: readonly PreviewRoomBuilding[], grows: boolean): string {
  const named = room.slice(0, ROOM_NAMED).map((b) => b.name);
  const more = room.length - named.length;
  const who = more > 0 ? `${named.join(", ")} and ${more} more` : named.length > 1 ? `${named.slice(0, -1).join(", ")} and ${named.at(-1)}` : named[0]!;
  const far = Math.max(...room.map((b) => b.distance));
  const metres = far < 10 ? far.toFixed(1).replace(/\.0$/, "") : String(Math.round(far));
  return `${NOTICE_ROOM_START}${grows ? "it grows, and " : ""}${who} ${room.length === 1 ? "makes" : "make"} room (${room.length === 1 ? "moving" : "moving up to"} ${metres} m), so where the building stands is an estimate from the layout after the steps.`;
}

/** Does this lot's district grow after the steps? */
const grows = (lot: PreviewLot) => !!lot.district?.from && (lot.district.w > lot.district.from.w + 0.01 || lot.district.d > lot.district.from.d + 0.01);

/** One building of a preview that gets a lot: a moved type or a part of a split, in step order. */
interface LotTarget {
  /** Type ID after the steps (`splitPartId` for a part). */
  id: string;
  /** Its district after the steps (`~n:…`); null when the plan does not know where the target of a split stands. */
  district: string | null;
  step: MovePreview | SplitPreview;
  /** For a part of a split: its index and members (its footprint). */
  part?: number;
  members?: number;
  put: (lot: PreviewLot) => void;
}

function lotTargets(preview: ProposalPreview, plan: CityPlan): LotTarget[] {
  const parent = new Map<string, string>();
  const districtOf = (id: string): string | null => {
    if (parent.size === 0) for (let i = 0; i < plan.ids.length; i++) if (plan.parents[i]! >= 0) parent.set(plan.ids[i]!, plan.ids[plan.parents[i]!]!);
    // A nested type stands with its outer type: the district of the outermost one.
    let at = id;
    for (let guard = 0; guard < 64; guard++) {
      const p = parent.get(at);
      if (p === undefined) return null;
      if (p.startsWith("~n:")) return p;
      at = p;
    }
    return null;
  };
  const out: LotTarget[] = [];
  for (const s of preview.steps) {
    if (s.op === "move" && !s.member) out.push({ id: s.target, district: namespaceId(s.toProject, s.toNamespace), step: s, put: (lot) => (s.lot = lot) });
    else if (s.op === "split") {
      s.parts.forEach((part, k) => out.push({ id: splitPartId(s.target, k), district: districtOf(s.target), step: s, part: k, members: part.members.length, put: (lot) => (part.lot = lot) }));
    }
  }
  return out;
}

const hasLotSteps = (preview: ProposalPreview) => preview.valid && preview.steps.some((s) => (s.op === "move" && !s.member) || s.op === "split");

function notice(step: LotTarget["step"], text: string): void {
  if (!step.notices.includes(text)) step.notices.push(text);
}

/** The lot, with the mark and the sentence of a name clash at the target. */
function putLot(t: LotTarget, lot: PreviewLot): void {
  if (t.step.op === "move" && t.step.conflicts.length > 0) {
    lot.conflict = true;
    notice(t.step, NOTICE_CONFLICT);
  }
  t.put(lot);
}

/** The sentence for a lot of the layout that is not free ground now. */
function settledNotice(lot: PreviewLot): string {
  const g = lot.district;
  if (!g) return NOTICE_TAKEN;
  if (!g.from) return NOTICE_NEW;
  if (g.relaid || g.w > g.from.w + 0.01 || g.d > g.from.d + 0.01) return NOTICE_GROWS;
  return NOTICE_GIVES_WAY;
}

type Box = [number, number, number, number];
const overlaps = (a: Box, b: Box) => a[0] < b[0] + b[2] - 0.01 && b[0] < a[0] + a[2] - 0.01 && a[1] < b[1] + b[3] - 0.01 && b[1] < a[1] + a[3] - 0.01;

/** The lots of the buildings in these districts of a city now, by district. */
function buildingsIn(city: CityPackage, districts: ReadonlySet<string>): Map<string, { id: string; box: Box }[]> {
  const out = new Map<string, { id: string; box: Box }[]>();
  if (districts.size === 0) return out;
  for (let i = 0; i < city.nodeCount; i++) {
    if (city.kind[i] !== NodeKind.Building) continue;
    const p = city.parent[i]!;
    const d = p < 0 ? undefined : city.strings[city.idRef[p]!]!;
    if (d === undefined || !districts.has(d)) continue;
    const l = city.lot;
    const list = out.get(d) ?? [];
    list.push({ id: city.strings[city.idRef[i]!]!, box: [l[i * 4]!, l[i * 4 + 1]!, l[i * 4 + 2]!, l[i * 4 + 3]!] });
    out.set(d, list);
  }
  return out;
}

/**
 * Puts the lots of the layout after the steps (`layoutLots`) into the preview, in the order of `lotTargets`: each
 * `settled`, with `estimate` where the district changes or where a building stands on the lot now (one that leaves in
 * these steps), and the matching sentence instead of the earlier one. A target the layout gave no lot keeps the one
 * it has. `ground` follows the estimates. Returns how many lots were given and how many of them moved.
 */
function settleLots(preview: ProposalPreview, targets: readonly LotTarget[], layout: LotLayout, city: CityPackage): { lots: number; moved: number } {
  const plain = new Set<string>();
  targets.forEach((t, k) => {
    if (t.district !== null && layout.lots[k] && !layout.lots[k]!.estimate) plain.add(t.district);
  });
  const standing = buildingsIn(city, plain);
  // The buildings of the target districts that make room for the ones that come.
  const room = roomOf(layout.room, city);
  const roomIn = (district: string) => room.room.filter((b) => b.district === district);
  const making = new Set(room.room.map((b) => b.id));
  let lots = 0;
  let moved = 0;
  let estimated = false;
  targets.forEach((t, k) => {
    const lot = layout.lots[k];
    if (!lot || t.district === null) return;
    const box: Box = [lot.x, lot.z, lot.w, lot.d];
    // A building stands on the lot now: one that leaves in these steps, or one that makes room for this one.
    const onIt = lot.estimate ? [] : (standing.get(t.district) ?? []).filter((b) => b.id !== t.id && overlaps(b.box, box));
    const here = roomIn(t.district);
    // Where buildings of the district make room, the lot holds only if they move: an estimate as well.
    if (onIt.length > 0 || here.length > 0) lot.estimate = true;
    const before = t.step.op === "move" ? t.step.lot : t.step.parts[t.part ?? 0]?.lot;
    if (!before || Math.abs(before.x - lot.x) > 0.01 || Math.abs(before.z - lot.z) > 0.01) moved++;
    t.step.notices = t.step.notices.filter((n) => !isLotNotice(n));
    lots++;
    if (lot.estimate) {
      estimated = true;
      // Room is made when the district does not grow or is new for it; a building that leaves keeps its own sentence.
      const forRoom = here.length > 0 && (!lot.district || (lot.district.from && !lot.district.relaid)) && onIt.every((b) => making.has(b.id));
      notice(t.step, forRoom ? roomNotice(here, grows(lot)) : settledNotice(lot));
    }
    putLot(t, lot);
  });
  if (estimated && (layout.ground || room.total > 0)) preview.ground = withRoom(layout.ground, room);
  else if (lots > 0) delete preview.ground;
  return { lots, moved };
}

/**
 * Where the buildings of a preview would stand (ghosts for proposals): for every move of a type a free lot of its
 * footprint in the target district, for every split one per new type in the district of the target, from the city
 * plan; one after the other, so two moves into one district do not share a lot.
 *
 * When a district has no free lot for one of its buildings, or does not exist yet (a new namespace), and `estimate` is
 * on, every building of that district gets the lot the layout of the city after the steps gives it instead, marked
 * `estimate` (the district grows, a new one is laid out, what is in the way gives way). One layout
 * for the whole proposal, only when needed, and not above `maxTypes`; districts with room keep their free lots. The
 * groups that change go to `preview.ground`. A move onto a name that is taken at the target gets `conflict`. Changes
 * `preview` in place; a preview without moves or splits stays as it is, and so do model, plan and zoning. The store
 * with a worker (`ProposalStoreOptions.layouts`) calls it without `estimate` and replaces every lot later.
 */
export function placeProposal(preview: ProposalPreview, model: Model, plan: CityPlan | null | undefined, options: PlaceOptions = {}): PlaceReport {
  const report: PlaceReport = { free: 0, estimated: 0, none: 0, ms: 0 };
  if (!plan || !hasLotSteps(preview)) return report;
  const types = new Map(model.types.map((t) => [t.id, t]));
  const sideOf = (t: LotTarget): number => {
    if (t.members !== undefined) return FOOTPRINTS[sizeClassOf(t.members)]!;
    const own = planBuildingSide(plan, t.id);
    if (own !== null) return own;
    return FOOTPRINTS[sizeClassOf(types.get(t.id)?.metrics.members ?? 0)]!;
  };
  // In step order per district.
  const asks = new Map<string, LotTarget[]>();
  for (const t of lotTargets(preview, plan)) {
    if (t.district === null) continue;
    const list = asks.get(t.district);
    if (list) list.push(t);
    else asks.set(t.district, [t]);
  }
  // Districts with a free lot for every building keep them; the others wait for the layout after the steps.
  const short: [string, LotTarget[]][] = [];
  for (const [district, list] of asks) {
    const lots = freeLotsIn(plan, district, list.map(sideOf));
    if (lots && lots.every((l) => l !== null)) {
      lots.forEach((lot, k) => putLot(list[k]!, { x: lot!.x, z: lot!.z, w: lot!.w, d: lot!.d }));
      report.free += list.length;
    } else short.push([district, list]);
  }
  const waiting = short.reduce((n, [, list]) => n + list.length, 0);
  if (waiting === 0) return report;
  if (!options.estimate) {
    report.none = waiting;
    return report;
  }
  if (model.types.length > (options.maxTypes ?? ESTIMATE_TYPES_MAX)) {
    report.none = waiting;
    report.tooLarge = true;
    return report;
  }
  const isNew = new Set(short.filter(([district]) => plan.ids.indexOf(district) < 0).map(([district]) => district));
  const list: EstimateAsk[] = [];
  for (const [district, items] of short) {
    for (const t of items) {
      list.push({
        id: t.id,
        district,
        put: (lot) => {
          putLot(t, lot);
          notice(t.step, isNew.has(district) ? NOTICE_NEW : NOTICE_GROWS);
        },
      });
    }
  }
  const estimate = estimateLots(preview, model, plan, list, { zoning: options.zoning ?? null, city: options.city ?? null });
  // Where buildings of the district make room for it, the sentence says which.
  const room = preview.ground?.room ?? [];
  if (room.length > 0) {
    for (const [district, items] of short) {
      const here = room.filter((b) => b.district === district);
      if (here.length === 0 || isNew.has(district)) continue;
      for (const t of items) {
        const lot = t.step.op === "move" ? t.step.lot : t.step.parts[t.part ?? 0]?.lot;
        if (!lot?.estimate || lot.district?.relaid) continue;
        t.step.notices = t.step.notices.filter((n) => n !== NOTICE_GROWS);
        notice(t.step, roomNotice(here, grows(lot)));
      }
    }
  }
  report.ms = estimate.ms;
  report.estimated = estimate.placed;
  report.none = waiting - estimate.placed;
  return report;
}

/** The basis of a layout in the worker, to tell afterwards whether its result still holds. */
interface SettleBasis {
  model: Model;
  file: { path: string; mtimeMs: number } | null;
  plan: CityPlan;
  zoning: LayoutZoning | null;
  city: CityPackage;
}

const sameBasis = (a: SettleBasis, b: SettleBasis) => a.model === b.model && a.plan === b.plan && a.zoning === b.zoning && a.city === b.city;

/**
 * What a settled layout stood on, as numbers instead of the objects: the store keeps this per proposal for as long as
 * the proposal lives, and holding the basis itself kept every analysis a proposal was ever settled on in memory (at
 * 20,000 types about 130 MB per analysis).
 */
type SettleMark = string;
const marks = new WeakMap<object, number>();
let nextMark = 1;
function markOf(o: object | null): number {
  if (o === null) return 0;
  let m = marks.get(o);
  if (m === undefined) marks.set(o, (m = nextMark++));
  return m;
}
const settleMark = (preview: ProposalPreview, b: SettleBasis): SettleMark => [preview, b.model, b.plan, b.zoning, b.city].map(markOf).join(":");

/** Whether the file begins as gzip does (a snapshot that does not serves no order). */
function isGzip(path: string): boolean {
  let fd: number | null = null;
  try {
    fd = openSync(path, "r");
    const head = Buffer.alloc(2);
    return readSync(fd, head, 0, 2, 0) === 2 && head[0] === 0x1f && head[1] === 0x8b;
  } catch {
    return false;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/** A snapshot younger than this is collected only by the store that wrote it: another CodeCivitas may be ordering with it. */
export const SNAPSHOT_GRACE_MS = 10 * 60_000;

export class ProposalStore {
  private items: StoredProposal[] = [];
  private acceptQueue: Promise<unknown> = Promise.resolve();
  private nextId = 1;
  /** The file, which another CodeCivitas on the same home may write too (`home-file.ts`). */
  private readonly file: HomeFile;
  /** The numbers in the file as this process last read or wrote it: what changed there since is told apart (`fresh`). */
  private synced = new Set<number>();
  /** Where the snapshots of this solution's orders lie. */
  readonly snapshots: string;
  /**
   * The snapshots this store wrote or made young, with the time of the file then: one still at that time was touched
   * by no other CodeCivitas since and goes as soon as no order needs it; any other waits `SNAPSHOT_GRACE_MS`.
   */
  private readonly ownSnapshots = new Map<string, number>();
  private readonly planOf: () => CityPlan | null | undefined;
  private readonly groundOf: () => LotGround | null | undefined;
  private readonly layouts: LotLayouts | null;
  private readonly onPlaced: ((ids: number[]) => void) | null;
  private readonly log: ((line: string) => void) | null;
  /** What the last preview's `placeProposal` did (tests, log). */
  lastPlace: PlaceReport | null = null;
  /** What the last settled layout did (tests, log, measurements). */
  lastSettle: SettleReport | null = null;
  /** Proposals waiting for the layout after their steps (`ProposalEntry.placing`), and the order they are laid out in. */
  private readonly placing = new Set<number>();
  private queue: number[] = [];
  private pumping: Promise<void> | null = null;
  /** The basis the lots of a proposal were last settled on, with the preview they went into (`settleMark`). */
  private readonly settledOn = new Map<number, SettleMark>();
  private stopped = false;

  /** The user's settings of the solution, in the same home: the layer direction the preview judges with. */
  private readonly settings: SolutionSettings;

  private constructor(
    readonly path: string,
    readonly solution: string,
    options: ProposalStoreOptions,
  ) {
    // `path` is `<home>/proposals/<name>.json` (`proposalsPathFor`).
    this.settings = SolutionSettings.open(dirname(dirname(path)), solution);
    this.file = new HomeFile(path, options.log);
    this.snapshots = path.replace(/\.json$/, "");
    this.planOf = options.plan ?? (() => null);
    this.groundOf = options.ground ?? (() => null);
    this.layouts = options.layouts ?? null;
    this.onPlaced = options.placed ?? null;
    this.log = options.log ?? null;
  }

  /**
   * Previews a proposal on `model` and places its moves and splits on the city plan, when there is one. Without a
   * worker, where no lot is free, with an estimate when the store knows the city and `estimate` is not false; with a
   * worker only free lots now, the layout follows (`place`).
   */
  private preview(model: Model, proposal: unknown, estimate = true): ProposalPreview {
    // The comparison of before and after judges the layers as the lens Architecture does for this solution.
    const preview = previewProposal(model, proposal, { layerStyle: this.settings.layerStyle });
    const ground = estimate && !this.layouts ? this.groundOf() : null;
    this.lastPlace = placeProposal(preview, model, this.planOf(), ground ? { estimate: true, city: ground.city, zoning: ground.zoning } : {});
    return preview;
  }

  // --- the lots of the layout after the steps, from the worker ----------------------------------------------

  /** True while the proposal waits for the lots of the layout after its steps (`ProposalEntry.placing`). */
  isPlacing(id: number): boolean {
    return this.placing.has(id);
  }

  /**
   * Lays out the city after the steps of these proposals (default: all) in the worker, one after the other, and puts
   * the lots of that layout into their previews (`settled`). Only open proposals with moves or splits previewed on the
   * analysis shown, and only when their basis (model, plan, zoning, city) changed since they were settled. `first`
   * puts them before the ones waiting (the user waits for a new one). Returns how many wait now. The server calls it
   * after every new city; the store itself after a new preview.
   */
  place(ids?: readonly number[], first = false): number {
    const basis = this.basis();
    if (!this.layouts || !basis) return 0;
    const add: number[] = [];
    for (const p of this.items) {
      if (ids && !ids.includes(p.id)) continue;
      if (!this.wants(p, basis)) continue;
      add.push(p.id);
      this.placing.add(p.id);
    }
    if (add.length === 0) return 0;
    this.queue = first ? [...add, ...this.queue.filter((id) => !add.includes(id))] : [...this.queue, ...add.filter((id) => !this.queue.includes(id))];
    if (!this.pumping) {
      this.pumping = this.pump().finally(() => (this.pumping = null));
    }
    return add.length;
  }

  /** Resolves when no proposal waits for its layout any more (tests, `look`). */
  async placed(): Promise<void> {
    while (this.pumping) await this.pumping;
  }

  /** No more layouts for this store (another solution was opened); results still under way are dropped. */
  stop(): void {
    this.stopped = true;
    this.queue = [];
    this.placing.clear();
  }

  private basis(): SettleBasis | null {
    if (this.stopped) return null;
    const plan = this.planOf();
    const ground = this.groundOf();
    if (!plan || !ground?.model) return null;
    return { model: ground.model, file: ground.file ?? null, plan, zoning: ground.zoning, city: ground.city };
  }

  /** Does this proposal need the layout on `basis`: open, with moves or splits, on this analysis, not yet settled on it? */
  private wants(p: StoredProposal, basis: SettleBasis): boolean {
    if (!isOpen(p) || !hasLotSteps(p.preview) || !sameAnalysis(p.previewOf, basis.model)) return false;
    return this.settledOn.get(p.id) !== settleMark(p.preview, basis);
  }

  private async pump(): Promise<void> {
    for (let id = this.queue.shift(); id !== undefined; id = this.queue.shift()) await this.settle(id);
  }

  /** One proposal through the worker. An outdated result never arrives: it is dropped, or laid out again on the new basis. */
  private async settle(id: number): Promise<void> {
    const end = (changed: boolean) => {
      const was = this.placing.delete(id);
      if (this.stopped) return;
      if (changed) {
        // Laid out in the background: a file that cannot be written now is written with the next change.
        try {
          this.write();
        } catch (e) {
          this.log?.(`the lots of proposal ${id} could not be kept: ${(e as Error).message}`);
        }
      }
      if (was || changed) this.onPlaced?.([id]);
    };
    const p = this.items.find((x) => x.id === id);
    const basis = this.basis();
    if (!this.layouts || !p || !basis || !this.wants(p, basis)) return end(false);
    const preview = p.preview;
    const targets = lotTargets(preview, basis.plan).filter((t) => t.district !== null);
    if (targets.length === 0) return end(false);
    let layout: Awaited<ReturnType<LotLayouts["layout"]>>;
    try {
      layout = await this.layouts.layout({
        model: basis.model,
        file: basis.file,
        plan: basis.plan,
        zoning: basis.zoning,
        city: basis.city,
        steps: preview.steps,
        asks: targets.map((t) => ({ id: t.id, district: t.district! })),
      });
    } catch (e) {
      // The preview keeps its free lots: provisional, and nothing more comes for them.
      if (!this.stopped) this.log?.(`the lots of proposal ${id} could not be laid out (${(e as Error).message}); its preview keeps the free lots`);
      return end(false);
    }
    const now = this.basis();
    const still = this.items.find((x) => x.id === id);
    if (!now || still !== p || p.preview !== preview || !isOpen(p) || !sameBasis(now, basis)) {
      // Changed, withdrawn or removed meanwhile, or a new analysis or city plan came: laid out again if it still waits.
      if (still && now && this.wants(still, now) && this.placing.has(id)) {
        if (!this.queue.includes(id)) this.queue.push(id);
        return;
      }
      return end(false);
    }
    const r = settleLots(preview, targets, layout, basis.city);
    this.settledOn.set(id, settleMark(preview, basis));
    this.lastSettle = { id, lots: r.lots, moved: r.moved, ms: layout.ms, readMs: layout.readMs, totalMs: layout.totalMs };
    end(r.lots > 0);
  }

  /** The proposals of a solution; an unreadable file counts as none and is replaced on the next change. */
  static open(home: string, solution: string, options: ProposalStoreOptions = {}): ProposalStore {
    const store = new ProposalStore(proposalsPathFor(home, solution), solution, options);
    const read = readProposals(store.file.read());
    if (read) {
      store.items = read.items;
      store.nextId = read.nextId;
    }
    store.synced = new Set(store.items.map((p) => p.id));
    return store;
  }

  /**
   * Takes in what another CodeCivitas on the same home wrote since this one last read or wrote the file (`home-file.ts`;
   * a window started from the command line beside the agent's MCP server). A proposal is merged by its number: one the
   * file has and this process had not seen is new there and taken; one gone from the file that this process had seen
   * was removed there and goes; one this process removed stays away; one both have is the later changed one. Numbers
   * of new proposals follow the file's, so none is given twice (`create` reads first, under the lock).
   */
  private fresh(): void {
    if (!this.file.changed()) return;
    const theirs = readProposals(this.file.read());
    // Gone, broken or not readable now: what this process holds stays, and is written on the next change.
    if (!theirs) return;
    const mine = new Map(this.items.map((p) => [p.id, p]));
    const merged: StoredProposal[] = [];
    for (const t of theirs.items) {
      const m = mine.get(t.id);
      if (m) {
        const pick = t.changedAt > m.changedAt ? t : m;
        const other = pick === t ? m : t;
        // Reading an order does not change it (`markRead` keeps `changedAt`): a read the other side knows stays read.
        if (pick.order && other.order?.readAt && !pick.order.readAt && other.order.at === pick.order.at && other.order.sent === pick.order.sent) pick.order.readAt = other.order.readAt;
        merged.push(pick);
        mine.delete(t.id);
      } else if (!this.synced.has(t.id)) merged.push(t);
    }
    for (const m of mine.values()) if (!this.synced.has(m.id)) merged.push(m);
    merged.sort((a, b) => a.id - b.id);
    this.items = merged;
    this.nextId = Math.max(this.nextId, theirs.nextId);
    this.synced = new Set(theirs.items.map((p) => p.id));
  }

  /** A change on the file as it is now, under its lock. */
  private change<T>(apply: () => T): T {
    return this.file.locked(() => {
      this.fresh();
      return apply();
    });
  }

  /** Open orders no agent has read yet (`look`): every tool result names their number. Cheap, no copy. */
  unreadOrders(): number {
    this.fresh();
    return this.items.filter((p) => isPendingOrder(p) && !p.order!.readAt).length;
  }

  /**
   * Read orders that the last acceptance found deviating: the ID and the time of that acceptance, so every tool result
   * can say so until look has given it. An unread order is counted by `unreadOrders` instead. Cheap, no copy.
   */
  deviations(): { id: number; at: string }[] {
    this.fresh();
    return this.items.filter((p) => p.state === "deviates" && p.order?.readAt !== undefined && p.acceptance).map((p) => ({ id: p.id, at: p.acceptance!.at }));
  }

  list(): StoredProposal[] {
    this.fresh();
    return this.items.map(copy);
  }

  get(id: number): StoredProposal | undefined {
    this.fresh();
    const p = this.items.find((x) => x.id === id);
    return p ? copy(p) : undefined;
  }

  /**
   * Makes a draft: checks the proposal against the model and previews it (`previewProposal` runs `checkProposal`
   * first). The origin follows the author, whatever the value says. An open draft with the same steps and origin is
   * replaced, so a second click or a repeated suggestion does not make two; `replaced` names its ID (whatever was
   * said of it, a provider check included, is not about the new one). Throws `ProposalError` with the problems.
   */
  create(value: unknown, model: Model, author: ProposalAuthor, now: Date = new Date()): StoredProposal & { replaced?: number } {
    return this.change(() => {
      if (typeof value !== "object" || value === null || Array.isArray(value)) throw new ProposalError('A proposal is an object: { schema: "codecivitas.proposal/0.1", title, origin, steps }.');
      const origin = author.by === "user" ? "user" : "agent";
      const preview = this.preview(model, { ...(value as Record<string, unknown>), origin });
      if (!preview.valid || !preview.proposal) throw checkError(preview.problems);
      const proposal = preview.proposal;
      const twin = this.items.find((p) => p.state === "draft" && p.proposal.origin === origin && sameSteps(p.proposal, proposal));
      if (!twin && this.items.filter(isOpen).length >= PROPOSALS_OPEN_MAX) {
        throw new ProposalError(`At most ${PROPOSALS_OPEN_MAX} open proposals per solution: withdraw some first.`);
      }
      const at = now.toISOString();
      const stored: StoredProposal = { id: this.nextId++, proposal, state: "draft", createdAt: at, changedAt: at, preview, previewOf: modelStamp(model) };
      if (author.by === "agent" && author.agent) stored.agent = author.agent.replace(/\s+/g, " ").trim().slice(0, AGENT_NAME_MAX);
      if (twin) {
        this.items = this.items.filter((p) => p !== twin);
        this.placing.delete(twin.id);
      }
      this.items.push(stored);
      this.prune();
      this.write();
      this.place([stored.id], true);
      return twin ? { ...copy(stored), replaced: twin.id } : copy(stored);
    });
  }

  /**
   * Previews the drafts again on a newer model. A draft whose targets no longer resolve keeps its old preview and
   * gets `stale`. Returns the IDs that changed. Costs one preview per draft (up to a second each at L). Without a
   * worker, estimated lots only until `ESTIMATE_REFRESH_BUDGET_MS` is spent, the drafts after that keep to free lots;
   * with one, every draft is laid out there afterwards.
   */
  refresh(model: Model, now: Date = new Date()): number[] {
    return this.change(() => {
      const changed: number[] = [];
      let spent = 0;
      for (const p of this.items) {
        if (p.state !== "draft" || sameAnalysis(p.previewOf, model)) continue;
        const preview = this.preview(model, p.proposal, spent < ESTIMATE_REFRESH_BUDGET_MS);
        spent += this.lastPlace?.ms ?? 0;
        if (preview.valid) {
          p.preview = preview;
          p.previewOf = modelStamp(model);
          delete p.stale;
          delete p.staleOf;
        } else {
          p.stale = errorsOf(preview.problems);
          p.staleOf = modelStamp(model);
        }
        p.changedAt = now.toISOString();
        changed.push(p.id);
      }
      if (changed.length > 0) this.write();
      this.place(changed, true);
      return changed;
    });
  }

  /**
   * The user's click: makes the order. A draft is checked and previewed again on `model` (the analysis the agent
   * starts from), gets its fixed text and a snapshot of the model. An order that is open already (`ordered`,
   * `deviates`) is sent again: same text, same snapshot, unread again. Only the user orders, never an agent.
   * Throws `ProposalError` when the proposal no longer fits the model or is not open.
   */
  async order(id: number, model: Model, options: { branch?: string } = {}, now: Date = new Date()): Promise<StoredProposal> {
    this.fresh();
    const p = this.items.find((x) => x.id === id);
    if (!p) throw new ProposalError(`There is no proposal ${id}.`);
    if (p.state === "ordered" || p.state === "deviates") {
      const order = p.order!;
      delete order.readAt;
      order.sent++;
      p.state = "ordered";
      p.changedAt = now.toISOString();
      this.write();
      return copy(p);
    }
    if (p.state !== "draft") throw new ProposalError(`Proposal ${id} is ${p.state}; only a draft can be ordered.`);
    const preview = this.preview(model, p.proposal);
    if (!preview.valid) {
      p.stale = errorsOf(preview.problems);
      p.staleOf = modelStamp(model);
      p.changedAt = now.toISOString();
      this.write();
      throw checkError(preview.problems);
    }
    const orderOptions: ProposalOrderOptions = { id };
    if (options.branch) orderOptions.branch = options.branch;
    if (model.analyses?.notes) orderOptions.notes = model.analyses.notes;
    const text = proposalOrderText(preview, orderOptions);
    if (text === null) throw checkError(preview.problems);
    const snapshot = await writeSnapshot(this.snapshots, model);
    try {
      this.ownSnapshots.set(snapshot.key, statSync(snapshotFile(this.snapshots, snapshot.key)).mtimeMs);
    } catch {
      // Gone already: nothing of this store to collect.
    }
    // Something may have happened to the proposal while the snapshot was written.
    const still = this.items.find((x) => x.id === id);
    if (!still || still.state !== "draft") {
      this.collect();
      throw new ProposalError(`Proposal ${id} changed while it was ordered; nothing was sent.`);
    }
    still.preview = preview;
    still.previewOf = modelStamp(model);
    delete still.stale;
    delete still.staleOf;
    still.order = { at: now.toISOString(), text, snapshot: snapshot.key, snapshotBytes: snapshot.bytes, model: modelStamp(model), sent: 1 };
    still.state = "ordered";
    still.changedAt = now.toISOString();
    this.write();
    this.place([id], true);
    return copy(still);
  }

  /** Takes a proposal back (a draft, or an order before its acceptance). False if there is none of that number open. */
  withdraw(id: number, now: Date = new Date()): boolean {
    return this.change(() => {
      const p = this.items.find((x) => x.id === id);
      if (!p || !isOpen(p)) return false;
      this.placing.delete(id);
      p.state = "withdrawn";
      p.changedAt = now.toISOString();
      this.collect();
      this.write();
      return true;
    });
  }

  /** Clears a proposal from the list, whatever its state. False if there is none of that number. */
  remove(id: number): boolean {
    return this.change(() => {
      const before = this.items.length;
      this.items = this.items.filter((p) => p.id !== id);
      if (this.items.length === before) return false;
      this.placing.delete(id);
      this.settledOn.delete(id);
      this.collect();
      this.write();
      return true;
    });
  }

  /** `look` gave these orders to an agent. Returns whether anything changed. */
  markRead(ids: readonly number[], now: Date = new Date()): boolean {
    return this.change(() => {
      let changed = false;
      for (const p of this.items) {
        if (!ids.includes(p.id) || !p.order || p.order.readAt || !isPendingOrder(p)) continue;
        p.order.readAt = now.toISOString();
        changed = true;
      }
      if (changed) this.write();
      return changed;
    });
  }

  /**
   * The acceptance after a new analysis: every open order against the snapshot of its model. One comparison per
   * snapshot, shared by the orders made from it. `changedFiles` are files that changed since the orders (from a
   * file watch), relative to the solution.
   */
  accept(model: Model, options: AcceptRunOptions = {}, now: Date = new Date()): Promise<AcceptRunResult> {
    // One after the other, in the order of the calls: an older analysis never writes over a newer result.
    const run = this.acceptQueue.then(() => this.acceptNow(model, options, now));
    this.acceptQueue = run.catch(() => undefined);
    return run;
  }

  /** True when an open order waits for its acceptance (and `only` lets it through). */
  hasPendingOrders(only?: (p: StoredProposal) => boolean): boolean {
    this.fresh();
    return this.items.some((p) => isPendingOrder(p) && (!only || only(p)));
  }

  private async acceptNow(model: Model, options: AcceptRunOptions, now: Date): Promise<AcceptRunResult> {
    this.fresh();
    const pending = this.items.filter((p) => isPendingOrder(p) && (!options.only || options.only(p)));
    const byKey = new Map<string, StoredProposal[]>();
    for (const p of pending) {
      const list = byKey.get(p.order!.snapshot);
      if (list) list.push(p);
      else byKey.set(p.order!.snapshot, [p]);
    }
    const runs: AcceptanceRun[] = [];
    const missing: number[] = [];
    const reused: string[] = [];
    const at = now.toISOString();
    for (const [key, group] of byKey) {
      const known = options.known?.keys.has(key) ? options.known : undefined;
      const before = known ? known.before : await readSnapshot(this.snapshots, key);
      if (!before) {
        missing.push(...group.map((p) => p.id));
        continue;
      }
      if (known?.comparison) reused.push(key);
      const shared = known?.comparison ?? compareModels(before, model);
      for (const p of group) {
        // The proposal may have been withdrawn while the snapshot was read.
        if (!isPendingOrder(p) || !this.items.includes(p)) continue;
        const accepted = options.changedFiles ? acceptProposal(p.preview, before, model, { comparison: shared, changedFiles: options.changedFiles }) : acceptProposal(p.preview, before, model, { comparison: shared });
        p.acceptance = { ...accepted.acceptance, at, model: modelStamp(model) };
        p.state = accepted.acceptance.verdict === "asPlanned" ? "accepted" : accepted.acceptance.verdict === "deviates" ? "deviates" : "ordered";
        p.changedAt = at;
        runs.push({ proposal: copy(p), comparison: accepted.comparison });
      }
    }
    if (runs.length > 0) {
      this.collect();
      this.write();
    }
    return { runs, missing: missing.sort((a, b) => a - b), reused };
  }

  /** Drops the oldest final proposals beyond `PROPOSALS_MAX`. */
  private prune(): void {
    while (this.items.length > PROPOSALS_MAX) {
      const final = this.items.findIndex((p) => !isOpen(p));
      if (final < 0) break;
      this.items.splice(final, 1);
    }
    // A proposal replaced (a twin) or dropped above is laid out no more.
    for (const id of this.settledOn.keys()) if (!this.items.some((p) => p.id === id)) this.settledOn.delete(id);
    this.collect();
  }

  /** Deletes snapshots that no open order needs any more, also those of proposals cleared from the list. */
  private collect(): void {
    if (!existsSync(this.snapshots)) return;
    // The orders another CodeCivitas made on this home need their snapshots too.
    this.fresh();
    const needed = new Set(this.items.filter(isPendingOrder).map((p) => p.order!.snapshot));
    const now = Date.now();
    for (const name of readdirSync(this.snapshots)) {
      const key = snapshotKeyOf(name);
      if (key === null || needed.has(key)) continue;
      // A young snapshot may belong to an order another CodeCivitas is making right now (written before the order is
      // in the file; `writeSnapshot` makes one it reuses young again): it waits for a later collection. One this store
      // wrote, untouched since, goes now, and one of its own that is no gzip any more (broken, it serves no order).
      try {
        const path = join(this.snapshots, name);
        const at = statSync(path).mtimeMs;
        const own = this.ownSnapshots.has(key) && (this.ownSnapshots.get(key) === at || !isGzip(path));
        if (!own && now - at < SNAPSHOT_GRACE_MS) continue;
      } catch {
        continue;
      }
      this.ownSnapshots.delete(key);
      deleteSnapshot(this.snapshots, key);
    }
  }

  /** Writes the proposals, merged first with what another CodeCivitas wrote since (`fresh`), under the file's lock. */
  private write(): void {
    this.file.locked(() => {
      this.fresh();
      const file: ProposalsFile = { schema: PROPOSALS_SCHEMA, solution: this.solution, nextId: this.nextId, proposals: this.items };
      // Written next to it, then renamed: a crash never leaves half a file.
      this.file.write(JSON.stringify(file) + "\n");
      this.synced = new Set(this.items.map((p) => p.id));
    });
  }
}

/** The proposals and the next number in the text of a proposals file; null when there is none or it is broken. */
function readProposals(text: string | null | undefined): { items: StoredProposal[]; nextId: number } | null {
  if (text === null || text === undefined) return null;
  try {
    const file = JSON.parse(text) as Partial<ProposalsFile>;
    const items: StoredProposal[] = [];
    for (const p of Array.isArray(file.proposals) ? file.proposals : []) {
      if (p && typeof p.id === "number" && isState(p.state) && p.proposal && Array.isArray(p.proposal.steps) && p.preview && Array.isArray(p.preview.steps) && p.previewOf) {
        if (p.order && (typeof p.order.text !== "string" || typeof p.order.snapshot !== "string")) continue;
        items.push(p);
      }
    }
    return { items, nextId: Math.max(typeof file.nextId === "number" ? file.nextId : 1, ...items.map((p) => p.id + 1)) };
  } catch {
    // A broken file shows as no proposals; the next change writes a fresh one.
    return null;
  }
}
