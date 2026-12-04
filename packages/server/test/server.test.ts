import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildCity, checkCity, encodeCity, NodeKind, type CityPackage, type Scene } from "@codecivitas/core";
import { generateModel, PRESETS } from "@codecivitas/sample";
import { CodeCivitasServer } from "../src/app.js";
import { planPathFor, readPlan } from "../src/plans.js";
import { FakeView, shopWorkspace } from "./fixtures.js";

const servers: CodeCivitasServer[] = [];
const views: FakeView[] = [];

function server(home: string, ackTimeoutMs = 1500) {
  const s = new CodeCivitasServer({ home, openBrowser: false, ackTimeoutMs, pollMs: 50 });
  servers.push(s);
  return s;
}
async function view(url: string, headers?: Record<string, string>) {
  const v = await FakeView.connect(url, headers);
  views.push(v);
  return v;
}

afterEach(async () => {
  views.splice(0).forEach((v) => v.close());
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

describe("core loop: LLM shows, user clicks, LLM knows", () => {
  it("opens a model, steers the view and reads the user's selection", async () => {
    const ws = shopWorkspace();
    const app = server(ws.home);
    const opened = await app.open(ws.modelPath);
    expect(opened.status.state).toBe("ready");
    expect(opened.url).toMatch(/^http:\/\/localhost:\d+\/\?token=/);

    const v = await view(opened.url);
    const city = await v.next("city");
    expect(city.city.stage).toBe("full");
    expect(city.city.nodeCount).toBeGreaterThan(10);

    // 1. "Show me InvoiceService" → Claude focuses
    const shown = await app.show({ select: ["InvoiceService"], lens: "relations", camera: { frame: ["InvoiceService"] } });
    expect(shown.confirmed).toBe(true);
    // The location uses the labels of the city: the namespace root "Shop" is merged into the city.
    expect(shown.text).toContain("Focus: InvoiceService (Shop.Core › Billing)");
    expect(shown.text).toContain("Confirmed after 0.3 s");
    const scene = await v.next("scene", (m) => m.origin === "llm");
    expect(scene.scene.select).toEqual(["t:Shop.Core|Shop.Billing.InvoiceService"]);

    // A call that only pins a note hears that it did (found with OpenCode).
    const marked = await app.show({ marks: [{ at: "InvoiceService", text: "Bills the orders." }] });
    expect(marked.text).toContain("Your notes: 1 on InvoiceService.");
    expect(shown.text).not.toContain("Your notes");

    // 2. the user clicks another building
    const clicked = "t:Shop.Web|Shop.Web.Controllers.InvoiceController";
    v.send({
      type: "state",
      state: {
        scene: { ...app.hub.scene, select: [clicked] },
        userActiveAt: Date.now(),
        lastActions: [{ at: Date.now(), action: "select", target: clicked }],
        inView: ["p:Shop.Web"],
      },
    });
    await new Promise((r) => setTimeout(r, 50));

    // 3. "What is that?" → Claude knows the selection
    const look = await app.look();
    expect(look.text).toContain(`Selected: InvoiceController = ${clicked}`);
    expect(look.text).toMatch(/User recently: select InvoiceController \(\d+s ago\)/);
  });

  it("tells in the lens Unused what no other type refers to, as a fact", async () => {
    const ws = shopWorkspace();
    const app = server(ws.home);
    await view((await app.open(ws.modelPath)).url);
    expect((await app.show({ lens: "unused" })).confirmed).toBe(true);
    const look = (await app.look()).text;
    expect(look).toContain("Lens: unused.");
    expect(look).toMatch(/Unused: \d+ types? without incoming relations.*not counted: \d+ entry points, tests and generated types\. A fact from type relations/);
    expect(look).toContain("1 project was not analysed: its uses are missing.");
    expect(look).toMatch(/Largest: \w+ = t:/);
    expect(look).not.toMatch(/dead|likely/);
  });

  it("passes a panel beside the scene and tells which panel the user has open", async () => {
    const ws = shopWorkspace();
    const app = server(ws.home);
    const v = await view((await app.open(ws.modelPath)).url);
    const shown = await app.show({ select: ["InvoiceService"] }, undefined, "list");
    expect(shown.text).toContain("Panel: list.");
    const scene = await v.next("scene", (m) => m.origin === "llm");
    // Beside the scene, not in it: bookmarks and the history never carry panels.
    expect(scene.panel).toBe("list");
    expect(scene.scene).not.toHaveProperty("panel");
    expect((await app.look()).text).not.toContain("Panel:");

    v.send({ type: "state", state: { scene: app.hub.scene, userActiveAt: Date.now(), lastActions: [], inView: [], panel: "places" } });
    await new Promise((r) => setTimeout(r, 50));
    expect((await app.look()).text).toContain("Panel: places (open on the left of the window).");
  });

  it("returns candidates instead of guessing", async () => {
    const ws = shopWorkspace();
    const app = server(ws.home);
    await view((await app.open(ws.modelPath)).url);
    const r = await app.show({ select: ["Invoic"] });
    expect(r.confirmed).toBe(false);
    expect(r.text).toContain('"Invoic" not found. Candidates: Shop.Billing.Invoice');
  });

  it("opens the code panel at a type or at a member named the way a developer writes it", async () => {
    const ws = shopWorkspace();
    const app = server(ws.home);
    const v = await view((await app.open(ws.modelPath)).url);
    const shown = await app.show({ open: { symbol: "InvoiceService.Issue" } });
    expect(app.hub.scene.open).toEqual({ symbol: "m:Shop.Core|Shop.Billing.InvoiceService.Issue(Shop.Billing.Invoice)" });
    // Claude learns which member and line the panel shows.
    expect(shown.text).toContain("Code panel: InvoiceService.Issue = m:Shop.Core|Shop.Billing.InvoiceService.Issue(Shop.Billing.Invoice), src/Shop.Core/Billing/InvoiceService.cs:88; called by InvoiceController.Post (2); calls InvoiceService.Export (1).");
    expect((await app.look()).text).toContain("Code panel: InvoiceService.Issue = ");
    await app.show({ open: { symbol: "Shop.Billing.InvoiceService.Export" } });
    expect(app.hub.scene.open?.symbol).toBe("m:Shop.Core|Shop.Billing.InvoiceService.Export(System.IO.Stream)");
    await app.show({ open: { symbol: "InvoiceService", line: 40 } });
    expect(app.hub.scene.open).toEqual({ symbol: "t:Shop.Core|Shop.Billing.InvoiceService", line: 40 });
    const unknown = await app.show({ open: { symbol: "InvoiceService.Nope" } });
    expect(unknown.confirmed).toBe(false);
    // The end of a qualified name and a generic display name work as well.
    await app.show({ open: { symbol: "Tax.RateProvider<TRegion>" } });
    expect(app.hub.scene.open?.symbol).toBe("t:Shop.Core|Shop.Tax.RateProvider<TRegion>");
    expect(v.messages.some((m) => m.type === "scene" && m.scene.open?.symbol.startsWith("m:"))).toBe(true);
  });

  it("takes open as a plain string and refuses an open without a symbol, without failing", async () => {
    const ws = shopWorkspace();
    const app = server(ws.home);
    await view((await app.open(ws.modelPath)).url);
    // As the development harness passes JSON through: {"open":"InvoiceService.Issue"}.
    const shown = await app.show({ open: "InvoiceService.Issue" } as unknown as Scene);
    expect(shown.confirmed).toBe(true);
    expect(app.hub.scene.open).toEqual({ symbol: "m:Shop.Core|Shop.Billing.InvoiceService.Issue(Shop.Billing.Invoice)" });
    for (const open of [{ line: 3 }, 42, { symbol: 7 }]) {
      const r = await app.show({ open } as unknown as Scene);
      expect(r.confirmed).toBe(false);
      expect(r.text).toContain("open needs a symbol");
    }
  });

  it("reports suggestions, missing views and timeouts honestly", async () => {
    const ws = shopWorkspace();
    const app = server(ws.home, 200);
    const opened = await app.open(ws.modelPath);

    expect((await app.show({ select: ["Invoice"] })).text).toContain("No view is open");

    const v = await view(opened.url);
    v.autoAck = () => ({ status: "suggested", reason: "user-active", focus: [], visible: { buildings: 0, dimmed: 0, incoming: 0, outgoing: 0 }, durationMs: 5 });
    const suggested = await app.show({ select: ["Invoice"] });
    expect(suggested.confirmed).toBe(false);
    expect(suggested.text).toContain("suggestion");
    expect(app.hub.scene.select).toEqual([]); // nothing moved

    v.autoAck = () => null;
    const timedOut = await app.show({ select: ["Invoice"] });
    expect(timedOut.text).toContain("did not confirm");
  });

  it("makes the newest view lead and tells the others", async () => {
    const ws = shopWorkspace();
    const app = server(ws.home);
    const url = (await app.open(ws.modelPath)).url;
    const a = await view(url);
    const b = await view(url);
    const lead = await a.next("views.lead", (m) => m.viewId === b.viewId);
    expect(lead.generation).toBe(2);
    await app.show({ select: ["Invoice"] });
    expect(b.messages.some((m) => m.type === "scene" && m.origin === "llm")).toBe(true);
    expect(a.messages.some((m) => m.type === "scene" && m.origin === "llm")).toBe(false);
  });

  it("brings a follower up to date when the user turns to it, instead of adopting its stale scene", async () => {
    const ws = shopWorkspace();
    const app = server(ws.home);
    const url = (await app.open(ws.modelPath)).url;
    const a = await view(url);
    const b = await view(url);
    await a.next("views.lead", (m) => m.viewId === b.viewId);
    await app.show({ select: ["Invoice"] });
    const invoice = app.hub.scene.select;
    expect(invoice).toHaveLength(1);

    // View a still holds the old, empty selection; the user clicks it to continue there.
    const at = Date.now();
    a.send({ type: "state", state: { scene: { select: [], lens: "overview", focus: null, camera: null, open: null, marks: [] }, userActiveAt: at, lastActions: [{ at, action: "camera" }], inView: [] } });
    await a.next("views.lead", (m) => m.viewId === a.viewId);
    const update = await a.next("scene", (m) => m.origin === "server" && (m.scene.select?.length ?? 0) > 0);
    expect(update.scene.select).toEqual(invoice);
    expect(app.hub.scene.select).toEqual(invoice);

    // From now on view a leads, and its state is adopted again.
    a.send({ type: "state", state: { scene: { select: [], lens: "overview", focus: null, camera: null, open: null, marks: [] }, userActiveAt: at + 1, lastActions: [{ at: at + 1, action: "select" }], inView: [] } });
    await new Promise((r) => setTimeout(r, 50));
    expect(app.hub.scene.select).toEqual([]);
  });
});

describe("view requests", () => {
  it("answers arcs, details and source; refuses paths outside the solution", async () => {
    const ws = shopWorkspace();
    const app = server(ws.home);
    const v = await view((await app.open(ws.modelPath)).url);
    const service = "t:Shop.Core|Shop.Billing.InvoiceService";

    const arcs = await v.request({ type: "arcs.request", requestId: "1", query: { from: [service], direction: "in", depth: 1, collapse: "building" } });
    expect(arcs.type).toBe("arcs");
    if (arcs.type !== "arcs") return;
    const callers = arcs.arcs.filter((a) => a.to === service).map((a) => `${a.from} ${a.kind} ${a.count}`);
    expect(callers).toContain("t:Shop.Web|Shop.Web.Controllers.InvoiceController call 7");
    expect(callers).toContain("t:Shop.Core.Tests|Shop.Core.Tests.InvoiceServiceTests call 22");

    const collapsed = await v.request({ type: "arcs.request", requestId: "2", query: { from: [service], direction: "in", depth: 1, kinds: ["call"], collapse: "city" } });
    if (collapsed.type !== "arcs") throw new Error(collapsed.type);
    expect(collapsed.arcs.map((a) => a.from).sort()).toEqual(["p:Shop.Core.Tests", "p:Shop.Web"]);

    expect(collapsed.groups).toEqual([
      { id: "p:Shop.Core.Tests", dependents: 1, dependencies: 0 },
      { id: "p:Shop.Web", dependents: 1, dependencies: 0 },
    ]);

    // No focus: the main connections between cities.
    const overview = await v.request({ type: "arcs.request", requestId: "2b", query: { from: [], direction: "both", depth: 1, collapse: "city" } });
    if (overview.type !== "arcs") throw new Error(overview.type);
    expect(overview.arcs.length).toBeGreaterThan(0);
    expect(overview.arcs.every((a) => a.from.startsWith("p:") && a.to.startsWith("p:") && a.distance === 0)).toBe(true);
    expect(overview.arcs.some((a) => a.from === "p:Shop.Web" && a.to === "p:Shop.Core" && a.kind === "call")).toBe(true);
    expect(overview.groups).toBeUndefined();

    const details = await v.request({ type: "details.request", requestId: "3", id: service });
    if (details.type !== "details") throw new Error(details.type);
    expect(details.details.files).toHaveLength(2);
    expect(details.details.members.map((m) => m.name)).toEqual(["Issue", "Export"]);
    // With relations between members in the model every member says how many it has on either side.
    expect(details.details.members.map((m) => [m.callers, m.callees])).toEqual([[1, 1], [1, 0]]);
    expect(details.details.counts.incoming).toBe(3);

    const source = await v.request({ type: "source.request", requestId: "4", id: service });
    if (source.type !== "source") throw new Error(source.type);
    expect(source.source.language).toBe("csharp");
    // The type starts near the top: the whole file head comes along, nothing is highlighted.
    expect(source.source).toMatchObject({ startLine: 1, type: service, file: 0, files: 2, focus: 12, totalLines: 320 });
    expect(source.source.highlight).toBeUndefined();
    expect(source.source.text.split("\n")[0]).toBe("// line 1");
    expect(source.source.text.split("\n")).toHaveLength(313); // to the end of the type plus 3 lines
    // The window runs on the same machine and gets the absolute path for "open in the editor".
    expect(source.source.fullPath?.replace(/\\/g, "/")).toMatch(/src\/Shop\.Core\/Billing\/InvoiceService\.cs$/);

    // A member: the same text, the member highlighted and in view.
    const issue = "m:Shop.Core|Shop.Billing.InvoiceService.Issue(Shop.Billing.Invoice)";
    const memberSource = await v.request({ type: "source.request", requestId: "4b", id: issue });
    if (memberSource.type !== "source") throw new Error(memberSource.type);
    expect(memberSource.source).toMatchObject({ startLine: 1, type: service, member: issue, focus: 88, highlight: { start: 88, end: 131 } });
    // A line of its own.
    const line = await v.request({ type: "source.request", requestId: "4c", id: service, line: 200 });
    if (line.type !== "source") throw new Error(line.type);
    expect(line.source).toMatchObject({ focus: 200, highlight: { start: 200, end: 200 } });
    // The second file of the partial class is not on disk.
    const second = await v.request({ type: "source.request", requestId: "4d", id: service, file: 1 });
    expect(second).toMatchObject({ type: "error", code: "missing-file" });

    // Members by name, also as "Type.Member".
    const found = await v.request({ type: "members.request", requestId: "4e", query: "iss" });
    if (found.type !== "members") throw new Error(found.type);
    expect(found.hits.map((h) => h.name)).toEqual(["Issue"]);
    expect(found.hits[0]).toMatchObject({ id: issue, type: service, kind: "method", file: 0, line: 88 });
    const qualified = await v.request({ type: "members.request", requestId: "4f", query: "InvoiceController.p" });
    if (qualified.type !== "members") throw new Error(qualified.type);
    expect(qualified.hits.map((h) => h.name)).toEqual(["Post"]);
    const none = await v.request({ type: "members.request", requestId: "4g", query: "InvoiceService.Post" });
    if (none.type !== "members") throw new Error(none.type);
    expect(none.hits).toEqual([]);

    // Who calls a member and what it calls.
    const related = await v.request({ type: "member.relations.request", requestId: "4h", id: issue });
    if (related.type !== "member.relations") throw new Error(related.type);
    expect(related.relations.known).toBe(true);
    expect(related.relations.callers.map((r) => [r.owner, r.name, r.edge, r.count])).toEqual([["InvoiceController", "Post", "call", 2]]);
    expect(related.relations.callees.map((r) => [r.owner, r.name])).toEqual([["InvoiceService", "Export"]]);
    expect(related.relations.callees[0]).toMatchObject({ type: service, kind: "method", file: 1 }); // Export lies in the second file of the partial class
    const capped = await v.request({ type: "member.relations.request", requestId: "4i", id: issue, limit: 0 });
    if (capped.type !== "member.relations") throw new Error(capped.type);
    expect([capped.relations.callers.length, capped.relations.moreCallers]).toEqual([1, 0]); // at least one of each
    expect(await v.request({ type: "member.relations.request", requestId: "4j", id: service })).toMatchObject({ type: "error", code: "unknown-symbol" });

    // A model that points outside the solution directory must not leak files.
    ws.model.types[0]!.files[0]!.path = "../" + ws.dir.split(/[\\/]/).pop() + "/secret.txt";
    ws.model.types[2]!.files[0]!.path = "../../etc/passwd";
    writeFileSync(ws.modelPath, JSON.stringify(ws.model));
    await v.next("city", () => v.messages.filter((m) => m.type === "city").length >= 2);
    const escape = await v.request({ type: "source.request", requestId: "5", id: "t:Shop.Core|Shop.Billing.Invoice" });
    expect(escape).toMatchObject({ type: "error" });
    if (escape.type === "error") expect(["forbidden-path", "missing-file"]).toContain(escape.code);
  });
});

describe("way 1: open a solution, the model arrives later", () => {
  it("shows building land, names the export call and loads the model when it appears", async () => {
    const ws = shopWorkspace();
    const app = server(ws.home);
    const opened = await app.open(ws.slnPath);
    expect(opened.status.state).toBe("waiting");
    const expected = app.modelPathFor(ws.slnPath);
    expect(opened.nextStep).toBe(
      `export_model ${JSON.stringify({ sessionId: ws.slnPath, outputPath: expected, include: ["members", "memberEdges", "notes", "usage", "fingerprints", "references", "tests", "summaries", "semantics", "cycles", "returnsSemantic", "attributes", "refactorPriority", "packageAudit", "effects", "lifecycle", "injection", "routes", "layerRules", "effectsVia"] })}`,
    );

    const v = await view(opened.url);
    const site = await v.next("city");
    expect(site.city.stage).toBe("site");

    writeFileSync(expected, JSON.stringify(ws.model));
    const full = await v.next("city", (m) => m.city.stage === "full");
    expect(full.city.nodeCount).toBeGreaterThan(site.city.nodeCount);
    const ready = await v.next("model.status", (m) => m.status.state === "ready");
    expect(ready.status.counts?.types).toBe(ws.model.types.length);

    // A second open of the same solution finds the model directly.
    const again = await app.open(ws.slnPath);
    expect(again.status.state).toBe("ready");
    expect(again.nextStep).toBeUndefined();
  });

  it("reports a broken model file and recovers when it is rewritten", async () => {
    const ws = shopWorkspace();
    const app = server(ws.home);
    await app.open(ws.slnPath);
    const expected = app.modelPathFor(ws.slnPath);
    writeFileSync(expected, "{ half written");
    await new Promise((r) => setTimeout(r, 200));
    expect(app.hub.status.state).toBe("error");
    writeFileSync(expected, JSON.stringify(ws.model));
    await new Promise((r) => setTimeout(r, 200));
    expect(app.hub.status.state).toBe("ready");
  });
});

describe("city from the core layout", () => {
  /** Lot of every building by ID: "x z w d". */
  const buildingLots = (city: CityPackage) => {
    const lots = new Map<string, string>();
    for (let i = 0; i < city.nodeCount; i++) {
      if (city.kind[i] === NodeKind.Building) lots.set(city.strings[city.idRef[i]!]!, city.lot.subarray(i * 4, i * 4 + 4).join(" "));
    }
    return lots;
  };

  it("serves a valid city and the same one for the same model", async () => {
    const ws = shopWorkspace();
    const app = server(ws.home);
    await app.open(ws.modelPath);
    const store = app.hub.modelStore!;
    expect(checkCity(store.city)).toEqual([]);
    expect(store.layout.planUsed).toBe(false);
    expect(store.encodedCity).toEqual(encodeCity(buildCity(ws.model).city));
  });

  it("keeps every building in place when the model file changes", async () => {
    const ws = shopWorkspace();
    const app = server(ws.home);
    const v = await view((await app.open(ws.modelPath)).url);
    const before = buildingLots(app.hub.modelStore!.city);

    // A new class appears next to InvoiceService, and one class is deleted.
    const service = ws.model.types.find((t) => t.name === "InvoiceService")!;
    const removed = ws.model.types.find((t) => t.name === "InvoiceController")!;
    ws.model.types = ws.model.types.filter((t) => t !== removed);
    ws.model.edges = ws.model.edges.filter((e) => e.from !== removed.id && e.to !== removed.id);
    ws.model.members = ws.model.members?.filter((m) => m.type !== removed.id);
    const kept = new Set(ws.model.members?.map((m) => m.id));
    ws.model.memberEdges = ws.model.memberEdges?.filter((e) => kept.has(e.from) && kept.has(e.to));
    const added = `t:${service.project.slice(2)}|${service.ns}.InvoiceArchive`;
    ws.model.types.push({ ...service, id: added, name: "InvoiceArchive", qualifiedName: `${service.ns}.InvoiceArchive`, files: [] });
    writeFileSync(ws.modelPath, JSON.stringify(ws.model));
    await v.next("city", () => v.messages.filter((m) => m.type === "city").length >= 2);

    const store = app.hub.modelStore!;
    const after = buildingLots(store.city);
    expect(checkCity(store.city)).toEqual([]);
    expect(store.layout).toMatchObject({ planUsed: true, moved: 0, placed: 1, relaid: [] });
    expect(after.has(added)).toBe(true);
    expect(after.has(removed.id)).toBe(false);
    for (const [id, lot] of before) if (id !== removed.id) expect(after.get(id), id).toBe(lot);
  });

  it("keeps the city plan across server starts, also when the model changed in between", async () => {
    const ws = shopWorkspace();
    const first = server(ws.home);
    await first.open(ws.modelPath);
    const before = buildingLots(first.hub.modelStore!.city);
    const planFile = planPathFor(ws.home, ws.modelPath);
    expect(existsSync(planFile)).toBe(true);
    expect(planFile.startsWith(join(ws.home, "plans"))).toBe(true);
    await first.close();

    const service = ws.model.types.find((t) => t.name === "InvoiceService")!;
    const added = `t:${service.project.slice(2)}|${service.ns}.InvoiceArchive`;
    ws.model.types.push({ ...service, id: added, name: "InvoiceArchive", qualifiedName: `${service.ns}.InvoiceArchive`, files: [] });
    writeFileSync(ws.modelPath, JSON.stringify(ws.model));

    const second = server(ws.home);
    await second.open(ws.modelPath);
    const store = second.hub.modelStore!;
    expect(store.layout).toMatchObject({ planUsed: true, moved: 0, placed: 1 });
    const after = buildingLots(store.city);
    for (const [id, lot] of before) expect(after.get(id), id).toBe(lot);
  });

  it("starts fresh when the plan file is broken, and repairs it", async () => {
    const ws = shopWorkspace();
    const planFile = planPathFor(ws.home, ws.modelPath);
    mkdirSync(dirname(planFile), { recursive: true });
    writeFileSync(planFile, '{"schema":"codecivitas.plan/0.1","ids":[1]}');
    expect(readPlan(planFile)).toBeNull();
    const app = server(ws.home);
    await app.open(ws.modelPath);
    expect(app.hub.modelStore!.layout.planUsed).toBe(false);
    expect(readPlan(planFile)?.ids.length).toBeGreaterThan(10);
  });
});

/**
 * The scale test generates and loads 20,000 types: about 2 s alone, three to five times that while other test files run
 * on a busy machine. Its own time limit, and the bound on loading, leave room for that; the answers it measures (a
 * search, an arc query) stay strictly bounded, because they are what "quickly" promises the user.
 */
const SCALE_TEST_MS = 60_000;
const SCALE_LOAD_MS = 20_000;

describe("scale", () => {
  it(
    "loads preset M and answers a search and an arc query quickly",
    async () => {
      const ws = shopWorkspace();
      writeFileSync(ws.modelPath, JSON.stringify(generateModel({ ...PRESETS.M, members: false })));
      const app = server(ws.home);
      const t0 = performance.now();
      await app.open(ws.modelPath);
      const loadMs = performance.now() - t0;
      const store = app.hub.modelStore!;
      const t1 = performance.now();
      const hit = store.search("InvoiceService")[0] ?? store.search("Service")[0]!;
      const searchMs = performance.now() - t1;
      const t2 = performance.now();
      const { arcs } = store.arcs({ from: [hit.id], direction: "both", depth: 2, collapse: "district" });
      const arcMs = performance.now() - t2;
      expect(arcs.length).toBeGreaterThan(0);
      expect(loadMs).toBeLessThan(SCALE_LOAD_MS);
      // The first search builds its index (about 25 ms alone); a user waits for no more than a blink.
      expect(searchMs).toBeLessThan(200);
      expect(arcMs).toBeLessThan(150);
      console.log(`preset M: open ${loadMs.toFixed(0)} ms, search ${searchMs.toFixed(1)} ms, arcs depth 2 ${arcMs.toFixed(1)} ms (${arcs.length} arcs)`);
    },
    SCALE_TEST_MS,
  );
});
