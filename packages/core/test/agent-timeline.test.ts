// The agent's timeline in core: reading event files (pieces, rotation, an unfinished line), putting a start and its end
// together, what runs and what has no end, files to buildings, and footprints standing in where no events are written.
import { describe, expect, it } from "vitest";
import {
  AgentTimeline,
  TIMELINE_AGENT_RUNNING_MS,
  TIMELINE_CALLS_KEPT,
  TIMELINE_QUICK_RUNNING_MS,
  timelineRunningMs,
  TimelineFiles,
  TimelineReader,
  TrailPlacer,
  agentTimelineTrack,
  readTimelineFileName,
  readTimelineLine,
  sortTimelineFiles,
  type Model,
  type TimelineLine,
  type TrailLine,
  type TypeNode,
} from "../src/index.js";

const T0 = Date.parse("2026-11-28T18:00:00.000Z");
const iso = (ms: number) => new Date(T0 + ms).toISOString();
const STEM = "4242-20261128T180000Z";
const SOLUTION = "C:/Work/Paint/Paint.sln";

const aicb = (kind: "start" | "end", at: number, over: Record<string, unknown> = {}) =>
  JSON.stringify({ ev: 1, t: iso(at), kind, source: "aicb", call: "1", session: "aaaaaaaaaaaaaaaa", pid: 4242, client: "claude-code", tool: "find_symbol", asked: ["Mixer"], ...(kind === "end" ? { ok: true, ms: 50 } : {}), ...over });
const agent = (kind: "start" | "end", at: number, over: Record<string, unknown> = {}) =>
  JSON.stringify({ ev: 1, t: iso(at), kind, source: "agent", harness: "claude-code", agentSession: "s-1", call: "toolu_01", tool: "Read", cwd: "C:/Work/Paint", paths: ["C:/Work/Paint/src/Mixer.cs"], ...(kind === "end" ? { ok: true, ms: 12 } : {}), ...over });

const lineOf = (text: string): TimelineLine => {
  const r = readTimelineLine(text);
  if (r.kind !== "line") throw new Error(`not a line: ${text}`);
  return r.line;
};
const ev = (text: string, track = STEM) => {
  const line = lineOf(text);
  return { line, track: line.source === "agent" ? agentTimelineTrack(line) : track };
};

function type(name: string, path?: string): TypeNode {
  return {
    id: `t:Paint|Paint.${name}`,
    project: "p:Paint",
    ns: "Paint",
    name,
    qualifiedName: `Paint.${name}`,
    kind: "class",
    access: "public",
    files: path ? [{ path, start: 0, end: 100 }] : [],
  } as unknown as TypeNode;
}

function paintModel(): Model {
  return {
    schema: "codecivitas.model/0.1",
    source: { provider: "aicb", solution: SOLUTION, revision: "v2:00000000000000AA" },
    projects: [],
    types: [type("Mixer", "src/Mixer.cs"), { ...type("MixerPart", "src/Mixer.cs"), files: [{ path: "src/Mixer.cs", start: 10, end: 20 }] } as TypeNode, type("Blender", "C:/Work/Paint/src/Blender.cs")],
    edges: [],
  } as unknown as Model;
}

describe("reading event files", () => {
  it("knows an AICB file and its continuation by their stem, and any other safe name as another writer's", () => {
    expect(readTimelineFileName(`${STEM}.events.ndjson`)).toEqual({ kind: "aicb", stem: STEM, pid: 4242, started: T0, part: 0 });
    expect(readTimelineFileName(`${STEM}-1.events.ndjson`)).toMatchObject({ kind: "aicb", stem: STEM, part: 1 });
    expect(readTimelineFileName("agent-claude-code-s-1.events.ndjson")).toEqual({ kind: "other" });
    expect(readTimelineFileName(`${STEM}.jsonl`)).toBeNull();
    expect(readTimelineFileName("bad name.events.ndjson")).toBeNull();
    expect(readTimelineFileName(".events.ndjson")).toBeNull();
    expect(sortTimelineFiles([`${STEM}-1.events.ndjson`, "notes.txt", `${STEM}.events.ndjson`])).toEqual([`${STEM}-1.events.ndjson`, `${STEM}.events.ndjson`]);
  });

  it("checks a line: unknown versions and sources are counted, not read; a broken field drops the line", () => {
    expect(readTimelineLine(aicb("start", 0)).kind).toBe("line");
    expect(readTimelineLine(JSON.stringify({ ev: 2, t: iso(0) }))).toEqual({ kind: "version", v: "2" });
    expect(readTimelineLine(JSON.stringify({ ev: 1, t: iso(0), kind: "start", source: "robot", tool: "x" }))).toEqual({ kind: "version", v: "source:robot" });
    expect(readTimelineLine("{nope")).toEqual({ kind: "broken", reason: "json" });
    expect(readTimelineLine(aicb("start", 0, { kind: "begin" }))).toEqual({ kind: "version", v: "kind:begin" });
    expect(readTimelineLine("   ")).toEqual({ kind: "blank" });
    // A value of another shape in an end's field is left out, the line stays.
    const r = readTimelineLine(aicb("end", 0, { ms: "fast", ok: "yes" }));
    expect(r.kind === "line" && r.line.ms === undefined && r.line.ok === undefined).toBe(true);
  });

  it("cuts an unknown version or source to a short key: a foreign line cannot make a count's key large", () => {
    const long = "v".repeat(100_000);
    const version = readTimelineLine(JSON.stringify({ ev: long, t: iso(0) }));
    const source = readTimelineLine(JSON.stringify({ ev: 1, t: iso(0), kind: "start", source: long, tool: "x" }));
    expect(version).toEqual({ kind: "version", v: "v".repeat(40) });
    expect(source).toEqual({ kind: "version", v: `source:${"v".repeat(40)}` });
    const reader = new TimelineReader();
    reader.read(`${STEM}.events.ndjson`, `${JSON.stringify({ ev: long, t: iso(0) })}\n`);
    expect(Object.keys(reader.counts.versions)).toEqual(["v".repeat(40)]);
  });

  it("waits for the line break of an unfinished line, decodes UTF-8 across pieces and reads a tail once the file is finished", () => {
    const reader = new TimelineReader();
    const file = `${STEM}.events.ndjson`;
    const bytes = new TextEncoder().encode(`${aicb("start", 0, { asked: ["Färbe"] })}\r\n${aicb("end", 50)}`);
    const cut = bytes.indexOf(0xc3) + 1; // inside "ä"
    const first = reader.read(file, bytes.slice(0, cut));
    expect(first).toEqual([]);
    const second = reader.read(file, bytes.slice(cut));
    expect(second.map((r) => [r.line.kind, r.track])).toEqual([["start", STEM]]);
    expect(second[0]!.line.source === "aicb" && second[0]!.line.asked).toEqual(["Färbe"]);
    // The end has no line break yet: only when the file is finished.
    expect(reader.finish(file).map((r) => r.line.kind)).toEqual(["end"]);
    expect(reader.counts.lines).toBe(2);
  });

  it("puts an agent's lines on the track of its session, whatever the file's name", () => {
    const reader = new TimelineReader();
    const a = reader.read("agent-claude-code-s-1.events.ndjson", agent("start", 0) + "\n");
    const b = reader.read("agent-claude-code-s.events.ndjson", agent("end", 5) + "\n");
    expect(a[0]!.track).toBe("agent:claude-code|s-1");
    expect(b[0]!.track).toBe("agent:claude-code|s-1");
  });

  it("drops a line that is too long without losing the next one", () => {
    const reader = new TimelineReader();
    const file = `${STEM}.events.ndjson`;
    expect(reader.read(file, "x".repeat(300 * 1024))).toEqual([]);
    expect(reader.read(file, "x\n" + aicb("start", 0) + "\n").map((r) => r.line.kind)).toEqual(["start"]);
    expect(reader.counts.broken).toBe(1);
  });
});

describe("putting a start and its end together", () => {
  it("pairs by call within a track, also across a file and its continuation, and when the end comes first", () => {
    const reader = new TimelineReader();
    const t = new AgentTimeline();
    for (const r of reader.read(`${STEM}.events.ndjson`, aicb("start", 0) + "\n")) t.addEvent(r);
    for (const r of reader.read(`${STEM}-1.events.ndjson`, aicb("end", 50) + "\n")) t.addEvent(r);
    t.addEvent(ev(agent("end", 30)));
    t.addEvent(ev(agent("start", 20)));
    const view = t.view(T0 + 1000);
    expect(view.entries.map((e) => [e.source, e.tool, e.state, e.start, e.end, e.ms])).toEqual([
      ["agent", "Read", "done", T0 + 18, T0 + 30, 12], // begun at the end minus its duration
      ["aicb", "find_symbol", "done", T0, T0 + 50, 50],
    ]);
  });

  it("pairs calls without an id oldest first per tool, and tells a failed end", () => {
    const t = new AgentTimeline();
    t.addEvent(ev(agent("start", 0, { call: undefined, tool: "Bash" })));
    t.addEvent(ev(agent("start", 10, { call: undefined, tool: "Bash" })));
    t.addEvent(ev(agent("end", 20, { call: undefined, tool: "Bash", ok: false, ms: 20 })));
    const view = t.view(T0 + 30);
    const bash = view.entries.filter((e) => e.tool === "Bash");
    expect(bash.map((e) => [e.start, e.state, e.ms])).toEqual([
      [T0 + 10, "running", undefined],
      [T0, "failed", 20],
    ]);
  });

  it("takes an agent start's time as approximate: a pair never ends before it began, and never runs once it ended", () => {
    const t = new AgentTimeline();
    // The start's hook ran after the end's: a later time, and written after it.
    t.addEvent(ev(agent("end", 100, { call: "late", ms: 30 })));
    t.addEvent(ev(agent("start", 140, { call: "late" })));
    // Without a duration: the earlier of the two.
    t.addEvent(ev(agent("end", 200, { call: "bare", ms: undefined })));
    t.addEvent(ev(agent("start", 230, { call: "bare" })));
    const view = t.view(T0 + 1000);
    expect(view.entries.map((e) => [e.id.split("|").pop(), e.state, e.start, e.end, e.ms])).toEqual([
      ["bare", "done", T0 + 200, T0 + 200, 0],
      ["late", "done", T0 + 70, T0 + 100, 30],
    ]);
  });

  it("pairs a lone end without an id with the start that comes after it", () => {
    const t = new AgentTimeline();
    t.addEvent(ev(agent("end", 50, { call: undefined, tool: "Glob", ms: 20 })));
    t.addEvent(ev(agent("start", 60, { call: undefined, tool: "Glob" })));
    expect(t.view(T0 + 100).entries.map((e) => [e.state, e.start, e.end])).toEqual([["done", T0 + 30, T0 + 50]]);
  });

  it("keeps a call id used again (a writer that started over) as a call of its own", () => {
    const t = new AgentTimeline();
    t.addEvent(ev(aicb("start", 0)));
    t.addEvent(ev(aicb("end", 10)));
    t.addEvent(ev(aicb("start", 100)));
    expect(t.view(T0 + 200, { alive: () => true }).entries.map((e) => e.state)).toEqual(["running", "done"]);
  });
});

describe("running, or without an end", () => {
  it("an AICB call runs while its process runs, and has no end once it is gone", () => {
    const t = new AgentTimeline();
    t.addEvent(ev(aicb("start", 0)));
    expect(t.view(T0 + 1000, { alive: (pid) => pid === 4242 }).entries[0]!.state).toBe("running");
    expect(t.view(T0 + 1000, { alive: () => false }).entries[0]!.state).toBe("noEnd");
  });

  it("an AICB process seen gone stays gone: its process ID taken by another process later does not make its call run", () => {
    const t = new AgentTimeline();
    t.addEvent(ev(aicb("start", 0)));
    let runs = true;
    const alive = () => runs;
    expect(t.view(T0 + 1000, { alive }).entries[0]!.state).toBe("running");
    runs = false;
    expect(t.view(T0 + 2000, { alive }).entries[0]!.state).toBe("noEnd");
    // Windows gives the ID to another process.
    runs = true;
    expect(t.view(T0 + 3000, { alive }).entries[0]!.state).toBe("noEnd");
    // A later process of the same ID is another track: its call runs.
    t.addEvent({ ...ev(aicb("start", 4000, { call: "9" })), track: "4242-20261128T190000Z" });
    expect(t.view(T0 + 5000, { alive }).entries.map((e) => e.state)).toEqual(["running", "noEnd"]);
  });

  it("an agent's tool runs for a while, a subagent longer", () => {
    const t = new AgentTimeline();
    t.addEvent(ev(agent("start", 0, { tool: "Bash", call: "b" })));
    t.addEvent(ev(agent("start", 0, { tool: "Agent", call: "a" })));
    const soon = t.view(T0 + TIMELINE_AGENT_RUNNING_MS - 1);
    expect(soon.entries.map((e) => [e.tool, e.state]).sort()).toEqual([["Agent", "running"], ["Bash", "running"]]);
    const later = t.view(T0 + TIMELINE_AGENT_RUNNING_MS + 1);
    expect(later.entries.map((e) => [e.tool, e.state]).sort()).toEqual([["Agent", "running"], ["Bash", "noEnd"]]);
  });

  it("an agent's tool without an end stops running once the same agent starts another call (refused, blocked, cancelled)", () => {
    const t = new AgentTimeline();
    t.addEvent(ev(agent("start", 0, { call: "refused", tool: "Bash" })));
    // Tools of one message side by side: they start together, both run.
    t.addEvent(ev(agent("start", 10_000, { call: "a", tool: "Read" })));
    t.addEvent(ev(agent("start", 10_500, { call: "b", tool: "Grep" })));
    // A subagent's calls are another agent's: they stop nothing of the main one.
    t.addEvent(ev(agent("start", 20_000, { call: "sub", tool: "Read", subagent: "x1" })));
    const view = t.view(T0 + 30_000);
    const state = (id: string) => view.entries.find((e) => e.id.endsWith(`|${id}`))!.state;
    expect([state("refused"), state("a"), state("b"), state("sub")]).toEqual(["noEnd", "running", "running", "running"]);
  });

  it("a quick tool without an end and without a later call runs only a minute (blocked, then the agent asked AICB)", () => {
    const t = new AgentTimeline();
    t.addEvent(ev(agent("start", 0, { call: "grep", tool: "Grep" })));
    t.addEvent(ev(aicb("start", 5_000)));
    t.addEvent(ev(aicb("end", 5_100)));
    const state = (at: number) => t.view(T0 + at, { alive: () => true }).entries.find((e) => e.tool === "Grep")!.state;
    expect([state(TIMELINE_QUICK_RUNNING_MS - 1), state(TIMELINE_QUICK_RUNNING_MS + 1)]).toEqual(["running", "noEnd"]);
    expect([timelineRunningMs("Read"), timelineRunningMs("WebFetch"), timelineRunningMs("Bash"), timelineRunningMs("mcp__github__get_issue"), timelineRunningMs("Task")]).toEqual([60_000, 120_000, 600_000, 600_000, 3_600_000]);
  });

  it("reads a turn end, and skips a kind it does not know", () => {
    const turnEnd = { ev: 1, t: iso(0), kind: "turn-end", source: "agent", harness: "claude-code", agentSession: "s-1", cwd: "C:/Work/Paint" };
    expect(readTimelineLine(JSON.stringify(turnEnd))).toEqual({ kind: "line", line: { ...turnEnd, time: T0 } });
    expect(readTimelineLine(JSON.stringify({ ...turnEnd, source: "aicb" }))).toEqual({ kind: "version", v: "kind:turn-end" });
    expect(readTimelineLine(JSON.stringify({ ...turnEnd, kind: "pause" }))).toEqual({ kind: "version", v: "kind:pause" });
    expect(readTimelineLine(JSON.stringify({ ...turnEnd, agentSession: "" }))).toEqual({ kind: "broken", reason: "field" });
  });

  it("a turn end closes its agent's open starts up to then as refused or blocked, and never a subagent's", () => {
    const t = new AgentTimeline();
    const turnEnd = (at: number, subagent?: string) => ev(JSON.stringify({ ev: 1, t: iso(at), kind: "turn-end", source: "agent", harness: "claude-code", agentSession: "s-1", ...(subagent ? { subagent } : {}) }));
    t.addEvent(ev(agent("start", 0, { call: "guarded", tool: "Grep" })));
    t.addEvent(ev(agent("start", 100, { call: "sub", tool: "Read", subagent: "x1" })));
    t.addEvent(ev(agent("start", 200, { call: "task", tool: "Task" })));
    t.addEvent(turnEnd(300));
    t.addEvent(ev(agent("start", 400, { call: "next", tool: "Edit" })));
    const view = t.view(T0 + 500);
    const of = (id: string) => view.entries.find((e) => e.id.endsWith(`|${id}`))!;
    expect([of("guarded"), of("task")].map((e) => [e.state, e.turnEnd])).toEqual([["refused", true], ["refused", true]]);
    expect([of("sub").state, of("next").state]).toEqual(["running", "running"]);
    // The subagent's own turn end closes its start.
    t.addEvent(turnEnd(450, "x1"));
    expect(t.view(T0 + 500).entries.find((e) => e.id.endsWith("|sub"))!.state).toBe("refused");
    // The lanes have no turn of their own: only calls make a lane.
    expect(view.lanes).toHaveLength(1);
  });

  it("a turn end's close is provisional: the call's own end replaces it, whenever it arrives", () => {
    const t = new AgentTimeline();
    const turnEnd = (at: number) => ev(JSON.stringify({ ev: 1, t: iso(at), kind: "turn-end", source: "agent", harness: "claude-code", agentSession: "s-1" }));
    // Its end lands after the turn end (each line comes from a process of its own).
    t.addEvent(ev(agent("start", 10, { call: "A", tool: "Read" })));
    t.addEvent(turnEnd(11));
    expect(t.view(T0 + 11).entries[0]!.state).toBe("refused");
    t.addEvent(ev(agent("end", 12, { call: "A", tool: "Read", ok: true, ms: 2 })));
    expect(t.view(T0 + 20).entries.map((e) => [e.state, e.turnEnd])).toEqual([["done", undefined]]);
    // A lagging turn end with a later time closes a call of the next turn only until its end comes.
    t.addEvent(ev(agent("start", 30, { call: "B", tool: "Edit" })));
    t.addEvent(turnEnd(40));
    expect(t.view(T0 + 41).entries.find((e) => e.id.endsWith("|B"))!.state).toBe("refused");
    t.addEvent(ev(agent("end", 50, { call: "B", tool: "Edit", ok: false, ms: 15 })));
    expect(t.view(T0 + 60).entries.find((e) => e.id.endsWith("|B"))!.state).toBe("failed");
  });

  it("an agent tool that failed without a duration was denied before it ran: refused, without a duration", () => {
    const t = new AgentTimeline();
    t.addEvent(ev(agent("start", 0, { call: "denied", tool: "Bash" })));
    t.addEvent(ev(agent("end", 60, { call: "denied", tool: "Bash", ok: false, ms: undefined })));
    t.addEvent(ev(agent("start", 100, { call: "broke", tool: "Bash" })));
    t.addEvent(ev(agent("end", 200, { call: "broke", tool: "Bash", ok: false, ms: 90 })));
    const view = t.view(T0 + 500);
    expect(view.entries.map((e) => [e.id.split("|").pop(), e.state, e.ms, e.turnEnd])).toEqual([
      ["broke", "failed", 90, undefined],
      ["denied", "refused", undefined, undefined],
    ]);
  });

  it("a subagent keeps running while its agent goes on", () => {
    const t = new AgentTimeline();
    t.addEvent(ev(agent("start", 0, { call: "task", tool: "Task" })));
    t.addEvent(ev(agent("start", 10_000, { call: "next", tool: "Read" })));
    expect(t.view(T0 + 20_000).entries.map((e) => [e.tool, e.state])).toEqual([["Read", "running"], ["Task", "running"]]);
  });

  it("sends the newest and every running call, and counts the rest", () => {
    const t = new AgentTimeline();
    t.addEvent(ev(agent("start", 0, { call: "open", tool: "Bash" })));
    for (let i = 1; i <= 5; i++) {
      t.addEvent(ev(agent("start", i * 10, { call: `c${i}` })));
      t.addEvent(ev(agent("end", i * 10 + 5, { call: `c${i}` })));
    }
    const view = t.view(T0 + 100, { max: 2 });
    expect(view.entries.map((e) => e.state)).toEqual(["done", "done", "running"]);
    expect(view.more).toBe(3);
  });

  it("keeps the newest calls when over its bound, and trims well below it so it does not sort with every line", () => {
    const t = new AgentTimeline();
    const add = (i: number) => t.addEvent(ev(agent("end", i, { call: `c${i}` })));
    for (let i = 0; i < TIMELINE_CALLS_KEPT; i++) add(i);
    expect(t.size).toBe(TIMELINE_CALLS_KEPT);
    add(TIMELINE_CALLS_KEPT);
    const kept = t.size;
    expect(kept).toBeLessThanOrEqual(Math.ceil(TIMELINE_CALLS_KEPT * 0.9));
    const view = t.view(T0 + TIMELINE_CALLS_KEPT + 1, { max: kept });
    expect(view.entries).toHaveLength(kept);
    // The newest; the oldest are gone.
    expect(view.entries[0]!.id.endsWith(`|c${TIMELINE_CALLS_KEPT}`)).toBe(true);
    expect(view.entries[kept - 1]!.id.endsWith(`|c${TIMELINE_CALLS_KEPT - kept + 1}`)).toBe(true);
    // Room for the next lines without trimming again.
    for (let i = 1; i <= 100; i++) add(TIMELINE_CALLS_KEPT + i);
    expect(t.size).toBe(kept + 100);
  });

  it("forgets what is older than the horizon", () => {
    const t = new AgentTimeline();
    t.addEvent(ev(agent("start", 0)));
    t.addEvent(ev(agent("end", 10)));
    expect(t.view(T0 + 1000, { horizonMs: 500 }).entries).toEqual([]);
    t.forget(T0 + 500);
    expect(t.size).toBe(0);
  });
});

describe("files and symbols to buildings", () => {
  it("knows a file only by its exact path under the solution's folder", () => {
    const files = new TimelineFiles(paintModel());
    expect(files.typesOf("C:/Work/Paint/src/Mixer.cs")).toEqual(["t:Paint|Paint.Mixer", "t:Paint|Paint.MixerPart"]);
    expect(files.typesOf("c:\\work\\paint\\src\\mixer.cs")).toEqual(["t:Paint|Paint.Mixer", "t:Paint|Paint.MixerPart"]);
    expect(files.typesOf("C:/Work/Paint/src/Blender.cs")).toEqual(["t:Paint|Paint.Blender"]);
    // The same name elsewhere is not this file; a relative path is nothing.
    expect(files.typesOf("C:/Other/src/Mixer.cs")).toEqual([]);
    expect(files.typesOf("src/Mixer.cs")).toEqual([]);
    expect(files.place("C:/Work/Paint/src/Mixer.cs")).toEqual({ text: "src/Mixer.cs", type: "t:Paint|Paint.Mixer", types: 1 });
    expect(files.place("C:/Other/notes.md", "C:/Other")).toEqual({ text: "notes.md" });
  });

  it("places an agent's paths and an AICB call's symbols in the city shown, and leaves out another solution's calls", () => {
    const model = paintModel();
    const t = new AgentTimeline();
    t.addEvent(ev(agent("start", 0)));
    t.addEvent(ev(agent("end", 5)));
    t.addEvent(ev(aicb("end", 10, { call: "2", solution: SOLUTION, symbols: ["t:Paint|Paint.Blender"], found: 1 })));
    t.addEvent(ev(aicb("end", 20, { call: "3", solution: "C:/Other/Other.sln", symbols: ["t:Other|X"] })));
    t.addEvent(ev(aicb("end", 30, { call: "4", solution: SOLUTION, asked: ["Nothing"], found: 0 })));
    const view = t.view(T0 + 100, { placer: new TrailPlacer(model), files: new TimelineFiles(model) });
    const [nothing, blender, read] = view.entries;
    expect(view.entries).toHaveLength(3);
    expect(view.counts.otherSolution).toBe(1);
    expect(nothing).toMatchObject({ asked: ["Nothing"], notThere: true });
    expect(blender!.ids).toEqual(["t:Paint|Paint.Blender"]);
    expect(read!.paths).toEqual([{ text: "src/Mixer.cs", type: "t:Paint|Paint.Mixer", types: 1 }]);
  });

  it("leaves another solution's calls out of what is counted also beyond the entries sent", () => {
    const model = paintModel();
    const t = new AgentTimeline();
    // Older calls of another solution, from an AICB of its own (another writer), and the newest of this one.
    for (let i = 0; i < 3; i++) t.addEvent({ ...ev(aicb("end", i * 10, { call: `o${i}`, session: "cccccccccccccccc", solution: "C:/Other/Other.sln", symbols: ["t:Other|X"] })), track: "5555-20261128T180000Z" });
    t.addEvent(ev(aicb("end", 100, { call: "mine", solution: SOLUTION, symbols: ["t:Paint|Paint.Blender"], found: 1 })));
    const view = t.view(T0 + 200, { placer: new TrailPlacer(model), max: 1 });
    expect(view.entries.map((e) => e.id.split("|").pop())).toEqual(["mine"]);
    expect(view.more).toBeUndefined();
    expect(view.counts).toEqual({ calls: 1, otherSolution: 3 });
    expect(view.lanes).toHaveLength(1);
  });
});

describe("footprints where no events are written", () => {
  const footprint = (at: number, over: Partial<TrailLine> = {}): TrailLine =>
    ({ v: 1, t: iso(at), time: T0 + at, session: "bbbbbbbbbbbbbbbb", client: "codex-mcp-client", tool: "review_context", symbols: [], asked: ["Mixer"], ok: true, ...over }) as TrailLine;

  it("stand in for a process without an event file: end only, no duration, never running", () => {
    const t = new AgentTimeline();
    t.addFootprint({ line: footprint(0), track: "77-20261128T180000Z" });
    const view = t.view(T0 + 100, { alive: () => true });
    expect(view.entries).toEqual([expect.objectContaining({ footprint: true, end: T0, state: "done", tool: "review_context" })]);
    expect(view.entries[0]!.start).toBeUndefined();
    expect(view.entries[0]!.ms).toBeUndefined();
    expect(view.has).toEqual({ aicbEvents: false, agentEvents: false, footprints: true });
  });

  it("are left out for a process that writes events", () => {
    const t = new AgentTimeline();
    t.addFootprint({ line: footprint(0, { session: "aaaaaaaaaaaaaaaa", client: "claude-code" }), track: STEM });
    t.addEvent(ev(aicb("start", 0)));
    t.addEvent(ev(aicb("end", 5)));
    const view = t.view(T0 + 100);
    expect(view.entries.map((e) => e.footprint ?? false)).toEqual([false]);
    expect(view.has).toEqual({ aicbEvents: true, agentEvents: false, footprints: false });
  });
});

describe("lanes", () => {
  it("puts an agent session and its AICB together only when nothing else could be meant", () => {
    const one = new AgentTimeline();
    one.addEvent(ev(aicb("end", 10)));
    one.addEvent(ev(agent("end", 20)));
    expect(one.view(T0 + 100).lanes.map((l) => [l.label, l.sources])).toEqual([["Claude", ["agent", "aicb"]]]);
    // Two Claude sessions beside one AICB: which one started it is not known.
    const two = new AgentTimeline();
    two.addEvent(ev(aicb("end", 10)));
    two.addEvent(ev(agent("end", 20)));
    two.addEvent(ev(agent("end", 30, { agentSession: "s-2" })));
    expect(two.view(T0 + 100).lanes.map((l) => l.label).sort()).toEqual(["Claude #1", "Claude #2", "Claude #3"]);
  });
});
