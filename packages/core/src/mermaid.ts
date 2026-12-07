/**
 * A part of the city as a Mermaid flowchart, for a pull request or a document: the selected types with their direct
 * neighbours, a selected district or city with its neighbours, a way of the lens Path, or the projects of the solution.
 *
 * Two steps. A builder reads the package and makes a `Diagram` (nodes, edges, comments), already small enough to read;
 * `mermaidFlowchart` writes it as text. How the text is made:
 *
 * - Arrows point from the dependant to its dependency, as the arcs of the city do; a dotted arrow is uncertain (every
 *   relation behind it is). The label of an arrow names the kinds of relation (`call`, `use, inherit`). The one
 *   exception is a way: its arrows follow the way, and a `dispatch` step goes from an interface or base type on to
 *   the type that implements it.
 * - Types are grouped as `subgraph`s by project and namespace; a namespace named like its project adds no second box,
 *   nor does the only namespace shown of a project (one box `Shop.Web.Pages`, or `Shop / Pages` when not prefixed).
 * - Node IDs are made from the names (`n_InvoiceService`), only ASCII letters, digits and `_`, unique within the
 *   diagram (a second `InvoiceService` gets `n_InvoiceService_2`) and the same for the same input; labels are quoted,
 *   and every character that Mermaid or the HTML of a label would read (`"`, `#`, `<`, `>`, `&`, `|`, brackets, braces,
 *   parentheses, the backtick) is written as a Mermaid entity code (`List<T>` becomes `List#lt;T#gt;`).
 * - A diagram holds at most `MERMAID_LIMITS.nodes` nodes. In a neighbourhood the selected types come first, the types
 *   of a selected district or city take at most half of the rest while there are neighbours. Where a part does not fit,
 *   its strongest types (by code locations of the relations drawn) stay themselves and the others are drawn together
 *   by namespace ("5 types" in the box of their namespace), or by project when the namespaces are too many; only when
 *   even the projects are too many are the weakest left out, counted in one node "… n more types". A long way keeps
 *   its first and last stations. Arrows are limited too (`MERMAID_LIMITS.edges`), the weakest go first.
 *
 * No DOM, no Mermaid: the text follows a small part of the flowchart grammar that the tests check line by line.
 */

import { NodeKind, type CityPackage } from "./city.js";
import { cityGraph, isUncertainBits, kindMask, type CityGraph } from "./lens-graph.js";
import type { PathWay } from "./lens-path.js";
import { EDGE_KINDS, type KnownEdgeKind } from "./model.js";

export const MERMAID_LIMITS = {
  /** Nodes drawn, not counting the node "… n more". */
  nodes: 40,
  /** Arrows drawn; the weakest beyond go. */
  edges: 100,
} as const;

export interface DiagramNode {
  /** Unique within the diagram (the node of the package, or a name of the builder). */
  key: string;
  /** The text in the box, as shown (escaped when written). */
  label: string;
  /** The name the Mermaid ID is made from. */
  idHint: string;
  /** Boxes it lies in, outermost first: project, namespace. Empty = none. */
  group: string[];
  /** Part of what was selected (drawn with a thicker border). */
  focus: boolean;
  /** `type` a box; `group` several types drawn together (a namespace or a project); `more` what was left out. */
  shape: "type" | "group" | "more";
}

export interface DiagramEdge {
  from: string;
  to: string;
  /** Words on the arrow, from a fixed list (kinds of relation, `dispatch`). */
  label: string;
  uncertain: boolean;
  /** Code locations behind it: the weakest go first when there are too many arrows. */
  weight: number;
}

export interface Diagram {
  /** What a builder of this module drew; absent for a diagram made elsewhere. */
  what?: "neighbourhood" | "way" | "projects";
  /** What the diagram shows, as comment lines at its top. */
  comments: string[];
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  /** Things left out (in the node "… n more"). */
  more: number;
  /** What `more` counts, one and many; default type and types. */
  moreWord?: [string, string];
}

export interface DiagramOptions {
  /** Kinds of relation followed; none or empty = all. */
  kinds?: readonly KnownEdgeKind[] | null;
  /** Nodes at most; default `MERMAID_LIMITS.nodes`. */
  maxNodes?: number;
}

// --- writing ---------------------------------------------------------------------------------------------------------

/** Characters written as Mermaid entity codes inside a quoted label. */
const ENTITIES: Readonly<Record<string, string>> = {
  '"': "#quot;",
  "#": "#35;",
  "&": "#amp;",
  "<": "#lt;",
  ">": "#gt;",
  "|": "#124;",
  "[": "#91;",
  "]": "#93;",
  "{": "#123;",
  "}": "#125;",
  "(": "#40;",
  ")": "#41;",
  "`": "#96;",
  ":": "#58;",
  ";": "#59;",
};

/** A label for inside `"…"`: one line, every character Mermaid would read written as an entity code. */
export function mermaidLabel(text: string): string {
  let out = "";
  for (const ch of text.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").trim()) out += ENTITIES[ch] ?? ch;
  return out;
}

/** A comment line: one line, and never a directive (`%%{`). */
const commentLine = (text: string) => `%% ${text.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").replace(/^[\s{]+/, "").trim()}`;

/** Words Mermaid reads in a flowchart; an ID is never one of them (IDs carry a prefix, this is a second guard). */
const RESERVED = new Set(["end", "subgraph", "graph", "flowchart", "direction", "class", "classdef", "click", "style", "linkstyle", "default", "call", "href"]);

/** IDs given so far in one diagram: a new one never equals one of them. */
class IdMaker {
  private readonly used = new Set<string>();
  make(prefix: string, hint: string): string {
    const base = `${prefix}_${hint.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "x"}`.slice(0, 60);
    let id = base;
    for (let k = 2; this.used.has(id.toLowerCase()) || RESERVED.has(id.toLowerCase()); k++) id = `${base}_${k}`;
    this.used.add(id.toLowerCase());
    return id;
  }
}

const shapeOf = (n: DiagramNode, id: string) => {
  const label = `"${mermaidLabel(n.label)}"`;
  return n.shape === "group" ? `${id}[[${label}]]` : n.shape === "more" ? `${id}(${label})` : `${id}[${label}]`;
};

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The diagram as Mermaid text (`flowchart LR`). Nodes beyond `maxNodes` (in the order of `diagram.nodes`, most
 * important first) and their arrows are left out and counted in the node "… n more", as are arrows beyond
 * `MERMAID_LIMITS.edges`. The order of the text follows the boxes and the labels, so the same input gives the same text.
 */
export function mermaidFlowchart(diagram: Diagram, maxNodes: number = MERMAID_LIMITS.nodes): string {
  const limit = Math.max(1, Math.floor(maxNodes));
  const kept = diagram.nodes.filter((n) => n.shape !== "more").slice(0, limit);
  const dropped = diagram.nodes.filter((n) => n.shape !== "more").length - kept.length;
  const keys = new Set(kept.map((n) => n.key));
  for (const n of diagram.nodes) if (n.shape === "more") keys.add(n.key);
  let edges = diagram.edges.filter((e) => keys.has(e.from) && keys.has(e.to) && e.from !== e.to);
  const edgesLeft = Math.max(0, edges.length - MERMAID_LIMITS.edges);
  if (edgesLeft > 0) edges = [...edges].sort((a, b) => b.weight - a.weight || compareText(a.from, b.from) || compareText(a.to, b.to)).slice(0, MERMAID_LIMITS.edges);
  // A node "… n more" of the builder (the middle of a long way) keeps its place; what was left out gets its own node.
  const given = diagram.nodes.filter((n) => n.shape === "more");
  const more = diagram.more + dropped;
  const [one, many] = diagram.moreWord ?? ["type", "types"];

  // IDs in the order of the text: boxes by title, nodes by label.
  const nodes = mergeBoxes([...kept, ...given]).sort((a, b) => compareGroups(a.group, b.group) || compareText(a.label.toLowerCase(), b.label.toLowerCase()) || compareText(a.key, b.key));
  const ids = new IdMaker();
  const idOf = new Map<string, string>();
  for (const n of nodes) idOf.set(n.key, ids.make("n", n.idHint));

  const lines: string[] = ["flowchart LR", ...diagram.comments.map(commentLine)];
  if (edgesLeft > 0) lines.push(commentLine(`${edgesLeft} weaker ${edgesLeft === 1 ? "arrow" : "arrows"} left out.`));
  // Nested boxes: open and close as the group path of the sorted nodes changes.
  const open: string[] = [];
  const indent = () => "  ".repeat(open.length + 1);
  for (const n of nodes) {
    let same = 0;
    while (same < open.length && same < n.group.length && open[same] === n.group[same]) same++;
    while (open.length > same) {
      open.pop();
      lines.push(`${indent()}end`);
    }
    for (const title of n.group.slice(same)) {
      lines.push(`${indent()}subgraph ${ids.make("s", title)}["${mermaidLabel(title)}"]`);
      open.push(title);
    }
    lines.push(`${indent()}${shapeOf(n, idOf.get(n.key)!)}`);
  }
  while (open.length > 0) {
    open.pop();
    lines.push(`${indent()}end`);
  }
  if (more > 0) lines.push(`  ${ids.make("more", many)}("${mermaidLabel(`… ${more} more ${more === 1 ? one : many}`)}")`);
  const sorted = edges
    .map((e) => ({ e, from: idOf.get(e.from)!, to: idOf.get(e.to)! }))
    .sort((a, b) => compareText(a.from, b.from) || compareText(a.to, b.to));
  for (const { e, from, to } of sorted) {
    const arrow = e.uncertain ? "-.->" : "-->";
    const label = e.label.replace(/[^a-z ,]/g, "").trim();
    lines.push(`  ${from} ${arrow}${label ? `|${label}|` : ""} ${to}`);
  }
  const focus = nodes.filter((n) => n.focus).map((n) => idOf.get(n.key)!);
  if (focus.length > 0) lines.push("  classDef focus stroke-width:3px,font-weight:bold", `  class ${focus.join(",")} focus`);
  return `${lines.join("\n")}\n`;
}

/**
 * Fewer boxes: a box that holds exactly one other box and no node of its own becomes one box with both titles, the
 * inner one alone when it begins with the outer one (project `Shop.Web`, namespace `Shop.Web.Pages`).
 */
function mergeBoxes(nodes: DiagramNode[]): DiagramNode[] {
  const inner = new Map<string, Set<string>>();
  const direct = new Set<string>();
  for (const n of nodes) {
    if (n.group.length === 0) continue;
    if (n.group.length === 1) direct.add(n.group[0]!);
    else {
      let s = inner.get(n.group[0]!);
      if (!s) inner.set(n.group[0]!, (s = new Set()));
      s.add(n.group[1]!);
    }
  }
  return nodes.map((n) => {
    if (n.group.length < 2 || direct.has(n.group[0]!) || inner.get(n.group[0]!)!.size !== 1) return n;
    const [outer, next] = n.group as [string, string];
    const title = next === outer || next.startsWith(`${outer}.`) ? next : `${outer} / ${next}`;
    return { ...n, group: [title, ...n.group.slice(2)] };
  });
}

function compareGroups(a: string[], b: string[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const c = compareText(a[i]!.toLowerCase(), b[i]!.toLowerCase()) || compareText(a[i]!, b[i]!);
    if (c !== 0) return c;
  }
  // A node in the box itself comes before the boxes inside it.
  return a.length - b.length;
}

// --- reading the package ---------------------------------------------------------------------------------------------

const labelOf = (city: CityPackage, v: number) => city.strings[city.labelRef[v]!] ?? "";
const idOfNode = (city: CityPackage, v: number) => city.strings[city.idRef[v]!] ?? "";

/** The namespace of a district from its derived ID (`~n:<project>|<namespace>`), else its label. */
function namespaceOf(city: CityPackage, v: number): string {
  const id = idOfNode(city, v);
  const bar = id.lastIndexOf("|");
  return id.startsWith("~n:") && bar >= 0 ? id.slice(bar + 1) : labelOf(city, v);
}

function cityNodeOf(city: CityPackage, v: number): number {
  for (let p = v; p >= 0; p = city.parent[p]!) if (city.kind[p] === NodeKind.City) return p;
  return -1;
}

/** The boxes of a type, a district or a city: its project, and the namespace that holds it unless named as the project. */
function groupOf(city: CityPackage, v: number): string[] {
  const c = cityNodeOf(city, v);
  if (c < 0) return [];
  const project = labelOf(city, c);
  let holder = v;
  if (city.kind[v] === NodeKind.Building) {
    holder = city.parent[v]!;
    while (holder >= 0 && city.kind[holder] === NodeKind.Building) holder = city.parent[holder]!;
  }
  if (holder === c || city.kind[v] === NodeKind.City || holder < 0 || city.kind[holder] !== NodeKind.District) return [project];
  const ns = namespaceOf(city, holder);
  return ns === project ? [project] : [project, ns];
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Draws `ranked` (strongest first) in at most `room` nodes (`unit`, see `neighbourhoodDiagram`) and returns how many it
 * took: all as themselves when they fit; else the strongest as themselves and the rest together by the first key that
 * fits (`keys`: per node the namespace, then the project; a type alone in its group stays itself); else the strongest
 * `room` as themselves and the rest left out.
 */
function fit(ranked: readonly number[], room: number, keys: readonly Int32Array[], offset: number, unit: Int32Array): number {
  if (room <= 0 || ranked.length === 0) return 0;
  if (ranked.length <= room) {
    for (const v of ranked) unit[v] = v;
    return ranked.length;
  }
  for (const key of keys) {
    const rest = new Map<number, number>();
    for (const v of ranked) rest.set(key[v]!, (rest.get(key[v]!) ?? 0) + 1);
    // Nodes when the first k stay themselves: k plus the groups of the rest. It never shrinks as k grows, so the
    // largest k that fits is the one.
    let total = rest.size;
    if (total > room) continue;
    let k = 0;
    for (; k < ranked.length; k++) {
      const g = key[ranked[k]!]!;
      const next = total + 1 - (rest.get(g) === 1 ? 1 : 0);
      if (next > room) break;
      rest.set(g, rest.get(g)! - 1);
      total = next;
    }
    for (const v of ranked.slice(0, k)) unit[v] = v;
    for (const v of ranked.slice(k)) unit[v] = rest.get(key[v]!) === 1 ? v : key[v]! + offset;
    return total;
  }
  for (const v of ranked.slice(0, room)) unit[v] = v;
  return room;
}

/** Kinds of a relation mask as arrow words, in the order of `EDGE_KINDS`. */
function kindWords(mask: number): string {
  return EDGE_KINDS.filter((_, i) => (mask & (1 << i)) !== 0).join(", ");
}

const LEGEND = "Arrows point from the dependant to its dependency, dotted arrows are uncertain.";

/** Several labels for a comment: "A", "A and B", "A, B and 3 others". */
function namesText(names: string[]): string {
  if (names.length <= 2) return names.join(" and ");
  return names.length === 3 ? `${names[0]}, ${names[1]} and ${names[2]}` : `${names[0]}, ${names[1]} and ${names.length - 2} others`;
}

/**
 * The selected types, districts or cities with their direct neighbours (depth 1, both directions), as a diagram; the
 * relations between two neighbours are left out. A selected district or city stands for all of its types. The land, or
 * nothing selected, gives the projects (`projectsDiagram`). Null without relations in the package or when nothing of
 * the selection is known.
 */
export function neighbourhoodDiagram(city: CityPackage, select: readonly string[], options: DiagramOptions = {}, graph: CityGraph | null = cityGraph(city)): Diagram | null {
  if (!graph) return null;
  const n = city.nodeCount;
  const chosen = [...new Set(select.map((id) => graph.nodeOfId.get(id)).filter((v): v is number => v !== undefined))].sort((a, b) => a - b);
  if (select.length === 0 || chosen.includes(0)) return projectsDiagram(city, options, graph);
  if (chosen.length === 0) return null;
  const max = Math.max(1, Math.floor(options.maxNodes ?? MERMAID_LIMITS.nodes));

  // Focus: 2 for a selected type (it stays a box), 1 for a type below a selected district or city.
  const focus = new Uint8Array(n);
  for (const v of chosen) {
    if (city.kind[v] === NodeKind.Building) focus[v] = 2;
    else for (let i = v; i < city.subtreeEnd[v]!; i++) if (city.kind[i] === NodeKind.Building && focus[i] === 0) focus[i] = 1;
  }

  // Relations with at least one end in the focus, summed per pair of types.
  const mask = kindMask(options.kinds ?? null);
  const pairs = new Map<number, { from: number; to: number; kinds: number; locations: number; certain: boolean }>();
  const strength = new Float64Array(n);
  const add = (from: number, to: number, k: number) => {
    const bits = graph.inBits[k]!;
    const kind = bits & 7;
    if ((mask & (1 << kind)) === 0) return;
    const key = from * n + to;
    let p = pairs.get(key);
    if (!p) pairs.set(key, (p = { from, to, kinds: 0, locations: 0, certain: false }));
    p.kinds |= 1 << kind;
    p.locations += graph.inLocations[k]!;
    if (!isUncertainBits(bits)) p.certain = true;
    const weight = Math.max(1, graph.inLocations[k]!);
    strength[from] = strength[from]! + weight;
    strength[to] = strength[to]! + weight;
  };
  for (let to = 0; to < n; to++) {
    const inside = focus[to] !== 0;
    for (let k: number = graph.inStart[to]!, end: number = graph.inStart[to + 1]!; k < end; k++) {
      const from = graph.inFrom[k]!;
      if (inside || focus[from] !== 0) add(from, to, k);
    }
  }

  // Units: what a type is drawn as (itself, or its namespace or project with other types; -1 left out). Neighbours
  // are the ends outside the focus. A namespace or project drawn for types of the focus is numbered `n` higher, so it
  // never takes in neighbours.
  const unit = new Int32Array(n).fill(-1);
  const explicit: number[] = [];
  const inner: number[] = [];
  const outer: number[] = [];
  const seen = new Uint8Array(n);
  for (let v = 0; v < n; v++) {
    if (focus[v] === 2) explicit.push(v);
    else if (focus[v] === 1) inner.push(v);
    if (focus[v]) seen[v] = 1;
  }
  for (const p of pairs.values()) {
    for (const v of [p.from, p.to]) {
      if (seen[v]) continue;
      seen[v] = 1;
      outer.push(v);
    }
  }
  const byStrength = (list: number[]) => list.sort((a, b) => strength[b]! - strength[a]! || a - b);
  byStrength(inner);
  byStrength(outer);
  // The selected types first; the types of a selected district or city take at most half of what is left while there
  // are neighbours, and the neighbours what remains.
  const keepExplicit = Math.min(explicit.length, max);
  for (const v of explicit.slice(0, keepExplicit)) unit[v] = v;
  let room = max - keepExplicit;
  const innerRoom = outer.length === 0 ? room : Math.min(room, Math.max(Math.min(inner.length, 1), room - Math.min(outer.length, Math.ceil(room / 2))));
  room -= fit(inner, innerRoom, [graph.holderOf, graph.cityOf], n, unit);
  fit(outer, room, [graph.holderOf, graph.cityOf], 0, unit);
  const all = [...explicit, ...inner, ...outer];
  const more = all.filter((v) => unit[v]! < 0).length;

  // Nodes: the focus first, then the neighbours by strength.
  const members = new Map<number, number[]>();
  for (const v of all) {
    const u = unit[v]!;
    if (u < 0) continue;
    let list = members.get(u);
    if (!list) members.set(u, (list = []));
    list.push(v);
  }
  const isFocus = (u: number) => focus[members.get(u)![0]!] !== 0;
  const unitStrength = (u: number) => members.get(u)!.reduce((s, v) => s + strength[v]!, 0);
  const order = [...members.keys()].sort((a, b) => Number(isFocus(b)) - Number(isFocus(a)) || unitStrength(b) - unitStrength(a) || a - b);
  // A namespace or project drawn as one node beside types of it drawn as themselves holds "other types".
  const besides = new Set<number>();
  for (const u of order) {
    if (u >= n || members.get(u)!.length !== 1 || members.get(u)![0] !== u) continue;
    const offset = focus[u] === 1 ? n : 0;
    besides.add(graph.holderOf[u]! + offset).add(graph.cityOf[u]! + offset);
  }
  const nodes: DiagramNode[] = order.map((u) => {
    const list = members.get(u)!;
    const single = list.length === 1 && list[0] === u;
    const v = u % n;
    return {
      key: String(u),
      label: single ? labelOf(city, v) : plural(list.length, besides.has(u) ? "other type" : "type"),
      idHint: single ? labelOf(city, v) : city.kind[v] === NodeKind.District ? namespaceOf(city, v) : labelOf(city, v),
      group: groupOf(city, v),
      focus: isFocus(u),
      shape: single ? "type" : "group",
    };
  });

  // Arrows between units, summed; those of a type left out go with it.
  const arrows = new Map<string, { from: number; to: number; kinds: number; locations: number; certain: boolean }>();
  for (const p of pairs.values()) {
    const a = unit[p.from]!;
    const b = unit[p.to]!;
    if (a === b || a < 0 || b < 0) continue;
    const key = `${a}>${b}`;
    let r = arrows.get(key);
    if (!r) arrows.set(key, (r = { from: a, to: b, kinds: 0, locations: 0, certain: false }));
    r.kinds |= p.kinds;
    r.locations += p.locations;
    r.certain ||= p.certain;
  }
  const edges: DiagramEdge[] = [...arrows.values()].map((r) => ({ from: String(r.from), to: String(r.to), label: kindWords(r.kinds), uncertain: !r.certain, weight: r.locations }));

  const names = chosen.map((v) => (city.kind[v] === NodeKind.District ? namespaceOf(city, v) : labelOf(city, v)));
  const kinds = options.kinds && options.kinds.length > 0 && options.kinds.length < EDGE_KINDS.length ? ` Only ${options.kinds.join(", ")}.` : "";
  return {
    what: "neighbourhood",
    comments: [`Neighbourhood of ${namesText(names)}, its direct dependencies and dependants.${kinds}`, LEGEND],
    nodes,
    edges,
    more,
  };
}

/**
 * A way of the lens Path, station by station: its arrows follow the way (`call`, `use`, … and `dispatch`, from an
 * interface or base type on to the type that implements it). The two ends are marked. A way longer than the limit keeps
 * its first and last stations and draws the middle as one node "… n more stations".
 */
export function wayDiagram(city: CityPackage, way: PathWay, options: DiagramOptions = {}): Diagram {
  const max = Math.max(3, Math.floor(options.maxNodes ?? MERMAID_LIMITS.nodes));
  const stations = way.stations;
  const last = stations.length - 1;
  // Which stations stay: all, or the first and the last ones around one node for the middle.
  const head = stations.length <= max ? stations.length : Math.ceil((max - 1) / 2);
  const tail = stations.length <= max ? 0 : max - 1 - head;
  const middle = stations.length - head - tail;
  const keyOf = (k: number) => `s${k}`;
  const nodes: DiagramNode[] = [];
  const edges: DiagramEdge[] = [];
  const station = (k: number): DiagramNode => {
    const v = stations[k]!.node;
    return { key: keyOf(k), label: labelOf(city, v), idHint: labelOf(city, v), group: groupOf(city, v), focus: k === 0 || k === last, shape: "type" };
  };
  const step = (k: number, from: string) => {
    const s = stations[k]!.step;
    edges.push({ from, to: keyOf(k), label: s ? s.kind : "", uncertain: s?.uncertain ?? false, weight: s?.locations ?? 0 });
  };
  for (let k = 0; k < head; k++) {
    nodes.push(station(k));
    if (k > 0) step(k, keyOf(k - 1));
  }
  if (middle > 0) {
    nodes.push({ key: "middle", label: `… ${plural(middle, "more station")}`, idHint: "more_stations", group: [], focus: false, shape: "more" });
    edges.push({ from: keyOf(head - 1), to: "middle", label: "", uncertain: true, weight: 0 });
    for (let k = stations.length - tail; k < stations.length; k++) {
      nodes.push(station(k));
      if (k === stations.length - tail) edges.push({ from: "middle", to: keyOf(k), label: "", uncertain: true, weight: 0 });
      else step(k, keyOf(k - 1));
    }
  }
  const first = labelOf(city, stations[0]!.node);
  const end = labelOf(city, stations[last]!.node);
  return {
    what: "way",
    comments: [
      `Way from ${first} to ${end}, ${plural(way.hops, "step")}. Arrows follow the way, dotted steps are uncertain.`,
      "dispatch: a call through an interface or base type goes on to the type that implements it.",
    ],
    nodes,
    edges,
    more: 0,
  };
}

/**
 * The projects of the solution and how they depend on each other (all kinds of relation summed), grouped by solution
 * folder. Null without relations in the package.
 */
export function projectsDiagram(city: CityPackage, options: DiagramOptions = {}, graph: CityGraph | null = cityGraph(city)): Diagram | null {
  if (!graph) return null;
  const max = Math.max(1, Math.floor(options.maxNodes ?? MERMAID_LIMITS.nodes));
  const weight = new Map<number, number>();
  const cities: number[] = [];
  for (let v = 0; v < city.nodeCount; v++) if (city.kind[v] === NodeKind.City) cities.push(v);
  for (const r of graph.cities) {
    weight.set(r.from, (weight.get(r.from) ?? 0) + r.locations);
    weight.set(r.to, (weight.get(r.to) ?? 0) + r.locations);
  }
  const order = [...cities].sort((a, b) => (weight.get(b) ?? 0) - (weight.get(a) ?? 0) || a - b);
  const regionOf = (v: number): string[] => {
    const p = city.parent[v]!;
    return p >= 0 && city.kind[p] === NodeKind.Region ? [labelOf(city, p)] : [];
  };
  const nodes: DiagramNode[] = order.slice(0, max).map((v) => ({ key: String(v), label: labelOf(city, v), idHint: labelOf(city, v), group: regionOf(v), focus: false, shape: "type" }));
  const edges: DiagramEdge[] = graph.cities.map((r) => ({ from: String(r.from), to: String(r.to), label: "", uncertain: false, weight: r.locations }));
  return {
    what: "projects",
    comments: [`The projects of ${city.source.solution.replace(/^.*[\\/]/, "")} and how they depend on each other.`, "Arrows point from a project to the project it depends on."],
    nodes,
    edges,
    more: order.slice(max).length,
    moreWord: ["project", "projects"],
  };
}
