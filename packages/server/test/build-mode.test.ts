import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  BuildingForm,
  decodeCity,
  NodeKind,
  swapLots,
  type CityPackage,
  type ServerMessage,
  type ZoningInfo,
} from "@codecivitas/core";
import { generateModel } from "@codecivitas/sample";
import { CodeCivitasServer } from "../src/app.js";
import { ACTIVITY_EVERY_MS } from "../src/hub.js";
import { createMcpServer } from "../src/mcp.js";
import { ModelStore } from "../src/store.js";
import { zoningSnapshot, ZoningStore } from "../src/zoning.js";
import { FakeView, shopWorkspace } from "./fixtures.js";
// The requests the window sends for undo and redo: the server must take them as they are.
import { restoreRequests } from "../../view/src/app/build-mode.js";

const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";
const STORE_IFACE = "t:Shop.Core|Shop.Billing.IInvoiceStore";
const RATES = "t:Shop.Core|Shop.Tax.RateProvider<TRegion>";

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});

async function waitFor(test: () => boolean, timeoutMs = 4000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!test()) {
    if (Date.now() > until) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 20));
  }
}

const nodeOf = (city: CityPackage, id: string) => {
  const s = city.strings.indexOf(id);
  for (let k = 0; k < city.nodeCount; k++) if (city.idRef[k] === s) return k;
  return -1;
};
const formIn = (city: CityPackage, id: string) => city.form![nodeOf(city, id)]!;
const lotOf = (city: CityPackage, id: string) => {
  const k = nodeOf(city, id);
  return [city.lot[k * 4]!, city.lot[k * 4 + 1]!];
};

/** The shop opened from its .sln with one view connected. */
async function opened() {
  const ws = shopWorkspace();
  const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, ackTimeoutMs: 1500, pollMs: 50 });
  cleanup.push(() => app.close());
  mkdirSync(dirname(app.modelPathFor(ws.slnPath)), { recursive: true });
  writeFileSync(app.modelPathFor(ws.slnPath), JSON.stringify(ws.model));
  const r = await app.open(ws.slnPath);
  await waitFor(() => app.hub.modelStore !== null);
  const v = await FakeView.connect(r.url);
  cleanup.push(() => v.close());
  await v.next("city", (m) => m.city.stage === "full");
  let n = 0;
  const ask = async (m: Record<string, unknown>) => (await v.request({ ...m, requestId: `z${++n}` } as never)) as ServerMessage;
  /** The next city after the ones seen so far. */
  const nextCity = async () => {
    const seen = v.messages.filter((m) => m.type === "city").length;
    const m = await v.next("city", () => v.messages.filter((x) => x.type === "city").length > seen);
    return decodeCity(m.city);
  };
  return { ws, app, v, ask, nextCity };
}

describe("re-layout from the model in memory (part B)", () => {
  it("gives the city byte for byte as from the file read anew, and reads the file again only when it changed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-relaid-"));
    const model = generateModel({ types: 600, seed: 7 });
    const path = join(dir, "m.model.json");
    writeFileSync(path, JSON.stringify(model));
    const zoning = ZoningStore.open(join(dir, "home"), join(dir, "Sim.slnx"));
    const first = ModelStore.fromFile(path, null, {});
    const classes = model.types.filter((t) => t.kind === "class").slice(0, 40);
    classes.forEach((t, k) => zoning.set({ id: t.id, name: t.qualifiedName, kind: t.kind }, { by: "user" }, k % 3 === 0 ? { form: "post" } : k % 3 === 1 ? { place: "square" } : { form: "fire", place: "edge" }));
    const district = first.city.strings[first.city.idRef[[...Array(first.city.nodeCount).keys()].find((i) => first.city.kind[i] === NodeKind.District)!]!]!;
    zoning.set({ id: district, name: district, kind: "district" }, { by: "user" }, { ring: "core" });
    const options = { plan: first.plan, zoning: (m: typeof model) => zoningSnapshot(zoning, m.types) };
    const relaid = first.relaid(options);
    const fresh = ModelStore.fromFile(path, null, options);
    expect(relaid.model).toBe(first.model);
    expect(JSON.stringify(relaid.encodedCity)).toBe(JSON.stringify(fresh.encodedCity));
    expect(JSON.stringify(relaid.plan)).toBe(JSON.stringify(fresh.plan));
    expect(formIn(relaid.city, classes[0]!.id)).toBe(BuildingForm.Post);
    // The store laid out again answers like the first one.
    expect(relaid.details(classes[0]!.id).zoning?.form?.value).toBe("post");
    expect(relaid.search(classes[1]!.name)[0]?.id).toBe(fresh.search(classes[1]!.name)[0]?.id);
  });

  it("uses the model in memory after a change of the zoning, and the file after a change of the file", async () => {
    const { app, ws } = await opened();
    const before = app.hub.modelStore!;
    app.zone([{ target: SERVICE, form: "post" }], { by: "user" });
    const after = app.hub.modelStore!;
    expect(after).not.toBe(before);
    expect(after.model).toBe(before.model);
    expect(formIn(after.city, SERVICE)).toBe(BuildingForm.Post);
    // The same plan and zoning from the file: the same city.
    const fresh = ModelStore.fromFile(app.modelPathFor(ws.slnPath), ws.dir, { plan: before.plan, zoning: (m) => zoningSnapshot(app.zoning!, m.types) });
    expect(JSON.stringify(after.encodedCity)).toBe(JSON.stringify(fresh.encodedCity));
    // A new file is read.
    const changed = { ...ws.model, types: ws.model.types.map((t, k) => (k === 0 ? { ...t, metrics: { ...t.metrics, loc: t.metrics.loc + 5 } } : t)) };
    writeFileSync(app.modelPathFor(ws.slnPath), JSON.stringify(changed));
    await waitFor(() => app.hub.modelStore !== after);
    expect(app.hub.modelStore!.model).not.toBe(before.model);
  });
});

describe("build mode messages", () => {
  it("reads, changes, undoes and resets the user's zoning; the city follows", async () => {
    const { app, ask, nextCity } = await opened();
    const get = (await ask({ type: "zoning.get", id: SERVICE })) as Extract<ServerMessage, { type: "zoning" }>;
    expect(get.entries).toEqual([{ id: SERVICE, kind: "class", rule: "office" }]);
    const iface = (await ask({ type: "zoning.get", id: STORE_IFACE })) as Extract<ServerMessage, { type: "zoning" }>;
    expect(iface.entries[0]!.fixed).toBe("IInvoiceStore is an interface, so it stays a framework.");

    // A change: answer with before and after, then the city with the new form.
    const city = nextCity();
    const set = (await ask({ type: "zoning.set", changes: [{ target: SERVICE, form: "post" }] })) as Extract<ServerMessage, { type: "zoning" }>;
    expect(set.before).toEqual([{ id: SERVICE, kind: "class", rule: "office" }]);
    expect(set.entries).toEqual([{ id: SERVICE, kind: "class", rule: "office", user: { form: "post" } }]);
    expect(formIn(await city, SERVICE)).toBe(BuildingForm.Post);
    expect((await app.look()).text).toContain("The user made InvoiceService a post office");

    // Refused, all or none: a name instead of an ID, a fixed form, a form of facts, a ring on a type.
    for (const changes of [
      [{ target: "InvoiceService", form: "fire" }],
      [{ target: STORE_IFACE, form: "warehouse" }],
      [{ target: SERVICE, form: "frame" }],
      [{ target: SERVICE, ring: "core" }],
      [{ target: RATES, form: "customs" }, { target: SERVICE, form: "nonsense" }],
    ]) {
      const e = await ask({ type: "zoning.set", changes });
      expect(e).toMatchObject({ type: "error", code: "bad-zoning" });
    }
    expect(app.zoning!.get(RATES)).toBeUndefined();
    expect(app.zoning!.get(STORE_IFACE)).toBeUndefined();

    // Undo: the state before, put back as it was.
    const back = nextCity();
    const undo = (await ask({ type: "zoning.set", restore: true, changes: [{ target: SERVICE, clear: ["form", "place"] }] })) as Extract<ServerMessage, { type: "zoning" }>;
    expect(undo.entries[0]!.user).toBeUndefined();
    expect(formIn(await back, SERVICE)).toBe(BuildingForm.Office);

    // A district takes a ring; the agent's suggestion stays beside the user's choice and counts again after a reset.
    const store = app.hub.modelStore!;
    const district = [...store.nodeOf].find(([, i]) => store.city.kind[i] === NodeKind.District)![0];
    await ask({ type: "zoning.set", changes: [{ target: district, ring: "edge" }, { target: SERVICE, form: "police", place: "square" }] });
    app.hub.agent = "Claude";
    app.zone([{ target: SERVICE, form: "factory", reason: "does the work" }], { by: "agent" });
    const ring = (await ask({ type: "zoning.get", id: district })) as Extract<ServerMessage, { type: "zoning" }>;
    expect(ring.entries).toEqual([{ id: district, kind: "district", user: { ring: "edge" } }]);
    const reset = (await ask({ type: "zoning.reset" })) as Extract<ServerMessage, { type: "zoning" }>;
    expect(reset.before!.map((b: ZoningInfo) => b.id).sort()).toEqual([district, SERVICE].sort());
    expect(reset.entries.find((e) => e.id === SERVICE)).toEqual({ id: SERVICE, kind: "class", rule: "office", agent: { form: "factory", reason: "does the work", agent: "Claude" } });
    await waitFor(() => formIn(app.hub.modelStore!.city, SERVICE) === BuildingForm.Factory);
    expect(app.zoning!.list().filter((e) => e.user)).toEqual([]);
  });

  it("lets two buildings of one district and footprint trade lots, and refuses the border of a district", async () => {
    const { app, ask, nextCity } = await opened();
    const plan = app.hub.modelStore!.plan;
    // Two buildings of the same district and footprint, and one in another district.
    const buildings = plan.ids.map((id, i) => ({ id, i })).filter(({ id }) => id.startsWith("t:"));
    let pair: [string, string] | null = null;
    for (const a of buildings) {
      const b = buildings.find((x) => x.i !== a.i && plan.parents[x.i] === plan.parents[a.i] && plan.rects[x.i * 4 + 2] === plan.rects[a.i * 4 + 2]);
      if (b) {
        pair = [a.id, b.id];
        break;
      }
    }
    expect(pair).not.toBeNull();
    const [a, b] = pair!;
    const elsewhere = buildings.find((x) => plan.parents[x.i] !== plan.parents[plan.ids.indexOf(a)])!.id;
    const across = await ask({ type: "lots.swap", a, b: elsewhere });
    expect(across).toMatchObject({ type: "error", code: "other-district" });
    expect((across as { message: string }).message).toContain("another namespace");
    expect(swapLots(plan, a, elsewhere)).toBe("other-district");

    const before = app.hub.modelStore!.city;
    const city = nextCity();
    const done = await ask({ type: "lots.swap", a, b });
    expect(done).toMatchObject({ type: "zoning", swapped: [a, b] });
    const after = await city;
    expect(lotOf(after, a)).toEqual(lotOf(before, b));
    expect(lotOf(after, b)).toEqual(lotOf(before, a));
    // The plan keeps it: a new layout of the same model leaves both where they are now.
    app.zone([{ target: RATES, form: "customs" }], { by: "user" });
    expect(lotOf(app.hub.modelStore!.city, a)).toEqual(lotOf(before, b));
  });

  it("sets a building at the square or the edge to normal with its swap, and undo brings both back", async () => {
    const { app, ask, nextCity } = await opened();
    const plan = app.hub.modelStore!.plan;
    const buildings = plan.ids.map((id, i) => ({ id, i })).filter(({ id }) => id.startsWith("t:"));
    let pair: [string, string] | null = null;
    for (const x of buildings) {
      const y = buildings.find((o) => o.i !== x.i && plan.parents[o.i] === plan.parents[x.i] && plan.rects[o.i * 4 + 2] === plan.rects[x.i * 4 + 2]);
      if (y) {
        pair = [x.id, y.id];
        break;
      }
    }
    const [a, b] = pair!;
    const city0 = app.hub.modelStore!.city;
    // a at the square by the user, b at the edge by the agent.
    await ask({ type: "zoning.set", changes: [{ target: a, place: "square" }] });
    app.hub.agent = "Claude";
    app.zone([{ target: b, place: "edge", reason: "rarely used" }], { by: "agent" });
    const layers = () => app.zoning!.list().map((e) => ({ target: e.target, user: e.user && { ...e.user, at: "" }, agent: e.agent && { ...e.agent, at: "" } }));
    const before = layers();

    // The zoning changes above lay the city out again; the swap comes after them.
    await waitFor(() => !app.flushRelayout());
    const next = nextCity();
    const done = (await ask({ type: "lots.swap", a, b })) as Extract<ServerMessage, { type: "zoning" }>;
    expect(done).toMatchObject({ type: "zoning", swapped: [a, b] });
    expect(done.before!.map((i) => i.id).sort()).toEqual([a, b].sort());
    expect(done.before!.find((i) => i.id === a)!.user).toEqual({ place: "square" });
    expect(done.before!.find((i) => i.id === b)!.agent).toMatchObject({ place: "edge" });
    expect(done.entries.find((i) => i.id === a)!.user).toEqual({ place: "normal" });
    expect(done.entries.find((i) => i.id === b)).toMatchObject({ user: { place: "normal" }, agent: { place: "edge", agent: "Claude" } });
    expect(app.zoning!.get(a)!.user!.place).toBe("normal");
    const swappedCity = await next;
    // Both stand where the swap put them: neither went back to the square or the edge.
    expect(lotOf(swappedCity, a)).toEqual(lotOf(city0, b));
    expect(lotOf(swappedCity, b)).toEqual(lotOf(city0, a));

    // Undo: the swap again with the user's layer as before, one request.
    const restore = [
      { target: a, place: "square" as const },
      { target: b, clear: ["form", "place"] },
    ];
    const undo = (await ask({ type: "lots.swap", a, b, restore })) as Extract<ServerMessage, { type: "zoning" }>;
    expect(undo).toMatchObject({ type: "zoning", swapped: [a, b] });
    expect(layers()).toEqual(before);
    expect(undo.entries.find((i) => i.id === b)!.user).toBeUndefined();

    // A bad restore changes nothing: neither the plan nor the zoning.
    const bad = await ask({ type: "lots.swap", a, b, restore: [{ target: a, form: "nonsense" }] });
    expect(bad).toMatchObject({ type: "error", code: "bad-zoning" });
    expect(app.zoning!.get(a)!.user!.place).toBe("square");

    // A move of a building at the square to a free lot sets it to normal too.
    const free = (await ask({ type: "lots.free", id: a })) as Extract<ServerMessage, { type: "lots" }>;
    const lot = free.free.lots.find((l) => !l.brownfield) ?? free.free.lots[0];
    if (lot) {
      const moved = (await ask({ type: "lots.move", id: a, x: lot.x, z: lot.z })) as Extract<ServerMessage, { type: "zoning" }>;
      expect(moved.type).toBe("zoning");
      expect(moved.before!.find((i) => i.id === a)!.user).toEqual({ place: "square" });
      expect(app.zoning!.get(a)!.user!.place).toBe("normal");
    }
  });
});

describe("reset to rules with the agent's suggestions", () => {
  it("takes both layers away on request, and a restore with agents brings both back", async () => {
    const { app, ask } = await opened();
    const store = app.hub.modelStore!;
    const district = [...store.nodeOf].find(([, i]) => store.city.kind[i] === NodeKind.District)![0];
    await ask({ type: "zoning.set", changes: [{ target: SERVICE, form: "police", place: "square" }] });
    app.hub.agent = "Claude";
    app.zone([{ target: SERVICE, form: "factory", reason: "does the work" }, { target: RATES, form: "customs", reason: "talks to the tax office" }, { target: district, ring: "edge" }], { by: "agent" });
    app.zone([{ target: STORE_IFACE, keep: true, reason: "an interface" }], { by: "agent" });
    const layers = () => app.zoning!.list().map((e) => ({ target: e.target, user: e.user && { ...e.user, at: "" }, agent: e.agent && { ...e.agent, at: "" } }));
    const was = layers();
    expect(was.filter((e) => e.agent)).toHaveLength(4);

    // Without the tick: the suggestions stay.
    const only = (await ask({ type: "zoning.reset" })) as Extract<ServerMessage, { type: "zoning" }>;
    expect(only.before!.map((i) => i.id)).toEqual([SERVICE]);
    expect(app.zoning!.list().filter((e) => e.agent)).toHaveLength(4);
    await ask({ type: "zoning.set", restore: true, changes: [{ target: SERVICE, form: "police", place: "square" }] });

    // With the tick: everything goes, and the answer names both layers before.
    const all = (await ask({ type: "zoning.reset", agent: true })) as Extract<ServerMessage, { type: "zoning" }>;
    expect(all.before!.map((i) => i.id).sort()).toEqual([SERVICE, RATES, district, STORE_IFACE].sort());
    expect(all.before!.find((i) => i.id === SERVICE)).toMatchObject({ user: { form: "police", place: "square" }, agent: { form: "factory", agent: "Claude" } });
    expect(all.before!.find((i) => i.id === STORE_IFACE)!.agent).toMatchObject({ keep: true, reason: "an interface" });
    expect(all.entries.every((i) => !i.user && !i.agent)).toBe(true);
    expect(app.zoning!.size).toBe(0);
    await waitFor(() => formIn(app.hub.modelStore!.city, SERVICE) === BuildingForm.Office);

    // Undo as the window sends it: the user's layer and the agents' layers as the answer named them, in one step.
    const [undoRequest, ...more] = restoreRequests(all.before!, true);
    expect(more).toEqual([]);
    const undo = await ask({ type: "zoning.set", restore: true, ...undoRequest });
    expect(undo).toMatchObject({ type: "zoning" });
    const byTarget = (x: { target: string }, y: { target: string }) => x.target.localeCompare(y.target);
    expect(layers().sort(byTarget)).toEqual(was.sort(byTarget));
    await waitFor(() => !app.flushRelayout());
    expect(formIn(app.hub.modelStore!.city, SERVICE)).toBe(BuildingForm.Police);

    // Redo: the state after, nothing in either layer.
    await ask({ type: "zoning.set", restore: true, ...restoreRequests(all.entries, true)[0]! });
    expect(app.zoning!.size).toBe(0);
    await ask({ type: "zoning.set", restore: true, ...undoRequest });
    expect(layers().sort(byTarget)).toEqual(was.sort(byTarget));

    // The agents' layers only with restore, and checked like any other change.
    expect(await ask({ type: "zoning.set", changes: [], agents: [{ target: SERVICE, layer: { form: "factory" } }] })).toMatchObject({ type: "error", code: "bad-zoning" });
    expect(await ask({ type: "zoning.set", restore: true, changes: [], agents: [{ target: district, layer: { form: "factory" } }] })).toMatchObject({ type: "error", code: "bad-zoning" });
    expect(await ask({ type: "zoning.set", restore: true, changes: [], agents: [{ target: "nobody", layer: { form: "factory" } }] })).toMatchObject({ type: "error", code: "bad-zoning" });
    expect(layers().sort(byTarget)).toEqual(was.sort(byTarget));
  });
});

describe("look names swaps and resets of the build mode", () => {
  it("counts them since the last look, once, and undo takes back what it undoes", async () => {
    const { app, ask } = await opened();
    const plan = app.hub.modelStore!.plan;
    const buildings = plan.ids.map((id, i) => ({ id, i })).filter(({ id }) => id.startsWith("t:"));
    let pair: [string, string] | null = null;
    for (const a of buildings) {
      const b = buildings.find((x) => x.i !== a.i && plan.parents[x.i] === plan.parents[a.i] && plan.rects[x.i * 4 + 2] === plan.rects[a.i * 4 + 2]);
      if (b) {
        pair = [a.id, b.id];
        break;
      }
    }
    const [a, b] = pair!;
    const look = async () => (await app.look()).text.split("\n").filter((l) => l.startsWith("Build mode:"));
    expect(await look()).toEqual([]);

    await ask({ type: "zoning.set", changes: [{ target: SERVICE, form: "police" }] });
    app.hub.agent = "Codex";
    app.zone([{ target: RATES, form: "customs", reason: "talks to the tax office" }, { target: STORE_IFACE, keep: true, reason: "an interface" }], { by: "agent" });
    expect(await ask({ type: "lots.swap", a, b })).toMatchObject({ type: "zoning" });
    const all = (await ask({ type: "zoning.reset", agent: true })) as Extract<ServerMessage, { type: "zoning" }>;
    const lines = await look();
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^Build mode: the user swapped the lots of 1 pair of buildings \(\w+ and \w+\)\.$/);
    expect(lines[1]).toBe("Build mode: the user reset the zoning to the rules, 1 of their own choices and 2 of your suggestions taken away.");
    // Read once: the next look says nothing of it.
    expect(await look()).toEqual([]);

    // Undo as the window sends it puts both layers back, the same swap again undoes the swap: nothing to tell.
    await ask({ type: "zoning.set", restore: true, ...restoreRequests(all.before!, true)[0]! });
    const again = (await ask({ type: "zoning.reset", agent: true })) as Extract<ServerMessage, { type: "zoning" }>;
    await ask({ type: "zoning.set", restore: true, ...restoreRequests(again.before!, true)[0]! });
    await ask({ type: "lots.swap", a, b });
    await ask({ type: "lots.swap", a, b });
    expect(await look()).toEqual([]);
    // Undo, then redo of the reset: taken away again, and counted again.
    const third = (await ask({ type: "zoning.reset", agent: true })) as Extract<ServerMessage, { type: "zoning" }>;
    await ask({ type: "zoning.set", restore: true, ...restoreRequests(third.before!, true)[0]! });
    await ask({ type: "zoning.set", restore: true, ...restoreRequests(third.entries, true)[0]! });
    expect(app.zoning!.size).toBe(0);
    expect(await look()).toEqual(["Build mode: the user reset the zoning to the rules, 1 of their own choices and 2 of your suggestions taken away."]);
  });
});

describe("the agent, live", () => {
  it("tells every view at once when the agent comes and goes, and says in hello that it signals tool calls", async () => {
    const { app, v } = await opened();
    expect(v.messages.find((m) => m.type === "hello")).toMatchObject({ activity: true });
    // The server says it answers `files.request`, so the view by folders need not guess by time.
    expect(v.messages.find((m) => m.type === "hello")).toMatchObject({ files: true });
    expect(v.messages.find((m) => m.type === "hello")).not.toHaveProperty("agent");
    app.hub.agent = "Codex";
    app.hub.agent = "Codex";
    await v.next("agent", (m) => m.agent === "Codex");
    app.hub.agent = null;
    await v.next("agent", (m) => m.agent === null);
    expect(v.messages.filter((m) => m.type === "agent")).toHaveLength(2);
  });

  it("bundles the signals of tool calls: the first at once, the last of a burst after the second", async () => {
    const { app, v } = await opened();
    const count = () => v.messages.filter((m) => m.type === "agent.activity").length;
    for (let k = 0; k < 5; k++) app.hub.agentCalled();
    await v.next("agent.activity");
    await new Promise((r) => setTimeout(r, 200));
    expect(count()).toBe(1);
    await waitFor(() => count() === 2, ACTIVITY_EVERY_MS + 1000);
    await new Promise((r) => setTimeout(r, ACTIVITY_EVERY_MS + 200));
    expect(count()).toBe(2);
  });

  it("signals every MCP tool call, reading ones too, and lets the agent go when the host closes", async () => {
    const ws = shopWorkspace();
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false });
    const mcp = createMcpServer(app);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await mcp.connect(serverSide);
    const client = new Client({ name: "claude-code", version: "0" });
    await client.connect(clientSide);
    cleanup.push(() => app.close());
    await waitFor(() => app.hub.agent === "Claude");
    const r = await client.callTool({ name: "codecivitas_open", arguments: { path: ws.modelPath } });
    const url = /Window: (\S+)/.exec((r.content as { text: string }[])[0]!.text)![1]!;
    const v = await FakeView.connect(url);
    cleanup.push(() => v.close());
    await new Promise((r) => setTimeout(r, ACTIVITY_EVERY_MS + 50));
    await client.callTool({ name: "codecivitas_look", arguments: {} });
    await v.next("agent.activity");
    await client.close();
    await v.next("agent", (m) => m.agent === null);
    expect(app.hub.agent).toBeNull();
  });
});
