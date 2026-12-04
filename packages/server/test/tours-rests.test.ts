/**
 * Translations edited in the window, the pause while a person edits, a tour file that
 * changed on disk since it was opened, and project IDs as names in a saved file. The traps:
 * - A saved file read back with `readTour` keeps order, texts, translations (with their marks), scenes and symbols.
 * - A change on disk between opening and saving (a real write, as `git pull` makes it) is never overwritten unseen:
 *   the person's save is refused until it says `overwrite`, the agent's is refused; the same bytes again are no change.
 * - A reviewed tour that is edited afterwards is reviewed again only by the person's box.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { readTour, type ServerMessage, type TourEdit, type TourInfo } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { createMcpServer } from "../src/mcp.js";
import { FakeView, shopWorkspace } from "./fixtures.js";
import { validators } from "../../core/test/helpers.js";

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

type Save = { type: "tour.save"; name?: string; reviewed: boolean; author?: string; overwrite?: boolean };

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
  const url = /Window: (\S+)/.exec(opened.text)![1]!;
  const v = await FakeView.connect(url);
  cleanup.push(() => v.close());
  await v.next("city", (m) => m.city.stage === "full");
  let seq = 0;
  const send = async (message: { type: "tour.edit"; edit: TourEdit } | Save) => {
    const requestId = `r${++seq}`;
    const before = v.messages.length;
    v.send({ ...message, requestId } as never);
    await waitFor(() => v.messages.slice(before).some((m) => (m.type === "error" && m.requestId === requestId) || m.type === "tour.saved" || m.type === "tour"));
    await new Promise((r) => setTimeout(r, 30));
    const own = v.messages.slice(before);
    return { error: own.find((m): m is ServerMessage & { type: "error" } => m.type === "error" && m.requestId === requestId) ?? null, saved: own.find((m): m is ServerMessage & { type: "tour.saved" } => m.type === "tour.saved") ?? null };
  };
  return { ws, dir, app, v, url, call, send };
}

const lastTour = (v: FakeView): TourInfo | null => v.messages.filter((m): m is ServerMessage & { type: "tour" } => m.type === "tour").at(-1)?.tour ?? null;
const fileText = (dir: string, name: string) => readFileSync(join(dir, `${name}.tour.json`), "utf8");
const readFile = (dir: string, name: string) => readTour(JSON.parse(fileText(dir, name)));

describe("tours: translations, pause, disk changes, project names", () => {
  it("edits the translations of a station, marks them when its text changes, and saves them back exactly", async () => {
    const { dir, v, send } = await setup({ shop: EXAMPLE });
    await send({ type: "tour.edit", edit: { op: "open", file: "shop" } });
    const original = readFile(dir, "shop").tour!;
    // The text of station 3 changes: its two translations are to check now.
    await send({ type: "tour.edit", edit: { op: "station", index: 2, text: "The web controller calls the service.\n\nSo do the tests." } });
    expect(lastTour(v)!.stations[2]!.texts!.map((t) => t.stale)).toEqual([true, true]);
    // The person rewrites the German one, confirms the English one and adds a French one.
    const [de, en] = lastTour(v)!.stations[2]!.texts!;
    await send({ type: "tour.edit", edit: { op: "station", index: 2, texts: [{ lang: "de", text: "Der Controller ruft den Dienst auf.\n\nDie Tests auch." }, { lang: en!.lang, level: en!.level!, text: en!.text }, { lang: "fr", text: "Le contrôleur appelle le service." }] } });
    expect(lastTour(v)!.stations[2]!.texts).toEqual([{ lang: "de", text: "Der Controller ruft den Dienst auf.\n\nDie Tests auch." }, { lang: "en", level: "beginner", text: en!.text }, { lang: "fr", text: "Le contrôleur appelle le service." }]);
    expect(de!.stale).toBe(true);
    // Station 4 moves to the front.
    await send({ type: "tour.edit", edit: { op: "move", index: 3, to: 0 } });
    expect((await send({ type: "tour.save", reviewed: true, author: "Jane" })).saved).toMatchObject({ file: "shop", origin: "reviewed" });
    const raw = JSON.parse(fileText(dir, "shop"));
    const valid = validators().tour;
    expect(valid(raw), JSON.stringify(valid.errors)).toBe(true);
    const back = readTour(raw);
    expect(back.problems).toEqual([]);
    const t = back.tour!;
    expect(t).toMatchObject({ origin: "reviewed", author: "Jane", createdAt: original.createdAt });
    // Order, texts, translations, scenes and symbols as edited: the original order with station 4 in front.
    const order = [3, 0, 1, 2, 4];
    expect(t.stations.map((s) => s.title)).toEqual(order.map((i) => original.stations[i]!.title));
    expect(t.stations.map((s) => s.scene)).toEqual(order.map((i) => original.stations[i]!.scene));
    expect(t.stations.map((s) => s.symbols)).toEqual(order.map((i) => original.stations[i]!.symbols));
    expect(t.stations[3]!.text).toBe("The web controller calls the service.\n\nSo do the tests.");
    expect(t.stations[3]!.texts).toEqual(lastTour(v)!.stations[3]!.texts);
    // The file read back by the window's reader is the tour shown: saving it again would change nothing but the time.
    expect(lastTour(v)!.stations.map((s) => [s.text, s.texts])).toEqual(t.stations.map((s) => [s.text, s.texts]));
  });

  it("keeps the rule for a reviewed tour edited afterwards, and refuses a translation in the tour's own language", async () => {
    const { dir, v, send, call } = await setup({ shop: EXAMPLE });
    await send({ type: "tour.edit", edit: { op: "open", file: "shop" } });
    expect(lastTour(v)).toMatchObject({ origin: "reviewed", author: "Shop team" });
    expect((await send({ type: "tour.edit", edit: { op: "station", index: 2, texts: [{ lang: "en", text: "Same language." }] } })).error).toMatchObject({ code: "bad-tour", message: expect.stringMatching(/language and level of the tour/) });
    await send({ type: "tour.edit", edit: { op: "station", index: 2, texts: [{ lang: "de", text: "Neu." }] } });
    // Saved without the box: no longer reviewed. With it: reviewed by the person who ticked it.
    expect((await send({ type: "tour.save", reviewed: false })).saved).toMatchObject({ origin: "agent" });
    expect(readFile(dir, "shop").tour).toMatchObject({ origin: "agent", author: "Shop team" });
    expect((await send({ type: "tour.save", reviewed: true, author: "Max" })).saved).toMatchObject({ origin: "reviewed" });
    expect(readFile(dir, "shop").tour).toMatchObject({ origin: "reviewed", author: "Max" });
    // No tool call can review: the agent's save of it is the agent's.
    expect((await call("codecivitas_tour", { do: "save", name: "shop-copy" })).error).toBe(false);
    expect(readFile(dir, "shop-copy").tour!.origin).toBe("agent");
  });

  it("pauses for the editing with its own reason, which the agent reads", async () => {
    const { v, send, call } = await setup({ shop: EXAMPLE });
    expect((await call("codecivitas_tour", { do: "start", name: "shop" })).error).toBe(false);
    expect(lastTour(v)).toMatchObject({ state: "playing" });
    await send({ type: "tour.edit", edit: { op: "tour", title: "Shop, edited" } });
    expect(lastTour(v)).toMatchObject({ state: "paused", pausedBy: "edit" });
    expect((await call("codecivitas_tour", { do: "status" })).text).toMatch(/paused: the user is editing the tour in the window; resume plays this station again/);
    // Paused by the button, then edited: the reason is the editing now. A question of the user stays the reason.
    v.send({ type: "tour.control", action: "resume" });
    await waitFor(() => lastTour(v)?.state === "playing");
    v.send({ type: "tour.control", action: "pause" });
    await waitFor(() => lastTour(v)?.pausedBy === "button");
    await send({ type: "tour.edit", edit: { op: "tour", level: "beginner" } });
    expect(lastTour(v)).toMatchObject({ state: "paused", pausedBy: "edit" });
    v.send({ type: "tour.question", text: "Why?" });
    await waitFor(() => lastTour(v)?.pausedBy === "question");
    await send({ type: "tour.edit", edit: { op: "tour", level: "architect" } });
    expect(lastTour(v)).toMatchObject({ state: "paused", pausedBy: "question", level: "architect" });
  });

  it("refuses to save over a file changed on disk since it was opened, until the person says overwrite", async () => {
    const { dir, v, send, call } = await setup({ shop: EXAMPLE });
    await send({ type: "tour.edit", edit: { op: "open", file: "shop" } });
    await send({ type: "tour.edit", edit: { op: "station", index: 0, text: "Mine: four projects." } });
    // The same bytes written again (a checkout that changes nothing): no change, the save goes through.
    writeFileSync(join(dir, "shop.tour.json"), EXAMPLE);
    expect((await send({ type: "tour.save", reviewed: true, author: "Jane" })).saved).toMatchObject({ file: "shop" });
    expect(lastTour(v)!.fileChanged).toBeUndefined();
    // Now a real change between the save and the next one, as git pull makes it.
    await send({ type: "tour.edit", edit: { op: "station", index: 1, text: "Mine: billing." } });
    const theirs = EXAMPLE.replace("Shop in five stops", "Shop, as the team has it now");
    writeFileSync(join(dir, "shop.tour.json"), theirs);
    const refused = await send({ type: "tour.save", reviewed: true, author: "Jane" });
    expect(refused.saved).toBeNull();
    expect(refused.error).toMatchObject({ code: "bad-tour", message: expect.stringMatching(/^\.codecivitas\/tours\/shop\.tour\.json changed on disk since it was opened here \(for example by git pull\)\. Overwrite it/) });
    expect(lastTour(v)).toMatchObject({ file: "shop", fileChanged: "changed", edited: "unsaved" });
    // Their version is untouched; the agent hears of it too.
    expect(fileText(dir, "shop")).toBe(theirs);
    expect((await call("codecivitas_look", {})).text).toMatch(/Its file shop changed on disk since it was read here/);
    // Overwrite: the person's version is written, the mark goes.
    expect((await send({ type: "tour.save", reviewed: true, author: "Jane", overwrite: true })).saved).toMatchObject({ file: "shop", origin: "reviewed" });
    expect(readFile(dir, "shop").tour!.stations.map((s) => s.text).slice(0, 2)).toEqual(["Mine: four projects.", "Mine: billing."]);
    expect(lastTour(v)!.fileChanged).toBeUndefined();
  });

  it("notices a change on disk when the tours are listed, takes the version on disk when opened again, and tells a removal", async () => {
    const { dir, v, url, send } = await setup({ shop: EXAMPLE });
    await send({ type: "tour.edit", edit: { op: "open", file: "shop" } });
    await send({ type: "tour.edit", edit: { op: "station", index: 0, text: "Mine." } });
    const theirs = EXAMPLE.replace("Four projects make up the shop.", "Five projects make up the shop.");
    writeFileSync(join(dir, "shop.tour.json"), theirs);
    // A window that attaches lists the tours again: the change is seen before anybody saves.
    const w = await FakeView.connect(url);
    cleanup.push(() => w.close());
    await waitFor(() => lastTour(v)?.fileChanged === "changed");
    // And back to what was read here: no change any more.
    writeFileSync(join(dir, "shop.tour.json"), EXAMPLE);
    const w2 = await FakeView.connect(url);
    cleanup.push(() => w2.close());
    await waitFor(() => lastTour(v)?.fileChanged === undefined);
    // Their version again; "open the version on disk" is opening it again: their text, no mark, no edits.
    writeFileSync(join(dir, "shop.tour.json"), theirs);
    await send({ type: "tour.edit", edit: { op: "open", file: "shop" } });
    expect(lastTour(v)!.stations[0]!.text).toMatch(/^Five projects make up the shop./);
    expect(lastTour(v)!.fileChanged).toBeUndefined();
    expect(lastTour(v)!.edited).toBeUndefined();
    // Removed on disk: the save says so; overwrite writes it back.
    await send({ type: "tour.edit", edit: { op: "station", index: 0, text: "Mine again." } });
    rmSync(join(dir, "shop.tour.json"));
    expect((await send({ type: "tour.save", reviewed: false })).error).toMatchObject({ code: "bad-tour", message: expect.stringMatching(/was removed on disk/) });
    expect(lastTour(v)!.fileChanged).toBe("removed");
    expect((await send({ type: "tour.save", reviewed: false, overwrite: true })).saved).toMatchObject({ file: "shop" });
    expect(readFile(dir, "shop").tour!.stations[0]!.text).toBe("Mine again.");
  });

  it("refuses the agent's save over its own file changed on disk since", async () => {
    const { dir, call } = await setup();
    await call("codecivitas_tour", { do: "start", title: "Shop", stations: [{ text: "Billing.", scene: { select: ["Shop.Billing"] } }] });
    expect((await call("codecivitas_tour", { do: "save", name: "mine" })).error).toBe(false);
    // Saving again what it wrote itself is allowed, as before.
    expect((await call("codecivitas_tour", { do: "save", name: "mine" })).error).toBe(false);
    const theirs = fileText(dir, "mine").replace('"title": "Shop"', '"title": "Shop, by a person"');
    writeFileSync(join(dir, "mine.tour.json"), theirs);
    const again = await call("codecivitas_tour", { do: "save", name: "mine" });
    expect(again).toMatchObject({ error: true, text: expect.stringMatching(/changed on disk since it was read or saved here .*so it is not replaced\. Start it by name \(do "start", name "mine"\) to read the version on disk, then save under "mine" to replace it/) });
    expect(fileText(dir, "mine")).toBe(theirs);
    // The way out it names: start it by name, then save under the same name replaces the file.
    expect((await call("codecivitas_tour", { do: "start", name: "mine" })).error).toBe(false);
    const replaced = await call("codecivitas_tour", { do: "save", name: "mine" });
    expect(replaced).toMatchObject({ error: false, text: expect.stringMatching(/^Replaced \.codecivitas\/tours\/mine\.tour\.json/) });
    expect(JSON.parse(fileText(dir, "mine")).title).toBe("Shop, by a person");
    // Removed on disk: refused once with that reason, the next save writes it anew.
    rmSync(join(dir, "mine.tour.json"));
    expect((await call("codecivitas_tour", { do: "save", name: "mine" })).text).toMatch(/was removed on disk .*Save again to write it anew under "mine"/);
    expect((await call("codecivitas_tour", { do: "save", name: "mine" })).error).toBe(false);
    expect(JSON.parse(fileText(dir, "mine")).title).toBe("Shop, by a person");
  });

  it("does not replace a reviewed file the agent only started, and says what to do instead", async () => {
    const { dir, call } = await setup();
    await call("codecivitas_tour", { do: "start", title: "Shop", stations: [{ text: "Billing.", scene: { select: ["Shop.Billing"] } }] });
    await call("codecivitas_tour", { do: "save", name: "rev" });
    const reviewed = fileText(dir, "rev").replace('"origin": "agent"', '"origin": "reviewed"');
    writeFileSync(join(dir, "rev.tour.json"), reviewed);
    await call("codecivitas_tour", { do: "start", name: "rev" });
    const refused = await call("codecivitas_tour", { do: "save", name: "rev" });
    expect(refused).toMatchObject({ error: true, text: expect.stringMatching(/a person reviewed it, so the agent does not replace it: save under another name/) });
    expect(fileText(dir, "rev")).toBe(reviewed);
    expect((await call("codecivitas_tour", { do: "save", name: "rev-2" })).error).toBe(false);
  });

  it("writes project IDs as project names where the name finds the same project, like type IDs", async () => {
    const { dir, send, call } = await setup();
    await call("codecivitas_tour", { do: "start", title: "Shop", stations: [{ text: "The core.", scene: { select: ["Shop.Billing"] } }] });
    await send({ type: "tour.edit", edit: { op: "scene", index: 0, scene: { select: ["p:Shop.Core", "t:Shop.Core|Shop.Billing.InvoiceService"], camera: { frame: ["p:Shop.Web"] }, marks: [{ at: "p:Shop.Core", text: "the core" }] } } });
    expect((await send({ type: "tour.save", name: "projects", reviewed: false })).error).toBeNull();
    const text = fileText(dir, "projects");
    expect(text).not.toContain("p:Shop.");
    const back = readFile(dir, "projects").tour!;
    expect(back.stations[0]!.scene).toEqual({ select: ["Shop.Core", "Shop.Billing.InvoiceService"], camera: { frame: ["Shop.Web"] }, marks: [{ at: "Shop.Core", text: "the core" }] });
    // An ID the model does not know stays as it is (the station is outdated, not renamed).
    await send({ type: "tour.edit", edit: { op: "scene", index: 0, scene: { select: ["p:Gone"] } } });
    await send({ type: "tour.save", reviewed: false, overwrite: false });
    expect(readFile(dir, "projects").tour!.stations[0]!.scene.select).toEqual(["p:Gone"]);
  });
});
