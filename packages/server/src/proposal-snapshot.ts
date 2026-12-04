/**
 * The model as it was when a proposal was ordered (acceptance): the "before" of `compareModels`. The model
 * file itself is overwritten by the next analysis, so the server keeps a copy of what the comparison reads, next to
 * the proposals (`proposals/<name>-<hash>/<key>.snapshot.json.gz`).
 *
 * Why not the whole model: at L (100 000 types with members) the export is about 530 MB of JSON. The comparison reads
 * projects, types, the member signatures with their access, the type edges and `analyses`; it never reads member
 * edges (a third of the file), member places, notes or AI tags. Edges and members are written as tuples that point
 * at the type by its row instead of repeating two long IDs. The result is gzipped (level 1: three times faster than
 * the default for a few percent more bytes). Several orders on the same model share one file: the key is a hash of
 * its content.
 *
 * Read back, the snapshot is a valid `Model` for `compareModels`; member places are zero and member edges, warnings,
 * notes and AI tags are missing. It is not a model for anything else.
 */

import { createHash } from "node:crypto";
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  unlinkSync,
  utimesSync,
} from "node:fs";
import { renameWithRetries } from "./home-file.js";
import { jsonOfBytes } from "./model-text.js";
import { tempOf } from "./plans.js";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { createGzip, gunzip } from "node:zlib";
import {
  MODEL_SCHEMA,
  type Analyses,
  type Edge,
  type Member,
  type Model,
  type ModelSource,
  type Project,
  type TypeNode,
} from "@codecivitas/core";

export const SNAPSHOT_SCHEMA = "codecivitas.snapshot/0.1";

const gunzipAsync = promisify(gunzip);

/** [from row, to row, kind, count] or [from row, to row, kind, count, 1] for an uncertain edge. */
type EdgeTuple = [number, number, string, number] | [number, number, string, number, 1];
/**
 * [type row, id, name, kind, access]. `id` is the rest after `m:<TypeKey>.` when the member ID has the recommended
 * form, else the whole ID with a sixth element 1.
 */
type MemberTuple = [number, string, string, string, string] | [number, string, string, string, string, 1];

interface SnapshotFile {
  schema: typeof SNAPSHOT_SCHEMA;
  source: ModelSource;
  projects: Project[];
  types: TypeNode[];
  edges: EdgeTuple[];
  members?: MemberTuple[];
  analyses?: Analyses;
}

/** What the comparison needs of a model, in the stored form. Pure. */
function slim(model: Model): SnapshotFile {
  const row = new Map<string, number>();
  const types = model.types.map((t, i) => {
    row.set(t.id, i);
    // Notes and AI tags are not read by the comparison; everything else of the type is.
    const { notes: _notes, aiTags: _tags, ...rest } = t;
    return rest;
  });
  const edges: EdgeTuple[] = [];
  for (const e of model.edges) {
    const a = row.get(e.from);
    const b = row.get(e.to);
    // Edges to types the model does not list are left out by the comparison as well.
    if (a === undefined || b === undefined) continue;
    edges.push(e.uncertain ? [a, b, e.kind, e.count, 1] : [a, b, e.kind, e.count]);
  }
  const file: SnapshotFile = { schema: SNAPSHOT_SCHEMA, source: model.source, projects: model.projects, types, edges };
  if (model.members) {
    const members: MemberTuple[] = [];
    for (const m of model.members) {
      const r = row.get(m.type);
      if (r === undefined) continue;
      const prefix = m.type.startsWith("t:") ? `m:${m.type.slice(2)}.` : null;
      members.push(prefix && m.id.startsWith(prefix) ? [r, m.id.slice(prefix.length), m.name, m.kind, m.access] : [r, m.id, m.name, m.kind, m.access, 1]);
    }
    file.members = members;
  }
  if (model.analyses) file.analyses = model.analyses;
  return file;
}

/** The snapshot as a model for `compareModels`. */
function rehydrate(file: SnapshotFile): Model {
  const types = file.types;
  const edges: Edge[] = file.edges.map((e) => {
    const edge: Edge = { from: types[e[0]]!.id, to: types[e[1]]!.id, kind: e[2], count: e[3] };
    if (e[4] === 1) edge.uncertain = true;
    return edge;
  });
  const model: Model = { schema: MODEL_SCHEMA, source: file.source, projects: file.projects, types, edges };
  if (file.members) {
    model.members = file.members.map((m): Member => {
      const type = types[m[0]]!.id;
      const id = m[5] === 1 ? m[1] : `m:${type.slice(2)}.${m[1]}`;
      return { id, type, name: m[2], kind: m[3] as Member["kind"], access: m[4] as Member["access"], file: null, start: 0, end: 0, loc: 0 };
    });
  }
  if (file.analyses) model.analyses = file.analyses;
  return model;
}

/** The model as the comparison reads it, without writing anything: for tests and for a caller that keeps it in memory. */
export function snapshotModel(model: Model): Model {
  return rehydrate(JSON.parse(JSON.stringify(slim(model))) as SnapshotFile);
}

export interface WrittenSnapshot {
  /** Hash of the content; the file is `<key>.snapshot.json.gz` in the directory. */
  key: string;
  /** Size of the file in bytes. */
  bytes: number;
}

export const snapshotFile = (dir: string, key: string) => join(dir, `${key}.snapshot.json.gz`);

/**
 * Is this a key `writeSnapshot` makes (16 hex digits)? Keys come back from the proposals file, which is data on disk:
 * read and delete take only such keys, so no key leads out of the folder ("../x") or names another file.
 */
export const isSnapshotKey = (key: unknown): key is string => typeof key === "string" && /^[0-9a-f]{16}$/.test(key);

/** The key of a snapshot file name; null for other files. */
export function snapshotKeyOf(fileName: string): string | null {
  const m = /^([0-9a-f]{16})\.snapshot\.json\.gz$/.exec(fileName);
  return m ? m[1]! : null;
}

/** Characters per piece of the written JSON: small against V8's string limit, large enough to keep hashing cheap. */
export const SNAPSHOT_PIECE_CHARS = 1 << 20;
/** Up to this many characters the pieces of the first pass are kept for the second, instead of serializing again. */
const KEEP_PIECES_CHARS = 64 * (1 << 20);

/**
 * The JSON of a snapshot file in pieces of about `pieceChars` characters. Joined, the pieces are
 * exactly `JSON.stringify(file)`: the same keys in the same order, a key whose value is undefined left out, an
 * undefined or function element of an array written as `null`. Only the top level and its arrays are taken apart;
 * each element (a type, an edge tuple, a member tuple) is stringified whole, so no piece holds more than one element
 * beyond `pieceChars`. This is what lets a model beyond V8's string limit (about 536 M characters) be written.
 */
function* jsonPieces(file: object, pieceChars: number): Generator<string> {
  let parts: string[] = [];
  let length = 0;
  const add = (text: string) => {
    parts.push(text);
    length += text.length;
  };
  add("{");
  let first = true;
  for (const [key, value] of Object.entries(file)) {
    const whole = Array.isArray(value) ? null : JSON.stringify(value);
    if (!Array.isArray(value) && whole === undefined) continue;
    add(`${first ? "" : ","}${JSON.stringify(key)}:`);
    first = false;
    if (!Array.isArray(value)) {
      add(whole!);
      continue;
    }
    add("[");
    for (let i = 0; i < value.length; i++) {
      add(`${i === 0 ? "" : ","}${JSON.stringify(value[i]) ?? "null"}`);
      if (length >= pieceChars) {
        yield parts.join("");
        parts = [];
        length = 0;
      }
    }
    add("]");
  }
  add("}");
  yield parts.join("");
}

/** The snapshot JSON of a model as one string, as `writeSnapshot` wrote it before: for comparing bytes in tests. */
export const snapshotJson = (model: Model): string => JSON.stringify(slim(model));

/** The snapshot JSON of a model in pieces; joined, they equal `snapshotJson(model)`. */
export const snapshotJsonPieces = (model: Model, pieceChars = SNAPSHOT_PIECE_CHARS): Generator<string> => jsonPieces(slim(model), pieceChars);

/** Gives other work on the thread a turn. */
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * Writes the snapshot of a model into `dir`. A snapshot of the same content that is already there is kept.
 *
 * The JSON is never one string: it is made in pieces, hashed in a first pass (the key decides
 * whether anything is written), then made again and gzipped as a stream into the file (pieces up to 64 M characters
 * are kept from the first pass instead). The bytes are the same as `gzip(JSON.stringify(file), level 1)`, the key
 * the same as before, so snapshots written by an earlier version are found again. Serializing runs on this thread,
 * one piece at a time with turns for other work in between; the compression runs off it.
 */
export async function writeSnapshot(dir: string, model: Model, pieceChars = SNAPSHOT_PIECE_CHARS): Promise<WrittenSnapshot> {
  const file = slim(model);
  const hash = createHash("sha256");
  let kept: string[] | null = [];
  let chars = 0;
  let n = 0;
  for (const piece of jsonPieces(file, pieceChars)) {
    hash.update(piece);
    chars += piece.length;
    if (kept && chars <= KEEP_PIECES_CHARS) kept.push(piece);
    else kept = null;
    if (++n % 16 === 0) await turn();
  }
  const key = hash.digest("hex").slice(0, 16);
  const path = snapshotFile(dir, key);
  if (existsSync(path)) {
    // Young again, so a collection of another CodeCivitas leaves it to this order (`SNAPSHOT_GRACE_MS`).
    try {
      const now = new Date();
      utimesSync(path, now, now);
    } catch {
      // Read-only: it is still there.
    }
    return { key, bytes: readFileSync(path).length };
  }
  mkdirSync(dir, { recursive: true });
  // Written next to it under a name of this process alone (two CodeCivitas may order on one model), then renamed: a crash
// never leaves half a file. The same model gives the same bytes, so either rename is right.
  const temp = tempOf(path);
  const pieces = kept ?? jsonPieces(file, pieceChars);
  kept = null;
  try {
    await pipeline(
      Readable.from((function* () {
        for (const piece of pieces) yield Buffer.from(piece, "utf8");
      })()),
      createGzip({ level: 1 }),
      createWriteStream(temp),
    );
  } catch (e) {
    rmSync(temp, { force: true });
    throw e;
  }
  const bytes = statSync(temp).size;
  try {
    renameWithRetries(temp, path);
  } catch (e) {
    rmSync(temp, { force: true });
    if (!existsSync(path)) throw e;
  }
  return { key, bytes };
}

/** Reads a snapshot back as a model for `compareModels`; null when the file is missing or unreadable, or the key is none. */
export async function readSnapshot(dir: string, key: string): Promise<Model | null> {
  if (!isSnapshotKey(key)) return null;
  const path = snapshotFile(dir, key);
  if (!existsSync(path)) return null;
  try {
    // Read as a model is read: in pieces when large, never as one string beyond 64 MB.
    const file = jsonOfBytes(await gunzipAsync(readFileSync(path))) as SnapshotFile;
    if (file.schema !== SNAPSHOT_SCHEMA || !Array.isArray(file.types) || !Array.isArray(file.edges) || !Array.isArray(file.projects)) return null;
    return rehydrate(file);
  } catch {
    return null;
  }
}

/** Deletes a snapshot; false when there was none, or the key is none (then nothing is touched). */
export function deleteSnapshot(dir: string, key: string): boolean {
  if (!isSnapshotKey(key)) return false;
  const path = snapshotFile(dir, key);
  if (!existsSync(path)) return false;
  unlinkSync(path);
  return true;
}
