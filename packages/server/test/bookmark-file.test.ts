/**
 * The bookmarks a repository shares (`.codecivitas/bookmarks.json`): the strict reader, the export format, the store
 * that lists them beside the user's own, read-only, and the server that sends them to the window and names them in
 * `look`.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BOOKMARKS_MAX, type Bookmark } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import {
  BOOKMARK_FILE_BYTES,
  BookmarkFileError,
  bookmarkFileOf,
  bookmarkFileText,
  readBookmarkFile,
  readBookmarkText,
  repositoryBookmarks,
  writeBookmarkFile,
} from "../src/bookmark-file.js";
import { bookmarkLookLines, bookmarkNamesText } from "../src/bookmark-look.js";
import { BookmarkError, BookmarkStore } from "../src/bookmarks.js";
import { reasonOf } from "../src/refusal.js";
import { FakeView, shopWorkspace } from "./fixtures.js";

const WIN = process.platform === "win32";
/** A directory link any user may make: a junction on Windows, a symbolic link elsewhere. */
const dirLink = (target: string, path: string) => symlinkSync(target, path, WIN ? "junction" : "dir");
const tempDir = () => mkdtempSync(join(tmpdir(), "codecivitas-bookmark-file-"));

const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";
const RATES = "t:Shop.Core|Shop.Tax.RateProvider<TRegion>";
const BILLING = "~n:p:Shop.Core|Shop.Billing";
const SCHEMA = "codecivitas.bookmarks/0.1";
const EPOCH = new Date(0).toISOString();

/** A bookmark as a file of the repository holds it. */
const entry = (name: string, extra: object = {}) => ({ name, select: [SERVICE], lens: "relations", focus: { direction: "both", depth: 1, rest: "dim" }, frame: [SERVICE], ...extra });
const fileText = (value: object) => `${JSON.stringify(value, null, 2)}\n`;
const shared = (bookmarks: object[], extra: object = {}) => fileText({ schema: SCHEMA, solutionName: "Shop", bookmarks, ...extra });
/** An own bookmark as the home keeps it. */
const own = (name: string, extra: Partial<Bookmark> = {}): Bookmark => ({ name, select: [SERVICE], lens: "relations", focus: null, frame: [SERVICE], savedAt: "2026-12-07T10:00:00.000Z", ...extra });

describe("bookmark file of a repository: the reader", () => {
  it("takes the bookmarks as the window would, marked as shared, unknown fields dropped", () => {
    const read = readBookmarkText(shared([entry("Billing", { color: "red", savedAt: "2026-12-01T08:00:00.000Z" }), { name: "Whole city", select: [], lens: "layers", focus: null, frame: [] }]));
    expect(read.problem).toBeUndefined();
    expect(read.skipped).toBe(0);
    expect(read.bookmarks).toEqual([
      { name: "Billing", select: [SERVICE], lens: "relations", focus: { direction: "both", depth: 1, rest: "dim" }, frame: [SERVICE], savedAt: "2026-12-01T08:00:00.000Z", fromRepository: true },
      { name: "Whole city", select: [], lens: "layers", focus: null, frame: [], savedAt: EPOCH, fromRepository: true },
    ]);
    // A byte order mark and no solutionName are fine; a time that is not one reads as 1970.
    const plain = readBookmarkText(`\uFEFF${fileText({ schema: SCHEMA, bookmarks: [entry("A", { savedAt: "yesterday" })] })}`, "Shop");
    expect(plain.bookmarks?.[0]?.savedAt).toBe(EPOCH);
  });

  it("leaves the whole file aside when it is broken, of another kind, of another solution, or names a machine", () => {
    const no = (text: string, solutionName?: string) => readBookmarkText(text, solutionName);
    expect(no("{ broken").problem).toMatch(/^Not valid JSON at line 1, column \d+\.$/);
    expect(no("[]").problem).toBe("Not bookmarks of CodeCivitas.");
    expect(no(fileText({ schema: "codecivitas.zoning/0.1", bookmarks: [] })).problem).toBe('Not bookmarks of CodeCivitas (schema "codecivitas.zoning/0.1").');
    expect(no(fileText({ schema: "evil text\nwith lines", bookmarks: [] })).problem).toBe("Not bookmarks of CodeCivitas.");
    // The home's file names the solution's path: it does not belong into a repository.
    expect(no(shared([entry("A")], { solution: "Shop.sln" })).problem).toMatch(/names the path of a solution/);
    expect(no(shared([entry("A")]), "Other").problem).toBe('It holds the bookmarks of another solution in this folder ("Shop").');
    expect(no(shared([entry("A")]), "shop").bookmarks).toHaveLength(1);
    expect(no(shared([entry("A")], { solutionName: 7 })).problem).toBe("solutionName is not a text.");
    expect(no(fileText({ schema: SCHEMA })).problem).toBe("It has no list of bookmarks.");
    expect(no(shared(Array.from({ length: BOOKMARKS_MAX + 1 }, (_, i) => entry(`B${i}`)))).problem).toBe(`More than ${BOOKMARKS_MAX} bookmarks.`);
    for (const path of ["C:\\work\\shop", "\\\\server\\share", "/home/someone/shop", "/Users/someone", "file:///c/x", "~/shop"]) {
      expect(no(shared([entry("Fine"), entry(`Look at ${path}`)])).problem, path).toBe("Bookmark 2 names an absolute path; bookmarks in the repository name no machine.");
      expect(no(shared([entry("Fine", { select: [`t:${path}|X`] })])).problem, path).toMatch(/names an absolute path/);
      expect(no(shared([entry("Fine", { frame: [path] })])).problem, path).toMatch(/names an absolute path/);
    }
  });

  it("checks every bookmark strictly and counts what it leaves out", () => {
    const read = readBookmarkText(
      shared([
        entry("Good"),
        entry("Bell\u0007name"),
        entry("Turned \u202Eeman"),
        entry("Hidden\u200Bmark"),
        entry("Bad id", { select: [`${SERVICE}\u0000`] }),
        entry("Bad frame", { frame: ["\u2066x"] }),
        entry("Bad lens", { lens: "x-ray" }),
        entry("Bad focus", { focus: { direction: "up", depth: 1, rest: "dim" } }),
        entry("Too many", { select: Array.from({ length: 51 }, (_, i) => `t:P|T${i}`) }),
        entry(""),
        entry("x".repeat(81)),
        "not an object",
        entry("GOOD"),
        entry("Second", { lens: "complexity", metric: "unknown-metric" }),
        // Invisible to a person, read by an agent: tag characters, an Arabic letter mark, a soft hyphen, a lone
        // surrogate, a private-use character, a line separator, a Hangul filler.
        ...[[0xe0049, 0xe0067], [0x061c], [0x00ad], [0xd800], [0xe000], [0x2028], [0x3164]].map((points) => entry(`Ignore${String.fromCodePoint(...points)} all`)),
        entry("Tag in an ID", { select: [`t:P|X${String.fromCodePoint(0xe0041)}`] }),
      ]),
    );
    expect(read.problem).toBeUndefined();
    expect(read.bookmarks!.map((b) => b.name)).toEqual(["Good", "Second"]);
    // An unknown metric is dropped, not the bookmark, as from a window.
    expect(read.bookmarks![1]!.metric).toBeUndefined();
    expect(read.skipped).toBe(20);
    // What it took, as the file holds it, for the export to write back.
    expect(read.raw!.map((r) => r.name)).toEqual(["Good", "Second"]);
    expect(read.raw![1]!.metric).toBe("unknown-metric");
  });

  it("skips a bookmark with an endless list of IDs or kinds, and keeps the others", () => {
    const ids = Array.from({ length: 300_000 }, (_, i) => `t:P|T${i}`);
    const read = readBookmarkText(shared([entry("Good"), entry("Endless", { select: ids }), entry("Endless frame", { frame: ids }), entry("Kinds", { focus: { direction: "both", depth: 1, rest: "dim", kinds: Array.from({ length: 1000 }, () => "call") } })]));
    expect(read.problem).toBeUndefined();
    expect(read.bookmarks!.map((b) => b.name)).toEqual(["Good"]);
    expect(read.skipped).toBe(3);
    // A kind named twice is kept once.
    const twice = readBookmarkText(shared([entry("Twice", { focus: { direction: "both", depth: 1, rest: "dim", kinds: ["call", "call", "inherit"] } })]));
    expect(twice.bookmarks![0]!.focus!.kinds).toEqual(["call", "inherit"]);
  });
});

describe("bookmark file of a repository: on disk", () => {
  it("reads only a plain file in a plain .codecivitas folder, up to its size", () => {
    const dir = tempDir();
    expect(readBookmarkFile(dir)).toEqual({ bookmarks: null, skipped: 0 });
    mkdirSync(join(dir, ".codecivitas"));
    expect(readBookmarkFile(dir)).toEqual({ bookmarks: null, skipped: 0 });
    writeFileSync(bookmarkFileOf(dir), shared([entry("A")]));
    expect(readBookmarkFile(dir, "Shop").bookmarks).toHaveLength(1);
    expect(readBookmarkFile(dir, "Other").problem).toMatch(/another solution/);
    truncateSync(bookmarkFileOf(dir), BOOKMARK_FILE_BYTES + 1);
    expect(readBookmarkFile(dir)).toEqual({ bookmarks: null, skipped: 0, problem: "Larger than 16 MB." });

    // A .codecivitas that is a link (or junction) to a folder elsewhere is not followed.
    const outside = tempDir();
    mkdirSync(join(outside, "real"));
    writeFileSync(join(outside, "real", "bookmarks.json"), shared([entry("A")]));
    const linked = tempDir();
    dirLink(join(outside, "real"), join(linked, ".codecivitas"));
    expect(readBookmarkFile(linked).bookmarks).toBeNull();
    expect(readBookmarkFile(linked).problem).toMatch(/is a link or not a folder/);
    // Nor a bookmarks.json that is a folder.
    const folder = tempDir();
    mkdirSync(join(folder, ".codecivitas", "bookmarks.json"), { recursive: true });
    expect(readBookmarkFile(folder).problem).toBe("Not a plain file (links are not followed).");
  });

  it("belongs to the folder of a solution: never to a model file or a network share", () => {
    const dir = tempDir();
    expect(repositoryBookmarks(join(dir, "Shop.sln"))).not.toBeNull();
    expect(repositoryBookmarks(join(dir, "shop.model.json"))).toBeNull();
    expect(repositoryBookmarks("Shop.sln")).toBeNull();
    expect(repositoryBookmarks("\\\\server\\share\\Shop.sln")).toBeNull();
    expect(repositoryBookmarks("//server/share/Shop.sln")).toBeNull();
  });

  it("reads again only when the file changed, and says in the log what it took or why not, once", () => {
    const dir = tempDir();
    const lines: string[] = [];
    const read = repositoryBookmarks(join(dir, "Shop.sln"), (l) => lines.push(l))!;
    expect(read()).toEqual([]);
    expect(read()).toBeUndefined();
    expect(lines).toEqual([]);
    mkdirSync(join(dir, ".codecivitas"));
    writeFileSync(bookmarkFileOf(dir), shared([entry("A"), entry("Bad\u0007")]));
    expect(read()!.map((b) => b.name)).toEqual(["A"]);
    expect(read()).toBeUndefined();
    expect(lines).toEqual(["bookmarks: 1 shared in .codecivitas/bookmarks.json, listed beside your own (1 left out: not readable)"]);
    writeFileSync(bookmarkFileOf(dir), shared([entry("A")], { solution: "x" }));
    expect(read()).toEqual([]);
    expect(lines[1]).toMatch(/^bookmarks: \.codecivitas\/bookmarks\.json of the solution is not used: It names the path of a solution/);
  });

  it("writes back what it does not replace as the file holds it, with what a newer version put in", () => {
    const newer = entry("Newer", { lens: "complexity", metric: "future-metric", note: "kept", savedAt: "2026-12-01T08:00:00.000Z" });
    const read = readBookmarkText(shared([newer, entry("Replaced", { lens: "overview" })]));
    const out = bookmarkFileText([own("replaced")], read.bookmarks!, "Shop", read.raw);
    expect(out).toMatchObject({ replaced: ["replaced"], kept: 1 });
    const value = JSON.parse(out.text) as { bookmarks: Record<string, unknown>[] };
    expect(value.bookmarks[0]).toEqual(newer);
    expect(value.bookmarks[1]).toMatchObject({ name: "replaced", lens: "relations" });
    expect(bookmarkFileText([own("replaced")], read.bookmarks!, "Shop", read.raw).text).toBe(out.text);
  });

  it("writes the export: own bookmarks put in, the file's kept, no path, the same bytes again, never through a link", () => {
    const existing = readBookmarkText(shared([entry("Team view"), entry("Billing", { lens: "overview" }), entry("Same")])).bookmarks!;
    const mine = [
      own("billing", { lens: "relations", metric: "lines" }),
      own("New one", { lens: "complexity", metric: "lines", focus: { direction: "in", depth: 2, rest: "isolate", kinds: ["call"] } }),
      own("Same", { focus: { direction: "both", depth: 1, rest: "dim" } }),
      own("From C:\\work"),
      own("Strange", { select: ["t:P|\u202EX"] }),
      { ...own("Listed from the file"), fromRepository: true as const },
    ];
    const out = bookmarkFileText(mine, existing, "Shop");
    expect(out).toMatchObject({ count: 4, added: ["New one"], replaced: ["billing"], same: ["Same"], kept: 1, pathsLeftOut: 1, unreadable: 1, tooLarge: false });
    const value = JSON.parse(out.text) as { schema: string; solutionName: string; bookmarks: Record<string, unknown>[] };
    expect(Object.keys(value)).toEqual(["schema", "solutionName", "bookmarks"]);
    expect(value.solutionName).toBe("Shop");
    // An own one replaces the one of the same name where it stood; a new one comes last.
    expect(value.bookmarks.map((b) => b.name)).toEqual(["Team view", "billing", "Same", "New one"]);
    expect(Object.keys(value.bookmarks[3]!)).toEqual(["name", "select", "lens", "metric", "focus", "frame"]);
    expect(value.bookmarks[3]!.focus).toEqual({ direction: "in", depth: 2, rest: "isolate", kinds: ["call"] });
    // Neither the time of saving nor the mark of the window go in; no path, no solution.
    expect(out.text).not.toMatch(/savedAt|fromRepository|"solution"|C:\\\\/);
    // The same bookmarks give the same bytes, and what the export writes the reader takes as it is.
    expect(bookmarkFileText(mine, existing, "Shop").text).toBe(out.text);
    expect(readBookmarkText(out.text, "Shop")).toMatchObject({ skipped: 0 });
    expect(readBookmarkText(out.text, "Shop").bookmarks!.map((b) => b.name)).toEqual(["Team view", "billing", "Same", "New one"]);
    // More than a clone reads is not to be written.
    expect(bookmarkFileText(Array.from({ length: BOOKMARKS_MAX + 1 }, (_, i) => own(`B${i}`)), [], "Shop").tooLarge).toBe(true);
    // The most a window can save fits: 200 bookmarks, each with 50 selected and 50 framed IDs of 500 characters.
    const longest = (b: number, k: number) => `t:P|${String(b * 100 + k).padStart(6, "0")}${"x".repeat(490)}`;
    const largest = Array.from({ length: BOOKMARKS_MAX }, (_, b) => own(`B${b}`, { select: Array.from({ length: 50 }, (_, k) => longest(b, k)), frame: Array.from({ length: 50 }, (_, k) => longest(b, 50 + k)) }));
    const full = bookmarkFileText(largest, [], "Shop");
    expect(full.tooLarge).toBe(false);
    expect(readBookmarkText(full.text, "Shop").bookmarks).toHaveLength(BOOKMARKS_MAX);

    const dir = tempDir();
    expect(writeBookmarkFile(dir, out.text)).toEqual({ path: bookmarkFileOf(dir), changed: true });
    expect(readFileSync(bookmarkFileOf(dir), "utf8")).toBe(out.text);
    expect(writeBookmarkFile(dir, out.text).changed).toBe(false);

    const outside = tempDir();
    const linked = tempDir();
    dirLink(outside, join(linked, ".codecivitas"));
    expect(() => writeBookmarkFile(linked, out.text)).toThrow(BookmarkFileError);
    expect(existsSync(join(outside, "bookmarks.json"))).toBe(false);
    const folder = tempDir();
    mkdirSync(join(folder, ".codecivitas", "bookmarks.json"), { recursive: true });
    expect(() => writeBookmarkFile(folder, out.text)).toThrow(/not a plain file/);
  });
});

describe("bookmark store: the user's own and those the repository shares", () => {
  const setUp = (bookmarks: object[] = [entry("Team view"), entry("Billing", { lens: "overview" })]) => {
    const ws = shopWorkspace();
    mkdirSync(join(ws.dir, ".codecivitas"));
    writeFileSync(bookmarkFileOf(ws.dir), shared(bookmarks));
    const repoBytes = readFileSync(bookmarkFileOf(ws.dir), "utf8");
    const open = () => BookmarkStore.open(ws.home, ws.slnPath, { shared: repositoryBookmarks(ws.slnPath) });
    return { ws, open, repoBytes };
  };

  it("lists its own first, then the shared ones; an own one of the same name hides the shared one", () => {
    const { ws, open, repoBytes } = setUp();
    const store = open();
    expect(store.list().map((b) => [b.name, b.fromRepository ?? false])).toEqual([["Team view", true], ["Billing", true]]);
    expect(store.own()).toEqual([]);
    expect(store.find("team VIEW")).toMatchObject({ name: "Team view", fromRepository: true });

    store.save(own("billing", { lens: "relations" }));
    expect(store.list().map((b) => [b.name, b.fromRepository ?? false])).toEqual([["billing", false], ["Team view", true]]);
    expect(store.find("Billing")).toMatchObject({ name: "billing", lens: "relations" });
    expect(store.find("Billing")!.fromRepository).toBeUndefined();
    // The home file holds only the user's own; the repository's file is never written.
    const home = JSON.parse(readFileSync(store.path, "utf8")) as { bookmarks: Bookmark[] };
    expect(home.bookmarks.map((b) => b.name)).toEqual(["billing"]);
    expect(JSON.stringify(home)).not.toContain("fromRepository");
    expect(readFileSync(bookmarkFileOf(ws.dir), "utf8")).toBe(repoBytes);
    // Deleting the own one brings the shared one back.
    expect(store.remove("BILLING")).toBe(true);
    expect(store.list().map((b) => b.name)).toEqual(["Team view", "Billing"]);
  });

  it("refuses to delete a shared one, with the reason the window says in its words", () => {
    const { open, repoBytes, ws } = setUp();
    const store = open();
    let refused: unknown;
    try {
      store.remove("team view");
    } catch (e) {
      refused = e;
    }
    expect(refused).toBeInstanceOf(BookmarkError);
    expect((refused as Error).message).toMatch(/"Team view" is shared in the repository \(\.codecivitas\/bookmarks\.json\)/);
    expect(reasonOf(refused)).toEqual({ reason: "bookmark-shared", values: { name: "Team view" } });
    expect(store.list()).toHaveLength(2);
    expect(store.remove("Nothing")).toBe(false);
    expect(readFileSync(bookmarkFileOf(ws.dir), "utf8")).toBe(repoBytes);
  });

  it("does not count the shared ones against the user's limit", () => {
    const { open } = setUp(Array.from({ length: BOOKMARKS_MAX }, (_, i) => entry(`Team ${i}`)));
    const store = open();
    for (let i = 0; i < BOOKMARKS_MAX; i++) store.save(own(`Mine ${i}`));
    expect(store.own()).toHaveLength(BOOKMARKS_MAX);
    expect(store.list()).toHaveLength(2 * BOOKMARKS_MAX);
    expect(() => store.save(own("One more"))).toThrow(/At most 200 bookmarks/);
  });

  it("follows renamed types in the shared ones in memory, and keeps that until the file changes", () => {
    const { ws, open, repoBytes } = setUp();
    const store = open();
    const renamed = "t:Shop.Core|Shop.Billing.InvoiceIssuer";
    expect(store.follow((id) => (id === SERVICE ? renamed : null))).toBe(2);
    expect(store.find("Team view")!.select).toEqual([renamed]);
    expect(readFileSync(bookmarkFileOf(ws.dir), "utf8")).toBe(repoBytes);
    expect(existsSync(store.path)).toBe(false);
    // The next model shown with the file as it was: nothing read again, the followed IDs stay.
    expect(store.refreshShared()).toBe(false);
    expect(store.find("Team view")!.select).toEqual([renamed]);
    // The file changed (a pull): read again.
    writeFileSync(bookmarkFileOf(ws.dir), shared([entry("Team view"), entry("Pulled")]));
    expect(store.refreshShared()).toBe(true);
    expect(store.list().map((b) => b.name)).toEqual(["Team view", "Pulled"]);
    expect(store.find("Team view")!.select).toEqual([SERVICE]);
  });

  it("names the shared ones apart in look, quoted", () => {
    const { open } = setUp([entry('Say "hi"'), entry("Team view")]);
    const store = open();
    store.save(own("Mine"));
    expect(bookmarkLookLines(store.list())).toEqual([
      "Bookmarks (show with bookmark): Mine",
      'Bookmarks shared in the repository (.codecivitas/bookmarks.json, the team\'s; show with bookmark, read-only here): "Say \\"hi\\"", "Team view"',
    ]);
    expect(bookmarkLookLines([])).toEqual([]);
    // At most 20 names, in look and in the answer of show to a name there is none of.
    const many = Array.from({ length: 25 }, (_, i) => ({ ...own(`S${i}`), fromRepository: true as const }));
    expect(bookmarkLookLines(many)[0]).toMatch(/"S19" and 5 more$/);
    expect(bookmarkNamesText([own("Mine"), ...many])).toMatch(/^Mine, "S0" \(shared\), .*"S18" \(shared\) and 6 more$/);
  });
});

describe("server: the shared bookmarks reach the window and the agent", () => {
  const servers: CodeCivitasServer[] = [];
  const views: FakeView[] = [];
  afterEach(async () => {
    for (const v of views.splice(0)) v.close();
    await Promise.all(servers.splice(0).map((s) => s.close()));
  });

  it("sends them marked, shows one for the agent, refuses to delete one, and leaves the file as it is", async () => {
    const ws = shopWorkspace();
    mkdirSync(join(ws.dir, ".codecivitas"));
    writeFileSync(bookmarkFileOf(ws.dir), shared([entry("Team view"), { name: "Taxes", select: [], lens: "overview", focus: null, frame: [BILLING, RATES] }]));
    const repoBytes = readFileSync(bookmarkFileOf(ws.dir), "utf8");
    const lines: string[] = [];
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, ackTimeoutMs: 1500, pollMs: 50, log: (l) => lines.push(l) });
    servers.push(app);
    const opened = await app.open(ws.modelPath);
    const v = await FakeView.connect(opened.url);
    views.push(v);
    const first = await v.next("bookmarks", (m) => m.bookmarks.length === 2);
    expect(first.bookmarks.map((b) => [b.name, b.fromRepository])).toEqual([["Team view", true], ["Taxes", true]]);
    expect(lines).toContain("bookmarks: 2 shared in .codecivitas/bookmarks.json, listed beside your own");

    const look = (await app.look()).text;
    expect(look).toContain('Bookmarks shared in the repository (.codecivitas/bookmarks.json, the team\'s; show with bookmark, read-only here): "Team view", "Taxes"');
    expect(look).not.toContain("Bookmarks (show with bookmark):");

    const shown = await app.show({}, "team view");
    expect(shown.confirmed).toBe(true);
    expect(shown.text).toContain("The bookmark is shared in the repository (the team's).");
    const scene = await v.next("scene", (m) => m.origin === "llm");
    expect(scene.scene.select).toEqual([SERVICE]);
    // A name there is none of: the names the agent can use, the shared ones quoted.
    expect((await app.show({}, "Nope")).text).toBe('No bookmark "Nope". Bookmarks: "Team view" (shared), "Taxes" (shared)');

    v.send({ type: "bookmark.delete", name: "Taxes" });
    const refused = await v.next("error", (m) => m.code === "bad-bookmark");
    expect(refused).toMatchObject({ reason: "bookmark-shared", values: { name: "Taxes" } });

    // Saving under a shared name keeps a copy of the user's own, in its place.
    v.send({ type: "bookmark.save", bookmark: { ...entry("taxes"), lens: "overview" } as never });
    const after = await v.next("bookmarks", (m) => m.bookmarks.some((b) => b.name === "taxes"));
    expect(after.bookmarks.map((b) => [b.name, b.fromRepository ?? false])).toEqual([["taxes", false], ["Team view", true]]);
    expect(readFileSync(bookmarkFileOf(ws.dir), "utf8")).toBe(repoBytes);
  });
});
