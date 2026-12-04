import { describe, expect, it } from "vitest";
import type { Bookmark } from "@codecivitas/core";
import { describeBookmark, matchBookmarks, placeOf, suggestBookmarkName } from "../src/ui/bookmarks.js";
import { gridCity } from "./helpers.js";

const mark = (name: string, extra: Partial<Bookmark> = {}): Bookmark => ({ name, select: [], lens: "overview", focus: null, frame: [], savedAt: "2026-11-25T10:00:00.000Z", ...extra });

describe("bookmarks in the window", () => {
  it("suggests a free name", () => {
    expect(suggestBookmarkName("PaymentCache", [])).toBe("PaymentCache");
    expect(suggestBookmarkName("PaymentCache", [mark("paymentcache"), mark("PaymentCache 2")])).toBe("PaymentCache 3");
    expect(suggestBookmarkName("   ", [])).toBe("Bookmark");
    expect(suggestBookmarkName("x".repeat(100), []).length).toBeLessThanOrEqual(80);
  });

  it("matches every word, names starting with the query first", () => {
    const list = [mark("Old billing flow"), mark("Billing"), mark("Shipping")];
    expect(matchBookmarks(list, "").map((b) => b.name)).toEqual(["Old billing flow", "Billing", "Shipping"]);
    expect(matchBookmarks(list, "bill").map((b) => b.name)).toEqual(["Billing", "Old billing flow"]);
    expect(matchBookmarks(list, "flow old").map((b) => b.name)).toEqual(["Old billing flow"]);
    expect(matchBookmarks(list, "nothing")).toEqual([]);
  });

  it("keeps the district or city in the middle of the view as the place", () => {
    const g = gridCity();
    expect(placeOf(g.city, g.buildings[1]![4]!)).toBe(g.districts[1]);
    expect(placeOf(g.city, g.districts[2]!)).toBe(g.districts[2]);
    expect(placeOf(g.city, g.cities[0]!)).toBe(g.cities[0]);
    expect(placeOf(g.city, 0)).toBeNull(); // the land
    expect(placeOf(g.city, null)).toBeNull(); // sky
  });

  it("describes a bookmark in a few words", () => {
    const label = (id: string) => ({ a: "PaymentCache", d: "Shipping" })[id] ?? null;
    expect(describeBookmark(mark("x", { select: ["a"], frame: ["a"], lens: "relations" }), label)).toBe("PaymentCache · relations");
    expect(describeBookmark(mark("x", { select: ["a", "b", "c"], frame: ["a", "b", "c"] }), label)).toBe("3 selected");
    expect(describeBookmark(mark("x", { frame: ["d"] }), label)).toBe("Shipping");
    expect(describeBookmark(mark("x"), label)).toBe("whole solution");
  });
});
