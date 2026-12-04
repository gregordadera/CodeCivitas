import {
  MODEL_SCHEMA,
  NodeKind,
  projectId,
  typeId,
  type CityPackage,
  type Edge,
  type EdgeKind,
  type Model,
  type Project,
  type TypeKind,
  type TypeNode,
} from "@codecivitas/core";
import { keepsStreet, yardAfter, yardBefore } from "../src/layout/pack.js";
import { STREETS } from "../src/layout/params.js";

export interface ProjectSpec {
  name: string;
  folder?: string | null;
  isTest?: boolean;
  analyzed?: boolean;
}

export interface TypeSpec {
  project: string;
  ns: string;
  name: string;
  kind?: TypeKind;
  members?: number;
  loc?: number;
  /** Name of the outer type in the same namespace. */
  outer?: string;
  generated?: boolean;
  modifiers?: string[];
}

/** [from, to, kind?, count?, uncertain?] with "Project|Namespace.Name" as type reference. */
export type EdgeSpec = [from: string, to: string, kind?: EdgeKind, count?: number, uncertain?: boolean];

export function tid(reference: string): string {
  const [project, key] = reference.split("|") as [string, string];
  return typeId(project, key);
}

/** Small models for tests, with the recommended ID form. */
export function makeModel(projects: ProjectSpec[], types: TypeSpec[], edges: EdgeSpec[] = [], solution = "Test.sln"): Model {
  const projectRows: Project[] = projects.map((p) => ({
    id: projectId(p.name),
    name: p.name,
    path: `${p.name}/${p.name}.csproj`,
    folder: p.folder ?? null,
    isTest: p.isTest ?? false,
    analyzed: p.analyzed ?? true,
  }));
  const typeRows: TypeNode[] = types.map((t) => {
    const qualifiedName = t.ns === "" ? t.name : `${t.ns}.${t.name}`;
    const row: TypeNode = {
      id: typeId(t.project, qualifiedName),
      project: projectId(t.project),
      ns: t.ns,
      name: t.name,
      qualifiedName,
      kind: t.kind ?? "class",
      access: "public",
      outer: t.outer ? typeId(t.project, `${t.ns}.${t.outer}`) : null,
      generated: t.generated ?? false,
      files: [{ path: `${t.project}/${t.name}.cs`, start: 1, end: (t.loc ?? 40) + 1 }],
      metrics: { loc: t.loc ?? 40, members: t.members ?? 5 },
    };
    if (t.modifiers) row.modifiers = t.modifiers;
    return row;
  });
  const edgeRows: Edge[] = edges.map(([from, to, kind, count, uncertain]) => {
    const e: Edge = { from: tid(from), to: tid(to), kind: kind ?? "use", count: count ?? 1 };
    if (uncertain) e.uncertain = true;
    return e;
  });
  return { schema: MODEL_SCHEMA, source: { provider: "test", solution }, projects: projectRows, types: typeRows, edges: edgeRows };
}

/** Node index by ID. */
export function nodeIndex(city: CityPackage): Map<string, number> {
  const index = new Map<string, number>();
  for (let i = 0; i < city.nodeCount; i++) index.set(city.strings[city.idRef[i]!]!, i);
  return index;
}

/** Lot of every node by ID, as text, for comparing two cities. */
export function lotsById(city: CityPackage): Map<string, string> {
  const lots = new Map<string, string>();
  for (let i = 0; i < city.nodeCount; i++) lots.set(city.strings[city.idRef[i]!]!, city.lot.subarray(i * 4, i * 4 + 4).join(","));
  return lots;
}

/** Share of the nodes present in both cities whose lot is the same. */
export function unchangedShare(before: CityPackage, after: CityPackage): number {
  const a = lotsById(before);
  const b = lotsById(after);
  let both = 0;
  let same = 0;
  for (const [id, lot] of a) {
    const other = b.get(id);
    if (other === undefined) continue;
    both++;
    if (other === lot) same++;
  }
  return both === 0 ? 1 : same / both;
}

/**
 * Number of sibling pairs that are closer than `gap` (0 = overlap). Sweep along x per parent, so it stays
 * fast for districts with thousands of buildings. With `kinds` only siblings of those kinds are compared.
 */
export function siblingConflicts(city: CityPackage, gap = 0, kinds?: NodeKind[]): number {
  const byParent = new Map<number, number[]>();
  for (let i = 1; i < city.nodeCount; i++) {
    if (kinds && !kinds.includes(city.kind[i] as NodeKind)) continue;
    const list = byParent.get(city.parent[i]!);
    if (list) list.push(i);
    else byParent.set(city.parent[i]!, [i]);
  }
  const l = city.lot;
  let conflicts = 0;
  for (const list of byParent.values()) {
    list.sort((a, b) => l[a * 4]! - l[b * 4]!);
    for (let a = 0; a < list.length; a++) {
      const i = list[a]! * 4;
      const right = l[i]! + l[i + 2]! + gap;
      for (let b = a + 1; b < list.length; b++) {
        const j = list[b]! * 4;
        if (l[j]! >= right) break;
        if (l[i + 1]! < l[j + 1]! + l[j + 3]! + gap && l[j + 1]! < l[i + 1]! + l[i + 3]! + gap) conflicts++;
      }
    }
  }
  return conflicts;
}

/**
 * Number of pairs of buildings of the same district that do not keep the street between them (`keepsStreet`: it grows
 * with both footprints, `STREETS`), plus buildings whose yard reaches onto a plaza (`CityPackage.plazas`).
 */
export function streetConflicts(city: CityPackage): number {
  const byParent = new Map<number, number[]>();
  for (let i = 1; i < city.nodeCount; i++) {
    if (city.kind[i] !== NodeKind.Building) continue;
    const list = byParent.get(city.parent[i]!);
    if (list) list.push(i);
    else byParent.set(city.parent[i]!, [i]);
  }
  const l = city.lot;
  const widest = STREETS[STREETS.length - 1]!;
  let conflicts = 0;
  for (const list of byParent.values()) {
    list.sort((a, b) => l[a * 4]! - l[b * 4]!);
    for (let a = 0; a < list.length; a++) {
      const i = list[a]! * 4;
      for (let b = a + 1; b < list.length; b++) {
        const j = list[b]! * 4;
        if (l[j]! >= l[i]! + l[i + 2]! + widest) break;
        if (!keepsStreet(l[i]!, l[i + 1]!, l[i + 2]!, l[i + 3]!, l[j]!, l[j + 1]!, l[j + 2]!, l[j + 3]!)) conflicts++;
      }
    }
  }
  const p = city.plazas ?? new Float32Array(0);
  for (let k = 0; k + 3 < p.length; k += 4) {
    for (let i = 1; i < city.nodeCount; i++) {
      if (city.kind[i] !== NodeKind.Building) continue;
      const s = Math.min(l[i * 4 + 2]!, l[i * 4 + 3]!);
      const [x0, z0] = [l[i * 4]! - yardBefore(s), l[i * 4 + 1]! - yardBefore(s)];
      const [x1, z1] = [l[i * 4]! + l[i * 4 + 2]! + yardAfter(s), l[i * 4 + 1]! + l[i * 4 + 3]! + yardAfter(s)];
      if (x0 < p[k]! + p[k + 2]! && p[k]! < x1 && z0 < p[k + 1]! + p[k + 3]! && p[k + 1]! < z1) conflicts++;
    }
  }
  return conflicts;
}

export function countKind(city: CityPackage, kind: NodeKind): number {
  let n = 0;
  for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === kind) n++;
  return n;
}

/** mulberry32, the same generator the sample models use. */
export function createRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
