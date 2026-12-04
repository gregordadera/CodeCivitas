/**
 * A tour a person composes in the window: `tour.edit` `new` starts it from the view with a title
 * and a first text. The traps this test is about:
 * - Nothing is written before the person saves: no half tour on disk, also when the next new tour replaces it.
 * - Two tours composed one after the other and saved are two files that read back on their own, also for a server
 *   started anew.
 * - The words are the person's: reviewed, never named after the agent.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { readTour, type ServerMessage, type TourEdit, type TourInfo } from "@codecivitas/core";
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

type Workspace = ReturnType<typeof shopWorkspace>;

/** A server on the shop solution with one window; `ws` given: the same solution and home again (a restart). */
async function setup(ws: Workspace = shopWorkspace()) {
  const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, ackTimeoutMs: 1500, pollMs: 30, sources: false, chronicle: false });
  cleanup.push(() => app.close());
  const modelPath = app.modelPathFor(ws.slnPath);
  mkdirSync(dirname(modelPath), { recursive: true });
  writeFileSync(modelPath, JSON.stringify(ws.model));
  const mcp = createMcpServer(app);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await mcp.connect(serverSide);
  const client = new Client({ name: "codex", version: "0" });
  await client.connect(clientSide);
  cleanup.push(() => client.close());
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await client.callTool({ name, arguments: args });
    return { text: (r.content as { text: string }[])[0]!.text, error: r.isError === true };
  };
  const opened = await call("codecivitas_open", { path: ws.slnPath });
  await waitFor(() => app.hub.modelStore !== null);
  const url = /Window: (\S+)/.exec(opened.text)![1]!;
  const v = await FakeView.connect(url);
  cleanup.push(() => v.close());
  await v.next("city", (m) => m.city.stage === "full");
  let seq = 0;
  const send = async (message: { type: "tour.edit"; edit: TourEdit } | { type: "tour.save"; name?: string; reviewed: boolean; author?: string }) => {
    const requestId = `r${++seq}`;
    const before = v.messages.length;
    v.send({ ...message, requestId } as never);
    await waitFor(() => v.messages.slice(before).some((m) => (m.type === "error" && m.requestId === requestId) || m.type === "tour.saved" || m.type === "tour"));
    await new Promise((r) => setTimeout(r, 30));
    const own = v.messages.slice(before);
    return { error: own.find((m): m is ServerMessage & { type: "error" } => m.type === "error" && m.requestId === requestId) ?? null, saved: own.find((m): m is ServerMessage & { type: "tour.saved" } => m.type === "tour.saved") ?? null };
  };
  const dir = join(ws.dir, ".codecivitas", "tours");
  return { ws, dir, app, v, call, send, url };
}

const lastTour = (v: FakeView): TourInfo | null => v.messages.filter((m): m is ServerMessage & { type: "tour" } => m.type === "tour").at(-1)?.tour ?? null;
const lastTours = (v: FakeView) => v.messages.filter((m): m is ServerMessage & { type: "tours" } => m.type === "tours").at(-1) ?? null;
const files = (dir: string) => (existsSync(dir) ? readdirSync(dir).sort() : []);

describe("a tour composed in the window", () => {
  it("refuses a new tour without title or text, and holds a new one unsaved, paused at its first station", async () => {
    const { dir, v, send } = await setup();
    expect((await send({ type: "tour.edit", edit: { op: "new", title: "  ", scene: {}, text: "Text." } })).error).toMatchObject({ code: "bad-tour", message: "A tour needs a title." });
    expect((await send({ type: "tour.edit", edit: { op: "new", title: "Mine", scene: {}, text: " " } })).error).toMatchObject({ code: "bad-tour", message: "A station needs a text: what does it explain?" });
    expect((await send({ type: "tour.edit", edit: { op: "new", title: "Mine", scene: {}, text: "x", lang: "not a tag" } as never })).error).toMatchObject({ code: "bad-tour" });
    expect(lastTour(v)).toBeNull();
    const r = await send({ type: "tour.edit", edit: { op: "new", title: " Billing\nfirst ", scene: { select: [SERVICE] }, text: "Invoices start here.", lang: "de", level: "beginner" } });
    expect(r.error).toBeNull();
    const t = lastTour(v)!;
    expect(t).toMatchObject({ title: "Billing first", lang: "de", level: "beginner", origin: "reviewed", edited: "unsaved", state: "paused", pausedBy: "edit", index: 0, total: 1 });
    expect(t.file).toBeUndefined();
    expect(t.author).toBeUndefined();
    expect(t.stations.map((s) => s.text)).toEqual(["Invoices start here."]);
    // The city shows the first station; nothing lies on disk.
    await v.next("scene", (m) => m.origin === "tour");
    expect(files(dir)).toEqual([]);
  });

  it("tells the agent in look that it is the user's own and not saved; after the save, who reviewed it", async () => {
    const { call, send } = await setup();
    await send({ type: "tour.edit", edit: { op: "new", title: "Billing", scene: { select: [SERVICE] }, text: "Invoices start here." } });
    const before = (await call("codecivitas_look", {})).text;
    expect(before).toContain(`Tour "Billing" (the user's own, composed in the window, not saved yet, developer, en)`);
    expect(before).not.toContain("written by the user");
    expect(before).not.toMatch(/Tour "Billing" \(reviewed/);
    expect(before).toContain("The user composed this tour in the window");
    expect(before).toContain('If you add stations (do "add") or save it (do "save"), it counts as yours');
    // Not the line for a tour the agent planned and the user edits.
    expect(before).not.toContain("may differ from what you planned");
    // The person saves it: the description of a reviewed tour, as before.
    expect((await send({ type: "tour.save", name: "billing", reviewed: true, author: "Jane" })).error).toBeNull();
    const after = (await call("codecivitas_look", {})).text;
    expect(after).toContain('Tour "Billing" (reviewed by "Jane", developer, en, file billing)');
    expect(after).not.toContain("composed in the window, not saved yet");
    expect(after).toContain("The user edited this tour in the window and saved it as billing, with its wording marked as reviewed by a person.");
  });

  it("calls the user's unsaved tour the agent's once the agent adds a station", async () => {
    const { call, send } = await setup();
    await send({ type: "tour.edit", edit: { op: "new", title: "Billing", scene: { select: [SERVICE] }, text: "Invoices start here." } });
    const added = await call("codecivitas_tour", { do: "add", stations: [{ text: "Then the web front.", scene: { select: ["Shop.Web"] } }] });
    expect(added.error).toBe(false);
    const look = (await call("codecivitas_look", {})).text;
    expect(look).toMatch(/Tour "Billing" \(by an agent, unchecked wording, developer, en\)/);
    expect(look).not.toContain("composed in the window, not saved yet");
  });

  it("takes a walk over in one edit: all stations with scenes, titles and evidence, saved and read back", async () => {
    const ws = shopWorkspace();
    const { dir, v, send, call } = await setup(ws);
    const scene = (at: string) => ({ select: [SERVICE], lens: "path" as const, path: "between" as const, focus: null, camera: { frame: [at], distance: "building" as const } });
    const WEB = "Shop.Web";
    // A station without a text refuses all of it: no tour, nothing on disk.
    const bad = await send({ type: "tour.edit", edit: { op: "new", title: "Walk", scene: scene(SERVICE), text: "Start.", more: [{ scene: scene(WEB), text: " " }] } });
    expect(bad.error).toMatchObject({ code: "bad-tour", message: "Station 2 needs a text: what does it explain?" });
    expect(lastTour(v)).toBeNull();
    const edit: TourEdit = {
      op: "new",
      title: "Von InvoiceService nach Web",
      scene: scene(SERVICE),
      text: "Der Weg beginnt bei `InvoiceService`.",
      stationTitle: "1. InvoiceService",
      symbols: [SERVICE],
      more: [
        { scene: scene(WEB), text: "Station 2 von 3: weiter zu `Web`. Seine Dokumentation: Die Webseite.", title: "2. Web", symbols: [WEB, SERVICE] },
        { scene: scene(SERVICE), text: "Station 3 von 3: zurück.", title: "3. InvoiceService", symbols: [SERVICE] },
      ],
      lang: "de",
    };
    expect((await send({ type: "tour.edit", edit })).error).toBeNull();
    const t = lastTour(v)!;
    expect(t).toMatchObject({ title: "Von InvoiceService nach Web", lang: "de", origin: "reviewed", edited: "unsaved", state: "paused", pausedBy: "edit", index: 0, total: 3 });
    expect(t.stations.map((s) => s.title)).toEqual(["1. InvoiceService", "2. Web", "3. InvoiceService"]);
    expect(t.stations[1]!.symbols.length).toBe(2);
    expect(files(dir)).toEqual([]);
    const look = (await call("codecivitas_look", {})).text;
    expect(look).toContain("(the user's own, composed in the window, not saved yet, developer, de)");
    expect(look).toContain("or by taking over a walk along a path");
    // Saved by the person: one file with every station as it was taken over.
    expect((await send({ type: "tour.save", name: "walk", reviewed: true, author: "Jane" })).saved).toMatchObject({ file: "walk", origin: "reviewed" });
    const raw = JSON.parse(readFileSync(join(dir, "walk.tour.json"), "utf8"));
    expect(validators().tour(raw)).toBe(true);
    const saved = readTour(raw).tour!;
    expect(saved).toMatchObject({ origin: "reviewed", author: "Jane", lang: "de" });
    expect(saved.draftedBy).toBeUndefined();
    expect(saved.stations.map((s) => [s.title, s.text, s.scene.camera?.frame, s.scene.lens, s.scene.path, s.symbols])).toEqual([
      ["1. InvoiceService", "Der Weg beginnt bei `InvoiceService`.", ["Shop.Billing.InvoiceService"], "path", "between", ["Shop.Billing.InvoiceService"]],
      ["2. Web", "Station 2 von 3: weiter zu `Web`. Seine Dokumentation: Die Webseite.", [WEB], "path", "between", [WEB, "Shop.Billing.InvoiceService"]],
      ["3. InvoiceService", "Station 3 von 3: zurück.", ["Shop.Billing.InvoiceService"], "path", "between", ["Shop.Billing.InvoiceService"]],
    ]);
    // Started from the list again: three stations, nothing outdated.
    await waitFor(() => (lastTours(v)?.tours.find((f) => f.name === "walk")?.stations ?? 0) === 3);
    expect(lastTours(v)!.tours.find((f) => f.name === "walk")).toMatchObject({ outdated: 0, origin: "reviewed" });
  });

  it("keeps where a walk taken over came from beside the unsaved tour, for a window loaded anew, never in the file", async () => {
    const { dir, v, send, call, url } = await setup();
    const walk: TourEdit = { op: "new", title: "Walk", scene: { select: [SERVICE] }, text: "The way starts here.", stationTitle: "InvoiceService", more: [{ scene: { select: ["Shop.Web"] }, text: "On to the web.", title: "Web" }], madeFrom: "walk" };
    expect((await send({ type: "tour.edit", edit: walk })).error).toBeNull();
    expect(lastTour(v)).toMatchObject({ madeFrom: "walk", edited: "unsaved", origin: "reviewed" });
    // An edit keeps it; a window loaded anew hears it with the tour.
    await send({ type: "tour.edit", edit: { op: "station", index: 1, title: "The web" } });
    expect(lastTour(v)!.madeFrom).toBe("walk");
    const again = await FakeView.connect(url);
    cleanup.push(() => again.close());
    await waitFor(() => lastTour(again) !== null);
    expect(lastTour(again)).toMatchObject({ madeFrom: "walk", title: "Walk" });
    const look = (await call("codecivitas_look", {})).text;
    expect(look).toContain("(the user's own, taken over from a walk along a path, not saved yet, developer, en)");
    expect(look).toContain("The user took this tour over from a walk along a path of the lens Path in the window");
    // Saved: the person's tour; the file has no word of it, and the tour says it no more.
    expect((await send({ type: "tour.save", name: "walk", reviewed: true, author: "Jane" })).saved).toMatchObject({ file: "walk" });
    expect(lastTour(v)!.madeFrom).toBeUndefined();
    expect(readFileSync(join(dir, "walk.tour.json"), "utf8")).not.toContain("madeFrom");
    // A tour composed from views has none; an unknown word is refused.
    await send({ type: "tour.edit", edit: { op: "new", title: "Mine", scene: {}, text: "One." } });
    expect(lastTour(v)).toMatchObject({ title: "Mine" });
    expect(lastTour(v)!.madeFrom).toBeUndefined();
    const bad = await send({ type: "tour.edit", edit: { ...walk, madeFrom: "ranking" } as unknown as TourEdit });
    expect(bad.error).toMatchObject({ code: "bad-tour", message: "madeFrom must be walk." });
  });

  it("writes nothing for a new tour the next new tour replaces", async () => {
    const { dir, v, send } = await setup();
    await send({ type: "tour.edit", edit: { op: "new", title: "Draft", scene: {}, text: "One." } });
    const first = lastTour(v)!.id;
    await send({ type: "tour.edit", edit: { op: "add", scene: { select: [SERVICE] }, text: "Two." } });
    await send({ type: "tour.edit", edit: { op: "new", title: "Other", scene: {}, text: "Again." } });
    expect(lastTour(v)).toMatchObject({ title: "Other", edited: "unsaved" });
    expect(lastTour(v)!.id).not.toBe(first);
    expect(files(dir)).toEqual([]);
  });

  it("saves two composed tours as two files that read back on their own after a restart", async () => {
    const ws = shopWorkspace();
    const first = await setup(ws);
    const { dir, v, send } = first;
    // The first tour: two stations, the second moved before the first, saved by a person with a name.
    await send({ type: "tour.edit", edit: { op: "new", title: "Billing", scene: { select: [SERVICE] }, text: "The invoice service.", stationTitle: "Service" } });
    await send({ type: "tour.edit", edit: { op: "add", scene: { camera: { frame: [], distance: "land" } }, text: "The whole shop." } });
    await send({ type: "tour.edit", edit: { op: "move", index: 1, to: 0 } });
    const a = await send({ type: "tour.save", name: "billing", reviewed: true, author: "Jane" });
    expect(a.error).toBeNull();
    expect(a.saved).toMatchObject({ file: "billing", origin: "reviewed" });
    // The second tour, composed right after it: a new tour, not the first one changed.
    await send({ type: "tour.edit", edit: { op: "new", title: "Web", scene: { select: ["Shop.Web"] }, text: "The web front." } });
    expect(lastTour(v)).toMatchObject({ title: "Web", edited: "unsaved" });
    expect(lastTour(v)!.file).toBeUndefined();
    const b = await send({ type: "tour.save", name: "web", reviewed: true });
    expect(b.saved).toMatchObject({ file: "web", origin: "reviewed" });
    expect(files(dir)).toEqual(["billing.tour.json", "web.tour.json"]);
    const valid = validators().tour;
    for (const name of ["billing", "web"]) {
      const raw = JSON.parse(readFileSync(join(dir, `${name}.tour.json`), "utf8"));
      expect(valid(raw), JSON.stringify(valid.errors)).toBe(true);
      // A person's own words: reviewed by that person, no draft author, no agent.
      expect(raw.draftedBy).toBeUndefined();
      expect(raw.author).not.toMatch(/codex/i);
    }
    const billing = readTour(JSON.parse(readFileSync(join(dir, "billing.tour.json"), "utf8"))).tour!;
    expect(billing).toMatchObject({ title: "Billing", origin: "reviewed", author: "Jane" });
    expect(billing.stations.map((s) => s.text)).toEqual(["The whole shop.", "The invoice service."]);
    expect(billing.stations[1]).toMatchObject({ title: "Service", scene: { select: ["Shop.Billing.InvoiceService"] } });
    const web = readTour(JSON.parse(readFileSync(join(dir, "web.tour.json"), "utf8"))).tour!;
    expect(web).toMatchObject({ title: "Web", origin: "reviewed", author: "user" });
    expect(web.stations.map((s) => s.text)).toEqual(["The web front."]);
    // A server started anew lists both, each with its own stations.
    for (const f of cleanup.splice(0).reverse()) await f();
    const again = await setup(ws);
    await waitFor(() => (lastTours(again.v)?.tours.length ?? 0) === 2);
    expect(lastTours(again.v)!.tours.map((t) => [t.name, t.title, t.stations, t.origin]).sort()).toEqual([["billing", "Billing", 2, "reviewed"], ["web", "Web", 1, "reviewed"]]);
  });
});
