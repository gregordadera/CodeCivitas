/**
 * Reads .sln and .slnx files: projects and solution folders, enough for the building land
 * ("site" city) that is shown before the model arrives. And solution filters (.slnf), a part of a
 * solution and the way out for a large one: a solution of its own for CodeCivitas (its model file, city plan, bookmarks,
 * settings and lock are kept under the filter's path, so a filter and its solution never share them), whose folder is
 * that of the solution it filters (there lie the sources, the tours, and the folder the project paths of the model are
 * relative to; AICB names that solution in the model).
 */

import { readFileSync } from "node:fs";
import { basename, dirname, extname, resolve } from "node:path";
import { MODEL_SCHEMA, projectId, type Model, type Project } from "@codecivitas/core";

export interface SolutionProject {
  name: string;
  /** Relative to the solution directory, forward slashes. */
  path: string;
  /** Solution folder, nested folders joined with "/", or null. */
  folder: string | null;
  isTest: boolean;
  /** csproj can be analysed by AICB; vbproj, fsproj and others not. */
  analyzable: boolean;
}

export interface SolutionInfo {
  path: string;
  dir: string;
  name: string;
  projects: SolutionProject[];
}

const FOLDER_TYPE = "2150E333-8FDC-42A3-9474-1A3956D46DE8";
const PROJECT_EXTENSIONS = /\.(cs|vb|fs)proj$|\.(sqlproj|shproj|esproj)$/i;

export function readSolution(path: string): SolutionInfo {
  const full = resolve(path);
  const text = readFileSync(full, "utf8");
  const ext = extname(full).toLowerCase();
  if (ext === ".slnf") return readFilter(full, text);
  const projects = ext === ".slnx" ? parseSlnx(text) : parseSln(text);
  return { path: full, dir: dirname(full), name: basename(full).replace(/\.slnx?$/i, ""), projects };
}

/** What a solution filter names: the solution (absolute) and the projects it keeps (as written, relative to that solution's folder). */
export interface SolutionFilter {
  solution: string;
  projects: string[];
}

/**
 * Parses a solution filter (.slnf; JSON `{"solution": {"path": "App.sln", "projects": ["src\\A\\A.csproj", …]}}`, the
 * path relative to the filter's folder). Throws when it is none.
 */
export function parseSlnf(text: string, filterPath: string): SolutionFilter {
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^﻿/, ""));
  } catch {
    throw new Error("The solution filter is not valid JSON");
  }
  const s = (raw as { solution?: { path?: unknown; projects?: unknown } } | null)?.solution;
  if (!s || typeof s.path !== "string" || s.path.length === 0) throw new Error("The solution filter names no solution (solution.path)");
  const projects = Array.isArray(s.projects) ? s.projects.filter((p): p is string => typeof p === "string") : [];
  return { solution: resolve(dirname(filterPath), s.path.replaceAll("\\", "/")), projects };
}

/**
 * The folder of a solution file: its own folder; for a filter that of the solution it filters (its own folder when it
 * cannot be read).
 */
export function solutionDirOf(path: string): string {
  const full = resolve(path);
  if (extname(full).toLowerCase() !== ".slnf") return dirname(full);
  try {
    return dirname(parseSlnf(readFileSync(full, "utf8"), full).solution);
  } catch {
    return dirname(full);
  }
}

const projectKey = (path: string) => path.replaceAll("\\", "/").replace(/^\.\//, "").toLowerCase();

/**
 * A solution filter: the projects it keeps of the solution it filters, with their solution folders; when that solution
 * cannot be read, the projects as the filter names them.
 */
function readFilter(full: string, text: string): SolutionInfo {
  const filter = parseSlnf(text, full);
  const keep = new Set(filter.projects.map(projectKey));
  const name = basename(full).replace(/\.slnf$/i, "");
  let projects: SolutionProject[];
  try {
    if (extname(filter.solution).toLowerCase() === ".slnf") throw new Error("a filter of a filter");
    projects = readSolution(filter.solution).projects.filter((p) => keep.has(projectKey(p.path)));
  } catch {
    projects = filter.projects
      .filter((p) => PROJECT_EXTENSIONS.test(p))
      .map((p) => project(basename(p.replaceAll("\\", "/")).replace(PROJECT_EXTENSIONS, ""), p, null));
  }
  return { path: full, dir: dirname(filter.solution), name, projects };
}

function project(name: string, rawPath: string, folder: string | null): SolutionProject {
  const path = rawPath.replaceAll("\\", "/");
  const isTest = /(^|[.\-_])(unit|integration)?tests?$/i.test(name) || /(^|\/)tests?(\/|$)/i.test(folder ?? "");
  return { name, path, folder, isTest, analyzable: /\.csproj$/i.test(path) };
}

/** Classic text format. */
export function parseSln(text: string): SolutionProject[] {
  const entries = new Map<string, { type: string; name: string; path: string }>();
  const projectLine = /^Project\("\{([0-9A-Fa-f-]+)\}"\)\s*=\s*"([^"]*)",\s*"([^"]*)",\s*"\{([0-9A-Fa-f-]+)\}"/gm;
  for (const m of text.matchAll(projectLine)) {
    entries.set(m[4]!.toUpperCase(), { type: m[1]!.toUpperCase(), name: m[2]!, path: m[3]! });
  }

  const parentOf = new Map<string, string>();
  const nested = /GlobalSection\(NestedProjects\)[^\n]*\n([\s\S]*?)EndGlobalSection/m.exec(text);
  if (nested) {
    for (const m of nested[1]!.matchAll(/\{([0-9A-Fa-f-]+)\}\s*=\s*\{([0-9A-Fa-f-]+)\}/g)) {
      parentOf.set(m[1]!.toUpperCase(), m[2]!.toUpperCase());
    }
  }

  const folderPath = (guid: string | undefined): string | null => {
    const parts: string[] = [];
    for (let g = guid, guard = 0; g && guard < 64; g = parentOf.get(g), guard++) {
      const e = entries.get(g);
      if (!e || e.type !== FOLDER_TYPE) break;
      parts.unshift(e.name);
    }
    return parts.length > 0 ? parts.join("/") : null;
  };

  const out: SolutionProject[] = [];
  for (const [guid, e] of entries) {
    if (e.type === FOLDER_TYPE || !PROJECT_EXTENSIONS.test(e.path)) continue;
    out.push(project(e.name, e.path, folderPath(parentOf.get(guid))));
  }
  return out;
}

/** XML format (.slnx). Folders carry their full path, e.g. Name="/src/Domain/". */
export function parseSlnx(text: string): SolutionProject[] {
  const out: SolutionProject[] = [];
  const stack: (string | null)[] = [];
  const tag = /<(\/?)(Folder|Project)\b([^>]*?)(\/?)>/g;
  for (const m of text.matchAll(tag)) {
    const [, closing, kind, attrs, selfClosing] = m;
    if (kind === "Folder") {
      if (closing) stack.pop();
      else {
        const name = /\bName="([^"]*)"/.exec(attrs!)?.[1] ?? "";
        const folder = name.replace(/^\/+|\/+$/g, "") || null;
        if (!selfClosing) stack.push(folder);
      }
      continue;
    }
    if (closing) continue;
    const path = /\bPath="([^"]*)"/.exec(attrs!)?.[1];
    if (!path || !PROJECT_EXTENSIONS.test(path)) continue;
    const name = basename(path.replaceAll("\\", "/")).replace(PROJECT_EXTENSIONS, "");
    out.push(project(name, path, stack.at(-1) ?? null));
  }
  return out;
}

/** A model without types, for the building land. */
export function siteModel(solution: SolutionInfo): Model {
  const projects: Project[] = solution.projects.map((p) => ({
    id: projectId(p.name),
    name: p.name,
    path: p.path,
    folder: p.folder,
    isTest: p.isTest,
    analyzed: p.analyzable,
  }));
  return {
    schema: MODEL_SCHEMA,
    source: { provider: "solution-file", solution: solution.path },
    projects,
    types: [],
    edges: [],
  };
}
