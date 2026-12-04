/**
 * Places in the code (a file and a line, or a range of lines) laid onto the model: which type and which member hold
 * them. Pure, for the runtime calls of a provider: diagnostics after a save, the changed
 * members of a branch, callers of a member (find_usages).
 *
 * - **By file and line, never by file name alone.** A line belongs to the innermost type span of the model that holds
 *   it in that file, and to the innermost member span of that type in that file. So a partial type answers for each of
 *   its files, a nested type for its own lines, and two types of one name in two projects stay apart: they lie in other
 *   files. A line of a model file outside every type (a using, an attribute of the assembly) is `outside`, not a type.
 * - **Files** are matched as in the coverage (`coverage.ts`): the path relative to the solution directory (also from an
 *   absolute path under it), else the longest tail of segments that only one file of the model has. A file name alone
 *   counts only when no other file of the model has that name; a tie is `ambiguous`, never a guess.
 * - A model older than the code (a file changed since its export) has spans of the old text. A caller that knows which
 *   files changed passes them (`changedFiles`); places in them say `stale: true`, as the model cannot vouch for them.
 */

import { pathKey, isAbsolutePath } from "./coverage.js";
import type { Model } from "./model.js";

interface Span {
  id: string;
  start: number;
  end: number;
}

interface PlaceFile {
  path: string;
  types: Span[];
  /** Per type ID the spans of its members in this file. */
  members: Map<string, Span[]>;
}

/** How a file was found in the model. */
export type FileMatch = "path" | "suffix";

/** Where a place lies in the model. */
export interface CodePlace {
  /** The file as the model names it; absent when no file of the model is it. */
  file?: string;
  /** The innermost type holding the line (absent: outside every type, or the file is unknown). */
  typeId?: string;
  /** The innermost member of that type holding the line. */
  memberId?: string;
  /**
   * `inMember`, `inType` (on the type, outside its members: a field initializer the model has no member for, the
   * braces), `outside` (a line of a model file outside every type), `unknownFile`, `ambiguousFile`.
   */
  state: "inMember" | "inType" | "outside" | "unknownFile" | "ambiguousFile";
  /** How the file was found. */
  match?: FileMatch;
  /** The file changed since the model was made (`changedFiles`): the spans may be those of the old text. */
  stale?: true;
}

export interface PlaceIndexOptions {
  /** The solution directory; the model's paths are relative to it. Without it an absolute path matches by its tail. */
  solutionDir?: string | null;
  /** Files (any form `placeOf` takes) that changed since the model was made. */
  changedFiles?: readonly string[];
}

/** The innermost span holding the line, or null. Of two spans of the same size the first. */
function innermost(spans: readonly Span[], line: number): Span | null {
  let best: Span | null = null;
  for (const s of spans) {
    if (line < s.start || line > s.end) continue;
    if (!best || s.end - s.start < best.end - best.start) best = s;
  }
  return best;
}

/** The directory of a solution file, or null. */
export function solutionDirOf(solution: string): string | null {
  const cut = Math.max(solution.lastIndexOf("/"), solution.lastIndexOf("\\"));
  return cut > 0 ? solution.slice(0, cut) : null;
}

/** The files of a model with their type and member spans; `placeOf` and `rangesToMembers` read it. Built once. */
export class PlaceIndex {
  private readonly files = new Map<string, PlaceFile>();
  private readonly byBase = new Map<string, PlaceFile[]>();
  private readonly solutionKey: string | null;
  private readonly changed = new Set<string>();

  constructor(model: Pick<Model, "types" | "members">, private readonly options: PlaceIndexOptions = {}) {
    this.solutionKey = options.solutionDir ? pathKey(options.solutionDir) : null;
    const typeById = new Map(model.types.map((t) => [t.id, t] as const));
    for (const t of model.types) for (const s of t.files) this.fileOf(s.path).types.push({ id: t.id, start: s.start, end: s.end });
    for (const m of model.members ?? []) {
      const t = typeById.get(m.type);
      if (!t || m.file === null) continue;
      const span = t.files[m.file];
      if (!span) continue;
      const f = this.fileOf(span.path);
      let list = f.members.get(t.id);
      if (!list) f.members.set(t.id, (list = []));
      list.push({ id: m.id, start: m.start, end: m.end });
    }
    for (const c of options.changedFiles ?? []) {
      const hit = this.match(c);
      if (hit && "file" in hit) this.changed.add(pathKey(hit.file.path));
    }
  }

  private fileOf(path: string): PlaceFile {
    const k = pathKey(path);
    let f = this.files.get(k);
    if (!f) {
      this.files.set(k, (f = { path, types: [], members: new Map() }));
      const base = k.slice(k.lastIndexOf("/") + 1);
      const list = this.byBase.get(base);
      if (list) list.push(f);
      else this.byBase.set(base, [f]);
    }
    return f;
  }

  /** The model file a path names: relative to the solution, absolute under it, else by its tail. */
  private match(path: string): { file: PlaceFile; how: FileMatch } | { ambiguous: true } | null {
    const k = pathKey(path);
    const absolute = isAbsolutePath(path);
    const rel = absolute ? (this.solutionKey && k.startsWith(`${this.solutionKey}/`) ? k.slice(this.solutionKey.length + 1) : null) : k;
    if (rel !== null) {
      const f = this.files.get(rel);
      if (f) return { file: f, how: "path" };
    }
    const segs = k.split("/");
    const candidates = this.byBase.get(segs[segs.length - 1]!) ?? [];
    let best: PlaceFile | null = null;
    let bestLen = 0;
    let tie = false;
    for (const c of candidates) {
      const cs = pathKey(c.path).split("/");
      let n = 0;
      while (n < cs.length && n < segs.length && cs[cs.length - 1 - n] === segs[segs.length - 1 - n]) n++;
      if (n > bestLen) {
        best = c;
        bestLen = n;
        tie = false;
      } else if (n === bestLen) tie = true;
    }
    if (!best) return null;
    if (tie) return { ambiguous: true };
    // The file name alone only when no other file of the model has that name.
    if (bestLen < 2 && candidates.length > 1) return { ambiguous: true };
    return { file: best, how: "suffix" };
  }

  /** The type and member that hold a line of a file. */
  placeOf(path: string, line: number): CodePlace {
    const hit = this.match(path);
    if (!hit) return { state: "unknownFile" };
    if ("ambiguous" in hit) return { state: "ambiguousFile" };
    const stale = this.changed.has(pathKey(hit.file.path)) ? ({ stale: true } as const) : {};
    const owner = innermost(hit.file.types, line);
    if (!owner) return { file: hit.file.path, state: "outside", match: hit.how, ...stale };
    const m = innermost(hit.file.members.get(owner.id) ?? [], line);
    return m
      ? { file: hit.file.path, typeId: owner.id, memberId: m.id, state: "inMember", match: hit.how, ...stale }
      : { file: hit.file.path, typeId: owner.id, state: "inType", match: hit.how, ...stale };
  }

  /**
   * The members and types that ranges of lines of a file touch. A range `{start, end}` (inclusive) touches every
   * member span it overlaps, of every type whose span it overlaps (the innermost type of each line decides which type a
   * line outside members counts for). A deletion `{start, end: start - 1}` (nothing left between line `start - 1` and
   * line `start`) touches the members that held both neighbours, else the type that held both.
   */
  rangesOf(path: string, ranges: readonly LineRange[]): RangeHits {
    const out: RangeHits = { members: new Map(), types: new Map(), outside: 0 };
    const hit = this.match(path);
    if (!hit) {
      out.file = { state: "unknownFile" };
      return out;
    }
    if ("ambiguous" in hit) {
      out.file = { state: "ambiguousFile" };
      return out;
    }
    out.file = { state: "found", path: hit.file.path, match: hit.how, ...(this.changed.has(pathKey(hit.file.path)) ? { stale: true } : {}) };
    const f = hit.file;
    const touch = (map: Map<string, number>, id: string, n: number) => map.set(id, (map.get(id) ?? 0) + n);
    for (const r of ranges) {
      if (r.end < r.start) {
        // A deletion between two lines: what holds both neighbours.
        const a = r.start - 1;
        const b = r.start;
        const owner = [...f.types].filter((s) => s.start <= a && b <= s.end).sort((x, y) => x.end - x.start - (y.end - y.start))[0];
        if (!owner) {
          out.outside++;
          continue;
        }
        const m = (f.members.get(owner.id) ?? []).filter((s) => s.start <= a && b <= s.end).sort((x, y) => x.end - x.start - (y.end - y.start))[0];
        if (m) touch(out.members, m.id, 0);
        else touch(out.types, owner.id, 0);
        continue;
      }
      // Each line once: its innermost type, and the innermost member of that type.
      for (let line = r.start; line <= r.end; line++) {
        const owner = innermost(f.types, line);
        if (!owner) {
          out.outside++;
          continue;
        }
        const m = innermost(f.members.get(owner.id) ?? [], line);
        if (m) touch(out.members, m.id, 1);
        else touch(out.types, owner.id, 1);
      }
    }
    return out;
  }
}

/** Lines `start` to `end` of a file, inclusive, from 1. `end` = `start - 1`: nothing, a deletion before `start`. */
export interface LineRange {
  start: number;
  end: number;
}

/** What `rangesOf` found: lines per member and per type (outside its members), and lines outside every type. */
export interface RangeHits {
  file?: { state: "found"; path: string; match: FileMatch; stale?: true } | { state: "unknownFile" | "ambiguousFile" };
  /** Member ID → changed lines in it (0 for a deletion inside it). */
  members: Map<string, number>;
  /** Type ID → changed lines on it outside its members (0 for a deletion). */
  types: Map<string, number>;
  outside: number;
}

/** A location as AICB prints it, "Proj\\Dir\\File.cs:12" or "C:\\x\\File.cs:12:5", split; null without a line. */
export function splitLocation(location: string): { path: string; line: number; column?: number } | null {
  const m = /^(.*?):(\d+)(?::(\d+))?$/.exec(location.trim());
  if (!m || m[1]!.length === 0) return null;
  const line = Number(m[2]);
  if (!Number.isInteger(line) || line < 1) return null;
  return { path: m[1]!, line, ...(m[3] !== undefined ? { column: Number(m[3]) } : {}) };
}

// --- Git hunks --------------------------------------------------------------------------------------------------

/** The changes of one file of a diff, on its new side (the code as the branch has it). */
export interface FileHunks {
  /** The path on the new side; for a deleted file the old one (`deleted`). */
  path: string;
  /** The old path when the file was renamed. */
  oldPath?: string;
  deleted?: true;
  added?: true;
  /** Lines of the new side, `{start, end: start - 1}` for a pure deletion before `start`. */
  ranges: LineRange[];
}

/** Hard limits of `parseUnifiedDiff`, so a huge diff is cut, not read whole. */
export const DIFF_FILES_MAX = 2000;
export const DIFF_RANGES_MAX = 20_000;

/** A path of a diff header without its `a/` or `b/` prefix and quotes; null for /dev/null. */
function diffPath(raw: string): string | null {
  let p = raw.trim();
  const tab = p.indexOf("\t");
  if (tab >= 0) p = p.slice(0, tab);
  if (p.startsWith('"') && p.endsWith('"')) p = p.slice(1, -1).replace(/\\(["\\])/g, "$1");
  if (p === "/dev/null") return null;
  return p.replace(/^[ab]\//, "");
}

/**
 * The changed lines per file of a unified diff (`git diff -U0` is the cheapest; context lines are not counted as
 * changes either way). Lines of the new side: a hunk `@@ -a,b +c,d @@` with d > 0 changed lines c to c+d-1 as far as
 * its `+` lines go, and a deletion (d = 0) the gap after line c. Binary files have no ranges.
 */
export function parseUnifiedDiff(text: string): { files: FileHunks[]; truncated: boolean } {
  const files: FileHunks[] = [];
  let cur: FileHunks | null = null;
  let oldPath: string | null = null;
  let ranges = 0;
  let truncated = false;
  // Inside a hunk: the next new-side line, the old and new lines still to come, the run of "+" lines, and whether
  // lines were removed at the current gap without "+" lines in their place.
  let newLine = 0;
  let oldLeft = 0;
  let newLeft = 0;
  let run: LineRange | null = null;
  let removed = false;
  const push = (r: LineRange) => {
    if (!cur) return;
    if (ranges >= DIFF_RANGES_MAX) {
      truncated = true;
      return;
    }
    ranges++;
    cur.ranges.push(r);
  };
  const flush = () => {
    if (run) push(run);
    else if (removed) push({ start: newLine, end: newLine - 1 });
    run = null;
    removed = false;
  };
  for (const line of text.split(/\r?\n/)) {
    if (oldLeft > 0 || newLeft > 0) {
      const c = line[0];
      if (c === "+") {
        if (run) run.end = newLine;
        else run = { start: newLine, end: newLine };
        removed = false;
        newLine++;
        newLeft--;
      } else if (c === "-") {
        if (!run) removed = true;
        oldLeft--;
      } else if (c !== "\\") {
        // A context line (only with -U above 0).
        flush();
        newLine++;
        oldLeft--;
        newLeft--;
      }
      if (oldLeft <= 0 && newLeft <= 0) flush();
      continue;
    }
    if (line.startsWith("diff --git ")) {
      if (files.length >= DIFF_FILES_MAX) {
        truncated = true;
        break;
      }
      cur = null;
      oldPath = null;
      continue;
    }
    if (line.startsWith("--- ")) {
      oldPath = diffPath(line.slice(4));
      continue;
    }
    if (line.startsWith("+++ ")) {
      const next = diffPath(line.slice(4));
      cur = next === null ? { path: oldPath ?? "", deleted: true, ranges: [] } : { path: next, ranges: [] };
      if (next !== null && oldPath === null) cur.added = true;
      if (next !== null && oldPath !== null && oldPath !== next) cur.oldPath = oldPath;
      if (cur.path !== "") files.push(cur);
      else cur = null;
      continue;
    }
    const h = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (h && cur) {
      oldLeft = h[1] === undefined ? 1 : Number(h[1]);
      newLeft = h[3] === undefined ? 1 : Number(h[3]);
      // "+c,0": nothing on the new side; the old lines went after line c, so the gap is before line c + 1.
      newLine = newLeft === 0 ? Number(h[2]) + 1 : Number(h[2]);
      run = null;
      removed = false;
      // A deleted file's lines are no lines of the new side.
      if (cur.deleted) {
        oldLeft = 0;
        newLeft = 0;
      }
    }
  }
  flush();
  return { files, truncated };
}


/** A member of the model that a branch changed, with how many of its lines changed (0: lines removed inside it). */
export interface ChangedMember {
  memberId: string;
  typeId: string;
  lines: number;
}

/** What a diff touches in the model (`changedSymbols`). */
export interface ChangedSymbols {
  members: ChangedMember[];
  /** Types changed outside their members (a field the model has no member for, an attribute, the declaration line). */
  types: { typeId: string; lines: number }[];
  /** Files of the diff the model has no file for (new, deleted, renamed away, not C#), or several files match. */
  unplacedFiles: { path: string; reason: "unknownFile" | "ambiguousFile" | "deleted" }[];
  /** Changed lines in model files outside every type. */
  outsideLines: number;
  /** Files whose spans the model cannot vouch for (`changedFiles` of the index). */
  staleFiles: string[];
  truncated: boolean;
}

/**
 * The members and types of the model a set of hunks changed. The model must be the one of the new side (the branch as
 * checked out); a deleted file's members are gone from it and the file is `unplaced` with reason `deleted`.
 */
export function changedSymbols(index: PlaceIndex, model: Pick<Model, "members">, hunks: readonly FileHunks[], truncated = false): ChangedSymbols {
  const typeOfMember = new Map((model.members ?? []).map((m) => [m.id, m.type] as const));
  const members = new Map<string, number>();
  const types = new Map<string, number>();
  const out: ChangedSymbols = { members: [], types: [], unplacedFiles: [], outsideLines: 0, staleFiles: [], truncated };
  for (const f of hunks) {
    if (f.deleted) {
      out.unplacedFiles.push({ path: f.path, reason: "deleted" });
      continue;
    }
    if (f.ranges.length === 0) continue;
    const hits = index.rangesOf(f.path, f.ranges);
    if (!hits.file || hits.file.state !== "found") {
      out.unplacedFiles.push({ path: f.path, reason: hits.file?.state === "ambiguousFile" ? "ambiguousFile" : "unknownFile" });
      continue;
    }
    if (hits.file.stale) out.staleFiles.push(hits.file.path);
    for (const [id, n] of hits.members) members.set(id, (members.get(id) ?? 0) + n);
    for (const [id, n] of hits.types) types.set(id, (types.get(id) ?? 0) + n);
    out.outsideLines += hits.outside;
  }
  for (const [memberId, lines] of members) out.members.push({ memberId, typeId: typeOfMember.get(memberId) ?? "", lines });
  for (const [typeId, lines] of types) out.types.push({ typeId, lines });
  out.members.sort((a, b) => b.lines - a.lines || (a.memberId < b.memberId ? -1 : 1));
  out.types.sort((a, b) => b.lines - a.lines || (a.typeId < b.typeId ? -1 : 1));
  return out;
}
