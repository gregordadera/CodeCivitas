/**
 * IDs in the path form of a file-based provider (EcmaScope for TypeScript and JavaScript):
 * `t:<package>|<module>`, `t:<package>|<module>#<Type>`, `m:<package>|<module>#<name>` and
 * `m:<package>|<module>#<Type>.<name>(static)`, with module paths such as `app/(shop)/page` and file names such as
 * `order.service`. CodeCivitas must not take them apart at the last dot or the first parenthesis. The model is a real
 * export of a small monorepo (`fixtures/ts-shop`).
 */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  BuildingForm,
  buildCity,
  buildSymbolIndex,
  checkTourSymbols,
  languageOfPath,
  lifecycleLens,
  NodeKind,
  memberRefOwner,
  modelRefExists,
  pathMemberRef,
  readTour,
  shortNameOfId,
  testMethodOf,
  tourSymbolLookup,
  type Model,
} from "../src/index.js";

const model = JSON.parse(readFileSync(new URL("./fixtures/ts-shop/shop.model.json", import.meta.url), "utf8")) as Model;
/** The same model without member data: member refs can only be checked by their type. */
const typesOnly: Model = { ...model, members: undefined, source: { ...model.source, parts: [] } } as Model;

const MODULE = "t:@shop/web|src/orders/order.service";
const PAGE = "t:@shop/web|app/(shop)/page";

describe("IDs in path form are not taken apart at a dot or a parenthesis", () => {
  it("splits a member ref at its module and type, never inside the module path", () => {
    expect(pathMemberRef("@shop/web|src/orders/order.service#calculateTotal")).toEqual({ owner: "@shop/web|src/orders/order.service", name: "calculateTotal", params: "" });
    expect(pathMemberRef("@shop/web|src/orders/order.service#OrderService.create(static)")).toEqual({ owner: "@shop/web|src/orders/order.service#OrderService", name: "create", params: "(static)" });
    expect(pathMemberRef("@shop/web|app/(shop)/page#ShopPage")).toEqual({ owner: "@shop/web|app/(shop)/page", name: "ShopPage", params: "" });
    expect(pathMemberRef("x|a/b#Cart.[Symbol.iterator]")).toEqual({ owner: "x|a/b#Cart", name: "[Symbol.iterator]", params: "" });
    expect(pathMemberRef('x|a/b#Theme.["dark.blue"](static)')).toEqual({ owner: "x|a/b#Theme", name: '["dark.blue"]', params: "(static)" });
    // No path form: the caller reads it as before.
    expect(pathMemberRef("Shop.Billing.InvoiceService.Issue(Shop.Order)")).toBeNull();
  });

  it("names a node of an ID by its last part", () => {
    expect(shortNameOfId("t:@shop/web|src/orders/order.service")).toBe("order.service");
    expect(shortNameOfId("t:@shop/web|app/(admin)/users/page")).toBe("page");
    expect(shortNameOfId("m:@shop/web|src/orders/order.service#OrderService.create(static)")).toBe("create");
    expect(shortNameOfId("m:@shop/web|app/(shop)/page#ShopPage")).toBe("ShopPage");
    expect(shortNameOfId("t:Shop.Core|Shop.Billing.InvoiceService")).toBeNull();
  });

  it("finds the owner of a member ref, also without member data", () => {
    const index = buildSymbolIndex(typesOnly);
    const type = (ref: string) => {
      const r = index.resolve(ref);
      return r.ok && r.ids.length === 1 ? r.ids[0]! : null;
    };
    expect(memberRefOwner("m:@shop/web|app/(shop)/page#ShopPage", type)).toBe(PAGE);
    expect(memberRefOwner("@shop/web|src/orders/order.service#calculateTotal", type)).toBe(MODULE);
    expect(memberRefOwner("m:@shop/web|src/orders/order.service#OrderService.create(static)", type)).toBe(`${MODULE}#OrderService`);
  });

  it("resolves a type by the end of its path, on /, # and | as on dots", () => {
    const index = buildSymbolIndex(model);
    expect(index.resolve("app/(shop)/page")).toEqual({ ok: true, ids: [PAGE] });
    expect(index.resolve("orders/order.service")).toEqual({ ok: true, ids: [MODULE] });
    expect(index.resolve("src/orders/status#Status")).toEqual({ ok: true, ids: ["t:@shop/web|src/orders/status#Status"] });
    expect(index.resolve("order.service#OrderService")).toEqual({ ok: true, ids: [`${MODULE}#OrderService`] });
    expect(index.resolve("order.service")).toEqual({ ok: true, ids: [MODULE] });
    // Not from the middle of a part.
    expect(index.resolve("rders/order.service").ok).toBe(false);
  });

  it("a tour with member refs passes the check, with and without member data", () => {
    const refs = [
      "m:@shop/web|app/(shop)/page#ShopPage",
      "@shop/web|src/orders/order.service#calculateTotal",
      "@shop/web|src/orders/order.service#OrderService.create(static)",
      "OrderService.create",
      "order.service.calculateTotal",
      "app/(admin)/users/page",
      "@shop/ui",
    ];
    const read = readTour({
      schema: "codecivitas.tour/0.1",
      title: "The shop",
      lang: "en",
      level: "developer",
      origin: "reviewed",
      stations: refs.map((r, i) => ({ title: `Station ${i + 1}`, text: "Here.", scene: { select: [r] }, symbols: [r] })),
    });
    expect(read.problems).toEqual([]);
    const full = checkTourSymbols(read.tour!.stations, modelRefExists(model));
    expect(full.flatMap((s) => s.missing)).toEqual([]);
    const bare = checkTourSymbols(read.tour!.stations, modelRefExists(typesOnly));
    expect(bare.flatMap((s) => s.missing)).toEqual([]);
  });

  it("the tour document names a member of a module by its own name", () => {
    const look = tourSymbolLookup(model);
    const found = look("@shop/web|src/orders/order.service#calculateTotal");
    expect(found.status).toBe("found");
    const page = look("m:@shop/web|app/(shop)/page#ShopPage");
    expect(page.status).toBe("found");
  });
});

describe("test functions of a module", () => {
  it("are named after their module, and the members of a type in it after the type", () => {
    expect(testMethodOf("t:shop.test|test/cart.test", "m:shop.test|test/cart.test#addsItems")).toBe("addsItems");
    expect(testMethodOf("t:shop.test|test/cart.test#CartSuite", "m:shop.test|test/cart.test#CartSuite.adds")).toBe("adds");
    expect(testMethodOf("t:shop.test|test/cart.test", "m:shop.test|test/cart.test#CartSuite.adds")).toBeNull();
    // As before.
    expect(testMethodOf("t:P|N.MixerTests", "m:P|N.MixerTests.Mixes()")).toBe("Mixes()");
  });
});

describe("TypeScript and JavaScript source text", () => {
  it("colours TS, JS and Vue files by their language", () => {
    expect(languageOfPath("src/orders/order.service.ts")).toBe("typescript");
    expect(languageOfPath("app/(shop)/page.tsx")).toBe("tsx");
    expect(languageOfPath("a.mts")).toBe("typescript");
    expect(languageOfPath("a.cts")).toBe("typescript");
    expect(languageOfPath("next.config.js")).toBe("javascript");
    expect(languageOfPath("a.mjs")).toBe("javascript");
    expect(languageOfPath("legacy/report.cjs")).toBe("javascript");
    expect(languageOfPath("Cart.jsx")).toBe("jsx");
    expect(languageOfPath("Cart.vue")).toBe("vue");
    expect(languageOfPath("a.d.ts")).toBe("typescript");
    // As before.
    expect(languageOfPath("Shop/Invoice.cs")).toBe("csharp");
    expect(languageOfPath("README")).toBe("text");
  });
});

describe("module types", () => {
  it("are buildings of their own kind, no tool sheds: a namespace stays one", () => {
    const { city } = buildCity(model);
    const formOf = (id: string) => {
      for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.Building && city.strings[city.idRef[i]!] === id) return city.form![i];
      throw new Error(`no building ${id}`);
    };
    expect(formOf(MODULE)).not.toBe(BuildingForm.Shed);
    expect(formOf("t:@shop/ui|src/button")).not.toBe(BuildingForm.Shed);
    expect(formOf(`${MODULE}#Pricing`)).toBe(BuildingForm.Shed);
  });

  it("are never counted as made by nothing: a module is static", () => {
    const measured = { createdBy: [], createdByTotal: 0, providedBy: [], providedByTotal: 0, injectedInto: [], injectedIntoTotal: 0, referencedBy: [PAGE], referencedByTotal: 1 };
    const withLifecycle = {
      ...model,
      types: model.types.map((t) => (t.id === MODULE || t.id === `${MODULE}#OrderService` ? { ...t, lifecycle: measured } : t)),
      analyses: { lifecycle: { version: 1 } },
    } as unknown as Model;
    const lens = lifecycleLens(withLifecycle);
    expect(lens?.neverMade).toEqual([`${MODULE}#OrderService`]);
  });
});
