import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { MemberHit, Model } from "@codecivitas/core";
import { searchMembers } from "../src/member-search.js";
import { ModelStore } from "../src/store.js";

const hit = (id: string, name: string): MemberHit => ({ id, type: "t", name, kind: "method", access: "public", file: 0, line: 1 });

describe("member search with words", () => {
  it("keeps what the store finds for the text as typed", () => {
    const asked: string[] = [];
    const find = (q: string) => (asked.push(q), q === "Issue" ? [hit("1", "Issue")] : []);
    expect(searchMembers(find, "Issue", 20).map((h) => h.id)).toEqual(["1"]);
    expect(asked).toEqual(["Issue"]);
  });

  it("tries both orders of two words and puts the exact member name first", () => {
    const table: Record<string, MemberHit[]> = {
      "Order.Ship": [hit("contains", "ShipNow")],
      "Ship.Order": [hit("exact", "Order")],
    };
    expect(searchMembers((q) => table[q] ?? [], "Ship Order", 20).map((h) => h.id)).toEqual(["exact", "contains"]);
  });

  it("does not split a word with a dot off as the member, and respects the limit", () => {
    const asked: string[] = [];
    searchMembers((q) => (asked.push(q), []), "Issue Shop.Billing.InvoiceService", 20);
    expect(asked).toEqual(["Issue Shop.Billing.InvoiceService", "Shop.Billing.InvoiceService.Issue"]);
    const many = (q: string) => (q.includes(".") ? [hit("a", "A"), hit("b", "B"), hit("c", "C")] : []);
    expect(searchMembers(many, "x y", 2)).toHaveLength(2);
    expect(searchMembers(many, "x y z", 2)).toEqual([]);
  });

  it("finds a member of the example model in any order of member and type", () => {
    const model = JSON.parse(readFileSync(new URL("../../../schema/examples/shop.model.json", import.meta.url), "utf8")) as Model;
    const store = new ModelStore(model);
    const member = (model.members ?? []).find((m) => m.type.endsWith("InvoiceService") && m.kind === "method")!;
    const find = (q: string, limit: number) => store.findMembers(q, limit);
    for (const query of [`InvoiceService.${member.name}`, `${member.name} InvoiceService`, `InvoiceService ${member.name}`, `${member.name} › InvoiceService`]) {
      expect(searchMembers(find, query, 20).map((h) => h.id), query).toContain(member.id);
    }
  });
});
