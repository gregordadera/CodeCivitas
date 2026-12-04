import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  buildCity,
  canonicalLayer,
  checkCity,
  classOf,
  CLASS_ENTRIES_MAX,
  hasLayers,
  layerByNames,
  layerLegend,
  layerRows,
  layersByCity,
  layerSummaryText,
  layerTotals,
  packClass,
  classRef,
  classOrigin,
  classByNames,
  SLOT_OTHER,
  type CityPackage,
  type Model,
} from "../src/index.js";
import { generateModel } from "../../sample/src/generator.js";
import { readJson } from "./helpers.js";
import { makeModel } from "./model-builder.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const shop = () => readJson<Model>("schema/examples/shop.model.json");
const notes = (): Model => JSON.parse(readFileSync(join(root, "packages/core/test/fixtures/notes/notes-usage-members.model.json"), "utf8")) as Model;
const nodeOf = (city: CityPackage, id: string) => {
  for (let i = 0; i < city.nodeCount; i++) if (city.strings[city.idRef[i]!] === id) return i;
  throw new Error(`no node ${id}`);
};

describe("layers by names", () => {
  it("reads the project name from its end, then the solution folder, then the namespace", () => {
    expect(layerByNames("Shop.Billing.Infrastructure", null, "Shop.Billing.Infrastructure.Http")).toBe("Infrastructure");
    expect(layerByNames("Shop.Web", null, "Shop.Web.Data")).toBe("Presentation");
    expect(layerByNames("Shop.Core.Web", null, "Shop")).toBe("Presentation");
    expect(layerByNames("Shop", "src/Infrastructure", "Shop.Domain")).toBe("Infrastructure");
    expect(layerByNames("Shop", null, "Shop.Domain.Orders")).toBe("Domain");
    expect(layerByNames("Shop.WebApi", null, "Shop")).toBe("Presentation");
    expect(layerByNames("Shop.Reports", "src", "Shop.Reports")).toBeNull();
    expect(canonicalLayer("UI")).toBe(0);
    expect(canonicalLayer("Data Access")).toBe(3);
    expect(canonicalLayer("Messaging")).toBe(-1);
  });

  it("packs entry, origin and the mark of the rule into one byte", () => {
    const v = packClass(4, "inferred", true);
    expect(classRef(v)).toBe(5);
    expect(classOrigin(v)).toBe("inferred");
    expect(classByNames(v)).toBe(true);
    expect(classByNames(packClass(0, "fact", false))).toBe(false);
  });
});

describe("layers and roles in the city package", () => {
  it("takes the model's values first, fills layers from names, and keeps tests and unknown apart", () => {
    const { city } = buildCity(shop());
    expect(checkCity(city)).toEqual([]);
    expect(hasLayers(city)).toBe(true);
    const at = (id: string) => classOf(city, "layer", nodeOf(city, id));
    // The provider's layer, derived by its rule.
    expect(at("t:Shop.Core|Shop.Billing.InvoiceService")).toMatchObject({ entry: { value: "Application" }, origin: "rule", certain: false, byNames: false });
    // No layer in the model: Shop.Core says Domain.
    expect(at("t:Shop.Core|Shop.Billing.Invoice")).toMatchObject({ entry: { value: "Domain" }, origin: "rule", byNames: true });
    expect(at("t:Shop.Web|Shop.Web.Program")).toMatchObject({ entry: { value: "Presentation" }, byNames: true });
    // A test project has no layer; Shop.Reports names none.
    expect(at("t:Shop.Core.Tests|Shop.Core.Tests.InvoiceServiceTests")).toBeNull();
    const info = city.layerInfo!;
    expect(info.tests).toBe(1);
    // Presentation, Application, Domain: top down by the rank of their projects.
    expect(info.layers.map((e) => e.value)).toEqual(["Presentation", "Application", "Domain"]);
    expect(info.layers.map((e) => e.slot)).toEqual([0, 1, 2]);
    const roles = classOf(city, "role", nodeOf(city, "t:Shop.Web|Shop.Web.Controllers.InvoiceController"));
    expect(roles).toMatchObject({ entry: { value: "Controller" }, origin: "fact", certain: true });
    expect(info.roles.map((e) => e.value).sort()).toEqual(["Controller", "Entity", "EntryPoint", "Service"]);
  });

  it("gives legend rows with origins, unknown and tests, and totals for look", () => {
    const { city } = buildCity(shop());
    const legend = layerLegend(city, "layer");
    expect(legend.map((r) => r.label)).toEqual(["Presentation", "Application", "Domain", "tests (no layer)"]);
    const presentation = legend[0]!;
    expect(presentation.count).toBe(presentation.certain + presentation.derivedByProvider + presentation.byNames);
    expect(legend.at(-1)!.slot).toBe(-1);
    const t = layerTotals(city, "layer");
    expect(t).toMatchObject({ entries: 3, tests: 1, certain: 0 });
    expect(layerSummaryText(t)).toMatch(/^3 layers on \d+ types \(\d+ % derived by the provider, \d+ % derived from names\); 1 in tests$/);
    const roles = layerTotals(city, "role");
    expect(layerSummaryText(roles)).toMatch(/^4 roles on 4 types \(50 % certain, 50 % derived by the provider\); \d+ without a role$/);
    expect(layerLegend(city, "role").at(-1)!.kind).toBe("unknown");
  });

  it("lists buildings by entry, and names the cities that mix layers", () => {
    const { city } = buildCity(shop());
    const rows = layerRows(city, "layer");
    expect(rows.map((r) => r.index)).toEqual([...rows.map((r) => r.index)].sort((a, b) => a - b));
    // Shop.Core holds Application (the provider) and Domain (by its name).
    const { mixed, dominant } = layersByCity(city, "layer");
    expect(mixed.map((m) => city.strings[city.labelRef[m.node]!])).toEqual(["Shop.Core"]);
    expect(dominant[mixed[0]!.node]).toBe(city.layerInfo!.layers.findIndex((e) => e.value === "Domain"));
  });

  it("keeps the colours of the canonical layers and gives the rest free slots by size", () => {
    const projects = [{ name: "P.Web" }, { name: "P.Data" }, { name: "P.X" }];
    const types = [
      ...Array.from({ length: 3 }, (_, i) => ({ project: "P.Web", ns: "P.Web", name: `W${i}` })),
      ...Array.from({ length: 2 }, (_, i) => ({ project: "P.Data", ns: "P.Data", name: `D${i}` })),
      ...Array.from({ length: 4 }, (_, i) => ({ project: "P.X", ns: "P.X", name: `X${i}` })),
    ];
    const model = makeModel(projects, types);
    for (const t of model.types.filter((t) => t.project === "p:P.X")) t.layer = { value: "Messaging", source: "explicit" };
    const { city } = buildCity(model);
    const slot = (v: string) => city.layerInfo!.layers.find((e) => e.value === v)!.slot;
    expect(slot("Presentation")).toBe(0);
    expect(slot("Infrastructure")).toBe(3);
    expect(slot("Messaging")).toBe(5);
    expect(city.layerInfo!.layers.find((e) => e.value === "Messaging")!.certain).toBe(4);
  });

  it("puts the smallest of more than 31 values into one entry other", () => {
    const types = Array.from({ length: 40 }, (_, i) => ({ project: "A", ns: "A", name: `T${i}` }));
    const model = makeModel([{ name: "A" }], types);
    model.types.forEach((t, i) => (t.role = { value: `Role${i}`, source: "inferred" }));
    model.types[0]!.role = { value: "Role1", source: "inferred" };
    const { city } = buildCity(model);
    const roles = city.layerInfo!.roles;
    expect(roles.length).toBe(CLASS_ENTRIES_MAX);
    expect(roles[0]!.value).toBe("Role1");
    const other = roles.at(-1)!;
    expect(other).toMatchObject({ value: "other", slot: SLOT_OTHER, other: true });
    expect(roles.reduce((s, e) => s + e.count, 0)).toBe(40);
    expect(roles.slice(8, -1).every((e) => e.slot === SLOT_OTHER)).toBe(true);
    expect(checkCity(city)).toEqual([]);
  });

  it("writes nothing when neither the model nor the names give a layer or a role", () => {
    const { city } = buildCity(makeModel([{ name: "Alpha" }], [{ project: "Alpha", ns: "Alpha", name: "T" }]));
    expect(hasLayers(city)).toBe(false);
    expect(city.layer).toBeUndefined();
    expect(city.layerInfo).toBeUndefined();
  });

  it("fills what a real export leaves open, and the sample without its layers from names alone", () => {
    const { city } = buildCity(notes());
    const t = layerTotals(city, "layer");
    // AICB names two layers (inferred); the projects App and Lib name none.
    expect(t.derivedByProvider).toBe(2);
    expect(t.byNames).toBe(0);
    expect(t.unknown).toBeGreaterThan(0);
    const model = generateModel({ types: 600, seed: 2 });
    for (const ty of model.types) delete ty.layer;
    const sample = buildCity(model).city;
    const s = layerTotals(sample, "layer");
    expect(s.unknown).toBe(0);
    expect(s.byNames).toBe(s.assigned);
    expect(sample.layerInfo!.layers.map((e) => e.value)).toEqual(["Presentation", "Application", "Infrastructure", "Domain"]);
  });
});
