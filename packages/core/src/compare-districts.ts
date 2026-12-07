/**
 * Where the districts and regions of the earlier model went (`districtFollow`, `regionFollow`): each follows the
 * majority of its types or projects, by claims taken strongest first. Reads the pairs of the matching; matching step 4
 * reads the districts back (`DistrictFollow`, `compare-matcher.ts`).
 */

import { namespaceChain, namespaceId, regionId } from "./ids.js";
import type { Comparer, DistrictFollow } from "./compare-matcher.js";
import { DISTRICT_FOLLOW_SHARE, type DistrictPair, type RegionPair } from "./compare-types.js";
import { compareStrings } from "./text.js";

// --- districts -----------------------------------------------------------------------------------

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
export function districtFollow(c: Comparer): DistrictFollow {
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
export function regionFollow(c: Comparer): RegionPair[] {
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
