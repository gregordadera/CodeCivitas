// The static online demo: the folder as it is built (page, data, licenses, policy, no trace of this machine), and the
// answers of `DemoBridge` from that folder held against those of a real server with the same sample city.
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  churnState,
  encodeChurn,
  type ServerMessage,
  type ViewCapabilities,
  type ViewMessage,
} from "@codecivitas/core";
import { ensureSample } from "../../cli/src/sample.js";
import { CodeCivitasServer, SERVER_VERSION } from "../../server/src/app.js";
import { withUncertainReasons } from "../../server/src/details-facts.js";
import { searchMembers } from "../../server/src/member-search.js";
// @ts-expect-error a build script without types
import { buildDemo, filesOf, leaks, localNames } from "../scripts/demo.mjs";
import { coverageMissing } from "../src/app/coverage-lens.js";
import type { FactInput } from "../src/app/fact-lens.js";
import { DEMO_UNAVAILABLE, DemoBridge, UNAVAILABLE } from "../src/bridge/demo.js";
import { chunkOf, DEMO_FORMAT, demoGraph, demoMembers } from "../src/bridge/demo-data.js";
import { DEMO_TOUR_NAME, demoTour } from "../src/bridge/demo-tour.js";

const CAPABILITIES: ViewCapabilities = { host: "widget", webgl: true, toolCalls: false, speech: false, tours: true };

let out = "";
let home = "";
let server: CodeCivitasServer;
let viewId = "";
const got: ServerMessage[] = [];
let demo: DemoBridge;
const heard: ServerMessage[] = [];

const read = (path: string) => readFileSync(join(out, path), "utf8");
const json = (path: string) => JSON.parse(read(path));

async function until<T>(find: () => T | undefined, what: string, ms = 30_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const found = find();
    if (found !== undefined) return found;
    if (Date.now() > end) throw new Error(`${what} did not come`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

let requests = 0;
type Request = Record<string, unknown> & { type: string };

/** The answer of the real server and of the demo to one request, without the request ID. */
async function both(message: Request): Promise<{ real: ServerMessage; mine: ServerMessage }> {
  const requestId = `r${++requests}`;
  const answered = (list: ServerMessage[]) => () => list.find((m) => (m as { requestId?: string }).requestId === requestId);
  server.hub.handle(viewId, { ...message, requestId } as ViewMessage);
  demo.send({ ...message, requestId } as ViewMessage);
  const real = await until(answered(got), `the server's answer to ${message.type}`);
  const mine = await until(answered(heard), `the demo's answer to ${message.type}`);
  return { real, mine };
}

beforeAll(async () => {
  out = mkdtempSync(join(tmpdir(), "demo-out-"));
  await buildDemo(out, {
    CodeCivitasServer,
    serverVersion: SERVER_VERSION,
    ensureSample,
    churnState,
    encodeChurn,
    demoTour,
    demoMembers,
    demoGraph,
    chunkOf,
    DEMO_FORMAT,
  });

  home = mkdtempSync(join(tmpdir(), "demo-server-"));
  server = new CodeCivitasServer({ home, port: 0, openBrowser: false, sources: false, trail: false, chronicle: false, buildWorker: false, compareWorker: false, lotWorker: false });
  await server.open(ensureSample(home, "demo").model);
  viewId = server.hub.attach((m) => got.push(m), CAPABILITIES).id;
  await until(() => (server.hub.status.state === "ready" ? true : undefined), "the sample city");

  demo = new DemoBridge({ capabilities: CAPABILITIES, load: async (path) => json(path), logic: { searchMembers, withUncertainReasons } });
  demo.onMessage((m) => heard.push(m));
  await demo.connect();
}, 180_000);

afterAll(async () => {
  demo?.close();
  await server?.close();
  for (const dir of [out, home]) if (dir) rmSync(dir, { recursive: true, force: true });
});

describe("the demo folder", () => {
  it("holds the page, the data and the licenses, and no source maps", () => {
    const files: string[] = filesOf(out);
    for (const file of ["index.html", "data/session.json", "data/tour.json", "data/code-facts.json", "data/graph.json", "data/members.json", "data/files.json", "LICENSE", "NOTICE", "THIRD_PARTY_LICENSES.txt"]) expect(files).toContain(file);
    expect(files.filter((f) => f.endsWith(".map"))).toEqual([]);
    expect(files.some((f) => /^assets\/.*architecture.*\.js$/i.test(f) || /^assets\/.*worker.*\.js$/i.test(f))).toBe(true);
    expect(read("THIRD_PARTY_LICENSES.txt")).toContain("three ");
    const size = files.reduce((n, f) => n + statSync(join(out, f)).size, 0);
    expect(size).toBeLessThan(25 * 1024 * 1024);
  });

  it("names every file of the page relative to it, so it runs under any sub-path", () => {
    const html = read("index.html");
    const loaded = [...html.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)="([^"]*)"/g)].map((x) => x[1]!);
    expect(loaded.length).toBeGreaterThan(0);
    for (const url of loaded) expect(url).toMatch(/^(\.\/|data:)/);
    for (const file of filesOf(out).filter((f: string) => f.endsWith(".js"))) expect(read(file)).not.toMatch(/["'`]\/assets\//);
  });

  it("forbids requests to other sites, and allows exactly its own inline scripts", () => {
    const html = read("index.html");
    const policy = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)"/)![1]!;
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("connect-src 'self'");
    expect(policy).not.toMatch(/https?:|\*|unsafe-eval/);
    expect(policy.match(/script-src [^;]*/)![0]).not.toContain("unsafe-inline");
    // The policy stands before the first script, or it would not cover it.
    expect(html.indexOf("Content-Security-Policy")).toBeLessThan(html.indexOf("<script"));
    const inline = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].filter((x) => !/\bsrc=/.test(x[1]!));
    expect(inline.length).toBeGreaterThan(0);
    for (const x of inline) expect(policy).toContain(`'sha256-${createHash("sha256").update(x[2]!.replace(/\r\n?/g, "\n")).digest("base64")}'`);
  });

  it("explains itself when opened from disk", () => {
    const html = read("index.html");
    expect(html).toContain('location.protocol === "file:"');
    expect(html).toContain("npx http-server");
  });

  it("names no path, user or machine of the build", () => {
    expect(leaks(out, localNames([home]))).toEqual([]);
    expect(json("data/graph.json").source.solution).toBe("Sample.slnx");
    expect(json("data/session.json").messages.find((m: ServerMessage) => m.type === "model.status").status.solution).toBe("Sample.slnx");
  });
});

describe("the demo bridge", () => {
  it("opens with the city of the sample and the tour as a built-in one", () => {
    const types = heard.map((m) => m.type);
    for (const type of ["hello", "model.status", "city", "codeSigns", "changes", "coverage", "churn", "views.lead", "scene", "tours"]) expect(types).toContain(type);
    const city = heard.find((m) => m.type === "city") as Extract<ServerMessage, { type: "city" }>;
    const real = got.filter((m) => m.type === "city").at(-1) as Extract<ServerMessage, { type: "city" }>;
    expect(city.city.labels).toEqual(real.city.labels);
    const tours = heard.find((m) => m.type === "tours") as Extract<ServerMessage, { type: "tours" }>;
    expect(tours.builtins).toMatchObject([{ name: DEMO_TOUR_NAME, title: "Show me around" }]);
    expect(demo.limits.lacks).toEqual(new Set(["agent", "save", "analyse"]));
  });

  it("answers cards, source and members as a server does", async () => {
    const graph = json("data/graph.json") as { types: { id: string }[] };
    const members = json("data/members.json") as { members: [string, number, string][]; edges: [number, number][] };
    const some = <T>(list: T[]) => list.filter((_, i) => i % Math.max(1, Math.floor(list.length / 12)) === 0);

    for (const { id } of some(graph.types)) {
      const details = await both({ type: "details.request", id });
      expect(details.real.type).toBe("details");
      expect(details.mine).toEqual(details.real);
      const source = await both({ type: "source.request", id });
      expect(source.real.type).toBe("source");
      expect(source.mine).toEqual(source.real);
      const line = await both({ type: "source.request", id, line: 3 });
      expect(line.mine).toEqual(line.real);
    }
    // Members that are called by others or call them, so the relations have something to show.
    const busy = some([...new Set(members.edges.flatMap((e) => [e[0], e[1]]))]).map((k) => members.members[k]!);
    for (const [id, , name] of busy) {
      const source = await both({ type: "source.request", id });
      expect(source.mine).toEqual(source.real);
      const relations = await both({ type: "member.relations.request", id });
      expect(relations.real.type).toBe("member.relations");
      expect(relations.mine).toEqual(relations.real);
      const search = await both({ type: "members.request", query: name.slice(0, 5) });
      expect(search.mine).toEqual(search.real);
      expect((search.mine as Extract<ServerMessage, { type: "members" }>).hits.length).toBeGreaterThan(0);
    }
  }, 60_000);

  it("draws the relations between types as a server does", async () => {
    const graph = json("data/graph.json") as { types: { id: string }[] };
    const overview = await both({ type: "arcs.request", query: { from: [] } });
    expect(overview.mine).toEqual(overview.real);
    expect((overview.mine as Extract<ServerMessage, { type: "arcs" }>).arcs.length).toBeGreaterThan(0);
    for (const id of [graph.types[0]!.id, graph.types[Math.floor(graph.types.length / 2)]!.id]) {
      const one = await both({ type: "arcs.request", query: { from: [id], direction: "both" } });
      expect(one.mine).toEqual(one.real);
    }
  }, 60_000);

  it("lists the solution as folders and files as a server does", async () => {
    const files = await both({ type: "files.request" });
    expect(files.real.type).toBe("files");
    expect(files.mine).toEqual(files.real);
    const graph = json("data/graph.json") as { types: { id: string }[] };
    expect((files.mine as Extract<ServerMessage, { type: "files" }>).tree.types).toBe(graph.types.length);
  });

  it("answers an unknown ID with an error, like a server", async () => {
    const { mine } = await both({ type: "details.request", id: "no-such-type" });
    expect(mine).toMatchObject({ type: "error", code: "unknown-symbol" });
  });

  it("refuses out loud what it cannot do", () => {
    const before = heard.length;
    for (const type of Object.keys(UNAVAILABLE)) demo.send({ type, requestId: `no-${type}` } as unknown as ViewMessage);
    const answers = heard.slice(before);
    expect(answers).toHaveLength(Object.keys(UNAVAILABLE).length);
    for (const a of answers) expect(a).toMatchObject({ type: "error", code: DEMO_UNAVAILABLE });
    for (const a of answers) expect((a as { message: string }).message).toMatch(/^Not in this demo:/);
  });

  it("plays its tour, and a step of the visitor pauses it", () => {
    const tourNow = () => (heard.filter((m) => m.type === "tour").at(-1) as Extract<ServerMessage, { type: "tour" }>).tour!;
    demo.send({ type: "tour.control", action: "start", file: DEMO_TOUR_NAME });
    expect(tourNow()).toMatchObject({ state: "playing", index: 0, titles: [{ lang: "de", title: "Führ mich herum" }] });
    expect(tourNow().total).toBeGreaterThanOrEqual(5);
    expect(tourNow().stations.every((s) => s.texts?.[0]?.lang === "de")).toBe(true);
    expect(heard.filter((m) => m.type === "scene").at(-1)).toMatchObject({ origin: "tour" });
    demo.send({ type: "tour.control", action: "next" });
    expect(tourNow().index).toBe(1);
    demo.send({ type: "state", state: { lastActions: [{ at: Date.now(), kind: "select" }] } } as unknown as ViewMessage);
    expect(tourNow()).toMatchObject({ state: "paused", pausedBy: "user" });
    demo.send({ type: "tour.control", action: "stop" });
    expect(tourNow().state).toBe("ended");
  });

  it("keeps a layer direction for as long as the page is open", () => {
    demo.send({ type: "layerStyle", style: "onion" } as unknown as ViewMessage);
    expect(heard.at(-1)).toMatchObject({ type: "model.status", status: { layerStyle: "onion" } });
  });
});

describe("what the host cannot bring", () => {
  it("is said by the lens instead of how to get it", () => {
    const input = { city: { stage: "full" }, coverage: { state: "none", reason: "no-file" }, hostNote: "Not here." } as unknown as FactInput;
    expect(coverageMissing(input)).toBe("Not here.");
    const { hostNote: _, ...without } = input;
    expect(coverageMissing(without)).not.toBe("Not here.");
  });
});
