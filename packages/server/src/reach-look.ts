/**
 * Whether a type is reached through what it implements or derives from: the interfaces and base
 * types above it in the type relations, and how many types use them. The lenses Relations and Unused count the
 * relations that end at the type itself; a call through an interface ends at the interface, so a type used only that
 * way shows no users of its own. `look` says so where a type is selected, in one sentence, and nothing otherwise.
 *
 * From the type relations of the city (`cityGraph`), an approximation: which implementation a call through an
 * interface reaches is decided at run time, and something has to create the type (by `new`, reflection or a
 * dependency injection scan) before any call reaches it.
 */

import { EDGE_KINDS, Flag, NodeKind, Roof, cityGraph, type CityGraph, type CityPackage } from "@codecivitas/core";

const INHERIT = EDGE_KINDS.indexOf("inherit");
/** Steps up the hierarchy (interfaces of interfaces, base types of base types) that are followed. */
const DEPTH_MAX = 6;
/** Interfaces and base types looked at, at most. */
const SUPER_MAX = 64;
/** Named in a sentence, at most. */
const NAMED = 3;

const fmt = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, one: string, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`;

/** An interface or base type of a type and the types that use it other than by implementing or deriving from it. */
export interface Supertype {
  node: number;
  id: string;
  word: "interface" | "abstract class" | "base class";
  /** Distinct types outside tests that use it, and in tests; without the type asked about and its nested types. */
  users: number;
  tests: number;
}

/** What a type is reached by: types that refer to it directly, and the interfaces and base types with users. */
export interface Reach {
  /** Distinct types outside tests and in tests that refer to the type itself, its own nested types left out. */
  direct: number;
  directTests: number;
  /** Interfaces and base types that other types use, most users first. */
  through: Supertype[];
}

/** Per type the types it implements or derives from, built once per graph. */
const supersOf = new WeakMap<CityGraph, Map<number, number[]>>();

function supers(graph: CityGraph): Map<number, number[]> {
  const known = supersOf.get(graph);
  if (known) return known;
  const out = new Map<number, number[]>();
  for (let v = 0; v < graph.nodeCount; v++) {
    for (let k = graph.inStart[v]!, end = graph.inStart[v + 1]!; k < end; k++) {
      if ((graph.inBits[k]! & 7) !== INHERIT) continue;
      const from = graph.inFrom[k]!;
      const list = out.get(from);
      if (list) list.push(v);
      else out.set(from, [v]);
    }
  }
  supersOf.set(graph, out);
  return out;
}

/** The reach of the building of `id`; null for anything else or a city without type relations. */
export function reachOf(city: CityPackage | null, id: string): Reach | null {
  const graph = cityGraph(city);
  if (!city || !graph) return null;
  const node = graph.nodeOfId.get(id);
  if (node === undefined || city.kind[node] !== NodeKind.Building) return null;
  const isTest = (u: number) => (city.flags[u]! & Flag.Test) !== 0;
  /** Distinct types that refer to `target`; `inheritToo` false leaves out those implementing or deriving from it. */
  const usersOf = (target: number, inheritToo: boolean): { users: number; tests: number } => {
    const seen = new Set<number>();
    let users = 0;
    let tests = 0;
    for (let k = graph.inStart[target]!, end = graph.inStart[target + 1]!; k < end; k++) {
      const u = graph.inFrom[k]!;
      if (u === node || graph.outermost[u] === node || graph.outermost[u] === target || seen.has(u)) continue;
      if (!inheritToo && (graph.inBits[k]! & 7) === INHERIT) continue;
      seen.add(u);
      if (isTest(u)) tests++;
      else users++;
    }
    return { users, tests };
  };
  const own = usersOf(node, true);
  const up = supers(graph);
  const through: Supertype[] = [];
  const visited = new Set<number>([node]);
  let level = [node];
  for (let depth = 0; depth < DEPTH_MAX && level.length > 0 && visited.size <= SUPER_MAX; depth++) {
    const next: number[] = [];
    for (const v of level) {
      for (const s of up.get(v) ?? []) {
        if (visited.has(s) || visited.size > SUPER_MAX) continue;
        visited.add(s);
        next.push(s);
        const u = usersOf(s, false);
        if (u.users + u.tests === 0) continue;
        const word = city.roof[s] === Roof.Truss ? "interface" : city.flags[s]! & Flag.Abstract ? "abstract class" : "base class";
        through.push({ node: s, id: city.strings[city.idRef[s]!]!, word, ...u });
      }
    }
    level = next;
  }
  through.sort((a, b) => b.users - a.users || b.tests - a.tests || a.node - b.node);
  return { direct: own.users, directTests: own.tests, through };
}

/** "IInvoiceStore = t:… (interface; 3 users, +1 in tests)", the first few, and how many more. */
export function throughText(through: readonly Supertype[], label: (id: string) => string): string {
  const one = (s: Supertype) => `${label(s.id)} = ${s.id} (${s.word}; ${s.users > 0 ? plural(s.users, "user") : "no user"}${s.tests > 0 ? `, +${fmt(s.tests)} in tests` : ""})`;
  const named = through.slice(0, NAMED).map(one).join(", ");
  return through.length > NAMED ? `${named} and ${fmt(through.length - NAMED)} more` : named;
}

/**
 * The sentence of `look` in the lens Relations for the first selected type: reached only through an interface or base
 * type (no type outside tests refers to it directly), or also through one. Null when nothing is selected, the
 * selection is not a type, or no interface or base type of it has users.
 */
export function reachLine(city: CityPackage | null, select: readonly string[], label: (id: string) => string): string | null {
  const id = select[0];
  if (id === undefined) return null;
  const r = reachOf(city, id);
  if (!r || r.through.length === 0) return null;
  const list = throughText(r.through, label);
  if (r.direct === 0) {
    const tests = r.directTests > 0 ? ` (only ${plural(r.directTests, "test type")} ${r.directTests === 1 ? "does" : "do"})` : "";
    return `${label(id)}: no type refers to it directly${tests}; it can only be reached through ${list}, if reflection or a DI scan creates it. From type relations, an approximation.`;
  }
  return `${label(id)} is also reachable through ${list}; those users are not counted as its own. From type relations, an approximation.`;
}
