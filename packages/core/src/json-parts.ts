/**
 * A JSON value too large for one string, written as JSON in parts of a bounded size and put together again. A
 * JavaScript engine holds no string beyond about 2^29 characters (V8: 536,870,888), and the city of a large solution
 * is larger as one JSON text; written in parts, no text of it is larger than one part, neither when writing nor when
 * reading, and each part can be packed and dropped by itself.
 *
 * A part is a JSON array of steps, in order: `["v", [], value]` is the whole value; `["o", path]` and `["a", path]` put
 * an empty object or array at `path`; `["+", path, entries]` adds entries to the object or array there (an object of
 * entries to an object, an array of them to the end of an array). A path is the list of keys from the top (an array is
 * keyed by index). What fits into a part stays whole; an object or array that does not is put down empty and filled
 * run by run, its entries again whole as far as they fit. Keys keep their order, and the value read back is the value
 * `JSON.parse(JSON.stringify(value))` would give. A part is longer than its size only as a single step: a plain value
 * (a long string) that does not fit with its path.
 *
 * Pure: no packing, no DOM, no Node.
 */

/** The size of a part when none is named: 16 Mi characters of JSON. */
export const JSON_PART_SIZE = 16 * 1024 * 1024;

export type JsonPath = (string | number)[];

/** One step of a part. */
export type JsonPartStep = ["v", [], unknown] | ["o", JsonPath] | ["a", JsonPath] | ["+", JsonPath, unknown[] | Record<string, unknown>];

/**
 * What a part holds around an entry beside its JSON and its path, at most: the brackets of the part, those of a run
 * step `["+",path,[...]]` or `["+",path,{...}]` and of its entries, and the key's colon and comma.
 */
const SLACK = 12;

/** An object or array while it is written: whole as long as it fits a part, else put down and filled run by run. */
interface Frame {
  parent: Frame | null;
  /** Its key in the parent. */
  key: string | number;
  array: boolean;
  /** Its entries as JSON so far while it is whole: `value` in an array, `"key":value` in an object. */
  entries: string[];
  /** The length of its JSON with the entries so far. */
  length: number;
  /** Put down empty: its entries go into runs. */
  apart: boolean;
}

/**
 * Writes `value` as JSON in parts of at most `size` characters each and hands each part to `part` as soon as it is
 * full, in order; the last one at the end. At least one part. Returns the number of parts.
 */
export function writeJsonParts(value: unknown, part: (json: string) => void, size = JSON_PART_SIZE): number {
  // Room for the shortest step and the brackets of the part.
  if (!(size >= 16)) throw new Error(`A part of JSON needs at least 16 characters, not ${size}.`);
  let steps: string[] = [];
  let length = 2;
  let parts = 0;
  const flush = () => {
    part(`[${steps.join(",")}]`);
    parts++;
    steps = [];
    length = 2;
  };
  /** What a step of that length leaves of the part, or a new part when it does not fit (and this one holds any). */
  const room = (wanted: number) => {
    if (steps.length > 0 && length + 1 + wanted > size) flush();
    return size - length - (steps.length > 0 ? 1 : 0);
  };
  const add = (json: string) => {
    room(json.length);
    length += (steps.length > 0 ? 1 : 0) + json.length;
    steps.push(json);
  };
  const pathOf = (frame: Frame): string => {
    const keys: (string | number)[] = [];
    for (let f: Frame | null = frame; f?.parent; f = f.parent) keys.push(f.key);
    return JSON.stringify(keys.reverse());
  };

  // The run being made: entries of one frame that are put down, as one step `["+",path,[...]]` or `["+",path,{...}]`.
  let run: { frame: Frame; path: string; entries: string[]; length: number } | null = null;
  const endRun = () => {
    if (!run) return;
    const { frame, path, entries } = run;
    run = null;
    add(`["+",${path},${frame.array ? "[" : "{"}${entries.join(",")}${frame.array ? "]" : "}"}]`);
  };
  const step = (json: string) => {
    endRun();
    add(json);
  };
  const toRun = (frame: Frame, entry: string) => {
    if (run && (run.frame !== frame || run.length + 1 + entry.length > size - length - (steps.length > 0 ? 1 : 0))) endRun();
    if (!run) {
      const path = pathOf(frame);
      // `["+",` path `,[` entry `]]`
      const length = path.length + 9;
      room(length + entry.length);
      run = { frame, path, entries: [], length };
    }
    run.length += (run.entries.length > 0 ? 1 : 0) + entry.length;
    run.entries.push(entry);
  };
  // A frame and every frame above it are put down; the entries a frame had so far go into a run, in their order.
  const putDown = (frame: Frame) => {
    if (frame.apart) return;
    if (frame.parent) putDown(frame.parent);
    frame.apart = true;
    step(`["${frame.array ? "a" : "o"}",${pathOf(frame)}]`);
    for (const entry of frame.entries) toRun(frame, entry);
    frame.entries = [];
  };
  // The JSON of `node`, or null when it was written in steps; `pathLength` is the length of its path as JSON.
  const write = (node: unknown, parent: Frame | null, key: string | number, pathLength: number): string | null | undefined => {
    if (node === null || typeof node !== "object" || typeof (node as { toJSON?: unknown }).toJSON === "function") return JSON.stringify(node);
    // Most objects and arrays hold only plain values: made whole at once where they may fit.
    if (flatLength(node) + pathLength + SLACK <= size) {
      const json = JSON.stringify(node);
      if (json.length + pathLength + SLACK <= size) return json;
    }
    const array = Array.isArray(node);
    const frame: Frame = { parent, key, array, entries: [], length: 2, apart: false };
    const child = (k: string | number, value: unknown) => {
      const keyJson = array ? "" : JSON.stringify(k);
      // The child's path as JSON is one key longer, after a comma unless it is the first: `[]`, `["a"]`, `["a",0]`.
      let json = write(value, frame, k, pathLength + (pathLength > 2 ? 1 : 0) + (array ? String(k).length : keyJson.length));
      if (json === null) return;
      if (json === undefined) {
        if (!array) return;
        json = "null";
      }
      const entry = array ? json : `${keyJson}:${json}`;
      if (frame.apart) return toRun(frame, entry);
      frame.length += (frame.entries.length > 0 ? 1 : 0) + entry.length;
      frame.entries.push(entry);
      // Whole only while it fits into a part alone, in a run of its parent or as the value.
      if (frame.length + pathLength + SLACK > size) putDown(frame);
    };
    // By index: a hole is null, as in `JSON.stringify`.
    if (array) for (let i = 0; i < (node as unknown[]).length; i++) child(i, (node as unknown[])[i]);
    else for (const [k, v] of Object.entries(node)) child(k, v);
    if (frame.apart) return null;
    return array ? `[${frame.entries.join(",")}]` : `{${frame.entries.join(",")}}`;
  };
  const json = write(value, null, "", 2);
  if (json !== null) step(`["v",[],${json ?? "null"}]`);
  endRun();
  flush();
  return parts;
}

/**
 * About the length of the JSON of an object or array that holds no object or array, or infinity for one that does (a
 * value with `toJSON` may make one): its strings and keys with their quotes, the rest one character each. Escapes make
 * the JSON longer, at most six times: so it is made only when its estimate fits, and kept only when it does.
 */
function flatLength(node: object): number {
  let length = 2;
  const add = (v: unknown) => {
    if (v !== null && typeof v === "object") return false;
    length += (typeof v === "string" ? v.length + 2 : 1) + 1;
    return true;
  };
  if (Array.isArray(node)) {
    for (const v of node) if (!add(v)) return Infinity;
  } else {
    for (const k in node) {
      if (!Object.hasOwn(node, k)) continue;
      if (!add((node as Record<string, unknown>)[k])) return Infinity;
      length += k.length + 3;
    }
  }
  return length;
}

/** Puts the parts of `writeJsonParts` together again, part by part; throws when a part is no such part. */
export class JsonPartsReader {
  private top: unknown = undefined;
  private started = false;

  /** One part, parsed; read in the order written. */
  add(steps: unknown): void {
    if (!Array.isArray(steps)) throw new Error("A part of JSON is a list of steps.");
    for (const s of steps) {
      if (!Array.isArray(s) || !Array.isArray(s[1])) throw new Error("A step of a part of JSON is a list with a path.");
      const [kind, path, value] = s as [unknown, JsonPath, unknown];
      if (kind === "v" && path.length === 0 && s.length === 3) {
        if (this.started) throw new Error("The parts of JSON hold their value twice.");
        this.top = value;
        this.started = true;
      } else if ((kind === "o" || kind === "a") && s.length === 2) {
        if (path.length === 0) {
          if (this.started) throw new Error("The parts of JSON hold their value twice.");
          this.top = kind === "o" ? {} : [];
          this.started = true;
        } else this.addTo(path.slice(0, -1), path.slice(-1), kind === "o" ? {} : []);
      } else if (kind === "+" && s.length === 3) {
        const at = this.at(path);
        const entries = value as unknown[] | Record<string, unknown> | null;
        if (!entries || typeof entries !== "object" || Array.isArray(entries) !== Array.isArray(at)) throw new Error(`A part of JSON adds entries of another kind at ${JSON.stringify(path)}.`);
        if (Array.isArray(entries)) for (const v of entries) (at as unknown[]).push(v);
        else for (const k of Object.keys(entries)) put(at as Record<string, unknown>, k, entries[k]);
      } else throw new Error(`A part of JSON has an unknown step ${JSON.stringify(kind)}.`);
    }
  }

  /** The value put together; throws when no part held it. */
  value(): unknown {
    if (!this.started) throw new Error("The parts of JSON hold no value.");
    return this.top;
  }

  /** The object or array at `path`. */
  private at(path: JsonPath): object {
    let at: unknown = this.started ? this.top : undefined;
    for (const key of path) at = at && typeof at === "object" && Object.hasOwn(at, key) ? (at as Record<string | number, unknown>)[key] : undefined;
    if (!at || typeof at !== "object") throw new Error(`A part of JSON puts entries where there is no object or array: ${JSON.stringify(path)}.`);
    return at;
  }

  /** An empty object or array as the next entry of the one at `path`: at the end of an array, under `key` in an object. */
  private addTo(path: JsonPath, [key]: JsonPath, value: unknown): void {
    const at = this.at(path);
    if (Array.isArray(at)) {
      if (key !== at.length) throw new Error(`A part of JSON puts an entry out of order: ${JSON.stringify([...path, key!])}.`);
      at.push(value);
    } else if (typeof key === "string") put(at as Record<string, unknown>, key, value);
    else throw new Error(`A part of JSON puts an entry under a number in an object: ${JSON.stringify([...path, key!])}.`);
  }
}

/** An entry as `JSON.parse` makes it: an own one, also one named "__proto__". */
function put(at: Record<string, unknown>, key: string, value: unknown): void {
  if (key === "__proto__") Object.defineProperty(at, key, { value, writable: true, enumerable: true, configurable: true });
  else at[key] = value;
}

/** `writeJsonParts` into a list of parts: for tests and small values. */
export function jsonParts(value: unknown, size = JSON_PART_SIZE): string[] {
  const parts: string[] = [];
  writeJsonParts(value, (json) => parts.push(json), size);
  return parts;
}

/** The value of parts written by `writeJsonParts`. */
export function readJsonParts(parts: Iterable<string>): unknown {
  const reader = new JsonPartsReader();
  for (const p of parts) reader.add(JSON.parse(p));
  return reader.value();
}
