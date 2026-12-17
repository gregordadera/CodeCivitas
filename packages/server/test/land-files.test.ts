/**
 * The shared files of a land in its repository (world contract B-1, 3.4): they lie in the folder of the entry, a
 * solution's or the folder a model file was opened with (`--source`), never one the model names. Two lands in one
 * folder keep apart: the second writes `bookmarks.<name>.json` and `zoning.<name>.json`. A solution alone in its folder
 * reads and writes `bookmarks.json` and `zoning.json`, as always.
 */

import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Bookmark, Model, ServerMessage, ShareWhat } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { BOOKMARK_FILE, bookmarkFileText, bookmarkFileToWrite, readBookmarkFile, repositoryBookmarks, writeBookmarkFile } from "../src/bookmark-file.js";
import { entryNameOf, entryNameSlug, namedLandFile } from "../src/land-files.js";
import { RepositoryFilesWatch, shareBookmarks, shareFilesOf, shareZoning } from "../src/share-files.js";
import { solutionKeyOf } from "../src/store.js";
import { landPlaceOf, readZoningFile, repositoryZoningReader, ZONING_FILE, zoningFileText, zoningFileToWrite } from "../src/zoning-file.js";
import type { ZoningEntry } from "../src/zoning.js";
import { FakeView, shopWorkspace } from "./fixtures.js";

const AT = "2026-12-15T10:00:00.000Z";
const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";
const MODULE = "t:@shop/web|src/orders/order.service";
const mark = (name: string, id: string): Bookmark => ({ name, select: [id], lens: "relations", focus: null, frame: [id], savedAt: AT });
const plan = (target: string, form = "fire"): ZoningEntry[] => [{ target, name: target.slice(2), kind: "class", user: { form, at: AT } }];

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

describe("the name of an entry and its file", () => {
  it("a solution by its file name without ending, any other entry with it, a folder as .", () => {
    const ws = shopWorkspace();
    expect(landPlaceOf(ws.slnPath)).toEqual({ dir: ws.dir, name: "Shop" });
    expect(entryNameOf(join(ws.dir, "package.json"))).toBe("package.json");
    expect(entryNameOf(ws.dir)).toBe(".");
    expect(entryNameSlug("Shop")).toBe("shop");
    expect(entryNameSlug("tsconfig.app.json")).toBe("tsconfig.app");
    expect(entryNameSlug("shop.model.json")).toBe("shop");
    expect(entryNameSlug(".json")).toBe("_");
    expect(entryNameSlug(".")).toBe("_folder");
    expect(entryNameSlug("My App (2).model.json")).toBe("my_app__2_");
    expect(entryNameSlug("..")).toBe("__");
    expect(namedLandFile("bookmarks", "package.json")).toBe(".codecivitas/bookmarks.package.json");
    expect(namedLandFile("zoning", "shop.model.json")).toBe(".codecivitas/zoning.shop.json");
    expect(namedLandFile("bookmarks", "Shop.Model.JSON")).toBe(".codecivitas/bookmarks.shop.json");
    expect(namedLandFile("zoning", ".")).toBe(".codecivitas/zoning._folder.json");
  });

  it("a model file has its place only from the call, never from the model", () => {
    const ws = shopWorkspace();
    const model = join(ws.dir, "web.model.json");
    expect(landPlaceOf(model)).toBeNull();
    expect(landPlaceOf(model, null)).toBeNull();
    expect(landPlaceOf(model, ws.dir)).toEqual({ dir: ws.dir, name: "web.model.json" });
    expect(landPlaceOf(model, "relative/folder")).toBeNull();
    expect(landPlaceOf(model, "\\\\server\\share\\repo")).toBeNull();
    expect(landPlaceOf("shopmono", ws.dir)).toBeNull();
    // A solution keeps its own folder, whatever folder came with the call.
    expect(landPlaceOf(ws.slnPath, join(ws.dir, "src"))).toEqual({ dir: ws.dir, name: "Shop" });
  });

  it("the key of a model file that names its solution by a name, not a path, is the model file itself", () => {
    const ws = shopWorkspace();
    // A C# model beside its solution: the solution's lists, as always.
    expect(solutionKeyOf(ws.model, ws.modelPath)).toBe(ws.slnPath);
    const named = { ...ws.model, source: { ...ws.model.source, solution: "shopmono" } } as Model;
    expect(solutionKeyOf(named, ws.modelPath)).toBe(ws.modelPath);
  });
});

describe("two lands in one folder", () => {
  /** `Shop.sln` with its shared files, and a TypeScript land opened from a model file with the same folder. */
  function folder() {
    const ws = shopWorkspace();
    // A repository of its own (a `.git` folder is enough: nothing here runs Git).
    mkdirSync(join(ws.dir, ".git"));
    const shop = landPlaceOf(ws.slnPath)!;
    const web = landPlaceOf(join(ws.dir, "web.model.json"), ws.dir)!;
    return { ws, shop, web };
  }

  it("a solution alone reads and writes bookmarks.json and zoning.json, as always", () => {
    const { ws, shop } = folder();
    expect(bookmarkFileToWrite(shop)).toBe(BOOKMARK_FILE);
    expect(zoningFileToWrite(shop)).toBe(ZONING_FILE);
    expect(shareBookmarks([mark("Billing", SERVICE)], ws.dir, shop.name)).toMatchObject({ done: true, target: BOOKMARK_FILE });
    expect(shareZoning(plan(SERVICE), ws.dir, shop.name)).toMatchObject({ done: true, target: ZONING_FILE });
    expect(readdirSync(join(ws.dir, ".codecivitas")).sort()).toEqual(["bookmarks.json", "zoning.json"]);
    expect(readBookmarkFile(ws.dir, shop.name)).toMatchObject({ file: BOOKMARK_FILE, bookmarks: [{ name: "Billing" }] });
    expect(shareFilesOf(shop)).toEqual({ bookmarks: BOOKMARK_FILE, zoning: ZONING_FILE });
  });

  it("the second land writes its own files and reads only them; the first keeps its own", () => {
    const { ws, shop, web } = folder();
    shareBookmarks([mark("Billing", SERVICE)], ws.dir, shop.name);
    shareZoning(plan(SERVICE), ws.dir, shop.name);
    const shopBookmarks = readFileSync(join(ws.dir, ".codecivitas", "bookmarks.json"), "utf8");
    const shopZoning = readFileSync(join(ws.dir, ".codecivitas", "zoning.json"), "utf8");

    // The files of the folder name Shop: the second land reads nothing of them and names its own files to write.
    expect(readBookmarkFile(ws.dir, web.name)).toMatchObject({ bookmarks: null, other: true, file: BOOKMARK_FILE });
    expect(readZoningFile(ws.dir, web.name)).toMatchObject({ entries: null, other: true, file: ZONING_FILE });
    expect(bookmarkFileToWrite(web)).toBe(".codecivitas/bookmarks.web.json");
    expect(zoningFileToWrite(web)).toBe(".codecivitas/zoning.web.json");
    expect(shareFilesOf(web)).toEqual({ bookmarks: ".codecivitas/bookmarks.web.json", zoning: ".codecivitas/zoning.web.json" });

    expect(shareBookmarks([mark("Orders", MODULE)], ws.dir, web.name)).toMatchObject({ done: true, changed: true, target: ".codecivitas/bookmarks.web.json" });
    expect(shareZoning(plan(MODULE), ws.dir, web.name)).toMatchObject({ done: true, changed: true, target: ".codecivitas/zoning.web.json" });
    const own = JSON.parse(readFileSync(join(ws.dir, ".codecivitas", "bookmarks.web.json"), "utf8")) as Record<string, unknown>;
    expect(own.solutionName).toBe("web.model.json");
    expect(readBookmarkFile(ws.dir, web.name)).toMatchObject({ file: ".codecivitas/bookmarks.web.json", bookmarks: [{ name: "Orders" }] });
    expect(readZoningFile(ws.dir, web.name)).toMatchObject({ file: ".codecivitas/zoning.web.json", entries: [{ target: MODULE }] });

    // Shop's files are as they were, and Shop reads them, not the second land's.
    expect(readFileSync(join(ws.dir, ".codecivitas", "bookmarks.json"), "utf8")).toBe(shopBookmarks);
    expect(readFileSync(join(ws.dir, ".codecivitas", "zoning.json"), "utf8")).toBe(shopZoning);
    expect(readBookmarkFile(ws.dir, shop.name)).toMatchObject({ file: BOOKMARK_FILE, bookmarks: [{ name: "Billing" }] });
    expect(readZoningFile(ws.dir, shop.name).entries!.map((e) => e.target)).toEqual([SERVICE]);
    // Writing again goes into the same files.
    expect(shareBookmarks([mark("Orders", MODULE), mark("More", MODULE)], ws.dir, web.name)).toMatchObject({ done: true, target: ".codecivitas/bookmarks.web.json" });
    expect(shareBookmarks([mark("Taxes", SERVICE)], ws.dir, shop.name)).toMatchObject({ done: true, target: BOOKMARK_FILE });
  });

  it("a file of the folder that names no land is read by every land and written by the first who shares", () => {
    const { ws, shop, web } = folder();
    mkdirSync(join(ws.dir, ".codecivitas"));
    const text = JSON.stringify({ schema: "codecivitas.bookmarks/0.1", bookmarks: [{ name: "Old", select: [SERVICE], lens: "relations", focus: null, frame: [SERVICE] }] });
    writeFileSync(join(ws.dir, ".codecivitas", "bookmarks.json"), text);
    expect(readBookmarkFile(ws.dir, shop.name).bookmarks!.map((b) => b.name)).toEqual(["Old"]);
    expect(readBookmarkFile(ws.dir, web.name).bookmarks!.map((b) => b.name)).toEqual(["Old"]);
    expect(bookmarkFileToWrite(web)).toBe(BOOKMARK_FILE);
    // Written with the land's name: from now on it is that land's.
    expect(shareBookmarks([mark("Orders", MODULE)], ws.dir, web.name)).toMatchObject({ done: true, target: BOOKMARK_FILE });
    expect(readBookmarkFile(ws.dir, shop.name)).toMatchObject({ bookmarks: null, other: true });
    expect(bookmarkFileToWrite(shop)).toBe(".codecivitas/bookmarks.shop.json");
  });

  it("a land's own file that names another land (one spelling for two names) is never overwritten", () => {
    const { ws } = folder();
    const web = { dir: ws.dir, name: "web_model.json" };
    const other = { dir: ws.dir, name: "web model.json" };
    expect(namedLandFile("bookmarks", other.name)).toBe(namedLandFile("bookmarks", web.name));
    mkdirSync(join(ws.dir, ".codecivitas"));
    writeBookmarkFile(ws.dir, bookmarkFileText([mark("Theirs", MODULE)], [], other.name).text, namedLandFile("bookmarks", web.name));
    const before = readFileSync(join(ws.dir, ".codecivitas", "bookmarks.web_model.json"), "utf8");
    expect(shareBookmarks([mark("Mine", MODULE)], ws.dir, web.name)).toMatchObject({ done: false, why: "unusable", file: ".codecivitas/bookmarks.web_model.json" });
    writeFileSync(join(ws.dir, ".codecivitas", "zoning.web_model.json"), zoningFileText(plan(MODULE), other.name).text);
    expect(shareZoning(plan(MODULE, "police"), ws.dir, web.name)).toMatchObject({ done: false, why: "not-written" });
    expect(readFileSync(join(ws.dir, ".codecivitas", "bookmarks.web_model.json"), "utf8")).toBe(before);
    expect(readZoningFile(ws.dir, other.name).entries![0]!.user!.form).toBe("fire");
  });

  it("the writers write nothing but the files of a land", () => {
    const { ws } = folder();
    expect(() => writeBookmarkFile(ws.dir, "{}", ".codecivitas/../escape.json")).toThrow(/no bookmark file/);
    expect(() => writeBookmarkFile(ws.dir, "{}", ".codecivitas/zoning.json")).toThrow(/no bookmark file/);
    expect(existsSync(join(ws.dir, "escape.json"))).toBe(false);
  });

  it("the readers and the watch hear the land's own file come", () => {
    const { ws, shop, web } = folder();
    shareBookmarks([mark("Billing", SERVICE)], ws.dir, shop.name);
    shareZoning(plan(SERVICE), ws.dir, shop.name);
    const shared = repositoryBookmarks(web)!;
    const zoning = repositoryZoningReader(web)!;
    expect(shared()).toEqual([]);
    expect(zoning()).toBeNull();
    const heard: ShareWhat[] = [];
    const watch = new RepositoryFilesWatch(web, (what) => heard.push(what), { quietMs: 100 });
    // A pull brings the second land's files.
    writeFileSync(join(ws.dir, ".codecivitas", "bookmarks.web.json"), bookmarkFileText([mark("Orders", MODULE)], [], web.name).text);
    writeFileSync(join(ws.dir, ".codecivitas", "zoning.web.json"), zoningFileText(plan(MODULE), web.name).text);
    watch.check(1_000);
    watch.check(2_000);
    expect(heard.sort()).toEqual(["bookmarks", "zoning"]);
    expect(shared()!.map((b) => b.name)).toEqual(["Orders"]);
    expect(zoning()!.map((e) => e.target)).toEqual([MODULE]);
  });
});

describe("server: a TypeScript model opened with its folder shares into that folder", () => {
  const FIXTURE = new URL("../../core/test/fixtures/ts-shop/", import.meta.url);

  it("names its own files beside a solution's, writes them on request and lists what they hold", async () => {
    const root = mkdtempSync(join(tmpdir(), "codecivitas-land-"));
    const repo = join(root, "repo");
    cpSync(new URL("project/", FIXTURE), repo, { recursive: true });
    mkdirSync(join(repo, ".git"));
    const modelPath = join(root, "shop.model.json");
    cpSync(new URL("shop.model.json", FIXTURE), modelPath);
    // A solution in the same folder already shares its bookmarks there.
    writeFileSync(join(repo, "Shop.sln"), "");
    shareBookmarks([mark("Billing", SERVICE)], repo, "Shop");
    const shopFile = readFileSync(join(repo, ".codecivitas", "bookmarks.json"), "utf8");

    const app = new CodeCivitasServer({ home: join(root, ".home"), openBrowser: false, pollMs: 50, sources: false, chronicle: false, repositoryWatch: { pollMs: 40, quietMs: 60 } });
    cleanup.push(() => app.close());
    const r = await app.open(modelPath, { sourceDir: repo });
    const end = Date.now() + 10_000;
    while (!(app.hub.status.state === "ready" && app.hub.status.shareFiles !== undefined)) {
      if (Date.now() > end) throw new Error("timed out");
      await new Promise((done) => setTimeout(done, 20));
    }
    // The lists are the model file's, never the name the model gives (`shopmono`).
    expect(app.hub.status.solution).toBe(modelPath);
    // Shop shares no zoning: the folder's file is free, and this land would write it.
    expect(app.hub.status.shareFiles).toEqual({ bookmarks: ".codecivitas/bookmarks.shop.json", zoning: ".codecivitas/zoning.json" });
    const v = await FakeView.connect(r.url);
    cleanup.push(() => v.close());
    // Shop's bookmark is not this land's.
    expect((await v.next("bookmarks")).bookmarks).toEqual([]);

    v.send({ type: "bookmark.save", bookmark: { name: "Orders", select: [MODULE], lens: "relations", focus: null, frame: [MODULE] } });
    await v.next("bookmarks", (m) => m.bookmarks.length === 1);
    const shared = (await v.request({ type: "share", requestId: "b1", what: "bookmarks" } as never)) as ServerMessage;
    expect(shared).toMatchObject({ type: "shared", what: "bookmarks", file: ".codecivitas/bookmarks.shop.json", changed: true, count: 1 });
    expect(readBookmarkFile(repo, "shop.model.json").bookmarks!.map((b) => b.name)).toEqual(["Orders"]);
    expect(readFileSync(join(repo, ".codecivitas", "bookmarks.json"), "utf8")).toBe(shopFile);

    // A pull changes the land's file: the list follows without an analysis.
    writeFileSync(join(repo, ".codecivitas", "bookmarks.shop.json"), bookmarkFileText([mark("Orders", MODULE), mark("Pages", "t:@shop/web|app/(shop)/page")], [], "shop.model.json").text);
    const list = await v.next("bookmarks", (m) => m.bookmarks.some((b) => b.name === "Pages"));
    expect(list.bookmarks.find((b) => b.name === "Pages")!.fromRepository).toBe(true);
  });
});

describe("tours of two lands in one folder (3.4, rule 3)", () => {
  const tour = (title: string, solutionName?: string) =>
    JSON.stringify({ schema: "codecivitas.tour/0.1", title, lang: "en", level: "developer", origin: "reviewed", ...(solutionName ? { solutionName } : {}), stations: [{ title: "The land", scene: { camera: { frame: [], distance: "land" } }, text: "All of it." }] });
  function toursIn(dir: string) {
    mkdirSync(join(dir, ".codecivitas", "tours"), { recursive: true });
    writeFileSync(join(dir, ".codecivitas", "tours", "shop.tour.json"), tour("Shop only", "Shop"));
    writeFileSync(join(dir, ".codecivitas", "tours", "web.tour.json"), tour("Web only", "SHOP.MODEL.JSON"));
    writeFileSync(join(dir, ".codecivitas", "tours", "all.tour.json"), tour("For every land"));
  }
  async function opened(path: string, home: string, sourceDir?: string) {
    const app = new CodeCivitasServer({ home, openBrowser: false, pollMs: 50, sources: false, chronicle: false, repositoryWatch: false });
    cleanup.push(() => app.close());
    await app.open(path, sourceDir ? { sourceDir } : {});
    const end = Date.now() + 10_000;
    while (app.hub.status.state !== "ready") {
      if (Date.now() > end) throw new Error("timed out");
      await new Promise((done) => setTimeout(done, 20));
    }
    return app;
  }

  it("a tour naming a land is listed and played only for it; one naming none for every land", async () => {
    // The C# land: a model beside its solution, whose lists and tours are the solution's (name "Shop").
    const ws = shopWorkspace();
    toursIn(ws.dir);
    const shop = await opened(ws.modelPath, ws.home);
    expect(shop.tours.tourFiles().map((f) => f.name)).toEqual(["all", "shop"]);
    // The TypeScript land opened with the same folder (name "shop.model.json", case does not matter).
    const root = mkdtempSync(join(tmpdir(), "codecivitas-land-tours-"));
    const modelPath = join(root, "shop.model.json");
    cpSync(new URL("../../core/test/fixtures/ts-shop/shop.model.json", import.meta.url), modelPath);
    const web = await opened(modelPath, join(root, ".home"), ws.dir);
    expect(web.tours.tourFiles().map((f) => f.name)).toEqual(["all", "web"]);
    // Asked for by name, the other land's tour does not play: it says whose it is.
    const refused = await web.tour({ do: "start", name: "shop" });
    expect(refused.ok).toBe(false);
    expect(refused.text).toContain('another land of this folder ("Shop")');
    expect((await web.tour({ do: "start", name: "all" })).ok).toBe(true);
  });

  it("a tour CodeCivitas saves names its land, and the schema and an old file stay valid", async () => {
    const { readTour } = await import("@codecivitas/core");
    const { validators } = await import("../../core/test/helpers.js");
    const valid = validators().tour;
    expect(valid(JSON.parse(tour("Old")))).toBe(true);
    expect(valid(JSON.parse(tour("New", "shop.model.json")))).toBe(true);
    expect(valid(JSON.parse(tour("Folder", ".")))).toBe(true);
    for (const bad of ["..", "src/Shop", "a\\b", ""]) expect(valid({ ...JSON.parse(tour("Bad")), solutionName: bad }), bad).toBe(false);
    // The reader keeps a good name and leaves a bad one out with a word: the tour then plays for every land.
    expect(readTour(JSON.parse(tour("New", "Shop"))).tour!.solutionName).toBe("Shop");
    const bad = readTour({ ...JSON.parse(tour("Bad")), solutionName: "../Shop" });
    expect(bad.tour!.solutionName).toBeUndefined();
    expect(bad.problems.join(" ")).toContain("solutionName");

    const ws = shopWorkspace();
    const app = await opened(ws.modelPath, ws.home);
    expect((await app.tour({ do: "start", title: "Mine", stations: [{ title: "The land", text: "All of it.", scene: { camera: { frame: [], distance: "land" } } }] })).ok).toBe(true);
    const save = await app.tour({ do: "save", name: "mine" });
    expect(save.ok, save.text).toBe(true);
    const saved = JSON.parse(readFileSync(join(ws.dir, ".codecivitas", "tours", "mine.tour.json"), "utf8")) as Record<string, unknown>;
    expect(saved.solutionName).toBe("Shop");
    expect(valid(saved)).toBe(true);
  });
});
