import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  BuildingForm,
  buildCity,
  decodeCity,
  encodeCity,
  Trait,
  type CityPackage,
  type Model,
  type TypeDetails,
} from "@codecivitas/core";
import { generateModel, PRESETS } from "@codecivitas/sample";
import { CodeCivitasServer } from "../src/app.js";
import { ModelStore } from "../src/store.js";
import { simpleName, ZoningError, zoningPathFor, zoningSnapshot, ZoningStore, type ZoningType } from "../src/zoning.js";
import { zoningLook } from "../src/zoning-look.js";
import { FakeView, shopWorkspace } from "./fixtures.js";

const at = (n: number) => new Date(Date.UTC(2026, 10, 26, 10, n));
const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";
const CONTROLLER = "t:Shop.Web|Shop.Web.Controllers.InvoiceController";
const STORE_IFACE = "t:Shop.Core|Shop.Billing.IInvoiceStore";
const RATES = "t:Shop.Core|Shop.Tax.RateProvider<TRegion>";

describe("zoning store", () => {
  it("keeps the zoning per solution under the home, and the agent never overwrites the user", () => {
    const ws = shopWorkspace();
    const z = ZoningStore.open(ws.home, ws.model.source.solution);
    expect(z.path).toBe(zoningPathFor(ws.home, ws.model.source.solution));
    expect(z.path.startsWith(join(ws.home, "zoning"))).toBe(true);
    const target = { id: SERVICE, name: "Shop.Billing.InvoiceService", kind: "class" as const };
    z.set(target, { by: "user" }, { form: "post", reason: "  sends   the\ninvoices " }, at(1));
    const w = z.set(target, { by: "agent", agent: "Claude" }, { form: "factory", place: "square", reason: "issues every invoice" }, at(2));
    expect(w.heldByUser).toEqual(["form"]);
    expect(w.entry).toEqual({
      target: SERVICE,
      name: "Shop.Billing.InvoiceService",
      kind: "class",
      user: { form: "post", reason: "sends the invoices", at: at(1).toISOString() },
      agent: { form: "factory", place: "square", reason: "issues every invoice", agent: "Claude", at: at(2).toISOString() },
    });
    // Per field the user wins; the agent's place counts, the user chose none.
    const snap = zoningSnapshot(z, [])!;
    expect(snap.layout.types!.get(SERVICE)).toEqual({ user: BuildingForm.Post, agent: BuildingForm.Factory, place: "square" });
    expect(snap.details(SERVICE, "post")).toEqual({
      form: { by: "user", reason: "sends the invoices", at: at(1).toISOString(), value: "post" },
      place: { by: "agent", agent: "Claude", reason: "issues every invoice", at: at(2).toISOString(), value: "square" },
    });
    expect(snap.details(SERVICE, "office")!.form!.overruled).toBe(true);

    // It outlives the server; a broken entry in the file is left out.
    const file = JSON.parse(readFileSync(z.path, "utf8"));
    expect(file.schema).toBe("codecivitas.zoning/0.1");
    file.entries.push({ target: "t:x", name: "X", kind: "class", user: { form: "bank" } }, { target: "~n:p:A|A", name: "A", kind: "district", agent: { ring: "core", at: "" } });
    writeFileSync(z.path, JSON.stringify(file));
    const again = ZoningStore.open(ws.home, ws.model.source.solution);
    expect(again.list().map((e) => e.target)).toEqual([SERVICE, "~n:p:A|A"]);
    expect(again.get(SERVICE)!.user!.form).toBe("post");

    // The user takes the form back: the agent's suggestion now counts.
    again.set(target, { by: "user" }, { clear: ["form"] }, at(3));
    expect(again.get(SERVICE)!.user).toBeUndefined();
    expect(zoningSnapshot(again, [])!.layout.types!.get(SERVICE)).toEqual({ agent: BuildingForm.Factory, place: "square" });
    // An entry without any choice goes.
    again.set(target, { by: "agent" }, { clear: ["form", "place"] });
    expect(again.get(SERVICE)).toBeUndefined();
  });

  it("refuses what does not fit and writes nothing then", () => {
    const ws = shopWorkspace();
    const z = ZoningStore.open(ws.home, ws.model.source.solution);
    const type = { id: SERVICE, name: "Shop.Billing.InvoiceService", kind: "class" as const };
    const district = { id: "~n:p:Shop.Core|Shop.Billing", name: "Billing", kind: "district" as const };
    expect(() => z.set(type, { by: "user" }, { form: "bank" })).toThrow(/one of: office, hall/);
    expect(() => z.set(type, { by: "user" }, { place: "middle" })).toThrow(ZoningError);
    expect(() => z.set(type, { by: "user" }, { ring: "core" })).toThrow(/Only a district/);
    expect(() => z.set(district, { by: "user" }, { form: "post" })).toThrow(/no building form/);
    expect(() => z.set(district, { by: "user" }, { ring: "inner" })).toThrow(/core, middle, edge/);
    expect(() => z.set(type, { by: "user" }, {})).toThrow(/Nothing to change/);
    expect(() => z.set(type, { by: "user" }, { clear: ["colour"] })).toThrow(/clear/);
    expect(z.size).toBe(0);
    expect(existsSync(z.path)).toBe(false);
    z.set(district, { by: "agent", agent: "Codex" }, { ring: "core", reason: "the business rules" });
    expect(zoningSnapshot(z, [])!.layout.districts!.get(district.id)).toBe("core");
  });

  it("follows a moved type by its name, but a new type of an old name inherits nothing", () => {
    const ws = shopWorkspace();
    const z = ZoningStore.open(ws.home, ws.model.source.solution);
    const t = (id: string, qualifiedName: string, kind: ZoningType["kind"] = "class"): ZoningType => ({ id, name: simpleName(qualifiedName), qualifiedName, kind });
    z.set({ id: "t:A|A.Billing.OrderSync", name: "A.Billing.OrderSync", kind: "class" }, { by: "user" }, { form: "post" });
    z.set({ id: "t:A|A.Billing.Ledger", name: "A.Billing.Ledger", kind: "class" }, { by: "user" }, { form: "warehouse" });
    z.set({ id: "t:A|A.Core.Mailer", name: "A.Core.Mailer", kind: "class" }, { by: "user" }, { form: "post" });

    // OrderSync moved to another namespace: found again. Ledger is still there; a second Ledger gets nothing.
    // Mailer is gone and two types of that name came: neither gets it.
    const model = [
      t("t:A|A.Messaging.OrderSync", "A.Messaging.OrderSync"),
      t("t:A|A.Billing.Ledger", "A.Billing.Ledger"),
      t("t:A|A.Archive.Ledger", "A.Archive.Ledger"),
      t("t:A|A.X.Mailer", "A.X.Mailer"),
      t("t:A|A.Y.Mailer", "A.Y.Mailer"),
    ];
    expect(z.follow(model)).toBe(1);
    expect(z.get("t:A|A.Messaging.OrderSync")).toMatchObject({ name: "A.Messaging.OrderSync", user: { form: "post" } });
    expect(z.get("t:A|A.Archive.Ledger")).toBeUndefined();
    expect(z.get("t:A|A.Core.Mailer")).toMatchObject({ user: { form: "post" } });
    // Settled, and kept on disk.
    expect(z.follow(model)).toBe(0);
    expect(ZoningStore.open(ws.home, ws.model.source.solution).get("t:A|A.Messaging.OrderSync")).toBeDefined();

    // Of another kind it is someone else; of the same full name under a new ID it is the same.
    z.set({ id: "t:A|A.Old.Rate", name: "A.Old.Rate", kind: "record" }, { by: "user" }, { form: "house" });
    z.set({ id: "t:Old|A.Tax.Region", name: "A.Tax.Region", kind: "class" }, { by: "agent" }, { form: "office" });
    expect(z.follow([...model, t("t:A|A.New.Rate", "A.New.Rate", "class"), t("t:New|A.Tax.Region", "A.Tax.Region")])).toBe(1);
    expect(z.get("t:A|A.New.Rate")).toBeUndefined();
    expect(z.get("t:New|A.Tax.Region")).toBeDefined();
    expect(simpleName("Shop.Tax.RateProvider<Shop.Tax.Region>")).toBe("RateProvider");
  });

  it("says in look how the user reads the city, and nothing without zoning", () => {
    const ws = shopWorkspace();
    const z = ZoningStore.open(ws.home, ws.model.source.solution);
    expect(zoningLook(z.list(), () => true)).toEqual([]);
    z.set({ id: "t:A|A.OrderSync", name: "A.OrderSync", kind: "class" }, { by: "user" }, { form: "post" });
    z.set({ id: "t:A|A.PaymentClient", name: "A.PaymentClient", kind: "class" }, { by: "user" }, { form: "customs", place: "edge" });
    z.set({ id: "t:A|A.Office", name: "A.Office", kind: "class" }, { by: "user" }, { form: "office" });
    z.set({ id: "~n:p:A|A.Billing", name: "Billing", kind: "district" }, { by: "user" }, { ring: "core" });
    z.set({ id: "t:A|A.Auth", name: "A.Auth", kind: "class" }, { by: "agent", agent: "Claude" }, { form: "police" });
    z.set({ id: "t:A|A.Gone", name: "A.Gone", kind: "class" }, { by: "agent" }, { form: "police" });
    expect(zoningLook(z.list(), (id) => id !== "t:A|A.Gone")).toEqual([
      "Zoning (4 set by the user, 2 suggested by an agent, 1 not in the model now). The user made OrderSync a post office; made PaymentClient a customs gate at the edge of its district; made Office an office; put the namespace Billing in the core. What the user set stays; read the city that way.",
    ]);
  });
});

describe("zoning in the layout of the server", () => {
  const bytes = (city: CityPackage) => JSON.stringify(encodeCity(city));

  // L too, but by hand: there it takes about ten seconds.
  it("leaves the city byte for byte as it is without zoning, for S and M", () => {
    for (const preset of ["S", "M"] as const) {
      const model = generateModel({ ...PRESETS[preset], seed: 7 });
      const plain = buildCity(model);
      const store = new ModelStore(model, null, { zoning: () => null });
      expect(bytes(store.city)).toBe(bytes(plain.city));
      expect(bytes(buildCity(model, { zoning: { types: new Map(), districts: new Map() } }).city)).toBe(bytes(plain.city));
      // With the plan as well.
      expect(bytes(buildCity(model, { plan: plain.plan, zoning: {} }).city)).toBe(bytes(plain.city));
    }
  }, 30_000);

  const servers: CodeCivitasServer[] = [];
  const views: FakeView[] = [];
  afterEach(async () => {
    views.splice(0).forEach((v) => v.close());
    await Promise.all(servers.splice(0).map((s) => s.close()));
  });

  it("goes all the way: write, file, load, layout, view, card, look; and again after a restart and a new model", async () => {
    const ws = shopWorkspace();
    const start = () => {
      const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, ackTimeoutMs: 1500, pollMs: 50 });
      servers.push(app);
      return app;
    };
    const app = start();
    mkdirSync(dirname(app.modelPathFor(ws.slnPath)), { recursive: true });
    writeFileSync(app.modelPathFor(ws.slnPath), JSON.stringify(ws.model));
    const opened = await app.open(ws.slnPath);
    await waitFor(() => app.hub.modelStore !== null);
    const v = await FakeView.connect(opened.url);
    views.push(v);
    await v.next("city", (m) => m.city.stage === "full");
    const formIn = (city: CityPackage, id: string) => {
      const i = city.strings.indexOf(id);
      for (let k = 0; k < city.nodeCount; k++) if (city.idRef[k] === i) return { form: city.form![k]!, guessed: (city.traits![k]! & Trait.Guessed) !== 0 };
      return null;
    };
    const before = app.hub.modelStore!;
    expect(formIn(before.city, SERVICE)!.form).toBe(BuildingForm.Office);
    expect((await app.look()).text).not.toContain("Zoning");
    const details = async (id: string) => ((await v.request({ type: "details.request", requestId: id + Math.random(), id })) as { details: TypeDetails }).details;
    expect((await details(SERVICE)).zoning).toBeUndefined();

    // The user makes InvoiceService a post office, by name; an interface stays a framework.
    const cities = v.messages.filter((m) => m.type === "city").length;
    const out = app.zone([{ target: "InvoiceService", form: "post", reason: "sends the invoices" }, { target: STORE_IFACE, form: "warehouse" }, { target: "Nowhere", form: "post" }], { by: "user" });
    expect(out.changed).toBe(2);
    expect(out.text).toContain("InvoiceService: post office (set by the user).");
    expect(out.text).toContain('"Nowhere" is not in the model.');
    expect(existsSync(zoningPathFor(ws.home, ws.slnPath))).toBe(true);
    const next = await v.next("city", () => v.messages.filter((m) => m.type === "city").length > cities);
    const city = decodeCity(next.city);
    expect(formIn(city, SERVICE)).toEqual({ form: BuildingForm.Post, guessed: false });
    expect(formIn(city, STORE_IFACE)!.form).toBe(BuildingForm.Frame);
    // The city plan carried the city forward: nothing moved.
    expect(app.hub.modelStore!.layout).toMatchObject({ planUsed: true, moved: 0, placed: 0 });
    expect((await details(SERVICE)).zoning).toEqual({ form: { by: "user", reason: "sends the invoices", at: expect.any(String), value: "post" } });
    expect((await details(STORE_IFACE)).zoning!.form).toMatchObject({ by: "user", value: "warehouse", overruled: true });

    // The agent suggests: its word counts as a guess; the user's choice stays, and so does a role the model states.
    app.hub.agent = "Claude";
    const agent = app.zone(
      [
        { target: SERVICE, form: "factory", reason: "does the work" },
        { target: RATES, form: "customs", place: "edge", reason: "asks the tax office" },
        { target: CONTROLLER, form: "customs", reason: "takes the payment provider's calls" },
      ],
      { by: "agent" },
    );
    expect(agent.text).toContain("The user chose post office; that stays.");
    await waitFor(() => formIn(app.hub.modelStore!.city, RATES)!.form === BuildingForm.Customs);
    expect(formIn(app.hub.modelStore!.city, RATES)!.guessed).toBe(true);
    expect(formIn(app.hub.modelStore!.city, SERVICE)!.form).toBe(BuildingForm.Post);
    expect(formIn(app.hub.modelStore!.city, CONTROLLER)!.form).toBe(BuildingForm.Hall);
    expect((await details(RATES)).zoning).toEqual({
      form: { by: "agent", agent: "Claude", reason: "asks the tax office", at: expect.any(String), value: "customs" },
      place: { by: "agent", agent: "Claude", reason: "asks the tax office", at: expect.any(String), value: "edge" },
    });
    expect((await details(CONTROLLER)).zoning!.form).toMatchObject({ by: "agent", value: "customs", overruled: true });
    expect((await app.look()).text).toContain("Zoning (2 set by the user, 3 suggested by an agent). The user made InvoiceService a post office; made IInvoiceStore a warehouse.");

    // A new model (the file changes): the zoning goes into its layout as well.
    const changed = JSON.parse(readFileSync(app.modelPathFor(ws.slnPath), "utf8")) as Model;
    changed.types[0]!.metrics.loc += 10;
    const store = app.hub.modelStore;
    writeFileSync(app.modelPathFor(ws.slnPath), JSON.stringify(changed));
    await waitFor(() => app.hub.modelStore !== store);
    expect(formIn(app.hub.modelStore!.city, SERVICE)!.form).toBe(BuildingForm.Post);

    // A restart reads the file again.
    await app.close();
    const second = start();
    await second.open(ws.slnPath);
    await waitFor(() => second.hub.modelStore !== null);
    expect(formIn(second.hub.modelStore!.city, SERVICE)!.form).toBe(BuildingForm.Post);
    expect(formIn(second.hub.modelStore!.city, RATES)!.form).toBe(BuildingForm.Customs);
  });

  it("reads a name for what the change applies to: a ring for the namespace, a form for the type", async () => {
    const ws = shopWorkspace();
    // A type named like a namespace: "Shop.Billing" is the namespace of InvoiceService and a class in "Shop".
    const like = structuredClone(ws.model.types.find((t) => t.id === SERVICE)!);
    Object.assign(like, { id: "t:Shop.Core|Shop.Billing", name: "Billing", ns: "Shop", qualifiedName: "Shop.Billing", files: [{ path: "src/Shop.Core/Billing.cs", start: 1, end: 20 }] });
    ws.model.types.push(like);
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, pollMs: 50, sources: false, chronicle: false });
    servers.push(app);
    writeFileSync(ws.modelPath, JSON.stringify(ws.model));
    await app.open(ws.modelPath);
    const zoned = () => ZoningStore.open(ws.home, ws.model.source.solution).list();

    // "Shop.Web" is a project and its namespace: a ring is for the namespace (before: the project, "neither a type nor a namespace").
    const ring = app.zone([{ target: "Shop.Web", ring: "edge" }], { by: "user" });
    expect(ring.changed).toBe(1);
    expect(ring.text).toMatch(/: ring edge \(set by the user\)\.$/);
    expect(zoned()).toEqual([expect.objectContaining({ kind: "district", user: expect.objectContaining({ ring: "edge" }) })]);
    // A form for it: there is no type of that name, so the namespace says what fits it.
    expect(app.zone([{ target: "Shop.Web", form: "post" }], { by: "user" }).text).toContain("A district has no building form; give it a ring");

    // "Shop.Billing" is a namespace and a type: the ring goes to the namespace (before: to the type, refused), the form to the type.
    const both = app.zone([{ target: "Shop.Billing", ring: "core" }, { target: "Shop.Billing", form: "post" }], { by: "user" });
    expect(both.changed).toBe(2);
    expect(zoned().find((e) => e.target === "t:Shop.Core|Shop.Billing")?.user?.form).toBe("post");
    expect(zoned().filter((e) => e.kind === "district").map((e) => e.user?.ring).sort()).toEqual(["core", "edge"]);
    // Clearing alone fits both: the agent is asked for the ID.
    const asked = app.zone([{ target: "Shop.Billing", clear: ["form"] }], { by: "user" });
    expect(asked.changed).toBe(0);
    expect(asked.text).toMatch(/^"Shop\.Billing" names both a namespace and a type: .*t:Shop\.Core\|Shop\.Billing.*\. Use the ID \(a ring is for the namespace, a form or place for the type\)\.$/);
    // By ID nothing is asked.
    expect(app.zone([{ target: "t:Shop.Core|Shop.Billing", clear: ["form"] }], { by: "user" }).changed).toBe(1);
  });
});

async function waitFor(test: () => boolean, timeoutMs = 3000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!test()) {
    if (Date.now() > until) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 20));
  }
}
