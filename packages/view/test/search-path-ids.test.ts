/**
 * Search in a city of a TypeScript model (EcmaScope, IDs in path form): a file name with a dot is one name, and a full
 * name splits at `/`, `#` and `|` as at dots.
 */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildCity, type Model } from "@codecivitas/core";
import { SearchIndex } from "../src/ui/search.js";

const model = JSON.parse(readFileSync(new URL("../../core/test/fixtures/ts-shop/shop.model.json", import.meta.url), "utf8")) as Model;
const index = new SearchIndex(buildCity(model).city);
const first = (q: string) => index.query(q)[0];

describe("search in a city of path IDs", () => {
  it("takes a file name with a dot as one name", () => {
    // A prefix of the whole name, as "OrderService" (not only in an earlier segment, as before).
    expect(index.query("order").find((h) => h.label === "order.service")).toMatchObject({ score: 1 });
    expect(first("order.service")).toMatchObject({ label: "order.service", score: 0 });
    expect(first("next")).toMatchObject({ label: "next.config", score: 1 });
  });

  it("finds a page by its file and its folder", () => {
    expect(index.query("page").map((h) => h.label)).toEqual(expect.arrayContaining(["app/(shop) · page", "users · page"]));
    expect(index.query("users").find((h) => h.label === "users · page")).toMatchObject({ score: 1 });
  });

  it("finds a type by its full name or the end of it, split at /, # and |", () => {
    expect(first("@shop/web|src/orders/order.service")).toMatchObject({ label: "order.service", score: 0 });
    expect(first("src/orders/order.service#OrderService")).toMatchObject({ label: "OrderService" });
    expect(first("order.service#OrderService")).toMatchObject({ label: "OrderService" });
    expect(first("orders/status#Sta")).toMatchObject({ label: "Status" });
  });
});
