// `look` says in the lenses Unused and Relations whether the selected type is a candidate, and
// whether it is reached only through an interface or base type. Nothing more without a selection.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { Model } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { createMcpServer } from "../src/mcp.js";
import { lensLook } from "../src/lens-look.js";
import { reachOf } from "../src/reach-look.js";
import { ModelStore } from "../src/store.js";
import { unusedSelectionLine } from "../src/unused-look.js";
import { FakeView, shopModel, shopWorkspace } from "./fixtures.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const notes = (): Model => JSON.parse(readFileSync(join(root, "packages/core/test/fixtures/notes/notes-usage-members.model.json"), "utf8")) as Model;

const STORE = "t:Shop.Core|Shop.Billing.IInvoiceStore";
const SQL = "t:Shop.Core|Shop.Billing.SqlInvoiceStore";
const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";
const RATES = "t:Shop.Core|Shop.Tax.RateProvider<TRegion>";
const CONTROLLER = "t:Shop.Web|Shop.Web.Controllers.InvoiceController";
const TESTS = "t:Shop.Core.Tests|Shop.Core.Tests.InvoiceServiceTests";

/** The shop with an implementation of IInvoiceStore that no type names: the service is given it by injection. */
function shop(edit?: (m: Model) => void): ModelStore {
  return new ModelStore(shopWith(edit), null);
}

function shopWith(edit?: (m: Model) => void, m: Model = shopModel()): Model {
  m.types.push({
    id: SQL,
    project: "p:Shop.Core",
    ns: "Shop.Billing",
    name: "SqlInvoiceStore",
    qualifiedName: "Shop.Billing.SqlInvoiceStore",
    kind: "class",
    access: "internal",
    outer: null,
    generated: false,
    files: [{ path: "src/Shop.Core/Billing/SqlInvoiceStore.cs", start: 3, end: 40 }],
    metrics: { loc: 38, members: 3, methods: 3, complexity: 4 },
  } as Model["types"][number]);
  m.edges.push({ from: SQL, to: STORE, kind: "inherit", count: 1 } as Model["edges"][number]);
  edit?.(m);
  return m;
}

const look = (store: ModelStore, lens: "unused" | "relations", select: string[]) => lensLook(store.city, { lens, select }, undefined, (id) => store.label(id));

describe("look on the selected type in the lens Relations", () => {
  it("says that a type nothing names is reached only through its interface", () => {
    const store = shop();
    expect(look(store, "relations", [SQL])).toEqual([
      `SqlInvoiceStore: no type refers to it directly; it can only be reached through IInvoiceStore = ${STORE} (interface; 1 user), if reflection or a DI scan creates it. From type relations, an approximation.`,
    ]);
    expect(reachOf(store.city, SQL)).toMatchObject({ direct: 0, directTests: 0, through: [{ id: STORE, word: "interface", users: 1, tests: 0 }] });
  });

  it("says that a type used directly is also reachable through it, tests apart", () => {
    const store = shop((m) => {
      m.edges.push({ from: CONTROLLER, to: SQL, kind: "use", count: 2 } as Model["edges"][number]);
      m.edges.push({ from: TESTS, to: STORE, kind: "use", count: 1 } as Model["edges"][number]);
    });
    expect(look(store, "relations", [SQL])[0]).toBe(
      `SqlInvoiceStore is also reachable through IInvoiceStore = ${STORE} (interface; 1 user, +1 in tests); those users are not counted as its own. From type relations, an approximation.`,
    );
    // Only a test names it: still reached only through the interface outside tests.
    const tested = shop((m) => m.edges.push({ from: TESTS, to: SQL, kind: "call", count: 1 } as Model["edges"][number]));
    expect(look(tested, "relations", [SQL])[0]).toMatch(/^SqlInvoiceStore: no type refers to it directly \(only 1 test type does\); it can only be reached through IInvoiceStore/);
  });

  it("names an abstract base class, and climbs to the interface of the base", () => {
    const store = shop((m) => {
      // SqlInvoiceStore derives from RateProvider (abstract, used by the service), which implements IInvoiceStore.
      m.edges.push({ from: SQL, to: RATES, kind: "inherit", count: 1 } as Model["edges"][number]);
      m.edges.push({ from: RATES, to: STORE, kind: "inherit", count: 1 } as Model["edges"][number]);
      m.edges = m.edges.filter((e) => !(e.from === SQL && e.to === STORE));
    });
    const r = reachOf(store.city, SQL)!;
    expect(r.through.map((s) => [s.id, s.word]).sort()).toEqual([
      [STORE, "interface"],
      [RATES, "abstract class"],
    ]);
  });

  it("says nothing without a selection, for a type without such a way, and for a district", () => {
    const store = shop();
    expect(look(store, "relations", [])).toEqual([]);
    expect(look(store, "relations", [SERVICE])).toEqual([]);
    expect(look(store, "relations", ["d:Shop.Core|Shop.Billing"])).toEqual([]);
    expect(look(store, "unused", [])).toEqual([]);
  });
});

describe("look on the selected type in the lens Unused", () => {
  it("states the fact of the type relations without an analysis of use", () => {
    const store = shop();
    expect(look(store, "unused", [SQL])).toEqual([
      `SqlInvoiceStore has no incoming relations: no other type refers to it; it can still be reached through IInvoiceStore = ${STORE} (interface; 1 user), if reflection or a DI scan creates it.`,
    ]);
    expect(look(store, "unused", [SERVICE])[0]).toBe("InvoiceService has incoming relations: 2 types refer to it.");
    expect(look(store, "unused", [TESTS])[0]).toBe("InvoiceServiceTests is not counted: entry points, tests and generated types are left out.");
    // A fact, not a verdict: never a candidate in stage 1.
    expect(look(store, "unused", [SQL]).join(" ")).not.toMatch(/candidate|likely/);
  });

  it("gives the verdict of the analysis of use: candidate, kept, used with candidate members, root", () => {
    const store = new ModelStore(notes(), null);
    const id = (name: string) => store.model.types.find((t) => t.name === name)!.id;
    const line = (name: string) => unusedSelectionLine(store.city, [id(name)], (x) => store.label(x));
    expect(line("Forgotten")).toMatch(/^Forgotten is a candidate: type, likely, no references, \d+ lines?\.$/);
    expect(line("PluginLoader")).toMatch(/^PluginLoader is a candidate: type, kept, .*; kept on purpose: "Loaded by name from plugins\.json\."\.$/);
    expect(line("Program")).toBe("Program is not a candidate: it is a root of the analysis (an entry point).");
    const used = store.model.types.find((t) => (store.model.members ?? []).some((m) => m.type === t.id) && /OrderService|PriceTable/.test(t.name));
    expect(used).toBeDefined();
    const usedLines = store.model.types.map((t) => unusedSelectionLine(store.city, [t.id], (x) => store.label(x)) ?? "");
    expect(usedLines.some((l) => /is not a candidate: a root of the analysis reaches it; 2 of its members are: .+ = m:.+ \((likely|possible)\), .+ = m:/.test(l))).toBe(true);
    // A member that is a candidate itself.
    const member = (store.city.usageInfo?.members ?? [])[0]!;
    expect(unusedSelectionLine(store.city, [member.id], (x) => store.label(x))).toMatch(/^\S+\.\S+ is a candidate: member, /);
    expect(unusedSelectionLine(store.city, [], (x) => store.label(x))).toBeNull();
    // A local note of the user keeps a candidate, as in the lines of the lens.
    const kept = new Map([[id("Forgotten"), "Still read by the old report."]]);
    expect(unusedSelectionLine(store.city, [id("Forgotten")], (x) => store.label(x), kept)).toMatch(/^Forgotten is a candidate: type, kept, .*; kept on purpose: "Still read by the old report\."\.$/);
  });
});

describe("look through MCP in the lenses Unused and Relations", () => {
  const cleanup: (() => unknown)[] = [];
  afterEach(async () => {
    for (const f of cleanup.splice(0).reverse()) await f();
  });
  const textOf = (r: Awaited<ReturnType<Client["callTool"]>>) => (r.content as { type: string; text: string }[])[0]!.text;

  it("puts the sentence after the lines of the lens, and adds nothing without a selection", async () => {
    const ws = shopWorkspace();
    writeFileSync(ws.modelPath, JSON.stringify(shopWith(undefined, ws.model)));
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false });
    const mcp = createMcpServer(app);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await mcp.connect(serverSide);
    const client = new Client({ name: "test", version: "0" });
    await client.connect(clientSide);
    cleanup.push(() => app.close(), () => client.close());
    const opened = textOf(await client.callTool({ name: "codecivitas_open", arguments: { path: ws.modelPath } }));
    const view = await FakeView.connect(/Window: (\S+)/.exec(opened)![1]!, {}, {});
    cleanup.push(() => view.close());
    const lookNow = async () => {
      view.send({ type: "state", state: { scene: app.hub.scene, userActiveAt: 0, lastActions: [], inView: [] } });
      return textOf(await client.callTool({ name: "codecivitas_look", arguments: {} })).split("\n");
    };

    await client.callTool({ name: "codecivitas_show", arguments: { lens: "unused" } });
    const bare = await lookNow();
    await client.callTool({ name: "codecivitas_show", arguments: { lens: "unused", select: [SQL] } });
    const unused = await lookNow();
    const said = unused.findIndex((l) => l.startsWith("SqlInvoiceStore has no incoming relations"));
    expect(said).toBeGreaterThan(unused.findIndex((l) => l.startsWith("Unused: ")));
    expect(bare.some((l) => l.startsWith("SqlInvoiceStore"))).toBe(false);

    await client.callTool({ name: "codecivitas_show", arguments: { lens: "relations", select: [SQL] } });
    const relations = await lookNow();
    expect(relations.some((l) => l.startsWith("SqlInvoiceStore: no type refers to it directly; it can only be reached through IInvoiceStore"))).toBe(true);
    await client.callTool({ name: "codecivitas_show", arguments: { lens: "relations", select: [] } });
    expect((await lookNow()).some((l) => /reached through/.test(l))).toBe(false);
  });
});
