/**
 * `codecivitas zoning export`: the command line, its words, and the command itself on a solution with a zoning in the
 * home (when the package is built).
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readZoningFile, ZoningStore } from "@codecivitas/server";
import { parseArgs } from "../src/args.js";
import { helpText } from "../src/text.js";
import { zoningExportNothingText, zoningExportText, zoningFileShown } from "../src/zoning-export.js";

const pkgDir = fileURLToPath(new URL("..", import.meta.url));
const built = existsSync(join(pkgDir, "dist", "cli.js"));
const terminal = { interactive: true };

describe("codecivitas zoning export: the command line", () => {
  it("takes one solution or folder and no options", () => {
    expect(parseArgs(["zoning", "export"], terminal)).toEqual({ kind: "zoning-export", target: null });
    expect(parseArgs(["zoning", "export", "src/Shop.sln"], terminal)).toEqual({ kind: "zoning-export", target: "src/Shop.sln" });
    for (const [args, message] of [
      [["zoning"], /needs what to do/],
      [["zoning", "import"], /Unknown zoning command "import"/],
      [["zoning", "Shop.sln"], /To export the zoning of Shop.sln: codecivitas zoning export Shop.sln/],
      [["zoning", "export", "a.sln", "b.sln"], /takes one solution or folder, not 2/],
      [["zoning", "export", "--no-browser"], /--no-browser does not go with "codecivitas zoning export"/],
      [["zoning", "export", "--port", "4000"], /--port does not go with/],
    ] as const) {
      expect(parseArgs([...args], terminal)).toMatchObject({ kind: "error", message: expect.stringMatching(message) });
    }
    // A folder named zoning is still opened with ./zoning.
    expect(parseArgs(["./zoning"], terminal)).toMatchObject({ kind: "open", target: "./zoning" });
    expect(helpText("1.0.0", { platform: "linux", viaNpx: false })).toContain("codecivitas zoning export [solution]");
  });

  it("says what it wrote and what it left out", () => {
    expect(zoningFileShown(".")).toBe(".codecivitas/zoning.json");
    expect(zoningFileShown("examples\\Shop\\")).toBe("examples/Shop/.codecivitas/zoning.json");
    expect(zoningExportText({ shown: ".", districts: 7, types: 16, lost: 0, pathsLeftOut: 0, changed: true })[0]).toBe("Wrote .codecivitas/zoning.json: 7 districts and 16 types.");
    const again = zoningExportText({ shown: "src", districts: 0, types: 1, lost: 2, pathsLeftOut: 1, changed: false });
    expect(again.slice(0, 3)).toEqual([
      "src/.codecivitas/zoning.json is up to date: 1 type.",
      "  Left out: 2 entries of types that are gone from the code.",
      "  Left out: 1 text that named an absolute path of this machine.",
    ]);
    expect(zoningExportNothingText("Shop.sln", ".", true)).toMatch(/^There is no zoning of yours for Shop.sln in the CodeCivitas home yet\.\n[\s\S]*\n  \.codecivitas\/zoning\.json stays as it is\.$/);
  });
});

describe.skipIf(!built)("codecivitas zoning export: the command", () => {
  const run = (args: string[], home: string, cwd?: string) =>
    spawnSync(process.execPath, [join(pkgDir, "bin", "codecivitas.mjs"), "zoning", "export", ...args], { encoding: "utf8", ...(cwd ? { cwd } : {}), env: { ...process.env, CODECIVITAS_HOME: home, NO_COLOR: "1", FORCE_COLOR: "0" } });

  it("writes the zoning of the home beside the solution, without paths, and the server's reader takes it", () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-zoning-export-"));
    const home = join(dir, ".home");
    const sln = join(dir, "Shop.sln");
    writeFileSync(sln, "");

    // Nothing planned yet: exit code 1, no file.
    const none = run([], home, dir);
    expect(none.status).toBe(1);
    expect(none.stderr).toContain("There is no zoning of yours for Shop.sln in the CodeCivitas home yet.");
    expect(existsSync(join(dir, ".codecivitas"))).toBe(false);

    const z = ZoningStore.open(home, sln);
    z.set({ id: "~n:p:Shop.Core|Shop.Billing", name: "Shop.Billing", kind: "district" }, { by: "agent", agent: "Claude" }, { ring: "core", reason: "the heart" });
    z.set({ id: "t:Shop.Core|Shop.Billing.InvoiceService", name: "Shop.Billing.InvoiceService", kind: "class" }, { by: "user" }, { form: "post", reason: `see ${join(dir, "notes.txt")}` });

    const out = run(["Shop.sln"], home, dir);
    expect(out.stderr).toBe("");
    expect(out.status).toBe(0);
    expect(out.stdout.split("\n").slice(0, 2)).toEqual(["Wrote .codecivitas/zoning.json: 1 district and 1 type.","  Left out: 1 text that named an absolute path of this machine."]);
    const text = readFileSync(join(dir, ".codecivitas", "zoning.json"), "utf8");
    expect(text).not.toContain(dir);
    expect(text).not.toContain('"solution"');
    expect(JSON.parse(text).solutionName).toBe("Shop");
    expect(readZoningFile(dir)).toMatchObject({ skipped: 0, entries: [expect.objectContaining({ kind: "district" }), expect.objectContaining({ user: expect.objectContaining({ form: "post" }) })] });

    // Again: the same bytes, nothing written; a folder finds its solution.
    const again = run([dir], home);
    expect(again.status).toBe(0);
    expect(again.stdout).toContain("is up to date: 1 district and 1 type.");

    // Not a solution: exit code 2.
    const empty = mkdtempSync(join(tmpdir(), "codecivitas-zoning-export-"));
    mkdirSync(join(empty, "sub"));
    const no = run([], home, empty);
    expect(no.status).toBe(2);
    expect(no.stderr).toContain("No .sln, .slnx or .slnf was found here");
  });
});
