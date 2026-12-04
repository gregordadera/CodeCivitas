/**
 * The city plan follows the pairs the acceptance took from the plan of a proposal: the new type takes
 * the lot of its old type back, where that lot is free and in its district.
 */
import { describe, expect, it } from "vitest";
import { buildCity, freeLots, moveLot, type CityPlan, type LotBox } from "@codecivitas/core";
import { followAcceptanceHints } from "../src/acceptance-plan.js";
import { renameType, shop } from "./proposal-helpers.js";

const OLD = "t:Shop.Core|Shop.Tax.TaxRules";
const NEW = "t:Shop.Core|Shop.Tax.TaxTable";
const MAPPER = "t:Shop.Core|Shop.Billing.InvoiceMapper";

const lotIn = (plan: CityPlan, id: string): LotBox => {
  const l = freeLots(plan, id)!.lot;
  return [l.x, l.z, l.w, l.d];
};

/** The plan after a new analysis in which TaxRules became TaxTable unseen, with TaxTable on another lot of Shop.Tax. */
function laidOut() {
  const before = buildCity(shop());
  const old = lotIn(before.plan, OLD);
  const after = buildCity(renameType(shop(), "Shop.Tax.TaxRules", "TaxTable"), { plan: before.plan });
  const elsewhere = freeLots(after.plan, NEW)!.lots.find((l) => l.x !== old[0] || l.z !== old[1])!;
  const moved = moveLot(after.plan, NEW, elsewhere.x, elsewhere.z);
  if (typeof moved === "string") throw new Error(moved);
  return { plan: moved.plan, old, mapper: lotIn(before.plan, MAPPER) };
}

describe("the city plan follows the pairs of an acceptance", () => {
  it("gives the new type the lot of its old type back", () => {
    const { plan, old } = laidOut();
    expect(lotIn(plan, NEW)).not.toEqual(old);
    const r = followAcceptanceHints(plan, [{ before: OLD, after: NEW }], (id) => (id === OLD ? old : undefined));
    expect(r.moved).toEqual([NEW]);
    expect(lotIn(r.plan, NEW)).toEqual(old);
    // The plan passed in stays as it was.
    expect(lotIn(plan, NEW)).not.toEqual(old);
  });

  it("leaves the plan when the old lot is unknown, in another district, or the building stands there already", () => {
    const { plan, old, mapper } = laidOut();
    expect(followAcceptanceHints(plan, [{ before: OLD, after: NEW }], () => undefined)).toEqual({ plan, moved: [] });
    // A lot of Shop.Billing: the new type is in Shop.Tax (a move keeps its new lot in the target district).
    expect(followAcceptanceHints(plan, [{ before: OLD, after: NEW }], () => mapper)).toEqual({ plan, moved: [] });
    const back = followAcceptanceHints(plan, [{ before: OLD, after: NEW }], () => old).plan;
    expect(followAcceptanceHints(back, [{ before: OLD, after: NEW }], () => old)).toEqual({ plan: back, moved: [] });
  });
});
