/**
 * `codecivitas bookmarks export`: the command line, its words, and the command itself on a solution with bookmarks in
 * the home (when the package is built).
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { BookmarkStore, readBookmarkFile } from "@codecivitas/server";
import { parseArgs } from "../src/args.js";
import { helpText } from "../src/text.js";
import { bookmarkFileShown, bookmarksExportNothingText, bookmarksExportText, bookmarksMissingText, bookmarksUnreadableText } from "../src/bookmarks-export.js";

const pkgDir = fileURLToPath(new URL("..", import.meta.url));
const built = existsSync(join(pkgDir, "dist", "cli.js"));
const terminal = { interactive: true };
const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";

describe("codecivitas bookmarks export: the command line", () => {
  it("takes one solution or folder and any number of --name", () => {
    expect(parseArgs(["bookmarks", "export"], terminal)).toEqual({ kind: "bookmarks-export", target: null });
    expect(parseArgs(["bookmarks", "export", "src/Shop.sln"], terminal)).toEqual({ kind: "bookmarks-export", target: "src/Shop.sln" });
    expect(parseArgs(["bookmarks", "export", "--name", "Billing flow", "--name=Taxes"], terminal)).toEqual({ kind: "bookmarks-export", target: null, names: ["Billing flow", "Taxes"] });
    for (const [args, message] of [
      [["bookmarks"], /needs what to do/],
      [["bookmarks", "import"], /Unknown bookmarks command "import"/],
      [["bookmarks", "Shop.sln"], /To export the bookmarks of Shop.sln: codecivitas bookmarks export Shop.sln/],
      [["bookmarks", "export", "a.sln", "b.sln"], /takes one solution or folder, not 2/],
      [["bookmarks", "export", "--no-browser"], /--no-browser does not go with "codecivitas bookmarks export" \(only --name <bookmark> does\)/],
      [["bookmarks", "export", "--port", "4000"], /--port does not go with/],
      [["bookmarks", "export", "--name"], /--name needs a value/],
      [["Shop.sln", "--name", "x"], /--name goes with "codecivitas bookmarks export"/],
      [["zoning", "export", "--name", "x"], /--name does not go with "codecivitas zoning export"/],
      [["tours", "check", "--name", "x"], /--name does not go with "codecivitas tours check"/],
      [["tours", "markdown", "--name", "x"], /--name does not go with "codecivitas tours markdown"/],
      [["bookmarks", "export", "--model", "m.json"], /--model does not go with "codecivitas bookmarks export"/],
      [["bookmarks", "export", "--tour", "a"], /--tour does not go with "codecivitas bookmarks export"/],
    ] as const) {
      expect(parseArgs([...args], terminal)).toMatchObject({ kind: "error", message: expect.stringMatching(message) });
    }
    // The other commands with files keep their own options beside it.
    expect(parseArgs(["tours", "check", "--model", "m.json"], terminal)).toMatchObject({ kind: "tours-check", model: "m.json" });
    expect(parseArgs(["tours", "markdown", "--model", "m.json", "--tour", "a"], terminal)).toMatchObject({ kind: "tours-markdown", model: "m.json", tour: "a" });
    // A folder named bookmarks is still opened with ./bookmarks.
    expect(parseArgs(["./bookmarks"], terminal)).toMatchObject({ kind: "open", target: "./bookmarks" });
    expect(parseArgs(["bookmarks"], terminal)).toMatchObject({ folder: "bookmarks" });
    expect(helpText("1.0.0", { platform: "linux", viaNpx: false })).toContain("codecivitas bookmarks export [solution] [--name <bookmark>]");
  });

  it("says what it wrote, kept and left out", () => {
    expect(bookmarkFileShown(".")).toBe(".codecivitas/bookmarks.json");
    expect(bookmarkFileShown("examples\\Shop\\")).toBe("examples/Shop/.codecivitas/bookmarks.json");
    const base = { shown: ".", count: 3, added: ["New"], replaced: ["Billing"], same: [], kept: 1, pathsLeftOut: 0, unreadable: 0, changed: true };
    expect(bookmarksExportText(base).slice(0, 4)).toEqual([
      "Wrote .codecivitas/bookmarks.json: 3 bookmarks.",
      '  Added: "New".',
      '  Replaced with yours: "Billing".',
      "  Kept from the file: 1 bookmark.",
    ]);
    const again = bookmarksExportText({ ...base, shown: "src", count: 1, added: [], replaced: [], same: ["A"], kept: 0, pathsLeftOut: 2, unreadable: 1, changed: false });
    expect(again.slice(0, 4)).toEqual([
      "src/.codecivitas/bookmarks.json is up to date: 1 bookmark.",
      '  In the file as yours already: "A".',
      "  Left out: 2 bookmarks that named an absolute path of this machine.",
      "  Left out: 1 bookmark a clone would not read (a control character in the name or an ID).",
    ]);
    expect(bookmarksUnreadableText(".codecivitas/bookmarks.json", 2)).toMatch(/^\.codecivitas\/bookmarks\.json holds 2 bookmarks this version of CodeCivitas cannot read .* would lose them\.\n  .*nothing was written\.$/);
    expect(bookmarksExportNothingText("Shop.sln", ".", true)).toMatch(/^There is no bookmark of yours for Shop.sln in the CodeCivitas home yet\.\n[\s\S]*\n  \.codecivitas\/bookmarks\.json stays as it is\.$/);
    expect(bookmarksMissingText(["Nope"], "Shop.sln", ["A", "B"])).toBe('No bookmark of yours is named "Nope" for Shop.sln; nothing was written.\n  Yours: "A", "B".');
  });
});

describe.skipIf(!built)("codecivitas bookmarks export: the command", () => {
  const run = (args: string[], home: string, cwd?: string) =>
    spawnSync(process.execPath, [join(pkgDir, "bin", "codecivitas.mjs"), "bookmarks", "export", ...args], { encoding: "utf8", ...(cwd ? { cwd } : {}), env: { ...process.env, CODECIVITAS_HOME: home, NO_COLOR: "1", FORCE_COLOR: "0" } });
  const view = (name: string, extra: object = {}) => ({ name, select: [SERVICE], lens: "relations", focus: null, frame: [SERVICE], ...extra });

  it("puts the user's bookmarks of the home into the file beside the solution, without paths, and the server's reader takes them", () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-bookmarks-export-"));
    const home = join(dir, ".home");
    const sln = join(dir, "Shop.sln");
    writeFileSync(sln, "");

    // Nothing saved yet: exit code 1, no file.
    const none = run([], home, dir);
    expect(none.status).toBe(1);
    expect(none.stderr).toContain("There is no bookmark of yours for Shop.sln in the CodeCivitas home yet.");
    expect(existsSync(join(dir, ".codecivitas"))).toBe(false);

    const store = BookmarkStore.open(home, sln);
    store.save(view("Billing flow"));
    store.save(view("Private note", { lens: "overview" }));
    store.save(view("A path in an ID", { select: [`t:P|${join(dir, "x")}`] }));

    // Only the one named; a name that is not one of the user's writes nothing.
    const missing = run(["--name", "Nope"], home, dir);
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain('No bookmark of yours is named "Nope" for Shop.sln; nothing was written.');
    const one = run(["Shop.sln", "--name", "billing FLOW"], home, dir);
    expect(one.stderr).toBe("");
    expect(one.status).toBe(0);
    expect(one.stdout.split("\n").slice(0, 2)).toEqual(["Wrote .codecivitas/bookmarks.json: 1 bookmark.", '  Added: "Billing flow".']);
    expect(readBookmarkFile(dir, "Shop").bookmarks!.map((b) => b.name)).toEqual(["Billing flow"]);

    // A teammate's bookmark in the file stays; all of the user's go in, but none that names a path.
    const file = join(dir, ".codecivitas", "bookmarks.json");
    const value = JSON.parse(readFileSync(file, "utf8")) as { bookmarks: object[] };
    value.bookmarks.unshift(view("Team view"));
    writeFileSync(file, JSON.stringify(value, null, 2));
    const all = run(["."], home, dir);
    expect(all.status).toBe(0);
    expect(all.stdout).toContain("Wrote .codecivitas/bookmarks.json: 3 bookmarks.");
    expect(all.stdout).toContain('  Added: "Private note".');
    expect(all.stdout).toContain('  In the file as yours already: "Billing flow".');
    expect(all.stdout).toContain("  Kept from the file: 1 bookmark.");
    expect(all.stdout).toContain("  Left out: 1 bookmark that named an absolute path of this machine.");
    const text = readFileSync(file, "utf8");
    expect(text).not.toContain(dir);
    expect(text).not.toMatch(/"solution"|savedAt/);
    expect(readBookmarkFile(dir, "Shop")).toMatchObject({ skipped: 0 });
    expect(readBookmarkFile(dir, "Shop").bookmarks!.map((b) => b.name)).toEqual(["Team view", "Billing flow", "Private note"]);

    // Again: the same bytes, nothing written.
    const again = run([], home, dir);
    expect(again.status).toBe(0);
    expect(again.stdout).toContain("is up to date: 3 bookmarks.");

    // Nor one with a bookmark this version cannot read: it would be lost.
    const newer = JSON.parse(readFileSync(file, "utf8")) as { bookmarks: object[] };
    newer.bookmarks.push(view("From a newer version", { lens: "future-lens" }));
    const newerText = JSON.stringify(newer, null, 2);
    writeFileSync(file, newerText);
    const skipped = run([], home, dir);
    expect(skipped.status).toBe(1);
    expect(skipped.stderr).toContain(".codecivitas/bookmarks.json holds 1 bookmark this version of CodeCivitas cannot read");
    expect(readFileSync(file, "utf8")).toBe(newerText);

    // A file the reader leaves aside is not overwritten.
    writeFileSync(file, "{ broken");
    const broken = run([], home, dir);
    expect(broken.status).toBe(1);
    expect(broken.stderr).toContain(".codecivitas/bookmarks.json is there but cannot be used: Not valid JSON");
    expect(readFileSync(file, "utf8")).toBe("{ broken");

    // Not a solution: exit code 2.
    const empty = mkdtempSync(join(tmpdir(), "codecivitas-bookmarks-export-"));
    mkdirSync(join(empty, "sub"));
    const no = run([], home, empty);
    expect(no.status).toBe(2);
    expect(no.stderr).toContain("No .sln, .slnx or .slnf was found here");
    // Several starts of the command in one test: the default 5 s is too short on a busy machine.
  }, 60_000);
});
