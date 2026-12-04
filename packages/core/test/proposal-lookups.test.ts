/**
 * The lookups `checkProposal` keeps per model (symbol index, types, projects, members): built once per model object,
 * new when the model's lists were replaced or changed in size, and the results the same as when built per check.
 */

import { describe, expect, it } from "vitest";
import {
  buildSymbolIndex,
  checkProposal,
  symbolIndexOf,
  type Model,
  type Proposal,
  type ProposalStep,
} from "../src/index.js";
import { readJson } from "./helpers.js";
import { makeModel } from "./model-builder.js";

const proposal = (steps: ProposalStep[]): Proposal => ({ schema: "codecivitas.proposal/0.1", title: "Test", origin: "agent", steps });

function model(): Model {
  return makeModel(
    [{ name: "Shop.Core" }, { name: "Shop.Web" }],
    [
      { project: "Shop.Core", ns: "Shop.Billing", name: "InvoiceService", members: 3 },
      { project: "Shop.Core", ns: "Shop.Billing", name: "Invoice" },
      { project: "Shop.Web", ns: "Shop.Billing", name: "Invoice" },
      { project: "Shop.Web", ns: "Shop.Web", name: "Startup" },
    ],
  );
}

/** Steps by name, as an agent writes them: every kind of answer the index gives. */
const STEPS: ProposalStep[][] = [
  [{ op: "rename", target: "InvoiceService", name: "BillingService" }],
  [{ op: "remove", target: "Invoice" }],
  [{ op: "move", target: "Shop.Billing.InvoiceService", to: "Shop.Tax", project: "Shop.Web" }],
  [{ op: "remove", target: "Shop.Billing" }],
  [{ op: "remove", target: "Nothing" }],
  [{ op: "note", target: "startup", kind: "keep", text: "Called by the host." }],
];

describe("checkProposal keeps its lookups per model", () => {
  it("gives the same results as with an index built per check, the first time and after", () => {
    const m = model();
    const fresh = STEPS.map((s) => JSON.stringify(checkProposal(proposal(s), structuredClone(m))));
    for (let round = 0; round < 3; round++) {
      expect(STEPS.map((s) => JSON.stringify(checkProposal(proposal(s), m)))).toEqual(fresh);
    }
  });

  it("holds one symbol index per model object, the one the checks use", () => {
    const m = model();
    const index = symbolIndexOf(m);
    expect(symbolIndexOf(m)).toBe(index);
    checkProposal(proposal(STEPS[0]!), m);
    expect(symbolIndexOf(m)).toBe(index);
    expect(symbolIndexOf(structuredClone(m))).not.toBe(index);
    // The same answers as an index of its own.
    const own = buildSymbolIndex(m);
    for (const ref of ["InvoiceService", "Invoice", "Shop.Billing", "Shop.Web", "startup", "Nothing"]) expect(index.resolve(ref)).toEqual(own.resolve(ref));
  });

  it("builds new lookups when a list of the model was replaced or changed in size", () => {
    const m = model();
    const before = symbolIndexOf(m);
    expect(checkProposal(proposal([{ op: "remove", target: "Checkout" }]), m).ok).toBe(false);

    // A type added in place: the list grew.
    const startup = m.types.find((t) => t.name === "Startup")!;
    m.types.push({ ...startup, id: startup.id.replace("Startup", "Checkout"), name: "Checkout", qualifiedName: "Shop.Web.Checkout" });
    expect(checkProposal(proposal([{ op: "remove", target: "Checkout" }]), m).ok).toBe(true);
    expect(symbolIndexOf(m)).not.toBe(before);

    // The list replaced (same length): new lookups again.
    const grown = symbolIndexOf(m);
    m.types = m.types.filter((t) => t.name !== "Checkout").concat([{ ...startup, id: startup.id.replace("Startup", "Basket"), name: "Basket", qualifiedName: "Shop.Web.Basket" }]);
    expect(checkProposal(proposal([{ op: "remove", target: "Basket" }]), m).ok).toBe(true);
    expect(checkProposal(proposal([{ op: "remove", target: "Checkout" }]), m).ok).toBe(false);
    expect(symbolIndexOf(m)).not.toBe(grown);
  });

  it("resolves members through the kept member index as before", () => {
    const shop = readJson<Model>("schema/examples/shop.model.json");
    const steps: ProposalStep[][] = [
      [{ op: "rename", target: "InvoiceService.Issue", name: "IssueNow" }],
      [{ op: "remove", target: "InvoiceService.Nope" }],
    ];
    const fresh = steps.map((s) => JSON.stringify(checkProposal(proposal(s), structuredClone(shop))));
    expect(steps.map((s) => JSON.stringify(checkProposal(proposal(s), shop)))).toEqual(fresh);
    expect(steps.map((s) => JSON.stringify(checkProposal(proposal(s), shop)))).toEqual(fresh);
  });
});
