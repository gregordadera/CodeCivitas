/**
 * The city hierarchy above the buildings: land → region → city → district.
 *
 * - Regions mirror the solution folders. A folder whose only content is another folder is merged with it
 *   ("src/Billing"). The user's own structure is otherwise kept as it is.
 * - One city per project.
 * - Districts are the namespace tree of a project. A namespace without own types and with exactly one child
 *   namespace is merged with that child (`Company.Product.Core` becomes one district). A single top-level
 *   namespace without own types dissolves into the city, so that its children become the top-level districts.
 * - Nested types live in the district of their outermost type and directly follow it in the building order.
 *
 * Everything is sorted alphabetically (see `compareLabels`), so the result does not depend on the row order of
 * the model. Groups are stored in depth-first pre-order; the types below a group are one contiguous range of
 * `typeOrder`.
 */

import { NodeKind } from "./city.js";
import { namespaceId, regionId, ROOT_ID } from "./ids.js";
import { solutionPathOf } from "./solution-path.js";
import type { NormalizedModel } from "./normalize.js";
import { compareLabels, compareStrings } from "./text.js";

export const GLOBAL_NAMESPACE_LABEL = "(global)";

export interface Hierarchy {
  /** Number of groups (land, regions, cities, districts). Group 0 is the land. */
  count: number;
  kind: Uint8Array;
  /** Parent group, -1 for the land. */
  parent: Int32Array;
  /** One past the last group of the subtree. */
  subtreeEnd: Int32Array;
  id: string[];
  label: string[];
  /** Project row for cities and districts, -1 otherwise. */
  project: Int32Array;
  /** Child groups in display order. */
  children: number[][];
  /** Districts: the types directly inside, in display order. Empty for other groups. */
  types: number[][];
  /** All type rows in display order (pre-order over the hierarchy). */
  typeOrder: Uint32Array;
  /** Inverse of `typeOrder`. */
  typePosition: Uint32Array;
  /** The types below group g are `typeOrder[typeStart[g] .. typeEnd[g])`. */
  typeStart: Uint32Array;
  typeEnd: Uint32Array;
  /** Type row → district group. */
  typeGroup: Int32Array;
  /** Project row → city group. */
  projectGroup: Int32Array;
  /**
   * Every ID that stands for a group. Besides the IDs of the groups themselves this contains the IDs of
   * namespaces and folders that were merged into another group, so `~n:p:A|Company` still finds its district.
   */
  groupOf: Map<string, number>;
}

interface Temp {
  kind: NodeKind;
  id: string;
  label: string;
  lower: string;
  aliases: string[];
  project: number;
  /** Districts: namespace. Regions: folder path. Cities: namespace prefix dissolved into the city. */
  path: string;
  children: Temp[];
  types: number[];
}

export function solutionName(solutionPath: string): string {
  return solutionPath.replace(/^.*[\\/]/, "").replace(/\.sln[xf]?$/i, "") || "Solution";
}

export function buildHierarchy(model: NormalizedModel): Hierarchy {
  const { strings, projects, types } = model;
  const tc = types.count;
  const make = (kind: NodeKind, id: string, label: string, project: number, path: string): Temp => ({
    kind, id, label, lower: "", aliases: [], project, path, children: [], types: [],
  });

  // --- land, regions, cities -------------------------------------------------------------------
  // The solution that was opened: a model made through a solution filter is named like the filter, not like the
  // solution it is a part of.
  const land = make(NodeKind.Land, ROOT_ID, solutionName(solutionPathOf(model.source)), -1, "");
  const regions = new Map<string, Temp>();
  const regionFor = (folder: string): Temp => {
    let node = regions.get(folder);
    if (node) return node;
    const cut = folder.lastIndexOf("/");
    const parent = cut < 0 ? land : regionFor(folder.slice(0, cut));
    node = make(NodeKind.Region, regionId(folder), cut < 0 ? folder : folder.slice(cut + 1), -1, folder);
    parent.children.push(node);
    regions.set(folder, node);
    return node;
  };
  const cities: Temp[] = [];
  for (let p = 0; p < projects.count; p++) {
    const ref = projects.folder[p]!;
    const folder = ref < 0 ? "" : strings[ref]!.split(/[\\/]+/).filter((s) => s !== "").join("/");
    const city = make(NodeKind.City, strings[projects.id[p]!]!, strings[projects.name[p]!]!, p, "");
    (folder === "" ? land : regionFor(folder)).children.push(city);
    cities.push(city);
  }

  // --- districts -------------------------------------------------------------------------------
  const byNamespace: Map<string, Temp>[] = cities.map(() => new Map());
  const districtFor = (p: number, ns: string): Temp => {
    const map = byNamespace[p]!;
    let node = map.get(ns);
    if (node) return node;
    const cut = ns.lastIndexOf(".");
    const parent = cut < 0 ? cities[p]! : districtFor(p, ns.slice(0, cut));
    node = make(NodeKind.District, namespaceId(cities[p]!.id, ns), ns, p, ns);
    parent.children.push(node);
    map.set(ns, node);
    return node;
  };
  const byRef: Map<number, Temp>[] = cities.map(() => new Map());
  const nested = new Map<number, number[]>();
  for (let t = 0; t < tc; t++) {
    let root = t;
    while (types.outer[root]! >= 0) root = types.outer[root]!;
    if (root !== t) {
      const outer = types.outer[t]!;
      const list = nested.get(outer);
      if (list) list.push(t);
      else nested.set(outer, [t]);
    }
    const p = types.project[t]!;
    const ref = types.ns[root]!;
    let district = byRef[p]!.get(ref);
    if (!district) {
      district = districtFor(p, strings[ref]!);
      byRef[p]!.set(ref, district);
    }
    if (root === t) district.types.push(t);
  }

  // --- merge chains with a single child ----------------------------------------------------------
  const collapse = (node: Temp): Temp => {
    for (let i = 0; i < node.children.length; i++) node.children[i] = collapse(node.children[i]!);
    if (node.children.length !== 1 || node.types.length > 0) return node;
    const only = node.children[0]!;
    if (node.kind === NodeKind.District && only.kind === NodeKind.District) {
      only.aliases.push(node.id, ...node.aliases);
      return only;
    }
    if (node.kind === NodeKind.Region && only.kind === NodeKind.Region) {
      only.aliases.push(node.id, ...node.aliases);
      only.label = `${node.label}/${only.label}`;
      return only;
    }
    return node;
  };
  collapse(land);
  for (const city of cities) {
    while (city.children.length === 1 && city.children[0]!.types.length === 0 && city.children[0]!.children.length > 0) {
      const only = city.children[0]!;
      city.aliases.push(only.id, ...only.aliases);
      city.path = only.path;
      city.children = only.children;
    }
  }

  // --- labels and order --------------------------------------------------------------------------
  const typeName = (t: number) => strings[types.name[t]!]!;
  const lowerName = new Array<string>(tc);
  for (let t = 0; t < tc; t++) lowerName[t] = typeName(t).toLowerCase();
  const compareTypes = (a: number, b: number) =>
    compareLabels(lowerName[a]!, typeName(a), lowerName[b]!, typeName(b)) || compareStrings(strings[types.id[a]!]!, strings[types.id[b]!]!);
  const withNested = (roots: number[]): number[] => {
    roots.sort(compareTypes);
    if (nested.size === 0) return roots;
    const out: number[] = [];
    const visit = (t: number) => {
      out.push(t);
      const inner = nested.get(t);
      if (inner) inner.sort(compareTypes).forEach(visit);
    };
    roots.forEach(visit);
    return out;
  };
  const arrange = (node: Temp): void => {
    const prefix = node.kind === NodeKind.District || node.kind === NodeKind.City ? node.path : "";
    for (const c of node.children) {
      if (c.kind === NodeKind.District) {
        c.label = c.path === "" ? GLOBAL_NAMESPACE_LABEL : prefix !== "" && c.path.startsWith(prefix + ".") ? c.path.slice(prefix.length + 1) : c.path;
      }
      c.lower = c.label.toLowerCase();
      arrange(c);
    }
    node.children.sort((a, b) => compareLabels(a.lower, a.label, b.lower, b.label) || compareStrings(a.id, b.id));
    if (node.types.length > 0) node.types = withNested(node.types);
  };
  arrange(land);

  // --- flatten in pre-order ----------------------------------------------------------------------
  let count = 0;
  const countNodes = (node: Temp): void => {
    count++;
    node.children.forEach(countNodes);
  };
  countNodes(land);

  const h: Hierarchy = {
    count,
    kind: new Uint8Array(count),
    parent: new Int32Array(count),
    subtreeEnd: new Int32Array(count),
    id: new Array<string>(count),
    label: new Array<string>(count),
    project: new Int32Array(count),
    children: new Array<number[]>(count),
    types: new Array<number[]>(count),
    typeOrder: new Uint32Array(tc),
    typePosition: new Uint32Array(tc),
    typeStart: new Uint32Array(count),
    typeEnd: new Uint32Array(count),
    typeGroup: new Int32Array(tc).fill(-1),
    projectGroup: new Int32Array(projects.count).fill(-1),
    groupOf: new Map(),
  };
  let g = 0;
  let position = 0;
  const flatten = (node: Temp, parent: number): number => {
    const index = g++;
    h.kind[index] = node.kind;
    h.parent[index] = parent;
    h.id[index] = node.id;
    h.label[index] = node.label;
    h.project[index] = node.project;
    h.types[index] = node.types;
    h.groupOf.set(node.id, index);
    for (const alias of node.aliases) if (!h.groupOf.has(alias)) h.groupOf.set(alias, index);
    if (node.kind === NodeKind.City) h.projectGroup[node.project] = index;
    h.typeStart[index] = position;
    for (const t of node.types) {
      h.typeOrder[position] = t;
      h.typePosition[t] = position;
      h.typeGroup[t] = index;
      position++;
    }
    h.children[index] = node.children.map((c) => flatten(c, index));
    h.typeEnd[index] = position;
    h.subtreeEnd[index] = g;
    return index;
  };
  flatten(land, -1);
  return h;
}
