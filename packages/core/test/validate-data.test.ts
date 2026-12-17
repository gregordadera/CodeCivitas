/**
 * The checks behind `codecivitas validate`: which format a file is, what a schema error says in words, the fields a
 * model carries beyond its schema, and what a scene, a tour and a proposal say against a model.
 */

import { describe, expect, it } from "vitest";
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import {
  checkData,
  countFindings,
  detectFormat,
  fieldsOutsideSchema,
  formatOfFileName,
  formatOfSchemaField,
  schemaFindings,
  type Finding,
  type Model,
  type SchemaError,
} from "../src/index.js";
import { readJson } from "./helpers.js";

const shop = () => readJson<Model>("schema/examples/shop.model.json");
const modelSchema = readJson<Record<string, unknown>>("schema/model-0.1.schema.json");
const codes = (findings: readonly Finding[], level?: Finding["level"]) => findings.filter((f) => !level || f.level === level).map((f) => f.code);

describe("which format a file is", () => {
  it("reads the name of the file", () => {
    expect(formatOfFileName("a/b/shop.model.json")).toBe("model");
    expect(formatOfFileName("C:\\x\\Focus.SCENE.json")).toBe("scene");
    expect(formatOfFileName("tour.tour.json")).toBe("tour");
    expect(formatOfFileName("x.proposal.json")).toBe("proposal");
    expect(formatOfFileName(".codecivitas/zoning.json")).toBe("zoning");
    expect(formatOfFileName(".codecivitas/bookmarks.json")).toBe("bookmarks");
    expect(formatOfFileName("model.json")).toBeNull();
    expect(formatOfFileName("shop.json")).toBeNull();
  });

  it("reads the schema field", () => {
    expect(formatOfSchemaField("codecivitas.model/0.1")).toEqual({ format: "model", name: "model", version: "0.1" });
    expect(formatOfSchemaField("codecivitas.zoning/0.1")?.format).toBe("zoning");
    expect(formatOfSchemaField("codecivitas.ws/0.1")).toEqual({ format: null, name: "ws", version: "0.1" });
    expect(formatOfSchemaField("something else")).toBeNull();
    expect(formatOfSchemaField(7)).toBeNull();
  });

  it("lets the schema field decide, and takes the name only without one", () => {
    expect(detectFormat({ schema: "codecivitas.model/0.1", projects: [] }, "anything.json")).toEqual({ format: "model", findings: [] });
    expect(detectFormat({ schema: "codecivitas.proposal/0.1" }, "plan.proposal.json")).toEqual({ format: "proposal", findings: [] });
    // A scene may leave its schema out.
    expect(detectFormat({ select: [] }, "x.scene.json")).toEqual({ format: "scene", findings: [] });
  });

  it("checks a file by its field when its name says another format, and says so as an error", () => {
    const d = detectFormat({ schema: "codecivitas.tour/0.1" }, "x.scene.json");
    expect(d.format).toBe("tour");
    expect(d.findings).toEqual([expect.objectContaining({ level: "error", code: "format-mismatch", path: "/schema", expected: "codecivitas.scene/0.1", actual: '"codecivitas.tour/0.1"' })]);
  });

  it("refuses a version it does not know, a schema name it does not know, and a file that says nothing", () => {
    const future = detectFormat({ schema: "codecivitas.model/0.2" }, "x.model.json");
    expect(future.format).toBeNull();
    expect(future.findings[0]).toMatchObject({ level: "error", code: "unsupported-version", expected: "codecivitas.model/0.1" });
    expect(detectFormat({ schema: "codecivitas.ws/0.1" }, "x.json").findings[0]).toMatchObject({ code: "unknown-schema", path: "/schema" });
    expect(detectFormat({ schema: "codecivitas.constructor/0.1" }, "x.json").findings[0]).toMatchObject({ code: "unknown-schema" });
    expect(detectFormat({ schema: 5 }, "x.model.json").findings[0]).toMatchObject({ code: "unknown-schema" });
    expect(detectFormat({ a: 1 }, "x.json").findings[0]).toMatchObject({ code: "unknown-format", path: "" });
    expect(detectFormat([1], "x.json").format).toBeNull();
  });

  it("tells the answer of export_model from a model", () => {
    expect(detectFormat({ outputPath: "/tmp/a.model.json", schema: "codecivitas.model/0.1", counts: {} }, "result.json").format).toBe("export-result");
    expect(detectFormat({ outputPath: "x", schema: "codecivitas.model/0.1", projects: [], types: [] }, "result.json").format).toBe("model");
  });
});

describe("what a schema error says", () => {
  const ajv = new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true });
  (addFormats as unknown as (a: Ajv2020) => void)(ajv);
  const validate = ajv.compile(modelSchema);
  const findingsOf = (data: unknown): Finding[] => {
    validate(data);
    return schemaFindings((validate.errors ?? []) as SchemaError[], data);
  };

  it("names the path, what was expected and what was found", () => {
    const model = shop() as unknown as Record<string, any>;
    model.types[0].kind = "klass";
    model.types[1].metrics.loc = -3;
    delete model.types[2].name;
    model.edges[0].count = "many";
    const found = findingsOf(model);
    expect(found.every((f) => f.level === "error" && f.code.startsWith("schema-"))).toBe(true);
    expect(found).toContainEqual(expect.objectContaining({ code: "schema-enum", path: "/types/0/kind", actual: '"klass"', expected: expect.stringContaining('"class"') }));
    expect(found).toContainEqual(expect.objectContaining({ code: "schema-minimum", path: "/types/1/metrics/loc", actual: "-3", expected: "a number >= 0" }));
    expect(found).toContainEqual(expect.objectContaining({ code: "schema-required", path: "/types/2", expected: 'the field "name"', actual: "absent" }));
    expect(found).toContainEqual(expect.objectContaining({ code: "schema-type", path: "/edges/0/count", actual: '"many"' }));
  });

  it("finds nothing in the examples", () => {
    for (const file of ["shop", "facts", "cycles", "wiring", "references"]) expect(findingsOf(readJson(`schema/examples/${file}.model.json`)), file).toEqual([]);
  });

  it("names a faulty compact row by its place", () => {
    const model = shop() as unknown as Record<string, any>;
    delete model.memberEdges;
    model.memberEdgesCompact = { kinds: ["call"], rows: [[0, 1, 0, 1], [0, 1, 0], [0, 1, 0, 0]] };
    const found = findingsOf(model);
    expect(found.some((f) => f.path.startsWith("/memberEdgesCompact/rows/1"))).toBe(true);
    expect(found.some((f) => f.path.startsWith("/memberEdgesCompact/rows/2"))).toBe(true);
    expect(found.some((f) => f.path.startsWith("/memberEdgesCompact/rows/0"))).toBe(false);
    // The row with four entries is wrong in its count, not in its length (a row may have four or five).
    expect(found.filter((f) => f.path.startsWith("/memberEdgesCompact/rows/2")).map((f) => [f.code, f.path])).toEqual([["schema-minimum", "/memberEdgesCompact/rows/2/3"]]);
  });

  it("names the first of many errors of one sort and counts the rest, in a time that grows with the file", () => {
    const n = 100_000;
    const errors: SchemaError[] = [];
    for (let i = 0; i < n; i++) {
      errors.push({ instancePath: `/memberEdgesCompact/rows/${i}/0`, keyword: "minimum", message: "must be >= 0", params: { comparison: ">=", limit: 0 } });
      errors.push({ instancePath: `/memberEdgesCompact/rows/${i}`, keyword: "anyOf", message: "must match a schema in anyOf", params: {} });
    }
    errors.push({ instancePath: "/types/7", keyword: "required", params: { missingProperty: "name" } });
    const start = performance.now();
    const found = schemaFindings(errors, {});
    expect(performance.now() - start).toBeLessThan(3000);
    expect(found).toHaveLength(22);
    expect(found.filter((f) => f.code === "schema-minimum").slice(0, 20).map((f) => f.path)).toEqual(Array.from({ length: 20 }, (_, i) => `/memberEdgesCompact/rows/${i}/0`));
    expect(found.find((f) => f.path === "/types/7")).toMatchObject({ code: "schema-required" });
    expect(found.at(-1)!.message).toContain(`${n - 20} more of "schema-minimum"`);
  });

  it("writes a field name with a slash or a tilde as a JSON pointer does", () => {
    const found = schemaFindings([{ instancePath: "", keyword: "additionalProperties", params: { additionalProperty: "a/b~c" } }], { "a/b~c": 5 });
    expect(found).toEqual([expect.objectContaining({ path: "/a~1b~0c", actual: "5", message: expect.stringContaining('"a/b~c"') })]);
  });
});

describe("fields a model carries beyond its schema", () => {
  it("finds none in the examples, which use what the schema lists through references, maps and allOf", () => {
    for (const file of ["shop", "facts", "cycles", "wiring", "references"]) expect(fieldsOutsideSchema(modelSchema, readJson(`schema/examples/${file}.model.json`)), file).toEqual([]);
  });

  it("names each kind of place once, with the first path and the count, and leaves x- fields alone", () => {
    const model = shop() as unknown as Record<string, any>;
    model.colour = "red";
    model["x-vendor"] = { anything: true };
    for (const t of model.types) t.owner = "team";
    model.types[0]["x-team"] = "billing";
    model.members[1].visibility = "public";
    model.source.generatorBuild = 7;
    const found = fieldsOutsideSchema(modelSchema, model);
    expect(found).toContainEqual({ path: "/colour", count: 1 });
    expect(found).toContainEqual({ path: "/types/0/owner", count: model.types.length });
    expect(found).toContainEqual({ path: "/members/1/visibility", count: 1 });
    expect(found).toContainEqual({ path: "/source/generatorBuild", count: 1 });
    expect(found.some((f) => f.path.includes("x-"))).toBe(false);
    expect(found).toHaveLength(4);
  });

  it("names a field with a slash or a tilde by its name, and by a JSON pointer", () => {
    const model = shop() as unknown as Record<string, any>;
    model.types[0]["a/b~c"] = 1;
    expect(checkData("model", model, { schema: modelSchema }).filter((f) => f.code === "field-outside-schema")).toEqual([expect.objectContaining({ path: "/types/0/a~1b~0c", message: expect.stringContaining('"a/b~c"') })]);
  });

  it("is reported as information, and as a warning for a strict check", () => {
    const model = shop() as unknown as Record<string, any>;
    model.colour = "red";
    const plain = checkData("model", model, { schema: modelSchema });
    expect(plain.filter((f) => f.code === "field-outside-schema")).toEqual([expect.objectContaining({ level: "info", path: "/colour" })]);
    const strict = checkData("model", model, { schema: modelSchema, strict: true });
    expect(strict.filter((f) => f.code === "field-outside-schema")).toEqual([expect.objectContaining({ level: "warning", path: "/colour" })]);
    expect(countFindings(strict).warning).toBeGreaterThanOrEqual(1);
  });

  it("stays fast on a model with many types", () => {
    const model = shop() as unknown as Record<string, any>;
    const one = model.types[0];
    model.types = Array.from({ length: 100_000 }, (_, i) => ({ ...one, id: `${one.id}${i}` }));
    const start = performance.now();
    expect(fieldsOutsideSchema(modelSchema, model)).toEqual([]);
    expect(performance.now() - start).toBeLessThan(3000);
  });
});

describe("a model with one fault many times", () => {
  it("names each code 20 times and counts the rest, also for the checks a reader needs", () => {
    const model = shop();
    const one = model.edges[0]!;
    const n = 200_000;
    model.edges = Array.from({ length: n }, (_, i) => ({ ...one, from: `t:Gone|Gone.T${i}` }));
    const found = checkData("model", model).filter((f) => f.level === "error");
    expect(found.length).toBeLessThan(100);
    expect(found.some((f) => f.path === "" && f.message.includes(`(${n} in all)`))).toBe(true);
  });
});

describe("a scene against a model", () => {
  const scene = { select: ["Shop.Billing.InvoiceService"], lens: "relations", camera: { frame: ["Shop.Billing"] }, marks: [{ at: "Invoice", text: "x" }] };

  it("says without a model that the symbols were not looked up", () => {
    expect(checkData("scene", scene)).toEqual([expect.objectContaining({ level: "info", code: "symbols-not-checked" })]);
    expect(checkData("scene", { lens: "overview" })).toEqual([]);
  });

  it("finds nothing when every symbol is in the model", () => {
    expect(checkData("scene", scene, { model: shop() })).toEqual([]);
  });

  it("warns about a symbol the model does not have", () => {
    const found = checkData("scene", { ...scene, select: ["Shop.Gone"], open: { symbol: "Shop.Billing.Nope" } }, { model: shop() });
    expect(found).toEqual([
      expect.objectContaining({ level: "warning", code: "unknown-symbol", path: "/select/0" }),
      expect.objectContaining({ level: "warning", code: "unknown-symbol", path: "/open/symbol" }),
    ]);
  });

  it("warns about a name several types carry", () => {
    const model = shop();
    const first = model.types[0]!;
    model.types.push({ ...first, id: "t:Shop.Web|Shop.Web.InvoiceService", qualifiedName: "Shop.Web.InvoiceService", project: "p:Shop.Web", ns: "Shop.Web" });
    const found = checkData("scene", { select: ["InvoiceService"] }, { model });
    expect(found).toEqual([expect.objectContaining({ level: "warning", code: "ambiguous-symbol", path: "/select/0" })]);
  });

  it("says which parts have no effect together, as information", () => {
    const found = checkData("scene", { select: [], lens: "relations", metric: "lines", path: "gate", healthView: "compiler", focus: { direction: "in", depth: 1, rest: "dim" } });
    expect(codes(found).sort()).toEqual(["focus-without-selection", "health-view-without-effect", "metric-without-effect", "path-without-effect"]);
    expect(found.every((f) => f.level === "info")).toBe(true);
    // The metric a lens takes is no finding.
    expect(checkData("scene", { lens: "complexity", metric: "lines" })).toEqual([]);
  });
});

describe("a tour against a model", () => {
  const tour = () => readJson<Record<string, any>>("schema/examples/shop-onboarding.tour.json");

  it("finds nothing in the example with its model, and says without one that nothing was looked up", () => {
    expect(codes(checkData("tour", tour(), { model: shop() }), "error")).toEqual([]);
    expect(codes(checkData("tour", tour(), { model: shop() }), "warning")).toEqual([]);
    expect(codes(checkData("tour", tour()))).toContain("symbols-not-checked");
  });

  it("names the station that speaks of what the model does not have", () => {
    const t = tour();
    t.stations[1].scene = { select: ["Shop.Gone"] };
    const found = checkData("tour", t, { model: shop() });
    expect(found).toContainEqual(expect.objectContaining({ level: "warning", code: "outdated-station", path: "/stations/1" }));
  });

  it("is an error when the tour cannot play at all", () => {
    expect(checkData("tour", { schema: "codecivitas.tour/0.1", title: "t", stations: [] })).toEqual([expect.objectContaining({ level: "error", code: "tour-cannot-play" })]);
  });
});

describe("a proposal against a model", () => {
  const proposal = (steps: unknown[]) => ({ schema: "codecivitas.proposal/0.1", title: "t", origin: "agent", steps });

  it("checks without a model which fields a step may carry, and says the targets were not looked up", () => {
    const found = checkData("proposal", proposal([{ op: "rename", target: "A", to: "X" }, { op: "note", target: "A", kind: "keep", text: "why" }]));
    expect(codes(found, "error")).toEqual(["proposal-shape", "proposal-shape"]);
    expect(found.filter((f) => f.level === "error").map((f) => f.path).sort()).toEqual(["/steps/0/name", "/steps/0/to"]);
    expect(codes(found, "info")).toEqual(["targets-not-checked"]);
  });

  it("looks the targets up with a model", () => {
    const ok = checkData("proposal", readJson("schema/examples/refactoring.proposal.json"), { model: shop() });
    expect(codes(ok, "error")).toEqual([]);
    const bad = checkData("proposal", proposal([{ op: "remove", target: "Shop.Gone" }]), { model: shop() });
    expect(bad.filter((f) => f.level === "error")).toEqual([expect.objectContaining({ path: "/steps/0/target", code: expect.stringMatching(/^proposal-/) })]);
  });

  it("finds nothing in the example proposals with their model", () => {
    for (const name of ["rename", "move", "split", "refactoring"]) {
      const found = checkData("proposal", readJson(`schema/examples/${name}.proposal.json`), { model: shop() });
      expect(codes(found, "error"), name).toEqual([]);
      expect(codes(found, "warning"), name).toEqual([]);
    }
  });
});
