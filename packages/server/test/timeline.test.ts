// The agent's timeline in the server: the trail folder as an AICB with events and its trace hook leave it (the shape of
// the example AICB sent, with neutral paths), the footprint fallback, the server's own AICB, the cleaning of old event
// files, and the trail message unchanged by the event files. Real files in a temp home.
import { appendFileSync, existsSync, mkdtempSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { sortTimelineFiles, TimelineReader, type Model, type ServerMessage, type TypeNode } from "@codecivitas/core";
import { TRAIL_FILES_MAX, TRAIL_KEEP_MS, TrailFolder } from "../src/trail-folder.js";
import { ServerTrail, trailFolderFor } from "../src/trail.js";
import { cleanTimelineLine } from "../src/timeline.js";

const closers: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of closers.splice(0)) await c();
});

const temp = () => mkdtempSync(join(tmpdir(), "codecivitas-timeline-"));
const T = (name: string, file: string): TypeNode =>
  ({ id: `t:App|App.${name}`, project: "p:App", ns: "App", name, qualifiedName: `App.${name}`, kind: "class", access: "public", files: [{ path: file, start: 0, end: 100 }] }) as unknown as TypeNode;
const model = (solution: string): Model =>
  ({ schema: "codecivitas.model/0.1", source: { provider: "aicb", solution, revision: "v2:00000000000000AA" }, projects: [], types: [T("Mixer", "src/Mixer.cs"), T("Blender", "src/Blender.cs")], edges: [] }) as unknown as Model;
const asTrailModel = (m: Model) => ({ model: m, membersOf: () => [] });

const stemOf = (pid: number, at: number) => `${pid}-${new Date(at).toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z")}`;

/** The example's three files: an AICB's events and footprints, and a Claude Code session's tools. */
function example(folder: string, solution: string, now: number) {
  const dir = solution.replace(/[\\/][^\\/]+$/, "").replace(/\\/g, "/");
  const sln = solution.replace(/\\/g, "/");
  const at = (ms: number) => new Date(now - 60_000 + ms).toISOString();
  const stem = stemOf(4242, now - 61_000);
  const a = { source: "aicb", session: "aaaaaaaaaaaaaaaa", pid: 4242, client: "claude-code" };
  const g = { source: "agent", harness: "claude-code", agentSession: "demo-session-1", cwd: dir };
  const lines = (ls: object[]) => ls.map((l) => JSON.stringify({ ev: 1, ...l })).join("\n") + "\n";
  writeFileSync(join(folder, `${stem}.events.ndjson`), lines([
    { t: at(0), kind: "start", call: "1", ...a, tool: "refresh_session", asked: [] },
    { t: at(4900), kind: "end", call: "1", ...a, solution: sln, tool: "refresh_session", asked: [], ok: true, ms: 4900 },
    { t: at(5000), kind: "start", call: "2", ...a, solution: sln, tool: "find_symbol", asked: ["Mixer"], symbols: [] },
    { t: at(5060), kind: "end", call: "2", ...a, solution: sln, tool: "find_symbol", asked: ["Mixer"], symbols: ["t:App|App.Mixer"], found: 1, ok: true, ms: 60 },
    { t: at(5500), kind: "start", call: "3", ...a, solution: sln, tool: "get_diagnostics", asked: [] },
  ]));
  writeFileSync(join(folder, `${stem}.jsonl`), JSON.stringify({ v: 1, t: at(5060), ...{ session: a.session, pid: a.pid, client: a.client }, solution: sln, tool: "find_symbol", symbols: ["t:App|App.Mixer"], asked: ["Mixer"], ok: true }) + "\n");
  writeFileSync(join(folder, "agent-claude-code-demo-session-1.events.ndjson"), lines([
    { t: at(-100), kind: "start", call: "toolu_01", ...g, tool: "Read", paths: [`${dir}/README.md`] },
    { t: at(-50), kind: "end", call: "toolu_01", ...g, tool: "Read", paths: [`${dir}/README.md`], ok: true, ms: 12 },
    { t: at(5600), kind: "start", call: "toolu_02", ...g, tool: "Edit", paths: [`${dir}/src/Mixer.cs`] },
    { t: at(5700), kind: "end", call: "toolu_02", ...g, tool: "Edit", paths: [`${dir}/src/Mixer.cs`], ok: true, ms: 80 },
    // The start's hook ran late: written after the end, with a later time (an agent start's time is approximate).
    { t: at(5750), kind: "end", call: "toolu_05", ...g, tool: "Bash", detail: "git", ok: true, ms: 90 },
    { t: at(5760), kind: "start", call: "toolu_05", ...g, tool: "Bash", detail: "git" },
    { t: at(5800), kind: "start", call: "toolu_03", ...g, tool: "Bash", detail: "Build the solution" },
  ]).trimEnd()); // the last line is still being written
  return { stem };
}

function start(alive: (pid: number) => boolean = (pid) => pid === 4242) {
  const home = temp();
  const solution = join(home, "src", "App.sln");
  const trails: (ServerMessage & { type: "trail" })[] = [];
  const timelines: (ServerMessage & { type: "timeline" })[] = [];
  const trail = new ServerTrail({ home, way: () => "agent", publish: (m) => void (m.type === "trail" ? trails.push(m) : timelines.push(m)), pollMs: 40, publishMs: 0, alive });
  closers.push(() => trail.close());
  trail.watch(solution);
  return { home, solution, trail, trails, timelines, folder: trailFolderFor(home, solution).folder };
}

const settle = async (trail: ServerTrail) => {
  await trail.settled();
  trail.timeline.flush();
  return trail.timeline.message().timeline!;
};

describe("the timeline of a trail folder", () => {
  it("reads the example: pairs, places, tells what runs, waits for an unfinished line, and leaves the footprints to the trail", async () => {
    const { solution, trail, folder, timelines } = start();
    example(folder, solution, Date.now());
    trail.show(asTrailModel(model(solution)));
    const view = await settle(trail);
    expect(timelines.length).toBeGreaterThan(0);
    expect(view.has).toEqual({ aicbEvents: true, agentEvents: true, footprints: false });
    expect(view.entries.map((e) => [e.tool, e.state])).toEqual([
      ["Bash", "done"],
      ["Edit", "done"],
      ["get_diagnostics", "running"],
      ["find_symbol", "done"],
      ["refresh_session", "done"],
      ["Read", "done"],
    ]);
    const git = view.entries[0]!;
    expect([git.detail, git.end! - git.start!, git.ms]).toEqual(["git", 90, 90]);
    const edit = view.entries[1]!;
    expect(edit.paths).toEqual([{ text: "src/Mixer.cs", type: "t:App|App.Mixer" }]);
    expect(view.entries.find((e) => e.tool === "find_symbol")!.ids).toEqual(["t:App|App.Mixer"]);
    expect(view.entries.find((e) => e.tool === "Read")!.paths).toEqual([{ text: "README.md" }]);
    expect(view.names["t:App|App.Mixer"]).toBe("Mixer");
    // One Claude: its session and its AICB in one lane.
    expect(view.lanes.map((l) => [l.label, l.sources])).toEqual([["Claude", ["agent", "aicb"]]]);
    // The Bash line gets its line break: now it runs.
    appendFileSync(join(folder, "agent-claude-code-demo-session-1.events.ndjson"), "\n");
    const after = await settle(trail);
    expect(after.entries.find((e) => e.detail === "Build the solution")).toMatchObject({ state: "running", tool: "Bash" });
  });

  it("tells a call without an end once its AICB is gone", async () => {
    const { solution, trail, folder } = start(() => false);
    example(folder, solution, Date.now());
    trail.show(asTrailModel(model(solution)));
    const view = await settle(trail);
    expect(view.entries.find((e) => e.tool === "get_diagnostics")!.state).toBe("noEnd");
  });

  it("tells refused tools: an auto-mode denial at once, a blocked one at its agent's turn end, never a subagent's", async () => {
    const { solution, trail, folder } = start();
    const now = Date.now();
    const at = (ms: number) => new Date(now - 10_000 + ms).toISOString();
    const g = { source: "agent", harness: "claude-code", agentSession: "demo-session-2" };
    const lines = (ls: object[]) => ls.map((l) => JSON.stringify({ ev: 1, ...l })).join("\n") + "\n";
    writeFileSync(join(folder, "agent-claude-code-demo-session-2.events.ndjson"), lines([
      // A hook blocked the Grep: a start and no end.
      { t: at(0), kind: "start", call: "toolu_11", ...g, tool: "Grep", detail: "Mixer" },
      // Auto mode denied the Bash before it ran: an end with ok false and no duration.
      { t: at(500), kind: "start", call: "toolu_12", ...g, tool: "Bash", detail: "rm" },
      { t: at(520), kind: "end", call: "toolu_12", ...g, tool: "Bash", detail: "rm", ok: false },
      // A subagent's read, still at work when the main turn ends.
      { t: at(600), kind: "start", call: "toolu_13", ...g, subagent: "sub-1", tool: "Read", paths: ["src/Blender.cs"] },
      { t: at(800), kind: "turn-end", ...g },
      // A start after the turn end belongs to the next turn.
      { t: at(900), kind: "start", call: "toolu_14", ...g, tool: "Glob", detail: "**/*.cs" },
    ]));
    trail.show(asTrailModel(model(solution)));
    const view = await settle(trail);
    const of = (tool: string) => view.entries.find((e) => e.tool === tool)!;
    expect([of("Grep").state, of("Grep").turnEnd]).toEqual(["refused", true]);
    expect([of("Bash").state, of("Bash").turnEnd, of("Bash").ms]).toEqual(["refused", undefined, undefined]);
    expect(of("Read").state).toBe("running");
    expect(of("Glob").state).toBe("running");
    // A turn end is no call: it makes no row and no lane of its own.
    expect(view.entries.length).toBe(4);
    expect(view.lanes.map((l) => l.label)).toEqual(["Claude"]);
  });

  it("without event files shows the footprints, and says so", async () => {
    const { solution, trail, folder } = start();
    const now = Date.now();
    const stem = stemOf(77, now - 10_000);
    writeFileSync(join(folder, `${stem}.jsonl`), JSON.stringify({ v: 1, t: new Date(now - 5_000).toISOString(), session: "bbbbbbbbbbbbbbbb", client: "codex-mcp-client", solution: solution.replace(/\\/g, "/"), tool: "review_context", symbols: ["t:App|App.Blender"], asked: ["Blender"], ok: true }) + "\n");
    trail.show(asTrailModel(model(solution)));
    const view = await settle(trail);
    expect(view.has).toEqual({ aicbEvents: false, agentEvents: false, footprints: true });
    expect(view.entries).toEqual([expect.objectContaining({ tool: "review_context", footprint: true, state: "done", ids: ["t:App|App.Blender"] })]);
    expect(view.lanes.map((l) => l.label)).toEqual(["Codex"]);
  });

  it("leaves the server's own AICB out, also when it is known later", async () => {
    const { solution, trail, folder } = start();
    const { stem } = example(folder, solution, Date.now());
    trail.show(asTrailModel(model(solution)));
    expect((await settle(trail)).entries.some((e) => e.source === "aicb")).toBe(true);
    trail.ownTrack({ stem, session: "aaaaaaaaaaaaaaaa" }, Date.now());
    const view = await settle(trail);
    expect(view.entries.filter((e) => e.source === "aicb")).toEqual([]);
    expect(view.entries.some((e) => e.source === "agent")).toBe(true);
  });

  it("does not change the footprints' message", async () => {
    const now = Date.now();
    const run = async (events: boolean) => {
      const home = temp();
      const solution = join(home, "src", "App.sln");
      const trail = new ServerTrail({ home, way: () => "agent", publish: () => {}, pollMs: 40, publishMs: 0, now: () => now, alive: () => true });
      closers.push(() => trail.close());
      trail.watch(solution);
      const folder = trailFolderFor(home, solution).folder;
      const { stem } = example(folder, solution, now);
      if (!events) for (const f of ["agent-claude-code-demo-session-1.events.ndjson", `${stem}.events.ndjson`]) writeFileSync(join(folder, f), "");
      trail.show(asTrailModel(model(solution)));
      await trail.settled();
      const text = JSON.stringify(trail.message().trail);
      // The same message but for the home folder of each run.
      return text.split(JSON.stringify(home).slice(1, -1)).join("<home>").split(home.replace(/\\/g, "/")).join("<home>");
    };
    const plain = await run(false);
    const withEvents = await run(true);
    expect(JSON.parse(plain).view.buildings.length).toBe(1);
    expect(withEvents).toBe(plain);
  });

  it("cuts foreign texts and never takes a time from the future", () => {
    const now = Date.parse("2026-11-28T18:00:00Z");
    const line = cleanTimelineLine({ ev: 1, t: "x", time: now + 60_000, kind: "start", source: "agent", harness: "claude-code", agentSession: "s", tool: "Bash‮\u0007", detail: "a".repeat(500) }, now);
    expect(line.time).toBe(now);
    expect(line.tool).toBe("Bash ");
    expect(line.source === "agent" && line.detail!.length).toBe(200);
    const end = cleanTimelineLine({ ev: 1, t: "x", time: now + 60_000, kind: "turn-end", source: "agent", harness: "claude-code", agentSession: "s ", subagent: "b".repeat(500) }, now);
    expect(end).toEqual({ ev: 1, t: "x", time: now, kind: "turn-end", source: "agent", harness: "claude-code", agentSession: "s ", subagent: "b".repeat(120) });
  });
});

describe("a trail folder with more files than are read", () => {
  it("reads those changed last, so an AICB still writing is not left out, and never reads a file again from its start", () => {
    const dir = temp();
    const now = Date.now();
    const line = (call: string, kind: string) => JSON.stringify({ ev: 1, t: new Date(now - 1000).toISOString(), kind, source: "aicb", session: "s", call, tool: "find_symbol", asked: ["X"] }) + "\n";
    // The AICB's file comes first by name; the agents' files after it, changed an hour ago.
    const aicb = join(dir, "4321-20261209T080000Z.events.ndjson");
    writeFileSync(aicb, line("c1", "start") + line("c1", "end"));
    const hourAgo = new Date(now - 3600_000);
    const agentFile = (i: number) => join(dir, `agent-claude-code-s${String(i).padStart(3, "0")}.events.ndjson`);
    for (let i = 0; i < TRAIL_FILES_MAX - 1; i++) {
      writeFileSync(agentFile(i), "");
      utimesSync(agentFile(i), hourAgo, hourAgo);
    }
    const folder = new TrailFolder(dir, { list: sortTimelineFiles, reader: new TimelineReader(), firstWithinMs: 8 * 3600_000 });
    const read = () => folder.read(now).lines.map((l) => `${l.line.call}:${l.line.kind}`);
    expect(read()).toEqual(["c1:start", "c1:end"]);
    // One file more than are read: the AICB's is still read, it changed last.
    const halfHourAgo = new Date(now - 1800_000);
    writeFileSync(agentFile(999), "");
    utimesSync(agentFile(999), halfHourAgo, halfHourAgo);
    appendFileSync(aicb, line("c2", "start"));
    expect(read()).toEqual(["c2:start"]);
    appendFileSync(aicb, line("c2", "end"));
    expect(read()).toEqual(["c2:end"]);
    // Left out for a while, unchanged: it keeps its place and is not read again when it is back among those read.
    const past = new Date(now - 7200_000);
    utimesSync(aicb, past, past);
    expect(read()).toEqual([]);
    unlinkSync(agentFile(0));
    expect(read()).toEqual([]);
  });
});

describe("cleaning the trail folder", () => {
  it("deletes event files unchanged for a day, as footprint files, and nothing else", () => {
    const dir = temp();
    const old = join(dir, "4242-20261128T180000Z.events.ndjson");
    const oldAgent = join(dir, "agent-claude-code-s.events.ndjson");
    const young = join(dir, "5-20261128T180000Z.events.ndjson");
    const other = join(dir, "notes.ndjson");
    for (const f of [old, oldAgent, young, other]) writeFileSync(f, "{}\n");
    const past = new Date(Date.now() - TRAIL_KEEP_MS - 60_000);
    for (const f of [old, oldAgent, other]) utimesSync(f, past, past);
    expect(new TrailFolder(dir).clean()).toBe(2);
    expect([old, oldAgent, young, other].map((f) => existsSync(f))).toEqual([false, false, true, true]);
  });
});
