/**
 * `codecivitas tours check --json` and `--github`, the translations to check, and the
 * command word "tours" beside a folder of that name. The traps: a machine format whose fields change or carry null, an
 * annotation that breaks on a ":" or "," in a path or message, a line that points at the wrong station, and a
 * folder named tours that cannot be opened without a hint how.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { TourFileCheck } from "@codecivitas/core";
import { parseArgs } from "../src/args.js";
import {
  tourFileLines,
  tourStationLines,
  toursCheckAnnotations,
  toursCheckJson,
  toursCheckText,
  type ToursCheckInput,
} from "../src/tours-check.js";

const pkgDir = fileURLToPath(new URL("..", import.meta.url));
const repo = join(pkgDir, "..", "..");
const built = existsSync(join(pkgDir, "dist", "cli.js"));
const EXAMPLE = readFileSync(join(repo, "schema", "examples", "shop-onboarding.tour.json"), "utf8");
const MODEL = join(repo, "schema", "examples", "shop.model.json");

const ok = (name: string): TourFileCheck => ({ name, title: "Shop", stations: 5, problems: [], outdated: [], ok: true });
const input = (over: Partial<ToursCheckInput> = {}): ToursCheckInput => ({ shown: ".", link: false, files: [ok("shop")], unlisted: [], model: { shown: "the last analysis", types: 12, analyzedAt: "2026-11-28T09:00:00Z" }, ...over });

describe("tours check: arguments of the formats and the word tours", () => {
  it("takes --json or --github with tours check only, not both", () => {
    expect(parseArgs(["tours", "check", "--json"])).toEqual({ kind: "tours-check", target: null, format: "json" });
    expect(parseArgs(["tours", "check", "src", "--github", "--model", "m.json"])).toEqual({ kind: "tours-check", target: "src", model: "m.json", format: "github" });
    expect(parseArgs(["tours", "check", "--json", "--github"])).toMatchObject({ kind: "error", message: expect.stringContaining("do not go together") });
    expect(parseArgs(["Shop.sln", "--json"])).toMatchObject({ kind: "error", message: '--json goes with "codecivitas tours check" and "codecivitas validate".' });
    expect(parseArgs(["--github"])).toMatchObject({ kind: "error" });
  });

  it("names the folder tours where the command word took it, and the check of a path given without check", () => {
    expect(parseArgs(["tours"])).toMatchObject({ kind: "error", folder: "tours" });
    expect(parseArgs(["tours", "Shop.sln"])).toMatchObject({ kind: "error", folder: "tours", message: expect.stringContaining("To check the tours of Shop.sln: codecivitas tours check Shop.sln.") });
    expect(parseArgs(["tours", "edit"])).toMatchObject({ kind: "error", folder: "tours" });
    expect((parseArgs(["tours", "edit"]) as { message: string }).message).not.toContain("To check");
    // Written as a path it is the folder.
    expect(parseArgs(["./tours"])).toMatchObject({ kind: "open", target: "./tours" });
    expect(parseArgs(["tours/"])).toMatchObject({ kind: "open", target: "tours/" });
  });
});

describe("tours check: translations to check", () => {
  it("names them under the tour without failing, and counts them at the end", () => {
    const f: TourFileCheck = { ...ok("shop"), staleTexts: [{ station: 3, lang: "de" }, { station: 3, lang: "en", level: "beginner" }] };
    const out = toursCheckText(input({ files: [f] }));
    expect(out.failed).toBe(false);
    expect(out.lines).toContain("                    2 translations to check (the station's text changed since): station 3 de, station 3 en beginner");
    expect(out.lines.at(-1)).toBe("The tour is OK. 2 translations to check.");
  });
});

describe("tours check --json: who stands behind the words", () => {
  it("gives origin, author and draftedBy when the file names them, and leaves them out otherwise", () => {
    const reviewed: TourFileCheck = { ...ok("shop"), origin: "reviewed", author: "Jane", draftedBy: "Codex" };
    const plain: TourFileCheck = { ...ok("plain"), origin: "agent" };
    const j = toursCheckJson(input({ files: [reviewed, plain] }));
    expect(j.tours[0]).toMatchObject({ name: "shop", origin: "reviewed", author: "Jane", draftedBy: "Codex" });
    expect(j.tours[1]).toMatchObject({ name: "plain", origin: "agent" });
    expect(j.tours[1]).not.toHaveProperty("author");
    expect(j.tours[1]).not.toHaveProperty("draftedBy");
    expect(JSON.stringify(j)).not.toContain("null");
    // The lines stay as they were: no author in the text format.
    expect(toursCheckText(input({ files: [reviewed] })).lines.join("\n")).not.toContain("Codex");
  });
});

describe("tours check --json", () => {
  it("prints the check with stable field names and no null", () => {
    const outdated: TourFileCheck = { ...ok("old"), ok: false, outdated: [{ station: 2, missing: ["Shop.Gone"] }], staleTexts: [{ station: 1, lang: "de" }] };
    const broken: TourFileCheck = { name: "bad", title: null, stations: 0, problems: ["Not valid JSON at line 1, column 3."], outdated: [], ok: false };
    const format: TourFileCheck = { ...ok("odd"), ok: false, problems: ["Station 1: scene: 1 unknown field left out."] };
    const j = toursCheckJson(input({ shown: "src\\", files: [ok("shop"), outdated, broken, format], unlisted: ["my tour.tour.json"], model: { shown: '"m.json"', types: 12, file: "m.json" } }));
    expect(j).toEqual({
      schema: "codecivitas.tours-check/0.1",
      ok: false,
      folder: "src/.codecivitas/tours",
      link: false,
      checked: "symbols",
      model: { from: "file", file: "m.json", types: 12, members: true },
      tours: [
        { name: "shop", file: "src/.codecivitas/tours/shop.tour.json", status: "ok", title: "Shop", stations: 5, problems: [], outdated: [], unchecked: [], staleTexts: [] },
        { name: "old", file: "src/.codecivitas/tours/old.tour.json", status: "outdated", title: "Shop", stations: 5, problems: [], outdated: [{ station: 2, missing: ["Shop.Gone"] }], unchecked: [], staleTexts: [{ station: 1, lang: "de" }] },
        { name: "bad", file: "src/.codecivitas/tours/bad.tour.json", status: "broken", stations: 0, problems: ["Not valid JSON at line 1, column 3."], outdated: [], unchecked: [], staleTexts: [] },
        { name: "odd", file: "src/.codecivitas/tours/odd.tour.json", status: "format", title: "Shop", stations: 5, problems: ["Station 1: scene: 1 unknown field left out."], outdated: [], unchecked: [], staleTexts: [] },
      ],
      ignored: [{ file: "src/.codecivitas/tours/my tour.tour.json", reason: expect.stringMatching(/^The window does not list it: it needs a name of letters/) }],
      summary: { tours: 5, problems: 4, staleTexts: 1, unchecked: 0 },
    });
    expect(JSON.stringify(j)).not.toContain("null");
    // Without a model: the format only, and why.
    expect(toursCheckJson(input({ model: null, noModel: "This solution was not analysed yet." }))).toMatchObject({ ok: true, checked: "format", noModel: "This solution was not analysed yet." });
    expect(toursCheckJson(input())).toMatchObject({ ok: true, model: { from: "home", types: 12, analyzedAt: "2026-11-28T09:00:00Z" } });
    expect(toursCheckJson(input({ link: true, files: [] }))).toMatchObject({ ok: false, link: true, tours: [], summary: { problems: 1 } });
  });

  it("names members a model without member data cannot check, as no problem, in every format", () => {
    const unchecked: TourFileCheck = { ...ok("shop"), unchecked: [{ station: 2, members: ["InvoiceService.Issue"] }, { station: 4, members: ["A.B", "C.D"] }] };
    const model = { shown: '"m.json"', types: 12, file: "m.json", members: false };
    const text = toursCheckText(input({ files: [unchecked], model }));
    expect(text.failed).toBe(false);
    expect(text.lines[0]).toMatch(/\. It has no member data, so members are not checked\.$/);
    expect(text.lines[1]).toMatch(/^OK {8}shop/);
    expect(text.lines[2]!.trim()).toBe("2 stations not checked, the model has no member data: station 2: InvoiceService.Issue; station 4: A.B, C.D");
    expect(text.lines.at(-1)).toBe("The tour is OK. 2 stations not checked (no member data).");
    const j = toursCheckJson(input({ files: [unchecked], model }));
    expect(j).toMatchObject({ ok: true, model: { members: false }, summary: { problems: 0, unchecked: 2 } });
    expect(j.tours[0]).toMatchObject({ status: "ok", unchecked: [{ station: 2, members: ["InvoiceService.Issue"] }, { station: 4, members: ["A.B", "C.D"] }] });
    const notes = toursCheckAnnotations(input({ files: [unchecked], model }), ".codecivitas/tours", new Map([["shop", [10, 20, 30, 40, 50]]]));
    expect(notes).toEqual([
      "::warning file=.codecivitas/tours/shop.tour.json,line=20,title=Members not checked::Station 2: the model has no member data, so InvoiceService.Issue is not checked.",
      "::warning file=.codecivitas/tours/shop.tour.json,line=40,title=Members not checked::Station 4: the model has no member data, so A.B, C.D are not checked.",
    ]);
  });
});

describe("tours check --github", () => {
  it("finds the line each station starts on, as JSON.parse reads the file", () => {
    const lines = tourStationLines(EXAMPLE);
    expect(lines).toHaveLength(5);
    const text = EXAMPLE.split("\n");
    for (const [i, line] of lines.entries()) expect(text[line - 1]!.trim(), `station ${i + 1}`).toBe("{");
    expect(lines[0]).toBe(10);
    // Strings with brackets and escapes, stations on one line, a nested "stations" key, and the last "stations" wins.
    const odd = '{"title": "a [b] {c} \\"stations\\"",\n "x": {"stations": [1, 2]},\n "stations": [\n  {"text": "]"}, {"text": "x"},\n\n  {"scene": {}}\n ]\n}';
    expect(tourStationLines(odd)).toEqual([4, 4, 6]);
    expect(tourStationLines('{"stations": [{}], "stations": [\n{}, {}]}')).toEqual([2, 2]);
    expect(tourStationLines("[]")).toEqual([]);
  });

  it("annotates every problem on the line of its station, translations as warnings, with escaped values", () => {
    const outdated: TourFileCheck = { ...ok("old"), ok: false, outdated: [{ station: 2, missing: ["Shop.Gone", "A:B,C"] }], staleTexts: [{ station: 3, lang: "de" }] };
    const broken: TourFileCheck = { name: "bad", title: null, stations: 0, problems: ["Not valid JSON at line 7, column 3."], outdated: [], ok: false };
    const format: TourFileCheck = { ...ok("odd"), ok: false, problems: ["Station 1: scene: 1 unknown field left out.", "title is missing."] };
    const lines = new Map([["old", [10, 20, 30]], ["odd", [5]]]);
    const a = toursCheckAnnotations(input({ files: [ok("shop"), outdated, broken, format], unlisted: ["x,y.tour.json"] }), "src/.codecivitas/tours", lines);
    expect(a).toEqual([
      "::error file=src/.codecivitas/tours/old.tour.json,line=20,title=Outdated tour station::Station 2 names symbols the model lacks: Shop.Gone, A:B,C.",
      "::warning file=src/.codecivitas/tours/old.tour.json,line=30,title=Translation to check::Station 3: the de translation was written before the station's text changed; check it.",
      "::error file=src/.codecivitas/tours/bad.tour.json,line=7,title=Tour cannot play::The tour cannot play: Not valid JSON at line 7, column 3.",
      "::error file=src/.codecivitas/tours/odd.tour.json,line=5,title=Tour format::Reading the tour changed it: Station 1: scene: 1 unknown field left out.",
      "::error file=src/.codecivitas/tours/odd.tour.json,title=Tour format::Reading the tour changed it: title is missing.",
      expect.stringMatching(/^::error file=src\/\.codecivitas\/tours\/x%2Cy\.tour\.json,title=Tour file ignored::x,y\.tour\.json: the window does not list it/),
    ]);
    // A line break or a per cent sign in a message cannot end the command early.
    const odd: TourFileCheck = { ...ok("o"), ok: false, problems: ["100% \r\nnext"] };
    expect(toursCheckAnnotations(input({ files: [odd] }), ".codecivitas/tours")).toEqual(["::error file=.codecivitas/tours/o.tour.json,title=Tour format::Reading the tour changed it: 100%25 %0D%0Anext"]);
    expect(toursCheckAnnotations(input({ link: true, files: [] }), ".codecivitas/tours")).toEqual(["::error title=CodeCivitas tours::.codecivitas/tours is a link or not a folder; tours are read only from a plain folder there."]);
    expect(toursCheckAnnotations(input(), ".codecivitas/tours")).toEqual([]);
  });

  it("puts a tour that cannot play on the line of its reason where the file tells", () => {
    const text = '{\n  "title": "T",\n  "schema": "other/1",\n  "stations": [\n    {"text": ""},\n    {"text": ""}\n  ]\n}\n';
    const scan = tourFileLines(text);
    expect(scan.keys).toMatchObject({ title: 2, schema: 3, stations: 4 });
    expect(scan.stations).toEqual([5, 6]);
    const broken = (problems: string[]): TourFileCheck => ({ name: "bad", title: null, stations: 0, problems, outdated: [], ok: false });
    const at = (problems: string[], lines = new Map([["bad", scan]])) => toursCheckAnnotations(input({ files: [broken(problems)] }), ".codecivitas/tours", lines)[0];
    expect(at(["Not a tour of CodeCivitas."])).toBe("::error file=.codecivitas/tours/bad.tour.json,line=3,title=Tour cannot play::The tour cannot play: Not a tour of CodeCivitas.");
    // The reason comes last, after what the reader corrected on the way; the text names it first too.
    expect(at(["Station 1: text is missing.", "Station 2: text is missing.", "No station can play."])).toBe("::error file=.codecivitas/tours/bad.tour.json,line=4,title=Tour cannot play::The tour cannot play: No station can play.");
    expect(at(["A tour is a JSON object."])).toContain(",line=1,");
    expect(at(["Larger than 512 KB."])).not.toContain("line=");
    expect(at(["Not valid JSON at line 7, column 3."], new Map())).toContain(",line=7,");
    expect(toursCheckText(input({ files: [broken(["title is missing.", "No station can play."])] })).lines).toEqual(expect.arrayContaining(["BROKEN    bad       No station can play.", "                    title is missing."]));
  });
});

describe.skipIf(!built)("tours check --json, --github and the word tours: the command", () => {
  const bin = join(pkgDir, "bin", "codecivitas.mjs");
  const run = (args: string[], cwd: string, home: string) => spawnSync(process.execPath, [bin, ...args], { cwd, encoding: "utf8", env: { ...process.env, CODECIVITAS_HOME: home, NO_COLOR: "1", FORCE_COLOR: "0" } });

  function folder(tours: Record<string, string>) {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-tours-"));
    mkdirSync(join(dir, ".codecivitas", "tours"), { recursive: true });
    for (const [name, text] of Object.entries(tours)) writeFileSync(join(dir, ".codecivitas", "tours", `${name}.tour.json`), text);
    return { dir, home: join(dir, ".home") };
  }

  it("prints one JSON object with the same exit code", () => {
    const t = folder({ shop: EXAMPLE, old: EXAMPLE.replaceAll("InvoiceService", "BillingService") });
    const r = run(["tours", "check", ".", "--json", "--model", MODEL], t.dir, t.home);
    expect(r.status, r.stderr).toBe(1);
    const j = JSON.parse(r.stdout);
    expect(j).toMatchObject({ schema: "codecivitas.tours-check/0.1", ok: false, folder: ".codecivitas/tours", checked: "symbols", model: { from: "file", types: expect.any(Number) } });
    expect(j.tours.map((x: { name: string; status: string }) => [x.name, x.status])).toEqual([["old", "outdated"], ["shop", "ok"]]);
    const good = folder({ shop: EXAMPLE });
    expect(run(["tours", "check", "--json", "--model", MODEL], good.dir, good.home).status).toBe(0);
  });

  it("adds annotations on the lines of the outdated stations, relative to the working folder", () => {
    const t = folder({ old: EXAMPLE.replaceAll("InvoiceService", "BillingService") });
    const r = run(["tours", "check", "--github", "--model", MODEL], t.dir, t.home);
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/^OUTDATED +old/m);
    const lines = tourStationLines(EXAMPLE);
    const notes = r.stdout.split("\n").filter((l) => l.startsWith("::"));
    expect(notes).toEqual([2, 3, 4].map((s) => expect.stringMatching(new RegExp(`^::error file=\\.codecivitas/tours/old\\.tour\\.json,line=${lines[s - 1]},title=Outdated tour station::Station ${s} names`))));
  });

  it("says how to open a folder named tours, only when there is one", () => {
    const t = folder({});
    const without = run(["tours"], t.dir, t.home);
    expect(without.status).toBe(2);
    expect(without.stderr).not.toContain("./tours");
    mkdirSync(join(t.dir, "tours"));
    const withFolder = run(["tours"], t.dir, t.home);
    expect(withFolder.status).toBe(2);
    expect(withFolder.stderr).toContain("To open the folder named tours, write: codecivitas ./tours");
  });
});
