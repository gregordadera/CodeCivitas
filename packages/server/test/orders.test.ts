import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import type { Model } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { NoteError, notesPathFor, NoteStore } from "../src/orders.js";
import { FakeView } from "./fixtures.js";

const fixtures = fileURLToPath(new URL("../../core/test/fixtures/notes/", import.meta.url));

/** A copy of the small notes solution with a real export of AICB beside it, so a test may edit the source. */
function notesWorkspace(name = "notes-usage-members") {
  const dir = mkdtempSync(join(tmpdir(), "codecivitas-notes-"));
  cpSync(join(fixtures, "solution"), dir, { recursive: true });
  const model = JSON.parse(readFileSync(join(fixtures, `${name}.model.json`), "utf8")) as Model;
  model.source.solution = join(dir, "Notes.slnx");
  const modelPath = join(dir, "notes.model.json");
  writeFileSync(modelPath, JSON.stringify(model));
  return { dir, model, modelPath, home: join(dir, ".home"), code: join(dir, "Lib/Code.cs") };
}

const typeId = (model: Model, name: string) => model.types.find((t) => t.name === name)!.id;

describe("note store", () => {
  it("keeps orders and local notes per solution, outside the solution, across starts", () => {
    const ws = notesWorkspace();
    const store = NoteStore.open(ws.home, ws.model.source.solution);
    expect(store.path).toBe(notesPathFor(ws.home, ws.model.source.solution));
    expect(store.path.startsWith(join(ws.home, "notes"))).toBe(true);
    const target = { name: "Notes.Lib.PriceTable", file: "Lib/Code.cs", line: 17 };
    const a = store.create({ action: "add", kind: "keep", target: "t:x", reason: ' Read by "Reports". ' }, target, "/// <ai keep=\"Read by 'Reports'.\" />");
    expect(a).toMatchObject({ id: 1, state: "waiting", reason: "Read by 'Reports'.", file: "Lib/Code.cs", line: 17 });
    // A second order for the same note replaces the first, so the agent is not sent twice.
    const b = store.create({ action: "add", kind: "keep", target: "t:x", reason: "Read by reports." }, target, "x");
    expect(store.orders().map((o) => o.id)).toEqual([b.id]);
    store.saveLocal({ target: "t:y", kind: "keep", reason: "Third-party code." }, "Y");
    const again = NoteStore.open(ws.home, ws.model.source.solution);
    expect(again.orders()).toHaveLength(1);
    expect(again.localNotes()).toMatchObject([{ target: "t:y", reason: "Third-party code." }]);
    expect(again.create({ action: "add", kind: "caution", target: "t:z", reason: "Wire format." }, target, "y").id).toBe(3);
    expect(() => again.create({ action: "add", kind: "keep", target: "t:z", reason: "  " }, target, "z")).toThrow(NoteError);
    expect(() => again.create({ action: "add", kind: "todo", target: "t:z", reason: "x" }, target, "z")).toThrow(/keep, caution/);
    expect(again.withdraw(3)).toBe(true);
    expect(again.deleteLocal("t:y", "keep")).toBe(true);
    expect(again.localNotes()).toEqual([]);
  });
});

describe("orders through the server", () => {
  const servers: CodeCivitasServer[] = [];
  const views: FakeView[] = [];
  afterEach(async () => {
    views.splice(0).forEach((v) => v.close());
    await Promise.all(servers.splice(0).map((s) => s.close()));
  });
  const start = async (name?: string, orderWaitMs?: number) => {
    const ws = notesWorkspace(name);
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, ackTimeoutMs: 1500, pollMs: 50, orderPollMs: 30, ...(orderWaitMs !== undefined ? { orderWaitMs } : {}) });
    servers.push(app);
    const opened = await app.open(ws.modelPath);
    const v = await FakeView.connect(opened.url);
    views.push(v);
    return { ws, app, v };
  };

  it("sends the spelling of the analyser and the notes no longer needed with the orders", async () => {
    const { ws, app, v } = await start();
    const first = await v.next("orders");
    expect(first.spelling).toEqual({ keep: '/// <ai keep="<reason>" />', caution: '/// <ai caution="<reason>" />' });
    expect(first.orders).toEqual([]);
    expect(first.notNeeded).toEqual([]);

    // The next analysis finds PluginLoader used: its keep note may go, and an order can remove it.
    const model = JSON.parse(readFileSync(ws.modelPath, "utf8")) as Model;
    delete model.types.find((t) => t.name === "PluginLoader")!.usage;
    writeFileSync(ws.modelPath, JSON.stringify(model));
    const stale = await v.next("orders", (m) => m.notNeeded.length === 1);
    const loader = typeId(ws.model, "PluginLoader");
    expect(stale.notNeeded).toEqual([{ target: loader, name: "Notes.Lib.PluginLoader", text: "Loaded by name from plugins.json." }]);
    expect((await app.look()).text).toContain(`Keep notes no longer needed, the code is used again (1): Notes.Lib.PluginLoader = ${loader}`);
    v.send({ type: "order.create", order: { action: "remove", kind: "keep", target: loader, reason: "Loaded by name from plugins.json." } });
    const made = await v.next("orders", (m) => m.orders.length === 1);
    expect(made.orders[0]).toMatchObject({ action: "remove", comment: '/// <ai keep="Loaded by name from plugins.json." />', state: "waiting" });
    writeFileSync(ws.code, readFileSync(ws.code, "utf8").replace(/^.*plugins\.json.*$/m, ""));
    await v.next("orders", (m) => m.orders[0]?.state === "found");
  });

  it("follows an order from the click to the line in the file and to the next analysis", async () => {
    const { ws, app, v } = await start();
    await v.next("orders");
    const table = typeId(ws.model, "PriceTable");
    v.send({ type: "order.create", order: { action: "add", kind: "keep", target: table, reason: "Read by the yearly report." } });
    const made = await v.next("orders", (m) => m.orders.length === 1);
    const order = made.orders[0]!;
    expect(order).toMatchObject({ state: "waiting", name: "Notes.Lib.PriceTable", file: "Lib/Code.cs", comment: '/// <ai keep="Read by the yearly report." />' });

    // Every tool result names the open order; look gives it in full and counts it as read.
    expect(app.openOrders).toBe(1);
    const look = (await app.look()).text;
    expect(look).toContain("Open orders from the user (1).");
    expect(look).toContain(`Order ${order.id} (add a keep note) for Notes.Lib.PriceTable = ${table}: in Lib/Code.cs`);
    expect(look).toContain('\n/// <ai keep="Read by the yearly report." />\nChange nothing else.');
    expect((await v.next("orders", (m) => m.orders[0]?.state === "read")).orders[0]!.state).toBe("read");

    // The agent writes the line above the declaration.
    const lines = readFileSync(ws.code, "utf8").split(/\r?\n/);
    const at = lines.findIndex((l) => l.includes("class PriceTable"));
    lines.splice(at, 0, '/// <ai keep="Read by the yearly report." />');
    writeFileSync(ws.code, lines.join("\n"));
    await v.next("orders", (m) => m.orders[0]?.state === "found");
    expect(app.openOrders).toBe(0);

    // The next export shows the note: confirmed.
    const model = JSON.parse(readFileSync(ws.modelPath, "utf8")) as Model;
    const t = model.types.find((x) => x.id === table)!;
    t.notes = [{ kind: "keep", form: "comment", text: "Read by the yearly report.", file: 0, line: t.files[0]!.start }];
    writeFileSync(ws.modelPath, JSON.stringify(model));
    await v.next("orders", (m) => m.orders[0]?.state === "confirmed");
  });

  it("says not seen after the waiting time, and lets the user withdraw it", async () => {
    const { ws, v } = await start(undefined, 50);
    await v.next("orders");
    v.send({ type: "order.create", order: { action: "add", kind: "caution", target: typeId(ws.model, "PriceTable"), reason: "Prices are set by sales." } });
    const seen = await v.next("orders", (m) => m.orders[0]?.state === "notSeen");
    v.send({ type: "order.withdraw", id: seen.orders[0]!.id });
    await v.next("orders", (m) => m.orders.length === 0 && m !== seen);
  });

  it("keeps local notes and tells the agent about them", async () => {
    const { ws, app, v } = await start();
    await v.next("orders");
    v.send({ type: "note.save", note: { target: typeId(ws.model, "PriceTable"), kind: "keep", reason: "Generated by a tool outside." } });
    const saved = await v.next("orders", (m) => m.localNotes.length === 1);
    expect(saved.localNotes[0]).toMatchObject({ name: "Notes.Lib.PriceTable", kind: "keep" });
    expect((await app.look()).text).toContain('Local notes of the user, not in the code (1): Notes.Lib.PriceTable keep: "Generated by a tool outside."');
    expect(existsSync(join(ws.dir, ".codecivitas"))).toBe(false);
  });

  it("refuses an order where no note can go, and without a spelling from the analyser", async () => {
    const { v } = await start();
    await v.next("orders");
    v.send({ type: "order.create", order: { action: "add", kind: "keep", target: "t:Nope|Nope", reason: "x" } });
    expect(await v.next("error", (m) => m.code === "bad-note")).toMatchObject({ message: expect.stringMatching(/No note is possible there/), reason: "note-no-target" });

    const plain = await start("plain");
    expect((await plain.v.next("orders")).spelling).toEqual({});
    plain.v.send({ type: "order.create", order: { action: "add", kind: "keep", target: typeId(plain.ws.model, "PriceTable"), reason: "x" } });
    expect(await plain.v.next("error", (m) => m.code === "bad-note")).toMatchObject({ message: expect.stringMatching(/no spelling/), reason: "note-no-spelling" });
  });
});
