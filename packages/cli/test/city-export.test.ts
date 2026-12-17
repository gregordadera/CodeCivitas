/**
 * `codecivitas city export`: the command line, the comments taken out of the model, the traces of this machine, the
 * page, the words, the tours resolved, the city collected from a real server (no source text, read back by the page's
 * own bridge) and the command itself on the sample city and on model files (when the package is built).
 */

import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir, tmpdir, userInfo } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { TOUR_SCHEMA, type Model, type ServerMessage, type Tour, type ViewCapabilities } from "@codecivitas/core";
import { parseArgs } from "../src/args.js";
import { collectCity, exportHome, exportTours, resolveTour, tourFolderOf } from "../src/city-data.js";
import {
  CITY_DATA_SLOT,
  CITY_EXPORT_FORMAT,
  CITY_PAGE_MARK,
  CITY_PART_SIZE,
  cityExportText,
  cityOfPage,
  cityPage,
  cityPartsOfPage,
  defaultCityFile,
  findTraces,
  isCityPage,
  isPageName,
  LARGE_PAGE_BYTES,
  machineNames,
  pageBytes,
  withoutComments,
} from "../src/city-export.js";
import { ensureSample } from "../src/sample.js";
import { settingsPathFor, SolutionSettings } from "../../server/src/settings.js";
import { planPathFor } from "../../server/src/plans.js";
import { zoningPathFor, ZoningStore } from "../../server/src/zoning.js";
import { writeZoningFile, zoningFileText } from "../../server/src/zoning-file.js";
import { solutionKeyOf } from "../../server/src/store.js";
import { modelPathIn } from "../../server/src/app.js";
import { helpText } from "../src/text.js";
import { withUncertainReasons } from "../../server/src/details-facts.js";
import { searchMembers } from "../../server/src/member-search.js";
import { CityBridge } from "../../view/src/bridge/city.js";
import { CITY_FILE_FORMAT, cityFiles, readCityParts } from "../../view/src/bridge/city-file.js";
import { generateModel, PRESETS } from "../../sample/src/generator.js";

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
    expect(parseArgs(["city", "export", "shop.model.json", "--source", "src/shop"], terminal)).toEqual({ kind: "city-export", target: "shop.model.json", sample: false, source: "src/shop" });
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
      [["city", "export", "--source", "src"], /--source goes with a model file: codecivitas city export path\/to\/x.model.json --source <folder>/],
      [["city", "export", "Shop.sln", "--source", "src"], /--source goes with a model file/],
      [["city", "export", "--sample", "--source", "src"], /--source does not go with --sample/],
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
    expect(left).toEqual({ summaries: 2, notes: 2, tags: 1, attributeArguments: 1, responsibilities: 0, contexts: 0 });
    expect(model.types[0]).toMatchObject({ name: "Order", notes: [{ kind: "todo", form: "comment", line: 3 }], attributes: [{ name: "Route" }] });
    expect(model.members[0]!.name).toBe("Pay");
  });

  it("takes the stated responsibility and context out with their tally, and keeps the domain and role", () => {
    const sentence = `The ${SECRET} ledger.`;
    const model = {
      types: [{ name: "Ledger", role: { value: "Repository", source: "explicit" }, domain: { value: "Billing", source: "explicit" }, responsibility: { value: sentence, source: "explicit" }, context: { value: sentence, source: "inferred" }, contextExplicitlyNone: false }],
      members: [{ name: "Post", domain: { value: "Billing", source: "explicit" } }],
      analyses: { semantics: { version: 2, values: { domain: [{ value: "Billing", types: 1 }], responsibility: [{ value: sentence, types: 1 }], context: [{ value: sentence, types: 1 }] }, explicitlyNone: { context: 0 } } },
    };
    const { left } = withoutComments(model);
    expect(JSON.stringify(model)).not.toContain(SECRET);
    expect(left).toMatchObject({ responsibilities: 1, contexts: 1, tags: 0 });
    expect(model.types[0]).toEqual({ name: "Ledger", role: { value: "Repository", source: "explicit" }, domain: { value: "Billing", source: "explicit" }, contextExplicitlyNone: false });
    expect(model.members[0]).toEqual({ name: "Post", domain: { value: "Billing", source: "explicit" } });
    expect(model.analyses.semantics).toEqual({ version: 2, values: { domain: [{ value: "Billing", types: 1 }] }, explicitlyNone: { context: 0 } });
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

  const template = `<head>${CITY_PAGE_MARK}</head><body>${CITY_DATA_SLOT}<script type="module">run()</script></body>`;

  it("puts the city into the template once, packed, and reads it back", async () => {
    const city = { format: CITY_EXPORT_FORMAT, solution: "Shop.sln", text: "</script><!-- <script>" };
    const pieces = cityPage(template, city);
    expect(pieces).toHaveLength(3);
    const page = pieces.join("");
    expect(pageBytes(pieces)).toBe(Buffer.byteLength(page));
    expect(page).not.toContain(CITY_DATA_SLOT);
    expect(page).not.toContain("</script><!--");
    expect(page).toMatch(/<body><script type="application\/gzip" class="codecivitas-city" data-encoding="base64">[A-Za-z0-9+/=]+<\/script><script type="module">/);
    expect(cityOfPage(page)).toEqual(city);
    expect(await readCityParts(cityPartsOfPage(page)).catch((e: Error) => e.message)).toMatch(/lacks its messages/);
    expect(() => cityPage(template.replace(CITY_DATA_SLOT, ""), city)).toThrow(/damaged/);
    expect(() => cityPage(template + CITY_DATA_SLOT, city)).toThrow(/damaged/);
    expect(cityOfPage("<html></html>")).toBeNull();
    expect(CITY_EXPORT_FORMAT).toBe(CITY_FILE_FORMAT);
  });

  it("writes the city in parts no longer than their size, an element each, and reads them back as the city", async () => {
    const city = { format: CITY_EXPORT_FORMAT, solution: "Shop.sln", model: { types: Array.from({ length: 200 }, (_, i) => ({ id: `t:Shop|Shop.T${i}`, files: [{ path: `T${i}.cs` }] })) }, details: {}, messages: [], facts: {}, files: {}, tours: [] };
    for (const size of [256, 1024, 4096]) {
      const pieces = cityPage(template, city, size);
      const parts = cityPartsOfPage(pieces.join(""));
      expect(parts.length).toBe(pieces.length - 2);
      expect(parts.length).toBeGreaterThan(1);
      for (const p of parts) expect(gunzipSync(Buffer.from(p, "base64")).toString("utf8").length).toBeLessThanOrEqual(size);
      expect(cityOfPage(pieces.join(""))).toEqual(city);
      expect(await readCityParts(parts)).toEqual(city);
    }
  });

  it("splits the page of a large generated model at the part size and reads it back equal", async () => {
    const model = generateModel({ ...PRESETS.M, seed: 3 });
    const city = { format: CITY_EXPORT_FORMAT, solution: "Sample.slnx", messages: [], facts: {}, files: {}, model, details: {}, tours: [] };
    const pieces = cityPage(template, city);
    const page = pieces.join("");
    const parts = cityPartsOfPage(page);
    expect(parts.length).toBeGreaterThan(3);
    const json = parts.map((p) => gunzipSync(Buffer.from(p, "base64")).toString("utf8"));
    for (const j of json) expect(j.length).toBeLessThanOrEqual(CITY_PART_SIZE);
    expect(JSON.stringify(((await readCityParts(parts)) as unknown as { model: unknown }).model)).toBe(JSON.stringify(model));
  }, 120_000);

  it("says that names from the code are inside and the source code is not", () => {
    const lines = cityExportText({ file: "Shop.city.html", bytes: 4.2 * 1024 * 1024, solution: "Shop.sln", types: 1234, projects: 12, tours: ["Paying"], example: false, left: { summaries: 3, notes: 1, tags: 0, attributeArguments: 0, responsibilities: 0, contexts: 0 }, plan: false });
    expect(lines[0]).toBe('Wrote Shop.city.html (4.2 MB): the city of Shop.sln, 1,234 types in 12 projects, with a tour made from the city and 1 tour of the solution ("Paying").');
    expect(lines.join("\n")).toMatch(/It contains names from the code: projects, namespaces, types, members and files/);
    expect(lines.join("\n")).toMatch(/It contains no source code and no comments \(left out: 3 documentation summaries, 1 reason of a code note\)\./);
    expect(lines.join("\n")).toMatch(/city plan was not found/);
    expect(lines.at(-1)).toMatch(/straight from disk/);
    // Not large: no word about the size beyond the first line.
    expect(lines.join("\n")).not.toMatch(/large file/);
  });

  it("says when the file is large, with its size, and writes it all the same", () => {
    expect(LARGE_PAGE_BYTES).toBe(20 * 1024 * 1024);
    const of = (bytes: number) => cityExportText({ file: "Big.city.html", bytes, solution: "Big.sln", types: 5388, projects: 13, tours: [], example: false, left: { summaries: 0, notes: 0, tags: 0, attributeArguments: 0, responsibilities: 0, contexts: 0 }, plan: true });
    const big = of(26.1 * 1024 * 1024);
    expect(big[0]).toMatch(/^Wrote Big\.city\.html \(26\.1 MB\)/);
    expect(big).toContain("  It is a large file (26.1 MB): a browser takes a while to open it, and mail or chat may refuse it; share it as a file (a drive or a share).");
    expect(big.at(-1)).toMatch(/straight from disk/);
    expect(of(LARGE_PAGE_BYTES).join("\n")).not.toMatch(/large file/);
    expect(of(LARGE_PAGE_BYTES + 1).join("\n")).toMatch(/large file \(20\.0 MB\)/);
  });

  it("says in the help that zoning reasons and tour texts go into the page", () => {
    expect(helpText("1.0.0", { platform: "linux", viaNpx: false })).toContain("The page also holds your zoning reasons and the texts of the tours.");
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
    // Written in parts of 64 kB here, so in several.
    const parts = cityPartsOfPage(cityPage(`<head>${CITY_PAGE_MARK}</head>${CITY_DATA_SLOT}`, city, 64 * 1024).join(""));
    expect(parts.length).toBeGreaterThan(1);
    const read = await readCityParts(parts);
    expect(read).toEqual(JSON.parse(json));
    const files = cityFiles(read);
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

  it("takes the plan, zoning and settings of a solution filter, not those of the solution it filters", () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-city-filter-"));
    const sln = join(dir, "repo", "Shop.sln");
    const filter = join(dir, "repo", "Web.slnf");
    mkdirSync(dirname(sln), { recursive: true });
    writeFileSync(sln, "");
    writeFileSync(filter, JSON.stringify({ solution: { path: "Shop.sln", projects: [] } }));
    const model = JSON.parse(readFileSync(ensureSample(join(dir, "sample"), "test").model, "utf8")) as Model;
    model.source = { ...model.source, solution: sln.replaceAll("\\", "/"), filter: filter.replaceAll("\\", "/") };
    const userHome = join(dir, "home");
    const modelFile = modelPathIn(userHome, filter);
    mkdirSync(dirname(modelFile), { recursive: true });
    writeFileSync(modelFile, JSON.stringify(model));
    const put = (file: string, text: string) => {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
    };
    put(planPathFor(userHome, modelFile), "plan of the filter");
    for (const [key, whose] of [[filter, "filter"], [sln, "solution"]] as const) {
      put(zoningPathFor(userHome, key), `zoning of the ${whose}`);
      put(settingsPathFor(userHome, key), `settings of the ${whose}`);
    }

    const prepared = exportHome(join(dir, "export"), userHome, modelFile);
    expect(prepared.plan).toBe(true);
    expect(readFileSync(planPathFor(prepared.home, prepared.model), "utf8")).toBe("plan of the filter");
    // Under the filter's key, where the export's own server looks for them (it keys the model as the user's server).
    expect(readFileSync(zoningPathFor(prepared.home, filter), "utf8")).toBe("zoning of the filter");
    expect(readFileSync(settingsPathFor(prepared.home, filter), "utf8")).toBe("settings of the filter");
    expect(existsSync(zoningPathFor(prepared.home, sln))).toBe(false);
    expect(existsSync(settingsPathFor(prepared.home, sln))).toBe(false);
  }, 60_000);

  /**
   * A model and a class zoned as a post in the user's home under the key the user's server gives the model
   * (`solutionKeyOf`), exported: the export's own server shows the class as a post.
   */
  const zonedExport = async (dir: string, source: (model: Model) => Model["source"], modelFile: (userHome: string) => string) => {
    const model = JSON.parse(readFileSync(ensureSample(join(dir, "sample"), "test").model, "utf8")) as Model;
    model.source = source(model);
    const userHome = join(dir, "home");
    const file = modelFile(userHome);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(model));
    const target = model.types.find((t) => t.kind === "class")!;
    const key = solutionKeyOf(model, file, join(userHome, "models"));
    ZoningStore.open(userHome, key).set({ id: target.id, name: target.qualifiedName, kind: target.kind }, { by: "user" }, { form: "post" });
    const prepared = exportHome(join(dir, "export"), userHome, file);
    const { city } = await collectCity({ home: prepared.home, model: prepared.model, solution: "x", example: false, version: "9.9.9", tours: [] });
    return { key, form: city.details[target.id]!.zoning?.form?.value };
  };

  it("takes the zoning of a model without a solution of its own (TypeScript), kept under the model file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-city-ts-zoning-"));
    // A name, no path: the server keeps the model's zoning under the model file.
    const { key, form } = await zonedExport(dir, (m) => ({ ...m.source, provider: "ecmascope", solution: "shop" }), () => join(dir, "repo", "shop.model.json"));
    expect(key).toBe(resolve(dir, "repo", "shop.model.json"));
    expect(form).toBe("post");
  }, 120_000);

  it("takes the zoning of a C# solution under the solution, as before", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-city-cs-zoning-"));
    const sln = join(dir, "repo", "Shop.sln");
    mkdirSync(dirname(sln), { recursive: true });
    writeFileSync(sln, "");
    const { key, form } = await zonedExport(dir, (m) => ({ ...m.source, solution: sln.replaceAll("\\", "/") }), (userHome) => modelPathIn(userHome, sln));
    expect(key).toBe(sln.replaceAll("\\", "/"));
    expect(form).toBe("post");
  }, 120_000);

  it("follows the zoning a source folder shares, as a window opened with --source does", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-city-source-"));
    const model = JSON.parse(readFileSync(ensureSample(join(dir, "sample"), "test").model, "utf8")) as Model;
    model.source = { ...model.source, provider: "ecmascope", solution: "shop" };
    const modelFile = join(dir, "out", "shop.model.json");
    mkdirSync(dirname(modelFile), { recursive: true });
    writeFileSync(modelFile, JSON.stringify(model));
    // The folder of the code shares a zoning for this land; the user's home has none of its own.
    const target = model.types.find((t) => t.kind === "class")!;
    const scratch = ZoningStore.open(join(dir, "scratch"), modelFile);
    scratch.set({ id: target.id, name: target.qualifiedName, kind: target.kind }, { by: "user" }, { form: "post" });
    const source = join(dir, "shop");
    mkdirSync(source, { recursive: true });
    writeZoningFile(source, zoningFileText(scratch.list(), "shop.model.json").text);
    const userHome = join(dir, "home");
    mkdirSync(userHome, { recursive: true });

    const formOf = async (sourceDir?: string) => {
      const prepared = exportHome(mkdtempSync(join(dir, "export-")), userHome, modelFile);
      const { city } = await collectCity({ home: prepared.home, model: prepared.model, solution: "shop", example: false, version: "9.9.9", tours: [], ...(sourceDir ? { sourceDir } : {}) });
      return city.details[target.id]!.zoning?.form?.value;
    };
    expect(await formOf(source)).toBe("post");
    // Without the folder the export cannot know it, as a window opened without it.
    expect(await formOf()).toBeUndefined();
  }, 120_000);

  it("takes the tours of the folder that are for this land, and leaves out those of another land", () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-city-tours-"));
    mkdirSync(join(dir, ".codecivitas", "tours"), { recursive: true });
    const tour = (title: string, land?: string): Tour => ({ schema: TOUR_SCHEMA, title, lang: "en", level: "developer", origin: "human", ...(land ? { solutionName: land } : {}), stations: [{ text: "here", scene: { select: ["X"] } }] });
    const put = (name: string, t: Tour) => writeFileSync(join(dir, ".codecivitas", "tours", `${name}.tour.json`), JSON.stringify(t));
    put("all", tour("For every land"));
    put("mine", tour("For the shop", "shop.model.json"));
    put("other", tour("For the admin", "admin.model.json"));
    const { tours } = exportTours(dir, "shop.model.json", []);
    expect(tours.map((t) => t.tour.title).sort()).toEqual(["For every land", "For the shop"]);
    expect(exportTours(null, "shop.model.json", []).tours).toEqual([]);
  });

  it("takes no tours from the folder it runs in for a model that names no solution file", () => {
    const source = (solution: string) => ({ provider: "x", solution }) as Model["source"];
    expect(tourFolderOf(source("shop"))).toBeNull();
    expect(tourFolderOf(source("Shop.sln"))).toBeNull();
    expect(tourFolderOf(source("//server/share/Shop.sln"))).toBeNull();
    const sln = join(tmpdir(), "repo", "Shop.sln");
    expect(tourFolderOf(source(sln))).toBe(dirname(sln));
  });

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

  it("takes the tours of the folder a model file was opened with (--source), names no path of it and writes nothing there", () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-city-export-"));
    const home = join(dir, ".home");
    const model = JSON.parse(readFileSync(ensureSample(join(dir, "sample"), "test").model, "utf8")) as Model;
    model.source = { ...model.source, provider: "ecmascope", solution: "shop" };
    writeFileSync(join(dir, "shop.model.json"), JSON.stringify(model));
    const source = join(dir, "shop");
    mkdirSync(join(source, ".codecivitas", "tours"), { recursive: true });
    const typed = model.types.find((t) => t.kind === "class")!;
    const tour = (title: string, land: string): Tour => ({ schema: TOUR_SCHEMA, title, lang: "en", level: "developer", origin: "human", solutionName: land, stations: [{ text: "here", scene: { select: [typed.qualifiedName] } }] });
    writeFileSync(join(source, ".codecivitas", "tours", "mine.tour.json"), JSON.stringify(tour("The shop in five stops", "shop.model.json")));
    writeFileSync(join(source, ".codecivitas", "tours", "other.tour.json"), JSON.stringify(tour("The admin", "admin.model.json")));
    const before = readdirSync(source, { recursive: true }).sort();

    const out = run(["shop.model.json", "--source", "shop", "--output", "shop.html"], home, dir);
    expect(out.stderr).toBe("");
    expect(out.status).toBe(0);
    const city = cityOfPage(readFileSync(join(dir, "shop.html"), "utf8")) as { tours: { tour: Tour }[] };
    expect(city.tours.map((t) => t.tour.title)).toEqual(["The shop in five stops"]);
    expect(findTraces(city, machineNames([dir, source, home]))).toEqual([]);
    expect(readdirSync(source, { recursive: true }).sort()).toEqual(before);

    expect(run(["shop.model.json", "--source", "nowhere"], home, dir)).toMatchObject({ status: 2, stderr: expect.stringContaining("nowhere") });
  }, 120_000);

  it("carries no text of <ai> tags, also where the model repeats it as a stated responsibility or context", () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-city-export-"));
    const home = join(dir, ".home");
    const model = JSON.parse(readFileSync(ensureSample(join(dir, "s"), "test").model, "utf8")) as Model;
    // As AICB writes `/// <ai responsibility="…" context="…" domain="Billing" role="Repository" />`: every key in
    // aiTags, the axes again as stated (explicit) values, and the values counted in analyses.semantics.
    const RESPONSIBILITY = "Marker sentence QzRespMark4e1dQz: keeps the ledger of every unpaid order.";
    const CONTEXT = "Marker context QzCtxMark9b7cQz: runs inside the nightly billing batch.";
    const tagged = model.types.find((t) => (model.members ?? []).some((m) => m.type === t.id))!;
    const member = (model.members ?? []).find((m) => m.type === tagged.id)!;
    tagged.aiTags = { responsibility: RESPONSIBILITY, context: CONTEXT, domain: "Billing", role: "Repository" };
    tagged.responsibility = { value: RESPONSIBILITY, source: "explicit" };
    tagged.context = { value: CONTEXT, source: "explicit" };
    tagged.domain = { value: "Billing", source: "explicit" };
    tagged.role = { value: "Repository", source: "explicit" };
    member.aiTags = { domain: "Billing" };
    member.domain = { value: "Billing", source: "explicit" };
    const other = model.types.find((t) => t.id !== tagged.id)!;
    other.responsibilityExplicitlyNone = true;
    model.analyses = {
      ...model.analyses,
      semantics: {
        version: 2,
        axes: ["domain", "responsibility", "context"],
        memberAxes: ["domain"],
        values: {
          domain: [{ value: "Billing", types: 1, members: 1, bySource: { explicit: 1 } }],
          responsibility: [{ value: RESPONSIBILITY, types: 1, bySource: { explicit: 1 } }],
          context: [{ value: CONTEXT, types: 1, bySource: { explicit: 1 } }],
        },
        explicitlyNone: { responsibility: 1 },
        domainRules: [],
      },
    } as Model["analyses"];
    writeFileSync(join(dir, "tagged.model.json"), JSON.stringify(model));

    const out = run(["tagged.model.json", "--output", "tagged.html"], home, dir);
    expect(out.stderr).toBe("");
    expect(out.status).toBe(0);

    // The data block of the written file, unpacked: neither sentence anywhere, in no spelling of their own.
    const page = readFileSync(join(dir, "tagged.html"), "utf8");
    const city = cityOfPage(page) as { model: Model; details: Record<string, { semantics?: Record<string, unknown> }>; facts: { domain?: { byType?: Record<string, unknown> } | null } };
    for (const marker of ["QzRespMark4e1dQz", "QzCtxMark9b7cQz", "unpaid order", "nightly billing"]) {
      expect(findTraces(city, [marker.toLowerCase()])).toEqual([]);
      expect(page).not.toContain(marker);
    }
    // What the analysis classifies stays: the domain (the lens Domain), the role, a responsibility stated as none.
    const exported = city.model.types.find((t) => t.id === tagged.id)!;
    expect(exported).toMatchObject({ domain: { value: "Billing", source: "explicit" }, role: { value: "Repository", source: "explicit" } });
    expect(exported.responsibility).toBeUndefined();
    expect(exported.context).toBeUndefined();
    expect(exported.aiTags).toBeUndefined();
    expect(city.model.members!.find((m) => m.id === member.id)).toMatchObject({ domain: { value: "Billing", source: "explicit" } });
    expect(city.model.types.find((t) => t.id === other.id)).toMatchObject({ responsibilityExplicitlyNone: true });
    expect(city.model.analyses?.semantics).toMatchObject({ values: { domain: [{ value: "Billing" }] }, explicitlyNone: { responsibility: 1 } });
    expect(city.details[tagged.id]!.semantics).toEqual({ domain: { value: "Billing", source: "explicit" } });
    expect(city.facts.domain?.byType?.[tagged.id]).toMatchObject({ value: "Billing" });
    // And the command says what it left out.
    expect(out.stdout).toContain("2 sets of <ai> tags, 1 stated responsibility, 1 stated context");
  }, 120_000);

  it("exports the city of a solution filter under the filter's name, with the filter's own settings and no path", () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-city-export-"));
    const home = join(dir, ".home");
    const repo = join(dir, "repo");
    const sln = join(repo, "Shop.sln");
    const filter = join(repo, "filters", "Web.slnf");
    mkdirSync(dirname(filter), { recursive: true });
    writeFileSync(sln, "");
    writeFileSync(filter, JSON.stringify({ solution: { path: "..\\Shop.sln", projects: [] } }));
    // As AICB writes a model made through a filter: both full paths, forward slashes. Kept under the filter's key.
    const model = JSON.parse(readFileSync(ensureSample(join(dir, "s"), "test").model, "utf8")) as Model;
    model.source = { ...model.source, solution: sln.replaceAll("\\", "/"), filter: filter.replaceAll("\\", "/") };
    const modelFile = modelPathIn(home, filter);
    mkdirSync(dirname(modelFile), { recursive: true });
    writeFileSync(modelFile, JSON.stringify(model));
    // The filter and the solution it filters each have their own landscape: the filter's must come along.
    SolutionSettings.open(home, filter).setScenery("winter");
    SolutionSettings.open(home, sln).setScenery("south");

    const out = run([join("repo", "filters", "Web.slnf")], home, dir);
    expect(out.stderr).toBe("");
    expect(out.status).toBe(0);
    expect(out.stdout).toMatch(/^Wrote Web\.city\.html \(.+\): the city of Web\.slnf,/);
    const page = readFileSync(join(dir, "Web.city.html"), "utf8");
    const city = cityOfPage(page) as { solution: string; model: Model; messages: ServerMessage[] };
    expect(city.solution).toBe("Web.slnf");
    expect(city.model.source).toMatchObject({ solution: "Shop.sln", filter: "Web.slnf" });
    expect(city.messages.find((m) => m.type === "model.status")).toMatchObject({ status: { solution: "Web.slnf", scenery: "winter" } });
    const shown = city.messages.find((m) => m.type === "city") as Extract<ServerMessage, { type: "city" }>;
    // The city's source has no filter field; it names the city by the name the export goes by.
    expect(shown.city.source.solution).toBe("Web.slnf");
    // No path of this machine: neither the solution's nor the filter's, in no spelling.
    expect(findTraces(city, machineNames([dir, repo]))).toEqual([]);
    for (const path of [sln, filter, repo]) for (const spelling of [path, path.replaceAll("\\", "/"), path.replaceAll("\\", "\\\\")]) expect(page).not.toContain(spelling);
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
