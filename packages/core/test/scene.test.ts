import { describe, expect, it } from "vitest";
import {
  buildSymbolIndex,
  EMPTY_SCENE,
  lensMetricOf,
  mergeScene,
  namespaceId,
  sceneRefs,
  type Model,
} from "@codecivitas/core";
import { readJson } from "./helpers.js";

describe("mergeScene", () => {
  it("changes only present fields, arrays replace, null clears", () => {
    const a = mergeScene(EMPTY_SCENE, { select: ["a"], lens: "relations", open: { symbol: "a" } });
    const b = mergeScene(a, { select: ["b"], open: null });
    expect(b.select).toEqual(["b"]);
    expect(b.lens).toBe("relations");
    expect(b.open).toBeNull();
    expect(EMPTY_SCENE.select).toEqual([]);
  });

  it("keeps the metric of a lens across lens changes; null goes back to the default", () => {
    const a = mergeScene(EMPTY_SCENE, { lens: "complexity", metric: "lines" });
    expect(a.metric).toBe("lines");
    const b = mergeScene(a, { lens: "overview" });
    expect(b.metric).toBe("lines");
    expect(lensMetricOf(b.lens, b.metric)).toBeNull();
    expect(lensMetricOf("complexity", b.metric)).toBe("lines");
    expect(lensMetricOf("layers", b.metric)).toBe("layer");
    const c = mergeScene(b, { metric: null });
    expect("metric" in c).toBe(false);
    expect(lensMetricOf("complexity", c.metric)).toBe("complexity");
    // A scene without a metric merges as before: no field appears.
    expect(mergeScene(EMPTY_SCENE, { lens: "relations" })).not.toHaveProperty("metric");
  });

  it("collects all symbol references", () => {
    expect(sceneRefs({ select: ["a"], camera: { frame: ["b"] }, open: { symbol: "c" }, marks: [{ at: "d", text: "x" }] })).toEqual([
      "a",
      "b",
      "c",
      "d",
    ]);
  });
});

describe("symbol resolution", () => {
  const index = buildSymbolIndex(readJson<Model>("schema/examples/shop.model.json"));

  it("resolves IDs, qualified names, project names and simple names", () => {
    expect(index.resolve("t:Shop.Core|Shop.Billing.Invoice")).toEqual({ ok: true, ids: ["t:Shop.Core|Shop.Billing.Invoice"] });
    expect(index.resolve("Shop.Billing.InvoiceService")).toEqual({ ok: true, ids: ["t:Shop.Core|Shop.Billing.InvoiceService"] });
    expect(index.resolve("Shop.Web")).toEqual({ ok: true, ids: ["p:Shop.Web"] });
    expect(index.resolve("RateProvider")).toEqual({ ok: true, ids: ["t:Shop.Core|Shop.Tax.RateProvider<TRegion>"] });
    expect(index.resolve("invoicecontroller")).toEqual({ ok: true, ids: ["t:Shop.Web|Shop.Web.Controllers.InvoiceController"] });
  });

  it("resolves namespaces to districts", () => {
    expect(index.resolve("Shop.Billing")).toEqual({ ok: true, ids: [namespaceId("p:Shop.Core", "Shop.Billing")] });
  });

  it("resolves names the way people write them: with type parameters or the end of the qualified name", () => {
    const rate = { ok: true, ids: ["t:Shop.Core|Shop.Tax.RateProvider<TRegion>"] };
    expect(index.resolve("RateProvider<TRegion>")).toEqual(rate);
    expect(index.resolve("RateProvider<T>")).toEqual(rate);
    expect(index.resolve("RateProvider`1")).toEqual(rate);
    expect(index.resolve("Shop.Tax.RateProvider")).toEqual(rate);
    expect(index.resolve("Tax.RateProvider")).toEqual(rate);
    expect(index.resolve("Controllers.InvoiceController")).toEqual({ ok: true, ids: ["t:Shop.Web|Shop.Web.Controllers.InvoiceController"] });
    // Only whole name parts count.
    expect(index.resolve("ax.RateProvider")).toMatchObject({ ok: false, reason: "not-found" });
  });

  it("reports ambiguous and unknown names", () => {
    expect(index.resolve("Nope")).toMatchObject({ ok: false, reason: "not-found" });
    const twice = buildSymbolIndex({
      ...readJson<Model>("schema/examples/shop.model.json"),
      types: [
        ...readJson<Model>("schema/examples/shop.model.json").types,
        { ...readJson<Model>("schema/examples/shop.model.json").types.find((t) => t.name === "InvoiceService")!, id: "t:Shop.Web|Shop.Web.Admin.InvoiceService", qualifiedName: "Shop.Web.Admin.InvoiceService", ns: "Shop.Web.Admin", project: "p:Shop.Web" },
      ],
    });
    expect(twice.resolve("InvoiceService")).toMatchObject({ ok: false, reason: "ambiguous" });
    // The end of the qualified name tells them apart.
    expect(twice.resolve("Admin.InvoiceService")).toEqual({ ok: true, ids: ["t:Shop.Web|Shop.Web.Admin.InvoiceService"] });
  });
});
