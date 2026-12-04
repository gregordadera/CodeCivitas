import { afterEach, describe, expect, it } from "vitest";
import { writeFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { BUILDING_FORMS, type ModelStatus, type ServerMessage } from "@codecivitas/core";
import { generateModel } from "@codecivitas/sample";
import { CodeCivitasServer, RELAYOUT_DELAY_MS } from "../src/app.js";
import { createMcpServer } from "../src/mcp.js";
import { CityPlanning, PLANNING_ACTIVE_MS } from "../src/planning.js";
import { ModelStore } from "../src/store.js";
import {
  aboutTokens,
  AGENT_FORM_KEYS,
  BATCH_MAX,
  BATCH_TOKENS,
  candidatesOf,
  isUncertain,
  surveyBatch,
  TOKENS_PER_ITEM,
} from "../src/survey.js";
import { ZoningStore } from "../src/zoning.js";
import { FakeView, shopModel, shopWorkspace } from "./fixtures.js";

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});

const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";
const INVOICE = "t:Shop.Core|Shop.Billing.Invoice";
const RATES = "t:Shop.Core|Shop.Tax.RateProvider<TRegion>";
const IFACE = "t:Shop.Core|Shop.Billing.IInvoiceStore";
const CONTROLLER = "t:Shop.Web|Shop.Web.Controllers.InvoiceController";
const TEST = "t:Shop.Core.Tests|Shop.Core.Tests.InvoiceServiceTests";
const BILLING = "~n:p:Shop.Core|Shop.Billing";
const TAX = "~n:p:Shop.Core|Shop.Tax";
const CONTROLLERS = "~n:p:Shop.Web|Shop.Web.Controllers";
const GENERATED = "~n:p:Shop.Web|Shop.Web.Generated";

async function connected() {
  const ws = shopWorkspace();
  const app = new CodeCivitasServer({ home: ws.home, openBrowser: false });
  const mcp = createMcpServer(app);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await mcp.connect(serverSide);
  const client = new Client({ name: "claude-code", version: "0" });
  await client.connect(clientSide);
  cleanup.push(() => app.close(), () => client.close());
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args });
    return (r.content as { text: string }[])[0]!.text;
  };
  return { ws, app, client, call };
}

/** IDs at the start of the lines of a batch. */
const idsOf = (text: string) => text.split("\n").filter((l) => /^(~n:|t:)/.test(l)).map((l) => l.slice(0, l.indexOf(": ")));

describe("survey: what an agent may plan", () => {
  it("asks for districts with siblings and for types the rules only guessed, never for facts", () => {
    const store = new ModelStore(shopModel(), null);
    const c = candidatesOf(store);
    // Shop.Web alone in its city has no sibling to take a ring among; the tests are a zone of their own.
    // A district of generated code only is not asked for, and so Shop.Web.Controllers beside it has no sibling left
    // to be ringed among; the zoning still takes a ring for it.
    expect(c.districts.map((d) => d.id)).toEqual([BILLING, TAX]);
    // Interface, enum, records, a role stated as a fact, the test project and generated code are left out.
    expect(c.types.map((t) => t.id).sort()).toEqual([SERVICE, RATES].sort());
    // A record whose guessed role says house agrees with its kind: nothing to ask.
    expect(c.types.map((t) => t.id)).not.toContain(INVOICE);
    expect(c.types.map((t) => t.id)).not.toContain(IFACE);
    expect(c.types.map((t) => t.id)).not.toContain(CONTROLLER);
    expect(c.types.map((t) => t.id)).not.toContain(TEST);
    expect(isUncertain({ form: 0, guessed: false, by: "default" }, "class")).toBe(true);
    // A name rule counts as settled for the planning (decision of the user).
    expect(isUncertain({ form: 3, guessed: true, by: "name" }, "class")).toBe(false);
    expect(isUncertain({ form: 3, guessed: true, by: "project" }, "class")).toBe(true);
    expect(isUncertain({ form: 1, guessed: false, by: "role" }, "class")).toBe(false);
    expect(isUncertain({ form: 10, guessed: false, by: "kind" }, "interface")).toBe(false);
    expect(isUncertain({ form: 5, guessed: false, by: "kind" }, "record")).toBe(false);
    expect(isUncertain({ form: 5, guessed: true, by: "role" }, "record")).toBe(false);
    expect(isUncertain({ form: 3, guessed: true, by: "role" }, "record")).toBe(true);
  });

  it("gives districts first, then types with their facts, and the forms an agent may choose", () => {
    const store = new ModelStore(shopModel(), null);
    const c = candidatesOf(store);
    const none = () => false;
    const first = surveyBatch(store, c, none);
    expect(first.part).toBe("districts");
    expect(first.ids).toEqual([BILLING, TAX]);
    expect(first.text).toContain("Siblings in city Shop.Core:");
    expect(first.text).toMatch(/~n:p:Shop\.Core\|Shop\.Billing: 5 types \(.+\); uses \.?Shop\.Tax \d+/);
    expect(first.text).toContain("core = the domain");
    const types = surveyBatch(store, c, none, { after: first.ids.at(-1) });
    expect(types.part).toBe("types");
    const line = types.text.split("\n").find((l) => l.startsWith(SERVICE))!;
    expect(line).toMatch(/^t:Shop\.Core\|Shop\.Billing\.InvoiceService: class \[office, default\]; members [^;]+; in \d+, out \d+/);
    expect(types.text).toContain("Forms: office (");
    // The agent's forms are real ones; frame, kiosk and school are facts of the kind and the test project.
    for (const k of AGENT_FORM_KEYS) expect(BUILDING_FORMS.some((f) => f.key === k)).toBe(true);
    expect([...AGENT_FORM_KEYS]).not.toContain("frame");
    expect([...AGENT_FORM_KEYS]).not.toContain("school");
    expect(types.text).toContain(`Next batch: codecivitas_survey with after "${types.ids.at(-1)}"`);
  });

  it("asks only about districts with a sibling to be placed among, under headings that say city or namespace", () => {
    // A project whose root namespace stands alone in the city beside generated code, with namespaces below it: the
    // root namespace has no sibling to be ringed among, and the city and its root namespace share a name.
    const model = shopModel();
    const service = model.types.find((t) => t.id === SERVICE)!;
    const add = (ns: string, name: string, generated = false) =>
      model.types.push({ ...service, id: `t:Shop.Core|${ns}.${name}`, ns, name, qualifiedName: `${ns}.${name}`, files: [], outer: null, generated, modifiers: [] });
    for (const [ns, name] of [["Shop.Core", "Root"], ["Shop.Core.Orders", "Order"], ["Shop.Core.Orders", "OrderLine"], ["Shop.Core.Stock", "Item"]] as const) add(ns, name);
    add("XamlGeneratedNamespace", "GeneratedInternalTypeHelper", true);
    const store = new ModelStore(model, null);
    const c = candidatesOf(store);
    const byParent = new Map<number, number>();
    for (const d of c.districts) byParent.set(d.parent, (byParent.get(d.parent) ?? 0) + 1);
    for (const [parent, n] of byParent) expect(n, `districts below ${store.city.strings[store.city.idRef[parent]!]}`).toBeGreaterThanOrEqual(2);
    const text = surveyBatch(store, c, () => false, { budget: 100_000 }).text;
    const headings = text.split("\n").filter((l) => l.startsWith("Siblings in "));
    expect(new Set(headings).size).toBe(headings.length);
    for (const h of headings) expect(h).toMatch(/^Siblings in (city .+|namespace .+|.+ \(.+\)):$/);
  });

  it("keeps a batch small at 5,000 types, moves on with the cursor and comes back for what was passed over", () => {
    const store = new ModelStore(generateModel({ types: 5_000, seed: 7 }), null);
    const c = candidatesOf(store);
    expect(c.types.length).toBeGreaterThan(1_000);
    const planned = new Set<string>();
    const seen = new Set<string>();
    let after: string | undefined;
    let batches = 0;
    let largest = 0;
    let firstPass = true;
    let previous: string[] = [];
    // An agent that plans every other item and passes over the rest: the cursor must still walk forward, and the
    // items passed over come back once the end is reached.
    for (;;) {
      const b = surveyBatch(store, c, (id) => planned.has(id), { after });
      if (b.part === "none") break;
      largest = Math.max(largest, b.text.length / 4);
      expect(b.ids.length).toBeLessThanOrEqual(BATCH_MAX);
      expect(b.ids.filter((id) => previous.includes(id))).toEqual([]);
      if (b.wrapped) firstPass = false;
      if (firstPass) for (const id of b.ids) {
        expect(seen.has(id)).toBe(false);
        seen.add(id);
      }
      b.ids.forEach((id, i) => {
        if (i % 2 === 0 || !firstPass) planned.add(id);
      });
      previous = b.ids;
      after = b.ids.at(-1);
      if (++batches > 1_000) throw new Error("the survey does not end");
    }
    expect(seen.size).toBe(c.districts.length + c.types.length);
    expect(planned.size).toBe(c.districts.length + c.types.length);
    // One line over the budget at most.
    expect(largest).toBeLessThan(BATCH_TOKENS + 200);
  });

  it("plans one district on demand", () => {
    const store = new ModelStore(generateModel({ types: 2_000, seed: 7 }), null);
    const c = candidatesOf(store);
    const target = c.districts.find((d) => d.types > 20)!;
    const end = store.city.subtreeEnd[target.node]!;
    const b = surveyBatch(store, c, () => false, { within: target.node, max: 1_000, budget: 1_000_000 });
    expect(b.ids.length).toBeGreaterThan(0);
    for (const id of b.ids) {
      const n = store.nodeOf.get(id)!;
      expect(n > target.node && n < end).toBe(true);
    }
    expect(b.text).toContain("in this district");
  });

  it("estimates 70 tokens per item and rounds the number for people", () => {
    expect(TOKENS_PER_ITEM).toBeGreaterThanOrEqual(60);
    expect(TOKENS_PER_ITEM).toBeLessThanOrEqual(80);
    expect(aboutTokens(1_346 * 70)).toBe("about 94,000 tokens");
    expect(aboutTokens(210)).toBe("about 200 tokens");
    expect(aboutTokens(10)).toBe("about 100 tokens");
  });
});

describe("zoning: keep the rule", () => {
  it("marks a type as planned without a form, excludes a form and writes once per batch", () => {
    const ws = shopWorkspace();
    const z = ZoningStore.open(ws.home, ws.model.source.solution);
    const target = { id: SERVICE, name: "Shop.Billing.InvoiceService", kind: "class" as const };
    z.set(target, { by: "agent", agent: "Codex" }, { form: "factory", reason: "works" });
    z.set(target, { by: "agent", agent: "Codex" }, { keep: true });
    expect(z.get(SERVICE)!.agent).toMatchObject({ keep: true, agent: "Codex" });
    expect(z.get(SERVICE)!.agent!.form).toBeUndefined();
    expect(() => z.set(target, { by: "agent" }, { keep: true, form: "post" })).toThrow("Give a form or keep, not both.");
    expect(() => z.set({ id: BILLING, name: "Shop.Billing", kind: "district" }, { by: "agent" }, { keep: true })).toThrow(/district has no building form/);
    // Read back from the file; a form takes the keep away.
    expect(ZoningStore.open(ws.home, ws.model.source.solution).get(SERVICE)!.agent!.keep).toBe(true);
    z.set(target, { by: "agent" }, { form: "post", reason: "sends" });
    expect(z.get(SERVICE)!.agent!.keep).toBeUndefined();
    // In a batch the file is written once, at its end.
    z.batch(() => {
      z.set({ id: RATES, name: "Shop.Tax.RateProvider<TRegion>", kind: "class" }, { by: "agent" }, { keep: true });
      expect(ZoningStore.open(ws.home, ws.model.source.solution).get(RATES)).toBeUndefined();
    });
    expect(ZoningStore.open(ws.home, ws.model.source.solution).get(RATES)!.agent!.keep).toBe(true);
  });
});

describe("planning: offer, suggestions and state", () => {
  it("counts as planning for a while after the agent's last call", () => {
    let now = 1_000;
    const planning = new CityPlanning(() => now);
    const ws = shopWorkspace();
    const store = new ModelStore(ws.model, null);
    const zoning = ZoningStore.open(ws.home, ws.model.source.solution);
    expect(planning.state(store, zoning)).toEqual({ districts: 2, openDistricts: 2, types: 2, openTypes: 2, tokens: 4 * 70, active: false });
    planning.survey(store, zoning);
    expect(planning.state(store, zoning).active).toBe(true);
    now += PLANNING_ACTIVE_MS + 1;
    expect(planning.state(store, zoning).active).toBe(false);
  });

  it("offers the planning in look and starts nothing by itself", async () => {
    const { ws, app, call } = await connected();
    await call("codecivitas_open", { path: ws.modelPath });
    const look = await call("codecivitas_look");
    expect(look).toContain("The city is not planned yet: 2 districts, 2 uncertain types, about 300 tokens. Ask the user before you start (codecivitas_survey).");
    // Offered in look only, not after other answers; nothing is written until the agent sends suggestions.
    const v = await FakeView.connect(app.url);
    cleanup.push(() => v.close());
    expect(await call("codecivitas_show", { select: ["Shop.Billing.Invoice"] })).not.toContain("planned");
    expect(app.zoning!.size).toBe(0);
    const status = v.messages.filter((m): m is ServerMessage & { type: "model.status" } => m.type === "model.status").at(-1)!.status as ModelStatus;
    expect(status.planning).toEqual({ districts: 2, openDistricts: 2, types: 2, openTypes: 2, tokens: 280, active: false });

    // After the first survey look says only the numbers; when all is planned, nothing.
    await call("codecivitas_survey");
    expect(await call("codecivitas_look")).toContain("Planning: 2 districts and 2 uncertain types open (about 300 tokens); codecivitas_survey continues.");
    const answer = await call("codecivitas_zone", {
      plans: [
        { id: BILLING, ring: "core", reason: "invoices are the domain" },
        { id: TAX, ring: "middle", reason: "tax rules" },
        { id: CONTROLLERS, ring: "edge", reason: "takes requests" },
        { id: GENERATED, ring: "edge", reason: "generated" },
        { id: SERVICE, form: "factory", place: "square", reason: "issues every invoice" },
        { id: INVOICE, keep: true },
        { id: RATES, form: "power", reason: "supplies the rates" },
      ],
    });
    expect(answer).toContain("Taken 7 of 7.");
    // keep only confirms the rules: counted apart from suggestions.
    expect(await call("codecivitas_look")).toContain("6 suggested by an agent, 1 kept by an agent as the rules have them");
    expect(answer).toContain("Nothing open: the city is planned.");
    expect(await call("codecivitas_look")).not.toMatch(/not planned|Planning:/);
    expect(app.hub.status.planning).toMatchObject({ openDistricts: 0, openTypes: 0, active: false });
    expect(await call("codecivitas_survey")).toBe("Nothing open: every district and uncertain type is planned.");
  });

  it("never writes over the user, takes IDs only and refuses facts, item by item", async () => {
    const { ws, app, call } = await connected();
    await call("codecivitas_open", { path: ws.modelPath });
    app.zone([{ target: SERVICE, form: "post", reason: "mine" }], { by: "user" });
    const answer = await call("codecivitas_zone", {
      plans: [
        { id: SERVICE, form: "factory", reason: "does the work" },
        { id: "Shop.Web", ring: "edge", reason: "a namespace named like its project" },
        { id: "InvoiceService", form: "factory", reason: "by name" },
        { id: IFACE, form: "warehouse", reason: "stores invoices" },
        { id: CONTROLLER, form: "customs", reason: "talks outside" },
        { id: TEST, form: "factory", reason: "x" },
        { id: RATES, form: "bank", reason: "x" },
        { id: RATES, form: "power" },
        { id: TAX, form: "power", reason: "x" },
        { id: INVOICE, ring: "core", reason: "x" },
        { id: BILLING, ring: "core", reason: "the domain" },
      ],
    });
    expect(answer).toContain("Taken 1 of 11.");
    expect(answer).toContain(`${SERVICE}: the user chose a post office; that stays.`);
    expect(answer).toContain("Shop.Web: that is a name, not an ID; use the ID from codecivitas_survey.");
    expect(answer).toContain("InvoiceService: that is a name, not an ID");
    expect(answer).toContain(`${IFACE}: IInvoiceStore is an interface; its form stays a framework.`);
    expect(answer).toContain(`${CONTROLLER}: the model states its role (Controller); its form stays a town hall.`);
    expect(answer).toContain(`${TEST}: InvoiceServiceTests is in a test project; its form stays a school.`);
    expect(answer).toContain(`${RATES}: unknown form "bank"`);
    expect(answer).toContain(`${RATES}: give a short reason`);
    expect(answer).toContain(`${TAX}: a district takes a ring`);
    expect(answer).toContain(`${INVOICE}: a type takes a form and a place, not a ring.`);
    const service = app.zoning!.get(SERVICE)!;
    expect(service.user).toMatchObject({ form: "post", reason: "mine" });
    expect(service.agent).toBeUndefined();
    expect(app.zoning!.get(BILLING)!.agent).toMatchObject({ ring: "core", agent: "Claude", reason: "the domain" });
    expect(app.zoning!.list().map((e) => e.target).sort()).toEqual([BILLING, SERVICE].sort());

    // A place beside a form the user holds: the place is taken, the form is not.
    const part = await call("codecivitas_zone", { plans: [{ id: SERVICE, form: "factory", place: "square", reason: "central" }] });
    expect(part).toContain(`${SERVICE}: taken in part; the user chose a post office; that stays.`);
    expect(app.zoning!.get(SERVICE)!.agent).toMatchObject({ place: "square" });
    expect(app.zoning!.get(SERVICE)!.agent!.form).toBeUndefined();
  });

  it("keeps the rule without changing the city, and the layout waits for a pause in the suggestions", async () => {
    const { ws, app, call } = await connected();
    await call("codecivitas_open", { path: ws.modelPath });
    const v = await FakeView.connect(app.url);
    cleanup.push(() => v.close());
    const before = app.hub.modelStore!;
    const cities = () => v.messages.filter((m) => m.type === "city").length;
    const n0 = cities();
    await call("codecivitas_zone", { plans: [{ id: INVOICE, keep: true }] });
    await call("codecivitas_zone", { plans: [{ id: RATES, keep: true }] });
    await call("codecivitas_zone", { plans: [{ id: SERVICE, keep: true, reason: "an office is right" }] });
    // Answered before the layout; three calls close together cost one layout.
    expect(app.hub.modelStore).toBe(before);
    await new Promise((r) => setTimeout(r, RELAYOUT_DELAY_MS + 200));
    expect(app.hub.modelStore).not.toBe(before);
    expect(cities() - n0).toBe(1);
    const after = app.hub.modelStore!;
    expect(Array.from(after.city.form!)).toEqual(Array.from(before.city.form!));
    expect(app.zoning!.get(SERVICE)!.agent).toMatchObject({ keep: true, reason: "an office is right" });
    expect(app.hub.status.planning).toMatchObject({ openTypes: 0 });
    // A keep of the agent, read back from the file.
    expect(ZoningStore.open(ws.home, ws.model.source.solution).get(INVOICE)!.agent!.keep).toBe(true);
  });

  it("counts new types after a new analysis and says so in look", async () => {
    const { ws, app, call } = await connected();
    await call("codecivitas_open", { path: ws.modelPath });
    let after: string | undefined;
    for (let i = 0; i < 5; i++) {
      const batch = await call("codecivitas_survey", after ? { after } : {});
      if (batch.startsWith("Nothing open")) break;
      const ids = idsOf(batch);
      await call("codecivitas_zone", { plans: ids.map((id) => (id.startsWith("~") ? { id, ring: "middle", reason: "x" } : { id, keep: true })) });
      after = ids.at(-1);
    }
    app.flushRelayout();
    expect(await call("codecivitas_look")).not.toContain("Planning");
    // The next analysis brings a new type that the rules leave at the office.
    const model = shopModel();
    model.source.solution = ws.model.source.solution;
    const extra = { ...model.types.find((t) => t.id === RATES)!, id: "t:Shop.Core|Shop.Tax.Ledger", name: "Ledger", qualifiedName: "Shop.Tax.Ledger" };
    model.types.push(extra);
    writeFileSync(ws.modelPath, JSON.stringify(model));
    await call("codecivitas_open", { path: ws.modelPath });
    expect(await call("codecivitas_look")).toContain(
      "Planning: 1 more open than when you last planned (a new analysis, or the user set some back); now 1 uncertain type, about 100 tokens. Ask the user before you plan them (codecivitas_survey).",
    );
    expect(await call("codecivitas_survey")).toContain("t:Shop.Core|Shop.Tax.Ledger: class [office, default]");
  });

  it("refuses a survey of something that is not a district", async () => {
    const { ws, call } = await connected();
    await call("codecivitas_open", { path: ws.modelPath });
    expect(await call("codecivitas_survey", { district: "Shop.Billing" })).toContain('"Shop.Billing" is not a district ID.');
    const inside = await call("codecivitas_survey", { district: BILLING });
    expect(idsOf(inside)).toEqual([SERVICE]);
  });
});
