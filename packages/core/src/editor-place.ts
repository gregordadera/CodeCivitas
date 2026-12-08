/**
 * A place of the user's editor (a file and a line) laid onto the city: the building to fly to when the user jumps from
 * the IDE into the city (`codecivitas show src/Shop/Cart.cs:42`). Pure, in Node and in the browser alike.
 *
 * - **The file by its path relative to the solution folder, nothing else.** Unlike the places a provider reports
 *   (`code-places.ts`), a jump never matches a file by its tail: a file the analysis does not know is `unknownFile`, so
 *   `tests/Cart.cs` never lands on `src/Cart.cs`. Separators and case do not count (`pathKey`), as on Windows.
 * - **The line** belongs to the innermost type span of that file that holds it (a nested type for its own lines, each
 *   file of a partial type for itself), and to the innermost member span of that type (`PlaceIndex`).
 * - **A line outside every type** (a using, an attribute of the assembly, a line past the end): the type of the file
 *   whose span lies nearest, the outer one of two as near. **No line**: the first type of the file, its outer one.
 * - **A file without types** (only assembly attributes, a file of top-level statements) is `noTypes` when the
 *   analysis lists it among the files it read, else `unknownFile`.
 */

import { PlaceIndex } from "./code-places.js";
import { pathKey } from "./coverage.js";
import type { Model } from "./model.js";

/** A place of the editor: `path` relative to the folder of the solution, `line` from 1 (absent: the whole file). */
export interface EditorPlace {
  path: string;
  line?: number;
}

/**
 * How the type was found: the line lies in a member of it (`member`), in it outside its members (`type`), outside every
 * type of the file and this is the nearest (`nearest`), or no line was given and this is the file's first (`file`).
 */
export type EditorPlaceHow = "member" | "type" | "nearest" | "file";

export type EditorPlaceAnswer =
  | { state: "found"; file: string; typeId: string; memberId?: string; how: EditorPlaceHow }
  | { state: "noTypes"; file: string }
  | { state: "unknownFile" };

interface FileSpan {
  typeId: string;
  start: number;
  end: number;
  path: string;
}

/**
 * The type (and member) of the city at a place of the editor. `index`: a `PlaceIndex` of the same model, when the
 * caller keeps one (it is built here otherwise).
 */
export function editorPlaceOf(model: Pick<Model, "types" | "members"> & { source?: Pick<Model["source"], "files"> }, place: EditorPlace, index?: PlaceIndex): EditorPlaceAnswer {
  const key = pathKey(place.path);
  // Only a path inside the solution's folder: never one that leaves it or names a drive or a root.
  if (key === "" || key.startsWith("/") || key === ".." || key.startsWith("../") || key.includes(":")) return { state: "unknownFile" };
  const spans: FileSpan[] = [];
  for (const t of model.types) {
    for (const s of t.files) if (pathKey(s.path) === key) spans.push({ typeId: t.id, start: s.start, end: s.end, path: s.path });
  }
  if (spans.length === 0) {
    const listed = model.source?.files?.find((f) => pathKey(f.path) === key);
    return listed ? { state: "noTypes", file: listed.path } : { state: "unknownFile" };
  }
  const file = spans[0]!.path;
  const line = place.line;
  if (line !== undefined && Number.isInteger(line) && line >= 1) {
    const hit = (index ?? new PlaceIndex(model)).placeOf(file, line);
    if (hit.typeId !== undefined && hit.match === "path") {
      return hit.memberId !== undefined ? { state: "found", file, typeId: hit.typeId, memberId: hit.memberId, how: "member" } : { state: "found", file, typeId: hit.typeId, how: "type" };
    }
    // Outside every type of the file: the nearest span; of two as near, the larger (the outer type).
    let best: FileSpan | null = null;
    let bestDistance = Infinity;
    for (const s of spans) {
      const distance = line < s.start ? s.start - line : line > s.end ? line - s.end : 0;
      if (distance < bestDistance || (distance === bestDistance && best !== null && s.end - s.start > best.end - best.start)) {
        best = s;
        bestDistance = distance;
      }
    }
    return { state: "found", file, typeId: best!.typeId, how: "nearest" };
  }
  // The whole file: its first type, the outer one of two that start on the same line.
  const first = [...spans].sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start))[0]!;
  return { state: "found", file, typeId: first.typeId, how: "file" };
}
