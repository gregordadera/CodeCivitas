/**
 * The whole way of a proposal through the server: a draft from the window, the user's order, the agent reading
 * it with look, a new analysis, and the acceptance the window and look show. And the agent's own proposal, which is a
 * draft and nothing more.
 */
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  namespaceId,
  NodeKind,
  type Model,
  type PreviewLot,
  type ProposalEntry,
  type ServerMessage,
} from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { createMcpServer } from "../src/mcp.js";
import { layoutLots } from "../src/proposal-lots.js";
import { FakeView, shopWorkspace } from "./fixtures.js";
import { copyType, renameType } from "./proposal-helpers.js";

const INVOICE = "t:Shop.Core|Shop.Billing.Invoice";
const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";
const RATES = "t:Shop.Core|Shop.Tax.RateProvider<TRegion>";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

async function waitFor(test: () => boolean, timeoutMs = 6000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!test()) {
    if (Date.now() > until) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 20));
  }
}

const textOf = (r: Awaited<ReturnType<Client["callTool"]>>) => (r.content as { type: string; text: string }[])[0]!.text;

/** The shop opened from its .sln, one window, and the agent over MCP; `write` puts a new analysis in place. */
async function opened(ws = shopWorkspace()) {
  const log: string[] = [];
  const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, ackTimeoutMs: 1500, pollMs: 30, log: (l) => log.push(l) });
  cleanup.push(() => app.close());
  const modelPath = app.modelPathFor(ws.slnPath);
  mkdirSync(dirname(modelPath), { recursive: true });
  const r = await app.open(ws.slnPath);
  await waitFor(() => app.hub.modelStore !== null);
  const v = await FakeView.connect(r.url);
  cleanup.push(() => v.close());
  await v.next("city", (m) => m.city.stage === "full");
  const mcp = createMcpServer(app);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await mcp.connect(serverSide);
  const client = new Client({ name: "claude-code", version: "0" });
  await client.connect(clientSide);
  cleanup.push(() => client.close());
  const call = async (name: string, args: Record<string, unknown> = {}) => textOf(await client.callTool({ name, arguments: args }));
  const write = async (model: Model) => {
    const before = app.hub.modelStore;
    writeFileSync(modelPath, JSON.stringify(model));
    await waitFor(() => app.hub.modelStore !== before && app.hub.modelStore?.model !== before?.model);
    return app.hub.modelStore!;
  };
  let n = 0;
  const ask = async (m: Record<string, unknown> & { type: string }) => v.request({ ...m, requestId: `p${++n}` } as never);
  return { ws, app, v, log, call, write, ask, modelPath };
}

/** Writes the shop's model file before the server opens it, as an earlier export would have. */
function withModelFile(ws: ReturnType<typeof shopWorkspace>, app: CodeCivitasServer): string {
  const path = app.modelPathFor(ws.slnPath);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(ws.model));
  return path;
}

async function shopOpened() {
  const ws = shopWorkspace();
  // The model file lies where the server expects it before the server starts.
  withModelFile(ws, new CodeCivitasServer({ home: ws.home, openBrowser: false }));
  return opened(ws);
}

const entryOf = (m: ServerMessage, id: number): ProposalEntry => {
  if (m.type !== "proposals") throw new Error(`expected proposals, got ${m.type}: ${JSON.stringify(m)}`);
  const e = m.proposals.find((p) => p.id === id);
  if (!e) throw new Error(`no proposal ${id}`);
  return e;
};

const renameInvoice = { title: "Rename Invoice", steps: [{ op: "rename", target: INVOICE, name: "Bill" }] };

describe("a proposal through the server", () => {
  it("goes from the window's draft to the order, the agent's look, a new analysis and an acceptance as planned", async () => {
    const { app, v, call, write, ask, log } = await shopOpened();
    const shop = app.hub.modelStore!.model;

    // A draft of the user: checked and previewed by the server, the answer carries its id.
    const created = await ask({ type: "proposal.create", proposal: renameInvoice });
    expect(created).toMatchObject({ type: "proposals", requestId: "p1", id: 1 });
    const draft = entryOf(created, 1);
    expect(draft).toMatchObject({ state: "draft", origin: "user", title: "Rename Invoice", current: true, steps: [{ op: "rename", name: "Bill" }] });
    expect(draft.preview[0]).toMatchObject({ op: "rename", newName: "Bill", target: INVOICE });
    expect(draft.summary).toMatch(/^Rename Invoice: 1 step; \d+ places? renamed\.$/);

    // The agent sees the draft, but there is nothing to do yet.
    expect(await call("codecivitas_look")).toContain('Proposals not ordered yet (1): 1 "Rename Invoice" (1 step, from the user). Only the user orders them.');
    expect(await call("codecivitas_show", { select: [INVOICE] })).not.toContain("proposal order");

    // The user's click.
    const ordered = entryOf(await ask({ type: "proposal.order", id: 1 }), 1);
    expect(ordered).toMatchObject({ state: "ordered", order: { read: false, sent: 1 } });
    // Every other tool result points to look until the agent has read it.
    expect(await call("codecivitas_show", { select: [INVOICE] })).toContain("\n1 proposal order from the user: call codecivitas_look.");
    const look = await call("codecivitas_look");
    expect(look).toContain("Proposal orders from the user (1).");
    expect(look).toContain('Rename "Shop.Billing.Invoice" to "Bill"');
    expect(look).toContain("codecivitas/proposal-1");
    await v.next("proposals", (m) => m.proposals.some((p) => p.id === 1 && p.order?.read === true));
    expect(await call("codecivitas_show", { select: [INVOICE] })).not.toContain("proposal order");
    expect(await call("codecivitas_look")).toContain('Proposal 1 "Rename Invoice" (1 step): read, waiting for the next analysis.');

    // The agent renames the type; the next analysis comes. look waits for the acceptance and names it.
    const after = renameType(shop, "Shop.Billing.Invoice", "Bill");
    after.source.analyzedAt = new Date(Date.now() + 1000).toISOString();
    await write(after);
    const next = await call("codecivitas_look");
    expect(next).toContain('Last acceptance, proposal 1 "Rename Invoice": As planned: 1 of 1 step. Nothing changed outside this order. No new cycles.');
    expect(next).not.toContain("Proposal orders from the user");
    // The order was made from the previous analysis: the comparison of the two analyses served it, no snapshot was read.
    expect(app.lastAcceptance).toMatchObject({ judged: 1, reused: 1, missing: 0 });
    expect(log.some((l) => /^accepted 1 proposal order in \d+ ms \(comparison of the previous analysis reused\)$/.test(l))).toBe(true);
    const accepted = await v.next("proposals", (m) => m.proposals.some((p) => p.id === 1 && p.state === "accepted"));
    expect(entryOf(accepted, 1).acceptance).toMatchObject({ verdict: "asPlanned", sentences: ["As planned: 1 of 1 step.", "Nothing changed outside this order.", "No new cycles."] });
  });

  it("judges a copy beside the old type as copied, not as a rename", async () => {
    const { app, v, call, write, ask } = await shopOpened();
    const shop = app.hub.modelStore!.model;
    await ask({ type: "proposal.create", proposal: renameInvoice });
    await ask({ type: "proposal.order", id: 1 });
    await call("codecivitas_look");
    // No type ID went: the server compares a second after the load, and the acceptance takes that comparison.
    const after = copyType(shop, "Shop.Billing.Invoice", "Bill");
    after.source.analyzedAt = new Date(Date.now() + 1000).toISOString();
    await write(after);
    const m = await v.next("proposals", (x) => x.proposals.some((p) => p.id === 1 && p.state === "deviates"), 5000);
    const e = entryOf(m, 1);
    expect(e.acceptance!.verdict).toBe("deviates");
    expect(e.acceptance!.sentences.join(" ")).toContain('Step 1: "Invoice" is still there; a new type "Bill" was added beside it.');
    expect(app.lastAcceptance).toMatchObject({ judged: 1, reused: 1 });
    // The agent hears of the deviation in look, with the order again for it to finish.
    // The agent had read the order: every other tool result says so until look has given the acceptance.
    expect(await call("codecivitas_show", { select: [INVOICE] })).toContain("\nProposal 1 deviates from the plan in the last analysis: call codecivitas_look.");
    expect(await call("codecivitas_look", { search: "Bill" })).not.toContain("deviates");
    expect(await call("codecivitas_show", { select: [INVOICE] })).toContain("Proposal 1 deviates");
    const look = await call("codecivitas_look");
    expect(look).toContain('Proposal 1 "Rename Invoice" deviates from the plan in the last analysis:');
    expect(await call("codecivitas_show", { select: [INVOICE] })).not.toContain("deviates");
  });

  it("gives a rename found only by the plan of the acceptance the lot of the old type back", async () => {
    const { app, call, write, ask, log } = await shopOpened();
    const shop = app.hub.modelStore!.model;
    const lotOf = (id: string) => {
      const s = app.hub.modelStore!;
      const i = s.nodeOf.get(id)!;
      return Array.from(s.city.lot.subarray(i * 4, i * 4 + 4));
    };
    const old = lotOf(RATES);
    await ask({ type: "proposal.create", proposal: { title: "Rename rates", steps: [{ op: "rename", target: RATES, name: "RateTable<TRegion>" }] } });
    await ask({ type: "proposal.order", id: 1 });
    await call("codecivitas_look");
    // Renamed into a new file and no longer used: the comparison has no evidence, only the plan of the order has.
    let after = renameType(shop, "Shop.Tax.RateProvider<TRegion>", "RateTable<TRegion>");
    after = { ...after, edges: after.edges.filter((e) => !e.to.includes("RateTable")) };
    after.source.analyzedAt = new Date(Date.now() + 1000).toISOString();
    const store = await write(after);
    const renamed = store.model.types.find((t) => t.name === "RateTable<TRegion>")!.id;
    expect(app.changes?.comparison.types.removed.map((t) => t.id)).toEqual([RATES]);
    // The user drags the new building away before the acceptance (the layout may also have put it elsewhere).
    const free = (await ask({ type: "lots.free", id: renamed })) as Extract<ServerMessage, { type: "lots" }>;
    const target = free.free.lots.find((l) => l.x !== old[0] || l.z !== old[1])!;
    await ask({ type: "lots.move", id: renamed, x: target.x, z: target.z });
    await waitFor(() => !app.flushRelayout() && app.hub.status.state === "ready" && lotOf(renamed)[0] === target.x && lotOf(renamed)[1] === target.z);
    const relaid = app.hub.modelStore;
    await app.acceptanceSettled();
    expect(app.hub.proposals!.get(1)!.acceptance).toMatchObject({ verdict: "asPlanned", hints: [{ before: RATES, after: renamed }] });
    // The plan follows the pair of the acceptance: the building stands on the lot of the old type again.
    await waitFor(() => !app.flushRelayout() && app.hub.status.state === "ready" && app.hub.modelStore !== relaid);
    expect(lotOf(renamed)).toEqual(old);
    expect(log).toContain("1 type takes the lot of the old type back, by the plan of the acceptance");
    expect(app.hub.modelStore!.model).toBe(store.model);
  });

  it("accepts on the first load after a restart when the model file is newer than the order, and only then", async () => {
    const ws = shopWorkspace();
    const first = await (async () => {
      const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, pollMs: 30 });
      const path = withModelFile(ws, app);
      // An old file: the order comes after it.
      utimesSync(path, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
      await app.open(ws.slnPath);
      await waitFor(() => app.hub.modelStore !== null);
      const p = app.hub.proposals!.create({ schema: "codecivitas.proposal/0.1", ...renameInvoice }, app.hub.modelStore!.model, { by: "user" });
      await app.hub.proposals!.order(p.id, app.hub.modelStore!.model);
      const model = app.hub.modelStore!.model;
      await app.close();
      return { path, model };
    })();

    // The same file again: nothing to accept.
    {
      const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, pollMs: 30 });
      await app.open(ws.slnPath);
      await waitFor(() => app.hub.modelStore !== null);
      await app.acceptanceSettled();
      expect(app.lastAcceptance).toBeNull();
      expect(app.hub.proposals!.get(1)!.state).toBe("ordered");
      await app.close();
    }

    // The agent renamed the type while no server ran: the first load judges it, from the snapshot.
    const after = renameType(first.model, "Shop.Billing.Invoice", "Bill");
    writeFileSync(first.path, JSON.stringify(after));
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, pollMs: 30 });
    cleanup.push(() => app.close());
    await app.open(ws.slnPath);
    await waitFor(() => app.hub.modelStore !== null);
    await app.acceptanceSettled();
    expect(app.lastAcceptance).toMatchObject({ judged: 1, reused: 0, missing: 0 });
    expect(app.hub.proposals!.get(1)).toMatchObject({ state: "accepted", acceptance: { verdict: "asPlanned" } });
  });

  it("does not accept on a re-layout of the same model", async () => {
    const { app, ask, call } = await shopOpened();
    await ask({ type: "proposal.create", proposal: renameInvoice });
    await ask({ type: "proposal.order", id: 1 });
    // A change of the zoning lays the city out again from the model in memory (relaid): no new analysis.
    app.zone([{ target: SERVICE, form: "post" }], { by: "user" });
    await waitFor(() => !app.flushRelayout() && app.hub.status.state === "ready");
    await call("codecivitas_look");
    expect(app.lastAcceptance).toBeNull();
    expect(app.hub.proposals!.get(1)!.state).toBe("ordered");
  });

  it("refuses bad proposals with the requestId, withdraws, removes and previews again", async () => {
    const { ask, write, app, v } = await shopOpened();
    const bad = await ask({ type: "proposal.create", proposal: { title: "Nothing", steps: [{ op: "rename", target: "NoSuchType", name: "X" }] } });
    expect(bad).toMatchObject({ type: "error", requestId: "p1", code: "bad-proposal" });
    expect((bad as { message: string }).message).toContain("The proposal cannot be used");
    expect(await ask({ type: "proposal.order", id: 7 })).toMatchObject({ type: "error", requestId: "p2", code: "bad-proposal", message: "There is no proposal 7." });

    expect(entryOf(await ask({ type: "proposal.create", proposal: renameInvoice }), 1).current).toBe(true);
    // A new analysis: the preview is no longer current, until the window asks to preview it again.
    const after = structuredClone(app.hub.modelStore!.model);
    after.source.analyzedAt = new Date(Date.now() + 1000).toISOString();
    await write(after);
    expect(entryOf(await v.next("proposals", (m) => m.proposals.some((p) => !p.current)), 1).current).toBe(false);
    const stale = await ask({ type: "proposal.refresh" });
    expect(entryOf(stale, 1).current).toBe(true);
    expect(entryOf(await ask({ type: "proposal.withdraw", id: 1 }), 1).state).toBe("withdrawn");
    expect(await ask({ type: "proposal.withdraw", id: 1 })).toMatchObject({ type: "error", code: "bad-proposal" });
    const removed = await ask({ type: "proposal.remove", id: 1 });
    expect(removed).toMatchObject({ type: "proposals", proposals: [] });
  });

  it("marks a draft whose target went as no longer fitting, and as current once previewed again", async () => {
    const { app, ask, write } = await shopOpened();
    await ask({ type: "proposal.create", proposal: renameInvoice });
    const after = renameType(app.hub.modelStore!.model, "Shop.Billing.Invoice", "Receipt");
    after.source.analyzedAt = new Date(Date.now() + 1000).toISOString();
    await write(after);
    const again = entryOf(await ask({ type: "proposal.refresh" }), 1);
    expect(again.stale?.[0]).toContain("Shop.Billing.Invoice");
    expect(again.current).toBe(true);
    expect(await ask({ type: "proposal.order", id: 1 })).toMatchObject({ type: "error", code: "bad-proposal" });
  });

  it("offers a proposal where the build mode refuses a swap across a district border", async () => {
    const { ask } = await shopOpened();
    const refused = await ask({ type: "lots.swap", a: SERVICE, b: RATES });
    expect(refused).toMatchObject({ type: "error", code: "other-district" });
    expect((refused as { message: string }).message).toContain("a proposal for your agent");
    // What the window then sends: a move into the district of the other building.
    const m = await ask({ type: "proposal.create", proposal: { title: "Move InvoiceService to Shop.Tax", steps: [{ op: "move", target: SERVICE, to: "Shop.Tax" }] } });
    const e = entryOf(m, 1);
    expect(e).toMatchObject({ state: "draft", origin: "user", preview: [{ op: "move", toNamespace: "Shop.Tax", estimate: true }] });
  });
});

describe("the agent's proposals (codecivitas_propose)", () => {
  it("makes a draft suggested by the agent, with the preview in sentences, and never an order", async () => {
    const { app, v, call } = await shopOpened();
    const text = await call("codecivitas_propose", {
      title: "Rename Invoice",
      reason: "Bill is the word of the business.",
      steps: [{ op: "rename", target: "Shop.Billing.Invoice", name: "Bill" }],
      // Not in the schema: an agent that tries to order gets a draft all the same.
      order: true,
      origin: "user",
      state: "ordered",
    });
    expect(text.split("\n")[0]).toMatch(/^Proposal 1: Rename Invoice: 1 step; \d+ places? renamed\.$/);
    expect(text).toContain("1. Renaming Invoice to Bill changes");
    expect(text).toContain("The user decides in the window whether to order it.");
    const stored = app.hub.proposals!.get(1)!;
    expect(stored).toMatchObject({ state: "draft", agent: "Claude", proposal: { origin: "agent", reason: "Bill is the word of the business." } });
    expect(stored.order).toBeUndefined();
    const m = await v.next("proposals", (x) => x.proposals.length === 1);
    expect(entryOf(m, 1)).toMatchObject({ origin: "agent", agent: "Claude", state: "draft" });
    expect(await call("codecivitas_look")).toContain('Proposals not ordered yet (1): 1 "Rename Invoice" (1 step, suggested by Claude, yours). Only the user orders them.');
    // A second call with the same steps replaces the draft instead of adding one.
    await call("codecivitas_propose", { title: "Rename Invoice again", steps: [{ op: "rename", target: "Shop.Billing.Invoice", name: "Bill" }] });
    expect(app.hub.proposals!.list().map((p) => p.id)).toEqual([2]);
  });

  it("takes a member as target, and places a move of a type on the city plan (lot for the ghost)", async () => {
    const { app, call } = await shopOpened();
    const moved = await call("codecivitas_propose", { title: "Tax types to Tax", steps: [{ op: "move", target: "Shop.Billing.InvoiceService", to: "Shop.Tax" }] });
    expect(moved).toMatch(/^Proposal 1: /);
    const lot = (app.hub.proposals!.get(1)!.preview.steps[0] as { lot?: { w: number } }).lot;
    expect(lot?.w).toBeGreaterThan(0);
    const member = app.hub.modelStore!.model.members?.find((m) => m.type === SERVICE);
    if (member) {
      const text = await call("codecivitas_propose", { title: "Drop one", steps: [{ op: "remove", target: member.id }] });
      expect(text).toMatch(/^Proposal 2: Drop one: 1 step; frees /);
    }
  });

  it("takes a split, and previews it as the same split through app.propose (/propose of the simulator)", async () => {
    const { app, call } = await shopOpened();
    const members = (app.hub.modelStore!.model.members ?? []).filter((m) => m.type === SERVICE).map((m) => m.name);
    expect(members.length).toBeGreaterThanOrEqual(2);
    const split = { op: "split", target: "Shop.Billing.InvoiceService", into: [{ name: "InvoiceIssuer", members: [members[0]!] }, { name: "InvoiceExporter", members: [members[1]!] }] };
    const text = await call("codecivitas_propose", { title: "Split the service", steps: [split] });
    expect(text).toMatch(/^Proposal 1: /);
    const viaTool = app.hub.proposals!.get(1)!;
    expect(viaTool.proposal.steps).toEqual([split]);
    expect(viaTool.preview.steps[0]).toMatchObject({ op: "split", parts: [{ name: "InvoiceIssuer" }, { name: "InvoiceExporter" }] });
    // The same split by the harness: the same proposal and the same preview (the draft replaces the first one).
    expect(app.propose({ title: "Split the service", steps: [split] }).ok).toBe(true);
    const viaHarness = app.hub.proposals!.list().find((p) => p.id !== 1)!;
    expect(viaHarness.proposal).toEqual(viaTool.proposal);
    expect(viaHarness.preview).toEqual(viaTool.preview);
    // A member named twice is refused with a reason.
    const twice = await call("codecivitas_propose", { title: "Twice", steps: [{ ...split, into: [{ name: "A", members: [members[0]!] }, { name: "B", members: [members[0]!] }] }] });
    expect(twice).toContain("The proposal cannot be used");
  });

  it("sends the preview at once and the lots of the layout after the steps a moment later, again after a swap", async () => {
    const { app, v, ask } = await shopOpened();
    const m = await ask({ type: "proposal.create", proposal: { title: "Service to Tax", steps: [{ op: "move", target: SERVICE, to: "Shop.Tax" }] } });
    const first = entryOf(m, 1);
    expect(first.placing).toBe(true);
    const lotIn = (e: ProposalEntry) => (e.preview[0] as { lot?: { x: number; z: number; settled?: true } }).lot;
    expect(lotIn(first)?.settled).toBeUndefined();
    const settled = await v.next("proposals", (x) => x.proposals.some((e) => e.id === 1 && !e.placing && lotIn(e)?.settled === true));
    const lot = lotIn(entryOf(settled, 1))!;
    // The lot of the layout after the steps with the server's plan: where the next analysis puts the building.
    const store = app.hub.modelStore!;
    const preview = app.hub.proposals!.get(1)!.preview;
    const here = layoutLots(preview, store.model, store.plan, [{ id: SERVICE, district: namespaceId("p:Shop.Core", "Shop.Tax") }], { zoning: store.zoning?.layout ?? null });
    expect(lot).toMatchObject({ x: here.lots[0]!.x, z: here.lots[0]!.z, settled: true });
    // A swap in the build mode lays the city out again: the lots follow the new plan.
    const city = store.city;
    const buildings: { id: string; parent: number; w: number }[] = [];
    for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.Building) buildings.push({ id: city.strings[city.idRef[i]!]!, parent: city.parent[i]!, w: city.lot[i * 4 + 2]! });
    const a = buildings.find((x) => buildings.some((y) => y !== x && y.parent === x.parent && y.w === x.w))!;
    const b = buildings.find((y) => y !== a && y.parent === a.parent && y.w === a.w)!;
    const settledBefore = app.hub.proposals!.lastSettle;
    expect(settledBefore?.id).toBe(1);
    const relaid = await ask({ type: "lots.swap", a: a.id, b: b.id });
    expect(relaid.type).toBe("zoning");
    await waitFor(() => app.hub.modelStore !== store);
    await app.hub.proposals!.placed();
    // Laid out once more, on the new plan.
    expect(app.hub.proposals!.lastSettle).not.toBe(settledBefore);
    expect(app.hub.proposals!.isPlacing(1)).toBe(false);
    const again = app.hub.modelStore!;
    const there = layoutLots(preview, again.model, again.plan, [{ id: SERVICE, district: namespaceId("p:Shop.Core", "Shop.Tax") }], { zoning: again.zoning?.layout ?? null });
    expect((app.hub.proposals!.get(1)!.preview.steps[0] as { lot?: PreviewLot }).lot).toMatchObject({ x: there.lots[0]!.x, z: there.lots[0]!.z, settled: true });
  });

  it("has no way to order in its schema, and says why a proposal is refused", async () => {
    const { call } = await shopOpened();
    const ws = shopWorkspace();
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false });
    cleanup.push(() => app.close());
    const mcp = createMcpServer(app);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await mcp.connect(serverSide);
    const client = new Client({ name: "t", version: "0" });
    await client.connect(clientSide);
    cleanup.push(() => client.close());
    const { tools } = await client.listTools();
    const propose = tools.find((t) => t.name === "codecivitas_propose")!;
    const top = Object.keys(propose.inputSchema.properties ?? {});
    expect(top.sort()).toEqual(["reason", "steps", "title"]);
    const step = (propose.inputSchema.properties as Record<string, { items: { properties: Record<string, unknown> } }>).steps.items.properties;
    expect(Object.keys(step).sort()).toEqual(["into", "kind", "name", "op", "project", "target", "text", "to"]);
    expect(JSON.stringify(propose.inputSchema)).not.toMatch(/order|origin|state|"id"/i);

    const refused = await call("codecivitas_propose", { title: "Nothing", steps: [{ op: "rename", target: "NoSuchType", name: "X" }] });
    expect(refused).toContain("The proposal cannot be used");
  });
});
