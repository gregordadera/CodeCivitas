/**
 * The agent's timeline in the server: reads the event files of the trail folder (`*.events.ndjson`, written by an AICB
 * 0.5.600.1 or later and by its trace hook for Claude Code), puts each start and its end together (core
 * `AgentTimeline`), and tells the windows (`timeline`). Driven by the trail (`trail.ts`): the same folder, the same
 * watch and poll, the same rule for the server's own AICB, and its footprint lines for a process that writes no events.
 *
 * - **Read like the footprints**, from a byte offset, an unfinished last line waiting for its line break, at most 1 MB
 *   a read; at first only files changed within the timeline's reach, of a large one its last 2 MB.
 * - **Running** is looked at with every poll: an AICB call runs while its process does, an agent tool for a while
 *   (core `timelineRunningMs`). A call that stops running is told without a new line.
 * - **The windows hear at most 4 messages a second**, and only when something changed besides the server's clock.
 *
 * Event files are foreign data: texts are cut and stripped of control characters before they reach a window.
 */

import {
  AgentTimeline,
  sortTimelineFiles,
  TimelineFiles,
  TimelineReader,
  TIMELINE_HORIZON_MS,
  type Model,
  type ServerMessage,
  type TimelineLine,
  type TimelineReadLine,
  type TimelineWire,
  type TrailLine,
  type TrailPlacer,
} from "@codecivitas/core";
import { TrailFolder } from "./trail-folder.js";
import { SiblingReaders, type SiblingFilter } from "./trail-siblings.js";

export const TIMELINE_PUBLISH_MS = 250;
/** Raw lines kept to build the timeline anew (when the server's own AICB is known later). */
const RAW_KEPT = 60_000;

export interface ServerTimelineOptions {
  publish: (message: ServerMessage & { type: "timeline" }) => void;
  now: () => number;
  alive: (pid: number) => boolean;
  /** Is a line of a track the server's own AICB (its calls for tours and cards are not the agent's)? */
  isOwn: (read: { client?: string; session: string; track: string }) => boolean;
  /** The model's placer, once the trail has one. */
  placer: () => TrailPlacer | null;
  log?: (line: string) => void;
  publishMs?: number;
  horizonMs?: number;
}

// Control characters, and the marks that reorder or hide text.
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g;
const clean = (s: string, max: number): string => s.replace(CONTROL, " ").slice(0, max);

/** A line as it may be shown: texts cut and stripped, lists bounded, never in the future. */
export function cleanTimelineLine(line: TimelineLine, now: number): TimelineLine {
  if (line.kind === "turn-end") {
    const out: TimelineLine = { ev: 1, t: clean(line.t, 40), time: Math.min(line.time, now), kind: "turn-end", source: "agent", harness: clean(line.harness, 40), agentSession: clean(line.agentSession, 120) };
    if (line.subagent !== undefined) out.subagent = clean(line.subagent, 120);
    if (line.cwd !== undefined) out.cwd = clean(line.cwd, 1000);
    return out;
  }
  const base = { ev: 1 as const, t: clean(line.t, 40), time: Math.min(line.time, now), kind: line.kind, tool: clean(line.tool, 80) };
  const extra: { call?: string; ok?: boolean; ms?: number } = {};
  if (line.call !== undefined) extra.call = clean(line.call, 120);
  if (line.ok !== undefined) extra.ok = line.ok;
  if (line.ms !== undefined) extra.ms = Math.min(line.ms, 1e10);
  if (line.source === "aicb") {
    const out: TimelineLine = { ...base, ...extra, source: "aicb", session: clean(line.session, 64), asked: line.asked.slice(0, 32).map((a) => clean(a, 200)) };
    if (line.pid !== undefined) out.pid = line.pid;
    if (line.client !== undefined) out.client = clean(line.client, 80);
    if (line.solution !== undefined) out.solution = line.solution.slice(0, 1000);
    if (line.revision !== undefined) out.revision = line.revision.slice(0, 100);
    if (line.symbols !== undefined) out.symbols = line.symbols.slice(0, 64).filter((s) => s.length <= 1000);
    if (line.symbolsTotal !== undefined) out.symbolsTotal = line.symbolsTotal;
    if (line.found !== undefined) out.found = line.found;
    return out;
  }
  const out: TimelineLine = { ...base, ...extra, source: "agent", harness: clean(line.harness, 40), agentSession: clean(line.agentSession, 120) };
  if (line.subagent !== undefined) out.subagent = clean(line.subagent, 120);
  if (line.cwd !== undefined) out.cwd = clean(line.cwd, 1000);
  if (line.paths !== undefined) out.paths = line.paths.slice(0, 16).map((p) => clean(p, 1000));
  if (line.detail !== undefined) out.detail = clean(line.detail, 200);
  return out;
}

type Raw = { kind: "event"; read: TimelineReadLine } | { kind: "footprint"; line: TrailLine; track: string };

export class ServerTimeline {
  private folder: TrailFolder<TimelineReadLine> | null = null;
  /** The folders of other copies of the solution (`trail-siblings.ts`), and what of them belongs to this one. */
  private siblings = new Map<string, TrailFolder<TimelineReadLine>>();
  /** Their readers, kept while what they read is still shown; made with the folder followed. */
  private siblingReaders: SiblingReaders<TrailFolder<TimelineReadLine>> | null = null;
  private siblingFilter: SiblingFilter | null = null;
  private timeline = new AgentTimeline();
  private raw: Raw[] = [];
  private model: Model | null = null;
  private files: { model: Model; files: TimelineFiles } | null = null;
  private timer: NodeJS.Timeout | null = null;
  private lastSent = "";
  private sentAt = 0;
  private watching = false;
  private closed = false;

  constructor(private readonly options: ServerTimelineOptions) {}

  private get horizon(): number {
    return this.options.horizonMs ?? TIMELINE_HORIZON_MS;
  }

  /** Lines are there: the trail lays the model's placer out for them too. */
  get hasLines(): boolean {
    return this.raw.length > 0;
  }

  /** The folder followed now (or null): starts over. */
  watch(folder: string | null): void {
    if (this.closed) return;
    this.folder = folder === null ? null : new TrailFolder(folder, { list: sortTimelineFiles, reader: new TimelineReader(), firstWithinMs: this.horizon });
    this.siblings = new Map();
    this.siblingReaders = new SiblingReaders((path) => new TrailFolder(path, { list: sortTimelineFiles, reader: new TimelineReader(), firstWithinMs: this.horizon }, false), this.horizon);
    this.siblingFilter = null;
    this.watching = folder !== null;
    this.timeline = new AgentTimeline();
    this.raw = [];
    this.schedule();
  }

  /** The model shown, or null while there is none. */
  show(model: Model | null): void {
    if (this.closed || model === this.model) return;
    this.model = model;
    this.schedule();
  }

  /** The folders of other copies of the solution to read too (the trail looks for them), with what of them is taken. */
  siblingFolders(paths: readonly string[], filter: SiblingFilter): void {
    if (this.closed || !this.folder || !this.siblingReaders) return;
    this.siblingFilter = filter;
    this.siblings = this.siblingReaders.update(paths, this.options.now());
  }

  /** Reads what the event files gained; true when more bytes wait. */
  read(): boolean {
    const folder = this.folder;
    if (!folder || this.closed) return false;
    const result = folder.read(this.options.now());
    const lines = result.lines;
    let more = result.more;
    const filter = this.siblingFilter;
    for (const sibling of this.siblings.values()) {
      const r = sibling.read(this.options.now());
      more ||= r.more;
      if (filter) for (const l of r.lines) if (filter.event(l.line, l.track)) lines.push(l);
    }
    const now = this.options.now();
    let added = false;
    for (const r of lines) {
      const line = cleanTimelineLine(r.line, now);
      if (now - line.time > this.horizon) continue;
      if (line.source === "aicb" && this.options.isOwn({ ...(line.client !== undefined ? { client: line.client } : {}), session: line.session, track: r.track })) continue;
      const read = { line, track: r.track, file: r.file };
      this.keep({ kind: "event", read });
      this.timeline.addEvent(read);
      added = true;
    }
    if (added) this.schedule();
    return more;
  }

  /** Footprint lines the trail read (already cleaned, the server's own left out): they stand in for missing events. */
  footprint(line: TrailLine, track: string): void {
    if (this.closed || !this.watching) return;
    this.keep({ kind: "footprint", line, track });
    this.timeline.addFootprint({ line, track });
    this.schedule();
  }

  /** The server's own AICB is known now: its lines go. */
  refilter(): void {
    const before = this.raw.length;
    this.raw = this.raw.filter((r) =>
      r.kind === "event"
        ? !(r.read.line.source === "aicb" && this.options.isOwn({ ...(r.read.line.client !== undefined ? { client: r.read.line.client } : {}), session: r.read.line.session, track: r.read.track }))
        : !this.options.isOwn({ ...(r.line.client !== undefined ? { client: r.line.client } : {}), session: r.line.session, track: r.track }),
    );
    if (this.raw.length === before) return;
    // The processes seen gone stay gone in the timeline built anew.
    this.timeline = new AgentTimeline(this.timeline.endedTracks());
    for (const r of this.raw) {
      if (r.kind === "event") this.timeline.addEvent(r.read);
      else this.timeline.addFootprint({ line: r.line, track: r.track });
    }
    this.schedule();
  }

  private keep(raw: Raw): void {
    this.raw.push(raw);
    if (this.raw.length > RAW_KEPT) this.raw.splice(0, this.raw.length - RAW_KEPT);
  }

  /** Every poll: what is old goes, and a call that stopped running is told. */
  tick(): void {
    if (this.closed || !this.watching) return;
    const from = this.options.now() - this.horizon;
    this.timeline.forget(from);
    if (this.raw.length > 0 && rawTime(this.raw[0]!) < from) this.raw = this.raw.filter((r) => rawTime(r) >= from);
    this.schedule();
  }

  /** The trail laid the model out: its placer is there now. */
  placerReady(): void {
    this.schedule();
  }

  schedule(): void {
    if (this.closed || this.timer) return;
    const wait = Math.max(0, this.sentAt + (this.options.publishMs ?? TIMELINE_PUBLISH_MS) - performance.now());
    this.timer = setTimeout(() => {
      this.timer = null;
      this.send();
    }, wait);
    this.timer.unref();
  }

  /** The message for the windows as of now. */
  message(): ServerMessage & { type: "timeline" } {
    if (!this.watching) return { type: "timeline", timeline: null };
    return { type: "timeline", timeline: this.wire(this.options.now()) };
  }

  private filesOf(model: Model): TimelineFiles {
    if (this.files?.model !== model) this.files = { model, files: new TimelineFiles(model) };
    return this.files.files;
  }

  private wire(now: number): TimelineWire {
    const model = this.model;
    const placer = model ? this.options.placer() : null;
    const view = this.timeline.view(now, {
      alive: this.options.alive,
      placer,
      files: model && placer ? this.filesOf(model) : null,
      horizonMs: this.horizon,
    });
    const names: Record<string, string> = {};
    if (placer) {
      for (const e of view.entries) {
        for (const id of e.ids ?? []) names[id] ??= placer.label(id);
        for (const p of e.paths ?? []) if (p.type !== undefined) names[p.type] ??= placer.label(p.type);
      }
    }
    return { ...view, names };
  }

  private send(): void {
    if (this.closed) return;
    const message = this.message();
    // The server's clock alone is no news.
    const key = JSON.stringify(message, (k, v: unknown) => (k === "at" ? undefined : v));
    if (key === this.lastSent) return;
    this.lastSent = key;
    this.sentAt = performance.now();
    this.options.publish(message);
  }

  /** Reads now and sends what changed (tests). */
  flush(): void {
    for (let i = 0; i < 20 && this.read(); i++);
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.send();
  }

  close(): void {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}

const rawTime = (r: Raw): number => (r.kind === "event" ? r.read.line.time : r.line.time);
