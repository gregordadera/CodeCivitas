/**
 * The agent's timeline: what the agents did and read, one entry per tool call, in the order of time, and what runs now.
 * Lines come from `agent-timeline-read.ts` (event files) and, where a process writes no events, from the footprints
 * (`agent-trail-read.ts`). Pure: no clock (the caller passes `now`), no file system, no processes (the caller says
 * which run).
 *
 * Decisions:
 *
 * - **A start and its end are one entry**, paired by `call` within one writer's track (an AICB process, an agent
 *   session), never by order or time; without `call` the oldest open start of the same tool takes the end (and a
 *   start the oldest lone end). An end may come before its start (the hook writes both without waiting), and either
 *   alone is still an entry.
 * - **An agent start's time is approximate** (its hook runs apart from the end's): a pair begins at
 *   `min(start, end - ms)`, without `ms` at `min(start, end)`, so it never ends before it began.
 * - **States.** An end says done or failed. A start without an end runs while its AICB process runs (by its process ID;
 *   once seen gone, never again: Windows gives the ID to other processes), an agent's for at most `timelineRunningMs`
 *   of its tool (a quick tool 1 min, a command 10, a subagent 60); after that it is "without end": nobody wrote one,
 *   and nothing says why. An agent tool that was refused, blocked by a hook or cancelled gets no end at all, and that is common: so an agent's start without an end also stops running once the
 *   same agent (session and subagent) starts another call more than `TIMELINE_NEXT_CALL_MS` later. Tools of one
 *   message that run side by side start together; one that waits for another starts after it ended. Not so for a
 *   subagent (`Agent`, `Task`): it may work in the background while its agent goes on.
 * - **A turn end closes.** When the agent (or a subagent) finished its turn, its starts up to then without an end did
 *   not run to completion (refused or blocked): "refused" at once. That close is provisional: the call's own end, even
 *   one that lands after the turn end, replaces it. A main turn end never closes a subagent's start. An
 *   agent tool that failed without a duration was denied before it ran (auto mode): "refused" too, never "failed".
 * - **Footprints stand in** for an AICB process that writes no event file (an AICB older than 0.5.600.1): an entry per footprint, with
 *   its end time only, never a duration, never running. A process with an event file is read from its events alone.
 * - **Lanes.** Each AICB process (client and session, as its footprints) and each agent session is a writer. There is no
 *   id shared by an agent session and the AICB it started, so an agent session and an AICB process are put in one lane
 *   only when they belong to the same harness ("claude-code" in the client), their times overlap, and neither has
 *   another such partner. Two Claude windows at once stay two lanes each; nothing more is claimed.
 * - **Places.** An AICB call is placed as its footprint would be (`TrailPlacer`): its solution, else unique names. A
 *   path an agent read or changed is a building when the model has that file under the solution's folder (never by
 *   its name alone); else it is shown as a path.
 */

import type { Model } from "./model.js";
import type { TrailLine } from "./agent-trail-read.js";
import { TrailPlacer, trailAgentKey, trailAgentName } from "./agent-trail.js";
import type { AgentTimelineLine, AicbTimelineLine, TimelineLine } from "./agent-timeline-read.js";
import { isAbsolutePath, pathKey } from "./coverage.js";

// --- Limits ----------------------------------------------------------------------------------------------------------

/**
 * How long a start without an end of the agent's own tools counts as running: a command, another server's tool or an
 * unknown tool. Claude Code stops a command at 10 min.
 */
export const TIMELINE_AGENT_RUNNING_MS = 10 * 60_000;
/**
 * The same for a tool that is done in moments (Read, Grep, Edit …). A refused or blocked one gets no end, and the
 * agent's next call may be one of AICB's, which the hook does not write: it stops running after this.
 */
export const TIMELINE_QUICK_RUNNING_MS = 60_000;
/** The same for a tool of the web (WebFetch, WebSearch). */
export const TIMELINE_WEB_RUNNING_MS = 2 * 60_000;
/** The same for a subagent (`Agent`, `Task`): it may work for long. */
export const TIMELINE_SUBAGENT_RUNNING_MS = 60 * 60_000;
/** How far back the timeline reaches. */
export const TIMELINE_HORIZON_MS = 8 * 60 * 60_000;
/** Calls kept, the newest. */
export const TIMELINE_CALLS_KEPT = 20_000;
/** Calls left once over `TIMELINE_CALLS_KEPT`: the newest. */
export const TIMELINE_CALLS_TRIMMED = 18_000;
/** Entries a view gets, the newest (and every running one besides). */
export const TIMELINE_ENTRIES_SENT = 250;
/** A later call of the same agent this much after an open start: that start no longer runs. */
export const TIMELINE_NEXT_CALL_MS = 2_000;
/** Two writers' times overlap when they come this close. */
export const TIMELINE_LANE_SLACK_MS = 60_000;
/** AICB processes remembered as gone. */
const ENDED_KEPT = 1024;
/** Symbols and paths per entry. */
const IDS_SENT = 6;
const PATHS_SENT = 4;

const SUBAGENT_TOOLS = new Set(["agent", "task"]);
const QUICK_TOOLS = new Set(["read", "grep", "glob", "ls", "edit", "multiedit", "write", "notebookedit", "notebookread", "todowrite", "todoread", "skill"]);
const WEB_TOOLS = new Set(["webfetch", "websearch"]);

/** How long an agent tool without an end counts as running, by its kind. */
export function timelineRunningMs(tool: string): number {
  const t = tool.toLowerCase();
  if (SUBAGENT_TOOLS.has(t)) return TIMELINE_SUBAGENT_RUNNING_MS;
  if (QUICK_TOOLS.has(t)) return TIMELINE_QUICK_RUNNING_MS;
  if (WEB_TOOLS.has(t)) return TIMELINE_WEB_RUNNING_MS;
  return TIMELINE_AGENT_RUNNING_MS;
}

// --- Files to buildings ----------------------------------------------------------------------------------------------

/** A path as a view shows it, and the building that holds it when the model knows the file. */
export interface TimelinePath {
  /** Relative to the solution's folder (or the agent's working folder) where it lies under it; else as written. */
  text: string;
  /** The type of the file (its outermost, largest type), when the model has the file. */
  type?: string;
  /** Further types in that file. */
  types?: number;
}

/**
 * The source files of a model, by path: which types they hold. A path matches only exactly (relative to the solution's
 * folder, or absolute as the model names it): a file of the same name elsewhere is not this file.
 */
export class TimelineFiles {
  private readonly byKey = new Map<string, { id: string; size: number }[]>();
  readonly solutionDir: string | null;
  private readonly dirKey: string | null;

  constructor(model: Pick<Model, "types" | "source">) {
    const solution = model.source.filter ?? model.source.solution;
    const cut = Math.max(solution.lastIndexOf("/"), solution.lastIndexOf("\\"));
    this.solutionDir = cut > 0 && isAbsolutePath(solution) ? solution.slice(0, cut) : null;
    this.dirKey = this.solutionDir ? pathKey(this.solutionDir) : null;
    for (const t of model.types) {
      for (const s of t.files ?? []) {
        const key = this.keyOf(s.path);
        if (key === null) continue;
        const list = this.byKey.get(key);
        const entry = { id: t.id, size: s.end - s.start };
        if (!list) this.byKey.set(key, [entry]);
        else if (!list.some((x) => x.id === t.id)) list.push(entry);
      }
    }
    for (const list of this.byKey.values()) list.sort((a, b) => b.size - a.size || (a.id < b.id ? -1 : 1));
  }

  /** The key of a model path: absolute as it is, relative under the solution's folder. */
  private keyOf(path: string): string | null {
    if (isAbsolutePath(path)) return pathKey(path);
    return this.dirKey ? `${this.dirKey}/${pathKey(path).replace(/^\//, "")}` : null;
  }

  /** The types of a file, outermost first; empty when the model does not have that file. */
  typesOf(path: string): string[] {
    if (!isAbsolutePath(path)) return [];
    return (this.byKey.get(pathKey(path)) ?? []).map((x) => x.id);
  }

  /** A path for people: relative to the solution's folder or to `cwd` where it lies under one. */
  shortPath(path: string, cwd?: string): string {
    for (const dir of [this.solutionDir, cwd]) {
      if (!dir) continue;
      const d = dir.replace(/\\/g, "/").replace(/\/+$/, "");
      const p = path.replace(/\\/g, "/");
      if (p.toLowerCase().startsWith(`${d.toLowerCase()}/`)) return p.slice(d.length + 1) || p;
      if (p.toLowerCase() === d.toLowerCase()) return ".";
    }
    return path;
  }

  place(path: string, cwd?: string): TimelinePath {
    const types = this.typesOf(path);
    const out: TimelinePath = { text: this.shortPath(path, cwd) };
    if (types.length > 0) out.type = types[0]!;
    if (types.length > 1) out.types = types.length - 1;
    return out;
  }
}

// --- The timeline ----------------------------------------------------------------------------------------------------

export const TIMELINE_STATES = ["running", "done", "failed", "refused", "noEnd"] as const;
/**
 * running: no end yet and its writer is at work; refused: an agent tool that never ran to completion (an auto-mode
 * denial's end without `ms`, or a start its agent's turn end closed: refused or blocked); noEnd: no end, and its
 * writer is gone or it ran too long to tell.
 */
export type TimelineState = (typeof TIMELINE_STATES)[number];
export type TimelineSource = "aicb" | "agent";

/** One tool call. */
export interface TimelineEntry {
  /** Unique within a view, the same for a call across views. */
  id: string;
  /** The lane's key (`TimelineLane.key`). */
  lane: string;
  source: TimelineSource;
  tool: string;
  /** When it began (ms); absent when only its end is known. */
  start?: number;
  /** When it ended (ms); absent while it runs or when no end came. */
  end?: number;
  /** Its duration as the writer measured it. */
  ms?: number;
  state: TimelineState;
  /** Refused because its agent's turn ended without an end of it (refused or blocked); else denied with an end. */
  turnEnd?: true;
  /** From a footprint line: only the end is known, and only calls that named a symbol are there. */
  footprint?: true;
  /** The subagent of the harness that made the call. */
  subagent?: string;
  /** Model IDs (types, members) of the shown city the call was about, at most 6. */
  ids?: string[];
  /** Symbols beyond `ids`. */
  idsMore?: number;
  /** The names asked, when no symbol of the city is known for them. */
  asked?: string[];
  /** The provider says none of the asked names exists (`found: 0`). */
  notThere?: true;
  /** The call read an earlier state of the code (another revision). */
  earlier?: true;
  /** Files and folders an agent tool named. */
  paths?: TimelinePath[];
  /** Paths beyond `paths`. */
  pathsMore?: number;
  /** A pattern, a description, a URL (agent tools). */
  detail?: string;
}

/** One agent as the timeline shows it: one or more writers. */
export interface TimelineLane {
  key: string;
  /** "Claude", "Codex", "Claude #2"; "An agent" without a name. */
  label: string;
  /** The lane's agent gave no name. */
  unnamed?: true;
  /** The footprint agent key of its AICB process (`trailAgentKey`): the window gives it the colour of its footprints. */
  trailKey?: string;
  /** What writes into it. */
  sources: TimelineSource[];
  /** The first and the last time of its entries. */
  first: number;
  last: number;
}

export interface TimelineCounts {
  /** Calls kept. */
  calls: number;
  /** AICB calls of another solution, left out. */
  otherSolution: number;
}

/** What the timeline is made of: a window says what is missing and what would bring it. */
export interface TimelineHas {
  /** An AICB process wrote events. */
  aicbEvents: boolean;
  /** A harness hook wrote events. */
  agentEvents: boolean;
  /** Footprints stand in for a process without events. */
  footprints: boolean;
}

export interface TimelineView {
  /** The clock of the view. */
  at: number;
  horizonMs: number;
  lanes: TimelineLane[];
  /** Newest first, by start (else end). */
  entries: TimelineEntry[];
  /** Entries left out, the oldest. */
  more?: number;
  has: TimelineHas;
  counts: TimelineCounts;
}

interface Call {
  id: string;
  seq: number;
  writer: string;
  source: TimelineSource;
  tool: string;
  start?: AicbTimelineLine | AgentTimelineLine;
  end?: AicbTimelineLine | AgentTimelineLine;
  footprint?: TrailLine;
  /** The process that wrote it (AICB). */
  pid?: number;
  /** The file's stem (AICB). */
  track: string;
}

interface Writer {
  key: string;
  source: TimelineSource;
  /** The client (AICB) or harness (agent). */
  name?: string;
  /** Footprint agent key (AICB). */
  trailKey?: string;
}

/**
 * When a call began: its start; for an agent pair at most its end minus its duration (an agent start's time is
 * approximate, it may even come after its end).
 */
const startOf = (c: Call): number | undefined => {
  const start = c.start?.time;
  if (start === undefined || c.source !== "agent" || !c.end) return start;
  return Math.min(start, c.end.time - (c.end.ms ?? 0));
};
/** The time a call is sorted by: its start, else its end. */
const timeOf = (c: Call): number => startOf(c) ?? c.end?.time ?? c.footprint?.time ?? 0;
const lastOf = (c: Call): number => Math.max(c.start?.time ?? 0, c.end?.time ?? 0, c.footprint?.time ?? 0);

export interface TimelineViewOptions {
  /** Whether a process of this machine runs; unknown processes count as gone. */
  alive?: (pid: number) => boolean;
  /** The model shown: calls are placed in it. */
  placer?: TrailPlacer | null;
  files?: TimelineFiles | null;
  /** Entries at most (running ones come besides). */
  max?: number;
  horizonMs?: number;
}

/**
 * The timeline of a folder. `addEvent` and `addFootprint` take lines in any order; `view` says what is true at `now`.
 * Memory is bounded by `TIMELINE_CALLS_KEPT` calls; `forget` drops what is older than the horizon.
 */
export class AgentTimeline {
  private readonly calls = new Map<string, Call>();
  /** Open calls without a `call` id, per writer and tool, oldest first. */
  private readonly unpaired = new Map<string, Call[]>();
  private readonly writers = new Map<string, Writer>();
  /** Footprint calls per track (stem). */
  private readonly footprints = new Map<string, Call[]>();
  /** Tracks (stems) with an event file: their footprints are not needed. */
  private readonly eventTracks = new Set<string>();
  private agentEvents = false;
  /** The latest turn end of each agent (session and subagent, as `agentOf`). */
  private readonly turnEnds = new Map<string, number>();
  /**
   * AICB tracks (stems) whose process was seen gone: gone for good, though Windows may give its process ID to another
   * process later. The oldest go above `ENDED_KEPT`.
   */
  private readonly ended: Set<string>;
  private seq = 0;
  /** Grows with every change. */
  version = 0;

  /** `ended`: the tracks an earlier timeline of the same folder saw gone (`endedTracks`), when it is built anew. */
  constructor(ended: Iterable<string> = []) {
    this.ended = new Set(ended);
  }

  /** The AICB tracks whose process was seen gone. */
  endedTracks(): ReadonlySet<string> {
    return this.ended;
  }

  get size(): number {
    return this.calls.size + [...this.footprints.values()].reduce((n, l) => n + l.length, 0);
  }

  /** Takes one event line of a track. */
  addEvent(read: { line: TimelineLine; track: string }): void {
    const { line, track } = read;
    this.version++;
    if (line.kind === "turn-end") {
      // The agent's starts up to here that have no end did not run to completion.
      this.agentEvents = true;
      if (!this.writers.has(track)) this.writers.set(track, { key: track, source: "agent", name: line.harness });
      const key = `${track}|${line.subagent ?? ""}`;
      if ((this.turnEnds.get(key) ?? -Infinity) < line.time) this.turnEnds.set(key, line.time);
      return;
    }
    let writer: string;
    let pairBase: string;
    if (line.source === "aicb") {
      writer = trailAgentKey(line);
      pairBase = `a|${track}|${line.session}`;
      this.eventTracks.add(track);
      if (!this.writers.has(writer)) this.writers.set(writer, { key: writer, source: "aicb", ...(line.client !== undefined ? { name: line.client } : {}), trailKey: writer });
    } else {
      writer = track;
      pairBase = `g|${track}`;
      this.agentEvents = true;
      if (!this.writers.has(writer)) this.writers.set(writer, { key: writer, source: "agent", name: line.harness });
    }
    const pid = line.source === "aicb" ? (line.pid ?? pidOfStem(track)) : undefined;
    const fresh = (id: string): Call => {
      const c: Call = { id, seq: ++this.seq, writer, source: line.source, tool: line.tool, track, ...(pid !== undefined ? { pid } : {}) };
      this.calls.set(id, c);
      return c;
    };
    if (line.call !== undefined) {
      let id = `${pairBase}|${line.call}`;
      let c = this.calls.get(id);
      // A call id used again (a writer that started over): a call of its own.
      for (let n = 2; c && c[line.kind] !== undefined; n++) {
        id = `${pairBase}|${line.call}#${n}`;
        c = this.calls.get(id);
      }
      c ??= fresh(id);
      c[line.kind] = line as never;
      if (line.kind === "end" && c.tool !== line.tool) c.tool = line.tool;
    } else {
      const queueKey = `${pairBase}|${line.source === "agent" ? (line.subagent ?? "") : ""}|${line.tool}`;
      const queue = this.unpaired.get(queueKey) ?? [];
      // The oldest call that lacks this side takes the line; else it opens a call that waits for the other side.
      const other = line.kind === "start" ? "end" : "start";
      const at = queue.findIndex((c) => c[line.kind] === undefined && c[other] !== undefined);
      if (at >= 0) {
        queue[at]![line.kind] = line as never;
        queue.splice(at, 1);
        if (queue.length === 0) this.unpaired.delete(queueKey);
      } else {
        const c = fresh(`${queueKey}|${this.seq + 1}`);
        c[line.kind] = line as never;
        queue.push(c);
        this.unpaired.set(queueKey, queue);
      }
    }
    this.bound();
  }

  /** Takes one footprint line of a track: it stands in for an AICB process that writes no events. */
  addFootprint(read: { line: TrailLine; track: string }): void {
    const { line, track } = read;
    this.version++;
    const writer = trailAgentKey(line);
    if (!this.writers.has(writer)) this.writers.set(writer, { key: writer, source: "aicb", ...(line.client !== undefined ? { name: line.client } : {}), trailKey: writer });
    const list = this.footprints.get(track) ?? [];
    const pid = line.pid ?? pidOfStem(track);
    list.push({ id: `f|${track}|${++this.seq}`, seq: this.seq, writer, source: "aicb", tool: line.tool, footprint: line, track, ...(pid !== undefined ? { pid } : {}) });
    this.footprints.set(track, list);
    this.bound();
  }

  /** Drops calls whose last time is before `before`. */
  forget(before: number): void {
    let changed = false;
    for (const [key, time] of this.turnEnds) if (time < before) this.turnEnds.delete(key);
    for (const [id, c] of this.calls) {
      if (lastOf(c) >= before) continue;
      this.calls.delete(id);
      changed = true;
    }
    for (const [key, queue] of this.unpaired) {
      const kept = queue.filter((c) => this.calls.has(c.id));
      if (kept.length === 0) this.unpaired.delete(key);
      else if (kept.length !== queue.length) this.unpaired.set(key, kept);
    }
    for (const [track, list] of this.footprints) {
      const kept = list.filter((c) => lastOf(c) >= before);
      if (kept.length === list.length) continue;
      changed = true;
      if (kept.length === 0) this.footprints.delete(track);
      else this.footprints.set(track, kept);
    }
    if (changed) this.version++;
  }

  /**
   * Keeps the newest calls. Once over the bound it trims to `TIMELINE_CALLS_TRIMMED`: the sort runs once per that many
   * calls, not with every line (rebuilding from 60,000 lines took tens of seconds).
   */
  private bound(): void {
    if (this.size <= TIMELINE_CALLS_KEPT) return;
    const over = this.size - TIMELINE_CALLS_TRIMMED;
    const all = [...this.calls.values(), ...[...this.footprints.values()].flat()].sort((a, b) => lastOf(a) - lastOf(b) || a.seq - b.seq);
    const cut = lastOf(all[Math.min(over, all.length - 1)]!);
    this.forget(cut);
  }

  /** The calls shown: events, and footprints of the tracks without events. */
  private shownCalls(): Call[] {
    const out = [...this.calls.values()];
    for (const [track, list] of this.footprints) if (!this.eventTracks.has(track)) out.push(...list);
    return out;
  }

  /** The timeline at `now`. Plain JSON, ready for a protocol. */
  view(now: number, options: TimelineViewOptions = {}): TimelineView {
    const horizon = options.horizonMs ?? TIMELINE_HORIZON_MS;
    const alive = options.alive ?? (() => false);
    const from = now - horizon;
    const max = options.max ?? TIMELINE_ENTRIES_SENT;
    const counts: TimelineCounts = { calls: 0, otherSolution: 0 };
    // Only what may be sent is placed: the newest, and every call without an end (it may run).
    const calls = this.shownCalls().filter((c) => lastOf(c) >= from || (c.start !== undefined && c.end === undefined));
    calls.sort((a, b) => timeOf(b) - timeOf(a) || b.seq - a.seq);
    // The latest start of each agent (session and subagent): an open call before it no longer runs.
    const latest = new Map<string, number>();
    for (const c of this.calls.values()) {
      const began = c.source === "agent" ? startOf(c) : undefined;
      if (began === undefined) continue;
      const key = agentOf(c);
      if ((latest.get(key) ?? -Infinity) < began) latest.set(key, began);
    }
    const sent: TimelineEntry[] = [];
    const spans = new Map<string, { first: number; last: number }>();
    let more = 0;
    let footprintsUsed = false;
    for (const c of calls) {
      const open = c.start !== undefined && c.end === undefined;
      if (sent.length >= max && !open) {
        // Not made into an entry, but another solution's call is left out of the counts and lanes all the same.
        if (this.otherSolution(c, options.placer)) {
          counts.otherSolution++;
          continue;
        }
        more++;
        counts.calls++;
        this.span(spans, c.writer, timeOf(c), lastOf(c));
        if (c.footprint) footprintsUsed = true;
        continue;
      }
      const entry = this.entryOf(c, now, alive, options, latest);
      if (!entry) {
        counts.otherSolution++;
        continue;
      }
      const running = entry.state === "running";
      if (!running && lastOf(c) < from) continue;
      counts.calls++;
      this.span(spans, c.writer, timeOf(c), running ? now : lastOf(c));
      if (c.footprint) footprintsUsed = true;
      if (sent.length >= max && !running) more++;
      else sent.push(entry);
    }
    const lanes = this.lanesOf(spans);
    const laneOf = new Map<string, string>();
    for (const lane of lanes) for (const w of lane.writers) laneOf.set(w, lane.lane.key);
    for (const e of sent) e.lane = laneOf.get(e.lane) ?? e.lane;
    const view: TimelineView = {
      at: now,
      horizonMs: horizon,
      lanes: lanes.map((l) => l.lane),
      entries: sent,
      has: { aicbEvents: this.eventTracks.size > 0, agentEvents: this.agentEvents, footprints: footprintsUsed },
      counts,
    };
    if (more > 0) view.more = more;
    return view;
  }

  private span(spans: Map<string, { first: number; last: number }>, writer: string, first: number, last: number): void {
    const s = spans.get(writer);
    if (!s) spans.set(writer, { first, last });
    else {
      s.first = Math.min(s.first, first);
      s.last = Math.max(s.last, last);
    }
  }

  /**
   * Whether an AICB call is about another solution than the one shown, as `entryOf` decides it, without placing its
   * symbols: only a call that names its solution can be another's.
   */
  private otherSolution(c: Call, placer: TrailPlacer | null | undefined): boolean {
    if (!placer || c.source !== "aicb") return false;
    const line = c.footprint ?? ((c.end ?? c.start) as AicbTimelineLine);
    const solution = c.footprint?.solution ?? (c.end as AicbTimelineLine | undefined)?.solution ?? (c.start as AicbTimelineLine | undefined)?.solution;
    if (solution === undefined) return false;
    return placer.place({ v: 1, t: line.t, time: line.time, session: line.session, tool: line.tool, symbols: [], asked: [], ok: true, solution }).state === "otherSolution";
  }

  /** The entry of a call at `now`; null for an AICB call of another solution. */
  private entryOf(c: Call, now: number, alive: (pid: number) => boolean, options: TimelineViewOptions, latest: ReadonlyMap<string, number> = new Map()): TimelineEntry | null {
    const entry: TimelineEntry = { id: c.id, lane: c.writer, source: c.source, tool: c.tool, state: "done" };
    if (c.footprint) {
      const f = c.footprint;
      entry.end = f.time;
      entry.footprint = true;
      entry.state = f.ok ? "done" : "failed";
      return this.placeAicb(entry, { session: f.session, tool: f.tool, symbols: f.symbols, asked: f.asked, ok: f.ok, time: f.time, t: f.t, ...pick(f, "solution", "revision", "symbolsTotal", "found", "client") }, options) ? entry : null;
    }
    const start = c.start;
    const end = c.end;
    const began = startOf(c);
    if (began !== undefined) entry.start = began;
    if (end) {
      entry.end = end.time;
      // An agent tool that failed without a duration never ran: an auto-mode denial (PermissionDenied).
      const denied = c.source === "agent" && end.ok === false && end.ms === undefined;
      if (end.ms !== undefined) entry.ms = end.ms;
      else if (began !== undefined && !denied) entry.ms = end.time - began;
      entry.state = denied ? "refused" : end.ok === false ? "failed" : "done";
    } else if (c.source === "agent" && start && (this.turnEnds.get(agentOf(c)) ?? -Infinity) >= start.time) {
      entry.state = "refused";
      entry.turnEnd = true;
    } else entry.state = this.runs(c, now, alive, latest) ? "running" : "noEnd";
    if (c.source === "aicb") {
      const s = start as AicbTimelineLine | undefined;
      const e = end as AicbTimelineLine | undefined;
      const l = (e ?? s)!;
      const symbols = e?.symbols ?? s?.symbols ?? [];
      const line: TrailLineLike = { session: l.session, tool: l.tool, symbols, asked: l.asked, ok: e?.ok ?? true, time: l.time, t: l.t };
      const solution = e?.solution ?? s?.solution;
      if (solution !== undefined) line.solution = solution;
      if (e?.revision !== undefined) line.revision = e.revision;
      const total = e?.symbolsTotal ?? s?.symbolsTotal;
      if (total !== undefined) line.symbolsTotal = total;
      if (e?.found !== undefined) line.found = e.found;
      return this.placeAicb(entry, line, options) ? entry : null;
    }
    const a = (end ?? start) as AgentTimelineLine;
    const subagent = (start as AgentTimelineLine | undefined)?.subagent ?? (end as AgentTimelineLine | undefined)?.subagent;
    if (subagent !== undefined) entry.subagent = subagent;
    const detail = (start as AgentTimelineLine | undefined)?.detail ?? a.detail;
    if (detail !== undefined) entry.detail = detail;
    const paths = (start as AgentTimelineLine | undefined)?.paths ?? a.paths ?? [];
    if (paths.length > 0) {
      const cwd = a.cwd ?? (start as AgentTimelineLine | undefined)?.cwd;
      entry.paths = paths.slice(0, PATHS_SENT).map((p) => (options.files ? options.files.place(p, cwd) : { text: shortUnder(p, cwd) }));
      if (paths.length > PATHS_SENT) entry.pathsMore = paths.length - PATHS_SENT;
    }
    return entry;
  }

  /**
   * A start without an end runs while its process runs (AICB), or for a while (an agent's tool) and only until the same
   * agent starts another call.
   */
  private runs(c: Call, now: number, alive: (pid: number) => boolean, latest: ReadonlyMap<string, number>): boolean {
    const start = c.start!;
    if (c.source === "aicb" && c.pid !== undefined) {
      // A process seen gone stays gone: its ID may be another process's later.
      if (this.ended.has(c.track)) return false;
      if (alive(c.pid)) return true;
      this.ended.add(c.track);
      if (this.ended.size > ENDED_KEPT) this.ended.delete(this.ended.values().next().value!);
      return false;
    }
    // A subagent may work in the background while its agent goes on: only its own end, or the time, stops it.
    const subagent = SUBAGENT_TOOLS.has(c.tool.toLowerCase());
    if (!subagent && (latest.get(agentOf(c)) ?? -Infinity) > start.time + TIMELINE_NEXT_CALL_MS) return false;
    const limit = timelineRunningMs(c.tool);
    return now - start.time < limit;
  }

  /** Places an AICB call's symbols in the shown city; false for a call of another solution. */
  private placeAicb(entry: TimelineEntry, line: TrailLineLike, options: TimelineViewOptions): boolean {
    if (line.found === 0) entry.notThere = true;
    const placer = options.placer;
    const asked = line.asked.slice(0, IDS_SENT);
    if (!placer) {
      if (asked.length > 0) entry.asked = asked;
      return true;
    }
    const place = placer.place({ v: 1, ...line } as TrailLine);
    if (place.state === "otherSolution") return false;
    const ids = place.state === "shown" && line.found !== 0 ? place.ids : [];
    if (ids.length > 0) {
      entry.ids = ids.slice(0, IDS_SENT);
      const more = ids.length - entry.ids.length + (place.state === "shown" ? place.beyond + place.missing : 0);
      if (more > 0) entry.idsMore = more;
    } else if (asked.length > 0) entry.asked = asked;
    if (place.state === "shown" && place.earlier) entry.earlier = true;
    return true;
  }

  /**
   * The lanes: writers put together where nothing else is possible (see the module's decisions), numbered by name in
   * the order they started.
   */
  private lanesOf(spans: ReadonlyMap<string, { first: number; last: number }>): { lane: TimelineLane; writers: string[] }[] {
    const writers = [...spans.keys()].map((k) => this.writers.get(k)).filter((w): w is Writer => w !== undefined);
    const family = (w: Writer) => trailAgentName(w.name);
    const overlap = (a: Writer, b: Writer) => {
      const x = spans.get(a.key)!;
      const y = spans.get(b.key)!;
      return x.first <= y.last + TIMELINE_LANE_SLACK_MS && y.first <= x.last + TIMELINE_LANE_SLACK_MS;
    };
    const aicb = writers.filter((w) => w.source === "aicb");
    const agents = writers.filter((w) => w.source === "agent");
    const partners = (w: Writer, among: readonly Writer[]) => among.filter((o) => w.name !== undefined && o.name !== undefined && family(o) === family(w) && overlap(w, o));
    const joined = new Map<string, string>();
    for (const g of agents) {
      const as = partners(g, aicb);
      if (as.length !== 1) continue;
      if (partners(as[0]!, agents).length !== 1) continue;
      joined.set(as[0]!.key, g.key);
    }
    const groups: Writer[][] = [];
    for (const g of agents) groups.push([g, ...aicb.filter((a) => joined.get(a.key) === g.key)]);
    for (const a of aicb) if (!joined.has(a.key)) groups.push([a]);
    const spanOf = (ws: readonly Writer[]) => ({ first: Math.min(...ws.map((w) => spans.get(w.key)!.first)), last: Math.max(...ws.map((w) => spans.get(w.key)!.last)) });
    groups.sort((x, y) => spanOf(x).first - spanOf(y).first || (x[0]!.key < y[0]!.key ? -1 : 1));
    const byName = new Map<string, number>();
    for (const ws of groups) byName.set(family(ws[0]!), (byName.get(family(ws[0]!)) ?? 0) + 1);
    const seen = new Map<string, number>();
    const lanes = groups.map((ws) => {
      const name = family(ws[0]!);
      const n = (seen.get(name) ?? 0) + 1;
      seen.set(name, n);
      const span = spanOf(ws);
      const trail = ws.find((w) => w.trailKey !== undefined)?.trailKey;
      const lane: TimelineLane = {
        key: ws[0]!.key,
        label: byName.get(name)! > 1 ? `${name} #${n}` : name,
        sources: [...new Set(ws.map((w) => w.source))].sort(),
        first: span.first,
        last: span.last,
      };
      if (ws[0]!.name === undefined) lane.unnamed = true;
      if (trail !== undefined) lane.trailKey = trail;
      return { lane, writers: ws.map((w) => w.key) };
    });
    lanes.sort((x, y) => y.lane.last - x.lane.last || (x.lane.key < y.lane.key ? -1 : 1));
    return lanes;
  }
}

type TrailLineLike = Omit<TrailLine, "v">;

/** The agent that made a call: its session (the writer) and its subagent. */
function agentOf(c: Call): string {
  const line = (c.start ?? c.end) as AgentTimelineLine | undefined;
  return `${c.writer}|${line?.subagent ?? ""}`;
}

function pick<T extends object, K extends keyof T>(o: T, ...keys: K[]): Partial<Pick<T, K>> {
  const out: Partial<Pick<T, K>> = {};
  for (const k of keys) if (o[k] !== undefined) out[k] = o[k];
  return out;
}

/** The process ID in an AICB stem (`<pid>-<stamp>`). */
function pidOfStem(track: string): number | undefined {
  const m = /^(\d+)-\d{8}T\d{6}Z$/.exec(track);
  return m ? +m[1]! : undefined;
}

/** A path relative to `cwd` where it lies under it. */
function shortUnder(path: string, cwd: string | undefined): string {
  if (!cwd) return path;
  const d = cwd.replace(/\\/g, "/").replace(/\/+$/, "");
  const p = path.replace(/\\/g, "/");
  return p.toLowerCase().startsWith(`${d.toLowerCase()}/`) ? p.slice(d.length + 1) : path;
}
