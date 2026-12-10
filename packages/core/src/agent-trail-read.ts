/**
 * Reading the agent's trail: the footprint lines a provider writes while an agent calls its tools.
 *
 * AICB (0.5.530.218) writes them when `AICB_FOOTPRINT_DIR` names a folder: one file per AICB process,
 * `<pid>-<yyyyMMddTHHmmssZ>.jsonl`, continued from 5 MB on in `<stem>-1.jsonl`, `<stem>-2.jsonl` and so on. One JSON
 * object per line, version 1, never null:
 *
 *   {"v":1,"t":"…Z","session":"16 hex","client"?:"…","solution"?:"…","revision"?:"…","tool":"…",
 *    "symbols":["t:…","m:…"],"symbolsTotal"?:N,"asked":["…"],"ok":true}
 *
 * `symbols` are model IDs (at most 32; `symbolsTotal` counts all when there were more), `asked` the names the agent
 * passed, `client` the MCP client name, `solution` and `revision` only when the call named a session AICB holds.
 *
 * This module only reads: one line (`readTrailLine`), and the growing files of a folder piece by piece
 * (`TrailReader`). It never throws on what it reads and never touches the file system; a server feeds it the bytes.
 * The word "footprint" is taken by the layout (the ground area of a building), hence "trail".
 */

// Available in browsers and Node; declared here because core uses no DOM or Node typings.
interface Utf8Decoder {
  decode(input?: Uint8Array, options?: { stream?: boolean }): string;
}
declare const TextDecoder: new (label?: string) => Utf8Decoder;

/** The only line version this reader knows. Lines of another version are counted, not read. */
export const TRAIL_LINE_VERSION = 1;

/** Longer lines are counted as broken without being parsed (32 IDs of a few hundred characters stay far below). */
export const TRAIL_LINE_MAX_CHARS = 256 * 1024;

/** One footprint line, checked. Fields the reader does not know are kept in `extra`. */
export interface TrailLine {
  v: 1;
  /** The time as written (ISO 8601). */
  t: string;
  /** `t` in milliseconds since the epoch. */
  time: number;
  /** The provider process's own session tag (16 hex digits in AICB): one per process, not the solution session. */
  session: string;
  /** The MCP client's name (e.g. "claude-code", "codex-mcp-client", "opencode"); absent when the client gave none. */
  client?: string;
  /** The solution of the session the call named, as the provider writes it; absent when the call named none. */
  solution?: string;
  /** Revision of that session's analysed state. */
  revision?: string;
  tool: string;
  /** Model IDs of the symbols the call was about. */
  symbols: string[];
  /** All symbols of the call, when more than `symbols` lists. */
  symbolsTotal?: number;
  /** The names the agent passed. */
  asked: string[];
  ok: boolean;
  /**
   * How many of `asked` the read snapshot has (AICB 0.5.530.222): 0 is "asked, not there". Absent where no snapshot was
   * read, and from an older writer. `ok` stays the outcome of the call.
   */
  found?: number;
  /** The writing process (AICB 0.5.530.222). */
  pid?: number;
  /** Fields of a later writer this reader does not know, as written. */
  extra?: Record<string, unknown>;
}

/** What one line of text was. */
export type TrailLineResult =
  | { kind: "line"; line: TrailLine }
  | { kind: "blank" }
  | { kind: "version"; v: string }
  | { kind: "broken"; reason: TrailBrokenReason };

export type TrailBrokenReason = "json" | "notObject" | "field" | "tooLong";

const KNOWN_FIELDS = new Set(["v", "t", "session", "client", "solution", "revision", "tool", "symbols", "symbolsTotal", "asked", "ok", "found", "pid"]);
const isCount = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0;

const isStringArray = (x: unknown): x is string[] => Array.isArray(x) && x.every((s) => typeof s === "string");
const optionalString = (x: unknown): boolean => x === undefined || (typeof x === "string" && x.length > 0);

/** Checks one line of a trail file. Never throws. */
export function readTrailLine(text: string): TrailLineResult {
  if (text.length > TRAIL_LINE_MAX_CHARS) return { kind: "broken", reason: "tooLong" };
  const trimmed = text.trim();
  if (trimmed === "") return { kind: "blank" };
  let raw: unknown;
  try {
    raw = JSON.parse(trimmed);
  } catch {
    return { kind: "broken", reason: "json" };
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { kind: "broken", reason: "notObject" };
  const o = raw as Record<string, unknown>;
  if (o.v !== TRAIL_LINE_VERSION) {
    // A later version may change the meaning of any field: counted by its version, never half read.
    // Cut: a foreign line cannot make a key of the counts large.
    if (typeof o.v === "number" || typeof o.v === "string") return { kind: "version", v: String(o.v).slice(0, 40) };
    return { kind: "broken", reason: "field" };
  }
  const time = typeof o.t === "string" ? Date.parse(o.t) : NaN;
  if (
    !Number.isFinite(time) ||
    typeof o.session !== "string" ||
    o.session === "" ||
    typeof o.tool !== "string" ||
    o.tool === "" ||
    !isStringArray(o.symbols) ||
    !isStringArray(o.asked) ||
    typeof o.ok !== "boolean" ||
    !optionalString(o.client) ||
    !optionalString(o.solution) ||
    !optionalString(o.revision) ||
    (o.symbolsTotal !== undefined && !(Number.isInteger(o.symbolsTotal) && (o.symbolsTotal as number) >= 0))
  ) {
    return { kind: "broken", reason: "field" };
  }
  const line: TrailLine = {
    v: 1,
    t: o.t as string,
    time,
    session: o.session,
    tool: o.tool,
    symbols: o.symbols.filter((s) => s !== ""),
    asked: o.asked,
    ok: o.ok,
  };
  if (o.client !== undefined) line.client = o.client as string;
  if (o.solution !== undefined) line.solution = o.solution as string;
  if (o.revision !== undefined) line.revision = o.revision as string;
  if (o.symbolsTotal !== undefined) line.symbolsTotal = o.symbolsTotal as number;
  // Later fields: a value of another shape is left out, never a reason to drop the line.
  if (isCount(o.found)) line.found = o.found;
  if (isCount(o.pid)) line.pid = o.pid;
  let extra: Record<string, unknown> | undefined;
  for (const key of Object.keys(o)) {
    if (KNOWN_FIELDS.has(key)) continue;
    (extra ??= {})[key] = o[key];
  }
  if (extra) line.extra = extra;
  return { kind: "line", line };
}

/** A trail file's name, read: `<pid>-<yyyyMMddTHHmmssZ>.jsonl`, or `<stem>-<n>.jsonl` for its continuation n. */
export interface TrailFileName {
  /** `<pid>-<stamp>`: the same for a file and its continuations, so it names one track. */
  stem: string;
  pid: number;
  /** Start of the process, ms since the epoch. */
  started: number;
  /** 0 for the first file, n for `-n`. */
  part: number;
}

const FILE_NAME = /^(\d+)-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z(?:-(\d+))?\.jsonl$/;

/** Reads a trail file's name (the name only, no folder); null for any other file. */
export function readTrailFileName(name: string): TrailFileName | null {
  const base = name.replace(/^.*[\\/]/, "");
  const m = FILE_NAME.exec(base);
  if (!m) return null;
  const started = Date.UTC(+m[2]!, +m[3]! - 1, +m[4]!, +m[5]!, +m[6]!, +m[7]!);
  if (!Number.isFinite(started)) return null;
  return { stem: `${m[1]}-${m[2]}${m[3]}${m[4]}T${m[5]}${m[6]}${m[7]}Z`, pid: +m[1]!, started, part: m[8] ? +m[8] : 0 };
}

/** Trail files in reading order: by start, then process, then part (a track's continuations after its first file). */
export function sortTrailFiles(names: readonly string[]): string[] {
  const read = names.map((name) => ({ name, f: readTrailFileName(name) })).filter((x): x is { name: string; f: TrailFileName } => x.f !== null);
  read.sort((a, b) => a.f.started - b.f.started || a.f.pid - b.f.pid || a.f.part - b.f.part || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return read.map((x) => x.name);
}

/** A line read from a file, with the track it belongs to. */
export interface TrailReadLine {
  line: TrailLine;
  /** The file's stem: a file and its continuations are one track. */
  track: string;
  file: string;
}

/** What the reader saw besides lines. */
export interface TrailReadCounts {
  lines: number;
  broken: number;
  /** Lines of a version this reader does not know, by version. */
  versions: Record<string, number>;
  /** Files whose name is not a trail file's: not read. */
  skippedFiles: number;
}

interface FileState {
  name: TrailFileName;
  decoder: Utf8Decoder;
  /** The text after the last line break: a line the writer has not finished yet. */
  pending: string;
  /** The pending text is longer than any line may be: skip up to the next line break. */
  dropping: boolean;
  done: boolean;
}

/**
 * Reads the files of a trail folder as they grow. The server reads the bytes a file gained since the last time and
 * passes them with the file's name; the reader keeps the unfinished last line until its line break arrives (a writer
 * appends a line in pieces), decodes UTF-8 across pieces, and treats `<stem>-1.jsonl` as the continuation of
 * `<stem>.jsonl`: once a later part shows up, the earlier part is finished and an unfinished tail in it is broken.
 */
export class TrailReader {
  private readonly files = new Map<string, FileState>();
  /** The highest part seen per track. */
  private readonly parts = new Map<string, number>();
  readonly counts: TrailReadCounts = { lines: 0, broken: 0, versions: {}, skippedFiles: 0 };

  /** Feeds bytes (or text) a file gained. Returns the lines that are complete now, in file order. */
  read(file: string, chunk: Uint8Array | string): TrailReadLine[] {
    const state = this.state(file);
    if (!state) return [];
    const out: TrailReadLine[] = [];
    // A later part of the track finishes the earlier ones.
    const highest = this.parts.get(state.name.stem) ?? -1;
    if (state.name.part > highest) {
      this.parts.set(state.name.stem, state.name.part);
      for (const [other, s] of this.files) {
        if (other !== file && s.name.stem === state.name.stem && s.name.part < state.name.part && !s.done) out.push(...this.close(other, s));
      }
    }
    const text = typeof chunk === "string" ? chunk : state.decoder.decode(chunk, { stream: true });
    this.take(file, state, text, out);
    return out;
  }

  /**
   * The file is finished (deleted, or the server knows the writer is gone): an unfinished tail is read once more
   * (a writer may end without a final line break) and counted as broken if it is not a line.
   */
  finish(file: string): TrailReadLine[] {
    const state = this.files.get(file);
    if (!state || state.done) return [];
    return this.close(file, state);
  }

  /** Forgets a file (it was replaced or truncated): the next bytes are read as a new file. */
  forget(file: string): void {
    this.files.delete(file);
  }

  private state(file: string): FileState | null {
    let state = this.files.get(file);
    if (state) return state;
    const name = readTrailFileName(file);
    if (!name) {
      this.counts.skippedFiles++;
      return null;
    }
    state = { name, decoder: new TextDecoder("utf-8"), pending: "", dropping: false, done: false };
    this.files.set(file, state);
    return state;
  }

  private close(file: string, state: FileState): TrailReadLine[] {
    const out: TrailReadLine[] = [];
    const rest = state.decoder.decode();
    if (rest) this.take(file, state, rest, out);
    if (state.pending.trim() !== "" && !state.dropping) this.one(file, state, state.pending, out);
    state.pending = "";
    state.done = true;
    return out;
  }

  private take(file: string, state: FileState, text: string, out: TrailReadLine[]): void {
    if (state.done) state.done = false; // more bytes after a finish: the writer is still there after all
    let start = 0;
    for (;;) {
      const nl = text.indexOf("\n", start);
      if (nl < 0) break;
      const piece = text.slice(start, nl);
      start = nl + 1;
      if (state.dropping) {
        state.dropping = false;
        state.pending = "";
        continue;
      }
      const whole = state.pending === "" ? piece : state.pending + piece;
      state.pending = "";
      this.one(file, state, whole, out);
    }
    if (start < text.length) {
      if (state.dropping) return;
      state.pending += text.slice(start);
      if (state.pending.length > TRAIL_LINE_MAX_CHARS) {
        // Never hold an endless line in memory: count it now and skip to its end.
        this.counts.broken++;
        state.pending = "";
        state.dropping = true;
      }
    }
  }

  private one(file: string, state: FileState, text: string, out: TrailReadLine[]): void {
    const r = readTrailLine(text.endsWith("\r") ? text.slice(0, -1) : text);
    if (r.kind === "line") {
      this.counts.lines++;
      out.push({ line: r.line, track: state.name.stem, file });
    } else if (r.kind === "broken") this.counts.broken++;
    else if (r.kind === "version") this.counts.versions[r.v] = (this.counts.versions[r.v] ?? 0) + 1;
  }
}
