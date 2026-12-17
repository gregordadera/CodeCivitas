/**
 * The solution as Visual Studio's Solution Explorer shows it: solution folders, projects, the
 * folders and files below each project's own folder, and in each file the types declared there. The city orders by
 * namespaces; this tree orders by folders and files, so the same type can be found both ways. Every row of a type
 * names its model ID, which is the ID of its building (`CityPackage.idRef`).
 *
 * - A project's folder is the folder of its project file; the paths below it are relative to it.
 * - A partial type stands under each of its files, once per file (`files` of the type, its index in `aux`).
 * - A nested type stands under its outer type where both are in the same file, else directly under the file.
 * - In a file the types stand in source order; folders come before files, both by name as the Explorer sorts them
 *   (case-insensitive, numbers by value: "Item2" before "Item10").
 * - A markup file (`markupFile`: XAML, Razor, `.cshtml`) is a file of its own; its code-behind file
 *   (`Main.xaml.cs` beside `Main.xaml`) stands under it, as Visual Studio nests it.
 * - The template of a component (`order-list.component.html`, a second file of its type) stands under the code file
 *   of that type in the same folder (`order-list.component.ts`), as editors nest an Angular component: the code is
 *   the main file. A template shared by types of different code files, or in another folder, stays where it lies.
 * - Files outside the project's folder (linked files, a package's file) stand in one group per project, by their
 *   folder relative to the solution directory, in one row each ("../Shared/Common").
 * - Types without any source file stay visible in one group per project instead of being lost.
 * - Source files the analysis read (`source.files`, with fingerprints) that declare no type are listed too, under the
 *   project whose folder holds them; files of no project's folder in one group at the end. Nothing else is made up.
 *
 * Compact for large solutions: every name, ID and folder path once in `strings`, rows as numbers.
 * Pure and deterministic, no DOM or Node APIs.
 */

import type { Model, TypeNode } from "./model.js";
import { isTemplatePath } from "./source-language.js";

/** What a row of the file tree is. */
export const FileTreeKind = {
  /** A solution folder; `name`: its last segment. */
  SolutionFolder: 0,
  /** A project; `ref`: its ID (string), `aux`: its folder relative to the solution directory (string, "" at the root). */
  Project: 1,
  /** A folder; `name`: one segment below the project folder, or a whole path relative to the solution in an `Outside` group. */
  Folder: 2,
  /** A file; `ref`: `FileTreeFlag` bits; `aux`: -1. */
  File: 3,
  /** A type; `name`: its display name, `ref`: its model ID (string), `aux`: index into its `files`, -1 for none. */
  Type: 4,
  /** Types of the project without any source file (purely generated); `name`: an English label. */
  NoFile: 5,
  /**
   * Files outside the project folder; with parent -1, files of the analysis that lie in no project's folder. Its
   * folders name their path relative to the solution directory. `name`: an English label.
   */
  Outside: 6,
} as const;
export type FileTreeKind = (typeof FileTreeKind)[keyof typeof FileTreeKind];

/** Bits of `ref` on a `File` row. */
export const FileTreeFlag = {
  /** Machine-written (a designer file, a `.g.cs`) as the model says. */
  Generated: 1,
  /** The markup file of a type (`markupFile`). */
  Markup: 2,
  /** Known only from the files the analysis read (`source.files`): it declares no type of the model. */
  NoTypes: 4,
} as const;

/** Numbers per row in `FileTree.rows`. */
export const FILE_TREE_STRIDE = 5;

export const NO_FILE_LABEL = "(no source file)";
export const OUTSIDE_LABEL = "(outside the project folder)";
export const LOOSE_LABEL = "(other source files)";

/**
 * The file tree as the server sends it (`files` message). Rows in depth-first pre-order, children in display order,
 * `FILE_TREE_STRIDE` numbers each: kind, parent row (-1 at the top), name (index into `strings`), ref, aux (their
 * meaning by kind, see `FileTreeKind`; a string field is an index into `strings`).
 */
export interface FileTree {
  strings: string[];
  rows: number[];
  /** Rows of types; a partial type counts once per file. */
  typeRows: number;
  /** Distinct types: every type of the model, so every building of the city. */
  types: number;
  files: number;
  /** `source.revision` of the model the tree was made from; absent when the model has none. */
  revision?: string;
}

/** One row of a file tree, read (`fileTreeRows`). */
export interface FileTreeRow {
  index: number;
  kind: FileTreeKind;
  parent: number;
  name: string;
  /** Project: its ID. Type: its model ID. */
  id?: string;
  /** Project: its folder relative to the solution directory. */
  dir?: string;
  /** File: `FileTreeFlag` bits. */
  flags?: number;
  /** Type: index into its `files` (the `file` of `source.request`), -1 for none. */
  file?: number;
}

// --- building -------------------------------------------------------------------------------------------------------

interface Item {
  kind: FileTreeKind;
  name: string;
  /** Sort key within its parent. */
  lower: string;
  children: Item[];
  /** Folders and files by lower-cased name, for lookups while building. */
  byName?: Map<string, Item>;
  flags: number;
  id?: string;
  dir?: string;
  file: number;
  /** Type rows: start line, for source order. */
  line: number;
  /** File rows: their types by model ID, for nesting. */
  typesById?: Map<string, Item>;
  /** File rows: the code-behind file is nested under the markup file, a template under the code file. */
  nested?: boolean;
  /** Group rows sort after folders and files. */
  rank: number;
  /** The folder, project or group that holds a folder or file row. */
  up?: Item;
}

const item = (kind: FileTreeKind, name: string, rank: number): Item => ({ kind, name, lower: name.toLowerCase(), children: [], flags: 0, file: -1, line: 0, rank });

/** A path with a backslash, an empty segment, or a "." or ".." segment. */
const UNCLEAN = /\\|\/\/|\/$|(^|\/)\.\.?(\/|$)/;

/** "a\\b/./c/../d" → "a/b/d"; leading ".." and a leading "/" stay. */
export function normalizePath(path: string): string {
  // Most paths are clean already.
  if (!UNCLEAN.test(path)) return path;
  const slashed = path.replace(/\\/g, "/");
  const out: string[] = [];
  for (const part of slashed.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === ".." && out.length > 0 && out[out.length - 1] !== "..") out.pop();
    else out.push(part);
  }
  return (slashed.startsWith("/") ? "/" : "") + out.join("/");
}

function dirOf(path: string): string {
  const at = path.lastIndexOf("/");
  return at < 0 ? "" : path.slice(0, at);
}

/** The path below `dir` (lower-cased match), or null when it is not below it. */
function below(path: string, dir: string, dirLower: string): string | null {
  // An absolute path (a package's file, "C:/…" or "/…") is below no project folder.
  if (path.startsWith("/") || /^[A-Za-z]:/.test(path)) return null;
  if (dir === "") return path === ".." || path.startsWith("../") ? null : path;
  const lower = path.toLowerCase();
  return lower.length > dirLower.length + 1 && lower.startsWith(dirLower) && path[dirLower.length] === "/" ? path.slice(dirLower.length + 1) : null;
}

/**
 * Names as the Explorer sorts them: case-insensitive, runs of digits by value ("Item2" before "Item10"), then by code
 * unit as a tie-break. Locale-independent (no `Intl`).
 */
export function compareNatural(a: string, b: string): number {
  return compareNaturalLower(a.toLowerCase(), a, b.toLowerCase(), b);
}

/** `compareNatural` with the lower-cased forms given, computed once per item rather than once per comparison. */
function compareNaturalLower(al: string, a: string, bl: string, b: string): number {
  let i = 0;
  let j = 0;
  while (i < al.length && j < bl.length) {
    const ca = al.charCodeAt(i);
    const cb = bl.charCodeAt(j);
    const da = ca >= 48 && ca <= 57;
    const db = cb >= 48 && cb <= 57;
    if (da && db) {
      let ei = i;
      while (ei < al.length && al.charCodeAt(ei) >= 48 && al.charCodeAt(ei) <= 57) ei++;
      let ej = j;
      while (ej < bl.length && bl.charCodeAt(ej) >= 48 && bl.charCodeAt(ej) <= 57) ej++;
      let si = i;
      while (si < ei - 1 && al.charCodeAt(si) === 48) si++;
      let sj = j;
      while (sj < ej - 1 && bl.charCodeAt(sj) === 48) sj++;
      const ra = al.slice(si, ei);
      const rb = bl.slice(sj, ej);
      if (ra.length !== rb.length) return ra.length - rb.length;
      if (ra !== rb) return ra < rb ? -1 : 1;
      i = ei;
      j = ej;
      continue;
    }
    if (ca !== cb) return ca - cb;
    i++;
    j++;
  }
  if (al.length - i !== bl.length - j) return al.length - i - (bl.length - j);
  return a < b ? -1 : a > b ? 1 : 0;
}

function child(parent: Item, kind: FileTreeKind, name: string, rank: number): Item {
  parent.byName ??= new Map();
  const key = `${kind}\u0000${name.toLowerCase()}`;
  let found = parent.byName.get(key);
  if (!found) {
    found = item(kind, name, rank);
    found.up = parent;
    parent.byName.set(key, found);
    parent.children.push(found);
  }
  return found;
}

// Ranks inside a project: folders, files, then the groups.
const RANK_FOLDER = 0;
const RANK_FILE = 1;
const RANK_OUTSIDE = 2;
const RANK_NO_FILE = 3;

interface ProjectPlace {
  item: Item;
  dir: string;
  dirLower: string;
}

/** The file row for `path` (relative to the solution) in a project: below its folder, or in its group outside. */
function fileIn(project: ProjectPlace, path: string): Item {
  const inside = below(path, project.dir, project.dirLower);
  if (inside !== null) {
    let at = project.item;
    const parts = inside.split("/");
    for (let k = 0; k < parts.length - 1; k++) at = child(at, FileTreeKind.Folder, parts[k]!, RANK_FOLDER);
    return child(at, FileTreeKind.File, parts[parts.length - 1]!, RANK_FILE);
  }
  const group = child(project.item, FileTreeKind.Outside, OUTSIDE_LABEL, RANK_OUTSIDE);
  return fileInGroup(group, path);
}

function fileInGroup(group: Item, path: string): Item {
  const dir = dirOf(path);
  const at = dir === "" ? group : child(group, FileTreeKind.Folder, dir, RANK_FOLDER);
  return child(at, FileTreeKind.File, path.slice(dir === "" ? 0 : dir.length + 1), RANK_FILE);
}

function typeItem(t: TypeNode, file: number, line: number): Item {
  const it = item(FileTreeKind.Type, t.name, 0);
  it.id = t.id;
  it.file = file;
  it.line = line;
  return it;
}

/** Rows of work between two yields of `buildFileTreeSteps`. */
const STEP = 2048;

/** Builds the file tree of a model. Every type of the model is in it at least once. */
export function buildFileTree(model: Model): FileTree {
  const steps = buildFileTreeSteps(model);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/**
 * `buildFileTree` in steps of a few thousand types or rows (20,000 types: about 0.1 to 0.2 s in one block), so a
 * server can make it between other work.
 */
export function* buildFileTreeSteps(model: Model): Generator<void, FileTree, undefined> {
  const top = item(FileTreeKind.SolutionFolder, "", 0);
  const projects = new Map<string, ProjectPlace>();
  const placeOf = (id: string, name: string, path: string, folder: string | null): ProjectPlace => {
    let at = top;
    if (folder) for (const part of folder.replace(/\\/g, "/").split("/")) if (part !== "") at = child(at, FileTreeKind.SolutionFolder, part, 0);
    const it = item(FileTreeKind.Project, name, 1);
    const dir = dirOf(normalizePath(path));
    it.id = id;
    it.dir = dir;
    at.children.push(it);
    it.up = at;
    const place = { item: it, dir, dirLower: dir.toLowerCase() };
    projects.set(id, place);
    return place;
  };
  for (const p of model.projects) if (!projects.has(p.id)) placeOf(p.id, p.name, p.path, p.folder);

  const byId = new Map<string, TypeNode>();
  for (const t of model.types) byId.set(t.id, t);

  // Every file row with the type rows in it; a nested type goes under its outer one after all are placed.
  const files: Item[] = [];
  const fileSet = new Set<Item>();
  const noteFile = (f: Item): Item => {
    if (!fileSet.has(f)) {
      fileSet.add(f);
      files.push(f);
    }
    return f;
  };
  const markupOf = new Map<Item, Set<string>>();
  // Types in more than one file: the file row of their code (the first that is no template). And the template rows.
  const codeFileOf = new Map<string, Item>();
  const templates = new Set<Item>();
  let work = 0;
  for (const t of model.types) {
    if (++work % STEP === 0) yield;
    // A type of a project the model does not list (a broken model): a project of its own name, so it is not lost.
    const project = projects.get(t.project) ?? placeOf(t.project, t.project, "", null);
    let placed = false;
    t.files.forEach((span, index) => {
      const f = noteFile(fileIn(project, normalizePath(span.path)));
      if (span.generated) f.flags |= FileTreeFlag.Generated;
      if (t.files.length > 1) {
        if (isTemplatePath(span.path)) templates.add(f);
        else if (!codeFileOf.has(t.id)) codeFileOf.set(t.id, f);
      }
      f.typesById ??= new Map();
      // The same file twice in `files` (should not happen): the first span.
      if (f.typesById.has(t.id)) return;
      const row = typeItem(t, index, span.start);
      f.typesById.set(t.id, row);
      f.children.push(row);
      placed = true;
    });
    if (t.markupFile) {
      const f = noteFile(fileIn(project, normalizePath(t.markupFile)));
      f.flags |= FileTreeFlag.Markup;
      let set = markupOf.get(f);
      if (!set) markupOf.set(f, (set = new Set()));
      set.add(t.id);
      placed = true;
    }
    if (!placed) child(project.item, FileTreeKind.NoFile, NO_FILE_LABEL, RANK_NO_FILE).children.push(typeItem(t, -1, 0));
  }

  // Files the analysis read that declare no type: under the project whose folder holds them (the deepest; several
  // projects of one folder each list it), else in a group at the end.
  const sourceFiles = model.source.files ?? [];
  const declared = new Set<string>();
  if (sourceFiles.length > 0) {
    for (const t of model.types) for (const s of t.files) declared.add(normalizePath(s.path).toLowerCase());
    for (const t of model.types) if (t.markupFile) declared.add(normalizePath(t.markupFile).toLowerCase());
  }
  let loose: Item | null = null;
  const places = [...projects.values()];
  for (const source of sourceFiles) {
    if (++work % STEP === 0) yield;
    if (source.external) continue;
    const path = normalizePath(source.path);
    if (path === "" || declared.has(path.toLowerCase())) continue;
    declared.add(path.toLowerCase());
    let best: ProjectPlace[] = [];
    for (const p of places) {
      if (below(path, p.dir, p.dirLower) === null) continue;
      if (best.length === 0 || p.dir.length > best[0]!.dir.length) best = [p];
      else if (p.dir.length === best[0]!.dir.length) best.push(p);
    }
    if (best.length === 0) {
      loose ??= item(FileTreeKind.Outside, LOOSE_LABEL, 2);
      fileInGroup(loose, path).flags |= FileTreeFlag.NoTypes;
    } else for (const p of best) noteFile(fileIn(p, path)).flags |= FileTreeFlag.NoTypes;
  }

  // Nested types under their outer type of the same file.
  for (const f of files) {
    if (++work % STEP === 0) yield;
    const rows = f.typesById;
    if (!rows || rows.size < 2) continue;
    const kept: Item[] = [];
    for (const row of f.children) {
      if (row.kind !== FileTreeKind.Type) {
        kept.push(row);
        continue;
      }
      let outer = byId.get(row.id!)?.outer ?? null;
      let host: Item | undefined;
      const seen = new Set<string>();
      while (outer !== null && !seen.has(outer)) {
        seen.add(outer);
        host = rows.get(outer);
        if (host) break;
        outer = byId.get(outer)?.outer ?? null;
      }
      if (host) host.children.push(row);
      else kept.push(row);
    }
    f.children = kept;
  }

  // Templates: under the one code file of their types, in the same folder. Not a markup file (`markupFile`).
  const moved = new Set<Item>();
  for (const f of templates) {
    if (++work % STEP === 0) yield;
    if (f.flags & FileTreeFlag.Markup || !f.up) continue;
    let code: Item | undefined;
    for (const id of f.typesById?.keys() ?? []) {
      const c = codeFileOf.get(id);
      if (!c || (code !== undefined && c !== code)) {
        code = undefined;
        break;
      }
      code = c;
    }
    if (!code || code === f || code.up !== f.up) continue;
    f.nested = true;
    code.children.push(f);
    moved.add(f.up);
  }
  for (const folder of moved) folder.children = folder.children.filter((c) => !c.nested || c.kind !== FileTreeKind.File || !templates.has(c));

  // Markup files: the code-behind file beside them goes under them; a type with no file there stands under them itself.
  for (const [markup, ids] of markupOf) {
    if (++work % STEP === 0) yield;
    const folder = markup.up;
    const prefix = markup.lower + ".";
    const nestedIds = new Set<string>();
    if (folder) {
      for (const f of folder.children) {
        if (f === markup || f.kind !== FileTreeKind.File || f.nested || !f.lower.startsWith(prefix) || !/\.(cs|vb|fs)$/.test(f.lower)) continue;
        f.nested = true;
        markup.children.push(f);
        for (const id of f.typesById?.keys() ?? []) nestedIds.add(id);
      }
      if (markup.children.some((c) => c.nested)) folder.children = folder.children.filter((c) => !c.nested || c === markup);
    }
    for (const id of ids) {
      if (nestedIds.has(id) || markup.typesById?.has(id)) continue;
      const t = byId.get(id)!;
      markup.children.push(typeItem(t, -1, 0));
    }
  }
  if (loose) top.children.push(loose);

  // Flatten in pre-order.
  const strings: string[] = [];
  const stringIndex = new Map<string, number>();
  const s = (text: string): number => {
    let at = stringIndex.get(text);
    if (at === undefined) {
      at = strings.length;
      strings.push(text);
      stringIndex.set(text, at);
    }
    return at;
  };
  const rows: number[] = [];
  let typeRows = 0;
  let fileRows = 0;
  const typeIds = new Set<string>();
  const sortChildren = (it: Item): Item[] => {
    const list = it.children;
    if (it.kind === FileTreeKind.File || it.kind === FileTreeKind.Type || it.kind === FileTreeKind.NoFile) {
      // Types in source order (a group without files: by name); a nested code-behind file before them.
      return list.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === FileTreeKind.File ? -1 : b.kind === FileTreeKind.File ? 1 : 0) || a.line - b.line || compareNaturalLower(a.lower, a.name, b.lower, b.name) || compareIds(a.id, b.id));
    }
    return list.sort((a, b) => a.rank - b.rank || compareNaturalLower(a.lower, a.name, b.lower, b.name) || compareIds(a.id, b.id));
  };
  // Depth-first, children pushed in reverse so they come out in order.
  const stack: [Item, number][] = sortChildren(top)
    .reverse()
    .map((c): [Item, number] => [c, -1]);
  while (stack.length > 0) {
    if (++work % STEP === 0) yield;
    const [it, parent] = stack.pop()!;
    const index = rows.length / FILE_TREE_STRIDE;
    let ref = 0;
    let aux = -1;
    switch (it.kind) {
      case FileTreeKind.Project:
        ref = s(it.id!);
        aux = s(it.dir!);
        break;
      case FileTreeKind.File:
        ref = it.flags;
        fileRows++;
        break;
      case FileTreeKind.Type:
        ref = s(it.id!);
        aux = it.file;
        typeRows++;
        typeIds.add(it.id!);
        break;
    }
    rows.push(it.kind, parent, s(it.name), ref, aux);
    const children = sortChildren(it);
    for (let k = children.length - 1; k >= 0; k--) stack.push([children[k]!, index]);
  }

  const tree: FileTree = { strings, rows, typeRows, types: typeIds.size, files: fileRows };
  if (model.source.revision !== undefined) tree.revision = model.source.revision;
  return tree;
}

function compareIds(a: string | undefined, b: string | undefined): number {
  const x = a ?? "";
  const y = b ?? "";
  return x < y ? -1 : x > y ? 1 : 0;
}

// --- reading --------------------------------------------------------------------------------------------------------

/** The rows of a file tree as objects. */
export function fileTreeRows(tree: FileTree): FileTreeRow[] {
  const out: FileTreeRow[] = [];
  const { rows, strings } = tree;
  for (let i = 0, n = 0; i < rows.length; i += FILE_TREE_STRIDE, n++) {
    const kind = rows[i] as FileTreeKind;
    const row: FileTreeRow = { index: n, kind, parent: rows[i + 1]!, name: strings[rows[i + 2]!]! };
    if (kind === FileTreeKind.Project) {
      row.id = strings[rows[i + 3]!]!;
      row.dir = strings[rows[i + 4]!]!;
    } else if (kind === FileTreeKind.File) row.flags = rows[i + 3]!;
    else if (kind === FileTreeKind.Type) {
      row.id = strings[rows[i + 3]!]!;
      row.file = rows[i + 4]!;
    }
    out.push(row);
  }
  return out;
}

/**
 * The path of a file or folder row relative to the solution directory: the project's folder and the folders down to
 * it; in an `Outside` group the folder names that path itself. Null for other rows.
 */
export function fileTreePath(rows: readonly FileTreeRow[], index: number): string | null {
  const start = rows[index];
  if (!start || (start.kind !== FileTreeKind.File && start.kind !== FileTreeKind.Folder)) return null;
  const parts: string[] = [];
  let at: FileTreeRow | undefined = start;
  while (at) {
    if (at.kind === FileTreeKind.Project) {
      if (at.dir) parts.push(at.dir);
      break;
    }
    if (at.kind === FileTreeKind.Outside) break;
    // A code-behind file nested under its markup file lies beside it, not inside it.
    if (at === start || at.kind === FileTreeKind.Folder) parts.push(at.name);
    at = at.parent >= 0 ? rows[at.parent] : undefined;
  }
  return parts.reverse().join("/");
}

/** The rows of a type: one per file it is declared in (and its markup file), in tree order. */
export function fileTreeRowsOf(rows: readonly FileTreeRow[], typeId: string): FileTreeRow[] {
  return rows.filter((r) => r.kind === FileTreeKind.Type && r.id === typeId);
}
