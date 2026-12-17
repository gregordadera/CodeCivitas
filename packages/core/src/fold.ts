/**
 * Pure data types folded into the building of their file (`konzept/19`, package B0e).
 *
 * A model of a language of modules (TypeScript, JavaScript) has a type for every file, the module, and a type for every
 * interface, enum and type alias in it. Most of those have no code, and as buildings of their own they cover the city
 * with small houses. The view can fold them into the building of their file; the model, its IDs and everything read
 * from it stay as they are. This module says what can be folded and where to: only from the model, never by the name of
 * a provider or a language.
 *
 * - **A pure data type** is an interface (a type alias is an interface with `nativeKind: "type alias"`), an enum or a
 *   namespace (`class` with `nativeKind: "namespace"`: `declare global`, `declare module`) without code: its
 *   `metrics.complexity` is missing or 0, the sum over its members, where a member without code has none and an
 *   abstract one 0, and where the model has members, none of them has a complexity above 0 (a function with a body
 *   has at least 1; one of `declare namespace` has none). Every type nested in it is a pure data type as well. In the
 *   models of EcmaScope the two agree; a model without members (the layout thread of a proposal) goes by the metric.
 * - **Its host** is, for a top-level one, the module of its file: the type of the same project and namespace with
 *   `kind: "class"`, `nativeKind: "module"` and `static` whose files hold every file of the data type, if there is exactly
 *   one. For a nested one it is the nearest outer type that is no data type itself, or the host of that outer type.
 * - **Without a host it stays a building.** C# has no modules (AICB never writes `nativeKind: "module"`), so nothing in a
 *   C# model has a host, and its city stays the same, bit for bit.
 *
 * The host lies in the district of the data type (same project, same namespace of the outermost type), so folding
 * never changes which district counts which types.
 */

import { FOLDED_STRIDE, type CityPackage } from "./city.js";
import type { TypeNode } from "./model.js";
import type { FileColumns, MemberColumns, NormalizedModel, TypeColumns } from "./normalize.js";

/** Whether a type of the model is the module of a file. */
export function isModuleType(t: Pick<TypeNode, "kind" | "nativeKind" | "modifiers">): boolean {
  return t.kind === "class" && t.nativeKind === "module" && t.modifiers?.includes("static") === true;
}

/** Whether the kind of a type is one of pure data, before its code and nested types are looked at. */
export function isDataShape(t: Pick<TypeNode, "kind" | "nativeKind">): boolean {
  return t.kind === "interface" || t.kind === "enum" || (t.kind === "class" && t.nativeKind === "namespace");
}

/**
 * The host of every type row (`-1`: none, the type stays a building of its own). `rows` are the types of the model in
 * the order of the columns; `types` and `files` the columns made of them, with `outer` already checked.
 */
export function foldHosts(rows: readonly TypeNode[], types: TypeColumns, files: FileColumns, members: MemberColumns | null = null): Int32Array {
  const tc = types.count;
  const host = new Int32Array(tc).fill(-1);
  const shape = new Uint8Array(tc); // 1 data shape, 2 module
  let modules = 0;
  for (let i = 0; i < tc; i++) {
    const t = rows[i]!;
    if (isModuleType(t)) {
      shape[i] = 2;
      modules++;
    } else if (isDataShape(t)) shape[i] = 1;
  }
  // Without a module nothing has a host: every C# model ends here.
  if (modules === 0) return host;

  // Nested types per outer type, to see whether everything inside a data type is data.
  const innerStart = new Uint32Array(tc + 1);
  for (let i = 0; i < tc; i++) if (types.outer[i]! >= 0) innerStart[types.outer[i]! + 1]!++;
  for (let i = 0; i < tc; i++) innerStart[i + 1]! += innerStart[i]!;
  const inner = new Uint32Array(innerStart[tc]!);
  const cursor = innerStart.slice(0, tc);
  for (let i = 0; i < tc; i++) if (types.outer[i]! >= 0) inner[cursor[types.outer[i]!]!++] = i;

  // 0 unknown, 1 data, 2 not data, 3 being decided (`outer` has no cycles, so this is only a guard)
  const data = new Uint8Array(tc);
  const isData = (i: number): boolean => {
    if (data[i] === 0) {
      data[i] = 3;
      let yes = shape[i] === 1 && types.complexity[i] === 0;
      if (yes && members) for (let k = types.memberStart[i]!; yes && k < types.memberStart[i + 1]!; k++) yes = members.complexity[k] === 0;
      for (let k = innerStart[i]!; yes && k < innerStart[i + 1]!; k++) yes = isData(inner[k]!);
      data[i] = yes ? 1 : 2;
    }
    return data[i] === 1;
  };

  // The modules of each file of a project: "project|path" → module rows.
  const modulesOf = new Map<string, number[]>();
  for (let i = 0; i < tc; i++) {
    if (shape[i] !== 2) continue;
    for (let f = types.fileStart[i]!; f < types.fileStart[i + 1]!; f++) {
      const key = `${types.project[i]}|${files.path[f]}`;
      const list = modulesOf.get(key);
      if (list === undefined) modulesOf.set(key, [i]);
      else if (!list.includes(i)) list.push(i);
    }
  }
  const moduleOf = (i: number): number => {
    const first = types.fileStart[i]!;
    const end = types.fileStart[i + 1]!;
    if (first === end) return -1;
    let found = -1;
    for (const m of modulesOf.get(`${types.project[i]}|${files.path[first]}`) ?? []) {
      if (types.ns[m] !== types.ns[i]) continue;
      let all = true;
      for (let f = first + 1; all && f < end; f++) all = (modulesOf.get(`${types.project[i]}|${files.path[f]}`) ?? []).includes(m);
      if (!all) continue;
      if (found >= 0) return -1; // two modules hold the files: no host
      found = m;
    }
    return found;
  };

  const done = new Uint8Array(tc);
  const hostOf = (i: number): number => {
    if (done[i] === 0) {
      done[i] = 1;
      if (isData(i)) {
        const o = types.outer[i]!;
        host[i] = o < 0 ? moduleOf(i) : isData(o) ? hostOf(o) : o;
      }
    }
    return host[i]!;
  };
  for (let i = 0; i < tc; i++) hostOf(i);
  return host;
}

/** The number of types that have a host, that is, that a folded city does not show as buildings. */
export function foldableCount(foldHost: Int32Array): number {
  let n = 0;
  for (let i = 0; i < foldHost.length; i++) if (foldHost[i]! >= 0) n++;
  return n;
}

/**
 * Per type row of the model the row of the building it is folded into in this city (`CityPackage.folded`), -1 for a
 * type with a building of its own; null when the city folds nothing. For the queries the server answers on the model
 * (`queryArcs`), so they agree with the city that is shown.
 */
export function foldedRowsOf(city: CityPackage, model: Pick<NormalizedModel, "typeIndex" | "types">): Int32Array | null {
  const f = city.folded;
  if (!f || f.length === 0) return null;
  const into = new Int32Array(model.types.count).fill(-1);
  for (let k = 0; k + FOLDED_STRIDE <= f.length; k += FOLDED_STRIDE) {
    const t = model.typeIndex.get(city.strings[f[k]!]!);
    const host = model.typeIndex.get(city.strings[city.idRef[f[k + 3]!]!]!);
    if (t !== undefined && host !== undefined) into[t] = host;
  }
  return into;
}
