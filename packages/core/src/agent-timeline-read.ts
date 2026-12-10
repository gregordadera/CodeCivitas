/**
 * Reading the agent's timeline: the event lines AICB and an agent hook write next to the footprints.
 *
 * In the folder `AICB_FOOTPRINT_DIR` names, an AICB that writes events (0.5.600.1 or later) adds per process
 * `<stem>.events.ndjson` (the stem of its footprint file, `<pid>-<yyyyMMddTHHmmssZ>`), and its trace hook adds per agent
 * session `agent-<harness>-<sessionKey>.events.ndjson`. Both are continued from 5 MiB on with `-<n>` before
 * `.events.ndjson`. One JSON object per line, never null, a field without a value left out:
 *
 *   {"ev":1,"t":"…Z","kind":"start"|"end","source":"aicb"|"agent","call"?:"…","tool":"…","ok"?:bool,"ms"?:N, …}
 *
 * `source: "aicb"` adds session, pid, client?, solution?, revision?, asked, symbols?, symbolsTotal?, found?;
 * `source: "agent"` adds harness, agentSession, subagent?, cwd?, paths?, detail?. A `start` and its `end` share `call`.
 * An agent writer also writes `{ev:1, t, kind: "turn-end", source: "agent", harness, agentSession, subagent?, cwd?}`
 * when the agent (or a named subagent) finished its turn. A line of another `kind` is skipped.
 *
 * The footprint reader (`agent-trail-read.ts`) never sees these files: their names do not end in `.jsonl`. This module
 * only reads; it never throws on what it reads and never touches the file system (a server feeds it the bytes).
 */

// Available in browsers and Node; declared here because core uses no DOM or Node typings.
interface Utf8Decoder {
  decode(input?: Uint8Array, options?: { stream?: boolean }): string;
}
declare const TextDecoder: new (label?: string) => Utf8Decoder;

/** The only event line version this reader knows (`ev`). Lines of another version are counted, not read. */
export const TIMELINE_LINE_VERSION = 1;

/** The end of every event file's name. */
export const TIMELINE_FILE_SUFFIX = ".events.ndjson";

/** Longer lines are counted as broken without being parsed. */
export const TIMELINE_LINE_MAX_CHARS = 256 * 1024;

interface TimelineLineBase {
  ev: 1;
  /** The time as written (ISO 8601): when the call began (`start`) or ended (`end`). */
  t: string;
  /** `t` in milliseconds since the epoch. */
  time: number;
  kind: "start" | "end";
  /** Pairs a start with its end; unique within its file. Absent where the harness gave no id. */
  call?: string;
  tool: string;
  /** On an end: the call succeeded. */
  ok?: boolean;
  /** On an end: the duration in ms, as the writer measured it. */
  ms?: number;
}

/** A call of an aicb tool, written by the AICB server. */
export interface AicbTimelineLine extends TimelineLineBase {
  source: "aicb";
  /** The same tag the process's footprint lines carry. */
  session: string;
  pid?: number;
  /** The MCP client's name ("claude-code", "codex-mcp-client" …). */
  client?: string;
  solution?: string;
  revision?: string;
  /** The names asked. */
  asked: string[];
  /** Model IDs (at most 32). On a start only when the session was loaded before the call. */
  symbols?: string[];
  symbolsTotal?: number;
  found?: number;
}

/** A tool call of the agent itself (Read, Grep, Edit, Bash …), written by the harness hook. */
export interface AgentTimelineLine extends TimelineLineBase {
  source: "agent";
  /** "claude-code". */
  harness: string;
  /** The harness's own session id. */
  agentSession: string;
  /** The harness's id of the subagent that made the call. */
  subagent?: string;
  /** The agent's working directory, `/` separators. */
  cwd?: string;
  /** Absolute paths, `/` separators: the file read or changed, the folder searched. */
  paths?: string[];
  /** At most 200 characters: a pattern, a description, a URL. */
  detail?: string;
}

/** The agent (or one of its subagents) finished its turn: its starts up to now without an end did not run to completion. */
export interface AgentTurnEndLine {
  ev: 1;
  t: string;
  time: number;
  kind: "turn-end";
  source: "agent";
  harness: string;
  agentSession: string;
  /** The subagent whose turn ended; absent for the main agent. */
  subagent?: string;
  cwd?: string;
}

/** A line of a call: a start or an end. */
export type TimelineCallLine = AicbTimelineLine | AgentTimelineLine;
export type TimelineLine = TimelineCallLine | AgentTurnEndLine;

export type TimelineBrokenReason = "json" | "notObject" | "field" | "tooLong";

export type TimelineLineResult =
  | { kind: "line"; line: TimelineLine }
  | { kind: "blank" }
  | { kind: "version"; v: string }
  | { kind: "broken"; reason: TimelineBrokenReason };

const isCount = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0;
const isText = (x: unknown): x is string => typeof x === "string" && x.length > 0;
const isStringArray = (x: unknown): x is string[] => Array.isArray(x) && x.every((s) => typeof s === "string");
const optionalText = (x: unknown): boolean => x === undefined || isText(x);

/** Checks one line of an event file. Never throws. */
export function readTimelineLine(text: string): TimelineLineResult {
  if (text.length > TIMELINE_LINE_MAX_CHARS) return { kind: "broken", reason: "tooLong" };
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
  if (o.ev !== TIMELINE_LINE_VERSION) {
    // Cut, as every key of the counts: a foreign line cannot make one large.
    if (typeof o.ev === "number" || typeof o.ev === "string") return { kind: "version", v: String(o.ev).slice(0, 40) };
    return { kind: "broken", reason: "field" };
  }
  const time = typeof o.t === "string" ? Date.parse(o.t) : NaN;
  if (!Number.isFinite(time) || typeof o.kind !== "string") return { kind: "broken", reason: "field" };
  if (o.kind === "turn-end" && o.source === "agent") {
    if (!isText(o.harness) || !isText(o.agentSession) || !optionalText(o.subagent) || !optionalText(o.cwd)) return { kind: "broken", reason: "field" };
    const line: AgentTurnEndLine = { ev: 1, t: o.t as string, time, kind: "turn-end", source: "agent", harness: o.harness, agentSession: o.agentSession };
    if (o.subagent !== undefined) line.subagent = o.subagent as string;
    if (o.cwd !== undefined) line.cwd = o.cwd as string;
    return { kind: "line", line };
  }
  // A kind this reader does not know: a later writer's, skipped.
  if (o.kind !== "start" && o.kind !== "end") return { kind: "version", v: `kind:${o.kind.slice(0, 40)}` };
  if (!isText(o.tool) || !optionalText(o.call)) return { kind: "broken", reason: "field" };
  const base: TimelineLineBase = { ev: 1, t: o.t as string, time, kind: o.kind, tool: o.tool };
  if (o.call !== undefined) base.call = o.call as string;
  // Fields of an end: a value of another shape is left out, never a reason to drop the line.
  if (typeof o.ok === "boolean") base.ok = o.ok;
  if (typeof o.ms === "number" && Number.isFinite(o.ms) && o.ms >= 0) base.ms = Math.round(o.ms);
  if (o.source === "aicb") {
    if (!isText(o.session) || !optionalText(o.client) || !optionalText(o.solution) || !optionalText(o.revision)) return { kind: "broken", reason: "field" };
    if (o.asked !== undefined && !isStringArray(o.asked)) return { kind: "broken", reason: "field" };
    if (o.symbols !== undefined && !isStringArray(o.symbols)) return { kind: "broken", reason: "field" };
    const line: AicbTimelineLine = { ...base, source: "aicb", session: o.session, asked: (o.asked as string[] | undefined) ?? [] };
    if (isCount(o.pid)) line.pid = o.pid;
    if (o.client !== undefined) line.client = o.client as string;
    if (o.solution !== undefined) line.solution = o.solution as string;
    if (o.revision !== undefined) line.revision = o.revision as string;
    if (o.symbols !== undefined) line.symbols = (o.symbols as string[]).filter((s) => s !== "");
    if (isCount(o.symbolsTotal)) line.symbolsTotal = o.symbolsTotal;
    if (isCount(o.found)) line.found = o.found;
    return { kind: "line", line };
  }
  if (o.source === "agent") {
    if (!isText(o.harness) || !isText(o.agentSession) || !optionalText(o.subagent) || !optionalText(o.cwd) || !optionalText(o.detail)) return { kind: "broken", reason: "field" };
    if (o.paths !== undefined && !isStringArray(o.paths)) return { kind: "broken", reason: "field" };
    const line: AgentTimelineLine = { ...base, source: "agent", harness: o.harness, agentSession: o.agentSession };
    if (o.subagent !== undefined) line.subagent = o.subagent as string;
    if (o.cwd !== undefined) line.cwd = o.cwd as string;
    if (o.paths !== undefined) {
      const paths = (o.paths as string[]).filter((p) => p !== "");
      if (paths.length > 0) line.paths = paths;
    }
    if (o.detail !== undefined) line.detail = o.detail as string;
    return { kind: "line", line };
  }
  // A source this reader does not know: a later writer's, not a broken line.
  return { kind: "version", v: `source:${typeof o.source === "string" ? o.source.slice(0, 40) : "?"}` };
}

/** An event file's name, read. */
export type TimelineFileName =
  | {
      /** Written by an AICB server: `<pid>-<yyyyMMddTHHmmssZ>[-<n>].events.ndjson`. */
      kind: "aicb";
      /** The stem of the process's footprint file. */
      stem: string;
      pid: number;
      /** Start of the process, ms since the epoch. */
      started: number;
      part: number;
    }
  | {
      /** Any other event file (an agent hook's): its track comes from its lines, not from its name. */
      kind: "other";
    };

const AICB_NAME = /^(\d+)-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z(?:-(\d+))?\.events\.ndjson$/;
/** Names a writer may give: no folder, no control characters, a bounded length. */
const SAFE_NAME = /^[A-Za-z0-9_.-]{1,200}$/;

/** Reads an event file's name (the name only); null for any other file. */
export function readTimelineFileName(name: string): TimelineFileName | null {
  const base = name.replace(/^.*[\\/]/, "");
  if (!base.endsWith(TIMELINE_FILE_SUFFIX) || base === TIMELINE_FILE_SUFFIX || !SAFE_NAME.test(base)) return null;
  const m = AICB_NAME.exec(base);
  if (!m) return { kind: "other" };
  const started = Date.UTC(+m[2]!, +m[3]! - 1, +m[4]!, +m[5]!, +m[6]!, +m[7]!);
  if (!Number.isFinite(started)) return { kind: "other" };
  return { kind: "aicb", stem: `${m[1]}-${m[2]}${m[3]}${m[4]}T${m[5]}${m[6]}${m[7]}Z`, pid: +m[1]!, started, part: m[8] ? +m[8] : 0 };
}

/** Event files in a stable order: by name (AICB stems start with the process ID, then its start). */
export function sortTimelineFiles(names: readonly string[]): string[] {
  return names.filter((n) => readTimelineFileName(n) !== null).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** A line read from a file, with the track it belongs to. */
export interface TimelineReadLine {
  line: TimelineLine;
  /**
   * The writer's track: for AICB the stem of its file (a file and its continuations are one track, and the footprint
   * file of the same stem is the same process); for an agent `agent:<harness>|<agentSession>`, from the line itself
   * (an agent file's name cannot be told from its continuation: a session key may end in `-<digits>`).
   */
  track: string;
  file: string;
}

export interface TimelineReadCounts {
  lines: number;
  broken: number;
  /** Lines of a version (or a source) this reader does not know. */
  versions: Record<string, number>;
  skippedFiles: number;
}

interface FileState {
  name: TimelineFileName;
  decoder: Utf8Decoder;
  pending: string;
  dropping: boolean;
}

/** The track of an agent line. */
export const agentTimelineTrack = (line: Pick<AgentTimelineLine | AgentTurnEndLine, "harness" | "agentSession">): string => `agent:${line.harness}|${line.agentSession}`;

/**
 * Reads the event files of a folder as they grow: the server passes the bytes a file gained; an unfinished last line
 * waits for its line break, UTF-8 is decoded across pieces. A file that is finished (deleted) reads its tail once more.
 */
export class TimelineReader {
  private readonly files = new Map<string, FileState>();
  readonly counts: TimelineReadCounts = { lines: 0, broken: 0, versions: {}, skippedFiles: 0 };

  read(file: string, chunk: Uint8Array | string): TimelineReadLine[] {
    const state = this.state(file);
    if (!state) return [];
    const out: TimelineReadLine[] = [];
    this.take(file, state, typeof chunk === "string" ? chunk : state.decoder.decode(chunk, { stream: true }), out);
    return out;
  }

  /** The file is finished: an unfinished tail is read once more (a writer may end without a line break). */
  finish(file: string): TimelineReadLine[] {
    const state = this.files.get(file);
    if (!state) return [];
    const out: TimelineReadLine[] = [];
    const rest = state.decoder.decode();
    if (rest) this.take(file, state, rest, out);
    if (state.pending.trim() !== "" && !state.dropping) this.one(file, state, state.pending, out);
    state.pending = "";
    return out;
  }

  forget(file: string): void {
    this.files.delete(file);
  }

  private state(file: string): FileState | null {
    let state = this.files.get(file);
    if (state) return state;
    const name = readTimelineFileName(file);
    if (!name) {
      this.counts.skippedFiles++;
      return null;
    }
    state = { name, decoder: new TextDecoder("utf-8"), pending: "", dropping: false };
    this.files.set(file, state);
    return state;
  }

  private take(file: string, state: FileState, text: string, out: TimelineReadLine[]): void {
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
    if (start < text.length && !state.dropping) {
      state.pending += text.slice(start);
      if (state.pending.length > TIMELINE_LINE_MAX_CHARS) {
        this.counts.broken++;
        state.pending = "";
        state.dropping = true;
      }
    }
  }

  private one(file: string, state: FileState, text: string, out: TimelineReadLine[]): void {
    const r = readTimelineLine(text.endsWith("\r") ? text.slice(0, -1) : text);
    if (r.kind === "line") {
      const line = r.line;
      // An AICB line belongs to its file's stem; a line of the other writer in such a file still to its own track.
      const track = line.source === "agent" ? agentTimelineTrack(line) : state.name.kind === "aicb" ? state.name.stem : `aicb:${line.session}|${line.pid ?? ""}`;
      this.counts.lines++;
      out.push({ line, track, file });
    } else if (r.kind === "broken") this.counts.broken++;
    else if (r.kind === "version") this.counts.versions[r.v] = (this.counts.versions[r.v] ?? 0) + 1;
  }
}
