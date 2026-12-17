/**
 * The panel Structure by folders and files, as Visual Studio's Solution Explorer shows a solution:
 * solution folders, projects, the folders and files below each project's folder, and in each file the types declared
 * there. Read from the `files` answer of the server (`FileTree` of core); without DOM, tested in Node.
 *
 * Keys are paths, never row numbers: a project by its ID, a folder or file by the names down to it, a type by its file
 * and its model ID. A new analysis that keeps the paths keeps what is expanded, and so does a reload of the page.
 *
 * A partial type stands under each of its files; every row of it names which of how many files it is (`parts`), and
 * `entriesOf` gives all of them, in the order of the tree.
 */

import { FILE_TREE_STRIDE, FileTreeKind, type FileTree } from "@codecivitas/core";
import type { EntryKind, TreeEntry, TreeSource } from "./structure-tree.js";

/** Key of the top entry, the solution itself. */
export const FOLDER_ROOT = "~";

/** The groups of the view by folders, whose names the window translates. */
export type FolderGroup = NonNullable<TreeEntry["group"]>;

export interface FolderSourceOptions {
  /** The top entry: the solution by name, and the land of the city a pick selects (null: none). */
  root: { label: string; target: string | null };
  /** The name of a group in the language of the window. */
  groupLabel(group: FolderGroup): string;
}

export interface FolderSource extends TreeSource {
  readonly tree: FileTree;
  /** The first type of a file (its own rows first, then those of a file nested under it: a code-behind file, a template), for "open the code of the file". */
  firstTypeIn(key: string): { target: string; file: number } | null;
}

const KIND: Record<number, EntryKind> = {
  [FileTreeKind.SolutionFolder]: "region",
  [FileTreeKind.Project]: "city",
  [FileTreeKind.Folder]: "folder",
  [FileTreeKind.File]: "file",
  [FileTreeKind.Type]: "building",
  [FileTreeKind.NoFile]: "folder",
  [FileTreeKind.Outside]: "folder",
};

/** A letter per kind in keys, so a folder and a file of the same name never share one. */
const LETTER: Record<number, string> = {
  [FileTreeKind.SolutionFolder]: "s",
  [FileTreeKind.Folder]: "d",
  [FileTreeKind.File]: "f",
  [FileTreeKind.NoFile]: "n",
  [FileTreeKind.Outside]: "o",
};

/** The source of the view by folders. Built once per `files` answer (and language); cheap to ask afterwards. */
export function folderSource(tree: FileTree, options: FolderSourceOptions): FolderSource {
  const { rows, strings } = tree;
  const n = Math.floor(rows.length / FILE_TREE_STRIDE);
  const kindOf = (i: number) => rows[i * FILE_TREE_STRIDE]!;
  const parentOf = (i: number) => rows[i * FILE_TREE_STRIDE + 1]!;
  const nameOf = (i: number) => strings[rows[i * FILE_TREE_STRIDE + 2]!] ?? "";
  const refOf = (i: number) => rows[i * FILE_TREE_STRIDE + 3]!;
  const auxOf = (i: number) => rows[i * FILE_TREE_STRIDE + 4]!;

  const keys: string[] = new Array(n);
  const byKey = new Map<string, number>();
  const top: string[] = [];
  const kids: (string[] | undefined)[] = new Array(n);
  const byTarget = new Map<string, number[]>();
  for (let i = 0; i < n; i++) {
    const kind = kindOf(i);
    const p = parentOf(i);
    const above = p >= 0 && p < i ? keys[p]! : FOLDER_ROOT;
    let key: string;
    if (kind === FileTreeKind.Project) key = `p:${strings[refOf(i)] ?? nameOf(i)}`;
    else if (kind === FileTreeKind.Type) {
      const id = strings[refOf(i)] ?? "";
      key = `${above}|t:${id}`;
      const list = byTarget.get(id);
      if (list) list.push(i);
      else byTarget.set(id, [i]);
    } else key = `${above}|${LETTER[kind] ?? "x"}:${nameOf(i)}`;
    // Two rows of one key (a broken tree): the second is told apart by its row, so neither is lost.
    if (byKey.has(key)) key = `${key}#${i}`;
    keys[i] = key;
    byKey.set(key, i);
    if (p >= 0 && p < i) (kids[p] ??= []).push(key);
    else top.push(key);
  }

  const groupOf = (i: number): FolderGroup | undefined => {
    const kind = kindOf(i);
    if (kind === FileTreeKind.NoFile) return "noFile";
    if (kind === FileTreeKind.Outside) return parentOf(i) < 0 ? "loose" : "outside";
    return undefined;
  };
  const rootEntry: TreeEntry = { key: FOLDER_ROOT, label: options.root.label, kind: "land", target: options.root.target, branch: top.length > 0 };
  const entries = new Map<number, TreeEntry>();
  const entryOf = (i: number): TreeEntry => {
    let e = entries.get(i);
    if (e) return e;
    const kind = kindOf(i);
    const group = groupOf(i);
    e = { key: keys[i]!, label: group ? options.groupLabel(group) : nameOf(i), kind: KIND[kind] ?? "folder", target: null, branch: kids[i] !== undefined };
    if (group) e.group = group;
    if (kind === FileTreeKind.File) e.flags = refOf(i);
    if (kind === FileTreeKind.Type) {
      const id = strings[refOf(i)] ?? "";
      e.target = id;
      e.file = auxOf(i);
      // Parts are the files the type is declared in; a row under its markup file (no file of its own) is no part.
      const all = byTarget.get(id)!.filter((r) => auxOf(r) >= 0);
      if (all.length > 1 && auxOf(i) >= 0) e.parts = { at: all.indexOf(i) + 1, of: all.length };
    }
    entries.set(i, e);
    return e;
  };

  const firstTypeIn = (key: string): { target: string; file: number } | null => {
    const i = byKey.get(key);
    if (i === undefined || kindOf(i) !== FileTreeKind.File) return null;
    // The file's own types first (pre-order: they follow it), then those of a file nested under it (code-behind, template).
    let nested: { target: string; file: number } | null = null;
    for (const k of kids[i] ?? []) {
      const c = byKey.get(k)!;
      if (kindOf(c) === FileTreeKind.Type) return { target: strings[refOf(c)] ?? "", file: auxOf(c) };
      if (nested === null && kindOf(c) === FileTreeKind.File) nested = firstTypeIn(k);
    }
    return nested;
  };

  return {
    id: "folder",
    tree,
    roots: () => [FOLDER_ROOT],
    entry(key) {
      if (key === FOLDER_ROOT) return rootEntry;
      const i = byKey.get(key);
      return i === undefined ? undefined : entryOf(i);
    },
    children(key) {
      if (key === FOLDER_ROOT) return top;
      const i = byKey.get(key);
      return i === undefined ? [] : (kids[i] ?? []);
    },
    parent(key) {
      if (key === FOLDER_ROOT) return null;
      const i = byKey.get(key);
      if (i === undefined) return null;
      const p = parentOf(i);
      return p >= 0 && p < i ? keys[p]! : FOLDER_ROOT;
    },
    entriesOf(target) {
      if (options.root.target !== null && target === options.root.target) return [FOLDER_ROOT];
      // The rows in the type's own files first, in tree order; a row under its markup file after them.
      const rows = byTarget.get(target) ?? [];
      return [...rows.filter((i) => auxOf(i) >= 0), ...rows.filter((i) => auxOf(i) < 0)].map((i) => keys[i]!);
    },
    *all() {
      yield FOLDER_ROOT;
      yield* keys;
    },
    firstTypeIn,
  };
}
