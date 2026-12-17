/**
 * `codecivitas city export`: the city as a CodeCivitas server tells a window about it, collected for the page. A server
 * of its own opens the model in a home of its own (`exportHome`: the model, and the user's city plan, zoning and
 * settings for it copied from the user's home, so the city stands as in the window and nothing of the user's home is
 * written), a view without a window attaches, and what it is told is kept: the status, the city, the signs, the
 * changes, the coverage, the lens data, the card of every type, the file tree. Never the source text.
 *
 * The solution's own tours go along with their refs resolved to IDs, so the page plays them without a server.
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import {
  churnState,
  encodeChurn,
  sceneRefs,
  sceneWithout,
  type CodeFacts,
  type CoverageInfo,
  type FileTree,
  type Model,
  type ModelStatus,
  type Scene,
  type ServerMessage,
  type Tour,
  type TourStation,
  type TypeDetails,
  type ViewCapabilities,
  solutionPathOf,
  TOUR_FILE_SUFFIX,
  tourIsForLand,
} from "@codecivitas/core";
import { checkTourFolder, CodeCivitasServer, planKey, planPathFor, readTourFile, SERVER_VERSION, solutionDirOf, solutionKeyOf, toursDirOf, zoningPathFor } from "@codecivitas/server";
import { CITY_EXPORT_FORMAT, findTraces, withoutComments, type CommentsLeftOut } from "./city-export.js";
import { tourLeftOutText, type NamedTour } from "./tours-markdown.js";

/** The page's block (`CityFile` in `packages/view/src/bridge/city-file.ts`). */
export interface CityExport {
  format: typeof CITY_EXPORT_FORMAT;
  version: string;
  serverVersion: string;
  exportedAt: string;
  solution: string;
  example: boolean;
  messages: ServerMessage[];
  facts: CodeFacts;
  files: FileTree;
  model: Model;
  details: Record<string, TypeDetails>;
  tours: { name: string; tour: Tour; labels: Record<string, string> }[];
}

/** A view without a window and without source paths, as the online demo is one. */
const CAPABILITIES: ViewCapabilities = { host: "widget", webgl: true, toolCalls: false, speech: false, tours: true };

/** What a window gets when it connects, in the server's order; the rest of what a server says needs a server. */
const SESSION = ["model.status", "city", "codeSigns", "changes", "coverage"] as const;

export interface ExportHome {
  /** The home of the export's server. */
  home: string;
  /** The model file it opens, without comments. */
  model: string;
  /** The user's city plan was found and copied. */
  plan: boolean;
  left: CommentsLeftOut;
  /** The model, parsed (for its counts and its solution). */
  parsed: Model;
}

/**
 * Makes the export's home in the empty folder `dir`: the model file without comments under `models/` (named as the
 * file, so its plan is found by name), and from the user's home `userHome` the city plan of the model file and the
 * zoning and settings of its solution. Null `userHome`: none of them (the sample city). The user's home is only read.
 * The zoning and settings are kept under the key the server gives the model (`solutionKeyOf`): for a model made through
 * a solution filter the filter's, not those of the solution it filters; for a model without a solution of its own
 * (TypeScript) the model file's. The export's server finds them under the key it gives its copy of the model.
 */
export function exportHome(dir: string, userHome: string | null, modelFile: string): ExportHome {
  const { model, left } = withoutComments(JSON.parse(readFileSync(modelFile, "utf8")) as Model);
  const home = join(dir, "home");
  const target = join(home, "models", basename(modelFile));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, JSON.stringify(model));
  const copy = (from: string, to: string) => {
    if (!existsSync(from)) return false;
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
    return true;
  };
  let plan = false;
  if (userHome !== null) {
    plan = copy(planPathFor(userHome, resolve(modelFile)), planPathFor(home, target));
    // The plan of the city with its data types folded (`konzept/19`), which a land of modules shows unless the user
    // unfolded them.
    if (copy(planPathFor(userHome, planKey(resolve(modelFile), true)), planPathFor(home, planKey(target, true)))) plan = true;
    // The zoning and settings are taken from where the user's server keeps them for this model file and put where the
    // export's server looks (`solutionKeyOf`): for a solution (or a filter, `keyPathOf`) under it in both homes; for a
    // model without a solution of its own (TypeScript, a name in `source.solution`) under the model file, there the
    // user's, here the export's copy.
    const from = solutionKeyOf(model, resolve(modelFile), join(userHome, "models"));
    const to = solutionKeyOf(model, target, join(home, "models"));
    if (from !== "" && to !== "") {
      copy(zoningPathFor(userHome, from), zoningPathFor(home, to));
      // The settings (the layer direction, the folding) are kept under the zoning's name in their own folder.
      const settings = (h: string, key: string) => join(h, "settings", basename(zoningPathFor(h, key)));
      copy(settings(userHome, from), settings(home, to));
    }
  }
  return { home, model: target, plan, left, parsed: model };
}

/**
 * The folder whose tours go along: the folder of the solution the model names by its path (of the solution a filter
 * filters). None for a model that names its solution by a name only (TypeScript, or a model from elsewhere): a name
 * would stand for the folder the command runs in, whose tours are no tours of this model.
 */
export function tourFolderOf(source: Model["source"] | undefined): string | null {
  const path = source ? solutionPathOf(source) : "";
  return path && isAbsolute(path) && !/^[\\/]{2}/.test(path) ? solutionDirOf(path) : null;
}

/**
 * The tours of the folder `dir` (its `.codecivitas/tours`) for the land named `land` (`landNameOf`), read as the window
 * reads them: a tour naming another land of the folder (`Tour.solutionName`) stays out, as one that cannot play or that
 * names a path of this computer (`names`, `machineNames`). `notes`: one line for each tour left out but another land's.
 * Null `dir`: none.
 */
export function exportTours(dir: string | null, land: string | null, names: readonly string[]): { tours: NamedTour[]; notes: string[] } {
  const tours: NamedTour[] = [];
  const notes: string[] = [];
  if (dir === null || !existsSync(dir)) return { tours, notes };
  const check = checkTourFolder(dir, null);
  for (const f of check.link ? [] : check.files) {
    const read = readTourFile(join(toursDirOf(dir), `${f.name}${TOUR_FILE_SUFFIX}`));
    if (!read.tour) notes.push(tourLeftOutText(f.name, read.problems[read.problems.length - 1] ?? "it cannot play"));
    else if (!tourIsForLand(read.tour, land)) continue;
    else if (findTraces(read.tour, names, 1).length > 0) notes.push(`Left out ${f.name}${TOUR_FILE_SUFFIX}: its text names a path of this computer.`);
    else tours.push({ name: f.name, tour: read.tour });
  }
  return { tours, notes };
}

export interface CollectInput {
  home: string;
  model: string;
  /** The solution by its file name, never a path. */
  solution: string;
  example: boolean;
  version: string;
  tours: readonly { name: string; tour: Tour }[];
  now?: Date;
  /**
   * The folder the model file was opened with (`--source`): the export's server opens the model with it, as that window,
   * so the zoning the folder shares counts. It reads no source text (`sources: false`) and the page names no path.
   */
  sourceDir?: string;
}

export interface Collected {
  city: CityExport;
  /** Per tour of the solution, the stations that show less than written because a ref names nothing now. */
  outdated: { name: string; stations: number }[];
}

/** Opens the model with a server of its own and keeps what a view is told. */
export async function collectCity(input: CollectInput): Promise<Collected> {
  const server = new CodeCivitasServer({ home: input.home, port: 0, openBrowser: false, sources: false, trail: false, chronicle: false, buildWorker: false, compareWorker: false, lotWorker: false });
  try {
    await server.open(input.model, input.sourceDir !== undefined ? { sourceDir: input.sourceDir } : {});
    const hub = server.hub;
    const got: ServerMessage[] = [];
    const view = hub.attach((m) => got.push(m), CAPABILITIES);
    await until(() => hub.status.state === "ready" && got.some((m) => m.type === "coverage" && m.coverage?.state !== "pending"), "the city");
    const store = hub.modelStore!;

    const ask = <T extends ServerMessage["type"]>(message: Record<string, unknown> & { type: string }, answer: T): Extract<ServerMessage, { type: T }> => {
      got.length = 0;
      hub.handle(view.id, { requestId: "export", ...message } as never);
      const found = got.find((m) => (m as { requestId?: string }).requestId === "export");
      if (!found || found.type !== answer) throw new Error(`city export: ${message.type} was not answered: ${(found as { message?: string } | undefined)?.message ?? "no answer"}`);
      return found as Extract<ServerMessage, { type: T }>;
    };

    const messages: ServerMessage[] = [];
    for (const type of SESSION) {
      const message = [...got].reverse().find((m) => m.type === type);
      if (!message) continue;
      if (message.type === "model.status") messages.push({ type: "model.status", status: exportStatus(message.status, input.solution) });
      else if (message.type === "city") messages.push({ type: "city", city: { ...message.city, source: exportSource(message.city.source, input.solution) } });
      else if (message.type === "coverage") messages.push({ type: "coverage", coverage: exportCoverage(message.coverage) });
      else messages.push(message);
    }
    // The page reads no Git history.
    messages.push({ type: "churn", churn: encodeChurn(churnState(store.city, "none", "off")) });

    const facts = ask({ type: "codeFacts.request" }, "codeFacts").facts;
    if (!facts) throw new Error("city export: the server gave no lens data for the city");
    const details: Record<string, TypeDetails> = {};
    for (const t of store.model.types) details[t.id] = ask({ type: "details.request", id: t.id }, "details").details;
    // The file tree is made in turns, so awaited.
    got.length = 0;
    hub.handle(view.id, { type: "files.request", requestId: "export-files" });
    const files = await until(() => got.find((m) => (m as { requestId?: string }).requestId === "export-files"), "the file tree");
    if (files.type !== "files") throw new Error(`city export: files.request was not answered: ${(files as { message?: string }).message ?? ""}`);

    const { warnings: _warnings, ...model } = store.model;
    const outdated: Collected["outdated"] = [];
    const tours = input.tours.map(({ name, tour }) => {
      const resolved = resolveTour(tour, (scene) => hub.resolveScene(scene), store);
      if (resolved.outdated > 0) outdated.push({ name, stations: resolved.outdated });
      return { name, tour: resolved.tour, labels: resolved.labels };
    });
    const city: CityExport = {
      format: CITY_EXPORT_FORMAT,
      version: input.version,
      serverVersion: SERVER_VERSION,
      exportedAt: (input.now ?? new Date()).toISOString(),
      solution: input.solution,
      example: input.example,
      messages,
      facts,
      files: files.tree,
      model: { ...model, source: exportSource(model.source, input.solution) },
      details,
      tours,
    };
    return { city, outdated };
  } finally {
    await server.close();
  }
}

/**
 * A model's source as the page names it: by file names, never a path. `solution` is the name the export goes by (the
 * filter's for a model made through a solution filter); with a filter, `source.solution` names the solution it filters
 * and `source.filter` the filter, as in the model (core `solutionPathOf` gives the filter's name for the land).
 */
export function exportSource<S extends { solution?: unknown; filter?: unknown }>(source: S, solution: string): S {
  const { filter, ...rest } = source;
  if (typeof filter !== "string") return { ...rest, solution } as unknown as S;
  const fileName = (path: string) => path.split(/[\\/]/).filter((part) => part !== "").pop() ?? path;
  return { ...rest, solution: typeof rest.solution === "string" ? fileName(rest.solution) : solution, filter: fileName(filter) } as unknown as S;
}

/** The status without what belongs to a server, its agent and this machine. */
export function exportStatus(status: ModelStatus, solution: string): ModelStatus {
  const { planning: _p, way: _w, freshness: _f, resurvey: _r, exportParts: _e, leftOut: _l, warnings: _x, start: _s, expectedModelPath: _m, ...rest } = status;
  return { ...rest, solution };
}

/** The coverage with its files named inside the solution only, and without the server's sentence. */
export function exportCoverage(coverage: CoverageInfo | null): CoverageInfo | null {
  if (!coverage) return null;
  const { message: _message, named, ...rest } = coverage;
  const name = (path: string) => (isAbsolute(path) ? basename(path) : path);
  return { ...rest, ...(named !== undefined ? { named: name(named) } : {}), files: coverage.files.map((f) => ({ ...f, path: name(f.shown), shown: name(f.shown) })) };
}

/** What the tours need of the model store. */
export interface TourStore {
  index: { resolve(ref: string): { ok: true; ids: string[] } | { ok: false } };
  resolveMember(ref: string): string | null;
  label(id: string): string;
  describeOpen(symbol: string): string;
}

type Resolve = (scene: Scene) => { ok: true; scene: Scene } | { ok: false; message: string };

/**
 * A tour with its refs as IDs: each station's scene resolved as the server resolves it when it plays the station, the
 * refs that name nothing now left out (as the server leaves them out of an outdated station), the code panel not
 * opened (the page has no source text), and the evidence as IDs with their names (`labels`, at most five IDs per
 * ref, as the server's tour bar).
 */
export function resolveTour(tour: Tour, resolveScene: Resolve, store: TourStore): { tour: Tour; labels: Record<string, string>; outdated: number } {
  const labels: Record<string, string> = {};
  let outdated = 0;
  const known = (ref: string) => resolveScene({ select: [ref] }).ok;
  const stations = tour.stations.map((station): TourStation => {
    const refs = [...sceneRefs(station.scene), ...(station.symbols ?? [])];
    const missing = new Set(refs.filter((r) => !known(r)));
    if (missing.size > 0) outdated++;
    const resolved = resolveScene(sceneWithout(station.scene, missing));
    // Each ref resolves alone; together they still may not (an `open` naming several symbols): the scene keeps none.
    const scene: Scene = resolved.ok ? { ...resolved.scene } : { ...(station.scene.lens ? { lens: station.scene.lens } : {}) };
    // The page has no source text, so the station frames what it would open instead of opening an empty code panel.
    if (scene.open) {
      if (!scene.camera && (scene.select ?? []).length === 0) scene.camera = { frame: [scene.open.symbol] };
      delete scene.open;
    }
    const symbols: string[] = [];
    for (const ref of station.symbols ?? []) {
      if (missing.has(ref)) continue;
      const member = store.resolveMember(ref);
      const r = store.index.resolve(ref);
      const ids = member ? [member] : r.ok ? r.ids.slice(0, 5) : [];
      for (const id of ids) {
        labels[id] = member ? store.describeOpen(member).split(" = ")[0]! : store.label(id);
        symbols.push(id);
      }
    }
    const { symbols: _symbols, ...rest } = station;
    return { ...rest, scene, ...(symbols.length > 0 ? { symbols } : {}) };
  });
  return { tour: { ...tour, stations }, labels, outdated };
}

/** Waits until `done` gives something, and returns it. */
async function until<T>(done: () => T | undefined | false, what: string, ms = 120_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const found = done();
    if (found) return found;
    if (Date.now() > end) throw new Error(`city export: ${what} did not come`);
    await new Promise((r) => setTimeout(r, 25));
  }
}
