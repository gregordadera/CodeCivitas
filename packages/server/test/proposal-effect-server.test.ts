/** The comparison of before and after of a proposal as the server passes it on: `look`, the window, the setting. */

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Model } from "@codecivitas/core";
import { proposalEntry } from "../src/proposal-entries.js";
import { proposalLook } from "../src/proposal-look.js";
import { ProposalStore } from "../src/proposals.js";
import { SolutionSettings } from "../src/settings.js";
import { tid } from "../../core/test/model-builder.js";
import { proposal, shop } from "./proposal-helpers.js";

const home = () => mkdtempSync(join(tmpdir(), "codecivitas-effect-"));
const SOLUTION = join(tmpdir(), "Shop", "Shop.sln");

/** The shop, with Invoice using the tax calculator back: Shop.Billing and Shop.Legacy use each other. */
function tangled(): Model {
  const model = shop();
  model.edges.push({ from: tid("Shop.Core|Shop.Billing.Invoice"), to: tid("Shop.Core|Shop.Legacy.TaxCalculator"), kind: "use", count: 1 });
  return model;
}

const MOVE = proposal([{ op: "move", target: "Shop.Legacy.TaxCalculator", to: "Shop.Billing" }], { title: "Home for the calculator" });

describe("before and after on the server", () => {
  it("gives the comparison to look, marked as an estimate, and to the window on the last step only", () => {
    const store = ProposalStore.open(home(), SOLUTION);
    const model = tangled();
    const two = proposal([...MOVE.steps, { op: "rename", target: "Shop.Billing.InvoiceMapper", name: "InvoiceTranslator" }], { title: "Two" });
    const p = store.create(two, model, { by: "user" });
    const look = proposalLook(store.list()).lines.join("\n");
    expect(look).toContain('Proposal 1 "Two", before and after all its steps (an estimate: every reference follows): ');
    expect(look).toMatch(/The cycle between the districts Shop\.Billing and Shop\.Legacy in Shop\.Core|A cycle between \d+ districts/);
    const entry = proposalEntry(p, model);
    expect(entry.preview.map((s) => s.overall !== undefined)).toEqual([false, true]);
    expect(entry.summary).toContain("estimated after all steps: ");
    // The stored preview keeps the comparison once, not on a step.
    expect(store.get(1)!.preview.steps.some((s) => s.overall !== undefined)).toBe(false);
    expect(store.get(1)!.preview.effect).toBeDefined();
  });

  it("says nothing about before and after for a rename, and nothing for a draft that no longer fits", () => {
    const store = ProposalStore.open(home(), SOLUTION);
    const model = tangled();
    store.create(proposal([{ op: "rename", target: "Shop.Billing.InvoiceMapper", name: "InvoiceTranslator" }]), model, { by: "user" });
    expect(proposalLook(store.list()).lines.join("\n")).not.toContain("before and after");
    store.create(MOVE, model, { by: "user" });
    const gone: Model = { ...model, types: model.types.filter((t) => t.name !== "TaxCalculator"), source: { ...model.source, generatedAt: "2026-11-29T12:00:00Z" } };
    store.refresh(gone);
    expect(store.list().find((x) => x.id === 2)!.stale).toBeDefined();
    expect(proposalLook(store.list()).lines.join("\n")).not.toContain("before and after");
  });

  it("names three open proposals and counts the older ones", () => {
    const store = ProposalStore.open(home(), SOLUTION);
    const model = tangled();
    for (const to of ["One", "Two", "Three", "Four", "Five"]) store.create(proposal([{ op: "move", target: "Shop.Legacy.TaxCalculator", to: `Shop.${to}` }], { title: to }), model, { by: "user" });
    const lines = proposalLook(store.list()).lines;
    expect(lines.filter((l) => l.includes("before and after all its steps"))).toHaveLength(3);
    expect(lines).toContain("2 older proposals have a comparison of before and after too; the window shows it.");
  });

  it("judges the layers with the direction the user set for the solution", () => {
    const h = home();
    const store = ProposalStore.open(h, SOLUTION);
    const model = tangled();
    for (const t of model.types) t.layer = { value: t.ns === "Shop.Legacy" ? "Infrastructure" : "Domain", source: "explicit" };
    expect(store.create(MOVE, model, { by: "user" }).preview.effect!.layers!.style).toBe("auto");
    SolutionSettings.open(h, SOLUTION).setLayerStyle("clean");
    const p = store.create(MOVE, model, { by: "user" });
    expect(p.preview.effect!.layers!.style).toBe("clean");
  });
});
