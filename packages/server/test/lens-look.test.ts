import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { PREVIEW_LENSES, type Model, type ServerMessage } from "@codecivitas/core";
import { generateModel } from "@codecivitas/sample";
import { CodeCivitasServer } from "../src/app.js";
import {
  complexityLook,
  lensLook,
  lensShowLine,
  layersLook,
  metricMismatch,
  withMemberComplexity,
} from "../src/lens-look.js";
import { createMcpServer } from "../src/mcp.js";
import { ModelStore } from "../src/store.js";
import { FakeView, shopModel, shopWorkspace } from "./fixtures.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const notes = (): Model => JSON.parse(readFileSync(join(root, "packages/core/test/fixtures/notes/notes-usage-members.model.json"), "utf8")) as Model;

describe("look in the lens Complexity", () => {
  it("names the metric, the scale, the counts, the most complex types and districts with IDs", () => {
    const store = new ModelStore(shopModel(), null);
    const lines = complexityLook(store.city, undefined, (id) => store.label(id));
    expect(lines[0]).toBe(
      "Complexity by complexity, cyclomatic complexity summed over the methods of a type. Fixed scale: 3 low (< 5), 0 moderate (5–9), 3 elevated (10–24), 1 high (25–49), 0 very high (50 or more); 2 not known, 1 generated, not rated.",
    );
    expect(lines[1]).toMatch(/^1 type high or above \(25 or more\)\. Most complex outside tests: InvoiceService = t:Shop\.Core\|Shop\.Billing\.InvoiceService \(37, high\); InvoiceController = .* \(15, elevated\)/);
    // The solution has rated tests, so the rankings say they leave them out (as the window's lists do).
    expect(lines[2]).toMatch(/^Districts outside tests with the most high or above: Billing = .+ \(1 of \d+\)$/);
    expect(lines.at(-1)).toBe("Other metrics (show with metric): complexityMax, lines, members, fanIn, fanOut; not in this model: cognitive.");
  });

  it("says honestly what a model without members or without complexity cannot show", () => {
    const store = new ModelStore(generateModel({ types: 300, seed: 4, members: false }), null);
    const label = (id: string) => store.label(id);
    const max = complexityLook(store.city, "complexityMax", label);
    expect(max[0]).toBe('Complexity by complexityMax: not known in this model, complexityMax needs the members of the model (export with include "members"). Every building shows as not known; choose another metric.');
    expect(max.at(-1)).toMatch(/^Other metrics \(show with metric\): complexity, lines, members, fanIn, fanOut; not in this model: cognitive\.$/);
    const model = generateModel({ types: 300, seed: 4, members: false });
    for (const t of model.types) delete t.metrics.complexity;
    const bare = new ModelStore(model, null);
    const lines = complexityLook(bare.city, undefined, (id) => bare.label(id));
    expect(lines[0]).toMatch(/^Complexity by lines, lines of code of a type \(the model gives no cyclomatic complexity, so the lens shows lines\)\. Fixed scale: /);
    expect(lines.at(-1)).toMatch(/not in this model: complexity, cognitive, complexityMax \(needs members\)\.$/);
  });
});

describe("look in the lens Layers", () => {
  it("lists the layers top down with their origin and the cities that mix layers", () => {
    const store = new ModelStore(shopModel(), null);
    const lines = layersLook(store.city, undefined, (id) => store.label(id));
    expect(lines[0]).toBe("Layers by layer: 3 layers on 9 types (22 % derived by the provider, 78 % derived from names); 1 in tests.");
    expect(lines[1]).toMatch(/^Top down by project dependencies: Presentation \d+ \(\d+ from names\), Application 1, Domain \d+ \(from names\)\.$/);
    expect(lines[2]).toMatch(/^Cities with more than one layer \(1\): Shop\.Core = p:Shop\.Core \(Domain \d+, Application 1\)$/);
    expect(lines[3]).toBe("Switch with metric: role (4 roles on 4 types).");
    expect(lines[4]).toMatch(/^Layers derived from names are a rule of CodeCivitas, not a fact: /);
    const roles = layersLook(store.city, "role", (id) => store.label(id));
    expect(roles[0]).toMatch(/^Layers by role: 4 roles on 4 types \(50 % certain, 50 % derived by the provider\); \d+ without a role\.$/);
    expect(roles[1]).toMatch(/^Largest first: /);
    expect(roles[1]).toContain("Controller 1 (certain)");
  });

  it("works on a real export, where the provider names few layers", () => {
    const store = new ModelStore(notes(), null);
    const lines = layersLook(store.city, "layer", (id) => store.label(id));
    expect(lines[0]).toMatch(/^Layers by layer: 2 layers on 2 types \(100 % derived by the provider\); \d+ without a layer, \d+ in tests\.$/);
  });

  it("says when the window does not draw the lens, and only for these two lenses", () => {
    const store = new ModelStore(shopModel(), null);
    const label = (id: string) => store.label(id);
    expect(lensLook(store.city, { lens: "complexity" }, undefined, label)[0]).toBe("The window does not draw the lens complexity yet; these are its numbers.");
    expect(lensLook(store.city, { lens: "layers", metric: "role" }, [...PREVIEW_LENSES, "layers"], label)[0]).toMatch(/^Layers by role:/);
    // A metric of the other lens has no effect: the lens shows its default.
    expect(lensLook(store.city, { lens: "complexity", metric: "role" }, ["complexity"], label)[0]).toMatch(/^Complexity by complexity,/);
    expect(lensLook(store.city, { lens: "unused" }, undefined, label)).toEqual([]);
  });

  it("checks that a metric fits the lens and gives one sentence for show", () => {
    expect(metricMismatch("complexity", "lines")).toBeNull();
    expect(metricMismatch("layers", undefined)).toBeNull();
    expect(metricMismatch("layers", "lines")).toBe('The metric "lines" belongs to the lens complexity, not layers; give lens "complexity" with it.');
    expect(metricMismatch("overview", "role")).toBe('The metric "role" belongs to the lens layers, not overview; give lens "layers" with it.');
    const store = new ModelStore(shopModel(), null);
    expect(lensShowLine(store.city, { lens: "complexity", metric: "lines" }, ["complexity"])).toBe("Complexity by lines: 1 high or above; most lines outside tests InvoiceService (412).");
    expect(lensShowLine(store.city, { lens: "complexity" }, undefined)).toMatch(/^Complexity by complexity: 1 high or above; most complex outside tests InvoiceService \(37\)\. The window does not draw this lens yet; look gives its numbers\.$/);
    expect(lensShowLine(store.city, { lens: "relations" }, undefined)).toBeNull();
  });

  it("adds the complexity of each member to the details of a type", () => {
    const store = new ModelStore(shopModel(), null);
    const d = withMemberComplexity(store.details("t:Shop.Core|Shop.Billing.InvoiceService"), store.model);
    expect(d.members.find((m) => m.name === "Issue")?.complexity).toBe(9);
    const plain = new ModelStore(generateModel({ types: 50, seed: 1, members: false }), null);
    const id = plain.model.types[0]!.id;
    expect(withMemberComplexity(plain.details(id), plain.model)).toEqual(plain.details(id));
  });
});

describe("the lenses through MCP and the protocol", () => {
  const cleanup: (() => unknown)[] = [];
  afterEach(async () => {
    for (const f of cleanup.splice(0).reverse()) await f();
  });
  const textOf = (r: Awaited<ReturnType<Client["callTool"]>>) => (r.content as { type: string; text: string }[])[0]!.text;

  async function connected(lenses?: string[]) {
    const ws = shopWorkspace();
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false });
    const mcp = createMcpServer(app);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await mcp.connect(serverSide);
    const client = new Client({ name: "test", version: "0" });
    await client.connect(clientSide);
    cleanup.push(() => app.close(), () => client.close());
    const opened = textOf(await client.callTool({ name: "codecivitas_open", arguments: { path: ws.modelPath } }));
    const view = await FakeView.connect(/Window: (\S+)/.exec(opened)![1]!, {}, lenses ? { lenses: lenses as never } : {});
    cleanup.push(() => view.close());
    return { app, client, view };
  }

  it("shows the lens with its metric, and look names its findings", async () => {
    const { app, client, view } = await connected([...PREVIEW_LENSES, "complexity", "layers"]);
    const shown = textOf(await client.callTool({ name: "codecivitas_show", arguments: { lens: "complexity", metric: "lines" } }));
    expect(shown).toContain("Lens: complexity.");
    expect(shown).toContain("Complexity by lines: 1 high or above; most lines outside tests InvoiceService (412).");
    expect(shown).not.toContain("does not draw");
    // The scene the view received carries the metric.
    const scene = (await view.next("scene", (m) => m.scene.lens === "complexity")) as Extract<ServerMessage, { type: "scene" }>;
    expect(scene.scene.metric).toBe("lines");
    expect(app.hub.scene.metric).toBe("lines");
    // The view reports its state back (as the real view does after a scene, with core's mergeScene).
    view.send({ type: "state", state: { scene: app.hub.scene, userActiveAt: 0, lastActions: [], inView: [] } });
    const look = textOf(await client.callTool({ name: "codecivitas_look", arguments: {} }));
    expect(look).toContain("Lens: complexity.");
    expect(look).toMatch(/Complexity by lines, lines of code of a type\. Fixed scale: /);
    expect(look).toMatch(/Most lines outside tests: InvoiceService = t:Shop\.Core\|Shop\.Billing\.InvoiceService \(412, high\)/);
    // Layers, by role.
    const layers = textOf(await client.callTool({ name: "codecivitas_show", arguments: { lens: "layers", metric: "role" } }));
    expect(layers).toMatch(/Layers by role: 4 roles on 4 types/);
    const look2 = textOf(await client.callTool({ name: "codecivitas_look", arguments: {} }));
    expect(look2).toMatch(/Layers by role: /);
  });

  it("refuses a metric of another lens, and says when the window does not draw the lens", async () => {
    const { client } = await connected();
    const wrong = await client.callTool({ name: "codecivitas_show", arguments: { lens: "layers", metric: "lines" } });
    expect(textOf(wrong)).toBe('The metric "lines" belongs to the lens complexity, not layers; give lens "complexity" with it.');
    const shown = textOf(await client.callTool({ name: "codecivitas_show", arguments: { lens: "complexity" } }));
    expect(shown).toContain("The window does not draw this lens yet; look gives its numbers.");
    const look = textOf(await client.callTool({ name: "codecivitas_look", arguments: {} }));
    expect(look).toContain("The window does not draw the lens complexity yet; these are its numbers.");
  });

  it("answers details with the complexity of each member", async () => {
    const { view } = await connected();
    const answer = await view.request({ type: "details.request", requestId: "d1", id: "t:Shop.Core|Shop.Billing.InvoiceService" });
    expect(answer.type).toBe("details");
    const members = (answer as Extract<ServerMessage, { type: "details" }>).details.members;
    expect(members.find((m) => m.name === "Issue")?.complexity).toBe(9);
  });
});
