import { describe, expect, it } from "vitest";
import { deriveModel, normalizeModel, overviewArcs, queryArcs, type Arc, type ArcQuery } from "@codecivitas/core";
import { makeModel, tid } from "./model-builder.js";

/**
 * Core: Core.Billing { Invoice, Tax }, Core.Catalog { Product }
 * Web:  Web.Pages { Home, Cart }
 */
const derived = deriveModel(
  normalizeModel(
    makeModel(
      [{ name: "Core" }, { name: "Web" }],
      [
        { project: "Core", ns: "Core.Billing", name: "Invoice" },
        { project: "Core", ns: "Core.Billing", name: "Tax" },
        { project: "Core", ns: "Core.Catalog", name: "Product" },
        { project: "Web", ns: "Web.Pages", name: "Home" },
        { project: "Web", ns: "Web.Pages", name: "Cart" },
      ],
      [
        ["Web|Web.Pages.Home", "Core|Core.Billing.Invoice", "call", 3],
        ["Web|Web.Pages.Cart", "Core|Core.Billing.Invoice", "call", 2, true],
        ["Web|Web.Pages.Cart", "Core|Core.Catalog.Product", "use", 1],
        ["Core|Core.Billing.Invoice", "Core|Core.Billing.Tax", "call", 5],
        ["Core|Core.Billing.Invoice", "Core|Core.Catalog.Product", "use", 1, true],
      ],
    ),
  ),
);

const INVOICE = tid("Core|Core.Billing.Invoice");
const TAX = tid("Core|Core.Billing.Tax");
const PRODUCT = tid("Core|Core.Catalog.Product");
const HOME = tid("Web|Web.Pages.Home");
const CART = tid("Web|Web.Pages.Cart");
const BILLING = "~n:p:Core|Core.Billing";
const CATALOG = "~n:p:Core|Core.Catalog";
const PAGES = "~n:p:Web|Web.Pages";

const query = (q: Partial<ArcQuery> & { from: string[] }): ArcQuery => ({ direction: "both", depth: 1, collapse: "building", ...q });
const brief = (arcs: Arc[]) => arcs.map((a) => `${a.from} -> ${a.to} ${a.kind} x${a.count}/${a.edges} d${a.distance}${a.uncertain ? " ?" : ""}`).sort();

describe("queryArcs", () => {
  it("returns the direct neighbours of a building in both directions", () => {
    const { arcs, truncated, unknown } = queryArcs(derived, query({ from: [INVOICE] }));
    expect(brief(arcs)).toEqual(
      [
        `${HOME} -> ${INVOICE} call x3/1 d1`,
        `${CART} -> ${INVOICE} call x2/1 d1 ?`,
        `${INVOICE} -> ${TAX} call x5/1 d1`,
        `${INVOICE} -> ${PRODUCT} use x1/1 d1 ?`,
      ].sort(),
    );
    expect(truncated).toBe(false);
    expect(unknown).toEqual([]);
  });

  it("follows one direction only when asked", () => {
    expect(brief(queryArcs(derived, query({ from: [INVOICE], direction: "out" })).arcs)).toEqual([`${INVOICE} -> ${TAX} call x5/1 d1`, `${INVOICE} -> ${PRODUCT} use x1/1 d1 ?`].sort());
    expect(queryArcs(derived, query({ from: [INVOICE], direction: "in" })).arcs.every((a) => a.to === INVOICE)).toBe(true);
  });

  it("filters by kind", () => {
    expect(brief(queryArcs(derived, query({ from: [INVOICE], kinds: ["use"] })).arcs)).toEqual([`${INVOICE} -> ${PRODUCT} use x1/1 d1 ?`]);
  });

  it("collapses far ends to their city and mid-range ends to their district", () => {
    const { arcs } = queryArcs(derived, query({ from: [INVOICE], collapse: "city" }));
    expect(brief(arcs)).toEqual(
      [
        // Two callers in city Web; one of the two edges is certain, so the arc is.
        `p:Web -> ${INVOICE} call x5/2 d1`,
        // Same district as the focus: stays a building.
        `${INVOICE} -> ${TAX} call x5/1 d1`,
        // Same city, other district: the district.
        `${INVOICE} -> ${CATALOG} use x1/1 d1 ?`,
      ].sort(),
    );
  });

  it("collapses to districts", () => {
    const { arcs } = queryArcs(derived, query({ from: [INVOICE], collapse: "district" }));
    expect(brief(arcs)).toEqual([`${PAGES} -> ${INVOICE} call x5/2 d1`, `${INVOICE} -> ${TAX} call x5/1 d1`, `${INVOICE} -> ${CATALOG} use x1/1 d1 ?`].sort());
  });

  it("counts the types behind every collapsed end", () => {
    const { groups } = queryArcs(derived, query({ from: [INVOICE], collapse: "city" }));
    expect(groups).toEqual([
      { id: "p:Web", dependents: 2, dependencies: 0 },
      { id: CATALOG, dependents: 0, dependencies: 1 },
    ]);
    // Without collapsing there is nothing to count, and a focus node is not a collapsed end.
    expect(queryArcs(derived, query({ from: [INVOICE] })).groups).toEqual([]);
    expect(queryArcs(derived, query({ from: ["p:Web"], collapse: "city" })).groups).toEqual([{ id: "p:Core", dependents: 0, dependencies: 2 }]);
  });

  it("counts only what the reported arcs show", () => {
    // Limit 1 keeps the strongest arc, Invoice -> Tax; the callers in Web are cut off and must not be counted.
    const { arcs, groups, truncated } = queryArcs(derived, query({ from: [INVOICE], collapse: "city" }), { limit: 1 });
    expect(truncated).toBe(true);
    expect(arcs).toHaveLength(1);
    expect(groups.every((g) => arcs.some((a) => a.from === g.id || a.to === g.id))).toBe(true);
  });

  it("keeps the types of an opened group apart", () => {
    const { arcs, groups } = queryArcs(derived, query({ from: [INVOICE], collapse: "city", expand: ["p:Web"] }));
    expect(brief(arcs)).toEqual(
      [`${HOME} -> ${INVOICE} call x3/1 d1`, `${CART} -> ${INVOICE} call x2/1 d1 ?`, `${INVOICE} -> ${TAX} call x5/1 d1`, `${INVOICE} -> ${CATALOG} use x1/1 d1 ?`].sort(),
    );
    expect(groups).toEqual([{ id: CATALOG, dependents: 0, dependencies: 1 }]);
    // Unknown IDs in `expand` are ignored.
    expect(queryArcs(derived, query({ from: [INVOICE], collapse: "city", expand: ["nope"] })).arcs).toHaveLength(3);
  });

  it("walks several hops and reports the distance", () => {
    const { arcs } = queryArcs(derived, query({ from: [HOME], direction: "out", depth: 2 }));
    expect(brief(arcs)).toEqual([`${HOME} -> ${INVOICE} call x3/1 d1`, `${INVOICE} -> ${TAX} call x5/1 d2`, `${INVOICE} -> ${PRODUCT} use x1/1 d2 ?`].sort());
    expect(arcs[0]!.distance).toBe(1); // nearest first
  });

  it("treats a district or city as one focus node", () => {
    const district = queryArcs(derived, query({ from: [BILLING] })).arcs;
    expect(brief(district)).toEqual([`${HOME} -> ${BILLING} call x3/1 d1`, `${CART} -> ${BILLING} call x2/1 d1 ?`, `${BILLING} -> ${PRODUCT} use x1/1 d1 ?`].sort());
    const city = queryArcs(derived, query({ from: ["p:Web"], collapse: "city" })).arcs;
    expect(brief(city)).toEqual([`p:Web -> p:Core call x5/2 d1`, `p:Web -> p:Core use x1/1 d1`].sort());
    // A namespace that was dissolved into its city still resolves.
    expect(brief(queryArcs(derived, query({ from: ["~n:p:Core|Core"], collapse: "city" })).arcs)).toEqual([`p:Web -> p:Core call x5/2 d1`, `p:Web -> p:Core use x1/1 d1`].sort());
  });

  it("lets the innermost focus node win when foci overlap", () => {
    const { arcs } = queryArcs(derived, query({ from: [BILLING, INVOICE], direction: "out" }));
    expect(brief(arcs)).toEqual([`${INVOICE} -> ${BILLING} call x5/1 d1`, `${INVOICE} -> ${PRODUCT} use x1/1 d1 ?`].sort());
  });

  it("limits the result and reports unknown IDs", () => {
    const { arcs, truncated, unknown } = queryArcs(derived, query({ from: [INVOICE, "t:Nope|X"] }), { limit: 2 });
    expect(arcs.length).toBe(2);
    expect(truncated).toBe(true);
    expect(unknown).toEqual(["t:Nope|X"]);
    expect(arcs.map((a) => a.count)).toEqual([5, 3]); // strongest first within one distance
    expect(queryArcs(derived, query({ from: ["t:Nope|X"] })).arcs).toEqual([]);
  });
});

describe("overviewArcs", () => {
  it("gives the connections between cities, strongest first", () => {
    const { arcs } = overviewArcs(derived);
    expect(brief(arcs)).toEqual([`p:Web -> p:Core call x5/2 d0`, `p:Web -> p:Core use x1/1 d0`].sort());
    expect(arcs[0]!.count).toBe(5);
    expect(overviewArcs(derived, { kinds: ["inherit"] }).arcs).toEqual([]);
  });
});
