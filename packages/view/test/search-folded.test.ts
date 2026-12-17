/**
 * Folded data types in the search of the window (`konzept/19`, B0e): found by their own name, in the place of the
 * building they are folded into, and picked by their own ID.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildCity, nodeIdIndex, type Model } from "@codecivitas/core";
import { SearchIndex } from "../src/ui/search.js";

const model = JSON.parse(readFileSync(new URL("../../core/test/fixtures/ts-shop/shop.model.json", import.meta.url), "utf8")) as Model;
const folded = buildCity(model, { fold: true }).city;
const plain = buildCity(model).city;
const idOf = (i: number) => folded.strings[folded.idRef[i]!]!;

describe("search in a folded city", () => {
  it("finds a folded type by its name and leads to the building of its file", () => {
    const hits = new SearchIndex(folded).query("Shipment");
    expect(hits[0]).toMatchObject({ label: "Shipment", score: 0, folded: { id: "t:@shop/web|src/orders/status#Shipment", what: "interface" } });
    expect(idOf(hits[0]!.index)).toBe("t:@shop/web|src/orders/status");
    expect(hits[0]!.where.endsWith("› status")).toBe(true);
  });

  it("finds it by its full name and below its file", () => {
    expect(new SearchIndex(folded).query("src/orders/status#Status")[0]?.folded?.id).toBe("t:@shop/web|src/orders/status#Status");
    const below = new SearchIndex(folded).query("status status").map((h) => h.folded?.id ?? idOf(h.index));
    expect(below).toContain("t:@shop/web|src/orders/status#Status");
    expect(new SearchIndex(folded).query("ButtonProps")[0]?.folded?.what).toBe("type alias");
  });

  it("lists a building before a folded type of the same name", () => {
    // "status" is the module and the folded enum Status in it.
    const hits = new SearchIndex(folded).query("status");
    expect(hits[0]!.folded).toBeUndefined();
    expect(hits.some((h) => h.folded?.id === "t:@shop/web|src/orders/status#Status")).toBe(true);
  });

  it("finds the same names unfolded, as buildings", () => {
    const hits = new SearchIndex(plain).query("Shipment");
    expect(hits[0]!.folded).toBeUndefined();
    expect(plain.strings[plain.idRef[hits[0]!.index]!]).toBe("t:@shop/web|src/orders/status#Shipment");
  });

  it("knows the ID of a folded type at its host, for selections, tours and bookmarks", () => {
    const index = nodeIdIndex(folded);
    expect(idOf(index.get("t:@shop/ui|src/button#ButtonProps")!)).toBe("t:@shop/ui|src/button");
    expect(index.size).toBe(folded.nodeCount + 3);
  });
});
