/**
 * The zoning a repository brings (`.codecivitas/zoning.json`, read side): the strict reader, the export format,
 * the store that starts from it while the home has none, and the server that shows a city planned from it.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BuildingForm, type CityPackage } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import {
  namesAbsolutePath,
  readZoningFile,
  readZoningText,
  repositoryZoningSeed,
  writeZoningFile,
  ZONING_FILE_BYTES,
  zoningFileOf,
  zoningFileText,
  zoningFolderOf,
  zoningSolutionName,
  ZoningFileError,
} from "../src/zoning-file.js";
import { ZONING_MAX, ZONING_SCHEMA, zoningPathFor, ZoningStore, type ZoningEntry } from "../src/zoning.js";
import { shopWorkspace } from "./fixtures.js";

const WIN = process.platform === "win32";
/** A directory link any user may make: a junction on Windows, a symbolic link elsewhere. */
const dirLink = (target: string, path: string) => symlinkSync(target, path, WIN ? "junction" : "dir");

const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";
const RATES = "t:Shop.Core|Shop.Tax.RateProvider<TRegion>";
const BILLING = "~n:p:Shop.Core|Shop.Billing";
const TAX = "~n:p:Shop.Core|Shop.Tax";
const AT = "2026-12-03T10:00:00.000Z";

/** The zoning of the shop as a repository would bring it: both districts and both uncertain types planned. */
function shopEntries(): ZoningEntry[] {
  return [
    { target: BILLING, name: "Shop.Billing", kind: "district", agent: { ring: "core", reason: "the heart of the shop", agent: "Claude", at: AT } },
    { target: TAX, name: "Shop.Tax", kind: "district", agent: { ring: "edge", reason: "asks the tax office", agent: "Claude", at: AT } },
    { target: SERVICE, name: "Shop.Billing.InvoiceService", kind: "class", user: { form: "post", reason: "sends the invoices", at: AT } },
    { target: RATES, name: "Shop.Tax.RateProvider<TRegion>", kind: "class", agent: { keep: true, reason: "the rule is right", agent: "Claude", at: AT } },
  ];
}

const fileText = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
const tempDir = () => mkdtempSync(join(tmpdir(), "codecivitas-zoning-file-"));

describe("zoning file of a repository: the reader", () => {
  it("takes a zoning without paths, entry by entry", () => {
    const read = readZoningText(zoningFileText(shopEntries(), "Shop").text);
    expect(read.problem).toBeUndefined();
    expect(read.skipped).toBe(0);
    expect(read.entries!.map((e) => e.target)).toEqual([BILLING, TAX, SERVICE, RATES]);
    expect(read.entries!.find((e) => e.target === SERVICE)!.user).toEqual({ form: "post", reason: "sends the invoices", at: AT });
    // A byte order mark from an editor is no problem.
    expect(readZoningText(`\uFEFF${zoningFileText(shopEntries(), "Shop").text}`).entries).toHaveLength(4);
  });

  it("leaves the whole file aside when it is broken, of another kind, or names a machine", () => {
    const entries = shopEntries();
    const cases: [string, RegExp][] = [
      ["{ \"schema\": ", /^Not valid JSON/],
      ["[]", /^Not a zoning of CodeCivitas\.$/],
      [fileText({ schema: "codecivitas.tour/0.1", entries }), /^Not a zoning of CodeCivitas \(schema "codecivitas.tour\/0.1"\)\.$/],
      [fileText({ schema: "something else entirely", entries }), /^Not a zoning of CodeCivitas\.$/],
      [fileText({ schema: ZONING_SCHEMA, solution: "C:\\work\\Shop.sln", entries }), /names the path of a solution.*codecivitas zoning export/],
      [fileText({ schema: ZONING_SCHEMA, entries: {} }), /no list of entries/],
    ];
    const withPath = (reason: string) => fileText({ schema: ZONING_SCHEMA, entries: [entries[0], { ...entries[2], user: { ...entries[2]!.user, reason } }] });
    for (const reason of ["see C:\\work\\shop\\Invoice.cs", "see D:/src/Invoice.cs", "from \\\\server\\share\\x", "in ~/shop", "file:///home/me/x", "(/home/me/shop)", "under /Users/me/shop"]) {
      cases.push([withPath(reason), /^Entry 2 names an absolute path/]);
    }
    for (const [text, problem] of cases) {
      const read = readZoningText(text);
      expect(read.entries, text).toBeNull();
      expect(read.problem, text).toMatch(problem);
    }
    // The problem never quotes the file.
    expect(readZoningText(withPath("see C:\\secret\\x")).problem).not.toContain("secret");
    const many = fileText({ schema: ZONING_SCHEMA, entries: Array.from({ length: ZONING_MAX + 1 }, () => ({})) });
    expect(readZoningText(many).problem).toBe("More than 50,000 entries.");
  });

  it("allows relative paths and the provider's IDs, which hold names, not paths", () => {
    for (const text of ["t:Shop.Core|Shop.Billing.InvoiceService", "~n:p:Shop.Core|Shop.Billing", "reads src/Shop.Core/Billing/Invoice.cs", "ratio 3:2, a/b"]) {
      expect(namesAbsolutePath(text), text).toBe(false);
    }
    for (const text of ["C:\\x", "c:/x", "\\\\host\\share", "~/x", "~\\x", "file:///x", "/home/x/y", "/Users/x", "at /tmp/x", "t:p|C:\\Users\\x", "path:/home/greg", "{C:\\x}", "-C:\\x"]) {
      expect(namesAbsolutePath(text), text).toBe(true);
    }
  });

  it("recognises folder variables, UNC paths with slashes and build servers, but not web addresses", () => {
    for (const text of [
      "%USERPROFILE%\\shop",
      "in %USERPROFILE%",
      "%userprofile%/x",
      "%APPDATA%\\x",
      "%LOCALAPPDATA%\\x",
      "%HOMEPATH%\\x",
      "%ProgramFiles(x86)%\\x",
      "$HOME/shop",
      "${HOME}/shop",
      "$HOME\\shop",
      "//server/share",
      "see //build-01.corp/drop/x",
      "(//server/share)",
      "/builds/group/shop/src/x.cs",
      "at /builds/x",
    ]) {
      expect(namesAbsolutePath(text), text).toBe(true);
    }
    for (const text of [
      "https://example.com/shop",
      "see http://x/y",
      "https://gitlab.com/builds/x",
      "a//b/c",
      "// comment",
      "costs 50% of 100%",
      "%PATH%",
      "$HOME",
      "$HOMEDIR/x",
      "src/builds/x",
      "t:Shop.Core|Shop.Builds.Runner",
    ]) {
      expect(namesAbsolutePath(text), text).toBe(false);
    }
  });

  it("checks every entry strictly and counts what it leaves out", () => {
    const good = shopEntries();
    const raw = [
      good[0],
      { ...good[1], target: "t:not-a-district" },
      { target: "~n:p:Shop.Core|Shop.Odd", name: "x", kind: "class", agent: { form: "post", at: AT } },
      { target: "t:Shop.Core|Shop.A\u0000B", name: "x", kind: "class", agent: { form: "post", at: AT } },
      { target: "t:Shop.Core|Shop.Long", name: "x", kind: "class", agent: { form: "nonsense", at: AT } },
      { target: "x".repeat(1_001), name: "x", kind: "class", agent: { form: "post", at: AT } },
      { ...good[2], lost: true, user: { form: "post", at: "yesterday" } },
      { ...good[2], name: "dup" },
      { target: RATES, name: "Shop\u0001Tax", kind: "class", agent: { keep: true, agent: "Claude\u0007", at: AT } },
      null,
      "text",
    ];
    const read = readZoningText(fileText({ schema: ZONING_SCHEMA, entries: raw }));
    expect(read.problem).toBeUndefined();
    expect(read.entries!.map((e) => e.target)).toEqual([BILLING, SERVICE, RATES]);
    expect(read.skipped).toBe(8);
    // `lost` belongs to one home's history; a time that is no ISO time reads as 1970.
    expect(read.entries![1]).toEqual({ target: SERVICE, name: "Shop.Billing.InvoiceService", kind: "class", user: { form: "post", at: "1970-01-01T00:00:00.000Z" } });
    // An agent's name with a control character is left out; a name with one is replaced by the target.
    expect(read.entries![2]).toEqual({ target: RATES, name: RATES, kind: "class", agent: { keep: true, at: AT } });
  });
});

describe("zoning file of a repository: on disk", () => {
  it("reads only a plain file in a plain .codecivitas folder, up to its size", () => {
    const dir = tempDir();
    expect(readZoningFile(dir)).toEqual({ entries: null, skipped: 0 });
    mkdirSync(join(dir, ".codecivitas"));
    expect(readZoningFile(dir)).toEqual({ entries: null, skipped: 0 });
    writeFileSync(zoningFileOf(dir), zoningFileText(shopEntries(), "Shop").text);
    expect(readZoningFile(dir).entries).toHaveLength(4);
    truncateSync(zoningFileOf(dir), ZONING_FILE_BYTES + 1);
    expect(readZoningFile(dir)).toEqual({ entries: null, skipped: 0, problem: "Larger than 16 MB." });

    // A .codecivitas that is a link (or junction) to a folder elsewhere is not followed.
    const outside = tempDir();
    mkdirSync(join(outside, "real"));
    writeFileSync(join(outside, "real", "zoning.json"), zoningFileText(shopEntries(), "Shop").text);
    const linked = tempDir();
    dirLink(join(outside, "real"), join(linked, ".codecivitas"));
    expect(readZoningFile(linked).entries).toBeNull();
    expect(readZoningFile(linked).problem).toMatch(/is a link or not a folder/);
    // Nor a zoning.json that is a folder.
    const folder = tempDir();
    mkdirSync(join(folder, ".codecivitas", "zoning.json"), { recursive: true });
    expect(readZoningFile(folder).problem).toBe("Not a plain file (links are not followed).");
  });

  it("belongs to the folder of a solution: never to a model file or a network share", () => {
    const dir = tempDir();
    expect(zoningFolderOf(join(dir, "Shop.sln"))).toBe(dir);
    expect(zoningFolderOf(join(dir, "Shop.SLNX"))).toBe(dir);
    expect(zoningFolderOf(join(dir, "shop.model.json"))).toBeNull();
    expect(zoningFolderOf("Shop.sln")).toBeNull();
    expect(zoningFolderOf("\\\\server\\share\\Shop.sln")).toBeNull();
    expect(zoningFolderOf("//server/share/Shop.sln")).toBeNull();
    // A solution filter: the folder of the solution it filters, as for the tours.
    mkdirSync(join(dir, "filters"));
    writeFileSync(join(dir, "filters", "Core.slnf"), JSON.stringify({ solution: { path: "..\\Shop.sln", projects: [] } }));
    expect(zoningFolderOf(join(dir, "filters", "Core.slnf"))).toBe(dir);
    // One file per solution name: a .sln, its .slnx twin and their filters share it.
    expect(zoningSolutionName(join(dir, "Shop.sln"))).toBe("Shop");
    expect(zoningSolutionName(join(dir, "Shop.slnx"))).toBe("Shop");
    expect(zoningSolutionName(join(dir, "filters", "Core.slnf"))).toBe("Shop");
    expect(zoningSolutionName(join(dir, "Broken.slnf"))).toBe("Broken");
  });

  it("writes the export: no path, no lost entry, sorted, the same bytes again, never through a link", () => {
    const entries = shopEntries();
    entries.push({ target: "t:Shop.Core|Shop.Gone", name: "Shop.Gone", kind: "class", lost: true, agent: { form: "post", at: AT } });
    entries[3]!.agent!.reason = "copied from C:\\work\\shop";
    const out = zoningFileText(entries, "Shop");
    expect(out).toMatchObject({ districts: 2, types: 2, lost: 1, pathsLeftOut: 1 });
    const value = JSON.parse(out.text) as { schema: string; entries: ZoningEntry[] };
    expect(Object.keys(value)).toEqual(["schema", "solutionName", "entries"]);
    expect(value.entries.map((e) => e.target)).toEqual([BILLING, TAX, SERVICE, RATES]);
    expect(value.entries.find((e) => e.target === RATES)!.agent).toEqual({ keep: true, agent: "Claude", at: AT });
    expect(out.text).not.toMatch(/lost|"solution"|C:\\/);
    // The order of the input does not matter.
    expect(zoningFileText([...entries].reverse(), "Shop").text).toBe(out.text);
    // What the export writes, the reader takes as it is.
    expect(readZoningText(out.text)).toEqual({ entries: value.entries, skipped: 0 });

    const dir = tempDir();
    expect(writeZoningFile(dir, out.text)).toEqual({ path: zoningFileOf(dir), changed: true });
    expect(readFileSync(zoningFileOf(dir), "utf8")).toBe(out.text);
    expect(writeZoningFile(dir, out.text).changed).toBe(false);
    expect(writeZoningFile(dir, zoningFileText(shopEntries(), "Shop").text).changed).toBe(true);

    const outside = tempDir();
    const linked = tempDir();
    dirLink(outside, join(linked, ".codecivitas"));
    expect(() => writeZoningFile(linked, out.text)).toThrow(ZoningFileError);
    expect(existsSync(join(outside, "zoning.json"))).toBe(false);
    const folder = tempDir();
    mkdirSync(join(folder, ".codecivitas", "zoning.json"), { recursive: true });
    expect(() => writeZoningFile(folder, out.text)).toThrow(/not a plain file/);
  });
});

describe("zoning store: the home before the repository", () => {
  const setUp = () => {
    const ws = shopWorkspace();
    writeZoningFile(ws.dir, zoningFileText(shopEntries(), "Shop").text);
    const lines: string[] = [];
    const open = () => ZoningStore.open(ws.home, ws.slnPath, { seed: repositoryZoningSeed(ws.slnPath, (l) => lines.push(l)) });
    return { ws, lines, open, repoBytes: readFileSync(zoningFileOf(ws.dir), "utf8") };
  };

  it("starts from the repository's zoning while the home has none, in memory only", () => {
    const { ws, lines, open, repoBytes } = setUp();
    const z = open();
    expect(z.fromRepository).toBe(true);
    expect(z.list().map((e) => e.target).sort()).toEqual([BILLING, RATES, SERVICE, TAX].sort());
    expect(lines).toEqual(["zoning: none of yours for this solution yet; the city follows the 4 entries of .codecivitas/zoning.json"]);
    // Following renamed types writes nothing while the zoning is the repository's.
    const types = [{ id: "t:Shop.Core|Shop.Billing.InvoiceService2", name: "InvoiceService", qualifiedName: "Shop.Billing.InvoiceService", kind: "class" as const }];
    expect(z.follow(types)).toBe(1);
    expect(z.get("t:Shop.Core|Shop.Billing.InvoiceService2")).toBeDefined();
    expect(existsSync(z.path)).toBe(false);
    expect(z.fromRepository).toBe(true);

    // The first change of the user or an agent writes the whole zoning into the home; the repository's file stays.
    z.set({ id: TAX, name: "Shop.Tax", kind: "district" }, { by: "user" }, { ring: "middle" });
    expect(z.fromRepository).toBe(false);
    const home = JSON.parse(readFileSync(z.path, "utf8")) as { solution: string; entries: ZoningEntry[] };
    expect(home.entries).toHaveLength(4);
    expect(home.entries.find((e) => e.target === TAX)).toMatchObject({ user: { ring: "middle" }, agent: { ring: "edge" } });
    expect(readFileSync(zoningFileOf(ws.dir), "utf8")).toBe(repoBytes);
  });

  it("prefers the home: a zoning of the user's own, even an empty one, wins over a newer file in the repository", () => {
    const { ws, lines, open } = setUp();
    const z = open();
    z.set({ id: SERVICE, name: "Shop.Billing.InvoiceService", kind: "class" }, { by: "agent", agent: "Codex" }, { form: "factory" });
    // The repository changes (a pull): the home holds the user's zoning, so it is not read.
    writeZoningFile(ws.dir, zoningFileText(shopEntries().slice(0, 1), "Shop").text);
    lines.length = 0;
    const again = open();
    expect(again.fromRepository).toBe(false);
    expect(again.size).toBe(4);
    expect(lines).toEqual([]);
    // Everything taken away: an empty zoning of the home still wins.
    for (const e of again.list()) again.remove(e.target);
    const empty = open();
    expect(empty.size).toBe(0);
    expect(empty.fromRepository).toBe(false);
  });

  it("keeps two solutions of one folder apart, and leaves texts with control or direction marks out", () => {
    const text = zoningFileText(shopEntries(), "Shop").text;
    expect(readZoningText(text, "shop").entries).toHaveLength(4);
    expect(readZoningText(text, "Admin")).toEqual({ entries: null, skipped: 0, other: true, problem: 'It is the zoning of another solution in this folder ("Shop").' });
    expect(readZoningText(fileText({ schema: ZONING_SCHEMA, solutionName: 7, entries: [] }), "Shop").problem).toBe("solutionName is not a text.");
    // A file without a name is taken (written by hand for the one solution there).
    expect(readZoningText(fileText({ schema: ZONING_SCHEMA, entries: shopEntries() }), "Shop").entries).toHaveLength(4);
    const marked = shopEntries();
    marked[1]!.agent!.reason = "edge \u202egnihtemos";
    marked[0]!.agent!.agent = "Cl\u2066aude";
    const read = readZoningText(fileText({ schema: ZONING_SCHEMA, entries: marked }));
    expect(read.entries![1]!.agent).toEqual({ ring: "edge", agent: "Claude", at: AT });
    expect(read.entries![0]!.agent).toEqual({ ring: "core", reason: "the heart of the shop", at: AT });
    // The export leaves out what the reader would not take, and says so.
    const long = [...shopEntries(), { target: "t:Shop.Core|" + "X".repeat(1_000), name: "X", kind: "class" as const, agent: { form: "post", at: AT } }];
    expect(zoningFileText(long, "Shop")).toMatchObject({ types: 2, unreadable: 1, tooLarge: false });

    const ws = shopWorkspace();
    writeZoningFile(ws.dir, zoningFileText(shopEntries(), "Admin").text);
    const lines: string[] = [];
    expect(ZoningStore.open(ws.home, ws.slnPath, { seed: repositoryZoningSeed(ws.slnPath, (l) => lines.push(l)) }).size).toBe(0);
    expect(lines).toEqual(['zoning: .codecivitas/zoning.json of the solution is not used: It is the zoning of another solution in this folder ("Admin").']);
  });

  it("shows the city without the file when it cannot be used, and says why in the log", () => {
    const ws = shopWorkspace();
    mkdirSync(join(ws.dir, ".codecivitas"));
    writeFileSync(zoningFileOf(ws.dir), fileText({ schema: ZONING_SCHEMA, solution: ws.slnPath, entries: shopEntries() }));
    const lines: string[] = [];
    const z = ZoningStore.open(ws.home, ws.slnPath, { seed: repositoryZoningSeed(ws.slnPath, (l) => lines.push(l)) });
    expect(z.size).toBe(0);
    expect(z.fromRepository).toBe(false);
    expect(lines).toEqual([expect.stringMatching(/^zoning: \.codecivitas\/zoning\.json of the solution is not used: It names the path of a solution/)]);
    // A model file opened on its own has no repository zoning.
    expect(repositoryZoningSeed(ws.modelPath)).toBeNull();
  });
});

describe("server: a clone opens with the city planned", () => {
  const servers: CodeCivitasServer[] = [];
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => s.close()));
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

  it("lays the city out with the repository's zoning, offers no planning, and writes the home only on a change", async () => {
    const ws = shopWorkspace();
    writeZoningFile(ws.dir, zoningFileText(shopEntries(), "Shop").text);
    const repoBytes = readFileSync(zoningFileOf(ws.dir), "utf8");
    const lines: string[] = [];
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, pollMs: 50, sources: false, chronicle: false, log: (l) => lines.push(l) });
    servers.push(app);
    mkdirSync(join(ws.home, "models"), { recursive: true });
    writeFileSync(app.modelPathFor(ws.slnPath), JSON.stringify(ws.model));
    await app.open(ws.slnPath);
    await waitFor(() => app.hub.status.state === "ready" && app.hub.status.planning !== undefined);
    expect(app.hub.status.planning).toMatchObject({ districts: 2, openDistricts: 0, types: 2, openTypes: 0 });
    expect(formIn(app.hub.modelStore!.city, SERVICE)).toBe(BuildingForm.Post);
    expect(lines).toContain("zoning: none of yours for this solution yet; the city follows the 4 entries of .codecivitas/zoning.json");
    expect((await app.look()).text).not.toContain("not planned yet");
    expect(existsSync(zoningPathFor(ws.home, ws.slnPath))).toBe(false);

    // The user changes the plan: the home gets it, with what came from the repository; the repository's file stays.
    app.zone([{ target: RATES, form: "customs" }], { by: "user" });
    expect(JSON.parse(readFileSync(zoningPathFor(ws.home, ws.slnPath), "utf8")).entries).toHaveLength(4);
    expect(readFileSync(zoningFileOf(ws.dir), "utf8")).toBe(repoBytes);
  });
});
