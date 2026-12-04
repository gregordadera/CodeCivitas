/**
 * The city chronicle in the server: visits, the print in the home directory, the sentence of `open` and `look`,
 * the `chronicle` message, and files that are broken or foreign.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { gzipSync } from "node:zlib";
import { printOf, type ChronicleInfo, type Model, type ServerMessage } from "@codecivitas/core";
import { generateModel } from "@codecivitas/sample";
import { CodeCivitasServer, type ServerOptions } from "../src/app.js";
import { chronicleDirFor } from "../src/chronicle.js";
import { decodePrint } from "../src/chronicle-print.js";
import { createMcpServer } from "../src/mcp.js";
import { FakeView, shopWorkspace } from "./fixtures.js";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

async function waitFor(test: () => boolean, timeoutMs = 8000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!test()) {
    if (Date.now() > until) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 20));
  }
}

const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";
const RATES = "t:Shop.Core|Shop.Tax.RateProvider<TRegion>";

/** The shop with InvoiceService grown by 40 lines, RateProvider removed and a new type in Shop.Billing. */
function changedShop(model: Model): Model {
  const m = structuredClone(model);
  m.types.find((t) => t.id === SERVICE)!.metrics.loc += 40;
  m.types = m.types.filter((t) => t.id !== RATES);
  m.edges = m.edges.filter((e) => e.from !== RATES && e.to !== RATES);
  m.members = m.members?.filter((x) => x.type !== RATES);
  m.types.push({ ...structuredClone(m.types.find((t) => t.id === "t:Shop.Core|Shop.Billing.Invoice")!), id: "t:Shop.Core|Shop.Billing.CreditNote", name: "CreditNote", qualifiedName: "Shop.Billing.CreditNote", files: [{ path: "src/Shop.Core/Billing/CreditNote.cs", start: 1, end: 30 }] });
  m.source.analyzedAt = new Date().toISOString();
  return m;
}

const FAST = { delayMs: 0, seenWriteMs: 10, endWriteMs: 10 };

/** A server on the shop's model file in `home`; `write` replaces the model file and waits for the new store. */
async function server(ws: ReturnType<typeof shopWorkspace>, options: ServerOptions = {}) {
  const log: string[] = [];
  const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, pollMs: 30, sources: false, lotWorker: false, compareWorker: false, chronicle: FAST, log: (l) => log.push(l), ...options });
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await app.close();
  };
  cleanup.push(close);
  const opened = await app.open(ws.modelPath);
  const write = async (model: Model) => {
    const before = app.hub.modelStore;
    writeFileSync(ws.modelPath, JSON.stringify(model));
    await waitFor(() => app.hub.modelStore !== before && app.hub.modelStore?.model !== before?.model);
  };
  return { app, log, close, write, url: opened.url };
}

/** Over MCP, as an agent calls it. */
async function agent(app: CodeCivitasServer) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const mcp = createMcpServer(app);
  await mcp.connect(a);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(b);
  cleanup.push(() => client.close());
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as { content: { text: string }[] };
    return r.content.map((c) => c.text).join("\n");
  };
  return call;
}

const chronicleOf = (messages: ServerMessage[]): ChronicleInfo | null => {
  const list = messages.filter((m): m is ServerMessage & { type: "chronicle" } => m.type === "chronicle");
  return list.at(-1)?.chronicle ?? null;
};

describe("the city chronicle", () => {
  it("starts with the first visit, then says on the next start what changed since", async () => {
    const ws = shopWorkspace();
    // First visit: nothing to say yet; the print of what was seen is kept.
    const first = await server(ws);
    await first.app.chronicle!.settled();
    expect((await first.app.look()).text).not.toMatch(/last visit/);
    expect((await first.app.look(undefined, { changes: true })).text).toContain("Chronicle: this is the first visit recorded for this solution");
    await first.close();
    const dir = chronicleDirFor(ws.home, ws.model.source.solution);
    expect(readdirSync(dir).filter((f) => f.endsWith(".print.json.gz"))).toHaveLength(1);
    const meta = JSON.parse(readFileSync(join(dir, "chronicle.json"), "utf8"));
    expect(meta).toMatchObject({ schema: "codecivitas.chronicle/0.1", seen: { types: 10 }, visits: [{ types: 10 }] });

    // The next day the same model: nothing changed, said once.
    const second = await server(ws);
    const call = await agent(second.app);
    const open = await call("codecivitas_open", { path: ws.modelPath });
    expect(open).toMatch(/Since your last visit \(\d{4}-\d\d-\d\d \d\d:\d\d\): nothing changed\./);
    expect(await call("codecivitas_look")).not.toMatch(/last visit/);
    await second.close();

    // Then a changed model: the sentence names it, look with changes in full.
    writeFileSync(ws.modelPath, JSON.stringify(changedShop(ws.model)));
    const third = await server(ws);
    await third.app.chronicle!.settled();
    const look = (await third.app.look()).text;
    expect(look).toMatch(/Since your last visit \([^)]+\): 1 type changed \(1 grew\), 1 new, 1 removed; most in Shop\.Billing in Shop\.Core; district Shop\.Tax in Shop\.Core gone\. Details: codecivitas_look with changes\./);
    expect((await third.app.look()).text).not.toMatch(/last visit/);
    const full = (await third.app.look(undefined, { changes: true })).text;
    expect(full).toContain("- Shop.Billing.CreditNote = t:Shop.Core|Shop.Billing.CreditNote (new)");
    expect(full).toContain("- Shop.Tax.RateProvider<TRegion> = t:Shop.Core|Shop.Tax.RateProvider<TRegion> (removed: 84 lines)");
    expect(full).toMatch(/Earlier visits: \d{4}-\d\d-\d\d \d\d:\d\d–\d\d:\d\d \(nothing changed\); \d{4}-\d\d-\d\d \d\d:\d\d–\d\d:\d\d \(first visit\)\./);
  });

  it("tells the window: the visit, what changed, the visits before; a window that comes later hears it too", async () => {
    const ws = shopWorkspace();
    const first = await server(ws);
    await first.app.chronicle!.settled();
    await first.close();
    writeFileSync(ws.modelPath, JSON.stringify(changedShop(ws.model)));
    const s = await server(ws);
    await s.app.chronicle!.settled();
    const v = await FakeView.connect(s.url);
    cleanup.push(() => v.close());
    await v.next("chronicle", (m) => !!m.chronicle?.report);
    const info = chronicleOf(v.messages)!;
    expect(info.summary).toMatch(/^1 type changed \(1 grew\), 1 new, 1 removed/);
    expect(info.since).toBeDefined();
    expect(info.visits).toHaveLength(1);
    expect(info.report!.counts).toMatchObject({ added: 1, removed: 1, changed: 1 });
    expect(info.report!.city.types.map((t) => [t.id, t.kind])).toContainEqual([SERVICE, "changed"]);
    expect(info.report!.city.gone.map((g) => g.id)).toEqual([RATES]);
    // The message comes after the city.
    const types = v.messages.map((m) => m.type);
    expect(types.indexOf("chronicle")).toBeGreaterThan(types.indexOf("city"));
  });

  it("keeps the last visit for the whole visit: every analysis of today is compared with yesterday, told once more at most", async () => {
    const ws = shopWorkspace();
    const first = await server(ws);
    await first.app.chronicle!.settled();
    await first.close();

    const s = await server(ws);
    const call = await agent(s.app);
    expect(await call("codecivitas_open", { path: ws.modelPath })).toContain("nothing changed");
    // The analysis of today comes: told once more.
    const today = changedShop(ws.model);
    await s.write(today);
    await s.app.chronicle!.settled();
    expect(await call("codecivitas_look")).toMatch(/Since your last visit \([^)]+\): 1 type changed \(1 grew\), 1 new, 1 removed/);
    // Work goes on: a third analysis is still compared with yesterday, but look does not repeat it unasked.
    const later = structuredClone(today);
    later.types.find((t) => t.id === SERVICE)!.metrics.loc += 10;
    await s.write(later);
    await s.app.chronicle!.settled();
    expect(await call("codecivitas_look")).not.toMatch(/last visit/);
    expect(await call("codecivitas_look", { changes: true })).toMatch(/Since your last visit \([^)]+\): 1 type changed \(1 grew\), 1 new, 1 removed/);
    // Opening the same analysis once more is no new analysis: nothing is told again.
    expect(await call("codecivitas_open", { path: ws.modelPath })).not.toMatch(/last visit/);
  });

  it("hears the user in the window: a new visit after the pause, and what the user saw before it", async () => {
    const ws = shopWorkspace();
    const s = await server(ws, { chronicle: { ...FAST, gapMs: 300 } });
    await s.app.chronicle!.settled();
    const v = await FakeView.connect(s.url);
    cleanup.push(() => v.close());
    const state = (at: number) => v.send({ type: "state", state: { scene: s.app.hub.scene, userActiveAt: at, lastActions: [{ at, action: "select" }], inView: [] } });
    state(Date.now());
    await new Promise((r) => setTimeout(r, 350));
    await s.write(changedShop(ws.model));
    await s.app.chronicle!.settled();
    // The user returns to the window after the pause.
    state(Date.now());
    await waitFor(() => (chronicleOf(v.messages)?.visits.length ?? 0) === 1 && !!chronicleOf(v.messages)?.report);
    expect(chronicleOf(v.messages)!.summary).toMatch(/^1 type changed \(1 grew\), 1 new, 1 removed/);
  });

  it("begins a new visit after a long pause of the user, from what the user saw then", async () => {
    const ws = shopWorkspace();
    const s = await server(ws, { chronicle: { ...FAST, gapMs: 300 } });
    await s.app.chronicle!.settled();
    s.app.chronicle!.sign("user");
    // The user saw the model; then a change comes while nobody is there.
    await new Promise((r) => setTimeout(r, 350));
    await s.write(changedShop(ws.model));
    await s.app.chronicle!.settled();
    // The agent alone does not keep the visit going after the pause.
    s.app.hub.agentCalled();
    // The user comes back: a new visit, with the change since the user was last there.
    s.app.chronicle!.sign("user");
    await s.app.chronicle!.settled();
    const look = (await s.app.look()).text;
    expect(look).toMatch(/Since your last visit \([^)]+\): 1 type changed \(1 grew\), 1 new, 1 removed/);
    const info = s.app.chronicle!.info()!;
    expect(info.visits).toHaveLength(1);
    expect(info.visits[0]!.summary).toBeUndefined();
  });

  it("does not count the agent working alone: the next start says what it did", async () => {
    const ws = shopWorkspace();
    const s = await server(ws, { chronicle: { ...FAST, gapMs: 300 } });
    await s.app.chronicle!.settled();
    await new Promise((r) => setTimeout(r, 350));
    // The agent changes the code and looks, more than the pause after the user's last sign (open).
    await s.write(changedShop(ws.model));
    await s.app.chronicle!.settled();
    s.app.hub.agentCalled();
    await s.close();
    const next = await server(ws);
    await next.app.chronicle!.settled();
    expect((await next.app.look()).text).toMatch(/Since your last visit \([^)]+\): 1 type changed \(1 grew\), 1 new, 1 removed/);
  });

  it("keeps one print and at most 30 visits however many there were", async () => {
    const ws = shopWorkspace();
    const s = await server(ws);
    await s.app.chronicle!.settled();
    let model = ws.model;
    for (let k = 0; k < 34; k++) {
      model = structuredClone(model);
      model.types.find((t) => t.id === SERVICE)!.metrics.loc += 1;
      await s.write(model);
      s.app.chronicle!.sign("user");
      await s.app.chronicle!.settled();
      await s.app.chronicle!.newVisit();
    }
    await s.close();
    await waitFor(() => true);
    const dir = chronicleDirFor(ws.home, ws.model.source.solution);
    const meta = JSON.parse(readFileSync(join(dir, "chronicle.json"), "utf8"));
    expect(meta.visits.length).toBeLessThanOrEqual(31);
    // Stray prints go once they are a minute old; the one named stays.
    const prints = readdirSync(dir).filter((f) => f.endsWith(".print.json.gz"));
    expect(prints).toContain(`${meta.seen.print}.print.json.gz`);
    const size = readdirSync(dir).reduce((n, f) => n + statSync(join(dir, f)).size, 0);
    expect(statSync(join(dir, "chronicle.json")).size).toBeLessThan(40_000);
    expect(size).toBeLessThan(200_000);
  });

  it("treats broken and foreign files as no chronicle, and never leaves the folder", async () => {
    const ws = shopWorkspace();
    const first = await server(ws);
    await first.app.chronicle!.settled();
    await first.close();
    const dir = chronicleDirFor(ws.home, ws.model.source.solution);
    const metaPath = join(dir, "chronicle.json");
    const meta = JSON.parse(readFileSync(metaPath, "utf8"));
    const printPath = join(dir, `${meta.seen.print}.print.json.gz`);

    // A print that is not gzip: the record cannot be read; the chronicle starts again.
    const good = readFileSync(printPath);
    writeFileSync(printPath, "not a print");
    let s = await server(ws);
    await s.app.chronicle!.settled();
    expect((await s.app.look()).text).toContain("The record of your last visit could not be read; the chronicle starts again with this visit.");
    expect(s.app.chronicle!.info()!.missing).toBe("unreadable");
    await s.close();

    // A record that names a path outside: refused, read as a first visit; the file outside is untouched.
    const outside = join(ws.dir, "outside.print.json.gz");
    writeFileSync(outside, good);
    writeFileSync(metaPath, JSON.stringify({ ...JSON.parse(readFileSync(metaPath, "utf8")), seen: { ...meta.seen, print: "../../outside" } }));
    s = await server(ws);
    await s.app.chronicle!.settled();
    expect(s.app.chronicle!.info()!.missing).toBe("first");
    await s.close();
    expect(readFileSync(outside)).toEqual(good);

    // Not JSON at all, and JSON of the wrong shape.
    for (const text of ["{", JSON.stringify({ schema: "codecivitas.chronicle/0.1", visits: "x" }), JSON.stringify({ schema: "other" })]) {
      writeFileSync(metaPath, text);
      s = await server(ws);
      await s.app.chronicle!.settled();
      expect(s.app.chronicle!.info()!.missing).toBe("unreadable");
      await s.close();
    }
  });

  it("does not unpack a print past its limit (a small file that unpacks to a great deal)", () => {
    const bomb = new Uint8Array(gzipSync(Buffer.alloc(4 * 1024 * 1024, 0x20)));
    expect(bomb.byteLength).toBeLessThan(10_000);
    expect(decodePrint(bomb, 1024 * 1024)).toBeNull();
    expect(decodePrint(new Uint8Array(gzipSync(JSON.stringify(printOf(shopWorkspace().model)))))).not.toBeNull();
  });

  it("merges the visits of two servers on the same solution", async () => {
    const ws = shopWorkspace();
    const a = await server(ws);
    const b = await server(ws);
    await a.app.chronicle!.settled();
    await b.app.chronicle!.settled();
    await a.close();
    await b.close();
    const meta = JSON.parse(readFileSync(join(chronicleDirFor(ws.home, ws.model.source.solution), "chronicle.json"), "utf8"));
    expect(meta.visits).toHaveLength(2);
  });

  it("makes the chronicle in the model worker, for a held model and for a print made here", async () => {
    const ws = shopWorkspace();
    const big = generateModel({ types: 300, seed: 4 });
    big.source.solution = ws.model.source.solution;
    writeFileSync(ws.modelPath, JSON.stringify(big));
    const first = await server(ws, { lotWorker: undefined, compareWorker: 100 });
    await first.app.chronicle!.settled();
    expect(first.app.chronicle!.stats?.where).toBe("worker");
    await first.close();
    const after = structuredClone(big);
    for (const t of after.types.slice(0, 7)) t.metrics.loc += 5;
    writeFileSync(ws.modelPath, JSON.stringify(after));
    // Smaller than the worker holds, and loaded in the main thread: printed there from the bytes the file was read with.
    // (A city built in the model worker leaves the model held there: then it is printed from that, as above.)
    const s = await server(ws, { lotWorker: undefined, compareWorker: 1000, buildWorker: false });
    await s.app.chronicle!.settled();
    expect(s.app.chronicle!.stats?.where).toBe("worker, from the file bytes");
    expect((await s.app.look()).text).toMatch(/Since your last visit \([^)]+\): 7 types changed \(7 grew\)/);
    // A new visit on the model shown compares its print again, in the worker.
    await s.app.chronicle!.newVisit();
    expect(s.app.chronicle!.stats?.where).toBe("worker, from the print made before");
    expect(s.app.chronicle!.info()!.summary).toBe("nothing changed");
    // Without the bytes of a file: printed here, compared there.
    const other = structuredClone(after);
    other.types[0]!.metrics.loc += 1;
    s.app.chronicle!.analysis(other, ws.model.source.solution);
    await s.app.chronicle!.settled();
    expect(s.app.chronicle!.stats?.where).toBe("worker, printed here");
    expect(s.app.chronicle!.stats!.mainMs).toBeGreaterThan(0);
  });

  it("writes nothing for a visit nobody saw", async () => {
    const ws = shopWorkspace();
    const home = join(tmpdir(), `codecivitas-chronicle-${process.pid}-${Date.now()}`);
    cleanup.push(() => rmSync(home, { recursive: true, force: true }));
    mkdirSync(dirname(home), { recursive: true });
    const app = new CodeCivitasServer({ home, openBrowser: false, pollMs: 30, sources: false, lotWorker: false, compareWorker: false, chronicle: FAST });
    cleanup.push(() => app.close());
    // The model is shown without `open` and without a window or agent: no sign, so nothing to keep.
    app.chronicle!.analysis(ws.model, ws.model.source.solution);
    await app.chronicle!.settled();
    await app.close();
    expect(existsSync(chronicleDirFor(home, ws.model.source.solution))).toBe(false);
  });
});
