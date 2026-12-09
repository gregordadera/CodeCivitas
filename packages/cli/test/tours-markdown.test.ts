/**
 * `codecivitas tours markdown`: arguments, the words around the document, and the command itself on a folder of tours
 * (the bundle; skipped without `pnpm build`). The traps: an error that ends with 0, a document that names absolute
 * paths, and a broken tour that takes the others with it.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readTour, type Tour } from "@codecivitas/core";
import { parseArgs } from "../src/args.js";
import { helpText } from "../src/text.js";
import { linkBoundary, markdownLinkBase, pickTour, toursMarkdownDocument, toursMarkdownWrittenText } from "../src/tours-markdown.js";

const pkgDir = fileURLToPath(new URL("..", import.meta.url));
const repo = join(pkgDir, "..", "..");
const built = existsSync(join(pkgDir, "dist", "cli.js"));
const EXAMPLE = readFileSync(join(repo, "schema", "examples", "shop-onboarding.tour.json"), "utf8");
const MODEL = join(repo, "schema", "examples", "shop.model.json");

describe("codecivitas tours markdown: arguments", () => {
  it("takes a target, --tour, --model, --lang and --output, and nothing of the window", () => {
    expect(parseArgs(["tours", "markdown"])).toEqual({ kind: "tours-markdown", target: null });
    expect(parseArgs(["tours", "markdown", "Shop.sln", "--tour", "shop", "--model", "m.json", "--lang", "de-CH", "--output", "docs/t.md"])).toEqual({ kind: "tours-markdown", target: "Shop.sln", tour: "shop", model: "m.json", lang: "de-CH", output: "docs/t.md" });
    expect(parseArgs(["tours", "markdown", "a", "b"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["tours", "markdown", "--json"])).toMatchObject({ kind: "error", message: expect.stringContaining('--json does not go with "codecivitas tours markdown"') });
    expect(parseArgs(["tours", "markdown", "--lang", "<b>"])).toMatchObject({ kind: "error", message: expect.stringContaining("--lang takes a language tag") });
    expect(parseArgs(["tours", "markdown", "--output"])).toMatchObject({ kind: "error", message: "--output needs a value." });
  });

  it("refuses its options elsewhere, rather than ignoring them", () => {
    expect(parseArgs(["tours", "check", "--tour", "x"])).toMatchObject({ kind: "error", message: '--tour goes with "codecivitas tours markdown".' });
    expect(parseArgs(["Shop.sln", "--output", "x.md"])).toMatchObject({ kind: "error", message: '--output goes with "codecivitas tours markdown" and "codecivitas city export".' });
    expect(parseArgs(["zoning", "export", "--lang", "de"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["tours"])).toMatchObject({ kind: "error", message: expect.stringContaining("codecivitas tours markdown") });
  });

  it("is in the help", () => {
    expect(helpText("0.0.0", { platform: "linux", viaNpx: false })).toContain("codecivitas tours markdown [solution|file]");
  });
});

describe("codecivitas tours markdown: words", () => {
  it("finds the tour asked for by name, case and ending aside", () => {
    expect(pickTour(["onboarding", "Billing"], "billing.tour.json")).toBe("Billing");
    expect(pickTour(["onboarding"], "other")).toBeNull();
  });

  it("links from the document's folder to the solution's, never by an absolute path", () => {
    const root = process.platform === "win32" ? "C:\\repo" : "/repo";
    expect(markdownLinkBase(join(root, "docs"), join(root, "src", "Shop"), root)).toBe("../src/Shop/");
    expect(markdownLinkBase(root, root, root)).toBe("");
    if (process.platform === "win32") expect(markdownLinkBase("D:\\out", "C:\\repo", "C:\\repo")).toBeUndefined();
  });

  it("never links up out of the repository: that way would spell the folders above it", () => {
    const top = process.platform === "win32" ? "C:\\Users\\someone" : "/home/someone";
    const repo = join(top, "work", "repo");
    // The document beside the repository, or far away on the same drive: the files are named without links.
    expect(markdownLinkBase(join(top, "work"), repo, repo)).toBeUndefined();
    expect(markdownLinkBase(join(top, "Desktop"), join(repo, "src"), repo)).toBeUndefined();
    // A folder whose name only starts with ".." is still inside.
    expect(markdownLinkBase(join(repo, "..docs"), repo, repo)).toBe("../");
  });

  it("finds the repository around the solution, or keeps to the solution's folder without one", () => {
    const top = process.platform === "win32" ? "C:\\x" : "/x";
    const repo = join(top, "repo");
    expect(linkBoundary(join(repo, "src", "Shop"), (d) => d === repo)).toBe(repo);
    expect(linkBoundary(repo, (d) => d === repo)).toBe(repo);
    expect(linkBoundary(join(repo, "src"), () => false)).toBe(join(repo, "src"));
  });

  it("puts several tours one after the other, and says what it wrote", () => {
    const tour = readTour(JSON.parse(EXAMPLE)).tour as Tour;
    const doc = toursMarkdownDocument([{ name: "a", tour }, { name: "b", tour: { ...tour, title: "Second" } }], {});
    expect(doc.match(/^# /gm)).toHaveLength(2);
    expect(doc).toContain("\n---\n\n# Second\n");
    expect(toursMarkdownWrittenText({ file: "docs/t.md", tours: [{ name: "a", tour }], model: true, linked: true })).toBe('Wrote docs/t.md: "Shop in five stops" (5 stations), with files and lines of the analysis, linked.');
  });
});

describe.skipIf(!built)("codecivitas tours markdown: the command", () => {
  const run = (args: string[], home: string, cwd?: string) =>
    spawnSync(process.execPath, [join(pkgDir, "bin", "codecivitas.mjs"), "tours", "markdown", ...args], { encoding: "utf8", ...(cwd ? { cwd } : {}), env: { ...process.env, CODECIVITAS_HOME: home, NO_COLOR: "1", FORCE_COLOR: "0" } });

  function folder(tours: Record<string, string>) {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-tours-md-"));
    mkdirSync(join(dir, ".codecivitas", "tours"), { recursive: true });
    for (const [name, text] of Object.entries(tours)) writeFileSync(join(dir, ".codecivitas", "tours", `${name}.tour.json`), text);
    return { dir, home: join(dir, ".home") };
  }

  it("writes the document to stdout with files and lines of the model, and no absolute path", () => {
    const t = folder({ shop: EXAMPLE });
    const r = run([t.dir, "--model", MODEL], t.home);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/^# Shop in five stops\n/);
    expect(r.stdout).toContain("`Shop.Billing.InvoiceService` · class · namespace `Shop.Billing` · `src/Shop.Core/Billing/InvoiceService.cs:12`");
    expect(r.stdout).not.toContain(t.dir);
    expect(r.stdout).not.toContain("](");
    expect(r.stderr).toBe("");
  });

  it("without a model: the names as written, and says so on stderr only", () => {
    const t = folder({ shop: EXAMPLE });
    const r = run([t.dir], t.home);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("Written without an analysis of the code");
    expect(r.stdout).not.toContain(".cs");
    expect(r.stderr).toContain("The symbols are listed as the tours name them");
  });

  it("writes into a file with links relative to it, and refuses what it cannot write", () => {
    const t = folder({ shop: EXAMPLE });
    mkdirSync(join(t.dir, "docs"));
    const r = run([t.dir, "--model", MODEL, "--output", join("docs", "shop.md")], t.home, t.dir);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('Wrote docs');
    const md = readFileSync(join(t.dir, "docs", "shop.md"), "utf8");
    expect(md).toContain("[`src/Shop.Core/Billing/InvoiceService.cs:12`](../src/Shop.Core/Billing/InvoiceService.cs#L12)");
    expect(md).not.toContain(t.dir);
    // Outside the solution's folder (no repository around it here): named, not linked, and no way up into the tree.
    const outside = mkdtempSync(join(tmpdir(), "codecivitas-tours-md-out-"));
    const away = run([t.dir, "--model", MODEL, "--output", join(outside, "shop.md")], t.home, t.dir);
    expect(away.status, away.stderr).toBe(0);
    const awayMd = readFileSync(join(outside, "shop.md"), "utf8");
    expect(awayMd).toContain("`src/Shop.Core/Billing/InvoiceService.cs:12`");
    expect(awayMd).not.toContain("](");
    expect(awayMd).not.toContain("../");
    expect(run([t.dir, "--output", "docs"], t.home, t.dir).status).toBe(2);
    expect(run([t.dir, "--output", join("nowhere", "x.md")], t.home, t.dir).status).toBe(2);
    expect(run([t.dir, "--output", "x.json"], t.home, t.dir).status).toBe(2);
  });

  it("picks one tour, or one tour file, and refuses a name that is not there", () => {
    const t = folder({ shop: EXAMPLE, other: EXAMPLE.replace("Shop in five stops", "Other tour") });
    const one = run([t.dir, "--tour", "OTHER"], t.home);
    expect(one.status).toBe(0);
    expect(one.stdout.match(/^# /gm)).toHaveLength(1);
    expect(one.stdout).toContain("# Other tour");
    const all = run([t.dir], t.home);
    expect(all.stdout.match(/^# /gm)).toHaveLength(2);
    const file = run([join(t.dir, ".codecivitas", "tours", "shop.tour.json"), "--model", MODEL], t.home);
    expect(file.status, file.stderr).toBe(0);
    expect(file.stdout).toContain("# Shop in five stops");
    const missing = run([t.dir, "--tour", "nope"], t.home);
    expect(missing.status).toBe(2);
    expect(missing.stderr).toContain('There is no tour "nope" in .codecivitas/tours. There are: other, shop.');
  });

  it("agrees with tours check on a member ID: the overload it names, or outdated, never another overload", () => {
    const wrong = "m:Paint.Core|Paint.Core.Mixer.Mix(int)";
    const right = "m:Paint.Core|Paint.Core.Mixer.Mix(Paint.Core.Color)";
    const tour = {
      schema: "codecivitas.tour/0.1",
      title: "Paint",
      lang: "en",
      level: "developer",
      origin: "agent",
      stations: [
        { title: "Mix an int", text: "The mixer takes a number.", scene: { open: { symbol: wrong, line: 2 } }, symbols: [wrong] },
        { title: "Mix a color", text: "The mixer takes a color.", scene: { open: { symbol: right } }, symbols: [right] },
        { title: "Mix by name", text: "Any overload.", scene: { open: { symbol: "Mixer.Mix" } }, symbols: ["Mixer.Mix"] },
      ],
    };
    const t = folder({ paint: JSON.stringify(tour, null, 2) });
    const model = (members: boolean) => ({
      schema: "codecivitas.model/0.1",
      source: { provider: "test", solution: "Paint.sln", analyzedAt: "2026-12-09T10:00:00Z", ...(members ? { parts: ["members"] } : {}) },
      projects: [{ id: "p:Paint.Core", name: "Paint.Core", path: "Paint.Core/Paint.Core.csproj", folder: null, isTest: false, analyzed: true }],
      types: [
        { id: "t:Paint.Core|Paint.Core.Mixer", project: "p:Paint.Core", ns: "Paint.Core", name: "Mixer", qualifiedName: "Paint.Core.Mixer", kind: "class", access: "public", outer: null, generated: false, files: [{ path: "Paint.Core/Mixer.cs", start: 3, end: 20 }], metrics: { loc: 18, members: 1 } },
        { id: "t:Paint.Core|Paint.Core.Color", project: "p:Paint.Core", ns: "Paint.Core", name: "Color", qualifiedName: "Paint.Core.Color", kind: "struct", access: "public", outer: null, generated: false, files: [{ path: "Paint.Core/Color.cs", start: 1, end: 9 }], metrics: { loc: 9, members: 0 } },
      ],
      members: members ? [{ id: right, type: "t:Paint.Core|Paint.Core.Mixer", name: "Mix", kind: "method", access: "public", file: 0, start: 5, end: 9, loc: 5 }] : [],
      edges: [],
    });
    const check = (file: string) =>
      spawnSync(process.execPath, [join(pkgDir, "bin", "codecivitas.mjs"), "tours", "check", t.dir, "--model", file], { encoding: "utf8", env: { ...process.env, CODECIVITAS_HOME: t.home, NO_COLOR: "1", FORCE_COLOR: "0" } });
    const station = (md: string, n: number) => md.split(/^## /m).find((x) => x.startsWith(`${n}. `))!;

    const withMembers = join(t.dir, "paint.model.json");
    writeFileSync(withMembers, JSON.stringify(model(true)));
    const c = check(withMembers);
    expect(c.status).toBe(1);
    expect(c.stdout).toMatch(/OUTDATED +paint/);
    expect(c.stdout).toContain(`station 1: ${wrong}\n`);
    const r = run([t.dir, "--model", withMembers, "--output", "paint.md"], t.home, t.dir);
    expect(r.status, r.stderr).toBe(0);
    const md = readFileSync(join(t.dir, "paint.md"), "utf8");
    expect(md.match(/^## \d+\. /gm)).toHaveLength(3);
    const one = station(md, 1);
    expect(one).toContain(`the code of \`${wrong}\` would open, but the analysis does not have it (outdated).`);
    expect(one).toContain(`- \`${wrong}\` · not in the analysis (renamed or removed since the tour was written?)`);
    expect(one).not.toContain("Mixer.cs");
    expect(station(md, 2)).toContain("- `Paint.Core.Mixer.Mix(Paint.Core.Color)` · method · namespace `Paint.Core` · [`Paint.Core/Mixer.cs:5`](Paint.Core/Mixer.cs#L5)");
    expect(station(md, 3)).toContain("- `Paint.Core.Mixer.Mix` · method · namespace `Paint.Core` · [`Paint.Core/Mixer.cs:5`](Paint.Core/Mixer.cs#L5)");

    const withoutMembers = join(t.dir, "paint-types.model.json");
    writeFileSync(withoutMembers, JSON.stringify(model(false)));
    const c2 = check(withoutMembers);
    expect(c2.status, c2.stdout).toBe(0);
    expect(c2.stdout).toContain(`station 1: ${wrong}; station 2: ${right}; station 3: Mixer.Mix`);
    const r2 = run([t.dir, "--model", withoutMembers], t.home, t.dir);
    expect(r2.status, r2.stderr).toBe(0);
    expect(r2.stdout).not.toContain("outdated");
    expect(station(r2.stdout, 1)).toContain(`the code of \`${wrong}\` opens at line 2.`);
    expect(station(r2.stdout, 1)).toContain("member, not checked (the analysis has no member data)");
  });

  it("writes the tours that can be read and ends with 1 for one that cannot; 1 with no tour; 2 with no folder", () => {
    const t = folder({ shop: EXAMPLE, half: EXAMPLE.slice(0, 200) });
    const r = run([t.dir], t.home);
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("# Shop in five stops");
    expect(r.stderr).toContain("Left out half.tour.json: it cannot be read (Not valid JSON");
    const empty = mkdtempSync(join(tmpdir(), "codecivitas-tours-md-"));
    const none = run([empty], join(empty, ".home"));
    expect(none.status).toBe(1);
    expect(none.stderr).toContain("No curated tours in");
    expect(none.stdout).toBe("");
    expect(run([join(empty, "nothing-here")], join(empty, ".home")).status).toBe(2);
    expect(run([t.dir, "--model", join(t.dir, "none.json")], t.home).status).toBe(2);
  });
});
