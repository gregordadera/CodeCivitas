import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { PREVIEW_LENSES, type Model } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { architectureLook, impactLook, lensLook, lensShowLine } from "../src/lens-look.js";
import { createMcpServer } from "../src/mcp.js";
import { ModelStore } from "../src/store.js";
import { makeModel, tid } from "../../core/test/model-builder.js";
import { FakeView, shopModel, shopWorkspace } from "./fixtures.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const notes = (): Model => JSON.parse(readFileSync(join(root, "packages/core/test/fixtures/notes/notes-usage-members.model.json"), "utf8")) as Model;
const STATE = "t:Shop.Core|Shop.Billing.InvoiceState";

describe("look and show in the lens Impact", () => {
  it("names the dependents by stage and city, the tests, and that it is an approximation", () => {
    const store = new ModelStore(shopModel(), null);
    const label = (id: string) => store.label(id);
    const lines = impactLook(store.city, [STATE], null, label);
    expect(lines[0]).toBe(
      `Impact of InvoiceState = ${STATE} (all kinds of relations; focus kinds narrows them): 3 types in 2 cities, 1 type in test projects (2 direct, 1 at distance 2).`,
    );
    expect(lines).toContain("By city: Shop.Core = p:Shop.Core 2 (2 direct); Shop.Web = p:Shop.Web 1 (0 direct).");
    expect(lines).toContain("Direct dependents: Invoice = t:Shop.Core|Shop.Billing.Invoice; InvoiceService = t:Shop.Core|Shop.Billing.InvoiceService.");
    expect(lines).toContain("1 type in test projects, counted by their project: which of them are tests, fixtures or helpers the model does not say. Nearest of them: InvoiceServiceTests = t:Shop.Core.Tests|Shop.Core.Tests.InvoiceServiceTests (distance 2).");
    // The example model comes from no analyser: no provider to ask.
    expect(lines.at(-1)).toBe("Approximation over type relations, not members: a change to one member reaches only the types that use that member; callers from outside the solution are not in the model.");
    // The kinds of the focus narrow it.
    const calls = impactLook(store.city, ["t:Shop.Core|Shop.Tax.RateProvider<TRegion>"], { direction: "in", depth: 1, kinds: ["call"], rest: "dim" }, label);
    expect(calls[0]).toMatch(/^Impact of RateProvider\S* = .+ over call only: 2 types in 2 cities, 1 type in test projects \(1 direct, 1 at distance 2\)\.$/);
    // A city as a whole, nothing selected, nothing depends on it.
    expect(impactLook(store.city, ["p:Shop.Core"], null, label)[0]).toMatch(/^Impact of city Shop\.Core = p:Shop\.Core \(\d+ types\) \(all kinds.*\): 1 type in 1 city, 1 type in test projects \(1 direct\)\.$/);
    expect(impactLook(store.city, [], null, label)[0]).toMatch(/^Impact: nothing selected\. Select a type, district or city/);
    expect(impactLook(store.city, ["t:Shop.Web|Shop.Web.Program"], null, label)[1]).toMatch(/nothing in this solution uses it/);
  });

  it("names the provider of a real export to ask for members and tests", () => {
    const store = new ModelStore(notes(), null);
    const label = (id: string) => store.label(id);
    const some = store.model.edges[0]!.to;
    expect(impactLook(store.city, [some], null, label).at(-1)).toMatch(/ask the provider of the model \(aicb\) where its tools are at hand\.$/);
  });

  it("gives one sentence for show, and says when the window does not draw the lens", () => {
    const store = new ModelStore(shopModel(), null);
    expect(lensShowLine(store.city, { lens: "impact", select: [STATE] }, [...PREVIEW_LENSES, "impact"])).toBe(
      "Impact of InvoiceState: 3 types in 2 cities, 1 type in test projects (2 direct, 1 at distance 2); an approximation over type relations.",
    );
    expect(lensShowLine(store.city, { lens: "impact", select: [] }, undefined)).toBe(
      "Impact: nothing selected; select a type, district or city to see what depends on it. The window does not draw this lens yet; look gives its numbers.",
    );
    expect(lensLook(store.city, { lens: "impact", select: [STATE] }, undefined, (id) => store.label(id))[0]).toBe("The window does not draw the lens impact yet; these are its numbers.");
  });

  it("keeps a widely used type readable and names the cycle that makes it wide", () => {
    // Hub is used by 30 types that all use each other in a ring, and by 150 leaves.
    const types = [{ project: "App", ns: "App", name: "Hub" }];
    const edges: [string, string][] = [];
    for (let i = 0; i < 120; i++) {
      types.push({ project: "App", ns: "App", name: `R${i}` });
      edges.push([`App|App.R${i}`, i % 4 === 0 ? "App|App.Hub" : `App|App.R${i - 1}`], [`App|App.R${i}`, `App|App.R${(i + 1) % 120}`]);
    }
    const store = new ModelStore(makeModel([{ name: "App" }], types, edges), null);
    const lines = impactLook(store.city, [tid("App|App.Hub")], null, (id) => store.label(id));
    expect(lines[0]).toMatch(/: 120 types in 1 city, none in test projects \(30 direct, \d+ at distance 2 and \d+ more at distance 3 or more, 100 % of the 120 types outside tests\)\.$/);
    expect(lines[1]).toBe("At this share distance 3 or more says little, and the lens lets it recede: the direct dependents and distance 2 are what a change touches first.");
    expect(lines[2]).toBe("120 of the dependents form one cycle of types (lens architecture): a change that reaches one of them reaches them all.");
    expect(lines.some((l) => l.startsWith("Most used of the 30 direct dependents (they carry the change on): "))).toBe(true);
  });
});

describe("look and show in the lens Architecture", () => {
  it("says there is nothing to report in a clean model, and names the layers it checked", () => {
    const store = new ModelStore(shopModel(), null);
    const lines = architectureLook(store.city, [], (id) => store.label(id));
    expect(lines[0]).toBe("Architecture: 0 cycles of types, 0 of districts, 0 of cities; 0 relations against the layers, 0 between cities against the flow.");
    expect(lines).toContain("Cycles of types: none.");
    expect(lines.find((l) => l.startsWith("Against the layers"))).toMatch(/^Against the layers \(Presentation > Application > Domain, top down as in the lens layers\): none\.$/);
    expect(lensShowLine(store.city, { lens: "architecture" }, undefined)).toBe(
      "Architecture: 0 cycles of types, 0 of districts, 0 of cities; 0 relations against the layers, 0 between cities against the flow. The window does not draw this lens yet; look gives its numbers.",
    );
  });

  it("speaks of no layers when the model gives roles only", () => {
    const model = makeModel([{ name: "App" }], [{ project: "App", ns: "App", name: "Order" }, { project: "App", ns: "App", name: "Repo" }], [["App|App.Order", "App|App.Repo", "use", 1]]);
    model.types[0]!.role = { value: "Entity", source: "fact" };
    model.types[1]!.role = { value: "Repository", source: "fact" };
    const store = new ModelStore(model, null);
    const lines = architectureLook(store.city, [], (id) => store.label(id));
    expect(lines[0]).toBe("Architecture: 0 cycles of types, 0 of districts, 0 of cities; 0 between cities against the flow.");
    expect(lines).toContain("Against the layers: no layers known in this model (lens layers), so only the flow between cities counts.");
    expect(lines.join("\n")).not.toMatch(/\(, top down/);
  });

  it("names cycles with their cut, cycles through generated code apart, and relations against layers and flow", () => {
    const model = makeModel(
      [{ name: "Shop.Web" }, { name: "Shop.Domain" }],
      [
        { project: "Shop.Web", ns: "Shop.Web", name: "Controller" },
        { project: "Shop.Web", ns: "Shop.Web", name: "View" },
        { project: "Shop.Domain", ns: "Shop.Domain", name: "Order" },
        { project: "Shop.Domain", ns: "Shop.Domain", name: "Line" },
        { project: "Shop.Domain", ns: "Shop.Domain", name: "Probe" },
        { project: "Shop.Domain", ns: "Shop.Domain", name: "Mapper", generated: true },
      ],
      [
        ["Shop.Web|Shop.Web.Controller", "Shop.Domain|Shop.Domain.Order", "use", 30],
        ["Shop.Domain|Shop.Domain.Order", "Shop.Domain|Shop.Domain.Line", "use", 20],
        ["Shop.Domain|Shop.Domain.Line", "Shop.Domain|Shop.Domain.Order", "use", 1],
        ["Shop.Domain|Shop.Domain.Order", "Shop.Web|Shop.Web.View", "use", 1],
        ["Shop.Domain|Shop.Domain.Probe", "Shop.Domain|Shop.Domain.Mapper", "use", 1],
        ["Shop.Domain|Shop.Domain.Mapper", "Shop.Domain|Shop.Domain.Probe", "use", 1],
      ],
    );
    const store = new ModelStore(model, null);
    const lines = architectureLook(store.city, [tid("Shop.Domain|Shop.Domain.Line")], (id) => store.label(id));
    const order = tid("Shop.Domain|Shop.Domain.Order");
    const line = tid("Shop.Domain|Shop.Domain.Line");
    const members = [order, line].sort((a, b) => store.nodeOf.get(a)! - store.nodeOf.get(b)!).map((id) => `${store.label(id)} = ${id}`);
    expect(lines[0]).toBe("Architecture: 1 cycle of types, 0 of districts, 1 of cities; 1 relation against the layers, 1 between cities against the flow.");
    expect(lines[1]).toBe(`Cycles of types (1, largest first): 2 types: ${members.join(", ")} (with a direction, closing relation Line = ${line} → Order = ${order} (1 location)).`);
    expect(lines[2]).toBe("Counted apart: 1 cycle exists only through test projects or generated code (largest 2 types, 0 in tests, 1 generated).");
    expect(lines.find((l) => l.startsWith("Cycles of cities"))).toBe(
      "Cycles of cities (1, largest first): 2 cities: Shop.Web = p:Shop.Web, Shop.Domain = p:Shop.Domain (with a direction, closing relation Shop.Domain = p:Shop.Domain → Shop.Web = p:Shop.Web (1 location)).".replace(
        "Shop.Web = p:Shop.Web, Shop.Domain = p:Shop.Domain",
        ["p:Shop.Web", "p:Shop.Domain"].sort((a, b) => store.nodeOf.get(a)! - store.nodeOf.get(b)!).map((id) => `${store.label(id)} = ${id}`).join(", "),
      ),
    );
    expect(lines.find((l) => l.startsWith("Between cities against the flow"))).toBe("Between cities against the flow (a city depends on one further north, crossings in warning colour): 1, strongest Shop.Domain = p:Shop.Domain → Shop.Web = p:Shop.Web (1).");
    expect(lines.find((l) => l.startsWith("Against the layers"))).toBe(
      `Against the layers (Presentation > Domain, top down as in the lens layers): 1 relation (1 on layers derived from names): Domain → Presentation 1 from 1 type, e.g. Order = ${order} → View = ${tid("Shop.Web|Shop.Web.View")}.`,
    );
    expect(lines).toContain(`Selected: Line = ${line} is in a cycle of 2 types.`);
  });
});

describe("the lenses Impact and Architecture through MCP", () => {
  const cleanup: (() => unknown)[] = [];
  afterEach(async () => {
    for (const f of cleanup.splice(0).reverse()) await f();
  });
  const textOf = (r: Awaited<ReturnType<Client["callTool"]>>) => (r.content as { type: string; text: string }[])[0]!.text;

  it("shows the lens with a selection, and look names what depends on it", async () => {
    const ws = shopWorkspace();
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false });
    const mcp = createMcpServer(app);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await mcp.connect(serverSide);
    const client = new Client({ name: "test", version: "0" });
    await client.connect(clientSide);
    cleanup.push(() => app.close(), () => client.close());
    const opened = textOf(await client.callTool({ name: "codecivitas_open", arguments: { path: ws.modelPath } }));
    const view = await FakeView.connect(/Window: (\S+)/.exec(opened)![1]!, {}, { lenses: [...PREVIEW_LENSES, "impact"] as never });
    cleanup.push(() => view.close());
    const shown = textOf(await client.callTool({ name: "codecivitas_show", arguments: { lens: "impact", select: ["InvoiceState"] } }));
    expect(shown).toContain("Impact of InvoiceState: 3 types in 2 cities, 1 type in test projects (2 direct, 1 at distance 2); an approximation over type relations.");
    expect(shown).not.toContain("does not draw");
    view.send({ type: "state", state: { scene: app.hub.scene, userActiveAt: 0, lastActions: [], inView: [] } });
    const look = textOf(await client.callTool({ name: "codecivitas_look", arguments: {} }));
    expect(look).toContain("Lens: impact.");
    expect(look).toContain(`Impact of InvoiceState = ${STATE}`);
    // A new selection in the lens says its sentence too, without naming the lens again (app.ts).
    const again = textOf(await client.callTool({ name: "codecivitas_show", arguments: { select: ["InvoiceService"] } }));
    expect(again).toContain("Impact of InvoiceService:");
    const arch = textOf(await client.callTool({ name: "codecivitas_show", arguments: { lens: "architecture" } }));
    // Outside the lenses Impact and Path a selection alone adds no sentence.
    expect(textOf(await client.callTool({ name: "codecivitas_show", arguments: { select: ["InvoiceService"] } }))).not.toContain("Architecture:");
    expect(arch).toContain("Architecture: 0 cycles of types, 0 of districts, 0 of cities; 0 relations against the layers, 0 between cities against the flow. The window does not draw this lens yet; look gives its numbers.");
  });
});
