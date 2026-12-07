import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { Model, ServerMessage, TourInfo, ViewState } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { createMcpServer } from "../src/mcp.js";
import { FakeView, shopModel, shopWorkspace } from "./fixtures.js";
import { validators } from "../../core/test/helpers.js";

const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";
const CONTROLLER = "t:Shop.Web|Shop.Web.Controllers.InvoiceController";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

async function waitFor(test: () => boolean, timeoutMs = 6000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!test()) {
    if (Date.now() > until) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 15));
  }
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The type `from` under a new simple name, with its members and relations (a rename between two analyses). */
function renamed(model: Model, from: string, name: string): Model {
  const m = structuredClone(model);
  const t = m.types.find((x) => x.id === from)!;
  const project = from.slice(2, from.indexOf("|"));
  t.name = name;
  t.qualifiedName = `${t.ns}.${name}`;
  t.id = `t:${project}|${t.qualifiedName}`;
  for (const e of m.edges) {
    if (e.from === from) e.from = t.id;
    if (e.to === from) e.to = t.id;
  }
  const ids = new Map<string, string>();
  for (const x of m.members ?? []) {
    if (x.type !== from) continue;
    const id = x.id.replace(`|Shop.Billing.InvoiceService.`, `|${t.qualifiedName}.`);
    ids.set(x.id, id);
    x.id = id;
    x.type = t.id;
  }
  for (const e of m.memberEdges ?? []) {
    e.from = ids.get(e.from) ?? e.from;
    e.to = ids.get(e.to) ?? e.to;
  }
  for (const x of m.types) if (x.outer === from) x.outer = t.id;
  return m;
}

/** The shop opened from its .sln, one window, and an agent over MCP (in memory). */
async function setup(options: { view?: boolean; tourWaitMs?: number } = {}) {
  const ws = shopWorkspace();
  const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, ackTimeoutMs: 1500, pollMs: 30, tourWaitMs: options.tourWaitMs ?? 3000 });
  cleanup.push(() => app.close());
  const modelPath = app.modelPathFor(ws.slnPath);
  mkdirSync(dirname(modelPath), { recursive: true });
  writeFileSync(modelPath, JSON.stringify(ws.model));
  const mcp = createMcpServer(app);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await mcp.connect(serverSide);
  const client = new Client({ name: "claude-code", version: "0" });
  await client.connect(clientSide);
  cleanup.push(() => client.close());
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await client.callTool({ name, arguments: args });
    return { text: (r.content as { text: string }[])[0]!.text, error: r.isError === true };
  };
  const opened = await call("codecivitas_open", { path: ws.slnPath });
  await waitFor(() => app.hub.modelStore !== null);
  let v: FakeView | null = null;
  if (options.view !== false) {
    v = await FakeView.connect(/Window: (\S+)/.exec(opened.text)![1]!);
    cleanup.push(() => v!.close());
    await v.next("city", (m) => m.city.stage === "full");
  }
  const write = async (model: Model) => {
    const before = app.hub.modelStore;
    writeFileSync(modelPath, JSON.stringify(model));
    await waitFor(() => app.hub.modelStore !== before && app.hub.modelStore?.model !== before?.model);
  };
  return { ws, app, v: v!, call, write, url: /Window: (\S+)/.exec(opened.text)![1]! };
}

const tourScenes = (v: FakeView) => v.messages.filter((m): m is ServerMessage & { type: "scene" } => m.type === "scene" && m.origin === "tour");
const lastTour = (v: FakeView): TourInfo | null => {
  const all = v.messages.filter((m): m is ServerMessage & { type: "tour" } => m.type === "tour");
  return all[all.length - 1]?.tour ?? null;
};
/** The view's own step when a station's text is done (what the tour player in the window will send). */
const done = (v: FakeView, at: number) => v.send({ type: "tour.control", action: "next", at, auto: true });
/** The user moves in the city: a navigation input, reported with the view's state. */
const userMoves = (v: FakeView, app: CodeCivitasServer) => {
  const at = Date.now();
  const state: ViewState = { scene: app.hub.scene, userActiveAt: at, lastActions: [{ at, action: "camera" }], inView: [] };
  v.send({ type: "state", state });
};

const FIVE = [
  { text: "Four projects make up the shop.", scene: { camera: { frame: [], distance: "land" } }, symbols: ["Shop.Core", "Shop.Web"] },
  { text: "Billing is the heart of the core.", scene: { select: ["Shop.Billing"] }, symbols: ["InvoiceService"] },
  { text: "The controller calls the service.", scene: { select: ["InvoiceService"], lens: "relations", focus: { direction: "in", depth: 1, rest: "dim" } }, symbols: ["InvoiceController"] },
  { text: "Issue makes an invoice.", scene: { open: { symbol: "InvoiceService.Issue" } }, symbols: ["InvoiceService.Issue"] },
  { text: "Every request starts in Program.", scene: { select: ["Shop.Web.Program"], marks: [{ at: "Shop.Web.Program", text: "start" }] } },
];

describe("tours over MCP and the window", () => {
  it("starts an agent tour of five stations with the first one at once and plays them in order to the end", async () => {
    const { app, v, call } = await setup();
    const t0 = performance.now();
    const started = call("codecivitas_tour", { do: "start", title: "The shop", total: 5, stations: [FIVE[0]] });
    const first = await v.next("scene", (m) => m.origin === "tour");
    const firstMs = performance.now() - t0;
    const result = await started;
    const resultMs = performance.now() - t0;
    console.log(`first station: scene in the window after ${firstMs.toFixed(1)} ms, tool answer after ${resultMs.toFixed(1)} ms`);
    expect(firstMs).toBeLessThan(500);
    expect(result.error).toBe(false);
    expect(result.text).toMatch(/Tour "The shop" started with 1 of 5 stations\. Station 1\/5: .*Confirmed after/);
    expect(result.text).toContain('Add stations 2 to 5 with do "add"');
    expect(first.tour).toEqual({ id: 1, index: 0 });
    // The tour message comes first, so the window knows the text when the scene arrives.
    const tourAt = v.messages.findIndex((m) => m.type === "tour" && m.tour?.state === "playing" && m.tour.index === 0);
    expect(tourAt).toBeGreaterThan(-1);
    expect(tourAt).toBeLessThan(v.messages.indexOf(first));
    await expect.poll(() => lastTour(v)).toMatchObject({ title: "The shop", origin: "agent", author: "Claude", total: 5, state: "playing", stations: [{ title: "Overview of Shop", titles: [{ lang: "de", title: "Überblick über Shop" }], seconds: 4, symbols: [{ id: "p:Shop.Core" }, { id: "p:Shop.Web" }] }] });
    // A station is complete: what it leaves out is reset.
    expect(first.scene).toMatchObject({ select: [], lens: "overview", focus: null, open: null, marks: [], camera: { frame: [], distance: "land" } });

    // The window finishes station 1 before the agent added more: it waits.
    done(v, 0);
    await waitFor(() => lastTour(v)?.state === "waiting");
    expect((await call("codecivitas_look", {})).text).toMatch(/station 1\/5 "Overview of Shop", waiting for station 2/);

    const added = await call("codecivitas_tour", { do: "add", stations: FIVE.slice(1) });
    expect(added.text).toMatch(/^Added stations 2 to 5 of 5\. Station 2\/5: /);
    for (let k = 1; k < 5; k++) {
      await waitFor(() => tourScenes(v).length === k + 1);
      done(v, k);
    }
    await waitFor(() => lastTour(v)?.state === "ended");
    const scenes = tourScenes(v);
    expect(scenes.map((s) => s.tour!.index)).toEqual([0, 1, 2, 3, 4]);
    expect(scenes[2]!.scene).toMatchObject({ select: [SERVICE], lens: "relations", focus: { direction: "in" }, camera: { frame: [SERVICE] } });
    expect(scenes[3]!.scene.open).toEqual({ symbol: "m:Shop.Core|Shop.Billing.InvoiceService.Issue(Shop.Billing.Invoice)" });
    expect(lastTour(v)!.stations.map((s) => s.title)).toEqual(["Overview of Shop", "Billing", "InvoiceService", "InvoiceService.Issue", "Program"]);
    // The view's step for a station it already left is not taken twice.
    done(v, 3);
    await pause(100);
    expect(tourScenes(v)).toHaveLength(5);
    expect(app.hub.scene.select).toEqual(["t:Shop.Web|Shop.Web.Program"]);
  });

  it("steps next, back and to a station, pauses and resumes, for the agent and the tour bar", async () => {
    const { v, call } = await setup();
    await call("codecivitas_tour", { do: "start", title: "Steps", stations: FIVE });
    expect((await call("codecivitas_tour", { do: "next" })).text).toMatch(/^Station 2\/5: /);
    expect((await call("codecivitas_tour", { do: "go", n: 4 })).text).toMatch(/^Station 4\/5: .*Code panel: InvoiceService\.Issue/);
    expect((await call("codecivitas_tour", { do: "back" })).text).toMatch(/^Station 3\/5/);
    expect((await call("codecivitas_tour", { do: "go", n: 9 })).error).toBe(true);
    expect((await call("codecivitas_tour", { do: "pause" })).text).toBe("Paused at station 3.");
    await expect.poll(() => lastTour(v)).toMatchObject({ state: "paused", pausedBy: "agent", agentAction: "pause", index: 2 });
    expect((await call("codecivitas_look", {})).text).toMatch(/station 3\/5 "InvoiceService", paused by you; resume/);
    // The view's own step does nothing while paused.
    done(v, 2);
    await pause(80);
    expect(tourScenes(v).map((s) => s.tour!.index)).toEqual([0, 1, 3, 2]);
    expect((await call("codecivitas_tour", { do: "resume" })).text).toMatch(/^Station 3\/5/);
    await expect.poll(() => lastTour(v)?.state).toBe("playing");

    // The tour bar: next, back, go, pause, resume, stop.
    v.send({ type: "tour.control", action: "next", at: 2 });
    await waitFor(() => tourScenes(v).length === 6);
    v.send({ type: "tour.control", action: "go", index: 0 });
    await waitFor(() => tourScenes(v).length === 7);
    v.send({ type: "tour.control", action: "back", at: 0 });
    await waitFor(() => tourScenes(v).length === 8);
    v.send({ type: "tour.control", action: "pause" });
    await waitFor(() => lastTour(v)?.state === "paused");
    expect(lastTour(v)!.pausedBy).toBe("button");
    v.send({ type: "tour.control", action: "resume" });
    await waitFor(() => tourScenes(v).length === 9);
    expect(tourScenes(v).map((s) => s.tour!.index)).toEqual([0, 1, 3, 2, 2, 3, 0, 0, 0]);
    const bad = await v.request({ type: "tour.control", action: "go", index: 7, requestId: "g1" });
    expect(bad).toMatchObject({ type: "error", code: "bad-tour", requestId: "g1" });
    v.send({ type: "tour.control", action: "stop" });
    await waitFor(() => lastTour(v)?.state === "ended");
  });

  it("lets a navigation input of the user pause the tour instead of being overwritten by it", async () => {
    const { app, v, call } = await setup();
    await call("codecivitas_tour", { do: "start", title: "Priority", stations: FIVE });
    await expect.poll(() => lastTour(v)?.state).toBe("playing");
    userMoves(v, app);
    await waitFor(() => lastTour(v)?.state === "paused");
    expect(lastTour(v)!.pausedBy).toBe("user");
    // The window's step after the station's text does not move the camera away from the user.
    done(v, 0);
    await pause(80);
    expect(tourScenes(v)).toHaveLength(1);
    // The agent asks for the next station while the user works: it is held, nothing is sent.
    const held = await call("codecivitas_tour", { do: "next" });
    expect(held.text).toMatch(/The user is working in the window, so station 2\/5 waits/);
    expect(tourScenes(v)).toHaveLength(1);
    await expect.poll(() => lastTour(v)).toMatchObject({ state: "paused", pausedBy: "user", index: 1 });
    expect((await call("codecivitas_look", {})).text).toMatch(/paused by the user/);
    // A scene of the agent's own during a tour pauses it as well.
    v.send({ type: "tour.control", action: "resume" });
    await waitFor(() => tourScenes(v).length === 2);
    expect(tourScenes(v)[1]!.tour!.index).toBe(1);
    // Notes alone change nothing the tour shows: it plays on.
    expect((await call("codecivitas_show", { marks: [{ at: "Invoice", text: "The bill." }] })).text).toContain("Your notes: 1 on Invoice.");
    await new Promise((r) => setTimeout(r, 100));
    expect(lastTour(v)?.state).not.toBe("paused");
    expect((await call("codecivitas_look", {})).text).not.toMatch(/paused/);
    await call("codecivitas_show", { select: ["Invoice"] });
    // The tour bar need not guess: the agent showed something, it did not press pause.
    await expect.poll(() => lastTour(v)).toMatchObject({ state: "paused", pausedBy: "agent", agentAction: "show" });
    expect((await call("codecivitas_look", {})).text).toMatch(/paused because you showed a scene of your own; resume plays this station again/);
  });

  it("takes a question of the user from the window to the agent, and the agent's answer back as a detour", async () => {
    const { v, call } = await setup();
    await call("codecivitas_tour", { do: "start", title: "Questions", stations: FIVE });
    v.send({ type: "tour.control", action: "next", at: 0 });
    await waitFor(() => tourScenes(v).length === 2);

    // The agent waits for the tour; the user asks at station 2.
    const waiting = call("codecivitas_tour", { do: "wait" });
    await pause(100);
    v.send({ type: "tour.question", text: "Why does Web call\nBilling directly?" });
    const woke = await waiting;
    expect(woke.text).toMatch(/Question of the user at station 2 "Billing" \(\d+s ago\): "Why does Web call Billing directly\?"/);
    expect(woke.text).toMatch(/paused: the user asked a question/);
    await expect.poll(() => lastTour(v)?.question).toMatchObject({ station: 1, text: "Why does Web call Billing directly?", read: true });

    // A second question: every other tool result says there is one, look gives it once.
    v.send({ type: "tour.question", text: "And the tests?" });
    await waitFor(() => lastTour(v)?.question?.text === "And the tests?");
    const shown = await call("codecivitas_show", { select: ["Invoice"] });
    expect(shown.text).toContain("The user asked a question in the tour: call codecivitas_look.");
    const look = await call("codecivitas_look", {});
    expect(look.text).toContain('"And the tests?"');
    expect((await call("codecivitas_look", {})).text).not.toContain("And the tests?");

    // The answer as a detour: it plays at once (the user asked), then the tour goes on with station 3.
    const branch = await call("codecivitas_tour", { do: "branch", stations: [{ text: "The controller needs the service to issue invoices.", scene: { select: [CONTROLLER, SERVICE], lens: "relations" } }] });
    expect(branch.text).toMatch(/^Detour of 1 station after station 2; it plays now, and the tour goes on after it by itself \(no resume needed\)\. Station 3\/6: /);
    await waitFor(() => tourScenes(v).length === 3);
    expect(tourScenes(v)[2]!.tour!.index).toBe(2);
    // A resume after it (as the agent was once told) does not start the detour again.
    const resumed = await call("codecivitas_tour", { do: "resume" });
    expect(resumed.text).toMatch(/^The tour plays already: station 3\/6 "[^"]+" \(your detour\); the window moves on by itself/);
    expect(resumed.text).not.toContain("undefined");
    await pause(100);
    expect(tourScenes(v).length).toBe(3);
    await expect.poll(() => lastTour(v)?.stations[2]).toMatchObject({ branch: true, text: "The controller needs the service to issue invoices." });
    done(v, 2);
    await waitFor(() => tourScenes(v).length === 4);
    expect(tourScenes(v)[3]!.scene.select).toEqual([SERVICE]); // station 3 of the plan
    await expect.poll(() => lastTour(v)).toMatchObject({ index: 3, total: 6, state: "playing" });

    const noTour = await (await setup()).v.request({ type: "tour.question", text: "?", requestId: "q1" });
    expect(noTour).toMatchObject({ type: "error", code: "no-tour", reason: "tour-not-running" });
  });

  it("refuses a station that names nothing, with candidates, and says when no window is open", async () => {
    const { call } = await setup({ view: false });
    const bad = await call("codecivitas_tour", { do: "start", title: "Bad", stations: [{ text: "x", scene: { select: ["InvoiceServis"] } }] });
    expect(bad.error).toBe(true);
    expect(bad.text).toMatch(/^Station 1: "InvoiceServis" not found\./);
    const noText = await call("codecivitas_tour", { do: "start", title: "Bad", stations: [{ text: "", scene: {} }] });
    expect(noText.text).toMatch(/Station 1: text is missing/);
    const symbols = await call("codecivitas_tour", { do: "start", title: "Bad", stations: [{ text: "x", scene: {}, symbols: ["Nope"] }] });
    expect(symbols.text).toMatch(/Station 1: symbols "Nope" not found/);
    const member = await call("codecivitas_tour", { do: "start", title: "Bad", stations: [{ text: "x", scene: { select: ["Invoice"] }, symbols: ["InvoiceService.Nope"] }] });
    expect(member.text).toMatch(/Station 1: symbols "InvoiceService.Nope" not found/);
    expect((await call("codecivitas_tour", { do: "next" })).text).toMatch(/No tour is running/);
    const alone = await call("codecivitas_tour", { do: "start", title: "Alone", stations: FIVE.slice(0, 2) });
    expect(alone.text).toMatch(/Station 1\/2: No view is open/);
    expect((await call("codecivitas_tour", { do: "status" })).text).toMatch(/paused: no window was open to show it/);
  });

  it("saves an agent tour as a file in the solution and plays it again from there", async () => {
    const { ws, v, call } = await setup();
    await call("codecivitas_tour", { do: "start", title: "Onboarding", level: "beginner", lang: "de", stations: [{ text: "Hier beginnt alles.", scene: { select: [SERVICE] }, symbols: [CONTROLLER] }, ...FIVE.slice(1, 3)] });
    await call("codecivitas_tour", { do: "branch", stations: [{ text: "Ein Umweg.", scene: { select: ["Invoice"] } }] });
    const saved = await call("codecivitas_tour", { do: "save", name: "On Boarding!" });
    expect(saved.text).toMatch(/^Saved as \.codecivitas\/tours\/on-boarding\.tour\.json in the solution folder: 3 stations \(your detours left out\)/);
    const path = join(ws.dir, ".codecivitas", "tours", "on-boarding.tour.json");
    const file = JSON.parse(readFileSync(path, "utf8"));
    expect(validators().tour(file)).toBe(true);
    expect(file).toMatchObject({ schema: "codecivitas.tour/0.1", title: "Onboarding", lang: "de", level: "beginner", origin: "agent", author: "Claude" });
    // IDs of types become their qualified names: readable in a pull request, and still the same type.
    expect(file.stations[0].scene.select).toEqual(["Shop.Billing.InvoiceService"]);
    expect(file.stations[0].symbols).toEqual(["Shop.Web.Controllers.InvoiceController"]);
    await waitFor(() => v.messages.some((m) => m.type === "tours" && m.tours.some((t) => t.name === "on-boarding" && t.stations === 3)));
    // The same run may save again under its name; another tour may not take it.
    expect((await call("codecivitas_tour", { do: "save", name: "on-boarding" })).error).toBe(false);
    await call("codecivitas_tour", { do: "start", title: "Other", stations: FIVE.slice(0, 1) });
    const taken = await call("codecivitas_tour", { do: "save", name: "on-boarding" });
    expect(taken).toMatchObject({ error: true, text: expect.stringMatching(/exists already/) });

    // Played again from the file, by the agent and by the window.
    const again = await call("codecivitas_tour", { do: "start", name: "on-boarding" });
    expect(again.text).toMatch(/^Tour "Onboarding" started with 3 of 3 stations\./);
    await expect.poll(() => lastTour(v)).toMatchObject({ file: "on-boarding", lang: "de", level: "beginner", origin: "agent" });
    expect(tourScenes(v).at(-1)!.scene.select).toEqual([SERVICE]);
    v.send({ type: "tour.control", action: "start", file: "ON-BOARDING" });
    await waitFor(() => lastTour(v)?.id === 4);
    expect((await call("codecivitas_look", {})).text).toMatch(/Saved tours \(codecivitas_tour do "start" with name\): on-boarding "Onboarding" \(3 stations\)/);
    // A name is looked up among the files, never used as a path.
    expect((await call("codecivitas_tour", { do: "start", name: "../../secret" })).text).toMatch(/No saved tour "..\/..\/secret"/);
    expect((await v.request({ type: "tour.control", action: "start", file: "../shop", requestId: "s1" }))).toMatchObject({ code: "bad-tour" });
  });

  it("marks the stations of a curated tour outdated after a rename, and still plays them", async () => {
    const { ws, app, v, call, write } = await setup();
    const dir = join(ws.dir, ".codecivitas", "tours");
    mkdirSync(dir, { recursive: true });
    const example = readFileSync(fileURLToPath(new URL("../../../schema/examples/shop-onboarding.tour.json", import.meta.url)), "utf8");
    writeFileSync(join(dir, "shop.tour.json"), example);
    writeFileSync(join(dir, "broken.tour.json"), "{ not json");
    v.send({ type: "tour.control", action: "start", file: "shop" });
    await waitFor(() => tourScenes(v).length === 1);
    expect(lastTour(v)).toMatchObject({ title: "Shop in five stops", origin: "reviewed", file: "shop" });
    expect(lastTour(v)!.stations.every((s) => s.missing === undefined)).toBe(true);
    expect(lastTour(v)!.stations[3]!.symbols.map((s) => s.label)).toEqual(["InvoiceService.Issue", "RateProvider<TRegion>"]);

    const model = renamed(shopModel(), SERVICE, "BillingService");
    model.source.solution = app.hub.modelStore!.model.source.solution;
    await write(model);
    await waitFor(() => (lastTour(v)!.stations[1]!.missing ?? []).length > 0);
    const info = lastTour(v)!;
    expect(info.stations.map((s) => s.missing ?? [])).toEqual([[], ["Shop.Billing.InvoiceService"], ["Shop.Billing.InvoiceService"], ["Shop.Billing.InvoiceService", "InvoiceService.Issue"], []]);
    await waitFor(() => v.messages.some((m) => m.type === "tours" && m.tours.some((t) => t.name === "shop" && t.outdated === 3)));
    const look = await call("codecivitas_look", {});
    expect(look.text).toContain("Outdated stations, symbols gone from the model: 2 (Shop.Billing.InvoiceService); 3 (Shop.Billing.InvoiceService); 4 (Shop.Billing.InvoiceService, InvoiceService.Issue)");
    expect(look.text).toMatch(/shop "Shop in five stops" \(5 stations, 3 outdated\)/);
    expect(look.text).not.toContain("broken");
    // An outdated station plays with what is left: no error, the code panel stays closed.
    const go = await call("codecivitas_tour", { do: "go", n: 4 });
    expect(go.error).toBe(false);
    expect(tourScenes(v).at(-1)!.scene).toMatchObject({ select: [], open: null });
    expect(existsSync(join(dir, "shop.tour.json"))).toBe(true);
  });

  it("does not call stations outdated when the analysis carries no member data", async () => {
    const { ws, app, v, call, write } = await setup();
    const dir = join(ws.dir, ".codecivitas", "tours");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "shop.tour.json"), readFileSync(fileURLToPath(new URL("../../../schema/examples/shop-onboarding.tour.json", import.meta.url)), "utf8"));
    // The same analysis cut short of its members, as a test model may be.
    const model = structuredClone(app.hub.modelStore!.model);
    model.members = [];
    delete model.memberEdges;
    await write(model);
    await waitFor(() => v.messages.some((m) => m.type === "tours" && m.tours.some((t) => t.name === "shop")));
    const started = await call("codecivitas_tour", { do: "start", name: "shop" });
    expect(started.error).toBe(false);
    expect(started.text).not.toMatch(/outdated station/);
    expect(started.text).toMatch(/1 station names members the model has no data for \(an analysis without members\): it plays without those members; not outdated\./);
    await expect.poll(() => lastTour(v)?.file).toBe("shop");
    expect(lastTour(v)!.stations.every((s) => s.missing === undefined)).toBe(true);
    const list = v.messages.filter((m): m is ServerMessage & { type: "tours" } => m.type === "tours").at(-1)!;
    expect(list.tours.find((t) => t.name === "shop")).toMatchObject({ outdated: 0 });
    expect(list.tours.find((t) => t.name === "shop")).not.toHaveProperty("missing");
    // The member station plays with its type and no error.
    expect((await call("codecivitas_tour", { do: "go", n: 4 })).error).toBe(false);
    expect(tourScenes(v).at(-1)!.scene.select).toEqual([SERVICE]);
  });
});
