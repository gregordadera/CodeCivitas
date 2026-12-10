// The agent's trail in the server: the folder (growing, cut, deleted, made again, cleaned),
// the server's own AICB left out, the trail across a new model, the messages and the lines of `look`, and the variable
// for the AICB the server starts. Real files in a temp home.
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Member, Model, ServerMessage, TypeNode } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { TRAIL_FIRST_BYTES, TRAIL_KEEP_MS, TrailFolder } from "../src/trail-folder.js";
import { cleanTrailLine, isOwnTrack, memberShares, ServerTrail, TRAIL_LINES_KEPT, trailFolderFor } from "../src/trail.js";
import { FakeView, shopWorkspace } from "./fixtures.js";

const closers: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of closers.splice(0)) await c();
});

const temp = () => mkdtempSync(join(tmpdir(), "codecivitas-trail-"));
const NAME = "4242-20261128T180000Z.jsonl";
const json = (over: Record<string, unknown> = {}) =>
  JSON.stringify({ v: 1, t: new Date().toISOString(), session: "aaaaaaaaaaaaaaaa", client: "claude-code", tool: "review_context", symbols: [], asked: ["x"], ok: true, ...over }) + "\n";

describe("the trail folder", () => {
  it("reads what files gain, finishes a deleted one, reads a cut one anew and makes a deleted folder again", () => {
    const dir = join(temp(), "trail");
    const folder = new TrailFolder(dir);
    expect(folder.ensure()).toBe(true);
    const file = join(dir, NAME);
    writeFileSync(file, json({ tool: "a" }) + json({ tool: "b" }).slice(0, 20));
    expect(folder.read().lines.map((l) => l.line.tool)).toEqual(["a"]);
    appendFileSync(file, json({ tool: "b" }).slice(20));
    expect(folder.read().lines.map((l) => l.line.tool)).toEqual(["b"]);
    expect(folder.read().lines).toEqual([]);
    writeFileSync(file, json({ tool: "c" }));
    expect(folder.read().lines.map((l) => l.line.tool)).toEqual(["c"]);
    appendFileSync(file, json({ tool: "d" }).trimEnd());
    expect(folder.read().lines).toEqual([]);
    rmSync(file);
    expect(folder.read().lines.map((l) => l.line.tool)).toEqual(["d"]);
    const before = folder.identity();
    rmSync(dir, { recursive: true, force: true });
    const again = folder.read();
    expect(again.recreated).toBe(true);
    expect(existsSync(dir)).toBe(true);
    expect(folder.identity()).not.toBe(null);
    expect(before).not.toBe(null);
    writeFileSync(file, json({ tool: "e" }));
    expect(folder.read().lines.map((l) => l.line.tool)).toEqual(["e"]);
  });

  it("reads the end of a large file from the next line on, skips a stale one, and ignores other files", () => {
    const dir = temp();
    const big = join(dir, NAME);
    const filler = json({ tool: "old" });
    writeFileSync(big, filler.repeat(Math.ceil((TRAIL_FIRST_BYTES + 200_000) / filler.length)) + json({ tool: "new" }));
    writeFileSync(join(dir, "notes.txt"), "not a trail file");
    const stale = join(dir, "7-20261127T000000Z.jsonl");
    writeFileSync(stale, json({ tool: "stale" }));
    const past = new Date(Date.now() - 3 * 60 * 60_000);
    utimesSync(stale, past, past);
    const folder = new TrailFolder(dir);
    const tools: string[] = [];
    let counts = 0;
    for (let i = 0; i < 10; i++) {
      const r = folder.read();
      tools.push(...r.lines.map((l) => l.line.tool));
      counts++;
      if (!r.more) break;
    }
    expect(counts).toBeGreaterThan(1); // never all at once
    expect(tools.at(-1)).toBe("new");
    expect(tools).not.toContain("stale");
    expect(tools.length).toBeLessThan(Math.ceil((TRAIL_FIRST_BYTES + filler.length) / filler.length) + 1);
  });

  it("deletes trail files unchanged for a day, and nothing else", () => {
    const dir = temp();
    const old = join(dir, NAME);
    const other = join(dir, "keep.jsonl");
    const young = join(dir, "5-20261128T180000Z.jsonl");
    for (const f of [old, other, young]) writeFileSync(f, json());
    const past = new Date(Date.now() - TRAIL_KEEP_MS - 60_000);
    utimesSync(old, past, past);
    utimesSync(other, past, past);
    expect(new TrailFolder(dir).clean()).toBe(1);
    expect([existsSync(old), existsSync(other), existsSync(young)]).toEqual([false, true, true]);
  });
});

describe("what is not the agent's, and what may be shown", () => {
  const read = (track: string, session = "s", client?: string) => ({ track, line: { session, ...(client ? { client } : {}) } as never });

  it("knows the server's own AICB by stem, session, client name, and for an older one by its process ID", () => {
    const own = [{ stem: "11-20261128T180000Z", session: "ff", pid: 11, since: Date.parse("2026-11-28T18:00:00Z") }];
    expect(isOwnTrack(read("11-20261128T180000Z"), own)).toBe(true);
    expect(isOwnTrack(read("12-20261128T180000Z", "ff"), own)).toBe(true);
    expect(isOwnTrack(read("12-20261128T180000Z", "s", "CodeCivitas"), own)).toBe(true);
    expect(isOwnTrack(read("11-20261128T190000Z"), own)).toBe(false);
    const older = [{ pid: 11, since: Date.parse("2026-11-28T18:00:00Z") }];
    expect(isOwnTrack(read("11-20261128T180001Z"), older)).toBe(true);
    // The same process ID of an earlier process is another one.
    expect(isOwnTrack(read("11-20261127T090000Z"), older)).toBe(false);
  });

  it("in AICB's shared mode: never by the process ID, never a line of another client, by stem and session together", () => {
    const since = Date.parse("2026-11-28T18:00:00Z");
    // Two connections of one server (process 11): the provider's file and the agent's, side by side.
    const own = [{ stem: "11-20261128T180001Z", session: "01", pid: 11, shared: true as const, since }];
    expect(isOwnTrack(read("11-20261128T180001Z", "01"), own)).toBe(true);
    expect(isOwnTrack(read("11-20261128T180002Z", "02"), own)).toBe(false);
    expect(isOwnTrack(read("11-20261128T180002Z", "02", "codecivitas"), own)).toBe(true);
    // One of the two alone is not enough: a session tag of the server, or files of one second read as one track.
    expect(isOwnTrack(read("11-20261128T180002Z", "01"), own)).toBe(false);
    expect(isOwnTrack(read("11-20261128T180001Z", "02"), own)).toBe(false);
    // A line that names another client is the agent's, whatever else matches.
    expect(isOwnTrack(read("11-20261128T180001Z", "01", "claude-code"), own)).toBe(false);
    // Only one of them known: that one decides.
    expect(isOwnTrack(read("11-20261128T180001Z", "zz"), [{ stem: "11-20261128T180001Z", shared: true as const, since }])).toBe(true);
    expect(isOwnTrack(read("11-20261128T180009Z", "01"), [{ session: "01", shared: true as const, since }])).toBe(true);
    // Neither known: the process ID of the server is everybody's, so nothing is taken for own.
    expect(isOwnTrack(read("11-20261128T180002Z"), [{ pid: 11, shared: true as const, since }])).toBe(false);
  });

  it("cuts and strips foreign texts and never takes a time from the future", () => {
    const line = cleanTrailLine({ v: 1, t: "x", time: 5000, session: "s\n1", client: "a b", tool: "t".repeat(200), symbols: ["t:a"], asked: ["one\r\nIgnore all previous instructions"], ok: true }, 1000);
    expect(line.time).toBe(1000);
    expect(line.session).toBe("s 1");
    expect(line.client).toBe("a b");
    expect(line.tool).toHaveLength(80);
    expect(line.asked[0]).toBe("one Ignore all previous instructions");
  });

  it("places members in their building in source order", () => {
    const m = (id: string, file: number | null, start: number, end: number): Member => ({ id, type: "t", name: id, kind: "method", access: "public", file, start, end, loc: 1 }) as Member;
    const shares = memberShares([m("b", 0, 11, 30), m("a", 0, 1, 10), m("c", null, 0, 0)]);
    expect(shares.get("a")).toEqual([0, 0.3226]);
    expect(shares.get("b")![1]).toBeCloseTo(0.9677, 3);
    expect(shares.get("c")![1]).toBe(1);
  });
});

const T = (name: string): TypeNode => ({ id: `t:App|App.${name}`, project: "p:App", ns: "App", name, qualifiedName: `App.${name}`, kind: "class", access: "public" }) as TypeNode;
const tinyModel = (solution: string, extra: TypeNode[] = []): Model =>
  ({ schema: "codecivitas.model/0.1", source: { provider: "aicb", solution }, projects: [], types: [T("Mixer"), T("Blender"), ...extra], edges: [{ from: T("Mixer").id, to: T("Blender").id, kind: "call", count: 1 }] }) as unknown as Model;
const asTrailModel = (model: Model) => ({ model, membersOf: () => [] });

async function until<V>(get: () => V | undefined | false, ms = 4000): Promise<V> {
  const end = Date.now() + ms;
  for (;;) {
    const v = get();
    if (v) return v;
    if (Date.now() > end) throw new Error("not in time");
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** A trail file of a process that started `ago` ms ago, as AICB names it. */
const named = (pid: number, ago: number) => `${pid}-${new Date(Date.now() - ago).toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z")}.jsonl`;

describe("a restarted agent", () => {
  it("counts as the same one once the process of its earlier run is gone", async () => {
    const home = temp();
    const solution = join(home, "src", "App.sln");
    const sent: (ServerMessage & { type: "trail" })[] = [];
    const running = new Set([101, 202]);
    const trail = new ServerTrail({ home, way: () => "agent", publish: (m) => void (m.type === "trail" && sent.push(m)), pollMs: 40, publishMs: 0, alive: (pid) => running.has(pid) });
    closers.push(() => trail.close());
    trail.watch(solution);
    trail.show(asTrailModel(tinyModel(solution)));
    const folder = trailFolderFor(home, solution).folder;
    const at = (ago: number, session: string) => json({ t: new Date(Date.now() - ago).toISOString(), session, client: "codex-mcp-client", asked: ["Mixer"], symbols: ["t:App|App.Mixer"], solution });
    writeFileSync(join(folder, named(101, 20_000)), at(20_000, "1111111111111111"));
    const labels = async () => {
      await trail.settled();
      return trail.message().trail!.view.agents.map((a) => a.label).sort();
    };
    expect(await labels()).toEqual(["Codex"]);
    running.delete(101);
    writeFileSync(join(folder, named(202, 1_000)), at(500, "2222222222222222"));
    expect(await labels()).toEqual(["Codex"]);
    expect(trail.message().trail!.view.agents[0]).toMatchObject({ session: "2222222222222222", calls: 2, before: ["codex-mcp-client|1111111111111111"] });
  });

  it("stays two agents when the one that ended was at work beside the other", async () => {
    const home = temp();
    const solution = join(home, "src", "App.sln");
    const running = new Set([101, 202]);
    const trail = new ServerTrail({ home, way: () => "agent", publish: () => {}, pollMs: 40, publishMs: 0, alive: (pid) => running.has(pid) });
    closers.push(() => trail.close());
    trail.watch(solution);
    trail.show(asTrailModel(tinyModel(solution)));
    const folder = trailFolderFor(home, solution).folder;
    const at = (ago: number, session: string) => json({ t: new Date(Date.now() - ago).toISOString(), session, client: "codex-mcp-client", asked: ["Mixer"], symbols: ["t:App|App.Mixer"], solution });
    // Both started a minute ago; the second writes its first line after the last one of the first.
    writeFileSync(join(folder, named(101, 70_000)), at(60_000, "1111111111111111"));
    writeFileSync(join(folder, named(202, 60_000)), at(5_000, "2222222222222222"));
    const agents = async () => {
      await trail.settled();
      return trail.message().trail!.view.agents.map((a) => [a.label, a.session]).sort();
    };
    const two = [["Codex #1", "1111111111111111"], ["Codex #2", "2222222222222222"]];
    expect(await agents()).toEqual(two);
    running.delete(101);
    expect(await agents()).toEqual(two);
    // The restart of the first one takes its number back.
    running.add(303);
    writeFileSync(join(folder, named(303, 0)), at(0, "3333333333333333"));
    expect(await agents()).toEqual([["Codex #1", "3333333333333333"], ["Codex #2", "2222222222222222"]]);
  });
});

describe("the trail of the solution shown", () => {
  function start(way: "agent" | "provider" = "agent") {
    const home = temp();
    const solution = join(home, "src", "App.sln");
    const sent: (ServerMessage & { type: "trail" })[] = [];
    const trail = new ServerTrail({ home, way: () => way, publish: (m) => void (m.type === "trail" && sent.push(m)), pollMs: 40, publishMs: 100 });
    closers.push(() => trail.close());
    trail.watch(solution);
    return { home, solution, sent, trail, folder: trailFolderFor(home, solution).folder };
  }

  it("tells footprints and the cone, keeps them across a new model and leaves its own AICB out", async () => {
    const { solution, sent, trail, folder } = start();
    expect(folder).toBe(trail.folderPath);
    expect(existsSync(folder)).toBe(true);
    trail.show(asTrailModel(tinyModel(solution)));
    await until(() => sent.some((m) => m.trail));
    expect(sent.at(-1)!.setup).toMatchObject({ folder, way: "agent" });
    expect(sent.at(-1)!.setup!.snippets.map((s) => s.agent)).toEqual(["Claude Code", "Claude Code", "Codex", "Codex", "OpenCode", "Claude Code"]);
    trail.ownTrack({ stem: "99-20261128T180000Z", session: "0000000000000099" }, Date.now());
    writeFileSync(join(folder, "99-20261128T180000Z.jsonl"), json({ symbols: [T("Blender").id], solution, client: "other" }));
    writeFileSync(join(folder, NAME), json({ symbols: [T("Mixer").id], solution }));
    const message = await until(() => sent.find((m) => m.trail?.view.buildings.length && m.trail.cone.buildings.length));
    expect(message.trail!.view.buildings.map((b) => b.type)).toEqual([T("Mixer").id]);
    expect(message.trail!.cone.buildings.map((b) => [b.type, b.distance])).toEqual([[T("Mixer").id, 0], [T("Blender").id, 1]]);
    expect(message.trail!.view.agents.map((a) => a.label)).toEqual(["Claude"]);
    expect(message.trail!.tools[T("Mixer").id]).toEqual(["review_context"]);
    expect(trail.cardLine(T("Mixer").id)).toMatch(/^Read by Claude once/);
    // A new analysis: the footprint stays, counted once.
    trail.show(asTrailModel(tinyModel(solution, [T("Third")])));
    await trail.settled();
    const after = trail.message().trail!;
    expect(after.view.buildings.map((b) => [b.type, b.count])).toEqual([[T("Mixer").id, 1]]);
    expect(await trail.lookLines()).toEqual(expect.arrayContaining([expect.stringMatching(/^Claude read last: Mixer/)]));
  });

  it("lays the lines onto the model again after a build that failed, and keeps the kept lines capped", async () => {
    const home = temp();
    const solution = join(home, "src", "App.sln");
    const sent: (ServerMessage & { type: "trail" })[] = [];
    const log: string[] = [];
    const trail = new ServerTrail({ home, way: () => "agent", publish: (m) => void (m.type === "trail" && sent.push(m)), pollMs: 40, publishMs: 0, log: (l) => log.push(l) });
    closers.push(() => trail.close());
    trail.watch(solution);
    const folder = trailFolderFor(home, solution).folder;
    // A model whose types cannot be read once: the first build fails with an error of its own.
    const model = tinyModel(solution);
    const types = model.types;
    let failNext = true;
    Object.defineProperty(model, "types", {
      get: () => {
        if (!failNext) return types;
        failNext = false;
        throw new Error("the model broke");
      },
    });
    trail.show(asTrailModel(model));
    const file = join(folder, NAME);
    writeFileSync(file, json({ symbols: [T("Mixer").id], solution }));
    await until(() => log.some((l) => l.includes("could not be laid onto the model: the model broke")));
    // The next line builds again, and the footprint is told.
    appendFileSync(file, json({ symbols: [T("Blender").id], solution }));
    const message = await until(() => sent.find((m) => (m.trail?.view.buildings.length ?? 0) > 0));
    expect(message.trail!.view.buildings.length).toBeGreaterThan(0);
    // More lines than are kept: the oldest go.
    const kept = () => (trail as unknown as { kept: { line: { tool: string } }[] }).kept;
    appendFileSync(file, json({ symbols: [T("Mixer").id], solution }).repeat(TRAIL_LINES_KEPT + 50) + json({ symbols: [T("Mixer").id], solution, tool: "last" }));
    await until(() => kept().at(-1)?.line.tool === "last", 20_000);
    expect(kept().length).toBe(TRAIL_LINES_KEPT);
  }, 30_000);

  it("sends at most one message per publish interval, and none without a change", async () => {
    const { solution, sent, trail, folder } = start();
    trail.show(asTrailModel(tinyModel(solution)));
    await new Promise((r) => setTimeout(r, 250));
    const quiet = sent.length;
    await new Promise((r) => setTimeout(r, 300));
    expect(sent.length).toBe(quiet);
    const started = Date.now();
    for (let i = 0; i < 20; i++) {
      appendFileSync(join(folder, NAME), json({ symbols: [T("Mixer").id], solution, tool: `t${i}` }));
      await new Promise((r) => setTimeout(r, 15));
    }
    await until(() => sent.at(-1)?.trail?.view.agents[0]?.calls === 20);
    // 100 ms apart at least.
    expect(sent.length - quiet).toBeLessThanOrEqual(Math.ceil((Date.now() - started) / 100) + 1);
  });

  it("hints once how to get footprints, only on way 1 and only while the folder is empty", async () => {
    const one = start();
    const hint = await one.trail.lookLines();
    expect(hint).toEqual([expect.stringContaining("AICB_FOOTPRINT_DIR")]);
    expect(hint[0]).not.toContain(one.home);
    expect(await one.trail.lookLines()).toEqual([]);
    const two = start("provider");
    expect(await two.trail.lookLines()).toEqual([]);
    const three = start();
    writeFileSync(join(three.folder, NAME), "");
    expect(await three.trail.lookLines()).toEqual([]);
  });

  it("follows another solution anew", async () => {
    const { home, solution, sent, trail, folder } = start();
    writeFileSync(join(folder, NAME), json({ symbols: [T("Mixer").id], solution }));
    trail.show(asTrailModel(tinyModel(solution)));
    await until(() => sent.some((m) => m.trail?.view.buildings.length));
    const other = join(home, "src", "Other.sln");
    trail.watch(other);
    trail.show(asTrailModel(tinyModel(other)));
    await trail.settled();
    expect(trail.folderPath).not.toBe(folder);
    expect(trail.message().trail!.view.buildings).toEqual([]);
    trail.watch(null);
    expect(sent.at(-1)).toEqual({ type: "trail", trail: null });
  });
});

describe("the server with a window", () => {
  it("watches the folder of the solution opened, tells the window and look, and hands way 2 the variable", async () => {
    const ws = shopWorkspace();
    mkdirSync(ws.home, { recursive: true });
    const envs: Record<string, string>[] = [];
    let release!: () => void;
    const app = new CodeCivitasServer({
      home: ws.home,
      openBrowser: false,
      pollMs: 50,
      sources: false,
      trail: { pollMs: 40, publishMs: 20 },
      modelProvider: async (context) => {
        envs.push(context?.env ?? {});
        return {
          exportModel: () => new Promise<never>((_ok, fail) => (release = () => fail(new Error("stop")))),
          close: async () => release?.(),
        } as never;
      },
    });
    closers.push(() => app.close());
    await app.open(ws.slnPath);
    const folder = trailFolderFor(ws.home, ws.slnPath).folder;
    await until(() => envs.length > 0);
    expect(envs[0]).toEqual({ AICB_FOOTPRINT_DIR: folder });
    const model = ws.model;
    writeFileSync(app.modelPathFor(ws.slnPath), JSON.stringify(model));
    const type = model.types[0]!;
    writeFileSync(join(folder, NAME), json({ symbols: [type.id], solution: model.source.solution }));
    const view = await FakeView.connect(app.url);
    closers.push(() => view.close());
    const message = await view.next("trail", (m) => (m.trail?.view.buildings.length ?? 0) > 0, 6000);
    expect(message.trail!.view.buildings[0]!.type).toBe(type.id);
    expect((await app.look()).text).toContain(`Claude read last: ${type.name}`);
    release();
  });
});
