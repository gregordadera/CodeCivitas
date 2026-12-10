import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { describe, expect, it } from "vitest";
import {
  AgentTrail,
  TRAIL_AGE_LIMITS_MS,
  TrailPlacer,
  TrailReader,
  coneGraph,
  lightCone,
  readTrailFileName,
  readTrailLine,
  sortTrailFiles,
  trailAge,
  trailCardLine,
  trailConeSeeds,
  trailLookLines,
  trailPathKey,
  trailSetup,
  type Edge,
  type Member,
  type Model,
  type TrailLine,
  type TypeNode,
} from "../src/index.js";

// --- A small invented solution ---------------------------------------------------------------------------------------

const T0 = Date.parse("2026-11-28T18:00:00.000Z");

function type(project: string, qualifiedName: string): TypeNode {
  const dot = qualifiedName.lastIndexOf(".");
  return {
    id: `t:${project}|${qualifiedName}`,
    project: `p:${project}`,
    ns: qualifiedName.slice(0, dot),
    name: qualifiedName.slice(dot + 1),
    qualifiedName,
    kind: "class",
    access: "public",
  } as TypeNode;
}

function member(owner: TypeNode, name: string, params = ""): Member {
  return { id: `m:${owner.project.slice(2)}|${owner.qualifiedName}.${name}(${params})`, type: owner.id, name, kind: "method", access: "public", file: null, start: 1, end: 2, loc: 1 } as Member;
}

function paintModel(): Model {
  const mixer = type("Paint.App", "Paint.App.Mixer");
  const blender = type("Paint.App", "Paint.App.Blender");
  const billing = type("Paint.App", "Paint.App.Billing.Validator");
  const shipping = type("Paint.App", "Paint.App.Shipping.Validator");
  const request = type("Paint.Contracts", "Paint.Contracts.Request");
  const iface = type("Paint.Contracts", "Paint.Contracts.IMixer");
  const types = [mixer, blender, billing, shipping, request, iface];
  const members = [
    member(mixer, "Mix", "Paint.Contracts.Request"),
    member(mixer, "Mix", "Paint.Contracts.Request,int"),
    member(blender, "Mix"),
    member(billing, "Check"),
    member(shipping, "Check"),
    member(iface, "Mix", "Paint.Contracts.Request"),
    { ...member(mixer, "Mixer"), kind: "constructor" } as Member,
  ];
  members[0]!.implements = [members[5]!.id];
  const edges: Edge[] = [
    { from: mixer.id, to: iface.id, kind: "inherit", count: 1 },
    { from: mixer.id, to: billing.id, kind: "call", count: 3 },
    { from: blender.id, to: mixer.id, kind: "call", count: 2 },
    { from: billing.id, to: request.id, kind: "use", count: 4 },
    { from: shipping.id, to: billing.id, kind: "call", count: 1, docCrefOnly: true },
  ];
  const memberEdges: Edge[] = [
    { from: members[0]!.id, to: members[3]!.id, kind: "call", count: 1 },
    { from: members[2]!.id, to: members[0]!.id, kind: "call", count: 2 },
  ];
  return {
    schema: "codecivitas.model/0.1",
    source: { provider: "aicb", solution: "C:/Work/Paint/Paint.sln", revision: "v2:00000000000000AA" },
    projects: [],
    types,
    members,
    edges,
    memberEdges,
  } as Model;
}

let seq = 0;
function line(over: Partial<TrailLine> & { at?: number } = {}): TrailLine {
  const time = over.at ?? T0 + ++seq;
  const l: TrailLine = {
    v: 1,
    t: new Date(time).toISOString(),
    time,
    session: "a1b2c3d4e5f60718",
    client: "claude-code",
    solution: "C:/Work/Paint/Paint.sln",
    revision: "v2:00000000000000AA",
    tool: "review_context",
    symbols: [],
    asked: [],
    ok: true,
  };
  const { at: _at, ...rest } = over;
  return { ...l, ...rest };
}

const ID = {
  mixer: "t:Paint.App|Paint.App.Mixer",
  blender: "t:Paint.App|Paint.App.Blender",
  billing: "t:Paint.App|Paint.App.Billing.Validator",
  shipping: "t:Paint.App|Paint.App.Shipping.Validator",
  request: "t:Paint.Contracts|Paint.Contracts.Request",
  iface: "t:Paint.Contracts|Paint.Contracts.IMixer",
  mix: "m:Paint.App|Paint.App.Mixer.Mix(Paint.Contracts.Request)",
  mix2: "m:Paint.App|Paint.App.Mixer.Mix(Paint.Contracts.Request,int)",
  blend: "m:Paint.App|Paint.App.Blender.Mix()",
  check: "m:Paint.App|Paint.App.Billing.Validator.Check()",
  ifaceMix: "m:Paint.Contracts|Paint.Contracts.IMixer.Mix(Paint.Contracts.Request)",
};

// --- Reading ---------------------------------------------------------------------------------------------------------

describe("reading one trail line", () => {
  it("reads a v1 line and keeps fields it does not know", () => {
    const r = readTrailLine(
      JSON.stringify({ v: 1, t: "2026-11-28T18:00:35.747Z", session: "d4d43f31a59760ef", tool: "review_context", symbols: ["t:A|A.B"], symbolsTotal: 40, asked: ["B"], ok: true, later: 7 }),
    );
    expect(r.kind).toBe("line");
    if (r.kind !== "line") return;
    expect(r.line.time).toBe(Date.parse("2026-11-28T18:00:35.747Z"));
    expect(r.line.client).toBeUndefined();
    expect(r.line.solution).toBeUndefined();
    expect(r.line.symbolsTotal).toBe(40);
    expect(r.line.extra).toEqual({ later: 7 });
  });

  it("counts other versions and broken lines, and never throws", () => {
    expect(readTrailLine('{"v":2,"t":"x"}')).toEqual({ kind: "version", v: "2" });
    expect(readTrailLine('{"v":"1.1"}')).toEqual({ kind: "version", v: "1.1" });
    // A foreign version is cut: it is a key of the counts.
    expect(readTrailLine(JSON.stringify({ v: "9".repeat(10_000) }))).toEqual({ kind: "version", v: "9".repeat(40) });
    expect(readTrailLine("   ")).toEqual({ kind: "blank" });
    expect(readTrailLine("{")).toEqual({ kind: "broken", reason: "json" });
    expect(readTrailLine("[1]")).toEqual({ kind: "broken", reason: "notObject" });
    expect(readTrailLine("null")).toEqual({ kind: "broken", reason: "notObject" });
    const ok = { v: 1, t: "2026-11-28T18:00:00Z", session: "s", tool: "x", symbols: [], asked: [], ok: true };
    expect(readTrailLine(JSON.stringify(ok)).kind).toBe("line");
    // null, wrong types and missing fields: the writer promises none of them.
    for (const bad of [{ client: null }, { solution: 3 }, { t: "yesterday" }, { symbols: [1] }, { asked: "B" }, { ok: "yes" }, { symbolsTotal: -1 }, { session: "" }]) {
      expect(readTrailLine(JSON.stringify({ ...ok, ...bad })), JSON.stringify(bad)).toEqual({ kind: "broken", reason: "field" });
    }
    expect(readTrailLine(JSON.stringify({ ...ok, tool: undefined })).kind).toBe("broken");
    expect(readTrailLine("x".repeat(300 * 1024))).toEqual({ kind: "broken", reason: "tooLong" });
    for (const junk of ["\u0000", "{\"v\":1,", "1e309", '"v"', "{}", '{"__proto__":{"v":1}}']) expect(() => readTrailLine(junk)).not.toThrow();
  });
});

describe("reading trail files piece by piece", () => {
  const FILE = "4242-20261128T180000Z.jsonl";
  const text = (o: object) => JSON.stringify({ v: 1, t: "2026-11-28T18:00:00Z", session: "s", tool: "x", symbols: [], asked: [], ok: true, ...o });

  it("reads the names of trail files and sorts them", () => {
    expect(readTrailFileName("4242-20261128T180000Z.jsonl")).toEqual({ stem: "4242-20261128T180000Z", pid: 4242, started: T0, part: 0 });
    expect(readTrailFileName("/x/y\\4242-20261128T180000Z-12.jsonl")?.part).toBe(12);
    expect(readTrailFileName("notes.jsonl")).toBeNull();
    expect(readTrailFileName("4242-20261128T180000Z.json")).toBeNull();
    expect(sortTrailFiles(["9-20261128T180001Z.jsonl", "7-20261128T180000Z-2.jsonl", "x.txt", "7-20261128T180000Z-10.jsonl", "7-20261128T180000Z.jsonl", "7-20261128T180000Z-1.jsonl"])).toEqual([
      "7-20261128T180000Z.jsonl",
      "7-20261128T180000Z-1.jsonl",
      "7-20261128T180000Z-2.jsonl",
      "7-20261128T180000Z-10.jsonl",
      "9-20261128T180001Z.jsonl",
    ]);
  });

  it("holds a half line until its line break, also across a split UTF-8 character", () => {
    const r = new TrailReader();
    const whole = new TextEncoder().encode(`${text({ asked: ["Größe"] })}\r\n${text({ tool: "y" })}\n`);
    const cut = whole.indexOf(0xc3) + 1; // inside "ö"
    expect(r.read(FILE, whole.slice(0, 10))).toEqual([]);
    expect(r.read(FILE, whole.slice(10, cut))).toEqual([]);
    const lines = r.read(FILE, whole.slice(cut));
    expect(lines.map((l) => l.line.asked[0] ?? l.line.tool)).toEqual(["Größe", "y"]);
    expect(lines[0]!.track).toBe("4242-20261128T180000Z");
    expect(r.counts).toMatchObject({ lines: 2, broken: 0 });
  });

  it("treats -1, -2 as the same track and finishes the earlier part's tail", () => {
    const r = new TrailReader();
    expect(r.read(FILE, `${text({ tool: "a" })}\n{"v":1,"t":`)).toHaveLength(1);
    const next = r.read("4242-20261128T180000Z-1.jsonl", `${text({ tool: "b" })}\n`);
    expect(next.map((l) => [l.line.tool, l.track])).toEqual([["b", "4242-20261128T180000Z"]]);
    expect(r.counts.broken).toBe(1); // the cut-off tail of the first part
    // A tail that is a whole line without line break is read when the file is finished.
    r.read("4242-20261128T180000Z-1.jsonl", text({ tool: "c" }));
    expect(r.finish("4242-20261128T180000Z-1.jsonl").map((l) => l.line.tool)).toEqual(["c"]);
  });

  it("skips other files, counts versions, and does not hold an endless line", () => {
    const r = new TrailReader();
    expect(r.read("server.log", "x\n")).toEqual([]);
    expect(r.counts.skippedFiles).toBe(1);
    r.read(FILE, '{"v":3}\n');
    expect(r.counts.versions).toEqual({ "3": 1 });
    r.read(FILE, "y".repeat(200 * 1024));
    r.read(FILE, "y".repeat(200 * 1024));
    expect(r.counts.broken).toBe(1);
    expect(r.read(FILE, `yyy\n${text({ tool: "after" })}\n`).map((l) => l.line.tool)).toEqual(["after"]);
  });

  it("reads the fixture file and places it in the invented model", () => {
    const r = new TrailReader();
    const bytes = readFileSync(new URL("./fixtures/trail/4242-20261128T180000Z.jsonl", import.meta.url));
    const lines = r.read(FILE, new Uint8Array(bytes));
    expect(r.counts).toMatchObject({ lines: 5, broken: 2, versions: { "2": 1 } });
    expect(lines[1]!.line.extra).toEqual({ later: { note: "a field of a later writer" } });
    const trail = new AgentTrail(paintModel());
    const places = lines.map((l) => trail.add(l.line));
    expect(places.map((p) => p?.state)).toEqual(["shown", "shown", "otherSolution", "shown", "unplaced"]);
    expect(trail.counts).toMatchObject({ shown: 3, otherSolution: 1, unplaced: 1, earlier: 1, missingIds: 1 });
  });
});

// --- Placing ---------------------------------------------------------------------------------------------------------

describe("placing lines in the shown solution", () => {
  const placer = new TrailPlacer(paintModel());

  it("compares solution paths without case and slash kind", () => {
    expect(trailPathKey("C:\\Work\\Paint\\PAINT.sln")).toBe(trailPathKey("c:/work//paint/paint.sln"));
    expect(trailPathKey("\\\\?\\C:\\Work\\Paint\\Paint.sln")).toBe("c:/work/paint/paint.sln");
    expect(trailPathKey("\\\\server\\share\\X.sln")).toBe("//server/share/x.sln");
    expect(placer.place(line({ solution: "c:\\WORK\\Paint\\Paint.sln", symbols: [ID.mixer] })).state).toBe("shown");
    // Same name, other folder: another solution.
    expect(placer.place(line({ solution: "C:/Work/Paint2/Paint.sln", symbols: [ID.mixer] })).state).toBe("otherSolution");
  });

  it("marks an earlier revision and counts IDs the model does not have", () => {
    const p = placer.place(line({ revision: "v2:0000000000000099", symbols: [ID.mixer, "m:Paint.App|Paint.App.Mixer.Gone()", ID.mixer], symbolsTotal: 40 }));
    expect(p).toEqual({ state: "shown", ids: [ID.mixer], earlier: true, by: "solution", missing: 1, beyond: 37 });
    expect(placer.place(line({ revision: undefined, symbols: [ID.mixer] }))).toMatchObject({ earlier: false });
  });

  it("places a line without solution only by names that are unique in the model", () => {
    const none = { solution: undefined, revision: undefined };
    expect(placer.place(line({ ...none, asked: ["Mixer"], symbols: [ID.mixer] }))).toMatchObject({ state: "shown", by: "names", ids: [ID.mixer] });
    expect(placer.place(line({ ...none, asked: ["Billing.Validator"] }))).toMatchObject({ state: "shown", ids: [ID.billing] });
    expect(placer.place(line({ ...none, asked: ["Paint.App.Mixer.Mix(Request)"] }))).toMatchObject({ state: "shown", ids: [ID.mix] });
    expect(placer.place(line({ ...none, asked: ["Blender.Mix"] }))).toMatchObject({ state: "shown", ids: [ID.blend] });
    // A type's name is the type, not also its constructor (named like the type); the constructor by its full name.
    expect(placer.resolve("Mixer")).toEqual([ID.mixer]);
    expect(placer.resolve("Mixer.Mixer")).toEqual(["m:Paint.App|Paint.App.Mixer.Mixer()"]);
    // The trap: a name two symbols share is never put on the first one.
    expect(placer.place(line({ ...none, asked: ["Validator"] }))).toEqual({ state: "unplaced", reason: "ambiguous" });
    expect(placer.place(line({ ...none, asked: ["Mix"] }))).toEqual({ state: "unplaced", reason: "ambiguous" });
    expect(placer.place(line({ ...none, asked: ["Mixer.Mix"] }))).toEqual({ state: "unplaced", reason: "ambiguous" }); // two overloads
    expect(placer.place(line({ ...none, asked: ["Mixer", "Check"] }))).toEqual({ state: "unplaced", reason: "ambiguous" });
    expect(placer.place(line({ ...none, asked: ["Nothing"] }))).toEqual({ state: "unplaced", reason: "notFound" });
    expect(placer.place(line({ ...none, asked: [] , symbols: [ID.mixer] }))).toEqual({ state: "unplaced", reason: "noNames" });
    // A unique name, but the line's IDs are of another solution that has a type of the same name.
    expect(placer.place(line({ ...none, asked: ["Mixer"], symbols: ["t:Other|Other.Mixer"] }))).toEqual({ state: "unplaced", reason: "foreignIds" });
    expect(placer.place(line({ ...none, asked: ["Mixer"], symbols: [ID.blender] }))).toEqual({ state: "unplaced", reason: "foreignIds" });
  });
});

// --- The trail -------------------------------------------------------------------------------------------------------

describe("the trail of the agents", () => {
  it("shows a restarted agent as the same one, and two at work as two", () => {
    const run = (trail: AgentTrail, at: number, session: string, symbol: string) =>
      trail.add(line({ at: T0 + at, client: "codex-mcp-client", session: session.repeat(16), tool: "find_usages", symbols: [symbol], asked: ["x"] }));
    const over = new Set<string>();
    const trail = new AgentTrail(paintModel(), { ended: (key) => over.has(key) });
    run(trail, 1000, "1", ID.mixer);
    run(trail, 2000, "1", ID.mixer);
    run(trail, 5000, "2", ID.mixer);
    const now = T0 + 40_000;
    // Nobody knows that the first run is over: two agents.
    expect(trail.view(now).agents.map((a) => a.label).sort()).toEqual(["Codex #1", "Codex #2"]);
    over.add("codex-mcp-client|1111111111111111");
    const view = trail.view(now);
    expect(view.agents.map((a) => [a.label, a.session, a.calls, a.before])).toEqual([["Codex", "2222222222222222", 3, ["codex-mcp-client|1111111111111111"]]]);
    expect(view.buildings[0]!.agents).toEqual(["codex-mcp-client|2222222222222222"]);
    expect(trailCardLine(trail, ID.mixer, now)).toContain("Read by Codex 3 times");
    // A third run that started while the second still runs is another agent, also after the second has ended.
    run(trail, 6000, "3", ID.billing);
    expect(trail.view(now).agents.map((a) => a.label).sort()).toEqual(["Codex #1", "Codex #2"]);
    over.add("codex-mcp-client|2222222222222222");
    run(trail, 7000, "2", ID.mixer);
    expect(trail.view(now).agents).toHaveLength(2);
  });

  it("ages footprints at the stated limits", () => {
    expect(trailAge(T0, T0 + TRAIL_AGE_LIMITS_MS.fresh - 1)).toBe("fresh");
    expect(trailAge(T0, T0 + TRAIL_AGE_LIMITS_MS.fresh)).toBe("recent");
    expect(trailAge(T0, T0 + TRAIL_AGE_LIMITS_MS.recent)).toBe("earlier");
    expect(trailAge(T0, T0 + TRAIL_AGE_LIMITS_MS.earlier)).toBe("old");
    expect(trailAge(T0 + 5000, T0)).toBe("fresh"); // a clock a little ahead
  });

  it("keeps two agents at work at the same time apart, and two windows of one agent", () => {
    const trail = new AgentTrail(paintModel());
    trail.add(line({ at: T0 + 1000, client: "claude-code", session: "1111111111111111", tool: "review_context", symbols: [ID.mixer, ID.mix], asked: ["Mixer", "Mixer.Mix"] }));
    trail.add(line({ at: T0 + 2000, client: "codex-mcp-client", session: "2222222222222222", tool: "find_usages", symbols: [ID.mix], asked: ["Mixer.Mix"] }));
    trail.add(line({ at: T0 + 3000, client: "claude-code", session: "3333333333333333", tool: "explain_symbol", symbols: [ID.billing], asked: ["Billing.Validator"] }));
    trail.add(line({ at: T0 + 4000, client: "codex-mcp-client", session: "2222222222222222", tool: "find_usages", symbols: [ID.check], asked: ["Billing.Validator.Check"] }));
    const now = T0 + 40_000;
    const view = trail.view(now);
    expect(view.agents.map((a) => [a.label, a.calls, a.lastRead])).toEqual([
      ["Codex", 2, [ID.check]],
      ["Claude #2", 1, [ID.billing]],
      ["Claude #1", 1, [ID.mixer, ID.mix]],
    ]);
    const mix = trail.symbol(ID.mix)!;
    expect(mix.count).toBe(2);
    expect([...mix.tools]).toEqual([["review_context", 1], ["find_usages", 1]]);
    expect([...mix.agents.keys()]).toEqual(["claude-code|1111111111111111", "codex-mcp-client|2222222222222222"]);
    // A member's footprint is a floor of its type's building.
    const mixer = view.buildings.find((b) => b.type === ID.mixer)!;
    expect(mixer.own).toMatchObject({ count: 1, age: "fresh" });
    expect(mixer.floors).toEqual([{ member: ID.mix, last: T0 + 2000, age: "fresh", count: 2 }]);
    expect(mixer.count).toBe(3);
    expect(view.buildings.map((b) => b.type)).toEqual([ID.billing, ID.mixer]);
    expect(trailCardLine(trail, ID.mixer, now)).toBe("Read by Claude #1 and Codex 3 times, last 38 s ago (review_context, find_usages); 1 member: Mix.");
    expect(trailLookLines(trail, now)).toEqual([
      "Codex read last: Validator.Check (find_usages, 36 s ago).",
      "Claude #2 read last: Validator (explain_symbol, 37 s ago).",
      "Claude #1 read last: Mixer, Mixer.Mix (review_context, 39 s ago).",
      "Footprints in the last 10 minutes: 2 buildings; 4 calls in all.",
    ]);
    // Each agent has its own cone seeds.
    expect(trailConeSeeds(trail, now, { agent: "codex-mcp-client|2222222222222222" })).toEqual([ID.check, ID.mix]);
  });

  it("drops old footprints from the view, keeps out-of-order lines in time order, and skips named clients", () => {
    const trail = new AgentTrail(paintModel(), { skipClients: ["CodeCivitas"] });
    trail.add(line({ at: T0 + 5000, symbols: [ID.mixer] }));
    trail.add(line({ at: T0 + 1000, symbols: [ID.blender] })); // arrives later, happened earlier
    expect(trail.add(line({ client: "codecivitas", symbols: [ID.request] }))).toBeNull();
    expect(trail.counts.skipped).toBe(1);
    expect(trail.recentCalls("claude-code|a1b2c3d4e5f60718").map((c) => c.ids[0])).toEqual([ID.blender, ID.mixer]);
    expect(trail.symbol(ID.request)).toBeUndefined();
    const later = T0 + 1000 + TRAIL_AGE_LIMITS_MS.earlier;
    expect(trail.view(later).buildings.map((b) => b.type)).toEqual([ID.mixer]);
    expect(trail.view(later + 10_000)).toMatchObject({ agents: [], buildings: [] });
    expect(trailLookLines(trail, later + 10_000)).toEqual([]);
  });

  it("says what it left out", () => {
    const trail = new AgentTrail(paintModel());
    trail.add(line({ symbols: [ID.mixer, "m:Paint.App|Paint.App.Mixer.Gone()"], revision: "v2:OLD" }));
    trail.add(line({ solution: "D:/Else/Else.sln", symbols: ["t:Else|Else.X"] }));
    trail.add(line({ solution: undefined, asked: ["Validator"] }));
    trail.add(line({ tool: "explain_symbol", symbols: [], asked: ["NoSuchThing"] }));
    const now = T0 + 30_000;
    const look = trailLookLines(trail, now);
    expect(look[0]).toBe("Claude asked last for NoSuchThing, which the city does not have (explain_symbol, 30 s ago).");
    expect(look.at(-1)).toBe(
      "1 call read an earlier state of the code; 1 symbol is not in this city (not drawn); 1 call was about another solution (left out); 1 call names no solution and no unique symbol (left out, not guessed).",
    );
    expect(trailCardLine(trail, ID.mixer, now)).toBe("Read by Claude once, last 30 s ago (review_context); from an earlier state of the code.");
    expect(trailCardLine(trail, ID.blender, now)).toBeNull();
  });
});

// --- The light cone --------------------------------------------------------------------------------------------------

describe("the light cone", () => {
  it("follows member relations where the model has them, type relations otherwise", () => {
    const model = paintModel();
    const g = coneGraph(model);
    expect(g.memberRelations).toBe(true);
    // Mix calls Check and implements IMixer.Mix; Blender.Mix calls Mix twice (the strongest, first); of equal weight,
    // inheritance comes before a call.
    expect(lightCone(g, [ID.mix]).buildings).toEqual([
      { type: ID.mixer, distance: 0, from: ID.mix },
      { type: ID.blender, distance: 1, from: ID.mix, via: "call" },
      { type: ID.iface, distance: 1, from: ID.mix, via: "inherit" },
      { type: ID.billing, distance: 1, from: ID.mix, via: "call" },
    ]);
    // A type: its type relations (use and doc-only relations are not followed), then a second step.
    const c = lightCone(g, [ID.blender]);
    expect(c.buildings.map((b) => [b.type, b.distance])).toEqual([
      [ID.blender, 0],
      [ID.mixer, 1],
      [ID.billing, 2],
      [ID.iface, 2],
    ]);
    const noMembers = coneGraph({ ...model, memberEdges: undefined } as unknown as Model);
    expect(noMembers.memberRelations).toBe(false);
    expect(lightCone(noMembers, [ID.mix]).buildings.map((b) => [b.type, b.distance])).toEqual([
      [ID.mixer, 0],
      [ID.billing, 1],
      [ID.blender, 1],
      [ID.iface, 1],
    ]);
    expect(lightCone(g, ["t:Nope|X"]).seeds).toEqual([]);
  });

  // A large city with a hub every type calls: the cone must not light half of it.
  function bigCity(typesCount: number, membersPerType: number) {
    const types: TypeNode[] = [];
    const members: Member[] = [];
    const edges: Edge[] = [];
    const memberEdges: Edge[] = [];
    for (let i = 0; i < typesCount; i++) {
      const t = type("Big", `Big.N${i % 50}.T${i}`);
      types.push(t);
      for (let j = 0; j < membersPerType; j++) members.push(member(t, `M${j}`));
    }
    const hub = types[0]!;
    for (let i = 1; i < typesCount; i++) {
      edges.push({ from: types[i]!.id, to: hub.id, kind: "call", count: 1 });
      edges.push({ from: types[i]!.id, to: types[(i * 7) % typesCount]!.id, kind: "call", count: 1 + (i % 3) });
      edges.push({ from: types[i]!.id, to: types[(i * 13 + 1) % typesCount]!.id, kind: "inject", count: 1 });
      for (let j = 0; j < membersPerType; j++) {
        memberEdges.push({ from: members[i * membersPerType + j]!.id, to: members[j]!.id, kind: "call", count: 1 });
        memberEdges.push({ from: members[i * membersPerType + j]!.id, to: members[((i * 31) % typesCount) * membersPerType + ((j + 1) % membersPerType)]!.id, kind: "call", count: 2 });
      }
    }
    return { schema: "codecivitas.model/0.1", source: { provider: "aicb", solution: "C:/Big/Big.sln", revision: "v2:1" }, projects: [], types, members, edges, memberEdges } as Model;
  }

  it("stays bounded in a large city with a hub, and is deterministic", () => {
    const model = bigCity(5000, 3);
    const g = coneGraph(model);
    const hub = model.types[0]!.id;
    const fromHub = lightCone(g, [hub]);
    expect(fromHub.buildings.filter((b) => b.distance === 1)).toHaveLength(16);
    expect(fromHub.buildings.length).toBeLessThanOrEqual(1 + 16 + 16 * 6);
    expect(fromHub.overFanout).toBeGreaterThan(4000);
    const seeds = model.types.slice(0, 12).map((t) => t.id);
    const many = lightCone(g, seeds);
    expect(many.buildings).toHaveLength(200);
    expect(many.overMax).toBeGreaterThan(0);
    expect(new Set(many.buildings.map((b) => b.type)).size).toBe(200);
    // Every seed passes on light: the newest does not take the whole budget.
    const d1From = new Set(many.buildings.filter((b) => b.distance === 1).map((b) => b.from));
    expect(d1From.size).toBe(12);
    // The same cone from a model with its relations in another order.
    const shuffled = { ...model, edges: [...model.edges].reverse(), memberEdges: [...model.memberEdges!].reverse() };
    expect(lightCone(coneGraph(shuffled), seeds)).toEqual(many);
    expect(lightCone(g, seeds, { max: 20 }).buildings).toHaveLength(20);
  });

  it("takes under 20 ms per new line, warm, in a large city", () => {
    const model = bigCity(20_000, 5);
    const trail = new AgentTrail(model);
    const g = coneGraph(model);
    const times: number[] = [];
    for (let i = 0; i < 60; i++) {
      const a = model.members![(i * 977) % model.members!.length]!;
      const b = model.types[(i * 311) % model.types.length]!;
      const l = line({ solution: "c:\\big\\BIG.sln", revision: "v2:1", at: T0 + i * 1000, session: i % 2 ? "1111111111111111" : "2222222222222222", symbols: [a.id, b.id], asked: [a.name, b.name] });
      const t = performance.now();
      trail.add(l);
      const now = T0 + i * 1000 + 500;
      const view = trail.view(now);
      const cone = lightCone(g, trailConeSeeds(trail, now));
      trailLookLines(trail, now, view);
      times.push(performance.now() - t);
      expect(cone.buildings.length).toBeLessThanOrEqual(200);
    }
    times.sort((x, y) => x - y);
    const median = times[30]!;
    expect(median).toBeLessThan(20);
  });
});

// --- Setting it up ---------------------------------------------------------------------------------------------------

describe("where the trail is written", () => {
  it("names the folder per solution and the variable for both ways", () => {
    const two = trailSetup({ way: "provider", solutionPath: "C:\\Work\\Paint\\Paint.sln", hash: "0123456789", home: "C:\\Users\\u\\.codecivitas", platform: "win32" });
    expect(two).toMatchObject({ variable: "AICB_FOOTPRINT_DIR", setBy: "provider", folder: "C:\\Users\\u\\.codecivitas\\trails\\Paint-0123456789", snippets: [] });
    expect(two.env).toEqual({ AICB_FOOTPRINT_DIR: "C:\\Users\\u\\.codecivitas\\trails\\Paint-0123456789" });
    const one = trailSetup({ way: "agent", solutionPath: "/src/My Shop.slnx", hash: "abcdef0123" });
    expect(one.folder).toBe("~/.codecivitas/trails/My_Shop-abcdef0123");
    expect(one.setBy).toBe("user");
    expect(one.snippets.map((s) => s.agent)).toEqual(["Claude Code", "Claude Code", "Codex", "Codex", "OpenCode", "Claude Code"]);
    expect(one.snippets[0]!.text).toBe('"env": { "AICB_MCP_TOOLS": "lean,model-export", "AICB_FOOTPRINT_DIR": "~/.codecivitas/trails/My_Shop-abcdef0123" }');
    expect(one.steps.join(" ")).not.toMatch(/[A-Z]:\\/);
    const json = trailSetup({ way: "agent", solutionPath: "C:\\Work\\Paint\\Paint.sln", hash: "0123456789", home: "C:\\Users\\u\\.codecivitas", platform: "win32" });
    expect(JSON.parse(`{${json.snippets[0]!.text}}`).env.AICB_FOOTPRINT_DIR).toBe(json.folder);
  });

  it("offers each agent's command line too, and the Codex table in the form Codex writes it", () => {
    const s = trailSetup({ way: "agent", solutionPath: String.raw`C:\Work\Paint\Paint.sln`, hash: "0123456789", home: String.raw`C:\Users\u\.codecivitas`, platform: "win32" });
    const folder = String.raw`C:\Users\u\.codecivitas\trails\Paint-0123456789`;
    const [, claude, codexToml, codexLine] = s.snippets;
    // One quoted word, so no shell eats the backslashes.
    // A command replaces the entry: it keeps the export tools (`AICB_MCP_TOOLS`), or the agent could no longer export.
    expect(claude!.text).toBe(`claude mcp add aicb -e AICB_MCP_TOOLS=lean,model-export -e "AICB_FOOTPRINT_DIR=${folder}" -- aicb mcp`);
    expect(codexLine!.text).toBe(`codex mcp add aicb --env AICB_MCP_TOOLS=lean,model-export --env "AICB_FOOTPRINT_DIR=${folder}" -- aicb mcp`);
    expect(codexLine!.file).toContain("replaces an aicb entry");
    // A TOML basic string is a JSON string: the value read back is the folder.
    const [header, tools, line] = codexToml!.text.split("\n");
    expect(header).toBe("[mcp_servers.aicb.env]");
    expect(tools).toBe('AICB_MCP_TOOLS = "lean,model-export"');
    expect(JSON.parse(line!.replace(/^AICB_FOOTPRINT_DIR = /, ""))).toBe(folder);
    expect(codexToml!.file).toMatch(/env already: add only the last line/);
    expect(s.steps.join(" ")).toContain("Codex hands an MCP server only");
  });
});
