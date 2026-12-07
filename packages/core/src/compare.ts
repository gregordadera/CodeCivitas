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

// The parts of the comparison stand in modules of their own: the result types (`compare-types.ts`), one side of a
// comparison and the helpers on names (`compare-side.ts`), the matching (`compare-matcher.ts`), the changes of a pair
// (`compare-changes.ts`), the relations, cycles and ranks (`compare-relations.ts`) and where districts and regions
// went (`compare-districts.ts`). This module runs them in order and puts the result together.

import { namespaceId } from "./ids.js";
import { EDGE_KINDS, type Model } from "./model.js";
import { projectChanges, typeChanges } from "./compare-changes.js";
import { districtFollow, regionFollow } from "./compare-districts.js";
import { Comparer, type Scored } from "./compare-matcher.js";
import { cycleChanges, groupDiff, rankProjects, sumGroups } from "./compare-relations.js";
import { push, readSide, type Side } from "./compare-side.js";
import {
  MATCH_MARGIN,
  type AmbiguousType,
  type CompareOptions,
  type LayerViolation,
  type ModelComparison,
  type ProjectPair,
  type RelationChange,
  type TypePair,
  type TypeRef,
} from "./compare-types.js";
import { compareStrings } from "./text.js";

export * from "./compare-types.js";
export { memberSignature, simpleTypeName } from "./compare-side.js";
export { projectRanks } from "./compare-relations.js";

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
