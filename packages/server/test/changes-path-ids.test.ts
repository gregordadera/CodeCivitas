/**
 * A file moved in a TypeScript model (IDs in path form): the functions of its module follow it, as the members of a
 * renamed C# type follow theirs.
 */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compareModels, type Model } from "@codecivitas/core";
import { idFollow } from "../src/changes.js";

const text = readFileSync(new URL("../../core/test/fixtures/ts-shop/shop.model.json", import.meta.url), "utf8");
const before = JSON.parse(text) as Model;
// The file src/orders/order.service.ts moved to src/billing/.
const after = JSON.parse(text.replaceAll("src/orders/order.service", "src/billing/order.service").replaceAll('"src.orders"', '"src.billing"')) as Model;

describe("a moved module takes its members along", () => {
  it("follows the module, its types, the functions of the module and the members of its types", () => {
    const follow = idFollow(compareModels(before, after));
    const next = (id: string) => follow.next(id);
    expect(next("t:@shop/web|src/orders/order.service")).toBe("t:@shop/web|src/billing/order.service");
    expect(next("m:@shop/web|src/orders/order.service#calculateTotal")).toBe("m:@shop/web|src/billing/order.service#calculateTotal");
    expect(next("m:@shop/web|src/orders/order.service#OrderService.create(static)")).toBe("m:@shop/web|src/billing/order.service#OrderService.create(static)");
  });
});
