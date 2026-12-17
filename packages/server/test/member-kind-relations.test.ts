/**
 * Two findings of EcmaScope A2, on the server side: a member says what the language calls it (`nativeKind`) on every way
 * it reaches a list, and the relations of a member tell calls and uses apart, with the limit per group. A TS model
 * (EcmaScope) has the word; a C# model (AICB) has none and stays as it was.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { Model } from "@codecivitas/core";
import { heldModelOf, ModelStore } from "../src/store.js";
import { shopModel } from "./fixtures.js";

const tsShop = (): Model => heldModelOf(JSON.parse(readFileSync(fileURLToPath(new URL("../../core/test/fixtures/ts-shop/shop.model.json", import.meta.url)), "utf8")) as Model);

const SHOP_PAGE = "m:@shop/web|app/(shop)/page#ShopPage";
const ISSUE = "m:Shop.Core|Shop.Billing.InvoiceService.Issue(Shop.Billing.Invoice)";
const EXPORT = "m:Shop.Core|Shop.Billing.InvoiceService.Export(System.IO.Stream)";

describe("member relations of a TS model (EcmaScope)", () => {
  const store = new ModelStore(tsShop(), null);

  it("give the language's own word of each related member, and none where the model has none", () => {
    const r = store.memberRelations(SHOP_PAGE);
    expect(r.callees.map((x) => [x.name, x.kind, x.nativeKind])).toEqual([
      ["Button", "method", "function"],
      ["label", "property", undefined],
      ["calculateTotal", "method", "function"],
      ["add", "method", undefined],
      ["create", "method", undefined],
    ]);
  });

  it("give it with a member found by name", () => {
    expect(store.findMembers("calculateTotal")[0]).toMatchObject({ name: "calculateTotal", kind: "method", nativeKind: "function" });
    expect(store.findMembers("Empty")[0]).toMatchObject({ name: "Empty", kind: "field", nativeKind: "enum member" });
  });

  it("cut each group on its own: a use never takes the place of a call", () => {
    // ShopPage calls four members and uses one. Cut at one of each side, the use is still there.
    const r = store.memberRelations(SHOP_PAGE, 1);
    expect(r.callees.map((x) => [x.name, x.edge])).toEqual([
      ["Button", "call"],
      ["label", "use"],
    ]);
    expect(r.moreCallees).toBe(3);
    expect(r.moreByGroup).toEqual({ callers: {}, callees: { call: 3 } });
  });

  it("tell the agent calls and uses apart", () => {
    const text = store.describeOpen(SHOP_PAGE);
    expect(text).toContain("; calls button.Button (1), order.service.calculateTotal (1), OrderService.add (1), OrderService.create (1); uses ButtonProps.label (1)");
    expect(text).not.toContain("called by");
  });
});

describe("member relations of a C# model (AICB)", () => {
  it("stay as they were: no word of the language, calls as calls", () => {
    const store = new ModelStore(shopModel(), null);
    const r = store.memberRelations(ISSUE);
    expect(r.callers).toEqual([
      {
        id: "m:Shop.Web|Shop.Web.Controllers.InvoiceController.Post(Shop.Billing.Invoice)",
        type: "t:Shop.Web|Shop.Web.Controllers.InvoiceController",
        owner: "InvoiceController",
        name: "Post",
        kind: "method",
        access: "public",
        file: 0,
        line: expect.any(Number),
        edge: "call",
        count: 2,
      },
    ]);
    expect(r.callees.every((x) => !("nativeKind" in x))).toBe(true);
    expect(r.moreByGroup).toEqual({ callers: {}, callees: {} });
    expect(store.findMembers("Issue").every((x) => !("nativeKind" in x))).toBe(true);
    expect(store.describeOpen(ISSUE)).toMatch(/; called by InvoiceController\.Post \(2\); calls InvoiceService\.Export \(1\)$/);
  });

  it("count a use apart from the calls where AICB writes one", () => {
    const model = shopModel();
    model.memberEdges!.push({ from: ISSUE, to: EXPORT, kind: "use", count: 3 });
    const store = new ModelStore(model, null);
    const r = store.memberRelations(ISSUE);
    expect(r.callees.map((x) => [x.name, x.edge, x.count])).toEqual([
      ["Export", "use", 3],
      ["Export", "call", 1],
    ]);
    expect(store.describeOpen(ISSUE)).toMatch(/; calls InvoiceService\.Export \(1\); uses InvoiceService\.Export \(3\)$/);
  });
});
