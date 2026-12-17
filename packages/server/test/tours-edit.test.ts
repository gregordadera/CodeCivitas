/**
 * A person edits and reviews a tour in the window and saves it with the solution. The traps
 * this test is about:
 * - A saved file must read back through `readTour` with the same meaning: order, texts, scenes, symbols.
 * - Only the window sets "reviewed": no tool call can, and the agent's later `add` or `save` makes the tour its own again.
 * - Saving never replaces another tour's file and never writes through a link.
 */
import { mkdirSync, readFileSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { readTour, type ServerMessage, type TourEdit, type TourInfo, type ViewState } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { createMcpServer } from "../src/mcp.js";
import { FakeView, shopWorkspace } from "./fixtures.js";
import { validators } from "../../core/test/helpers.js";

const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";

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

async function setup(tours: Record<string, string> = {}) {
  const ws = shopWorkspace();
  const dir = join(ws.dir, ".codecivitas", "tours");
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(tours)) writeFileSync(join(dir, `${name}.tour.json`), text);
  const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, ackTimeoutMs: 1500, pollMs: 30, sources: false, chronicle: false });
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
  let seq = 0;
  /** Sends a message of the editor and waits for what the server answers to it (a `tour`, `tour.saved` or an error). */
  const send = async (message: { type: "tour.edit"; edit: TourEdit } | { type: "tour.save"; name?: string; reviewed: boolean; author?: string }) => {
    const requestId = `r${++seq}`;
    const before = v.messages.length;
    v.send({ ...message, requestId } as never);
    await waitFor(() => v.messages.slice(before).some((m) => (m.type === "error" && m.requestId === requestId) || m.type === "tour.saved" || m.type === "tour"));
    // The tour message of an accepted edit comes to every view; a refusal comes alone.
    await new Promise((r) => setTimeout(r, 30));
    const own = v.messages.slice(before);
    return { error: own.find((m): m is ServerMessage & { type: "error" } => m.type === "error" && m.requestId === requestId) ?? null, saved: own.find((m): m is ServerMessage & { type: "tour.saved" } => m.type === "tour.saved") ?? null };
  };
  return { ws, dir, app, v, call, send };
}

const lastTour = (v: FakeView): TourInfo | null => v.messages.filter((m): m is ServerMessage & { type: "tour" } => m.type === "tour").at(-1)?.tour ?? null;
const lastTours = (v: FakeView) => v.messages.filter((m): m is ServerMessage & { type: "tours" } => m.type === "tours").at(-1) ?? null;
const readFile = (dir: string, name: string) => readTour(JSON.parse(readFileSync(join(dir, `${name}.tour.json`), "utf8")));

const THREE = [
  { text: "Four projects make up the shop.", scene: { camera: { frame: [], distance: "land" } }, symbols: ["Shop.Core", "Shop.Web"] },
  { text: "Billing is the heart of the core.", scene: { select: ["Shop.Billing"] }, symbols: ["InvoiceService"] },
  { text: "Issue makes an invoice.", scene: { select: ["InvoiceService"], open: { symbol: "InvoiceService.Issue" } }, symbols: ["InvoiceService.Issue"] },
];

describe("editing and reviewing a tour in the window", () => {
  it("edits the agent's tour (text, title, order, delete, scene, add, tour title and level) and pauses it while it plays", async () => {
    const { app, v, call, send } = await setup();
    expect((await call("codecivitas_tour", { do: "start", title: "Shop", stations: THREE })).error).toBe(false);
    expect(lastTour(v)).toMatchObject({ state: "playing", index: 0 });
    expect((await send({ type: "tour.edit", edit: { op: "station", index: 1, text: "  Billing **issues** invoices.\r\n\r\n\r\nSecond paragraph.  ", title: "Billing" } })).error).toBeNull();
    // An edit while it plays: the tour waits for the user.
    expect(lastTour(v)).toMatchObject({ state: "paused", pausedBy: "edit", edited: "unsaved" });
    expect(lastTour(v)!.stations[1]).toMatchObject({ title: "Billing", text: "Billing **issues** invoices.\n\nSecond paragraph." });
    await send({ type: "tour.edit", edit: { op: "move", index: 2, to: 0 } });
    expect(lastTour(v)!.stations.map((s) => s.text)).toEqual(["Issue makes an invoice.", "Four projects make up the shop.", "Billing **issues** invoices.\n\nSecond paragraph."]);
    // The current station moved along with its place.
    expect(lastTour(v)!.index).toBe(1);
    await send({ type: "tour.edit", edit: { op: "delete", index: 1 } });
    expect(lastTour(v)!.stations).toHaveLength(2);
    // The view's own scene, with an ID, becomes the scene of a station ("use this view").
    await send({ type: "tour.edit", edit: { op: "scene", index: 0, scene: { select: [SERVICE], lens: "relations", focus: { direction: "in", depth: 1, rest: "dim" }, bogus: 1 } as never } });
    expect(app.tours.info!.stations[0]!.title).toBe("InvoiceService");
    await send({ type: "tour.edit", edit: { op: "add", after: 0, scene: { select: ["Shop.Web.Program"] }, text: "Every request starts here." } });
    expect(lastTour(v)!.stations.map((s) => s.text)[1]).toBe("Every request starts here.");
    expect(lastTour(v)).toMatchObject({ index: 1, total: 3 });
    await send({ type: "tour.edit", edit: { op: "tour", title: "Shop, checked", level: "beginner" } });
    expect(lastTour(v)).toMatchObject({ title: "Shop, checked", level: "beginner", origin: "agent" });
    // Showing a station: paused there, its scene sent as a tour scene, its text not started.
    const scenes = v.messages.filter((m) => m.type === "scene" && m.origin === "tour").length;
    await send({ type: "tour.edit", edit: { op: "show", index: 2 } });
    await waitFor(() => v.messages.filter((m) => m.type === "scene" && m.origin === "tour").length > scenes);
    expect(lastTour(v)).toMatchObject({ index: 2, state: "paused", pausedBy: "edit" });
    // The agent reads that a person edits the tour.
    const look = await call("codecivitas_look", {});
    expect(look.text).toMatch(/The user is editing this tour in the window/);
  });

  it("refuses edits that would break the tour, with reasons and the request id", async () => {
    const { v, call, send } = await setup();
    expect((await send({ type: "tour.edit", edit: { op: "delete", index: 0 } })).error).toMatchObject({ code: "no-tour", reason: "tour-edit-none" });
    await call("codecivitas_tour", { do: "start", title: "One", stations: THREE.slice(0, 1) });
    expect((await send({ type: "tour.edit", edit: { op: "delete", index: 0 } })).error).toMatchObject({ code: "bad-tour", message: "A tour keeps at least one station." });
    expect((await send({ type: "tour.edit", edit: { op: "station", index: 0, text: "   " } })).error).toMatchObject({ code: "bad-tour", message: "A station needs a text: what does it explain?" });
    expect((await send({ type: "tour.edit", edit: { op: "station", index: 4, text: "x" } })).error).toMatchObject({ code: "bad-tour" });
    expect((await send({ type: "tour.edit", edit: { op: "nope" } as never })).error).toMatchObject({ code: "bad-tour" });
    expect((await send({ type: "tour.edit", edit: { op: "tour", title: "" } })).error).toMatchObject({ code: "bad-tour", message: "A tour needs a title." });
    expect((await send({ type: "tour.save", reviewed: true })).error).toMatchObject({ code: "bad-tour", message: "This tour has no file yet: give it a name to save it as a new file.", reason: "tour-no-file" });
    // A refusal whose sentence has no reason yet (written in core) goes without one: the window shows the English text.
    expect((await send({ type: "tour.edit", edit: { op: "tour", title: "" } })).error).not.toHaveProperty("reason");
    expect(lastTour(v)!.stations).toHaveLength(1);
  });

  it("saves a reviewed tour that reads back with the same meaning, IDs as names, detours left out", async () => {
    const { dir, v, call, send } = await setup();
    await call("codecivitas_tour", { do: "start", title: "Shop", stations: THREE });
    // A detour of the agent is not saved.
    await call("codecivitas_tour", { do: "branch", stations: [{ text: "A detour.", scene: { select: ["Invoice"] } }] });
    await send({ type: "tour.edit", edit: { op: "scene", index: 2, scene: { select: [SERVICE], marks: [{ at: SERVICE, text: "here" }], open: { symbol: SERVICE } } } });
    const r = await send({ type: "tour.save", name: "Shop Tour!", reviewed: true, author: "  Jane\nDoe  " });
    expect(r.error).toBeNull();
    expect(r.saved).toMatchObject({ file: "shop-tour", origin: "reviewed" });
    const text = readFileSync(join(dir, "shop-tour.tour.json"), "utf8");
    const raw = JSON.parse(text);
    // The file passes the schema and lists its fields in the usual order.
    const valid = validators().tour;
    expect(valid(raw), JSON.stringify(valid.errors)).toBe(true);
    expect(Object.keys(raw)).toEqual(["schema", "title", "lang", "level", "origin", "solutionName", "author", "draftedBy", "createdAt", "updatedAt", "stations"]);
    // The land it is for (world contract B-1, 3.4): the solution's name.
    expect(raw).toMatchObject({ origin: "reviewed", solutionName: "Shop", author: "Jane Doe", draftedBy: expect.any(String) });
    expect(text).not.toContain("t:Shop.Core|");
    const back = readTour(raw);
    expect(back.problems).toEqual([]);
    const info = lastTour(v)!;
    const planned = info.stations.filter((s) => !s.branch);
    expect(back.tour!.stations.map((s) => s.text)).toEqual(planned.map((s) => s.text));
    expect(back.tour!.stations[0]!.symbols).toEqual(["Shop.Core", "Shop.Web"]);
    expect(back.tour!.stations[1]!.scene).toEqual({ select: ["Shop.Billing.InvoiceService"], open: { symbol: "Shop.Billing.InvoiceService" }, marks: [{ at: "Shop.Billing.InvoiceService", text: "here" }] });
    // Read again by the window's reader it is the same tour: saving it again changes nothing but the time.
    expect(info).toMatchObject({ origin: "reviewed", author: "Jane Doe", file: "shop-tour", edited: "saved" });
    expect(lastTours(v)!.tours.find((t) => t.name === "shop-tour")).toMatchObject({ origin: "reviewed", author: "Jane Doe", stations: 3, outdated: 0, problems: 0 });
    // The agent hears it was reviewed.
    expect((await call("codecivitas_look", {})).text).toMatch(/Tour "Shop" \(reviewed by "Jane Doe".*\n.*saved it as shop-tour, with its wording marked as reviewed by a person/);
  });

  it("keeps the author of the draft when a person reviews it, and drops it when the agent takes the tour over", async () => {
    const { dir, v, call, send } = await setup();
    await call("codecivitas_tour", { do: "start", title: "Shop", stations: THREE });
    const agent = lastTour(v)!.author!;
    expect(agent).toBeTruthy();
    expect(lastTour(v)!.draftedBy).toBeUndefined();
    expect((await send({ type: "tour.save", name: "drafted", reviewed: true, author: "Jane Doe" })).error).toBeNull();
    expect(readFile(dir, "drafted").tour).toMatchObject({ origin: "reviewed", author: "Jane Doe", draftedBy: agent });
    expect(lastTour(v)).toMatchObject({ origin: "reviewed", author: "Jane Doe", draftedBy: agent });
    await waitFor(() => lastTours(v)?.tours.some((t) => t.name === "drafted") === true);
    expect(lastTours(v)!.tours.find((t) => t.name === "drafted")).toMatchObject({ author: "Jane Doe", draftedBy: agent });
    expect((await call("codecivitas_look", {})).text).toContain(`(reviewed by "Jane Doe", drafted by "${agent}"`);
    // A second review by another person keeps the draft author; the reviewer changes.
    expect((await send({ type: "tour.save", reviewed: true, author: "Max" })).error).toBeNull();
    expect(readFile(dir, "drafted").tour).toMatchObject({ author: "Max", draftedBy: agent });
    // Saved without the check: no longer reviewed, both names stay.
    await send({ type: "tour.edit", edit: { op: "station", index: 0, text: "Four projects, one shop." } });
    expect((await send({ type: "tour.save", reviewed: false })).error).toBeNull();
    expect(readFile(dir, "drafted").tour).toMatchObject({ origin: "agent", author: "Max", draftedBy: agent });
    // Reviewed again, then the agent adds a station: the tour is the agent's draft again, no draft author.
    expect((await send({ type: "tour.save", reviewed: true, author: "Jane Doe" })).error).toBeNull();
    expect(lastTour(v)).toMatchObject({ origin: "reviewed", author: "Jane Doe", draftedBy: agent });
    expect((await call("codecivitas_tour", { do: "add", stations: [{ text: "One more.", scene: { select: ["Invoice"] }, symbols: ["Invoice"] }] })).error).toBe(false);
    await waitFor(() => lastTour(v)?.origin === "agent");
    const after = lastTour(v)!;
    expect(after).toMatchObject({ origin: "agent", author: agent });
    expect(after.draftedBy).toBeUndefined();
    // The agent's save never writes a draft author.
    expect((await call("codecivitas_tour", { do: "save", name: "agent-copy" })).error).toBe(false);
    const copy = JSON.parse(readFileSync(join(dir, "agent-copy.tour.json"), "utf8"));
    expect(copy).toMatchObject({ origin: "agent", author: agent });
    expect(copy.draftedBy).toBeUndefined();
  });

  it("saves to the tour's own file, never over another tour's, and never through a link", async () => {
    const { dir, ws, v, send, app } = await setup({ shop: EXAMPLE, other: EXAMPLE.replace("Shop in five stops", "Other") });
    expect((await send({ type: "tour.edit", edit: { op: "open", file: "shop" } })).error).toBeNull();
    expect(lastTour(v)).toMatchObject({ file: "shop", origin: "reviewed", state: "paused", pausedBy: "edit", index: 0 });
    await send({ type: "tour.edit", edit: { op: "station", index: 0, text: "Four projects, one shop." } });
    // Not reviewed this time: an edited reviewed tour is no longer reviewed.
    const own = await send({ type: "tour.save", reviewed: false });
    expect(own.saved).toMatchObject({ file: "shop", origin: "agent" });
    const shop = readFile(dir, "shop");
    expect(shop.tour).toMatchObject({ origin: "agent", author: "Shop team", createdAt: "2026-11-27T09:00:00Z" });
    expect(shop.tour!.stations[0]!.text).toBe("Four projects, one shop.");
    expect(shop.tour!.updatedAt).toBeDefined();
    // The same name typed again is its own file too.
    expect((await send({ type: "tour.save", name: "shop", reviewed: true })).saved).toMatchObject({ file: "shop", origin: "reviewed" });
    expect(readFile(dir, "shop").tour).toMatchObject({ origin: "reviewed", author: "user" });
    // Another tour's file stays as it is.
    const before = readFileSync(join(dir, "other.tour.json"), "utf8");
    expect((await send({ type: "tour.save", name: "Other", reviewed: true })).error).toMatchObject({ code: "bad-tour", message: 'A saved tour "other" exists already; choose another name.' });
    expect(readFileSync(join(dir, "other.tour.json"), "utf8")).toBe(before);
    // A tours folder that is a link is not written through.
    const outside = join(ws.dir, "..", `${ws.dir.split(/[\\/]/).pop()}-outside`);
    mkdirSync(outside, { recursive: true });
    const solution = join(ws.dir, "linked");
    mkdirSync(solution, { recursive: true });
    let linked = true;
    try {
      symlinkSync(outside, join(solution, ".codecivitas"), "junction");
    } catch {
      linked = false;
    }
    if (linked) {
      const opts = (app.tours as unknown as { options: { solutionDir: () => string | null } }).options;
      const real = opts.solutionDir;
      opts.solutionDir = () => solution;
      expect((await send({ type: "tour.save", name: "escape", reviewed: true })).error).toMatchObject({ code: "bad-tour" });
      expect(existsSync(join(outside, "tours", "escape.tour.json"))).toBe(false);
      opts.solutionDir = real;
    }
  });

  it("lets no tool call set reviewed, and makes a reviewed tour the agent's again when the agent adds or saves", async () => {
    const { dir, v, call, send } = await setup();
    // A field "origin" in the tool call is no way to "reviewed".
    const start = await call("codecivitas_tour", { do: "start", title: "Shop", stations: THREE, origin: "reviewed" });
    if (!start.error) expect(lastTour(v)!.origin).toBe("agent");
    if (start.error) await call("codecivitas_tour", { do: "start", title: "Shop", stations: THREE });
    expect((await call("codecivitas_tour", { do: "save", name: "shop" })).error).toBe(false);
    expect(readFile(dir, "shop").tour!.origin).toBe("agent");
    // The person reviews it and saves it to its file.
    expect((await send({ type: "tour.save", reviewed: true, author: "Jane" })).saved).toMatchObject({ file: "shop", origin: "reviewed" });
    expect(readFile(dir, "shop").tour).toMatchObject({ origin: "reviewed", author: "Jane" });
    // The agent adds a station: its wording is unchecked again, at once in the window.
    await call("codecivitas_tour", { do: "add", stations: [{ text: "One more.", scene: { select: ["Invoice"] } }] });
    await waitFor(() => lastTour(v)?.origin === "agent");
    expect(lastTour(v)).toMatchObject({ origin: "agent", author: "Claude" });
    // And its save writes the agent's tour into the file it wrote itself before.
    expect((await call("codecivitas_tour", { do: "save", name: "shop" })).error).toBe(false);
    const file = readFile(dir, "shop").tour!;
    expect(file).toMatchObject({ origin: "agent", author: "Claude" });
    expect(file.updatedAt).toBeUndefined();
    expect(file.stations).toHaveLength(4);
  });

  it("lets the agent's save turn a reviewed tour it did not add to back into its own", async () => {
    const { dir, call, send, v } = await setup();
    await call("codecivitas_tour", { do: "start", title: "Shop", stations: THREE });
    await call("codecivitas_tour", { do: "save", name: "shop" });
    await send({ type: "tour.edit", edit: { op: "station", index: 0, text: "Edited by a person." } });
    await send({ type: "tour.save", reviewed: true, author: "Jane" });
    expect(lastTour(v)!.origin).toBe("reviewed");
    await call("codecivitas_tour", { do: "save", name: "shop" });
    const file = readFile(dir, "shop").tour!;
    expect(file).toMatchObject({ origin: "agent", author: "Claude" });
    // The person's words stay; only who answers for them changed.
    expect(file.stations[0]!.text).toBe("Edited by a person.");
    await waitFor(() => lastTour(v)?.origin === "agent");
    expect(lastTour(v)).toMatchObject({ origin: "agent", author: "Claude" });
  });

  it("lists broken files and the check of each tour (corrections, symbols gone) for the panel", async () => {
    const stale = EXAMPLE.replaceAll("Shop.Billing.InvoiceService", "Shop.Billing.Gone").replace('"scene": { "camera"', '"scene": { "zoom": 3, "camera"').replace('"title": "The land",', '"title": "The land",');
    const { v } = await setup({ shop: EXAMPLE, stale, broken: "{ not json", other: JSON.stringify({ schema: "codecivitas.model/0.1" }) });
    await waitFor(() => (lastTours(v)?.tours.find((t) => t.name === "stale")?.missing?.length ?? 0) > 0);
    const m = lastTours(v)!;
    expect(m.tours.map((t) => t.name)).toEqual(["shop", "stale"]);
    expect(m.tours[0]).not.toHaveProperty("notes");
    expect(m.tours[1]).toMatchObject({ problems: 1, notes: ["Station 1: scene: 1 unknown field left out."], missing: ["Shop.Billing.Gone"] });
    expect(m.broken).toEqual([
      { name: "broken", problem: expect.stringMatching(/^Not valid JSON/) },
      { name: "other", problem: 'Not a tour of CodeCivitas (schema "codecivitas.model/0.1").' },
    ]);
  });

  it("does not take an edit for a navigation input of the user", async () => {
    const { app, v, call, send } = await setup();
    await call("codecivitas_tour", { do: "start", title: "Shop", stations: THREE });
    await send({ type: "tour.edit", edit: { op: "tour", title: "Shop 2" } });
    expect(lastTour(v)).toMatchObject({ state: "paused", pausedBy: "edit" });
    // The tour resumes from the bar and plays on; the edit did not mark the user as busy for the agent's steps.
    v.send({ type: "tour.control", action: "resume" });
    await waitFor(() => lastTour(v)?.state === "playing");
    const state: ViewState = { scene: app.hub.scene, userActiveAt: 0, lastActions: [], inView: [] };
    v.send({ type: "state", state });
    expect((await call("codecivitas_tour", { do: "next" })).text).toMatch(/^Station 2\/3/);
  });
});
