/**
 * Buildings under construction: the pure part. Reads what Git says (`git status -z`, `git diff -U0`), and maps
 * changed files and lines to the types of the model through their spans (`TypeNode.files`). No file system, no
 * processes: `source-watch.ts` gathers the changes, this module decides what they mean for the city.
 */

import {
  CONSTRUCTION_NEW_FILES_MAX,
  CONSTRUCTION_RANGES_MAX,
  CONSTRUCTION_SUMMARY_FROM,
  CONSTRUCTION_TYPES_MAX,
  isTemplatePath,
  NodeKind,
  type CityPackage,
  type ConstructionChange,
  type ConstructionDistrict,
  type ConstructionInfo,
  type ConstructionNewFile,
  type ConstructionPart,
  type ConstructionType,
  type Model,
} from "@codecivitas/core";

/** A line range, 1-based and inclusive. `gap`: nothing is left on this side, the change sits between `start` and `end`. */
export interface LineRange {
  start: number;
  end: number;
  gap?: true;
}

/** The hunks of one file: lines of the committed text (`old`) and of the text on disk (`new`). */
export interface FileHunks {
  old: LineRange[];
  new: LineRange[];
  /** More hunks than are worth keeping, or a binary file: the whole file counts. */
  whole?: true;
}

/** A changed file as the watcher knows it. */
export interface FileChange {
  /** Relative to the solution directory, forward slashes, as found on disk or in Git. */
  path: string;
  change: ConstructionChange;
  /** Hunks from Git; absent: the whole file counts. */
  hunks?: FileHunks;
  /** File time (ms), or when a deletion was noticed. */
  at: number;
}

/** More hunks per file than this, and the whole file counts (a reformatted file, a rewrite). */
export const HUNKS_MAX = 2000;

// --- Git output ------------------------------------------------------------------------------------------------

/**
 * `git status --porcelain=v1 -z --no-renames --untracked-files=all`: path (relative to the repository root) → change.
 * `prefix` is `git rev-parse --show-prefix` of the solution directory: paths outside it are left out, the rest made
 * relative to it. Ignored files (`!!`) are left out; with `--no-renames` no entry has a second path, but one is skipped
 * if it comes anyway.
 */
export function parseStatus(text: string, prefix: string): Map<string, ConstructionChange> {
  const out = new Map<string, ConstructionChange>();
  const parts = text.split("\0");
  for (let k = 0; k < parts.length; k++) {
    const entry = parts[k]!;
    if (entry.length < 4) continue;
    const x = entry[0]!;
    const y = entry[1]!;
    const full = entry.slice(3);
    // A rename or copy names its source in the next field.
    if (x === "R" || x === "C") k++;
    if (x === "!") continue;
    if (prefix !== "" && !full.startsWith(prefix)) continue;
    const path = full.slice(prefix.length);
    if (path === "" || path.endsWith("/")) continue;
    let change: ConstructionChange;
    if (x === "?" || x === "A" || y === "A") change = "added";
    else if (y === "D" || (x === "D" && y !== "M")) change = "deleted";
    else change = "modified";
    out.set(path, change);
  }
  return out;
}

/** "a/b c" or a quoted C-style "a/\303\244" path from a diff header. */
function unquote(p: string): string {
  if (!p.startsWith('"')) return p;
  const bytes: number[] = [];
  const s = p.slice(1, p.endsWith('"') ? -1 : undefined);
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (c !== "\\") {
      bytes.push(...Buffer.from(c, "utf8"));
      continue;
    }
    const n = s[++i]!;
    if (n >= "0" && n <= "7") {
      bytes.push(parseInt(s.slice(i, i + 3), 8));
      i += 2;
    } else bytes.push(({ n: 10, t: 9, r: 13, b: 8, f: 12, v: 11, a: 7 } as Record<string, number>)[n] ?? n.charCodeAt(0));
  }
  return Buffer.from(bytes).toString("utf8");
}

/**
 * Reads `git diff -U0 --src-prefix=a/ --dst-prefix=b/` line by line and keeps only the hunk headers. Content lines are
 * counted off by the numbers of their hunk, so a changed line that starts with "+++" or "@@" is never taken for a
 * header. Paths are those of the diff (`--relative`: relative to the solution directory).
 */
export class DiffReader {
  readonly files = new Map<string, FileHunks>();
  private current: FileHunks | null = null;
  private oldPath: string | null = null;
  private oldLeft = 0;
  private newLeft = 0;
  private rest = "";

  /** Feeds a chunk of output; lines may be split across chunks. */
  push(chunk: string): void {
    const text = this.rest + chunk;
    let from = 0;
    for (;;) {
      const nl = text.indexOf("\n", from);
      if (nl < 0) break;
      this.line(text.slice(from, text[nl - 1] === "\r" ? nl - 1 : nl));
      from = nl + 1;
    }
    this.rest = text.slice(from);
  }

  end(): Map<string, FileHunks> {
    if (this.rest !== "") this.line(this.rest);
    this.rest = "";
    return this.files;
  }

  private line(l: string): void {
    if (this.oldLeft > 0 || this.newLeft > 0) {
      const c = l[0];
      if (c === "-") this.oldLeft--;
      else if (c === "+") this.newLeft--;
      else if (c === " ") {
        this.oldLeft--;
        this.newLeft--;
      }
      // "\ No newline at end of file" counts for nothing.
      return;
    }
    if (l.startsWith("diff ")) {
      this.current = null;
      this.oldPath = null;
    } else if (l.startsWith("--- ")) {
      const p = diffPath(l.slice(4));
      this.oldPath = p === "/dev/null" ? null : unquote(p).replace(/^a\//, "");
    } else if (l.startsWith("+++ ")) {
      const p = diffPath(l.slice(4));
      const path = p === "/dev/null" ? this.oldPath : unquote(p).replace(/^b\//, "");
      if (path === null) return;
      this.current = this.files.get(path) ?? { old: [], new: [] };
      this.files.set(path, this.current);
    } else if (l.startsWith("Binary files ")) {
      // "Binary files a/x and b/y differ": no lines, the whole file.
      const m = / and (?:b\/)?(.+) differ$/.exec(l);
      const path = m ? unquote(m[1]!).replace(/^b\//, "") : null;
      if (path && path !== "/dev/null") this.files.set(path, { old: [], new: [], whole: true });
    } else if (l.startsWith("@@ ")) {
      const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(l);
      if (!m || !this.current) return;
      const a = Number(m[1]);
      const b = m[2] === undefined ? 1 : Number(m[2]);
      const c = Number(m[3]);
      const d = m[4] === undefined ? 1 : Number(m[4]);
      this.oldLeft = b;
      this.newLeft = d;
      const h = this.current;
      if (h.whole) return;
      if (h.old.length >= HUNKS_MAX) {
        h.whole = true;
        h.old = [];
        h.new = [];
        return;
      }
      h.old.push(b > 0 ? { start: a, end: a + b - 1 } : { start: a, end: a + 1, gap: true });
      h.new.push(d > 0 ? { start: c, end: c + d - 1 } : { start: c, end: c + 1, gap: true });
    }
  }
}

/**
 * The path of a "---" or "+++" line: Git ends it with a tab when the name holds a space and is not quoted (so that
 * "patch" reads it). A name with a tab of its own is always quoted, so one tab at the end is never part of it.
 */
const diffPath = (p: string) => (p.endsWith("\t") ? p.slice(0, -1) : p);

/** Parses a whole diff at once (tests, small diffs). */
export function parseDiff(text: string): Map<string, FileHunks> {
  const r = new DiffReader();
  r.push(text);
  return r.end();
}

// --- the model's files ----------------------------------------------------------------------------------------

/** One span of a type in a file. */
interface Span {
  type: number;
  file: number;
  start: number;
  end: number;
}

/** File path key: case does not matter on Windows and macOS, as on their file systems. */
export const pathKey: (p: string) => string =
  process.platform === "win32" || process.platform === "darwin" ? (p) => p.replace(/\\/g, "/").toLowerCase() : (p) => p.replace(/\\/g, "/");

/** What the index reads from the model alone; the same for every city of that model (a re-layout keeps it). */
interface ModelFiles {
  spans: Map<string, Span[]>;
  paths: Map<string, string>;
  extensions: Set<string>;
  above: Set<string>;
  ids: string[];
  typeOf: Map<string, number>;
  /** Per type, the folder key of each of its files (one entry per file with a path), for placing new files. */
  folders: string[][];
}

const filesOfModel = new WeakMap<Model, ModelFiles>();

/** Types between two yields of the steps of the index. */
const INDEX_STEP_TYPES = 4096;

function* modelFiles(model: Model): Generator<void, ModelFiles, undefined> {
  const known = filesOfModel.get(model);
  if (known) return known;
  const types = model.types;
  const out: ModelFiles = {
    spans: new Map(),
    paths: new Map(),
    extensions: new Set(),
    above: new Set(),
    ids: new Array<string>(types.length),
    typeOf: new Map(),
    folders: [],
  };
  for (let i = 0; i < types.length; i++) {
    const t = types[i]!;
    // Filled here, in steps (`types.map` and a map of them at once: some 40 ms in one turn at 100,000 types).
    out.ids[i] = t.id;
    out.typeOf.set(t.id, i);
    if ((i + 1) % INDEX_STEP_TYPES === 0) yield;
    const folders: string[] = [];
    t.files.forEach((f, file) => {
      if (typeof f.path !== "string" || f.path === "") return;
      const key = pathKey(f.path);
      let list = out.spans.get(key);
      if (!list) {
        list = [];
        out.spans.set(key, list);
        out.paths.set(key, f.path.replace(/\\/g, "/"));
        const dot = f.path.lastIndexOf(".");
        // A template (`order-list.component.html`) is a source file where the model has it, but its extension
        // makes no new file one: the code that names it does (a new component is one site, not two), and the
        // `.html` files tools write (coverage reports, pages of a build, `public/index.html`) are no code.
        if (dot > f.path.lastIndexOf("/") && !isTemplatePath(f.path)) out.extensions.add(f.path.slice(dot).toLowerCase());
        for (let up = folderOf(key); up !== "" && !out.above.has(up); up = folderOf(up)) out.above.add(up);
      }
      list.push({ type: i, file, start: f.start, end: f.end });
      folders.push(folderOf(key));
    });
    out.folders.push(folders);
  }
  yield;
  let sorted = 0;
  for (const list of out.spans.values()) {
    list.sort((a, b) => a.start - b.start || b.end - a.end);
    if (++sorted % INDEX_STEP_TYPES === 0) yield;
  }
  // Made meanwhile by a caller that could not wait: that one is the model's.
  const first = filesOfModel.get(model);
  if (first) return first;
  filesOfModel.set(model, out);
  return out;
}

/**
 * The files of a model and the types in them, built once per model shown. A type that has no building of its own (a
 * nested or generated type) counts for the building of its nearest outer type that has one. What depends on the model
 * alone (files, spans, folders) is kept per model, so a re-layout of the same model (a new city) only finds the
 * buildings again (at 100,000 types about 30 instead of 200 ms).
 */
export class SourceIndex {
  /** Path key → spans in that file, by start. */
  readonly spans: Map<string, Span[]>;
  /** Path key → the path as the model writes it. */
  readonly paths: Map<string, string>;
  /**
   * File extensions of the model's sources (".cs"), lower case: a new file with one of these is a source file. Never
   * the extension of a template (`isTemplatePath`).
   */
  readonly extensions: Set<string>;
  /** Folder key → district node → types, for placing a new file. */
  private readonly folders = new Map<string, Map<number, number>>();
  /** Every folder key a file of the model lies in, directly or further down. */
  private readonly above: Set<string>;
  /** Type index → the building that stands for it, -1 for none. */
  private readonly building: Int32Array;
  readonly ids: string[];
  private readonly typeOf: Map<string, number>;

  constructor(
    readonly model: Model,
    readonly city: CityPackage,
    nodeOf: ReadonlyMap<string, number>,
    /** Made before in steps (`sourceIndexSteps`), which then finds the buildings itself; else all is done here. */
    made: ModelFiles | null = null,
  ) {
    const files = made ?? runAll(modelFiles(model));
    this.files = files;
    this.spans = files.spans;
    this.paths = files.paths;
    this.extensions = files.extensions;
    this.above = files.above;
    this.ids = files.ids;
    this.typeOf = files.typeOf;
    this.building = new Int32Array(model.types.length).fill(-1);
    if (!made) runAll(this.place(nodeOf));
  }

  private readonly files: ModelFiles;

  /** Finds the building of every type and the districts of the folders, in steps. */
  *place(nodeOf: ReadonlyMap<string, number>): Generator<void, void, undefined> {
    const { city, model } = this;
    const indexOf = this.typeOf;
    const types = model.types;
    for (let i = 0; i < types.length; i++) {
      if ((i + 1) % INDEX_STEP_TYPES === 0) yield;
      // The nearest type up the chain of outer types that is a building; a cycle ends the walk.
      let cur: number | undefined = i;
      for (let hops = 0; cur !== undefined && hops < 32; hops++) {
        const node = nodeOf.get(types[cur]!.id);
        if (node !== undefined && city.kind[node] === NodeKind.Building) {
          this.building[i] = node;
          break;
        }
        const outer: string | null = types[cur]!.outer;
        cur = outer ? indexOf.get(outer) : undefined;
      }
    }
    const folders = this.files.folders;
    for (let i = 0; i < folders.length; i++) {
      if ((i + 1) % INDEX_STEP_TYPES === 0) yield;
      const list = folders[i]!;
      if (list.length === 0) continue;
      const district = this.districtOf(i);
      if (district < 0) continue;
      for (const folder of list) {
        let counts = this.folders.get(folder);
        if (!counts) this.folders.set(folder, (counts = new Map()));
        counts.set(district, (counts.get(district) ?? 0) + 1);
      }
    }
  }

  /** The building node a type counts for, -1 for none. */
  buildingOf(type: number): number {
    return this.building[type]!;
  }

  /** The index into `files` of the type of a building for a path key, -1 when it has no file there. */
  fileOf(node: number, key: string): number {
    const type = this.typeOf.get(this.city.strings[this.city.idRef[node]!]!);
    if (type === undefined) return -1;
    return this.model.types[type]!.files.findIndex((f) => pathKey(f.path) === key);
  }

  /** The district node of a type's building, -1 for none. */
  districtOf(type: number): number {
    let n = this.building[type]!;
    while (n >= 0 && this.city.kind[n] !== NodeKind.District) n = this.city.parent[n]!;
    return n;
  }

  /** Is this a source file of the solution: a file of the model, or one with the extension of its sources? */
  isSource(path: string): boolean {
    const key = pathKey(path);
    if (this.spans.has(key)) return true;
    const slash = key.lastIndexOf("/");
    const dot = key.lastIndexOf(".");
    return dot > slash && this.extensions.has(key.slice(dot));
  }

  /** Does a file of the model lie in this folder, directly or further down (a folder renamed or deleted as a whole)? */
  holdsFolder(path: string): boolean {
    return this.above.has(pathKey(path).replace(/\/$/, ""));
  }

  /** The files of the model in this folder, directly or further down, as the model writes them. */
  pathsUnder(folder: string): string[] {
    const prefix = `${pathKey(folder).replace(/\/$/, "")}/`;
    const out: string[] = [];
    for (const [key, path] of this.paths) if (key.startsWith(prefix)) out.push(path);
    return out;
  }

  /** The district a new file in this folder most likely belongs to: the one most types of the nearest folder are in. */
  placeOf(path: string): number {
    let folder = folderOf(pathKey(path));
    while (folder !== "") {
      const counts = this.folders.get(folder);
      if (counts) {
        let best = -1;
        let most = 0;
        for (const [d, n] of counts) if (n > most) (best = d), (most = n);
        return best;
      }
      folder = folderOf(folder);
    }
    return -1;
  }
}

/** The source index per model and per city of it (`sourceIndexOf`). */
const indexOfModel = new WeakMap<Model, WeakMap<CityPackage, SourceIndex>>();

/**
 * The source index of a city of a model, built once and shared by everything that maps files to buildings (the
 * buildings under construction in `SourceTracker`, the history of the lens Hotspots in `ChurnTracker`): at 100,000
 * types building it blocks for about 50 ms and holds its lists once. It lives as long as model and city do, not as
 * long as one of its users. Nothing changes an index after it was built, so its users may read it at any time.
 */
export function sourceIndexOf(model: Model, city: CityPackage, nodeOf: ReadonlyMap<string, number>): SourceIndex {
  return runAll(sourceIndexSteps(model, city, nodeOf));
}

/**
 * `sourceIndexOf` in steps of a few thousand types: the server builds the index of a new city in
 * short turns before it shows the city, so neither tracker blocks for it when it takes the city; they find it built.
 * One code path, so both give the same index.
 */
export function* sourceIndexSteps(model: Model, city: CityPackage, nodeOf: ReadonlyMap<string, number>): Generator<void, SourceIndex, undefined> {
  let byCity = indexOfModel.get(model);
  if (!byCity) indexOfModel.set(model, (byCity = new WeakMap()));
  const known = byCity.get(city);
  if (known) return known;
  const files = yield* modelFiles(model);
  const index = new SourceIndex(model, city, nodeOf, files);
  yield* index.place(nodeOf);
  // Built meanwhile by a caller that could not wait (`sourceIndexOf`): that one is the index of the city.
  const first = byCity.get(city);
  if (first) return first;
  byCity.set(city, index);
  return index;
}

function runAll<T>(steps: Generator<void, T, undefined>): T {
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

function folderOf(key: string): string {
  const slash = key.lastIndexOf("/");
  return slash < 0 ? "" : key.slice(0, slash);
}

// --- which types a change hits --------------------------------------------------------------------------------

/**
 * The spans a range hits, the innermost only: a line inside a nested type counts for the nested type, a line of the
 * outer type outside every nested one for the outer type. A gap (lines were taken out between `start` and `end`) hits
 * the type around both lines, else the one before, else the one after.
 */
export function hitSpans(spans: readonly Span[], r: LineRange): Span[] {
  if (r.gap) {
    const around = innermost(spans.filter((s) => s.start <= r.start && s.end >= r.end));
    if (around.length > 0) return around;
    const before = innermost(spans.filter((s) => s.start <= r.start && s.end >= r.start));
    if (before.length > 0) return before;
    return innermost(spans.filter((s) => s.start <= r.end && s.end >= r.end));
  }
  const out: Span[] = [];
  for (const s of spans) {
    if (s.end < r.start || s.start > r.end) continue;
    // Does the range have a line in `s` that no span strictly inside `s` covers?
    const inner = spans.filter((o) => o !== s && o.start >= s.start && o.end <= s.end && (o.start > s.start || o.end < s.end));
    let line = Math.max(s.start, r.start);
    const last = Math.min(s.end, r.end);
    let own = false;
    while (line <= last) {
      const cover = inner.find((o) => o.start <= line && o.end >= line);
      if (!cover) {
        own = true;
        break;
      }
      line = cover.end + 1;
    }
    if (own) out.push(s);
  }
  return out;
}

/** Of spans that all contain one point, those with no other of them inside. */
function innermost(spans: Span[]): Span[] {
  return spans.filter((s) => !spans.some((o) => o !== s && o.start >= s.start && o.end <= s.end && (o.start > s.start || o.end < s.end)));
}

export interface MapOptions {
  since: "commit" | "load";
  baseline?: number;
  /** Time of the model file shown (ms): a change older than it is in the analysis. */
  modelTime: number;
}

interface PartHit {
  /** Path key of the file. */
  key: string;
  file: number;
  change: ConstructionChange;
  lines: [number, number][] | null;
  /** Lines inserted where the model has none, in its lines: `[after, count]`. */
  inserted: [number, number][];
  at: number;
  analysed: boolean;
}

/**
 * Maps changed files to the types and districts of the city. A modified file with hunks counts only for the types its
 * changed lines hit: when the file is older than the model file, the lines on disk are the lines of the model (the new
 * side of the diff); when it changed after the analysis, the model may have seen the committed text or the one on
 * disk, so both sides count. A change outside every type of the file (usings, the namespace line) counts for all of
 * them, as does a new or deleted file.
 */
export function mapConstruction(index: SourceIndex, changes: Iterable<FileChange>, options: MapOptions): ConstructionInfo {
  const byType = new Map<number, PartHit[]>();
  const newFiles: (ConstructionNewFile & { node: number })[] = [];
  let files = 0;
  for (const c of changes) {
    const key = pathKey(c.path);
    const spans = index.spans.get(key);
    if (!spans) {
      if (c.change === "deleted" || !index.isSource(c.path)) continue;
      files++;
      // A changed file the analysis has no type in (it left it out) is counted, but it is not new.
      if (c.change !== "added") continue;
      const node = index.placeOf(c.path);
      newFiles.push({ path: c.path, at: c.at, node, ...(node >= 0 ? { district: index.city.strings[index.city.idRef[node]!]! } : {}) });
      continue;
    }
    files++;
    const analysed = c.at <= options.modelTime;
    let hit: Map<Span, [number, number][]> | null = null;
    const inserted = new Map<Span, [number, number][]>();
    if (c.change === "modified" && c.hunks && !c.hunks.whole) {
      hit = new Map();
      const record = (r: LineRange) => {
        for (const s of hitSpans(spans, r)) {
          const lines = hit!.get(s) ?? [];
          if (!r.gap) lines.push([Math.max(s.start, r.start), Math.min(s.end, r.end)]);
          else lines.push([Math.max(s.start, Math.min(r.start, s.end)), Math.max(s.start, Math.min(r.start, s.end))]);
          hit!.set(s, lines);
        }
      };
      const { old, new: now } = c.hunks;
      for (let k = 0; k < Math.max(old.length, now.length); k++) {
        const before = old[k];
        const after = now[k];
        if (analysed) {
          if (after) record(after);
          continue;
        }
        // The model has the older text: a hunk that only inserts names its place there, "9 lines inserted after line
        // 42", not a line of the model and one of the disk text that the model does not have.
        if (before?.gap && after && !after.gap) {
          for (const s of hitSpans(spans, before)) {
            if (!hit.has(s)) hit.set(s, []);
            const list = inserted.get(s) ?? [];
            list.push([before.start, after.end - after.start + 1]);
            inserted.set(s, list);
          }
          continue;
        }
        if (before) record(before);
        if (after) record(after);
      }
      // Lines outside every type: the file as a whole changed for its types.
      if (hit.size === 0) hit = null;
    }
    const targets: [Span, [number, number][] | null][] = hit ? [...hit] : spans.map((s) => [s, null]);
    for (const [s, lines] of targets) {
      const list = byType.get(s.type) ?? [];
      list.push({ key, file: s.file, change: c.change, lines: lines ? mergeRanges(lines) : null, inserted: lines ? (inserted.get(s) ?? []) : [], at: c.at, analysed });
      byType.set(s.type, list);
    }
  }

  // Types that count for one building: a nested type without a building of its own goes to its outer type.
  const byBuilding = new Map<number, PartHit[]>();
  for (const [type, parts] of byType) {
    const node = index.buildingOf(type);
    if (node < 0) continue;
    const own = index.ids[type] === index.city.strings[index.city.idRef[node]!];
    // A part of a nested type names the file of the building's own type with the same path.
    const held = own ? parts : parts.map((p) => ({ ...p, file: index.fileOf(node, p.key) }));
    const list = byBuilding.get(node);
    if (list) list.push(...held);
    else byBuilding.set(node, [...held]);
  }

  const types: (ConstructionType & { node: number })[] = [];
  for (const [node, parts] of byBuilding) {
    const id = index.city.strings[index.city.idRef[node]!]!;
    // One part per file of the building's own type; parts of nested types fold into the file they lie in. A nested
    // type in a file its outer type does not have (-1) still puts the building under construction, without a part.
    const perFile = new Map<number, PartHit>();
    for (const p of parts) {
      const was = perFile.get(p.file);
      if (!was) {
        perFile.set(p.file, { ...p });
        continue;
      }
      was.lines = was.lines && p.lines ? mergeRanges([...was.lines, ...p.lines]) : null;
      was.inserted = was.lines ? [...was.inserted, ...p.inserted] : [];
      was.at = Math.max(was.at, p.at);
      was.analysed = was.analysed && p.analysed;
    }
    const list = [...perFile.values()].sort((a, b) => a.file - b.file);
    const outParts: ConstructionPart[] = list.filter((p) => p.file >= 0).map((p) => {
      const places = insertedPlaces(p.inserted);
      // Too many places to name: the whole part counts, as with too many line ranges.
      const named = p.lines !== null && p.lines.length + places.length <= CONSTRUCTION_RANGES_MAX;
      return {
        file: p.file,
        change: p.change,
        ...(named && p.lines!.length > 0 ? { lines: p.lines! } : {}),
        ...(named && places.length > 0 ? { inserted: places } : {}),
      };
    });
    const change: ConstructionChange = list.every((p) => p.change === "added") ? "added" : list.every((p) => p.change === "deleted") ? "deleted" : "modified";
    types.push({
      id,
      change,
      parts: outParts,
      at: Math.max(...list.map((p) => p.at)),
      ...(list.every((p) => p.analysed) ? { analysed: true as const } : {}),
      node,
    });
  }
  types.sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  newFiles.sort((a, b) => b.at - a.at || (a.path < b.path ? -1 : 1));

  // Per district: what is under construction there, and whether it is summarized.
  const districts = new Map<number, { types: number; newFiles: number }>();
  const districtOfNode = (node: number) => {
    let n = node;
    while (n >= 0 && index.city.kind[n] !== NodeKind.District) n = index.city.parent[n]!;
    return n;
  };
  for (const t of types) {
    const d = districtOfNode(t.node);
    if (d < 0) continue;
    const e = districts.get(d) ?? { types: 0, newFiles: 0 };
    e.types++;
    districts.set(d, e);
  }
  for (const f of newFiles) {
    if (f.node < 0) continue;
    const e = districts.get(f.node) ?? { types: 0, newFiles: 0 };
    e.newFiles++;
    districts.set(f.node, e);
  }
  const outDistricts: ConstructionDistrict[] = [...districts]
    .map(([d, e]) => ({
      id: index.city.strings[index.city.idRef[d]!]!,
      types: e.types,
      newFiles: e.newFiles,
      buildings: buildingsIn(index.city, d),
      summary: e.types + e.newFiles >= CONSTRUCTION_SUMMARY_FROM,
    }))
    .sort((a, b) => b.types + b.newFiles - (a.types + a.newFiles) || (a.id < b.id ? -1 : 1));

  const info: ConstructionInfo = {
    since: options.since,
    ...(options.since === "load" && options.baseline !== undefined ? { baseline: options.baseline } : {}),
    files,
    types: types.slice(0, CONSTRUCTION_TYPES_MAX).map(({ node: _node, ...t }) => t),
    districts: outDistricts,
    newFiles: newFiles.slice(0, CONSTRUCTION_NEW_FILES_MAX).map(({ node: _node, ...f }) => f),
    summaryFrom: CONSTRUCTION_SUMMARY_FROM,
  };
  if (types.length > CONSTRUCTION_TYPES_MAX) info.more = types.length - CONSTRUCTION_TYPES_MAX;
  if (newFiles.length > CONSTRUCTION_NEW_FILES_MAX) info.moreNewFiles = newFiles.length - CONSTRUCTION_NEW_FILES_MAX;
  return info;
}

function buildingsIn(city: CityPackage, node: number): number {
  let n = 0;
  for (let i = node + 1; i < city.subtreeEnd[node]!; i++) if (city.kind[i] === NodeKind.Building) n++;
  return n;
}

/** Insertions by place, one per line they follow (the same hunk seen through a nested type counts once), in order. */
function insertedPlaces(list: readonly [number, number][]): [number, number][] {
  const byAfter = new Map<number, number>();
  for (const [after, count] of list) byAfter.set(after, Math.max(byAfter.get(after) ?? 0, count));
  return [...byAfter].sort((a, b) => a[0] - b[0]);
}

/** Sorted, overlapping and touching ranges joined. */
export function mergeRanges(ranges: [number, number][]): [number, number][] {
  const sorted = ranges.map((r) => [Math.min(r[0], r[1]), Math.max(r[0], r[1])] as [number, number]).sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1] + 1) last[1] = Math.max(last[1], r[1]);
    else out.push([r[0], r[1]]);
  }
  return out;
}
