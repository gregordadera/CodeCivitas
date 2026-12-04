import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import { UNDERSTOOD_MAX, type Model, type ServerMessage, type UnderstoodMessage } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { createMcpServer } from "../src/mcp.js";
import {
  judge,
  understoodLines,
  understoodPathFor,
  UNDERSTOOD_SCHEMA,
  UnderstoodError,
  UnderstoodStore,
} from "../src/understood.js";
import { FakeView, shopWorkspace } from "./fixtures.js";

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});

const fp = (n: number) => n.toString(16).padStart(16, "0");

/** The shop model with fingerprints as AICB writes them. */
function workspace(version: number | null = 2) {
  const ws = shopWorkspace();
  writeModel(ws, version);
  return ws;
}

/** Writes the model file again; `edit` changes the code (a fingerprint) before. */
function writeModel(ws: ReturnType<typeof shopWorkspace>, version: number | null, edit?: (model: Model) => void): void {
  const model = ws.model;
  model.types.forEach((t, i) => {
    if (version === null) delete t.hash;
    else if (t.hash === undefined) t.hash = fp(i + 1);
  });
  model.analyses = { ...model.analyses };
  if (version === null) delete model.analyses.fingerprints;
  else model.analyses.fingerprints = { version };
  edit?.(model);
  writeFileSync(ws.modelPath, JSON.stringify(model));
}

const idOf = (model: Model, name: string) => model.types.find((t) => t.name === name)!.id;
const solutionOf = (model: Model) => model.source.solution;

function server(home: string) {
  const app = new CodeCivitasServer({ home, openBrowser: false, ackTimeoutMs: 1500, pollMs: 50 });
  cleanup.push(() => app.close());
  return app;
}

/** A view as a browser connects it: with the origin of the page. */
async function browser(url: string): Promise<FakeView> {
  const view = await FakeView.connect(url, { origin: new URL(url).origin });
  cleanup.push(() => view.close());
  return view;
}

const marks = (view: FakeView, test: (m: UnderstoodMessage) => boolean) => view.next("understood", test, 6000);
const latest = (view: FakeView) => view.messages.filter((m): m is Extract<ServerMessage, { type: "understood" }> => m.type === "understood").at(-1)!;

describe("the store of understood types", () => {
  const at = new Date("2026-11-29T10:00:00Z");
  const now = { hash: fp(7), version: 2 };

  it("keeps marks per solution, outside the solution, across starts, and takes the last change back", () => {
    const ws = workspace();
    const store = UnderstoodStore.open(ws.home, solutionOf(ws.model));
    expect(store.path).toBe(understoodPathFor(ws.home, solutionOf(ws.model)));
    expect(store.path).not.toBe(understoodPathFor(ws.home, `${solutionOf(ws.model)}x`));
    store.mark("t:a", "A", now, at);
    store.mark("t:b", "B", null, at);
    const again = UnderstoodStore.open(ws.home, solutionOf(ws.model));
    expect(again.records()).toEqual([
      { id: "t:a", name: "A", hash: fp(7), version: 2, at: at.toISOString() },
      { id: "t:b", name: "B", at: at.toISOString() },
    ]);
    // Taking a mark away and back brings the old state, not the code of today.
    again.remove("t:a");
    expect(again.undoable()).toEqual(["t:a"]);
    expect(again.undo("t:a")).toBe(true);
    expect(again.get("t:a")!.hash).toBe(fp(7));
    // "Understood again" can be taken back to the state understood before.
    again.mark("t:a", "A", { hash: fp(9), version: 2 });
    again.undo("t:a");
    expect(again.get("t:a")!.hash).toBe(fp(7));
    expect(again.undo("t:a")).toBe(false);
    expect(again.remove("t:nothing")).toBe(false);
  });

  it("loses nothing when two servers write the same home, and leaves the other's change when undo comes late", () => {
    const ws = workspace();
    const one = UnderstoodStore.open(ws.home, solutionOf(ws.model));
    const two = UnderstoodStore.open(ws.home, solutionOf(ws.model));
    one.mark("t:a", "A", now);
    two.mark("t:b", "B", now);
    one.mark("t:c", "C", now);
    expect(two.records().map((r) => r.id).sort()).toEqual(["t:a", "t:b", "t:c"]);
    two.remove("t:a");
    expect(one.undoable()).not.toContain("t:a");
    expect(one.undo("t:a")).toBe(false);
    expect(one.records().map((r) => r.id).sort()).toEqual(["t:b", "t:c"]);
  });

  it("follows renamed and moved types and keeps the fingerprint that was understood", () => {
    const ws = workspace();
    const store = UnderstoodStore.open(ws.home, solutionOf(ws.model));
    store.mark("t:old", "Old", now, at);
    store.mark("t:swap1", "S1", { hash: fp(1), version: 2 }, at);
    store.mark("t:swap2", "S2", { hash: fp(2), version: 2 }, at);
    const next: Record<string, string | null> = { "t:old": "t:new", "t:swap1": "t:swap2", "t:swap2": "t:swap1" };
    expect(store.follow((id) => next[id], (id) => id.slice(2))).toBe(3);
    expect(store.get("t:new")).toMatchObject({ name: "new", hash: fp(7) });
    expect(store.get("t:swap2")!.hash).toBe(fp(1));
    expect(store.get("t:swap1")!.hash).toBe(fp(2));
    expect(store.get("t:old")).toBeUndefined();
    expect(store.follow(() => null, () => "x")).toBe(0);
  });

  it("does not move a mark twice when two servers follow the same analysis", () => {
    const ws = workspace();
    const one = UnderstoodStore.open(ws.home, solutionOf(ws.model));
    one.mark("t:a", "A", now, at);
    one.mark("t:b", "B", { hash: fp(2), version: 2 }, at);
    // Both servers see the same rename: A to B and B to C.
    const next: Record<string, string> = { "t:a": "t:b", "t:b": "t:c" };
    const two = UnderstoodStore.open(ws.home, solutionOf(ws.model));
    expect(one.follow((id) => next[id], (id) => id, "rev2")).toBe(2);
    expect(two.follow((id) => next[id], (id) => id, "rev2")).toBe(0);
    expect(two.records().map((r) => r.id).sort()).toEqual(["t:b", "t:c"]);
    // A later analysis moves them on.
    expect(two.follow((id) => (id === "t:c" ? "t:d" : undefined), (id) => id, "rev3")).toBe(1);
  });

  it("changes nothing when the change cannot be written, and never writes over a file it cannot read", () => {
    const ws = workspace();
    const path = understoodPathFor(ws.home, solutionOf(ws.model));
    const store = UnderstoodStore.open(ws.home, solutionOf(ws.model));
    // A folder of the file's name: there, but not readable.
    mkdirSync(path, { recursive: true });
    expect(() => store.mark("t:a", "A", now)).toThrow(UnderstoodError);
    expect(store.records()).toEqual([]);
    expect(store.undoable()).toEqual([]);
  });

  it("copies a damaged file aside before it writes, and does not touch the file of a newer version", () => {
    const ws = workspace();
    const path = understoodPathFor(ws.home, solutionOf(ws.model));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "{ half a fi");
    const store = UnderstoodStore.open(ws.home, solutionOf(ws.model));
    expect(store.records()).toEqual([]);
    store.mark("t:a", "A", now);
    const kept = readdirSync(dirname(path)).filter((f) => f.includes(".kept-"));
    expect(kept).toHaveLength(1);
    expect(readFileSync(`${dirname(path)}/${kept[0]}`, "utf8")).toBe("{ half a fi");

    // A foreign file, or one with an entry that is none, is copied aside as well.
    writeFileSync(path, JSON.stringify({ schema: UNDERSTOOD_SCHEMA, types: [{ id: "t:b", name: "B", at: "" }, { nonsense: true }] }));
    expect(store.records().map((r) => r.id)).toEqual(["t:b"]);
    store.mark("t:c", "C", now);
    expect(readdirSync(dirname(path)).filter((f) => f.includes(".kept-"))).toHaveLength(2);

    const newer = JSON.stringify({ schema: "codecivitas.understood/0.9", types: [{ id: "t:z", name: "Z", at: "" }] });
    writeFileSync(path, newer);
    expect(store.readOnly).toBe(true);
    expect(store.records().map((r) => r.id)).toEqual(["t:z"]);
    expect(() => store.mark("t:a", "A", now)).toThrow(UnderstoodError);
    expect(() => store.remove("t:z")).toThrow(/newer CodeCivitas/);
    expect(store.follow(() => "t:y", () => "y")).toBe(0);
    expect(readFileSync(path, "utf8")).toBe(newer);
  });

  it("refuses more marks than the limit", () => {
    const ws = workspace();
    const path = understoodPathFor(ws.home, solutionOf(ws.model));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ schema: UNDERSTOOD_SCHEMA, types: Array.from({ length: UNDERSTOOD_MAX }, (_, i) => ({ id: `t:${i}`, name: `T${i}`, at: "" })) }));
    const store = UnderstoodStore.open(ws.home, solutionOf(ws.model));
    expect(() => store.mark("t:x", "X", now)).toThrow(/At most/);
    // An existing mark can still be renewed.
    store.mark("t:1", "T1", now);
  });

  it("says nothing to the agent without a mark, and nothing it cannot tell", () => {
    const model = {
      typeName: (id: string) => (id === "t:gone" ? null : id.slice(2)),
      typeFingerprint: (id: string) => (id === "t:none" ? null : { hash: id === "t:same" ? fp(1) : fp(2), version: 2 }),
    };
    expect(understoodLines([], model, ["t:same"])).toEqual([]);
    const record = (id: string, extra: object = { hash: fp(1), version: 2 }) => ({ id, name: id.slice(2), at: "2026-11-29T10:00:00Z", ...extra });
    const records = [record("t:same"), record("t:moved"), record("t:none"), record("t:gone"), record("t:old", { hash: fp(1), version: 1 })];
    expect(judge(records, model)).toEqual({
      types: [
        { id: "t:same", at: "2026-11-29T10:00:00Z", state: "understood" },
        { id: "t:moved", at: "2026-11-29T10:00:00Z", state: "changed" },
        { id: "t:none", at: "2026-11-29T10:00:00Z", state: "unchecked", why: "no-hash-now" },
        { id: "t:old", at: "2026-11-29T10:00:00Z", state: "unchecked", why: "version" },
      ],
      missing: 1,
    });
    const text = understoodLines(records, model, ["t:moved", "t:other"]).join("\n");
    expect(text).toContain("only the user sets or takes away a mark");
    expect(text).toContain("- Selected moved: marked understood on 2026-11-29, changed since.");
    expect(text).toContain("- Selected other: not marked.");
    expect(text).toContain("- Changed since marked: moved = t:moved");
    expect(text).toContain("- Unchanged as of this analysis: same = t:same");
    expect(text).toContain("- Marked, but whether it changed cannot be told");
    expect(text).toContain("- Marks of types that are not in this analysis: 1 (kept).");
    // No score, no share of the city.
    expect(text).not.toMatch(/%| of \d/);
  });
});

describe("understood through the server", () => {
  it("marks in a browser window, says changed after a change of the code, holds again when it goes back, and survives a restart", async () => {
    const ws = workspace();
    const app = server(ws.home);
    const opened = await app.open(ws.modelPath);
    const v = await browser(opened.url);
    const first = await marks(v, () => true);
    expect(first).toMatchObject({ types: [], missing: 0, undo: [] });

    const invoice = idOf(ws.model, "Invoice");
    v.send({ type: "understood.set", id: invoice, on: true, basis: first.basis });
    const set = await marks(v, (m) => m.types.length === 1);
    expect(set.types[0]).toMatchObject({ id: invoice, state: "understood" });
    expect(set.undo).toEqual([invoice]);
    const details = await v.request({ type: "details.request", requestId: "d1", id: invoice });
    expect(details).toMatchObject({ type: "details", details: { fingerprint: `2:${ws.model.types.find((t) => t.id === invoice)!.hash}` } });

    // The code of the type changes: a new analysis.
    const before = ws.model.types.find((t) => t.id === invoice)!.hash!;
    writeModel(ws, 2, (m) => (m.types.find((t) => t.id === invoice)!.hash = fp(999)));
    const changed = await marks(v, (m) => m.types[0]?.state === "changed");
    expect(changed.basis).not.toBe(set.basis);

    // A mark sent on the analysis before is refused: nothing lands on code that came after the button was pressed.
    v.send({ type: "understood.set", id: invoice, on: true, basis: set.basis });
    expect((await v.next("error")).code).toBe("understood-outdated");
    expect(UnderstoodStore.open(ws.home, solutionOf(ws.model)).get(invoice)!.hash).toBe(before);

    // Back to the code that was understood (another branch): the mark holds again.
    v.messages.length = 0;
    writeModel(ws, 2, (m) => (m.types.find((t) => t.id === invoice)!.hash = before));
    await marks(v, (m) => m.types[0]?.state === "understood");

    // Another fingerprint version is not "changed".
    v.messages.length = 0;
    writeModel(ws, 3);
    expect((await marks(v, (m) => m.types[0]?.state !== "understood")).types[0]).toMatchObject({ state: "unchecked", why: "version" });
    writeModel(ws, null);
    expect((await marks(v, (m) => m.types[0]?.why === "no-hash-now")).types[0]!.state).toBe("unchecked");

    writeModel(ws, 2, (m) => (m.types.find((t) => t.id === invoice)!.hash = fp(999)));
    await marks(v, (m) => m.types[0]?.state === "changed");
    await app.close();

    const again = server(ws.home);
    const reopened = await again.open(ws.modelPath);
    const w = await browser(reopened.url);
    expect((await marks(w, (m) => m.types.length === 1)).types[0]).toMatchObject({ id: invoice, state: "changed" });
    expect((await again.look()).text).toContain(`- Changed since marked: Shop.Billing.Invoice = ${invoice}`);

    w.send({ type: "understood.set", id: invoice, on: false, basis: latest(w).basis });
    await marks(w, (m) => m.types.length === 0);
    w.send({ type: "understood.undo", id: invoice });
    await marks(w, (m) => m.types[0]?.state === "changed" && m.undo.length === 0);
  });

  it("follows a type moved to another namespace, which stays understood", async () => {
    const ws = workspace();
    const app = server(ws.home);
    const v = await browser((await app.open(ws.modelPath)).url);
    const { basis } = await marks(v, () => true);
    const invoice = idOf(ws.model, "Invoice");
    v.send({ type: "understood.set", id: invoice, on: true, basis });
    await marks(v, (m) => m.types.length === 1);

    const moved = invoice.replace("Shop.Billing.", "Shop.Invoicing.");
    v.messages.length = 0;
    writeModel(ws, 2, (m) => {
      const t = m.types.find((x) => x.id === invoice)!;
      t.id = moved;
      t.qualifiedName = t.qualifiedName.replace("Shop.Billing.", "Shop.Invoicing.");
      t.namespace = "Shop.Invoicing";
      for (const e of m.edges) {
        if (e.from === invoice) e.from = moved;
        if (e.to === invoice) e.to = moved;
      }
      for (const member of m.members ?? []) if (member.type === invoice) member.type = moved;
    });
    const after = await marks(v, (m) => m.types[0]?.id === moved);
    expect(after.types[0]!.state).toBe("understood");
    expect(after.missing).toBe(0);
  });

  it("lets nobody but a window in a browser set a mark", async () => {
    const ws = workspace();
    const app = server(ws.home);
    const mcp = createMcpServer(app);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await mcp.connect(serverSide);
    const client = new Client({ name: "test", version: "0" });
    await client.connect(clientSide);
    cleanup.push(() => client.close());

    // No tool offers it: not its own, not a field of a scene, a tour or a proposal.
    expect(JSON.stringify((await client.listTools()).tools)).not.toMatch(/underst(oo|an)d/i);

    const opened = (await client.callTool({ name: "codecivitas_open", arguments: { path: ws.modelPath } })).content as { text: string }[];
    const url = /Window: (\S+)/.exec(opened[0]!.text)![1]!;
    const view = await browser(url);
    const { basis } = await marks(view, () => true);
    const invoice = idOf(ws.model, "Invoice");
    const store = () => UnderstoodStore.open(ws.home, solutionOf(ws.model)).records();

    // A client of its own on the WebSocket, with the token but no origin: refused.
    const foreign = await FakeView.connect(url);
    cleanup.push(() => foreign.close());
    foreign.send({ type: "understood.set", id: invoice, on: true, basis });
    expect((await foreign.next("error")).code).toBe("understood-forbidden");
    // It does not inherit a browser by resuming its view.
    const resumed = await FakeView.connect(url, {}, {}, view.viewId);
    cleanup.push(() => resumed.close());
    resumed.send({ type: "understood.set", id: invoice, on: true, basis });
    expect((await resumed.next("error")).code).toBe("understood-forbidden");
    expect(store()).toEqual([]);
    // Another page cannot even connect.
    await expect(FakeView.connect(url, { origin: "http://evil.example" })).rejects.toThrow(/403/);

    // Fields that look like it, smuggled through the tools, change nothing.
    await client.callTool({ name: "codecivitas_show", arguments: { select: [invoice], understood: [invoice], marks: [{ at: invoice, text: "understood" }] } });
    await client.callTool({ name: "codecivitas_tour", arguments: { do: "start", title: "T", stations: [{ text: "S", scene: { select: [invoice], understood: true }, understood: true, symbols: [invoice] }] } });
    await client.callTool({ name: "codecivitas_propose", arguments: { title: "P", steps: [{ op: "note", target: invoice, kind: "keep", text: "understood" }], understood: true } });
    await client.callTool({ name: "codecivitas_look", arguments: { understood: true } });
    expect(store()).toEqual([]);
  });

  it("refuses what is no type of the model", async () => {
    const ws = workspace();
    const app = server(ws.home);
    const v = await browser((await app.open(ws.modelPath)).url);
    const { basis } = await marks(v, () => true);
    v.send({ type: "understood.set", id: "~n:p:Shop.Core|Shop.Billing", on: true, basis });
    expect((await v.next("error")).code).toBe("understood-refused");
    v.messages.length = 0;
    v.send({ type: "understood.set", id: idOf(ws.model, "Invoice"), on: "yes" as unknown as boolean, basis });
    expect((await v.next("error")).code).toBe("bad-message");
  });
});
