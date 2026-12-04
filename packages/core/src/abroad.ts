/**
 * The land beyond the solution: what the solution uses but does not build. Every kind of "unknown" has its own
 * place, so the map says which is which:
 *
 * - **Packages** (NuGet) lie in the **harbour**, south of the coast: one lot per package, a stack of containers for a
 *   package few types depend on, a warehouse for one many depend on. The coast is where foreign code comes in.
 * - **Projects outside the solution** (a project reference to another repository or a neighbour solution) are
 *   **cities in fog** in a **neighbour country** behind the mountains, in the west or the north. Projects whose files
 *   lie in the same folder beyond the solution (`../Shared/...`) share a country: later, when that solution is
 *   analysed too, the country becomes a real land. Each has a **border crossing** (a pass through the mountains); the
 *   crossing to a project whose file is missing is closed.
 * - **References that do not resolve** (a missing assembly, a package not found, a project that failed to load) are a
 *   **closed border crossing**: barrier down, a warning sign with the reason. A real error in the build, meant to show.
 * - **Projects of the solution that were not analysed** stay in the city as an outline (`Flag.NotAnalyzed`).
 *
 * A **road** leads from every city whose project refers to a crossing up to the pass, like the roads between the
 * cities (`landscape.ts`): never through a third city or region. The east beyond the land belongs to the airport;
 * nothing abroad lies there.
 *
 * Abroad lies outside the lot of the land (node 0): it changes no lot of the city, needs no new survey, and the land
 * stays what the solution builds. A view that wants to show it extends its frame with `abroadBounds`.
 *
 * The data travels as plain JSON in the optional field `abroad` of the city package, written by the layout from the
 * model's `packages`, `outsideProjects` and `unresolved` (`abroadInput`). This module holds the shapes, the words for
 * the legend, the map and `look`, and a summary.
 */

import type { CityPackage } from "./city.js";
import { ABROAD } from "./layout/params.js";
import type { Model, Origin } from "./model.js";

// ---------------------------------------------------------------------------------------------
// Shapes in the city package

/** A rectangle on the ground: min corner x, z, width along x, depth along z. Whole metres. */
export interface AbroadRect {
  x: number;
  z: number;
  w: number;
  d: number;
}

/** Side of the land a neighbour country or a border crossing lies on. */
export type AbroadSide = "north" | "west";

/** Whether the file of a project outside the solution exists: `notChecked` when the reader could not test it. */
export type AbroadState = "found" | "missing" | "notChecked";

/** The lot of a package in the harbour. */
export interface AbroadPackage extends AbroadRect {
  /** Package ID as most projects write it. Packages are the same without regard to case. */
  name: string;
  /** Types in the projects that use it (each project counted once); decides the size of the lot. */
  types: number;
  /** City nodes of the projects that use it, ascending. */
  users: number[];
  /** Versions as written, distinct and sorted; more than one is version drift. Empty when none is known. */
  versions: string[];
  /** Every use stands under an MSBuild condition that was not evaluated. */
  conditional?: true;
}

/** A neighbour country behind the mountains: the folder beyond the solution that holds one or more projects. */
export interface AbroadCountry extends AbroadRect {
  /** Name of the folder (e.g. "Shared"), or "elsewhere" for projects without a common folder. */
  label: string;
  side: AbroadSide;
  /** Indices into `gates`: the projects whose city in fog lies in this country. */
  gates: number[];
}

/** A border crossing: a pass through the mountains to a project abroad, or a closed one for a reference that does not resolve. */
export interface AbroadGate {
  /** `project`: a project outside the solution (a city in fog behind it); `unresolved`: a reference that does not resolve. */
  kind: "project" | "unresolved";
  /** Barrier down: the file of the project is missing, or the reference does not resolve. */
  closed: boolean;
  /** Project, assembly or package name. */
  name: string;
  /** The path the reference names, relative to the solution directory, when it names one. */
  path?: string;
  /** For a project: whether its file exists. */
  state?: AbroadState;
  /** Why it is closed: `fileMissing`, `notFound`, `loadFailed`, or the provider's own word. */
  reason?: string;
  /** The provider's message, one line. */
  message?: string;
  /** For an unresolved reference: what it names (`assembly`, `project`, `package`, or the provider's own word). */
  refKind?: string;
  /** Every reference to it stands under an MSBuild condition that was not evaluated. */
  conditional?: true;
  side: AbroadSide;
  /** The pass: the gap through the mountains, from their inner foot to the edge of the land. */
  pass: AbroadRect;
  /** For a project: index into `countries` and the plot of its city in fog. */
  country?: number;
  plot?: AbroadRect;
  /**
   * The way beyond the pass, axis-parallel, at least two points: from the edge of the land across the valley to the
   * border of the country in front of the plot; for an unresolved reference a short stub into the valley.
   */
  outer: [number, number][];
  /** City nodes of the projects that refer to it, ascending. */
  users: number[];
}

/** A road from a city to the inner end of the pass of a border crossing. */
export interface AbroadRoad {
  /** Node of the city whose project refers to the crossing. */
  from: number;
  /** Index into `gates`. */
  gate: number;
  /** `ABROAD.roadWidth`, or `ABROAD.pathWidth` where a road does not fit. */
  width: number;
  /** Centre line from the edge of the city to the inner end of the pass, axis-parallel segments. */
  path: [number, number][];
}

/** Everything abroad in a city package (`CityPackage.abroad`). Plain JSON, whole metres. */
export interface CityAbroad {
  /** How the references were found (`analyses.references`): `fact` when the build was evaluated, `rule` for the approximation from the project files. */
  origin?: Origin;
  /** Who found them: `projectFiles` when CodeCivitas read the project files, otherwise the provider's name. */
  by?: string;
  /** The harbour against the south edge of the land, outside it; `null` without packages. */
  harbour: AbroadRect | null;
  /** Lots in the harbour, most types first. */
  packages: AbroadPackage[];
  countries: AbroadCountry[];
  gates: AbroadGate[];
  roads: AbroadRoad[];
  /** Roads for which no way was found, not even a narrow one; they are left out. */
  unrouted: number;
  /** Roads left out beyond `ABROAD.roadsMax`. */
  omittedRoads: number;
  /** Border crossings left out because the mountains have no room for another pass (a very small land). */
  omittedGates: number;
}

// ---------------------------------------------------------------------------------------------
// Input: what the model says, gathered over all projects

export interface AbroadInputPackage {
  /** Lower-case package ID: packages are the same without regard to case. */
  key: string;
  name: string;
  /** Project IDs, sorted. */
  users: string[];
  versions: string[];
  /** Every use is conditional. */
  conditional: boolean;
}

export interface AbroadInputProject {
  /** Lower-case path with forward slashes. */
  key: string;
  name: string;
  path: string;
  found: boolean | undefined;
  users: string[];
  conditional: boolean;
  /** From an unresolved reference of kind `project` with the same path. */
  reason?: string;
  message?: string;
}

export interface AbroadInputUnresolved {
  /** Lower-case kind and path (or name). */
  key: string;
  kind: string;
  name: string;
  path?: string;
  reason: string;
  message?: string;
  users: string[];
  conditional: boolean;
}

/** The references beside the solution, by project ID, in a form the layout can place (`LayoutOptions.abroad`). */
export interface AbroadInput {
  origin?: Origin;
  by?: string;
  /** Sorted by key. */
  packages: AbroadInputPackage[];
  outside: AbroadInputProject[];
  unresolved: AbroadInputUnresolved[];
}

const ordinal = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const slashes = (path: string): string => path.replaceAll("\\", "/");

/** The spelling most entries use; among equally many the first in ordinal order. */
function commonest(spellings: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const s of spellings) counts.set(s, (counts.get(s) ?? 0) + 1);
  let best = "";
  let most = -1;
  for (const [s, n] of [...counts].sort((a, b) => ordinal(a[0], b[0]))) {
    if (n > most) {
      best = s;
      most = n;
    }
  }
  return best;
}

/**
 * The references beside the solution over all projects, or `null` when the model carries none (no
 * `analyses.references` and no project with `packages`, `outsideProjects` or `unresolved`). Deterministic: projects
 * are read in the order of their IDs, every list is sorted, packages and paths are the same without regard to case.
 * An unresolved reference of kind `project` with the path of a project outside the solution closes its crossing
 * instead of getting one of its own.
 */
export function abroadInput(model: Pick<Model, "projects" | "analyses">): AbroadInput | null {
  const analysis = model.analyses?.references;
  if (!analysis && !model.projects.some((p) => p.packages || p.outsideProjects || p.unresolved)) return null;
  const byId = [...model.projects].sort((a, b) => ordinal(a.id, b.id));

  const packages = new Map<string, { names: string[]; users: Set<string>; versions: Set<string>; sure: boolean }>();
  const outside = new Map<string, { names: string[]; paths: string[]; found: (boolean | undefined)[]; reasons: string[]; message?: string; users: Set<string>; sure: boolean }>();
  const unresolved = new Map<string, { kinds: string[]; names: string[]; paths: string[]; reasons: string[]; message?: string; users: Set<string>; sure: boolean }>();
  for (const p of byId) {
    for (const k of p.packages ?? []) {
      const key = k.name.toLowerCase();
      let e = packages.get(key);
      if (!e) packages.set(key, (e = { names: [], users: new Set(), versions: new Set(), sure: false }));
      e.names.push(k.name);
      e.users.add(p.id);
      if (k.version !== undefined && k.version !== "") e.versions.add(k.version);
      if (!k.conditional) e.sure = true;
    }
    for (const o of p.outsideProjects ?? []) {
      const key = slashes(o.path).toLowerCase();
      let e = outside.get(key);
      if (!e) outside.set(key, (e = { names: [], paths: [], found: [], reasons: [], users: new Set(), sure: false }));
      e.names.push(o.name);
      e.paths.push(slashes(o.path));
      e.found.push(o.found);
      e.users.add(p.id);
      if (!o.conditional) e.sure = true;
    }
  }
  for (const p of byId) {
    for (const u of p.unresolved ?? []) {
      const path = u.path !== undefined ? slashes(u.path) : undefined;
      const project = u.kind.toLowerCase() === "project" && path !== undefined ? outside.get(path.toLowerCase()) : undefined;
      if (project) {
        // The crossing to that project is closed; the reason travels with it.
        project.found.push(false);
        project.reasons.push(u.reason);
        if (u.message && project.message === undefined) project.message = u.message;
        project.users.add(p.id);
        if (!u.conditional) project.sure = true;
        continue;
      }
      const key = `${u.kind.toLowerCase()}|${(path ?? u.name).toLowerCase()}`;
      let e = unresolved.get(key);
      if (!e) unresolved.set(key, (e = { kinds: [], names: [], paths: [], reasons: [], users: new Set(), sure: false }));
      e.kinds.push(u.kind);
      e.names.push(u.name);
      if (path !== undefined) e.paths.push(path);
      e.reasons.push(u.reason);
      if (u.message && e.message === undefined) e.message = u.message;
      e.users.add(p.id);
      if (!u.conditional) e.sure = true;
    }
  }

  const sortedKeys = <T>(m: Map<string, T>) => [...m.keys()].sort(ordinal);
  const out: AbroadInput = {
    packages: sortedKeys(packages).map((key) => {
      const e = packages.get(key)!;
      return { key, name: commonest(e.names), users: [...e.users].sort(ordinal), versions: [...e.versions].sort(ordinal), conditional: !e.sure };
    }),
    outside: sortedKeys(outside).map((key) => {
      const e = outside.get(key)!;
      const found = e.found.includes(false) ? false : e.found.includes(true) ? true : undefined;
      const row: AbroadInputProject = { key, name: commonest(e.names), path: commonest(e.paths), found, users: [...e.users].sort(ordinal), conditional: !e.sure };
      if (e.reasons.length > 0) row.reason = commonest(e.reasons);
      else if (found === false) row.reason = "fileMissing";
      if (e.message !== undefined) row.message = e.message;
      return row;
    }),
    unresolved: sortedKeys(unresolved).map((key) => {
      const e = unresolved.get(key)!;
      const row: AbroadInputUnresolved = { key, kind: commonest(e.kinds), name: commonest(e.names), reason: commonest(e.reasons), users: [...e.users].sort(ordinal), conditional: !e.sure };
      if (e.paths.length > 0) row.path = commonest(e.paths);
      if (e.message !== undefined) row.message = e.message;
      return row;
    }),
  };
  if (analysis) {
    out.origin = analysis.source;
    out.by = analysis.by;
  }
  return out;
}

/**
 * The folder beyond the solution a project file lies in, as the key and the name of its neighbour country: the
 * leading `..` segments and the first folder after them (`../Shared/src/A/A.csproj` → `../shared`, "Shared"). A file
 * without such a folder belongs to the country "elsewhere".
 */
export function countryOf(path: string): { key: string; label: string } {
  const parts = slashes(path).split("/").filter((s) => s !== "" && s !== ".");
  parts.pop();
  let up = 0;
  while (up < parts.length && parts[up] === "..") up++;
  if (up >= parts.length) return { key: "", label: ELSEWHERE };
  const folder = parts[up]!;
  return { key: [...parts.slice(0, up), folder].join("/").toLowerCase(), label: folder };
}

export const ELSEWHERE = "elsewhere";

// ---------------------------------------------------------------------------------------------
// Reading

/** `true` if the package carries the land beyond the solution (a newer layout, with references in the model). */
export function hasAbroad(city: CityPackage | null | undefined): city is CityPackage & { abroad: CityAbroad } {
  return !!city?.abroad;
}

/** `true` for a package lot drawn as a stack of containers rather than a warehouse. */
export function isContainer(p: AbroadRect): boolean {
  return Math.max(p.w, p.d) <= ABROAD.containerMax;
}

/**
 * The ground the city and everything abroad covers: the land, the harbour, the neighbour countries and the valleys
 * in front of them. Not the airport, which a view places itself. For the camera, the frame and the map of a view that
 * shows abroad.
 */
export function abroadBounds(city: CityPackage): { minX: number; minZ: number; maxX: number; maxZ: number } {
  const n = city.nodeCount;
  const b = n > 0 ? { minX: city.lot[0]!, minZ: city.lot[1]!, maxX: city.lot[0]! + city.lot[2]!, maxZ: city.lot[1]! + city.lot[3]! } : { minX: 0, minZ: 0, maxX: 0, maxZ: 0 };
  const add = (r: AbroadRect) => {
    b.minX = Math.min(b.minX, r.x);
    b.minZ = Math.min(b.minZ, r.z);
    b.maxX = Math.max(b.maxX, r.x + r.w);
    b.maxZ = Math.max(b.maxZ, r.z + r.d);
  };
  const a = city.abroad;
  if (!a) return b;
  if (a.harbour) add(a.harbour);
  for (const c of a.countries) add(c);
  for (const g of a.gates) for (const [x, z] of g.outer) add({ x, z, w: 0, d: 0 });
  return b;
}

// ---------------------------------------------------------------------------------------------
// Words. The same for the legend, the map and `look`, so they always say the same.

export const ABROAD_TEXT = {
  harbour: { word: "harbour", legend: "harbour on the coast: the packages the solution uses (NuGet)" },
  warehouse: { word: "warehouse", many: "warehouses", legend: "warehouse: a package many types depend on; the larger, the more types in the projects that use it" },
  container: { word: "container stack", many: "container stacks", legend: "container stack: a package few types depend on" },
  country: { word: "neighbour country", many: "neighbour countries", legend: "neighbour country behind the mountains: a folder beyond the solution, another repository or solution" },
  fogCity: { word: "city in fog", many: "cities in fog", legend: "city in fog: a project outside the solution that a project refers to; not analysed, so its size is unknown" },
  gate: { word: "border crossing", many: "border crossings", legend: "border crossing: a project reference to a project outside the solution" },
  closedGate: { word: "closed border crossing", many: "closed border crossings", legend: "closed border crossing, barrier down: a reference that does not resolve; the sign gives the reason" },
  road: { word: "road to the border", many: "roads to the border", legend: "road to the border: the project that refers to what lies beyond" },
} as const;

export const ABROAD_STATE_TEXT: Record<AbroadState, string> = { found: "found", missing: "missing", notChecked: "not checked" };

/** Known reasons of an unresolved reference in words; unknown reasons are shown as written. */
export const UNRESOLVED_REASON_TEXT: Record<string, string> = { fileMissing: "file missing", notFound: "not found", loadFailed: "failed to load" };

/** The reason of a closed crossing in words, with the provider's message when there is one. */
export function gateReason(g: Pick<AbroadGate, "reason" | "message">): string {
  if (g.reason === undefined) return "";
  const word = UNRESOLVED_REASON_TEXT[g.reason] ?? g.reason;
  return g.message ? `${word}: ${g.message}` : word;
}

// ---------------------------------------------------------------------------------------------
// Summary, for `look` and a legend that counts.

export interface AbroadSummary {
  packages: number;
  warehouses: number;
  containers: number;
  /** Packages used in more than one version. */
  drifting: number;
  countries: { label: string; side: AbroadSide; projects: number }[];
  /** Crossings to projects outside the solution, by the state of their file. */
  projects: { found: number; missing: number; notChecked: number };
  /** Closed crossings for references that do not resolve (not counting missing projects). */
  unresolved: number;
  /** Closed crossings of any kind. */
  closed: number;
  roads: number;
  /** Roads and crossings that are not on the map: no way found, beyond the cap, no room for a pass. */
  unrouted: number;
  omittedRoads: number;
  omittedGates: number;
}

export function summarizeAbroad(city: CityPackage): AbroadSummary | null {
  const a = city.abroad;
  if (!a) return null;
  const projects = { found: 0, missing: 0, notChecked: 0 };
  let unresolved = 0;
  let closed = 0;
  for (const g of a.gates) {
    if (g.closed) closed++;
    if (g.kind === "project") projects[g.state ?? "notChecked"]++;
    else unresolved++;
  }
  const containers = a.packages.filter(isContainer).length;
  return {
    packages: a.packages.length,
    warehouses: a.packages.length - containers,
    containers,
    drifting: a.packages.filter((p) => p.versions.length > 1).length,
    countries: a.countries.map((c) => ({ label: c.label, side: c.side, projects: c.gates.length })),
    projects,
    unresolved,
    closed,
    roads: a.roads.length,
    unrouted: a.unrouted,
    omittedRoads: a.omittedRoads,
    omittedGates: a.omittedGates,
  };
}
