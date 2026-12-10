// A city exported as one page: the template (one file, nothing loaded from beside it, its scripts allowed by hash, the
// data slot once), the script inline without ending its element early, the data block read back, and the bridge of
// the page (no source text, its own words, the solution's own tours).
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { jsonParts, TOUR_SCHEMA, type Model, type ServerMessage, type Tour, type ViewCapabilities } from "@codecivitas/core";
import { withUncertainReasons } from "../../server/src/details-facts.js";
import { searchMembers } from "../../server/src/member-search.js";
import { CityBridge, noSourceText } from "../src/bridge/city.js";
import { CITY_DATA_CLASS, CITY_FILE_FORMAT, CityFileError, cityFiles, cityPartJson, readCityFile, readCityParts, type CityFile } from "../src/bridge/city-file.js";
import { DEMO_UNAVAILABLE } from "../src/bridge/demo.js";
import { DEMO_TOUR_NAME } from "../src/bridge/demo-tour.js";
import { setLocale } from "../src/i18n/i18n.js";
import { CITY_DATA_SLOT, cityPolicy, endsInScriptData, inlineScript } from "../vite.city.config.ts";

const template = fileURLToPath(new URL("../dist/city/city.html", import.meta.url));
const CAPABILITIES: ViewCapabilities = { host: "widget", webgl: true, toolCalls: false, speech: false, tours: true };

describe("the script inline in the page", () => {
  it("never ends its element early", () => {
    expect(inlineScript('const a = "</script>"; const b = /<\\/SCRIPT>/;')).toBe('const a = "<\\/script>"; const b = /<\\/SCRIPT>/;');
    expect(inlineScript("x = `</Script >`")).toBe("x = `<\\/Script >`");
  });

  it("knows when the browser would read past its end tag", () => {
    expect(endsInScriptData("plain")).toBe(true);
    expect(endsInScriptData('"<!-- a -->"')).toBe(true);
    expect(endsInScriptData('"<!-->" + "<script>"')).toBe(true);
    expect(endsInScriptData('"<!--" + "<script>"')).toBe(false);
    expect(endsInScriptData('"<!--" + "<script> -->"')).toBe(true);
    expect(endsInScriptData('"<!-" + "<script>"')).toBe(true);
    expect(endsInScriptData('"<!--" + "<scripts>"')).toBe(true);
    expect(() => inlineScript('"<!--" + "<script ok"')).toThrow(/<!-- followed by <script/);
  });

  it("is allowed by its hash, data blocks are not counted", () => {
    const html = '<script>a()</script><script type="module">b()</script><script type="application/gzip" id="x">AAAA</script>';
    const policy = cityPolicy(html);
    const hash = (code: string) => `'sha256-${createHash("sha256").update(code).digest("base64")}'`;
    expect(policy).toContain(`script-src ${hash("a()")} ${hash("b()")};`);
    expect(policy).not.toContain(hash("AAAA"));
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("connect-src 'none'");
    expect(policy).not.toMatch(/'self'|https?:|unsafe-eval|\*/);
  });
});

describe.skipIf(!existsSync(template))("the page template", () => {
  const html = () => readFileSync(template, "utf8");

  it("is one file that loads nothing from beside it", () => {
    const page = html();
    expect(page).not.toMatch(/<script\b[^>]*\bsrc\s*=/i);
    expect(page).not.toMatch(/<link\b[^>]*\b(stylesheet|modulepreload)\b/i);
    expect(page).not.toContain("architecture-worker");
    expect(page).toContain("new Worker(");
    expect(page.split(CITY_DATA_SLOT).length).toBe(2);
    // The template itself holds no part of a city, and the parts the command puts there stand before the page's script.
    expect(new RegExp(`<script[^>]*class="${CITY_DATA_CLASS}"`).test(page)).toBe(false);
    expect(page.indexOf(CITY_DATA_SLOT)).toBeLessThan(page.indexOf('<script type="module">'));
    expect(page).toContain('<meta name="generator" content="CodeCivitas city export" />');
    // The licenses travel inside the page.
    expect(page).toContain("Apache License");
    expect(page).toContain("THIRD_PARTY_LICENSES.txt");
    expect(page.length).toBeLessThan(6 * 1024 * 1024);
  });

  it("allows exactly its own scripts, before the first of them", () => {
    const page = html();
    const policy = page.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)"/)![1]!;
    expect(page.indexOf("Content-Security-Policy")).toBeLessThan(page.indexOf("<script"));
    const scripts = [...page.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].filter((x) => !/type="application\//.test(x[1]!));
    expect(scripts.length).toBeGreaterThanOrEqual(2);
    for (const x of scripts) expect(policy).toContain(`'sha256-${createHash("sha256").update(x[2]!.replace(/\r\n?/g, "\n")).digest("base64")}'`);
    expect(policy).toContain("worker-src blob: data:");
  });
});

/** A small city as the command writes it. */
function smallCity(): CityFile {
  const model: Model = {
    schema: "codecivitas.model/0.1",
    source: { provider: "test", solution: "Shop.sln" },
    projects: [{ id: "p:Shop", name: "Shop", path: "Shop/Shop.csproj", isTest: false }],
    types: ["Order", "Invoice"].map((name) => ({
      id: `t:Shop|Shop.${name}`,
      project: "p:Shop",
      ns: "Shop",
      name,
      qualifiedName: `Shop.${name}`,
      kind: "class",
      access: "public",
      outer: null,
      generated: false,
      files: [{ path: `Shop/${name}.cs`, start: 1, end: 20 }],
      metrics: { loc: 20, members: 1, complexity: 3 },
    })),
    members: [{ id: "m:Shop|Shop.Order.Pay()", type: "t:Shop|Shop.Order", name: "Pay", kind: "method", access: "public", file: 0, start: 3, end: 9, loc: 7 }],
    edges: [{ from: "t:Shop|Shop.Order", to: "t:Shop|Shop.Invoice", kind: "uses", count: 2 }],
  } as unknown as Model;
  const tour: Tour = {
    schema: TOUR_SCHEMA,
    title: "Paying",
    lang: "en",
    level: "developer",
    origin: "human",
    stations: [{ title: "The order", text: "Here it starts.", scene: { select: ["t:Shop|Shop.Order"] }, symbols: ["t:Shop|Shop.Order"] }],
  };
  const details = Object.fromEntries(model.types.map((t) => [t.id, { id: t.id, qualifiedName: t.qualifiedName, kind: t.kind, access: t.access, modifiers: [], files: t.files, metrics: t.metrics, members: [], counts: { incoming: 0, outgoing: 0 } }]));
  return {
    format: CITY_FILE_FORMAT,
    version: "9.9.9",
    serverVersion: "9.9.9",
    exportedAt: "2026-12-07T12:00:00.000Z",
    solution: "Shop.sln",
    example: false,
    messages: [{ type: "model.status", status: { state: "ready", solution: "Shop.sln" } }] as ServerMessage[],
    facts: { cycles: { cycles: [] } } as unknown as CityFile["facts"],
    files: { folders: [], files: [] } as unknown as CityFile["files"],
    model,
    details: details as unknown as CityFile["details"],
    tours: [{ name: "paying", tour, labels: { "t:Shop|Shop.Order": "Order" } }],
  };
}

/** A part's JSON as the command packs it: gzip in base64. */
const gzip = (json: string) => gzipSync(Buffer.from(json, "utf8")).toString("base64");

/** A value as the command writes it into the page: in parts, each packed. */
const packed = (value: unknown, size?: number) => jsonParts(value, size).map(gzip);

describe("the data block", () => {
  it("is read from its parts in gzip in base64, and a page without parts holds no city", async () => {
    const city = smallCity();
    expect(await readCityParts(packed(city))).toEqual(city);
    await expect(readCityParts([])).rejects.toMatchObject({ empty: true });
    for (const empty of [CITY_DATA_SLOT, "", "   "]) await expect(cityPartJson(empty)).rejects.toMatchObject({ empty: true });
    await expect(cityPartJson("AAAA")).rejects.toThrow(/damaged/);
    await expect(readCityParts([gzip("{not json")])).rejects.toThrow(/damaged: a part of its data is not JSON/);
    await expect(readCityParts([gzip('[["+",["a"],[1]]]')])).rejects.toThrow(/damaged: .*no object or array/);
    expect(() => readCityFile(JSON.parse(JSON.stringify({ ...city, details: null })))).toThrow(/lacks its details/);
  });

  it("says when its city has another format: one object as format 1 wrote it, or parts of another", async () => {
    const city = smallCity();
    await expect(readCityParts([gzip(JSON.stringify({ ...city, format: 1 }))])).rejects.toThrow("The city in this page has format 1; this page reads format 2.");
    // Known from the first part already: the rest is not read.
    const other = packed({ ...city, format: 99 }, 200);
    expect(other.length).toBeGreaterThan(2);
    await expect(readCityParts([other[0]!, "not even base64!"])).rejects.toThrow(/has format 99/);
    expect(() => readCityFile(JSON.parse(JSON.stringify({ ...city, format: 99 })))).toThrow(CityFileError);
  });

  it("reads a city written in many parts as the same city, no part longer than its size", async () => {
    const city = smallCity();
    for (const size of [200, 512, 2048]) {
      const parts = jsonParts(city, size);
      expect(parts.length).toBeGreaterThan(1);
      for (const p of parts) expect(p.length).toBeLessThanOrEqual(size);
      expect(await readCityParts(parts.map(gzip))).toEqual(city);
    }
  });

  it("makes the files the demo bridge reads, with the tour told for this solution and without source text", () => {
    const files = cityFiles(smallCity());
    expect([...files.keys()].sort()).toEqual(["data/code-facts.json", "data/curated-tours.json", "data/files.json", "data/graph.json", "data/members.json", "data/session.json", "data/tour.json", "data/types/0.json"]);
    expect(files.get("data/session.json")).toMatchObject({ chunks: 1, curated: 1 });
    expect((files.get("data/graph.json") as Model).source.solution).toBe("Shop.sln");
    expect((files.get("data/graph.json") as Model).members).toBeUndefined();
    const chunk = files.get("data/types/0.json") as Record<string, { sources: unknown[] }>;
    expect(Object.values(chunk).every((t) => t.sources.length === 0)).toBe(true);
    const made = JSON.stringify(files.get("data/tour.json"));
    expect(made).toContain("**Shop.sln** as a city");
    expect(made).not.toMatch(/generated example|Press `C`/);
  });
});

describe("the bridge of the page", () => {
  async function connected() {
    const files = cityFiles(smallCity());
    const heard: ServerMessage[] = [];
    const bridge = new CityBridge({ capabilities: CAPABILITIES, load: async (path) => files.get(path), logic: { searchMembers, withUncertainReasons } });
    bridge.onMessage((m) => heard.push(m));
    await bridge.connect();
    return { bridge, heard };
  }

  it("says that the page carries no source text, in the window's language", async () => {
    const { bridge, heard } = await connected();
    setLocale("en");
    bridge.send({ type: "source.request", requestId: "s1", id: "t:Shop|Shop.Order" });
    expect(heard.at(-1)).toEqual({ type: "error", requestId: "s1", code: "no-source", message: noSourceText() });
    expect(noSourceText()).toMatch(/without its source code/);
    bridge.send({ type: "bookmark.save", requestId: "b1" } as never);
    expect(heard.at(-1)).toMatchObject({ code: DEMO_UNAVAILABLE, message: expect.stringMatching(/^Not in this page/) });
    expect(bridge.limits.note("agent")).not.toMatch(/demo/i);
    setLocale("de");
    bridge.send({ type: "source.request", requestId: "s2", id: "t:Shop|Shop.Order" });
    expect((heard.at(-1) as { message: string }).message).toMatch(/ohne ihren Quelltext/);
    setLocale("en");
    bridge.close();
  });

  it("lists the tour made from the city and the solution's own, and plays one of them by its name", async () => {
    const { bridge, heard } = await connected();
    const tours = heard.filter((m): m is Extract<ServerMessage, { type: "tours" }> => m.type === "tours").at(-1)!;
    // The made one beside the built-in ones of a server, the solution's own as the user's tours.
    expect(tours.builtins.map((b) => [b.name, b.title])).toEqual([[DEMO_TOUR_NAME, "Show me around"]]);
    expect(tours.tours.map((t) => [t.name, t.title, t.origin])).toEqual([["paying", "Paying", "human"]]);
    bridge.send({ type: "tour.control", action: "start", file: "paying" });
    expect(heard.filter((m) => m.type === "scene").at(-1)).toMatchObject({ origin: "tour", scene: { select: ["t:Shop|Shop.Order"] } });
    const tour = (heard.filter((m) => m.type === "tour").at(-1) as Extract<ServerMessage, { type: "tour" }>).tour!;
    expect(tour).toMatchObject({ title: "Paying", state: "playing" });
    expect(tour.stations[0]!.symbols).toEqual([{ id: "t:Shop|Shop.Order", label: "Order" }]);
    bridge.send({ type: "tour.control", action: "start", file: "nothing", requestId: "t1" });
    expect(heard.at(-1)).toMatchObject({ type: "error", code: "no-tour" });
    bridge.close();
  });
});
