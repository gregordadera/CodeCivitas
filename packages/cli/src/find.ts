/**
 * Finding the solution when the command names none (`codecivitas` in a repository) or names a folder.
 *
 * The folder itself first; when it holds none, its subfolders one level down (many repositories keep the solution in
 * `src/`). Folders that never hold one (build output, packages, hidden folders) are passed over. A `.sln` and a
 * `.slnx` of the same name are one solution: the `.slnx` is the newer format a migration leaves beside the old file,
 * so it is taken. Paths come back relative to the folder searched, as the user would type them.
 *
 * Solution filters (`.slnf`) are found too, but a solution comes first: a filter beside a
 * solution opens a part of it, and opening a part when the whole was asked for would hide projects without a word. So
 * where a folder (or the level below) holds a `.sln` or `.slnx`, those are taken as before and the filters beside
 * them are only named (`filters`), so the user can name one. Where there is no solution, the filters are the
 * solutions: one is opened, several are listed to choose from, like several solutions.
 */

import { readdirSync } from "node:fs";
import { join } from "node:path";

export interface Entry {
  name: string;
  directory: boolean;
}

/** Lists a folder; null when it cannot be read. */
export type ListDir = (dir: string) => Entry[] | null;

export type Found =
  | {
      kind: "one";
      path: string;
      /** The other spelling of the same solution, passed over. */
      twin?: string;
      /** Solution filters beside the solution taken, passed over (named so the user can pick one). */
      filters?: string[];
    }
  | { kind: "many"; paths: string[] }
  | { kind: "none"; /** Model files in the folder itself, as a hint. */ models: string[] };

/** Subfolders that never hold the solution of a repository. */
const SKIP = new Set(["node_modules", "bin", "obj", "packages", "artifacts", "testresults", "dist", "build", "out"]);

/** At most this many subfolders are looked into, so a search in a home folder stays quick. */
export const MAX_SUBFOLDERS = 200;

export function findSolutions(dir: string, list: ListDir = listDir): Found {
  const top = list(dir) ?? [];
  const here = solutionsIn(top);
  const filtersHere = filtersIn(top);
  if (here.length > 0 || filtersHere.length > 0) return pick(here, filtersHere);

  const below: string[] = [];
  const filtersBelow: string[] = [];
  const folders = top
    .filter((e) => e.directory && !e.name.startsWith(".") && !SKIP.has(e.name.toLowerCase()))
    .map((e) => e.name)
    .sort(byName)
    .slice(0, MAX_SUBFOLDERS);
  for (const folder of folders) {
    const entries = list(join(dir, folder)) ?? [];
    for (const name of solutionsIn(entries)) below.push(`${folder}/${name}`);
    for (const name of filtersIn(entries)) filtersBelow.push(`${folder}/${name}`);
  }
  if (below.length > 0 || filtersBelow.length > 0) return pick(below, filtersBelow);
  return { kind: "none", models: top.filter((e) => !e.directory && e.name.toLowerCase().endsWith(".model.json")).map((e) => e.name).sort(byName) };
}

function solutionsIn(entries: Entry[]): string[] {
  return entries.filter((e) => !e.directory && /\.slnx?$/i.test(e.name)).map((e) => e.name).sort(byName);
}

function filtersIn(entries: Entry[]): string[] {
  return entries.filter((e) => !e.directory && /\.slnf$/i.test(e.name)).map((e) => e.name).sort(byName);
}

/** Solutions first; filters only where there is no solution, else named beside the one taken. */
function pick(solutions: string[], filters: string[]): Found {
  if (solutions.length === 0) return filters.length === 1 ? { kind: "one", path: filters[0]! } : { kind: "many", paths: filters };
  const found = pickSolution(solutions);
  if (found.kind === "one") {
    if (filters.length > 0) found.filters = filters;
    return found;
  }
  // Several solutions: the user names one anyway, so the filters are offered with them.
  return { kind: "many", paths: [...found.paths, ...filters] };
}

function pickSolution(paths: string[]): Found & { kind: "one" | "many" } {
  // Same name in both formats: keep the .slnx, remember the .sln.
  const slnx = new Set(paths.filter((p) => /\.slnx$/i.test(p)).map((p) => p.slice(0, -5).toLowerCase()));
  const twins = paths.filter((p) => /\.sln$/i.test(p) && slnx.has(p.slice(0, -4).toLowerCase()));
  const kept = paths.filter((p) => !twins.includes(p));
  if (kept.length === 1) return twins.length === 1 ? { kind: "one", path: kept[0]!, twin: twins[0]! } : { kind: "one", path: kept[0]! };
  return { kind: "many", paths: kept };
}

function byName(a: string, b: string): number {
  return a.localeCompare(b, "en", { sensitivity: "base" });
}

function listDir(dir: string): Entry[] | null {
  try {
    return readdirSync(dir, { withFileTypes: true }).map((d) => ({ name: d.name, directory: d.isDirectory() }));
  } catch {
    return null;
  }
}
