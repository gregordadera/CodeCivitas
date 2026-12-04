import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildCity, NodeKind, type Model } from "@codecivitas/core";
import { SearchIndex } from "../src/ui/search.js";
import { sampleCity } from "./helpers.js";

const model = JSON.parse(readFileSync(new URL("../../../schema/examples/shop.model.json", import.meta.url), "utf8")) as Model;
const index = new SearchIndex(buildCity(model).city);
const names = (q: string) => index.query(q).map((h) => h.label);

describe("search by full name", () => {
  it("finds a namespace by its full name, the namespace first and what is in it after", () => {
    const hits = index.query("Shop.Billing");
    expect(hits[0]!.kind).toBe(NodeKind.District);
    expect(hits[0]!.score).toBe(0);
    expect(names("Shop.Billing")).toContain("InvoiceService");
    expect(hits.find((h) => h.label === "InvoiceService")!.score).toBe(6);
  });

  it("finds a type by its qualified name, by a part from a dot on, and with a trailing dot", () => {
    expect(names("Shop.Billing.InvoiceService")[0]).toBe("InvoiceService");
    expect(index.query("shop.billing.invoiceservice")[0]!.score).toBe(0);
    expect(names("Billing.InvoiceService")[0]).toBe("InvoiceService");
    expect(names("Shop.Billing.InvoiceSe")[0]).toBe("InvoiceService");
    expect(index.query("Shop.Billing.InvoiceSe")[0]!.score).toBe(1);
    expect(names("Shop.Billing.")).toContain("InvoiceService");
  });

  it("does not match from the middle of a part of the name", () => {
    expect(names("hop.Billing")).toEqual([]);
    expect(names("illing.InvoiceService")).toEqual([]);
  });

  it("narrows by a full namespace", () => {
    expect(names("Shop.Billing service")).toEqual(["InvoiceService"]);
  });

  it("leaves queries without a dot as they were, and a project named in full stays first", () => {
    expect(names("web invoice")).toEqual(["InvoiceController"]);
    expect(names("invoice")[0]).toBe("Invoice");
    const web = index.query("Shop.Web")[0]!;
    expect(web.kind).toBe(NodeKind.City);
    expect(web.score).toBe(0);
  });

  it("stays quick on 20,000 types with a dotted query", () => {
    const big = new SearchIndex(sampleCity("M"));
    let best = Number.POSITIVE_INFINITY;
    big.query("a.b");
    for (let run = 0; run < 3; run++) {
      const t0 = performance.now();
      big.query("billing.contracts");
      best = Math.min(best, performance.now() - t0);
    }
    expect(best).toBeLessThan(100);
  });
});
