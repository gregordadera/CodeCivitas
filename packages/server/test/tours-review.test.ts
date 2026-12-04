/**
 * Findings of a review of tours, each with the trap the old code fell into.
 * - Saving a tour read from a reviewed file kept `origin: "reviewed"` and the old author, though the agent wrote it.
 * - `add` took `total: 2.5`; the tour then waited at the end for a station that never came.
 * - A typo in `camera.frame` of a station was left out without a word (`show` refuses it).
 * - A saved tour in the solution folder built the symbol index inside the load (the warm-up in short turns after it did
 *   nothing then).
 * - The MCP schema dropped `title`, `seconds` and `texts` of a station; `start` did not find a tour saved as "Onboarding
 *   Plus" by that name.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { ServerMessage, TourInfo } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { createMcpServer } from "../src/mcp.js";
import { FakeView, shopWorkspace } from "./fixtures.js";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

async function waitFor(test: () => boolean, timeoutMs = 6000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!test()) {
    if (Date.now() > until) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 15));
  }
}

const EXAMPLE = readFileSync(fileURLToPath(new URL("../../../schema/examples/shop-onboarding.tour.json", import.meta.url)), "utf8");

/** A server on the shop solution, with saved tours written before it opens, over MCP like an agent. */
async function setup(tours: Record<string, string> = {}) {
  const ws = shopWorkspace();
  const dir = join(ws.dir, ".codecivitas", "tours");
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(tours)) writeFileSync(join(dir, `${name}.tour.json`), text);
  const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, ackTimeoutMs: 1500, pollMs: 30, sources: false });
  cleanup.push(() => app.close());
  const modelPath = app.modelPathFor(ws.slnPath);
  mkdirSync(dirname(modelPath), { recursive: true });
  writeFileSync(modelPath, JSON.stringify(ws.model));
  const mcp = createMcpServer(app);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await mcp.connect(serverSide);
  const client = new Client({ name: "claude-code", version: "0" });
  await client.connect(clientSide);
  cleanup.push(() => client.close());
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await client.callTool({ name, arguments: args });
    return { text: (r.content as { text: string }[])[0]!.text, error: r.isError === true };
  };
  const opened = await call("codecivitas_open", { path: ws.slnPath });
  await waitFor(() => app.hub.modelStore !== null);
  const v = await FakeView.connect(/Window: (\S+)/.exec(opened.text)![1]!);
  cleanup.push(() => v.close());
  await v.next("city", (m) => m.city.stage === "full");
  return { ws, dir, app, v, call };
}

const lastTour = (v: FakeView): TourInfo | null => v.messages.filter((m): m is ServerMessage & { type: "tour" } => m.type === "tour").at(-1)?.tour ?? null;
const ONE = [{ text: "Billing is the heart of the core.", scene: { select: ["Shop.Billing"] } }];

describe("tours after the review", () => {
  it("saves a tour read from a reviewed file as the agent's, unchecked, and leaves the reviewed file as it is", async () => {
    const { dir, call } = await setup({ shop: EXAMPLE });
    expect((await call("codecivitas_tour", { do: "start", name: "shop" })).error).toBe(false);
    await call("codecivitas_tour", { do: "add", stations: [{ text: "One more, by the agent.", scene: { select: ["InvoiceService"] } }] });
    const saved = await call("codecivitas_tour", { do: "save", name: "shop-plus" });
    expect(saved.text).toMatch(/marked unchecked until a person reviews it/);
    const file = JSON.parse(readFileSync(join(dir, "shop-plus.tour.json"), "utf8"));
    expect(file).toMatchObject({ title: "Shop in five stops", origin: "agent", author: "Claude" });
    expect(file.stations).toHaveLength(6);
    expect(file.createdAt).not.toBe("2026-11-27T09:00:00Z");
    expect(Math.abs(Date.parse(file.createdAt) - Date.now())).toBeLessThan(60_000);
    // The reviewed file is untouched and cannot be replaced by the agent.
    expect(readFileSync(join(dir, "shop.tour.json"), "utf8")).toBe(EXAMPLE);
    expect((await call("codecivitas_tour", { do: "save", name: "shop" })).text).toMatch(/exists already/);
  });

  it("refuses a total that is no whole number, in start and in add", async () => {
    const { app, v, call } = await setup();
    const start = await call("codecivitas_tour", { do: "start", title: "T", stations: ONE, total: 2.5 });
    expect(start).toMatchObject({ error: true, text: "total must be a whole number of stations, 1 to 30." });
    expect(lastTour(v)).toBeNull();
    expect((await call("codecivitas_tour", { do: "start", title: "T", stations: ONE, total: 2 })).error).toBe(false);
    const add = await call("codecivitas_tour", { do: "add", stations: [{ text: "Two.", scene: { select: ["Invoice"] } }], total: 2.5 });
    expect(add).toMatchObject({ error: true, text: "total must be a whole number of stations, 1 to 30." });
    expect(lastTour(v)).toMatchObject({ total: 2, stations: [{}] });
    expect((await call("codecivitas_tour", { do: "add", stations: [{ text: "Two.", scene: { select: ["Invoice"] } }], total: 0 })).error).toBe(true);
    await call("codecivitas_tour", { do: "add", stations: [{ text: "Two.", scene: { select: ["Invoice"] } }] });
    await call("codecivitas_tour", { do: "next" });
    // At the last of the two planned stations the tour ends instead of waiting for half a station.
    expect((await call("codecivitas_tour", { do: "next" })).text).toBe("The tour has ended.");
    expect(app.tours.info).toMatchObject({ state: "ended", total: 2 });
  });

  it("refuses a typo in camera.frame as show does, and still takes a member there", async () => {
    const { app, call } = await setup();
    const show = await app.show({ camera: { frame: ["InvoiceServise"] } });
    const tour = await call("codecivitas_tour", { do: "start", title: "T", stations: [{ text: "Here.", scene: { select: ["InvoiceService"], camera: { frame: ["InvoiceServise"] } } }] });
    expect(tour.error).toBe(true);
    expect(tour.text).toBe(`Station 1: ${show.text}`);
    expect(tour.text).toMatch(/"InvoiceServise" not found/);
    // A member in the frame stands for its type: allowed, as before.
    const member = await call("codecivitas_tour", { do: "start", title: "T", stations: [{ text: "Here.", scene: { camera: { frame: ["InvoiceService.Issue"] } } }] });
    expect(member.error).toBe(false);
  });

  it("checks saved tours against a new model once its index is built, not inside the load", async () => {
    const ws = shopWorkspace();
    const dir = join(ws.dir, ".codecivitas", "tours");
    mkdirSync(dir, { recursive: true });
    // Two of its five stations name InvoiceService, which this model calls BillingService: outdated.
    writeFileSync(join(dir, "shop.tour.json"), EXAMPLE.replaceAll("InvoiceService", "BillingService"));
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, sources: false, chronicle: false });
    cleanup.push(() => app.close());
    const indexBuilt = () => (app.hub.modelStore as unknown as { shared: { index: unknown } } | null)?.shared.index != null;
    const v0 = await (async () => {
      await app.endpoint.start();
      const v = await FakeView.connect(app.url);
      cleanup.push(() => v.close());
      return v;
    })();
    await app.open(ws.modelPath);
    // Right after the load, before the warm-up of the index had a turn: not built, though a saved tour is there.
    expect(indexBuilt()).toBe(false);
    // The list is there at once; its count of outdated stations follows with the index, without a command.
    await waitFor(() => v0.messages.some((m) => m.type === "tours" && m.tours.some((t) => t.name === "shop" && t.stations === 5 && t.outdated === 3)));
    expect(indexBuilt()).toBe(true);
    // A view that attaches now gets the counted list at once.
    const v1 = await FakeView.connect(app.url);
    cleanup.push(() => v1.close());
    await waitFor(() => v1.messages.some((m) => m.type === "tours"));
    expect(v1.messages.find((m) => m.type === "tours")).toMatchObject({ tours: [{ name: "shop", outdated: 3 }] });
    expect(app.tours.tourFiles()).toMatchObject([{ name: "shop", outdated: 3 }]);
  });

  it("keeps title, seconds and texts of a station given over MCP, and starts a tour by the name it was saved under", async () => {
    const { v, call } = await setup();
    const started = await call("codecivitas_tour", {
      do: "start",
      title: "Plus",
      stations: [{ title: "The bill", seconds: 9, text: "Billing.", texts: [{ lang: "de", text: "Abrechnung." }], scene: { select: ["Shop.Billing"] } }],
    });
    expect(started.error).toBe(false);
    expect(lastTour(v)!.stations[0]).toMatchObject({ title: "The bill", seconds: 9, texts: [{ lang: "de", text: "Abrechnung." }] });
    expect((await call("codecivitas_tour", { do: "save", name: "Onboarding Plus" })).text).toMatch(/onboarding-plus\.tour\.json/);
    const again = await call("codecivitas_tour", { do: "start", name: "Onboarding Plus" });
    expect(again).toMatchObject({ error: false, text: expect.stringMatching(/^Tour "Plus" started with 1 of 1 stations/) });
    expect(lastTour(v)).toMatchObject({ file: "onboarding-plus" });
  });
});
