/**
 * `codecivitas city export`: the command line, the comments taken out of the model, the traces of this machine, the
 * page, the words, the tours resolved, the city collected from a real server (no source text, read back by the page's
 * own bridge) and the command itself on the sample city and on model files (when the package is built).
 */

import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir, tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { TOUR_SCHEMA, type Model, type ServerMessage, type Tour, type ViewCapabilities } from "@codecivitas/core";
import { parseArgs } from "../src/args.js";
import { collectCity, exportHome, resolveTour } from "../src/city-data.js";
import {
  CITY_DATA_SLOT,
  CITY_PAGE_MARK,
  cityExportText,
  cityOfPage,
  cityPage,
  defaultCityFile,
  findTraces,
  isCityPage,
  isPageName,
  machineNames,
  withoutComments,
} from "../src/city-export.js";
import { ensureSample } from "../src/sample.js";
import { SolutionSettings } from "../../server/src/settings.js";
import { helpText } from "../src/text.js";
import { withUncertainReasons } from "../../server/src/details-facts.js";
import { searchMembers } from "../../server/src/member-search.js";
import { CityBridge } from "../../view/src/bridge/city.js";
import { cityFiles, readCityFile } from "../../view/src/bridge/city-file.js";

const pkgDir = fileURLToPath(new URL("..", import.meta.url));
const built = existsSync(join(pkgDir, "dist", "cli.js")) && existsSync(join(pkgDir, "dist", "city.html"));
const terminal = { interactive: true };
/** Written into the sample's source, a summary and a code note: none of it may reach the page. */
const SECRET = "codecivitas-secret-7f3a";

describe("codecivitas city export: the command line", () => {
  it("takes one solution, folder or model file, --sample and --output", () => {
    expect(parseArgs(["city", "export"], terminal)).toEqual({ kind: "city-export", target: null, sample: false });
    expect(parseArgs(["city", "export", "src/Shop.sln", "--output", "shop.html"], terminal)).toEqual({ kind: "city-export", target: "src/Shop.sln", sample: false, output: "shop.html" });
    expect(parseArgs(["city", "export", "--sample"], terminal)).toEqual({ kind: "city-export", target: null, sample: true });
    for (const [args, message] of [
      [["city"], /needs what to do: codecivitas city export/],
      [["city", "import"], /Unknown city command "import"/],
      [["city", "Shop.sln"], /To export the city of Shop.sln: codecivitas city export Shop.sln/],
      [["city", "export", "a.sln", "b.sln"], /takes one solution, folder or model file, not 2/],
      [["city", "export", "--sample", "Shop.sln"], /--sample exports the sample city; leave out "Shop.sln"/],
      [["city", "export", "--port", "4000"], /--port does not go with "codecivitas city export"/],
      [["city", "export", "--model", "x.json"], /--model does not go with "codecivitas city export"/],
      [["city", "export", "--no-browser"], /--no-browser does not go with/],
      [["city", "export", "--name", "x"], /--name does not go with "codecivitas city export"/],
      [["bookmarks", "export", "--output", "x.html"], /--output does not go with "codecivitas bookmarks export"/],
      [["city", "export", "--output"], /--output needs a value/],
    ] as const) {
      expect(parseArgs([...args], terminal)).toMatchObject({ kind: "error", message: expect.stringMatching(message) });
    }
    expect(parseArgs(["city"], terminal)).toMatchObject({ folder: "city" });
    expect(parseArgs(["./city"], terminal)).toMatchObject({ kind: "open", target: "./city" });
    expect(helpText("1.0.0", { platform: "linux", viaNpx: false })).toContain("codecivitas city export [solution] [--sample] [--output <file>]");
  });

  it("names the file after the solution and writes only web pages", () => {
    expect(defaultCityFile("Shop.sln")).toBe("Shop.city.html");
    expect(defaultCityFile("My Shop.slnx")).toBe("My_Shop.city.html");
    expect(defaultCityFile("x.model.json")).toBe("x.city.html");
    expect(isPageName("a.html") && isPageName("b.HTM")).toBe(true);
    expect(isPageName("a.json") || isPageName("a")).toBe(false);
    expect(isCityPage(`<head>${CITY_PAGE_MARK}`)).toBe(true);
    expect(isCityPage("<html><head><title>mine</title>")).toBe(false);
  });
});

describe("codecivitas city export: what goes into the page", () => {
  it("takes the comments out of the model and keeps the names", () => {
    const model = {
      types: [{ name: "Order", summary: `The ${SECRET} order.`, aiTags: { purpose: SECRET }, notes: [{ kind: "todo", form: "comment", text: SECRET, line: 3 }], attributes: [{ name: "Route", args: `"api/${SECRET}"` }] }],
      members: [{ name: "Pay", summary: SECRET, notes: [{ kind: "keep", form: "attribute", text: SECRET }] }],
    };
    const { left } = withoutComments(model);
    expect(JSON.stringify(model)).not.toContain(SECRET);
    expect(left).toEqual({ summaries: 2, notes: 2, tags: 1, attributeArguments: 1 });
    expect(model.types[0]).toMatchObject({ name: "Order", notes: [{ kind: "todo", form: "comment", line: 3 }], attributes: [{ name: "Route" }] });
    expect(model.members[0]!.name).toBe("Pay");
  });

  it("finds the paths of this machine, also in keys, and the user only in a path", () => {
    const names = machineNames(["D:\\Work\\Shop"]);
    expect(names).toContain(homedir().replace(/[\\/]+$/, "").toLowerCase());
    expect(names).toContain("d:/work/shop");
    expect(names).toContain("d:\\work\\shop");
    const user = userInfo().username.toLowerCase();
    expect(names).not.toContain(user);
    const city = { details: { [`t:${join(homedir(), "x")}`]: { ok: true } }, model: { files: [{ path: "src/Order.cs" }, { path: "D:/Work/Shop/src/Order.cs" }] } };
    const found = findTraces(city, names);
    expect(found.some((f) => f.startsWith("details.") && f.includes("(key)"))).toBe(true);
    expect(found).toContain("model.files.1.path: d:/work/shop");
    expect(findTraces({ a: `Users${process.platform === "win32" ? "\\" : "/"}${user}` }, names)).toEqual([]);
    expect(findTraces({ a: "src/Shop/Order.cs", b: user }, names)).toEqual([]);
  });

  it("puts the city into the template once, packed, and reads it back", () => {
    const template = `<head>${CITY_PAGE_MARK}</head><script type="application/gzip" id="codecivitas-city" data-encoding="base64">${CITY_DATA_SLOT}</script>`;
    const city = { solution: "Shop.sln", text: "</script><!-- <script>" };
    const page = cityPage(template, city);
    expect(page).not.toContain(CITY_DATA_SLOT);
    expect(page).not.toContain("</script><!--");
    expect(cityOfPage(page)).toEqual(city);
    expect(() => cityPage(template.replace(CITY_DATA_SLOT, ""), city)).toThrow(/damaged/);
    expect(() => cityPage(template + CITY_DATA_SLOT, city)).toThrow(/damaged/);
    expect(cityOfPage("<html></html>")).toBeNull();
  });

  it("says that names from the code are inside and the source code is not", () => {
    const lines = cityExportText({ file: "Shop.city.html", bytes: 4.2 * 1024 * 1024, solution: "Shop.sln", types: 1234, projects: 12, tours: ["Paying"], example: false, left: { summaries: 3, notes: 1, tags: 0, attributeArguments: 0 }, plan: false });
    expect(lines[0]).toBe('Wrote Shop.city.html (4.2 MB): the city of Shop.sln, 1,234 types in 12 projects, with a tour made from the city and 1 tour of the solution ("Paying").');
    expect(lines.join("\n")).toMatch(/It contains names from the code: projects, namespaces, types, members and files/);
    expect(lines.join("\n")).toMatch(/It contains no source code and no comments \(left out: 3 documentation summaries, 1 reason of a code note\)\./);
    expect(lines.join("\n")).toMatch(/city plan was not found/);
    expect(lines.at(-1)).toMatch(/straight from disk/);
  });

  it("resolves a tour's refs to IDs, leaves out what is gone, and frames instead of opening the code", () => {
    const ids: Record<string, string[]> = { Order: ["t:Shop|Shop.Order"], Invoice: ["t:Shop|Shop.Invoice"] };
    const member: Record<string, string> = { "Order.Pay": "m:Shop|Shop.Order.Pay()" };
    const store = {
      index: { resolve: (ref: string) => (ids[ref] ? { ok: true as const, ids: ids[ref]! } : { ok: false as const }) },
      resolveMember: (ref: string) => member[ref] ?? null,
      label: (id: string) => id.split(".").at(-1)!,
      describeOpen: (m: string) => `Order.Pay() = method`.replace("Order.Pay()", m === member["Order.Pay"] ? "Order.Pay()" : m),
    };
    const one = (r: string) => ids[r] ?? (member[r] ? [member[r]!] : null);
    const resolveScene = (scene: { select?: string[]; camera?: { frame: string[] }; open?: { symbol: string } | null }) => {
      const out: Record<string, unknown> = { ...scene };
      for (const r of [...(scene.select ?? []), ...(scene.camera?.frame ?? []), ...(scene.open ? [scene.open.symbol] : [])]) if (!one(r)) return { ok: false as const, message: `"${r}" not found.` };
      if (scene.select) out.select = scene.select.flatMap((r) => one(r)!);
      if (scene.camera) out.camera = { frame: scene.camera.frame.flatMap((r) => one(r)!) };
      if (scene.open) out.open = { symbol: one(scene.open.symbol)![0] };
      return { ok: true as const, scene: out };
    };
    const tour: Tour = {
      schema: TOUR_SCHEMA,
      title: "Paying",
      lang: "en",
      level: "developer",
      origin: "agent",
      stations: [
        { text: "a", scene: { select: ["Order", "Gone"], lens: "relations" }, symbols: ["Order", "Gone"] },
        { text: "b", scene: { open: { symbol: "Order.Pay" } }, symbols: ["Order.Pay"] },
      ],
    };
    const out = resolveTour(tour, resolveScene as never, store);
    expect(out.outdated).toBe(1);
    expect(out.tour.stations[0]).toMatchObject({ scene: { select: ["t:Shop|Shop.Order"], lens: "relations" }, symbols: ["t:Shop|Shop.Order"] });
    expect(out.tour.stations[1]!.scene).toEqual({ camera: { frame: ["m:Shop|Shop.Order.Pay()"] } });
    expect(out.labels).toEqual({ "t:Shop|Shop.Order": "Order", "m:Shop|Shop.Order.Pay()": "Order.Pay()" });
  });
});

describe("codecivitas city export: the city from a server", () => {
  it("carries no source text and no comments, names no path, and the page's own bridge reads it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-city-collect-"));
    const sample = ensureSample(join(dir, "sample"), "test").model;
    // A secret in a source file, a summary and a code note: the export must carry none of them.
    const model = JSON.parse(readFileSync(sample, "utf8")) as Model;
    const typed = model.types.find((t) => t.files.length > 0 && (model.members ?? []).some((m) => m.type === t.id))!;
    typed.summary = `The ${SECRET} type.`;
    typed.notes = [...(typed.notes ?? []), { kind: "todo", form: "comment", text: SECRET }];
    writeFileSync(sample, JSON.stringify(model));
    appendFileSync(join(dir, "sample", "sample", typed.files[0]!.path), `\n// ${SECRET}\n`);

    const prepared = exportHome(join(dir, "export"), null, sample);
    expect(prepared.left.summaries).toBeGreaterThanOrEqual(1);
    const tour: Tour = { schema: TOUR_SCHEMA, title: "Own", lang: "en", level: "developer", origin: "human", stations: [{ text: "here", scene: { select: [typed.qualifiedName] }, symbols: [typed.qualifiedName] }] };
    const { city } = await collectCity({ home: prepared.home, model: prepared.model, solution: "Sample.slnx", example: true, version: "9.9.9", tours: [{ name: "own", tour }] });
    const json = JSON.stringify(city);
    expect(json).not.toContain(SECRET);
    expect(json).not.toContain(dir.replaceAll("\\", "\\\\"));
    expect(json).not.toContain(dir.replaceAll("\\", "/"));
    expect(findTraces(city, machineNames([dir]))).toEqual([]);
    expect(city.messages.map((m) => m.type)).toEqual(["model.status", "city", "codeSigns", "changes", "coverage", "churn"]);
    expect(Object.keys(city.details)).toHaveLength(model.types.length);
    expect(city.model.source.solution).toBe("Sample.slnx");
    expect(city.tours[0]!.tour.stations[0]!.scene.select).toEqual([typed.id]);

    // The page reads it as it is written, and its bridge answers from it without a server.
    const files = cityFiles(readCityFile(JSON.stringify(city)));
    const heard: ServerMessage[] = [];
    const capabilities: ViewCapabilities = { host: "widget", webgl: true, toolCalls: false, speech: false, tours: true };
    const bridge = new CityBridge({ capabilities, load: async (path) => files.get(path), logic: { searchMembers, withUncertainReasons } });
    bridge.onMessage((m) => heard.push(m));
    await bridge.connect();
    expect(heard.find((m) => m.type === "city")).toBeDefined();
    bridge.send({ type: "details.request", requestId: "d", id: typed.id });
    bridge.send({ type: "members.request", requestId: "m", query: typed.name.slice(0, 4) });
    bridge.send({ type: "source.request", requestId: "s", id: typed.id });
    await new Promise((r) => setTimeout(r, 50));
    expect(heard.find((m) => (m as { requestId?: string }).requestId === "d")).toMatchObject({ type: "details", details: { id: typed.id } });
    expect(heard.find((m) => (m as { requestId?: string }).requestId === "m")).toMatchObject({ type: "members" });
    expect(heard.find((m) => (m as { requestId?: string }).requestId === "s")).toMatchObject({ type: "error", code: "no-source" });
    bridge.close();
  }, 120_000);

  it("shows the landscape and the layer direction the user chose for the solution", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-city-settings-"));
    const sample = ensureSample(join(dir, "sample"), "test").model;
    const model = JSON.parse(readFileSync(sample, "utf8")) as Model;
    const solution = join(dir, "repo", "Shop.slnx");
    model.source = { ...model.source, solution };
    const modelFile = join(dir, "Shop.model.json");
    writeFileSync(modelFile, JSON.stringify(model));
    const userHome = join(dir, "home");
    const settings = SolutionSettings.open(userHome, solution);
    settings.setScenery("winter");
    settings.setLayerStyle("classic");

    const prepared = exportHome(join(dir, "export"), userHome, modelFile);
    const { city } = await collectCity({ home: prepared.home, model: prepared.model, solution: "Shop.slnx", example: false, version: "9.9.9", tours: [] });
    expect(city.messages.find((m) => m.type === "model.status")).toMatchObject({ status: { scenery: "winter", layerStyle: "classic", solution: "Shop.slnx" } });
  }, 120_000);
});

describe.skipIf(!built)("codecivitas city export: the command", () => {
  const run = (args: string[], home: string, cwd?: string) =>
    spawnSync(process.execPath, [join(pkgDir, "bin", "codecivitas.mjs"), "city", "export", ...args], { encoding: "utf8", ...(cwd ? { cwd } : {}), env: { ...process.env, CODECIVITAS_HOME: home, NO_COLOR: "1", FORCE_COLOR: "0" } });

  it("writes the sample city as one page that says what it carries", () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-city-export-"));
    const home = join(dir, ".home");
    const out = run(["--sample"], home, dir);
    expect(out.stderr).toBe("");
    expect(out.status).toBe(0);
    expect(out.stdout).toMatch(/^Wrote Sample\.city\.html \(\d+\.\d MB\): the sample city, [\d,]+ types in \d+ projects, with a tour made from the city\.\n/);
    expect(out.stdout).toContain("It contains names from the code");
    expect(out.stdout).toContain("It contains no source code");
    // Nothing written into the home.
    expect(existsSync(home)).toBe(false);
    const page = readFileSync(join(dir, "Sample.city.html"), "utf8");
    expect(isCityPage(page)).toBe(true);
    const city = cityOfPage(page) as { solution: string; example: boolean; messages: unknown[] };
    expect(city).toMatchObject({ solution: "Sample.slnx", example: true });
    expect(findTraces(city, machineNames([dir, home]))).toEqual([]);
    // Again: the page written before is written over.
    expect(run(["--sample"], home, dir).status).toBe(0);
  }, 120_000);

  it("refuses what it cannot do, with the exit codes of the other commands", () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-city-export-"));
    const home = join(dir, ".home");
    const none = run([], home, dir);
    expect(none.status).toBe(2);
    expect(none.stderr).toContain("No .sln, .slnx or .slnf was found here");
    expect(run(["Nowhere.sln"], home, dir)).toMatchObject({ status: 2, stderr: expect.stringContaining("Not found: Nowhere.sln") });

    writeFileSync(join(dir, "Shop.sln"), "");
    const unanalysed = run(["Shop.sln"], home, dir);
    expect(unanalysed.status).toBe(1);
    expect(unanalysed.stderr).toContain("There is no analysis of Shop.sln in the CodeCivitas home yet");

    expect(run(["--sample", "--output", "city.json"], home, dir)).toMatchObject({ status: 2, stderr: expect.stringContaining("would be no web page") });
    expect(run(["--sample", "--output", join("missing", "x.html")], home, dir)).toMatchObject({ status: 2, stderr: expect.stringContaining("does not exist") });
    mkdirSync(join(dir, "folder.html"));
    expect(run(["--sample", "--output", "folder.html"], home, dir)).toMatchObject({ status: 2, stderr: expect.stringContaining("is a folder") });
    writeFileSync(join(dir, "index.html"), "<html>mine</html>");
    expect(run(["--sample", "--output", "index.html"], home, dir)).toMatchObject({ status: 2, stderr: expect.stringContaining("is no city page of CodeCivitas") });
    expect(readFileSync(join(dir, "index.html"), "utf8")).toBe("<html>mine</html>");
    expect(readdirSync(dir).filter((f) => f.endsWith(".city.html"))).toEqual([]);
  }, 120_000);

  it("writes nothing when the city would name this computer", () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-city-export-"));
    const home = join(dir, ".home");
    const model = JSON.parse(readFileSync(ensureSample(join(dir, "s"), "test").model, "utf8")) as Model;
    // A model whose project names a file by its absolute path under the user's home.
    model.projects[0]!.path = join(homedir(), "src", "Shop", "Shop.csproj");
    writeFileSync(join(dir, "leaky.model.json"), JSON.stringify(model));
    const out = run(["leaky.model.json", "--output", "leaky.html"], home, dir);
    expect(out.status).toBe(1);
    expect(out.stderr).toContain("The export would name this computer");
    expect(out.stderr).toMatch(/model\.projects\.0\.path/);
    expect(existsSync(join(dir, "leaky.html"))).toBe(false);
  }, 120_000);
});
