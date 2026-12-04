/**
 * Reading a large JSON text in steps. `JSON.parse` of a model of 100,000 types blocks the thread
 * for about half a second; the server reads such a model in the main thread while the model worker lays out its city,
 * and neither the windows nor the agent may wait that long for an answer. `jsonSteps` gives the same value as
 * `JSON.parse` of the whole text, in steps that each parse a piece of a few hundred kilobytes.
 *
 * How: a scan over the bytes finds where the members of an object and the elements of an array begin and end (strings
 * are skipped with `indexOf` of the quote, so the scan reads most bytes natively). A value that ends within
 * `JSON_PIECE_BYTES` is parsed whole by `JSON.parse`, which also checks it; consecutive small elements of an array are
 * parsed together; a larger value is split the same way, one level down. No scan reads more than a piece ahead, so no
 * step costs more than a piece. Pieces start and end at ASCII characters of the JSON structure, so decoding a piece gives
 * the same text as decoding the whole. Objects are assembled as `JSON.parse` would: keys in the order they first
 * appear, a later duplicate wins, `__proto__` is an own key. Invalid JSON throws (not always with the message of
 * `JSON.parse`: a caller that needs that message parses the text whole, as the model worker does).
 */

/** A value spanning more bytes than this is split into its members or elements. */
export const JSON_PIECE_BYTES = 256 * 1024;

/**
 * Up to this many bytes `jsonOfBytes` parses a text whole: faster (RavenDB, 297 MB: 1.1 s whole,
 * 1.7 s in pieces), and the string beside the value costs little. A larger text is read in pieces: V8 holds at most
 * 2^29 - 24 characters in one string (about 537 MB of text), and below that the string would be held, a few hundred
 * megabytes, while the value is built.
 */
export const JSON_WHOLE_BYTES = 64 * 1024 * 1024;

/**
 * The value of the JSON text in `bytes` (UTF-8) at once, for a thread that may block (the model worker, a command):
 * `JSON.parse` of the text up to `JSON_WHOLE_BYTES`, else `jsonSteps` run to its end, so never one string beyond.
 */
export function jsonOfBytes(bytes: Uint8Array): unknown {
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (buffer.byteLength <= JSON_WHOLE_BYTES) return JSON.parse(buffer.toString("utf8"));
  const steps = jsonSteps(buffer);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const OPEN_ARRAY = 0x5b;
const CLOSE_ARRAY = 0x5d;
const OPEN_OBJECT = 0x7b;
const CLOSE_OBJECT = 0x7d;
const COMMA = 0x2c;
const COLON = 0x3a;

function isSpace(c: number | undefined): boolean {
  return c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09;
}

function isOpen(c: number | undefined): boolean {
  return c === OPEN_ARRAY || c === OPEN_OBJECT;
}

class Scan {
  /** Bytes read (scanned or parsed) since the last yield. */
  done = 0;
  readonly end: number;

  constructor(
    readonly bytes: Buffer,
    readonly pieceBytes: number,
  ) {
    this.end = bytes.length;
  }

  skipSpace(i: number): number {
    const b = this.bytes;
    while (i < this.end && isSpace(b[i])) i++;
    return i;
  }

  /** The index after the string that starts at `i` (its opening quote). */
  endOfString(i: number): number {
    const b = this.bytes;
    let from = i + 1;
    for (;;) {
      const q = b.indexOf(QUOTE, from);
      if (q < 0) throw new SyntaxError(`Unterminated string in JSON at position ${i}`);
      let k = q - 1;
      while (k > i && b[k] === BACKSLASH) k--;
      // An even number of backslashes before the quote: it ends the string.
      if ((q - 1 - k) % 2 === 0) return q + 1;
      from = q + 1;
    }
  }

  /** The index after a number or literal that starts at `i`: up to the next character of the structure or space. */
  endOfScalar(i: number): number {
    const b = this.bytes;
    let j = i;
    while (j < this.end) {
      const x = b[j];
      if (x === COMMA || x === CLOSE_ARRAY || x === CLOSE_OBJECT || x === COLON || isSpace(x)) break;
      j++;
    }
    if (j === i) throw new SyntaxError(`Unexpected token in JSON at position ${i}`);
    return j;
  }

  /**
   * The index after the array or object that starts at `i` if it ends within `pieceBytes`, else -1. Brackets are only
   * counted: whether they match is for `JSON.parse` of the piece to say.
   */
  endWithin(i: number): number {
    const b = this.bytes;
    const limit = Math.min(this.end, i + this.pieceBytes);
    let depth = 0;
    let j = i;
    while (j < limit) {
      const x = b[j];
      if (x === QUOTE) {
        j = this.endOfString(j);
        continue;
      }
      if (x === OPEN_ARRAY || x === OPEN_OBJECT) depth++;
      else if (x === CLOSE_ARRAY || x === CLOSE_OBJECT) {
        depth--;
        if (depth === 0) return j + 1;
      }
      j++;
    }
    if (limit === this.end && limit < i + this.pieceBytes) throw new SyntaxError("Unexpected end of JSON input");
    // Looked at, though not parsed: counts for the step, so that a value nested deeper than a piece (each level looks
    // ahead again) still yields.
    this.done += j - i;
    return -1;
  }

  /** The end of the value at `i` when it is small (a scalar, a string, or a container within a piece), else -1. */
  endOfSmall(i: number): number {
    const c = this.bytes[i];
    if (c === QUOTE) return this.endOfString(i);
    if (isOpen(c)) return this.endWithin(i);
    return this.endOfScalar(i);
  }

  parse(start: number, end: number, wrap = false): unknown {
    const text = this.bytes.toString("utf8", start, end);
    this.done += end - start;
    const whole = wrap ? `[${text}]` : text;
    try {
      return JSON.parse(whole);
    } catch (e) {
      // Where in the whole text, not in the piece: the reader of a large file tells the line.
      if (!(e instanceof SyntaxError)) throw e;
      const offset = offsetIn(whole, e.message);
      if (offset === null) throw e;
      throw new SyntaxError(`${e.message.replace(/( in JSON)? at position \d+.*$|, (\.\.\.)?"[\s\S]*$/, "")} in JSON at position ${start + Math.max(0, offset - (wrap ? 1 : 0))}`);
    }
  }

  /** True once enough was read for one step; counts again from there. */
  due(): boolean {
    if (this.done < this.pieceBytes) return false;
    this.done = 0;
    return true;
  }
}

/**
 * Where in `text` the error of `JSON.parse` lies: the position it names, or the place of the text it cites ("Unexpected
 * token 'x', ..."…"... is not valid JSON": V8 cites from 10 characters before the error on); null when it says neither.
 */
function offsetIn(text: string, message: string): number | null {
  const position = /at position (\d+)/.exec(message);
  if (position) return Number(position[1]);
  const cited = /^Unexpected token '([\s\S])', (\.\.\.)?"([\s\S]*?)"(?:\.\.\.)? is not valid JSON$/.exec(message);
  if (!cited || cited[3]!.length === 0) return null;
  const k = text.indexOf(cited[3]!);
  if (k < 0) return null;
  if (cited[2] && text[k + 10] === cited[1]) return k + 10;
  return k + Math.max(0, cited[3]!.indexOf(cited[1]!, cited[3]!.length - cited[3]!.trimStart().length));
}

/** Defines an own enumerable key, as `JSON.parse` does (also for `__proto__`, which an assignment would not). */
function setOwn(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, { value, writable: true, enumerable: true, configurable: true });
}

/**
 * The value of the JSON text in `bytes` (UTF-8), as `JSON.parse(bytes.toString("utf8"))` gives it, in steps: the
 * generator yields after about every `pieceBytes` read and returns the value. Throws on invalid JSON.
 */
export function* jsonSteps(bytes: Buffer, pieceBytes = JSON_PIECE_BYTES): Generator<void, unknown, undefined> {
  const scan = new Scan(bytes, pieceBytes);
  const start = scan.skipSpace(0);
  if (start >= bytes.length) throw new SyntaxError("Unexpected end of JSON input");
  const [value, end] = yield* valueSteps(scan, start);
  // Only space may follow the value.
  if (scan.skipSpace(end) !== bytes.length) throw new SyntaxError(`Unexpected non-whitespace character after JSON at position ${end}`);
  return value;
}

/** The value at `i` and the index after it. `large`: the caller found already that it does not end within a piece. */
function* valueSteps(scan: Scan, i: number, large = false): Generator<void, [unknown, number], undefined> {
  const c = scan.bytes[i];
  if (!large) {
    const end = scan.endOfSmall(i);
    if (end >= 0) {
      const value = scan.parse(i, end);
      if (scan.due()) yield;
      return [value, end];
    }
  }
  // What was looked at to find that the value is larger than a piece counts too (`endWithin`).
  if (scan.due()) yield;
  if (c === OPEN_OBJECT) return yield* objectSteps(scan, i);
  if (c === OPEN_ARRAY) return yield* arraySteps(scan, i);
  throw new SyntaxError(`Unexpected token in JSON at position ${i}`);
}

function* objectSteps(scan: Scan, start: number): Generator<void, [unknown, number], undefined> {
  const b = scan.bytes;
  const out: Record<string, unknown> = {};
  let i = scan.skipSpace(start + 1);
  if (b[i] === CLOSE_OBJECT) return [out, i + 1];
  for (;;) {
    if (b[i] !== QUOTE) throw new SyntaxError(`Expected a key in JSON at position ${i}`);
    const keyEnd = scan.endOfString(i);
    const key = scan.parse(i, keyEnd);
    if (typeof key !== "string") throw new SyntaxError(`Expected a key in JSON at position ${i}`);
    i = scan.skipSpace(keyEnd);
    if (b[i] !== COLON) throw new SyntaxError(`Expected ':' in JSON at position ${i}`);
    i = scan.skipSpace(i + 1);
    if (i >= scan.end) throw new SyntaxError("Unexpected end of JSON input");
    const [value, valueEnd] = yield* valueSteps(scan, i);
    setOwn(out, key, value);
    i = scan.skipSpace(valueEnd);
    if (b[i] === COMMA) {
      i = scan.skipSpace(i + 1);
      continue;
    }
    if (b[i] === CLOSE_OBJECT) return [out, i + 1];
    throw new SyntaxError(`Expected ',' or '}' in JSON at position ${i}`);
  }
}

/** Where an object of an array ends and the next begins, in compact JSON as providers write it. */
const RUN_SEPARATOR = Buffer.from("},{");

/**
 * A run of the objects of an array from the one that starts at `i`, found without scanning them (the scan cost the
 * model worker a third more than `JSON.parse` of the whole text): the first `},{` a piece ahead is
 * taken as the end of an element and the text up to it parsed as the elements of an array. The guess is sound only
 * when `JSON.parse` takes that text: a cut inside a string leaves the string open, a cut inside an element leaves it
 * unclosed, and both are refused. Null when there is no such run: the guess was refused, or no separator lies within
 * two pieces (near the end of the array, a large element, JSON with space between its elements); the caller scans the
 * next two pieces then, as without guesses, and guesses again after them.
 */
function objectRun(scan: Scan, i: number): { values: unknown[]; end: number } | null {
  const from = i + scan.pieceBytes;
  const to = Math.min(scan.end, i + 2 * scan.pieceBytes);
  if (from >= to) return null;
  // The separator with the first key of this element (`},{"id":`): the elements of an array of a model begin with the
  // same key, an object nested in one seldom does, so the guess seldom cuts inside an element.
  const b = scan.bytes;
  let separator = RUN_SEPARATOR;
  if (b[i + 1] === QUOTE) {
    const keyEnd = b.indexOf(QUOTE, i + 2);
    if (keyEnd > 0 && keyEnd - i < 64 && b[keyEnd + 1] === COLON && b.subarray(i + 2, keyEnd).indexOf(BACKSLASH) < 0) separator = Buffer.concat([RUN_SEPARATOR.subarray(0, 2), b.subarray(i, keyEnd + 2)]);
  }
  // Within the window only: a search to the end of the file for every element would cost the square of its length.
  const at = b.subarray(from, to).indexOf(separator);
  if (at < 0) return null;
  const end = from + at + 1;
  scan.done += end - i;
  try {
    const values = JSON.parse(`[${scan.bytes.toString("utf8", i, end)}]`) as unknown[];
    return { values, end };
  } catch {
    return null;
  }
}

function* arraySteps(scan: Scan, start: number): Generator<void, [unknown, number], undefined> {
  const b = scan.bytes;
  const out: unknown[] = [];
  let i = scan.skipSpace(start + 1);
  if (b[i] === CLOSE_ARRAY) return [out, i + 1];
  // Small elements are parsed in runs of up to a piece: the text from the first to the last of them, commas and space
  // included, parsed as one array.
  let runStart = -1;
  let runEnd = -1;
  function* flush(): Generator<void, void, undefined> {
    if (runStart < 0) return;
    const part = scan.parse(runStart, runEnd, true) as unknown[];
    for (let k = 0; k < part.length; k++) out.push(part[k]);
    runStart = runEnd = -1;
    if (scan.due()) yield;
  }
  // Runs of objects found without scanning each one (`objectRun`); where none is found, two pieces are scanned first.
  let guessFrom = start;
  for (;;) {
    if (i >= scan.end) throw new SyntaxError("Unexpected end of JSON input");
    if (i >= guessFrom && b[i] === OPEN_OBJECT) {
      // The elements scanned since the last guess go first.
      yield* flush();
      const run = objectRun(scan, i);
      if (run === null) guessFrom = i + 2 * scan.pieceBytes;
      else {
        for (let k = 0; k < run.values.length; k++) out.push(run.values[k]);
        if (scan.due()) yield;
        // The comma after the run: the next object follows.
        i = run.end + 1;
        continue;
      }
    }
    const end = scan.endOfSmall(i);
    let next: number;
    if (end < 0) {
      // An element larger than a piece is split as well.
      yield* flush();
      const [value, valueEnd] = yield* valueSteps(scan, i, true);
      out.push(value);
      next = valueEnd;
    } else {
      if (runStart >= 0 && end - runStart > scan.pieceBytes) yield* flush();
      if (runStart < 0) runStart = i;
      runEnd = end;
      next = end;
    }
    i = scan.skipSpace(next);
    if (b[i] === COMMA) {
      i = scan.skipSpace(i + 1);
      // A trailing comma is invalid JSON.
      if (b[i] === CLOSE_ARRAY) throw new SyntaxError(`Unexpected token ']' in JSON at position ${i}`);
      continue;
    }
    if (b[i] === CLOSE_ARRAY) {
      yield* flush();
      return [out, i + 1];
    }
    throw new SyntaxError(`Expected ',' or ']' in JSON at position ${i}`);
  }
}
