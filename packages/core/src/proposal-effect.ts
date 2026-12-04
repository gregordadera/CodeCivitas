/**
 * What all steps of a proposal together change (preview, before and after): cycles that appear, dissolve or shrink,
 * relations against the layers that come or go, and project relations against the layering. It compares the model as
 * it is with the working copy after the last step, so a step that a later one takes back counts for nothing.
 *
 * Everything here is an estimate: every reference follows the change, the layering and the order of the layers
 * stay as they are today, and the next analysis has the last word. Nothing is claimed that is not known:
 *
 * - **A cycle is the relations that make it, not its names.** A cycle of before goes on in a cycle of after when the
 *   two share two members, or when one of its relations still lies between two members of that cycle (a namespace that
 *   was renamed by moving its types; a relation that went with a moved member). Only a cycle that goes on nowhere is
 *   `dissolved`.
 * - **Smaller** and **split** need every cycle it goes on in to have fewer members, all of them members it had, and to
 *   take in no other cycle. Anything else that is no growth is `changed`: it goes on, neither dissolved nor smaller.
 * - **Project cycles** count as dissolved or smaller only over all relations, also uncertain ones (the city shows
 *   those); as new or grown over certain ones, as the step previews do.
 * - **Types** are judged as the lens Architecture judges them: nested types with their outermost type, test projects
 *   and generated code apart. A type that moves keeps its relations, so its type cycles stay. A relation that goes with
 *   a member into a test or generated type leaves the cycle of before unjudged.
 * - **Member moves are counted again here**, from the member relations and where each member is after the last step,
 *   kind by kind: a relation of two types goes only when every one of its places went, and what no member makes
 *   (inheritance, a declaration) stays. The working copy of the steps follows the same rule (`proposal-member-shift.ts`),
 *   so the steps and this comparison agree on the state after the last step; its graphs are still not read for member
 *   moves, since the comparison also needs to know where each relation went, which only counting them again tells. A
 *   relation that went with a member counts once in its new place, as the lens counts one relation per pair of types
 *   and kind.
 * - **Where a relation went** decides what can be said about it: into a test or generated type, or between types of
 *   unknown layer, a cycle or a breach of today is not judged, also where that pair was related before.
 * - **Against the layers** follows the rule of the lens Architecture (`layerRuleOf`). The layer a type has after a move
 *   comes from its tag, from the layer rules of the model, from the project name, or from its names, as the provider
 *   and CodeCivitas give layers. Where it is not known, or the type moves into a test project, a breach of today is
 *   counted as `unjudged`, never as gone.
 * - What the preview does not follow is named in `gaps`: removed members keep their relations here, members without
 *   member relations cannot be followed, splits are not previewed.
 */

import { layerRuleOf } from "./lens-architecture.js";
import { componentLists, csrOf, stronglyConnected } from "./lens-graph.js";
import { layerByNames, layerLegendEntries, typeLayer, type CityClassEntry } from "./lens-layers.js";
import { matchLayerRule, projectNameLayers, readModelLayerRules, type LayerRule } from "./layer-rules.js";
import { normalizeEdgeKind } from "./model.js";
import type { Edge, Member, Model, Origin, TypeNode } from "./model.js";
import type { LayerStyle } from "./protocol.js";
import { compareStrings } from "./text.js";

/** How many entries a list carries at most; the counts count all. */
const LIST_MAX = 50;
/** Type pairs named per layer pair. */
const EXAMPLES_MAX = 3;

export type EffectCycleKind = "dissolved" | "smaller" | "split" | "changed" | "grown" | "new";
export type EffectCycleLevel = "project" | "district" | "type";

export interface EffectCycle {
  level: EffectCycleLevel;
  change: EffectCycleKind;
  /**
   * `dissolved`, `smaller`, `split`, `changed`: the cycle as it is now. `grown`, `new`: the cycle after the steps.
   * Project IDs, district IDs or type IDs with their labels, at most 50; `size` counts all.
   */
  members: { id: string; label: string }[];
  size: number;
  /** `smaller`, `split`: the sizes of the cycles it goes on in, largest first. */
  left?: number[];
  /** `changed`: the members of the cycle or cycles it goes on in, at most 50. */
  now?: { id: string; label: string }[];
}

/** Type relations against the layers from one layer to a higher one, as the steps change them. */
export interface LayerPairChange {
  /** The layer that depends, and the higher one it depends on. */
  from: string;
  to: string;
  /** Breaches of today that are none after the steps. */
  gone: number;
  /** Breaches after the steps that were none, or between other layers. */
  came: number;
  /** Breaches of today of which nothing can be said after the steps (layer not known, or into a test project). */
  unjudged: number;
  /** Type pairs that go or come, at most 3: `from` depends on `to`. */
  examples: { from: string; to: string; change: "gone" | "came" }[];
}

export interface LayerEffect {
  gone: number;
  came: number;
  unjudged: number;
  /** At most 50, most changed first. */
  pairs: LayerPairChange[];
  /** Relations of today that follow the layers and of which nothing can be said after the steps. */
  unknown: number;
  /** The layer direction judged with. */
  style: LayerStyle;
  /** A layer after a move is assumed from what its new neighbours have: the model carries no layer rules. */
  assumed?: true;
}

/** A relation between two projects that points against the layering (from a lower to a higher rank). */
export interface EffectFlow {
  change: "removed" | "smaller" | "new";
  from: string;
  to: string;
  fromLabel: string;
  toLabel: string;
  /** Type relations in it now and after the steps. */
  before: number;
  after: number;
  /**
   * `removed`: where some of these relations run after the steps when that is not downwards ("Billing → Messaging"). The
   * dependency is gone, what it stood for is not: whether it runs against the layering there is not known.
   */
  movedTo?: string[];
}

/**
 * What the comparison does not cover: `removedMember` (the relations a removed member makes stay in the estimate),
 * `memberRelations` (no member relations: a moved member takes nothing with it), `split` (not previewed),
 * `stillUsed` (it assumes the uses of what is removed are gone).
 */
export type EffectGap = "removedMember" | "memberRelations" | "split" | "stillUsed";

export interface ProposalEffect {
  /** Always: an estimate. */
  estimate: true;
  /** Dissolved first, then smaller, split, changed, grown, new; projects before districts before types. At most 50. */
  cycles: EffectCycle[];
  /** All changes by kind. */
  cycleCounts: Record<EffectCycleKind, number>;
  /** Absent when the model has no layers to judge. */
  layers?: LayerEffect;
  flow: EffectFlow[];
  gaps: EffectGap[];
  /** With `stillUsed`: removed types and members that something still uses. */
  stillUsed?: number;
  /** A step makes a cycle or a relation against the layering that is gone again after the last step. */
  passing?: true;
}

/** Relations between groups, as the preview keeps them (`LevelGraph`). */
export interface EffectGraph {
  readonly out: ReadonlyMap<number, ReadonlyMap<number, unknown>>;
  /** Steps that changed which relations there are; 0 on a graph no step changed. */
  readonly version: number;
  readonly cached: { version: number; comp: Int32Array } | null;
  components(nodeCount: number, skip: Set<number>, extra: Map<number, number[]>): Int32Array;
}

/** The model as read before any step; the same object for every preview of a model. */
export interface EffectBase {
  readonly model: Model;
  readonly n: number;
  readonly ids: readonly string[];
  readonly qualified: readonly string[];
  readonly outer: Int32Array;
  readonly root: Int32Array;
  readonly children: readonly (readonly number[])[];
  readonly inTest: Uint8Array;
  /** Rows of project and district per type before any step. */
  readonly projectRow: Int32Array;
  readonly districtRow: Int32Array;
  readonly ns: readonly string[];
  readonly districtCount: number;
  readonly projectCount: number;
  readonly projectName: readonly string[];
  readonly projectTest: Uint8Array;
  readonly projectId: (p: number) => string;
  readonly edgeCount: number;
  readonly eFrom: Int32Array;
  readonly eTo: Int32Array;
  /** Places per edge. */
  readonly eCount: Float64Array;
  readonly eUncertain: Uint8Array;
  readonly eKind: readonly string[];
  /** The type row by type ID. */
  readonly index: ReadonlyMap<string, number>;
  /** Members and their relations (`memberEdges`); built when first read. */
  readonly members: {
    readonly byId: ReadonlyMap<string, Member>;
    of(typeId: string): readonly Member[];
    callees(memberId: string): readonly Edge[];
    callers(memberId: string): readonly Edge[];
  };
  /** Edges of the model out of and into a type (indices). */
  readonly edgesOut: (v: number) => ArrayLike<number> & Iterable<number>;
  readonly edgesIn: (v: number) => ArrayLike<number> & Iterable<number>;
  /** Relations between districts (all edges) and projects (certain ones) before any step. */
  readonly districts: EffectGraph;
  readonly projects: EffectGraph;
  readonly rank: Int32Array;
  /** Direction of the project relations as the city ranks them (`dependencyRank`), keyed `from * projectCount + to`. */
  readonly flow: ReadonlyMap<number, "down" | "against" | "cycle">;
}

/** The working copy after the last step. */
export interface EffectAfter {
  /** Types a step moved or removed, each once. Every other type stands where it stood. */
  readonly touched: Iterable<number>;
  readonly removed: Uint8Array;
  readonly district: (i: number) => number;
  readonly project: (i: number) => number;
  readonly ns: readonly string[];
  readonly districts: EffectGraph;
  readonly projects: EffectGraph;
  readonly districtCount: number;
  readonly districtId: (d: number) => string;
  readonly districtLabel: (d: number) => string;
  /** Members a step moved: the type row each is in after the last step. */
  readonly movedMembers: ReadonlyMap<string, number>;
}

/** A relation between types after the steps. */
interface Relation {
  from: number;
  to: number;
  uncertain: boolean;
  /** The edge of the model it was, or -1 for one a step made. */
  was: number;
}

const NOTHING = new Set<number>();
const NO_EXTRA = new Map<number, number[]>();

// ---------------------------------------------------------------------------------------------
// What is read from a model once, for every preview of it

interface LayerFacts {
  entries: CityClassEntry[];
  entryOf: Map<string, number>;
  rules: LayerRule[] | null;
  nameLayers: Map<string, string | null>;
  /** Per type: legend entry (-1: not judged) and how sure it is (0 certain, 1 derived, 2 from names). */
  at: Int16Array;
  sure: Uint8Array;
  types: TypeNode[];
  /** Built on first use: the one layer of a project or district whose layers all agree. */
  only: { project: (string | null)[]; district: (string | null)[] } | null;
}

interface CycleSide {
  component: Int32Array;
  /** Members of each cycle (two or more). */
  cycles: number[][];
  /** Per node: index into `cycles`, -1 for none. */
  cycleOf: Int32Array;
}

function sideOf(component: Int32Array): CycleSide {
  let count = 0;
  for (const c of component) if (c >= count) count = c + 1;
  const cycles = componentLists(component, count);
  const cycleOf = new Int32Array(component.length).fill(-1);
  cycles.forEach((members, k) => {
    for (const v of members) cycleOf[v] = k;
  });
  return { component, cycles, cycleOf };
}

interface Cache {
  districtPairs?: Map<number, number>;
  certainPairs?: Map<number, number>;
  districts?: CycleSide;
  projectsCertain?: CycleSide;
  projectsAll?: CycleSide;
  pairs?: Map<number, number>;
  types?: CycleSide;
  codeRoots?: Uint8Array;
  layers?: LayerFacts | null;
}

const caches = new WeakMap<EffectBase, Cache>();

/** The components of a graph as it is now, kept from the last step where that still holds. */
const componentsNow = (g: EffectGraph, nodeCount: number): Int32Array =>
  g.cached && g.cached.version === g.version && g.cached.comp.length === nodeCount ? g.cached.comp : g.components(nodeCount, NOTHING, NO_EXTRA);

/** All relations between projects, uncertain ones too, keyed `from * projectCount + to`: number of type relations. */
function projectPairs(base: EffectBase, certainOnly = false): Map<number, number> {
  const out = new Map<number, number>();
  const n = base.projectCount;
  for (let e = 0; e < base.edgeCount; e++) {
    if (certainOnly && base.eUncertain[e]) continue;
    const a = base.projectRow[base.eFrom[e]!]!;
    const b = base.projectRow[base.eTo[e]!]!;
    if (a !== b) out.set(a * n + b, (out.get(a * n + b) ?? 0) + 1);
  }
  return out;
}

/** Cycles over pairs keyed `from * width + to`, those with a count above zero. */
function pairComponents(n: number, pairs: ReadonlyMap<number, number>, width = n): Int32Array {
  const from: number[] = [];
  const to: number[] = [];
  for (const [k, count] of pairs) {
    if (count <= 0) continue;
    from.push(Math.floor(k / width));
    to.push(k % width);
  }
  return stronglyConnected(csrOf(n, from, to, from)).component;
}

/** The types the type cycles are looked for among: outermost ones outside test projects and generated code. */
function codeRoots(base: EffectBase): Uint8Array {
  const generated = new Set<string>();
  for (const t of base.model.types) if (t.generated) generated.add(t.id);
  const out = new Uint8Array(base.n);
  for (let i = 0; i < base.n; i++) if (base.root[i] === i && !base.inTest[i] && !generated.has(base.ids[i]!)) out[i] = 1;
  return out;
}

/** Cycles of types over the whole model, with the edges of `after` when given. */
function typeComponents(base: EffectBase, active: Uint8Array, after?: { removed: Uint8Array; dropped: ReadonlySet<number>; made: readonly { from: number; to: number }[] }): Int32Array {
  const max = base.edgeCount + (after?.made.length ?? 0);
  const from = new Uint32Array(max);
  const to = new Uint32Array(max);
  let k = 0;
  const add = (x: number, y: number) => {
    const a = base.root[x]!;
    const b = base.root[y]!;
    if (a === b || !active[a] || !active[b]) return;
    from[k] = a;
    to[k++] = b;
  };
  for (let e = 0; e < base.edgeCount; e++) {
    const x = base.eFrom[e]!;
    const y = base.eTo[e]!;
    if (after && (after.removed[x] || after.removed[y] || after.dropped.has(e))) continue;
    add(x, y);
  }
  for (const m of after?.made ?? []) if (!after!.removed[m.from] && !after!.removed[m.to]) add(m.from, m.to);
  return stronglyConnected(csrOf(base.n, from, to, from, k), active).component;
}

// ---------------------------------------------------------------------------------------------
// Comparing cycles

interface Found {
  change: EffectCycleKind;
  members: number[];
  left?: number[];
  now?: number[];
}

const sameNodes = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * The cycles of before against those of after. `carried` yields the pairs (cycle of before, cycle of after) that one
 * relation of before links; two shared members link as well.
 */
function compareCycles(before: CycleSide, after: CycleSide, carried: Iterable<readonly [number, number]> = []): { gone: Found[]; came: Found[] } {
  const forward = before.cycles.map(() => new Set<number>());
  const backward = after.cycles.map(() => new Set<number>());
  const link = (c: number, d: number) => {
    forward[c]!.add(d);
    backward[d]!.add(c);
  };
  before.cycles.forEach((members, c) => {
    const shared = new Map<number, number>();
    for (const v of members) {
      const d = v < after.cycleOf.length ? after.cycleOf[v]! : -1;
      if (d < 0) continue;
      const count = (shared.get(d) ?? 0) + 1;
      shared.set(d, count);
      if (count === 2) link(c, d);
    }
  });
  for (const [c, d] of carried) link(c, d);
  const gone: Found[] = [];
  before.cycles.forEach((members, c) => {
    const successors = [...forward[c]!];
    const into = successors.map((d) => after.cycles[d]!);
    if (into.length === 0) {
      gone.push({ change: "dissolved", members });
      return;
    }
    if (into.length === 1 && sameNodes(into[0]!, members)) return;
    const had = new Set(members);
    // Smaller only when nothing but its own members is left in what it goes on in.
    const shrinks = successors.every((d) => {
      const left = after.cycles[d]!;
      return backward[d]!.size === 1 && left.length < members.length && left.every((v) => had.has(v));
    });
    if (shrinks) gone.push({ change: into.length > 1 ? "split" : "smaller", members, left: into.map((x) => x.length).sort((a, b) => b - a) });
    // A larger cycle is reported from the other side; anything else goes on, neither dissolved nor smaller.
    else if (into.every((x) => x.length <= members.length)) gone.push({ change: "changed", members, now: into.flat() });
  });
  const came: Found[] = [];
  after.cycles.forEach((members, d) => {
    const from = [...backward[d]!].map((c) => before.cycles[c]!);
    if (from.length === 0) came.push({ change: "new", members });
    else if (members.length > Math.max(...from.map((x) => x.length))) came.push({ change: "grown", members });
  });
  return { gone, came };
}

/**
 * For each relation of a cycle of before that still lies in a cycle of after: the two cycles. Only relations of types
 * a step touched need to be looked at: any other relation links two groups that both cycles share.
 */
function* carriedEdges(base: EffectBase, where: Iterable<{ was: number; from: number; to: number }>, certainOnly: boolean, before: CycleSide, beforeGroup: (i: number) => number, afterSide: CycleSide, afterGroup: (i: number) => number): Generator<readonly [number, number]> {
  for (const r of where) {
    if (certainOnly && base.eUncertain[r.was]) continue;
    const was = beforeGroup(base.eFrom[r.was]!);
    const other = beforeGroup(base.eTo[r.was]!);
    const c = before.cycleOf[was]!;
    if (was === other || c < 0 || c !== before.cycleOf[other]) continue;
    const a = afterGroup(r.from);
    const b = afterGroup(r.to);
    if (a === b) continue;
    const d = afterSide.cycleOf[a]!;
    if (d >= 0 && d === afterSide.cycleOf[b]) yield [c, d];
  }
}

/** What the member moves of all steps do to the relations between types. */
interface MemberShift {
  /** Relations of the model (edge indexes) that lose places or gain some. */
  affected: Set<number>;
  /** Those of which nothing is left. */
  ends: Set<number>;
  /** Certainty of those that stay, where it differs. */
  uncertain: Map<number, boolean>;
  /** Relations no relation of the model stands for. */
  made: { from: number; to: number; kind: string; uncertain: boolean }[];
  /** Per edge: the pairs of types its places went to (a pair of one type with itself is left out). */
  went: Map<number, [number, number][]>;
}

const STILL: MemberShift = { affected: new Set(), ends: new Set(), uncertain: new Map(), made: [], went: new Map() };

/**
 * The member moves, counted from where every member is in the end: per pair of types and kind, how many places leave
 * and arrive. A member moved away and back again changes nothing.
 */
function memberShift(base: EffectBase, after: EffectAfter): MemberShift {
  if (after.movedMembers.size === 0) return STILL;
  const mi = base.members;
  const rowNow = (m: Member) => after.movedMembers.get(m.id) ?? base.index.get(m.type);
  interface Count {
    a: number;
    b: number;
    kind: string;
    out: number;
    in: number;
    inCertain: number;
    to: Map<string, [number, number]>;
  }
  const counts = new Map<string, Count>();
  const at = (a: number, b: number, kind: string): Count => {
    const key = `${a}:${b}:${kind}`;
    let c = counts.get(key);
    if (!c) counts.set(key, (c = { a, b, kind, out: 0, in: 0, inCertain: 0, to: new Map() }));
    return c;
  };
  /** Member relations of the moved members, each once. */
  const relations = new Set<Edge>();
  for (const id of after.movedMembers.keys()) {
    for (const e of mi.callees(id)) relations.add(e);
    for (const e of mi.callers(id)) relations.add(e);
  }
  for (const e of relations) {
    const x = mi.byId.get(e.from);
    const y = mi.byId.get(e.to);
    if (!x || !y) continue;
    const a = base.index.get(x.type);
    const b = base.index.get(y.type);
    const a2 = rowNow(x);
    const b2 = rowNow(y);
    if (a === undefined || b === undefined || a2 === undefined || b2 === undefined || (a === a2 && b === b2)) continue;
    const places = Math.max(1, e.count || 1);
    const kind = normalizeEdgeKind(e.kind);
    if (a !== b) {
      const c = at(a, b, kind);
      c.out += places;
      if (a2 !== b2) c.to.set(`${a2}:${b2}`, [a2, b2]);
    }
    if (a2 !== b2) {
      const c = at(a2, b2, kind);
      c.in += places;
      if (!e.uncertain) c.inCertain += places;
    }
  }

  const shift: MemberShift = { affected: new Set(), ends: new Set(), uncertain: new Map(), made: [], went: new Map() };
  /** Certain places of the member relations of a → b that stay, and all of them. */
  const staying = (a: number, b: number, kind: string): { all: number; certain: number } => {
    const out = { all: 0, certain: 0 };
    for (const m of mi.of(base.ids[a]!)) {
      for (const e of mi.callees(m.id)) {
        const y = mi.byId.get(e.to);
        if (!y || base.index.get(y.type) !== b || normalizeEdgeKind(e.kind) !== kind || rowNow(m) !== a || rowNow(y) !== b) continue;
        const places = Math.max(1, e.count || 1);
        out.all += places;
        if (!e.uncertain) out.certain += places;
      }
    }
    return out;
  };
  for (const c of counts.values()) {
    const edges: number[] = [];
    let places = 0;
    for (const e of base.edgesOut(c.a)) {
      if (base.eTo[e] !== c.b || base.eKind[e] !== c.kind) continue;
      edges.push(e);
      places += base.eCount[e]!;
    }
    if (edges.length === 0) {
      if (c.in > 0) shift.made.push({ from: c.a, to: c.b, kind: c.kind, uncertain: c.inCertain === 0 });
      continue;
    }
    // More places of members than of the types: the data do not add up, so nothing of this relation is taken away.
    const left = c.out > places ? places : places - c.out;
    const nothing = left === 0 && c.in === 0;
    let certain = c.inCertain > 0;
    if (!certain && left > 0 && edges.some((e) => !base.eUncertain[e])) {
      // Certain when a certain member relation stays, or a place no member makes.
      const stay = staying(c.a, c.b, c.kind);
      certain = c.out === 0 || stay.certain > 0 || left > stay.all;
    }
    for (const e of edges) {
      shift.affected.add(e);
      if (c.to.size > 0) shift.went.set(e, [...c.to.values()]);
      if (nothing) shift.ends.add(e);
      else if (certain === (base.eUncertain[e] === 1)) shift.uncertain.set(e, !certain);
    }
  }
  return shift;
}

interface Relations {
  /** The relations after the steps that may differ from before. */
  changed: Relation[];
  /** Relations of before that are no more. */
  ended: number[];
  /** Edges of the model that no longer join the two types they joined. */
  dropped: Set<number>;
}

/**
 * The relations after the steps that may differ from before: those of `delta` that are still there, and those the
 * member moves made. A relation that went with a member to a pair of types without one of its kind is that relation in
 * its new place.
 */
function relationsAfter(base: EffectBase, after: EffectAfter, delta: Iterable<number>, shift: MemberShift): Relations {
  const changed: Relation[] = [];
  const ended: number[] = [];
  const dropped = new Set<number>();
  const free = new Map<string, MemberShift["made"][number]>();
  for (const m of shift.made) if (!after.removed[m.from] && !after.removed[m.to]) free.set(`${m.from}:${m.to}:${m.kind}`, m);
  for (const e of delta) {
    const a = base.eFrom[e]!;
    const b = base.eTo[e]!;
    if (shift.ends.has(e)) {
      dropped.add(e);
      let here: MemberShift["made"][number] | undefined;
      for (const [x, y] of shift.went.get(e) ?? []) {
        const key = `${x}:${y}:${base.eKind[e]}`;
        here = free.get(key);
        if (!here) continue;
        free.delete(key);
        break;
      }
      if (here) changed.push({ from: here.from, to: here.to, uncertain: here.uncertain, was: e });
      else ended.push(e);
    } else if (after.removed[a] || after.removed[b]) ended.push(e);
    else changed.push({ from: a, to: b, uncertain: shift.uncertain.get(e) ?? base.eUncertain[e] === 1, was: e });
  }
  for (const m of free.values()) changed.push({ from: m.from, to: m.to, uncertain: m.uncertain, was: -1 });
  return { changed, ended, dropped };
}

/** Where relations of the model lie after the steps: in place, or where member moves took places of them. */
function* links(base: EffectBase, relations: Relations, shift: MemberShift, after: EffectAfter): Generator<{ was: number; from: number; to: number }> {
  for (const r of relations.changed) if (r.was >= 0) yield { was: r.was, from: r.from, to: r.to };
  for (const [e, targets] of shift.went) {
    for (const [from, to] of targets) if (!after.removed[from] && !after.removed[to]) yield { was: e, from, to };
  }
}

// ---------------------------------------------------------------------------------------------
// Layers

function layerFacts(base: EffectBase, cache: Cache): LayerFacts | null {
  if (cache.layers !== undefined) return cache.layers;
  const model = base.model;
  const typeById = new Map<string, TypeNode>();
  for (const t of model.types) if (!typeById.has(t.id)) typeById.set(t.id, t);
  const types = base.ids.map((id) => typeById.get(id)!);
  const projects = new Map(model.projects.map((p) => [p.id, p]));
  const nameRule = new Map<string, string | null>();
  const values: (readonly [string, Origin, boolean] | null)[] = new Array(base.n).fill(null);
  const items: { value: string; origin: Origin; byNames: boolean; rank: number }[] = [];
  for (let i = 0; i < base.n; i++) {
    if (base.inTest[i]) continue;
    const v = typeLayer(types[i]!, projects.get(types[i]!.project), nameRule);
    if (!v) continue;
    values[i] = v;
    items.push({ value: v[0], origin: v[1], byNames: v[2], rank: base.rank[base.projectRow[i]!]! });
  }
  const { entries, entryOf } = layerLegendEntries(model, items);
  if (entries.length === 0) return (cache.layers = null);
  const at = new Int16Array(base.n).fill(-1);
  const sure = new Uint8Array(base.n);
  for (let i = 0; i < base.n; i++) {
    const v = values[i];
    if (!v) continue;
    const entry = entryOf.get(v[0])!;
    if (entries[entry]!.other) continue;
    at[i] = entry;
    sure[i] = sureOf(v[1], v[2]);
  }
  const rules = readModelLayerRules(model)?.rules ?? null;
  return (cache.layers = { entries, entryOf, rules, nameLayers: projectNameLayers(model), at, sure, types, only: null });
}

const sureOf = (origin: Origin, byNames: boolean): number => (origin === "fact" || origin === "explicit" ? 0 : byNames ? 2 : 1);

/** The one value all given types of a project or district have that no tag gave; null when they differ or have none. */
function onlyValues(base: EffectBase, facts: LayerFacts): { project: (string | null)[]; district: (string | null)[] } {
  if (facts.only) return facts.only;
  const project: (string | null | undefined)[] = new Array(base.projectCount);
  const district: (string | null | undefined)[] = new Array(base.districtCount);
  const take = (list: (string | null | undefined)[], k: number, value: string) => {
    if (list[k] === undefined) list[k] = value;
    else if (list[k] !== value) list[k] = null;
  };
  for (let i = 0; i < base.n; i++) {
    const t = facts.types[i]!;
    if (base.inTest[i] || facts.at[i]! < 0 || t.layer?.source === "explicit" || t.layer?.source === "inferred") continue;
    const value = facts.entries[facts.at[i]!]!.value;
    take(project, base.projectRow[i]!, value);
    take(district, base.districtRow[i]!, value);
  }
  return (facts.only = { project: Array.from(project, (v) => v ?? null), district: Array.from(district, (v) => v ?? null) });
}

interface LayerAfter {
  at: number;
  sure: number;
  assumed: boolean;
}

/** The layer of type i after the steps, or null when it is not judged or not known then. */
function layerAfter(base: EffectBase, after: EffectAfter, facts: LayerFacts, i: number): LayerAfter | null {
  const p = after.project(i);
  if (base.projectTest[p]) return null;
  const stayed = p === base.projectRow[i] && after.district(i) === base.districtRow[i];
  if (stayed) return facts.at[i]! < 0 ? null : { at: facts.at[i]!, sure: facts.sure[i]!, assumed: false };
  const t = facts.types[i]!;
  const judged = (value: string | null | undefined, sure: number, assumed = false): LayerAfter | null => {
    const at = value === null || value === undefined ? undefined : facts.entryOf.get(value);
    return at === undefined || facts.entries[at]!.other ? null : { at, sure, assumed };
  };
  const given = typeof t.layer?.value === "string" && t.layer.value.trim() !== "" ? t.layer : null;
  // A tag on the code goes with it.
  if (given && (given.source === "explicit" || given.source === "fact")) return judged(given.value, 0);
  // The namespace of a nested type is that of its outer type.
  const ns = after.ns[base.root[i]!]!;
  const project = base.model.projects.find((x) => x.id === base.projectId(p));
  if (facts.rules) {
    const rule = matchLayerRule(facts.rules, ns, base.projectName[p]);
    if (rule >= 0) return judged(facts.rules[rule]!.layer, 1);
    const byProject = facts.nameLayers.get(base.projectId(p));
    if (byProject) return judged(byProject, 1);
  }
  // A layer read from the code itself (its role) goes with it.
  if (given?.source === "inferred") return judged(given.value, 1);
  if (!given) return judged(project ? layerByNames(project.name, project.folder, ns) : null, 2);
  if (facts.rules) return null;
  // A layer the provider derived by rules the model does not carry: that of the new neighbours, where they agree.
  const only = onlyValues(base, facts);
  const d = after.district(i);
  return judged(only.project[p] ?? (d < base.districtCount ? only.district[d] : null), 1, true);
}

/**
 * Does a relation from project a to b run along the reference, as the city would say? A relation of today keeps the
 * direction of today's ranking. A new one runs against it from a lower to a higher rank, as the step previews say, and
 * between two projects of one rank only when it closes a cycle (`cycle`: per project after the steps).
 */
const followsReference = (base: EffectBase, a: number, b: number, cycle: Int32Array): boolean => {
  const flow = base.flow.get(a * base.projectCount + b);
  if (flow !== undefined) return flow === "down";
  return base.rank[a]! > base.rank[b]! || (base.rank[a] === base.rank[b] && (cycle[a]! < 0 || cycle[a] !== cycle[b]));
};

function layerEffect(base: EffectBase, after: EffectAfter, facts: LayerFacts, style: LayerStyle, relations: Relations, went: MemberShift["went"], active: () => Uint8Array, cycle: Int32Array): LayerEffect {
  const rule = layerRuleOf(facts.entries, style);
  const pairs = new Map<number, LayerPairChange>();
  const out: LayerEffect = { gone: 0, came: 0, unjudged: 0, unknown: 0, pairs: [], style };
  const pair = (from: number, to: number) => {
    const k = from * 64 + to;
    let p = pairs.get(k);
    if (!p) pairs.set(k, (p = { from: facts.entries[from]!.value, to: facts.entries[to]!.value, gone: 0, came: 0, unjudged: 0, examples: [] }));
    return p;
  };
  const example = (p: LayerPairChange, a: number, b: number, change: "gone" | "came") => {
    if (p.examples.filter((x) => x.change === change).length < EXAMPLES_MAX) p.examples.push({ from: base.qualified[a]!, to: base.qualified[b]!, change });
  };
  const judge = (la: number, lb: number, sa: number, sb: number, pa: number, pb: number, da: number, db: number) =>
    rule.judge(la, lb, pa !== pb && followsReference(base, pa, pb, cycle), pa === pb && da === db && Math.max(sa, sb) > 0);

  /** `was`: the edge of the model, -1 for a new relation; `now`: its types after the steps, null when it is gone. */
  const one = (was: number, now: { from: number; to: number } | null) => {
    let breach: { from: number; to: number } | null = null;
    let judged = false;
    if (was >= 0) {
      const a = base.eFrom[was]!;
      const b = base.eTo[was]!;
      const la = facts.at[a]!;
      const lb = facts.at[b]!;
      judged = la >= 0 && lb >= 0;
      if (judged && judge(la, lb, facts.sure[a]!, facts.sure[b]!, base.projectRow[a]!, base.projectRow[b]!, base.districtRow[a]!, base.districtRow[b]!) === "breach") breach = { from: la, to: lb };
    }
    let next: { from: number; to: number } | null = null;
    let unknown = false;
    if (now) {
      const x = layerAfter(base, after, facts, now.from);
      const y = layerAfter(base, after, facts, now.to);
      if (!x || !y) unknown = true;
      else {
        const verdict = judge(x.at, y.at, x.sure, y.sure, after.project(now.from), after.project(now.to), after.district(now.from), after.district(now.to));
        if (verdict === "breach") next = { from: x.at, to: y.at };
        // In one namespace with layers that are only derived the lens is not sure: neither a breach nor gone.
        else if (verdict === "unsure") unknown = true;
        if ((x.assumed || y.assumed) && (breach || next)) out.assumed = true;
      }
    }
    // Places of it went where nothing can be said: also when the pair there was related before.
    if (!now && breach) unknown = (went.get(was) ?? []).some(([x, y]) => !after.removed[x] && !after.removed[y] && (!active()[base.root[x]!] || !active()[base.root[y]!] || !layerAfter(base, after, facts, x) || !layerAfter(base, after, facts, y)));
    if (unknown) {
      if (breach) {
        pair(breach.from, breach.to).unjudged++;
        out.unjudged++;
      } else if (judged) out.unknown++;
      return;
    }
    if (breach && next && breach.from === next.from && breach.to === next.to) return;
    if (breach) {
      const p = pair(breach.from, breach.to);
      p.gone++;
      out.gone++;
      example(p, base.eFrom[was]!, base.eTo[was]!, "gone");
    }
    if (next) {
      const p = pair(next.from, next.to);
      p.came++;
      out.came++;
      example(p, now!.from, now!.to, "came");
    }
  };
  for (const r of relations.changed) one(r.was, r);
  for (const e of relations.ended) one(e, null);
  out.pairs = [...pairs.values()].sort((x, y) => y.gone + y.came - (x.gone + x.came) || y.unjudged - x.unjudged || compareStrings(x.from, y.from) || compareStrings(x.to, y.to)).slice(0, LIST_MAX);
  return out;
}

// ---------------------------------------------------------------------------------------------
// Entry point

const KIND_ORDER: readonly EffectCycleKind[] = ["dissolved", "smaller", "split", "changed", "grown", "new"];
const LEVEL_ORDER: readonly EffectCycleLevel[] = ["project", "district", "type"];

export interface EffectResult {
  effect: Omit<ProposalEffect, "gaps" | "stillUsed" | "passing">;
  /** Is a cycle a step reported (`level`, group IDs) still inside one cycle after the last step? */
  stillCycle(level: "district" | "project", ids: readonly string[]): boolean;
  /** Does a project still depend on another (certain relations) after the last step? */
  stillDepends(from: string, to: string): boolean;
}

/** Compares the model before any step with the working copy after the last one. */
export function proposalEffectOf(base: EffectBase, after: EffectAfter, layerStyle: LayerStyle = "auto"): EffectResult {
  let cache = caches.get(base);
  if (!cache) caches.set(base, (cache = {}));
  const shift = memberShift(base, after);
  const byMembers = after.movedMembers.size > 0;

  // The edges of the model a step may have changed: those of types that moved or went, and those of moved members.
  const delta = new Set<number>(shift.affected);
  let anyRemoved = false;
  for (const i of after.touched) {
    if (after.removed[i]) anyRemoved = true;
    // A type moved away and back again stands where it stood: nothing of it changed.
    else if (after.district(i) === base.districtRow[i] && after.project(i) === base.projectRow[i]) continue;
    for (const e of base.edgesOut(i)) delta.add(e);
    for (const e of base.edgesIn(i)) delta.add(e);
  }

  const relations = relationsAfter(base, after, delta, shift);
  const { dropped } = relations;
  const where = () => links(base, relations, shift, after);
  const cycles: { level: EffectCycleLevel; found: Found }[] = [];
  const push = (level: EffectCycleLevel, found: Found[]) => {
    for (const f of found) cycles.push({ level, found: f });
  };

  // --- districts -------------------------------------------------------------------------------------------
  const districtsBefore = (cache.districts ??= sideOf(base.districts.components(base.districtCount, NOTHING, NO_EXTRA)));
  // A graph whose relations no step changed has the cycles it had. After member moves the graphs of the working copy
  // are not read: the relations are counted again here.
  let districtsAfter = districtsBefore;
  if (byMembers) {
    // Keyed apart from the number of districts, which a step can raise.
    const width = base.districtCount + base.n;
    const add = (pairs: Map<number, number>, a: number, b: number, by: number) => {
      if (a !== b) pairs.set(a * width + b, (pairs.get(a * width + b) ?? 0) + by);
    };
    if (!cache.districtPairs) {
      cache.districtPairs = new Map();
      for (let e = 0; e < base.edgeCount; e++) add(cache.districtPairs, base.districtRow[base.eFrom[e]!]!, base.districtRow[base.eTo[e]!]!, 1);
    }
    const pairs = new Map(cache.districtPairs);
    for (const e of delta) add(pairs, base.districtRow[base.eFrom[e]!]!, base.districtRow[base.eTo[e]!]!, -1);
    for (const r of relations.changed) add(pairs, after.district(r.from), after.district(r.to), 1);
    districtsAfter = sideOf(pairComponents(after.districtCount, pairs, width));
  } else if (after.districts.version !== 0) districtsAfter = sideOf(componentsNow(after.districts, after.districtCount));
  if (districtsAfter !== districtsBefore) {
    const districts = compareCycles(districtsBefore, districtsAfter, carriedEdges(base, where(), false, districtsBefore, (i) => base.districtRow[i]!, districtsAfter, after.district));
    push("district", [...districts.gone, ...districts.came]);
  }

  // --- projects: gone and smaller over all relations, new and grown over certain ones -------------------------
  const pairsBefore = (cache.pairs ??= projectPairs(base));
  const pairsAfter = new Map(pairsBefore);
  const pc = base.projectCount;
  const bump = (a: number, b: number, by: number) => {
    if (a !== b) pairsAfter.set(a * pc + b, (pairsAfter.get(a * pc + b) ?? 0) + by);
  };
  for (const e of delta) bump(base.projectRow[base.eFrom[e]!]!, base.projectRow[base.eTo[e]!]!, -1);
  for (const r of relations.changed) bump(after.project(r.from), after.project(r.to), 1);

  const baseProject = (i: number) => base.projectRow[i]!;
  const allBefore = (cache.projectsAll ??= sideOf(pairComponents(pc, pairsBefore)));
  const allAfter = sideOf(pairComponents(pc, pairsAfter));
  const lost = compareCycles(allBefore, allAfter, carriedEdges(base, where(), false, allBefore, baseProject, allAfter, after.project)).gone;
  const certainBefore = (cache.projectsCertain ??= sideOf(base.projects.components(pc, NOTHING, NO_EXTRA)));
  // Projects that depend on one another over certain relations after the steps.
  let certainPairs: Map<number, number> | null = null;
  if (byMembers) {
    const pairs = (certainPairs = new Map(cache.certainPairs ??= projectPairs(base, true)));
    const add = (a: number, b: number, by: number) => {
      if (a !== b) pairs.set(a * pc + b, (pairs.get(a * pc + b) ?? 0) + by);
    };
    for (const e of delta) if (!base.eUncertain[e]) add(base.projectRow[base.eFrom[e]!]!, base.projectRow[base.eTo[e]!]!, -1);
    for (const r of relations.changed) if (!r.uncertain) add(after.project(r.from), after.project(r.to), 1);
  }
  const certainAfter = certainPairs ? sideOf(pairComponents(pc, certainPairs)) : after.projects.version === 0 ? certainBefore : sideOf(componentsNow(after.projects, pc));
  const dependsCertain = (a: number, b: number) => (certainPairs ? (certainPairs.get(a * pc + b) ?? 0) > 0 : after.projects.out.get(a)?.has(b) === true);
  const made = certainAfter === certainBefore ? [] : compareCycles(certainBefore, certainAfter, carriedEdges(base, where(), true, certainBefore, baseProject, certainAfter, after.project)).came;
  // A cycle that grows or appears over certain relations is not called smaller over all of them as well.
  push("project", lost.filter((f) => f.change === "dissolved" || !made.some((m) => m.members.filter((v) => f.members.includes(v)).length > 1)));
  push("project", made);

  // --- types: change only when types go or a member move changes their relations ------------------------------
  const changesTypes = dropped.size > 0 || shift.made.length > 0 || anyRemoved;
  const codeOf = () => (cache.codeRoots ??= codeRoots(base));
  if (changesTypes) {
    const active = codeOf();
    const before = (cache.types ??= sideOf(typeComponents(base, active)));
    const alive = active.slice();
    for (const i of after.touched) if (after.removed[i]) alive[i] = 0;
    // A relation made between types that were not in one cycle can close one anywhere: then all is looked at again.
    const opens = shift.made.some((m) => {
      const a = base.root[m.from]!;
      const b = base.root[m.to]!;
      return a !== b && active[a] && active[b] && (before.cycleOf[a]! < 0 || before.cycleOf[a] !== before.cycleOf[b]);
    });
    let component: Int32Array;
    if (opens) component = typeComponents(base, alive, { removed: after.removed, dropped, made: shift.made });
    else component = shrunkTypeComponents(base, after, dropped, shift.made, before, alive);
    const side = sideOf(component);
    const rootOf = (i: number) => base.root[i]!;
    const types = compareCycles(before, side, carriedEdges(base, where(), false, before, rootOf, side, rootOf));
    // A relation of a cycle that went into a test or generated type: the ring may go on where the lens does not look.
    const unseen = new Set<number>();
    for (const r of where()) {
      if (!dropped.has(r.was) || (active[rootOf(r.from)] && active[rootOf(r.to)])) continue;
      const c = before.cycleOf[rootOf(base.eFrom[r.was]!)]!;
      if (c >= 0 && c === before.cycleOf[rootOf(base.eTo[r.was]!)]) unseen.add(c);
    }
    push("type", [...types.gone.filter((f) => !unseen.has(before.cycleOf[f.members[0]!]!)), ...types.came]);
  }

  // --- relations against the layering between projects -------------------------------------------------------
  const flow: EffectFlow[] = [];
  const flowRow = (a: number, b: number, change: EffectFlow["change"], was: number, is: number): EffectFlow => ({
    change,
    from: base.projectId(a),
    to: base.projectId(b),
    fromLabel: base.projectName[a]!,
    toLabel: base.projectName[b]!,
    before: was,
    after: is,
  });
  for (const [k, direction] of base.flow) {
    if (direction !== "against") continue;
    const was = pairsBefore.get(k) ?? 0;
    const is = pairsAfter.get(k) ?? 0;
    if (was === 0 || is >= was) continue;
    const a = Math.floor(k / pc);
    const b = k % pc;
    const row = flowRow(a, b, is === 0 ? "removed" : "smaller", was, is);
    if (is === 0) {
      // Where the relations of this dependency go: one that only points elsewhere above is not gone.
      const targets = new Set<string>();
      for (const r of where()) {
        if (base.projectRow[base.eFrom[r.was]!] !== a || base.projectRow[base.eTo[r.was]!] !== b) continue;
        const from = after.project(r.from);
        const to = after.project(r.to);
        if (from !== to && base.rank[to]! >= base.rank[from]!) targets.add(`${base.projectName[from]} → ${base.projectName[to]}`);
      }
      if (targets.size > 0) row.movedTo = [...targets].sort(compareStrings);
    }
    flow.push(row);
  }
  const dependencies: [number, number][] = [];
  if (certainPairs) {
    for (const [k, count] of certainPairs) if (count > 0) dependencies.push([Math.floor(k / pc), k % pc]);
  } else for (const [a, m] of after.projects.out) for (const b of m.keys()) dependencies.push([a, b]);
  for (const [a, b] of dependencies) {
    if (base.rank[a]! < base.rank[b]! && (pairsBefore.get(a * pc + b) ?? 0) === 0) flow.push(flowRow(a, b, "new", 0, pairsAfter.get(a * pc + b) ?? 0));
  }
  const flowOrder = ["removed", "smaller", "new"];
  flow.sort((x, y) => flowOrder.indexOf(x.change) - flowOrder.indexOf(y.change) || compareStrings(x.fromLabel, y.fromLabel) || compareStrings(x.toLabel, y.toLabel));

  // --- words for the members ------------------------------------------------------------------------------
  const named = (level: EffectCycleLevel, nodes: readonly number[]) => {
    const one = (v: number) =>
      level === "district"
        ? { id: after.districtId(v), label: after.districtLabel(v) }
        : level === "project"
          ? { id: base.projectId(v), label: base.projectName[v]! }
          : { id: base.ids[v]!, label: base.qualified[v]! };
    return nodes.map(one).sort((x, y) => compareStrings(x.label, y.label));
  };
  const cycleCounts: Record<EffectCycleKind, number> = { dissolved: 0, smaller: 0, split: 0, changed: 0, grown: 0, new: 0 };
  const changes = cycles.map(({ level, found }): EffectCycle => {
    cycleCounts[found.change]++;
    const c: EffectCycle = { level, change: found.change, members: named(level, found.members), size: found.members.length };
    if (found.left) c.left = found.left;
    if (found.now) c.now = named(level, found.now).slice(0, LIST_MAX);
    return c;
  });
  changes.sort(
    (x, y) =>
      KIND_ORDER.indexOf(x.change) - KIND_ORDER.indexOf(y.change) ||
      LEVEL_ORDER.indexOf(x.level) - LEVEL_ORDER.indexOf(y.level) ||
      y.size - x.size ||
      compareStrings(x.members[0]!.label, y.members[0]!.label),
  );
  for (const c of changes) c.members = c.members.slice(0, LIST_MAX);

  const facts = layerFacts(base, cache);
  const effect: EffectResult["effect"] = { estimate: true, cycles: changes.slice(0, LIST_MAX), cycleCounts, flow: flow.slice(0, LIST_MAX) };
  if (facts) effect.layers = layerEffect(base, after, facts, layerStyle, relations, shift.went, codeOf, allAfter.cycleOf);

  const districtIndex = new Map<string, number>();
  const groupOf = (level: "district" | "project", id: string): number => {
    if (level === "project") {
      for (let p = 0; p < pc; p++) if (base.projectId(p) === id) return p;
      return -1;
    }
    if (districtIndex.size === 0) for (let d = 0; d < after.districtCount; d++) districtIndex.set(after.districtId(d), d);
    return districtIndex.get(id) ?? -1;
  };
  return {
    effect,
    stillCycle(level, ids) {
      const side = level === "district" ? districtsAfter : certainAfter;
      const at = ids.map((id) => {
        const v = groupOf(level, id);
        return v < 0 ? -1 : side.cycleOf[v]!;
      });
      return at.length > 0 && at[0]! >= 0 && at.every((c) => c === at[0]);
    },
    stillDepends(from, to) {
      return dependsCertain(groupOf("project", from), groupOf("project", to));
    },
  };
}

/**
 * The cycles of types after steps that only take relations away (or add them inside a cycle): a cycle can only shrink,
 * so only the cycles that lost something are looked at again.
 */
function shrunkTypeComponents(base: EffectBase, after: EffectAfter, dropped: ReadonlySet<number>, added: MemberShift["made"], before: CycleSide, alive: Uint8Array): Int32Array {
  const touched = new Set<number>();
  const touch = (i: number) => {
    const c = before.cycleOf[base.root[i]!]!;
    if (c >= 0) touched.add(c);
  };
  for (const i of after.touched) if (after.removed[i]) touch(i);
  for (const e of dropped) touch(base.eFrom[e]!);
  for (const m of added) touch(m.from);
  // Untouched cycles stay as they are, numbered apart from what is computed anew.
  const out = new Int32Array(base.n).fill(-1);
  let next = 0;
  before.cycles.forEach((members, c) => {
    if (touched.has(c)) return;
    for (const v of members) out[v] = next;
    next++;
  });
  const made = new Map<number, number[]>();
  for (const m of added) {
    if (after.removed[m.from] || after.removed[m.to]) continue;
    const a = base.root[m.from]!;
    (made.get(a) ?? made.set(a, []).get(a)!).push(base.root[m.to]!);
  }
  for (const c of touched) {
    const members = before.cycles[c]!.filter((v) => alive[v]);
    const local = new Map<number, number>();
    members.forEach((v, k) => local.set(v, k));
    const from: number[] = [];
    const to: number[] = [];
    members.forEach((v, k) => {
      // The relations of an outermost type and of everything nested in it.
      const queue = [v];
      for (let q = 0; q < queue.length && q <= base.n; q++) {
        const t = queue[q]!;
        queue.push(...base.children[t]!);
        if (after.removed[t]) continue;
        for (const e of base.edgesOut(t)) {
          const y = base.eTo[e]!;
          const w = local.get(base.root[y]!);
          if (w !== undefined && !after.removed[y] && !dropped.has(e)) {
            from.push(k);
            to.push(w);
          }
        }
      }
      for (const target of made.get(v) ?? []) {
        const w = local.get(target);
        if (w !== undefined) {
          from.push(k);
          to.push(w);
        }
      }
    });
    const { component, count } = stronglyConnected(csrOf(members.length, from, to, from));
    members.forEach((v, k) => (out[v] = next + component[k]!));
    next += count;
  }
  return out;
}
