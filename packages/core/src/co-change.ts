/**
 * "Changed together": types whose files are often committed together although the analysed code shows no relation
 * between them. A hint from the history, never a dependency: two endpoints of one wire format, a registry and what is
 * registered in it, twins kept by hand.
 *
 * Pure logic: the server gives the counted commits of the history it already reads for the lens Hotspots
 * (`server/src/churn.ts`) and the files of the model; the result travels with that history (`CityChurn.together`).
 *
 * The unit is a building. A file counts for one building only, the one with most of its lines, so the types that share
 * a file do not appear as partners of each other; the others are listed in `hosted`. A partial type counts a commit
 * once over all its files.
 *
 * Counted commits are those of the lens Hotspots (no merges, no first commit, no sweeping or move-only commits) with at
 * most `TOGETHER_MAX_FILES` source files: a large commit says little about any two files in it.
 *
 * A pair is reported from `TOGETHER_MIN_SHARED` common commits and a degree (common commits over the mean of the two
 * types' commits) of `TOGETHER_MIN_DEGREE`. Left out, because the code or its nature explains them:
 *
 * - a pair with a type of a test project or a generated type;
 * - a pair the code links: a relation of any kind in either direction between any types in their files (also through a
 *   type that only shares a file), a registration that binds an implementation to an injection, a use of a base type or
 *   interface the other one derives from or implements, or a common base type or interface.
 *
 * A path through a third type is not a link; it is named (`via`), so nobody reads "nothing in common".
 */

import { Flag, NodeKind, type CityPackage } from "./city.js";
import type { Model } from "./model.js";

/** Common commits from which on a pair is reported. */
export const TOGETHER_MIN_SHARED = 5;
/** ... and the share they must be of the mean of the two types' counted commits. */
export const TOGETHER_MIN_DEGREE = 0.3;
/** A commit with more source files than this does not count for pairs. */
export const TOGETHER_MAX_FILES = 30;
/** At most this many pairs travel to a view, the strongest first. */
export const TOGETHER_PAIRS_MAX = 5000;

/** Two buildings (node indices of the city) committed together. */
export interface TogetherPair {
  a: number;
  b: number;
  /** Counted commits that changed both. */
  shared: number;
  /** Counted commits that changed `a`, and `b`. */
  ofA: number;
  ofB: number;
  /** A third type both have a relation with (the most specific one), and how many such types there are. */
  via?: number;
  viaCount?: number;
  /** The relations of one of the two are known to be incomplete: references that did not resolve, generated parts. */
  partial?: true;
}

/** What came of comparing the history with the relations, per node of a city. */
export interface CityTogether {
  /** Strongest first. */
  pairs: TogetherPair[];
  /** Commits that counted for pairs, and commits left out because they are too large. */
  counted: number;
  large: number;
  minShared: number;
  minDegree: number;
  maxFiles: number;
  /** Pairs that reached the thresholds but are not listed: a test or generated type, or the code links them. */
  tests: number;
  linked: number;
  /** Buildings whose files all count for another building: node, that node, node, that node, ... */
  hosted: number[];
  /** More pairs than `TOGETHER_PAIRS_MAX`: the weakest are missing. */
  truncated?: true;
  /** The model holds no relations: whether the code links two types is not known, so no pair is listed. */
  unknown?: "no-relations";
}

/** One partner of a building, as a card or `look` names it. */
export interface TogetherPartner {
  node: number;
  shared: number;
  /** Counted commits of the building asked about, and of the partner. */
  own: number;
  other: number;
  via?: number;
  viaCount?: number;
  partial?: true;
}

const degreeOf = (shared: number, ofA: number, ofB: number) => (2 * shared) / (ofA + ofB);

/** The partners of a building: most common commits first, then the higher degree, then by node. */
export function partnersOf(together: CityTogether | null | undefined, node: number): TogetherPartner[] {
  if (!together) return [];
  const out: TogetherPartner[] = [];
  for (const p of together.pairs) {
    if (p.a !== node && p.b !== node) continue;
    const first = p.a === node;
    out.push({
      node: first ? p.b : p.a,
      shared: p.shared,
      own: first ? p.ofA : p.ofB,
      other: first ? p.ofB : p.ofA,
      ...(p.via !== undefined ? { via: p.via, viaCount: p.viaCount ?? 1 } : {}),
      ...(p.partial ? { partial: true as const } : {}),
    });
  }
  return out.sort((x, y) => y.shared - x.shared || degreeOf(y.shared, y.own, y.other) - degreeOf(x.shared, x.own, x.other) || x.node - y.node);
}

/** The building whose history a type without a file of its own counts for; null otherwise. */
export function hostOf(together: CityTogether | null | undefined, node: number): number | null {
  const hosted = together?.hosted;
  if (!hosted) return null;
  for (let k = 0; k + 1 < hosted.length; k += 2) if (hosted[k] === node) return hosted[k + 1]!;
  return null;
}

/**
 * The days the compared commits span (YYYY-MM-DD): from the oldest commit read inside the window (a short, shallow or
 * capped history starts later than the window) to the last commit. Null while the history is not read.
 */
export function togetherPeriod(info: { oldest?: string; from?: string; headAt?: string }): { from: string; to: string } | null {
  const from = info.oldest ?? info.from;
  return from && info.headAt ? { from: from.slice(0, 10), to: info.headAt.slice(0, 10) } : null;
}

/** Why a building is not compared at all; null when it is. */
export function notCompared(city: CityPackage, node: number): "test" | "generated" | null {
  const flags = city.flags[node] ?? 0;
  return flags & Flag.Test ? "test" : flags & Flag.Generated ? "generated" : null;
}

// --- the computation ------------------------------------------------------------------------------------------

/** The files of a city as the history counts them: per file the buildings in it with their share of its lines. */
export interface TogetherFiles {
  /** Per file, where its entries in `node` and `share` start; one more entry than files. */
  start: Int32Array;
  node: Int32Array;
  share: Float64Array;
}

/** A counted commit: the files of the city it changed, and how many source files it changed in all. */
export interface TogetherCommit {
  files: readonly number[];
  size: number;
}

export interface TogetherInput {
  model: Pick<Model, "types" | "edges" | "projects">;
  city: CityPackage;
  /** The building node a type (index into `model.types`) counts for, -1 for none. */
  buildingOf: (type: number) => number;
  files: TogetherFiles;
  commits: readonly TogetherCommit[];
}

/** Work items between two yields. */
const SLICE = 8192;

/** The relations of a model between buildings. The same for every history of that model and city. */
export interface BuildingRelations {
  /** What a building depends on (any kind), by building. */
  out: Map<number, Set<number>>;
  /** And what depends on it. */
  in: Map<number, Set<number>>;
  /** Its direct base types and interfaces. */
  bases: Map<number, number[]>;
  /** Buildings whose relations are known to be incomplete. */
  incomplete: Set<number>;
  /** False when the model holds no relation at all. */
  any: boolean;
}

function add(map: Map<number, Set<number>>, key: number, value: number): void {
  let set = map.get(key);
  if (!set) map.set(key, (set = new Set()));
  set.add(value);
}

export function* buildingRelationSteps(model: TogetherInput["model"], buildingOf: (type: number) => number): Generator<void, BuildingRelations> {
  const unresolved = new Set(model.projects.filter((p) => (p.unresolved?.length ?? 0) > 0).map((p) => p.id));
  const typeNode = new Map<string, number>();
  const out: BuildingRelations = { out: new Map(), in: new Map(), bases: new Map(), incomplete: new Set(), any: false };
  let work = 0;
  for (let i = 0; i < model.types.length; i++) {
    const t = model.types[i]!;
    const node = buildingOf(i);
    if (node >= 0) {
      typeNode.set(t.id, node);
      if (unresolved.has(t.project) || (t.generatedParts?.length ?? 0) > 0) out.incomplete.add(node);
    }
    if (++work % SLICE === 0) yield;
  }
  const link = (from: number, to: number) => {
    if (from === to) return;
    add(out.out, from, to);
    add(out.in, to, from);
  };
  for (const e of model.edges) {
    if (++work % SLICE === 0) yield;
    // A documentation cref alone is no relation anywhere in CodeCivitas.
    if (e.docCrefOnly) continue;
    out.any = true;
    const from = typeNode.get(e.from);
    if (from === undefined) continue;
    const to = typeNode.get(e.to);
    if (to !== undefined) {
      link(from, to);
      if (e.kind === "inherit" && from !== to) {
        const list = out.bases.get(from);
        if (!list) out.bases.set(from, [to]);
        else if (!list.includes(to)) list.push(to);
      }
    }
    for (const id of e.implementations ?? []) {
      const bound = typeNode.get(id);
      if (bound !== undefined) link(from, bound);
    }
  }
  return out;
}

/** All base types and interfaces of a building, direct and further up. */
function allBases(relations: BuildingRelations, node: number, kept: Map<number, Set<number>>): Set<number> {
  let set = kept.get(node);
  if (set) return set;
  set = new Set();
  const stack = [node];
  while (stack.length > 0) {
    for (const base of relations.bases.get(stack.pop()!) ?? []) {
      if (base === node || set.has(base)) continue;
      set.add(base);
      stack.push(base);
    }
  }
  kept.set(node, set);
  return set;
}

/**
 * Does the code link two groups of buildings (each the types in the files of one unit)? A shared building, a relation
 * in either direction, a use of a base of the other one, or a common base.
 */
export function codeLinks(relations: BuildingRelations, a: readonly number[], b: readonly number[], kept: Map<number, Set<number>> = new Map()): boolean {
  for (const x of a) {
    for (const y of b) {
      if (x === y || relations.out.get(x)?.has(y) || relations.out.get(y)?.has(x)) return true;
      const ofX = allBases(relations, x, kept);
      const ofY = allBases(relations, y, kept);
      for (const base of ofY) if (base === x || ofX.has(base) || relations.out.get(x)?.has(base)) return true;
      for (const base of ofX) if (base === y || relations.out.get(y)?.has(base)) return true;
    }
  }
  return false;
}

/**
 * The third types both groups have a relation with: how many, and the one fewest others have a relation with. Tests
 * and generated types are not named: a test that touches both does not tie them together.
 */
function common(city: CityPackage, relations: BuildingRelations, a: readonly number[], b: readonly number[]): { via: number; viaCount: number } | null {
  const near = (group: readonly number[]) => {
    const set = new Set<number>();
    for (const x of group) {
      for (const y of relations.out.get(x) ?? []) set.add(y);
      for (const y of relations.in.get(x) ?? []) set.add(y);
    }
    for (const x of [...a, ...b]) set.delete(x);
    for (const x of set) if (notCompared(city, x)) set.delete(x);
    return set;
  };
  const left = near(a);
  const right = near(b);
  const [small, large] = left.size <= right.size ? [left, right] : [right, left];
  let via = -1;
  let fewest = Infinity;
  let count = 0;
  for (const n of small) {
    if (!large.has(n)) continue;
    count++;
    const degree = (relations.out.get(n)?.size ?? 0) + (relations.in.get(n)?.size ?? 0);
    if (degree < fewest || (degree === fewest && n < via)) (via = n), (fewest = degree);
  }
  return count > 0 ? { via, viaCount: count } : null;
}

/**
 * The pairs of a history for a city, in steps of a few thousand items. `relations`: made before for the same model and
 * city (`buildingRelationSteps`), else made here.
 */
export function* togetherSteps(input: TogetherInput, relations?: BuildingRelations): Generator<void, CityTogether> {
  const { city, files } = input;
  const n = city.nodeCount;
  const graph = relations ?? (yield* buildingRelationSteps(input.model, input.buildingOf));
  const result: CityTogether = { pairs: [], counted: 0, large: 0, minShared: TOGETHER_MIN_SHARED, minDegree: TOGETHER_MIN_DEGREE, maxFiles: TOGETHER_MAX_FILES, tests: 0, linked: 0, hosted: [] };

  // One building per file (most of its lines), and per such unit every building in its files.
  const fileCount = files.start.length - 1;
  const owner = new Int32Array(fileCount).fill(-1);
  const groups = new Map<number, Set<number>>();
  const inFiles = new Map<number, number>();
  let work = 0;
  for (let f = 0; f < fileCount; f++) {
    let best = -1;
    let most = 0;
    for (let k = files.start[f]!; k < files.start[f + 1]!; k++) {
      const node = files.node[k]!;
      if (files.share[k]! > most || (files.share[k] === most && node < best)) (best = node), (most = files.share[k]!);
    }
    owner[f] = best;
    if (best >= 0) {
      let group = groups.get(best);
      if (!group) groups.set(best, (group = new Set([best])));
      for (let k = files.start[f]!; k < files.start[f + 1]!; k++) {
        const node = files.node[k]!;
        group.add(node);
        if (node !== best) inFiles.set(node, best);
      }
    }
    if (++work % SLICE === 0) yield;
  }
  for (const [node, host] of inFiles) if (!groups.has(node)) result.hosted.push(node, host);

  if (!graph.any) {
    result.unknown = "no-relations";
    return result;
  }

  // The units of every commit that counts.
  const sets: number[][] = [];
  const ofUnit = new Uint32Array(n);
  for (const commit of input.commits) {
    work += commit.files.length + 1;
    if (work >= SLICE) {
      work = 0;
      yield;
    }
    if (commit.size > TOGETHER_MAX_FILES) {
      result.large++;
      continue;
    }
    result.counted++;
    const units: number[] = [];
    for (const f of commit.files) {
      const unit = owner[f]!;
      if (unit >= 0 && city.kind[unit] === NodeKind.Building && !units.includes(unit)) units.push(unit);
    }
    for (const unit of units) ofUnit[unit]!++;
    if (units.length > 1) sets.push(units);
  }

  // Common commits per pair; a unit with fewer commits than a pair needs is left out early.
  const shared = new Map<number, number>();
  for (const units of sets) {
    const often = units.filter((u) => ofUnit[u]! >= TOGETHER_MIN_SHARED).sort((a, b) => a - b);
    for (let i = 0; i < often.length; i++) {
      for (let j = i + 1; j < often.length; j++) {
        const key = often[i]! * n + often[j]!;
        shared.set(key, (shared.get(key) ?? 0) + 1);
      }
    }
    work += (often.length * often.length) / 2 + 1;
    if (work >= SLICE) {
      work = 0;
      yield;
    }
  }

  const candidates: TogetherPair[] = [];
  for (const [key, count] of shared) {
    if (++work % SLICE === 0) yield;
    if (count < TOGETHER_MIN_SHARED) continue;
    const a = Math.floor(key / n);
    const b = key % n;
    if (degreeOf(count, ofUnit[a]!, ofUnit[b]!) < TOGETHER_MIN_DEGREE) continue;
    if (notCompared(city, a) || notCompared(city, b)) {
      result.tests++;
      continue;
    }
    candidates.push({ a, b, shared: count, ofA: ofUnit[a]!, ofB: ofUnit[b]! });
  }
  yield;
  candidates.sort((x, y) => y.shared - x.shared || degreeOf(y.shared, y.ofA, y.ofB) - degreeOf(x.shared, x.ofA, x.ofB) || x.a - y.a || x.b - y.b);

  const bases = new Map<number, Set<number>>();
  work = 0;
  const degree = (node: number) => (graph.out.get(node)?.size ?? 0) + (graph.in.get(node)?.size ?? 0);
  for (const pair of candidates) {
    const a = [...groups.get(pair.a)!];
    const b = [...groups.get(pair.b)!];
    // A pair costs what its files hold (types times types) and what its types are related to (`common`).
    work += 64 + a.length * b.length + a.reduce((sum, x) => sum + degree(x), 0) + b.reduce((sum, x) => sum + degree(x), 0);
    if (work >= SLICE) {
      work = 0;
      yield;
    }
    if (codeLinks(graph, a, b, bases)) {
      result.linked++;
      continue;
    }
    if (result.pairs.length >= TOGETHER_PAIRS_MAX) {
      result.truncated = true;
      continue;
    }
    const third = common(city, graph, a, b);
    if (third) Object.assign(pair, third);
    if ([...a, ...b].some((node) => graph.incomplete.has(node))) pair.partial = true;
    result.pairs.push(pair);
  }
  return result;
}

/** `togetherSteps` at once. */
export function togetherOf(input: TogetherInput, relations?: BuildingRelations): CityTogether {
  const steps = togetherSteps(input, relations);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}
