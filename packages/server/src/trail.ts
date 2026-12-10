/**
 * The agent's trail in the server: watches the trail folder of the solution
 * shown, keeps the lines of the last two hours, lays them onto the model shown (core `AgentTrail`), lights the cone of
 * what was read last, tells the windows (`trail`) and says it in `look`.
 *
 * - The folder is `<home>/trails/<solution name>-<hash>`, hashed as the model file and the zoning of the solution. Way 2
 *   sets `AICB_FOOTPRINT_DIR` to it for the AICB this server starts; the agent's own AICB gets it from the user (way 1,
 *   the window shows the snippet).
 * - The folders of other copies of the same solution (a worktree, a second clone) are read too, and what in them names
 *   this solution is taken (`trail-siblings.ts`): an agent's AICB entry names the folder of one copy only.
 * - The AICB this server started is not the agent: its track is left out, by the stem and session it names in
 *   `server_info` (0.5.530.222), else by its process ID in the file name, and always by the client name "codecivitas".
 *   In AICB's shared mode never by the process ID, and never a line that names another client
 *   (`isOwnTrack`).
 * - Watched with `fs.watch` and read every 1.5 s besides, so a missed event costs little.
 * - A later run of the same name is a restarted agent only when the earlier one was gone by then:
 *   the processes are looked at with every poll, and one seen running well after the later one's process had started
 *   was at work beside it.
 * - The model's lookups and the cone graph are built once a first line is there, in short turns; a new model gets the
 *   kept lines again, so a footprint does not vanish with an analysis.
 * - The windows hear at most 4 messages a second, and only when something changed (also a footprint that ages into
 *   another stage). The window ages them on by itself.
 *
 * Trail files are foreign data: texts are cut and stripped of control characters before they reach `look` or a window.
 */

import { createHash } from "node:crypto";
import { watch as watchFolder, type FSWatcher } from "node:fs";
import { resolve } from "node:path";
import {
  AgentTrail,
  coneGraphSteps,
  lightCone,
  readTrailFileName,
  trailAgentKey,
  trailAgo,
  trailCardLine,
  trailConeSeeds,
  trailLookLines,
  trailPlacerSteps,
  trailSetup,
  TRAIL_AGE_LIMITS_MS,
  TRAIL_ENV_VARIABLE,
  type ConeGraph,
  type LightCone,
  type Member,
  type ServerMessage,
  type TrailLine,
  type TrailReadLine,
  type TrailSetupWire,
  type TrailView,
  type TrailWire,
  type Model,
} from "@codecivitas/core";
import type { ProviderFootprints } from "@codecivitas/provider-aicb";
import { runSteps, StepsStopped } from "./slices.js";
import { ServerTimeline } from "./timeline.js";
import { TrailFolder } from "./trail-folder.js";
import { SiblingFilter, SiblingReaders, siblingTrailFolders, TRAIL_SIBLINGS_SCAN_MS } from "./trail-siblings.js";

export { trailAgo };

export const TRAIL_POLL_MS = 1500;
export const TRAIL_PUBLISH_MS = 250;
/** How often ages are looked at again (a footprint that ages into another stage is told). */
const TRAIL_AGE_CHECK_MS = 5000;
const TRAIL_CLEAN_MS = 60 * 60_000;
/** Lines kept to lay onto the next model, the newest. */
export const TRAIL_LINES_KEPT = 20_000;
/** Buildings told to the windows, the newest. */
export const TRAIL_BUILDINGS_SENT = 400;
const FLOORS_SENT = 32;
const LAST_READ_SENT = 16;
const TOOLS_SENT = 3;
/** The client name CodeCivitas gives its provider. */
const OWN_CLIENT = "codecivitas";
/** A restarted agent's old process may still run this long beside the new one while it shuts down. */
export const TRAIL_HANDOVER_MS = 3_000;

/** What the trail needs of the model shown. */
export interface TrailModel {
  model: Model;
  membersOf(typeId: string): readonly Member[];
}

export interface ServerTrailOptions {
  home: string;
  /** "provider": this server starts AICB itself (way 2). */
  way: () => "agent" | "provider";
  /** The trail's messages, and the timeline's (`timeline.ts`, read from the same folder). */
  publish: (message: ServerMessage & { type: "trail" | "timeline" }) => void;
  log?: (line: string) => void;
  pollMs?: number;
  publishMs?: number;
  now?: () => number;
  /** Whether a process of this machine runs (tests). */
  alive?: (pid: number) => boolean;
}

/** The trail folder of a solution: `<home>/trails/<name>-<hash>` (the hash of its full path, as for the zoning). */
export function trailFolderFor(home: string, solutionPath: string, platform: string = process.platform): { folder: string; hash: string } {
  const full = resolve(solutionPath);
  const hash = createHash("sha256").update(platform === "win32" ? full.toLowerCase() : full).digest("hex").slice(0, 10);
  return { folder: trailSetup({ way: "provider", solutionPath: full, hash, home, platform }).folder, hash };
}

/** Whether a process runs on this machine. */
export function processRuns(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** The footprint readers of the siblings: kept as long as a footprint is shown. */
const newSiblingReaders = (): SiblingReaders<TrailFolder> => new SiblingReaders((path) => new TrailFolder(path, undefined, false), TRAIL_AGE_LIMITS_MS.earlier);

// Control characters, and the marks that reorder or hide text.
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g;
const clean = (s: string, max: number): string => s.replace(CONTROL, " ").slice(0, max);

/** A line as it may be shown: texts cut and stripped, lists bounded, never in the future. */
export function cleanTrailLine(line: TrailLine, now: number): TrailLine {
  const out: TrailLine = {
    v: 1,
    t: clean(line.t, 40),
    time: Math.min(line.time, now),
    session: clean(line.session, 64),
    tool: clean(line.tool, 80),
    symbols: line.symbols.slice(0, 64).filter((s) => s.length <= 1000),
    asked: line.asked.slice(0, 32).map((a) => clean(a, 200)),
    ok: line.ok,
  };
  if (line.client !== undefined) out.client = clean(line.client, 80);
  if (line.solution !== undefined) out.solution = line.solution.slice(0, 1000);
  if (line.revision !== undefined) out.revision = line.revision.slice(0, 100);
  if (line.symbolsTotal !== undefined) out.symbolsTotal = line.symbolsTotal;
  if (line.found !== undefined) out.found = line.found;
  if (line.pid !== undefined) out.pid = line.pid;
  return out;
}

interface Kept {
  line: TrailLine;
  /** The file's stem. */
  track: string;
}

interface Own extends ProviderFootprints {
  /** When the provider was started (ms): a process ID found again later is another process. */
  since: number;
}

/**
 * Is a line of a track the server's own AICB?
 *
 * In AICB's shared mode (`shared`) the agent's connection writes into the same folder from the
 * same server process, so the rules are stricter: a line that names another client is never this server's; stem and
 * session must both match where both are known (either alone may be the server's for every connection, or two files of
 * one second may read as one track); the process ID in the file name says nothing.
 */
export function isOwnTrack(read: { line: TrailLine; track: string }, own: readonly Own[]): boolean {
  const client = read.line.client?.toLowerCase();
  if (client === OWN_CLIENT) return true;
  for (const o of own) {
    if (o.shared) {
      if (client !== undefined) continue;
      const byStem = o.stem === undefined ? null : read.track === o.stem;
      const bySession = o.session === undefined ? null : read.line.session === o.session;
      if (byStem !== false && bySession !== false && (byStem ?? bySession) === true) return true;
      continue;
    }
    if (o.stem !== undefined && read.track === o.stem) return true;
    if (o.session !== undefined && read.line.session === o.session) return true;
    // An older AICB names no track: the process the provider started, by its ID in the file name.
    if (o.stem === undefined && o.session === undefined && o.pid !== undefined) {
      const file = readTrailFileName(`${read.track}.jsonl`);
      if (file && file.pid === o.pid && file.started >= o.since - 60_000) return true;
    }
  }
  return false;
}

export class ServerTrail {
  private solution: string | null = null;
  private folder: TrailFolder | null = null;
  /** The folders of other copies of the solution, read too (`trail-siblings.ts`). */
  private siblings = new Map<string, TrailFolder>();
  /** Their readers, kept while what they read is still shown (`SiblingReaders`). */
  private siblingReaders = newSiblingReaders();
  private siblingFilter: SiblingFilter | null = null;
  private siblingsScannedAt = 0;
  private siblingsTold = false;
  private setup: TrailSetupWire | null = null;
  private watcher: FSWatcher | null = null;
  private watched: string | null = null;
  private timers: { poll: NodeJS.Timeout | null; soon: NodeJS.Timeout | null; publish: NodeJS.Timeout | null } = { poll: null, soon: null, publish: null };
  private kept: Kept[] = [];
  private own: Own[] = [];
  /** The process of each agent's run (its AICB), from the line or the name of its file. */
  private pids = new Map<string, number>();
  /** When the process of each run started (its file's name), else its first line. */
  private starts = new Map<string, number>();
  /** When each run's process was last seen running; and the runs whose process is gone (for good). */
  private seenRunning = new Map<string, number>();
  private gone = new Set<string>();
  private shown: TrailModel | null = null;
  private trail: AgentTrail | null = null;
  private graph: ConeGraph | null = null;
  /** Counts the models and folders: work for an earlier one ends. */
  private generation = 0;
  private building: Promise<void> | null = null;
  private graphBuilding: Promise<void> | null = null;
  private lastSent = "";
  private sentAt = 0;
  private ageCheckedAt = 0;
  private cleanedAt = 0;
  /** The hint of `look` was given for this folder. */
  private hinted = false;
  private closed = false;
  /** The agent's timeline: the event files of the same folder, and these footprints where a process writes no events. */
  readonly timeline: ServerTimeline;

  constructor(private readonly options: ServerTrailOptions) {
    this.timeline = new ServerTimeline({
      publish: (message) => options.publish(message),
      now: () => this.now(),
      alive: (pid) => (options.alive ?? processRuns)(pid),
      isOwn: (r) => isOwnTrack({ line: { session: r.session, ...(r.client !== undefined ? { client: r.client } : {}) } as TrailLine, track: r.track }, this.own),
      placer: () => this.trail?.placer ?? null,
      ...(options.log ? { log: options.log } : {}),
      ...(options.publishMs !== undefined ? { publishMs: options.publishMs } : {}),
    });
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  /** The folder watched now, or null. */
  get folderPath(): string | null {
    return this.folder?.path ?? null;
  }

  /** The variables for the AICB this server starts for a solution (way 2); the folder is made. */
  envFor(solutionPath: string): Record<string, string> {
    const { folder } = trailFolderFor(this.options.home, solutionPath);
    return new TrailFolder(folder).ensure() ? { [TRAIL_ENV_VARIABLE]: folder } : {};
  }

  /** The track of an AICB this server started: its lines are not the agent's. */
  ownTrack(footprints: ProviderFootprints | null | undefined, since: number): void {
    if (!footprints || this.closed) return;
    this.own.push({ ...footprints, since });
    if (this.own.length > 16) this.own.shift();
    const before = this.kept.length;
    this.kept = this.kept.filter((k) => !isOwnTrack(k, this.own));
    this.timeline.refilter();
    if (this.kept.length !== before) this.rebuild();
  }

  /** The solution whose trail is followed (its path), or null: watches its folder and reads what is there. */
  watch(solutionPath: string | null): void {
    if (this.closed) return;
    const next = solutionPath === null ? null : resolve(solutionPath);
    if (next === this.solution) return;
    this.stopWatching();
    this.generation++;
    this.solution = next;
    this.folder = null;
    this.siblings = new Map();
    this.siblingReaders = newSiblingReaders();
    this.siblingFilter = null;
    this.siblingsTold = false;
    this.setup = null;
    this.kept = [];
    this.pids = new Map();
    this.starts = new Map();
    this.seenRunning = new Map();
    this.gone = new Set();
    this.shown = null;
    this.trail = null;
    this.graph = null;
    this.building = this.graphBuilding = null;
    this.hinted = false;
    if (next === null) {
      this.timeline.watch(null);
      this.send();
      return;
    }
    const { folder, hash } = trailFolderFor(this.options.home, next);
    const guide = trailSetup({ way: "agent", solutionPath: next, hash, home: this.options.home, platform: process.platform });
    this.setup = { folder, way: this.options.way(), snippets: guide.snippets };
    this.folder = new TrailFolder(folder);
    if (!this.folder.ensure()) this.options.log?.("the agent's trail folder cannot be made; footprints are not shown");
    this.timeline.watch(folder);
    this.siblingFilter = new SiblingFilter(next);
    this.scanSiblings();
    this.folder.clean(this.now());
    this.cleanedAt = this.now();
    this.timers.poll = setInterval(() => this.tick(), this.options.pollMs ?? TRAIL_POLL_MS);
    this.timers.poll.unref();
    this.rewatch();
    this.read();
    this.schedule();
  }

  /** The model shown (or none while it is analysed): the kept lines are laid onto it. */
  show(model: TrailModel | null): void {
    if (this.closed) return;
    if (model === null) {
      this.shown = null;
      this.timeline.show(null);
      return;
    }
    const same = this.shown?.model === model.model;
    this.shown = model;
    this.timeline.show(model.model);
    if (same) return this.schedule();
    this.rebuild();
  }

  private rebuild(): void {
    this.generation++;
    this.trail = null;
    this.graph = null;
    this.building = this.graphBuilding = null;
    if (this.shown && (this.kept.length > 0 || this.timeline.hasLines)) this.build();
    this.schedule();
  }

  private build(): void {
    const shown = this.shown;
    if (!shown || this.building || this.trail) return;
    const generation = this.generation;
    const wanted = () => !this.closed && generation === this.generation;
    const self = this;
    const steps = function* (): Generator<void, AgentTrail, undefined> {
      const placer = yield* trailPlacerSteps(shown.model);
      const trail = new AgentTrail(placer, { skipClients: [OWN_CLIENT], ended: (key) => self.hasEnded(key), overlapped: (earlier, later) => self.ranBeside(earlier, later) });
      // Lines that come while this runs are appended to the kept ones and taken too.
      for (let i = 0; i < self.kept.length; i++) {
        trail.add(self.kept[i]!.line);
        if ((i & 255) === 255) yield;
      }
      self.trail = trail;
      return trail;
    };
    const started = performance.now();
    this.building = runSteps(steps(), wanted).then(
      () => {
        if (!wanted()) return;
        this.building = null;
        this.options.log?.(`agent's trail laid onto the model (${Math.round(performance.now() - started)} ms)`);
        this.schedule();
        this.timeline.placerReady();
        this.light();
      },
      (e: unknown) => {
        if (!(e instanceof StepsStopped)) this.options.log?.(`the agent's trail could not be laid onto the model: ${(e as Error).message}`);
        // Failed while still wanted: no build runs any more, so the next line tries again, the old lines are forgotten
        // again (`forgetOld`) and the kept ones stay capped (`take`).
        if (wanted()) this.building = null;
      },
    );
  }

  /** Builds the cone graph once there is something to light. */
  private light(): void {
    const { shown, trail } = this;
    if (!shown || !trail || this.graph || this.graphBuilding) return;
    if (trailConeSeeds(trail, this.now()).length === 0) return;
    const generation = this.generation;
    const wanted = () => !this.closed && generation === this.generation;
    this.graphBuilding = runSteps(coneGraphSteps(shown.model), wanted).then(
      (graph) => {
        if (!wanted()) return;
        this.graph = graph;
        this.graphBuilding = null;
        this.schedule();
      },
      (e: unknown) => {
        if (!(e instanceof StepsStopped)) this.options.log?.(`the light cone could not be built: ${(e as Error).message}`);
        // Failed while still wanted: the next light tries again.
        if (wanted()) this.graphBuilding = null;
      },
    );
  }

  private stopWatching(): void {
    if (this.timers.poll) clearInterval(this.timers.poll);
    if (this.timers.soon) clearTimeout(this.timers.soon);
    if (this.timers.publish) clearTimeout(this.timers.publish);
    this.timers = { poll: null, soon: null, publish: null };
    this.unwatch();
  }

  private unwatch(): void {
    this.watcher?.close();
    this.watcher = null;
    this.watched = null;
  }

  private rewatch(): void {
    const folder = this.folder;
    if (!folder) return;
    const identity = folder.identity();
    if (this.watcher && identity === this.watched) return;
    this.unwatch();
    if (identity === null) return;
    try {
      const watcher = watchFolder(folder.path, { persistent: false }, () => this.soon());
      // A folder that goes away can end the watch with an error: the poll sets a new one.
      watcher.on("error", () => {
        if (this.watcher === watcher) this.unwatch();
      });
      this.watcher = watcher;
      this.watched = identity;
    } catch {
      // The poll alone then.
    }
  }

  private soon(): void {
    if (this.timers.soon || this.closed) return;
    this.timers.soon = setTimeout(() => {
      this.timers.soon = null;
      this.read();
    }, 50);
    this.timers.soon.unref();
  }

  private tick(): void {
    if (!this.folder) return;
    // Before reading: a run that is gone now was not running beside the lines read now.
    this.lookAtProcesses();
    this.read();
    this.rewatch();
    const now = this.now();
    if (now - this.ageCheckedAt >= TRAIL_AGE_CHECK_MS) {
      this.ageCheckedAt = now;
      this.forgetOld(now);
      // Ages change and seeds of the cone grow old.
      if (this.trail) this.schedule();
    }
    this.timeline.tick();
    if (now - this.siblingsScannedAt >= TRAIL_SIBLINGS_SCAN_MS) this.scanSiblings();
    if (now - this.cleanedAt >= TRAIL_CLEAN_MS) {
      this.cleanedAt = now;
      this.folder.clean(now);
    }
  }

  private forgetOld(now: number): void {
    // Not while the lines are being laid onto a model: the build walks them by their place.
    if (this.building) return;
    const from = now - TRAIL_AGE_LIMITS_MS.earlier;
    if (this.kept.some((k) => k.line.time < from)) this.kept = this.kept.filter((k) => k.line.time >= from);
    if (this.kept.length > TRAIL_LINES_KEPT) this.kept.splice(0, this.kept.length - TRAIL_LINES_KEPT);
  }

  /** An agent's run is over when the process that wrote its lines is gone; without a process ID nobody knows. */
  private hasEnded(key: string): boolean {
    if (this.gone.has(key)) return true;
    const pid = this.pids.get(key);
    if (pid === undefined || (this.options.alive ?? processRuns)(pid)) return false;
    this.gone.add(key);
    return true;
  }

  /** Notes which runs are at work now; one that is gone stays gone (its process ID may be another's later). */
  private lookAtProcesses(): void {
    const now = this.now();
    for (const key of this.pids.keys()) if (!this.hasEnded(key)) this.seenRunning.set(key, now);
  }

  /** Was the earlier run still at work when the later one's process had long started? Then they are two agents. */
  private ranBeside(earlier: string, later: string): boolean {
    const seen = this.seenRunning.get(earlier);
    const start = this.starts.get(later);
    return seen !== undefined && start !== undefined && seen > start + TRAIL_HANDOVER_MS;
  }

  /** Looks for the folders of other copies of the solution (they come and go with worktrees). */
  private scanSiblings(): void {
    const folder = this.folder;
    const filter = this.siblingFilter;
    if (!folder || !filter) return;
    this.siblingsScannedAt = this.now();
    const paths = siblingTrailFolders(folder.path);
    this.siblings = this.siblingReaders.update(paths, this.now());
    this.timeline.siblingFolders(paths, filter);
  }

  /** Reads what the files gained and takes the lines. */
  read(): void {
    const folder = this.folder;
    if (!folder || this.closed) return;
    const result = folder.read(this.now());
    if (result.recreated) this.unwatch();
    this.take(result.lines);
    let more = result.more;
    const filter = this.siblingFilter;
    for (const sibling of this.siblings.values()) {
      const r = sibling.read(this.now());
      more ||= r.more;
      if (!filter || r.lines.length === 0) continue;
      const ours = r.lines.filter((l) => filter.footprint(l.line, l.track));
      if (ours.length > 0 && !this.siblingsTold) {
        this.siblingsTold = true;
        this.options.log?.("footprints of this solution come also from the trail folder of another copy of it (a worktree or clone)");
      }
      this.take(ours);
    }
    const moreEvents = this.timeline.read();
    // The timeline places its calls with the trail's placer: laid out also when only events are there.
    if (!this.trail && this.timeline.hasLines) this.build();
    if (more || moreEvents) this.soon();
  }

  private take(read: readonly TrailReadLine[]): void {
    if (read.length === 0) return;
    const now = this.now();
    let added = false;
    for (const r of read) {
      const line = cleanTrailLine(r.line, now);
      if (now - line.time > TRAIL_AGE_LIMITS_MS.earlier) continue;
      const kept = { line, track: r.track };
      if (isOwnTrack(kept, this.own)) continue;
      this.kept.push(kept);
      this.timeline.footprint(line, r.track);
      const file = readTrailFileName(`${r.track}.jsonl`);
      const pid = line.pid ?? file?.pid;
      const key = trailAgentKey(line);
      if (pid !== undefined && pid > 0) this.pids.set(key, pid);
      this.starts.set(key, Math.min(this.starts.get(key) ?? Infinity, file?.started ?? line.time));
      if (this.trail) {
        this.trail.add(line);
        added = true;
      }
    }
    this.lookAtProcesses();
    if (!this.building && this.kept.length > TRAIL_LINES_KEPT) this.kept.splice(0, this.kept.length - TRAIL_LINES_KEPT);
    if (!this.trail && this.kept.length > 0) this.build();
    if (added) {
      this.schedule();
      this.light();
    }
  }

  private schedule(): void {
    if (this.closed || this.timers.publish) return;
    const wait = Math.max(0, this.sentAt + (this.options.publishMs ?? TRAIL_PUBLISH_MS) - performance.now());
    this.timers.publish = setTimeout(() => {
      this.timers.publish = null;
      this.send();
    }, wait);
    this.timers.publish.unref();
  }

  /** The message for the windows as of now. */
  message(): ServerMessage & { type: "trail" } {
    if (!this.setup) return { type: "trail", trail: null };
    const wire = this.wire(this.now());
    return { type: "trail", trail: wire, setup: this.setup };
  }

  private wire(now: number): TrailWire {
    const { trail, shown } = this;
    const empty: TrailWire = {
      view: { at: now, agents: [], buildings: [], counts: { lines: 0, shown: 0, earlier: 0, otherSolution: 0, unplaced: 0, missingIds: 0, beyond: 0, empty: 0, failed: 0, skipped: 0 } },
      cone: { seeds: [], buildings: [], overMax: 0, overFanout: 0 },
      names: {},
      tools: {},
      floors: {},
    };
    if (!trail || !shown) return empty;
    const view: TrailView = trail.view(now);
    const more = view.buildings.length - TRAIL_BUILDINGS_SENT;
    if (more > 0) view.buildings = view.buildings.slice(0, TRAIL_BUILDINGS_SENT);
    const names: Record<string, string> = {};
    const tools: Record<string, string[]> = {};
    const floors: Record<string, [number, number]> = {};
    const name = (id: string) => (names[id] ??= trail.placer.label(id));
    for (const b of view.buildings) {
      if (b.floors.length > FLOORS_SENT) b.floors = b.floors.slice(0, FLOORS_SENT);
      const count = new Map<string, number>();
      for (const id of [b.type, ...b.floors.map((f) => f.member)]) {
        for (const [tool, n] of trail.symbol(id)?.tools ?? []) count.set(tool, (count.get(tool) ?? 0) + n);
      }
      tools[b.type] = [...count.entries()].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1)).slice(0, TOOLS_SENT).map(([t]) => t);
      if (b.floors.length === 0) continue;
      const shares = memberShares(shown.membersOf(b.type));
      for (const f of b.floors) {
        name(f.member);
        const share = shares.get(f.member);
        if (share) floors[f.member] = share;
      }
    }
    for (const a of view.agents) {
      if (a.lastRead.length > LAST_READ_SENT) a.lastRead = a.lastRead.slice(0, LAST_READ_SENT);
      for (const id of a.lastRead) name(id);
    }
    const cone: LightCone = this.graph ? lightCone(this.graph, trailConeSeeds(trail, now)) : empty.cone;
    return { view, cone, names, tools, floors, ...(more > 0 ? { more } : {}) };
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
    this.light();
  }

  /** Reads now and waits until the lines are laid onto the model and the cone built (`look`, tests). */
  async settled(): Promise<void> {
    for (let i = 0; i < 20; i++) {
      this.read();
      if (!this.timers.soon) break;
      clearTimeout(this.timers.soon);
      this.timers.soon = null;
    }
    while (this.building) await this.building;
    this.light();
    while (this.graphBuilding) await this.graphBuilding;
  }

  /**
   * What `look` says: what the agents read last; once per solution, how to get footprints when there are none. No path of
   * this machine goes to the agent: the window shows the folder.
   */
  async lookLines(): Promise<string[]> {
    if (!this.folder || !this.setup) return [];
    await this.settled();
    const now = this.now();
    const lines = this.trail ? trailLookLines(this.trail, now) : [];
    if (lines.length > 0) return lines;
    if (this.hinted || this.setup.way !== "agent" || this.kept.length > 0 || !this.folder.isEmpty()) return [];
    this.hinted = true;
    return [`No footprints of your reading yet. To show them in the city, the user adds ${TRAIL_ENV_VARIABLE} to the AICB entry of your MCP configuration and restarts you; the window's Agent panel has the snippet with the folder.`];
  }

  /** The card's line of a building, or null. */
  cardLine(type: string): string | null {
    return this.trail ? trailCardLine(this.trail, type, this.now()) : null;
  }

  close(): void {
    this.closed = true;
    this.generation++;
    this.stopWatching();
    this.timeline.close();
  }
}

const shareCache = new WeakMap<readonly Member[], Map<string, [number, number]>>();

/**
 * Where each member stands in its building: shares of the height from the top, in the order of the source (file after
 * file), each as tall as its lines. Members without known lines come last, as in the opened building.
 */
export function memberShares(members: readonly Member[]): Map<string, [number, number]> {
  const known = shareCache.get(members);
  if (known) return known;
  const placed = (m: Member) => m.file !== null && m.start > 0 && m.end >= m.start;
  const order = [...members].sort((a, b) => Number(placed(b)) - Number(placed(a)) || (a.file ?? 0) - (b.file ?? 0) || a.start - b.start);
  const weight = (m: Member) => (placed(m) ? m.end - m.start + 1 : Math.max(1, m.loc));
  const total = order.reduce((n, m) => n + weight(m), 0);
  const out = new Map<string, [number, number]>();
  let at = 0;
  const round = (x: number) => Math.round(x * 10_000) / 10_000;
  for (const m of order) {
    const w = weight(m);
    out.set(m.id, [round(at / total), round((at + w) / total)]);
    at += w;
  }
  shareCache.set(members, out);
  return out;
}
