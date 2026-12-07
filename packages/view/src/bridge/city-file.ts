/**
 * The data of a city exported as one page (`codecivitas city export`): the city as a CodeCivitas server told it, as JSON
 * in one block of the page (gzip, in base64), and the files of the online demo made of it in the page (`cityFiles`), so
 * the demo bridge answers from them (`city.ts`).
 *
 * The block holds no source text: the cards, the members and the relations, the lens data and the file tree, never the
 * content of a file. Names from the code are in it, and the page says so. The command writes it (`packages/cli`); this
 * module reads it.
 *
 * No DOM, tested in Node.
 */

import type { CodeFacts, FileTree, Model, ServerMessage, TypeDetails } from "@codecivitas/core";
import { DEMO_FORMAT, demoGraph, demoMembers, type DemoChunk, type DemoSession } from "./demo-data.js";
import { demoTour, type NamedDemoTour } from "./demo-tour.js";

/** Raised when the block or its shapes change; a page reads only the block of its own format. */
export const CITY_FILE_FORMAT = 1;

/** The `id` of the page's `<script type="application/json">` element that holds the block. */
export const CITY_DATA_ID = "codecivitas-city";

/** The block of an exported city. */
export interface CityFile {
  format: typeof CITY_FILE_FORMAT;
  /** The version of the CodeCivitas that exported it. */
  version: string;
  serverVersion: string;
  /** When it was exported (ISO 8601). */
  exportedAt: string;
  /** The solution by its file name ("Shop.sln"), never by a path. */
  solution: string;
  /** The generated sample city (`codecivitas city export --sample`): the page says it is no real program. */
  example: boolean;
  /** What a window gets when it connects, in the server's order: status, city, signs, changes, coverage, history. */
  messages: ServerMessage[];
  facts: CodeFacts;
  files: FileTree;
  /** The model with its members, without its warnings; `source.solution` is `solution`. */
  model: Model;
  /** The card of every type, by type ID. */
  details: Record<string, TypeDetails>;
  /** The solution's own tours, their refs resolved to IDs. */
  tours: NamedDemoTour[];
}

/** Why a block cannot be read; the page says it. `empty`: there is no city at all (the template itself). */
export class CityFileError extends Error {
  constructor(
    message: string,
    readonly empty = false,
  ) {
    super(message);
  }
}

/**
 * The JSON of the block from its element's text: gzip in base64, as the command writes it. Throws `CityFileError`
 * (empty) when the text is not that, as in the template itself.
 */
export async function cityJson(text: string): Promise<string> {
  const base64 = text.trim();
  if (base64 === "" || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw new CityFileError("The page holds no city.", true);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  try {
    return await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
  } catch {
    throw new CityFileError("The city in this page is damaged: its data cannot be unpacked.");
  }
}

/** The block from its JSON; throws `CityFileError` for anything else. */
export function readCityFile(text: string): CityFile {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new CityFileError("The page holds no city: its data block is not JSON.", true);
  }
  const file = data as Partial<CityFile> | null;
  if (!file || typeof file !== "object" || Array.isArray(file)) throw new CityFileError("The page holds no city.", true);
  if (file.format !== CITY_FILE_FORMAT) throw new CityFileError(`The city in this page has format ${String(file.format)}; this page reads format ${CITY_FILE_FORMAT}.`);
  for (const key of ["messages", "model", "details", "facts", "files", "tours"] as const) {
    if (file[key] === undefined || file[key] === null) throw new CityFileError(`The city in this page lacks its ${key}.`);
  }
  return file as CityFile;
}

/** The files of the demo (`data/...`, as `DemoBridge` reads them) made of the block. */
export function cityFiles(city: CityFile): Map<string, unknown> {
  const status = city.messages.find((m): m is Extract<ServerMessage, { type: "model.status" }> => m.type === "model.status")?.status;
  const tours = city.tours;
  const session: DemoSession = { format: DEMO_FORMAT, serverVersion: city.serverVersion, messages: city.messages, chunks: 1, ...(tours.length > 0 ? { curated: tours.length } : {}) };
  // One chunk: everything is in the page already.
  const chunk: DemoChunk = {};
  for (const [id, details] of Object.entries(city.details)) chunk[id] = { details, sources: [] };
  const central = status?.facts?.central;
  return new Map<string, unknown>([
    ["data/session.json", session],
    ["data/tour.json", demoTour(city.model, { facts: city.facts, ...(central ? { central } : {}) }, { example: city.example, code: false, solution: city.solution })],
    ["data/curated-tours.json", tours],
    ["data/types/0.json", chunk],
    ["data/members.json", demoMembers(city.model)],
    ["data/graph.json", demoGraph(city.model, city.solution)],
    ["data/code-facts.json", city.facts],
    ["data/files.json", city.files],
  ]);
}
