/**
 * Packing what a worker thread built (the city, its plan, the derived model) for the way to the main thread. Structured
 * cloning costs the receiving thread time per object, string and map entry: the plan of a city
 * of 100,000 types (100,000 IDs, half a million numbers) takes it about 60 ms, the derived model's map of type IDs 35
 * ms. Packed, long lists of strings travel as one string and their lengths, long lists of numbers and maps as typed
 * arrays; typed arrays are moved, not copied, when the sender gives them away. `unpackSteps` makes the values again in
 * steps, so the main thread takes them in short turns.
 *
 * Only plain data is packed (objects, arrays, maps, sets, typed arrays, primitives); prototypes of other objects are
 * lost, as with structured cloning. Unpacked equals the original: same keys in the same order, same entries, same typed
 * array types, `-0` and `NaN` kept.
 */

/** The key that marks a packed list or map; a key no data of CodeCivitas has. */
const PACKED = "\u0000codecivitas.packed";
/** Lists and maps shorter than this travel as they are. */
export const PACK_MIN = 64;
/** Strings, numbers or entries made between two yields of `unpackSteps`. */
const UNPACK_STEP = 16_384;

type PackedStrings = { [PACKED]: "s"; text: string; ends: Uint32Array };
type PackedNumbers = { [PACKED]: "n"; values: Float64Array };
type PackedMap = { [PACKED]: "m"; keys: unknown; values: unknown };
type PackedSet = { [PACKED]: "t"; values: unknown };
/** A plain object that has the key of the mark itself (data never has it; packed so it cannot be taken for one). */
type PackedObject = { [PACKED]: "o"; value: unknown };

function isPlainObject(v: object): v is Record<string, unknown> {
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/**
 * `value` packed for `postMessage`. With `transfer`, the buffers of its typed arrays are added to it (each once), so they
 * are moved; without, they are copied by the clone.
 */
export function pack(value: unknown, transfer: Set<ArrayBuffer> | null = null): unknown {
  if (value === null || typeof value !== "object") return value;
  if (ArrayBuffer.isView(value)) {
    if (transfer && !(value.buffer instanceof SharedArrayBuffer)) transfer.add(value.buffer as ArrayBuffer);
    return value;
  }
  if (Array.isArray(value)) {
    const n = value.length;
    if (n >= PACK_MIN) {
      let strings = true;
      let numbers = true;
      for (let i = 0; i < n && (strings || numbers); i++) {
        // A hole is neither: `i in value` is false for it, and the list travels as it is.
        const x: unknown = value[i];
        if (typeof x !== "string" || !(i in value)) strings = false;
        if (typeof x !== "number" || !(i in value)) numbers = false;
      }
      if (strings) {
        const ends = new Uint32Array(n);
        let at = 0;
        for (let i = 0; i < n; i++) ends[i] = at += (value[i] as string).length;
        transfer?.add(ends.buffer);
        return { [PACKED]: "s", text: (value as string[]).join(""), ends } satisfies PackedStrings;
      }
      if (numbers) {
        const values = Float64Array.from(value as number[]);
        transfer?.add(values.buffer);
        return { [PACKED]: "n", values } satisfies PackedNumbers;
      }
    }
    return value.map((x) => pack(x, transfer));
  }
  if (value instanceof Map) {
    if (value.size >= PACK_MIN) return { [PACKED]: "m", keys: pack([...value.keys()], transfer), values: pack([...value.values()], transfer) } satisfies PackedMap;
    return new Map([...value].map(([k, v]) => [pack(k, transfer), pack(v, transfer)]));
  }
  if (value instanceof Set) {
    if (value.size >= PACK_MIN) return { [PACKED]: "t", values: pack([...value], transfer) } satisfies PackedSet;
    return new Set([...value].map((v) => pack(v, transfer)));
  }
  if (!isPlainObject(value)) return value;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value)) Object.defineProperty(out, key, { value: pack(value[key], transfer), writable: true, enumerable: true, configurable: true });
  return isMarked(value) ? ({ [PACKED]: "o", value: out } satisfies PackedObject) : out;
}

/** The buffers of the typed arrays in a value (objects, arrays, maps, sets), each once; shared buffers left out. */
export function buffersOf(value: unknown, out = new Set<ArrayBuffer>(), seen = new Set<object>()): Set<ArrayBuffer> {
  if (value === null || typeof value !== "object" || seen.has(value)) return out;
  seen.add(value);
  if (ArrayBuffer.isView(value)) {
    if (!(value.buffer instanceof SharedArrayBuffer)) out.add(value.buffer as ArrayBuffer);
    return out;
  }
  if (Array.isArray(value)) for (const x of value) buffersOf(x, out, seen);
  else if (value instanceof Map) for (const [k, v] of value) buffersOf(k, out, seen), buffersOf(v, out, seen);
  else if (value instanceof Set) for (const v of value) buffersOf(v, out, seen);
  else for (const k of Object.keys(value)) buffersOf((value as Record<string, unknown>)[k], out, seen);
  return out;
}

function isMarked(v: unknown): boolean {
  return v !== null && typeof v === "object" && !Array.isArray(v) && Object.prototype.hasOwnProperty.call(v, PACKED);
}

/** The value `pack` was given, made again in steps: yields every `UNPACK_STEP` strings, numbers or entries. */
export function* unpackSteps(value: unknown): Generator<void, unknown, undefined> {
  const counter = { made: 0 };
  return yield* unpackValue(value, counter);
}

/** `unpackSteps` at once (tests, small parcels). */
export function unpack(value: unknown): unknown {
  const steps = unpackSteps(value);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

function* unpackValue(value: unknown, counter: { made: number }): Generator<void, unknown, undefined> {
  if (value === null || typeof value !== "object" || ArrayBuffer.isView(value)) return value;
  if (++counter.made % UNPACK_STEP === 0) yield;
  if (Array.isArray(value)) {
    const out = new Array<unknown>(value.length);
    for (let i = 0; i < value.length; i++) {
      // Holes stay holes: `new Array(n)` has them where nothing is set.
      if (!(i in value)) continue;
      const x: unknown = value[i];
      // Primitives as they are, without a step of their own (lists of short lists, like the children of the districts).
      if (x === null || typeof x !== "object") out[i] = x;
      else out[i] = yield* unpackValue(x, counter);
    }
    counter.made += value.length;
    return out;
  }
  if (value instanceof Map) {
    const out = new Map<unknown, unknown>();
    for (const [k, v] of value) out.set(yield* unpackValue(k, counter), yield* unpackValue(v, counter));
    return out;
  }
  if (value instanceof Set) {
    const out = new Set<unknown>();
    for (const v of value) out.add(yield* unpackValue(v, counter));
    return out;
  }
  if (isMarked(value)) {
    const p = value as PackedStrings | PackedNumbers | PackedMap | PackedSet | PackedObject;
    switch (p[PACKED]) {
      case "s": {
        const out = new Array<string>(p.ends.length);
        let at = 0;
        for (let i = 0; i < p.ends.length; i++) {
          out[i] = p.text.slice(at, (at = p.ends[i]!));
          if (++counter.made % UNPACK_STEP === 0) yield;
        }
        return out;
      }
      case "n": {
        const out = new Array<number>(p.values.length);
        for (let i = 0; i < p.values.length; i++) {
          out[i] = p.values[i]!;
          if (++counter.made % UNPACK_STEP === 0) yield;
        }
        return out;
      }
      case "m": {
        const keys = (yield* unpackValue(p.keys, counter)) as unknown[];
        const values = (yield* unpackValue(p.values, counter)) as unknown[];
        const out = new Map<unknown, unknown>();
        for (let i = 0; i < keys.length; i++) {
          out.set(keys[i], values[i]);
          if (++counter.made % UNPACK_STEP === 0) yield;
        }
        return out;
      }
      case "t": {
        const values = (yield* unpackValue(p.values, counter)) as unknown[];
        const out = new Set<unknown>();
        for (let i = 0; i < values.length; i++) {
          out.add(values[i]);
          if (++counter.made % UNPACK_STEP === 0) yield;
        }
        return out;
      }
      case "o":
        return yield* unpackObject(p.value as Record<string, unknown>, counter);
    }
  }
  return yield* unpackObject(value as Record<string, unknown>, counter);
}

function* unpackObject(source: Record<string, unknown>, counter: { made: number }): Generator<void, unknown, undefined> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(source)) Object.defineProperty(out, key, { value: yield* unpackValue(source[key], counter), writable: true, enumerable: true, configurable: true });
  return out;
}
