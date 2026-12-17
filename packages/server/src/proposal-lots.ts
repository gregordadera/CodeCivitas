/**
 * Where the buildings of a proposal would stand (ghosts for proposals), when no lot is free for them: the city after
 * the steps, laid out with the server's city plan, as the next analysis would lay it out.
 *
 * A move into a district without room for the footprint, or into a namespace that does not exist yet, is no reason to
 * invent a place at the edge: the layout makes room by itself. The district gets a strip in the south (or is laid out
 * again when it is full, rule 6), a new district takes free land in its city, and what is in the way gives way. This
 * module builds the model after the steps (`modelAfterSteps`), lays it out with the plan and the zoning the city was
 * laid out with (`buildCity`, like `ModelStore`), and reads the lots of the moved types and of the parts of a split from
 * it. The result is an estimate: the agent writes the code, and the next analysis may differ from these steps.
 *
 * The model after the steps keeps every type ID: a moved type keeps its ID under its new namespace and project. That is
 * what the server does with a real move as well: the comparison of the two analyses finds the new ID for the old one,
 * and `followPlan` renames the entry of the plan in place, under the old district; either way the layout finds the type
 * under another parent and gives it a new lot there, the old one becomes a brownfield. The zoning, keyed by type ID,
 * applies as it would after a sure match. Members and their relations, notes and analyses are left out: the layout
 * reads the number of members from the metrics, not from the list.
 *
 * Pure apart from the time it takes: the model, the plan and the zoning passed in are not changed.
 *
 * The same layout decides every lot of a proposal, not only those without a free lot: a free lot now is
 * not always the one the layout gives the building after the real change (measured up to 27 m beside it). It takes
 * 0.2 s at 2,000 types and 1.3 to 1.8 s at 100,000, so it runs in a worker thread (`layoutLots` here, run by the
 * model worker: `model-thread.ts` the thread, `ModelWorker` in `model-worker.ts` the main side): the preview comes at
 * once with the free lots, the lots of the layout follow, marked `settled`. This module imports nothing of the server
 * but `core`, so the thread can run it from the TypeScript source too.
 */

import {
  layoutModel,
  NodeKind,
  type CityPackage,
  type CityPlan,
  type LayoutZoning,
  type Model,
  type PreviewGround,
  type PreviewGroundChange,
  type PreviewLot,
  type PreviewRoomBuilding,
  type ProposalPreview,
  type TypeNode,
} from "@codecivitas/core";

/** How many groups `ProposalPreview.ground` lists at most. */
export const PREVIEW_GROUND_MAX = 100;

/** How many buildings that make room `ProposalPreview.ground.room` lists at most. */
export const PREVIEW_ROOM_MAX = 50;

/**
 * Without a worker, models with more types than this get no estimated lots: the layout of the city after the steps
 * then runs in the main thread and takes about 0.3 s at 20,000 types and 1.7 to 2 s at 100,000 (measured on the sample
 * models), on top of the preview itself. At 50,000 it stays under about a second. The worker has no such limit.
 */
export const ESTIMATE_TYPES_MAX = 50_000;

/** `ProposalStore.refresh` estimates lots for its drafts until this much time is spent; the rest keep free lots only. */
export const ESTIMATE_REFRESH_BUDGET_MS = 3_000;

/** The ID a part of a split gets in the model after the steps: the target's ID with a suffix no provider writes. */
export function splitPartId(target: string, part: number): string {
  return `${target}#split${part + 1}`;
}

/**
 * The model after the steps of a valid preview, as far as the layout reads it: moved types (and the types nested in
 * them) in their new namespace and project, renamed types under their new name, removed types gone, the parts of a
 * split as new types beside the target (which keeps the rest of its members), and member moves and removals in the
 * member counts. Type IDs stay; a part of a split gets `splitPartId`. Notes on a step change nothing. The model passed
 * in is not changed; the result shares every type that no step touches.
 */
export function modelAfterSteps(model: Model, preview: Pick<ProposalPreview, "steps">): Model {
  const byId = new Map(model.types.map((t) => [t.id, t]));
  const edited = new Map<string, TypeNode>();
  const edit = (id: string): TypeNode | undefined => {
    const done = edited.get(id);
    if (done) return done;
    const t = byId.get(id);
    if (!t) return undefined;
    const copy: TypeNode = { ...t, metrics: { ...t.metrics } };
    edited.set(id, copy);
    return copy;
  };
  const members = (id: string, delta: number) => {
    const t = edit(id);
    if (t) t.metrics.members = Math.max(0, (t.metrics.members ?? 0) + delta);
  };
  const removed = new Set<string>();
  const added: TypeNode[] = [];
  for (const s of preview.steps) {
    if (s.member) {
      if (s.op === "remove") members(s.target, -1);
      else if (s.op === "move" && s.toType) {
        members(s.target, -1);
        members(s.toType, 1);
      }
      continue;
    }
    if (s.op === "move") {
      for (const m of s.moved) {
        const t = edit(m.id);
        if (!t) continue;
        t.ns = s.toNamespace;
        t.project = s.toProject;
        if (m.id === s.target) t.qualifiedName = s.newQualifiedName;
      }
    } else if (s.op === "rename") {
      const t = edit(s.target);
      if (t) t.name = s.newName;
    } else if (s.op === "remove") {
      for (const r of s.removed) removed.add(r.id);
    } else if (s.op === "split") {
      const t = edit(s.target);
      if (!t) continue;
      // A part stands as a type of its own in the district of the outermost type, as the split would write it.
      let outer: TypeNode = t;
      for (let guard = 0; guard < 64 && outer.outer; guard++) outer = edited.get(outer.outer) ?? byId.get(outer.outer) ?? outer;
      let taken = 0;
      s.parts.forEach((part, k) => {
        taken += part.members.length;
        added.push({
          id: splitPartId(s.target, k),
          project: outer.project,
          ns: outer.ns,
          name: part.name,
          qualifiedName: outer.ns === "" ? part.name : `${outer.ns}.${part.name}`,
          kind: t.kind === "interface" || t.kind === "struct" || t.kind === "record" ? t.kind : "class",
          access: t.access,
          outer: null,
          generated: false,
          files: [],
          metrics: { loc: 1, members: part.members.length },
        });
      });
      t.metrics.members = Math.max(0, (t.metrics.members ?? 0) - taken);
    }
  }
  const types: TypeNode[] = [];
  for (const t of model.types) if (!removed.has(t.id)) types.push(edited.get(t.id) ?? t);
  types.push(...added);
  const edges = removed.size === 0 ? model.edges : model.edges.filter((e) => !removed.has(e.from) && !removed.has(e.to));
  // Only what the layout reads: no members, member relations, warnings or analyses (the lots do not depend on them).
  return { schema: model.schema, source: model.source, projects: model.projects, types, edges };
}

/** One building of a proposal that gets its lot from the layout after the steps. */
export interface LotAsk {
  /** Type ID in the model after the steps (the moved type, or `splitPartId`). */
  id: string;
  /** The district it should stand in (`~n:…`). */
  district: string;
}

/** One building of a proposal that needs a lot from the layout after the steps (`estimateLots`). */
export interface EstimateAsk extends LotAsk {
  put: (lot: PreviewLot) => void;
}

/** The groups of a city (land, regions, cities, districts) and their lots: what `ground` compares the layout with. */
export interface GroupBoxes {
  ids: string[];
  /** Four numbers per group: x, z, width, depth in world metres. */
  boxes: Float32Array;
}

export interface EstimateOptions {
  /** The zoning the city now shown was laid out with (`ZoningSnapshot.layout`). */
  zoning?: LayoutZoning | null;
  /** The city now shown, to tell which groups grow or give way (`ProposalPreview.ground`). Without it no `ground`. */
  city?: CityPackage | null;
}

export interface EstimateResult {
  /** How many of the asks got a lot. */
  placed: number;
  /** Milliseconds for building and laying out the model after the steps. */
  ms: number;
}

/**
 * A building of a target district that stands elsewhere in its building field after the steps (`layoutLots`): its lot
 * after the steps in world metres. Whether it really moves is told against the city now (`roomOf`): the layout does
 * not know where the field lies now.
 */
export interface RoomCandidate {
  id: string;
  name: string;
  district: string;
  x: number;
  z: number;
  w: number;
  d: number;
}

/** The lots of a layout after the steps (`layoutLots`): plain data, so it can come from a worker thread. */
export interface LotLayout {
  /**
   * One per ask, in order: its lot after the steps with `settled`, and `estimate` with the district when that district
   * grows, is new or is laid out again; null when the building did not land in its district.
   */
  lots: (PreviewLot | null)[];
  /** The groups whose lot changes, the target districts first (`ProposalPreview.ground`); null when none does. */
  ground: PreviewGroundChange | null;
  /**
   * Buildings of the target districts (not laid out again, not new) that the layout after the steps puts elsewhere in
   * their field: the candidates for buildings that make room (`roomOf`). Absent from older servers' workers.
   */
  room?: RoomCandidate[];
  /** Milliseconds for building and laying out the model after the steps. */
  ms: number;
}

type Box = [number, number, number, number];

function boxOf(lot: ArrayLike<number>, i: number): Box {
  return [lot[i * 4]!, lot[i * 4 + 1]!, lot[i * 4 + 2]!, lot[i * 4 + 3]!];
}

/** Rounded to centimetres: the city package holds 32-bit floats. */
const cm = (v: number) => Math.round(v * 100) / 100;
const sameBox = (a: Box, b: Box) => a.every((v, k) => Math.abs(v - b[k]!) < 0.01);

/** The groups of a city with their lots, in the order of the city. Cheap: one pass over the nodes. */
export function groupBoxesOf(city: CityPackage): GroupBoxes {
  const ids: string[] = [];
  const at: number[] = [];
  for (let i = 0; i < city.nodeCount; i++) {
    if (city.kind[i]! > NodeKind.District) continue;
    ids.push(city.strings[city.idRef[i]!]!);
    at.push(i);
  }
  const boxes = new Float32Array(at.length * 4);
  at.forEach((i, k) => boxes.set(city.lot.subarray(i * 4, i * 4 + 4), k * 4));
  return { ids, boxes };
}

/**
 * Lays out the city after the steps with `plan` and the zoning, as the next analysis would lay it out (the layout of
 * `buildCity`, the same call as `ModelStore`, without the data of the lenses: nobody looks at this city), and reads the
 * lot of every ask from it, marked `settled`. With `groups` (the groups of the city now shown), a lot whose district
 * grows, is new or is laid out again also carries `estimate` and the district after the steps, and `ground` lists
 * every group whose lot changes. `room` names the buildings of the target districts that stand elsewhere in their
 * field afterwards. Pure: `model`, `plan` and the zoning stay as they are; this is what the worker thread runs.
 */
export function layoutLots(
  preview: Pick<ProposalPreview, "steps">,
  model: Model,
  plan: CityPlan,
  asks: readonly LotAsk[],
  options: { zoning?: LayoutZoning | null; groups?: GroupBoxes | null; fold?: boolean } = {},
): LotLayout {
  const start = performance.now();
  const after = modelAfterSteps(model, preview);
  // Folded as the city shown (`LayoutOptions.fold`): its plan knows only the buildings of that state.
  const built = layoutModel(after, { plan, zoning: options.zoning ?? null, fold: options.fold === true });
  const ms = performance.now() - start;
  const city = built.city;
  const nodes = new Map<string, number>();
  for (let i = 0; i < city.nodeCount; i++) nodes.set(city.strings[city.idRef[i]!]!, i);
  const relaid = new Set(built.report.relaid);

  // Groups whose lot changes: grown, new, or giving way.
  const changed = new Map<string, PreviewGround>();
  if (options.groups) {
    const before = new Map<string, number>();
    options.groups.ids.forEach((id, k) => before.set(id, k));
    for (let i = 0; i < city.nodeCount; i++) {
      if (city.kind[i]! > NodeKind.District) continue;
      const id = city.strings[city.idRef[i]!]!;
      const now = boxOf(city.lot, i);
      const was = before.get(id);
      const from = was === undefined ? null : boxOf(options.groups.boxes, was);
      if (from && sameBox(now, from) && !relaid.has(id)) continue;
      const g: PreviewGround = { id, x: cm(now[0]), z: cm(now[1]), w: cm(now[2]), d: cm(now[3]) };
      if (from) g.from = { x: cm(from[0]), z: cm(from[1]), w: cm(from[2]), d: cm(from[3]) };
      if (relaid.has(id)) g.relaid = true;
      changed.set(id, g);
    }
  }

  const lots: (PreviewLot | null)[] = [];
  const targets: string[] = [];
  for (const a of asks) {
    const i = nodes.get(a.id);
    const p = i === undefined || city.kind[i] !== NodeKind.Building ? -1 : city.parent[i]!;
    if (i === undefined || p < 0 || city.strings[city.idRef[p]!] !== a.district) {
      lots.push(null);
      continue;
    }
    const [x, z, w, d] = boxOf(city.lot, i);
    const lot: PreviewLot = { x: cm(x), z: cm(z), w: cm(w), d: cm(d), settled: true };
    const g = changed.get(a.district);
    if (g) {
      lot.estimate = true;
      lot.district = g;
    }
    lots.push(lot);
    if (!targets.includes(a.district)) targets.push(a.district);
  }

  let ground: PreviewGroundChange | null = null;
  if (targets.length > 0 && changed.size > 0) {
    const first = targets.filter((id) => changed.has(id)).map((id) => changed.get(id)!);
    const rest = [...changed.values()].filter((g) => !targets.includes(g.id));
    ground = { estimate: true, groups: [...first, ...rest].slice(0, PREVIEW_GROUND_MAX), total: changed.size };
  }
  const room = roomCandidates(plan, built.plan, city, nodes, [...new Set(asks.map((a) => a.district))].filter((d) => !relaid.has(d)), new Set(asks.map((a) => a.id)));
  return { lots, ground, ...(room.length > 0 ? { room } : {}), ms };
}

/**
 * The buildings of these districts whose place in their building field differs between the plan now and the plan
 * after the steps, with their lot after the steps. The asks themselves are left out (they come or move), so are
 * buildings that leave the district. Plans keep buildings relative to the field of their district, so a district that
 * moves as a whole moves nobody here (`ground` says it); one whose field changes at its corner may list all its
 * buildings, and `roomOf` keeps only those that move in the world.
 */
function roomCandidates(before: CityPlan, after: CityPlan, city: CityPackage, nodes: ReadonlyMap<string, number>, districts: readonly string[], asks: ReadonlySet<string>): RoomCandidate[] {
  if (districts.length === 0) return [];
  const placesIn = (plan: CityPlan): Map<string, { district: string; x: number; z: number }> => {
    const at = new Map<number, string>();
    for (const d of districts) {
      const i = plan.ids.indexOf(d);
      if (i >= 0) at.set(i, d);
    }
    const out = new Map<string, { district: string; x: number; z: number }>();
    if (at.size === 0) return out;
    for (let j = 0; j < plan.ids.length; j++) {
      const district = at.get(plan.parents[j]!);
      if (district !== undefined) out.set(plan.ids[j]!, { district, x: plan.rects[j * 4]!, z: plan.rects[j * 4 + 1]! });
    }
    return out;
  };
  const now = placesIn(before);
  const out: RoomCandidate[] = [];
  for (const [id, next] of placesIn(after)) {
    const was = now.get(id);
    if (!was || asks.has(id) || was.district !== next.district) continue;
    if (Math.abs(was.x - next.x) < 0.01 && Math.abs(was.z - next.z) < 0.01) continue;
    const i = nodes.get(id);
    if (i === undefined || city.kind[i] !== NodeKind.Building) continue;
    const [x, z, w, d] = boxOf(city.lot, i);
    out.push({ id, name: city.strings[city.labelRef[i]!]!, district: next.district, x: cm(x), z: cm(z), w: cm(w), d: cm(d) });
  }
  return out;
}

/**
 * The buildings that make room (`ProposalPreview.ground.room`): the candidates of a layout after the steps that stand
 * elsewhere than in the city now, with their lot now and how far they move; at most `PREVIEW_ROOM_MAX`, and how many
 * there are in all.
 */
export function roomOf(candidates: readonly RoomCandidate[] | undefined, city: CityPackage): { room: PreviewRoomBuilding[]; total: number } {
  const room: PreviewRoomBuilding[] = [];
  let total = 0;
  if (!candidates || candidates.length === 0) return { room, total };
  const wanted = new Set(candidates.map((c) => c.id));
  const where = new Map<string, Box>();
  for (let i = 0; i < city.nodeCount && where.size < wanted.size; i++) {
    if (city.kind[i] !== NodeKind.Building) continue;
    const id = city.strings[city.idRef[i]!]!;
    if (wanted.has(id)) where.set(id, boxOf(city.lot, i));
  }
  for (const c of candidates) {
    const from = where.get(c.id);
    if (!from) continue;
    const distance = cm(Math.hypot(c.x + c.w / 2 - (from[0] + from[2] / 2), c.z + c.d / 2 - (from[1] + from[3] / 2)));
    if (distance < 0.01) continue;
    total++;
    if (room.length < PREVIEW_ROOM_MAX) room.push({ ...c, from: { x: cm(from[0]), z: cm(from[1]), w: cm(from[2]), d: cm(from[3]) }, distance });
  }
  return { room, total };
}

/**
 * Lays out the city after the steps with `plan` and gives each ask the lot its building gets there, marked as an
 * estimate (with the district's lot after the steps when that changed): the asks are buildings without a free lot.
 * An ask whose building does not land in its district gets nothing. With `options.city`, sets `preview.ground` to the
 * groups whose lot changes. Changes `preview` through the asks and `ground`; `model`, `plan` and the zoning stay as
 * they are. In the main thread; `ProposalStore` uses it only without a worker (`ModelWorker`).
 */
export function estimateLots(preview: ProposalPreview, model: Model, plan: CityPlan, asks: readonly EstimateAsk[], options: EstimateOptions = {}): EstimateResult {
  const laid = layoutLots(preview, model, plan, asks, { zoning: options.zoning ?? null, groups: options.city ? groupBoxesOf(options.city) : null, fold: options.city?.folded !== undefined });
  let placed = 0;
  asks.forEach((a, k) => {
    const lot = laid.lots[k];
    if (!lot) return;
    // No lot of the footprint is free in this district now: wherever the layout puts it, it is not free ground today.
    lot.estimate = true;
    a.put(lot);
    placed++;
  });
  const room = options.city && placed > 0 ? roomOf(laid.room, options.city) : { room: [], total: 0 };
  if (options.city && placed > 0 && (laid.ground || room.total > 0)) preview.ground = withRoom(laid.ground, room);
  return { placed, ms: laid.ms };
}

/** `ground` with the buildings that make room; with only those, a ground of no groups. */
export function withRoom(ground: PreviewGroundChange | null, room: { room: PreviewRoomBuilding[]; total: number }): PreviewGroundChange {
  const out: PreviewGroundChange = ground ? { ...ground } : { estimate: true, groups: [], total: 0 };
  if (room.total > 0) {
    out.room = room.room;
    out.roomTotal = room.total;
  }
  return out;
}
