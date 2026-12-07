// `look` stays short where it can: the selection alone with `selection`, and the lines about the land around the
// cities (abroad, landscape, harbour, special places, car parks) only when they changed since the agent's last look.
import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CITY_PICTURE_SAME, CodeCivitasServer } from "../src/app.js";
import { createMcpServer } from "../src/mcp.js";
import { FakeView, shopWorkspace } from "./fixtures.js";

const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

const textOf = (r: Awaited<ReturnType<Client["callTool"]>>) => (r.content as { type: string; text: string }[])[0]!.text;

async function agent(app: CodeCivitasServer) {
  const mcp = createMcpServer(app);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await mcp.connect(serverSide);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(clientSide);
  cleanup.push(() => client.close());
  return async (name: string, args: Record<string, unknown> = {}) => textOf(await client.callTool({ name, arguments: args }));
}

async function opened(options: { view?: boolean } = {}) {
  const ws = shopWorkspace();
  const app = new CodeCivitasServer({ home: ws.home, openBrowser: false });
  cleanup.push(() => app.close());
  const call = await agent(app);
  const text = await call("codecivitas_open", { path: ws.modelPath });
  if (options.view !== false) {
    const view = await FakeView.connect(/Window: (\S+)/.exec(text)![1]!, {}, {});
    cleanup.push(() => view.close());
    await view.next("city", (m) => m.city.stage === "full");
  }
  return { app, call };
}

/** The lines about the land around the cities, as look names them in full. */
const aroundLines = (text: string) => text.split("\n").filter((l) => l !== CITY_PICTURE_SAME && /^(Abroad|Landscape|Crossings|No bridge|Special places|Car parks)\b/.test(l));

describe("look with selection", () => {
  it("names the selection, its facts and the code panel, and nothing of the city around it", async () => {
    const { call } = await opened();
    await call("codecivitas_show", { select: [SERVICE], open: { symbol: "InvoiceService.Issue" } });
    const full = await call("codecivitas_look");
    const brief = await call("codecivitas_look", { selection: true });
    const lines = brief.split("\n");
    expect(lines[0]).toBe(`Selected: InvoiceService = ${SERVICE}`);
    expect(lines.some((l) => l.startsWith("Code panel: "))).toBe(true);
    // Every line of it is in the full look as well; the model, lens, land and tours are not.
    for (const l of lines) expect(full.split("\n"), l).toContain(l);
    expect(brief).not.toMatch(/^(Model|Lens|Abroad|Landscape|Saved tours):/m);
    expect(brief.length).toBeLessThan(full.length / 2);
  });

  it("says that no view is connected, and nothing is selected", async () => {
    const { call } = await opened({ view: false });
    expect(await call("codecivitas_look", { selection: true })).toMatch(/^No view connected\. Window: /);
  });

  it("is plain look with a search: the search wins", async () => {
    const { call } = await opened();
    expect(await call("codecivitas_look", { search: "InvoiceServ", selection: true })).toMatch(/^Shop\.Billing\.InvoiceService \[class\]/);
  });
});

describe("the land around the cities in look", () => {
  it("is named once per agent, then in one line while it is the same; in full again with abroad and for a new agent", async () => {
    const { app, call } = await opened();
    const first = await call("codecivitas_look");
    const around = aroundLines(first);
    expect(around.length).toBeGreaterThan(0);
    expect(first).not.toContain(CITY_PICTURE_SAME);

    const second = await call("codecivitas_look");
    expect(aroundLines(second)).toEqual([]);
    expect(second).toContain(CITY_PICTURE_SAME);
    expect(second.length).toBeLessThan(first.length);

    // The full list of abroad names it all; the next look is short again.
    const full = await call("codecivitas_look", { abroad: true });
    expect(full).not.toContain(CITY_PICTURE_SAME);
    expect(aroundLines(full).length).toBeGreaterThan(0);
    expect(await call("codecivitas_look")).toContain(CITY_PICTURE_SAME);

    // Another agent session hears it in full; plain calls of the server (no agent) always do.
    const other = await agent(app);
    expect(aroundLines(await other("codecivitas_look"))).toEqual(around);
    expect(aroundLines((await app.look()).text)).toEqual(around);
  });
});
