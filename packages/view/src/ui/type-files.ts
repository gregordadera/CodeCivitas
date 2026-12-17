/**
 * The files of a type, as the card and the code panel show them: a partial
 * class may live in thirty files, and a list of thirty full paths turned the card into a file list with its buttons
 * out of reach. The main file comes first, the rest is named by its file name and folded away.
 *
 * The main file: the one named like the type ("CodeAnalyzer.cs" for `CodeAnalyzer`, "Repository.cs" for
 * `Repository<T>`), else the one with the most lines of the type. The template of a component (an Angular
 * `order-list.component.html` beside its `.ts`) is never the main file while the type has a file of code. No DOM
 * here, tested in Node.
 */

import { isTemplatePath } from "@codecivitas/core";

export interface TypeFile {
  path: string;
  start: number;
  end: number;
}

/** The file name of a path, without its folders. */
export function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/** "CodeAnalyzer" of "Shop.Analysis.CodeAnalyzer", "Repository" of "Repository<T>" or "Repository`1". */
function simpleName(typeName: string): string {
  const base = typeName.replace(/<.*$/, "").replace(/`\d+$/, "");
  return base.slice(base.lastIndexOf(".") + 1);
}

/** The file name up to its first dot: "CodeAnalyzer.AccessorFacts.cs" → "CodeAnalyzer". */
function stem(name: string): string {
  const dot = name.indexOf(".");
  return dot < 0 ? name : name.slice(0, dot);
}

/**
 * The index of the main file of a type among its files: the one whose name is the type's name and nothing else
 * ("CodeAnalyzer.cs", also "CodeAnalyzer.g.cs" is not), else the largest, else the first. A template is chosen only
 * when every file is one: a component's code is where its class is, however long its template. -1 without files.
 */
export function mainFileIndex(files: readonly TypeFile[], typeName: string): number {
  if (files.length === 0) return -1;
  if (files.length === 1) return 0;
  const code = files.map((_, k) => k).filter((k) => !isTemplatePath(files[k]!.path));
  const candidates = code.length > 0 ? code : files.map((_, k) => k);
  const name = simpleName(typeName).toLowerCase();
  const exact = candidates.find((k) => {
    // "CodeAnalyzer.cs", not "CodeAnalyzer.AccessorFacts.cs" or "CodeAnalyzer.g.cs".
    const n = fileName(files[k]!.path).toLowerCase();
    return stem(n) === name && n.split(".").length === 2;
  });
  if (exact !== undefined) return exact;
  let best = candidates[0]!;
  for (const k of candidates) if (files[k]!.end - files[k]!.start > files[best]!.end - files[best]!.start) best = k;
  return best;
}

/** The order the files are shown in: the main file first, then the others by file name. */
export function fileOrder(files: readonly TypeFile[], typeName: string): number[] {
  const main = mainFileIndex(files, typeName);
  const rest = files
    .map((_, k) => k)
    .filter((k) => k !== main)
    .sort((a, b) => fileName(files[a]!.path).localeCompare(fileName(files[b]!.path), "en", { sensitivity: "base" }) || a - b);
  return main < 0 ? rest : [main, ...rest];
}

/** Files shown on the card before the rest is folded away. */
export const CARD_FILES_SHOWN = 1;

/**
 * What the card shows of the files: the first ones in full (`path:start–end`), and the others folded, by file name
 * where they share the folder of the main file, by path otherwise. `folded` is empty for a type in one or two files.
 */
export function cardFiles(files: readonly TypeFile[], typeName: string): { shown: { text: string; index: number }[]; folded: { text: string; title: string; index: number }[] } {
  const order = fileOrder(files, typeName);
  const line = (f: TypeFile) => `${f.start}–${f.end}`;
  // Two files fit on the card as they are; more are folded behind the first.
  const keep = order.length <= 2 ? order.length : CARD_FILES_SHOWN;
  const shown = order.slice(0, keep).map((k) => ({ text: `${files[k]!.path}:${line(files[k]!)}`, index: k }));
  const folder = (p: string) => p.slice(0, Math.max(0, p.length - fileName(p).length));
  const home = order.length > 0 ? folder(files[order[0]!]!.path) : "";
  const folded = order.slice(keep).map((k) => {
    const f = files[k]!;
    const name = folder(f.path) === home ? fileName(f.path) : f.path;
    return { text: `${name}:${line(f)}`, title: `${f.path}:${line(f)}`, index: k };
  });
  return { shown, folded };
}

/**
 * Up to this many files the code panel shows them as tabs in a row of their own; more are a list to choose from. A
 * partial class of 28 files made a row of tabs 6,000 pixels wide that pushed search, copy and VS Code out of the
 * window.
 */
export const FILE_TABS_MAX = 5;

/** How the code panel offers the files of a type: not at all for one file, tabs for a few, a list for many. */
export function fileChooser(count: number): "none" | "tabs" | "list" {
  if (!(count > 1)) return "none";
  return count <= FILE_TABS_MAX ? "tabs" : "list";
}
