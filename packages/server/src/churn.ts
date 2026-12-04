/**
 * The history of the sources for the lens Hotspots: how often the files of each type changed in the
 * window before the last commit, read from Git (`source-git.ts`) and mapped to the buildings of the city through the
 * spans of the model (`SourceIndex`). Pure readers (`LogReader`, `TreeReader`) and the mapping (`churnOf`) need no
 * process; `ChurnTracker` runs Git, keeps the history per HEAD and follows new commits.
 *
 * What counts (the rules live in core, `lens-hotspots.ts`): commits in the window (author time), merges left out; a
 * commit that only moves files is followed, not counted; a sweeping commit (`sweepThreshold` source files or more) is
 * counted apart and not for the files it touches. A file renamed later counts its older commits for its new path. A
 * type that shares a file gets the file's commits by its share of the lines; a partial type counts a commit once.
 *
 * Authors are counted, never kept: the reader turns an e-mail address into a salted number at once, and only counts of
 * them leave this module. Nothing here writes to the disk or the repository.
 *
 * Never blocking: Git runs as a child process at low priority, its output is read as it comes (a chunk at a time), and
 * the mapping walks the commits once (L, 100,000 files: see the measurements in the report of the lane).
 */

import { randomBytes } from "node:crypto";
import { realpathSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import {
  CHURN_MAX,
  CHURN_MAX_COMMITS,
  CHURN_UNKNOWN,
  CHURN_WINDOW_DAYS,
  ChurnBit,
  churnState,
  FREQUENT_MIN,
  FREQUENT_SHARE,
  isGeneratedFile,
  sweepThreshold,
  type CityChurn,
  type CityPackage,
  type ChurnInfo,
  type ChurnReason,
  togetherSteps,
  type BuildingRelations,
  buildingRelationSteps,
  type TogetherCommit,
  type GitRefusal,
  type SweepingCommit,
} from "@codecivitas/core";
import { pathKey, sourceIndexOf, type SourceIndex } from "./construction.js";
import {
  GIT_TIMEOUT,
  gitFound,
  gitHead,
  gitIsAncestor,
  gitLog,
  GitRefusedError,
  GitRepositoryChangedError,
  gitShallow,
  gitTree,
  openRepo,
  recheckRepo,
  type GitRepo,
} from "./source-git.js";
import type { TrackedModel } from "./source-watch.js";

// --- reading Git's output ----------------------------------------------------------------------------------------

/** How a commit changed a file. */
export const EntryKind = { Changed: 0, Added: 1, Deleted: 2, Renamed: 3, Moved: 4 } as const;

/** One commit: author time (s), author as a number of this history, and per changed file its path, kind, old path. */
export interface HistoryCommit {
  hash: string;
  at: number;
  /** The first commit of the repository (no parent): an import, sweeping whatever its size. */
  root: boolean;
  author: number;
  paths: Int32Array;
  kinds: Uint8Array;
  /** The old path of a rename, -1 for none. */
  from: Int32Array;
}

/** Paths of a history, each once: the commits and the files of the last commit refer to them by number. */
export class PathTable {
  readonly paths: string[] = [];
  private readonly ids = new Map<string, number>();

  id(path: string): number {
    let id = this.ids.get(path);
    if (id === undefined) {
      id = this.paths.length;
      this.paths.push(path);
      this.ids.set(path, id);
    }
    return id;
  }

  get size(): number {
    return this.paths.length;
  }
}

/** Feeds NUL-separated output a chunk at a time; a field split across chunks is joined. */
class FieldReader {
  private rest = "";

  constructor(private readonly field: (f: string) => void) {}

  push(chunk: string): void {
    const text = this.rest + chunk;
    let from = 0;
    for (;;) {
      const nul = text.indexOf("\0", from);
      if (nul < 0) break;
      this.field(text.slice(from, nul));
      from = nul + 1;
    }
    this.rest = text.slice(from);
  }

  /** The last field, when the output did not end with NUL. */
  end(): void {
    if (this.rest !== "") this.field(this.rest);
    this.rest = "";
  }
}

/** A salt per process: the numbers of authors mean nothing outside it. */
const SALT = randomBytes(8).toString("hex");

/** FNV-1a over the salted, lower-cased address, 52 bits: a number for "the same author", not the address. */
function authorHash(address: string): number {
  const s = SALT + address.trim().toLowerCase();
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
  }
  return (h2 & 0xfffff) * 0x100000000 + h1;
}

/**
 * Reads `git log -z --name-status -M` in `LOG_FORMAT`: a header (record separator, hash, author time, parents, address) and then
 * per file a status field and one path, or two for a rename or copy. The address is hashed at once and dropped.
 */
export class LogReader {
  readonly commits: HistoryCommit[] = [];
  /** Author hash → number in this history. */
  readonly authors: Map<number, number>;
  private readonly fields: FieldReader;
  private current: { hash: string; at: number; root: boolean; author: number; paths: number[]; kinds: number[]; from: number[] } | null = null;
  /** What the next field is: a status (or header), a path, the old path of a rename, its new path. */
  private expect: "status" | "path" | "old" | "new" = "status";
  private kind = 0;
  private old = -1;

  constructor(
    readonly table: PathTable,
    authors?: Map<number, number>,
  ) {
    this.authors = authors ?? new Map();
    this.fields = new FieldReader((f) => this.field(f));
  }

  push(chunk: string): void {
    this.fields.push(chunk);
  }

  /** The commits read, newest first. A commit cut off by a time limit is left out (`complete` false). */
  end(complete = true): HistoryCommit[] {
    if (complete) {
      this.fields.end();
      this.finish();
    }
    this.current = null;
    return this.commits;
  }

  private field(raw: string): void {
    const f = raw.charCodeAt(0) === 10 ? raw.slice(1) : raw;
    if (this.expect === "status" && f.charCodeAt(0) === 0x1e) {
      this.finish();
      const [hash = "", at = "0", parents = "", ...rest] = f.slice(1).split("\x1f");
      const h = authorHash(rest.join("\x1f"));
      let author = this.authors.get(h);
      if (author === undefined) this.authors.set(h, (author = this.authors.size));
      this.current = { hash, at: Number(at) || 0, root: parents.trim() === "", author, paths: [], kinds: [], from: [] };
      return;
    }
    if (f === "" || !this.current) return;
    switch (this.expect) {
      case "status": {
        const c = f[0]!;
        if (c === "R" || c === "C") {
          // R100 is a move without a change of content; a copy is a new file.
          this.kind = c === "C" ? EntryKind.Added : f.slice(1) === "100" ? EntryKind.Moved : EntryKind.Renamed;
          this.expect = "old";
        } else {
          this.kind = c === "A" ? EntryKind.Added : c === "D" ? EntryKind.Deleted : EntryKind.Changed;
          this.expect = "path";
        }
        return;
      }
      case "path":
        this.add(this.table.id(f), -1);
        this.expect = "status";
        return;
      case "old":
        this.old = this.table.id(f);
        this.expect = "new";
        return;
      case "new":
        this.add(this.table.id(f), this.kind === EntryKind.Added ? -1 : this.old);
        this.expect = "status";
        return;
    }
  }

  private add(path: number, from: number): void {
    const c = this.current!;
    c.paths.push(path);
    c.kinds.push(this.kind);
    c.from.push(from);
  }

  private finish(): void {
    const c = this.current;
    if (!c) return;
    this.commits.push({ hash: c.hash, at: c.at, root: c.root, author: c.author, paths: Int32Array.from(c.paths), kinds: Uint8Array.from(c.kinds), from: Int32Array.from(c.from) });
    this.current = null;
    this.expect = "status";
  }
}

/** Reads `git ls-tree -r -z --name-only`: the files of the last commit, as numbers of the path table. */
export class TreeReader {
  readonly files = new Set<number>();
  private readonly fields: FieldReader;

  constructor(readonly table: PathTable) {
    this.fields = new FieldReader((f) => f !== "" && this.files.add(this.table.id(f)));
  }

  push(chunk: string): void {
    this.fields.push(chunk);
  }

  end(): Set<number> {
    this.fields.end();
    return this.files;
  }
}

// --- the history of a repository ------------------------------------------------------------------------------

/** What was read from Git for one HEAD: the same for every model and city of the solution until the next commit. */
export interface GitHistory {
  /** Full hash and committer time (s) of the last commit. */
  head: string;
  headAt: number;
  windowDays: number;
  /** Start of the window (s): `windowDays` before the last commit. */
  since: number;
  table: PathTable;
  /** Files of the last commit below the solution directory. */
  tracked: Set<number>;
  /** Newest first. */
  commits: HistoryCommit[];
  authors: Map<number, number>;
  shallow: boolean;
  limited?: "commits" | "time";
  maxCommits: number;
  /** How long the reading took (ms). */
  ms: number;
}

/** Work items between two turns of the event loop in `churnOfAsync` (a few milliseconds each at 100,000 files). */
const SLICE = 8192;

/**
 * What the mapping needs of a city alone: its files (path keys of the model), numbered, which look generated, and per
 * file the buildings in it with their share of its lines, as flat arrays (`start` per file into `node` and `share`).
 * Kept per source index: a new commit maps the same city again without making them anew.
 */
interface CityFiles {
  keys: string[];
  no: Map<string, number>;
  generated: Uint8Array;
  start: Int32Array;
  node: Int32Array;
  share: Float64Array;
}

const filesOfIndex = new WeakMap<SourceIndex, CityFiles>();

/** The relations between the buildings, for "changed together": made once per index, as its files. */
const relationsOfIndex = new WeakMap<SourceIndex, BuildingRelations>();

function* cityFiles(index: SourceIndex): Generator<void, CityFiles> {
  const known = filesOfIndex.get(index);
  if (known) return known;
  const keys = [...index.spans.keys()];
  const no = new Map<string, number>();
  const generated = new Uint8Array(keys.length);
  const start = new Int32Array(keys.length + 1);
  const node: number[] = [];
  const share: number[] = [];
  for (let f = 0; f < keys.length; f++) {
    no.set(keys[f]!, f);
    generated[f] = isGeneratedFile(keys[f]!) ? 1 : 0;
    const { b, s } = fileShares(index, keys[f]!);
    node.push(...b);
    share.push(...s);
    start[f + 1] = node.length;
    if (f % SLICE === SLICE - 1) yield;
  }
  const out = { keys, no, generated, start, node: Int32Array.from(node), share: Float64Array.from(share) };
  filesOfIndex.set(index, out);
  return out;
}

/**
 * Per path of a history's table, for one city: the number of the city's file it is (-1: none, or outside the solution
 * directory `prefix`) and whether it is a source file by the extension of the model's sources (for the size of a
 * commit). Kept per table; a table only grows (a commit read on top adds paths), so only the new paths are looked at.
 */
const pathsOfTable = new WeakMap<PathTable, { index: SourceIndex; prefix: string; file: Int32Array; source: Uint8Array; done: number }>();

function* pathFiles(table: PathTable, prefix: string, index: SourceIndex, no: Map<string, number>): Generator<void, { file: Int32Array; source: Uint8Array }> {
  let k = pathsOfTable.get(table);
  if (!k || k.index !== index || k.prefix !== prefix) pathsOfTable.set(table, (k = { index, prefix, file: new Int32Array(0), source: new Uint8Array(0), done: 0 }));
  const size = table.size;
  if (k.file.length < size) {
    const file = new Int32Array(size);
    file.set(k.file);
    const source = new Uint8Array(size);
    source.set(k.source);
    k.file = file;
    k.source = source;
  }
  const paths = table.paths;
  for (let id = k.done; id < size; id++) {
    const p = paths[id]!;
    const key = prefix === "" ? pathKey(p) : p.startsWith(prefix) ? pathKey(p.slice(prefix.length)) : null;
    k.file[id] = key === null ? -1 : (no.get(key) ?? -1);
    k.source[id] = key !== null && index.isSource(key) ? 1 : 0;
    k.done = id + 1;
    if (id % SLICE === SLICE - 1) yield;
  }
  return k;
}

/** Day number (days since 1970-01-01 UTC) of a time in seconds. */
const dayOf = (s: number) => Math.max(1, Math.min(0xffff, Math.floor(s / 86_400)));
const iso = (s: number) => new Date(s * 1000).toISOString();

/**
 * Per file of the model the buildings in it and each one's share of its lines: the lines of a type's spans less the
 * spans of other buildings nested inside (an inner class with a building of its own). A file of one building gives it
 * all. Types without a building count for none.
 */
function fileShares(index: SourceIndex, key: string): { b: number[]; s: number[] } {
  const spans = index.spans.get(key) ?? [];
  const own = new Map<number, number>();
  // Sorted by start, longer first: a stack of the spans that contain the current one.
  const stack: { end: number; b: number; len: number; inner: number }[] = [];
  const close = (until: number) => {
    while (stack.length > 0 && stack[stack.length - 1]!.end < until) {
      const top = stack.pop()!;
      own.set(top.b, (own.get(top.b) ?? 0) + Math.max(0, top.len - top.inner));
    }
  };
  for (const span of spans) {
    const b = index.buildingOf(span.type);
    close(span.start);
    const len = Math.max(1, span.end - span.start + 1);
    // A span of another building inside the one around it takes its lines from it.
    const parent = stack[stack.length - 1];
    if (parent && parent.b !== b && span.end <= parent.end) parent.inner += len;
    stack.push({ end: span.end, b, len, inner: 0 });
  }
  close(Infinity);
  own.delete(-1);
  const total = [...own.values()].reduce((a, v) => a + v, 0);
  const b: number[] = [];
  const s: number[] = [];
  for (const [node, lines] of own) {
    b.push(node);
    s.push(total > 0 ? lines / total : 1 / own.size);
  }
  return { b, s };
}

/**
 * The columns of the lens Hotspots for a city: per building the counted commits of its files in the window, the
 * authors of those (a count), the day of the newest, and `ChurnBit`s. `prefix` is the solution directory below the top
 * of the work tree (`GitRepo.prefix`). Pure: the same history and city give the same columns. `churnOfAsync` does the
 * same in slices, giving the event loop a turn between them.
 */
export function churnOf(index: SourceIndex, history: GitHistory, prefix: string): CityChurn {
  const steps = churnSteps(index, history, prefix);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/** `churnOf` in slices of a few milliseconds: at 100,000 files the mapping never holds the event loop long. */
export async function churnOfAsync(index: SourceIndex, history: GitHistory, prefix: string, alive: () => boolean = () => true): Promise<CityChurn | null> {
  const steps = churnSteps(index, history, prefix);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
    await new Promise((resolve) => setImmediate(resolve));
    if (!alive()) return null;
  }
}

function* churnSteps(index: SourceIndex, history: GitHistory, prefix: string): Generator<void, CityChurn> {
  const started = performance.now();
  const city = index.city;
  const n = city.nodeCount;
  const { keys: fileKeys, no: fileNo, generated, start, node: shareNode, share } = yield* cityFiles(index);
  const { file: fileOfPath, source } = yield* pathFiles(history.table, prefix, index, fileNo);
  const files = fileKeys.length;
  const tracked = new Uint8Array(files);
  let work = 0;
  for (const id of history.tracked) {
    const f = fileOfPath[id]!;
    if (f >= 0) tracked[f] = 1;
    if (++work % SLICE === 0) yield;
  }

  const sweepFrom = sweepThreshold(files);
  const alias = new Int32Array(history.table.size).fill(-1);
  const resolve = (id: number) => {
    let cur = id;
    for (let hops = 0; alias[cur]! >= 0 && hops < 64; hops++) cur = alias[cur]!;
    return cur;
  };
  const changes = new Float64Array(n);
  const last = new Uint32Array(n);
  const authors = new Map<number, Set<number>>();
  const swept = new Uint8Array(n);
  /** A counted commit changed a file the building shares: its count is an estimate. */
  const estimated = new Uint8Array(n);
  const acc = new Float64Array(n);
  const stampB = new Int32Array(n).fill(-1);
  const fileCommits = new Uint32Array(files);
  const stampF = new Int32Array(files).fill(-1);
  const touched: number[] = [];
  const counter = new Set<number>();
  /** Per counted commit, the files of the city it changed: what "changed together" compares. */
  const commits: TogetherCommit[] = [];
  const examples: SweepingCommit[] = [];
  let inWindow = 0;
  let counted = 0;
  let sweeping = 0;
  let moves = 0;
  let other = 0;
  let oldest = Infinity;
  const fileOf = (id: number) => {
    const f = fileOfPath[resolve(id)]!;
    return f < 0 ? undefined : f;
  };

  for (let ci = 0; ci < history.commits.length; ci++) {
    const c = history.commits[ci]!;
    work += c.paths.length + 1;
    if (work >= SLICE) {
      work = 0;
      yield;
    }
    // Renames first, for every commit: an older commit of the old path counts for the path the file has now.
    let size = 0;
    let onlyMoves = c.paths.length > 0;
    for (let e = 0; e < c.paths.length; e++) {
      const kind = c.kinds[e]!;
      if (source[c.paths[e]!]) size++;
      if (e % SLICE === SLICE - 1) yield;
      if (kind !== EntryKind.Moved) onlyMoves = false;
      const from = c.from[e]!;
      if (from >= 0 && from !== c.paths[e]) alias[from] = resolve(c.paths[e]!);
    }
    if (c.at < history.since) continue;
    inWindow++;
    oldest = Math.min(oldest, c.at);
    // A first commit brings what was written elsewhere: an import, not a change, even of a small solution.
    if (size >= sweepFrom || (c.root && size > 1)) {
      sweeping++;
      examples.push({ commit: c.hash.slice(0, 7), at: iso(c.at), files: size, ...(c.root ? { first: true as const } : {}) });
      for (let e = 0; e < c.paths.length; e++) {
        const f = fileOf(c.paths[e]!);
        if (f !== undefined) for (let k = start[f]!; k < start[f + 1]!; k++) swept[shareNode[k]!] = 1;
        if (e % SLICE === SLICE - 1) yield;
      }
      continue;
    }
    if (onlyMoves) {
      moves++;
      continue;
    }
    // Documents, project files, settings: no change of code, and no share in "most commits".
    if (size === 0) {
      other++;
      continue;
    }
    counted++;
    counter.add(c.author);
    touched.length = 0;
    const changed: number[] = [];
    for (let e = 0; e < c.paths.length; e++) {
      const kind = c.kinds[e]!;
      if (kind === EntryKind.Deleted || kind === EntryKind.Moved) continue;
      const f = fileOf(c.paths[e]!);
      if (f === undefined || generated[f]) continue;
      if (stampF[f] !== ci) {
        stampF[f] = ci;
        fileCommits[f]!++;
        changed.push(f);
      }
      for (let k = start[f]!; k < start[f + 1]!; k++) {
        const node = shareNode[k]!;
        if (stampB[node] !== ci) {
          stampB[node] = ci;
          acc[node] = 0;
          touched.push(node);
        }
        acc[node]! += share[k]!;
        if (share[k]! < 1) estimated[node] = 1;
      }
    }
    if (changed.length > 0) commits.push({ files: changed, size });
    for (const node of touched) {
      changes[node]! += Math.min(1, acc[node]!);
      if (c.at > last[node]!) last[node] = c.at;
      let set = authors.get(node);
      if (!set) authors.set(node, (set = new Set()));
      set.add(c.author);
    }
  }

  // Per building: known when one of its files (not generated) is in the last commit; the bits.
  const known = new Uint8Array(n);
  const bits = new Uint8Array(n);
  const fileCount = new Uint8Array(n);
  let knownFiles = 0;
  let changedFiles = 0;
  let notCommitted = 0;
  let generatedFiles = 0;
  const frequent: { f: number; commits: number }[] = [];
  for (let f = 0; f < files; f++) {
    if (f % SLICE === SLICE - 1) yield;
    const isFrequent = counted > 0 && fileCommits[f]! >= FREQUENT_MIN && fileCommits[f]! / counted >= FREQUENT_SHARE;
    if (isFrequent) frequent.push({ f, commits: fileCommits[f]! });
    if (generated[f]) generatedFiles++;
    else if (tracked[f]) knownFiles++;
    else notCommitted++;
    if (fileCommits[f]! > 0) changedFiles++;
    for (let k = start[f]!; k < start[f + 1]!; k++) {
      const node = shareNode[k]!;
      if (fileCount[node]! < 255) fileCount[node]!++;
      if (generated[f]) bits[node]! |= ChurnBit.GeneratedFile;
      else if (tracked[f]) known[node] = 1;
      else bits[node]! |= ChurnBit.NotCommitted;
      if (estimated[node]) bits[node]! |= ChurnBit.Shared;
      if (isFrequent) bits[node]! |= ChurnBit.Frequent;
    }
  }
  const columns = { changes: new Uint16Array(n), authors: new Uint8Array(n), lastDay: new Uint16Array(n), bits };
  for (let i = 0; i < n; i++) {
    if (i % (SLICE * 4) === SLICE * 4 - 1) yield;
    if (city.kind[i] !== 4) continue;
    if (fileCount[i]! > 1) bits[i]! |= ChurnBit.Partial;
    if (!known[i]) {
      columns.changes[i] = CHURN_UNKNOWN;
      continue;
    }
    const v = Math.min(CHURN_MAX, Math.round(changes[i]!));
    columns.changes[i] = v;
    columns.authors[i] = Math.min(255, authors.get(i)?.size ?? 0);
    columns.lastDay[i] = last[i]! > 0 ? dayOf(last[i]!) : 0;
    if (v === 0 && swept[i]) bits[i]! |= ChurnBit.OnlySweeping;
  }
  // The same commits, compared pair by pair with the relations of the model (`core/co-change.ts`).
  const buildingOf = (type: number) => index.buildingOf(type);
  let relations = relationsOfIndex.get(index);
  if (!relations) relationsOfIndex.set(index, (relations = yield* buildingRelationSteps(index.model, buildingOf)));
  const together = yield* togetherSteps({ model: index.model, city, buildingOf, files: { start, node: shareNode, share }, commits }, relations);
  frequent.sort((a, b) => b.commits - a.commits || (fileKeys[a.f]! < fileKeys[b.f]! ? -1 : 1));
  examples.sort((a, b) => b.files - a.files || (a.at < b.at ? 1 : -1));
  const info: ChurnInfo = {
    state: "ready",
    nodes: n,
    windowDays: history.windowDays,
    head: history.head.slice(0, 7),
    headAt: iso(history.headAt),
    from: iso(history.since),
    ...(Number.isFinite(oldest) ? { oldest: iso(oldest) } : {}),
    commits: inWindow,
    counted,
    sweeping,
    sweepFrom,
    sweepingExamples: examples.slice(0, 3),
    moves,
    other,
    ...(history.limited ? { limited: history.limited } : {}),
    maxCommits: history.maxCommits,
    ...(history.shallow ? { shallow: true as const } : {}),
    authors: counter.size,
    files: { known: knownFiles, changed: changedFiles, notCommitted, generated: generatedFiles },
    frequent: frequent.slice(0, 5).map(({ f, commits }) => ({ path: index.paths.get(fileKeys[f]!) ?? fileKeys[f]!, commits, share: commits / counted })),
    ms: Math.round(history.ms + (performance.now() - started)),
  };
  return { info, ...columns, together };
}

// --- following a repository -----------------------------------------------------------------------------------

/**
 * A new city of the same commit is mapped from the history kept (no Git): "pending" is said only when that takes
 * longer than this, so the lens does not flash "updating history" for a re-layout or a new analysis (L: 0.2 s).
 */
export const REMAP_PENDING_MS = 1000;

export interface ChurnOptions {
  /** The Git binary, or false: no history. Default "git". */
  git?: string | false;
  /** Days before the last commit. Default `CHURN_WINDOW_DAYS`. */
  windowDays?: number;
  /** At most this many commits. Default `CHURN_MAX_COMMITS`. */
  maxCommits?: number;
  /** Time limit of reading the history (ms); the commits read until then are used. Default 60 s. */
  logTimeoutMs?: number;
  /** Time limit of the small calls (ms). Default 20 s. */
  gitTimeoutMs?: number;
  /** How often HEAD is looked at for a new commit (ms). Default 2 s; 0: never. */
  headPollMs?: number;
  /** A new city of the history at hand hears "pending" only when its mapping takes longer (ms). Default `REMAP_PENDING_MS`. */
  remapPendingMs?: number;
  log?: (line: string) => void;
}

/**
 * Reads the history of the solution shown and keeps it per HEAD; maps it to every city of that solution (a new
 * analysis, a re-layout: the history is not read again). A new commit on top is read on top; a checkout or reset reads
 * anew. `onChange` hears every state for the city shown: pending while Git reads, ready, or none with the reason.
 */
export class ChurnTracker {
  onChange: (churn: CityChurn | null, city: CityPackage | null) => void = () => {};

  private dir: string | null = null;
  private repo: GitRepo | null | undefined = undefined;
  private reason: ChurnReason | null = null;
  /** With reason "refused": what in the repository keeps Git from being called. */
  private refused: GitRefusal | null = null;
  private history: GitHistory | null = null;
  private store: TrackedModel | null = null;
  private index: SourceIndex | null = null;
  private current: { city: CityPackage; churn: CityChurn } | null = null;
  private readonly mapped = new WeakMap<CityPackage, { head: string; churn: CityChurn }>();
  private reading: Promise<void> | null = null;
  /** Mapping the history to the city shown, in slices (`churnOfAsync`). */
  private mapping: Promise<void> | null = null;
  private again = false;
  private generation = 0;
  private pollTimer: NodeJS.Timeout | null = null;
  private pollSig = "";
  private polling = false;
  /** For measuring: the last reading (full or on top), how many commits, how long. */
  lastRead: { full: boolean; commits: number; ms: number; at: number } | null = null;

  constructor(private readonly options: ChurnOptions = {}) {}

  /** The history for the city shown: ready, pending or none; null when nothing is followed. */
  get churn(): CityChurn | null {
    return this.current?.churn ?? null;
  }

  /** The state for a city: its columns when they belong to it, else pending or none. */
  forCity(city: CityPackage | null): CityChurn | null {
    if (!city) return null;
    if (this.current?.city === city) return this.current.churn;
    return this.store ? churnState(city, this.reason ? "none" : "pending", this.reason ?? undefined, this.refused ?? undefined) : null;
  }

  /** The model shown changed (a new analysis, a re-layout, another solution). */
  use(store: TrackedModel | null): void {
    let dir: string | null = null;
    if (store?.solutionDir) {
      try {
        dir = realpathSync(store.solutionDir);
      } catch {
        dir = null;
      }
    }
    this.store = store;
    if (!store) {
      this.stop();
      this.index = null;
      this.publish(null, null);
      return;
    }
    if (!this.index || this.index.city !== store.city || this.index.model !== store.model) this.index = sourceIndexOf(store.model, store.city, store.nodeOf);
    if (!dir) {
      this.stop();
      this.reason = "no-solution";
      this.publish(store.city, churnState(store.city, "none", "no-solution"));
      return;
    }
    if (dir !== this.dir) {
      this.start(dir);
      return;
    }
    this.emit();
  }

  /** Waits until a reading running now is done, at most `maxMs`; then the state for the city shown. */
  async settled(maxMs = 3000): Promise<CityChurn | null> {
    const deadline = Date.now() + maxMs;
    for (let busy = this.reading ?? this.mapping; busy && Date.now() < deadline; busy = this.reading ?? this.mapping) {
      await Promise.race([busy.catch(() => {}), new Promise((r) => setTimeout(r, Math.max(0, deadline - Date.now())).unref())]);
    }
    return this.churn;
  }

  close(): void {
    this.stop();
    this.store = null;
    this.index = null;
  }

  private stop(): void {
    this.generation++;
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
    this.dir = null;
    this.repo = undefined;
    this.reason = null;
    this.refused = null;
    this.history = null;
    this.reading = null;
    this.mapping = null;
    this.again = false;
  }

  private start(dir: string): void {
    this.stop();
    this.dir = dir;
    const generation = this.generation;
    const git = this.options.git ?? "git";
    if (git === false) {
      this.reason = "no-git";
      this.emit();
      return;
    }
    this.emit();
    this.reading = (async () => {
      await Promise.resolve();
      const timeout = this.options.gitTimeoutMs ?? 20_000;
      const { repo, refused } = await openRepo(git, dir, timeout);
      if (generation !== this.generation) return;
      this.repo = repo;
      if (refused) {
        this.reason = "refused";
        this.refused = refused;
        this.options.log?.(`history: Git is not used for ${dir} (${refused.kind}: ${refused.setting})`);
        return;
      }
      if (!repo) {
        this.reason = (await gitFound(git, dir, timeout)) ? "no-repository" : "no-git";
        if (generation !== this.generation) return;
        this.options.log?.(`history: none for ${dir} (${this.reason})`);
        return;
      }
      // The state of HEAD before it is read: a commit while it is read changes it, and the poll reads that commit.
      this.pollSig = await this.signature();
      if (generation !== this.generation) return;
      if (!repo.hasHead) this.reason = "no-commit";
      else await this.read(generation, null);
    })()
      .catch((e: unknown) => this.failed(e, generation))
      .finally(() => {
        if (generation !== this.generation) return;
        // Also after a failed first reading: the next commit, checkout or reset reads again.
        if (this.repo && this.reason !== "refused") this.startPolling(generation);
        this.reading = null;
        this.emit();
        if (this.again) this.refresh(generation);
      });
  }

  /**
   * A reading that failed: the repository's own files forbid Git now (`GitRefusedError`: no history, and no Git from
   * now on), the directory lies in another repository (read it anew), or Git failed.
   */
  private failed(e: unknown, generation: number): void {
    if (generation !== this.generation) return;
    if (e instanceof GitRepositoryChangedError) {
      this.options.log?.(`history: ${this.dir} lies in another repository now; reading it anew`);
      const dir = this.dir!;
      // Anew once this handler is done (the reading that failed ends with the generation it belongs to).
      queueMicrotask(() => {
        if (generation === this.generation && this.dir === dir) this.start(dir);
      });
      return;
    }
    this.history = null;
    if (e instanceof GitRefusedError) {
      this.reason = "refused";
      this.refused = e.refused;
      if (this.pollTimer) clearInterval(this.pollTimer);
      this.pollTimer = null;
      this.options.log?.(`history: Git is not used for ${this.dir} any more (${e.refused.kind}: ${e.refused.setting})`);
      return;
    }
    this.reason = "failed";
    this.options.log?.(`history: Git failed (${(e as Error).message})`);
  }

  /**
   * Reads the history for the HEAD now: on top of `base` when that is an ancestor (a new commit), else all of it.
   * Sets `history` or `reason`.
   */
  private async read(generation: number, base: GitHistory | null): Promise<void> {
    const repo = this.repo!;
    const timeout = this.options.gitTimeoutMs ?? 20_000;
    const started = performance.now();
    const head = await gitHead(repo, timeout);
    if (generation !== this.generation) return;
    if (!head) {
      this.reason = "no-commit";
      this.history = null;
      return;
    }
    repo.hasHead = true;
    if (base && base.head === head.hash) return;
    const windowDays = this.options.windowDays ?? CHURN_WINDOW_DAYS;
    const maxCommits = this.options.maxCommits ?? CHURN_MAX_COMMITS;
    const since = head.at - windowDays * 86_400;
    const onTop = base !== null && (await gitIsAncestor(repo, base.head, head.hash, timeout));
    if (generation !== this.generation) return;
    const table = onTop ? base.table : new PathTable();
    const reader = new LogReader(table, onTop ? base.authors : undefined);
    let limited: "time" | undefined;
    try {
      // Back from the HEAD just read, not HEAD again: a commit made meanwhile comes on top with the next reading.
      await gitLog(repo, { since, maxCount: maxCommits, head: head.hash, ...(onTop ? { after: base.head } : {}) }, this.options.logTimeoutMs ?? 60_000, (s) => reader.push(s));
      reader.end();
    } catch (e) {
      // At the time limit the newest commits are read: use them, and say so.
      if (!String((e as Error).message).includes(GIT_TIMEOUT) || reader.commits.length === 0) throw e;
      reader.end(false);
      limited = "time";
    }
    if (generation !== this.generation) return;
    let tracked: Set<number>;
    let shallow: boolean;
    let commits: HistoryCommit[];
    if (onTop) {
      // The files of the last commit follow from the new commits, oldest first.
      tracked = new Set(base.tracked);
      for (let k = reader.commits.length - 1; k >= 0; k--) {
        const c = reader.commits[k]!;
        for (let e = 0; e < c.paths.length; e++) {
          if (c.from[e]! >= 0) tracked.delete(c.from[e]!);
          if (c.kinds[e] === EntryKind.Deleted) tracked.delete(c.paths[e]!);
          else tracked.add(c.paths[e]!);
        }
      }
      shallow = base.shallow;
      commits = [...reader.commits, ...base.commits.filter((c) => c.at >= since)].slice(0, maxCommits);
    } else {
      const tree = new TreeReader(table);
      await gitTree(repo, timeout, (s) => tree.push(s), head.hash);
      tracked = tree.end();
      shallow = await gitShallow(repo, timeout);
      commits = reader.commits;
    }
    if (generation !== this.generation) return;
    const ms = performance.now() - started;
    this.history = {
      head: head.hash,
      headAt: head.at,
      windowDays,
      since,
      table,
      tracked,
      commits,
      authors: reader.authors,
      shallow,
      ...(limited ? { limited } : commits.length >= maxCommits ? { limited: "commits" as const } : {}),
      maxCommits,
      ms,
    };
    this.reason = null;
    this.lastRead = { full: !onTop, commits: reader.commits.length, ms, at: Date.now() };
    this.options.log?.(`history: ${reader.commits.length} commits ${onTop ? "on top " : ""}read in ${Math.round(ms)} ms${limited ? " (time limit)" : ""}`);
  }

  /** Index, HEAD, its log, the branch and the packed refs, read without blocking: a commit, checkout or reset changes one. */
  private async signature(): Promise<string> {
    const repo = this.repo;
    if (!repo) return "";
    const head = await readFile(join(repo.gitDir, "HEAD"), "utf8").catch(() => "");
    const ref = /^ref: (refs\/\S+)/.exec(head)?.[1];
    const paths = [join(repo.gitDir, "logs", "HEAD"), join(repo.commonDir, "packed-refs"), ...(ref ? [join(repo.commonDir, ref)] : [])];
    const times = await Promise.all(paths.map((p) => stat(p).then((s) => `${s.mtimeMs}:${s.size}`, () => "-")));
    return `${head.trim()}|${times.join("|")}`;
  }

  private startPolling(generation: number): void {
    const every = this.options.headPollMs ?? 2000;
    if (every <= 0 || this.pollTimer || generation !== this.generation) return;
    this.pollTimer = setInterval(() => {
      if (this.polling) return;
      this.polling = true;
      const repo = this.repo;
      // The repository's own files too (`recheckRepo`, a stat each): once they forbid Git, the reading asked for refuses
      // itself and the lens says why; no Git process starts.
      void Promise.all([this.signature(), repo ? recheckRepo(repo) : null])
        .then(([sig, trust]) => {
          if (generation !== this.generation) return;
          if (trust !== null) return this.refresh(generation);
          if (sig === this.pollSig) return;
          this.pollSig = sig;
          this.refresh(generation);
        })
        .catch(() => {})
        .finally(() => (this.polling = false));
    }, every);
    this.pollTimer.unref();
  }

  /** A commit, checkout or reset: read what is new (once at a time; one more after a reading that was running). */
  refresh(generation = this.generation): void {
    if (generation !== this.generation || !this.repo) return;
    if (this.reading) {
      this.again = true;
      return;
    }
    this.again = false;
    const base = this.history;
    this.reading = this.read(generation, base)
      .catch((e: unknown) => this.failed(e, generation))
      .finally(() => {
        if (generation !== this.generation) return;
        this.reading = null;
        this.emit();
        if (this.again) this.refresh(generation);
      });
  }

  /** The state for the city shown, from what is known now. */
  private emit(): void {
    const store = this.store;
    if (!store || !this.index) return;
    const city = store.city;
    if (this.history && this.repo) {
      const history = this.history;
      const was = this.mapped.get(city);
      if (was && was.head === history.head) {
        this.publish(city, was.churn);
        return;
      }
      const generation = this.generation;
      const alive = () => generation === this.generation && this.store?.city === city && this.history === history;
      // A new city of the history at hand (a new analysis or a re-layout of the same commit) reads nothing from Git:
      // the commits per file are kept, only which type a file belongs to is new. It goes straight to "ready" (L: 0.2 s
      // of mapping in slices), and the window keeps the history it shows meanwhile; "pending" only when the mapping
      // takes longer than `REMAP_PENDING_MS`. One that shows an older history keeps it until the new one is mapped.
      let late: NodeJS.Timeout | null = null;
      if (this.current?.city !== city) {
        late = setTimeout(() => {
          if (alive() && this.current?.city !== city) this.publish(city, churnState(city, "pending"));
        }, this.options.remapPendingMs ?? REMAP_PENDING_MS);
        late.unref();
      }
      const run = churnOfAsync(this.index, history, this.repo.prefix, alive)
        .then((churn) => {
          if (!churn || !alive()) return;
          this.mapped.set(city, { head: history.head, churn });
          this.publish(city, churn);
        })
        .catch((e: unknown) => this.options.log?.(`history: mapping failed (${(e as Error).message})`))
        .finally(() => {
          if (late) clearTimeout(late);
          if (this.mapping === run) this.mapping = null;
        });
      this.mapping = run;
    } else if (this.reason) this.publish(city, churnState(city, "none", this.reason, this.refused ?? undefined));
    else this.publish(city, churnState(city, "pending"));
  }

  private publish(city: CityPackage | null, churn: CityChurn | null): void {
    const was = this.current;
    if (was && was.city === city && was.churn === churn) return;
    if (was && was.city === city && churn && was.churn.info.state === churn.info.state && churn.info.state !== "ready" && was.churn.info.reason === churn.info.reason) return;
    this.current = city && churn ? { city, churn } : null;
    this.onChange(churn, city);
  }
}
