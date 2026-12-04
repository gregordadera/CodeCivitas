/**
 * The agent's trail: which symbols of the shown city the agents read or asked about, when, how
 * often, with which tools, and which agent. Lines come from `agent-trail-read.ts`; this module places them in the
 * model (`TrailPlacer`), gathers them per symbol and per agent (`AgentTrail`), ages them, and writes the words for
 * `look` and a building's card. Pure: no clock (the caller passes `now`), no file system.
 *
 * Placing never guesses (the trap of a trail): a line counts for the shown solution only when it names that solution
 * (path compared without case and slash kind), or, when it names none, when every name it asked resolves to exactly one
 * symbol of the model and its IDs, if any, are all in the model. A line of an older revision is shown as "from an
 * earlier state"; IDs the model does not have are counted, never drawn.
 */

import type { Member, Model, TypeNode } from "./model.js";
import type { TrailLine } from "./agent-trail-read.js";

// --- Placing ---------------------------------------------------------------------------------------------------------

/** A solution path as a key: one slash kind, no case, no doubled or trailing slashes, no `\\?\` prefix. */
export function trailPathKey(path: string): string {
  return path
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\/\/\?\//, "")
    .replace(/(?!^)\/{2,}/g, "/")
    .replace(/\/+$/, "")
    .toLowerCase();
}

/** Where a line belongs. */
export type TrailPlace =
  | {
      state: "shown";
      /** Model IDs (types and members) of the line, in the line's order, each once. */
      ids: string[];
      /** The line names a revision other than the model's: what the agent read was an earlier state of the code. */
      earlier: boolean;
      /** How the line was placed: by its solution, or (no solution) by its names. */
      by: "solution" | "names";
      /** IDs of the line the model does not have (renamed, removed, or of a part the model leaves out). */
      missing: number;
      /** Symbols the call had beyond the listed ones (`symbolsTotal`). */
      beyond: number;
    }
  | { state: "otherSolution" }
  | {
      state: "unplaced";
      /** Why a line without solution was not placed: a name with several or no symbols, no names, or IDs not in the model. */
      reason: "ambiguous" | "notFound" | "noNames" | "foreignIds";
    };

/** One name an agent asked, resolved: the model symbols it can mean. */
const MAX_NAME_CANDIDATES = 10;

/** A type name without type parameters ("Repo<T>", "Repo`1" become "Repo"). */
function plainName(name: string): string {
  if (!name.includes("<") && !name.includes("`")) return name.trim();
  return name.replace(/<[^<>]*(<[^<>]*>[^<>]*)*>/g, "").replace(/`\d+/g, "").trim();
}

/** "A.B.C" → "C"; a parameter type for comparing ("System.String" and "string" stay different). */
const lastSegment = (s: string): string => {
  const p = plainName(s);
  const i = p.lastIndexOf(".");
  return i < 0 ? p : p.slice(i + 1);
};

/** The parameter list of a member ID or asked name ("M(A.B, int)" → ["b", "int"]), null without parentheses. */
function paramKeys(text: string): string[] | null {
  const open = text.indexOf("(");
  if (open < 0 || !text.endsWith(")")) return null;
  const inner = text.slice(open + 1, -1).trim();
  if (inner === "") return [];
  // Split at commas outside type arguments.
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (c === "<" || c === "[" || c === "(") depth++;
    else if (c === ">" || c === "]" || c === ")") depth--;
    else if (c === "," && depth === 0) {
      parts.push(inner.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(inner.slice(start));
  return parts.map((p) => lastSegment(p.trim().replace(/^(ref|out|in|params|this)\s+/, "")).toLowerCase());
}

/**
 * Places footprint lines in one model. Built once per model (a server keeps it with the model); placing a line with a
 * solution is a few map lookups, a line without one resolves its names (built on first use).
 */
export class TrailPlacer {
  readonly solutionKey: string;
  /** The solution filter the model was made through (`source.filter`), as a key; null without one. */
  readonly filterKey: string | null;
  readonly revision: string | undefined;
  readonly types: Map<string, TypeNode>;
  readonly members: Map<string, Member>;
  private names: { typesBySimple: Map<string, TypeNode[]>; membersByName: Map<string, Member[]>; plain: Map<string, string> } | null = null;

  /** `maps`: the type and member lookups when they were built in pieces (`trailPlacerSteps`). */
  constructor(model: Model, maps?: { types: Map<string, TypeNode>; members: Map<string, Member> }) {
    this.solutionKey = trailPathKey(model.source.solution);
    const filter = model.source.filter;
    this.filterKey = typeof filter === "string" && filter !== "" ? trailPathKey(filter) : null;
    this.revision = model.source.revision;
    if (maps) {
      this.types = maps.types;
      this.members = maps.members;
      return;
    }
    this.types = new Map();
    this.members = new Map();
    for (const t of model.types) this.types.set(t.id, t);
    for (const m of model.members ?? []) this.members.set(m.id, m);
  }

  has(id: string): boolean {
    return this.types.has(id) || this.members.has(id);
  }

  /** The type an ID stands on: the type itself, or the declaring type of a member. */
  buildingOf(id: string): string | undefined {
    if (this.types.has(id)) return id;
    return this.members.get(id)?.type;
  }

  /** A short name for people: "Type" or "Type.Member". */
  label(id: string): string {
    const t = this.types.get(id);
    if (t) return t.name;
    const m = this.members.get(id);
    if (m) {
      const owner = this.types.get(m.type);
      return owner ? `${owner.name}.${m.name}` : m.name;
    }
    return id;
  }

  place(line: TrailLine): TrailPlace {
    if (line.solution !== undefined) {
      // A model made through a solution filter is also that of a session opened on the filter.
      const key = trailPathKey(line.solution);
      if (key !== this.solutionKey && key !== this.filterKey) return { state: "otherSolution" };
      return this.shown(line, "solution");
    }
    if (line.asked.length === 0) return { state: "unplaced", reason: "noNames" };
    const resolved = new Set<string>();
    for (const name of line.asked) {
      const hits = this.resolve(name);
      if (hits.length === 0) return { state: "unplaced", reason: "notFound" };
      if (hits.length > 1) return { state: "unplaced", reason: "ambiguous" };
      resolved.add(hits[0]!);
    }
    if (line.symbols.length > 0) {
      // IDs of another solution would not be in the model; and every name must mean one of the line's own IDs.
      if (!line.symbols.every((id) => this.has(id))) return { state: "unplaced", reason: "foreignIds" };
      const own = new Set(line.symbols);
      for (const id of resolved) if (!own.has(id)) return { state: "unplaced", reason: "foreignIds" };
      return this.shown(line, "names");
    }
    return { state: "shown", ids: [...resolved], earlier: false, by: "names", missing: 0, beyond: 0 };
  }

  private shown(line: TrailLine, by: "solution" | "names"): TrailPlace {
    const ids: string[] = [];
    const seen = new Set<string>();
    let missing = 0;
    for (const id of line.symbols) {
      if (seen.has(id)) continue;
      seen.add(id);
      if (this.has(id)) ids.push(id);
      else missing++;
    }
    const earlier = line.revision !== undefined && this.revision !== undefined && line.revision !== this.revision;
    const beyond = line.symbolsTotal !== undefined ? Math.max(0, line.symbolsTotal - line.symbols.length) : 0;
    return { state: "shown", ids, earlier, by, missing, beyond };
  }

  /**
   * The model symbols an asked name can mean, at most `MAX_NAME_CANDIDATES` + 1 (enough to tell one from several):
   * an ID; a type by its qualified name or the end of it ("Billing.Invoice", "Invoice"); a member by
   * "<type or end of it>.<name>", by a bare name, optionally with parameter types ("Mix(ColorMixRequest)").
   */
  resolve(name: string): string[] {
    if (this.has(name)) return [name];
    const n = this.nameIndex();
    const paren = name.indexOf("(");
    const base = plainName(paren < 0 ? name : name.slice(0, paren)).trim();
    if (base === "") return [];
    const params = paren < 0 ? null : paramKeys(name);
    const dot = base.lastIndexOf(".");
    const last = dot < 0 ? base : base.slice(dot + 1);
    const prefix = dot < 0 ? "" : base.slice(0, dot);
    const out: string[] = [];
    const matchesType = (t: TypeNode, want: string): boolean => {
      const plain = n.plain.get(t.id)!;
      return plain === want || plain.endsWith("." + want);
    };
    if (params === null) {
      for (const t of n.typesBySimple.get(last) ?? []) {
        if (matchesType(t, base)) out.push(t.id);
        if (out.length > MAX_NAME_CANDIDATES) return out;
      }
    }
    for (const m of n.membersByName.get(last) ?? []) {
      if (prefix !== "") {
        const owner = this.types.get(m.type);
        if (!owner || !matchesType(owner, prefix)) continue;
      }
      if (params !== null) {
        const own = paramKeys(m.id);
        if (!own || own.length !== params.length || own.some((p, i) => p !== params[i])) continue;
      }
      // A type's name means the type, not also its constructors (C# names them like the type).
      if (m.kind === "constructor" && params === null && prefix === "" && out.includes(m.type)) continue;
      out.push(m.id);
      if (out.length > MAX_NAME_CANDIDATES) return out;
    }
    return out;
  }

  private nameIndex() {
    if (this.names) return this.names;
    const typesBySimple = new Map<string, TypeNode[]>();
    const membersByName = new Map<string, Member[]>();
    const plain = new Map<string, string>();
    for (const t of this.types.values()) {
      const p = plainName(t.qualifiedName);
      plain.set(t.id, p);
      const simple = lastSegment(p);
      const list = typesBySimple.get(simple);
      if (list) list.push(t);
      else typesBySimple.set(simple, [t]);
    }
    for (const m of this.members.values()) {
      const key = plainName(m.name);
      const list = membersByName.get(key);
      if (list) list.push(m);
      else membersByName.set(key, [m]);
    }
    return (this.names = { typesBySimple, membersByName, plain });
  }
}

/** `new TrailPlacer(model)` in pieces, for a large model: yields between them so a server stays responsive. */
export function* trailPlacerSteps(model: Model): Generator<void, TrailPlacer, undefined> {
  const types = new Map<string, TypeNode>();
  const members = new Map<string, Member>();
  let n = 0;
  for (const t of model.types) {
    types.set(t.id, t);
    if ((++n & 4095) === 0) yield;
  }
  for (const m of model.members ?? []) {
    members.set(m.id, m);
    if ((++n & 4095) === 0) yield;
  }
  return new TrailPlacer(model, { types, members });
}

// --- Ageing ----------------------------------------------------------------------------------------------------------

export const TRAIL_AGES = ["fresh", "recent", "earlier", "old"] as const;
export type TrailAge = (typeof TRAIL_AGES)[number];

/**
 * Where the ages change, in ms. An agent calls its tools every few seconds while it works on a step, so a minute is
 * "the step it is at now" (fresh); a task of one prompt takes some minutes, so ten minutes is "this task" (recent);
 * two hours covers a working session (earlier). Older footprints are kept in the counts but not drawn.
 */
export const TRAIL_AGE_LIMITS_MS = { fresh: 60_000, recent: 10 * 60_000, earlier: 2 * 60 * 60_000 } as const;

export function trailAge(last: number, now: number): TrailAge {
  const d = Math.max(0, now - last);
  if (d < TRAIL_AGE_LIMITS_MS.fresh) return "fresh";
  if (d < TRAIL_AGE_LIMITS_MS.recent) return "recent";
  if (d < TRAIL_AGE_LIMITS_MS.earlier) return "earlier";
  return "old";
}

// --- Agents ----------------------------------------------------------------------------------------------------------

/** The name of an agent for people, from the MCP client name: "Claude", "Codex", "OpenCode", or the name as given. */
export function trailAgentName(client: string | undefined): string {
  if (!client) return "An agent";
  const c = client.toLowerCase();
  if (c.includes("codecivitas")) return "CodeCivitas";
  if (c.includes("claude")) return "Claude";
  if (c.includes("codex")) return "Codex";
  if (c.includes("opencode")) return "OpenCode";
  if (c.includes("cursor")) return "Cursor";
  if (c.includes("copilot")) return "Copilot";
  return client;
}

/** The key of an agent: its client and its provider session (two Claude windows are two agents). */
export function trailAgentKey(line: Pick<TrailLine, "client" | "session">): string {
  return `${line.client ?? ""}|${line.session}`;
}

// --- The trail -------------------------------------------------------------------------------------------------------

/** How often and when one symbol was read. */
export interface TrailSymbol {
  id: string;
  first: number;
  last: number;
  count: number;
  /** Calls per tool. */
  tools: Map<string, number>;
  /** Per agent key: calls and the last time. */
  agents: Map<string, { count: number; last: number }>;
  /** Every call that named it read an earlier state of the code. */
  earlierOnly: boolean;
  /** Calls that failed (`ok: false`). */
  failed: number;
}

/** One call, as remembered for "read last". */
export interface TrailCall {
  time: number;
  tool: string;
  agent: string;
  ids: string[];
  /** The names asked, when the call found no symbol of the model. */
  asked: string[];
  /** The provider says none of the names exists (`found: 0`). */
  notThere?: true;
  earlier: boolean;
  ok: boolean;
}

interface AgentState {
  key: string;
  client?: string;
  session: string;
  first: number;
  last: number;
  calls: number;
  /** The last calls, newest last. */
  recent: TrailCall[];
}

/** Counters of what the trail read, for `look` and a status line. */
export interface TrailCounts {
  /** Lines read for this trail (all solutions). */
  lines: number;
  /** Lines placed in the shown city. */
  shown: number;
  /** Placed lines of an earlier revision. */
  earlier: number;
  /** Lines of another solution (left out). */
  otherSolution: number;
  /** Lines without solution whose names were not unique in the model or not in it (left out, not guessed). */
  unplaced: number;
  /** IDs of placed lines the model does not have. */
  missingIds: number;
  /** Symbols beyond the 32 a line lists. */
  beyond: number;
  /** Placed calls that named no symbol of the model (a name that was not found). */
  empty: number;
  /** Placed calls that failed. */
  failed: number;
  /** Lines of clients the trail was told to leave out (`skipClients`). */
  skipped: number;
}

export interface AgentTrailOptions {
  /**
   * MCP client names whose lines are counted, not drawn (compared without case). A server that starts AICB itself
   * (way 2) may leave out the calls it made for its window: they are not the agent's.
   */
  skipClients?: readonly string[];
  /**
   * True when the run behind an agent key is known to be over (its process is gone). A later run of the same name that
   * started after it then counts as the same agent: one entry, one number. Unknown counts as still running.
   */
  ended?: (key: string) => boolean;
  /**
   * True when the run behind `earlier` is known to have still been running while the one behind `later` was already
   * there: two agents at work, never one restarted, also once the first has ended. The order of
   * their lines alone cannot say that: the second may write its first line after the last one of the first.
   */
  overlapped?: (earlier: string, later: string) => boolean;
}

/** How many calls an agent keeps for "read last". */
const RECENT_CALLS = 8;

/**
 * The trail of the agents in one model. `add` takes lines in any order (two files read side by side); the newest time
 * wins. Memory is bounded by the model's symbols and a few calls per agent.
 */
export class AgentTrail {
  readonly placer: TrailPlacer;
  private readonly symbols = new Map<string, TrailSymbol>();
  private readonly agents = new Map<string, AgentState>();
  readonly counts: TrailCounts = { lines: 0, shown: 0, earlier: 0, otherSolution: 0, unplaced: 0, missingIds: 0, beyond: 0, empty: 0, failed: 0, skipped: 0 };
  /** Grows with every change: a server sends a new view only when it moved. */
  version = 0;

  private readonly skip: Set<string>;
  private readonly ended: (key: string) => boolean;
  private readonly overlapped: (earlier: string, later: string) => boolean;

  constructor(modelOrPlacer: Model | TrailPlacer, options: AgentTrailOptions = {}) {
    this.placer = modelOrPlacer instanceof TrailPlacer ? modelOrPlacer : new TrailPlacer(modelOrPlacer);
    this.skip = new Set((options.skipClients ?? []).map((c) => c.toLowerCase()));
    this.ended = options.ended ?? (() => false);
    this.overlapped = options.overlapped ?? (() => false);
  }

  /** Takes one line; the place says where it went (`null`: a client left out). */
  add(line: TrailLine): TrailPlace | null {
    this.counts.lines++;
    if (line.client !== undefined && this.skip.has(line.client.toLowerCase())) {
      this.counts.skipped++;
      return null;
    }
    const place = this.placer.place(line);
    if (place.state === "otherSolution") {
      this.counts.otherSolution++;
      return place;
    }
    if (place.state === "unplaced") {
      this.counts.unplaced++;
      return place;
    }
    this.version++;
    const c = this.counts;
    c.shown++;
    if (place.earlier) c.earlier++;
    c.missingIds += place.missing;
    c.beyond += place.beyond;
    // Nothing was read where the provider says the names are not there (`found: 0`), nor by a failed call that names no
    // symbol: no footprint, also where a name without solution would resolve here.
    const ids = line.found === 0 || (!line.ok && line.symbols.length === 0) ? [] : place.ids;
    if (ids.length === 0) c.empty++;
    if (!line.ok) c.failed++;
    const key = trailAgentKey(line);
    for (const id of ids) {
      let s = this.symbols.get(id);
      if (!s) {
        s = { id, first: line.time, last: line.time, count: 0, tools: new Map(), agents: new Map(), earlierOnly: true, failed: 0 };
        this.symbols.set(id, s);
      }
      s.count++;
      s.first = Math.min(s.first, line.time);
      s.last = Math.max(s.last, line.time);
      s.tools.set(line.tool, (s.tools.get(line.tool) ?? 0) + 1);
      const a = s.agents.get(key);
      if (a) {
        a.count++;
        a.last = Math.max(a.last, line.time);
      } else s.agents.set(key, { count: 1, last: line.time });
      if (!place.earlier) s.earlierOnly = false;
      if (!line.ok) s.failed++;
    }
    let agent = this.agents.get(key);
    if (!agent) {
      agent = { key, session: line.session, first: line.time, last: line.time, calls: 0, recent: [] };
      if (line.client !== undefined) agent.client = line.client;
      this.agents.set(key, agent);
    }
    agent.calls++;
    agent.first = Math.min(agent.first, line.time);
    agent.last = Math.max(agent.last, line.time);
    const call: TrailCall = { time: line.time, tool: line.tool, agent: key, ids, asked: ids.length === 0 ? line.asked.slice(0, 4) : [], earlier: place.earlier, ok: line.ok };
    if (line.found === 0) call.notThere = true;
    // Keep the newest calls in time order, also when lines arrive out of order.
    let i = agent.recent.length;
    while (i > 0 && agent.recent[i - 1]!.time > call.time) i--;
    agent.recent.splice(i, 0, call);
    if (agent.recent.length > RECENT_CALLS) agent.recent.shift();
    return place;
  }

  symbol(id: string): TrailSymbol | undefined {
    return this.symbols.get(id);
  }

  /** All symbols, newest first (ties by ID). */
  allSymbols(): TrailSymbol[] {
    return [...this.symbols.values()].sort((a, b) => b.last - a.last || (a.id < b.id ? -1 : 1));
  }

  /**
   * The view at `now`: agents and buildings that are not old, and the counters. Plain JSON, ready for a protocol.
   * A building is a type; a member's footprint is a floor of its type's building.
   */
  view(now: number): TrailView {
    const agents = [...this.agents.values()]
      .filter((a) => trailAge(a.last, now) !== "old")
      .sort((a, b) => a.first - b.first || (a.key < b.key ? -1 : 1));
    // A run that started after an earlier one of the same name was over takes its place: a restarted agent.
    const seats: AgentState[][] = [];
    for (const a of agents) {
      let taken: AgentState[] | undefined;
      for (const seat of seats) {
        const before = seat[seat.length - 1]!;
        if (trailAgentName(before.client) !== trailAgentName(a.client) || before.last > a.first || !this.ended(before.key) || this.overlapped(before.key, a.key)) continue;
        if (!taken || before.last > taken[taken.length - 1]!.last) taken = seat;
      }
      if (taken) taken.push(a);
      else seats.push([a]);
    }
    // Two agents of the same name (two Claude windows) are told apart by a number, in the order they started.
    const byName = new Map<string, number>();
    for (const [first] of seats) byName.set(trailAgentName(first!.client), (byName.get(trailAgentName(first!.client)) ?? 0) + 1);
    const seen = new Map<string, number>();
    /** Every run's key to the key its agent is shown by, the newest run. */
    const shownAs = new Map<string, string>();
    const agentViews: TrailAgentView[] = seats.map((runs) => {
      const a = runs[runs.length - 1]!;
      const name = trailAgentName(a.client);
      const n = (seen.get(name) ?? 0) + 1;
      seen.set(name, n);
      for (const run of runs) shownAs.set(run.key, a.key);
      const lastCall = a.recent[a.recent.length - 1];
      const v: TrailAgentView = {
        key: a.key,
        label: byName.get(name)! > 1 ? `${name} #${n}` : name,
        session: a.session,
        last: a.last,
        age: trailAge(a.last, now),
        calls: runs.reduce((sum, run) => sum + run.calls, 0),
        lastRead: lastCall ? lastCall.ids : [],
        lastTool: lastCall ? lastCall.tool : "",
      };
      if (a.client !== undefined) v.client = a.client;
      if (runs.length > 1) v.before = runs.slice(0, -1).map((run) => run.key);
      return v;
    });
    agentViews.sort((a, b) => b.last - a.last || (a.key < b.key ? -1 : 1));

    const buildings = new Map<string, TrailBuilding>();
    for (const s of this.symbols.values()) {
      const age = trailAge(s.last, now);
      if (age === "old") continue;
      const type = this.placer.buildingOf(s.id);
      if (!type) continue;
      let b = buildings.get(type);
      if (!b) {
        b = { type, last: s.last, age, count: 0, floors: [], agents: [], earlier: true };
        buildings.set(type, b);
      }
      b.count += s.count;
      if (s.last > b.last) {
        b.last = s.last;
        b.age = age;
      }
      if (!s.earlierOnly) b.earlier = false;
      for (const k of s.agents.keys()) {
        const key = shownAs.get(k) ?? k;
        if (!b.agents.includes(key)) b.agents.push(key);
      }
      const mark: TrailMark = { last: s.last, age, count: s.count };
      if (s.earlierOnly) mark.earlier = true;
      if (s.id === type) b.own = mark;
      else b.floors.push({ member: s.id, ...mark });
    }
    const list = [...buildings.values()];
    for (const b of list) {
      b.floors.sort((x, y) => y.last - x.last || (x.member < y.member ? -1 : 1));
      b.agents.sort();
      if (!b.earlier) delete (b as { earlier?: boolean }).earlier;
    }
    list.sort((a, b) => b.last - a.last || (a.type < b.type ? -1 : 1));
    return { at: now, agents: agentViews, buildings: list, counts: { ...this.counts } };
  }

  /** The last calls of an agent, newest last. */
  recentCalls(key: string): readonly TrailCall[] {
    return this.agents.get(key)?.recent ?? [];
  }
}

/** When and how often, for a building or one of its floors. */
export interface TrailMark {
  last: number;
  age: TrailAge;
  count: number;
  /** Every call read an earlier state of the code. */
  earlier?: boolean;
}

/** A building (a type) with footprints: of the type itself (`own`) and of its members (`floors`). */
export interface TrailBuilding {
  type: string;
  /** The newest footprint of the type or a member. */
  last: number;
  age: TrailAge;
  /** Calls on the type and its members together. */
  count: number;
  own?: TrailMark;
  /** Members with footprints, newest first. */
  floors: ({ member: string } & TrailMark)[];
  /** Keys of the agents that read it, sorted. */
  agents: string[];
  /** Every footprint is of an earlier state. */
  earlier?: boolean;
}

export interface TrailAgentView {
  key: string;
  /** "Claude", "Codex", "OpenCode"; "Claude #2" when two of a name are at work. */
  label: string;
  client?: string;
  session: string;
  last: number;
  age: TrailAge;
  calls: number;
  /** IDs of its last call. */
  lastRead: string[];
  lastTool: string;
  /** Keys of earlier runs of this agent that are over (it was restarted); `calls` counts them too. */
  before?: string[];
}

export interface TrailView {
  at: number;
  /** Agents with footprints that are not old, newest first. */
  agents: TrailAgentView[];
  /** Buildings with footprints that are not old, newest first. */
  buildings: TrailBuilding[];
  counts: TrailCounts;
}

// --- Words -----------------------------------------------------------------------------------------------------------

/** "just now", "40 s ago", "3 min ago", "2 h ago". */
export function trailAgo(last: number, now: number): string {
  const s = Math.max(0, Math.round((now - last) / 1000));
  if (s < 10) return "just now";
  if (s < 60) return `${s} s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  return `${Math.round(m / 60)} h ago`;
}

/** At most this many names in one sentence of `look`. */
const LOOK_NAMES = 6;

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

function names(ids: readonly string[], label: (id: string) => string): string {
  const shown = ids.slice(0, LOOK_NAMES).map(label);
  return ids.length > LOOK_NAMES ? `${shown.join(", ")} and ${ids.length - LOOK_NAMES} more` : shown.join(", ");
}

/**
 * The trail in `look`: per agent what it read last, then the counters. Names, no IDs. Empty when nothing was read.
 * Example: "Claude read last: ColorMixerService.Mix, ColorValidationService.Validate (review_context, 12 s ago)."
 */
export function trailLookLines(trail: AgentTrail, now: number, view: TrailView = trail.view(now)): string[] {
  const label = (id: string) => trail.placer.label(id);
  const out: string[] = [];
  const recentSince = now - TRAIL_AGE_LIMITS_MS.recent;
  for (const a of view.agents) {
    const calls = trail.recentCalls(a.key);
    const last = calls[calls.length - 1];
    if (!last) continue;
    const when = `${last.tool}, ${trailAgo(last.time, now)}`;
    if (last.ids.length > 0) out.push(`${a.label} read last: ${names(last.ids, label)} (${when}${last.earlier ? ", from an earlier state of the code" : ""}).`);
    else {
      const what = last.asked.length > 0 ? last.asked.join(", ") : "a symbol";
      out.push(`${a.label} asked last for ${what}, which ${last.notThere ? "does not exist in the code" : "the city does not have"} (${when}${last.ok ? "" : ", the call failed"}).`);
    }
  }
  if (view.agents.length === 0) return out;
  const recent = view.buildings.filter((b) => b.last >= recentSince);
  const calls = view.agents.reduce((n, a) => n + a.calls, 0);
  out.push(`Footprints in the last 10 minutes: ${plural(recent.length, "building", "buildings")}; ${plural(calls, "call", "calls")} in all.`);
  const c = view.counts;
  const left: string[] = [];
  if (c.earlier > 0) left.push(`${plural(c.earlier, "call", "calls")} read an earlier state of the code`);
  if (c.missingIds > 0) left.push(`${plural(c.missingIds, "symbol is", "symbols are")} not in this city (not drawn)`);
  if (c.otherSolution > 0) left.push(`${plural(c.otherSolution, "call was", "calls were")} about another solution (left out)`);
  if (c.unplaced > 0) left.push(`${plural(c.unplaced, "call names", "calls name")} no solution and no unique symbol (left out, not guessed)`);
  if (left.length > 0) out.push(`${left.join("; ")}.`);
  return out;
}

/**
 * One line for a building's card, or null without footprints that are not old. Example:
 * "Read by Claude 3 times, last 2 min ago (review_context, find_usages); 2 members: Mix, Validate."
 */
export function trailCardLine(trail: AgentTrail, type: string, now: number, view: TrailView = trail.view(now)): string | null {
  const b = view.buildings.find((x) => x.type === type);
  if (!b) return null;
  const labels = new Map(view.agents.map((a) => [a.key, a.label] as const));
  const who = b.agents.map((k) => labels.get(k)).filter((x): x is string => x !== undefined);
  const tools = new Map<string, number>();
  for (const id of [type, ...b.floors.map((f) => f.member)]) {
    for (const [tool, n] of trail.symbol(id)?.tools ?? []) tools.set(tool, (tools.get(tool) ?? 0) + n);
  }
  const toolList = [...tools.entries()].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1)).slice(0, 3).map(([t]) => t);
  let text = `Read by ${who.length > 0 ? who.join(" and ") : "an agent"} ${b.count === 1 ? "once" : `${b.count} times`}, last ${trailAgo(b.last, now)}`;
  if (toolList.length > 0) text += ` (${toolList.join(", ")})`;
  if (b.floors.length > 0) {
    const members = b.floors.slice(0, 3).map((f) => trail.placer.members.get(f.member)?.name ?? f.member);
    text += `; ${plural(b.floors.length, "member", "members")}: ${members.join(", ")}${b.floors.length > 3 ? ", …" : ""}`;
  }
  if (b.earlier) text += "; from an earlier state of the code";
  return `${text}.`;
}
