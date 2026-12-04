import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BOOKMARKS_MAX } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { BookmarkError, bookmarkPathFor, BookmarkStore } from "../src/bookmarks.js";
import { FakeView, shopWorkspace } from "./fixtures.js";

const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";
const view = (name: string, extra: object = {}) => ({ name, select: [SERVICE], lens: "relations", focus: { direction: "both", depth: 1, rest: "dim" }, frame: [SERVICE], ...extra });

describe("BookmarkStore", () => {
  it("keeps bookmarks per solution in a file of their own, not in the solution", () => {
    const ws = shopWorkspace();
    const store = BookmarkStore.open(ws.home, ws.slnPath);
    expect(store.path).toBe(bookmarkPathFor(ws.home, ws.slnPath));
    expect(store.path.startsWith(join(ws.home, "bookmarks"))).toBe(true);
    expect(store.list()).toEqual([]);
    expect(existsSync(store.path)).toBe(false); // nothing written before the first save

    const saved = store.save(view("Billing"), undefined, new Date("2026-11-25T10:00:00Z"));
    expect(saved.savedAt).toBe("2026-11-25T10:00:00.000Z");
    const again = BookmarkStore.open(ws.home, ws.slnPath);
    expect(again.list()).toEqual([saved]);
    expect(JSON.parse(readFileSync(store.path, "utf8")).schema).toBe("codecivitas.bookmarks/0.1");
    expect(BookmarkStore.open(ws.home, join(ws.dir, "Other.sln")).list()).toEqual([]);
  });

  it("replaces a bookmark of the same name (any case) and renames in place", () => {
    const ws = shopWorkspace();
    const store = BookmarkStore.open(ws.home, ws.slnPath);
    store.save(view("A"));
    store.save(view("Billing"));
    store.save(view("C"));
    store.save(view("billing", { lens: "overview" }));
    expect(store.list().map((b) => [b.name, b.lens])).toEqual([["A", "relations"], ["billing", "overview"], ["C", "relations"]]);
    store.save(view("Invoices"), "billing");
    expect(store.list().map((b) => b.name)).toEqual(["A", "Invoices", "C"]);
    expect(store.find("  invoices ")?.name).toBe("Invoices");
    expect(store.remove("INVOICES")).toBe(true);
    expect(store.remove("Invoices")).toBe(false);
    expect(store.list().map((b) => b.name)).toEqual(["A", "C"]);
  });

  it("keeps the metric of a lens and drops an unknown one", () => {
    const ws = shopWorkspace();
    const store = BookmarkStore.open(ws.home, ws.slnPath);
    store.save(view("Lines", { lens: "complexity", metric: "lines" }));
    store.save(view("Odd", { lens: "complexity", metric: "colour" }));
    const again = BookmarkStore.open(ws.home, ws.slnPath);
    expect(again.find("Lines")?.metric).toBe("lines");
    expect(again.find("Odd")).toBeDefined();
    expect(again.find("Odd")?.metric).toBeUndefined();
  });

  it("keeps the question of the lens Path and drops an unknown one", () => {
    const ws = shopWorkspace();
    const store = BookmarkStore.open(ws.home, ws.slnPath);
    store.save(view("Way", { lens: "path", path: "onward" }));
    store.save(view("Odd way", { lens: "path", path: "sideways" }));
    const again = BookmarkStore.open(ws.home, ws.slnPath);
    expect(again.find("Way")?.path).toBe("onward");
    expect(again.find("Odd way")).toBeDefined();
    expect(again.find("Odd way")?.path).toBeUndefined();
  });

  it("refuses what is not a bookmark and caps the number", () => {
    const ws = shopWorkspace();
    const store = BookmarkStore.open(ws.home, ws.slnPath);
    expect(() => store.save(view(""))).toThrow(BookmarkError);
    expect(() => store.save(view("x".repeat(81)))).toThrow(BookmarkError);
    expect(() => store.save(view("Bad lens", { lens: "nonsense" }))).toThrow(BookmarkError);
    expect(() => store.save(view("Bad focus", { focus: { direction: "up", depth: 1, rest: "dim" } }))).toThrow(BookmarkError);
    expect(() => store.save(view("Too many", { select: Array.from({ length: 51 }, (_, k) => `t:x|${k}`) }))).toThrow(BookmarkError);
    expect(() => store.save("not an object")).toThrow(BookmarkError);
    expect(store.save(view("  Spaces   inside  ")).name).toBe("Spaces inside");
    for (let k = store.list().length; k < BOOKMARKS_MAX; k++) store.save(view(`B${k}`));
    expect(() => store.save(view("One more"))).toThrow(/At most/);
    expect(store.save(view("B10")).name).toBe("B10"); // replacing is still possible
  });

  it("reads a broken file as no bookmarks and writes a fresh one on save", () => {
    const ws = shopWorkspace();
    const path = bookmarkPathFor(ws.home, ws.slnPath);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "{ broken");
    const store = BookmarkStore.open(ws.home, ws.slnPath);
    expect(store.list()).toEqual([]);
    store.save(view("Fresh"));
    expect(BookmarkStore.open(ws.home, ws.slnPath).list().map((b) => b.name)).toEqual(["Fresh"]);
  });
});

describe("bookmarks through the server", () => {
  const servers: CodeCivitasServer[] = [];
  const views: FakeView[] = [];
  afterEach(async () => {
    views.splice(0).forEach((v) => v.close());
    await Promise.all(servers.splice(0).map((s) => s.close()));
  });
  const start = async () => {
    const ws = shopWorkspace();
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, ackTimeoutMs: 1500, pollMs: 50 });
    servers.push(app);
    const opened = await app.open(ws.modelPath);
    const v = await FakeView.connect(opened.url);
    views.push(v);
    return { ws, app, v, url: opened.url };
  };

  it("sends the list on connect and to every view when it changes", async () => {
    const { app, v, url } = await start();
    expect((await v.next("bookmarks")).bookmarks).toEqual([]);
    const other = await FakeView.connect(url);
    views.push(other);
    await other.next("bookmarks");

    v.send({ type: "bookmark.save", bookmark: view("Billing") as never });
    const seen = await other.next("bookmarks", (m) => m.bookmarks.length === 1);
    expect(seen.bookmarks[0]).toMatchObject({ name: "Billing", select: [SERVICE], lens: "relations" });
    expect(app.hub.bookmarks?.list()).toHaveLength(1);

    v.send({ type: "bookmark.delete", name: "billing" });
    await other.next("bookmarks", (m) => m.bookmarks.length === 0 && other.messages.filter((x) => x.type === "bookmarks").length >= 3);
    expect(app.hub.bookmarks?.list()).toEqual([]);
  });

  it("answers a bad bookmark with an error and keeps the list", async () => {
    const { app, v } = await start();
    v.send({ type: "bookmark.save", bookmark: view("") as never });
    const refused = await v.next("error", (m) => m.code === "bad-bookmark");
    expect(refused.message).toMatch(/name of 1 to 80/);
    // Which sentence it is, for the window's own words.
    expect(refused).toMatchObject({ reason: "bookmark-invalid", values: { nameMax: 80, symbolsMax: 50 } });
    expect(app.hub.bookmarks?.list()).toEqual([]);
  });

  it("lets Claude read the bookmarks and show one; fields given apply on top", async () => {
    const { app, v } = await start();
    v.send({ type: "bookmark.save", bookmark: view("Billing flow", { select: [SERVICE, "t:gone|Gone.Type"] }) as never });
    await v.next("bookmarks", (m) => m.bookmarks.length === 1);
    expect((await app.look()).text).toContain("Bookmarks (show with bookmark): Billing flow");

    const shown = await app.show({}, "billing FLOW");
    expect(shown.confirmed).toBe(true);
    const scene = await v.next("scene", (m) => m.origin === "llm");
    expect(scene.scene.select).toEqual([SERVICE]); // the symbol that is gone is left out
    expect(scene.scene.lens).toBe("relations");
    expect(scene.scene.camera?.frame).toEqual([SERVICE]);

    await app.show({ lens: "overview" }, "Billing flow");
    const second = await v.next("scene", (m) => m.origin === "llm" && m.seq !== scene.seq);
    expect(second.scene.lens).toBe("overview");

    const missing = await app.show({}, "Nope");
    expect(missing.confirmed).toBe(false);
    expect(missing.text).toBe('No bookmark "Nope". Bookmarks: Billing flow');
  });

  it("keeps the bookmarks of a solution across server starts", async () => {
    const first = await start();
    first.v.send({ type: "bookmark.save", bookmark: view("Kept") as never });
    await first.v.next("bookmarks", (m) => m.bookmarks.length === 1);
    await first.app.close();
    servers.splice(servers.indexOf(first.app), 1);

    const app = new CodeCivitasServer({ home: first.ws.home, openBrowser: false, pollMs: 50 });
    servers.push(app);
    await app.open(first.ws.modelPath);
    expect(app.hub.bookmarks?.list().map((b) => b.name)).toEqual(["Kept"]);
  });
});
