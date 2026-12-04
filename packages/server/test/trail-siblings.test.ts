// Footprints and events of another copy of the same solution: an agent that works in a git worktree opens the window on
// the worktree's copy, while its AICB writes into the trail folder of the main checkout its entry names. Real files in
// a temp home: a repository with a worktree nested in it, as the Claude desktop app makes them.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Model, TimelineLine, TrailLine, TypeNode } from "@codecivitas/core";
import { ServerTrail, trailFolderFor } from "../src/trail.js";
import { repositoryOf, SiblingFilter, siblingTrailFolders } from "../src/trail-siblings.js";

const closers: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of closers.splice(0)) await c();
});

const temp = () => mkdtempSync(join(tmpdir(), "codecivitas-siblings-"));
const T = (name: string): TypeNode =>
  ({ id: `t:App|App.${name}`, project: "p:App", ns: "App", name, qualifiedName: `App.${name}`, kind: "class", access: "public", files: [{ path: `src/${name}.cs`, start: 0, end: 100 }] }) as unknown as TypeNode;
const model = (solution: string): Model =>
  ({ schema: "codecivitas.model/0.1", source: { provider: "aicb", solution, revision: "v2:00000000000000AA" }, projects: [], types: [T("Mixer"), T("Blender")], edges: [] }) as unknown as Model;
const stemOf = (pid: number, at: number) => `${pid}-${new Date(at).toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z")}`;
const slash = (p: string) => p.replace(/\\/g, "/");
const lines = (ls: object[]) => ls.map((l) => JSON.stringify(l)).join("\n") + "\n";

/** A repository with its solution, and a worktree inside it with the same solution. */
function repository() {
  const home = temp();
  const repo = join(home, "repo");
  const wt = join(repo, ".claude", "worktrees", "show-me");
  mkdirSync(join(repo, ".git"), { recursive: true });
  mkdirSync(wt, { recursive: true });
  writeFileSync(join(wt, ".git"), "gitdir: ../../../.git/worktrees/show-me\n");
  return { home, repo, wt, main: join(repo, "App.sln"), copy: join(wt, "App.sln") };
}

describe("the trail folders of other copies of a solution", () => {
  it("finds the folders of the same name beside its own, never another name or its own", () => {
    const home = temp();
    const trails = join(home, "trails");
    for (const n of ["App-0123456789", "App-abcdef0123", "app-1111111111", "App.Core-2222222222", "App-notahash12", "Other-3333333333"]) mkdirSync(join(trails, n), { recursive: true });
    writeFileSync(join(trails, "App-4444444444"), "a file, not a folder");
    const own = join(trails, "App-0123456789");
    expect(siblingTrailFolders(own, "linux").map((p) => p.slice(trails.length + 1)).sort()).toEqual(["App-abcdef0123"]);
    expect(siblingTrailFolders(own, "win32").map((p) => p.slice(trails.length + 1)).sort()).toEqual(["App-abcdef0123", "app-1111111111"]);
    expect(siblingTrailFolders(join(home, "nowhere", "App-0123456789"))).toEqual([]);
  });

  it("takes AICB lines that name the solution shown, and a start without a path only from a process that named it", () => {
    const { copy, main } = repository();
    const filter = new SiblingFilter(copy);
    const line = (solution?: string) => ({ v: 1, t: "", time: 0, session: "s", tool: "find_symbol", symbols: [], asked: [], ok: true, ...(solution ? { solution } : {}) }) as TrailLine;
    // Unknown process: a line without a path is not taken.
    expect(filter.footprint(line(), "1-a")).toBe(false);
    expect(filter.footprint(line(slash(copy).toUpperCase()), "1-a")).toBe(true);
    expect(filter.footprint(line(), "1-a")).toBe(true);
    expect(filter.footprint(line(slash(main)), "2-b")).toBe(false);
    expect(filter.footprint(line(), "2-b")).toBe(false);
    const start = { ev: 1, t: "", time: 0, kind: "start", source: "aicb", session: "s", tool: "impact_of_change", asked: [] } as unknown as TimelineLine;
    expect(filter.event(start, "1-a")).toBe(true);
    expect(filter.event(start, "2-b")).toBe(false);
    // AICB 0.5.600.1 as released names the solution in the start too: taken from a process not seen before.
    expect(filter.event({ ...start, solution: slash(copy) } as TimelineLine, "3-c")).toBe(true);
    expect(filter.event({ ...start, solution: slash(main) } as TimelineLine, "4-d")).toBe(false);
  });

  it("takes the agent's own tools only from an agent that worked in the repository of the copy shown", () => {
    const { copy, main, repo, wt } = repository();
    expect(repositoryOf(copy)).toBe(wt);
    expect(repositoryOf(main)).toBe(repo);
    const agent = (cwd?: string) => ({ ev: 1, t: "", time: 0, kind: "end", source: "agent", harness: "claude-code", agentSession: "x", tool: "Read", ...(cwd ? { cwd } : {}) }) as unknown as TimelineLine;
    const inCopy = new SiblingFilter(copy);
    expect(inCopy.event(agent(wt), "agent:x")).toBe(true);
    expect(inCopy.event(agent(join(wt, "src")), "agent:x")).toBe(true);
    // The main checkout holds the worktree, but an agent there worked on the main checkout.
    expect(inCopy.event(agent(repo), "agent:x")).toBe(false);
    expect(inCopy.event(agent(), "agent:x")).toBe(false);
    const inMain = new SiblingFilter(main);
    expect(inMain.event(agent(repo), "agent:x")).toBe(true);
    expect(inMain.event(agent(wt), "agent:x")).toBe(false);
  });

  it("shows in the worktree's window what its agent did, though its AICB writes into the main checkout's folder", async () => {
    const { home, repo, wt, main, copy } = repository();
    const mainFolder = trailFolderFor(home, main).folder;
    mkdirSync(mainFolder, { recursive: true });
    const now = Date.now();
    const at = (ms: number) => new Date(now - 60_000 + ms).toISOString();
    // The worktree's agent: its AICB, and its own tools.
    const ours = { source: "aicb", session: "aaaaaaaaaaaaaaaa", pid: 4242, client: "claude-code" };
    const stem = stemOf(4242, now - 61_000);
    writeFileSync(join(mainFolder, `${stem}.events.ndjson`), lines([
      { ev: 1, t: at(0), kind: "start", call: "1", ...ours, tool: "find_symbol", asked: ["Mixer"] },
      { ev: 1, t: at(50), kind: "end", call: "1", ...ours, solution: slash(copy), tool: "find_symbol", asked: ["Mixer"], symbols: ["t:App|App.Mixer"], found: 1, ok: true, ms: 50 },
      { ev: 1, t: at(100), kind: "start", call: "2", ...ours, tool: "impact_of_change", asked: ["Mixer"] },
    ]));
    writeFileSync(join(mainFolder, `${stem}.jsonl`), JSON.stringify({ v: 1, t: at(50), session: ours.session, pid: 4242, client: "claude-code", solution: slash(copy), tool: "find_symbol", symbols: ["t:App|App.Mixer"], asked: ["Mixer"], ok: true }) + "\n");
    writeFileSync(join(mainFolder, "agent-claude-code-wt.events.ndjson"), lines([
      { ev: 1, t: at(200), kind: "start", call: "toolu_1", source: "agent", harness: "claude-code", agentSession: "wt", cwd: slash(wt), tool: "Edit", paths: [`${slash(wt)}/src/Blender.cs`] },
      { ev: 1, t: at(260), kind: "end", call: "toolu_1", source: "agent", harness: "claude-code", agentSession: "wt", cwd: slash(wt), tool: "Edit", paths: [`${slash(wt)}/src/Blender.cs`], ok: true, ms: 60 },
    ]));
    // Another agent on the main checkout: neither its AICB nor its tools are the worktree's.
    const theirs = { source: "aicb", session: "bbbbbbbbbbbbbbbb", pid: 5353, client: "codex" };
    const other = stemOf(5353, now - 61_000);
    writeFileSync(join(mainFolder, `${other}.events.ndjson`), lines([
      { ev: 1, t: at(300), kind: "end", call: "9", ...theirs, solution: slash(main), tool: "find_usages", asked: ["Blender"], symbols: ["t:App|App.Blender"], ok: true, ms: 20 },
    ]));
    writeFileSync(join(mainFolder, `${other}.jsonl`), JSON.stringify({ v: 1, t: at(300), session: theirs.session, pid: 5353, client: "codex", solution: slash(main), tool: "find_usages", symbols: ["t:App|App.Blender"], asked: ["Blender"], ok: true }) + "\n");
    writeFileSync(join(mainFolder, "agent-claude-code-main.events.ndjson"), lines([
      { ev: 1, t: at(400), kind: "end", call: "toolu_9", source: "agent", harness: "claude-code", agentSession: "main", cwd: slash(repo), tool: "Read", paths: [`${slash(repo)}/src/Mixer.cs`], ok: true, ms: 5 },
    ]));

    const log: string[] = [];
    const trail = new ServerTrail({ home, way: () => "agent", publish: () => {}, pollMs: 40, publishMs: 0, alive: (pid) => pid === 4242, log: (l) => log.push(l) });
    closers.push(() => trail.close());
    trail.watch(copy);
    trail.show({ model: model(slash(copy)), membersOf: () => [] });
    await trail.settled();
    trail.timeline.flush();
    const view = trail.timeline.message().timeline!;
    expect(view.entries.map((e) => [e.tool, e.state]).sort()).toEqual([
      ["Edit", "done"],
      ["find_symbol", "done"],
      ["impact_of_change", "running"],
    ]);
    expect(view.entries.find((e) => e.tool === "Edit")!.paths).toEqual([{ text: "src/Blender.cs", type: "t:App|App.Blender" }]);
    const footprints = trail.message().trail!.view;
    expect(footprints.buildings.map((b) => b.type)).toEqual(["t:App|App.Mixer"]);
    expect(log.some((l) => l.includes("another copy"))).toBe(true);
    // The window's own folder is untouched by this, and the main checkout's folder is not cleaned or made by it.
    expect(trail.folderPath).toBe(trailFolderFor(home, copy).folder);
  });
});
