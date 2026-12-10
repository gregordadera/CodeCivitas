/**
 * "Share with the team" and the watch of the repository's shared files: the window writes the user's own bookmarks or
 * zoning into `.codecivitas/` beside the solution (the checks of the CLI export, never Git), and a pull is heard
 * without an analysis: shared bookmarks are read again quietly, a changed zoning is asked about, never taken.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BuildingForm, decodeCity, type Bookmark, type CityPackage, type ServerMessage, type ShareWhat } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { BOOKMARK_FILE, bookmarkFileOf, bookmarkFileText, readBookmarkFile } from "../src/bookmark-file.js";
import { gitRootOf, RepositoryFilesWatch, shareBookmarks, shareFilesOf, shareZoning } from "../src/share-files.js";
import { ZONING_FILE, zoningFileOf, zoningFileText } from "../src/zoning-file.js";
import { ZoningStore, type ZoningEntry } from "../src/zoning.js";
import { FakeView, shopWorkspace } from "./fixtures.js";

const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";
const RATES = "t:Shop.Core|Shop.Tax.RateProvider<TRegion>";
const AT = "2026-12-09T10:00:00.000Z";

const own = (name: string, extra: Partial<Bookmark> = {}): Bookmark => ({ name, select: [SERVICE], lens: "relations", focus: null, frame: [SERVICE], savedAt: AT, ...extra });
const plan = (form: string, reason = "sends the invoices"): ZoningEntry[] => [
  { target: SERVICE, name: "Shop.Billing.InvoiceService", kind: "class", user: { form, reason, at: AT } },
];

/** A shop in a Git repository of its own (a `.git` folder is enough: nothing here runs Git). */
function repo() {
  const ws = shopWorkspace();
  mkdirSync(join(ws.dir, ".git"));
  return ws;
}

describe("the files as the user finds them", () => {
  it("names them relative to the repository, and none for a model file or a network share", () => {
    const ws = repo();
    expect(gitRootOf(ws.dir)).toBe(ws.dir);
    expect(shareFilesOf(ws.slnPath)).toEqual({ bookmarks: ".codecivitas/bookmarks.json", zoning: ".codecivitas/zoning.json" });
    // A solution in a folder of the repository.
    const sub = join(ws.dir, "src", "App");
    mkdirSync(sub, { recursive: true });
    writeFileSync(join(sub, "App.sln"), "");
    expect(shareFilesOf(join(sub, "App.sln"))).toEqual({ bookmarks: "src/App/.codecivitas/bookmarks.json", zoning: "src/App/.codecivitas/zoning.json" });
    expect(shareFilesOf(ws.modelPath)).toBeNull();
    expect(shareFilesOf("\\\\server\\share\\Shop.sln")).toBeNull();
    expect(shareFilesOf(join(ws.dir, "gone", "Shop.sln"))).toBeNull();
  });
});

describe("sharing writes what the export writes", () => {
  it("bookmarks: written, then up to date; what the file holds stays; paths and the unreadable are left out", () => {
    const ws = repo();
    expect(shareBookmarks([], ws.dir, "Shop")).toEqual({ done: false, why: "nothing" });
    // Only the user's own: one listed from the repository is passed over.
    expect(shareBookmarks([own("shared", { fromRepository: true })], ws.dir, "Shop")).toEqual({ done: false, why: "nothing" });
    const first = shareBookmarks([own("Billing"), own("C:\\Users\\me\\private")], ws.dir, "Shop");
    expect(first).toMatchObject({ done: true, changed: true, file: { count: 1, added: ["Billing"], pathsLeftOut: 1 } });
    // The same bytes as the export of the CLI writes.
    expect(readFileSync(bookmarkFileOf(ws.dir), "utf8")).toBe(bookmarkFileText([own("Billing")], [], "Shop").text);
    expect(shareBookmarks([own("Billing")], ws.dir, "Shop")).toMatchObject({ done: true, changed: false });
    // Another member of the team adds theirs: the file keeps the first.
    expect(shareBookmarks([own("Taxes", { select: [RATES] })], ws.dir, "Shop")).toMatchObject({ done: true, changed: true, file: { count: 2, kept: 1 } });
    expect(readBookmarkFile(ws.dir, "Shop").bookmarks!.map((b) => b.name)).toEqual(["Billing", "Taxes"]);
    // Only bookmarks that name a path: nothing fits, nothing is written.
    expect(shareBookmarks([own("/home/me/x")], ws.dir, "Shop")).toEqual({ done: false, why: "none-fits", pathsLeftOut: 1 });
  });

  it("bookmarks: a file of the team that cannot be used, or holds what this version cannot read, is not overwritten", () => {
    const ws = repo();
    mkdirSync(join(ws.dir, ".codecivitas"));
    writeFileSync(bookmarkFileOf(ws.dir), "{ broken");
    expect(shareBookmarks([own("Billing")], ws.dir, "Shop")).toMatchObject({ done: false, why: "unusable" });
    expect(readFileSync(bookmarkFileOf(ws.dir), "utf8")).toBe("{ broken");
    writeFileSync(bookmarkFileOf(ws.dir), JSON.stringify({ schema: "codecivitas.bookmarks/0.1", bookmarks: [{ name: "x\u200Fy", select: [], lens: "relations", frame: [] }] }));
    expect(shareBookmarks([own("Billing")], ws.dir, "Shop")).toEqual({ done: false, why: "unreadable", skipped: 1 });
  });

  it("zoning: written without paths in its reasons, then up to date; nothing, or a folder that is a file, is refused", () => {
    const ws = repo();
    expect(shareZoning([], ws.dir, "Shop")).toMatchObject({ done: false, why: "nothing" });
    const r = shareZoning(plan("fire", "see C:\\Users\\me\\notes.txt"), ws.dir, "Shop");
    expect(r).toMatchObject({ done: true, changed: true, file: { types: 1, pathsLeftOut: 1 } });
    expect(readFileSync(zoningFileOf(ws.dir), "utf8")).not.toContain("Users");
    expect(shareZoning(plan("fire", "see C:\\Users\\me\\notes.txt"), ws.dir, "Shop")).toMatchObject({ done: true, changed: false });
    const other = shopWorkspace();
    writeFileSync(join(other.dir, ".codecivitas"), "a file, not a folder");
    expect(shareZoning(plan("fire"), other.dir, "Shop")).toMatchObject({ done: false, why: "not-written" });
  });
});

describe("the watch of the shared files", () => {
  it("hears a change once it stood still, once, and not what the server wrote itself", () => {
    const ws = repo();
    const heard: ShareWhat[] = [];
    const watch = new RepositoryFilesWatch(ws.dir, (what) => heard.push(what), { quietMs: 500 });
    watch.check(0);
    expect(heard).toEqual([]);
    // A pull writes the zoning: heard once it stood still for the quiet time.
    mkdirSync(join(ws.dir, ".codecivitas"));
    writeFileSync(zoningFileOf(ws.dir), zoningFileText(plan("fire"), "Shop").text);
    watch.check(1_000);
    watch.check(1_200);
    expect(heard).toEqual([]);
    watch.check(1_600);
    expect(heard).toEqual(["zoning"]);
    watch.check(5_000);
    expect(heard).toEqual(["zoning"]);
    // Written in steps: a second change during the quiet time starts it again.
    writeFileSync(bookmarkFileOf(ws.dir), bookmarkFileText([own("Billing")], [], "Shop").text);
    watch.check(6_000);
    writeFileSync(bookmarkFileOf(ws.dir), bookmarkFileText([own("Billing"), own("Taxes")], [], "Shop").text);
    watch.check(6_600);
    expect(heard).toEqual(["zoning"]);
    watch.check(7_200);
    expect(heard).toEqual(["zoning", "bookmarks"]);
    // What the server wrote itself is no news.
    shareBookmarks([own("Mine")], ws.dir, "Shop");
    watch.wrote("bookmarks");
    watch.check(8_000);
    watch.check(9_000);
    expect(heard).toEqual(["zoning", "bookmarks"]);
  });
});

describe("server: the window shares and hears a pull", () => {
  const cleanup: (() => Promise<void> | void)[] = [];
  afterEach(async () => {
    for (const c of cleanup.splice(0).reverse()) await c();
  });
  const waitFor = async (test: () => boolean, ms = 10_000) => {
    const end = Date.now() + ms;
    while (!test()) {
      if (Date.now() > end) throw new Error("timed out");
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  const formIn = (city: CityPackage, id: string) => {
    const i = city.strings.indexOf(id);
    for (let k = 0; k < city.nodeCount; k++) if (city.idRef[k] === i) return city.form![k]!;
    return null;
  };

  async function start() {
    const ws = repo();
    const lines: string[] = [];
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, pollMs: 50, sources: false, chronicle: false, log: (l) => lines.push(l), repositoryWatch: { pollMs: 40, quietMs: 60 } });
    cleanup.push(() => app.close());
    mkdirSync(dirname(app.modelPathFor(ws.slnPath)), { recursive: true });
    writeFileSync(app.modelPathFor(ws.slnPath), JSON.stringify(ws.model));
    const r = await app.open(ws.slnPath);
    await waitFor(() => app.hub.status.state === "ready" && app.hub.status.shareFiles !== undefined);
    const v = await FakeView.connect(r.url);
    cleanup.push(() => v.close());
    await v.next("city", (m) => m.city.stage === "full");
    let n = 0;
    const ask = async (m: Record<string, unknown>) => (await v.request({ ...m, requestId: `s${++n}` } as never)) as ServerMessage;
    return { ws, app, v, ask, lines, r };
  }

  it("names the files in the status, writes the bookmarks or the zoning on request, and refuses with a reason", async () => {
    const { ws, app, v, ask, lines, r } = await start();
    expect(app.hub.status.shareFiles).toEqual({ bookmarks: BOOKMARK_FILE, zoning: ZONING_FILE });
    // Nothing of the user's yet.
    expect(await ask({ type: "share", what: "bookmarks" })).toMatchObject({ type: "error", code: "share-refused", reason: "share-nothing", values: { what: "bookmarks" } });
    expect(await ask({ type: "share", what: "zoning" })).toMatchObject({ type: "error", code: "share-refused", reason: "share-nothing", values: { what: "zoning" } });
    expect(await ask({ type: "share", what: "tours" })).toMatchObject({ type: "error", code: "bad-share" });
    expect(existsSync(join(ws.dir, ".codecivitas"))).toBe(false);

    // Bookmarks: saved in the window, shared, listed as before (the own one hides the shared one of its name).
    v.send({ type: "bookmark.save", bookmark: { name: "Billing", select: [SERVICE], lens: "relations", focus: null, frame: [SERVICE] } });
    await v.next("bookmarks", (m) => m.bookmarks.length === 1);
    const shared = await ask({ type: "share", what: "bookmarks" });
    expect(shared).toEqual({ type: "shared", requestId: expect.any(String), what: "bookmarks", file: BOOKMARK_FILE, changed: true, count: 1, pathsLeftOut: 0, unreadable: 0 });
    expect(readBookmarkFile(ws.dir, "Shop").bookmarks!.map((b) => b.name)).toEqual(["Billing"]);
    expect(await ask({ type: "share", what: "bookmarks" })).toMatchObject({ type: "shared", changed: false, count: 1 });

    // Zoning: the user's own plan.
    app.zone([{ target: SERVICE, form: "fire" }], { by: "user" });
    const zoned = await ask({ type: "share", what: "zoning" });
    expect(zoned).toMatchObject({ type: "shared", what: "zoning", file: ZONING_FILE, changed: true, count: 1, pathsLeftOut: 0, unreadable: 0, lost: 0 });
    expect(readFileSync(zoningFileOf(ws.dir), "utf8")).toBe(zoningFileText(ZoningStore.open(ws.home, ws.slnPath).list(), "Shop").text);
    // The server's own writes are no news: no question about a changed zoning.
    await new Promise((r) => setTimeout(r, 300));
    expect(app.hub.status.zoningOrigin).toEqual({ plan: "own", repositoryEntries: 1 });
    // Only the two files: no Git, no index, nothing else in .codecivitas.
    expect(readdirSync(join(ws.dir, ".codecivitas")).sort()).toEqual(["bookmarks.json", "zoning.json"]);
    expect(readdirSync(join(ws.dir, ".git"))).toEqual([]);
    expect(lines.filter((l) => l.startsWith("share: wrote"))).toHaveLength(2);

    // A folder where the file should be: refused, said with the file.
    const blocked = zoningFileOf(ws.dir);
    rmSync(blocked);
    mkdirSync(blocked);
    app.zone([{ target: SERVICE, form: "police" }], { by: "user" });
    expect(await ask({ type: "share", what: "zoning" })).toMatchObject({ type: "error", code: "share-refused", reason: "share-not-written", values: { file: ZONING_FILE } });

    // A widget of the agent's host does not write into the repository.
    const widget = await FakeView.connect(r.url, {}, { host: "widget" });
    cleanup.push(() => widget.close());
    expect(await widget.request({ type: "share", requestId: "w1", what: "bookmarks" } as never)).toMatchObject({ type: "error", code: "no-solution" });
  });

  it("after a pull: shared bookmarks come quietly, a changed zoning is asked about and taken only on request", async () => {
    const { ws, app, v, ask } = await start();
    const shown = app.hub.modelStore!;
    // A pull brings shared bookmarks: every window gets them, no analysis runs.
    mkdirSync(join(ws.dir, ".codecivitas"));
    writeFileSync(bookmarkFileOf(ws.dir), bookmarkFileText([own("Taxes", { select: [RATES] })], [], "Shop").text);
    const list = await v.next("bookmarks", (m) => m.bookmarks.some((b) => b.name === "Taxes"));
    expect(list.bookmarks.find((b) => b.name === "Taxes")!.fromRepository).toBe(true);
    expect(app.hub.modelStore).toBe(shown);

    // A pull brings a zoning: the question, the city as it was.
    const cities = () => v.messages.filter((m) => m.type === "city").length;
    let seen = cities();
    writeFileSync(zoningFileOf(ws.dir), zoningFileText(plan("post"), "Shop").text);
    const asked = await v.next("model.status", (m) => m.status.zoningOrigin?.repositoryChanged !== undefined);
    expect(asked.status.zoningOrigin).toMatchObject({ plan: "own", repositoryEntries: 1, differs: true });
    await new Promise((r) => setTimeout(r, 300));
    expect(cities()).toBe(seen);
    expect(formIn(app.hub.modelStore!.city, SERVICE)).not.toBe(BuildingForm.Post);
    expect((await app.look()).text).toContain("the window asks the user whether to apply it");

    // Not now: the question goes for every window; the city stays.
    expect(await ask({ type: "zoning.origin", action: "later" })).toMatchObject({ type: "zoning.switched", action: "later" });
    await waitFor(() => app.hub.status.zoningOrigin?.repositoryChanged === undefined);
    expect(app.hub.status.zoningOrigin).toMatchObject({ differs: true });
    expect(await ask({ type: "zoning.origin", action: "later" })).toMatchObject({ type: "zoning.switched", action: "later" });

    // Another pull asks again; applying lays the city out with the repository's plan.
    writeFileSync(zoningFileOf(ws.dir), zoningFileText(plan("customs"), "Shop").text);
    await v.next("model.status", (m) => m.status.zoningOrigin?.repositoryChanged !== undefined);
    seen = cities();
    expect(await ask({ type: "zoning.origin", action: "adopt" })).toMatchObject({ type: "zoning.switched", action: "adopt", entries: 1, origin: { plan: "repository" } });
    const city = decodeCity((await v.next("city", () => cities() > seen)).city);
    expect(formIn(city, SERVICE)).toBe(BuildingForm.Customs);
    await waitFor(() => app.hub.status.zoningOrigin?.plan === "repository" && app.hub.status.zoningOrigin.repositoryChanged === undefined);
    // The repository's file stays as the pull left it.
    expect(readFileSync(zoningFileOf(ws.dir), "utf8")).toBe(zoningFileText(plan("customs"), "Shop").text);
  });

  it("names no files for a model file opened on its own, and refuses to share there", async () => {
    const ws = shopWorkspace();
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, pollMs: 50, sources: false, chronicle: false });
    cleanup.push(() => app.close());
    const r = await app.open(ws.modelPath);
    await waitFor(() => app.hub.status.state === "ready");
    expect(app.hub.status.shareFiles).toBeUndefined();
    const v = await FakeView.connect(r.url);
    cleanup.push(() => v.close());
    expect(await v.request({ type: "share", requestId: "m1", what: "bookmarks" } as never)).toMatchObject({ type: "error", code: "share-refused", reason: "share-no-folder" });
  });
});
