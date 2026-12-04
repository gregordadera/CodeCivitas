/**
 * "Used by" counted one way: the lens Relations, the lens Impact and `counts.dependents`
 * count the distinct types that refer to a type, tests apart, and name its own nested types apart. The lens Relations
 * counts all relations, not the arcs the window is sent (at most 500, the nearest and strongest).
 */
import { describe, expect, it } from "vitest";
import { impactOf, impactStagesText, type Model } from "@codecivitas/core";
import { impactLook } from "../src/lens-look.js";
import { ModelStore } from "../src/store.js";
import { relationCounts, relationsLook } from "../src/view-look.js";
import { shopModel } from "./fixtures.js";

const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";
const LINE = "t:Shop.Core|Shop.Billing.InvoiceService.Line";
const both = { direction: "both" as const, depth: 1, rest: "dim" as const };

/** The shop, where the nested Line refers to its outer InvoiceService, and `extra` more types use it twice over. */
function model(extra = 0): Model {
  const m = shopModel();
  m.edges.push({ from: LINE, to: SERVICE, kind: "use", count: 2 });
  const service = m.types.find((t) => t.id === SERVICE)!;
  for (let i = 0; i < extra; i++) {
    const id = `t:Shop.Core|Shop.Billing.User${i}`;
    m.types.push({ ...service, id, name: `User${i}`, qualifiedName: `Shop.Billing.User${i}`, files: [], modifiers: [] });
    m.edges.push({ from: id, to: SERVICE, kind: "call", count: 1 }, { from: id, to: SERVICE, kind: "use", count: 1 });
  }
  return m;
}

describe("used by, one count", () => {
  it("counts the same in Relations, Impact and counts.dependents, and names the type's own nested types apart", () => {
    const store = new ModelStore(model(), null);
    const d = store.details(SERVICE).counts.dependents!;
    // InvoiceController, the nested Line, and the test.
    expect(d).toEqual({ types: 2, tests: 1, nested: { types: 1, tests: 0 } });
    const r = impactOf(store.city, [SERVICE]);
    expect(r.total.stages[1]).toBe(d.types);
    expect(r.ownNested).toEqual({ types: 1, tests: 0 });
    expect(impactStagesText(r)).toMatch(/^2 direct including its own 1 nested type/);
    const c = relationCounts(store.city, [SERVICE], both)!;
    expect([c.users.types, c.users.tests, c.users.nested]).toEqual([d.types, d.tests, d.nested!.types]);
    const look = relationsLook(store, { select: [SERVICE], focus: both }, null)[0]!;
    // 7 + 1 code locations of the controller and 22 of the test; the 2 of Line are its own.
    expect(look).toContain("used by 1 type (+1 in tests), 30 code locations, besides its own 1 nested type;");
    expect(impactLook(store.city, [SERVICE], null, (id) => store.label(id))[0]).toContain("2 direct including its own 1 nested type");
  });

  it("counts every user although the window is sent only the strongest 500 relations", () => {
    const store = new ModelStore(model(300), null);
    expect(store.arcs({ from: [SERVICE], direction: "both", depth: 1, collapse: "building" }).truncated).toBe(true);
    const look = relationsLook(store, { select: [SERVICE], focus: both }, null);
    expect(look[0]).toContain("used by 301 types (+1 in tests), 630 code locations, besides its own 1 nested type;");
    expect(look[0]).not.toContain("more than the server answers");
    expect(look).toContain("The window is sent only the nearest and strongest of these relations; the counts are all of them.");
    expect(store.details(SERVICE).counts.dependents).toEqual({ types: 302, tests: 1, nested: { types: 1, tests: 0 } });
  });

  it("follows the depth and the kinds as the arcs do", () => {
    const store = new ModelStore(model(), null);
    const deep = relationCounts(store.city, [SERVICE], { ...both, direction: "in", depth: 2 })!;
    expect(deep.users.far).toBe(0);
    const calls = relationCounts(store.city, [SERVICE], { ...both, kinds: ["call"] })!;
    // Controller and test call it; Line only uses it.
    expect([calls.users.types, calls.users.tests, calls.users.nested]).toEqual([1, 1, 0]);
  });
});
