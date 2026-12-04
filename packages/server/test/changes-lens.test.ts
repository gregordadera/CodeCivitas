import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { decodeCity, type CityPackage, type Model, type ServerMessage } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { changesLensLook } from "../src/changes.js";
import { FakeView, shopModel, shopWorkspace } from "./fixtures.js";

const INVOICE = "t:Shop.Core|Shop.Billing.Invoice";
const BILL = "t:Shop.Core|Shop.Billing.Bill";
const STORE = "t:Shop.Core|Shop.Billing.IInvoiceStore";

async function waitFor(test: () => boolean, timeoutMs = 6000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!test()) {
    if (Date.now() > until) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** The type `from` under a new simple name; file, members and relations go with it. */
function renamed(model: Model, from: string, name: string): Model {
  const m = structuredClone(model);
  const t = m.types.find((x) => x.id === from)!;
  const project = from.slice(2, from.indexOf("|"));
  const oldKey = `${project}|${t.qualifiedName}.`;
  t.name = name;
  t.qualifiedName = t.ns === "" ? name : `${t.ns}.${name}`;
  t.id = `t:${project}|${t.qualifiedName}`;
  const newKey = `${project}|${t.qualifiedName}.`;
  for (const e of m.edges) {
    if (e.from === from) e.from = t.id;
    if (e.to === from) e.to = t.id;
  }
  for (const x of m.members ?? []) {
    if (x.type !== from) continue;
    if (x.id.startsWith(`m:${oldKey}`)) x.id = `m:${newKey}${x.id.slice(2 + oldKey.length)}`;
    x.type = t.id;
  }
  for (const x of m.types) if (x.outer === from) x.outer = t.id;
  return m;
}

const lotOf = (city: CityPackage, id: string): number[] => {
  const s = city.strings.indexOf(id);
  for (let k = 0; k < city.nodeCount; k++) if (city.idRef[k] === s) return [...city.lot.subarray(k * 4, k * 4 + 4)];
  throw new Error(`${id} is not in the city`);
};

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

async function opened() {
  const ws = shopWorkspace();
  const log: string[] = [];
  const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, ackTimeoutMs: 1500, pollMs: 30, log: (l) => log.push(l) });
  cleanup.push(() => app.close());
  const modelPath = app.modelPathFor(ws.slnPath);
  mkdirSync(dirname(modelPath), { recursive: true });
  writeFileSync(modelPath, JSON.stringify(ws.model));
  const r = await app.open(ws.slnPath);
  await waitFor(() => app.hub.modelStore !== null);
  const v = await FakeView.connect(r.url);
  cleanup.push(() => v.close());
  await v.next("city", (m) => m.city.stage === "full");
  const write = async (model: Model) => {
    const before = app.hub.modelStore;
    model.source.solution = before!.model.source.solution;
    writeFileSync(modelPath, JSON.stringify(model));
    await waitFor(() => app.hub.modelStore !== before && app.hub.modelStore?.model !== before?.model);
    return app.hub.modelStore!;
  };
  return { app, v, log, write, url: r.url };
}

type ChangesMessage = Extract<ServerMessage, { type: "changes" }>;
const changesSent = (v: FakeView, from = 0) => v.messages.slice(from).filter((m): m is ChangesMessage => m.type === "changes");

describe("the lens changes in the server", () => {
  it("says that there is nothing to compare after the first analysis, and the agent can show the lens", async () => {
    const { app, v } = await opened();
    const first = await v.next("changes");
    expect(first).toEqual({ type: "changes", changes: null });
    expect((await app.show({ lens: "changes" })).confirmed).toBe(true);
    const look = (await app.look()).text;
    expect(look).toContain("Lens: changes.");
    expect(look).toContain("The lens changes shows nothing yet: there is no earlier analysis of this model to compare with.");
  });

  it("sends a renamed type as renamed, not as new plus removed, with the city it belongs to", async () => {
    const { app, v, write } = await opened();
    const seen = v.messages.length;
    await write(renamed(shopModel(), INVOICE, "Bill"));
    await waitFor(() => changesSent(v, seen).some((m) => m.changes !== null));
    const sent = changesSent(v, seen);
    // Compared before the layout (a type ID went): no word of waiting, the changes come right after the city.
    expect(sent.every((m) => m.pending === undefined)).toBe(true);
    const index = v.messages.indexOf(sent[0]!);
    expect(v.messages.slice(seen, index).some((m) => m.type === "city")).toBe(true);
    const changes = sent.at(-1)!.changes!;
    expect(changes.types.find((t) => t.id === BILL)).toMatchObject({ kind: "renamed", from: "Shop.Billing.Invoice" });
    expect(changes.types.some((t) => t.kind === "added")).toBe(false);
    expect(changes.gone).toEqual([]);
    expect(changes.counts).toMatchObject({ renamed: 1, added: 0, removed: 0 });

    await app.show({ lens: "changes" });
    const look = (await app.look()).text;
    expect(look).toContain("The lens changes colours what changed since the previous analysis (2026-11-25 ");
    expect(look).toContain("1 renamed; the rest is dimmed.");
    expect(look).toContain(`For example: Bill = ${BILL} (renamed, was Shop.Billing.Invoice).`);
  });

  it("says that it compares when no type went, then sends the changes; a re-layout sends none and keeps them", async () => {
    const { app, v, write } = await opened();
    const seen = v.messages.length;
    const model = shopModel();
    model.types.find((t) => t.id === INVOICE)!.metrics.loc += 30;
    await write(model);
    await v.next("changes", (m) => m.pending === true);
    const done = await v.next("changes", (m) => m.changes !== null, 4000);
    expect(done.changes!.types.find((t) => t.id === INVOICE)).toMatchObject({ kind: "changed", lines: [expect.any(Number), expect.any(Number)] });
    const count = changesSent(v, seen).length;
    // A re-layout of the same analysis: the IDs stay, nothing new to send.
    const store = app.hub.modelStore!;
    app.zone([{ target: INVOICE, form: "post" }], { by: "user" });
    await waitFor(() => app.hub.modelStore !== store);
    await v.next("city", (m) => v.messages.indexOf(m) > v.messages.indexOf(done));
    expect(changesSent(v, seen)).toHaveLength(count);
    expect(app.changes!.city.types).toEqual(done.changes!.types);
    expect(changesLensLook(app.changes, (id) => id).join(" ")).toContain("1 changed");
  });

  it("names a removed type with its old lot, which the new city keeps free; a window that comes later gets it too", async () => {
    const { app, v, write, url } = await opened();
    const old = lotOf(app.hub.modelStore!.city, STORE);
    const model = shopModel();
    model.types = model.types.filter((t) => t.id !== STORE);
    model.edges = model.edges.filter((e) => e.from !== STORE && e.to !== STORE);
    const seen = v.messages.length;
    const store = await write(model);
    await waitFor(() => changesSent(v, seen).some((m) => m.changes !== null));
    const changes = changesSent(v, seen).at(-1)!.changes!;
    expect(changes.gone).toEqual([expect.objectContaining({ id: STORE, qualifiedName: "Shop.Billing.IInvoiceStore", lot: old.map((x) => Math.round(x * 10) / 10) })]);
    // The brownfield of the new city lies on that lot.
    const b = store.city.brownfields!;
    expect(b).toBeDefined();
    let found = false;
    for (let k = 0; k < b.length; k += 4) found ||= Math.abs(b[k]! - old[0]!) < 0.5 && Math.abs(b[k + 1]! - old[1]!) < 0.5;
    expect(found).toBe(true);

    const late = await FakeView.connect(url);
    cleanup.push(() => late.close());
    const message = await late.next("changes");
    expect(message.changes?.gone.map((g) => g.id)).toEqual([STORE]);
    expect(late.messages.findIndex((m) => m.type === "city")).toBeLessThan(late.messages.indexOf(message));
    expect(decodeCity((late.messages.find((m) => m.type === "city") as Extract<ServerMessage, { type: "city" }>).city).stage).toBe("full");
  });
});
