/**
 * The city chronicle: what changed since the user's last visit of a
 * solution, summed up for one sentence when the city opens and for the tab Chronicle of the panel Upkeep (09).
 *
 * The comparison of two analyses (`compareModels`) needs both models. The model of the last visit is gone by
 * the next day (the model file is overwritten by every analysis), and keeping it whole would cost hundreds of MB per
 * solution. So the server keeps a **print** of the model it showed last (`ModelPrint`): per type its ID, name, place,
 * kind, access, size, files, outer type and the signatures of its members as short hashes, and per type its relations
 * as row numbers. That is enough for every step of the matching (hints aside), so renames, moves, renamed namespaces and
 * projects, regions and IDs given anew by a new version of the analyser are found as in the comparison of two analyses (`compare.ts`), and for the changes per
 * type (lines, members added and removed, relations). It keeps the state of use of every type
 * and member as one character each (`use`, `chronicle-usage.ts`), so the chronicle says what is no longer used and what
 * is used now; it also keeps the brownfields of the city plan shown with it (`lots`, `chronicle-lots.ts`), so it says
 * which of them new buildings took. Not kept: member names, places and access, member relations, notes and the references of the projects.
 *
 *   printOf(model) → ModelPrint (JSON) … next visit … chronicleOf(print before, print after) → ChronicleReport
 *
 * Both sides are compared as prints (`modelOfPrint`), never a print with a full model: what the print leaves out
 * then cannot show as a change. The report counts, groups and names a few; it never lists ten thousand lines.
 *
 * Pure logic, no DOM and no Node; the server keeps the files (`server/chronicle.ts`) and runs this in the model
 * worker for large models.
 */

import { CHANGE_KINDS, cityChanges, contentChanged, type ChangedType, type CityChanges } from "./changes-city.js";
import { compareModels, comparisonIndex, memberSignature, type CycleChange, type ModelComparison } from "./compare.js";
import { namespaceId } from "./ids.js";
import {
  ACCESS_LEVELS,
  EDGE_KINDS,
  MODEL_SCHEMA,
  normalizeEdgeKind,
  TYPE_KINDS,
  type Access,
  type Edge,
  type Member,
  type Model,
  type Project,
  type TypeKind,
  type TypeNode,
} from "./model.js";
import { signatureHash } from "./signature-hash.js";
import { compareStrings } from "./text.js";
import {
  CHRONICLE_USE_MAX,
  isUseRow,
  mergeUse,
  USE_ALL_USED,
  usageChanges,
  useCodesOf,
  useTotals,
  type ChronicleUsage,
  type ChronicleUseType,
  type UseCode,
} from "./chronicle-usage.js";
import { builtOnBrownfields, checkPrintLots, printLotsOf, type PrintLots } from "./chronicle-lots.js";
import type { CityPlan } from "./layout/plan.js";

export const PRINT_SCHEMA = "codecivitas.print/0.1" as const;

/** Characters of one member hash in `PrintType[11]` (24 bits in base64url). */
export const PRINT_HASH_CHARS = 4;

/**
 * A project: [id, name, project file, solution folder (null at the root), flags (1 test project, 2 analysed),
 * output kind ("" unknown)].
 */
export type PrintProject = [id: string, name: string, path: string, folder: string | null, flags: number, outputKind: string];

/**
 * A type. Strings that repeat (namespaces, file paths, roles, modifiers) are indices into `ModelPrint.names`.
 *
 * - `id` is "" when it is the recommended form `t:<project name>|<qualified name>` of a project ID `p:<name>`.
 * - `qn` (qualified name) is "" when it is the outer type's qualified name and the name, or the namespace and the name.
 * - `outer` is the row of the outer type, -1 for a top-level type.
 * - `sigs` holds the member signatures (`memberSignature`, relative to the type) as hashes of `PRINT_HASH_CHARS`
 *   characters each, sorted and without repeats.
 * - `role` and `modifiers` are -1 when absent; `modifiers` names the modifiers joined by spaces.
 */
export type PrintType = [
  id: string,
  name: string,
  qn: string,
  ns: number,
  project: number,
  kind: number,
  access: number,
  loc: number,
  members: number,
  files: number[],
  outer: number,
  sigs: string,
  role: number,
  modifiers: number,
  generated: 0 | 1,
];

/** The print of a model: what the chronicle compares, without the bulk of the model. Plain JSON. */
export interface ModelPrint {
  schema: typeof PRINT_SCHEMA;
  /** `source` of the model. */
  provider: string;
  providerVersion?: string;
  analyzedAt?: string;
  revision?: string;
  /** Whether the model had members (else `sigs` are empty and members are not compared). */
  members: boolean;
  projects: PrintProject[];
  /** Strings shared by the types: namespaces, file paths, roles, modifiers. */
  names: string[];
  types: PrintType[];
  /**
   * Relations per type, in the order of `types`: the targets as `row * 8 + kind` (`EDGE_KINDS`), sorted, without
   * repeats, the first one as it is and every further one as the difference to the one before. Self-relations and
   * relations to types the model does not list are left out, as the comparison does.
   */
  edges: number[][];
  /**
   * The state of use (`analyses.usage` read by `readUsage`), in the order of `types`: one `UseCode` for the type, then
   * one per member signature hash of `sigs`, in its order (two members of one hash keep the more used code). "" when
   * the type and all its members are used. Absent when the model has no analysis of use, and in prints made by an
   * older version: then the chronicle says no change of use.
   */
  use?: string[];
  /**
   * The part of the city plan of the city shown with this model (`chronicle-lots.ts`): the
   * districts with brownfields, their brownfields and the lots of the buildings nearest to them, so the next visit can
   * say which new buildings stand on one of them. Absent when the print was made without the plan, and in older prints: then the
   * chronicle says nothing about brownfields built on.
   */
  lots?: PrintLots;
}

/** What `printOf` may take besides the model. */
export interface PrintOptions {
  /** The city plan of the city shown with the model: the print keeps its brownfields (`ModelPrint.lots`). */
  plan?: CityPlan | null;
}

// --- the print ------------------------------------------------------------------------------------

// A short hash of a member signature (`signature-hash.ts`), here where the print uses it.
export { signatureHash };

const KIND_INDEX = new Map<string, number>(TYPE_KINDS.map((k, i) => [k, i]));
const ACCESS_INDEX = new Map<string, number>(ACCESS_LEVELS.map((a, i) => [a, i]));

/** The project part of a recommended type ID, or null when the project ID is not of the form `p:<name>`. */
function projectKey(projectId: string): string | null {
  return projectId.startsWith("p:") ? projectId.slice(2) : null;
}

function derivedQn(ns: string, name: string, outerQn: string | undefined): string {
  if (outerQn !== undefined) return `${outerQn}.${name}`;
  return ns === "" ? name : `${ns}.${name}`;
}

/** The print of a model (see `ModelPrint`). Types of unknown projects and repeated IDs are left out, as the comparison does. */
export function printOf(model: Model, options: PrintOptions = {}): ModelPrint {
  const projects: PrintProject[] = [];
  const projectRow = new Map<string, number>();
  for (const p of model.projects) {
    if (projectRow.has(p.id)) continue;
    projectRow.set(p.id, projects.length);
    projects.push([p.id, p.name, p.path, p.folder ?? null, (p.isTest ? 1 : 0) | (p.analyzed ? 2 : 0), p.outputKind ?? ""]);
  }
  const types: TypeNode[] = [];
  const row = new Map<string, number>();
  for (const t of model.types) {
    if (row.has(t.id) || !projectRow.has(t.project)) continue;
    row.set(t.id, types.length);
    types.push(t);
  }
  const names: string[] = [];
  const nameAt = new Map<string, number>();
  const intern = (s: string): number => {
    let i = nameAt.get(s);
    if (i === undefined) {
      i = names.length;
      names.push(s);
      nameAt.set(s, i);
    }
    return i;
  };

  const sigs: string[][] = types.map(() => []);
  // The state of use: the codes of the members go along with their hashes.
  const codes = useCodesOf(model);
  const memberCodes: UseCode[][] | null = codes && model.members ? types.map(() => []) : null;
  if (model.members) {
    for (const m of model.members) {
      const r = row.get(m.type);
      if (r === undefined) continue;
      sigs[r]!.push(signatureHash(memberSignature(m.id, m.type, m.name)));
      memberCodes?.[r]!.push(codes!.member(m.id));
    }
  }
  const use: string[] | null = codes ? new Array<string>(types.length) : null;

  const out: PrintType[] = types.map((t, r) => {
    const p = projectRow.get(t.project)!;
    const outer = t.outer ? (row.get(t.outer) ?? -1) : -1;
    const outerQn = outer >= 0 ? types[outer]!.qualifiedName : undefined;
    const qn = t.qualifiedName === derivedQn(t.ns, t.name, outerQn) ? "" : t.qualifiedName;
    const key = projectKey(t.project);
    const id = key !== null && t.id === `t:${key}|${t.qualifiedName}` ? "" : t.id;
    let packed = "";
    // Most types have members that are all used: they are packed as without the state of use.
    if (memberCodes && memberCodes[r]!.some((code) => code !== "u")) {
      // Each hash with its code behind it, sorted as the hashes alone (they are all as long); a hash twice keeps the
      // more used code.
      const hashes = sigs[r]!;
      const mine = memberCodes[r]!;
      const list = hashes.map((x, k) => x + mine[k]!).sort(compareStrings);
      const type = codes!.type(t.id);
      const row: UseCode[] = [type];
      let used = type === "u";
      let last = "";
      for (const x of list) {
        const hash = x.slice(0, PRINT_HASH_CHARS);
        const code = x[PRINT_HASH_CHARS] as UseCode;
        if (hash === last) row[row.length - 1] = mergeUse(row[row.length - 1]!, code);
        else {
          last = hash;
          packed += hash;
          row.push(code);
        }
      }
      for (let k = 1; used && k < row.length; k++) used = row[k] === "u";
      use![r] = used ? USE_ALL_USED : row.join("");
    } else {
      const list = sigs[r]!.sort(compareStrings);
      for (let k = 0; k < list.length; k++) if (k === 0 || list[k] !== list[k - 1]) packed += list[k];
      if (use) {
        // Its members (if any) are all used.
        const code = codes!.type(t.id);
        use[r] = code === "u" ? USE_ALL_USED : code + "u".repeat(packed.length / PRINT_HASH_CHARS);
      }
    }
    const files = [...new Set((t.files ?? []).map((f) => f.path))].map(intern);
    const mods = t.modifiers && t.modifiers.length > 0 ? intern(t.modifiers.join(" ")) : -1;
    return [
      id,
      t.name,
      qn,
      intern(t.ns),
      p,
      KIND_INDEX.get(t.kind) ?? 0,
      ACCESS_INDEX.get(t.access) ?? 0,
      Math.max(0, Math.round(t.metrics?.loc ?? 0)),
      Math.max(0, Math.round(t.metrics?.members ?? 0)),
      files,
      outer,
      packed,
      t.role ? intern(t.role.value) : -1,
      mods,
      t.generated ? 1 : 0,
    ];
  });

  const targets: number[][] = types.map(() => []);
  for (const e of model.edges) {
    const a = row.get(e.from);
    const b = row.get(e.to);
    if (a === undefined || b === undefined || a === b) continue;
    targets[a]!.push(b * 8 + EDGE_KINDS.indexOf(normalizeEdgeKind(e.kind)));
  }
  const edges = targets.map((list) => {
    list.sort((x, y) => x - y);
    const coded: number[] = [];
    let last = -1;
    for (const v of list) {
      if (v === last) continue;
      coded.push(last < 0 ? v : v - last);
      last = v;
    }
    return coded;
  });

  const print: ModelPrint = { schema: PRINT_SCHEMA, provider: model.source.provider, members: !!model.members, projects, names, types: out, edges };
  if (model.source.providerVersion) print.providerVersion = model.source.providerVersion;
  if (model.source.analyzedAt) print.analyzedAt = model.source.analyzedAt;
  if (model.source.revision) print.revision = model.source.revision;
  if (use) print.use = use;
  if (options.plan) {
    const lots = printLotsOf(options.plan, (id) => row.get(id));
    if (lots) print.lots = lots;
  }
  return print;
}

/**
 * The print with the lots of a city plan (`ModelPrint.lots`), for a print made before without them or with an older
 * plan: the same print otherwise. Without a plan, or with one whose arrays do not agree, the print has no lots.
 */
export function withPrintLots(print: ModelPrint, plan: CityPlan | null): ModelPrint {
  const { lots: _old, ...rest } = print;
  if (!plan) return rest;
  const { ids } = printIds(print);
  const row = new Map<string, number>();
  for (let r = 0; r < ids.length; r++) if (!row.has(ids[r]!)) row.set(ids[r]!, r);
  const lots = printLotsOf(plan, (id) => row.get(id));
  return lots ? { ...rest, lots } : rest;
}

/** Limits a print read from a file must keep; beyond them it is no print (a broken or foreign file). */
export const PRINT_LIMITS = { types: 2_000_000, projects: 100_000, names: 4_000_000, string: 4_000, edgesPerType: 1_000_000 } as const;

const isInt = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
const isText = (v: unknown, max: number = PRINT_LIMITS.string): v is string => typeof v === "string" && v.length <= max;

/**
 * Checks a print from outside (a file in the home directory, foreign data): every field, index and length. Null when
 * anything is wrong; a print it returns is safe to rebuild (`modelOfPrint`).
 */
export function checkPrint(raw: unknown): ModelPrint | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as Record<string, unknown>;
  if (p.schema !== PRINT_SCHEMA || !isText(p.provider) || typeof p.members !== "boolean") return null;
  for (const k of ["providerVersion", "analyzedAt", "revision"] as const) if (p[k] !== undefined && !isText(p[k])) return null;
  const projects = p.projects;
  const names = p.names;
  const types = p.types;
  const edges = p.edges;
  if (!Array.isArray(projects) || projects.length > PRINT_LIMITS.projects) return null;
  if (!Array.isArray(names) || names.length > PRINT_LIMITS.names || !names.every((s) => isText(s))) return null;
  if (!Array.isArray(types) || types.length > PRINT_LIMITS.types) return null;
  if (!Array.isArray(edges) || edges.length !== types.length) return null;
  const use = p.use;
  if (use !== undefined && (!Array.isArray(use) || use.length !== types.length)) return null;
  if (p.lots !== undefined && !checkPrintLots(p.lots, types.length, PRINT_LIMITS.string)) return null;
  const ids = new Set<string>();
  for (const x of projects) {
    if (!Array.isArray(x) || x.length !== 6) return null;
    if (!isText(x[0]) || x[0] === "" || ids.has(x[0]) || !isText(x[1]) || !isText(x[2]) || !(x[3] === null || isText(x[3])) || !isInt(x[4], 0, 3) || !isText(x[5])) return null;
    ids.add(x[0]);
  }
  const n = types.length;
  for (let r = 0; r < n; r++) {
    const t = types[r] as unknown;
    if (!Array.isArray(t) || t.length !== 15) return null;
    if (!isText(t[0]) || !isText(t[1]) || t[1] === "" || !isText(t[2])) return null;
    if (!isInt(t[3], 0, names.length - 1) || !isInt(t[4], 0, projects.length - 1) || !isInt(t[5], 0, TYPE_KINDS.length - 1) || !isInt(t[6], 0, ACCESS_LEVELS.length - 1)) return null;
    if (!isInt(t[7], 0, Number.MAX_SAFE_INTEGER) || !isInt(t[8], 0, Number.MAX_SAFE_INTEGER)) return null;
    if (!Array.isArray(t[9]) || t[9].length > 1_000 || !t[9].every((f) => isInt(f, 0, names.length - 1))) return null;
    // An outer type stands before or after; it must not be the type itself.
    if (!isInt(t[10], -1, n - 1) || t[10] === r) return null;
    if (typeof t[11] !== "string" || t[11].length % PRINT_HASH_CHARS !== 0 || t[11].length > 4_000_000 || !/^[A-Za-z0-9_-]*$/.test(t[11])) return null;
    if (!isInt(t[12], -1, names.length - 1) || !isInt(t[13], -1, names.length - 1) || (t[14] !== 0 && t[14] !== 1)) return null;
    if (use && !isUseRow(use[r], t[11].length / PRINT_HASH_CHARS)) return null;
    const e = edges[r] as unknown;
    if (!Array.isArray(e) || e.length > PRINT_LIMITS.edgesPerType) return null;
    let v = -1;
    for (let k = 0; k < e.length; k++) {
      const d = e[k];
      if (!isInt(d, k === 0 ? 0 : 1, n * 8)) return null;
      v = k === 0 ? d : v + d;
      if (v >= n * 8 || v % 8 >= EDGE_KINDS.length) return null;
    }
  }
  return raw as ModelPrint;
}

/** The IDs and qualified names of the types of a print, in the order of its rows (some derive from their outer type). */
function printIds(print: ModelPrint): { ids: string[]; qns: string[] } {
  const names = print.names;
  const rows = print.types;
  const ids: string[] = new Array(rows.length);
  const qns: string[] = new Array(rows.length);
  // Qualified names and IDs may derive from the outer type: settled outer first, without recursion (deep nesting).
  const state = new Uint8Array(rows.length);
  for (let start = 0; start < rows.length; start++) {
    if (state[start] === 2) continue;
    const chain: number[] = [];
    let r = start;
    while (r >= 0 && state[r] === 0) {
      state[r] = 1;
      chain.push(r);
      r = rows[r]![10];
    }
    for (let k = chain.length - 1; k >= 0; k--) {
      const i = chain[k]!;
      const t = rows[i]!;
      const outer = t[10];
      // An outer type that is part of a loop (only in a broken print) counts as none.
      const outerQn = outer >= 0 && state[outer] === 2 ? qns[outer] : undefined;
      qns[i] = t[2] !== "" ? t[2] : derivedQn(names[t[3]]!, t[1], outerQn);
      const projectId = print.projects[t[4]]![0];
      const key = projectKey(projectId);
      ids[i] = t[0] !== "" ? t[0] : `t:${key ?? projectId}|${qns[i]}`;
      state[i] = 2;
    }
  }
  return { ids, qns };
}

/**
 * The print as a model for `compareModels` and `cityChanges`: the types with their names, places, sizes and files, one
 * member per signature hash (name and ID end in the hash, so `memberSignature` gives it back), one relation per stored
 * target with one location. It is not a model for anything else.
 */
export function modelOfPrint(print: ModelPrint): Model {
  const names = print.names;
  const projects: Project[] = print.projects.map(([id, name, path, folder, flags, outputKind]) => {
    const p: Project = { id, name, path, folder, isTest: (flags & 1) !== 0, analyzed: (flags & 2) !== 0 };
    if (outputKind === "exe" || outputKind === "library" || outputKind === "test") p.outputKind = outputKind;
    return p;
  });
  const rows = print.types;
  const { ids, qns } = printIds(print);
  const types: TypeNode[] = rows.map((t, i) => {
    const node: TypeNode = {
      id: ids[i]!,
      project: print.projects[t[4]]![0],
      ns: names[t[3]]!,
      name: t[1],
      qualifiedName: qns[i]!,
      kind: TYPE_KINDS[t[5]] as TypeKind,
      access: ACCESS_LEVELS[t[6]] as Access,
      outer: t[10] >= 0 ? ids[t[10]]! : null,
      generated: t[14] === 1,
      files: t[9].map((f) => ({ path: names[f]!, start: 0, end: 0 })),
      metrics: { loc: t[7], members: t[8] },
    };
    if (t[12] >= 0) node.role = { value: names[t[12]]!, source: "fact" };
    if (t[13] >= 0) node.modifiers = names[t[13]]!.split(" ").filter((m) => m !== "");
    return node;
  });
  const edges: Edge[] = [];
  print.edges.forEach((list, from) => {
    let v = -1;
    for (let k = 0; k < list.length; k++) {
      v = k === 0 ? list[k]! : v + list[k]!;
      edges.push({ from: ids[from]!, to: ids[Math.floor(v / 8)]!, kind: EDGE_KINDS[v % 8]!, count: 1 });
    }
  });
  const model: Model = {
    schema: MODEL_SCHEMA,
    source: {
      provider: print.provider,
      solution: "",
      ...(print.providerVersion ? { providerVersion: print.providerVersion } : {}),
      ...(print.analyzedAt ? { analyzedAt: print.analyzedAt } : {}),
      ...(print.revision ? { revision: print.revision } : {}),
    },
    projects,
    types,
    edges,
  };
  if (print.members) {
    const members: Member[] = [];
    rows.forEach((t, i) => {
      const type = ids[i]!;
      const prefix = type.startsWith("t:") ? `m:${type.slice(2)}.` : `m:${type}#`;
      for (let k = 0; k < t[11].length; k += PRINT_HASH_CHARS) {
        const h = t[11].slice(k, k + PRINT_HASH_CHARS);
        members.push({ id: prefix + h, type, name: h, kind: "method", access: "public", file: null, start: 0, end: 0, loc: 0 });
      }
    });
    model.members = members;
  }
  return model;
}

// --- the report -----------------------------------------------------------------------------------

/** How many types of each kind changed since the last visit. Every type counts once, in its strongest kind. */
export interface ChronicleCounts {
  /** New types. */
  added: number;
  /** Types that went (removed, or several new types could be them: `ambiguous` of those). */
  removed: number;
  ambiguous: number;
  /** Types whose own name changed (`ChangedType.from`). */
  renamed: number;
  /** Types that went to another district than the one their district went to. */
  moved: number;
  /** Types renamed only with their namespace or project (the district or city was renamed); said per group. */
  regrouped: number;
  /** Types whose ID changed while name and place stayed (a new version of the analyser): not a change for the user. */
  reidentified: number;
  /**
   * Types that changed in themselves (lines, members, kind, access …) and kept their place and name (or changed only
   * with their group, or only their ID). A renamed or moved type that changed too counts as renamed or moved.
   */
  changed: number;
  /** Of the changed ones: more lines, fewer lines. */
  grown: number;
  shrunk: number;
  /** Types where only the relations to other types changed. */
  relations: number;
  /** Matches on weak evidence among renamed, moved, regrouped and reidentified ones. */
  weak: number;
}

/** A district (namespace in a project) or a city (project) of the report. */
export interface ChronicleGroup {
  /** `~n:<project>|<namespace>` or the project ID, in the new model (the old one for groups that went). */
  id: string;
  /** "Shop.Billing in Shop.Core", the namespace alone where it is named like its project; the project name for a city. */
  name: string;
  /** Types of it in the report (not counting relation-only changes and new IDs). */
  types?: number;
}

/** A group renamed: its old and new name and how many types went with it. */
export interface ChronicleRename {
  from: string;
  to: string;
  /** New ID of the group. */
  id: string;
  types: number;
  /** A district: its namespace alone, before and after (`from` and `to` may name the project as well). */
  namespaces?: [string, string];
  /**
   * In `districts.roots` only: how many other renamed districts lie within this one and were renamed with it
   * (`Shop.Billing.Commands` → `Shop.Invoicing.Commands` within `Shop.Billing` → `Shop.Invoicing`). `types` counts theirs too.
   */
  within?: number;
}

/** A type the report names, the most telling ones first. */
export interface ChronicleType {
  /** ID in the new model; the old ID for a type that went. */
  id: string;
  qualifiedName: string;
  kind: "added" | "removed" | "ambiguous" | "moved" | "renamed" | "changed";
  /** Renamed or moved: the qualified name before. */
  from?: string;
  /** Lines before and after. */
  lines?: [number, number];
  /** Member signatures added and removed. */
  members?: [number, number];
  weak?: true;
}

/** What changed between the print of the last visit and the print of now. Plain JSON. */
export interface ChronicleReport {
  /** The analyses compared: when each was made (ISO, "" unknown), how many types, and the provider version. */
  before: { analyzedAt: string; types: number; provider: string };
  after: { analyzedAt: string; types: number; provider: string };
  counts: ChronicleCounts;
  /**
   * Districts with the most changed, new, moved and removed types, most first (at most `CHRONICLE_HOT_MAX`), and cities
   * with them (`cities`).
   */
  hot: ChronicleGroup[];
  hotCities: ChronicleGroup[];
  /**
   * Districts and cities that are new, gone or renamed (lists at most `CHRONICLE_LIST_MAX`; `count` all). `roots`: the
   * renamed districts with those renamed within them folded in (one namespace renamed with its sub-namespaces is one
   * root), largest first; absent in reports of an older version, where every rename is its own root.
   */
  districts: {
    added: ChronicleGroup[];
    removed: ChronicleGroup[];
    renamed: ChronicleRename[];
    roots?: ChronicleRename[];
    count: { added: number; removed: number; renamed: number; roots?: number };
  };
  cities: { added: ChronicleGroup[]; removed: ChronicleGroup[]; renamed: ChronicleRename[] };
  /** Solution folders renamed. */
  regions: { from: string; to: string }[];
  /** New relations between projects against the layer direction, new or grown cycles of projects and of districts. */
  architecture: { layering: number; projectCycles: number; districtCycles: number };
  /** The most telling types (at most `CHRONICLE_TYPES_MAX`). */
  types: ChronicleType[];
  /** Per building, for the lens Changes in the window (`cityChanges` of the two prints; at most `CHRONICLE_CITY_MAX` entries, no lots). */
  city: CityChanges;
  /** The analyser changed between the two (another provider or version). Many differences may come from it. */
  providerChanged?: true;
  /**
   * Types and members whose use crossed the line between used and a candidate (`chronicle-usage.ts`). Absent when
   * either print has no state of use (an analysis without it, a print of an older version): nothing is said then.
   */
  usage?: ChronicleUsage;
  /** Lots left free by types that went from a district that stays: brownfields. Absent when there are none. */
  brownfields?: ChronicleBrownfields;
  /**
   * New buildings that stand on a brownfield the city had at the last visit, read from the city plans of both
   * (`chronicle-lots.ts`). Absent when there are none, and when either side has no plan (a print of an older version, a
   * chronicle made without the plan): nothing is said then.
   */
  built?: ChronicleBuilt;
}

/**
 * Brownfields of the last visit built on since: new buildings (new types, or types moved here from
 * another district) on a lot the city plan of the last visit listed as a brownfield, in a district the layout carried
 * forward. A district laid out anew, or a city surveyed anew, says nothing.
 */
export interface ChronicleBuilt {
  /** New buildings on brownfields of the last visit. */
  count: number;
  /** Of them, types that moved here from another district. */
  moved: number;
  /** Some of them, by district and name (at most `CHRONICLE_BUILT_MAX`). */
  types: ChronicleBuiltType[];
}

/** A new building on a brownfield of the last visit. */
export interface ChronicleBuiltType {
  /** ID in the new model. */
  id: string;
  qualifiedName: string;
  /** Its district: ID in the new model and name ("Shop.Billing in Shop.Core"). */
  districtId: string;
  district: string;
  /** Its type moved here from another district. */
  moved?: true;
}

/**
 * Lots left free since the last visit, by the rule of the city plan (`layout/plan.ts`): a type removed (or
 * gone with several candidates) leaves its lot as a brownfield, and so does a type moved to another district at its
 * old lot. Not counted: types of a district or city that went as a whole (the district gives way, no brownfield),
 * types that went with a renamed namespace or project, renamed types and new IDs (they keep their lots). Read from the
 * comparison of the models, never from the layout, so a city laid out anew or a lot moved in the build mode makes no
 * brownfield here. A new building may take such a lot later (or at once, with the same footprint).
 */
export interface ChronicleBrownfields {
  /** Lots left free in all. */
  left: number;
  /** Of them, by types moved to another district. */
  moved: number;
  /** Districts with the most, in the new model, most first (at most `CHRONICLE_HOT_MAX`). */
  districts: ChronicleGroup[];
  /** All districts with brownfields. */
  count: number;
}

export const CHRONICLE_HOT_MAX = 5;
export const CHRONICLE_LIST_MAX = 20;
export const CHRONICLE_TYPES_MAX = 30;
/** Entries per building sent to the window; beyond it relation-only ones go first (`cityChanges`). */
export const CHRONICLE_CITY_MAX = 5_000;
/** New buildings on brownfields the report names (`ChronicleBuilt.types`). */
export const CHRONICLE_BUILT_MAX = 10;

export interface ChronicleOptions {
  /** When the last visit ended (ISO): `CityChanges.since`. */
  since: string;
  /** Entries per building (default `CHRONICLE_CITY_MAX`). */
  cityMax?: number;
  /**
   * The city plan of the city shown with `after`: with the lots of the print `before` (`ModelPrint.lots`) it tells which
   * new buildings stand on a brownfield of the last visit (`ChronicleReport.built`). Without it nothing is said of that.
   */
  plan?: CityPlan | null;
}

/** "Shop.Billing in Shop.Core"; the global namespace by name; the namespace alone where it is named like its project. */
function placeName(ns: string, project: string): string {
  if (ns === project) return ns;
  return `${ns === "" ? "the global namespace" : ns} in ${project}`;
}

function providerOf(p: ModelPrint): string {
  return p.providerVersion ? `${p.provider} ${p.providerVersion}` : p.provider;
}

/** The chronicle of two prints: what the print `after` has that `before` had not, and the other way round. */
export function chronicleOf(before: ModelPrint, after: ModelPrint, options: ChronicleOptions): ChronicleReport {
  const b = modelOfPrint(before);
  const a = modelOfPrint(after);
  const c = compareModels(b, a);
  // The counts and groups come from all entries; the list for the window is cut afterwards.
  const all = cityChanges(c, b, a, { since: options.since, max: Number.MAX_SAFE_INTEGER, memberHashes: true });
  return reportOf(c, b, a, before, after, capCity(all, options.cityMax ?? CHRONICLE_CITY_MAX), all.types, options.plan ?? null);
}

/** The list per building cut to `max` entries the way `cityChanges` cuts it: gone ones and the strongest kinds stay. */
function capCity(all: CityChanges, max: number): CityChanges {
  if (all.types.length + all.gone.length <= max) return all;
  const rank = (e: ChangedType) => CHANGE_KINDS.indexOf(e.kind);
  const types = [...all.types].sort((x, y) => rank(x) - rank(y) || compareStrings(x.id, y.id));
  const room = Math.max(0, max - Math.min(all.gone.length, max));
  const omitted = types.length - Math.min(room, types.length) + Math.max(0, all.gone.length - max);
  const kept = types.slice(0, room).sort((x, y) => compareStrings(x.id, y.id));
  return { since: all.since, types: kept, gone: all.gone.slice(0, max), counts: all.counts, ...(omitted > 0 ? { omitted } : {}), ...(all.members ? { members: true as const } : {}) };
}

/** The entry without `files` among its other fields. */
function withoutFiles(e: ChangedType): ChangedType {
  if (!e.fields?.includes("files")) return e;
  const fields = e.fields.filter((f) => f !== "files");
  const { fields: _f, ...rest } = e;
  return fields.length > 0 ? { ...rest, fields } : rest;
}

/**
 * New or grown cycles, without those that only took the new keys of renamed districts or projects: the comparison
 * keys the cycles of the old model by matched projects, so a cycle in a renamed namespace shows as gone and new.
 */
function newCycles(list: readonly CycleChange[], after: (key: string) => string): number {
  const gone = new Set(list.filter((x) => x.state === "gone").map((x) => x.members.map(after).sort(compareStrings).join("\n")));
  return list.filter((x) => x.state === "changed" || (x.state === "new" && !gone.has(x.members.join("\n")))).length;
}

function reportOf(c: ModelComparison, b: Model, a: Model, pb: ModelPrint, pa: ModelPrint, city: CityChanges, entries: readonly ChangedType[], plan: CityPlan | null): ChronicleReport {
  const index = comparisonIndex(c);
  const oldProject = new Map(b.projects.map((p) => [p.id, p.name]));
  const newProject = new Map(a.projects.map((p) => [p.id, p.name]));
  const oldType = new Map(b.types.map((t) => [t.id, t]));
  const newType = new Map(a.types.map((t) => [t.id, t]));
  const districtOf = (t: TypeNode) => namespaceId(t.project, t.ns);
  const oldDistrictName = new Map<string, string>();
  const newDistrictName = new Map<string, string>();
  const oldDistrictTypes = new Map<string, number>();
  const newDistrictTypes = new Map<string, number>();
  for (const t of b.types) {
    const k = districtOf(t);
    oldDistrictName.set(k, placeName(t.ns, oldProject.get(t.project) ?? t.project));
    oldDistrictTypes.set(k, (oldDistrictTypes.get(k) ?? 0) + 1);
  }
  for (const t of a.types) {
    const k = districtOf(t);
    newDistrictName.set(k, placeName(t.ns, newProject.get(t.project) ?? t.project));
    newDistrictTypes.set(k, (newDistrictTypes.get(k) ?? 0) + 1);
  }

  const counts: ChronicleCounts = { added: 0, removed: c.types.removed.length + c.types.ambiguous.length, ambiguous: c.types.ambiguous.length, renamed: 0, moved: 0, regrouped: 0, reidentified: 0, changed: 0, grown: 0, shrunk: 0, relations: 0, weak: 0 };
  // Per district of the new model (the old one for types that went): types that count, for the hot list.
  const hot = new Map<string, number>();
  const hotCity = new Map<string, number>();
  const bump = (district: string, project: string) => {
    hot.set(district, (hot.get(district) ?? 0) + 1);
    hotCity.set(project, (hotCity.get(project) ?? 0) + 1);
  };
  const named: ChronicleType[] = [];
  const weight = new Map<ChronicleType, number>();
  for (const e of entries) {
    const t = newType.get(e.id);
    const counted = (): void => {
      if (t) bump(districtOf(t), t.project);
    };
    if (e.kind === "relations") {
      counts.relations++;
      continue;
    }
    // A type renamed or moved with its file: the file alone is no change of the type itself.
    const content = e.kind === "added" || e.kind === "changed" ? contentChanged(e) : contentChanged(withoutFiles(e));
    if (e.weak) counts.weak++;
    let kind: ChronicleType["kind"] | null = null;
    let w = 0;
    if (e.kind === "added") {
      counts.added++;
      kind = "added";
      w = 3;
    } else if (e.kind === "moved") {
      counts.moved++;
      kind = "moved";
      w = 4;
    } else if (e.kind === "renamed") {
      if (e.from !== undefined) {
        counts.renamed++;
        kind = "renamed";
        w = 4;
      } else if (e.fromPlace !== undefined) counts.regrouped++;
      else counts.reidentified++;
      if (kind === null && content) {
        kind = "changed";
        w = 1;
      }
    } else if (content) {
      kind = "changed";
      w = 1;
    }
    if (kind === null) continue;
    if (kind === "changed") {
      counts.changed++;
      if (e.lines && e.lines[1] > e.lines[0]) counts.grown++;
      else if (e.lines && e.lines[1] < e.lines[0]) counts.shrunk++;
    }
    counted();
    const item: ChronicleType = { id: e.id, qualifiedName: t?.qualifiedName ?? e.id, kind };
    if (e.from !== undefined && (kind === "renamed" || kind === "moved")) item.from = e.from;
    else if (kind === "moved" && e.fromPlace !== undefined) item.from = e.fromPlace;
    if (e.lines) item.lines = [e.lines[0], e.lines[1]];
    if (e.members) item.members = [e.members[0], e.members[1]];
    if (e.weak) item.weak = true;
    // The size of the change orders the changed ones: lines and members that came or went.
    const size = (e.lines ? Math.abs(e.lines[1] - e.lines[0]) : 0) + 5 * (e.members ? e.members[0] + e.members[1] : 0);
    weight.set(item, w * 1e9 + size);
    named.push(item);
  }
  for (const g of city.gone) {
    const t = oldType.get(g.id);
    const kind = g.candidates ? "ambiguous" : "removed";
    if (t) {
      // Counted where its district went, or where it was when the district went too.
      const at = index.groupAfterOf(districtOf(t));
      bump(at, index.groupAfterOf(t.project));
    }
    const item: ChronicleType = { id: g.id, qualifiedName: g.qualifiedName, kind, lines: [g.lines, 0] };
    weight.set(item, 2 * 1e9 + g.lines);
    named.push(item);
  }
  // The list per building may have been cut, but `gone` stays whole there: removed counts come from the comparison.
  named.sort((x, y) => weight.get(y)! - weight.get(x)! || compareStrings(x.qualifiedName, y.qualifiedName));

  const districtName = (k: string) => newDistrictName.get(k) ?? oldDistrictName.get(k) ?? k;
  const cityName = (id: string) => newProject.get(id) ?? oldProject.get(id) ?? id;
  const ranked = (m: Map<string, number>, name: (k: string) => string): ChronicleGroup[] =>
    [...m]
      .sort((x, y) => y[1] - x[1] || compareStrings(name(x[0]), name(y[0])))
      .slice(0, CHRONICLE_HOT_MAX)
      .map(([id, types]) => ({ id, name: name(id), types }));

  // Districts: new are those no old district went to; gone are those that went nowhere in the new model. A district of
  // a renamed city whose namespace stayed or changed the way the project's name did is renamed with it: the city says it.
  const projectRename = new Map(c.projects.matched.filter((p) => p.changes.name).map((p) => [p.after, p.changes.name!]));
  const nsOf = (k: string) => k.slice(k.lastIndexOf("|") + 1);
  const projectOf = (k: string) => k.slice(3, k.lastIndexOf("|"));
  const withCity = (from: string, to: string): boolean => {
    const rename = projectRename.get(projectOf(to));
    if (!rename) return false;
    const x = nsOf(from);
    const y = nsOf(to);
    const swapped = x === rename.before ? rename.after : x.startsWith(`${rename.before}.`) ? rename.after + x.slice(rename.before.length) : x;
    return x === y || swapped === y;
  };
  // The districts of a city that is new or gone are said by the city.
  const newCity = new Set(c.projects.added.map((p) => p.id));
  const goneCity = new Set(c.projects.removed.map((p) => p.id));
  const reached = new Set<string>();
  const renamedDistricts: ChronicleRename[] = [];
  /** Old district key → its rename. */
  const renamedFrom = new Map<string, ChronicleRename>();
  const goneDistricts: ChronicleGroup[] = [];
  for (const k of oldDistrictName.keys()) {
    const to = index.groupAfterOf(k);
    if (newDistrictName.has(to)) {
      reached.add(to);
      if (to !== k && oldDistrictName.get(k) !== newDistrictName.get(to) && !withCity(k, to)) {
        // The namespaces alone say it when the district stayed in its project.
        const rename: ChronicleRename = { from: oldDistrictName.get(k)!, to: newDistrictName.get(to)!, id: to, types: oldDistrictTypes.get(k) ?? 0 };
        if (projectOf(k) === projectOf(to)) rename.namespaces = [nsOf(k), nsOf(to)];
        renamedDistricts.push(rename);
        renamedFrom.set(k, rename);
      }
    } else if (!goneCity.has(projectOf(k))) goneDistricts.push({ id: k, name: oldDistrictName.get(k)!, types: oldDistrictTypes.get(k) ?? 0 });
  }
  const newDistricts: ChronicleGroup[] = [];
  for (const k of newDistrictName.keys()) if (!reached.has(k) && !oldDistrictName.has(k) && !newCity.has(projectOf(k))) newDistricts.push({ id: k, name: newDistrictName.get(k)!, types: newDistrictTypes.get(k) ?? 0 });
  const bySize = (x: { types?: number; name: string }, y: { types?: number; name: string }) => (y.types ?? 0) - (x.types ?? 0) || compareStrings(x.name, y.name);
  renamedDistricts.sort((x, y) => y.types - x.types || compareStrings(x.to, y.to));
  const roots = renameRoots(renamedFrom);
  goneDistricts.sort(bySize);
  newDistricts.sort(bySize);

  const projectTypes = (m: Model) => {
    const n = new Map<string, number>();
    for (const t of m.types) n.set(t.project, (n.get(t.project) ?? 0) + 1);
    return n;
  };
  const oldCityTypes = projectTypes(b);
  const newCityTypes = projectTypes(a);
  const cities = {
    added: c.projects.added.map((p) => ({ id: p.id, name: p.name, types: newCityTypes.get(p.id) ?? 0 })).sort(bySize).slice(0, CHRONICLE_LIST_MAX),
    removed: c.projects.removed.map((p) => ({ id: p.id, name: p.name, types: oldCityTypes.get(p.id) ?? 0 })).sort(bySize).slice(0, CHRONICLE_LIST_MAX),
    renamed: c.projects.matched
      .filter((p) => p.changes.name)
      .map((p) => ({ from: p.changes.name!.before, to: p.changes.name!.after, id: p.after, types: newCityTypes.get(p.after) ?? 0 }))
      .sort((x, y) => y.types - x.types || compareStrings(x.to, y.to))
      .slice(0, CHRONICLE_LIST_MAX),
  };

  const report: ChronicleReport = {
    before: { analyzedAt: pb.analyzedAt ?? "", types: b.types.length, provider: providerOf(pb) },
    after: { analyzedAt: pa.analyzedAt ?? "", types: a.types.length, provider: providerOf(pa) },
    counts,
    hot: ranked(hot, districtName),
    hotCities: ranked(hotCity, cityName),
    districts: {
      added: newDistricts.slice(0, CHRONICLE_LIST_MAX),
      removed: goneDistricts.slice(0, CHRONICLE_LIST_MAX),
      renamed: renamedDistricts.slice(0, CHRONICLE_LIST_MAX),
      roots: roots.slice(0, CHRONICLE_LIST_MAX),
      count: { added: newDistricts.length, removed: goneDistricts.length, renamed: renamedDistricts.length, roots: roots.length },
    },
    cities,
    regions: (c.regions ?? []).map((r) => ({ from: r.before.slice(3), to: r.after.slice(3) })).slice(0, CHRONICLE_LIST_MAX),
    architecture: {
      layering: c.layering.length,
      projectCycles: newCycles(c.cycles.projects, (k) => index.groupAfterOf(k)),
      districtCycles: newCycles(c.cycles.districts, (k) => index.groupAfterOf(k)),
    },
    types: named.slice(0, CHRONICLE_TYPES_MAX),
    city,
  };
  if (providerOf(pb) !== providerOf(pa)) report.providerChanged = true;

  // The state of use of the types both prints judged (`chronicle-usage.ts`).
  const weak = new Set(c.types.matched.filter((p) => p.match.confidence === "low").map((p) => p.after));
  const beforeRow = new Map(b.types.map((t, i) => [t.id, i]));
  const usage = usageChanges({
    before: pb.use,
    after: pa.use,
    sigsBefore: (r) => pb.types[r]![11],
    sigsAfter: (r) => pa.types[r]![11],
    members: pb.members && pa.members,
    hashChars: PRINT_HASH_CHARS,
    afterTypes: a.types,
    beforeRow: (id) => beforeRow.get(id),
    beforeOf: index.beforeOf,
    weak: (id) => weak.has(id),
  });
  if (usage) report.usage = usage;

  // Brownfields: the lots of types that went or moved away, in districts that stay (`ChronicleBrownfields`).
  const brown = new Map<string, number>();
  let left = 0;
  let movedAway = 0;
  const leave = (t: TypeNode | undefined): boolean => {
    if (!t) return false;
    const at = index.groupAfterOf(districtOf(t));
    if (!newDistrictName.has(at)) return false;
    brown.set(at, (brown.get(at) ?? 0) + 1);
    left++;
    return true;
  };
  for (const x of c.types.removed) leave(oldType.get(x.id));
  for (const x of c.types.ambiguous) leave(oldType.get(x.before.id));
  for (const e of entries) {
    if (e.kind !== "moved") continue;
    const old = index.beforeOf(e.id);
    if (old !== undefined && leave(oldType.get(old))) movedAway++;
  }
  if (left > 0) report.brownfields = { left, moved: movedAway, districts: ranked(brown, districtName), count: brown.size };

  // Brownfields of the last visit built on: from the city plans of both sides, never guessed (`chronicle-lots.ts`).
  if (plan && pb.lots) {
    const built = builtOnBrownfields({
      before: pb.lots,
      beforeId: (r) => b.types[r]?.id,
      plan,
      afterOf: index.afterOf,
      beforeOf: index.beforeOf,
      groupAfterOf: (k) => index.groupAfterOf(k),
      beforeDistrict: (id) => {
        const t = oldType.get(id);
        return t ? districtOf(t) : undefined;
      },
    });
    if (built && built.length > 0) {
      const types: ChronicleBuiltType[] = built.map((x) => {
        const item: ChronicleBuiltType = { id: x.id, qualifiedName: newType.get(x.id)?.qualifiedName ?? x.id, districtId: x.district, district: districtName(x.district) };
        if (x.moved) item.moved = true;
        return item;
      });
      types.sort((x, y) => compareStrings(x.district, y.district) || compareStrings(x.qualifiedName, y.qualifiedName));
      report.built = { count: built.length, moved: built.filter((x) => x.moved).length, types: types.slice(0, CHRONICLE_BUILT_MAX) };
    }
  }
  return report;
}

/**
 * The renamed districts with those renamed within them folded in: `Shop.Billing.Commands` → `Shop.Invoicing.Commands`
 * lies within `Shop.Billing` → `Shop.Invoicing` when both are in the same project before and after, and the rest of
 * its namespace stayed. A namespace between them without types of its own (no district) does not break the chain.
 * Largest first. `renamedFrom`: old district key (`~n:<project>|<namespace>`) → its rename.
 */
function renameRoots(renamedFrom: ReadonlyMap<string, ChronicleRename>): ChronicleRename[] {
  const projectOf = (k: string) => k.slice(0, k.lastIndexOf("|"));
  const rootOf = (k: string, x: ChronicleRename): string => {
    // Only a district that stayed in its project lies within another one.
    if (!x.namespaces) return k;
    const [ns, to] = x.namespaces;
    const project = projectOf(k);
    let root = k;
    for (let dot = ns.lastIndexOf("."); dot > 0; dot = ns.lastIndexOf(".", dot - 1)) {
      const up = renamedFrom.get(`${project}|${ns.slice(0, dot)}`);
      if (!up?.namespaces || projectOf(up.id) !== project) continue;
      const [upFrom, upTo] = up.namespaces!;
      if (to === upTo + ns.slice(upFrom.length)) root = `${project}|${upFrom}`;
    }
    return root;
  };
  const roots = new Map<string, ChronicleRename>();
  for (const [k, x] of renamedFrom) {
    const r = rootOf(k, x);
    const top = renamedFrom.get(r)!;
    const into = roots.get(r) ?? roots.set(r, { ...top, types: 0, within: 0 }).get(r)!;
    into.types += x.types;
    if (r !== k) into.within!++;
  }
  return [...roots.values()].sort((x, y) => y.types - x.types || compareStrings(x.to, y.to));
}

// --- sentences --------------------------------------------------------------------------------------

const num = (v: number) => v.toLocaleString("en-US");
const plural = (v: number, one: string, many: string) => `${num(v)} ${v === 1 ? one : many}`;

/** Changes that count for the user: the types that changed, came, went, were renamed or moved. */
export function chronicleTotal(c: ChronicleCounts): number {
  return c.added + c.removed + c.renamed + c.moved + c.changed;
}

/** The renamed districts with those renamed within them folded in (an older report: every rename on its own). */
export function chronicleDistrictRoots(d: ChronicleReport["districts"]): { roots: readonly ChronicleRename[]; count: number } {
  return d.roots ? { roots: d.roots, count: d.count.roots ?? d.roots.length } : { roots: d.renamed, count: d.count.renamed };
}

/** "Shop.Billing → Shop.Invoicing": the namespaces alone where the district stayed in its project. */
const renamePair = (x: ChronicleRename) => (x.namespaces ? `${x.namespaces[0]} → ${x.namespaces[1]}` : `${x.from} → ${x.to}`);

/**
 * Renamed districts in a few words for the sentence: "district Shop.Billing in Shop.Core is now Shop.Invoicing", "6
 * districts renamed: Shop.Billing → Shop.Invoicing and the namespaces within it", "9 districts renamed, e.g. A → B".
 */
function districtRenameText(d: ChronicleReport["districts"]): string {
  const n = d.count.renamed;
  if (n === 0) return "";
  const { roots, count } = chronicleDistrictRoots(d);
  const first = roots[0] ?? d.renamed[0];
  if (!first) return `${plural(n, "district", "districts")} renamed`;
  if (n === 1) return `district ${first.from} is now ${first.namespaces ? first.namespaces[1] : first.to}`;
  // The same rename in several cities is one pair of words.
  const pairs = [...new Set(roots.map(renamePair))];
  if (count === 1) return `${num(n)} districts renamed: ${pairs[0]} and the namespaces within it`;
  if (count === roots.length && pairs.length === 1) return `${num(n)} districts renamed: ${pairs[0]} in ${num(count)} cities`;
  if (count === 2) return `${num(n)} districts renamed: ${pairs[0]} and ${pairs[1]}`;
  return `${num(n)} districts renamed, e.g. ${pairs[0]}`;
}

function joinWords(list: readonly string[]): string {
  if (list.length <= 1) return list.join("");
  return `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
}

/**
 * The report in one sentence without its date: "3 types changed (2 grew, 1 shrank), 1 new, 2 removed; most in
 * Shop.Billing in Shop.Core". "nothing changed" when nothing did. Groups renamed or new come next, then what the
 * architecture says; a new version of the analyser and new IDs are named, never counted as changes.
 */
export function chronicleSummary(r: ChronicleReport): string {
  const c = r.counts;
  const parts: string[] = [];
  // The first part names the noun: "3 types changed, 1 new", "1 new type, 2 removed", "2 types removed".
  const add = (v: number, word: string, newFirst = false) => {
    if (v <= 0) return;
    const noun = v === 1 ? "type" : "types";
    parts.push(parts.length > 0 ? `${num(v)} ${word}` : newFirst ? `${num(v)} ${word} ${noun}` : `${num(v)} ${noun} ${word}`);
  };
  const how: string[] = [];
  if (c.grown > 0) how.push(`${num(c.grown)} grew`);
  if (c.shrunk > 0) how.push(`${num(c.shrunk)} shrank`);
  add(c.changed, "changed");
  if (c.changed > 0 && how.length > 0) parts[0] += ` (${how.join(", ")})`;
  add(c.added, "new", true);
  add(c.removed, "removed");
  const d = r.districts;
  // Beside renamed districts or cities, "3 renamed" would read as theirs: the types say so.
  const groupsRenamed = d.count.renamed + r.cities.renamed.length > 0;
  add(c.renamed, groupsRenamed && parts.length > 0 ? `${c.renamed === 1 ? "type" : "types"} renamed` : "renamed");
  add(c.moved, "moved");
  const groups: string[] = [];
  const cityCount = r.cities.renamed.length;
  if (cityCount === 1 || cityCount === 2) for (const x of r.cities.renamed) groups.push(`city ${x.from} is now ${x.to}`);
  else if (cityCount > 2) groups.push(`${num(cityCount)}${cityCount >= CHRONICLE_LIST_MAX ? " or more" : ""} cities renamed, e.g. ${r.cities.renamed[0]!.from} → ${r.cities.renamed[0]!.to}`);
  const districts = districtRenameText(d);
  if (districts) groups.push(districts);
  if (r.cities.added.length > 0) groups.push(`new ${r.cities.added.length === 1 ? "city" : "cities"} ${joinWords(r.cities.added.slice(0, 3).map((x) => x.name))}${r.cities.added.length > 3 ? " and more" : ""}`);
  if (r.cities.removed.length > 0) groups.push(`${r.cities.removed.length === 1 ? "city" : "cities"} ${joinWords(r.cities.removed.slice(0, 3).map((x) => x.name))}${r.cities.removed.length > 3 ? " and more" : ""} gone`);
  if (d.count.added > 0) groups.push(d.count.added === 1 ? `new district ${d.added[0]!.name}` : `${num(d.count.added)} new districts`);
  if (d.count.removed > 0) groups.push(d.count.removed === 1 ? `district ${d.removed[0]!.name} gone` : `${num(d.count.removed)} districts gone`);
  const arch: string[] = [];
  if (r.architecture.layering > 0) arch.push(plural(r.architecture.layering, "new dependency against the layers", "new dependencies against the layers"));
  const cycles = r.architecture.projectCycles + r.architecture.districtCycles;
  if (cycles > 0) arch.push(plural(cycles, "new or grown cycle", "new or grown cycles"));

  const use = r.usage ? chronicleUseText(r.usage) : "";
  let text = parts.length > 0 ? parts.join(", ") : groups.length > 0 || arch.length > 0 || use ? "no type changed in itself" : "nothing changed";
  const top = r.hot[0];
  if (top && top.types !== undefined && top.types >= 2 && parts.length > 0) {
    const second = r.hot[1];
    if (!second || (second.types ?? 0) < top.types) text += `; most in ${top.name}`;
  }
  if (groups.length > 0) text += `; ${groups.join(", ")}`;
  if (arch.length > 0) text += `; ${arch.join(", ")}`;
  if (use) text += `; ${use}`;
  if (c.reidentified > 0) text += `; ${plural(c.reidentified, "type has", "types have")} a new ID with the same name`;
  if (r.providerChanged) text += ` (the analyser changed, ${r.before.provider} → ${r.after.provider}: some differences may come from it)`;
  return text;
}

/** The longer text for `look` with details: the summary, then the groups, the architecture and the types by name and ID. */
export function chronicleLines(r: ChronicleReport, options: { types?: number } = {}): string[] {
  const c = r.counts;
  const out: string[] = [];
  // Groups are named when one of them has several; one change in each says nothing about where.
  const hot = (r.hot[0]?.types ?? 0) >= 2 ? r.hot.filter((g) => (g.types ?? 0) > 0) : [];
  if (hot.length > 0) out.push(`Most changes in: ${hot.map((g) => `${g.name} (${num(g.types!)})`).join(", ")}.`);
  const cities = (r.hotCities[0]?.types ?? 0) >= 2 ? r.hotCities.filter((g) => (g.types ?? 0) > 0) : [];
  if (cities.length > 1) out.push(`By city: ${cities.map((g) => `${g.name} (${num(g.types!)})`).join(", ")}.`);
  const d = r.districts;
  if (r.cities.renamed.length > 0) out.push(`Cities renamed: ${r.cities.renamed.map((x) => `${x.from} → ${x.to} (${plural(x.types, "type", "types")})`).join("; ")}.`);
  if (r.cities.added.length > 0) out.push(`New cities: ${r.cities.added.map((x) => `${x.name} (${plural(x.types ?? 0, "type", "types")})`).join(", ")}.`);
  if (r.cities.removed.length > 0) out.push(`Cities gone: ${r.cities.removed.map((x) => `${x.name} (${plural(x.types ?? 0, "type", "types")})`).join(", ")}.`);
  if (d.renamed.length > 0) {
    const { roots, count } = chronicleDistrictRoots(d);
    out.push(`Districts renamed (${num(d.count.renamed)}): ${roots.map((x) => `${x.from} → ${x.to} (${chronicleRenameBits(x)})`).join("; ")}${count > roots.length ? "; …" : ""}.`);
  }
  if (d.added.length > 0) out.push(`New districts (${num(d.count.added)}): ${d.added.map((x) => x.name).join(", ")}${d.count.added > d.added.length ? ", …" : ""}.`);
  if (d.removed.length > 0) out.push(`Districts gone (${num(d.count.removed)}): ${d.removed.map((x) => x.name).join(", ")}${d.count.removed > d.removed.length ? ", …" : ""}.`);
  if (r.regions.length > 0) out.push(`Solution folders renamed: ${r.regions.map((x) => `${x.from} → ${x.to}`).join("; ")}.`);
  if (c.regrouped > 0) out.push(`${plural(c.regrouped, "type went", "types went")} with a renamed namespace or project (kept their lots).`);
  if (c.reidentified > 0) out.push(`${plural(c.reidentified, "type has", "types have")} a new ID, name and place unchanged: the analyser names them anew; not counted as changes.`);
  if (c.relations > 0) out.push(`${plural(c.relations, "type has", "types have")} other relations only.`);
  if (c.weak > 0) out.push(`${plural(c.weak, "match rests", "matches rest")} on weak evidence: an estimate, not a fact.`);
  const a = r.architecture;
  if (a.layering + a.projectCycles + a.districtCycles > 0) {
    const bits: string[] = [];
    if (a.layering > 0) bits.push(plural(a.layering, "new project dependency against the layers", "new project dependencies against the layers"));
    if (a.projectCycles > 0) bits.push(plural(a.projectCycles, "new or grown cycle of projects", "new or grown cycles of projects"));
    if (a.districtCycles > 0) bits.push(plural(a.districtCycles, "new or grown cycle of districts", "new or grown cycles of districts"));
    out.push(`Architecture: ${bits.join(", ")} (the lens architecture shows them).`);
  }
  if (r.usage) out.push(...chronicleUseLines(r.usage, options.types ?? CHRONICLE_USE_MAX));
  if (r.brownfields) out.push(chronicleBrownfieldLine(r.brownfields));
  if (r.built) out.push(chronicleBuiltLine(r.built));
  const shown = r.types.slice(0, options.types ?? CHRONICLE_TYPES_MAX);
  if (shown.length > 0) {
    out.push("Types:");
    for (const t of shown) out.push(`- ${chronicleTypeLine(t)}`);
    const total = chronicleTotal(c);
    if (total > shown.length) out.push(`- and ${num(total - shown.length)} more`);
  }
  return out;
}

/** What a line of renamed districts says in brackets: "with 5 namespaces within it, 76 types", "12 types". */
export function chronicleRenameBits(x: ChronicleRename): string {
  const within = x.within ?? 0;
  return `${within > 0 ? `with ${plural(within, "namespace", "namespaces")} within it, ` : ""}${plural(x.types, "type", "types")}`;
}

/** "1 type and 3 members", "3 members", "1 type"; "" for none. */
function useWords(types: number, members: number): string {
  const bits: string[] = [];
  if (types > 0) bits.push(plural(types, "type", "types"));
  if (members > 0) bits.push(plural(members, "member", "members"));
  return bits.join(" and ");
}

/** The changes of use in a few words for the sentence: "1 type and 3 members no longer used, 2 members now used"; "" for none. */
export function chronicleUseText(u: ChronicleUsage): string {
  const x = useTotals(u);
  const out: string[] = [];
  const lost = useWords(x.lostTypes, x.lostMembers);
  const gained = useWords(x.gainedTypes, x.gainedMembers);
  if (lost) out.push(`${lost} no longer used`);
  if (gained) out.push(`${gained} now used`);
  return out.join(", ");
}

/** What a type of the use list says in brackets: "no longer used", "used by tests only now", "2 members no longer used, 1 now used". */
export function chronicleUseBits(t: ChronicleUseType): string {
  if (t.type === "unused") return "no longer used";
  if (t.type === "testsOnly") return "used by tests only now";
  if (t.type === "used") return "now used";
  const [lost, gained] = t.members ?? [0, 0];
  const bits: string[] = [];
  if (lost > 0) bits.push(`${plural(lost, "member", "members")} no longer used`);
  if (gained > 0) bits.push(lost > 0 ? `${num(gained)} now used` : `${plural(gained, "member", "members")} now used`);
  return bits.join(", ");
}

/**
 * The lines of `look` for the changes of use: what changed in all, then up to `max` types by name and ID. None when
 * nothing changed. "State of use: no longer used (1 type and 3 members, 2 only in tests), now used (2
 * members)."
 */
export function chronicleUseLines(u: ChronicleUsage, max: number = CHRONICLE_USE_MAX): string[] {
  const x = useTotals(u);
  const out: string[] = [];
  const parts: string[] = [];
  const lost = useWords(x.lostTypes, x.lostMembers);
  const tests = u.types.testsOnly + (u.members?.testsOnly ?? 0);
  if (lost) parts.push(`no longer used (${lost}${tests > 0 ? `, ${num(tests)} only in tests` : ""})`);
  const gained = useWords(x.gainedTypes, x.gainedMembers);
  if (gained) parts.push(`now used (${gained})`);
  if (parts.length > 0) out.push(`State of use: ${parts.join(", ")}.`);
  const shown = u.list.slice(0, Math.max(0, max));
  if (shown.length > 0) {
    out.push("Use changed:");
    for (const t of shown) out.push(`- ${t.qualifiedName} = ${t.id} (${chronicleUseBits(t)})`);
    if (u.count > shown.length) out.push(`- and ${num(u.count - shown.length)} more`);
  }
  return out;
}

/** The title of the brownfields: "Brownfields (3 lots left free, 1 of them by a type moved away)". */
export function chronicleBrownfieldTitle(b: ChronicleBrownfields): string {
  const moved = b.moved > 0 ? `, ${num(b.moved)} of them by ${b.moved === 1 ? "a type" : "types"} moved away` : "";
  return `Brownfields (${plural(b.left, "lot", "lots")} left free${moved})`;
}

/** "Brownfields (3 lots left free, 1 of them by a type moved away): Shop.Billing in Shop.Core (2), Shop.Tax in Shop.Core (1)." */
export function chronicleBrownfieldLine(b: ChronicleBrownfields): string {
  const where = b.districts.map((g) => `${g.name} (${num(g.types ?? 0)})`).join(", ");
  return `${chronicleBrownfieldTitle(b)}: ${where}${b.count > b.districts.length ? ", …" : ""}.`;
}

/** The title of the brownfields built on: "Brownfields built on (2 new buildings, 1 of them by a type moved here)". */
export function chronicleBuiltTitle(b: ChronicleBuilt): string {
  const moved = b.moved > 0 ? `, ${num(b.moved)} of them by ${b.moved === 1 ? "a type" : "types"} moved here` : "";
  return `Brownfields built on (${plural(b.count, "new building", "new buildings")}${moved})`;
}

/** Where a new building on a brownfield stands, in brackets: "Shop.Billing in Shop.Core", "Shop.Tax in Shop.Core, moved here". */
export function chronicleBuiltBits(t: ChronicleBuiltType): string {
  return t.moved ? `${t.district}, moved here` : t.district;
}

/**
 * "Brownfields built on (2 new buildings, 1 of them by a type moved here): Shop.Billing.Archive = t:… (Shop.Billing in
 * Shop.Core); Shop.Tax.Zone = t:… (Shop.Tax in Shop.Core, moved here)."
 */
export function chronicleBuiltLine(b: ChronicleBuilt): string {
  const list = b.types.map((t) => `${t.qualifiedName} = ${t.id} (${chronicleBuiltBits(t)})`);
  return `${chronicleBuiltTitle(b)}: ${list.join("; ")}${b.count > b.types.length ? "; …" : ""}.`;
}

/** "Shop.Billing.Invoice = t:… (changed: lines 120 → 180, 2 members added)". */
export function chronicleTypeLine(t: ChronicleType): string {
  const bits: string[] = [];
  if (t.from) bits.push(`was ${t.from}`);
  if (t.weak) bits.push("weak evidence");
  if (t.lines && t.kind !== "removed" && t.kind !== "ambiguous" && t.lines[0] !== t.lines[1]) bits.push(`lines ${num(t.lines[0])} → ${num(t.lines[1])}`);
  if (t.kind === "removed" || t.kind === "ambiguous") bits.push(plural(t.lines?.[0] ?? 0, "line", "lines"));
  if (t.members) {
    if (t.members[0] > 0) bits.push(`${plural(t.members[0], "member", "members")} added`);
    if (t.members[1] > 0) bits.push(`${plural(t.members[1], "member", "members")} removed`);
  }
  const word = t.kind === "ambiguous" ? "gone, several could be it" : t.kind === "added" ? "new" : t.kind;
  return `${t.qualifiedName} = ${t.id} (${word}${bits.length > 0 ? `: ${bits.join(", ")}` : ""})`;
}

/** Counts only, for a visit in the list of the chronicle: "3 changed, 1 new, 2 removed". "" when nothing changed. */
export function chronicleCountsText(c: ChronicleCounts): string {
  const parts: string[] = [];
  if (c.changed > 0) parts.push(`${num(c.changed)} changed`);
  if (c.added > 0) parts.push(`${num(c.added)} new`);
  if (c.removed > 0) parts.push(`${num(c.removed)} removed`);
  if (c.renamed > 0) parts.push(`${num(c.renamed)} renamed`);
  if (c.moved > 0) parts.push(`${num(c.moved)} moved`);
  return parts.join(", ");
}

// --- visits ---------------------------------------------------------------------------------------

/** Earlier visits the chronicle lists (the file in the home directory keeps no more). */
export const CHRONICLE_VISITS_MAX = 30;

/**
 * A visit of a solution: from the first analysis the server showed (or a return after a long pause) to the last sign
 * of the user, the agent or an analysis. What it says is what changed from the end of the visit before it to its own
 * end, so the visits of the list follow one another without overlap.
 */
export interface ChronicleVisit {
  /** ISO times of its start and its end. */
  start: string;
  end: string;
  /** The analysis shown at its end: when it was made ("" unknown), how many types. */
  analyzedAt: string;
  types: number;
  /** The end of the visit before it, which `counts` count from; absent for the first visit recorded. */
  since?: string;
  counts?: ChronicleCounts;
  /** `chronicleSummary` of its changes: "3 types changed, 1 new; most in Shop.Billing". */
  summary?: string;
}

/**
 * The chronicle for the window (`chronicle` message): the visit now, what changed since the last one, the visits
 * before. The report is that of the analysis shown; a new analysis brings a new one (`pending` meanwhile).
 */
export interface ChronicleInfo {
  /** When this visit began (ISO). */
  visit: string;
  /** The end of the last visit (ISO), which the report counts from; absent on the first visit recorded. */
  since?: string;
  /** What changed since the last visit, with the analysis shown now. */
  report?: ChronicleReport;
  /** `chronicleSummary(report)`: the sentence of `look`, without its date. */
  summary?: string;
  /** The server is making the report of a new analysis; another `chronicle` follows. */
  pending?: true;
  /**
   * Why there is no report: `first` (no earlier visit is recorded), `unreadable` (the record of the last visit could
   * not be read; the chronicle starts again), `unavailable` (the model is too large to compare without the worker).
   */
  missing?: "first" | "unreadable" | "unavailable";
  /** Earlier visits, the latest first, at most `CHRONICLE_VISITS_MAX`. */
  visits: ChronicleVisit[];
}
