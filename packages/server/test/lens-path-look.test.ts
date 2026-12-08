import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { PREVIEW_LENSES, type Model } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { lensLook, lensShowLine, pathLook, pathShowText } from "../src/lens-look.js";
import { createMcpServer } from "../src/mcp.js";
import { ModelStore } from "../src/store.js";
import { makeModel, tid } from "../../core/test/model-builder.js";
import { FakeView, shopModel, shopWorkspace } from "./fixtures.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const notes = (): Model => JSON.parse(readFileSync(join(root, "packages/core/test/fixtures/notes/notes-usage-members.model.json"), "utf8")) as Model;
const STATE = "t:Shop.Core|Shop.Billing.InvoiceState";
const CONTROLLER = "t:Shop.Web|Shop.Web.Controllers.InvoiceController";
const PROGRAM = "t:Shop.Web|Shop.Web.Program";

describe("look and show in the lens Path", () => {
  const store = new ModelStore(shopModel(), null);
  const label = (id: string) => store.label(id);

  it("shows the gates without a selection, with their origin and how to ask", () => {
    const lines = pathLook(store.city, [], null, null, label);
    expect(lines[0]).toBe("Path: no selection, so the lens shows the city gates: 2 gates in 1 city (1 entry point and 1 request gate); from roles.");
    expect(lines).toContain("Cities with the most gates: Shop.Web = p:Shop.Web 2 (1 entry point and 1 request gate).");
    expect(lines).toContain(`Entry points: Program = ${PROGRAM}; request gates: InvoiceController = ${CONTROLLER}.`);
    expect(lines).toContain("Without an analysis of use: 2 from roles (all certain).");
    expect(lines).toContain("Tests: 1 type in test projects, starts of their own.");
    expect(lines.at(-1)).toMatch(/^Select one type for the way from its nearest gate/);
    expect(pathShowText(store.city, [], null, null)).toBe("Path: no selection, the city gates: 2 gates in 1 city (1 entry point and 1 request gate); from roles.");
  });

  it("gives the way from the nearest gate station by station, why it is used", () => {
    const lines = pathLook(store.city, [STATE], null, null, label);
    expect(lines[0]).toBe("Path to InvoiceState = " + STATE + " from the gates: 2 steps from the request gate InvoiceController; 1 of 2 gates reaches it.");
    expect(lines[1]).toBe(
      `Why it is used: from InvoiceController = ${CONTROLLER} (a request gate, certain role), 2 steps (1 call, 1 use): 1 InvoiceController = ${CONTROLLER} (Shop.Web › Controllers); 2 calls (8 locations) InvoiceService = t:Shop.Core|Shop.Billing.InvoiceService (Shop.Core › Billing); 3 uses (5 locations) InvoiceState = ${STATE} (Shop.Core › Billing).`,
    );
    expect(lines.at(-1)).toMatch(/^An approximation over type relations/);
    // The example model comes from no analyser: no provider to ask.
    expect(lines.at(-1)).not.toMatch(/ask the provider/);
    expect(pathShowText(store.city, [STATE], null, null)).toBe("Path from the gates: 2 steps from the request gate InvoiceController; 1 of 2 gates reaches it; an approximation over type relations.");
    expect(pathLook(store.city, [PROGRAM], null, null, label)[0]).toBe(`Path to Program = ${PROGRAM} from the gates: it is itself an entry point (certain role, a program starts here). Show path onward for what it leads to.`);
  });

  it("finds the way that passes every type once where a shorter walk comes back to a type", () => {
    // S implements IHandler, IHandler and Context use each other, T implements IHandler; and a chain of 5 calls.
    const model = makeModel(
      [{ name: "App" }],
      ["S", "IHandler", "Context", "T", "Q1", "Q2", "Q3", "Q4"].map((name) => ({ project: "App", ns: "App", name })),
      [
        ["App|App.S", "App|App.IHandler", "inherit", 1],
        ["App|App.IHandler", "App|App.Context", "use", 1],
        ["App|App.Context", "App|App.IHandler", "use", 1],
        ["App|App.T", "App|App.IHandler", "inherit", 1],
        ["App|App.S", "App|App.Q1", "call", 1],
        ["App|App.Q1", "App|App.Q2", "call", 1],
        ["App|App.Q2", "App|App.Q3", "call", 1],
        ["App|App.Q3", "App|App.Q4", "call", 1],
        ["App|App.Q4", "App|App.T", "call", 1],
      ],
    );
    const s = new ModelStore(model, null);
    const lines = pathLook(s.city, [tid("App|App.S"), tid("App|App.T")], null, null, (id) => s.label(id));
    expect(lines[0]).toBe(`Path from S = ${tid("App|App.S")} to T = ${tid("App|App.T")}: 5 steps.`);
    expect(lines[1]).toMatch(/^Way 1 \(only calls\): 1 S = .* 6 calls \(1 location\) T = /);
  });

  it("says when the search ran out of variants before any way that passes every type once", () => {
    // 65 stages, each with walks that pass a type twice (core: lens-path.test.ts): the variants run out first.
    const names: string[] = Array.from({ length: 66 }, (_, i) => `S${i}`);
    const edges: [string, string, "inherit" | "call" | "use", number][] = [];
    const at = (n: string) => `App|App.${n}`;
    for (let i = 0; i < 65; i++) {
      names.push(`I${i}`, `C${i}`, `D${i}`, `E${i}`);
      edges.push([at(`S${i}`), at(`I${i}`), "inherit", 1], [at(`I${i}`), at(`C${i}`), "call", 1], [at(`C${i}`), at(`I${i}`), "call", 1], [at(`S${i + 1}`), at(`I${i}`), "inherit", 1]);
      edges.push([at(`S${i}`), at(`D${i}`), "use", 1], [at(`D${i}`), at(`C${i}`), "call", 1], [at(`C${i}`), at(`E${i}`), "use", 1], [at(`E${i}`), at(`S${i + 1}`), "use", 1]);
    }
    const s = new ModelStore(makeModel([{ name: "App" }], names.map((name) => ({ project: "App", ns: "App", name })), edges), null);
    const lines = pathLook(s.city, [tid(at("S0")), tid(at("S65"))], null, null, (id) => s.label(id));
    expect(lines[0]).toBe(
      `Path from S0 = ${tid(at("S0"))} to S65 = ${tid(at("S65"))}: no way found within the search limit. The shortest walks come back to a type they passed, which is no way; a longer way that passes each type once may exist.`,
    );
  });

  it("gives the way between two types, or says there is none and gives the way back", () => {
    const lines = pathLook(store.city, [CONTROLLER, STATE], null, null, label);
    expect(lines[0]).toBe(`Path from InvoiceController = ${CONTROLLER} to InvoiceState = ${STATE}: 2 steps (2 ways of 2 steps; the best by kind of step).`);
    expect(lines[1]).toMatch(/^Way 1 \(1 call, 1 use\): 1 InvoiceController/);
    expect(lines[2]).toBe(`Way 2, 2 steps (2 uses): InvoiceController = ${CONTROLLER} → uses (4 locations) Invoice = t:Shop.Core|Shop.Billing.Invoice → uses (1 location) InvoiceState = ${STATE}.`);
    const back = pathLook(store.city, [STATE, CONTROLLER], null, null, label);
    expect(back[0]).toBe(`Path from InvoiceState = ${STATE} to InvoiceController = ${CONTROLLER}: no way over type relations.`);
    expect(back[1]).toMatch(/^The other way round, from InvoiceController to InvoiceState, 2 steps: /);
    expect(pathLook(store.city, [STATE, PROGRAM], null, null, label)[1]).toMatch(/^Not the other way round either/);
    expect(pathLook(store.city, [STATE], "between", null, label)[0]).toMatch(/select a second type/);
    // The kinds of the focus narrow it.
    expect(pathLook(store.city, [CONTROLLER, STATE], null, { direction: "out", depth: 1, kinds: ["use"], rest: "dim" }, label)[0]).toBe(
      `Path from InvoiceController = ${CONTROLLER} to InvoiceState = ${STATE} over use only (and dispatch): 2 steps.`,
    );
  });

  it("says what a type leads to, onward", () => {
    const lines = pathLook(store.city, [CONTROLLER], "onward", null, label);
    expect(lines[0]).toBe(`Path onward from InvoiceController = ${CONTROLLER}: leads to 5 types (2 direct, 3 at distance 2).`);
    expect(lines[1]).toBe("Direct, strongest step first: calls (8 locations) InvoiceService = t:Shop.Core|Shop.Billing.InvoiceService; uses (4 locations) Invoice = t:Shop.Core|Shop.Billing.Invoice.");
    expect(lines.find((l) => l.startsWith("Strongest chain"))).toMatch(/InvoiceController = .* → calls \(\d+ locations?\) InvoiceService/);
    expect(pathShowText(store.city, [CONTROLLER], "onward", null)).toMatch(/^Path onward: leads to \d+ types/);
  });

  it("names the provider of a real export and the verdict of its analysis", () => {
    const real = new ModelStore(notes(), null);
    const name = (id: string) => real.label(id);
    const price = real.model.types.find((t) => t.name === "PriceTable")!.id;
    const lines = pathLook(real.city, [price], null, null, name);
    expect(lines[0]).toMatch(/2 steps from the entry point Program; 1 of 1 gate reaches it\. The analysis of use calls it used\.$/);
    expect(lines.at(-1)).toMatch(/ask the provider of the model \(aicb\) where its tools are at hand\.$/);
    const forgotten = real.model.types.find((t) => t.name === "Forgotten")!.id;
    expect(pathLook(real.city, [forgotten], null, null, name)[0]).toMatch(/no gate, root or test reaches it over type relations\. The analysis of use calls it a candidate for unused code\.$/);
  });

  it("says when the window does not draw the lens", () => {
    expect(lensShowLine(store.city, { lens: "path", select: [STATE] }, undefined)).toMatch(/The window does not draw this lens yet; look gives its numbers\.$/);
    expect(lensLook(store.city, { lens: "path", select: [] }, undefined, label)[0]).toBe("The window does not draw the lens path yet; these are its numbers.");
    expect(lensLook(store.city, { lens: "path", select: [] }, [...PREVIEW_LENSES, "path"], label)[0]).toMatch(/^Path: no selection/);
  });
});

describe("the lens Path through MCP", () => {
  const cleanup: (() => unknown)[] = [];
  afterEach(async () => {
    for (const f of cleanup.splice(0).reverse()) await f();
  });
  const textOf = (r: Awaited<ReturnType<Client["callTool"]>>) => (r.content as { type: string; text: string }[])[0]!.text;

  it("takes the question in show, keeps it in the scene, and look gives the way", async () => {
    const ws = shopWorkspace();
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false });
    const mcp = createMcpServer(app);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await mcp.connect(serverSide);
    const client = new Client({ name: "test", version: "0" });
    await client.connect(clientSide);
    cleanup.push(() => app.close(), () => client.close());
    const opened = textOf(await client.callTool({ name: "codecivitas_open", arguments: { path: ws.modelPath } }));
    const view = await FakeView.connect(/Window: (\S+)/.exec(opened)![1]!, {}, { lenses: [...PREVIEW_LENSES, "path"] as never });
    cleanup.push(() => view.close());
    const shown = textOf(await client.callTool({ name: "codecivitas_show", arguments: { lens: "path", select: ["InvoiceController", "InvoiceState"] } }));
    expect(shown).toContain("Path: 2 steps from InvoiceController to InvoiceState, 2 equally short; an approximation over type relations.");
    expect(shown).not.toContain("does not draw");
    const onward = textOf(await client.callTool({ name: "codecivitas_show", arguments: { lens: "path", select: ["InvoiceController"], path: "onward" } }));
    expect(onward).toMatch(/Path onward: leads to \d+ types/);
    expect(app.hub.scene.path).toBe("onward");
    view.send({ type: "state", state: { scene: app.hub.scene, userActiveAt: 0, lastActions: [], inView: [] } });
    const look = textOf(await client.callTool({ name: "codecivitas_look", arguments: {} }));
    expect(look).toContain("Lens: path.");
    expect(look).toContain(`Path onward from InvoiceController = ${CONTROLLER}`);
  });
});
